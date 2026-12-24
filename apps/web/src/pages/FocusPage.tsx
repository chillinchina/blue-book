import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle, ArrowRight, Bell, Check, CheckCircle2, ChevronRight, Clock, CloudRain, Coffee,
  Headphones, Info, ListChecks, Loader2, Pause, Play, Plus, Radio, RefreshCw, RotateCcw, SkipForward,
  Square, Timer, Trash2, Users, Volume2, Waves, X, Zap, LogOut, DoorOpen, Copy, Droplets, StretchHorizontal,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import {
  Button, Card, ConfirmDialog, ErrorState, Field, InlineNotice, Input, LoadingState, MiniBars,
  PageHeader, Pill, ProgressBar, SectionTitle, Select, Switch,
} from "../components/ui";
import { cn, formatTime, initials, timeAgo, uid } from "../lib/utils";

/* ------------------------------- Types ------------------------------- */

type AmbientKind = "off" | "rain" | "brown" | "white" | "cafe";
type Phase = "focus" | "break";
type FriendStatus = "focus" | "break" | "idle";
type CountType = "pages" | "problems" | "cards";

interface FocusSettings {
  pomodoro: number;
  shortBreak: number;
  longBreak: number;
  longBreakEvery: number;
  sound: string;
  notify: boolean;
  checklist: string[];
  customFocus?: number;
  customBreak?: number;
  waterNudges: boolean;
  stretchNudges: boolean;
  waterEveryMin: number;
  stretchEveryMin: number;
}
interface FocusSession {
  id: string;
  label: string;
  durationMin: number;
  mode: string;
  completedAt: string;
  completed: boolean;
  count?: number;
  countType?: CountType;
  countTarget?: number;
}
interface RoomMember { id: string; name: string; status: FriendStatus; minutes: number; demo: boolean }
interface Room { id: string; code: string; name: string; members: RoomMember[]; demo: boolean }
interface FocusData {
  settings: FocusSettings;
  sessions: FocusSession[];
  rooms: Room[];
  activeRoomId: string;
}

const DEFAULT_CHECKLIST = [
  "Phone in another room or face down",
  "Close extra tabs and apps",
  "Water bottle filled",
  "One clear task written down",
  "Tell roommates you are focusing",
];

const DEFAULT_SETTINGS: FocusSettings = {
  pomodoro: 25, shortBreak: 5, longBreak: 15, longBreakEvery: 4, sound: "rain", notify: true,
  checklist: DEFAULT_CHECKLIST, customFocus: 40, customBreak: 10,
  waterNudges: true, stretchNudges: true, waterEveryMin: 15, stretchEveryMin: 25,
};

const COUNT_TYPES: { value: CountType; label: string; one: string }[] = [
  { value: "pages", label: "Pages", one: "page" },
  { value: "problems", label: "Problems", one: "problem" },
  { value: "cards", label: "Cards", one: "card" },
];

const NUDGE_INTERVALS = [5, 10, 15, 20, 25, 30, 45, 60, 90, 120];

function countTypeLabel(type: CountType | undefined): string {
  return COUNT_TYPES.find((item) => item.value === type)?.label.toLowerCase() ?? "items";
}

const DEFAULT_ROOMS: Room[] = [
  {
    id: "room-bio", code: "BIO-201", name: "Bio grind room", demo: true,
    members: [
      { id: "m-maya", name: "Maya", status: "focus", minutes: 25, demo: true },
      { id: "m-devon", name: "Devon", status: "break", minutes: 15, demo: true },
      { id: "m-lina", name: "Lina", status: "focus", minutes: 50, demo: true },
    ],
  },
  {
    id: "room-lib", code: "LIB-3F", name: "Library quiet crew", demo: true,
    members: [
      { id: "m-sam", name: "Sam", status: "focus", minutes: 25, demo: true },
      { id: "m-priya", name: "Priya", status: "idle", minutes: 0, demo: true },
    ],
  },
  {
    id: "room-night", code: "OWL-12", name: "Night owls", demo: true,
    members: [
      { id: "m-jordan", name: "Jordan", status: "focus", minutes: 25, demo: true },
      { id: "m-ana", name: "Ana", status: "break", minutes: 5, demo: true },
    ],
  },
];

function normalizeSettings(raw: unknown): FocusSettings {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<FocusSettings>;
  const clampMinutes = (input: unknown, fallback: number, min: number, max: number) => {
    const n = Number(input);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  };
  return {
    pomodoro: clampMinutes(value.pomodoro, 25, 5, 120),
    shortBreak: clampMinutes(value.shortBreak, 5, 1, 30),
    longBreak: clampMinutes(value.longBreak, 15, 5, 60),
    longBreakEvery: clampMinutes(value.longBreakEvery, 4, 2, 8),
    sound: value.sound ?? "rain",
    notify: value.notify !== false,
    checklist: Array.isArray(value.checklist) && value.checklist.length > 0 ? value.checklist.map(String).slice(0, 12) : DEFAULT_CHECKLIST,
    customFocus: clampMinutes(value.customFocus, 40, 5, 120),
    customBreak: clampMinutes(value.customBreak, 10, 1, 30),
    waterNudges: value.waterNudges !== false,
    stretchNudges: value.stretchNudges !== false,
    waterEveryMin: clampMinutes(value.waterEveryMin, 15, 5, 120),
    stretchEveryMin: clampMinutes(value.stretchEveryMin, 25, 5, 120),
  };
}

function normalizeData(raw: unknown): FocusData {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const sessions: FocusSession[] = Array.isArray(value.sessions)
    ? (value.sessions as Partial<FocusSession>[]).filter(Boolean).map((item) => ({
        id: String(item.id ?? uid("foc")),
        label: String(item.label ?? "Study session"),
        durationMin: Math.max(1, Number(item.durationMin ?? 25)),
        mode: String(item.mode ?? "pomodoro"),
        completedAt: String(item.completedAt ?? new Date().toISOString()),
        completed: item.completed !== false,
        count: Number.isFinite(Number(item.count)) && Number(item.count) > 0 ? Math.min(100_000, Math.round(Number(item.count))) : undefined,
        countType: item.countType === "pages" || item.countType === "problems" || item.countType === "cards" ? item.countType : undefined,
        countTarget: Number.isFinite(Number(item.countTarget)) && Number(item.countTarget) > 0 ? Math.min(100_000, Math.round(Number(item.countTarget))) : undefined,
      }))
    : [];

  let rooms: Room[] = DEFAULT_ROOMS;
  const rawRooms = value.rooms as Room[] | undefined;
  const rawRoom = value.room as { code?: string; name?: string; members?: { name: string; minutes: number; status: string }[] } | undefined;
  if (Array.isArray(rawRooms) && rawRooms.length > 0) {
    rooms = rawRooms.map((room) => ({
      id: String(room.id ?? uid("room")),
      code: String(room.code ?? "ROOM"),
      name: String(room.name ?? "Study room"),
      demo: true,
      members: Array.isArray(room.members)
        ? room.members.map((member) => ({ id: member.id ?? uid("mem"), name: String(member.name), status: (["focus", "break", "idle"].includes(member.status) ? member.status : "idle") as FriendStatus, minutes: Number(member.minutes) || 0, demo: member.demo !== false }))
        : [],
    }));
  } else if (rawRoom) {
    rooms = [
      {
        id: "room-bio", code: String(rawRoom.code ?? "BIO-201"), name: String(rawRoom.name ?? "Study room"), demo: true,
        members: (rawRoom.members ?? []).map((member, index) => ({ id: `m-${index}-${member.name}`, name: String(member.name), status: (member.status === "focus" || member.status === "break" ? member.status : "idle") as FriendStatus, minutes: Number(member.minutes) || 0, demo: true })),
      },
      ...DEFAULT_ROOMS.slice(1),
    ];
  }
  const activeRoomId = typeof value.activeRoomId === "string" && rooms.some((room) => room.id === value.activeRoomId) ? value.activeRoomId : rooms[0].id;

  return { settings: normalizeSettings(value.settings), sessions, rooms, activeRoomId };
}

