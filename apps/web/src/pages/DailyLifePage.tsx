import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlarmClock, CalendarDays, Copy, Heart, Home, ListChecks, Mail, MapPin, Phone, Pill as PillIcon, Plus, RotateCcw, Shirt,
  Sparkles, Stethoscope, Users, Utensils, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle, useNow } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import { addDaysToKey, dateKeyLocal, monthKey, monthLabel, weekStartKey } from "../lib/collegeTools";
import {
  buildSickDayEmail, callDueStatus, checksForDay, checksForMonth, choreCheckKey, defaultAdultingItems, defaultCatchUpItems,
  defaultChores, defaultDinnerIdeas, defaultFirstWeekItems, defaultMorningItems, defaultMoveItems, defaultPackingItems,
  formatMinutesAsTime, formatMsClock, laundryStatus, leaveByClock, leaveByStatus, leftoverStatus, listProgress,
  MOVE_CATEGORIES, pantryCombo, parseClockMinutes, pickDinner, refillStatus, rotaOwner, sortLeftovers,
  toggleCheckForDay, toggleCheckForMonth, upcomingClassOccurrences, type NamedItem, type MoveItem,
} from "../lib/dailyLife";
import {
  Button, Card, ConfirmDialog, ErrorState, Field, InlineNotice, Input, LoadingState, PageHeader, Pill, ProgressBar,
  Select, Tabs,
} from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatDate, formatTime, uid } from "../lib/utils";

/* ================================ TYPES =============================== */

type TabId = "morning" | "home" | "care" | "lists";
type ToastFn = (message: string, tone?: "success" | "info" | "danger") => void;

interface Course {
  id: string;
  name: string;
  code: string;
  meetingDays: number[];
  startTime: string | null;
  endTime: string | null;
  location: string;
}

interface SickState {
  studentName: string;
  courseName: string;
  professorName: string;
  classTime: string;
  extraNote: string;
  catchUp: { id: string; name: string; done: boolean }[];
}

interface Contact {
  id: string;
  name: string;
  relationship: string;
  phone: string;
  cadenceDays: number;
  lastCalled: string;
}

interface Medication {
  id: string;
  name: string;
  dose: string;
  time: string;
  refillDate: string;
}

interface LaundryState {
  cycleMinutes: number;
  dryerMinutes: number;
  washEndsAt: number | null;
  dryerEndsAt: number | null;
  lastDoneAt: string;
}

interface DailyState {
  prepMinutes: number;
  walkMinutes: number;
  morning: { dayKey: string; checks: Record<string, boolean>; items: NamedItem[] };
  laundry: LaundryState;
  leftovers: { id: string; name: string; storedOn: string; eatBy: string; eaten: boolean }[];
  dinner: { ideas: string[]; pantry: string[]; lastPick: string | null; pickedAt: string };
  rota: { roommates: string[]; chores: NamedItem[]; checks: Record<string, boolean> };
  sick: SickState;
  meds: { dayKey: string; checks: Record<string, boolean>; items: Medication[] };
  adulting: {
    month: string;
    lastCompletedMonth: string;
    checks: Record<string, boolean>;
    notes: Record<string, string>;
    items: NamedItem[];
  };
  contacts: Contact[];
  packing: { tripName: string; tripDate: string; checks: Record<string, boolean>; items: NamedItem[] };
  move: { checksIn: Record<string, boolean>; checksOut: Record<string, boolean>; items: MoveItem[] };
  firstWeek: { label: string; checks: Record<string, boolean>; items: NamedItem[] };
}

const TABS: { id: TabId; label: string; icon: ReactNode }[] = [
  { id: "morning", label: "Morning", icon: <AlarmClock className="h-3.5 w-3.5" aria-hidden="true" /> },
  { id: "home", label: "Home & food", icon: <Home className="h-3.5 w-3.5" aria-hidden="true" /> },
  { id: "care", label: "Checkups", icon: <Heart className="h-3.5 w-3.5" aria-hidden="true" /> },
  { id: "lists", label: "Lists", icon: <ListChecks className="h-3.5 w-3.5" aria-hidden="true" /> },
];

/* ============================ INITIAL STATE =========================== */

function initialState(): DailyState {
  const today = dateKeyLocal();
  return {
    prepMinutes: 10,
    walkMinutes: 15,
    morning: { dayKey: today, checks: {}, items: defaultMorningItems() },
    laundry: { cycleMinutes: 45, dryerMinutes: 40, washEndsAt: null, dryerEndsAt: null, lastDoneAt: "" },
    leftovers: [],
    dinner: { ideas: defaultDinnerIdeas(), pantry: [], lastPick: null, pickedAt: "" },
    rota: { roommates: ["You", "Roommate 1"], chores: defaultChores(), checks: {} },
    sick: {
      studentName: "",
      courseName: "",
      professorName: "",
      classTime: "",
      extraNote: "",
      catchUp: defaultCatchUpItems().map((item) => ({ ...item, done: false })),
    },
    meds: { dayKey: today, checks: {}, items: [] },
    adulting: {
      month: monthKey(),
      lastCompletedMonth: "",
      checks: {},
      notes: {},
      items: defaultAdultingItems(),
    },
    contacts: [],
    packing: { tripName: "", tripDate: "", checks: {}, items: defaultPackingItems() },
    move: { checksIn: {}, checksOut: {}, items: defaultMoveItems() },
    firstWeek: { label: "", checks: {}, items: defaultFirstWeekItems() },
  };
}

/* ============================== NORMALIZERS =========================== */

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_KEY = /^\d{4}-\d{2}$/;
const CLOCK_KEY = /^\d{2}:\d{2}$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function dateKeyOr(value: unknown, fallback = ""): string {
  return typeof value === "string" && DATE_KEY.test(value) ? value : fallback;
}

function clockOr(value: unknown): string {
  if (typeof value !== "string" || !CLOCK_KEY.test(value)) return "";
  return parseClockMinutes(value) === null ? "" : value;
}

function cleanChecks(raw: unknown, limit = 400): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(record(raw))) {
    if (Object.keys(out).length >= limit) break;
    if (key.length > 0 && key.length <= 160 && typeof value === "boolean") out[key] = value;
  }
  return out;
}

function cleanNamedItems(raw: unknown, cap: number, fallback: () => NamedItem[]): NamedItem[] {
  if (!Array.isArray(raw)) return fallback();
  const out: NamedItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (out.length >= cap) break;
    const item = record(entry);
    const id = cleanText(item.id, 80) || uid("item");
    const name = cleanText(item.name, 120);
    if (!name || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name });
  }
  return out;
}

function cleanStringList(raw: unknown, cap: number, maxLength: number, fallback: () => string[]): string[] {
  if (!Array.isArray(raw)) return fallback();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (out.length >= cap) break;
    const clean = cleanText(entry, maxLength);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out;
}

function cleanMoveItems(raw: unknown): MoveItem[] {
  if (!Array.isArray(raw)) return defaultMoveItems();
  const out: MoveItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (out.length >= 150) break;
    const item = record(entry);
    const id = cleanText(item.id, 80) || uid("move");
    const name = cleanText(item.name, 120);
    if (!name || seen.has(id)) continue;
    seen.add(id);
    const category = cleanText(item.category, 30) || "Other";
    out.push({ id, name, category });
  }
  return out;
}

