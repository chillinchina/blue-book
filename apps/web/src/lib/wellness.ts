/* Pure helpers for the Wellness page. No DOM and no network here. */

import { addDaysToKey, dateKeyLocal, dateKeyToDay, weekStartKey } from "./collegeTools";
import { uid } from "./utils";

/* ------------------------------- Limits ------------------------------- */

export const MAX_MOODS = 400;
export const MAX_WORKOUT_LOGS = 300;
export const MAX_SYMPTOMS = 200;
export const MAX_FOOD_RESOURCES = 100;
export const MAX_CLINICS = 20;
export const MAX_JOIN_IDEAS = 100;
export const MAX_SAFETY_LOGS = 50;
export const MAX_WIND_DOWN_NIGHTS = 40;

/* -------------------------------- Types ------------------------------- */

export interface MoodEntry {
  id: string;
  date: string;
  mood: number; // 1-5
  energy: number; // 1-5
  note: string;
}

export interface CounselingInfo {
  name: string;
  phone: string;
  hours: string;
  location: string;
  afterHours: string;
}

export interface WorkoutLog {
  id: string;
  date: string;
  routineId: string;
  routineName: string;
  minutes: number;
}

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface WindDownState {
  bedtime: string;
  wakeTime: string;
  curfewMin: number;
  checklist: ChecklistItem[];
  /** date key -> checked item ids for that night */
  nights: Record<string, string[]>;
}

export interface SymptomEntry {
  id: string;
  date: string;
  symptom: string;
  severity: number; // 1-5
  note: string;
}

export interface SickState {
  course: string;
  professor: string;
  date: string;
  reason: string;
  catchup: ChecklistItem[];
}

export interface FoodResource {
  id: string;
  name: string;
  offers: string;
  location: string;
  hours: string;
  phone: string;
  notes: string;
}

export interface Clinic {
  id: string;
  name: string;
  phone: string;
  address: string;
  hours: string;
  afterHours: string;
}

export interface InsuranceInfo {
  provider: string;
  memberId: string;
  groupNumber: string;
  policyHolder: string;
  phone: string;
  pharmacy: string;
}

export interface EmergencyContact {
  name: string;
  phone: string;
  relation: string;
}

export interface NudgeSettings {
  enabled: boolean;
  eyesMin: number;
  moveMin: number;
  waterMin: number;
}

export interface JoinIdea {
  id: string;
  name: string;
  category: string;
  link: string;
  doneWeek: string;
  triedCount: number;
  lastTriedAt: string;
}

export interface SafetyLog {
  id: string;
  destination: string;
  date: string;
  returnedAt: string;
  minutesLate: number;
}

export interface SafetyState {
  buddyName: string;
  buddyPhone: string;
  destination: string;
  until: string; // ISO
  active: boolean;
  startedAt: string; // ISO
  checklist: Record<string, boolean>;
  logs: SafetyLog[];
}

export interface WellnessState {
  moods: MoodEntry[];
  sos: { counseling: CounselingInfo };
  workouts: WorkoutLog[];
  windDown: WindDownState;
  sick: SickState;
  symptoms: SymptomEntry[];
  foodResources: FoodResource[];
  clinics: Clinic[];
  insurance: InsuranceInfo;
  emergency: EmergencyContact;
  nudges: NudgeSettings;
  join: { ideas: JoinIdea[] };
  safety: SafetyState;
}

/* ------------------------------ Constants ----------------------------- */

export const MOOD_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: "Very low" },
  { value: 2, label: "Low" },
  { value: 3, label: "Okay" },
  { value: 4, label: "Good" },
  { value: 5, label: "Great" },
];

export function moodLabel(value: number): string {
  return MOOD_OPTIONS.find((item) => item.value === value)?.label ?? "Okay";
}

export const GROUNDING_STEPS: { count: number; sense: string; prompt: string }[] = [
  { count: 5, sense: "see", prompt: "Name 5 things you can see around you. Go slowly." },
  { count: 4, sense: "touch", prompt: "Notice 4 things you can touch or feel. Your feet on the floor count." },
  { count: 3, sense: "hear", prompt: "Listen for 3 things you can hear. Inside or outside the room." },
  { count: 2, sense: "smell", prompt: "Find 2 things you can smell, or 2 smells you like." },
  { count: 1, sense: "taste", prompt: "Name 1 thing you can taste, or take one slow sip of water." },
];

