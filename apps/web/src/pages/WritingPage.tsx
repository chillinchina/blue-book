import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, ArrowRight, BookMarked, Check, ClipboardCheck, Copy, Download, FileSearch,
  FileText, GraduationCap, HelpCircle, Layers, Lightbulb, ListTree, Loader2, PenLine, Plus,
  Quote, RefreshCw, Scale, Search, Sparkles, Trash2, Wand2, BookOpen, Info, X,
} from "lucide-react";
import {
  citationChecklist,
  formatCitation,
  type CitationSource,
  type CitationStyle,
} from "@bluebook/shared";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import {
  Button, Card, ConfirmDialog, ErrorState, Field, InlineNotice, Input, LoadingState, PageHeader,
  Pill, Select, Tabs, Textarea,
} from "../components/ui";
import { Markdown } from "../components/Markdown";
import { cn, downloadBlob, formatDateLong, isoDate, timeAgo, uid } from "../lib/utils";

/* ------------------------------- Types ------------------------------- */

type WritingTab = "outline" | "thesis" | "paragraph" | "citations" | "paraphrase" | "grammar";
type Style = CitationStyle;

interface OutlineSection { id: string; heading: string; points: string[] }
interface FeedbackIssue { excerpt: string; type: string; explanation: string; question: string }
interface WritingFeedback {
  kind?: string;
  summary: string;
  strengths?: string[];
  questions?: string[];
  issues?: FeedbackIssue[];
  revisedDraft?: string | null;
  disclaimer?: string;
}
interface ParaphraseResult {
  tooClose: boolean;
  similarity: number;
  sharedPhrases: string[];
  citationPresent: boolean;
  verdict: string;
  suggestions: string[];
  sourceStart?: string;
  paraphraseStart?: string;
  method?: string;
}
interface SavedCitation { id: string; source: CitationSource; label: string; savedAt: string }
interface WritingData {
  outline: { topic: string; thesis: string; essayType: string; sections: OutlineSection[] };
  thesis: { text: string; prompt: string; feedback: WritingFeedback | null; mock: boolean; checkedAt: string | null };
  paragraph: { text: string; feedback: WritingFeedback | null; mock: boolean; checkedAt: string | null };
  grammar: { text: string; feedback: WritingFeedback | null; mock: boolean; checkedAt: string | null };
  paraphrase: { source: string; paraphrase: string; hasCitation: boolean; result: ParaphraseResult | null; mock: boolean; checkedAt: string | null };
  citations: SavedCitation[];
  lastSource: CitationSource | null;
}

const EMPTY_SOURCE: CitationSource = { type: "journal", authors: [], title: "" };

const EMPTY_DATA: WritingData = {
  outline: { topic: "", thesis: "", essayType: "Argumentative essay", sections: [] },
  thesis: { text: "", prompt: "", feedback: null, mock: false, checkedAt: null },
  paragraph: { text: "", feedback: null, mock: false, checkedAt: null },
  grammar: { text: "", feedback: null, mock: false, checkedAt: null },
  paraphrase: { source: "", paraphrase: "", hasCitation: false, result: null, mock: false, checkedAt: null },
  citations: [],
  lastSource: null,
};

const TABS: { id: WritingTab; label: string; icon: React.ReactNode }[] = [
  { id: "outline", label: "Outline", icon: <ListTree className="h-3.5 w-3.5" /> },
  { id: "thesis", label: "Thesis", icon: <Lightbulb className="h-3.5 w-3.5" /> },
  { id: "paragraph", label: "Paragraphs", icon: <FileText className="h-3.5 w-3.5" /> },
  { id: "citations", label: "Citations", icon: <BookMarked className="h-3.5 w-3.5" /> },
  { id: "paraphrase", label: "Paraphrase check", icon: <Scale className="h-3.5 w-3.5" /> },
  { id: "grammar", label: "Grammar", icon: <ClipboardCheck className="h-3.5 w-3.5" /> },
];

const ESSAY_TYPES = ["Argumentative essay", "Analytical essay", "Compare & contrast", "Research paper", "Persuasive essay", "Reflective essay", "Lab report", "Literature review", "Other"];
const STYLES: Style[] = ["MLA", "APA", "Chicago", "IEEE"];
const SOURCE_TYPES: { value: CitationSource["type"]; label: string }[] = [
  { value: "journal", label: "Journal article" },
  { value: "book", label: "Book" },
  { value: "chapter", label: "Book chapter" },
  { value: "website", label: "Website" },
];

function normalizeData(raw: unknown): WritingData {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<WritingData>;
  const outline = { ...EMPTY_DATA.outline, ...(value.outline ?? {}) };
  return {
    outline: {
      ...outline,
      sections: Array.isArray(outline.sections)
        ? outline.sections.map((section) => ({ id: section.id || uid("sec"), heading: String(section.heading ?? ""), points: Array.isArray(section.points) ? section.points.map(String) : [] }))
        : [],
    },
    thesis: { ...EMPTY_DATA.thesis, ...(value.thesis ?? {}) },
    paragraph: { ...EMPTY_DATA.paragraph, ...(value.paragraph ?? {}) },
    grammar: { ...EMPTY_DATA.grammar, ...(value.grammar ?? {}) },
    paraphrase: { ...EMPTY_DATA.paraphrase, ...(value.paraphrase ?? {}) },
    citations: Array.isArray(value.citations) ? value.citations.filter((item) => item && item.source) : [],
    lastSource: value.lastSource && typeof value.lastSource === "object" ? (value.lastSource as CitationSource) : null,
  };
}

async function runTask<T>(task: string, payload: Record<string, unknown>): Promise<{ result: T; mock: boolean }> {
  const response = await api<{ result: T; mock?: boolean }>("/api/ai/task", { method: "POST", body: { task, payload }, queue: false, cache: false });
  return { result: response.result, mock: Boolean(response.mock) };
}

/* ----------------------------- Small parts --------------------------- */

function SaveStatus({ status, error, onRetry }: { status: "saved" | "dirty" | "saving" | "error"; error?: string; onRetry?: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold" role="status" aria-live="polite">
      {status === "saving" ? (
        <><Loader2 className="h-3 w-3 animate-spin text-muted" aria-hidden="true" /> <span className="text-muted">Saving…</span></>
      ) : status === "saved" ? (
        <><Check className="h-3 w-3 text-success" aria-hidden="true" /> <span className="text-muted">Saved to your notebook</span></>
      ) : status === "dirty" ? (
        <><span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" /> <span className="text-muted">Unsaved changes</span></>
      ) : (
        <><AlertTriangle className="h-3 w-3 text-danger" aria-hidden="true" /> <span className="text-danger">{error || "Could not save."}</span>{onRetry && <button type="button" className="link" onClick={onRetry}>Retry</button>}</>
      )}
    </span>
  );
}

function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const { toast } = useApp();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast("Copied to clipboard.", "success");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast("Could not copy automatically. Select the text and copy it.", "info");
    }
  };
  return (
    <Button variant="secondary" size="sm" onClick={copy} disabled={!text.trim()} icon={copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />} className={className}>
      {copied ? "Copied" : label}
    </Button>
  );
}

const ISSUE_TYPE_LABELS: Record<string, string> = {
  grammar: "Grammar",
  clarity: "Clarity",
  unclear_argument: "Unclear argument",
  weak_transition: "Weak transition",
  coherence: "Weak transition",
  thesis: "Thesis",
};

