/* ------------------------------------------------------------------ */
/* Arcade: shared types, game generation, scoring, and customization   */
/* ------------------------------------------------------------------ */

export const GAME_IDS = [
  "quiz-rush",
  "type-blitz",
  "match-mania",
  "true-false",
  "boss-battle",
  "tower-stack",
  "tic-tac-toe",
  "term-bingo",
  "word-scramble",
  "letter-saver",
] as const;

export type GameId = (typeof GAME_IDS)[number];

export function isGameId(value: string | null | undefined): value is GameId {
  return Boolean(value && (GAME_IDS as readonly string[]).includes(value));
}

export interface GameMeta {
  id: GameId;
  name: string;
  tagline: string;
  description: string;
  howTo: string;
  tag: string;
  minutes: number;
  minCards: number;
  /** Whether rounds use a per-question countdown. */
  timed: boolean;
  tone: "primary" | "coral" | "lemon" | "mint" | "lilac" | "sky";
}

export const ARCADE_GAMES: GameMeta[] = [
  {
    id: "quiz-rush",
    name: "Quiz Rush",
    tagline: "Four choices. One clock. Build a combo.",
    description: "Rapid multiple-choice rounds. Answer fast for a time bonus and chain correct answers for a bigger score multiplier.",
    howTo: "Pick the right answer before the timer runs out. Three wrong or timed-out answers end the run early.",
    tag: "Timed · Combo",
    minutes: 2,
    minCards: 2,
    timed: true,
    tone: "primary",
  },
  {
    id: "type-blitz",
    name: "Type Blitz",
    tagline: "Type the answer before the clock says stop.",
    description: "Active recall with short answers. Spelling close to the answer still counts, and hints are there when you need one.",
    howTo: "Read the clue and type the term. Press Enter to submit. A small typo on a longer word is forgiven.",
    tag: "Typing · Recall",
    minutes: 2,
    minCards: 1,
    timed: true,
    tone: "lemon",
  },
  {
    id: "match-mania",
    name: "Match Mania",
    tagline: "Flip cards and pair prompts with answers.",
    description: "A memory grid made from your deck. Find matching pairs in as few moves as you can.",
    howTo: "Flip two tiles at a time. When a prompt and its answer match, the pair stays face up. Clear the board to win.",
    tag: "Memory · Pairs",
    minutes: 2,
    minCards: 1,
    timed: false,
    tone: "sky",
  },
  {
    id: "true-false",
    name: "True or False",
    tagline: "Spot the real answer from a clever fake.",
    description: "Half the answers are swapped with another card. Judge each pairing and protect your hearts.",
    howTo: "Read the card and the proposed answer. Choose True if they match, or False if the answer belongs to another card.",
    tag: "Judgment · Streak",
    minutes: 2,
    minCards: 2,
    timed: true,
    tone: "mint",
  },
  {
    id: "boss-battle",
    name: "Boss Battle",
    tagline: "Hit the boss with correct answers.",
    description: "A turn-based trivia fight. Every correct answer lands a hit, and every miss lets the boss strike back.",
    howTo: "Answer multiple-choice questions to lower the boss's health. Run out of hearts and the boss wins this round.",
    tag: "Battle · Combo",
    minutes: 3,
    minCards: 2,
    timed: true,
    tone: "coral",
  },
  {
    id: "tower-stack",
    name: "Tower Stack",
    tagline: "Stack ten floors with correct answers.",
    description: "Build a tower one block at a time. A wrong answer knocks the top block off and costs a heart.",
    howTo: "Each correct answer adds a floor. Reach ten floors before your hearts run out.",
    tag: "Builder · Focus",
    minutes: 3,
    minCards: 2,
    timed: true,
    tone: "lilac",
  },
  {
    id: "tic-tac-toe",
    name: "Tic-Tac-Toe Trivia",
    tagline: "Answer right to claim squares. Beat the rival.",
    description: "Classic three-in-a-row with a trivia twist. Correct answers claim a square for X, while a miss hands it to the rival.",
    howTo: "Pick an empty square, answer its question, and try to get three X marks in a row before the rival does.",
    tag: "Strategy · Rival",
    minutes: 3,
    minCards: 2,
    timed: false,
    tone: "primary",
  },
  {
    id: "term-bingo",
    name: "Term Bingo",
    tagline: "Find answers on your board and get three in a row.",
    description: "A bingo card filled with answers from your deck. Match each clue to its square and chase a line.",
    howTo: "Read the clue and tap its answer on the board. A wrong tap costs a heart. Complete a row, column, or diagonal to win.",
    tag: "Board · Luck",
    minutes: 3,
    minCards: 4,
    timed: false,
    tone: "lemon",
  },
  {
    id: "word-scramble",
    name: "Word Scramble",
    tagline: "Unscramble the key term from its clue.",
    description: "Letters get mixed up and your clue stays put. Untangle short terms and phrases from your cards.",
    howTo: "Use the clue to unscramble the letters. Type the full word or phrase, or tap Hint for a letter pattern.",
    tag: "Wordplay · Recall",
    minutes: 2,
    minCards: 1,
    timed: true,
    tone: "sky",
  },
  {
    id: "letter-saver",
    name: "Letter Saver",
    tagline: "Guess letters to save your buddy.",
    description: "Hangman-style letter guessing with your short-answer cards. Every correct letter gets your buddy closer to safety.",
    howTo: "Guess letters one at a time. A wrong letter costs a heart. Solve the term before your hearts run out.",
    tag: "Letters · Calm",
    minutes: 3,
    minCards: 1,
    timed: false,
    tone: "mint",
  },
];

