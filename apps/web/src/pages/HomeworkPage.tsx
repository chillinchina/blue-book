import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Atom, BarChart3, Camera, Check, CheckCheck, ChevronRight, Code2, FileText, FlaskConical, History,
  Image as ImageIcon, Lightbulb, ListChecks, Loader2, PencilLine, Play, RotateCcw, ShieldCheck, Sigma,
  Sparkles, Trash2, TriangleAlert, Upload, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { extractSelectablePdfText, renderPdfPagesToImages } from "../lib/pdfText";
import { combinePhotoText } from "../lib/photoText";
import { recognizeImageInBrowser } from "../lib/browserOcr";
import { Button, Card, ConfirmDialog, ErrorState, InlineNotice, PageHeader, Pill, SectionTitle } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { cn, providerDisplayName, timeAgo, uid } from "../lib/utils";

type Subject = "math" | "physics" | "chemistry" | "statistics" | "coding";
type Mode = "hint_first" | "walkthrough" | "check_work";

interface SimilarProblem { problem: string; hint: string }
interface HomeworkResult {
  mode: string;
  subject: string;
  concept: string;
  conceptExplanation: string;
  integrityNotice?: string | null;
  mock?: boolean;
  hintLevel?: number;
  hints?: string[];
  hasMoreHints?: boolean;
  allHints?: string[];
  steps?: { title: string; detail: string }[];
  answer?: string | null;
  firstError?: string;
  similarProblems?: SimilarProblem[];
}
interface HistoryItem {
  id: string;
  subject: Subject;
  mode: Mode;
  requestedMode: Mode;
  concept: string;
  problem: string;
  createdAt: string;
  mock: boolean;
}
interface HomeworkPayload {
  subject: Subject;
  mode: Mode;
  problem: string;
  graded: boolean;
  hintLevel: number;
  studentWork: string;
}

const SUBJECTS: { id: Subject; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "math", label: "Math", icon: Sigma },
  { id: "physics", label: "Physics", icon: Atom },
  { id: "chemistry", label: "Chemistry", icon: FlaskConical },
  { id: "statistics", label: "Statistics", icon: BarChart3 },
  { id: "coding", label: "Coding", icon: Code2 },
];

const MODES: { id: Mode; label: string; short: string; description: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "hint_first", label: "Hint first", short: "One nudge at a time, up to 3 hints. You do the solving.", description: "One nudge at a time, up to 3 hints. You still do the solving.", icon: Lightbulb },
  { id: "walkthrough", label: "Walkthrough", short: "Step by step with a final answer.", description: "Step-by-step reasoning and a final answer. Use it to learn the method, not to copy an answer.", icon: ListChecks },
  { id: "check_work", label: "Check my work", short: "I write my steps; AI points to the first error.", description: "Write out your steps. AI points to the first error and does not dump a final answer.", icon: PencilLine },
];

const MODE_LABEL: Record<string, string> = { hint_first: "Hint first", walkthrough: "Walkthrough", check_work: "Check my work" };
const SUBJECT_IDS: Subject[] = ["math", "physics", "chemistry", "statistics", "coding"];
const MODE_IDS: Mode[] = ["hint_first", "walkthrough", "check_work"];

function normalizeHistory(raw: unknown): HistoryItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      id: String(item.id ?? uid("hw")),
      subject: (SUBJECT_IDS.includes(item.subject as Subject) ? item.subject : "math") as Subject,
      mode: (MODE_IDS.includes(item.mode as Mode) ? item.mode : "hint_first") as Mode,
      requestedMode: (MODE_IDS.includes(item.requestedMode as Mode) ? item.requestedMode : (MODE_IDS.includes(item.mode as Mode) ? item.mode : "hint_first")) as Mode,
      concept: String(item.concept ?? "Practice problem"),
      problem: String(item.problem ?? ""),
      createdAt: String(item.createdAt ?? new Date().toISOString()),
      mock: Boolean(item.mock),
    }))
    .filter((item) => item.problem.trim().length > 0)
    .slice(0, 20);
}

