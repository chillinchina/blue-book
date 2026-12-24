import { describe, expect, it } from "vitest";
import {
  ARCADE_AVATARS, ARCADE_GAMES, ARCADE_STAGES, DEFAULT_ARCADE_SETTINGS, EMPTY_ARCADE_PROGRESS, GAME_IDS, STARTER_CARDS,
  answerVariants, bingoLines, buildBingoBoard, buildLetterPuzzles, buildMatchPairs, buildMcQuestions,
  buildScrambleQuestions, buildTrueFalseQuestions, buildTypedQuestions, buildWordPairs, checkTypedAnswer, comboMultiplier,
  dailyGameId, gameMeta, isBingo, isGameId, makeHint, normalizeAnswer, normalizeProgress, paceConfig, questionPoints,
  scramblePhrase, shuffleLetters, stripMarkup, ticTacToeBotMove, ticTacToeWinner, timerSettingFrom, toStudyItems,
  type ArcadeCard,
} from "../../apps/web/src/lib/arcade";
import { arcadeGameTotalCap, arcadeGameXp, arcadeRewardKey, STARTER_DECK_SIZE } from "../../apps/server/src/services/gamification";
import { DEFAULT_SETTINGS } from "../../apps/server/src/types";

function seeded(seed = 0.42): () => number {
  let value = seed;
  return () => {
    value = (value * 9301 + 49297) % 233280;
    return value / 233280;
  };
}

const LONG_BACK = "The movement of water across a selectively permeable membrane from low solute concentration to high solute concentration.";

describe("Arcade game catalog and settings", () => {
  it("has ten distinct learning games with valid metadata", () => {
    expect(ARCADE_GAMES).toHaveLength(10);
    expect(new Set(ARCADE_GAMES.map((game) => game.id)).size).toBe(10);
    expect(ARCADE_GAMES.map((game) => game.id).sort()).toEqual([...GAME_IDS].sort());
    for (const game of ARCADE_GAMES) {
      expect(isGameId(game.id)).toBe(true);
      expect(game.name.length).toBeGreaterThan(2);
      expect(game.tagline.length).toBeGreaterThan(5);
      expect(game.howTo.length).toBeGreaterThan(10);
      expect(game.minCards).toBeGreaterThanOrEqual(1);
      expect(typeof game.timed).toBe("boolean");
      expect(gameMeta(game.id).name).toBe(game.name);
    }
    expect(ARCADE_GAMES.filter((game) => game.timed).map((game) => game.id).sort()).toEqual([
      "boss-battle", "quiz-rush", "tower-stack", "true-false", "type-blitz", "word-scramble",
    ]);
    expect(isGameId("not-a-game")).toBe(false);
    expect(isGameId(null)).toBe(false);
  });

  it("ships a twelve-card starter pack that works as a deck", () => {
    expect(STARTER_CARDS).toHaveLength(12);
    expect(new Set(STARTER_CARDS.map((card) => card.id)).size).toBe(12);
    const items = toStudyItems(STARTER_CARDS);
    expect(items).toHaveLength(12);
    expect(items.every((item) => item.question.endsWith("?") && item.answer.length > 2)).toBe(true);
  });

  it("keeps frontend and server fun defaults in sync", () => {
    expect(DEFAULT_SETTINGS.fun).toEqual(DEFAULT_ARCADE_SETTINGS);
    expect(ARCADE_AVATARS.length).toBe(10);
    expect(ARCADE_STAGES.length).toBe(5);
    expect(DEFAULT_ARCADE_SETTINGS.avatar).toBe("fox");
    expect(DEFAULT_ARCADE_SETTINGS.stage).toBe("galaxy");
    expect(DEFAULT_ARCADE_SETTINGS.timer).toBe(0);
  });

  it("builds pace rules and honors a timer override", () => {
    expect(paceConfig("chill")).toMatchObject({ hearts: 4, seconds: 25, scoreMultiplier: 1, wrongAllowance: 7 });
    expect(paceConfig("normal")).toMatchObject({ hearts: 3, seconds: 15, scoreMultiplier: 1.25, wrongAllowance: 6 });
    expect(paceConfig("turbo")).toMatchObject({ hearts: 2, seconds: 9, scoreMultiplier: 1.75, wrongAllowance: 5 });
    expect(paceConfig("normal", 30).seconds).toBe(30);
    expect(paceConfig("turbo", 10).hearts).toBe(2);
    expect(timerSettingFrom(10)).toBe(10);
    expect(timerSettingFrom(15)).toBe(15);
    expect(timerSettingFrom(20)).toBe(20);
    expect(timerSettingFrom(30)).toBe(30);
    expect(timerSettingFrom(0)).toBe(0);
    expect(timerSettingFrom(12)).toBe(0);
  });

  it("chooses a stable daily game for a date", () => {
    const date = new Date("2026-12-21T12:00:00Z");
    const first = dailyGameId(date);
    expect(isGameId(first)).toBe(true);
    expect(dailyGameId(new Date("2026-12-21T23:59:59Z"))).toBe(first);
    expect(isGameId(dailyGameId(new Date("2026-12-22T12:00:00Z")))).toBe(true);
  });
});

