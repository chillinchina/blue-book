import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, ArrowRight, CheckCircle2, Download, Eye, Gamepad2, Layers, Loader2, Play, RefreshCw, RotateCcw, Sparkles, Trophy,
  Volume2, VolumeX, WifiOff, XCircle, Zap, Clock, AlertCircle,
} from "lucide-react";
import { cramOrder, scheduleCard } from "@bluebook/shared";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { useApp } from "../context/AppContext";
import { Button, Card, EmptyState, ErrorState, InlineNotice, LoadingState, Pill, ProgressBar, Textarea } from "../components/ui";
import { Markdown } from "../components/Markdown";
import {
  CARD_TYPE_LABELS, ClozeText, OcclusionDiagram, parseBoxes, parseChoices, type DeckRecord, type StudyCard,
} from "./DeckDetailPage";
import { cn, formatClock, formatDateTime, relativeDay, speak, speechSupported, stopSpeaking } from "../lib/utils";
import { getDeckPack, saveDeckPack, updateDeckPackCards, type OfflineCard, type OfflineDeckPack } from "../lib/offlineStudy";

type Rating = 1 | 2 | 3 | 4;
type RatingKey = "again" | "hard" | "good" | "easy";

interface ReviewResponse {
  card?: StudyCard;
  intervalLabel?: string;
  nextDue?: string;
  xpAwarded?: number;
  gamification?: { xp: number; level: number; leveledUp: boolean };
  queued?: boolean;
  offline?: boolean;
}

interface ExplainBackResult {
  summary: string;
  strengths: string[];
  gaps: { gap: string; correction: string }[];
  followUp: string;
}

function conceptFromCard(card: StudyCard): string {
  return card.front
    .replace(/\{\{c\d+::([\s\S]*?)(?:::[^}]*)?\}\}/g, "$1")
    .replace(/[*_#`>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400) || "this card";
}

const RATING_KEYS: Record<Rating, RatingKey> = { 1: "again", 2: "hard", 3: "good", 4: "easy" };
const RATING_NAMES: Record<Rating, string> = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };

