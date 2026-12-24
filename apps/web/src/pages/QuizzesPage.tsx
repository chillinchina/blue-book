import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertTriangle, ArrowRight, Camera, Check, CheckCircle2, ChevronDown, ChevronUp, Clock, Download, FileText, Layers,
  ListChecks, Loader2, Mic, NotebookPen, Plus, RefreshCw, RotateCcw, Sparkles, Target, Timer, Trophy, X,
} from "lucide-react";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { appendPhotoText } from "../lib/photoText";
import { Button, Card, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, Select, Switch, Tabs, Textarea } from "../components/ui";
import { PhotoTextUpload } from "../components/PhotoTextUpload";
import { OfflinePacksPanel } from "../components/OfflinePacksPanel";
import { listOfflinePacks, saveQuizPack } from "../lib/offlineStudy";
import { cn, formatDateLong, providerDisplayName, timeAgo } from "../lib/utils";
import { useApp } from "../context/AppContext";

/* ------------------------------- Types -------------------------------- */

type SourceKey = "note" | "lecture" | "deck" | "text" | "photo" | "manual";
type Difficulty = "easy" | "medium" | "hard";
type GeneratorSource = "text" | "note" | "lecture" | "deck" | "photo";

interface QuizSummary {
  id: string;
  title: string;
  source: string;
  sourceId: string | null;
  difficulty: string;
  timeLimitSec: number | null;
  level: number;
  highScoreStreak: number;
  createdAt: string;
  lastAttemptAt: string | null;
  questionCount: number;
  attempts: number;
  bestScore: number | null;
  lastScore: number | null;
  levelLabel: string;
}

interface ReviewItem {
  id: string;
  topic: string;
  source: string;
  misses: number;
  cleared: boolean;
  updatedAt: string;
}

interface GeneratedQuizResponse {
  quiz: QuizSummary & { levelLabel: string };
  questionCount: number;
  provider?: string;
  mock?: boolean;
}

const SOURCE_LABEL: Record<string, string> = {
  note: "From notes",
  lecture: "From lecture",
  deck: "From a deck",
  text: "Pasted text",
  photo: "Photo",
  manual: "Built-in",
  exam: "Timed exam",
};

const SOURCE_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  note: NotebookPen,
  lecture: Mic,
  deck: Layers,
  text: FileText,
  photo: Camera,
  manual: ListChecks,
  exam: Timer,
};

const FILTERS: { id: string; label: string }[] = [
  { id: "all", label: "All" },
  { id: "note", label: "Notes" },
  { id: "lecture", label: "Lectures" },
  { id: "deck", label: "Decks" },
  { id: "text", label: "Pasted text" },
  { id: "photo", label: "Photo" },
  { id: "exam", label: "Exams" },
];

const COUNT_OPTIONS = [3, 5, 6, 8, 10, 12, 15, 20];
const MINUTE_OPTIONS = [5, 10, 15, 20, 30, 45, 60];

/* ---------------------------- Page component -------------------------- */

