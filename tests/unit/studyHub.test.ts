import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import {
  cardsToCsv, createPracticeExam, emptyStudyToolsState, extractPptxSlides, formatPageRange, formulaSheetText, gradeExam, groupCardsByDeck,
  isQuestionGraded, keywordCoverage, localTeachBackGaps, mistakeDueState, nextRetestDate, normalizeQuestion,
  normalizeStudyToolsState, normalizeTeachBackResult, orderSlidePaths, parsePageRange, sanitizeFlashcards,
  sanitizeQuizQuestions, slideTextFromXml, sortMistakes,
  type MistakeItem, type QuizQuestion,
} from "../../apps/web/src/lib/studyHub";

function makeQuestion(overrides: Partial<QuizQuestion> = {}): QuizQuestion {
  return {
    id: "q1",
    type: "multiple_choice",
    prompt: "Which organelle makes ATP?",
    options: ["Nucleus", "Mitochondrion", "Ribosome", "Golgi"],
    correctIndex: 1,
    answer: "Mitochondrion",
    explanation: "Mitochondria make ATP.",
    topic: "Cells",
    page: null,
    ...overrides,
  };
}

function makeZip(files: { name: string; content: string }[], compress = false): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: { name: Uint8Array; offset: number; stored: number; original: number; method: number }[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const raw = encoder.encode(file.content);
    const data = compress ? new Uint8Array(deflateRawSync(raw)) : raw;
    const method = compress ? 8 : 0;
    const local = new Uint8Array(30 + name.length + data.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(8, method, true);
    dv.setUint32(18, data.length, true);
    dv.setUint32(22, raw.length, true);
    dv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    chunks.push(local);
    central.push({ name, offset, stored: data.length, original: raw.length, method });
    offset += local.length;
  }
  const centralOffset = offset;
  let centralSize = 0;
  for (const entry of central) {
    const header = new Uint8Array(46 + entry.name.length);
    const dv = new DataView(header.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(10, entry.method, true);
    dv.setUint32(20, entry.stored, true);
    dv.setUint32(24, entry.original, true);
    dv.setUint16(28, entry.name.length, true);
    dv.setUint32(42, entry.offset, true);
    header.set(entry.name, 46);
    chunks.push(header);
    centralSize += header.length;
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralOffset, true);
  chunks.push(eocd);
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    out.set(chunk, position);
    position += chunk.length;
  }
  return out;
}

describe("normalizeQuestion and quiz parsing", () => {
  it("keeps a valid multiple-choice question", () => {
    const question = normalizeQuestion({ prompt: "2 + 2?", options: ["3", "4", "5"], correctIndex: 1, explanation: "Basic addition", topic: "Math" });
    expect(question).not.toBeNull();
    expect(question?.correctIndex).toBe(1);
    expect(question?.answer).toBe("4");
    expect(isQuestionGraded(question!)).toBe(true);
  });

  it("finds the correct index from the answer text when the index is missing", () => {
    const question = normalizeQuestion({ type: "multiple_choice", prompt: "Capital of France?", options: ["Rome", "Paris", "Madrid"], answer: "Paris" });
    expect(question?.correctIndex).toBe(1);
  });

  it("drops a multiple-choice question with no usable answer", () => {
    expect(normalizeQuestion({ type: "multiple_choice", prompt: "Broken?", options: ["A", "B"], correctIndex: 9 })).toBeNull();
    expect(normalizeQuestion({ prompt: "", options: ["A", "B"], correctIndex: 0 })).toBeNull();
  });

  it("keeps a short-answer question with an answer and no options", () => {
    const question = normalizeQuestion({ type: "short_answer", prompt: "Explain osmosis.", answer: "Water moves across a membrane." });
    expect(question?.type).toBe("short_answer");
    expect(question?.options).toEqual([]);
    expect(question?.correctIndex).toBeNull();
    expect(isQuestionGraded(question!)).toBe(false);
  });

  it("sanitizes an AI quiz reply and reports dropped questions", () => {
    const parsed = sanitizeQuizQuestions({
      title: "Bio quiz",
      questions: [
        { type: "multiple_choice", prompt: "Q1", options: ["A", "B"], correctIndex: 0, answer: "A", explanation: "Because A" },
        { type: "short_answer", prompt: "Q2", answer: "An answer" },
        { type: "multiple_choice", prompt: "Broken", options: ["A"], correctIndex: 0 },
      ],
    }, { multipleChoiceOnly: true });
    expect(parsed.title).toBe("Bio quiz");
    expect(parsed.questions).toHaveLength(1);
    expect(parsed.dropped).toBe(2);
  });

  it("uses the fallback title and the fallback page on chapter questions", () => {
    const parsed = sanitizeQuizQuestions({ questions: [{ prompt: "Q", options: ["A", "B"], correctIndex: 0, answer: "A" }] }, { fallbackTitle: "Chapter 2", page: 112 });
    expect(parsed.title).toBe("Chapter 2");
    expect(parsed.questions[0].page).toBe(112);
  });

  it("caps parsed questions at 30", () => {
    const many = Array.from({ length: 40 }, (_, index) => ({ prompt: `Q${index}`, options: ["A", "B"], correctIndex: 0, answer: "A" }));
    expect(sanitizeQuizQuestions({ questions: many }).questions).toHaveLength(30);
  });

  it("returns an empty set for junk input", () => {
    expect(sanitizeQuizQuestions(null)).toEqual({ title: "Practice quiz", questions: [], dropped: 0 });
    expect(sanitizeQuizQuestions("nope").questions).toHaveLength(0);
  });
});

