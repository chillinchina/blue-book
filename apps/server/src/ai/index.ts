import { config } from "../config";
import { MockAIProvider } from "./mock";
import { OpenAIProvider } from "./openai";
import { GeminiProvider } from "./gemini";
import { NvidiaProvider } from "./nvidia";
import { FreeProvider } from "./free";
import { LOCAL_OCR_AVAILABLE, recognizeImageText } from "./localOcr";
import { buildFreeRoutes } from "./freeRoutes";
import type { AIProvider } from "./types";

export * from "./types";
export * from "./safety";

let provider: AIProvider | null = null;

/**
 * Stands in when a real provider is requested but cannot be used (missing key,
 * unknown AI_PROVIDER). Every AI call fails with a clear setup message instead
 * of silently falling back to the mock provider.
 */
class UnavailableProvider implements AIProvider {
  readonly supportsPhonemes = false;
  readonly unavailable = true;

  constructor(
    readonly name: string,
    readonly model: string,
    readonly reason: string,
  ) {}

  async chat(): Promise<string> {
    throw new Error(this.reason);
  }
  async structured<T>(): Promise<T> {
    throw new Error(this.reason);
  }
  async transcribe(): Promise<never> {
    throw new Error(this.reason);
  }
  async scoreSpeech(): Promise<never> {
    throw new Error(this.reason);
  }
  async synthesizeSpeech(): Promise<never> {
    throw new Error(this.reason);
  }
  async embed(): Promise<never> {
    throw new Error(this.reason);
  }
  async extractText(): Promise<never> {
    throw new Error(this.reason);
  }
}

function createGeminiProvider(): AIProvider {
  return new GeminiProvider(config.geminiApiKey, {
    baseUrl: config.geminiBaseUrl,
    chatModel: config.geminiChatModel,
    embeddingModel: config.geminiEmbeddingModel,
    embeddingDimensions: config.geminiEmbeddingDimensions,
    ttsModel: config.geminiTtsModel,
    ttsVoice: config.geminiTtsVoice,
    transcribeModel: config.geminiTranscribeModel,
  });
}

function createNvidiaProvider(): AIProvider {
  return new NvidiaProvider(config.nvidiaApiKey, {
    baseUrl: config.nvidiaBaseUrl,
    chatModel: config.nvidiaChatModel,
    visionModel: config.nvidiaVisionModel,
    transcribeModel: config.nvidiaTranscribeModel || undefined,
    ttsUrl: config.nvidiaTtsUrl,
    ttsVoice: config.nvidiaTtsVoice,
    ttsLanguage: config.nvidiaTtsLanguage,
    voices: config.nvidiaTtsVoices,
    embeddingModel: config.nvidiaEmbeddingModel,
    embeddingDimensions: config.nvidiaEmbeddingDimensions,
  });
}

function createFreeProvider(): AIProvider {
  const routes = buildFreeRoutes({
    primaryUrl: config.freeAiUrl,
    primaryChatModels: config.freeAiChatModels,
    primaryVisionModels: config.freeAiVisionModels,
    backupUrl: config.freeAiBackupUrl,
    backupChatModels: config.freeAiBackupChatModels,
    backupVisionModels: config.freeAiBackupVisionModels,
    extraGateways: config.freeAiExtraGateways,
  });
  return new FreeProvider({
    baseUrl: config.freeAiUrl,
    chatModel: config.freeAiChatModel,
    visionModel: config.freeAiVisionModel,
    backupUrl: config.freeAiBackupUrl,
    backupChatModel: config.freeAiBackupChatModel,
    backupVisionModel: config.freeAiBackupVisionModel,
    transcribeUrl: config.freeAiTranscribeUrl,
    transcribeModel: config.freeAiTranscribeModel,
    chatRoutes: routes.chat,
    visionRoutes: routes.vision,
    ocrFallback: LOCAL_OCR_AVAILABLE ? recognizeImageText : null,
  });
}

/** Pure provider choice so the auto-detection rules can be unit tested. */
export type ProviderDecision = { provider: "mock" | "gemini" | "nvidia" | "openai" | "free" } | { provider: string; error: string };

export function resolveProviderName(input: {
  requested: string;
  hasGeminiKey: boolean;
  hasNvidiaKey: boolean;
  hasOpenaiKey: boolean;
  /** True when a keyless free endpoint is configured (the default). */
  freeAvailable?: boolean;
}): ProviderDecision {
  const requested = input.requested.toLowerCase();
  const freeAvailable = input.freeAvailable ?? false;
  if (requested === "mock") return { provider: "mock" };
  if (requested === "gemini") {
    return input.hasGeminiKey ? { provider: "gemini" } : { provider: "gemini", error: "GEMINI_API_KEY is not set. Add it to the server environment, or set AI_PROVIDER=mock." };
  }
  if (requested === "nvidia") {
    return input.hasNvidiaKey
      ? { provider: "nvidia" }
      : { provider: "nvidia", error: "NVIDIA_API_KEY is not set. Get a free key at https://build.nvidia.com/settings/api-keys, add it to the server environment, or set AI_PROVIDER=mock." };
  }
  if (requested === "openai") {
    return input.hasOpenaiKey ? { provider: "openai" } : { provider: "openai", error: "OPENAI_API_KEY is not set. Add it to the server environment, or set AI_PROVIDER=mock." };
  }
  if (requested === "free" || requested === "freeai") {
    return freeAvailable
      ? { provider: "free" }
      : { provider: "free", error: "The free keyless AI provider is turned off because FREE_AI_URL is empty. Set FREE_AI_URL to a keyless OpenAI-compatible base URL, or set AI_PROVIDER=mock." };
  }
  if (requested) return { provider: requested, error: `Unknown AI_PROVIDER "${requested}". Use gemini, nvidia, openai, free, or mock.` };
  // AI_PROVIDER is unset: use whichever real key exists, then the keyless free provider, then the offline mock.
  if (input.hasGeminiKey) return { provider: "gemini" };
  if (input.hasNvidiaKey) return { provider: "nvidia" };
  if (input.hasOpenaiKey) return { provider: "openai" };
  if (freeAvailable) return { provider: "free" };
  return { provider: "mock" };
}

function selectProvider(): AIProvider {
  const decision = resolveProviderName({
    requested: config.aiProvider,
    hasGeminiKey: Boolean(config.geminiApiKey),
    hasNvidiaKey: Boolean(config.nvidiaApiKey),
    hasOpenaiKey: Boolean(config.openaiApiKey),
    freeAvailable: Boolean(config.freeAiUrl.trim()),
  });
  if ("error" in decision) return new UnavailableProvider(decision.provider, "not configured", decision.error);
  if (decision.provider === "mock") return new MockAIProvider();
  if (decision.provider === "gemini") return createGeminiProvider();
  if (decision.provider === "nvidia") return createNvidiaProvider();
  if (decision.provider === "free") return createFreeProvider();
  return new OpenAIProvider(config.openaiApiKey, config.openaiBaseUrl, config.openaiChatModel);
}

/**
 * Pick the configured provider. With a key and no AI_PROVIDER, the key picks
 * the provider (Gemini first, then NVIDIA, then OpenAI). With no keys, the app
 * uses the keyless Free AI provider when FREE_AI_URL is set (the default), and
 * otherwise the deterministic mock provider.
 */
export function getAIProvider(): AIProvider {
  if (provider) return provider;
  provider = selectProvider();
  return provider;
}

export function setAIProviderForTests(next: AIProvider | null): void {
  provider = next;
}


