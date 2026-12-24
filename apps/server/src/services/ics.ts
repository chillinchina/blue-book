import crypto from "node:crypto";
import { HttpError } from "../auth";
import { getDb } from "../db";
import { createEvent, updateEvent, type CalendarEventRecord } from "./calendar";
import { assertPublicNetworkHost } from "./netGuard";

export interface ParsedIcsEvent {
  uid: string;
  summary: string;
  description: string;
  location: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
}

export interface IcsParseResult {
  events: ParsedIcsEvent[];
  skipped: number;
}

function unfold(text: string): string[] {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const unfolded = normalized.replace(/\n[ \t]/g, "");
  return unfolded.split("\n");
}

function unescapeText(value: string): string {
  return value
    .replace(/\\n/gi, "\n")
    .replace(/\\N/g, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function stripHtml(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseIcsDate(raw: string): { date: Date; dateOnly: boolean } | null {
  const value = raw.trim();
  const match = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (match[4] === undefined) {
    const date = new Date(year, month - 1, day, 0, 0, 0, 0);
    return Number.isNaN(date.getTime()) ? null : { date, dateOnly: true };
  }
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "0");
  const date = match[7]
    ? new Date(Date.UTC(year, month - 1, day, hour, minute, second))
    : new Date(year, month - 1, day, hour, minute, second);
  return Number.isNaN(date.getTime()) ? null : { date, dateOnly: false };
}

function property(line: string): { name: string; params: string; value: string } | null {
  const colon = line.indexOf(":");
  if (colon <= 0) return null;
  const left = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const semi = left.indexOf(";");
  const name = (semi >= 0 ? left.slice(0, semi) : left).trim().toUpperCase();
  const params = semi >= 0 ? left.slice(semi + 1).toUpperCase() : "";
  return { name, params, value };
}

/** Parse VEVENT blocks from an .ics feed. Supports folded lines, UTC and local times, and all-day dates. */
export function parseIcs(text: string, maxEvents = 500): IcsParseResult {
  const lines = unfold(text);
  const rawEvents: Record<string, string>[] = [];
  let current: Record<string, string> | null = null;
  for (const line of lines) {
    const prop = property(line);
    if (!prop) continue;
    if (prop.name === "BEGIN" && prop.value.trim().toUpperCase() === "VEVENT") {
      current = {};
      continue;
    }
    if (prop.name === "END" && prop.value.trim().toUpperCase() === "VEVENT") {
      if (current) rawEvents.push(current);
      current = null;
      continue;
    }
    if (current && !(prop.name in current)) current[prop.name] = prop.value;
  }

  const events: ParsedIcsEvent[] = [];
  let skipped = 0;
  for (const raw of rawEvents) {
    if (events.length >= maxEvents) {
      skipped += 1;
      continue;
    }
    const summary = unescapeText(raw.SUMMARY ?? "").trim();
    const startRaw = raw.DTSTART ?? raw.DUE ?? "";
    const start = parseIcsDate(startRaw);
    if (!summary || !start) {
      skipped += 1;
      continue;
    }
    const endRaw = raw.DTEND ?? raw.DUE ?? "";
    const end = endRaw ? parseIcsDate(endRaw) : null;
    let startDate = new Date(start.date);
    let allDay = start.dateOnly;
    let endDate: Date;
    if (start.dateOnly) {
      // All-day deadlines are due at the end of that day.
      startDate = new Date(start.date.getFullYear(), start.date.getMonth(), start.date.getDate(), 0, 0, 0, 0);
      endDate = end && end.date.getTime() > start.date.getTime()
        ? new Date(end.date.getTime() - 1)
        : new Date(startDate.getTime() + 86_400_000 - 1);
    } else {
      endDate = end ? new Date(end.date) : new Date(startDate.getTime() + 60 * 60_000);
      if (endDate.getTime() < startDate.getTime()) endDate = new Date(startDate.getTime() + 60 * 60_000);
      if (end && end.dateOnly) endDate = new Date(startDate.getTime() + 60 * 60_000);
    }
    const description = stripHtml(unescapeText(raw.DESCRIPTION ?? ""));
    const location = unescapeText(raw.LOCATION ?? "").trim();
    const uid = (raw.UID ?? "").trim() || `ics-${crypto.createHash("sha1").update(`${summary}|${startDate.toISOString()}`).digest("hex").slice(0, 16)}`;
    events.push({
      uid: uid.slice(0, 200),
      summary: summary.slice(0, 160),
      description: [description, location ? `Location: ${location}` : ""].filter(Boolean).join("\n").slice(0, 4000),
      location: location.slice(0, 200),
      startAt: startDate.toISOString(),
      endAt: endDate.toISOString(),
      allDay,
    });
  }
  return { events, skipped };
}

function guessEventType(summary: string): "exam" | "deadline" {
  return /\b(final|midterm|exam|quiz|test)\b/i.test(summary) ? "exam" : "deadline";
}

function nextStudyStart(due: Date, now: Date): Date {
  const twoDaysBefore = new Date(due.getTime() - 2 * 86_400_000);
  twoDaysBefore.setHours(17, 0, 0, 0);
  if (twoDaysBefore.getTime() > now.getTime() + 30 * 60_000) return twoDaysBefore;
  const oneDayBefore = new Date(due.getTime() - 86_400_000);
  oneDayBefore.setHours(17, 0, 0, 0);
  if (oneDayBefore.getTime() > now.getTime() + 30 * 60_000) return oneDayBefore;
  const hourAhead = new Date(now.getTime() + 60 * 60_000);
  hourAhead.setMinutes(hourAhead.getMinutes() < 30 ? 30 : 0, 0, 0);
  if (hourAhead.getMinutes() === 0) hourAhead.setHours(hourAhead.getHours() + 1);
  return hourAhead;
}

export interface IcsImportResult {
  imported: number;
  updated: number;
  skipped: number;
  studyBlocks: number;
  sourceEvents: number;
  events: CalendarEventRecord[];
}

/** Import calendar events, updating a previous import when the UID matches. Optionally adds study blocks. */
export function importIcsEvents(
  userId: string,
  text: string,
  options: { addStudyBlocks?: boolean; now?: Date } = {},
): IcsImportResult {
  const parsed = parseIcs(text);
  if (parsed.events.length === 0) {
    throw new HttpError(422, "No events with a title and date were found in that calendar file.");
  }
  const db = getDb();
  const now = options.now ?? new Date();
  let imported = 0;
  let updated = 0;
  let studyBlocks = 0;
  const savedEvents: CalendarEventRecord[] = [];

  for (const item of parsed.events) {
    const type = guessEventType(item.summary);
    const effortMinutes = type === "exam" ? 120 : 60;
    const existing = db
      .prepare("SELECT id FROM calendar_events WHERE user_id = ? AND source = 'ics' AND source_id = ? LIMIT 1")
      .get(userId, item.uid) as { id: string } | undefined;
    if (existing) {
      const event = updateEvent(userId, existing.id, {
        title: item.summary,
        description: item.description,
        startAt: item.startAt,
        endAt: item.endAt,
        allDay: item.allDay,
        type,
        effortMinutes,
      });
      updated += 1;
      savedEvents.push(event);
    } else {
      const event = createEvent(userId, {
        title: item.summary,
        description: item.description,
        startAt: item.startAt,
        endAt: item.endAt,
        allDay: item.allDay,
        type,
        priority: type === "exam" ? 1 : 2,
        effortMinutes,
        source: "ics",
        sourceId: item.uid,
      });
      imported += 1;
      savedEvents.push(event);
    }
  }

  if (options.addStudyBlocks) {
    for (const event of savedEvents) {
      if (event.type !== "deadline" && event.type !== "exam") continue;
      if (event.completed) continue;
      let due = new Date(event.startAt);
      if (event.allDay) {
        const day = new Date(event.startAt);
        due = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 0, 0);
      }
      if (due.getTime() <= now.getTime() + 30 * 60_000) continue;
      const existingBlock = db
        .prepare("SELECT id FROM calendar_events WHERE user_id = ? AND source = 'ics-study' AND source_id = ? LIMIT 1")
        .get(userId, event.id) as { id: string } | undefined;
      if (existingBlock) {
        // Keep the block aligned with a changed deadline.
        const start = nextStudyStart(due, now);
        const minutes = event.type === "exam" ? 90 : 45;
        updateEvent(userId, existingBlock.id, {
          startAt: start.toISOString(),
          endAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
          title: `Study: ${event.title}`,
          effortMinutes: minutes,
        });
        continue;
      }
      const start = nextStudyStart(due, now);
      const minutes = event.type === "exam" ? 90 : 45;
      createEvent(userId, {
        title: `Study: ${event.title}`,
        description: `Study block for "${event.title}", imported from your school calendar. Break it into smaller steps if you need more time.`,
        startAt: start.toISOString(),
        endAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
        type: "study",
        priority: 2,
        effortMinutes: minutes,
        source: "ics-study",
        sourceId: event.id,
      });
      studyBlocks += 1;
    }
  }

  return {
    imported,
    updated,
    skipped: parsed.skipped,
    studyBlocks,
    sourceEvents: parsed.events.length,
    events: savedEvents.slice(0, 60),
  };
}

async function assertPublicFeedUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "Enter a valid calendar feed URL.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new HttpError(400, "The calendar feed URL must start with https:// or http://.");
  if (url.username || url.password) throw new HttpError(400, "Use a public calendar feed URL without a user name or password.");
  try {
    await assertPublicNetworkHost(url.hostname);
  } catch (err) {
    const message = (err as Error).message;
    if (/resolve/i.test(message)) throw new HttpError(502, `Could not reach that calendar feed: ${message}`);
    throw new HttpError(400, "Use a public calendar feed URL. Local and private network addresses are not allowed.");
  }
  return url;
}

/** Fetch an .ics feed with a size cap, DNS checks on every hop, and manual redirects to avoid internal network access. */
export async function fetchIcsFeed(raw: string): Promise<string> {
  let url = await assertPublicFeedUrl(raw);
  for (let redirects = 0; redirects <= 3; redirects += 1) {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Accept: "text/calendar, text/plain;q=0.8, */*;q=0.5", "User-Agent": "Blue Book Calendar Import" },
        redirect: "manual",
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      throw new HttpError(502, `Could not reach that calendar feed: ${(err as Error).message}`);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirects === 3) throw new HttpError(502, "That calendar feed redirected too many times.");
      url = await assertPublicFeedUrl(new URL(location, url).toString());
      continue;
    }
    if (!response.ok) throw new HttpError(502, `The calendar feed returned ${response.status}. Check that the link is public and still active.`);
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > 3 * 1024 * 1024) throw new HttpError(413, "That calendar feed is larger than 3 MB. Export a smaller date range.");
    const text = await response.text();
    if (text.length > 3 * 1024 * 1024) throw new HttpError(413, "That calendar feed is larger than 3 MB. Export a smaller date range.");
    return text;
  }
  throw new HttpError(502, "Could not load that calendar feed.");
}