describe("practice exams", () => {
  it("grades a multiple-choice exam and skips unanswered questions", () => {
    const questions = [makeQuestion({ id: "a" }), makeQuestion({ id: "b", correctIndex: 2 }), makeQuestion({ id: "c", type: "short_answer", correctIndex: null, options: [] })];
    expect(gradeExam(questions, { a: 1, b: 0 })).toEqual({ correct: 1, total: 2, percent: 50 });
    expect(gradeExam(questions, {})).toEqual({ correct: 0, total: 2, percent: 0 });
  });

  it("creates a practice exam with clamped minutes and only graded questions", () => {
    const exam = createPracticeExam({
      title: "  Unit 2  ",
      minutes: 999,
      questions: [makeQuestion(), makeQuestion({ id: "open", type: "essay", options: [], correctIndex: null, answer: "An essay" })],
    });
    expect(exam.title).toBe("Unit 2");
    expect(exam.minutes).toBe(180);
    expect(exam.questions).toHaveLength(1);
    expect(exam.id).toMatch(/^exam_/);
  });

  it("falls back to a default title and minimum minutes", () => {
    const exam = createPracticeExam({ title: "   ", minutes: -4, questions: [makeQuestion()] });
    expect(exam.title).toBe("Practice exam");
    expect(exam.minutes).toBe(1);
  });
});

describe("mistake journal scheduling", () => {
  it("sets the first retest one day later and spaces successes out", () => {
    expect(nextRetestDate("2026-12-23", 0, "got")).toEqual({ nextRetest: "2026-12-26", stage: 1 });
    expect(nextRetestDate("2026-12-23", 1, "got")).toEqual({ nextRetest: "2026-12-30", stage: 2 });
    expect(nextRetestDate("2026-12-23", 2, "got")).toEqual({ nextRetest: "2027-01-08", stage: 3 });
    expect(nextRetestDate("2026-12-23", 4, "got").stage).toBe(5);
    expect(nextRetestDate("2026-12-23", 5, "got").nextRetest).toBe("2027-01-27");
  });

  it("resets a missed retest to tomorrow", () => {
    expect(nextRetestDate("2026-12-23", 4, "missed")).toEqual({ nextRetest: "2026-12-24", stage: 0 });
  });

  it("reports due states and sorts due items first", () => {
    expect(mistakeDueState("2026-12-22", "2026-12-23")).toBe("overdue");
    expect(mistakeDueState("2026-12-23", "2026-12-23")).toBe("today");
    expect(mistakeDueState("2026-12-28", "2026-12-23")).toBe("upcoming");
    expect(mistakeDueState("not-a-date", "2026-12-23")).toBe("invalid");

    const base: Omit<MistakeItem, "id" | "nextRetest"> = {
      question: "Q", course: "", topic: "", why: "concept", fix: "", createdAt: "2026-12-20T00:00:00.000Z", stage: 0, history: [],
    };
    const sorted = sortMistakes([
      { ...base, id: "later", nextRetest: "2026-12-30" },
      { ...base, id: "today", nextRetest: "2026-12-23" },
      { ...base, id: "overdue", nextRetest: "2026-12-21" },
    ], "2026-12-23");
    expect(sorted.map((item) => item.id)).toEqual(["overdue", "today", "later"]);
  });
});

