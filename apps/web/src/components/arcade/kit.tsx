import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, CheckCircle2, Clock, Heart, Layers, Star, X } from "lucide-react";
import {
  comboMultiplier, paceConfig, type ArcadeCard, type ArcadeSettings, type GameId,
} from "../../lib/arcade";
import { cn } from "../../lib/utils";

/* ------------------------------ Types ------------------------------- */

export interface GameDetail {
  label: string;
  value: string | number;
}

export interface GameOutcome {
  score: number;
  correct: number;
  total: number;
  won: boolean;
  title?: string;
  details?: GameDetail[];
}

export interface GameResultInput extends GameOutcome {
  game: GameId;
  durationMs: number;
}

export type GameFinish = (outcome: GameOutcome) => void;

export interface ArcadeGameProps {
  cards: ArcadeCard[];
  deckId: string | null;
  deckTitle: string;
  fun: ArcadeSettings;
  reduceMotion: boolean;
  limit: number;
  onFinish: GameFinish;
}

/** Guard a round's finish callback so a game reports its result only once. */
export function useGameFinish(onFinish: GameFinish): GameFinish {
  const doneRef = useRef(false);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  // Keep the callback stable so re-renders in a parent do not restart game effects.
  return useCallback((outcome: GameOutcome) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onFinishRef.current(outcome);
  }, []);
}

/** Per-question countdown that pauses while feedback is open and resets on a new key. */
export function useCountdown(seconds: number, active: boolean, onExpire: () => void, resetKey: string | number) {
  const totalMs = seconds > 0 ? seconds * 1000 : 0;
  const [remainingMs, setRemainingMs] = useState(totalMs);
  const remainingRef = useRef(totalMs);
  const expireRef = useRef(onExpire);
  expireRef.current = onExpire;

  useEffect(() => {
    remainingRef.current = totalMs;
    setRemainingMs(totalMs);
  }, [totalMs, resetKey]);

  useEffect(() => {
    if (totalMs <= 0 || !active) return;
    let expired = false;
    const deadline = Date.now() + Math.max(0, remainingRef.current);
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      remainingRef.current = left;
      setRemainingMs(left);
      if (left <= 0 && !expired) {
        expired = true;
        window.clearInterval(id);
        expireRef.current();
      }
    };
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [totalMs, active, resetKey]);

  return {
    remainingMs: totalMs > 0 ? remainingMs : 0,
    secondsLeft: totalMs > 0 ? Math.ceil(remainingMs / 1000) : 0,
    fraction: totalMs > 0 ? remainingMs / totalMs : 1,
  };
}

/* ------------------------------ Pieces ------------------------------ */

export function Hearts({ hearts, max }: { hearts: number; max: number }) {
  return (
    <span className="inline-flex items-center gap-0.5 rounded-full border border-line bg-surface px-2.5 py-1" role="img" aria-label={`${Math.max(0, hearts)} of ${max} hearts left`}>
      {Array.from({ length: max }).map((_, index) => (
        <Heart
          key={index}
          className={cn("h-3.5 w-3.5", index < hearts ? "fill-coral text-coral" : "text-ink/20")}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

export function GameHud({
  label,
  progress,
  score,
  combo = 0,
  hearts,
  maxHearts,
  showTimer,
  secondsLeft = 0,
  timeFraction = 1,
}: {
  label: string;
  progress?: number;
  score?: number;
  combo?: number;
  hearts?: number;
  maxHearts?: number;
  showTimer?: boolean;
  secondsLeft?: number;
  timeFraction?: number;
}) {
  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">{label}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          {typeof score === "number" && (
            <span className="chip tabular-nums">
              <Star className="h-3.5 w-3.5 text-warning" aria-hidden="true" /> {score.toLocaleString("en-US")} pts
            </span>
          )}
          {comboMultiplier(combo) > 1 && <span className="chip-lemon tabular-nums">Combo ×{comboMultiplier(combo)}</span>}
          {showTimer && (
            <span className={cn("chip tabular-nums", secondsLeft <= 3 && "!border-danger/40 !bg-danger/10 !text-danger")} aria-label={`${secondsLeft} seconds left`}>
              <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {secondsLeft}s
            </span>
          )}
          {hearts !== undefined && maxHearts !== undefined && <Hearts hearts={hearts} max={maxHearts} />}
        </div>
      </div>
      {typeof progress === "number" && (
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink/10" aria-hidden="true">
          <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }} />
        </div>
      )}
      {showTimer && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink/10" aria-hidden="true">
          <div
            className={cn("h-full rounded-full transition-[width] duration-100", secondsLeft <= 3 ? "bg-danger" : "bg-lemon")}
            style={{ width: `${Math.min(100, Math.max(0, timeFraction * 100))}%` }}
          />
        </div>
      )}
    </div>
  );
}

