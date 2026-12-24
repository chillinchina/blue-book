/* Pure helpers for the Study kit page (catch-up plans, outlines, quotes, paraphrase checks, glossary, mixed quizzes). */

import { addDaysToKey, dateKeyToDay, daysBetweenKeys } from "./collegeTools";

/* ------------------------------ Catch-up plan (#27) ----------------------------- */

export interface CatchUpStep {
  date: string;
  label: string;
}

/** Split a topic list typed on one or more lines into clean, unique topics. */
export function splitTopics(text: string): string[] {
  const raw = String(text ?? "");
  let parts = raw.split(/[\n;]+/);
  if (parts.filter((part) => part.trim()).length <= 1) parts = raw.split(/[,\n;]+/);
  const seen = new Set<string>();
  const topics: string[] = [];
  for (const part of parts) {
    const clean = part
      .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    topics.push(clean);
    if (topics.length >= 24) break;
  }
  return topics;
}

/**
 * Build a small day-by-day catch-up schedule after a missed class.
 * Steps start with a "find what you missed" task and end with a self-quiz.
 * When a due date is given, the plan is squeezed into the days before it.
 */
export function buildCatchUpSchedule(input: {
  topics: string[];
  startDate: string;
  days: number;
  dueSoon?: string;
}): CatchUpStep[] {
  const startDay = dateKeyToDay(input.startDate);
  if (startDay === null) return [];
  let days = Math.max(1, Math.min(14, Math.floor(Number(input.days) || 1)));
  if (input.dueSoon) {
    const gap = daysBetweenKeys(input.startDate, input.dueSoon);
    if (gap !== null && gap >= 0) days = Math.max(1, Math.min(days, gap + 1));
  }
  const topics = (input.topics ?? [])
    .map((topic) => String(topic ?? "").replace(/\s+/g, " ").trim().slice(0, 160))
    .filter(Boolean)
    .slice(0, 24);
  const items: string[] = ["Check the slides, notes, or a classmate for what you missed"];
  if (topics.length > 0) for (const topic of topics) items.push(`Study: ${topic}`);
  else items.push("List the topics you missed from the syllabus or lecture");
  items.push("Make a short summary or flashcard set from your notes");
  items.push("Quiz yourself on the missed material");

  const perDay = Math.max(1, Math.ceil(items.length / days));
  const steps: CatchUpStep[] = [];
  items.forEach((label, index) => {
    const dayIndex = Math.min(days - 1, Math.floor(index / perDay));
    steps.push({ date: addDaysToKey(input.startDate, dayIndex), label });
  });
  return steps;
}

/* --------------------------- Essay outline library (#28) ------------------------ */

export interface OutlineSection {
  id: string;
  heading: string;
  points: string[];
}

export interface EssayOutline {
  id: string;
  title: string;
  thesis: string;
  sections: OutlineSection[];
  tags: string[];
  updatedAt: string;
}

/** Plain-text copy of an outline, ready to paste into a document. */
export function outlineToText(outline: Pick<EssayOutline, "title" | "thesis" | "sections" | "tags">): string {
  const lines: string[] = [];
  lines.push(outline.title.trim() || "Untitled outline");
  if (outline.thesis.trim()) lines.push(`Thesis: ${outline.thesis.trim()}`);
  if (outline.tags.length > 0) lines.push(`Tags: ${outline.tags.join(", ")}`);
  lines.push("");
  outline.sections.forEach((section, index) => {
    lines.push(`${index + 1}. ${section.heading.trim() || "Section"}`);
    for (const point of section.points) {
      if (point.trim()) lines.push(`   - ${point.trim()}`);
    }
  });
  return lines.join("\n").trimEnd();
}

/** Split an outline's bullet box into clean points. */
export function parseOutlinePoints(text: string): string[] {
  return String(text ?? "")
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/\s+/g, " ").trim().slice(0, 220))
    .filter(Boolean)
    .slice(0, 12);
}

/* ---------------------------- Source quote bank (#29) --------------------------- */

export interface QuoteItem {
  id: string;
  text: string;
  author: string;
  source: string;
  year: string;
  page: string;
  url: string;
  project: string;
  createdAt: string;
}

export type CitationStyle = "MLA" | "APA";

function tidyEnd(value: string): string {
  return value.trim().replace(/[.,]+$/, "");
}

