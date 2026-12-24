/* Pure helpers shared by the college-life tools. No DOM and no network here, so they are easy to test. */

/* ----------------------------- Date helpers --------------------------- */

/** Local calendar date as YYYY-MM-DD. */
export function dateKeyLocal(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Calendar days since 1970-01-01 for a YYYY-MM-DD key, without time-zone drift. */
export function dateKeyToDay(key: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const ms = Date.UTC(y, m - 1, d);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return Math.round(ms / 86_400_000);
}

export function dateKeyFromDay(day: number): string {
  const date = new Date(day * 86_400_000);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysToKey(key: string, days: number): string {
  const day = dateKeyToDay(key);
  if (day === null) return key;
  return dateKeyFromDay(day + days);
}

/** Whole days from `fromKey` to `toKey`. Negative when `toKey` is earlier. */
export function daysBetweenKeys(fromKey: string, toKey: string): number | null {
  const from = dateKeyToDay(fromKey);
  const to = dateKeyToDay(toKey);
  if (from === null || to === null) return null;
  return to - from;
}

/** Monday of the local week that contains `date`. */
export function weekStartKey(date: Date = new Date()): string {
  const local = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dayFromMonday = (local.getDay() + 6) % 7;
  local.setDate(local.getDate() - dayFromMonday);
  return dateKeyLocal(local);
}

export function resetWeekIsStale(savedWeek: string | null | undefined, today: Date = new Date()): boolean {
  return !savedWeek || savedWeek !== weekStartKey(today);
}

/* ------------------------------- To-dos ------------------------------- */

export type TaskKind = "homework" | "reading" | "chore" | "errand" | "admin" | "social" | "other";
export type TaskPriority = "low" | "medium" | "high";

export interface TaskItem {
  id: string;
  title: string;
  kind: TaskKind;
  course: string;
  dueDate: string;
  priority: TaskPriority;
  minutes: number | null;
  notes: string;
  done: boolean;
  createdAt: string;
}

export const TASK_KINDS: { value: TaskKind; label: string }[] = [
  { value: "homework", label: "Homework" },
  { value: "reading", label: "Reading" },
  { value: "chore", label: "Chore" },
  { value: "errand", label: "Errand" },
  { value: "admin", label: "Admin" },
  { value: "social", label: "Social" },
  { value: "other", label: "Other" },
];

const KIND_LABEL: Record<TaskKind, string> = Object.fromEntries(TASK_KINDS.map((item) => [item.value, item.label])) as Record<TaskKind, string>;
export function taskKindLabel(kind: TaskKind): string {
  return KIND_LABEL[kind] ?? "Other";
}

export function taskDueState(task: Pick<TaskItem, "done" | "dueDate">, todayKey: string): "done" | "overdue" | "today" | "upcoming" | "none" {
  if (task.done) return "done";
  if (!task.dueDate || dateKeyToDay(task.dueDate) === null) return "none";
  if (task.dueDate < todayKey) return "overdue";
  if (task.dueDate === todayKey) return "today";
  return "upcoming";
}

const PRIORITY_ORDER: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };

export function sortTasks(tasks: TaskItem[], todayKey: string): TaskItem[] {
  const dueRank = (task: TaskItem): string => {
    const state = taskDueState(task, todayKey);
    if (state === "overdue") return `0-${task.dueDate}`;
    if (state === "today") return "1";
    if (state === "upcoming") return `2-${task.dueDate}`;
    return "3";
  };
  return [...tasks].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const due = dueRank(a).localeCompare(dueRank(b));
    if (due !== 0) return due;
    const priority = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
    if (priority !== 0) return priority;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export function taskCounts(tasks: TaskItem[], todayKey: string): { open: number; dueToday: number; overdue: number; done: number } {
  let open = 0;
  let dueToday = 0;
  let overdue = 0;
  let done = 0;
  for (const task of tasks) {
    if (task.done) {
      done += 1;
      continue;
    }
    open += 1;
    const state = taskDueState(task, todayKey);
    if (state === "today") dueToday += 1;
    else if (state === "overdue") overdue += 1;
  }
  return { open, dueToday, overdue, done };
}

/* ----------------------------- Attendance ----------------------------- */

export interface AttendanceStats {
  held: number;
  rate: number | null;
  hasLimit: boolean;
  allowed: number;
  remaining: number | null;
  missedOver: number;
  status: "none" | "ok" | "watch" | "limit" | "over";
}

/** Attendance rate and how many absences remain before the syllabus limit. */
export function attendanceStats(input: { attended: number; missed: number; allowedAbsences: number | null }): AttendanceStats {
  const attended = Math.max(0, Math.floor(Number(input.attended) || 0));
  const missed = Math.max(0, Math.floor(Number(input.missed) || 0));
  const held = attended + missed;
  const rate = held > 0 ? (attended / held) * 100 : null;
  const hasLimit = input.allowedAbsences !== null && Number.isFinite(Number(input.allowedAbsences)) && Number(input.allowedAbsences) >= 0;
  const allowed = hasLimit ? Math.max(0, Math.floor(Number(input.allowedAbsences))) : 0;
  const remaining = hasLimit ? Math.max(0, allowed - missed) : null;
  const missedOver = hasLimit ? Math.max(0, missed - allowed) : 0;
  let status: AttendanceStats["status"] = "none";
  if (hasLimit) {
    if (held === 0) status = "ok";
    else if (missed > allowed) status = "over";
    else if (missed === allowed) status = "limit";
    else if (allowed - missed === 1) status = "watch";
    else status = "ok";
  }
  return { held, rate, hasLimit, allowed, remaining, missedOver, status };
}

/* ------------------------------ Budget -------------------------------- */

export interface BudgetTransaction {
  id: string;
  amount: number;
  category: string;
  note: string;
  date: string;
}

export const BUDGET_CATEGORIES = [
  "Food & groceries",
  "Rent & housing",
  "Phone & bills",
  "Transport",
  "Books & supplies",
  "Fun & going out",
  "Health",
  "Other",
] as const;

export function monthKey(date: Date = new Date()): string {
  return dateKeyLocal(date).slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return monthKey();
  const d = new Date(Number(match[1]), Number(match[2]) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  return new Date(Number(match[1]), Number(match[2]) - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

export function daysInMonth(month: string): number {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return 30;
  return new Date(Number(match[1]), Number(match[2]), 0).getDate();
}

export interface BudgetSummary {
  spent: number;
  income: number;
  savingsGoal: number;
  remaining: number;
  afterSavings: number;
  safePerWeek: number | null;
  weeksLeft: number;
  transactions: BudgetTransaction[];
  categories: { name: string; spent: number; limit: number; share: number }[];
  overBudgetCategories: string[];
}

export function budgetSummary(input: {
  transactions: BudgetTransaction[];
  month: string;
  income: number;
  savingsGoal: number;
  categoryLimits: Record<string, number>;
  today?: Date;
}): BudgetSummary {
  const today = input.today ?? new Date();
  const currentMonth = monthKey(today);
  const income = Math.max(0, Number(input.income) || 0);
  const savingsGoal = Math.max(0, Number(input.savingsGoal) || 0);
  const monthTx = input.transactions
    .filter((tx) => tx.date.startsWith(input.month) && Number.isFinite(Number(tx.amount)) && Number(tx.amount) > 0)
    .map((tx) => ({ ...tx, amount: Math.abs(Number(tx.amount)) }));
  const spent = monthTx.reduce((sum, tx) => sum + tx.amount, 0);
  const remaining = income - spent;
  const afterSavings = remaining - savingsGoal;

  let weeksLeft = 0;
  if (input.month >= currentMonth) {
    const days = input.month === currentMonth ? daysInMonth(input.month) - today.getDate() + 1 : daysInMonth(input.month);
    weeksLeft = Math.max(1, Math.ceil(days / 7));
  }
  const safePerWeek = input.month >= currentMonth ? afterSavings / Math.max(1, weeksLeft) : null;

  const spentByCategory = new Map<string, number>();
  for (const tx of monthTx) spentByCategory.set(tx.category, (spentByCategory.get(tx.category) ?? 0) + tx.amount);
  const names = new Set<string>([...BUDGET_CATEGORIES, ...spentByCategory.keys(), ...Object.keys(input.categoryLimits)]);
  const categories = [...names]
    .map((name) => ({
      name,
      spent: spentByCategory.get(name) ?? 0,
      limit: Math.max(0, Number(input.categoryLimits[name]) || 0),
      share: spent > 0 ? (spentByCategory.get(name) ?? 0) / spent : 0,
    }))
    .filter((item) => item.spent > 0 || item.limit > 0)
    .sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));
  const overBudgetCategories = categories.filter((item) => item.limit > 0 && item.spent > item.limit).map((item) => item.name);

  return {
    spent,
    income,
    savingsGoal,
    remaining,
    afterSavings,
    safePerWeek,
    weeksLeft,
    transactions: [...monthTx].sort((a, b) => b.date.localeCompare(a.date)),
    categories,
    overBudgetCategories,
  };
}

/* ---------------------------- Scholarships ---------------------------- */

export interface ScholarshipDeadline {
  daysLeft: number | null;
  passed: boolean;
  urgent: boolean;
  label: string;
}

export function scholarshipDeadline(deadline: string, todayKey: string): ScholarshipDeadline {
  const daysLeft = daysBetweenKeys(todayKey, deadline);
  if (daysLeft === null) return { daysLeft: null, passed: false, urgent: false, label: "No deadline set" };
  if (daysLeft < 0) return { daysLeft, passed: true, urgent: false, label: "Deadline passed" };
  if (daysLeft === 0) return { daysLeft, passed: false, urgent: true, label: "Due today" };
  if (daysLeft === 1) return { daysLeft, passed: false, urgent: true, label: "Due tomorrow" };
  return { daysLeft, passed: false, urgent: daysLeft <= 7, label: `Due in ${daysLeft} days` };
}

/* ------------------------------ Readings ------------------------------ */

export interface ReadingProgress {
  percent: number | null;
  pagesLeft: number | null;
  status: "not-started" | "reading" | "done";
}

export function readingProgress(input: { currentPage: number; totalPages: number | null; finished: boolean }): ReadingProgress {
  const total = input.totalPages !== null && Number.isFinite(Number(input.totalPages)) && Number(input.totalPages) > 0 ? Math.floor(Number(input.totalPages)) : null;
  const current = Math.max(0, Math.floor(Number(input.currentPage) || 0));
  if (total === null) {
    return { percent: null, pagesLeft: null, status: input.finished ? "done" : current > 0 ? "reading" : "not-started" };
  }
  const page = Math.min(current, total);
  const percent = Math.round((page / total) * 100);
  return {
    percent,
    pagesLeft: Math.max(0, total - page),
    status: input.finished || page >= total ? "done" : page > 0 ? "reading" : "not-started",
  };
}

/* ------------------------------- Habits ------------------------------- */

/** Consecutive completed days ending today, or yesterday if today is not checked yet. */
export function habitStreak(completedDates: string[], todayKey: string): number {
  const done = new Set(completedDates);
  let cursor = done.has(todayKey) ? todayKey : addDaysToKey(todayKey, -1);
  let streak = 0;
  while (done.has(cursor)) {
    streak += 1;
    cursor = addDaysToKey(cursor, -1);
  }
  return streak;
}

/** How many times a habit was checked in the Monday-based week that starts at `weekStart`. */
export function countInWeek(completedDates: string[], weekStart: string): number {
  const start = dateKeyToDay(weekStart);
  if (start === null) return 0;
  return completedDates.filter((key) => {
    const day = dateKeyToDay(key);
    return day !== null && day >= start && day < start + 7;
  }).length;
}
