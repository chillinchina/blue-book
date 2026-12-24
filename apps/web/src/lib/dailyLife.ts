/* Pure helpers for the Daily life hub. No DOM and no network here, so they are easy to test. */

import { dateKeyToDay, daysBetweenKeys, weekStartKey } from "./collegeTools";

/* ------------------------------ Time helpers --------------------------- */

/** Parse "HH:MM" (24-hour) to minutes after midnight. Returns null for bad input. */
export function parseClockMinutes(time: string | null | undefined): number | null {
  if (!time) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Minutes after midnight to a friendly clock label such as "7:40 AM". Wraps across midnight. */
export function formatMinutesAsTime(totalMinutes: number): string {
  const rounded = Math.round(Number.isFinite(totalMinutes) ? totalMinutes : 0);
  const wrapped = ((rounded % 1440) + 1440) % 1440;
  const hours24 = Math.floor(wrapped / 60);
  const minutes = wrapped % 60;
  const suffix = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function clampMinutes(value: number, min = 0, max = 300): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Clock time you need to leave for a class that starts at `startTime`. */
export function leaveByClock(startTime: string | null | undefined, prepMinutes: number, walkMinutes: number): string | null {
  const start = parseClockMinutes(startTime);
  if (start === null) return null;
  return formatMinutesAsTime(start - clampMinutes(prepMinutes) - clampMinutes(walkMinutes));
}

export interface LeaveByStatus {
  leaveAt: Date;
  /** Whole minutes until you should leave. Zero or less means leave now. */
  minutesUntilLeave: number;
  mustLeaveNow: boolean;
}

/** When to leave and how many minutes are left, from the class start time and your prep + walk minutes. */
export function leaveByStatus(startsAt: Date, prepMinutes: number, walkMinutes: number, now: Date): LeaveByStatus {
  const leadMs = (clampMinutes(prepMinutes) + clampMinutes(walkMinutes)) * 60_000;
  const leaveAt = new Date(startsAt.getTime() - leadMs);
  const minutesUntilLeave = Math.ceil((leaveAt.getTime() - now.getTime()) / 60_000);
  return { leaveAt, minutesUntilLeave, mustLeaveNow: minutesUntilLeave <= 0 && now.getTime() < startsAt.getTime() };
}

export interface ScheduleCourse {
  id: string;
  name: string;
  code?: string;
  location?: string;
  meetingDays: number[];
  startTime: string | null;
  endTime?: string | null;
}

export interface ClassOccurrence<C extends ScheduleCourse = ScheduleCourse> {
  course: C;
  startsAt: Date;
  endsAt: Date | null;
  dayOffset: number;
}

/**
 * All classes that have not started yet in the next `days` days, soonest first.
 * `meetingDays` uses 0 = Monday through 6 = Sunday, the same as the timetable API.
 */
export function upcomingClassOccurrences<C extends ScheduleCourse>(courses: C[], now: Date, days = 7): ClassOccurrence<C>[] {
  const result: ClassOccurrence<C>[] = [];
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const horizon = Math.max(1, Math.min(14, Math.floor(days)));
  for (let offset = 0; offset < horizon; offset += 1) {
    const day = new Date(startOfToday.getFullYear(), startOfToday.getMonth(), startOfToday.getDate() + offset);
    const mondayIndex = (day.getDay() + 6) % 7;
    for (const course of courses) {
      if (!Array.isArray(course.meetingDays) || !course.meetingDays.includes(mondayIndex)) continue;
      const start = parseClockMinutes(course.startTime);
      if (start === null) continue;
      const startsAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(start / 60), start % 60, 0, 0);
      if (startsAt.getTime() <= now.getTime()) continue;
      const end = parseClockMinutes(course.endTime);
      let endsAt: Date | null = null;
      if (end !== null && end > start) {
        endsAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(end / 60), end % 60, 0, 0);
      }
      result.push({ course, startsAt, endsAt, dayOffset: offset });
    }
  }
  result.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.course.name.localeCompare(b.course.name));
  return result;
}

/* --------------------------- Daily / monthly reset --------------------- */

export interface DayCheckState {
  dayKey: string;
  checks: Record<string, boolean>;
}