/** Build a simple MLA or APA reference from the quote's source fields. */
export function formatCitation(
  quote: Pick<QuoteItem, "author" | "source" | "year" | "page" | "url">,
  style: CitationStyle = "MLA",
): string {
  const author = tidyEnd(quote.author ?? "");
  const source = tidyEnd(quote.source ?? "");
  const year = tidyEnd(quote.year ?? "");
  const page = String(quote.page ?? "").trim().replace(/^p(?:p)?\.?\s*/i, "");
  const url = String(quote.url ?? "").trim();
  if (!author && !source && !year && !page && !url) return "";

  if (style === "APA") {
    const parts: string[] = [];
    if (author) parts.push(`${author}${author.endsWith(".") ? "" : "."}`);
    if (year) parts.push(`(${year}).`);
    const rest = [source, page ? `p. ${page}` : ""].filter(Boolean).join(", ");
    if (rest) parts.push(`${rest}.`);
    if (url) parts.push(url);
    return parts.join(" ").trim() || (source ? `${source}.` : "");
  }

  const lead = author ? `${author}. ` : "";
  const container = [source, year, page ? `p. ${page}` : ""].filter(Boolean).join(", ");
  const body = container ? `${container}.` : "";
  const result = `${lead}${body}`.trim();
  return [result, url].filter(Boolean).join(" ").trim();
}

/** Quote text with its formatted citation, ready to paste into a paper. */
export function formatQuoteWithCitation(
  quote: Pick<QuoteItem, "text" | "author" | "source" | "year" | "page" | "url">,
  style: CitationStyle = "MLA",
): string {
  const text = quote.text.trim().replace(/^["“]|["”]$/g, "");
  const citation = formatCitation(quote, style);
  return citation ? `“${text}” — ${citation}` : `“${text}”`;
}