export const BREATHING_PHASES: { label: string; instruction: string }[] = [
  { label: "Breathe in", instruction: "Breathe in slowly through your nose." },
  { label: "Hold", instruction: "Hold gently. Do not strain." },
  { label: "Breathe out", instruction: "Breathe out slowly through your mouth." },
  { label: "Hold", instruction: "Hold gently before the next breath." },
];

export const BREATHING_PHASE_MS = 4000;

export interface WorkoutRoutine {
  id: string;
  name: string;
  minutes: number;
  focus: string;
  steps: string[];
}

export const WORKOUT_ROUTINES: WorkoutRoutine[] = [
  {
    id: "wake-stretch",
    name: "5-minute wake-up stretch",
    minutes: 5,
    focus: "Gentle start",
    steps: [
      "Neck rolls, 20 seconds each way",
      "Shoulder rolls, 10 each way",
      "Reach up high, then fold forward and hang for 20 seconds",
      "Standing quad stretch, 20 seconds each side",
      "Torso twist, 20 seconds each side",
      "Three slow breaths in and out",
    ],
  },
  {
    id: "dorm-strength",
    name: "10-minute dorm strength",
    minutes: 10,
    focus: "No equipment",
    steps: [
      "March in place, 1 minute",
      "Bodyweight squats, 10 slow reps",
      "Wall or desk push-ups, 8 reps",
      "Glute bridges, 10 reps",
      "Plank or high plank hold, 20 seconds",
      "Rest 30 seconds",
      "Repeat the round twice",
      "Slow stretch, 1 minute",
    ],
  },
  {
    id: "desk-break",
    name: "8-minute desk break",
    minutes: 8,
    focus: "Between classes",
    steps: [
      "Walk to the window or hallway, 2 minutes",
      "Wall angels, 8 reps",
      "Standing hamstring reach, 20 seconds each side",
      "Wrist and finger stretches, 30 seconds",
      "Hip flexor stretch, 20 seconds each side",
      "Shake out your hands and roll your shoulders",
    ],
  },
  {
    id: "wind-down",
    name: "6-minute wind-down stretch",
    minutes: 6,
    focus: "Before bed",
    steps: [
      "Slow neck and shoulder rolls",
      "Child's pose, 30 seconds",
      "Seated forward fold, 30 seconds",
      "Legs up the wall or on the bed, 1 minute",
      "Box breathing, 4 rounds",
    ],
  },
];

export const NIGHT_OUT_CHECKS: { id: string; label: string }[] = [
  { id: "buddy", label: "Leave with a friend and stay with them" },
  { id: "location", label: "Share your location with someone you trust" },
  { id: "charge", label: "Charge your phone or bring a charger" },
  { id: "ride", label: "Plan your ride home before you go" },
  { id: "drink", label: "Keep your drink with you and watch it" },
  { id: "roommate", label: "Tell a roommate where you are going" },
];

export const HOMESICK_TIPS: { id: string; title: string; body: string }[] = [
  { id: "call", title: "Put a call on the calendar", body: "Pick one regular time to call home. A plan feels calmer than waiting for a bad moment. Try a short walk while you talk." },
  { id: "room", title: "Make one corner feel like yours", body: "Add a photo, a blanket, or a small light. A familiar corner gives your brain a place to land." },
  { id: "one-thing", title: "Say yes to one thing this week", body: "One club meeting, one study session, or one meal with someone new. You do not need to feel ready. Small is enough." },
  { id: "outside", title: "Walk one new block", body: "Find a coffee shop, a park, or a quiet street near campus. New places start to feel like yours after a few visits." },
  { id: "visit", title: "Plan the next visit home", body: "A date on the calendar can make the distance feel smaller. If a trip is too far or too costly, plan a video call instead." },
  { id: "notice", title: "Notice what helps", body: "After a hard hour, write one line about what made it a little easier. Call a friend, cook something, go outside. Do more of that." },
];

