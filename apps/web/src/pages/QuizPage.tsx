import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Clock, Download, FileText, Flag, Layers,
  ListChecks, Loader2, NotebookPen, Play, RotateCcw, Sparkles, Target, Timer, WifiOff, X, XCircle,
} from "lucide-react";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { ApiError, api, errorMessage } from "../lib/api";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, InlineNotice, LoadingState, Pill, ProgressBar } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { cn, formatClock, formatDateLong, timeAgo } from "../lib/utils";
import { useApp } from "../context/AppContext";
import { getQuizPack, saveQuizPack, type OfflineQuizPack } from "../lib/offlineStudy";

/* ------------------------------- Types -------------------------------- */

type QuestionType = "multiple_choice" | "short_answer" | "essay";
type Phase = "intro" | "taking" | "submitting" | "report";

interface RubricCriterion { criterion: string; weight: number; detail: string }
interface RubricScore { criterion: string; score: number; feedback: string }

interface PublicQuestion {
  id: string;
  position: number;
  type: QuestionType;
  prompt: string;
  options: string[];
  rubric: RubricCriterion[];
  topic: string;
  points: number;
}

interface QuizRecord {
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
  levelLabel: string;
}

interface AttemptRecord {
  id: string;
  completedAt: string;
  report: { scorePercent?: number; timedOut?: boolean } | null;
}

interface QuizDetailResponse {
  quiz: QuizRecord;
  questions: PublicQuestion[];
  attempts: AttemptRecord[];
}

interface AnswerFeedback {
  questionId: string;
  type: QuestionType;
  correct: boolean;
  score: number;
  correctIndex?: number;
  correctAnswer?: string;
  selectedIndex?: number;
  explanation?: string;
  optionRationales?: string[];
  feedback?: string;
  missing?: string[];
  rubric?: RubricScore[];
  strengths?: string[];
  improvements?: string[];
  provider?: string;
  mock?: boolean;
}

interface AnswerRecord {
  questionId: string;
  response: string | number;
  score?: number;
  feedback?: AnswerFeedback;
}

interface ReportByTopic { topic: string; earned: number; total: number; missed: number; percent: number }

interface QuizReport {
  quizId: string;
  quizTitle: string;
  scorePercent: number;
  earnedPoints: number;
  totalPoints: number;
  correctCount: number;
  totalQuestions: number;
  weakTopics: string[];
  byTopic: ReportByTopic[];
  timeSpentSec: number;
  timedOut: boolean;
  levelUp: boolean;
  level: number;
  levelLabel: string;
  adaptiveMessage: string;
  nextSteps: string[];
  studyPlan?: { topic: string; minutes: number; action: string }[];
  studyPlanMinutes?: number;
  generatedAt: string;
}

interface FinishResponse {
  attemptId: string;
  report: QuizReport;
  quiz: QuizRecord;
  gamification?: { xp: number; level: number; leveledUp: boolean };
  reviewQueue?: { id: string; topic: string }[];
}

interface NextRoundResponse {
  quiz: QuizRecord;
  questionCount: number;
}

const TYPE_LABEL: Record<QuestionType, string> = {
  multiple_choice: "Multiple choice",
  short_answer: "Short answer",
  essay: "Essay · rubric graded",
};

const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

/* ---------------------------- Page component -------------------------- */

