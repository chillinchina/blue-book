/* Pure helpers for the Toolbox page: quick capture, milestones, weekly recap,
 * smart digest preview, syllabus date parsing, and backup reminders. */

import { addDaysToKey, dateKeyLocal, dateKeyToDay, weekStartKey } from "./collegeTools";

/* ------------------------------- Types -------------------------------- */

export type CaptureKind = "link" | "note" | "task" | "idea";
export const CAPTURE_KINDS: { value: CaptureKind; label: string }[] = [
  { value: "note", label: "Note" },
  { value: "link", label: "Link" },
  { value: "task", label: "Task" },
  { value: "idea", label: "Idea" },
];

export interface CaptureItem {
  id: string;
  kind: CaptureKind;
  text: string;
  url: string;
  createdAt: string;
}

export type MilestoneType = "class" | "exam" | "break" | "deadline" | "social" | "other";
export const MILESTONE_TYPES: { value: MilestoneType; label: string }[] = [
  { value: "class", label: "Class" },
  { value: "exam", label: "Exam" },
  { value: "break", label: "Break" },
  { value: "deadline", label: "Deadline" },
  { value: "social", label: "Social" },
  { value: "other", label: "Other" },
];
const MILESTONE_TYPE_VALUES = MILESTONE_TYPES.map((item) => item.value);

export interface Milestone {
  id: string;
  title: string;
  date: string;
  type: MilestoneType;
  course: string;
  notes: string;
}

export interface CalendarEventLite {
  id: string;
  title: string;
  startAt: string;
  endAt?: string | null;
  allDay?: boolean;
  type?: string;
  description?: string;
  courseId?: string | null;
}

export interface TimelineItem {
  id: string;
  title: string;
  date: string;
  /** Start time as an ISO timestamp, or "" for all-day items. */
  time: string;
  type: MilestoneType;
  source: "calendar" | "milestone";
  course: string;
  notes: string;
}

export interface DigestSettings {
  enabled: boolean;
  time: string;
  quietStart: string;
  quietEnd: string;
  deadlines: boolean;
  dueCards: boolean;
  habits: boolean;
  events: boolean;
}

export type BackupInterval = "off" | "weekly" | "monthly";
export interface BackupSettings {
  lastBackupAt: string | null;
  interval: BackupInterval;
}

export type SyllabusItemType = "exam" | "assignment" | "reading" | "other";
export interface SyllabusItem {
  id: string;
  title: string;
  type: SyllabusItemType;
  date: string;
}

export interface RecapSnapshot {
  id: string;
  savedAt: string;
  weekLabel: string;
  xp: number;
  streak: number;
  dueCards: number;
  minutesToday: number;
  reflection: string;
  text: string;
}

export interface ToolboxState {
  captures: CaptureItem[];
  milestones: Milestone[];
  buddyName: string;
  buddyStreak: string;
  digest: DigestSettings;
  syllabusText: string;
  syllabusItems: SyllabusItem[];
  recaps: RecapSnapshot[];
  backup: BackupSettings;
}

export const MAX_CAPTURES = 300;
export const MAX_MILESTONES = 300;
export const MAX_SYLLABUS_ITEMS = 60;
export const MAX_RECAPS = 12;
export const MAX_SYLLABUS_TEXT = 20_000;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanTime(value: unknown, fallback: string): string {
  return typeof value === "string" && TIME_RE.test(value.trim()) ? value.trim() : fallback;
}