export const FOOD_LOOK_FOR: { title: string; detail: string }[] = [
  { title: "Campus food pantry", detail: "Often run by student affairs or a student club. Look for free groceries, canned goods, and snacks." },
  { title: "Student affairs or dean of students", detail: "Ask about emergency food funds or meal swipe help. You do not need to explain everything." },
  { title: "Community fridge or pantry", detail: "Neighborhood fridges and faith groups often post hours online or on their door." },
  { title: "SNAP office", detail: "Many college students can qualify for food benefits. Check your state SNAP office website for student rules." },
];

export const FIRST_SEMESTER_IDEAS: { name: string; category: string }[] = [
  { name: "Attend one club meeting", category: "Clubs" },
  { name: "Try a new dining hall or cafe", category: "Food" },
  { name: "Go to one campus event", category: "Events" },
  { name: "Visit a professor's office hours", category: "Study" },
  { name: "Study in a new spot on campus", category: "Study" },
  { name: "Ask a classmate to swap notes", category: "Social" },
];

/* ----------------------------- Normalizing ---------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function cleanTime(value: unknown, fallback: string): string {
  const s = typeof value === "string" ? value.trim().slice(0, 5) : "";
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : fallback;
}

function cleanDate(value: unknown, fallback: string): string {
  return typeof value === "string" && dateKeyToDay(value) !== null ? value : fallback;
}

function cleanIso(value: unknown): string {
  const raw = typeof value === "string" ? value : "";
  return raw && Number.isFinite(Date.parse(raw)) ? raw : "";
}

function defaultWindDownChecklist(): ChecklistItem[] {
  return [
    { id: "wd-phone", label: "Charge your phone across the room", done: false },
    { id: "wd-wash", label: "Wash up and brush teeth", done: false },
    { id: "wd-alarm", label: "Set your alarm", done: false },
    { id: "wd-task", label: "Write down tomorrow's top task", done: false },
    { id: "wd-breath", label: "Three slow breaths", done: false },
    { id: "wd-lights", label: "Lights out", done: false },
  ];
}

export function defaultSickChecklist(): ChecklistItem[] {
  return [
    { id: "sc-syllabus", label: "Check the syllabus for what you missed", done: false },
    { id: "sc-notes", label: "Ask a classmate for notes", done: false },
    { id: "sc-email", label: "Email the professor about the absence", done: false },
    { id: "sc-deadline", label: "Check for new deadlines", done: false },
    { id: "sc-block", label: "Add a catch-up block to your calendar", done: false },
  ];
}

function defaultJoinIdeas(): JoinIdea[] {
  return FIRST_SEMESTER_IDEAS.map((idea, index) => ({
    id: `join-seed-${index + 1}`,
    name: idea.name,
    category: idea.category,
    link: "",
    doneWeek: "",
    triedCount: 0,
    lastTriedAt: "",
  }));
}

export function initialState(): WellnessState {
  return {
    moods: [],
    sos: { counseling: { name: "", phone: "", hours: "", location: "", afterHours: "" } },
    workouts: [],
    windDown: {
      bedtime: "23:00",
      wakeTime: "07:30",
      curfewMin: 45,
      checklist: defaultWindDownChecklist(),
      nights: {},
    },
    sick: { course: "", professor: "", date: dateKeyLocal(), reason: "", catchup: defaultSickChecklist() },
    symptoms: [],
    foodResources: [],
    clinics: [],
    insurance: { provider: "", memberId: "", groupNumber: "", policyHolder: "", phone: "", pharmacy: "" },
    emergency: { name: "", phone: "", relation: "" },
    nudges: { enabled: true, eyesMin: 20, moveMin: 40, waterMin: 60 },
    join: { ideas: defaultJoinIdeas() },
    safety: { buddyName: "", buddyPhone: "", destination: "", until: "", active: false, startedAt: "", checklist: {}, logs: [] },
  };
}

function normalizeChecklist(raw: unknown, fallback: () => ChecklistItem[], max = 30): ChecklistItem[] {
  if (!Array.isArray(raw)) return fallback();
  const items: ChecklistItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const label = cleanText(entry.label, 120);
    if (!label) continue;
    let id = cleanText(entry.id, 60) || uid("item");
    if (seen.has(id)) id = uid("item");
    seen.add(id);
    items.push({ id, label, done: entry.done === true });
    if (items.length >= max) break;
  }
  return items;
}

/** Make sense of any saved value. Bad fields fall back to safe defaults. */
export function normalizeWellnessState(raw: unknown): WellnessState {
  const base = initialState();
  if (!isRecord(raw)) return base;
  const todayKey = dateKeyLocal();

  // Moods
  const moods: MoodEntry[] = [];
  const seenDates = new Set<string>();
  if (Array.isArray(raw.moods)) {
    for (const item of raw.moods) {
      if (!isRecord(item)) continue;
      const date = cleanDate(item.date, "");
      if (!date || seenDates.has(date)) continue;
      seenDates.add(date);
      moods.push({
        id: cleanText(item.id, 60) || uid("mood"),
        date,
        mood: cleanInt(item.mood, 1, 5, 3),
        energy: cleanInt(item.energy, 1, 5, 3),
        note: cleanText(item.note, 240),
      });
      if (moods.length >= MAX_MOODS) break;
    }
  }
  moods.sort((a, b) => b.date.localeCompare(a.date));

  // Counseling info
  const counselingRaw = isRecord(raw.sos) && isRecord(raw.sos.counseling) ? raw.sos.counseling : {};
  const counseling: CounselingInfo = {
    name: cleanText(counselingRaw.name, 100),
    phone: cleanText(counselingRaw.phone, 40),
    hours: cleanText(counselingRaw.hours, 100),
    location: cleanText(counselingRaw.location, 140),
    afterHours: cleanText(counselingRaw.afterHours, 100),
  };

  // Workouts
  const workouts: WorkoutLog[] = Array.isArray(raw.workouts)
    ? raw.workouts
        .filter(isRecord)
        .map((item) => ({
          id: cleanText(item.id, 60) || uid("workout"),
          date: cleanDate(item.date, todayKey),
          routineId: cleanText(item.routineId, 60) || "custom",
          routineName: cleanText(item.routineName, 100) || "Workout",
          minutes: cleanInt(item.minutes, 1, 180, 5),
        }))
        .slice(0, MAX_WORKOUT_LOGS)
    : [];

  // Wind-down
  const windRaw = isRecord(raw.windDown) ? raw.windDown : {};
  const windChecklist = normalizeChecklist(windRaw.checklist, defaultWindDownChecklist);
  const checklistIds = new Set(windChecklist.map((item) => item.id));
  const nights: Record<string, string[]> = {};
  if (isRecord(windRaw.nights)) {
    const keys = Object.keys(windRaw.nights)
      .filter((key) => dateKeyToDay(key) !== null)
      .sort()
      .reverse()
      .slice(0, MAX_WIND_DOWN_NIGHTS);
    for (const key of keys) {
      const list = windRaw.nights[key];
      if (!Array.isArray(list)) continue;
      nights[key] = Array.from(new Set(list.map(String).filter((id) => checklistIds.has(id))));
    }
  }
  const windDown: WindDownState = {
    bedtime: cleanTime(windRaw.bedtime, base.windDown.bedtime),
    wakeTime: cleanTime(windRaw.wakeTime, base.windDown.wakeTime),
    curfewMin: cleanInt(windRaw.curfewMin, 0, 240, base.windDown.curfewMin),
    checklist: windChecklist,
    nights,
  };

  // Sick day
  const sickRaw = isRecord(raw.sick) ? raw.sick : {};
  const sick: SickState = {
    course: cleanText(sickRaw.course, 100),
    professor: cleanText(sickRaw.professor, 100),
    date: cleanDate(sickRaw.date, todayKey),
    reason: cleanText(sickRaw.reason, 200),
    catchup: normalizeChecklist(sickRaw.catchup, defaultSickChecklist, 20),
  };

  // Symptoms
  const symptoms: SymptomEntry[] = Array.isArray(raw.symptoms)
    ? raw.symptoms
        .filter(isRecord)
        .map((item) => ({
          id: cleanText(item.id, 60) || uid("symptom"),
          date: cleanDate(item.date, todayKey),
          symptom: cleanText(item.symptom, 100),
          severity: cleanInt(item.severity, 1, 5, 3),
          note: cleanText(item.note, 240),
        }))
        .filter((item) => item.symptom)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, MAX_SYMPTOMS)
    : [];

  // Food resources
  const foodResources: FoodResource[] = Array.isArray(raw.foodResources)
    ? raw.foodResources
        .filter(isRecord)
        .map((item) => ({
          id: cleanText(item.id, 60) || uid("food"),
          name: cleanText(item.name, 100),
          offers: cleanText(item.offers, 200),
          location: cleanText(item.location, 160),
          hours: cleanText(item.hours, 120),
          phone: cleanText(item.phone, 40),
          notes: cleanText(item.notes, 240),
        }))
        .filter((item) => item.name)
        .slice(0, MAX_FOOD_RESOURCES)
    : [];

  // Clinics
  const clinics: Clinic[] = Array.isArray(raw.clinics)
    ? raw.clinics
        .filter(isRecord)
        .map((item) => ({
          id: cleanText(item.id, 60) || uid("clinic"),
          name: cleanText(item.name, 100),
          phone: cleanText(item.phone, 40),
          address: cleanText(item.address, 180),
          hours: cleanText(item.hours, 120),
          afterHours: cleanText(item.afterHours, 120),
        }))
        .filter((item) => item.name)
        .slice(0, MAX_CLINICS)
    : [];

  // Insurance
  const insRaw = isRecord(raw.insurance) ? raw.insurance : {};
  const insurance: InsuranceInfo = {
    provider: cleanText(insRaw.provider, 100),
    memberId: cleanText(insRaw.memberId, 60),
    groupNumber: cleanText(insRaw.groupNumber, 60),
    policyHolder: cleanText(insRaw.policyHolder, 100),
    phone: cleanText(insRaw.phone, 40),
    pharmacy: cleanText(insRaw.pharmacy, 120),
  };

  // Emergency contact
  const emRaw = isRecord(raw.emergency) ? raw.emergency : {};
  const emergency: EmergencyContact = {
    name: cleanText(emRaw.name, 100),
    phone: cleanText(emRaw.phone, 40),
    relation: cleanText(emRaw.relation, 60),
  };

  // Nudges
  const nudgeRaw = isRecord(raw.nudges) ? raw.nudges : {};
  const nudges: NudgeSettings = {
    enabled: nudgeRaw.enabled !== false,
    eyesMin: cleanInt(nudgeRaw.eyesMin, 5, 180, base.nudges.eyesMin),
    moveMin: cleanInt(nudgeRaw.moveMin, 5, 180, base.nudges.moveMin),
    waterMin: cleanInt(nudgeRaw.waterMin, 5, 180, base.nudges.waterMin),
  };

  // Join one thing
  const joinRaw = isRecord(raw.join) ? raw.join : {};
  let joinIdeas: JoinIdea[];
  if (Array.isArray(joinRaw.ideas)) {
    joinIdeas = joinRaw.ideas
      .filter(isRecord)
      .map((item) => ({
        id: cleanText(item.id, 60) || uid("join"),
        name: cleanText(item.name, 100),
        category: cleanText(item.category, 40) || "Other",
        link: cleanText(item.link, 300),
        doneWeek: typeof item.doneWeek === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.doneWeek) ? item.doneWeek : "",
        triedCount: cleanInt(item.triedCount, 0, 10_000, 0),
        lastTriedAt: cleanDate(item.lastTriedAt, "") === todayKey && typeof item.lastTriedAt !== "string" ? "" : typeof item.lastTriedAt === "string" && dateKeyToDay(item.lastTriedAt) !== null ? item.lastTriedAt : "",
      }))
      .filter((item) => item.name)
      .slice(0, MAX_JOIN_IDEAS);
  } else {
    joinIdeas = defaultJoinIdeas();
  }

  // Night-out safety
  const safeRaw = isRecord(raw.safety) ? raw.safety : {};
  const checkRaw = isRecord(safeRaw.checklist) ? safeRaw.checklist : {};
  const safetyChecklist: Record<string, boolean> = {};
  for (const check of NIGHT_OUT_CHECKS) safetyChecklist[check.id] = checkRaw[check.id] === true;
  const logs: SafetyLog[] = Array.isArray(safeRaw.logs)
    ? safeRaw.logs
        .filter(isRecord)
        .map((item) => ({
          id: cleanText(item.id, 60) || uid("checkin"),
          destination: cleanText(item.destination, 140),
          date: cleanDate(item.date, todayKey),
          returnedAt: cleanIso(item.returnedAt),
          minutesLate: cleanInt(item.minutesLate, 0, 10_000, 0),
        }))
        .filter((item) => item.returnedAt)
        .slice(0, MAX_SAFETY_LOGS)
    : [];
  const safetyUntil = cleanIso(safeRaw.until);
  const safety: SafetyState = {
    buddyName: cleanText(safeRaw.buddyName, 80),
    buddyPhone: cleanText(safeRaw.buddyPhone, 40),
    destination: cleanText(safeRaw.destination, 140),
    until: safetyUntil,
    active: safeRaw.active === true && safetyUntil !== "",
    startedAt: cleanIso(safeRaw.startedAt),
    checklist: safetyChecklist,
    logs,
  };

  return {
    moods,
    sos: { counseling },
    workouts,
    windDown,
    sick,
    symptoms,
    foodResources,
    clinics,
    insurance,
    emergency,
    nudges,
    join: { ideas: joinIdeas },
    safety,
  };
}

