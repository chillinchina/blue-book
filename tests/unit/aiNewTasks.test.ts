import { describe, expect, it } from "vitest";
import { mockStructured } from "../../apps/server/src/ai/mock";

describe("mock explain_back task", () => {
  it("returns the required shape and strengths", () => {
    const result = mockStructured("explain_back", {
      concept: "Mitochondria",
      reference: "Mitochondria are the powerhouse of the cell. They produce ATP through cellular respiration.",
      explanation: "They make energy for the cell.",
    }) as { summary: string; strengths: string[]; gaps: { gap: string; correction: string }[]; followUp: string };

    expect(typeof result.summary).toBe("string");
    expect(result.strengths.length).toBeGreaterThan(0);
    expect(Array.isArray(result.gaps)).toBe(true);
    expect(typeof result.followUp).toBe("string");
  });

  it("points to missing key ideas with a correction from the card", () => {
    const result = mockStructured("explain_back", {
      concept: "Mitochondria",
      reference: "Mitochondria are the powerhouse of the cell. They produce ATP through cellular respiration.",
      explanation: "They make energy for the cell.",
    }) as { summary: string; gaps: { gap: string; correction: string }[] };

    expect(result.gaps.length).toBeGreaterThan(0);
    expect(result.gaps.length).toBeLessThanOrEqual(3);
    expect(result.gaps[0].gap).toMatch(/did not mention/i);
    expect(result.gaps[0].correction.length).toBeGreaterThan(10);
    expect(result.summary).toMatch(/missing/i);
  });

  it("finds no gaps when the explanation covers the reference ideas", () => {
    const result = mockStructured("explain_back", {
      concept: "Mitochondria",
      reference: "Mitochondria are the powerhouse of the cell. They produce ATP through cellular respiration.",
      explanation: "Mitochondria are the powerhouse of the cell. They produce ATP through cellular respiration.",
    }) as { summary: string; gaps: unknown[] };

    expect(result.gaps).toEqual([]);
    expect(result.summary).toMatch(/covers the main ideas/i);
  });

  it("handles a very short explanation", () => {
    const result = mockStructured("explain_back", {
      concept: "Photosynthesis",
      reference: "Plants use sunlight to turn water and carbon dioxide into glucose and oxygen.",
      explanation: "Energy.",
    }) as { summary: string; gaps: { correction: string }[] };

    expect(result.summary).toMatch(/too short/i);
    expect(result.gaps).toHaveLength(1);
    expect(result.gaps[0].correction).toMatch(/Photosynthesis/);
  });
});

describe("mock presentation_feedback task", () => {
  const transcript = "Today I will explain our project goals and why the team chose this design. ".repeat(6).trim();

  it("flags a fast pace and possible filler words", () => {
    const result = mockStructured("presentation_feedback", {
      transcript,
      durationSec: 60,
      targetMinutes: 3,
      targetWpm: 130,
      wpm: 190,
      wordCount: 84,
      fillerTotal: 7,
      fillers: [{ word: "um", count: 5 }, { word: "like", count: 2 }],
    }) as { summary: string; strengths: string[]; improvements: string[]; practicePlan: string };

    expect(result.summary).toMatch(/fast/i);
    expect(result.summary).toMatch(/filler/i);
    const improvements = result.improvements.join(" ");
    expect(improvements).toMatch(/slow down/i);
    expect(improvements).toMatch(/um/);
    expect(result.practicePlan).toMatch(/3-minute run/);
    expect(result.improvements.length).toBeLessThanOrEqual(3);
    expect(result.strengths.length).toBeGreaterThan(0);
  });

  it("uses the same slow band as the screen analyzer around 110 words per minute", () => {
    const result = mockStructured("presentation_feedback", {
      transcript,
      durationSec: 60,
      targetMinutes: 1,
      targetWpm: 130,
      wpm: 106,
      wordCount: 84,
      fillerTotal: 0,
      fillers: [],
    }) as { summary: string; improvements: string[] };

    expect(result.summary).toMatch(/slow/i);
    expect(result.improvements.join(" ")).toMatch(/lift your pace/i);
  });

  it("praises a steady pace with no common fillers", () => {
    const result = mockStructured("presentation_feedback", {
      transcript,
      durationSec: 60,
      targetMinutes: 1,
      targetWpm: 130,
      wpm: 132,
      wordCount: 84,
      fillerTotal: 0,
      fillers: [],
    }) as { summary: string; strengths: string[]; improvements: string[]; practicePlan: string };

    expect(result.summary).toMatch(/steady/i);
    expect(result.strengths.join(" ")).toMatch(/comfortable|no common filler/i);
    expect(result.improvements.length).toBeGreaterThan(0);
    expect(result.practicePlan).toMatch(/130/);
  });
});

describe("mock writing_feedback argument and transition checks", () => {
  it("flags an unclear argument with a question", () => {
    const result = mockStructured("writing_feedback", {
      kind: "paragraph",
      text: "Online classes should replace all lectures. Students need more freedom. This change helps everyone.",
    }) as { issues: { type: string; explanation: string; question: string }[]; revisedDraft: string | null };

    const issue = result.issues.find((item) => item.type === "unclear_argument");
    expect(issue).toBeDefined();
    expect(issue?.explanation).toMatch(/claim|reason|evidence/i);
    expect(issue?.question).toMatch(/why/i);
    expect(result.revisedDraft).toBeNull();
  });

  it("flags weak transitions such as add-on words", () => {
    const result = mockStructured("writing_feedback", {
      kind: "paragraph",
      text: "Sleep helps memory. Also, students who sleep seven hours report better focus. Another thing, late nights hurt test scores.",
    }) as { issues: { type: string; question: string }[]; revisedDraft: string | null };

    const issue = result.issues.find((item) => item.type === "weak_transition");
    expect(issue).toBeDefined();
    expect(issue?.question).toMatch(/link|example|result/i);
    expect(result.revisedDraft).toBeNull();
  });

  it("returns questions instead of rewriting the student's words", () => {
    const result = mockStructured("writing_feedback", {
      kind: "paragraph",
      text: "Social media is really good for staying in touch, but it can also affect sleep. Many students use their phones late at night because there is always something new to look at.",
    }) as { issues: { question: string }[]; revisedDraft: string | null };

    expect(result.issues.length).toBeGreaterThan(0);
    for (const issue of result.issues) expect(issue.question.length).toBeGreaterThan(8);
    expect(result.revisedDraft).toBeNull();
  });
});
