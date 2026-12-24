import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Plus, RefreshCw, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import { addDaysToKey, resetWeekIsStale, weekStartKey } from "../lib/collegeTools";
import { Button, Card, ConfirmDialog, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, ProgressBar, Select } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, uid } from "../lib/utils";

const CATEGORIES = ["Room", "School", "Money", "Health", "Life"] as const;
type ResetCategory = (typeof CATEGORIES)[number];

type ResetItem = {
  id: string;
  label: string;
  detail: string;
  category: ResetCategory;
  done: boolean;
  path: string;
};

type ResetState = {
  weekStart: string;
  items: ResetItem[];
};

function defaultItems(): ResetItem[] {
  return [
    { id: "reset-clean-room", label: "Clean your room for 10 minutes", detail: "Put away clothes, clear your desk, and wipe down the surface. Stop when the timer rings.", category: "Room", done: false, path: "/habits" },
    { id: "reset-laundry", label: "Start a load of laundry or change your sheets", detail: "Start the washer now and fold later. Fresh sheets make the whole week feel better.", category: "Room", done: false, path: "/habits" },
    { id: "reset-trash", label: "Take out trash and recycling", detail: "Grab any cups, food wrappers, or old papers around your desk and bed too.", category: "Room", done: false, path: "/habits" },
    { id: "reset-meals", label: "Plan three easy meals", detail: "Pick breakfast, lunch, and dinner you can make with what you have. Add missing items to the grocery list.", category: "Life", done: false, path: "/food" },
    { id: "reset-budget", label: "Check your bank account and budget", detail: "Look at what came in, what went out, and what is left for the week. Catch any surprise charges.", category: "Money", done: false, path: "/budget" },
    { id: "reset-calendar", label: "Look at next week's deadlines", detail: "Open your calendar. Write down exams, papers, shifts, and plans so nothing sneaks up on you.", category: "School", done: false, path: "/calendar" },
    { id: "reset-bag", label: "Clear your bag and charge your devices", detail: "Throw out old receipts and notes, pack pens and chargers, and plug in your laptop and phone.", category: "School", done: false, path: "" },
    { id: "reset-study", label: "Do one 25-minute study review", detail: "Review due flashcards or one weak topic. One short block keeps the week moving.", category: "School", done: false, path: "/focus" },
    { id: "reset-meds", label: "Refill meds and hygiene supplies", detail: "Check what is running low: prescriptions, toothpaste, soap, laundry detergent, or contact solution.", category: "Health", done: false, path: "" },
    { id: "reset-messages", label: "Reply to one or two messages you've been putting off", detail: "Email a professor, confirm a shift, or text a friend back. Short and friendly is enough.", category: "Life", done: false, path: "/tasks" },
    { id: "reset-fun", label: "Plan one fun thing this week", detail: "Coffee with a friend, a club event, a workout, or a movie night. Put it on the calendar so it happens.", category: "Life", done: false, path: "/campus" },
    { id: "reset-sleep", label: "Get 7–8 hours of sleep tonight", detail: "Set a lights-out alarm, charge your phone across the room, and start winding down 30 minutes early.", category: "Health", done: false, path: "/sleep" },
  ];
}

function initialState(): ResetState {
  return { weekStart: weekStartKey(), items: defaultItems() };
}

function normalizeResetState(raw: unknown): ResetState {
  if (!raw || typeof raw !== "object") return initialState();
  const value = raw as { weekStart?: unknown; items?: unknown };
  const items: ResetItem[] = Array.isArray(value.items)
    ? value.items
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          id: String(item.id ?? uid("reset")),
          label: String(item.label ?? "").trim().slice(0, 140),
          detail: String(item.detail ?? "").trim().slice(0, 400),
          category: CATEGORIES.includes(item.category as ResetCategory) ? (item.category as ResetCategory) : "Life",
          done: Boolean(item.done),
          path: typeof item.path === "string" && item.path.startsWith("/") && item.path !== "/reset" ? item.path.slice(0, 120) : "",
        }))
        .filter((item) => item.label.length > 0)
        .slice(0, 40)
    : [];
  return { weekStart: String(value.weekStart ?? ""), items };
}

