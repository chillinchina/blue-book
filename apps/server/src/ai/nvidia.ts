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
import { AI_BEHAVIOR_RULES } from "./prompts";
import { parseJsonLoose, parseTranscript } from "./parse";
import { concatWav, pcmToWav, splitText } from "./audio";
import { scoreSpeechByWords } from "./speech";
import { extractPdfText } from "./pdf";
import { answerFrom, clampTemperature, errorMessage, payloadMessages, type ChatResponse } from "./chatApi";

/**
 * Adapter for NVIDIA NIM (build.nvidia.com), which hosts Nemotron models behind
 * an OpenAI-compatible API. Uses plain fetch so there is no SDK to track.
 * Enable it with AI_PROVIDER=nvidia and NVIDIA_API_KEY, or just set NVIDIA_API_KEY.
 */

/** 15 MiB of raw bytes becomes 20 MiB once base64-encoded. */
export const NVIDIA_MAX_INLINE_BYTES = 15 * 1024 * 1024;
/** Magpie TTS accepts at most 2000 characters of normalized text per request. */
export const NVIDIA_MAX_TTS_CHARS = 2000;
/** Keep each TTS request under the model limit, with room for text normalization. */
const TTS_REQUEST_CHARS = NVIDIA_MAX_TTS_CHARS - 200;

/** Languages the Magpie multilingual voice model speaks, by base language code. */
const MAGPIE_LANGUAGES: Record<string, string> = {
  en: "en-US",
  es: "es-US",
  fr: "fr-FR",
  de: "de-DE",
  it: "it-IT",
  ja: "ja-JP",
  ko: "ko-KR",
  zh: "zh-CN",
  vi: "vi-VN",
  hi: "hi-IN",
  ar: "ar-XA",
  pt: "pt-BR",
};

export class NvidiaError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "NvidiaError";
  }
}

export interface NvidiaOptions {
  baseUrl: string;
  chatModel: string;
  visionModel: string;
  /** Empty means "use the vision model" for audio transcription and OCR. */
  transcribeModel?: string;
  /** Base URL of the hosted Magpie TTS function, without the /v1/audio path. */
  ttsUrl: string;
  /** Voice for the default TTS language. Empty uses the model default. */
  ttsVoice: string;
  ttsLanguage: string;
  /** Extra Magpie voices keyed by language, for example { "es-ES": "Magpie-Multilingual.ES-US.<voice>" }. */
  voices?: Record<string, string>;
  embeddingModel: string;
  embeddingDimensions: number;
}

interface ChatCallOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  /** Prepend the shared Blue Book behavior rules (off for OCR and transcription). */
  behaviorRules?: boolean;
  label?: string;
}

/** Map any BCP-47 style language code to a Magpie language code, or throw for unsupported languages. */
export function resolveMagpieLanguage(language: string | undefined, fallback: string): string {
  const requested = (language || fallback).trim().toLowerCase().replace("_", "-");
  const mapped = MAGPIE_LANGUAGES[requested.split("-")[0]];
  if (!mapped) throw new Error(`NVIDIA Magpie speech does not support the language "${language}". The browser voice will read it instead.`);
  return mapped;
}

export class NvidiaProvider implements AIProvider {
  readonly name = "nvidia";
  readonly model: string;
  readonly supportsPhonemes = false; // Nemotron gives a transcript, not phoneme scores.

  private readonly baseUrl: string;
  private readonly ttsBase: string;
  private readonly voices: Record<string, string>;

  constructor(
    private readonly apiKey: string,
    private readonly options: NvidiaOptions,
  ) {
    this.model = options.chatModel;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.ttsBase = options.ttsUrl.replace(/\/+$/, "");
    // Normalize voice keys to Magpie language codes ("es", "es-ES", and "es-US" all mean es-US).
    this.voices = {};
    for (const [code, voice] of Object.entries(options.voices ?? {})) {
      const base = code.trim().toLowerCase().split(/[-_]/)[0];
      const magpie = MAGPIE_LANGUAGES[base];
      if (magpie && voice.trim()) this.voices[magpie.toLowerCase()] = voice.trim();
    }
  }