export default function QuizzesPage() {
  useDocumentTitle("Quizzes");
  const navigate = useNavigate();
  const { toast, provider } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, loading, error, reload, setData } = useApi<{ quizzes: QuizSummary[]; reviewQueue: ReviewItem[] }>("/api/quizzes");

  const [filter, setFilter] = useState("all");
  const [showCleared, setShowCleared] = useState(false);
  const [queueBusy, setQueueBusy] = useState<string | null>(null);
  const [queueError, setQueueError] = useState("");

  // Offline quiz packs
  const [packSavingId, setPackSavingId] = useState<string | null>(null);
  const [savedQuizIds, setSavedQuizIds] = useState<Set<string>>(new Set());

  // Timed exam builder
  const [examOpen, setExamOpen] = useState(false);
  const [examCount, setExamCount] = useState("10");
  const [examMinutes, setExamMinutes] = useState("15");
  const [examDifficulty, setExamDifficulty] = useState<Difficulty>("medium");
  const [examBusy, setExamBusy] = useState(false);
  const [examError, setExamError] = useState("");
  const [examResult, setExamResult] = useState<{ quiz: QuizSummary & { levelLabel?: string }; questionCount: number; weakTopics: string[]; missedCount: number; available: number } | null>(null);

  // Generator modal
  const [genOpen, setGenOpen] = useState(false);
  const [sourceType, setSourceType] = useState<GeneratorSource>("text");
  const [text, setText] = useState("");
  const [photoText, setPhotoText] = useState("");
  const [photoReading, setPhotoReading] = useState(false);
  const [noteId, setNoteId] = useState("");
  const [lectureId, setLectureId] = useState("");
  const [deckId, setDeckId] = useState("");
  const [count, setCount] = useState("6");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [timed, setTimed] = useState(false);
  const [minutes, setMinutes] = useState("15");
  const [title, setTitle] = useState("");
  const [genErrors, setGenErrors] = useState<Record<string, string>>({});
  const [genError, setGenError] = useState("");
  const [genBusy, setGenBusy] = useState(false);
  const [generated, setGenerated] = useState<GeneratedQuizResponse | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const notesApi = useApi<{ notes: { id: string; title: string; excerpt: string }[] }>(genOpen ? "/api/notes" : null);
  const lecturesApi = useApi<{ lectures: { id: string; title: string; className: string; status: string }[] }>(genOpen ? "/api/lectures" : null);
  const decksApi = useApi<{ decks: { id: string; title: string; className: string; total: number }[] }>(genOpen ? "/api/decks" : null);

  const openGenerator = () => {
    setSourceType("text");
    setText("");
    setPhotoText("");
    setPhotoReading(false);
    setNoteId("");
    setLectureId("");
    setDeckId("");
    setCount("6");
    setDifficulty("medium");
    setTimed(false);
    setMinutes("15");
    setTitle("");
    setGenErrors({});
    setGenError("");
    setGenerated(null);
    setGenOpen(true);
  };

  // Deep link: /quizzes?new=1 opens the generator (used by quick actions).
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      openGenerator();
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const quizzes = data?.quizzes ?? [];
  const queue = data?.reviewQueue ?? [];
  const openQueue = queue.filter((item) => !item.cleared);
  const clearedQueue = queue.filter((item) => item.cleared);

  const tabs = useMemo(
    () =>
      FILTERS.map((item) => ({
        id: item.id,
        label: item.label,
        count: item.id === "all" ? quizzes.length : quizzes.filter((quiz) => quiz.source === item.id).length,
      })).filter((item) => item.id === "all" || (item.count ?? 0) > 0),
    [quizzes],
  );

  const filtered = filter === "all" ? quizzes : quizzes.filter((quiz) => quiz.source === filter);

  useEffect(() => {
    let active = true;
    const loadPacks = () => {
      listOfflinePacks()
        .then((list) => { if (active) setSavedQuizIds(new Set(list.filter((pack) => pack.kind === "quiz").map((pack) => pack.id))); })
        .catch(() => {});
    };
    loadPacks();
    window.addEventListener("bb:offline-packs", loadPacks);
    return () => { active = false; window.removeEventListener("bb:offline-packs", loadPacks); };
  }, []);

  const saveQuizOffline = async (quiz: QuizSummary) => {
    if (packSavingId) return;
    setPackSavingId(quiz.id);
    try {
      const saved = await saveQuizPack(quiz.id);
      setSavedQuizIds((current) => new Set(current).add(quiz.id));
      toast(`“${quiz.title}” saved on this device with ${saved.questions.length} question${saved.questions.length === 1 ? "" : "s"}. Multiple-choice questions work without a network.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setPackSavingId(null);
    }
  };

  const openExam = () => {
    setExamCount("10");
    setExamMinutes("15");
    setExamDifficulty("medium");
    setExamError("");
    setExamResult(null);
    setExamOpen(true);
  };

  const submitExam = async (event: React.FormEvent) => {
    event.preventDefault();
    setExamError("");
    const countNumber = Number(examCount);
    const minutesNumber = Number(examMinutes);
    if (!Number.isInteger(countNumber) || countNumber < 3 || countNumber > 20) { setExamError("Pick between 3 and 20 questions."); return; }
    if (!Number.isInteger(minutesNumber) || minutesNumber < 5 || minutesNumber > 180) { setExamError("Pick a time limit between 5 and 180 minutes."); return; }
    setExamBusy(true);
    try {
      const result = await api<{ quiz: QuizSummary & { levelLabel?: string }; questionCount: number; weakTopics: string[]; missedCount: number; available: number }>("/api/quizzes/exam", {
        method: "POST",
        body: { questionCount: countNumber, timeLimitMinutes: minutesNumber, difficulty: examDifficulty },
        queue: false,
        cache: false,
      });
      setExamResult(result);
      reload();
    } catch (err) {
      const message = errorMessage(err);
      if (message) setExamError(message);
    } finally {
      setExamBusy(false);
    }
  };

  const stats = useMemo(() => {
    const attempted = quizzes.filter((quiz) => quiz.attempts > 0);
    const scores = attempted.map((quiz) => quiz.bestScore ?? 0);
    const avg = scores.length > 0 ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null;
    const totalAttempts = quizzes.reduce((sum, quiz) => sum + quiz.attempts, 0);
    return { total: quizzes.length, attempted: attempted.length, avg, totalAttempts };
  }, [quizzes]);

  /* ------------------------ Review queue actions ---------------------- */

  const updateQueue = async (id: string, action: "clear" | "reopen") => {
    setQueueError("");
    setQueueBusy(id);
    try {
      const result = await api<{ ok: boolean; queue: ReviewItem[] }>(`/api/review-queue/${id}/${action}`, { method: "POST", body: {}, queue: false });
      setData((current) => (current ? { ...current, reviewQueue: result.queue } : current));
      if (action === "clear") toast("Topic marked as reviewed and cleared from the queue.", "success");
      else toast("Topic reopened in the review queue.", "info");
    } catch (err) {
      const message = errorMessage(err);
      if (message) {
        setQueueError(message);
        toast(message, "danger");
      }
    } finally {
      setQueueBusy(null);
    }
  };

  /* ------------------------- Generate quiz --------------------------- */

  const submitGenerate = async (event: React.FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (sourceType === "text" && text.trim().length < 40) {
      errors.text = "Paste at least a few sentences (40+ characters) so there is enough to ask about.";
    }
    if (sourceType === "photo" && photoText.trim().length < 40) {
      errors.text = photoText.trim().length === 0
        ? "Upload at least one photo first, so Blue Book has something to ask about."
        : "That text is too short. Upload clearer photos of full pages, or edit the text below.";
    }
    if (sourceType === "note" && !noteId) errors.noteId = "Choose a note to make questions from.";
    if (sourceType === "lecture" && !lectureId) errors.lectureId = "Choose a lecture to make questions from.";
    if (sourceType === "deck" && !deckId) errors.deckId = "Choose a deck to make questions from.";
    if (title.trim().length > 120) errors.title = "Keep the title under 120 characters.";
    const countNumber = Number(count);
    if (!Number.isInteger(countNumber) || countNumber < 3 || countNumber > 20) errors.count = "Pick between 3 and 20 questions.";
    const minutesNumber = Number(minutes);
    if (timed && (!Number.isFinite(minutesNumber) || minutesNumber < 1 || minutesNumber > 180)) errors.minutes = "Pick a time limit between 1 and 180 minutes.";
    if (Object.keys(errors).length > 0) {
      setGenErrors(errors);
      return;
    }
    setGenErrors({});
    setGenError("");
    setGenBusy(true);
    try {
      const body: Record<string, unknown> = {
        count: countNumber,
        difficulty,
        timeLimitSec: timed ? Math.round(minutesNumber * 60) : null,
      };
      if (title.trim()) body.title = title.trim();
      if (sourceType === "text") body.text = text.trim();
      if (sourceType === "photo") {
        body.text = photoText.trim();
        body.source = "photo";
      }
      if (sourceType === "note") body.noteId = noteId;
      if (sourceType === "lecture") body.lectureId = lectureId;
      if (sourceType === "deck") body.deckId = deckId;
      const result = await api<GeneratedQuizResponse>("/api/quizzes/generate", { method: "POST", body, queue: false });
      setGenerated(result);
      reload();
    } catch (err) {
      const message = errorMessage(err);
      if (message) setGenError(message);
    } finally {
      setGenBusy(false);
    }
  };

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Practice quizzes."
        description="Turn notes, lectures, a pasted paragraph, or photos into a mock exam. Every answer comes with an explanation, and topics you miss go straight to your review queue."
        actions={
          <>
            <Button variant="secondary" icon={<Timer className="h-4 w-4" />} onClick={openExam}>
              Timed exam
            </Button>
            <Button icon={<Plus className="h-4 w-4" />} onClick={openGenerator}>
              Generate a quiz
            </Button>
          </>
        }
      />

      {/* ------------------------------ Stats ----------------------------- */}
      {data && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card className="p-4">
            <p className="section-label">Quizzes</p>
            <p className="mt-2 font-display text-4xl leading-none text-ink">{stats.total}</p>
            <p className="mt-1.5 text-xs text-muted">{stats.attempted} tried at least once</p>
          </Card>
          <Card className="p-4">
            <p className="section-label">Attempts</p>
            <p className="mt-2 font-display text-4xl leading-none text-ink">{stats.totalAttempts}</p>
            <p className="mt-1.5 text-xs text-muted">Rounds completed</p>
          </Card>
          <Card className="p-4">
            <p className="section-label">Average best</p>
            <p className="mt-2 font-display text-4xl leading-none text-ink">{stats.avg === null ? "—" : `${stats.avg}%`}</p>
            <p className="mt-1.5 text-xs text-muted">{stats.avg === null ? "No attempts yet" : "Across tried quizzes"}</p>
          </Card>
          <Card className={cn("p-4", openQueue.length > 0 && "border-coral/40 bg-coral/[0.05]")}>
            <p className="section-label">Review queue</p>
            <p className="mt-2 font-display text-4xl leading-none text-ink">{openQueue.length}</p>
            <p className="mt-1.5 text-xs text-muted">{openQueue.length === 0 ? "Nothing queued" : `Topic${openQueue.length === 1 ? "" : "s"} to revisit`}</p>
          </Card>
        </div>
      )}

      {/* ----------------------------- Content ---------------------------- */}
      {loading && !data && <LoadingState rows={4} label="Loading your quizzes" />}
      {error && !data && <ErrorState message={error} onRetry={reload} />}

      {data && (
        <div className="grid gap-6 xl:grid-cols-12">
          <div className="min-w-0 xl:col-span-8">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Tabs items={tabs} value={filter} onChange={setFilter} ariaLabel="Filter quizzes by source" />
              <span className="text-xs font-medium text-muted">
                {filtered.length} quiz{filtered.length === 1 ? "" : "es"}
              </span>
            </div>

            {quizzes.length === 0 && (
              <EmptyState
                icon={<ListChecks className="h-6 w-6" />}
                title="No quizzes yet"
                description="Paste a paragraph, upload photos, pick a lecture, or choose one of your decks. Blue Book writes multiple-choice, short-answer, and essay questions with explanations."
                action={
                  <>
                    <Button icon={<Sparkles className="h-4 w-4" />} onClick={openGenerator}>Generate my first quiz</Button>
                    <Link to="/notes" className="btn-secondary">Open notes</Link>
                  </>
                }
              />
            )}

            {quizzes.length > 0 && filtered.length === 0 && (
              <EmptyState
                icon={<ListChecks className="h-6 w-6" />}
                title={`No ${FILTERS.find((item) => item.id === filter)?.label.toLowerCase()} quizzes yet`}
                description="Generate one from this source or switch the filter."
                action={
                  <>
                    <Button icon={<Plus className="h-4 w-4" />} onClick={openGenerator}>Generate a quiz</Button>
                    <Button variant="secondary" onClick={() => setFilter("all")}>Show all quizzes</Button>
                  </>
                }
              />
            )}

            {filtered.length > 0 && (
              <div className="space-y-3.5">
                {filtered.map((quiz) => {
                  const SourceIcon = SOURCE_ICON[quiz.source] ?? FileText;
                  const tried = quiz.attempts > 0 && quiz.bestScore !== null;
                  const best = quiz.bestScore ?? 0;
                  const bestTone = best >= 80 ? "bg-success/15 text-success border-success/30" : best >= 60 ? "bg-lemon text-[#12151f] border-[#12151f]/10" : "bg-coral/15 text-coral border-coral/30";
                  const diffTone = quiz.difficulty === "hard" ? "danger" : quiz.difficulty === "easy" ? "success" : "lemon";
                  return (
                    <Card key={quiz.id} className="group relative overflow-hidden p-5 transition hover:-translate-y-0.5 hover:border-primary/35">
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                            <Pill tone="primary" icon={<SourceIcon className="h-3 w-3" />}>{SOURCE_LABEL[quiz.source] ?? "Practice"}</Pill>
                            <Pill tone={diffTone}>{quiz.levelLabel} · Level {quiz.level}</Pill>
                            <Pill tone="muted" icon={<Clock className="h-3 w-3" />}>{quiz.timeLimitSec ? formatTimePublic(quiz.timeLimitSec) : "Untimed"}</Pill>
                          </div>
                          <h2 className="font-display text-[1.7rem] leading-[1.08] tracking-[-0.01em] text-ink">
                            <Link to={`/quizzes/${quiz.id}`} className="after:absolute after:inset-0 focus:outline-none" aria-label={`Open quiz: ${quiz.title}`}>
                              {quiz.title}
                            </Link>
                          </h2>
                          <p className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                            <span className="inline-flex items-center gap-1 font-semibold text-ink/80"><ListChecks className="h-3.5 w-3.5" aria-hidden="true" /> {quiz.questionCount} question{quiz.questionCount === 1 ? "" : "s"}</span>
                            <span aria-hidden="true">·</span>
                            <span>{quiz.attempts === 0 ? "Not tried yet" : `${quiz.attempts} attempt${quiz.attempts === 1 ? "" : "s"}`}</span>
                            {quiz.lastAttemptAt && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Last tried {timeAgo(quiz.lastAttemptAt)}</span>
                              </>
                            )}
                          </p>
                          <p className="mt-2 text-[11px] leading-relaxed text-faint">
                            {quiz.level >= 3
                              ? "At the highest level for this set. Keep going to hold your streak."
                              : quiz.highScoreStreak > 0
                                ? `One more round above 80% raises this set to the next difficulty.`
                                : "Score 80%+ two rounds in a row and the next round moves up a level."}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end">
                          <span className={cn("flex h-16 w-16 flex-col items-center justify-center rounded-2xl border text-center", tried ? bestTone : "border-line bg-paper text-muted")}>
                            {tried ? (
                              <>
                                <span className="text-lg font-bold leading-none">{quiz.bestScore}%</span>
                                <span className="mt-0.5 text-[8px] font-bold uppercase tracking-wider opacity-75">Best</span>
                              </>
                            ) : (
                              <>
                                <Target className="h-5 w-5" aria-hidden="true" />
                                <span className="mt-1 text-[8px] font-bold uppercase tracking-wider">New</span>
                              </>
                            )}
                          </span>
                        </div>
                      </div>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3.5">
                        <span className="text-[11px] font-medium text-muted">
                          {tried ? `Last score ${quiz.lastScore ?? 0}%` : "Explanations after every answer"}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void saveQuizOffline(quiz)}
                            disabled={packSavingId === quiz.id}
                            className="btn-ghost btn-sm relative z-10"
                            title="Save this quiz on this device for practice without a network"
                          >
                            {packSavingId === quiz.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : savedQuizIds.has(quiz.id) ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <Download className="h-3.5 w-3.5" aria-hidden="true" />}
                            {savedQuizIds.has(quiz.id) ? "Saved offline" : "Save offline"}
                          </button>
                          {quiz.source !== "text" && quiz.source !== "manual" && quiz.attempts > 0 && (
                            <Link to={`/quizzes/${quiz.id}`} className="btn-secondary btn-sm relative z-10">Open</Link>
                          )}
                          <Link to={`/quizzes/${quiz.id}`} className="btn-primary btn-sm relative z-10">
                            {quiz.attempts > 0 ? "Retake" : "Start quiz"} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          {/* -------------------------- Review queue ------------------------ */}
          <aside className="space-y-4 xl:col-span-4">
            <Card className="overflow-hidden">
              <div className="border-b border-line bg-paper/50 px-5 py-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="inline-flex items-center gap-2 text-[15px] font-bold text-ink">
                    <AlertTriangle className="h-4 w-4 text-coral" aria-hidden="true" /> Review queue
                  </h2>
                  <Pill tone={openQueue.length > 0 ? "danger" : "success"}>{openQueue.length} open</Pill>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  Topics you scored under 60% on land here. Clear one when you have reviewed it, or let a correct answer on a later quiz clear it for you.
                </p>
              </div>
              <div className="px-5 py-4">
                {queueError && (
                  <InlineNotice tone="danger" className="mb-3">{queueError}</InlineNotice>
                )}
                {openQueue.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
                    <span className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl bg-success/10 text-success"><CheckCircle2 className="h-5 w-5" aria-hidden="true" /></span>
                    <p className="text-sm font-semibold text-ink">Nothing queued right now</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">If a quiz flags a weak topic, it will show up here automatically. Nothing to catch up on.</p>
                  </div>
                ) : (
                  <ul className="space-y-3">
                    {openQueue.map((item) => (
                      <li key={item.id} className="rounded-2xl border border-coral/25 bg-coral/[0.045] p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-bold leading-snug text-ink">{item.topic}</p>
                          <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[10px] font-bold text-coral">{item.misses} miss{item.misses === 1 ? "" : "es"}</span>
                        </div>
                        <p className="mt-1 text-[11px] text-muted">Flagged {timeAgo(item.updatedAt)} · {item.source === "quiz" ? "from a quiz" : item.source}</p>
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <Link to={`/notes?ask=${encodeURIComponent(item.topic)}`} className="btn-secondary btn-sm">
                            <NotebookPen className="h-3 w-3" aria-hidden="true" /> Review in notes
                          </Link>
                          <Button variant="ghost" size="sm" loading={queueBusy === item.id} icon={queueBusy !== item.id ? <CheckCircle2 className="h-3.5 w-3.5" /> : undefined} onClick={() => void updateQueue(item.id, "clear")}>
                            Mark reviewed
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                {clearedQueue.length > 0 && (
                  <div className="mt-4 border-t border-line pt-3">
                    <button type="button" onClick={() => setShowCleared((value) => !value)} aria-expanded={showCleared} className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-muted transition hover:text-ink">
                      <span>{clearedQueue.length} cleared topic{clearedQueue.length === 1 ? "" : "s"}</span>
                      {showCleared ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                    {showCleared && (
                      <ul className="mt-2.5 space-y-2">
                        {clearedQueue.map((item) => (
                          <li key={item.id} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper/40 px-3 py-2">
                            <span className="min-w-0">
                              <span className="block truncate text-xs font-semibold text-ink">{item.topic}</span>
                              <span className="block text-[10px] text-muted">{item.misses} miss{item.misses === 1 ? "" : "es"} · cleared</span>
                            </span>
                            <button type="button" disabled={queueBusy === item.id} onClick={() => void updateQueue(item.id, "reopen")} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-primary transition hover:bg-primary/10 disabled:opacity-50">
                              {queueBusy === item.id ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-3 w-3" aria-hidden="true" />} Reopen
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </Card>

            <Card className="p-5">
              <h2 className="inline-flex items-center gap-2 text-[15px] font-bold text-ink"><Trophy className="h-4 w-4 text-primary" aria-hidden="true" /> How adaptive difficulty works</h2>
              <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-muted">
                <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" /> Every quiz starts at Easy, Medium, or Hard — you choose when you generate it.</li>
                <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" /> Score 80% or higher on two rounds in a row and the next round moves up one level, up to Hard.</li>
                <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" /> A lower score resets that two-round count. It never lowers the level or takes away progress.</li>
                <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" /> Answers are graded by {provider.mock ? "the mock grader" : "the live AI provider"}. AI grading is an estimate; your instructor may grade differently.</li>
              </ul>
            </Card>
          </aside>
        </div>
      )}

      <OfflinePacksPanel className="mt-7" />

      {/* --------------------------- Timed exam modal -------------------- */}
      <Modal
        open={examOpen}
        onClose={() => { if (!examBusy) setExamOpen(false); }}
        title={examResult ? "Your timed exam is ready" : "Timed exam from weak topics"}
        description={examResult ? undefined : "Blue Book builds a timed exam from questions already in your quizzes: first your weak topics and questions you missed, then other questions to fill the set."}
        size="lg"
        footer={
          examResult ? (
            <>
              <Button variant="secondary" onClick={() => setExamOpen(false)}>Close</Button>
              <Button icon={<ArrowRight className="h-4 w-4" />} onClick={() => navigate(`/quizzes/${examResult.quiz.id}`)}>
                Open timed exam
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setExamOpen(false)} disabled={examBusy}>Cancel</Button>
              <Button type="submit" form="timed-exam-form" loading={examBusy} disabled={examBusy} icon={!examBusy ? <Timer className="h-4 w-4" /> : undefined}>
                {examBusy ? "Building exam…" : "Build timed exam"}
              </Button>
            </>
          )
        }
      >
        {examResult ? (
          <div>
            <div className="flex items-start gap-3 rounded-2xl bg-lemon/50 p-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-ink"><Timer className="h-5 w-5" aria-hidden="true" /></span>
              <div className="min-w-0">
                <p className="font-display text-2xl leading-tight text-ink">{examResult.quiz.title}</p>
                <p className="mt-1 text-sm text-muted">{examResult.questionCount} question{examResult.questionCount === 1 ? "" : "s"} · {formatTimePublic(examResult.quiz.timeLimitSec)} · {examResult.quiz.levelLabel ?? examDifficulty}</p>
              </div>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              <div className="rounded-xl border border-line bg-paper/50 px-3.5 py-3">
                <p className="font-display text-3xl leading-none text-ink">{examResult.missedCount}</p>
                <p className="mt-1 text-xs font-bold text-ink">Previously missed</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted">Questions you got wrong before.</p>
              </div>
              <div className="rounded-xl border border-line bg-paper/50 px-3.5 py-3">
                <p className="font-display text-3xl leading-none text-ink">{examResult.weakTopics.length}</p>
                <p className="mt-1 text-xs font-bold text-ink">Weak topics</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{examResult.weakTopics.length > 0 ? examResult.weakTopics.slice(0, 3).join(", ") : "No weak topics yet"}</p>
              </div>
              <div className="rounded-xl border border-line bg-paper/50 px-3.5 py-3">
                <p className="font-display text-3xl leading-none text-ink">{examResult.available}</p>
                <p className="mt-1 text-xs font-bold text-ink">Question pool</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted">Questions from your past quizzes.</p>
              </div>
            </div>
            <p className="mt-4 rounded-xl bg-paper px-3.5 py-2.5 text-xs leading-relaxed text-muted">
              {examResult.missedCount === 0 && examResult.weakTopics.length === 0
                ? "No weak topics or missed questions yet, so Blue Book filled the exam with questions from your quizzes. Miss a topic on a future quiz and it will show up here first."
                : "Weak topics and missed questions were picked first. Take it in one sitting: the timer runs, and the report at the end includes your score and a short study plan for what to review next."}
            </p>
            {provider.mock && <p className="mt-2 text-[11px] leading-relaxed text-faint">Questions and grading use the mock provider. Written answers are graded by the mock grader.</p>}
          </div>
        ) : (
          <form id="timed-exam-form" onSubmit={submitExam} className="space-y-5" noValidate>
            {examError && <InlineNotice tone="danger">{examError}</InlineNotice>}
            <InlineNotice tone="info">
              This does not use AI to write new questions, so it still works when your daily AI limit is reached. If you have no quizzes yet, Blue Book will ask you to generate a practice quiz first.
            </InlineNotice>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Questions" htmlFor="exam-count">
                <Select id="exam-count" value={examCount} onChange={(event) => setExamCount(event.target.value)}>
                  {[5, 8, 10, 12, 15, 20].map((value) => <option key={value} value={value}>{value} questions</option>)}
                </Select>
              </Field>
              <Field label="Time limit" htmlFor="exam-minutes">
                <Select id="exam-minutes" value={examMinutes} onChange={(event) => setExamMinutes(event.target.value)}>
                  {[5, 10, 15, 20, 30, 45, 60].map((value) => <option key={value} value={value}>{value} minutes</option>)}
                </Select>
              </Field>
            </div>
            <div>
              <p className="label">Difficulty label</p>
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="Exam difficulty">
                {([
                  { id: "easy" as const, label: "Easy", hint: "Recall and basics" },
                  { id: "medium" as const, label: "Medium", hint: "Explain and apply" },
                  { id: "hard" as const, label: "Hard", hint: "Analyze and connect" },
                ]).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={examDifficulty === item.id}
                    onClick={() => setExamDifficulty(item.id)}
                    className={cn("rounded-xl border-2 px-3 py-2.5 text-left transition", examDifficulty === item.id ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35")}
                  >
                    <span className="block text-sm font-bold text-ink">{item.label}</span>
                    <span className="mt-0.5 block text-[11px] text-muted">{item.hint}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="rounded-xl bg-paper px-3.5 py-2.5 text-[11px] leading-relaxed text-muted">
              The timer starts when you press Start. When time runs out, your attempt finishes automatically. At the end you get a score report, topic breakdown, and a short study plan.
            </div>
          </form>
        )}
      </Modal>

      {/* --------------------------- Generator modal ---------------------- */}
      <Modal
        open={genOpen}
        onClose={() => { if (!genBusy) setGenOpen(false); }}
        title={generated ? "Your quiz is ready" : "Generate a practice quiz"}
        description={generated ? undefined : "Pick a source, choose how many questions you want, and Blue Book writes the exam with answer explanations."}
        size="lg"
        footer={
          generated ? (
            <>
              <Button variant="secondary" onClick={() => setGenOpen(false)}>Close</Button>
              <Button icon={<ArrowRight className="h-4 w-4" />} onClick={() => navigate(`/quizzes/${generated.quiz.id}`)}>
                Start quiz
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setGenOpen(false)} disabled={genBusy}>Cancel</Button>
              <Button type="submit" form="generate-quiz-form" loading={genBusy} disabled={sourceType === "photo" && photoReading} icon={!genBusy ? <Sparkles className="h-4 w-4" /> : undefined}>
                {genBusy ? "Writing questions…" : sourceType === "photo" && photoReading ? "Reading photos…" : "Generate quiz"}
              </Button>
            </>
          )
        }
      >
        {generated ? (
          <div>
            <div className="flex items-start gap-3 rounded-2xl bg-lemon/50 p-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-ink"><ListChecks className="h-5 w-5" aria-hidden="true" /></span>
              <div className="min-w-0">
                <p className="font-display text-2xl leading-tight text-ink">{generated.quiz.title}</p>
                <p className="mt-1 text-sm text-muted">
                  {generated.questionCount} question{generated.questionCount === 1 ? "" : "s"} · {generated.quiz.levelLabel ?? generated.quiz.difficulty} · {formatTimePublic(generated.quiz.timeLimitSec)}
                </p>
              </div>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              {[
                { title: "Answer one at a time", body: "Get an explanation right after each question, before moving on." },
                { title: "Weak topics get queued", body: "Anything under 60% goes to your review queue automatically." },
                { title: "Adaptive rounds", body: "Two scores above 80% raise the difficulty of the next round." },
              ].map((item) => (
                <div key={item.title} className="rounded-xl border border-line bg-paper/50 px-3.5 py-3">
                  <p className="text-xs font-bold text-ink">{item.title}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{item.body}</p>
                </div>
              ))}
            </div>
            <p className="mt-4 rounded-xl bg-paper px-3.5 py-2.5 text-xs leading-relaxed text-muted">
              {generated.mock
                ? "Mock AI wrote these questions from your source. They follow the structure of your text, but review them with a critical eye before treating them as exam-ready."
                : `Questions were written by ${generated.provider || "the live AI provider"}. AI can make mistakes, so check anything surprising against your course material.`}
            </p>
            {(generated.quiz.source === "text" || generated.quiz.source === "photo" || generated.quiz.source === "manual") && (
              <p className="mt-2 text-[11px] leading-relaxed text-faint">Tip: quizzes made from a note, deck, or lecture can generate a fresh “next round” later. Pasted-text and photo quizzes keep this exact question set.</p>
            )}
          </div>
        ) : (
          <form id="generate-quiz-form" onSubmit={submitGenerate} className="space-y-5" noValidate>
            {genError && <InlineNotice tone="danger">{genError}</InlineNotice>}

            {/* Source picker */}
            <div>
              <p className="label">Where should the questions come from?</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="group" aria-label="Quiz source">
                {([
                  { id: "text" as const, label: "Paste text", icon: FileText, hint: "Notes or a paragraph" },
                  { id: "photo" as const, label: "Photos", icon: Camera, hint: "Upload one or more pages" },
                  { id: "note" as const, label: "A note", icon: NotebookPen, hint: "Pick from your notebook" },
                  { id: "lecture" as const, label: "A lecture", icon: Mic, hint: "Use the transcript" },
                  { id: "deck" as const, label: "A deck", icon: Layers, hint: "Use your flashcards" },
                ]).map((item) => {
                  const Icon = item.icon;
                  const active = sourceType === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => { setSourceType(item.id); setGenErrors({}); setGenError(""); }}
                      className={cn("rounded-2xl border-2 p-3 text-left transition", active ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35")}
                    >
                      <span className={cn("mb-2 flex h-8 w-8 items-center justify-center rounded-lg", active ? "bg-primary text-primary-ink" : "bg-surface text-ink")}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                      <span className="block text-[13px] font-bold text-ink">{item.label}</span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-muted">{item.hint}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Source fields */}
            {sourceType === "text" && (
              <Field
                label="Source text"
                htmlFor="quiz-text"
                error={genErrors.text}
                hint={`${text.trim().length} characters. Works best with definitions, explanations, and full sentences rather than bullet fragments.`}
              >
                <Textarea
                  id="quiz-text"
                  value={text}
                  onChange={(event) => { setText(event.target.value); setGenErrors((current) => ({ ...current, text: "" })); }}
                  placeholder="Paste a paragraph from your notes, a study guide, or a reading…"
                  className="min-h-[150px]"
                  invalid={Boolean(genErrors.text)}
                  maxLength={80000}
                />
              </Field>
            )}

            {sourceType === "photo" && (
              <div className="space-y-3">
                <div>
                  <p className="label">Photos of your notes or textbook pages</p>
                  <PhotoTextUpload
                    disabled={genBusy}
                    onBusyChange={setPhotoReading}
                    onText={(value) => {
                      // Add the text from the new photos below what is already in the box.
                      setPhotoText((current) => appendPhotoText(current, value));
                      setGenErrors((current) => ({ ...current, text: "" }));
                      setGenError("");
                    }}
                  />
                </div>
                <Field
                  label="Text from your photos"
                  htmlFor="quiz-photo-text"
                  error={genErrors.text}
                  hint={`${photoText.trim().length} characters · 40 minimum. Fix any words the photos got wrong before you generate.`}
                  labelAction={photoText.trim().length > 0 ? (
                    <button
                      type="button"
                      onClick={() => { setPhotoText(""); setGenErrors((current) => ({ ...current, text: "" })); }}
                      disabled={genBusy || photoReading}
                      className="text-[11px] font-bold text-primary transition hover:underline disabled:opacity-50"
                    >
                      Clear text
                    </button>
                  ) : undefined}
                >
                  <Textarea
                    id="quiz-photo-text"
                    value={photoText}
                    onChange={(event) => { setPhotoText(event.target.value); setGenErrors((current) => ({ ...current, text: "" })); }}
                    placeholder="Upload photos above, or type the text here…"
                    className="min-h-[150px]"
                    invalid={Boolean(genErrors.text)}
                    maxLength={80000}
                  />
                </Field>
              </div>
            )}

            {sourceType === "note" && (
              <Field label="Choose a note" htmlFor="quiz-note" error={genErrors.noteId}>
                {notesApi.loading && !notesApi.data ? (
                  <div className="skeleton h-11 w-full" />
                ) : notesApi.error && !notesApi.data ? (
                  <InlineNotice tone="danger" action={<Button variant="secondary" size="sm" onClick={notesApi.reload}>Try again</Button>}>{notesApi.error}</InlineNotice>
                ) : (notesApi.data?.notes.length ?? 0) === 0 ? (
                  <div className="rounded-xl border border-dashed border-line bg-paper/40 px-4 py-4 text-sm text-muted">
                    You don’t have any notes yet. <Link to="/notes?new=1" className="link">Write a note</Link> first, or paste text instead.
                  </div>
                ) : (
                  <Select id="quiz-note" value={noteId} onChange={(event) => { setNoteId(event.target.value); setGenErrors((current) => ({ ...current, noteId: "" })); }} invalid={Boolean(genErrors.noteId)}>
                    <option value="">Select a note…</option>
                    {notesApi.data!.notes.map((note) => <option key={note.id} value={note.id}>{note.title}</option>)}
                  </Select>
                )}
              </Field>
            )}

            {sourceType === "lecture" && (
              <Field label="Choose a lecture" htmlFor="quiz-lecture" error={genErrors.lectureId}>
                {lecturesApi.loading && !lecturesApi.data ? (
                  <div className="skeleton h-11 w-full" />
                ) : lecturesApi.error && !lecturesApi.data ? (
                  <InlineNotice tone="danger" action={<Button variant="secondary" size="sm" onClick={lecturesApi.reload}>Try again</Button>}>{lecturesApi.error}</InlineNotice>
                ) : (lecturesApi.data?.lectures.length ?? 0) === 0 ? (
                  <div className="rounded-xl border border-dashed border-line bg-paper/40 px-4 py-4 text-sm text-muted">
                    No lectures recorded yet. <Link to="/lectures?new=1" className="link">Record or add one</Link>, or paste text instead.
                  </div>
                ) : (
                  <Select id="quiz-lecture" value={lectureId} onChange={(event) => { setLectureId(event.target.value); setGenErrors((current) => ({ ...current, lectureId: "" })); }} invalid={Boolean(genErrors.lectureId)}>
                    <option value="">Select a lecture…</option>
                    {lecturesApi.data!.lectures.filter((lecture) => lecture.status === "ready").map((lecture) => <option key={lecture.id} value={lecture.id}>{lecture.title}{lecture.className ? ` · ${lecture.className}` : ""}</option>)}
                  </Select>
                )}
              </Field>
            )}

            {sourceType === "deck" && (
              <Field label="Choose a deck" htmlFor="quiz-deck" error={genErrors.deckId}>
                {decksApi.loading && !decksApi.data ? (
                  <div className="skeleton h-11 w-full" />
                ) : decksApi.error && !decksApi.data ? (
                  <InlineNotice tone="danger" action={<Button variant="secondary" size="sm" onClick={decksApi.reload}>Try again</Button>}>{decksApi.error}</InlineNotice>
                ) : (decksApi.data?.decks.length ?? 0) === 0 ? (
                  <div className="rounded-xl border border-dashed border-line bg-paper/40 px-4 py-4 text-sm text-muted">
                    No decks yet. <Link to="/flashcards" className="link">Make some flashcards</Link> first, or paste text instead.
                  </div>
                ) : (
                  <Select id="quiz-deck" value={deckId} onChange={(event) => { setDeckId(event.target.value); setGenErrors((current) => ({ ...current, deckId: "" })); }} invalid={Boolean(genErrors.deckId)}>
                    <option value="">Select a deck…</option>
                    {decksApi.data!.decks.map((deck) => <option key={deck.id} value={deck.id}>{deck.title} · {deck.total} card{deck.total === 1 ? "" : "s"}</option>)}
                  </Select>
                )}
              </Field>
            )}

            {/* Settings */}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="How many questions?" htmlFor="quiz-count" error={genErrors.count}>
                <Select id="quiz-count" value={count} onChange={(event) => setCount(event.target.value)} invalid={Boolean(genErrors.count)}>
                  {COUNT_OPTIONS.map((value) => <option key={value} value={value}>{value} questions</option>)}
                </Select>
              </Field>
              <Field label="Quiz title" htmlFor="quiz-title" error={genErrors.title} optional hint="Leave blank and Blue Book names it for you.">
                <Input ref={titleRef} id="quiz-title" value={title} onChange={(event) => { setTitle(event.target.value); setGenErrors((current) => ({ ...current, title: "" })); }} placeholder="e.g. Cell Biology Exam 2" maxLength={120} invalid={Boolean(genErrors.title)} />
              </Field>
            </div>

            <div>
              <p className="label">Difficulty</p>
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="Difficulty">
                {([
                  { id: "easy" as const, label: "Easy", hint: "Recall and basics" },
                  { id: "medium" as const, label: "Medium", hint: "Explain and apply" },
                  { id: "hard" as const, label: "Hard", hint: "Analyze and connect" },
                ]).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={difficulty === item.id}
                    onClick={() => setDifficulty(item.id)}
                    className={cn("rounded-xl border-2 px-3 py-2.5 text-left transition", difficulty === item.id ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35")}
                  >
                    <span className="block text-sm font-bold text-ink">{item.label}</span>
                    <span className="mt-0.5 block text-[11px] text-muted">{item.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-line bg-paper/40 p-4">
              <Switch
                checked={timed}
                onChange={(next) => { setTimed(next); setGenErrors((current) => ({ ...current, minutes: "" })); }}
                label="Timed exam mode"
                description="A countdown runs while you answer. When it hits zero, the attempt finishes and you’ll see a report of what you completed. You can still choose an untimed practice attempt when you start."
              />
              {timed && (
                <div className="mt-3.5 max-w-xs">
                  <Field label="Time limit" htmlFor="quiz-minutes" error={genErrors.minutes}>
                    <Select id="quiz-minutes" value={minutes} onChange={(event) => setMinutes(event.target.value)} invalid={Boolean(genErrors.minutes)}>
                      {MINUTE_OPTIONS.map((value) => <option key={value} value={value}>{value} minutes</option>)}
                    </Select>
                  </Field>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-paper px-3.5 py-2.5 text-[11px] leading-relaxed text-muted">
              {provider.mock
                ? "Mock AI is on, so no key is needed. Mock questions follow the structure of your source, including multiple-choice, short-answer, and essay questions with rubrics."
                : `Questions are written by ${providerDisplayName(provider.name)} (${provider.model}). AI can make mistakes; check surprising facts against your course material.`}
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

function formatTimePublic(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "Untimed";
  if (seconds <= 0) return "Untimed";
  const minutes = Math.round(seconds / 60);
  return `${minutes} min`;
}
