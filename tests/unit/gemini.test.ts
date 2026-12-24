import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { GeminiProvider, MAX_INLINE_BYTES, parseJsonLoose, pcmToWav } from "../../apps/server/src/ai/gemini";

interface Captured {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}
type Reply = { status?: number; json?: unknown };

let server: http.Server;
let baseUrl = "";
const captured: Captured[] = [];
let responder: (req: Captured) => Reply = () => ({ json: {} });

function makeProvider() {
  return new GeminiProvider("test-key", {
    baseUrl,
    chatModel: "gemini-test-chat",
    embeddingModel: "gemini-test-embed",
    embeddingDimensions: 4,
    ttsModel: "gemini-test-tts",
    ttsVoice: "Kore",
  });
}

function textReply(text: string, extraParts: Record<string, unknown>[] = []) {
  return { json: { candidates: [{ content: { parts: [...extraParts, { text }] }, finishReason: "STOP" }] } };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const entry: Captured = { path: req.url ?? "", headers: req.headers, body: raw ? JSON.parse(raw) : {} };
      captured.push(entry);
      const reply = responder(entry);
      res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(reply.json ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}/v1beta`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  captured.length = 0;
  responder = () => ({ json: {} });
});

describe("Gemini provider adapter", () => {
  it("sends system rules, conversation roles and images, and skips thought parts", async () => {
    responder = () => textReply("Hi there!", [{ text: "internal thinking", thought: true }]);
    const provider = makeProvider();
    const reply = await provider.chat(
      [
        { role: "system", content: "You are Blue Book. Be brief." },
        { role: "user", content: "Explain osmosis." },
        { role: "assistant", content: "Water moves across a membrane." },
        { role: "user", content: "Show me this diagram.", images: [{ mime: "image/png", base64: "AAAA" }] },
      ],
      { temperature: 0.2, maxTokens: 500 },
    );
    expect(reply).toBe("Hi there!");
    expect(captured).toHaveLength(1);
    const call = captured[0];
    expect(call.path).toBe("/v1beta/models/gemini-test-chat:generateContent");
    expect(call.headers["x-goog-api-key"]).toBe("test-key");
    const system = (call.body.systemInstruction as { parts: { text: string }[] }).parts[0].text;
    expect(system).toContain("You are Blue Book");
    expect(system).not.toContain("Hi there");
    const contents = call.body.contents as { role: string; parts: Record<string, unknown>[] }[];
    expect(contents.map((entry) => entry.role)).toEqual(["user", "model", "user"]);
    expect(contents[2].parts[1]).toEqual({ inlineData: { mimeType: "image/png", data: "AAAA" } });
    const config = call.body.generationConfig as Record<string, unknown>;
    expect(config.temperature).toBe(0.2);
    expect(config.maxOutputTokens).toBe(500);
    expect(config.responseMimeType).toBeUndefined();
  });

  it("adds the shared behavior rules when the caller sends no system message, and JSON mode sets responseMimeType", async () => {
    responder = () => textReply('{"cards":[]}');
    const provider = makeProvider();
    await provider.chat([{ role: "user", content: "Make cards" }], { json: true });
    const call = captured[0];
    const system = (call.body.systemInstruction as { parts: { text: string }[] }).parts[0].text;
    expect(system).toContain("supportive study assistant");
    expect(system).toContain("Be honest about uncertainty");
    expect((call.body.generationConfig as Record<string, unknown>).responseMimeType).toBe("application/json");
  });

  it("reports blocked prompts and empty answers with clear errors", async () => {
    responder = () => ({ json: { promptFeedback: { blockReason: "SAFETY" } } });
    await expect(makeProvider().chat([{ role: "user", content: "x" }])).rejects.toThrow(/blocked this request \(SAFETY\)/);
    responder = () => ({ json: { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }] } });
    await expect(makeProvider().chat([{ role: "user", content: "x" }])).rejects.toThrow(/MAX_TOKENS/);
  });

  it("surfaces API errors with status and message", async () => {
    responder = () => ({ status: 429, json: { error: { message: "Quota exceeded for quota metric" } } });
    await expect(makeProvider().chat([{ role: "user", content: "x" }])).rejects.toThrow(/Gemini request failed \(429\): Quota exceeded/);
  });

  it("parses structured JSON even when wrapped in code fences", async () => {
    responder = () => textReply('```json\n{"cards":[{"type":"basic","front":"A","back":"B"}]}\n```');
    const result = await makeProvider().structured<{ cards: { front: string }[] }>(
      [{ role: "system", content: "Return JSON." }, { role: "user", content: "Make cards" }],
      { schema: { type: "object" }, task: "flashcards" },
    );
    expect(result.cards[0].front).toBe("A");
    expect((captured[0].body.generationConfig as Record<string, unknown>).responseMimeType).toBe("application/json");
    expect((captured[0].body.generationConfig as Record<string, unknown>).maxOutputTokens).toBe(8192);
  });

  it("transcribes audio inline and normalizes segments", async () => {
    responder = () =>
      textReply(
        JSON.stringify({
          language: "English",
          segments: [
            { start: "01:05", end: 0, text: "  Second point. ", speaker: "Guest" },
            { start: 0, end: "00:30", text: "First point." },
            { start: 20, end: 25, text: "   " },
          ],
        }),
      );
    const provider = makeProvider();
    const result = await provider.transcribe({ data: Buffer.from("audio-bytes"), mime: "audio/webm", durationSec: 120, title: "Bio 101" });
    const call = captured[0];
    expect(call.path).toBe("/v1beta/models/gemini-test-chat:generateContent");
    const parts = (call.body.contents as { parts: Record<string, unknown>[] }[])[0].parts;
    expect(parts[1]).toEqual({ inlineData: { mimeType: "audio/webm", data: Buffer.from("audio-bytes").toString("base64") } });
    expect(parts[0].text).toContain("Bio 101");
    expect(result.segments.map((segment) => segment.text)).toEqual(["First point.", "Second point."]);
    expect(result.segments[0].end).toBe(30);
    expect(result.segments[1].start).toBe(65);
    expect(result.segments[1].end).toBeGreaterThan(65);
    expect(result.segments[1].speaker).toBe("Guest");
    expect(result.segments[0].speaker).toBe("Instructor");
    expect(result.text).toBe("First point. Second point.");
    expect(result.language).toBe("English");
  });

  it("accepts a plain-text transcription when the model does not return JSON", async () => {
    responder = () => textReply("Today we cover mitosis.");
    const result = await makeProvider().transcribe({ data: Buffer.from("x"), mime: "audio/mpeg", durationSec: 42 });
    expect(result.text).toBe("Today we cover mitosis.");
    expect(result.segments).toEqual([{ start: 0, end: 42, text: "Today we cover mitosis.", speaker: "Instructor" }]);
  });

  it("rejects recordings that are too large for inline upload before calling the network", async () => {
    const big = Buffer.alloc(MAX_INLINE_BYTES + 1);
    await expect(makeProvider().transcribe({ data: big, mime: "audio/mpeg" })).rejects.toThrow(/about 15 MB/);
    expect(captured).toHaveLength(0);
  });

  it("scores speech by transcribing audio and aligning words with the target", async () => {
    responder = () => textReply(JSON.stringify({ segments: [{ start: 0, end: 2, text: "hola amigo" }] }));
    const first = await makeProvider().scoreSpeech({ target: "hola amigo", audio: Buffer.from("wav"), mime: "audio/wav" });
    expect(first.providerSupportsPhonemes).toBe(false);
    expect(first.words.map((word) => word.word)).toEqual(["hola", "amigo"]);
    expect(first.overall).toBe(96);
    expect(first.tips.join(" ")).toContain("Gemini");
    // With a supplied transcript, no request is made.
    captured.length = 0;
    const second = await makeProvider().scoreSpeech({ target: "hola amigo", recognized: "hola" });
    expect(captured).toHaveLength(0);
    expect(second.words[0].score).toBe(96);
    expect(second.words[1].score).toBe(55);
  });

  it("synthesizes speech with the current voice config and returns WAV", async () => {
    const wav = Buffer.from("RIFF....WAVEfake-audio");
    responder = () => ({ json: { candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: wav.toString("base64") } }] } }] } });
    const audio = await makeProvider().synthesizeSpeech({ text: "Hola, ¿cómo estás?", speed: 0.8 });
    expect(audio.browserFallback).toBe(false);
    expect(audio.mime).toBe("audio/wav");
    expect(audio.audioBase64).toBe(wav.toString("base64"));
    const call = captured[0];
    expect(call.path).toBe("/v1beta/models/gemini-test-tts:generateContent");
    const config = call.body.generationConfig as { responseModalities: string[]; speechConfig: { voiceConfig: Record<string, unknown> } };
    expect(config.responseModalities).toEqual(["AUDIO"]);
    expect(config.speechConfig.voiceConfig).toEqual({ voice: "Kore" });
  });

  it("falls back to the legacy voice config and wraps raw PCM in a WAV header", async () => {
    responder = (req) => {
      const config = req.body.generationConfig as { speechConfig: { voiceConfig: Record<string, unknown> } };
      if ("voice" in config.speechConfig.voiceConfig) {
        return { status: 400, json: { error: { message: "Invalid JSON payload received. Unknown name voice" } } };
      }
      const pcm = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]);
      return { json: { candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: pcm.toString("base64") } }] } }] } };
    };
    const audio = await makeProvider().synthesizeSpeech({ text: "Hello" });
    expect(captured).toHaveLength(2);
    const legacy = captured[1].body.generationConfig as { speechConfig: { voiceConfig: Record<string, unknown> } };
    expect(legacy.speechConfig.voiceConfig).toEqual({ prebuiltVoiceConfig: { voiceName: "Kore" } });
    expect(audio.mime).toBe("audio/wav");
    const buffer = Buffer.from(audio.audioBase64 ?? "", "base64");
    expect(buffer.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(buffer.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(buffer.readUInt32LE(24)).toBe(24000);
    expect(buffer.length).toBe(44 + 8);
  });

  it("creates embeddings in a batch with the requested dimensions", async () => {
    responder = (req) => ({
      json: { embeddings: ((req.body.requests as unknown[]) ?? []).map((_, index) => ({ values: [index + 1, 0, 0, 1] })) },
    });
    const vectors = await makeProvider().embed(["first chunk", "second chunk"]);
    expect(vectors).toEqual([
      [1, 0, 0, 1],
      [2, 0, 0, 1],
    ]);
    const call = captured[0];
    expect(call.path).toBe("/v1beta/models/gemini-test-embed:batchEmbedContents");
    const requests = call.body.requests as { model: string; content: { parts: { text: string }[] }; outputDimensionality: number }[];
    expect(requests).toHaveLength(2);
    expect(requests[0].model).toBe("models/gemini-test-embed");
    expect(requests[0].outputDimensionality).toBe(4);
    expect(requests[1].content.parts[0].text).toBe("second chunk");
  });

  it("rejects a mismatched embedding count", async () => {
    responder = () => ({ json: { embeddings: [{ values: [1, 2, 3, 4] }] } });
    await expect(makeProvider().embed(["a", "b"])).rejects.toThrow(/returned 1 embeddings for 2 inputs/);
  });

  it("extracts text from images through chat with inline image data", async () => {
    responder = () => textReply("A ball is thrown upward at 20 m/s.");
    const result = await makeProvider().extractText({ kind: "image", data: Buffer.from("png-bytes"), mime: "image/png" });
    expect(result.text).toBe("A ball is thrown upward at 20 m/s.");
    const parts = (captured[0].body.contents as { parts: Record<string, unknown>[] }[])[0].parts;
    expect(parts[1]).toEqual({ inlineData: { mimeType: "image/png", data: Buffer.from("png-bytes").toString("base64") } });
  });

  it("falls back to Gemini document reading when a PDF has no selectable text", async () => {
    responder = () => textReply("Scanned page text");
    const result = await makeProvider().extractText({ kind: "pdf", data: Buffer.from("%PDF-1.4 not a real pdf"), mime: "application/pdf" });
    expect(result.text).toBe("Scanned page text");
    const parts = (captured[0].body.contents as { parts: Record<string, unknown>[] }[])[0].parts;
    expect(parts[1]).toEqual({ inlineData: { mimeType: "application/pdf", data: Buffer.from("%PDF-1.4 not a real pdf").toString("base64") } });
  });

  it("parses loose JSON and builds valid WAV headers", () => {
    expect(parseJsonLoose<{ a: number }>('Here you go: {"a": 1} thanks')).toEqual({ a: 1 });
    expect(() => parseJsonLoose("not json")).toThrow(/invalid JSON/);
    const wav = pcmToWav(Buffer.alloc(4), 16000);
    expect(wav.length).toBe(48);
    expect(wav.readUInt32LE(4)).toBe(40);
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt32LE(40)).toBe(4);
  });
});