/** Checks are only valid on the day they were saved. A new day starts with an empty list. */
export function checksForDay(state: DayCheckState, todayKey: string): Record<string, boolean> {
  return state.dayKey === todayKey ? state.checks : {};
}

/** Toggle one check for today. A new day clears yesterday's checks first. */
export function toggleCheckForDay<T extends DayCheckState>(state: T, id: string, todayKey: string): T {
  const current = state.dayKey === todayKey ? state.checks : {};
  return { ...state, dayKey: todayKey, checks: { ...current, [id]: !current[id] } };
}

export interface MonthCheckState {
  month: string;
  checks: Record<string, boolean>;
}

/** Checks are only valid in the month they were saved. A new month starts fresh. */
export function checksForMonth(state: MonthCheckState, currentMonth: string): Record<string, boolean> {
  return state.month === currentMonth ? state.checks : {};
}

export function toggleCheckForMonth<T extends MonthCheckState>(state: T, id: string, currentMonth: string): T {
  const current = state.month === currentMonth ? state.checks : {};
  return { ...state, month: currentMonth, checks: { ...current, [id]: !current[id] } };
}

/* ------------------------------ Checklist math -------------------------- */

export interface ListProgress {
  done: number;
  total: number;
  percent: number;
}

export function listProgress(ids: string[], checks: Record<string, boolean>): ListProgress {
  const total = ids.length;
  const done = ids.filter((id) => Boolean(checks[id])).length;
  return { done, total, percent: total > 0 ? Math.round((done / total) * 100) : 0 };
}

/* ------------------------------ Chore rota ------------------------------ */

/**
 * Which roommate owns a chore this week. The owner shifts by one each Monday,
 * so every roommate takes a turn on every chore. Returns -1 when there is no roommate.
 */
export function rotaOwner(choreIndex: number, roommateCount: number, weekKey: string = weekStartKey()): number {
  const count = Math.floor(Number(roommateCount) || 0);
  if (count <= 0) return -1;
  const day = dateKeyToDay(weekKey);
  const weekNumber = day === null ? 0 : Math.floor(day / 7);
  const index = Math.floor(Number(choreIndex) || 0);
  return ((weekNumber + index) % count + count) % count;
}

/** Check-off key for one chore in one week. */
export function choreCheckKey(weekKey: string, choreId: string): string {
  return `${weekKey}:${choreId}`;
}

/* ------------------------------ Leftovers ------------------------------- */

export type LeftoverTone = "danger" | "warning" | "ok" | "muted";

export interface LeftoverStatus {
  daysLeft: number | null;
  label: string;
  tone: LeftoverTone;
  expired: boolean;
}

export function leftoverStatus(eatBy: string, todayKey: string): LeftoverStatus {
  const daysLeft = daysBetweenKeys(todayKey, eatBy);
  if (daysLeft === null) return { daysLeft: null, label: "No eat-by date", tone: "muted", expired: false };
  if (daysLeft < 0) {
    const past = Math.abs(daysLeft);
    return { daysLeft, label: `Past eat-by date by ${past} day${past === 1 ? "" : "s"} — check before eating`, tone: "danger", expired: true };
  }
  if (daysLeft === 0) return { daysLeft, label: "Eat today", tone: "danger", expired: false };
  if (daysLeft === 1) return { daysLeft, label: "1 day left — eat soon", tone: "warning", expired: false };
  return { daysLeft, label: `${daysLeft} days left`, tone: daysLeft <= 3 ? "warning" : "ok", expired: false };
}

/** Uneaten leftovers with the soonest eat-by date first. Items without a date go last. */
export function sortLeftovers<T extends { id: string; eatBy: string; eaten?: boolean }>(items: T[], todayKey: string): T[] {
  return items
    .filter((item) => !item.eaten)
    .slice()
    .sort((a, b) => {
      const aDays = daysBetweenKeys(todayKey, a.eatBy);
      const bDays = daysBetweenKeys(todayKey, b.eatBy);
      if (aDays === null && bDays === null) return a.id.localeCompare(b.id);
      if (aDays === null) return 1;
      if (bDays === null) return -1;
      if (aDays !== bDays) return aDays - bDays;
      return a.id.localeCompare(b.id);
    });
}