function cleanIso(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/* ------------------------------- Defaults ----------------------------- */

export function defaultDigestSettings(): DigestSettings {
  return {
    enabled: true,
    time: "08:00",
    quietStart: "22:00",
    quietEnd: "07:00",
    deadlines: true,
    dueCards: true,
    habits: true,
    events: true,
  };
}

export function initialState(): ToolboxState {
  return {
    captures: [],
    milestones: [],
    buddyName: "",
    buddyStreak: "",
    digest: defaultDigestSettings(),
    syllabusText: "",
    syllabusItems: [],
    recaps: [],
    backup: { lastBackupAt: null, interval: "weekly" },
  };
}

/* ------------------------------ Normalize ----------------------------- */

export function normalizeToolboxState(raw: unknown): ToolboxState {
  const base = initialState();
  if (!raw || typeof raw !== "object") return base;
  const value = raw as Record<string, unknown>;

  const captures: CaptureItem[] = Array.isArray(value.captures)
    ? value.captures
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          id: cleanText(item.id, 80) || makeId("cap"),
          kind: CAPTURE_KINDS.some((k) => k.value === item.kind) ? (item.kind as CaptureKind) : "note",
          text: cleanText(item.text, 2000),
          url: normalizeUrl(typeof item.url === "string" ? item.url.slice(0, 1000) : ""),
          createdAt: cleanIso(item.createdAt) ?? new Date().toISOString(),
        }))
        .filter((item) => item.text.length > 0 || item.url.length > 0)
        .slice(0, MAX_CAPTURES)
    : [];

  const milestones: Milestone[] = Array.isArray(value.milestones)
    ? value.milestones
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          id: cleanText(item.id, 80) || makeId("mile"),
          title: cleanText(item.title, 120),
          date: typeof item.date === "string" && dateKeyToDay(item.date) !== null ? item.date : "",
          type: MILESTONE_TYPE_VALUES.includes(item.type as MilestoneType) ? (item.type as MilestoneType) : "other",
          course: cleanText(item.course, 80),
          notes: cleanText(item.notes, 500),
        }))
        .filter((item) => item.title.length > 0 && item.date.length > 0)
        .slice(0, MAX_MILESTONES)
    : [];

  const digestRaw = value.digest && typeof value.digest === "object" ? (value.digest as Record<string, unknown>) : {};
  const digestDefaults = defaultDigestSettings();
  const digest: DigestSettings = {
    enabled: digestRaw.enabled !== false,
    time: cleanTime(digestRaw.time, digestDefaults.time),
    quietStart: cleanTime(digestRaw.quietStart, digestDefaults.quietStart),
    quietEnd: cleanTime(digestRaw.quietEnd, digestDefaults.quietEnd),
    deadlines: digestRaw.deadlines !== false,
    dueCards: digestRaw.dueCards !== false,
    habits: digestRaw.habits !== false,
    events: digestRaw.events !== false,
  };

  const syllabusItems: SyllabusItem[] = Array.isArray(value.syllabusItems)
    ? value.syllabusItems
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          id: cleanText(item.id, 80) || makeId("syl"),
          title: cleanText(item.title, 140),
          type: (["exam", "assignment", "reading", "other"] as const).includes(item.type as SyllabusItemType) ? (item.type as SyllabusItemType) : "other",
          date: typeof item.date === "string" && dateKeyToDay(item.date) !== null ? item.date : "",
        }))
        .filter((item) => item.title.length > 0 && item.date.length > 0)
        .slice(0, MAX_SYLLABUS_ITEMS)
    : [];

  const recaps: RecapSnapshot[] = Array.isArray(value.recaps)
    ? value.recaps
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          id: cleanText(item.id, 80) || makeId("recap"),
          savedAt: cleanIso(item.savedAt) ?? new Date().toISOString(),
          weekLabel: cleanText(item.weekLabel, 60),
          xp: Math.max(0, Math.min(1_000_000, Math.round(Number(item.xp) || 0))),
          streak: Math.max(0, Math.min(10_000, Math.round(Number(item.streak) || 0))),
          dueCards: Math.max(0, Math.min(1_000_000, Math.round(Number(item.dueCards) || 0))),
          minutesToday: Math.max(0, Math.min(100_000, Math.round(Number(item.minutesToday) || 0))),
          reflection: cleanText(item.reflection, 1000),
          text: cleanText(item.text, 5000),
        }))
        .slice(0, MAX_RECAPS)
    : [];

  const backupRaw = value.backup && typeof value.backup === "object" ? (value.backup as Record<string, unknown>) : {};
  const interval: BackupInterval = backupRaw.interval === "off" || backupRaw.interval === "monthly" || backupRaw.interval === "weekly" ? backupRaw.interval : "weekly";
  const backup: BackupSettings = {
    lastBackupAt: cleanIso(backupRaw.lastBackupAt),
    interval,
  };

  return {
    captures,
    milestones,
    buddyName: cleanText(value.buddyName, 60),
    buddyStreak: cleanText(value.buddyStreak, 20),
    digest,
    syllabusText: typeof value.syllabusText === "string" ? value.syllabusText.slice(0, MAX_SYLLABUS_TEXT) : "",
    syllabusItems,
    recaps,
    backup,
  };
}