export default function QuizPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast, refreshGamification, settings } = useApp();
  const { data, loading, error, reload } = useApi<QuizDetailResponse>(id ? `/api/quizzes/${id}` : null, [id]);
  const [pack, setPack] = useState<OfflineQuizPack | null>(null);
  const [packLoaded, setPackLoaded] = useState(false);
  const [savingOffline, setSavingOffline] = useState(false);
  const [pendingSyncReport, setPendingSyncReport] = useState(false);
  const [pendingHadWritten, setPendingHadWritten] = useState(false);

  useEffect(() => {
    let active = true;
    setPackLoaded(false);
    if (!id) { setPack(null); setPackLoaded(true); return; }
    getQuizPack(id)
      .then((saved) => { if (active) { setPack(saved); setPackLoaded(true); } })
      .catch(() => { if (active) setPackLoaded(true); });
    return () => { active = false; };
  }, [id]);

  const fromPack = !data && Boolean(pack && packLoaded);
  const effectiveQuestions = useMemo<PublicQuestion[]>(() => {
    if (data) return data.questions;
    if (fromPack && pack) {
      return pack.questions.map((question) => ({
        id: question.id,
        position: question.position,
        type: question.type,
        prompt: question.prompt,
        options: question.options ?? [],
        rubric: question.rubric ?? [],
        topic: question.topic,
        points: question.points,
      }));
    }
    return [];
  }, [data, fromPack, pack]);
  const packQuiz = fromPack && pack
    ? { ...pack.quiz, levelLabel: pack.quiz.levelLabel ?? (pack.quiz.level >= 3 ? "Hard" : pack.quiz.level === 2 ? "Medium" : "Easy") }
    : null;
  const quiz: QuizRecord | null = data?.quiz ?? packQuiz;
  const questions = effectiveQuestions;
  const attempts = data?.attempts ?? (fromPack && pack ? pack.attempts : []);
  const total = questions.length;

  useDocumentTitle(quiz ? quiz.title : "Quiz");

  const [phase, setPhase] = useState<Phase>("intro");
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, AnswerRecord>>({});
  const [drafts, setDrafts] = useState<Record<string, string | number>>({});
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const [useTimer, setUseTimer] = useState(true);

  // Timer
  const [timerRunning, setTimerRunning] = useState(false);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const finishingRef = useRef(false);
  const finishRef = useRef<((timedOut: boolean) => void) | null>(null);
  const timedOutRef = useRef(false);
  const timeoutEndRef = useRef<number | null>(null);

  // Finish / report
  const [finishOpen, setFinishOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [finishError, setFinishError] = useState("");
  const [reportData, setReportData] = useState<FinishResponse | null>(null);
  const [nextBusy, setNextBusy] = useState(false);
  const [nextError, setNextError] = useState("");

  /* ----------------------- Reset when quiz changes ------------------- */
  useEffect(() => {
    setPhase("intro");
    setIndex(0);
    setAnswers({});
    setDrafts({});
    setChecking(false);
    setCheckError("");
    setUseTimer(true);
    setTimerRunning(false);
    setTimeLeft(null);
    deadlineRef.current = null;
    finishingRef.current = false;
    timedOutRef.current = false;
    timeoutEndRef.current = null;
    setFinishOpen(false);
    setLeaveOpen(false);
    setFinishError("");
    setReportData(null);
    setNextBusy(false);
    setNextError("");
    setPendingSyncReport(false);
    setPendingHadWritten(false);
  }, [id]);

  // Warn before closing the tab in the middle of an attempt.
  useEffect(() => {
    if (phase !== "taking") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [phase]);

  /* ------------------------ Finish the attempt ----------------------- */
  const buildPendingReport = (durationSec: number, wasTimedOut: boolean): QuizReport => {
    const answerList = Object.values(answers);
    const pendingWritten = answerList.some((entry) => !entry.feedback && typeof entry.response === "string" && entry.response.trim().length > 0);
    const byTopic = new Map<string, { topic: string; earned: number; total: number; missed: number }>();
    const weakTopics: string[] = [];
    let earned = 0;
    let totalPoints = 0;
    let correctCount = 0;
    let countedQuestions = 0;
    for (const question of questions) {
      const answer = answers[question.id];
      // When written answers are waiting for AI grading, show a multiple-choice score only.
      if (pendingWritten && question.type !== "multiple_choice") continue;
      totalPoints += question.points;
      countedQuestions += 1;
      let scoreFraction = 0;
      if (answer) {
        if (question.type === "multiple_choice") {
          const stored = pack?.questions.find((item) => item.id === question.id);
          const correct = answer.feedback ? Boolean(answer.feedback.correct) : typeof answer.response === "number" && stored?.correctIndex === answer.response;
          scoreFraction = correct ? 1 : 0;
        } else {
          scoreFraction = Math.max(0, Math.min(1, Number(answer.feedback?.score ?? answer.score ?? 0)));
        }
      }
      earned += scoreFraction * question.points;
      if (scoreFraction >= 0.6) correctCount += 1;
      else weakTopics.push(question.topic);
      const topic = byTopic.get(question.topic) ?? { topic: question.topic, earned: 0, total: 0, missed: 0 };
      topic.earned += scoreFraction * question.points;
      topic.total += question.points;
      if (scoreFraction < 0.6) topic.missed += 1;
      byTopic.set(question.topic, topic);
    }
    const scorePercent = totalPoints > 0 ? Math.round((earned / totalPoints) * 100) : 0;
    const uniqueWeak = [...new Set(weakTopics)].filter((topic) => topic && topic !== "General");
    const studyPlan = pendingWritten
      ? [{ topic: "Sync your attempt", minutes: 1, action: "Reconnect to the internet so Blue Book can AI-grade your written answers and add this attempt to your history." }]
      : uniqueWeak.slice(0, 4).map((topic) => ({ topic, minutes: 15, action: `Review "${topic}" in your notes for 15 minutes, then redo the missed questions without notes.` }));
    if (studyPlan.length === 0) studyPlan.push({ topic: "Keep it fresh", minutes: 10, action: "Try another round in two days to check that it stuck." });
    return {
      quizId: id ?? quiz?.id ?? "",
      quizTitle: quiz?.title ?? "Practice quiz",
      scorePercent,
      earnedPoints: Math.round(earned * 10) / 10,
      totalPoints,
      correctCount,
      totalQuestions: countedQuestions,
      weakTopics: uniqueWeak,
      byTopic: [...byTopic.values()].map((topic) => ({ ...topic, percent: Math.round((topic.earned / Math.max(1, topic.total)) * 100) })),
      timeSpentSec: Math.max(0, Math.round(durationSec)),
      timedOut: wasTimedOut,
      levelUp: false,
      level: quiz?.level ?? 1,
      levelLabel: quiz?.levelLabel ?? "Easy",
      adaptiveMessage: "This attempt was completed offline. Your adaptive level updates after it syncs.",
      nextSteps: pendingWritten
        ? ["Reconnect and let this attempt sync so your written answers are AI-graded."]
        : uniqueWeak.length > 0
          ? uniqueWeak.map((topic) => `Review "${topic}" in your notes, then try a cram session on the linked deck.`)
          : ["Reconnect to sync this attempt, then try the quiz again in a few days."],
      studyPlan,
      studyPlanMinutes: studyPlan.reduce((sum, step) => sum + step.minutes, 0),
      generatedAt: new Date().toISOString(),
    };
  };

  const finishAttempt = async (timedOut: boolean) => {
    if (!id || finishingRef.current || !quiz) return;
    finishingRef.current = true;
    if (timedOut) {
      timedOutRef.current = true;
      timeoutEndRef.current = deadlineRef.current ?? Date.now();
    }
    setTimerRunning(false);
    setFinishOpen(false);
    setFinishError("");
    setNextError("");
    setPendingSyncReport(false);
    setPendingHadWritten(false);
    setPhase("submitting");
    const wasTimedOut = timedOutRef.current;
    const endTime = wasTimedOut && timeoutEndRef.current ? timeoutEndRef.current : Date.now();
    const durationSec = Math.max(0, Math.round((endTime - startedAtRef.current) / 1000));
    const payloadAnswers = Object.values(answers).map((entry) => ({
      questionId: entry.questionId,
      response: entry.response,
      ...(typeof entry.score === "number" ? { score: entry.score } : {}),
    }));
    const hasPendingWritten = Object.values(answers).some((entry) => !entry.feedback && typeof entry.response === "string" && entry.response.trim().length > 0);
    const useOfflineSubmit = fromPack || hasPendingWritten || (typeof navigator !== "undefined" && !navigator.onLine && Boolean(pack));
    const endpoint = useOfflineSubmit ? `/api/quizzes/${id}/offline-submit` : `/api/quizzes/${id}/finish`;
    try {
      const result = await api<FinishResponse & { queued?: boolean; offline?: boolean }>(endpoint, {
        method: "POST",
        body: { answers: payloadAnswers, durationSec, timedOut: wasTimedOut },
        queue: true,
        cache: false,
      });
      if (result?.queued) {
        const report = buildPendingReport(durationSec, wasTimedOut);
        setPendingSyncReport(true);
        setPendingHadWritten(hasPendingWritten);
        setReportData({ attemptId: "pending-sync", report, quiz, reviewQueue: [] });
        setPhase("report");
        toast(hasPendingWritten
          ? "Attempt saved on this device. Written answers will be AI-graded when you reconnect."
          : "Attempt saved on this device. It will sync when you reconnect.", "info");
        if (!settings.reduceMotion) window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      if (!result || !result.report) throw new Error("The attempt could not be saved. Check your connection and try again.");
      setReportData(result);
      setPhase("report");
      void refreshGamification();
      toast(result.gamification?.leveledUp ? "Attempt saved. You reached a new level!" : "Attempt saved. +25 XP for finishing.", "success");
      if (!settings.reduceMotion) window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      const message = errorMessage(err);
      finishingRef.current = false;
      if (message) setFinishError(message);
      setPhase("taking");
    }
  };
  finishRef.current = finishAttempt;

  // Countdown. Auto-finishes once when time runs out.
  useEffect(() => {
    if (phase !== "taking" || !timerRunning || deadlineRef.current === null) return;
    const tick = () => {
      if (deadlineRef.current === null) return;
      const remaining = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setTimeLeft(remaining);
      if (remaining <= 0) {
        timedOutRef.current = true;
        timeoutEndRef.current = deadlineRef.current ?? Date.now();
        setTimerRunning(false);
        deadlineRef.current = null;
        void finishRef.current?.(true);
      }
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [phase, timerRunning]);

  /* ---------------------------- Start attempt ------------------------ */
  const startAttempt = (withTimer: boolean) => {
    if (!quiz) return;
    const limit = withTimer && quiz.timeLimitSec ? quiz.timeLimitSec : null;
    closingReset();
    startedAtRef.current = Date.now();
    deadlineRef.current = limit ? Date.now() + limit * 1000 : null;
    timedOutRef.current = false;
    timeoutEndRef.current = null;
    setTimeLeft(limit);
    setTimerRunning(Boolean(limit));
    setPhase("taking");
    setIndex(0);
    if (!settings.reduceMotion) window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const closingReset = () => {
    finishingRef.current = false;
    setAnswers({});
    setDrafts({});
    setChecking(false);
    setCheckError("");
    setFinishError("");
    setFinishOpen(false);
    setLeaveOpen(false);
    setFinishError("");
    setReportData(null);
    setNextError("");
    setNextBusy(false);
  };

  const restart = () => {
    closingReset();
    setTimerRunning(false);
    deadlineRef.current = null;
    setTimeLeft(null);
    setIndex(0);
    setPhase("intro");
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  /* ------------------------- Answer submission ----------------------- */
  const current = total > 0 ? questions[Math.min(index, total - 1)] : null;
  const currentAnswer = current ? answers[current.id] : undefined;
  const currentFeedback = currentAnswer?.feedback;

  const setDraft = (questionId: string, value: string | number) => {
    setDrafts((prev) => ({ ...prev, [questionId]: value }));
    setCheckError("");
  };

  const localMultipleChoiceFeedback = (question: PublicQuestion, selected: number): AnswerFeedback | null => {
    const stored = pack?.questions.find((item) => item.id === question.id);
    if (!stored || stored.correctIndex === null || stored.correctIndex === undefined) return null;
    const correct = selected === stored.correctIndex;
    return {
      questionId: question.id,
      type: "multiple_choice",
      correct,
      score: correct ? 1 : 0,
      correctIndex: stored.correctIndex,
      correctAnswer: stored.answer,
      selectedIndex: selected,
      explanation: stored.explanation,
      optionRationales: stored.optionRationales,
      provider: "offline-pack",
      mock: false,
    };
  };

  const submitAnswer = async (question: PublicQuestion) => {
    if (!id || checking || answers[question.id]) return;
    setCheckError("");
    let response: string | number;
    if (question.type === "multiple_choice") {
      const selected = drafts[question.id];
      if (typeof selected !== "number") {
        setCheckError("Choose an option before checking your answer.");
        return;
      }
      response = selected;
    } else {
      const draft = drafts[question.id];
      const textValue = typeof draft === "string" ? draft.trim() : "";
      if (!textValue) {
        setCheckError("Write an answer before checking it. Even a few sentences is enough to get feedback.");
        return;
      }
      response = textValue;
    }

    // Offline pack mode: grade multiple choice locally and save written answers for AI grading at sync.
    if (fromPack) {
      if (question.type === "multiple_choice") {
        const feedback = localMultipleChoiceFeedback(question, Number(response));
        if (!feedback) {
          setCheckError("This answer key is missing from the saved offline pack. Save the quiz offline again while online.");
          return;
        }
        setAnswers((prev) => ({ ...prev, [question.id]: { questionId: question.id, response, score: feedback.score, feedback } }));
      } else {
        setAnswers((prev) => ({ ...prev, [question.id]: { questionId: question.id, response } }));
      }
      return;
    }

    setChecking(true);
    try {
      const feedback = await api<AnswerFeedback>(`/api/quizzes/${id}/answer`, {
        method: "POST",
        body: { questionId: question.id, response },
        queue: false,
      });
      if (!feedback || !feedback.questionId) throw new Error("That answer could not be checked. Check your connection and try again.");
      if (question.type !== "multiple_choice") {
        const hasScore = typeof feedback.score === "number" && Number.isFinite(feedback.score);
        const hasFeedbackText = typeof feedback.feedback === "string" && feedback.feedback.trim().length > 0;
        if (!hasScore || !hasFeedbackText) throw new Error("The AI grader did not return a score and feedback. Try again.");
      }
      setAnswers((prev) => ({
        ...prev,
        [question.id]: {
          questionId: question.id,
          response,
          score: typeof feedback.score === "number" ? feedback.score : 0,
          feedback,
        },
      }));
    } catch (err) {
      const offline = err instanceof ApiError && (err.status === 0 || !navigator.onLine);
      if (offline && pack) {
        // The network dropped mid-attempt: use the saved pack if we have it.
        if (question.type === "multiple_choice") {
          const feedback = localMultipleChoiceFeedback(question, Number(response));
          if (feedback) {
            setAnswers((prev) => ({ ...prev, [question.id]: { questionId: question.id, response, score: feedback.score, feedback } }));
            return;
          }
        } else {
          setAnswers((prev) => ({ ...prev, [question.id]: { questionId: question.id, response } }));
          return;
        }
      }
      const message = errorMessage(err);
      if (message) setCheckError(message);
    } finally {
      setChecking(false);
    }
  };

  const goTo = (next: number) => {
    if (next < 0 || next >= total) return;
    setIndex(next);
    setCheckError("");
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const goToNextUnanswered = () => {
    if (total === 0) return;
    for (let step = 1; step <= total; step += 1) {
      const candidate = (index + step) % total;
      if (!answers[questions[candidate].id]) {
        goTo(candidate);
        return;
      }
    }
    setFinishOpen(true);
  };

  /* ---------------------------- Next round --------------------------- */
  const startNextRound = async () => {
    if (!id || nextBusy) return;
    setNextError("");
    setNextBusy(true);
    try {
      const result = await api<NextRoundResponse>(`/api/quizzes/${id}/next-round`, { method: "POST", body: {}, queue: false });
      toast(`New round ready at ${result.quiz.levelLabel || result.quiz.difficulty} level.`, "success");
      navigate(`/quizzes/${result.quiz.id}`);
    } catch (err) {
      const message = errorMessage(err);
      if (message) {
        setNextError(message);
        toast(message, "danger");
      }
    } finally {
      setNextBusy(false);
    }
  };

  /* ----------------------------- Derived ----------------------------- */
  const answeredCount = questions.filter((question) => Boolean(answers[question.id])).length;
  const unansweredCount = total - answeredCount;
  const timerActive = phase === "taking" && timerRunning && timeLeft !== null;
  const lowTime = timerActive && timeLeft !== null && timeLeft <= 60;
  const canNextRound = quiz ? ["note", "deck", "lecture"].includes(quiz.source) : false;

  /* ----------------------------- Render ------------------------------ */

  if ((loading && !quiz) || (error && !quiz && !packLoaded)) {
    return (
      <div>
        <div className="skeleton h-5 w-24" />
        <div className="skeleton mt-4 h-12 w-2/3" />
        <LoadingState rows={3} label="Loading quiz" className="mt-5" />
      </div>
    );
  }

  if (!quiz) {
    return (
      <div>
        <Link to="/quizzes" className="link inline-flex items-center gap-1.5 text-sm"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All quizzes</Link>
        <ErrorState message={error || "This quiz could not be found."} onRetry={reload} className="mt-5" />
        <p className="mt-4 text-sm text-muted">You can also <Link to="/quizzes" className="link">generate a new quiz</Link> from your notes or a lecture. To practice offline, open a quiz while online and choose <strong className="font-semibold text-ink">Save offline</strong>.</p>
      </div>
    );
  }

  const saveOffline = async () => {
    if (!id || savingOffline) return;
    setSavingOffline(true);
    try {
      const saved = await saveQuizPack(id);
      setPack(saved);
      const mcCount = saved.questions.filter((question) => question.type === "multiple_choice").length;
      toast(`“${saved.quiz.title}” saved on this device. ${mcCount} multiple-choice question${mcCount === 1 ? "" : "s"} work without a network; written answers sync for AI grading.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setSavingOffline(false);
    }
  };

  if (total === 0 || !current) {
    return (
      <div>
        <Link to="/quizzes" className="link inline-flex items-center gap-1.5 text-sm"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All quizzes</Link>
        <EmptyState
          className="mt-5"
          icon={<ListChecks className="h-6 w-6" />}
          title="This quiz has no questions"
          description="The question set could not be loaded. Generate a fresh quiz from your notes, a lecture, or a pasted paragraph."
          action={<Link to="/quizzes?new=1" className="btn-primary"><Sparkles className="h-4 w-4" aria-hidden="true" /> Generate a new quiz</Link>}
        />
      </div>
    );
  }

  const typeCounts = {
    multiple_choice: questions.filter((question) => question.type === "multiple_choice").length,
    short_answer: questions.filter((question) => question.type === "short_answer").length,
    essay: questions.filter((question) => question.type === "essay").length,
  };
  const bestAttempt = attempts.reduce((max, attempt) => Math.max(max, Number(attempt.report?.scorePercent ?? 0)), 0);

  /* ============================== INTRO ============================== */
  if (phase === "intro") {
    return (
      <div className="animate-fade-up">
        <Link to="/quizzes" className="link mb-4 inline-flex items-center gap-1.5 text-sm"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All quizzes</Link>

        <div className="grid gap-5 xl:grid-cols-12">
          <section className="card-ink p-6 sm:p-8 xl:col-span-8" aria-labelledby="quiz-title">
            <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border-[26px] border-primary/70" aria-hidden="true" />
            <div className="relative z-10 flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-[#ffe45c] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#12151f]">{quiz.levelLabel} · Level {quiz.level}</span>
              <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white/80">{questions.length} question{questions.length === 1 ? "" : "s"}</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white/80"><Clock className="h-3 w-3" aria-hidden="true" /> {quiz.timeLimitSec ? `Timer option: ${formatLimit(quiz.timeLimitSec)}` : "Untimed"}</span>
            </div>
            <h1 id="quiz-title" className="relative z-10 mt-4 max-w-2xl font-display text-[2.7rem] leading-[0.98] tracking-[-0.01em] sm:text-6xl">{quiz.title}</h1>
            <p className="relative z-10 mt-4 max-w-xl text-sm leading-relaxed text-white/70">
              You’ll answer one question at a time. After each answer, you’ll see why the correct choice is right and what went wrong with the others. Missed topics go to your review queue at the end.
            </p>
            <div className="relative z-10 mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/10 pt-4 text-xs font-medium text-white/65">
              {typeCounts.multiple_choice > 0 && <span className="inline-flex items-center gap-1.5"><ListChecks className="h-3.5 w-3.5 text-[#ffe45c]" aria-hidden="true" /> {typeCounts.multiple_choice} multiple choice</span>}
              {typeCounts.short_answer > 0 && <span className="inline-flex items-center gap-1.5"><FileText className="h-3.5 w-3.5 text-[#ffe45c]" aria-hidden="true" /> {typeCounts.short_answer} short answer</span>}
              {typeCounts.essay > 0 && <span className="inline-flex items-center gap-1.5"><NotebookPen className="h-3.5 w-3.5 text-[#ffe45c]" aria-hidden="true" /> {typeCounts.essay} essay with rubric</span>}
              <span className="inline-flex items-center gap-1.5"><Target className="h-3.5 w-3.5 text-[#ffe45c]" aria-hidden="true" /> {questions.reduce((sum, question) => sum + question.points, 0)} total points</span>
            </div>
          </section>

          <div className="space-y-4 xl:col-span-4">
            <Card className="p-5 sm:p-6">
              <p className="section-label">Before you start</p>
              <h2 className="mt-1.5 font-display text-3xl leading-none text-ink">
                {attempts.length > 0 ? "Ready for another round?" : "Ready when you are."}
              </h2>
              {attempts.length > 0 && (
                <p className="mt-2 text-sm text-muted">
                  {attempts.length} previous attempt{attempts.length === 1 ? "" : "s"} · best score <strong className="font-bold text-ink">{Math.round(bestAttempt)}%</strong>
                </p>
              )}

              {quiz.timeLimitSec ? (
                <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-3.5">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input type="checkbox" checked={useTimer} onChange={(event) => setUseTimer(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
                    <span>
                      <span className="block text-sm font-semibold text-ink">Use the timer ({formatLimit(quiz.timeLimitSec)})</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted">This quiz was saved with a time limit. Keep it checked for exam-like practice, or uncheck for a relaxed, untimed attempt.</span>
                    </span>
                  </label>
                  {useTimer && (
                    <p className="mt-2.5 flex items-start gap-1.5 rounded-lg bg-warning/15 px-2.5 py-2 text-[11px] font-medium leading-relaxed text-ink">
                      <Timer className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                      The countdown starts as soon as you press Start. When it reaches zero, your attempt finishes automatically and unanswered questions count as 0.
                    </p>
                  )}
                </div>
              ) : (
                <p className="mt-3 flex items-start gap-2 rounded-xl bg-primary/[0.06] px-3.5 py-3 text-xs leading-relaxed text-ink">
                  <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  This quiz is untimed. Take the time you need; your time is still recorded in the report.
                </p>
              )}

              <div className="mt-4 flex flex-col gap-2">
                <Button size="lg" onClick={() => startAttempt(Boolean(quiz.timeLimitSec) && useTimer)} icon={<Play className="h-4 w-4" aria-hidden="true" />}>
                  {attempts.length > 0 ? "Start a new attempt" : "Start quiz"}
                </Button>
                <p className="text-center text-[11px] leading-relaxed text-muted">
                  {quiz.timeLimitSec && useTimer ? `Timed · ${formatLimit(quiz.timeLimitSec)}` : "Untimed practice"} · {questions.length} question{questions.length === 1 ? "" : "s"} · explanations after every answer
                </p>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                {!fromPack && id && (
                  <Button variant="secondary" size="sm" onClick={() => void saveOffline()} loading={savingOffline} disabled={savingOffline} icon={!savingOffline ? <Download className="h-3.5 w-3.5" aria-hidden="true" /> : undefined}>
                    {savingOffline ? "Saving…" : "Save offline"}
                  </Button>
                )}
                {fromPack && <Pill tone="lemon" icon={<WifiOff className="h-3 w-3" />}>Offline pack</Pill>}
                <span className="text-[11px] leading-relaxed text-muted">
                  {fromPack
                    ? "Multiple-choice questions are graded on this device. Written answers are saved and graded when you reconnect."
                    : "Save this quiz to study without a network. Multiple-choice questions grade on this device; written answers sync for AI grading later."}
                </span>
              </div>
            </Card>

            {attempts.length > 0 && (
              <Card className="p-5">
                <p className="section-label">Recent attempts</p>
                <ul className="mt-2.5 divide-y divide-line/70">
                  {attempts.slice(0, 4).map((attempt) => (
                    <li key={attempt.id} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                      <span className="text-xs text-muted">{formatDateLong(attempt.completedAt)}</span>
                      <span className="text-right">
                        <span className="block text-sm font-bold text-ink">{Math.round(Number(attempt.report?.scorePercent ?? 0))}%</span>
                        {attempt.report?.timedOut && <span className="text-[10px] font-semibold text-coral">Timed out</span>}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-[11px] leading-relaxed text-faint">Your best score and adaptive level update after each completed attempt.</p>
              </Card>
            )}

            <Card className="p-5">
              <p className="section-label">How grading works</p>
              <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
                <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Multiple choice is scored right or wrong, with a reason for every option.</li>
                <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Short answers are compared with the key ideas from your source.</li>
                <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Essays are checked against the rubric shown with the question.</li>
                <li className="flex gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" /> AI grading is an estimate. Your instructor may grade differently, so use the feedback to improve, not as a final grade.</li>
              </ul>
            </Card>
          </div>
        </div>
      </div>
    );
  }

  /* ============================== TAKING ============================= */
  if (phase === "taking" || phase === "submitting") {
    const totalPoints = questions.reduce((sum, question) => sum + question.points, 0);
    const submitting = phase === "submitting";
    const navigator = (
      <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8 xl:grid-cols-5">
        {questions.map((question, questionIndex) => {
          const answered = answers[question.id];
          const isCurrent = questionIndex === index;
          const isCorrect = answered?.feedback?.correct;
          const isPending = Boolean(answered && !answered.feedback);
          return (
            <button
              key={question.id}
              type="button"
              onClick={() => goTo(questionIndex)}
              disabled={submitting}
              aria-label={`Question ${questionIndex + 1}: ${answered ? (isPending ? "answered, waiting to sync" : isCorrect ? "answered correctly" : "answered, needs review") : "not answered"}${isCurrent ? ", current" : ""}`}
              aria-current={isCurrent ? "step" : undefined}
              className={cn(
                "flex h-9 items-center justify-center rounded-lg border text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-60",
                isCurrent && "ring-2 ring-primary ring-offset-2 ring-offset-surface",
                answered
                  ? isPending
                    ? "border-primary/35 bg-primary/10 text-primary"
                    : isCorrect
                      ? "border-success/30 bg-success/15 text-success"
                      : "border-coral/40 bg-coral/15 text-ink"
                  : "border-line bg-surface text-muted hover:border-primary/40 hover:text-ink",
              )}
            >
              {questionIndex + 1}
            </button>
          );
        })}
      </div>
    );

    return (
      <div className="animate-fade-up">
        {/* Top bar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => setLeaveOpen(true)} disabled={submitting} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted transition hover:text-ink disabled:opacity-50">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Leave quiz
          </button>
          <div className="flex flex-wrap items-center gap-2">
            {timerActive && timeLeft !== null ? (
              <span role="timer" aria-label={`Time remaining: ${formatClock(timeLeft)}`} className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-bold tabular-nums", lowTime ? "border-danger/40 bg-danger/10 text-danger" : "border-line bg-surface text-ink")}>
                <Timer className="h-4 w-4" aria-hidden="true" /> {formatClock(timeLeft)}
                {lowTime && <span className="text-[10px] font-bold uppercase tracking-wider">less than a minute</span>}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {timeLeft === 0 && quiz.timeLimitSec ? "Time is up" : "Untimed"}
              </span>
            )}
            <Button variant="secondary" size="sm" onClick={() => setFinishOpen(true)} disabled={submitting}>Finish attempt</Button>
          </div>
        </div>

        <div className="mb-5">
          <div className="mb-1.5 flex items-center justify-between gap-3 text-xs font-semibold text-muted">
            <span className="truncate font-display text-lg leading-none text-ink">{quiz.title}</span>
            <span className="shrink-0">{answeredCount} of {total} answered</span>
          </div>
          <ProgressBar value={(answeredCount / Math.max(1, total)) * 100} label={`${answeredCount} of ${total} questions answered`} />
        </div>

        {finishError && (
          <InlineNotice tone="danger" className="mb-4" action={<Button variant="secondary" size="sm" onClick={() => void finishAttempt(false)}>Try finishing again</Button>}>
            <strong className="font-semibold">Your attempt is still here, but it could not be saved.</strong> {finishError}
          </InlineNotice>
        )}

        <div className="grid gap-5 xl:grid-cols-12">
          {/* Question card */}
          <section className="min-w-0 xl:col-span-8" aria-labelledby="question-heading">
            <div className="mb-3 xl:hidden">{navigator}</div>
            <Card className="p-5 sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="section-label">Question {index + 1} of {total}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Pill tone="primary">{TYPE_LABEL[current.type]}</Pill>
                    <Pill tone="muted">{current.points} pt{current.points === 1 ? "" : "s"}</Pill>
                    {current.topic && current.topic !== "General" && <Pill tone="lemon" icon={<Target className="h-3 w-3" aria-hidden="true" />}>{current.topic}</Pill>}
                  </div>
                </div>
                <span className={cn("flex h-9 min-w-9 items-center justify-center rounded-xl px-2.5 text-sm font-bold", currentAnswer ? (currentFeedback?.correct ? "bg-success/15 text-success" : "bg-coral/15 text-coral") : "bg-paper text-muted")}>
                  {currentAnswer ? (currentFeedback?.correct ? <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> : <XCircle className="h-5 w-5" aria-hidden="true" />) : `${index + 1}/${total}`}
                </span>
              </div>

              <h2 id="question-heading" className="mt-4 whitespace-pre-wrap text-[1.2rem] font-bold leading-relaxed tracking-[-0.01em] text-ink sm:text-[1.3rem]">
                {current.prompt}
              </h2>

              {/* Essay rubric shown before answering */}
              {current.type === "essay" && !currentAnswer && current.rubric.length > 0 && (
                <div className="mt-4 rounded-2xl border border-line bg-paper/60 p-4">
                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Grading rubric</p>
                  <ul className="mt-2.5 space-y-2.5">
                    {current.rubric.map((criterion) => (
                      <li key={criterion.criterion} className="flex gap-2.5">
                        <span className="mt-0.5 shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">{criterion.weight}%</span>
                        <span>
                          <span className="block text-sm font-bold text-ink">{criterion.criterion}</span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted">{criterion.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* ------------------ Answer area ------------------ */}
              {!currentAnswer && current.type === "multiple_choice" && (
                <div className="mt-5 space-y-2.5" role="radiogroup" aria-labelledby="question-heading">
                  {current.options.map((option, optionIndex) => {
                    const selected = drafts[current.id] === optionIndex;
                    const letter = OPTION_LETTERS[optionIndex] ?? String(optionIndex + 1);
                    return (
                      <button
                        key={optionIndex}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setDraft(current.id, optionIndex)}
                        disabled={checking || submitting}
                        className={cn(
                          "flex w-full items-start gap-3 rounded-2xl border-2 px-4 py-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-60",
                          selected ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/30 hover:border-primary/40 hover:bg-paper/60",
                        )}
                      >
                        <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold transition", selected ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-muted")}>
                          {letter}
                        </span>
                        <span className="flex-1 text-[15px] leading-relaxed text-ink">{option}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {!currentAnswer && current.type === "short_answer" && (
                <div className="mt-5">
                  <label htmlFor="short-answer" className="label">Your answer</label>
                  <textarea
                    id="short-answer"
                    value={typeof drafts[current.id] === "string" ? (drafts[current.id] as string) : ""}
                    onChange={(event) => setDraft(current.id, event.target.value)}
                    placeholder="Explain it in your own words. One or two clear sentences is fine."
                    className="input min-h-[130px] leading-relaxed"
                    maxLength={4000}
                    disabled={checking || submitting}
                    aria-describedby="short-answer-hint"
                  />
                  <p id="short-answer-hint" className="hint">Include the key idea and one detail from your notes. After you check it, you’ll see which ideas you hit.</p>
                </div>
              )}

              {!currentAnswer && current.type === "essay" && (
                <div className="mt-5">
                  <label htmlFor="essay-answer" className="label">Your essay answer</label>
                  <textarea
                    id="essay-answer"
                    value={typeof drafts[current.id] === "string" ? (drafts[current.id] as string) : ""}
                    onChange={(event) => setDraft(current.id, event.target.value)}
                    placeholder="Write your answer with an introduction, clear paragraphs, and specific evidence from your notes…"
                    className="input min-h-[240px] leading-relaxed"
                    maxLength={12000}
                    disabled={checking || submitting}
                    aria-describedby="essay-answer-hint"
                  />
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <p id="essay-answer-hint" className="hint !mt-0">Graded against the rubric above. Specific evidence and clear paragraphs score higher.</p>
                    <span className="shrink-0 text-[11px] font-semibold text-muted">{wordCount(typeof drafts[current.id] === "string" ? (drafts[current.id] as string) : "")} words</span>
                  </div>
                </div>
              )}

              {checkError && (
                <p className="mt-3 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/[0.05] px-3.5 py-2.5 text-sm font-medium text-danger" role="alert">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {checkError}
                </p>
              )}

              {!currentAnswer && (
                <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                  {unansweredCount > 1 ? (
                    <button type="button" onClick={goToNextUnanswered} disabled={checking || submitting} className="btn-ghost justify-center disabled:opacity-50">
                      Skip for now <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : (
                    <span />
                  )}
                  <Button size="lg" loading={checking} disabled={submitting} onClick={() => void submitAnswer(current)} icon={!checking ? <Check className="h-4 w-4" aria-hidden="true" /> : undefined}>
                    {checking ? (current.type === "multiple_choice" ? "Checking…" : "Grading your answer…") : "Check answer"}
                  </Button>
                </div>
              )}

              {/* ------------------ Feedback after answering ------------------ */}
              {currentAnswer && currentFeedback && (
                <div className="mt-6" aria-live="polite">
                  {/* Verdict banner */}
                  <div className={cn("flex items-start gap-3 rounded-2xl border-2 p-4", currentFeedback.correct ? "border-success/35 bg-success/[0.07]" : "border-coral/40 bg-coral/[0.07]")}>
                    <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full", currentFeedback.correct ? "bg-success/15 text-success" : "bg-coral/20 text-coral")}>
                      {currentFeedback.correct ? <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> : <XCircle className="h-5 w-5" aria-hidden="true" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-base font-bold", currentFeedback.correct ? "text-ink" : "text-ink")}>
                        {current.type === "multiple_choice"
                          ? currentFeedback.correct ? "Correct." : "Not quite."
                          : currentFeedback.correct ? `Good answer — ${openScore(currentFeedback)}.` : `Not there yet — ${openScore(currentFeedback)}.`}
                      </p>
                      <p className="mt-0.5 text-sm leading-relaxed text-muted">
                        {current.type === "multiple_choice"
                          ? currentFeedback.correct
                            ? "You picked the best-supported option. Read why the others are wrong below so you can spot them next time."
                            : "Compare your choice with the correct one below and read the reason for each option."
                          : currentFeedback.correct
                            ? "Your answer covers enough of the key ideas. Compare it with the model answer to tighten the wording."
                            : "This is feedback, not a final grade. Use the model answer and the ideas to include below, then try the next round."}
                      </p>
                    </div>
                  </div>

                  {/* Multiple choice: option-by-option rationales */}
                  {current.type === "multiple_choice" && (
                    <div className="mt-4">
                      <h3 className="text-[13px] font-bold uppercase tracking-[0.1em] text-muted">Why each option is right or wrong</h3>
                      <ul className="mt-2.5 space-y-2.5">
                        {current.options.map((option, optionIndex) => {
                          const correctIndex = currentFeedback.correctIndex ?? -1;
                          const selectedIndex = currentFeedback.selectedIndex ?? Number(currentAnswer.response);
                          const isCorrectOption = optionIndex === correctIndex;
                          const isSelected = optionIndex === selectedIndex;
                          const letter = OPTION_LETTERS[optionIndex] ?? String(optionIndex + 1);
                          const rationale =
                            currentFeedback.optionRationales?.[optionIndex] ||
                            (isCorrectOption
                              ? "This is the correct answer. It matches the key idea in your source."
                              : isSelected
                                ? "This was your choice. It does not match the key idea explained above."
                                : "This option does not fit the key idea explained above.");
                          return (
                            <li
                              key={optionIndex}
                              className={cn(
                                "rounded-2xl border-2 px-4 py-3.5",
                                isCorrectOption ? "border-success/40 bg-success/[0.06]" : isSelected ? "border-coral/45 bg-coral/[0.06]" : "border-line bg-paper/30",
                              )}
                            >
                              <div className="flex items-start gap-3">
                                <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold", isCorrectOption ? "border-success bg-success text-white" : isSelected ? "border-coral bg-coral text-[#12151f]" : "border-line bg-surface text-muted")}>
                                  {isCorrectOption ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : letter}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="text-[15px] font-semibold leading-snug text-ink">{option}</p>
                                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                                    {isCorrectOption && <Pill tone="success">Correct answer</Pill>}
                                    {isSelected && !isCorrectOption && <Pill tone="danger">Your choice</Pill>}
                                    {isSelected && isCorrectOption && <Pill tone="success">You chose this</Pill>}
                                  </div>
                                  <p className="mt-2 text-sm leading-relaxed text-ink/80">{rationale}</p>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  {/* Short answer feedback */}
                  {current.type === "short_answer" && (
                    <div className="mt-4 space-y-4">
                      {currentFeedback.feedback && (
                        <div>
                          <h3 className="text-[13px] font-bold uppercase tracking-[0.1em] text-muted">Feedback</h3>
                          <div className="mt-2 rounded-2xl border border-line bg-paper/40 px-4 py-3.5">
                            <Markdown className="text-sm">{currentFeedback.feedback}</Markdown>
                          </div>
                        </div>
                      )}
                      {currentFeedback.missing && currentFeedback.missing.length > 0 && (
                        <div>
                          <h3 className="text-[13px] font-bold uppercase tracking-[0.1em] text-muted">Ideas to include next time</h3>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {currentFeedback.missing.map((item) => <Pill key={item} tone="lemon">{item}</Pill>)}
                          </div>
                        </div>
                      )}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="rounded-2xl border border-line bg-surface px-4 py-3.5">
                          <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Your answer</h3>
                          <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink">{String(currentAnswer.response)}</p>
                        </div>
                        <div className="rounded-2xl border border-success/30 bg-success/[0.05] px-4 py-3.5">
                          <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-success">Model answer</h3>
                          <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink">{currentFeedback.correctAnswer || "Compare with the key ideas above."}</p>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Essay feedback */}
                  {current.type === "essay" && (
                    <div className="mt-4 space-y-4">
                      {currentFeedback.feedback && (
                        <div>
                          <h3 className="text-[13px] font-bold uppercase tracking-[0.1em] text-muted">Grader feedback</h3>
                          <div className="mt-2 rounded-2xl border border-line bg-paper/40 px-4 py-3.5">
                            <Markdown className="text-sm">{currentFeedback.feedback}</Markdown>
                          </div>
                        </div>
                      )}
                      {currentFeedback.rubric && currentFeedback.rubric.length > 0 && (
                        <div>
                          <h3 className="text-[13px] font-bold uppercase tracking-[0.1em] text-muted">Rubric breakdown</h3>
                          <ul className="mt-2.5 space-y-3">
                            {currentFeedback.rubric.map((item) => (
                              <li key={item.criterion} className="rounded-2xl border border-line bg-paper/40 px-4 py-3">
                                <div className="flex items-center justify-between gap-3">
                                  <p className="text-sm font-bold text-ink">{item.criterion}</p>
                                  <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold", item.score >= 75 ? "bg-success/15 text-success" : item.score >= 50 ? "bg-lemon text-[#12151f]" : "bg-coral/15 text-coral")}>{Math.round(item.score)}/100</span>
                                </div>
                                <div className="mt-2"><ProgressBar value={item.score} tone={item.score >= 75 ? "success" : item.score >= 50 ? "lemon" : "coral"} label={`${item.criterion}: ${Math.round(item.score)} out of 100`} /></div>
                                <p className="mt-2 text-xs leading-relaxed text-muted">{item.feedback}</p>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <div className="grid gap-3 sm:grid-cols-2">
                        {currentFeedback.strengths && currentFeedback.strengths.length > 0 && (
                          <div className="rounded-2xl border border-success/30 bg-success/[0.05] px-4 py-3.5">
                            <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-success">What worked</h3>
                            <ul className="mt-1.5 space-y-1.5">
                              {currentFeedback.strengths.map((item, itemIndex) => (
                                <li key={itemIndex} className="flex items-start gap-2 text-sm leading-relaxed text-ink"><Check className="mt-1 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> {item}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {currentFeedback.improvements && currentFeedback.improvements.length > 0 && (
                          <div className="rounded-2xl border border-line bg-paper/40 px-4 py-3.5">
                            <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Next time, try this</h3>
                            <ul className="mt-1.5 space-y-1.5">
                              {currentFeedback.improvements.map((item, itemIndex) => (
                                <li key={itemIndex} className="flex items-start gap-2 text-sm leading-relaxed text-ink"><ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" /> {item}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                      <details className="rounded-2xl border border-line bg-surface px-4 py-3">
                        <summary className="cursor-pointer text-sm font-semibold text-ink">Show your submitted essay</summary>
                        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink/85">{String(currentAnswer.response)}</p>
                      </details>
                    </div>
                  )}

                  {/* Explanation */}
                  {currentFeedback.explanation && (
                    <div className="mt-4">
                      <h3 className="text-[13px] font-bold uppercase tracking-[0.1em] text-muted">The idea behind it</h3>
                      <div className="mt-2 rounded-2xl border border-line bg-paper/40 px-4 py-3.5">
                        <Markdown className="text-sm">{currentFeedback.explanation}</Markdown>
                      </div>
                    </div>
                  )}

                  {currentFeedback.mock && (
                    <p className="mt-3 text-[11px] leading-relaxed text-faint">Checked by the mock grader. Add a real AI key on the server for more specific feedback on written answers.</p>
                  )}

                  {/* Next / finish */}
                  <div className="mt-5 flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
                    {index < total - 1 ? (
                      <Button variant="ghost" onClick={() => setFinishOpen(true)} disabled={submitting}>Finish early</Button>
                    ) : (
                      <span />
                    )}
                    {index < total - 1 ? (
                      unansweredCount > 0 ? (
                        <Button size="lg" onClick={goToNextUnanswered} icon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}>
                          {nextUnansweredLabel(index, questions, answers)}
                        </Button>
                      ) : (
                        <Button size="lg" onClick={() => setFinishOpen(true)} icon={<Flag className="h-4 w-4" aria-hidden="true" />}>Finish & see report</Button>
                      )
                    ) : (
                      <Button size="lg" onClick={() => setFinishOpen(true)} icon={<Flag className="h-4 w-4" aria-hidden="true" />}>
                        {unansweredCount > 0 ? `Finish with ${unansweredCount} unanswered` : "Finish & see report"}
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* Written answer saved offline, waiting for AI grading at sync */}
              {currentAnswer && !currentFeedback && (
                <div className="mt-6" aria-live="polite">
                  <div className="flex items-start gap-3 rounded-2xl border-2 border-primary/30 bg-primary/[0.05] p-4">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-bold text-ink">Answer saved on this device.</p>
                      <p className="mt-0.5 text-sm leading-relaxed text-muted">
                        Written answers need AI grading. Finish the attempt and your answer will be AI-graded when you reconnect.
                      </p>
                    </div>
                  </div>
                  <div className="mt-5 flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
                    {index < total - 1 ? (
                      <Button variant="ghost" onClick={() => setFinishOpen(true)} disabled={submitting}>Finish early</Button>
                    ) : (
                      <span />
                    )}
                    {index < total - 1 ? (
                      unansweredCount > 0 ? (
                        <Button size="lg" onClick={goToNextUnanswered} icon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}>
                          {nextUnansweredLabel(index, questions, answers)}
                        </Button>
                      ) : (
                        <Button size="lg" onClick={() => setFinishOpen(true)} icon={<Flag className="h-4 w-4" aria-hidden="true" />}>Finish & see report</Button>
                      )
                    ) : (
                      <Button size="lg" onClick={() => setFinishOpen(true)} icon={<Flag className="h-4 w-4" aria-hidden="true" />}>
                        {unansweredCount > 0 ? `Finish with ${unansweredCount} unanswered` : "Finish & see report"}
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </Card>

            <p className="mt-3 text-center text-[11px] leading-relaxed text-faint xl:hidden">
              Tap a number above to jump between questions. Answered green = correct, coral = needs another look.
            </p>
          </section>

          {/* Side rail */}
          <aside className="hidden space-y-4 xl:col-span-4 xl:block">
            <Card className="p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-bold text-ink">Question navigator</h2>
                <span className="text-xs font-semibold text-muted">{answeredCount}/{total}</span>
              </div>
              <div className="mt-3">{navigator}</div>
              <div className="mt-4 flex flex-wrap gap-x-3 gap-y-1.5 border-t border-line pt-3 text-[11px] text-muted">
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-success/40 bg-success/20" aria-hidden="true" /> Correct</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-coral/50 bg-coral/20" aria-hidden="true" /> Needs review</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-line bg-surface" aria-hidden="true" /> Not answered</span>
              </div>
              <p className="mt-2.5 text-[11px] leading-relaxed text-muted">Jump back to any question to reread its explanation. Answered questions are locked for this attempt.</p>
            </Card>

            <Card className="p-5">
              <p className="section-label">This attempt</p>
              <dl className="mt-2.5 space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2"><dt className="text-muted">Answered</dt><dd className="font-bold text-ink">{answeredCount} of {total}</dd></div>
                <div className="flex items-center justify-between gap-2"><dt className="text-muted">Points possible</dt><dd className="font-bold text-ink">{totalPoints}</dd></div>
                <div className="flex items-center justify-between gap-2"><dt className="text-muted">Mode</dt><dd className="font-bold text-ink">{timerActive ? `Timed · ${formatLimit(quiz.timeLimitSec)}` : "Untimed"}</dd></div>
              </dl>
              <div className="mt-3.5">
                <ProgressBar value={(answeredCount / Math.max(1, total)) * 100} tone={answeredCount === total ? "success" : "primary"} label="Answered progress" />
              </div>
              <Button variant="secondary" className="mt-4 w-full" onClick={() => setFinishOpen(true)} disabled={submitting} icon={<Flag className="h-4 w-4" aria-hidden="true" />}>
                Finish attempt
              </Button>
              {unansweredCount > 0 && (
                <p className="mt-2 text-[11px] leading-relaxed text-muted">{unansweredCount} unanswered question{unansweredCount === 1 ? "" : "s"} will count as 0 if you finish now.</p>
              )}
            </Card>

            <p className="px-1 text-[11px] leading-relaxed text-faint">
              The timer, if on, keeps running until you finish. If time runs out, your attempt is submitted automatically with everything you have answered so far.
            </p>
          </aside>
        </div>

        {/* Finish confirm */}
        <ConfirmDialog
          open={finishOpen}
          onClose={() => { if (!submitting) setFinishOpen(false); }}
          onConfirm={() => void finishAttempt(false)}
          title="Finish this attempt?"
          confirmLabel={unansweredCount > 0 ? "Finish anyway" : "Finish & see report"}
          tone="primary"
          busy={submitting}
        >
          {unansweredCount > 0 ? (
            <p>
              You have answered <strong className="font-semibold text-ink">{answeredCount} of {total}</strong> questions.{" "}
              <strong className="font-semibold text-ink">{unansweredCount} unanswered question{unansweredCount === 1 ? "" : "s"}</strong> will count as 0. You can still go back and answer {unansweredCount === 1 ? "it" : "them"} before finishing.
            </p>
          ) : (
            <p>All {total} questions are answered. Finishing saves your attempt, shows the full report, and updates your adaptive level and review queue.</p>
          )}
        </ConfirmDialog>

        {/* Leave confirm */}
        <ConfirmDialog
          open={leaveOpen}
          onClose={() => setLeaveOpen(false)}
          onConfirm={() => { setLeaveOpen(false); setTimerRunning(false); deadlineRef.current = null; navigate("/quizzes"); }}
          title="Leave without finishing?"
          confirmLabel="Leave quiz"
        >
          <p>Your answers from this attempt are not saved until you finish it. Leaving now discards them. Your quiz and previous attempts are safe.</p>
        </ConfirmDialog>

        {/* Submitting overlay */}
        {submitting && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#080b14]/45 px-4 backdrop-blur-[2px]" role="status" aria-live="polite">
            <div className="card flex max-w-sm items-center gap-3 px-5 py-4">
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden="true" />
              <div>
                <p className="text-sm font-bold text-ink">Saving your attempt and writing the report…</p>
                <p className="mt-0.5 text-xs text-muted">This takes a few seconds. Keep this tab open.</p>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ============================== REPORT ============================= */
  const report = reportData?.report;
  if (!report) {
    // Extremely unlikely: report phase without data. Offer a safe way back.
    return (
      <div>
        <ErrorState message="The report could not be loaded." onRetry={restart} />
      </div>
    );
  }

  const score = Math.round(report.scorePercent);
  const tone = score >= 80 ? "success" : score >= 60 ? "lemon" : "coral";
  const ringColor = score >= 80 ? "#1f8a68" : score >= 60 ? "#b58a00" : "#e0613d";
  const headline = score >= 80 ? "Strong round." : score >= 60 ? "Solid base. A few topics need another look." : "That one was rough. Now you know where to start.";
  const nextQuiz = reportData?.quiz ?? quiz;

  return (
    <div className="animate-fade-up">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Link to="/quizzes" className="link inline-flex items-center gap-1.5 text-sm"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All quizzes</Link>
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Attempt report · {formatDateLong(report.generatedAt)}</span>
      </div>

      {pendingSyncReport && (
        <InlineNotice tone="warning" className="mb-5">
          <strong className="font-semibold">Saved on this device.</strong>{" "}
          {pendingHadWritten
            ? "This attempt is waiting to sync. The score shown is for multiple-choice questions only; your written answers will be AI-graded and added after you reconnect."
            : "This attempt is waiting to sync. It will be graded, added to your history, and count toward your XP when you reconnect."}
        </InlineNotice>
      )}

      {/* Score hero */}
      <section className={cn("mb-5 overflow-hidden rounded-[1.75rem] border p-5 sm:p-7", tone === "success" ? "border-success/30 bg-success/[0.06]" : tone === "lemon" ? "border-[#12151f]/10 bg-lemon/70" : "border-coral/35 bg-coral/[0.07]")} aria-labelledby="report-title">
        <div className="flex flex-col gap-5 md:flex-row md:items-center">
          <div className="flex shrink-0 items-center gap-4">
            <ScoreRing percent={score} color={ringColor} />
            <div className="md:hidden">
              <p className="section-label">Your score</p>
              <p className="font-display text-2xl leading-tight text-ink">{headline}</p>
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <p className="section-label">Your score</p>
            <h1 id="report-title" className="mt-1 hidden font-display text-[2.3rem] leading-[1.02] text-ink md:block sm:text-[2.8rem]">{headline}</h1>
            <p className="mt-1.5 text-sm font-semibold text-ink md:mt-2">{report.quizTitle}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              You earned <strong className="font-bold text-ink">{report.earnedPoints} of {report.totalPoints} points</strong> and got {report.correctCount} of {report.totalQuestions} questions right{report.timedOut ? ", and the timer ran out before you finished." : `. You spent ${formatDuration(report.timeSpentSec)} on it.`}
            </p>
            {report.timedOut && <p className="mt-1 text-xs font-semibold text-coral">Time ran out, so the attempt was submitted automatically. Unanswered questions counted as 0.</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#12151f]/10 bg-surface/80 px-3 py-1.5 text-xs font-bold text-ink"><Target className="h-3.5 w-3.5" aria-hidden="true" /> {report.correctCount}/{report.totalQuestions} correct</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#12151f]/10 bg-surface/80 px-3 py-1.5 text-xs font-bold text-ink"><Clock className="h-3.5 w-3.5" aria-hidden="true" /> {formatDuration(report.timeSpentSec)}</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#12151f]/10 bg-surface/80 px-3 py-1.5 text-xs font-bold text-ink"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> {report.levelUp ? `Level up · ${report.levelLabel} (Level ${report.level})` : `${report.levelLabel} · Level ${report.level}`}</span>
            </div>
          </div>
        </div>

        {/* Adaptive message */}
        <div className={cn("mt-5 rounded-2xl border px-4 py-3.5", report.levelUp ? "border-primary/30 bg-primary/[0.08]" : "border-[#12151f]/10 bg-surface/75")}>
          <div className="flex items-start gap-2.5">
            <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", report.levelUp ? "bg-primary text-primary-ink" : "bg-ink/[0.07] text-ink")}>
              {report.levelUp ? <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> : <Target className="h-3.5 w-3.5" aria-hidden="true" />}
            </span>
            <div>
              <p className="text-sm font-bold text-ink">{report.levelUp ? "You unlocked the next difficulty level." : "Adaptive difficulty"}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{report.adaptiveMessage}</p>
            </div>
          </div>
        </div>
      </section>

      {nextError && <InlineNotice tone="danger" className="mb-5">{nextError}</InlineNotice>}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="min-w-0 space-y-5 xl:col-span-8">
          {/* Weak topics */}
          <Card className="p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", report.weakTopics.length > 0 ? "bg-coral/15 text-coral" : "bg-success/15 text-success")}>
                {report.weakTopics.length > 0 ? <AlertTriangle className="h-5 w-5" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-[15px] font-bold text-ink">{report.weakTopics.length > 0 ? "Topics added to your review queue" : "No weak topics this round"}</h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  {report.weakTopics.length > 0
                    ? "These topics scored under 60%. They are now in your review queue and will clear automatically when you get them right on a later quiz, or you can mark them reviewed yourself."
                    : "Every topic scored 60% or higher. Nothing new was added to the review queue for this attempt."}
                </p>
                {report.weakTopics.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {report.weakTopics.map((topic) => (
                      <Link key={topic} to={`/notes?ask=${encodeURIComponent(topic)}`} className="inline-flex items-center gap-1.5 rounded-full border border-coral/35 bg-coral/[0.08] px-3 py-1.5 text-xs font-bold text-ink transition hover:border-coral">
                        {topic} <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    ))}
                  </div>
                )}
                {report.weakTopics.length > 0 && <p className="mt-2 text-[11px] text-faint">Tap a topic to ask your notes about it.</p>}
              </div>
            </div>
          </Card>

          {/* By topic */}
          {report.byTopic.length > 0 && (
            <Card className="p-5 sm:p-6">
              <h2 className="text-[15px] font-bold text-ink">Score by topic</h2>
              <p className="mt-1 text-xs text-muted">Use this to decide what to review first. Anything under 60% is the priority.</p>
              <ul className="mt-4 space-y-3.5">
                {report.byTopic.map((topic) => (
                  <li key={topic.topic}>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                      <span className="text-sm font-semibold text-ink">{topic.topic}</span>
                      <span className="text-xs font-semibold text-muted">{topic.percent}% · {topic.missed} missed · {fmtPoints(topic.earned)}/{topic.total} pts</span>
                    </div>
                    <ProgressBar value={topic.percent} tone={topic.percent >= 75 ? "success" : topic.percent >= 60 ? "lemon" : "coral"} label={`${topic.topic}: ${topic.percent}%`} />
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* Per-question review */}
          <section aria-labelledby="review-title">
            <div className="mb-3">
              <h2 id="review-title" className="text-[15px] font-bold text-ink">Question-by-question review</h2>
              <p className="mt-0.5 text-xs text-muted">Your answer, the correct answer, and the explanation for every question.</p>
            </div>
            <ol className="space-y-3">
              {questions.map((question, questionIndex) => {
                const answer = answers[question.id];
                const feedback = answer?.feedback;
                const skipped = !answer;
                const pending = Boolean(answer && !feedback);
                const correct = Boolean(feedback?.correct);
                const selectedText =
                  answer && question.type === "multiple_choice"
                    ? `${OPTION_LETTERS[Number(answer.response)] ?? ""}. ${question.options[Number(answer.response)] ?? ""}`.trim()
                    : answer
                      ? String(answer.response)
                      : "";
                return (
                  <li key={question.id}>
                    <Card className={cn("overflow-hidden p-5", skipped ? "border-line" : pending ? "border-primary/30" : correct ? "border-success/30" : "border-coral/35")}>
                      <div className="flex items-start gap-3">
                        <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-bold", pending ? "bg-primary/10 text-primary" : skipped ? "bg-ink/[0.07] text-muted" : correct ? "bg-success/15 text-success" : "bg-coral/15 text-coral")}>
                          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : skipped ? questionIndex + 1 : correct ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <XCircle className="h-4 w-4" aria-hidden="true" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Question {questionIndex + 1} · {question.topic}</span>
                            <Pill tone={pending ? "lemon" : skipped ? "muted" : correct ? "success" : "danger"} className="!py-0.5 !text-[10px]">
                              {pending ? "Waiting to sync" : skipped ? "Not answered" : correct ? (question.type === "multiple_choice" ? "Correct" : `Scored ${openScore(feedback!)}`) : "Needs review"}
                            </Pill>
                          </div>
                          <p className="mt-1.5 whitespace-pre-wrap text-[15px] font-semibold leading-relaxed text-ink">{question.prompt}</p>

                          {skipped ? (
                            <p className="mt-2.5 rounded-xl bg-paper/70 px-3.5 py-2.5 text-sm leading-relaxed text-muted">
                              You skipped this question, so it counted as 0. Review the topic in your notes, then try it in your next round.
                              {answer === undefined && question.topic && question.topic !== "General" && (
                                <> <Link to={`/notes?ask=${encodeURIComponent(question.topic)}`} className="link">Ask your notes about {question.topic}</Link>.</>
                              )}
                            </p>
                          ) : (
                            <div className="mt-3 space-y-2.5">
                              {question.type === "multiple_choice" && feedback?.correctIndex !== undefined && (
                                <div className="rounded-xl border border-line bg-paper/40 px-3.5 py-2.5 text-sm">
                                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">All options</p>
                                  <ul className="mt-1.5 space-y-1">
                                    {question.options.map((option, optionIndex) => (
                                      <li key={optionIndex} className={cn("flex items-start gap-2 leading-relaxed", optionIndex === feedback.correctIndex ? "font-semibold text-ink" : "text-muted")}>
                                        <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold", optionIndex === feedback.correctIndex ? "bg-success text-white" : Number(answer.response) === optionIndex ? "bg-coral text-[#12151f]" : "bg-ink/[0.07] text-muted")}>
                                          {OPTION_LETTERS[optionIndex] ?? optionIndex + 1}
                                        </span>
                                        <span>{option}{optionIndex === feedback.correctIndex ? " — correct" : Number(answer.response) === optionIndex ? " — your choice" : ""}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {question.type !== "multiple_choice" && (
                                <div className="rounded-xl border border-line bg-paper/40 px-3.5 py-2.5">
                                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Your answer</p>
                                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink">{selectedText}</p>
                                </div>
                              )}
                              {pending && (
                                <p className="rounded-xl border border-primary/25 bg-primary/[0.05] px-3.5 py-2.5 text-sm leading-relaxed text-ink">
                                  Saved on this device. AI grading and feedback will be added when this attempt syncs.
                                </p>
                              )}
                              {feedback?.correctAnswer && question.type !== "multiple_choice" && (
                                <div className="rounded-xl border border-success/30 bg-success/[0.05] px-3.5 py-2.5">
                                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-success">Model answer</p>
                                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink">{feedback.correctAnswer}</p>
                                </div>
                              )}
                              {feedback?.feedback && question.type !== "multiple_choice" && (
                                <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
                                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Feedback</p>
                                  <Markdown className="mt-1 text-sm">{feedback.feedback}</Markdown>
                                </div>
                              )}
                              {question.type === "essay" && feedback?.rubric && feedback.rubric.length > 0 && (
                                <ul className="grid gap-2 sm:grid-cols-2">
                                  {feedback.rubric.map((item) => (
                                    <li key={item.criterion} className="rounded-xl border border-line bg-paper/40 px-3 py-2.5 text-xs">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-bold text-ink">{item.criterion}</span>
                                        <span className="font-semibold text-muted">{Math.round(item.score)}/100</span>
                                      </div>
                                      <p className="mt-1 leading-relaxed text-muted">{item.feedback}</p>
                                    </li>
                                  ))}
                                </ul>
                              )}
                              {feedback?.explanation && (
                                <div className="rounded-xl border border-line bg-paper/30 px-3.5 py-2.5">
                                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Explanation</p>
                                  <Markdown className="mt-1 text-sm">{feedback.explanation}</Markdown>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>

        {/* Report side rail */}
        <aside className="space-y-4 xl:col-span-4">
          <Card className="p-5 sm:p-6">
            <p className="section-label">Keep going</p>
            <h2 className="mt-1 font-display text-3xl leading-none text-ink">
              {report.weakTopics.length > 0 ? "Turn misses into marks." : "Keep the momentum."}
            </h2>
            <div className="mt-4 space-y-2">
              {canNextRound ? (
                <Button className="w-full" size="lg" loading={nextBusy} onClick={() => void startNextRound()} icon={!nextBusy ? <Sparkles className="h-4 w-4" aria-hidden="true" /> : undefined}>
                  Start next round · {report.levelLabel}
                </Button>
              ) : (
                <Link to="/quizzes?new=1" className="btn-primary w-full"><Sparkles className="h-4 w-4" aria-hidden="true" /> Generate a new quiz</Link>
              )}
              <Button variant="secondary" className="w-full" onClick={restart} icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}>
                Retake this exact quiz
              </Button>
              <Link to="/quizzes" className="btn-ghost w-full"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to all quizzes</Link>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">
              {canNextRound
                ? "The next round uses the same source with fresh questions at your current adaptive level. Retaking keeps this exact question set."
                : "This quiz was made from pasted text or photos, or built in, so it has no linked source for a fresh round. Retake it as often as you like, or generate a new quiz from a note, lecture, or deck."}
            </p>
            {nextBusy && <p className="mt-2 inline-flex items-center gap-2 text-xs font-medium text-muted" role="status"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Writing fresh questions…</p>}
          </Card>

          {report.studyPlan && report.studyPlan.length > 0 && (
            <Card className="p-5">
              <p className="section-label">Short study plan{report.studyPlanMinutes ? ` · ${report.studyPlanMinutes} min` : ""}</p>
              <ul className="mt-2.5 space-y-2.5">
                {report.studyPlan.map((step, stepIndex) => (
                  <li key={`${step.topic}-${stepIndex}`} className="flex items-start gap-2.5 rounded-xl border border-line bg-paper/50 px-3.5 py-3">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{stepIndex + 1}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-ink">{step.topic} <span className="font-semibold text-muted">· {step.minutes} min</span></span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted">{step.action}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="p-5">
            <p className="section-label">Next steps</p>
            <ul className="mt-2.5 space-y-2.5">
              {report.nextSteps.map((step, stepIndex) => (
                <li key={stepIndex} className="flex items-start gap-2.5 text-sm leading-relaxed text-ink/85">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{stepIndex + 1}</span>
                  {step}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3.5">
              <Link to="/flashcards" className="btn-secondary btn-sm"><Layers className="h-3.5 w-3.5" aria-hidden="true" /> Open flashcards</Link>
              <Link to="/notes" className="btn-secondary btn-sm"><NotebookPen className="h-3.5 w-3.5" aria-hidden="true" /> Open notes</Link>
            </div>
          </Card>

          {reportData?.reviewQueue && reportData.reviewQueue.length > 0 && (
            <Card className="p-5">
              <p className="section-label">Review queue now</p>
              <ul className="mt-2 space-y-1.5">
                {reportData.reviewQueue.slice(0, 6).map((item) => (
                  <li key={item.id} className="flex items-center gap-2 text-sm">
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", "cleared" in item && (item as { cleared?: boolean }).cleared ? "bg-success" : "bg-coral")} aria-hidden="true" />
                    <span className="truncate text-ink">{item.topic}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">Manage the queue on the <Link to="/quizzes" className="link">Quizzes page</Link>.</p>
            </Card>
          )}

          <p className="px-1 text-[11px] leading-relaxed text-faint">
            AI-graded answers are an estimate and may differ from your instructor’s grading. Use the explanations and rubric feedback as study guidance, not as a final grade.
          </p>
        </aside>
      </div>
    </div>
  );
}

/* ----------------------------- Helpers ------------------------------- */

function ScoreRing({ percent, color }: { percent: number; color: string }) {
  const size = 148;
  const stroke = 12;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent));
  const offset = circumference - (clamped / 100) * circumference;
  return (
    <div className="relative h-[148px] w-[148px] shrink-0" role="img" aria-label={`Score: ${clamped} percent`}>
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgba(18,21,31,0.10)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={offset} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-[3.1rem] leading-none tracking-[-0.02em] text-ink">{clamped}%</span>
        <span className="mt-1 text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Score</span>
      </div>
    </div>
  );
}

function wordCount(text: string): number {
  return (text.match(/\b[\w'-]+\b/g) ?? []).length;
}

function openScore(feedback: AnswerFeedback): string {
  const earned = Math.round(Math.max(0, Math.min(1, Number(feedback.score ?? 0))) * 100);
  return `${earned}%`;
}

function fmtPoints(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function formatLimit(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return "Untimed";
  const minutes = Math.round(seconds / 60);
  return `${minutes} min`;
}

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  if (minutes === 0) return `${remaining}s`;
  return `${minutes}m ${remaining.toString().padStart(2, "0")}s`;
}

function nextUnansweredLabel(currentIndex: number, questions: PublicQuestion[], answers: Record<string, AnswerRecord>): string {
  const queue: number[] = [];
  for (let step = 1; step <= questions.length; step += 1) {
    const candidate = (currentIndex + step) % questions.length;
    if (!answers[questions[candidate].id]) queue.push(candidate);
  }
  if (queue.length === 0) return "Finish & see report";
  const next = queue[0];
  return next === currentIndex + 1 ? "Next unanswered question" : `Go to unanswered question ${next + 1}`;
}
