/**
 * Route catalog for the keyless Free AI provider.
 *
 * Each route is one OpenAI-compatible /chat/completions endpoint plus a model ID.
 * Blue Book races routes across independent public gateways so one gateway's rate
 * limit or outage does not stall a request. All endpoints are keyless.
 */

export interface FreeRoute {
  /** Full URL of the OpenAI-compatible chat completions endpoint. */
  endpoint: string;
  model: string;
  /** Gateway name shown in error messages. */
  label: string;
  /** Gateway ID used for shared cooldowns (for example "freeai", "kilo", "grex"). */
  gateway: string;
  /** Lower tiers start first. Routes in the same tier rotate between calls. */
  tier: number;
  /** Chat request timeout. */
  timeoutMs?: number;
  /** Structured JSON request timeout. */
  structuredTimeoutMs?: number;
  /** Minimum output token budget for reasoning models (chat and structured JSON). */
  minMaxTokens?: number;
  /** Output token budget for image OCR routes. */
  maxTokens?: number;
}

/* ------------------------------ Default models ----------------------------- */

/** 12 Free.ai chat models (its own free Qwen engine). */
export const DEFAULT_FREE_CHAT_MODELS = [
  "auto-fast",
  "qwen7b",
  "auto-chat",
  "qwen3-8b",
  "mistral",
  "qwen-coder",
  "qwen3-coder",
  "auto-coding",
  "auto",
  "auto-reasoning",
  "deepseek-r1",
  "deepseek-r1-7b",
];

/** 2 Free.ai vision models for image OCR. */
export const DEFAULT_FREE_VISION_MODELS = ["qwen-vl", "qwen25-vl"];

/** 6 Kilo AI Gateway chat models. */
export const DEFAULT_FREE_BACKUP_CHAT_MODELS = [
  "upstage/solar-mini-4-5-free",
  "liquid/lfm-3-1.7b:free",
  "kilo-auto/free",
  "nvidia/nemotron-3.5-lightning:free",
  "openrouter/free",
  "stealth/glyph-cluster",
];

/** 3 Kilo AI Gateway vision models for image OCR. */
export const DEFAULT_FREE_BACKUP_VISION_MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "openrouter/free",
];

/** Extra keyless gateways that are on by default. */
export const FREE_EXTRA_GATEWAY_IDS = ["grex", "blockrun", "ovh", "vlmrun", "apiaifree", "pollinations"] as const;

/* ------------------------------- Build helpers ----------------------------- */