/* --------------------------- Quick capture ---------------------------- */

export interface ShareParams {
  title: string;
  text: string;
  url: string;
  hasShare: boolean;
}

/** Read the title/text/url fields that a PWA share target adds to the URL. */
export function parseShareParams(search: string): ShareParams {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const title = (params.get("title") ?? "").trim().slice(0, 300);
  const text = (params.get("text") ?? "").trim().slice(0, 4000);
  const url = (params.get("url") ?? "").trim().slice(0, 1000);
  return { title, text, url, hasShare: Boolean(title || text || url) };
}

/** Accept only http(s) links. A bare domain gets https:// in front. */
export function normalizeUrl(raw: string): string {
  const trimmed = raw.trim().slice(0, 1000);
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return ""; // block javascript:, data:, file: links
  if (/\s/.test(trimmed)) return "";
  return `https://${trimmed}`;
}

/** Build the prefilled capture text and kind from shared fields. */
export function captureDraftFromShare(share: ShareParams): { text: string; url: string; kind: CaptureKind } {
  const title = (share.title || "").trim();
  const text = (share.text || "").trim();
  // Keep the shared title when there is also body text (unless the text already starts with it).
  const body = (title && text && !text.toLowerCase().includes(title.toLowerCase()) ? `${title}\n${text}` : text || title).slice(0, 2000);
  const url = normalizeUrl(share.url);
  const kind: CaptureKind = url && !body ? "link" : url ? "link" : "note";
  return { text: body, url, kind };
}

export function captureKindLabel(kind: CaptureKind): string {
  return CAPTURE_KINDS.find((item) => item.value === kind)?.label ?? "Note";
}

/** One line per saved item, used by "Copy all". */
export function capturesToText(items: CaptureItem[]): string {
  return items
    .map((item) => `[${captureKindLabel(item.kind)}] ${item.text}${item.url ? ` (${item.url})` : ""}`)
    .join("\n");
}

/* ----------------------------- Timeline ------------------------------- */

export function mapEventType(type?: string): MilestoneType {
  const value = (type ?? "").toLowerCase();
  if (value === "exam") return "exam";
  if (value === "deadline") return "deadline";
  if (value === "class") return "class";
  if (value === "personal") return "social";
  return "other";
}

export function mergeTimeline(milestones: Milestone[], events: CalendarEventLite[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const milestone of milestones) {
    items.push({
      id: `mile:${milestone.id}`,
      title: milestone.title,
      date: milestone.date,
      time: "",
      type: milestone.type,
      source: "milestone",
      course: milestone.course,
      notes: milestone.notes,
    });
  }
  for (const event of events) {
    const start = new Date(event.startAt);
    if (Number.isNaN(start.getTime())) continue;
    items.push({
      id: `evt:${event.id}`,
      title: event.title || "Calendar item",
      date: dateKeyLocal(start),
      time: event.allDay ? "" : event.startAt,
      type: mapEventType(event.type),
      source: "calendar",
      course: "",
      notes: event.description ?? "",
    });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title));
}

