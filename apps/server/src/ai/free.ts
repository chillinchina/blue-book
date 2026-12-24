import type {
  AIProvider,
  AIMessage,
  ChatOptions,
  StructuredOptions,
  TranscriptionResult,
  SpeechScore,
  SpeechAudio,
  ExtractedText,
  EmbedOptions,
} from "./types";
import { parseJsonLoose, parseTranscript } from "./parse";
import { answerFrom, clampTemperature, errorMessage, payloadMessages, type ChatResponse } from "./chatApi";
import { scoreSpeechByWords } from "./speech";
import { extractPdfText } from "./pdf";
import { mockEmbed } from "./mock";
import type { FreeRoute } from "./freeRoutes";

/**
 * Keyless "Free AI" provider. It calls public gateways that answer without an API
 * key. Production uses a pool of route endpoints across several independent
 * gateways (see freeRoutes.ts): Blue Book races up to three routes at once with a
 * short stagger, skips routes that just failed, and remembers gateway rate limits
 * for a while so later requests use the other gateways. The two legacy Free.ai /
 * Kilo endpoints still work when no route pool is supplied.
 */

/** 15 MiB of raw bytes becomes 20 MiB once base64-encoded. */
export const FREE_AI_MAX_INLINE_BYTES = 15 * 1024 * 1024;

export class FreeAIError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Individual route errors collected by the pool, when it ran several routes. */
    public readonly failures?: string[],
  ) {
    super(message);
    this.name = "FreeAIError";
  }
}

export interface FreeOptions {
  /** Primary keyless gateway (Free.ai by default) for chat, structured JSON, and image OCR. */
  baseUrl: string;
  chatModel: string;
  visionModel: string;
  /** Backup keyless gateway (Kilo AI Gateway by default) for chat and image OCR. An empty string disables the backup. */
  backupUrl: string;
  backupChatModel: string;
  backupVisionModel: string;
  /** Keyless audio transcription endpoint (Kilo AI Gateway by default). */
  transcribeUrl: string;
  transcribeModel: string;
  /** Full route pools. When omitted, the provider builds the two legacy routes from the fields above. */
  chatRoutes?: FreeRoute[];
  visionRoutes?: FreeRoute[];
  /** Local OCR fallback for images when all vision routes fail. Omit or set null to disable. */
  ocrFallback?: ((data: Buffer) => Promise<string>) | null;
  /** How long to wait before starting another chat route in parallel. */
  hedgeDelayMs?: number;
  /** How long to wait before starting another structured JSON route in parallel. */
  structuredHedgeDelayMs?: number;
  /** How long to wait before starting another image OCR route in parallel. */
  visionHedgeDelayMs?: number;
  /** Maximum number of routes raced at the same time. */
  maxConcurrent?: number;
  /** Maximum number of routes tried for one request (default 12). */
  maxAttempts?: number;
}

