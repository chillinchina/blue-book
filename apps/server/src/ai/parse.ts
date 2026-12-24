import type { TranscriptSegment } from "./types";

/** Parse JSON even when the model wraps it in code fences or adds a sentence. */
export function parseJsonLoose<T>(text: string): T {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // find the outer object below
  }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    } catch {
      // fall through
    }
  }
  throw new Error("The AI provider returned invalid JSON. Try again.");
}

/**
 * Remove chain-of-thought text that some reasoning models put in the visible
 * reply. Handles a closed think-tag block (with or without a leading opening
 * tag) and an unterminated opening tag. The tags are written with unicode
 * escapes so this source file stays plain text.
 */
export function stripThinking(text: string): string {
  let out = text.replace(/[\s\S]*?\u003c\/think\u003e/gi, "");
  const open = out.search(/\u003cthink(?:\s[^>]*)?\u003e/i);
  if (open >= 0) out = out.slice(0, open);
  return out.trim();
}

export function toSeconds(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, value);
  if (typeof value === "string") {
    const parts = value.trim().split(":").map(Number);
    if (parts.length > 0 && parts.length <= 3 && parts.every((n) => Number.isFinite(n))) {
      return Math.max(0, parts.reduce((total, n) => total * 60 + n, 0));
    }
  }
  return 0;
}

interface TranscriptJson {
  language?: unknown;
  text?: unknown;
  segments?: { start?: unknown; end?: unknown; text?: unknown; speaker?: unknown }[];
}

/**
 * Turn a model's transcription answer into timestamped segments. Accepts JSON
 * (loose) with a `segments` array, or plain text as one segment.
 */
export function parseTranscript(
  raw: string,
  durationSec: number | undefined,
  providerName: string,
): { text: string; segments: TranscriptSegment[]; language?: string } {
  let parsed: TranscriptJson | null = null;
  try {
    parsed = parseJsonLoose<TranscriptJson>(raw);
  } catch {
    parsed = null;
  }
  const duration = durationSec && durationSec > 0 ? durationSec : 0;
  const rawSegments = Array.isArray(parsed?.segments) ? parsed.segments : [];
  let segments: TranscriptSegment[] = rawSegments
    .map((segment) => ({
      start: toSeconds(segment.start),
      end: toSeconds(segment.end),
      text: String(segment.text ?? "").trim(),
      speaker: String(segment.speaker ?? "").trim() || "Instructor",
    }))
    .filter((segment) => segment.text)
    .sort((a, b) => a.start - b.start);
  if (segments.length === 0) {
    const whole = String(parsed ? (parsed.text ?? "") : raw).trim();
    if (whole) segments = [{ start: 0, end: duration, text: whole, speaker: "Instructor" }];
  }
  segments = segments.map((segment, index) => {
    let end = segment.end;
    if (end <= segment.start) {
      const nextStart = index + 1 < segments.length ? segments[index + 1].start : 0;
      end = Math.max(segment.start + 1, nextStart || duration);
    }
    return { ...segment, end };
  });
  const text = segments.map((segment) => segment.text).join(" ").trim();
  if (!text) throw new Error(`${providerName} returned an empty transcript. The recording may be silent, too short, or in an unsupported format.`);
  return { text, segments, language: typeof parsed?.language === "string" ? parsed.language : undefined };
}
