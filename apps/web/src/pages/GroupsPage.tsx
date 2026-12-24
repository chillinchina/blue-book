import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3, CalendarClock, Check, ChevronRight, Clock, Download, FileText, FolderOpen, Info,
  ListChecks, MessageSquare, Paperclip, Plus, Search, Send, Trash2, Upload, User, Users, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle, useNow } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import {
  Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState,
  Modal, PageHeader, Pill, ProgressBar, SectionTitle, Select, Tabs, Textarea,
} from "../components/ui";
import { cn, countdownParts, fileToDataUrl, formatDate, formatDateTime, formatTime, relativeDay, timeAgo, uid } from "../lib/utils";

/* ================================ Types =============================== */

type TaskStatus = "todo" | "in_progress" | "done";
type ProjectTab = "tasks" | "chat" | "files" | "meetings" | "contributions";
type MeetingResponse = "yes" | "maybe" | "no";

interface Member { id: string; name: string }

interface GroupTask {
  id: string;
  title: string;
  assignee: string;
  status: TaskStatus;
  dueAt: string | null;
  createdAt: string;
}

interface GroupMessage { id: string; author: string; body: string; createdAt: string }

interface GroupFile {
  id: string;
  name: string;
  size: string;
  uploadedBy: string;
  uploadedAt: string;
  note?: string;
  dataUrl?: string;
  mimeType?: string;
}

interface GroupMeeting {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  location: string;
  responses: Record<string, MeetingResponse>;
}

interface Contribution { id: string; member: string; action: string; at: string }

interface Group {
  id: string;
  title: string;
  course: string;
  description?: string;
  dueAt: string;
  createdAt: string;
  members: Member[];
  tasks: GroupTask[];
  messages: GroupMessage[];
  files: GroupFile[];
  meetings: GroupMeeting[];
  contributions: Contribution[];
}

interface ProjectsState {
  activeId: string | null;
  groups: Group[];
}

const STATUS_LABEL: Record<TaskStatus, string> = { todo: "To do", in_progress: "In progress", done: "Done" };
const STATUS_TONE: Record<TaskStatus, "muted" | "primary" | "success"> = { todo: "muted", in_progress: "primary", done: "success" };
const MAX_FILE_BYTES = 1.2 * 1024 * 1024;

/* ============================= Normalizing ============================ */

function emptyProjects(): ProjectsState {
  return { activeId: null, groups: [] };
}

function normalizeTaskStatus(value: unknown): TaskStatus {
  if (value === "done" || value === "in_progress") return value;
  return "todo";
}

function normalizeResponse(value: unknown): MeetingResponse {
  if (value === "yes" || value === "maybe" || value === "no") return value;
  return "no";
}

function normalizeGroup(raw: Partial<Group> & Record<string, unknown>): Group {
  const id = String(raw.id ?? uid("grp"));
  const members: Member[] = Array.isArray(raw.members) && raw.members.length > 0
    ? raw.members.map((member, index) => ({ id: String(member?.id ?? `m${index}`), name: String(member?.name ?? `Member ${index + 1}`) }))
    : [{ id: "you", name: "You" }];
  const memberNames = members.map((member) => member.name);
  const now = new Date().toISOString();
  return {
    id,
    title: String(raw.title ?? "Untitled project"),
    course: String(raw.course ?? ""),
    description: typeof raw.description === "string" ? raw.description : "",
    dueAt: typeof raw.dueAt === "string" ? raw.dueAt : new Date(Date.now() + 7 * 86_400_000).toISOString(),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    members,
    tasks: Array.isArray(raw.tasks)
      ? raw.tasks.map((task) => ({
          id: task.id || uid("tsk"),
          title: String(task.title ?? "Task"),
          assignee: String(task.assignee ?? "Everyone"),
          status: normalizeTaskStatus(task.status),
          dueAt: task.dueAt ?? null,
          createdAt: task.createdAt || now,
        }))
      : [],
    messages: Array.isArray(raw.messages)
      ? raw.messages.map((message) => ({ id: message.id || uid("msg"), author: String(message.author ?? "You"), body: String(message.body ?? ""), createdAt: message.createdAt || now }))
      : [],
    files: Array.isArray(raw.files)
      ? raw.files.map((file) => ({
          id: file.id || uid("fil"),
          name: String(file.name ?? "file"),
          size: String(file.size ?? "—"),
          uploadedBy: String(file.uploadedBy ?? "You"),
          uploadedAt: file.uploadedAt || now,
          note: file.note,
          dataUrl: typeof file.dataUrl === "string" ? file.dataUrl : undefined,
          mimeType: typeof file.mimeType === "string" ? file.mimeType : undefined,
        }))
      : [],
    meetings: Array.isArray(raw.meetings)
      ? raw.meetings.map((meeting) => {
          const legacy = meeting as { going?: unknown };
          const responses: Record<string, MeetingResponse> = {};
          if (meeting.responses && typeof meeting.responses === "object") {
            for (const [name, value] of Object.entries(meeting.responses)) responses[name] = normalizeResponse(value);
          } else if (Array.isArray(legacy.going)) {
            for (const name of legacy.going) responses[String(name)] = "yes";
          }
          const startAt = typeof meeting.startAt === "string" ? meeting.startAt : now;
          const endAt = typeof meeting.endAt === "string" ? meeting.endAt : new Date(new Date(startAt).getTime() + 60 * 60_000).toISOString();
          return {
            id: meeting.id || uid("mtg"),
            title: String(meeting.title ?? "Project meeting"),
            startAt,
            endAt,
            location: String(meeting.location ?? ""),
            responses,
          };
        })
      : [],
    contributions: Array.isArray(raw.contributions)
      ? raw.contributions.map((item) => ({ id: item.id || uid("con"), member: String(item.member ?? "Someone"), action: String(item.action ?? "Contributed"), at: item.at || now }))
      : [],
  };
}