export function gameMeta(id: GameId): GameMeta {
  return ARCADE_GAMES.find((game) => game.id === id) ?? ARCADE_GAMES[0];
}

/* --------------------------- Customization -------------------------- */

export const ARCADE_AVATARS = [
  { id: "fox", emoji: "🦊", label: "Fox" },
  { id: "panda", emoji: "🐼", label: "Panda" },
  { id: "frog", emoji: "🐸", label: "Frog" },
  { id: "owl", emoji: "🦉", label: "Owl" },
  { id: "octopus", emoji: "🐙", label: "Octopus" },
  { id: "unicorn", emoji: "🦄", label: "Unicorn" },
  { id: "bee", emoji: "🐝", label: "Bee" },
  { id: "penguin", emoji: "🐧", label: "Penguin" },
  { id: "cat", emoji: "🐱", label: "Cat" },
  { id: "robot", emoji: "🤖", label: "Robot" },
] as const;

export type ArcadeAvatarId = (typeof ARCADE_AVATARS)[number]["id"];

export function avatarById(id: string | undefined | null): (typeof ARCADE_AVATARS)[number] {
  return ARCADE_AVATARS.find((avatar) => avatar.id === id) ?? ARCADE_AVATARS[0];
}

export const ARCADE_STAGES = [
  {
    id: "galaxy",
    name: "Galaxy",
    tagline: "Stars, nebulas, and combo energy.",
    emoji: "🌌",
    bg: "radial-gradient(circle at 12% 18%, rgba(255,228,92,0.24), transparent 34%), radial-gradient(circle at 88% 12%, rgba(190,140,255,0.4), transparent 40%), radial-gradient(circle at 70% 92%, rgba(94,234,212,0.2), transparent 38%), linear-gradient(135deg, #160f3a 0%, #2b1b64 48%, #0b1738 100%)",
    glow: "#ffe45c",
    colors: ["#ffe45c", "#c4b5fd", "#5eead4", "#fb7185", "#93c5fd"],
  },
  {
    id: "ocean",
    name: "Ocean",
    tagline: "Deep blue calm with bubble pops.",
    emoji: "🌊",
    bg: "radial-gradient(circle at 15% 10%, rgba(125,211,252,0.32), transparent 36%), radial-gradient(circle at 85% 85%, rgba(45,212,191,0.28), transparent 40%), linear-gradient(140deg, #062c43 0%, #075985 50%, #0f766e 100%)",
    glow: "#7dd3fc",
    colors: ["#7dd3fc", "#5eead4", "#fef08a", "#fda4af", "#c4b5fd"],
  },
  {
    id: "candy",
    name: "Candy",
    tagline: "Berry bright with sprinkle sparkle.",
    emoji: "🍬",
    bg: "radial-gradient(circle at 18% 12%, rgba(255,228,92,0.34), transparent 34%), radial-gradient(circle at 86% 16%, rgba(255,160,200,0.36), transparent 38%), linear-gradient(135deg, #4a1942 0%, #9d2f6b 50%, #e05a7a 100%)",
    glow: "#ffe45c",
    colors: ["#ffe45c", "#fda4af", "#67e8f9", "#a7f3d0", "#f0abfc"],
  },
  {
    id: "forest",
    name: "Forest",
    tagline: "Mossy greens and firefly light.",
    emoji: "🌲",
    bg: "radial-gradient(circle at 14% 16%, rgba(253,224,71,0.28), transparent 32%), radial-gradient(circle at 88% 80%, rgba(134,239,172,0.24), transparent 40%), linear-gradient(135deg, #0b2b25 0%, #166534 52%, #365314 100%)",
    glow: "#fde047",
    colors: ["#fde047", "#86efac", "#fca5a5", "#93c5fd", "#fcd34d"],
  },
  {
    id: "classic",
    name: "Classic",
    tagline: "Blue Book ink with a cobalt pop.",
    emoji: "📘",
    bg: "radial-gradient(circle at 84% 8%, rgba(31,75,255,0.65), transparent 46%), radial-gradient(circle at 8% 92%, rgba(255,228,92,0.2), transparent 36%), linear-gradient(135deg, #12151f 0%, #1b2450 55%, #12151f 100%)",
    glow: "#ffe45c",
    colors: ["#ffe45c", "#7c96ff", "#ff9b7d", "#8ee3c4", "#d6ccff"],
  },
] as const;

