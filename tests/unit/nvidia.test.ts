import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { NvidiaProvider, NVIDIA_MAX_INLINE_BYTES, type NvidiaOptions } from "../../apps/server/src/ai/nvidia";
import { concatWav, pcmToWav, splitText } from "../../apps/server/src/ai/audio";
import { stripThinking } from "../../apps/server/src/ai/parse";

interface Captured {
  path: string;
  headers: http.IncomingHttpHeaders;
  json: Record<string, unknown> | null;
  raw: Buffer;
}
type Reply = { status?: number; json?: unknown; body?: Buffer; contentType?: string };

const THINK_OPEN = "\u003cthink\u003e";
const THINK_CLOSE = "\u003c/think\u003e";

let server: http.Server;
let rootUrl = "";
let baseUrl = "";
const captured: Captured[] = [];
let responder: (req: Captured) => Reply = () => ({ json: {} });

function makeProvider(overrides: Partial<NvidiaOptions> = {}) {
  return new NvidiaProvider("test-key", {
    baseUrl,
    chatModel: "nvidia/test-chat",
    visionModel: "nvidia/test-vision",
    ttsUrl: rootUrl,
    ttsVoice: "Magpie-Multilingual.EN-US.Aria",
    ttsLanguage: "en-US",
    voices: { "es-ES": "Magpie-Multilingual.ES-US.Test" },
    embeddingModel: "nvidia/test-embed",
    embeddingDimensions: 4,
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
      if (reply.body) {
        res.writeHead(reply.status ?? 200, { "Content-Type": reply.contentType ?? "application/octet-stream" });
        res.end(reply.body);
      } else {
        res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(reply.json ?? {}));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  rootUrl = `http://127.0.0.1:${address.port}`;
  baseUrl = `${rootUrl}/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  captured.length = 0;
  responder = () => ({ json: {} });
});

describe("NVIDIA NIM provider adapter", () => {
  it("sends system rules, conversation roles and images with thinking disabled", async () => {
    responder = () => chatReply({ content: `${THINK_OPEN} internal reasoning${THINK_CLOSE}\nHi there!`, reasoning_content: "internal" });
    const reply = await makeProvider().chat(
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
    expect(call.path).toBe("/v1/chat/completions");
    expect(call.headers.authorization).toBe("Bearer test-key");
    expect(call.json?.model).toBe("nvidia/test-chat");
    expect(call.json?.stream).toBe(false);
    expect(call.json?.temperature).toBe(0.2);
    expect(call.json?.max_tokens).toBe(500);
    expect(call.json?.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(call.json?.response_format).toBeUndefined();
    const messages = call.json?.messages as { role: string; content: unknown }[];
    expect(messages[0].role).toBe("system");
    expect(String(messages[0].content)).toContain("You are Blue Book");
    expect(messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    const parts = messages[3].content as { type: string; image_url?: { url: string } }[];
    expect(parts[0]).toEqual({ type: "text", text: "Show me this diagram." });
    expect(parts[1]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });
  });

  it("adds the shared behavior rules when no system message is sent, and structured() uses JSON mode with loose parsing", async () => {
    responder = () => chatReply({ content: `${THINK_OPEN}\nthinking${THINK_CLOSE}\n\`\`\`json\n{\"cards\":[{\"front\":\"A\"}]}\n\`\`\`` });
    const result = await makeProvider().structured<{ cards: { front: string }[] }>(
      [{ role: "user", content: "Make cards" }],
      { schema: { type: "object" }, task: "flashcards" },
    );
    expect(result.cards[0].front).toBe("A");
    const call = captured[0];
    const messages = call.json?.messages as { role: string; content: string }[];
    expect(messages[0].content).toContain("supportive study assistant");
    expect(messages[0].content).toContain("Be honest about uncertainty");
    expect(call.json?.response_format).toEqual({ type: "json_object" });
    expect(call.json?.max_tokens).toBe(8192);
  });

  it("reports empty answers, length cutoffs, and API errors clearly", async () => {
    responder = () => chatReply({ content: "" }, "length");
    await expect(makeProvider().chat([{ role: "user", content: "x" }])).rejects.toThrow(/ran out of tokens/);
    responder = () => chatReply({ content: "", reasoning_content: "still thinking" });
    await expect(makeProvider().chat([{ role: "user", content: "x" }])).rejects.toThrow(/reasoning but no final answer/);
    responder = () => chatReply({ content: "  " });
    await expect(makeProvider().chat([{ role: "user", content: "x" }])).rejects.toThrow(/NVIDIA returned an empty answer/);
    responder = () => ({ status: 429, json: { error: { message: "Rate limit exceeded" } } });
    await expect(makeProvider().chat([{ role: "user", content: "x" }])).rejects.toThrow(/NVIDIA request failed \(429\): Rate limit exceeded/);
    responder = () => ({ status: 401, json: { error: { message: "Invalid API key" } } });
    await expect(makeProvider().chat([{ role: "user", content: "x" }])).rejects.toThrow(/401.*Check NVIDIA_API_KEY/);
  });

  it("requires a message and clamps temperature for models that reject zero", async () => {
    await expect(makeProvider().chat([{ role: "system", content: "rules" }])).rejects.toThrow(/Write a message first/);
    expect(captured).toHaveLength(0);
    responder = () => chatReply({ content: "ok" });
    await makeProvider().chat([{ role: "user", content: "hi" }], { temperature: 0 });
    expect(captured[0].json?.temperature).toBe(0.01);
  });

  it("retries once without optional fields when the gateway rejects them", async () => {
    let first = true;
    responder = () => {
      if (first) {
        first = false;
        return { status: 400, json: { error: { message: "Unrecognized request argument: chat_template_kwargs" } } };
      }
      return chatReply({ content: "Plain answer" });
    };
    const reply = await makeProvider().chat([{ role: "user", content: "hi" }], { json: true });
    expect(reply).toBe("Plain answer");
    expect(captured).toHaveLength(2);
    const retry = captured[1].json as Record<string, unknown>;
    expect(retry.chat_template_kwargs).toBeUndefined();
    expect(retry.response_format).toBeUndefined();
    expect(retry.top_p).toBeUndefined();
    expect(retry.model).toBe("nvidia/test-chat");
  });

  it("transcribes audio with an audio_url data link and normalizes segments", async () => {
    responder = () =>
      chatReply({
        content: JSON.stringify({
          language: "English",
          segments: [
            { start: "01:05", end: 0, text: "  Second point. ", speaker: "Guest" },
            { start: 0, end: "00:30", text: "First point." },
            { start: 20, end: 25, text: "   " },
          ],
        }),
      });
    const provider = makeProvider();
    const result = await provider.transcribe({ data: Buffer.from("audio-bytes"), mime: "audio/webm;codecs=opus", durationSec: 120, title: "Bio 101" });
    const call = captured[0];
    expect(call.path).toBe("/v1/chat/completions");
    expect(call.json?.model).toBe("nvidia/test-vision");
    const messages = call.json?.messages as { role: string; content: unknown }[];
    const parts = messages[0].content as { type: string; text?: string; audio_url?: { url: string } }[];
    expect(parts[1]).toEqual({
      type: "audio_url",
      audio_url: { url: `data:audio/webm;base64,${Buffer.from("audio-bytes").toString("base64")}` },
    });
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

  it("accepts a plain-text transcription and rejects oversized or unsupported audio clearly", async () => {
    responder = () => chatReply({ content: "Today we cover mitosis." });
    const result = await makeProvider().transcribe({ data: Buffer.from("x"), mime: "audio/mpeg", durationSec: 42 });
    expect(result.text).toBe("Today we cover mitosis.");
    expect(result.segments).toEqual([{ start: 0, end: 42, text: "Today we cover mitosis.", speaker: "Instructor" }]);
    captured.length = 0;
    await expect(makeProvider().transcribe({ data: Buffer.alloc(NVIDIA_MAX_INLINE_BYTES + 1), mime: "audio/mpeg" })).rejects.toThrow(/about 15 MB/);
    expect(captured).toHaveLength(0);
    responder = () => ({ status: 400, json: { error: { message: "Unsupported audio format" } } });
    await expect(makeProvider().transcribe({ data: Buffer.from("webm"), mime: "audio/webm" })).rejects.toThrow(/convert this file to MP3 or WAV/);
  });

  it("retries WAV/MP3 transcription with input_audio when the gateway rejects audio_url", async () => {
    let calls = 0;
    responder = () => {
      calls += 1;
      if (calls === 1) return { status: 422, json: { error: { message: "audio_url is not supported for this model" } } };
      return chatReply({ content: JSON.stringify({ segments: [{ start: 0, end: 3, text: "Hello there." }] }) });
    };
    const result = await makeProvider().transcribe({ data: Buffer.from("wav-bytes"), mime: "audio/wav", durationSec: 3 });
    expect(result.text).toBe("Hello there.");
    expect(captured).toHaveLength(2);
    const firstParts = (captured[0].json?.messages as { content: { type: string }[] }[])[0].content;
    expect(firstParts[1].type).toBe("audio_url");
    const secondParts = (captured[1].json?.messages as { content: Record<string, unknown>[] }[])[0].content;
    expect(secondParts[1]).toEqual({
      type: "input_audio",
      input_audio: { data: Buffer.from("wav-bytes").toString("base64"), format: "wav" },
    });
  });

  it("scores speech by transcribing audio and aligning words with the target", async () => {
    responder = () => chatReply({ content: JSON.stringify({ segments: [{ start: 0, end: 2, text: "hola amigo" }] }) });
    const first = await makeProvider().scoreSpeech({ target: "hola amigo", audio: Buffer.from("wav"), mime: "audio/wav" });
    expect(first.providerSupportsPhonemes).toBe(false);
    expect(first.words.map((word) => word.word)).toEqual(["hola", "amigo"]);
    expect(first.overall).toBe(96);
    expect(first.tips.join(" ")).toContain("NVIDIA");
    captured.length = 0;
    const second = await makeProvider().scoreSpeech({ target: "hola amigo", recognized: "hola" });
    expect(captured).toHaveLength(0);
    expect(second.words[0].score).toBe(96);
    expect(second.words[1].score).toBe(55);
  });

  it("synthesizes speech through multipart form data and returns WAV", async () => {
    const wav = pcmToWav(Buffer.from([1, 2, 3, 4, 5, 6]), 22050);
    responder = () => ({ body: wav, contentType: "audio/wav" });
    const audio = await makeProvider().synthesizeSpeech({ text: "Hola, ¿cómo estás?", speed: 0.8 });
    expect(audio.browserFallback).toBe(false);
    expect(audio.mime).toBe("audio/wav");
    expect(audio.audioBase64).toBe(wav.toString("base64"));
    const call = captured[0];
    expect(call.path).toBe("/v1/audio/synthesize");
    expect(call.headers.authorization).toBe("Bearer test-key");
    expect(String(call.headers["content-type"])).toContain("multipart/form-data");
    const raw = call.raw.toString("utf8");
    expect(raw).toContain('name="text"');
    expect(raw).toContain("Hola, ¿cómo estás?");
    expect(raw).toContain("Magpie-Multilingual.EN-US.Aria");
    expect(raw).toContain("en-US");
    expect(raw).toContain("LINEAR_PCM");
    expect(raw).toContain("22050");
  });

  it("uses the requested language and its configured voice, and rejects languages without a voice", async () => {
    responder = () => ({ body: pcmToWav(Buffer.from([1, 2]), 22050), contentType: "audio/wav" });
    await makeProvider().synthesizeSpeech({ text: "Hola", language: "es-MX" });
    const raw = captured[0].raw.toString("utf8");
    expect(raw).toContain("Magpie-Multilingual.ES-US.Test");
    expect(raw).toMatch(/name="language"\r\n\r\nes-US\r\n/);
    await expect(makeProvider().synthesizeSpeech({ text: "Bonjour", language: "fr-FR" })).rejects.toThrow(/No NVIDIA voice is configured for fr-FR/);
    await expect(makeProvider().synthesizeSpeech({ text: "Hej", language: "sv-SE" })).rejects.toThrow(/does not support the language "sv-SE"/);
  });

  it("fails clearly when speech chunks use different WAV formats", async () => {
    let count = 0;
    responder = () => {
      count += 1;
      return { body: pcmToWav(Buffer.alloc(8, count), count === 1 ? 22050 : 16000), contentType: "audio/wav" };
    };
    const longText = `${"This is a sentence about photosynthesis. ".repeat(52)}End.`;
    await expect(makeProvider().synthesizeSpeech({ text: longText })).rejects.toThrow(/chunks use different WAV formats/);
  });

  it("splits long read-aloud text and joins the WAV audio", async () => {
    let count = 0;
    responder = () => {
      count += 1;
      return { body: pcmToWav(Buffer.alloc(count * 10, count), 22050), contentType: "audio/wav" };
    };
    const longText = `${"This is a sentence about photosynthesis. ".repeat(52)}End.`;
    const audio = await makeProvider().synthesizeSpeech({ text: longText });
    expect(captured.length).toBe(2);
    for (const call of captured) {
      const raw = call.raw.toString("utf8");
      const match = /name="text"\r\n\r\n([\s\S]*?)\r\n--/.exec(raw);
      expect(match).not.toBeNull();
      expect((match as RegExpExecArray)[1].length).toBeLessThanOrEqual(1800);
    }
    const merged = Buffer.from(audio.audioBase64 ?? "", "base64");
    expect(merged.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(merged.readUInt32LE(24)).toBe(22050);
    expect(merged.readUInt32LE(40)).toBe(30);
  });

  it("wraps raw PCM speech and reports TTS errors", async () => {
    responder = () => ({ body: Buffer.from([0, 1, 2, 3]), contentType: "audio/L16; rate=22050" });
    const wrapped = await makeProvider().synthesizeSpeech({ text: "Hello" });
    const buffer = Buffer.from(wrapped.audioBase64 ?? "", "base64");
    expect(buffer.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(buffer.length).toBe(48);
    expect(buffer.readUInt32LE(24)).toBe(22050);
    responder = () => ({ status: 400, json: { error: { message: "text exceeds 2000 characters" } } });
    await expect(makeProvider().synthesizeSpeech({ text: "Hello" })).rejects.toThrow(/NVIDIA speech request failed \(400\): text exceeds 2000 characters/);
  });

  it("embeds passages and queries with input_type, requested dimensions and index order", async () => {
    responder = (req) => {
      const inputs = (req.json?.input as string[]) ?? [];
      const data = inputs.map((text, index) => ({ index, embedding: [index + 1, text.length, 0, 1] })).reverse();
      return { json: { data } };
    };
    const vectors = await makeProvider().embed(["first chunk", "second chunk"]);
    expect(vectors).toEqual([
      [1, 11, 0, 1],
      [2, 12, 0, 1],
    ]);
    const call = captured[0];
    expect(call.path).toBe("/v1/embeddings");
    expect(call.headers.authorization).toBe("Bearer test-key");
    expect(call.json?.model).toBe("nvidia/test-embed");
    expect(call.json?.input_type).toBe("passage");
    expect(call.json?.dimensions).toBe(4);
    expect(call.json?.encoding_format).toBe("float");
    expect(call.json?.truncate).toBe("END");
    expect(call.json?.input).toEqual(["first chunk", "second chunk"]);
    await makeProvider().embed(["find notes"], { purpose: "query" });
    expect(captured[1].json?.input_type).toBe("query");
  });

  it("rejects a mismatched embedding count and omits dimensions when set to zero", async () => {
    responder = () => ({ json: { data: [{ index: 0, embedding: [1, 2, 3, 4] }] } });
    await expect(makeProvider().embed(["a", "b"])).rejects.toThrow(/returned 1 embeddings for 2 inputs/);
    responder = () => ({ json: { data: [{ index: 0, embedding: [1, 2] }] } });
    await makeProvider({ embeddingDimensions: 0 }).embed(["a"]);
    expect(captured[captured.length - 1].json?.dimensions).toBeUndefined();
  });

  it("extracts text from images with the vision model and rejects scanned PDFs", async () => {
    responder = () => chatReply({ content: ` ${THINK_OPEN}\nvision thinking${THINK_CLOSE}\nA ball is thrown upward at 20 m/s.` });
    const result = await makeProvider().extractText({ kind: "image", data: Buffer.from("png-bytes"), mime: "image/png" });
    expect(result.text).toBe("A ball is thrown upward at 20 m/s.");
    const call = captured[0];
    expect(call.json?.model).toBe("nvidia/test-vision");
    const messages = call.json?.messages as { role: string; content: unknown }[];
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe("user");
    const parts = messages[0].content as { type: string; image_url?: { url: string } }[];
    expect(parts[1]).toEqual({
      type: "image_url",
      image_url: { url: `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}` },
    });
    captured.length = 0;
    await expect(makeProvider().extractText({ kind: "pdf", data: Buffer.from("%PDF-1.4 not a real pdf"), mime: "application/pdf" })).rejects.toThrow(/scanned PDFs/);
    expect(captured).toHaveLength(0);
  });

  it("strips thinking blocks, splits text, and joins WAV files", () => {
    expect(stripThinking(`${THINK_OPEN}internal plan${THINK_CLOSE}\nHi`)).toBe("Hi");
    expect(stripThinking(`Before ${THINK_OPEN}plan${THINK_CLOSE} after`)).toBe("after");
    expect(stripThinking(`reasoning without an opening tag${THINK_CLOSE}\nFinal answer`)).toBe("Final answer");
    expect(stripThinking(`${THINK_OPEN} still thinking`)).toBe("");
    expect(splitText("one two three four", 8)).toEqual(["one two", "three", "four"]);
    expect(splitText("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
    const merged = concatWav([pcmToWav(Buffer.from([1, 2]), 16000), pcmToWav(Buffer.from([3, 4]), 16000)]);
    expect(merged.readUInt32LE(24)).toBe(16000);
    expect(merged.readUInt32LE(40)).toBe(4);
    expect(merged.length).toBe(48);
    expect(() => concatWav([pcmToWav(Buffer.from([1]), 16000), pcmToWav(Buffer.from([2]), 22050)])).toThrow(/different WAV formats/);
    expect(() => concatWav([Buffer.from("not wav"), pcmToWav(Buffer.from([2]), 22050)])).toThrow(/valid WAV file/);
  });
});
