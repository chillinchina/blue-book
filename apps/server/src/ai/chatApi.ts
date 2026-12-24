import type { AIMessage } from "./types";
import { AI_BEHAVIOR_RULES } from "./prompts";
import { stripThinking } from "./parse";

/** Shared helpers for OpenAI-compatible chat completion gateways (NVIDIA NIM, Free.ai, Kilo AI Gateway). */

export interface ChatChoice {
  finish_reason?: string | null;
  message?: {
    content?: unknown;
    reasoning_content?: unknown;
    reasoning?: unknown;
  };
}

export interface ChatResponse {
  choices?: ChatChoice[];
  model?: string;
}

export function clampTemperature(value: number): number {
  if (!Number.isFinite(value)) return 0.4;
  return Math.min(1, Math.max(0.01, value));
}

export function errorMessage(data: unknown, raw: string, fallback: string): string {
  const record = data as { error?: { message?: unknown } | string; detail?: unknown; message?: unknown } | null;
  const err = record?.error;
  const candidate =
    typeof err === "string"
      ? err
      : err && typeof err === "object" && "message" in err
        ? String(err.message ?? "")
        : typeof record?.detail === "string"
          ? record.detail
          : typeof record?.message === "string"
            ? record.message
            : "";
  return (candidate || raw || fallback || "Unknown error").slice(0, 300);
}

export function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text?: unknown }).text ?? "") : ""))
    .join("");
}

/** Return the final answer text. Reasoning fields are ignored; a length cutoff gets a clear error. */
export function answerFrom(data: ChatResponse, label: string): string {
  const choice = data.choices?.[0];
  const message = choice?.message ?? {};
  const content = stripThinking(contentText(message.content));
  if (content) return content;
  const finish = choice?.finish_reason ?? undefined;
  const reasoning =
    typeof message.reasoning_content === "string"
      ? message.reasoning_content
      : typeof message.reasoning === "string"
        ? message.reasoning
        : "";
  if (finish === "length") throw new Error(`${label} ran out of tokens before it wrote an answer. Try a shorter request or fewer items.`);
  if (reasoning.trim()) throw new Error(`${label} returned reasoning but no final answer. Try again.`);
  throw new Error(`${label} returned an empty answer. Try again.`);
}

export function imagePart(image: { mime: string; base64: string }): { type: "image_url"; image_url: { url: string } } {
  return { type: "image_url", image_url: { url: `data:${image.mime};base64,${image.base64}` } };
}

export function messageContent(message: AIMessage): unknown {
  if (!message.images?.length) return message.content;
  return [{ type: "text", text: message.content }, ...message.images.map(imagePart)];
}

export function payloadMessages(messages: AIMessage[], behaviorRules: boolean): Record<string, unknown>[] {
  const systemParts: string[] = [];
  const out: Record<string, unknown>[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      if (message.content.trim()) systemParts.push(message.content.trim());
      continue;
    }
    out.push({ role: message.role, content: messageContent(message) });
  }
  const system = systemParts.join("\n\n");
  if (behaviorRules) {
    const full = system.includes("You are Blue Book") ? system : [AI_BEHAVIOR_RULES, system].filter(Boolean).join("\n\n");
    out.unshift({ role: "system", content: full });
  } else if (system) {
    out.unshift({ role: "system", content: system });
  }
  return out;
}