function normalizeDailyState(raw: unknown): DailyState {
  const base = initialState();
  if (!raw || typeof raw !== "object") return base;
  const value = record(raw);

  const morningRaw = record(value.morning);
  const morning = {
    dayKey: dateKeyOr(morningRaw.dayKey),
    checks: cleanChecks(morningRaw.checks),
    items: cleanNamedItems(morningRaw.items, 30, defaultMorningItems),
  };

  const laundryRaw = record(value.laundry);
  const stamp = (input: unknown): number | null => {
    const n = Number(input);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const laundry: LaundryState = {
    cycleMinutes: clampInt(laundryRaw.cycleMinutes, 10, 180, 45),
    dryerMinutes: clampInt(laundryRaw.dryerMinutes, 10, 120, 40),
    washEndsAt: stamp(laundryRaw.washEndsAt),
    dryerEndsAt: stamp(laundryRaw.dryerEndsAt),
    lastDoneAt: typeof laundryRaw.lastDoneAt === "string" ? laundryRaw.lastDoneAt.slice(0, 40) : "",
  };

  const leftovers = Array.isArray(value.leftovers)
    ? value.leftovers
        .slice(0, 300)
        .map((entry) => {
          const item = record(entry);
          const name = cleanText(item.name, 100);
          const storedOn = dateKeyOr(item.storedOn, dateKeyLocal());
          const eatBy = dateKeyOr(item.eatBy, addDaysToKey(storedOn, 4));
          return { id: cleanText(item.id, 80) || uid("left"), name, storedOn, eatBy, eaten: item.eaten === true };
        })
        .filter((item) => item.name.length > 0)
    : [];

  const dinnerRaw = record(value.dinner);
  const dinner = {
    ideas: cleanStringList(dinnerRaw.ideas, 200, 80, defaultDinnerIdeas),
    pantry: cleanStringList(dinnerRaw.pantry, 200, 60, () => []),
    lastPick: typeof dinnerRaw.lastPick === "string" && dinnerRaw.lastPick.trim() ? dinnerRaw.lastPick.trim().slice(0, 160) : null,
    pickedAt: typeof dinnerRaw.pickedAt === "string" ? dinnerRaw.pickedAt.slice(0, 40) : "",
  };

  const rotaRaw = record(value.rota);
  const rota = {
    roommates: cleanStringList(rotaRaw.roommates, 12, 40, () => ["You", "Roommate 1"]),
    chores: cleanNamedItems(rotaRaw.chores, 60, defaultChores),
    checks: cleanChecks(rotaRaw.checks, 400),
  };

  const sickRaw = record(value.sick);
  const catchUp = Array.isArray(sickRaw.catchUp)
    ? sickRaw.catchUp
        .slice(0, 60)
        .map((entry) => {
          const item = record(entry);
          return { id: cleanText(item.id, 80) || uid("catchup"), name: cleanText(item.name, 160), done: item.done === true };
        })
        .filter((item) => item.name.length > 0)
    : base.sick.catchUp;
  const sick: SickState = {
    studentName: cleanText(sickRaw.studentName, 80),
    courseName: cleanText(sickRaw.courseName, 100),
    professorName: cleanText(sickRaw.professorName, 80),
    classTime: cleanText(sickRaw.classTime, 60),
    extraNote: cleanText(sickRaw.extraNote, 500),
    catchUp,
  };

  const medsRaw = record(value.meds);
  const medItems: Medication[] = Array.isArray(medsRaw.items)
    ? medsRaw.items
        .slice(0, 60)
        .map((entry) => {
          const item = record(entry);
          return {
            id: cleanText(item.id, 80) || uid("med"),
            name: cleanText(item.name, 60),
            dose: cleanText(item.dose, 40),
            time: clockOr(item.time),
            refillDate: dateKeyOr(item.refillDate),
          };
        })
        .filter((item) => item.name.length > 0)
    : [];
  const meds = {
    dayKey: dateKeyOr(medsRaw.dayKey),
    checks: cleanChecks(medsRaw.checks),
    items: medItems,
  };

  const adultingRaw = record(value.adulting);
  const adultingNotes: Record<string, string> = {};
  for (const [key, note] of Object.entries(record(adultingRaw.notes))) {
    if (Object.keys(adultingNotes).length >= 40) break;
    const clean = cleanText(note, 200);
    if (key.length > 0 && key.length <= 80 && clean) adultingNotes[key] = clean;
  }
  const adulting = {
    month: typeof adultingRaw.month === "string" && MONTH_KEY.test(adultingRaw.month) ? adultingRaw.month : monthKey(),
    lastCompletedMonth: typeof adultingRaw.lastCompletedMonth === "string" && MONTH_KEY.test(adultingRaw.lastCompletedMonth) ? adultingRaw.lastCompletedMonth : "",
    checks: cleanChecks(adultingRaw.checks),
    notes: adultingNotes,
    items: cleanNamedItems(adultingRaw.items, 30, defaultAdultingItems),
  };

  const contacts: Contact[] = Array.isArray(value.contacts)
    ? value.contacts
        .slice(0, 100)
        .map((entry) => {
          const item = record(entry);
          return {
            id: cleanText(item.id, 80) || uid("contact"),
            name: cleanText(item.name, 60),
            relationship: cleanText(item.relationship, 40),
            phone: cleanText(item.phone, 30),
            cadenceDays: clampInt(item.cadenceDays, 1, 365, 7),
            lastCalled: dateKeyOr(item.lastCalled),
          };
        })
        .filter((item) => item.name.length > 0)
    : [];

  const packingRaw = record(value.packing);
  const packing = {
    tripName: cleanText(packingRaw.tripName, 80),
    tripDate: dateKeyOr(packingRaw.tripDate),
    checks: cleanChecks(packingRaw.checks, 200),
    items: cleanNamedItems(packingRaw.items, 80, defaultPackingItems),
  };

  const moveRaw = record(value.move);
  const move = {
    checksIn: cleanChecks(moveRaw.checksIn, 200),
    checksOut: cleanChecks(moveRaw.checksOut, 200),
    items: cleanMoveItems(moveRaw.items),
  };

  const firstWeekRaw = record(value.firstWeek);
  const firstWeek = {
    label: cleanText(firstWeekRaw.label, 60),
    checks: cleanChecks(firstWeekRaw.checks, 80),
    items: cleanNamedItems(firstWeekRaw.items, 60, defaultFirstWeekItems),
  };

  return {
    prepMinutes: clampInt(value.prepMinutes, 0, 180, 10),
    walkMinutes: clampInt(value.walkMinutes, 0, 180, 15),
    morning,
    laundry,
    leftovers,
    dinner,
    rota,
    sick,
    meds,
    adulting,
    contacts,
    packing,
    move,
    firstWeek,
  };
}

/* =============================== HELPERS ============================== */

function pruneChecks(checks: Record<string, boolean>, ids: string[]): Record<string, boolean> {
  const allowed = new Set(ids);
  const next: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(checks)) {
    if (allowed.has(key)) next[key] = value;
  }
  return next;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function dayTag(offset: number, startsAt: Date): string {
  if (offset === 0) return "Today";
  if (offset === 1) return "Tomorrow";
  return formatDate(startsAt, { weekday: "long" });
}

/* ============================ SHARED PIECES =========================== */

function CardHeading({ label, title, description, icon }: { label: string; title: string; description?: string; icon: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="section-label">{label}</p>
        <h2 className="mt-1 text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">{title}</h2>
        {description && <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>}
      </div>
      <span className="icon-tile h-9 w-9 shrink-0 rounded-xl">{icon}</span>
    </div>
  );
}

function AddForm({
  label, placeholder, maxLength = 80, buttonLabel = "Add", onAdd,
}: {
  label: string;
  placeholder: string;
  maxLength?: number;
  buttonLabel?: string;
  onAdd: (value: string) => boolean;
}) {
  const [value, setValue] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const clean = value.trim();
    if (!clean) return;
    if (onAdd(clean)) setValue("");
  };
  return (
    <form onSubmit={submit} className="flex items-start gap-2">
      <Input value={value} onChange={(event) => setValue(event.target.value)} placeholder={placeholder} aria-label={label} maxLength={maxLength} />
      <Button type="submit" variant="secondary" icon={<Plus className="h-4 w-4" aria-hidden="true" />} className="shrink-0">
        {buttonLabel}
      </Button>
    </form>
  );
}

function CheckRow({ checked, label, onToggle, onRemove }: { checked: boolean; label: string; onToggle: () => void; onRemove?: () => void }) {
  return (
    <li className="flex items-start gap-2 py-2.5">
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[rgb(var(--primary))]"
        />
        <span className={cn("min-w-0 break-words font-medium text-ink", checked && "text-muted line-through")}>{label}</span>
      </label>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
          aria-label={`Remove ${label}`}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

function ProgressLine({ done, total, label }: { done: number; total: number; label: string }) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="mt-3">
      <div className="mb-1.5 flex items-center justify-between text-xs text-muted">
        <span>{label}</span>
        <span className="font-semibold tabular-nums text-ink">{done} / {total}</span>
      </div>
      <ProgressBar value={percent} tone={total > 0 && done >= total ? "success" : "primary"} label={`${label}: ${done} of ${total}`} />
    </div>
  );
}