/* ------------------------------ Dinner picker --------------------------- */

function cleanList(values: string[]): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const raw of values) {
    const clean = String(raw ?? "").trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    list.push(clean);
  }
  return list;
}

/** Pick a dinner idea, avoiding the last pick when there is another option. */
export function pickDinner(ideas: string[], lastPick?: string | null, random: () => number = Math.random): string | null {
  const list = cleanList(ideas);
  if (list.length === 0) return null;
  const pool = list.length > 1 && lastPick ? list.filter((item) => item !== lastPick) : list;
  const poolFinal = pool.length > 0 ? pool : list;
  const index = Math.min(poolFinal.length - 1, Math.max(0, Math.floor(random() * poolFinal.length)));
  return poolFinal[index] ?? null;
}

/** Pick up to `count` different pantry items as a simple meal combo. */
export function pantryCombo(pantry: string[], random: () => number = Math.random, count = 3): string | null {
  const list = cleanList(pantry);
  if (list.length === 0) return null;
  const picks: string[] = [];
  const copy = list.slice();
  const howMany = Math.min(Math.max(1, Math.floor(count)), copy.length);
  for (let i = 0; i < howMany; i += 1) {
    const index = Math.min(copy.length - 1, Math.max(0, Math.floor(random() * copy.length)));
    picks.push(copy.splice(index, 1)[0]);
  }
  return picks.join(" + ");
}

/* ------------------------------ Sick day card --------------------------- */

export interface SickDayEmailInput {
  studentName: string;
  courseName: string;
  professorName?: string;
  classTime?: string;
  /** Optional extra question or note for the professor. Keep health details out. */
  extraNote?: string;
  dateLabel?: string;
}

/** A short, polite absence email. It never adds health details you did not type. */
export function buildSickDayEmail(input: SickDayEmailInput): { subject: string; body: string } {
  const student = input.studentName.trim() || "[Your name]";
  const course = input.courseName.trim() || "[Course name]";
  const professor = input.professorName?.trim() || "Professor";
  const time = input.classTime?.trim();
  const extra = input.extraNote?.trim();
  const when = input.dateLabel?.trim() ? ` (${input.dateLabel.trim()})` : " today";
  const subject = `Absence from ${course}${when}`;
  const lines = [
    `Dear ${professor},`,
    "",
    `I am writing to let you know that I will miss ${course}${time ? ` at ${time}` : ""}${when} because I am sick.`,
    "I will check the course page for what I miss and ask a classmate for notes. I will catch up on the work as soon as I can.",
  ];
  if (extra) {
    lines.push("", extra);
  }
  lines.push("", "Please let me know if there is anything I should do to stay caught up. Thank you for your understanding.", "", "Best,", student);
  return { subject, body: lines.join("\n") };
}

/* ------------------------------ Medication refills ---------------------- */

export interface RefillStatus {
  daysLeft: number | null;
  label: string;
  dueSoon: boolean;
  overdue: boolean;
}

