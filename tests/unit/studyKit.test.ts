import { describe, expect, it } from "vitest";
import {
  analyzeParaphrase,
  buildCatchUpSchedule,
  correctAnswerLabel,
  filterGlossary,
  filterQuotes,
  formatCitation,
  formatQuoteWithCitation,
  glossaryToText,
  gradeMixedQuiz,
  isQuestionAnswerCorrect,
  outlineToText,
  paraphraseLevelLabel,
  parseOutlinePoints,
  pickMixedQuestions,
  splitTopics,
  type BankQuestion,
  type EssayOutline,
  type GlossaryTerm,
  type QuoteItem,
} from "../../apps/web/src/lib/studyKit";

/* ------------------------------ Catch-up plan ---------------------------- */

describe("catch-up plan helpers", () => {
  it("splits numbered lists, semicolons, and comma fallbacks into clean topics", () => {
    expect(splitTopics("1. Mitosis\n2. Meiosis\n- Mitosis")).toEqual(["Mitosis", "Meiosis"]);
    expect(splitTopics("Cell cycle; Genetics")).toEqual(["Cell cycle", "Genetics"]);
    expect(splitTopics("Cells, Tissues, Organs")).toEqual(["Cells", "Tissues", "Organs"]);
    expect(splitTopics("   ")).toEqual([]);
  });

  it("caps the topic list at 24 items", () => {
    const text = Array.from({ length: 40 }, (_, index) => `Topic ${index + 1}`).join("\n");
    expect(splitTopics(text)).toHaveLength(24);
  });

  it("builds a dated plan that starts with finding what was missed and ends with a self-quiz", () => {
    const steps = buildCatchUpSchedule({ topics: ["Mitosis", "Meiosis"], startDate: "2026-12-23", days: 3 });
    expect(steps[0]).toEqual({ date: "2026-12-23", label: "Check the slides, notes, or a classmate for what you missed" });
    expect(steps.map((step) => step.label)).toContain("Study: Mitosis");
    expect(steps.map((step) => step.label)).toContain("Study: Meiosis");
    expect(steps[steps.length - 1].label).toBe("Quiz yourself on the missed material");
    const dates = [...new Set(steps.map((step) => step.date))];
    expect(dates[0]).toBe("2026-12-23");
    expect(dates[dates.length - 1]).toBe("2026-12-25");
    expect(dates.length).toBeLessThanOrEqual(3);
  });

  it("still makes a plan when no topics are listed", () => {
    const steps = buildCatchUpSchedule({ topics: [], startDate: "2026-12-23", days: 2 });
    expect(steps.some((step) => step.label.includes("List the topics you missed"))).toBe(true);
    expect(steps.every((step) => step.label.length > 0 && /^2026-12-\d{2}$/.test(step.date))).toBe(true);
  });

  it("squeezes the plan into the days before a due date", () => {
    const steps = buildCatchUpSchedule({ topics: ["A", "B", "C", "D"], startDate: "2026-12-23", days: 7, dueSoon: "2026-12-24" });
    expect(steps.every((step) => step.date === "2026-12-23" || step.date === "2026-12-24")).toBe(true);
    expect(steps.some((step) => step.date === "2026-12-24")).toBe(true);
  });

  it("ignores past due dates, clamps days, and rejects bad start dates", () => {
    const late = buildCatchUpSchedule({ topics: ["A"], startDate: "2026-12-23", days: 99, dueSoon: "2026-12-01" });
    const dates = new Set(late.map((step) => step.date));
    expect(dates.size).toBe(4); // 4 steps clamp into their own days, max 14 days allowed
    const clamped = buildCatchUpSchedule({ topics: ["A", "B", "C", "D"], startDate: "2026-12-23", days: 0 });
    expect(new Set(clamped.map((step) => step.date)).size).toBe(1);
    expect(buildCatchUpSchedule({ topics: ["A"], startDate: "bad", days: 3 })).toEqual([]);
  });
});

/* --------------------------- Essay outline library ----------------------- */

describe("outline helpers", () => {
  const outline: EssayOutline = {
    id: "o1",
    title: "Climate essay",
    thesis: "Cities should plant trees for shade.",
    tags: ["climate", "policy"],
    updatedAt: "2026-12-23T10:00:00.000Z",
    sections: [
      { id: "s1", heading: "Intro", points: ["Hook about heat waves", "Thesis"] },
      { id: "s2", heading: "Evidence", points: [] },
    ],
  };

  it("turns an outline into clean text", () => {
    const text = outlineToText(outline);
    expect(text).toContain("Climate essay");
    expect(text).toContain("Thesis: Cities should plant trees for shade.");
    expect(text).toContain("Tags: climate, policy");
    expect(text).toContain("1. Intro");
    expect(text).toContain("   - Hook about heat waves");
    expect(text).toContain("2. Evidence");
  });

  it("uses a fallback title and section name", () => {
    const text = outlineToText({ title: "  ", thesis: "", tags: [], sections: [{ id: "s", heading: "", points: [] }] });
    expect(text).toContain("Untitled outline");
    expect(text).toContain("1. Section");
  });

  it("parses points from lines and bullets and caps the list", () => {
    expect(parseOutlinePoints("- One\n2. Two\n\n* Three")).toEqual(["One", "Two", "Three"]);
    const many = Array.from({ length: 20 }, (_, index) => `Point ${index + 1}`).join("\n");
    expect(parseOutlinePoints(many)).toHaveLength(12);
  });
});

