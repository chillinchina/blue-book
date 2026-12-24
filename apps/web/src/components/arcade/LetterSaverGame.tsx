import React, { useEffect, useMemo, useState } from "react";
import { Lightbulb } from "lucide-react";
import { avatarById, buildLetterPuzzles, paceConfig } from "../../lib/arcade";
import { playGameTone } from "./effects";
import { FeedbackBar, GameHud, GameUnavailable, PromptCard, useGameFinish, type ArcadeGameProps } from "./kit";
import { cn } from "../../lib/utils";

const KEY_ROWS = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];

export function LetterSaverGame({ cards, fun, limit, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const maxWrong = pace.wrongAllowance;
  const puzzleCount = Math.min(5, Math.max(1, limit));
  const puzzles = useMemo(() => buildLetterPuzzles(cards, puzzleCount), [cards, puzzleCount]);
  const finish = useGameFinish(onFinish);
  const avatar = avatarById(fun.avatar);

  const [index, setIndex] = useState(0);
  const [guessed, setGuessed] = useState<Set<string>>(new Set());
  const [wrong, setWrong] = useState<Set<string>>(new Set());
  const [hearts, setHearts] = useState(maxWrong);
  const [phase, setPhase] = useState<"guessing" | "solved" | "gameover">("guessing");
  const [solvedCount, setSolvedCount] = useState(0);
  const [score, setScore] = useState(0);
  const [hintShown, setHintShown] = useState(false);
  const [notice, setNotice] = useState("");

  const puzzle = puzzles[index];
  const answerLetters = useMemo(
    () => (puzzle ? [...new Set(puzzle.answer.toUpperCase().replace(/[^A-Z]/g, "").split(""))] : []),
    [puzzle],
  );

  function guess(raw: string) {
    if (!puzzle || phase !== "guessing") return;
    const letter = raw.toUpperCase();
    if (!/^[A-Z]$/.test(letter) || guessed.has(letter) || wrong.has(letter)) return;
    const upperAnswer = puzzle.answer.toUpperCase();
    if (upperAnswer.includes(letter)) {
      const nextGuessed = new Set(guessed);
      nextGuessed.add(letter);
      setGuessed(nextGuessed);
      const solved = answerLetters.every((item) => nextGuessed.has(item));
      if (solved) {
        playGameTone("correct", fun.sound);
        setSolvedCount((count) => count + 1);
        setScore((current) => current + Math.round((120 + hearts * 15) * pace.scoreMultiplier));
        setPhase("solved");
        setNotice(`Yes! “${letter}” is in the word.`);
      } else {
        playGameTone("click", fun.sound);
        setNotice(`Yes! “${letter}” is in the word.`);
      }
    } else {
      const nextWrong = new Set(wrong);
      nextWrong.add(letter);
      setWrong(nextWrong);
      const nextHearts = Math.max(0, hearts - 1);
      setHearts(nextHearts);
      playGameTone("wrong", fun.sound);
      if (nextHearts <= 0) {
        setPhase("gameover");
        setNotice("Out of hearts!");
      } else {
        setNotice(`No “${letter}”. ${nextHearts} heart${nextHearts === 1 ? "" : "s"} left.`);
      }
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const letter = event.key.toUpperCase();
      if (/^[A-Z]$/.test(letter)) guess(letter);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function next() {
    if (!puzzle) return;
    if (phase === "gameover") {
      finish({
        score,
        correct: solvedCount,
        total: index + 1,
        won: false,
        title: "So close!",
        details: [
          { label: "Words solved", value: `${solvedCount} of ${index + 1} attempted` },
          { label: "Hearts left", value: 0 },
        ],
      });
      return;
    }
    const isLast = index + 1 >= puzzles.length;
    if (isLast) {
      finish({
        score,
        correct: solvedCount,
        total: puzzles.length,
        won: true,
        title: "You saved every word!",
        details: [
          { label: "Words solved", value: `${solvedCount} of ${puzzles.length}` },
          { label: "Hearts left", value: hearts },
        ],
      });
      return;
    }
    setIndex((value) => value + 1);
    setGuessed(new Set());
    setWrong(new Set());
    setPhase("guessing");
    setHintShown(false);
    setNotice("");
  }

  if (puzzles.length === 0 || !puzzle) {
    return <GameUnavailable title="Letter Saver needs a short term" message="This deck has no short terms (3 to 16 letters) for letter guessing. Try another game, or add a card with a short answer." />;
  }

  const revealed = phase !== "guessing";
  const lettersInWord = puzzle.answer.replace(/[^A-Za-z]/g, "").length;
  const wordCount = puzzle.answer.split(/\s+/).filter(Boolean).length;
  const mascotMessage =
    phase === "solved"
      ? "You saved it! Great guessing."
      : phase === "gameover"
        ? "So close. We will get the next one!"
        : hearts <= 2
          ? "Careful! Only a few hearts left."
          : "Guess a letter to help me out!";

  return (
    <div>
      <GameHud
        label={`Word ${index + 1} of ${puzzles.length}`}
        progress={(index + (phase === "guessing" ? 0 : 1)) / puzzles.length}
        score={score}
        hearts={hearts}
        maxHearts={maxWrong}
      />

      <div className="mb-4 flex flex-col items-center gap-3 rounded-2xl border border-line bg-paper/60 p-4 text-center sm:flex-row sm:text-left">
        <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-surface text-4xl shadow-soft" role="img" aria-label={`${avatar.label} buddy`}>
          {avatar.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">{avatar.label} needs a rescue</p>
          <p className="mt-0.5 text-sm font-semibold leading-snug text-ink">{mascotMessage}</p>
          <p className="mt-1 text-xs text-muted">{hearts} wrong guess{hearts === 1 ? "" : "es"} left.</p>
        </div>
      </div>

      <PromptCard kicker="Clue">{puzzle.clue}</PromptCard>

      <div
        className="mt-4 flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-primary/30 bg-primary/[0.045] px-3 py-4 sm:gap-2"
        aria-live="polite"
        aria-label={revealed ? `Word: ${puzzle.answer}` : `Word with ${lettersInWord} letters in ${wordCount} word${wordCount === 1 ? "" : "s"}`}
      >
        {[...puzzle.answer].map((char, charIndex) => {
          if (char === " ") return <span key={charIndex} className="w-3 sm:w-4" aria-hidden="true" />;
          if (!/[A-Za-z]/.test(char)) {
            return (
              <span key={charIndex} className="font-display text-2xl text-muted sm:text-3xl" aria-hidden="true">
                {char}
              </span>
            );
          }
          const show = revealed || guessed.has(char.toUpperCase());
          return (
            <span
              key={charIndex}
              aria-hidden="true"
              className={cn(
                "flex h-11 w-8 items-center justify-center rounded-xl border-b-4 font-display text-2xl uppercase leading-none transition sm:h-12 sm:w-9 sm:text-3xl",
                show ? "border-primary/50 bg-surface text-ink shadow-soft" : "border-line bg-surface/70 text-transparent",
              )}
            >
              {show ? char.toUpperCase() : "·"}
            </span>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        {!hintShown ? (
          <button type="button" className="btn-secondary btn-sm" onClick={() => setHintShown(true)} disabled={phase !== "guessing"}>
            <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" /> Hint
          </button>
        ) : (
          <p className="rounded-xl border border-lemon bg-lemon/20 px-3 py-1.5 text-xs font-semibold text-ink">Hint: {puzzle.hint}</p>
        )}
        <span className="text-xs text-muted">{wrong.size} wrong letter{wrong.size === 1 ? "" : "s"} tried</span>
      </div>

      {notice && phase === "guessing" && (
        <p className="mt-2 text-center text-xs font-semibold text-muted" role="status" aria-live="polite">{notice}</p>
      )}

      {phase === "guessing" && (
        <div className="mt-4 space-y-1.5" role="group" aria-label="Letter keyboard">
          {KEY_ROWS.map((row) => (
            <div key={row} className="flex justify-center gap-1 sm:gap-1.5">
              {row.split("").map((letter) => {
                const isCorrect = guessed.has(letter);
                const isWrong = wrong.has(letter);
                return (
                  <button
                    key={letter}
                    type="button"
                    onClick={() => guess(letter)}
                    disabled={isCorrect || isWrong}
                    aria-label={`Guess letter ${letter}${isCorrect ? ", correct" : isWrong ? ", already tried" : ""}`}
                    className={cn(
                      "flex h-10 flex-1 max-w-[44px] items-center justify-center rounded-xl border-2 text-sm font-bold transition sm:h-11",
                      isCorrect && "border-success/50 bg-success/15 text-success",
                      isWrong && "border-line bg-paper text-muted/50 line-through",
                      !isCorrect && !isWrong && "border-line bg-raised text-ink hover:-translate-y-0.5 hover:border-primary/50 hover:bg-primary/[0.04]",
                      (isCorrect || isWrong) && "cursor-default",
                    )}
                  >
                    {letter}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {phase === "solved" && (
        <FeedbackBar
          tone="correct"
          title="Word solved!"
          detail={<>The word was <strong className="font-semibold text-ink">{puzzle.answer}</strong>. {hearts} heart{hearts === 1 ? "" : "s"} still safe.</>}
          actionLabel={index + 1 >= puzzles.length ? "See results" : "Next word"}
          onAction={next}
        />
      )}
      {phase === "gameover" && (
        <FeedbackBar
          tone="wrong"
          title="Out of hearts!"
          detail={<>The word was <strong className="font-semibold text-ink">{puzzle.answer}</strong>. You solved {solvedCount} word{solvedCount === 1 ? "" : "s"} before this one.</>}
          actionLabel="See results"
          onAction={next}
        />
      )}
    </div>
  );
}
