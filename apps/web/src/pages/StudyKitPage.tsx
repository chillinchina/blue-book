import React, { useMemo, useState } from "react";
import {
  AlertTriangle, BookOpen, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronUp, Copy, FileText,
  Pencil, Plus, Printer, Quote, RotateCcw, ScanLine, Search, Shuffle, Sparkles, Trash2, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { useModuleState } from "../lib/useModuleState";
import { PhotoTextUpload } from "../components/PhotoTextUpload";
import { appendPhotoText } from "../lib/photoText";
import {
  Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, PageHeader,
  Pill, ProgressBar, SectionTitle, Select, Tabs, Textarea,
} from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { dateKeyLocal, dateKeyToDay } from "../lib/collegeTools";
import { cn, formatDate, uid } from "../lib/utils";
import {
  analyzeParaphrase, buildCatchUpSchedule, correctAnswerLabel, filterGlossary, filterQuotes, formatCitation,
  formatQuoteWithCitation, glossaryToText, gradeMixedQuiz, outlineToText, paraphraseLevelLabel, parseOutlinePoints,
  pickMixedQuestions, splitTopics, type BankQuestion, type BankQuestionType, type CitationStyle, type EssayOutline,
  type GlossaryTerm, type OutlineSection, type ParaphraseAnalysis, type ParaphraseLevel, type QuoteItem,
} from "../lib/studyKit";

/* ================================ TYPES =============================== */

type TabId = "catchup" | "writing" | "quotes" | "scans" | "quiz";
type DeleteKind = "plan" | "outline" | "paraphrase" | "quote" | "term" | "scan" | "question";
type ToastFn = (message: string, tone?: "default" | "success" | "danger" | "info") => void;

interface CatchUpPlan {
  id: string;
  course: string;
  missedDate: string;
  dueSoon: string;
  createdAt: string;
  steps: { id: string; date: string; label: string; done: boolean }[];
}
interface ScanNote {
  id: string;
  title: string;
  course: string;
  text: string;
  createdAt: string;
}
interface SavedParaphraseCheck {
  id: string;
  source: string;
  paraphrase: string;
  hasCitation: boolean;
  similarity: number;
  level: ParaphraseLevel;
  sharedPhrases: string[];
  advice: string[];
  aiVerdict: string;
  createdAt: string;
}
interface MixedAttempt {
  id: string;
  takenAt: string;
  courses: number;
  correct: number;
  total: number;
}
interface StudyKitState {
  catchUps: CatchUpPlan[];
  outlines: EssayOutline[];
  quotes: QuoteItem[];
  paraphraseChecks: SavedParaphraseCheck[];
  scans: ScanNote[];
  glossary: GlossaryTerm[];
  bank: BankQuestion[];
  attempts: MixedAttempt[];
}

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: "catchup", label: "Catch-up", icon: <CalendarDays className="h-3.5 w-3.5" /> },
  { id: "writing", label: "Writing", icon: <FileText className="h-3.5 w-3.5" /> },
  { id: "quotes", label: "Quotes & terms", icon: <Quote className="h-3.5 w-3.5" /> },
  { id: "scans", label: "Scans", icon: <ScanLine className="h-3.5 w-3.5" /> },
  { id: "quiz", label: "Mixed quiz", icon: <Shuffle className="h-3.5 w-3.5" /> },
];

const MAX_CATCH_UPS = 30;
const MAX_OUTLINES = 60;
const MAX_QUOTES = 250;
const MAX_CHECKS = 30;
const MAX_SCANS = 40;
const MAX_SCAN_TEXT = 5000;
const MAX_TERMS = 400;
const MAX_BANK = 200;
const MAX_ATTEMPTS = 50;

/* ============================ NORMALIZING ============================= */

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function txt(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function line(value: unknown, max: number): string {
  return txt(value, max).replace(/\s+/g, " ").trim();
}
function bool(value: unknown): boolean {
  return value === true;
}
function whole(value: unknown, min: number, max: number, fallback = min): number {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
function dayKey(value: unknown): string {
  const key = typeof value === "string" ? value.trim() : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(key) && dateKeyToDay(key) !== null ? key : "";
}
function stamp(value: unknown): string {
  return typeof value === "string" && value.length >= 10 && value.length <= 40 ? value : new Date().toISOString();
}
function tagList(value: unknown, maxItems: number, maxLen: number): string[] {
  const source = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,\n]+/) : [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of source) {
    const tag = line(raw, maxLen);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= maxItems) break;
  }
  return tags;
}

function normalizeCatchUps(raw: unknown): CatchUpPlan[] {
  const plans: CatchUpPlan[] = [];
  for (const entry of arr(raw)) {
    const item = obj(entry);
    const steps = arr(item.steps)
      .map((entryStep) => {
        const step = obj(entryStep);
        return { id: txt(step.id, 60) || uid("cs"), date: dayKey(step.date), label: line(step.label, 200), done: bool(step.done) };
      })
      .filter((step) => step.label)
      .slice(0, 60);
    if (steps.length === 0) continue;
    plans.push({
      id: txt(item.id, 60) || uid("cu"),
      course: line(item.course, 80),
      missedDate: dayKey(item.missedDate),
      dueSoon: dayKey(item.dueSoon),
      createdAt: stamp(item.createdAt),
      steps,
    });
    if (plans.length >= MAX_CATCH_UPS) break;
  }
  return plans;
}

function normalizeOutlines(raw: unknown): EssayOutline[] {
  const outlines: EssayOutline[] = [];
  for (const entry of arr(raw)) {
    const item = obj(entry);
    const title = line(item.title, 160);
    if (!title) continue;
    const sections = arr(item.sections)
      .map((entrySection) => {
        const section = obj(entrySection);
        return {
          id: txt(section.id, 60) || uid("sec"),
          heading: line(section.heading, 120),
          points: arr(section.points).map((point) => line(point, 220)).filter(Boolean).slice(0, 12),
        };
      })
      .filter((section) => section.heading || section.points.length > 0)
      .slice(0, 12);
    outlines.push({
      id: txt(item.id, 60) || uid("out"),
      title,
      thesis: txt(item.thesis, 600),
      sections,
      tags: tagList(item.tags, 8, 40),
      updatedAt: stamp(item.updatedAt),
    });
    if (outlines.length >= MAX_OUTLINES) break;
  }
  return outlines;
}

function normalizeQuotes(raw: unknown): QuoteItem[] {
  const quotes: QuoteItem[] = [];
  for (const entry of arr(raw)) {
    const item = obj(entry);
    const text = txt(item.text, 2000);
    if (!text) continue;
    quotes.push({
      id: txt(item.id, 60) || uid("q"),
      text,
      author: line(item.author, 120),
      source: line(item.source, 200),
      year: line(item.year, 20),
      page: line(item.page, 24),
      url: line(item.url, 500),
      project: line(item.project, 60),
      createdAt: stamp(item.createdAt),
    });
    if (quotes.length >= MAX_QUOTES) break;
  }
  return quotes;
}

function normalizeParaphraseChecks(raw: unknown): SavedParaphraseCheck[] {
  const checks: SavedParaphraseCheck[] = [];
  for (const entry of arr(raw)) {
    const item = obj(entry);
    const paraphrase = txt(item.paraphrase, 2000);
    if (!paraphrase) continue;
    const level: ParaphraseLevel = item.level === "high" || item.level === "medium" || item.level === "low" ? item.level : "low";
    checks.push({
      id: txt(item.id, 60) || uid("pc"),
      source: txt(item.source, 2000),
      paraphrase,
      hasCitation: bool(item.hasCitation),
      similarity: whole(item.similarity, 0, 100, 0),
      level,
      sharedPhrases: arr(item.sharedPhrases).map((phrase) => line(phrase, 160)).filter(Boolean).slice(0, 6),
      advice: arr(item.advice).map((advice) => txt(advice, 400)).filter(Boolean).slice(0, 8),
      aiVerdict: line(item.aiVerdict, 500),
      createdAt: stamp(item.createdAt),
    });
    if (checks.length >= MAX_CHECKS) break;
  }
  return checks;
}

function normalizeScans(raw: unknown): ScanNote[] {
  const scans: ScanNote[] = [];
  for (const entry of arr(raw)) {
    const item = obj(entry);
    const text = txt(item.text, MAX_SCAN_TEXT);
    if (!text) continue;
    scans.push({
      id: txt(item.id, 60) || uid("sc"),
      title: line(item.title, 120) || "Scanned notes",
      course: line(item.course, 80),
      text,
      createdAt: stamp(item.createdAt),
    });
    if (scans.length >= MAX_SCANS) break;
  }
  return scans;
}

function normalizeGlossary(raw: unknown): GlossaryTerm[] {
  const terms: GlossaryTerm[] = [];
  for (const entry of arr(raw)) {
    const item = obj(entry);
    const term = line(item.term, 80);
    const definition = txt(item.definition, 500);
    if (!term || !definition) continue;
    terms.push({
      id: txt(item.id, 60) || uid("g"),
      term,
      course: line(item.course, 80) || "General",
      definition,
      example: txt(item.example, 300),
      createdAt: stamp(item.createdAt),
    });
    if (terms.length >= MAX_TERMS) break;
  }
  return terms;
}

