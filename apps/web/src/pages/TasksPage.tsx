import React, { useMemo, useState } from "react";
import { CalendarDays, Check, Clock, ListChecks, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import {
  dateKeyLocal, dateKeyToDay, sortTasks, taskCounts, taskDueState, taskKindLabel, TASK_KINDS,
  type TaskItem, type TaskKind, type TaskPriority,
} from "../lib/collegeTools";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, Select, Tabs, Textarea } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatDate, uid } from "../lib/utils";

type TasksState = { tasks: TaskItem[] };
type TaskFilter = "open" | "today" | "upcoming" | "overdue" | "life" | "done";

const MAX_TASKS = 500;
const KINDS = TASK_KINDS.map((item) => item.value);
const PRIORITIES: TaskPriority[] = ["high", "medium", "low"];

const QUICK_TEMPLATES: { label: string; title: string; kind: TaskKind; minutes: number }[] = [
  { label: "Clean room", title: "Clean room for 10 minutes", kind: "chore", minutes: 10 },
  { label: "Read a chapter", title: "Read one chapter", kind: "reading", minutes: 30 },
  { label: "Email a professor", title: "Email a professor", kind: "admin", minutes: 5 },
  { label: "Buy groceries", title: "Buy groceries", kind: "errand", minutes: 30 },
];

function initialState(): TasksState {
  return { tasks: [] };
}

function normalizeTasksState(raw: unknown): TasksState {
  if (!raw || typeof raw !== "object") return initialState();
  const value = raw as { tasks?: unknown };
  const tasks: TaskItem[] = Array.isArray(value.tasks)
    ? value.tasks
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
          const kind = KINDS.includes(item.kind as TaskKind) ? (item.kind as TaskKind) : "other";
          const priority: TaskPriority = PRIORITIES.includes(item.priority as TaskPriority) ? (item.priority as TaskPriority) : "medium";
          const dueDate = typeof item.dueDate === "string" && dateKeyToDay(item.dueDate) !== null ? item.dueDate : "";
          const minutes = item.minutes === null || item.minutes === undefined || item.minutes === "" ? null : Math.max(0, Math.min(1000, Math.round(Number(item.minutes) || 0)));
          return {
            id: String(item.id ?? uid("task")),
            title: String(item.title ?? "").trim().slice(0, 140),
            kind,
            course: String(item.course ?? "").trim().slice(0, 80),
            dueDate,
            priority,
            minutes,
            notes: String(item.notes ?? "").slice(0, 1200),
            done: Boolean(item.done),
            createdAt: String(item.createdAt ?? new Date().toISOString()),
          };
        })
        .filter((item) => item.title.length > 0)
        .slice(0, MAX_TASKS)
    : [];
  return { tasks };
}

function prettyDue(key: string, todayKey: string): string {
  if (!key) return "No due date";
  if (key === todayKey) return "Today";
  if (key === dateKeyLocal(new Date(Date.now() - 86_400_000))) return "Yesterday";
  if (key === dateKeyLocal(new Date(Date.now() + 86_400_000))) return "Tomorrow";
  return formatDate(`${key}T12:00:00`, { weekday: "short" });
}

function emptyDraft() {
  return { title: "", kind: "homework" as TaskKind, course: "", dueDate: "", priority: "medium" as TaskPriority, minutes: "", notes: "" };
}

