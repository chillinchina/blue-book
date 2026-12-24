import React, { useMemo, useRef, useState } from "react";
import { Check, Lightbulb, SkipForward, X } from "lucide-react";
import {
  buildMcQuestions, buildScrambleQuestions, buildTrueFalseQuestions, buildTypedQuestions, checkTypedAnswer,
  comboMultiplier, paceConfig, questionPoints, toStudyItems,
} from "../../lib/arcade";
import { playGameTone } from "./effects";
import {
  FeedbackBar, GameHud, GameUnavailable, OptionButton, PromptCard, nextActionLabel, useCountdown, useGameFinish,
  type ArcadeGameProps, type OptionState,
} from "./kit";
import { cn } from "../../lib/utils";

/* ============================== QUIZ RUSH ============================ */

export function QuizRushGame({ cards, fun, limit, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const items = useMemo(() => toStudyItems(cards, fun.direction), [cards, fun.direction]);
  const questions = useMemo(() => buildMcQuestions(items, limit, 4), [items, limit]);
  const finish = useGameFinish(onFinish);

  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [hearts, setHearts] = useState(pace.hearts);

  const q = questions[index];
  const timer = useCountdown(pace.seconds, !locked && Boolean(q), () => choose(-1), index);

  function choose(choice: number) {
    if (locked || !q) return;
    const isCorrect = choice === q.correctIndex;
    const nextCombo = isCorrect ? combo + 1 : 0;
    setSelected(choice);
    setLocked(true);
    playGameTone(isCorrect ? "correct" : "wrong", fun.sound);
    if (isCorrect) {
      const points = questionPoints({ base: 100, timeFraction: timer.fraction, comboAfter: nextCombo, scoreMultiplier: pace.scoreMultiplier });
      setScore((value) => value + points);
      setCombo(nextCombo);
      setBestCombo((value) => Math.max(value, nextCombo));
      setCorrect((value) => value + 1);
    } else {
      setCombo(0);
      setHearts((value) => Math.max(0, value - 1));
    }
  }

  function next() {
    if (!q) return;
    const isLast = index + 1 >= questions.length;
    if (hearts <= 0 || isLast) {
      const answered = index + 1;
      finish({
        score,
        correct,
        total: answered,
        won: hearts > 0,
        title: hearts > 0 ? "Quiz Rush cleared!" : "Out of hearts!",
        details: [{ label: "Best combo", value: `×${comboMultiplier(bestCombo)}` }],
      });
      return;
    }
    setIndex((value) => value + 1);
    setSelected(null);
    setLocked(false);
  }

  if (questions.length === 0) {
    return <GameUnavailable title="Quiz Rush needs a pair" message="This deck needs at least two cards with different answers. Try another deck or add a card." />;
  }

  const optionState = (optionIndex: number): OptionState => {
    if (!locked) return "idle";
    if (optionIndex === q.correctIndex) return "correct";
    if (optionIndex === selected) return "wrong";
    return "dim";
  };
  const isCorrect = selected === q.correctIndex;

  return (
    <div>
      <GameHud
        label={`Question ${index + 1} of ${questions.length}`}
        progress={(index + (locked ? 1 : 0)) / questions.length}
        score={score}
        combo={combo}
        hearts={hearts}
        maxHearts={pace.hearts}
        showTimer={pace.seconds > 0}
        secondsLeft={timer.secondsLeft}
        timeFraction={timer.fraction}
      />
      <PromptCard kicker="Question">{q.item.question}</PromptCard>
      <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
        {q.options.map((option, optionIndex) => (
          <OptionButton
            key={`${index}-${optionIndex}`}
            option={option}
            index={optionIndex}
            state={optionState(optionIndex)}
            disabled={locked}
            onClick={() => choose(optionIndex)}
          />
        ))}
      </div>
      {locked && (
        <FeedbackBar
          tone={isCorrect ? "correct" : "wrong"}
          title={isCorrect ? "Correct!" : selected === -1 ? "Time's up!" : "Not quite."}
          detail={
            isCorrect ? (
              q.item.note || "Nice. Keep the combo going."
            ) : (
              <>The answer is <strong className="font-semibold text-ink">{q.options[q.correctIndex]}</strong>.{q.item.note ? ` ${q.item.note}` : ""}</>
            )
          }
          actionLabel={nextActionLabel(index + 1 >= questions.length, hearts)}
          onAction={next}
        />
      )}
    </div>
  );
}

/* ============================== TYPE BLITZ ========================== */

export function TypeBlitzGame({ cards, fun, limit, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const questions = useMemo(() => buildTypedQuestions(cards, limit, Math.random, fun.direction), [cards, limit, fun.direction]);
  const finish = useGameFinish(onFinish);
  const inputRef = useRef<HTMLInputElement>(null);

  const [index, setIndex] = useState(0);
  const [value, setValue] = useState("");
  const [phase, setPhase] = useState<"answering" | "feedback">("answering");
  const [lastCorrect, setLastCorrect] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [hintShown, setHintShown] = useState(false);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [hearts, setHearts] = useState(pace.hearts);

  const q = questions[index];
  const timer = useCountdown(pace.seconds, phase === "answering" && Boolean(q), () => submit(true, false), index);

  function submit(didTimeout = false, didSkip = false) {
    if (phase !== "answering" || !q) return;
    const isCorrect = !didTimeout && !didSkip && checkTypedAnswer(value, q.accepted);
    const nextCombo = isCorrect ? combo + 1 : 0;
    setPhase("feedback");
    setLastCorrect(isCorrect);
    setTimedOut(didTimeout);
    setSkipped(didSkip);
    setValue((current) => current.trim());
    playGameTone(isCorrect ? "correct" : "wrong", fun.sound);
    if (isCorrect) {
      const points = questionPoints({
        base: 120,
        timeFraction: timer.fraction,
        comboAfter: nextCombo,
        scoreMultiplier: pace.scoreMultiplier,
        penalty: hintShown ? 20 : 0,
      });
      setScore((current) => current + points);
      setCombo(nextCombo);
      setBestCombo((current) => Math.max(current, nextCombo));
      setCorrect((current) => current + 1);
    } else {
      setCombo(0);
      setHearts((current) => Math.max(0, current - 1));
    }
  }

  function next() {
    if (!q) return;
    const isLast = index + 1 >= questions.length;
    if (hearts <= 0 || isLast) {
      const answered = index + 1;
      finish({
        score,
        correct,
        total: answered,
        won: hearts > 0,
        title: hearts > 0 ? "Typed like a pro!" : "Out of hearts!",
        details: [
          { label: "Best combo", value: `×${comboMultiplier(bestCombo)}` },
          { label: "Hints used", value: hintsUsed },
        ],
      });
      return;
    }
    setIndex((current) => current + 1);
    setValue("");
    setPhase("answering");
    setHintShown(false);
    setTimedOut(false);
    setSkipped(false);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }

  if (questions.length === 0) {
    return <GameUnavailable title="Type Blitz needs a short answer" message="This deck's answers are too long to type. Try another game, or add a card with a short term as its answer." />;
  }

  return (
    <div>
      <GameHud
        label={`Question ${index + 1} of ${questions.length}`}
        progress={(index + (phase === "feedback" ? 1 : 0)) / questions.length}
        score={score}
        combo={combo}
        hearts={hearts}
        maxHearts={pace.hearts}
        showTimer={pace.seconds > 0}
        secondsLeft={timer.secondsLeft}
        timeFraction={timer.fraction}
      />
      <PromptCard kicker="Clue">{q.prompt}</PromptCard>

      <form
        className="mt-4 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (phase === "answering") submit(false, false);
          else next();
        }}
      >
        <label htmlFor="type-blitz-answer" className="sr-only">Your answer</label>
        <input
          ref={inputRef}
          id="type-blitz-answer"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          disabled={phase === "feedback"}
          autoFocus
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Type your answer…"
          className="input text-base"
        />
        {hintShown && (
          <p className="flex items-start gap-2 rounded-xl border border-lemon bg-lemon/20 px-3.5 py-2.5 text-sm font-semibold text-ink">
            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" /> Hint: {q.hint}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {phase === "answering" ? (
            <>
              <button type="submit" className="btn-primary" disabled={!value.trim()}>Check answer</button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => { setHintShown(true); setHintsUsed((count) => count + 1); }}
                disabled={hintShown}
              >
                <Lightbulb className="h-4 w-4" aria-hidden="true" /> {hintShown ? "Hint shown" : "Hint"}
              </button>
              <button type="button" className="btn-ghost" onClick={() => submit(false, true)}>
                <SkipForward className="h-4 w-4" aria-hidden="true" /> I don't know
              </button>
            </>
          ) : (
            <span className="text-xs text-muted">Use Next to keep going.</span>
          )}
        </div>
      </form>

      {phase === "feedback" && (
        <FeedbackBar
          tone={lastCorrect ? "correct" : "wrong"}
          title={lastCorrect ? "Correct!" : timedOut ? "Time's up!" : skipped ? "No problem — here is the answer." : "Not quite."}
          detail={
            lastCorrect ? (
              <>Your answer: <strong className="font-semibold text-ink">{value.trim() || q.answer}</strong>.</>
            ) : (
              <>The answer is <strong className="font-semibold text-ink">{q.answer}</strong>.{value.trim() ? ` You wrote “${value.trim()}”.` : ""}</>
            )
          }
          actionLabel={nextActionLabel(index + 1 >= questions.length, hearts)}
          onAction={next}
        />
      )}
    </div>
  );
}

