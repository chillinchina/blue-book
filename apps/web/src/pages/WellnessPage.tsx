import React, { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  BedDouble, Brain, Check, Clock, Copy, Droplets, Dumbbell, Eye, HeartPulse, MapPin, Moon,
  Phone, Plus, RefreshCw, ShieldCheck, Sparkles, Stethoscope, Thermometer, Trash2, Utensils, Wind,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle, useNow } from "../lib/hooks";
import { useModuleState, type ModuleStateResult } from "../lib/useModuleState";
import { dateKeyLocal, dateKeyToDay, weekStartKey } from "../lib/collegeTools";
import {
  BREATHING_PHASE_MS, FOOD_LOOK_FOR, GROUNDING_STEPS, HOMESICK_TIPS, MAX_FOOD_RESOURCES, MAX_WIND_DOWN_NIGHTS,
  MOOD_OPTIONS, NIGHT_OUT_CHECKS, WORKOUT_ROUTINES,
  breathingAt, clockLabel, countdownLabel, curfewTime, dueNudges, initialState, joinDoneThisWeek, minutesLate, moodLabel,
  moodTrend, nextOccurrence, normalizeWellnessState, safetyMessage, safetyStatus, searchFoodResources, sickEmailDraft,
  suggestJoinIdea, upsertMood, workoutSummary,
  type ChecklistItem, type Clinic, type DueNudge, type FoodResource, type InsuranceInfo, type JoinIdea, type MoodEntry,
  type NudgeKind, type SymptomEntry, type WellnessState,
} from "../lib/wellness";
import {
  Button, Card, Checkbox, ErrorState, Field, InlineNotice, Input, LoadingState, MiniBars, PageHeader, Pill,
  ProgressBar, Select, Switch, Tabs, Textarea, type TabItem,
} from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatDate, formatTime, uid } from "../lib/utils";

/* ================================ TYPES =============================== */

type WellnessTab = "mood" | "body" | "sick" | "care" | "safe";
type Update = ModuleStateResult<WellnessState>["update"];
type Toast = (message: string, tone?: "default" | "success" | "danger" | "info") => void;
type CopyFn = (text: string, okMessage: string) => void;

interface SectionProps {
  state: WellnessState;
  update: Update;
  toast: Toast;
  copy: CopyFn;
}

const TABS: TabItem<WellnessTab>[] = [
  { id: "mood", label: "Mood & stress", icon: <Brain className="h-3.5 w-3.5" aria-hidden="true" /> },
  { id: "body", label: "Sleep & movement", icon: <Moon className="h-3.5 w-3.5" aria-hidden="true" /> },
  { id: "sick", label: "Sick & food", icon: <Thermometer className="h-3.5 w-3.5" aria-hidden="true" /> },
  { id: "care", label: "Care cards", icon: <HeartPulse className="h-3.5 w-3.5" aria-hidden="true" /> },
  { id: "safe", label: "Connect & safety", icon: <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> },
];

const SEVERITY_LABELS = ["", "Mild", "Noticeable", "Uncomfortable", "Bad", "Severe"];

function CardHeading({ label, title, icon, action }: { label: string; title: string; icon: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="section-label">{label}</p>
        <h2 className="mt-1 text-[15px] font-bold text-ink">{title}</h2>
      </div>
      {action ?? <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</span>}
    </div>
  );
}

function Hints({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center text-xs leading-relaxed text-muted">{children}</div>;
}

function clampMinutes(value: unknown, fallback: number): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(180, Math.max(5, n)) : fallback;
}

function pruneNights(nights: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(nights)
      .filter(([key]) => dateKeyToDay(key) !== null)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, MAX_WIND_DOWN_NIGHTS),
  );
}

/* ================================ PAGE ================================ */

