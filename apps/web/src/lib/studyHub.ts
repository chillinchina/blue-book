/* Pure helpers for the Study hub. No DOM and no network here, so they are easy to test. */
import { addDaysToKey, dateKeyLocal, dateKeyToDay } from "./collegeTools";
import { uid } from "./utils";

/* ------------------------------- Types -------------------------------- */

export type QuestionType = "multiple_choice" | "short_answer" | "essay";

export interface QuizQuestion {
  id: string;
  type: QuestionType;
  prompt: string;
  options: string[];
  correctIndex: number | null;
  answer: string;
  explanation: string;
  topic: string;
  page: number | null;
}

export interface PracticeExam {
  id: string;
  title: string;
  source: string;
  minutes: number;
  createdAt: string;
  questions: QuizQuestion[];
}

export interface ExamAttempt {
  id: string;
  examId: string;
  title: string;
  takenAt: string;
  correct: number;
  total: number;
  percent: number;
  seconds: number;
}

export interface MistakeCheck {
  at: string;
  result: "got" | "missed";
}

export interface MistakeItem {
  id: string;
  question: string;
  course: string;
  topic: string;
  why: string;
  fix: string;
  createdAt: string;
  stage: number;
  nextRetest: string;
  history: MistakeCheck[];
}

export interface TeachBackGap {
  gap: string;
  correction: string;
}

export interface TeachBackSession {
  id: string;
  concept: string;
  explanation: string;
  summary: string;
  strengths: string[];
  gaps: TeachBackGap[];
  followUp: string;
  method: "ai" | "local";
  createdAt: string;
}

export interface OcclusionLabel {
  id: string;
  name: string;
  detail: string;
}

export interface OcclusionSet {
  id: string;
  title: string;
  labels: OcclusionLabel[];
  lastScore: number | null;
  lastStudiedAt: string | null;
}

export interface FormulaItem {
  id: string;
  course: string;
  name: string;
  formula: string;
  when: string;
  createdAt: string;
}

export interface HubCard {
  id: string;
  front: string;
  back: string;
  deck: string;
  createdAt: string;
}

export type ParticipationType = "question" | "comment" | "office_hours" | "group" | "other";

export interface ParticipationEntry {
  id: string;
  course: string;
  date: string;
  type: ParticipationType;
  note: string;
  createdAt: string;
}

export interface OfficeQuestion {
  id: string;
  text: string;
  done: boolean;
}

export interface OfficeSession {
  id: string;
  course: string;
  professor: string;
  at: string;
  questions: OfficeQuestion[];
  createdAt: string;
}

export type StudyGroupStatus = "open" | "interested" | "joined";

export interface StudyGroup {
  id: string;
  course: string;
  place: string;
  when: string;
  contact: string;
  spots: string;
  status: StudyGroupStatus;
  createdAt: string;
}

export interface ChapterQuiz {
  id: string;
  book: string;
  chapter: string;
  fromPage: number;
  toPage: number;
  createdAt: string;
  questions: QuizQuestion[];
}

export interface StudyHubState {
  exams: PracticeExam[];
  attempts: ExamAttempt[];
  mistakes: MistakeItem[];
  teachBacks: TeachBackSession[];
  occlusionSets: OcclusionSet[];
  formulas: FormulaItem[];
  cards: HubCard[];
  participation: ParticipationEntry[];
  officeSessions: OfficeSession[];
  studyGroups: StudyGroup[];
  chapterQuizzes: ChapterQuiz[];
}

export const PARTICIPATION_TYPES: { value: ParticipationType; label: string }[] = [
  { value: "question", label: "Asked a question" },
  { value: "comment", label: "Added to discussion" },
  { value: "office_hours", label: "Went to office hours" },
  { value: "group", label: "Group work" },
  { value: "other", label: "Other" },
];

export const PARTICIPATION_LABEL: Record<ParticipationType, string> = {
  question: "Question",
  comment: "Discussion",
  office_hours: "Office hours",
  group: "Group work",
  other: "Other",
};

export const STUDY_GROUP_STATUS_LABEL: Record<StudyGroupStatus, string> = {
  open: "Open",
  interested: "Interested",
  joined: "Joined",
};