function normalizeBank(raw: unknown): BankQuestion[] {
  const bank: BankQuestion[] = [];
  for (const entry of arr(raw)) {
    const item = obj(entry);
    const course = line(item.course, 80) || "General";
    const question = txt(item.question, 600);
    if (!question) continue;
    const explanation = txt(item.explanation, 500);
    let options = arr(item.options).map((option) => line(option, 200)).filter(Boolean).slice(0, 6);
    let type: BankQuestionType = item.type === "short" ? "short" : "multiple-choice";
    let correctIndex = whole(item.correctIndex, 0, Math.max(0, options.length - 1), 0);
    let answer = txt(item.answer, 300);
    if (type === "multiple-choice" && options.length < 2) {
      type = "short";
      options = [];
      correctIndex = 0;
    }
    if (type === "multiple-choice") answer = options[correctIndex] ?? "";
    else {
      options = [];
      correctIndex = 0;
    }
    if (!answer) continue;
    bank.push({ id: txt(item.id, 60) || uid("bq"), course, topic: line(item.topic, 80), type, question, options, correctIndex, answer, explanation });
    if (bank.length >= MAX_BANK) break;
  }
  return bank;
}

function normalizeAttempts(raw: unknown): MixedAttempt[] {
  const attempts: MixedAttempt[] = [];
  for (const entry of arr(raw)) {
    const item = obj(entry);
    const total = whole(item.total, 1, 500, 1);
    attempts.push({
      id: txt(item.id, 60) || uid("att"),
      takenAt: stamp(item.takenAt),
      courses: whole(item.courses, 1, 100, 1),
      correct: Math.min(total, whole(item.correct, 0, 500, 0)),
      total,
    });
    if (attempts.length >= MAX_ATTEMPTS) break;
  }
  return attempts;
}

function initialState(): StudyKitState {
  return { catchUps: [], outlines: [], quotes: [], paraphraseChecks: [], scans: [], glossary: [], bank: [], attempts: [] };
}

function normalizeStudyKitState(raw: unknown): StudyKitState {
  const value = obj(raw);
  return {
    catchUps: normalizeCatchUps(value.catchUps),
    outlines: normalizeOutlines(value.outlines),
    quotes: normalizeQuotes(value.quotes),
    paraphraseChecks: normalizeParaphraseChecks(value.paraphraseChecks),
    scans: normalizeScans(value.scans),
    glossary: normalizeGlossary(value.glossary),
    bank: normalizeBank(value.bank),
    attempts: normalizeAttempts(value.attempts),
  };
}

/* ================================ HELPERS ============================= */

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the selection copy below
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function dayLabel(key: string): string {
  return key ? formatDate(`${key}T12:00:00`, { weekday: "short", month: "short", day: "numeric" }) : "Next";
}

interface SectionProps {
  state: StudyKitState;
  update: (updater: (current: StudyKitState) => StudyKitState) => void;
  toast: ToastFn;
  requestDelete: (kind: DeleteKind, id: string, label: string) => void;
}

/* ============================== CATCH-UP (#27) ======================== */