describe("teach it back helpers", () => {
  it("finds important reference words that the explanation missed", () => {
    const coverage = keywordCoverage(
      "Mitochondria produce ATP through cellular respiration using oxygen and glucose.",
      "Mitochondria make ATP for the cell with oxygen.",
    );
    expect(coverage.keyTerms).toContain("mitochondria");
    expect(coverage.covered).toContain("mitochondria");
    expect(coverage.covered).toContain("atp");
    expect(coverage.covered).toContain("oxygen");
    expect(coverage.missed).toContain("glucose");
    expect(coverage.percent).toBeGreaterThan(0);
    expect(coverage.percent).toBeLessThan(100);
  });

  it("handles empty text without crashing", () => {
    expect(keywordCoverage("", "anything")).toEqual({ keyTerms: [], covered: [], missed: [], percent: 0 });
    expect(keywordCoverage("photosynthesis converts light energy", "")).toMatchObject({ covered: [], percent: 0 });
  });

  it("normalizes AI feedback and builds local gaps", () => {
    const result = normalizeTeachBackResult({
      summary: "Good start.",
      strengths: ["Used your own words", 42, ""],
      gaps: [{ gap: "Missed oxygen", correction: "Oxygen is the final electron acceptor." }, "bad row"],
      followUp: "What happens without oxygen?",
    });
    expect(result.strengths).toEqual(["Used your own words"]);
    expect(result.gaps).toHaveLength(1);
    expect(result.followUp).toBe("What happens without oxygen?");

    const gaps = localTeachBackGaps("Mitochondria produce ATP using glucose", "Mitochondria make ATP");
    expect(gaps.some((gap) => gap.gap.includes("glucose"))).toBe(true);
  });
});

describe("formula sheets", () => {
  it("groups formulas by course and keeps the use note", () => {
    const text = formulaSheetText([
      { id: "1", course: "PHYS 201", name: "Speed", formula: "v = d / t", when: "Constant speed", createdAt: "" },
      { id: "2", course: "", name: "Area", formula: "A = πr²", when: "", createdAt: "" },
      { id: "3", course: "PHYS 201", name: "Force", formula: "F = ma", when: "Net force", createdAt: "" },
    ]);
    expect(text).toContain("== PHYS 201 ==");
    expect(text).toContain("Speed: v = d / t");
    expect(text).toContain("When to use: Constant speed");
    expect(text).toContain("== General ==");
    expect(text).toContain("Area: A = πr²");
    expect(formulaSheetText([])).toBe("");
  });
});

