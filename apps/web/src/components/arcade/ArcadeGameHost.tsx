import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle, ArrowLeft, Crown, Grid, Keyboard, Layers, LayoutGrid, LifeBuoy, Loader2, RotateCcw, Scale, Shuffle,
  Swords, Trophy, Zap,
} from "lucide-react";
import {
  avatarById, gameMeta, paceConfig, stageById, type ArcadeCard, type ArcadeSettings, type GameId, type GameMeta,
} from "../../lib/arcade";
import { fireConfetti, playGameTone } from "./effects";
import type { ArcadeGameProps, GameOutcome, GameResultInput } from "./kit";
import { QuizRushGame, TypeBlitzGame, TrueFalseGame, WordScrambleGame } from "./QuizGames";
import { MatchManiaGame, TermBingoGame, TicTacToeGame } from "./BoardGames";
import { BossBattleGame, TowerStackGame } from "./BossGames";
import { LetterSaverGame } from "./LetterSaverGame";

export interface ArcadeSession {
  game: GameId;
  deckId: string | null;
  deckTitle: string;
  cards: ArcadeCard[];
}

export const GAME_ICONS: Record<GameId, React.ComponentType<{ className?: string }>> = {
  "quiz-rush": Zap,
  "type-blitz": Keyboard,
  "match-mania": LayoutGrid,
  "true-false": Scale,
  "boss-battle": Crown,
  "tower-stack": Layers,
  "tic-tac-toe": Swords,
  "term-bingo": Grid,
  "word-scramble": Shuffle,
  "letter-saver": LifeBuoy,
};

export const GAME_TONE_TILES: Record<GameMeta["tone"], string> = {
  primary: "bg-primary text-primary-ink",
  coral: "bg-coral/20 text-coral",
  lemon: "bg-lemon text-[#12151f]",
  mint: "bg-mint/60 text-ink",
  lilac: "bg-lilac/70 text-ink",
  sky: "bg-sky/70 text-ink",
};

const GAME_COMPONENTS: Record<GameId, React.ComponentType<ArcadeGameProps>> = {
  "quiz-rush": QuizRushGame,
  "type-blitz": TypeBlitzGame,
  "match-mania": MatchManiaGame,
  "true-false": TrueFalseGame,
  "boss-battle": BossBattleGame,
  "tower-stack": TowerStackGame,
  "tic-tac-toe": TicTacToeGame,
  "term-bingo": TermBingoGame,
  "word-scramble": WordScrambleGame,
  "letter-saver": LetterSaverGame,
};


interface HostProps {
  session: ArcadeSession;
  fun: ArcadeSettings;
  playerName: string;
  reduceMotion: boolean;
  limit: number;
  bestScore: number;
  onExit: () => void;
  onComplete: (result: GameResultInput, deckId: string | null) => Promise<{ xpAwarded: number; alreadyAwarded: boolean }>;
}

