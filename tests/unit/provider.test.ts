import { describe, expect, it } from "vitest";
import { resolveProviderName } from "../../apps/server/src/ai/index";

const keys = (
  overrides: Partial<{ requested: string; hasGeminiKey: boolean; hasNvidiaKey: boolean; hasOpenaiKey: boolean; freeAvailable: boolean }> = {},
) => ({
  requested: "",
  hasGeminiKey: false,
  hasNvidiaKey: false,
  hasOpenaiKey: false,
  freeAvailable: false,
  ...overrides,
});

describe("AI provider selection rules", () => {
  it("uses the mock provider when AI_PROVIDER is unset, no key exists, and the free provider is off", () => {
    expect(resolveProviderName(keys())).toEqual({ provider: "mock" });
  });

  it("auto-selects the free keyless provider when AI_PROVIDER is unset and no key exists", () => {
    expect(resolveProviderName(keys({ freeAvailable: true }))).toEqual({ provider: "free" });
  });

  it("auto-selects Gemini when only GEMINI_API_KEY is set", () => {
    expect(resolveProviderName(keys({ hasGeminiKey: true }))).toEqual({ provider: "gemini" });
  });

  it("auto-selects NVIDIA when only NVIDIA_API_KEY is set", () => {
    expect(resolveProviderName(keys({ hasNvidiaKey: true }))).toEqual({ provider: "nvidia" });
  });

  it("auto-selects OpenAI when only OPENAI_API_KEY is set", () => {
    expect(resolveProviderName(keys({ hasOpenaiKey: true }))).toEqual({ provider: "openai" });
  });

  it("prefers Gemini, then NVIDIA, then OpenAI when several keys are set", () => {
    expect(resolveProviderName(keys({ hasGeminiKey: true, hasNvidiaKey: true, hasOpenaiKey: true }))).toEqual({ provider: "gemini" });
    expect(resolveProviderName(keys({ hasNvidiaKey: true, hasOpenaiKey: true }))).toEqual({ provider: "nvidia" });
  });

  it("prefers any real key over the free provider", () => {
    expect(resolveProviderName(keys({ hasGeminiKey: true, freeAvailable: true }))).toEqual({ provider: "gemini" });
    expect(resolveProviderName(keys({ hasNvidiaKey: true, freeAvailable: true }))).toEqual({ provider: "nvidia" });
    expect(resolveProviderName(keys({ hasOpenaiKey: true, freeAvailable: true }))).toEqual({ provider: "openai" });
  });

  it("honors an explicit provider even when other keys exist", () => {
    const all = keys({ hasGeminiKey: true, hasNvidiaKey: true, hasOpenaiKey: true, freeAvailable: true });
    expect(resolveProviderName({ ...all, requested: "mock" })).toEqual({ provider: "mock" });
    expect(resolveProviderName({ ...all, requested: "openai" })).toEqual({ provider: "openai" });
    expect(resolveProviderName({ ...all, requested: "gemini" })).toEqual({ provider: "gemini" });
    expect(resolveProviderName({ ...all, requested: "nvidia" })).toEqual({ provider: "nvidia" });
    expect(resolveProviderName({ ...all, requested: "free" })).toEqual({ provider: "free" });
    expect(resolveProviderName({ ...all, requested: "freeai" })).toEqual({ provider: "free" });
    expect(resolveProviderName({ ...all, requested: "NVIDIA" })).toEqual({ provider: "nvidia" });
    expect(resolveProviderName(keys({ hasGeminiKey: true, requested: "GEMINI" }))).toEqual({ provider: "gemini" });
  });

  it("fails clearly when a forced provider has no key instead of falling back to mock", () => {
    const gemini = resolveProviderName(keys({ requested: "gemini", hasOpenaiKey: true }));
    expect(gemini).toMatchObject({ provider: "gemini" });
    expect("error" in gemini && gemini.error).toMatch(/GEMINI_API_KEY is not set/);
    const nvidia = resolveProviderName(keys({ requested: "nvidia", hasGeminiKey: true }));
    expect(nvidia).toMatchObject({ provider: "nvidia" });
    expect("error" in nvidia && nvidia.error).toMatch(/NVIDIA_API_KEY is not set.*build\.nvidia\.com/);
    const openai = resolveProviderName(keys({ requested: "openai", hasGeminiKey: true }));
    expect(openai).toMatchObject({ provider: "openai" });
    expect("error" in openai && openai.error).toMatch(/OPENAI_API_KEY is not set/);
    const free = resolveProviderName(keys({ requested: "free", freeAvailable: false }));
    expect(free).toMatchObject({ provider: "free" });
    expect("error" in free && free.error).toMatch(/FREE_AI_URL is empty/);
  });

  it("reports an unknown AI_PROVIDER value with the allowed options", () => {
    const decision = resolveProviderName(keys({ requested: "claude" }));
    expect(decision).toMatchObject({ provider: "claude" });
    expect("error" in decision && decision.error).toMatch(/Unknown AI_PROVIDER "claude".*gemini, nvidia, openai, free, or mock/);
  });
});
