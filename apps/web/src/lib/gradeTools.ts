/* Pure helpers for the extra grade tools on the Grades page. No DOM or network. */
import {
  calculateCourseGrade,
  calculateGpa,
  cumulativeGpa,
  letterToPoints,
  percentToLetter,
  type GradeCategory,
} from "@bluebook/shared";

const round = (value: number, places = 2): number => {
  const p = 10 ** places;
  return Math.round((value + Number.EPSILON) * p) / p;
};

/* ---------------------- What do I need on the next quiz? ---------------------- */

export interface NextItemNeedInput {
  /** Current course percentage from graded work, or null when nothing is graded yet. */
  currentPercent: number | null;
  /** Weight (in course percentage points) that has already been graded. */
  gradedWeight: number;
  /** Total weight of the course (usually 100). */
  totalWeight: number;
  /** Weight of the next quiz or assignment, in course percentage points. */
  itemWeight: number;
  /** Target final course percentage (for example 83 for a B). */
  targetPercent: number;
}

export interface NextItemNeedResult {
  neededPercent: number | null;
  possible: boolean;
  alreadySecured: boolean;
  message: string;
}

/**
 * Score needed on one upcoming quiz or assignment to reach a target course grade.
 * Other ungraded work is assumed to score at the student's current course average.
 * When nothing is graded yet, the target score itself is a reasonable guide.
 */
export function computeNextItemNeed(input: NextItemNeedInput): NextItemNeedResult {
  const { currentPercent, gradedWeight, itemWeight, targetPercent } = input;
  if (!Number.isFinite(itemWeight) || itemWeight <= 0 || itemWeight > 100) {
    return { neededPercent: null, possible: false, alreadySecured: false, message: "Enter how much the next quiz is worth, from 0.5% to 100% of the course grade." };
  }
  if (!Number.isFinite(targetPercent) || targetPercent < 0 || targetPercent > 100) {
    return { neededPercent: null, possible: false, alreadySecured: false, message: "Choose a target grade between 0% and 100%." };
  }
  const totalWeight = Number.isFinite(input.totalWeight) && input.totalWeight > 0 ? input.totalWeight : 100;
  const graded = Number.isFinite(gradedWeight) && gradedWeight > 0 ? gradedWeight : 0;

  if (currentPercent === null || graded <= 0) {
    const guide = round(targetPercent, 1);
    return {
      neededPercent: guide,
      possible: true,
      alreadySecured: false,
      message: `No graded work yet. To finish with ${round(targetPercent, 1)}%, aim for about ${guide}% on this quiz and keep your other work near that level.`,
    };
  }

  const safeCurrent = Math.min(100, Math.max(0, currentPercent));
  const assumedTotal = Math.max(totalWeight, graded + itemWeight);
  const remainingOther = Math.max(0, assumedTotal - graded - itemWeight);
  const earnedPoints = (safeCurrent / 100) * graded;
  const otherPoints = (safeCurrent / 100) * remainingOther;
  const targetPoints = (targetPercent / 100) * assumedTotal;
  const needed = ((targetPoints - earnedPoints - otherPoints) / itemWeight) * 100;

  if (needed <= 0) {
    return {
      neededPercent: 0,
      possible: true,
      alreadySecured: true,
      message: `You have already secured at least ${round(targetPercent, 1)}% overall. Even a 0% on this quiz keeps you at your target.`,
    };
  }
  if (needed > 100) {
    return {
      neededPercent: round(needed, 1),
      possible: false,
      alreadySecured: false,
      message: `That target needs ${round(needed, 1)}% on this quiz, which is above 100%. Try a lower target or ask your instructor about extra credit.`,
    };
  }
  return {
    neededPercent: round(needed, 1),
    possible: true,
    alreadySecured: false,
    message: `Score at least ${round(needed, 1)}% on this quiz to reach ${round(targetPercent, 1)}% overall.`,
  };
}

/* ------------------------------ Forecast ------------------------------ */

export interface CourseForecast {
  projectedPercent: number | null;
  letter: string;
  gradedWeight: number;
  remainingWeight: number;
  /** Categories with no graded items yet, which were assumed to match the current average. */
  assumedCategories: string[];
}

/**
 * Project a course's final percentage if all ungraded categories score at the
 * student's current course average. Returns null when nothing is graded yet.
 */
export function forecastCourseGrade(categories: GradeCategory[]): CourseForecast {
  const current = calculateCourseGrade(categories);
  const remainingWeight = round(Math.max(0, current.totalWeight - current.gradedWeight));

  if (current.currentPercent === null) {
    return {
      projectedPercent: null,
      letter: "—",
      gradedWeight: current.gradedWeight,
      remainingWeight,
      assumedCategories: categories.filter((category) => (Number(category.weight) || 0) > 0).map((category) => category.name),
    };
  }

  let weightedPoints = 0;
  let weightSum = 0;
  const assumedCategories: string[] = [];
  categories.forEach((category, index) => {
    const weight = Number(category.weight) || 0;
    if (weight <= 0) return;
    const detail = current.categories[index];
    const percent = detail?.percent ?? null;
    if (percent === null) assumedCategories.push(category.name);
    weightedPoints += (percent === null ? current.currentPercent! : percent) * weight;
    weightSum += weight;
  });

  const projectedPercent = weightSum > 0 ? round(weightedPoints / weightSum) : current.currentPercent;
  return {
    projectedPercent,
    letter: percentToLetter(projectedPercent),
    gradedWeight: current.gradedWeight,
    remainingWeight,
    assumedCategories,
  };
}

export interface SemesterForecastInput {
  credits: number;
  /** Projected course percentage, or null when the course has no grades yet. */
  projectedPercent: number | null;
}

