/** The single AI interface used by every feature. Providers implement this. */

export interface AIMessage {
  role: "system" | "user" | "assistant";
  content: string;
  images?: { mime: string; base64: string }[];
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  task?: string;
  mode?: string;
  /** Structured facts the mock provider uses to build a grounded reply. */
  payload?: Record<string, unknown>;
}

export interface StructuredOptions {
  schema: Record<string, unknown>;
  schemaName?: string;
  system?: string;
  task: string;
  /** Grounding data. The mock provider answers from this; real providers get it in the prompt. */
  payload?: Record<string, unknown>;
  /** Optional check on the parsed value. A provider with a backup route calls it so an incomplete reply moves to the next route. */
  validate?: (value: unknown) => void;
}

export interface TranscriptSegment {
  start: number; // seconds
  end: number;
  text: string;
  speaker?: string;
}

export interface TranscriptionResult {
  text: string;
  segments: TranscriptSegment[];
  language?: string;
  mock?: boolean;
}

export interface SpeechWordScore {
  word: string;
  score: number; // 0..100
  phonemes?: { sound: string; score: number }[];
}

export interface SpeechScore {
  overall: number; // 0..100
  words: SpeechWordScore[];
  tips: string[];
  providerSupportsPhonemes: boolean;
  mock?: boolean;
}

export interface SpeechAudio {
  audioBase64?: string;
  mime?: string;
  browserFallback: boolean;
}

export interface ExtractedText {
  text: string;
  mock?: boolean;
}

export interface EmbedOptions {
  /** Tells providers that separate passage and query vectors (NVIDIA) how the text will be used. Others ignore it. */
  purpose?: "query" | "passage";
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  readonly supportsPhonemes: boolean;

  /** Free-form chat, including the tutor, planner, writing coach and roleplay. */
  chat(messages: AIMessage[], options?: ChatOptions): Promise<string>;

  /** JSON output checked by the caller against its own validator. */
  structured<T>(messages: AIMessage[], options: StructuredOptions): Promise<T>;

  /** Audio or video to timestamped transcript. */
  transcribe(input: {
    data: Buffer;
    mime: string;
    filename?: string;
    durationSec?: number;
    title?: string;
    className?: string;
  }): Promise<TranscriptionResult>;

  /** Compare student speech with a target phrase. */
  scoreSpeech(input: {
    target: string;
    recognized?: string;
    language?: string;
    audio?: Buffer;
    mime?: string;
  }): Promise<SpeechScore>;

  /** Text to speech. `language` is a BCP-47 code; providers that need it (NVIDIA Magpie) pick a matching voice. The mock provider asks the client to use the Web Speech API. */
  synthesizeSpeech(input: { text: string; speed?: number; language?: string }): Promise<SpeechAudio>;

  /** Embeddings for semantic search ("Ask your notes"). */
  embed(texts: string[], options?: EmbedOptions): Promise<number[][]>;

  /** Pull text out of a photo of a page or problem. */
  extractText(input: {
    kind: "image" | "pdf";
    data: Buffer;
    mime: string;
    name?: string;
  }): Promise<ExtractedText>;
}