interface CallOptions {
  endpoint?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  behaviorRules?: boolean;
  label?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface Attempt {
  endpoint: string;
  model: string;
  label: string;
  gateway: string;
  tier: number;
  timeoutMs: number;
  structuredTimeoutMs?: number;
  minMaxTokens?: number;
  maxTokens?: number;
}

/** Pull the useful detail out of a gateway error, including Kilo's nested provider message. */
function describeError(data: unknown, raw: string, fallback: string): string {
  const base = errorMessage(data, raw, fallback);
  const meta = (data as { error?: { metadata?: { raw?: unknown; provider_name?: unknown } } } | null)?.error?.metadata;
  if (meta && typeof meta.raw === "string") {
    try {
      const inner = JSON.parse(meta.raw) as { error?: { message?: unknown } };
      const detail = typeof inner.error?.message === "string" ? inner.error.message : "";
      if (detail && !base.includes(detail)) {
        return `${base}: ${detail}${meta.provider_name ? ` (${String(meta.provider_name)})` : ""}`.slice(0, 300);
      }
    } catch {
      // Keep the base message.
    }
  }
  return base;
}

/** Rotate the gateway order and each gateway's model order so calls spread across the pool. */
function interleaveByGateway(routes: Attempt[], rotation: number): Attempt[] {
  const groups = new Map<string, Attempt[]>();
  for (const route of routes) {
    const list = groups.get(route.gateway) ?? [];
    list.push(route);
    groups.set(route.gateway, list);
  }
  const gateways = [...groups.keys()];
  if (gateways.length === 0) return [];
  const start = rotation % gateways.length;
  const rotated = [...gateways.slice(start), ...gateways.slice(0, start)];
  const offsets = new Map(gateways.map((gateway) => [gateway, rotation % (groups.get(gateway) as Attempt[]).length]));
  const out: Attempt[] = [];
  const longest = Math.max(...[...groups.values()].map((list) => list.length));
  for (let round = 0; round < longest; round += 1) {
    for (const gateway of rotated) {
      const list = groups.get(gateway) as Attempt[];
      if (round < list.length) out.push(list[((offsets.get(gateway) as number) + round) % list.length]);
    }
  }
  return out;
}

export class FreeProvider implements AIProvider {
  readonly name = "free";
  readonly model: string;
  readonly supportsPhonemes = false; // Transcription gives a transcript, not phoneme scores.

  private readonly baseUrl: string;
  private readonly backupUrl: string;
  private readonly transcribeUrl: string;
  private readonly chatRoutes: Attempt[];
  private readonly visionRoutes: Attempt[];
  private readonly cooldowns = new Map<string, number>();
  private readonly rotations = new Map<string, number>();

  constructor(private readonly options: FreeOptions) {
    this.model = options.chatModel;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.backupUrl = (options.backupUrl || "").replace(/\/+$/, "");
    this.transcribeUrl = options.transcribeUrl.replace(/\/+$/, "");
    this.chatRoutes = options.chatRoutes ? this.poolChatRoutes(options.chatRoutes) : this.legacyChatRoutes();
    this.visionRoutes = options.visionRoutes ? this.poolVisionRoutes(options.visionRoutes) : this.legacyVisionRoutes();
  }

  /** Route counts shown in Settings and /api/health so the free pool is visible. */
  poolInfo(): { chatModels: number; visionModels: number; gateways: number } {
    const chatModels = new Set(this.chatRoutes.map((route) => `${route.gateway}:${route.model}`)).size;
    const visionModels = new Set(this.visionRoutes.map((route) => `${route.gateway}:${route.model}`)).size;
    const gateways = new Set([...this.chatRoutes, ...this.visionRoutes].map((route) => route.gateway)).size;
    return { chatModels, visionModels, gateways };
  }

  private poolChatRoutes(routes: FreeRoute[]): Attempt[] {
    return routes.map((route) => ({
      endpoint: route.endpoint.replace(/\/+$/, ""),
      model: route.model,
      label: route.label,
      gateway: route.gateway,
      tier: route.tier,
      timeoutMs: route.timeoutMs ?? 20_000,
      structuredTimeoutMs: route.structuredTimeoutMs ?? Math.max(route.timeoutMs ?? 20_000, 30_000),
      minMaxTokens: route.minMaxTokens,
    }));
  }

  private poolVisionRoutes(routes: FreeRoute[]): Attempt[] {
    return routes.map((route) => ({
      endpoint: route.endpoint.replace(/\/+$/, ""),
      model: route.model,
      label: route.label,
      gateway: route.gateway,
      tier: route.tier,
      timeoutMs: route.timeoutMs ?? 30_000,
      maxTokens: route.maxTokens ?? 1600,
    }));
  }

  private legacyChatRoutes(): Attempt[] {
    const routes: Attempt[] = [];
    if (this.baseUrl && this.options.chatModel) {
      routes.push({
        endpoint: `${this.baseUrl}/chat/completions`,
        model: this.options.chatModel,
        label: "Free AI",
        gateway: "freeai",
        tier: 0,
        timeoutMs: 20_000,
        structuredTimeoutMs: 40_000,
      });
    }
    if (this.backupUrl && this.options.backupChatModel) {
      routes.push({
        endpoint: `${this.backupUrl}/chat/completions`,
        model: this.options.backupChatModel,
        label: "Free AI backup",
        gateway: "kilo",
        tier: 1,
        timeoutMs: 30_000,
        structuredTimeoutMs: 55_000,
        // The backup often routes to a reasoning model, which can spend a small token budget before it writes.
        minMaxTokens: 3200,
      });
    }
    return routes;
  }