/* ----------------------------- Quote bank -------------------------------- */

const quote: QuoteItem = {
  id: "q1",
  text: "The unexamined life is not worth living.",
  author: "Plato",
  source: "Apology",
  year: "399 BCE",
  page: "38",
  url: "https://example.org/apology",
  project: "Philosophy paper",
  createdAt: "2026-12-23T10:00:00.000Z",
};

describe("quote and citation helpers", () => {
  it("formats MLA and APA references from the fields given", () => {
    expect(formatCitation(quote, "MLA")).toBe("Plato. Apology, 399 BCE, p. 38. https://example.org/apology");
    expect(formatCitation(quote, "APA")).toBe("Plato. (399 BCE). Apology, p. 38. https://example.org/apology");
  });

  it("handles missing fields without inventing details", () => {
    expect(formatCitation({ author: "", source: "The Economist", year: "2025", page: "", url: "" }, "MLA")).toBe("The Economist, 2025.");
    expect(formatCitation({ author: "Jane Doe", source: "", year: "", page: "", url: "" }, "APA")).toBe("Jane Doe.");
    expect(formatCitation({ author: "", source: "", year: "", page: "", url: "" }, "MLA")).toBe("");
    expect(formatCitation({ author: "", source: "", year: "", page: "12", url: "" }, "MLA")).toBe("p. 12.");
  });

  it("quotes the text with its citation and strips wrapping quotes", () => {
    expect(formatQuoteWithCitation({ ...quote, page: "", url: "" }, "MLA")).toBe("“The unexamined life is not worth living.” — Plato. Apology, 399 BCE.");
    expect(formatQuoteWithCitation({ ...quote, text: "“Short.”", author: "", source: "", year: "", page: "", url: "" })).toBe("“Short.”");
  });

  it("filters quotes by project and search text, newest first", () => {
    const second: QuoteItem = { ...quote, id: "q2", text: "Know thyself.", project: "History paper", author: "Socrates", createdAt: "2026-12-24T10:00:00.000Z" };
    expect(filterQuotes([quote, second], "", "").map((item) => item.id)).toEqual(["q2", "q1"]);
    expect(filterQuotes([quote, second], "thyself", "").map((item) => item.id)).toEqual(["q2"]);
    expect(filterQuotes([quote, second], "", "Philosophy paper").map((item) => item.id)).toEqual(["q1"]);
    expect(filterQuotes([quote, second], "apology", "Philosophy paper").map((item) => item.id)).toEqual(["q1"]);
  });
});

/* --------------------------- Paraphrase check ---------------------------- */

describe("paraphrase overlap check", () => {
  const source = "Cities should plant more trees because shade lowers street temperatures during summer heat waves.";
  const copy = "Cities should plant more trees because shade lowers street temperatures during summer heat waves.";

  it("flags an exact copy as too close with every shared word", () => {
    const result = analyzeParaphrase(source, copy, true);
    expect(result.similarity).toBe(100);
    expect(result.level).toBe("high");
    expect(result.sharedPhrases[0]).toContain("should plant more trees");
    expect(result.advice.some((line) => line.includes("citation"))).toBe(false);
    expect(result.advice[result.advice.length - 1]).toContain("not a plagiarism detector");
  });

  it("passes a paraphrase with new wording and asks for a citation when missing", () => {
    const result = analyzeParaphrase(source, "Planting trees cools city blocks in hot weather by providing shade.", false);
    expect(result.level).toBe("low");
    expect(result.similarity).toBeLessThan(35);
    expect(result.advice.some((line) => line.includes("Add a citation"))).toBe(true);
    expect(paraphraseLevelLabel(result.level)).toBe("Looks separate");
  });

  it("catches one long reused phrase even when the rest is reworded", () => {
    const result = analyzeParaphrase(source, "As noted before, shade lowers street temperatures during summer heat waves in many neighborhoods.", true);
    expect(result.level).toBe("high");
    expect(result.sharedPhrases.some((phrase) => phrase.includes("shade lowers street temperatures"))).toBe(true);
  });

  it("handles empty inputs and labels levels", () => {
    const empty = analyzeParaphrase("", "Some text");
    expect(empty.similarity).toBe(0);
    expect(empty.advice[0]).toContain("Add both");
    expect(paraphraseLevelLabel("high")).toBe("Too close");
    expect(paraphraseLevelLabel("medium")).toBe("Some overlap");
  });
});

/* ------------------------------- Glossary -------------------------------- */