/* ----------------------------- Mood helpers --------------------------- */

function shortWeekday(dateKey: string): string {
  const day = dateKeyToDay(dateKey);
  if (day === null) return "";
  return new Date(day * 86_400_000).toLocaleDateString("en-US", { weekday: "narrow", timeZone: "UTC" });
}

export interface MoodTrend {
  chart: { date: string; label: string; value: number; logged: boolean }[];
  average: number | null;
  logged: number;
  today: MoodEntry | null;
}

/** Seven days ending today, oldest first. Days without a check-in show 0. */
export function moodTrend(entries: MoodEntry[], todayKey: string = dateKeyLocal()): MoodTrend {
  const byDate = new Map(entries.map((entry) => [entry.date, entry]));
  const chart = Array.from({ length: 7 }, (_, index) => {
    const date = addDaysToKey(todayKey, index - 6);
    const entry = byDate.get(date);
    return { date, label: shortWeekday(date), value: entry ? entry.mood : 0, logged: Boolean(entry) };
  });
  const logged = chart.filter((day) => day.logged);
  const sum = logged.reduce((total, day) => total + day.value, 0);
  const average = logged.length > 0 ? Math.round((sum / logged.length) * 10) / 10 : null;
  return { chart, average, logged: logged.length, today: byDate.get(todayKey) ?? null };
}