/** Days until the next retest after each success. The first retest is always 1 day later. */
export const RETEST_INTERVALS = [1, 3, 7, 16, 35] as const;

export const STUDY_HUB_LIMITS = {
  exams: 40,
  attempts: 100,
  mistakes: 300,
  teachBacks: 60,
  occlusionSets: 100,
  formulas: 300,
  cards: 500,
  participation: 400,
  officeSessions: 100,
  studyGroups: 100,
  chapterQuizzes: 40,
} as const;

/* --------------------------- AI result parsing ------------------------- */

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function cleanDateKey(value: unknown, fallback: string): string {
  return typeof value === "string" && dateKeyToDay(value) !== null ? value : fallback;
}

function cleanIso(value: unknown): string {
  const text = cleanText(value, 40);
  return text && !Number.isNaN(Date.parse(text)) ? text : new Date().toISOString();
}

/** Turn one raw question from AI or saved data into a safe question. Returns null if unusable. */
export function normalizeQuestion(raw: unknown, fallbackPage: number | null = null): QuizQuestion | null {
  const q = recordOf(raw);
  if (!q) return null;
  const prompt = cleanText(q.prompt ?? q.question, 2000);
  if (!prompt) return null;

  const rawOptions = Array.isArray(q.options) ? q.options : [];
  const options: string[] = [];
  for (const item of rawOptions) {
    const option = typeof item === "string" ? cleanText(item, 500) : "";
    if (option) options.push(option);
    if (options.length >= 6) break;
  }

  const rawType = q.type;
  let type: QuestionType;
  if (rawType === "short_answer" || rawType === "essay") type = rawType;
  else if (options.length >= 2) type = "multiple_choice";
  else type = "short_answer";

  let correctIndex: number | null = null;
  if (type === "multiple_choice") {
    if (options.length < 2) return null;
    const index = Number(q.correctIndex);
    if (Number.isInteger(index) && index >= 0 && index < options.length) {
      correctIndex = index;
    } else {
      const answerText = cleanText(q.answer, 500).toLowerCase();
      const found = answerText ? options.findIndex((option) => option.toLowerCase() === answerText) : -1;
      if (found >= 0) correctIndex = found;
    }
    if (correctIndex === null) return null;
  } else {
    options.length = 0;
  }

  const answer = cleanText(q.answer ?? q.sampleAnswer ?? (correctIndex !== null ? options[correctIndex] : ""), 2000);
  if (!answer) return null;

  const pageRaw = Number(q.page);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1
    ? Math.min(50_000, Math.round(pageRaw))
    : fallbackPage;

  return {
    id: cleanText(q.id, 80) || uid("q"),
    type,
    prompt,
    options,
    correctIndex,
    answer,
    explanation: cleanText(q.explanation, 2000),
    topic: cleanText(q.topic, 80),
    page,
  };
}

/** True when a question can be graded by picking one option. */
export function isQuestionGraded(question: QuizQuestion): boolean {
  return question.type === "multiple_choice" && question.correctIndex !== null && question.correctIndex >= 0 && question.correctIndex < question.options.length;
}

export function questionTypeLabel(type: QuestionType): string {
  return type === "multiple_choice" ? "Multiple choice" : type === "short_answer" ? "Short answer" : "Essay";
}

/**
 * Read the answer from an AI quiz task (or a saved quiz). Keeps only usable questions.
 * `multipleChoiceOnly` drops open questions that a timed auto-graded exam cannot check.
 */
export function sanitizeQuizQuestions(
  raw: unknown,
  options: { fallbackTitle?: string; multipleChoiceOnly?: boolean; page?: number | null } = {},
): { title: string; questions: QuizQuestion[]; dropped: number } {
  const source: Record<string, unknown> | null = Array.isArray(raw) ? { questions: raw } : recordOf(raw);
  if (!source) return { title: options.fallbackTitle ?? "Practice quiz", questions: [], dropped: 0 };
  const list = Array.isArray(source.questions) ? source.questions : Array.isArray(source.items) ? source.items : [];
  const questions: QuizQuestion[] = [];
  let dropped = 0;
  for (const item of list) {
    const question = normalizeQuestion(item, options.page ?? null);
    if (!question) {
      dropped += 1;
      continue;
    }
    if (options.multipleChoiceOnly && !isQuestionGraded(question)) {
      dropped += 1;
      continue;
    }
    questions.push(question);
    if (questions.length >= 30) break;
  }
  return {
    title: cleanText(source.title, 160) || options.fallbackTitle || "Practice quiz",
    questions,
    dropped,
  };
}