export function refillStatus(refillDate: string, todayKey: string, soonDays = 7): RefillStatus {
  const daysLeft = daysBetweenKeys(todayKey, refillDate);
  if (daysLeft === null) return { daysLeft: null, label: "No refill date", dueSoon: false, overdue: false };
  if (daysLeft < 0) {
    const past = Math.abs(daysLeft);
    return { daysLeft, label: `Refill overdue by ${past} day${past === 1 ? "" : "s"}`, dueSoon: true, overdue: true };
  }
  if (daysLeft === 0) return { daysLeft, label: "Refill today", dueSoon: true, overdue: false };
  return {
    daysLeft,
    label: `Refill in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
    dueSoon: daysLeft <= Math.max(1, soonDays),
    overdue: false,
  };
}

/* ------------------------------ Homesickness check-in ------------------- */

export interface CallDueStatus {
  daysSince: number | null;
  dueInDays: number | null;
  overdue: boolean;
  label: string;
}

/** Is it time to call home? Uses the last-called date and your cadence in days. */
export function callDueStatus(lastCalled: string, cadenceDays: number, todayKey: string): CallDueStatus {
  const cadence = Math.max(1, Math.round(Number(cadenceDays) || 7));
  const daysSince = daysBetweenKeys(lastCalled, todayKey);
  if (daysSince === null) {
    return { daysSince: null, dueInDays: 0, overdue: true, label: "No call logged yet — call when you can" };
  }
  const dueInDays = cadence - Math.max(0, daysSince);
  if (dueInDays < 0) {
    const past = Math.abs(dueInDays);
    return { daysSince, dueInDays, overdue: true, label: `${past} day${past === 1 ? "" : "s"} past your call goal` };
  }
  if (dueInDays === 0) return { daysSince, dueInDays, overdue: true, label: "Call today" };
  return { daysSince, dueInDays, overdue: false, label: `Due in ${dueInDays} day${dueInDays === 1 ? "" : "s"}` };
}

/* ------------------------------ Laundry timer --------------------------- */

export type LaundryStage = "idle" | "washing" | "move-to-dryer" | "drying" | "dryer-done";

export interface LaundryStatus {
  stage: LaundryStage;
  /** Time left in the current step. Zero when idle, done, or waiting to move clothes. */
  remainingMs: number;
}

export function laundryStatus(washEndsAt: number | null, dryerEndsAt: number | null, nowMs: number): LaundryStatus {
  if (typeof washEndsAt === "number" && Number.isFinite(washEndsAt)) {
    if (nowMs < washEndsAt) return { stage: "washing", remainingMs: washEndsAt - nowMs };
    return { stage: "move-to-dryer", remainingMs: 0 };
  }
  if (typeof dryerEndsAt === "number" && Number.isFinite(dryerEndsAt)) {
    if (nowMs < dryerEndsAt) return { stage: "drying", remainingMs: dryerEndsAt - nowMs };
    return { stage: "dryer-done", remainingMs: 0 };
  }
  return { stage: "idle", remainingMs: 0 };
}

/** Countdown label for a number of milliseconds, rounded up to the next second. */
export function formatMsClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/* ------------------------------ Default lists --------------------------- */

export interface NamedItem {
  id: string;
  name: string;
}

export interface MoveItem extends NamedItem {
  category: string;
}

export const MOVE_CATEGORIES = ["Bedding", "Kitchen", "Bath", "Study", "Tech", "Clothes", "Documents"] as const;

export const DEFAULT_MORNING_ITEMS: readonly NamedItem[] = [
  { id: "morning-shower", name: "Shower" },
  { id: "morning-meds", name: "Meds" },
  { id: "morning-bag", name: "Bag" },
  { id: "morning-keys", name: "Keys" },
  { id: "morning-charger", name: "Charger" },
];

export const DEFAULT_ADULTING_ITEMS: readonly NamedItem[] = [
  { id: "adulting-rent", name: "Rent" },
  { id: "adulting-bills", name: "Bills (phone, internet, utilities)" },
  { id: "adulting-insurance", name: "Insurance" },
  { id: "adulting-appointments", name: "Appointments" },
  { id: "adulting-bank", name: "Bank & savings" },
  { id: "adulting-subscriptions", name: "Subscriptions" },
];

export const DEFAULT_CHORES: readonly NamedItem[] = [
  { id: "chore-trash", name: "Take out trash" },
  { id: "chore-dishes", name: "Wash dishes" },
  { id: "chore-floor", name: "Vacuum or sweep" },
  { id: "chore-bathroom", name: "Clean bathroom" },
  { id: "chore-recycling", name: "Take out recycling" },
];

export const DEFAULT_CATCH_UP_ITEMS: readonly NamedItem[] = [
  { id: "catchup-notes", name: "Check the class notes or slides" },
  { id: "catchup-classmate", name: "Ask a classmate what you missed" },
  { id: "catchup-professor", name: "Email the professor about missed work" },
  { id: "catchup-syllabus", name: "Check the syllabus for the next deadline" },
  { id: "catchup-block", name: "Plan one 25-minute catch-up block" },
];

export const DEFAULT_PACKING_ITEMS: readonly NamedItem[] = [
  { id: "packing-charger", name: "Charger" },
  { id: "packing-toothbrush", name: "Toothbrush & toothpaste" },
  { id: "packing-meds", name: "Meds" },
  { id: "packing-id", name: "ID or student card" },
  { id: "packing-keys", name: "Keys" },
  { id: "packing-clothes", name: "Clothes for the days away" },
  { id: "packing-headphones", name: "Headphones" },
];

export const DEFAULT_MOVE_ITEMS: readonly MoveItem[] = [
  { id: "move-sheets", name: "Sheets", category: "Bedding" },
  { id: "move-pillow", name: "Pillow", category: "Bedding" },
  { id: "move-blanket", name: "Blanket", category: "Bedding" },
  { id: "move-mugs", name: "Mugs & water bottle", category: "Kitchen" },
  { id: "move-plates", name: "Plates, bowls, utensils", category: "Kitchen" },
  { id: "move-snacks", name: "Snacks & easy meals", category: "Kitchen" },
  { id: "move-towels", name: "Towels", category: "Bath" },
  { id: "move-toiletries", name: "Toiletries", category: "Bath" },
  { id: "move-shower-shoes", name: "Shower shoes", category: "Bath" },
  { id: "move-notebooks", name: "Notebooks & pens", category: "Study" },
  { id: "move-lamp", name: "Desk lamp", category: "Study" },
  { id: "move-charger", name: "Laptop charger", category: "Tech" },
  { id: "move-power-strip", name: "Power strip", category: "Tech" },
  { id: "move-headphones", name: "Headphones", category: "Tech" },
  { id: "move-laundry-bag", name: "Laundry bag", category: "Clothes" },
  { id: "move-detergent", name: "Laundry detergent", category: "Clothes" },
  { id: "move-hangers", name: "Hangers", category: "Clothes" },
  { id: "move-id", name: "Student ID", category: "Documents" },
  { id: "move-insurance", name: "Insurance card", category: "Documents" },
  { id: "move-schedule", name: "Class schedule", category: "Documents" },
];

export const DEFAULT_FIRST_WEEK_ITEMS: readonly NamedItem[] = [
  { id: "week-books", name: "Get or rent textbooks" },
  { id: "week-passwords", name: "Set up school passwords and Wi-Fi" },
  { id: "week-room", name: "Set up your room" },
  { id: "week-classrooms", name: "Find each classroom" },
  { id: "week-professors", name: "Meet your professors" },
  { id: "week-syllabus", name: "Read every syllabus" },
  { id: "week-deadlines", name: "Add deadlines to the calendar" },
  { id: "week-club", name: "Join one club or activity" },
  { id: "week-study-spot", name: "Pick a study spot" },
  { id: "week-sleep", name: "Set a sleep schedule" },
];

export const DEFAULT_DINNER_IDEAS: readonly string[] = [
  "Pasta with tomato sauce",
  "Rice and beans",
  "Eggs on toast",
  "Grilled cheese",
  "Stir-fry with frozen veggies",
];

function cloneItems(items: readonly NamedItem[]): NamedItem[] {
  return items.map((item) => ({ ...item }));
}

function cloneMoveItems(items: readonly MoveItem[]): MoveItem[] {
  return items.map((item) => ({ ...item }));
}

export function defaultMorningItems(): NamedItem[] {
  return cloneItems(DEFAULT_MORNING_ITEMS);
}

export function defaultAdultingItems(): NamedItem[] {
  return cloneItems(DEFAULT_ADULTING_ITEMS);
}

export function defaultChores(): NamedItem[] {
  return cloneItems(DEFAULT_CHORES);
}

export function defaultCatchUpItems(): NamedItem[] {
  return cloneItems(DEFAULT_CATCH_UP_ITEMS);
}

export function defaultPackingItems(): NamedItem[] {
  return cloneItems(DEFAULT_PACKING_ITEMS);
}

export function defaultMoveItems(): MoveItem[] {
  return cloneMoveItems(DEFAULT_MOVE_ITEMS);
}

export function defaultFirstWeekItems(): NamedItem[] {
  return cloneItems(DEFAULT_FIRST_WEEK_ITEMS);
}

export function defaultDinnerIdeas(): string[] {
  return [...DEFAULT_DINNER_IDEAS];
}
