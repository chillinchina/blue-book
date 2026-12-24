import React, { useMemo, useState } from "react";
import { BedDouble, Check, Clock, Moon, Pencil, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import { dateKeyLocal, dateKeyToDay } from "../lib/collegeTools";
import { computeSleepHours, sleepQualityLabel, sleepSummary, type SleepEntry } from "../lib/sleep";
import { Button, Card, ConfirmDialog, ErrorState, Field, InlineNotice, Input, LoadingState, MiniBars, PageHeader, Pill } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatDate, uid } from "../lib/utils";

type SleepState = { goalHours: number; entries: SleepEntry[] };

const GOAL_OPTIONS = [6, 6.5, 7, 7.5, 8, 8.5, 9, 10];
const MAX_SLEEP_ENTRIES = 400;
const QUALITY_OPTIONS = [
  { value: 5, label: "Great" },
  { value: 4, label: "Good" },
  { value: 3, label: "Okay" },
  { value: 2, label: "Rough" },
  { value: 1, label: "Very rough" },
];

function initialState(): SleepState {
  return { goalHours: 8, entries: [] };
}

function normalizeSleepState(raw: unknown): SleepState {
  if (!raw || typeof raw !== "object") return initialState();
  const value = raw as { goalHours?: unknown; entries?: unknown };
  const entries: SleepEntry[] = Array.isArray(value.entries)
    ? value.entries
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
          const bedtime = String(item.bedtime ?? "").slice(0, 5);
          const wakeTime = String(item.wakeTime ?? "").slice(0, 5);
          const hours = computeSleepHours(bedtime, wakeTime);
          return {
            id: String(item.id ?? uid("sleep")),
            date: typeof item.date === "string" && dateKeyToDay(item.date) !== null ? item.date : dateKeyLocal(),
            bedtime,
            wakeTime,
            hours,
            quality: Math.min(5, Math.max(1, Math.round(Number(item.quality) || 3))),
            note: String(item.note ?? "").trim().slice(0, 200),
          };
        })
        .filter((entry) => entry.hours > 0)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, MAX_SLEEP_ENTRIES)
    : [];
  const goal = Number(value.goalHours);
  return { goalHours: GOAL_OPTIONS.includes(goal) ? goal : 8, entries };
}