  private async postJson<T>(url: string, body: unknown, label: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180_000),
      });
    } catch (error) {
      throw new NvidiaError(`Could not reach ${label}: ${(error as Error).message}`, 0);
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
      const hint = response.status === 401 || response.status === 403 ? " Check NVIDIA_API_KEY." : "";
      throw new NvidiaError(`${label} request failed (${response.status}): ${errorMessage(data, raw, response.statusText)}.${hint}`, response.status);
    }
    if (data === null) throw new NvidiaError(`${label} returned an empty or invalid response.`, response.status);
    return data as T;
  }

  private assertInlineLimit(data: Buffer): void {
    if (data.length > NVIDIA_MAX_INLINE_BYTES) {
      const mb = (data.length / (1024 * 1024)).toFixed(1);
      throw new Error(`That file is ${mb} MB. This adapter sends files inline and keeps them to about 15 MB. Use a smaller file or set AI_PROVIDER=gemini.`);
    }
  }

  private async complete(messages: AIMessage[], options: ChatCallOptions = {}): Promise<string> {
    const model = options.model ?? this.options.chatModel;
    const label = options.label ?? "NVIDIA";
    const body: Record<string, unknown> = {
      model,
      messages: payloadMessages(messages, options.behaviorRules !== false),
      temperature: clampTemperature(options.temperature ?? 0.4),
      top_p: 0.95,
      max_tokens: options.maxTokens ?? 1400,
      stream: false,
      chat_template_kwargs: { enable_thinking: false },
    };
    if (options.json) body.response_format = { type: "json_object" };
    let data: ChatResponse;
    try {
      data = await this.postJson<ChatResponse>(`${this.baseUrl}/chat/completions`, body, label);
    } catch (error) {
      // Some models on the gateway reject optional fields. Retry once with the core fields only.
      if (error instanceof NvidiaError && (error.status === 400 || error.status === 422) && /chat_template_kwargs|enable_thinking|response_format/i.test(error.message)) {
        const minimal: Record<string, unknown> = { ...body };
        delete minimal.chat_template_kwargs;
        delete minimal.response_format;
        delete minimal.top_p;
        data = await this.postJson<ChatResponse>(`${this.baseUrl}/chat/completions`, minimal, label);
      } else {
        throw error;
      }
    }
    return answerFrom(data, label);
  }

  async chat(messages: AIMessage[], options: ChatOptions = {}): Promise<string> {
    if (!messages.some((message) => message.role === "user" || message.role === "assistant")) {
      throw new Error("Write a message first.");
    }
    return this.complete(messages, {
      temperature: options.temperature ?? 0.4,
      maxTokens: options.maxTokens ?? 1400,
      json: options.json,
      label: "NVIDIA",
    });
  }

  async structured<T>(messages: AIMessage[], options: StructuredOptions): Promise<T> {
    const text = await this.chat(messages, {
      json: true,
      temperature: 0.3,
      maxTokens: 8192,
      task: options.task,
    });
    return parseJsonLoose<T>(text);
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
    const model = this.options.transcribeModel || this.options.visionModel;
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
    const buildBody = (style: "url" | "inline") => ({
      model,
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
      chat_template_kwargs: { enable_thinking: false },
    });
    let data: ChatResponse;
    try {
      data = await this.postJson<ChatResponse>(`${this.baseUrl}/chat/completions`, buildBody("url"), "NVIDIA transcription");
    } catch (error) {
      if (!(error instanceof NvidiaError)) throw error;
      if ((isWav || isMp3) && [400, 415, 422].includes(error.status)) {
        // Some gateways take the OpenAI-style input_audio part instead of audio_url for WAV/MP3.
        data = await this.postJson<ChatResponse>(`${this.baseUrl}/chat/completions`, buildBody("inline"), "NVIDIA transcription");
      } else if ([400, 413, 415, 422].includes(error.status)) {
        throw new NvidiaError(`${error.message} NVIDIA transcription accepts WAV and MP3 audio; convert this file to MP3 or WAV and try again.`, error.status);
      } else {
        throw error;
      }
    }
    const result = parseTranscript(answerFrom(data, "NVIDIA"), input.durationSec, "NVIDIA");
    return { text: result.text, segments: result.segments, language: result.language };
  }

  async scoreSpeech(input: {
    target: string;
    recognized?: string;
    language?: string;
    audio?: Buffer;
    mime?: string;
  }): Promise<SpeechScore> {
    // Nemotron audio input gives a transcript, not phoneme scores. If no transcript is
    // supplied, transcribe the audio and compare words against the target.
    return scoreSpeechByWords({
      target: input.target,
      recognized: input.recognized,
      label: "NVIDIA Nemotron",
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

  async synthesizeSpeech(input: { text: string; speed?: number; language?: string }): Promise<SpeechAudio> {
    const language = resolveMagpieLanguage(input.language, this.options.ttsLanguage);
    const isDefaultLanguage = language.toLowerCase() === this.options.ttsLanguage.trim().toLowerCase();
    const voice = isDefaultLanguage ? this.options.ttsVoice : (this.voices[language.toLowerCase()] ?? "");
    if (!isDefaultLanguage && !voice) {
      throw new Error(`No NVIDIA voice is configured for ${language}. Add one with NVIDIA_TTS_VOICES or let the browser read this language.`);
    }
    const pieces = splitText(input.text, TTS_REQUEST_CHARS);
    if (pieces.length === 0) throw new Error("Write something to read aloud first.");
    const buffers: Buffer[] = [];
    for (const piece of pieces) {
      const form = new FormData();
      form.append("text", piece);
      form.append("language", language);
      if (voice) form.append("voice", voice);
      form.append("encoding", "LINEAR_PCM");
      form.append("sample_rate_hz", "22050");
      let response: Response;
      try {
        response = await fetch(`${this.ttsBase}/v1/audio/synthesize`, {
          method: "POST",
          headers: { Authorization: `Bearer ${this.apiKey}` },
          body: form,
          signal: AbortSignal.timeout(120_000),
        });
      } catch (error) {
        throw new NvidiaError(`Could not reach NVIDIA speech: ${(error as Error).message}`, 0);
      }
      const raw: Buffer = Buffer.from(await response.arrayBuffer());
      if (!response.ok) {
        const text = raw.toString("utf8");
        let data: unknown = null;
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
        throw new NvidiaError(`NVIDIA speech request failed (${response.status}): ${errorMessage(data, text, response.statusText)}`, response.status);
      }
      const mime = (response.headers.get("content-type") || "").toLowerCase();
      if (raw.length >= 4 && raw.subarray(0, 4).toString("ascii") === "RIFF") buffers.push(raw);
      else if (/pcm|l16/.test(mime)) buffers.push(pcmToWav(raw, 22050));
      else if (mime.includes("json") || mime.startsWith("text/")) {
        throw new NvidiaError("NVIDIA speech returned text instead of audio. Check NVIDIA_TTS_VOICE and NVIDIA_TTS_LANGUAGE.", 502);
      } else {
        throw new NvidiaError("NVIDIA speech returned an unexpected audio format. The browser voice will read it instead.", 502);
      }
    }
    let merged: Buffer;
    try {
      merged = concatWav(buffers);
    } catch (error) {
      throw new NvidiaError(`NVIDIA speech chunks could not be joined: ${(error as Error).message}`, 502);
    }
    if (merged.length === 0) throw new NvidiaError("NVIDIA speech returned empty audio.", 502);
    return { audioBase64: merged.toString("base64"), mime: "audio/wav", browserFallback: false };
  }

  async embed(texts: string[], options: EmbedOptions = {}): Promise<number[][]> {
    if (texts.length === 0) return [];
    const purpose = options.purpose === "query" ? "query" : "passage";
    const results: number[][] = [];
    for (let offset = 0; offset < texts.length; offset += 64) {
      const batch = texts.slice(offset, offset + 64);
      const body: Record<string, unknown> = {
        model: this.options.embeddingModel,
        input: batch.map((text) => text.slice(0, 8000) || " "),
        input_type: purpose,
        encoding_format: "float",
        truncate: "END",
      };
      if (this.options.embeddingDimensions > 0) body.dimensions = this.options.embeddingDimensions;
      const data = await this.postJson<{ data?: { embedding?: unknown; index?: number }[] }>(`${this.baseUrl}/embeddings`, body, "NVIDIA embeddings");
      const rows = data.data ?? [];
      if (rows.length !== batch.length) throw new Error(`NVIDIA returned ${rows.length} embeddings for ${batch.length} inputs.`);
      const sorted = [...rows].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      for (const row of sorted) {
        if (!Array.isArray(row.embedding) || row.embedding.length === 0) throw new Error("NVIDIA returned an empty embedding.");
        results.push(row.embedding as number[]);
      }
    }
    return results;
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
      throw new Error("This PDF has no selectable text. NVIDIA NIM cannot read scanned PDFs directly. Use a PDF with text, upload a photo of each page, or set AI_PROVIDER=gemini.");
    }
    this.assertInlineLimit(input.data);
    const text = await this.complete(
      [
        {
          role: "user",
          content:
            "Transcribe all readable text from this image exactly, keeping math symbols and line breaks. If it is a photo of a homework problem, include the full problem statement. Do not solve it. Return only the text.",
          images: [{ mime: input.mime, base64: input.data.toString("base64") }],
        },
      ],
      { model: this.options.visionModel, temperature: 0.2, maxTokens: 1600, behaviorRules: false, label: "NVIDIA vision" },
    );
    return { text: text.trim() };
  }
}