/** Read flashcards from an AI flashcards task or a saved card list. */
export function sanitizeFlashcards(raw: unknown, fallbackDeck = "Slides"): HubCard[] {
  const source: Record<string, unknown> | null = Array.isArray(raw) ? { cards: raw } : recordOf(raw);
  if (!source) return [];
  const list = Array.isArray(source.cards) ? source.cards : [];
  const cards: HubCard[] = [];
  for (const item of list) {
    const c = recordOf(item);
    if (!c) continue;
    const front = cleanText(c.front ?? c.term ?? c.question, 500);
    const back = cleanText(c.back ?? c.definition ?? c.answer, 1000);
    if (!front || !back) continue;
    cards.push({
      id: uid("card"),
      front,
      back,
      deck: cleanText(c.deck, 80) || fallbackDeck,
      createdAt: new Date().toISOString(),
    });
    if (cards.length >= 60) break;
  }
  return cards;
}

/* ------------------------------ Practice ------------------------------- */

export function createPracticeExam(input: { title?: string; source?: string; minutes?: number; questions: QuizQuestion[] }): PracticeExam {
  return {
    id: uid("exam"),
    title: cleanText(input.title, 160) || "Practice exam",
    source: cleanText(input.source, 12000),
    minutes: cleanInt(input.minutes, 15, 1, 180),
    createdAt: new Date().toISOString(),
    questions: input.questions.filter(isQuestionGraded).slice(0, 40).map((q) => ({ ...q })),
  };
}

/** Grade a multiple-choice exam from a map of question id to chosen option index. */
export function gradeExam(questions: QuizQuestion[], answers: Record<string, number | null | undefined>): { correct: number; total: number; percent: number } {
  const graded = questions.filter(isQuestionGraded);
  let correct = 0;
  for (const question of graded) {
    if (answers[question.id] === question.correctIndex) correct += 1;
  }
  const total = graded.length;
  return { correct, total, percent: total > 0 ? Math.round((correct / total) * 100) : 0 };
}

/* --------------------------- Mistake journal --------------------------- */

/** Next retest date and stage after a retest result. A miss goes back to a 1-day retest. */
export function nextRetestDate(todayKey: string, stage: number, result: "got" | "missed"): { nextRetest: string; stage: number } {
  const safeStage = cleanInt(stage, 0, 0, RETEST_INTERVALS.length);
  if (result === "missed") {
    return { nextRetest: addDaysToKey(todayKey, 1), stage: 0 };
  }
  const nextStage = Math.min(safeStage + 1, RETEST_INTERVALS.length);
  const days = RETEST_INTERVALS[Math.min(nextStage, RETEST_INTERVALS.length - 1)];
  return { nextRetest: addDaysToKey(todayKey, days), stage: nextStage };
}

export function mistakeDueState(nextRetest: string, todayKey: string): "overdue" | "today" | "upcoming" | "invalid" {
  const days = dateKeyToDay(nextRetest);
  if (days === null) return "invalid";
  const diff = days - (dateKeyToDay(todayKey) ?? days);
  if (diff < 0) return "overdue";
  if (diff === 0) return "today";
  return "upcoming";
}

/** Sort mistakes so due and overdue items come first, then the nearest retest date. */
export function sortMistakes(mistakes: MistakeItem[], todayKey: string): MistakeItem[] {
  const rank = (item: MistakeItem): number => {
    const state = mistakeDueState(item.nextRetest, todayKey);
    return state === "overdue" ? 0 : state === "today" ? 1 : state === "upcoming" ? 2 : 3;
  };
  return [...mistakes].sort((a, b) => rank(a) - rank(b) || a.nextRetest.localeCompare(b.nextRetest) || b.createdAt.localeCompare(a.createdAt));
}

/* --------------------------- Teach it back ----------------------------- */

