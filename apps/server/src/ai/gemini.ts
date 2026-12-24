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
import { pcmToWav } from "./audio";
import { scoreSpeechByWords } from "./speech";
import { extractPdfText } from "./pdf";

export { parseJsonLoose } from "./parse";
export { pcmToWav } from "./audio";

/**
 * Adapter for the Google Gemini API (REST v1beta, free tier friendly).
 * Uses plain fetch so there is no SDK to track. Enable it with
 * AI_PROVIDER=gemini and GEMINI_API_KEY, or just set GEMINI_API_KEY.
 */

/** 15 MiB of raw bytes becomes 20 MiB once base64-encoded, which stays inside the 20 MB inline request limit. */
export const MAX_INLINE_BYTES = 15 * 1024 * 1024;

export class GeminiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "GeminiError";
  }
}

export interface GeminiOptions {
  baseUrl: string;
  chatModel: string;
  embeddingModel: string;
  embeddingDimensions: number;
  ttsModel: string;
  ttsVoice: string;
  /** Empty means "use the chat model" for audio transcription. */
  transcribeModel?: string;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType?: string; data?: string };
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

function modelPath(name: string): string {
  return encodeURIComponent(name.replace(/^models\//, ""));
}

function buildContents(messages: AIMessage[]): { systemText: string; contents: { role: "user" | "model"; parts: GeminiPart[] }[] } {
  const systemParts: string[] = [];
  const contents: { role: "user" | "model"; parts: GeminiPart[] }[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      if (message.content.trim()) systemParts.push(message.content.trim());
      continue;
    }
    const parts: GeminiPart[] = [];
    if (message.content.trim()) parts.push({ text: message.content });
    for (const image of message.images ?? []) {
      parts.push({ inlineData: { mimeType: image.mime, data: image.base64 } });
    }
    if (parts.length === 0) continue;
    const role: "user" | "model" = message.role === "assistant" ? "model" : "user";
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  }
  return { systemText: systemParts.join("\n\n"), contents };
}

function textFromResponse(data: GeminiResponse): string {
  const block = data.promptFeedback?.blockReason;
  if (block) throw new Error(`Gemini blocked this request (${block}). Try rephrasing it without sensitive content.`);
  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .filter((part) => typeof part.text === "string" && !part.thought)
    .map((part) => part.text)
    .join("")
    .trim();
  if (text) return text;
  const reason = candidate?.finishReason;
  if (reason && reason !== "STOP") throw new Error(`Gemini did not return an answer (${reason}).`);
  throw new Error("Gemini returned an empty answer. Try again.");
}

export class GeminiProvider implements AIProvider {
  readonly name = "gemini";
  readonly model: string;
  readonly supportsPhonemes = false; // Gemini audio input gives a transcript, not phoneme scores.

  private readonly baseUrl: string;

  constructor(
    private readonly apiKey: string,
    private readonly options: GeminiOptions,
  ) {
    this.model = options.chatModel;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
  }

  private async request<T>(path: string, body: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (error) {
      throw new GeminiError(`Could not reach Gemini: ${(error as Error).message}`, 0);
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
      const apiError = (data as { error?: { message?: string } } | null)?.error;
      const message = apiError?.message || raw || response.statusText;
      throw new GeminiError(`Gemini request failed (${response.status}): ${message.slice(0, 300)}`, response.status);
    }
    if (!data) throw new GeminiError("Gemini returned an empty or invalid response.", response.status);
    return data as T;
  }

  private assertInlineLimit(bytes: number): void {
    if (bytes > MAX_INLINE_BYTES) {
      const mb = (bytes / (1024 * 1024)).toFixed(1);
      throw new Error(`That file is ${mb} MB. This adapter sends files inline and keeps them to about 15 MB so the base64 request stays under 20 MB. Use a smaller file or set AI_PROVIDER=openai.`);
    }
  }

  async chat(messages: AIMessage[], options: ChatOptions = {}): Promise<string> {
    const { systemText, contents } = buildContents(messages);
    if (contents.length === 0) throw new Error("Write a message first.");
    const system = systemText.includes("You are Blue Book") ? systemText : [AI_BEHAVIOR_RULES, systemText].filter(Boolean).join("\n\n");
    const generationConfig: Record<string, unknown> = {
      temperature: options.temperature ?? 0.4,
      maxOutputTokens: options.maxTokens ?? 1400,
    };
    if (options.json) generationConfig.responseMimeType = "application/json";
    const data = await this.request<GeminiResponse>(`/models/${modelPath(this.options.chatModel)}:generateContent`, {
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig,
    });
    return textFromResponse(data);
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
    this.assertInlineLimit(input.data.length);
    const model = this.options.transcribeModel || this.options.chatModel;
    const contextBits = [
      input.title ? `Title: ${input.title}` : "",
      input.className ? `Course: ${input.className}` : "",
      input.durationSec ? `Duration: about ${Math.round(input.durationSec)} seconds` : "",
    ].filter(Boolean);
    const prompt = `Transcribe this recording verbatim. ${contextBits.length ? `${contextBits.join(". ")}. ` : ""}Split it into short consecutive segments with timestamps in seconds from the start of the recording. Use the speaker label "Instructor" unless you can clearly tell speakers apart. Do not summarize, skip, or add content. If the recording is silent or unintelligible, return {"segments":[]}. Return only valid JSON in this shape: {"language":"English","segments":[{"start":0,"end":12.5,"speaker":"Instructor","text":"..."}]}`;
    const data = await this.request<GeminiResponse>(`/models/${modelPath(model)}:generateContent`, {
      systemInstruction: { parts: [{ text: "You are a careful transcription engine. Return only valid JSON." }] },
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }, { inlineData: { mimeType: input.mime || "audio/webm", data: input.data.toString("base64") } }],
        },
      ],
      generationConfig: { temperature: 0, maxOutputTokens: 8192, responseMimeType: "application/json" },
    });
    return parseTranscript(textFromResponse(data), input.durationSec, "Gemini");
  }

  async scoreSpeech(input: {
    target: string;
    recognized?: string;
    language?: string;
    audio?: Buffer;
    mime?: string;
  }): Promise<SpeechScore> {
    // Gemini audio input gives a transcript, not phoneme scores. If no transcript is
    // supplied, transcribe the audio and compare words against the target.
    return scoreSpeechByWords({
      target: input.target,
      recognized: input.recognized,
      label: "Gemini",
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
    const text = input.text.slice(0, 4000);
    const buildBody = (voiceConfig: Record<string, unknown>) => ({
      contents: [{ role: "user", parts: [{ text }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig } },
    });
    // Current TTS models take voiceConfig.voice; older preview models take prebuiltVoiceConfig.voiceName.
    let data: GeminiResponse;
    try {
      data = await this.request<GeminiResponse>(`/models/${modelPath(this.options.ttsModel)}:generateContent`, buildBody({ voice: this.options.ttsVoice }));
    } catch (error) {
      if (error instanceof GeminiError && error.status === 400) {
        data = await this.request<GeminiResponse>(`/models/${modelPath(this.options.ttsModel)}:generateContent`, buildBody({ prebuiltVoiceConfig: { voiceName: this.options.ttsVoice } }));
      } else {
        throw error;
      }
    }
    const inline = (data.candidates?.[0]?.content?.parts ?? []).find((part) => part.inlineData?.data)?.inlineData;
    if (!inline?.data) {
      const block = data.promptFeedback?.blockReason;
      const reason = data.candidates?.[0]?.finishReason;
      throw new Error(`Gemini returned no audio${block ? ` (${block})` : reason ? ` (${reason})` : ""}. Try shorter text.`);
    }
    let mime = inline.mimeType || "audio/wav";
    let buffer: Buffer = Buffer.from(inline.data, "base64");
    if (/L16|pcm/i.test(mime)) {
      const rate = Number(/rate=(\d+)/i.exec(mime)?.[1] ?? 24000);
      buffer = pcmToWav(buffer, Number.isFinite(rate) && rate > 0 ? rate : 24000);
      mime = "audio/wav";
    }
    return { audioBase64: buffer.toString("base64"), mime, browserFallback: false };
  }

  async embed(texts: string[], _options?: EmbedOptions): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];
    const modelName = this.options.embeddingModel.replace(/^models\//, "");
    for (let offset = 0; offset < texts.length; offset += 100) {
      const batch = texts.slice(offset, offset + 100);
      const data = await this.request<{ embeddings?: { values?: number[] }[] }>(
        `/models/${modelPath(modelName)}:batchEmbedContents`,
        {
          requests: batch.map((text) => ({
            model: `models/${modelName}`,
            content: { parts: [{ text: text.slice(0, 8000) || " " }] },
            ...(this.options.embeddingDimensions > 0 ? { outputDimensionality: this.options.embeddingDimensions } : {}),
          })),
        },
      );
      const rows = data.embeddings ?? [];
      if (rows.length !== batch.length) {
        throw new Error(`Gemini returned ${rows.length} embeddings for ${batch.length} inputs.`);
      }
      for (const row of rows) {
        if (!row.values?.length) throw new Error("Gemini returned an empty embedding.");
        results.push(row.values);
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
      // Scanned or image-only PDFs fall through to Gemini's document reading.
      if (input.data.length > MAX_INLINE_BYTES) {
        throw new Error("This PDF has no selectable text and is too large to send inline (about 15 MB limit here). Use a smaller PDF or set AI_PROVIDER=openai.");
      }
      const text = await this.chat(
        [
          {
            role: "user",
            content: "Transcribe all readable text from this PDF exactly, keeping headings, math symbols and line breaks. Do not summarize or solve anything. Return only the text.",
            images: [{ mime: input.mime || "application/pdf", base64: input.data.toString("base64") }],
          },
        ],
        { temperature: 0, maxTokens: 3000 },
      );
      return { text: text.trim() };
    }
    this.assertInlineLimit(input.data.length);
    const text = await this.chat(
      [
        {
          role: "user",
          content:
            "Transcribe all readable text from this image exactly, keeping math symbols and line breaks. If it is a photo of a homework problem, include the full problem statement. Do not solve it. Return only the text.",
          images: [{ mime: input.mime, base64: input.data.toString("base64") }],
        },
      ],
      { temperature: 0, maxTokens: 1600 },
    );
    return { text: text.trim() };
  }
}
