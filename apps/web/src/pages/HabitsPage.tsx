import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Check, Flame, Pencil, Plus, Repeat, Sparkles, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import { addDaysToKey, countInWeek, dateKeyLocal, habitStreak, weekStartKey } from "../lib/collegeTools";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, ProgressBar, Select } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatDate, uid } from "../lib/utils";

type Habit = {
  id: string;
  name: string;
  emoji: string;
  targetPerWeek: number;
  createdAt: string;
};

type HabitState = {
  habits: Habit[];
  log: Record<string, string[]>;
};

const EMOJI_OPTIONS = ["🧹", "🛏️", "💧", "📚", "🏃", "🌙", "🥗", "🧺", "💊", "🧘", "📝", "✅"];

function makeDefaultHabits(): Habit[] {
  const createdAt = new Date().toISOString();
  return [
    { id: "habit-clean-room", name: "Clean room for 10 min", emoji: "🧹", targetPerWeek: 5, createdAt },
    { id: "habit-make-bed", name: "Make the bed", emoji: "🛏️", targetPerWeek: 7, createdAt },
    { id: "habit-water", name: "Drink water", emoji: "💧", targetPerWeek: 7, createdAt },
    { id: "habit-study", name: "Study 25 min", emoji: "📚", targetPerWeek: 5, createdAt },
    { id: "habit-move", name: "Move your body", emoji: "🏃", targetPerWeek: 4, createdAt },
    { id: "habit-sleep", name: "Lights out by midnight", emoji: "🌙", targetPerWeek: 5, createdAt },
  ];
}

function initialState(): HabitState {
  return { habits: makeDefaultHabits(), log: {} };
}

function normalizeHabitState(raw: unknown): HabitState {
  if (!raw || typeof raw !== "object") return initialState();
  const value = raw as { habits?: unknown; log?: unknown };
  const habits: Habit[] = Array.isArray(value.habits)
    ? value.habits
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          id: String(item.id ?? uid("habit")),
          name: String(item.name ?? "").trim().slice(0, 80),
          emoji: String(item.emoji ?? "✅").slice(0, 8) || "✅",
          targetPerWeek: Math.min(7, Math.max(1, Math.round(Number(item.targetPerWeek) || 7))),
          createdAt: String(item.createdAt ?? new Date().toISOString()),
        }))
        .filter((item) => item.name.length > 0)
        .slice(0, 30)
    : [];
  const ids = new Set(habits.map((habit) => habit.id));
  const log: Record<string, string[]> = {};
  if (value.log && typeof value.log === "object") {
    for (const [day, checked] of Object.entries(value.log as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Array.isArray(checked)) continue;
      const clean = Array.from(new Set(checked.map(String).filter((id) => ids.has(id))));
      if (clean.length > 0) log[day] = clean;
    }
  }
  return { habits, log };
}

function dayLabel(dayKey: string, long = false): string {
  const date = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(date.getTime())) return dayKey;
  return long ? date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }) : date.toLocaleDateString("en-US", { weekday: "narrow" });
}

