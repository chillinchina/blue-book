import type { CSSProperties } from "react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { api } from "./api";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function uid(prefix = "id"): string {
  const random = globalThis.crypto?.randomUUID?.().replace(/-/g, "").slice(0, 12) ?? Math.random().toString(36).slice(2, 14);
  return `${prefix}_${random}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/* ----------------------------- Dates ------------------------------ */

export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function isoDate(date: Date | string = new Date()): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatDate(value?: string | Date | null, options: Intl.DateTimeFormatOptions = {}): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...options });
}

export function formatDateLong(value?: string | Date | null): string {
  return formatDate(value, { weekday: "short", month: "long", day: "numeric", year: "numeric" });
}

export function formatTime(value?: string | Date | null): string {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function formatDateTime(value?: string | Date | null): string {
  if (!value) return "—";
  return `${formatDate(value, { weekday: "short" })} · ${formatTime(value)}`;
}

/** "Today", "Tomorrow", "in 4 days", or "2 days ago". */
export function relativeDay(value?: string | Date | null): string {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const target = new Date(date);
  target.setHours(0, 0, 0, 0);
  const diff = Math.round((target.getTime() - start.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff > 1 && diff < 7) return `in ${diff} days`;
  if (diff < -1 && diff > -7) return `${Math.abs(diff)} days ago`;
  return formatDate(date);
}

export function daysUntil(value?: string | Date | null): number {
  if (!value) return 9999;
  const date = typeof value === "string" ? new Date(value) : value;
  return Math.ceil((date.getTime() - Date.now()) / 86_400_000);
}

export function countdownParts(target?: string | Date | null): { days: number; hours: number; minutes: number; seconds: number; past: boolean } {
  const end = target ? new Date(target).getTime() : Date.now();
  const diff = end - Date.now();
  const past = diff < 0;
  const abs = Math.abs(diff);
  return {
    days: Math.floor(abs / 86_400_000),
    hours: Math.floor((abs % 86_400_000) / 3_600_000),
    minutes: Math.floor((abs % 3_600_000) / 60_000),
    seconds: Math.floor((abs % 60_000) / 1000),
    past,
  };
}

export function timeAgo(value?: string | Date | null): string {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(date);
}

/** Seconds -> "9:05" or "1:02:10". */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

export function formatMinutesLabel(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function parseTimeToMinutes(time?: string | null): number {
  if (!time) return 0;
  const [h, m] = time.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minutesToTimeLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = Math.round(minutes % 60);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

/* ----------------------------- Files ------------------------------ */

export function downloadBlob(filename: string, content: BlobPart, type = "text/plain;charset=utf-8"): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function fileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
}

export function safeFilename(name: string, fallback = "blue-book"): string {
  return (name || fallback).replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 60) || fallback;
}

/* ----------------------------- Text ------------------------------- */

export function stripHtml(html: string): string {
  if (!html) return "";
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script, style").forEach((node) => node.remove());
    return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
  }
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function initials(name?: string | null): string {
  if (!name) return "BB";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "BB";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return `${count} ${count === 1 ? singular : plural ?? `${singular}s`}`;
}

export function pct(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

/* ----------------------------- Speech ----------------------------- */

let liveTtsEnabled = false;
let activeTtsAudio: HTMLAudioElement | null = null;
let cancelActiveTts: (() => void) | null = null;
let ttsSession = 0;

/** Set by AppContext: when a real provider is active, read-aloud uses the server TTS route. */
export function setLiveTtsEnabled(enabled: boolean): void {
  liveTtsEnabled = enabled;
}

export function speechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

/** Browser read-aloud. Uses the Web Speech API, which works offline on most devices. */
function speakWithBrowser(
  text: string,
  options: { rate?: number; lang?: string; onEnd?: () => void; onBoundary?: (charIndex: number) => void } = {},
): boolean {
  if (!speechSupported()) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = clamp(options.rate ?? 1, 0.5, 2);
    utterance.lang = options.lang ?? "en-US";
    if (options.onEnd) utterance.onend = () => options.onEnd?.();
    if (options.onBoundary) utterance.onboundary = (event) => options.onBoundary?.(event.charIndex);
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

function splitForTts(text: string, max = 3500): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf(". ", max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(" ", max);
    if (cut < max * 0.5) cut = max;
    chunks.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/**
 * Read-aloud. When a live provider is active, plays audio from POST /api/ai/tts
 * (the server has a 4000-character limit per call, so long text is chunked).
 * On any failure it falls back to browser voices. Word-boundary callbacks are
 * browser-only; the Reading page reader keeps using the Web Speech API directly
 * for word highlighting.
 */
export function speak(
  text: string,
  options: { rate?: number; lang?: string; onEnd?: () => void; onBoundary?: (charIndex: number) => void } = {},
): boolean {
  const clean = text.trim();
  if (liveTtsEnabled && clean) {
    stopSpeaking();
    const session = ++ttsSession;
    void (async () => {
      try {
        for (const chunk of splitForTts(clean)) {
          if (session !== ttsSession) return;
          const result = await api<{ audioBase64?: string; mime?: string; browserFallback?: boolean }>("/api/ai/tts", {
            method: "POST",
            body: { text: chunk, speed: clamp(options.rate ?? 1, 0.5, 2), language: options.lang ?? "en-US" },
            queue: false,
            cache: false,
          });
          if (session !== ttsSession) return;
          if (!result.audioBase64) throw new Error("No speech audio was returned.");
          const audio = new Audio(`data:${result.mime || "audio/wav"};base64,${result.audioBase64}`);
          activeTtsAudio = audio;
          await new Promise<void>((resolve, reject) => {
            cancelActiveTts = resolve;
            audio.onended = () => resolve();
            audio.onerror = () => reject(new Error("Speech audio could not be played."));
            audio.play().catch(reject);
          });
          cancelActiveTts = null;
          if (activeTtsAudio === audio) activeTtsAudio = null;
        }
        if (session === ttsSession) options.onEnd?.();
      } catch {
        if (activeTtsAudio) {
          try {
            activeTtsAudio.pause();
          } catch {
            // ignore
          }
          activeTtsAudio = null;
        }
        cancelActiveTts = null;
        if (session !== ttsSession) return;
        if (!speakWithBrowser(clean, options)) options.onEnd?.();
      }
    })();
    return true;
  }
  return speakWithBrowser(text, options);
}

export function stopSpeaking(): void {
  ttsSession += 1;
  if (cancelActiveTts) {
    cancelActiveTts();
    cancelActiveTts = null;
  }
  if (activeTtsAudio) {
    try {
      activeTtsAudio.pause();
      activeTtsAudio.src = "";
    } catch {
      // ignore
    }
    activeTtsAudio = null;
  }
  if (speechSupported()) window.speechSynthesis.cancel();
}

/* ----------------------------- Colours ---------------------------- */

export const COURSE_COLOR_KEYS = ["cobalt", "coral", "lemon", "mint", "lilac", "sky"] as const;
export type CourseColorKey = (typeof COURSE_COLOR_KEYS)[number];

export const COURSE_COLOR_HEX: Record<string, string> = {
  cobalt: "#1f4bff",
  blue: "#1f4bff",
  coral: "#ff7a59",
  lemon: "#f2cc3d",
  mint: "#5cc9a7",
  lilac: "#a58fff",
  sky: "#5eb1ef",
  pink: "#ef7eb0",
  green: "#5cc9a7",
  yellow: "#f2cc3d",
  purple: "#a58fff",
};

export function courseHex(color?: string | null): string {
  return COURSE_COLOR_HEX[color ?? ""] ?? "#1f4bff";
}

/** Inline style for a soft coloured tile that works in both themes. */
export function softColorStyle(color?: string | null): React.CSSProperties {
  const hex = courseHex(color);
  return { backgroundColor: `${hex}1f`, color: hex, borderColor: `${hex}33` };
}

/** Display name for the AI provider in badges and cards. */
export function providerDisplayName(name: string): string {
  return name === "free" ? "Free AI (no key)" : name;
}

export function greeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 5) return "Still up";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  if (h < 22) return "Good evening";
  return "Winding down";
}

export function prettyExamDate(date?: string | null): string {
  if (!date) return "";
  const d = new Date(date.length <= 10 ? `${date}T12:00:00` : date);
  return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}