export default function HomeworkPage() {
  useDocumentTitle("Homework help");
  const { settings, provider, toast, refreshGamification } = useApp();
  const { data: stateData, loading: stateLoading, error: stateError, reload } = useApi<{ data: { sessions?: unknown } | null; updatedAt: string | null }>("/api/state/homework");

  const [subject, setSubject] = useState<Subject>("math");
  const [mode, setMode] = useState<Mode>("hint_first");
  const [problem, setProblem] = useState("");
  const [studentWork, setStudentWork] = useState("");
  const [graded, setGraded] = useState(false);
  const [result, setResult] = useState<HomeworkResult | null>(null);
  const [requestedMode, setRequestedMode] = useState<Mode>("hint_first");
  const [hintLevel, setHintLevel] = useState(1);
  const [busy, setBusy] = useState<"solve" | "hint" | null>(null);
  const [errors, setErrors] = useState<{ problem?: string; work?: string; general?: string }>({});
  const [revealedPractice, setRevealedPractice] = useState<number[]>([]);

  // OCR
  const fileRef = useRef<HTMLInputElement>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrError, setOcrError] = useState("");
  const [ocrNote, setOcrNote] = useState<{ message: string; mock: boolean } | null>(null);

  const requestRef = useRef<HomeworkPayload | null>(null);
  const runIdRef = useRef<string>("");
  const rewardedRef = useRef<Set<string>>(new Set());
  const problemRef = useRef<HTMLTextAreaElement>(null);
  const workRef = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  /* ------------------------- Saved history state ------------------------- */
  const [sessions, setSessions] = useState<HistoryItem[]>([]);
  const sessionsRef = useRef<HistoryItem[]>([]);
  const hydratedRef = useRef(false);
  const pendingRef = useRef(false);
  const versionRef = useRef(0);
  const saveSeq = useRef(0);
  const timerRef = useRef<number | undefined>(undefined);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error" | "offline">("saved");
  const [saveError, setSaveError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (hydratedRef.current || !stateData) return;
    const list = normalizeHistory(stateData.data?.sessions);
    sessionsRef.current = list;
    setSessions(list);
    setSavedAt(stateData.updatedAt);
    hydratedRef.current = true;
    setSaveState("saved");
  }, [stateData]);

  const saveNow = useCallback(async () => {
    window.clearTimeout(timerRef.current);
    const seq = ++saveSeq.current;
    const version = versionRef.current;
    setSaveState("saving");
    setSaveError("");
    try {
      const response = await api<{ queued?: boolean; updatedAt?: string }>("/api/state/homework", { method: "PUT", body: { data: { sessions: sessionsRef.current } } });
      if (seq !== saveSeq.current) return;
      if (response?.queued) {
        setSaveState("offline");
        return;
      }
      if (versionRef.current === version) {
        pendingRef.current = false;
        setSavedAt(response?.updatedAt ?? new Date().toISOString());
        setSaveState("saved");
      }
    } catch (err) {
      if (seq !== saveSeq.current) return;
      const message = errorMessage(err);
      setSaveError(message || "Changes are not saved yet.");
      setSaveState("error");
    }
  }, []);
  const saveRef = useRef(saveNow);
  saveRef.current = saveNow;

  const scheduleSave = useCallback(() => {
    setSaveState("dirty");
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { void saveRef.current?.(); }, 650);
  }, []);

  useEffect(() => {
    return () => {
      window.clearTimeout(timerRef.current);
      if (pendingRef.current) {
        pendingRef.current = false;
        void api("/api/state/homework", { method: "PUT", body: { data: { sessions: sessionsRef.current } }, queue: true }).catch(() => {});
      }
    };
  }, []);

  const mutateSessions = useCallback((updater: (current: HistoryItem[]) => HistoryItem[]) => {
    const next = updater(sessionsRef.current);
    sessionsRef.current = next;
    setSessions(next);
    pendingRef.current = true;
    versionRef.current += 1;
    scheduleSave();
  }, [scheduleSave]);

  /* ------------------------------ Actions ------------------------------- */
  const chooseGraded = (next: boolean) => {
    setGraded(next);
    if (next && mode === "walkthrough") {
      setMode("hint_first");
      toast("Graded work uses Hint first or Check my work only. Switched to Hint first.", "info");
    }
  };

  const chooseMode = (next: Mode) => {
    if (graded && next === "walkthrough") return;
    setMode(next);
    setErrors((current) => ({ ...current, work: undefined, general: undefined }));
  };

  const runTask = async (payload: HomeworkPayload, kind: "solve" | "hint") => {
    setBusy(kind);
    setErrors((current) => ({ ...current, general: undefined }));
    try {
      const response = await api<{ result: HomeworkResult; provider: string; model: string; mock: boolean }>("/api/ai/task", {
        method: "POST",
        body: { task: "homework", payload },
        queue: false,
        cache: false,
      });
      const next = response.result;
      setResult(next);
      setRevealedPractice([]);
      setHintLevel(payload.hintLevel);

      if (kind === "solve") {
        const runId = runIdRef.current;
        const item: HistoryItem = {
          id: runId,
          subject: payload.subject,
          mode: (MODE_IDS.includes(next.mode as Mode) ? next.mode : payload.mode) as Mode,
          requestedMode: payload.mode,
          concept: next.concept || "Practice problem",
          problem: payload.problem.slice(0, 1500),
          createdAt: new Date().toISOString(),
          mock: Boolean(next.mock ?? response.mock),
        };
        mutateSessions((current) => [item, ...current.filter((entry) => entry.id !== runId)].slice(0, 20));
        if (!rewardedRef.current.has(runId)) {
          rewardedRef.current.add(runId);
          void api("/api/ai/practice/reward", { method: "POST", body: { kind: "homework", refId: runId }, queue: false, cache: false })
            .then(() => refreshGamification())
            .catch(() => {});
        }
      }
      window.setTimeout(() => {
        if (resultRef.current) {
          const rect = resultRef.current.getBoundingClientRect();
          if (rect.top > window.innerHeight * 0.65 || rect.bottom < 0) resultRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }, 80);
    } catch (err) {
      const message = errorMessage(err);
      if (message) setErrors((current) => ({ ...current, general: message }));
    } finally {
      setBusy(null);
    }
  };

  const solve = () => {
    const cleanProblem = problem.trim();
    const nextErrors: { problem?: string; work?: string; general?: string } = {};
    if (cleanProblem.length < 8) nextErrors.problem = "Type the full problem first — at least a few words. You can paste it or snap a photo.";
    if (mode === "check_work" && studentWork.trim().length < 2) nextErrors.work = "Write at least one step of your work so the check has something to read.";
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.problem) problemRef.current?.focus();
      else if (nextErrors.work) workRef.current?.focus();
      return;
    }
    if (graded && mode === "walkthrough") {
      setMode("hint_first");
      toast("Graded work uses hints only. Switched to Hint first.", "info");
      return;
    }
    setErrors({});
    runIdRef.current = uid("hw");
    const payload: HomeworkPayload = {
      subject,
      mode: graded && mode === "walkthrough" ? "hint_first" : mode,
      problem: cleanProblem,
      graded,
      hintLevel: 1,
      studentWork: mode === "check_work" ? studentWork.trim() : "",
    };
    requestRef.current = payload;
    setRequestedMode(payload.mode);
    setResult(null);
    setHintLevel(1);
    setRevealedPractice([]);
    void runTask(payload, "solve");
  };

  const nextHint = () => {
    const snapshot = requestRef.current;
    if (!snapshot || !result?.hasMoreHints || busy) return;
    void runTask({ ...snapshot, hintLevel: Math.min(3, hintLevel + 1) }, "hint");
  };

  const startOver = () => {
    setProblem("");
    setStudentWork("");
    setErrors({});
    setResult(null);
    setOcrNote(null);
    setOcrError("");
    setRevealedPractice([]);
    requestRef.current = null;
    setHintLevel(1);
    problemRef.current?.focus();
  };

  const onPhotoChosen = async (file: File | null | undefined) => {
    if (!file) return;
    setOcrError("");
    setOcrNote(null);
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    const isImage = /^image\/(png|jpe?g|webp|heic|gif)$/i.test(file.type) || /\.(png|jpe?g|webp|heic|gif)$/i.test(file.name);
    if (!isPdf && !isImage) {
      setOcrError("Use a PNG, JPG, WebP or PDF file. HEIC photos work if your browser shares them as JPG.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setOcrError("That file is larger than 25 MB. Take a closer photo of just the problem, or use a smaller PDF.");
      return;
    }
    setOcrBusy(true);
    try {
      if (isPdf) {
        const pdfText = await extractSelectablePdfText(file, { filename: file.name || "problem.pdf" });
        if (pdfText) {
          setProblem(pdfText.slice(0, 4000));
          setOcrNote({
            message: `Text was pulled from your PDF.${pdfText.length > 4000 ? " Only the first part was added to the problem box." : ""} Fix any mistakes before solving.`,
            mock: false,
          });
          setErrors((current) => ({ ...current, problem: undefined }));
          problemRef.current?.focus();
          return;
        }
        let rendered: Awaited<ReturnType<typeof renderPdfPagesToImages>>;
        try {
          rendered = await renderPdfPagesToImages(file, { maxPages: 10, filename: file.name || "problem.pdf" });
        } catch (err) {
          setOcrError(errorMessage(err));
          return;
        }
        const texts: string[] = [];
        const failures: string[] = [];
        let mock = false;
        let mockNotice: string | null = null;
        let localReads = 0;
        for (const page of rendered.pages) {
          const form = new FormData();
          form.append("file", page.blob, page.name);
          let serverMessage = "";
          try {
            const response = await api<{ text: string; mock: boolean; mockNotice: string | null }>("/api/ai/extract-text", {
              method: "POST",
              formData: form,
              queue: false,
              cache: false,
            });
            const text = response.text?.trim() ?? "";
            if (text) {
              if (response.mock) { mock = true; mockNotice = response.mockNotice ?? mockNotice; }
              texts.push(text);
              continue;
            }
          } catch (err) {
            serverMessage = errorMessage(err);
          }
          // Server OCR failed or returned no text: read the page image on this device instead.
          try {
            const localText = (await recognizeImageInBrowser(page.blob)).trim();
            if (localText) { texts.push(localText); localReads += 1; continue; }
            failures.push(`page ${page.page}: no text found`);
          } catch (localErr) {
            failures.push(`page ${page.page}: ${serverMessage || "no text found"} (${errorMessage(localErr) || "device OCR failed"})`);
          }
        }
        const combined = combinePhotoText(texts);
        if (!combined) {
          setOcrError(`No text could be read from that PDF${failures.length ? ` (${failures.slice(0, 3).join("; ")})` : ""}. Try a sharper scan, or take a photo of the problem instead.`);
          return;
        }
        setProblem(combined.slice(0, 4000));
        setOcrNote({
          message: mock
            ? (mockNotice || "Mock OCR cannot read PDF pages. Sample text was filled in below — edit it before solving, or add a real AI key for real OCR.")
            : `Text was pulled from ${rendered.renderedPages} PDF page${rendered.renderedPages === 1 ? "" : "s"}.${rendered.truncated ? ` Only the first ${rendered.renderedPages} of ${rendered.totalPages} pages were read; try one chapter at a time.` : ""}${localReads > 0 ? " Some pages were read on this device when the server OCR did not return text." : ""} Fix any OCR mistakes before solving.${failures.length ? ` ${failures.length} page${failures.length === 1 ? " was" : "s were"} not read.` : ""}`,
          mock: Boolean(mock),
        });
        setErrors((current) => ({ ...current, problem: undefined }));
        problemRef.current?.focus();
        return;
      }
      const formData = new FormData();
      formData.append("file", file, file.name || "problem.jpg");
      const response = await api<{ text: string; mock: boolean; provider: string; mockNotice: string | null }>("/api/ai/extract-text", {
        method: "POST",
        formData,
        queue: false,
        cache: false,
      });
      if (!response.text?.trim()) {
        setOcrError("No text was found in that file. Try a sharper, closer photo with good light.");
        return;
      }
      setProblem(response.text.trim().slice(0, 4000));
      setOcrNote({
        message: response.mock
          ? response.mockNotice || "Mock OCR cannot read images. Sample text was filled in below — edit it before solving, or add a real AI key for real OCR."
          : "Text was pulled from your file. Fix any OCR mistakes before solving.",
        mock: Boolean(response.mock),
      });
      setErrors((current) => ({ ...current, problem: undefined }));
      problemRef.current?.focus();
    } catch (err) {
      const serverMessage = errorMessage(err);
      if (!isPdf) {
        // Server OCR failed or was busy: read the photo on this device instead.
        try {
          const localText = (await recognizeImageInBrowser(file)).trim();
          if (localText) {
            setProblem(localText.slice(0, 4000));
            setOcrNote({
              message: "Text was pulled from your file on this device when the server OCR was busy. Fix any OCR mistakes before solving.",
              mock: false,
            });
            setErrors((current) => ({ ...current, problem: undefined }));
            problemRef.current?.focus();
            return;
          }
          setOcrError("No text was found in that file. Try a sharper, closer photo with good light.");
          return;
        } catch (localErr) {
          const localMessage = errorMessage(localErr);
          setOcrError([serverMessage, localMessage].filter(Boolean).join(" ").slice(0, 700));
          return;
        }
      }
      if (serverMessage) setOcrError(serverMessage);
    } finally {
      setOcrBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const reopenSession = (item: HistoryItem) => {
    setSubject(item.subject);
    setMode(graded && item.requestedMode === "walkthrough" ? "hint_first" : item.requestedMode);
    setProblem(item.problem);
    setStudentWork("");
    setResult(null);
    setErrors({});
    setOcrNote(null);
    setOcrError("");
    setRevealedPractice([]);
    requestRef.current = null;
    window.scrollTo({ top: 0, behavior: "smooth" });
    toast("Problem loaded into the form. Edit it or solve it again.", "info");
  };

  const deleteSession = (id: string) => {
    mutateSessions((current) => current.filter((item) => item.id !== id));
  };

  const [clearOpen, setClearOpen] = useState(false);
  const clearHistory = () => {
    mutateSessions(() => []);
    setClearOpen(false);
    toast("Practice history cleared.", "success");
  };

  const togglePracticeHint = (index: number) => {
    setRevealedPractice((current) => (current.includes(index) ? current.filter((i) => i !== index) : [...current, index]));
  };

  /* ------------------------------- Render -------------------------------- */
  const integrityOn = settings.ai.integrityMode;
  const effectiveMode = result ? (MODE_IDS.includes(result.mode as Mode) ? (result.mode as Mode) : "hint_first") : mode;
  const forcedToHints = Boolean(result && result.mode !== requestedMode);

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Homework help."
        description="Stuck on a problem? Get one hint at a time, a full walkthrough for practice, or a check of your own steps. The goal is that you can solve the next one without help."
        actions={
          <>
            <span className="chip"><Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> {provider.mock ? "Mock AI" : providerDisplayName(provider.name)}</span>
            <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={startOver} disabled={!problem && !studentWork && !result}>Start over</Button>
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 space-y-5 lg:col-span-8">
          {/* ------------------------------ Form ----------------------------- */}
          <Card className="p-5 sm:p-6">
            <div>
              <p className="section-label mb-2">1 · Subject</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Subject">
                {SUBJECTS.map((item) => {
                  const active = subject === item.id;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSubject(item.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-[13px] font-semibold transition",
                        active ? "border-ink bg-ink text-paper" : "border-line bg-surface text-ink hover:border-primary/40",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-5">
              <p className="section-label mb-2">2 · How should I help?</p>
              <div className="grid gap-2.5 sm:grid-cols-3" role="group" aria-label="Help mode">
                {MODES.map((item) => {
                  const active = mode === item.id;
                  const disabled = graded && item.id === "walkthrough";
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      disabled={disabled}
                      onClick={() => chooseMode(item.id)}
                      className={cn(
                        "flex flex-col items-start gap-1.5 rounded-2xl border-2 p-3.5 text-left transition",
                        active ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35",
                        disabled && "cursor-not-allowed opacity-45 hover:border-line",
                      )}
                    >
                      <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg", active ? "bg-primary text-primary-ink" : "bg-surface text-ink")}>
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="text-sm font-bold text-ink">{item.label}</span>
                      <span className="text-[11px] leading-snug text-muted">{disabled ? "Off for graded work — use Hint first or Check my work." : item.short}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="hw-problem" className="section-label !mb-0">3 · Your problem</label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" onClick={() => fileRef.current?.click()} disabled={ocrBusy} className="btn-secondary btn-sm">
                    {ocrBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Camera className="h-3.5 w-3.5" aria-hidden="true" />}
                    {ocrBusy ? "Reading photo…" : "Photo or PDF"}
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/heic,image/gif,application/pdf"
                    capture="environment"
                    className="sr-only"
                    tabIndex={-1}
                    aria-label="Take or upload a photo of the problem"
                    onChange={(event) => void onPhotoChosen(event.target.files?.[0])}
                  />
                </div>
              </div>
              <textarea
                id="hw-problem"
                ref={problemRef}
                value={problem}
                onChange={(event) => { setProblem(event.target.value.slice(0, 4000)); setErrors((current) => ({ ...current, problem: undefined })); }}
                placeholder="Paste or type the problem. For math, write it the way you would say it, like: find the derivative of f(x) = (3x + 1)^4"
                className={cn("input min-h-[132px] leading-relaxed", errors.problem && "input-error")}
                aria-invalid={Boolean(errors.problem)}
                aria-describedby={errors.problem ? "hw-problem-error" : "hw-problem-hint"}
                maxLength={4000}
              />
              {errors.problem ? (
                <p id="hw-problem-error" className="error-text" role="alert"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{errors.problem}</span></p>
              ) : (
                <p id="hw-problem-hint" className="hint">Tip: include the full question and any numbers or units. Snap a photo of one problem at a time for the best OCR.</p>
              )}
              {ocrError && <InlineNotice tone="danger" className="mt-3">{ocrError}</InlineNotice>}
              {ocrNote && (
                <InlineNotice tone={ocrNote.mock ? "mock" : "info"} className="mt-3" action={<button type="button" className="btn-icon h-7 w-7 shrink-0" aria-label="Dismiss OCR note" onClick={() => setOcrNote(null)}><X className="h-3.5 w-3.5" /></button>}>
                  <strong className="font-semibold">{ocrNote.mock ? "Mock OCR." : "Text extracted."}</strong> {ocrNote.message}
                </InlineNotice>
              )}
            </div>

            {mode === "check_work" && (
              <div className="mt-5 animate-fade-up">
                <label htmlFor="hw-work" className="label">Your work so far</label>
                <textarea
                  id="hw-work"
                  ref={workRef}
                  value={studentWork}
                  onChange={(event) => { setStudentWork(event.target.value.slice(0, 4000)); setErrors((current) => ({ ...current, work: undefined })); }}
                  placeholder={"Write your steps, one per line:\nStep 1: ...\nStep 2: ..."}
                  className={cn("input min-h-[132px] font-mono text-[13px] leading-relaxed", errors.work && "input-error")}
                  aria-invalid={Boolean(errors.work)}
                  aria-describedby={errors.work ? "hw-work-error" : "hw-work-hint"}
                  maxLength={4000}
                />
                {errors.work ? (
                  <p id="hw-work-error" className="error-text" role="alert"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{errors.work}</span></p>
                ) : (
                  <p id="hw-work-hint" className="hint">Write the steps you have so far, even if they feel rough. I’ll point to the first place to check — I won’t dump a final answer.</p>
                )}
              </div>
            )}

            <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-line bg-paper/50 p-4 sm:flex-row sm:items-start sm:justify-between">
              <label className="flex cursor-pointer items-start gap-3">
                <input type="checkbox" checked={graded} onChange={(event) => chooseGraded(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" aria-describedby="hw-graded-hint" />
                <span>
                  <span className="block text-sm font-semibold text-ink">This is graded work I plan to submit</span>
                  <span id="hw-graded-hint" className="mt-0.5 block text-xs leading-relaxed text-muted">Hints, concepts, and work-checks only. No full walkthrough, no final answer. {integrityOn ? "Integrity mode is on in Settings." : "Integrity mode is off in Settings, but graded work is still protected here."}</span>
                </span>
              </label>
              {graded && <span className="chip-lemon shrink-0 self-start"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Integrity guard on</span>}
            </div>

            {errors.general && <InlineNotice tone="danger" className="mt-4">{errors.general}</InlineNotice>}

            <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs leading-relaxed text-muted">
                {graded ? "Graded: you get up to 3 hints and a check of your own steps." : mode === "hint_first" ? "Start with Hint 1. Ask for the next hint only when you’ve tried it." : mode === "walkthrough" ? "Walkthrough shows every step and the answer. Try the similar problems after." : "Write at least one step, then ask for a check."}
              </p>
              <Button size="lg" onClick={solve} loading={busy === "solve"} disabled={Boolean(busy)} icon={busy === "solve" ? undefined : mode === "check_work" ? <Check className="h-4 w-4" /> : <Play className="h-4 w-4" />} className="shrink-0">
                {busy === "solve" ? "Thinking…" : mode === "hint_first" ? "Give me Hint 1" : mode === "walkthrough" ? "Show me the steps" : "Check my work"}
              </Button>
            </div>
          </Card>

          {/* ----------------------------- Loading --------------------------- */}
          {busy === "solve" && (
            <Card className="p-5 sm:p-6" role="status" aria-live="polite">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /></span>
                <div>
                  <p className="text-sm font-bold text-ink">{mode === "hint_first" ? "Choosing the smallest useful nudge…" : mode === "walkthrough" ? "Writing out the steps…" : "Reading your work carefully…"}</p>
                  <p className="mt-0.5 text-xs text-muted">Working through the method, not just the answer.</p>
                </div>
              </div>
              <div className="mt-4 space-y-2.5">
                <div className="skeleton h-4 w-2/3" />
                <div className="skeleton h-4 w-full" />
                <div className="skeleton h-4 w-4/5" />
              </div>
            </Card>
          )}

          {/* ----------------------------- Result ----------------------------- */}
          <div ref={resultRef} className="scroll-mt-24">
            {result && (
              <Card className="animate-fade-up overflow-hidden">
                <div className="border-b border-line bg-paper/50 px-5 py-4 sm:px-6">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone="primary">{MODE_LABEL[effectiveMode] ?? effectiveMode}</Pill>
                    <Pill tone="lemon">{result.concept}</Pill>
                    <Pill tone="muted" className="capitalize">{result.subject}</Pill>
                    {result.mock && <Pill tone="muted">Mock AI</Pill>}
                  </div>
                  <h2 className="mt-2.5 font-display text-3xl leading-[1.05] text-ink">
                    {effectiveMode === "hint_first" ? `Hint ${hintLevel} of 3` : effectiveMode === "walkthrough" ? "Step-by-step walkthrough" : "First thing to check"}
                  </h2>
                </div>
                <div className="space-y-5 px-5 py-5 sm:px-6">
                  {(result.integrityNotice || forcedToHints) && (
                    <InlineNotice tone="warning">
                      <strong className="font-semibold">Integrity guard.</strong> {result.integrityNotice || "Graded work gets hints and concept explanations only, so this is Hint first instead of a full walkthrough."}
                    </InlineNotice>
                  )}

                  {/* Hint first */}
                  {effectiveMode === "hint_first" && (
                    <div>
                      <ol className="space-y-3">
                        {(result.hints ?? []).map((hint, index) => (
                          <li key={index} className={cn("rounded-2xl border p-4", index === (result.hints?.length ?? 0) - 1 ? "border-primary/25 bg-primary/[0.045]" : "border-line bg-paper/40")}>
                            <div className="flex items-start gap-3">
                              <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-bold", index === (result.hints?.length ?? 0) - 1 ? "bg-primary text-primary-ink" : "bg-surface text-ink")}>
                                {index + 1}
                              </span>
                              <div className="min-w-0 flex-1">
                                {index === (result.hints?.length ?? 0) - 1 && <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-primary">Start here</p>}
                                <Markdown className="text-[15px]">{hint}</Markdown>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ol>
                      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-xs leading-relaxed text-muted">
                          {result.hasMoreHints ? "Try the hint in your own work first. Ask for the next one only when you’re stuck again." : "That’s all three hints. You have the setup — finish the calculation yourself, then check with your class notes."}
                        </p>
                        {result.hasMoreHints && (
                          <Button onClick={nextHint} loading={busy === "hint"} disabled={Boolean(busy)} icon={busy === "hint" ? undefined : <ChevronRight className="h-4 w-4" />} className="shrink-0">
                            {busy === "hint" ? "Thinking…" : `Next hint (${Math.min(3, hintLevel + 1)} of 3)`}
                          </Button>
                        )}
                      </div>
                      {!result.hasMoreHints && !graded && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-paper px-3.5 py-3 text-xs text-muted">
                          <span>Finished it and want to compare methods?</span>
                          <button type="button" className="link" onClick={() => { setMode("walkthrough"); toast("Walkthrough selected. Press the button to see the steps.", "info"); problemRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }}>
                            Switch to Walkthrough
                          </button>
                          <span>or</span>
                          <button type="button" className="link" onClick={() => { setMode("check_work"); toast("Check my work selected. Write your steps to get a check.", "info"); }}>
                            have your steps checked
                          </button>
                          .
                        </div>
                      )}
                    </div>
                  )}

                  {/* Walkthrough */}
                  {effectiveMode === "walkthrough" && (
                    <div>
                      <ol className="space-y-3">
                        {(result.steps ?? []).map((step, index) => (
                          <li key={index} className="flex items-start gap-3 rounded-2xl border border-line bg-paper/40 p-4">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-ink text-sm font-bold text-paper">{index + 1}</span>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-ink">{step.title}</p>
                              <Markdown className="mt-1 text-[15px]">{step.detail}</Markdown>
                            </div>
                          </li>
                        ))}
                      </ol>
                      {result.answer && (
                        <div className="mt-4 rounded-2xl border-2 border-ink bg-lemon/50 p-4">
                          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-ink/65">Final answer</p>
                          <Markdown className="text-[15px] text-[#12151f]">{result.answer}</Markdown>
                        </div>
                      )}
                      <p className="mt-3 text-xs leading-relaxed text-muted">
                        Walkthroughs are for learning the method. Close this and try a similar problem below without looking, then check whether your course expects a different form for the answer.
                      </p>
                    </div>
                  )}

                  {/* Check my work */}
                  {effectiveMode === "check_work" && (
                    <div>
                      {result.firstError && (
                        <div className="rounded-2xl border border-warning/40 bg-warning/[0.10] p-4">
                          <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-ink/65"><TriangleAlert className="h-3.5 w-3.5 text-warning" aria-hidden="true" /> Point to check first</p>
                          <Markdown className="mt-1.5 text-[15px]">{result.firstError}</Markdown>
                        </div>
                      )}
                      {(result.hints?.length ?? 0) > 0 && (
                        <div className="mt-4">
                          <p className="section-label mb-2">A nudge to fix it yourself</p>
                          <Markdown className="text-[15px]">{result.hints![0]}</Markdown>
                        </div>
                      )}
                      <p className="mt-3 text-xs leading-relaxed text-muted">Fix that step and run “Check my work” again with your updated steps. I won’t hand you the final answer.</p>
                    </div>
                  )}

                  {/* Concept explanation shared by all modes */}
                  {result.conceptExplanation && (
                    <div className="rounded-2xl border border-line bg-surface p-4">
                      <p className="mb-1.5 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-muted"><Lightbulb className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> The idea behind it</p>
                      <Markdown className="text-[15px]">{result.conceptExplanation}</Markdown>
                    </div>
                  )}

                  {/* Similar practice problems */}
                  {(result.similarProblems?.length ?? 0) > 0 && (
                    <div>
                      <SectionTitle title="Try one like it" description="2–3 similar problems with hints. Practice on your own before looking at a hint." />
                      <div className="grid gap-3 sm:grid-cols-2">
                        {result.similarProblems!.map((item, index) => {
                          const shown = revealedPractice.includes(index);
                          return (
                            <div key={index} className="flex flex-col rounded-2xl border border-line bg-paper/40 p-4">
                              <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Practice {index + 1}</p>
                              <Markdown className="text-[15px]">{item.problem}</Markdown>
                              <div className="mt-auto pt-3">
                                <button type="button" onClick={() => togglePracticeHint(index)} aria-expanded={shown} className="btn-secondary btn-sm">
                                  {shown ? <X className="h-3.5 w-3.5" aria-hidden="true" /> : <Lightbulb className="h-3.5 w-3.5 text-primary" aria-hidden="true" />}
                                  {shown ? "Hide hint" : "Show hint"}
                                </button>
                                {shown && <p className="mt-2.5 rounded-xl bg-surface px-3 py-2.5 text-sm leading-relaxed text-ink">{item.hint}</p>}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <p className="flex items-start gap-2 rounded-xl bg-paper px-3.5 py-3 text-[11px] leading-relaxed text-muted">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                    {result.mock
                      ? "Mock AI gives a structured method you can follow, but it cannot verify every calculation. Check numbers and units against your class notes. Add a real AI key on the server for deeper help."
                      : "AI can make mistakes, especially with arithmetic and notation. Check each step against your class notes before you write it down."}
                  </p>
                </div>
              </Card>
            )}
          </div>
        </div>

        {/* ------------------------------ Side rail --------------------------- */}
        <aside className="space-y-5 lg:col-span-4">
          <Card className="p-5">
            <p className="section-label">How the modes work</p>
            <ul className="mt-3 space-y-3">
              {MODES.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.id} className="flex items-start gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-paper text-primary"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                    <div>
                      <p className="text-sm font-bold text-ink">{item.label}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.description}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 rounded-xl border border-dashed border-line bg-paper/50 px-3.5 py-3 text-xs leading-relaxed text-muted">
              <strong className="font-semibold text-ink">Integrity mode is {integrityOn ? "on" : "off"}.</strong>{" "}
              {integrityOn
                ? "AI teaches the method and gives feedback. Mark graded work so the server locks out full solutions."
                : "You turned integrity mode off in Settings for practice. Graded work is still protected whenever you tick the box."}{" "}
              <Link to="/settings?tab=ai" className="link">Change in Settings</Link>
            </div>
          </Card>

          {/* History */}
          <Card className="p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">Recent problems</p>
                <h2 className="mt-1 text-[15px] font-bold text-ink">Pick up where you left off</h2>
              </div>
              {sessions.length > 0 && (
                <button type="button" onClick={() => setClearOpen(true)} className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label="Clear practice history" title="Clear history">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <SaveBadge state={saveState} error={saveError} savedAt={savedAt} onRetry={() => void saveNow()} />

            {stateLoading && !stateData && (
              <div className="mt-3 space-y-2" role="status" aria-label="Loading history">
                {[0, 1].map((i) => <div key={i} className="skeleton h-16 w-full" />)}
              </div>
            )}
            {stateError && !stateData && <ErrorState message={stateError} onRetry={reload} className="mt-3 !p-4" />}
            {!stateLoading && !stateError && sessions.length === 0 && (
              <div className="mt-3 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
                <span className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-surface text-primary"><History className="h-5 w-5" aria-hidden="true" /></span>
                <p className="text-sm font-semibold text-ink">No problems yet</p>
                <p className="mx-auto mt-1 max-w-[230px] text-xs leading-relaxed text-muted">Your last 20 problems show up here so you can come back and try them on your own later.</p>
              </div>
            )}
            {sessions.length > 0 && (
              <ul className="mt-3 space-y-2">
                {sessions.map((item) => (
                  <li key={item.id} className="group relative rounded-xl border border-line bg-paper/40 px-3.5 py-3 transition hover:border-primary/35">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-ink">{item.concept}</p>
                        <p className="mt-0.5 line-clamp-1 text-xs text-muted">{item.problem}</p>
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-semibold text-muted">
                          <span className="capitalize">{item.subject}</span>
                          <span>·</span>
                          <span>{MODE_LABEL[item.mode] ?? item.mode}</span>
                          <span>·</span>
                          <span className="font-medium">{timeAgo(item.createdAt)}</span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteSession(item.id)}
                        className="btn-icon h-7 w-7 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                        aria-label={`Remove ${item.concept} from history`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <button type="button" onClick={() => reopenSession(item)} className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-primary">
                      <RotateCcw className="h-3 w-3" aria-hidden="true" /> Reopen problem
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-5">
            <p className="section-label">Still stuck on the idea?</p>
            <p className="mt-2 text-xs leading-relaxed text-muted">Ask the AI buddy to explain the concept with an analogy, a worked example from a different problem, or a step-by-step picture.</p>
            <Link to="/ai" className="btn-secondary btn-sm mt-3"><Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> Open AI buddy</Link>
          </Card>
        </aside>
      </div>

      <ConfirmDialog open={clearOpen} onClose={() => setClearOpen(false)} onConfirm={clearHistory} title="Clear practice history?" confirmLabel="Clear history">
        <p>This removes all saved problem titles from your history. It does not delete any notes or cards.</p>
      </ConfirmDialog>
    </div>
  );
}

function SaveBadge({ state, error, savedAt, onRetry }: { state: "saved" | "dirty" | "saving" | "error" | "offline"; error: string; savedAt: string | null; onRetry: () => void }) {
  if (state === "error") {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[11px] font-medium text-danger" role="alert">
        <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">{error || "History is not saved yet."}</span>
        <button type="button" className="font-bold underline underline-offset-2" onClick={onRetry}>Retry</button>
      </div>
    );
  }
  return (
    <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-muted" role="status" aria-live="polite">
      {state === "saving" ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : state === "dirty" ? <PencilLine className="h-3 w-3" aria-hidden="true" /> : state === "offline" ? <Upload className="h-3 w-3" aria-hidden="true" /> : <Check className="h-3 w-3 text-success" aria-hidden="true" />}
      {state === "saving" ? "Saving history…" : state === "dirty" ? "Unsaved changes" : state === "offline" ? "Saved offline — syncs later" : savedAt ? `Saved ${timeAgo(savedAt)}` : "Saved"}
    </p>
  );
}
