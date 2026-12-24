import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle, BookOpen, CalendarDays, Check, ChevronRight, Clock, Copy, ExternalLink, Flag,
  Image as ImageIcon, Info, MapPin, MessageSquare, Pencil, Plus, Printer, RotateCw, Search, Send,
  ShoppingCart, Sparkles, Trash2, Upload, Users, Utensils, Volume2, X,
} from "lucide-react";
import { useApp, type UserProfile } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import {
  Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState,
  Modal, PageHeader, Pill, SectionTitle, Select, Tabs, Textarea,
} from "../components/ui";
import { cn, fileToDataUrl, formatDate, formatDateTime, formatTime, timeAgo, uid } from "../lib/utils";

/* ================================ Types =============================== */

type CampusTab = "events" | "map" | "roommates" | "lost";
type PlaceType = "study" | "printer" | "quiet" | "food" | "other";

interface CampusEvent {
  id: string;
  title: string;
  description: string;
  startAt: string;
  endAt?: string;
  location: string;
  tags: string[];
  freeFood: boolean;
  community?: boolean;
  submittedBy?: string;
}

interface Place {
  id: string;
  name: string;
  type: PlaceType;
  building: string;
  floor: string;
  hours: string;
  description: string;
  x: number;
  y: number;
}

interface CrowdReport {
  id: string;
  placeId: string;
  noise: number;
  crowd: number;
  note: string;
  reportedAt: string;
  status: "approved" | "pending";
  flagged?: boolean;
  reporter?: string;
}

interface Chore {
  id: string;
  name: string;
  rotation: string[];
  current: number;
  done: boolean;
}

interface SharedGrocery {
  id: string;
  name: string;
  qty: string;
  addedBy: string;
  done: boolean;
}

interface RoommateState {
  household: string;
  members: string[];
  chores: Chore[];
  quietHours: { start: string; end: string };
  sharedGroceries: SharedGrocery[];
}

interface Claim {
  id: string;
  name: string;
  message: string;
  at: string;
}

interface LostFoundPost {
  id: string;
  type: "lost" | "found";
  title: string;
  location: string;
  date: string;
  description: string;
  image: string | null;
  contactName: string;
  status: "open" | "returned";
  claims: Claim[];
}

interface CampusState {
  rsvps: string[];
  addedEventIds: string[];
  customEvents: CampusEvent[];
  lostFound: LostFoundPost[];
  crowdReports: CrowdReport[];
  roommate: RoommateState;
}

/* ============================== Static data =========================== */