/* ============================== TRUE OR FALSE ======================= */

export function TrueFalseGame({ cards, fun, limit, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const items = useMemo(() => toStudyItems(cards, fun.direction), [cards, fun.direction]);
  const questions = useMemo(() => buildTrueFalseQuestions(items, limit), [items, limit]);
  const finish = useGameFinish(onFinish);

  const [index, setIndex] = useState(0);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [locked, setLocked] = useState(false);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [hearts, setHearts] = useState(pace.hearts);

  const q = questions[index];
  const timer = useCountdown(pace.seconds, !locked && Boolean(q), () => choose(null), index);

  function choose(value: boolean | null) {
    if (locked || !q) return;
    const isCorrect = value !== null && value === q.isTrue;
    const nextCombo = isCorrect ? combo + 1 : 0;
    setChoice(value);
    setLocked(true);
    playGameTone(isCorrect ? "correct" : "wrong", fun.sound);
    if (isCorrect) {
      const points = questionPoints({ base: 100, timeFraction: timer.fraction, comboAfter: nextCombo, scoreMultiplier: pace.scoreMultiplier });
      setScore((current) => current + points);
      setCombo(nextCombo);
      setBestCombo((current) => Math.max(current, nextCombo));
      setCorrect((current) => current + 1);
    } else {
      setCombo(0);
      setHearts((current) => Math.max(0, current - 1));
    }
  }

  function next() {
    if (!q) return;
    const isLast = index + 1 >= questions.length;
    if (hearts <= 0 || isLast) {
      const answered = index + 1;
      finish({
        score,
        correct,
        total: answered,
        won: hearts > 0,
        title: hearts > 0 ? "Sharp eye!" : "Out of hearts!",
        details: [{ label: "Best combo", value: `×${comboMultiplier(bestCombo)}` }],
      });
      return;
    }
    setIndex((current) => current + 1);
    setChoice(null);
    setLocked(false);
  }

  if (questions.length === 0) {
    return <GameUnavailable title="True or False needs two answers" message="This deck needs at least two cards with different answers so the game can mix in a clever fake." />;
  }

  const isCorrect = choice !== null && choice === q.isTrue;
  const trueState = locked ? (q.isTrue ? "correct" : choice === true ? "wrong" : "dim") : "idle";
  const falseState = locked ? (!q.isTrue ? "correct" : choice === false ? "wrong" : "dim") : "idle";
  const truthButton = (label: string, value: boolean, state: OptionState) => {
    const Icon = value ? Check : X;
    return (
      <button
        type="button"
        onClick={() => choose(value)}
        disabled={locked}
        className={cn(
          "flex min-h-[76px] flex-1 flex-col items-center justify-center gap-1.5 rounded-2xl border-2 px-4 py-3 text-base font-bold transition",
          state === "idle" && "border-line bg-raised text-ink hover:-translate-y-0.5 hover:border-primary/50 hover:bg-primary/[0.04]",
          state === "correct" && "border-success bg-success/10 text-success",
          state === "wrong" && "border-danger bg-danger/10 text-danger",
          state === "dim" && "border-line bg-raised text-ink/45 opacity-70",
          locked && "cursor-default",
        )}
      >
        <Icon className="h-6 w-6" aria-hidden="true" />
        {label}
        {state === "correct" && <span className="sr-only">Correct choice</span>}
      </button>
    );
  };

  return (
    <div>
      <GameHud
        label={`Statement ${index + 1} of ${questions.length}`}
        progress={(index + (locked ? 1 : 0)) / questions.length}
        score={score}
        combo={combo}
        hearts={hearts}
        maxHearts={pace.hearts}
        showTimer={pace.seconds > 0}
        secondsLeft={timer.secondsLeft}
        timeFraction={timer.fraction}
      />
      <PromptCard kicker="Card">{q.item.question}</PromptCard>
      <div className="mt-3 rounded-2xl border-2 border-dashed border-line bg-surface px-4 py-4 text-center">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Proposed answer</p>
        <p className="mt-1 break-words text-lg font-bold leading-snug text-ink sm:text-xl">{q.proposed}</p>
      </div>
      <p className="mt-4 text-center text-xs font-semibold text-muted">Does this answer match the card?</p>
      <div className="mt-2 flex gap-3">
        {truthButton("True", true, trueState)}
        {truthButton("False", false, falseState)}
      </div>
      {locked && (
        <FeedbackBar
          tone={isCorrect ? "correct" : "wrong"}
          title={choice === null ? "Time's up!" : isCorrect ? "Correct!" : "Not quite."}
          detail={
            isCorrect ? (
              q.isTrue ? <>Yes — “{q.item.answer}” is the answer for this card.</> : <>You spotted the swap. “{q.proposed}” belongs to another card.</>
            ) : (
              <>The answer for this card is <strong className="font-semibold text-ink">{q.item.answer}</strong>.</>
            )
          }
          actionLabel={nextActionLabel(index + 1 >= questions.length, hearts)}
          onAction={next}
        />
      )}
    </div>
  );
}

/* ============================== WORD SCRAMBLE ======================= */

export function WordScrambleGame({ cards, fun, limit, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const questions = useMemo(() => buildScrambleQuestions(cards, limit), [cards, limit]);
  const finish = useGameFinish(onFinish);

  const [index, setIndex] = useState(0);
  const [value, setValue] = useState("");
  const [phase, setPhase] = useState<"answering" | "feedback">("answering");
  const [lastCorrect, setLastCorrect] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [hintShown, setHintShown] = useState(false);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [hearts, setHearts] = useState(pace.hearts);
  const inputRef = useRef<HTMLInputElement>(null);

  const q = questions[index];
  const timer = useCountdown(pace.seconds, phase === "answering" && Boolean(q), () => submit(true, false), index);

  function submit(didTimeout = false, didSkip = false) {
    if (phase !== "answering" || !q) return;
    const isCorrect = !didTimeout && !didSkip && checkTypedAnswer(value, q.accepted);
    const nextCombo = isCorrect ? combo + 1 : 0;
    setPhase("feedback");
    setLastCorrect(isCorrect);
    setTimedOut(didTimeout);
    setSkipped(didSkip);
    setValue((current) => current.trim());
    playGameTone(isCorrect ? "correct" : "wrong", fun.sound);
    if (isCorrect) {
      const points = questionPoints({
        base: 120,
        timeFraction: timer.fraction,
        comboAfter: nextCombo,
        scoreMultiplier: pace.scoreMultiplier,
        penalty: hintShown ? 25 : 0,
      });
      setScore((current) => current + points);
      setCombo(nextCombo);
      setBestCombo((current) => Math.max(current, nextCombo));
      setCorrect((current) => current + 1);
    } else {
      setCombo(0);
      setHearts((current) => Math.max(0, current - 1));
    }
  }

  function next() {
    if (!q) return;
    const isLast = index + 1 >= questions.length;
    if (hearts <= 0 || isLast) {
      const answered = index + 1;
      finish({
        score,
        correct,
        total: answered,
        won: hearts > 0,
        title: hearts > 0 ? "Unscrambled!" : "Out of hearts!",
        details: [
          { label: "Words solved", value: `${correct} of ${answered}` },
          { label: "Hints used", value: hintsUsed },
        ],
      });
      return;
    }
    setIndex((current) => current + 1);
    setValue("");
    setPhase("answering");
    setHintShown(false);
    setTimedOut(false);
    setSkipped(false);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }

  if (questions.length === 0) {
    return <GameUnavailable title="Word Scramble needs a short term" message="This deck has no short terms (3 to 28 letters) to scramble. Try another game, or add a card with a short answer." />;
  }

  return (
    <div>
      <GameHud
        label={`Word ${index + 1} of ${questions.length}`}
        progress={(index + (phase === "feedback" ? 1 : 0)) / questions.length}
        score={score}
        combo={combo}
        hearts={hearts}
        maxHearts={pace.hearts}
        showTimer={pace.seconds > 0}
        secondsLeft={timer.secondsLeft}
        timeFraction={timer.fraction}
      />
      <PromptCard kicker="Clue">{q.clue}</PromptCard>

      <div className="mt-4 rounded-2xl border-2 border-dashed border-primary/30 bg-primary/[0.045] px-4 py-5 text-center">
        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Unscramble</p>
        <p
          className="mt-1.5 break-words font-display text-3xl leading-tight tracking-[0.16em] text-ink sm:text-4xl"
          aria-label={`Scrambled letters: ${q.scrambled.split("").join(" ")}`}
        >
          {q.scrambled}
        </p>
      </div>

      <form
        className="mt-4 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (phase === "answering") submit(false, false);
          else next();
        }}
      >
        <label htmlFor="scramble-answer" className="sr-only">Your answer</label>
        <input
          ref={inputRef}
          id="scramble-answer"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          disabled={phase === "feedback"}
          autoFocus
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Type the word or phrase…"
          className="input text-base"
        />
        {hintShown && (
          <p className="flex items-start gap-2 rounded-xl border border-lemon bg-lemon/20 px-3.5 py-2.5 text-sm font-semibold text-ink">
            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" /> Hint: {q.hint}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {phase === "answering" ? (
            <>
              <button type="submit" className="btn-primary" disabled={!value.trim()}>Check answer</button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => { setHintShown(true); setHintsUsed((count) => count + 1); }}
                disabled={hintShown}
              >
                <Lightbulb className="h-4 w-4" aria-hidden="true" /> {hintShown ? "Hint shown" : "Hint"}
              </button>
              <button type="button" className="btn-ghost" onClick={() => submit(false, true)}>
                <SkipForward className="h-4 w-4" aria-hidden="true" /> I don't know
              </button>
            </>
          ) : (
            <span className="text-xs text-muted">Use Next to keep going.</span>
          )}
        </div>
      </form>

      {phase === "feedback" && (
        <FeedbackBar
          tone={lastCorrect ? "correct" : "wrong"}
          title={lastCorrect ? "Unscrambled!" : timedOut ? "Time's up!" : skipped ? "No problem — here is the answer." : "Not quite."}
          detail={
            <>The answer is <strong className="font-semibold text-ink">{q.target}</strong>.{lastCorrect ? " Great recall." : ""}</>
          }
          actionLabel={nextActionLabel(index + 1 >= questions.length, hearts)}
          onAction={next}
        />
      )}
    </div>
  );
}