function normalizeProjects(raw: Partial<ProjectsState> | null | undefined): ProjectsState {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.groups)) return emptyProjects();
  const groups = raw.groups.map((group) => normalizeGroup(group as Partial<Group> & Record<string, unknown>));
  const activeId = typeof raw.activeId === "string" && groups.some((group) => group.id === raw.activeId) ? raw.activeId : groups[0]?.id ?? null;
  return { activeId, groups };
}

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function todayIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function memberId(name: string): string {
  return `m-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

/* ================================ Page ================================ */

export default function GroupsPage() {
  useDocumentTitle("Group projects");
  const { profile, toast } = useApp();
  const { data, loading, error, reload } = useApi<{ data: Partial<ProjectsState> | null; updatedAt: string | null }>("/api/state/projects");
  const [state, setState] = useState<ProjectsState | null>(null);
  const stateRef = useRef<ProjectsState | null>(null);
  const initialized = useRef(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const [activeId, setActiveId] = useState<string | null>(null);
  const [tab, setTab] = useState<ProjectTab>("tasks");
  const [member, setMember] = useState("You");
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  // Task form/modal
  const [taskModal, setTaskModal] = useState<{ open: boolean; editing: GroupTask | null }>({ open: false, editing: null });
  // Chat
  const [chatText, setChatText] = useState("");
  const [chatError, setChatError] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  // Files
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState("");
  const [uploading, setUploading] = useState(false);
  // Meetings
  const [meetingOpen, setMeetingOpen] = useState(false);
  // Contributions
  const [contribMember, setContribMember] = useState("");
  const [contribAction, setContribAction] = useState("");
  const [contribError, setContribError] = useState("");

  const now = useNow(1000);

  const applyState = useCallback((next: ProjectsState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const persist = useCallback(async (next: ProjectsState, successMessage?: string) => {
    applyState(next);
    setSaveState("saving");
    try {
      const result = await api<{ queued?: boolean; offline?: boolean }>("/api/state/projects", { method: "PUT", body: { data: next } });
      setSaveState("saved");
      if (result?.queued) toast("Saved on this device. It will sync when you reconnect.", "info");
      else if (successMessage) toast(successMessage, "success");
    } catch (err) {
      setSaveState("error");
      const message = errorMessage(err) || "Could not save the group board.";
      toast(message, "danger");
    }
  }, [applyState, toast]);

  const mutate = useCallback((updater: (current: ProjectsState) => ProjectsState, successMessage?: string) => {
    const current = stateRef.current;
    if (!current) return;
    void persist(updater(current), successMessage);
  }, [persist]);

  useEffect(() => {
    if (initialized.current || !data) return;
    initialized.current = true;
    const loaded = normalizeProjects(data.data);
    applyState(loaded);
    setActiveId(loaded.activeId);
    setSaveState("saved");
  }, [data, applyState]);

  const groups = state?.groups ?? [];
  const group = groups.find((item) => item.id === activeId) ?? groups[0] ?? null;

  // Keep the acting member valid when switching projects.
  useEffect(() => {
    if (!group) return;
    const names = group.members.map((item) => item.name);
    setMember((current) => (names.includes(current) ? current : names.includes("You") ? "You" : names[0] ?? "You"));
    setTab("tasks");
    setChatError("");
    setFileError("");
    setChatText("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group?.id]);

  // Scroll chat to the newest message when it opens or grows.
  useEffect(() => {
    if (tab === "chat") chatEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [tab, group?.messages.length, group?.id]);

  const selectGroup = (id: string) => {
    setActiveId(id);
    if (stateRef.current) {
      const next = { ...stateRef.current, activeId: id };
      stateRef.current = next;
      setState(next);
      void api("/api/state/projects", { method: "PUT", body: { data: next } }).catch(() => {});
    }
  };

  const patchGroup = (groupId: string, updater: (current: Group) => Group, successMessage?: string, extra?: (current: ProjectsState) => ProjectsState) => {
    mutate((current) => {
      const next: ProjectsState = { ...current, groups: current.groups.map((item) => (item.id === groupId ? updater(item) : item)) };
      return extra ? extra(next) : next;
    }, successMessage);
  };

  const logContribution = (target: Group, who: string, action: string): Group => ({
    ...target,
    contributions: [{ id: uid("con"), member: who, action, at: new Date().toISOString() }, ...target.contributions],
  });

  /* ----------------------------- Project CRUD --------------------------- */

  const createProject = (draft: { title: string; course: string; dueAt: string; description: string; members: string[] }) => {
    const names = Array.from(new Set(["You", ...draft.members.filter(Boolean)]));
    const newGroup: Group = {
      id: uid("grp"), title: draft.title, course: draft.course, description: draft.description, dueAt: draft.dueAt,
      createdAt: new Date().toISOString(),
      members: names.map((name) => ({ id: memberId(name), name })),
      tasks: [], messages: [], files: [], meetings: [],
      contributions: [{ id: uid("con"), member: "You", action: `Created the project “${draft.title}”`, at: new Date().toISOString() }],
    };
    mutate((current) => ({ activeId: newGroup.id, groups: [...current.groups, newGroup] }), "Project created. Add tasks and invite your group.");
    setActiveId(newGroup.id);
    setCreateOpen(false);
  };

  const saveProjectEdits = (draft: { title: string; course: string; dueAt: string; description: string }) => {
    if (!group) return;
    patchGroup(group.id, (current) => ({ ...current, ...draft }), "Project details updated.");
    setEditOpen(false);
  };

  const deleteProject = () => {
    if (!group) return;
    const targetId = group.id;
    mutate((current) => {
      const remaining = current.groups.filter((item) => item.id !== targetId);
      return { activeId: remaining[0]?.id ?? null, groups: remaining };
    }, "Project deleted.");
    setDeleteOpen(false);
    setActiveId((current) => {
      const remaining = stateRef.current?.groups ?? [];
      return current === targetId ? remaining[0]?.id ?? null : current;
    });
  };

  /* ------------------------------- Tasks -------------------------------- */

  const saveTask = (draft: { title: string; assignee: string; status: TaskStatus; dueAt: string | null }) => {
    if (!group) return;
    if (taskModal.editing) {
      const editingId = taskModal.editing.id;
      const previous = taskModal.editing;
      patchGroup(group.id, (current) => {
        const updated: Group = {
          ...current,
          tasks: current.tasks.map((task) => (task.id === editingId ? { ...task, ...draft } : task)),
        };
        if (previous.status !== draft.status) {
          return logContribution(updated, member, `${draft.status === "done" ? "Completed" : draft.status === "in_progress" ? "Started" : "Reopened"} “${draft.title}”`);
        }
        return updated;
      }, "Task updated.");
    } else {
      patchGroup(group.id, (current) => logContribution({
        ...current,
        tasks: [...current.tasks, { id: uid("tsk"), title: draft.title, assignee: draft.assignee, status: draft.status, dueAt: draft.dueAt, createdAt: new Date().toISOString() }],
      }, member, `Added task “${draft.title}”`), "Task added to the board.");
    }
    setTaskModal({ open: false, editing: null });
  };

  const moveTask = (task: GroupTask, status: TaskStatus) => {
    if (!group) return;
    patchGroup(group.id, (current) => logContribution({
      ...current,
      tasks: current.tasks.map((item) => (item.id === task.id ? { ...item, status } : item)),
    }, member, status === "done" ? `Completed “${task.title}”` : status === "in_progress" ? `Started “${task.title}”` : `Moved “${task.title}” back to To do`));
  };

  const deleteTask = (task: GroupTask) => {
    if (!group) return;
    patchGroup(group.id, (current) => ({ ...current, tasks: current.tasks.filter((item) => item.id !== task.id) }), "Task deleted.");
  };

  /* -------------------------------- Chat -------------------------------- */

  const sendMessage = (event: React.FormEvent) => {
    event.preventDefault();
    if (!group) return;
    const body = chatText.trim();
    if (!body) { setChatError("Type a message first."); return; }
    if (body.length > 2000) { setChatError("Keep messages under 2000 characters."); return; }
    setChatError("");
    patchGroup(group.id, (current) => ({
      ...current,
      messages: [...current.messages, { id: uid("msg"), author: member, body, createdAt: new Date().toISOString() }],
    }));
    setChatText("");
  };

  /* -------------------------------- Files ------------------------------- */

  const uploadFile = async (file: File | undefined) => {
    if (!file || !group) return;
    setFileError("");
    if (file.size > MAX_FILE_BYTES) {
      setFileError(`“${file.name}” is ${bytesLabel(file.size)}. Keep files under 1.2 MB here. Share larger files through your school drive or a link.`);
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await fileToDataUrl(file);
      const groupId = group.id;
      patchGroup(groupId, (current) => logContribution({
        ...current,
        files: [...current.files, { id: uid("fil"), name: file.name, size: bytesLabel(file.size), uploadedBy: member, uploadedAt: new Date().toISOString(), dataUrl, mimeType: file.type || "application/octet-stream" }],
      }, member, `Uploaded ${file.name}`), `“${file.name}” added to the project files.`);
    } catch (err) {
      const message = errorMessage(err);
      if (message) setFileError(message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const downloadFile = (file: GroupFile) => {
    if (!file.dataUrl) {
      toast("This sample file has no attached content. Upload your own copy to download it here.", "info");
      return;
    }
    const link = document.createElement("a");
    link.href = file.dataUrl;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const deleteFile = (file: GroupFile) => {
    if (!group) return;
    patchGroup(group.id, (current) => ({ ...current, files: current.files.filter((item) => item.id !== file.id) }), "File removed.");
  };

  /* ------------------------------ Meetings ------------------------------ */

  const addMeeting = (draft: { title: string; startAt: string; endAt: string; location: string }) => {
    if (!group) return;
    const meeting: GroupMeeting = { id: uid("mtg"), ...draft, responses: {} };
    patchGroup(group.id, (current) => logContribution({ ...current, meetings: [...current.meetings, meeting] }, member, `Scheduled “${draft.title}”`), "Meeting proposed. Ask everyone to mark yes, maybe, or no.");
    setMeetingOpen(false);
  };

  const respondMeeting = (meeting: GroupMeeting, response: MeetingResponse) => {
    if (!group) return;
    patchGroup(group.id, (current) => ({
      ...current,
      meetings: current.meetings.map((item) => (item.id === meeting.id ? { ...item, responses: { ...item.responses, [member]: response } } : item)),
    }));
  };

  const deleteMeeting = (meetingId: string) => {
    if (!group) return;
    patchGroup(group.id, (current) => ({ ...current, meetings: current.meetings.filter((item) => item.id !== meetingId) }), "Meeting removed.");
  };

  /* --------------------------- Contributions ---------------------------- */

  const addManualContribution = (event: React.FormEvent) => {
    event.preventDefault();
    if (!group) return;
    const action = contribAction.trim();
    if (!action) { setContribError("Say what they did, like “Wrote the intro section”."); return; }
    if (contribMember && !group.members.some((item) => item.name === contribMember)) { setContribError("Pick a member from this project."); return; }
    setContribError("");
    patchGroup(group.id, (current) => logContribution(current, contribMember || member, action), "Contribution logged.");
    setContribAction("");
  };

  /* ------------------------------- Render ------------------------------- */

  if (loading && !state) {
    return (
      <div>
        <div className="mb-6">
          <div className="skeleton h-4 w-28" />
          <div className="skeleton mt-3 h-12 w-80 max-w-full" />
        </div>
        <LoadingState rows={3} label="Loading group projects" />
      </div>
    );
  }
  if (error && !state) {
    return (
      <div>
        <PageHeader eyebrow="Plan" title="Group projects, minus the group chat chaos." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!state) return null;

  const tabItems: { id: ProjectTab; label: string; icon: React.ReactNode; count?: number }[] = group ? [
    { id: "tasks", label: "Tasks", icon: <ListChecks className="h-3.5 w-3.5" />, count: group.tasks.filter((task) => task.status !== "done").length || undefined },
    { id: "chat", label: "Chat", icon: <MessageSquare className="h-3.5 w-3.5" />, count: group.messages.length || undefined },
    { id: "files", label: "Files", icon: <FolderOpen className="h-3.5 w-3.5" />, count: group.files.length || undefined },
    { id: "meetings", label: "Meetings", icon: <CalendarClock className="h-3.5 w-3.5" />, count: group.meetings.length || undefined },
    { id: "contributions", label: "Contributions", icon: <BarChart3 className="h-3.5 w-3.5" /> },
  ] : [];

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Plan"
        title="Group projects, minus the chaos."
        description="One shared board for tasks, chat, files, meetings, and who did what. Countdown to the deadline stays in view so nobody is surprised the night before."
        actions={
          <>
            <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted" role="status" aria-live="polite">
              {saveState === "saving" ? <><span className="h-2 w-2 animate-pulse rounded-full bg-warning" /> Saving…</> : saveState === "error" ? <><span className="h-2 w-2 rounded-full bg-danger" /> Not saved</> : <><Check className="h-3.5 w-3.5 text-success" /> Saved</>}
            </span>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>New project</Button>
          </>
        }
      />

      <InlineNotice tone="mock" className="mb-5">
        <strong className="font-semibold">One account, one board.</strong> Everything here is saved to your Blue Book account and works offline. Live editing by separate accounts is not part of v1 yet. Use this as your group’s source of truth on your device, or copy tasks into your shared chat.
      </InlineNotice>

      {groups.length === 0 || !group ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No group projects yet"
          description="Create a project with its deadline, add your teammates, then split the work into small tasks. Blue Book tracks who does what."
          action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>Create your first project</Button>}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Project list */}
          <aside className="lg:col-span-3">
            <p className="section-label mb-2">Your projects</p>
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
              {groups.map((item) => {
                const active = item.id === group.id;
                const c = countdownParts(item.dueAt);
                const doneTasks = item.tasks.filter((task) => task.status === "done").length;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectGroup(item.id)}
                    aria-pressed={active}
                    className={cn("min-w-[220px] shrink-0 rounded-2xl border px-4 py-3.5 text-left transition lg:min-w-0 lg:w-full", active ? "border-primary/50 bg-primary/[0.06]" : "border-line bg-surface hover:border-primary/30")}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className={cn("truncate text-[11px] font-bold uppercase tracking-[0.12em]", active ? "text-primary" : "text-muted")}>{item.course || "Project"}</span>
                      <ChevronRight className={cn("h-3.5 w-3.5 shrink-0", active ? "text-primary" : "text-faint")} aria-hidden="true" />
                    </span>
                    <span className="mt-0.5 block text-sm font-bold leading-snug text-ink">{item.title}</span>
                    <span className="mt-1.5 block text-[11px] font-medium text-muted">
                      {c.past ? "Deadline passed" : `${c.days}d ${c.hours}h left`} · {doneTasks}/{item.tasks.length} tasks
                    </span>
                    <ProgressBar value={item.tasks.length ? (doneTasks / item.tasks.length) * 100 : 0} tone={c.past ? "danger" : active ? "primary" : "lemon"} className="mt-2" label={`${doneTasks} of ${item.tasks.length} tasks done`} />
                  </button>
                );
              })}
            </div>
            <button type="button" onClick={() => setCreateOpen(true)} className="mt-2 hidden w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-line px-3 py-2.5 text-xs font-semibold text-muted transition hover:border-primary/40 hover:text-primary lg:flex">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> New project
            </button>
          </aside>

          {/* Dashboard */}
          <div className="min-w-0 space-y-4 lg:col-span-9">
            <ProjectHeader
              group={group}
              now={now}
              member={member}
              onMemberChange={setMember}
              onEdit={() => setEditOpen(true)}
              onDelete={() => setDeleteOpen(true)}
            />

            <div className="overflow-x-auto pb-1">
              <Tabs items={tabItems} value={tab} onChange={setTab} ariaLabel="Project sections" />
            </div>

            {tab === "tasks" && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-bold text-ink">Shared task board</h2>
                    <p className="mt-0.5 text-xs text-muted">{group.tasks.filter((task) => task.status === "done").length} of {group.tasks.length} done. Start, complete, edit, or delete any task.</p>
                  </div>
                  <Button icon={<Plus className="h-4 w-4" />} onClick={() => setTaskModal({ open: true, editing: null })}>Add task</Button>
                </div>
                {group.tasks.length === 0 ? (
                  <EmptyState
                    icon={<ListChecks className="h-6 w-6" />}
                    title="No tasks yet"
                    description="Break the project into small steps. Small tasks are easier to claim and easier to finish."
                    action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setTaskModal({ open: true, editing: null })}>Add the first task</Button>}
                  />
                ) : (
                  <div className="grid gap-4 md:grid-cols-3">
                    {(["todo", "in_progress", "done"] as TaskStatus[]).map((status) => {
                      const columnTasks = group.tasks.filter((task) => task.status === status).sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
                      return (
                        <div key={status} className="rounded-2xl border border-line bg-paper/40 p-3">
                          <div className="mb-2 flex items-center justify-between gap-2 px-1">
                            <span className="inline-flex items-center gap-2 text-xs font-bold text-ink">
                              <span className={cn("h-2 w-2 rounded-full", status === "todo" ? "bg-muted" : status === "in_progress" ? "bg-primary" : "bg-success")} aria-hidden="true" />
                              {STATUS_LABEL[status]}
                            </span>
                            <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-bold text-muted">{columnTasks.length}</span>
                          </div>
                          <div className="space-y-2">
                            {columnTasks.length === 0 && <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-muted">Nothing here.</p>}
                            {columnTasks.map((task) => (
                              <div key={task.id} className={cn("rounded-xl border bg-surface p-3", task.status === "done" ? "border-success/25" : "border-line")}>
                                <div className="flex items-start justify-between gap-2">
                                  <p className={cn("text-[13px] font-bold leading-snug", task.status === "done" ? "text-muted line-through" : "text-ink")}>{task.title}</p>
                                  <button type="button" onClick={() => deleteTask(task)} className="rounded p-1 text-faint transition hover:bg-danger/10 hover:text-danger" aria-label={`Delete task ${task.title}`}><Trash2 className="h-3.5 w-3.5" /></button>
                                </div>
                                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                                  <span className="inline-flex items-center gap-1 rounded-full bg-paper px-2 py-0.5 font-semibold text-ink">
                                    <User className="h-3 w-3" aria-hidden="true" /> {task.assignee}
                                  </span>
                                  {task.dueAt && (
                                    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold", new Date(task.dueAt).getTime() < now.getTime() && task.status !== "done" ? "bg-danger/10 text-danger" : "bg-paper text-muted")}>
                                      <Clock className="h-3 w-3" aria-hidden="true" /> {relativeDay(task.dueAt)}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-line/70 pt-2.5">
                                  {status === "todo" && <button type="button" onClick={() => moveTask(task, "in_progress")} className="btn-secondary !rounded-lg !px-2.5 !py-1.5 !text-[11px]">Start</button>}
                                  {status === "in_progress" && <button type="button" onClick={() => moveTask(task, "done")} className="btn-primary !rounded-lg !px-2.5 !py-1.5 !text-[11px]"><Check className="h-3 w-3" aria-hidden="true" /> Done</button>}
                                  {status === "in_progress" && <button type="button" onClick={() => moveTask(task, "todo")} className="btn-secondary !rounded-lg !px-2.5 !py-1.5 !text-[11px]">Back</button>}
                                  {status === "done" && <button type="button" onClick={() => moveTask(task, "todo")} className="btn-secondary !rounded-lg !px-2.5 !py-1.5 !text-[11px]">Reopen</button>}
                                  <button type="button" onClick={() => setTaskModal({ open: true, editing: task })} className="btn-icon ml-auto h-7 w-7" aria-label={`Edit task ${task.title}`}><FileText className="h-3.5 w-3.5" /></button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {tab === "chat" && (
              <Card className="flex flex-col overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
                  <div>
                    <h2 className="text-[15px] font-bold text-ink">Project chat</h2>
                    <p className="text-xs text-muted">Messages are saved with this project. Posts show the name picked above.</p>
                  </div>
                  <Pill tone="muted">{group.messages.length} message{group.messages.length === 1 ? "" : "s"}</Pill>
                </div>
                <div className="max-h-[52vh] min-h-[260px] space-y-3 overflow-y-auto px-4 py-4 sm:px-5" aria-live="polite">
                  {group.messages.length === 0 ? (
                    <div className="flex h-full min-h-[220px] flex-col items-center justify-center text-center">
                      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-paper text-primary"><MessageSquare className="h-5 w-5" aria-hidden="true" /></span>
                      <p className="text-sm font-semibold text-ink">No messages yet</p>
                      <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">Say hi, confirm the next meeting, or share what you’re working on. Keep it short and kind.</p>
                    </div>
                  ) : (
                    group.messages.map((message) => {
                      const mine = message.author === member;
                      return (
                        <div key={message.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
                          <div className={cn("max-w-[85%] rounded-2xl px-3.5 py-2.5 sm:max-w-[75%]", mine ? "rounded-br-md bg-primary text-primary-ink" : "rounded-bl-md border border-line bg-paper/70 text-ink")}>
                            <div className={cn("mb-0.5 flex items-center justify-between gap-3 text-[10px] font-bold", mine ? "text-primary-ink/70" : "text-muted")}>
                              <span>{mine ? "You" : message.author}</span>
                              <span className="font-medium opacity-75" title={formatDateTime(message.createdAt)}>{timeAgo(message.createdAt)}</span>
                            </div>
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.body}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>
                <form onSubmit={sendMessage} className="border-t border-line bg-paper/40 px-4 py-3 sm:px-5">
                  <label htmlFor="group-chat-input" className="sr-only">Message the group</label>
                  <div className="flex items-end gap-2">
                    <Textarea id="group-chat-input" value={chatText} onChange={(event) => { setChatText(event.target.value); setChatError(""); }} placeholder={`Message as ${member}…`} rows={2} maxLength={2000} invalid={Boolean(chatError)} className="min-h-[52px] flex-1" />
                    <Button type="submit" icon={<Send className="h-4 w-4" />} disabled={!chatText.trim()} aria-label="Send message" className="h-[52px]">Send</Button>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-faint">
                    <span className={chatError ? "font-medium text-danger" : ""} role={chatError ? "alert" : undefined}>{chatError || "No links or personal info you wouldn’t share with the whole group."}</span>
                    <span>{chatText.length}/2000</span>
                  </div>
                </form>
              </Card>
            )}

            {tab === "files" && (
              <Card className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-bold text-ink">Project files</h2>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">Small files only (under 1.2 MB), stored with this project in your account. Perfect for outlines, rubrics, and short drafts. Use a shared drive for slides, videos, or big PDFs.</p>
                  </div>
                  <>
                    <input ref={fileInputRef} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => void uploadFile(event.target.files?.[0])} />
                    <Button icon={<Upload className="h-4 w-4" />} loading={uploading} onClick={() => fileInputRef.current?.click()}>Upload file</Button>
                  </>
                </div>
                {fileError && <InlineNotice tone="danger" className="mt-3">{fileError}</InlineNotice>}
                {group.files.length === 0 ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-8 text-center">
                    <Paperclip className="mx-auto h-5 w-5 text-primary" aria-hidden="true" />
                    <p className="mt-2 text-sm font-semibold text-ink">No files yet</p>
                    <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-muted">Upload the assignment sheet, your outline, or a draft so everyone can download it.</p>
                  </div>
                ) : (
                  <ul className="mt-4 space-y-2">
                    {group.files.map((file) => (
                      <li key={file.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-paper/40 px-3.5 py-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><FileText className="h-5 w-5" aria-hidden="true" /></span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-ink">{file.name}</p>
                          <p className="mt-0.5 text-[11px] text-muted">{file.size} · {file.uploadedBy} · {timeAgo(file.uploadedAt)}{file.dataUrl ? "" : " · sample file, no content attached"}</p>
                          {file.note && <p className="mt-0.5 text-xs text-muted">{file.note}</p>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button type="button" onClick={() => downloadFile(file)} disabled={!file.dataUrl} className="btn-secondary btn-sm" title={file.dataUrl ? `Download ${file.name}` : "Sample file — no attached content"} aria-label={`Download ${file.name}`}>
                            <Download className="h-3.5 w-3.5" aria-hidden="true" /> <span className="hidden sm:inline">Download</span>
                          </button>
                          <button type="button" onClick={() => deleteFile(file)} className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete file ${file.name}`}><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-4 text-[11px] leading-relaxed text-muted">Removing a file here removes it for this account. Files are not shared live with separate accounts in v1.</p>
              </Card>
            )}

            {tab === "meetings" && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-bold text-ink">Meeting scheduler</h2>
                    <p className="mt-0.5 text-xs text-muted">Propose a time, then everyone marks yes, maybe, or no. You are responding as <strong className="font-semibold text-ink">{member}</strong>.</p>
                  </div>
                  <Button icon={<Plus className="h-4 w-4" />} onClick={() => setMeetingOpen(true)}>Propose a meeting</Button>
                </div>
                {group.meetings.length === 0 ? (
                  <EmptyState
                    icon={<CalendarClock className="h-6 w-6" />}
                    title="No meetings proposed"
                    description="Pick a time that works for most of the group. Everyone can respond with yes, maybe, or no."
                    action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setMeetingOpen(true)}>Propose a meeting</Button>}
                  />
                ) : (
                  <MeetingList group={group} member={member} now={now} onRespond={respondMeeting} onDelete={deleteMeeting} />
                )}
              </div>
            )}

            {tab === "contributions" && (
              <ContributionsPanel group={group} member={member} onLog={addManualContribution} contribMember={contribMember} setContribMember={setContribMember} contribAction={contribAction} setContribAction={setContribAction} contribError={contribError} setContribError={setContribError} />
            )}
          </div>
        </div>
      )}

      {/* ------------------------------ Modals ----------------------------- */}
      <ProjectModal open={createOpen} onClose={() => setCreateOpen(false)} onSave={createProject} defaultName={profile.displayName || "You"} mode="create" />
      {group && <ProjectModal open={editOpen} onClose={() => setEditOpen(false)} onSave={(draft) => saveProjectEdits({ title: draft.title, course: draft.course, dueAt: draft.dueAt, description: draft.description })} defaultName={profile.displayName || "You"} mode="edit" initial={{ title: group.title, course: group.course, dueAt: group.dueAt, description: group.description ?? "", members: group.members.map((item) => item.name).filter((name) => name !== "You") }} />}
      {group && (
        <TaskModal
          open={taskModal.open}
          onClose={() => setTaskModal({ open: false, editing: null })}
          onSave={saveTask}
          group={group}
          editing={taskModal.editing}
        />
      )}
      {group && <MeetingModal open={meetingOpen} onClose={() => setMeetingOpen(false)} onSave={addMeeting} />}

      <ConfirmDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Delete this project?" confirmLabel="Delete project" onConfirm={deleteProject}>
        <p>“{group?.title}” will be removed from your project board, including its tasks, chat, files, meetings, and contribution log. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}

