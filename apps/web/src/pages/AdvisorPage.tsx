import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, ArrowRight, BookOpen, CalendarRange, Check, CheckCircle2, ClipboardList, Compass,
  Copy, Download, FileText, GraduationCap, Info, Lightbulb, Loader2, Pencil, Plus, RefreshCw,
  Sparkles, Target, Trash2, Upload, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import {
  Button, Card, ConfirmDialog, ErrorState, Field, InlineNotice, Input, LoadingState, Modal,
  PageHeader, Pill, ProgressBar, Select, Tabs, Textarea,
} from "../components/ui";
import { Markdown } from "../components/Markdown";
import { cn, downloadBlob, providerDisplayName, timeAgo, uid } from "../lib/utils";

/* ------------------------------ Types ------------------------------- */

type ReqStatus = "complete" | "in_progress" | "not_started";
type AdvisorTab = "audit" | "planner" | "majors" | "questions";

interface Requirement {
  id: string;
  name: string;
  category: string;
  credits: number;
  status: ReqStatus;
  courses: string[];
  prerequisite?: string;
  notes?: string;
}
interface PlannedCourse { id: string; name: string; credits: number; requirementId: string | null }
interface TimelineItem { id: string; label: string; when: string; done: boolean }
interface CompareOption { id: string; name: string; kind: "major" | "minor"; notes: string }
interface AdvisorQuestion { id: string; text: string; asked: boolean }
interface AdvisorData {
  audit: { source: string; totalCreditsRequired: number; requirements: Requirement[] };
  strengths: string[];
  interests: string[];
  concerns: string;
  advisorQuestions: AdvisorQuestion[];
  timeline: TimelineItem[];
  plannedCourses: PlannedCourse[];
  compareOptions: CompareOption[];
  compareReply: string;
  compareMock: boolean;
  compareAt: string | null;
}

const CATEGORIES = ["Major", "Minor", "General education", "Elective", "Other"] as const;
const STATUS_OPTIONS: { value: ReqStatus; label: string }[] = [
  { value: "complete", label: "Complete" },
  { value: "in_progress", label: "In progress" },
  { value: "not_started", label: "Not started" },
];
const EMPTY_DATA: AdvisorData = {
  audit: { source: "", totalCreditsRequired: 120, requirements: [] },
  strengths: [],
  interests: [],
  concerns: "",
  advisorQuestions: [],
  timeline: [],
  plannedCourses: [],
  compareOptions: [],
  compareReply: "",
  compareMock: false,
  compareAt: null,
};

/* ---------------------------- Normalizing ---------------------------- */

function normalizeCategory(value: unknown): string {
  const raw = String(value ?? "").trim();
  const lower = raw.toLowerCase();
  if (lower.includes("general") || lower === "gen ed" || lower === "gened") return "General education";
  if (lower.includes("elective")) return "Elective";
  if (lower.includes("minor")) return "Minor";
  if (lower.includes("major") || lower.includes("core")) return "Major";
  return (CATEGORIES as readonly string[]).includes(raw) ? raw : "Other";
}
function normalizeStatus(value: unknown): ReqStatus {
  const lower = String(value ?? "").toLowerCase();
  if (lower === "complete" || lower === "completed" || lower === "done") return "complete";
  if (lower === "in_progress" || lower.includes("progress")) return "in_progress";
  return "not_started";
}
function normalizeAdvisor(raw: unknown): AdvisorData {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const auditRaw = source.audit && typeof source.audit === "object" ? (source.audit as Record<string, unknown>) : {};
  const reqRaw = Array.isArray(auditRaw.requirements) ? auditRaw.requirements : [];
  const requirements: Requirement[] = reqRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item, index) => ({
      id: typeof item.id === "string" && item.id ? item.id : `req-${index + 1}-${uid("r").slice(-4)}`,
      name: String(item.name ?? "Untitled requirement").slice(0, 120),
      category: normalizeCategory(item.category),
      credits: Number.isFinite(Number(item.credits)) ? Math.max(0, Number(item.credits)) : 3,
      status: normalizeStatus(item.status),
      courses: Array.isArray(item.courses) ? item.courses.map((course) => String(course)).filter(Boolean) : [],
      prerequisite: item.prerequisite ? String(item.prerequisite) : undefined,
      notes: item.notes ? String(item.notes) : undefined,
    }));
  const total = Number(auditRaw.totalCreditsRequired);
  const questionsRaw = Array.isArray(source.advisorQuestions) ? source.advisorQuestions : [];
  const advisorQuestions: AdvisorQuestion[] = questionsRaw
    .map((item, index): AdvisorQuestion | null => {
      if (typeof item === "string") return { id: `q-${index + 1}`, text: item, asked: false };
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        const text = String(record.text ?? record.question ?? "").trim();
        if (!text) return null;
        return { id: typeof record.id === "string" ? record.id : `q-${index + 1}`, text, asked: Boolean(record.asked) };
      }
      return null;
    })
    .filter((item): item is AdvisorQuestion => Boolean(item));
  const timeline: TimelineItem[] = (Array.isArray(source.timeline) ? source.timeline : [])
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item, index) => ({
      id: typeof item.id === "string" ? item.id : `tl-${index + 1}`,
      label: String(item.label ?? "Step"),
      when: String(item.when ?? "When?"),
      done: Boolean(item.done),
    }));
  const plannedCourses: PlannedCourse[] = (Array.isArray(source.plannedCourses) ? source.plannedCourses : [])
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : uid("course"),
      name: String(item.name ?? "Course"),
      credits: Number.isFinite(Number(item.credits)) ? Number(item.credits) : 3,
      requirementId: typeof item.requirementId === "string" ? item.requirementId : null,
    }));
  const compareOptions: CompareOption[] = (Array.isArray(source.compareOptions) ? source.compareOptions : [])
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item): CompareOption => ({
      id: typeof item.id === "string" ? item.id : uid("opt"),
      name: String(item.name ?? ""),
      kind: String(item.kind) === "minor" ? "minor" : "major",
      notes: String(item.notes ?? ""),
    }))
    .filter((item) => item.name);
  return {
    audit: {
      source: String(auditRaw.source ?? ""),
      totalCreditsRequired: Number.isFinite(total) && total > 0 ? Math.min(400, total) : 120,
      requirements,
    },
    strengths: (Array.isArray(source.strengths) ? source.strengths : []).map(String).filter(Boolean),
    interests: (Array.isArray(source.interests) ? source.interests : []).map(String).filter(Boolean),
    concerns: String(source.concerns ?? ""),
    advisorQuestions,
    timeline,
    plannedCourses,
    compareOptions,
    compareReply: String(source.compareReply ?? ""),
    compareMock: Boolean(source.compareMock),
    compareAt: typeof source.compareAt === "string" ? source.compareAt : null,
  };
}

/* ------------------------------ Page -------------------------------- */

