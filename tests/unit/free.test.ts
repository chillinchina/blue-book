import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { FreeProvider, FREE_AI_MAX_INLINE_BYTES, type FreeOptions } from "../../apps/server/src/ai/free";
import {
  buildFreeRoutes,
  DEFAULT_FREE_BACKUP_CHAT_MODELS,
  DEFAULT_FREE_BACKUP_VISION_MODELS,
  DEFAULT_FREE_CHAT_MODELS,
  DEFAULT_FREE_VISION_MODELS,
  FREE_EXTRA_GATEWAY_IDS,
  type FreeRoute,
} from "../../apps/server/src/ai/freeRoutes";
import { buildConfig } from "../../apps/server/src/config";
import { MISSING_GRADE_FIELDS } from "../../apps/server/src/ai/grading";
import { EMBEDDING_DIM } from "../../apps/server/src/ai/mock";

interface Captured {
  path: string;
  headers: http.IncomingHttpHeaders;
  json: Record<string, unknown> | null;
  raw: Buffer;
}
type Reply = { status?: number; json?: unknown; delayMs?: number };

const THINK_OPEN = "\u003cthink\u003e";
const THINK_CLOSE = "\u003c/think\u003e";
const NESTED_503 = {
  status: 503,
  json: {
    error: {
      message: "Provider returned error",
      metadata: { provider_name: "Nvidia", raw: JSON.stringify({ error: { message: "content safety screening is temporarily unavailable" } }) },
    },
  },
};

let server: http.Server;
let rootUrl = "";
let baseUrl = "";
let backupUrl = "";
const captured: Captured[] = [];
let responder: (req: Captured) => Reply = () => ({ json: {} });

function makeProvider(overrides: Partial<FreeOptions> = {}) {
  return new FreeProvider({
    baseUrl,
    chatModel: "free/chat",
    visionModel: "free-vl",
    backupUrl,
    backupChatModel: "kilo-auto/free",
    backupVisionModel: "kilo-vl",
    transcribeUrl: backupUrl,
    transcribeModel: "omni-free",
    ...overrides,
  });
}

function chatReply(message: Record<string, unknown>, finish = "stop") {
  return { json: { choices: [{ message: { role: "assistant", ...message }, finish_reason: finish }] } };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      let json: Record<string, unknown> | null = null;
      try {
        json = raw.length ? (JSON.parse(raw.toString("utf8")) as Record<string, unknown>) : null;
      } catch {
        json = null;
      }
      const entry: Captured = { path: req.url ?? "", headers: req.headers, json, raw };
      captured.push(entry);
      const reply = responder(entry);
      const send = () => {
        if (res.destroyed || res.writableEnded) return;
        res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(reply.json ?? {}));
      };
      if (reply.delayMs) setTimeout(send, reply.delayMs);
      else send();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  rootUrl = `http://127.0.0.1:${address.port}`;
  baseUrl = `${rootUrl}/freeai`;
  backupUrl = `${rootUrl}/kilo`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  captured.length = 0;
  responder = () => ({ json: {} });
});

