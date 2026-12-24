import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_FREE_BACKUP_CHAT_MODELS,
  DEFAULT_FREE_BACKUP_VISION_MODELS,
  DEFAULT_FREE_CHAT_MODELS,
  DEFAULT_FREE_VISION_MODELS,
  FREE_EXTRA_GATEWAY_IDS,
} from "./ai/freeRoutes";

function moduleDir(): string {
  try {
    if (typeof import.meta.url === "string" && import.meta.url.startsWith("file:")) {
      return path.dirname(fileURLToPath(import.meta.url));
    }
  } catch {
    // Fall through to the working directory below.
  }
  return path.resolve(typeof process !== "undefined" && typeof process.cwd === "function" ? process.cwd() : "/");
}

const here = moduleDir();
export const REPO_ROOT = path.resolve(here, "../../..");

function resolveFromRoot(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  return path.isAbsolute(value) ? value : path.resolve(REPO_ROOT, value);
}

/** Parse "code=voice,code=voice" pairs, for example NVIDIA_TTS_VOICES=es-US=Magpie-Multilingual.ES-US.<voice>. */
function parseVoiceList(raw: string | undefined): Record<string, string> {
  const voices: Record<string, string> = {};
  for (const pair of (raw ?? "").split(/[;,\n]+/)) {
    const index = pair.indexOf("=");
    if (index <= 0) continue;
    const code = pair.slice(0, index).trim();
    const voice = pair.slice(index + 1).trim();
    if (code && voice) voices[code] = voice;
  }
  return voices;
}