export default function AdvisorPage() {
  useDocumentTitle("Advisor");
  const { profile, provider, toast } = useApp();
  const { data, loading, error, reload } = useApi<{ data: unknown; updatedAt: string | null }>("/api/state/advisor");
  const [adv, setAdv] = useState<AdvisorData | null>(null);
  const [tab, setTab] = useState<AdvisorTab>("audit");
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [questionsBusy, setQuestionsBusy] = useState(false);
  const [questionsError, setQuestionsError] = useState("");

  const hydratedRef = useRef(false);
  const advRef = useRef<AdvisorData | null>(null);
  const pendingRef = useRef<AdvisorData | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const saveSeq = useRef(0);
  const saveRef = useRef<(() => Promise<void>) | null>(null);
  advRef.current = adv;

  useEffect(() => {
    if (hydratedRef.current || !data) return;
    const normalized = normalizeAdvisor(data.data);
    setAdv(normalized);
    setSavedAt(data.updatedAt);
    hydratedRef.current = true;
    setSaveState("saved");
  }, [data]);

  const saveNow = useCallback(async () => {
    const payload = pendingRef.current ?? advRef.current;
    if (!payload) return;
    window.clearTimeout(timerRef.current);
    const seq = ++saveSeq.current;
    setSaveState("saving");
    setSaveError("");
    try {
      const result = await api<{ queued?: boolean; updatedAt?: string }>("/api/state/advisor", { method: "PUT", body: { data: payload } });
      if (seq !== saveSeq.current) return;
      if (pendingRef.current === payload) pendingRef.current = null;
      if (result?.queued) {
        setSaveState("dirty");
        return;
      }
      setSavedAt(result?.updatedAt ?? new Date().toISOString());
      setSaveState("saved");
    } catch (err) {
      if (seq !== saveSeq.current) return;
      const message = errorMessage(err);
      setSaveError(message || "Changes are not saved yet.");
      setSaveState("error");
    }
  }, []);
  saveRef.current = saveNow;

  const scheduleSave = useCallback(() => {
    setSaveState("dirty");
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { void saveRef.current?.(); }, 900);
  }, []);

  // Flush any pending edits when leaving the page.
  useEffect(() => {
    return () => {
      window.clearTimeout(timerRef.current);
      if (pendingRef.current) {
        const payload = pendingRef.current;
        pendingRef.current = null;
        void api("/api/state/advisor", { method: "PUT", body: { data: payload }, queue: true }).catch(() => {});
      }
    };
  }, []);

  const mutate = useCallback((updater: (current: AdvisorData) => AdvisorData) => {
    setAdv((current) => {
      const base = current ?? EMPTY_DATA;
      const next = updater(base);
      pendingRef.current = next;
      return next;
    });
    scheduleSave();
  }, [scheduleSave]);

  const generateQuestions = async () => {
    const current = advRef.current ?? EMPTY_DATA;
    if (current.interests.length === 0 && !profile.major && !current.concerns.trim()) {
      setQuestionsError("Add your major, interests, or a concern first so the questions are specific to you.");
      setTab("questions");
      return;
    }
    setTab("questions");
    setQuestionsBusy(true);
    setQuestionsError("");
    try {
      const response = await api<{ result: { questions: string[] }; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: {
          task: "advisor_questions",
          payload: {
            major: profile.major || "your intended major",
            interests: current.interests.join(", "),
            concerns: current.concerns,
          },
        },
        queue: false,
        cache: false,
      });
      const incoming = (response.result?.questions ?? []).map((text) => String(text).trim()).filter(Boolean);
      const existing = new Set(current.advisorQuestions.map((item) => item.text.toLowerCase()));
      const fresh = incoming.filter((text) => !existing.has(text.toLowerCase()));
      if (fresh.length === 0) {
        toast("Those questions are already in your list. Edit your concerns or interests for different ones.", "info");
        return;
      }
      mutate((state) => ({
        ...state,
        advisorQuestions: [...state.advisorQuestions, ...fresh.map((text) => ({ id: uid("q"), text, asked: false }))],
      }));
      toast(`${fresh.length} question${fresh.length === 1 ? "" : "s"} added. Edit or delete any of them.`, "success");
      setQuestionsBusy(false);
      return;
    } catch (err) {
      const message = errorMessage(err);
      if (message) setQuestionsError(message);
    } finally {
      setQuestionsBusy(false);
    }
  };

  if (!adv) {
    return (
      <div className="animate-fade-up">
        <PageHeader eyebrow="Personal AI" title="Academic advisor prep." description="Track requirements, sketch a semester plan, compare programs, and leave with better questions." />
        {error ? <ErrorState message={error} onRetry={reload} /> : <LoadingState rows={4} label="Loading your advising workspace" />}
      </div>
    );
  }

  const reqs = adv.audit.requirements;
  const completedCredits = reqs.filter((req) => req.status === "complete").reduce((sum, req) => sum + req.credits, 0);
  const inProgressCredits = reqs.filter((req) => req.status === "in_progress").reduce((sum, req) => sum + req.credits, 0);
  const totalRequired = adv.audit.totalCreditsRequired || 120;
  const neededCredits = Math.max(0, totalRequired - completedCredits);
  const remainingReqs = reqs.filter((req) => req.status !== "complete");
  const remainingReqCredits = remainingReqs.reduce((sum, req) => sum + req.credits, 0);
  const progress = Math.min(100, Math.max(0, (completedCredits / totalRequired) * 100));
  const plannedCredits = adv.plannedCourses.reduce((sum, course) => sum + course.credits, 0);
  const loadForEstimate = plannedCredits > 0 ? plannedCredits : 15;
  const estimatedTerms = remainingReqCredits > 0 ? Math.max(1, Math.ceil(remainingReqCredits / loadForEstimate)) : 0;

  const tabs: { id: AdvisorTab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: "audit", label: "Degree audit", icon: <ClipboardList className="h-3.5 w-3.5" />, count: reqs.length },
    { id: "planner", label: "Semester plan", icon: <CalendarRange className="h-3.5 w-3.5" />, count: adv.plannedCourses.length },
    { id: "majors", label: "Compare majors", icon: <Compass className="h-3.5 w-3.5" /> },
    { id: "questions", label: "Ask your advisor", icon: <Lightbulb className="h-3.5 w-3.5" />, count: adv.advisorQuestions.length },
  ];

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Personal AI"
        title="Academic advisor prep."
        description="Enter or upload your degree audit, sketch next semester, compare majors and minors, and leave with sharp questions. Blue Book helps you prepare; your registrar and advisor confirm the official rules."
        actions={
          <>
            <Pill tone={provider.mock ? "lemon" : "success"} icon={<Sparkles className="h-3 w-3" aria-hidden="true" />}>{provider.mock ? "Mock AI" : providerDisplayName(provider.name)}</Pill>
            <SaveStatus state={saveState} error={saveError} savedAt={savedAt} onRetry={() => void saveNow()} />
          </>
        }
      />

      <InlineNotice tone="warning" className="mb-5">
        <strong className="font-semibold">Always confirm with your official audit.</strong> Credit counts, prerequisites, and graduation rules here come from what you entered and from AI parsing. They are a planning aid, not an official graduation check. Verify with your registrar or advisor before registration or graduation.
      </InlineNotice>

      {/* Summary strip */}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Credits completed" value={`${completedCredits}`} sub={`of ${totalRequired} required`} tone="primary" />
        <Metric label="In progress" value={`${inProgressCredits}`} sub="credits this term" tone="lemon" />
        <Metric label="Still needed" value={`${neededCredits}`} sub={`${remainingReqs.length} requirement${remainingReqs.length === 1 ? "" : "s"} left`} tone="plain" />
        <Metric label="Rough timeline" value={remainingReqCredits > 0 ? `${estimatedTerms} term${estimatedTerms === 1 ? "" : "s"}` : "—"} sub={remainingReqCredits > 0 ? `at ~${loadForEstimate} credits per term` : "add remaining requirements"} tone="plain" />
      </div>
      <Card className="mb-5 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-ink">Audit progress</span>
          <span className="text-muted">{Math.round(progress)}% of {totalRequired} credits complete by your entries</span>
        </div>
        <ProgressBar value={progress} className="mt-2.5" tone="primary" label="Degree progress" />
      </Card>

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={tabs} value={tab} onChange={setTab} ariaLabel="Advisor sections" />
      </div>

      {tab === "audit" && (
        <AuditTab adv={adv} mutate={mutate} onGoQuestions={() => void generateQuestions()} questionsBusy={questionsBusy} />
      )}
      {tab === "planner" && <PlannerTab adv={adv} mutate={mutate} estimatedTerms={estimatedTerms} loadForEstimate={loadForEstimate} />}
      {tab === "majors" && <MajorsTab adv={adv} mutate={mutate} />}
      {tab === "questions" && (
        <QuestionsTab
          adv={adv}
          mutate={mutate}
          onGenerate={() => void generateQuestions()}
          generating={questionsBusy}
          genError={questionsError}
          onDismissError={() => setQuestionsError("")}
        />
      )}
    </div>
  );
}

/* ----------------------------- Small UI ----------------------------- */

function SaveStatus({ state, error, savedAt, onRetry }: { state: "saved" | "dirty" | "saving" | "error"; error: string; savedAt: string | null; onRetry: () => void }) {
  if (state === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-danger" role="status">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> {error || "Not saved"}
        <button type="button" className="link text-xs" onClick={onRetry}>Retry</button>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-muted" role="status" aria-live="polite">
      {state === "saving" ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : state === "dirty" ? <Pencil className="h-3 w-3" aria-hidden="true" /> : <Check className="h-3 w-3 text-success" aria-hidden="true" />}
      {state === "saving" ? "Saving…" : state === "dirty" ? "Unsaved changes" : savedAt ? `Saved ${timeAgo(savedAt)}` : "Saved"}
    </span>
  );
}

function Metric({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: "primary" | "lemon" | "plain" }) {
  return (
    <div className={cn("rounded-2xl border p-4", tone === "primary" ? "border-primary/20 bg-primary/[0.06]" : tone === "lemon" ? "border-[#12151f]/10 bg-lemon" : "border-line bg-surface")}>
      <p className={cn("text-[10px] font-bold uppercase tracking-[0.14em]", tone === "lemon" ? "text-[#12151f]/60" : "text-muted")}>{label}</p>
      <p className={cn("mt-1 font-display text-4xl leading-none", tone === "lemon" ? "text-[#12151f]" : "text-ink")}>{value}</p>
      <p className={cn("mt-1 text-[11px] font-medium", tone === "lemon" ? "text-[#12151f]/65" : "text-muted")}>{sub}</p>
    </div>
  );
}

