import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  BookOpen, CalendarDays, Check, CheckCircle2, Copy, Eye, EyeOff, Layers, Mic, Plus,
  Play, Printer, RotateCcw, Sparkles, Square, Timer, Trash2, Upload, Users,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle, useNow } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { useModuleState } from "../lib/useModuleState";
import { PhotoTextUpload } from "../components/PhotoTextUpload";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import {
  Button, Card, ErrorState, Field, InlineNotice, Input, LoadingState, PageHeader, Pill,
  ProgressBar, Select, Tabs, Textarea,
} from "../components/ui";
import { addDaysToKey, dateKeyLocal, daysBetweenKeys } from "../lib/collegeTools";
import {
  PARTICIPATION_LABEL, PARTICIPATION_TYPES, STUDY_GROUP_STATUS_LABEL, STUDY_HUB_LIMITS, cardsToCsv, groupCardsByDeck,
  createPracticeExam, emptyStudyToolsState, extractPptxSlides, formatPageRange, formulaSheetText,
  gradeExam, keywordCoverage, localTeachBackGaps, mistakeDueState,
  nextRetestDate, normalizeStudyToolsState, normalizeTeachBackResult, parsePageRange,
  questionTypeLabel, sanitizeFlashcards, sanitizeQuizQuestions, sortMistakes, type ChapterQuiz,
  type ExamAttempt, type HubCard, type MistakeItem, type OcclusionLabel, type OcclusionSet,
  type OfficeSession, type ParticipationType, type PracticeExam, type QuizQuestion, type StudyGroup,
  type StudyGroupStatus, type StudyHubState, type TeachBackGap, type TeachBackSession,
} from "../lib/studyHub";
import { cn, formatClock, formatDate, formatDateTime, uid } from "../lib/utils";

/* ================================ TYPES =============================== */

type HubTab = "practice" | "review" | "cards" | "class" | "chapters";
type ToastFn = (message: string, tone?: "default" | "success" | "danger" | "info") => void;
type UpdateFn = (updater: (current: StudyHubState) => StudyHubState) => StudyHubState;
type SectionProps = { state: StudyHubState; update: UpdateFn; toast: ToastFn };

const TABS: { id: HubTab; label: string; icon: React.ReactNode }[] = [
  { id: "practice", label: "Practice", icon: <Timer className="h-3.5 w-3.5" /> },
  { id: "review", label: "Review", icon: <RotateCcw className="h-3.5 w-3.5" /> },
  { id: "cards", label: "Cards & sheets", icon: <Layers className="h-3.5 w-3.5" /> },
  { id: "class", label: "Class", icon: <Users className="h-3.5 w-3.5" /> },
  { id: "chapters", label: "Chapters", icon: <BookOpen className="h-3.5 w-3.5" /> },
];

const WHY_OPTIONS: { value: string; label: string }[] = [
  { value: "concept", label: "I did not know the idea" },
  { value: "forgot", label: "I forgot it" },
  { value: "careless", label: "Careless slip" },
  { value: "guessed", label: "I guessed" },
  { value: "time", label: "I ran out of time" },
  { value: "misread", label: "I misread the question" },
  { value: "other", label: "Other" },
];

const WHY_LABEL: Record<string, string> = Object.fromEntries(WHY_OPTIONS.map((item) => [item.value, item.label]));

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function WordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function EmptyHint({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-sm leading-relaxed text-muted">
      {children}
    </p>
  );
}

function ToolHeading({ title, hint, icon }: { title: string; hint?: string; icon?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      {icon && <span className="icon-tile h-9 w-9 shrink-0 rounded-xl">{icon}</span>}
      <div>
        <h2 className="text-[15px] font-bold tracking-[-0.01em] text-ink">{title}</h2>
        {hint && <p className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</p>}
      </div>
    </div>
  );
}

/* ============================== SPEECH ================================ */

interface SpeechAlternative { transcript: string }
interface SpeechResult { isFinal: boolean; 0: SpeechAlternative }
interface SpeechResultEvent { resultIndex: number; results: ArrayLike<SpeechResult> }
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

/* ============================ PRACTICE ================================ */