function rangeLabel(weekStart: string): string {
  const start = new Date(`${weekStart}T12:00:00`);
  const end = new Date(`${addDaysToKey(weekStart, 6)}T12:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return weekStart;
  const sameMonth = start.getMonth() === end.getMonth();
  const startText = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const endText = end.toLocaleDateString("en-US", sameMonth ? { day: "numeric" } : { month: "short", day: "numeric" });
  return `${startText} – ${endText}`;
}

export default function WeeklyResetPage() {
  useDocumentTitle("Weekly reset");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("reset", normalizeResetState, initialState);
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState({ label: "", detail: "", category: "Room" as ResetCategory });
  const [formError, setFormError] = useState("");
  const [resetOpen, setResetOpen] = useState(false);

  const currentWeek = weekStartKey();

  // Roll over to a fresh checklist when a new week starts.
  useEffect(() => {
    if (!ready) return;
    if (resetWeekIsStale(state.weekStart)) {
      update((current) => ({ ...current, weekStart: currentWeek, items: current.items.map((item) => ({ ...item, done: false })) }));
    }
  }, [ready, state.weekStart, currentWeek, update]);

  const doneCount = state.items.filter((item) => item.done).length;
  const total = state.items.length;
  const remaining = total - doneCount;
  const progress = total > 0 ? (doneCount / total) * 100 : 0;
  const grouped = useMemo(() => CATEGORIES.map((category) => ({ category, items: state.items.filter((item) => item.category === category) })).filter((group) => group.items.length > 0), [state.items]);

  const toggle = (id: string) => {
    update((current) => ({ ...current, items: current.items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)) }));
  };

  const addItem = () => {
    const label = draft.label.trim();
    if (label.length < 2) { setFormError("Add a reset step with at least 2 characters."); return; }
    if (label.length > 140) { setFormError("Keep the step under 140 characters."); return; }
    if (state.items.length >= 40) { setFormError("You have 40 steps saved. Remove one before adding another."); return; }
    const item: ResetItem = { id: uid("reset"), label, detail: draft.detail.trim().slice(0, 400), category: draft.category, done: false, path: "" };
    update((current) => ({ ...current, items: [...current.items, item] }));
    setModalOpen(false);
    setDraft({ label: "", detail: "", category: "Room" });
    setFormError("");
    toast("Reset step added.", "success");
  };

  const removeItem = (item: ResetItem) => {
    update((current) => ({ ...current, items: current.items.filter((entry) => entry.id !== item.id) }));
    toast("Step removed.", "info");
  };

  const restartWeek = () => {
    update((current) => ({ ...current, weekStart: currentWeek, items: current.items.map((item) => ({ ...item, done: false })) }));
    toast("Checklist cleared for the week. Keep the steps that help.", "success");
    setResetOpen(false);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Weekly reset." />
        <LoadingState rows={3} label="Loading your weekly reset" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="Weekly reset." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Daily"
        title="Weekly reset."
        description="A short checklist for the boring stuff that keeps college life running: clean your room, do laundry, check your money, look at next week, and plan one fun thing. Do a little at a time."
        actions={
          <>
            <SaveStatus saving={saving} error={saveError} />
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => { setFormError(""); setModalOpen(true); }}>Add step</Button>
          </>
        }
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <section className="card-lemon mb-5 p-5 sm:p-6" aria-labelledby="reset-progress-title">
        <div className="pointer-events-none absolute -right-9 -top-12 h-36 w-36 rounded-full border-[20px] border-[#12151f]/10" aria-hidden="true" />
        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#12151f]/60">Week of {rangeLabel(state.weekStart || currentWeek)}</p>
            <h2 id="reset-progress-title" className="mt-1 font-display text-4xl leading-none text-[#12151f] sm:text-5xl">
              {total === 0 ? "Add your first reset step." : remaining === 0 ? "Reset complete. Enjoy your week." : `${doneCount} of ${total} done. ${remaining} left.`}
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#12151f]/70">
              {remaining === 0 && total > 0
                ? "Room cleaned, plan checked, and supplies sorted. Pick one fun thing and actually do it."
                : "You do not need to finish it all in one sitting. Pick the easiest step, set a 10-minute timer, and stop when it rings. A new week clears the checkmarks for you."}
            </p>
            <div className="mt-4 max-w-xl">
              <ProgressBar value={progress} tone="primary" label={`${doneCount} of ${total} weekly reset steps done`} />
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 lg:flex-col">
            <Button variant="ink" icon={<RefreshCw className="h-4 w-4" />} onClick={() => setResetOpen(true)} disabled={doneCount === 0}>Start a fresh week</Button>
            <Link to="/habits" className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#12151f]/20 bg-[#fbf8f0]/70 px-4 py-2.5 text-sm font-semibold text-[#12151f] transition hover:bg-[#fbf8f0]">Daily habits <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
          </div>
        </div>
      </section>

      {total === 0 ? (
        <Card className="p-8 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-paper text-primary"><RotateCcw className="h-6 w-6" aria-hidden="true" /></span>
          <h2 className="mt-4 font-display text-3xl leading-tight text-ink">Your reset list is empty</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">Add a step like “Clean your room for 10 minutes” or start fresh with the default checklist.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setModalOpen(true)}>Add a step</Button>
            <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={() => update(() => initialState())}>Restore default checklist</Button>
          </div>
        </Card>
      ) : (
        <div className="space-y-5">
          {grouped.map((group) => (
            <section key={group.category} aria-labelledby={`reset-${group.category}`}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 id={`reset-${group.category}`} className="flex items-center gap-2 text-[15px] font-bold tracking-[-0.01em] text-ink">
                  {group.category}
                  <Pill tone="muted" className="!py-0.5 !text-[10px]">{group.items.filter((item) => item.done).length}/{group.items.length}</Pill>
                </h2>
              </div>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-line/70">
                  {group.items.map((item) => (
                    <li key={item.id} className={cn("flex items-start gap-3 px-4 py-3.5 sm:px-5", item.done && "bg-paper/45")}>
                      <button
                        type="button"
                        onClick={() => toggle(item.id)}
                        aria-pressed={item.done}
                        aria-label={item.done ? `Mark ${item.label} as not done` : `Mark ${item.label} as done`}
                        className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 transition", item.done ? "border-success bg-success text-white" : "border-line bg-surface text-transparent hover:border-primary hover:text-primary/40")}
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className={cn("text-sm font-semibold leading-snug text-ink", item.done && "text-muted line-through")}>{item.label}</p>
                        {item.detail && <p className="mt-1 text-xs leading-relaxed text-muted">{item.detail}</p>}
                        {item.path && (
                          <Link to={item.path} className="link mt-1.5 inline-flex items-center gap-1 text-xs">
                            Open tool <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </Link>
                        )}
                      </div>
                      <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${item.label}`} title="Remove step" onClick={() => removeItem(item)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          ))}
          <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            Checkmarks clear automatically when a new week starts. Your custom steps stay.
          </p>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Add a reset step"
        description="Something small that makes the week easier. Chores, life admin, and kind things for yourself all count."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button icon={<Plus className="h-4 w-4" />} onClick={addItem}>Add step</Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
          <Field label="Step" htmlFor="reset-label">
            <Input id="reset-label" value={draft.label} onChange={(event) => { setDraft((current) => ({ ...current, label: event.target.value })); setFormError(""); }} placeholder="e.g. Wipe down the desk" maxLength={140} data-autofocus />
          </Field>
          <Field label="Category" htmlFor="reset-category">
            <Select id="reset-category" value={draft.category} onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value as ResetCategory }))}>
              {CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
            </Select>
          </Field>
          <Field label="Short note" htmlFor="reset-detail" optional>
            <Input id="reset-detail" value={draft.detail} onChange={(event) => setDraft((current) => ({ ...current, detail: event.target.value }))} placeholder="Why it helps, or how to keep it short…" maxLength={400} />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog open={resetOpen} onClose={() => setResetOpen(false)} onConfirm={restartWeek} title="Start a fresh week?" confirmLabel="Clear checkmarks" tone="primary">
        <p>All checkmarks will be cleared so you can use the list again. Your steps stay.</p>
      </ConfirmDialog>
    </div>
  );
}