export default function StudyPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const cram = searchParams.get("cram") === "1";
  const { toast, refreshGamification } = useApp();

  const studyPath = id ? (cram ? `/api/decks/${id}/cram` : `/api/decks/${id}`) : null;
  const { data, loading, error, reload } = useApi<{ deck: DeckRecord; cards: StudyCard[] }>(studyPath, [id, cram]);
  const [pack, setPack] = useState<OfflineDeckPack | null>(null);
  const [packLoaded, setPackLoaded] = useState(false);
  const [savingOffline, setSavingOffline] = useState(false);

  useEffect(() => {
    let active = true;
    setPackLoaded(false);
    if (!id) { setPack(null); setPackLoaded(true); return; }
    getDeckPack(id)
      .then((saved) => { if (active) { setPack(saved); setPackLoaded(true); } })
      .catch(() => { if (active) setPackLoaded(true); });
    return () => { active = false; };
  }, [id]);

  const effectiveData = useMemo<{ deck: DeckRecord; cards: StudyCard[] } | null>(() => {
    if (data) return data;
    if (packLoaded && pack) return { deck: pack.deck, cards: pack.cards as unknown as StudyCard[] };
    return null;
  }, [data, pack, packLoaded]);
  const fromPack = !data && Boolean(effectiveData);
  const deck = effectiveData?.deck;
  const allCards = useMemo(() => effectiveData?.cards ?? [], [effectiveData]);
  useDocumentTitle(deck ? `${cram ? "Cram" : "Study"} · ${deck.title}` : "Study");

  /* ----------------------------- State ------------------------------ */
  const [queue, setQueue] = useState<StudyCard[] | null>(null);
  const [initialTotal, setInitialTotal] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [studied, setStudied] = useState(0);
  const [counts, setCounts] = useState<Record<RatingKey, number>>({ again: 0, hard: 0, good: 0, easy: 0 });
  const [practice, setPractice] = useState({ gotIt: 0, shaky: 0 });
  const [xpEarned, setXpEarned] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [speaking, setSpeaking] = useState<"none" | "read" | "audio">("none");
  const [explainOpen, setExplainOpen] = useState(false);
  const [explainText, setExplainText] = useState("");
  const [explainBusy, setExplainBusy] = useState(false);
  const [explainError, setExplainError] = useState("");
  const [explainResult, setExplainResult] = useState<ExplainBackResult | null>(null);
  const [explainMock, setExplainMock] = useState(false);
  const explainAttemptRef = useRef(0);

  const startedAtRef = useRef(Date.now());
  const shownAtRef = useRef(Date.now());
  const initialisedFor = useRef<{ data: unknown; cram: boolean } | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});

  const current = queue && queue.length > 0 ? queue[0] : null;

  // Reset the explain-it-back panel whenever the visible card or answer side changes.
  useEffect(() => {
    explainAttemptRef.current += 1;
    setExplainOpen(false);
    setExplainText("");
    setExplainBusy(false);
    setExplainError("");
    setExplainResult(null);
    setExplainMock(false);
  }, [current?.id, revealed]);

  /* ----------------------- Session initialisation ------------------- */
  useEffect(() => {
    if (!effectiveData) return;
    if (initialisedFor.current?.data === effectiveData && initialisedFor.current.cram === cram) return;
    initialisedFor.current = { data: effectiveData, cram };
    const now = Date.now();
    const offlineOrder = fromPack
      ? cramOrder(effectiveData.cards.map((card) => ({ ...card, state: (card.state ?? 0) as 0 | 1 | 2 | 3, stability: card.stability ?? 0, difficulty: card.difficulty ?? 0 })))
      : effectiveData.cards;
    const list = cram ? offlineOrder : effectiveData.cards.filter((card) => card.due && new Date(card.due).getTime() <= now);
    setQueue(list);
    setInitialTotal(list.length);
    setRevealed(false);
    setSelectedChoice(null);
    setBusy(false);
    setActionError("");
    setStudied(0);
    setCounts({ again: 0, hard: 0, good: 0, easy: 0 });
    setPractice({ gotIt: 0, shaky: 0 });
    setXpEarned(0);
    setElapsedSec(0);
    startedAtRef.current = Date.now();
    shownAtRef.current = Date.now();
    stopSpeaking();
    setSpeaking("none");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveData, cram, fromPack]);

  // Stop any speech when leaving the page.
  useEffect(() => () => stopSpeaking(), []);

  /* ----------------------------- Speech ----------------------------- */
  const stopAllSpeech = () => {
    stopSpeaking();
    setSpeaking("none");
  };

  const readText = (card: StudyCard, isRevealed: boolean): string => {
    if (card.type === "cloze") {
      return card.front.replace(/\{\{c\d+::([\s\S]*?)(?:::[^}]*)?\}\}/g, (_match, answer: string) => (isRevealed ? answer : "blank"));
    }
    if (card.type === "audio") {
      const prompt = typeof card.data?.audioText === "string" && isRevealed ? `${card.front}. ${card.data.audioText}` : card.front;
      return isRevealed ? `${prompt}. ${card.back}` : prompt;
    }
    return isRevealed ? `${card.front}. ${card.back}` : card.front;
  };

  const readCurrent = () => {
    if (!current) return;
    if (speaking === "read") { stopAllSpeech(); return; }
    const text = readText(current, revealed);
    if (!text.trim()) return;
    if (!speechSupported()) {
      toast("Read-aloud is not supported in this browser.", "info");
      return;
    }
    stopSpeaking();
    const started = speak(text, { onEnd: () => setSpeaking((prev) => (prev === "read" ? "none" : prev)) });
    if (started) setSpeaking("read");
  };

  const playAudioText = () => {
    if (!current) return;
    const text = typeof current.data?.audioText === "string" ? current.data.audioText.trim() : "";
    if (!text) return;
    if (speaking === "audio") { stopAllSpeech(); return; }
    if (!speechSupported()) {
      toast("Read-aloud is not supported in this browser.", "info");
      return;
    }
    const lang = typeof current.data?.language === "string" ? current.data.language : "en-US";
    stopSpeaking();
    const started = speak(text, { lang, onEnd: () => setSpeaking((prev) => (prev === "audio" ? "none" : prev)) });
    if (started) setSpeaking("audio");
  };

  /* ------------------------- Core interactions ---------------------- */
  const reveal = () => {
    if (!current || revealed) return;
    stopAllSpeech();
    setRevealed(true);
  };

  const finishIfEmpty = (remainingLength: number) => {
    if (remainingLength <= 0) setElapsedSec(Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)));
  };

  const advanceCram = (gotIt: boolean) => {
    if (!current || busy) return;
    stopAllSpeech();
    const rest = (queue ?? []).slice(1);
    const nextQueue = gotIt ? rest : [...rest, current];
    setPractice((prev) => ({ gotIt: prev.gotIt + (gotIt ? 1 : 0), shaky: prev.shaky + (gotIt ? 0 : 1) }));
    setStudied((value) => value + 1);
    setQueue(nextQueue);
    if (gotIt) finishIfEmpty(nextQueue.length);
    setRevealed(false);
    setSelectedChoice(null);
    setActionError("");
    shownAtRef.current = Date.now();
  };

  const rate = async (rating: Rating) => {
    if (!current || busy || !revealed) return;
    setBusy(true);
    setActionError("");
    const elapsedMs = Math.max(0, Math.min(600_000, Date.now() - shownAtRef.current));
    try {
      const result = await api<ReviewResponse>(`/api/cards/${current.id}/review`, { method: "POST", body: { rating, elapsedMs } });
      const queuedOffline = Boolean(result.queued);
      let updated = result.card ?? current;
      let label = result.intervalLabel ?? "scheduled";
      let xp = result.xpAwarded ?? 0;
      if (queuedOffline) {
        // Schedule locally with the same shared scheduler, then sync the queued review later.
        const now = new Date();
        const base = {
          due: current.due ?? now.toISOString(),
          stability: current.stability ?? 0,
          difficulty: current.difficulty ?? 0,
          elapsedDays: current.elapsedDays ?? 0,
          scheduledDays: current.scheduledDays ?? 0,
          reps: current.reps ?? 0,
          lapses: current.lapses ?? 0,
          state: (current.state ?? 0) as 0 | 1 | 2 | 3,
          lastReview: current.lastReview ?? null,
        };
        const scheduled = scheduleCard(base, rating, now);
        updated = { ...current, ...scheduled };
        label = "saved to sync when you reconnect";
        xp = 0;
        if (id) {
          void updateDeckPackCards(id, (cards) => cards.map((card) => (card.id === updated.id ? { ...card, ...scheduled } as OfflineCard : card)));
        }
      }
      const key = RATING_KEYS[rating];
      const name = RATING_NAMES[rating];

      if (queuedOffline) {
        toast(`${name} saved on this device. This review will sync when you reconnect.`, "info");
      } else if (rating === 1) {
        toast(`${name} · next review ${label}. It returns at the end of this session.`, "info");
      } else {
        toast(`${name} · next review ${label}${xp ? ` · +${xp} XP` : ""}`, "success");
      }
      if (result.gamification?.leveledUp) {
        toast(`Level up! You reached level ${result.gamification.level}.`, "success");
      }

      stopAllSpeech();
      const rest = (queue ?? []).slice(1);
      const nextQueue = rating === 1 ? [...rest, updated] : rest;
      setCounts((prev) => ({ ...prev, [key]: prev[key] + 1 }));
      setStudied((value) => value + 1);
      setXpEarned((value) => value + xp);
      setQueue(nextQueue);
      if (rating !== 1) finishIfEmpty(nextQueue.length);
      setRevealed(false);
      setSelectedChoice(null);
      shownAtRef.current = Date.now();
      void refreshGamification();
    } catch (err) {
      const message = errorMessage(err);
      if (message) setActionError(message);
    } finally {
      setBusy(false);
    }
  };

  const submitExplain = async () => {
    if (!current) return;
    const explanation = explainText.trim();
    if (explanation.split(/\s+/).filter(Boolean).length < 4) {
      setExplainError("Write at least a sentence or two in your own words first.");
      return;
    }
    const concept = conceptFromCard(current);
    const cardExplanation = current.data && typeof current.data.explanation === "string" ? current.data.explanation : "";
    const reference = [current.back, current.type === "multiple_choice" ? cardExplanation : ""].filter(Boolean).join("\n").trim().slice(0, 4000);
    if (!reference) {
      setExplainError("This card has no reference answer to check against. Add an answer on the card first.");
      return;
    }
    const attempt = explainAttemptRef.current + 1;
    explainAttemptRef.current = attempt;
    setExplainBusy(true);
    setExplainError("");
    setExplainResult(null);
    setExplainMock(false);
    try {
      const response = await api<{ result: ExplainBackResult; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: {
          task: "explain_back",
          payload: { concept, reference, explanation: explanation.slice(0, 1500), deck: deck?.title ?? "" },
          includeContext: false,
          cache: false,
          queue: false,
        },
      });
      if (attempt !== explainAttemptRef.current) return;
      setExplainResult(response.result);
      setExplainMock(Boolean(response.mock));
    } catch (err) {
      if (attempt === explainAttemptRef.current) {
        const message = errorMessage(err);
        if (message) setExplainError(message);
      }
    } finally {
      if (attempt === explainAttemptRef.current) setExplainBusy(false);
    }
  };

  // Keep the global key listener pointed at the latest render's handlers.
  keyHandlerRef.current = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable)) return;
    if (!current || busy) return;
    const onControl = Boolean(target && ["BUTTON", "A"].includes(target.tagName));

    if (!revealed) {
      if ((event.key === " " || event.key === "Enter") && !onControl) {
        event.preventDefault();
        reveal();
      }
      return;
    }
    if (cram) {
      if (event.key === "1") { event.preventDefault(); advanceCram(false); }
      else if (event.key === "2" || ((event.key === " " || event.key === "Enter") && !onControl)) { event.preventDefault(); advanceCram(true); }
      return;
    }
    if (["1", "2", "3", "4"].includes(event.key)) {
      event.preventDefault();
      void rate(Number(event.key) as Rating);
    }
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const saveOffline = async () => {
    if (!id || savingOffline) return;
    setSavingOffline(true);
    try {
      const saved = await saveDeckPack(id);
      setPack(saved);
      toast(`“${saved.deck.title}” saved on this device with ${saved.cards.length} card${saved.cards.length === 1 ? "" : "s"}. It works without a network.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setSavingOffline(false);
    }
  };

  /* ----------------------------- Derived ---------------------------- */
  const nowMs = Date.now();
  const deckCardCount = allCards.length;
  const nextDueCard = useMemo(() => {
    return [...allCards]
      .filter((card) => card.due && new Date(card.due).getTime() > nowMs)
      .sort((a, b) => new Date(a.due as string).getTime() - new Date(b.due as string).getTime())[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allCards, data]);

  const finished = initialTotal > 0 && queue !== null && queue.length === 0;
  const progress = studied + (queue?.length ?? 0) > 0 ? (studied / (studied + (queue?.length ?? 0))) * 100 : 0;
  const recallRate = studied > 0 ? Math.round(((studied - counts.again) / studied) * 100) : 0;

  /* ------------------------- Loading / error ------------------------ */
  if ((loading && !effectiveData) || (error && !effectiveData && !packLoaded)) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="skeleton h-5 w-24" />
        <div className="skeleton mt-4 h-10 w-2/3" />
        <LoadingState rows={2} label="Getting your cards ready" className="mt-6" />
      </div>
    );
  }

  if (!effectiveData) {
    return (
      <div className="mx-auto max-w-3xl">
        <Link to="/flashcards" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All decks
        </Link>
        <ErrorState className="mt-5" message={error || "This deck could not be found. It may have been deleted."} onRetry={reload} />
        <p className="mt-3 text-sm leading-relaxed text-muted">To study without a network, open this deck while online and choose <strong className="font-semibold text-ink">Save offline</strong>.</p>
        <div className="mt-4">
          <Link to="/flashcards" className="btn-secondary">Back to flashcards</Link>
        </div>
      </div>
    );
  }

  if (!deck || !id) return null;

  /* --------------------------- Nothing due -------------------------- */
  if (queue === null || (queue.length === 0 && initialTotal === 0)) {
    if (queue === null && loading) {
      return (
        <div className="mx-auto max-w-3xl">
          <LoadingState rows={2} label="Setting up your session" />
        </div>
      );
    }
    if (deckCardCount === 0) {
      return (
        <div className="mx-auto max-w-3xl">
          <Link to={`/flashcards/${id}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to deck
          </Link>
          <EmptyState
            className="mt-5"
            icon={<Layers className="h-6 w-6" />}
            title="This deck has no cards yet"
            description="Add cards by hand or generate them from your notes. Once a deck has cards, they show up here when they are due."
            action={
              <>
                <Link to={`/flashcards/${id}`} className="btn-primary">Open deck &amp; add cards</Link>
                <Link to="/flashcards" className="btn-secondary">All decks</Link>
              </>
            }
          />
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-3xl">
        <Link to={`/flashcards/${id}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to deck
        </Link>
        <div className="card-lemon mt-5 p-6 sm:p-8">
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border-2 border-[#12151f] bg-[#fbf8f0] text-[#12151f]">
              <CheckCircle2 className="h-7 w-7 text-success" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#12151f]/60">{cram ? "Cram mode" : "All caught up"}</p>
              <h1 className="mt-1 font-display text-4xl leading-none text-[#12151f] sm:text-5xl">
                {cram ? "No cards to cram yet." : "Nothing is due right now."}
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#12151f]/70">
                {cram
                  ? "This deck is empty. Add a few cards first, then come back to practice them in priority order."
                  : nextDueCard
                    ? `Next card in “${deck.title}” is due ${relativeDay(nextDueCard.due as string).toLowerCase()} (${formatDateTime(nextDueCard.due)}). You can still cram the deck without changing any due dates.`
                    : "No cards are scheduled for later. You can still cram the deck or add more cards."}
              </p>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap gap-2">
            {!cram && deckCardCount > 0 && (
              <Link to={`/flashcards/${id}/study?cram=1`} className="btn-ink"><Zap className="h-4 w-4" aria-hidden="true" /> Cram this deck</Link>
            )}
            {deckCardCount > 0 && (
              <Link to={`/arcade?deck=${id}`} className="btn-secondary"><Gamepad2 className="h-4 w-4 text-primary" aria-hidden="true" /> Play games with this deck</Link>
            )}
            <Link to={`/flashcards/${id}`} className="btn-secondary">Back to deck</Link>
            <Link to="/flashcards" className="btn-secondary">All decks</Link>
          </div>
        </div>
      </div>
    );
  }

  /* ----------------------------- Summary ---------------------------- */
  if (finished) {
    const totalTime = formatClock(elapsedSec);
    return (
      <div className="mx-auto max-w-3xl animate-fade-up">
        <div className="card-ink p-6 sm:p-8">
          <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border-[26px] border-[#ffe45c]/85" aria-hidden="true" />
          <div className="relative z-10">
            <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">
              {cram ? <Zap className="h-3.5 w-3.5" aria-hidden="true" /> : <Trophy className="h-3.5 w-3.5" aria-hidden="true" />}
              {cram ? "Cram session done" : "Session complete"}
            </p>
            <h1 className="mt-2 max-w-xl font-display text-4xl leading-[1.02] sm:text-5xl">
              {cram
                ? `You practiced ${studied} time${studied === 1 ? "" : "s"}.`
                : `That’s ${studied} review${studied === 1 ? "" : "s"} done.`}
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/70">
              {cram
                ? "Practice mode leaves your due dates alone. Come back whenever you want another round."
                : "Each card has its next date now. You’re allowed to stop here; the streak freezes cover days you rest."}
            </p>

            <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-2xl bg-white/[0.07] px-4 py-3.5">
                <p className="font-display text-4xl leading-none text-white">{studied}</p>
                <p className="mt-1 text-[11px] font-semibold text-white/55">{cram ? "Attempts" : "Reviews done"}</p>
              </div>
              {cram ? (
                <>
                  <div className="rounded-2xl bg-white/[0.07] px-4 py-3.5">
                    <p className="font-display text-4xl leading-none text-white">{practice.gotIt}</p>
                    <p className="mt-1 text-[11px] font-semibold text-white/55">Got it</p>
                  </div>
                  <div className="rounded-2xl bg-white/[0.07] px-4 py-3.5">
                    <p className="font-display text-4xl leading-none text-white">{practice.shaky}</p>
                    <p className="mt-1 text-[11px] font-semibold text-white/55">Still shaky</p>
                  </div>
                </>
              ) : (
                <>
                  <div className="rounded-2xl bg-white/[0.07] px-4 py-3.5">
                    <p className="font-display text-4xl leading-none text-white">{recallRate}<span className="font-sans text-base font-semibold text-white/60">%</span></p>
                    <p className="mt-1 text-[11px] font-semibold text-white/55">Recall rate</p>
                  </div>
                  <div className="rounded-2xl bg-white/[0.07] px-4 py-3.5">
                    <p className="font-display text-4xl leading-none text-white">{xpEarned}</p>
                    <p className="mt-1 text-[11px] font-semibold text-white/55">XP earned</p>
                  </div>
                </>
              )}
              <div className="rounded-2xl bg-white/[0.07] px-4 py-3.5">
                <p className="font-display text-4xl leading-none text-white">{totalTime}</p>
                <p className="mt-1 text-[11px] font-semibold text-white/55">Time studied</p>
              </div>
            </div>

            {!cram && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {(["again", "hard", "good", "easy"] as RatingKey[]).map((key) => (
                  <span key={key} className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[11px] font-semibold capitalize text-white/75">
                    {key} · {counts[key]}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <Card className="mt-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            {cram ? (
              <Button loading={loading} icon={<RotateCcw className="h-4 w-4" />} onClick={reload}>Cram again</Button>
            ) : (
              <>
                <Button loading={loading} icon={!loading ? <RefreshCw className="h-4 w-4" /> : undefined} onClick={reload}>Check for more due cards</Button>
                {deckCardCount > 0 && (
                  <Link to={`/flashcards/${id}/study?cram=1`} className="btn-secondary"><Zap className="h-4 w-4 text-primary" aria-hidden="true" /> Cram this deck</Link>
                )}
              </>
            )}
            {deckCardCount > 0 && (
              <Link to={`/arcade?deck=${id}`} className="btn-secondary"><Gamepad2 className="h-4 w-4 text-primary" aria-hidden="true" /> Play games</Link>
            )}
            <Link to={`/flashcards/${id}`} className="btn-secondary">Back to deck</Link>
            <Link to="/flashcards" className="btn-ghost">All decks</Link>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            {cram
              ? "Cram practice never changes due dates or XP."
              : "“Again” cards were scheduled to come back in about 10 minutes. If any are still due, “Check for more due cards” picks them up."}
          </p>
        </Card>
      </div>
    );
  }

  /* --------------------------- Active card -------------------------- */
  if (!current) return null;

  const card = current;
  const dataBlob = (card.data ?? {}) as Record<string, unknown>;
  const choices = parseChoices(dataBlob);
  const correctIndex = typeof dataBlob.correctIndex === "number" && dataBlob.correctIndex >= 0 && dataBlob.correctIndex < choices.length ? dataBlob.correctIndex : -1;
  const explanation = typeof dataBlob.explanation === "string" ? dataBlob.explanation.trim() : "";
  const occlusionImage = typeof dataBlob.image === "string" ? dataBlob.image : "";
  const occlusionBoxes = parseBoxes(dataBlob);
  const audioSrc = typeof dataBlob.audio === "string" ? dataBlob.audio : "";
  const audioText = typeof dataBlob.audioText === "string" ? dataBlob.audioText.trim() : "";
  const audioLanguage = typeof dataBlob.language === "string" ? dataBlob.language : "en-US";
  const selectedCorrect = selectedChoice !== null && selectedChoice === correctIndex;
  const explainConcept = conceptFromCard(card);
  const explainReference = [card.back, card.type === "multiple_choice" ? explanation : ""].filter(Boolean).join("\n").trim();

  return (
    <div className="mx-auto max-w-3xl animate-fade-up">
      {/* Top bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <Link to={`/flashcards/${id}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted transition hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Exit to deck
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {fromPack && <Pill tone="lemon"><WifiOff className="h-3 w-3" aria-hidden="true" /> Offline pack</Pill>}
          {cram ? (
            <Pill tone="lemon"><Zap className="h-3 w-3" aria-hidden="true" /> Cram mode · practice only</Pill>
          ) : (
            <Pill tone="primary"><Layers className="h-3 w-3" aria-hidden="true" /> Spaced repetition</Pill>
          )}
          {id && deckCardCount > 0 && (
            <Link to={`/arcade?deck=${id}`} className="btn-secondary btn-sm" title="Play 10 games made from this deck.">
              <Gamepad2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> Play games
            </Link>
          )}
          {!fromPack && id && (
            <button
              type="button"
              onClick={() => void saveOffline()}
              disabled={savingOffline}
              className="btn-secondary btn-sm"
              title="Save this deck on this device for study without a network"
            >
              {savingOffline ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Download className="h-3.5 w-3.5" aria-hidden="true" />}
              {savingOffline ? "Saving…" : "Save offline"}
            </button>
          )}
        </div>
      </div>

      {/* Session heading */}
      <div className="mb-4">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="section-label mb-1">{cram ? "Cramming" : "Studying"}{deck.className ? ` · ${deck.className}` : ""}</p>
            <h1 className="truncate font-display text-3xl leading-tight text-ink sm:text-4xl" title={deck.title}>{deck.title}</h1>
          </div>
          <div className="shrink-0 text-right">
            <p className="font-display text-3xl leading-none text-ink">{queue?.length ?? 0}<span className="ml-1 font-sans text-xs font-semibold text-muted">left</span></p>
            <p className="mt-0.5 text-[11px] text-muted">{studied} studied</p>
          </div>
        </div>
        <ProgressBar className="mt-3" value={progress} tone={cram ? "lemon" : "primary"} label={`Session progress: ${studied} studied, ${queue?.length ?? 0} left in the queue`} />
      </div>

      {fromPack && (
        <InlineNotice tone="info" className="mb-4">
          <strong className="font-semibold">Offline study.</strong> This deck was loaded from this device’s saved copy. Rating cards works normally; your reviews sync when you reconnect.
        </InlineNotice>
      )}
      {cram && (
        <InlineNotice tone="info" className="mb-4">
          <strong className="font-semibold">Cram practice.</strong> Weakest and most exam-relevant cards come first. Due dates and XP don’t change here.
        </InlineNotice>
      )}
      {actionError && (
        <InlineNotice tone="danger" className="mb-4">
          <span role="alert">{actionError}</span>
        </InlineNotice>
      )}

      {/* Card */}
      <Card className="overflow-hidden">
        <div className="p-5 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Pill tone="primary" className="!text-[10px]">{CARD_TYPE_LABELS[card.type] ?? "Card"}</Pill>
              {(card.tags ?? []).slice(0, 3).map((tag) => <Pill key={tag} tone="muted" className="!text-[10px]">{tag}</Pill>)}
            </div>
            <button
              type="button"
              onClick={readCurrent}
              className={cn("btn-secondary btn-sm", speaking === "read" && "!border-primary !text-primary")}
              aria-pressed={speaking === "read"}
              title="Read this card aloud"
            >
              {speaking === "read" ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
              {speaking === "read" ? "Stop" : "Read aloud"}
            </button>
          </div>

          {/* Front / question */}
          <div className="mt-5">
            {card.type === "basic" && (
              <Markdown className="!text-[1.15rem] leading-relaxed text-ink sm:!text-[1.35rem]">{card.front}</Markdown>
            )}

            {card.type === "cloze" && (
              <ClozeText text={card.front} revealed={revealed} className="text-xl font-medium leading-relaxed text-ink sm:text-2xl" />
            )}

            {card.type === "multiple_choice" && (
              <div>
                <Markdown className="!text-[1.1rem] font-medium leading-relaxed text-ink sm:!text-[1.25rem]">{card.front}</Markdown>
                {choices.length === 0 ? (
                  <p className="mt-3 text-sm text-muted">This card has no choices saved. Reveal the answer to see what was expected.</p>
                ) : (
                  <div className="mt-4 grid gap-2" role="radiogroup" aria-label="Answer choices">
                    {choices.map((choice, index) => {
                      const isCorrect = index === correctIndex;
                      const isSelected = selectedChoice === index;
                      const showCorrect = revealed && isCorrect;
                      const showWrong = revealed && isSelected && !isCorrect;
                      const muted = revealed && !isCorrect && !isSelected;
                      return (
                        <button
                          key={index}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          disabled={revealed || busy}
                          onClick={(event) => {
                            setSelectedChoice(index);
                            event.currentTarget.blur();
                          }}
                          className={cn(
                            "flex w-full items-start gap-3 rounded-xl border-2 px-3.5 py-3 text-left text-sm leading-relaxed transition sm:text-[15px]",
                            showCorrect && "border-success bg-success/10 text-ink",
                            showWrong && "border-danger bg-danger/10 text-ink",
                            !revealed && isSelected && "border-primary bg-primary/[0.07] text-ink",
                            !revealed && !isSelected && "border-line bg-surface text-ink hover:border-primary/40 hover:bg-paper",
                            muted && "border-line bg-surface text-muted opacity-70",
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold",
                              showCorrect && "border-success bg-success text-white",
                              showWrong && "border-danger bg-danger text-white",
                              !revealed && isSelected && "border-primary bg-primary text-primary-ink",
                              !showCorrect && !showWrong && !( !revealed && isSelected) && "border-line text-muted",
                            )}
                            aria-hidden="true"
                          >
                            {showCorrect ? <CheckCircle2 className="h-4 w-4" /> : showWrong ? <XCircle className="h-4 w-4" /> : String.fromCharCode(65 + index)}
                          </span>
                          <span className="min-w-0 flex-1">{choice}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {!revealed && choices.length > 0 && (
                  <p className="mt-2.5 text-xs text-muted">
                    {selectedChoice === null ? "Pick the best answer, then show the answer." : "Choice locked in. Show the answer when you’re ready."}
                  </p>
                )}
              </div>
            )}

            {card.type === "occlusion" && (
              <div>
                {card.front && <p className="mb-3 text-lg font-semibold leading-snug text-ink sm:text-xl">{card.front}</p>}
                {occlusionImage ? (
                  <OcclusionDiagram image={occlusionImage} boxes={occlusionBoxes} revealed={revealed} className="mx-auto max-w-2xl" />
                ) : (
                  <InlineNotice tone="warning">This card has no diagram saved. Treat the prompt as a question and reveal the answer below.</InlineNotice>
                )}
                {occlusionImage && (
                  <p className="mt-2.5 text-xs text-muted">
                    {revealed ? "Boxes cleared — compare your answer with the uncovered labels." : `${occlusionBoxes.length} label${occlusionBoxes.length === 1 ? "" : "s"} hidden under the dark boxes. Try to recall each one before revealing.`}
                  </p>
                )}
              </div>
            )}

            {card.type === "audio" && (
              <div>
                <p className="whitespace-pre-wrap text-lg font-medium leading-relaxed text-ink sm:text-xl">{card.front}</p>
                {audioSrc ? (
                  <div className="mt-4">
                    <audio ref={audioRef} controls src={audioSrc} preload="metadata" className="h-11 w-full max-w-md" aria-label="Audio prompt for this card" />
                    <button
                      type="button"
                      className="btn-secondary btn-sm mt-2"
                      onClick={() => { const el = audioRef.current; if (!el) return; el.currentTime = 0; void el.play().catch(() => toast("Could not play this audio clip. Check your volume or try again.", "info")); }}
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" /> Play from the start
                    </button>
                  </div>
                ) : audioText ? (
                  <div className="mt-4">
                    <button
                      type="button"
                      onClick={playAudioText}
                      aria-pressed={speaking === "audio"}
                      className={cn(
                        "inline-flex items-center gap-2.5 rounded-2xl border-2 px-5 py-3 text-sm font-bold transition",
                        speaking === "audio" ? "border-primary bg-primary text-primary-ink" : "border-line bg-paper text-ink hover:border-primary/45",
                      )}
                    >
                      {speaking === "audio" ? <VolumeX className="h-5 w-5" aria-hidden="true" /> : <Volume2 className="h-5 w-5 text-primary" aria-hidden="true" />}
                      {speaking === "audio" ? "Stop audio" : "Play audio"}
                    </button>
                    <span className="ml-2 text-xs text-muted">Uses your device’s voice · {audioLanguage}</span>
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-muted">No audio clip or typed speech is saved on this card. Use Read aloud to hear the prompt.</p>
                )}
              </div>
            )}
          </div>

          {/* Reveal button */}
          {!revealed && (
            <div className="mt-6 flex flex-col gap-2 border-t border-line pt-5 sm:flex-row sm:items-center sm:gap-4">
              <Button size="lg" onClick={reveal} className="w-full sm:w-auto sm:min-w-[210px]" icon={<Eye className="h-4 w-4" />}>
                Show answer
              </Button>
              <p className="text-xs leading-relaxed text-muted">
                Try to answer out loud first. Press <span className="kbd">Space</span> or <span className="kbd">Enter</span> to reveal.
              </p>
            </div>
          )}
        </div>

        {/* Answer + rating */}
        {revealed && (
          <div className="animate-fade-up border-t border-line bg-paper/60 p-5 sm:p-8">
            {card.type === "multiple_choice" && choices.length > 0 && (
              <p className={cn(
                "mb-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold",
                selectedChoice === null ? "bg-ink/[0.07] text-muted" : selectedCorrect ? "bg-success/15 text-success" : "bg-danger/10 text-danger",
              )}>
                {selectedChoice === null ? "You didn’t pick a choice" : selectedCorrect ? "Correct choice" : "Not quite — the correct choice is highlighted"}
              </p>
            )}

            <p className="section-label mb-1.5">Answer</p>

            {card.type === "basic" && (
              <div className="text-[1.05rem] leading-relaxed text-ink sm:text-lg">
                <Markdown className="!text-[1.02rem] leading-relaxed sm:!text-[1.12rem]">{card.back}</Markdown>
              </div>
            )}

            {card.type === "cloze" && (
              <div>
                <p className="text-xl font-bold leading-snug text-ink sm:text-2xl">{card.back || "—"}</p>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  <ClozeText text={card.front} revealed />
                </p>
              </div>
            )}

            {card.type === "multiple_choice" && (
              <div>
                <p className="text-base font-bold leading-snug text-ink sm:text-lg">
                  {card.back || (correctIndex >= 0 ? choices[correctIndex] : "—")}
                </p>
                {explanation && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted">{explanation}</p>}
              </div>
            )}

            {card.type === "occlusion" && (
              <div>
                <p className="whitespace-pre-wrap text-base font-semibold leading-relaxed text-ink sm:text-lg">{card.back || "Reveal the labels"}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">The boxes are cleared above so you can check each label against what you said. Rate yourself honestly — that is what sets the next date.</p>
              </div>
            )}

            {card.type === "audio" && (
              <div>
                <p className="whitespace-pre-wrap text-base font-semibold leading-relaxed text-ink sm:text-lg">{card.back || "—"}</p>
                {audioText && <p className="mt-1.5 text-sm text-muted">Transcript: <span className="font-medium text-ink" lang={audioLanguage}>{audioText}</span></p>}
                {audioSrc && <p className="mt-1.5 text-xs text-muted">Replay the clip above and repeat it out loud once before rating.</p>}
              </div>
            )}

            {/* Rating / practice buttons */}
            {cram ? (
              <div className="mt-6">
                <div className="grid gap-2 sm:grid-cols-2">
                  <RatingButton tone="coral" label="Still shaky" hint="Comes back at the end of this cram round" hotkey="1" disabled={busy} onClick={() => advanceCram(false)} />
                  <RatingButton tone="success" label="Got it" hint="Move on to the next card" hotkey="2" disabled={busy} onClick={() => advanceCram(true)} />
                </div>
                <p className="mt-2.5 text-xs text-muted">
                  Practice only — this does not change due dates or XP. Keys: <span className="kbd">1</span> still shaky · <span className="kbd">2</span> got it.
                </p>
              </div>
            ) : (
              <div className="mt-6">
                <p className="mb-2 text-sm font-semibold text-ink">How well did you recall it?</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <RatingButton tone="coral" label="Again" hint="Forgot it" hotkey="1" disabled={busy} onClick={() => void rate(1)} />
                  <RatingButton tone="warning" label="Hard" hint="Recalled, with effort" hotkey="2" disabled={busy} onClick={() => void rate(2)} />
                  <RatingButton tone="primary" label="Good" hint="Recalled it" hotkey="3" disabled={busy} onClick={() => void rate(3)} />
                  <RatingButton tone="success" label="Easy" hint="Too easy" hotkey="4" disabled={busy} onClick={() => void rate(4)} />
                </div>
                <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  {busy ? (
                    <><Sparkles className="h-3.5 w-3.5 animate-pulse text-primary" aria-hidden="true" /> Saving your rating and picking the next date…</>
                  ) : (
                    <>Honest ratings work best. <span className="kbd">1</span>–<span className="kbd">4</span> on your keyboard. “Again” brings the card back at the end of this session.</>
                  )}
                </p>
              </div>
            )}

            {explainReference.length >= 4 && (
              <div className="mt-6 rounded-2xl border border-dashed border-line bg-surface/70 p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="section-label">Explain it back</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted">Put the idea in your own words. The coach compares your explanation with this card’s answer and points out gaps — it does not rewrite your work.</p>
                  </div>
                  {!explainOpen && (
                    <Button size="sm" variant="secondary" icon={<Sparkles className="h-3.5 w-3.5" />} onClick={() => setExplainOpen(true)}>Explain it back</Button>
                  )}
                </div>
                {explainOpen && (
                  <div className="mt-3">
                    <label htmlFor="explain-back-text" className="label">Explain “{explainConcept}” in your own words</label>
                    <Textarea
                      id="explain-back-text"
                      value={explainText}
                      onChange={(event) => { setExplainText(event.target.value); if (explainError) setExplainError(""); }}
                      placeholder="Type two or three sentences, as if you were teaching a classmate."
                      className="min-h-[110px] bg-surface text-[15px]"
                      maxLength={1500}
                      disabled={explainBusy}
                    />
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted">
                      <span>Aim for the main idea plus one detail.</span>
                      <span>{explainText.length}/1500</span>
                    </div>
                    {explainError && <InlineNotice tone="danger" className="mt-3"><span role="alert">{explainError}</span></InlineNotice>}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button size="sm" loading={explainBusy} onClick={() => void submitExplain()} icon={!explainBusy ? <Sparkles className="h-3.5 w-3.5" /> : undefined}>
                        {explainResult ? "Check again" : "Check my explanation"}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={explainBusy} onClick={() => { setExplainOpen(false); setExplainError(""); setExplainResult(null); }}>Close</Button>
                      <span className="text-[11px] text-muted">Your rating above does not depend on this.</span>
                    </div>
                    {explainResult && (
                      <div className="mt-4 rounded-xl border border-line bg-paper/70 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-bold text-ink">Coach feedback</p>
                          {explainMock && <Pill tone="lemon">Mock AI</Pill>}
                        </div>
                        <p className="mt-1.5 text-sm font-semibold leading-relaxed text-ink">{explainResult.summary}</p>
                        {explainResult.strengths.length > 0 && (
                          <div className="mt-3">
                            <p className="section-label mb-1.5">What worked</p>
                            <ul className="space-y-1.5">
                              {explainResult.strengths.map((item, index) => (
                                <li key={index} className="flex items-start gap-2 text-xs leading-relaxed text-ink"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {explainResult.gaps.length > 0 && (
                          <div className="mt-3">
                            <p className="section-label mb-1.5">Gaps to fill</p>
                            <ul className="space-y-2">
                              {explainResult.gaps.map((gap, index) => (
                                <li key={index} className="rounded-lg border border-lemon/60 bg-lemon/30 px-3 py-2 text-xs leading-relaxed text-ink">
                                  <span className="block font-bold">{gap.gap}</span>
                                  <span className="mt-0.5 block">{gap.correction}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {explainResult.followUp && (
                          <p className="mt-3 rounded-lg bg-primary/[0.06] px-3 py-2 text-xs leading-relaxed text-ink"><strong className="font-semibold">Try next:</strong> {explainResult.followUp}</p>
                        )}
                        <p className="mt-2 text-[11px] leading-relaxed text-muted">This compares your words with the card’s answer. It is practice feedback, not a course grade.</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Card>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" aria-hidden="true" /> Session time {formatClock(elapsedSec || Math.max(0, Math.round((Date.now() - startedAtRef.current) / 1000)))}</span>
        <span>{card.reps ? `${card.reps} review${card.reps === 1 ? "" : "s"} so far · ${card.lapses ?? 0} lapse${(card.lapses ?? 0) === 1 ? "" : "s"}` : "First time seeing this card"}</span>
      </div>
    </div>
  );
}

/* ========================= RATING BUTTON ============================ */

function RatingButton({
  tone, label, hint, hotkey, onClick, disabled,
}: {
  tone: "coral" | "warning" | "primary" | "success";
  label: string;
  hint: string;
  hotkey: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const tones: Record<string, string> = {
    coral: "border-coral/45 bg-coral/10 hover:bg-coral/20 focus-visible:ring-coral/40",
    warning: "border-warning/45 bg-warning/10 hover:bg-warning/20 focus-visible:ring-warning/40",
    primary: "border-primary/40 bg-primary/10 hover:bg-primary/20 focus-visible:ring-primary/40",
    success: "border-success/40 bg-success/10 hover:bg-success/20 focus-visible:ring-success/40",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex min-h-[64px] flex-col items-start justify-center gap-1 rounded-2xl border-2 px-4 py-3 text-left transition active:translate-y-px focus:outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50",
        tones[tone],
      )}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-sm font-bold text-ink">{label}</span>
        <span className="kbd !bg-surface/80" aria-hidden="true">{hotkey}</span>
      </span>
      <span className="text-[11px] font-medium leading-snug text-muted">{hint}</span>
    </button>
  );
}
