import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BookMarked, BookOpen, Check, CheckCircle2, Clock, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import { dateKeyLocal, dateKeyToDay, daysBetweenKeys, readingProgress } from "../lib/collegeTools";
import { DEFAULT_PAGES_PER_HOUR, DEFAULT_PAGES_TONIGHT, clampPagesPerHour, formatReadingMinutes, minutesForPages, readingPace } from "../lib/readingTime";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, ProgressBar, Select, Tabs, Textarea } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatDate, uid } from "../lib/utils";

type ReadingKind = "textbook" | "article" | "novel" | "other";
type Reading = {
  id: string;
  title: string;
  course: string;
  kind: ReadingKind;
  totalPages: number | null;
  currentPage: number;
  dueDate: string;
  notes: string;
  finished: boolean;
  createdAt: string;
};
type ReadingsState = { readings: Reading[] };
type ReadingFilter = "all" | "todo" | "reading" | "done";
type CourseLite = { id: string; name: string; code: string };

const KIND_OPTIONS: { value: ReadingKind; label: string }[] = [
  { value: "textbook", label: "Textbook" },
  { value: "article", label: "Article" },
  { value: "novel", label: "Novel" },
  { value: "other", label: "Other" },
];
const KIND_VALUES = KIND_OPTIONS.map((item) => item.value);

function initialState(): ReadingsState {
  return { readings: [] };
}

function normalizeReadingsState(raw: unknown): ReadingsState {
  if (!raw || typeof raw !== "object") return initialState();
  const value = raw as { readings?: unknown };
  const readings: Reading[] = Array.isArray(value.readings)
    ? value.readings
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
          const rawTotal = item.totalPages;
          const totalPages = rawTotal === null || rawTotal === undefined || rawTotal === "" ? null : Math.min(20_000, Math.max(1, Math.round(Number(rawTotal) || 0)));
          let currentPage = Math.min(20_000, Math.max(0, Math.round(Number(item.currentPage) || 0)));
          if (totalPages !== null) currentPage = Math.min(currentPage, totalPages);
          return {
            id: String(item.id ?? uid("book")),
            title: String(item.title ?? "").trim().slice(0, 160),
            course: String(item.course ?? "").trim().slice(0, 80),
            kind: (KIND_VALUES.includes(item.kind as ReadingKind) ? item.kind : "other") as ReadingKind,
            totalPages,
            currentPage,
            dueDate: typeof item.dueDate === "string" && dateKeyToDay(item.dueDate) !== null ? item.dueDate : "",
            notes: String(item.notes ?? "").slice(0, 1600),
            finished: Boolean(item.finished) || (totalPages !== null && currentPage >= totalPages && totalPages > 0),
            createdAt: String(item.createdAt ?? new Date().toISOString()),
          };
        })
        .filter((item) => item.title.length > 0)
        .slice(0, 200)
    : [];
  return { readings };
}

function kindLabel(kind: ReadingKind): string {
  return KIND_OPTIONS.find((item) => item.value === kind)?.label ?? "Other";
}

function dueInfo(dueDate: string, todayKey: string, finished: boolean): { label: string; tone: "danger" | "lemon" | "muted" } | null {
  if (!dueDate) return null;
  const days = daysBetweenKeys(todayKey, dueDate);
  if (days === null) return null;
  if (finished) return { label: `Due ${formatDate(`${dueDate}T12:00:00`)}`, tone: "muted" };
  if (days < 0) return { label: `Overdue by ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"}`, tone: "danger" };
  if (days === 0) return { label: "Due today", tone: "danger" };
  if (days === 1) return { label: "Due tomorrow", tone: "lemon" };
  if (days <= 7) return { label: `Due in ${days} days`, tone: "lemon" };
  return { label: `Due ${formatDate(`${dueDate}T12:00:00`)}`, tone: "muted" };
}

function emptyDraft() {
  return { title: "", course: "", kind: "textbook" as ReadingKind, totalPages: "", currentPage: "0", dueDate: "", notes: "" };
}

