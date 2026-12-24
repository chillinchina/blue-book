import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Clock, Star } from "lucide-react";
import {
  buildBingoBoard, buildMatchPairs, buildMcQuestions, isBingo, paceConfig, shuffle, stageById, ticTacToeBotMove,
  ticTacToeWinner, toStudyItems, type TicMark,
} from "../../lib/arcade";
import { playGameTone } from "./effects";
import {
  FeedbackBar, GameHud, GameUnavailable, OptionButton, PromptCard, useGameFinish, type ArcadeGameProps, type OptionState,
} from "./kit";
import { cn } from "../../lib/utils";

/* ============================== MATCH MANIA ========================= */

interface MemoryTile {
  key: string;
  pairId: string;
  side: "prompt" | "answer";
  text: string;
}

export function MatchManiaGame({ cards, fun, limit, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const items = useMemo(() => toStudyItems(cards, fun.direction), [cards, fun.direction]);
  const pairs = useMemo(() => buildMatchPairs(items, Math.min(6, Math.max(1, limit))), [items, limit]);
  const tiles = useMemo<MemoryTile[]>(
    () =>
      shuffle(
        pairs.flatMap((pair) => [
          { key: `${pair.id}-prompt`, pairId: pair.id, side: "prompt" as const, text: pair.prompt },
          { key: `${pair.id}-answer`, pairId: pair.id, side: "answer" as const, text: pair.answer },
        ]),
      ),
    [pairs],
  );
  const finish = useGameFinish(onFinish);
  const stage = stageById(fun.stage);

  const [flipped, setFlipped] = useState<number[]>([]);
  const [matched, setMatched] = useState<Set<string>>(new Set());
  const [moves, setMoves] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const movesRef = useRef(0);
  const startedRef = useRef(Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      if (matched.size < pairs.length) setElapsed(Math.floor((Date.now() - startedRef.current) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [matched.size, pairs.length]);

  useEffect(() => {
    if (flipped.length !== 2) return;
    const first = tiles[flipped[0]];
    const second = tiles[flipped[1]];
    if (!first || !second) {
      setFlipped([]);
      return;
    }
    const isMatch = first.pairId === second.pairId && first.side !== second.side;
    const timeout = window.setTimeout(() => {
      if (isMatch) {
        playGameTone("correct", fun.sound);
        const nextMatched = new Set(matched);
        nextMatched.add(first.pairId);
        setMatched(nextMatched);
        setFlipped([]);
        if (nextMatched.size >= pairs.length) {
          const seconds = Math.max(1, Math.round((Date.now() - startedRef.current) / 1000));
          const score = Math.max(
            50,
            Math.round((pairs.length * 100 + Math.max(0, 300 - movesRef.current * 15) + Math.max(0, 240 - seconds * 4)) * pace.scoreMultiplier),
          );
          finish({
            score,
            correct: pairs.length,
            total: pairs.length,
            won: true,
            title: "Board cleared!",
            details: [
              { label: "Moves", value: movesRef.current },
              { label: "Time", value: `${seconds}s` },
            ],
          });
        }
      } else {
        playGameTone("wrong", fun.sound);
        setFlipped([]);
      }
    }, isMatch ? 450 : 850);
    return () => window.clearTimeout(timeout);
  }, [flipped, tiles, matched, pairs.length, pace.scoreMultiplier, finish, fun.sound]);

  function flip(index: number) {
    if (flipped.length >= 2) return;
    const tile = tiles[index];
    if (!tile || matched.has(tile.pairId) || flipped.includes(index)) return;
    playGameTone("click", fun.sound);
    if (flipped.length === 0) {
      setFlipped([index]);
      return;
    }
    movesRef.current += 1;
    setMoves(movesRef.current);
    setFlipped([flipped[0], index]);
  }

  if (pairs.length === 0) {
    return <GameUnavailable title="Match Mania needs a pair" message="This deck has no prompt and answer that can form a matching pair. Try another deck or add a card." />;
  }

  return (
    <div>
      <GameHud label={`Pairs ${matched.size} of ${pairs.length}`} progress={matched.size / pairs.length} />
      <div className="-mt-2 mb-4 flex flex-wrap items-center gap-1.5">
        <span className="chip tabular-nums">Moves {moves}</span>
        <span className="chip tabular-nums">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {elapsed}s
        </span>
        <span className="ml-auto text-xs text-muted">Flip two tiles. Match a prompt with its answer.</span>
      </div>
      <div className={cn("grid gap-2.5", pairs.length <= 3 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3 sm:grid-cols-4")}>
        {tiles.map((tile, index) => {
          const isMatched = matched.has(tile.pairId);
          const isFaceUp = isMatched || flipped.includes(index);
          const disabled = isMatched || flipped.includes(index) || flipped.length >= 2;
          return (
            <button
              key={tile.key}
              type="button"
              onClick={() => flip(index)}
              disabled={disabled}
              style={!isFaceUp ? { backgroundImage: stage.bg } : undefined}
              aria-label={isFaceUp ? `${tile.side === "prompt" ? "Prompt" : "Answer"}: ${tile.text}` : `Hidden card ${index + 1}`}
              className={cn(
                "flex min-h-[96px] items-center justify-center rounded-2xl border-2 p-2.5 text-center transition sm:min-h-[112px]",
                isMatched && "border-success/60 bg-success/10 text-ink",
                !isMatched && isFaceUp && "border-primary/40 bg-surface text-ink shadow-soft",
                !isFaceUp && "border-white/15 text-white hover:-translate-y-0.5 hover:border-white/50",
                disabled && "cursor-default",
              )}
            >
              {isFaceUp ? (
                <span className="flex flex-col items-center gap-1">
                  <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-muted">{tile.side === "prompt" ? "Prompt" : "Answer"}</span>
                  <span className="line-clamp-5 break-words text-xs font-semibold leading-snug">{tile.text}</span>
                  {isMatched && <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />}
                </span>
              ) : (
                <span className="flex flex-col items-center gap-1">
                  <span className="text-lg" aria-hidden="true">{stage.emoji}</span>
                  <span className="font-display text-3xl leading-none">?</span>
                  <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-white/65">Flip</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ============================== TERM BINGO ========================== */

export function TermBingoGame({ cards, fun, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const items = useMemo(() => toStudyItems(cards, fun.direction), [cards, fun.direction]);
  const board = useMemo(() => buildBingoBoard(items), [items]);
  const finish = useGameFinish(onFinish);

  const [marked, setMarked] = useState<boolean[]>(() => (board ? board.cells.map((cell) => cell === null) : []));
  const [qIndex, setQIndex] = useState(0);
  const [hearts, setHearts] = useState(pace.hearts);
  const [wrongCell, setWrongCell] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "correct" | "wrong"; title: string; detail: string } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const startedRef = useRef(Date.now());
  const timersRef = useRef<number[]>([]);
  const wrongRef = useRef(0);

  useEffect(() => {
    const id = window.setInterval(() => setElapsed(Math.floor((Date.now() - startedRef.current) / 1000)), 500);
    return () => window.clearInterval(id);
  }, []);

  useEffect(
    () => () => {
      for (const timer of timersRef.current) window.clearTimeout(timer);
    },
    [],
  );

  const q = board ? board.questions[qIndex] : undefined;

  function pick(cellIndex: number) {
    if (!board || !q || busy) return;
    if (marked[cellIndex] || cellIndex === board.freeIndex) return;
    const cell = board.cells[cellIndex];
    if (!cell) return;
    const seconds = Math.max(1, Math.round((Date.now() - startedRef.current) / 1000));
    if (cell.id === q.id) {
      const nextMarked = marked.map((value, index) => (index === cellIndex ? true : value));
      const markedCount = nextMarked.filter(Boolean).length;
      setMarked(nextMarked);
      setWrongCell(null);
      playGameTone("correct", fun.sound);
      const called = qIndex + 1;
      if (isBingo(nextMarked, board.size) || called >= board.questions.length) {
        const points = Math.round((markedCount * 100 + hearts * 25 + Math.max(0, 180 - seconds * 3)) * pace.scoreMultiplier);
        const line = isBingo(nextMarked, board.size);
        finish({
          score: points,
          correct: called,
          total: called + wrongRef.current,
          won: true,
          title: line ? "BINGO!" : "Board cleared!",
          details: [
            { label: "Squares marked", value: `${markedCount} of ${board.size * board.size}` },
            { label: "Time", value: `${seconds}s` },
          ],
        });
        return;
      }
      setMessage({ tone: "correct", title: "Match!", detail: "That square is yours. Here comes the next clue." });
      setBusy(true);
      const timer = window.setTimeout(() => {
        setQIndex((value) => value + 1);
        setBusy(false);
        setMessage(null);
      }, 520);
      timersRef.current.push(timer);
      return;
    }
    wrongRef.current += 1;
    const nextHearts = Math.max(0, hearts - 1);
    setHearts(nextHearts);
    setWrongCell(cellIndex);
    playGameTone("wrong", fun.sound);
    const clearTimer = window.setTimeout(() => setWrongCell(null), 520);
    timersRef.current.push(clearTimer);
    if (nextHearts <= 0) {
      const markedCount = marked.filter(Boolean).length;
      finish({
        score: Math.round(markedCount * 40 * pace.scoreMultiplier),
        correct: qIndex,
        total: qIndex + wrongRef.current,
        won: false,
        title: "So close!",
        details: [
          { label: "Squares marked", value: `${markedCount} of ${board.size * board.size}` },
          { label: "Time", value: `${seconds}s` },
        ],
      });
      return;
    }
    setMessage({
      tone: "wrong",
      title: "Not that one.",
      detail: `Try another square. ${nextHearts} heart${nextHearts === 1 ? "" : "s"} left.`,
    });
  }

  if (!board) {
    return <GameUnavailable title="Term Bingo needs four answers" message="This deck needs at least four cards with different answers to fill a bingo board. Add a few cards or switch decks." />;
  }

  const markedCount = marked.filter(Boolean).length;

  return (
    <div>
      <GameHud
        label={`Clue ${Math.min(qIndex + 1, board.questions.length)} of ${board.questions.length}`}
        progress={qIndex / board.questions.length}
        hearts={hearts}
        maxHearts={pace.hearts}
      />
      <div className="-mt-2 mb-4 flex flex-wrap items-center gap-1.5">
        <span className="chip tabular-nums">Squares {markedCount} of {board.size * board.size}</span>
        <span className="chip tabular-nums">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {elapsed}s
        </span>
      </div>
      {q && <PromptCard kicker="Find this answer on your board">{q.question}</PromptCard>}
      <div className={cn("mx-auto mt-4 grid max-w-md gap-2.5", board.size === 3 ? "grid-cols-3" : "grid-cols-2")}>
        {board.cells.map((cell, index) => {
          const isFree = cell === null;
          const isMarked = marked[index] || isFree;
          const isWrong = wrongCell === index;
          return (
            <button
              key={isFree ? "free" : cell.id}
              type="button"
              onClick={() => pick(index)}
              disabled={busy || isMarked}
              aria-pressed={isMarked}
              aria-label={isFree ? "Free space, marked" : `${cell.answer}${isMarked ? ", marked" : ""}`}
              className={cn(
                "relative flex min-h-[92px] items-center justify-center rounded-2xl border-2 p-2 text-center text-xs font-bold leading-snug transition sm:min-h-[108px] sm:text-sm",
                isMarked && "border-success/60 bg-success/10 text-ink",
                isWrong && "border-danger bg-danger/10 text-danger",
                !isMarked && !isWrong && "border-line bg-raised text-ink hover:-translate-y-0.5 hover:border-primary/50 hover:bg-primary/[0.04]",
                (busy || isMarked) && "cursor-default",
              )}
            >
              {isFree ? (
                <span className="flex flex-col items-center gap-0.5">
                  <Star className="h-4 w-4 fill-lemon text-warning" aria-hidden="true" />
                  <span className="font-display text-2xl leading-none text-ink">FREE</span>
                </span>
              ) : (
                <span className={cn("line-clamp-4 break-words", isMarked && "opacity-80")}>{cell.answer}</span>
              )}
              {isMarked && !isFree && (
                <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-success text-white" aria-hidden="true">
                  <Check className="h-3 w-3" />
                </span>
              )}
            </button>
          );
        })}
      </div>
      {message && <FeedbackBar tone={message.tone} title={message.title} detail={message.detail} />}
    </div>
  );
}

/* ============================== TIC-TAC-TOE ========================= */

export function TicTacToeGame({ cards, fun, onFinish }: ArcadeGameProps) {
  const pace = useMemo(() => paceConfig(fun.pace, fun.timer), [fun.pace, fun.timer]);
  const items = useMemo(() => toStudyItems(cards, fun.direction), [cards, fun.direction]);
  const questions = useMemo(() => buildMcQuestions(items, 9, 4), [items]);
  const finish = useGameFinish(onFinish);

  const [board, setBoard] = useState<(TicMark | null)[]>(() => Array<TicMark | null>(9).fill(null));
  const [turn, setTurn] = useState<"player" | "bot">("player");
  const [pendingCell, setPendingCell] = useState<number | null>(null);
  const [questionCursor, setQuestionCursor] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "correct" | "wrong"; title: string; detail: string } | null>(null);
  const statsRef = useRef({ correct: 0, wrong: 0, xCells: 0, qCursor: 0 });
  const startedRef = useRef(Date.now());

  const currentQuestion = pendingCell !== null && questions.length > 0 ? questions[questionCursor % questions.length] : null;

  function conclude(result: TicMark | "draw") {
    const { correct, wrong, xCells } = statsRef.current;
    const attempts = Math.max(1, correct + wrong);
    const seconds = Math.max(1, Math.round((Date.now() - startedRef.current) / 1000));
    const won = result === "X";
    const base = won ? 350 : result === "draw" ? 150 : 50;
    const score = Math.round((base + correct * 100 + Math.max(0, 120 - seconds * 2)) * pace.scoreMultiplier);
    finish({
      score,
      correct,
      total: attempts,
      won,
      title: won ? "Three in a row!" : result === "draw" ? "Draw! Good game." : "Rival got this one.",
      details: [
        { label: "Squares claimed", value: xCells },
        { label: "Time", value: `${seconds}s` },
      ],
    });
  }

  useEffect(() => {
    if (turn !== "bot" || pendingCell !== null) return;
    const timeout = window.setTimeout(() => {
      const move = ticTacToeBotMove(board);
      if (move === null) return;
      const nextBoard = [...board];
      nextBoard[move] = "O";
      setBoard(nextBoard);
      playGameTone("click", fun.sound);
      const result = ticTacToeWinner(nextBoard);
      if (result) {
        conclude(result);
        return;
      }
      setTurn("player");
      setFeedback(null);
    }, 700);
    return () => window.clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, turn, pendingCell]);

  function chooseCell(cell: number) {
    if (turn !== "player" || pendingCell !== null || board[cell] !== null || questions.length === 0) return;
    playGameTone("click", fun.sound);
    setPendingCell(cell);
    setSelected(null);
    setLocked(false);
    setFeedback(null);
  }

  function answer(choiceIndex: number) {
    if (pendingCell === null || !currentQuestion || locked) return;
    const cell = pendingCell;
    const isCorrect = choiceIndex === currentQuestion.correctIndex;
    const nextBoard = [...board];
    setSelected(choiceIndex);
    setLocked(true);
    statsRef.current.qCursor += 1;
    setQuestionCursor(statsRef.current.qCursor);
    if (isCorrect) {
      nextBoard[cell] = "X";
      statsRef.current.correct += 1;
      statsRef.current.xCells += 1;
      setBoard(nextBoard);
      playGameTone("correct", fun.sound);
      setFeedback({
        tone: "correct",
        title: "Correct! Square claimed.",
        detail: `“${currentQuestion.options[currentQuestion.correctIndex]}” is the match.`,
      });
      const result = ticTacToeWinner(nextBoard);
      if (result) {
        conclude(result);
        return;
      }
      setPendingCell(null);
      setTurn("bot");
      return;
    }
    nextBoard[cell] = "O";
    statsRef.current.wrong += 1;
    setBoard(nextBoard);
    playGameTone("wrong", fun.sound);
    setFeedback({
      tone: "wrong",
      title: "The rival claimed that square.",
      detail: `The answer is “${currentQuestion.options[currentQuestion.correctIndex]}”. Pick another empty square to try again.`,
    });
    const result = ticTacToeWinner(nextBoard);
    if (result) {
      conclude(result);
      return;
    }
    setPendingCell(null);
  }

  if (questions.length === 0) {
    return <GameUnavailable title="Tic-Tac-Toe needs two answers" message="This deck needs at least two cards with different answers so the board can ask useful questions." />;
  }

  const cellLabel = (index: number) => {
    const mark = board[index];
    if (mark === "X") return `Square ${index + 1}, claimed by you with X`;
    if (mark === "O") return `Square ${index + 1}, claimed by the rival with O`;
    return `Square ${index + 1}, empty. Pick this square for a question.`;
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">You are X · Rival is O</p>
        <div className="flex items-center gap-1.5">
          <span className="chip">You: X</span>
          <span className="chip">Rival: O</span>
        </div>
      </div>

      <div className="mx-auto grid max-w-[318px] grid-cols-3 gap-2.5">
        {board.map((mark, index) => {
          const disabled = mark !== null || turn !== "player" || pendingCell !== null;
          const isPending = pendingCell === index;
          return (
            <button
              key={index}
              type="button"
              onClick={() => chooseCell(index)}
              disabled={disabled}
              aria-label={cellLabel(index)}
              className={cn(
                "flex aspect-square items-center justify-center rounded-2xl border-2 text-5xl font-display leading-none transition",
                mark === "X" && "border-primary/50 bg-primary/10 text-primary",
                mark === "O" && "border-coral/60 bg-coral/10 text-coral",
                mark === null && "border-line bg-raised text-ink/25 hover:border-primary/50 hover:bg-primary/[0.04]",
                isPending && "border-primary bg-primary/[0.08] ring-2 ring-primary/25",
                disabled && mark === null && "cursor-default opacity-70 hover:border-line hover:bg-raised",
              )}
            >
              {mark ?? (isPending ? "?" : "")}
            </button>
          );
        })}
      </div>

      {pendingCell !== null && currentQuestion ? (
        <div className="mt-5">
          <PromptCard kicker={`Square ${pendingCell + 1} · Answer to claim it`}>{currentQuestion.item.question}</PromptCard>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {currentQuestion.options.map((option, optionIndex) => {
              const state: OptionState = !locked
                ? "idle"
                : optionIndex === currentQuestion.correctIndex
                  ? "correct"
                  : optionIndex === selected
                    ? "wrong"
                    : "dim";
              return (
                <OptionButton
                  key={`${questionCursor}-${optionIndex}`}
                  option={option}
                  index={optionIndex}
                  state={state}
                  disabled={locked}
                  onClick={() => answer(optionIndex)}
                />
              );
            })}
          </div>
        </div>
      ) : (
        <p className="mt-4 text-center text-sm font-semibold text-muted" role="status">
          {turn === "bot" ? "Rival is choosing a square…" : "Pick any empty square to get a question."}
        </p>
      )}

      {feedback && <FeedbackBar tone={feedback.tone} title={feedback.title} detail={feedback.detail} />}
    </div>
  );
}
