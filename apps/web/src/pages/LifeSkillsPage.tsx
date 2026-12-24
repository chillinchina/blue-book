import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowLeft, ArrowRight, Battery, BookOpen, Camera, Car, Check, CheckCircle2, ChevronDown, Clock,
  Droplets, Flame, Gauge, Heart, Layers, Lightbulb, ListChecks, Package, Pause, Pencil, Play, Plus,
  RefreshCw, RotateCcw, Shirt, Sparkles, Thermometer, Timer, Trash2, Utensils, Wind, X,
  Wallet, Receipt, FileText, PiggyBank, CreditCard, Landmark, Repeat, ShieldAlert, Calculator, Home, Key, Users,
  Plug, Wrench, Bug, Scale, Paintbrush, ShoppingBasket, ChefHat, Tag, Leaf, Coffee, Stethoscope, Pill as PillIcon, Moon,
  BedDouble, Brain, Smile, Shield, Syringe, Briefcase, IdCard, MessageSquare, Search, Handshake, Star, DoorOpen,
  Calendar, Target, AlarmClock, Lock, Smartphone, HardDrive, Wifi, TriangleAlert, Flag, Vote, Gavel, Bike, Zap,
  Hammer, Map, PartyPopper, CookingPot,
} from "lucide-react";
import { ADULTING_GUIDES, CATEGORY_LABELS, type GuideIconKey } from "../data/adultingGuides";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle, useNow } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import {
  Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState,
  Modal, PageHeader, Pill, ProgressBar, SectionTitle, Tabs,
} from "../components/ui";
import { cn, formatDateLong, pluralize, timeAgo, uid } from "../lib/utils";

/* ------------------------------ Types ------------------------------- */

interface Habit {
  id: string;
  name: string;
  emoji: string;
  days: string[];
  skips: string[];
  createdAt?: string;
}

interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

interface TaskStart {
  id: string;
  task: string;
  at: string;
}

interface LifeState {
  habits: Habit[];
  moveIn: ChecklistItem[];
  moveOut: ChecklistItem[];
  taskStarts: TaskStart[];
}

type LifeTab = "guides" | "checklists" | "starts" | "habits";

const HABIT_EMOJIS = ["🌱", "🌙", "💧", "🚶", "📖", "🧘", "🥗", "💊", "✍️", "☀️", "🎸", "🧹"];

/* ----------------------------- Helpers ------------------------------ */

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function localIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(date: Date, amount: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

/** The sample data uses "d1".."d8" as stand-in days. Map them onto recent dates so the dots mean something. */
function normalizeDayKey(key: string, today: Date): string {
  const match = /^d(\d+)$/.exec(key);
  if (!match) return key;
  // "d8" = today, "d7" = yesterday, and so on.
  const offset = 8 - Number(match[1]);
  return localIso(addDays(today, -offset));
}

function normalizeChecklist(raw: unknown, prefix: string): ChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, index): ChecklistItem | null => {
      if (typeof item === "string") return { id: `${prefix}-${index}`, text: item, done: false };
      if (item && typeof item === "object") {
        const record = item as { id?: unknown; text?: unknown; done?: unknown };
        const text = typeof record.text === "string" ? record.text : "";
        if (!text) return null;
        return { id: typeof record.id === "string" ? record.id : `${prefix}-${index}`, text, done: Boolean(record.done) };
      }
      return null;
    })
    .filter((item): item is ChecklistItem => item !== null);
}

function normalizeLifeState(raw: Partial<LifeState> | null | undefined): LifeState {
  const today = new Date();
  if (!raw) return { habits: [], moveIn: [], moveOut: [], taskStarts: [] };
  const habits: Habit[] = Array.isArray(raw.habits)
    ? raw.habits.map((habit) => ({
        id: habit.id || uid("hab"),
        name: habit.name || "Habit",
        emoji: habit.emoji || "🌱",
        days: Array.from(new Set((Array.isArray(habit.days) ? habit.days : []).map((key) => normalizeDayKey(String(key), today)))),
        skips: Array.from(new Set((Array.isArray(habit.skips) ? habit.skips : []).map((key) => normalizeDayKey(String(key), today)))),
        createdAt: habit.createdAt,
      }))
    : [];
  const taskStarts: TaskStart[] = Array.isArray(raw.taskStarts)
    ? raw.taskStarts.filter((item): item is TaskStart => Boolean(item && typeof item === "object" && typeof (item as TaskStart).task === "string"))
    : [];
  return {
    habits,
    moveIn: normalizeChecklist(raw.moveIn, "in"),
    moveOut: normalizeChecklist(raw.moveOut, "out"),
    taskStarts,
  };
}

/**
 * Gentle streak: done days count; skip days neither add nor break the streak.
 * If today isn't logged yet, the streak still shows yesterday's run so it never "expires" during the day.
 */