  private legacyVisionRoutes(): Attempt[] {
    const routes: Attempt[] = [];
    if (this.baseUrl && this.options.visionModel) {
      routes.push({
        endpoint: `${this.baseUrl}/chat/completions`,
        model: this.options.visionModel,
        label: "Free AI vision",
        gateway: "freeai",
        tier: 0,
        maxTokens: 1600,
        timeoutMs: 30_000,
      });
    }
    if (this.backupUrl && this.options.backupVisionModel) {
      routes.push({
        endpoint: `${this.backupUrl}/chat/completions`,
        model: this.options.backupVisionModel,
        label: "Free AI vision backup",
        gateway: "kilo",
        tier: 1,
        maxTokens: 2400,
        timeoutMs: 45_000,
      });
    }
    return routes;
  }

  private assertInlineLimit(data: Buffer): void {
    if (data.length > FREE_AI_MAX_INLINE_BYTES) {
      const mb = (data.length / (1024 * 1024)).toFixed(1);
      throw new Error(`That file is ${mb} MB. Free AI sends files inline and keeps them to about 15 MB. Use a smaller file or add a Gemini or NVIDIA key.`);
    }
  }

  /** POST to a full OpenAI-compatible /chat/completions URL without any Authorization header. */
  private async postChat(endpoint: string, body: Record<string, unknown>, label: string, timeoutMs = 45_000, outerSignal?: AbortSignal): Promise<ChatResponse> {
    let response: Response;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = outerSignal ? AbortSignal.any([timeoutSignal, outerSignal]) : timeoutSignal;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (outerSignal?.aborted) throw new FreeAIError(`${label} request was canceled.`, 0);
      throw new FreeAIError(`Could not reach ${label}: ${(error as Error).message}`, 0);
    }
    const raw = await response.text();
    let data: unknown = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
    }
    if (!response.ok) {
      const detail = describeError(data, raw, response.statusText);
      if (response.status === 429 || response.status === 402) {
        const hint = /daily/i.test(detail) || /daily/i.test(raw)
          ? "This gateway's free daily limit is used up. Try again later, or add a free Gemini or NVIDIA key in the server environment."
          : "Free gateways allow a limited number of requests per minute or hour. Wait a minute and try again, or add a free Gemini or NVIDIA key in the server environment.";
        throw new FreeAIError(`${label} rate limit reached (${response.status}): ${detail}. ${hint}`, response.status);
      }
      throw new FreeAIError(`${label} request failed (${response.status}): ${detail}.`, response.status);
    }
    if (data === null) throw new FreeAIError(`${label} returned an empty or invalid response.`, response.status);
    return data as ChatResponse;
  }

  private async complete(messages: AIMessage[], options: CallOptions = {}): Promise<string> {
    const endpoint = options.endpoint ?? `${this.baseUrl}/chat/completions`;
    const label = options.label ?? "Free AI";
    const body: Record<string, unknown> = {
      model: options.model ?? this.options.chatModel,
      messages: payloadMessages(messages, options.behaviorRules !== false),
      temperature: clampTemperature(options.temperature ?? 0.4),
      max_tokens: options.maxTokens ?? 1400,
      stream: false,
    };
    if (options.json) body.response_format = { type: "json_object" };
    let data: ChatResponse;
    try {
      data = await this.postChat(endpoint, body, label, options.timeoutMs, options.signal);
    } catch (error) {
      // Some free routes reject response_format. Retry once as plain text; parseJsonLoose cleans fences.
      if (options.json && !options.signal?.aborted && error instanceof FreeAIError && (error.status === 400 || error.status === 422) && /response_format|json|unsupported/i.test(error.message)) {
        const plain = { ...body };
        delete plain.response_format;
        data = await this.postChat(endpoint, plain, label, options.timeoutMs, options.signal);
      } else {
        throw error;
      }
    }
    return answerFrom(data, label);
  }

  private combinedError(errors: string[]): FreeAIError {
    const list = errors.length ? errors : ["No free AI gateway is configured."];
    const shown = list.length <= 3 ? list : [...list.slice(0, 3), `Tried ${list.length} free routes; all failed.`];
    const message = shown.length === 1 ? shown[0] : `Free AI could not complete that request. ${shown.join(" | ")}`;
    return new FreeAIError(message.slice(0, 900), 502, list);
  }

  private cooldownUntil(route: Attempt, now = Date.now()): number {
    const routeUntil = this.cooldowns.get(`route:${route.gateway}:${route.model}`) ?? 0;
    const gatewayUntil = this.cooldowns.get(`gateway:${route.gateway}`) ?? 0;
    return Math.max(routeUntil, gatewayUntil, 0) > now ? Math.max(routeUntil, gatewayUntil) : 0;
  }

  private noteSuccess(route: Attempt): void {
    this.cooldowns.delete(`route:${route.gateway}:${route.model}`);
    this.cooldowns.delete(`gateway:${route.gateway}`);
  }

  /** Remember failures so later requests skip a route or gateway that just failed or hit a limit. */
  private noteFailure(route: Attempt, error: unknown, now = Date.now()): void {
    let routeMs = 0;
    let gatewayMs = 0;
    if (error instanceof FreeAIError) {
      const text = error.message;
      if (error.status === 402) {
        gatewayMs = /daily/i.test(text) ? 10 * 60_000 : 50_000;
      } else if (error.status === 429) {
        if (/daily/i.test(text)) gatewayMs = 10 * 60_000;
        else if (/every \d+ seconds|per network/i.test(text)) gatewayMs = 50_000;
        else if (route.gateway === "vlmrun") gatewayMs = 60_000;
        else routeMs = 60_000;
      } else if ([400, 401, 403, 404, 405, 415, 422].includes(error.status)) {
        routeMs = 10 * 60_000;
      } else if (error.status >= 500) {
        routeMs = 20_000;
      } else {
        routeMs = 15_000;
      }
    } else {
      // Empty answer, invalid JSON, or a reply that failed validation.
      routeMs = 20_000;
    }
    if (routeMs > 0) this.cooldowns.set(`route:${route.gateway}:${route.model}`, now + routeMs);
    if (gatewayMs > 0) this.cooldowns.set(`gateway:${route.gateway}`, now + gatewayMs);
    if (this.cooldowns.size > 200) {
      for (const [key, until] of this.cooldowns) if (until <= now) this.cooldowns.delete(key);
    }
  }

  /** Unique routes in tier order with a rotating gateway/model order inside each tier. */
  private orderedRoutes(rotationKey: string, routes: Attempt[]): Attempt[] {
    const seen = new Set<string>();
    const unique = routes.filter((route) => {
      if (!route.endpoint || !route.model) return false;
      const key = `${route.endpoint}|${route.model}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const rotation = (this.rotations.get(rotationKey) ?? 0) + 1;
    this.rotations.set(rotationKey, rotation);
    const tiers = [...new Set(unique.map((route) => route.tier))].sort((a, b) => a - b);
    const ordered: Attempt[] = [];
    for (const tier of tiers) ordered.push(...interleaveByGateway(unique.filter((route) => route.tier === tier), rotation));
    return ordered;
  }

  /**
   * Pick the next untried route. Healthy routes always come before cooling routes, and
   * when the attempt budget is tight at least one slot is kept for every higher tier
   * so an exhausted first tier can never starve the fallback tiers. Cooldowns are read
   * at pick time, so a gateway that hit its limit earlier in this request is skipped.
   */
  private pickNext(pool: Attempt[], tried: Set<Attempt>, launched: number, maxAttempts: number): Attempt | null {
    const untried = pool.filter((route) => !tried.has(route));
    if (untried.length === 0) return null;
    const now = Date.now();
    const healthy = untried.filter((route) => this.cooldownUntil(route, now) === 0);
    const usable = healthy.length
      ? healthy
      : [...untried].sort((a, b) => this.cooldownUntil(a, now) - this.cooldownUntil(b, now));
    const tiers = [...new Set(usable.map((route) => route.tier))].sort((a, b) => a - b);
    const remaining = maxAttempts - launched;
    let tier = tiers[tiers.length - 1];
    for (let index = 0; index < tiers.length; index += 1) {
      if (remaining > tiers.length - index - 1) {
        tier = tiers[index];
        break;
      }
    }
    return usable.find((route) => route.tier === tier) ?? usable[0];
  }

  /**
   * Race up to maxConcurrent routes with a short stagger between starts. The first
   * valid answer wins and the other requests are aborted. When a route fails, the
   * next route starts at once. Cooling routes are only tried after healthy ones.
   */
  private runPool<T>(
    rotationKey: string,
    routes: Attempt[],
    run: (attempt: Attempt, signal: AbortSignal) => Promise<T>,
    settings: { staggerMs: number; overallTimeoutMs: number },
  ): Promise<T> {
    const maxAttempts = Math.max(1, this.options.maxAttempts ?? 12);
    const maxConcurrent = Math.max(1, Math.min(this.options.maxConcurrent ?? 3, 4));
    const pool = this.orderedRoutes(rotationKey, routes);
    return new Promise<T>((resolve, reject) => {
      const errors: string[] = [];
      const tried = new Set<Attempt>();
      const active = new Set<AbortController>();
      let launched = 0;
      let settled = false;
      let launchTimer: ReturnType<typeof setTimeout> | undefined;
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

      const clearTimers = () => {
        if (launchTimer) clearTimeout(launchTimer);
        launchTimer = undefined;
        if (deadlineTimer) clearTimeout(deadlineTimer);
        deadlineTimer = undefined;
      };
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimers();
        for (const controller of active) controller.abort();
        active.clear();
        callback();
      };
      const fail = (extra?: string) => finish(() => reject(this.combinedError(extra ? [...errors, extra] : errors)));
      const schedule = (delayMs: number) => {
        if (settled || launchTimer || launched >= maxAttempts || active.size >= maxConcurrent) return;
        launchTimer = setTimeout(() => {
          launchTimer = undefined;
          pump();
        }, Math.max(0, delayMs));
        launchTimer.unref?.();
      };
      const pump = () => {
        if (settled) return;
        if (active.size >= maxConcurrent) return;
        const attempt = launched < maxAttempts ? this.pickNext(pool, tried, launched, maxAttempts) : null;
        if (!attempt) {
          // No route is left to start; wait for the active requests, or fail if none are running.
          if (active.size === 0) fail();
          return;
        }
        tried.add(attempt);
        launched += 1;
        const controller = new AbortController();
        active.add(controller);
        let pending: Promise<T>;
        try {
          pending = run(attempt, controller.signal);
        } catch (error) {
          pending = Promise.reject(error);
        }
        pending.then(
          (value) => {
            if (settled) return;
            this.noteSuccess(attempt);
            finish(() => resolve(value));
          },
          (error: unknown) => {
            if (settled) return;
            active.delete(controller);
            errors.push(error instanceof Error ? error.message : String(error));
            this.noteFailure(attempt, error);
            // A slot is free: start the next route now instead of waiting for the stagger timer.
            pump();
          },
        );
        schedule(settings.staggerMs);
      };
      deadlineTimer = setTimeout(() => fail("Free AI timed out before it answered."), Math.max(100, settings.overallTimeoutMs));
      deadlineTimer.unref?.();
      pump();
    });
  }

  async chat(messages: AIMessage[], options: ChatOptions = {}): Promise<string> {
    if (!messages.some((message) => message.role === "user" || message.role === "assistant")) {
      throw new Error("Write a message first.");
    }
    const maxTokens = options.maxTokens ?? 1400;
    const hasPool = Boolean(this.options.chatRoutes);
    return this.runPool(
      "chat",
      this.chatRoutes,
      (attempt, signal) =>
        this.complete(messages, {
          temperature: options.temperature ?? 0.4,
          maxTokens: Math.max(maxTokens, attempt.minMaxTokens ?? 0),
          json: options.json,
          endpoint: attempt.endpoint,
          model: attempt.model,
          label: attempt.label,
          timeoutMs: attempt.timeoutMs,
          signal,
        }),
      { staggerMs: this.options.hedgeDelayMs ?? (hasPool ? 140 : 450), overallTimeoutMs: 36_000 },
    );
  }

  async structured<T>(messages: AIMessage[], options: StructuredOptions): Promise<T> {
    const hasPool = Boolean(this.options.chatRoutes);
    return this.runPool(
      "structured",
      this.chatRoutes,
      async (attempt, signal) => {
        const text = await this.complete(messages, {
          json: true,
          temperature: 0.3,
          maxTokens: 8192,
          endpoint: attempt.endpoint,
          model: attempt.model,
          label: attempt.label,
          timeoutMs: attempt.structuredTimeoutMs ?? attempt.timeoutMs,
          signal,
        });
        const parsed = parseJsonLoose<T>(text);
        options.validate?.(parsed);
        return parsed;
      },
      { staggerMs: this.options.structuredHedgeDelayMs ?? (hasPool ? 220 : 1200), overallTimeoutMs: 62_000 },
    );
  }

  async transcribe(input: {
    data: Buffer;
    mime: string;
    filename?: string;
    durationSec?: number;
    title?: string;
    className?: string;
  }): Promise<TranscriptionResult> {
    this.assertInlineLimit(input.data);
    const contextBits = [
      input.title ? `Title: ${input.title}` : "",
      input.className ? `Course: ${input.className}` : "",
      input.durationSec ? `Duration: about ${Math.round(input.durationSec)} seconds` : "",
    ].filter(Boolean);
    const prompt = `Transcribe this recording verbatim. ${contextBits.length ? `${contextBits.join(". ")}. ` : ""}Split it into short consecutive segments with timestamps in seconds from the start of the recording. Use the speaker label "Instructor" unless you can clearly tell speakers apart. Do not summarize, skip, or add content. If the recording is silent or unintelligible, return {"segments":[]}. Return only valid JSON in this shape: {"language":"English","segments":[{"start":0,"end":12.5,"speaker":"Instructor","text":"..."}]}`;
    const mime = (input.mime || "audio/wav").split(";")[0].trim().toLowerCase();
    const isWav = /^audio\/(wav|x-wav)$/.test(mime);
    const isMp3 = /^audio\/(mpeg|mp3)$/.test(mime);
    const base64 = input.data.toString("base64");
    const endpoint = `${this.transcribeUrl}/chat/completions`;
    const buildBody = (style: "url" | "inline"): Record<string, unknown> => ({
      model: this.options.transcribeModel,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            style === "url"
              ? { type: "audio_url", audio_url: { url: `data:${mime};base64,${base64}` } }
              : { type: "input_audio", input_audio: { data: base64, format: isMp3 ? "mp3" : "wav" } },
          ],
        },
      ],
      temperature: 0.2,
      max_tokens: 8192,
      stream: false,
    });
    let data: ChatResponse;
    try {
      data = await this.postChat(endpoint, buildBody("url"), "Free AI transcription", 90_000);
    } catch (error) {
      if (!(error instanceof FreeAIError)) throw error;
      if ((isWav || isMp3) && [400, 415, 422].includes(error.status)) {
        // Some gateways take the OpenAI-style input_audio part instead of audio_url for WAV/MP3.
        data = await this.postChat(endpoint, buildBody("inline"), "Free AI transcription", 90_000);
      } else if ([400, 413, 415, 422].includes(error.status)) {
        throw new FreeAIError(`${error.message} Free AI transcription accepts WAV and MP3 audio; convert this file to MP3 or WAV and try again.`, error.status);
      } else {
        throw error;
      }
    }
    const result = parseTranscript(answerFrom(data, "Free AI transcription"), input.durationSec, "Free AI");
    return { text: result.text, segments: result.segments, language: result.language };
  }

  async scoreSpeech(input: {
    target: string;
    recognized?: string;
    language?: string;
    audio?: Buffer;
    mime?: string;
  }): Promise<SpeechScore> {
    // Audio input gives a transcript, not phoneme scores. If no transcript is
    // supplied, transcribe the audio and compare words against the target.
    return scoreSpeechByWords({
      target: input.target,
      recognized: input.recognized,
      label: "Free AI",
      audio: input.audio,
      transcribe: async () =>
        (
          await this.transcribe({
            data: input.audio as Buffer,
            mime: input.mime ?? "audio/webm",
            filename: "pronunciation.webm",
          })
        ).text,
    });
  }

  /** The free gateways have no speech model, so read-aloud uses the browser's voices. */
  async synthesizeSpeech(_input: { text: string; speed?: number; language?: string }): Promise<SpeechAudio> {
    return { browserFallback: true };
  }

  /** Local hashed embedding (same as the mock provider), so notes search is basic keyword search without a key. */
  async embed(texts: string[], _options?: EmbedOptions): Promise<number[][]> {
    return texts.map(mockEmbed);
  }

  async extractText(input: {
    kind: "image" | "pdf";
    data: Buffer;
    mime: string;
    name?: string;
  }): Promise<ExtractedText> {
    if (input.kind === "pdf") {
      const pdfText = await extractPdfText(input.data);
      if (pdfText) return { text: pdfText };
      throw new Error("This PDF has no selectable text. Free AI cannot read scanned PDFs directly. Use a PDF with text, upload a photo of each page, or add a Gemini or NVIDIA key in the server environment.");
    }
    this.assertInlineLimit(input.data);
    const messages: AIMessage[] = [
      {
        role: "user",
        content:
          "Transcribe all readable text from this image exactly, keeping math symbols and line breaks. If it is a photo of a homework problem, include the full problem statement. Do not solve it. Return only the text.",
        images: [{ mime: input.mime, base64: input.data.toString("base64") }],
      },
    ];
    const hasPool = Boolean(this.options.visionRoutes);
    let errors: string[] = [];
    try {
      const text = await this.runPool(
        "vision",
        this.visionRoutes,
        async (attempt, signal) => {
          const answer = await this.complete(messages, {
            temperature: 0.2,
            maxTokens: attempt.maxTokens ?? 1600,
            behaviorRules: false,
            endpoint: attempt.endpoint,
            model: attempt.model,
            label: attempt.label,
            timeoutMs: attempt.timeoutMs,
            signal,
          });
          if (!answer.trim()) throw new Error(`${attempt.label} returned an empty answer.`);
          return answer.trim();
        },
        { staggerMs: this.options.visionHedgeDelayMs ?? (hasPool ? 90 : 120), overallTimeoutMs: 65_000 },
      );
      return { text };
    } catch (error) {
      errors = error instanceof FreeAIError && error.failures?.length ? [...error.failures] : [error instanceof Error ? error.message : String(error)];
    }
    // Every vision route is down or out of quota: read the image on this server with Tesseract.
    if (this.options.ocrFallback) {
      try {
        const localText = (await this.options.ocrFallback(input.data)).trim();
        if (localText) return { text: localText };
        errors.push("Local OCR found no readable text in that image.");
      } catch (error) {
        const raw = (error instanceof Error ? error.message : typeof error === "string" ? error : "").trim().replace(/^Error:\s*/, "");
        const detail = (raw || "Unknown error").replace(/\.?$/, ".");
        errors.push(`Local OCR failed: ${detail} The local fallback works with PNG, JPG, and WebP images; convert other formats (such as HEIC) and try again.`);
      }
    }
    throw this.combinedError(errors);
  }
}