export type ArcadeStageId = (typeof ARCADE_STAGES)[number]["id"];

export function stageById(id: string | undefined | null): (typeof ARCADE_STAGES)[number] {
  return ARCADE_STAGES.find((stage) => stage.id === id) ?? ARCADE_STAGES[0];
}

export type ArcadePace = "chill" | "normal" | "turbo";
export type ArcadeDirection = "forward" | "reverse" | "mixed";
export type ArcadeTimer = 0 | 10 | 15 | 20 | 30;

export interface ArcadeSettings {
  playerName: string;
  avatar: ArcadeAvatarId;
  stage: ArcadeStageId;
  sound: boolean;
  confetti: boolean;
  pace: ArcadePace;
  timer: ArcadeTimer;
  direction: ArcadeDirection;
}

export const DEFAULT_ARCADE_SETTINGS: ArcadeSettings = {
  playerName: "",
  avatar: "fox",
  stage: "galaxy",
  sound: true,
  confetti: true,
  pace: "normal",
  timer: 0,
  direction: "forward",
};

export const TIMER_OPTIONS: { value: ArcadeTimer; label: string }[] = [
  { value: 0, label: "Pace default" },
  { value: 10, label: "10 seconds" },
  { value: 15, label: "15 seconds" },
  { value: 20, label: "20 seconds" },
  { value: 30, label: "30 seconds" },
];

export interface PaceConfig {
  label: string;
  description: string;
  hearts: number;
  seconds: number;
  scoreMultiplier: number;
  wrongAllowance: number;
}

export function paceConfig(pace: ArcadePace, timerSetting: ArcadeTimer = 0): PaceConfig {
  const base =
    pace === "chill"
      ? { label: "Chill", description: "4 hearts · 25s per question · cozy scoring", hearts: 4, seconds: 25, scoreMultiplier: 1, wrongAllowance: 7 }
      : pace === "turbo"
        ? { label: "Turbo", description: "2 hearts · 9s per question · 1.75× score", hearts: 2, seconds: 9, scoreMultiplier: 1.75, wrongAllowance: 5 }
        : { label: "Normal", description: "3 hearts · 15s per question · 1.25× score", hearts: 3, seconds: 15, scoreMultiplier: 1.25, wrongAllowance: 6 };
  return { ...base, seconds: timerSetting > 0 ? timerSetting : base.seconds };
}

export function timerSettingFrom(value: number): ArcadeTimer {
  return value === 10 || value === 15 || value === 20 || value === 30 ? value : 0;
}

/* ------------------------------ Cards ------------------------------- */

export interface ArcadeCard {
  id: string;
  type?: string;
  front: string;
  back: string;
  data?: Record<string, unknown>;
  tags?: string[];
}