/** Reading-speed inputs are a device preference, not account data. */
function readStoredReadingSetting(key: string, fallback: number, min: number, max: number): string {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return String(fallback);
    const value = Number(raw);
    if (!Number.isFinite(value)) return String(fallback);
    return String(Math.min(max, Math.max(min, Math.round(value))));
  } catch {
    return String(fallback);
  }
}

export default function ReadingsPage() {
  useDocumentTitle("Course readings");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("readings", normalizeReadingsState, initialState);
  const coursesApi = useApi<{ courses: CourseLite[] }>("/api/courses");
  const [filter, setFilter] = useState<ReadingFilter>("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Reading | null>(null);
  const [draft, setDraft] = useState(emptyDraft());
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Reading | null>(null);
  const [pagesPerHourDraft, setPagesPerHourDraft] = useState(() => readStoredReadingSetting("bb_reading_pages_per_hour", DEFAULT_PAGES_PER_HOUR, 5, 200));
  const [pagesTonightDraft, setPagesTonightDraft] = useState(() => readStoredReadingSetting("bb_reading_pages_tonight", DEFAULT_PAGES_TONIGHT, 0, 500));
  const pagesPerHour = clampPagesPerHour(Number(pagesPerHourDraft));
  const pagesTonightNumber = Number(pagesTonightDraft);
  const pagesTonight = pagesTonightDraft.trim() === "" || !Number.isFinite(pagesTonightNumber) ? DEFAULT_PAGES_TONIGHT : Math.min(500, Math.max(0, Math.round(pagesTonightNumber)));

  const changePagesPerHour = (raw: string) => {
    setPagesPerHourDraft(raw);
    const value = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(value)) {
      try {
        window.localStorage.setItem("bb_reading_pages_per_hour", String(clampPagesPerHour(value)));
      } catch {
        // The estimate still works without localStorage; it just resets on reload.
      }
    }
  };
  const changePagesTonight = (raw: string) => {
    setPagesTonightDraft(raw);
    const value = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(value)) {
      try {
        window.localStorage.setItem("bb_reading_pages_tonight", String(Math.min(500, Math.max(0, Math.round(value)))));
      } catch {
        // Same as above: the estimate still works for this visit.
      }
    }
  };

  const todayKey = dateKeyLocal();
  const courseOptions = useMemo(() => Array.from(new Set((coursesApi.data?.courses ?? []).map((course) => course.name).filter(Boolean))), [coursesApi.data]);

  const stats = useMemo(() => {
    let active = 0;
    let done = 0;
    let pagesRead = 0;
    let dueSoon = 0;
    for (const reading of state.readings) {
      const progress = readingProgress(reading);
      if (progress.status === "done") done += 1;
      else {
        active += 1;
        if (reading.dueDate) {
          const days = daysBetweenKeys(todayKey, reading.dueDate);
          if (days !== null && days >= 0 && days <= 7) dueSoon += 1;
        }
      }
      pagesRead += reading.currentPage;
    }
    return { active, done, pagesRead, dueSoon };
  }, [state.readings, todayKey]);

  const sorted = useMemo(() => {
    const rank = (reading: Reading): number => {
      const status = readingProgress(reading).status;
      if (status === "done") return 2;
      if (reading.dueDate) return 0;
      return 1;
    };
    return [...state.readings].sort((a, b) => {
      const order = rank(a) - rank(b);
      if (order !== 0) return order;
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate) return -1;
      if (b.dueDate) return 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [state.readings]);

  const visible = useMemo(() => {
    return sorted.filter((reading) => {
      const status = readingProgress(reading).status;
      if (filter === "todo") return status === "not-started";
      if (filter === "reading") return status === "reading";
      if (filter === "done") return status === "done";
      return true;
    });
  }, [sorted, filter]);

  const readingEstimates = useMemo(() => {
    const rank: Record<string, number> = { "due-now": 0, behind: 1, "on-pace": 2, "no-due-date": 3, done: 4, unknown: 5 };
    return state.readings
      .map((reading) => {
        const progress = readingProgress(reading);
        if (progress.status === "done" || reading.totalPages === null) return null;
        const pagesLeft = progress.pagesLeft ?? 0;
        const daysLeft = reading.dueDate ? daysBetweenKeys(todayKey, reading.dueDate) : null;
        return { reading, pagesLeft, pace: readingPace({ pagesLeft, daysLeft, pagesPerHour, pagesTonight }) };
      })
      .filter((item): item is { reading: Reading; pagesLeft: number; pace: ReturnType<typeof readingPace> } => item !== null)
      .sort((a, b) => (rank[a.pace.status] ?? 9) - (rank[b.pace.status] ?? 9) || a.pagesLeft - b.pagesLeft);
  }, [state.readings, todayKey, pagesPerHour, pagesTonight]);
  const totalPagesLeft = readingEstimates.reduce((sum, item) => sum + item.pagesLeft, 0);
  const totalPagesLeftMinutes = minutesForPages(totalPagesLeft, pagesPerHour);

  const openAdd = () => {
    setEditing(null);
    setDraft(emptyDraft());
    setFormError("");
    setModalOpen(true);
  };

  const openEdit = (reading: Reading) => {
    setEditing(reading);
    setDraft({
      title: reading.title, course: reading.course, kind: reading.kind,
      totalPages: reading.totalPages === null ? "" : String(reading.totalPages),
      currentPage: String(reading.currentPage), dueDate: reading.dueDate, notes: reading.notes,
    });
    setFormError("");
    setModalOpen(true);
  };

  const saveReading = () => {
    const title = draft.title.trim();
    if (title.length < 2) { setFormError("Add a title with at least 2 characters."); return; }
    if (title.length > 160) { setFormError("Keep the title under 160 characters."); return; }
    let totalPages: number | null = null;
    if (draft.totalPages.trim() !== "") {
      const total = Number(draft.totalPages);
      if (!Number.isInteger(total) || total < 1 || total > 20000) { setFormError("Total pages must be a whole number from 1 to 20,000, or blank if you are not tracking pages."); return; }
      totalPages = total;
    }
    const currentPage = Number(draft.currentPage);
    if (!Number.isInteger(currentPage) || currentPage < 0 || currentPage > 20000) { setFormError("Current page must be a whole number from 0 to 20,000."); return; }
    if (totalPages !== null && currentPage > totalPages) { setFormError("Current page cannot be more than total pages."); return; }
    if (draft.dueDate && dateKeyToDay(draft.dueDate) === null) { setFormError("Choose a valid due date, or leave it blank."); return; }

    if (editing) {
      update((current) => ({
        readings: current.readings.map((reading) => reading.id === editing.id
          ? {
              ...reading, title, course: draft.course.trim().slice(0, 80), kind: draft.kind, totalPages, currentPage,
              dueDate: draft.dueDate, notes: draft.notes.slice(0, 1600),
              finished: totalPages === null ? reading.finished : currentPage >= totalPages,
            }
          : reading),
      }));
      toast("Reading updated.", "success");
    } else {
      if (state.readings.length >= 200) { setFormError("You have 200 readings saved. Remove one before adding another."); return; }
      const created: Reading = {
        id: uid("book"), title, course: draft.course.trim().slice(0, 80), kind: draft.kind, totalPages, currentPage,
        dueDate: draft.dueDate, notes: draft.notes.slice(0, 1600), finished: totalPages !== null && currentPage >= totalPages, createdAt: new Date().toISOString(),
      };
      update((current) => ({ readings: [...current.readings, created] }));
      toast("Reading added.", "success");
    }
    setModalOpen(false);
  };

  const updateReading = (id: string, updater: (reading: Reading) => Reading) => {
    update((current) => ({ readings: current.readings.map((reading) => (reading.id === id ? updater(reading) : reading)) }));
  };

  const toggleDone = (reading: Reading) => {
    const wasDone = readingProgress(reading).status === "done";
    updateReading(reading.id, (current) => {
      if (wasDone) {
        return { ...current, finished: false, currentPage: current.totalPages !== null && current.currentPage >= current.totalPages ? Math.max(0, current.totalPages - 1) : current.currentPage };
      }
      return { ...current, finished: true, currentPage: current.totalPages ?? current.currentPage };
    });
    toast(wasDone ? "Reading reopened." : "Reading marked done.", wasDone ? "info" : "success");
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    update((current) => ({ readings: current.readings.filter((reading) => reading.id !== deleteTarget.id) }));
    toast("Reading removed.", "info");
    setDeleteTarget(null);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Course readings." />
        <LoadingState rows={3} label="Loading your readings" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Course readings." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  const tabs: { id: ReadingFilter; label: string; count?: number }[] = [
    { id: "all", label: "All", count: state.readings.length },
    { id: "todo", label: "To start", count: state.readings.filter((item) => readingProgress(item).status === "not-started").length },
    { id: "reading", label: "In progress", count: state.readings.filter((item) => readingProgress(item).status === "reading").length },
    { id: "done", label: "Done", count: state.readings.filter((item) => readingProgress(item).status === "done").length },
  ];

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Course readings."
        description="Track textbook chapters, articles, and novels for each class. Log pages as you go, see what is due next, and mark things done when you finish. For summaries and read-aloud, open the reading assistant."
        actions={
          <>
            <SaveStatus saving={saving} error={saveError} />
            <Link to="/reading" className="btn-secondary"><BookOpen className="h-4 w-4" aria-hidden="true" /> Reading assistant</Link>
            <Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add reading</Button>
          </>
        }
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      {state.readings.length === 0 ? (
        <EmptyState
          icon={<BookMarked className="h-6 w-6" />}
          title="No course readings yet"
          description="Add a chapter or article with its page count and due date. Then log pages as you read so you know how much is left."
          action={<Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add your first reading</Button>}
        />
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-4">
              <p className="section-label !text-[10px]">In progress</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{stats.active}</p>
              <p className="mt-1 text-[11px] text-muted">To read</p>
            </Card>
            <Card className="p-4">
              <p className="section-label !text-[10px]">Done</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{stats.done}</p>
              <p className="mt-1 text-[11px] text-muted">Finished readings</p>
            </Card>
            <Card className="p-4">
              <p className="section-label !text-[10px]">Pages logged</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{stats.pagesRead.toLocaleString()}</p>
              <p className="mt-1 text-[11px] text-muted">Across all readings</p>
            </Card>
            <Card className={cn("p-4", stats.dueSoon > 0 && "border-coral/40 bg-coral/[0.04]")}>
              <p className="section-label !text-[10px]">Due in 7 days</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{stats.dueSoon}</p>
              <p className="mt-1 text-[11px] text-muted">Not finished yet</p>
            </Card>
          </div>

          <Card className="mb-5 p-5 sm:p-6" aria-labelledby="tonight-reading-title">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Clock className="h-5 w-5" aria-hidden="true" /></span>
                <div>
                  <p className="section-label">Plan tonight</p>
                  <h2 id="tonight-reading-title" className="mt-0.5 text-[15px] font-bold text-ink">Tonight’s reading time</h2>
                  <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">A rough estimate, not a rule. Adjust your reading speed and tonight’s plan to match how you actually read.</p>
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="reading-speed" className="label !mb-1 !text-[10px]">Reading speed (pages/hour)</label>
                  <Input id="reading-speed" type="number" min={5} max={200} step={1} inputMode="numeric" value={pagesPerHourDraft} onChange={(event) => changePagesPerHour(event.target.value)} className="!w-28 !py-2 !text-xs" />
                </div>
                <div>
                  <label htmlFor="reading-tonight" className="label !mb-1 !text-[10px]">Pages tonight</label>
                  <Input id="reading-tonight" type="number" min={0} max={500} step={1} inputMode="numeric" value={pagesTonightDraft} onChange={(event) => changePagesTonight(event.target.value)} className="!w-24 !py-2 !text-xs" />
                </div>
              </div>
            </div>

            {readingEstimates.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-4 text-xs leading-relaxed text-muted">
                No active readings with a page count yet. Add a total page count to a reading (edit it above) and the time estimate will appear here.
              </p>
            ) : (
              <>
                <ul className="mt-4 space-y-2.5">
                  {readingEstimates.map(({ reading, pagesLeft, pace }) => {
                    const statusPill: { tone: "danger" | "lemon" | "success" | "muted"; label: string } =
                      pace.status === "due-now" ? { tone: "danger", label: "Due now" }
                        : pace.status === "behind" ? { tone: "lemon", label: "Behind" }
                          : pace.status === "on-pace" ? { tone: "success", label: "On pace" }
                            : pace.status === "done" ? { tone: "success", label: "Done" }
                              : { tone: "muted", label: "No due date" };
                    const perNight = pace.pagesPerNight ?? pagesLeft;
                    return (
                      <li key={reading.id} className="rounded-2xl border border-line bg-paper/40 px-3.5 py-3">
                        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-ink">{reading.title}</p>
                            <p className="mt-0.5 text-[11px] text-muted">
                              {pagesLeft} page{pagesLeft === 1 ? "" : "s"} left · about {formatReadingMinutes(pace.minutesTonight)} tonight{pace.minutesToFinish !== null ? ` · ${formatReadingMinutes(pace.minutesToFinish)} to finish` : ""}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Pill tone={statusPill.tone}>{statusPill.label}</Pill>
                            <span className="text-xs font-bold tabular-nums text-ink">~{formatReadingMinutes(pace.minutesTonight)}</span>
                          </div>
                        </div>
                        {pace.status === "due-now" ? (
                          <p className="mt-2 rounded-xl bg-coral/[0.07] px-3 py-2 text-[11px] leading-relaxed text-ink">
                            Due now: {pace.onPace
                              ? "tonight’s plan covers all pages left."
                              : `read all ${perNight} page${perNight === 1 ? "" : "s"} left${pace.minutesPerNight !== null ? ` (about ${formatReadingMinutes(pace.minutesPerNight)})` : ""}.`}
                          </p>
                        ) : pace.status === "behind" ? (
                          <p className="mt-2 rounded-xl bg-lemon/30 px-3 py-2 text-[11px] leading-relaxed text-ink">
                            {pace.nightsLeft} night{pace.nightsLeft === 1 ? "" : "s"} until due. Read {perNight} page{perNight === 1 ? "" : "s"} a night to finish on time{pace.minutesPerNight !== null ? ` (about ${formatReadingMinutes(pace.minutesPerNight)} a night)` : ""}. Tonight’s plan is {pagesTonight} page{pagesTonight === 1 ? "" : "s"}.
                          </p>
                        ) : pace.status === "on-pace" ? (
                          <p className="mt-2 rounded-xl bg-success/[0.07] px-3 py-2 text-[11px] leading-relaxed text-ink">
                            {pace.nightsLeft === 0
                              ? "Due today and tonight’s plan covers the pages left."
                              : `On pace: ${perNight} page${perNight === 1 ? "" : "s"} a night finishes it before the due date.`}
                          </p>
                        ) : pace.status === "no-due-date" ? (
                          <p className="mt-2 text-[11px] leading-relaxed text-muted">
                            {pace.daysToFinishAtPlan !== null
                              ? `At ${pagesTonight} page${pagesTonight === 1 ? "" : "s"} a night, you finish in ${pace.daysToFinishAtPlan} night${pace.daysToFinishAtPlan === 1 ? "" : "s"}.`
                              : "Set a pages-tonight plan to see how many nights it takes."}{" "}Add a due date to check your pace.
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-3 text-[11px] leading-relaxed text-muted">
                  All pages left add up to about {formatReadingMinutes(totalPagesLeftMinutes)} at {pagesPerHour} pages per hour. Speed is saved on this device.
                </p>
              </>
            )}
          </Card>

          <div className="mb-4">
            <Tabs items={tabs} value={filter} onChange={(next) => setFilter(next as ReadingFilter)} ariaLabel="Filter readings" />
          </div>

          {visible.length === 0 ? (
            <EmptyState
              icon={<BookMarked className="h-6 w-6" />}
              title="Nothing in this view"
              description="Try another filter, or add a new reading."
              action={<Button variant="secondary" onClick={() => setFilter("all")}>Show all</Button>}
            />
          ) : (
            <div className="space-y-4">
              {visible.map((reading) => (
                <ReadingCard
                  key={reading.id}
                  reading={reading}
                  todayKey={todayKey}
                  onEdit={() => openEdit(reading)}
                  onDelete={() => setDeleteTarget(reading)}
                  onUpdate={(updater) => updateReading(reading.id, updater)}
                  onToggleDone={() => toggleDone(reading)}
                />
              ))}
            </div>
          )}
        </>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit reading" : "Add a reading"}
        description="Page counts are optional. If you add a total, Blue Book shows a progress bar and how many pages are left."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button icon={<Check className="h-4 w-4" />} onClick={saveReading}>{editing ? "Save reading" : "Add reading"}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Title" htmlFor="reading-title" className="sm:col-span-2">
              <Input id="reading-title" value={draft.title} onChange={(event) => { setDraft((current) => ({ ...current, title: event.target.value })); setFormError(""); }} placeholder="e.g. Chapter 4 — Cell Signaling" maxLength={160} data-autofocus />
            </Field>
            <Field label="Course" htmlFor="reading-course" optional>
              <Input id="reading-course" value={draft.course} onChange={(event) => setDraft((current) => ({ ...current, course: event.target.value }))} placeholder="e.g. BIOL 201" list="reading-course-options" maxLength={80} />
              <datalist id="reading-course-options">{courseOptions.map((name) => <option key={name} value={name} />)}</datalist>
            </Field>
            <Field label="Type" htmlFor="reading-kind">
              <Select id="reading-kind" value={draft.kind} onChange={(event) => setDraft((current) => ({ ...current, kind: event.target.value as ReadingKind }))}>
                {KIND_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="Total pages" htmlFor="reading-total" optional>
              <Input id="reading-total" type="number" min={1} max={20000} step={1} inputMode="numeric" value={draft.totalPages} onChange={(event) => { setDraft((current) => ({ ...current, totalPages: event.target.value })); setFormError(""); }} placeholder="e.g. 48" />
            </Field>
            <Field label="Current page" htmlFor="reading-current" hint="Use the page number where you stopped.">
              <Input id="reading-current" type="number" min={0} max={20000} step={1} inputMode="numeric" value={draft.currentPage} onChange={(event) => { setDraft((current) => ({ ...current, currentPage: event.target.value })); setFormError(""); }} />
            </Field>
            <Field label="Due date" htmlFor="reading-due" optional>
              <Input id="reading-due" type="date" value={draft.dueDate} onChange={(event) => { setDraft((current) => ({ ...current, dueDate: event.target.value })); setFormError(""); }} />
            </Field>
          </div>
          <Field label="Notes" htmlFor="reading-notes" optional>
            <Textarea id="reading-notes" value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="What to look for, key terms, or questions for class…" maxLength={1600} />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title={`Remove “${deleteTarget?.title ?? "reading"}”?`} confirmLabel="Remove reading">
        <p>Its page progress and notes will be removed. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}

function ReadingCard({
  reading, todayKey, onEdit, onDelete, onUpdate, onToggleDone,
}: {
  reading: Reading;
  todayKey: string;
  onEdit: () => void;
  onDelete: () => void;
  onUpdate: (updater: (reading: Reading) => Reading) => void;
  onToggleDone: () => void;
}) {
  const { toast } = useApp();
  const [pageDraft, setPageDraft] = useState(String(reading.currentPage));
  const progress = readingProgress(reading);
  const due = dueInfo(reading.dueDate, todayKey, progress.status === "done");
  const isDone = progress.status === "done";

  // Keep the local page input in sync when the saved reading changes (e.g. +10 pages).
  const savedPage = String(reading.currentPage);
  React.useEffect(() => {
    setPageDraft(savedPage);
  }, [savedPage]);

  const applyPage = (next: number) => {
    if (!Number.isFinite(next) || next < 0) { toast("Enter a page number of 0 or more.", "info"); return; }
    if (reading.totalPages !== null) {
      const clamped = Math.min(reading.totalPages, Math.round(next));
      onUpdate((current) => ({ ...current, currentPage: clamped, finished: clamped >= current.totalPages! }));
      setPageDraft(String(clamped));
    } else {
      const clamped = Math.min(20000, Math.round(next));
      onUpdate((current) => ({ ...current, currentPage: clamped }));
      setPageDraft(String(clamped));
    }
  };

  const addPages = (count: number) => {
    if (reading.totalPages !== null) {
      const next = Math.min(reading.totalPages, reading.currentPage + count);
      onUpdate((current) => ({ ...current, currentPage: next, finished: next >= current.totalPages! }));
      setPageDraft(String(next));
    } else {
      const next = Math.min(20000, reading.currentPage + count);
      onUpdate((current) => ({ ...current, currentPage: next }));
      setPageDraft(String(next));
    }
  };

  return (
    <Card className={cn("overflow-hidden", isDone && "opacity-85")}>
      <div className="flex flex-col gap-3 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={cn("text-[16px] font-bold leading-snug tracking-[-0.01em] text-ink", isDone && "text-muted line-through")}>{reading.title}</h2>
              <Pill tone="muted">{kindLabel(reading.kind)}</Pill>
              {reading.course && <Pill tone="primary">{reading.course}</Pill>}
              {due && <Pill tone={isDone ? "muted" : due.tone}>{due.label}</Pill>}
              {isDone && <Pill tone="success">Done</Pill>}
            </div>
            {reading.notes && <p className="mt-1.5 line-clamp-2 max-w-2xl text-xs leading-relaxed text-muted">{reading.notes}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1 self-end sm:self-start">
            <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${reading.title}`} title="Edit reading" onClick={onEdit}><Pencil className="h-3.5 w-3.5" /></button>
            <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${reading.title}`} title="Remove reading" onClick={onDelete}><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
        </div>

        <div className="grid gap-4 rounded-2xl border border-line bg-paper/40 p-3.5 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-6">
            {reading.totalPages !== null ? (
              <>
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-ink">
                    Page {reading.currentPage} of {reading.totalPages}
                  </span>
                  <span className="font-bold text-muted">{progress.percent}% · {progress.pagesLeft} page{progress.pagesLeft === 1 ? "" : "s"} left</span>
                </div>
                <ProgressBar value={progress.percent ?? 0} tone={isDone ? "success" : "primary"} label={`${reading.title}: ${progress.percent}% read`} />
              </>
            ) : (
              <p className="text-xs text-muted">
                <span className="font-bold text-ink">{reading.currentPage}</span> page{reading.currentPage === 1 ? "" : "s"} logged. No total page count set.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2 lg:col-span-6 lg:justify-end">
            <div className="w-24">
              <label htmlFor={`page-${reading.id}`} className="label !mb-1 !text-[10px]">{reading.totalPages !== null ? "Current page" : "Pages read"}</label>
              <Input
                id={`page-${reading.id}`}
                type="number"
                min={0}
                max={reading.totalPages ?? 20000}
                step={1}
                inputMode="numeric"
                value={pageDraft}
                onChange={(event) => setPageDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); applyPage(Number(pageDraft)); } }}
                className="!py-2 !text-xs"
              />
            </div>
            <Button size="sm" variant="secondary" onClick={() => applyPage(Number(pageDraft))}>Update</Button>
            {!isDone && <Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => addPages(10)}>+10 pages</Button>}
            <Button size="sm" variant={isDone ? "secondary" : "primary"} icon={isDone ? <RefreshCw className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />} onClick={onToggleDone}>
              {isDone ? "Reopen" : "Mark done"}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