function TagEditor({ label, hint, items, onChange, placeholder, accent }: { label: string; hint?: string; items: string[]; onChange: (next: string[]) => void; placeholder: string; accent?: "coral" | "primary" }) {
  const [draft, setDraft] = useState("");
  const inputId = React.useId();
  const add = () => {
    const pieces = draft.split(",").map((item) => item.trim()).filter(Boolean);
    if (pieces.length === 0) return;
    const merged = [...items];
    for (const piece of pieces) {
      if (!merged.some((item) => item.toLowerCase() === piece.toLowerCase())) merged.push(piece.slice(0, 60));
    }
    onChange(merged.slice(0, 20));
    setDraft("");
  };
  return (
    <div>
      <label htmlFor={inputId} className="label">{label}</label>
      {items.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {items.map((item) => (
            <span key={item} className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold", accent === "coral" ? "border-coral/25 bg-coral/[0.08] text-ink" : "border-primary/20 bg-primary/[0.07] text-ink")}>
              {item}
              <button type="button" onClick={() => onChange(items.filter((entry) => entry !== item))} className="rounded-full p-0.5 text-muted transition hover:bg-ink/10 hover:text-ink" aria-label={`Remove ${item}`}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Input
          id={inputId}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }}
          placeholder={placeholder}
          aria-describedby={hint ? `${inputId}-hint` : undefined}
        />
        <Button type="button" variant="secondary" onClick={add} disabled={!draft.trim()}>Add</Button>
      </div>
      {hint && <p id={`${inputId}-hint`} className="hint">{hint}</p>}
    </div>
  );
}

/* --------------------------- Requirement modal ---------------------- */

function RequirementModal({ initial, onClose, onSave }: { initial: Requirement | null; onClose: () => void; onSave: (next: Requirement, isNew: boolean) => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [category, setCategory] = useState(initial?.category ?? "Major");
  const [credits, setCredits] = useState(initial ? String(initial.credits) : "3");
  const [status, setStatus] = useState<ReqStatus>(initial?.status ?? "not_started");
  const [courses, setCourses] = useState((initial?.courses ?? []).join(", "));
  const [prerequisite, setPrerequisite] = useState(initial?.prerequisite ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!name.trim()) nextErrors.name = "Give the requirement a name, like “Intro to Statistics”.";
    if (name.trim().length > 120) nextErrors.name = "Keep the name under 120 characters.";
    const creditValue = Number(credits);
    if (!credits.trim() || !Number.isFinite(creditValue) || creditValue <= 0) nextErrors.credits = "Enter a credit amount greater than 0.";
    else if (creditValue > 30) nextErrors.credits = "That looks too high for one requirement. Use 30 or less.";
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      document.getElementById(`req-${Object.keys(nextErrors)[0]}`)?.focus();
      return;
    }
    const parsedCourses = courses.split(",").map((item) => item.trim()).filter(Boolean).slice(0, 20);
    onSave(
      {
        id: initial?.id ?? uid("req"),
        name: name.trim(),
        category: normalizeCategory(category),
        credits: Math.round(creditValue * 100) / 100,
        status,
        courses: parsedCourses,
        prerequisite: prerequisite.trim() || undefined,
        notes: notes.trim() || undefined,
      },
      !initial,
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? "Edit requirement" : "Add a requirement"}
      description="Copy this from your official degree audit. A requirement can be a single course, a group of courses, or a category."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="requirement-form">{initial ? "Save changes" : "Add requirement"}</Button>
        </>
      }
    >
      <form id="requirement-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Requirement name" htmlFor="req-name" error={errors.name}>
          <Input id="req-name" value={name} onChange={(event) => { setName(event.target.value); setErrors((current) => ({ ...current, name: "" })); }} placeholder="e.g. Data Structures" invalid={Boolean(errors.name)} maxLength={120} autoFocus />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Category" htmlFor="req-category" className="sm:col-span-3">
            <Select id="req-category" value={category} onChange={(event) => setCategory(event.target.value)}>
              {CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
            </Select>
          </Field>
          <Field label="Credits" htmlFor="req-credits" error={errors.credits}>
            <Input id="req-credits" type="number" inputMode="decimal" step="0.5" min="0.5" max="30" value={credits} onChange={(event) => { setCredits(event.target.value); setErrors((current) => ({ ...current, credits: "" })); }} invalid={Boolean(errors.credits)} />
          </Field>
          <Field label="Status" htmlFor="req-status" className="sm:col-span-2">
            <Select id="req-status" value={status} onChange={(event) => setStatus(event.target.value as ReqStatus)}>
              {STATUS_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Courses already counting toward it" htmlFor="req-courses" hint="Separate course codes with commas. Leave blank if none yet." optional>
          <Input id="req-courses" value={courses} onChange={(event) => setCourses(event.target.value)} placeholder="CS 210, MATH 210" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Prerequisite" htmlFor="req-prerequisite" hint="What must be finished first? From your audit." optional>
            <Input id="req-prerequisite" value={prerequisite} onChange={(event) => setPrerequisite(event.target.value)} placeholder="Data Structures" maxLength={140} />
          </Field>
          <Field label="Note" htmlFor="req-notes" optional>
            <Input id="req-notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Only offered in fall" maxLength={200} />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------ Audit tab --------------------------- */

function AuditTab({ adv, mutate, onGoQuestions, questionsBusy }: { adv: AdvisorData; mutate: (updater: (current: AdvisorData) => AdvisorData) => void; onGoQuestions: () => void; questionsBusy: boolean }) {
  const { toast, provider } = useApp();
  const [modal, setModal] = useState<{ open: boolean; editing: Requirement | null }>({ open: false, editing: null });
  const [deleteTarget, setDeleteTarget] = useState<Requirement | null>(null);
  const [auditText, setAuditText] = useState("");
  const [inputMode, setInputMode] = useState<"paste" | "upload">("paste");
  const [extracting, setExtracting] = useState(false);
  const [extractName, setExtractName] = useState("");
  const [extractError, setExtractError] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState("");
  const [preview, setPreview] = useState<{ requirements: Omit<Requirement, "id">[]; warnings: string[]; totalCredits: number; mock: boolean; sourceLabel: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const reqs = adv.audit.requirements;

  const saveRequirement = (next: Requirement, isNew: boolean) => {
    mutate((current) => ({
      ...current,
      audit: {
        ...current.audit,
        requirements: isNew ? [...current.audit.requirements, next] : current.audit.requirements.map((req) => (req.id === next.id ? next : req)),
      },
    }));
    setModal({ open: false, editing: null });
    toast(isNew ? "Requirement added." : "Requirement updated.", "success");
  };

  const removeRequirement = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    mutate((current) => ({
      ...current,
      audit: { ...current.audit, requirements: current.audit.requirements.filter((req) => req.id !== target.id) },
      plannedCourses: current.plannedCourses.map((course) => (course.requirementId === target.id ? { ...course, requirementId: null } : course)),
    }));
    setDeleteTarget(null);
    toast("Requirement removed.", "success");
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setExtractError("");
    setExtracting(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const result = await api<{ text: string; kind: string; filename: string }>("/api/files/extract", { method: "POST", formData, queue: false, cache: false });
      const text = (result.text ?? "").trim();
      if (!text) {
        setExtractError("No selectable text was found in that file. If it is a scanned PDF, paste the text manually or type the requirements below.");
        return;
      }
      setAuditText(text.slice(0, 80_000));
      setExtractName(result.filename || file.name);
      setInputMode("paste");
      toast("File read. Review the text, then parse it into a checklist.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setExtractError(message);
    } finally {
      setExtracting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const parseAudit = async () => {
    const text = auditText.trim();
    if (text.length < 20) {
      setParseError("Paste or upload at least a few lines of your degree audit first, or add requirements one by one.");
      return;
    }
    setParseError("");
    setParsing(true);
    try {
      const response = await api<{ result: { requirements: Omit<Requirement, "id">[]; totalCredits?: number; warnings?: string[] }; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: { task: "degree_audit", payload: { text } },
        queue: false,
        cache: false,
      });
      const parsed = (response.result?.requirements ?? [])
        .filter((req) => req && req.name)
        .map((req) => ({
          name: String(req.name).slice(0, 120),
          category: normalizeCategory(req.category),
          credits: Number.isFinite(Number(req.credits)) && Number(req.credits) > 0 ? Math.min(30, Number(req.credits)) : 3,
          status: normalizeStatus(req.status),
          courses: Array.isArray(req.courses) ? req.courses.map(String).filter(Boolean) : [],
          prerequisite: req.prerequisite ? String(req.prerequisite) : undefined,
          notes: req.notes ? String(req.notes) : undefined,
        }));
      if (parsed.length === 0) {
        setParseError("The parser did not find clear requirements in that text. Try adding more detail, or enter requirements one by one below.");
        return;
      }
      setPreview({
        requirements: parsed,
        warnings: response.result?.warnings ?? [],
        totalCredits: Number(response.result?.totalCredits) || parsed.reduce((sum, req) => sum + req.credits, 0),
        mock: Boolean(response.mock),
        sourceLabel: extractName ? `Uploaded file: ${extractName}` : "Pasted audit text",
      });
    } catch (err) {
      const message = errorMessage(err);
      if (message) setParseError(message);
    } finally {
      setParsing(false);
    }
  };

  const applyPreview = (mode: "add" | "replace") => {
    if (!preview) return;
    const incoming: Requirement[] = preview.requirements.map((req, index) => ({ ...req, id: uid(`req-${index}`) }));
    mutate((current) => {
      if (mode === "replace") {
        const inProgressNames = new Set(current.plannedCourses.map((course) => course.requirementId).filter(Boolean));
        return {
          ...current,
          audit: { ...current.audit, source: preview.sourceLabel, requirements: incoming },
          plannedCourses: current.plannedCourses.map((course) => (course.requirementId && inProgressNames.has(course.requirementId) ? { ...course, requirementId: null } : course)),
        };
      }
      const existing = new Set(current.audit.requirements.map((req) => req.name.toLowerCase()));
      const fresh = incoming.filter((req) => !existing.has(req.name.toLowerCase()));
      return {
        ...current,
        audit: { ...current.audit, source: current.audit.source || preview.sourceLabel, requirements: [...current.audit.requirements, ...fresh] },
      };
    });
    const skipped = mode === "add" ? incoming.length - preview.requirements.filter((req) => !new Set(reqs.map((existing) => existing.name.toLowerCase())).has(req.name.toLowerCase())).length : 0;
    setPreview(null);
    setAuditText("");
    setExtractName("");
    toast(mode === "replace" ? `Checklist replaced with ${incoming.length} parsed requirements. Review every one.` : skipped > 0 ? `${incoming.length - skipped} requirements added. ${skipped} duplicate${skipped === 1 ? "" : "s"} skipped.` : `${incoming.length} requirements added. Review every one.`, "success");
  };

  const grouped = CATEGORIES.map((category) => ({
    category,
    items: reqs.filter((req) => (category === "Other" ? !["Major", "Minor", "General education", "Elective"].includes(req.category) : req.category === category)),
  })).filter((group) => group.items.length > 0);

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        {/* Requirements checklist */}
        <Card className="p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Your requirements checklist</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Tick off what’s done, mark what’s in progress this term, and keep the rest as not started. Prerequisites are only what you typed, so double-check them.</p>
            </div>
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setModal({ open: true, editing: null })} className="shrink-0">Add requirement</Button>
          </div>

          {reqs.length === 0 ? (
            <div className="mt-5 rounded-2xl border border-dashed border-line bg-paper/40 px-5 py-8 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-primary"><ClipboardList className="h-6 w-6" aria-hidden="true" /></span>
              <h3 className="mt-3 font-display text-2xl leading-tight text-ink">Add your audit to see what’s left</h3>
              <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">Paste your degree audit below and let AI pull out a draft checklist, or add requirements by hand. You review everything before it saves.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button variant="secondary" size="sm" icon={<Sparkles className="h-3.5 w-3.5 text-primary" />} onClick={() => document.getElementById("audit-paste")?.focus()}>Paste audit text</Button>
                <Button variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setModal({ open: true, editing: null })}>Add manually</Button>
              </div>
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              {grouped.map((group) => (
                <section key={group.category} aria-label={`${group.category} requirements`}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="section-label">{group.category}</h3>
                    <span className="text-[11px] font-medium text-muted">{group.items.length} item{group.items.length === 1 ? "" : "s"}</span>
                  </div>
                  <ul className="space-y-2">
                    {group.items.map((req) => {
                      const done = req.status === "complete";
                      return (
                        <li key={req.id} className={cn("rounded-2xl border px-3.5 py-3 transition", done ? "border-success/25 bg-success/[0.04]" : "border-line bg-paper/35")}>
                          <div className="flex flex-wrap items-start gap-3 sm:flex-nowrap">
                            <button
                              type="button"
                              onClick={() => mutate((current) => ({ ...current, audit: { ...current.audit, requirements: current.audit.requirements.map((item) => (item.id === req.id ? { ...item, status: item.status === "complete" ? "not_started" : "complete" } : item)) } }))}
                              className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 transition", done ? "border-success bg-success text-white" : "border-line bg-surface text-transparent hover:border-primary")}
                              aria-label={done ? `Mark ${req.name} as not complete` : `Mark ${req.name} as complete`}
                              aria-pressed={done}
                              title={done ? "Completed" : "Mark complete"}
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <div className="min-w-0 flex-1">
                              <p className={cn("text-sm font-bold leading-snug", done ? "text-ink/75" : "text-ink")}>{req.name}</p>
                              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                                <span className="font-semibold text-ink/70">{req.credits} credit{req.credits === 1 ? "" : "s"}</span>
                                {req.courses.length > 0 && <span>· {req.courses.join(", ")}</span>}
                              </p>
                              {req.prerequisite && (
                                <p className="mt-1.5 inline-flex items-start gap-1.5 rounded-lg bg-warning/10 px-2 py-1 text-[11px] font-medium leading-relaxed text-ink">
                                  <ArrowRight className="mt-0.5 h-3 w-3 shrink-0 text-warning" aria-hidden="true" /> Needs first: {req.prerequisite}
                                </p>
                              )}
                              {req.notes && <p className="mt-1 text-[11px] leading-relaxed text-muted">{req.notes}</p>}
                            </div>
                            <div className="flex w-full shrink-0 items-center justify-between gap-1.5 sm:w-auto sm:justify-end">
                              <label className="sr-only" htmlFor={`status-${req.id}`}>Status for {req.name}</label>
                              <select
                                id={`status-${req.id}`}
                                value={req.status}
                                onChange={(event) => mutate((current) => ({ ...current, audit: { ...current.audit, requirements: current.audit.requirements.map((item) => (item.id === req.id ? { ...item, status: event.target.value as ReqStatus } : item)) } }))}
                                className={cn("rounded-lg border bg-surface px-2 py-1.5 text-[11px] font-bold focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25", req.status === "complete" ? "border-success/30 text-success" : req.status === "in_progress" ? "border-warning/40 text-ink" : "border-line text-muted")}
                              >
                                {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                              </select>
                              <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${req.name}`} onClick={() => setModal({ open: true, editing: req })}><Pencil className="h-3.5 w-3.5" /></button>
                              <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete ${req.name}`} onClick={() => setDeleteTarget(req)}><Trash2 className="h-3.5 w-3.5" /></button>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </Card>

        {/* Import audit */}
        <Card className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Upload className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <h2 className="text-[15px] font-bold text-ink">Import from your degree audit</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Upload a PDF, TXT, Markdown, or EPUB file, or paste the text. AI drafts a checklist; you check and edit every line before it saves.</p>
            </div>
          </div>

          <div className="mt-4 inline-flex rounded-full border border-line bg-paper p-1" role="tablist" aria-label="Audit import method">
            {(["paste", "upload"] as const).map((item) => (
              <button key={item} type="button" role="tab" aria-selected={inputMode === item} onClick={() => setInputMode(item)} className={cn("rounded-full px-3.5 py-1.5 text-xs font-semibold transition", inputMode === item ? "bg-ink text-paper" : "text-muted hover:text-ink")}>
                {item === "paste" ? "Paste text" : "Upload file"}
              </button>
            ))}
          </div>

          {inputMode === "upload" ? (
            <div className="mt-4">
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.txt,.md,.markdown,.epub,application/pdf,text/plain,text/markdown,application/epub+zip"
                className="sr-only"
                id="audit-file"
                onChange={(event) => void handleFile(event.target.files?.[0])}
              />
              <label htmlFor="audit-file" className={cn("flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line bg-paper/40 px-4 py-8 text-center transition hover:border-primary/45 hover:bg-paper", extracting && "pointer-events-none opacity-60")}>
                {extracting ? <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" /> : <Upload className="h-6 w-6 text-primary" aria-hidden="true" />}
                <span className="mt-2 text-sm font-bold text-ink">{extracting ? "Reading your file…" : "Choose a degree audit file"}</span>
                <span className="mt-1 text-xs text-muted">PDF with selectable text, TXT, MD, or EPUB · up to 50 MB</span>
              </label>
              {extractName && <p className="mt-2 text-xs font-medium text-success">Loaded: {extractName}. Text is in the paste box below.</p>}
              {extractError && <InlineNotice tone="danger" className="mt-3">{extractError}</InlineNotice>}
              <p className="mt-2 text-[11px] leading-relaxed text-muted">Scanned PDFs have no selectable text. Export a text-based audit from your student portal, or paste the lines manually.</p>
            </div>
          ) : (
            <div className="mt-4">
              <label htmlFor="audit-paste" className="label">Audit text</label>
              <Textarea
                id="audit-paste"
                value={auditText}
                onChange={(event) => { setAuditText(event.target.value); if (parseError) setParseError(""); }}
                placeholder={"Paste lines like:\nMajor core requirements — 30 credits — in progress\nGeneral education: Natural Science with lab — 4 credits — complete\nFree electives — 9 credits — not started"}
                className="min-h-[150px] font-mono text-xs leading-relaxed"
                maxLength={80_000}
                invalid={Boolean(parseError)}
                aria-describedby={parseError ? "audit-parse-error" : "audit-paste-hint"}
              />
              {parseError ? <p id="audit-parse-error" className="error-text" role="alert">{parseError}</p> : <p id="audit-paste-hint" className="hint">{auditText.trim().length.toLocaleString()} characters. Works best when each requirement is on its own line with a credit number and status word.</p>}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button onClick={() => void parseAudit()} loading={parsing} disabled={extracting || auditText.trim().length < 20} icon={!parsing ? <Sparkles className="h-4 w-4" /> : undefined}>
              {parsing ? "Reading your audit…" : "Parse into checklist"}
            </Button>
            {auditText && !parsing && (
              <Button variant="ghost" size="sm" onClick={() => { setAuditText(""); setExtractName(""); setParseError(""); }}>Clear text</Button>
            )}
            <span className="text-[11px] text-muted">{provider.mock ? "Mock parser: reads lines and keywords, then gives you a draft to edit." : "AI drafts the checklist; you review every item."}</span>
          </div>
        </Card>
      </div>

      {/* Aside */}
      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">Audit details</p>
          <div className="mt-3 space-y-4">
            <Field label="Total credits required to graduate" htmlFor="audit-total" hint="Most bachelor’s degrees need 120. Check your official audit.">
              <Input
                id="audit-total"
                type="number"
                inputMode="numeric"
                min={1}
                max={400}
                value={Number.isFinite(adv.audit.totalCreditsRequired) ? adv.audit.totalCreditsRequired : 120}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (event.target.value === "") return;
                  mutate((current) => ({ ...current, audit: { ...current.audit, totalCreditsRequired: Math.min(400, Math.max(1, Number.isFinite(next) ? next : 120)) } }));
                }}
                onBlur={(event) => {
                  const next = Number(event.target.value);
                  if (!event.target.value || !Number.isFinite(next) || next <= 0) {
                    mutate((current) => ({ ...current, audit: { ...current.audit, totalCreditsRequired: 120 } }));
                  }
                }}
              />
            </Field>
            <Field label="Where this audit came from" htmlFor="audit-source" hint="For example: “Official audit PDF exported March 2026”." optional>
              <Textarea id="audit-source" value={adv.audit.source} onChange={(event) => mutate((current) => ({ ...current, audit: { ...current.audit, source: event.target.value.slice(0, 300) } }))} placeholder="Official audit, exported on…" className="min-h-[70px] text-sm" maxLength={300} />
            </Field>
          </div>
        </Card>

        <Card className="p-5">
          <p className="section-label">Before you register</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Compare this checklist to your official audit in the student portal.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Prerequisites change. Confirm them in the course catalog, not just here.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Ask whether any course counts for two requirements at once.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Graduation is confirmed by your registrar, never by this app.</li>
          </ul>
        </Card>

        <Card className="card-lemon p-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#12151f]/60">Next step</p>
          <h3 className="mt-1 font-display text-[1.8rem] leading-[1.05] text-[#12151f]">Turn this audit into advisor questions.</h3>
          <p className="mt-1.5 text-xs leading-relaxed text-[#12151f]/70">Get a list of specific things to ask, including missing requirements and prerequisite chains.</p>
          <Button variant="ink" size="sm" className="mt-3 w-full" onClick={onGoQuestions} loading={questionsBusy}>
            Generate questions <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </Card>
      </aside>

      {/* Requirement modal */}
      {modal.open && (
        <RequirementModal initial={modal.editing} onClose={() => setModal({ open: false, editing: null })} onSave={saveRequirement} />
      )}

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={removeRequirement} title="Delete this requirement?" confirmLabel="Delete requirement">
        <p>“{deleteTarget?.name}” will be removed from your checklist. Any planned course linked to it stays in your semester plan but is unlinked.</p>
      </ConfirmDialog>

      {/* Parsed preview modal */}
      {preview && (
        <Modal
          open
          onClose={() => setPreview(null)}
          title="Review what the parser found"
          description="Nothing has been saved yet. Check every line, then choose whether to add or replace."
          size="lg"
          footer={
            <>
              <Button variant="secondary" onClick={() => setPreview(null)}>Cancel</Button>
              <Button variant="secondary" onClick={() => applyPreview("add")}>Add {preview.requirements.length} to checklist</Button>
              {reqs.length > 0 && <Button variant="primary" onClick={() => applyPreview("replace")}>Replace checklist</Button>}
            </>
          }
        >
          {preview.mock && <InlineNotice tone="mock" className="mb-3">Mock parser: this reads lines and keywords only. Edit anything that looks wrong after adding it.</InlineNotice>}
          {preview.warnings.length > 0 && (
            <div className="mb-3 space-y-1.5">
              {preview.warnings.map((warning, index) => <InlineNotice key={index} tone="warning">{warning}</InlineNotice>)}
            </div>
          )}
          <div className="rounded-2xl border border-line bg-paper/40 px-3.5 py-3">
            <p className="mb-2 text-xs font-semibold text-ink">Source: {preview.sourceLabel}</p>
            <ul className="divide-y divide-line/70">
              {preview.requirements.map((req, index) => (
                <li key={index} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink">{req.name}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{req.category} · {req.credits} credits{req.courses.length > 0 ? ` · ${req.courses.join(", ")}` : ""}</p>
                    {req.notes && <p className="mt-0.5 text-[11px] text-muted">{req.notes}</p>}
                  </div>
                  <Pill tone={req.status === "complete" ? "success" : req.status === "in_progress" ? "lemon" : "muted"} className="shrink-0">
                    {STATUS_OPTIONS.find((item) => item.value === req.status)?.label}
                  </Pill>
                </li>
              ))}
            </ul>
          </div>
          {reqs.length > 0 && (
            <p className="mt-3 text-xs leading-relaxed text-muted">
              <strong className="font-semibold text-ink">Add</strong> keeps your current {reqs.length} requirement{reqs.length === 1 ? "" : "s"} and skips duplicates by name. <strong className="font-semibold text-ink">Replace</strong> discards your current checklist and uses only these {preview.requirements.length} items. You can still edit or delete them afterward.
            </p>
          )}
        </Modal>
      )}
    </div>
  );
}

/* ----------------------------- Planner tab -------------------------- */

function PlannerTab({ adv, mutate, estimatedTerms, loadForEstimate }: { adv: AdvisorData; mutate: (updater: (current: AdvisorData) => AdvisorData) => void; estimatedTerms: number; loadForEstimate: number }) {
  const { toast } = useApp();
  const [courseName, setCourseName] = useState("");
  const [courseCredits, setCourseCredits] = useState("3");
  const [courseReq, setCourseReq] = useState("");
  const [planError, setPlanError] = useState("");
  const [tlLabel, setTlLabel] = useState("");
  const [tlWhen, setTlWhen] = useState("");
  const [tlError, setTlError] = useState("");
  const [rebuildOpen, setRebuildOpen] = useState(false);

  const remainingReqs = adv.audit.requirements.filter((req) => req.status !== "complete");
  const plannedCredits = adv.plannedCourses.reduce((sum, course) => sum + course.credits, 0);
  const coveredIds = new Set(adv.plannedCourses.map((course) => course.requirementId).filter(Boolean) as string[]);
  const coveredReqs = adv.audit.requirements.filter((req) => coveredIds.has(req.id));

  const addCourse = (event: React.FormEvent) => {
    event.preventDefault();
    const name = courseName.trim();
    const credits = Number(courseCredits);
    if (!name) { setPlanError("Add a course name or placeholder, like “BIOL 202”.", ); return; }
    if (!courseCredits.trim() || !Number.isFinite(credits) || credits <= 0) { setPlanError("Enter credits greater than 0 for this course."); return; }
    if (credits > 12) { setPlanError("A single course is rarely more than 12 credits. Check the number."); return; }
    if (adv.plannedCourses.length >= 12) { setPlanError("You can plan up to 12 courses in one term. Remove one first."); return; }
    setPlanError("");
    mutate((current) => ({
      ...current,
      plannedCourses: [...current.plannedCourses, { id: uid("course"), name: name.slice(0, 80), credits: Math.round(credits * 100) / 100, requirementId: courseReq || null }],
    }));
    setCourseName("");
    setCourseCredits("3");
    setCourseReq("");
  };

  const addTimeline = (event: React.FormEvent) => {
    event.preventDefault();
    if (!tlLabel.trim()) { setTlError("Give the milestone a name, like “Algorithms”."); return; }
    setTlError("");
    mutate((current) => ({
      ...current,
      timeline: [...current.timeline, { id: uid("tl"), label: tlLabel.trim().slice(0, 100), when: tlWhen.trim().slice(0, 60) || "When?", done: false }],
    }));
    setTlLabel("");
    setTlWhen("");
  };

  const rebuildTimeline = () => {
    const pending = adv.audit.requirements.filter((req) => req.status !== "complete").sort((a, b) => (a.status === b.status ? 0 : a.status === "in_progress" ? -1 : 1));
    if (pending.length === 0) {
      setRebuildOpen(false);
      toast("No remaining requirements to build a timeline from. Add requirements in the Audit tab first.", "info");
      return;
    }
    const target = plannedCredits > 0 ? Math.max(plannedCredits, 12) : 15;
    const terms: { label: string; items: string[] }[] = [];
    let termCredits = 0;
    for (const req of pending) {
      const credits = req.credits > 0 ? req.credits : 3;
      if (terms.length === 0 || termCredits + credits > target + 0.5) {
        terms.push({ label: `Term ${terms.length + 1} after this one`, items: [] });
        termCredits = 0;
      }
      terms[terms.length - 1].items.push(req.name);
      termCredits += credits;
    }
    const next = terms.map((term) => ({
      id: uid("tl"),
      label: term.items.join(" + ").slice(0, 160),
      when: `${term.label} · ~${target} credits`,
      done: false,
    }));
    mutate((current) => ({ ...current, timeline: next }));
    setRebuildOpen(false);
    toast(`Timeline rebuilt with ${next.length} term${next.length === 1 ? "" : "s"}. Edit it with your advisor.`, "success");
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        {/* Semester plan */}
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Sketch a semester</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">List the courses you’re considering. Link one to a remaining requirement to see what it might cover. Nothing here registers you for classes.</p>

          <form onSubmit={addCourse} className="mt-4 rounded-2xl border border-line bg-paper/40 p-3.5 sm:p-4" noValidate>
            <div className="grid gap-3 sm:grid-cols-[1fr_100px_1fr_auto] sm:items-end">
              <Field label="Course name" htmlFor="plan-course-name" error={planError || undefined}>
                <Input id="plan-course-name" value={courseName} onChange={(event) => { setCourseName(event.target.value); if (planError) setPlanError(""); }} placeholder="e.g. CS 310" maxLength={80} invalid={Boolean(planError)} />
              </Field>
              <Field label="Credits" htmlFor="plan-course-credits">
                <Input id="plan-course-credits" type="number" inputMode="decimal" step="0.5" min="0.5" max="12" value={courseCredits} onChange={(event) => { setCourseCredits(event.target.value); if (planError) setPlanError(""); }} />
              </Field>
              <Field label="Counts toward" htmlFor="plan-course-req" optional>
                <Select id="plan-course-req" value={courseReq} onChange={(event) => setCourseReq(event.target.value)}>
                  <option value="">Not linked</option>
                  {remainingReqs.map((req) => <option key={req.id} value={req.id}>{req.name}{coveredIds.has(req.id) ? " (covered)" : ""}</option>)}
                </Select>
              </Field>
              <Button type="submit" icon={<Plus className="h-4 w-4" />} className="sm:mb-0">Add course</Button>
            </div>
          </form>

          <div className="mt-4 flex items-end justify-between gap-3">
            <div>
              <p className="section-label">Planned load</p>
              <p className="mt-1 font-display text-5xl leading-none text-ink">{plannedCredits}<span className="ml-1.5 font-sans text-sm font-semibold text-muted">credit{plannedCredits === 1 ? "" : "s"}</span></p>
            </div>
            <span className="text-xs font-medium text-muted">{adv.plannedCourses.length} course{adv.plannedCourses.length === 1 ? "" : "s"}</span>
          </div>

          <div className="mt-3">
            {plannedCredits === 0 ? (
              <InlineNotice tone="info">Add the courses you’re considering to check your credit load. Typical full-time is 12–18 credits, but your school’s rules are the ones that count.</InlineNotice>
            ) : plannedCredits > 18 ? (
              <InlineNotice tone="danger">
                <strong className="font-semibold">Credit overload: {plannedCredits} credits.</strong> That is above the common 18-credit cap. Most schools need approval to go over, and overload fees or financial-aid rules may apply. Check with your advisor and financial aid before registering.
              </InlineNotice>
            ) : plannedCredits < 12 ? (
              <InlineNotice tone="warning">
                <strong className="font-semibold">Below full-time: {plannedCredits} credits.</strong> Under 12 credits can affect financial aid, housing, health insurance, student visas, and graduation timing. Confirm your school’s full-time rule before dropping lower.
              </InlineNotice>
            ) : (
              <InlineNotice tone="success">
                <strong className="font-semibold">{plannedCredits} credits is in the typical full-time range (12–18).</strong> Confirm your school’s official cap and any course-specific limits with your advisor.
              </InlineNotice>
            )}
          </div>

          {adv.plannedCourses.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="table-base min-w-[460px]">
                <caption className="sr-only">Planned courses</caption>
                <thead>
                  <tr><th scope="col">Course</th><th scope="col">Credits</th><th scope="col">Counts toward</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
                </thead>
                <tbody>
                  {adv.plannedCourses.map((course) => {
                    const linked = adv.audit.requirements.find((req) => req.id === course.requirementId);
                    return (
                      <tr key={course.id}>
                        <td className="font-semibold text-ink">{course.name}</td>
                        <td className="tabular-nums">{course.credits}</td>
                        <td>
                          {linked ? (
                            <span className="inline-flex flex-wrap items-center gap-1.5">
                              <Pill tone={linked.status === "complete" ? "success" : "primary"}>{linked.name}</Pill>
                              {linked.status === "complete" && <span className="text-[11px] text-warning">Already complete</span>}
                            </span>
                          ) : <span className="text-xs text-faint">Not linked</span>}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            className="btn-icon ml-auto h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                            aria-label={`Remove ${course.name} from plan`}
                            onClick={() => mutate((current) => ({ ...current, plannedCourses: current.plannedCourses.filter((item) => item.id !== course.id) }))}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="mt-4 rounded-2xl border border-dashed border-line px-4 py-6 text-center">
              <p className="text-sm font-semibold text-ink">No courses in this plan yet</p>
              <p className="mt-1 text-xs text-muted">Add two or three you’re considering to see the credit-load check.</p>
            </div>
          )}

          {coveredReqs.length > 0 && (
            <div className="mt-4 rounded-2xl bg-success/[0.05] px-4 py-3">
              <p className="text-xs font-bold text-ink">Requirements this plan touches</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {coveredReqs.map((req) => <Pill key={req.id} tone="success">{req.name} · {req.credits} cr</Pill>)}
              </div>
            </div>
          )}

          <div className="mt-5 rounded-2xl border border-line bg-paper/50 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-muted">Rough graduation timeline</p>
            {remainingReqs.length === 0 ? (
              <p className="mt-1.5 text-sm leading-relaxed text-muted">Add your remaining requirements in the Audit tab to estimate how many terms are left. If your audit shows everything complete, confirm your graduation status with your registrar.</p>
            ) : (
              <p className="mt-1.5 text-sm leading-relaxed text-ink">
                With <strong className="font-semibold">{remainingReqs.reduce((sum, req) => sum + req.credits, 0)} requirement credits left</strong> and about <strong className="font-semibold">{loadForEstimate} credits per term</strong> (from your plan{plannedCredits > 0 ? "" : ", or 15 by default"}), you have roughly <strong className="font-semibold">{estimatedTerms} term{estimatedTerms === 1 ? "" : "s"}</strong> left.
              </p>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-muted">This is a credit math estimate from your entries. It does not know course offerings, prerequisite chains, transfer credit rules, or minimum residence requirements. Ask your advisor to map the real sequence.</p>
          </div>
        </Card>
      </div>

      {/* Timeline aside */}
      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="section-label">Timeline</p>
              <h2 className="mt-1 text-[15px] font-bold text-ink">Milestones to graduation</h2>
            </div>
            <span className="rounded-full bg-ink/[0.07] px-2 py-0.5 text-[11px] font-bold text-muted">{adv.timeline.filter((item) => item.done).length}/{adv.timeline.length}</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">A simple checklist of what happens when. Update it with your advisor.</p>

          {adv.timeline.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center">
              <p className="text-sm font-semibold text-ink">No milestones yet</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">Add your own, or build a draft from the requirements you still have left.</p>
            </div>
          ) : (
            <ol className="mt-4 space-y-2">
              {adv.timeline.map((item, index) => (
                <li key={item.id} className={cn("flex items-start gap-2.5 rounded-xl border px-3 py-2.5", item.done ? "border-success/25 bg-success/[0.04]" : "border-line bg-paper/40")}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={item.done}
                    aria-label={`${item.done ? "Mark not done" : "Mark done"}: ${item.label}`}
                    onClick={() => mutate((current) => ({ ...current, timeline: current.timeline.map((entry) => (entry.id === item.id ? { ...entry, done: !entry.done } : entry)) }))}
                    className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition", item.done ? "border-success bg-success text-white" : "border-line bg-surface text-transparent hover:border-primary")}
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-xs font-bold leading-snug", item.done ? "text-ink/60 line-through" : "text-ink")}>{item.label}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{item.when}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-center gap-0.5">
                    <button type="button" className="btn-icon h-6 w-6" aria-label={`Delete milestone ${index + 1}: ${item.label}`} onClick={() => mutate((current) => ({ ...current, timeline: current.timeline.filter((entry) => entry.id !== item.id) }))}><Trash2 className="h-3 w-3" /></button>
                  </div>
                </li>
              ))}
            </ol>
          )}

          <Button variant="secondary" size="sm" className="mt-3 w-full" icon={<Sparkles className="h-3.5 w-3.5 text-primary" />} onClick={() => setRebuildOpen(true)} disabled={remainingReqs.length === 0}>
            {adv.timeline.length > 0 ? "Rebuild timeline from remaining requirements" : "Build timeline from remaining requirements"}
          </Button>

          <form onSubmit={addTimeline} className="mt-4 border-t border-line pt-4" noValidate>
            <p className="mb-2 text-xs font-bold text-ink">Add your own milestone</p>
            <div className="space-y-2">
              <label htmlFor="tl-label" className="sr-only">Milestone</label>
              <Input id="tl-label" value={tlLabel} onChange={(event) => { setTlLabel(event.target.value); if (tlError) setTlError(""); }} placeholder="e.g. Study abroad application" maxLength={100} invalid={Boolean(tlError)} />
              <label htmlFor="tl-when" className="sr-only">When</label>
              <Input id="tl-when" value={tlWhen} onChange={(event) => setTlWhen(event.target.value)} placeholder="When? e.g. Junior fall" maxLength={60} />
              {tlError && <p className="error-text" role="alert">{tlError}</p>}
              <Button type="submit" size="sm" variant="secondary" className="w-full" icon={<Plus className="h-3.5 w-3.5" />} disabled={!tlLabel.trim()}>Add milestone</Button>
            </div>
          </form>
        </Card>

        <Card className="p-5">
          <p className="section-label">Honest estimate</p>
          <p className="mt-2 text-xs leading-relaxed text-muted">A timeline built here is a draft for a conversation. It cannot see when courses are offered, which prerequisites overlap, or whether you need a minimum number of credits at this school. Bring it to your advisor and ask what to change.</p>
        </Card>
      </aside>

      <ConfirmDialog open={rebuildOpen} onClose={() => setRebuildOpen(false)} onConfirm={rebuildTimeline} title="Rebuild the timeline?" confirmLabel="Rebuild timeline" tone="primary">
        <p>This replaces your current {adv.timeline.length} milestone{adv.timeline.length === 1 ? "" : "s"} with a rough term-by-term draft from the {remainingReqs.length} remaining requirement{remainingReqs.length === 1 ? "" : "s"}. You can edit or delete any item afterward.</p>
      </ConfirmDialog>
    </div>
  );
}

/* ------------------------------ Majors tab -------------------------- */

const STOP_WORDS = new Set(["and", "the", "with", "that", "this", "from", "your", "you", "for", "into", "about", "have", "will", "can", "are", "was", "were", "but", "not", "all", "more", "than", "very", "like", "want", "some", "any", "our", "out", "who", "how", "what", "when", "where", "why"]);

function keywordOverlap(text: string, targets: string[]): string[] {
  const words = (text.toLowerCase().match(/[a-z][a-z+#.-]{2,}/g) ?? []).filter((word) => word.length >= 4 && !STOP_WORDS.has(word));
  const targetWords = new Set<string>();
  for (const target of targets) {
    for (const word of target.toLowerCase().match(/[a-z][a-z+#.-]{2,}/g) ?? []) {
      if (word.length >= 4 && !STOP_WORDS.has(word)) targetWords.add(word);
      const stripped = word.replace(/(ing|ed|es|s)$/, "");
      if (stripped.length >= 4) targetWords.add(stripped);
    }
  }
  const seen = new Set<string>();
  const matches: string[] = [];
  for (const word of words) {
    const base = word.replace(/(ing|ed|es|s)$/, "");
    if ((targetWords.has(word) || targetWords.has(base) || [...targetWords].some((target) => target.startsWith(base) || base.startsWith(target))) && !seen.has(base)) {
      seen.add(base);
      matches.push(word);
    }
  }
  return matches.slice(0, 6);
}

function MajorsTab({ adv, mutate }: { adv: AdvisorData; mutate: (updater: (current: AdvisorData) => AdvisorData) => void }) {
  const { profile, provider, toast } = useApp();
  const [optName, setOptName] = useState("");
  const [optKind, setOptKind] = useState<"major" | "minor">("major");
  const [optNotes, setOptNotes] = useState("");
  const [optError, setOptError] = useState("");
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState("");

  const addOption = (event: React.FormEvent) => {
    event.preventDefault();
    const name = optName.trim();
    if (!name) { setOptError("Add the name of a major or minor to compare.", ); return; }
    if (adv.compareOptions.length >= 6) { setOptError("You can compare up to 6 programs at once. Remove one first."); return; }
    setOptError("");
    mutate((current) => ({ ...current, compareOptions: [...current.compareOptions, { id: uid("opt"), name: name.slice(0, 100), kind: optKind, notes: optNotes.trim().slice(0, 400) }] }));
    setOptName("");
    setOptNotes("");
  };

  const addProfileMajor = () => {
    const name = profile.major.trim();
    if (!name) { toast("Add your major in Settings first, or type it above.", "info"); return; }
    if (adv.compareOptions.some((option) => option.name.toLowerCase() === name.toLowerCase())) { toast("That program is already in the comparison.", "info"); return; }
    mutate((current) => ({ ...current, compareOptions: [...current.compareOptions, { id: uid("opt"), name, kind: "major", notes: "From your profile. Add notes about what you like or worry about." }] }));
  };

  const runCompare = async () => {
    if (adv.compareOptions.length === 0) { setCompareError("Add at least one major or minor to compare."); return; }
    if (adv.interests.length === 0 && adv.strengths.length === 0) { setCompareError("Add a few interests or strengths first so there is something to compare against."); return; }
    setCompareError("");
    setComparing(true);
    const optionText = adv.compareOptions.map((option) => `${option.name} (${option.kind}${option.notes ? `: ${option.notes}` : ""})`).join("; ");
    const message = [
      "I'm comparing programs and want a starting point for a conversation with my advisor. Please do not tell me what I should choose.",
      `Interests: ${adv.interests.join(", ") || "not entered"}.`,
      `Strengths: ${adv.strengths.join(", ") || "not entered"}.`,
      `Programs: ${optionText}.`,
      "For each program, list what aligns with my interests and strengths, what I should test or ask about, and what to verify with the department. Be honest when you lack information. Keep it short and use bullet points.",
    ].join(" ");
    try {
      const response = await api<{ reply: string; mock?: boolean }>("/api/ai/chat", {
        method: "POST",
        body: { mode: "advisor", message, saveHistory: false },
        queue: false,
        cache: false,
      });
      mutate((current) => ({ ...current, compareReply: response.reply, compareMock: Boolean(response.mock), compareAt: new Date().toISOString() }));
    } catch (err) {
      const message = errorMessage(err);
      if (message) setCompareError(message);
    } finally {
      setComparing(false);
    }
  };

  const targets = [...adv.interests, ...adv.strengths];
  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-7">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">What you enjoy and what you’re good at</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Add honest words, not what you think a major wants to hear. These stay in your private notebook.</p>
          <div className="mt-4 grid gap-5 sm:grid-cols-2">
            <TagEditor label="Interests" hint="Topics you read about or talk about for fun." items={adv.interests} onChange={(next) => mutate((current) => ({ ...current, interests: next }))} placeholder="e.g. public health, AI, film" />
            <TagEditor label="Strengths" hint="Things that come easier to you than to most people." items={adv.strengths} onChange={(next) => mutate((current) => ({ ...current, strengths: next }))} placeholder="e.g. explaining ideas, design, organizing" accent="coral" />
          </div>
          {(profile.interests?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => {
                const merged = [...adv.interests];
                for (const item of profile.interests ?? []) if (!merged.some((entry) => entry.toLowerCase() === item.toLowerCase())) merged.push(item);
                mutate((current) => ({ ...current, interests: merged.slice(0, 20) }));
                toast("Interests from your profile added.", "success");
              }}
              className="link mt-3 inline-flex items-center gap-1 text-xs"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Import interests from my profile
            </button>
          )}
        </Card>

        <Card className="p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Programs to compare</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Add majors or minors you’re weighing. Notes can describe what the program involves, classes you liked, or what you’re unsure about.</p>
            </div>
            <span className="shrink-0 rounded-full bg-ink/[0.07] px-2.5 py-1 text-xs font-bold text-muted">{adv.compareOptions.length}/6</span>
          </div>

          {adv.compareOptions.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-5 py-7 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-primary"><Compass className="h-6 w-6" aria-hidden="true" /></span>
              <p className="mt-3 font-display text-2xl leading-tight text-ink">What are you choosing between?</p>
              <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">Add two programs to compare, or start with your current major and one alternative.</p>
              {profile.major && <Button variant="secondary" size="sm" className="mt-3" onClick={addProfileMajor} icon={<Plus className="h-3.5 w-3.5" />}>Add my current major ({profile.major})</Button>}
            </div>
          ) : (
            <ul className="mt-4 space-y-2.5">
              {adv.compareOptions.map((option) => {
                const matches = keywordOverlap(`${option.name} ${option.notes}`, targets);
                return (
                  <li key={option.id} className="rounded-2xl border border-line bg-paper/40 px-4 py-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-ink">{option.name}</p>
                          <Pill tone={option.kind === "major" ? "primary" : "lemon"} className="capitalize">{option.kind}</Pill>
                        </div>
                        {option.notes && <p className="mt-1 text-xs leading-relaxed text-muted">{option.notes}</p>}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {matches.length > 0 ? (
                            <>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-faint">Word matches</span>
                              {matches.map((match) => <span key={match} className="rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">{match}</span>)}
                            </>
                          ) : (
                            <span className="text-[11px] text-muted">No obvious word overlap with your interests and strengths yet — use the notes to explain the connection.</span>
                          )}
                        </div>
                      </div>
                      <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${option.name}`} onClick={() => mutate((current) => ({ ...current, compareOptions: current.compareOptions.filter((item) => item.id !== option.id) }))}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <form onSubmit={addOption} className="mt-4 rounded-2xl border border-line bg-paper/40 p-3.5 sm:p-4" noValidate>
            <p className="mb-2.5 text-xs font-bold text-ink">Add a program</p>
            <div className="grid gap-3 sm:grid-cols-[1fr_130px]">
              <Field label="Program name" htmlFor="opt-name" error={optError || undefined}>
                <Input id="opt-name" value={optName} onChange={(event) => { setOptName(event.target.value); if (optError) setOptError(""); }} placeholder="e.g. Public Health B.S." maxLength={100} invalid={Boolean(optError)} />
              </Field>
              <Field label="Type" htmlFor="opt-kind">
                <Select id="opt-kind" value={optKind} onChange={(event) => setOptKind(event.target.value as "major" | "minor")}>
                  <option value="major">Major</option>
                  <option value="minor">Minor</option>
                </Select>
              </Field>
            </div>
            <div className="mt-3">
              <Field label="Notes about this program" htmlFor="opt-notes" hint="What do you know about it? What draws you in or worries you?" optional>
                <Textarea id="opt-notes" value={optNotes} onChange={(event) => setOptNotes(event.target.value)} placeholder="e.g. Includes statistics, community health, and an internship. I liked the health disparities elective." className="min-h-[70px] text-sm" maxLength={400} />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" icon={<Plus className="h-3.5 w-3.5" />} disabled={!optName.trim()}>Add program</Button>
              {profile.major && adv.compareOptions.length > 0 && !adv.compareOptions.some((option) => option.name.toLowerCase() === profile.major.trim().toLowerCase()) && (
                <Button type="button" size="sm" variant="ghost" onClick={addProfileMajor}>Add my current major</Button>
              )}
            </div>
          </form>

          <div className="mt-5 border-t border-line pt-4">
            {compareError && <InlineNotice tone="danger" className="mb-3">{compareError}</InlineNotice>}
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => void runCompare()} loading={comparing} icon={!comparing ? <Sparkles className="h-4 w-4" /> : undefined} disabled={adv.compareOptions.length === 0}>
                {comparing ? "Thinking it through…" : "Compare with my interests & strengths"}
              </Button>
              <span className="text-[11px] text-muted">Uses the AI buddy in advisor mode.</span>
            </div>
          </div>
        </Card>
      </div>

      <aside className="space-y-4 lg:col-span-5">
        {adv.compareReply ? (
          <Card className="p-5 sm:p-6">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">Comparison notes</p>
                <h2 className="mt-1 text-[15px] font-bold text-ink">Ideas to explore and test</h2>
              </div>
              <Pill tone={adv.compareMock ? "lemon" : "success"}>{adv.compareMock ? "Mock AI" : providerDisplayName(provider.name)}</Pill>
            </div>
            {adv.compareAt && <p className="mt-1 text-[11px] text-muted">Generated {timeAgo(adv.compareAt)} · from the programs and traits above</p>}
            <div className="mt-3 rounded-2xl border border-line bg-paper/50 p-4">
              <Markdown className="text-sm">{adv.compareReply}</Markdown>
            </div>
            {adv.compareMock && (
              <InlineNotice tone="mock" className="mt-3">Mock AI gives general advising prompts, not a detailed program comparison. Add a real AI key on the server for a more specific answer, and always confirm with the department.</InlineNotice>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => void runCompare()} loading={comparing}>Regenerate</Button>
              <Button variant="ghost" size="sm" onClick={() => { mutate((current) => ({ ...current, compareReply: "", compareMock: false, compareAt: null })); setCompareError(""); }}>Clear result</Button>
            </div>
            <Link to="/ai" className="link mt-3 inline-block text-xs">Continue this conversation in AI buddy</Link>
          </Card>
        ) : (
          <Card className="card-lemon p-5 sm:p-6">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#12151f]/60">How it works</p>
            <h2 className="mt-1 font-display text-[2rem] leading-[1.03] text-[#12151f]">A mirror for your thinking, not an answer key.</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#12151f]/75">
              Add your interests, strengths, and a couple of programs. Word matches show which of your words also appear in your notes about a program. Then the AI buddy suggests what to test and ask — it will not tell you what to choose.
            </p>
            <ul className="mt-3 space-y-1.5 text-xs leading-relaxed text-[#12151f]/75">
              <li>• Talk to people in each program and ask what the day-to-day work is like.</li>
              <li>• Check official program requirements and credit totals in the catalog.</li>
              <li>• Bring your top two questions to your academic advisor.</li>
            </ul>
          </Card>
        )}
        <Card className="p-5">
          <p className="section-label">Honest limits</p>
          <p className="mt-2 text-xs leading-relaxed text-muted">Word matching is a simple keyword check, not an assessment. AI suggestions use only what you typed and may miss things a person would notice. They cannot tell you whether a program is right for you, what admissions or graduation rules apply, or what careers pay. Use this page to prepare better questions for real people.</p>
        </Card>
      </aside>
    </div>
  );
}

/* ---------------------------- Questions tab ------------------------- */

function QuestionsTab({
  adv, mutate, onGenerate, generating, genError, onDismissError,
}: {
  adv: AdvisorData;
  mutate: (updater: (current: AdvisorData) => AdvisorData) => void;
  onGenerate: () => void;
  generating: boolean;
  genError: string;
  onDismissError: () => void;
}) {
  const { profile, toast } = useApp();
  const [newQuestion, setNewQuestion] = useState("");
  const [addError, setAddError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState("");
  const [clearOpen, setClearOpen] = useState(false);

  const questions = adv.advisorQuestions;
  const askedCount = questions.filter((item) => item.asked).length;

  const addQuestion = (event: React.FormEvent) => {
    event.preventDefault();
    const text = newQuestion.trim();
    if (text.length < 5) { setAddError("Write a full question first."); return; }
    if (questions.some((item) => item.text.toLowerCase() === text.toLowerCase())) { setAddError("That question is already in your list."); return; }
    setAddError("");
    mutate((current) => ({ ...current, advisorQuestions: [...current.advisorQuestions, { id: uid("q"), text: text.slice(0, 400), asked: false }] }));
    setNewQuestion("");
  };

  const startEdit = (id: string, text: string) => { setEditingId(id); setEditText(text); setEditError(""); };
  const saveEdit = (id: string) => {
    const text = editText.trim();
    if (text.length < 5) { setEditError("A question needs at least a few words."); return; }
    mutate((current) => ({ ...current, advisorQuestions: current.advisorQuestions.map((item) => (item.id === id ? { ...item, text } : item)) }));
    setEditingId(null);
    setEditError("");
  };

  const copyList = async () => {
    if (questions.length === 0) { toast("Add or generate a question first.", "info"); return; }
    const text = [
      "Questions for my academic advisor",
      "",
      ...questions.map((item) => `${item.asked ? "[x]" : "[ ]"} ${item.text}`),
      "",
      "Remember: confirm requirements and deadlines with the official degree audit and my advisor.",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast("Question list copied.", "success");
    } catch {
      toast("Could not copy automatically. Use Download instead.", "info");
    }
  };

  const downloadList = () => {
    if (questions.length === 0) { toast("Add or generate a question first.", "info"); return; }
    const text = [
      "Questions for my academic advisor",
      `Prepared with Blue Book · ${new Date().toLocaleDateString()}`,
      "",
      ...questions.map((item, index) => `${index + 1}. ${item.asked ? "[asked] " : ""}${item.text}`),
      "",
      "Note: confirm all requirements, deadlines, and graduation rules with the official degree audit and your advisor.",
    ].join("\n");
    downloadBlob("advisor-questions.txt", text, "text/plain;charset=utf-8");
    toast("Question list downloaded.", "success");
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        <Card className="p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Questions for your advisor</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Tick a question once you’ve asked it. Edit anything that doesn’t fit your situation, or add your own. Bring this list to your meeting.</p>
            </div>
            {questions.length > 0 && <span className="shrink-0 rounded-full bg-ink/[0.07] px-2.5 py-1 text-xs font-bold text-muted">{askedCount} of {questions.length} asked</span>}
          </div>

          {genError && (
            <InlineNotice tone="danger" className="mt-4" action={<button type="button" className="link text-xs" onClick={onDismissError}>Dismiss</button>}>{genError}</InlineNotice>
          )}

          {questions.length === 0 ? (
            <div className="mt-5 rounded-2xl border border-dashed border-line bg-paper/40 px-5 py-8 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-lemon text-[#12151f]"><Lightbulb className="h-6 w-6" aria-hidden="true" /></span>
              <h3 className="mt-3 font-display text-2xl leading-tight text-ink">Walk in with the right questions</h3>
              <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">Generate a list from your major, interests, and concerns. It always includes checking your official degree audit. You can also type your own below.</p>
              <Button className="mt-4" onClick={onGenerate} loading={generating} icon={!generating ? <Sparkles className="h-4 w-4" /> : undefined}>
                {generating ? "Writing questions…" : "Generate questions for me"}
              </Button>
            </div>
          ) : (
            <ul className="mt-5 space-y-2.5">
              {questions.map((question, index) => (
                <li key={question.id} className={cn("rounded-2xl border px-3.5 py-3", question.asked ? "border-success/25 bg-success/[0.04]" : "border-line bg-paper/35")}>
                  {editingId === question.id ? (
                    <div>
                      <label htmlFor={`edit-question-${question.id}`} className="sr-only">Edit question {index + 1}</label>
                      <Textarea id={`edit-question-${question.id}`} value={editText} onChange={(event) => { setEditText(event.target.value); if (editError) setEditError(""); }} className="min-h-[74px] text-sm" maxLength={400} invalid={Boolean(editError)} />
                      {editError && <p className="error-text" role="alert">{editError}</p>}
                      <div className="mt-2 flex justify-end gap-2">
                        <Button variant="secondary" size="sm" onClick={() => { setEditingId(null); setEditError(""); }}>Cancel</Button>
                        <Button size="sm" onClick={() => saveEdit(question.id)}>Save question</Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={question.asked}
                        aria-label={`${question.asked ? "Mark as not asked" : "Mark as asked"}: ${question.text}`}
                        onClick={() => mutate((current) => ({ ...current, advisorQuestions: current.advisorQuestions.map((item) => (item.id === question.id ? { ...item, asked: !item.asked } : item)) }))}
                        className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 transition", question.asked ? "border-success bg-success text-white" : "border-line bg-surface text-transparent hover:border-primary")}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className={cn("text-sm font-semibold leading-relaxed", question.asked ? "text-ink/55 line-through" : "text-ink")}>
                          <span className="mr-1.5 text-xs font-bold text-faint">{index + 1}.</span>{question.text}
                        </p>
                        {question.asked && <span className="mt-1 inline-block text-[10px] font-bold uppercase tracking-wider text-success">Asked</span>}
                      </div>
                      <div className="flex shrink-0 gap-0.5">
                        <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit question ${index + 1}`} onClick={() => startEdit(question.id, question.text)}><Pencil className="h-3.5 w-3.5" /></button>
                        <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete question ${index + 1}`} onClick={() => mutate((current) => ({ ...current, advisorQuestions: current.advisorQuestions.filter((item) => item.id !== question.id) }))}><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={addQuestion} className="mt-4 flex flex-col gap-2 sm:flex-row" noValidate>
            <div className="flex-1">
              <label htmlFor="new-advisor-question" className="sr-only">Add your own question</label>
              <Input id="new-advisor-question" value={newQuestion} onChange={(event) => { setNewQuestion(event.target.value); if (addError) setAddError(""); }} placeholder="Add your own question…" maxLength={400} invalid={Boolean(addError)} />
            </div>
            <Button type="submit" variant="secondary" icon={<Plus className="h-4 w-4" />} disabled={!newQuestion.trim()}>Add question</Button>
          </form>
          {addError && <p className="error-text" role="alert">{addError}</p>}

          {questions.length > 0 && (
            <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
              <Button onClick={onGenerate} loading={generating} icon={!generating ? <Sparkles className="h-4 w-4" /> : undefined}>{generating ? "Writing questions…" : "Generate more"}</Button>
              <Button variant="secondary" icon={<Copy className="h-4 w-4" />} onClick={() => void copyList()}>Copy list</Button>
              <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={downloadList}>.txt</Button>
              <Button variant="ghost" className="text-muted" icon={<Trash2 className="h-4 w-4" />} onClick={() => setClearOpen(true)}>Clear all</Button>
            </div>
          )}
        </Card>
      </div>

      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">Context for the questions</p>
          <p className="mt-2 text-xs leading-relaxed text-muted">The generator uses your major, interests, and the concern below. It does not read your audit unless you paste details in the concern.</p>
          <div className="mt-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2 rounded-xl bg-paper/70 px-3 py-2"><span className="text-muted">Major</span><span className="truncate font-semibold text-ink">{profile.major || "Not set"}</span></div>
            <div className="flex items-start justify-between gap-2 rounded-xl bg-paper/70 px-3 py-2"><span className="shrink-0 text-muted">Interests</span><span className="text-right font-semibold leading-relaxed text-ink">{adv.interests.length > 0 ? adv.interests.join(", ") : "None added yet"}</span></div>
          </div>
          <Field label="Your main concern" htmlFor="advisor-concerns" hint="For example: graduating in four years, a difficult required class, or adding a minor." className="mt-4">
            <Textarea id="advisor-concerns" value={adv.concerns} onChange={(event) => mutate((current) => ({ ...current, concerns: event.target.value.slice(0, 600) }))} placeholder="What are you most worried about or trying to figure out?" className="min-h-[96px] text-sm" maxLength={600} />
          </Field>
          <Link to="/ai" className="link mt-3 inline-block text-xs">Talk it through with the AI buddy instead</Link>
        </Card>
        <Card className="p-5">
          <p className="section-label">Use your meeting well</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Ask which official page or audit to check after the meeting.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Confirm drop and add deadlines before changing your schedule.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Ask about financial aid and credit-load rules before dropping below full-time.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Write down the advisor’s answers while you meet.</li>
          </ul>
        </Card>
      </aside>

      <ConfirmDialog open={clearOpen} onClose={() => setClearOpen(false)} onConfirm={() => { mutate((current) => ({ ...current, advisorQuestions: [] })); setClearOpen(false); toast("Question list cleared.", "success"); }} title="Clear all questions?" confirmLabel="Clear questions">
        <p>This removes all {questions.length} question{questions.length === 1 ? "" : "s"} from your list. You can generate or add new ones afterward.</p>
      </ConfirmDialog>
    </div>
  );
}