describe("slides and PPTX helpers", () => {
  it("pulls text runs from slide XML and decodes entities", () => {
    const xml = `<?xml version="1.0"?><p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Cells &amp; Energy</a:t></a:r><a:r><a:t>  use ATP&#8212;fast</a:t></a:r></a:p><a:p><a:r><a:t>Second line</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
    expect(slideTextFromXml(xml)).toBe("Cells & Energy use ATP—fast Second line");
    expect(slideTextFromXml("<p:sld></p:sld>")).toBe("");
    expect(slideTextFromXml("")).toBe("");
  });

  it("orders slide paths by number, not by text", () => {
    const paths = ["ppt/slides/slide10.xml", "ppt/slides/_rels/slide2.xml.rels", "ppt/slides/slide1.xml", "ppt/slides/slide2.xml", "ppt/media/image1.png"];
    expect(orderSlidePaths(paths)).toEqual(["ppt/slides/slide1.xml", "ppt/slides/slide2.xml", "ppt/slides/slide10.xml"]);
  });

  it("extracts text from a stored-entry PPTX in slide order", async () => {
    const zip = makeZip([
      { name: "ppt/slides/slide10.xml", content: '<p:sld><a:t>Slide ten</a:t></p:sld>' },
      { name: "ppt/slides/slide2.xml", content: '<p:sld><a:t>Slide two</a:t></p:sld>' },
      { name: "ppt/slides/slide3.xml", content: '<p:sld><a:p></a:p></p:sld>' },
      { name: "ppt/presentation.xml", content: "<p:presentation/>" },
    ]);
    const result = await extractPptxSlides(new Blob([zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer]));
    expect(result.slides).toEqual(["Slide two", "Slide ten"]);
    expect(result.skipped).toBe(1);
  });

  it("extracts text from a compressed (deflate) PPTX", async () => {
    const zip = makeZip([
      { name: "ppt/slides/slide1.xml", content: '<p:sld><a:t>Compressed slide one</a:t></p:sld>' },
      { name: "ppt/slides/slide2.xml", content: '<p:sld><a:t>Compressed slide &amp; two</a:t></p:sld>' },
    ], true);
    const result = await extractPptxSlides(new Blob([zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer]));
    expect(result.slides).toEqual(["Compressed slide one", "Compressed slide & two"]);
    expect(result.skipped).toBe(0);
  });

  it("rejects files that are not ZIP archives", async () => {
    await expect(extractPptxSlides(new Blob(["not a zip"]))).rejects.toThrow(/valid PPTX/);
  });

  it("sanitizes flashcard replies", () => {
    const cards = sanitizeFlashcards({ cards: [
      { front: "ATP", back: "Cell energy" },
      { type: "cloze", front: "", back: "Missing front" },
      { front: "Only front" },
      { term: "Osmosis", definition: "Water movement" },
    ] }, "BIO");
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ front: "ATP", back: "Cell energy", deck: "BIO" });
    expect(cards[1]).toMatchObject({ front: "Osmosis", back: "Water movement" });
  });
});

describe("page ranges", () => {
  it("reads ranges, dashes, and single pages", () => {
    expect(parsePageRange("112-140")).toEqual({ from: 112, to: 140 });
    expect(parsePageRange("p. 88")).toEqual({ from: 88, to: 88 });
    expect(parsePageRange("210 to 224")).toEqual({ from: 210, to: 224 });
    expect(parsePageRange("140–112")).toEqual({ from: 112, to: 140 });
    expect(parsePageRange("")).toBeNull();
    expect(parsePageRange("chapter two")).toBeNull();
    expect(parsePageRange("0-10")).toBeNull();
  });

  it("formats pages for display", () => {
    expect(formatPageRange(10, 10)).toBe("p. 10");
    expect(formatPageRange(10, 12)).toBe("pp. 10–12");
  });
});

describe("normalizeStudyToolsState", () => {
  it("returns an empty state for junk input", () => {
    expect(normalizeStudyToolsState(null)).toEqual(emptyStudyToolsState());
    expect(normalizeStudyToolsState("bad")).toEqual(emptyStudyToolsState());
    expect(normalizeStudyToolsState({ exams: "no" }).exams).toEqual([]);
  });

  it("keeps good rows and drops bad ones", () => {
    const state = normalizeStudyToolsState({
      formulas: [
        { id: "f1", course: "MATH", name: "Slope", formula: "m = Δy/Δx", when: "Lines" },
        { id: "f2", name: "", formula: "x" },
        "junk",
      ],
      mistakes: [
        { id: "m1", question: "What is entropy?", nextRetest: "2026-12-24", stage: 99, history: [{ result: "got" }, { result: "nope" }] },
        { id: "m2", question: "" },
      ],
      participation: [{ id: "p1", course: "BIO", type: "question", date: "2026-12-23" }, { id: "p2", course: "", type: "question" }],
      occlusionSets: [
        { id: "o1", title: "Cell", labels: [{ name: "Nucleus", detail: "Holds DNA" }], lastScore: 140 },
        { id: "o2", title: "Empty", labels: [] },
      ],
      studyGroups: [{ id: "g1", course: "CHEM", status: "weird" }],
      cards: [{ id: "c1", front: "ATP", back: "Energy" }],
    });
    expect(state.formulas).toHaveLength(1);
    expect(state.formulas[0].name).toBe("Slope");
    expect(state.mistakes).toHaveLength(1);
    expect(state.mistakes[0].stage).toBe(5);
    expect(state.mistakes[0].history).toEqual([{ at: expect.any(String), result: "got" }]);
    expect(state.participation).toHaveLength(1);
    expect(state.occlusionSets).toHaveLength(1);
    expect(state.occlusionSets[0].lastScore).toBe(100);
    expect(state.studyGroups[0].status).toBe("open");
    expect(state.cards[0].deck).toBe("Slides");
  });

  it("caps large lists", () => {
    const many = Array.from({ length: 600 }, (_, index) => ({ id: `f${index}`, name: `F${index}`, formula: "x = 1" }));
    expect(normalizeStudyToolsState({ formulas: many }).formulas).toHaveLength(300);
  });

  it("filters practice exams down to gradable questions", () => {
    const state = normalizeStudyToolsState({
      exams: [{ id: "e1", title: "Exam", minutes: 20, questions: [
        { prompt: "Q1", options: ["A", "B"], correctIndex: 0, answer: "A" },
        { prompt: "Q2", answer: "Open answer" },
      ] }],
    });
    expect(state.exams).toHaveLength(1);
    expect(state.exams[0].questions).toHaveLength(1);
  });

  it("groups slide cards by deck and builds a quoted CSV for Flashcards import", () => {
    const groups = groupCardsByDeck([
      { deck: "BIO 101", front: "Mitosis", back: "Cell division" },
      { deck: "BIO 101", front: "Say \"hello\"", back: "Line one\nline two" },
      { deck: "", front: "No deck", back: "Goes to Slides" },
      { deck: "BIO 101", front: "  ", back: "Dropped" },
    ]);
    expect(groups.map((group) => [group.title, group.cards.length])).toEqual([["BIO 101", 2], ["Slides", 1]]);
    expect(cardsToCsv(groups[0].cards)).toBe(
      'front,back\nMitosis,Cell division\n"Say ""hello""","Line one\nline two"',
    );
    expect(cardsToCsv([]).split("\n")).toEqual(["front,back"]);
  });
});