describe("Arcade card adaptation", () => {
  const cards: ArcadeCard[] = [
    { id: "basic-1", type: "basic", front: "Which organelle makes ATP?", back: "Mitochondria" },
    { id: "cloze-1", type: "cloze", front: "The {{c1::nucleus}} holds DNA in {{c2::eukaryotes}}.", back: "Cell control center" },
    { id: "mc-1", type: "multiple_choice", front: "Which is a noble gas?", back: "Helium is a noble gas.", data: { choices: ["Helium", "Oxygen", "Iron", "Carbon"], correctIndex: 0 } },
    { id: "empty-1", type: "basic", front: "   ", back: "Nothing" },
    { id: "occ-1", type: "occlusion", front: "Label the diagram.", back: "Reveal the labels", data: { image: "data:image/png;base64,abc", boxes: [] } },
    { id: "audio-1", type: "audio", front: "Listen, then say what it means.", back: "Buenos dias", data: { audio: "data:audio/mp3;base64,abc", audioText: "Buenos dias" } },
  ];

  it("strips HTML and markdown for game prompts", () => {
    expect(stripMarkup("<p><strong>Bold</strong> &amp; <em>italic</em></p>")).toBe("Bold & italic");
    expect(stripMarkup("See [link](https://example.com) and ![alt](x.png)")).toBe("See link and alt");
    expect(stripMarkup("`code` and **stars**")).toBe("code and stars");
    expect(stripMarkup("$$\\frac{a}{b}$$")).toBe("a b");
    expect(stripMarkup("The _____ holds DNA.")).toBe("The _____ holds DNA.");
  });

  it("skips occlusion and audio cards instead of making generic text questions", () => {
    const items = toStudyItems(cards);
    expect(items.map((item) => item.id)).toEqual(["basic-1", "cloze-1", "mc-1"]);
    expect(toStudyItems(cards.filter((card) => card.type === "occlusion" || card.type === "audio"))).toEqual([]);
    expect(buildWordPairs([cards[4], cards[5]])).toEqual([]);
    expect(buildMcQuestions(items, 10, 2, seeded())).toHaveLength(3);
    // A deck with only unsupported cards still has no playable text items.
    expect(buildTypedQuestions([cards[4], cards[5]], 10, seeded())).toEqual([]);
  });

  it("builds items in forward, reverse, and mixed directions", () => {
    const forward = toStudyItems(cards, "forward");
    expect(forward).toHaveLength(3);
    expect(forward[0]).toMatchObject({ question: "Which organelle makes ATP?", answer: "Mitochondria" });
    const reverse = toStudyItems([cards[0]], "reverse");
    expect(reverse[0]).toMatchObject({ question: "Mitochondria", answer: "Which organelle makes ATP?" });
    expect(toStudyItems([cards[0]], "mixed", () => 0.1)[0].question).toBe("Mitochondria");
    expect(toStudyItems([cards[0]], "mixed", () => 0.9)[0].question).toBe("Which organelle makes ATP?");
  });

  it("reads cloze answers and multiple-choice options", () => {
    const items = toStudyItems(cards);
    const cloze = items.find((item) => item.id === "cloze-1");
    expect(cloze?.question).toBe("The _____ holds DNA in _____.");
    expect(cloze?.answer).toBe("nucleus");
    const mc = items.find((item) => item.id === "mc-1");
    expect(mc?.question).toBe("Which is a noble gas?");
    expect(mc?.answer).toBe("Helium");
    expect(mc?.customChoices).toEqual(["Helium", "Oxygen", "Iron", "Carbon"]);
    expect(mc?.note).toBe("Helium is a noble gas.");
  });

  it("extracts short terms and clues for word games", () => {
    const pairs = buildWordPairs(STARTER_CARDS);
    expect(pairs).toHaveLength(12);
    expect(pairs.find((pair) => pair.target === "Mitochondria")?.clue).toContain("ATP");
    const swapped = buildWordPairs([{ id: "term-front", type: "basic", front: "Osmosis", back: LONG_BACK }]);
    expect(swapped).toEqual([expect.objectContaining({ target: "Osmosis", clue: LONG_BACK })]);
    expect(buildWordPairs([{ id: "long", type: "basic", front: LONG_BACK, back: LONG_BACK }])).toEqual([]);
    const formula = buildWordPairs([{ id: "formula", type: "basic", front: "What is binary search time?", back: "O(log n)" }]);
    expect(formula).toEqual([]);
    // Cloze and multiple-choice cards use their revealed answer as the target.
    const mixedPairs = buildWordPairs(cards);
    expect(mixedPairs.find((pair) => pair.id === "cloze-1")?.target).toBe("nucleus");
    expect(mixedPairs.find((pair) => pair.id === "mc-1")?.target).toBe("Helium");
  });

  it("honors reverse direction when both sides can be answers", () => {
    const bothShort: ArcadeCard[] = [
      { id: "a", front: "First question?", back: "Alpha" },
      { id: "b", front: "Second question?", back: "Beta" },
    ];
    expect(buildWordPairs(bothShort).find((pair) => pair.id === "a")).toMatchObject({ target: "Alpha", clue: "First question?" });
    expect(buildWordPairs([{ id: "q", front: "Is this a question?", back: LONG_BACK }])).toEqual([]);
    const typedForward = buildTypedQuestions(bothShort, 10, seeded(), "forward").find((question) => question.id === "a");
    expect(typedForward).toMatchObject({ prompt: "First question?", answer: "Alpha" });
    const typedQuestionsReverse = buildTypedQuestions(bothShort, 10, seeded(), "reverse").find((question) => question.id === "a");
    expect(typedQuestionsReverse).toMatchObject({ prompt: "First question?", answer: "Alpha" });
    const bothTerms: ArcadeCard[] = [
      { id: "a", front: "First clue", back: "Alpha" },
      { id: "b", front: "Second clue", back: "Beta" },
    ];
    expect(buildTypedQuestions(bothTerms, 10, seeded(), "reverse").find((question) => question.id === "a")).toMatchObject({
      prompt: "Alpha",
      answer: "First clue",
    });
    const scramble = buildScrambleQuestions(bothShort, 10, seeded());
    expect(scramble.map((question) => question.target).sort()).toEqual(["Alpha", "Beta"]);
  });

  it("deduplicates word pairs and keeps unique targets", () => {
    const dupes: ArcadeCard[] = [
      { id: "a", front: "First clue", back: "Queue" },
      { id: "b", front: "Second clue", back: "Queue" },
      { id: "c", front: "Third clue", back: "Stack" },
    ];
    const pairs = buildWordPairs(dupes);
    expect(pairs.map((pair) => pair.target)).toEqual(["Queue", "Stack"]);
  });
});