function habitStreak(habit: Habit, today: Date): number {
  const done = new Set(habit.days);
  const skipped = new Set(habit.skips);
  let cursor = startOfDay(today);
  if (!done.has(localIso(cursor)) && !skipped.has(localIso(cursor))) cursor = addDays(cursor, -1);
  let streak = 0;
  for (let i = 0; i < 366; i += 1) {
    const key = localIso(cursor);
    if (done.has(key)) streak += 1;
    else if (skipped.has(key)) {
      // A skip protects the streak; it doesn't add a day.
    } else break;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

function playDing(): void {
  try {
    const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    const context = new AudioCtor();
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.7);
    osc.connect(gain).connect(context.destination);
    osc.start();
    osc.stop(context.currentTime + 0.75);
    window.setTimeout(() => void context.close().catch(() => {}), 1000);
  } catch {
    // Sound is optional; the timer still finishes visually.
  }
}

/* ------------------------- Five-minute helper ----------------------- */

interface Breakdown {
  task: string;
  category: string;
  tiny: string;
  steps: { title: string; body: string }[];
}

function buildBreakdown(task: string): Breakdown {
  const t = task.toLowerCase();
  let category = "general";
  let opening = "the thing you’ve been avoiding";
  let five = "Do the smallest visible piece of it: open it up, list three sub-tasks, or finish just the first tiny part. You only need to begin.";
  let tiny = "Open the task and write down its first tiny step.";

  if (/writ|essay|paper|draft|thesis|report|cover letter|application|poem|blog|journal/.test(t)) {
    category = "writing";
    opening = "the document or a blank page";
    five = "Write three messy sentences for your opening. They are allowed to be bad — you’re only getting words on the page, not finishing the paper.";
    tiny = "Open the doc and type one messy sentence.";
  } else if (/read|chapter|article|textbook|pages?|annotat/.test(t)) {
    category = "reading";
    opening = "the reading and one notebook";
    five = "Read one page (or one section) and highlight one sentence you could explain to a friend. That’s the whole goal for the next five minutes.";
    tiny = "Open to page one and read a single paragraph.";
  } else if (/email|e-mail|message|text|reply|call|professor|advisor|roommate|landlord|boss|prof/.test(t)) {
    category = "message";
    opening = "a blank email or message draft";
    five = "Write the subject line and one honest sentence. You can polish the rest after the timer rings.";
    tiny = "Open a draft and write the subject line.";
  } else if (/study|exam|quiz|test|math|calculus|problem|homework|chem|bio|phys|stat|review|memor|flashcard|notes?|practice/.test(t)) {
    category = "study";
    opening = "your notes and one problem";
    five = "Copy one definition, formula, or problem onto a fresh page and try the very first step without checking the answer key.";
    tiny = "Write one definition or problem at the top of a blank page.";
  } else if (/clean|tidy|laundry|dishes|trash|room|organi[sz]e|declutter|fold|vacuum|bathroom/.test(t)) {
    category = "picking up";
    opening = "a trash bag or laundry basket";
    five = "Pick up five things that are out of place, or start one small load of laundry. Stop when the timer rings, even if you’re on a roll.";
    tiny = "Pick up five things and put them where they belong.";
  } else if (/code|coding|program|project|bug|debug|app|website|build|assignment|game|design/.test(t)) {
    category = "making";
    opening = "the project in your editor or workspace";
    five = "Write down what the project should do in one sentence, or add one comment at the place where you’re stuck. Don’t try to solve the whole thing yet.";
    tiny = "Open the project and write one comment about the next step.";
  } else if (/exercise|run|walk|gym|workout|stretch|yoga|move/.test(t)) {
    category = "movement";
    opening = "your shoes by the door";
    five = "Put on your shoes and step outside for a five-minute walk. That’s the whole task — no pace or distance goals.";
    tiny = "Put on your shoes and step outside.";
  }

  return {
    task,
    category,
    tiny,
    steps: [
      {
        title: "Set the scene (1 minute)",
        body: `Open ${opening}. Put your phone face-down and out of reach. You are not trying to finish anything yet. Just clear a small space for the thing.`,
      },
      {
        title: "Do the five-minute version (5 minutes)",
        body: five,
      },
      {
        title: "Choose your exit (1 minute)",
        body: "When the timer rings, you have full permission to stop. If you want to keep going, write down the next tiny step before you continue. Starting was the hard part, and you already did it.",
      },
    ],
  };
}

/* ------------------------------ Guides ------------------------------ */

type IconType = React.ComponentType<{ className?: string }>;

interface GuideStep {
  title: string;
  body: string;
  icon: IconType;
}

interface Guide {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  icon: IconType;
  readMinutes: number;
  accent: string;
  steps: GuideStep[];
}

const CORE_GUIDES: Guide[] = [
  {
    id: "laundry",
    category: "Life maintenance",
    title: "Laundry without ruining your clothes",
    subtitle: "Sorting, dose size, drying, and dorm machines",
    icon: Shirt,
    readMinutes: 3,
    accent: "bg-primary/10 text-primary",
    steps: [
      { icon: Layers, title: "Sort smart", body: "Split into darks/colors, lights, and whites. Wash towels and bedding separately from clothes: they spread lint and take longer to dry. Put bras, tights, and anything delicate in a mesh bag. When unsure, wash cold — cold water prevents shrinking and color bleed and costs less." },
      { icon: ListChecks, title: "Check labels and pockets", body: "Empty pockets, zip zippers, and close hooks. Read the care label: a tub shows wash temperature, a triangle is bleach, a square or circle is drying, and an iron is heat. Anything marked “hand wash” or “dry clean only” should stay out of a hot dryer." },
      { icon: Droplets, title: "Use the right amount of detergent", body: "More soap does not mean cleaner clothes. For a normal load in a high-efficiency machine, about 2 tablespoons (or half a cap) is enough. Too much leaves residue that makes fabric stiff and can trap smells. Put pods in the drum before the clothes, not in the detergent drawer." },
      { icon: RefreshCw, title: "Wash on a normal cold cycle", body: "Cold water on a normal cycle cleans most clothes. Use warm only for dirty white cottons and bedding. Don’t overload — fill the drum about two-thirds so clothes can tumble and rinse. Jeans, hoodies, and towels do better on a longer cycle." },
      { icon: Wind, title: "Dry with care", body: "Tumble dry low, or hang clothes on a rack. Shake items out first to cut wrinkles and take them out promptly. Air-dry delicates, spandex, hoodies, and anything with elastic or plastic prints; high heat ruins them. Clean the lint trap every single load — it’s also a fire safety habit." },
      { icon: Clock, title: "Make laundry day easier", body: "Set a phone timer for the wash and dry cycles so clothes don’t sit and get that mildewy smell. Wash sheets every 1–2 weeks, workout clothes after each wear, and jeans after a few wears. Keep a stain pen handy and treat spills before they set." },
    ],
  },
  {
    id: "cooking",
    category: "Food & kitchen",
    title: "Basic cooking skills",
    subtitle: "Knife safety, heat control, seasoning, and four cheap staples",
    icon: Utensils,
    readMinutes: 4,
    accent: "bg-coral/15 text-coral",
    steps: [
      { icon: BookOpen, title: "Read the whole recipe first", body: "Before turning on the stove, read the recipe once through. Pull out every ingredient and tool you need and clear some space. This is called mise en place, and it is the difference between calm cooking and burning something while you hunt for the garlic." },
      { icon: Utensils, title: "Hold a knife safely", body: "Use a sharp knife; dull knives slip. Curl the fingers of your holding hand like a claw so your knuckles guide the blade. Keep the knife tip on the board and let it rock as you cut. Put a damp towel under the cutting board so it doesn’t slide." },
      { icon: Flame, title: "Control the heat", body: "Preheat the pan for a minute or two before adding oil. Medium is good for eggs and pancakes; medium-high for browning vegetables and tofu. When the oil shimmers, it’s ready. If food is steaming instead of browning, the pan is too crowded or the heat is too low." },
      { icon: Sparkles, title: "Season in layers", body: "Add a pinch of salt at the start and taste at the end. A squeeze of acid (lemon, lime, or vinegar) wakes up flat food. Black pepper, garlic powder, cumin, and chili flakes are cheap ways to make the same staples taste completely different." },
      { icon: Utensils, title: "Learn four cheap building blocks", body: "Rice: 1 cup rice to 2 cups water; boil, cover, cook on low 18 minutes, rest 5. Lentils: simmer 1 cup lentils in 2–3 cups water for 20–25 minutes. Pasta: a big pot of salted water, cook until tender, save a splash of cooking water for the sauce. Eggs: fry or scramble on medium, or boil 8–10 minutes." },
      { icon: Thermometer, title: "Be safe in the kitchen", body: "Wash your hands before cooking. Keep raw meat away from vegetables, and wash boards and knives afterwards. Cook poultry until 165°F (74°C). Turn pan handles inward so they don’t get knocked off the stove. If a small grease fire starts, cover it with a lid and turn off the heat — never pour water on it. Refrigerate leftovers within 2 hours." },
    ],
  },
  {
    id: "car",
    category: "Life maintenance",
    title: "Car basics for new drivers",
    subtitle: "Dashboard lights, tires, fluids, jump starts, and what to do if you break down",
    icon: Car,
    readMinutes: 4,
    accent: "bg-mint/50 text-ink",
    steps: [
      { icon: Gauge, title: "Understand the dashboard", body: "A steady check-engine light means get it checked soon. A flashing check-engine light means slow down and get service. Red warning lights (oil pressure, temperature, battery) mean pull over safely as soon as you can and turn the engine off. Check your owner’s manual for what each light in your car means." },
      { icon: Car, title: "Check tires once a month", body: "Tire pressure is on a sticker in the driver’s door jamb, not on the tire itself. Check when tires are cold. Low pressure hurts gas mileage and handling; too much reduces grip. Try the penny test for tread: if you can see all of Lincoln’s head, plan to replace the tire. Don’t forget the spare." },
      { icon: Droplets, title: "Know your fluids", body: "Oil: check on level ground with the engine off; keep the level between low and high. Coolant: check the reservoir when the engine is cool and never open a hot radiator cap. Washer fluid: use wiper fluid rather than plain water in freezing weather. Notice new spots under the car and get leaks checked." },
      { icon: Battery, title: "Battery and jump starts", body: "A slow crank or dim lights often means a weak battery. Get it tested. To jump start: park the cars close but not touching. Red cable to the dead battery’s positive, red to the good battery’s positive, black to the good battery’s negative, black to bare metal on the dead car away from the battery. Start the good car, then the dead car. Never let the clamps touch each other." },
      { icon: Package, title: "Carry a small kit", body: "Jumper cables or a jump pack, a tire pressure gauge, a flashlight, a phone charger, a basic first-aid kit, water, a pen, and an ice scraper if your winters freeze. A notebook or phone note for insurance details helps if something happens." },
      { icon: Lightbulb, title: "If you break down", body: "Signal and pull as far off the road as you safely can. Turn on hazard lights and call roadside assistance or someone you trust. If traffic is close, stay buckled with your seatbelt on. If you must get out, use the door away from traffic. These are general tips for gas cars; follow your owner’s manual and local laws, and ask a mechanic you trust when unsure." },
    ],
  },
  {
    id: "moving",
    category: "Housing",
    title: "Moving in and out of a dorm or apartment",
    subtitle: "Measure, pack a first-night bag, inspect, clean, and get your deposit back",
    icon: Package,
    readMinutes: 4,
    accent: "bg-lemon text-[#12151f]",
    steps: [
      { icon: Layers, title: "Measure and check before you buy", body: "Measure the room, closet, and doorways. Check what housing already provides (bed, desk, dresser, trash can) and what is banned. A cheap tape measure saves you from buying shelves that don’t fit or a lamp that isn’t allowed." },
      { icon: Shirt, title: "Pack a first-night bag", body: "Keep one bag with you: sheets and pillow, a towel, toiletries, medications, phone charger, one comfortable outfit, shower shoes, snacks, and water. You will be tired, and hunting for a charger at midnight is no fun." },
      { icon: Package, title: "Pack by room, heavy on the bottom", body: "Label boxes by room and write what’s inside. Pack books in small boxes so they stay liftable. Fill gaps with soft items like towels or clothes. Take photos of expensive or borrowed items before the move." },
      { icon: Camera, title: "Move-in day", body: "Before furniture goes in, inspect the room and photograph any existing damage. Test the smoke detector and find the nearest exit. Wipe down surfaces. Set up your bed first so you have somewhere to rest. Say hi to roommates and talk early about quiet hours and guests." },
      { icon: Check, title: "Move-out day", body: "Clean the room, empty and defrost the fridge, wipe drawers, and remove all trash. Take dated photos of the empty room before handing in keys. Return keys and get a receipt or confirmation email. Check the move-out checklist for your building so you don’t lose a deposit over one missed step." },
      { icon: ListChecks, title: "Close the loop", body: "Update your mailing address, forward your mail, and cancel or transfer any local services. Return borrowed items. A simple phone checklist keeps the last busy week from costing you money." },
    ],
  },
];

const GUIDE_ICON_MAP: Record<GuideIconKey, IconType> = {
  wallet: Wallet, receipt: Receipt, fileText: FileText, piggyBank: PiggyBank, creditCard: CreditCard, landmark: Landmark,
  repeat: Repeat, shieldAlert: ShieldAlert, calculator: Calculator, home: Home, key: Key, camera: Camera, users: Users,
  plug: Plug, wrench: Wrench, bug: Bug, scale: Scale, sparkles: Sparkles, paintbrush: Paintbrush, basket: ShoppingBasket,
  chefHat: ChefHat, thermometer: Thermometer, utensils: Utensils, package: Package, tag: Tag, cookingPot: CookingPot,
  leaf: Leaf, coffee: Coffee, heart: Heart, stethoscope: Stethoscope, pill: PillIcon, moon: Moon, bed: BedDouble, brain: Brain,
  smile: Smile, shield: Shield, syringe: Syringe, briefcase: Briefcase, idCard: IdCard, message: MessageSquare, search: Search,
  handshake: Handshake, clock: Clock, star: Star, door: DoorOpen, calendar: Calendar, listChecks: ListChecks, bookOpen: BookOpen,
  target: Target, alarm: AlarmClock, lock: Lock, phone: Smartphone, hardDrive: HardDrive, wifi: Wifi, alert: TriangleAlert,
  flag: Flag, vote: Vote, gavel: Gavel, shirt: Shirt, trash: Trash2, timer: Timer, bike: Bike, zap: Zap, hammer: Hammer,
  map: Map, party: PartyPopper,
};

const GUIDE_STEP_ICONS: IconType[] = [Lightbulb, ListChecks, Sparkles, CheckCircle2, Clock, Heart];

const GUIDES: Guide[] = [
  ...CORE_GUIDES,
  ...ADULTING_GUIDES.map((item) => ({
    id: item.id,
    title: item.title,
    subtitle: item.subtitle,
    category: CATEGORY_LABELS[item.category] ?? "Life maintenance",
    icon: GUIDE_ICON_MAP[item.icon] ?? BookOpen,
    readMinutes: item.readMinutes,
    accent: item.accent,
    steps: item.steps.map((step, index) => ({
      icon: GUIDE_STEP_ICONS[index % GUIDE_STEP_ICONS.length],
      title: step.title,
      body: step.body,
    })),
  })),
];

const GUIDE_CATEGORY_LIST = Object.values(CATEGORY_LABELS);
const FEATURED_GUIDE_IDS = ["laundry", "budget-first", "sleep-routine", "read-lease", "interview"];

/* ================================ PAGE =============================== */

export default function LifeSkillsPage() {
  useDocumentTitle("Life skills");
  const { toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") as LifeTab | null;
  const tab: LifeTab = rawTab && ["guides", "checklists", "starts", "habits"].includes(rawTab) ? rawTab : "guides";
  const now = useNow(60_000);

  const { data, loading, error, reload } = useApi<{ data: Partial<LifeState> | null; updatedAt: string | null }>("/api/state/life");
  const [state, setState] = useState<LifeState | null>(null);
  const stateRef = useRef<LifeState | null>(null);
  const initialized = useRef(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  // Guides
  const [openGuide, setOpenGuide] = useState<string | null>("laundry");
  const [guideQuery, setGuideQuery] = useState("");
  const [guideCategory, setGuideCategory] = useState("All");
  const [guideLimit, setGuideLimit] = useState(12);

  // Checklists
  const [newIn, setNewIn] = useState("");
  const [newOut, setNewOut] = useState("");
  const [listErrors, setListErrors] = useState<{ moveIn?: string; moveOut?: string }>({});
  const [resetChecklistOpen, setResetChecklistOpen] = useState<"moveIn" | "moveOut" | null>(null);

  // Five-minute starts
  const [taskInput, setTaskInput] = useState("");
  const [taskError, setTaskError] = useState("");
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(300);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [sessionLogged, setSessionLogged] = useState(false);

  // Habits
  const [habitName, setHabitName] = useState("");
  const [habitEmoji, setHabitEmoji] = useState("🌱");
  const [habitError, setHabitError] = useState("");
  const [editHabit, setEditHabit] = useState<Habit | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmoji, setEditEmoji] = useState("🌱");
  const [editError, setEditError] = useState("");
  const [deleteHabit, setDeleteHabit] = useState<Habit | null>(null);

  const applyState = useCallback((next: LifeState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const persist = useCallback(async (next: LifeState, successMessage?: string) => {
    applyState(next);
    setSaveState("saving");
    try {
      const result = await api<{ queued?: boolean; offline?: boolean }>("/api/state/life", { method: "PUT", body: { data: next } });
      setSaveState("saved");
      if (result?.queued) toast("Saved on this device. It will sync when you reconnect.", "info");
      else if (successMessage) toast(successMessage, "success");
    } catch (err) {
      setSaveState("error");
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    }
  }, [applyState, toast]);

  const mutate = useCallback((updater: (current: LifeState) => LifeState, successMessage?: string) => {
    const current = stateRef.current;
    if (!current) return;
    void persist(updater(current), successMessage);
  }, [persist]);

  useEffect(() => {
    if (initialized.current || !data) return;
    initialized.current = true;
    applyState(normalizeLifeState(data.data));
    setSaveState("saved");
  }, [data, applyState]);

  const setTab = (next: LifeTab) => {
    setSearchParams(next === "guides" ? {} : { tab: next }, { replace: true });
  };

  const today = startOfDay(now);
  const todayKey = localIso(today);
  const weekStart = useMemo(() => addDays(today, -((today.getDay() + 6) % 7)), [todayKey]); // Monday
  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart, todayKey]);

  const habits = state?.habits ?? [];
  const moveIn = state?.moveIn ?? [];
  const moveOut = state?.moveOut ?? [];
  const taskStarts = state?.taskStarts ?? [];

  const habitsDoneThisWeek = useMemo(() => {
    const keys = new Set(weekDates.map(localIso));
    return habits.reduce((sum, habit) => sum + habit.days.filter((day) => keys.has(day)).length, 0);
  }, [habits, weekDates]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const guide of GUIDES) counts[guide.category] = (counts[guide.category] ?? 0) + 1;
    return counts;
  }, []);

  const featuredGuides = useMemo(
    () => FEATURED_GUIDE_IDS.map((id) => GUIDES.find((guide) => guide.id === id)).filter((guide): guide is Guide => Boolean(guide)),
    [],
  );

  const filteredGuides = useMemo(() => {
    const query = guideQuery.trim().toLowerCase();
    return GUIDES.filter((guide) => {
      if (guideCategory !== "All" && guide.category !== guideCategory) return false;
      if (!query) return true;
      return (
        guide.title.toLowerCase().includes(query) ||
        guide.subtitle.toLowerCase().includes(query) ||
        guide.category.toLowerCase().includes(query) ||
        guide.steps.some((step) => step.title.toLowerCase().includes(query) || step.body.toLowerCase().includes(query))
      );
    });
  }, [guideQuery, guideCategory]);

  const visibleGuides = filteredGuides.slice(0, guideLimit);

  const openRandomGuide = () => {
    const pool = visibleGuides.length > 0 ? visibleGuides : filteredGuides;
    if (pool.length === 0) return;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    setOpenGuide(pick.id);
  };

  /* --------------------------- Five-minute timer ------------------- */

  const generate = (raw?: string) => {
    const task = (raw ?? taskInput).trim();
    if (task.length < 2) {
      setTaskError("Tell us what you’re avoiding, even in two words, like “chem reading”.");
      return;
    }
    if (task.length > 200) {
      setTaskError("Keep it short — one task in a sentence or two.");
      return;
    }
    setTaskError("");
    setTaskInput(task);
    setBreakdown(buildBreakdown(task));
    setSecondsLeft(300);
    setRunning(false);
    setFinished(false);
    setSessionLogged(false);
  };

  const startTimer = () => {
    if (!breakdown) return;
    if (secondsLeft <= 0) setSecondsLeft(300);
    setFinished(false);
    setRunning(true);
    if (!sessionLogged) {
      setSessionLogged(true);
      const entry: TaskStart = { id: uid("fms"), task: breakdown.task, at: new Date().toISOString() };
      mutate((current) => ({ ...current, taskStarts: [entry, ...current.taskStarts].slice(0, 25) }));
    }
  };

  const resetTimer = (autoStart = false) => {
    setSecondsLeft(300);
    setFinished(false);
    setRunning(autoStart);
  };

  useEffect(() => {
    if (!running) return;
    if (secondsLeft <= 0) {
      setRunning(false);
      setFinished(true);
      playDing();
      toast("Five minutes done. You started — that counts.", "success");
      return;
    }
    const id = window.setInterval(() => setSecondsLeft((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(id);
  }, [running, secondsLeft, toast]);

  /* ----------------------------- Habits ---------------------------- */

  const addHabit = (event: React.FormEvent) => {
    event.preventDefault();
    const name = habitName.trim();
    if (!name) { setHabitError("Give the habit a short name, like “Lights out by 1 a.m.”."); return; }
    if (name.length > 80) { setHabitError("Keep the habit name under 80 characters."); return; }
    if (habits.some((habit) => habit.name.toLowerCase() === name.toLowerCase())) {
      setHabitError("You already track a habit with that name.");
      return;
    }
    setHabitError("");
    const nextHabit: Habit = { id: uid("hab"), name, emoji: habitEmoji, days: [], skips: [], createdAt: new Date().toISOString() };
    setHabitName("");
    mutate((current) => ({ ...current, habits: [...current.habits, nextHabit] }), `“${name}” added. Start whenever you’re ready.`);
  };

  const toggleHabitDone = (habit: Habit) => {
    mutate((current) => ({
      ...current,
      habits: current.habits.map((item) => {
        if (item.id !== habit.id) return item;
        const already = item.days.includes(todayKey);
        return {
          ...item,
          days: already ? item.days.filter((day) => day !== todayKey) : Array.from(new Set([...item.days, todayKey])),
          skips: already ? item.skips : item.skips.filter((day) => day !== todayKey),
        };
      }),
    }));
  };

  const toggleHabitSkip = (habit: Habit) => {
    mutate((current) => ({
      ...current,
      habits: current.habits.map((item) => {
        if (item.id !== habit.id) return item;
        const already = item.skips.includes(todayKey);
        return {
          ...item,
          skips: already ? item.skips.filter((day) => day !== todayKey) : Array.from(new Set([...item.skips, todayKey])),
          days: already ? item.days : item.days.filter((day) => day !== todayKey),
        };
      }),
    }));
  };

  const openEditHabit = (habit: Habit) => {
    setEditHabit(habit);
    setEditName(habit.name);
    setEditEmoji(habit.emoji);
    setEditError("");
  };

  const saveEditHabit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editHabit) return;
    const name = editName.trim();
    if (!name) { setEditError("Give the habit a short name."); return; }
    if (name.length > 80) { setEditError("Keep the habit name under 80 characters."); return; }
    if (habits.some((habit) => habit.id !== editHabit.id && habit.name.toLowerCase() === name.toLowerCase())) {
      setEditError("Another habit already uses that name.");
      return;
    }
    const id = editHabit.id;
    mutate((current) => ({ ...current, habits: current.habits.map((habit) => (habit.id === id ? { ...habit, name, emoji: editEmoji } : habit)) }), "Habit updated.");
    setEditHabit(null);
  };

  const confirmDeleteHabit = () => {
    if (!deleteHabit) return;
    const target = deleteHabit;
    setDeleteHabit(null);
    mutate((current) => ({ ...current, habits: current.habits.filter((habit) => habit.id !== target.id) }), `“${target.name}” removed.`);
  };

  /* --------------------------- Checklists -------------------------- */

  const toggleChecklistItem = (list: "moveIn" | "moveOut", id: string) => {
    mutate((current) => ({ ...current, [list]: current[list].map((item) => (item.id === id ? { ...item, done: !item.done } : item)) }));
  };

  const addChecklistItem = (event: React.FormEvent, list: "moveIn" | "moveOut") => {
    event.preventDefault();
    const raw = list === "moveIn" ? newIn : newOut;
    const text = raw.trim();
    const items = list === "moveIn" ? moveIn : moveOut;
    if (!text) { setListErrors((current) => ({ ...current, [list]: "Type a step first, like “Buy a mattress protector”." })); return; }
    if (text.length > 160) { setListErrors((current) => ({ ...current, [list]: "Keep each step under 160 characters." })); return; }
    if (items.some((item) => item.text.toLowerCase() === text.toLowerCase())) { setListErrors((current) => ({ ...current, [list]: "That step is already on this list." })); return; }
    setListErrors((current) => ({ ...current, [list]: "" }));
    if (list === "moveIn") setNewIn(""); else setNewOut("");
    const entry: ChecklistItem = { id: uid(list === "moveIn" ? "in" : "out"), text, done: false };
    mutate((current) => ({ ...current, [list]: [...current[list], entry] }));
  };

  const deleteChecklistItem = (list: "moveIn" | "moveOut", id: string) => {
    mutate((current) => ({ ...current, [list]: current[list].filter((item) => item.id !== id) }));
  };

  const uncheckChecklist = (list: "moveIn" | "moveOut") => {
    setResetChecklistOpen(null);
    mutate((current) => ({ ...current, [list]: current[list].map((item) => ({ ...item, done: false })) }), "Checklist reset. Nothing else changed.");
  };

  /* ----------------------------- Render ---------------------------- */

  if (loading && !state) {
    return (
      <div>
        <div className="mb-6">
          <div className="skeleton h-4 w-28" />
          <div className="skeleton mt-3 h-12 w-80 max-w-full" />
        </div>
        <LoadingState rows={3} label="Loading life skills" />
      </div>
    );
  }
  if (error && !state) {
    return (
      <div>
        <PageHeader eyebrow="Life skills" title="Adulting, one small step at a time." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!state) return null;

  const tabItems = [
    { id: "guides" as const, label: "Guides", icon: <BookOpen className="h-3.5 w-3.5" />, count: GUIDES.length },
    { id: "checklists" as const, label: "Move-in & out", icon: <ListChecks className="h-3.5 w-3.5" /> },
    { id: "starts" as const, label: "5-minute starts", icon: <Timer className="h-3.5 w-3.5" /> },
    { id: "habits" as const, label: "Habits", icon: <Heart className="h-3.5 w-3.5" />, count: habits.length || undefined },
  ];

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Life skills"
        title="Adulting, one small step at a time."
        description={`${GUIDES.length} practical guides — ${ADULTING_GUIDES.length} step-by-step guides on money, housing, food, health, work, school, digital safety, relationships, civic basics, and life maintenance. Checkable move-in and move-out lists, a five-minute starter for tasks you’ve been avoiding, and gentle habits that let you skip a day without losing progress.`}
        actions={
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted" role="status" aria-live="polite">
            {saveState === "saving" ? <><span className="h-2 w-2 animate-pulse rounded-full bg-warning" /> Saving…</> : saveState === "error" ? <><span className="h-2 w-2 rounded-full bg-danger" /> Not saved — we’ll retry on your next change</> : <><Check className="h-3.5 w-3.5 text-success" /> Saved to your account</>}
          </span>
        }
      />

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={tabItems} value={tab} onChange={setTab} ariaLabel="Life skills sections" />
      </div>

      {/* ------------------------------ Guides --------------------------- */}
      {tab === "guides" && (
        <div className="grid gap-5 xl:grid-cols-12">
          <div className="space-y-3 xl:col-span-8">
            <div className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="min-w-0 flex-1">
                  <label htmlFor="guide-search" className="sr-only">Search life skills guides</label>
                  <Input
                    id="guide-search"
                    type="search"
                    value={guideQuery}
                    onChange={(event) => { setGuideQuery(event.target.value); setGuideLimit(12); }}
                    placeholder={`Search ${GUIDES.length} guides by topic, like “lease”, “sleep”, or “taxes”`}
                  />
                </div>
                <Button variant="secondary" icon={<Sparkles className="h-4 w-4" />} onClick={openRandomGuide} disabled={filteredGuides.length === 0}>Surprise me</Button>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter guides by category">
                {["All", ...GUIDE_CATEGORY_LIST].map((category) => {
                  const active = guideCategory === category;
                  const count = category === "All" ? GUIDES.length : categoryCounts[category] ?? 0;
                  return (
                    <button
                      key={category}
                      type="button"
                      aria-pressed={active}
                      onClick={() => { setGuideCategory(category); setGuideLimit(12); }}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[11px] font-bold transition",
                        active ? "border-primary bg-primary text-primary-ink" : "border-line bg-paper/60 text-muted hover:border-primary/40 hover:text-ink",
                      )}
                    >
                      {category} <span className="opacity-65">{count}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted">Showing <strong className="font-semibold text-ink">{visibleGuides.length}</strong> of <strong className="font-semibold text-ink">{filteredGuides.length}</strong> matching guides. Each guide walks through 6 detailed steps with numbers, scripts, and safety notes where they help.</p>
            </div>
            {visibleGuides.length === 0 ? (
              <EmptyState
                icon={<BookOpen className="h-6 w-6" />}
                title="No guides match that search"
                description={`Try a shorter word, a different category, or clear the filters to see all ${GUIDES.length} guides.`}
                action={<Button variant="secondary" onClick={() => { setGuideQuery(""); setGuideCategory("All"); setGuideLimit(12); }}>Clear filters</Button>}
              />
            ) : (
              <>
                {visibleGuides.map((guide) => {
                  const open = openGuide === guide.id;
                  const GuideIcon = guide.icon;
                  return (
                    <Card key={guide.id} className="overflow-hidden">
                      <button
                    type="button"
                    onClick={() => setOpenGuide(open ? null : guide.id)}
                    aria-expanded={open}
                    aria-controls={`guide-${guide.id}`}
                    className="flex w-full items-center gap-4 px-4 py-4 text-left transition hover:bg-paper/40 sm:px-5"
                  >
                    <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl", guide.accent)}>
                      <GuideIcon className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-display text-2xl leading-tight text-ink sm:text-[1.7rem]">{guide.title}</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted">{guide.subtitle}</span>
                      <span className="mt-1.5 inline-flex items-center gap-2 text-[11px] font-semibold text-muted">
                        <Pill tone="muted" className="!py-0.5">{guide.steps.length} steps</Pill>
                        <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" /> {guide.readMinutes} min read</span>
                      </span>
                    </span>
                    <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink transition", open && "bg-[#12151f] text-[#ffe45c]")}>
                      <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
                    </span>
                  </button>
                  {open && (
                    <div id={`guide-${guide.id}`} className="border-t border-line bg-paper/30 px-4 py-4 sm:px-5 sm:py-5">
                      <ol className="grid gap-3 sm:grid-cols-2">
                        {guide.steps.map((step, index) => {
                          const StepIcon = step.icon;
                          return (
                            <li key={step.title} className="flex gap-3 rounded-2xl border border-line bg-surface p-4">
                              <div className="flex shrink-0 flex-col items-center gap-2">
                                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#12151f] font-display text-lg leading-none text-[#ffe45c]" aria-hidden="true">{index + 1}</span>
                                <StepIcon className="h-4 w-4 text-primary" aria-hidden="true" />
                              </div>
                              <div className="min-w-0">
                                <h3 className="text-sm font-bold leading-snug text-ink">{step.title}</h3>
                                <p className="mt-1 text-[13px] leading-relaxed text-muted">{step.body}</p>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                      <p className="mt-3 text-[11px] leading-relaxed text-faint">General tips for students living on their own, with US-general examples. Rules vary by state and country; follow your housing rules, official policies, and local laws when they differ.</p>
                    </div>
                  )}
                    </Card>
                  );
                })}
                {visibleGuides.length < filteredGuides.length && (
                  <div className="flex flex-col items-center gap-1 pt-1">
                    <Button variant="secondary" icon={<ChevronDown className="h-4 w-4" />} onClick={() => setGuideLimit((value) => value + 12)}>Show 12 more guides</Button>
                    <p className="text-xs text-muted">{filteredGuides.length - visibleGuides.length} more matching guides</p>
                  </div>
                )}
              </>
            )}
          </div>

          <aside className="space-y-4 xl:col-span-4">
            <Card className="card-lemon p-5">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#12151f]/60">Pick your next step</p>
              <h2 className="mt-1 font-display text-3xl leading-[1.05] text-[#12151f]">Don’t learn it all tonight.</h2>
              <p className="mt-2 text-sm leading-relaxed text-[#12151f]/75">Choose the guide that matches what’s coming up. One useful skill at a time sticks better than a crash course.</p>
              <div className="mt-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#12151f]/55">Browse by category</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {GUIDE_CATEGORY_LIST.map((category) => (
                    <button
                      key={category}
                      type="button"
                      onClick={() => { setGuideCategory(category); setGuideQuery(""); setGuideLimit(12); setOpenGuide(null); }}
                      className={cn("rounded-full border px-3 py-1.5 text-xs font-bold transition", guideCategory === category ? "border-[#12151f] bg-[#12151f] text-[#ffe45c]" : "border-[#12151f]/20 bg-[#fbf8f0]/70 text-[#12151f] hover:bg-[#fbf8f0]")}
                    >
                      {category} <span className="opacity-60">{categoryCounts[category] ?? 0}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="mt-4">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#12151f]/55">Start here</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {featuredGuides.map((guide) => (
                    <button
                      key={guide.id}
                      type="button"
                      onClick={() => { setGuideCategory(guide.category); setGuideQuery(""); setGuideLimit(12); setOpenGuide(guide.id); }}
                      className={cn("rounded-full border px-3 py-1.5 text-xs font-bold transition", openGuide === guide.id ? "border-[#12151f] bg-[#12151f] text-[#ffe45c]" : "border-[#12151f]/20 bg-[#fbf8f0]/70 text-[#12151f] hover:bg-[#fbf8f0]")}
                    >
                      {guide.title}
                    </button>
                  ))}
                </div>
              </div>
            </Card>
            <Card className="p-5">
              <p className="section-label">Also handy</p>
              <button type="button" onClick={() => setTab("checklists")} className="mt-3 flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-paper/50 px-3.5 py-3 text-left transition hover:border-primary/40">
                <span>
                  <span className="block text-sm font-bold text-ink">Move-in & move-out checklists</span>
                  <span className="mt-0.5 block text-xs text-muted">Check off steps and add your own.</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => setTab("starts")} className="mt-2 flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-paper/50 px-3.5 py-3 text-left transition hover:border-primary/40">
                <span>
                  <span className="block text-sm font-bold text-ink">Procrastinating on something?</span>
                  <span className="mt-0.5 block text-xs text-muted">Break it into a five-minute start.</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              </button>
            </Card>
          </aside>
        </div>
      )}

      {/* ---------------------------- Checklists ------------------------- */}
      {tab === "checklists" && (
        <div className="space-y-5">
          <InlineNotice tone="info">
            <strong className="font-semibold">How this works:</strong> tick steps as you go. Both lists save automatically, so they’re on your phone on move day. Add anything specific to your building or lease.
          </InlineNotice>
          <div className="grid gap-5 lg:grid-cols-2">
            {(["moveIn", "moveOut"] as const).map((listKey) => {
              const items = listKey === "moveIn" ? moveIn : moveOut;
              const done = items.filter((item) => item.done).length;
              const pct = items.length === 0 ? 0 : (done / items.length) * 100;
              const input = listKey === "moveIn" ? newIn : newOut;
              const setInput = listKey === "moveIn" ? setNewIn : setNewOut;
              const listError = listErrors[listKey];
              const title = listKey === "moveIn" ? "Move-in checklist" : "Move-out checklist";
              const blurb = listKey === "moveIn" ? "Before the first night and during the first week." : "The last busy week, so you get your deposit back.";
              return (
                <Card key={listKey} className="flex flex-col overflow-hidden">
                  <div className={cn("p-5 sm:p-6", listKey === "moveIn" ? "card-ink !rounded-none" : "")}>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className={cn("text-[10px] font-bold uppercase tracking-[0.16em]", listKey === "moveIn" ? "text-[#ffe45c]" : "text-muted")}>{listKey === "moveIn" ? "Moving in" : "Moving out"}</p>
                        <h2 className={cn("mt-1 font-display text-3xl leading-none", listKey === "moveIn" ? "text-white" : "text-ink")}>{title}</h2>
                        <p className={cn("mt-1.5 text-xs leading-relaxed", listKey === "moveIn" ? "text-white/65" : "text-muted")}>{blurb}</p>
                      </div>
                      <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl", listKey === "moveIn" ? "bg-[#ffe45c] text-[#12151f]" : "bg-lemon text-[#12151f]")}>
                        <ListChecks className="h-5 w-5" aria-hidden="true" />
                      </span>
                    </div>
                    <div className="mt-4">
                      <div className="mb-1.5 flex items-center justify-between text-xs font-bold">
                        <span className={listKey === "moveIn" ? "text-white/80" : "text-ink"}>{done} of {items.length} done</span>
                        <span className={listKey === "moveIn" ? "text-[#ffe45c]" : "text-primary"}>{Math.round(pct)}%</span>
                      </div>
                      <div className={cn("h-2 overflow-hidden rounded-full", listKey === "moveIn" ? "bg-white/15" : "bg-ink/10")} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={`${title} progress`}>
                        <div className={cn("h-full rounded-full transition-[width] duration-500", listKey === "moveIn" ? "bg-[#ffe45c]" : "bg-primary")} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                    {done > 0 && (
                      <button type="button" onClick={() => setResetChecklistOpen(listKey)} className={cn("mt-3 text-[11px] font-semibold underline underline-offset-2", listKey === "moveIn" ? "text-white/65 hover:text-white" : "text-muted hover:text-ink")}>
                        Uncheck everything to reuse this list
                      </button>
                    )}
                  </div>

                  <ul className="flex-1 divide-y divide-line/70 px-4 sm:px-6">
                    {items.length === 0 && (
                      <li className="py-8 text-center text-sm leading-relaxed text-muted">Nothing here yet. Add your first step below — or keep it simple and add them as you think of them.</li>
                    )}
                    {items.map((item) => (
                      <li key={item.id} className="flex items-start gap-3 py-3">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={item.done}
                          aria-label={`${item.done ? "Uncheck" : "Check off"} ${item.text}`}
                          onClick={() => toggleChecklistItem(listKey, item.id)}
                          className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition", item.done ? "border-success bg-success text-white" : "border-line bg-surface hover:border-primary")}
                        >
                          {item.done && <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />}
                        </button>
                        <span className={cn("min-w-0 flex-1 text-sm leading-relaxed", item.done ? "text-muted line-through" : "text-ink")}>{item.text}</span>
                        <button type="button" className="btn-icon h-7 w-7 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove step: ${item.text}`} title="Remove step" onClick={() => deleteChecklistItem(listKey, item.id)}>
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>

                  <form onSubmit={(event) => addChecklistItem(event, listKey)} className="border-t border-line bg-paper/40 px-4 py-4 sm:px-6" noValidate>
                    <label htmlFor={`add-${listKey}`} className="sr-only">Add a step to the {title.toLowerCase()}</label>
                    <div className="flex gap-2">
                      <Input id={`add-${listKey}`} value={input} onChange={(event) => { setInput(event.target.value); setListErrors((current) => ({ ...current, [listKey]: "" })); }} placeholder={listKey === "moveIn" ? "e.g. Buy a mattress protector" : "e.g. Cancel my gym membership"} invalid={Boolean(listError)} maxLength={160} />
                      <Button type="submit" variant="secondary" icon={<Plus className="h-4 w-4" />} className="shrink-0">Add</Button>
                    </div>
                    {listError && <p className="error-text" role="alert">{listError}</p>}
                  </form>
                </Card>
              );
            })}
          </div>
          <ConfirmDialog
            open={resetChecklistOpen !== null}
            onClose={() => setResetChecklistOpen(null)}
            onConfirm={() => resetChecklistOpen && uncheckChecklist(resetChecklistOpen)}
            title="Uncheck everything?"
            confirmLabel="Uncheck all"
            tone="primary"
          >
            <p>This only clears the checkmarks on the {resetChecklistOpen === "moveIn" ? "move-in" : "move-out"} list. Your steps and any custom additions stay.</p>
          </ConfirmDialog>
        </div>
      )}

      {/* --------------------------- Five-minute starts ------------------- */}
      {tab === "starts" && (
        <div className="grid gap-5 xl:grid-cols-12">
          <div className="space-y-5 xl:col-span-7">
            <section className="card-ink p-5 sm:p-7" aria-labelledby="starts-title">
              <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border-[26px] border-primary/70" aria-hidden="true" />
              <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]"><Timer className="h-3.5 w-3.5" aria-hidden="true" /> Procrastination helper</p>
              <h2 id="starts-title" className="mt-1.5 max-w-xl font-display text-4xl leading-[1.02] sm:text-5xl">You don’t need motivation. You need a five-minute start.</h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-white/70">Tell us what you’re avoiding. We’ll shrink it to the smallest possible first move, give you three simple steps, and start a five-minute timer. When it rings, you can stop with full permission — or keep going.</p>
              <form
                className="relative z-10 mt-4"
                onSubmit={(event) => { event.preventDefault(); generate(); }}
                noValidate
              >
                <label htmlFor="avoiding" className="mb-1.5 block text-xs font-bold text-white/75">What are you avoiding?</label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="avoiding"
                    value={taskInput}
                    onChange={(event) => { setTaskInput(event.target.value); setTaskError(""); }}
                    placeholder="e.g. start my history essay"
                    maxLength={200}
                    className={cn("h-12 w-full flex-1 rounded-xl border border-white/15 bg-white/10 px-3.5 text-sm text-white placeholder:text-white/40 focus:border-[#ffe45c] focus:outline-none focus:ring-2 focus:ring-[#ffe45c]/30", taskError && "border-[#ffb4a2]")}
                    aria-invalid={Boolean(taskError)}
                    aria-describedby="avoiding-hint"
                  />
                  <Button type="submit" variant="lemon" size="md" className="h-12 shrink-0" icon={<Sparkles className="h-4 w-4" />}>Break it down</Button>
                </div>
                {taskError && <p className="mt-2 text-xs font-medium text-[#ffb4a2]" role="alert">{taskError}</p>}
                <p id="avoiding-hint" className="mt-2 text-[11px] text-white/45">Blue Book does this on your device, so it works offline. It’s a nudge, not a rule — adjust the step to fit you.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {["Start my history essay", "Study for chem quiz", "Clean my room", "Email my professor", "Read one chapter"].map((example) => (
                    <button key={example} type="button" onClick={() => generate(example)} className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[11px] font-medium text-white/75 transition hover:border-[#ffe45c]/50 hover:text-white">
                      {example}
                    </button>
                  ))}
                </div>
              </form>
            </section>

            {breakdown && (
              <Card className="animate-fade-up p-5 sm:p-6" aria-labelledby="breakdown-title">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="section-label">Your five-minute start</p>
                    <h3 id="breakdown-title" className="mt-1 font-display text-[2rem] leading-[1.05] text-ink">“{breakdown.task}”</h3>
                  </div>
                  <button type="button" onClick={() => { setBreakdown(null); setRunning(false); setSecondsLeft(300); setFinished(false); setTaskInput(""); }} className="btn-icon h-8 w-8" aria-label="Clear this breakdown"><X className="h-4 w-4" /></button>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl bg-lemon/50 px-4 py-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#12151f] text-[#ffe45c]"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
                  <p className="min-w-0 flex-1 text-sm font-semibold leading-snug text-ink">Tiny first action: {breakdown.tiny}</p>
                </div>

                {/* Timer */}
                <div className="mt-4 rounded-2xl border-2 border-line bg-paper/50 p-4 text-center sm:p-5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted">Five-minute timer</p>
                  <p className="mt-1 font-display text-[4.4rem] leading-none tabular-nums text-ink sm:text-[5rem]" role="timer" aria-live="off">{Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}</p>
                  <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
                    {finished ? "Time’s up. You started — that’s the win. Stop here, or go another five minutes." : running ? "Just do the five-minute version. You can revise your plan after the timer." : "Press start when you’re ready. Nothing to prepare."}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {!running ? (
                      <Button size="lg" icon={<Play className="h-4 w-4" />} onClick={startTimer} disabled={finished && secondsLeft > 0}>{finished ? "Go another five" : secondsLeft < 300 ? "Resume" : "Start 5-minute timer"}</Button>
                    ) : (
                      <Button size="lg" variant="ink" icon={<Pause className="h-4 w-4" />} onClick={() => setRunning(false)}>Pause</Button>
                    )}
                    <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={() => resetTimer(false)}>Reset</Button>
                    {finished && <Button variant="secondary" icon={<Play className="h-4 w-4" />} onClick={() => resetTimer(true)}>Keep going 5 more</Button>}
                  </div>
                </div>

                <ol className="mt-5 space-y-3">
                  {breakdown.steps.map((step, index) => (
                    <li key={step.title} className="flex gap-3.5 rounded-2xl border border-line bg-surface p-4">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line bg-paper font-display text-lg leading-none text-ink" aria-hidden="true">{index + 1}</span>
                      <div className="min-w-0">
                        <h4 className="text-sm font-bold text-ink">{step.title}</h4>
                        <p className="mt-1 text-[13px] leading-relaxed text-muted">{step.body}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </Card>
            )}

            {taskStarts.length > 0 && (
              <Card className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[15px] font-bold text-ink">Starts you’ve begun</h3>
                    <p className="mt-0.5 text-xs text-muted">Starting counts, even when you stop after five minutes. No streaks here.</p>
                  </div>
                  <Pill tone="muted">{pluralize(taskStarts.length, "start")}</Pill>
                </div>
                <ul className="mt-3 space-y-1.5">
                  {taskStarts.slice(0, 6).map((entry) => (
                    <li key={entry.id} className="flex items-center gap-2.5 rounded-xl bg-paper/60 px-3 py-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-success/15 text-success"><Check className="h-3.5 w-3.5" aria-hidden="true" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-ink">{entry.task}</span>
                        <span className="block text-[11px] text-muted">{timeAgo(entry.at)}</span>
                      </span>
                      <button type="button" className="btn-icon h-7 w-7 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove start: ${entry.task}`} title="Remove from history" onClick={() => mutate((current) => ({ ...current, taskStarts: current.taskStarts.filter((item) => item.id !== entry.id) }))}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
                {taskStarts.length > 6 && <p className="mt-2 text-[11px] text-muted">Showing the 6 most recent of {taskStarts.length} starts.</p>}
              </Card>
            )}
          </div>

          <aside className="space-y-4 xl:col-span-5">
            <Card className="p-5 sm:p-6">
              <div className="flex items-center gap-3">
                <span className="icon-tile text-primary"><Lightbulb className="h-5 w-5" aria-hidden="true" /></span>
                <div>
                  <p className="section-label">Time-management coaching</p>
                  <h2 className="text-[15px] font-bold text-ink">Five ideas that make starting easier</h2>
                </div>
              </div>
              <ul className="mt-4 space-y-4">
                {[
                  { title: "Make it smaller", body: "If a task feels heavy, the version in your head is too big. Shrink it until it takes five minutes. You can always choose to do another five." },
                  { title: "Decide when, not just what", body: "“After dinner, I’ll open my notes” works better than “I should study tonight.” Pair the start with something you already do every day." },
                  { title: "Start before you feel ready", body: "Motivation usually shows up after you begin, not before. Give it five minutes and let motivation catch up." },
                  { title: "Rest without earning it", body: "You don’t have to finish everything to deserve a break. A timer that ends is a real ending." },
                  { title: "Make the next step obvious", body: "Leave the book open on the desk, the doc on screen, the shoes by the door. Future-you will thank present-you." },
                ].map((tip, index) => (
                  <li key={tip.title} className="flex gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-paper font-display text-base leading-none text-primary" aria-hidden="true">{index + 1}</span>
                    <div>
                      <p className="text-sm font-bold text-ink">{tip.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted">{tip.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>

            <Card className="p-5">
              <p className="section-label">Honest note</p>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Procrastination is often about stress, perfectionism, or not knowing where to begin — not laziness. This helper lowers the first step. If you’re feeling stuck or overwhelmed most days, talking to a counselor at your campus health center can help, and Blue Book’s <span className="font-semibold text-ink">Get help now</span> resources in Settings are there any time.
              </p>
            </Card>
          </aside>
        </div>
      )}

      {/* ------------------------------ Habits --------------------------- */}
      {tab === "habits" && (
        <div className="grid gap-5 xl:grid-cols-12">
          <div className="space-y-5 xl:col-span-8">
            <section className="card-lemon p-5 sm:p-6" aria-labelledby="habits-title">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="max-w-xl">
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#12151f]/60">Gentle habits</p>
                  <h2 id="habits-title" className="mt-1 font-display text-4xl leading-[1.02] text-[#12151f]">Streaks that let you be human.</h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#12151f]/75">Log a habit when you do it. Skip a day when life happens — a skip never breaks your streak and never costs you anything. No red warnings, no guilt, no “you lost it” pop-ups.</p>
                </div>
                <div className="flex shrink-0 gap-3">
                  <div className="rounded-2xl border border-[#12151f]/10 bg-[#fbf8f0]/80 px-4 py-3 text-center">
                    <p className="font-display text-3xl leading-none text-[#12151f]">{habitsDoneThisWeek}</p>
                    <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-[#12151f]/55">Done this week</p>
                  </div>
                  <div className="rounded-2xl border border-[#12151f]/10 bg-[#fbf8f0]/80 px-4 py-3 text-center">
                    <p className="font-display text-3xl leading-none text-[#12151f]">{habits.length}</p>
                    <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-[#12151f]/55">Habits</p>
                  </div>
                </div>
              </div>
            </section>

            {/* Add habit */}
            <Card className="p-5">
              <h3 className="text-[15px] font-bold text-ink">Add a habit</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted">Make it small and specific: “Drink water with lunch” is easier to keep than “be healthier”.</p>
              <form onSubmit={addHabit} className="mt-3 space-y-3" noValidate>
                <div>
                  <p className="label">Pick an icon</p>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Habit icon">
                    {HABIT_EMOJIS.map((emoji) => (
                      <button key={emoji} type="button" onClick={() => setHabitEmoji(emoji)} aria-pressed={habitEmoji === emoji} aria-label={`Icon ${emoji}`} className={cn("flex h-10 w-10 items-center justify-center rounded-xl border text-lg transition", habitEmoji === emoji ? "border-primary bg-primary/10 scale-105" : "border-line bg-paper/50 hover:border-primary/35")}>
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                  <div className="flex-1">
                    <label htmlFor="habit-name" className="sr-only">Habit name</label>
                    <Input id="habit-name" value={habitName} onChange={(event) => { setHabitName(event.target.value); setHabitError(""); }} placeholder="e.g. Walk 15 minutes outside" invalid={Boolean(habitError)} maxLength={80} />
                    {habitError && <p className="error-text" role="alert">{habitError}</p>}
                  </div>
                  <Button type="submit" icon={<Plus className="h-4 w-4" />} className="shrink-0" disabled={!habitName.trim()}>Add habit</Button>
                </div>
              </form>
            </Card>

            {habits.length === 0 ? (
              <EmptyState
                icon={<Heart className="h-6 w-6" />}
                title="No habits yet"
                description="Start with one tiny thing you want to do more often. You can skip any day without breaking it, so there’s no pressure to be perfect."
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {habits.map((habit) => {
                  const doneToday = habit.days.includes(todayKey);
                  const skippedToday = habit.skips.includes(todayKey);
                  const streak = habitStreak(habit, now);
                  const doneThisWeek = habit.days.filter((day) => weekDates.some((date) => localIso(date) === day)).length;
                  return (
                    <Card key={habit.id} className="flex flex-col p-5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-line bg-paper text-xl" aria-hidden="true">{habit.emoji}</span>
                          <div className="min-w-0">
                            <h3 className="text-[15px] font-bold leading-snug text-ink">{habit.name}</h3>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <Pill tone={streak > 0 ? "lemon" : "muted"}>
                                {streak > 0 ? `${streak}-day streak` : "Fresh start"}
                              </Pill>
                              {skippedToday && <Pill tone="success">Skipped today · protected</Pill>}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-0.5">
                          <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit habit ${habit.name}`} title="Edit habit" onClick={() => openEditHabit(habit)}><Pencil className="h-3.5 w-3.5" /></button>
                          <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete habit ${habit.name}`} title="Delete habit" onClick={() => setDeleteHabit(habit)}><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </div>

                      {/* Week dots */}
                      <div className="mt-5">
                        <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                          <span>This week</span>
                          <span className="normal-case tracking-normal font-semibold">{doneThisWeek} done{habit.skips.some((day) => weekDates.some((date) => localIso(date) === day)) ? ` · ${habit.skips.filter((day) => weekDates.some((date) => localIso(date) === day)).length} skipped` : ""}</span>
                        </div>
                        <div className="grid grid-cols-7 gap-1.5">
                          {weekDates.map((date, index) => {
                            const key = localIso(date);
                            const done = habit.days.includes(key);
                            const skipped = habit.skips.includes(key);
                            const isToday = key === todayKey;
                            const isFuture = date.getTime() > today.getTime();
                            const label = `${["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][index]} ${formatDateLong(date)}: ${done ? "done" : skipped ? "skipped" : isFuture ? "upcoming" : isToday ? "not logged yet" : "not logged"}`;
                            return (
                              <div key={key} className="flex flex-col items-center gap-1">
                                <span className={cn("text-[9px] font-bold uppercase", isToday ? "text-primary" : "text-faint")} aria-hidden="true">{["M", "T", "W", "T", "F", "S", "S"][index]}</span>
                                <span
                                  title={label}
                                  aria-label={label}
                                  role="img"
                                  className={cn(
                                    "flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold transition",
                                    done ? "border-primary bg-primary text-primary-ink" : skipped ? "border-mint bg-mint/50 text-ink" : isFuture ? "border-dashed border-line bg-transparent text-transparent" : isToday ? "border-2 border-dashed border-primary/60 bg-primary/[0.06] text-transparent" : "border-line bg-paper/40 text-transparent",
                                  )}
                                >
                                  {done ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" /> : skipped ? "–" : "·"}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="mt-5 flex flex-wrap gap-2 border-t border-line/70 pt-4">
                        <Button
                          size="sm"
                          variant={doneToday ? "secondary" : "primary"}
                          icon={<Check className="h-3.5 w-3.5" />}
                          onClick={() => toggleHabitDone(habit)}
                          aria-pressed={doneToday}
                          className={cn("flex-1", doneToday && "!border-success !bg-success/10 !text-ink")}
                        >
                          {doneToday ? "Done today" : "Mark done today"}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => toggleHabitSkip(habit)}
                          aria-pressed={skippedToday}
                          className={cn(skippedToday && "!border-primary !bg-primary/[0.07] !text-primary")}
                        >
                          {skippedToday ? "Undo skip" : "Skip today"}
                        </Button>
                      </div>
                      <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
                        {doneToday ? "Logged for today. Tap again if you marked it by mistake." : skippedToday ? "Today is a skip day. Your streak is protected; nothing is lost." : "A skip day is there for when life happens. It never breaks your streak."}
                      </p>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          <aside className="space-y-4 xl:col-span-4">
            <Card className="p-5">
              <p className="section-label">How gentle streaks work</p>
              <ul className="mt-2 space-y-2.5 text-xs leading-relaxed text-muted">
                <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> <span><strong className="font-semibold text-ink">Done days</strong> add a day to your streak.</span></li>
                <li className="flex gap-2"><span className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-mint text-[10px] font-bold text-ink" aria-hidden="true">–</span> <span><strong className="font-semibold text-ink">Skip days</strong> protect your streak without adding to it. Use them for travel, sick days, or just a break.</span></li>
                <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" /> <span>Your streak waits patiently during the day. It only counts yesterday if you haven’t logged today yet.</span></li>
                <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" /> <span>There are no penalties and no streak-loss messages. Missing a day is information, not failure — start again when it fits.</span></li>
              </ul>
            </Card>
            <Card className="p-5">
              <p className="section-label">Keep it small</p>
              <p className="mt-2 text-xs leading-relaxed text-muted">If a habit keeps slipping, shrink it until it feels almost too easy: one page, five minutes, one glass of water. Consistency grows from small wins, not big promises.</p>
              <button type="button" onClick={() => setTab("starts")} className="link mt-2 inline-flex items-center gap-1 text-xs">Need help starting? Try a 5-minute start <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></button>
            </Card>
          </aside>

          {/* Edit habit modal */}
          <Modal
            open={Boolean(editHabit)}
            onClose={() => setEditHabit(null)}
            title="Edit habit"
            size="sm"
            footer={
              <>
                <Button variant="secondary" onClick={() => setEditHabit(null)}>Cancel</Button>
                <Button type="submit" form="edit-habit-form">Save changes</Button>
              </>
            }
          >
            <form id="edit-habit-form" onSubmit={saveEditHabit} className="space-y-4" noValidate>
              <div>
                <p className="label">Icon</p>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Habit icon">
                  {HABIT_EMOJIS.map((emoji) => (
                    <button key={emoji} type="button" onClick={() => setEditEmoji(emoji)} aria-pressed={editEmoji === emoji} aria-label={`Icon ${emoji}`} className={cn("flex h-10 w-10 items-center justify-center rounded-xl border text-lg transition", editEmoji === emoji ? "border-primary bg-primary/10 scale-105" : "border-line bg-paper/50 hover:border-primary/35")}>
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
              <Field label="Habit name" htmlFor="edit-habit-name" error={editError}>
                <Input id="edit-habit-name" value={editName} onChange={(event) => { setEditName(event.target.value); setEditError(""); }} invalid={Boolean(editError)} maxLength={80} autoFocus />
              </Field>
              <p className="text-xs leading-relaxed text-muted">Editing the name or icon keeps all your logged days and skips. To start over with an empty history, delete the habit and add it again.</p>
            </form>
          </Modal>
        </div>
      )}

      <ConfirmDialog open={Boolean(deleteHabit)} onClose={() => setDeleteHabit(null)} onConfirm={confirmDeleteHabit} title="Delete this habit?" confirmLabel="Delete habit">
        <p>“{deleteHabit?.name}” and its history of {pluralize(deleteHabit?.days.length ?? 0, "done day")} and {pluralize(deleteHabit?.skips.length ?? 0, "skip day")} will be removed. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}