export function monthLabelFromKey(key: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match) return key;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return key;
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${names[month - 1]} ${match[1]}`;
}

export function groupTimelineByMonth(items: TimelineItem[]): { key: string; label: string; items: TimelineItem[] }[] {
  const groups = new Map<string, TimelineItem[]>();
  for (const item of items) {
    const key = item.date.slice(0, 7);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, list]) => ({ key, label: monthLabelFromKey(key), items: list }));
}

/* ------------------------------- Recap -------------------------------- */

export function weekXpFromChart(chart: { day: string; xp: number }[] | null | undefined): number {
  if (!Array.isArray(chart)) return 0;
  return chart.reduce((sum, item) => sum + Math.max(0, Math.round(Number(item?.xp) || 0)), 0);
}

export interface RecapInput {
  xpThisWeek: number;
  streak: number;
  dueCards: number;
  minutesToday: number;
  levelLabel: string;
  deadlines: { title: string; startAt: string }[];
  weakTopics: string[];
  reflection: string;
}

function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function buildRecapText(input: RecapInput, now: Date = new Date()): string {
  const weekLabel = `Week of ${shortDate(`${weekStartKey(now)}T12:00:00`)}`;
  const lines: string[] = [`Blue Book recap · ${weekLabel}`];
  const finished = [`${input.xpThisWeek} XP this week`, `${input.streak}-day streak`];
  if (input.levelLabel) finished.push(input.levelLabel);
  lines.push(`Finished: ${finished.join(", ")}.`);
  lines.push(input.dueCards > 0 ? `${input.dueCards} card${input.dueCards === 1 ? "" : "s"} ready to review.` : "No cards due right now.");
  if (input.deadlines.length > 0) {
    lines.push("Coming up:");
    for (const item of input.deadlines.slice(0, 5)) lines.push(`- ${item.title} (${shortDate(item.startAt) || "date not set"})`);
  } else {
    lines.push("Coming up: nothing due on your calendar.");
  }
  if (input.weakTopics.length > 0) lines.push(`Worth another look: ${input.weakTopics.slice(0, 3).join(", ")}.`);
  if (input.reflection.trim()) lines.push(`Note to self: ${input.reflection.trim()}`);
  return lines.join("\n");
}

/* ------------------------------ Digest -------------------------------- */

export function timeLabel(hhmm: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return hhmm;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return hhmm;
  const suffix = hour < 12 ? "AM" : "PM";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${String(minute).padStart(2, "0")} ${suffix}`;
}

export interface DigestInput {
  classes: { name: string; startTime?: string | null; location?: string | null }[];
  deadlines: { title: string; startAt: string }[];
  dueCards: number;
  weakTopics: string[];
  openTasks: string[];
  habitsLeft: string[];
  settings: DigestSettings;
}

export interface DigestSection {
  title: string;
  lines: string[];
}

export function buildDigestSections(input: DigestInput): DigestSection[] {
  const { settings } = input;
  const sections: DigestSection[] = [];

  if (settings.events) {
    const classes = input.classes.slice(0, 6).map((cls) => {
      const when = cls.startTime ? timeLabel(cls.startTime) : "";
      const where = cls.location ? ` · ${cls.location}` : "";
      return [when, cls.name].filter(Boolean).join(" · ") + where;
    });
    sections.push({ title: "Today's classes", lines: classes.length > 0 ? classes : ["No classes on your timetable today."] });
  }

  if (settings.deadlines) {
    const lines = input.deadlines.slice(0, 3).map((item) => `${item.title} — ${shortDate(item.startAt) || "date not set"}`);
    sections.push({ title: "Deadlines", lines: lines.length > 0 ? lines : ["Nothing due soon."] });
  }

  if (settings.dueCards) {
    const lines = [input.dueCards > 0 ? `${input.dueCards} card${input.dueCards === 1 ? "" : "s"} ready to review.` : "No cards due right now."];
    if (input.weakTopics.length > 0) lines.push(`Worth another look: ${input.weakTopics.slice(0, 3).join(", ")}.`);
    sections.push({ title: "Cards", lines });
  }

  if (settings.habits) {
    const lines: string[] = [];
    if (input.habitsLeft.length > 0) lines.push(`Habits left today: ${input.habitsLeft.slice(0, 4).join(", ")}.`);
    else lines.push("No habits left today.");
    if (input.openTasks.length > 0) lines.push(`Open to-dos: ${input.openTasks.slice(0, 4).join(", ")}.`);
    else lines.push("No open to-dos.");
    sections.push({ title: "Habits & to-dos", lines });
  }

  return sections;
}