describe("Arcade typing, hints, and scoring", () => {
  it("normalizes answers and checks variants with small typo tolerance", () => {
    expect(normalizeAnswer("  The Mitochondria! ")).toBe("mitochondria");
    expect(normalizeAnswer("café")).toBe("cafe");
    expect(normalizeAnswer("Q&A")).toBe("q and a");
    const variants = answerVariants("Mitochondria (powerhouse of the cell)");
    expect(variants).toContain("Mitochondria");
    expect(checkTypedAnswer("mitochondria", variants)).toBe(true);
    expect(checkTypedAnswer("mitocondria", variants)).toBe(true);
    expect(checkTypedAnswer("mitochondrion", ["Mitochondria"])).toBe(true);
    expect(checkTypedAnswer("banana", ["Mitochondria"])).toBe(false);
    expect(checkTypedAnswer("", ["Mitochondria"])).toBe(false);
    expect(checkTypedAnswer("independentvariable", ["Independent variable"])).toBe(true);
    expect(checkTypedAnswer("adenosine triphosphate", answerVariants("ATP / adenosine triphosphate"))).toBe(true);
    expect(checkTypedAnswer("qu", ["Queue"])).toBe(false);
  });

  it("shows helpful first-letter hints", () => {
    const hint = makeHint("Mitochondria");
    expect(hint.startsWith("M")).toBe(true);
    expect(hint).toContain("(12 characters)");
    expect(hint).not.toContain("itochondria");
    expect(makeHint("Independent variable")).toBe("I•••••••••• •••••••• (19 characters)");
  });

  it("scores combos and time bonuses predictably", () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(1)).toBe(1);
    expect(comboMultiplier(2)).toBe(1);
    expect(comboMultiplier(3)).toBe(2);
    expect(comboMultiplier(5)).toBe(3);
    expect(comboMultiplier(9)).toBe(5);
    expect(comboMultiplier(50)).toBe(5);
    const slow = questionPoints({ base: 100, timeFraction: 0, comboAfter: 1, scoreMultiplier: 1 });
    const fast = questionPoints({ base: 100, timeFraction: 1, comboAfter: 1, scoreMultiplier: 1 });
    const combo = questionPoints({ base: 100, timeFraction: 1, comboAfter: 3, scoreMultiplier: 1 });
    const turbo = questionPoints({ base: 100, timeFraction: 1, comboAfter: 1, scoreMultiplier: 1.75 });
    expect(slow).toBe(100);
    expect(fast).toBe(150);
    expect(combo).toBe(300);
    expect(turbo).toBeGreaterThan(fast);
    expect(questionPoints({ base: 10, penalty: 100 })).toBeGreaterThanOrEqual(5);
  });

  it("turns a line of game progress into a safe progress record", () => {
    expect(normalizeProgress(null)).toEqual(EMPTY_ARCADE_PROGRESS);
    const normalized = normalizeProgress({
      plays: 4.8,
      wins: 2,
      best: { "quiz-rush": 1234.9, "not-a-game": 999, "term-bingo": -5, "boss-battle": "600" },
      lastPlayed: "2026-12-21T00:00:00Z",
    });
    expect(normalized).toEqual({
      plays: 4,
      wins: 2,
      best: { "quiz-rush": 1234, "boss-battle": 600 },
      lastPlayed: "2026-12-21T00:00:00Z",
    });
  });

  it("calculates fair arcade XP and daily reward keys", () => {
    expect(arcadeGameXp(0, 10)).toBe(5);
    expect(arcadeGameXp(1, 10)).toBe(5);
    expect(arcadeGameXp(10, 10)).toBe(25);
    expect(arcadeGameXp(13, 13)).toBe(30);
    expect(arcadeGameXp(100, 100)).toBe(30);
    expect(arcadeGameXp(5, 0)).toBe(0);
    expect(arcadeGameXp(-1, 5)).toBe(0);
    expect(arcadeRewardKey("quiz-rush", null, "2026-12-21")).toBe("quiz-rush:starter:2026-12-21");
    expect(arcadeRewardKey("quiz-rush", "deck-1", "2026-12-21")).toBe("quiz-rush:deck-1:2026-12-21");
    expect(STARTER_DECK_SIZE).toBe(STARTER_CARDS.length);
    expect(arcadeGameTotalCap("quiz-rush", 12)).toBe(12);
    expect(arcadeGameTotalCap("match-mania", 12)).toBe(6);
    expect(arcadeGameTotalCap("letter-saver", 12)).toBe(5);
    expect(arcadeGameTotalCap("term-bingo", 4)).toBe(12);
    expect(arcadeGameTotalCap("tic-tac-toe", 2)).toBe(9);
    expect(arcadeGameTotalCap("boss-battle", 2)).toBe(24);
    expect(arcadeGameTotalCap("tower-stack", 2)).toBe(24);
    expect(arcadeGameTotalCap("type-blitz", 5000)).toBe(2000);
    expect(arcadeGameTotalCap("quiz-rush", 0)).toBe(0);
    expect(arcadeGameTotalCap("match-mania", 0)).toBe(0);
    expect(arcadeGameTotalCap("quiz-rush", -3)).toBe(0);
  });
});