/** Add or replace the check-in for one day. Newest first, capped. */
export function upsertMood(entries: MoodEntry[], entry: MoodEntry): MoodEntry[] {
  return [entry, ...entries.filter((item) => item.date !== entry.date)]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, MAX_MOODS);
}

/* --------------------------- Time and timers -------------------------- */

function parseTime(hhmm: string): { h: number; m: number } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return null;
  return { h: Number(match[1]), m: Number(match[2]) };
}

/** 24-hour HH:MM as "11:15 PM". */
export function clockLabel(hhmm: string): string {
  const parsed = parseTime(hhmm);
  if (!parsed) return hhmm;
  const suffix = parsed.h >= 12 ? "PM" : "AM";
  const hour = parsed.h % 12 === 0 ? 12 : parsed.h % 12;
  return `${hour}:${String(parsed.m).padStart(2, "0")} ${suffix}`;
}

/** Clock time that is `minutes` before bedtime, across midnight. Returns HH:MM. */
export function curfewTime(bedtime: string, minutes: number): string {
  const parsed = parseTime(bedtime);
  if (!parsed) return bedtime;
  const offset = Math.max(0, Math.min(1440, Math.round(Number(minutes) || 0)));
  const total = ((parsed.h * 60 + parsed.m - offset) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export interface BreathingState {
  index: number;
  label: string;
  instruction: string;
  secondsLeft: number;
  cycle: number;
}

/** Box breathing: 4 seconds in, hold, out, hold. */
export function breathingAt(elapsedMs: number): BreathingState {
  const elapsed = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
  const cycleMs = BREATHING_PHASE_MS * BREATHING_PHASES.length;
  const inCycle = elapsed % cycleMs;
  const index = Math.floor(inCycle / BREATHING_PHASE_MS);
  const inPhase = inCycle % BREATHING_PHASE_MS;
  const phase = BREATHING_PHASES[index] ?? BREATHING_PHASES[0];
  return {
    index,
    label: phase.label,
    instruction: phase.instruction,
    secondsLeft: Math.max(1, Math.ceil((BREATHING_PHASE_MS - inPhase) / 1000)),
    cycle: Math.floor(elapsed / cycleMs) + 1,
  };
}

/** ISO time for the next time today (or tomorrow when that time has passed). */
export function nextOccurrence(hhmm: string, now: Date = new Date()): string {
  const parsed = parseTime(hhmm);
  if (!parsed) return "";
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), parsed.h, parsed.m, 0, 0);
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
  return target.toISOString();
}