function parseDailyLimit(raw: string | undefined): number {
  // 0 (the default) means no daily cap. Set AI_DAILY_LIMIT to a positive number to add one.
  if (raw === undefined || raw.trim() === "") return 0;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

/** Comma- or newline-separated model IDs. An explicit empty value returns an empty list. */
function parseModelList(raw: string | undefined, fallback: readonly string[]): string[] {
  if (raw === undefined) return [...fallback];
  return raw
    .split(/[,\n]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function pickModels(plural: string | undefined, singular: string | undefined, fallback: readonly string[]): string[] {
  if (plural !== undefined) return parseModelList(plural, fallback);
  const single = singular?.trim();
  if (single !== undefined) return single ? [single] : [];
  return [...fallback];
}

function pickExtraGateways(raw: string | undefined): string[] {
  if (raw === undefined) return [...FREE_EXTRA_GATEWAY_IDS];
  const known = new Set<string>(FREE_EXTRA_GATEWAY_IDS);
  return raw
    .split(/[,\n]+/)
    .map((value) => value.trim().toLowerCase())
    .filter((value) => known.has(value));
}

export type EnvSource = Record<string, string | undefined>;

export function buildConfig(env: EnvSource) {
  const freeAiChatModels = pickModels(env.FREE_AI_CHAT_MODELS, env.FREE_AI_CHAT_MODEL, DEFAULT_FREE_CHAT_MODELS);
  const freeAiVisionModels = pickModels(env.FREE_AI_VISION_MODELS, env.FREE_AI_VISION_MODEL, DEFAULT_FREE_VISION_MODELS);
  const freeAiBackupChatModels = pickModels(env.FREE_AI_BACKUP_CHAT_MODELS, env.FREE_AI_BACKUP_CHAT_MODEL, DEFAULT_FREE_BACKUP_CHAT_MODELS);
  const freeAiBackupVisionModels = pickModels(env.FREE_AI_BACKUP_VISION_MODELS, env.FREE_AI_BACKUP_VISION_MODEL, DEFAULT_FREE_BACKUP_VISION_MODELS);
  return {
    port: Number(env.PORT || 3000),
    host: env.HOST || "0.0.0.0",
    nodeEnv: env.NODE_ENV || "development",
    dataDir: resolveFromRoot(env.DATA_DIR, path.join(REPO_ROOT, "data")),
    webDist: path.join(REPO_ROOT, "apps/web/dist"),
    dataEncryptionKey: env.DATA_ENCRYPTION_KEY || "",
    sessionDays: 30,
    // Empty AI_PROVIDER means auto: pick the provider from whichever key is set.
    aiProvider: (env.AI_PROVIDER || "").toLowerCase(),
    geminiApiKey: env.GEMINI_API_KEY || env.GOOGLE_API_KEY || env.GOOGLE_GENERATIVE_AI_API_KEY || "",
    geminiBaseUrl: env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta",
    geminiChatModel: env.GEMINI_CHAT_MODEL || "gemini-3.5-flash-lite",
    geminiTranscribeModel: env.GEMINI_TRANSCRIBE_MODEL || "",
    geminiTtsModel: env.GEMINI_TTS_MODEL || "gemini-3.8-flash-lite-tts",
    geminiTtsVoice: env.GEMINI_TTS_VOICE || "Kore",
    geminiEmbeddingModel: env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001",
    geminiEmbeddingDimensions: Number(env.GEMINI_EMBEDDING_DIMENSIONS ?? 768) || 0,
    // NVIDIA NIM (build.nvidia.com) free tier. Keys start with nvapi-.
    nvidiaApiKey: env.NVIDIA_API_KEY || env.NVIDIA_NIM_API_KEY || "",
    nvidiaBaseUrl: env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1",
    nvidiaChatModel: env.NVIDIA_CHAT_MODEL || "nvidia/nemotron-3.5-lightning-30b-a3b",
    nvidiaVisionModel: env.NVIDIA_VISION_MODEL || "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
    nvidiaTranscribeModel: env.NVIDIA_TRANSCRIBE_MODEL || "",
    // Hosted Magpie TTS function URL from build.nvidia.com/nvidia/magpie-tts-multilingual/api.
    nvidiaTtsUrl: env.NVIDIA_TTS_URL || "https://877104f7-e885-42b9-8de8-f6e4c6303969.invocation.api.nvcf.nvidia.com",
    // One voice per language, e.g. Magpie-Multilingual.EN-US.Aria. Set to an empty string to use the model default.
    nvidiaTtsVoice: env.NVIDIA_TTS_VOICE ?? "Magpie-Multilingual.EN-US.Aria",
    nvidiaTtsLanguage: env.NVIDIA_TTS_LANGUAGE || "en-US",
    // Extra Magpie voices per language, e.g. "es-US=Magpie-Multilingual.ES-US.<voice>,fr-FR=...". Enabled languages without a voice use browser speech.
    nvidiaTtsVoices: parseVoiceList(env.NVIDIA_TTS_VOICES),
    nvidiaEmbeddingModel: env.NVIDIA_EMBEDDING_MODEL || "nvidia/nemotron-3.5-embed-8b",
    nvidiaEmbeddingDimensions: Number(env.NVIDIA_EMBEDDING_DIMENSIONS ?? 1024) || 0,
    // Free AI: keyless public gateways, used automatically when no provider key is set.
    // Primary: Free.ai (its own free Qwen engine); backup: Kilo AI Gateway; extra gateways:
    // GrexLabs, BlockRun, OVHcloud, VLM Run, apiaifree, and Pollinations. Blue Book races routes
    // across these gateways. Set FREE_AI_URL="" to turn Free AI off so the offline mock runs instead.
    freeAiUrl: env.FREE_AI_URL ?? "https://api.free.ai/v1",
    freeAiChatModel: freeAiChatModels[0] || "auto-fast",
    freeAiChatModels,
    freeAiVisionModel: freeAiVisionModels[0] || "qwen-vl",
    freeAiVisionModels,
    freeAiBackupUrl: env.FREE_AI_BACKUP_URL ?? "https://ai-gateway.kilo.ai/api/v1",
    freeAiBackupChatModel: freeAiBackupChatModels[0] || "kilo-auto/free",
    freeAiBackupChatModels,
    freeAiBackupVisionModel: freeAiBackupVisionModels[0] ?? "",
    freeAiBackupVisionModels,
    freeAiExtraGateways: pickExtraGateways(env.FREE_AI_EXTRA_GATEWAYS),
    freeAiTranscribeUrl: env.FREE_AI_TRANSCRIBE_URL ?? "https://ai-gateway.kilo.ai/api/v1",
    freeAiTranscribeModel: env.FREE_AI_TRANSCRIBE_MODEL || "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    openaiApiKey: env.OPENAI_API_KEY || "",
    openaiBaseUrl: env.OPENAI_BASE_URL || "https://api.openai.com/v1",
    openaiChatModel: env.OPENAI_CHAT_MODEL || "gpt-4o-mini",
    openaiTranscribeModel: env.OPENAI_TRANSCRIBE_MODEL || "whisper-1",
    openaiTtsModel: env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts",
    openaiTtsVoice: env.OPENAI_TTS_VOICE || "alloy",
    openaiEmbeddingModel: env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
    // Render sets RENDER_EXTERNAL_URL to the service URL (https://name.onrender.com).
    publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || "").replace(/\/$/, ""),
    emailFrom: env.EMAIL_FROM || "Blue Book <noreply@bluebook.app>",
    emailApiKey: env.RESEND_API_KEY || env.EMAIL_API_KEY || "",
    emailApiUrl: env.EMAIL_API_URL || "https://api.resend.com/emails",
    aiDailyLimit: parseDailyLimit(env.AI_DAILY_LIMIT),
    vapidPublicKey: env.VAPID_PUBLIC_KEY || "",
    vapidPrivateKey: env.VAPID_PRIVATE_KEY || "",
    vapidSubject: env.VAPID_SUBJECT || "mailto:admin@bluebook.app",
    deletionGraceDays: 7,
    guestCardLimit: 30,
  };
}

export type AppConfig = ReturnType<typeof buildConfig>;

export const config: AppConfig = buildConfig(process.env);

/** Refresh the shared config object from another environment source (used by the Sites Worker). */
export function applyConfigEnv(env: EnvSource): void {
  Object.assign(config, buildConfig(env));
}

export function ensureDataDirs(): void {
  for (const dir of [config.dataDir, path.join(config.dataDir, "uploads")]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function getDbPath(): string {
  return process.env.DB_PATH || path.join(config.dataDir, "bluebook.sqlite");
}