export default function HabitsPage() {
  useDocumentTitle("Habits & routines");
  const { toast } = useApp();
  const [searchParams] = useSearchParams();
  const pick = (searchParams.get("pick") ?? "").toLowerCase();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("habits", normalizeHabitState, initialState);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Habit | null>(null);
  const [draft, setDraft] = useState({ name: "", emoji: "✅", targetPerWeek: "7" });
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Habit | null>(null);

  const now = new Date();
  const todayKey = dateKeyLocal(now);
  const weekStart = weekStartKey(now);
  const weekDays = Array.from({ length: 7 }, (_, index) => addDaysToKey(weekStart, index));

  const stats = useMemo(() => {
    const doneToday = state.habits.filter((habit) => (state.log[todayKey] ?? []).includes(habit.id)).length;
    const weekChecks = state.habits.reduce((sum, habit) => {
      const dates = Object.keys(state.log).filter((day) => state.log[day]?.includes(habit.id));
      return sum + countInWeek(dates, weekStart);
    }, 0);
    const weekGoal = state.habits.reduce((sum, habit) => sum + habit.targetPerWeek, 0);
    const bestStreak = state.habits.reduce((best, habit) => {
      const dates = Object.keys(state.log).filter((day) => state.log[day]?.includes(habit.id));
      return Math.max(best, habitStreak(dates, todayKey));
    }, 0);
    return { doneToday, weekChecks, weekGoal, bestStreak };
  }, [state, todayKey, weekStart]);

  const openAdd = () => {
    setEditing(null);
    setDraft({ name: "", emoji: "✅", targetPerWeek: "7" });
    setFormError("");
    setModalOpen(true);
  };

  const openEdit = (habit: Habit) => {
    setEditing(habit);
    setDraft({ name: habit.name, emoji: habit.emoji, targetPerWeek: String(habit.targetPerWeek) });
    setFormError("");
    setModalOpen(true);
  };

  const saveHabit = () => {
    const name = draft.name.trim();
    if (name.length < 2) {
      setFormError("Give the habit a name with at least 2 characters.");
      return;
    }
    if (name.length > 80) {
      setFormError("Keep the habit name under 80 characters.");
      return;
    }
    const targetPerWeek = Math.min(7, Math.max(1, Math.round(Number(draft.targetPerWeek) || 7)));
    if (editing) {
      update((current) => ({ ...current, habits: current.habits.map((habit) => (habit.id === editing.id ? { ...habit, name, emoji: draft.emoji, targetPerWeek } : habit)) }));
      toast("Habit updated.", "success");
    } else {
      if (state.habits.length >= 30) {
        setFormError("You have 30 habits saved. Remove one before adding another.");
        return;
      }
      const newHabit: Habit = { id: uid("habit"), name, emoji: draft.emoji, targetPerWeek, createdAt: new Date().toISOString() };
      update((current) => ({ ...current, habits: [...current.habits, newHabit] }));
      toast(`${name} added. It is ready to check today.`, "success");
    }
    setModalOpen(false);
  };

  const toggle = (habitId: string, dayKey: string) => {
    if (dayKey > todayKey) return;
    update((current) => {
      const checked = current.log[dayKey] ?? [];
      const has = checked.includes(habitId);
      const next = has ? checked.filter((id) => id !== habitId) : [...checked, habitId];
      const log = { ...current.log };
      if (next.length === 0) delete log[dayKey];
      else log[dayKey] = next;
      return { ...current, log };
    });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    update((current) => {
      const log: Record<string, string[]> = {};
      for (const [day, ids] of Object.entries(current.log)) {
        const next = ids.filter((id) => id !== deleteTarget.id);
        if (next.length > 0) log[day] = next;
      }
      return { habits: current.habits.filter((habit) => habit.id !== deleteTarget.id), log };
    });
    toast(`${deleteTarget.name} removed. Your other habits were not changed.`, "info");
    setDeleteTarget(null);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Habits & routines." />
        <LoadingState rows={3} label="Loading your habits" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Habits & routines." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  const doneToday = state.habits.filter((habit) => (state.log[todayKey] ?? []).includes(habit.id)).length;

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Daily"
        title="Habits & routines."
        description="Small repeats that make college life easier: clean your room, drink water, study, sleep, and move your body. Check them off as you go. No guilt if you miss a day."
        actions={
          <>
            <SaveStatus saving={saving} error={saveError} />
            <Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add habit</Button>
          </>
        }
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <div className="mb-5 grid gap-4 lg:grid-cols-12">
        <section className="card-ink flex flex-col justify-between p-5 sm:p-6 lg:col-span-5" aria-labelledby="habit-today-title">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full border-[22px] border-[#ffe45c]/90" aria-hidden="true" />
          <div className="relative z-10">
            <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">
              <Repeat className="h-3.5 w-3.5" aria-hidden="true" /> Today · {formatDate(`${todayKey}T12:00:00`, { weekday: "long" })}
            </p>
            <h2 id="habit-today-title" className="mt-2 font-display text-4xl leading-none text-white sm:text-5xl">
              {state.habits.length === 0 ? "Start with one small routine." : doneToday === state.habits.length ? "All done for today." : `${doneToday} of ${state.habits.length} done.`}
            </h2>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-white/70">
              {state.habits.length === 0
                ? "Add a habit like “Clean room for 10 min” or “Study 25 min”. Keep it small enough to do on a bad day."
                : doneToday === state.habits.length
                  ? "That is enough for today. Come back tomorrow, or pick one thing to make the week easier."
                  : "Pick one and start. Ten minutes counts, and a missed day never erases your progress."}
            </p>
            {state.habits.length > 0 && (
              <div className="mt-4 max-w-sm">
                <ProgressBar value={(doneToday / state.habits.length) * 100} tone="lemon" label={`${doneToday} of ${state.habits.length} habits done today`} />
              </div>
            )}
          </div>
          <div className="relative z-10 mt-6 flex flex-wrap items-center gap-2 border-t border-white/10 pt-4">
            <Link to="/reset" className="btn-lemon btn-sm">Weekly reset <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
            <Link to="/tasks" className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 px-3 py-2 text-xs font-semibold text-white/80 transition hover:bg-white/10">Open to-dos</Link>
          </div>
        </section>

        <div className="grid gap-3 sm:grid-cols-3 lg:col-span-7">
          <Card className="flex flex-col justify-between p-4 sm:p-5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary"><Check className="h-4 w-4" aria-hidden="true" /></span>
            <div className="mt-4">
              <p className="font-display text-5xl leading-none text-ink">{stats.doneToday}<span className="ml-1 font-sans text-sm font-semibold text-muted">/ {state.habits.length}</span></p>
              <p className="mt-1.5 text-xs font-semibold text-muted">Checked today</p>
            </div>
          </Card>
          <Card className="flex flex-col justify-between p-4 sm:p-5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-lemon/50 text-[#12151f]"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
            <div className="mt-4">
              <p className="font-display text-5xl leading-none text-ink">{stats.weekChecks}<span className="ml-1 font-sans text-sm font-semibold text-muted">/ {stats.weekGoal || 0}</span></p>
              <p className="mt-1.5 text-xs font-semibold text-muted">Weekly check-ins</p>
            </div>
          </Card>
          <Card className="flex flex-col justify-between p-4 sm:p-5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-coral/15 text-coral"><Flame className="h-4 w-4" aria-hidden="true" /></span>
            <div className="mt-4">
              <p className="font-display text-5xl leading-none text-ink">{stats.bestStreak}<span className="ml-1 font-sans text-sm font-semibold text-muted">day{stats.bestStreak === 1 ? "" : "s"}</span></p>
              <p className="mt-1.5 text-xs font-semibold text-muted">Best current streak</p>
            </div>
          </Card>
        </div>
      </div>

      {state.habits.length === 0 ? (
        <EmptyState
          icon={<Repeat className="h-6 w-6" />}
          title="No habits yet"
          description="Add one tiny routine. “Clean room for 10 min” is a good first one."
          action={<Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add a habit</Button>}
        />
      ) : (
        <section aria-labelledby="habits-week-title">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="habits-week-title" className="text-[15px] font-bold tracking-[-0.01em] text-ink">This week</h2>
              <p className="mt-0.5 text-xs text-muted">Tap a day to check it off. Future days stay open until they arrive.</p>
            </div>
            <p className="text-[11px] text-muted">Week of {formatDate(`${weekStart}T12:00:00`)}</p>
          </div>
          <div className="space-y-3">
            {state.habits.map((habit) => {
              const completedDates = Object.keys(state.log).filter((day) => state.log[day]?.includes(habit.id));
              const streak = habitStreak(completedDates, todayKey);
              const weekCount = countInWeek(completedDates, weekStart);
              const targetPct = Math.min(100, (weekCount / Math.max(1, habit.targetPerWeek)) * 100);
              const highlight = Boolean(pick && habit.name.toLowerCase().includes(pick));
              return (
                <Card key={habit.id} className={cn("p-4 sm:p-5", highlight && "border-primary ring-2 ring-primary/25")}>
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-paper text-2xl" aria-hidden="true">{habit.emoji}</span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-[15px] font-bold leading-snug tracking-[-0.01em] text-ink">{habit.name}</h3>
                          {highlight && <Pill tone="primary">Start here</Pill>}
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                          <span className="inline-flex items-center gap-1 font-semibold text-coral"><Flame className="h-3.5 w-3.5" aria-hidden="true" /> {streak} day{streak === 1 ? "" : "s"}</span>
                          <span>· {weekCount} of {habit.targetPerWeek} this week</span>
                          <span>· {completedDates.length} total</span>
                        </p>
                        <div className="mt-2 max-w-xs">
                          <ProgressBar value={targetPct} tone={weekCount >= habit.targetPerWeek ? "success" : "primary"} label={`${habit.name}: ${weekCount} of ${habit.targetPerWeek} this week`} />
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1 self-end sm:self-start">
                      <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${habit.name}`} title="Edit habit" onClick={() => openEdit(habit)}><Pencil className="h-3.5 w-3.5" /></button>
                      <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${habit.name}`} title="Remove habit" onClick={() => setDeleteTarget(habit)}><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-7 gap-1.5" role="group" aria-label={`${habit.name} check-ins this week`}>
                    {weekDays.map((day) => {
                      const done = (state.log[day] ?? []).includes(habit.id);
                      const isToday = day === todayKey;
                      const future = day > todayKey;
                      return (
                        <button
                          key={day}
                          type="button"
                          disabled={future}
                          aria-pressed={done}
                          aria-label={`${habit.name} on ${formatDate(`${day}T12:00:00`, { weekday: "long" })}: ${done ? "done" : "not done"}`}
                          onClick={() => toggle(habit.id, day)}
                          className={cn(
                            "flex flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[11px] font-semibold transition",
                            done ? "border-primary bg-primary text-primary-ink" : future ? "cursor-not-allowed border-line/60 bg-paper/30 text-faint" : "border-line bg-paper/50 text-muted hover:border-primary/45 hover:text-ink",
                            isToday && !done && "border-ink ring-1 ring-ink/20",
                          )}
                        >
                          <span className="text-[10px] font-bold uppercase tracking-wide">{dayLabel(day)}</span>
                          <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold", done ? "bg-primary-ink/15" : "bg-surface")}>
                            {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : Number(day.slice(8))}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit habit" : "Add a habit"}
        description="Keep it small and specific. “Clean room for 10 min” is easier to start than “clean everything”."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button icon={<Check className="h-4 w-4" />} onClick={saveHabit}>{editing ? "Save habit" : "Add habit"}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
          <Field label="Habit name" htmlFor="habit-name">
            <Input id="habit-name" value={draft.name} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setFormError(""); }} placeholder="e.g. Clean room for 10 min" maxLength={80} data-autofocus />
          </Field>
          <Field label="Icon" hint="Pick one that helps you spot it quickly.">
            <div className="flex flex-wrap gap-2">
              {EMOJI_OPTIONS.map((emoji) => (
                <button key={emoji} type="button" aria-pressed={draft.emoji === emoji} aria-label={`Icon ${emoji}`} onClick={() => setDraft((current) => ({ ...current, emoji }))} className={cn("flex h-10 w-10 items-center justify-center rounded-xl border-2 text-xl transition", draft.emoji === emoji ? "border-primary bg-primary/[0.08]" : "border-line bg-paper/40 hover:border-primary/35")}>
                  <span aria-hidden="true">{emoji}</span>
                </button>
              ))}
            </div>
          </Field>
          <Field label="Days per week goal" htmlFor="habit-target">
            <Select id="habit-target" value={draft.targetPerWeek} onChange={(event) => setDraft((current) => ({ ...current, targetPerWeek: event.target.value }))}>
              {[1, 2, 3, 4, 5, 6, 7].map((days) => <option key={days} value={days}>{days} day{days === 1 ? "" : "s"} per week</option>)}
            </Select>
          </Field>
          <p className="text-[11px] leading-relaxed text-muted">Habits are saved to your encrypted Blue Book account. A missed day does not reset the whole week.</p>
        </div>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title={`Remove “${deleteTarget?.name ?? "habit"}”?`} confirmLabel="Remove habit">
        <p>Its check-in history will be removed too. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}