describe("Arcade question builders", () => {
  it("never uses a question sentence as a typed answer in reverse mode", () => {
    const cards: ArcadeCard[] = [
      { id: "q1", front: "Which data structure uses last-in, first-out order?", back: "Stack" },
      { id: "t1", front: "Powerhouse of the cell", back: "Mitochondria" },
    ];
    const forward = buildTypedQuestions(cards, 10, seeded(), "forward");
    const reverse = buildTypedQuestions(cards, 10, seeded(), "reverse");
    const stackForward = forward.find((question) => question.id === "q1");
    expect(stackForward).toMatchObject({ prompt: "Which data structure uses last-in, first-out order?", answer: "Stack" });
    const stackReverse = reverse.find((question) => question.id === "q1");
    expect(stackReverse?.answer).toBe("Stack");
    expect(stackReverse?.prompt).toContain("last-in");
    const termsReverse = reverse.find((question) => question.id === "t1");
    expect(termsReverse).toMatchObject({ prompt: "Mitochondria", answer: "Powerhouse of the cell" });
  });

  it("builds typed questions from short sides and skips duplicate targets", () => {
    const typed = buildTypedQuestions([...STARTER_CARDS, STARTER_CARDS[0]], 20, seeded());
    expect(typed).toHaveLength(12);
    expect(typed.every((question) => question.hint.length > 0 && question.accepted.includes(question.answer))).toBe(true);
    const reversed = buildTypedQuestions([{ id: "term", front: "Gravity", back: LONG_BACK }], 10, seeded());
    expect(reversed[0]).toMatchObject({ prompt: LONG_BACK, answer: "Gravity" });
    const formula = buildTypedQuestions([{ id: "formula", front: "What is binary search time?", back: "O(log n)" }], 10, seeded());
    expect(formula[0]).toMatchObject({ prompt: "What is binary search time?", answer: "O(log n)" });
    expect(checkTypedAnswer("o(log n)", formula[0].accepted)).toBe(true);
    expect(buildTypedQuestions([{ id: "no", front: LONG_BACK, back: LONG_BACK }], 10, seeded())).toEqual([]);
  });

  it("scrambles letters while keeping the same letters and word count", () => {
    const rand = seeded(0.314);
    const scrambled = scramblePhrase("Mitochondria", rand);
    expect(scrambled).not.toBe("MITOCHONDRIA");
    expect(scrambled.split("").sort().join("")).toBe("MITOCHONDRIA".split("").sort().join(""));
    const phrase = scramblePhrase("Independent variable", rand);
    expect(phrase.split(/\s+/)).toHaveLength(2);
    expect(phrase.replace(/[^A-Z]/g, "").split("").sort().join("")).toBe("INDEPENDENTVARIABLE".split("").sort().join(""));
    expect(scramblePhrase("A-B", rand)).toContain("-");
    const repeated = shuffleLetters("aaaa", rand);
    expect(repeated).toBe("aaaa");
  });

  it("builds scramble questions and letter puzzles from eligible cards", () => {
    const scramble = buildScrambleQuestions(STARTER_CARDS, 5, seeded());
    expect(scramble).toHaveLength(5);
    expect(scramble.every((question) => question.scrambled.length === question.target.length)).toBe(true);
    expect(scramble.every((question) => checkTypedAnswer(question.target, question.accepted))).toBe(true);

    const puzzles = buildLetterPuzzles(STARTER_CARDS, 5, seeded());
    expect(puzzles).toHaveLength(5);
    for (const puzzle of puzzles) {
      const letters = puzzle.answer.replace(/[^A-Za-z]/g, "").toUpperCase();
      expect(letters.length).toBeGreaterThanOrEqual(3);
      expect(letters.length).toBeLessThanOrEqual(16);
      expect([...puzzle.letters].sort().join("")).toBe([...new Set(letters.split(""))].sort().join(""));
    }
    expect(buildLetterPuzzles([{ id: "long", front: "A clue", back: "Supercalifragilistic" }], 5, seeded())).toEqual([]);
  });

  it("builds multiple-choice questions with unique answers and valid distractors", () => {
    const items = toStudyItems(STARTER_CARDS);
    const questions = buildMcQuestions(items, 10, 4, seeded());
    expect(questions).toHaveLength(10);
    for (const question of questions) {
      expect(question.correctIndex).toBeGreaterThanOrEqual(0);
      expect(question.correctIndex).toBeLessThan(question.options.length);
      expect(question.options[question.correctIndex]).toBe(question.item.answer);
      expect(new Set(question.options.map((option) => normalizeAnswer(option))).size).toBe(question.options.length);
      expect(question.options.length).toBe(4);
    }
    const tiny = buildMcQuestions(items.slice(0, 2), 10, 4, seeded());
    expect(tiny).toHaveLength(2);
    expect(tiny.every((question) => question.options.length === 2)).toBe(true);
    expect(buildMcQuestions(items.slice(0, 1), 10, 4, seeded())).toEqual([]);

    const mcCards: ArcadeCard[] = [
      { id: "m1", type: "multiple_choice", front: "Pick a gas", back: "Helium", data: { choices: ["Helium", "Oxygen", "Iron", "Carbon"], correctIndex: 0 } },
      { id: "m2", type: "basic", front: "Pick a metal", back: "Copper" },
    ];
    const custom = buildMcQuestions(toStudyItems(mcCards), 2, 4, seeded());
    const heliumQuestion = custom.find((question) => question.item.id === "m1");
    expect(heliumQuestion?.options).toContain("Oxygen");
    expect(heliumQuestion?.options).toContain("Iron");
    expect(heliumQuestion?.options).toHaveLength(4);
    expect(heliumQuestion?.options).not.toContain("Copper");
  });

  it("builds balanced true-or-false questions that sometimes swap answers", () => {
    const items = toStudyItems(STARTER_CARDS);
    const questions = buildTrueFalseQuestions(items, 10, seeded());
    expect(questions).toHaveLength(10);
    expect(questions.some((question) => question.isTrue)).toBe(true);
    expect(questions.some((question) => !question.isTrue)).toBe(true);
    for (const question of questions) {
      const matches = normalizeAnswer(question.proposed) === normalizeAnswer(question.item.answer);
      expect(matches).toBe(question.isTrue);
      if (!question.isTrue) expect(question.proposed).not.toBe(question.item.answer);
    }
    expect(buildTrueFalseQuestions(items.slice(0, 1), 10, seeded())).toEqual([]);
  });

  it("builds memory pairs up to the requested limit", () => {
    const items = toStudyItems(STARTER_CARDS);
    const pairs = buildMatchPairs(items, 4, seeded());
    expect(pairs).toHaveLength(4);
    expect(new Set(pairs.map((pair) => pair.id)).size).toBe(4);
    expect(pairs.every((pair) => pair.prompt && pair.answer && pair.prompt !== pair.answer)).toBe(true);
    expect(buildMatchPairs(items, 100, seeded()).length).toBeLessThanOrEqual(12);
  });
});