/* ----------------------------- Sound engine -------------------------- */

/** Soft three-note chime played when a focus block or break ends. Uses a short-lived AudioContext. */
function playChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    void ctx.resume();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((frequency, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = frequency;
      const start = now + index * 0.18;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.7);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.75);
    });
    window.setTimeout(() => { void ctx.close().catch(() => {}); }, 1600);
  } catch {
    // Sound is a nice-to-have; never block the timer on audio failures.
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return Ctor ? new Ctor() : null;
}

function makeNoiseBuffer(ctx: AudioContext, kind: AmbientKind): AudioBuffer {
  const length = ctx.sampleRate * 3;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  if (kind === "brown" || kind === "cafe") {
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
  } else {
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function Avatar({ name, color = "#1f4bff", size = "md" }: { name: string; color?: string; size?: "sm" | "md" }) {
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center rounded-full font-bold text-white", size === "sm" ? "h-7 w-7 text-[10px]" : "h-9 w-9 text-xs")}
      style={{ backgroundColor: color }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

function formatSec(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function localDayKey(value: string | Date): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* ================================ PAGE =============================== */

export default function FocusPage() {
  useDocumentTitle("Focus");
  const { toast, refreshGamification, profile } = useApp();
  const { data, loading, error, reload } = useApi<{ data: unknown; updatedAt: string | null }>("/api/state/focus");
  const [state, setState] = useState<FocusData>(() => normalizeData(null));
  const [saveStatus, setSaveStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState("");
  const loadedRef = useRef(false);
  const stateRef = useRef(state);
  const saveTimer = useRef<number | undefined>(undefined);
  const dirtyRef = useRef(false);
  stateRef.current = state;
  dirtyRef.current = saveStatus === "dirty" || saveStatus === "saving" || saveStatus === "error";

  useEffect(() => {
    if (loading || loadedRef.current) return;
    loadedRef.current = true;
    setState(normalizeData(data?.data));
    setSaveStatus("saved");
  }, [data, loading]);

  const saveNow = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    setSaveStatus("saving");
    setSaveError("");
    try {
      await api("/api/state/focus", { method: "PUT", body: { data: stateRef.current } });
      setSaveStatus("saved");
    } catch (err) {
      const message = errorMessage(err);
      setSaveError(message || "Could not save.");
      setSaveStatus("error");
    }
  }, []);

  const update = useCallback((updater: (current: FocusData) => FocusData, immediate = false) => {
    setState((current) => {
      const next = updater(current);
      stateRef.current = next;
      return next;
    });
    setSaveStatus("dirty");
    window.clearTimeout(saveTimer.current);
    if (immediate) {
      window.setTimeout(() => { void saveNow(); }, 0);
    } else {
      saveTimer.current = window.setTimeout(() => { void saveNow(); }, 800);
    }
  }, [saveNow]);

  useEffect(() => {
    const onUnload = () => { if (dirtyRef.current) void saveNow(); };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.clearTimeout(saveTimer.current);
      if (dirtyRef.current) {
        void api("/api/state/focus", { method: "PUT", body: { data: stateRef.current }, queue: true }).catch(() => {});
      }
    };
  }, [saveNow]);

  const settings = state.settings;

  /* ------------------------------ Timer state ----------------------- */
  const [phase, setPhase] = useState<Phase>("focus");
  const [remaining, setRemaining] = useState(settings.pomodoro * 60);
  const [running, setRunning] = useState(false);
  const [round, setRound] = useState(0);
  const [breakIsLong, setBreakIsLong] = useState(false);
  const [preset, setPreset] = useState<"classic" | "deep" | "custom">(settings.pomodoro === 50 ? "deep" : settings.pomodoro === 25 ? "classic" : "custom");
  const [customFocus, setCustomFocus] = useState(String(settings.customFocus ?? 40));
  const [customBreak, setCustomBreak] = useState(String(settings.customBreak ?? 10));
  const [label, setLabel] = useState(() => (profile.classes ?? [])[0]?.name ?? "");
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [endingEarly, setEndingEarly] = useState(false);
  const [countType, setCountType] = useState<CountType>("pages");
  const [countTarget, setCountTarget] = useState("10");
  const [count, setCount] = useState(0);
  const [nudgeAck, setNudgeAck] = useState<{ water: number; stretch: number }>({ water: 0, stretch: 0 });
  const [nudgeSnoozeUntil, setNudgeSnoozeUntil] = useState<{ water: number; stretch: number }>({ water: 0, stretch: 0 });

  const endAtRef = useRef<number | null>(null);
  const firingRef = useRef(false);
  const completeRef = useRef<() => void>(() => {});
  const totalForPhase = phase === "focus" ? settings.pomodoro * 60 : (breakIsLong ? settings.longBreak : settings.shortBreak) * 60;
  const progress = totalForPhase > 0 ? Math.min(1, Math.max(0, 1 - remaining / totalForPhase)) : 0;
  const parsedCountTarget = Math.max(1, Math.min(100_000, Math.round(Number(countTarget) || 0)));
  const resetNudgeState = () => {
    setNudgeAck({ water: 0, stretch: 0 });
    setNudgeSnoozeUntil({ water: 0, stretch: 0 });
  };

  // Gentle water/stretch nudges fire on the configured interval while a focus block runs.
  const elapsedSec = Math.max(0, totalForPhase - remaining);
  const nowMs = Date.now();
  const waterIntervalIdx = Math.floor(elapsedSec / (settings.waterEveryMin * 60));
  const stretchIntervalIdx = Math.floor(elapsedSec / (settings.stretchEveryMin * 60));
  const waterDue = running && phase === "focus" && settings.waterNudges && elapsedSec >= settings.waterEveryMin * 60 && waterIntervalIdx > nudgeAck.water && nowMs >= nudgeSnoozeUntil.water;
  const stretchDue = running && phase === "focus" && settings.stretchNudges && elapsedSec >= settings.stretchEveryMin * 60 && stretchIntervalIdx > nudgeAck.stretch && nowMs >= nudgeSnoozeUntil.stretch;
  const dueNudges: ("water" | "stretch")[] = [];
  if (waterDue) dueNudges.push("water");
  if (stretchDue) dueNudges.push("stretch");
  const activeNudge = dueNudges.length > 0 ? dueNudges[Math.floor(elapsedSec / 60) % dueNudges.length] : null;
  const activeNudgeInterval = activeNudge === "water" ? waterIntervalIdx : stretchIntervalIdx;
  const acknowledgeNudge = () => {
    if (!activeNudge) return;
    setNudgeAck((current) => ({ ...current, [activeNudge]: Math.max(current[activeNudge], activeNudgeInterval) }));
  };
  const snoozeNudge = () => {
    if (!activeNudge) return;
    setNudgeSnoozeUntil((current) => ({ ...current, [activeNudge]: Date.now() + 10 * 60_000 }));
    toast("Nudge snoozed for 10 minutes.", "info");
  };

  /* ------------------------------ Ambient state --------------------- */
  const [ambientKind, setAmbientKind] = useState<AmbientKind>("off");
  const [volume, setVolume] = useState(55);
  const [ambientError, setAmbientError] = useState("");
  const ctxRef = useRef<AudioContext | null>(null);
  const nodesRef = useRef<{ source: AudioBufferSourceNode; gain: GainNode; extras: AudioScheduledSourceNode[]; base: number } | null>(null);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;

  const stopAmbient = useCallback((updateState = true) => {
    const nodes = nodesRef.current;
    if (nodes) {
      try { nodes.source.stop(); } catch { /* already stopped */ }
      nodes.extras.forEach((extra) => { try { extra.stop(); } catch { /* ignore */ } });
      try { nodes.source.disconnect(); nodes.gain.disconnect(); } catch { /* ignore */ }
      nodesRef.current = null;
    }
    if (updateState) setAmbientKind("off");
  }, []);

  const playAmbient = useCallback(async (kind: AmbientKind) => {
    setAmbientError("");
    stopAmbient(false);
    if (kind === "off") { setAmbientKind("off"); return; }
    try {
      const ctx = ctxRef.current ?? getAudioContext();
      if (!ctx) { setAmbientError("This browser cannot play generated ambient sound. Try Chrome, Edge, Firefox, or Safari."); return; }
      ctxRef.current = ctx;
      if (ctx.state === "suspended") await ctx.resume();
      const source = ctx.createBufferSource();
      source.buffer = makeNoiseBuffer(ctx, kind);
      source.loop = true;
      const gain = ctx.createGain();
      let base = 0.16;
      const extras: AudioScheduledSourceNode[] = [];
      let output: AudioNode = source;
      if (kind === "rain") {
        const filter = ctx.createBiquadFilter();
        filter.type = "bandpass"; filter.frequency.value = 2400; filter.Q.value = 0.45;
        output.connect(filter); output = filter; base = 0.32;
      } else if (kind === "brown") {
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass"; filter.frequency.value = 620;
        output.connect(filter); output = filter; base = 0.34;
      } else if (kind === "cafe") {
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass"; filter.frequency.value = 780;
        output.connect(filter); output = filter; base = 0.3;
      } else if (kind === "white") {
        const filter = ctx.createBiquadFilter();
        filter.type = "highpass"; filter.frequency.value = 300;
        output.connect(filter); output = filter; base = 0.07;
      }
      output.connect(gain);
      gain.gain.value = base * (volumeRef.current / 100);
      // Slow swell makes noise feel less static, like rain or a room hum.
      if (kind === "rain" || kind === "cafe") {
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = kind === "rain" ? 0.18 : 0.09;
        lfoGain.gain.value = base * 0.22 * (volumeRef.current / 100);
        lfo.connect(lfoGain); lfoGain.connect(gain.gain);
        lfo.start();
        extras.push(lfo);
      }
      gain.connect(ctx.destination);
      source.start();
      nodesRef.current = { source, gain, extras, base };
      setAmbientKind(kind);
      update((current) => ({ ...current, settings: { ...current.settings, sound: kind } }));
    } catch (err) {
      setAmbientError(errorMessage(err) || "Could not start the ambient sound.");
    }
  }, [stopAmbient, update]);

  useEffect(() => {
    const nodes = nodesRef.current;
    const ctx = ctxRef.current;
    if (nodes && ctx) {
      const target = nodes.base * (volume / 100);
      try { nodes.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.08); } catch { /* ignore */ }
    }
  }, [volume]);

  useEffect(() => () => {
    stopAmbient(false);
    if (ctxRef.current) { void ctxRef.current.close().catch(() => {}); ctxRef.current = null; }
  }, [stopAmbient]);

  /* ------------------------------ Timer logic ----------------------- */
  const addSession = useCallback((session: FocusSession, immediate = true) => {
    update((current) => ({ ...current, sessions: [session, ...current.sessions] }), immediate);
  }, [update]);

  const rewardSession = useCallback(async (sessionId: string) => {
    try {
      await api("/api/ai/practice/reward", { method: "POST", body: { kind: "focusSession", refId: sessionId }, queue: false, cache: false });
      await refreshGamification();
      toast("Focus block complete. +15 XP added.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(`Session saved. XP was not added: ${message}`, "info");
    }
  }, [refreshGamification, toast]);

  completeRef.current = () => {
    if (firingRef.current) return;
    firingRef.current = true;
    window.setTimeout(() => { firingRef.current = false; }, 600);
    if (settings.notify) playChime();
    if (phase === "focus") {
      const durationMin = settings.pomodoro;
      const session: FocusSession = {
        id: uid("foc"), label: label.trim() || "Study session", durationMin, mode: preset, completedAt: new Date().toISOString(), completed: true,
        ...(count > 0 ? { count, countType, countTarget: parsedCountTarget } : {}),
      };
      addSession(session);
      setCount(0);
      resetNudgeState();
      void rewardSession(session.id);
      const newRound = round + 1;
      setRound(newRound);
      const long = newRound % settings.longBreakEvery === 0;
      setBreakIsLong(long);
      setPhase("break");
      setRemaining((long ? settings.longBreak : settings.shortBreak) * 60);
      setRunning(false);
      endAtRef.current = null;
      if (long) toast(`That was ${settings.longBreakEvery} focus blocks. Take a ${settings.longBreak}-minute long break.`, "success");
    } else {
      setPhase("focus");
      setBreakIsLong(false);
      setRemaining(settings.pomodoro * 60);
      setRunning(false);
      endAtRef.current = null;
      toast("Break finished. Start the next block when you’re ready — no rush.", "info");
    }
  };

  useEffect(() => {
    if (!running) return;
    if (endAtRef.current === null) endAtRef.current = Date.now() + remaining * 1000;
    const tick = () => {
      const left = Math.max(0, Math.ceil(((endAtRef.current ?? Date.now()) - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) {
        endAtRef.current = null;
        setRunning(false);
        completeRef.current();
      }
    };
    tick();
    const id = window.setInterval(tick, 300);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  // Keep the document title useful while a timer runs.
  useEffect(() => {
    if (!running) return;
    const previous = document.title;
    document.title = `${formatSec(remaining)} · ${phase === "focus" ? "Focus" : "Break"} — Blue Book`;
    return () => { document.title = previous; };
  }, [running, remaining, phase]);

  const startTimer = () => {
    if (remaining <= 0) setRemaining(totalForPhase);
    endAtRef.current = Date.now() + Math.max(remaining, 1) * 1000;
    setRunning(true);
  };
  const pauseTimer = () => {
    setRunning(false);
    endAtRef.current = null;
  };
  const resetTimer = () => {
    setRunning(false);
    endAtRef.current = null;
    setPhase("focus");
    setBreakIsLong(false);
    setRemaining(settings.pomodoro * 60);
    setCount(0);
    resetNudgeState();
  };
  const skipPhase = () => {
    setRunning(false);
    endAtRef.current = null;
    setCount(0);
    resetNudgeState();
    if (phase === "focus") {
      setPhase("break");
      setBreakIsLong(false);
      setRemaining(settings.shortBreak * 60);
      toast("Skipped this focus block. No XP lost and no guilt — start again whenever you like.", "info");
    } else {
      setPhase("focus");
      setBreakIsLong(false);
      setRemaining(settings.pomodoro * 60);
      toast("Break skipped. Fresh focus block ready.", "info");
    }
  };
  const endEarly = () => {
    const elapsedSec = Math.max(0, totalForPhase - remaining);
    const durationMin = Math.max(1, Math.round(elapsedSec / 60));
    const session: FocusSession = {
      id: uid("foc"), label: label.trim() || "Study session", durationMin, mode: preset, completedAt: new Date().toISOString(), completed: false,
      ...(count > 0 ? { count, countType, countTarget: parsedCountTarget } : {}),
    };
    addSession(session);
    setCount(0);
    resetNudgeState();
    setRunning(false);
    endAtRef.current = null;
    setPhase("focus");
    setBreakIsLong(false);
    setRemaining(settings.pomodoro * 60);
    setEndingEarly(false);
    toast(`Session ended early after ${durationMin} min. It’s logged without XP — some work still counts.`, "info");
  };

  const applyPreset = (kind: "classic" | "deep" | "custom") => {
    setPreset(kind);
    let focusMin = settings.pomodoro;
    let breakMin = settings.shortBreak;
    if (kind === "classic") { focusMin = 25; breakMin = 5; }
    else if (kind === "deep") { focusMin = 50; breakMin = 10; }
    else {
      const f = Math.min(120, Math.max(5, Number(customFocus) || 40));
      const b = Math.min(30, Math.max(1, Number(customBreak) || 10));
      focusMin = f; breakMin = b;
    }
    update((current) => ({ ...current, settings: { ...current.settings, pomodoro: focusMin, shortBreak: breakMin, ...(kind === "custom" ? { customFocus: focusMin, customBreak: breakMin } : {}) } }), true);
    setRunning(false);
    endAtRef.current = null;
    setPhase("focus");
    setBreakIsLong(false);
    setRound(0);
    setRemaining(focusMin * 60);
    setCount(0);
    resetNudgeState();
  };

  /* ------------------------------ Room logic ------------------------ */
  const activeRoom = state.rooms.find((room) => room.id === state.activeRoomId) ?? state.rooms[0];
  const [joinCode, setJoinCode] = useState("");
  const [newRoomName, setNewRoomName] = useState("");
  const [roomError, setRoomError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<FocusSession | null>(null);

  const selfStatus: FriendStatus = running || remaining < totalForPhase ? (phase === "focus" ? "focus" : "break") : "idle";
  const selfMinutes = Math.max(1, Math.ceil(remaining / 60));

  const joinRoomByCode = () => {
    const code = joinCode.trim().toUpperCase();
    if (!code) { setRoomError("Enter a room code first."); return; }
    const found = state.rooms.find((room) => room.code.toUpperCase() === code);
    if (!found) { setRoomError(`No room with code “${code}”. Check the code, or create a new room below.`); return; }
    setRoomError("");
    update((current) => ({ ...current, activeRoomId: found.id }), true);
    setJoinCode("");
    toast(`Joined ${found.name}.`, "success");
  };

  const createRoom = () => {
    const name = newRoomName.trim();
    if (name.length < 2) { setRoomError("Give the room a name with at least 2 characters."); return; }
    const code = `${name.replace(/[^a-z0-9]/gi, "").slice(0, 3).toUpperCase() || "STU"}-${Math.floor(100 + Math.random() * 900)}`;
    const room: Room = { id: uid("room"), code, name, demo: true, members: [] };
    update((current) => ({ ...current, rooms: [...current.rooms, room], activeRoomId: room.id }), true);
    setNewRoomName("");
    setRoomError("");
    toast(`Room created with code ${code}.`, "success");
  };

  const addFriendToRoom = (friendName: string) => {
    const clean = friendName.trim();
    if (clean.length < 2) return;
    if (!activeRoom) return;
    const palette = ["#1f4bff", "#e0613d", "#1f8a68", "#7651d8", "#b06c06", "#c2417b"];
    update((current) => ({
      ...current,
      rooms: current.rooms.map((room) => room.id === activeRoom.id
        ? { ...room, members: [...room.members, { id: uid("mem"), name: clean, status: "focus" as FriendStatus, minutes: 25, demo: true }] }
        : room),
    }), true);
  };

  const removeFriendFromRoom = (memberId: string) => {
    if (!activeRoom) return;
    update((current) => ({ ...current, rooms: current.rooms.map((room) => room.id === activeRoom.id ? { ...room, members: room.members.filter((member) => member.id !== memberId) } : room) }), true);
  };

  /* ------------------------------ Derived stats --------------------- */
  const stats = useMemo(() => {
    const now = new Date();
    const todayKey = localDayKey(now);
    const completed = state.sessions.filter((session) => session.completed);
    const todayMinutes = completed.filter((session) => localDayKey(session.completedAt) === todayKey).reduce((sum, session) => sum + session.durationMin, 0);
    const weekDays = Array.from({ length: 7 }).map((_, index) => {
      const d = new Date(now);
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - (6 - index));
      return { key: localDayKey(d), label: d.toLocaleDateString("en-US", { weekday: "narrow" }), full: d.toLocaleDateString("en-US", { weekday: "short" }) };
    });
    const weekKeys = new Set(weekDays.map((day) => day.key));
    const weekMinutes = completed.filter((session) => weekKeys.has(localDayKey(session.completedAt))).reduce((sum, session) => sum + session.durationMin, 0);
    const chart = weekDays.map((day) => ({
      label: day.label,
      value: completed.filter((session) => localDayKey(session.completedAt) === day.key).reduce((sum, session) => sum + session.durationMin, 0),
    }));
    const byClassMap = new Map<string, number>();
    completed.forEach((session) => byClassMap.set(session.label, (byClassMap.get(session.label) ?? 0) + session.durationMin));
    const byClass = [...byClassMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const countMap = new Map<CountType, number>();
    completed.forEach((session) => {
      if (!weekKeys.has(localDayKey(session.completedAt)) || !session.count || session.count <= 0) return;
      const type: CountType = session.countType ?? "pages";
      countMap.set(type, (countMap.get(type) ?? 0) + session.count);
    });
    const countsThisWeek = [...countMap.entries()].map(([type, total]) => ({ type, total }));
    return { todayMinutes, weekMinutes, chart, byClass, maxClass: Math.max(1, ...byClass.map(([, minutes]) => minutes)), countsThisWeek };
  }, [state.sessions]);

  const classOptions = useMemo(() => Array.from(new Set([...(profile.classes ?? []).map((cls) => cls.name), ...state.sessions.map((session) => session.label)])).filter(Boolean), [profile.classes, state.sessions]);
  const focusSec = settings.pomodoro * 60;

  if (loading && !loadedRef.current) {
    return (
      <div>
        <div className="skeleton h-4 w-24" /><div className="skeleton mt-3 h-12 w-64" /><div className="skeleton mt-3 h-4 w-96 max-w-full" />
        <LoadingState rows={3} label="Loading your focus space" className="mt-6" />
      </div>
    );
  }
  if (error && !loadedRef.current) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Focus room" description="A timer, a checklist, and gentle company." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Focus room."
        description="Set a block, pick one task, and protect the time. Ambient noise runs right in your browser, sessions are logged by class, and rest is part of the plan."
        actions={
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold" role="status" aria-live="polite">
            {saveStatus === "saving" ? <><Loader2 className="h-3 w-3 animate-spin text-muted" /> <span className="text-muted">Saving…</span></>
              : saveStatus === "error" ? <><AlertCircle className="h-3 w-3 text-danger" /> <span className="text-danger">{saveError}</span></>
                : saveStatus === "dirty" ? <><span className="h-1.5 w-1.5 rounded-full bg-warning" /> <span className="text-muted">Unsaved changes</span></>
                  : <><Check className="h-3 w-3 text-success" /> <span className="text-muted">Sessions saved</span></>}
          </span>
        }
      />

      <div className="grid gap-5 lg:grid-cols-12">
        {/* ------------------------------ Timer ------------------------- */}
        <section className="card-ink p-5 sm:p-7 lg:col-span-7" aria-labelledby="timer-heading">
          <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full border-[28px] border-[#ffe45c]/85" aria-hidden="true" />
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">
              <Timer className="h-3.5 w-3.5" aria-hidden="true" /> {phase === "focus" ? "Focus block" : breakIsLong ? "Long break" : "Short break"}
            </p>
            <span className="rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11px] font-semibold text-white/80">
              {phase === "focus" ? `Round ${round + 1}` : `Break after ${round} block${round === 1 ? "" : "s"}`}
            </span>
          </div>

          <div className="relative z-10 mt-4 flex flex-col items-center text-center">
            <h2 id="timer-heading" className="sr-only">Focus timer</h2>
            <div className="relative flex h-52 w-52 items-center justify-center sm:h-60 sm:w-60" role="timer" aria-live="off" aria-label={`${phase === "focus" ? "Focus" : "Break"} timer, ${formatSec(remaining)} remaining`}>
              <svg viewBox="0 0 200 200" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
                <circle cx="100" cy="100" r="88" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="10" />
                <circle cx="100" cy="100" r="88" fill="none" stroke={phase === "focus" ? "#ffe45c" : "#b9e6d3"} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${2 * Math.PI * 88}`} strokeDashoffset={`${2 * Math.PI * 88 * (1 - progress)}`} style={{ transition: running ? "stroke-dashoffset 0.3s linear" : "none" }} />
              </svg>
              <div>
                <p className="font-display text-[4.4rem] leading-none tracking-[-0.02em] text-white sm:text-[5rem]" data-testid="focus-timer">{formatSec(remaining)}</p>
                <p className="mt-2 text-xs font-semibold uppercase tracking-[0.18em] text-white/55">{running ? (phase === "focus" ? "Stay with one task" : "Step away from the screen") : remaining < totalForPhase ? "Paused" : "Ready when you are"}</p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {!running ? (
                <Button variant="lemon" size="lg" onClick={startTimer} icon={<Play className="h-4 w-4" />} disabled={remaining <= 0}>{remaining < totalForPhase ? "Resume" : phase === "focus" ? "Start focus" : "Start break"}</Button>
              ) : (
                <Button variant="lemon" size="lg" onClick={pauseTimer} icon={<Pause className="h-4 w-4" />}>Pause</Button>
              )}
              <button type="button" onClick={resetTimer} className="inline-flex items-center gap-2 rounded-2xl border border-white/20 px-4 py-3 text-sm font-semibold text-white transition hover:bg-white/10"><RotateCcw className="h-4 w-4" aria-hidden="true" /> Reset</button>
              <button type="button" onClick={skipPhase} className="inline-flex items-center gap-2 rounded-2xl px-3 py-3 text-sm font-semibold text-white/65 transition hover:bg-white/10 hover:text-white"><SkipForward className="h-4 w-4" aria-hidden="true" /> Skip</button>
            </div>
            {phase === "focus" && (running || remaining < totalForPhase) && (
              <button type="button" onClick={() => setEndingEarly(true)} className="mt-3 text-xs font-medium text-white/55 underline decoration-white/25 underline-offset-4 transition hover:text-white">End this session early</button>
            )}
          </div>

          {activeNudge && (
            <div className="relative z-10 mt-4 flex flex-col gap-3 rounded-2xl border border-[#ffe45c]/35 bg-[#ffe45c]/10 px-4 py-3 text-left sm:flex-row sm:items-center sm:justify-between" role="status" aria-live="polite">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#ffe45c] text-[#12151f]">
                  {activeNudge === "water" ? <Droplets className="h-4 w-4" aria-hidden="true" /> : <StretchHorizontal className="h-4 w-4" aria-hidden="true" />}
                </span>
                <div>
                  <p className="text-sm font-bold text-white">{activeNudge === "water" ? "Water break" : "Stretch break"}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-white/70">
                    {activeNudge === "water" ? "Take a few sips. Even mild thirst can make it harder to stay focused." : "Roll your shoulders, stand up, and look across the room for 20 seconds."}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" onClick={acknowledgeNudge} className="rounded-xl bg-[#ffe45c] px-3 py-2 text-xs font-bold text-[#12151f] transition hover:brightness-95">Got it</button>
                <button type="button" onClick={snoozeNudge} className="rounded-xl border border-white/20 px-3 py-2 text-xs font-semibold text-white/80 transition hover:bg-white/10">Snooze 10 min</button>
              </div>
            </div>
          )}

          <div className="relative z-10 mt-6 border-t border-white/10 pt-4">
            <label htmlFor="focus-label" className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.16em] text-white/55">What are you working on?</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input id="focus-label" value={label} onChange={(event) => setLabel(event.target.value)} list="focus-class-options" placeholder="e.g. Cell Biology — chapter 12 notes" maxLength={80} className="h-11 flex-1 rounded-xl border border-white/15 bg-white/10 px-3.5 text-sm text-white placeholder:text-white/40 focus:border-[#ffe45c] focus:outline-none focus:ring-2 focus:ring-[#ffe45c]/30" />
              <datalist id="focus-class-options">{classOptions.map((item) => <option key={item} value={item} />)}</datalist>
              <div className="flex gap-1 rounded-xl bg-white/10 p-1" role="group" aria-label="Timer preset">
                {([{ id: "classic", label: "25/5" }, { id: "deep", label: "50/10" }, { id: "custom", label: "Custom" }] as const).map((item) => (
                  <button key={item.id} type="button" onClick={() => applyPreset(item.id)} aria-pressed={preset === item.id} disabled={running} className={cn("rounded-lg px-3 py-2 text-xs font-bold transition disabled:opacity-50", preset === item.id ? "bg-[#ffe45c] text-[#12151f]" : "text-white/70 hover:bg-white/10 hover:text-white")}>
                    {item.id === "custom" ? `Custom${settings.pomodoro !== 25 && settings.pomodoro !== 50 ? ` (${settings.pomodoro}/${settings.shortBreak})` : ""}` : item.label}
                  </button>
                ))}
              </div>
            </div>
            {preset === "custom" && !running && (
              <div className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border border-white/10 bg-white/[0.06] p-3">
                <div>
                  <label htmlFor="custom-focus" className="mb-1 block text-[11px] font-semibold text-white/60">Focus minutes (5–120)</label>
                  <input id="custom-focus" type="number" min={5} max={120} value={customFocus} onChange={(event) => setCustomFocus(event.target.value)} className="h-9 w-24 rounded-lg border border-white/15 bg-white/10 px-2.5 text-sm text-white focus:border-[#ffe45c] focus:outline-none" />
                </div>
                <div>
                  <label htmlFor="custom-break" className="mb-1 block text-[11px] font-semibold text-white/60">Break minutes (1–30)</label>
                  <input id="custom-break" type="number" min={1} max={30} value={customBreak} onChange={(event) => setCustomBreak(event.target.value)} className="h-9 w-24 rounded-lg border border-white/15 bg-white/10 px-2.5 text-sm text-white focus:border-[#ffe45c] focus:outline-none" />
                </div>
                <button type="button" onClick={() => applyPreset("custom")} className="h-9 rounded-lg bg-[#ffe45c] px-3.5 text-xs font-bold text-[#12151f] transition hover:brightness-95">Apply custom times</button>
              </div>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-white/50">A long break ({settings.longBreak} min) arrives after every {settings.longBreakEvery} focus blocks. Changing the preset resets the current round.</p>
          </div>

          <div className="relative z-10 mt-4 rounded-2xl border border-white/10 bg-white/[0.06] p-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/55">Count goal (optional)</p>
                <p className="mt-0.5 max-w-md text-xs leading-relaxed text-white/55">Count pages, problems, or cards instead of only minutes. The count is saved with this session.</p>
              </div>
              <div className="flex items-center gap-1 rounded-xl bg-white/10 p-1" role="group" aria-label="What to count">
                {COUNT_TYPES.map((item) => (
                  <button key={item.value} type="button" onClick={() => setCountType(item.value)} aria-pressed={countType === item.value} className={cn("rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition", countType === item.value ? "bg-[#ffe45c] text-[#12151f]" : "text-white/70 hover:bg-white/10 hover:text-white")}>
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="flex items-baseline gap-1.5">
                <span className="font-display text-4xl leading-none text-white" data-testid="focus-count">{count}</span>
                <span className="text-sm font-semibold text-white/50">/</span>
                <label htmlFor="focus-count-target" className="sr-only">Target count</label>
                <input id="focus-count-target" type="number" min={1} max={100000} step={1} inputMode="numeric" value={countTarget} onChange={(event) => setCountTarget(event.target.value)} className="h-8 w-20 rounded-lg border border-white/15 bg-white/10 px-2 text-sm text-white focus:border-[#ffe45c] focus:outline-none" />
                <span className="text-xs font-semibold text-white/60">{countTypeLabel(countType)}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setCount((value) => value + 1)} className="rounded-xl bg-[#ffe45c] px-3.5 py-2 text-xs font-bold text-[#12151f] transition hover:brightness-95">+1 {COUNT_TYPES.find((item) => item.value === countType)?.one ?? "item"}</button>
                <button type="button" onClick={() => setCount((value) => Math.max(0, value - 1))} disabled={count === 0} className="rounded-xl border border-white/20 px-3 py-2 text-xs font-semibold text-white/80 transition hover:bg-white/10 disabled:opacity-40">Undo</button>
              </div>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={parsedCountTarget} aria-valuenow={Math.min(count, parsedCountTarget)} aria-label={`Count goal: ${count} of ${parsedCountTarget} ${countTypeLabel(countType)}`}>
              <div className="h-full rounded-full bg-[#ffe45c] transition-[width] duration-300" style={{ width: `${Math.min(100, Math.round((count / parsedCountTarget) * 100))}%` }} />
            </div>
            {count >= parsedCountTarget && count > 0 && <p className="mt-2 text-[11px] font-semibold text-[#ffe45c]">Goal reached. Finish the block, or keep counting if you have more in you.</p>}
          </div>
        </section>

        {/* ---------------------- Right column: stats + focus mode ---- */}
        <div className="space-y-5 lg:col-span-5">
          <div className="grid grid-cols-3 gap-3">
            <Card className="p-4"><p className="section-label !text-[10px]">Today</p><p className="mt-1 font-display text-4xl leading-none text-ink">{stats.todayMinutes}<span className="ml-1 font-sans text-xs font-semibold text-muted">min</span></p></Card>
            <Card className="p-4"><p className="section-label !text-[10px]">This week</p><p className="mt-1 font-display text-4xl leading-none text-ink">{stats.weekMinutes}<span className="ml-1 font-sans text-xs font-semibold text-muted">min</span></p></Card>
            <Card className="p-4"><p className="section-label !text-[10px]">Blocks done</p><p className="mt-1 font-display text-4xl leading-none text-ink">{state.sessions.filter((session) => session.completed).length}</p></Card>
          </div>

          {/* Checklist & honest DND notice */}
          <Card className="p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">Focus mode checklist</p>
                <h2 className="mt-1 text-[15px] font-bold text-ink">Set up before you start</h2>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><ListChecks className="h-4 w-4" aria-hidden="true" /></span>
            </div>
            <ul className="mt-3 space-y-1.5">
              {settings.checklist.map((item, index) => {
                const key = `${index}-${item}`;
                return (
                  <li key={key}>
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl px-2 py-1.5 text-sm transition hover:bg-paper/70">
                      <input type="checkbox" checked={Boolean(checked[key])} onChange={(event) => setChecked((current) => ({ ...current, [key]: event.target.checked }))} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
                      <span className={cn("leading-snug text-ink", checked[key] && "text-muted line-through")}>{item}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex items-center gap-2">
              <label htmlFor="new-checklist-item" className="sr-only">Add a checklist item</label>
              <input id="new-checklist-item" placeholder="Add your own reminder…" maxLength={80} className="input h-9 text-xs" onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                const value = event.currentTarget.value.trim();
                if (!value) return;
                update((current) => ({ ...current, settings: { ...current.settings, checklist: [...current.settings.checklist, value].slice(0, 12) } }));
                event.currentTarget.value = "";
              }} />
              <span className="hidden shrink-0 text-[10px] text-muted sm:inline">Press Enter</span>
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/[0.08] px-3 py-2.5 text-xs leading-relaxed text-ink">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
              <span><strong className="font-semibold">Be honest with yourself:</strong> a web browser cannot block other apps, calls, or websites. For real do-not-disturb, turn on your phone’s Focus mode or your computer’s DND, and put the phone in another room.</span>
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">Gentle nudges</p>
                <h2 className="mt-1 text-[15px] font-bold text-ink">Small body breaks</h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">A quiet reminder appears while a focus block runs. It never makes a sound.</p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Droplets className="h-4 w-4" aria-hidden="true" /></span>
            </div>
            <div className="mt-4 space-y-4">
              <div>
                <Switch checked={settings.waterNudges} onChange={(next) => update((current) => ({ ...current, settings: { ...current.settings, waterNudges: next } }))} label="Water nudges" description="A calm reminder to take a sip during long focus." />
                <div className="mt-2 flex items-center gap-2">
                  <label htmlFor="water-every" className="text-[11px] font-semibold text-muted">Remind every</label>
                  <Select id="water-every" value={String(settings.waterEveryMin)} disabled={!settings.waterNudges} onChange={(event) => { const next = Number(event.target.value); update((current) => ({ ...current, settings: { ...current.settings, waterEveryMin: next } })); }} className="!w-24 !py-1.5 !text-xs" aria-label="Water nudge interval in minutes">
                    {!NUDGE_INTERVALS.includes(settings.waterEveryMin) && <option value={settings.waterEveryMin}>{settings.waterEveryMin} min</option>}
                    {NUDGE_INTERVALS.map((min) => <option key={min} value={min}>{min} min</option>)}
                  </Select>
                </div>
              </div>
              <div className="border-t border-line/70 pt-4">
                <Switch checked={settings.stretchNudges} onChange={(next) => update((current) => ({ ...current, settings: { ...current.settings, stretchNudges: next } }))} label="Stretch nudges" description="A reminder to stand up, roll your shoulders, and rest your eyes." />
                <div className="mt-2 flex items-center gap-2">
                  <label htmlFor="stretch-every" className="text-[11px] font-semibold text-muted">Remind every</label>
                  <Select id="stretch-every" value={String(settings.stretchEveryMin)} disabled={!settings.stretchNudges} onChange={(event) => { const next = Number(event.target.value); update((current) => ({ ...current, settings: { ...current.settings, stretchEveryMin: next } })); }} className="!w-24 !py-1.5 !text-xs" aria-label="Stretch nudge interval in minutes">
                    {!NUDGE_INTERVALS.includes(settings.stretchEveryMin) && <option value={settings.stretchEveryMin}>{settings.stretchEveryMin} min</option>}
                    {NUDGE_INTERVALS.map((min) => <option key={min} value={min}>{min} min</option>)}
                  </Select>
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* ---------------------- Ambient sound + charts ---------------- */}
      <div className="mt-5 grid gap-5 lg:grid-cols-12">
        <Card className="p-5 sm:p-6 lg:col-span-6">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="section-label">Ambient sound</p>
              <h2 className="mt-1 text-[15px] font-bold text-ink">Gentle noise, made in your browser</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">No downloads or accounts. Each sound is generated live with the Web Audio API, so it works offline.</p>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Headphones className="h-4 w-4" aria-hidden="true" /></span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Ambient sounds">
            {([
              { id: "rain", label: "Soft rain", icon: CloudRain },
              { id: "brown", label: "Brown noise", icon: Waves },
              { id: "white", label: "White noise", icon: Radio },
              { id: "cafe", label: "Cafe hum", icon: Coffee },
            ] as const).map((item) => {
              const active = ambientKind === item.id;
              return (
                <button key={item.id} type="button" onClick={() => void playAmbient(active ? "off" : item.id)} aria-pressed={active} className={cn("flex items-center gap-2 rounded-xl border-2 px-3 py-3 text-left text-sm font-semibold transition", active ? "border-primary bg-primary/[0.08] text-primary" : "border-line bg-paper/40 text-ink hover:border-primary/35")}>
                  <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" /> {item.label}
                  {active && <span className="ml-auto flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-ink"><Check className="h-2.5 w-2.5" /></span>}
                </button>
              );
            })}
            <button type="button" onClick={() => void playAmbient("off")} disabled={ambientKind === "off"} aria-pressed={ambientKind === "off"} className={cn("flex items-center gap-2 rounded-xl border-2 px-3 py-3 text-sm font-semibold transition disabled:opacity-60", ambientKind === "off" ? "border-ink bg-ink text-paper" : "border-line bg-paper/40 text-ink hover:border-primary/35")}>
              <Square className="h-3.5 w-3.5" aria-hidden="true" /> Silence
            </button>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <Volume2 className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            <label htmlFor="ambient-volume" className="sr-only">Ambient sound volume</label>
            <input id="ambient-volume" type="range" min={0} max={100} value={volume} onChange={(event) => setVolume(Number(event.target.value))} className="h-2 w-full cursor-pointer accent-[rgb(var(--primary))]" aria-valuetext={`${volume} percent`} />
            <span className="w-9 shrink-0 text-right text-xs font-bold tabular-nums text-muted">{volume}%</span>
          </div>
          {ambientKind !== "off" && <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-primary"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" /> Playing {ambientKind === "rain" ? "soft rain" : ambientKind === "brown" ? "brown noise" : ambientKind === "white" ? "white noise" : "cafe hum"} while you work.</p>}
          {ambientError && <InlineNotice tone="danger" className="mt-3">{ambientError}</InlineNotice>}
          <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
            <Switch checked={settings.notify} onChange={(next) => update((current) => ({ ...current, settings: { ...current.settings, notify: next } }))} label="Play a calm chime when a block ends" description="A soft three-note tone, only when this tab is open. No alarm blaring." />
          </div>
        </Card>

        <div className="space-y-5 lg:col-span-6">
          <Card className="p-5 sm:p-6">
            <SectionTitle title="Focus minutes this week" description="Completed focus blocks over the last 7 days. Breaks are not counted." />
            {state.sessions.every((session) => !session.completed || new Date(session.completedAt).getTime() < Date.now() - 6.99 * 86_400_000) && stats.weekMinutes === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-6 text-center">
                <p className="text-sm font-semibold text-ink">No focus blocks this week yet</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">Finish one block above and it will show up here.</p>
              </div>
            ) : (
              <>
                <MiniBars data={stats.chart} tone="primary" height={76} formatValue={(value) => `${value} min`} />
                <p className="mt-3 text-[11px] text-muted">Total this week: <strong className="font-semibold text-ink">{stats.weekMinutes} minutes</strong>. Open “Show exact minutes per day” for exact values.</p>
                <details className="mt-2 text-xs text-muted">
                  <summary className="cursor-pointer font-semibold text-ink">Show exact minutes per day</summary>
                  <ul className="mt-2 space-y-1">
                    {stats.chart.map((day, index) => <li key={index} className="flex justify-between"><span>Day {index + 1}</span><span className="font-semibold tabular-nums">{day.value} min</span></li>)}
                  </ul>
                </details>
              </>
            )}
          </Card>

          <Card className="p-5 sm:p-6">
            <SectionTitle title="Minutes by class" description="Where your focused time went (completed sessions only)." />
            {stats.byClass.length === 0 ? (
              <p className="text-sm leading-relaxed text-muted">Nothing logged yet. Add a class or task name in the timer above before you start; your session history will group by that name.</p>
            ) : (
              <ul className="space-y-3">
                {stats.byClass.map(([name, minutes]) => (
                  <li key={name}>
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-ink">{name}</span>
                      <span className="shrink-0 font-bold tabular-nums text-muted">{minutes} min</span>
                    </div>
                    <ProgressBar value={(minutes / stats.maxClass) * 100} tone={name === stats.byClass[0][0] ? "primary" : "lemon"} label={`${name}: ${minutes} minutes`} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {/* ---------------------- Study rooms + history ----------------- */}
      <div className="mt-5 grid gap-5 lg:grid-cols-12">
        <Card className="p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="section-label">Study rooms</p>
              <h2 className="mt-1 text-[15px] font-bold text-ink">Quiet company helps</h2>
              <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">Pick a room. Friends’ statuses and timers appear here alongside yours. In v1 these sample friends are demo people saved in your account data; live rooms where real friends see your timer across devices are not available yet.</p>
            </div>
            <Users className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          </div>

          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Study rooms">
            {state.rooms.map((room) => {
              const active = room.id === activeRoom?.id;
              return (
                <button key={room.id} type="button" onClick={() => { update((current) => ({ ...current, activeRoomId: room.id }), true); toast(`You’re in ${room.name}.`, "info"); }} aria-pressed={active} className={cn("rounded-full border px-3.5 py-2 text-xs font-bold transition", active ? "border-ink bg-ink text-paper" : "border-line bg-surface text-muted hover:border-primary/40 hover:text-ink")}>
                  {room.name} <span className={cn("ml-1 font-semibold", active ? "text-paper/60" : "text-faint")}>{room.code}</span>
                </button>
              );
            })}
          </div>

          {activeRoom && (
            <>
              <div className="mt-4 rounded-2xl border border-line bg-paper/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-ink">{activeRoom.name}</p>
                    <p className="text-[11px] text-muted">Room code <span className="font-mono font-semibold text-ink">{activeRoom.code}</span> · {activeRoom.members.length + 1} here</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" className="btn-secondary btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(activeRoom.code); toast("Room code copied.", "success"); } catch { toast("Could not copy automatically.", "info"); } }}><Copy className="h-3.5 w-3.5" /> Copy code</button>
                    <span className="chip"><Pill tone={selfStatus === "focus" ? "primary" : selfStatus === "break" ? "success" : "muted"} className="!border-0 !bg-transparent !p-0 !text-[11px]">{selfStatus === "focus" ? "Focusing" : selfStatus === "break" ? "On a break" : "Idle"}</Pill><span className="font-mono font-semibold text-ink">{selfStatus === "idle" ? "" : formatSec(remaining)}</span></span>
                  </div>
                </div>

                <ul className="mt-3 space-y-2">
                  {/* You */}
                  <li className="flex items-center gap-3 rounded-xl border border-primary/20 bg-primary/[0.05] px-3 py-2.5">
                    <Avatar name={profile.displayName || "You"} color="#12151f" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-ink">{profile.displayName || "You"} <span className="ml-1 text-[11px] font-medium text-primary">(you)</span></p>
                      <p className="text-[11px] text-muted">{selfStatus === "focus" ? `Focusing${label ? ` on ${label}` : ""}` : selfStatus === "break" ? "Taking a break" : "Not in a block yet"}</p>
                    </div>
                    <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold", selfStatus === "focus" ? "bg-primary text-primary-ink" : selfStatus === "break" ? "bg-success/15 text-ink" : "bg-ink/[0.07] text-muted")}>
                      {selfStatus === "focus" ? <Clock className="mr-1 inline h-3 w-3" aria-hidden="true" /> : selfStatus === "break" ? <Coffee className="mr-1 inline h-3 w-3" aria-hidden="true" /> : null}
                      {selfStatus === "idle" ? "Idle" : `${formatSec(remaining)} ${selfStatus === "focus" ? "focus" : "break"}`}
                    </span>
                  </li>
                  {activeRoom.members.map((member, index) => (
                    <li key={member.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
                      <Avatar name={member.name} color={["#1f4bff", "#e0613d", "#1f8a68", "#7651d8", "#b06c06", "#c2417b"][index % 6]} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink">{member.name}</p>
                        <p className="text-[11px] text-muted">{member.status === "focus" ? `Focusing · ${member.minutes} min block` : member.status === "break" ? `On a break · ${member.minutes} min` : "Idle — joining soon"}</p>
                      </div>
                      <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold", member.status === "focus" ? "bg-lemon text-[#12151f]" : member.status === "break" ? "bg-mint/50 text-ink" : "bg-ink/[0.07] text-muted")}>
                        {member.status === "focus" ? "Focusing" : member.status === "break" ? "Break" : "Idle"}
                      </span>
                      <button type="button" className="btn-icon h-7 w-7 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${member.name} from this room`} title="Remove from room" onClick={() => removeFriendFromRoom(member.id)}><X className="h-3.5 w-3.5" /></button>
                    </li>
                  ))}
                </ul>

                <div className="mt-3 flex flex-wrap gap-2">
                  <AddFriendForm onAdd={addFriendToRoom} />
                </div>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-line bg-paper/40 p-3.5">
                  <p className="text-xs font-bold text-ink">Join a room by code</p>
                  <div className="mt-2 flex gap-2">
                    <label htmlFor="join-room-code" className="sr-only">Room code</label>
                    <Input id="join-room-code" value={joinCode} onChange={(event) => { setJoinCode(event.target.value.toUpperCase()); setRoomError(""); }} placeholder="e.g. LIB-3F" className="h-9 uppercase" maxLength={12} invalid={Boolean(roomError)} />
                    <Button variant="secondary" size="sm" onClick={joinRoomByCode}>Join</Button>
                  </div>
                </div>
                <div className="rounded-2xl border border-line bg-paper/40 p-3.5">
                  <p className="text-xs font-bold text-ink">Create a new room</p>
                  <div className="mt-2 flex gap-2">
                    <label htmlFor="new-room-name" className="sr-only">New room name</label>
                    <Input id="new-room-name" value={newRoomName} onChange={(event) => { setNewRoomName(event.target.value); setRoomError(""); }} placeholder="e.g. Orgo survivors" className="h-9" maxLength={40} invalid={Boolean(roomError)} />
                    <Button variant="secondary" size="sm" onClick={createRoom} icon={<Plus className="h-3.5 w-3.5" />}>Create</Button>
                  </div>
                </div>
              </div>
              {roomError && <p className="error-text" role="alert">{roomError}</p>}
            </>
          )}
        </Card>

        <Card className="p-5 sm:p-6 lg:col-span-5">
          <SectionTitle title="Recent sessions" description="Completed and ended-early blocks, newest first." action={state.sessions.length > 0 ? <span className="text-[11px] font-semibold text-muted">{state.sessions.length} total</span> : undefined} />
          {stats.countsThisWeek.length > 0 && (
            <p className="mb-3 rounded-xl bg-primary/[0.06] px-3 py-2 text-[11px] font-semibold text-ink">
              Counted this week: {stats.countsThisWeek.map((item) => `${item.total} ${countTypeLabel(item.type)}`).join(" · ")}
            </p>
          )}
          {state.sessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-7 text-center">
              <span className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-line bg-surface text-primary"><Clock className="h-5 w-5" aria-hidden="true" /></span>
              <p className="text-sm font-semibold text-ink">No sessions yet</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">When you finish a focus block, it lands here with the class name and length. Ending early logs the time without XP.</p>
            </div>
          ) : (
            <ul className="divide-y divide-line/70">
              {state.sessions.slice(0, 12).map((session) => (
                <li key={session.id} className="flex items-center gap-3 py-2.5">
                  <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-xl", session.completed ? "bg-success/10 text-success" : "bg-paper text-muted")}>
                    {session.completed ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <Clock className="h-4 w-4" aria-hidden="true" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{session.label}</p>
                    <p className="text-[11px] text-muted">
                      {session.durationMin} min{session.count ? ` · ${session.count}${session.countTarget ? `/${session.countTarget}` : ""} ${countTypeLabel(session.countType)}` : ""} · {session.completed ? "completed" : "ended early, no XP"} · {timeAgo(session.completedAt)}
                    </p>
                  </div>
                  <button type="button" className="btn-icon h-7 w-7 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete session ${session.label}, ${session.durationMin} minutes`} onClick={() => setConfirmDelete(session)}><Trash2 className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
          {state.sessions.length > 12 && <p className="mt-3 text-[11px] text-muted">Showing the 12 most recent. Older sessions still count in the charts.</p>}
          <p className="mt-3 rounded-xl bg-paper px-3.5 py-2.5 text-[11px] leading-relaxed text-muted">Finished blocks earn 15 XP. Skipping or ending early never takes XP away and never breaks a streak.</p>
        </Card>
      </div>

      {/* ------------------------------ Modals ------------------------ */}
      <ConfirmDialog open={endingEarly} onClose={() => setEndingEarly(false)} onConfirm={endEarly} title="End this focus block early?" confirmLabel="End early and log it" tone="primary">
        <p>You’ve focused for about {Math.max(1, Math.round((totalForPhase - remaining) / 60))} minute(s). Ending early logs the session without XP. That’s fine — something is better than nothing.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (!confirmDelete) return;
          update((current) => ({ ...current, sessions: current.sessions.filter((session) => session.id !== confirmDelete.id) }), true);
          setConfirmDelete(null);
          toast("Session removed from history.", "success");
        }}
        title="Delete this session?"
        confirmLabel="Delete session"
      >
        <p>“{confirmDelete?.label}” ({confirmDelete?.durationMin} min) will be removed from your history and charts. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}

function AddFriendForm({ onAdd }: { onAdd: (name: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex w-full gap-2 sm:w-auto"
      onSubmit={(event) => { event.preventDefault(); if (value.trim().length < 2) return; onAdd(value); setValue(""); }}
    >
      <label htmlFor="add-friend-name" className="sr-only">Add a friend to this room</label>
      <input id="add-friend-name" value={value} onChange={(event) => setValue(event.target.value)} placeholder="Add a friend’s name…" maxLength={40} className="input h-9 flex-1 text-xs sm:w-52" />
      <Button type="submit" variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} disabled={value.trim().length < 2}>Add</Button>
    </form>
  );
}
