import { config } from "../config";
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
import { scoreSpeechByWords } from "./speech";
import { extractPdfText } from "./pdf";

/**
 * Adapter for OpenAI-compatible APIs. It uses plain fetch so there is no SDK
 * version to track. Set AI_PROVIDER=openai and OPENAI_API_KEY to enable it.
 */
export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  readonly model: string;
  readonly supportsPhonemes = false; // Whisper does not return phoneme-level scores.

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string = config.openaiBaseUrl,
    private readonly chatModel: string = config.openaiChatModel,
  ) {
    this.model = chatModel;
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        ...(init.headers ?? {}),
      },
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      let message = body;
      try {
        message = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? body;
      } catch {
        // keep raw body
      }
      throw new Error(`OpenAI request failed (${response.status}): ${message.slice(0, 300)}`);
    }
    return response;
  }

  async chat(messages: AIMessage[], options: ChatOptions = {}): Promise<string> {
    const payloadMessages = messages.map((message) => {
      if (!message.images?.length) return { role: message.role, content: message.content };
      return {
        role: message.role,
        content: [
          { type: "text", text: message.content },
          ...message.images.map((image) => ({
            type: "image_url",
            image_url: { url: `data:${image.mime};base64,${image.base64}` },
          })),
        ],
      };
    });
    const response = await this.request("/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.chatModel,
        messages: [{ role: "system", content: AI_BEHAVIOR_RULES }, ...payloadMessages],
        temperature: options.temperature ?? 0.4,
        max_tokens: options.maxTokens ?? 1400,
        ...(options.json ? { response_format: { type: "json_object" } } : {}),
      }),
    });
    const data = (await response.json()) as { choices?: { message?: { content?: string } }[] };
    return data.choices?.[0]?.message?.content?.trim() ?? "";
  }

  async structured<T>(messages: AIMessage[], options: StructuredOptions): Promise<T> {
    const text = await this.chat(messages, {
      json: true,
      temperature: 0.3,
      maxTokens: 3000,
      task: options.task,
    });
    try {
      return JSON.parse(text) as T;
    } catch {
      // Some compatible APIs wrap JSON in code fences. Extract the first object.
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          return JSON.parse(match[0]) as T;
        } catch {
          // fall through
        }
      }
      throw new Error("The AI provider returned invalid JSON. Try again.");
    }
  }

  async transcribe(input: {
    data: Buffer;
    mime: string;
    filename?: string;
    durationSec?: number;
    title?: string;
    className?: string;
  }): Promise<TranscriptionResult> {
    const form = new FormData();
    const extension = input.mime.includes("mp4") ? "mp4" : input.mime.includes("webm") ? "webm" : input.mime.includes("wav") ? "wav" : input.mime.includes("mpeg") ? "mp3" : "audio";
    form.append("file", new Blob([new Uint8Array(input.data)], { type: input.mime }), input.filename || `lecture.${extension}`);
    form.append("model", config.openaiTranscribeModel);
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "segment");
    const response = await this.request("/audio/transcriptions", { method: "POST", body: form });
    const data = (await response.json()) as {
      text?: string;
      language?: string;
      segments?: { start: number; end: number; text: string }[];
      duration?: number;
    };
    const segments = (data.segments ?? []).map((segment) => ({
      start: Number(segment.start) || 0,
      end: Number(segment.end) || 0,
      text: segment.text.trim(),
      speaker: "Instructor",
    }));
    if (segments.length === 0 && data.text) {
      segments.push({ start: 0, end: data.duration ?? input.durationSec ?? 0, text: data.text.slice(0, 600), speaker: "Instructor" });
    }
    return { text: data.text?.trim() || segments.map((s) => s.text).join(" "), segments, language: data.language };
  }

  async scoreSpeech(input: {
    target: string;
    recognized?: string;
    language?: string;
    audio?: Buffer;
    mime?: string;
  }): Promise<SpeechScore> {
    // Whisper gives a transcript, not phoneme-level scores. If no transcript is
    // supplied, transcribe the audio and compare words against the target.
    return scoreSpeechByWords({
      target: input.target,
      recognized: input.recognized,
      label: "Whisper",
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
    const response = await this.request("/audio/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: config.openaiTtsModel,
        voice: config.openaiTtsVoice,
        input: input.text.slice(0, 4000),
        speed: Math.min(4, Math.max(0.25, input.speed ?? 1)),
        response_format: "mp3",
      }),
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    return { audioBase64: buffer.toString("base64"), mime: "audio/mpeg", browserFallback: false };
  }

  async embed(texts: string[], _options?: EmbedOptions): Promise<number[][]> {
    const response = await this.request("/embeddings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.openaiEmbeddingModel, input: texts.map((text) => text.slice(0, 8000)) }),
    });
    const data = (await response.json()) as { data?: { embedding: number[]; index: number }[] };
    const rows = data.data ?? [];
    return texts.map((_, index) => rows.find((row) => row.index === index)?.embedding ?? []);
  }

  async extractText(input: {
    kind: "image" | "pdf";
    data: Buffer;
    mime: string;
    name?: string;
  }): Promise<ExtractedText> {
    if (input.kind === "pdf") {
      return { text: await extractPdfText(input.data) };
    }
    const text = await this.chat(
      [
        {
          role: "user",
          content:
            "Transcribe all readable text from this image exactly, keeping math symbols and line breaks. If it is a photo of a homework problem, include the full problem statement. Do not solve it. Return only the text.",
          images: [{ mime: input.mime, base64: input.data.toString("base64") }],
        },
      ],
      { temperature: 0, maxTokens: 1200 },
    );
    return { text: text.trim() };
  }
}