function at(daysFromNow: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

const CAMPUS_EVENTS: CampusEvent[] = [
  {
    id: "evt-free-pizza", title: "Free Pizza & Student Org Fair", description: "Meet 20+ student clubs over free pizza in the quad. Low-pressure way to see what fits your week.", startAt: at(1, 17, 0), endAt: at(1, 19, 30), location: "Main Quad, tents by the fountain", tags: ["clubs", "free food", "social"], freeFood: true,
  },
  {
    id: "evt-career-fair", title: "Spring Internship & Career Fair", description: "Bring a printed resume. Recruiters from local nonprofits, labs, and tech teams. Business casual recommended.", startAt: at(3, 11, 0), endAt: at(3, 15, 0), location: "Student Center, Ballroom B", tags: ["career", "internships"], freeFood: false,
  },
  {
    id: "evt-study-jam", title: "Late-Night Study Jam with Snacks", description: "Quiet study rooms, peer tutors for math and writing, and free granola bars and tea. Stay 20 minutes or 3 hours.", startAt: at(2, 19, 0), endAt: at(2, 23, 0), location: "Library, 2nd floor group tables", tags: ["academic", "free food", "study"], freeFood: true,
  },
  {
    id: "evt-wellness", title: "Pet Therapy & Tea on the Lawn", description: "Certified therapy dogs and free herbal tea. A calm 15-minute break between classes; no sign-up needed.", startAt: at(4, 12, 0), endAt: at(4, 14, 0), location: "Engineering Lawn", tags: ["wellness", "free food"], freeFood: true,
  },
  {
    id: "evt-open-mic", title: "Student Open Mic Night", description: "Sign up on the spot for five-minute slots: poetry, music, comedy. Free cocoa for the first 50 people.", startAt: at(5, 18, 30), endAt: at(5, 21, 0), location: "Campus Coffee House, lower level", tags: ["arts", "social", "free food"], freeFood: true,
  },
  {
    id: "evt-volunteer", title: "Community Garden Volunteer Morning", description: "Help plant the spring beds at the campus garden. Gloves and tools provided. Two-hour shifts, come and go.", startAt: at(6, 9, 0), endAt: at(6, 12, 0), location: "North Campus Garden (behind the greenhouse)", tags: ["volunteering", "wellness"], freeFood: true,
  },
  {
    id: "evt-intramurals", title: "Intramural Soccer Kickoff", description: "Casual 7-on-7 games for all skill levels. Free team sign-up after the games.", startAt: at(7, 16, 0), endAt: at(7, 18, 0), location: "East Fields, Field 2", tags: ["sports", "social"], freeFood: false,
  },
];

const PLACES: Place[] = [
  { id: "lib-3", name: "Silent Study Floor", type: "quiet", building: "Main Library", floor: "3rd floor", hours: "7 a.m.–2 a.m. during term", description: "Individual desks with lamps and power. No talking, no phone calls. Best for deep reading and exam prep.", x: 150, y: 108 },
  { id: "lib-2", name: "Group Study Tables", type: "study", building: "Main Library", floor: "2nd floor", hours: "7 a.m.–2 a.m. during term", description: "Large tables and rolling whiteboards. Group rooms can be booked at the front desk for two-hour blocks.", x: 150, y: 205 },
  { id: "lib-1", name: "Library Printers & Scanners", type: "printer", building: "Main Library", floor: "1st floor, near the stairs", hours: "8 a.m.–10 p.m.", description: "Two black-and-white printers, one color printer, and a flatbed scanner. Add paper credit at the kiosk.", x: 84, y: 155 },
  { id: "union-quiet", name: "Reading Room", type: "quiet", building: "Student Union", floor: "2nd floor", hours: "9 a.m.–9 p.m.", description: "High-backed chairs and soft lighting. Quiet conversation is okay; speakerphone is not.", x: 336, y: 86 },
  { id: "eng-305", name: "Engineering Study Lounge", type: "study", building: "Engineering Hall", floor: "3rd floor, room 305", hours: "8 a.m.–11 p.m.", description: "Whiteboard walls, standing desks, and a coffee machine. Popular before physics and circuits exams.", x: 476, y: 126 },
  { id: "sci-120", name: "Science Building Printer", type: "printer", building: "Science Center", floor: "1st floor, room 120", hours: "7 a.m.–8 p.m.", description: "One black-and-white printer and a stapler. Usually quieter than the library printers at midday.", x: 470, y: 252 },
  { id: "student-center", name: "Food Court & Grill", type: "food", building: "Student Center", floor: "Ground floor", hours: "7:30 a.m.–8 p.m., 10 p.m. late weekdays", description: "Grill, salad bar, and a rotating soup. Busiest from noon to 1:15 p.m. and 6 to 7 p.m.", x: 300, y: 314 },
  { id: "dining-hall", name: "Maple Dining Commons", type: "food", building: "Maple Hall", floor: "Ground floor", hours: "7 a.m.–9 p.m.", description: "All-you-care-to-eat dining hall. Quiet side room on the left is good for a meal with a textbook.", x: 228, y: 226 },
  { id: "rec-center", name: "Recreation Center", type: "other", building: "Recreation Center", floor: "Entrance", hours: "6 a.m.–11 p.m.", description: "Gym, pool, and locker rooms. Student ID opens the door. Day-use lockers are free.", x: 560, y: 330 },
];

const TYPE_META: Record<PlaceType, { label: string; color: string; icon: React.ComponentType<{ className?: string }> }> = {
  study: { label: "Study spot", color: "#1f4bff", icon: BookOpen },
  printer: { label: "Printer", color: "#7651d8", icon: Printer },
  quiet: { label: "Quiet floor", color: "#1f8a68", icon: Volume2 },
  food: { label: "Food", color: "#e0613d", icon: Utensils },
  other: { label: "Other", color: "#a86a00", icon: MapPin },
};

const ISSUE_OPTIONS = [
  { value: "dishes", label: "Dishes piling up" },
  { value: "noise", label: "Noise at night" },
  { value: "guests", label: "Guests without a heads-up" },
  { value: "cleaning", label: "Shared cleaning" },
  { value: "temperature", label: "Room temperature" },
  { value: "bills", label: "Splitting bills" },
  { value: "other", label: "Something else" },
];

const MODERATION_WORDS = /\b(buy|sell|sale|cheap|promo|discount|bitcoin|crypto|cashapp|venmo|zelle|whatsapp|telegram|dm me|click here)\b/i;

function looksFlagged(text: string): boolean {
  return /https?:\/\/|www\.|\.com\b/i.test(text) || MODERATION_WORDS.test(text);
}

/* ============================= Normalizing ============================ */

function emptyCampus(): CampusState {
  return {
    rsvps: [],
    addedEventIds: [],
    customEvents: [],
    lostFound: [],
    crowdReports: [],
    roommate: {
      household: "My place",
      members: ["You"],
      chores: [],
      quietHours: { start: "23:00", end: "08:00" },
      sharedGroceries: [],
    },
  };
}

function normalizeCampus(raw: Partial<CampusState> | null | undefined): CampusState {
  const base = emptyCampus();
  if (!raw || typeof raw !== "object") return base;
  const rm = (raw.roommate ?? {}) as Partial<RoommateState>;
  return {
    rsvps: Array.isArray(raw.rsvps) ? raw.rsvps.filter((item): item is string => typeof item === "string") : [],
    addedEventIds: Array.isArray(raw.addedEventIds) ? raw.addedEventIds.filter((item): item is string => typeof item === "string") : [],
    customEvents: Array.isArray(raw.customEvents) ? raw.customEvents.filter((item) => item && item.id && item.title) : [],
    lostFound: Array.isArray(raw.lostFound)
      ? raw.lostFound.map((post) => ({
          ...post,
          image: post.image ?? null,
          status: post.status === "returned" ? "returned" : "open",
          claims: Array.isArray(post.claims) ? post.claims : [],
        }))
      : [],
    crowdReports: Array.isArray(raw.crowdReports) ? raw.crowdReports.map((report) => ({ ...report, status: report.status === "pending" ? "pending" : "approved" })) : [],
    roommate: {
      household: typeof rm.household === "string" && rm.household.trim() ? rm.household : base.roommate.household,
      members: Array.isArray(rm.members) && rm.members.length > 0 ? rm.members.map(String) : base.roommate.members,
      chores: Array.isArray(rm.chores)
        ? rm.chores.map((chore) => ({
            id: chore.id || uid("ch"),
            name: String(chore.name ?? "Chore"),
            rotation: Array.isArray(chore.rotation) && chore.rotation.length > 0 ? chore.rotation.map(String) : ["You"],
            current: Number.isFinite(Number(chore.current)) ? Math.max(0, Math.abs(Math.round(Number(chore.current)))) : 0,
            done: Boolean(chore.done),
          }))
        : [],
      quietHours: {
        start: rm.quietHours?.start ?? "23:00",
        end: rm.quietHours?.end ?? "08:00",
      },
      sharedGroceries: Array.isArray(rm.sharedGroceries)
        ? rm.sharedGroceries.map((item) => ({ id: item.id || uid("sg"), name: String(item.name ?? ""), qty: String(item.qty ?? "1"), addedBy: String(item.addedBy ?? "You"), done: Boolean(item.done) }))
        : [],
    },
  };
}

/* ================================ Page ================================ */

export default function CampusPage() {
  useDocumentTitle("Campus life");
  const { profile, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") as CampusTab | null;
  const tab: CampusTab = rawTab && ["events", "map", "roommates", "lost"].includes(rawTab) ? rawTab : "events";

  const { data, loading, error, reload } = useApi<{ data: Partial<CampusState> | null; updatedAt: string | null }>("/api/state/campus");
  const [state, setState] = useState<CampusState | null>(null);
  const stateRef = useRef<CampusState | null>(null);
  const initialized = useRef(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const applyState = useCallback((next: CampusState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const persist = useCallback(async (next: CampusState, successMessage?: string) => {
    applyState(next);
    setSaveState("saving");
    try {
      const result = await api<{ queued?: boolean; offline?: boolean }>("/api/state/campus", { method: "PUT", body: { data: next } });
      setSaveState("saved");
      if (result?.queued) toast("Saved on this device. It will sync when you reconnect.", "info");
      else if (successMessage) toast(successMessage, "success");
    } catch (err) {
      setSaveState("error");
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    }
  }, [applyState, toast]);

  const mutate = useCallback((updater: (current: CampusState) => CampusState, successMessage?: string) => {
    const current = stateRef.current;
    if (!current) return;
    void persist(updater(current), successMessage);
  }, [persist]);

  useEffect(() => {
    if (initialized.current || !data) return;
    initialized.current = true;
    applyState(normalizeCampus(data.data));
    setSaveState("saved");
  }, [data, applyState]);

  const setTab = (next: CampusTab) => setSearchParams(next === "events" ? {} : { tab: next }, { replace: true });

  if (loading && !state) {
    return (
      <div>
        <div className="mb-6">
          <div className="skeleton h-4 w-28" />
          <div className="skeleton mt-3 h-12 w-80 max-w-full" />
        </div>
        <LoadingState rows={3} label="Loading campus life" />
      </div>
    );
  }
  if (error && !state) {
    return (
      <div>
        <PageHeader eyebrow="Campus" title="Campus life, less guesswork." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!state) return null;

  const tabItems = [
    { id: "events" as const, label: "Events", icon: <CalendarDays className="h-3.5 w-3.5" />, count: CAMPUS_EVENTS.length + state.customEvents.length },
    { id: "map" as const, label: "Campus map", icon: <MapPin className="h-3.5 w-3.5" /> },
    { id: "roommates" as const, label: "Roommates", icon: <Users className="h-3.5 w-3.5" /> },
    { id: "lost" as const, label: "Lost & found", icon: <Search className="h-3.5 w-3.5" />, count: state.lostFound.filter((post) => post.status === "open").length || undefined },
  ];

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Campus"
        title="Campus life, less guesswork."
        description="Find events (and free food), check how busy the library is, split chores without the awkward talk, and get lost items back to their people. Community info here is unverified and needs moderation before any public launch."
        actions={
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted" role="status" aria-live="polite">
            {saveState === "saving" ? <><span className="h-2 w-2 animate-pulse rounded-full bg-warning" /> Saving…</> : saveState === "error" ? <><span className="h-2 w-2 rounded-full bg-danger" /> Not saved</> : <><Check className="h-3.5 w-3.5 text-success" /> Saved to your account</>}
          </span>
        }
      />

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={tabItems} value={tab} onChange={setTab} ariaLabel="Campus sections" />
      </div>

      {tab === "events" && <EventsSection state={state} mutate={mutate} toast={toast} profile={profile} />}
      {tab === "map" && <MapSection state={state} mutate={mutate} />}
      {tab === "roommates" && <RoommatesSection state={state} mutate={mutate} toast={toast} />}
      {tab === "lost" && <LostFoundSection state={state} mutate={mutate} toast={toast} profile={profile} />}
    </div>
  );

}

/* ====================== Sections (top-level) ======================= */

  /* ============================== Events ============================= */

  function EventsSection({ state, mutate, toast, profile }: { state: CampusState; mutate: (updater: (current: CampusState) => CampusState, message?: string) => void; toast: (message: string, tone?: "default" | "success" | "danger" | "info") => void; profile: UserProfile }) {
    const [query, setQuery] = useState("");
    const [activeTags, setActiveTags] = useState<string[]>([]);
    const [freeFoodOnly, setFreeFoodOnly] = useState(false);
    const [submitOpen, setSubmitOpen] = useState(false);
    const [addingId, setAddingId] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<CampusEvent | null>(null);

    const allEvents = useMemo(() => [...CAMPUS_EVENTS, ...state.customEvents].sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()), [state.customEvents]);
    const allTags = useMemo(() => {
      const set = new Set<string>();
      allEvents.forEach((event) => event.tags.forEach((tag) => set.add(tag.toLowerCase())));
      return [...set].sort();
    }, [allEvents]);

    const interestTags = useMemo(() => {
      const words = (profile.interests ?? []).join(" ").toLowerCase().match(/[a-z]{3,}/g) ?? [];
      const stop = new Set(["and", "the", "with", "for", "into", "about", "from"]);
      return [...new Set(words.filter((word) => !stop.has(word)))];
    }, [profile.interests]);

    const filtered = allEvents.filter((event) => {
      const q = query.trim().toLowerCase();
      if (q && !`${event.title} ${event.description} ${event.location} ${event.tags.join(" ")}`.toLowerCase().includes(q)) return false;
      if (freeFoodOnly && !event.freeFood) return false;
      if (activeTags.length > 0 && !activeTags.every((tag) => event.tags.map((t) => t.toLowerCase()).includes(tag))) return false;
      return true;
    });

    const toggleTag = (tag: string) => setActiveTags((current) => (current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag]));

    const addToCalendar = async (event: CampusEvent) => {
      setAddingId(event.id);
      try {
        const startAt = event.startAt;
        // Campus events are general personal calendar entries; keep the end time when present.
        await api("/api/calendar/events", { method: "POST", body: { title: event.title, description: `${event.description}\n\nLocation: ${event.location}${event.freeFood ? "\nFree food: yes" : ""}`, startAt, endAt: event.endAt, type: "personal", priority: 2 } });
        mutate((current) => ({ ...current, addedEventIds: [...new Set([...current.addedEventIds, event.id])] }), `“${event.title}” added to your calendar.`);
        window.dispatchEvent(new Event("bb:calendar-updated"));
      } catch (err) {
        const message = errorMessage(err);
        if (message) toast(message, "danger");
      } finally {
        setAddingId(null);
      }
    };

    const toggleRsvp = (eventId: string) => {
      mutate((current) => ({ ...current, rsvps: current.rsvps.includes(eventId) ? current.rsvps.filter((id) => id !== eventId) : [...current.rsvps, eventId] }));
    };

    const deleteCommunityEvent = (event: CampusEvent) => {
      mutate((current) => ({ ...current, customEvents: current.customEvents.filter((item) => item.id !== event.id), rsvps: current.rsvps.filter((id) => id !== event.id), addedEventIds: current.addedEventIds.filter((id) => id !== event.id) }), "Community event removed.");
      setDeleteTarget(null);
    };

    return (
      <div className="space-y-5">
        <div className="card-ink p-5 sm:p-6">
          <div className="pointer-events-none absolute -right-16 -top-20 h-52 w-52 rounded-full border-[24px] border-[#ffe45c]/85" aria-hidden="true" />
          <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-xl">
              <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> This week on campus</p>
              <h2 className="mt-1.5 font-display text-3xl leading-[1.03] sm:text-4xl">Things worth leaving your room for.</h2>
              <p className="mt-2 text-sm leading-relaxed text-white/70">Filter by what you care about and by free food. Add anything to your calendar so it shows up next to your deadlines.</p>
            </div>
            <Button variant="lemon" icon={<Plus className="h-4 w-4" />} onClick={() => setSubmitOpen(true)}>Submit an event</Button>
          </div>
        </div>

        <InlineNotice tone="mock">
          Events are a sample campus feed plus events students submit on this account. Always confirm time and room on the official campus calendar. Community-submitted events need moderation before a public launch.
        </InlineNotice>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
              <label htmlFor="campus-event-search" className="sr-only">Search campus events</label>
              <input id="campus-event-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search events, food, clubs…" className="input pl-9" />
            </div>
            <button type="button" onClick={() => setFreeFoodOnly((value) => !value)} aria-pressed={freeFoodOnly} className={cn("inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition", freeFoodOnly ? "border-transparent bg-lemon text-[#12151f]" : "border-line bg-surface text-ink hover:border-primary/40")}>
              <Utensils className="h-4 w-4" aria-hidden="true" /> Free food only
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {interestTags.length > 0 && (
              <>
                <span className="mr-1 self-center text-[11px] font-bold uppercase tracking-wider text-muted">Your interests:</span>
                {interestTags.slice(0, 4).map((tag) => {
                  const matched = allTags.find((item) => item.includes(tag));
                  if (!matched) return null;
                  return (
                    <button key={tag} type="button" onClick={() => toggleTag(matched)} aria-pressed={activeTags.includes(matched)} className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold capitalize transition", activeTags.includes(matched) ? "border-primary bg-primary text-primary-ink" : "border-primary/25 bg-primary/[0.06] text-primary hover:border-primary/50")}>{matched}</button>
                  );
                })}
              </>
            )}
            <span className="mx-1 self-center text-[11px] font-bold uppercase tracking-wider text-muted">{interestTags.length > 0 ? "All tags:" : "Filter by tag:"}</span>
            {allTags.map((tag) => (
              <button key={tag} type="button" onClick={() => toggleTag(tag)} aria-pressed={activeTags.includes(tag)} className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold capitalize transition", activeTags.includes(tag) ? "border-ink bg-ink text-paper" : "border-line bg-surface text-muted hover:border-primary/40 hover:text-ink")}>{tag}</button>
            ))}
            {(activeTags.length > 0 || freeFoodOnly || query.trim()) && (
              <button type="button" onClick={() => { setActiveTags([]); setFreeFoodOnly(false); setQuery(""); }} className="link px-2 text-xs">Clear filters</button>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={<CalendarDays className="h-6 w-6" />}
            title="No events match those filters"
            description="Try clearing a tag or the free-food switch. You can also submit an event you heard about."
            action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setSubmitOpen(true)}>Submit an event</Button>}
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {filtered.map((event) => {
              const date = new Date(event.startAt);
              const added = state.addedEventIds.includes(event.id);
              const rsvp = state.rsvps.includes(event.id);
              const interestsHit = interestTags.some((tag) => event.tags.some((item) => item.toLowerCase().includes(tag)));
              return (
                <Card key={event.id} className="flex flex-col p-5">
                  <div className="flex items-start gap-3">
                    <span className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl border border-line bg-paper text-center">
                      <span className="text-[9px] font-bold uppercase tracking-wider text-muted">{date.toLocaleDateString("en-US", { month: "short" })}</span>
                      <span className="font-display text-2xl leading-none text-ink">{date.getDate()}</span>
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {event.freeFood && <Pill tone="lemon" icon={<Utensils className="h-3 w-3" aria-hidden="true" />}>Free food</Pill>}
                        {interestsHit && <Pill tone="primary">Matches your interests</Pill>}
                        {event.community && <Pill tone="muted">Community submitted</Pill>}
                      </div>
                      <h3 className="mt-1.5 text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">{event.title}</h3>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                        <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" /> {formatDate(date, { weekday: "short" })} · {formatTime(event.startAt)}{event.endAt ? `–${formatTime(event.endAt)}` : ""}</span>
                        <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" aria-hidden="true" /> {event.location}</span>
                      </p>
                    </div>
                  </div>
                  <p className="mt-3 flex-1 text-sm leading-relaxed text-muted">{event.description}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {event.tags.map((tag) => <span key={tag} className="rounded-full bg-ink/[0.055] px-2 py-0.5 text-[10px] font-semibold capitalize text-muted">#{tag}</span>)}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
                    {added ? (
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-success/10 px-3 py-2 text-xs font-bold text-success"><Check className="h-3.5 w-3.5" aria-hidden="true" /> In your calendar</span>
                    ) : (
                      <Button size="sm" variant="primary" loading={addingId === event.id} icon={addingId === event.id ? undefined : <CalendarDays className="h-3.5 w-3.5" />} onClick={() => void addToCalendar(event)}>Add to calendar</Button>
                    )}
                    <Button size="sm" variant={rsvp ? "lemon" : "secondary"} icon={<Check className="h-3.5 w-3.5" />} onClick={() => toggleRsvp(event.id)}>{rsvp ? "Interested" : "I’m interested"}</Button>
                    {event.community && (
                      <button type="button" onClick={() => setDeleteTarget(event)} className="btn-icon ml-auto h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete community event ${event.title}`}><Trash2 className="h-3.5 w-3.5" /></button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        <SubmitEventModal open={submitOpen} onClose={() => setSubmitOpen(false)} onSubmit={(event) => {
          mutate((current) => ({ ...current, customEvents: [...current.customEvents, event] }), "Event submitted. It is on the board for this account.");
          setSubmitOpen(false);
        }} />

        <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Remove this community event?" confirmLabel="Remove event" onConfirm={() => { if (deleteTarget) deleteCommunityEvent(deleteTarget); }}>
          <p>“{deleteTarget?.title}” will be removed from your campus board. Calendar entries you already added stay in your calendar.</p>
        </ConfirmDialog>
      </div>
    );
  }

  /* ================================ Map ============================== */

  function MapSection({ state, mutate }: { state: CampusState; mutate: (updater: (current: CampusState) => CampusState, message?: string) => void }) {
    const [typeFilter, setTypeFilter] = useState<PlaceType | "all">("all");
    const [selectedId, setSelectedId] = useState<string>("lib-3");
    const [noise, setNoise] = useState("2");
    const [crowd, setCrowd] = useState("2");
    const [note, setNote] = useState("");
    const [reportError, setReportError] = useState("");

    const visiblePlaces = PLACES.filter((place) => typeFilter === "all" || place.type === typeFilter);
    const selected = PLACES.find((place) => place.id === selectedId) ?? PLACES[0];
    const placeReports = state.crowdReports.filter((report) => report.placeId === selected.id);
    const approved = placeReports.filter((report) => report.status === "approved");
    const pending = placeReports.filter((report) => report.status === "pending");
    const avg = (values: number[]) => (values.length === 0 ? null : Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10);
    const avgNoise = avg(approved.map((report) => report.noise));
    const avgCrowd = avg(approved.map((report) => report.crowd));

    const selectPlace = (placeId: string) => {
      setSelectedId(placeId);
      setReportError("");
    };

    const submitReport = (event: React.FormEvent) => {
      event.preventDefault();
      const trimmed = note.trim();
      if (trimmed.length > 280) { setReportError("Keep the note under 280 characters."); return; }
      const flagged = looksFlagged(trimmed);
      const report: CrowdReport = {
        id: uid("cr"), placeId: selected.id, noise: Number(noise), crowd: Number(crowd), note: trimmed,
        reportedAt: new Date().toISOString(), status: flagged ? "pending" : "approved", flagged,
      };
      mutate((current) => ({ ...current, crowdReports: [...current.crowdReports, report] }), flagged ? "Report held for moderation because it contains a link or flagged wording." : "Thanks. Your report helps the next person.");
      setNote("");
    };

    const labelFor = (value: number, low: string, mid: string, high: string) => (value <= 2 ? low : value <= 3 ? mid : high);

    return (
      <div className="space-y-4">
        <InlineNotice tone="warning">
          <strong className="font-semibold">Unverified community reports.</strong> Noise and crowd levels come from students and are not checked by staff. Reports with links or sales wording are held for moderation. A public launch needs a real moderation process for reports and place details.
        </InlineNotice>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter map places by type">
          <button type="button" onClick={() => setTypeFilter("all")} aria-pressed={typeFilter === "all"} className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold transition", typeFilter === "all" ? "border-ink bg-ink text-paper" : "border-line bg-surface text-muted hover:text-ink")}>All places</button>
          {(Object.keys(TYPE_META) as PlaceType[]).map((type) => {
            const meta = TYPE_META[type];
            return (
              <button key={type} type="button" onClick={() => setTypeFilter(type)} aria-pressed={typeFilter === type} className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition", typeFilter === type ? "border-ink bg-ink text-paper" : "border-line bg-surface text-muted hover:text-ink")}>
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.color }} aria-hidden="true" /> {meta.label}
              </button>
            );
          })}
        </div>

        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <Card className="overflow-hidden p-3 sm:p-4">
              <svg viewBox="0 0 640 420" className="h-auto w-full rounded-2xl" role="group" aria-label="Stylized campus map. Select a marker or use the place list to see details.">
                <rect width="640" height="420" rx="18" fill="#e9efe2" />
                {/* Stylized lawns, paths and buildings (decorative base map) */}
                <ellipse cx="320" cy="200" rx="135" ry="86" fill="#d6e8c8" />
                <path d="M0 190 H640" stroke="#f7f3e8" strokeWidth="22" />
                <path d="M320 0 V420" stroke="#f7f3e8" strokeWidth="18" />
                <path d="M0 340 Q320 290 640 350" stroke="#f7f3e8" strokeWidth="12" fill="none" />
                <rect x="60" y="58" width="182" height="92" rx="14" fill="#f3ead7" stroke="#d8c9ab" strokeWidth="2" />
                <text x="151" y="84" textAnchor="middle" fontSize="12" fontWeight="700" fill="#6b5b3e">MAIN LIBRARY</text>
                <rect x="62" y="168" width="182" height="100" rx="14" fill="#f3ead7" stroke="#d8c9ab" strokeWidth="2" />
                <text x="153" y="284" textAnchor="middle" fontSize="10" fontWeight="700" fill="#8a7a5c">study tables inside</text>
                <rect x="404" y="70" width="160" height="104" rx="14" fill="#e3e9f5" stroke="#bfcbe3" strokeWidth="2" />
                <text x="484" y="94" textAnchor="middle" fontSize="11" fontWeight="700" fill="#44557a">ENGINEERING HALL</text>
                <rect x="410" y="216" width="138" height="86" rx="14" fill="#e3e9f5" stroke="#bfcbe3" strokeWidth="2" />
                <text x="479" y="308" textAnchor="middle" fontSize="11" fontWeight="700" fill="#44557a">SCIENCE CENTER</text>
                <rect x="228" y="262" width="168" height="100" rx="16" fill="#fbe6dc" stroke="#e8c4b2" strokeWidth="2" />
                <text x="312" y="348" textAnchor="middle" fontSize="11" fontWeight="700" fill="#7a4733">STUDENT CENTER</text>
                <rect x="272" y="44" width="140" height="66" rx="14" fill="#efe3f7" stroke="#d6bfe6" strokeWidth="2" />
                <text x="342" y="64" textAnchor="middle" fontSize="11" fontWeight="700" fill="#5b3d70">STUDENT UNION</text>
                <rect x="148" y="176" width="118" height="70" rx="14" fill="#eef0dd" stroke="#cfd4ae" strokeWidth="2" />
                <text x="207" y="204" textAnchor="middle" fontSize="10" fontWeight="700" fill="#5f6540">MAPLE HALL</text>
                <rect x="500" y="290" width="118" height="86" rx="16" fill="#dcebf0" stroke="#b8d3dc" strokeWidth="2" />
                <text x="559" y="372" textAnchor="middle" fontSize="10" fontWeight="700" fill="#355765">REC CENTER</text>

                {PLACES.map((place) => {
                  const visible = typeFilter === "all" || place.type === typeFilter;
                  const meta = TYPE_META[place.type];
                  const isSelected = selectedId === place.id;
                  return (
                    <g
                      key={place.id}
                      transform={`translate(${place.x}, ${place.y})`}
                      opacity={visible ? 1 : 0.18}
                      role="button"
                      tabIndex={visible ? 0 : -1}
                      aria-label={`${place.name}, ${meta.label}. ${place.building}.`}
                      aria-pressed={isSelected}
                      className="cursor-pointer outline-none"
                      onClick={() => visible && selectPlace(place.id)}
                      onKeyDown={(event) => { if (visible && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); selectPlace(place.id); } }}
                    >
                      {isSelected && <circle r="22" fill="none" stroke="#12151f" strokeWidth="2.5" strokeDasharray="4 3" />}
                      <circle r="14" fill={meta.color} stroke="#ffffff" strokeWidth="3" style={{ filter: "drop-shadow(0 2px 3px rgba(18,21,31,0.28))" }} />
                      <circle r="4" fill="#ffffff" />
                      {isSelected && (
                        <g transform="translate(0, -30)">
                          <rect x="-74" y="-14" width="148" height="22" rx="8" fill="#12151f" />
                          <text textAnchor="middle" y="1" fontSize="10" fontWeight="700" fill="#f4f1ea">{place.name.length > 22 ? `${place.name.slice(0, 21)}…` : place.name}</text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </svg>
              <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted">A simplified campus sketch. Tap a coloured marker to see hours and reports. Building shapes are not to scale.</p>
            </Card>

            <Card className="p-4 sm:p-5">
              <SectionTitle title="Places" description={`${visiblePlaces.length} of ${PLACES.length} places shown. Study rooms, printers, and quiet floors are listed first.`} />
              <ul className="grid gap-2 sm:grid-cols-2">
                {visiblePlaces.map((place) => {
                  const meta = TYPE_META[place.type];
                  const Icon = meta.icon;
                  const active = place.id === selected.id;
                  return (
                    <li key={place.id}>
                      <button type="button" onClick={() => selectPlace(place.id)} aria-pressed={active} className={cn("flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition", active ? "border-primary/50 bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/30")}>
                        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white" style={{ backgroundColor: meta.color }}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-bold text-ink">{place.name}</span>
                          <span className="block truncate text-[11px] text-muted">{place.building} · {place.floor}</span>
                        </span>
                        <ChevronRight className="mt-1 h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          </div>

          {/* Place detail + reports */}
          <div className="space-y-4 lg:col-span-5">
            <Card className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <Pill tone="primary" icon={React.createElement(TYPE_META[selected.type].icon, { className: "h-3 w-3" })}>{TYPE_META[selected.type].label}</Pill>
                  <h2 className="mt-2 font-display text-[2rem] leading-none text-ink">{selected.name}</h2>
                  <p className="mt-1.5 text-xs font-semibold text-muted">{selected.building} · {selected.floor}</p>
                </div>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white" style={{ backgroundColor: TYPE_META[selected.type].color }} aria-hidden="true">
                  {React.createElement(TYPE_META[selected.type].icon, { className: "h-5 w-5" })}
                </span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted">{selected.description}</p>
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-paper px-3 py-1.5 text-xs font-semibold text-ink"><Clock className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> {selected.hours}</p>

              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4">
                <div className="rounded-xl bg-paper/70 px-3.5 py-3">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Noise right now</p>
                  {avgNoise === null ? <p className="mt-1 text-sm font-semibold text-ink">No reports yet</p> : (
                    <>
                      <p className="mt-1 font-display text-3xl leading-none text-ink">{avgNoise}<span className="font-sans text-xs font-semibold text-muted"> / 5</span></p>
                      <p className="mt-1 text-xs font-medium text-muted">{labelFor(avgNoise, "Quiet", "Some chatter", "Loud")} · {approved.length} report{approved.length === 1 ? "" : "s"}</p>
                    </>
                  )}
                </div>
                <div className="rounded-xl bg-paper/70 px-3.5 py-3">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Crowd right now</p>
                  {avgCrowd === null ? <p className="mt-1 text-sm font-semibold text-ink">No reports yet</p> : (
                    <>
                      <p className="mt-1 font-display text-3xl leading-none text-ink">{avgCrowd}<span className="font-sans text-xs font-semibold text-muted"> / 5</span></p>
                      <p className="mt-1 text-xs font-medium text-muted">{labelFor(avgCrowd, "Plenty of seats", "Filling up", "Packed")} · {approved.length} report{approved.length === 1 ? "" : "s"}</p>
                    </>
                  )}
                </div>
              </div>

              {(approved.length > 0 || pending.length > 0) && (
                <div className="mt-4">
                  <p className="section-label mb-2">Recent reports</p>
                  <ul className="space-y-2">
                    {[...pending, ...approved].slice(0, 5).map((report) => (
                      <li key={report.id} className="rounded-xl border border-line bg-paper/40 px-3 py-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-bold text-ink">Noise {report.noise}/5 · Crowd {report.crowd}/5</span>
                          <span className="text-[10px] text-faint">{timeAgo(report.reportedAt)}</span>
                        </div>
                        {report.note && <p className="mt-1 leading-relaxed text-muted">“{report.note}”</p>}
                        {report.status === "pending" && (
                          <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[10px] font-bold text-ink"><AlertTriangle className="h-3 w-3" aria-hidden="true" /> Waiting for moderation — not included in averages</p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>

            <Card className="p-5">
              <h3 className="text-[15px] font-bold text-ink">How is it there right now?</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted">Share a quick update for {selected.name}. Keep it about noise and crowding, not people.</p>
              <form onSubmit={submitReport} className="mt-3 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Noise (1 quiet – 5 loud)" htmlFor="report-noise">
                    <Select id="report-noise" value={noise} onChange={(event) => setNoise(event.target.value)}>
                      {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} · {labelFor(value, "Very quiet", "Noticeable", "Very loud")}</option>)}
                    </Select>
                  </Field>
                  <Field label="Crowd (1 empty – 5 packed)" htmlFor="report-crowd">
                    <Select id="report-crowd" value={crowd} onChange={(event) => setCrowd(event.target.value)}>
                      {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} · {labelFor(value, "Wide open", "Some seats", "Packed")}</option>)}
                    </Select>
                  </Field>
                </div>
                <Field label="Short note" htmlFor="report-note" optional error={reportError} hint="No links, names, or sales talk. Notes with those are held for review.">
                  <Textarea id="report-note" value={note} onChange={(event) => { setNote(event.target.value); setReportError(""); }} placeholder="e.g. Window seats are open, group tables full" maxLength={280} rows={2} className="min-h-[64px]" />
                </Field>
                <Button type="submit" icon={<Send className="h-4 w-4" />}>Post report</Button>
              </form>
            </Card>
          </div>
        </div>
      </div>
    );
  }

  /* ============================= Roommates =========================== */

  function RoommatesSection({ state, mutate, toast }: { state: CampusState; mutate: (updater: (current: CampusState) => CampusState, message?: string) => void; toast: (message: string, tone?: "default" | "success" | "danger" | "info") => void }) {
    const rm = state.roommate;
    const [householdDraft, setHouseholdDraft] = useState(rm.household);
    const [newMember, setNewMember] = useState("");
    const [newChore, setNewChore] = useState("");
    const [groceryName, setGroceryName] = useState("");
    const [groceryQty, setGroceryQty] = useState("1");
    const [groceryError, setGroceryError] = useState("");
    const [issue, setIssue] = useState("dishes");
    const [customIssue, setCustomIssue] = useState("");
    const [tone, setTone] = useState<"gentle" | "direct">("gentle");
    const [script, setScript] = useState("");
    const [scriptError, setScriptError] = useState("");

    useEffect(() => setHouseholdDraft(rm.household), [rm.household]);

    const patchRm = (updater: (current: RoommateState) => RoommateState, message?: string) => {
      mutate((current) => ({ ...current, roommate: updater(current.roommate) }), message);
    };

    const saveHousehold = () => {
      const next = householdDraft.trim();
      if (!next) { toast("Give your place a name, like “Maple Hall 4B”.", "info"); return; }
      patchRm((current) => ({ ...current, household: next }), "Household name saved.");
    };

    const addMember = (event: React.FormEvent) => {
      event.preventDefault();
      const name = newMember.trim();
      if (!name) return;
      if (rm.members.some((member) => member.toLowerCase() === name.toLowerCase())) { toast("That person is already on the list.", "info"); return; }
      if (rm.members.length >= 8) { toast("Keep the household list to 8 people or fewer.", "info"); return; }
      patchRm((current) => ({ ...current, members: [...current.members, name] }), `${name} added to the household.`);
      setNewMember("");
    };

    const removeMember = (name: string) => {
      if (rm.members.length <= 1) { toast("Keep at least one person in the household.", "info"); return; }
      patchRm((current) => ({
        ...current,
        members: current.members.filter((member) => member !== name),
        chores: current.chores.map((chore) => {
          const rotation = chore.rotation.filter((member) => member !== name);
          return { ...chore, rotation: rotation.length > 0 ? rotation : current.members.filter((member) => member !== name), current: 0 };
        }),
      }), `${name} removed from the household.`);
    };

    const addChore = (event: React.FormEvent) => {
      event.preventDefault();
      const name = newChore.trim();
      if (!name) return;
      const chore: Chore = { id: uid("ch"), name, rotation: [...rm.members], current: 0, done: false };
      patchRm((current) => ({ ...current, chores: [...current.chores, chore] }), `“${name}” added to the rotation.`);
      setNewChore("");
    };

    const toggleChore = (id: string) => patchRm((current) => ({ ...current, chores: current.chores.map((chore) => (chore.id === id ? { ...chore, done: !chore.done } : chore)) }));
    const rotateChore = (id: string) => patchRm((current) => ({ ...current, chores: current.chores.map((chore) => (chore.id === id ? { ...chore, current: chore.rotation.length > 0 ? (chore.current + 1) % chore.rotation.length : 0, done: false } : chore)) }), "Chore rotated to the next person.");
    const rotateAll = () => {
      if (rm.chores.length === 0) return;
      patchRm((current) => ({ ...current, chores: current.chores.map((chore) => ({ ...chore, current: chore.rotation.length > 0 ? (chore.current + 1) % chore.rotation.length : 0, done: false })) }), "All chores rotated. Fresh week.");
    };
    const deleteChore = (id: string) => patchRm((current) => ({ ...current, chores: current.chores.filter((chore) => chore.id !== id) }), "Chore removed.");

    const addGrocery = (event: React.FormEvent) => {
      event.preventDefault();
      const name = groceryName.trim();
      if (!name) { setGroceryError("Add an item name first."); return; }
      const qty = groceryQty.trim() || "1";
      setGroceryError("");
      patchRm((current) => ({ ...current, sharedGroceries: [...current.sharedGroceries, { id: uid("sg"), name, qty, addedBy: current.members[0] ?? "You", done: false }] }));
      setGroceryName("");
      setGroceryQty("1");
    };

    const generateScript = () => {
      const who = rm.members.filter((member) => member !== "You");
      const roommate = who.length > 0 ? who[0] : "my roommate";
      const label = ISSUE_OPTIONS.find((item) => item.value === issue)?.label.toLowerCase() ?? "something";
      const custom = customIssue.trim();
      if (issue === "other" && !custom) { setScriptError("Describe the issue in a few words first."); return; }
      setScriptError("");
      const time = tone === "gentle" ? "when you have five minutes later" : "after dinner today";
      const topic = issue === "other" ? custom : label;
      let body = "";
      if (tone === "gentle") {
        body = [
          `Hey ${roommate}, ${time}, can we talk about ${topic} for a minute?`,
          `I’ve been feeling a little stretched thin keeping up with ${topic}, and I don’t think it’s anyone’s fault — our schedules are just busy right now.`,
          `Would you be open to trying a quick rotation where each of us takes a turn each week? I’m happy to make a simple chart for the fridge so neither of us has to keep track in our heads.`,
          `What feels fair to you? I want this to work for both of us.`,
        ].join(" ");
      } else {
        body = [
          `Hey ${roommate}, ${time}, I want to sort out ${topic}.`,
          `Right now I’m doing more of it than I can keep up with, and I’d like us to split it evenly.`,
          `I’d like to set up a weekly rotation so we both know whose turn it is. If a week gets busy, we can swap — just tell each other in advance.`,
          `Does that work for you? If you have a different idea, I’m open to it.`,
        ].join(" ");
      }
      setScript(body);
    };

    const copyScript = async () => {
      try {
        await navigator.clipboard.writeText(script);
        toast("Script copied. Edit it so it sounds like you.", "success");
      } catch {
        toast("Could not copy automatically. Select the text and copy it.", "info");
      }
    };

    const currentAssignee = (chore: Chore) => chore.rotation[chore.current % Math.max(1, chore.rotation.length)] ?? "Unassigned";
    const doneCount = rm.chores.filter((chore) => chore.done).length;

    return (
      <div className="space-y-5">
        <InlineNotice tone="mock">These roommate tools live in your Blue Book account. Roommates do not see them live unless you share the screen or export the list. Keep conversations kind and direct; a script is a starting point, not a verdict.</InlineNotice>

        <div className="grid gap-5 lg:grid-cols-12">
          {/* Household + members */}
          <Card className="p-5 lg:col-span-5">
            <p className="section-label">Household</p>
            <h2 className="mt-1 font-display text-[2rem] leading-none text-ink">{rm.household}</h2>
            <div className="mt-3 flex gap-2">
              <label htmlFor="roommate-household" className="sr-only">Household name</label>
              <Input id="roommate-household" value={householdDraft} onChange={(event) => setHouseholdDraft(event.target.value)} placeholder="Maple Hall 4B" maxLength={60} />
              <Button variant="secondary" onClick={saveHousehold} disabled={householdDraft.trim() === rm.household}>Save</Button>
            </div>
            <div className="mt-5">
              <p className="text-sm font-bold text-ink">People</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {rm.members.map((member) => (
                  <li key={member} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper/60 py-1 pl-3 pr-1.5 text-xs font-semibold text-ink">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/15 text-[9px] font-bold text-primary" aria-hidden="true">{member.slice(0, 2).toUpperCase()}</span>
                    {member}
                    <button type="button" onClick={() => removeMember(member)} className="rounded-full p-1 text-muted transition hover:bg-danger/10 hover:text-danger" aria-label={`Remove ${member} from household`}><X className="h-3 w-3" /></button>
                  </li>
                ))}
              </ul>
              <form onSubmit={addMember} className="mt-3 flex gap-2">
                <label htmlFor="roommate-member" className="sr-only">Add a roommate</label>
                <Input id="roommate-member" value={newMember} onChange={(event) => setNewMember(event.target.value)} placeholder="Add a roommate’s name" maxLength={30} />
                <Button type="submit" variant="secondary" disabled={!newMember.trim()} icon={<Plus className="h-4 w-4" />}>Add</Button>
              </form>
            </div>
            <div className="mt-5 border-t border-line pt-4">
              <p className="section-label mb-2">Quiet hours</p>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Quiet from" htmlFor="rm-quiet-start">
                  <Input id="rm-quiet-start" type="time" value={rm.quietHours.start} onChange={(event) => { if (event.target.value) patchRm((current) => ({ ...current, quietHours: { ...current.quietHours, start: event.target.value } })); }} />
                </Field>
                <Field label="Until" htmlFor="rm-quiet-end">
                  <Input id="rm-quiet-end" type="time" value={rm.quietHours.end} onChange={(event) => { if (event.target.value) patchRm((current) => ({ ...current, quietHours: { ...current.quietHours, end: event.target.value } })); }} />
                </Field>
              </div>
              <p className="hint">Agree on this together, then set the same window on devices’ Do Not Disturb. Blue Book cannot silence anyone’s phone for them.</p>
            </div>
          </Card>

          {/* Chores */}
          <Card className="p-5 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="section-label">Chore rotation</p>
                <h2 className="mt-1 text-[17px] font-bold text-ink">This week’s turns</h2>
                <p className="mt-0.5 text-xs text-muted">{doneCount} of {rm.chores.length} done. Rotate once a week, or whenever someone swaps.</p>
              </div>
              <Button variant="secondary" size="sm" icon={<RotateCw className="h-3.5 w-3.5" />} onClick={rotateAll} disabled={rm.chores.length === 0}>Rotate all</Button>
            </div>
            {rm.chores.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
                <p className="text-sm font-semibold text-ink">No chores yet</p>
                <p className="mt-1 text-xs text-muted">Add dishes, trash, or anything shared. Each chore gets a fair rotation through everyone in the household.</p>
              </div>
            ) : (
              <ul className="mt-3 space-y-2">
                {rm.chores.map((chore) => (
                  <li key={chore.id} className={cn("flex flex-wrap items-center gap-2.5 rounded-xl border px-3.5 py-3", chore.done ? "border-success/25 bg-success/[0.05]" : "border-line bg-paper/40")}>
                    <button type="button" role="checkbox" aria-checked={chore.done} aria-label={`Mark ${chore.name} ${chore.done ? "not done" : "done"}`} onClick={() => toggleChore(chore.id)} className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 transition", chore.done ? "border-success bg-success text-white" : "border-line bg-surface hover:border-primary")}>
                      {chore.done && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-sm font-bold", chore.done ? "text-muted line-through" : "text-ink")}>{chore.name}</p>
                      <p className="text-xs text-muted">This week: <strong className="font-semibold text-ink">{currentAssignee(chore)}</strong> · rotation: {chore.rotation.join(" → ")}</p>
                    </div>
                    <button type="button" onClick={() => rotateChore(chore.id)} className="btn-secondary btn-sm" aria-label={`Rotate ${chore.name} to the next person`} title="Rotate to next person"><RotateCw className="h-3 w-3" /></button>
                    <button type="button" onClick={() => deleteChore(chore.id)} className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete chore ${chore.name}`}><Trash2 className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={addChore} className="mt-3 flex gap-2">
              <label htmlFor="new-chore" className="sr-only">New chore name</label>
              <Input id="new-chore" value={newChore} onChange={(event) => setNewChore(event.target.value)} placeholder="Add a chore, like “Vacuum common room”" maxLength={60} />
              <Button type="submit" variant="secondary" disabled={!newChore.trim()} icon={<Plus className="h-4 w-4" />}>Add</Button>
            </form>
          </Card>

          {/* Shared grocery list */}
          <Card className="p-5 lg:col-span-5">
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-mint/40 text-ink"><ShoppingCart className="h-4 w-4" aria-hidden="true" /></span>
              <div>
                <h2 className="text-[15px] font-bold text-ink">Shared grocery list</h2>
                <p className="text-xs text-muted">{rm.sharedGroceries.filter((item) => !item.done).length} still to buy</p>
              </div>
            </div>
            {rm.sharedGroceries.length === 0 ? (
              <p className="mt-3 rounded-xl bg-paper/60 px-3.5 py-3 text-sm leading-relaxed text-muted">Nothing on the list. Add milk, dish soap, or anything you split.</p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {[...rm.sharedGroceries].sort((a, b) => Number(a.done) - Number(b.done)).map((item) => (
                  <li key={item.id} className="flex items-center gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2">
                    <input type="checkbox" checked={item.done} onChange={() => patchRm((current) => ({ ...current, sharedGroceries: current.sharedGroceries.map((entry) => (entry.id === item.id ? { ...entry, done: !entry.done } : entry)) }))} className="h-4 w-4 accent-[rgb(var(--primary))]" aria-label={`Mark ${item.name} ${item.done ? "not bought" : "bought"}`} />
                    <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", item.done ? "text-muted line-through" : "text-ink")}>{item.name} <span className="font-normal text-muted">· {item.qty}</span></span>
                    <span className="shrink-0 text-[10px] font-semibold text-faint">added by {item.addedBy}</span>
                    <button type="button" onClick={() => patchRm((current) => ({ ...current, sharedGroceries: current.sharedGroceries.filter((entry) => entry.id !== item.id) }))} className="rounded p-1 text-muted hover:bg-danger/10 hover:text-danger" aria-label={`Remove ${item.name}`}><X className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={addGrocery} className="mt-3">
              <div className="flex gap-2">
                <label htmlFor="shared-grocery" className="sr-only">Grocery item</label>
                <Input id="shared-grocery" value={groceryName} onChange={(event) => { setGroceryName(event.target.value); setGroceryError(""); }} placeholder="Item, like Paper towels" maxLength={60} invalid={Boolean(groceryError)} />
                <label htmlFor="shared-grocery-qty" className="sr-only">Quantity</label>
                <Input id="shared-grocery-qty" value={groceryQty} onChange={(event) => setGroceryQty(event.target.value)} className="w-20 shrink-0" maxLength={16} placeholder="Qty" />
                <Button type="submit" icon={<Plus className="h-4 w-4" />} disabled={!groceryName.trim()} aria-label="Add grocery item" />
              </div>
              {groceryError && <p className="error-text">{groceryError}</p>}
            </form>
          </Card>

          {/* Script generator */}
          <Card className="p-5 lg:col-span-7">
            <p className="section-label">Say it kindly</p>
            <h2 className="mt-1 text-[17px] font-bold text-ink">How to bring it up</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">Pick what is bugging you and a tone. You’ll get a short “I” statement script you can edit and make sound like you. No blame, no accusations.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="What’s the issue?" htmlFor="script-issue">
                <Select id="script-issue" value={issue} onChange={(event) => { setIssue(event.target.value); setScriptError(""); }}>
                  {ISSUE_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </Select>
              </Field>
              <Field label="Tone" htmlFor="script-tone">
                <Select id="script-tone" value={tone} onChange={(event) => setTone(event.target.value as "gentle" | "direct")}>
                  <option value="gentle">Gentle and collaborative</option>
                  <option value="direct">Direct and clear</option>
                </Select>
              </Field>
              {issue === "other" && (
                <Field label="Describe it in a few words" htmlFor="script-custom" error={scriptError} className="sm:col-span-2">
                  <Input id="script-custom" value={customIssue} onChange={(event) => { setCustomIssue(event.target.value); setScriptError(""); }} placeholder="e.g. the bathroom trash never gets taken out" maxLength={100} invalid={Boolean(scriptError)} />
                </Field>
              )}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button icon={<Sparkles className="h-4 w-4" />} onClick={generateScript}>Write my script</Button>
              {script && <Button variant="secondary" icon={<Copy className="h-4 w-4" />} onClick={() => void copyScript()}>Copy script</Button>}
            </div>
            {script ? (
              <div className="mt-3">
                <label htmlFor="script-output" className="label">Your script — edit it before you use it</label>
                <Textarea id="script-output" value={script} onChange={(event) => setScript(event.target.value)} rows={5} />
                <p className="hint">Tip: bring it up when you’re both calm, not mid-argument. Keep the first conversation small: one issue, one request.</p>
              </div>
            ) : (
              <div className="mt-3 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-sm leading-relaxed text-muted">No script yet. Pick an issue and a tone, then press “Write my script”.</div>
            )}
          </Card>
        </div>
      </div>
    );
  }

  /* ============================ Lost & found ========================= */

  function LostFoundSection({ state, mutate, toast, profile }: { state: CampusState; mutate: (updater: (current: CampusState) => CampusState, message?: string) => void; toast: (message: string, tone?: "default" | "success" | "danger" | "info") => void; profile: UserProfile }) {
    const [filter, setFilter] = useState<"all" | "lost" | "found" | "returned">("all");
    const [query, setQuery] = useState("");
    const [postOpen, setPostOpen] = useState(false);
    const [claimTarget, setClaimTarget] = useState<LostFoundPost | null>(null);
    const [claimName, setClaimName] = useState("");
    const [claimMessage, setClaimMessage] = useState("");
    const [claimError, setClaimError] = useState("");
    const [deleteTarget, setDeleteTarget] = useState<LostFoundPost | null>(null);

    const posts = useMemo(() => {
      const q = query.trim().toLowerCase();
      return state.lostFound
        .filter((post) => {
          if (filter === "lost" && post.type !== "lost") return false;
          if (filter === "found" && post.type !== "found") return false;
          if (filter === "returned" && post.status !== "returned") return false;
          if (q && !`${post.title} ${post.description} ${post.location}`.toLowerCase().includes(q)) return false;
          return true;
        })
        .sort((a, b) => Number(a.status === "returned") - Number(b.status === "returned") || b.date.localeCompare(a.date));
    }, [state.lostFound, filter, query]);

    const openClaim = (post: LostFoundPost) => {
      setClaimTarget(post);
      setClaimName("");
      setClaimMessage("");
      setClaimError("");
    };

    const submitClaim = (event: React.FormEvent) => {
      event.preventDefault();
      if (!claimTarget) return;
      const name = claimName.trim();
      const message = claimMessage.trim();
      if (!name) { setClaimError("Add your name so they know who is replying."); return; }
      if (message.length < 5) { setClaimError("Write a short message with a detail only the owner would know."); return; }
      if (looksFlagged(message)) { setClaimError("Remove links or sales wording from the message."); return; }
      const target = claimTarget;
      mutate((current) => ({
        ...current,
        lostFound: current.lostFound.map((post) => (post.id === target.id ? { ...post, claims: [...post.claims, { id: uid("clm"), name, message, at: new Date().toISOString() }] } : post)),
      }), "Message sent. If they reply, it will show on this post.");
      setClaimTarget(null);
      toast("Claim message added to the post.", "success");
    };

    const toggleReturned = (post: LostFoundPost) => {
      mutate((current) => ({ ...current, lostFound: current.lostFound.map((item) => (item.id === post.id ? { ...item, status: item.status === "returned" ? "open" : "returned" } : item)) }), post.status === "returned" ? "Post reopened." : "Marked as returned. Nice.");
    };

    const removePost = (post: LostFoundPost) => {
      mutate((current) => ({ ...current, lostFound: current.lostFound.filter((item) => item.id !== post.id) }), "Post deleted.");
      setDeleteTarget(null);
    };

    return (
      <div className="space-y-4">
        <InlineNotice tone="warning">
          <strong className="font-semibold">Community board, not a lost-and-found desk.</strong> Posts are unverified and visible only in your Blue Book account in v1. Meet in a public place on campus, never send money or financial details, and hand items back in person. Lost-and-found and crowd reports need a moderation plan before a public launch.
        </InlineNotice>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter posts">
            {(["all", "lost", "found", "returned"] as const).map((item) => (
              <button key={item} type="button" onClick={() => setFilter(item)} aria-pressed={filter === item} className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold capitalize transition", filter === item ? "border-ink bg-ink text-paper" : "border-line bg-surface text-muted hover:text-ink")}>
                {item === "all" ? "All posts" : item}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
              <label htmlFor="lost-search" className="sr-only">Search lost and found posts</label>
              <input id="lost-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search items or places…" className="input pl-9 sm:w-56" />
            </div>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setPostOpen(true)}>Post an item</Button>
          </div>
        </div>

        {posts.length === 0 ? (
          <EmptyState
            icon={<Search className="h-6 w-6" />}
            title={state.lostFound.length === 0 ? "Nothing on the board yet" : "No posts match that filter"}
            description={state.lostFound.length === 0 ? "Lost a water bottle or found a set of keys? Post it with a photo and where you last saw it." : "Try “All posts” or a shorter search word."}
            action={state.lostFound.length === 0 ? <Button icon={<Plus className="h-4 w-4" />} onClick={() => setPostOpen(true)}>Post an item</Button> : <Button variant="secondary" onClick={() => { setFilter("all"); setQuery(""); }}>Clear filters</Button>}
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {posts.map((post) => {
              const returned = post.status === "returned";
              return (
                <Card key={post.id} className={cn("flex flex-col overflow-hidden", returned && "opacity-80")}>
                  {post.image ? (
                    <img src={post.image} alt={`Photo for ${post.title}`} className="h-44 w-full object-cover" />
                  ) : (
                    <div className="flex h-24 items-center justify-center border-b border-line bg-paper/60 text-muted">
                      <span className="inline-flex items-center gap-2 text-xs font-semibold"><ImageIcon className="h-4 w-4" aria-hidden="true" /> No photo added</span>
                    </div>
                  )}
                  <div className="flex flex-1 flex-col p-5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Pill tone={post.type === "found" ? "success" : "danger"}>{post.type === "found" ? "Found" : "Lost"}</Pill>
                      {returned && <Pill tone="muted">Returned</Pill>}
                      {post.claims.length > 0 && <Pill tone="primary"><MessageSquare className="h-3 w-3" aria-hidden="true" /> {post.claims.length} message{post.claims.length === 1 ? "" : "s"}</Pill>}
                    </div>
                    <h3 className="mt-2 text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">{post.title}</h3>
                    <p className="mt-1 text-xs text-muted"><MapPin className="mr-1 inline h-3 w-3" aria-hidden="true" />{post.location} · {formatDate(`${post.date}T12:00:00`, { month: "short", day: "numeric" })}</p>
                    <p className="mt-2 flex-1 whitespace-pre-wrap text-sm leading-relaxed text-muted">{post.description}</p>
                    <p className="mt-2 text-xs text-muted">Contact on post: <strong className="font-semibold text-ink">{post.contactName}</strong></p>

                    {post.claims.length > 0 && (
                      <div className="mt-3 rounded-xl border border-line bg-paper/50 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Claim messages</p>
                        <ul className="mt-1.5 space-y-2">
                          {post.claims.map((claim) => (
                            <li key={claim.id} className="text-xs leading-relaxed">
                              <span className="font-bold text-ink">{claim.name}</span> <span className="text-faint">· {timeAgo(claim.at)}</span>
                              <p className="mt-0.5 whitespace-pre-wrap text-ink/80">{claim.message}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
                      <Button size="sm" variant={returned ? "secondary" : "primary"} icon={<MessageSquare className="h-3.5 w-3.5" />} onClick={() => openClaim(post)} disabled={returned}>{post.type === "lost" ? "I found this" : "This is mine"}</Button>
                      <Button size="sm" variant="secondary" icon={<Check className="h-3.5 w-3.5" />} onClick={() => toggleReturned(post)}>{returned ? "Reopen" : "Mark returned"}</Button>
                      <button type="button" onClick={() => setDeleteTarget(post)} className="btn-icon ml-auto h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete post ${post.title}`}><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        <NewLostFoundModal open={postOpen} onClose={() => setPostOpen(false)} defaultContact={profile.displayName || "You"} onSave={(post) => {
          mutate((current) => ({ ...current, lostFound: [post, ...current.lostFound] }), "Post added to the board.");
          setPostOpen(false);
        }} />

        <Modal
          open={Boolean(claimTarget)}
          onClose={() => setClaimTarget(null)}
          title={claimTarget?.type === "lost" ? "Tell them you found it" : "Tell them it’s yours"}
          description={claimTarget ? `About “${claimTarget.title}”. Include one detail that proves it is yours or shows where you found it.` : undefined}
          size="md"
          footer={
            <>
              <Button variant="secondary" onClick={() => setClaimTarget(null)}>Cancel</Button>
              <Button type="submit" form="claim-form" icon={<Send className="h-4 w-4" />}>Send message</Button>
            </>
          }
        >
          <form id="claim-form" onSubmit={submitClaim} className="space-y-4" noValidate>
            {claimError && <InlineNotice tone="danger">{claimError}</InlineNotice>}
            <Field label="Your name" htmlFor="claim-name">
              <Input id="claim-name" value={claimName} onChange={(event) => { setClaimName(event.target.value); setClaimError(""); }} placeholder="e.g. Sam" maxLength={40} />
            </Field>
            <Field label="Message" htmlFor="claim-message" hint="Do not include links, money requests, or personal contact details. Arrange to meet in a public place on campus.">
              <Textarea id="claim-message" value={claimMessage} onChange={(event) => { setClaimMessage(event.target.value); setClaimError(""); }} placeholder={claimTarget?.type === "lost" ? "Where did you find it? When can you hand it back?" : "Describe the item (color, sticker, what’s inside) and where you lost it."} maxLength={600} rows={4} />
            </Field>
          </form>
        </Modal>

        <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Delete this post?" confirmLabel="Delete post" onConfirm={() => { if (deleteTarget) removePost(deleteTarget); }}>
          <p>“{deleteTarget?.title}” and its claim messages will be removed from your board.</p>
        </ConfirmDialog>
      </div>
    );
  }

/* ============================== Modals ================================ */
/* ============================== Modals ================================ */

function SubmitEventModal({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (event: CampusEvent) => void }) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [start, setStart] = useState("17:00");
  const [end, setEnd] = useState("19:00");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [freeFood, setFreeFood] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) { setTitle(""); setDate(""); setStart("17:00"); setEnd("19:00"); setLocation(""); setDescription(""); setTags(""); setFreeFood(false); setErrors({}); }
  }, [open]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Give the event a short title.";
    if (!date) next.date = "Pick a date.";
    if (!start) next.start = "Pick a start time.";
    if (!location.trim()) next.location = "Where is it happening?";
    if (description.trim().length < 10) next.description = "Add a sentence or two so people know what to expect.";
    let startAt = "";
    let endAt: string | undefined;
    if (date && start) {
      startAt = new Date(`${date}T${start}:00`).toISOString();
      if (end) {
        endAt = new Date(`${date}T${end}:00`).toISOString();
        if (new Date(endAt).getTime() <= new Date(startAt).getTime()) next.end = "End time must be after the start time.";
      }
    }
    if (Object.keys(next).length > 0) { setErrors(next); return; }
    const tagList = tags.split(",").map((tag) => tag.trim().toLowerCase()).filter(Boolean).slice(0, 6);
    if (freeFood && !tagList.includes("free food")) tagList.push("free food");
    onSubmit({
      id: uid("cevt"), title: title.trim(), description: description.trim(), startAt, endAt, location: location.trim(),
      tags: tagList, freeFood, community: true, submittedBy: "You",
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Submit a campus event"
      description="Share something you heard about. It will be marked “Community submitted” and is not checked by staff."
      size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="campus-event-form" icon={<Plus className="h-4 w-4" />}>Add event</Button></>}
    >
      <form id="campus-event-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Event title" htmlFor="ce-title" error={errors.title}>
          <Input id="ce-title" value={title} onChange={(event) => { setTitle(event.target.value); setErrors((c) => ({ ...c, title: "" })); }} placeholder="e.g. Free chai and chess in the quad" maxLength={120} invalid={Boolean(errors.title)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Date" htmlFor="ce-date" error={errors.date}>
            <Input id="ce-date" type="date" value={date} onChange={(event) => { setDate(event.target.value); setErrors((c) => ({ ...c, date: "" })); }} invalid={Boolean(errors.date)} />
          </Field>
          <Field label="Start time" htmlFor="ce-start" error={errors.start}>
            <Input id="ce-start" type="time" value={start} onChange={(event) => { setStart(event.target.value); setErrors((c) => ({ ...c, start: "" })); }} invalid={Boolean(errors.start)} />
          </Field>
          <Field label="End time" htmlFor="ce-end" error={errors.end} optional>
            <Input id="ce-end" type="time" value={end} onChange={(event) => { setEnd(event.target.value); setErrors((c) => ({ ...c, end: "" })); }} invalid={Boolean(errors.end)} />
          </Field>
        </div>
        <Field label="Location" htmlFor="ce-location" error={errors.location}>
          <Input id="ce-location" value={location} onChange={(event) => { setLocation(event.target.value); setErrors((c) => ({ ...c, location: "" })); }} placeholder="Building, room, or outdoor spot" maxLength={120} invalid={Boolean(errors.location)} />
        </Field>
        <Field label="What should people know?" htmlFor="ce-description" error={errors.description}>
          <Textarea id="ce-description" value={description} onChange={(event) => { setDescription(event.target.value); setErrors((c) => ({ ...c, description: "" })); }} placeholder="Who is it for? Is there a sign-up? Should they bring anything?" rows={3} maxLength={600} invalid={Boolean(errors.description)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tags" htmlFor="ce-tags" hint="Comma-separated, up to 6. e.g. clubs, free food">
            <Input id="ce-tags" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="clubs, social" maxLength={120} />
          </Field>
          <label className="flex cursor-pointer items-start gap-3 self-end rounded-xl border border-line bg-paper/50 px-3.5 py-3">
            <input type="checkbox" checked={freeFood} onChange={(event) => setFreeFood(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
            <span className="text-sm font-semibold text-ink">There’s free food <span className="block text-xs font-normal text-muted">Shows the Free food badge.</span></span>
          </label>
        </div>
      </form>
    </Modal>
  );
}

function NewLostFoundModal({ open, onClose, onSave, defaultContact }: { open: boolean; onClose: () => void; onSave: (post: LostFoundPost) => void; defaultContact: string }) {
  const [type, setType] = useState<"lost" | "found">("lost");
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [date, setDate] = useState("");
  const [description, setDescription] = useState("");
  const [contactName, setContactName] = useState(defaultContact);
  const [image, setImage] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [photoError, setPhotoError] = useState("");

  useEffect(() => {
    if (!open) return;
    setType("lost"); setTitle(""); setLocation(""); setDate(new Date().toISOString().slice(0, 10)); setDescription("");
    setContactName(defaultContact); setImage(null); setErrors({}); setPhotoError("");
  }, [open, defaultContact]);

  const pickPhoto = async (file: File | undefined) => {
    setPhotoError("");
    if (!file) return;
    if (!file.type.startsWith("image/")) { setPhotoError("Choose an image file (JPG, PNG, WebP, or GIF)."); return; }
    if (file.size > 2 * 1024 * 1024) { setPhotoError("Pick a photo under 2 MB. Large photos make syncing slow."); return; }
    try {
      setImage(await fileToDataUrl(file));
    } catch (err) {
      setPhotoError(errorMessage(err));
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Add a short title, like “Navy water bottle”.";
    if (!location.trim()) next.location = "Where did you lose or find it?";
    if (!date) next.date = "Pick a date.";
    if (description.trim().length < 10) next.description = "Add a sentence or two of details.";
    if (!contactName.trim()) next.contactName = "Add a name so people know who posted it.";
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    onSave({
      id: uid("lf"), type, title: title.trim(), location: location.trim(), date,
      description: description.trim(), image, contactName: contactName.trim(), status: "open", claims: [],
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Post to lost & found"
      description="Describe the item clearly so the right person can claim it. Meet in a public place on campus."
      size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="lost-form" icon={<Plus className="h-4 w-4" />}>Post item</Button></>}
    >
      <form id="lost-form" onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <span className="label">I…</span>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Post type">
            {(["lost", "found"] as const).map((item) => (
              <button key={item} type="button" onClick={() => setType(item)} aria-pressed={type === item} className={cn("rounded-xl border-2 px-3 py-2.5 text-sm font-bold capitalize transition", type === item ? "border-primary bg-primary/[0.07] text-primary" : "border-line bg-paper/40 text-muted hover:text-ink")}>
                {item === "lost" ? "Lost something" : "Found something"}
              </button>
            ))}
          </div>
        </div>
        <Field label="Item title" htmlFor="lf-title" error={errors.title}>
          <Input id="lf-title" value={title} onChange={(event) => { setTitle(event.target.value); setErrors((c) => ({ ...c, title: "" })); }} placeholder={type === "lost" ? "e.g. Navy water bottle with a yellow sticker" : "e.g. Black wired headphones"} maxLength={100} invalid={Boolean(errors.title)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Location" htmlFor="lf-location" error={errors.location}>
            <Input id="lf-location" value={location} onChange={(event) => { setLocation(event.target.value); setErrors((c) => ({ ...c, location: "" })); }} placeholder="Building, floor, or room" maxLength={100} invalid={Boolean(errors.location)} />
          </Field>
          <Field label="Date" htmlFor="lf-date" error={errors.date}>
            <Input id="lf-date" type="date" value={date} onChange={(event) => { setDate(event.target.value); setErrors((c) => ({ ...c, date: "" })); }} invalid={Boolean(errors.date)} />
          </Field>
        </div>
        <Field label="Description" htmlFor="lf-description" error={errors.description} hint={type === "found" ? "Keep one detail out so the owner can prove it’s theirs." : "Color, brand, stickers, what’s inside, where you last had it."}>
          <Textarea id="lf-description" value={description} onChange={(event) => { setDescription(event.target.value); setErrors((c) => ({ ...c, description: "" })); }} rows={3} maxLength={600} invalid={Boolean(errors.description)} />
        </Field>
        <Field label="Name to show on the post" htmlFor="lf-contact" error={errors.contactName}>
          <Input id="lf-contact" value={contactName} onChange={(event) => { setContactName(event.target.value); setErrors((c) => ({ ...c, contactName: "" })); }} placeholder="First name is enough" maxLength={40} invalid={Boolean(errors.contactName)} />
        </Field>
        <div>
          <span className="label">Photo <span className="font-normal text-faint">(optional)</span></span>
          {image ? (
            <div className="relative overflow-hidden rounded-2xl border border-line">
              <img src={image} alt="Selected item preview" className="max-h-52 w-full object-cover" />
              <button type="button" onClick={() => setImage(null)} className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-[#12151f]/80 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur hover:bg-[#12151f]" aria-label="Remove photo"><X className="h-3 w-3" /> Remove</button>
            </div>
          ) : (
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-line bg-paper/40 px-4 py-6 text-center transition hover:border-primary/40">
              <Upload className="h-5 w-5 text-primary" aria-hidden="true" />
              <span className="text-sm font-semibold text-ink">Add a photo</span>
              <span className="text-xs text-muted">JPG, PNG, WebP, or GIF under 2 MB. Avoid photos of IDs, cards, or documents.</span>
              <input type="file" accept="image/*" className="sr-only" onChange={(event) => { void pickPhoto(event.target.files?.[0]); event.target.value = ""; }} />
            </label>
          )}
          {photoError && <p className="error-text" role="alert">{photoError}</p>}
        </div>
        <InlineNotice tone="mock">Posts are visible only inside your Blue Book account in v1. Never post ID numbers, card photos, or financial details. Meet in a public place to hand items back.</InlineNotice>
      </form>
    </Modal>
  );
}