function CatchUpSection({ state, update, requestDelete }: SectionProps) {
  const { toast } = useApp();
  const [course, setCourse] = useState("");
  const [missedDate, setMissedDate] = useState(dateKeyLocal());
  const [dueSoon, setDueSoon] = useState("");
  const [topicsText, setTopicsText] = useState("");
  const [days, setDays] = useState("3");
  const [error, setError] = useState("");

  const buildPlan = () => {
    const topics = splitTopics(topicsText);
    if (topics.length === 0) {
      setError("Add at least one topic or page you missed.");
      return;
    }
    const dayCount = Number(days);
    if (!Number.isFinite(dayCount) || dayCount < 1 || dayCount > 14) {
      setError("Choose 1 to 14 days for the plan.");
      return;
    }
    const start = dateKeyLocal();
    const safeMissed = dayKey(missedDate) || start;
    const safeDue = dayKey(dueSoon);
    const schedule = buildCatchUpSchedule({ topics, startDate: start, days: Math.floor(dayCount), dueSoon: safeDue || undefined });
    if (schedule.length === 0) {
      setError("Could not build a plan. Check the date and try again.");
      return;
    }
    if (state.catchUps.length >= MAX_CATCH_UPS) {
      setError(`You have ${MAX_CATCH_UPS} plans saved. Remove one before adding another.`);
      return;
    }
    const plan: CatchUpPlan = {
      id: uid("cu"),
      course: course.trim().slice(0, 80),
      missedDate: safeMissed,
      dueSoon: safeDue,
      createdAt: new Date().toISOString(),
      steps: schedule.map((step) => ({ id: uid("cs"), date: step.date, label: step.label, done: false })),
    };
    update((current) => ({ ...current, catchUps: [plan, ...current.catchUps].slice(0, MAX_CATCH_UPS) }));
    setTopicsText("");
    setError("");
    toast("Catch-up plan saved.", "success");
  };

  const toggleStep = (planId: string, stepId: string) => {
    update((current) => ({
      ...current,
      catchUps: current.catchUps.map((plan) =>
        plan.id !== planId ? plan : { ...plan, steps: plan.steps.map((step) => (step.id === stepId ? { ...step, done: !step.done } : step)) },
      ),
    }));
  };

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <SectionTitle
          title="Catch up after a missed class"
          description="List what you missed. Blue Book splits the work into a few small steps across the days you pick."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Course" htmlFor="cu-course" optional>
            <Input id="cu-course" value={course} onChange={(event) => setCourse(event.target.value)} placeholder="e.g. Biology 101" maxLength={80} />
          </Field>
          <Field label="Class you missed" htmlFor="cu-missed">
            <Input id="cu-missed" type="date" value={missedDate} onChange={(event) => setMissedDate(event.target.value)} />
          </Field>
          <Field label="What you missed" htmlFor="cu-topics" hint="One topic, chapter, or page per line. Commas work too." className="sm:col-span-2">
            <Textarea
              id="cu-topics"
              value={topicsText}
              onChange={(event) => { setTopicsText(event.target.value); setError(""); }}
              placeholder={"e.g. Mitosis\nCell cycle checkpoints\nPages 120–134"}
              maxLength={2000}
            />
          </Field>
          <Field label="Days you can work on it" htmlFor="cu-days" hint="1 to 14 days, starting today.">
            <Input id="cu-days" type="number" min={1} max={14} inputMode="numeric" value={days} onChange={(event) => { setDays(event.target.value); setError(""); }} />
          </Field>
          <Field label="Catch up before" htmlFor="cu-due" optional hint="The plan fits into the days before this date.">
            <Input id="cu-due" type="date" value={dueSoon} onChange={(event) => { setDueSoon(event.target.value); setError(""); }} />
          </Field>
        </div>
        {error && <InlineNotice tone="danger" className="mt-3">{error}</InlineNotice>}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button icon={<Plus className="h-4 w-4" />} onClick={buildPlan}>Build plan</Button>
          <span className="text-[11px] text-muted">The plan starts today and repeats no topic.</span>
        </div>
      </Card>

      {state.catchUps.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-6 w-6" />}
          title="No catch-up plans yet"
          description="Missed a lecture or a week of reading? Add the topics above and get a small plan you can check off."
        />
      ) : (
        <div className="space-y-4">
          {state.catchUps.map((plan) => {
            const done = plan.steps.filter((step) => step.done).length;
            const percent = plan.steps.length > 0 ? Math.round((done / plan.steps.length) * 100) : 0;
            const groups: { date: string; steps: CatchUpPlan["steps"] }[] = [];
            for (const step of plan.steps) {
              const last = groups[groups.length - 1];
              if (last && last.date === step.date) last.steps.push(step);
              else groups.push({ date: step.date, steps: [step] });
            }
            return (
              <Card key={plan.id} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-ink">{plan.course || "Missed class"}</h3>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">
                      {plan.missedDate ? `Missed ${formatDate(`${plan.missedDate}T12:00:00`)}` : "Missed class"}
                      {plan.dueSoon ? ` · catch up by ${formatDate(`${plan.dueSoon}T12:00:00`)}` : ""}
                      {` · ${done} of ${plan.steps.length} steps done`}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                    aria-label={`Delete catch-up plan${plan.course ? ` for ${plan.course}` : ""}`}
                    title="Delete plan"
                    onClick={() => requestDelete("plan", plan.id, plan.course ? `Catch-up plan for ${plan.course}` : "this catch-up plan")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <ProgressBar className="mt-3" value={percent} tone={percent === 100 ? "success" : "primary"} label={`Catch-up plan progress: ${percent}%`} />
                <div className="mt-3 space-y-3">
                  {groups.map((group) => (
                    <div key={group.date || "next"}>
                      <p className="section-label mb-1.5">{dayLabel(group.date)}</p>
                      <div className="space-y-2">
                        {group.steps.map((step) => (
                          <Checkbox
                            key={step.id}
                            checked={step.done}
                            onChange={() => toggleStep(plan.id, step.id)}
                            label={<span className={cn(step.done && "text-muted line-through")}>{step.label}</span>}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ========================= ESSAY OUTLINES (#28) ======================= */

interface DraftSection {
  key: string;
  heading: string;
  pointsText: string;
}

function OutlineLibrary({ state, update, toast, requestDelete }: SectionProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [thesis, setThesis] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [sections, setSections] = useState<DraftSection[]>([{ key: "sec-start", heading: "", pointsText: "" }]);
  const [error, setError] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const startNew = () => {
    setEditingId(null);
    setTitle("");
    setThesis("");
    setTagsText("");
    setSections([{ key: "sec-start", heading: "", pointsText: "" }]);
    setError("");
  };

  const startEdit = (outline: EssayOutline) => {
    setEditingId(outline.id);
    setTitle(outline.title);
    setThesis(outline.thesis);
    setTagsText(outline.tags.join(", "));
    setSections(
      outline.sections.length > 0
        ? outline.sections.map((section) => ({ key: section.id, heading: section.heading, pointsText: section.points.join("\n") }))
        : [{ key: uid("draft"), heading: "", pointsText: "" }],
    );
    setError("");
  };

  const addSection = () => {
    if (sections.length >= 12) return;
    setSections((current) => [...current, { key: uid("draft"), heading: "", pointsText: "" }]);
  };

  const saveOutline = () => {
    const cleanTitle = title.trim().slice(0, 160);
    if (!cleanTitle) {
      setError("Add a title for the outline.");
      return;
    }
    const parsedSections: OutlineSection[] = sections
      .map((section) => ({ id: section.key, heading: section.heading.trim().slice(0, 120), points: parseOutlinePoints(section.pointsText) }))
      .filter((section) => section.heading || section.points.length > 0)
      .slice(0, 12);
    const tags = tagsText.split(/[,\n]+/).map((tag) => tag.trim().slice(0, 40)).filter(Boolean).slice(0, 8);
    const now = new Date().toISOString();
    const cleanThesis = thesis.trim().slice(0, 600);
    if (editingId) {
      update((current) => ({
        ...current,
        outlines: current.outlines.map((outline) =>
          outline.id === editingId ? { ...outline, title: cleanTitle, thesis: cleanThesis, tags, sections: parsedSections, updatedAt: now } : outline,
        ),
      }));
      toast("Outline updated.", "success");
    } else {
      if (state.outlines.length >= MAX_OUTLINES) {
        setError(`You have ${MAX_OUTLINES} outlines saved. Remove one before adding another.`);
        return;
      }
      const outline: EssayOutline = { id: uid("out"), title: cleanTitle, thesis: cleanThesis, tags, sections: parsedSections, updatedAt: now };
      update((current) => ({ ...current, outlines: [outline, ...current.outlines].slice(0, MAX_OUTLINES) }));
      toast("Outline saved.", "success");
    }
    startNew();
  };

  const duplicateOutline = (outline: EssayOutline) => {
    if (state.outlines.length >= MAX_OUTLINES) {
      toast(`You have ${MAX_OUTLINES} outlines saved. Remove one before adding another.`, "danger");
      return;
    }
    const now = new Date().toISOString();
    const copy: EssayOutline = {
      ...outline,
      id: uid("out"),
      title: `${outline.title} (copy)`.slice(0, 160),
      sections: outline.sections.map((section) => ({ ...section, id: uid("sec"), points: [...section.points] })),
      tags: [...outline.tags],
      updatedAt: now,
    };
    update((current) => ({ ...current, outlines: [copy, ...current.outlines].slice(0, MAX_OUTLINES) }));
    toast("Outline copied. Edit it for your next paper.", "success");
  };

  const copyOutline = async (outline: EssayOutline) => {
    const ok = await copyToClipboard(outlineToText(outline));
    toast(ok ? "Outline copied as text." : "Copy failed. Open the outline and select the text instead.", ok ? "success" : "danger");
  };

  return (
    <Card className="p-5">
      <SectionTitle
        title="Reusable essay outline library"
        description="Keep an outline you can edit, duplicate, or copy for the next essay. Only outlines you save are stored."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Outline title" htmlFor="ol-title">
          <Input id="ol-title" value={title} onChange={(event) => { setTitle(event.target.value); setError(""); }} placeholder="e.g. Climate policy essay" maxLength={160} />
        </Field>
        <Field label="Tags" htmlFor="ol-tags" optional hint="Separate tags with commas.">
          <Input id="ol-tags" value={tagsText} onChange={(event) => setTagsText(event.target.value)} placeholder="e.g. climate, policy" maxLength={200} />
        </Field>
      </div>
      <Field label="Thesis or main claim" htmlFor="ol-thesis" optional className="mt-4">
        <Textarea
          id="ol-thesis"
          value={thesis}
          onChange={(event) => setThesis(event.target.value)}
          placeholder="Write the one sentence your essay will prove."
          maxLength={600}
          className="min-h-[70px]"
        />
      </Field>

      <div className="mt-4">
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="label mb-0">Sections</p>
            <p className="hint">Add the main parts in order. Put each supporting point on its own line.</p>
          </div>
          <Button variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addSection} disabled={sections.length >= 12}>
            Add section
          </Button>
        </div>
        <div className="space-y-3">
          {sections.map((section, index) => (
            <div key={section.key} className="rounded-2xl border border-line bg-paper/40 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-ink">Section {index + 1}</p>
                {sections.length > 1 && (
                  <button
                    type="button"
                    className="btn-icon h-7 w-7"
                    aria-label={`Remove section ${index + 1}`}
                    title="Remove section"
                    onClick={() => setSections((current) => current.filter((item) => item.key !== section.key))}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor={`ol-heading-${section.key}`}>Heading</label>
                  <Input
                    id={`ol-heading-${section.key}`}
                    value={section.heading}
                    onChange={(event) => setSections((current) => current.map((item) => (item.key === section.key ? { ...item, heading: event.target.value } : item)))}
                    placeholder="e.g. Evidence"
                    maxLength={120}
                  />
                </div>
                <div>
                  <label className="label" htmlFor={`ol-points-${section.key}`}>Points (one per line)</label>
                  <Textarea
                    id={`ol-points-${section.key}`}
                    value={section.pointsText}
                    onChange={(event) => setSections((current) => current.map((item) => (item.key === section.key ? { ...item, pointsText: event.target.value } : item)))}
                    placeholder={"e.g. Study on shade\nQuote from source"}
                    className="min-h-[72px]"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {error && <InlineNotice tone="danger" className="mt-3">{error}</InlineNotice>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button icon={editingId ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />} onClick={saveOutline}>
          {editingId ? "Update outline" : "Save outline"}
        </Button>
        {editingId && <Button variant="ghost" onClick={startNew}>Cancel edit</Button>}
        {state.outlines.length > 0 && <span className="text-[11px] text-muted">{state.outlines.length} of {MAX_OUTLINES} outlines saved.</span>}
      </div>

      <div className="mt-6 border-t border-line pt-4">
        <SectionTitle title={`Saved outlines${state.outlines.length ? ` (${state.outlines.length})` : ""}`} />
        {state.outlines.length === 0 ? (
          <p className="text-sm leading-relaxed text-muted">No outlines saved yet. Fill in a title and one section to keep your first one.</p>
        ) : (
          <ul className="space-y-3">
            {state.outlines.map((outline) => {
              const expanded = expandedId === outline.id;
              return (
                <li key={outline.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink">{outline.title}</p>
                      {outline.thesis && <p className="mt-0.5 text-xs leading-relaxed text-muted">{outline.thesis}</p>}
                      {outline.tags.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {outline.tags.map((tag) => (
                            <Pill key={tag} tone="muted" className="!py-0.5 !text-[10px]">{tag}</Pill>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      <button
                        type="button"
                        className="btn-icon h-8 w-8"
                        aria-label={expanded ? `Hide sections in ${outline.title}` : `Show sections in ${outline.title}`}
                        aria-expanded={expanded}
                        title={expanded ? "Hide sections" : "Show sections"}
                        onClick={() => setExpandedId(expanded ? null : outline.id)}
                      >
                        {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        className="btn-icon h-8 w-8"
                        aria-label={`Edit ${outline.title}`}
                        title="Edit"
                        onClick={() => startEdit(outline)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        className="btn-icon h-8 w-8"
                        aria-label={`Duplicate ${outline.title}`}
                        title="Duplicate"
                        onClick={() => duplicateOutline(outline)}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        className="btn-icon h-8 w-8"
                        aria-label={`Copy ${outline.title} as text`}
                        title="Copy as text"
                        onClick={() => void copyOutline(outline)}
                      >
                        <FileText className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                        aria-label={`Delete ${outline.title}`}
                        title="Delete"
                        onClick={() => requestDelete("outline", outline.id, outline.title)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {expanded && (
                    <div className="mt-3 space-y-2 border-t border-line pt-3">
                      {outline.sections.length === 0 ? (
                        <p className="text-xs text-muted">No sections yet. Use Edit to add some.</p>
                      ) : (
                        outline.sections.map((section, index) => (
                          <div key={section.id}>
                            <p className="text-xs font-bold text-ink">{index + 1}. {section.heading || "Section"}</p>
                            {section.points.length > 0 && (
                              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-muted">
                                {section.points.map((point, pointIndex) => <li key={pointIndex}>{point}</li>)}
                              </ul>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}

/* ====================== PARAPHRASE CHECK (#30) ======================== */

interface AiParaphraseResult {
  tooClose?: boolean;
  similarity?: number;
  citationPresent?: boolean;
  verdict?: string;
  suggestions?: string[];
  method?: string;
}

interface SavedAiVerdict {
  verdict: string;
  suggestions: string[];
  similarity: number | null;
  tooClose: boolean;
  mock: boolean;
}

function ParaphraseChecker({ state, update, toast, requestDelete }: SectionProps) {
  const [source, setSource] = useState("");
  const [paraphrase, setParaphrase] = useState("");
  const [hasCitation, setHasCitation] = useState(false);
  const [analysis, setAnalysis] = useState<ParaphraseAnalysis | null>(null);
  const [aiResult, setAiResult] = useState<SavedAiVerdict | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [error, setError] = useState("");

  const clearResult = () => {
    setAnalysis(null);
    setAiResult(null);
    setAiError("");
    setError("");
  };

  const runLocalCheck = () => {
    if (!source.trim() || !paraphrase.trim()) {
      setError("Paste the source text and your paraphrase first.");
      return;
    }
    setAnalysis(analyzeParaphrase(source, paraphrase, hasCitation));
    setAiResult(null);
    setAiError("");
    setError("");
  };

  const checkWithAi = async () => {
    if (!source.trim() || !paraphrase.trim()) {
      setError("Paste the source text and your paraphrase first.");
      return;
    }
    setError("");
    setAiError("");
    setAiBusy(true);
    setAnalysis(analyzeParaphrase(source, paraphrase, hasCitation));
    try {
      const response = await api<{ result?: AiParaphraseResult; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: { task: "paraphrase_check", payload: { source, paraphrase, hasCitation } },
        queue: false,
        cache: false,
      });
      const result = response.result ?? {};
      setAiResult({
        verdict: typeof result.verdict === "string" ? result.verdict.slice(0, 500) : "",
        suggestions: Array.isArray(result.suggestions) ? result.suggestions.slice(0, 6).map((item) => String(item).slice(0, 300)) : [],
        similarity: typeof result.similarity === "number" && Number.isFinite(result.similarity) ? Math.round(Math.min(100, Math.max(0, result.similarity))) : null,
        tooClose: Boolean(result.tooClose),
        mock: Boolean(response.mock),
      });
    } catch (err) {
      setAiError(errorMessage(err) || "The AI check could not run.");
    } finally {
      setAiBusy(false);
    }
  };

  const saveCheck = () => {
    if (!source.trim() || !paraphrase.trim()) {
      setError("Paste the source text and your paraphrase first.");
      return;
    }
    if (state.paraphraseChecks.length >= MAX_CHECKS) {
      setError(`You have ${MAX_CHECKS} saved checks. Remove one before saving another.`);
      return;
    }
    const result = analyzeParaphrase(source, paraphrase, hasCitation);
    setAnalysis(result);
    const check: SavedParaphraseCheck = {
      id: uid("pc"),
      source: source.trim().slice(0, 2000),
      paraphrase: paraphrase.trim().slice(0, 2000),
      hasCitation,
      similarity: result.similarity,
      level: result.level,
      sharedPhrases: result.sharedPhrases,
      advice: result.advice,
      aiVerdict: aiResult?.verdict ?? "",
      createdAt: new Date().toISOString(),
    };
    update((current) => ({ ...current, paraphraseChecks: [check, ...current.paraphraseChecks].slice(0, MAX_CHECKS) }));
    setError("");
    toast("Check saved.", "success");
  };

  return (
    <Card className="p-5">
      <SectionTitle
        title="“Too close to the source?” check"
        description="Compare your paraphrase with the original for shared words and phrases. This is a study aid, not a plagiarism detector."
      />
      <div className="space-y-4">
        <Field label="Source text" htmlFor="pc-source">
          <Textarea
            id="pc-source"
            value={source}
            onChange={(event) => { setSource(event.target.value); clearResult(); }}
            placeholder="Paste the sentence or passage you are paraphrasing."
            maxLength={2000}
            className="min-h-[100px]"
          />
        </Field>
        <Field label="Your paraphrase" htmlFor="pc-paraphrase">
          <Textarea
            id="pc-paraphrase"
            value={paraphrase}
            onChange={(event) => { setParaphrase(event.target.value); clearResult(); }}
            placeholder="Paste your version in your own words."
            maxLength={2000}
            className="min-h-[100px]"
          />
        </Field>
        <Checkbox
          label="I added a citation for this source"
          description="A citation shows readers where the idea came from, even when the wording is yours."
          checked={hasCitation}
          onChange={(event) => { setHasCitation(event.target.checked); clearResult(); }}
        />
      </div>

      {error && <InlineNotice tone="danger" className="mt-3">{error}</InlineNotice>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button icon={<Search className="h-4 w-4" />} onClick={runLocalCheck}>Check wording</Button>
        <Button variant="secondary" icon={<Sparkles className="h-4 w-4" />} loading={aiBusy} onClick={() => void checkWithAi()}>Check with AI</Button>
        <Button variant="ghost" icon={<Check className="h-4 w-4" />} onClick={saveCheck}>Save check</Button>
      </div>

      {analysis && (
        <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-4" role="status" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="section-label">Word overlap</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">
                {analysis.similarity}<span className="ml-0.5 font-sans text-sm font-semibold text-muted">%</span>
              </p>
            </div>
            <Pill tone={analysis.level === "high" ? "danger" : analysis.level === "medium" ? "lemon" : "success"}>
              {paraphraseLevelLabel(analysis.level)}
            </Pill>
          </div>
          <ProgressBar
            className="mt-3"
            value={analysis.similarity}
            tone={analysis.level === "high" ? "danger" : analysis.level === "medium" ? "lemon" : "success"}
            label={`Word overlap: ${analysis.similarity}%`}
          />
          {analysis.sharedPhrases.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-semibold text-ink">Shared phrases to reword:</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {analysis.sharedPhrases.map((phrase, index) => (
                  <span key={index} className="rounded-full border border-lemon/60 bg-lemon/20 px-2.5 py-1 text-[11px] font-medium text-ink">“{phrase}”</span>
                ))}
              </div>
            </div>
          )}
          <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted">
            {analysis.advice.map((line, index) => <li key={index}>{line}</li>)}
          </ul>
        </div>
      )}

      {aiError && (
        <InlineNotice tone="warning" className="mt-3">
          <strong className="font-semibold">The AI check did not run.</strong> {aiError} The local wording check above still works.
        </InlineNotice>
      )}

      {aiResult && (
        <div className="mt-3">
          <InlineNotice tone={aiResult.mock ? "mock" : "info"}>
            {aiResult.mock && <span className="mr-1 font-semibold">Mock AI:</span>}
            <span className="font-semibold">AI check:</span>{" "}
            {aiResult.verdict || "No verdict was returned."}
            {aiResult.similarity !== null ? ` (about ${aiResult.similarity}% overlap)` : ""}
            {aiResult.tooClose ? " It flagged this as too close." : ""}
            {aiResult.mock ? " Add a real AI key on the server for a fuller review." : ""}
            {aiResult.suggestions.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                {aiResult.suggestions.map((item, index) => <li key={index}>{item}</li>)}
              </ul>
            )}
          </InlineNotice>
        </div>
      )}

      <div className="mt-6 border-t border-line pt-4">
        <SectionTitle
          title={`Saved checks${state.paraphraseChecks.length ? ` (${state.paraphraseChecks.length})` : ""}`}
          description="Compare with the source and your citation style guide before you submit a paper."
        />
        {state.paraphraseChecks.length === 0 ? (
          <p className="text-sm leading-relaxed text-muted">No checks saved yet. Run a check, then choose Save check to keep it.</p>
        ) : (
          <ul className="space-y-3">
            {state.paraphraseChecks.map((check) => (
              <li key={check.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={check.level === "high" ? "danger" : check.level === "medium" ? "lemon" : "success"}>
                      {check.similarity}% · {paraphraseLevelLabel(check.level)}
                    </Pill>
                    <span className="text-xs text-muted">{formatDate(check.createdAt, { month: "short", day: "numeric" })}</span>
                  </div>
                  <button
                    type="button"
                    className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                    aria-label="Delete saved paraphrase check"
                    title="Delete"
                    onClick={() => requestDelete("paraphrase", check.id, "this saved paraphrase check")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-ink">“{check.paraphrase}”</p>
                {check.aiVerdict && (
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    AI check: {check.aiVerdict}{check.hasCitation ? "" : " (No citation noted.)"}
                  </p>
                )}
                <details className="mt-2 text-xs text-muted">
                  <summary className="cursor-pointer font-semibold text-ink">See advice and shared phrases</summary>
                  {check.sharedPhrases.length > 0 && (
                    <p className="mt-2">Shared phrases: {check.sharedPhrases.map((phrase) => `“${phrase}”`).join(", ")}</p>
                  )}
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {check.advice.map((advice, index) => <li key={index}>{advice}</li>)}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function WritingSection(props: SectionProps) {
  return (
    <div className="space-y-5">
      <OutlineLibrary {...props} />
      <ParaphraseChecker {...props} />
    </div>
  );
}

/* ========================= SOURCE QUOTE BANK (#29) ==================== */

function QuoteBank({ state, update, toast, requestDelete }: SectionProps) {
  const [text, setText] = useState("");
  const [author, setAuthor] = useState("");
  const [source, setSource] = useState("");
  const [year, setYear] = useState("");
  const [page, setPage] = useState("");
  const [url, setUrl] = useState("");
  const [project, setProject] = useState("");
  const [style, setStyle] = useState<CitationStyle>("MLA");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filterProject, setFilterProject] = useState("");
  const [viewStyle, setViewStyle] = useState<CitationStyle>("MLA");

  const projects = useMemo(
    () => Array.from(new Set(state.quotes.map((quote) => quote.project).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [state.quotes],
  );
  const shown = filterQuotes(state.quotes, search, filterProject);
  const preview = formatCitation({ author, source, year, page, url }, style);

  const addQuote = () => {
    if (!text.trim()) {
      setError("Add the quote text first.");
      return;
    }
    if (state.quotes.length >= MAX_QUOTES) {
      setError(`You have ${MAX_QUOTES} quotes saved. Remove one before adding another.`);
      return;
    }
    const quote: QuoteItem = {
      id: uid("q"),
      text: text.trim().slice(0, 2000),
      author: author.trim().slice(0, 120),
      source: source.trim().slice(0, 200),
      year: year.trim().slice(0, 20),
      page: page.trim().slice(0, 24),
      url: url.trim().slice(0, 500),
      project: project.trim().slice(0, 60),
      createdAt: new Date().toISOString(),
    };
    update((current) => ({ ...current, quotes: [quote, ...current.quotes].slice(0, MAX_QUOTES) }));
    setText("");
    setAuthor("");
    setSource("");
    setYear("");
    setPage("");
    setUrl("");
    setError("");
    toast("Quote saved with its citation.", "success");
  };

  const copyQuote = async (quote: QuoteItem) => {
    const ok = await copyToClipboard(formatQuoteWithCitation(quote, viewStyle));
    toast(ok ? "Quote and citation copied." : "Copy failed. Select the text and copy it yourself.", ok ? "success" : "danger");
  };

  return (
    <Card className="p-5">
      <SectionTitle
        title="Source quote bank with citations"
        description="Keep exact quotes and their source details together. Copy a quote with a simple MLA or APA reference for your paper."
      />
      <div className="space-y-4">
        <Field label="Quote" htmlFor="qb-text">
          <Textarea
            id="qb-text"
            value={text}
            onChange={(event) => { setText(event.target.value); setError(""); }}
            placeholder="Paste the exact words you want to keep."
            maxLength={2000}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Author" htmlFor="qb-author" optional>
            <Input id="qb-author" value={author} onChange={(event) => setAuthor(event.target.value)} placeholder="e.g. Plato" maxLength={120} />
          </Field>
          <Field label="Source (book, article, or site)" htmlFor="qb-source" optional>
            <Input id="qb-source" value={source} onChange={(event) => setSource(event.target.value)} placeholder="e.g. The Apology" maxLength={200} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Year" htmlFor="qb-year" optional>
            <Input id="qb-year" value={year} onChange={(event) => setYear(event.target.value)} placeholder="e.g. 2024" maxLength={20} />
          </Field>
          <Field label="Page" htmlFor="qb-page" optional>
            <Input id="qb-page" value={page} onChange={(event) => setPage(event.target.value)} placeholder="e.g. 38" maxLength={24} />
          </Field>
          <Field label="Project or course tag" htmlFor="qb-project" optional>
            <Input id="qb-project" value={project} onChange={(event) => setProject(event.target.value)} placeholder="e.g. Philosophy paper" maxLength={60} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Link (optional)" htmlFor="qb-url" className="sm:col-span-2">
            <Input id="qb-url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://…" maxLength={500} inputMode="url" />
          </Field>
          <Field label="Citation style" htmlFor="qb-style">
            <Select id="qb-style" value={style} onChange={(event) => setStyle(event.target.value as CitationStyle)}>
              <option value="MLA">MLA</option>
              <option value="APA">APA</option>
            </Select>
          </Field>
        </div>
        <p className="rounded-xl bg-paper/70 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
          <span className="font-semibold text-ink">Citation preview ({style}):</span>{" "}
          {preview || "Add an author, source, year, or page to build a citation."}
        </p>
      </div>
      {error && <InlineNotice tone="danger" className="mt-3">{error}</InlineNotice>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button icon={<Plus className="h-4 w-4" />} onClick={addQuote}>Add quote</Button>
        <span className="text-[11px] text-muted">Check your course style guide for exact reference rules.</span>
      </div>

      <div className="mt-6 border-t border-line pt-4">
        <SectionTitle title={`Saved quotes${state.quotes.length ? ` (${state.quotes.length})` : ""}`} />
        {state.quotes.length === 0 ? (
          <p className="text-sm leading-relaxed text-muted">No quotes saved yet. Add one above with its source so you can cite it later.</p>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px_130px]">
              <Input aria-label="Search quotes" placeholder="Search quotes" value={search} onChange={(event) => setSearch(event.target.value)} />
              <Select aria-label="Filter quotes by project" value={filterProject} onChange={(event) => setFilterProject(event.target.value)}>
                <option value="">All projects</option>
                {projects.map((name) => <option key={name} value={name}>{name}</option>)}
              </Select>
              <Select aria-label="Citation style for display" value={viewStyle} onChange={(event) => setViewStyle(event.target.value as CitationStyle)}>
                <option value="MLA">MLA style</option>
                <option value="APA">APA style</option>
              </Select>
            </div>
            {shown.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No quotes match these filters.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {shown.map((quote) => (
                  <li key={quote.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 text-sm leading-relaxed text-ink">“{quote.text}”</p>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          className="btn-icon h-8 w-8"
                          aria-label="Copy quote with citation"
                          title="Copy quote + citation"
                          onClick={() => void copyQuote(quote)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                          aria-label="Delete saved quote"
                          title="Delete"
                          onClick={() => requestDelete("quote", quote.id, "this saved quote")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-muted">{formatCitation(quote, viewStyle) || "No source details yet."}</p>
                    {quote.project && <Pill tone="muted" className="mt-2 !py-0.5 !text-[10px]">{quote.project}</Pill>}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

/* ============================= GLOSSARY (#32) ========================= */

function GlossaryCard({ state, update, toast, requestDelete }: SectionProps) {
  const [term, setTerm] = useState("");
  const [course, setCourse] = useState("");
  const [definition, setDefinition] = useState("");
  const [example, setExample] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filterCourse, setFilterCourse] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const courses = useMemo(
    () => Array.from(new Set(state.glossary.map((item) => item.course).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [state.glossary],
  );
  const shown = filterGlossary(state.glossary, search, filterCourse);
  const selectedTerms = filterGlossary(state.glossary.filter((item) => selected.has(item.id)), "", "");

  const resetForm = () => {
    setEditingId(null);
    setTerm("");
    setDefinition("");
    setExample("");
    setError("");
  };

  const startEdit = (item: GlossaryTerm) => {
    setEditingId(item.id);
    setTerm(item.term);
    setCourse(item.course);
    setDefinition(item.definition);
    setExample(item.example);
    setError("");
  };

  const saveTerm = () => {
    const cleanTerm = term.trim().slice(0, 80);
    const cleanDefinition = definition.trim().slice(0, 500);
    const cleanCourse = course.trim().slice(0, 80) || "General";
    const cleanExample = example.trim().slice(0, 300);
    if (!cleanTerm) {
      setError("Add the key term.");
      return;
    }
    if (!cleanDefinition) {
      setError("Add a short definition.");
      return;
    }
    if (editingId) {
      update((current) => ({
        ...current,
        glossary: current.glossary.map((item) => (item.id === editingId ? { ...item, term: cleanTerm, course: cleanCourse, definition: cleanDefinition, example: cleanExample } : item)),
      }));
      toast("Term updated.", "success");
    } else {
      if (state.glossary.length >= MAX_TERMS) {
        setError(`You have ${MAX_TERMS} terms saved. Remove some before adding another.`);
        return;
      }
      const item: GlossaryTerm = { id: uid("g"), term: cleanTerm, course: cleanCourse, definition: cleanDefinition, example: cleanExample, createdAt: new Date().toISOString() };
      update((current) => ({ ...current, glossary: [item, ...current.glossary].slice(0, MAX_TERMS) }));
      toast("Term added.", "success");
    }
    resetForm();
  };

  const toggleSelected = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const copyTerms = async (items: GlossaryTerm[], emptyMessage: string) => {
    if (items.length === 0) {
      toast(emptyMessage, "info");
      return;
    }
    const ok = await copyToClipboard(glossaryToText(items));
    toast(ok ? `Copied ${items.length} term${items.length === 1 ? "" : "s"}.` : "Copy failed. Select the text and copy it yourself.", ok ? "success" : "danger");
  };

  return (
    <Card className="p-5">
      <SectionTitle
        title="Key-term glossary across all courses"
        description="Keep one shared word list for every class. Search it, copy terms for a study sheet, or print the list."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Term" htmlFor="gl-term">
          <Input id="gl-term" value={term} onChange={(event) => { setTerm(event.target.value); setError(""); }} placeholder="e.g. Osmosis" maxLength={80} />
        </Field>
        <Field label="Course" htmlFor="gl-course" optional hint="Leave blank for General.">
          <Input id="gl-course" value={course} onChange={(event) => setCourse(event.target.value)} placeholder="e.g. Biology" maxLength={80} list="sk-course-options" />
        </Field>
      </div>
      <Field label="Definition" htmlFor="gl-definition" className="mt-4">
        <Textarea
          id="gl-definition"
          value={definition}
          onChange={(event) => { setDefinition(event.target.value); setError(""); }}
          placeholder="Explain it in your own words."
          maxLength={500}
          className="min-h-[70px]"
        />
      </Field>
      <Field label="Example" htmlFor="gl-example" optional className="mt-4">
        <Input id="gl-example" value={example} onChange={(event) => setExample(event.target.value)} placeholder="e.g. Water moving into a root cell" maxLength={300} />
      </Field>
      {error && <InlineNotice tone="danger" className="mt-3">{error}</InlineNotice>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button icon={editingId ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />} onClick={saveTerm}>
          {editingId ? "Update term" : "Add term"}
        </Button>
        {editingId && <Button variant="ghost" onClick={resetForm}>Cancel edit</Button>}
      </div>

      <div className="mt-6 border-t border-line pt-4">
        <SectionTitle title={`Glossary${state.glossary.length ? ` (${state.glossary.length})` : ""}`} />
        {state.glossary.length === 0 ? (
          <p className="text-sm leading-relaxed text-muted">No terms yet. Add the first key term from your notes or textbook.</p>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px]">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                <Input aria-label="Search glossary" placeholder="Search terms and definitions" value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" />
              </div>
              <Select aria-label="Filter glossary by course" value={filterCourse} onChange={(event) => setFilterCourse(event.target.value)}>
                <option value="">All courses</option>
                {courses.map((name) => <option key={name} value={name}>{name}</option>)}
              </Select>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copyTerms(shown, "No terms to copy.")}>Copy shown ({shown.length})</Button>
              <Button variant="secondary" size="sm" icon={<Copy className="h-3.5 w-3.5" />} disabled={selectedTerms.length === 0} onClick={() => void copyTerms(selectedTerms, "Select some terms first.")}>Copy selected ({selectedTerms.length})</Button>
              <Button variant="secondary" size="sm" icon={<Printer className="h-3.5 w-3.5" />} disabled={shown.length === 0} onClick={() => window.print()}>Print shown</Button>
              {selectedTerms.length > 0 && <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Clear selection</Button>}
            </div>
            {shown.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No terms match this search or course.</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {shown.map((item) => (
                  <li key={item.id} className="flex items-start gap-3 rounded-2xl border border-line bg-paper/40 p-3.5">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 shrink-0 rounded border-line accent-[rgb(var(--primary))]"
                      aria-label={`Select ${item.term}`}
                      checked={selected.has(item.id)}
                      onChange={() => toggleSelected(item.id)}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-ink">
                        {item.term} <Pill tone="muted" className="ml-1 !py-0.5 !text-[10px]">{item.course}</Pill>
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted">{item.definition}</p>
                      {item.example && (
                        <p className="mt-1 text-xs leading-relaxed text-muted"><span className="font-semibold text-ink">Example:</span> {item.example}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${item.term}`} title="Edit" onClick={() => startEdit(item)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                        aria-label={`Delete ${item.term}`}
                        title="Delete"
                        onClick={() => requestDelete("term", item.id, item.term)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function QuotesTermsSection(props: SectionProps) {
  return (
    <div className="space-y-5">
      <QuoteBank {...props} />
      <GlossaryCard {...props} />
    </div>
  );
}

/* ============================== SCANS (#31) =========================== */

function ScansSection({ state, update, toast, requestDelete }: SectionProps) {
  const [title, setTitle] = useState("");
  const [course, setCourse] = useState("");
  const [scanText, setScanText] = useState("");
  const [error, setError] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const saveScan = () => {
    const clean = scanText.trim();
    if (!clean) {
      setError("Read a photo or PDF, or type some text first.");
      return;
    }
    if (state.scans.length >= MAX_SCANS) {
      setError(`You have ${MAX_SCANS} scans saved. Remove one before adding another.`);
      return;
    }
    const truncated = clean.length > MAX_SCAN_TEXT;
    const note: ScanNote = {
      id: uid("sc"),
      title: title.trim().replace(/\s+/g, " ").slice(0, 120) || "Scanned notes",
      course: course.trim().slice(0, 80),
      text: clean.slice(0, MAX_SCAN_TEXT),
      createdAt: new Date().toISOString(),
    };
    update((current) => ({ ...current, scans: [note, ...current.scans].slice(0, MAX_SCANS) }));
    setScanText("");
    setTitle("");
    setError("");
    toast(truncated ? `Scan saved. It was long, so only the first ${MAX_SCAN_TEXT.toLocaleString()} characters were kept.` : "Scan saved.", "success");
  };

  const copyScan = async (note: ScanNote) => {
    const ok = await copyToClipboard(note.text);
    toast(ok ? "Scan text copied." : "Copy failed. Open the scan and select the text instead.", ok ? "success" : "danger");
  };

  const wordCount = (value: string) => value.trim().split(/\s+/).filter(Boolean).length;

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <SectionTitle
          title="Scan whiteboards and handwritten pages into notes"
          description="Add a photo or PDF, read its text, fix any mistakes, then save it as a note you can search in this list."
        />
        <div className="space-y-4">
          <div>
            <p className="label">Read a photo or PDF</p>
            <PhotoTextUpload
              onText={(value) => {
                setScanText((current) => appendPhotoText(current, value));
                setError("");
              }}
            />
            <p className="hint mt-1.5">Text is added to the box below. You can also type or fix the text yourself before saving.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Note title" htmlFor="sc-title" optional>
              <Input id="sc-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Whiteboard: cell cycle" maxLength={120} />
            </Field>
            <Field label="Course" htmlFor="sc-course" optional>
              <Input id="sc-course" value={course} onChange={(event) => setCourse(event.target.value)} placeholder="e.g. Biology" maxLength={80} list="sk-course-options" />
            </Field>
          </div>
          <Field label="Text from the scan" htmlFor="sc-text" hint={`${scanText.length.toLocaleString()} characters typed or read. Up to ${MAX_SCAN_TEXT.toLocaleString()} characters are saved per scan.`}>
            <Textarea
              id="sc-text"
              value={scanText}
              onChange={(event) => { setScanText(event.target.value); setError(""); }}
              placeholder="The words from your photo or PDF appear here. Edit them before you save."
              className="min-h-[160px] font-[inherit]"
              maxLength={80000}
            />
          </Field>
        </div>
        <InlineNotice tone="info" className="mt-4">
          <strong className="font-semibold">Check the text before you save.</strong> Photo and PDF reading can misread letters, numbers, symbols, and handwriting. Handwritten notes are often harder to read than printed pages. Only the saved text is kept in your account; the photo itself is not stored.
        </InlineNotice>
        {error && <InlineNotice tone="danger" className="mt-3">{error}</InlineNotice>}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button icon={<Plus className="h-4 w-4" />} onClick={saveScan}>Save scan note</Button>
          {scanText.trim() && (
            <Button variant="ghost" icon={<RotateCcw className="h-4 w-4" />} onClick={() => { setScanText(""); setError(""); }}>Clear text</Button>
          )}
          <span className="text-[11px] text-muted">{state.scans.length} of {MAX_SCANS} scans saved.</span>
        </div>
      </Card>

      {state.scans.length === 0 ? (
        <EmptyState
          icon={<ScanLine className="h-6 w-6" />}
          title="No scans saved yet"
          description="Take a photo of a whiteboard or a page of notes, check the text, and keep it here for later."
        />
      ) : (
        <div className="space-y-3">
          {state.scans.map((note) => {
            const expanded = expandedId === note.id;
            return (
              <Card key={note.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-ink">{note.title}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {note.course ? `${note.course} · ` : ""}{formatDate(note.createdAt, { month: "short", day: "numeric" })} · {wordCount(note.text)} words
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className="btn-icon h-8 w-8"
                      aria-label={expanded ? `Hide ${note.title}` : `Show ${note.title}`}
                      aria-expanded={expanded}
                      title={expanded ? "Hide text" : "Show text"}
                      onClick={() => setExpandedId(expanded ? null : note.id)}
                    >
                      {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                    <button type="button" className="btn-icon h-8 w-8" aria-label={`Copy ${note.title}`} title="Copy text" onClick={() => void copyScan(note)}>
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                      aria-label={`Delete ${note.title}`}
                      title="Delete"
                      onClick={() => requestDelete("scan", note.id, note.title)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {expanded && (
                  <div className="mt-3 whitespace-pre-wrap break-words rounded-xl border border-line bg-paper/50 p-3.5 text-sm leading-relaxed text-ink">
                    {note.text}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* =========================== MIXED QUIZ (#36) ========================= */

function MixedQuizSection({ state, update, toast, requestDelete }: SectionProps) {
  /* Question bank form */
  const [qCourse, setQCourse] = useState("");
  const [qTopic, setQTopic] = useState("");
  const [qType, setQType] = useState<BankQuestionType>("multiple-choice");
  const [qQuestion, setQQuestion] = useState("");
  const [qOptionsText, setQOptionsText] = useState("");
  const [qCorrect, setQCorrect] = useState(0);
  const [qAnswer, setQAnswer] = useState("");
  const [qExplanation, setQExplanation] = useState("");
  const [qError, setQError] = useState("");
  const [bankFilter, setBankFilter] = useState("");

  /* Mixed set */
  const [selectedCourses, setSelectedCourses] = useState<string[]>([]);
  const [quizCount, setQuizCount] = useState("10");
  const [quiz, setQuiz] = useState<BankQuestion[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, number | string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [attemptSaved, setAttemptSaved] = useState(false);
  const [quizError, setQuizError] = useState("");

  const courses = useMemo(
    () => Array.from(new Set(state.bank.map((item) => item.course).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [state.bank],
  );
  const shownBank = state.bank.filter((item) => !bankFilter || item.course === bankFilter);
  const optionLines = qOptionsText.split(/\n+/).map((item) => item.trim()).filter(Boolean).slice(0, 6);
  const correctValue = String(Math.min(qCorrect, Math.max(0, optionLines.length - 1)));

  const addQuestion = () => {
    const course = qCourse.trim().slice(0, 80);
    const prompt = qQuestion.trim().slice(0, 600);
    if (!course) {
      setQError("Add a course name so the question can mix with others.");
      return;
    }
    if (!prompt) {
      setQError("Write the question.");
      return;
    }
    let item: BankQuestion;
    if (qType === "multiple-choice") {
      if (optionLines.length < 2) {
        setQError("Add at least two answer options, one per line.");
        return;
      }
      const index = Math.min(Math.max(0, qCorrect), optionLines.length - 1);
      item = {
        id: uid("bq"), course, topic: qTopic.trim().slice(0, 80), type: "multiple-choice", question: prompt,
        options: optionLines, correctIndex: index, answer: optionLines[index], explanation: qExplanation.trim().slice(0, 500),
      };
    } else {
      const answer = qAnswer.trim().slice(0, 300);
      if (!answer) {
        setQError("Add a model answer so you can check yourself later.");
        return;
      }
      item = {
        id: uid("bq"), course, topic: qTopic.trim().slice(0, 80), type: "short", question: prompt,
        options: [], correctIndex: 0, answer, explanation: qExplanation.trim().slice(0, 500),
      };
    }
    if (state.bank.length >= MAX_BANK) {
      setQError(`You have ${MAX_BANK} questions saved. Remove some before adding another.`);
      return;
    }
    update((current) => ({ ...current, bank: [item, ...current.bank].slice(0, MAX_BANK) }));
    setQQuestion("");
    setQOptionsText("");
    setQAnswer("");
    setQExplanation("");
    setQCorrect(0);
    setQError("");
    toast("Question added to your bank.", "success");
  };

  const toggleCourse = (course: string) => {
    setSelectedCourses((current) => (current.includes(course) ? current.filter((item) => item !== course) : [...current, course]));
  };

  const buildQuiz = () => {
    setQuizError("");
    if (state.bank.length === 0) {
      setQuizError("Add a few questions to your bank first.");
      return;
    }
    const count = Number(quizCount);
    if (!Number.isFinite(count) || count < 1 || count > 30) {
      setQuizError("Choose 1 to 30 questions for the mixed set.");
      return;
    }
    const picked = pickMixedQuestions(state.bank, selectedCourses, Math.floor(count), Date.now());
    if (picked.length === 0) {
      setQuizError("No questions match those courses. Pick another course or add questions.");
      return;
    }
    setQuiz(picked);
    setAnswers({});
    setSubmitted(false);
    setOverrides({});
    setAttemptSaved(false);
    toast(`Mixed set ready: ${picked.length} question${picked.length === 1 ? "" : "s"}.`, "success");
  };

  const clearQuiz = () => {
    setQuiz(null);
    setAnswers({});
    setSubmitted(false);
    setOverrides({});
    setAttemptSaved(false);
    setQuizError("");
  };

  const submitQuiz = () => {
    if (!quiz) return;
    setSubmitted(true);
    setOverrides({});
    setAttemptSaved(false);
    setQuizError("");
  };

  const baseGrade = quiz && submitted ? gradeMixedQuiz(quiz, answers) : null;
  const finalResults = baseGrade ? baseGrade.results.map((item) => ({ ...item, correct: overrides[item.id] ?? item.correct })) : null;
  const finalCorrect = finalResults ? finalResults.filter((item) => item.correct).length : 0;

  const saveAttempt = () => {
    if (!quiz || !finalResults || attemptSaved) return;
    const attempt: MixedAttempt = {
      id: uid("att"),
      takenAt: new Date().toISOString(),
      courses: new Set(quiz.map((item) => item.course)).size,
      correct: finalCorrect,
      total: finalResults.length,
    };
    update((current) => ({ ...current, attempts: [attempt, ...current.attempts].slice(0, MAX_ATTEMPTS) }));
    setAttemptSaved(true);
    toast("Attempt saved.", "success");
  };

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <SectionTitle
          title="Question bank for final exam week"
          description="Add one question at a time from any course. Multiple-choice questions grade themselves; written ones show a model answer."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Course" htmlFor="bq-course">
            <Input id="bq-course" value={qCourse} onChange={(event) => { setQCourse(event.target.value); setQError(""); }} placeholder="e.g. Chemistry" maxLength={80} list="sk-course-options" />
          </Field>
          <Field label="Topic" htmlFor="bq-topic" optional>
            <Input id="bq-topic" value={qTopic} onChange={(event) => setQTopic(event.target.value)} placeholder="e.g. Bonding" maxLength={80} />
          </Field>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-[220px_minmax(0,1fr)]">
          <Field label="Question type" htmlFor="bq-type">
            <Select id="bq-type" value={qType} onChange={(event) => { setQType(event.target.value as BankQuestionType); setQError(""); }}>
              <option value="multiple-choice">Multiple choice</option>
              <option value="short">Short answer</option>
            </Select>
          </Field>
          {qType === "short" && (
            <Field label="Model answer" htmlFor="bq-answer">
              <Input id="bq-answer" value={qAnswer} onChange={(event) => { setQAnswer(event.target.value); setQError(""); }} placeholder="e.g. Covalent bond" maxLength={300} />
            </Field>
          )}
        </div>
        <Field label="Question" htmlFor="bq-question" className="mt-4">
          <Textarea id="bq-question" value={qQuestion} onChange={(event) => { setQQuestion(event.target.value); setQError(""); }} placeholder="Write the question, not the answer." maxLength={600} className="min-h-[70px]" />
        </Field>
        {qType === "multiple-choice" ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="bq-options">Answer options (one per line, 2 to 6)</label>
              <Textarea
                id="bq-options"
                value={qOptionsText}
                onChange={(event) => { setQOptionsText(event.target.value); setQError(""); }}
                placeholder={"e.g. Ionic bond\nCovalent bond\nHydrogen bond\nMetallic bond"}
                className="min-h-[104px]"
              />
            </div>
            <div>
              <label className="label" htmlFor="bq-correct">Correct option</label>
              <Select
                id="bq-correct"
                value={correctValue}
                disabled={optionLines.length === 0}
                onChange={(event) => setQCorrect(Number(event.target.value))}
              >
                {optionLines.length === 0 ? (
                  <option value="0">Add options first</option>
                ) : (
                  optionLines.map((option, index) => (
                    <option key={index} value={String(index)}>{`Option ${index + 1}: ${option.slice(0, 48)}`}</option>
                  ))
                )}
              </Select>
              <p className="hint">Add or edit options on the left; this list updates as you type.</p>
            </div>
          </div>
        ) : (
          <p className="hint mt-2">Short answers are checked by exact words after you submit. You can count a different wording as correct in the review.</p>
        )}
        <Field label="Explanation" htmlFor="bq-explanation" optional className="mt-4">
          <Input id="bq-explanation" value={qExplanation} onChange={(event) => setQExplanation(event.target.value)} placeholder="Why is this the answer? Shown after you submit." maxLength={500} />
        </Field>
        {qError && <InlineNotice tone="danger" className="mt-3">{qError}</InlineNotice>}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button icon={<Plus className="h-4 w-4" />} onClick={addQuestion}>Add question</Button>
          <span className="text-[11px] text-muted">{state.bank.length} of {MAX_BANK} questions in your bank.</span>
        </div>

        <div className="mt-6 border-t border-line pt-4">
          <SectionTitle title={`Saved questions${state.bank.length ? ` (${state.bank.length})` : ""}`} />
          {state.bank.length === 0 ? (
            <p className="text-sm leading-relaxed text-muted">No questions yet. Add two or three from each course, then build a mixed set below.</p>
          ) : (
            <>
              <div className="mb-3 max-w-xs">
                <Select aria-label="Filter questions by course" value={bankFilter} onChange={(event) => setBankFilter(event.target.value)}>
                  <option value="">All courses</option>
                  {courses.map((name) => <option key={name} value={name}>{name}</option>)}
                </Select>
              </div>
              <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                {shownBank.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 rounded-2xl border border-line bg-paper/40 p-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Pill tone="muted" className="!py-0.5 !text-[10px]">{item.course}</Pill>
                        {item.topic && <Pill tone="muted" className="!py-0.5 !text-[10px]">{item.topic}</Pill>}
                        <Pill tone="default" className="!py-0.5 !text-[10px]">{item.type === "multiple-choice" ? "Multiple choice" : "Short answer"}</Pill>
                      </div>
                      <p className="mt-1.5 text-sm leading-relaxed text-ink">{item.question}</p>
                      <p className="mt-1 text-xs text-muted">Answer: {correctAnswerLabel(item)}</p>
                    </div>
                    <button
                      type="button"
                      className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                      aria-label={`Delete question: ${item.question.slice(0, 60)}`}
                      title="Delete question"
                      onClick={() => requestDelete("question", item.id, "this practice question")}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </Card>

      <Card className="p-5">
        <SectionTitle
          title="Build a mixed set"
          description="Pick questions from two or more courses. Courses take turns so the set is a true mix."
        />
        {courses.length === 0 ? (
          <p className="text-sm leading-relaxed text-muted">Add questions above first. Then you can mix courses here.</p>
        ) : (
          <>
            <div>
              <p className="label">Courses to include</p>
              <div className="flex flex-wrap gap-x-5 gap-y-2.5">
                {courses.map((name) => (
                  <Checkbox
                    key={name}
                    label={`${name} (${state.bank.filter((item) => item.course === name).length})`}
                    checked={selectedCourses.includes(name)}
                    onChange={() => toggleCourse(name)}
                  />
                ))}
              </div>
              <p className="hint mt-1.5">Leave every box unchecked to mix all courses.</p>
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <Field label="Questions" htmlFor="mq-count" className="w-32">
                <Input id="mq-count" type="number" min={1} max={30} inputMode="numeric" value={quizCount} onChange={(event) => { setQuizCount(event.target.value); setQuizError(""); }} />
              </Field>
              <Button icon={<Shuffle className="h-4 w-4" />} onClick={buildQuiz}>Build mixed set</Button>
              {quiz && <Button variant="ghost" onClick={clearQuiz}>Clear quiz</Button>}
            </div>
            {quizError && <InlineNotice tone="danger" className="mt-3">{quizError}</InlineNotice>}
          </>
        )}

        {quiz && (
          <div className="mt-5 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-ink">Mixed set · {quiz.length} question{quiz.length === 1 ? "" : "s"}</p>
              <p className="text-xs text-muted">{new Set(quiz.map((item) => item.course)).size} course{new Set(quiz.map((item) => item.course)).size === 1 ? "" : "s"} · answers save only when you choose Save attempt</p>
            </div>

            {submitted && finalResults && (
              <div className="mt-3 rounded-2xl border border-line bg-surface p-4" role="status" aria-live="polite">
                <p className="section-label">Your score</p>
                <p className="mt-1 font-display text-4xl leading-none text-ink">
                  {finalCorrect} <span className="font-sans text-lg font-semibold text-muted">/ {finalResults.length}</span>
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  {Math.round((finalCorrect / Math.max(1, finalResults.length)) * 100)}% correct. For written answers, use the buttons under each question to count a matching answer.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button icon={<Check className="h-4 w-4" />} disabled={attemptSaved} onClick={saveAttempt}>
                    {attemptSaved ? "Attempt saved" : "Save attempt"}
                  </Button>
                  <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={clearQuiz}>New set</Button>
                </div>
              </div>
            )}

            <ol className="mt-4 space-y-4">
              {quiz.map((item, index) => {
                const answer = answers[item.id];
                const result = finalResults?.find((entry) => entry.id === item.id);
                const isCorrect = Boolean(result?.correct);
                return (
                  <li key={item.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-muted">Question {index + 1}</span>
                      <Pill tone="muted" className="!py-0.5 !text-[10px]">{item.course}</Pill>
                      {item.topic && <Pill tone="muted" className="!py-0.5 !text-[10px]">{item.topic}</Pill>}
                    </div>
                    <p className="mt-2 text-sm font-semibold leading-relaxed text-ink">{item.question}</p>
                    {item.type === "multiple-choice" ? (
                      <fieldset className="mt-3 space-y-2" disabled={submitted}>
                        <legend className="sr-only">Answer options for question {index + 1}</legend>
                        {item.options.map((option, optionIndex) => (
                          <label
                            key={optionIndex}
                            className={cn(
                              "flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-sm leading-relaxed",
                              answer === optionIndex ? "border-primary bg-primary/[0.06]" : "border-line bg-surface",
                              submitted && optionIndex === item.correctIndex && "border-success/60 bg-success/[0.08]",
                            )}
                          >
                            <input
                              type="radio"
                              name={`mq-${item.id}`}
                              className="mt-1 accent-[rgb(var(--primary))]"
                              checked={answer === optionIndex}
                              disabled={submitted}
                              onChange={() => setAnswers((current) => ({ ...current, [item.id]: optionIndex }))}
                            />
                            <span>{option}</span>
                          </label>
                        ))}
                      </fieldset>
                    ) : (
                      <div className="mt-3">
                        <label className="label" htmlFor={`mq-answer-${item.id}`}>Your answer</label>
                        <Textarea
                          id={`mq-answer-${item.id}`}
                          value={typeof answer === "string" ? answer : ""}
                          onChange={(event) => setAnswers((current) => ({ ...current, [item.id]: event.target.value }))}
                          disabled={submitted}
                          placeholder="Write your answer"
                          className="min-h-[70px]"
                        />
                      </div>
                    )}
                    {submitted && result && (
                      <div className={cn("mt-3 rounded-xl border px-3.5 py-3 text-xs leading-relaxed", isCorrect ? "border-success/30 bg-success/[0.07]" : "border-lemon/60 bg-lemon/[0.14]")}>
                        <p className="flex items-center gap-1.5 font-bold text-ink">
                          {isCorrect ? <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4 text-warning" aria-hidden="true" />}
                          {isCorrect ? "Correct" : "Review this one"}
                        </p>
                        {!isCorrect && (
                          <p className="mt-1 text-ink"><span className="font-semibold">Answer:</span> {result.correctAnswer}</p>
                        )}
                        {item.type === "short" && (
                          <p className="mt-1 text-muted">
                            {typeof answer === "string" && answer.trim()
                              ? `Your answer: ${answer.trim()}`
                              : "You left this blank."}
                          </p>
                        )}
                        {item.explanation && <p className="mt-1 text-muted">{item.explanation}</p>}
                        {item.type === "short" && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <span className="text-muted">Does your answer mean the same?</span>
                            <Button size="sm" variant={overrides[item.id] === true ? "primary" : "secondary"} onClick={() => setOverrides((current) => ({ ...current, [item.id]: true }))}>
                              Count as correct
                            </Button>
                            <Button size="sm" variant={overrides[item.id] === false ? "primary" : "secondary"} onClick={() => setOverrides((current) => ({ ...current, [item.id]: false }))}>
                              Count as wrong
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>

            {!submitted && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button icon={<CheckCircle2 className="h-4 w-4" />} onClick={submitQuiz}>Submit answers</Button>
                <span className="text-[11px] text-muted">Unanswered questions count as wrong. You can review every answer after you submit.</span>
              </div>
            )}
          </div>
        )}
      </Card>

      {state.attempts.length > 0 && (
        <Card className="p-5">
          <SectionTitle title="Saved attempts" description="Scores from mixed sets you saved on this account." />
          <ul className="divide-y divide-line/70">
            {state.attempts.slice(0, 12).map((attempt) => {
              const percent = Math.round((attempt.correct / Math.max(1, attempt.total)) * 100);
              return (
                <li key={attempt.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div>
                    <p className="text-sm font-semibold text-ink">{attempt.correct} / {attempt.total} correct</p>
                    <p className="text-xs text-muted">
                      {formatDate(attempt.takenAt, { weekday: "short", month: "short", day: "numeric" })} · {attempt.courses} course{attempt.courses === 1 ? "" : "s"}
                    </p>
                  </div>
                  <Pill tone={percent >= 80 ? "success" : percent >= 50 ? "lemon" : "danger"}>{percent}%</Pill>
                </li>
              );
            })}
          </ul>
          {state.attempts.length > 12 && (
            <p className="mt-2 text-[11px] text-muted">Showing the 12 newest of {state.attempts.length} attempts.</p>
          )}
        </Card>
      )}
    </div>
  );
}

/* ================================ PAGE ================================ */

export default function StudyKitPage() {
  useDocumentTitle("Study kit");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("studykit", normalizeStudyKitState, initialState);
  const [tab, setTab] = useState<TabId>("catchup");
  const [deleteTarget, setDeleteTarget] = useState<{ kind: DeleteKind; id: string; label: string } | null>(null);

  const requestDelete = (kind: DeleteKind, id: string, label: string) => setDeleteTarget({ kind, id, label });

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const { kind, id } = deleteTarget;
    update((current) => {
      switch (kind) {
        case "plan":
          return { ...current, catchUps: current.catchUps.filter((item) => item.id !== id) };
        case "outline":
          return { ...current, outlines: current.outlines.filter((item) => item.id !== id) };
        case "paraphrase":
          return { ...current, paraphraseChecks: current.paraphraseChecks.filter((item) => item.id !== id) };
        case "quote":
          return { ...current, quotes: current.quotes.filter((item) => item.id !== id) };
        case "term":
          return { ...current, glossary: current.glossary.filter((item) => item.id !== id) };
        case "scan":
          return { ...current, scans: current.scans.filter((item) => item.id !== id) };
        case "question":
          return { ...current, bank: current.bank.filter((item) => item.id !== id) };
        default:
          return current;
      }
    });
    setDeleteTarget(null);
    toast("Removed.", "info");
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Study kit." />
        <LoadingState rows={3} label="Loading your study kit" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Study kit." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  const sectionProps: SectionProps = { state, update, toast, requestDelete };
  const deleteLabel = deleteTarget ? `“${deleteTarget.label}” will be removed from your study kit. This cannot be undone.` : "";

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Study kit."
        description="Catch up after a missed class, keep reusable essay outlines and source quotes, check a paraphrase, save scans and key terms, and mix practice questions from two or more courses."
        actions={<SaveStatus saving={saving} error={saveError} />}
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <datalist id="sk-course-options">
        {Array.from(new Set([...state.glossary.map((item) => item.course), ...state.bank.map((item) => item.course)].filter((name) => name && name !== "General"))).sort().map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Study kit sections" />
      </div>

      {tab === "catchup" && <CatchUpSection {...sectionProps} />}
      {tab === "writing" && <WritingSection {...sectionProps} />}
      {tab === "quotes" && <QuotesTermsSection {...sectionProps} />}
      {tab === "scans" && <ScansSection {...sectionProps} />}
      {tab === "quiz" && <MixedQuizSection {...sectionProps} />}

      <div className="mt-8 flex items-start gap-2.5 rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-3 text-[11px] leading-relaxed text-muted">
        <BookOpen className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <p>
          Study kit items save to your account through the same encrypted state route as your other tools. Use the copy buttons to move text into your own documents. AI checks are optional and may be limited by your AI provider.
        </p>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title={deleteTarget?.kind === "paraphrase" ? "Delete this saved check?" : "Delete this item?"}
        confirmLabel="Delete"
      >
        <p>{deleteLabel}</p>
      </ConfirmDialog>
    </div>
  );
}