/** Starter pack: twelve short-answer cards that work with every game. */
export const STARTER_CARDS: ArcadeCard[] = [
  { id: "starter-1", type: "basic", front: "Which organelle produces most of a cell's ATP?", back: "Mitochondria" },
  { id: "starter-2", type: "basic", front: "What process divides one cell into two identical daughter cells?", back: "Mitosis" },
  { id: "starter-3", type: "basic", front: "Which stage of mitosis lines chromosomes up along the middle of the cell?", back: "Metaphase" },
  { id: "starter-4", type: "basic", front: "What is the process that copies DNA into messenger RNA?", back: "Transcription" },
  { id: "starter-5", type: "basic", front: "What is the fading of a conditioned response called?", back: "Extinction" },
  { id: "starter-6", type: "basic", front: "In operant conditioning, what increases a behavior?", back: "Reinforcement" },
  { id: "starter-7", type: "basic", front: "Which data structure uses first-in, first-out order?", back: "Queue" },
  { id: "starter-8", type: "basic", front: "Which data structure uses last-in, first-out order?", back: "Stack" },
  { id: "starter-9", type: "basic", front: "What is the Big-O class for binary search time?", back: "Logarithmic" },
  { id: "starter-10", type: "basic", front: "Which force keeps planets in orbit around the Sun?", back: "Gravity" },
  { id: "starter-11", type: "basic", front: "What is the SI unit of electrical resistance?", back: "Ohm" },
  { id: "starter-12", type: "basic", front: "What do you call the variable you change on purpose in an experiment?", back: "Independent variable" },
];

/* --------------------------- Text helpers --------------------------- */