export default function WellnessPage() {
  useDocumentTitle("Wellness");
  const { profile, toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("wellness", normalizeWellnessState, initialState);
  const [tab, setTab] = useState<WellnessTab>("mood");

  const copy: CopyFn = async (text, okMessage) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMessage, "success");
    } catch {
      toast("Copy did not work here. Select the text and copy it yourself.", "danger");
    }
  };

  // Nudges show while this page is open. Timestamps restart if you reload the page.
  const now = useNow(15_000);
  const openedAtRef = useRef(Date.now());
  const seenRef = useRef<Partial<Record<NudgeKind, number>>>({});
  const [snoozeUntil, setSnoozeUntil] = useState(0);
  const [nudgeTick, setNudgeTick] = useState(0);
  const nowMs = now.getTime();
  const due = useMemo(
    () => dueNudges((nowMs - openedAtRef.current) / 60_000, state.nudges, seenRef.current),
    [nowMs, state.nudges, nudgeTick],
  );
  const activeNudge: DueNudge | null = snoozeUntil > nowMs ? null : due[due.length - 1] ?? null;
  const acceptNudge = (nudge: DueNudge) => {
    seenRef.current = { ...seenRef.current, [nudge.kind]: nudge.count };
    setNudgeTick((value) => value + 1);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Life" title="Wellness." />
        <LoadingState rows={3} label="Loading your wellness tools" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Life" title="Wellness." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  const sectionProps: SectionProps = { state, update, toast, copy };

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Life"
        title="Wellness."
        description="Small tools for hard days, steady routines, and feeling like yourself. Everything saves to your account. These tools are not therapy or medical care."
        actions={<SaveStatus saving={saving} error={saveError} />}
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <InlineNotice tone="info" className="mb-4">
        <strong className="font-semibold">Need help right now?</strong> If you are in immediate danger, call 911. In the U.S. or Canada, call or text 988 for the Suicide &amp; Crisis Lifeline.{" "}
        <Link to="/settings" className="link">Trusted contact in Settings</Link>
      </InlineNotice>

      {activeNudge && (
        <section className="card-ink mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between" aria-live="polite" aria-label="Body nudge">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-[#ffe45c]">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#ffe45c]">Quick body break</p>
              <p className="mt-0.5 text-sm font-bold text-white">{activeNudge.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-white/70">{activeNudge.detail}</p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="lemon" size="sm" onClick={() => acceptNudge(activeNudge)}>Got it</Button>
            <Button variant="secondary" size="sm" className="!border-white/25 !bg-transparent !text-white hover:!bg-white/10" onClick={() => setSnoozeUntil(Date.now() + 10 * 60_000)}>
              Snooze 10 min
            </Button>
          </div>
        </section>
      )}

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Wellness sections" />
      </div>

      {tab === "mood" && (
        <div className="space-y-5">
          <MoodSection {...sectionProps} />
          <SosSection {...sectionProps} />
        </div>
      )}
      {tab === "body" && (
        <div className="space-y-5">
          <WindDownSection {...sectionProps} />
          <WorkoutSection {...sectionProps} />
          <NudgeSection {...sectionProps} />
        </div>
      )}
      {tab === "sick" && (
        <div className="space-y-5">
          <SickSection {...sectionProps} studentName={profile.displayName || ""} />
          <FoodSection {...sectionProps} />
        </div>
      )}
      {tab === "care" && (
        <div className="space-y-5">
          <CareCardsSection {...sectionProps} />
          <HomesickSection />
        </div>
      )}
      {tab === "safe" && (
        <div className="space-y-5">
          <JoinSection {...sectionProps} />
          <SafetySection {...sectionProps} />
        </div>
      )}
    </div>
  );
}

/* ============================ #79 MOOD ================================ */

function MoodSection({ state, update, toast }: SectionProps) {
  const todayKey = dateKeyLocal();
  const trend = useMemo(() => moodTrend(state.moods, todayKey), [state.moods, todayKey]);
  const [date, setDate] = useState(todayKey);
  const [mood, setMood] = useState(trend.today?.mood ?? 3);
  const [energy, setEnergy] = useState(trend.today?.energy ?? 3);
  const [note, setNote] = useState(trend.today?.note ?? "");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);

  const pickDate = (next: string) => {
    setDate(next);
    setError("");
    const existing = state.moods.find((entry) => entry.date === next);
    if (existing) {
      setMood(existing.mood);
      setEnergy(existing.energy);
      setNote(existing.note);
    } else {
      setMood(3);
      setEnergy(3);
      setNote("");
    }
  };

  const startEdit = (entry: MoodEntry) => {
    setEditing(true);
    pickDate(entry.date);
    window.setTimeout(() => document.getElementById("mood-form")?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  };

  const saveMood = (event: React.FormEvent) => {
    event.preventDefault();
    if (dateKeyToDay(date) === null) {
      setError("Choose a valid date.");
      return;
    }
    if (date > todayKey) {
      setError("You can check in for today or an earlier day, not the future.");
      return;
    }
    const existing = state.moods.find((entry) => entry.date === date);
    const entry: MoodEntry = {
      id: existing?.id ?? uid("mood"),
      date,
      mood: Math.min(5, Math.max(1, Math.round(mood))),
      energy: Math.min(5, Math.max(1, Math.round(energy))),
      note: note.trim().slice(0, 240),
    };
    update((current) => ({ ...current, moods: upsertMood(current.moods, entry) }));
    toast(existing ? "Today's check-in was updated." : "Check-in saved.", "success");
    setError("");
    setEditing(false);
  };

  const removeMood = (entry: MoodEntry) => {
    update((current) => ({ ...current, moods: current.moods.filter((item) => item.id !== entry.id) }));
    if (date === entry.date) {
      setMood(3);
      setEnergy(3);
      setNote("");
    }
    toast("Check-in removed.", "info");
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <Card id="mood-form" className="p-5 sm:p-6 lg:col-span-7">
        <CardHeading label="Mood check-in" title={editing ? "Edit a check-in" : "How are you doing today?"} icon={<Brain className="h-4 w-4" aria-hidden="true" />} />
        <form onSubmit={saveMood} className="mt-4 space-y-4" noValidate>
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
            <Field label="Day" htmlFor="mood-date">
              <Input id="mood-date" type="date" value={date} max={todayKey} onChange={(event) => { pickDate(event.target.value); setEditing(false); }} />
            </Field>
            <Field label="Mood">
              <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Mood">
                {MOOD_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={mood === option.value}
                    onClick={() => setMood(option.value)}
                    className={cn(
                      "rounded-xl border px-1 py-2 text-[11px] font-bold transition sm:text-xs",
                      mood === option.value
                        ? option.value >= 4 ? "border-success bg-success/15 text-success" : option.value === 3 ? "border-warning bg-warning/15 text-ink" : "border-coral bg-coral/15 text-coral"
                        : "border-line bg-paper/50 text-muted hover:border-primary/35 hover:text-ink",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </Field>
          </div>
          <Field label="Energy" hint="1 is drained, 5 is ready to go. A rough guess is fine.">
            <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Energy">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={`Energy ${value} of 5`}
                  aria-pressed={energy === value}
                  onClick={() => setEnergy(value)}
                  className={cn(
                    "rounded-xl border py-2 text-xs font-bold transition",
                    energy === value ? "border-primary bg-primary/10 text-primary" : "border-line bg-paper/50 text-muted hover:border-primary/35 hover:text-ink",
                  )}
                >
                  {value}
                </button>
              ))}
            </div>
          </Field>
          <Field label="One line about why" htmlFor="mood-note" optional>
            <Input id="mood-note" value={note} maxLength={240} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Slept badly, good study session, missing home…" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" icon={<Check className="h-4 w-4" />}>{editing ? "Save changes" : trend.today && date === todayKey ? "Update today" : "Save check-in"}</Button>
            {editing && <Button variant="secondary" onClick={() => { setEditing(false); pickDate(todayKey); }}>Cancel</Button>}
          </div>
        </form>
      </Card>

      <div className="space-y-5 lg:col-span-5">
        <Card className="p-5 sm:p-6">
          <CardHeading label="Last 7 days" title="Weekly mood trend" icon={<Sparkles className="h-4 w-4" aria-hidden="true" />} />
          {trend.logged === 0 ? (
            <Hints>No check-ins in the last 7 days. A one-tap check-in today starts the chart. You can log the past few days too.</Hints>
          ) : (
            <>
              <div className="mt-3 flex items-end justify-between gap-2">
                <span className="font-display text-5xl leading-none text-ink">{trend.average?.toFixed(1) ?? "—"}</span>
                <span className="mb-1 rounded-full bg-lemon px-2.5 py-1 text-[10px] font-bold text-[#12151f]">Average mood · {trend.logged} of 7 days</span>
              </div>
              <div className="mt-3">
                <MiniBars
                  data={trend.chart.map((day) => ({ label: day.label, value: day.value }))}
                  tone="primary"
                  height={84}
                  formatValue={(value) => (value > 0 ? moodLabel(value) : "No check-in")}
                />
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">Bars show the last 7 days ending today. Empty bars mean no check-in for that day.</p>
            </>
          )}
        </Card>

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Recent check-ins</h2>
              <p className="mt-0.5 text-xs text-muted">{state.moods.length} saved. Showing up to 10.</p>
            </div>
          </div>
          {state.moods.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs leading-relaxed text-muted sm:px-5">Nothing yet. Your check-ins will show here.</p>
          ) : (
            <ul className="divide-y divide-line/70">
              {state.moods.slice(0, 10).map((entry) => (
                <li key={entry.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                  <span className="flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-xl border border-line bg-paper text-center">
                    <span className="text-[8px] font-bold uppercase tracking-wider text-muted">{formatDate(`${entry.date}T12:00:00`, { weekday: "short" })}</span>
                    <span className="font-display text-base leading-none text-ink">{Number(entry.date.slice(8))}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-ink">
                      {moodLabel(entry.mood)}
                      <span className="text-xs font-normal text-muted">Mood {entry.mood}/5 · Energy {entry.energy}/5</span>
                    </p>
                    {entry.note && <p className="mt-0.5 text-xs leading-relaxed text-muted">{entry.note}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit check-in for ${entry.date}`} title="Edit check-in" onClick={() => startEdit(entry)}>
                      <Brain className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete check-in for ${entry.date}`} title="Delete check-in" onClick={() => removeMood(entry)}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

/* ========================= #80 STRESS SOS ============================ */

function SosSection({ state, update, toast, copy }: SectionProps) {
  const [step, setStep] = useState(0);
  const [running, setRunning] = useState(false);
  const startedAtRef = useRef<number | null>(null);
  const now = useNow(200);
  const elapsed = running && startedAtRef.current ? Math.max(0, now.getTime() - startedAtRef.current) : 0;
  const breath = breathingAt(elapsed);
  const [counsel, setCounsel] = useState(state.sos.counseling);
  const grounding = GROUNDING_STEPS[step];
  const savedCounsel = state.sos.counseling;

  const startBreathing = () => {
    startedAtRef.current = Date.now();
    setRunning(true);
  };
  const stopBreathing = () => {
    setRunning(false);
    startedAtRef.current = null;
  };
  const saveCounsel = () => {
    update((current) => ({ ...current, sos: { ...current.sos, counseling: { ...counsel } } }));
    toast("Counseling info saved.", "success");
  };
  const shortMessage = "I'm having a really hard time right now. Can you stay on the phone with me or come be with me?";

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <Card className="p-5 sm:p-6 lg:col-span-7">
        <CardHeading label="Stress SOS" title="Let's slow this moment down" icon={<HeartPulse className="h-4 w-4" aria-hidden="true" />} />
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Pick one thing below. You do not have to do all of it. If you are in immediate danger, call 911. In the U.S. or Canada, call or text 988 for the Suicide &amp; Crisis Lifeline.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <a href="tel:988" className="btn-primary justify-center">Call 988</a>
          <a href="sms:988" className="btn-secondary justify-center">Text 988</a>
          <a href="tel:911" className="btn-secondary justify-center">Call 911</a>
          {state.emergency.phone ? (
            <a href={`tel:${state.emergency.phone}`} className="btn-secondary justify-center">Call {state.emergency.name || "contact"}</a>
          ) : (
            <Link to="/settings" className="btn-secondary justify-center">Trusted contact</Link>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copy(shortMessage, "Message copied. Send it to someone you trust.")}>
            Copy a message to a friend
          </Button>
          <span className="text-[11px] text-muted">“{shortMessage}”</span>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-line bg-paper/50 p-4">
            <p className="section-label">Grounding · 5 senses</p>
            <p className="mt-2 text-sm font-bold text-ink">Step {step + 1} of {GROUNDING_STEPS.length}: {grounding.count} thing{grounding.count === 1 ? "" : "s"} you can {grounding.sense}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">{grounding.prompt}</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink/10">
              <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${((step + 1) / GROUNDING_STEPS.length) * 100}%` }} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" disabled={step === 0} onClick={() => setStep((value) => Math.max(0, value - 1))}>Back</Button>
              {step < GROUNDING_STEPS.length - 1 ? (
                <Button size="sm" onClick={() => setStep((value) => Math.min(GROUNDING_STEPS.length - 1, value + 1))}>Next</Button>
              ) : (
                <Button size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => setStep(0)}>Start over</Button>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-paper/50 p-4">
            <p className="section-label">Box breathing · 4-4-4-4</p>
            <div className="mt-3 flex items-center gap-3">
              <span
                className={cn(
                  "flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border text-primary transition-all duration-300",
                  running ? "border-primary/40 bg-primary/10" : "border-line bg-surface",
                )}
                aria-hidden="true"
              >
                <Wind className="h-6 w-6" />
              </span>
              <div className="min-w-0">
                <p className="text-lg font-bold leading-tight text-ink" aria-live="polite">{running ? breath.label : "Ready when you are"}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">{running ? `${breath.instruction} ${breath.secondsLeft} second${breath.secondsLeft === 1 ? "" : "s"}. Round ${breath.cycle}.` : "Four seconds in, hold, out, hold. Stop whenever you want."}</p>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              {running ? (
                <Button variant="secondary" size="sm" onClick={stopBreathing}>Stop</Button>
              ) : (
                <Button size="sm" icon={<Wind className="h-3.5 w-3.5" />} onClick={startBreathing}>Start breathing</Button>
              )}
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-muted">One round is {BREATHING_PHASE_MS / 1000 * 4} seconds. Keep your breath comfortable, never forced.</p>
          </div>
        </div>
        <InlineNotice tone="mock" className="mt-4">
          Grounding and breathing are self-help tools. They are not therapy or medical care. If hard feelings keep coming back, talk with a counselor or doctor.
        </InlineNotice>
      </Card>

      <Card className="p-5 sm:p-6 lg:col-span-5">
        <CardHeading label="Campus counseling" title="Your counseling contact" icon={<Stethoscope className="h-4 w-4" aria-hidden="true" />} />
        <p className="mt-2 text-xs leading-relaxed text-muted">Save your campus counseling center or a local counselor here so it is one tap away on a hard day.</p>
        {savedCounsel.name || savedCounsel.phone ? (
          <div className="mt-3 rounded-2xl border border-primary/20 bg-primary/[0.05] p-3.5 text-sm">
            <p className="font-bold text-ink">{savedCounsel.name || "Counseling contact"}</p>
            {savedCounsel.phone && (
              <a href={`tel:${savedCounsel.phone}`} className="link mt-0.5 inline-flex items-center gap-1.5 text-xs"><Phone className="h-3.5 w-3.5" aria-hidden="true" /> {savedCounsel.phone}</a>
            )}
            {savedCounsel.hours && <p className="mt-1 text-xs text-muted">Hours: {savedCounsel.hours}</p>}
            {savedCounsel.location && <p className="mt-0.5 flex items-start gap-1.5 text-xs text-muted"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {savedCounsel.location}</p>}
            {savedCounsel.afterHours && <p className="mt-0.5 text-xs text-muted">After hours: {savedCounsel.afterHours}</p>}
          </div>
        ) : (
          <Hints>No counseling contact saved yet. Add the name and phone from your campus health or counseling page.</Hints>
        )}
        <div className="mt-4 grid gap-3">
          <Field label="Counseling center or counselor" htmlFor="sos-counsel-name">
            <Input id="sos-counsel-name" value={counsel.name} maxLength={100} onChange={(event) => setCounsel((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Campus Counseling Center" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Phone" htmlFor="sos-counsel-phone">
              <Input id="sos-counsel-phone" value={counsel.phone} maxLength={40} onChange={(event) => setCounsel((current) => ({ ...current, phone: event.target.value }))} placeholder="Phone number" />
            </Field>
            <Field label="Hours" htmlFor="sos-counsel-hours">
              <Input id="sos-counsel-hours" value={counsel.hours} maxLength={100} onChange={(event) => setCounsel((current) => ({ ...current, hours: event.target.value }))} placeholder="e.g. Mon–Fri 9–5" />
            </Field>
          </div>
          <Field label="Location" htmlFor="sos-counsel-location">
            <Input id="sos-counsel-location" value={counsel.location} maxLength={140} onChange={(event) => setCounsel((current) => ({ ...current, location: event.target.value }))} placeholder="Building and room" />
          </Field>
          <Field label="After-hours or crisis line" htmlFor="sos-counsel-after">
            <Input id="sos-counsel-after" value={counsel.afterHours} maxLength={100} onChange={(event) => setCounsel((current) => ({ ...current, afterHours: event.target.value }))} placeholder="e.g. 24/7 line: 555-0100" />
          </Field>
          <Button icon={<Check className="h-4 w-4" />} onClick={saveCounsel}>Save counseling info</Button>
        </div>
      </Card>
    </div>
  );
}

/* ======================== #82 WIND-DOWN ============================== */

function WindDownSection({ state, update, toast }: SectionProps) {
  const todayKey = dateKeyLocal();
  const wind = state.windDown;
  const doneIds = wind.nights[todayKey] ?? [];
  const doneCount = wind.checklist.filter((item) => doneIds.includes(item.id)).length;
  const curfew = curfewTime(wind.bedtime, wind.curfewMin);
  const [newItem, setNewItem] = useState("");

  const setField = (patch: Partial<Pick<typeof wind, "bedtime" | "wakeTime" | "curfewMin">>) => {
    update((current) => ({ ...current, windDown: { ...current.windDown, ...patch } }));
  };

  const toggleItem = (id: string) => {
    update((current) => {
      const set = new Set(current.windDown.nights[todayKey] ?? []);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      return { ...current, windDown: { ...current.windDown, nights: pruneNights({ ...current.windDown.nights, [todayKey]: [...set] }) } };
    });
  };

  const addItem = () => {
    const label = newItem.trim().slice(0, 120);
    if (!label) return;
    if (wind.checklist.length >= 30) { toast("You have 30 wind-down steps. Remove one before adding another.", "danger"); return; }
    const item: ChecklistItem = { id: uid("wd"), label, done: false };
    update((current) => ({ ...current, windDown: { ...current.windDown, checklist: [...current.windDown.checklist, item] } }));
    setNewItem("");
  };

  const removeItem = (id: string) => {
    update((current) => {
      const nights = Object.fromEntries(
        Object.entries(current.windDown.nights).map(([key, ids]) => [key, (ids as string[]).filter((itemId) => itemId !== id)]),
      ) as Record<string, string[]>;
      return { ...current, windDown: { ...current.windDown, checklist: current.windDown.checklist.filter((item) => item.id !== id), nights: pruneNights(nights) } };
    });
  };

  return (
    <Card className="p-5 sm:p-6">
      <CardHeading
        label="Wind-down routine"
        title="Screen curfew and a calmer bedtime"
        icon={<BedDouble className="h-4 w-4" aria-hidden="true" />}
        action={<Pill tone={doneCount > 0 ? "success" : "muted"} className="shrink-0">{doneCount > 0 ? "Checked in tonight" : "Not checked in yet"}</Pill>}
      />
      <div className="mt-4 grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Target bedtime" htmlFor="wd-bedtime">
              <Input id="wd-bedtime" type="time" value={wind.bedtime} onChange={(event) => { if (event.target.value) setField({ bedtime: event.target.value }); }} />
            </Field>
            <Field label="Wake time" htmlFor="wd-wake">
              <Input id="wd-wake" type="time" value={wind.wakeTime} onChange={(event) => { if (event.target.value) setField({ wakeTime: event.target.value }); }} />
            </Field>
          </div>
          <Field label="Screen curfew" htmlFor="wd-curfew">
            <Select id="wd-curfew" value={wind.curfewMin} onChange={(event) => setField({ curfewMin: Number(event.target.value) || 0 })}>
              {[0, 15, 30, 45, 60, 90, 120].map((value) => (
                <option key={value} value={value}>{value === 0 ? "No curfew" : `${value} minutes before bed`}</option>
              ))}
            </Select>
          </Field>
          <div className="rounded-2xl bg-lemon/70 p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#12151f]/60">Screens down at</p>
            <p className="mt-1 font-display text-4xl leading-none text-[#12151f]">{clockLabel(curfew)}</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#12151f]/70">
              {wind.curfewMin > 0
                ? `If lights out is ${clockLabel(wind.bedtime)}, put screens away at ${clockLabel(curfew)}. Alarm set for ${clockLabel(wind.wakeTime)}.`
                : `Lights out is ${clockLabel(wind.bedtime)}. Wake-up alarm is ${clockLabel(wind.wakeTime)}.`}
            </p>
          </div>
        </div>
        <div className="lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-ink">Tonight’s wind-down</p>
            <span className="text-[11px] font-semibold text-muted">{doneCount} of {wind.checklist.length} done</span>
          </div>
          <ProgressBar value={wind.checklist.length ? (doneCount / wind.checklist.length) * 100 : 0} tone={doneCount === wind.checklist.length && wind.checklist.length > 0 ? "success" : "primary"} label={`Wind-down steps: ${doneCount} of ${wind.checklist.length} done`} className="mt-2" />
          <ul className="mt-3 space-y-1.5">
            {wind.checklist.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2">
                <Checkbox
                  className="min-w-0 flex-1"
                  label={<span className={cn(doneIds.includes(item.id) && "text-muted line-through")}>{item.label}</span>}
                  checked={doneIds.includes(item.id)}
                  onChange={() => toggleItem(item.id)}
                />
                <button type="button" className="btn-icon h-7 w-7 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove wind-down step ${item.label}`} onClick={() => removeItem(item.id)}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Input value={newItem} maxLength={120} onChange={(event) => setNewItem(event.target.value)} placeholder="Add your own wind-down step" aria-label="New wind-down step" className="!w-auto min-w-[200px] flex-1" onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addItem(); } }} />
            <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={addItem}>Add step</Button>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">Check-ins reset each day. Your steps stay. <Link to="/sleep" className="link">Log tonight’s sleep</Link> to see your weekly average.</p>
        </div>
      </div>
    </Card>
  );
}

/* ======================== #81 WORKOUTS =============================== */

function WorkoutSection({ state, update, toast }: SectionProps) {
  const todayKey = dateKeyLocal();
  const [routineId, setRoutineId] = useState(WORKOUT_ROUTINES[0].id);
  const [doneSteps, setDoneSteps] = useState<string[]>([]);
  const routine = WORKOUT_ROUTINES.find((item) => item.id === routineId) ?? WORKOUT_ROUTINES[0];
  const summary = workoutSummary(state.workouts);

  const pickRoutine = (id: string) => {
    setRoutineId(id);
    setDoneSteps([]);
  };

  const toggleStep = (step: string) => {
    setDoneSteps((current) => (current.includes(step) ? current.filter((item) => item !== step) : [...current, step]));
  };

  const completeWorkout = () => {
    if (state.workouts.length >= 300) { toast("You have 300 workouts logged. Remove one before adding another.", "danger"); return; }
    const log = { id: uid("workout"), date: todayKey, routineId: routine.id, routineName: routine.name, minutes: routine.minutes };
    update((current) => ({ ...current, workouts: [log, ...current.workouts].slice(0, 300) }));
    setDoneSteps([]);
    toast(`${routine.name} logged for ${routine.minutes} minutes.`, "success");
  };

  const removeLog = (id: string) => {
    update((current) => ({ ...current, workouts: current.workouts.filter((item) => item.id !== id) }));
    toast("Workout removed.", "info");
  };

  return (
    <Card className="p-5 sm:p-6">
      <CardHeading label="Move a little" title="No-equipment workouts for a small room" icon={<Dumbbell className="h-4 w-4" aria-hidden="true" />} />
      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        <Pill tone="primary">{summary.weekMinutes} min this week</Pill>
        <Pill tone="muted">{summary.weekCount} workout{summary.weekCount === 1 ? "" : "s"} this week</Pill>
        <Pill tone="muted">{summary.count} logged in total</Pill>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {WORKOUT_ROUTINES.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={routineId === item.id}
            onClick={() => pickRoutine(item.id)}
            className={cn(
              "rounded-2xl border px-3.5 py-3 text-left transition",
              routineId === item.id ? "border-primary bg-primary/[0.07] shadow-sm" : "border-line bg-paper/40 hover:border-primary/35",
            )}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-ink">{item.name}</span>
              <span className="shrink-0 text-[11px] font-bold text-primary">{item.minutes} min</span>
            </span>
            <span className="mt-1 block text-[11px] text-muted">{item.focus} · {item.steps.length} steps</span>
          </button>
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-line bg-paper/40 p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-ink">{routine.name}</p>
            <span className="text-[11px] font-semibold text-muted">{doneSteps.filter((step) => routine.steps.includes(step)).length} of {routine.steps.length} steps</span>
          </div>
          <ul className="mt-2 space-y-1.5">
            {routine.steps.map((step) => (
              <li key={step}>
                <Checkbox
                  label={<span className={cn(doneSteps.includes(step) && "text-muted line-through")}>{step}</span>}
                  checked={doneSteps.includes(step)}
                  onChange={() => toggleStep(step)}
                />
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={completeWorkout}>Mark {routine.minutes} min complete</Button>
            {doneSteps.length > 0 && <Button size="sm" variant="ghost" onClick={() => setDoneSteps([])}>Clear checks</Button>}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">Move at your own pace. Stop if anything hurts. This is not medical advice. If you have a health condition, check with a doctor first.</p>
        </div>
        <div className="lg:col-span-5">
          <p className="text-xs font-bold text-ink">Recent workouts</p>
          {state.workouts.length === 0 ? (
            <Hints>Nothing logged yet. Finish a routine above and it will show here with your weekly total.</Hints>
          ) : (
            <ul className="mt-2 divide-y divide-line/70 rounded-2xl border border-line bg-surface">
              {state.workouts.slice(0, 6).map((log) => (
                <li key={log.id} className="flex items-center gap-3 px-3.5 py-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-success/10 text-success"><Dumbbell className="h-4 w-4" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{log.routineName}</p>
                    <p className="text-[11px] text-muted">{formatDate(`${log.date}T12:00:00`, { weekday: "short" })} · {log.minutes} min</p>
                  </div>
                  <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete workout ${log.routineName} on ${log.date}`} onClick={() => removeLog(log.id)}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}

/* ======================== #86 BREAK NUDGES =========================== */

function NudgeSection({ state, update, toast }: SectionProps) {
  const nudges = state.nudges;
  const setNudge = (patch: Partial<typeof nudges>) => {
    update((current) => ({ ...current, nudges: { ...current.nudges, ...patch } }));
  };
  const onTime = (key: "eyesMin" | "moveMin" | "waterMin", raw: string) => {
    if (raw.trim() === "") return;
    const next = clampMinutes(raw, nudges[key]);
    if (next === nudges[key]) return;
    setNudge({ [key]: next });
    toast(`Reminder set to every ${next} minutes.`, "success");
  };

  return (
    <Card className="p-5 sm:p-6">
      <CardHeading label="Break nudges" title="Eyes, posture, and water" icon={<Eye className="h-4 w-4" aria-hidden="true" />} />
      <div className="mt-4 grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <Switch
            checked={nudges.enabled}
            onChange={(next) => { setNudge({ enabled: next }); toast(next ? "Break nudges on for this page." : "Break nudges off.", "info"); }}
            label="Show gentle nudges while this page is open"
            description="A small card appears at the top of the page when it is time to rest your eyes, move, or drink water. No sounds and no notifications."
          />
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Field label="Eyes every" htmlFor="nudge-eyes">
              <div className="flex items-center gap-2">
                <Input id="nudge-eyes" type="number" min={5} max={180} step={5} inputMode="numeric" value={nudges.eyesMin} disabled={!nudges.enabled} onChange={(event) => onTime("eyesMin", event.target.value)} />
                <span className="text-xs text-muted">min</span>
              </div>
            </Field>
            <Field label="Movement every" htmlFor="nudge-move">
              <div className="flex items-center gap-2">
                <Input id="nudge-move" type="number" min={5} max={180} step={5} inputMode="numeric" value={nudges.moveMin} disabled={!nudges.enabled} onChange={(event) => onTime("moveMin", event.target.value)} />
                <span className="text-xs text-muted">min</span>
              </div>
            </Field>
            <Field label="Water every" htmlFor="nudge-water">
              <div className="flex items-center gap-2">
                <Input id="nudge-water" type="number" min={5} max={180} step={5} inputMode="numeric" value={nudges.waterMin} disabled={!nudges.enabled} onChange={(event) => onTime("waterMin", event.target.value)} />
                <span className="text-xs text-muted">min</span>
              </div>
            </Field>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">Values are 5 to 180 minutes. Nudges start counting from when you open this page, pause with Snooze 10 min, and show again only while the page is open.</p>
        </div>
        <div className="rounded-2xl border border-line bg-paper/40 p-4 lg:col-span-5">
          <p className="section-label">What you will see</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li className="flex gap-2"><Eye className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" /> Eyes: look 20 feet away for 20 seconds.</li>
            <li className="flex gap-2"><Dumbbell className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" /> Movement: stand, stretch, and walk a little.</li>
            <li className="flex gap-2"><Droplets className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" /> Water: take a few sips.</li>
          </ul>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">During focus blocks, <Link to="/focus" className="link">Focus</Link> has its own water and stretch nudges with a timer.</p>
        </div>
      </div>
    </Card>
  );
}

/* ========================= #83 SICK DAY ============================== */

interface SickSectionProps extends SectionProps {
  studentName: string;
}

function SickSection({ state, update, toast, copy, studentName }: SickSectionProps) {
  const todayKey = dateKeyLocal();
  const sick = state.sick;
  const [draft, setDraft] = useState({ date: todayKey, symptom: "", severity: 3, note: "" });
  const [error, setError] = useState("");
  const [newCatchup, setNewCatchup] = useState("");

  const email = useMemo(
    () => sickEmailDraft({ studentName, course: sick.course, professor: sick.professor, date: sick.date, reason: sick.reason }),
    [studentName, sick.course, sick.professor, sick.date, sick.reason],
  );
  const emailText = `Subject: ${email.subject}\n\n${email.body}`;

  const setSick = (patch: Partial<typeof sick>) => {
    update((current) => ({ ...current, sick: { ...current.sick, ...patch } }));
  };

  const addSymptom = (event: React.FormEvent) => {
    event.preventDefault();
    if (dateKeyToDay(draft.date) === null) { setError("Choose a valid date."); return; }
    const symptom = draft.symptom.trim().slice(0, 100);
    if (!symptom) { setError("Write what you are feeling, for example “sore throat” or “headache”."); return; }
    if (state.symptoms.length >= 200) { setError("You have 200 symptom notes saved. Remove one before adding another."); return; }
    const entry: SymptomEntry = {
      id: uid("symptom"),
      date: draft.date,
      symptom,
      severity: Math.min(5, Math.max(1, Math.round(draft.severity))),
      note: draft.note.trim().slice(0, 240),
    };
    update((current) => ({ ...current, symptoms: [entry, ...current.symptoms].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 200) }));
    setDraft({ date: todayKey, symptom: "", severity: 3, note: "" });
    setError("");
    toast("Symptom logged.", "success");
  };

  const removeSymptom = (id: string) => {
    update((current) => ({ ...current, symptoms: current.symptoms.filter((item) => item.id !== id) }));
    toast("Symptom note removed.", "info");
  };

  const toggleCatchup = (id: string) => {
    setSick({ catchup: sick.catchup.map((item) => (item.id === id ? { ...item, done: !item.done } : item)) });
  };
  const addCatchup = () => {
    const label = newCatchup.trim().slice(0, 120);
    if (!label) return;
    if (sick.catchup.length >= 20) { toast("You have 20 catch-up steps. Remove one before adding another.", "danger"); return; }
    setSick({ catchup: [...sick.catchup, { id: uid("sc"), label, done: false }] });
    setNewCatchup("");
  };
  const removeCatchup = (id: string) => setSick({ catchup: sick.catchup.filter((item) => item.id !== id) });

  const doneCatchup = sick.catchup.filter((item) => item.done).length;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <Card className="p-5 sm:p-6 lg:col-span-7">
        <CardHeading label="Sick-day helper" title="Email a professor and catch up" icon={<Thermometer className="h-4 w-4" aria-hidden="true" />} />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Course" htmlFor="sick-course">
            <Input id="sick-course" value={sick.course} maxLength={100} onChange={(event) => setSick({ course: event.target.value })} placeholder="e.g. BIOL 201" />
          </Field>
          <Field label="Professor" htmlFor="sick-prof">
            <Input id="sick-prof" value={sick.professor} maxLength={100} onChange={(event) => setSick({ professor: event.target.value })} placeholder="e.g. Dr. Rivera" />
          </Field>
          <Field label="Day you missed" htmlFor="sick-date">
            <Input id="sick-date" type="date" value={sick.date} onChange={(event) => { if (event.target.value) setSick({ date: event.target.value }); }} />
          </Field>
          <Field label="Short reason" htmlFor="sick-reason" hint="Only share what you are comfortable sharing.">
            <Input id="sick-reason" value={sick.reason} maxLength={200} onChange={(event) => setSick({ reason: event.target.value })} placeholder="e.g. a fever and a sore throat" />
          </Field>
        </div>
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="sick-email-draft" className="label mb-0">Email draft</label>
            <Button variant="secondary" size="sm" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copy(emailText, "Email draft copied. Paste it into your email app and check it before sending.")}>Copy email</Button>
          </div>
          <Textarea id="sick-email-draft" readOnly value={emailText} rows={12} className="mt-2 !text-[13px]" />
          <p className="mt-2 text-[11px] leading-relaxed text-muted">Blue Book does not send this email and does not verify illness. Edit the draft and send it from your own email. Check your syllabus for the professor’s absence policy.</p>
        </div>
      </Card>

      <div className="space-y-5 lg:col-span-5">
        <Card className="p-5 sm:p-6">
          <CardHeading label="Catch-up list" title={`${doneCatchup} of ${sick.catchup.length} done`} icon={<Check className="h-4 w-4" aria-hidden="true" />} />
          <ProgressBar value={sick.catchup.length ? (doneCatchup / sick.catchup.length) * 100 : 0} tone={doneCatchup === sick.catchup.length && sick.catchup.length > 0 ? "success" : "primary"} label={`Catch-up steps: ${doneCatchup} of ${sick.catchup.length} done`} className="mt-3" />
          <ul className="mt-3 space-y-1.5">
            {sick.catchup.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2">
                <Checkbox
                  className="min-w-0 flex-1"
                  label={<span className={cn(item.done && "text-muted line-through")}>{item.label}</span>}
                  checked={item.done}
                  onChange={() => toggleCatchup(item.id)}
                />
                <button type="button" className="btn-icon h-7 w-7 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove catch-up step ${item.label}`} onClick={() => removeCatchup(item.id)}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Input value={newCatchup} maxLength={120} onChange={(event) => setNewCatchup(event.target.value)} placeholder="Add a catch-up step" aria-label="New catch-up step" className="!w-auto min-w-[170px] flex-1" onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addCatchup(); } }} />
            <Button variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addCatchup}>Add</Button>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <CardHeading label="Symptom log" title="What are you feeling?" icon={<ActivityIcon />} />
          <form onSubmit={addSymptom} className="mt-3 space-y-3" noValidate>
            {error && <InlineNotice tone="danger">{error}</InlineNotice>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Symptom" htmlFor="symptom-name">
                <Input id="symptom-name" value={draft.symptom} maxLength={100} onChange={(event) => { setDraft((current) => ({ ...current, symptom: event.target.value })); setError(""); }} placeholder="e.g. sore throat" />
              </Field>
              <Field label="Day" htmlFor="symptom-date">
                <Input id="symptom-date" type="date" value={draft.date} max={todayKey} onChange={(event) => setDraft((current) => ({ ...current, date: event.target.value }))} />
              </Field>
            </div>
            <Field label={`How bad is it? ${SEVERITY_LABELS[draft.severity]}`} htmlFor="symptom-severity">
              <input id="symptom-severity" type="range" min={1} max={5} step={1} value={draft.severity} onChange={(event) => setDraft((current) => ({ ...current, severity: Number(event.target.value) || 3 }))} className="w-full accent-[rgb(var(--primary))]" />
            </Field>
            <Field label="Note" htmlFor="symptom-note" optional>
              <Input id="symptom-note" value={draft.note} maxLength={240} onChange={(event) => setDraft((current) => ({ ...current, note: event.target.value }))} placeholder="e.g. Started last night, worse in the morning" />
            </Field>
            <Button type="submit" variant="secondary" icon={<Plus className="h-4 w-4" />}>Log symptom</Button>
          </form>
          {state.symptoms.length > 0 && (
            <ul className="mt-3 divide-y divide-line/70 rounded-2xl border border-line">
              {state.symptoms.slice(0, 6).map((entry) => (
                <li key={entry.id} className="flex items-start gap-2 px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink">{entry.symptom} <span className="text-xs font-normal text-muted">· {SEVERITY_LABELS[entry.severity] ?? "Okay"} ({entry.severity}/5)</span></p>
                    <p className="text-[11px] text-muted">{formatDate(`${entry.date}T12:00:00`, { weekday: "short" })}{entry.note ? ` · ${entry.note}` : ""}</p>
                  </div>
                  <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete symptom ${entry.symptom} on ${entry.date}`} onClick={() => removeSymptom(entry.id)}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted">A personal note, not a medical record. If symptoms are severe or getting worse, contact your campus health center or a doctor.</p>
        </Card>
      </div>
    </div>
  );
}

function ActivityIcon() {
  return <HeartPulse className="h-4 w-4" aria-hidden="true" />;
}

/* ======================== #84 FOOD PANTRY ============================ */

function FoodSection({ state, update, toast, copy }: SectionProps) {
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState({ name: "", offers: "", location: "", hours: "", phone: "", notes: "" });
  const [error, setError] = useState("");
  const filtered = useMemo(() => searchFoodResources(state.foodResources, query), [state.foodResources, query]);

  const addResource = (event: React.FormEvent) => {
    event.preventDefault();
    const name = draft.name.trim().slice(0, 100);
    if (!name) { setError("Add a name for the pantry or meal resource."); return; }
    if (state.foodResources.length >= MAX_FOOD_RESOURCES) { setError("You have saved the maximum number of resources. Remove one first."); return; }
    const resource: FoodResource = {
      id: uid("food"),
      name,
      offers: draft.offers.trim().slice(0, 200),
      location: draft.location.trim().slice(0, 160),
      hours: draft.hours.trim().slice(0, 120),
      phone: draft.phone.trim().slice(0, 40),
      notes: draft.notes.trim().slice(0, 240),
    };
    update((current) => ({ ...current, foodResources: [...current.foodResources, resource] }));
    setDraft({ name: "", offers: "", location: "", hours: "", phone: "", notes: "" });
    setError("");
    toast("Food resource saved.", "success");
  };

  const removeResource = (id: string) => {
    update((current) => ({ ...current, foodResources: current.foodResources.filter((item) => item.id !== id) }));
    toast("Resource removed.", "info");
  };

  const copyList = () => {
    if (state.foodResources.length === 0) { toast("Add a resource first, then you can copy your list.", "info"); return; }
    const text = state.foodResources.map((item) => [
      item.name,
      item.offers && `Offers: ${item.offers}`,
      item.location && `Where: ${item.location}`,
      item.hours && `Hours: ${item.hours}`,
      item.phone && `Phone: ${item.phone}`,
      item.notes && `Notes: ${item.notes}`,
    ].filter(Boolean).join("\n")).join("\n\n");
    copy(text, "Food resource list copied.");
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <Card className="p-5 sm:p-6 lg:col-span-7">
        <CardHeading label="Food pantry & free meals" title="Places that can help with food" icon={<Utensils className="h-4 w-4" aria-hidden="true" />} action={<Button variant="secondary" size="sm" icon={<Copy className="h-3.5 w-3.5" />} onClick={copyList}>Copy list</Button>} />
        <p className="mt-2 text-xs leading-relaxed text-muted">Add the pantries, free meals, or community fridges you hear about. Blue Book does not have a live list of local resources, so use hours and addresses from the school or pantry itself. Asking for help is common and okay.</p>
        <form onSubmit={addResource} className="mt-4 space-y-3" noValidate>
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" htmlFor="food-name">
              <Input id="food-name" value={draft.name} maxLength={100} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setError(""); }} placeholder="e.g. Campus Food Pantry" />
            </Field>
            <Field label="What they offer" htmlFor="food-offers">
              <Input id="food-offers" value={draft.offers} maxLength={200} onChange={(event) => setDraft((current) => ({ ...current, offers: event.target.value }))} placeholder="e.g. Free groceries, bread, produce" />
            </Field>
            <Field label="Location" htmlFor="food-location">
              <Input id="food-location" value={draft.location} maxLength={160} onChange={(event) => setDraft((current) => ({ ...current, location: event.target.value }))} placeholder="Building, room, or address" />
            </Field>
            <Field label="Hours" htmlFor="food-hours">
              <Input id="food-hours" value={draft.hours} maxLength={120} onChange={(event) => setDraft((current) => ({ ...current, hours: event.target.value }))} placeholder="e.g. Tue & Thu 2–5 pm" />
            </Field>
            <Field label="Phone or contact" htmlFor="food-phone" optional>
              <Input id="food-phone" value={draft.phone} maxLength={40} onChange={(event) => setDraft((current) => ({ ...current, phone: event.target.value }))} placeholder="Phone, email, or office" />
            </Field>
            <Field label="Notes" htmlFor="food-notes" optional>
              <Input id="food-notes" value={draft.notes} maxLength={240} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="e.g. Bring student ID, no questions asked" />
            </Field>
          </div>
          <Button type="submit" icon={<Plus className="h-4 w-4" />}>Save food resource</Button>
        </form>

        <div className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-ink">Your saved resources</p>
            {state.foodResources.length > 2 && (
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search saved resources" aria-label="Search food resources" className="!w-auto min-w-[180px] !py-1.5 !text-xs" />
            )}
          </div>
          {state.foodResources.length === 0 ? (
            <Hints>No resources saved yet. Add one above. If you are not sure where to start, ask student affairs or a campus advisor.</Hints>
          ) : filtered.length === 0 ? (
            <Hints>Nothing matched “{query}”. Try a different word.</Hints>
          ) : (
            <ul className="mt-2 space-y-2">
              {filtered.map((item) => (
                <li key={item.id} className="rounded-2xl border border-line bg-paper/40 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink">{item.name}</p>
                      {item.offers && <p className="mt-0.5 text-xs text-muted">{item.offers}</p>}
                    </div>
                    <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete food resource ${item.name}`} onClick={() => removeResource(item.id)}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                    {item.location && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" aria-hidden="true" /> {item.location}</span>}
                    {item.hours && <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden="true" /> {item.hours}</span>}
                    {item.phone && (item.phone.replace(/[^\d+]/g, "").length >= 7
                      ? <a href={`tel:${item.phone}`} className="link inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" aria-hidden="true" /> {item.phone}</a>
                      : <span>{item.phone}</span>)}
                  </div>
                  {item.notes && <p className="mt-1.5 text-xs leading-relaxed text-muted">{item.notes}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Card className="p-5 sm:p-6 lg:col-span-5">
        <CardHeading label="Where to look" title="Ideas to check near you" icon={<Sparkles className="h-4 w-4" aria-hidden="true" />} />
        <ul className="mt-3 space-y-3">
          {FOOD_LOOK_FOR.map((item) => (
            <li key={item.title} className="rounded-2xl border border-line bg-paper/40 p-3.5">
              <p className="text-sm font-bold text-ink">{item.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.detail}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[11px] leading-relaxed text-muted">These are general ideas, not local listings. Hours and rules change, so check before you go.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link to="/food" className="btn-secondary btn-sm">Cheap meal plans</Link>
          <Link to="/campus-board" className="btn-secondary btn-sm">Campus board</Link>
        </div>
      </Card>
    </div>
  );
}

/* ======================== #85 CARE CARDS ============================= */

function CareCardsSection({ state, update, toast, copy }: SectionProps) {
  const [clinic, setClinic] = useState({ name: "", phone: "", address: "", hours: "", afterHours: "" });
  const [clinicError, setClinicError] = useState("");
  const [insurance, setInsurance] = useState<InsuranceInfo>(state.insurance);
  const [emergency, setEmergency] = useState(state.emergency);

  const addClinic = (event: React.FormEvent) => {
    event.preventDefault();
    const name = clinic.name.trim().slice(0, 100);
    if (!name) { setClinicError("Add a name for the clinic."); return; }
    if (state.clinics.length >= 20) { setClinicError("You have saved 20 clinics. Remove one before adding another."); return; }
    const entry: Clinic = {
      id: uid("clinic"),
      name,
      phone: clinic.phone.trim().slice(0, 40),
      address: clinic.address.trim().slice(0, 180),
      hours: clinic.hours.trim().slice(0, 120),
      afterHours: clinic.afterHours.trim().slice(0, 120),
    };
    update((current) => ({ ...current, clinics: [...current.clinics, entry] }));
    setClinic({ name: "", phone: "", address: "", hours: "", afterHours: "" });
    setClinicError("");
    toast("Clinic saved.", "success");
  };

  const removeClinic = (id: string) => {
    update((current) => ({ ...current, clinics: current.clinics.filter((item) => item.id !== id) }));
    toast("Clinic removed.", "info");
  };

  const saveInsurance = () => {
    update((current) => ({
      ...current,
      insurance: {
        provider: insurance.provider.trim().slice(0, 100),
        memberId: insurance.memberId.trim().slice(0, 60),
        groupNumber: insurance.groupNumber.trim().slice(0, 60),
        policyHolder: insurance.policyHolder.trim().slice(0, 100),
        phone: insurance.phone.trim().slice(0, 40),
        pharmacy: insurance.pharmacy.trim().slice(0, 120),
      },
    }));
    toast("Insurance info saved.", "success");
  };

  const saveEmergency = () => {
    update((current) => ({
      ...current,
      emergency: {
        name: emergency.name.trim().slice(0, 100),
        phone: emergency.phone.trim().slice(0, 40),
        relation: emergency.relation.trim().slice(0, 60),
      },
    }));
    toast("Emergency contact saved.", "success");
  };

  const copyKeyInfo = () => {
    const lines = [
      state.insurance.provider && `Insurance: ${state.insurance.provider}`,
      state.insurance.memberId && `Member ID: ${state.insurance.memberId}`,
      state.insurance.groupNumber && `Group: ${state.insurance.groupNumber}`,
      state.insurance.policyHolder && `Policy holder: ${state.insurance.policyHolder}`,
      state.insurance.phone && `Insurance phone: ${state.insurance.phone}`,
      state.insurance.pharmacy && `Pharmacy: ${state.insurance.pharmacy}`,
      state.emergency.name && `Emergency contact: ${state.emergency.name}${state.emergency.relation ? ` (${state.emergency.relation})` : ""}${state.emergency.phone ? ` · ${state.emergency.phone}` : ""}`,
    ].filter(Boolean);
    if (lines.length === 0) { toast("Save your insurance or emergency contact first.", "info"); return; }
    copy(lines.join("\n"), "Care card details copied. Only paste them where you intend to.");
  };

  return (
    <div className="space-y-5">
      <Card className="p-5 sm:p-6">
        <CardHeading
          label="Health clinic"
          title="Clinics and after-hours care"
          icon={<Stethoscope className="h-4 w-4" aria-hidden="true" />}
          action={<Pill tone="muted" className="shrink-0">{state.clinics.length} saved</Pill>}
        />
        <div className="mt-4 grid gap-5 lg:grid-cols-12">
          <form onSubmit={addClinic} className="space-y-3 lg:col-span-7" noValidate>
            {clinicError && <InlineNotice tone="danger">{clinicError}</InlineNotice>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Clinic name" htmlFor="clinic-name">
                <Input id="clinic-name" value={clinic.name} maxLength={100} onChange={(event) => { setClinic((current) => ({ ...current, name: event.target.value })); setClinicError(""); }} placeholder="e.g. Student Health Center" />
              </Field>
              <Field label="Phone" htmlFor="clinic-phone">
                <Input id="clinic-phone" value={clinic.phone} maxLength={40} onChange={(event) => setClinic((current) => ({ ...current, phone: event.target.value }))} placeholder="Phone number" />
              </Field>
              <Field label="Address or building" htmlFor="clinic-address">
                <Input id="clinic-address" value={clinic.address} maxLength={180} onChange={(event) => setClinic((current) => ({ ...current, address: event.target.value }))} placeholder="Building, room, or street" />
              </Field>
              <Field label="Hours" htmlFor="clinic-hours">
                <Input id="clinic-hours" value={clinic.hours} maxLength={120} onChange={(event) => setClinic((current) => ({ ...current, hours: event.target.value }))} placeholder="e.g. Mon–Fri 8–5" />
              </Field>
              <Field label="After-hours line" htmlFor="clinic-after" className="sm:col-span-2" optional>
                <Input id="clinic-after" value={clinic.afterHours} maxLength={120} onChange={(event) => setClinic((current) => ({ ...current, afterHours: event.target.value }))} placeholder="e.g. Nurse line: 555-0100" />
              </Field>
            </div>
            <Button type="submit" icon={<Plus className="h-4 w-4" />}>Save clinic</Button>
          </form>
          <div className="lg:col-span-5">
            <p className="text-xs font-bold text-ink">Saved clinics</p>
            {state.clinics.length === 0 ? (
              <Hints>No clinics saved yet. Add your student health center and one after-hours option.</Hints>
            ) : (
              <ul className="mt-2 space-y-2">
                {state.clinics.map((item) => (
                  <li key={item.id} className="rounded-2xl border border-line bg-paper/40 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-bold text-ink">{item.name}</p>
                      <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete clinic ${item.name}`} onClick={() => removeClinic(item.id)}>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    {item.phone && (
                      <a href={`tel:${item.phone}`} className="link mt-1 inline-flex items-center gap-1.5 text-xs"><Phone className="h-3.5 w-3.5" aria-hidden="true" /> {item.phone}</a>
                    )}
                    {item.address && <p className="mt-1 text-xs text-muted">{item.address}</p>}
                    {item.hours && <p className="mt-0.5 text-xs text-muted">Hours: {item.hours}</p>}
                    {item.afterHours && <p className="mt-0.5 text-xs text-muted">After hours: {item.afterHours}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5 sm:p-6">
          <CardHeading label="Insurance card" title="Your health insurance details" icon={<HeartPulse className="h-4 w-4" aria-hidden="true" />} />
          <p className="mt-2 text-xs leading-relaxed text-muted">Keep the details you need when you call a clinic or pharmacy. Stored in your encrypted account. Always use your official card for exact numbers.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Insurance provider" htmlFor="ins-provider">
              <Input id="ins-provider" value={insurance.provider} maxLength={100} onChange={(event) => setInsurance((current) => ({ ...current, provider: event.target.value }))} placeholder="e.g. Student plan" />
            </Field>
            <Field label="Member ID" htmlFor="ins-member">
              <Input id="ins-member" value={insurance.memberId} maxLength={60} onChange={(event) => setInsurance((current) => ({ ...current, memberId: event.target.value }))} placeholder="Member ID" />
            </Field>
            <Field label="Group number" htmlFor="ins-group">
              <Input id="ins-group" value={insurance.groupNumber} maxLength={60} onChange={(event) => setInsurance((current) => ({ ...current, groupNumber: event.target.value }))} placeholder="Group number" />
            </Field>
            <Field label="Policy holder" htmlFor="ins-holder">
              <Input id="ins-holder" value={insurance.policyHolder} maxLength={100} onChange={(event) => setInsurance((current) => ({ ...current, policyHolder: event.target.value }))} placeholder="Your name or a parent’s name" />
            </Field>
            <Field label="Insurance phone" htmlFor="ins-phone">
              <Input id="ins-phone" value={insurance.phone} maxLength={40} onChange={(event) => setInsurance((current) => ({ ...current, phone: event.target.value }))} placeholder="Member services phone" />
            </Field>
            <Field label="Pharmacy" htmlFor="ins-pharmacy">
              <Input id="ins-pharmacy" value={insurance.pharmacy} maxLength={120} onChange={(event) => setInsurance((current) => ({ ...current, pharmacy: event.target.value }))} placeholder="Pharmacy name or phone" />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button icon={<Check className="h-4 w-4" />} onClick={saveInsurance}>Save insurance info</Button>
            <Button variant="secondary" icon={<Copy className="h-4 w-4" />} onClick={copyKeyInfo}>Copy care card</Button>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <CardHeading label="Emergency contact" title="Who to call first" icon={<Phone className="h-4 w-4" aria-hidden="true" />} />
          <p className="mt-2 text-xs leading-relaxed text-muted">For the SOS card and quick action. You can also set a trusted contact in <Link to="/settings" className="link">Settings</Link>.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Name" htmlFor="em-name">
              <Input id="em-name" value={emergency.name} maxLength={100} onChange={(event) => setEmergency((current) => ({ ...current, name: event.target.value }))} placeholder="Name" />
            </Field>
            <Field label="Phone" htmlFor="em-phone">
              <Input id="em-phone" value={emergency.phone} maxLength={40} onChange={(event) => setEmergency((current) => ({ ...current, phone: event.target.value }))} placeholder="Phone number" />
            </Field>
            <Field label="Relationship" htmlFor="em-relation" className="sm:col-span-2" optional>
              <Input id="em-relation" value={emergency.relation} maxLength={60} onChange={(event) => setEmergency((current) => ({ ...current, relation: event.target.value }))} placeholder="e.g. Mom, roommate, best friend" />
            </Field>
          </div>
          <Button className="mt-3" icon={<Check className="h-4 w-4" />} onClick={saveEmergency}>Save emergency contact</Button>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">Saved here for your own use. Blue Book does not call or message anyone for you.</p>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">Find more campus services on the <Link to="/campus-board" className="link">Campus board</Link>.</p>
        </Card>
      </div>
    </div>
  );
}

/* ======================== #87 HOMESICK TIPS ========================== */

function HomesickSection() {
  const [index, setIndex] = useState(0);
  const tip = HOMESICK_TIPS[index % HOMESICK_TIPS.length];
  const next = () => setIndex((value) => (value + 1) % HOMESICK_TIPS.length);

  return (
    <Card className="p-5 sm:p-6">
      <CardHeading
        label="Homesickness"
        title="A small tip for missing home"
        icon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
        action={<Pill tone="muted" className="shrink-0">Tip {index + 1} of {HOMESICK_TIPS.length}</Pill>}
      />
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-base font-bold text-ink">{tip.title}</p>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{tip.body}</p>
        </div>
        <Button variant="secondary" icon={<RefreshCw className="h-4 w-4" aria-hidden="true" />} onClick={next} className="shrink-0">Next tip</Button>
      </div>
      <p className="mt-4 border-t border-line pt-3 text-[11px] leading-relaxed text-muted">
        Missing home is normal, especially in the first weeks or around breaks. If sadness makes it hard to eat, sleep, or go to class for more than a couple of weeks, talk with a counselor or doctor. <Link to="/daily" className="link">Set a call-home reminder on Daily life</Link>.
      </p>
    </Card>
  );
}

/* ===================== #88 JOIN ONE THING ============================ */

function JoinSection({ state, update, toast }: SectionProps) {
  const weekKey = weekStartKey();
  const todayKey = dateKeyLocal();
  const [offset, setOffset] = useState(0);
  const [draft, setDraft] = useState({ name: "", category: "", link: "" });
  const [error, setError] = useState("");
  const suggestion = useMemo(() => suggestJoinIdea(state.join.ideas, weekKey, offset), [state.join.ideas, weekKey, offset]);
  const doneThisWeek = joinDoneThisWeek(state.join.ideas, weekKey);
  const doneIds = new Set(doneThisWeek.map((idea) => idea.id));

  const markDone = (idea: JoinIdea) => {
    update((current) => ({
      ...current,
      join: {
        ideas: current.join.ideas.map((item) =>
          item.id === idea.id
            ? { ...item, doneWeek: weekKey, triedCount: item.triedCount + 1, lastTriedAt: todayKey }
            : item,
        ),
      },
    }));
    toast(`“${idea.name}” marked done for this week.`, "success");
  };

  const addIdea = (event: React.FormEvent) => {
    event.preventDefault();
    const name = draft.name.trim().slice(0, 100);
    if (!name) { setError("Add a name for the thing you want to try."); return; }
    if (state.join.ideas.length >= 100) { setError("You have 100 ideas saved. Remove one before adding another."); return; }
    const idea: JoinIdea = {
      id: uid("join"),
      name,
      category: draft.category.trim().slice(0, 40) || "Other",
      link: draft.link.trim().slice(0, 300),
      doneWeek: "",
      triedCount: 0,
      lastTriedAt: "",
    };
    update((current) => ({ ...current, join: { ideas: [...current.join.ideas, idea] } }));
    setDraft({ name: "", category: "", link: "" });
    setError("");
    toast("Idea added.", "success");
  };

  const removeIdea = (id: string) => {
    update((current) => ({ ...current, join: { ideas: current.join.ideas.filter((item) => item.id !== id) } }));
    toast("Idea removed.", "info");
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <Card className="p-5 sm:p-6 lg:col-span-7">
        <CardHeading
          label="Join one thing this week"
          title="One small way to feel more at home on campus"
          icon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
          action={<Pill tone={doneThisWeek.length > 0 ? "success" : "muted"} className="shrink-0">{doneThisWeek.length} done this week</Pill>}
        />
        <p className="mt-2 text-xs leading-relaxed text-muted">Pick one idea for this week. Done resets each Monday. This is your own nudge list. Blue Book does not sign you up for anything.</p>
        {suggestion ? (
          <div className="mt-4 rounded-2xl border border-primary/25 bg-primary/[0.05] p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-primary">Your idea for this week</p>
            <p className="mt-1 text-lg font-bold leading-snug text-ink">{suggestion.name}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
              <Pill tone="muted">{suggestion.category}</Pill>
              {suggestion.triedCount > 0 && <span>Tried {suggestion.triedCount} time{suggestion.triedCount === 1 ? "" : "s"} before</span>}
              {suggestion.link && (
                <a href={suggestion.link} target="_blank" rel="noreferrer noopener" className="link">Open link</a>
              )}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={() => markDone(suggestion)}>Done this week</Button>
              <Button size="sm" variant="secondary" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => setOffset((value) => value + 1)}>Another idea</Button>
            </div>
          </div>
        ) : (
          <Hints>
            {state.join.ideas.length === 0
              ? "Your list is empty. Add one idea below to get a weekly suggestion."
              : "You marked every idea done this week. Nice. Come back Monday for a new pick, or add another idea below."}
          </Hints>
        )}

        <div className="mt-4">
          <p className="text-xs font-bold text-ink">All ideas</p>
          {state.join.ideas.length === 0 ? (
            <p className="mt-2 text-xs text-muted">No ideas yet.</p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {state.join.ideas.map((idea) => (
                <li key={idea.id} className="flex items-center gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2">
                  <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border", doneIds.has(idea.id) ? "border-success bg-success/15 text-success" : "border-line bg-surface text-muted")} aria-hidden="true">
                    {doneIds.has(idea.id) ? <Check className="h-3.5 w-3.5" /> : <Sparkles className="h-3 w-3" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{idea.name}</p>
                    <p className="text-[11px] text-muted">
                      {idea.category}
                      {doneIds.has(idea.id) ? " · Done this week" : idea.triedCount > 0 ? ` · Tried ${idea.triedCount} time${idea.triedCount === 1 ? "" : "s"}` : " · Not tried yet"}
                    </p>
                  </div>
                  {!doneIds.has(idea.id) && (
                    <Button size="sm" variant="ghost" onClick={() => markDone(idea)} aria-label={`Mark ${idea.name} done this week`}>Done</Button>
                  )}
                  <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete idea ${idea.name}`} onClick={() => removeIdea(idea.id)}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Card className="p-5 sm:p-6 lg:col-span-5">
        <CardHeading label="Add an idea" title="What could you try?" icon={<Plus className="h-4 w-4" aria-hidden="true" />} />
        <form onSubmit={addIdea} className="mt-3 space-y-3" noValidate>
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <Field label="Idea" htmlFor="join-name">
            <Input id="join-name" value={draft.name} maxLength={100} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setError(""); }} placeholder="e.g. Try the climbing club" />
          </Field>
          <Field label="Category" htmlFor="join-category" optional>
            <Input id="join-category" value={draft.category} maxLength={40} onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))} placeholder="e.g. Clubs, Sports, Study" />
          </Field>
          <Field label="Link or contact" htmlFor="join-link" optional>
            <Input id="join-link" value={draft.link} maxLength={300} onChange={(event) => setDraft((current) => ({ ...current, link: event.target.value }))} placeholder="https://… or a contact name" />
          </Field>
          <Button type="submit" icon={<Plus className="h-4 w-4" />}>Add idea</Button>
        </form>
        <p className="mt-3 text-[11px] leading-relaxed text-muted">Trying one thing is enough. You do not have to join anything long-term. The <Link to="/campus-board" className="link">Campus board</Link> has club ideas too.</p>
      </Card>
    </div>
  );
}

/* ======================== #89 NIGHT-OUT SAFETY ======================= */

function SafetySection({ state, update, toast, copy }: SectionProps) {
  const safety = state.safety;
  const nowMs = useNow(1000).getTime();
  const todayKey = dateKeyLocal();
  const status = safetyStatus(safety, nowMs);
  const [draft, setDraft] = useState({
    buddyName: safety.buddyName,
    buddyPhone: safety.buddyPhone,
    destination: safety.destination,
    returnTime: "",
  });
  const [error, setError] = useState("");

  const setCheck = (id: string, next: boolean) => {
    update((current) => ({ ...current, safety: { ...current.safety, checklist: { ...current.safety.checklist, [id]: next } } }));
  };

  const startCheckIn = (event: React.FormEvent) => {
    event.preventDefault();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.returnTime)) {
      setError("Choose the time you expect to be back.");
      return;
    }
    const until = nextOccurrence(draft.returnTime, new Date());
    if (!until) { setError("Choose a valid return time."); return; }
    const checklist = Object.fromEntries(NIGHT_OUT_CHECKS.map((item) => [item.id, false])) as Record<string, boolean>;
    update((current) => ({
      ...current,
      safety: {
        ...current.safety,
        buddyName: draft.buddyName.trim().slice(0, 80),
        buddyPhone: draft.buddyPhone.trim().slice(0, 40),
        destination: draft.destination.trim().slice(0, 140),
        until,
        active: true,
        startedAt: new Date().toISOString(),
        checklist,
      },
    }));
    setError("");
    toast("Check-in started. Message a friend and keep this page open.", "success");
  };

  const extend = (minutes: number) => {
    const base = Math.max(nowMs, Date.parse(safety.until) || nowMs);
    const next = new Date(base + minutes * 60_000).toISOString();
    update((current) => ({ ...current, safety: { ...current.safety, until: next } }));
    toast(`Return time moved by ${minutes} minutes.`, "info");
  };

  const arriveHome = () => {
    const returnedAt = new Date().toISOString();
    const late = minutesLate(safety.until, returnedAt);
    update((current) => ({
      ...current,
      safety: {
        ...current.safety,
        active: false,
        until: "",
        startedAt: "",
        logs: [
          { id: uid("checkin"), destination: current.safety.destination, date: todayKey, returnedAt, minutesLate: late },
          ...current.safety.logs,
        ].slice(0, 50),
      },
    }));
    toast("Welcome home. Check-in closed.", "success");
  };

  const removeLog = (id: string) => {
    update((current) => ({ ...current, safety: { ...current.safety, logs: current.safety.logs.filter((item) => item.id !== id) } }));
    toast("Check-in removed from history.", "info");
  };

  const messageInput = safety.active
    ? { buddyName: safety.buddyName, destination: safety.destination, until: safety.until }
    : { buddyName: draft.buddyName, destination: draft.destination, until: draft.returnTime ? nextOccurrence(draft.returnTime, new Date()) : "" };
  const message = safetyMessage(messageInput);

  const untilMs = Date.parse(safety.until);
  const lateMs = status === "overdue" ? nowMs - untilMs : 0;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <Card className="p-5 sm:p-6 lg:col-span-7">
        <CardHeading label="Night-out safety check" title="Tell a friend when you expect to be home" icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />} />
        <p className="mt-2 text-xs leading-relaxed text-muted">Blue Book does not track your location or send messages for you. Copy the message and send it to a friend. Keep this page open for the timer. If you reload, the timer picks up from the saved return time.</p>

        {safety.active ? (
          <div className={cn("mt-4 rounded-2xl border p-4", status === "overdue" ? "border-danger/35 bg-danger/[0.06]" : "border-primary/25 bg-primary/[0.05]")} role="status" aria-live="polite">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Check-in active</p>
                <p className="mt-0.5 text-sm font-bold text-ink">{safety.destination || "Night out"}</p>
                <p className="mt-0.5 text-xs text-muted">
                  Expected back at {Number.isFinite(untilMs) ? formatTime(new Date(untilMs)) : "—"}{safety.buddyName ? ` · checking in with ${safety.buddyName}` : ""}
                </p>
              </div>
              <Pill tone={status === "overdue" ? "danger" : "primary"}>{status === "overdue" ? "Overdue" : "On the way"}</Pill>
            </div>
            <p className={cn("mt-3 font-display text-4xl leading-none", status === "overdue" ? "text-danger" : "text-ink")}>
              {status === "overdue" ? `Overdue by ${countdownLabel(lateMs)}` : `${countdownLabel(untilMs - nowMs)} left`}
            </p>
            {status === "overdue" && (
              <p className="mt-2 text-xs leading-relaxed text-muted">Let your buddy know you are okay, or send your location. If you feel unsafe, call 911.</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={arriveHome}>I’m home</Button>
              <Button size="sm" variant="secondary" onClick={() => extend(15)}>Still out +15 min</Button>
              {safety.buddyPhone && <a href={`tel:${safety.buddyPhone}`} className="btn-secondary btn-sm">Call {safety.buddyName || "buddy"}</a>}
            </div>
          </div>
        ) : (
          <form onSubmit={startCheckIn} className="mt-4 space-y-3" noValidate>
            {error && <InlineNotice tone="danger">{error}</InlineNotice>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Buddy’s name" htmlFor="safe-buddy">
                <Input id="safe-buddy" value={draft.buddyName} maxLength={80} onChange={(event) => setDraft((current) => ({ ...current, buddyName: event.target.value }))} placeholder="e.g. Sam" />
              </Field>
              <Field label="Buddy’s phone" htmlFor="safe-phone" optional>
                <Input id="safe-phone" value={draft.buddyPhone} maxLength={40} onChange={(event) => setDraft((current) => ({ ...current, buddyPhone: event.target.value }))} placeholder="Phone number" />
              </Field>
              <Field label="Where are you going?" htmlFor="safe-destination" optional>
                <Input id="safe-destination" value={draft.destination} maxLength={140} onChange={(event) => setDraft((current) => ({ ...current, destination: event.target.value }))} placeholder="e.g. A party at the union" />
              </Field>
              <Field label="Expected back" htmlFor="safe-return">
                <Input id="safe-return" type="time" value={draft.returnTime} onChange={(event) => { setDraft((current) => ({ ...current, returnTime: event.target.value })); setError(""); }} />
              </Field>
            </div>
            <p className="text-[11px] leading-relaxed text-muted">If that time has already passed today, Blue Book treats it as tomorrow. Set a time at or after now for tonight.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" icon={<Clock className="h-4 w-4" />}>Start check-in</Button>
              <Button variant="secondary" icon={<Copy className="h-4 w-4" />} onClick={() => copy(message, "Message copied. Send it to your buddy before you go.")}>Copy message for buddy</Button>
            </div>
          </form>
        )}

        <div className="mt-4 rounded-2xl border border-line bg-paper/40 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-ink">Before you go</p>
            <span className="text-[11px] text-muted">{NIGHT_OUT_CHECKS.filter((item) => safety.checklist[item.id]).length} of {NIGHT_OUT_CHECKS.length} checked</span>
          </div>
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {NIGHT_OUT_CHECKS.map((item) => (
              <li key={item.id}>
                <Checkbox label={<span className={cn(safety.checklist[item.id] && "text-muted line-through")}>{item.label}</span>} checked={Boolean(safety.checklist[item.id])} onChange={(event) => setCheck(item.id, event.target.checked)} />
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/30 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Message preview</p>
            <Button variant="ghost" size="sm" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copy(message, "Message copied.")}>Copy</Button>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-ink">{message}</p>
        </div>
      </Card>

      <div className="space-y-5 lg:col-span-5">
        <Card className="p-5 sm:p-6">
          <CardHeading label="Check-in history" title="Recent nights" icon={<Clock className="h-4 w-4" aria-hidden="true" />} />
          {safety.logs.length === 0 ? (
            <Hints>No check-ins yet. Start one before your next night out and it will show up here when you tap “I’m home”.</Hints>
          ) : (
            <ul className="mt-2 divide-y divide-line/70 rounded-2xl border border-line">
              {safety.logs.slice(0, 10).map((log) => (
                <li key={log.id} className="flex items-start gap-2 px-3.5 py-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-success/10 text-success"><Check className="h-3.5 w-3.5" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{log.destination || "Night out"}</p>
                    <p className="text-[11px] text-muted">
                      Home {formatTime(log.returnedAt)} · {formatDate(`${log.date}T12:00:00`, { weekday: "short" })}
                      {log.minutesLate > 0 ? ` · ${log.minutesLate} min past the plan` : " · on time"}
                    </p>
                  </div>
                  <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete check-in ${log.destination || "night out"} on ${log.date}`} onClick={() => removeLog(log.id)}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted">If you ever feel unsafe, call 911. You can also use the walk-home timer on the <Link to="/campus-board" className="link">Campus board</Link>.</p>
        </Card>

        <Card className="p-5 sm:p-6">
          <CardHeading label="Quick numbers" title="Keep these close" icon={<Phone className="h-4 w-4" aria-hidden="true" />} />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <a href="tel:911" className="btn-secondary justify-center">Call 911</a>
            <a href="tel:988" className="btn-secondary justify-center">Call 988</a>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">In the U.S. or Canada, call or text 988 for the Suicide &amp; Crisis Lifeline. If you are in immediate danger, call 911.</p>
          {state.emergency.phone && (
            <p className="mt-2 text-xs text-muted">Emergency contact: <a href={`tel:${state.emergency.phone}`} className="link">{state.emergency.name || state.emergency.phone}</a></p>
          )}
        </Card>
      </div>
    </div>
  );
}
