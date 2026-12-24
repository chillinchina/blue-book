import { describe, expect, it } from "vitest";
import type { GradeCategory } from "@bluebook/shared";
import {
  NEXT_LETTER,
  computeNextItemNeed,
  explainGrades,
  forecastCourseGrade,
  forecastSemesterGpa,
} from "../../apps/web/src/lib/gradeTools";
import {
  DEFAULT_PAGES_PER_HOUR,
  clampPagesPerHour,
  formatReadingMinutes,
  minutesForPages,
  pagesPerNightNeeded,
  readingPace,
} from "../../apps/web/src/lib/readingTime";

describe("computeNextItemNeed", () => {
  it("finds the score needed on the next quiz when the target is reachable", () => {
    // 80% on 50 graded points = 40 earned. Other ungraded work (40 points) assumed at 80% = 32.
    // Target 80% of 100 = 80 points. 80 - 40 - 32 = 8 points from the 10-point quiz = 80%.
    const result = computeNextItemNeed({ currentPercent: 80, gradedWeight: 50, totalWeight: 100, itemWeight: 10, targetPercent: 80 });
    expect(result.possible).toBe(true);
    expect(result.alreadySecured).toBe(false);
    expect(result.neededPercent).toBe(80);
    expect(result.message).toContain("80%");
  });

  it("says when a target is out of reach on one quiz", () => {
    // Current 80 on 50 graded points; target 83 overall needs 110% on a 10% quiz.
    const result = computeNextItemNeed({ currentPercent: 80, gradedWeight: 50, totalWeight: 100, itemWeight: 10, targetPercent: 83 });
    expect(result.possible).toBe(false);
    expect(result.neededPercent).toBe(110);
    expect(result.message).toContain("above 100%");
  });

  it("says when the target is already secured", () => {
    const result = computeNextItemNeed({ currentPercent: 90, gradedWeight: 60, totalWeight: 100, itemWeight: 10, targetPercent: 80 });
    expect(result.possible).toBe(true);
    expect(result.alreadySecured).toBe(true);
    expect(result.neededPercent).toBe(0);
  });

  it("uses the target as a guide when nothing is graded yet", () => {
    const result = computeNextItemNeed({ currentPercent: null, gradedWeight: 0, totalWeight: 100, itemWeight: 15, targetPercent: 87 });
    expect(result.possible).toBe(true);
    expect(result.neededPercent).toBe(87);
    expect(result.message).toContain("No graded work yet");
  });

  it("rejects a missing or invalid quiz weight", () => {
    expect(computeNextItemNeed({ currentPercent: 80, gradedWeight: 50, totalWeight: 100, itemWeight: 0, targetPercent: 83 }).possible).toBe(false);
    expect(computeNextItemNeed({ currentPercent: 80, gradedWeight: 50, totalWeight: 100, itemWeight: 150, targetPercent: 83 }).neededPercent).toBeNull();
  });

  it("treats a missing total weight as 100", () => {
    // Nothing graded yet; guide equals target.
    const result = computeNextItemNeed({ currentPercent: null, gradedWeight: 0, totalWeight: 0, itemWeight: 10, targetPercent: 70 });
    expect(result.neededPercent).toBe(70);
  });
});

describe("forecastCourseGrade", () => {
  it("projects the final grade with ungraded work at the current average", () => {
    const categories: GradeCategory[] = [
      { name: "Homework", weight: 20, items: [{ title: "HW 1", score: 95, maxScore: 100 }] },
      { name: "Final", weight: 80, items: [] },
    ];
    const forecast = forecastCourseGrade(categories);
    expect(forecast.gradedWeight).toBe(20);
    expect(forecast.remainingWeight).toBe(80);
    expect(forecast.projectedPercent).toBe(95);
    expect(forecast.letter).toBe("A");
    expect(forecast.assumedCategories).toEqual(["Final"]);
  });

  it("weights graded categories by their own percentage", () => {
    const categories: GradeCategory[] = [
      { name: "Homework", weight: 30, items: [{ title: "HW 1", score: 80, maxScore: 100 }] },
      { name: "Exams", weight: 70, items: [{ title: "Exam 1", score: 90, maxScore: 100 }] },
    ];
    const forecast = forecastCourseGrade(categories);
    expect(forecast.projectedPercent).toBe(87);
    expect(forecast.letter).toBe("B+");
    expect(forecast.remainingWeight).toBe(0);
    expect(forecast.assumedCategories).toEqual([]);
  });

  it("returns no projection when nothing is graded", () => {
    const forecast = forecastCourseGrade([{ name: "Final", weight: 100, items: [] }]);
    expect(forecast.projectedPercent).toBeNull();
    expect(forecast.letter).toBe("—");
    expect(forecast.remainingWeight).toBe(100);
  });

  it("handles there being no categories at all", () => {
    const forecast = forecastCourseGrade([]);
    expect(forecast.projectedPercent).toBeNull();
    expect(forecast.gradedWeight).toBe(0);
  });
});

describe("forecastSemesterGpa", () => {
  it("projects a credit-weighted semester and cumulative GPA", () => {
    const result = forecastSemesterGpa(
      [
        { credits: 3, projectedPercent: 94 }, // A = 4.0
        { credits: 4, projectedPercent: 84 }, // B = 3.0
        { credits: 3, projectedPercent: null },
      ],
      3.5,
      30,
    );
    expect(result.gpa).toBe(3.43);
    expect(result.countedCourses).toBe(2);
    expect(result.countedCredits).toBe(7);
    // (30 * 3.5 + 3*4 + 4*3) / 37 = 129 / 37 = 3.486...
    expect(result.cumulative).toBe(3.49);
  });

  it("returns nulls when no course can be projected", () => {
    const result = forecastSemesterGpa([{ credits: 3, projectedPercent: null }], 3.2, 12);
    expect(result.gpa).toBeNull();
    expect(result.cumulative).toBeNull();
    expect(result.countedCourses).toBe(0);
  });
});