function FeedbackView({ feedback, heading = "Feedback" }: { feedback: WritingFeedback; heading?: string }) {
  const issues = feedback.issues ?? [];
  const strengths = feedback.strengths ?? [];
  const questions = feedback.questions ?? [];
  return (
    <div className="animate-fade-up">
      <div className="flex items-start gap-3 rounded-2xl bg-lemon/50 p-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#12151f] text-[#ffe45c]"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
        <div className="min-w-0">
          <p className="section-label !text-[#12151f]/60">{heading}</p>
          <p className="mt-1 text-sm font-semibold leading-relaxed text-[#12151f]">{feedback.summary}</p>
        </div>
      </div>

      {strengths.length > 0 && (
        <div className="mt-4">
          <p className="section-label mb-2">What’s working</p>
          <ul className="space-y-1.5">
            {strengths.map((item, index) => (
              <li key={index} className="flex items-start gap-2 rounded-xl border border-success/20 bg-success/[0.06] px-3.5 py-2.5 text-sm leading-relaxed text-ink">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" /> {item}
              </li>
            ))}
          </ul>
        </div>
      )}

      {issues.length > 0 && (
        <div className="mt-4">
          <p className="section-label mb-2">{issues.length} {issues.length === 1 ? "place" : "places"} to look at</p>
          <ol className="space-y-3">
            {issues.map((issue, index) => (
              <li key={index} className="rounded-2xl border border-line bg-paper/50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-coral/20 text-[11px] font-bold text-ink">{index + 1}</span>
                  <Pill tone={issue.type === "grammar" ? "danger" : issue.type === "clarity" || issue.type === "weak_transition" || issue.type === "coherence" ? "lemon" : "primary"}>{ISSUE_TYPE_LABELS[issue.type] ?? issue.type.replace(/_/g, " ")}</Pill>
                </div>
                {issue.excerpt && <blockquote className="mt-2.5 border-l-[3px] border-primary/40 bg-surface px-3 py-2 text-sm italic leading-relaxed text-ink/80">“{issue.excerpt}”</blockquote>}
                <p className="mt-2.5 text-sm leading-relaxed text-ink">{issue.explanation}</p>
                {issue.question && (
                  <p className="mt-2 flex items-start gap-2 rounded-xl bg-primary/[0.06] px-3 py-2 text-sm leading-relaxed text-ink">
                    <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <span><strong className="font-semibold">Ask yourself:</strong> {issue.question}</span>
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {questions.length > 0 && (
        <div className="mt-4">
          <p className="section-label mb-2">Questions to push your thinking</p>
          <ul className="space-y-1.5">
            {questions.map((question, index) => (
              <li key={index} className="flex items-start gap-2 text-sm leading-relaxed text-ink">
                <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> {question}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!issues.length && !questions.length && strengths.length === 0 && (
        <p className="mt-3 text-sm leading-relaxed text-muted">No specific suggestions came back. Try adding a little more text, or ask the writing coach in the AI buddy for a second opinion.</p>
      )}

      {feedback.disclaimer && (
        <p className="mt-4 rounded-xl border border-dashed border-line bg-paper/60 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
          {feedback.disclaimer} The coach asks questions and points to places to revise; it does not rewrite your work. You stay the author.
        </p>
      )}
    </div>
  );
}

/* =============================== PAGE ================================ */

export default function WritingPage() {
  useDocumentTitle("Writing");
  const { toast } = useApp();
  const { data, loading, error, reload } = useApi<{ data: unknown; updatedAt: string | null }>("/api/state/writing");
  const [tab, setTab] = useState<WritingTab>("outline");
  const [state, setState] = useState<WritingData>(EMPTY_DATA);
  const [saveStatus, setSaveStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState("");
  const loadedRef = useRef(false);
  const stateRef = useRef(state);
  const saveTimer = useRef<number | undefined>(undefined);
  const dirtyRef = useRef(false);
  stateRef.current = state;
  dirtyRef.current = saveStatus === "dirty" || saveStatus === "saving" || saveStatus === "error";

  useEffect(() => {
    if (loading || loadedRef.current) return;
    loadedRef.current = true;
    setState(normalizeData(data?.data));
    setSaveStatus("saved");
  }, [data, loading]);

  const saveNow = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    setSaveStatus("saving");
    setSaveError("");
    try {
      const result = await api<{ queued?: boolean; offline?: boolean }>("/api/state/writing", { method: "PUT", body: { data: stateRef.current } });
      setSaveStatus("saved");
      if (result?.queued) setSaveError("");
    } catch (err) {
      const message = errorMessage(err);
      setSaveError(message || "Could not save.");
      setSaveStatus("error");
    }
  }, []);

  const update = useCallback((updater: (current: WritingData) => WritingData) => {
    setState((current) => {
      const next = updater(current);
      stateRef.current = next;
      return next;
    });
    setSaveStatus("dirty");
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { void saveNow(); }, 900);
  }, [saveNow]);

  useEffect(() => {
    const onUnload = () => { if (dirtyRef.current) void saveNow(); };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.clearTimeout(saveTimer.current);
      if (dirtyRef.current) {
        void api("/api/state/writing", { method: "PUT", body: { data: stateRef.current }, queue: true }).catch(() => {});
      }
    };
  }, [saveNow]);

  if (loading && !loadedRef.current) {
    return (
      <div>
        <div className="skeleton h-4 w-24" /><div className="skeleton mt-3 h-12 w-72" /><div className="skeleton mt-3 h-4 w-96 max-w-full" />
        <LoadingState rows={3} label="Opening your writing desk" className="mt-6" />
      </div>
    );
  }
  if (error && !loadedRef.current) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Writing desk" description="Plan, get feedback, and cite sources without giving up your own voice." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Writing desk."
        description="Build an outline, test a thesis, and get feedback that asks questions instead of rewriting your work. Check citations in four styles and make sure your paraphrase is really yours."
        actions={<SaveStatus status={saveStatus} error={saveError} onRetry={() => void saveNow()} />}
      />

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Writing tools" />
      </div>

      {tab === "outline" && <OutlinePanel state={state} update={update} />}
      {tab === "thesis" && <ThesisPanel state={state} update={update} />}
      {tab === "paragraph" && <ParagraphPanel state={state} update={update} />}
      {tab === "citations" && <CitationsPanel state={state} update={update} />}
      {tab === "paraphrase" && <ParaphrasePanel state={state} update={update} />}
      {tab === "grammar" && <GrammarPanel state={state} update={update} />}

      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5"><Info className="h-3.5 w-3.5" aria-hidden="true" /> Writing tools never submit or send anything for you.</span>
        <Link to="/ai" className="link inline-flex items-center gap-1">Want a back-and-forth? Open the writing coach <ArrowRight className="h-3 w-3" /></Link>
      </div>
    </div>
  );
}

/* ============================== OUTLINE ============================== */

function outlineToMarkdown(outline: WritingData["outline"]): string {
  const lines: string[] = [];
  if (outline.topic.trim()) lines.push(`# ${outline.topic.trim()}`, "");
  if (outline.thesis.trim()) lines.push(`**Thesis:** ${outline.thesis.trim()}`, "");
  outline.sections.forEach((section, index) => {
    lines.push(`## ${index + 1}. ${section.heading || "Untitled section"}`);
    section.points.forEach((point) => lines.push(`- ${point}`));
    lines.push("");
  });
  return lines.join("\n").trim() || "Empty outline";
}

function OutlinePanel({ state, update }: { state: WritingData; update: (updater: (current: WritingData) => WritingData) => void }) {
  const { toast } = useApp();
  const outline = state.outline;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmReplace, setConfirmReplace] = useState<{ sections: OutlineSection[]; mock: boolean } | null>(null);

  const patchOutline = (patch: Partial<WritingData["outline"]>) => update((current) => ({ ...current, outline: { ...current.outline, ...patch } }));

  const addSection = () => patchOutline({ sections: [...outline.sections, { id: uid("sec"), heading: "", points: [] }] });
  const updateSection = (id: string, patch: Partial<OutlineSection>) => patchOutline({ sections: outline.sections.map((section) => (section.id === id ? { ...section, ...patch } : section)) });
  const removeSection = (id: string) => patchOutline({ sections: outline.sections.filter((section) => section.id !== id) });
  const moveSection = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= outline.sections.length) return;
    const next = [...outline.sections];
    [next[index], next[target]] = [next[target], next[index]];
    patchOutline({ sections: next });
  };

  const generate = async () => {
    const text = `${outline.topic.trim()}\n\n${outline.thesis.trim()}\n\nThis is a ${outline.essayType.toLowerCase()}.`;
    if (outline.topic.trim().length < 3 && outline.thesis.trim().length < 10) {
      setError("Add a topic or a draft thesis first so the outline has something to work from.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const { result, mock } = await runTask<{ sections?: { heading?: string; points?: string[] }[] }>("outline", { text });
      const sections: OutlineSection[] = (result.sections ?? []).map((section) => ({
        id: uid("sec"), heading: String(section.heading ?? "Section"), points: Array.isArray(section.points) ? section.points.map(String) : [],
      }));
      if (sections.length === 0) {
        setError("No outline came back. Add a few more details and try again.");
        return;
      }
      if (outline.sections.length > 0) setConfirmReplace({ sections, mock });
      else {
        patchOutline({ sections });
        toast(mock ? "Draft outline created with mock AI. Edit it freely." : "Draft outline created. Edit it freely.", "success");
      }
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  const submitReplace = () => {
    if (!confirmReplace) return;
    patchOutline({ sections: confirmReplace.sections });
    setConfirmReplace(null);
    toast(confirmReplace.mock ? "New draft outline created with mock AI." : "New draft outline created.", "success");
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Start with the big picture</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Write what the essay is about and the claim it makes. A strong outline gives every paragraph one job.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Essay topic" htmlFor="outline-topic" className="sm:col-span-2">
              <Input id="outline-topic" value={outline.topic} onChange={(event) => patchOutline({ topic: event.target.value })} placeholder="e.g. How social media affects sleep in college students" maxLength={240} />
            </Field>
            <Field label="Working thesis" htmlFor="outline-thesis" hint="You can sharpen it later in the Thesis tab." optional>
              <Textarea id="outline-thesis" value={outline.thesis} onChange={(event) => patchOutline({ thesis: event.target.value })} placeholder="Although social media keeps students connected, late-night scrolling shortens sleep because it delays bedtime and keeps the brain alert." className="min-h-[84px]" maxLength={1200} />
            </Field>
            <div className="space-y-4">
              <Field label="Type of writing" htmlFor="outline-type">
                <Select id="outline-type" value={outline.essayType} onChange={(event) => patchOutline({ essayType: event.target.value })}>
                  {ESSAY_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
                </Select>
              </Field>
              <Button variant="secondary" className="w-full" loading={busy} onClick={() => void generate()} icon={!busy ? <Wand2 className="h-4 w-4 text-primary" /> : undefined}>
                Suggest a draft outline
              </Button>
              <p className="text-[11px] leading-relaxed text-muted">AI drafts are starting points. Check that every point actually supports your claim, and make it your own.</p>
            </div>
          </div>
          {error && <InlineNotice tone="danger" className="mt-4">{error}</InlineNotice>}
        </Card>

        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Your outline</h2>
              <p className="mt-1 text-xs text-muted">One section per paragraph. Each point should be evidence, an example, or a step in the argument.</p>
            </div>
            <Button variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addSection}>Add section</Button>
          </div>

          {outline.sections.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/50 px-5 py-9 text-center">
              <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-surface text-primary"><ListTree className="h-5 w-5" aria-hidden="true" /></span>
              <p className="text-sm font-bold text-ink">No sections yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Add a section by hand, or let mock AI suggest a starting structure above. Either way, you decide the final shape.</p>
            </div>
          ) : (
            <ol className="mt-4 space-y-3">
              {outline.sections.map((section, index) => (
                <li key={section.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                  <div className="flex items-start gap-2">
                    <span className="mt-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-ink">{index + 1}</span>
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`sec-heading-${section.id}`} className="sr-only">Section {index + 1} heading</label>
                      <Input id={`sec-heading-${section.id}`} value={section.heading} onChange={(event) => updateSection(section.id, { heading: event.target.value })} placeholder="Section heading, e.g. Evidence: sleep and blue light" maxLength={160} className="font-semibold" />
                      <label htmlFor={`sec-points-${section.id}`} className="sr-only">Section {index + 1} points, one per line</label>
                      <Textarea
                        id={`sec-points-${section.id}`}
                        value={section.points.join("\n")}
                        onChange={(event) => updateSection(section.id, { points: event.target.value.split("\n").map((line) => line.replace(/^[-•]\s*/, "")) })}
                        placeholder={"One point per line\nEx: Bedtime procrastination study (2024)\nEx: Compare with reading on paper before bed"}
                        className="mt-2 min-h-[84px] bg-surface text-sm"
                        rows={Math.max(2, section.points.length + 1)}
                      />
                    </div>
                    <div className="flex shrink-0 flex-col gap-1">
                      <button type="button" className="btn-icon h-7 w-7" aria-label={`Move section ${index + 1} up`} disabled={index === 0} onClick={() => moveSection(index, -1)} title="Move up"><ArrowRight className="h-3.5 w-3.5 -rotate-90" /></button>
                      <button type="button" className="btn-icon h-7 w-7" aria-label={`Move section ${index + 1} down`} disabled={index === outline.sections.length - 1} onClick={() => moveSection(index, 1)} title="Move down"><ArrowRight className="h-3.5 w-3.5 rotate-90" /></button>
                      <button type="button" className="btn-icon h-7 w-7 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete section ${index + 1}`} onClick={() => removeSection(section.id)} title="Delete section"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>

      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">Export your outline</p>
          <p className="mt-2 text-xs leading-relaxed text-muted">Paste it into your draft or share it with a study partner.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton text={outlineToMarkdown(outline)} label="Copy as Markdown" />
            <Button variant="secondary" size="sm" icon={<Download className="h-3.5 w-3.5" />} disabled={outline.sections.length === 0} onClick={() => { downloadBlob(`${(outline.topic || "essay").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "essay"}-outline.md`, outlineToMarkdown(outline), "text/markdown;charset=utf-8"); toast("Outline downloaded.", "success"); }}>Download .md</Button>
          </div>
        </Card>
        <Card className="p-5">
          <p className="section-label">Quick outline check</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Every body paragraph has one clear job.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Each point is evidence or an example, not a repeated opinion.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> There is at least one counterpoint or limitation you answer.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> The conclusion section says what changes if your thesis is right.</li>
          </ul>
        </Card>
      </aside>

      <ConfirmDialog open={Boolean(confirmReplace)} onClose={() => setConfirmReplace(null)} onConfirm={submitReplace} title="Replace your current outline?" confirmLabel="Use the new outline" tone="primary">
        <p>You already have {outline.sections.length} section{outline.sections.length === 1 ? "" : "s"}. Using the new draft will replace them. You can still edit every part afterward.</p>
      </ConfirmDialog>
    </div>
  );
}

/* =============================== THESIS ============================== */

function ThesisPanel({ state, update }: { state: WritingData; update: (updater: (current: WritingData) => WritingData) => void }) {
  const { toast } = useApp();
  const thesis = state.thesis;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const patch = (value: Partial<WritingData["thesis"]>) => update((current) => ({ ...current, thesis: { ...current.thesis, ...value } }));

  const check = async () => {
    const text = thesis.text.trim();
    if (text.length < 8) { setError("Write a full thesis sentence first (at least a few words)."); return; }
    setError("");
    setBusy(true);
    try {
      const { result, mock } = await runTask<WritingFeedback>("writing_feedback", { text, kind: "thesis", prompt: thesis.prompt });
      patch({ feedback: result, mock, checkedAt: new Date().toISOString() });
      toast(mock ? "Mock feedback ready. Treat it as a first pass." : "Feedback ready.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-7">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Test your thesis</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">A good thesis makes a claim someone could disagree with and signals why it matters. The coach asks questions to help you sharpen it; it won’t write it for you.</p>
          <div className="mt-4 space-y-4">
            <Field label="Assignment prompt (optional)" htmlFor="thesis-prompt" hint="Paste the question or task so the feedback can check whether your thesis answers it.">
              <Textarea id="thesis-prompt" value={thesis.prompt} onChange={(event) => patch({ prompt: event.target.value })} placeholder="e.g. Discuss whether universities should ban laptops in lectures." className="min-h-[70px]" maxLength={1500} />
            </Field>
            <Field label="Your thesis" htmlFor="thesis-text">
              <Textarea id="thesis-text" value={thesis.text} onChange={(event) => patch({ text: event.target.value })} placeholder="Although laptops help students take faster notes, banning them in lectures improves learning because handwritten notes force students to summarize ideas." className="min-h-[110px] text-[15px]" maxLength={1200} />
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted">
                <span>{(thesis.text.match(/\b[\w'-]+\b/g) ?? []).length} words · one or two sentences is usually enough</span>
                <span>{thesis.text.length}/1200</span>
              </div>
            </Field>
            {error && <InlineNotice tone="danger">{error}</InlineNotice>}
            <div className="flex flex-wrap gap-2">
              <Button loading={busy} onClick={() => void check()} icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>Get thesis feedback</Button>
              {(thesis.text || thesis.feedback) && <Button variant="ghost" onClick={() => patch({ text: "", prompt: "", feedback: null, checkedAt: null })} icon={<RefreshCw className="h-4 w-4" />}>Start over</Button>}
            </div>
          </div>
        </Card>

        {thesis.feedback && (
          <Card className="p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-ink">Thesis feedback</h2>
              <div className="flex items-center gap-2">
                {thesis.mock && <Pill tone="lemon">Mock AI</Pill>}
                {thesis.checkedAt && <span className="text-[11px] text-muted">{timeAgo(thesis.checkedAt)}</span>}
              </div>
            </div>
            <FeedbackView feedback={thesis.feedback} heading="Summary" />
            <p className="mt-4 rounded-xl bg-paper px-3.5 py-2.5 text-xs leading-relaxed text-muted">Revision is yours to do: pick one issue above, rewrite only that part, then run the check again.</p>
          </Card>
        )}
      </div>

      <aside className="space-y-4 lg:col-span-5">
        <Card className="p-5">
          <p className="section-label">Recipe for a strong thesis</p>
          <div className="mt-3 space-y-2.5 text-sm leading-relaxed">
            {[
              { step: "1", title: "Claim", body: "Something a reasonable person could push back on. Not just a fact or a topic." },
              { step: "2", title: "Because", body: "Give the reason behind the claim. “Because”, “although”, or “by doing X” can hold it together." },
              { step: "3", title: "So what", body: "Show what follows: why the reader should care, or what changes if you are right." },
            ].map((item) => (
              <div key={item.step} className="flex gap-3 rounded-xl border border-line bg-paper/40 px-3.5 py-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink font-display text-base text-paper">{item.step}</span>
                <div><p className="text-sm font-bold text-ink">{item.title}</p><p className="mt-0.5 text-xs leading-relaxed text-muted">{item.body}</p></div>
              </div>
            ))}
          </div>
        </Card>
        <Card className="p-5">
          <p className="section-label">Watch for these</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li>• A summary instead of an argument: “This essay will discuss…”</li>
            <li>• A question instead of an answer.</li>
            <li>• A list of three topics with no connection between them.</li>
            <li>• A claim so broad that no one could disagree (“Education is important”).</li>
          </ul>
        </Card>
      </aside>
    </div>
  );
}

/* ============================= PARAGRAPHS ============================ */

function ParagraphPanel({ state, update }: { state: WritingData; update: (updater: (current: WritingData) => WritingData) => void }) {
  const { toast } = useApp();
  const paragraph = state.paragraph;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const patch = (value: Partial<WritingData["paragraph"]>) => update((current) => ({ ...current, paragraph: { ...current.paragraph, ...value } }));
  const paragraphs = paragraph.text.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean);
  const wordCount = (paragraph.text.match(/\b[\w'-]+\b/g) ?? []).length;

  const check = async () => {
    const text = paragraph.text.trim();
    if (text.length < 20) { setError("Paste or write at least a few sentences so the feedback has something to work with."); return; }
    setError("");
    setBusy(true);
    try {
      const { result, mock } = await runTask<WritingFeedback>("writing_feedback", { text, kind: "paragraph" });
      patch({ feedback: result, mock, checkedAt: new Date().toISOString() });
      toast("Paragraph feedback ready.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-7">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Flag unclear arguments and weak transitions</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Paste one paragraph or several. Separate paragraphs with a blank line. Feedback mode labels unclear arguments, weak transitions, vague wording, and grammar with a question for each — it points to specific sentences and does not rewrite your work.</p>
          <div className="mt-4">
            <label htmlFor="paragraph-text" className="sr-only">Your paragraph or draft</label>
            <Textarea id="paragraph-text" value={paragraph.text} onChange={(event) => patch({ text: event.target.value })} placeholder="Paste a paragraph here. Example: Social media is really good for staying in touch, but it can also affect sleep. Many students use their phones late at night because there is always something new to look at." className="min-h-[220px] text-[15px] leading-relaxed" maxLength={20000} />
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
              <span>{paragraphs.length} paragraph{paragraphs.length === 1 ? "" : "s"} · {wordCount} words</span>
              <span>{paragraph.text.length.toLocaleString()}/20,000 characters</span>
            </div>
          </div>
          {error && <InlineNotice tone="danger" className="mt-4">{error}</InlineNotice>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button loading={busy} onClick={() => void check()} icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>Get writing feedback</Button>
            {(paragraph.text || paragraph.feedback) && <Button variant="ghost" onClick={() => patch({ text: "", feedback: null, checkedAt: null })} icon={<RefreshCw className="h-4 w-4" />}>Clear</Button>}
          </div>
        </Card>

        {paragraph.feedback && (
          <Card className="p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-ink">Writing feedback</h2>
              <div className="flex items-center gap-2">
                {paragraph.mock && <Pill tone="lemon">Mock AI</Pill>}
                {paragraph.checkedAt && <span className="text-[11px] text-muted">{timeAgo(paragraph.checkedAt)}</span>}
              </div>
            </div>
            {paragraphs.length > 1 && (
              <p className="mb-3 rounded-xl bg-paper px-3.5 py-2 text-xs leading-relaxed text-muted">You pasted {paragraphs.length} paragraphs. The feedback below covers the whole draft as one piece; for closer help, run each paragraph on its own.</p>
            )}
            <FeedbackView feedback={paragraph.feedback} heading="Overall read" />
          </Card>
        )}
      </div>

      <aside className="space-y-4 lg:col-span-5">
        <Card className="p-5">
          <p className="section-label">Your draft at a glance</p>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-paper px-2 py-3"><p className="font-display text-3xl leading-none text-ink">{paragraphs.length}</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Paragraphs</p></div>
            <div className="rounded-xl bg-paper px-2 py-3"><p className="font-display text-3xl leading-none text-ink">{wordCount}</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Words</p></div>
            <div className="rounded-xl bg-paper px-2 py-3"><p className="font-display text-3xl leading-none text-ink">{paragraphs.length ? Math.round(wordCount / paragraphs.length) : 0}</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Avg / para</p></div>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">A useful paragraph usually does one job: make a point, give evidence, explain how the evidence supports the point, and close the loop.</p>
        </Card>
        <Card className="p-5">
          <p className="section-label">Feedback mode looks for</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li><strong className="font-semibold text-ink">Unclear arguments:</strong> claims with no reason or evidence nearby. You get a question that shows what a skeptical reader needs.</li>
            <li><strong className="font-semibold text-ink">Weak transitions:</strong> add-on links like “Also” or “Another thing” that do not show how ideas connect.</li>
            <li><strong className="font-semibold text-ink">Clarity and grammar:</strong> vague words, overloaded sentences, and common slips.</li>
          </ul>
          <p className="mt-2.5 rounded-xl bg-paper px-3 py-2 text-[11px] leading-relaxed text-muted">Suggestions are questions and notes, not a rewritten draft. You stay the author.</p>
        </Card>
        <Card className="p-5">
          <p className="section-label">Reverse outline trick</p>
          <p className="mt-2 text-xs leading-relaxed text-muted">Read each paragraph and write one sentence next to it: “This paragraph says ___.” If you can’t, the paragraph may be doing too many jobs. If two paragraphs say the same thing, combine them.</p>
          {paragraphs.length > 0 && (
            <ol className="mt-3 space-y-2">
              {paragraphs.slice(0, 6).map((para, index) => (
                <li key={index} className="rounded-xl border border-line bg-paper/40 px-3 py-2 text-xs leading-relaxed text-muted">
                  <span className="font-bold text-ink">¶{index + 1}.</span> {para.split(/\s+/).slice(0, 12).join(" ")}{para.split(/\s+/).length > 12 ? "…" : ""}
                </li>
              ))}
              {paragraphs.length > 6 && <li className="text-xs text-muted">+ {paragraphs.length - 6} more paragraph{paragraphs.length - 6 === 1 ? "" : "s"}</li>}
            </ol>
          )}
        </Card>
        <div className="rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-3 text-xs leading-relaxed text-muted">
          Working on grammar only? Open the <span className="font-semibold text-ink">Grammar</span> tab from the row above for explanations and quick fixes.
        </div>
      </aside>
    </div>
  );
}

/* ============================= CITATIONS ============================= */

function authorsToText(authors: CitationSource["authors"]): string {
  return (authors ?? []).map((author) => (author.given ? `${author.family}, ${author.given}` : author.family)).join("; ");
}

function textToAuthors(text: string): CitationSource["authors"] {
  return text
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [family, ...given] = part.split(",").map((piece) => piece.trim());
      return { family: family || "Unknown", ...(given.join(", ") ? { given: given.join(", ") } : {}) };
    });
}

function modernDateIso(): string {
  return isoDate(new Date());
}

function CitationsPanel({ state, update }: { state: WritingData; update: (updater: (current: WritingData) => WritingData) => void }) {
  const { toast } = useApp();
  const source = state.lastSource ?? EMPTY_SOURCE;
  const [lookupMode, setLookupMode] = useState<"doi" | "isbn" | "url">("doi");
  const [lookupValue, setLookupValue] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [lookupInfo, setLookupInfo] = useState<{ cached?: boolean; offline?: boolean; warning?: string; cachedAt?: string | null } | null>(null);
  const [authorsDraft, setAuthorsDraft] = useState(authorsToText(source.authors));
  const [authorsFocused, setAuthorsFocused] = useState(false);

  useEffect(() => {
    if (!authorsFocused) setAuthorsDraft(authorsToText(source.authors));
  }, [source.authors, authorsFocused]);

  const setSource = (next: CitationSource) => update((current) => ({ ...current, lastSource: next }));
  const patchSource = (patch: Partial<CitationSource>) => update((current) => ({ ...current, lastSource: { ...(current.lastSource ?? EMPTY_SOURCE), ...patch } }));

  const checklist = useMemo(() => citationChecklist(source), [source]);
  const formatted = useMemo(() => {
    const out: Record<Style, string> = { MLA: "", APA: "", Chicago: "", IEEE: "" };
    STYLES.forEach((style) => { try { out[style] = formatCitation(source, style); } catch { out[style] = ""; } });
    return out;
  }, [source]);

  const lookup = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = lookupValue.trim();
    if (!value) { setLookupError(`Enter a ${lookupMode === "doi" ? "DOI" : lookupMode === "isbn" ? "ISBN" : "website URL"} first.`); return; }
    setLookupError("");
    setLookupInfo(null);

    if (lookupMode === "url") {
      let url = value;
      if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
      try {
        const parsed = new URL(url);
        const host = parsed.hostname.replace(/^www\./, "");
        const siteName = host.split(".").slice(0, -1).join(" ").split(/[-_]/).map((word) => word ? word[0].toUpperCase() + word.slice(1) : word).join(" ") || host;
        setSource({ type: "website", authors: [], title: "", containerTitle: siteName, url, accessed: modernDateIso(), year: "" });
        setLookupValue("");
        toast("Website address added. Fill in the title, author, and date below.", "success");
      } catch {
        setLookupError("That does not look like a valid web address. Try https://example.com/page.");
      }
      return;
    }
    if (lookupMode === "isbn" && !/^(?:\d{9}[\dXx]|\d{13})$/.test(value.replace(/[-\s]/g, ""))) {
      setLookupError("An ISBN has 10 or 13 digits. Check the number on the back cover or copyright page.");
      return;
    }
    setLookupBusy(true);
    try {
      const query = lookupMode === "doi" ? `doi=${encodeURIComponent(value)}` : `isbn=${encodeURIComponent(value.replace(/[-\s]/g, ""))}`;
      const response = await api<{ source: CitationSource; cached: boolean; offline: boolean; cachedAt: string | null; warning?: string }>(`/api/citations/lookup?${query}`, { cache: false, queue: false });
      setSource(response.source);
      setLookupInfo({ cached: response.cached, offline: response.offline, warning: response.warning, cachedAt: response.cachedAt });
      setLookupValue("");
      toast(response.cached ? (response.offline ? "Lookup service is offline. Loaded the last saved copy." : "Loaded cached metadata.") : "Metadata found. Check every field before you cite it.", response.offline ? "info" : "success");
    } catch (err) {
      const message = errorMessage(err);
      setLookupError(message || "Lookup failed. You can enter the details by hand below.");
    } finally {
      setLookupBusy(false);
    }
  };

  const saveCitation = () => {
    const label = source.title?.trim() || "Untitled source";
    const entry: SavedCitation = { id: uid("cit"), source: JSON.parse(JSON.stringify(source)) as CitationSource, label, savedAt: new Date().toISOString() };
    update((current) => ({ ...current, citations: [entry, ...current.citations].slice(0, 40) }));
    toast("Citation saved to this page.", "success");
  };

  const copyAll = async () => {
    const text = STYLES.map((style) => `${style}\n${formatted[style] || "—"}`).join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      toast("All four formats copied. Use only the style your assignment requires.", "success");
    } catch {
      toast("Could not copy automatically. Select the text and copy it.", "info");
    }
  };

  const startManual = (type: CitationSource["type"]) => {
    setSource({ type, authors: [], title: "", accessed: type === "website" ? modernDateIso() : undefined, year: "" });
    setLookupInfo(null);
    setLookupError("");
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-7">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Find a source</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Look up a DOI or ISBN from public metadata services, or turn any web address into a website citation. You can edit every field below.</p>

          <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Lookup type">
            {([{ id: "doi", label: "DOI" }, { id: "isbn", label: "ISBN" }, { id: "url", label: "Website URL" }] as const).map((item) => (
              <button key={item.id} type="button" role="radio" aria-checked={lookupMode === item.id} onClick={() => { setLookupMode(item.id); setLookupError(""); }} className={cn("rounded-full border px-3.5 py-2 text-xs font-bold transition", lookupMode === item.id ? "border-ink bg-ink text-paper" : "border-line bg-surface text-muted hover:border-primary/40 hover:text-ink")}>
                {item.label}
              </button>
            ))}
          </div>

          <form onSubmit={lookup} className="mt-3 flex flex-col gap-2 sm:flex-row" noValidate>
            <div className="min-w-0 flex-1">
              <label htmlFor="citation-lookup" className="sr-only">{lookupMode === "doi" ? "DOI" : lookupMode === "isbn" ? "ISBN" : "Website URL"}</label>
              <Input id="citation-lookup" value={lookupValue} onChange={(event) => { setLookupValue(event.target.value); setLookupError(""); }} placeholder={lookupMode === "doi" ? "e.g. 10.1038/nature14539" : lookupMode === "isbn" ? "e.g. 9780262033848" : "e.g. https://www.example.edu/sleep-study"} invalid={Boolean(lookupError)} autoComplete="off" />
            </div>
            <Button type="submit" loading={lookupBusy} icon={!lookupBusy ? (lookupMode === "url" ? <Plus className="h-4 w-4" /> : <Search className="h-4 w-4" />) : undefined}>
              {lookupMode === "url" ? "Use this URL" : "Look up"}
            </Button>
          </form>
          {lookupError && <InlineNotice tone="danger" className="mt-3">{lookupError}</InlineNotice>}
          {lookupInfo?.warning && <InlineNotice tone="warning" className="mt-3">{lookupInfo.warning}{lookupInfo.cachedAt ? ` Saved copy from ${formatDateLong(lookupInfo.cachedAt)}.` : ""}</InlineNotice>}
          {lookupInfo && !lookupInfo.warning && lookupInfo.cached && <InlineNotice tone="info" className="mt-3">Showing cached metadata{lookupInfo.cachedAt ? ` from ${formatDateLong(lookupInfo.cachedAt)}` : ""}. Check it against the source.</InlineNotice>}
          <p className="mt-3 text-[11px] leading-relaxed text-muted">Metadata comes from Crossref (DOI) and Open Library (ISBN). Public records are sometimes incomplete or wrong, so check the title, authors, year, and pages against your copy before submitting.</p>
        </Card>

        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Source details</h2>
              <p className="mt-1 text-xs text-muted">Edit any field. All four citation styles update as you type.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => startManual("website")} className="btn-secondary btn-sm">Blank website</button>
              <button type="button" onClick={() => startManual("journal")} className="btn-secondary btn-sm">Blank article</button>
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Source type" htmlFor="cite-type">
              <Select id="cite-type" value={source.type} onChange={(event) => patchSource({ type: event.target.value as CitationSource["type"] })}>
                {SOURCE_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </Select>
            </Field>
            <Field label="Title" htmlFor="cite-title" error={checklist.missing.includes("Title") ? "Missing — required for every style." : undefined}>
              <Input id="cite-title" value={source.title ?? ""} onChange={(event) => patchSource({ title: event.target.value })} placeholder="Title of the article, book, chapter, or page" invalid={checklist.missing.includes("Title")} />
            </Field>
            <Field label="Authors" htmlFor="cite-authors" className="sm:col-span-2" hint="One per line or separated by semicolons, as Family, Given. Example: Smith, Jordan; Patel, Maya" error={checklist.missing.includes("Author") ? "Missing — add at least one author, or check the style rule for no author." : undefined}>
              <Input
                id="cite-authors"
                value={authorsDraft}
                onFocus={() => setAuthorsFocused(true)}
                onBlur={() => { setAuthorsFocused(false); patchSource({ authors: textToAuthors(authorsDraft) }); }}
                onChange={(event) => { setAuthorsDraft(event.target.value); patchSource({ authors: textToAuthors(event.target.value) }); }}
                placeholder="Smith, Jordan; Patel, Maya"
                invalid={checklist.missing.includes("Author")}
              />
            </Field>
            <Field label="Year" htmlFor="cite-year" error={checklist.missing.includes("Year") ? "Missing — used in every style (n.d. if truly no date)." : undefined}>
              <Input id="cite-year" value={source.year ?? ""} onChange={(event) => patchSource({ year: event.target.value.replace(/[^\d]/g, "").slice(0, 4) })} placeholder="2024" inputMode="numeric" invalid={checklist.missing.includes("Year")} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Month" htmlFor="cite-month" optional><Input id="cite-month" value={source.month ?? ""} onChange={(event) => patchSource({ month: event.target.value })} placeholder="3 or March" /></Field>
              <Field label="Day" htmlFor="cite-day" optional><Input id="cite-day" value={source.day ?? ""} onChange={(event) => patchSource({ day: event.target.value.replace(/[^\d]/g, "").slice(0, 2) })} placeholder="14" inputMode="numeric" /></Field>
            </div>

            {source.type === "journal" && (
              <>
                <Field label="Journal name" htmlFor="cite-container" error={checklist.missing.includes("Journal name") ? "Missing — needed for journal articles." : undefined} className="sm:col-span-2">
                  <Input id="cite-container" value={source.containerTitle ?? ""} onChange={(event) => patchSource({ containerTitle: event.target.value })} placeholder="e.g. Journal of College Student Development" invalid={checklist.missing.includes("Journal name")} />
                </Field>
                <Field label="Volume" htmlFor="cite-volume" error={checklist.missing.includes("Volume") ? "Missing." : undefined}><Input id="cite-volume" value={source.volume ?? ""} onChange={(event) => patchSource({ volume: event.target.value })} placeholder="64" /></Field>
                <Field label="Issue" htmlFor="cite-issue" optional><Input id="cite-issue" value={source.issue ?? ""} onChange={(event) => patchSource({ issue: event.target.value })} placeholder="2" /></Field>
                <Field label="Pages" htmlFor="cite-pages" error={checklist.missing.includes("Pages") ? "Missing — use the range, e.g. 120-134." : undefined}><Input id="cite-pages" value={source.pages ?? ""} onChange={(event) => patchSource({ pages: event.target.value })} placeholder="120-134" /></Field>
                <Field label="DOI" htmlFor="cite-doi" optional><Input id="cite-doi" value={source.doi ?? ""} onChange={(event) => patchSource({ doi: event.target.value })} placeholder="10.1037/edu0000123" /></Field>
              </>
            )}
            {source.type === "book" && (
              <>
                <Field label="Publisher" htmlFor="cite-publisher" error={checklist.missing.includes("Publisher") ? "Missing — needed for books." : undefined}><Input id="cite-publisher" value={source.publisher ?? ""} onChange={(event) => patchSource({ publisher: event.target.value })} placeholder="Oxford University Press" invalid={checklist.missing.includes("Publisher")} /></Field>
                <Field label="Publisher city" htmlFor="cite-place" optional><Input id="cite-place" value={source.publisherPlace ?? ""} onChange={(event) => patchSource({ publisherPlace: event.target.value })} placeholder="New York" /></Field>
                <Field label="Edition" htmlFor="cite-edition" optional><Input id="cite-edition" value={source.edition ?? ""} onChange={(event) => patchSource({ edition: event.target.value })} placeholder="2nd" /></Field>
                <Field label="ISBN" htmlFor="cite-isbn" optional><Input id="cite-isbn" value={source.isbn ?? ""} onChange={(event) => patchSource({ isbn: event.target.value })} placeholder="9780262033848" /></Field>
              </>
            )}
            {source.type === "chapter" && (
              <>
                <Field label="Book title" htmlFor="cite-container" error={checklist.missing.includes("Book title") ? "Missing — needed for chapters." : undefined} className="sm:col-span-2"><Input id="cite-container" value={source.containerTitle ?? ""} onChange={(event) => patchSource({ containerTitle: event.target.value })} placeholder="Title of the edited book" invalid={checklist.missing.includes("Book title")} /></Field>
                <Field label="Publisher" htmlFor="cite-publisher" error={checklist.missing.includes("Publisher") ? "Missing." : undefined}><Input id="cite-publisher" value={source.publisher ?? ""} onChange={(event) => patchSource({ publisher: event.target.value })} placeholder="Publisher" /></Field>
                <Field label="Pages" htmlFor="cite-pages" error={checklist.missing.includes("Pages") ? "Missing." : undefined}><Input id="cite-pages" value={source.pages ?? ""} onChange={(event) => patchSource({ pages: event.target.value })} placeholder="45-67" /></Field>
              </>
            )}
            {source.type === "website" && (
              <>
                <Field label="Website name" htmlFor="cite-container" error={checklist.missing.includes("Website name") ? "Missing — needed for websites." : undefined}><Input id="cite-container" value={source.containerTitle ?? ""} onChange={(event) => patchSource({ containerTitle: event.target.value })} placeholder="e.g. Sleep Foundation" invalid={checklist.missing.includes("Website name")} /></Field>
                <Field label="Date accessed" htmlFor="cite-accessed" hint="Used by some styles for undated pages." optional><Input id="cite-accessed" type="date" value={source.accessed ?? ""} onChange={(event) => patchSource({ accessed: event.target.value })} /></Field>
              </>
            )}
            <Field label="URL" htmlFor="cite-url" className="sm:col-span-2" error={checklist.missing.includes("URL") ? "Missing — needed for websites." : undefined} optional={source.type !== "website"}>
              <Input id="cite-url" value={source.url ?? ""} onChange={(event) => patchSource({ url: event.target.value })} placeholder="https://…" invalid={checklist.missing.includes("URL")} />
            </Field>
          </div>

          <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-4">
            <p className="section-label mb-2">Field check</p>
            {checklist.missing.length === 0 && checklist.recommended.length === 0 ? (
              <p className="flex items-center gap-2 text-sm font-semibold text-ink"><Check className="h-4 w-4 text-success" aria-hidden="true" /> All required fields for this source type are filled.</p>
            ) : (
              <>
                {checklist.missing.length > 0 && (
                  <p className="flex flex-wrap items-center gap-1.5 text-xs leading-relaxed text-ink">
                    <span className="font-bold">Missing required:</span>
                    {checklist.missing.map((item) => <span key={item} className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-semibold text-danger">{item}</span>)}
                  </p>
                )}
                {checklist.recommended.length > 0 && (
                  <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs leading-relaxed text-ink">
                    <span className="font-bold">Recommended:</span>
                    {checklist.recommended.map((item) => <span key={item} className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-ink">{item}</span>)}
                  </p>
                )}
                <p className="mt-2 text-[11px] leading-relaxed text-muted">Citations with missing fields may still be generated with gaps. Fill what you can, or check your style guide for rules on missing authors or dates.</p>
              </>
            )}
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Formatted citations</h2>
              <p className="mt-1 text-xs text-muted">Check punctuation, italics, and capitalization against your assignment’s style guide.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={saveCitation} disabled={!(source.title ?? "").trim() && !(source.url ?? "").trim()}>Save citation</Button>
              <Button variant="secondary" size="sm" icon={<Layers className="h-3.5 w-3.5" />} onClick={() => void copyAll()}>Copy all four</Button>
            </div>
          </div>
          <div className="mt-4 space-y-3">
            {STYLES.map((style) => (
              <div key={style} className="rounded-2xl border border-line bg-paper/40 p-4">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="rounded-full bg-ink px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-paper">{style === "MLA" ? "MLA 9" : style === "APA" ? "APA 7" : style === "Chicago" ? "Chicago" : "IEEE"}</span>
                  <CopyButton text={formatted[style]} label={`Copy ${style}`} />
                </div>
                <p className="text-sm leading-relaxed text-ink" data-testid={`citation-${style.toLowerCase()}`}>{formatted[style] || <span className="text-muted">Add a title, author, and year to build this citation.</span>}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">Formatting library: Blue Book’s <span className="font-mono">formatCitation</span> helper. It follows common style-guide patterns but cannot interpret unusual sources; when in doubt, check the official style manual or ask a librarian.</p>
        </Card>
      </div>

      <aside className="space-y-4 lg:col-span-5">
        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="section-label">Saved citations</p>
            <span className="rounded-full bg-ink/[0.07] px-2 py-0.5 text-[11px] font-bold text-muted">{state.citations.length}</span>
          </div>
          {state.citations.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-6 text-center">
              <BookMarked className="mx-auto mb-2 h-6 w-6 text-muted" aria-hidden="true" />
              <p className="text-sm font-semibold text-ink">No saved citations yet</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">Press “Save citation” to keep a source here for this paper. Saved citations stay in your encrypted module data and work offline.</p>
            </div>
          ) : (
            <ul className="mt-3 space-y-2">
              {state.citations.map((entry) => (
                <li key={entry.id} className="rounded-xl border border-line bg-paper/40 px-3.5 py-3">
                  <p className="truncate text-sm font-bold text-ink">{entry.label}</p>
                  <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted">{formatCitation(entry.source, "APA")}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => { update((current) => ({ ...current, lastSource: entry.source })); setAuthorsFocused(false); setLookupInfo(null); window.scrollTo({ top: 0, behavior: "smooth" }); toast("Loaded into the editor above.", "info"); }}>Open</button>
                    <CopyButton text={formatCitation(entry.source, "APA")} label="Copy APA" />
                    <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete saved citation ${entry.label}`} onClick={() => update((current) => ({ ...current, citations: current.citations.filter((item) => item.id !== entry.id) }))}><Trash2 className="h-3.5 w-3.5" /></button>
                    <span className="ml-auto text-[10px] text-faint">{timeAgo(entry.savedAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="p-5">
          <p className="section-label">Which style do I need?</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li><strong className="text-ink">MLA 9:</strong> humanities and literature. Author + page in text.</li>
            <li><strong className="text-ink">APA 7:</strong> social sciences, education, nursing, psychology. Author + year in text.</li>
            <li><strong className="text-ink">Chicago:</strong> history, art, some humanities. Often footnotes, plus a bibliography.</li>
            <li><strong className="text-ink">IEEE:</strong> engineering and computer science. Numbered [1] references.</li>
            <li>Your syllabus or professor’s instructions always win over a general guide.</li>
          </ul>
        </Card>
      </aside>
    </div>
  );
}

/* ============================= PARAPHRASE ============================ */

function highlightPhrases(text: string, phrases: string[]): React.ReactNode {
  const clean = phrases.map((phrase) => phrase.trim()).filter((phrase) => phrase.split(/\s+/).length >= 2);
  if (clean.length === 0) return text;
  const pattern = new RegExp(`(${clean.map((phrase) => phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  const lower = clean.map((phrase) => phrase.toLowerCase());
  return text.split(pattern).map((part, index) =>
    lower.includes(part.toLowerCase()) ? (
      <mark key={index} className="rounded bg-lemon px-1 py-0.5 font-semibold text-[#12151f] underline decoration-coral decoration-2 underline-offset-2">{part}</mark>
    ) : (
      <React.Fragment key={index}>{part}</React.Fragment>
    ),
  );
}

function ParaphrasePanel({ state, update }: { state: WritingData; update: (updater: (current: WritingData) => WritingData) => void }) {
  const { toast } = useApp();
  const para = state.paraphrase;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const patch = (value: Partial<WritingData["paraphrase"]>) => update((current) => ({ ...current, paraphrase: { ...current.paraphrase, ...value } }));

  const sourceWords = (para.source.match(/\b[\w'-]+\b/g) ?? []).length;
  const paraWords = (para.paraphrase.match(/\b[\w'-]+\b/g) ?? []).length;

  const check = async () => {
    if (para.source.trim().length < 20) { setError("Paste the original source passage first."); return; }
    if (para.paraphrase.trim().length < 12) { setError("Write your paraphrase before running the check."); return; }
    setError("");
    setBusy(true);
    try {
      const { result, mock } = await runTask<ParaphraseResult>("paraphrase_check", { source: para.source, paraphrase: para.paraphrase, hasCitation: para.hasCitation });
      patch({ result, mock, checkedAt: new Date().toISOString() });
      toast("Paraphrase check finished.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  const result = para.result;
  const tone = result ? (result.tooClose ? "danger" : result.citationPresent ? "success" : "warning") : "info";

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-7">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Is this paraphrase too close?</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Paste the original passage and the version you wrote. Blue Book checks for shared wording and whether you included a citation. It cannot judge whether you kept the exact meaning.</p>
          <div className="mt-4 space-y-4">
            <Field label="Original source passage" htmlFor="para-source">
              <Textarea id="para-source" value={para.source} onChange={(event) => patch({ source: event.target.value, result: null })} placeholder="Paste the exact passage from the article, book, or website here." className="min-h-[130px] text-[15px]" maxLength={8000} />
              <p className="mt-1 text-[11px] text-muted">{sourceWords} words</p>
            </Field>
            <Field label="Your paraphrase" htmlFor="para-student">
              <Textarea id="para-student" value={para.paraphrase} onChange={(event) => patch({ paraphrase: event.target.value, result: null })} placeholder="Write the idea in your own words and sentence structure, as it would appear in your paper." className="min-h-[130px] text-[15px]" maxLength={8000} />
              <p className="mt-1 text-[11px] text-muted">{paraWords} words</p>
            </Field>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-paper/50 px-3.5 py-3">
              <input type="checkbox" checked={para.hasCitation} onChange={(event) => patch({ hasCitation: event.target.checked, result: null })} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
              <span className="text-sm"><span className="block font-semibold text-ink">I included a citation for this source</span><span className="mt-0.5 block text-xs leading-relaxed text-muted">An in-text citation (author, year, and page or paragraph when required) plus the full reference in your works-cited or reference list.</span></span>
            </label>
            {error && <InlineNotice tone="danger">{error}</InlineNotice>}
            <div className="flex flex-wrap gap-2">
              <Button loading={busy} onClick={() => void check()} icon={!busy ? <Scale className="h-4 w-4" /> : undefined}>Check my paraphrase</Button>
              {(para.source || para.paraphrase || result) && <Button variant="ghost" onClick={() => patch({ source: "", paraphrase: "", hasCitation: false, result: null, checkedAt: null })} icon={<RefreshCw className="h-4 w-4" />}>Clear</Button>}
            </div>
          </div>
        </Card>

        {result && (
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-ink">Result</h2>
              <div className="flex items-center gap-2">
                {para.mock && <Pill tone="lemon">Mock AI</Pill>}
                {para.checkedAt && <span className="text-[11px] text-muted">{timeAgo(para.checkedAt)}</span>}
              </div>
            </div>
            <InlineNotice tone={tone} className="mt-3">
              <p className="text-sm font-bold">{result.verdict}</p>
              <p className="mt-0.5 text-xs leading-relaxed">
                Wording similarity: {result.similarity}% · {result.sharedPhrases.length} shared five-word phrase{result.sharedPhrases.length === 1 ? "" : "s"} · Citation {result.citationPresent ? "included" : "not marked"}.
              </p>
            </InlineNotice>
            {result.sharedPhrases.length > 0 && (
              <div className="mt-4">
                <p className="section-label mb-2">Exact phrases also in the source</p>
                <ul className="space-y-1.5">
                  {result.sharedPhrases.map((phrase, index) => (
                    <li key={index} className="rounded-lg border border-coral/30 bg-coral/[0.07] px-3 py-2 text-sm italic text-ink">“…{phrase}…”</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <p className="section-label mb-2">Your paraphrase, marked up</p>
                <p className="rounded-xl border border-line bg-paper/50 p-3.5 text-sm leading-relaxed text-ink">{highlightPhrases(para.paraphrase, result.sharedPhrases)}</p>
                <p className="mt-1.5 text-[11px] text-muted">Highlighted parts use bold, underline, and color so the signal does not rely on color alone.</p>
              </div>
              <div>
                <p className="section-label mb-2">What to do next</p>
                <ul className="space-y-2">
                  {result.suggestions.map((suggestion, index) => (
                    <li key={index} className="flex items-start gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2.5 text-sm leading-relaxed text-ink">
                      <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> {suggestion}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <p className="mt-4 rounded-xl bg-paper px-3.5 py-2.5 text-xs leading-relaxed text-muted">
              {result.method || "Similarity is estimated from word overlap and shared phrases. Always compare your version with the source and your course’s academic integrity policy."}
            </p>
            {!result.citationPresent && (
              <p className="mt-2 text-xs leading-relaxed text-muted">Need a citation? Build one in the <span className="font-semibold text-ink">Citations</span> tab, then come back and tick the citation box.</p>
            )}
          </Card>
        )}
      </div>

      <aside className="space-y-4 lg:col-span-5">
        <Card className="p-5">
          <p className="section-label">How to paraphrase well</p>
          <ol className="mt-2 space-y-2.5 text-xs leading-relaxed text-muted">
            <li><span className="font-bold text-ink">1. Read and look away.</span> Close the source, then write the idea from memory in your own words.</li>
            <li><span className="font-bold text-ink">2. Change the structure.</span> Do not just swap synonyms word for word. Rebuild the sentence: put the reason first, combine two sentences, or change the subject.</li>
            <li><span className="font-bold text-ink">3. Keep technical terms.</span> Specific names, numbers, and field terms cannot be changed. Quote them or keep them and cite the source.</li>
            <li><span className="font-bold text-ink">4. Check your meaning.</span> Compare your version with the source. Did you keep the author’s point without adding your own opinion?</li>
            <li><span className="font-bold text-ink">5. Always cite.</span> A paraphrase still needs an in-text citation and a reference-list entry. Quotation marks are for exact wording only.</li>
          </ol>
        </Card>
        <Card className="p-5">
          <p className="section-label">What this check can and can’t do</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li>• It compares your wording with the passage you pasted, not with the whole internet. Your school may use a different similarity checker.</li>
            <li>• It cannot tell whether you understood the source or whether you copied from somewhere else.</li>
            <li>• It does not catch mosaic plagiarism where wording is changed but the sentence structure is copied. That is why step 2 above matters.</li>
            <li>• It does not decide academic misconduct. Your instructor and school policy do.</li>
          </ul>
        </Card>
        <div className="rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-3 text-xs leading-relaxed text-muted">
          <BookOpen className="mb-1.5 h-4 w-4 text-primary" aria-hidden="true" />
          When in doubt, quote the exact words in quotation marks and cite the page. Quoting correctly is always allowed.
        </div>
      </aside>
    </div>
  );
}

/* =============================== GRAMMAR ============================= */

function localGrammarFixes(text: string): { id: string; label: string; why: string; apply: (value: string) => string }[] {
  const fixes: { id: string; label: string; why: string; apply: (value: string) => string }[] = [];
  if (/\balot\b/i.test(text)) fixes.push({ id: "alot", label: "Change “alot” to “a lot”", why: "“A lot” is always two words, whether you mean many or a large amount.", apply: (value) => value.replace(/\balot\b/gi, (match) => (match[0] === "A" ? "A lot" : "a lot")) });
  if (/\btheir\s+(is|are)\b/i.test(text)) fixes.push({ id: "their", label: "Change “their is / their are” to “there is / there are”", why: "“Their” shows possession (their books). “There is / there are” points to something existing.", apply: (value) => value.replace(/\btheir(\s+(?:is|are))\b/gi, (_match, rest: string) => `there${rest}`) });
  if (/\byour\s+(welcome|right|wrong|going|doing)\b/i.test(text)) fixes.push({ id: "your", label: "Check “your” vs “you’re”", why: "“Your” shows possession. “You’re” means “you are”. If you can say “you are”, use “you’re”.", apply: (value) => value.replace(/\byour(\s+(?:welcome|right|wrong|going|doing))\b/gi, (_match, rest: string) => `you’re${rest}`) });
  if (/\bit's\s+(own|color|shape|size|purpose|meaning)\b/i.test(text)) fixes.push({ id: "its", label: "Check “its” vs “it’s”", why: "“It’s” means “it is” or “it has”. Possession uses “its” with no apostrophe.", apply: (value) => value.replace(/\bit's(\s+(?:own|color|shape|size|purpose|meaning))\b/gi, (_match, rest: string) => `its${rest}`) });
  return fixes;
}

function GrammarPanel({ state, update }: { state: WritingData; update: (updater: (current: WritingData) => WritingData) => void }) {
  const { toast } = useApp();
  const grammar = state.grammar;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const patch = (value: Partial<WritingData["grammar"]>) => update((current) => ({ ...current, grammar: { ...current.grammar, ...value } }));
  const fixes = useMemo(() => localGrammarFixes(grammar.text), [grammar.text]);
  const wordCount = (grammar.text.match(/\b[\w'-]+\b/g) ?? []).length;

  const check = async () => {
    const text = grammar.text.trim();
    if (text.length < 15) { setError("Add a sentence or two first so there is something to check."); return; }
    setError("");
    setBusy(true);
    try {
      const { result, mock } = await runTask<WritingFeedback>("writing_feedback", { text, kind: "grammar" });
      patch({ feedback: result, mock, checkedAt: new Date().toISOString() });
      toast("Grammar and clarity feedback ready.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  const applyFix = (fix: { label: string; apply: (value: string) => string }) => {
    const next = fix.apply(grammar.text);
    if (next === grammar.text) return;
    patch({ text: next, feedback: null, checkedAt: null });
    toast(`${fix.label.split(" to ")[0]} fixed. Run the check again to see what is left.`, "success");
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-7">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Grammar and clarity check</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Paste a sentence, paragraph, or short draft. Each note explains what is going on and why it matters, then asks a question so you can choose the fix.</p>
          <div className="mt-4">
            <label htmlFor="grammar-text" className="sr-only">Text to check</label>
            <Textarea id="grammar-text" value={grammar.text} onChange={(event) => patch({ text: event.target.value, feedback: null })} placeholder="Paste your writing here. For example: Their is alot of evidence that shows sleep is really good for memory." className="min-h-[190px] text-[15px] leading-relaxed" maxLength={10000} />
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted"><span>{wordCount} words</span><span>{grammar.text.length.toLocaleString()}/10,000 characters</span></div>
          </div>
          {error && <InlineNotice tone="danger" className="mt-4">{error}</InlineNotice>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button loading={busy} onClick={() => void check()} icon={!busy ? <ClipboardCheck className="h-4 w-4" /> : undefined}>Check grammar & clarity</Button>
            {(grammar.text || grammar.feedback) && <Button variant="ghost" onClick={() => patch({ text: "", feedback: null, checkedAt: null })} icon={<RefreshCw className="h-4 w-4" />}>Clear</Button>}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">The checker gives explanations, not just corrections. Decide what fits your voice, then apply changes yourself. It can miss things; read your work aloud as a second check.</p>
        </Card>

        {fixes.length > 0 && (
          <Card className="p-5 sm:p-6">
            <h2 className="text-[15px] font-bold text-ink">Quick fixes you can apply</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">These patterns are clear-cut. Each fix comes with the reason so you can spot it next time.</p>
            <ul className="mt-3 space-y-2.5">
              {fixes.map((fix) => (
                <li key={fix.id} className="flex flex-col gap-2.5 rounded-2xl border border-line bg-paper/40 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-ink">{fix.label}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">{fix.why}</p>
                  </div>
                  <Button variant="secondary" size="sm" className="shrink-0" icon={<Wand2 className="h-3.5 w-3.5" />} onClick={() => applyFix(fix)}>Apply fix</Button>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">Applying a fix changes your text and clears the old results. Run the check again to see the updated feedback.</p>
          </Card>
        )}

        {grammar.feedback && (
          <Card className="p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-ink">Grammar & clarity feedback</h2>
              <div className="flex items-center gap-2">
                {grammar.mock && <Pill tone="lemon">Mock AI</Pill>}
                {grammar.checkedAt && <span className="text-[11px] text-muted">{timeAgo(grammar.checkedAt)}</span>}
              </div>
            </div>
            <FeedbackView feedback={grammar.feedback} heading="Summary" />
            {(grammar.feedback.issues ?? []).length === 0 && (
              <p className="mt-4 rounded-xl border border-dashed border-line bg-paper/50 px-3.5 py-3 text-xs leading-relaxed text-muted">
                No pattern issues showed up in the mock check. It only looks for common wording and structure patterns; it cannot catch every grammar mistake. Read the text aloud, or ask a writing tutor or the AI buddy for a second pass.
              </p>
            )}
          </Card>
        )}
      </div>

      <aside className="space-y-4 lg:col-span-5">
        <Card className="p-5">
          <p className="section-label">Edit in this order</p>
          <ol className="mt-2 space-y-2.5 text-xs leading-relaxed text-muted">
            <li><span className="font-bold text-ink">1. Big picture.</span> Does each paragraph make one point and support your thesis? Fix that before commas.</li>
            <li><span className="font-bold text-ink">2. Clarity.</span> Replace vague words (“good”, “stuff”, “a lot”) with specific ones. Split sentences that run too long.</li>
            <li><span className="font-bold text-ink">3. Grammar & mechanics.</span> Subject–verb agreement, apostrophes, punctuation, spelling.</li>
            <li><span className="font-bold text-ink">4. Read aloud.</span> Your ear catches awkward phrasing and missing words that your eyes skip.</li>
          </ol>
        </Card>
        <Card className="p-5">
          <p className="section-label">Common mix-ups</p>
          <dl className="mt-2 space-y-2.5 text-xs leading-relaxed">
            {[
              ["their / there / they’re", "their = belonging to them; there = a place or “there is”; they’re = they are."],
              ["your / you’re", "your = belonging to you; you’re = you are."],
              ["its / it’s", "its = belonging to it; it’s = it is or it has."],
              ["affect / effect", "affect is usually a verb (to influence); effect is usually a noun (the result)."],
              ["than / then", "than compares; then shows time or sequence."],
              ["fewer / less", "fewer for things you can count (fewer students); less for amounts (less time)."],
            ].map(([term, explain]) => (
              <div key={term}><dt className="font-bold text-ink">{term}</dt><dd className="mt-0.5 text-muted">{explain}</dd></div>
            ))}
          </dl>
        </Card>
        <div className="rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-3 text-xs leading-relaxed text-muted">
          <GraduationCap className="mb-1.5 h-4 w-4 text-primary" aria-hidden="true" />
          Need a grammar explanation for a rule not listed here? Ask the AI buddy in Tutor mode: “Explain when to use whom versus who, with two examples.”
        </div>
      </aside>
    </div>
  );
}
