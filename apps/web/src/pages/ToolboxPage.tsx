import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  CalendarDays, Check, ChevronRight, Copy, Download, History, Link2, ListChecks, Mic, Plus, RefreshCw,
  Save, Sparkles, Square, StickyNote, Trash2,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle, useNow } from "../lib/hooks";
import { api, errorMessage, withToken } from "../lib/api";
import { useModuleState } from "../lib/useModuleState";
import {
  CAPTURE_KINDS, MAX_CAPTURES, MAX_MILESTONES, MAX_RECAPS, MAX_SYLLABUS_ITEMS, MAX_SYLLABUS_TEXT, MILESTONE_TYPES,
  backupStatus, buildDigestSections, buildDigestText, buildRecapText, captureDraftFromShare, captureKindLabel,
  capturesToText, dateKeyLocal, groupTimelineByMonth, initialState as emptyToolboxState, mergeTimeline,
  normalizeToolboxState, normalizeUrl, parseShareParams, parseSyllabusItems, shortDayLabel, syllabusEventPayload,
  timeLabel, weekRangeLabel, weekXpFromChart,
  type BackupInterval, type CaptureItem, type CaptureKind, type DigestSettings, type Milestone, type MilestoneType,
  type RecapSnapshot, type SyllabusItem, type SyllabusItemType,
} from "../lib/toolbox";
import { dateKeyToDay } from "../lib/collegeTools";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import {
  Button, Card, ConfirmDialog, ErrorState, Field, InlineNotice, Input, LoadingState, PageHeader, Pill,
  SectionTitle, Select, Switch, Tabs, Textarea,
} from "../components/ui";
import { cn, formatDate, formatDateLong, formatTime, timeAgo, uid } from "../lib/utils";

/* ------------------------------ Types ------------------------------- */

interface DashboardData {
  todayClasses: { id: string; name: string; code: string; color: string; startTime: string; endTime: string | null; location: string }[];
  deadlines: { id: string; title: string; startAt: string; type: string }[];
  dueCards: number;
  decks: { id: string; title: string; weakest: string | null }[];
  openReviews: { id: string; topic: string; misses: number }[];
  study: { reviewsToday: number; minutesToday: number; retention: number; totalCards: number };
  gamification: {
    xp: number; streak: number;
    level: { level: number; title: string; current: number; next: number; progress: number };
    chart: { day: string; xp: number }[];
  };
}

interface CalendarEventApi {
  id: string; title: string; startAt: string; endAt?: string; allDay?: boolean; type?: string;
  description?: string; courseId?: string | null;
}

type Tab = "capture" | "recap" | "timeline" | "digest" | "syllabus";

const TABS: { id: Tab; label: string }[] = [
  { id: "capture", label: "Capture" },
  { id: "recap", label: "Recap & streak" },
  { id: "timeline", label: "Timeline" },
  { id: "digest", label: "Digest" },
  { id: "syllabus", label: "Syllabus & backup" },
];
const TAB_IDS = TABS.map((item) => item.id);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/* ------------------------------ Speech ------------------------------ */

type SpeechResult = ArrayLike<{ transcript: string }> & { isFinal?: boolean };
type SpeechEvent = { resultIndex: number; results: ArrayLike<SpeechResult> & { length: number } };
type SpeechRecognitionLike = {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void; abort?: () => void;
};
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

function describeVoiceError(code?: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access was blocked, or speech recognition is not allowed in this browser. Allow the microphone in your browser settings, or type your words instead.";
    case "no-speech":
      return "No speech was heard. Try again a little closer to the microphone, or type your words instead.";
    case "audio-capture":
      return "No microphone was found. Plug one in, or type your words instead.";
    case "network":
      return "Voice recognition needs a network connection in this browser. Type your words instead.";
    case "aborted":
      return "";
    default:
      return "Voice input stopped. You can try again or type your words instead.";
  }
}

/* ------------------------------ Helpers ----------------------------- */

function uniqueStrings(values: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const value of values) {
    const clean = (value ?? "").trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    list.push(clean);
  }
  return list;
}

/** Open to-do titles from the tasks module state, read without trusting its shape. */
function openTaskTitles(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return [];
  const tasks = (raw as { tasks?: unknown }).tasks;
  if (!Array.isArray(tasks)) return [];
  const out: string[] = [];
  for (const task of tasks) {
    if (!task || typeof task !== "object") continue;
    const item = task as { title?: unknown; done?: unknown };
    if (item.done === true || typeof item.title !== "string" || !item.title.trim()) continue;
    out.push(item.title.trim().slice(0, 100));
    if (out.length >= 8) break;
  }
  return out;
}

/** Habit names not yet checked off today, read without trusting the habits state shape. */
function habitsLeftToday(raw: unknown, todayKey: string): string[] {
  if (!raw || typeof raw !== "object") return [];
  const value = raw as { habits?: unknown; log?: unknown };
  if (!Array.isArray(value.habits)) return [];
  const log = value.log && typeof value.log === "object" ? (value.log as Record<string, unknown>) : {};
  const dayIds = Array.isArray(log[todayKey]) ? new Set((log[todayKey] as unknown[]).map(String)) : new Set<string>();
  const out: string[] = [];
  for (const habit of value.habits) {
    if (!habit || typeof habit !== "object") continue;
    const item = habit as { id?: unknown; name?: unknown };
    if (typeof item.id !== "string" || typeof item.name !== "string" || !item.name.trim()) continue;
    if (!dayIds.has(item.id)) out.push(item.name.trim().slice(0, 80));
    if (out.length >= 8) break;
  }
  return out;
}

function typeLabel(type: MilestoneType): string {
  return MILESTONE_TYPES.find((item) => item.value === type)?.label ?? "Other";
}

function typeTone(type: MilestoneType): "default" | "primary" | "lemon" | "danger" | "success" {
  if (type === "exam") return "danger";
  if (type === "deadline") return "lemon";
  if (type === "class") return "primary";
  if (type === "social") return "success";
  return "default";
}

/* ================================ PAGE =============================== */