function trimBase(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function chatEndpoint(baseUrl: string): string {
  const base = trimBase(baseUrl);
  return base ? `${base}/chat/completions` : "";
}

function freeChatRoute(endpoint: string, model: string): FreeRoute {
  const fast = /^(auto-fast|qwen7b|auto-chat|qwen3-8b)$/;
  const reasoning = /reason|deepseek-r1/i;
  const tier = fast.test(model) ? 0 : reasoning.test(model) ? 2 : 1;
  return {
    endpoint,
    model,
    label: "Free AI",
    gateway: "freeai",
    tier,
    timeoutMs: tier === 2 ? 25_000 : 20_000,
    structuredTimeoutMs: 40_000,
    minMaxTokens: reasoning.test(model) ? 3200 : undefined,
  };
}

function freeVisionRoute(endpoint: string, model: string, tier = 0): FreeRoute {
  return { endpoint, model, label: "Free AI vision", gateway: "freeai", tier, maxTokens: 1600, timeoutMs: 30_000 };
}

function kiloChatRoute(endpoint: string, model: string): FreeRoute {
  const fast = /^(upstage\/solar-mini-4-5-free|liquid\/lfm-3-1\.7b:free)$/.test(model);
  return {
    endpoint,
    model,
    label: "Free AI backup",
    gateway: "kilo",
    tier: fast ? 0 : 1,
    timeoutMs: 30_000,
    structuredTimeoutMs: 45_000,
    minMaxTokens: 3200,
  };
}

function kiloVisionRoute(endpoint: string, model: string, tier = 1): FreeRoute {
  return { endpoint, model, label: "Free AI vision backup", gateway: "kilo", tier, maxTokens: 2400, timeoutMs: 45_000 };
}

function extraRoute(
  gateway: string,
  label: string,
  endpoint: string,
  model: string,
  options: { tier: number; vision?: boolean; minMaxTokens?: number; maxTokens?: number; timeoutMs: number; structuredTimeoutMs?: number },
): FreeRoute {
  return {
    endpoint,
    model,
    label,
    gateway,
    tier: options.tier,
    timeoutMs: options.timeoutMs,
    ...(options.vision ? { maxTokens: options.maxTokens ?? 1600 } : { minMaxTokens: options.minMaxTokens, structuredTimeoutMs: options.structuredTimeoutMs ?? Math.max(options.timeoutMs, 30_000) }),
  };
}

function extraGatewayRoutes(id: string): { chat: FreeRoute[]; vision: FreeRoute[] } {
  const chat: FreeRoute[] = [];
  const vision: FreeRoute[] = [];
  if (id === "grex") {
    const endpoint = "https://grexlabs.in/api/v1/chat/completions";
    const label = "GrexLabs";
    const fast = [
      "mistralai/mistral-small-2409:free",
      "particle-ai/particle-1:free",
      "google/gemma-3-4b:free",
      "inclusionai/ling-3.2-flash:free",
      "meta/llama-3.2-3b:free",
      "auto:free",
      "deepseek/deepseek-v4:free",
      "meta/llama-4-maverick:free",
      "nvidia/nemotron-3.5-lightning:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
    ];
    const slow = [
      "moonshotai/kimi-k4:free",
      "zhipu/glm-5.3:free",
      "deepseek/deepseek-r2:free",
      "baidu/ernie-5.5-flash-preview:free",
      "recursive/flint-v1.0:free",
    ];
    for (const model of fast) {
      chat.push(extraRoute("grex", label, endpoint, model, { tier: 1, timeoutMs: 20_000, structuredTimeoutMs: 35_000, minMaxTokens: /nvidia|auto/i.test(model) ? 3200 : 2000 }));
    }
    for (const model of slow) {
      chat.push(extraRoute("grex", label, endpoint, model, { tier: 2, timeoutMs: 30_000, structuredTimeoutMs: 45_000, minMaxTokens: /deepseek-r2/i.test(model) ? 3200 : 2400 }));
    }
  } else if (id === "blockrun") {
    const endpoint = "https://blockrun.ai/api/v1/chat/completions";
    const label = "BlockRun";
    const tier1 = ["nvidia/nemotron-3.5-lightning", "nvidia/nemotron-3-ultra-550b", "poolside/laguna-xs-2.1"];
    const tier2 = [
      "nvidia/nemotron-3-super-120b",
      "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
      "nvidia/nemotron-3.5-bolt",
      "nvidia/minimax-m3.1-flash",
      "stepfun/step-5-preview",
      "thinkingmachines/inkling-2-small",
    ];
    for (const model of tier1) {
      chat.push(extraRoute("blockrun", label, endpoint, model, { tier: 1, timeoutMs: 15_000, structuredTimeoutMs: 30_000, minMaxTokens: /laguna/i.test(model) ? 1600 : 3200 }));
    }
    for (const model of tier2) {
      chat.push(extraRoute("blockrun", label, endpoint, model, { tier: 2, timeoutMs: 25_000, structuredTimeoutMs: 40_000, minMaxTokens: /nvidia|stepfun/i.test(model) ? 3200 : 2400 }));
    }
    for (const model of [
      "nvidia/nemotron-3-super-120b",
      "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
      "nvidia/nemotron-3.5-bolt",
      "stepfun/step-5-preview",
    ]) {
      vision.push(extraRoute("blockrun", label, endpoint, model, { tier: 2, vision: true, maxTokens: 2400, timeoutMs: 25_000 }));
    }
  } else if (id === "ovh") {
    const endpoint = "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions";
    const label = "OVHcloud";
    const top = ["Qwen3.8-27B"];
    const rest = [
      "nemotron3-omni-30b",
      "gpt-oss-120b",
      "gpt-oss-20b",
      "Meta-Llama-3_3-70B-Instruct",
      "Qwen3.5-397B-A17B",
      "DeepSeek-V4.1-Flash-1017",
      "laguna-xs-2.1",
    ];
    for (const model of top) {
      chat.push(extraRoute("ovh", label, endpoint, model, { tier: 0, timeoutMs: 15_000, structuredTimeoutMs: 30_000 }));
    }
    for (const model of rest) {
      chat.push(extraRoute("ovh", label, endpoint, model, { tier: 1, timeoutMs: 18_000, structuredTimeoutMs: 30_000, minMaxTokens: /nemotron/i.test(model) ? 2400 : 1600 }));
    }
    vision.push(extraRoute("ovh", label, endpoint, "Qwen2.5-VL-72B-Instruct", { tier: 0, vision: true, maxTokens: 1600, timeoutMs: 25_000 }));
    vision.push(extraRoute("ovh", label, endpoint, "nemotron3-omni-30b", { tier: 1, vision: true, maxTokens: 2400, timeoutMs: 30_000 }));
    vision.push(extraRoute("ovh", label, endpoint, "qwen3-vl-30b-a3b", { tier: 1, vision: true, maxTokens: 1600, timeoutMs: 25_000 }));
  } else if (id === "vlmrun") {
    const endpoint = "https://gateway.vlm.run/v1/openai/chat/completions";
    chat.push(extraRoute("vlmrun", "VLM Run", endpoint, "qwen/qwen3.5-0.8b", { tier: 1, timeoutMs: 12_000, structuredTimeoutMs: 20_000, minMaxTokens: 1600 }));
    for (const model of ["lightonai/lightonocr-3-4b", "paddlepaddle/paddleocr-vl-1.8"]) {
      vision.push(extraRoute("vlmrun", "VLM Run OCR", endpoint, model, { tier: 0, vision: true, maxTokens: 1600, timeoutMs: 20_000 }));
    }
    // dots.mocr is fast but can add stray characters, so it runs after the two cleaner OCR readers.
    vision.push(extraRoute("vlmrun", "VLM Run OCR", endpoint, "rednote-hilab/dots.mocr", { tier: 1, vision: true, maxTokens: 1600, timeoutMs: 20_000 }));
    vision.push(extraRoute("vlmrun", "VLM Run", endpoint, "qwen/qwen3.5-0.8b", { tier: 1, vision: true, maxTokens: 1600, timeoutMs: 20_000 }));
  } else if (id === "apiaifree") {
    const endpoint = "https://api.apiaifree.com/v1/chat/completions";
    chat.push(extraRoute("apiaifree", "apiaifree", endpoint, "free-ai", { tier: 0, timeoutMs: 18_000, structuredTimeoutMs: 30_000, minMaxTokens: 1600 }));
  } else if (id === "pollinations") {
    chat.push(extraRoute("pollinations", "Pollinations", "https://text.pollinations.ai/openai", "openai-fast", { tier: 2, timeoutMs: 15_000, structuredTimeoutMs: 25_000, minMaxTokens: 1600 }));
  }
  return { chat, vision };
}

export interface FreeRouteInput {
  primaryUrl: string;
  primaryChatModels: string[];
  primaryVisionModels: string[];
  backupUrl: string;
  backupChatModels: string[];
  backupVisionModels: string[];
  extraGateways: string[];
}

/** Build the chat and vision route lists from the configured gateway URLs and model lists. */
export function buildFreeRoutes(input: FreeRouteInput): { chat: FreeRoute[]; vision: FreeRoute[] } {
  const chat: FreeRoute[] = [];
  const vision: FreeRoute[] = [];
  const primary = chatEndpoint(input.primaryUrl);
  if (primary) {
    for (const model of input.primaryChatModels) chat.push(freeChatRoute(primary, model));
    for (const model of input.primaryVisionModels) vision.push(freeVisionRoute(primary, model));
  }
  const backup = chatEndpoint(input.backupUrl);
  if (backup) {
    for (const model of input.backupChatModels) chat.push(kiloChatRoute(backup, model));
    for (const model of input.backupVisionModels) vision.push(kiloVisionRoute(backup, model));
  }
  const enabled = new Set(input.extraGateways);
  for (const id of FREE_EXTRA_GATEWAY_IDS) {
    if (!enabled.has(id)) continue;
    const routes = extraGatewayRoutes(id);
    chat.push(...routes.chat);
    vision.push(...routes.vision);
  }
  return { chat, vision };
}