describe("glossary helpers", () => {
  const terms: GlossaryTerm[] = [
    { id: "t1", term: "Mitosis", course: "Biology", definition: "Cell division into two identical cells", example: "Skin repair", createdAt: "" },
    { id: "t2", term: "Osmosis", course: "Biology", definition: "Water moves across a membrane", example: "", createdAt: "" },
    { id: "t3", term: "Aliquot", course: "Chemistry", definition: "A measured portion of a sample", example: "", createdAt: "" },
  ];

  it("sorts alphabetically and filters by search text and course", () => {
    expect(filterGlossary(terms).map((item) => item.term)).toEqual(["Aliquot", "Mitosis", "Osmosis"]);
    expect(filterGlossary(terms, "membrane").map((item) => item.term)).toEqual(["Osmosis"]);
    expect(filterGlossary(terms, "", "Chemistry").map((item) => item.term)).toEqual(["Aliquot"]);
    expect(filterGlossary(terms, "bio", "Chemistry")).toEqual([]);
    expect(filterGlossary(terms, "SKIN").map((item) => item.term)).toEqual(["Mitosis"]);
  });

  it("formats a plain-text glossary", () => {
    const text = glossaryToText(filterGlossary(terms, "", "Biology"));
    expect(text).toContain("Mitosis (Biology): Cell division into two identical cells — e.g. Skin repair");
    expect(text).toContain("Osmosis (Biology): Water moves across a membrane");
    expect(text).not.toContain("Aliquot");
  });
});

/* ------------------------------ Mixed quiz ------------------------------- */

function question(id: string, course: string, overrides: Partial<BankQuestion> = {}): BankQuestion {
  return {
    id,
    course,
    topic: "",
    type: "multiple-choice",
    question: `Question ${id}?`,
    options: ["A", "B", "C", "D"],
    correctIndex: 1,
    answer: "B",
    explanation: "",
    ...overrides,
  };
}

describe("mixed-course quiz helpers", () => {
  const bank = [
    question("bio-1", "Biology"),
    question("bio-2", "Biology"),
    question("bio-3", "Biology"),
    question("chem-1", "Chemistry", { type: "short", options: [], correctIndex: 0, answer: "Covalent bond" }),
    question("chem-2", "Chemistry"),
    question("hist-1", "History"),
  ];

  it("takes turns across selected courses", () => {
    const picked = pickMixedQuestions(bank, ["Biology", "Chemistry"], 4, 7);
    expect(picked).toHaveLength(4);
    expect(picked.filter((item) => item.course === "Biology")).toHaveLength(2);
    expect(picked.filter((item) => item.course === "Chemistry")).toHaveLength(2);
    expect(picked.some((item) => item.course === "History")).toBe(false);
    expect(picked[0].course).not.toBe(picked[1].course);
  });

  it("uses every course when no course filter is given and respects the count", () => {
    expect(pickMixedQuestions(bank, [], 20, 3)).toHaveLength(6);
    expect(pickMixedQuestions(bank, [], 2, 3)).toHaveLength(2);
    expect(new Set(pickMixedQuestions(bank, [], 6, 3).map((item) => item.course)).size).toBe(3);
  });

  it("is repeatable for the same seed and can change with a different seed", () => {
    const first = pickMixedQuestions(bank, ["Biology"], 3, 42).map((item) => item.id);
    const second = pickMixedQuestions(bank, ["Biology"], 3, 42).map((item) => item.id);
    expect(first).toEqual(second);
    const seeds = [1, 2, 3, 4, 5, 6].map((seed) => pickMixedQuestions(bank, ["Biology"], 3, seed).map((item) => item.id).join(","));
    expect(new Set(seeds).size).toBeGreaterThan(1);
  });

  it("ignores blank questions and returns an empty list for an unknown course", () => {
    expect(pickMixedQuestions([question("blank", "Biology", { question: "  " })], ["Biology"], 5)).toEqual([]);
    expect(pickMixedQuestions(bank, ["Math"], 5)).toEqual([]);
  });

  it("grades multiple-choice and short answers, treating missing answers as wrong", () => {
    const mc = bank[0];
    const short = bank[3];
    expect(isQuestionAnswerCorrect(mc, 1)).toBe(true);
    expect(isQuestionAnswerCorrect(mc, 0)).toBe(false);
    expect(isQuestionAnswerCorrect(mc, "B")).toBe(false);
    expect(isQuestionAnswerCorrect(mc, undefined)).toBe(false);
    expect(isQuestionAnswerCorrect(short, "  covalent bond ")).toBe(true);
    expect(isQuestionAnswerCorrect(short, "Covalent bonds")).toBe(false);
    expect(correctAnswerLabel(mc)).toBe("B");
    expect(correctAnswerLabel(short)).toBe("Covalent bond");

    const graded = gradeMixedQuiz(bank.slice(0, 2).concat(short), { "bio-1": 1, "bio-2": 0, "chem-1": "Covalent bond" });
    expect(graded.correct).toBe(2);
    expect(graded.total).toBe(3);
    expect(graded.results.map((item) => item.correct)).toEqual([true, false, true]);
    expect(graded.results[1].correctAnswer).toBe("B");
  });
});