export default function ToolboxPage() {
  useDocumentTitle("Toolbox");
  const { toast } = useApp();
  const [searchParams] = useSearchParams();
  const share = useMemo(() => parseShareParams(searchParams.toString()), [searchParams]);
  const [tab, setTab] = useState<Tab>(() => {
    if (share.hasShare) return "capture";
    const raw = searchParams.get("tab");
    return TAB_IDS.includes(raw as Tab) ? (raw as Tab) : "capture";
  });

  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("toolbox", normalizeToolboxState, emptyToolboxState);
  const now = useNow(60_000);
  const todayKey = dateKeyLocal(now);

  // Fetch only what the open tab needs.
  const needDashboard = tab === "recap" || tab === "digest";
  const dashboard = useApi<DashboardData>(needDashboard ? "/api/dashboard" : null);
  const calendarApi = useApi<{ events: CalendarEventApi[] }>(tab === "timeline" ? "/api/calendar/events" : null);
  const tasksApi = useApi<{ data: unknown }>(tab === "digest" ? "/api/state/tasks" : null);
  const habitsApi = useApi<{ data: unknown }>(tab === "digest" ? "/api/state/habits" : null);

  /* ----------------------------- Capture ---------------------------- */

  const [captureKind, setCaptureKind] = useState<CaptureKind>("note");
  const [captureText, setCaptureText] = useState("");
  const [captureUrl, setCaptureUrl] = useState("");
  const [captureError, setCaptureError] = useState("");
  const [cameFromShare, setCameFromShare] = useState(false);
  const sharePrefilled = useRef(false);
  const [captureQuery, setCaptureQuery] = useState("");
  const [captureKindFilter, setCaptureKindFilter] = useState<"all" | CaptureKind>("all");
  const [deleteCapture, setDeleteCapture] = useState<CaptureItem | null>(null);

  const [voiceKind, setVoiceKind] = useState<"task" | "note">("task");
  const [voiceText, setVoiceText] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(() => Boolean(getSpeechRecognition()));
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechBaseRef = useRef("");
  const speechFinalRef = useRef("");

  useEffect(() => {
    if (sharePrefilled.current || !share.hasShare) return;
    sharePrefilled.current = true;
    const draft = captureDraftFromShare(share);
    setCaptureKind(draft.kind);
    setCaptureText(draft.text);
    setCaptureUrl(draft.url);
    setCameFromShare(true);
  }, [share]);

  useEffect(() => () => {
    try {
      recognitionRef.current?.abort?.();
    } catch {
      // ignore cleanup errors
    }
    recognitionRef.current = null;
  }, []);

  /* ----------------------- Recap, buddy, syllabus ------------------- */

  const [reflection, setReflection] = useState("");
  const [buddyName, setBuddyName] = useState("");
  const [buddyStreak, setBuddyStreak] = useState("");
  const [buddyError, setBuddyError] = useState("");
  const [syllabusDraft, setSyllabusDraft] = useState("");

  useEffect(() => {
    if (!ready) return;
    setBuddyName(state.buddyName);
    setBuddyStreak(state.buddyStreak);
    setSyllabusDraft(state.syllabusText);
    // Hydrate the drafts once, when saved account state arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  /* ------------------------ Timeline and digest --------------------- */

  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [milestoneDate, setMilestoneDate] = useState(todayKey);
  const [milestoneType, setMilestoneType] = useState<MilestoneType>("deadline");
  const [milestoneCourse, setMilestoneCourse] = useState("");
  const [milestoneNotes, setMilestoneNotes] = useState("");
  const [milestoneError, setMilestoneError] = useState("");
  const [timelineFilter, setTimelineFilter] = useState<"all" | MilestoneType>("all");
  const [deleteMilestone, setDeleteMilestone] = useState<{ id: string; title: string } | null>(null);

  const [syllabusError, setSyllabusError] = useState("");
  const [addBusy, setAddBusy] = useState(false);

  /* ------------------------------ Guards ---------------------------- */

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Toolbox." />
        <LoadingState rows={3} label="Loading your toolbox" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Toolbox." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  /* --------------------------- Derived data -------------------------- */

  const copy = async (value: string, okMessage = "Copied.") => {
    if (!value.trim()) {
      toast("Nothing to copy yet.", "info");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      toast(okMessage, "success");
    } catch {
      toast("Could not copy. Select the text and copy it yourself.", "info");
    }
  };

  const dash = dashboard.data;
  const g = dash?.gamification;
  const weakTopics = dash ? uniqueStrings([...dash.openReviews.map((item) => item.topic), ...dash.decks.map((deck) => deck.weakest)]).slice(0, 4) : [];
  const recapInput = dash && g
    ? {
        xpThisWeek: weekXpFromChart(g.chart),
        streak: g.streak,
        dueCards: dash.dueCards,
        minutesToday: dash.study.minutesToday,
        levelLabel: `Level ${g.level.level} · ${g.level.title}`,
        deadlines: dash.deadlines.slice(0, 5).map((item) => ({ title: item.title, startAt: item.startAt })),
        weakTopics,
        reflection,
      }
    : null;
  const recapText = recapInput ? buildRecapText(recapInput, now) : "";
  const shareText = dash && g
    ? `I'm on a ${g.streak}-day study streak at Level ${g.level.level} with ${g.xp} XP on Blue Book. Want to do a 25-minute focus block together?`
    : "";
  const buddyDays = state.buddyStreak !== "" && /^\d{1,5}$/.test(state.buddyStreak) ? Number(state.buddyStreak) : null;

  const query = captureQuery.trim().toLowerCase();
  const shownCaptures = state.captures.filter((item) => {
    if (captureKindFilter !== "all" && item.kind !== captureKindFilter) return false;
    if (!query) return true;
    return `${item.text} ${item.url} ${captureKindLabel(item.kind)}`.toLowerCase().includes(query);
  });

  const timelineAll = mergeTimeline(state.milestones, calendarApi.data?.events ?? []);
  const timelineFiltered = timelineAll.filter((item) => timelineFilter === "all" || item.type === timelineFilter);
  const timelineGroups = groupTimelineByMonth(timelineFiltered);

  const digest = state.digest;
  const digestSections = dash
    ? buildDigestSections({
        classes: dash.todayClasses,
        deadlines: dash.deadlines.slice(0, 3).map((item) => ({ title: item.title, startAt: item.startAt })),
        dueCards: dash.dueCards,
        weakTopics,
        openTasks: openTaskTitles(tasksApi.data?.data),
        habitsLeft: habitsLeftToday(habitsApi.data?.data, todayKey),
        settings: digest,
      })
    : [];
  const digestDateLabel = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const digestText = buildDigestText(digestDateLabel, digestSections);

  const backup = backupStatus(state.backup, now);
  const todayLabel = formatDate(`${todayKey}T12:00:00`, { weekday: "long", month: "long", day: "numeric" });

  /* ----------------------------- Handlers ---------------------------- */

  const saveCapture = () => {
    const text = captureText.trim().slice(0, 2000);
    const rawUrl = captureUrl.trim();
    const url = normalizeUrl(rawUrl);
    if (rawUrl && !url) {
      setCaptureError("Enter a real web link that starts with http:// or https://.");
      return;
    }
    if (!text && !url) {
      setCaptureError("Add some text or a link first.");
      return;
    }
    if (state.captures.length >= MAX_CAPTURES) {
      setCaptureError(`Your inbox is full (${MAX_CAPTURES} items). Delete a few items first.`);
      return;
    }
    const item: CaptureItem = { id: uid("cap"), kind: captureKind, text, url, createdAt: new Date().toISOString() };
    update((current) => ({ ...current, captures: [item, ...current.captures].slice(0, MAX_CAPTURES) }));
    setCaptureText("");
    setCaptureUrl("");
    setCaptureError("");
    setCameFromShare(false);
    toast("Saved to your inbox.", "success");
  };

  const confirmDeleteCapture = () => {
    if (!deleteCapture) return;
    update((current) => ({ ...current, captures: current.captures.filter((item) => item.id !== deleteCapture.id) }));
    toast("Removed from your inbox.", "info");
    setDeleteCapture(null);
  };

  const stopVoice = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore stop errors
    }
    recognitionRef.current = null;
    setListening(false);
  };

  const startVoice = () => {
    setVoiceError("");
    const Ctor = getSpeechRecognition();
    if (!Ctor) {
      setSpeechSupported(false);
      setVoiceError("This browser does not support voice input here. Type in the box instead.");
      return;
    }
    try {
      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = (typeof navigator !== "undefined" && navigator.language) || "en-US";
      speechBaseRef.current = voiceText.trim() ? `${voiceText.trim()} ` : "";
      speechFinalRef.current = "";
      recognition.onresult = (event) => {
        let finalText = speechFinalRef.current;
        let interim = "";
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          const spoken = result?.[0]?.transcript ?? "";
          if (result?.isFinal) finalText += spoken;
          else interim += spoken;
        }
        speechFinalRef.current = finalText;
        setVoiceText((speechBaseRef.current + finalText + interim).slice(0, 2000));
      };
      recognition.onerror = (event) => {
        const message = describeVoiceError(event?.error);
        if (message) setVoiceError(message);
        setListening(false);
        recognitionRef.current = null;
      };
      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };
      recognition.start();
      recognitionRef.current = recognition;
      setListening(true);
    } catch {
      setVoiceError("Voice input could not start. Check your microphone permission, or type your words instead.");
      setListening(false);
      recognitionRef.current = null;
    }
  };

  const saveVoice = () => {
    const text = voiceText.trim().slice(0, 2000);
    if (!text) {
      setVoiceError("Say or type something first.");
      return;
    }
    if (listening) stopVoice();
    if (state.captures.length >= MAX_CAPTURES) {
      setVoiceError(`Your inbox is full (${MAX_CAPTURES} items). Delete a few items first.`);
      return;
    }
    const item: CaptureItem = { id: uid("cap"), kind: voiceKind, text, url: "", createdAt: new Date().toISOString() };
    update((current) => ({ ...current, captures: [item, ...current.captures].slice(0, MAX_CAPTURES) }));
    setVoiceText("");
    speechFinalRef.current = "";
    setVoiceError("");
    toast(voiceKind === "task" ? "Saved as a task in your inbox." : "Saved as a note in your inbox.", "success");
  };

  const sendVoiceToQuickCapture = () => {
    const text = voiceText.trim().slice(0, 2000);
    if (!text) {
      setVoiceError("Say or type something first.");
      return;
    }
    if (listening) stopVoice();
    setCaptureKind(voiceKind);
    setCaptureText(text);
    setCaptureUrl("");
    setCameFromShare(false);
    setCaptureError("");
    setVoiceError("");
    toast("Moved to the quick capture form. Edit it, then save.", "info");
  };

  const saveRecap = () => {
    if (!dash || !g || !recapInput) return;
    const snapshot: RecapSnapshot = {
      id: uid("recap"),
      savedAt: new Date().toISOString(),
      weekLabel: weekRangeLabel(now),
      xp: recapInput.xpThisWeek,
      streak: g.streak,
      dueCards: dash.dueCards,
      minutesToday: dash.study.minutesToday,
      reflection: reflection.trim().slice(0, 1000),
      text: recapText.slice(0, 5000),
    };
    const replacing = state.recaps.length >= MAX_RECAPS;
    update((current) => ({ ...current, recaps: [snapshot, ...current.recaps].slice(0, MAX_RECAPS) }));
    toast(replacing ? `Recap saved. The oldest snapshot was removed (${MAX_RECAPS} saved max).` : "This week's recap saved.", "success");
  };

  const saveBuddy = () => {
    const name = buddyName.trim().slice(0, 60);
    const raw = buddyStreak.trim();
    if (raw && !/^\d{1,5}$/.test(raw)) {
      setBuddyError("Enter your buddy's streak as a whole number of days, or leave it blank.");
      return;
    }
    setBuddyError("");
    update((current) => ({ ...current, buddyName: name, buddyStreak: raw }));
    setBuddyName(name);
    setBuddyStreak(raw);
    toast("Study buddy saved to your account.", "success");
  };

  const addMilestone = () => {
    const title = milestoneTitle.trim().slice(0, 120);
    if (!title) {
      setMilestoneError("Add a short title for the milestone.");
      return;
    }
    if (dateKeyToDay(milestoneDate) === null) {
      setMilestoneError("Choose a valid date.");
      return;
    }
    if (state.milestones.length >= MAX_MILESTONES) {
      setMilestoneError(`You have ${MAX_MILESTONES} milestones saved. Delete one before adding another.`);
      return;
    }
    const milestone: Milestone = {
      id: uid("mile"),
      title,
      date: milestoneDate,
      type: milestoneType,
      course: milestoneCourse.trim().slice(0, 80),
      notes: milestoneNotes.trim().slice(0, 500),
    };
    update((current) => ({ ...current, milestones: [...current.milestones, milestone].slice(0, MAX_MILESTONES) }));
    setMilestoneTitle("");
    setMilestoneCourse("");
    setMilestoneNotes("");
    setMilestoneError("");
    toast("Milestone added to your timeline.", "success");
  };

  const confirmDeleteMilestone = () => {
    if (!deleteMilestone) return;
    update((current) => ({ ...current, milestones: current.milestones.filter((item) => item.id !== deleteMilestone.id) }));
    toast("Milestone removed.", "info");
    setDeleteMilestone(null);
  };

  const patchDigest = (patch: Partial<DigestSettings>) => {
    update((current) => ({ ...current, digest: { ...current.digest, ...patch } }));
  };

  const findSyllabusDates = () => {
    const raw = syllabusDraft;
    if (!raw.trim()) {
      setSyllabusError("Paste your syllabus text first.");
      return;
    }
    const text = raw.slice(0, MAX_SYLLABUS_TEXT);
    const items = parseSyllabusItems(text, new Date());
    setSyllabusError("");
    setSyllabusDraft(text);
    update((current) => ({ ...current, syllabusText: text, syllabusItems: items }));
    if (raw.length > MAX_SYLLABUS_TEXT) toast("That text is long. Only the first 20,000 characters were read.", "info");
    if (items.length === 0) toast("No dates found. Dates need to be written out, like “Oct 14” or “10/14”.", "info");
    else toast(`Found ${items.length} dated item${items.length === 1 ? "" : "s"}. Check each one before adding.`, "success");
  };

  const saveSyllabusPlan = () => {
    if (!syllabusDraft.trim() && state.syllabusItems.length === 0) {
      setSyllabusError("Paste your syllabus text first.");
      return;
    }
    const text = syllabusDraft.slice(0, MAX_SYLLABUS_TEXT);
    setSyllabusError("");
    setSyllabusDraft(text);
    update((current) => ({ ...current, syllabusText: text, syllabusItems: current.syllabusItems.slice(0, MAX_SYLLABUS_ITEMS) }));
    toast("Plan saved in Toolbox. Open Calendar any time to import a syllabus.", "success");
  };

  const editSyllabusItem = (id: string, patch: Partial<Pick<SyllabusItem, "title" | "type" | "date">>) => {
    update((current) => ({ ...current, syllabusItems: current.syllabusItems.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  };

  const removeSyllabusItem = (id: string) => {
    update((current) => ({ ...current, syllabusItems: current.syllabusItems.filter((item) => item.id !== id) }));
  };

  const addSyllabusToCalendar = async () => {
    const valid = state.syllabusItems.filter((item) => item.title.trim() && dateKeyToDay(item.date) !== null);
    if (valid.length === 0) {
      setSyllabusError("Add at least one item with a title and a date first.");
      return;
    }
    setAddBusy(true);
    setSyllabusError("");
    let added = 0;
    let queued = 0;
    const done = new Set<string>();
    const failures: string[] = [];
    for (const item of valid) {
      try {
        const response = await api<{ queued?: boolean; offline?: boolean }>("/api/calendar/events", {
          method: "POST",
          body: syllabusEventPayload(item),
        });
        if (response?.queued) queued += 1;
        else added += 1;
        done.add(item.id);
      } catch (err) {
        failures.push(`${item.title}: ${errorMessage(err)}`);
      }
    }
    if (done.size > 0) {
      update((current) => ({ ...current, syllabusItems: current.syllabusItems.filter((item) => !done.has(item.id)) }));
    }
    setAddBusy(false);
    const skipped = state.syllabusItems.length - valid.length;
    const parts: string[] = [];
    if (added > 0) parts.push(`${added} event${added === 1 ? "" : "s"} added to your calendar.`);
    if (queued > 0) parts.push(`${queued} saved to sync when you are back online.`);
    if (failures.length > 0) parts.push(`${failures.length} could not be added.`);
    if (skipped > 0) parts.push(`${skipped} row${skipped === 1 ? "" : "s"} skipped (missing title or date).`);
    if (parts.length === 0) parts.push("Nothing was added.");
    toast(parts.join(" "), failures.length > 0 ? "info" : "success");
    if (failures.length > 0) {
      setSyllabusError(`Some items were not added. ${failures.slice(0, 3).join(" · ")}${failures.length > 3 ? " …" : ""}`);
    }
  };

  const downloadBackup = () => {
    try {
      const link = document.createElement("a");
      link.href = withToken("/api/account/export");
      link.download = `blue-book-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      update((current) => ({ ...current, backup: { ...current.backup, lastBackupAt: new Date().toISOString() } }));
      toast("Your JSON export is downloading. Keep it somewhere private.", "success");
    } catch {
      toast("The download could not start. Open Settings → Privacy & data and try there.", "danger");
    }
  };

  const markBackedUp = () => {
    update((current) => ({ ...current, backup: { ...current.backup, lastBackupAt: new Date().toISOString() } }));
    toast("Backup date updated.", "success");
  };

  /* ------------------------------- View ------------------------------ */

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Daily"
        title="Toolbox."
        description="Catch links and ideas, see your week, map the semester, plan a digest, turn a syllabus into dates, and remember backups. Everything here saves to your account."
        actions={<SaveStatus saving={saving} error={saveError} />}
      />
      <SaveErrorNotice message={saveError} className="mb-4" />

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs
          items={TABS.map((item) => ({
            ...item,
            count: item.id === "capture" && state.captures.length > 0 ? state.captures.length : item.id === "timeline" && state.milestones.length > 0 ? state.milestones.length : undefined,
          }))}
          value={tab}
          onChange={setTab}
          ariaLabel="Toolbox sections"
        />
      </div>

      {/* ============================= Capture ============================ */}
      {tab === "capture" && (
        <div className="space-y-5">
          <Card className="p-5">
            <SectionTitle
              title="Quick capture (#92)"
              description="Save a link, a note, a task, or an idea before it slips away. On a phone that supports it, share a link or text to Blue Book and this form opens filled in."
            />
            {cameFromShare && (
              <InlineNotice tone="info" className="mb-4">
                <strong className="font-semibold">Filled from what you shared.</strong> Check the text, pick a type, then save it to your inbox.
              </InlineNotice>
            )}
            {captureError && <InlineNotice tone="danger" className="mb-4">{captureError}</InlineNotice>}
            <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
              <Field label="Type" htmlFor="capture-kind">
                <Select id="capture-kind" value={captureKind} onChange={(event) => setCaptureKind(event.target.value as CaptureKind)}>
                  {CAPTURE_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
                </Select>
              </Field>
              <Field label="Link (optional)" htmlFor="capture-url">
                <Input
                  id="capture-url"
                  type="url"
                  inputMode="url"
                  value={captureUrl}
                  onChange={(event) => { setCaptureUrl(event.target.value); setCaptureError(""); }}
                  placeholder="https://…"
                  maxLength={1000}
                />
              </Field>
            </div>
            <Field label="Text" htmlFor="capture-text" className="mt-4" hint="Keep it short. To fix a saved item, delete it and add a new one.">
              <Textarea
                id="capture-text"
                value={captureText}
                onChange={(event) => { setCaptureText(event.target.value); setCaptureError(""); }}
                placeholder="e.g. Ask Professor Lee about the lab rubric"
                maxLength={2000}
                rows={3}
              />
            </Field>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button icon={<Plus className="h-4 w-4" />} onClick={saveCapture}>Save to inbox</Button>
              {(captureText || captureUrl) && (
                <Button variant="ghost" onClick={() => { setCaptureText(""); setCaptureUrl(""); setCaptureError(""); setCameFromShare(false); }}>Clear</Button>
              )}
              <span className="ml-auto text-[11px] text-muted">{state.captures.length} of {MAX_CAPTURES} saved</span>
            </div>
          </Card>

          <Card className="p-5">
            <SectionTitle
              title="Voice capture (#93)"
              description="Say a task or a note and keep your hands free. Voice input uses your browser's speech recognition. It may need a connection, and not every browser offers it. You can always type in the box."
            />
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Button
                variant={listening ? "danger" : "secondary"}
                icon={listening ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-4 w-4" />}
                onClick={listening ? stopVoice : startVoice}
              >
                {listening ? "Stop listening" : "Start voice capture"}
              </Button>
              {listening && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-danger" role="status">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-danger" aria-hidden="true" /> Listening…
                </span>
              )}
              {!speechSupported && !listening && (
                <span className="text-[11px] text-muted">This browser does not support voice input here. Type below instead.</span>
              )}
              <div className="ml-auto w-[150px] shrink-0">
                <Select aria-label="Save voice capture as" value={voiceKind} onChange={(event) => setVoiceKind(event.target.value as "task" | "note")}>
                  <option value="task">Save as task</option>
                  <option value="note">Save as note</option>
                </Select>
              </div>
            </div>
            {voiceError && <InlineNotice tone="warning" className="mb-3">{voiceError}</InlineNotice>}
            <Field label="Your words" htmlFor="voice-text" hint="Edit the words before saving. Nothing is saved until you press a save button.">
              <Textarea
                id="voice-text"
                value={voiceText}
                onChange={(event) => { setVoiceText(event.target.value.slice(0, 2000)); setVoiceError(""); }}
                placeholder="Press Start and speak, or type here…"
                rows={3}
                maxLength={2000}
              />
            </Field>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" icon={<Save className="h-3.5 w-3.5" />} onClick={saveVoice} disabled={!voiceText.trim()}>Save to inbox</Button>
              <Button variant="ghost" icon={<StickyNote className="h-3.5 w-3.5" />} onClick={sendVoiceToQuickCapture} disabled={!voiceText.trim()}>Edit in quick capture</Button>
              <Button variant="ghost" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copy(voiceText, "Transcript copied.")} disabled={!voiceText.trim()}>Copy text</Button>
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-bold text-ink">Your inbox</h2>
                <p className="mt-0.5 text-xs text-muted">{shownCaptures.length} of {state.captures.length} saved item{state.captures.length === 1 ? "" : "s"}</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                icon={<Copy className="h-3.5 w-3.5" />}
                disabled={shownCaptures.length === 0}
                onClick={() => copy(capturesToText(shownCaptures), "Shown items copied.")}
              >
                Copy shown
              </Button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
              <Input aria-label="Search your inbox" placeholder="Search items…" value={captureQuery} onChange={(event) => setCaptureQuery(event.target.value)} />
              <Select aria-label="Filter inbox by type" value={captureKindFilter} onChange={(event) => setCaptureKindFilter(event.target.value as "all" | CaptureKind)}>
                <option value="all">All types</option>
                {CAPTURE_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
              </Select>
            </div>
            {state.captures.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-7 text-center">
                <p className="text-sm font-semibold text-ink">Your inbox is empty</p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Save a link or a quick thought above. Inbox items stay in your account until you delete them.</p>
              </div>
            ) : shownCaptures.length === 0 ? (
              <p className="mt-4 rounded-xl bg-paper px-4 py-4 text-sm text-muted">No items match that search. Clear the search or pick another type.</p>
            ) : (
              <ul className="mt-4 divide-y divide-line/70">
                {shownCaptures.map((item) => (
                  <li key={item.id} className="flex items-start gap-3 py-3">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
                      {item.kind === "link" ? <Link2 className="h-4 w-4" /> : item.kind === "task" ? <ListChecks className="h-4 w-4" /> : item.kind === "idea" ? <Sparkles className="h-4 w-4" /> : <StickyNote className="h-4 w-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Pill tone={item.kind === "task" ? "lemon" : item.kind === "link" ? "primary" : "default"} className="!py-0.5 !text-[10px]">{captureKindLabel(item.kind)}</Pill>
                        <span className="text-[11px] text-muted">{timeAgo(item.createdAt)}</span>
                      </div>
                      {item.text && <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{item.text}</p>}
                      {item.url && (
                        <a href={item.url} target="_blank" rel="noopener noreferrer" className="link mt-1 inline-block break-all text-xs">{item.url}</a>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        className="btn-icon h-8 w-8"
                        aria-label={`Copy ${captureKindLabel(item.kind).toLowerCase()}`}
                        title="Copy"
                        onClick={() => copy(`${item.text}${item.url ? `\n${item.url}` : ""}`, "Item copied.")}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                        aria-label={`Delete ${captureKindLabel(item.kind).toLowerCase()}`}
                        title="Delete"
                        onClick={() => setDeleteCapture(item)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {/* ========================== Recap & streak ======================== */}
      {tab === "recap" && (
        <div className="space-y-5">
          <Card className="p-5">
            <SectionTitle
              title="Weekly recap (#94)"
              description={`${weekRangeLabel(now)} · what you finished and what is next.`}
              action={<Button size="sm" variant="ghost" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={dashboard.reload}>Refresh</Button>}
            />
            {dashboard.error && !dash ? (
              <InlineNotice tone="warning" action={<Button size="sm" variant="secondary" onClick={dashboard.reload}>Try again</Button>}>
                {dashboard.error}
              </InlineNotice>
            ) : dashboard.loading && !dash ? (
              <div className="space-y-2.5" role="status" aria-label="Loading your week">
                <div className="skeleton h-16 w-full" />
                <div className="skeleton h-24 w-full" />
              </div>
            ) : dash && g && recapInput ? (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl border border-line bg-paper/60 p-3.5">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">XP this week</p>
                    <p className="mt-1 font-display text-3xl leading-none text-ink">{recapInput.xpThisWeek}</p>
                  </div>
                  <div className="rounded-2xl border border-line bg-paper/60 p-3.5">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Study streak</p>
                    <p className="mt-1 font-display text-3xl leading-none text-ink">{g.streak}<span className="ml-1 font-sans text-xs font-semibold text-muted">days</span></p>
                  </div>
                  <div className="rounded-2xl border border-line bg-paper/60 p-3.5">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Studied today</p>
                    <p className="mt-1 font-display text-3xl leading-none text-ink">{dash.study.minutesToday}<span className="ml-1 font-sans text-xs font-semibold text-muted">min</span></p>
                  </div>
                  <div className="rounded-2xl border border-line bg-paper/60 p-3.5">
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Cards due</p>
                    <p className="mt-1 font-display text-3xl leading-none text-ink">{dash.dueCards}</p>
                  </div>
                </div>
                <p className="mt-4 text-sm leading-relaxed text-muted">
                  You are on a <strong className="font-semibold text-ink">{g.streak}-day streak</strong> at Level {g.level.level} ({g.level.title}).{" "}
                  {dash.study.reviewsToday > 0
                    ? `You reviewed ${dash.study.reviewsToday} card${dash.study.reviewsToday === 1 ? "" : "s"} today`
                    : "No card reviews are logged today yet"}
                  {dash.study.minutesToday > 0 ? ` and studied for ${dash.study.minutesToday} minute${dash.study.minutesToday === 1 ? "" : "s"}.` : "."}
                </p>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <div>
                    <p className="section-label mb-2">Coming up</p>
                    {recapInput.deadlines.length === 0 ? (
                      <p className="text-sm text-muted">Nothing due on your calendar right now.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {recapInput.deadlines.map((item) => (
                          <li key={`${item.title}-${item.startAt}`} className="flex items-center justify-between gap-3 rounded-xl bg-paper/60 px-3 py-2 text-sm">
                            <span className="min-w-0 truncate font-medium text-ink">{item.title}</span>
                            <span className="shrink-0 text-xs text-muted">{shortDayLabel(item.startAt, now)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <p className="section-label mb-2">Worth a look</p>
                    {weakTopics.length === 0 ? (
                      <p className="text-sm text-muted">Quiz misses and card ratings will list weak topics here.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {weakTopics.map((topic) => <Pill key={topic} tone="default">{topic}</Pill>)}
                      </div>
                    )}
                  </div>
                </div>
                <Field label="A note to self" htmlFor="toolbox-reflection" optional className="mt-4" hint="Saved inside the recap snapshot. One sentence is enough.">
                  <Textarea
                    id="toolbox-reflection"
                    value={reflection}
                    onChange={(event) => setReflection(event.target.value.slice(0, 1000))}
                    placeholder="What helped this week? One small thing for next week?"
                    rows={2}
                    maxLength={1000}
                  />
                </Field>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button icon={<Save className="h-4 w-4" />} onClick={saveRecap}>Save this week's recap</Button>
                  <Button variant="secondary" icon={<Copy className="h-4 w-4" />} onClick={() => copy(recapText, "Recap copied.")}>Copy recap</Button>
                </div>
                <details className="mt-4 rounded-2xl border border-line bg-paper/40 px-4 py-3">
                  <summary className="cursor-pointer text-xs font-semibold text-ink">Read the recap text</summary>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted">{recapText}</p>
                </details>
                {state.recaps.length > 0 && (
                  <div className="mt-5">
                    <p className="section-label mb-2">Saved recaps ({state.recaps.length}/{MAX_RECAPS})</p>
                    <ul className="space-y-2">
                      {state.recaps.map((snapshot) => (
                        <li key={snapshot.id} className="flex items-start gap-3 rounded-xl border border-line bg-paper/40 px-3.5 py-3">
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <History className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-ink">{snapshot.weekLabel || "Saved week"}</p>
                            <p className="mt-0.5 text-xs text-muted">
                              {snapshot.xp} XP · {snapshot.streak}-day streak · saved {formatDate(snapshot.savedAt, { year: "numeric" })}
                            </p>
                            {snapshot.reflection && <p className="mt-1 text-xs leading-relaxed text-muted">“{snapshot.reflection}”</p>}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              className="btn-icon h-8 w-8"
                              aria-label="Copy saved recap"
                              title="Copy"
                              onClick={() => copy(snapshot.text, "Recap copied.")}
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                              aria-label="Delete saved recap"
                              title="Delete"
                              onClick={() => {
                                update((current) => ({ ...current, recaps: current.recaps.filter((item) => item.id !== snapshot.id) }));
                                toast("Saved recap removed.", "info");
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            ) : (
              <InlineNotice tone="info">Your weekly recap needs the dashboard. Refresh to try again.</InlineNotice>
            )}
          </Card>

          <Card className="p-5">
            <SectionTitle
              title="Share a study streak (#96)"
              description="Copy a short progress note for a friend. Nothing is posted or shared unless you paste it yourself."
            />
            {dashboard.error && !dash ? (
              <p className="text-sm text-muted">The streak needs the dashboard. Refresh above to try again.</p>
            ) : dash && g ? (
              <>
                <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-lemon/50 px-4 py-3.5">
                  <span className="font-display text-4xl leading-none text-ink">
                    {g.streak}<span className="ml-1 font-sans text-xs font-semibold text-ink/65">day streak</span>
                  </span>
                  <span className="text-xs font-semibold text-ink/70">Level {g.level.level} · {g.xp} XP</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="ml-auto"
                    icon={<Copy className="h-3.5 w-3.5" />}
                    onClick={() => copy(shareText, "Progress message copied.")}
                  >
                    Copy progress message
                  </Button>
                </div>
                <p className="mt-3 whitespace-pre-wrap rounded-xl border border-line bg-paper/50 px-3.5 py-3 text-sm leading-relaxed text-muted">{shareText}</p>
              </>
            ) : (
              <div className="skeleton h-16 w-full" role="status" aria-label="Loading your streak" />
            )}
            <div className="mt-4 rounded-2xl border border-line bg-paper/40 p-4">
              <p className="section-label mb-3">Study buddy</p>
              {buddyError && <InlineNotice tone="danger" className="mb-3">{buddyError}</InlineNotice>}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Buddy's name" htmlFor="buddy-name" optional>
                  <Input
                    id="buddy-name"
                    value={buddyName}
                    onChange={(event) => { setBuddyName(event.target.value); setBuddyError(""); }}
                    placeholder="e.g. Maya"
                    maxLength={60}
                  />
                </Field>
                <Field label="Buddy's streak (days)" htmlFor="buddy-streak" optional hint="Ask them, then type their number. There is no live sharing.">
                  <Input
                    id="buddy-streak"
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    value={buddyStreak}
                    onChange={(event) => { setBuddyStreak(event.target.value); setBuddyError(""); }}
                    placeholder="e.g. 4"
                  />
                </Field>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button size="sm" variant="secondary" icon={<Save className="h-3.5 w-3.5" />} onClick={saveBuddy}>Save buddy</Button>
                {dash && g && buddyDays !== null && (
                  <p className="text-xs leading-relaxed text-muted">
                    You: <strong className="font-semibold text-ink">{g.streak} day{g.streak === 1 ? "" : "s"}</strong> · {state.buddyName.trim() || "Buddy"}:{" "}
                    <strong className="font-semibold text-ink">{buddyDays} day{buddyDays === 1 ? "" : "s"}</strong>{" "}
                    {g.streak === buddyDays
                      ? "— you are tied."
                      : g.streak > buddyDays
                        ? `— you are ahead by ${g.streak - buddyDays} day${g.streak - buddyDays === 1 ? "" : "s"}.`
                        : `— you are behind by ${buddyDays - g.streak} day${buddyDays - g.streak === 1 ? "" : "s"}. One focus block counts.`}
                  </p>
                )}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* ============================ Timeline =========================== */}
      {tab === "timeline" && (
        <div className="space-y-5">
          <Card className="p-5">
            <SectionTitle
              title="Semester timeline (#95)"
              description={`Today · ${todayLabel}. Add your own milestones and see them next to calendar events for the whole semester.`}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Milestone" htmlFor="milestone-title">
                <Input
                  id="milestone-title"
                  value={milestoneTitle}
                  onChange={(event) => { setMilestoneTitle(event.target.value); setMilestoneError(""); }}
                  placeholder="e.g. Spring break starts"
                  maxLength={120}
                />
              </Field>
              <Field label="Date" htmlFor="milestone-date">
                <Input
                  id="milestone-date"
                  type="date"
                  value={milestoneDate}
                  onChange={(event) => { setMilestoneDate(event.target.value); setMilestoneError(""); }}
                />
              </Field>
              <Field label="Type" htmlFor="milestone-type">
                <Select id="milestone-type" value={milestoneType} onChange={(event) => setMilestoneType(event.target.value as MilestoneType)}>
                  {MILESTONE_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </Select>
              </Field>
              <Field label="Course" htmlFor="milestone-course" optional>
                <Input
                  id="milestone-course"
                  value={milestoneCourse}
                  onChange={(event) => setMilestoneCourse(event.target.value)}
                  placeholder="e.g. BIO 201"
                  maxLength={80}
                />
              </Field>
            </div>
            <Field label="Notes" htmlFor="milestone-notes" optional className="mt-4">
              <Input
                id="milestone-notes"
                value={milestoneNotes}
                onChange={(event) => setMilestoneNotes(event.target.value)}
                placeholder="Anything to remember"
                maxLength={500}
              />
            </Field>
            {milestoneError && <InlineNotice tone="danger" className="mt-3">{milestoneError}</InlineNotice>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button icon={<Plus className="h-4 w-4" />} onClick={addMilestone}>Add milestone</Button>
              <span className="text-[11px] text-muted">{state.milestones.length} of {MAX_MILESTONES} milestones saved</span>
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-bold text-ink">Your semester</h2>
                <p className="mt-0.5 text-xs text-muted">
                  {calendarApi.loading ? "Loading calendar items…" : "Past items are dimmed. Today's items are marked."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-[140px]">
                  <Select aria-label="Filter timeline by type" value={timelineFilter} onChange={(event) => setTimelineFilter(event.target.value as "all" | MilestoneType)}>
                    <option value="all">All types</option>
                    {MILESTONE_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </Select>
                </div>
                <Button size="sm" variant="secondary" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={calendarApi.reload}>Refresh</Button>
              </div>
            </div>
            {calendarApi.error && (
              <InlineNotice tone="warning" className="mt-3">
                Calendar items did not load ({calendarApi.error}). Your own milestones are still shown below.
              </InlineNotice>
            )}
            {timelineGroups.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-7 text-center">
                <p className="text-sm font-semibold text-ink">Nothing on the timeline yet</p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
                  Add a milestone above, or add deadlines and exams on the calendar. Classes, breaks, and exam weeks show up here too.
                </p>
                <Link to="/calendar" className="btn-secondary btn-sm mt-3">Open calendar</Link>
              </div>
            ) : (
              <div className="mt-4 space-y-5">
                {timelineGroups.map((group) => (
                  <section key={group.key} aria-label={group.label}>
                    <h3 className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-muted">{group.label}</h3>
                    <ul className="space-y-1.5">
                      {group.items.map((item) => {
                        const past = item.date < todayKey;
                        const isToday = item.date === todayKey;
                        const date = new Date(`${item.date}T12:00:00`);
                        const valid = !Number.isNaN(date.getTime());
                        return (
                          <li
                            key={item.id}
                            className={cn(
                              "flex items-start gap-3 rounded-xl border px-3.5 py-2.5",
                              isToday ? "border-primary/40 bg-primary/[0.05]" : "border-line bg-paper/40",
                              past && !isToday && "opacity-60",
                            )}
                          >
                            <span className="mt-0.5 flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-lg border border-line bg-surface text-center" aria-hidden="true">
                              <span className="text-[9px] font-bold uppercase text-muted">{valid ? date.toLocaleDateString("en-US", { month: "short" }) : ""}</span>
                              <span className="font-display text-lg leading-none text-ink">{valid ? date.getDate() : "?"}</span>
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="text-sm font-semibold text-ink">{item.title}</p>
                                <Pill tone={typeTone(item.type)} className="!py-0.5 !text-[10px]">{typeLabel(item.type)}</Pill>
                                {isToday && <Pill tone="primary" className="!py-0.5 !text-[10px]">Today</Pill>}
                              </div>
                              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                                <span>{item.source === "calendar" ? "Calendar" : "Milestone"}</span>
                                {item.time && <span>· {formatTime(item.time)}</span>}
                                {item.course && <span>· {item.course}</span>}
                              </p>
                              {item.notes && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{item.notes}</p>}
                            </div>
                            {item.source === "milestone" && (
                              <button
                                type="button"
                                className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                                aria-label={`Delete milestone ${item.title}`}
                                title="Delete milestone"
                                onClick={() => setDeleteMilestone({ id: item.id.replace(/^mile:/, ""), title: item.title })}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ============================= Digest ============================ */}
      {tab === "digest" && (
        <div className="space-y-5">
          <InlineNotice tone="mock">
            <strong className="font-semibold">Your digest plan, saved and previewed.</strong> Push reminders are controlled in Settings → Notifications. The hosted version has no background scheduler, so Blue Book does not send this digest automatically at your chosen time. Use the preview to plan your day.{" "}
            <Link to="/settings?tab=notifications" className="link font-semibold">Open notification settings</Link>
          </InlineNotice>
          <Card className="p-5">
            <SectionTitle title="Smart digest (#97)" description="Pick a time and what to include. You get one short preview instead of many alerts." />
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Switch
                  checked={digest.enabled}
                  onChange={(next) => patchDigest({ enabled: next })}
                  label="Plan a daily digest"
                  description="Saved as your preference. See the note above about automatic delivery."
                />
              </div>
              <Field label="Digest time" htmlFor="digest-time">
                <Input
                  id="digest-time"
                  type="time"
                  value={digest.time}
                  onChange={(event) => { if (TIME_RE.test(event.target.value)) patchDigest({ time: event.target.value }); }}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Quiet start" htmlFor="digest-quiet-start">
                  <Input
                    id="digest-quiet-start"
                    type="time"
                    value={digest.quietStart}
                    onChange={(event) => { if (TIME_RE.test(event.target.value)) patchDigest({ quietStart: event.target.value }); }}
                  />
                </Field>
                <Field label="Quiet end" htmlFor="digest-quiet-end">
                  <Input
                    id="digest-quiet-end"
                    type="time"
                    value={digest.quietEnd}
                    onChange={(event) => { if (TIME_RE.test(event.target.value)) patchDigest({ quietEnd: event.target.value }); }}
                  />
                </Field>
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Switch checked={digest.events} onChange={(next) => patchDigest({ events: next })} label="Today's classes" />
              <Switch checked={digest.deadlines} onChange={(next) => patchDigest({ deadlines: next })} label="Deadlines" />
              <Switch checked={digest.dueCards} onChange={(next) => patchDigest({ dueCards: next })} label="Cards due" />
              <Switch checked={digest.habits} onChange={(next) => patchDigest({ habits: next })} label="Habits & to-dos" />
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">
              Quiet hours are saved with your digest plan. Push reminders from Settings use the quiet hours set there.
            </p>
          </Card>
          <Card className="p-5">
            <SectionTitle
              title="Preview"
              description={`${digestDateLabel}${digest.enabled ? ` · planned for ${timeLabel(digest.time)}` : " · digest is off"}`}
              action={
                <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} disabled={!dash} onClick={() => copy(digestText, "Digest copied.")}>
                  Copy digest
                </Button>
              }
            />
            {dashboard.error && !dash ? (
              <InlineNotice tone="warning" action={<Button size="sm" variant="secondary" onClick={dashboard.reload}>Try again</Button>}>
                {dashboard.error}
              </InlineNotice>
            ) : dashboard.loading && !dash ? (
              <div className="space-y-2.5" role="status" aria-label="Loading digest preview">
                <div className="skeleton h-16 w-full" />
                <div className="skeleton h-24 w-full" />
              </div>
            ) : digestSections.length === 0 ? (
              <p className="text-sm text-muted">Turn on at least one section to see a preview.</p>
            ) : (
              <div className={cn("space-y-4", !digest.enabled && "opacity-60")}>
                {digestSections.map((section) => (
                  <div key={section.title}>
                    <p className="section-label mb-1.5">{section.title}</p>
                    <ul className="space-y-1">
                      {section.lines.map((line, index) => (
                        <li key={`${section.title}-${index}`} className="flex items-start gap-2 text-sm leading-relaxed text-ink">
                          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                          {line}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {(tasksApi.loading || habitsApi.loading) && <p className="text-[11px] text-muted">Loading to-dos and habits…</p>}
                {(tasksApi.error || habitsApi.error) && (
                  <p className="text-[11px] text-muted">To-dos or habits could not load right now. The rest of the preview is still shown.</p>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ======================= Syllabus & backup ======================= */}
      {tab === "syllabus" && (
        <div className="space-y-5">
          <Card className="p-5">
            <SectionTitle
              title="Syllabus to tasks and exam dates (#98)"
              description="Paste your syllabus. Blue Book reads dates that are written out and lets you fix each row before adding it to your calendar."
            />
            {syllabusError && <InlineNotice tone="danger" className="mb-3">{syllabusError}</InlineNotice>}
            <Field
              label="Syllabus text"
              htmlFor="syllabus-text"
              hint="Dates like “Oct 14”, “October 14, 2026”, or “10/14” work best. With no year, Blue Book picks the next upcoming date. It never guesses a missing date."
            >
              <Textarea
                id="syllabus-text"
                value={syllabusDraft}
                onChange={(event) => { setSyllabusDraft(event.target.value); setSyllabusError(""); }}
                placeholder={"Example:\nExam 1 — Sep 30\nQuiz 2 on Oct 14\nFinal exam: Dec 12"}
                rows={6}
                maxLength={MAX_SYLLABUS_TEXT + 2000}
              />
            </Field>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button icon={<Sparkles className="h-4 w-4" />} onClick={findSyllabusDates}>Find dates</Button>
              <Button variant="secondary" icon={<Save className="h-4 w-4" />} onClick={saveSyllabusPlan}>Save plan</Button>
              <Link to="/calendar?import=1" className="link text-xs">Import with AI in Calendar</Link>
              <span className="ml-auto text-[11px] text-muted">{syllabusDraft.length.toLocaleString()} / {MAX_SYLLABUS_TEXT.toLocaleString()} characters</span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              A saved plan stays in Toolbox, even offline. Adding to the calendar needs a connection; offline adds are queued on this device and sync later.
            </p>

            <div className="mt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ink">Dated items ({state.syllabusItems.length})</h3>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<CalendarDays className="h-3.5 w-3.5" />}
                  loading={addBusy}
                  disabled={state.syllabusItems.length === 0}
                  onClick={() => void addSyllabusToCalendar()}
                >
                  Add to calendar
                </Button>
              </div>
              {state.syllabusItems.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-xs leading-relaxed text-muted">
                  Paste your syllabus above and press <strong className="font-semibold text-ink">Find dates</strong>. Check every row, then add the ones you want to your calendar.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {state.syllabusItems.map((item) => (
                    <li key={item.id} className="grid gap-2 rounded-xl border border-line bg-paper/40 p-3 sm:grid-cols-[minmax(0,1fr)_130px_150px_36px] sm:items-center">
                      <Input
                        aria-label={`Item title: ${item.title || "untitled"}`}
                        value={item.title}
                        onChange={(event) => editSyllabusItem(item.id, { title: event.target.value.slice(0, 140) })}
                        maxLength={140}
                      />
                      <Select
                        aria-label={`Item type: ${item.title || "untitled"}`}
                        value={item.type}
                        onChange={(event) => editSyllabusItem(item.id, { type: event.target.value as SyllabusItemType })}
                      >
                        <option value="exam">Exam</option>
                        <option value="assignment">Assignment</option>
                        <option value="reading">Reading</option>
                        <option value="other">Other</option>
                      </Select>
                      <Input
                        aria-label={`Item date: ${item.title || "untitled"}`}
                        type="date"
                        value={item.date}
                        onChange={(event) => editSyllabusItem(item.id, { date: event.target.value })}
                      />
                      <button
                        type="button"
                        className="btn-icon h-9 w-9 justify-self-end text-muted hover:!bg-danger/10 hover:!text-danger"
                        aria-label={`Remove ${item.title || "item"}`}
                        title="Remove row"
                        onClick={() => removeSyllabusItem(item.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          <Card className="p-5">
            <SectionTitle
              title="Backup reminder (#100)"
              description="Download one file with your Blue Book data, and keep it somewhere private."
            />
            {state.backup.interval !== "off" && backup.due && (
              <InlineNotice tone="warning" className="mb-4">
                <strong className="font-semibold">Time for a backup.</strong>{" "}
                {state.backup.lastBackupAt
                  ? `It has been ${backup.daysSince ?? 0} day${backup.daysSince === 1 ? "" : "s"} since your last backup.`
                  : "You have not marked a backup yet. Download a copy so a lost phone or cleared browser does not take your notes with it."}
              </InlineNotice>
            )}
            {state.backup.interval !== "off" && !backup.due && (
              <InlineNotice tone="success" className="mb-4">
                <strong className="font-semibold">Backup is up to date.</strong> Last backup: {state.backup.lastBackupAt ? formatDateLong(state.backup.lastBackupAt) : "marked today"}.
                {backup.daysLeft !== null ? ` Next reminder in ${backup.daysLeft} day${backup.daysLeft === 1 ? "" : "s"}.` : ""}
              </InlineNotice>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Remind me" htmlFor="backup-interval" hint="The reminder shows here on this page. Blue Book does not send an email about it.">
                <Select
                  id="backup-interval"
                  value={state.backup.interval}
                  onChange={(event) => {
                    const interval = event.target.value as BackupInterval;
                    update((current) => ({ ...current, backup: { ...current.backup, interval } }));
                  }}
                >
                  <option value="off">No reminder</option>
                  <option value="weekly">Every week</option>
                  <option value="monthly">Every month</option>
                </Select>
              </Field>
              <div className="rounded-2xl border border-line bg-paper/40 p-3.5">
                <p className="section-label">Last backup</p>
                <p className="mt-1 text-sm font-semibold text-ink">{state.backup.lastBackupAt ? formatDateLong(state.backup.lastBackupAt) : "Not marked yet"}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">Downloading the file marks today as backed up. Use “Mark as backed up” if you saved a copy another way.</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button icon={<Download className="h-4 w-4" />} onClick={downloadBackup}>Download full backup</Button>
              <Button variant="secondary" icon={<Check className="h-4 w-4" />} onClick={markBackedUp}>Mark as backed up</Button>
              <Link to="/settings?tab=privacy" className="btn-ghost inline-flex items-center gap-1.5 text-sm">
                Privacy & data <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div>
                <p className="section-label mb-2">What the file includes</p>
                <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted">
                  <li>Notes, flashcards, decks, quizzes, and study history</li>
                  <li>Calendar, courses, grades, and focus sessions</li>
                  <li>College-life tools: habits, to-dos, budget, sleep, and the rest</li>
                  <li>Toolbox items saved on this page</li>
                </ul>
              </div>
              <div>
                <p className="section-label mb-2">Backup checklist</p>
                <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-muted">
                  <li>Press <strong className="font-semibold text-ink">Download full backup</strong> and wait for the file.</li>
                  <li>Store the JSON file somewhere private, like a cloud drive you control.</li>
                  <li>Keep the server's <code className="rounded bg-paper px-1 text-[11px]">DATA_ENCRYPTION_KEY</code> in a separate safe place. Without it, encrypted data cannot be read.</li>
                  <li>Open the file once to check it saved correctly. It is plain JSON, so do not share it.</li>
                  <li>Repeat on your reminder interval, or before you switch phones.</li>
                </ol>
              </div>
            </div>
            <p className="mt-4 text-[11px] leading-relaxed text-muted">
              This downloads a copy to this device. Blue Book does not email it and does not keep a second copy for you. The same export is in Settings → Privacy & data.
            </p>
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteCapture)}
        onClose={() => setDeleteCapture(null)}
        onConfirm={confirmDeleteCapture}
        title="Delete this inbox item?"
        confirmLabel="Delete item"
      >
        <p>
          {deleteCapture
            ? `“${deleteCapture.text.slice(0, 120) || deleteCapture.url}” will be removed from your inbox. This cannot be undone.`
            : ""}
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(deleteMilestone)}
        onClose={() => setDeleteMilestone(null)}
        onConfirm={confirmDeleteMilestone}
        title="Delete this milestone?"
        confirmLabel="Delete milestone"
      >
        <p>
          {deleteMilestone
            ? `“${deleteMilestone.title}” will be removed from your timeline. Calendar events are not changed.`
            : ""}
        </p>
      </ConfirmDialog>
    </div>
  );
}