/* ============================== Header ================================ */

function ProjectHeader({ group, now, member, onMemberChange, onEdit, onDelete }: { group: Group; now: Date; member: string; onMemberChange: (name: string) => void; onEdit: () => void; onDelete: () => void }) {
  const c = countdownParts(group.dueAt);
  const done = group.tasks.filter((task) => task.status === "done").length;
  const pctDone = group.tasks.length > 0 ? (done / group.tasks.length) * 100 : 0;
  return (
    <div className="card-ink p-5 sm:p-6">
      <div className="pointer-events-none absolute -right-16 -top-20 h-52 w-52 rounded-full border-[24px] border-[#ffe45c]/85" aria-hidden="true" />
      <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {group.course && <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#ffe45c]">{group.course}</span>}
            <span className="text-[11px] font-medium text-white/55">Due {formatDateTime(group.dueAt)}</span>
          </div>
          <h2 className="mt-2 font-display text-[2.1rem] leading-[1.03] sm:text-4xl">{group.title}</h2>
          {group.description && <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/70">{group.description}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {group.members.map((item) => (
              <span key={item.id} className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold", item.name === member ? "bg-[#ffe45c] text-[#12151f]" : "border border-white/15 bg-white/[0.07] text-white/75")}>
                {item.name}{item.name === member ? " · you" : ""}
              </span>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <label htmlFor="acting-member" className="text-[11px] font-semibold text-white/55">Acting as</label>
            <select id="acting-member" value={member} onChange={(event) => onMemberChange(event.target.value)} className="rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white focus:border-[#ffe45c] focus:outline-none" aria-label="Act as which group member">
              {group.members.map((item) => <option key={item.id} value={item.name} className="text-[#12151f]">{item.name}</option>)}
            </select>
            <button type="button" onClick={onEdit} className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-semibold text-white/80 transition hover:bg-white/10">Edit details</button>
            <button type="button" onClick={onDelete} className="rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-semibold text-[#ffb4a2] transition hover:bg-white/10">Delete</button>
          </div>
        </div>

        <div className="w-full shrink-0 rounded-2xl bg-[#fbf8f0] p-4 text-[#12151f] lg:w-[250px]">
          <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#5a6070]">{c.past ? "Deadline passed" : "Time left"}</p>
          {c.past ? (
            <p className="mt-1 font-display text-3xl leading-none">Past due</p>
          ) : (
            <div className="mt-2 grid grid-cols-4 gap-1 text-center">
              {[{ v: c.days, l: "days" }, { v: c.hours, l: "hrs" }, { v: c.minutes, l: "min" }, { v: c.seconds, l: "sec" }].map((part) => (
                <div key={part.l}>
                  <p className="font-display text-[2rem] leading-none tabular-nums">{String(part.v).padStart(2, "0")}</p>
                  <p className="mt-0.5 text-[9px] font-bold uppercase tracking-wider text-[#5a6070]">{part.l}</p>
                </div>
              ))}
            </div>
          )}
          <div className="mt-3 border-t border-[#12151f]/10 pt-3">
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span>Tasks done</span>
              <span>{done}/{group.tasks.length}</span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#12151f]/10">
              <div className="h-full rounded-full bg-[#1f4bff] transition-[width] duration-500" style={{ width: `${pctDone}%` }} />
            </div>
            <p className="mt-1.5 text-[10px] font-medium text-[#5a6070]">{group.contributions.length} contribution{group.contributions.length === 1 ? "" : "s"} logged</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================ Meeting list ============================ */

function MeetingList({ group, member, now, onRespond, onDelete }: { group: Group; member: string; now: Date; onRespond: (meeting: GroupMeeting, response: MeetingResponse) => void; onDelete: (id: string) => void }) {
  const sorted = [...group.meetings].sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
  const upcoming = sorted.filter((meeting) => new Date(meeting.endAt).getTime() >= now.getTime());
  const yesCount = (meeting: GroupMeeting) => Object.values(meeting.responses).filter((value) => value === "yes").length;
  const bestId = upcoming.length > 0 ? [...upcoming].sort((a, b) => yesCount(b) - yesCount(a))[0]?.id : null;
  const bestYes = upcoming.find((meeting) => meeting.id === bestId) ? yesCount(upcoming.find((meeting) => meeting.id === bestId)!) : 0;

  return (
    <div className="space-y-3">
      {sorted.map((meeting) => {
        const past = new Date(meeting.endAt).getTime() < now.getTime();
        const mine = meeting.responses[member];
        const counts = { yes: 0, maybe: 0, no: 0, none: 0 };
        for (const item of group.members) {
          const response = meeting.responses[item.name];
          if (response === "yes" || response === "maybe" || response === "no") counts[response] += 1;
          else counts.none += 1;
        }
        const isBest = !past && meeting.id === bestId && bestYes > 0;
        const namesFor = (response: MeetingResponse) => group.members.filter((item) => meeting.responses[item.name] === response).map((item) => item.name);
        return (
          <Card key={meeting.id} className={cn("p-5", isBest && "border-primary/40")}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {past ? <Pill tone="muted">Finished</Pill> : isBest ? <Pill tone="lemon">Best turnout so far</Pill> : <Pill tone="primary">Upcoming</Pill>}
                  {mine && <Pill tone={mine === "yes" ? "success" : mine === "maybe" ? "default" : "danger"}>You: {mine}</Pill>}
                </div>
                <h3 className="mt-1.5 text-[17px] font-bold leading-snug text-ink">{meeting.title}</h3>
                <p className="mt-1 text-xs text-muted">
                  <CalendarClock className="mr-1 inline h-3 w-3" aria-hidden="true" />
                  {formatDate(meeting.startAt, { weekday: "long", month: "short", day: "numeric" })} · {formatTime(meeting.startAt)}–{formatTime(meeting.endAt)}{meeting.location ? ` · ${meeting.location}` : ""}
                </p>
              </div>
              <button type="button" onClick={() => onDelete(meeting.id)} className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete meeting ${meeting.title}`}><Trash2 className="h-3.5 w-3.5" /></button>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              <div className="rounded-xl border border-success/25 bg-success/[0.06] px-3 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-success">Yes · {counts.yes}</p>
                <p className="mt-0.5 text-xs leading-snug text-ink">{namesFor("yes").join(", ") || "Nobody yet"}</p>
              </div>
              <div className="rounded-xl border border-line bg-paper/50 px-3 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Maybe · {counts.maybe}</p>
                <p className="mt-0.5 text-xs leading-snug text-ink">{namesFor("maybe").join(", ") || "Nobody yet"}</p>
              </div>
              <div className="rounded-xl border border-danger/20 bg-danger/[0.04] px-3 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-danger">No · {counts.no}</p>
                <p className="mt-0.5 text-xs leading-snug text-ink">{namesFor("no").join(", ") || "Nobody yet"}</p>
              </div>
            </div>

            {!past && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
                <span className="text-xs font-semibold text-muted">Respond as {member}:</span>
                {(["yes", "maybe", "no"] as MeetingResponse[]).map((response) => (
                  <button
                    key={response}
                    type="button"
                    onClick={() => onRespond(meeting, response)}
                    aria-pressed={mine === response}
                    className={cn("rounded-full border px-3.5 py-1.5 text-xs font-bold capitalize transition", mine === response ? (response === "yes" ? "border-success bg-success text-white" : response === "maybe" ? "border-ink bg-ink text-paper" : "border-danger bg-danger text-white") : "border-line bg-surface text-muted hover:border-primary/40 hover:text-ink")}
                  >
                    {response}
                  </button>
                ))}
                {bestYes > 0 && isBest && <span className="ml-auto text-[11px] font-medium text-muted">Most yes votes among upcoming times.</span>}
              </div>
            )}
            {past && mine && <p className="mt-3 border-t border-line/70 pt-3 text-[11px] text-muted">This meeting has passed. You answered “{mine}”.</p>}
          </Card>
        );
      })}
    </div>
  );
}

/* ========================== Contributions ============================ */

function ContributionsPanel({ group, member, onLog, contribMember, setContribMember, contribAction, setContribAction, contribError, setContribError }: {
  group: Group;
  member: string;
  onLog: (event: React.FormEvent) => void;
  contribMember: string;
  setContribMember: (value: string) => void;
  contribAction: string;
  setContribAction: (value: string) => void;
  contribError: string;
  setContribError: (value: string) => void;
}) {
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    group.members.forEach((item) => map.set(item.name, 0));
    group.contributions.forEach((item) => map.set(item.member, (map.get(item.member) ?? 0) + 1));
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [group.contributions, group.members]);
  const max = Math.max(1, ...counts.map(([, count]) => count));
  const total = group.contributions.length;
  const tasksDoneBy = (name: string) => group.tasks.filter((task) => task.status === "done" && task.assignee === name).length;

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <Card className="p-5 lg:col-span-5">
        <h2 className="text-[15px] font-bold text-ink">Who did what</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">Every task added, task finished, chat-free action, file upload, and meeting counts here. Add a manual entry when someone does something the board does not see, like bringing snacks or editing the slides.</p>
        <div className="mt-4 space-y-4">
          {counts.map(([name, count]) => (
            <div key={name}>
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-semibold text-ink">{name}{name === member ? " (you)" : ""}</span>
                <span className="text-xs font-semibold text-muted">{count} contribution{count === 1 ? "" : "s"}</span>
              </div>
              <ProgressBar value={(count / max) * 100} tone={name === member ? "primary" : "lemon"} className="mt-1.5" label={`${name}: ${count} contributions`} />
              <p className="mt-1 text-[11px] text-muted">{tasksDoneBy(name)} completed task{tasksDoneBy(name) === 1 ? "" : "s"} assigned</p>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-xl bg-paper px-3.5 py-3 text-[11px] leading-relaxed text-muted">
          {total === 0 ? "No contributions logged yet. Add a task, upload a file, or schedule a meeting and it will show up here." : `${total} contribution${total === 1 ? "" : "s"} logged so far. Use this to make sure the work is shared fairly, not to keep score.`}
        </div>

        <form onSubmit={onLog} className="mt-4 border-t border-line pt-4">
          <p className="text-sm font-bold text-ink">Log a contribution</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-[140px_1fr]">
            <label htmlFor="contrib-member" className="sr-only">Member</label>
            <Select id="contrib-member" value={contribMember || member} onChange={(event) => { setContribMember(event.target.value); setContribError(""); }}>
              {group.members.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
            </Select>
            <label htmlFor="contrib-action" className="sr-only">What they did</label>
            <Input id="contrib-action" value={contribAction} onChange={(event) => { setContribAction(event.target.value); setContribError(""); }} placeholder="e.g. Wrote the intro section" maxLength={140} invalid={Boolean(contribError)} />
          </div>
          {contribError && <p className="error-text" role="alert">{contribError}</p>}
          <Button type="submit" variant="secondary" icon={<Plus className="h-4 w-4" />} disabled={!contribAction.trim()} className="mt-2">Add entry</Button>
        </form>
      </Card>

      <Card className="p-5 lg:col-span-7">
        <SectionTitle title="Activity log" description="Newest first. Entries cannot be edited, but the count is a record, not a grade." />
        {group.contributions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-8 text-center">
            <BarChart3 className="mx-auto h-5 w-5 text-primary" aria-hidden="true" />
            <p className="mt-2 text-sm font-semibold text-ink">Nothing logged yet</p>
            <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-muted">Add or finish a task and it will appear here automatically with who did it.</p>
          </div>
        ) : (
          <ol className="relative space-y-3 border-l border-line pl-4">
            {group.contributions.slice(0, 40).map((item) => (
              <li key={item.id} className="relative">
                <span className="absolute -left-[22px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-paper bg-primary" aria-hidden="true" />
                <p className="text-sm leading-snug text-ink"><strong className="font-bold">{item.member}</strong> <span className="text-muted">{item.action}</span></p>
                <p className="mt-0.5 text-[11px] text-faint" title={formatDateTime(item.at)}>{timeAgo(item.at)}</p>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-4 flex items-start gap-2 text-[11px] leading-relaxed text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          Contribution logs only capture activity inside this project on your account. Use them as a conversation starter with your group, not as proof for a grade appeal.
        </p>
      </Card>
    </div>
  );
}

/* ============================== Modals ================================ */

function ProjectModal({ open, onClose, onSave, defaultName, mode, initial }: {
  open: boolean;
  onClose: () => void;
  onSave: (draft: { title: string; course: string; dueAt: string; description: string; members: string[] }) => void;
  defaultName: string;
  mode: "create" | "edit";
  initial?: { title: string; course: string; dueAt: string; description: string; members: string[] };
}) {
  const [title, setTitle] = useState("");
  const [course, setCourse] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [dueTime, setDueTime] = useState("23:59");
  const [description, setDescription] = useState("");
  const [members, setMembers] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setErrors({});
    if (mode === "edit" && initial) {
      const due = new Date(initial.dueAt);
      setTitle(initial.title);
      setCourse(initial.course);
      setDueDate(`${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`);
      setDueTime(`${String(due.getHours()).padStart(2, "0")}:${String(due.getMinutes()).padStart(2, "0")}`);
      setDescription(initial.description);
      setMembers(initial.members.join(", "));
    } else {
      setTitle("");
      setCourse("");
      setDueDate(todayIso(7));
      setDueTime("23:59");
      setDescription("");
      setMembers(defaultName && defaultName !== "You" ? "" : "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Give the project a short name.";
    if (title.trim().length > 100) next.title = "Keep the title under 100 characters.";
    if (course.trim().length > 60) next.course = "Keep the course name under 60 characters.";
    if (description.trim().length > 400) next.description = "Keep the description under 400 characters.";
    if (!dueDate) next.dueDate = "Pick the deadline date.";
    if (!dueTime) next.dueTime = "Pick a deadline time.";
    let dueAt = "";
    if (dueDate && dueTime) {
      const parsed = new Date(`${dueDate}T${dueTime}`);
      if (Number.isNaN(parsed.getTime())) next.dueDate = "That date and time is not valid.";
      else {
        dueAt = parsed.toISOString();
        if (mode === "create" && parsed.getTime() < Date.now()) next.dueDate = "Pick a deadline in the future.";
      }
    }
    const list = members.split(",").map((name) => name.trim()).filter(Boolean);
    if (list.length > 8) next.members = "Keep the group to 9 people including you.";
    if (list.some((name) => name.length > 40)) next.members = "Keep each name under 40 characters.";
    setErrors(next);
    if (Object.keys(next).length > 0 || !dueAt) return;
    onSave({ title: title.trim(), course: course.trim(), dueAt, description: description.trim(), members: list });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === "edit" ? "Edit project details" : "New group project"}
      description={mode === "edit" ? "Update the name, course, deadline, or description." : "Set the shared deadline and list your teammates. You are added automatically as “You”."}
      size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="project-form" icon={mode === "edit" ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}>{mode === "edit" ? "Save changes" : "Create project"}</Button></>}
    >
      <form id="project-form" onSubmit={submit} className="space-y-4" noValidate>
        {Object.keys(errors).length > 0 && <InlineNotice tone="danger">Check the highlighted fields and try again.</InlineNotice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Project name" htmlFor="proj-title" error={errors.title}>
            <Input id="proj-title" value={title} onChange={(event) => { setTitle(event.target.value); setErrors((c) => ({ ...c, title: "" })); }} placeholder="e.g. Cell Cycle Presentation" maxLength={100} invalid={Boolean(errors.title)} />
          </Field>
          <Field label="Course or class" htmlFor="proj-course" error={errors.course} optional>
            <Input id="proj-course" value={course} onChange={(event) => { setCourse(event.target.value); setErrors((c) => ({ ...c, course: "" })); }} placeholder="e.g. BIOL 201" maxLength={60} invalid={Boolean(errors.course)} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Shared deadline date" htmlFor="proj-due-date" error={errors.dueDate}>
            <Input id="proj-due-date" type="date" value={dueDate} onChange={(event) => { setDueDate(event.target.value); setErrors((c) => ({ ...c, dueDate: "" })); }} invalid={Boolean(errors.dueDate)} />
          </Field>
          <Field label="Deadline time" htmlFor="proj-due-time" error={errors.dueTime}>
            <Input id="proj-due-time" type="time" value={dueTime} onChange={(event) => { setDueTime(event.target.value); setErrors((c) => ({ ...c, dueTime: "" })); }} invalid={Boolean(errors.dueTime)} />
          </Field>
        </div>
        <Field label="Teammates" htmlFor="proj-members" error={errors.members} hint="Separate names with commas. Include yourself as “You” only if you want to; you are added either way." optional>
          <Input id="proj-members" value={members} onChange={(event) => { setMembers(event.target.value); setErrors((c) => ({ ...c, members: "" })); }} placeholder={defaultName && defaultName !== "You" ? `e.g. ${defaultName}, Maya Patel, Devon Brooks` : "e.g. Maya Patel, Devon Brooks, Lina Haddad"} invalid={Boolean(errors.members)} />
        </Field>
        <Field label="What is the project about?" htmlFor="proj-description" error={errors.description} optional>
          <Textarea id="proj-description" value={description} onChange={(event) => { setDescription(event.target.value); setErrors((c) => ({ ...c, description: "" })); }} placeholder="One or two sentences: the assignment, the format, the audience." rows={3} maxLength={400} invalid={Boolean(errors.description)} />
        </Field>
      </form>
    </Modal>
  );
}

function TaskModal({ open, onClose, onSave, group, editing }: {
  open: boolean;
  onClose: () => void;
  onSave: (draft: { title: string; assignee: string; status: TaskStatus; dueAt: string | null }) => void;
  group: Group;
  editing: GroupTask | null;
}) {
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState("You");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (editing) {
      setTitle(editing.title);
      setAssignee(group.members.some((item) => item.name === editing.assignee) ? editing.assignee : "Everyone");
      setStatus(editing.status);
      setDueDate(editing.dueAt ? editing.dueAt.slice(0, 10) : "");
    } else {
      setTitle("");
      setAssignee(group.members.some((item) => item.name === "You") ? "You" : group.members[0]?.name ?? "Everyone");
      setStatus("todo");
      setDueDate("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const clean = title.trim();
    if (!clean) { setError("Add a short task title, like “Make the cytokinesis diagram”."); return; }
    if (clean.length > 140) { setError("Keep the task title under 140 characters."); return; }
    const dueAt = dueDate ? new Date(`${dueDate}T18:00:00`).toISOString() : null;
    onSave({ title: clean, assignee, status, dueAt });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit task" : "Add a task"}
      description="Small, specific tasks are easier to finish. Pick one owner so nobody waits for someone else to start."
      size="md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="task-form" icon={<Check className="h-4 w-4" />}>{editing ? "Save task" : "Add task"}</Button></>}
    >
      <form id="task-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Task" htmlFor="task-title" error={error}>
          <Input id="task-title" value={title} onChange={(event) => { setTitle(event.target.value); setError(""); }} placeholder="e.g. Build slides for prophase → metaphase" maxLength={140} invalid={Boolean(error)} autoFocus />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Who owns it?" htmlFor="task-assignee">
            <Select id="task-assignee" value={assignee} onChange={(event) => setAssignee(event.target.value)}>
              <option value="Everyone">Everyone</option>
              {group.members.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}
            </Select>
          </Field>
          <Field label="Status" htmlFor="task-status">
            <Select id="task-status" value={status} onChange={(event) => setStatus(event.target.value as TaskStatus)}>
              <option value="todo">To do</option>
              <option value="in_progress">In progress</option>
              <option value="done">Done</option>
            </Select>
          </Field>
        </div>
        <Field label="Due date" htmlFor="task-due" hint="Optional. Use a date before the project deadline so there is time to review." optional>
          <Input id="task-due" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

function MeetingModal({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: (draft: { title: string; startAt: string; endAt: string; location: string }) => void }) {
  const [title, setTitle] = useState("Project meeting");
  const [date, setDate] = useState("");
  const [start, setStart] = useState("17:00");
  const [duration, setDuration] = useState("60");
  const [location, setLocation] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setTitle("Project meeting"); setDate(todayIso(1)); setStart("17:00"); setDuration("60"); setLocation(""); setErrors({});
  }, [open]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Give the meeting a short name.";
    if (!date) next.date = "Pick a date.";
    if (!start) next.start = "Pick a start time.";
    const minutes = Number(duration);
    if (!Number.isFinite(minutes) || minutes < 15 || minutes > 480) next.duration = "Pick a length between 15 minutes and 8 hours.";
    let startAt = "";
    let endAt = "";
    if (date && start) {
      const parsed = new Date(`${date}T${start}`);
      if (Number.isNaN(parsed.getTime())) next.date = "That date and time is not valid.";
      else {
        startAt = parsed.toISOString();
        endAt = new Date(parsed.getTime() + (Number.isFinite(minutes) ? minutes : 60) * 60_000).toISOString();
      }
    }
    if (location.trim().length > 120) next.location = "Keep the location under 120 characters.";
    setErrors(next);
    if (Object.keys(next).length > 0 || !startAt) return;
    onSave({ title: title.trim(), startAt, endAt, location: location.trim() });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Propose a meeting"
      description="Everyone can mark yes, maybe, or no from the Meetings tab. The time with the most yes votes is marked as the best turnout."
      size="md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="meeting-form" icon={<Plus className="h-4 w-4" />}>Propose meeting</Button></>}
    >
      <form id="meeting-form" onSubmit={submit} className="space-y-4" noValidate>
        {Object.keys(errors).length > 0 && <InlineNotice tone="danger">Check the highlighted fields and try again.</InlineNotice>}
        <Field label="Meeting name" htmlFor="meeting-title" error={errors.title}>
          <Input id="meeting-title" value={title} onChange={(event) => { setTitle(event.target.value); setErrors((c) => ({ ...c, title: "" })); }} placeholder="e.g. Slide review" maxLength={80} invalid={Boolean(errors.title)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Date" htmlFor="meeting-date" error={errors.date}>
            <Input id="meeting-date" type="date" value={date} onChange={(event) => { setDate(event.target.value); setErrors((c) => ({ ...c, date: "" })); }} invalid={Boolean(errors.date)} />
          </Field>
          <Field label="Start time" htmlFor="meeting-start" error={errors.start}>
            <Input id="meeting-start" type="time" value={start} onChange={(event) => { setStart(event.target.value); setErrors((c) => ({ ...c, start: "" })); }} invalid={Boolean(errors.start)} />
          </Field>
          <Field label="Length (minutes)" htmlFor="meeting-duration" error={errors.duration}>
            <Select id="meeting-duration" value={duration} onChange={(event) => { setDuration(event.target.value); setErrors((c) => ({ ...c, duration: "" })); }}>
              {[30, 45, 60, 90, 120].map((value) => <option key={value} value={value}>{value} min</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Where?" htmlFor="meeting-location" error={errors.location} hint="Room, library floor, or a video link. Everyone still needs to agree before it is official." optional>
          <Input id="meeting-location" value={location} onChange={(event) => { setLocation(event.target.value); setErrors((c) => ({ ...c, location: "" })); }} placeholder="e.g. Library room 204" maxLength={120} invalid={Boolean(errors.location)} />
        </Field>
      </form>
    </Modal>
  );
}