function PracticeSection({ state, update, toast }: SectionProps) {
  const [source, setSource] = useState("");
  const [title, setTitle] = useState("");
  const [count, setCount] = useState("6");
  const [minutes, setMinutes] = useState("15");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mockUsed, setMockUsed] = useState(false);
  const [manual, setManual] = useState<QuizQuestion[]>([]);
  const [mPrompt, setMPrompt] = useState("");
  const [mOptions, setMOptions] = useState(["", "", "", ""]);
  const [mCorrect, setMCorrect] = useState("0");
  const [mWhy, setMWhy] = useState("");
  const [mTopic, setMTopic] = useState("");
  const [active, setActive] = useState<{ exam: PracticeExam; endsAt: number; answers: Record<string, number | null> } | null>(null);
  const [submitted, setSubmitted] = useState<{ exam: PracticeExam; answers: Record<string, number | null>; correct: number; total: number; percent: number; seconds: number } | null>(null);
  const now = useNow(1000);

  const submit = (exam: PracticeExam, answers: Record<string, number | null>, secondsSpent: number) => {
    const graded = gradeExam(exam.questions, answers);
    const attempt: ExamAttempt = {
      id: uid("try"),
      examId: exam.id,
      title: exam.title,
      takenAt: new Date().toISOString(),
      correct: graded.correct,
      total: graded.total,
      percent: graded.percent,
      seconds: clampNumber(Math.round(secondsSpent), 0, 86_400),
    };
    update((current) => ({ ...current, attempts: [attempt, ...current.attempts].slice(0, STUDY_HUB_LIMITS.attempts) }));
    setSubmitted({ exam, answers, ...graded, seconds: attempt.seconds });
    setActive(null);
    toast(`Exam turned in: ${graded.percent}% (${graded.correct} of ${graded.total}).`, "success");
  };

  useEffect(() => {
    if (!active) return;
    if (now.getTime() >= active.endsAt) {
      submit(active.exam, active.answers, active.exam.minutes * 60);
    }
    // submit is re-created each render and reads the latest state; only the clock and the active exam should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, active]);

  const remaining = active ? Math.max(0, Math.ceil((active.endsAt - now.getTime()) / 1000)) : 0;

  const addManual = () => {
    if (!mPrompt.trim()) {
      setError("Write the question first.");
      return;
    }
    const filled = mOptions.map((text, index) => ({ text: text.trim(), index })).filter((item) => item.text);
    const picked = Number(mCorrect);
    const correctInFilled = filled.findIndex((item) => item.index === picked);
    if (filled.length < 2 || correctInFilled < 0) {
      setError("Add at least two answer choices and pick the correct one. The correct choice cannot be blank.");
      return;
    }
    const question: QuizQuestion = {
      id: uid("q"),
      type: "multiple_choice",
      prompt: mPrompt.trim().slice(0, 2000),
      options: filled.map((item) => item.text.slice(0, 500)),
      correctIndex: correctInFilled,
      answer: filled[correctInFilled].text.slice(0, 500),
      explanation: mWhy.trim().slice(0, 2000),
      topic: mTopic.trim().slice(0, 80),
      page: null,
    };
    setManual((current) => [...current, question].slice(0, 20));
    setMPrompt("");
    setMOptions(["", "", "", ""]);
    setMCorrect("0");
    setMWhy("");
    setMTopic("");
    setError("");
    toast("Question added to your draft exam.", "success");
  };

  const startManualExam = () => {
    if (manual.length === 0) {
      setError("Add at least one question by hand first.");
      return;
    }
    const mins = clampNumber(Number(minutes) || 10, 1, 180);
    const exam = createPracticeExam({ title: title.trim() || "My practice exam", source: "", minutes: mins, questions: manual });
    update((current) => ({ ...current, exams: [exam, ...current.exams].slice(0, STUDY_HUB_LIMITS.exams) }));
    setManual([]);
    setSubmitted(null);
    setError("");
    setActive({ exam, endsAt: Date.now() + exam.minutes * 60_000, answers: {} });
    toast("Exam started. Good luck.", "success");
  };

  const generateExam = async () => {
    const text = source.trim();
    if (text.length < 40) {
      setError("Add a few sentences of notes, or upload a photo of them, first.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    setMockUsed(false);
    setSubmitted(null);
    try {
      const response = await api<{ result?: unknown; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: {
          task: "quiz",
          payload: {
            text: text.slice(0, 8000),
            count: clampNumber(Number(count) || 6, 3, 20),
            title: title.trim() || "Practice exam",
            difficulty: "medium",
          },
          includeContext: false,
        },
        cache: false,
        queue: false,
      });
      const parsed = sanitizeQuizQuestions(response.result, { fallbackTitle: title.trim() || "Practice exam", multipleChoiceOnly: true });
      if (parsed.questions.length === 0) {
        setError("The reply had no multiple-choice questions. Add a question by hand, or try again with more text.");
        return;
      }
      const exam = createPracticeExam({
        title: title.trim() || parsed.title,
        source: text.slice(0, 4000),
        minutes: clampNumber(Number(minutes) || 15, 1, 180),
        questions: parsed.questions,
      });
      update((current) => ({ ...current, exams: [exam, ...current.exams].slice(0, STUDY_HUB_LIMITS.exams) }));
      setMockUsed(Boolean(response.mock));
      setNotice(
        parsed.dropped > 0
          ? `${parsed.questions.length} multiple-choice questions are ready. ${parsed.dropped} open-ended question${parsed.dropped === 1 ? " was" : "s were"} left out because the timer grades by one choice.`
          : `${parsed.questions.length} questions are ready. Check them as you go.`,
      );
      setActive({ exam, endsAt: Date.now() + exam.minutes * 60_000, answers: {} });
    } catch (err) {
      const message = errorMessage(err);
      setError(message || "Could not build the exam. Add questions by hand below.");
    } finally {
      setBusy(false);
    }
  };

  const startSaved = (exam: PracticeExam) => {
    setSubmitted(null);
    setError("");
    setNotice("");
    setMockUsed(false);
    setActive({ exam, endsAt: Date.now() + exam.minutes * 60_000, answers: {} });
  };

  const deleteExam = (examId: string) => {
    update((current) => ({ ...current, exams: current.exams.filter((exam) => exam.id !== examId) }));
    toast("Saved exam removed.", "info");
  };

  return (
    <div className="space-y-5">
      {submitted && (
        <Card className="p-5 sm:p-6" aria-labelledby="exam-review-title">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="section-label">Exam review</p>
              <h2 id="exam-review-title" className="mt-1 font-display text-2xl leading-tight text-ink">{submitted.exam.title}</h2>
              <p className="mt-1 text-xs text-muted">
                {submitted.correct} of {submitted.total} correct · {formatClock(submitted.seconds)} used
              </p>
            </div>
            <div className="text-right">
              <p className={cn("font-display text-5xl leading-none", submitted.percent >= 80 ? "text-success" : submitted.percent >= 60 ? "text-ink" : "text-danger")}>{submitted.percent}%</p>
              <Button className="mt-2" size="sm" variant="secondary" onClick={() => setSubmitted(null)}>Back to practice</Button>
            </div>
          </div>
          <ol className="mt-5 space-y-4">
            {submitted.exam.questions.map((question, index) => {
              const chosen = submitted.answers[question.id];
              const isRight = chosen === question.correctIndex;
              return (
                <li key={question.id} className="rounded-xl border border-line bg-paper/40 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-ink">
                      <span className="mr-1.5 text-muted">{index + 1}.</span>
                      {question.prompt}
                    </p>
                    <Pill tone={isRight ? "success" : "danger"}>{chosen === undefined || chosen === null ? "Skipped" : isRight ? "Correct" : "Not quite"}</Pill>
                  </div>
                  <ul className="mt-3 space-y-1.5">
                    {question.options.map((option, optionIndex) => {
                      const correct = optionIndex === question.correctIndex;
                      const picked = optionIndex === chosen;
                      return (
                        <li
                          key={optionIndex}
                          className={cn(
                            "rounded-lg border px-3 py-1.5 text-sm",
                            correct ? "border-success/40 bg-success/10 font-semibold text-ink" : picked ? "border-danger/40 bg-danger/10 text-ink" : "border-line bg-surface text-muted",
                          )}
                        >
                          <span className="mr-1.5 font-bold">{String.fromCharCode(65 + optionIndex)}.</span>
                          {option}
                          {correct && <span className="ml-2 text-[11px] font-bold text-success">Correct answer</span>}
                          {picked && !correct && <span className="ml-2 text-[11px] font-bold text-danger">Your pick</span>}
                        </li>
                      );
                    })}
                  </ul>
                  {question.explanation && <p className="mt-2 text-xs leading-relaxed text-muted"><strong className="text-ink">Why:</strong> {question.explanation}</p>}
                </li>
              );
            })}
          </ol>
        </Card>
      )}

      {active ? (
        <Card className="p-5 sm:p-6" aria-labelledby="active-exam-title">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="section-label">Timed practice exam</p>
              <h2 id="active-exam-title" className="mt-1 text-lg font-bold text-ink">{active.exam.title}</h2>
              <p className="mt-0.5 text-xs text-muted">
                {active.exam.questions.length} question{active.exam.questions.length === 1 ? "" : "s"} · {Object.values(active.answers).filter((value) => value !== null && value !== undefined).length} answered
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span role="timer" aria-label={`${remaining} seconds left`} className={cn("font-display text-4xl leading-none tabular-nums", remaining <= 60 ? "text-danger" : "text-ink")}>
                {formatClock(remaining)}
              </span>
            </div>
          </div>
          {notice && (
            <InlineNotice tone={mockUsed ? "mock" : "info"} className="mt-3">
              {mockUsed ? "Mock AI made these questions, so they are simpler than a real exam. " : ""}{notice}
            </InlineNotice>
          )}
          <div className="mt-4 space-y-4">
            {active.exam.questions.map((question, index) => (
              <fieldset key={question.id} className="rounded-xl border border-line bg-paper/40 p-4">
                <legend className="sr-only">Question {index + 1}</legend>
                <p className="text-sm font-semibold text-ink">
                  <span className="mr-1.5 text-muted">{index + 1}.</span>
                  {question.prompt}
                </p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {question.options.map((option, optionIndex) => {
                    const chosen = active.answers[question.id] === optionIndex;
                    return (
                      <button
                        key={optionIndex}
                        type="button"
                        aria-pressed={chosen}
                        onClick={() => setActive((current) => (current ? { ...current, answers: { ...current.answers, [question.id]: optionIndex } } : current))}
                        className={cn(
                          "flex items-start gap-2 rounded-xl border px-3 py-2.5 text-left text-sm transition",
                          chosen ? "border-primary bg-primary/10 font-semibold text-ink" : "border-line bg-surface text-ink hover:border-primary/40",
                        )}
                      >
                        <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold", chosen ? "border-primary bg-primary text-white" : "border-line text-muted")}>
                          {String.fromCharCode(65 + optionIndex)}
                        </span>
                        <span>{option}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" size="sm" onClick={() => { setActive(null); toast("Exam canceled. It stays in your saved exams.", "info"); }}>
              Cancel exam
            </Button>
            <Button onClick={() => submit(active.exam, active.answers, active.exam.minutes * 60 - remaining)} icon={<Check className="h-4 w-4" />}>
              Submit exam
            </Button>
          </div>
        </Card>
      ) : (
        <>
          <Card className="p-5 sm:p-6">
            <ToolHeading
              title="Timed practice exam from a note or photo"
              hint="Paste notes, or upload a photo or PDF to add its text. AI writes multiple-choice questions and the timer grades them for you."
              icon={<Timer className="h-4 w-4" />}
            />
            <div className="space-y-4">
              <div>
                <label htmlFor="exam-source" className="label">Notes or chapter text</label>
                <Textarea
                  id="exam-source"
                  value={source}
                  onChange={(event) => { setSource(event.target.value); setError(""); }}
                  placeholder="Paste your notes here. A few paragraphs work well."
                  className="min-h-[130px]"
                  maxLength={20_000}
                />
              </div>
              <PhotoTextUpload onText={(text) => { setSource((previous) => `${previous.trim() ? `${previous.trim()}\n\n` : ""}${text}`.slice(0, 20_000)); setError(""); }} />
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Exam title" htmlFor="exam-title" optional>
                  <Input id="exam-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Bio unit 3" maxLength={160} />
                </Field>
                <Field label="Questions" htmlFor="exam-count" hint="3 to 20">
                  <Input id="exam-count" type="number" min={3} max={20} value={count} onChange={(event) => setCount(event.target.value)} />
                </Field>
                <Field label="Minutes" htmlFor="exam-minutes" hint="1 to 180">
                  <Input id="exam-minutes" type="number" min={1} max={180} value={minutes} onChange={(event) => setMinutes(event.target.value)} />
                </Field>
              </div>
              {error && <InlineNotice tone="danger">{error}</InlineNotice>}
              {notice && <InlineNotice tone={mockUsed ? "mock" : "info"}>{mockUsed ? "Mock AI made these questions, so they are simpler than a real exam. " : ""}{notice}</InlineNotice>}
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void generateExam()} loading={busy} icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>
                  {busy ? "Building exam…" : "Build and start exam"}
                </Button>
                <p className="text-[11px] leading-relaxed text-muted">The timer starts right away. You can cancel and try again.</p>
              </div>
            </div>
          </Card>

          <Card className="p-5 sm:p-6">
            <details>
              <summary className="cursor-pointer text-[15px] font-bold text-ink">Add questions by hand</summary>
              <p className="mt-1 text-xs leading-relaxed text-muted">Use this when AI is offline or you want exact questions from a worksheet.</p>
              <div className="mt-4 space-y-4">
                <Field label="Question" htmlFor="manual-prompt">
                  <Input id="manual-prompt" value={mPrompt} onChange={(event) => setMPrompt(event.target.value)} placeholder="What is…" maxLength={2000} />
                </Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  {mOptions.map((option, index) => (
                    <Field key={index} label={`Choice ${String.fromCharCode(65 + index)}`} htmlFor={`manual-option-${index}`}>
                      <Input
                        id={`manual-option-${index}`}
                        value={option}
                        onChange={(event) => setMOptions((current) => current.map((item, itemIndex) => (itemIndex === index ? event.target.value : item)))}
                        placeholder={index < 2 ? "Required" : "Optional"}
                        maxLength={500}
                      />
                    </Field>
                  ))}
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Correct choice" htmlFor="manual-correct">
                    <Select id="manual-correct" value={mCorrect} onChange={(event) => setMCorrect(event.target.value)}>
                      {["A", "B", "C", "D"].map((letter, index) => <option key={letter} value={String(index)}>{letter}</option>)}
                    </Select>
                  </Field>
                  <Field label="Topic" htmlFor="manual-topic" optional>
                    <Input id="manual-topic" value={mTopic} onChange={(event) => setMTopic(event.target.value)} placeholder="e.g. Mitosis" maxLength={80} />
                  </Field>
                  <Field label="Why it is right" htmlFor="manual-why" optional>
                    <Input id="manual-why" value={mWhy} onChange={(event) => setMWhy(event.target.value)} placeholder="Short explanation" maxLength={2000} />
                  </Field>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" onClick={addManual} icon={<Plus className="h-4 w-4" />}>Add question</Button>
                  <Button type="button" onClick={startManualExam} disabled={manual.length === 0} icon={<Play className="h-4 w-4" />}>
                    Start exam with {manual.length} question{manual.length === 1 ? "" : "s"}
                  </Button>
                </div>
                {manual.length > 0 && (
                  <ol className="space-y-1.5">
                    {manual.map((question, index) => (
                      <li key={question.id} className="flex items-start justify-between gap-2 rounded-lg border border-line bg-paper/40 px-3 py-2 text-sm">
                        <span className="min-w-0"><span className="mr-1.5 font-semibold text-muted">{index + 1}.</span>{question.prompt}</span>
                        <button type="button" className="btn-icon h-7 w-7 shrink-0" aria-label={`Remove question ${index + 1}`} onClick={() => setManual((current) => current.filter((item) => item.id !== question.id))}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </details>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="p-5">
              <ToolHeading title="Saved exams" hint="Start one again whenever you want another try." />
              {state.exams.length === 0 ? (
                <EmptyHint>No saved exams yet. Build one from your notes above.</EmptyHint>
              ) : (
                <ul className="space-y-2">
                  {state.exams.slice(0, 8).map((exam) => (
                    <li key={exam.id} className="flex items-center gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink">{exam.title}</p>
                        <p className="text-[11px] text-muted">{exam.questions.length} questions · {exam.minutes} min · {formatDate(exam.createdAt)}</p>
                      </div>
                      <Button size="sm" variant="secondary" onClick={() => startSaved(exam)} icon={<Play className="h-3.5 w-3.5" />}>Start</Button>
                      <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete exam ${exam.title}`} onClick={() => deleteExam(exam.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {state.exams.length > 8 && <p className="mt-2 text-[11px] text-muted">Showing the 8 newest of {state.exams.length} saved exams.</p>}
            </Card>

            <Card className="p-5">
              <ToolHeading title="Recent attempts" hint="Scores from your timed exams. Retake one to see progress." />
              {state.attempts.length === 0 ? (
                <EmptyHint>No attempts yet. Finish an exam to see your score here.</EmptyHint>
              ) : (
                <ul className="space-y-2">
                  {state.attempts.slice(0, 8).map((attempt) => (
                    <li key={attempt.id} className="flex items-center gap-3 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                      <span className={cn("flex h-10 w-12 shrink-0 items-center justify-center rounded-lg text-sm font-bold", attempt.percent >= 80 ? "bg-success/15 text-success" : attempt.percent >= 60 ? "bg-lemon text-[#12151f]" : "bg-danger/10 text-danger")}>
                        {attempt.percent}%
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink">{attempt.title}</p>
                        <p className="text-[11px] text-muted">{attempt.correct}/{attempt.total} correct · {formatDate(attempt.takenAt)}{attempt.seconds > 0 ? ` · ${formatClock(attempt.seconds)}` : ""}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

/* ============================== REVIEW ================================ */

function MistakeJournal({ state, update, toast }: SectionProps) {
  const todayKey = dateKeyLocal();
  const [question, setQuestion] = useState("");
  const [course, setCourse] = useState("");
  const [topic, setTopic] = useState("");
  const [why, setWhy] = useState("concept");
  const [fix, setFix] = useState("");
  const [error, setError] = useState("");
  const [retestOpen, setRetestOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const addMistake = () => {
    if (!question.trim()) {
      setError("Write the question or idea you missed.");
      return;
    }
    const item: MistakeItem = {
      id: uid("mistake"),
      question: question.trim().slice(0, 1000),
      course: course.trim().slice(0, 80),
      topic: topic.trim().slice(0, 80),
      why,
      fix: fix.trim().slice(0, 1000),
      createdAt: new Date().toISOString(),
      stage: 0,
      nextRetest: addDaysToKey(todayKey, 1),
      history: [],
    };
    update((current) => ({ ...current, mistakes: [item, ...current.mistakes].slice(0, STUDY_HUB_LIMITS.mistakes) }));
    setQuestion("");
    setCourse("");
    setTopic("");
    setWhy("concept");
    setFix("");
    setError("");
    toast("Added to your mistake journal. First retest is tomorrow.", "success");
  };

  const recordRetest = (item: MistakeItem, result: "got" | "missed") => {
    const next = nextRetestDate(todayKey, item.stage, result);
    update((current) => ({
      ...current,
      mistakes: current.mistakes.map((entry) => (entry.id === item.id
        ? { ...entry, stage: next.stage, nextRetest: next.nextRetest, history: [...entry.history, { at: new Date().toISOString(), result }].slice(-30) }
        : entry)),
    }));
    setRetestOpen(null);
    if (result === "got") toast(`Got it. Next retest is ${formatDate(`${next.nextRetest}T12:00:00`, { month: "short", day: "numeric" })}.`, "success");
    else toast("That is okay. It comes back tomorrow for one more check.", "info");
  };

  const removeMistake = (id: string) => {
    update((current) => ({ ...current, mistakes: current.mistakes.filter((item) => item.id !== id) }));
    setRetestOpen(null);
    toast("Removed from your journal.", "info");
  };

  const sorted = useMemo(() => sortMistakes(state.mistakes, todayKey), [state.mistakes, todayKey]);
  const visible = showAll ? sorted : sorted.slice(0, 8);
  const dueCount = sorted.filter((item) => {
    const due = mistakeDueState(item.nextRetest, todayKey);
    return due === "today" || due === "overdue";
  }).length;

  return (
    <Card className="p-5 sm:p-6">
      <ToolHeading
        title="Mistake journal"
        hint="Log each miss with the fix. Blue Book brings it back for a short retest after 1, 3, 7, 16, and 35 days."
        icon={<RotateCcw className="h-4 w-4" />}
      />
      <div className="space-y-4">
        <Field label="Question or idea you missed" htmlFor="mistake-question">
          <Textarea id="mistake-question" value={question} onChange={(event) => { setQuestion(event.target.value); setError(""); }} placeholder="e.g. What is the difference between mitosis and meiosis?" maxLength={1000} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Course" htmlFor="mistake-course" optional>
            <Input id="mistake-course" value={course} onChange={(event) => setCourse(event.target.value)} placeholder="e.g. BIO 101" maxLength={80} />
          </Field>
          <Field label="Topic" htmlFor="mistake-topic" optional>
            <Input id="mistake-topic" value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="e.g. Cell division" maxLength={80} />
          </Field>
          <Field label="Why I missed it" htmlFor="mistake-why">
            <Select id="mistake-why" value={why} onChange={(event) => setWhy(event.target.value)}>
              {WHY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="The fix in my own words" htmlFor="mistake-fix" optional>
          <Textarea id="mistake-fix" value={fix} onChange={(event) => setFix(event.target.value)} placeholder="Write the correct idea so future-you can check it fast." maxLength={1000} />
        </Field>
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={addMistake} icon={<Plus className="h-4 w-4" />}>Add to journal</Button>
          {state.mistakes.length > 0 && (
            <span className="text-xs text-muted">{dueCount > 0 ? `${dueCount} ready to retest now` : "Nothing due today"}</span>
          )}
        </div>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        {sorted.length === 0 ? (
          <EmptyHint>No mistakes logged yet. Log one quiz miss and it will come back for a quick retest tomorrow.</EmptyHint>
        ) : (
          <ul className="space-y-3">
            {visible.map((item) => {
              const due = mistakeDueState(item.nextRetest, todayKey);
              const days = daysBetweenKeys(todayKey, item.nextRetest);
              const dueLabel = due === "overdue" ? `Overdue ${Math.abs(days ?? 0)}d` : due === "today" ? "Due today" : due === "upcoming" ? `In ${days}d` : "No date";
              return (
                <li key={item.id} className="rounded-xl border border-line bg-paper/40 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Pill tone={due === "overdue" || due === "today" ? "danger" : "default"}>{dueLabel}</Pill>
                        {item.course && <Pill tone="primary">{item.course}</Pill>}
                        {item.topic && <span className="text-xs text-muted">{item.topic}</span>}
                      </div>
                      <p className="mt-2 text-sm font-semibold text-ink">{item.question}</p>
                      {item.why && <p className="mt-1 text-xs text-muted">Why I missed it: {WHY_LABEL[item.why] ?? item.why}</p>}
                    </div>
                    <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label="Delete mistake" onClick={() => removeMistake(item.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {retestOpen === item.id ? (
                    <div className="mt-3 rounded-xl border border-primary/20 bg-primary/[0.05] p-3">
                      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-primary">Retest · answer before you peek</p>
                      {item.fix && <p className="mt-2 text-sm leading-relaxed text-ink"><strong>The fix:</strong> {item.fix}</p>}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button size="sm" onClick={() => recordRetest(item, "got")} icon={<Check className="h-3.5 w-3.5" />}>Got it</Button>
                        <Button size="sm" variant="secondary" onClick={() => recordRetest(item, "missed")}>Missed again</Button>
                        <Button size="sm" variant="ghost" onClick={() => setRetestOpen(null)}>Close</Button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted">
                        Next retest {formatDate(`${item.nextRetest}T12:00:00`, { month: "short", day: "numeric" })}
                        {item.history.length > 0 ? ` · ${item.history.length} check${item.history.length === 1 ? "" : "s"}` : ""}
                        {item.history[item.history.length - 1] ? ` · last: ${item.history[item.history.length - 1].result === "got" ? "got it" : "missed"}` : ""}
                      </p>
                      <Button size="sm" variant="secondary" onClick={() => setRetestOpen(item.id)} icon={<RotateCcw className="h-3.5 w-3.5" />}>Retest</Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {sorted.length > 8 && (
          <Button className="mt-3" size="sm" variant="ghost" onClick={() => setShowAll((value) => !value)}>
            {showAll ? "Show fewer" : `Show all ${sorted.length}`}
          </Button>
        )}
      </div>
    </Card>
  );
}

function TeachItBack({ state, update, toast }: SectionProps) {
  const [concept, setConcept] = useState("");
  const [reference, setReference] = useState("");
  const [explanation, setExplanation] = useState("");
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mockNote, setMockNote] = useState("");
  const [localNote, setLocalNote] = useState("");
  const [result, setResult] = useState<TeachBackSession | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechCtor = getSpeechCtor();

  useEffect(() => () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore stop errors on unmount
    }
    recognitionRef.current = null;
  }, []);

  const startDictation = () => {
    if (!speechCtor) {
      setSpeechError("Voice input is not supported in this browser. Type your explanation below instead.");
      return;
    }
    try {
      const recognition = new speechCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-US";
      recognition.onresult = (event) => {
        let finalText = "";
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const item = event.results[index];
          if (item.isFinal && item[0]?.transcript) finalText += `${item[0].transcript} `;
        }
        if (finalText.trim()) {
          setExplanation((previous) => `${previous}${previous.trim() ? " " : ""}${finalText.trim()}`.slice(0, 5000));
        }
      };
      recognition.onerror = () => {
        setSpeechError("Voice input stopped. Check microphone permission, or type below.");
        setListening(false);
        recognitionRef.current = null;
      };
      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
      setSpeechError("");
    } catch {
      setSpeechError("Voice input could not start. Type your explanation below instead.");
      setListening(false);
    }
  };

  const stopDictation = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    setListening(false);
  };

  const checkExplanation = async () => {
    const text = explanation.trim();
    const topic = concept.trim();
    if (!topic) {
      setError("Name the concept you are explaining.");
      return;
    }
    if (WordCount(text) < 8) {
      setError("Write or say at least two sentences in your own words.");
      return;
    }
    setBusy(true);
    setError("");
    setMockNote("");
    setLocalNote("");
    setResult(null);
    const ref = reference.trim().slice(0, 4000);
    let session: TeachBackSession | null = null;
    try {
      const response = await api<{ result?: unknown; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: {
          task: "explain_back",
          payload: { concept: topic, reference: ref, explanation: text.slice(0, 1500), deck: "" },
          includeContext: false,
        },
        cache: false,
        queue: false,
      });
      const parsed = normalizeTeachBackResult(response.result);
      session = {
        id: uid("explain"),
        concept: topic,
        explanation: text,
        summary: parsed.summary,
        strengths: parsed.strengths,
        gaps: parsed.gaps,
        followUp: parsed.followUp,
        method: "ai",
        createdAt: new Date().toISOString(),
      };
      if (response.mock) setMockNote("Mock AI checked this. It only does a light comparison. Add a real AI key for deeper feedback.");
      if (!ref) setLocalNote("Add your notes in the reference box next time so the check can compare details.");
    } catch (err) {
      const message = errorMessage(err);
      const coverage = ref ? keywordCoverage(ref, text) : null;
      session = {
        id: uid("explain"),
        concept: topic,
        explanation: text,
        summary: coverage && coverage.keyTerms.length > 0
          ? `Local check: you mentioned ${coverage.covered.length} of ${coverage.keyTerms.length} key terms from your reference.`
          : ref ? "Local check: there were not enough key terms in the reference to compare." : "Saved without an AI check. Add notes in the reference box to compare next time.",
        strengths: coverage ? coverage.covered.slice(0, 5).map((term) => `Mentioned “${term}”.`) : [],
        gaps: ref ? localTeachBackGaps(ref, text) : [],
        followUp: "Which part still feels unclear? Explain that part next.",
        method: "local",
        createdAt: new Date().toISOString(),
      };
      setLocalNote(`${message ? `${message} ` : ""}Used a local keyword check instead. It is a rough study aid, not a grade.`);
    } finally {
      setBusy(false);
    }
    if (!session) return;
    const saved = session;
    update((current) => ({ ...current, teachBacks: [saved, ...current.teachBacks].slice(0, STUDY_HUB_LIMITS.teachBacks) }));
    setResult(saved);
    toast(saved.method === "ai" ? "Explanation checked." : "Explanation saved with a local check.", "success");
  };

  const coverage = result && reference.trim() ? keywordCoverage(reference, result.explanation) : null;
  const gapRows: TeachBackGap[] = result?.gaps ?? [];

  return (
    <Card className="p-5 sm:p-6">
      <ToolHeading
        title="Teach it back"
        hint="Explain the idea out loud or in writing. AI lists what is right and what is missing. Voice input uses your browser and only works in some browsers."
        icon={<Mic className="h-4 w-4" />}
      />
      <div className="space-y-4">
        <Field label="Concept" htmlFor="teach-concept">
          <Input id="teach-concept" value={concept} onChange={(event) => { setConcept(event.target.value); setError(""); }} placeholder="e.g. Photosynthesis" maxLength={160} />
        </Field>
        <Field label="Your notes or reference answer" htmlFor="teach-reference" hint="Optional, but a reference gives much better feedback and lets the local check find gaps." optional>
          <Textarea id="teach-reference" value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Paste the key facts from your notes or card." maxLength={4000} />
        </Field>
        <div>
          <label htmlFor="teach-explanation" className="label">Your explanation in your own words</label>
          <Textarea
            id="teach-explanation"
            value={explanation}
            onChange={(event) => { setExplanation(event.target.value); setError(""); }}
            placeholder="Start with the main idea, then add one example or detail."
            maxLength={5000}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {listening ? (
              <Button type="button" size="sm" variant="secondary" onClick={stopDictation} icon={<Square className="h-3.5 w-3.5" />}>Stop voice input</Button>
            ) : (
              <Button type="button" size="sm" variant="secondary" onClick={startDictation} icon={<Mic className="h-3.5 w-3.5" />} aria-label="Start voice input for your explanation">Talk instead of typing</Button>
            )}
            <span className="text-[11px] text-muted">{listening ? "Listening… speak at a normal pace." : `${WordCount(explanation)} words`}</span>
            {!speechCtor && <span className="text-[11px] text-muted">Voice input is not supported in this browser. Typing works fine.</span>}
          </div>
          {speechError && <p className="mt-2 text-xs text-danger" role="status">{speechError}</p>}
        </div>
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        {mockNote && <InlineNotice tone="mock">{mockNote}</InlineNotice>}
        {localNote && <InlineNotice tone="warning">{localNote}</InlineNotice>}
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void checkExplanation()} loading={busy} icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>
            {busy ? "Checking…" : "Check my explanation"}
          </Button>
          <p className="text-[11px] text-muted">The check is feedback, not a grade. Your notes stay in your account.</p>
        </div>
      </div>

      {result && (
        <div className="mt-5 rounded-2xl border border-primary/20 bg-primary/[0.04] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-ink">Result for “{result.concept}”</p>
            <Pill tone={result.method === "ai" ? "primary" : "lemon"}>{result.method === "ai" ? "AI check" : "Local check"}</Pill>
          </div>
          {result.summary && <p className="mt-2 text-sm leading-relaxed text-ink">{result.summary}</p>}
          {coverage && coverage.keyTerms.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-muted">
                <span>Key terms from your reference</span>
                <span>{coverage.covered.length}/{coverage.keyTerms.length}</span>
              </div>
              <ProgressBar value={coverage.percent} tone={coverage.percent >= 70 ? "success" : "lemon"} label={`Key terms mentioned: ${coverage.percent}%`} />
              {coverage.missed.length > 0 && <p className="mt-1.5 text-xs text-muted">Not mentioned: {coverage.missed.join(", ")}</p>}
            </div>
          )}
          {result.strengths.length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-success">What you got</p>
              <ul className="mt-1.5 space-y-1">
                {result.strengths.map((item, index) => (
                  <li key={index} className="flex items-start gap-2 text-sm leading-relaxed text-ink"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />{item}</li>
                ))}
              </ul>
            </div>
          )}
          {gapRows.length > 0 && (
            <div className="mt-3">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-danger">Gaps to close</p>
              <ul className="mt-1.5 space-y-2">
                {gapRows.map((gap, index) => (
                  <li key={index} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm leading-relaxed text-ink">
                    <strong>{gap.gap}</strong>
                    {gap.correction && <span className="mt-0.5 block text-xs text-muted">{gap.correction}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {gapRows.length === 0 && result.strengths.length === 0 && <p className="mt-2 text-xs text-muted">No specific gaps were listed. Try explaining it again with more detail.</p>}
          {result.followUp && <p className="mt-3 rounded-lg bg-surface px-3 py-2 text-xs leading-relaxed text-ink"><strong>Try next:</strong> {result.followUp}</p>}
        </div>
      )}

      <div className="mt-5 border-t border-line pt-4">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Past explanations · {state.teachBacks.length}</p>
        {state.teachBacks.length === 0 ? (
          <EmptyHint>No explanations checked yet. Pick one idea you find hard and explain it in a few sentences.</EmptyHint>
        ) : (
          <ul className="space-y-2">
            {state.teachBacks.slice(0, 8).map((session) => (
              <li key={session.id} className="flex items-center gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">{session.concept}</p>
                  <p className="text-[11px] text-muted">{formatDate(session.createdAt)} · {session.gaps.length} gap{session.gaps.length === 1 ? "" : "s"} · {session.method === "ai" ? "AI check" : "Local check"}</p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setResult(session)}>View</Button>
                <button
                  type="button"
                  className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                  aria-label={`Delete explanation about ${session.concept}`}
                  onClick={() => {
                    update((current) => ({ ...current, teachBacks: current.teachBacks.filter((item) => item.id !== session.id) }));
                    if (result?.id === session.id) setResult(null);
                    toast("Explanation removed.", "info");
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function ReviewSection(props: SectionProps) {
  return (
    <div className="space-y-5">
      <MistakeJournal {...props} />
      <TeachItBack {...props} />
    </div>
  );
}

/* =========================== CARDS & SHEETS =========================== */

function ImageOcclusion({ state, update, toast }: SectionProps) {
  const [title, setTitle] = useState("");
  const [labelName, setLabelName] = useState("");
  const [labelDetail, setLabelDetail] = useState("");
  const [draft, setDraft] = useState<OcclusionLabel[]>([]);
  const [error, setError] = useState("");
  const [study, setStudy] = useState<{ setId: string; index: number; revealed: boolean; got: number; review: number } | null>(null);

  const addLabel = () => {
    if (!labelName.trim()) {
      setError("Write the label name. It is the part that stays hidden.");
      return;
    }
    setDraft((current) => [...current, { id: uid("label"), name: labelName.trim().slice(0, 120), detail: labelDetail.trim().slice(0, 400) }].slice(0, 40));
    setLabelName("");
    setLabelDetail("");
    setError("");
  };

  const createSet = () => {
    if (draft.length === 0) {
      setError("Add at least one label. The first one hides until you reveal it.");
      return;
    }
    const set: OcclusionSet = {
      id: uid("labels"),
      title: title.trim().slice(0, 160) || "Diagram labels",
      labels: draft,
      lastScore: null,
      lastStudiedAt: null,
    };
    update((current) => ({ ...current, occlusionSets: [set, ...current.occlusionSets].slice(0, STUDY_HUB_LIMITS.occlusionSets) }));
    setTitle("");
    setDraft([]);
    setError("");
    toast("Label set saved. Study it whenever you are ready.", "success");
  };

  const finishStudy = (finished: { setId: string; got: number; review: number }) => {
    const total = finished.got + finished.review;
    const score = total > 0 ? Math.round((finished.got / total) * 100) : 0;
    update((current) => ({
      ...current,
      occlusionSets: current.occlusionSets.map((set) => (set.id === finished.setId ? { ...set, lastScore: score, lastStudiedAt: new Date().toISOString() } : set)),
    }));
    toast(`Label round done: ${finished.got} of ${total} got it.`, "success");
  };

  const rate = (result: "got" | "review") => {
    if (!study) return;
    const set = state.occlusionSets.find((item) => item.id === study.setId);
    if (!set) {
      setStudy(null);
      return;
    }
    const next = {
      ...study,
      index: study.index + 1,
      revealed: false,
      got: study.got + (result === "got" ? 1 : 0),
      review: study.review + (result === "review" ? 1 : 0),
    };
    if (next.index >= set.labels.length) {
      finishStudy({ setId: set.id, got: next.got, review: next.review });
      setStudy(null);
    } else {
      setStudy(next);
    }
  };

  const activeSet = study ? state.occlusionSets.find((item) => item.id === study.setId) : null;

  return (
    <Card className="p-5 sm:p-6">
      <ToolHeading
        title="Image occlusion cards"
        hint="Hide labels on a diagram. Write each label and what it points to, then study with the names covered."
        icon={<EyeOff className="h-4 w-4" />}
      />
      {study && activeSet && activeSet.labels[study.index] ? (
        <div className="rounded-2xl border border-primary/25 bg-primary/[0.05] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">Label {study.index + 1} of {activeSet.labels.length} · {activeSet.title}</p>
            <Pill tone="default">Got it {study.got} · Review {study.review}</Pill>
          </div>
          <div className="mt-4 rounded-xl border border-dashed border-line bg-surface px-4 py-6 text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Hidden label</p>
            <p className="mt-2 font-display text-2xl leading-tight text-ink" aria-live="polite">
              {study.revealed ? activeSet.labels[study.index].name : <><span aria-hidden="true" className="select-none text-transparent">••••••••</span><span className="sr-only">Label is hidden</span></>}
            </p>
            {study.revealed && activeSet.labels[study.index].detail && <p className="mt-2 text-sm leading-relaxed text-muted">{activeSet.labels[study.index].detail}</p>}
            {!study.revealed && <Button className="mt-4" variant="secondary" onClick={() => setStudy({ ...study, revealed: true })} icon={<Eye className="h-4 w-4" />}>Reveal label</Button>}
          </div>
          {study.revealed ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button onClick={() => rate("got")} icon={<Check className="h-4 w-4" />}>Got it</Button>
              <Button variant="secondary" onClick={() => rate("review")} icon={<RotateCcw className="h-4 w-4" />}>Review again</Button>
              <Button variant="ghost" onClick={() => setStudy(null)}>Stop</Button>
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted">Say the name out loud before you reveal it. Then rate yourself honestly.</p>
          )}
        </div>
      ) : (
        <>
          <div className="space-y-4">
            <Field label="Diagram or figure title" htmlFor="labels-title">
              <Input id="labels-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Heart chambers" maxLength={160} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Label name (hidden while studying)" htmlFor="labels-name">
                <Input id="labels-name" value={labelName} onChange={(event) => { setLabelName(event.target.value); setError(""); }} placeholder="e.g. Left ventricle" maxLength={120} />
              </Field>
              <Field label="What it is or points to" htmlFor="labels-detail" optional>
                <Input id="labels-detail" value={labelDetail} onChange={(event) => setLabelDetail(event.target.value)} placeholder="e.g. Pumps blood to the body" maxLength={400} />
              </Field>
            </div>
            {draft.length > 0 && (
              <ol className="space-y-1.5">
                {draft.map((label, index) => (
                  <li key={label.id} className="flex items-start justify-between gap-2 rounded-lg border border-line bg-paper/40 px-3 py-2 text-sm">
                    <span className="min-w-0"><span className="mr-1.5 font-semibold text-muted">{index + 1}.</span><strong>{label.name}</strong>{label.detail ? ` — ${label.detail}` : ""}</span>
                    <button type="button" className="btn-icon h-7 w-7 shrink-0" aria-label={`Remove label ${label.name}`} onClick={() => setDraft((current) => current.filter((item) => item.id !== label.id))}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {error && <InlineNotice tone="danger">{error}</InlineNotice>}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={addLabel} icon={<Plus className="h-4 w-4" />}>Add label</Button>
              <Button onClick={createSet} disabled={draft.length === 0} icon={<Check className="h-4 w-4" />}>Save label set ({draft.length})</Button>
            </div>
          </div>

          <div className="mt-5 border-t border-line pt-4">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Saved label sets · {state.occlusionSets.length}</p>
            {state.occlusionSets.length === 0 ? (
              <EmptyHint>No diagram sets yet. Add the labels you need to remember, then study them with the names covered.</EmptyHint>
            ) : (
              <ul className="space-y-2">
                {state.occlusionSets.map((set) => (
                  <li key={set.id} className="flex items-center gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{set.title}</p>
                      <p className="text-[11px] text-muted">
                        {set.labels.length} label{set.labels.length === 1 ? "" : "s"}
                        {set.lastScore !== null ? ` · last score ${set.lastScore}%` : " · not studied yet"}
                        {set.lastStudiedAt ? ` · ${formatDate(set.lastStudiedAt)}` : ""}
                      </p>
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => setStudy({ setId: set.id, index: 0, revealed: false, got: 0, review: 0 })} icon={<Eye className="h-3.5 w-3.5" />}>Study</Button>
                    <button
                      type="button"
                      className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                      aria-label={`Delete label set ${set.title}`}
                      onClick={() => {
                        update((current) => ({ ...current, occlusionSets: current.occlusionSets.filter((item) => item.id !== set.id) }));
                        if (study?.setId === set.id) setStudy(null);
                        toast("Label set removed.", "info");
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

function FormulaSheet({ state, update, toast }: SectionProps) {
  const [course, setCourse] = useState("");
  const [name, setName] = useState("");
  const [formula, setFormula] = useState("");
  const [when, setWhen] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("All");

  const courses = useMemo(() => Array.from(new Set(state.formulas.map((item) => item.course.trim() || "General"))), [state.formulas]);
  const filtered = useMemo(
    () => (filter === "All" ? state.formulas : state.formulas.filter((item) => (item.course.trim() || "General") === filter)),
    [state.formulas, filter],
  );

  const addFormula = () => {
    if (!name.trim() || !formula.trim()) {
      setError("Add a name and the formula.");
      return;
    }
    update((current) => ({
      ...current,
      formulas: [...current.formulas, {
        id: uid("formula"),
        course: course.trim().slice(0, 80) || "General",
        name: name.trim().slice(0, 120),
        formula: formula.trim().slice(0, 400),
        when: when.trim().slice(0, 300),
        createdAt: new Date().toISOString(),
      }].slice(-STUDY_HUB_LIMITS.formulas),
    }));
    setName("");
    setFormula("");
    setWhen("");
    setError("");
    toast("Formula added to your sheet.", "success");
  };

  const printSheet = () => {
    const text = formulaSheetText(filtered);
    if (!text) {
      toast("Add a formula first.", "info");
      return;
    }
    const win = window.open("", "_blank");
    if (!win) {
      toast("Your browser blocked the print window. Use Copy sheet instead.", "info");
      return;
    }
    const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    win.document.write(`<!doctype html><html><head><title>Formula sheet</title></head><body style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; line-height: 1.6; padding: 24px; color: #12151f;"><h1 style="font-family: system-ui, sans-serif; font-size: 20px;">Formula sheet</h1><pre style="white-space: pre-wrap; font: inherit;">${escaped}</pre></body></html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <Card className="p-5 sm:p-6">
      <ToolHeading
        title="Formula sheet builder"
        hint="Save the formulas you need, grouped by course. Copy or print one clean sheet before an exam."
        icon={<Printer className="h-4 w-4" />}
      />
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Course" htmlFor="formula-course" optional>
            <Input id="formula-course" value={course} onChange={(event) => setCourse(event.target.value)} placeholder="e.g. PHYS 201" maxLength={80} />
          </Field>
          <Field label="Formula name" htmlFor="formula-name">
            <Input id="formula-name" value={name} onChange={(event) => { setName(event.target.value); setError(""); }} placeholder="e.g. Quadratic formula" maxLength={120} />
          </Field>
        </div>
        <Field label="Formula" htmlFor="formula-body">
          <Input id="formula-body" value={formula} onChange={(event) => { setFormula(event.target.value); setError(""); }} placeholder="e.g. x = (-b ± √(b² - 4ac)) / 2a" maxLength={400} />
        </Field>
        <Field label="When to use it" htmlFor="formula-when" optional>
          <Input id="formula-when" value={when} onChange={(event) => setWhen(event.target.value)} placeholder="e.g. Solving any quadratic equation" maxLength={300} />
        </Field>
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        <Button onClick={addFormula} icon={<Plus className="h-4 w-4" />}>Add formula</Button>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Saved formulas · {state.formulas.length}</p>
          <div className="flex flex-wrap items-center gap-2">
            {courses.length > 1 && (
              <Select aria-label="Filter formulas by course" value={filter} onChange={(event) => setFilter(event.target.value)} className="!w-auto !py-1.5 !text-xs">
                <option value="All">All courses</option>
                {courses.map((item) => <option key={item} value={item}>{item}</option>)}
              </Select>
            )}
            <Button size="sm" variant="secondary" disabled={filtered.length === 0} onClick={() => void copyText(formulaSheetText(filtered)).then((ok) => toast(ok ? "Formula sheet copied." : "Copy failed. Select the text and copy it.", ok ? "success" : "danger"))} icon={<Copy className="h-3.5 w-3.5" />}>Copy sheet</Button>
            <Button size="sm" variant="secondary" disabled={filtered.length === 0} onClick={printSheet} icon={<Printer className="h-3.5 w-3.5" />}>Print</Button>
          </div>
        </div>
        {filtered.length === 0 ? (
          <div className="mt-3"><EmptyHint>No formulas yet. Add the ones you always look up, like area, interest, or gas laws.</EmptyHint></div>
        ) : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {filtered.map((item) => (
              <li key={item.id} className="flex items-start gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Pill tone="primary">{item.course || "General"}</Pill>
                    <span className="text-sm font-semibold text-ink">{item.name}</span>
                  </div>
                  <p className="mt-1 break-words rounded-lg bg-surface px-2 py-1 font-mono text-xs text-ink">{item.formula}</p>
                  {item.when && <p className="mt-1 text-[11px] leading-relaxed text-muted">{item.when}</p>}
                </div>
                <button
                  type="button"
                  className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                  aria-label={`Delete formula ${item.name}`}
                  onClick={() => {
                    update((current) => ({ ...current, formulas: current.formulas.filter((formulaItem) => formulaItem.id !== item.id) }));
                    toast("Formula removed.", "info");
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function SlidesImport({ state, update, toast }: SectionProps) {
  const [deck, setDeck] = useState("Slides");
  const [slidesText, setSlidesText] = useState("");
  const [count, setCount] = useState("10");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mockUsed, setMockUsed] = useState(false);
  const [fileName, setFileName] = useState("");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [cardError, setCardError] = useState("");
  const [showAllCards, setShowAllCards] = useState(false);
  const [deckBusy, setDeckBusy] = useState(false);
  const [createdDecks, setCreatedDecks] = useState<{ id: string; title: string; count: number }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = async (file: File | null | undefined) => {
    if (!file) return;
    setError("");
    setNotice("");
    setMockUsed(false);
    if (!/\.pptx$/i.test(file.name)) {
      setError("Choose a PowerPoint .pptx file. Older .ppt files are not supported; paste the slide text instead.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError("That file is larger than 25 MB. Save a smaller copy, or paste the slide text instead.");
      return;
    }
    setReading(true);
    setFileName(file.name);
    try {
      const extracted = await extractPptxSlides(file);
      if (extracted.slides.length === 0) {
        setError("No text was found on those slides. Image-only slides cannot be read. Paste the slide text instead.");
        return;
      }
      const joined = extracted.slides.map((slide, index) => `Slide ${index + 1}: ${slide}`).join("\n");
      setSlidesText(joined.slice(0, 15_000));
      setNotice(`${extracted.slides.length} slide${extracted.slides.length === 1 ? "" : "s"} read on this device.${extracted.skipped > 0 ? ` ${extracted.skipped} slide${extracted.skipped === 1 ? " had" : "s had"} no text or could not be read.` : ""} The file was not uploaded.`);
    } catch (err) {
      const message = errorMessage(err);
      setError(message || "Could not read that PPTX file. Paste the slide text instead.");
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const makeCards = async () => {
    const text = slidesText.trim();
    if (text.length < 30) {
      setError("Read a PPTX, or paste at least a few lines of slide text, first.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    setMockUsed(false);
    const deckName = deck.trim().slice(0, 80) || "Slides";
    try {
      const response = await api<{ result?: unknown; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: {
          task: "flashcards",
          payload: { text: text.slice(0, 8000), count: clampNumber(Number(count) || 10, 2, 20), tags: [deckName] },
          includeContext: false,
        },
        cache: false,
        queue: false,
      });
      const cards = sanitizeFlashcards(response.result, deckName).map((card) => ({ ...card, deck: deckName }));
      if (cards.length === 0) {
        setError("The reply had no usable cards. Add cards by hand below, or try again with more slide text.");
        return;
      }
      update((current) => ({ ...current, cards: [...cards, ...current.cards].slice(0, STUDY_HUB_LIMITS.cards) }));
      setMockUsed(Boolean(response.mock));
      setNotice(`${cards.length} card${cards.length === 1 ? "" : "s"} saved in “${deckName}”. Use “Create Flashcards deck” below to study them with spaced repetition.`);
      toast("Slide cards saved.", "success");
    } catch (err) {
      const message = errorMessage(err);
      setError(message || "Could not make cards. Add cards by hand below.");
    } finally {
      setBusy(false);
    }
  };

  const addCard = () => {
    if (!front.trim() || !back.trim()) {
      setCardError("Add both sides of the card.");
      return;
    }
    const deckName = deck.trim().slice(0, 80) || "Slides";
    const card: HubCard = { id: uid("card"), front: front.trim().slice(0, 500), back: back.trim().slice(0, 1000), deck: deckName, createdAt: new Date().toISOString() };
    update((current) => ({ ...current, cards: [card, ...current.cards].slice(0, STUDY_HUB_LIMITS.cards) }));
    setFront("");
    setBack("");
    setCardError("");
    toast("Card added.", "success");
  };

  const createFlashcardDecks = async () => {
    const groups = groupCardsByDeck(state.cards);
    if (groups.length === 0) {
      setError("Add at least one card with a front and a back first.");
      return;
    }
    setDeckBusy(true);
    setError("");
    setCreatedDecks([]);
    try {
      const created: { id: string; title: string; count: number }[] = [];
      for (const group of groups) {
        const response = await api<{ deck?: { id?: string }; imported?: number }>("/api/decks/import/csv", {
          method: "POST",
          body: { csv: cardsToCsv(group.cards), title: group.title },
          cache: false,
          queue: false,
        });
        if (response.deck?.id) created.push({ id: response.deck.id, title: group.title, count: Number(response.imported) || group.cards.length });
      }
      setCreatedDecks(created);
      if (created.length === 0) setError("The decks could not be created. Try again.");
      else toast(created.length === 1 ? `Deck “${created[0].title}” created.` : `${created.length} decks created.`, "success");
    } catch (err) {
      setError(errorMessage(err) || "Could not create the Flashcards deck. Check your connection and try again.");
    } finally {
      setDeckBusy(false);
    }
  };

  const cardsText = state.cards.map((card) => `[${card.deck}] ${card.front} — ${card.back}`).join("\n");
  const visibleCards = showAllCards ? state.cards : state.cards.slice(0, 20);

  return (
    <Card className="p-5 sm:p-6" id="slides-import">
      <ToolHeading
        title="Import slide decks (PPTX) into flashcards"
        hint="Pick a .pptx file. It is read in your browser and never uploaded. Then AI turns the slide text into cards, or you can add your own."
        icon={<Upload className="h-4 w-4" />}
      />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileRef}
            type="file"
            accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(event) => void onFile(event.target.files?.[0])}
          />
          <Button type="button" variant="secondary" loading={reading} disabled={reading} icon={!reading ? <Upload className="h-4 w-4" /> : undefined} onClick={() => fileRef.current?.click()}>
            {reading ? "Reading slides…" : "Choose a PPTX"}
          </Button>
          {fileName && <span className="text-xs text-muted">{fileName}</span>}
          <span className="text-[11px] text-muted">Up to 25 MB · text slides only · older .ppt files need pasted text</span>
        </div>
        <Field label="Deck name" htmlFor="slides-deck">
          <Input id="slides-deck" value={deck} onChange={(event) => setDeck(event.target.value)} placeholder="e.g. BIO 101 · Lecture 8" maxLength={80} />
        </Field>
        <div>
          <label htmlFor="slides-text" className="label">Slide text</label>
          <Textarea
            id="slides-text"
            value={slidesText}
            onChange={(event) => { setSlidesText(event.target.value); setError(""); }}
            placeholder="Slide text appears here after you choose a PPTX. You can also paste an outline or slide notes here."
            className="min-h-[110px]"
            maxLength={15_000}
          />
          <p className="hint">Fix any strange characters before making cards. Image-only slides have no text to read.</p>
        </div>
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        {notice && <InlineNotice tone={mockUsed ? "mock" : "info"}>{notice}</InlineNotice>}
        {mockUsed && <InlineNotice tone="mock">Mock AI made these cards, so they are basic. Check each card before you study it.</InlineNotice>}
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Cards" htmlFor="slides-count" className="w-28">
            <Input id="slides-count" type="number" min={2} max={20} value={count} onChange={(event) => setCount(event.target.value)} />
          </Field>
          <Button onClick={() => void makeCards()} loading={busy} icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>
            {busy ? "Making cards…" : "Make flashcards from slides"}
          </Button>
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-line bg-paper/40 p-4">
        <p className="text-sm font-bold text-ink">Add a card by hand</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Front" htmlFor="slides-front">
            <Input id="slides-front" value={front} onChange={(event) => { setFront(event.target.value); setCardError(""); }} placeholder="Term or question" maxLength={500} />
          </Field>
          <Field label="Back" htmlFor="slides-back">
            <Input id="slides-back" value={back} onChange={(event) => { setBack(event.target.value); setCardError(""); }} placeholder="Answer or definition" maxLength={1000} />
          </Field>
        </div>
        {cardError && <p className="mt-2 text-xs text-danger" role="alert">{cardError}</p>}
        <Button className="mt-3" size="sm" variant="secondary" onClick={addCard} icon={<Plus className="h-3.5 w-3.5" />}>Add card</Button>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Saved cards · {state.cards.length}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" loading={deckBusy} disabled={state.cards.length === 0 || deckBusy} onClick={() => void createFlashcardDecks()} icon={<Layers className="h-3.5 w-3.5" />}>Create Flashcards deck</Button>
            <Button size="sm" variant="secondary" disabled={state.cards.length === 0} onClick={() => void copyText(cardsText).then((ok) => toast(ok ? "All cards copied." : "Copy failed. Select the cards and copy them.", ok ? "success" : "danger"))} icon={<Copy className="h-3.5 w-3.5" />}>Copy all</Button>
            <Link to="/flashcards" className="btn-secondary btn-sm">Open Flashcards</Link>
          </div>
        </div>
        {createdDecks.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-success/30 bg-success/[0.06] px-3.5 py-2.5 text-xs">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <span className="font-semibold text-ink">In Flashcards:</span>
            {createdDecks.map((item) => (
              <Link key={item.id} to={`/flashcards/${item.id}`} className="link font-semibold">{item.title} ({item.count} cards)</Link>
            ))}
          </div>
        )}
        {state.cards.length === 0 ? (
          <div className="mt-3"><EmptyHint>No cards saved in Study hub yet. Import a PPTX or add a card by hand.</EmptyHint></div>
        ) : (
          <>
            <ul className="mt-3 space-y-2">
              {visibleCards.map((card) => (
                <li key={card.id} className="flex items-start gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Pill tone="primary">{card.deck}</Pill>
                      <span className="text-sm font-semibold text-ink">{card.front}</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{card.back}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                    aria-label={`Delete card ${card.front}`}
                    onClick={() => {
                      update((current) => ({ ...current, cards: current.cards.filter((item) => item.id !== card.id) }));
                      toast("Card removed.", "info");
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
            {state.cards.length > 20 && (
              <Button className="mt-3" size="sm" variant="ghost" onClick={() => setShowAllCards((value) => !value)}>
                {showAllCards ? "Show fewer" : `Show all ${state.cards.length}`}
              </Button>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function CardsSection(props: SectionProps) {
  return (
    <div className="space-y-5">
      <ImageOcclusion {...props} />
      <FormulaSheet {...props} />
      <SlidesImport {...props} />
    </div>
  );
}

/* ============================== CLASS ================================= */

function ParticipationLog({ state, update, toast }: SectionProps) {
  const todayKey = dateKeyLocal();
  const [course, setCourse] = useState("");
  const [date, setDate] = useState(todayKey);
  const [type, setType] = useState<ParticipationType>("question");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);

  const addEntry = () => {
    if (!course.trim()) {
      setError("Add the course name.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError("Choose a valid date.");
      return;
    }
    update((current) => ({
      ...current,
      participation: [{
        id: uid("part"),
        course: course.trim().slice(0, 80),
        date,
        type,
        note: note.trim().slice(0, 400),
        createdAt: new Date().toISOString(),
      }, ...current.participation].slice(0, STUDY_HUB_LIMITS.participation),
    }));
    setNote("");
    setError("");
    toast("Participation logged.", "success");
  };

  const summary = useMemo(() => {
    const counts = new Map<string, { total: number; last: string }>();
    for (const entry of state.participation) {
      const item = counts.get(entry.course) ?? { total: 0, last: entry.date };
      item.total += 1;
      if (entry.date > item.last) item.last = entry.date;
      counts.set(entry.course, item);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1].total - a[1].total);
  }, [state.participation]);

  const sorted = useMemo(() => [...state.participation].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)), [state.participation]);
  const visible = showAll ? sorted : sorted.slice(0, 10);

  return (
    <Card className="p-5 sm:p-6">
      <ToolHeading
        title="Class participation log"
        hint="Note the questions you asked and the discussions you joined. Some courses count this in the grade."
        icon={<Users className="h-4 w-4" />}
      />
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Course" htmlFor="part-course">
            <Input id="part-course" value={course} onChange={(event) => { setCourse(event.target.value); setError(""); }} placeholder="e.g. PSYC 100" maxLength={80} />
          </Field>
          <Field label="Date" htmlFor="part-date">
            <Input id="part-date" type="date" value={date} onChange={(event) => { setDate(event.target.value); setError(""); }} />
          </Field>
          <Field label="What you did" htmlFor="part-type">
            <Select id="part-type" value={type} onChange={(event) => setType(event.target.value as ParticipationType)}>
              {PARTICIPATION_TYPES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Note" htmlFor="part-note" optional>
          <Input id="part-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Asked about the difference between reliability and validity" maxLength={400} />
        </Field>
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        <Button onClick={addEntry} icon={<Plus className="h-4 w-4" />}>Log participation</Button>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">By course</p>
        {summary.length === 0 ? (
          <EmptyHint>No participation logged yet. Add one after your next class.</EmptyHint>
        ) : (
          <div className="flex flex-wrap gap-2">
            {summary.map(([name, info]) => (
              <Pill key={name} tone="primary">{name} · {info.total} · last {formatDate(`${info.last}T12:00:00`, { month: "short", day: "numeric" })}</Pill>
            ))}
          </div>
        )}
        {sorted.length > 0 && (
          <ul className="mt-4 space-y-2">
            {visible.map((entry) => (
              <li key={entry.id} className="flex items-start gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Pill tone="default">{PARTICIPATION_LABEL[entry.type]}</Pill>
                    <span className="text-sm font-semibold text-ink">{entry.course}</span>
                    <span className="text-[11px] text-muted">{formatDate(`${entry.date}T12:00:00`)}</span>
                  </div>
                  {entry.note && <p className="mt-1 text-xs leading-relaxed text-muted">{entry.note}</p>}
                </div>
                <button
                  type="button"
                  className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                  aria-label="Delete participation entry"
                  onClick={() => {
                    update((current) => ({ ...current, participation: current.participation.filter((item) => item.id !== entry.id) }));
                    toast("Entry removed.", "info");
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {sorted.length > 10 && (
          <Button className="mt-3" size="sm" variant="ghost" onClick={() => setShowAll((value) => !value)}>
            {showAll ? "Show fewer" : `Show all ${sorted.length}`}
          </Button>
        )}
      </div>
    </Card>
  );
}

function OfficeHoursPrep({ state, update, toast }: SectionProps) {
  const [course, setCourse] = useState("");
  const [professor, setProfessor] = useState("");
  const [at, setAt] = useState("");
  const [firstQuestion, setFirstQuestion] = useState("");
  const [error, setError] = useState("");
  const [questionDrafts, setQuestionDrafts] = useState<Record<string, string>>({});

  const addSession = () => {
    if (!course.trim()) {
      setError("Add the course name.");
      return;
    }
    const questions = firstQuestion.trim()
      ? [{ id: uid("oq"), text: firstQuestion.trim().slice(0, 400), done: false }]
      : [];
    const session: OfficeSession = {
      id: uid("office"),
      course: course.trim().slice(0, 80),
      professor: professor.trim().slice(0, 100),
      at: at.slice(0, 40),
      questions,
      createdAt: new Date().toISOString(),
    };
    update((current) => ({ ...current, officeSessions: [session, ...current.officeSessions].slice(0, STUDY_HUB_LIMITS.officeSessions) }));
    setCourse("");
    setProfessor("");
    setAt("");
    setFirstQuestion("");
    setError("");
    toast("Office-hours session saved.", "success");
  };

  const addQuestion = (sessionId: string) => {
    const text = (questionDrafts[sessionId] ?? "").trim();
    if (!text) return;
    update((current) => ({
      ...current,
      officeSessions: current.officeSessions.map((session) => (session.id === sessionId
        ? { ...session, questions: [...session.questions, { id: uid("oq"), text: text.slice(0, 400), done: false }].slice(0, 30) }
        : session)),
    }));
    setQuestionDrafts((current) => ({ ...current, [sessionId]: "" }));
  };

  const sessions = useMemo(() => {
    const stamp = (session: OfficeSession): number => {
      const parsed = Date.parse(session.at);
      return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
    };
    return [...state.officeSessions].sort((a, b) => stamp(a) - stamp(b));
  }, [state.officeSessions]);

  return (
    <Card className="p-5 sm:p-6">
      <ToolHeading
        title="Office-hours prep"
        hint="Write your questions before you go. Check them off as the professor answers."
        icon={<CalendarDays className="h-4 w-4" />}
      />
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Course" htmlFor="office-course">
            <Input id="office-course" value={course} onChange={(event) => { setCourse(event.target.value); setError(""); }} placeholder="e.g. CHEM 101" maxLength={80} />
          </Field>
          <Field label="Professor" htmlFor="office-prof" optional>
            <Input id="office-prof" value={professor} onChange={(event) => setProfessor(event.target.value)} placeholder="e.g. Dr. Lee" maxLength={100} />
          </Field>
          <Field label="Date and time" htmlFor="office-at" optional>
            <Input id="office-at" type="datetime-local" value={at} onChange={(event) => setAt(event.target.value)} />
          </Field>
        </div>
        <Field label="First question" htmlFor="office-first" optional>
          <Input id="office-first" value={firstQuestion} onChange={(event) => setFirstQuestion(event.target.value)} placeholder="e.g. Can you explain how to set up the lab report?" maxLength={400} />
        </Field>
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        <Button onClick={addSession} icon={<Plus className="h-4 w-4" />}>Save session</Button>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Sessions · {state.officeSessions.length}</p>
        {sessions.length === 0 ? (
          <EmptyHint>No office-hours sessions yet. Add the next one and bring a short question list.</EmptyHint>
        ) : (
          <ul className="space-y-3">
            {sessions.map((session) => {
              const done = session.questions.filter((question) => question.done).length;
              const total = session.questions.length;
              const when = session.at && !Number.isNaN(Date.parse(session.at)) ? formatDateTime(session.at) : "No date set";
              return (
                <li key={session.id} className="rounded-xl border border-line bg-paper/40 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-ink">{session.course}</span>
                        {session.professor && <span className="text-xs text-muted">{session.professor}</span>}
                        <Pill tone={total > 0 && done === total ? "success" : "default"}>{total === 0 ? "No questions yet" : `${done}/${total} asked`}</Pill>
                      </div>
                      <p className="mt-1 text-xs text-muted">{when}</p>
                    </div>
                    <button
                      type="button"
                      className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                      aria-label={`Delete office-hours session for ${session.course}`}
                      onClick={() => {
                        update((current) => ({ ...current, officeSessions: current.officeSessions.filter((item) => item.id !== session.id) }));
                        toast("Session removed.", "info");
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {session.questions.length > 0 && (
                    <ul className="mt-3 space-y-1.5">
                      {session.questions.map((question) => (
                        <li key={question.id} className="flex items-center gap-2 rounded-lg bg-surface px-2.5 py-1.5">
                          <input
                            type="checkbox"
                            className="h-4 w-4 shrink-0 rounded border-line accent-[rgb(var(--primary))]"
                            checked={question.done}
                            aria-label={`Mark question as asked: ${question.text}`}
                            onChange={() => update((current) => ({
                              ...current,
                              officeSessions: current.officeSessions.map((item) => (item.id === session.id
                                ? { ...item, questions: item.questions.map((q) => (q.id === question.id ? { ...q, done: !q.done } : q)) }
                                : item)),
                            }))}
                          />
                          <span className={cn("min-w-0 flex-1 text-xs leading-relaxed", question.done ? "text-muted line-through" : "text-ink")}>{question.text}</span>
                          <button
                            type="button"
                            className="btn-icon h-6 w-6 shrink-0"
                            aria-label={`Remove question: ${question.text}`}
                            onClick={() => update((current) => ({
                              ...current,
                              officeSessions: current.officeSessions.map((item) => (item.id === session.id
                                ? { ...item, questions: item.questions.filter((q) => q.id !== question.id) }
                                : item)),
                            }))}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Input
                      value={questionDrafts[session.id] ?? ""}
                      onChange={(event) => setQuestionDrafts((current) => ({ ...current, [session.id]: event.target.value }))}
                      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addQuestion(session.id); } }}
                      placeholder="Add a question for this session"
                      aria-label={`Add a question for ${session.course}`}
                      maxLength={400}
                      className="min-w-0 flex-1 !py-1.5 !text-xs"
                    />
                    <Button size="sm" variant="secondary" onClick={() => addQuestion(session.id)} icon={<Plus className="h-3.5 w-3.5" />}>Add</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}

function StudyGroups({ state, update, toast }: SectionProps) {
  const [course, setCourse] = useState("");
  const [place, setPlace] = useState("");
  const [when, setWhen] = useState("");
  const [contact, setContact] = useState("");
  const [spots, setSpots] = useState("");
  const [error, setError] = useState("");

  const addGroup = () => {
    if (!course.trim()) {
      setError("Add the course name.");
      return;
    }
    const group: StudyGroup = {
      id: uid("group"),
      course: course.trim().slice(0, 80),
      place: place.trim().slice(0, 120),
      when: when.trim().slice(0, 120),
      contact: contact.trim().slice(0, 120),
      spots: spots.trim().slice(0, 40),
      status: "open",
      createdAt: new Date().toISOString(),
    };
    update((current) => ({ ...current, studyGroups: [group, ...current.studyGroups].slice(0, STUDY_HUB_LIMITS.studyGroups) }));
    setCourse("");
    setPlace("");
    setWhen("");
    setContact("");
    setSpots("");
    setError("");
    toast("Study group added to your board.", "success");
  };

  const setStatus = (groupId: string, status: StudyGroupStatus) => {
    update((current) => ({ ...current, studyGroups: current.studyGroups.map((group) => (group.id === groupId ? { ...group, status } : group)) }));
  };

  const inviteText = (group: StudyGroup): string => {
    const parts = [`Study group for ${group.course}`];
    if (group.when) parts.push(group.when);
    if (group.place) parts.push(`at ${group.place}`);
    let line = parts.join(" · ");
    if (group.spots) line += ` · ${group.spots}`;
    if (group.contact) line += `\nContact: ${group.contact}`;
    return `${line}\nWant to join? Reply and we will save you a seat.`;
  };

  const sorted = useMemo(() => [...state.studyGroups].sort((a, b) => {
    const rank: Record<StudyGroupStatus, number> = { joined: 0, interested: 1, open: 2 };
    return rank[a.status] - rank[b.status] || b.createdAt.localeCompare(a.createdAt);
  }), [state.studyGroups]);

  return (
    <Card className="p-5 sm:p-6">
      <ToolHeading
        title="Study group finder by course"
        hint="Plan groups for your courses and keep track of who to contact. This is your own board, not a live student directory."
        icon={<Users className="h-4 w-4" />}
      />
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Course" htmlFor="group-course">
            <Input id="group-course" value={course} onChange={(event) => { setCourse(event.target.value); setError(""); }} placeholder="e.g. MATH 151" maxLength={80} />
          </Field>
          <Field label="Day and time" htmlFor="group-when" optional>
            <Input id="group-when" value={when} onChange={(event) => setWhen(event.target.value)} placeholder="e.g. Thursdays 4 pm" maxLength={120} />
          </Field>
          <Field label="Place" htmlFor="group-place" optional>
            <Input id="group-place" value={place} onChange={(event) => setPlace(event.target.value)} placeholder="e.g. Library room 204" maxLength={120} />
          </Field>
          <Field label="Contact or group chat" htmlFor="group-contact" optional>
            <Input id="group-contact" value={contact} onChange={(event) => setContact(event.target.value)} placeholder="e.g. GroupMe link, email, or phone" maxLength={120} />
          </Field>
          <Field label="Spots or size" htmlFor="group-spots" optional>
            <Input id="group-spots" value={spots} onChange={(event) => setSpots(event.target.value)} placeholder="e.g. 4 people, 2 spots open" maxLength={40} />
          </Field>
        </div>
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        <Button onClick={addGroup} icon={<Plus className="h-4 w-4" />}>Add study group</Button>
        <p className="text-[11px] leading-relaxed text-muted">Blue Book does not match you with students. Use the copy button to send the invite to your class chat or GroupMe.</p>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Your groups · {state.studyGroups.length}</p>
        {sorted.length === 0 ? (
          <EmptyHint>No study groups yet. Add one for a course where you want to work with classmates.</EmptyHint>
        ) : (
          <ul className="space-y-3">
            {sorted.map((group) => (
              <li key={group.id} className="rounded-xl border border-line bg-paper/40 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-ink">{group.course}</span>
                      <Pill tone={group.status === "joined" ? "success" : group.status === "interested" ? "lemon" : "default"}>{STUDY_GROUP_STATUS_LABEL[group.status]}</Pill>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      {[group.when, group.place, group.spots ? `${group.spots}` : ""].filter(Boolean).join(" · ") || "No time or place yet"}
                    </p>
                    {group.contact && <p className="mt-0.5 text-xs text-muted">Contact: {group.contact}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void copyText(inviteText(group)).then((ok) => toast(ok ? "Invite copied. Send it to your class chat." : "Copy failed. Select the text and copy it manually.", ok ? "success" : "danger"))}
                      icon={<Copy className="h-3.5 w-3.5" />}
                    >
                      Copy invite
                    </Button>
                    <button
                      type="button"
                      className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                      aria-label={`Delete study group for ${group.course}`}
                      onClick={() => {
                        update((current) => ({ ...current, studyGroups: current.studyGroups.filter((item) => item.id !== group.id) }));
                        toast("Study group removed.", "info");
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-muted">Mark me as:</span>
                  {(["open", "interested", "joined"] as StudyGroupStatus[]).map((status) => (
                    <button
                      key={status}
                      type="button"
                      aria-pressed={group.status === status}
                      onClick={() => setStatus(group.id, status)}
                      className={cn(
                        "rounded-full border px-3 py-1 text-[11px] font-semibold transition",
                        group.status === status ? "border-primary bg-primary text-white" : "border-line bg-surface text-muted hover:border-primary/40 hover:text-ink",
                      )}
                    >
                      {STUDY_GROUP_STATUS_LABEL[status]}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function ClassSection(props: SectionProps) {
  return (
    <div className="space-y-5">
      <ParticipationLog {...props} />
      <OfficeHoursPrep {...props} />
      <StudyGroups {...props} />
    </div>
  );
}

/* ============================= CHAPTERS =============================== */

function PageNumberInput({ value, onChange, label }: { value: number; onChange: (page: number) => void; label: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  return (
    <Input
      type="number"
      min={1}
      max={50000}
      value={draft}
      aria-label={label}
      className="!w-20 !py-1 !text-xs"
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        const parsed = Number(next);
        if (next.trim() !== "" && Number.isFinite(parsed) && parsed >= 1) onChange(Math.min(50_000, Math.round(parsed)));
      }}
      onBlur={() => setDraft(String(value))}
    />
  );
}

function ChaptersSection({ state, update, toast }: SectionProps) {
  const [book, setBook] = useState("");
  const [chapter, setChapter] = useState("");
  const [pages, setPages] = useState("");
  const [count, setCount] = useState("6");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mockUsed, setMockUsed] = useState(false);
  const [openAnswers, setOpenAnswers] = useState<Record<string, boolean>>({});

  const generateChapterQuiz = async () => {
    setError("");
    setNotice("");
    setMockUsed(false);
    const range = parsePageRange(pages);
    if (!range) {
      setError("Enter a page range like 112-140, or a single page number.");
      return;
    }
    const text = source.trim();
    if (text.length < 30) {
      setError("Paste the chapter notes, or upload a photo of the pages, first.");
      return;
    }
    setBusy(true);
    const bookName = book.trim().slice(0, 120) || "Textbook";
    const chapterName = chapter.trim().slice(0, 160) || "Chapter";
    const title = `${bookName} · ${chapterName}`;
    try {
      const response = await api<{ result?: unknown; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: {
          task: "quiz",
          payload: { text: text.slice(0, 8000), count: clampNumber(Number(count) || 6, 3, 20), title, difficulty: "medium" },
          includeContext: false,
        },
        cache: false,
        queue: false,
      });
      const parsed = sanitizeQuizQuestions(response.result, { fallbackTitle: title, page: range.from });
      if (parsed.questions.length === 0) {
        setError("The reply had no usable questions. Try again with more text, or use the Practice tab to add questions by hand.");
        return;
      }
      const quiz: ChapterQuiz = {
        id: uid("chapter"),
        book: bookName,
        chapter: chapterName,
        fromPage: range.from,
        toPage: range.to,
        createdAt: new Date().toISOString(),
        questions: parsed.questions.map((question) => ({ ...question, page: question.page ?? range.from })),
      };
      update((current) => ({ ...current, chapterQuizzes: [quiz, ...current.chapterQuizzes].slice(0, STUDY_HUB_LIMITS.chapterQuizzes) }));
      setMockUsed(Boolean(response.mock));
      setNotice(`${quiz.questions.length} question${quiz.questions.length === 1 ? "" : "s"} saved for ${formatPageRange(range.from, range.to)}. Each question starts on page ${range.from}; change a page number below if it belongs on another page.${parsed.dropped > 0 ? ` ${parsed.dropped} unusable question${parsed.dropped === 1 ? " was" : "s were"} left out.` : ""}`);
      setSource("");
      toast("Chapter quiz saved.", "success");
    } catch (err) {
      const message = errorMessage(err);
      setError(message || "Could not build the chapter quiz. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  const updatePage = (quizId: string, questionId: string, value: string) => {
    const page = clampNumber(Math.round(Number(value) || 1), 1, 50_000);
    update((current) => ({
      ...current,
      chapterQuizzes: current.chapterQuizzes.map((quiz) => (quiz.id === quizId
        ? { ...quiz, questions: quiz.questions.map((question) => (question.id === questionId ? { ...question, page } : question)) }
        : quiz)),
    }));
  };

  return (
    <div className="space-y-5">
      <Card className="p-5 sm:p-6">
        <ToolHeading
          title="Turn a textbook chapter into a quiz with page numbers"
          hint="Add the book, chapter, and page range. Each question comes back with a page number so you can find it fast."
          icon={<BookOpen className="h-4 w-4" />}
        />
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Book or textbook" htmlFor="chapter-book">
              <Input id="chapter-book" value={book} onChange={(event) => setBook(event.target.value)} placeholder="e.g. Campbell Biology" maxLength={120} />
            </Field>
            <Field label="Chapter" htmlFor="chapter-name">
              <Input id="chapter-name" value={chapter} onChange={(event) => setChapter(event.target.value)} placeholder="e.g. Chapter 7: Cellular Respiration" maxLength={160} />
            </Field>
            <Field label="Page range" htmlFor="chapter-pages" hint="Examples: 112-140, p. 88, or 210 to 224.">
              <Input id="chapter-pages" value={pages} onChange={(event) => { setPages(event.target.value); setError(""); }} placeholder="e.g. 112-140" maxLength={40} />
            </Field>
            <Field label="Questions" htmlFor="chapter-count" hint="3 to 20">
              <Input id="chapter-count" type="number" min={3} max={20} value={count} onChange={(event) => setCount(event.target.value)} />
            </Field>
          </div>
          <div>
            <label htmlFor="chapter-source" className="label">Chapter notes or key text</label>
            <Textarea
              id="chapter-source"
              value={source}
              onChange={(event) => { setSource(event.target.value); setError(""); }}
              placeholder="Paste the chapter summary, your notes, or key passages."
              className="min-h-[130px]"
              maxLength={20_000}
            />
          </div>
          <PhotoTextUpload onText={(text) => { setSource((previous) => `${previous.trim() ? `${previous.trim()}\n\n` : ""}${text}`.slice(0, 20_000)); setError(""); }} />
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          {notice && <InlineNotice tone={mockUsed ? "mock" : "info"}>{mockUsed ? "Mock AI made these questions, so they are simple. " : ""}{notice}</InlineNotice>}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void generateChapterQuiz()} loading={busy} icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>
              {busy ? "Building chapter quiz…" : "Make chapter quiz"}
            </Button>
            <p className="text-[11px] leading-relaxed text-muted">Check the questions and page numbers before you study.</p>
          </div>
        </div>
      </Card>

      <Card className="p-5 sm:p-6">
        <ToolHeading title="Saved chapter quizzes" hint="Answers stay covered until you tap Show answers. Page numbers are yours to edit." icon={<Layers className="h-4 w-4" />} />
        {state.chapterQuizzes.length === 0 ? (
          <EmptyHint>No chapter quizzes yet. Add a chapter above and get questions tied to page numbers.</EmptyHint>
        ) : (
          <ul className="space-y-4">
            {state.chapterQuizzes.map((quiz) => {
              const shown = Boolean(openAnswers[quiz.id]);
              return (
                <li key={quiz.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink">{quiz.book} · {quiz.chapter}</p>
                      <p className="mt-0.5 text-xs text-muted">{formatPageRange(quiz.fromPage, quiz.toPage)} · {quiz.questions.length} question{quiz.questions.length === 1 ? "" : "s"} · {formatDate(quiz.createdAt)}</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button size="sm" variant="secondary" onClick={() => setOpenAnswers((current) => ({ ...current, [quiz.id]: !shown }))} icon={shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}>
                        {shown ? "Hide answers" : "Show answers"}
                      </Button>
                      <button
                        type="button"
                        className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                        aria-label={`Delete chapter quiz for ${quiz.chapter}`}
                        onClick={() => {
                          update((current) => ({ ...current, chapterQuizzes: current.chapterQuizzes.filter((item) => item.id !== quiz.id) }));
                          toast("Chapter quiz removed.", "info");
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <ol className="mt-3 space-y-3">
                    {quiz.questions.map((question, index) => (
                      <li key={question.id} className="rounded-xl border border-line bg-surface p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="min-w-0 flex-1 text-sm font-semibold text-ink">
                            <span className="mr-1.5 text-muted">{index + 1}.</span>
                            {question.prompt}
                          </p>
                          <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-muted">
                            <span aria-hidden="true">Page</span>
                            <PageNumberInput
                              value={question.page ?? quiz.fromPage}
                              onChange={(page) => updatePage(quiz.id, question.id, String(page))}
                              label={`Page number for question ${index + 1}`}
                            />
                          </span>
                        </div>
                        {question.options.length > 0 && (
                          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                            {question.options.map((option, optionIndex) => (
                              <li
                                key={optionIndex}
                                className={cn(
                                  "rounded-lg border px-2.5 py-1.5 text-xs",
                                  shown && optionIndex === question.correctIndex ? "border-success/40 bg-success/10 font-semibold text-ink" : "border-line bg-paper/50 text-muted",
                                )}
                              >
                                {String.fromCharCode(65 + optionIndex)}. {option}
                              </li>
                            ))}
                          </ul>
                        )}
                        {shown ? (
                          <div className="mt-2 rounded-lg bg-primary/[0.05] px-3 py-2 text-xs leading-relaxed text-ink">
                            <p><strong>Answer:</strong> {question.answer || "—"}</p>
                            {question.explanation && <p className="mt-1 text-muted"><strong className="text-ink">Why:</strong> {question.explanation}</p>}
                            <p className="mt-1 text-muted">See {formatPageRange(question.page ?? quiz.fromPage, question.page ?? quiz.fromPage)} · {questionTypeLabel(question.type)}{question.topic ? ` · ${question.topic}` : ""}</p>
                          </div>
                        ) : (
                          <p className="mt-2 text-[11px] text-muted">Answer hidden. Try it, then tap Show answers above.</p>
                        )}
                      </li>
                    ))}
                  </ol>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

/* ================================ PAGE ================================ */

export default function StudyHubPage() {
  useDocumentTitle("Study hub");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("studytools", normalizeStudyToolsState, emptyStudyToolsState);
  const [tab, setTab] = useState<HubTab>("practice");

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Study hub." />
        <LoadingState rows={3} label="Loading your study tools" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Study hub." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Study hub."
        description="Practice exams from your notes, a mistake journal, “teach it back” checks, diagram labels, formula sheets, slide cards, class participation, office-hours prep, study groups, and chapter quizzes tied to page numbers."
        actions={<SaveStatus saving={saving} error={saveError} />}
      />
      <SaveErrorNotice message={saveError} className="mb-4" />
      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Study hub sections" />
      </div>
      {tab === "practice" && <PracticeSection state={state} update={update} toast={toast} />}
      {tab === "review" && <ReviewSection state={state} update={update} toast={toast} />}
      {tab === "cards" && <CardsSection state={state} update={update} toast={toast} />}
      {tab === "class" && <ClassSection state={state} update={update} toast={toast} />}
      {tab === "chapters" && <ChaptersSection state={state} update={update} toast={toast} />}
    </div>
  );
}