export function buildDigestText(dateLabel: string, sections: DigestSection[]): string {
  const lines: string[] = [`Blue Book digest · ${dateLabel}`];
  for (const section of sections) {
    lines.push("", section.title);
    for (const line of section.lines) lines.push(`- ${line}`);
  }
  return lines.join("\n");
}

/* --------------------------- Syllabus dates --------------------------- */

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH_PATTERN = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const MONTH_DAY_RE = new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, "gi");
const NUMERIC_DATE_RE = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
const ISO_DATE_RE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

interface DateParts {
  index: number;
  length: number;
  month: number;
  day: number;
  year: number | null;
}

function validDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function expandYear(raw: string | undefined): number | null {
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  if (raw.length <= 2) return num >= 70 ? 1900 + num : 2000 + num;
  return num;
}

function firstDateInLine(line: string): DateParts | null {
  const candidates: DateParts[] = [];
  for (const match of line.matchAll(ISO_DATE_RE)) {
    candidates.push({ index: match.index ?? 0, length: match[0].length, year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) });
  }
  MONTH_DAY_RE.lastIndex = 0;
  for (const match of line.matchAll(MONTH_DAY_RE)) {
    const key = match[1].toLowerCase().replace(/\.$/, "");
    const month = MONTHS[key];
    if (!month) continue;
    candidates.push({ index: match.index ?? 0, length: match[0].length, month, day: Number(match[2]), year: expandYear(match[3]) });
  }
  for (const match of line.matchAll(NUMERIC_DATE_RE)) {
    candidates.push({ index: match.index ?? 0, length: match[0].length, month: Number(match[1]), day: Number(match[2]), year: expandYear(match[3]) });
  }
  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => a.index - b.index)[0];
}

function dateKeyForParts(parts: DateParts, today: Date): string | null {
  if (parts.year !== null) return validDate(parts.year, parts.month, parts.day);
  const todayStart = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const thisYear = validDate(today.getFullYear(), parts.month, parts.day);
  if (thisYear) {
    const candidate = Date.UTC(today.getFullYear(), parts.month - 1, parts.day);
    // With no year, a date before today belongs to the next year (for example a
    // May date pasted in December), so every parsed item is upcoming.
    if (candidate >= todayStart) return thisYear;
    return validDate(today.getFullYear() + 1, parts.month, parts.day);
  }
  // Feb 29 in a non-leap year: try the next leap year.
  for (let year = today.getFullYear(); year <= today.getFullYear() + 8; year += 1) {
    const key = validDate(year, parts.month, parts.day);
    if (key) return key;
  }
  return null;
}

function classifySyllabusLine(line: string): SyllabusItemType {
  if (/\b(final|term)\s+(paper|project|essay|portfolio)\b/i.test(line)) return "assignment";
  if (/\b(exam|exams|midterm|quiz|quizzes|test|final)\b/i.test(line)) return "exam";
  if (/\b(read(?:ing|ings)?|chapter|ch\.|pages?)\b/i.test(line)) return "reading";
  if (/\b(homework|hw|assignment|paper|essay|project|lab|report|problem set|pset|worksheet|due)\b/i.test(line)) return "assignment";
  return "other";
}