export function PromptCard({
  kicker,
  children,
  className,
}: {
  kicker?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-2xl border border-line bg-paper/60 p-4 sm:p-5", className)}>
      {kicker && <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-muted">{kicker}</p>}
      <div className="max-h-60 overflow-y-auto text-[17px] font-semibold leading-relaxed text-ink sm:text-lg">{children}</div>
    </div>
  );
}

export type OptionState = "idle" | "correct" | "wrong" | "dim";

export function OptionButton({
  option,
  index,
  state = "idle",
  disabled,
  onClick,
}: {
  option: string;
  index: number;
  state?: OptionState;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const letter = String.fromCharCode(65 + index);
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex w-full items-start gap-3 rounded-2xl border-2 px-4 py-3.5 text-left text-sm font-semibold leading-snug transition",
        state === "idle" && "border-line bg-raised text-ink hover:-translate-y-0.5 hover:border-primary/50 hover:bg-primary/[0.04]",
        state === "correct" && "border-success bg-success/10 text-ink",
        state === "wrong" && "border-danger bg-danger/10 text-ink",
        state === "dim" && "border-line bg-raised text-ink/50 opacity-70",
        disabled && "cursor-default",
      )}
    >
      <span
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold",
          state === "correct" ? "bg-success text-white" : state === "wrong" ? "bg-danger text-white" : "bg-ink/[0.07] text-muted",
        )}
        aria-hidden="true"
      >
        {state === "correct" ? <Check className="h-4 w-4" /> : state === "wrong" ? <X className="h-4 w-4" /> : letter}
      </span>
      <span className="min-w-0 flex-1 break-words">{option}</span>
      {state === "correct" && <span className="sr-only">Correct answer</span>}
      {state === "wrong" && <span className="sr-only">Your answer, not correct</span>}
    </button>
  );
}

export function FeedbackBar({
  tone,
  title,
  detail,
  actionLabel,
  onAction,
  className,
}: {
  tone: "correct" | "wrong" | "info";
  title: React.ReactNode;
  detail?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}) {
  const palette =
    tone === "correct"
      ? "border-success/30 bg-success/[0.08]"
      : tone === "wrong"
        ? "border-danger/30 bg-danger/[0.07]"
        : "border-primary/25 bg-primary/[0.05]";
  return (
    <div className={cn("mt-4 flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between", palette, className)} role="status" aria-live="polite">
      <div className="flex min-w-0 items-start gap-2.5">
        {tone === "correct" ? (
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
        ) : tone === "wrong" ? (
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
        ) : (
          <Star className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        )}
        <div className="min-w-0">
          <p className="text-sm font-bold leading-snug text-ink">{title}</p>
          {detail && <div className="mt-1 text-xs leading-relaxed text-muted">{detail}</div>}
        </div>
      </div>
      {actionLabel && onAction && (
        <button type="button" onClick={onAction} className="btn-primary btn-sm shrink-0 self-start sm:self-center">
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function GameUnavailable({ title, message }: { title: string; message: string }) {
  return (
    <div className="flex flex-col items-center px-2 py-8 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-lemon text-[#12151f]">
        <Layers className="h-7 w-7" aria-hidden="true" />
      </span>
      <h2 className="mt-4 font-display text-3xl leading-none text-ink">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">{message}</p>
    </div>
  );
}

/** Small helper for a consistent round footer in games that use Next buttons. */
export function nextActionLabel(isLast: boolean, hearts: number): string {
  if (hearts <= 0 || isLast) return "See results";
  return "Next";
}

/** Convenience for games: read paced hearts and seconds once. */
export function gamePace(fun: ArcadeSettings) {
  return paceConfig(fun.pace, fun.timer);
}
