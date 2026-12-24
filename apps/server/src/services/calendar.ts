import { decryptJson } from "../crypto";
import { createId, getDb, nowIso, parseJson } from "../db";
import { HttpError } from "../auth";

export interface CalendarEventRecord {
  id: string;
  title: string;
  description: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  type: string;
  priority: number;
  weight: number;
  effortMinutes: number;
  courseId: string | null;
  source: string;
  sourceId: string | null;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEventInput {
  title: string;
  description?: string;
  startAt: string;
  endAt?: string;
  allDay?: boolean;
  type?: string;
  priority?: number;
  weight?: number;
  effortMinutes?: number;
  courseId?: string | null;
  source?: string;
  sourceId?: string | null;
  completed?: boolean;
}

function rowToEvent(row: Record<string, unknown>): CalendarEventRecord {
  return {
    id: String(row.id), title: String(row.title), description: String(row.description ?? ""),
    startAt: String(row.start_at), endAt: String(row.end_at), allDay: Boolean(row.all_day), type: String(row.type ?? "deadline"),
    priority: Number(row.priority ?? 2), weight: Number(row.weight ?? 0), effortMinutes: Number(row.effort_minutes ?? 60),
    courseId: row.course_id ? String(row.course_id) : null, source: String(row.source ?? "manual"), sourceId: row.source_id ? String(row.source_id) : null,
    completed: Boolean(row.completed), createdAt: String(row.created_at), updatedAt: String(row.updated_at),
  };
}

export function getEvent(userId: string, eventId: string): CalendarEventRecord {
  const row = getDb().prepare("SELECT * FROM calendar_events WHERE id = ? AND user_id = ?").get(eventId, userId) as Record<string, unknown> | undefined;
  if (!row) throw new HttpError(404, "Calendar item not found.");
  return rowToEvent(row);
}

export function createEvent(userId: string, input: CalendarEventInput): CalendarEventRecord {
  const id = createId("evt");
  const now = nowIso();
  const start = new Date(input.startAt);
  if (Number.isNaN(start.getTime())) throw new HttpError(400, "Enter a valid start date and time.");
  const defaultEnd = input.allDay
    ? new Date(start.getTime() + 86_400_000 - 1)
    : new Date(start.getTime() + Math.max(15, input.effortMinutes ?? 60) * 60_000);
  const end = input.endAt ? new Date(input.endAt) : defaultEnd;
  if (Number.isNaN(end.getTime()) || end.getTime() < start.getTime()) throw new HttpError(400, "The end time must be after the start time.");
  getDb().prepare(
    `INSERT INTO calendar_events (id, user_id, title, description, start_at, end_at, all_day, type, priority, weight, effort_minutes, course_id, source, source_id, completed, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, userId, input.title.trim() || "Untitled", input.description?.trim() ?? "", start.toISOString(), end.toISOString(), input.allDay ? 1 : 0,
    input.type ?? "deadline", input.priority ?? 2, input.weight ?? 0, input.effortMinutes ?? 60, input.courseId ?? null, input.source ?? "manual", input.sourceId ?? null,
    input.completed ? 1 : 0, now, now,
  );
  return getEvent(userId, id);
}

export function updateEvent(userId: string, eventId: string, patch: Partial<CalendarEventInput>): CalendarEventRecord {
  const current = getEvent(userId, eventId);
  const startAt = patch.startAt ? new Date(patch.startAt) : new Date(current.startAt);
  if (Number.isNaN(startAt.getTime())) throw new HttpError(400, "Enter a valid start date and time.");
  const endAt = patch.endAt ? new Date(patch.endAt) : new Date(patch.allDay || current.allDay ? startAt.getTime() + 86_400_000 - 1 : startAt.getTime() + (patch.effortMinutes ?? current.effortMinutes) * 60_000);
  if (Number.isNaN(endAt.getTime()) || endAt.getTime() < startAt.getTime()) throw new HttpError(400, "The end time must be after the start time.");
  getDb().prepare(
    `UPDATE calendar_events SET title = ?, description = ?, start_at = ?, end_at = ?, all_day = ?, type = ?, priority = ?, weight = ?, effort_minutes = ?, course_id = ?, completed = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
  ).run(
    patch.title !== undefined ? patch.title.trim() || "Untitled" : current.title,
    patch.description ?? current.description, startAt.toISOString(), endAt.toISOString(),
    (patch.allDay ?? current.allDay) ? 1 : 0, patch.type ?? current.type, patch.priority ?? current.priority, patch.weight ?? current.weight,
    patch.effortMinutes ?? current.effortMinutes, patch.courseId !== undefined ? patch.courseId : current.courseId,
    (patch.completed ?? current.completed) ? 1 : 0, nowIso(), eventId, userId,
  );
  return getEvent(userId, eventId);
}

export function deleteEvent(userId: string, eventId: string): void {
  const result = getDb().prepare("DELETE FROM calendar_events WHERE id = ? AND user_id = ?").run(eventId, userId);
  if (result.changes === 0) throw new HttpError(404, "Calendar item not found.");
}

export function listEvents(userId: string, range?: { start?: string; end?: string }): CalendarEventRecord[] {
  const rows = range?.start && range?.end
    ? getDb().prepare("SELECT * FROM calendar_events WHERE user_id = ? AND start_at < ? AND end_at > ? ORDER BY start_at").all(userId, range.end, range.start)
    : getDb().prepare("SELECT * FROM calendar_events WHERE user_id = ? ORDER BY start_at").all(userId);
  return (rows as Record<string, unknown>[]).map(rowToEvent);
}

const pad = (n: number) => String(n).padStart(2, "0");
function icalDate(date: Date): string {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
}
function icalDateTime(date: Date): string {
  return `${icalDate(date)}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}
function escapeIcal(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}
/** Fold content lines at 75 octets per RFC 5545. */
function foldLine(line: string): string {
  if (Buffer.byteLength(line, "utf8") <= 75) return line;
  const chunks: string[] = [];
  let current = "";
  for (const char of line) {
    if (Buffer.byteLength(current + char, "utf8") > 74) {
      chunks.push(current);
      current = char;
    } else {
      current += char;
    }
  }
  if (current) chunks.push(current);
  return chunks.map((chunk, index) => (index === 0 ? chunk : ` ${chunk}`)).join("\r\n");
}

/** Build a standards-compliant read-only iCalendar feed. */
export function buildICal(events: CalendarEventRecord[], calendarName = "Blue Book"): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Blue Book//Study Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcal(calendarName)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  const stamp = icalDateTime(new Date());
  for (const event of events) {
    const start = new Date(event.startAt);
    const end = new Date(event.endAt);
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${event.id}@bluebook`);
    lines.push(`DTSTAMP:${stamp}`);
    if (event.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${icalDate(start)}`);
      lines.push(`DTEND;VALUE=DATE:${icalDate(new Date(start.getTime() + 2 * 86_400_000))}`);
    } else {
      lines.push(`DTSTART:${icalDateTime(start)}`);
      lines.push(`DTEND:${icalDateTime(end)}`);
    }
    lines.push(`SUMMARY:${escapeIcal(event.title)}`);
    if (event.description) lines.push(`DESCRIPTION:${escapeIcal(event.description)}`);
    lines.push(`CATEGORIES:${escapeIcal(event.type)}`);
    if (event.completed) lines.push("STATUS:COMPLETED");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map((line) => foldLine(line.replace(/\r?\n/g, "\\n"))).join("\r\n") + "\r\n";
}

/** Turn a big project into backward-planned steps with check-in dates. */
export function breakdownEvent(userId: string, eventId: string): CalendarEventRecord[] {
  const event = getEvent(userId, eventId);
  if (event.source === "breakdown") throw new HttpError(400, "This item is already a step. Open the main project to break it down.");
  const existing = getDb().prepare("SELECT id FROM calendar_events WHERE user_id = ? AND source = 'breakdown' AND source_id = ?").all(userId, event.id);
  if (existing.length > 0) {
    return (getDb().prepare("SELECT * FROM calendar_events WHERE user_id = ? AND source = 'breakdown' AND source_id = ? ORDER BY start_at").all(userId, event.id) as Record<string, unknown>[]).map(rowToEvent);
  }
  const due = new Date(event.startAt);
  const now = new Date();
  const span = Math.max(2, Math.ceil((due.getTime() - now.getTime()) / 86_400_000));
  const steps = [
    { title: `Start: ${event.title}`, fraction: 0.05, minutes: 20, description: "Read the prompt, list what is being asked, and write one question for your instructor." },
    { title: `Research & gather: ${event.title}`, fraction: 0.35, minutes: Math.round(event.effortMinutes * 0.3), description: "Find your sources, examples, or data. Save notes in one place." },
    { title: `First draft: ${event.title}`, fraction: 0.62, minutes: Math.round(event.effortMinutes * 0.4), description: "Get a complete rough version done. It does not need to be good yet." },
    { title: `Revise & check: ${event.title}`, fraction: 0.84, minutes: Math.round(event.effortMinutes * 0.2), description: "Check against the rubric, fix the biggest issue, and proofread aloud." },
    { title: `Submit: ${event.title}`, fraction: 0.97, minutes: 15, description: "Upload the final file, confirm it went through, and keep a copy." },
  ];
  const created: CalendarEventRecord[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    let start = new Date(now.getTime() + Math.max(0, span * step.fraction - (i === 0 ? 0 : 0.4)) * 86_400_000);
    // Put project steps at 7pm local-ish (UTC hours kept simple and consistent).
    start.setUTCHours(19, 0, 0, 0);
    if (start.getTime() > due.getTime() - 86_400_000) start = new Date(Math.max(now.getTime() + 3_600_000, due.getTime() - (steps.length - i) * 86_400_000));
    if (start.getTime() >= due.getTime()) start = new Date(Math.max(now.getTime() + 1_800_000, due.getTime() - (steps.length - i) * 3_600_000));
    created.push(
      createEvent(userId, {
        title: step.title, description: `${step.description}\n\nPart of: ${event.title}`, startAt: start.toISOString(),
        endAt: new Date(start.getTime() + step.minutes * 60_000).toISOString(), type: "study", priority: i === 0 ? 1 : 2, effortMinutes: step.minutes,
        courseId: event.courseId, source: "breakdown", sourceId: event.id,
      }),
    );
  }
  return created;
}

export function parseMeetingDays(json: unknown): number[] {
  return parseJson<number[]>(json, []).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
}

export function decryptMaybe(value: unknown): string {
  return decryptJson(value, "");
}