describe("explainGrades", () => {
  const courses = [
    { name: "Cell Biology", credits: 4, letter: "A", gradePoints: 4.0 },
    { name: "Calculus I", credits: 3, letter: "D", gradePoints: 1.0 },
  ];

  it("explains the GPA using the real numbers", () => {
    const result = explainGrades({ courses, semesterGpa: 2.71, priorGpa: 3.2, priorCredits: 12 });
    expect(result.summary).toContain("2.71");
    expect(result.summary).toContain("4.0 scale");
    expect(result.summary).toContain("12 prior credits at 3.20");
    expect(result.strongest).toContain("Cell Biology");
    expect(result.toughest).toContain("Calculus I");
  });

  it("points at the grade bump that adds the most GPA", () => {
    // Calculus D (1.0) -> D+ (1.3) adds 0.3 * 3 / 7 = 0.1286 -> +0.13.
    const result = explainGrades({ courses, semesterGpa: 2.71, priorGpa: 0, priorCredits: 0 });
    expect(result.tip).toContain("Calculus I");
    expect(result.tip).toContain("D+ (1.3)");
    expect(result.tip).toContain("+0.13");
  });

  it("returns a calm prompt when there are no graded courses", () => {
    const result = explainGrades({ courses: [], semesterGpa: 0, priorGpa: 0, priorCredits: 0 });
    expect(result.summary).toContain("Add grades");
    expect(result.strongest).toBeNull();
    expect(result.toughest).toBeNull();
    expect(result.tip).toBeNull();
  });

  it("maps every letter below A to the next step up", () => {
    expect(NEXT_LETTER.F).toBe("D-");
    expect(NEXT_LETTER["B+"]).toBe("A-");
    expect(NEXT_LETTER["A-"]).toBe("A");
    expect(NEXT_LETTER.A).toBeUndefined();
  });
});

describe("readingTime helpers", () => {
  it("computes minutes for pages at a given speed", () => {
    expect(minutesForPages(20, 20)).toBe(60);
    expect(minutesForPages(10, 15)).toBe(40);
    expect(minutesForPages(0, 20)).toBe(0);
    expect(minutesForPages(-5, 20)).toBeNull();
    expect(minutesForPages(10, 0)).toBeNull();
  });

  it("formats reading time in plain words", () => {
    expect(formatReadingMinutes(60)).toBe("1 h");
    expect(formatReadingMinutes(80)).toBe("1 h 20 min");
    expect(formatReadingMinutes(0)).toBe("0 min");
    expect(formatReadingMinutes(null)).toBe("—");
  });

  it("clamps reading speed", () => {
    expect(clampPagesPerHour(0)).toBe(DEFAULT_PAGES_PER_HOUR);
    expect(clampPagesPerHour(-4)).toBe(DEFAULT_PAGES_PER_HOUR);
    expect(clampPagesPerHour(1)).toBe(5);
    expect(clampPagesPerHour(500)).toBe(200);
    expect(clampPagesPerHour(32.4)).toBe(32);
  });

  it("rounds pages per night up to finish on time", () => {
    expect(pagesPerNightNeeded(40, 4)).toBe(10);
    expect(pagesPerNightNeeded(41, 4)).toBe(11);
    expect(pagesPerNightNeeded(10, 0)).toBe(10);
    expect(pagesPerNightNeeded(0, 0)).toBe(0);
    expect(pagesPerNightNeeded(10, -2)).toBe(10);
  });

  it("says when tonight's plan keeps pace with the due date", () => {
    const pace = readingPace({ pagesLeft: 40, daysLeft: 4, pagesPerHour: 20, pagesTonight: 10 });
    expect(pace.minutesTonight).toBe(30);
    expect(pace.minutesToFinish).toBe(120);
    expect(pace.daysToFinishAtPlan).toBe(4);
    expect(pace.pagesPerNight).toBe(10);
    expect(pace.minutesPerNight).toBe(30);
    expect(pace.onPace).toBe(true);
    expect(pace.status).toBe("on-pace");
  });

  it("flags a plan that falls behind", () => {
    const pace = readingPace({ pagesLeft: 40, daysLeft: 4, pagesPerHour: 20, pagesTonight: 5 });
    expect(pace.onPace).toBe(false);
    expect(pace.status).toBe("behind");
    expect(pace.daysToFinishAtPlan).toBe(8);
    expect(pace.minutesTonight).toBe(15);
  });

  it("treats work due today or overdue as due now", () => {
    const pace = readingPace({ pagesLeft: 10, daysLeft: 0, pagesPerHour: 20, pagesTonight: 5 });
    expect(pace.nightsLeft).toBe(0);
    expect(pace.pagesPerNight).toBe(10);
    expect(pace.onPace).toBe(false);
    expect(pace.status).toBe("due-now");
  });

  it("has no pace verdict without a due date and marks finished books done", () => {
    const noDue = readingPace({ pagesLeft: 30, daysLeft: null, pagesPerHour: 20, pagesTonight: 10 });
    expect(noDue.onPace).toBeNull();
    expect(noDue.pagesPerNight).toBeNull();
    expect(noDue.status).toBe("no-due-date");
    expect(noDue.minutesTonight).toBe(30);

    const done = readingPace({ pagesLeft: 0, daysLeft: 2, pagesPerHour: 20, pagesTonight: 10 });
    expect(done.status).toBe("done");
    expect(done.onPace).toBe(true);
    expect(done.minutesToFinish).toBe(0);
  });
});