function StringListEditor({
  title, hint, items, placeholder, emptyText, addLabel = "Add", maxLength = 60, onAdd, onRemove,
}: {
  title: string;
  hint?: string;
  items: string[];
  placeholder: string;
  emptyText: string;
  addLabel?: string;
  maxLength?: number;
  onAdd: (value: string) => boolean;
  onRemove: (value: string) => void;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-ink">{title}</h3>
        <span className="text-[11px] tabular-nums text-muted">{items.length}</span>
      </div>
      {hint && <p className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</p>}
      <div className="mt-2">
        <AddForm label={placeholder} placeholder={placeholder} maxLength={maxLength} buttonLabel={addLabel} onAdd={onAdd} />
      </div>
      {items.length === 0 ? (
        <p className="mt-2 text-xs leading-relaxed text-muted">{emptyText}</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {items.map((item, index) => (
            <li key={`${item}-${index}`} className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-paper px-2.5 py-1 text-xs font-medium text-ink">
              <span className="truncate">{item}</span>
              <button
                type="button"
                onClick={() => onRemove(item)}
                className="rounded-full p-0.5 text-muted transition hover:bg-danger/10 hover:text-danger"
                aria-label={`Remove ${item}`}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ============================ #1 LEAVE BY ============================= */

function LeaveByCard({
  prepMinutes, walkMinutes, onPrepChange, onWalkChange,
}: {
  prepMinutes: number;
  walkMinutes: number;
  onPrepChange: (value: number) => void;
  onWalkChange: (value: number) => void;
}) {
  const { data, loading, error, reload } = useApi<{ courses: Course[] }>("/api/courses");
  const now = useNow(15_000);
  const courses = data?.courses ?? [];
  const occurrences = useMemo(() => upcomingClassOccurrences(courses, now, 7), [courses, now]);
  const shown = occurrences.slice(0, 8);
  const nextStatus = shown[0] ? leaveByStatus(shown[0].startsAt, prepMinutes, walkMinutes, now) : null;

  return (
    <Card className="p-5 sm:p-6">
      <CardHeading
        label="Leave by"
        title="Know when to walk out the door."
        description="Set your get-ready time and walk time. Blue Book adds both to each class start time from your timetable."
        icon={<AlarmClock className="h-4 w-4" aria-hidden="true" />}
      />
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Get-ready time (min)" htmlFor="daily-prep" hint="Shower, clothes, bag, water.">
          <Input
            id="daily-prep"
            type="number"
            min={0}
            max={180}
            inputMode="numeric"
            value={prepMinutes}
            onChange={(event) => onPrepChange(Math.max(0, Math.min(180, Math.round(Number(event.target.value) || 0))))}
          />
        </Field>
        <Field label="Walk or commute time (min)" htmlFor="daily-walk" hint="Door to classroom.">
          <Input
            id="daily-walk"
            type="number"
            min={0}
            max={180}
            inputMode="numeric"
            value={walkMinutes}
            onChange={(event) => onWalkChange(Math.max(0, Math.min(180, Math.round(Number(event.target.value) || 0))))}
          />
        </Field>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        Leave-by time = class start minus {prepMinutes} min to get ready and {walkMinutes} min to walk. Check your route once; traffic and weather are up to you.
      </p>

      {loading && !data ? (
        <p className="mt-4 text-sm text-muted" role="status">Loading your timetable…</p>
      ) : error ? (
        <InlineNotice tone="warning" className="mt-4" action={<Button size="sm" variant="secondary" onClick={reload}>Try again</Button>}>
          Could not load your timetable. {error}
        </InlineNotice>
      ) : shown.length === 0 ? (
        <InlineNotice tone="info" className="mt-4" action={<Link to="/schedule" className="btn-secondary btn-sm shrink-0">Open schedule</Link>}>
          No upcoming classes in the next 7 days. Add your classes in the schedule builder to see leave-by times here.
        </InlineNotice>
      ) : (
        <>
          {nextStatus?.mustLeaveNow && (
            <InlineNotice tone="warning" className="mt-4">
              <strong className="font-semibold">Time to leave now</strong> for {shown[0].course.name}. It starts at {formatTime(shown[0].startsAt)}.
            </InlineNotice>
          )}
          <ul className="mt-4 divide-y divide-line/70">
            {shown.map((occ, index) => {
              const leaveLabel = leaveByClock(occ.course.startTime, prepMinutes, walkMinutes);
              const status = leaveByStatus(occ.startsAt, prepMinutes, walkMinutes, now);
              const urgent = status.minutesUntilLeave <= 10;
              const leadLabel = status.mustLeaveNow
                ? "Leave now"
                : status.minutesUntilLeave <= 120
                  ? `In ${status.minutesUntilLeave} min`
                  : `In ${Math.floor(status.minutesUntilLeave / 60)}h ${status.minutesUntilLeave % 60}m`;
              return (
                <li key={`${occ.course.id}-${occ.startsAt.toISOString()}`} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                      <span className="min-w-0 break-words">{occ.course.name}</span>
                      {index === 0 && <Pill tone="primary">Next up</Pill>}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                      {occ.course.code && <span>{occ.course.code} ·</span>}
                      <span>{dayTag(occ.dayOffset, occ.startsAt)} · {formatTime(occ.startsAt)}{occ.endsAt ? `–${formatTime(occ.endsAt)}` : ""}</span>
                      {occ.course.location && (
                        <span className="inline-flex items-center gap-0.5"><MapPin className="h-3 w-3" aria-hidden="true" /> {occ.course.location}</span>
                      )}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-bold tabular-nums text-ink">Leave by {leaveLabel ?? "—"}</p>
                    <p className={cn("mt-0.5 text-xs font-semibold", status.mustLeaveNow ? "text-danger" : urgent ? "text-warning" : "text-muted")}>
                      {leadLabel}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <Link to="/schedule" className="link text-xs">Open schedule builder</Link>
        <span className="text-xs text-muted">· Times show for the next 7 days.</span>
      </div>
    </Card>
  );
}

/* ============================ #3 LAUNDRY ============================== */

function LaundryCard({
  laundry, onUpdate, toast,
}: {
  laundry: LaundryState;
  onUpdate: (next: LaundryState) => void;
  toast: ToastFn;
}) {
  const now = useNow(1000);
  const status = laundryStatus(laundry.washEndsAt, laundry.dryerEndsAt, now.getTime());
  const startWash = () => {
    onUpdate({ ...laundry, washEndsAt: Date.now() + laundry.cycleMinutes * 60_000, dryerEndsAt: null });
    toast(`Wash timer started for ${laundry.cycleMinutes} minutes.`, "success");
  };
  const moveToDryer = () => {
    onUpdate({ ...laundry, washEndsAt: null, dryerEndsAt: Date.now() + laundry.dryerMinutes * 60_000 });
    toast(`Dryer timer started for ${laundry.dryerMinutes} minutes.`, "success");
  };
  const finishLoad = (message: string) => {
    onUpdate({ ...laundry, washEndsAt: null, dryerEndsAt: null, lastDoneAt: new Date().toISOString() });
    toast(message, "success");
  };
  const stopTimers = () => {
    onUpdate({ ...laundry, washEndsAt: null, dryerEndsAt: null });
    toast("Laundry timers stopped.", "info");
  };

  return (
    <Card className="p-5 sm:p-6">
      <CardHeading
        label="Laundry timer"
        title="Never forget a load in the washer."
        description="Start the timer when the machine starts. It tells you when to move clothes to the dryer and when they are done."
        icon={<Shirt className="h-4 w-4" aria-hidden="true" />}
      />
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          {status.stage === "idle" ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Wash (min)" htmlFor="laundry-cycle">
                  <Select
                    id="laundry-cycle"
                    value={String(laundry.cycleMinutes)}
                    onChange={(event) => onUpdate({ ...laundry, cycleMinutes: Number(event.target.value) || 45 })}
                  >
                    {[20, 30, 45, 60, 90].map((min) => <option key={min} value={min}>{min} min</option>)}
                  </Select>
                </Field>
                <Field label="Dryer (min)" htmlFor="laundry-dryer">
                  <Select
                    id="laundry-dryer"
                    value={String(laundry.dryerMinutes)}
                    onChange={(event) => onUpdate({ ...laundry, dryerMinutes: Number(event.target.value) || 40 })}
                  >
                    {[20, 30, 40, 60, 90].map((min) => <option key={min} value={min}>{min} min</option>)}
                  </Select>
                </Field>
              </div>
              <Button icon={<Shirt className="h-4 w-4" aria-hidden="true" />} onClick={startWash}>Start laundry timer</Button>
            </div>
          ) : (
            <div aria-live="polite">
              {status.stage === "washing" && (
                <>
                  <p className="section-label">Washing</p>
                  <p className="mt-1 font-display text-5xl leading-none text-ink" role="timer" aria-label={`Wash time left: ${formatMsClock(status.remainingMs)}`}>
                    {formatMsClock(status.remainingMs)}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    Ends at {laundry.washEndsAt ? formatTime(new Date(laundry.washEndsAt)) : "—"}. When it hits zero, move clothes to the dryer.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={moveToDryer}>Move to dryer now</Button>
                    <Button size="sm" variant="ghost" onClick={stopTimers}>Stop</Button>
                  </div>
                </>
              )}
              {status.stage === "move-to-dryer" && (
                <>
                  <InlineNotice tone="success">
                    <strong className="font-semibold">Washer done.</strong> Move your clothes to the dryer before someone else does.
                  </InlineNotice>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" onClick={moveToDryer}>Moved to dryer · start {laundry.dryerMinutes} min</Button>
                    <Button size="sm" variant="secondary" onClick={() => finishLoad("Laundry marked done.")}>All done</Button>
                  </div>
                </>
              )}
              {status.stage === "drying" && (
                <>
                  <p className="section-label">Drying</p>
                  <p className="mt-1 font-display text-5xl leading-none text-ink" role="timer" aria-label={`Dryer time left: ${formatMsClock(status.remainingMs)}`}>
                    {formatMsClock(status.remainingMs)}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    Ends at {laundry.dryerEndsAt ? formatTime(new Date(laundry.dryerEndsAt)) : "—"}.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onClick={() => finishLoad("Laundry marked done. Nice.")}>Done early</Button>
                    <Button size="sm" variant="ghost" onClick={stopTimers}>Stop</Button>
                  </div>
                </>
              )}
              {status.stage === "dryer-done" && (
                <>
                  <InlineNotice tone="success">
                    <strong className="font-semibold">Dryer done.</strong> Fold and put clothes away while they are warm.
                  </InlineNotice>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => finishLoad("Laundry marked done. Nice.")}>All done</Button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        <div className="rounded-2xl border border-line bg-paper/50 p-4">
          <p className="section-label">How it works</p>
          <ol className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li><strong className="font-semibold text-ink">1. Start</strong> when the washer starts. The timer keeps running if you close the tab or lock your phone.</li>
            <li><strong className="font-semibold text-ink">2. Move</strong> clothes when the wash timer ends. The dryer timer starts from there.</li>
            <li><strong className="font-semibold text-ink">3. Done</strong> when they are folded. Timers stay on this device and sync to your account.</li>
          </ol>
          {laundry.lastDoneAt && (
            <p className="mt-3 border-t border-line pt-3 text-[11px] text-muted">
              Last load finished {formatDate(laundry.lastDoneAt)} at {formatTime(laundry.lastDoneAt)}.
            </p>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted">
            No alarm will sound. Keep this page open or check back when the timer ends.
          </p>
        </div>
      </div>
    </Card>
  );
}

/* ============================ SMALL FORMS ============================= */

function MedForm({ onAdd }: { onAdd: (med: { name: string; dose: string; time: string; refillDate: string }) => boolean }) {
  const [name, setName] = useState("");
  const [dose, setDose] = useState("");
  const [time, setTime] = useState("08:00");
  const [refillDate, setRefillDate] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    if (onAdd({ name: name.trim(), dose: dose.trim(), time, refillDate })) {
      setName("");
      setDose("");
      setRefillDate("");
    }
  };
  return (
    <form onSubmit={submit} className="mt-3 space-y-2.5 rounded-2xl border border-dashed border-line bg-paper/40 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Medicine name" aria-label="Medicine name" maxLength={60} />
        <Input value={dose} onChange={(event) => setDose(event.target.value)} placeholder="Dose (e.g. 1 tablet)" aria-label="Dose" maxLength={40} />
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs font-semibold text-muted">Time</span>
          <Input type="time" value={time} onChange={(event) => setTime(event.target.value)} aria-label="Usual time" className="!py-1.5" />
        </div>
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs font-semibold text-muted">Refill by</span>
          <Input type="date" value={refillDate} onChange={(event) => setRefillDate(event.target.value)} aria-label="Refill date (optional)" className="!py-1.5" />
        </div>
      </div>
      <Button type="submit" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}>Add reminder</Button>
    </form>
  );
}

function ContactForm({ onAdd }: { onAdd: (contact: { name: string; relationship: string; phone: string; cadenceDays: number }) => boolean }) {
  const [name, setName] = useState("");
  const [relationship, setRelationship] = useState("");
  const [phone, setPhone] = useState("");
  const [cadence, setCadence] = useState("7");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    if (onAdd({ name: name.trim(), relationship: relationship.trim(), phone: phone.trim(), cadenceDays: Math.max(1, Math.min(365, Math.round(Number(cadence) || 7))) })) {
      setName("");
      setRelationship("");
      setPhone("");
      setCadence("7");
    }
  };
  return (
    <form onSubmit={submit} className="mt-3 space-y-2.5 rounded-2xl border border-dashed border-line bg-paper/40 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name" aria-label="Contact name" maxLength={60} />
        <Input value={relationship} onChange={(event) => setRelationship(event.target.value)} placeholder="Relationship (e.g. Mom)" aria-label="Relationship" maxLength={40} />
        <Input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Phone (optional)" aria-label="Phone (optional)" maxLength={30} inputMode="tel" />
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs font-semibold text-muted">Call every</span>
          <Input type="number" min={1} max={365} value={cadence} onChange={(event) => setCadence(event.target.value)} aria-label="Call goal in days" className="!py-1.5" />
          <span className="shrink-0 text-xs font-semibold text-muted">days</span>
        </div>
      </div>
      <Button type="submit" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}>Add person</Button>
    </form>
  );
}

function LeftoverForm({ onAdd }: { onAdd: (name: string, eatBy: string) => boolean }) {
  const [name, setName] = useState("");
  const [eatBy, setEatBy] = useState(() => addDaysToKey(dateKeyLocal(), 4));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    if (onAdd(name.trim(), eatBy)) setName("");
  };
  return (
    <form onSubmit={submit} className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_160px_auto]">
      <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="What is left? e.g. Rice and beans" aria-label="Leftover food" maxLength={100} />
      <Input type="date" value={eatBy} onChange={(event) => setEatBy(event.target.value)} aria-label="Eat by date" />
      <Button type="submit" variant="secondary" icon={<Plus className="h-4 w-4" aria-hidden="true" />}>Add</Button>
    </form>
  );
}

function MoveAddForm({ onAdd }: { onAdd: (name: string, category: string) => boolean }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>(MOVE_CATEGORIES[0]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    if (onAdd(name.trim(), category)) setName("");
  };
  return (
    <form onSubmit={submit} className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
      <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Add an item, e.g. Desk organizer" aria-label="Move item name" maxLength={120} />
      <Select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Move item category" className="sm:w-40">
        {MOVE_CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
      </Select>
      <Button type="submit" variant="secondary" icon={<Plus className="h-4 w-4" aria-hidden="true" />} className="shrink-0">Add item</Button>
    </form>
  );
}

/* ================================= PAGE =============================== */

export default function DailyLifePage() {
  useDocumentTitle("Daily life");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("daily", normalizeDailyState, initialState);
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const tab: TabId = rawTab === "morning" || rawTab === "home" || rawTab === "care" || rawTab === "lists" ? rawTab : "morning";
  const setTab = (next: TabId) => setSearchParams({ tab: next }, { replace: true });
  const now = useNow(60_000);
  const todayKey = dateKeyLocal(now);
  const currentMonth = monthKey(now);
  const weekStart = weekStartKey(now);
  const [moveMode, setMoveMode] = useState<"in" | "out">("in");
  const [confirmNewSemester, setConfirmNewSemester] = useState(false);

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Daily life." />
        <LoadingState rows={4} label="Loading your daily tools" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Daily life." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  /* ------------------------------ Derived data ------------------------ */

  const morningChecks = checksForDay(state.morning, todayKey);
  const morningIds = state.morning.items.map((item) => item.id);
  const morningProgress = listProgress(morningIds, morningChecks);

  const medChecks = checksForDay(state.meds, todayKey);
  const medsSorted = [...state.meds.items].sort(
    (a, b) => (parseClockMinutes(a.time) ?? 1440) - (parseClockMinutes(b.time) ?? 1440) || a.name.localeCompare(b.name),
  );

  const contactRows = state.contacts
    .map((contact) => ({ contact, status: callDueStatus(contact.lastCalled, contact.cadenceDays, todayKey) }))
    .sort(
      (a, b) =>
        Number(b.status.overdue) - Number(a.status.overdue) ||
        (a.status.dueInDays ?? 0) - (b.status.dueInDays ?? 0) ||
        a.contact.name.localeCompare(b.contact.name),
    );
  const overdueContacts = contactRows.filter((row) => row.status.overdue);

  const activeLeftovers = sortLeftovers(state.leftovers, todayKey);

  const adultingChecks = checksForMonth(state.adulting, currentMonth);
  const adultingIds = state.adulting.items.map((item) => item.id);
  const adultingProgress = listProgress(adultingIds, adultingChecks);
  const adultingDoneThisMonth = adultingProgress.total > 0 && adultingProgress.done === adultingProgress.total;

  const packingProgress = listProgress(state.packing.items.map((item) => item.id), state.packing.checks);
  const firstWeekProgress = listProgress(state.firstWeek.items.map((item) => item.id), state.firstWeek.checks);

  const moveChecks = moveMode === "in" ? state.move.checksIn : state.move.checksOut;
  const moveProgress = listProgress(state.move.items.map((item) => item.id), moveChecks);
  const moveCategoryOrder = [
    ...MOVE_CATEGORIES,
    ...Array.from(new Set(state.move.items.map((item) => item.category).filter((cat) => !(MOVE_CATEGORIES as readonly string[]).includes(cat)))),
  ];
  const moveGroups = moveCategoryOrder
    .map((category) => ({ category, items: state.move.items.filter((item) => item.category === category) }))
    .filter((group) => group.items.length > 0);

  const sickDraft = buildSickDayEmail({
    studentName: state.sick.studentName,
    courseName: state.sick.courseName,
    professorName: state.sick.professorName,
    classTime: state.sick.classTime,
    extraNote: state.sick.extraNote,
  });
  const catchUpDone = state.sick.catchUp.filter((item) => item.done).length;

  /* ------------------------------ Handlers ---------------------------- */

  const setLeaveMinutes = (field: "prepMinutes" | "walkMinutes", value: number) => {
    update((current) => ({
      ...current,
      prepMinutes: field === "prepMinutes" ? value : current.prepMinutes,
      walkMinutes: field === "walkMinutes" ? value : current.walkMinutes,
    }));
  };

  // #2 Morning checklist
  const toggleMorning = (id: string) => update((current) => ({ ...current, morning: toggleCheckForDay(current.morning, id, todayKey) }));
  const addMorning = (name: string): boolean => {
    if (state.morning.items.length >= 30) {
      toast("You have 30 morning items. Remove one before adding another.", "info");
      return false;
    }
    update((current) => ({ ...current, morning: { ...current.morning, items: [...current.morning.items, { id: uid("morning"), name: name.slice(0, 60) }] } }));
    return true;
  };
  const removeMorning = (id: string) => {
    update((current) => {
      const items = current.morning.items.filter((item) => item.id !== id);
      return { ...current, morning: { ...current.morning, items, checks: pruneChecks(current.morning.checks, items.map((item) => item.id)) } };
    });
  };

  // #9 Medications
  const toggleMed = (id: string) => update((current) => ({ ...current, meds: toggleCheckForDay(current.meds, id, todayKey) }));
  const addMed = (input: { name: string; dose: string; time: string; refillDate: string }): boolean => {
    if (state.meds.items.length >= 60) {
      toast("You have 60 reminders saved. Remove one before adding another.", "info");
      return false;
    }
    const med: Medication = {
      id: uid("med"),
      name: input.name.trim().slice(0, 60),
      dose: input.dose.trim().slice(0, 40),
      time: /^\d{2}:\d{2}$/.test(input.time) ? input.time : "",
      refillDate: /^\d{4}-\d{2}-\d{2}$/.test(input.refillDate) ? input.refillDate : "",
    };
    if (!med.name) return false;
    update((current) => ({ ...current, meds: { ...current.meds, items: [...current.meds.items, med] } }));
    toast(`${med.name} added to today's schedule.`, "success");
    return true;
  };
  const removeMed = (id: string) => {
    update((current) => {
      const items = current.meds.items.filter((item) => item.id !== id);
      return { ...current, meds: { ...current.meds, items, checks: pruneChecks(current.meds.checks, items.map((item) => item.id)) } };
    });
  };

  // #11 Calls home
  const addContact = (input: { name: string; relationship: string; phone: string; cadenceDays: number }): boolean => {
    if (state.contacts.length >= 100) {
      toast("You have 100 contacts saved. Remove one before adding another.", "info");
      return false;
    }
    update((current) => ({
      ...current,
      contacts: [
        ...current.contacts,
        {
          id: uid("contact"),
          name: input.name.trim().slice(0, 60),
          relationship: input.relationship.trim().slice(0, 40),
          phone: input.phone.trim().slice(0, 30),
          cadenceDays: Math.max(1, Math.min(365, Math.round(input.cadenceDays) || 7)),
          lastCalled: "",
        },
      ],
    }));
    toast("Contact added.", "success");
    return true;
  };
  const markCalled = (id: string, name: string) => {
    update((current) => ({
      ...current,
      contacts: current.contacts.map((contact) => (contact.id === id ? { ...contact, lastCalled: todayKey } : contact)),
    }));
    toast(`Logged a call with ${name}.`, "success");
  };
  const removeContact = (id: string) => {
    update((current) => ({ ...current, contacts: current.contacts.filter((contact) => contact.id !== id) }));
  };

  // #4 Leftovers
  const addLeftover = (name: string, eatBy: string): boolean => {
    if (state.leftovers.length >= 300) {
      toast("You have 300 leftovers saved. Remove some before adding another.", "info");
      return false;
    }
    const eatByKey = /^\d{4}-\d{2}-\d{2}$/.test(eatBy) ? eatBy : addDaysToKey(todayKey, 4);
    update((current) => ({
      ...current,
      leftovers: [...current.leftovers, { id: uid("left"), name: name.slice(0, 100), storedOn: todayKey, eatBy: eatByKey, eaten: false }],
    }));
    return true;
  };
  const eatLeftover = (id: string) => {
    update((current) => ({ ...current, leftovers: current.leftovers.filter((item) => item.id !== id) }));
    toast("Nice — one less thing to waste.", "success");
  };
  const removeLeftover = (id: string) => {
    update((current) => ({ ...current, leftovers: current.leftovers.filter((item) => item.id !== id) }));
  };

  // #5 Dinner picker
  const pickTonight = () => {
    const idea = pickDinner(state.dinner.ideas, state.dinner.lastPick);
    if (idea) {
      update((current) => ({ ...current, dinner: { ...current.dinner, lastPick: idea, pickedAt: new Date().toISOString() } }));
      toast(`Tonight: ${idea}`, "success");
      return;
    }
    const combo = pantryCombo(state.dinner.pantry);
    if (combo) {
      const pick = `Pantry combo: ${combo}`;
      update((current) => ({ ...current, dinner: { ...current.dinner, lastPick: pick, pickedAt: new Date().toISOString() } }));
      toast("No saved meals yet, so here is a combo from your pantry.", "info");
      return;
    }
    toast("Add a meal idea or a few pantry items first.", "info");
  };
  const addDinnerIdea = (value: string): boolean => {
    if (state.dinner.ideas.length >= 200) {
      toast("You have 200 meal ideas. Remove one before adding another.", "info");
      return false;
    }
    if (state.dinner.ideas.some((item) => item.toLowerCase() === value.toLowerCase())) {
      toast("That meal idea is already on the list.", "info");
      return false;
    }
    update((current) => ({ ...current, dinner: { ...current.dinner, ideas: [...current.dinner.ideas, value.slice(0, 80)] } }));
    return true;
  };
  const removeDinnerIdea = (value: string) => {
    update((current) => ({
      ...current,
      dinner: {
        ...current.dinner,
        ideas: current.dinner.ideas.filter((item) => item !== value),
        lastPick: current.dinner.lastPick === value ? null : current.dinner.lastPick,
      },
    }));
  };
  const addPantryItem = (value: string): boolean => {
    if (state.dinner.pantry.length >= 200) {
      toast("You have 200 pantry items. Remove one before adding another.", "info");
      return false;
    }
    if (state.dinner.pantry.some((item) => item.toLowerCase() === value.toLowerCase())) {
      toast("That item is already in your pantry list.", "info");
      return false;
    }
    update((current) => ({ ...current, dinner: { ...current.dinner, pantry: [...current.dinner.pantry, value.slice(0, 60)] } }));
    return true;
  };
  const removePantryItem = (value: string) => {
    update((current) => ({ ...current, dinner: { ...current.dinner, pantry: current.dinner.pantry.filter((item) => item !== value) } }));
  };

  // #6 Chore rota
  const addRoommate = (value: string): boolean => {
    if (state.rota.roommates.length >= 12) {
      toast("You can add up to 12 roommates.", "info");
      return false;
    }
    if (state.rota.roommates.some((name) => name.toLowerCase() === value.toLowerCase())) {
      toast("That roommate is already on the list.", "info");
      return false;
    }
    update((current) => ({ ...current, rota: { ...current.rota, roommates: [...current.rota.roommates, value.slice(0, 40)] } }));
    return true;
  };
  const removeRoommate = (name: string) => {
    update((current) => ({ ...current, rota: { ...current.rota, roommates: current.rota.roommates.filter((item) => item !== name) } }));
  };
  const addChore = (name: string): boolean => {
    if (state.rota.chores.length >= 60) {
      toast("You have 60 chores. Remove one before adding another.", "info");
      return false;
    }
    update((current) => ({ ...current, rota: { ...current.rota, chores: [...current.rota.chores, { id: uid("chore"), name: name.slice(0, 100) }] } }));
    return true;
  };
  const removeChore = (id: string) => {
    update((current) => {
      const chores = current.rota.chores.filter((chore) => chore.id !== id);
      const allowed = new Set(chores.map((chore) => choreCheckKey(weekStart, chore.id)));
      const checks = Object.fromEntries(Object.entries(current.rota.checks).filter(([key]) => allowed.has(key)));
      return { ...current, rota: { ...current.rota, chores, checks } };
    });
  };
  const toggleChore = (choreId: string) => {
    update((current) => {
      const key = choreCheckKey(weekStart, choreId);
      const checks: Record<string, boolean> = {};
      for (const [entryKey, value] of Object.entries(current.rota.checks)) {
        if (entryKey.startsWith(`${weekStart}:`)) checks[entryKey] = value;
      }
      checks[key] = !checks[key];
      return { ...current, rota: { ...current.rota, checks } };
    });
  };

  // #8 Sick day
  const setSickField = (field: "studentName" | "courseName" | "professorName" | "classTime" | "extraNote", value: string) => {
    const limits = { studentName: 80, courseName: 100, professorName: 80, classTime: 60, extraNote: 500 } as const;
    update((current) => ({ ...current, sick: { ...current.sick, [field]: value.slice(0, limits[field]) } }));
  };
  const toggleCatchUp = (id: string) => {
    update((current) => ({ ...current, sick: { ...current.sick, catchUp: current.sick.catchUp.map((item) => (item.id === id ? { ...item, done: !item.done } : item)) } }));
  };
  const addCatchUp = (name: string): boolean => {
    if (state.sick.catchUp.length >= 60) {
      toast("You have 60 catch-up items. Remove one before adding another.", "info");
      return false;
    }
    update((current) => ({ ...current, sick: { ...current.sick, catchUp: [...current.sick.catchUp, { id: uid("catchup"), name: name.slice(0, 160), done: false }] } }));
    return true;
  };
  const removeCatchUp = (id: string) => {
    update((current) => ({ ...current, sick: { ...current.sick, catchUp: current.sick.catchUp.filter((item) => item.id !== id) } }));
  };
  const copySickEmail = async () => {
    const ok = await copyToClipboard(`${sickDraft.subject}\n\n${sickDraft.body}`);
    toast(ok ? "Absence email copied. Add your professor's address and send it yourself." : "Could not copy automatically. Select the draft text and copy it.", ok ? "success" : "info");
  };
  const openEmailDraft = () => {
    window.location.href = `mailto:?subject=${encodeURIComponent(sickDraft.subject)}&body=${encodeURIComponent(sickDraft.body)}`;
  };

  // #10 Monthly adulting checkup
  const toggleAdulting = (id: string) => {
    update((current) => {
      const next = toggleCheckForMonth(current.adulting, id, currentMonth);
      const complete = next.items.length > 0 && next.items.every((item) => next.checks[item.id]);
      return { ...current, adulting: { ...next, lastCompletedMonth: complete ? currentMonth : next.lastCompletedMonth } };
    });
  };
  const setAdultingNote = (id: string, note: string) => {
    update((current) => {
      const notes = { ...current.adulting.notes };
      const clean = note.slice(0, 200);
      if (clean.trim()) notes[id] = clean;
      else delete notes[id];
      return { ...current, adulting: { ...current.adulting, notes } };
    });
  };
  const addAdultingItem = (name: string): boolean => {
    if (state.adulting.items.length >= 30) {
      toast("You have 30 checkup items. Remove one before adding another.", "info");
      return false;
    }
    update((current) => ({ ...current, adulting: { ...current.adulting, items: [...current.adulting.items, { id: uid("adulting"), name: name.slice(0, 120) }] } }));
    return true;
  };
  const removeAdultingItem = (id: string) => {
    update((current) => {
      const items = current.adulting.items.filter((item) => item.id !== id);
      const ids = new Set(items.map((item) => item.id));
      const notes: Record<string, string> = {};
      for (const [key, note] of Object.entries(current.adulting.notes)) {
        if (ids.has(key)) notes[key] = note;
      }
      return { ...current, adulting: { ...current.adulting, items, checks: pruneChecks(current.adulting.checks, [...ids]), notes } };
    });
  };

  // #12 Packing
  const togglePacking = (id: string) => {
    update((current) => ({ ...current, packing: { ...current.packing, checks: { ...current.packing.checks, [id]: !current.packing.checks[id] } } }));
  };
  const addPacking = (name: string): boolean => {
    if (state.packing.items.length >= 80) {
      toast("You have 80 packing items. Remove one before adding another.", "info");
      return false;
    }
    update((current) => ({ ...current, packing: { ...current.packing, items: [...current.packing.items, { id: uid("packing"), name: name.slice(0, 120) }] } }));
    return true;
  };
  const removePacking = (id: string) => {
    update((current) => {
      const items = current.packing.items.filter((item) => item.id !== id);
      return { ...current, packing: { ...current.packing, items, checks: pruneChecks(current.packing.checks, items.map((item) => item.id)) } };
    });
  };
  const resetPacking = () => {
    update((current) => ({ ...current, packing: { ...current.packing, checks: {} } }));
    toast("Packing checks cleared. Your item list is still here.", "info");
  };

  // #13 Move-in / move-out
  const toggleMove = (id: string) => {
    update((current) => {
      const key = moveMode === "in" ? "checksIn" : "checksOut";
      const group = current.move[key];
      return { ...current, move: { ...current.move, [key]: { ...group, [id]: !group[id] } } };
    });
  };
  const addMoveItem = (name: string, category: string): boolean => {
    if (state.move.items.length >= 150) {
      toast("You have 150 move items. Remove one before adding another.", "info");
      return false;
    }
    update((current) => ({
      ...current,
      move: { ...current.move, items: [...current.move.items, { id: uid("move"), name: name.slice(0, 120), category: category.slice(0, 30) || "Other" }] },
    }));
    return true;
  };
  const removeMoveItem = (id: string) => {
    update((current) => {
      const items = current.move.items.filter((item) => item.id !== id);
      const ids = items.map((item) => item.id);
      return {
        ...current,
        move: { ...current.move, items, checksIn: pruneChecks(current.move.checksIn, ids), checksOut: pruneChecks(current.move.checksOut, ids) },
      };
    });
  };
  const resetMoveChecks = () => {
    update((current) => ({ ...current, move: { ...current.move, [moveMode === "in" ? "checksIn" : "checksOut"]: {} } }));
    toast(moveMode === "in" ? "Move-in checks cleared." : "Move-out checks cleared.", "info");
  };

  // #14 First week
  const toggleFirstWeek = (id: string) => {
    update((current) => ({ ...current, firstWeek: { ...current.firstWeek, checks: { ...current.firstWeek.checks, [id]: !current.firstWeek.checks[id] } } }));
  };
  const addFirstWeek = (name: string): boolean => {
    if (state.firstWeek.items.length >= 60) {
      toast("You have 60 first-week items. Remove one before adding another.", "info");
      return false;
    }
    update((current) => ({ ...current, firstWeek: { ...current.firstWeek, items: [...current.firstWeek.items, { id: uid("week"), name: name.slice(0, 120) }] } }));
    return true;
  };
  const removeFirstWeek = (id: string) => {
    update((current) => {
      const items = current.firstWeek.items.filter((item) => item.id !== id);
      return { ...current, firstWeek: { ...current.firstWeek, items, checks: pruneChecks(current.firstWeek.checks, items.map((item) => item.id)) } };
    });
  };
  const startNewSemester = () => {
    update((current) => ({ ...current, firstWeek: { ...current.firstWeek, checks: {}, items: defaultFirstWeekItems() } }));
    setConfirmNewSemester(false);
    toast("Fresh first-week checklist ready. Custom items were reset to the starter list.", "success");
  };

  /* ------------------------------- Render ----------------------------- */

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Daily"
        title="Daily life."
        description="Small routines that make college days easier: leave on time, remember your meds, use up leftovers, share chores, and reset each week. Everything saves to your account."
        actions={<SaveStatus saving={saving} error={saveError} />}
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Daily life sections" />
      </div>

      {/* ============================ MORNING ============================ */}
      {tab === "morning" && (
        <div className="space-y-5">
          {/* #1 Leave by */}
          <LeaveByCard
            prepMinutes={state.prepMinutes}
            walkMinutes={state.walkMinutes}
            onPrepChange={(value) => setLeaveMinutes("prepMinutes", value)}
            onWalkChange={(value) => setLeaveMinutes("walkMinutes", value)}
          />

          <div className="grid gap-5 lg:grid-cols-2">
            {/* #2 Morning launch checklist */}
            <Card className="p-5 sm:p-6">
              <CardHeading
                label="Morning launch checklist"
                title="Get out the door in one piece."
                description="Shower, meds, bag, keys, charger. Checks reset each morning, so you can start clean."
                icon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
              />
              <ProgressLine done={morningProgress.done} total={morningProgress.total} label="Packed and ready" />
              {state.morning.items.length === 0 ? (
                <p className="mt-3 text-sm leading-relaxed text-muted">No items yet. Add one like “Bag” or “Keys” below.</p>
              ) : (
                <ul className="mt-2 divide-y divide-line/70">
                  {state.morning.items.map((item) => (
                    <CheckRow
                      key={item.id}
                      checked={Boolean(morningChecks[item.id])}
                      label={item.name}
                      onToggle={() => toggleMorning(item.id)}
                      onRemove={() => removeMorning(item.id)}
                    />
                  ))}
                </ul>
              )}
              <div className="mt-3">
                <AddForm label="Add a morning item" placeholder="e.g. Water bottle" maxLength={60} onAdd={addMorning} />
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                {morningProgress.total > 0 && morningProgress.done === morningProgress.total
                  ? "All set. You can head out without the usual double-check."
                  : "A check mark only counts for today."}
              </p>
            </Card>

            {/* #9 Medication and refill reminders */}
            <Card className="p-5 sm:p-6">
              <CardHeading
                label="Medication reminders"
                title="Meds and refills, without the mental load."
                description="Add what you take and when. “Taken” resets each day; refill dates warn you a week ahead."
                icon={<PillIcon className="h-4 w-4" aria-hidden="true" />}
              />
              {medsSorted.length === 0 ? (
                <p className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-sm leading-relaxed text-muted">
                  No reminders yet. Add a medicine, your dose, and a usual time. Only you can see this list.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-line/70">
                  {medsSorted.map((med) => {
                    const taken = Boolean(medChecks[med.id]);
                    const refill = med.refillDate ? refillStatus(med.refillDate, todayKey) : null;
                    const timeLabel = parseClockMinutes(med.time) !== null ? formatMinutesAsTime(parseClockMinutes(med.time) ?? 0) : "Any time";
                    return (
                      <li key={med.id} className="flex items-start gap-2 py-2.5">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                          <input
                            type="checkbox"
                            checked={taken}
                            onChange={() => toggleMed(med.id)}
                            aria-label={`Mark ${med.name} as taken today`}
                            className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[rgb(var(--primary))]"
                          />
                          <span className="min-w-0">
                            <span className={cn("block text-sm font-semibold text-ink", taken && "text-muted line-through")}>
                              {med.name}
                              {med.dose && <span className="font-normal text-muted"> · {med.dose}</span>}
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                              <span>{timeLabel}</span>
                              {taken && <span>· Taken today</span>}
                              {refill && <Pill tone={refill.overdue ? "danger" : refill.dueSoon ? "lemon" : "default"}>{refill.label}</Pill>}
                            </span>
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => removeMed(med.id)}
                          className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                          aria-label={`Remove ${med.name}`}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <MedForm onAdd={addMed} />
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Blue Book does not send medical alerts. Use your phone alarm for doses you cannot miss, and ask a pharmacist for refill advice.
              </p>
            </Card>
          </div>

          {/* #11 Homesickness check-in */}
          <Card className="p-5 sm:p-6">
            <CardHeading
              label="Call home check-in"
              title="A gentle nudge to call someone you miss."
              description="Add the people you want to keep close. Blue Book tracks when you last called and highlights who is due."
              icon={<Heart className="h-4 w-4" aria-hidden="true" />}
            />
            {overdueContacts.length > 0 && (
              <InlineNotice tone="info" className="mt-4">
                <strong className="font-semibold">Call someone today:</strong> {overdueContacts.map((row) => row.contact.name).join(", ")}. A five-minute call counts.
              </InlineNotice>
            )}
            {contactRows.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-sm leading-relaxed text-muted">
                No one on your call list yet. Add a parent, sibling, grandparent, or old friend. Homesickness is normal in a new place, and small check-ins help.
              </p>
            ) : (
              <ul className="mt-3 grid gap-3 lg:grid-cols-2">
                {contactRows.map(({ contact, status }) => (
                  <li
                    key={contact.id}
                    className={cn(
                      "flex flex-wrap items-start gap-3 rounded-2xl border p-3.5",
                      status.overdue ? "border-lemon bg-lemon/[0.12]" : "border-line bg-paper/30",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">
                        <span className="truncate">{contact.name}</span>
                        {contact.relationship && <span className="font-normal text-muted">· {contact.relationship}</span>}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                        <Pill tone={status.overdue ? "lemon" : "success"}>{status.label}</Pill>
                        <span>Every {contact.cadenceDays} day{contact.cadenceDays === 1 ? "" : "s"}</span>
                        <span>· {contact.lastCalled ? `Last call ${formatDate(`${contact.lastCalled}T12:00:00`)}` : "No call logged"}</span>
                      </p>
                      {contact.phone && (
                        <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted">
                          <Phone className="h-3 w-3" aria-hidden="true" />
                          <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} className="link">{contact.phone}</a>
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button size="sm" variant={status.overdue ? "primary" : "secondary"} onClick={() => markCalled(contact.id, contact.name)}>
                        Mark called
                      </Button>
                      <button
                        type="button"
                        onClick={() => removeContact(contact.id)}
                        className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                        aria-label={`Remove ${contact.name}`}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <ContactForm onAdd={addContact} />
          </Card>
        </div>
      )}

      {/* =========================== HOME & FOOD ========================= */}
      {tab === "home" && (
        <div className="space-y-5">
          {/* #3 Laundry timer */}
          <LaundryCard
            laundry={state.laundry}
            onUpdate={(next) => update((current) => ({ ...current, laundry: next }))}
            toast={toast}
          />

          <div className="grid gap-5 lg:grid-cols-2">
            {/* #4 Leftovers tracker */}
            <Card className="p-5 sm:p-6">
              <CardHeading
                label="Fridge leftovers"
                title="Eat this first."
                description="Track what is in the fridge and when to eat it. The soonest date moves to the top."
                icon={<Utensils className="h-4 w-4" aria-hidden="true" />}
              />
              <LeftoverForm onAdd={addLeftover} />
              {activeLeftovers.length === 0 ? (
                <p className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-sm leading-relaxed text-muted">
                  Nothing on the leftovers list. After you cook, add the dish and an eat-by date so it does not get lost at the back of the fridge.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {activeLeftovers.map((item, index) => {
                    const status = leftoverStatus(item.eatBy, todayKey);
                    const isFirst = index === 0;
                    return (
                      <li
                        key={item.id}
                        className={cn(
                          "flex flex-wrap items-start gap-3 rounded-2xl border p-3.5",
                          isFirst ? (status.expired ? "border-danger/40 bg-danger/[0.05]" : "border-success/40 bg-success/[0.06]") : "border-line bg-paper/30",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">
                            <span className="min-w-0 break-words">{item.name}</span>
                            {isFirst && <Pill tone={status.expired ? "danger" : "success"}>Eat this first</Pill>}
                          </p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                            <Pill tone={status.tone === "danger" ? "danger" : status.tone === "warning" ? "lemon" : "default"}>{status.label}</Pill>
                            <span>Stored {formatDate(`${item.storedOn}T12:00:00`)}</span>
                            <span>· Eat by {formatDate(`${item.eatBy}T12:00:00`)}</span>
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => eatLeftover(item.id)}>Ate it</Button>
                          <button
                            type="button"
                            onClick={() => removeLeftover(item.id)}
                            className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                            aria-label={`Remove ${item.name}`}
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="mt-3 text-[11px] leading-relaxed text-muted">
                Eat-by dates are a personal reminder, not a food-safety rule. When in doubt, throw it out.
              </p>
            </Card>

            {/* #5 Dinner picker */}
            <Card className="p-5 sm:p-6">
              <CardHeading
                label="Dinner picker"
                title="What’s for dinner? Let the app choose."
                description="Save meals you can make, list what is in your pantry, and tap once when you cannot decide."
                icon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
              />
              <div className="mt-4 rounded-2xl border border-primary/20 bg-primary/[0.05] p-4">
                <p className="section-label">Tonight’s pick</p>
                <p className="mt-1 break-words font-display text-2xl leading-tight text-ink">
                  {state.dinner.lastPick ?? "Nothing picked yet."}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button icon={<Utensils className="h-4 w-4" aria-hidden="true" />} onClick={pickTonight}>Pick dinner</Button>
                  {state.dinner.lastPick && state.dinner.pickedAt && (
                    <span className="text-[11px] text-muted">Picked at {formatTime(state.dinner.pickedAt)}</span>
                  )}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  {state.dinner.ideas.length > 0
                    ? "The picker rotates through your meal ideas and avoids repeating the last one."
                    : state.dinner.pantry.length > 0
                      ? "No meal ideas saved, so the picker makes a combo from up to three pantry items."
                      : "Add a meal idea below, or add pantry items to get a combo."}
                </p>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <StringListEditor
                  title="Meal ideas"
                  hint="Meals you can make with what you usually have."
                  items={state.dinner.ideas}
                  placeholder="e.g. Tacos"
                  emptyText="No meal ideas yet."
                  onAdd={addDinnerIdea}
                  onRemove={removeDinnerIdea}
                />
                <StringListEditor
                  title="In the pantry"
                  hint="Ingredients on hand. Used for combos when meal ideas run out."
                  items={state.dinner.pantry}
                  placeholder="e.g. Rice"
                  emptyText="No pantry items listed yet."
                  onAdd={addPantryItem}
                  onRemove={removePantryItem}
                />
              </div>
            </Card>
          </div>

          {/* #6 Roommate chore rota */}
          <Card className="p-5 sm:p-6">
            <CardHeading
              label="Roommate chore rota"
              title="Chores trade hands every Monday."
              description="Add your roommates and the chores. Blue Book rotates who owns each chore each week so no one has to nag."
              icon={<Users className="h-4 w-4" aria-hidden="true" />}
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Pill tone="primary">Week of {formatDate(`${weekStart}T12:00:00`)}</Pill>
              <Pill tone={state.rota.checks[choreCheckKey(weekStart, state.rota.chores[0]?.id ?? "")] ? "success" : "default"}>
                {state.rota.chores.filter((chore) => state.rota.checks[choreCheckKey(weekStart, chore.id)]).length} of {state.rota.chores.length} done this week
              </Pill>
            </div>
            <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
              <div className="space-y-4">
                <StringListEditor
                  title="Roommates"
                  hint="Include yourself. Order sets the rotation."
                  items={state.rota.roommates}
                  placeholder="Roommate name"
                  emptyText="Add at least one person first."
                  addLabel="Add"
                  maxLength={40}
                  onAdd={addRoommate}
                  onRemove={removeRoommate}
                />
                <div>
                  <p className="section-label">How the rota works</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Each Monday, every chore moves to the next roommate in the list. With {state.rota.roommates.length || "no"} roommate{state.rota.roommates.length === 1 ? "" : "s"}, a chore cycles through everyone in {Math.max(1, state.rota.roommates.length)} week{state.rota.roommates.length === 1 ? "" : "s"}. Check-offs start fresh each week.
                  </p>
                </div>
              </div>
              <div>
                {state.rota.chores.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-sm text-muted">No chores yet. Add one below, like “Take out trash”.</p>
                ) : (
                  <ul className="divide-y divide-line/70">
                    {state.rota.chores.map((chore, index) => {
                      const ownerIndex = rotaOwner(index, state.rota.roommates.length, weekStart);
                      const owner = ownerIndex >= 0 ? state.rota.roommates[ownerIndex] : "Unassigned";
                      const done = Boolean(state.rota.checks[choreCheckKey(weekStart, chore.id)]);
                      return (
                        <li key={chore.id} className="flex items-start gap-2 py-2.5">
                          <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                            <input
                              type="checkbox"
                              checked={done}
                              onChange={() => toggleChore(chore.id)}
                              aria-label={`Mark ${chore.name} done this week`}
                              className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[rgb(var(--primary))]"
                            />
                            <span className="min-w-0">
                              <span className={cn("block text-sm font-semibold text-ink", done && "text-muted line-through")}>{chore.name}</span>
                              <span className="mt-0.5 block text-xs text-muted">
                                This week: <strong className={cn("font-semibold", ownerIndex >= 0 ? "text-ink" : "text-danger")}>{owner}</strong>
                                {ownerIndex >= 0 && owner.toLowerCase() === "you" && " (your turn)"}
                              </span>
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() => removeChore(chore.id)}
                            className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                            aria-label={`Remove ${chore.name}`}
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="mt-3">
                  <AddForm label="Add a chore" placeholder="e.g. Clean the kitchen" maxLength={100} buttonLabel="Add chore" onAdd={addChore} />
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* ============================ CHECKUPS =========================== */}
      {tab === "care" && (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* #8 Sick-day card */}
          <Card className="p-5 sm:p-6 lg:col-span-7">
            <CardHeading
              label="Sick-day card"
              title="Take the day off and stay caught up."
              description="Fill in your class details, copy a short email to your professor, and work through the catch-up list."
              icon={<Stethoscope className="h-4 w-4" aria-hidden="true" />}
            />
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label="Your name" htmlFor="sick-student">
                <Input
                  id="sick-student"
                  value={state.sick.studentName}
                  onChange={(event) => setSickField("studentName", event.target.value)}
                  placeholder="e.g. Alex Rivera"
                  maxLength={80}
                />
              </Field>
              <Field label="Course" htmlFor="sick-course">
                <Input
                  id="sick-course"
                  value={state.sick.courseName}
                  onChange={(event) => setSickField("courseName", event.target.value)}
                  placeholder="e.g. CHEM 101"
                  maxLength={100}
                />
              </Field>
              <Field label="Professor (optional)" htmlFor="sick-prof">
                <Input
                  id="sick-prof"
                  value={state.sick.professorName}
                  onChange={(event) => setSickField("professorName", event.target.value)}
                  placeholder="e.g. Dr. Chen"
                  maxLength={80}
                />
              </Field>
              <Field label="Class time (optional)" htmlFor="sick-time">
                <Input
                  id="sick-time"
                  value={state.sick.classTime}
                  onChange={(event) => setSickField("classTime", event.target.value)}
                  placeholder="e.g. Tue/Thu 10:00 AM"
                  maxLength={60}
                />
              </Field>
            </div>
            <Field
              label="Anything to add to the email? (optional)"
              htmlFor="sick-note"
              className="mt-3"
              hint="For example, a question about a missed quiz. Keep health details private."
            >
              <Input
                id="sick-note"
                value={state.sick.extraNote}
                onChange={(event) => setSickField("extraNote", event.target.value)}
                placeholder="e.g. Is it okay if I take the quiz on Friday?"
                maxLength={500}
              />
            </Field>

            <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="section-label">Email draft</p>
                <Pill tone="default">Updates as you type</Pill>
              </div>
              <p className="mt-2 text-sm font-bold text-ink">{sickDraft.subject}</p>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">{sickDraft.body}</p>
              <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
                <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => void copySickEmail()}>
                  Copy email
                </Button>
                <Button size="sm" variant="secondary" icon={<Mail className="h-3.5 w-3.5" aria-hidden="true" />} onClick={openEmailDraft}>
                  Open in email app
                </Button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Blue Book never sends email for you. Add your professor’s address in your email app, read the draft, then send it yourself.
              </p>
            </div>

            <div className="mt-5">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-ink">Catch-up list</h3>
                  <p className="mt-0.5 text-xs text-muted">Pick one small step when you feel better. Do not try to do it all at once.</p>
                </div>
                <Pill tone={state.sick.catchUp.length > 0 && catchUpDone === state.sick.catchUp.length ? "success" : "default"}>
                  {catchUpDone} of {state.sick.catchUp.length} done
                </Pill>
              </div>
              <ProgressLine done={catchUpDone} total={state.sick.catchUp.length} label="Catching up" />
              {state.sick.catchUp.length === 0 ? (
                <p className="mt-3 text-sm text-muted">No catch-up steps yet. Add one below.</p>
              ) : (
                <ul className="mt-2 divide-y divide-line/70">
                  {state.sick.catchUp.map((item) => (
                    <CheckRow
                      key={item.id}
                      checked={item.done}
                      label={item.name}
                      onToggle={() => toggleCatchUp(item.id)}
                      onRemove={() => removeCatchUp(item.id)}
                    />
                  ))}
                </ul>
              )}
              <div className="mt-3">
                <AddForm label="Add a catch-up step" placeholder="e.g. Email my lab partner" maxLength={160} onAdd={addCatchUp} />
              </div>
            </div>
          </Card>

          {/* #10 Monthly adulting checkup */}
          <Card className="p-5 sm:p-6 lg:col-span-5">
            <CardHeading
              label="Monthly adulting checkup"
              title="One short check-in a month."
              description="Rent, bills, insurance, appointments. Checks reset when a new month starts. Notes stay private in your account."
              icon={<CalendarDays className="h-4 w-4" aria-hidden="true" />}
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Pill tone="primary">{monthLabel(currentMonth)}</Pill>
              <Pill tone={state.adulting.lastCompletedMonth ? "success" : "default"}>
                Last finished: {state.adulting.lastCompletedMonth ? monthLabel(state.adulting.lastCompletedMonth) : "Not yet"}
              </Pill>
            </div>
            <ProgressLine done={adultingProgress.done} total={adultingProgress.total} label="This month’s checkup" />
            {adultingDoneThisMonth && (
              <InlineNotice tone="success" className="mt-3">
                <strong className="font-semibold">This month is handled.</strong> Come back next month for a fresh list.
              </InlineNotice>
            )}
            {state.adulting.items.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No checkup items yet. Add one below, like “Rent”.</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {state.adulting.items.map((item) => {
                  const checked = Boolean(adultingChecks[item.id]);
                  const noteId = `adulting-note-${item.id}`;
                  return (
                    <li key={item.id} className="rounded-2xl border border-line bg-paper/30 p-3">
                      <div className="flex items-start gap-2">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 text-sm">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAdulting(item.id)}
                            className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[rgb(var(--primary))]"
                          />
                          <span className={cn("min-w-0 break-words font-semibold text-ink", checked && "text-muted line-through")}>{item.name}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => removeAdultingItem(item.id)}
                          className="btn-icon h-7 w-7 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                          aria-label={`Remove ${item.name}`}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <label htmlFor={noteId} className="sr-only">Note for {item.name}</label>
                      <Input
                        id={noteId}
                        value={state.adulting.notes[item.id] ?? ""}
                        onChange={(event) => setAdultingNote(item.id, event.target.value)}
                        placeholder="Optional note, e.g. paid on the 1st"
                        maxLength={200}
                        className="mt-2 !py-1.5 !text-xs"
                      />
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="mt-3">
              <AddForm label="Add a monthly item" placeholder="e.g. Bus pass" maxLength={120} onAdd={addAdultingItem} />
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">
              This checklist helps you remember tasks. It does not pay bills or send reminders. Set due dates in your phone calendar for anything with a late fee.
            </p>
          </Card>
        </div>
      )}

      {/* ============================== LISTS ============================ */}
      {tab === "lists" && (
        <div className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-2">
            {/* #12 Weekend packing list */}
            <Card className="p-5 sm:p-6">
              <CardHeading
                label="Weekend trip packing"
                title="Pack once, then reuse the list."
                description="For a weekend home or a short trip. Check things off as they go in your bag."
                icon={<MapPin className="h-4 w-4" aria-hidden="true" />}
              />
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field label="Trip name" htmlFor="packing-trip">
                  <Input
                    id="packing-trip"
                    value={state.packing.tripName}
                    onChange={(event) => update((current) => ({ ...current, packing: { ...current.packing, tripName: event.target.value.slice(0, 80) } }))}
                    placeholder="e.g. Home for the weekend"
                    maxLength={80}
                  />
                </Field>
                <Field label="Trip date" htmlFor="packing-date">
                  <Input
                    id="packing-date"
                    type="date"
                    value={state.packing.tripDate}
                    onChange={(event) => update((current) => ({ ...current, packing: { ...current.packing, tripDate: /^\d{4}-\d{2}-\d{2}$/.test(event.target.value) ? event.target.value : "" } }))}
                  />
                </Field>
              </div>
              <ProgressLine done={packingProgress.done} total={packingProgress.total} label="Packed" />
              {state.packing.items.length === 0 ? (
                <p className="mt-3 text-sm text-muted">No packing items yet. Add one below, like “Charger”.</p>
              ) : (
                <ul className="mt-2 divide-y divide-line/70">
                  {state.packing.items.map((item) => (
                    <CheckRow
                      key={item.id}
                      checked={Boolean(state.packing.checks[item.id])}
                      label={item.name}
                      onToggle={() => togglePacking(item.id)}
                      onRemove={() => removePacking(item.id)}
                    />
                  ))}
                </ul>
              )}
              <div className="mt-3">
                <AddForm label="Add a packing item" placeholder="e.g. Rain jacket" maxLength={120} onAdd={addPacking} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                <Button size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />} onClick={resetPacking}>
                  Clear checks for the next trip
                </Button>
                {state.packing.tripDate && (
                  <span className="text-[11px] text-muted">Trip date: {formatDate(`${state.packing.tripDate}T12:00:00`)}</span>
                )}
              </div>
            </Card>

            {/* #14 First-week checklist */}
            <Card className="p-5 sm:p-6">
              <CardHeading
                label="First week of the semester"
                title="Start the term calm."
                description="Books, passwords, classrooms, syllabi, one club. Check items off during the first week."
                icon={<ListChecks className="h-4 w-4" aria-hidden="true" />}
              />
              <Field label="Semester label (optional)" htmlFor="first-week-label" className="mt-4">
                <Input
                  id="first-week-label"
                  value={state.firstWeek.label}
                  onChange={(event) => update((current) => ({ ...current, firstWeek: { ...current.firstWeek, label: event.target.value.slice(0, 60) } }))}
                  placeholder="e.g. Spring 2027"
                  maxLength={60}
                />
              </Field>
              <ProgressLine done={firstWeekProgress.done} total={firstWeekProgress.total} label="First-week tasks" />
              {state.firstWeek.items.length === 0 ? (
                <p className="mt-3 text-sm text-muted">No tasks yet. Add one below, or start a new semester to restore the starter list.</p>
              ) : (
                <ul className="mt-2 divide-y divide-line/70">
                  {state.firstWeek.items.map((item) => (
                    <CheckRow
                      key={item.id}
                      checked={Boolean(state.firstWeek.checks[item.id])}
                      label={item.name}
                      onToggle={() => toggleFirstWeek(item.id)}
                      onRemove={() => removeFirstWeek(item.id)}
                    />
                  ))}
                </ul>
              )}
              {firstWeekProgress.total > 0 && firstWeekProgress.done === firstWeekProgress.total && (
                <InlineNotice tone="success" className="mt-3">
                  <strong className="font-semibold">First week sorted.</strong> You can start the semester without the usual scramble.
                </InlineNotice>
              )}
              <div className="mt-3">
                <AddForm label="Add a first-week task" placeholder="e.g. Get my student ID" maxLength={120} onAdd={addFirstWeek} />
              </div>
              <div className="mt-3 border-t border-line pt-3">
                <Button size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => setConfirmNewSemester(true)}>
                  Start a new semester
                </Button>
              </div>
            </Card>
          </div>

          {/* #13 Move-in and move-out checklists */}
          <Card className="p-5 sm:p-6">
            <CardHeading
              label="Move-in & move-out checklists"
              title="One dorm item list, two checklists."
              description="Same items for both days. Check things off as they go into the room, then start fresh when you pack up."
              icon={<Home className="h-4 w-4" aria-hidden="true" />}
            />
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-full border border-line bg-surface p-1" role="group" aria-label="Choose move-in or move-out checklist">
                <button
                  type="button"
                  aria-pressed={moveMode === "in"}
                  onClick={() => setMoveMode("in")}
                  className={cn("rounded-full px-3.5 py-1.5 text-xs font-semibold transition", moveMode === "in" ? "bg-ink text-paper" : "text-muted hover:text-ink")}
                >
                  Move-in
                </button>
                <button
                  type="button"
                  aria-pressed={moveMode === "out"}
                  onClick={() => setMoveMode("out")}
                  className={cn("rounded-full px-3.5 py-1.5 text-xs font-semibold transition", moveMode === "out" ? "bg-ink text-paper" : "text-muted hover:text-ink")}
                >
                  Move-out
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone={moveProgress.percent === 100 && moveProgress.total > 0 ? "success" : "default"}>
                  {moveMode === "in" ? "Move-in" : "Move-out"}: {moveProgress.done} of {moveProgress.total}
                </Pill>
                <Button size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />} onClick={resetMoveChecks}>
                  Clear {moveMode === "in" ? "move-in" : "move-out"} checks
                </Button>
              </div>
            </div>
            <ProgressLine done={moveProgress.done} total={moveProgress.total} label={moveMode === "in" ? "Packed into the room" : "Packed out of the room"} />
            {moveGroups.length === 0 ? (
              <p className="mt-3 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-sm text-muted">
                No dorm items yet. Add one below, like “Sheets” in Bedding.
              </p>
            ) : (
              <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
                {moveGroups.map((group) => (
                  <div key={group.category}>
                    <h3 className="section-label border-b border-line pb-1.5">{group.category}</h3>
                    <ul className="divide-y divide-line/70">
                      {group.items.map((item) => (
                        <CheckRow
                          key={item.id}
                          checked={Boolean(moveChecks[item.id])}
                          label={item.name}
                          onToggle={() => toggleMove(item.id)}
                          onRemove={() => removeMoveItem(item.id)}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
            <MoveAddForm onAdd={addMoveItem} />
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              Move-in and move-out keep separate check marks over the same item list, so you do not have to type your packing list twice.
            </p>
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={confirmNewSemester}
        onClose={() => setConfirmNewSemester(false)}
        onConfirm={startNewSemester}
        title="Start a new semester?"
        confirmLabel="Start fresh"
        tone="primary"
      >
        <p>This clears every check mark and puts the first-week list back to the starter tasks. Your semester label stays as it is.</p>
      </ConfirmDialog>
    </div>
  );
}