describe("Arcade board and rival logic", () => {
  it("builds 3x3 bingo boards with a free center and 2x2 boards for small decks", () => {
    const items = toStudyItems(STARTER_CARDS);
    const board = buildBingoBoard(items, seeded());
    expect(board?.size).toBe(3);
    expect(board?.freeIndex).toBe(4);
    expect(board?.cells).toHaveLength(9);
    expect(board?.cells[4]).toBeNull();
    expect(new Set(board?.cells.filter(Boolean).map((item) => item?.id)).size).toBe(8);
    expect(board?.questions).toHaveLength(8);
    const marked = [false, false, false, false, false, false, false, false, false];
    expect(isBingo(marked, 3)).toBe(false);
    marked[0] = true;
    marked[1] = true;
    marked[2] = true;
    expect(isBingo(marked, 3)).toBe(true);
    const centerLine = [false, false, false, true, true, true, false, false, false];
    expect(isBingo(centerLine, 3)).toBe(true);
    const diag = [true, false, false, false, true, false, false, false, true];
    expect(isBingo(diag, 3)).toBe(true);
    expect(bingoLines(3)).toHaveLength(8);
    expect(bingoLines(2)).toHaveLength(6);

    const small = buildBingoBoard(items.slice(0, 4), seeded());
    expect(small?.size).toBe(2);
    expect(small?.freeIndex).toBeNull();
    expect(small?.cells).toHaveLength(4);
    expect(small?.questions).toHaveLength(4);
    expect(isBingo([true, true, false, false], 2)).toBe(true);
    expect(buildBingoBoard(items.slice(0, 3), seeded())).toBeNull();
    expect(buildBingoBoard([], seeded())).toBeNull();
  });

  it("detects tic-tac-toe wins and draws", () => {
    expect(ticTacToeWinner(["X", "X", "X", null, "O", null, "O", null, null])).toBe("X");
    expect(ticTacToeWinner(["X", "O", "X", "X", "O", "O", "O", "X", "X"] as ("X" | "O" | null)[])).toBe("draw");
    expect(ticTacToeWinner(["O", "X", "X", null, "O", "X", null, null, "O"])).toBe("O");
    expect(ticTacToeWinner(Array(9).fill(null))).toBeNull();
  });

  it("lets the rival take a win, block the player, and prefer the center", () => {
    const rand = seeded();
    const winForO: ("X" | "O" | null)[] = ["O", "O", null, "X", "X", null, null, null, null];
    expect(ticTacToeBotMove(winForO, rand)).toBe(2);
    const blockX: ("X" | "O" | null)[] = ["X", null, "X", "O", null, null, null, null, null];
    expect(ticTacToeBotMove(blockX, rand)).toBe(1);
    const center: ("X" | "O" | null)[] = ["X", null, null, null, null, null, null, null, null];
    expect(ticTacToeBotMove(center, rand)).toBe(4);
    const full: ("X" | "O" | null)[] = ["X", "O", "X", "X", "O", "O", "O", "X", "X"];
    expect(ticTacToeBotMove(full, rand)).toBeNull();
    const corner: ("X" | "O" | null)[] = [null, "X", null, "O", "O", "X", "X", null, "X"];
    const move = ticTacToeBotMove(corner, rand);
    expect(move).not.toBeNull();
    expect(corner[move as number]).toBeNull();
  });
});
