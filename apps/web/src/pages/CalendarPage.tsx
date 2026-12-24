import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertTriangle, ArrowRight, CalendarDays, CalendarPlus, Check, CheckCircle2, ChevronLeft, ChevronRight,
  Circle, Clock, Copy, Download, ExternalLink, FileText, Flag, LayoutGrid, Link2, List, Loader2, Pencil,
  Plus, RefreshCw, Sparkles, Trash2, Upload, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { ApiError, api, errorMessage, withToken } from "../lib/api";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, Select, Tabs, Textarea } from "../components/ui";
import {
  DAY_LONG, DAY_NAMES, cn, courseHex, downloadBlob, formatDate, formatDateLong, formatMinutesLabel,
  formatTime, isoDate, relativeDay, softColorStyle, uid,
} from "../lib/utils";

/* ------------------------------ Types ------------------------------- */

interface CalendarEvent {
  id: string; title: string; description: string; startAt: string; endAt: string; allDay: boolean;
  type: string; priority: number; weight: number; effortMinutes: number; courseId: string | null;
  source: string; sourceId: string | null; completed: boolean; createdAt: string; updatedAt: string;
}
interface CourseLite { id: string; name: string; code: string; color: string; credits?: number }
interface FeedInfo { token: string; path: string; url: string; readOnly: boolean }

/* --------------------------- Date helpers --------------------------- */

const pad = (n: number) => String(n).padStart(2, "0");
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const localTimeValue = (iso: string) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fullDateLabel = (d: Date) => d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const shortDateLabel = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

export const EVENT_TYPES: { id: string; label: string }[] = [
  { id: "deadline", label: "Assignment / deadline" },
  { id: "exam", label: "Exam" },
  { id: "study", label: "Study block" },
  { id: "class", label: "Class" },
  { id: "personal", label: "Personal" },
];
const TYPE_LABEL: Record<string, string> = Object.fromEntries(EVENT_TYPES.map((t) => [t.id, t.label]));
const PRIORITY_LABEL: Record<number, string> = { 1: "High", 2: "Normal", 3: "Low" };

function typeStyles(type: string): { bg: string; fg: string; dot: string } {
  switch (type) {
    case "exam": return { bg: "bg-coral/15", fg: "text-coral", dot: "bg-coral" };
    case "study": return { bg: "bg-primary/10", fg: "text-primary", dot: "bg-primary" };
    case "class": return { bg: "bg-mint/25", fg: "text-ink", dot: "bg-mint" };
    case "personal": return { bg: "bg-lilac/20", fg: "text-ink", dot: "bg-lilac" };
    default: return { bg: "bg-lemon/60", fg: "text-[#12151f]", dot: "bg-lemon" };
  }
}

/* ================================ PAGE =============================== */

type ViewMode = "month" | "week" | "day" | "agenda";