/** Search quotes by words and filter by project tag ("" shows every project). */
export function filterQuotes(quotes: QuoteItem[], query: string, project: string): QuoteItem[] {
  const q = query.trim().toLowerCase();
  const tag = project.trim();
  return quotes
    .filter((quote) => !tag || quote.project === tag)
    .filter((quote) => !q || `${quote.text} ${quote.author} ${quote.source} ${quote.project}`.toLowerCase().includes(q))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/* --------------------------- Paraphrase check (#30) ----------------------------- */

export type ParaphraseLevel = "low" | "medium" | "high";

export interface ParaphraseAnalysis {
  similarity: number;
  sharedPhrases: string[];
  level: ParaphraseLevel;
  advice: string[];
}

function contentWords(text: string): string[] {
  return (String(text ?? "").toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? []).slice(0, 800);
}

/**
 * Rough word-overlap comparison between a source and a paraphrase.
 * It finds shared five-word phrases and overlapping words. This is a study aid,
 * not a plagiarism detector.
 */
export function analyzeParaphrase(source: string, paraphrase: string, hasCitation = false): ParaphraseAnalysis {
  const src = contentWords(source);
  const para = contentWords(paraphrase);
  if (src.length === 0 || para.length === 0) {
    return { similarity: 0, sharedPhrases: [], level: "low", advice: ["Add both the source text and your paraphrase to check."] };
  }

  const srcCounts = new Map<string, number>();
  for (const word of src) srcCounts.set(word, (srcCounts.get(word) ?? 0) + 1);
  let matched = 0;
  for (const word of para) {
    const left = srcCounts.get(word) ?? 0;
    if (left > 0) {
      matched += 1;
      srcCounts.set(word, left - 1);
    }
  }

  const WINDOW = 5;
  const srcWindows = new Set<string>();
  for (let i = 0; i + WINDOW <= src.length; i += 1) srcWindows.add(src.slice(i, i + WINDOW).join(" "));
  const spans: { start: number; end: number }[] = [];
  for (let i = 0; i + WINDOW <= para.length; i += 1) {
    if (!srcWindows.has(para.slice(i, i + WINDOW).join(" "))) continue;
    const last = spans[spans.length - 1];
    if (last && i <= last.end) last.end = i + WINDOW;
    else spans.push({ start: i, end: i + WINDOW });
  }

  const phrases: string[] = [];
  let longest = 0;
  for (const span of spans) {
    const length = span.end - span.start;
    if (length > longest) longest = length;
    const phrase = para.slice(span.start, span.end).join(" ").slice(0, 140);
    if (phrase && !phrases.some((item) => item === phrase)) phrases.push(phrase);
  }

  const overlap = matched / para.length;
  const longShare = longest / para.length;
  const similarity = Math.round(Math.min(1, overlap * 0.6 + longShare * 0.4) * 100);
  const level: ParaphraseLevel = longest >= 6 || similarity >= 65 ? "high" : longest >= 4 || similarity >= 35 ? "medium" : "low";

  const advice: string[] = [];
  if (level === "high") {
    advice.push("This looks too close to the source. Read the source, look away, then write the idea from memory in your own sentence structure.");
  } else if (level === "medium") {
    advice.push("Some wording matches the source. Rewrite the shared phrases and change the sentence order.");
  } else {
    advice.push("The wording looks separate from the source. Check that you kept the meaning accurate.");
  }
  if (phrases.length > 0) advice.push("Reword the shared phrases above, or put exact words in quotation marks.");
  if (!hasCitation) advice.push("Add a citation (author, year, page) so readers know where the idea came from.");
  advice.push("This is a rough word-overlap check, not a plagiarism detector. Compare with the source yourself.");

  return { similarity, sharedPhrases: phrases.slice(0, 6), level, advice };
}

export function paraphraseLevelLabel(level: ParaphraseLevel): string {
  if (level === "high") return "Too close";
  if (level === "medium") return "Some overlap";
  return "Looks separate";
}

/* ------------------------------- Glossary (#32) -------------------------------- */

export interface GlossaryTerm {
  id: string;
  term: string;
  course: string;
  definition: string;
  example: string;
  createdAt: string;
}

/** Search term, definition, and example; "" course shows every course. Sorted A–Z. */
export function filterGlossary(terms: GlossaryTerm[], query = "", course = ""): GlossaryTerm[] {
  const q = query.trim().toLowerCase();
  const wanted = course.trim();
  return terms
    .filter((item) => !wanted || item.course === wanted)
    .filter((item) => !q || `${item.term} ${item.definition} ${item.example} ${item.course}`.toLowerCase().includes(q))
    .sort((a, b) => a.term.localeCompare(b.term, undefined, { sensitivity: "base" }) || a.course.localeCompare(b.course));
}

/** Plain-text glossary, one term per block. */
export function glossaryToText(terms: GlossaryTerm[]): string {
  return terms
    .map((item) => {
      const head = `${item.term}${item.course ? ` (${item.course})` : ""}: ${item.definition}`;
      return item.example.trim() ? `${head} — e.g. ${item.example.trim()}` : head;
    })
    .join("\n");
}

/* ----------------------------- Mixed quiz (#36) -------------------------------- */

export type BankQuestionType = "multiple-choice" | "short";

export interface BankQuestion {
  id: string;
  course: string;
  topic: string;
  type: BankQuestionType;
  question: string;
  options: string[];
  correctIndex: number;
  answer: string;
  explanation: string;
}

/** Small deterministic random generator so tests can repeat a mixed set. */
export function seededRandom(seed: number): () => number {
  let state = (Math.floor(Number(seed) || 0) + 0x6d2b79f5) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Pick up to `count` questions across the chosen courses, taking turns by course
 * so a mixed final-exam set has a little of each subject.
 */
export function pickMixedQuestions(
  bank: BankQuestion[],
  courses: string[],
  count: number,
  seed = 1,
): BankQuestion[] {
  const wanted = new Set(courses.map((course) => String(course ?? "").trim()).filter(Boolean));
  const pool = bank.filter((item) => item.question.trim() && (wanted.size === 0 || wanted.has(item.course)));
  const limit = Math.max(1, Math.min(50, Math.floor(Number(count) || 1)));
  const random = seededRandom(seed);

  const groups = new Map<string, BankQuestion[]>();
  for (const item of pool) {
    const key = item.course || "General";
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const keys = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  const shuffled = keys.map((key) => shuffle(groups.get(key) ?? [], random));

  const picked: BankQuestion[] = [];
  let index = 0;
  let progressed = true;
  while (picked.length < limit && progressed) {
    progressed = false;
    for (const group of shuffled) {
      if (index < group.length) {
        picked.push(group[index]);
        progressed = true;
        if (picked.length >= limit) break;
      }
    }
    index += 1;
  }
  return picked;
}

export function normalizeAnswerText(text: string): string {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isQuestionAnswerCorrect(item: BankQuestion, answer: number | string | undefined): boolean {
  if (answer === undefined || answer === null) return false;
  if (item.type === "multiple-choice") return typeof answer === "number" && answer === item.correctIndex;
  const expected = normalizeAnswerText(item.answer || item.options[item.correctIndex] || "");
  const given = normalizeAnswerText(String(answer));
  return expected.length > 0 && given.length > 0 && expected === given;
}

export function correctAnswerLabel(item: BankQuestion): string {
  if (item.type === "multiple-choice") return item.options[item.correctIndex] ?? item.answer ?? "";
  return item.answer || item.options[item.correctIndex] || "";
}

export interface MixedQuizResult {
  id: string;
  correct: boolean;
  correctAnswer: string;
}

/** Grade a mixed set. Multiple-choice answers are option indexes; short answers are text. */
export function gradeMixedQuiz(
  questions: BankQuestion[],
  answers: Record<string, number | string>,
): { correct: number; total: number; results: MixedQuizResult[] } {
  const results = questions.map((item) => ({
    id: item.id,
    correct: isQuestionAnswerCorrect(item, answers[item.id]),
    correctAnswer: correctAnswerLabel(item),
  }));
  return { correct: results.filter((item) => item.correct).length, total: results.length, results };
}