export interface SemesterForecastResult {
  gpa: number | null;
  cumulative: number | null;
  countedCourses: number;
  countedCredits: number;
}

/** Projected semester and cumulative GPA from forecast course percentages. */
export function forecastSemesterGpa(
  courses: SemesterForecastInput[],
  priorGpa = 0,
  priorCredits = 0,
): SemesterForecastResult {
  const inputs = courses
    .filter((course) => course.projectedPercent !== null && Number.isFinite(course.projectedPercent) && Number(course.credits) > 0)
    .map((course) => ({ credits: Number(course.credits), gradePoints: letterToPoints(percentToLetter(course.projectedPercent)) }));
  if (inputs.length === 0) return { gpa: null, cumulative: null, countedCourses: 0, countedCredits: 0 };
  const gpa = calculateGpa(inputs);
  const countedCredits = inputs.reduce((sum, item) => sum + item.credits, 0);
  const prior = Number.isFinite(priorCredits) && priorCredits > 0 ? priorCredits : 0;
  const safePriorGpa = Number.isFinite(priorGpa) ? priorGpa : 0;
  return {
    gpa,
    cumulative: cumulativeGpa(safePriorGpa, prior, inputs),
    countedCourses: inputs.length,
    countedCredits: round(countedCredits),
  };
}

/* ------------------------- Plain-words explainer ----------------------- */

export interface ExplainerCourse {
  name: string;
  credits: number;
  letter: string;
  gradePoints: number;
}

export interface GradeExplanation {
  summary: string;
  strongest: string | null;
  toughest: string | null;
  tip: string | null;
}

/** Steps up the standard letter scale, used to show what one grade bump is worth. */
export const NEXT_LETTER: Record<string, string> = {
  F: "D-",
  "D-": "D",
  D: "D+",
  "D+": "C-",
  "C-": "C",
  C: "C+",
  "C+": "B-",
  "B-": "B",
  B: "B+",
  "B+": "A-",
  "A-": "A",
};

/**
 * Explain the semester GPA in plain words using the student's real numbers.
 * All sentences are generated from the values passed in; nothing is invented.
 */
export function explainGrades(input: {
  courses: ExplainerCourse[];
  semesterGpa: number;
  priorGpa: number;
  priorCredits: number;
}): GradeExplanation {
  const { semesterGpa, priorGpa, priorCredits } = input;
  const graded = input.courses.filter((course) => Number(course.credits) > 0 && Number.isFinite(course.gradePoints));

  if (graded.length === 0) {
    return {
      summary: "Add grades to a course and this box will explain your GPA in plain words.",
      strongest: null,
      toughest: null,
      tip: null,
    };
  }

  const summaryParts: string[] = [
    `Your semester GPA is ${semesterGpa.toFixed(2)} on a 4.0 scale. Each course adds credits × grade points: a 3-credit A (4.0) adds 12 grade points, and a 3-credit B (3.0) adds 9. Divide total grade points by total credits to get your GPA.`,
  ];
  if (priorCredits > 0) {
    summaryParts.push(`Your cumulative GPA also includes ${priorCredits} prior credit${priorCredits === 1 ? "" : "s"} at ${priorGpa.toFixed(2)}.`);
  }

  const byPoints = [...graded].sort((a, b) => b.gradePoints - a.gradePoints || b.credits - a.credits);
  const best = byPoints[0];
  const worst = byPoints[byPoints.length - 1];
  const strongest = best.gradePoints > semesterGpa + 0.05 || best.gradePoints >= 3.85
    ? `${best.name} (${best.letter}, ${best.gradePoints.toFixed(1)} points, ${best.credits} credit${best.credits === 1 ? "" : "s"}) is helping your GPA the most.`
    : null;
  const toughest = worst.gradePoints < semesterGpa - 0.05 || worst.gradePoints < 3.0
    ? `${worst.name} (${worst.letter}, ${worst.gradePoints.toFixed(1)} points, ${worst.credits} credit${worst.credits === 1 ? "" : "s"}) is pulling your GPA down the most.`
    : graded.length > 1 && worst.gradePoints < best.gradePoints
      ? `${worst.name} (${worst.letter}) is your lowest grade so far.`
      : null;

  // Find the one-step improvement that adds the most GPA points.
  let tip: string | null = null;
  let bestGain = 0;
  let bestTipName = "";
  let bestFrom = "";
  let bestTo = "";
  const totalCredits = graded.reduce((sum, course) => sum + Number(course.credits), 0);
  for (const course of graded) {
    const next = NEXT_LETTER[course.letter];
    if (!next && course.letter !== "A") continue;
    const nextPoints = next ? letterToPoints(next) : 4;
    if (nextPoints <= course.gradePoints) continue;
    const gain = ((nextPoints - course.gradePoints) * Number(course.credits)) / totalCredits;
    if (gain > bestGain + 0.0001) {
      bestGain = gain;
      bestTipName = course.name;
      bestFrom = `${course.letter} (${course.gradePoints.toFixed(1)})`;
      bestTo = `${next ?? "A"} (${nextPoints.toFixed(1)})`;
    }
  }
  if (bestTipName && bestGain >= 0.01) {
    tip = `One concrete step: raising ${bestTipName} from ${bestFrom} to ${bestTo} would add about +${bestGain.toFixed(2)} to your semester GPA. Ask your instructor what to focus on for the next graded item.`;
  } else if (semesterGpa >= 3.85) {
    tip = "You are near the top of the 4.0 scale. Keep doing what already works, and protect your sleep and study routine.";
  } else {
    tip = "Pick one course and one upcoming assignment. A small gain there is often easier than trying to fix everything at once.";
  }

  return { summary: summaryParts.join(" "), strongest, toughest, tip };
}