export default function CalendarPage() {
  useDocumentTitle("Calendar");
  const { toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const eventsApi = useApi<{ events: CalendarEvent[] }>("/api/calendar/events");
  const coursesApi = useApi<{ courses: CourseLite[] }>("/api/courses");
  const feedApi = useApi<FeedInfo>("/api/account/feed");

  const [view, setView] = useState<ViewMode>("month");
  const [cursor, setCursor] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(() => startOfDay(new Date()));
  const [sortMode, setSortMode] = useState<"smart" | "due" | "weight" | "effort">("smart");
  const [showCompleted, setShowCompleted] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importTab, setImportTab] = useState<"syllabus" | "csv" | "ics">("syllabus");
  const [eventModal, setEventModal] = useState<{ open: boolean; event: CalendarEvent | null; date?: Date }>({ open: false, event: null });
  const [detailId, setDetailId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CalendarEvent | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [stepBusy, setStepBusy] = useState(false);
  const [steps, setSteps] = useState<CalendarEvent[]>([]);
  const [toggleBusyId, setToggleBusyId] = useState<string | null>(null);

  const [feedUrl, setFeedUrl] = useState("");
  const [rotateOpen, setRotateOpen] = useState(false);
  const [rotateBusy, setRotateBusy] = useState(false);
  const [copiedFeed, setCopiedFeed] = useState(false);

  const events = eventsApi.data?.events ?? [];
  const courses = coursesApi.data?.courses ?? [];
  const courseMap = useMemo(() => new Map(courses.map((course) => [course.id, course])), [courses]);

  // ?import=1 opens the syllabus import flow (deep link from Home and Notes).
  useEffect(() => {
    if (searchParams.get("import") === "1") {
      setImportTab("syllabus");
      setImportOpen(true);
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (feedApi.data?.url) setFeedUrl(feedApi.data.url);
  }, [feedApi.data?.url]);

  const setEvents = (updater: (current: CalendarEvent[]) => CalendarEvent[]) => {
    eventsApi.setData((prev) => ({ events: updater(prev?.events ?? []) }));
  };
  const upsertEvent = (event: CalendarEvent) => {
    setEvents((current) => {
      const exists = current.some((item) => item.id === event.id);
      return exists ? current.map((item) => (item.id === event.id ? event : item)) : [...current, event];
    });
  };

  const detailEvent = detailId ? events.find((event) => event.id === detailId) ?? null : null;

  /* --------------------------- Navigation --------------------------- */
  const shift = (direction: -1 | 1) => {
    if (view === "month") {
      const next = new Date(cursor.getFullYear(), cursor.getMonth() + direction, 1);
      setCursor(next);
      setSelectedDate(next);
    } else if (view === "week") {
      const next = addDays(cursor, 7 * direction);
      setCursor(next);
      setSelectedDate(next);
    } else {
      const next = addDays(cursor, direction);
      setCursor(next);
      setSelectedDate(next);
    }
  };
  const goToday = () => {
    const now = new Date();
    setCursor(now);
    setSelectedDate(startOfDay(now));
  };
  const periodLabel = useMemo(() => {
    if (view === "month") return cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    if (view === "week") {
      const start = startOfWeek(cursor);
      const end = addDays(start, 6);
      if (start.getMonth() === end.getMonth()) return `${start.toLocaleDateString("en-US", { month: "short" })} ${start.getDate()} – ${end.getDate()}, ${end.getFullYear()}`;
      return `${start.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
    }
    if (view === "day") return fullDateLabel(cursor);
    return "Everything on your calendar";
  }, [view, cursor]);

  const eventsOnDay = (day: Date) => events.filter((event) => sameDay(new Date(event.startAt), day)).sort((a, b) => Number(b.allDay) - Number(a.allDay) || new Date(a.startAt).getTime() - new Date(b.startAt).getTime());

  /* --------------------------- Mutations ---------------------------- */
  const toggleComplete = async (event: CalendarEvent) => {
    setToggleBusyId(event.id);
    try {
      const result = await api<{ event: CalendarEvent }>(`/api/calendar/events/${event.id}`, { method: "PATCH", body: { completed: !event.completed } });
      upsertEvent(result.event);
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setToggleBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await api(`/api/calendar/events/${deleteTarget.id}`, { method: "DELETE" });
      setEvents((current) => current.filter((item) => item.id !== deleteTarget.id));
      if (detailId === deleteTarget.id) setDetailId(null);
      toast("Removed from your calendar.", "success");
      setDeleteTarget(null);
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeleteBusy(false);
    }
  };

  const runBreakdown = async (event: CalendarEvent) => {
    setStepBusy(true);
    try {
      const result = await api<{ steps: CalendarEvent[] }>(`/api/calendar/events/${event.id}/breakdown`, { method: "POST", body: {} });
      setSteps(result.steps ?? []);
      setEvents((current) => {
        const existing = new Set(current.map((item) => item.id));
        return [...current, ...(result.steps ?? []).filter((step) => !existing.has(step.id))];
      });
      toast(`${result.steps?.length ?? 0} steps added to your calendar. Adjust any date by opening a step.`, "success");
      eventsApi.reload();
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setStepBusy(false);
    }
  };

  const copyFeed = async () => {
    if (!feedUrl) return;
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopiedFeed(true);
      toast("Read-only feed URL copied.", "success");
      window.setTimeout(() => setCopiedFeed(false), 2000);
    } catch {
      toast("Could not copy automatically. Select the URL and copy it.", "info");
    }
  };

  const rotateFeed = async () => {
    setRotateBusy(true);
    try {
      const result = await api<FeedInfo>("/api/account/feed/rotate", { method: "POST", body: {} });
      feedApi.setData(result);
      setFeedUrl(result.url);
      setRotateOpen(false);
      toast("New feed URL created. The old URL stopped working.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setRotateBusy(false);
    }
  };

  const downloadIcs = () => {
    const link = document.createElement("a");
    link.href = withToken("/api/calendar/export.ics");
    link.download = "blue-book-calendar.ics";
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast("Calendar file download started. Open it to import into any calendar app.", "info");
  };

  /* ----------------------------- Render ----------------------------- */
  const loading = eventsApi.loading && !eventsApi.data;
  if (loading) {
    return (
      <div>
        <PageHeader eyebrow="Plan" title="Calendar." description="Loading your deadlines, exams, and study blocks…" />
        <LoadingState rows={4} label="Loading calendar" />
      </div>
    );
  }
  if (eventsApi.error && !eventsApi.data) {
    return (
      <div>
        <PageHeader eyebrow="Plan" title="Calendar." />
        <ErrorState message={eventsApi.error} onRetry={eventsApi.reload} />
      </div>
    );
  }

  const upcoming = events.filter((event) => !event.completed && new Date(event.endAt || event.startAt).getTime() >= Date.now() - 86_400_000);
  const overdue = events.filter((event) => !event.completed && new Date(event.startAt).getTime() < Date.now() && (event.type === "deadline" || event.type === "exam"));
  const nextUp = [...upcoming].filter((event) => (event.type === "deadline" || event.type === "exam") && new Date(event.startAt).getTime() >= Date.now()).sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())[0];

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Plan"
        title="Calendar."
        description="Deadlines, exams, and study blocks in one place. Import a syllabus, break big projects into steps, and subscribe from any calendar app."
        actions={
          <>
            <Button variant="secondary" icon={<Upload className="h-4 w-4" />} onClick={() => { setImportTab("syllabus"); setImportOpen(true); }}>
              Import
            </Button>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setEventModal({ open: true, event: null, date: view === "day" ? cursor : view === "week" ? undefined : selectedDate })}>
              Add item
            </Button>
          </>
        }
      />

      {eventsApi.error && eventsApi.data && (
        <InlineNotice tone="warning" className="mb-4" action={<Button variant="secondary" size="sm" onClick={eventsApi.reload}>Refresh</Button>}>
          Showing saved calendar data. Latest changes could not load: {eventsApi.error}
        </InlineNotice>
      )}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-9">
          {/* Toolbar */}
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-1.5">
              {view !== "agenda" && (
                <>
                  <button type="button" className="btn-icon h-9 w-9 border border-line bg-surface" onClick={() => shift(-1)} aria-label={`Previous ${view}`}><ChevronLeft className="h-4 w-4" /></button>
                  <button type="button" className="btn-icon h-9 w-9 border border-line bg-surface" onClick={() => shift(1)} aria-label={`Next ${view}`}><ChevronRight className="h-4 w-4" /></button>
                  <button type="button" className="btn-secondary btn-sm ml-1" onClick={goToday}>Today</button>
                </>
              )}
              <h2 className="ml-2 truncate font-display text-2xl leading-none text-ink sm:text-[1.7rem]">{periodLabel}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Tabs
                items={[
                  { id: "month", label: "Month", icon: <LayoutGrid className="h-3.5 w-3.5" /> },
                  { id: "week", label: "Week", icon: <CalendarDays className="h-3.5 w-3.5" /> },
                  { id: "day", label: "Day", icon: <Clock className="h-3.5 w-3.5" /> },
                  { id: "agenda", label: "Agenda", icon: <List className="h-3.5 w-3.5" /> },
                ]}
                value={view}
                onChange={(next) => setView(next)}
                ariaLabel="Calendar view"
              />
            </div>
          </div>

          {/* -------------------------- Month view ------------------------- */}
          {view === "month" && (
            <MonthView
              cursor={cursor}
              selectedDate={selectedDate}
              onSelectDate={(day) => { setSelectedDate(day); setCursor(day); }}
              eventsOnDay={eventsOnDay}
              courseMap={courseMap}
              onOpenEvent={(event) => { setSteps([]); setDetailId(event.id); }}
              onAddOnDay={(day) => setEventModal({ open: true, event: null, date: day })}
            />
          )}

          {view === "month" && (
            <div className="mt-4">
              <DayList
                day={selectedDate}
                events={eventsOnDay(selectedDate)}
                courseMap={courseMap}
                onAdd={() => setEventModal({ open: true, event: null, date: selectedDate })}
                onOpenEvent={(event) => { setSteps([]); setDetailId(event.id); }}
                onToggle={toggleComplete}
                toggleBusyId={toggleBusyId}
                title={fullDateLabel(selectedDate)}
              />
            </div>
          )}

          {/* --------------------------- Week view ------------------------- */}
          {view === "week" && (
            <WeekView
              weekStart={startOfWeek(cursor)}
              today={new Date()}
              eventsOnDay={eventsOnDay}
              courseMap={courseMap}
              onOpenEvent={(event) => { setSteps([]); setDetailId(event.id); }}
              onAdd={(day) => setEventModal({ open: true, event: null, date: day })}
            />
          )}

          {/* --------------------------- Day view -------------------------- */}
          {view === "day" && (
            <DayList
              day={cursor}
              events={eventsOnDay(cursor)}
              courseMap={courseMap}
              onAdd={() => setEventModal({ open: true, event: null, date: cursor })}
              onOpenEvent={(event) => { setSteps([]); setDetailId(event.id); }}
              onToggle={toggleComplete}
              toggleBusyId={toggleBusyId}
              title={fullDateLabel(cursor)}
              large
            />
          )}

          {/* --------------------------- Agenda view ----------------------- */}
          {view === "agenda" && (
            <AgendaView
              events={events}
              courseMap={courseMap}
              sortMode={sortMode}
              onSort={setSortMode}
              showCompleted={showCompleted}
              onShowCompleted={setShowCompleted}
              onOpenEvent={(event) => { setSteps([]); setDetailId(event.id); }}
              onToggle={toggleComplete}
              toggleBusyId={toggleBusyId}
              onAdd={() => setEventModal({ open: true, event: null, date: new Date() })}
            />
          )}
        </div>

        {/* ------------------------------ Side rail ------------------------- */}
        <aside className="space-y-4 xl:col-span-3">
          <Card className="p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">This week at a glance</p>
                <h3 className="mt-1 text-[15px] font-bold text-ink">{upcoming.length} upcoming</h3>
              </div>
              <span className="icon-tile h-9 w-9 rounded-xl"><CalendarDays className="h-4 w-4 text-primary" aria-hidden="true" /></span>
            </div>
            <dl className="mt-3 space-y-2.5 text-sm">
              <div className="flex items-start justify-between gap-3">
                <dt className="shrink-0 text-muted">Overdue</dt>
                <dd className={cn("text-right font-semibold", overdue.length > 0 ? "text-danger" : "text-ink")}>{overdue.length === 0 ? "None" : `${overdue.length} item${overdue.length === 1 ? "" : "s"}`}</dd>
              </div>
              <div className="border-t border-line/70 pt-2.5">
                <dt className="text-muted">Next deadline or exam</dt>
                <dd className="mt-1">
                  {nextUp ? (
                    <>
                      <p className="font-semibold leading-snug text-ink">{nextUp.title}</p>
                      <p className="mt-0.5 text-xs text-muted">{relativeDay(nextUp.startAt)} · {formatTime(nextUp.startAt)}</p>
                    </>
                  ) : (
                    <span className="text-muted">Nothing due yet. Add dates from your syllabus.</span>
                  )}
                </dd>
              </div>
            </dl>
            {overdue.length > 0 && (
              <button type="button" className="link mt-3 inline-flex items-center gap-1 text-xs" onClick={() => { setView("agenda"); setSortMode("due"); }}>
                Review overdue items <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="section-label">Sync & export</p>
              <Download className="h-4 w-4 text-muted" aria-hidden="true" />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">Take your calendar anywhere. Import the .ics file once, or subscribe to a live read-only feed from Apple Calendar, Google Calendar, or Outlook.</p>
            <Button variant="secondary" size="sm" className="mt-3 w-full" icon={<Download className="h-3.5 w-3.5" />} onClick={downloadIcs}>
              Download .ics file
            </Button>
            <div className="mt-4 border-t border-line/70 pt-4">
              <label htmlFor="feed-url" className="label">Read-only feed URL</label>
              {feedApi.loading && !feedUrl ? (
                <div className="skeleton h-10 w-full" />
              ) : feedApi.error && !feedUrl ? (
                <div>
                  <p className="text-xs text-danger" role="alert">{feedApi.error}</p>
                  <Button variant="secondary" size="sm" className="mt-2" onClick={feedApi.reload}>Try again</Button>
                </div>
              ) : (
                <>
                  <Input id="feed-url" readOnly value={feedUrl} onFocus={(event) => event.currentTarget.select()} className="font-mono text-[11px]" aria-describedby="feed-hint" />
                  <p id="feed-hint" className="hint">Anyone with this URL can read your calendar. Keep it private. Your calendar app refreshes it about once an hour.</p>
                  <div className="mt-2.5 flex gap-2">
                    <Button variant="secondary" size="sm" className="flex-1" icon={copiedFeed ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />} onClick={copyFeed} disabled={!feedUrl}>
                      {copiedFeed ? "Copied" : "Copy URL"}
                    </Button>
                    <Button variant="ghost" size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => setRotateOpen(true)} title="Create a new feed URL and disable the old one">
                      Reset
                    </Button>
                  </div>
                </>
              )}
            </div>
          </Card>

          <Card className="p-5">
            <p className="section-label">Event colors</p>
            <ul className="mt-3 space-y-2 text-xs">
              {EVENT_TYPES.map((type) => (
                <li key={type.id} className="flex items-center gap-2 text-muted">
                  <span className={cn("h-2.5 w-2.5 rounded-full", typeStyles(type.id).dot)} aria-hidden="true" /> {type.label}
                </li>
              ))}
            </ul>
            <div className="mt-4 border-t border-line/70 pt-3 text-xs leading-relaxed text-muted">
              <p className="font-semibold text-ink">Planning tip</p>
              <p className="mt-1">Open a big project and choose <strong className="font-semibold text-ink">Break it into steps</strong>. Blue Book adds five check-in blocks working backward from the due date.</p>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              <Link to="/grades" className="link">Grades & GPA</Link>
              <Link to="/schedule" className="link">Schedule builder</Link>
            </div>
          </Card>
        </aside>
      </div>

      {/* ------------------------------ Modals ----------------------------- */}
      <ImportModal
        open={importOpen}
        tab={importTab}
        onTab={setImportTab}
        onClose={() => setImportOpen(false)}
        onRefresh={() => { eventsApi.reload(); coursesApi.reload(); }}
        onImported={(message, count) => {
          eventsApi.reload();
          coursesApi.reload();
          toast(message, "success");
          setImportOpen(false);
          if (count > 0) setView("agenda");
        }}
      />

      <EventFormModal
        open={eventModal.open}
        event={eventModal.event}
        initialDate={eventModal.date}
        courses={courses}
        onClose={() => setEventModal({ open: false, event: null })}
        onSaved={(event, created) => {
          upsertEvent(event);
          setEventModal({ open: false, event: null });
          toast(created ? "Added to your calendar." : "Calendar item updated.", "success");
          eventsApi.reload();
        }}
      />

      <Modal
        open={Boolean(detailEvent)}
        onClose={() => { setDetailId(null); setSteps([]); }}
        title={detailEvent?.title ?? "Calendar item"}
        description={detailEvent ? `${TYPE_LABEL[detailEvent.type] ?? detailEvent.type}${detailEvent.courseId && courseMap.get(detailEvent.courseId) ? ` · ${courseMap.get(detailEvent.courseId)!.name}` : ""}` : undefined}
        size="lg"
        footer={
          detailEvent ? (
            <>
              <Button variant="danger" className="sm:mr-auto" icon={<Trash2 className="h-4 w-4" />} onClick={() => setDeleteTarget(detailEvent)}>Delete</Button>
              <Button variant="secondary" icon={<CheckCircle2 className="h-4 w-4" />} loading={toggleBusyId === detailEvent.id} onClick={() => void toggleComplete(detailEvent)}>
                {detailEvent.completed ? "Mark not done" : "Mark done"}
              </Button>
              <Button icon={<Pencil className="h-4 w-4" />} onClick={() => { const target = detailEvent; setDetailId(null); setSteps([]); setEventModal({ open: true, event: target }); }}>Edit</Button>
            </>
          ) : undefined
        }
      >
        {detailEvent && (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={detailEvent.type === "exam" ? "danger" : detailEvent.type === "deadline" ? "lemon" : "primary"}>{TYPE_LABEL[detailEvent.type] ?? detailEvent.type}</Pill>
              {detailEvent.completed && <Pill tone="success" icon={<Check className="h-3 w-3" />}>Done</Pill>}
              {!detailEvent.completed && detailEvent.type === "deadline" && new Date(detailEvent.startAt).getTime() < Date.now() && <Pill tone="danger">Overdue</Pill>}
              {detailEvent.source === "syllabus" && <Pill tone="muted">From syllabus</Pill>}
              {detailEvent.source === "breakdown" && <Pill tone="muted">Project step</Pill>}
              {detailEvent.source === "import" && <Pill tone="muted">From CSV</Pill>}
              {detailEvent.source === "ics" && <Pill tone="muted">From school calendar</Pill>}
              {detailEvent.source === "ics-study" && <Pill tone="muted">Study block for a deadline</Pill>}
            </div>

            <dl className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-paper/70 px-3.5 py-3">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-muted">Due</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">{formatDateLong(detailEvent.startAt)}{detailEvent.allDay ? " · all day" : ` · ${formatTime(detailEvent.startAt)}`}</dd>
              </div>
              <div className="rounded-xl bg-paper/70 px-3.5 py-3">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-muted">Estimated effort</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">{formatMinutesLabel(detailEvent.effortMinutes)}</dd>
              </div>
              <div className="rounded-xl bg-paper/70 px-3.5 py-3">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-muted">Grade weight</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">{detailEvent.weight > 0 ? `${detailEvent.weight}% of the course grade` : "Not weighted"}</dd>
              </div>
              <div className="rounded-xl bg-paper/70 px-3.5 py-3">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-muted">Priority</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">{PRIORITY_LABEL[detailEvent.priority] ?? "Normal"}</dd>
              </div>
            </dl>

            {detailEvent.description && <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-ink/85">{detailEvent.description}</p>}

            {detailEvent.source === "breakdown" && (
              <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-4 text-sm leading-relaxed text-muted">
                <p className="font-semibold text-ink">This is a step in a bigger project.</p>
                {detailEvent.sourceId && events.some((item) => item.id === detailEvent.sourceId) ? (
                  <p className="mt-1">
                    Part of{" "}
                    <button type="button" className="link" onClick={() => { setSteps([]); setDetailId(detailEvent.sourceId); }}>
                      {events.find((item) => item.id === detailEvent.sourceId)?.title}
                    </button>
                    . Open the main project to see all its steps.
                  </p>
                ) : (
                  <p className="mt-1">The main project is no longer on your calendar, but this step still is. You can delete it if you no longer need it.</p>
                )}
              </div>
            )}

            {detailEvent.source !== "breakdown" && (
              <div className="mt-5 rounded-2xl border border-primary/20 bg-primary/[0.045] p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-ink">Break it into steps</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">Turn this into five smaller blocks with check-in dates that work backward from the due date. Each step is added to your calendar, and you can move or edit any of them.</p>
                    {steps.length === 0 && (
                      <Button className="mt-3" size="sm" loading={stepBusy} icon={!stepBusy ? <Sparkles className="h-3.5 w-3.5" /> : undefined} onClick={() => void runBreakdown(detailEvent)}>
                        Break into steps
                      </Button>
                    )}
                  </div>
                </div>
                {(steps.length > 0 || events.some((item) => item.source === "breakdown" && item.sourceId === detailEvent.id)) && (() => {
                  const list = steps.length > 0 ? steps : events.filter((item) => item.source === "breakdown" && item.sourceId === detailEvent.id).sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
                  return (
                    <ol className="mt-4 space-y-2">
                      {list.map((step, index) => (
                        <li key={step.id}>
                          <button type="button" onClick={() => { setSteps([]); setDetailId(step.id); }} className="flex w-full items-start gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-left transition hover:border-primary/40">
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-lemon text-[11px] font-bold text-[#12151f]">{index + 1}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold text-ink">{step.title}</span>
                              <span className="mt-0.5 block text-xs text-muted">{formatDate(step.startAt, { weekday: "short" })} · {formatTime(step.startAt)} · {formatMinutesLabel(step.effortMinutes)}</span>
                            </span>
                            <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ol>
                  );
                })()}
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title="Delete this calendar item?" confirmLabel="Delete" busy={deleteBusy}>
        <p>“{deleteTarget?.title}” will be removed from your calendar. Steps already created from a project stay on the calendar unless you delete them too.</p>
      </ConfirmDialog>

      <ConfirmDialog open={rotateOpen} onClose={() => setRotateOpen(false)} onConfirm={rotateFeed} title="Reset your calendar feed URL?" confirmLabel="Create a new URL" busy={rotateBusy}>
        <p>The old URL stops working right away. Any calendar app subscribed to the old URL will show an error until you paste in the new one.</p>
      </ConfirmDialog>
    </div>
  );
}

/* ============================ Month view ============================ */

function MonthView({
  cursor, selectedDate, onSelectDate, eventsOnDay, courseMap, onOpenEvent, onAddOnDay,
}: {
  cursor: Date; selectedDate: Date; onSelectDate: (d: Date) => void;
  eventsOnDay: (d: Date) => CalendarEvent[]; courseMap: Map<string, CourseLite>;
  onOpenEvent: (e: CalendarEvent) => void; onAddOnDay: (d: Date) => void;
}) {
  const monthStart = startOfMonth(cursor);
  const gridStart = startOfWeek(monthStart);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const today = new Date();

  return (
    <Card className="overflow-hidden">
      <div className="grid grid-cols-7 border-b border-line bg-paper/60">
        {DAY_NAMES.map((day) => (
          <div key={day} className="px-1 py-2 text-center text-[10px] font-bold uppercase tracking-wider text-muted sm:text-[11px]">{day}</div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((day, index) => {
          const inMonth = day.getMonth() === cursor.getMonth();
          const isToday = sameDay(day, today);
          const isSelected = sameDay(day, selectedDate);
          const dayEvents = eventsOnDay(day);
          const dateLabel = day.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
          return (
            <div
              key={index}
              className={cn(
                "group relative min-h-[84px] border-b border-r border-line/70 p-1.5 sm:min-h-[112px] sm:p-2 [&:nth-child(7n)]:border-r-0",
                !inMonth && "bg-paper/40",
                isSelected && "bg-primary/[0.055] ring-2 ring-inset ring-primary/40",
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => onSelectDate(day)}
                  aria-label={`${dateLabel}${dayEvents.length ? `, ${dayEvents.length} item${dayEvents.length === 1 ? "" : "s"}` : ", no items"}`}
                  aria-pressed={isSelected}
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition hover:bg-ink/[0.07]",
                    isToday ? "bg-primary text-primary-ink hover:bg-primary" : inMonth ? "text-ink" : "text-faint",
                  )}
                >
                  {day.getDate()}
                </button>
                <button
                  type="button"
                  onClick={() => { onSelectDate(day); onAddOnDay(day); }}
                  className="flex h-6 w-6 items-center justify-center rounded-lg text-faint transition hover:bg-ink/[0.07] hover:text-primary sm:opacity-0 sm:focus:opacity-100 sm:group-hover:opacity-100"
                  aria-label={`Add item on ${dateLabel}`}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              {/* Mobile: compact event dots/count */}
              <div className="mt-1 space-y-0.5 sm:hidden">
                {dayEvents.slice(0, 3).map((event) => {
                  const style = typeStyles(event.type);
                  return <button key={event.id} type="button" onClick={() => onOpenEvent(event)} className={cn("flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[9px] font-semibold leading-tight", style.bg, style.fg)} aria-label={`${event.title} on ${dateLabel}`}><span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", style.dot)} aria-hidden="true" /><span className="truncate">{event.title}</span></button>;
                })}
                {dayEvents.length > 3 && <p className="px-1 text-[9px] font-bold text-muted">+{dayEvents.length - 3} more</p>}
              </div>
              {/* Desktop: event chips */}
              <div className="mt-1 hidden space-y-1 sm:block">
                {dayEvents.slice(0, 3).map((event) => {
                  const style = typeStyles(event.type);
                  const course = event.courseId ? courseMap.get(event.courseId) : null;
                  return (
                    <button
                      key={event.id}
                      type="button"
                      onClick={() => onOpenEvent(event)}
                      className={cn("flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-[10.5px] font-semibold leading-tight transition hover:brightness-95", style.bg, style.fg, event.completed && "line-through opacity-55")}
                      title={`${event.title}${course ? ` · ${course.name}` : ""}${event.allDay ? "" : ` · ${formatTime(event.startAt)}`}`}
                    >
                      {course && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: courseHex(course.color) }} aria-hidden="true" />}
                      {!event.allDay && <span className="shrink-0 tabular-nums opacity-70">{formatTime(event.startAt).replace(":00", "")}</span>}
                      <span className="truncate">{event.title}</span>
                    </button>
                  );
                })}
                {dayEvents.length > 3 && <p className="px-1 text-[10px] font-bold text-muted">+{dayEvents.length - 3} more — open the day</p>}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/* ============================= Week view ============================ */

function WeekView({
  weekStart, today, eventsOnDay, courseMap, onOpenEvent, onAdd,
}: {
  weekStart: Date; today: Date; eventsOnDay: (d: Date) => CalendarEvent[]; courseMap: Map<string, CourseLite>;
  onOpenEvent: (e: CalendarEvent) => void; onAdd: (d: Date) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-7">
      {days.map((day) => {
        const dayEvents = eventsOnDay(day);
        const isToday = sameDay(day, today);
        return (
          <div key={day.toISOString()} className={cn("flex min-h-[170px] flex-col rounded-2xl border p-2.5", isToday ? "border-primary/40 bg-primary/[0.045]" : "border-line bg-surface")}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <div>
                <p className={cn("text-[10px] font-bold uppercase tracking-wider", isToday ? "text-primary" : "text-muted")}>{DAY_NAMES[(day.getDay() + 6) % 7]}</p>
                <p className={cn("font-display text-2xl leading-none", isToday ? "text-primary" : "text-ink")}>{day.getDate()}</p>
              </div>
              <button type="button" onClick={() => onAdd(day)} className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition hover:bg-primary/10 hover:text-primary" aria-label={`Add item on ${shortDateLabel(day)}`}>
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-1 flex-col gap-1.5">
              {dayEvents.length === 0 && (
                <button type="button" onClick={() => onAdd(day)} className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-line px-2 py-4 text-center text-[11px] leading-snug text-faint transition hover:border-primary/40 hover:text-primary">
                  Nothing planned. Add one.
                </button>
              )}
              {dayEvents.map((event) => {
                const style = typeStyles(event.type);
                const course = event.courseId ? courseMap.get(event.courseId) : null;
                return (
                  <button key={event.id} type="button" onClick={() => onOpenEvent(event)} className={cn("w-full rounded-xl px-2.5 py-2 text-left transition hover:-translate-y-0.5", style.bg)}>
                    <span className={cn("flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider", style.fg)}>
                      {course && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: courseHex(course.color) }} aria-hidden="true" />}
                      {event.allDay ? "All day" : formatTime(event.startAt)}
                    </span>
                    <span className={cn("mt-0.5 block text-[13px] font-semibold leading-snug", style.fg, event.completed && "line-through opacity-60")}>{event.title}</span>
                    {course && <span className="mt-0.5 block truncate text-[10.5px] font-medium opacity-70">{course.code || course.name}</span>}
                    <span className="mt-1 flex flex-wrap items-center gap-1">
                      {event.weight > 0 && <span className="rounded-full bg-surface/70 px-1.5 py-0.5 text-[9px] font-bold text-ink">{event.weight}%</span>}
                      <span className="rounded-full bg-surface/70 px-1.5 py-0.5 text-[9px] font-bold text-ink">{formatMinutesLabel(event.effortMinutes)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ======================== Day list (month + day) ===================== */

function DayList({
  day, events, courseMap, onAdd, onOpenEvent, onToggle, toggleBusyId, title, large,
}: {
  day: Date; events: CalendarEvent[]; courseMap: Map<string, CourseLite>; onAdd: () => void; onOpenEvent: (e: CalendarEvent) => void;
  onToggle: (e: CalendarEvent) => void; toggleBusyId: string | null; title: string; large?: boolean;
}) {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-line bg-paper/45 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div>
          <p className="section-label">{large ? "Day plan" : "Selected day"}</p>
          <h3 className="mt-0.5 font-display text-2xl leading-tight text-ink">{title}</h3>
          <p className="mt-0.5 text-xs text-muted">{events.length === 0 ? "No items on this day." : `${events.length} item${events.length === 1 ? "" : "s"} · ${formatMinutesLabel(events.reduce((sum, event) => sum + event.effortMinutes, 0))} of estimated effort`}</p>
        </div>
        <Button variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={onAdd} className="shrink-0 self-start sm:self-auto">Add item</Button>
      </div>
      {events.length === 0 ? (
        <div className="flex flex-col items-center px-5 py-9 text-center">
          <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-paper text-primary"><CalendarPlus className="h-5 w-5" aria-hidden="true" /></span>
          <p className="text-sm font-semibold text-ink">A clear day</p>
          <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">Nothing due. If something is coming up, add it now so it does not surprise you later.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line/70">
          {events.map((event) => {
            const style = typeStyles(event.type);
            const course = event.courseId ? courseMap.get(event.courseId) : null;
            return (
              <li key={event.id} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                <button
                  type="button"
                  onClick={() => onToggle(event)}
                  disabled={toggleBusyId === event.id}
                  className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition disabled:opacity-50", event.completed ? "border-success bg-success text-white" : "border-line text-transparent hover:border-primary")}
                  aria-label={event.completed ? `Mark ${event.title} as not done` : `Mark ${event.title} as done`}
                  aria-pressed={event.completed}
                >
                  {toggleBusyId === event.id ? <Loader2 className="h-3 w-3 animate-spin text-muted" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                </button>
                <button type="button" onClick={() => onOpenEvent(event)} className="min-w-0 flex-1 text-left">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={cn("text-[15px] font-bold leading-snug text-ink", event.completed && "line-through opacity-55")}>{event.title}</span>
                    {event.type === "exam" && <Pill tone="danger" className="!py-0.5 !text-[10px]">Exam</Pill>}
                    {event.source === "breakdown" && <Pill tone="muted" className="!py-0.5 !text-[10px]">Step</Pill>}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                    <span className={cn("inline-flex items-center gap-1 font-semibold", style.fg)}><span className={cn("h-2 w-2 rounded-full", style.dot)} aria-hidden="true" />{event.allDay ? "All day" : formatTime(event.startAt)}</span>
                    {course && <span>{course.name}</span>}
                    {event.weight > 0 && <span>{event.weight}% of grade</span>}
                    <span>{formatMinutesLabel(event.effortMinutes)}</span>
                    {event.priority === 1 && <span className="inline-flex items-center gap-1 font-semibold text-coral"><Flag className="h-3 w-3" aria-hidden="true" /> High priority</span>}
                  </span>
                </button>
                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/* ============================= Agenda view ========================== */

function AgendaView({
  events, courseMap, sortMode, onSort, showCompleted, onShowCompleted, onOpenEvent, onToggle, toggleBusyId, onAdd,
}: {
  events: CalendarEvent[]; courseMap: Map<string, CourseLite>; sortMode: "smart" | "due" | "weight" | "effort";
  onSort: (mode: "smart" | "due" | "weight" | "effort") => void; showCompleted: boolean; onShowCompleted: (next: boolean) => void;
  onOpenEvent: (e: CalendarEvent) => void; onToggle: (e: CalendarEvent) => void; toggleBusyId: string | null; onAdd: () => void;
}) {
  const open = events.filter((event) => !event.completed);
  const completed = events.filter((event) => event.completed);
  const score = (event: CalendarEvent) => {
    const days = (new Date(event.startAt).getTime() - Date.now()) / 86_400_000;
    const urgency = days <= 1 ? 60 : days <= 3 ? 45 : days <= 7 ? 30 : days <= 14 ? 18 : 8;
    const weight = event.weight * 1.2;
    const effort = Math.min(20, event.effortMinutes / 15);
    const priority = event.priority === 1 ? 15 : event.priority === 3 ? -5 : 0;
    return urgency + weight + effort + priority;
  };
  const sorted = [...open].sort((a, b) => {
    if (sortMode === "due") return new Date(a.startAt).getTime() - new Date(b.startAt).getTime();
    if (sortMode === "weight") return b.weight - a.weight || new Date(a.startAt).getTime() - new Date(b.startAt).getTime();
    if (sortMode === "effort") return b.effortMinutes - a.effortMinutes || new Date(a.startAt).getTime() - new Date(b.startAt).getTime();
    return score(b) - score(a);
  });

  return (
    <div className="space-y-4">
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between sm:p-5">
        <div>
          <label htmlFor="agenda-sort" className="label">Sort by</label>
          <Select id="agenda-sort" value={sortMode} onChange={(event) => onSort(event.target.value as typeof sortMode)} className="w-full sm:w-64">
            <option value="smart">Smart order (due date + weight + effort)</option>
            <option value="due">Due date (soonest first)</option>
            <option value="weight">Grade weight (highest first)</option>
            <option value="effort">Effort (longest first)</option>
          </Select>
        </div>
        <p className="max-w-md text-xs leading-relaxed text-muted">
          {sortMode === "smart"
            ? "Smart order puts soon deadlines first, then boosts big grade weights, longer tasks, and high-priority items. It’s a suggestion, not a rule."
            : sortMode === "due"
              ? "Soonest due date first. Overdue items appear at the top."
              : sortMode === "weight"
                ? "Highest grade weight first. Useful when you can only do one thing tonight."
                : "Longest estimated effort first. Good for planning a study block."}
        </p>
      </Card>

      {open.length === 0 && completed.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-6 w-6" />}
          title="Nothing on your calendar yet"
          description="Import a syllabus to pull in dates and grading weights, add one item by hand, or import a CSV of deadlines."
          action={<Button icon={<Plus className="h-4 w-4" />} onClick={onAdd}>Add your first item</Button>}
        />
      ) : (
        <>
          {sorted.length === 0 ? (
            <EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title="Everything is done" description="Nothing is waiting on your calendar. Add the next deadline when you learn about it." action={<Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={onAdd}>Add item</Button>} />
          ) : (
            <Card className="overflow-hidden">
              <ul className="divide-y divide-line/70">
                {sorted.map((event) => {
                  const style = typeStyles(event.type);
                  const course = event.courseId ? courseMap.get(event.courseId) : null;
                  const due = new Date(event.startAt).getTime();
                  const isOverdue = due < Date.now() && (event.type === "deadline" || event.type === "exam");
                  const isSoon = !isOverdue && due - Date.now() < 2 * 86_400_000;
                  const date = new Date(event.startAt);
                  return (
                    <li key={event.id} className="flex items-start gap-3 px-4 py-3.5 transition hover:bg-paper/40 sm:px-5">
                      <button
                        type="button"
                        onClick={() => onToggle(event)}
                        disabled={toggleBusyId === event.id}
                        className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-line text-transparent transition hover:border-primary disabled:opacity-50"
                        aria-label={`Mark ${event.title} as done`}
                      >
                        {toggleBusyId === event.id ? <Loader2 className="h-3 w-3 animate-spin text-muted" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                      </button>
                      <span className={cn("mt-0.5 flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border text-center", isOverdue ? "border-danger/30 bg-danger/10 text-danger" : isSoon ? "border-lemon bg-lemon text-[#12151f]" : "border-line bg-paper text-ink")}>
                        <span className="text-[9px] font-bold uppercase tracking-wider opacity-70">{date.toLocaleDateString("en-US", { month: "short" })}</span>
                        <span className="font-display text-2xl leading-none">{date.getDate()}</span>
                      </span>
                      <button type="button" onClick={() => onOpenEvent(event)} className="min-w-0 flex-1 text-left">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-[15px] font-bold leading-snug text-ink">{event.title}</span>
                          {isOverdue && <Pill tone="danger" className="!py-0.5 !text-[10px]">Overdue</Pill>}
                          {event.type === "exam" && <Pill tone="danger" className="!py-0.5 !text-[10px]">Exam</Pill>}
                          {event.source === "breakdown" && <Pill tone="muted" className="!py-0.5 !text-[10px]">Step</Pill>}
                          {event.priority === 1 && <Pill tone="lemon" className="!py-0.5 !text-[10px]"><Flag className="h-2.5 w-2.5" aria-hidden="true" /> High</Pill>}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                          <span className={cn("inline-flex items-center gap-1 font-semibold", style.fg)}><span className={cn("h-2 w-2 rounded-full", style.dot)} aria-hidden="true" />{relativeDay(event.startAt)} · {event.allDay ? "all day" : formatTime(event.startAt)}</span>
                          {course && <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: courseHex(course.color) }} aria-hidden="true" />{course.name}</span>}
                          {event.weight > 0 && <span>{event.weight}% of grade</span>}
                          <span>{formatMinutesLabel(event.effortMinutes)}</span>
                        </span>
                      </button>
                      <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {completed.length > 0 && (
            <div>
              <button type="button" className="btn-secondary btn-sm" onClick={() => onShowCompleted(!showCompleted)} aria-expanded={showCompleted}>
                {showCompleted ? "Hide" : "Show"} {completed.length} completed item{completed.length === 1 ? "" : "s"}
              </button>
              {showCompleted && (
                <Card className="mt-3 overflow-hidden">
                  <ul className="divide-y divide-line/70">
                    {completed.map((event) => (
                      <li key={event.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                        <button type="button" onClick={() => onToggle(event)} disabled={toggleBusyId === event.id} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-success bg-success text-white" aria-label={`Mark ${event.title} as not done`}>
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => onOpenEvent(event)} className="min-w-0 flex-1 text-left text-sm font-medium text-muted line-through">{event.title}</button>
                        <span className="shrink-0 text-[11px] text-faint">{formatDate(event.startAt)}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ========================== Event form modal ========================= */

interface EventFormState {
  title: string; type: string; courseId: string; date: string; time: string; allDay: boolean;
  effortMinutes: string; weight: string; priority: string; description: string;
}

function EventFormModal({
  open, event, initialDate, courses, onClose, onSaved,
}: {
  open: boolean; event: CalendarEvent | null; initialDate?: Date; courses: CourseLite[];
  onClose: () => void; onSaved: (event: CalendarEvent, created: boolean) => void;
}) {
  const [form, setForm] = useState<EventFormState>({ title: "", type: "deadline", courseId: "", date: isoDate(), time: "23:59", allDay: false, effortMinutes: "60", weight: "0", priority: "2", description: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError("");
    if (event) {
      setForm({
        title: event.title, type: event.type, courseId: event.courseId ?? "",
        date: isoDate(new Date(event.startAt)), time: localTimeValue(event.startAt), allDay: event.allDay,
        effortMinutes: String(event.effortMinutes || 60), weight: String(event.weight || 0), priority: String(event.priority || 2), description: event.description ?? "",
      });
    } else {
      const base = initialDate ? startOfDay(initialDate) : startOfDay(new Date());
      setForm({ title: "", type: "deadline", courseId: "", date: isoDate(base), time: "23:59", allDay: false, effortMinutes: "60", weight: "0", priority: "2", description: "" });
    }
  }, [open, event, initialDate]);

  const set = <K extends keyof EventFormState>(key: K, value: EventFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
    setFormError("");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!form.title.trim()) next.title = "Add a title, like “Problem Set 3” or “BIOL 201 Midterm”.";
    else if (form.title.trim().length > 160) next.title = "Keep the title under 160 characters.";
    const dateObj = /^\d{4}-\d{2}-\d{2}$/.test(form.date) ? new Date(`${form.date}T00:00:00`) : null;
    if (!dateObj || Number.isNaN(dateObj.getTime())) next.date = "Pick a due date.";
    if (!form.allDay && !/^\d{2}:\d{2}$/.test(form.time)) next.time = "Pick a start time.";
    const effort = Number(form.effortMinutes);
    if (form.effortMinutes === "" || !Number.isFinite(effort) || effort < 5 || effort > 1200) next.effortMinutes = "Enter effort from 5 to 1200 minutes.";
    const weight = Number(form.weight || 0);
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) next.weight = "Weight must be between 0 and 100.";
    if (Object.keys(next).length > 0) {
      setErrors(next);
      setFormError("Check the highlighted fields and try again.");
      return;
    }
    const start = new Date(`${form.date}T${form.allDay ? "00:00" : form.time}:00`);
    if (Number.isNaN(start.getTime())) {
      setErrors({ date: "That date and time is not valid." });
      setFormError("Check the date and time.");
      return;
    }
    const end = form.allDay ? new Date(`${form.date}T23:59:00`) : new Date(start.getTime() + Math.round(effort) * 60_000);
    const payload: Record<string, unknown> = {
      title: form.title.trim(), description: form.description.trim(), startAt: start.toISOString(), endAt: end.toISOString(), allDay: form.allDay,
      type: form.type, priority: Number(form.priority), weight: weight || 0, effortMinutes: Math.round(effort), courseId: form.courseId || null,
    };

    setBusy(true);
    try {
      const result = event
        ? await api<{ event: CalendarEvent }>(`/api/calendar/events/${event.id}`, { method: "PATCH", body: payload })
        : await api<{ event: CalendarEvent }>("/api/calendar/events", { method: "POST", body: payload });
      onSaved(result.event, !event);
    } catch (err) {
      let message = errorMessage(err);
      if (err instanceof ApiError && err.fields) {
        const mapped: Record<string, string> = {};
        for (const [key, value] of Object.entries(err.fields)) mapped[key === "startAt" || key === "endAt" ? "date" : key] = value;
        setErrors(mapped);
      }
      if (message) setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title={event ? "Edit calendar item" : "Add to calendar"}
      description={event ? "Change any detail. Steps you already created from a project stay as they are." : "A deadline, exam, study block, class, or personal reminder."}
      size="lg"
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
        <Field label="Title" htmlFor="event-title" error={errors.title}>
          <Input id="event-title" value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Problem Set 3" invalid={Boolean(errors.title)} maxLength={160} autoFocus data-autofocus />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Type" htmlFor="event-type">
            <Select id="event-type" value={form.type} onChange={(e) => set("type", e.target.value)}>
              {EVENT_TYPES.map((type) => <option key={type.id} value={type.id}>{type.label}</option>)}
            </Select>
          </Field>
          <Field label="Course" htmlFor="event-course" optional>
            <Select id="event-course" value={form.courseId} onChange={(e) => set("courseId", e.target.value)}>
              <option value="">No course</option>
              {courses.map((course) => <option key={course.id} value={course.id}>{course.code ? `${course.code} — ` : ""}{course.name}</option>)}
            </Select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Due date" htmlFor="event-date" error={errors.date}>
            <Input id="event-date" type="date" value={form.date} onChange={(e) => set("date", e.target.value)} invalid={Boolean(errors.date)} />
          </Field>
          <Field label="Start time" htmlFor="event-time" error={errors.time} hint={form.allDay ? "All-day items are due at the end of the day." : undefined}>
            <Input id="event-time" type="time" value={form.time} onChange={(e) => set("time", e.target.value)} disabled={form.allDay} invalid={Boolean(errors.time)} />
          </Field>
        </div>
        <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-line bg-paper/50 px-3.5 py-3 text-sm">
          <input type="checkbox" checked={form.allDay} onChange={(e) => { set("allDay", e.target.checked); if (e.target.checked) { set("type", form.type); } }} className="h-4 w-4 accent-[rgb(var(--primary))]" />
          <span>
            <span className="block font-semibold text-ink">All-day item</span>
            <span className="block text-xs text-muted">No specific time. Shows at the top of the day and uses the full date range in exported calendars.</span>
          </span>
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Estimated effort (minutes)" htmlFor="event-effort" error={errors.effortMinutes} hint="5 to 1200 minutes.">
            <Input id="event-effort" type="number" inputMode="numeric" min={5} max={1200} step={5} value={form.effortMinutes} onChange={(e) => set("effortMinutes", e.target.value)} invalid={Boolean(errors.effortMinutes)} />
          </Field>
          <Field label="Weight of course grade (%)" htmlFor="event-weight" error={errors.weight} hint="0 if it is not graded.">
            <Input id="event-weight" type="number" inputMode="decimal" min={0} max={100} step="0.5" value={form.weight} onChange={(e) => set("weight", e.target.value)} invalid={Boolean(errors.weight)} />
          </Field>
          <Field label="Priority" htmlFor="event-priority">
            <Select id="event-priority" value={form.priority} onChange={(e) => set("priority", e.target.value)}>
              <option value="1">High</option>
              <option value="2">Normal</option>
              <option value="3">Low</option>
            </Select>
          </Field>
        </div>
        <Field label="Notes" htmlFor="event-description" optional hint="What is being asked? Anything you want to remember when you open this later.">
          <Textarea id="event-description" value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="e.g. Chapters 4–6, show all work, submit on the course site." maxLength={4000} />
        </Field>
        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" loading={busy} icon={!busy ? (event ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />) : undefined}>{event ? "Save changes" : "Add to calendar"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/* ============================ Import modal =========================== */

function ImportModal({
  open, tab, onTab, onClose, onImported, onRefresh,
}: {
  open: boolean; tab: "syllabus" | "csv" | "ics"; onTab: (tab: "syllabus" | "csv" | "ics") => void;
  onClose: () => void; onImported: (message: string, count: number) => void; onRefresh: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import to your calendar"
      description="Use a syllabus for dates and grading weights, a CSV for anything it misses, or an .ics feed from Canvas, Blackboard, or Google Classroom."
      size="xl"
    >
      <Tabs
        items={[
          { id: "syllabus", label: "Upload syllabus", icon: <FileText className="h-3.5 w-3.5" /> },
          { id: "csv", label: "Import CSV", icon: <Upload className="h-3.5 w-3.5" /> },
          { id: "ics", label: "School calendar (.ics)", icon: <Link2 className="h-3.5 w-3.5" /> },
        ]}
        value={tab}
        onChange={onTab}
        ariaLabel="Import type"
        className="mb-5"
      />
      {tab === "syllabus" ? <SyllabusImport onClose={onClose} onImported={onImported} /> : tab === "csv" ? <CsvImport onClose={onClose} onImported={onImported} /> : <IcsImport onClose={onClose} onRefresh={onRefresh} />}
    </Modal>
  );
}

/* ------------------------ School calendar (.ics) ---------------------- */

interface IcsImportResult {
  imported: number; updated: number; skipped: number; studyBlocks: number; sourceEvents: number;
  events: CalendarEvent[];
}

function IcsImport({ onClose, onRefresh }: { onClose: () => void; onRefresh: () => void }) {
  const { toast } = useApp();
  const [mode, setMode] = useState<"url" | "file">("url");
  const [url, setUrl] = useState("");
  const [fileText, setFileText] = useState("");
  const [fileName, setFileName] = useState("");
  const [addStudyBlocks, setAddStudyBlocks] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<IcsImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const chooseFile = async (file: File | null | undefined) => {
    if (!file) return;
    setError("");
    setResult(null);
    if (!/\.ics$/i.test(file.name) && file.type !== "text/calendar" && !file.type.startsWith("text/")) {
      setError("Choose an .ics calendar file exported from Canvas, Blackboard, Google Classroom, or another calendar.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setError("That calendar file is larger than 3 MB. Export a shorter date range from your school calendar.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) { setError("That calendar file is empty."); return; }
      if (!/BEGIN:VCALENDAR/i.test(text)) { setError("That file does not look like an .ics calendar. Choose a file that starts with BEGIN:VCALENDAR."); return; }
      setFileText(text);
      setFileName(file.name);
      setMode("file");
    } catch {
      setError("The file could not be read. Try exporting it again.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (mode === "url" && !url.trim()) { setError("Paste a school calendar feed link first."); return; }
    if (mode === "file" && !fileText.trim()) { setError("Choose an .ics file first."); return; }
    if (mode === "url" && !/^https?:\/\//i.test(url.trim())) { setError("The feed link must start with https:// or http://."); return; }
    setBusy(true);
    try {
      const body = mode === "url" ? { url: url.trim(), addStudyBlocks } : { text: fileText, addStudyBlocks };
      const response = await api<IcsImportResult>("/api/calendar/import/ics", { method: "POST", body, cache: false, queue: false });
      setResult(response);
      onRefresh();
      toast(`School calendar imported: ${response.imported} added, ${response.updated} updated${response.studyBlocks ? `, ${response.studyBlocks} study blocks` : ""}.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div className="space-y-4">
        <InlineNotice tone="success">
          <strong className="font-semibold">Calendar imported.</strong> {result.imported} new item{result.imported === 1 ? "" : "s"} added, {result.updated} updated{result.studyBlocks > 0 ? `, and ${result.studyBlocks} study block${result.studyBlocks === 1 ? "" : "s"} added` : ""}.
          {result.skipped > 0 && ` ${result.skipped} entr${result.skipped === 1 ? "y was" : "ies were"} skipped because they had no title or usable date.`}
        </InlineNotice>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: "New items", value: result.imported },
            { label: "Updated", value: result.updated },
            { label: "Study blocks", value: result.studyBlocks },
            { label: "Skipped", value: result.skipped },
          ].map((item) => (
            <div key={item.label} className="rounded-2xl border border-line bg-paper/50 px-3.5 py-3">
              <p className="font-display text-3xl leading-none text-ink">{item.value}</p>
              <p className="mt-1 text-[11px] font-semibold text-muted">{item.label}</p>
            </div>
          ))}
        </div>
        {result.events.length > 0 && (
          <div>
            <p className="section-label mb-2">Imported dates</p>
            <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {result.events.slice(0, 12).map((event) => (
                <li key={event.id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-paper/40 px-3.5 py-2.5 text-sm">
                  <span className="truncate font-semibold text-ink">{event.title}</span>
                  <span className="shrink-0 text-xs text-muted">{formatDate(event.startAt)}</span>
                </li>
              ))}
            </ul>
            {result.events.length > 12 && <p className="mt-1.5 text-xs text-muted">Plus {result.events.length - 12} more on your calendar. Open Agenda view to see them all.</p>}
          </div>
        )}
        <div className="rounded-2xl border border-line bg-paper/50 px-4 py-3 text-xs leading-relaxed text-muted">
          Importing the same feed again updates matching events instead of making duplicates. School calendars are read-only here; changes you make in Blue Book do not go back to Canvas, Blackboard, or Google Classroom.
        </div>
        <div className="flex justify-end border-t border-line pt-4">
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      <div className="rounded-2xl border border-line bg-paper/50 p-4">
        <p className="text-sm font-bold text-ink">1. Choose your school calendar</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">Canvas, Blackboard, and Google Classroom can share or export a calendar feed (.ics). Paste the feed link, or download the .ics file and upload it here.</p>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Calendar source">
          <button type="button" onClick={() => { setMode("url"); setError(""); }} aria-pressed={mode === "url"} className={cn("btn-sm rounded-full border px-3.5 py-1.5 text-xs font-semibold transition", mode === "url" ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-muted hover:text-ink")}>Paste feed URL</button>
          <button type="button" onClick={() => { setMode("file"); setError(""); }} aria-pressed={mode === "file"} className={cn("btn-sm rounded-full border px-3.5 py-1.5 text-xs font-semibold transition", mode === "file" ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-muted hover:text-ink")}>Upload .ics file</button>
        </div>
        {mode === "url" ? (
          <div className="mt-3">
            <Field label="Calendar feed URL" htmlFor="ics-url" hint="Public feeds only. Links to local or private network addresses are blocked. Your link is sent to your Blue Book server to download the calendar.">
              <Input id="ics-url" type="url" inputMode="url" autoComplete="off" value={url} onChange={(event) => { setUrl(event.target.value); setError(""); }} placeholder="https://canvas.instructure.com/calendar.ics?feed=…" maxLength={2000} />
            </Field>
          </div>
        ) : (
          <div className="mt-3">
            <label className={cn("btn-secondary btn-sm cursor-pointer", busy && "pointer-events-none opacity-60")}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" /> {fileName ? "Choose a different .ics file" : "Choose .ics file"}
              <input ref={fileRef} type="file" accept=".ics,text/calendar" className="sr-only" onChange={(event) => void chooseFile(event.target.files?.[0])} />
            </label>
            {fileName && <p className="mt-2 text-xs font-semibold text-ink">Selected: {fileName}</p>}
            <p className="mt-1.5 text-xs leading-relaxed text-muted">Up to 3 MB. Most school calendars export the whole term in a small file.</p>
          </div>
        )}
      </div>
      <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-paper/50 px-3.5 py-3 text-sm">
        <input type="checkbox" checked={addStudyBlocks} onChange={(event) => setAddStudyBlocks(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
        <span>
          <span className="block font-semibold text-ink">Add study blocks for deadlines and exams</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-muted">Blue Book adds a 45-minute study block before each deadline and a 90-minute block before each exam that is still ahead. Study blocks work like normal calendar items and can be edited or deleted.</span>
        </span>
      </label>
      <div className="rounded-2xl border border-line bg-paper/50 px-4 py-3 text-xs leading-relaxed text-muted">
        Exam words like “midterm”, “final”, “exam”, “quiz”, and “test” become exam items; other dates become deadlines. Importing the same feed again updates matching items instead of making duplicates.
      </div>
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={busy || (mode === "url" ? !url.trim() : !fileText.trim())} icon={!busy ? <Upload className="h-4 w-4" /> : undefined}>
          {busy ? "Importing calendar…" : "Import school calendar"}
        </Button>
      </div>
    </form>
  );
}

interface DraftEventRow { key: string; title: string; date: string; type: "deadline" | "exam" | "study"; weight: string; effort: string; description: string }
interface DraftCategoryRow { key: string; name: string; weight: string }

function SyllabusImport({ onClose, onImported }: { onClose: () => void; onImported: (message: string, count: number) => void }) {
  const { toast } = useApp();
  const [step, setStep] = useState<"input" | "review">("input");
  const [text, setText] = useState("");
  const [courseName, setCourseName] = useState("");
  const [parseBusy, setParseBusy] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [mockNotice, setMockNotice] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [draftCourse, setDraftCourse] = useState({ name: "", code: "", credits: "3" });
  const [rows, setRows] = useState<DraftEventRow[]>([]);
  const [grading, setGrading] = useState<DraftCategoryRow[]>([]);
  const [commitBusy, setCommitBusy] = useState(false);
  const [commitError, setCommitError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const handleFile = async (file: File | null) => {
    if (!file) return;
    setError("");
    setFileBusy(true);
    try {
      if (file.size > 20 * 1024 * 1024) { setError("That file is larger than 20 MB. Upload just the schedule and grading pages."); return; }
      if (/\.(txt|md|markdown|text)$/i.test(file.name) || file.type.startsWith("text/")) {
        const content = await file.text();
        if (!content.trim()) { setError("That file is empty."); return; }
        setText(content.slice(0, 80_000));
        if (!courseName.trim()) setCourseName(file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " "));
        toast("File text loaded. Check it, then pull out dates and weights.", "info");
        return;
      }
      if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
        setError("Use a PDF, TXT, or Markdown file. For a photo, type the dates in manually or add items one by one.");
        return;
      }
      const form = new FormData();
      form.append("file", file);
      const result = await api<{ text: string }>("/api/files/extract", { method: "POST", formData: form });
      if (!result.text?.trim()) { setError("No selectable text was found in that PDF. It may be a scanned image. Copy and paste the text instead."); return; }
      setText(result.text.slice(0, 80_000));
      if (!courseName.trim()) setCourseName(file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " "));
      toast("PDF text loaded. Check it, then pull out dates and weights.", "info");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setFileBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const parse = async () => {
    setError("");
    if (text.trim().length < 30) { setError("Paste at least a few lines from the syllabus, or upload a PDF first."); return; }
    if (text.length > 80_000) { setError("That syllabus is very long. Paste only the schedule and grading sections (under 80,000 characters)."); return; }
    setParseBusy(true);
    try {
      const result = await api<{
        draft: { course: { name: string; code: string; credits: number }; events: { title: string; date: string; type?: string; weight?: number; effortMinutes?: number; description?: string }[]; grading: { name: string; weight: number }[]; warnings: string[] };
        provider: string; mock: boolean;
      }>("/api/calendar/syllabus/parse", { method: "POST", body: { text, courseName: courseName.trim() || undefined } });
      const draft = result.draft;
      setDraftCourse({ name: draft.course.name || courseName || "", code: draft.course.code || "", credits: String(draft.course.credits ?? 3) });
      setRows((draft.events ?? []).map((event) => ({
        key: uid("row"), title: event.title ?? "", date: /^\d{4}-\d{2}-\d{2}$/.test(event.date) ? event.date : "",
        type: event.type === "exam" ? "exam" : event.type === "study" ? "study" : "deadline",
        weight: event.weight ? String(event.weight) : "", effort: event.effortMinutes ? String(event.effortMinutes) : "",
        description: event.description ?? "",
      })));
      setGrading((draft.grading ?? []).map((item) => ({ key: uid("cat"), name: item.name, weight: String(item.weight) })));
      setWarnings(draft.warnings ?? []);
      setMockNotice(result.mock ? "Mock AI made a best guess from your text. It is a simple pattern match, not a real reading of your syllabus — compare every row with the original before saving." : "AI can misread a syllabus. Compare every date and weight with your original before saving.");
      setStep("review");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setParseBusy(false);
    }
  };

  const updateRow = (key: string, patch: Partial<DraftEventRow>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const updateCat = (key: string, patch: Partial<DraftCategoryRow>) => setGrading((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const gradingTotal = grading.reduce((sum, item) => sum + (Number(item.weight) || 0), 0);

  const commit = async () => {
    setCommitError("");
    setFieldError("");
    if (!draftCourse.name.trim()) { setFieldError("Add the course name before saving."); return; }
    const credits = Number(draftCourse.credits);
    if (!Number.isFinite(credits) || credits < 0 || credits > 12) { setFieldError("Credits must be between 0 and 12."); return; }
    const cleanedEvents = rows.filter((row) => row.title.trim() || row.date.trim());
    for (const row of cleanedEvents) {
      if (!row.title.trim()) { setFieldError("Every event row needs a title, or remove the blank row."); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || Number.isNaN(new Date(`${row.date}T00:00:00`).getTime())) { setFieldError(`“${row.title}” needs a valid date in YYYY-MM-DD form, or remove it.`); return; }
      if (row.weight !== "" && (!Number.isFinite(Number(row.weight)) || Number(row.weight) < 0 || Number(row.weight) > 100)) { setFieldError(`The weight for “${row.title}” must be between 0 and 100.`); return; }
      if (row.effort !== "" && (!Number.isFinite(Number(row.effort)) || Number(row.effort) < 5 || Number(row.effort) > 1200)) { setFieldError(`The effort for “${row.title}” must be between 5 and 1200 minutes.`); return; }
    }
    for (const item of grading) {
      if (!item.name.trim()) { setFieldError("Every grading category needs a name, or remove the blank row."); return; }
      if (!Number.isFinite(Number(item.weight)) || Number(item.weight) < 0 || Number(item.weight) > 100) { setFieldError(`The weight for “${item.name}” must be between 0 and 100.`); return; }
    }
    if (cleanedEvents.length === 0 && grading.length === 0) { setFieldError("Add at least one event or grading category before saving."); return; }

    setCommitBusy(true);
    try {
      const result = await api<{ courseId: string; eventCount: number; events: CalendarEvent[] }>("/api/calendar/syllabus/commit", {
        method: "POST",
        body: {
          course: { name: draftCourse.name.trim(), code: draftCourse.code.trim() || undefined, credits },
          events: cleanedEvents.map((row) => ({
            title: row.title.trim(), date: row.date, type: row.type,
            weight: row.weight !== "" ? Number(row.weight) : 0,
            effortMinutes: row.effort !== "" ? Math.round(Number(row.effort)) : undefined,
            description: row.description.trim() || undefined,
          })),
          grading: grading.map((item) => ({ name: item.name.trim(), weight: Number(item.weight) })),
        },
      });
      onImported(`Saved ${draftCourse.name.trim()}: ${result.eventCount} calendar item${result.eventCount === 1 ? "" : "s"} and ${grading.length} grading categor${grading.length === 1 ? "y" : "ies"}. Please check each one against your syllabus.`, result.eventCount);
      setStep("input"); setText(""); setCourseName(""); setRows([]); setGrading([]); setWarnings([]); setMockNotice("");
    } catch (err) {
      const message = errorMessage(err) || "Could not save the syllabus. Try again.";
      setCommitError(message);
    } finally {
      setCommitBusy(false);
    }
  };

  if (step === "input") {
    return (
      <div className="space-y-4">
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        <div className="rounded-2xl border border-line bg-paper/50 p-4">
          <p className="text-sm font-bold text-ink">1. Add your syllabus</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">Upload a PDF, TXT, or Markdown file, or paste the schedule and grading sections below. Scanned PDFs without selectable text need to be pasted instead.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className={`btn-secondary btn-sm cursor-pointer ${fileBusy ? "pointer-events-none opacity-60" : ""}`}>
              {fileBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Upload className="h-3.5 w-3.5" aria-hidden="true" />}
              {fileBusy ? "Reading file…" : "Upload PDF or text file"}
              <input ref={fileRef} type="file" accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown" className="sr-only" onChange={(e) => void handleFile(e.target.files?.[0] ?? null)} />
            </label>
            <span className="text-xs text-faint">or paste below</span>
          </div>
        </div>
        <Field label="Course name" htmlFor="syllabus-course-name" hint="Used to name the new course unless the syllabus mentions its own code." optional>
          <Input id="syllabus-course-name" value={courseName} onChange={(e) => setCourseName(e.target.value)} placeholder="e.g. Cell Biology" maxLength={120} />
        </Field>
        <Field label="Syllabus text" htmlFor="syllabus-text" hint={`${text.length.toLocaleString()} / 80,000 characters. Dates, grading weights, and exam dates work best.`}>
          <Textarea id="syllabus-text" value={text} onChange={(e) => { setText(e.target.value); setError(""); }} placeholder={"Paste the course schedule and grading breakdown here…\n\nExample:\nProblem Set 1 — due Sept 12 — 10%\nMidterm Exam — Oct 8 — 25%\nFinal Exam — Dec 12 — 30%\nHomework — 20% (lowest dropped)\nParticipation — 15%"} className="min-h-[220px] font-mono text-[13px]" maxLength={80_000} />
        </Field>
        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-relaxed text-muted">Next, you’ll review every extracted row before anything is saved.</p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button loading={parseBusy} disabled={fileBusy || text.trim().length < 30} icon={!parseBusy ? <Sparkles className="h-4 w-4" /> : undefined} onClick={() => void parse()}>
              {parseBusy ? "Reading syllabus…" : "Extract dates & weights"}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <InlineNotice tone="warning">
        <strong className="font-semibold">Review everything before saving.</strong> {mockNotice} Dates, weights, and exam types are easy to misread — fix or delete any row that does not match your syllabus.
      </InlineNotice>
      {warnings.length > 0 && (
        <div className="rounded-xl bg-paper/70 px-4 py-3 text-xs leading-relaxed text-muted">
          <p className="font-semibold text-ink">Notes from the parser</p>
          <ul className="mt-1 list-disc pl-5">{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
        </div>
      )}
      {fieldError && <InlineNotice tone="danger">{fieldError}</InlineNotice>}
      {commitError && <InlineNotice tone="danger">{commitError}</InlineNotice>}

      <div>
        <p className="section-label mb-2">Course</p>
        <div className="grid gap-3 sm:grid-cols-6">
          <Field label="Course name" htmlFor="draft-course-name" className="sm:col-span-3">
            <Input id="draft-course-name" value={draftCourse.name} onChange={(e) => { setDraftCourse((c) => ({ ...c, name: e.target.value })); setFieldError(""); }} invalid={!draftCourse.name.trim()} placeholder="Course name" maxLength={120} />
          </Field>
          <Field label="Course code" htmlFor="draft-course-code" className="sm:col-span-2" optional>
            <Input id="draft-course-code" value={draftCourse.code} onChange={(e) => setDraftCourse((c) => ({ ...c, code: e.target.value }))} placeholder="BIOL 201" maxLength={20} />
          </Field>
          <Field label="Credits" htmlFor="draft-course-credits" className="sm:col-span-1">
            <Input id="draft-course-credits" type="number" min={0} max={12} step="0.5" value={draftCourse.credits} onChange={(e) => setDraftCourse((c) => ({ ...c, credits: e.target.value }))} />
          </Field>
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="section-label">Dates &amp; deadlines <span className="font-semibold normal-case tracking-normal text-muted">({rows.length})</span></p>
          <Button variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setRows((current) => [...current, { key: uid("row"), title: "", date: "", type: "deadline", weight: "", effort: "", description: "" }])}>Add date</Button>
        </div>
        {rows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-sm text-muted">
            No dates were found. Add the important ones above, or save now and add them later by hand.
          </div>
        ) : (
          <div className="space-y-2">
            {rows.map((row, index) => (
              <div key={row.key} className="grid gap-2 rounded-xl border border-line bg-paper/40 p-3 sm:grid-cols-12">
                <div className="sm:col-span-4">
                  <label htmlFor={`row-title-${row.key}`} className="sr-only">Title for date {index + 1}</label>
                  <Input id={`row-title-${row.key}`} value={row.title} onChange={(e) => updateRow(row.key, { title: e.target.value })} placeholder="Title" maxLength={160} />
                </div>
                <div className="sm:col-span-3">
                  <label htmlFor={`row-date-${row.key}`} className="sr-only">Date for row {index + 1}</label>
                  <Input id={`row-date-${row.key}`} type="date" value={row.date} onChange={(e) => updateRow(row.key, { date: e.target.value })} />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor={`row-type-${row.key}`} className="sr-only">Type for row {index + 1}</label>
                  <Select id={`row-type-${row.key}`} value={row.type} onChange={(e) => updateRow(row.key, { type: e.target.value as DraftEventRow["type"] })}>
                    <option value="deadline">Deadline</option>
                    <option value="exam">Exam</option>
                    <option value="study">Study</option>
                  </Select>
                </div>
                <div className="sm:col-span-1">
                  <label htmlFor={`row-weight-${row.key}`} className="sr-only">Weight percent for row {index + 1}</label>
                  <Input id={`row-weight-${row.key}`} type="number" min={0} max={100} step="0.5" value={row.weight} onChange={(e) => updateRow(row.key, { weight: e.target.value })} placeholder="Wt %" title="Weight of course grade (%)" />
                </div>
                <div className="flex items-center gap-1 sm:col-span-2">
                  <div className="flex-1">
                    <label htmlFor={`row-effort-${row.key}`} className="sr-only">Estimated effort in minutes for row {index + 1}</label>
                    <Input id={`row-effort-${row.key}`} type="number" min={5} max={1200} step={5} value={row.effort} onChange={(e) => updateRow(row.key, { effort: e.target.value })} placeholder="Min" title="Estimated effort (minutes)" />
                  </div>
                  <button type="button" className="btn-icon h-9 w-9 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${row.title || `date row ${index + 1}`}`} onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="section-label">Grading categories <span className="font-semibold normal-case tracking-normal text-muted">({grading.length}) · total {gradingTotal}%</span></p>
          <Button variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setGrading((current) => [...current, { key: uid("cat"), name: "", weight: "" }])}>Add category</Button>
        </div>
        {grading.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-sm text-muted">
            No grading weights were found. You can add them later on the Grades page.
          </div>
        ) : (
          <div className="space-y-2">
            {grading.map((item, index) => (
              <div key={item.key} className="flex items-center gap-2 rounded-xl border border-line bg-paper/40 p-3">
                <div className="flex-1">
                  <label htmlFor={`cat-name-${item.key}`} className="sr-only">Category name {index + 1}</label>
                  <Input id={`cat-name-${item.key}`} value={item.name} onChange={(e) => updateCat(item.key, { name: e.target.value })} placeholder="e.g. Homework, Midterm, Final Exam" maxLength={80} />
                </div>
                <div className="w-24">
                  <label htmlFor={`cat-weight-${item.key}`} className="sr-only">Weight percent for category {index + 1}</label>
                  <Input id={`cat-weight-${item.key}`} type="number" min={0} max={100} step="0.5" value={item.weight} onChange={(e) => updateCat(item.key, { weight: e.target.value })} placeholder="%" />
                </div>
                <button type="button" className="btn-icon h-9 w-9 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove category ${item.name || index + 1}`} onClick={() => setGrading((current) => current.filter((row) => row.key !== item.key))}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            {grading.length > 0 && Math.abs(gradingTotal - 100) > 0.01 && (
              <p className="flex items-start gap-1.5 text-xs font-medium text-warning"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Weights add up to {Math.round(gradingTotal * 10) / 10}%, not 100%. Check your syllabus — you can still save if drop rules or extra credit explain the difference.</p>
            )}
          </div>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-muted">Drop-lowest rules are not detected automatically. Add them later on the Grades page. This import creates a new course; it does not overwrite an existing one.</p>
      </div>

      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
        <Button variant="ghost" onClick={() => { setStep("input"); setFieldError(""); setCommitError(""); }} disabled={commitBusy}>Back to text</Button>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={commitBusy}>Cancel</Button>
          <Button loading={commitBusy} icon={!commitBusy ? <Check className="h-4 w-4" /> : undefined} onClick={() => void commit()}>
            {commitBusy ? "Saving…" : `Save ${rows.length + grading.length > 0 ? "reviewed items" : "to calendar"}`}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ----------------------------- CSV import ---------------------------- */

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(cell.trim()); cell = ""; }
    else if (char === "\n") { row.push(cell.trim()); cell = ""; if (row.some((value) => value !== "")) rows.push(row); row = []; }
    else cell += char;
  }
  row.push(cell.trim());
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
}

interface CsvRow { key: string; title: string; date: string; type: "deadline" | "exam" | "study"; weight: number; effortMinutes: number; description: string }

function CsvImport({ onClose, onImported }: { onClose: () => void; onImported: (message: string, count: number) => void }) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<CsvRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const template = "title,date,type,weight,effortMinutes,description\nProblem Set 4,2026-02-12,deadline,10,90,Chapters 4-6\nMidterm 1,2026-02-20,exam,25,180,In class\nEssay outline,2026-03-01,study,0,45,\n";

  const loadCsv = (source: string) => {
    setError("");
    setRows(null);
    if (!source.trim()) { setError("Choose a CSV file or paste rows first."); return; }
    const parsed = parseCsv(source);
    if (parsed.length === 0) { setError("That CSV is empty."); return; }
    const header = parsed[0].map((cell) => cell.toLowerCase().replace(/[^a-z0-9]/g, ""));
    const find = (...names: string[]) => header.findIndex((cell) => names.includes(cell));
    const titleIdx = find("title", "name", "assignment", "event");
    const dateIdx = find("date", "due", "duedate", "start", "startdate");
    if (titleIdx === -1 || dateIdx === -1) {
      setError("The first row must be a header with at least “title” and “date” columns (for example: title,date,type,weight,effortMinutes).");
      return;
    }
    const typeIdx = find("type", "kind");
    const weightIdx = find("weight", "gradeweight");
    const effortIdx = find("effortminutes", "effort", "minutes", "estimatedeffort");
    const descIdx = find("description", "notes", "note");
    const mapped: CsvRow[] = [];
    const problems: string[] = [];
    parsed.slice(1).forEach((line, index) => {
      const title = (line[titleIdx] ?? "").trim();
      let date = (line[dateIdx] ?? "").trim();
      if (!title && !date) return;
      if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(date)) {
        const [m, d, y] = date.split("/").map(Number);
        date = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      }
      if (!title) { problems.push(`Row ${index + 2}: missing title`); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T00:00:00`).getTime())) { problems.push(`Row ${index + 2}: “${date || "blank"}” is not a valid date (use YYYY-MM-DD)`); return; }
      const rawType = (typeIdx >= 0 ? line[typeIdx] ?? "" : "").toLowerCase();
      const type: CsvRow["type"] = rawType === "exam" || rawType === "test" || rawType === "midterm" || rawType === "final" ? "exam" : rawType === "study" ? "study" : "deadline";
      const weightRaw = weightIdx >= 0 ? Number((line[weightIdx] ?? "").replace(/%/g, "")) : 0;
      const effortRaw = effortIdx >= 0 ? Number(line[effortIdx] ?? "") : NaN;
      mapped.push({
        key: uid("csv"), title: title.slice(0, 160), date, type,
        weight: Number.isFinite(weightRaw) && weightRaw >= 0 && weightRaw <= 100 ? weightRaw : 0,
        effortMinutes: Number.isFinite(effortRaw) && effortRaw >= 5 && effortRaw <= 1200 ? Math.round(effortRaw) : type === "exam" ? 180 : 60,
        description: descIdx >= 0 ? (line[descIdx] ?? "").slice(0, 1000) : "",
      });
    });
    if (mapped.length === 0) {
      setError(problems.length > 0 ? `No usable rows found. ${problems.slice(0, 3).join("; ")}.` : "No rows found below the header. Check that the file has a title and date on each line.");
      return;
    }
    setRows(mapped);
    if (problems.length > 0) setError(`${problems.length} row${problems.length === 1 ? " was" : "s were"} skipped: ${problems.slice(0, 3).join("; ")}${problems.length > 3 ? "…" : ""}`);
  };

  const commit = async () => {
    if (!rows || rows.length === 0) return;
    setBusy(true);
    setError("");
    let created = 0;
    const failures: string[] = [];
    for (const row of rows) {
      try {
        await api("/api/calendar/events", {
          method: "POST",
          body: {
            title: row.title, description: row.description || "Added from a CSV import.", startAt: new Date(`${row.date}T23:59:00`).toISOString(),
            type: row.type, weight: row.weight, effortMinutes: row.effortMinutes, priority: row.type === "exam" ? 1 : 2,
          },
        });
        created += 1;
      } catch (err) {
        failures.push(`${row.title}: ${errorMessage(err) || "failed"}`);
      }
    }
    setBusy(false);
    if (created > 0) onImported(`Imported ${created} calendar item${created === 1 ? "" : "s"} from CSV.${failures.length > 0 ? ` ${failures.length} failed: ${failures[0]}` : ""}`, created);
    if (failures.length > 0 && created === 0) setError(`Nothing was imported. ${failures[0]}`);
    if (created > 0 && failures.length === 0) { setText(""); setRows(null); }
  };

  return (
    <div className="space-y-4">
      {error && <InlineNotice tone={rows ? "warning" : "danger"}>{error}</InlineNotice>}
      <div className="rounded-2xl border border-line bg-paper/50 p-4">
        <p className="text-sm font-bold text-ink">CSV format</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">The first row is a header. Required columns: <code className="rounded bg-ink/[0.07] px-1 font-mono">title</code> and <code className="rounded bg-ink/[0.07] px-1 font-mono">date</code> (YYYY-MM-DD). Optional: <code className="rounded bg-ink/[0.07] px-1 font-mono">type</code> (deadline, exam, study), <code className="rounded bg-ink/[0.07] px-1 font-mono">weight</code>, <code className="rounded bg-ink/[0.07] px-1 font-mono">effortMinutes</code>, <code className="rounded bg-ink/[0.07] px-1 font-mono">description</code>.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="btn-secondary btn-sm cursor-pointer">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" /> Choose CSV file
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 2 * 1024 * 1024) { setError("Keep the CSV under 2 MB (a few hundred deadlines)."); return; }
                const content = await file.text();
                setText(content);
                loadCsv(content);
                if (fileRef.current) fileRef.current.value = "";
              }}
            />
          </label>
          <Button variant="ghost" size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={() => downloadBlob("blue-book-deadlines-template.csv", template, "text/csv;charset=utf-8")}>Download template</Button>
        </div>
      </div>
      <Field label="Or paste CSV rows" htmlFor="csv-text" hint="Paste from Excel, Google Sheets, or a plain text file.">
        <Textarea id="csv-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={template} className="min-h-[120px] font-mono text-[12px]" spellCheck={false} />
      </Field>
      <div>
        <Button variant="secondary" size="sm" icon={<FileText className="h-3.5 w-3.5" />} onClick={() => loadCsv(text)} disabled={!text.trim()}>Preview rows</Button>
      </div>

      {rows && rows.length > 0 && (
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="section-label">Preview <span className="font-semibold normal-case tracking-normal text-muted">({rows.length} item{rows.length === 1 ? "" : "s"})</span></p>
            <button type="button" className="link text-xs" onClick={() => setRows([])}>Clear all</button>
          </div>
          <div className="max-h-64 overflow-y-auto rounded-2xl border border-line">
            <table className="table-base">
              <thead className="sticky top-0 bg-paper">
                <tr><th>Title</th><th>Date</th><th>Type</th><th>Weight</th><th className="w-10"><span className="sr-only">Remove</span></th></tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key}>
                    <td className="max-w-[220px]"><Input value={row.title} onChange={(e) => setRows((current) => (current ?? []).map((item) => (item.key === row.key ? { ...item, title: e.target.value } : item)))} aria-label="Title" className="!py-1.5 !text-xs" /></td>
                    <td><Input type="date" value={row.date} onChange={(e) => setRows((current) => (current ?? []).map((item) => (item.key === row.key ? { ...item, date: e.target.value } : item)))} aria-label="Date" className="!py-1.5 !text-xs" /></td>
                    <td>
                      <Select value={row.type} onChange={(e) => setRows((current) => (current ?? []).map((item) => (item.key === row.key ? { ...item, type: e.target.value as CsvRow["type"] } : item)))} aria-label="Type" className="!py-1.5 !text-xs">
                        <option value="deadline">Deadline</option><option value="exam">Exam</option><option value="study">Study</option>
                      </Select>
                    </td>
                    <td className="whitespace-nowrap text-xs font-semibold">{row.weight}%</td>
                    <td>
                      <button type="button" className="btn-icon h-7 w-7 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${row.title}`} onClick={() => setRows((current) => (current ?? []).filter((item) => item.key !== row.key))}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">Rows are added as new calendar items at 11:59 PM on their date. You can edit any of them after importing. Nothing is saved until you press Import.</p>
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button loading={busy} disabled={!rows || rows.length === 0 || rows.some((row) => !row.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(row.date))} icon={!busy ? <Check className="h-4 w-4" /> : undefined} onClick={() => void commit()}>
          {busy ? "Importing…" : `Import ${rows?.length ?? 0} item${(rows?.length ?? 0) === 1 ? "" : "s"}`}
        </Button>
      </div>
    </div>
  );
}

/* Keep helper imports referenced even when a view is tree-shaken. */
void softColorStyle;
void DAY_LONG;
void courseHex;
void formatDate;
void ExternalLink;