/** "12 min", "1 h 5 min", "under 1 min". */
export function countdownLabel(ms: number): string {
  const abs = Math.abs(Number.isFinite(ms) ? ms : 0);
  if (abs < 60_000) return "under 1 min";
  const totalMin = Math.ceil(abs / 60_000);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

/* ---------------------------- Nudge helpers --------------------------- */

export type NudgeKind = "eyes" | "move" | "water";

export interface DueNudge {
  kind: NudgeKind;
  count: number;
  title: string;
  detail: string;
}

const NUDGE_COPY: Record<NudgeKind, { title: string; detail: string }> = {
  eyes: { title: "Look away from your screen", detail: "Focus on something about 20 feet away for 20 seconds. Blink a few times." },
  move: { title: "Stand up and move", detail: "Roll your shoulders, reach your arms overhead, and take a short walk." },
  water: { title: "Sip some water", detail: "Take a few sips. Refilling your bottle counts as a stretch too." },
};

/** Nudges that just became due since the last time each kind was shown. */
export function dueNudges(
  minutesOpen: number,
  settings: Pick<NudgeSettings, "enabled" | "eyesMin" | "moveMin" | "waterMin">,
  seen: Partial<Record<NudgeKind, number>> = {},
): DueNudge[] {
  if (!settings.enabled) return [];
  const minutes = Math.max(0, Number.isFinite(minutesOpen) ? minutesOpen : 0);
  const rules: { kind: NudgeKind; everyMin: number }[] = [
    { kind: "eyes", everyMin: settings.eyesMin },
    { kind: "move", everyMin: settings.moveMin },
    { kind: "water", everyMin: settings.waterMin },
  ];
  const due: DueNudge[] = [];
  for (const rule of rules) {
    const every = Math.max(1, Number(rule.everyMin) || 1);
    const count = Math.floor(minutes / every);
    if (count >= 1 && count > (seen[rule.kind] ?? 0)) {
      due.push({ kind: rule.kind, count, ...NUDGE_COPY[rule.kind] });
    }
  }
  return due;
}

/* ---------------------------- Workout helpers ------------------------- */

export interface WorkoutSummary {
  count: number;
  minutes: number;
  weekCount: number;
  weekMinutes: number;
}

export function workoutSummary(logs: WorkoutLog[], now: Date = new Date()): WorkoutSummary {
  const weekStart = weekStartKey(now);
  const weekEnd = addDaysToKey(weekStart, 7);
  let minutes = 0;
  let weekMinutes = 0;
  let weekCount = 0;
  for (const log of logs) {
    const mins = Math.max(0, Number(log.minutes) || 0);
    minutes += mins;
    if (log.date >= weekStart && log.date < weekEnd) {
      weekMinutes += mins;
      weekCount += 1;
    }
  }
  return { count: logs.length, minutes: Math.round(minutes), weekCount, weekMinutes: Math.round(weekMinutes) };
}

/* ------------------------------ Sick day ------------------------------ */

function dateLong(dateKey: string): string {
  const day = dateKeyToDay(dateKey);
  if (day === null) return dateKey || "that day";
  return new Date(day * 86_400_000).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}

export interface SickEmailInput {
  studentName?: string;
  course: string;
  professor: string;
  date: string;
  reason: string;
}

/** A polite draft the student can copy, edit, and send themselves. */
export function sickEmailDraft(input: SickEmailInput): { subject: string; body: string } {
  const name = (input.studentName ?? "").trim() || "Student";
  const course = input.course.trim() || "our class";
  const professor = input.professor.trim() || "Professor";
  const when = dateLong(input.date);
  const because = input.reason.trim() || "an illness";
  return {
    subject: `Absence from ${course} on ${when} — ${name}`,
    body: [
      `Dear ${professor},`,
      "",
      `I am writing to let you know that I was unable to attend ${course} on ${when} because of ${because}.`,
      "",
      "Could you please let me know what I missed and whether there is anything I should make up? I will check the syllabus and ask a classmate for notes so I can catch up.",
      "",
      "Thank you for your understanding.",
      "",
      "Best,",
      name,
    ].join("\n"),
  };
}

/* --------------------------- Food search ------------------------------ */

export function searchFoodResources(resources: FoodResource[], query: string): FoodResource[] {
  const q = query.trim().toLowerCase();
  if (!q) return resources;
  return resources.filter((item) =>
    [item.name, item.offers, item.location, item.hours, item.notes].some((field) => field.toLowerCase().includes(q)),
  );
}

/* -------------------------- Join one thing ---------------------------- */

/** A stable weekly suggestion. Prefers ideas not yet tried this week or ever. */
export function suggestJoinIdea(ideas: JoinIdea[], weekKey: string, offset = 0): JoinIdea | null {
  const open = ideas.filter((idea) => idea.doneWeek !== weekKey);
  if (open.length === 0) return null;
  const fresh = open.filter((idea) => idea.triedCount === 0 && !idea.lastTriedAt);
  const pool = fresh.length > 0 ? fresh : open;
  let hash = 0;
  for (const char of weekKey) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const shift = Number.isFinite(offset) ? Math.trunc(offset) : 0;
  const index = ((hash + shift) % pool.length + pool.length) % pool.length;
  return pool[index];
}

export function joinDoneThisWeek(ideas: JoinIdea[], weekKey: string): JoinIdea[] {
  return ideas.filter((idea) => idea.doneWeek === weekKey);
}

/* ----------------------- Night-out safety helpers --------------------- */

export function safetyStatus(safety: Pick<SafetyState, "active" | "until">, nowMs: number): "idle" | "active" | "overdue" {
  if (!safety.active) return "idle";
  const until = Date.parse(safety.until);
  if (!Number.isFinite(until)) return "active";
  return nowMs >= until ? "overdue" : "active";
}

export interface SafetyMessageInput {
  buddyName: string;
  destination: string;
  until: string;
}

/** Copyable text to send a friend before heading out. */
export function safetyMessage(input: SafetyMessageInput): string {
  const buddy = input.buddyName.trim();
  const where = input.destination.trim() || "a night out";
  const untilMs = Date.parse(input.until);
  const timeText = Number.isFinite(untilMs)
    ? new Date(untilMs).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : "later";
  return `Hey ${buddy || "friend"}, I'm heading to ${where}. I expect to be back around ${timeText}. I'll message you when I'm home.`;
}

/** Minutes between the planned return time and the actual return time (0 when early). */
export function minutesLate(untilIso: string, returnedAtIso: string): number {
  const until = Date.parse(untilIso);
  const returned = Date.parse(returnedAtIso);
  if (!Number.isFinite(until) || !Number.isFinite(returned)) return 0;
  return Math.max(0, Math.round((returned - until) / 60_000));
}