function cleanSyllabusTitle(line: string, parts: DateParts): string {
  let title = `${line.slice(0, parts.index)} ${line.slice(parts.index + parts.length)}`;
  title = title.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, "");
  title = title.replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i += 1) {
    const before = title;
    title = title.replace(/^[\s\-–—:;,.]+/, "").replace(/[\s\-–—:;,]+$/, "");
    title = title.replace(/\b(due|by|on|@)\s*$/i, "").replace(/\(\s*\)/g, "").trim();
    title = title.replace(/:\s*,/g, ":").replace(/\s+([,;])/g, "$1").replace(/,\s*,/g, ",").trim();
    if (title === before) break;
  }
  if (title.length < 2) return "Course item";
  return title.slice(0, 120);
}

/**
 * Pull dated items out of pasted syllabus text.
 * It only reads dates that are actually written in the text, and it never invents one.
 */
export function parseSyllabusItems(text: string, today: Date = new Date()): SyllabusItem[] {
  const lines = text.split(/\r?\n/);
  const seen = new Set<string>();
  const items: SyllabusItem[] = [];
  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line || line.length > 400) continue;
    const parts = firstDateInLine(line);
    if (!parts) continue;
    const date = dateKeyForParts(parts, today);
    if (!date) continue;
    const title = cleanSyllabusTitle(line, parts);
    const type = classifySyllabusLine(line);
    const key = `${date}|${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ id: `syl_${items.length}_${date.replace(/-/g, "")}`, title, type, date });
    if (items.length >= MAX_SYLLABUS_ITEMS) break;
  }
  return items.sort((a, b) => a.date.localeCompare(b.date));
}

/** Request body for POST /api/calendar/events. */
export function syllabusEventPayload(item: SyllabusItem): { title: string; startAt: string; allDay: boolean; type: "exam" | "deadline"; description: string } {
  const noon = new Date(`${item.date}T12:00:00`);
  return {
    title: item.title,
    startAt: Number.isNaN(noon.getTime()) ? `${item.date}T12:00:00.000Z` : noon.toISOString(),
    allDay: true,
    type: item.type === "exam" ? "exam" : "deadline",
    description: "Added from a syllabus in Toolbox.",
  };
}

/* ------------------------------ Backup -------------------------------- */

export function backupIntervalDays(interval: BackupInterval): number {
  if (interval === "weekly") return 7;
  if (interval === "monthly") return 30;
  return 0;
}

export function backupStatus(backup: BackupSettings, now: Date = new Date()): { due: boolean; daysLeft: number | null; daysSince: number | null } {
  const days = backupIntervalDays(backup.interval);
  if (days === 0) return { due: false, daysLeft: null, daysSince: null };
  if (!backup.lastBackupAt) return { due: true, daysLeft: 0, daysSince: null };
  const last = new Date(backup.lastBackupAt);
  if (Number.isNaN(last.getTime())) return { due: true, daysLeft: 0, daysSince: null };
  const diff = now.getTime() - last.getTime();
  const intervalMs = days * 86_400_000;
  const daysSince = Math.max(0, Math.floor(diff / 86_400_000));
  const daysLeft = diff >= intervalMs ? 0 : Math.ceil((intervalMs - diff) / 86_400_000);
  return { due: diff >= intervalMs, daysLeft, daysSince };
}

/** "Today", "Tomorrow", or a date label for an upcoming deadline chip. */
export function shortDayLabel(startAt: string, now: Date = new Date()): string {
  const date = new Date(startAt);
  if (Number.isNaN(date.getTime())) return "date not set";
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diff = Math.round((target - start) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff > 1 && diff < 7) return `in ${diff} days`;
  return shortDate(startAt);
}

/** Week key + 6 days later, e.g. "Dec 22 – Dec 28". */
export function weekRangeLabel(now: Date = new Date()): string {
  const start = weekStartKey(now);
  const end = addDaysToKey(start, 6);
  const startLabel = shortDate(`${start}T12:00:00`);
  const endLabel = shortDate(`${end}T12:00:00`);
  return startLabel && endLabel ? `${startLabel} – ${endLabel}` : "This week";
}

// Keep the date-key helper imported for callers that build milestone forms.
export { dateKeyLocal };
