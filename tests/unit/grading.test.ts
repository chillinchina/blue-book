import { describe, expect, it } from "vitest";
import {
  INCOMPLETE_GRADE_MESSAGE,
  MISSING_GRADE_FIELDS,
  gradeWithRetry,
  normalizeEssayGrade,
  normalizeOpenGrade,
} from "../../apps/server/src/ai/grading";

describe("grading reply validation", () => {
  it("keeps a valid short-answer grade and cleans its lists", () => {
    expect(normalizeOpenGrade({ score: 82, correct: true, feedback: "  Clear idea.  ", missing: ["Calvin cycle", "", 7] })).toEqual({
      score: 82,
      correct: true,
      feedback: "Clear idea.",
      missing: ["Calvin cycle"],
    });
  });

  it("accepts a numeric string score and derives correct only when it is missing", () => {
    expect(normalizeOpenGrade({ score: "55", feedback: "Close." })).toEqual({ score: 55, correct: false, feedback: "Close.", missing: [] });
    expect(normalizeOpenGrade({ score: "75", correct: false, feedback: "Good." })?.correct).toBe(false);
  });

  it("clamps out-of-range scores and keeps correct consistent with them", () => {
    expect(normalizeOpenGrade({ score: 150, correct: false, feedback: "Off the scale." })).toMatchObject({ score: 100, correct: true });
    expect(normalizeOpenGrade({ score: -20, correct: true, feedback: "Below zero." })).toMatchObject({ score: 0, correct: false });
  });

  it("rejects short-answer grades with no score or no feedback", () => {
    for (const bad of [null, {}, { feedback: "Good." }, { score: 80 }, { score: 80, feedback: "   " }, { score: "high", feedback: "Good." }, { score: null, feedback: "Good." }]) {
      expect(normalizeOpenGrade(bad)).toBeNull();
    }
  });

  it("keeps an essay grade and drops unusable rubric rows", () => {
    const grade = normalizeEssayGrade({
      score: 88,
      feedback: "  Strong argument.  ",
      rubric: [
        { criterion: "Thesis", score: 90, feedback: "Clear." },
        { criterion: "", score: 80, feedback: "No name." },
        { criterion: "Evidence", score: "bad", feedback: "No score." },
        { criterion: "Analysis", score: "70", feedback: "Good." },
        { criterion: "Style", score: 130, feedback: "Over the limit." },
      ],
      strengths: ["Uses evidence", ""],
      improvements: ["Tighten the ending"],
    });
    expect(grade).toEqual({
      score: 88,
      feedback: "Strong argument.",
      rubric: [
        { criterion: "Thesis", score: 90, feedback: "Clear." },
        { criterion: "Analysis", score: 70, feedback: "Good." },
        { criterion: "Style", score: 100, feedback: "Over the limit." },
      ],
      strengths: ["Uses evidence"],
      improvements: ["Tighten the ending"],
    });
  });

  it("rejects essay grades with no score, no feedback, or no usable rubric row", () => {
    for (const bad of [
      null,
      {},
      { score: 80, rubric: [] },
      { feedback: "Nice essay." },
      { score: 80, feedback: "" },
      { score: 80, feedback: "Good essay." },
      { score: 80, feedback: "Good essay.", rubric: [] },
      { score: 80, feedback: "Good essay.", rubric: [{ criterion: "", score: 80, feedback: "No name." }, { criterion: "Evidence", score: "bad", feedback: "No score." }] },
    ]) {
      expect(normalizeEssayGrade(bad)).toBeNull();
    }
  });
});

describe("grading retry", () => {
  it("retries once when the provider rejects an incomplete grade through the validator", async () => {
    const replies = [{ feedback: "No score." }, { score: 84, correct: true, feedback: "Good answer." }];
    let calls = 0;
    const result = await gradeWithRetry("grade_open", async (validate) => {
      const reply = replies[calls];
      calls += 1;
      validate(reply);
      return reply;
    });
    expect(calls).toBe(2);
    expect(result).toEqual({ score: 84, correct: true, feedback: "Good answer." });
  });

  it("retries once when the provider returns an incomplete grade without throwing", async () => {
    let calls = 0;
    const result = await gradeWithRetry("essay_grade", async () => {
      calls += 1;
      return calls === 1
        ? { score: 70, feedback: "Solid." }
        : { score: 70, feedback: "Solid.", rubric: [{ criterion: "Clarity", score: 70, feedback: "Clear." }] };
    });
    expect(calls).toBe(2);
    expect(result).toEqual({ score: 70, feedback: "Solid.", rubric: [{ criterion: "Clarity", score: 70, feedback: "Clear." }] });
  });

  it("retries after a combined gateway error that names the missing fields", async () => {
    let calls = 0;
    const result = await gradeWithRetry("essay_grade", async (validate) => {
      calls += 1;
      if (calls === 1) throw new Error(`Free AI could not complete that request. ${MISSING_GRADE_FIELDS}`);
      const reply = { score: 91, feedback: "Great essay.", rubric: [{ criterion: "Thesis", score: 91, feedback: "Strong." }] };
      validate(reply);
      return reply;
    });
    expect(calls).toBe(2);
    expect(result).toEqual({ score: 91, feedback: "Great essay.", rubric: [{ criterion: "Thesis", score: 91, feedback: "Strong." }] });
  });

  it("stops with a clear message after two incomplete replies", async () => {
    let calls = 0;
    await expect(
      gradeWithRetry("grade_open", async () => {
        calls += 1;
        return { feedback: "No score." };
      }),
    ).rejects.toThrow(INCOMPLETE_GRADE_MESSAGE);
    expect(calls).toBe(2);
  });

  it("does not retry other provider errors", async () => {
    let calls = 0;
    await expect(
      gradeWithRetry("grade_open", async () => {
        calls += 1;
        throw new Error("Rate limit reached");
      }),
    ).rejects.toThrow("Rate limit reached");
    expect(calls).toBe(1);
  });
});
