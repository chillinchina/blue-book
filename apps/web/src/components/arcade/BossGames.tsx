import React, { useMemo, useRef, useState } from "react";
import {
  avatarById, buildMcQuestions, comboMultiplier, hashString, paceConfig, questionPoints, toStudyItems,
} from "../../lib/arcade";
import { playGameTone } from "./effects";
import {
  FeedbackBar, GameHud, GameUnavailable, OptionButton, PromptCard, nextActionLabel, useCountdown, useGameFinish,
  type ArcadeGameProps, type OptionState,
} from "./kit";

/* ============================== BOSS BATTLE ========================= */

const BOSSES = [
  { name: "Procrastination Slime", emoji: "🐌", taunt: "Just five more minutes?" },
  { name: "Deadline Dragon", emoji: "🐉", taunt: "Your flashcards tremble!" },
  { name: "Distraction Blob", emoji: "👾", taunt: "Ooh, what is that notification?" },
  { name: "Midnight Squid", emoji: "🦑", taunt: "One more episode?" },
  { name: "Pop Quiz Robot", emoji: "🤖", taunt: "Surprise! Did you really study?" },
];

export function BossBattleGame({ cards, deckTitle, fun, limit, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const items = useMemo(() => toStudyItems(cards, fun.direction), [cards, fun.direction]);
  const questionCount = Math.max(10, Math.min(24, limit));
  const questions = useMemo(() => buildMcQuestions(items, questionCount, 4), [items, questionCount]);
  const finish = useGameFinish(onFinish);
  const avatar = avatarById(fun.avatar);
  const boss = useMemo(() => BOSSES[hashString(`${deckTitle}:${cards.length}`) % BOSSES.length] ?? BOSSES[0], [deckTitle, cards.length]);

  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [bossHp, setBossHp] = useState(100);
  const [hearts, setHearts] = useState(pace.hearts);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [locked, setLocked] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "correct" | "wrong"; title: string; detail: string } | null>(null);
  const statsRef = useRef({ correct: 0, wrong: 0 });

  const q = questions.length > 0 ? questions[index % questions.length] : undefined;
  const timer = useCountdown(pace.seconds, !locked && Boolean(q), () => choose(-1), attempt);

  function choose(choice: number) {
    if (locked || !q) return;
    const isCorrect = choice === q.correctIndex;
    setSelected(choice);
    setLocked(true);
    if (isCorrect) {
      statsRef.current.correct += 1;
      const nextCombo = combo + 1;
      const nextBest = Math.max(bestCombo, nextCombo);
      const paceBonus = fun.pace === "turbo" ? 4 : fun.pace === "normal" ? 2 : 0;
      const damage = 20 + paceBonus + Math.min(8, Math.floor(nextCombo / 2) * 2);
      const nextHp = Math.max(0, bossHp - damage);
      const points = questionPoints({ base: 100, timeFraction: timer.fraction, comboAfter: nextCombo, scoreMultiplier: pace.scoreMultiplier }) + damage * 2;
      const nextScore = score + points;
      setBossHp(nextHp);
      setScore(nextScore);
      setCombo(nextCombo);
      setBestCombo(nextBest);
      playGameTone("correct", fun.sound);
      if (nextHp <= 0) {
        const attempts = statsRef.current.correct + statsRef.current.wrong;
        finish({
          score: nextScore,
          correct: statsRef.current.correct,
          total: attempts,
          won: true,
          title: `${boss.name} defeated!`,
          details: [
            { label: "Hits landed", value: statsRef.current.correct },
            { label: "Best combo", value: `×${comboMultiplier(nextBest)}` },
          ],
        });
        return;
      }
      setFeedback({
        tone: "correct",
        title: `Hit! ${damage} damage.`,
        detail: nextHp <= 25 ? `${boss.name} is wobbling. One or two good hits left!` : `${boss.taunt} Keep the pressure on.`,
      });
      return;
    }
    statsRef.current.wrong += 1;
    const nextHearts = Math.max(0, hearts - 1);
    setCombo(0);
    setHearts(nextHearts);
    playGameTone("wrong", fun.sound);
    setFeedback({
      tone: "wrong",
      title: choice === -1 ? "Too slow! The boss strikes." : "The boss strikes back!",
      detail: `The answer was “${q.options[q.correctIndex]}”. ${nextHearts} heart${nextHearts === 1 ? "" : "s"} left.`,
    });
  }

  function next() {
    if (!q) return;
    if (hearts <= 0) {
      const attempts = statsRef.current.correct + statsRef.current.wrong;
      finish({
        score,
        correct: statsRef.current.correct,
        total: attempts,
        won: false,
        title: `${boss.name} held on!`,
        details: [
          { label: "Boss health left", value: `${bossHp} / 100` },
          { label: "Hits landed", value: statsRef.current.correct },
          { label: "Best combo", value: `×${comboMultiplier(bestCombo)}` },
        ],
      });
      return;
    }
    setAttempt((value) => value + 1);
    setIndex((value) => (value + 1) % questions.length);
    setSelected(null);
    setLocked(false);
    setFeedback(null);
  }

  if (questions.length === 0 || !q) {
    return <GameUnavailable title="Boss Battle needs two answers" message="This deck needs at least two cards with different answers to challenge the boss. Try another deck or add a card." />;
  }

  const optionState = (optionIndex: number): OptionState => {
    if (!locked) return "idle";
    if (optionIndex === q.correctIndex) return "correct";
    if (optionIndex === selected) return "wrong";
    return "dim";
  };

  return (
    <div>
      <GameHud
        label={`Round ${attempt + 1} · ${boss.name}`}
        score={score}
        combo={combo}
        hearts={hearts}
        maxHearts={pace.hearts}
        showTimer={pace.seconds > 0}
        secondsLeft={timer.secondsLeft}
        timeFraction={timer.fraction}
      />

      <div className="mb-4 rounded-2xl border border-line bg-paper/60 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-coral/15 text-4xl" aria-hidden="true">
              {boss.emoji}
            </span>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Boss</p>
              <p className="truncate text-base font-bold text-ink">{boss.name}</p>
            </div>
          </div>
          <p className="shrink-0 font-display text-3xl leading-none text-ink">
            {bossHp}<span className="font-sans text-xs font-semibold text-muted"> / 100 HP</span>
          </p>
        </div>
        <div
          className="mt-3 h-3 overflow-hidden rounded-full bg-ink/10"
          role="progressbar"
          aria-label={`${boss.name} health`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={bossHp}
        >
          <div className="h-full rounded-full bg-coral transition-[width] duration-500" style={{ width: `${bossHp}%` }} />
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
          <span className="text-base" aria-hidden="true">{avatar.emoji}</span> Your fighter · {hearts} heart{hearts === 1 ? "" : "s"} left
        </p>
      </div>

      <PromptCard kicker="Attack with the right answer">{q.item.question}</PromptCard>
      <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
        {q.options.map((option, optionIndex) => (
          <OptionButton
            key={`${attempt}-${optionIndex}`}
            option={option}
            index={optionIndex}
            state={optionState(optionIndex)}
            disabled={locked}
            onClick={() => choose(optionIndex)}
          />
        ))}
      </div>
      {locked && feedback && (
        <FeedbackBar
          tone={feedback.tone}
          title={feedback.title}
          detail={feedback.detail}
          actionLabel={nextActionLabel(false, hearts)}
          onAction={next}
        />
      )}
    </div>
  );
}

/* ============================== TOWER STACK ========================= */

const GOAL = 10;
const BLOCK_COLORS = ["#1f4bff", "#ff7a59", "#ffe45c", "#5eead4", "#8b5cf6", "#38bdf8", "#fb7185", "#34d399", "#f59e0b", "#6366f1"];
const BLOCK_OFFSETS = [0, 6, -4, 8, -6, 4, -8, 6, -2, 0];

export function TowerStackGame({ cards, fun, limit, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const items = useMemo(() => toStudyItems(cards, fun.direction), [cards, fun.direction]);
  const questionCount = Math.max(10, Math.min(24, limit));
  const questions = useMemo(() => buildMcQuestions(items, questionCount, 4), [items, questionCount]);
  const finish = useGameFinish(onFinish);

  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [height, setHeight] = useState(0);
  const [hearts, setHearts] = useState(pace.hearts);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [locked, setLocked] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "correct" | "wrong"; title: string; detail: string } | null>(null);
  const statsRef = useRef({ correct: 0, wrong: 0 });

  const q = questions.length > 0 ? questions[index % questions.length] : undefined;
  const timer = useCountdown(pace.seconds, !locked && Boolean(q), () => choose(-1), attempt);

  function choose(choice: number) {
    if (locked || !q) return;
    const isCorrect = choice === q.correctIndex;
    setSelected(choice);
    setLocked(true);
    if (isCorrect) {
      statsRef.current.correct += 1;
      const nextCombo = combo + 1;
      const nextBest = Math.max(bestCombo, nextCombo);
      const nextHeight = height + 1;
      const points = questionPoints({ base: 100, timeFraction: timer.fraction, comboAfter: nextCombo, scoreMultiplier: pace.scoreMultiplier });
      const nextScore = score + points;
      setHeight(nextHeight);
      setScore(nextScore);
      setCombo(nextCombo);
      setBestCombo(nextBest);
      playGameTone("correct", fun.sound);
      if (nextHeight >= GOAL) {
        const attempts = statsRef.current.correct + statsRef.current.wrong;
        finish({
          score: nextScore + 250,
          correct: statsRef.current.correct,
          total: attempts,
          won: true,
          title: "Tower complete!",
          details: [
            { label: "Floors built", value: `${GOAL} of ${GOAL}` },
            { label: "Best combo", value: `×${comboMultiplier(nextBest)}` },
          ],
        });
        return;
      }
      setFeedback({
        tone: "correct",
        title: `Floor ${nextHeight} placed!`,
        detail: nextHeight >= GOAL - 2 ? "The top is so close. Keep steady." : "Nice and sturdy. Keep building.",
      });
      return;
    }
    statsRef.current.wrong += 1;
    const nextHearts = Math.max(0, hearts - 1);
    const nextHeight = Math.max(0, height - 1);
    setHearts(nextHearts);
    setHeight(nextHeight);
    setCombo(0);
    playGameTone("wrong", fun.sound);
    setFeedback({
      tone: "wrong",
      title: choice === -1 ? "Time's up! A block fell." : height > 0 ? "Wobble! A block fell." : "The base wobbled.",
      detail: `The answer was “${q.options[q.correctIndex]}”. ${nextHearts} heart${nextHearts === 1 ? "" : "s"} left.`,
    });
  }

  function next() {
    if (!q) return;
    if (hearts <= 0) {
      const attempts = statsRef.current.correct + statsRef.current.wrong;
      finish({
        score,
        correct: statsRef.current.correct,
        total: attempts,
        won: false,
        title: "The tower tumbled!",
        details: [
          { label: "Floors standing", value: `${height} of ${GOAL}` },
          { label: "Best combo", value: `×${comboMultiplier(bestCombo)}` },
        ],
      });
      return;
    }
    setAttempt((value) => value + 1);
    setIndex((value) => (value + 1) % questions.length);
    setSelected(null);
    setLocked(false);
    setFeedback(null);
  }

  if (questions.length === 0 || !q) {
    return <GameUnavailable title="Tower Stack needs two answers" message="This deck needs at least two cards with different answers to build the tower. Try another deck or add a card." />;
  }

  const optionState = (optionIndex: number): OptionState => {
    if (!locked) return "idle";
    if (optionIndex === q.correctIndex) return "correct";
    if (optionIndex === selected) return "wrong";
    return "dim";
  };

  return (
    <div>
      <GameHud
        label={`Attempt ${attempt + 1} · Build ${GOAL} floors`}
        score={score}
        combo={combo}
        hearts={hearts}
        maxHearts={pace.hearts}
        showTimer={pace.seconds > 0}
        secondsLeft={timer.secondsLeft}
        timeFraction={timer.fraction}
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-stretch">
        <div className="mx-auto w-full max-w-[200px]">
          <div className="relative flex h-[220px] flex-col justify-end overflow-hidden rounded-2xl border border-line bg-paper/60 p-3 sm:h-[240px]">
            <div className="absolute inset-x-4 bottom-2 h-1.5 rounded-full bg-ink/15" aria-hidden="true" />
            {height === 0 && (
              <p className="absolute inset-x-0 bottom-20 px-4 text-center text-xs font-semibold text-muted">Your tower starts here.</p>
            )}
            <div className="relative flex flex-col-reverse items-center gap-1" role="img" aria-label={`Tower with ${height} of ${GOAL} floors built`}>
              {Array.from({ length: height }).map((_, floor) => (
                <div
                  key={floor}
                  className="h-[15px] animate-pop-in rounded-md border border-black/10 shadow-sm"
                  style={{
                    width: `${68 + ((floor * 7) % 25)}%`,
                    backgroundColor: BLOCK_COLORS[floor % BLOCK_COLORS.length],
                    transform: `translateX(${BLOCK_OFFSETS[floor % BLOCK_OFFSETS.length]}px)`,
                  }}
                />
              ))}
            </div>
            {height >= GOAL - 2 && (
              <span className="absolute right-2 top-2 text-lg" role="img" aria-label="Finish flag">🚩</span>
            )}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs font-bold text-muted">
            <span>Floor {height} / {GOAL}</span>
            <span>{Math.round((height / GOAL) * 100)}%</span>
          </div>
        </div>
        <div className="min-w-0">
          <PromptCard kicker={`Build floor ${Math.min(GOAL, height + 1)}`}>{q.item.question}</PromptCard>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            Right answers add a floor. A wrong answer knocks off the top block and costs one heart.
          </p>
        </div>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        {q.options.map((option, optionIndex) => (
          <OptionButton
            key={`${attempt}-${optionIndex}`}
            option={option}
            index={optionIndex}
            state={optionState(optionIndex)}
            disabled={locked}
            onClick={() => choose(optionIndex)}
          />
        ))}
      </div>
      {locked && feedback && (
        <FeedbackBar
          tone={feedback.tone}
          title={feedback.title}
          detail={feedback.detail}
          actionLabel={nextActionLabel(false, hearts)}
          onAction={next}
        />
      )}
    </div>
  );
}