describe("Free AI keyless provider", () => {
  it("chats on the primary gateway without an API key and adds the Blue Book behavior rules", async () => {
    responder = () => chatReply({ content: "Plants make sugar from light." });
    const reply = await makeProvider().chat([{ role: "user", content: "Explain photosynthesis." }], { temperature: 0.4 });
    expect(reply).toBe("Plants make sugar from light.");
    expect(captured).toHaveLength(1);
    const call = captured[0];
    expect(call.path).toBe("/freeai/chat/completions");
    expect(call.headers.authorization).toBeUndefined();
    expect(call.json?.model).toBe("free/chat");
    expect(call.json?.stream).toBe(false);
    const messages = call.json?.messages as { role: string; content: string }[];
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("You are Blue Book");
    expect(messages[1]).toEqual({ role: "user", content: "Explain photosynthesis." });
  });

  it("falls back to the backup gateway when the primary fails", async () => {
    responder = (req) => (req.path.startsWith("/freeai") ? NESTED_503 : chatReply({ content: "Backup reply" }));
    const reply = await makeProvider().chat([{ role: "user", content: "hi" }]);
    expect(reply).toBe("Backup reply");
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
    expect(captured[0].json?.model).toBe("free/chat");
    expect(captured[1].json?.model).toBe("kilo-auto/free");
    expect(captured[1].headers.authorization).toBeUndefined();
  });

  it("starts the backup gateway in parallel when the primary is slow, so answers stay fast", async () => {
    responder = (req) =>
      req.path.startsWith("/freeai") ? { ...chatReply({ content: "Slow primary" }), delayMs: 500 } : chatReply({ content: "Fast backup" });
    const started = Date.now();
    const reply = await makeProvider({ hedgeDelayMs: 30 }).chat([{ role: "user", content: "hi" }]);
    const elapsed = Date.now() - started;
    expect(reply).toBe("Fast backup");
    expect(elapsed).toBeLessThan(350);
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
    // Let the delayed primary reply finish so it cannot leak into the next test.
    await new Promise((resolve) => setTimeout(resolve, 550));
  });

  it("hedges structured JSON requests when the primary is slow and keeps the first valid result", async () => {
    responder = (req) =>
      req.path.startsWith("/freeai")
        ? { ...chatReply({ content: '{"cards":[{"front":"Slow Q","back":"Slow A"}]}' }), delayMs: 500 }
        : chatReply({ content: '{"cards":[{"front":"Fast Q","back":"Fast A"}]}' });
    const started = Date.now();
    const result = await makeProvider({ structuredHedgeDelayMs: 30 }).structured<{ cards: { front: string; back: string }[] }>(
      [{ role: "user", content: "Make cards" }],
      { schema: {}, task: "flashcards" },
    );
    expect(result.cards[0].front).toBe("Fast Q");
    expect(Date.now() - started).toBeLessThan(350);
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
    expect(captured[0].json?.max_tokens).toBe(8192);
    expect(captured[1].json?.max_tokens).toBe(8192);
    await new Promise((resolve) => setTimeout(resolve, 550));
  });

  it("ignores reasoning text, strips think tags, and explains cut-off or empty replies", async () => {
    responder = () => chatReply({ content: `${THINK_OPEN}plan${THINK_CLOSE}Final`, reasoning: "thinking" });
    expect(await makeProvider().chat([{ role: "user", content: "hi" }])).toBe("Final");
    responder = () => chatReply({ content: "", reasoning: "only thinking" }, "length");
    await expect(makeProvider().chat([{ role: "user", content: "hi" }])).rejects.toThrow(/ran out of tokens/);
    responder = () => chatReply({ content: "", reasoning: "only thinking" });
    await expect(makeProvider().chat([{ role: "user", content: "hi" }])).rejects.toThrow(/reasoning but no final answer/);
    responder = () => chatReply({ content: "   " });
    await expect(makeProvider().chat([{ role: "user", content: "hi" }])).rejects.toThrow(/empty answer/);
    captured.length = 0;
    await expect(makeProvider().chat([{ role: "system", content: "rules" }])).rejects.toThrow(/Write a message first/);
    expect(captured).toHaveLength(0);
  });

  it("asks for JSON and retries without response_format when a free route rejects it", async () => {
    let calls = 0;
    responder = () => {
      calls += 1;
      if (calls === 1) return { status: 400, json: { error: { message: "response_format is not supported by this model" } } };
      return chatReply({ content: '```json\n{"cards":[{"front":"Q","back":"A"}]}\n```' });
    };
    const result = await makeProvider().structured<{ cards: { front: string; back: string }[] }>([{ role: "user", content: "Make cards" }], {
      schema: {},
      task: "flashcards",
    });
    expect(result.cards[0]).toEqual({ front: "Q", back: "A" });
    expect(captured).toHaveLength(2);
    expect(captured[0].path).toBe("/freeai/chat/completions");
    expect(captured[0].json?.response_format).toEqual({ type: "json_object" });
    expect(captured[1].path).toBe("/freeai/chat/completions");
    expect(captured[1].json?.response_format).toBeUndefined();
    expect(captured[0].json?.max_tokens).toBe(8192);
  });

  it("falls back to the backup gateway when the primary returns text that is not valid JSON", async () => {
    responder = (req) =>
      req.path.startsWith("/freeai")
        ? chatReply({ content: "Sorry, I cannot write JSON today." })
        : chatReply({ content: '{"cards":[{"front":"Backup Q","back":"Backup A"}]}' });
    const result = await makeProvider().structured<{ cards: { front: string; back: string }[] }>([{ role: "user", content: "Make cards" }], {
      schema: {},
      task: "flashcards",
    });
    expect(result.cards[0]).toEqual({ front: "Backup Q", back: "Backup A" });
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
    expect(captured[0].json?.max_tokens).toBe(8192);
    expect(captured[1].json?.max_tokens).toBe(8192);
    expect(captured[1].json?.model).toBe("kilo-auto/free");
    expect(captured[1].json?.response_format).toEqual({ type: "json_object" });
  });

  it("tries the backup gateway when the primary grading reply is missing fields, and fails clearly when both are incomplete", async () => {
    const validate = (value: unknown) => {
      const row = value as { score?: unknown; feedback?: unknown } | null;
      if (typeof row?.score !== "number" || typeof row?.feedback !== "string" || !row.feedback.trim()) throw new Error(MISSING_GRADE_FIELDS);
    };
    responder = (req) =>
      req.path.startsWith("/freeai")
        ? chatReply({ content: '{"feedback":"Good work, but no score."}' })
        : chatReply({ content: '{"score":88,"correct":true,"feedback":"Clear explanation."}' });
    const result = await makeProvider().structured<{ score: number; feedback: string }>([{ role: "user", content: "Grade it" }], {
      schema: {},
      task: "grade_open",
      validate,
    });
    expect(result.score).toBe(88);
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
    captured.length = 0;
    responder = () => chatReply({ content: '{"feedback":"Still no score."}' });
    await expect(
      makeProvider().structured([{ role: "user", content: "Grade it" }], { schema: {}, task: "grade_open", validate }),
    ).rejects.toThrow(/Free AI could not complete that request.*missing a score or feedback.*\|.*missing a score or feedback/);
    expect(captured).toHaveLength(2);
  });

  it("reports rate limits and nested gateway details clearly when both gateways fail", async () => {
    responder = () => ({ status: 429, json: { error: { message: "Rate limit exceeded" } } });
    await expect(makeProvider().chat([{ role: "user", content: "hi" }])).rejects.toThrow(
      /Free AI could not complete that request.*Free AI rate limit reached \(429\).*Free AI backup rate limit reached \(429\).*Wait a minute.*Gemini or NVIDIA/,
    );
    captured.length = 0;
    responder = () => NESTED_503;
    await expect(makeProvider().chat([{ role: "user", content: "hi" }])).rejects.toThrow(
      /Free AI request failed \(503\): Provider returned error: content safety screening is temporarily unavailable \(Nvidia\).*Free AI backup request failed \(503\)/,
    );
    expect(captured).toHaveLength(2);
    // The backup gateway gets a larger token budget because reasoning models can spend a small budget before writing.
    expect(captured[0].json?.max_tokens).toBe(1400);
    expect(captured[1].json?.max_tokens).toBe(3200);
    captured.length = 0;
    responder = (req) => (req.path.startsWith("/freeai") ? { status: 429, json: { error: { message: "Daily limit reached" } } } : chatReply({ content: "Later" }));
    expect(await makeProvider().chat([{ role: "user", content: "hi" }])).toBe("Later");
    expect(captured[1].json?.max_tokens).toBe(3200);
    responder = () => ({ status: 429, json: { error: { message: "Daily limit reached" } } });
    captured.length = 0;
    await expect(makeProvider().chat([{ role: "user", content: "hi" }], { maxTokens: 1200 })).rejects.toThrow(
      /Free AI rate limit reached \(429\): Daily limit reached\. This gateway's free daily limit is used up\. Try again later/,
    );
    expect(captured[1].json?.max_tokens).toBe(3200);
  });

  it("transcribes WAV audio with an audio_url data link and no key", async () => {
    responder = () => chatReply({ content: JSON.stringify({ language: "English", segments: [{ start: 0, end: 5, text: "Welcome to biology." }] }) });
    const result = await makeProvider().transcribe({ data: Buffer.from("wav-bytes"), mime: "audio/wav", durationSec: 5, title: "Bio 101" });
    expect(result.text).toBe("Welcome to biology.");
    expect(result.language).toBe("English");
    expect(result.segments[0]).toMatchObject({ start: 0, end: 5, text: "Welcome to biology.", speaker: "Instructor" });
    const call = captured[0];
    expect(call.path).toBe("/kilo/chat/completions");
    expect(call.headers.authorization).toBeUndefined();
    expect(call.json?.model).toBe("omni-free");
    const parts = (call.json?.messages as { content: { type: string; text?: string; audio_url?: { url: string } }[] }[])[0].content;
    expect(parts[0].type).toBe("text");
    expect(parts[0].text).toContain("Bio 101");
    expect(parts[1].type).toBe("audio_url");
    expect(parts[1].audio_url?.url).toBe(`data:audio/wav;base64,${Buffer.from("wav-bytes").toString("base64")}`);
  });

  it("retries WAV transcription with input_audio, keeps format guidance, and rejects oversized audio", async () => {
    let calls = 0;
    responder = () => {
      calls += 1;
      if (calls === 1) return { status: 422, json: { error: { message: "audio_url is not supported for this model" } } };
      return chatReply({ content: "Hello there." });
    };
    const result = await makeProvider().transcribe({ data: Buffer.from("wav-bytes"), mime: "audio/wav", durationSec: 3 });
    expect(result.text).toBe("Hello there.");
    expect(captured).toHaveLength(2);
    const parts = (captured[1].json?.messages as { content: Record<string, unknown>[] }[])[0].content;
    expect(parts[1]).toEqual({
      type: "input_audio",
      input_audio: { data: Buffer.from("wav-bytes").toString("base64"), format: "wav" },
    });
    captured.length = 0;
    await expect(makeProvider().transcribe({ data: Buffer.alloc(FREE_AI_MAX_INLINE_BYTES + 1), mime: "audio/mpeg" })).rejects.toThrow(/about 15 MB/);
    expect(captured).toHaveLength(0);
    responder = () => ({ status: 400, json: { error: { message: "Unsupported audio format" } } });
    await expect(makeProvider().transcribe({ data: Buffer.from("webm"), mime: "audio/webm" })).rejects.toThrow(/convert this file to MP3 or WAV/);
  });

  it("scores speech by transcribing audio and aligning words with the target", async () => {
    responder = () => chatReply({ content: JSON.stringify({ segments: [{ start: 0, end: 2, text: "hola amigo" }] }) });
    const first = await makeProvider().scoreSpeech({ target: "hola amigo", audio: Buffer.from("wav"), mime: "audio/wav" });
    expect(first.providerSupportsPhonemes).toBe(false);
    expect(first.words.map((word) => word.word)).toEqual(["hola", "amigo"]);
    expect(first.overall).toBe(96);
    expect(first.tips.join(" ")).toContain("Free AI");
    captured.length = 0;
    const second = await makeProvider().scoreSpeech({ target: "hola amigo", recognized: "hola" });
    expect(captured).toHaveLength(0);
    expect(second.words[0].score).toBe(96);
    expect(second.words[1].score).toBe(55);
  });

  it("asks the browser to read aloud because the free gateways have no speech model", async () => {
    const audio = await makeProvider().synthesizeSpeech({ text: "Hola, ¿cómo estás?", speed: 0.8, language: "es-ES" });
    expect(audio).toEqual({ browserFallback: true });
    expect(captured).toHaveLength(0);
  });

  it("embeds text locally so notes search works without a key", async () => {
    const provider = makeProvider();
    const [a, b, c] = await provider.embed(["mitosis cell division", "cell division and mitosis", "spanish grammar subjunctive"]);
    expect(a).toHaveLength(EMBEDDING_DIM);
    expect(a).toEqual((await provider.embed(["mitosis cell division"]))[0]);
    const dot = (x: number[], y: number[]) => x.reduce((sum, value, index) => sum + value * y[index], 0);
    expect(dot(a, b)).toBeGreaterThan(dot(a, c));
    expect(captured).toHaveLength(0);
  });

  it("reads images with the vision model, falls back to the backup gateway, and rejects scanned PDFs", async () => {
    const png = Buffer.from("png-bytes");
    responder = () => chatReply({ content: "BLUE BOOK 42" });
    const result = await makeProvider().extractText({ kind: "image", data: png, mime: "image/png" });
    expect(result.text).toBe("BLUE BOOK 42");
    expect(captured).toHaveLength(1);
    const call = captured[0];
    expect(call.path).toBe("/freeai/chat/completions");
    expect(call.headers.authorization).toBeUndefined();
    expect(call.json?.model).toBe("free-vl");
    const messages = call.json?.messages as { role: string; content: { type: string; text?: string; image_url?: { url: string } }[] }[];
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("user");
    expect(messages[0].content[0].text).toContain("Transcribe all readable text");
    expect(messages[0].content[1]).toEqual({ type: "image_url", image_url: { url: `data:image/png;base64,${png.toString("base64")}` } });
    captured.length = 0;

    responder = (req) => (req.path.startsWith("/freeai") ? { status: 429, json: { error: { message: "Too many requests" } } } : chatReply({ content: "Backup text" }));
    const backup = await makeProvider().extractText({ kind: "image", data: png, mime: "image/png" });
    expect(backup.text).toBe("Backup text");
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
    expect(captured[1].json?.model).toBe("kilo-vl");
    captured.length = 0;

    responder = () => NESTED_503;
    await expect(makeProvider().extractText({ kind: "image", data: png, mime: "image/png" })).rejects.toThrow(
      /Free AI vision request failed \(503\): Provider returned error: content safety screening is temporarily unavailable \(Nvidia\).*Free AI vision backup request failed \(503\)/,
    );
    captured.length = 0;

    await expect(makeProvider().extractText({ kind: "pdf", data: Buffer.from("%PDF-1.4 not a real pdf"), mime: "application/pdf" })).rejects.toThrow(/scanned PDFs/);
    await expect(makeProvider().extractText({ kind: "image", data: Buffer.alloc(FREE_AI_MAX_INLINE_BYTES + 1), mime: "image/png" })).rejects.toThrow(/about 15 MB/);
    expect(captured).toHaveLength(0);
  });

  it("falls back to local OCR when both vision gateways fail, and reports when local OCR cannot help", async () => {
    const png = Buffer.from("png-bytes");
    const localCalls: Buffer[] = [];
    const provider = makeProvider({
      ocrFallback: async (data) => {
        localCalls.push(data);
        return "BLUE BOOK 42";
      },
    });

    // A working gateway skips local OCR.
    responder = () => chatReply({ content: "Gateway text" });
    await expect(provider.extractText({ kind: "image", data: png, mime: "image/png" })).resolves.toEqual({ text: "Gateway text" });
    expect(localCalls).toHaveLength(0);
    captured.length = 0;

    // Both gateways down: local OCR reads the image instead of failing.
    responder = () => NESTED_503;
    await expect(provider.extractText({ kind: "image", data: png, mime: "image/png" })).resolves.toEqual({ text: "BLUE BOOK 42" });
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
    expect(localCalls).toEqual([png]);
    captured.length = 0;

    // An empty gateway answer is not accepted as text either.
    responder = () => chatReply({ content: "   " });
    await expect(provider.extractText({ kind: "image", data: png, mime: "image/png" })).resolves.toEqual({ text: "BLUE BOOK 42" });
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
    expect(localCalls).toHaveLength(2);
    captured.length = 0;

    // Local OCR that finds no text, or fails, keeps the gateway errors in the message.
    responder = () => NESTED_503;
    await expect(makeProvider({ ocrFallback: async () => "  " }).extractText({ kind: "image", data: png, mime: "image/png" })).rejects.toThrow(
      /content safety screening is temporarily unavailable.*Local OCR found no readable text/,
    );
    captured.length = 0;
    await expect(
      makeProvider({
        ocrFallback: async () => {
          throw new Error("worker missing");
        },
      }).extractText({ kind: "image", data: png, mime: "image/png" }),
    ).rejects.toThrow(/Local OCR failed: worker missing/);
    captured.length = 0;

    // A non-Error rejection still becomes a readable error with the format hint.
    await expect(
      makeProvider({
        ocrFallback: async () => {
          throw "Error: Error attempting to read image.";
        },
      }).extractText({ kind: "image", data: png, mime: "image/png" }),
    ).rejects.toThrow(/Local OCR failed: Error attempting to read image\. The local fallback works with PNG, JPG, and WebP images/);
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
  });

  it("ships a large default pool of chat models and image readers across many free gateways", () => {
    const routes = buildFreeRoutes({
      primaryUrl: baseUrl,
      primaryChatModels: DEFAULT_FREE_CHAT_MODELS,
      primaryVisionModels: DEFAULT_FREE_VISION_MODELS,
      backupUrl,
      backupChatModels: DEFAULT_FREE_BACKUP_CHAT_MODELS,
      backupVisionModels: DEFAULT_FREE_BACKUP_VISION_MODELS,
      extraGateways: [...FREE_EXTRA_GATEWAY_IDS],
    });
    const chatKeys = new Set(routes.chat.map((route) => `${route.gateway}:${route.model}`));
    const visionKeys = new Set(routes.vision.map((route) => `${route.gateway}:${route.model}`));
    const gateways = new Set([...routes.chat, ...routes.vision].map((route) => route.gateway));
    expect(chatKeys.size).toBeGreaterThanOrEqual(50);
    expect(visionKeys.size).toBeGreaterThanOrEqual(15);
    expect(gateways.size).toBeGreaterThanOrEqual(8);
    // OCR-specific fast readers are in the default vision pool.
    expect(routes.vision.some((route) => route.model === "lightonai/lightonocr-3-4b")).toBe(true);
    expect(routes.vision.some((route) => route.model === "Qwen2.5-VL-72B-Instruct")).toBe(true);
    // Extra gateways can be disabled selectively.
    const primaryOnly = buildFreeRoutes({
      primaryUrl: baseUrl,
      primaryChatModels: ["auto-fast"],
      primaryVisionModels: ["qwen-vl"],
      backupUrl: "",
      backupChatModels: [],
      backupVisionModels: [],
      extraGateways: [],
    });
    expect(primaryOnly.chat).toHaveLength(1);
    expect(primaryOnly.vision).toHaveLength(1);
    const provider = makeProvider({ chatRoutes: routes.chat, visionRoutes: routes.vision });
    expect(provider.poolInfo()).toEqual({ chatModels: chatKeys.size, visionModels: visionKeys.size, gateways: gateways.size });
  });

  it("races three routes across gateways with a short stagger and returns the first fast answer", async () => {
    const routes: FreeRoute[] = ["/gw1", "/gw2", "/gw3"].map((prefix) => ({
      endpoint: `${rootUrl}${prefix}/chat/completions`,
      model: "m",
      label: prefix.slice(1).toUpperCase(),
      gateway: prefix.slice(1),
      tier: 0,
      timeoutMs: 5_000,
    }));
    responder = (req) => {
      if (req.path.startsWith("/gw2")) return chatReply({ content: "Fast second gateway" });
      return { ...chatReply({ content: "Slow gateway" }), delayMs: 500 };
    };
    const started = Date.now();
    const reply = await makeProvider({ chatRoutes: routes, hedgeDelayMs: 25 }).chat([{ role: "user", content: "hi" }]);
    expect(reply).toBe("Fast second gateway");
    expect(Date.now() - started).toBeLessThan(300);
    expect(captured.some((entry) => entry.path === "/gw2/chat/completions")).toBe(true);
    expect(captured.length).toBeLessThanOrEqual(2);
    await new Promise((resolve) => setTimeout(resolve, 550));
  });

  it("skips a gateway that hit its daily limit on the next request instead of trying it again", async () => {
    const routes: FreeRoute[] = [
      { endpoint: `${rootUrl}/limited/chat/completions`, model: "m1", label: "Limited", gateway: "limited", tier: 0, timeoutMs: 5_000 },
      { endpoint: `${rootUrl}/healthy/chat/completions`, model: "m2", label: "Healthy", gateway: "healthy", tier: 1, timeoutMs: 5_000 },
    ];
    responder = (req) =>
      req.path.startsWith("/limited")
        ? { status: 429, json: { error: { message: "Daily limit reached" } } }
        : chatReply({ content: "Healthy reply" });
    const provider = makeProvider({ chatRoutes: routes });
    await expect(provider.chat([{ role: "user", content: "first" }])).resolves.toBe("Healthy reply");
    expect(captured.map((entry) => entry.path)).toEqual(["/limited/chat/completions", "/healthy/chat/completions"]);
    captured.length = 0;
    await expect(provider.chat([{ role: "user", content: "second" }])).resolves.toBe("Healthy reply");
    // The daily-limited gateway stays cooling down, so the second call never touches it.
    expect(captured.map((entry) => entry.path)).toEqual(["/healthy/chat/completions"]);
  });

  it("uses fast OCR readers first for images in the pool and falls over to another vision route", async () => {
    const routes: FreeRoute[] = [
      { endpoint: `${rootUrl}/vslow/chat/completions`, model: "slow-vl", label: "Slow vision", gateway: "vslow", tier: 0, maxTokens: 1600, timeoutMs: 5_000 },
      { endpoint: `${rootUrl}/vocr/chat/completions`, model: "ocr-vl", label: "OCR vision", gateway: "vocr", tier: 1, maxTokens: 1600, timeoutMs: 5_000 },
    ];
    responder = (req) =>
      req.path.startsWith("/vslow")
        ? { status: 429, json: { error: { message: "Too many requests" } } }
        : chatReply({ content: "HELLO 42" });
    const result = await makeProvider({ visionRoutes: routes, visionHedgeDelayMs: 10 }).extractText({ kind: "image", data: Buffer.from("png"), mime: "image/png" });
    expect(result.text).toBe("HELLO 42");
    expect(captured.map((entry) => entry.path)).toEqual(["/vslow/chat/completions", "/vocr/chat/completions"]);
    expect(captured[1].json?.model).toBe("ocr-vl");
    expect(captured[1].json?.max_tokens).toBe(1600);
    captured.length = 0;
    // A healthy primary OCR reader wins without calling the backup.
    responder = () => chatReply({ content: "FAST OCR" });
    const fast = await makeProvider({ visionRoutes: routes, visionHedgeDelayMs: 10 }).extractText({ kind: "image", data: Buffer.from("png"), mime: "image/png" });
    expect(fast.text).toBe("FAST OCR");
    expect(captured).toHaveLength(1);
    expect(captured[0].path).toBe("/vslow/chat/completions");
  });

  it("tries several structured routes until one returns valid JSON that passes validation", async () => {
    const routes: FreeRoute[] = ["/s1", "/s2", "/s3"].map((prefix) => ({
      endpoint: `${rootUrl}${prefix}/chat/completions`,
      model: "json-model",
      label: prefix.slice(1).toUpperCase(),
      gateway: prefix.slice(1),
      tier: 0,
      timeoutMs: 5_000,
      structuredTimeoutMs: 5_000,
    }));
    responder = (req) => {
      if (req.path.startsWith("/s1")) return chatReply({ content: '{"cards":[{"front":"Good Q","back":"Good A"}]}' });
      if (req.path.startsWith("/s2")) return chatReply({ content: "not json" });
      return chatReply({ content: '{"cards":[{"front":"Bad","back":"Missing fields"}]}' });
    };
    const validate = (value: unknown) => {
      const cards = (value as { cards?: { front?: unknown; back?: unknown }[] } | null)?.cards;
      if (!Array.isArray(cards) || !cards.length || typeof cards[0]?.front !== "string" || typeof cards[0]?.back !== "string" || cards[0].back === "Missing fields") {
        throw new Error("incomplete cards");
      }
    };
    const result = await makeProvider({ chatRoutes: routes, structuredHedgeDelayMs: 15 }).structured<{ cards: { front: string; back: string }[] }>(
      [{ role: "user", content: "Make cards" }],
      { schema: {}, task: "flashcards", validate },
    );
    expect(result.cards[0]).toEqual({ front: "Good Q", back: "Good A" });
    expect(captured.map((entry) => entry.path).sort()).toEqual(["/s1/chat/completions", "/s2/chat/completions", "/s3/chat/completions"]);
    expect(captured.every((entry) => entry.json?.response_format !== undefined && entry.json?.max_tokens === 8192)).toBe(true);
  });

  it("keeps a slot for healthy lower-tier routes when every tier-0 route fails", async () => {
    const routes: FreeRoute[] = [
      ...Array.from({ length: 8 }, (_, index) => ({
        endpoint: `${rootUrl}/t0-${index + 1}/chat/completions`,
        model: "tier0-model",
        label: `Tier0 ${index + 1}`,
        gateway: `t0-${index + 1}`,
        tier: 0,
        timeoutMs: 5_000,
      })),
      { endpoint: `${rootUrl}/t1/chat/completions`, model: "tier1-model", label: "Tier1", gateway: "t1", tier: 1, timeoutMs: 5_000 },
    ];
    responder = (req) =>
      req.path.startsWith("/t1")
        ? chatReply({ content: "Tier 1 answered" })
        : { status: 500, json: { error: { message: "upstream failed" } } };
    // With a tight two-route budget, the first attempt goes to tier 0 and the second is kept for tier 1.
    const reply = await makeProvider({ chatRoutes: routes, hedgeDelayMs: 5, maxAttempts: 2 }).chat([{ role: "user", content: "hi" }]);
    expect(reply).toBe("Tier 1 answered");
    expect(captured).toHaveLength(2);
    expect(captured[0].path).toMatch(/^\/t0-\d+\/chat\/completions$/);
    expect(captured[1].path).toBe("/t1/chat/completions");
    expect(captured[1].json?.model).toBe("tier1-model");
  });

  it("skips the rest of a gateway during the same request after it hits its daily limit", async () => {
    const routes: FreeRoute[] = [
      { endpoint: `${rootUrl}/same/chat/completions`, model: "m1", label: "Same", gateway: "same", tier: 0, timeoutMs: 5_000 },
      { endpoint: `${rootUrl}/same/chat/completions`, model: "m2", label: "Same", gateway: "same", tier: 0, timeoutMs: 5_000 },
      { endpoint: `${rootUrl}/other/chat/completions`, model: "m3", label: "Other", gateway: "other", tier: 1, timeoutMs: 5_000 },
    ];
    responder = (req) =>
      req.path.startsWith("/same")
        ? { status: 429, json: { error: { message: "Daily limit reached" } } }
        : chatReply({ content: "Other gateway reply" });
    const reply = await makeProvider({ chatRoutes: routes, hedgeDelayMs: 5 }).chat([{ role: "user", content: "hi" }]);
    expect(reply).toBe("Other gateway reply");
    expect(captured.map((entry) => entry.path)).toEqual(["/same/chat/completions", "/other/chat/completions"]);
  });

  it("treats a 402 free-limit response as a rate limit and moves to the next route", async () => {
    const routes: FreeRoute[] = [
      { endpoint: `${rootUrl}/p1/chat/completions`, model: "m1", label: "First", gateway: "p1", tier: 0, timeoutMs: 5_000 },
      { endpoint: `${rootUrl}/p2/chat/completions`, model: "m2", label: "Second", gateway: "p2", tier: 1, timeoutMs: 5_000 },
    ];
    responder = (req) =>
      req.path.startsWith("/p1")
        ? { status: 402, json: { error: { code: "FREE_LIMIT", message: "Free limit reached: 1 reply every 45 seconds per network" } } }
        : chatReply({ content: "Second route reply" });
    await expect(makeProvider({ chatRoutes: routes }).chat([{ role: "user", content: "hi" }])).resolves.toBe("Second route reply");
    expect(captured.map((entry) => entry.path)).toEqual(["/p1/chat/completions", "/p2/chat/completions"]);
  });

  it("reports gateway errors without a local OCR message when local OCR is unavailable (hosted Worker)", async () => {
    responder = () => NESTED_503;
    let message = "";
    try {
      await makeProvider({ ocrFallback: null }).extractText({ kind: "image", data: Buffer.from("png-bytes"), mime: "image/png" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/Free AI vision request failed \(503\)/);
    expect(message).toMatch(/Free AI vision backup request failed \(503\)/);
    expect(message).not.toMatch(/Local OCR/);
    expect(captured.map((entry) => entry.path)).toEqual(["/freeai/chat/completions", "/kilo/chat/completions"]);
  });
});

describe("Free AI config defaults", () => {
  it("has no daily AI cap by default and reads model lists and extra gateway choices from env", () => {
    const defaults = buildConfig({});
    expect(defaults.aiDailyLimit).toBe(0);
    expect(defaults.freeAiChatModels.length).toBeGreaterThanOrEqual(12);
    expect(defaults.freeAiVisionModels).toEqual(["qwen-vl", "qwen25-vl"]);
    expect(defaults.freeAiExtraGateways).toEqual([...FREE_EXTRA_GATEWAY_IDS]);
    expect(buildConfig({ AI_DAILY_LIMIT: "0" }).aiDailyLimit).toBe(0);
    expect(buildConfig({ AI_DAILY_LIMIT: "50" }).aiDailyLimit).toBe(50);
    const custom = buildConfig({
      FREE_AI_CHAT_MODELS: "auto-fast, qwen7b,mistral",
      FREE_AI_VISION_MODELS: "qwen-vl",
      FREE_AI_BACKUP_CHAT_MODELS: "upstage/solar-mini-4-5-free",
      FREE_AI_BACKUP_VISION_MODELS: "",
      FREE_AI_EXTRA_GATEWAYS: "grex, VLM Run, unknown, pollinations",
    });
    expect(custom.freeAiChatModels).toEqual(["auto-fast", "qwen7b", "mistral"]);
    expect(custom.freeAiChatModel).toBe("auto-fast");
    expect(custom.freeAiVisionModels).toEqual(["qwen-vl"]);
    expect(custom.freeAiBackupChatModels).toEqual(["upstage/solar-mini-4-5-free"]);
    expect(custom.freeAiBackupVisionModels).toEqual([]);
    expect(custom.freeAiExtraGateways).toEqual(["grex", "pollinations"]);
    // Legacy singular variables still work.
    const legacy = buildConfig({ FREE_AI_CHAT_MODEL: "auto", FREE_AI_VISION_MODEL: "qwen25-vl", FREE_AI_EXTRA_GATEWAYS: "" });
    expect(legacy.freeAiChatModels).toEqual(["auto"]);
    expect(legacy.freeAiVisionModels).toEqual(["qwen25-vl"]);
    expect(legacy.freeAiExtraGateways).toEqual([]);
  });
});