const STOP_WORDS = new Set(
  (
    "and the for are but not you its our was were has had can may who how why use one two all any own out off too via per " +
    "about above after again against also although always among another answer because before being below between both could " +
    "doing down during each every first from further have having here into itself just like made make many might more most " +
    "much must near need never next none only onto other our ours over same should show since some such take than that " +
    "their theirs them then there these they thing think this those through time under until upon used uses using very " +
    "want watch were what when where which while will with within without would your yours"
  ).split(" "),
);

/**
 * Simple local check: which important words from the reference did the explanation mention?
 * This is a rough study aid, not a grade.
 */
export function keywordCoverage(reference: string, explanation: string): { keyTerms: string[]; covered: string[]; missed: string[]; percent: number } {
  const words = reference.toLowerCase().match(/[a-z][a-z0-9'-]{2,}/g) ?? [];
  const counts = new Map<string, number>();
  for (const raw of words) {
    const word = raw.replace(/^['-]+|['-]+$/g, "");
    if (word.length < 3 || STOP_WORDS.has(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  const keyTerms = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([word]) => word);
  const haystack = explanation.toLowerCase();
  const covered = keyTerms.filter((term) => haystack.includes(term));
  const missed = keyTerms.filter((term) => !haystack.includes(term));
  return {
    keyTerms,
    covered,
    missed,
    percent: keyTerms.length > 0 ? Math.round((covered.length / keyTerms.length) * 100) : 0,
  };
}

/** Turn an explain_back AI result (or saved data) into a safe shape. */
export function normalizeTeachBackResult(raw: unknown): { summary: string; strengths: string[]; gaps: TeachBackGap[]; followUp: string } {
  const value = recordOf(raw);
  if (!value) return { summary: "", strengths: [], gaps: [], followUp: "" };
  const strengths: string[] = [];
  if (Array.isArray(value.strengths)) {
    for (const item of value.strengths) {
      const text = typeof item === "string" ? cleanText(item, 400) : "";
      if (text) strengths.push(text);
      if (strengths.length >= 10) break;
    }
  }
  const gaps: TeachBackGap[] = [];
  if (Array.isArray(value.gaps)) {
    for (const item of value.gaps) {
      const g = recordOf(item);
      if (!g) continue;
      const gap = cleanText(g.gap, 400);
      const correction = cleanText(g.correction, 600);
      if (gap || correction) gaps.push({ gap, correction });
      if (gaps.length >= 12) break;
    }
  }
  return {
    summary: cleanText(value.summary, 1500),
    strengths,
    gaps,
    followUp: cleanText(value.followUp, 600),
  };
}

/** Build gap rows from a local keyword check when AI is not available. */
export function localTeachBackGaps(reference: string, explanation: string): TeachBackGap[] {
  const coverage = keywordCoverage(reference, explanation);
  return coverage.missed.map((term) => ({ gap: `You did not mention “${term}”.`, correction: "Check your notes and add this idea in your own words." }));
}

/* --------------------------- Formula sheets ---------------------------- */

export function formulaSheetText(items: FormulaItem[]): string {
  if (items.length === 0) return "";
  const groups = new Map<string, FormulaItem[]>();
  for (const item of items) {
    const key = item.course.trim() || "General";
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const blocks: string[] = [];
  for (const [course, list] of groups) {
    const lines = [`== ${course} ==`];
    for (const item of list) {
      lines.push(`${item.name}: ${item.formula}`);
      if (item.when) lines.push(`  When to use: ${item.when}`);
    }
    blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}

/* ------------------------- Slides and PPTX ----------------------------- */

function decodeXmlEntities(value: string): string {
  const safeCodePoint = (code: number): string => {
    try {
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    } catch {
      return "";
    }
  };
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(Number(dec)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Pull the visible text runs (<a:t>) out of one PowerPoint slide's XML. */
export function slideTextFromXml(xml: string): string {
  if (typeof xml !== "string" || !xml) return "";
  const runs: string[] = [];
  const pattern = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    const text = decodeXmlEntities(match[1]).trim();
    if (text) runs.push(text);
  }
  return runs.join(" ").replace(/\s+/g, " ").trim();
}

/** Slide XML paths in presentation order (numeric, not text order). */
export function orderSlidePaths(paths: string[]): string[] {
  return paths
    .map((path) => ({ path, match: /^ppt\/slides\/slide(\d+)\.xml$/i.exec(path) }))
    .filter((item): item is { path: string; match: RegExpExecArray } => item.match !== null)
    .sort((a, b) => Number(a.match[1]) - Number(b.match[1]))
    .map((item) => item.path);
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

function listZipEntries(buffer: ArrayBuffer): ZipEntry[] {
  const view = new DataView(buffer);
  let eocd = -1;
  const earliest = Math.max(0, buffer.byteLength - 65_557);
  for (let offset = buffer.byteLength - 22; offset >= earliest; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("This file is not a valid PPTX (ZIP) file.");
  const count = view.getUint16(eocd + 10, true);
  let pointer = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count && pointer + 46 <= buffer.byteLength; index += 1) {
    if (view.getUint32(pointer, true) !== 0x02014b50) break;
    const method = view.getUint16(pointer + 10, true);
    const compressedSize = view.getUint32(pointer + 20, true);
    const nameLength = view.getUint16(pointer + 28, true);
    const extraLength = view.getUint16(pointer + 30, true);
    const commentLength = view.getUint16(pointer + 32, true);
    const localOffset = view.getUint32(pointer + 42, true);
    if (pointer + 46 + nameLength > buffer.byteLength) break;
    const name = decoder.decode(new Uint8Array(buffer, pointer + 46, nameLength));
    entries.push({ name, method, compressedSize, localOffset });
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function readZipEntry(buffer: ArrayBuffer, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(buffer);
  if (entry.localOffset + 30 > buffer.byteLength || view.getUint32(entry.localOffset, true) !== 0x04034b50) {
    throw new Error(`Could not read “${entry.name}” from the PPTX file.`);
  }
  const nameLength = view.getUint16(entry.localOffset + 26, true);
  const extraLength = view.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  if (start + entry.compressedSize > buffer.byteLength) throw new Error(`“${entry.name}” is incomplete in this PPTX file.`);
  const compressed = new Uint8Array(buffer, start, entry.compressedSize);
  if (entry.method === 0) return compressed;
  if (entry.method !== 8) throw new Error("This PPTX file uses a compression type this browser cannot read.");
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot unzip PPTX files. Paste the slide text instead.");
  }
  const stream = new DecompressionStream("deflate-raw");
  // Start reading before writing so a large slide cannot fill the stream buffer and stall.
  const response = new Response(stream.readable);
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(compressed).then(() => writer.close());
  const [, output] = await Promise.all([writePromise, response.arrayBuffer()]);
  return new Uint8Array(output);
}

/**
 * Read slide text from a .pptx file in the browser. The file never leaves the device.
 * Scanned or image-only slides have no text runs, so they come back in `skipped`.
 */
export async function extractPptxSlides(file: Blob): Promise<{ slides: string[]; skipped: number }> {
  const buffer = await file.arrayBuffer();
  const entries = listZipEntries(buffer);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const slidePaths = orderSlidePaths(entries.map((entry) => entry.name));
  if (slidePaths.length === 0) throw new Error("No slides were found in this PPTX file.");
  const decoder = new TextDecoder();
  const slides: string[] = [];
  let skipped = 0;
  for (const path of slidePaths) {
    const entry = byName.get(path);
    if (!entry) {
      skipped += 1;
      continue;
    }
    try {
      const bytes = await readZipEntry(buffer, entry);
      const text = slideTextFromXml(decoder.decode(bytes));
      if (text) slides.push(text);
      else skipped += 1;
    } catch (error) {
      if (error instanceof Error && /cannot unzip|compression type/.test(error.message)) throw error;
      skipped += 1;
    }
  }
  return { slides, skipped };
}

/* ------------------------------ Chapters ------------------------------- */

/** Read a page range like “112-140”, “p. 112–140”, or “112 to 140”. */
export function parsePageRange(input: string): { from: number; to: number } | null {
  const text = String(input ?? "").trim();
  if (!text) return null;
  const range = /(\d{1,5})\s*(?:-|–|—|to)\s*(\d{1,5})/i.exec(text);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (a < 1 || b < 1 || a > 50_000 || b > 50_000) return null;
    return { from: Math.min(a, b), to: Math.max(a, b) };
  }
  const single = /^(?:p\.?|pp\.?|page)?\s*(\d{1,5})$/i.exec(text);
  if (single) {
    const page = Number(single[1]);
    if (page < 1 || page > 50_000) return null;
    return { from: page, to: page };
  }
  return null;
}

export function formatPageRange(from: number, to: number): string {
  return from === to ? `p. ${from}` : `pp. ${from}–${to}`;
}

/* ----------------------------- Normalizing ----------------------------- */

function normalizeQuestions(raw: unknown, fallbackPage: number | null, limit = 30): QuizQuestion[] {
  if (!Array.isArray(raw)) return [];
  const questions: QuizQuestion[] = [];
  for (const item of raw) {
    const question = normalizeQuestion(item, fallbackPage);
    if (question) questions.push(question);
    if (questions.length >= limit) break;
  }
  return questions;
}

function normalizeExam(raw: unknown): PracticeExam | null {
  const value = recordOf(raw);
  if (!value) return null;
  const questions = normalizeQuestions(value.questions, null, 40).filter(isQuestionGraded);
  if (questions.length === 0) return null;
  return {
    id: cleanText(value.id, 80) || uid("exam"),
    title: cleanText(value.title, 160) || "Practice exam",
    source: cleanText(value.source, 12000),
    minutes: cleanInt(value.minutes, 15, 1, 180),
    createdAt: cleanIso(value.createdAt),
    questions,
  };
}

function normalizeAttempt(raw: unknown): ExamAttempt | null {
  const value = recordOf(raw);
  if (!value) return null;
  const total = cleanInt(value.total, 0, 0, 100);
  if (total === 0) return null;
  const correct = Math.min(total, cleanInt(value.correct, 0, 0, 100));
  return {
    id: cleanText(value.id, 80) || uid("try"),
    examId: cleanText(value.examId, 80),
    title: cleanText(value.title, 160) || "Practice exam",
    takenAt: cleanIso(value.takenAt),
    correct,
    total,
    percent: Math.round((correct / total) * 100),
    seconds: cleanInt(value.seconds, 0, 0, 86_400),
  };
}

function normalizeMistake(raw: unknown, todayKey: string): MistakeItem | null {
  const value = recordOf(raw);
  if (!value) return null;
  const question = cleanText(value.question, 1000);
  if (!question) return null;
  const history: MistakeCheck[] = [];
  if (Array.isArray(value.history)) {
    for (const item of value.history) {
      const h = recordOf(item);
      if (!h) continue;
      if (h.result !== "got" && h.result !== "missed") continue;
      history.push({ at: cleanIso(h.at), result: h.result });
      if (history.length >= 30) break;
    }
  }
  const stage = cleanInt(value.stage, 0, 0, RETEST_INTERVALS.length);
  return {
    id: cleanText(value.id, 80) || uid("mistake"),
    question,
    course: cleanText(value.course, 80),
    topic: cleanText(value.topic, 80),
    why: cleanText(value.why, 80),
    fix: cleanText(value.fix, 1000),
    createdAt: cleanIso(value.createdAt),
    stage,
    nextRetest: cleanDateKey(value.nextRetest, todayKey),
    history,
  };
}

function normalizeTeachBack(raw: unknown): TeachBackSession | null {
  const value = recordOf(raw);
  if (!value) return null;
  const concept = cleanText(value.concept, 160);
  const explanation = cleanText(value.explanation, 4000);
  if (!concept) return null;
  const result = normalizeTeachBackResult(value);
  return {
    id: cleanText(value.id, 80) || uid("explain"),
    concept,
    explanation,
    summary: result.summary,
    strengths: result.strengths,
    gaps: result.gaps,
    followUp: result.followUp,
    method: value.method === "local" ? "local" : "ai",
    createdAt: cleanIso(value.createdAt),
  };
}

function normalizeOcclusionSet(raw: unknown): OcclusionSet | null {
  const value = recordOf(raw);
  if (!value) return null;
  const title = cleanText(value.title, 160);
  if (!title) return null;
  const labels: OcclusionLabel[] = [];
  if (Array.isArray(value.labels)) {
    for (const item of value.labels) {
      const label = recordOf(item);
      if (!label) continue;
      const name = cleanText(label.name, 120);
      if (!name) continue;
      labels.push({ id: cleanText(label.id, 80) || uid("label"), name, detail: cleanText(label.detail, 400) });
      if (labels.length >= 40) break;
    }
  }
  if (labels.length === 0) return null;
  const scoreRaw = Number(value.lastScore);
  return {
    id: cleanText(value.id, 80) || uid("labels"),
    title,
    labels,
    lastScore: value.lastScore !== null && value.lastScore !== undefined && Number.isFinite(scoreRaw) ? Math.min(100, Math.max(0, Math.round(scoreRaw))) : null,
    lastStudiedAt: typeof value.lastStudiedAt === "string" && !Number.isNaN(Date.parse(value.lastStudiedAt)) ? value.lastStudiedAt : null,
  };
}

function normalizeFormula(raw: unknown): FormulaItem | null {
  const value = recordOf(raw);
  if (!value) return null;
  const name = cleanText(value.name, 120);
  const formula = cleanText(value.formula, 400);
  if (!name || !formula) return null;
  return {
    id: cleanText(value.id, 80) || uid("formula"),
    course: cleanText(value.course, 80),
    name,
    formula,
    when: cleanText(value.when, 300),
    createdAt: cleanIso(value.createdAt),
  };
}

function normalizeCard(raw: unknown): HubCard | null {
  const value = recordOf(raw);
  if (!value) return null;
  const front = cleanText(value.front, 500);
  const back = cleanText(value.back, 1000);
  if (!front || !back) return null;
  return {
    id: cleanText(value.id, 80) || uid("card"),
    front,
    back,
    deck: cleanText(value.deck, 80) || "Slides",
    createdAt: cleanIso(value.createdAt),
  };
}

function normalizeParticipation(raw: unknown, todayKey: string): ParticipationEntry | null {
  const value = recordOf(raw);
  if (!value) return null;
  const course = cleanText(value.course, 80);
  if (!course) return null;
  const rawType = value.type;
  const type: ParticipationType = PARTICIPATION_TYPES.some((item) => item.value === rawType) ? (rawType as ParticipationType) : "other";
  return {
    id: cleanText(value.id, 80) || uid("part"),
    course,
    date: cleanDateKey(value.date, todayKey),
    type,
    note: cleanText(value.note, 400),
    createdAt: cleanIso(value.createdAt),
  };
}

function normalizeOfficeSession(raw: unknown): OfficeSession | null {
  const value = recordOf(raw);
  if (!value) return null;
  const course = cleanText(value.course, 80);
  if (!course) return null;
  const questions: OfficeQuestion[] = [];
  if (Array.isArray(value.questions)) {
    for (const item of value.questions) {
      const q = recordOf(item);
      if (!q) continue;
      const text = cleanText(q.text, 400);
      if (!text) continue;
      questions.push({ id: cleanText(q.id, 80) || uid("oq"), text, done: q.done === true });
      if (questions.length >= 30) break;
    }
  }
  return {
    id: cleanText(value.id, 80) || uid("office"),
    course,
    professor: cleanText(value.professor, 100),
    at: cleanText(value.at, 40),
    questions,
    createdAt: cleanIso(value.createdAt),
  };
}

function normalizeStudyGroup(raw: unknown): StudyGroup | null {
  const value = recordOf(raw);
  if (!value) return null;
  const course = cleanText(value.course, 80);
  if (!course) return null;
  const status: StudyGroupStatus = value.status === "interested" || value.status === "joined" ? value.status : "open";
  return {
    id: cleanText(value.id, 80) || uid("group"),
    course,
    place: cleanText(value.place, 120),
    when: cleanText(value.when, 120),
    contact: cleanText(value.contact, 120),
    spots: cleanText(value.spots, 40),
    status,
    createdAt: cleanIso(value.createdAt),
  };
}

function normalizeChapterQuiz(raw: unknown): ChapterQuiz | null {
  const value = recordOf(raw);
  if (!value) return null;
  const fromPage = cleanInt(value.fromPage, 1, 1, 50_000);
  const toRaw = cleanInt(value.toPage, fromPage, 1, 50_000);
  const toPage = Math.max(fromPage, toRaw);
  const questions = normalizeQuestions(value.questions, fromPage, 30).map((question) => ({
    ...question,
    page: question.page !== null && question.page >= 1 ? question.page : fromPage,
  }));
  if (questions.length === 0) return null;
  return {
    id: cleanText(value.id, 80) || uid("chapter"),
    book: cleanText(value.book, 120) || "Textbook",
    chapter: cleanText(value.chapter, 160) || "Chapter",
    fromPage,
    toPage,
    createdAt: cleanIso(value.createdAt),
    questions,
  };
}

function normalizeList<T>(raw: unknown, limit: number, normalize: (value: unknown) => T | null): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (const item of raw) {
    const value = normalize(item);
    if (value) out.push(value);
    if (out.length >= limit) break;
  }
  return out;
}

export function emptyStudyToolsState(): StudyHubState {
  return {
    exams: [],
    attempts: [],
    mistakes: [],
    teachBacks: [],
    occlusionSets: [],
    formulas: [],
    cards: [],
    participation: [],
    officeSessions: [],
    studyGroups: [],
    chapterQuizzes: [],
  };
}

/** Make any saved payload safe to render. Unknown fields and bad rows are dropped, never thrown. */
export function normalizeStudyToolsState(raw: unknown): StudyHubState {
  const value = recordOf(raw);
  if (!value) return emptyStudyToolsState();
  const todayKey = dateKeyLocal();
  return {
    exams: normalizeList(value.exams, STUDY_HUB_LIMITS.exams, normalizeExam),
    attempts: normalizeList(value.attempts, STUDY_HUB_LIMITS.attempts, normalizeAttempt),
    mistakes: normalizeList(value.mistakes, STUDY_HUB_LIMITS.mistakes, (item) => normalizeMistake(item, todayKey)),
    teachBacks: normalizeList(value.teachBacks, STUDY_HUB_LIMITS.teachBacks, normalizeTeachBack),
    occlusionSets: normalizeList(value.occlusionSets, STUDY_HUB_LIMITS.occlusionSets, normalizeOcclusionSet),
    formulas: normalizeList(value.formulas, STUDY_HUB_LIMITS.formulas, normalizeFormula),
    cards: normalizeList(value.cards, STUDY_HUB_LIMITS.cards, normalizeCard),
    participation: normalizeList(value.participation, STUDY_HUB_LIMITS.participation, (item) => normalizeParticipation(item, todayKey)),
    officeSessions: normalizeList(value.officeSessions, STUDY_HUB_LIMITS.officeSessions, normalizeOfficeSession),
    studyGroups: normalizeList(value.studyGroups, STUDY_HUB_LIMITS.studyGroups, normalizeStudyGroup),
    chapterQuizzes: normalizeList(value.chapterQuizzes, STUDY_HUB_LIMITS.chapterQuizzes, normalizeChapterQuiz),
  };
}

/** Group saved slide cards by deck name so they can be sent to Flashcards as real decks. */
export function groupCardsByDeck(cards: Pick<HubCard, "deck" | "front" | "back">[]): { title: string; cards: { front: string; back: string }[] }[] {
  const groups = new Map<string, { front: string; back: string }[]>();
  for (const card of cards) {
    const front = String(card.front ?? "").trim();
    const back = String(card.back ?? "").trim();
    if (!front || !back) continue;
    const title = (String(card.deck ?? "").trim() || "Slides").slice(0, 80);
    const list = groups.get(title) ?? [];
    if (list.length < 200) list.push({ front, back });
    groups.set(title, list);
  }
  return Array.from(groups.entries()).map(([title, list]) => ({ title, cards: list })).slice(0, 10);
}

/** CSV text for POST /api/decks/import/csv (front,back columns with proper quoting). */
export function cardsToCsv(cards: { front: string; back: string }[]): string {
  const esc = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return ["front,back", ...cards.map((card) => `${esc(card.front)},${esc(card.back)}`)].join("\n");
}