/** Runs one game round, then shows a shared result screen with score, best, and XP. */
export function ArcadeGameHost({ session, fun, playerName, reduceMotion, limit, bestScore, onExit, onComplete }: HostProps) {
  const meta = gameMeta(session.game);
  const stage = stageById(fun.stage);
  const avatar = avatarById(fun.avatar);
  const pace = paceConfig(fun.pace, fun.timer);
  const Icon = GAME_ICONS[session.game];
  const GameComponent = GAME_COMPONENTS[session.game];

  const [runKey, setRunKey] = useState(0);
  const [result, setResult] = useState<GameResultInput | null>(null);
  const [reward, setReward] = useState<{ status: "loading" | "done" | "error"; xpAwarded?: number; alreadyAwarded?: boolean }>({ status: "loading" });
  const [isNewBest, setIsNewBest] = useState(false);
  const resultRef = useRef<GameResultInput | null>(null);
  const startedAtRef = useRef(Date.now());
  const previousBestRef = useRef(bestScore);

  useEffect(() => {
    previousBestRef.current = Math.max(previousBestRef.current, bestScore);
  }, [bestScore]);

  const handleFinish = useCallback(
    (outcome: GameOutcome) => {
      if (resultRef.current) return;
      const full: GameResultInput = { ...outcome, game: session.game, durationMs: Math.max(500, Date.now() - startedAtRef.current) };
      resultRef.current = full;
      setResult(full);
      const newBest = full.score > previousBestRef.current;
      setIsNewBest(newBest);
      if ((full.won || newBest) && fun.confetti && !reduceMotion) fireConfetti(true, stage.colors);
      playGameTone(full.won ? "win" : "lose", fun.sound);
      setReward({ status: "loading" });
      Promise.resolve(onComplete(full, session.deckId))
        .then((reply) => setReward({ status: "done", xpAwarded: reply.xpAwarded, alreadyAwarded: reply.alreadyAwarded }))
        .catch(() => setReward({ status: "error" }));
    },
    [session.game, session.deckId, fun.confetti, fun.sound, reduceMotion, stage.colors, onComplete],
  );

  const replay = () => {
    previousBestRef.current = Math.max(previousBestRef.current, resultRef.current?.score ?? 0);
    resultRef.current = null;
    setResult(null);
    setReward({ status: "loading" });
    setIsNewBest(false);
    startedAtRef.current = Date.now();
    setRunKey((value) => value + 1);
  };

  const directionLabel = fun.direction === "forward" ? "front → back" : fun.direction === "reverse" ? "back → front" : "mixed";

  return (
    <div className="animate-fade-up">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onExit} className="btn-secondary btn-sm">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Arcade
        </button>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink">
          <span aria-hidden="true">{avatar.emoji}</span> {fun.playerName || playerName || "Player"} · {pace.label}
        </span>
      </div>

      <section className="relative overflow-hidden rounded-[2rem] p-3 text-white sm:p-6" style={{ backgroundImage: stage.bg }}>
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border-[28px] border-white/10" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-20 -left-16 h-48 w-48 rounded-full bg-white/5 blur-2xl" aria-hidden="true" />
        <div className="relative mx-auto max-w-3xl">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 px-1">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-white/10">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1 className="truncate font-display text-2xl leading-none sm:text-3xl">{meta.name}</h1>
                <p className="mt-0.5 truncate text-xs text-white/70">Playing with {session.deckTitle}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-white/85">
              <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1">{pace.label}{meta.timed ? ` · ${pace.seconds}s` : ""}</span>
              <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1">Direction: {directionLabel}</span>
            </div>
          </div>

          <div className="rounded-[1.5rem] bg-surface p-4 text-ink shadow-lift sm:p-6">
            {result ? (
              <ResultView
                result={result}
                meta={meta}
                deckTitle={session.deckTitle}
                stageBg={stage.bg}
                bestScore={bestScore}
                isNewBest={isNewBest}
                reward={reward}
                onReplay={replay}
                onExit={onExit}
              />
            ) : (
              <>
                <p className="mb-4 text-xs leading-relaxed text-muted">{meta.howTo}</p>
                <GameComponent
                  key={runKey}
                  cards={session.cards}
                  deckId={session.deckId}
                  deckTitle={session.deckTitle}
                  fun={fun}
                  reduceMotion={reduceMotion}
                  limit={limit}
                  onFinish={handleFinish}
                />
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function ResultView({
  result,
  meta,
  deckTitle,
  stageBg,
  bestScore,
  isNewBest,
  reward,
  onReplay,
  onExit,
}: {
  result: GameResultInput;
  meta: GameMeta;
  deckTitle: string;
  stageBg: string;
  bestScore: number;
  isNewBest: boolean;
  reward: { status: "loading" | "done" | "error"; xpAwarded?: number; alreadyAwarded?: boolean };
  onReplay: () => void;
  onExit: () => void;
}) {
  const accuracy = result.total > 0 ? Math.round((result.correct / result.total) * 100) : 0;
  const details = [{ label: "Correct", value: `${result.correct} of ${result.total} · ${accuracy}%` }, ...(result.details ?? [])];
  const seconds = Math.max(1, Math.round(result.durationMs / 1000));

  return (
    <div className="animate-pop-in text-center">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl" style={{ backgroundImage: stageBg }} aria-hidden="true">
        <span className="text-3xl">{result.won ? "🏆" : "✨"}</span>
      </div>
      <p className="mt-3 text-[11px] font-bold uppercase tracking-[0.16em] text-muted">{meta.name} · {deckTitle}</p>
      <h2 className="mt-1 font-display text-4xl leading-none text-ink sm:text-5xl">{result.title ?? (result.won ? "Brilliant round!" : "Round complete")}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
        {result.won ? "You beat the round. Your brain gets the credit too." : "Every round makes the next one easier. Try again when you are ready."}
      </p>

      <div className="mx-auto mt-5 max-w-md rounded-3xl border border-line bg-paper/60 p-5">
        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Score</p>
        <p className="mt-1 font-display text-6xl leading-none text-ink">{result.score.toLocaleString("en-US")}</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
          {isNewBest && (
            <span className="chip-lemon">
              <Trophy className="h-3.5 w-3.5" aria-hidden="true" /> New best score!
            </span>
          )}
          <span className="chip tabular-nums">Best: {Math.max(bestScore, result.score).toLocaleString("en-US")}</span>
          <span className="chip tabular-nums">{seconds}s</span>
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          {details.map((detail) => (
            <div key={detail.label} className="rounded-xl border border-line bg-surface px-3 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">{detail.label}</p>
              <p className="mt-0.5 text-sm font-bold text-ink">{detail.value}</p>
            </div>
          ))}
        </div>

        <div className="mt-4" role="status" aria-live="polite">
          {reward.status === "loading" && (
            <p className="inline-flex items-center gap-2 text-xs font-semibold text-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Saving XP…
            </p>
          )}
          {reward.status === "done" &&
            (reward.xpAwarded ? (
              <span className="chip-lemon">+{reward.xpAwarded} XP added</span>
            ) : reward.alreadyAwarded ? (
              <span className="text-xs font-semibold text-muted">Today's XP for this game is already claimed. Keep playing for a higher score.</span>
            ) : (
              <span className="text-xs font-semibold text-muted">Score saved.</span>
            ))}
          {reward.status === "error" && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-danger">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" /> Score saved, but XP could not be added right now.
            </span>
          )}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <button type="button" className="btn-primary" onClick={onReplay}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> Play again
        </button>
        <button type="button" className="btn-secondary" onClick={onExit}>
          <LayoutGrid className="h-4 w-4" aria-hidden="true" /> Pick another game
        </button>
      </div>
      <p className="mt-4 text-xs text-muted">The first completed round of each game with this deck each day earns up to 30 XP.</p>
    </div>
  );
}