export default function TasksPage() {
  useDocumentTitle("To-dos & chores");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("tasks", normalizeTasksState, initialState);
  const [filter, setFilter] = useState<TaskFilter>("open");
  const [query, setQuery] = useState("");
  const [quickTitle, setQuickTitle] = useState("");
  const [quickKind, setQuickKind] = useState<TaskKind>("homework");
  const [quickDue, setQuickDue] = useState(dateKeyLocal());
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<TaskItem | null>(null);
  const [draft, setDraft] = useState(emptyDraft());
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<TaskItem | null>(null);
  const [clearOpen, setClearOpen] = useState(false);

  const todayKey = dateKeyLocal();
  const counts = useMemo(() => taskCounts(state.tasks, todayKey), [state.tasks, todayKey]);

  const visibleTasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = state.tasks.filter((task) => {
      const due = taskDueState(task, todayKey);
      if (filter === "open" && task.done) return false;
      if (filter === "today" && due !== "today") return false;
      if (filter === "upcoming" && due !== "upcoming") return false;
      if (filter === "overdue" && due !== "overdue") return false;
      if (filter === "life" && (task.done || !["chore", "errand", "admin", "social"].includes(task.kind))) return false;
      if (filter === "done" && !task.done) return false;
      if (q && ![task.title, task.course, task.notes, taskKindLabel(task.kind)].some((text) => text.toLowerCase().includes(q))) return false;
      return true;
    });
    const sorted = sortTasks(filtered, todayKey);
    return filter === "done" ? sorted.reverse() : sorted;
  }, [state.tasks, filter, query, todayKey]);

  const addTask = (input: { title: string; kind: TaskKind; course?: string; dueDate?: string; priority?: TaskPriority; minutes?: number | null; notes?: string }) => {
    const title = input.title.trim();
    if (title.length < 2) {
      toast("Add a task name first.", "info");
      return false;
    }
    if (state.tasks.length >= MAX_TASKS) {
      toast(`You have ${MAX_TASKS} tasks saved. Remove some before adding another.`, "info");
      return false;
    }
    const item: TaskItem = {
      id: uid("task"),
      title: title.slice(0, 140),
      kind: input.kind,
      course: (input.course ?? "").trim().slice(0, 80),
      dueDate: input.dueDate && dateKeyToDay(input.dueDate) !== null ? input.dueDate : "",
      priority: input.priority ?? "medium",
      minutes: input.minutes ?? null,
      notes: (input.notes ?? "").slice(0, 1200),
      done: false,
      createdAt: new Date().toISOString(),
    };
    update((current) => ({ tasks: [item, ...current.tasks] }));
    return true;
  };

  const submitQuick = (event: React.FormEvent) => {
    event.preventDefault();
    if (addTask({ title: quickTitle, kind: quickKind, dueDate: quickDue })) {
      setQuickTitle("");
      toast("Task added.", "success");
    }
  };

  const addTemplate = (template: (typeof QUICK_TEMPLATES)[number]) => {
    if (addTask({ title: template.title, kind: template.kind, dueDate: todayKey, minutes: template.minutes })) {
      setFilter("open");
      setQuery("");
      toast(`${template.title} added for today.`, "success");
    }
  };

  const toggleDone = (task: TaskItem) => {
    update((current) => ({ tasks: current.tasks.map((item) => (item.id === task.id ? { ...item, done: !item.done } : item)) }));
    if (!task.done) toast("Done. One less thing to carry.", "success");
  };

  const openAdd = () => {
    setEditing(null);
    setDraft(emptyDraft());
    setFormError("");
    setModalOpen(true);
  };

  const openEdit = (task: TaskItem) => {
    setEditing(task);
    setDraft({
      title: task.title, kind: task.kind, course: task.course, dueDate: task.dueDate,
      priority: task.priority, minutes: task.minutes === null ? "" : String(task.minutes), notes: task.notes,
    });
    setFormError("");
    setModalOpen(true);
  };

  const saveModal = () => {
    const title = draft.title.trim();
    if (title.length < 2) { setFormError("Add a task name with at least 2 characters."); return; }
    if (title.length > 140) { setFormError("Keep the task name under 140 characters."); return; }
    if (draft.dueDate && dateKeyToDay(draft.dueDate) === null) { setFormError("Use a valid due date, or leave it blank."); return; }
    let minutes: number | null = null;
    if (draft.minutes.trim() !== "") {
      const parsed = Number(draft.minutes);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000) { setFormError("Estimated minutes must be between 0 and 1000, or blank."); return; }
      minutes = Math.round(parsed);
    }
    if (editing) {
      update((current) => ({
        tasks: current.tasks.map((item) => item.id === editing.id
          ? { ...item, title, kind: draft.kind, course: draft.course.trim().slice(0, 80), dueDate: draft.dueDate, priority: draft.priority, minutes, notes: draft.notes.slice(0, 1200) }
          : item),
      }));
      toast("Task updated.", "success");
    } else {
      if (state.tasks.length >= MAX_TASKS) { setFormError(`You have ${MAX_TASKS} tasks saved. Remove some before adding another.`); return; }
      if (addTask({ title, kind: draft.kind, course: draft.course, dueDate: draft.dueDate, priority: draft.priority, minutes, notes: draft.notes })) {
        toast("Task added.", "success");
      }
    }
    setModalOpen(false);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    update((current) => ({ tasks: current.tasks.filter((item) => item.id !== deleteTarget.id) }));
    toast("Task removed.", "info");
    setDeleteTarget(null);
  };

  const clearDone = () => {
    update((current) => ({ tasks: current.tasks.filter((item) => !item.done) }));
    toast("Finished tasks cleared. Your open tasks are still here.", "success");
    setClearOpen(false);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="To-dos & chores." />
        <LoadingState rows={3} label="Loading your to-do list" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Daily" title="To-dos & chores." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  const tabs: { id: TaskFilter; label: string; count?: number }[] = [
    { id: "open", label: "All open", count: counts.open },
    { id: "today", label: "Today", count: counts.dueToday },
    { id: "upcoming", label: "Upcoming" },
    { id: "overdue", label: "Overdue", count: counts.overdue },
    { id: "life", label: "Life admin" },
    { id: "done", label: "Done", count: counts.done },
  ];

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Daily"
        title="To-dos & chores."
        description="Homework, readings, cleaning, errands, and boring life admin in one list. Capture it once, pick the next small step, and get it out of your head."
        actions={
          <>
            <SaveStatus saving={saving} error={saveError} />
            <Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add task</Button>
          </>
        }
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-4">
          <p className="section-label !text-[10px]">Open</p>
          <p className="mt-1 font-display text-4xl leading-none text-ink">{counts.open}</p>
          <p className="mt-1 text-[11px] text-muted">Things to do</p>
        </Card>
        <Card className="p-4">
          <p className="section-label !text-[10px]">Due today</p>
          <p className="mt-1 font-display text-4xl leading-none text-ink">{counts.dueToday}</p>
          <p className="mt-1 text-[11px] text-muted">For today</p>
        </Card>
        <Card className={cn("p-4", counts.overdue > 0 && "border-coral/40 bg-coral/[0.04]")}>
          <p className="section-label !text-[10px]">Overdue</p>
          <p className="mt-1 font-display text-4xl leading-none text-ink">{counts.overdue}</p>
          <p className="mt-1 text-[11px] text-muted">Move one or let it go</p>
        </Card>
        <Card className="p-4">
          <p className="section-label !text-[10px]">Done</p>
          <p className="mt-1 font-display text-4xl leading-none text-ink">{counts.done}</p>
          <button type="button" onClick={() => setFilter("done")} className="link mt-1 text-[11px]">Show finished</button>
        </Card>
      </div>

      {/* Quick capture */}
      <Card className="mb-5 p-4 sm:p-5">
        <form onSubmit={submitQuick} className="flex flex-col gap-2.5 lg:flex-row lg:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="quick-task-title" className="label">Quick add</label>
            <Input id="quick-task-title" value={quickTitle} onChange={(event) => setQuickTitle(event.target.value)} placeholder="e.g. Read chapter 4, clean room, email professor…" maxLength={140} />
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:w-auto sm:grid-cols-[140px_150px_auto] lg:flex lg:items-end">
            <div>
              <label htmlFor="quick-task-kind" className="label">Type</label>
              <Select id="quick-task-kind" value={quickKind} onChange={(event) => setQuickKind(event.target.value as TaskKind)}>
                {TASK_KINDS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </Select>
            </div>
            <div>
              <label htmlFor="quick-task-due" className="label">Due</label>
              <Input id="quick-task-due" type="date" value={quickDue} onChange={(event) => setQuickDue(event.target.value)} />
            </div>
            <Button type="submit" icon={<Plus className="h-4 w-4" />} className="col-span-2 sm:col-span-1">Add</Button>
          </div>
        </form>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
          <span className="text-[11px] font-semibold text-muted">Quick picks for today:</span>
          {QUICK_TEMPLATES.map((template) => (
            <button key={template.label} type="button" onClick={() => addTemplate(template)} className="rounded-full border border-line bg-paper/60 px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-primary/40 hover:text-primary">
              + {template.label}
            </button>
          ))}
        </div>
      </Card>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs items={tabs} value={filter} onChange={(next) => setFilter(next as TaskFilter)} ariaLabel="Filter tasks" />
        <div className="relative w-full lg:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks…" aria-label="Search tasks" className="input pl-9" />
        </div>
      </div>

      {visibleTasks.length === 0 ? (
        <EmptyState
          icon={<ListChecks className="h-6 w-6" />}
          title={state.tasks.length === 0 ? "Nothing on your list yet" : "No tasks match this view"}
          description={state.tasks.length === 0 ? "Start with one thing. “Clean room for 10 minutes” or “Read one chapter” are good first tasks." : "Try another filter, clear the search, or add a new task above."}
          action={state.tasks.length === 0 ? <Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add your first task</Button> : <Button variant="secondary" onClick={() => { setFilter("open"); setQuery(""); }}>Show all open</Button>}
        />
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line/70">
            {visibleTasks.map((task) => {
              const due = taskDueState(task, todayKey);
              return (
                <li key={task.id} className={cn("flex items-start gap-3 px-4 py-3.5 sm:px-5", task.done && "bg-paper/40")}>
                  <button
                    type="button"
                    onClick={() => toggleDone(task)}
                    aria-label={task.done ? `Mark ${task.title} as not done` : `Mark ${task.title} as done`}
                    aria-pressed={task.done}
                    className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 transition", task.done ? "border-success bg-success text-white" : "border-line bg-surface text-transparent hover:border-primary hover:text-primary/40")}
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-sm font-semibold leading-snug text-ink", task.done && "text-muted line-through")}>{task.title}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      <Pill tone={task.kind === "homework" || task.kind === "reading" ? "primary" : task.kind === "chore" ? "lemon" : "muted"} className="!py-0.5 !text-[10px]">{taskKindLabel(task.kind)}</Pill>
                      {task.course && <span className="rounded-full border border-line bg-paper px-2 py-0.5 font-medium">{task.course}</span>}
                      {!task.done && (
                        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold", due === "overdue" ? "bg-danger/10 text-danger" : due === "today" ? "bg-primary/10 text-primary" : "bg-paper text-muted")}>
                          <CalendarDays className="h-3 w-3" aria-hidden="true" /> {prettyDue(task.dueDate, todayKey)}
                        </span>
                      )}
                      {task.minutes !== null && task.minutes > 0 && <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" /> {task.minutes} min</span>}
                      {task.priority === "high" && !task.done && <span className="font-bold uppercase tracking-wide text-coral">High priority</span>}
                    </div>
                    {task.notes && <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted">{task.notes}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col gap-1 sm:flex-row sm:items-center">
                    <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${task.title}`} title="Edit task" onClick={() => openEdit(task)}><Pencil className="h-3.5 w-3.5" /></button>
                    <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete ${task.title}`} title="Delete task" onClick={() => setDeleteTarget(task)}><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                </li>
              );
            })}
          </ul>
          {filter === "done" && counts.done > 0 && (
            <div className="flex items-center justify-between gap-2 border-t border-line bg-paper/40 px-4 py-3 sm:px-5">
              <p className="text-xs text-muted">{counts.done} finished task{counts.done === 1 ? "" : "s"}</p>
              <Button variant="secondary" size="sm" onClick={() => setClearOpen(true)}>Clear finished</Button>
            </div>
          )}
        </Card>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit task" : "Add a task"}
        description="Add enough detail that you can start without thinking. A due date and a short estimate help."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button icon={<Check className="h-4 w-4" />} onClick={saveModal}>{editing ? "Save task" : "Add task"}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
          <Field label="Task" htmlFor="task-title">
            <Input id="task-title" value={draft.title} onChange={(event) => { setDraft((current) => ({ ...current, title: event.target.value })); setFormError(""); }} placeholder="e.g. Finish problem set 4" maxLength={140} data-autofocus />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type" htmlFor="task-kind">
              <Select id="task-kind" value={draft.kind} onChange={(event) => setDraft((current) => ({ ...current, kind: event.target.value as TaskKind }))}>
                {TASK_KINDS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </Select>
            </Field>
            <Field label="Course or area" htmlFor="task-course" optional>
              <Input id="task-course" value={draft.course} onChange={(event) => setDraft((current) => ({ ...current, course: event.target.value }))} placeholder="e.g. BIOL 201" maxLength={80} />
            </Field>
            <Field label="Due date" htmlFor="task-due" optional>
              <Input id="task-due" type="date" value={draft.dueDate} onChange={(event) => setDraft((current) => ({ ...current, dueDate: event.target.value }))} />
            </Field>
            <Field label="Priority" htmlFor="task-priority">
              <Select id="task-priority" value={draft.priority} onChange={(event) => setDraft((current) => ({ ...current, priority: event.target.value as TaskPriority }))}>
                <option value="high">High — do it soon</option>
                <option value="medium">Medium — normal</option>
                <option value="low">Low — when there is time</option>
              </Select>
            </Field>
            <Field label="Estimate (minutes)" htmlFor="task-minutes" optional className="sm:col-span-2">
              <Input id="task-minutes" type="number" min={0} max={1000} step={5} inputMode="numeric" value={draft.minutes} onChange={(event) => setDraft((current) => ({ ...current, minutes: event.target.value }))} placeholder="e.g. 30" />
            </Field>
          </div>
          <Field label="Notes" htmlFor="task-notes" optional>
            <Textarea id="task-notes" value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="Links, page numbers, what “done” looks like…" maxLength={1200} />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title={`Delete “${deleteTarget?.title ?? "task"}”?`} confirmLabel="Delete task">
        <p>This removes the task from your list. This cannot be undone.</p>
      </ConfirmDialog>

      <ConfirmDialog open={clearOpen} onClose={() => setClearOpen(false)} onConfirm={clearDone} title="Clear finished tasks?" confirmLabel="Clear finished">
        <p>{counts.done} finished task{counts.done === 1 ? "" : "s"} will be removed. Open tasks stay.</p>
      </ConfirmDialog>
    </div>
  );
}