function formatHours(hours: number): string {
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function dateLong(date: string): string {
  return formatDate(`${date}T12:00:00`, { weekday: "long" });
}

export default function SleepPage() {
  useDocumentTitle("Sleep log");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("sleep", normalizeSleepState, initialState);
  const [draft, setDraft] = useState(() => ({ date: dateKeyLocal(), bedtime: "23:30", wakeTime: "07:30", quality: "4", note: "" }));
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SleepEntry | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const todayKey = dateKeyLocal();
  const summary = useMemo(() => sleepSummary(state.entries, todayKey, state.goalHours), [state.entries, state.goalHours, todayKey]);
  const previewHours = computeSleepHours(draft.bedtime, draft.wakeTime);
  const recent = useMemo(() => [...state.entries].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30), [state.entries]);

  const resetForm = () => {
    setDraft({ date: todayKey, bedtime: "23:30", wakeTime: "07:30", quality: "4", note: "" });
    setEditingId(null);
    setFormError("");
  };

  const pickDate = (date: string) => {
    setDraft((current) => ({ ...current, date }));
    setFormError("");
    const existing = state.entries.find((entry) => entry.date === date);
    if (existing) {
      setDraft({ date, bedtime: existing.bedtime, wakeTime: existing.wakeTime, quality: String(existing.quality), note: existing.note });
      setEditingId(existing.id);
    } else {
      setEditingId(null);
    }
  };

  const saveEntry = (event: React.FormEvent) => {
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date) || dateKeyToDay(draft.date) === null) { setFormError("Choose a valid date."); return; }
    if (draft.date > todayKey) { setFormError("You cannot log sleep for a future date. Pick today or earlier."); return; }
    const hours = computeSleepHours(draft.bedtime, draft.wakeTime);
    if (hours <= 0) { setFormError("Enter a bedtime and wake time that give at least a few minutes of sleep."); return; }
    if (hours > 18) { setFormError("That is more than 18 hours. Check the bedtime and wake time."); return; }
    const quality = Math.min(5, Math.max(1, Math.round(Number(draft.quality) || 3)));
    const existing = state.entries.find((entry) => entry.date === draft.date);
    if (!existing && state.entries.length >= MAX_SLEEP_ENTRIES) { setFormError(`You have ${MAX_SLEEP_ENTRIES} nights saved. Delete an older night before adding another.`); return; }
    const entry: SleepEntry = {
      id: existing?.id ?? uid("sleep"), date: draft.date, bedtime: draft.bedtime, wakeTime: draft.wakeTime,
      hours, quality, note: draft.note.trim().slice(0, 200),
    };
    update((current) => ({
      ...current,
      entries: [entry, ...current.entries.filter((item) => item.date !== draft.date)].sort((a, b) => b.date.localeCompare(a.date)),
    }));
    toast(existing ? `Sleep for ${dateLong(draft.date)} updated.` : `Sleep for ${dateLong(draft.date)} saved.`, "success");
    resetForm();
  };

  const loadEntry = (entry: SleepEntry) => {
    setDraft({ date: entry.date, bedtime: entry.bedtime, wakeTime: entry.wakeTime, quality: String(entry.quality), note: entry.note });
    setEditingId(entry.id);
    setFormError("");
    document.getElementById("sleep-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    update((current) => ({ ...current, entries: current.entries.filter((entry) => entry.id !== deleteTarget.id) }));
    if (editingId === deleteTarget.id) resetForm();
    toast("Sleep entry removed.", "info");
    setDeleteTarget(null);
  };

  const updateGoal = (next: string) => {
    const goal = Number(next);
    if (!GOAL_OPTIONS.includes(goal)) return;
    update((current) => ({ ...current, goalHours: goal }));
    toast(`Sleep goal set to ${formatHours(goal)}.`, "success");
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Sleep log." />
        <LoadingState rows={3} label="Loading your sleep log" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Sleep log." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Daily"
        title="Sleep log."
        description="Log when you went to bed and when you woke up. See your average over the last 7 days and how often you reach your goal. Keep it simple. This is a personal log, not medical advice."
        actions={<SaveStatus saving={saving} error={saveError} />}
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <div className="mb-5 grid gap-4 lg:grid-cols-12">
        <section className="card-ink flex flex-col justify-between p-5 sm:p-6 lg:col-span-5" aria-labelledby="sleep-week-title">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full border-[22px] border-[#ffe45c]/90" aria-hidden="true" />
          <div className="relative z-10">
            <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]"><Moon className="h-3.5 w-3.5" aria-hidden="true" /> Last 7 nights</p>
            <h2 id="sleep-week-title" className="mt-2 font-display text-5xl leading-none text-white sm:text-6xl">
              {summary.averageHours === null ? "No nights yet" : formatHours(summary.averageHours)}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-white/70">
              {summary.averageHours === null
                ? "Log last night's sleep to start your weekly average."
                : `Average across ${summary.nightsLogged} logged night${summary.nightsLogged === 1 ? "" : "s"}. You reached your goal on ${summary.nightsAtGoal} of them.`}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-white/10 pt-4">
              <label htmlFor="sleep-goal" className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/55">Nightly goal</label>
              <select id="sleep-goal" value={state.goalHours} onChange={(event) => updateGoal(event.target.value)} className="h-9 rounded-xl border border-white/20 bg-white/10 px-3 text-sm font-semibold text-white focus:border-[#ffe45c] focus:outline-none">
                {GOAL_OPTIONS.map((hours) => <option key={hours} value={hours} className="text-ink">{formatHours(hours)}</option>)}
              </select>
            </div>
          </div>
          <div className="relative z-10 mt-5 grid grid-cols-2 gap-3 border-t border-white/10 pt-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/45">Average quality</p>
              <p className="mt-1 font-display text-3xl leading-none text-white">{summary.averageQuality === null ? "—" : `${summary.averageQuality.toFixed(1)}/5`}</p>
              <p className="mt-1 text-[11px] text-white/50">{summary.averageQuality === null ? "No ratings yet" : sleepQualityLabel(Math.round(summary.averageQuality))}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/45">Nights at goal</p>
              <p className="mt-1 font-display text-3xl leading-none text-white">{summary.nightsAtGoal}<span className="ml-1 font-sans text-xs font-semibold text-white/50">/ {summary.nightsLogged || 0}</span></p>
              <p className="mt-1 text-[11px] text-white/50">Goal is {formatHours(state.goalHours)}</p>
            </div>
          </div>
        </section>

        <Card id="sleep-form" className="p-5 sm:p-6 lg:col-span-7">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="section-label">{editingId ? "Edit a night" : "Log last night"}</p>
              <h2 className="mt-1 text-[15px] font-bold text-ink">{editingId ? "Update this night's sleep" : "How did you sleep?"}</h2>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><BedDouble className="h-4 w-4" aria-hidden="true" /></span>
          </div>
          <form onSubmit={saveEntry} className="mt-4 space-y-4" noValidate>
            {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Date you woke up" htmlFor="sleep-date">
                <Input id="sleep-date" type="date" value={draft.date} max={todayKey} onChange={(event) => pickDate(event.target.value)} />
              </Field>
              <Field label="Bedtime" htmlFor="sleep-bedtime">
                <Input id="sleep-bedtime" type="time" value={draft.bedtime} onChange={(event) => { setDraft((current) => ({ ...current, bedtime: event.target.value })); setFormError(""); }} />
              </Field>
              <Field label="Wake time" htmlFor="sleep-wake">
                <Input id="sleep-wake" type="time" value={draft.wakeTime} onChange={(event) => { setDraft((current) => ({ ...current, wakeTime: event.target.value })); setFormError(""); }} />
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-paper/60 px-4 py-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Sleep time</p>
                <p className="mt-0.5 font-display text-3xl leading-none text-ink">{previewHours > 0 ? formatHours(previewHours) : "—"}</p>
              </div>
              <p className="max-w-xs text-[11px] leading-relaxed text-muted">Blue Book works out the hours across midnight. If the date already has a night logged, saving replaces it.</p>
            </div>
            <Field label="How rested do you feel?">
              <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="How rested do you feel?">
                {QUALITY_OPTIONS.slice().reverse().map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={Number(draft.quality) === option.value}
                    onClick={() => setDraft((current) => ({ ...current, quality: String(option.value) }))}
                    className={cn(
                      "rounded-xl border px-2 py-2.5 text-xs font-bold transition",
                      Number(draft.quality) === option.value
                        ? option.value >= 4 ? "border-success bg-success/15 text-success" : option.value === 3 ? "border-warning bg-warning/15 text-ink" : "border-coral bg-coral/15 text-coral"
                        : "border-line bg-paper/50 text-muted hover:border-primary/35 hover:text-ink",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Note" htmlFor="sleep-note" optional>
              <Input id="sleep-note" value={draft.note} onChange={(event) => setDraft((current) => ({ ...current, note: event.target.value }))} placeholder="e.g. Stayed up for a paper, woke up once, felt great after a walk…" maxLength={200} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" icon={<Check className="h-4 w-4" />}>{editingId ? "Save changes" : "Save sleep"}</Button>
              {editingId && <Button variant="secondary" onClick={resetForm}>Cancel edit</Button>}
            </div>
          </form>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <Card className="p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="section-label">Sleep this week</p>
              <h2 className="mt-1 text-[15px] font-bold text-ink">Hours per night</h2>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Clock className="h-4 w-4" aria-hidden="true" /></span>
          </div>
          {summary.nightsLogged === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-7 text-center">
              <p className="text-sm font-semibold text-ink">No nights logged in the last 7 days</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Add last night's sleep above and your week will appear here.</p>
            </div>
          ) : (
            <>
              <div className="mt-4">
                <MiniBars data={summary.chart.map((day, index) => ({ label: day.label, value: day.value }))} tone="primary" height={84} formatValue={(value) => `${value}h`} />
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-muted">Bars show the last 7 days ending today. A bar is empty when no sleep was logged for that night.</p>
              <details className="mt-2 text-xs text-muted">
                <summary className="cursor-pointer font-semibold text-ink">Show exact hours</summary>
                <ul className="mt-2 space-y-1">
                  {summary.chart.map((day, index) => (
                    <li key={index} className="flex justify-between"><span>Day {index + 1}</span><span className="font-semibold tabular-nums">{day.value ? `${day.value}h` : "No log"}</span></li>
                  ))}
                </ul>
              </details>
            </>
          )}
          <InlineNotice tone="mock" className="mt-4">A simple sleep log, not medical advice. If sleep problems keep going, talk with a health professional or your campus health center.</InlineNotice>
        </Card>

        <Card className="overflow-hidden lg:col-span-7">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Recent nights</h2>
              <p className="mt-0.5 text-xs text-muted">{state.entries.length} night{state.entries.length === 1 ? "" : "s"} logged. Showing up to 30.</p>
            </div>
            {editingId && <Pill tone="primary">Editing {formatDate(`${draft.date}T12:00:00`)}</Pill>}
          </div>
          {recent.length === 0 ? (
            <div className="px-4 py-10 text-center sm:px-5">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-paper text-primary"><Moon className="h-5 w-5" aria-hidden="true" /></span>
              <p className="mt-3 text-sm font-semibold text-ink">No nights logged yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Add last night's sleep in the form above. One night is enough to start.</p>
            </div>
          ) : (
            <ul className="divide-y divide-line/70">
              {recent.map((entry) => (
                <li key={entry.id} className={cn("flex items-start gap-3 px-4 py-3.5 sm:px-5", editingId === entry.id && "bg-primary/[0.04]")}>
                  <div className="w-14 shrink-0 text-center">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted">{formatDate(`${entry.date}T12:00:00`, { weekday: "short" })}</p>
                    <p className="font-display text-2xl leading-none text-ink">{Number(entry.date.slice(8))}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="text-sm font-bold text-ink">{formatHours(entry.hours)}</p>
                      <Pill tone={entry.hours >= state.goalHours ? "success" : entry.hours >= state.goalHours - 1 ? "lemon" : "muted"} className="!py-0.5 !text-[10px]">{sleepQualityLabel(entry.quality)}</Pill>
                      <span className="text-xs text-muted">{entry.bedtime} → {entry.wakeTime}</span>
                    </div>
                    {entry.note && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{entry.note}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit sleep for ${formatDate(`${entry.date}T12:00:00`)}`} title="Edit this night" onClick={() => loadEntry(entry)}><Pencil className="h-3.5 w-3.5" /></button>
                    <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete sleep for ${formatDate(`${entry.date}T12:00:00`)}`} title="Delete entry" onClick={() => setDeleteTarget(entry)}><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title="Delete this sleep entry?" confirmLabel="Delete entry">
        <p>{deleteTarget ? `${formatHours(deleteTarget.hours)} on ${formatDate(`${deleteTarget.date}T12:00:00`, { weekday: "long" })} will be removed.` : ""} This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}