export function stripMarkup(input: unknown): string {
  if (typeof input !== "string") return "";
  let text = input;
  text = text.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
  text = text.replace(/<br\s*\/?>/gi, " ").replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  text = text.replace(/\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$/g, (_match, block: string | undefined, inline: string | undefined) =>
    String(block ?? inline ?? "").replace(/\\[a-zA-Z]+/g, " ").replace(/[{}]/g, " "),
  );
  // Keep underscores: cloze cards use runs of them as answer blanks.
  text = text.replace(/[*`~#>]+/g, "");
  text = text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'");
  return text.replace(/\s+/g, " ").trim();
}

export function clip(text: string, max: number): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function answerVariants(answer: string): string[] {
  const raw = stripMarkup(answer);
  const variants = new Set<string>();
  const add = (value: string) => {
    const clean = clip(value, 300);
    if (clean) variants.add(clean);
  };
  add(raw);
  add(raw.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim());
  for (const part of raw.split(/\s+[\/;]\s+/)) add(part);
  return [...variants];
}

export function normalizeAnswer(text: string): string {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9+#\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:a|an|the)\s+/, "");
}

function compactAnswer(text: string): string {
  return text.replace(/[^a-z0-9]/g, "");
}

export function levenshtein(a: string, b: string, max = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    let rowMin = previous[0];
    for (let j = 1; j <= b.length; j += 1) {
      const temp = previous[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + cost);
      diagonal = temp;
      rowMin = Math.min(rowMin, previous[j]);
    }
    if (rowMin > max) return max + 1;
  }
  return previous[b.length];
}

/** Check a typed answer, with a small typo allowance for longer answers. */
export function checkTypedAnswer(input: string, accepted: string[]): boolean {
  const value = normalizeAnswer(input);
  if (!value) return false;
  const compact = compactAnswer(value);
  return accepted.some((candidate) => {
    const target = normalizeAnswer(candidate);
    if (!target) return false;
    if (value === target) return true;
    if (compact && compact === compactAnswer(target)) return true;
    const longest = Math.max(value.length, target.length, compact.length, compactAnswer(target).length);
    const limit = longest >= 12 ? 2 : longest >= 5 ? 1 : 0;
    if (limit === 0) return false;
    if (compact.length >= 4 && compactAnswer(target).length >= 4) {
      return Math.abs(compact.length - compactAnswer(target).length) <= limit && levenshtein(compact, compactAnswer(target), limit) <= limit;
    }
    return Math.abs(value.length - target.length) <= limit && levenshtein(value, target, limit) <= limit;
  });
}

export function makeHint(answer: string): string {
  const clean = stripMarkup(answer).trim();
  const letters = clean.replace(/[^A-Za-z0-9]/g, "");
  let seenFirst = false;
  const masked = [...clean]
    .map((char) => {
      if (!/[A-Za-z0-9]/.test(char)) return char === "-" || char === "'" ? char : char === " " ? " " : " ";
      if (!seenFirst) {
        seenFirst = true;
        return char;
      }
      return "•";
    })
    .join("");
  return `${masked} (${letters.length} character${letters.length === 1 ? "" : "s"})`;
}

/* -------------------------- Random helpers -------------------------- */

export function shuffle<T>(items: readonly T[], rand: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.max(0, Math.floor(rand() * (i + 1))));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function randomIndex(length: number, rand: () => number): number {
  if (length <= 0) return 0;
  return Math.min(length - 1, Math.max(0, Math.floor(rand() * length)));
}

export function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/** The challenge of the day: stable for everyone on the same UTC date. */
export function dailyGameId(now: Date = new Date()): GameId {
  const key = now.toISOString().slice(0, 10);
  return GAME_IDS[hashString(key) % GAME_IDS.length];
}

/* ------------------------- Study item builders ---------------------- */

export interface StudyItem {
  id: string;
  question: string;
  answer: string;
  accepted: string[];
  customChoices?: string[];
  note?: string;
}

function parseCardChoices(data: Record<string, unknown> | undefined): string[] {
  const raw = data?.choices;
  if (!Array.isArray(raw)) return [];
  return raw.map((choice) => stripMarkup(String(choice ?? ""))).filter(Boolean);
}

function clozeParts(front: string): { question: string; answer: string } {
  let answer = "";
  const question = front.replace(/\{\{c\d+::([\s\S]*?)(?:::[^}]*)?\}\}/g, (_match, value: string) => {
    if (!answer) answer = value;
    return "_____";
  });
  return { question, answer };
}

export function toStudyItems(
  cards: ArcadeCard[],
  direction: ArcadeDirection = "forward",
  rand: () => number = Math.random,
): StudyItem[] {
  const items: StudyItem[] = [];
  for (const card of cards ?? []) {
    if (!card || !card.id) continue;
    const rawFront = String(card.front ?? "");
    const rawBack = String(card.back ?? "");
    const type = card.type ?? "basic";
    // Occlusion diagrams and audio prompts lose their meaning without the image or sound,
    // so games skip them instead of turning them into generic text questions.
    if (type === "occlusion" || type === "audio") continue;
    let question = "";
    let answer = "";
    let note = "";
    let customChoices: string[] | undefined;

    if (type === "cloze" && /\{\{c\d+::/.test(rawFront)) {
      const parts = clozeParts(rawFront);
      question = stripMarkup(parts.question);
      answer = stripMarkup(parts.answer);
      note = stripMarkup(rawBack);
      if (normalizeAnswer(note) === normalizeAnswer(answer)) note = "";
    } else if (type === "multiple_choice") {
      const choices = parseCardChoices(card.data);
      const index = Number(card.data?.correctIndex);
      const picked = Number.isInteger(index) && index >= 0 && index < choices.length ? choices[index] : "";
      const front = stripMarkup(rawFront);
      const back = stripMarkup(rawBack);
      question = front;
      answer = picked || back;
      if (choices.length >= 2) customChoices = choices;
      note = back && normalizeAnswer(back) !== normalizeAnswer(answer) ? back : "";
    } else {
      const front = stripMarkup(rawFront);
      const back = stripMarkup(rawBack);
      if (!front || !back) continue;
      const reverse = direction === "reverse" || (direction === "mixed" && rand() < 0.5);
      question = reverse ? back : front;
      answer = reverse ? front : back;
    }

    question = clip(question, 600);
    answer = clip(answer, 300);
    if (!question || !answer) continue;
    items.push({
      id: card.id,
      question,
      answer,
      accepted: answerVariants(answer),
      customChoices: customChoices?.map((choice) => clip(choice, 160)),
      note: note ? clip(note, 300) : undefined,
    });
  }
  return items;
}

function cleanWordTarget(text: string): string | null {
  const raw = stripMarkup(text);
  if (raw.includes("?")) return null;
  const value = raw.replace(/[.!]+$/g, "").trim();
  if (value.length < 3 || value.length > 28) return null;
  if (!/^[A-Za-z][A-Za-z\s'-]*$/.test(value)) return null;
  const letters = value.replace(/[^A-Za-z]/g, "");
  if (letters.length < 3) return null;
  if (value.split(/\s+/).filter(Boolean).length > 4) return null;
  return value;
}

function isShortAnswer(text: string): boolean {
  const value = stripMarkup(text);
  if (value.length < 2 || value.length > 64) return false;
  if (!/[A-Za-z0-9]/.test(value)) return false;
  // A question is a prompt, never a good typed answer.
  if (value.includes("?")) return false;
  return value.split(/\s+/).filter(Boolean).length <= 8;
}

export interface WordPair {
  id: string;
  clue: string;
  target: string;
}

/** Short term or phrase from each card, with the other side as its clue. */
export function buildWordPairs(cards: ArcadeCard[]): WordPair[] {
  const seenTargets = new Set<string>();
  const seenPairs = new Set<string>();
  const out: WordPair[] = [];
  for (const item of toStudyItems(cards, "forward")) {
    let target = cleanWordTarget(item.answer);
    let clue = item.question;
    if (!target) {
      target = cleanWordTarget(item.question);
      if (target) clue = item.answer;
    }
    if (!target || !clue) continue;
    const targetKey = normalizeAnswer(target);
    const pairKey = `${normalizeAnswer(clue)}|${targetKey}`;
    if (normalizeAnswer(clue) === targetKey || seenTargets.has(targetKey) || seenPairs.has(pairKey)) continue;
    seenTargets.add(targetKey);
    seenPairs.add(pairKey);
    out.push({ id: item.id, clue: clip(clue, 360), target });
  }
  return out;
}

export interface TypedQuestion {
  id: string;
  prompt: string;
  answer: string;
  accepted: string[];
  hint: string;
}

export function buildTypedQuestions(
  cards: ArcadeCard[],
  count = 10,
  rand: () => number = Math.random,
  direction: ArcadeDirection = "forward",
): TypedQuestion[] {
  const seen = new Set<string>();
  const pool: TypedQuestion[] = [];
  for (const item of toStudyItems(cards, direction, rand)) {
    let prompt = "";
    let answer = "";
    if (isShortAnswer(item.answer)) {
      prompt = item.question;
      answer = item.answer;
    } else if (isShortAnswer(item.question)) {
      prompt = item.answer;
      answer = item.question;
    }
    if (!prompt || !answer) continue;
    const key = normalizeAnswer(answer);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    pool.push({ id: item.id, prompt: clip(prompt, 360), answer: stripMarkup(answer), accepted: answerVariants(answer), hint: makeHint(answer) });
  }
  return shuffle(pool, rand).slice(0, Math.max(0, count));
}

export interface ScrambleQuestion {
  id: string;
  clue: string;
  target: string;
  scrambled: string;
  accepted: string[];
  hint: string;
}

export function shuffleLetters(word: string, rand: () => number = Math.random): string {
  const original = word;
  const chars = original.split("");
  if (chars.length < 2) return original;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    for (let i = chars.length - 1; i > 0; i -= 1) {
      const j = randomIndex(i + 1, rand);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    const candidate = chars.join("");
    if (candidate.toLowerCase() !== original.toLowerCase()) return candidate;
  }
  return chars.join("");
}

export function scramblePhrase(target: string, rand: () => number = Math.random): string {
  return target
    .split(/([\s-]+)/)
    .map((part) => {
      if (!/[A-Za-z]/.test(part) || /^[\s-]+$/.test(part)) return part;
      return shuffleLetters(part, rand).toUpperCase();
    })
    .join("");
}

export function buildScrambleQuestions(cards: ArcadeCard[], count = 10, rand: () => number = Math.random): ScrambleQuestion[] {
  const pairs = shuffle(buildWordPairs(cards), rand).slice(0, Math.max(0, count));
  return pairs.map((pair) => ({
    id: pair.id,
    clue: pair.clue,
    target: pair.target,
    scrambled: scramblePhrase(pair.target, rand),
    accepted: answerVariants(pair.target),
    hint: makeHint(pair.target),
  }));
}

export interface LetterPuzzle {
  id: string;
  clue: string;
  answer: string;
  letters: string[];
  hint: string;
}

export function buildLetterPuzzles(cards: ArcadeCard[], count = 5, rand: () => number = Math.random): LetterPuzzle[] {
  const seen = new Set<string>();
  const puzzles: LetterPuzzle[] = [];
  for (const pair of shuffle(buildWordPairs(cards), rand)) {
    if (puzzles.length >= count) break;
    const letters = pair.target.replace(/[^A-Za-z]/g, "");
    if (letters.length < 3 || letters.length > 16 || pair.target.length > 20) continue;
    const key = normalizeAnswer(pair.target);
    if (seen.has(key)) continue;
    seen.add(key);
    puzzles.push({
      id: pair.id,
      clue: pair.clue,
      answer: pair.target,
      letters: [...new Set(letters.toUpperCase().split(""))].sort(),
      hint: makeHint(pair.target),
    });
  }
  return puzzles;
}

export interface McQuestion {
  item: StudyItem;
  options: string[];
  correctIndex: number;
}

export function buildMcQuestions(
  items: StudyItem[],
  count = 10,
  optionCount = 4,
  rand: () => number = Math.random,
): McQuestion[] {
  const uniqueAnswers = new Set(items.map((item) => normalizeAnswer(item.answer)).filter(Boolean));
  if (items.length === 0 || uniqueAnswers.size < 2) return [];
  const out: McQuestion[] = [];
  for (const item of shuffle(items, rand)) {
    if (out.length >= count) break;
    const seen = new Set<string>([normalizeAnswer(item.answer)]);
    const distractors: string[] = [];
    const push = (raw: string) => {
      const clean = clip(stripMarkup(raw), 160);
      const key = normalizeAnswer(clean);
      if (!clean || !key || seen.has(key)) return;
      seen.add(key);
      distractors.push(clean);
    };
    for (const choice of shuffle(item.customChoices ?? [], rand)) {
      if (distractors.length >= optionCount - 1) break;
      push(choice);
    }
    for (const other of shuffle(items, rand)) {
      if (distractors.length >= optionCount - 1) break;
      if (other.id === item.id) continue;
      push(other.answer);
    }
    if (distractors.length === 0) continue;
    const answer = clip(item.answer, 160);
    const options = shuffle([answer, ...distractors.slice(0, optionCount - 1)], rand);
    const correctIndex = options.findIndex((option) => normalizeAnswer(option) === normalizeAnswer(answer));
    if (correctIndex < 0) continue;
    out.push({ item, options, correctIndex });
  }
  return out;
}

export interface TrueFalseQuestion {
  item: StudyItem;
  proposed: string;
  isTrue: boolean;
}

export function buildTrueFalseQuestions(items: StudyItem[], count = 10, rand: () => number = Math.random): TrueFalseQuestion[] {
  const uniqueAnswers = new Set(items.map((item) => normalizeAnswer(item.answer)).filter(Boolean));
  if (uniqueAnswers.size < 2) return [];
  const out: TrueFalseQuestion[] = [];
  let wantTrue = rand() < 0.5;
  for (const item of shuffle(items, rand)) {
    if (out.length >= count) break;
    let proposed = clip(item.answer, 180);
    let isTrue = true;
    if (!wantTrue) {
      const others = shuffle(
        items.filter((other) => normalizeAnswer(other.answer) !== normalizeAnswer(item.answer)),
        rand,
      );
      if (others.length > 0) {
        proposed = clip(others[0].answer, 180);
        isTrue = false;
      }
    }
    out.push({ item, proposed, isTrue });
    wantTrue = !wantTrue;
  }
  return out;
}

export interface MatchPair {
  id: string;
  prompt: string;
  answer: string;
}

export function buildMatchPairs(items: StudyItem[], maxPairs = 6, rand: () => number = Math.random): MatchPair[] {
  const seen = new Set<string>();
  const out: MatchPair[] = [];
  for (const item of shuffle(items, rand)) {
    if (out.length >= maxPairs) break;
    const prompt = clip(item.question, 160);
    const answer = clip(item.answer, 160);
    const promptKey = normalizeAnswer(prompt);
    const answerKey = normalizeAnswer(answer);
    if (!promptKey || !answerKey || promptKey === answerKey) continue;
    const key = `${promptKey}|${answerKey}`;
    const reverseKey = `${answerKey}|${promptKey}`;
    if (seen.has(key) || seen.has(reverseKey)) continue;
    seen.add(key);
    out.push({ id: item.id, prompt, answer });
  }
  return out;
}

/* ------------------------------ Bingo ------------------------------- */

export interface BingoBoard {
  size: 2 | 3;
  cells: (StudyItem | null)[];
  questions: StudyItem[];
  freeIndex: number | null;
}

export function buildBingoBoard(items: StudyItem[], rand: () => number = Math.random): BingoBoard | null {
  const seen = new Set<string>();
  const unique: StudyItem[] = [];
  for (const item of items) {
    const key = normalizeAnswer(item.answer);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  const size: 2 | 3 | 0 = unique.length >= 8 ? 3 : unique.length >= 4 ? 2 : 0;
  if (!size) return null;
  const freeIndex = size === 3 ? 4 : null;
  const needed = size * size - (freeIndex === null ? 0 : 1);
  const selected = shuffle(unique, rand).slice(0, needed);
  if (selected.length < needed) return null;
  const cells: (StudyItem | null)[] = [];
  let cursor = 0;
  for (let i = 0; i < size * size; i += 1) {
    if (freeIndex === i) cells.push(null);
    else cells.push(selected[cursor++]);
  }
  return { size, cells, questions: shuffle(selected, rand), freeIndex };
}

export function bingoLines(size: number): number[][] {
  const lines: number[][] = [];
  for (let row = 0; row < size; row += 1) lines.push(Array.from({ length: size }, (_, col) => row * size + col));
  for (let col = 0; col < size; col += 1) lines.push(Array.from({ length: size }, (_, row) => row * size + col));
  lines.push(Array.from({ length: size }, (_, i) => i * size + i));
  lines.push(Array.from({ length: size }, (_, i) => i * size + (size - 1 - i)));
  return lines;
}

export function isBingo(marked: boolean[], size: number): boolean {
  return bingoLines(size).some((line) => line.every((index) => marked[index]));
}

/* --------------------------- Tic-tac-toe ---------------------------- */

export type TicMark = "X" | "O";

const TIC_LINES: number[][] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function ticTacToeWinner(board: (TicMark | null)[]): TicMark | "draw" | null {
  for (const [a, b, c] of TIC_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  }
  return board.every(Boolean) ? "draw" : null;
}

export function ticTacToeBotMove(board: (TicMark | null)[], rand: () => number = Math.random): number | null {
  const empty = board.map((value, index) => (value === null ? index : -1)).filter((index) => index >= 0);
  if (empty.length === 0) return null;
  const findLine = (mark: TicMark): number | null => {
    for (const line of TIC_LINES) {
      const values = line.map((index) => board[index]);
      if (values.filter((value) => value === mark).length === 2 && values.includes(null)) {
        return line.find((index) => board[index] === null) ?? null;
      }
    }
    return null;
  };
  const win = findLine("O");
  if (win !== null) return win;
  const block = findLine("X");
  if (block !== null) return block;
  if (board[4] === null) return 4;
  const corners = [0, 2, 6, 8].filter((index) => board[index] === null);
  if (corners.length > 0) return corners[randomIndex(corners.length, rand)];
  return empty[randomIndex(empty.length, rand)];
}

/* ------------------------------ Scoring ----------------------------- */

/** Combo multiplier: x1 for a fresh streak, up to x5 for long streaks. */
export function comboMultiplier(comboAfter: number): number {
  if (comboAfter <= 0) return 1;
  return Math.min(5, 1 + Math.floor((comboAfter - 1) / 2));
}

export function questionPoints(options: {
  base?: number;
  timeFraction?: number;
  comboAfter?: number;
  scoreMultiplier?: number;
  penalty?: number;
}): number {
  const { base = 100, timeFraction = 0, comboAfter = 1, scoreMultiplier = 1, penalty = 0 } = options;
  const fraction = Math.max(0, Math.min(1, timeFraction));
  const raw = Math.max(10, base + Math.round(50 * fraction) - penalty);
  return Math.max(5, Math.round(raw * comboMultiplier(comboAfter) * scoreMultiplier));
}

/* ------------------------------ Progress ---------------------------- */

export interface ArcadeProgress {
  plays: number;
  wins: number;
  best: Partial<Record<GameId, number>>;
  lastPlayed?: string;
}

export const EMPTY_ARCADE_PROGRESS: ArcadeProgress = { plays: 0, wins: 0, best: {} };

export function normalizeProgress(raw: unknown): ArcadeProgress {
  const data = raw && typeof raw === "object" ? (raw as Partial<ArcadeProgress>) : {};
  const best: Partial<Record<GameId, number>> = {};
  if (data.best && typeof data.best === "object") {
    for (const id of GAME_IDS) {
      const value = Number((data.best as Record<string, unknown>)[id]);
      if (Number.isFinite(value) && value > 0) best[id] = Math.floor(value);
    }
  }
  return {
    plays: Math.max(0, Math.floor(Number(data.plays) || 0)),
    wins: Math.max(0, Math.floor(Number(data.wins) || 0)),
    best,
    lastPlayed: typeof data.lastPlayed === "string" ? data.lastPlayed : undefined,
  };
}
