/** Weighted grade and GPA calculations. All grades are percentages unless noted. */

export interface GradeItem {
  id?: string;
  title: string;
  score: number | null;
  maxScore: number;
  dueDate?: string | null;
}

export interface GradeCategory {
  id?: string;
  name: string;
  weight: number; // percentage of the final grade
  dropLowest?: number;
  items: GradeItem[];
}

export interface CourseGradeResult {
  currentPercent: number | null;
  letter: string;
  gradedWeight: number;
  totalWeight: number;
  categories: {
    name: string;
    weight: number;
    percent: number | null;
    dropped: string[];
    gradedCount: number;
  }[];
}

const round = (value: number, places = 2) => {
  const p = 10 ** places;
  return Math.round((value + Number.EPSILON) * p) / p;
};

/** Percentage to letter on a standard US 4.0-scale mapping. */
export function percentToLetter(percent: number | null): string {
  if (percent === null || Number.isNaN(percent)) return "—";
  if (percent >= 93) return "A";
  if (percent >= 90) return "A-";
  if (percent >= 87) return "B+";
  if (percent >= 83) return "B";
  if (percent >= 80) return "B-";
  if (percent >= 77) return "C+";
  if (percent >= 73) return "C";
  if (percent >= 70) return "C-";
  if (percent >= 67) return "D+";
  if (percent >= 63) return "D";
  if (percent >= 60) return "D-";
  return "F";
}

export const GRADE_POINTS: Record<string, number> = {
  "A+": 4.0,
  A: 4.0,
  "A-": 3.7,
  "B+": 3.3,
  B: 3.0,
  "B-": 2.7,
  "C+": 2.3,
  C: 2.0,
  "C-": 1.7,
  "D+": 1.3,
  D: 1.0,
  "D-": 0.7,
  F: 0,
};

export function letterToPoints(letter: string): number {
  return GRADE_POINTS[letter.trim().toUpperCase()] ?? 0;
}

export function percentToPoints(percent: number | null): number {
  return letterToPoints(percentToLetter(percent));
}

function gradedItems(items: GradeItem[]): GradeItem[] {
  return items.filter(
    (item) =>
      item.score !== null &&
      item.score !== undefined &&
      item.maxScore > 0 &&
      Number.isFinite(item.score),
  );
}

function itemPercent(item: GradeItem): number {
  return (Math.max(0, item.score as number) / item.maxScore) * 100;
}

/**
 * Calculate a course grade. Each category averages its graded items after
 * dropping the lowest N scores. The overall grade only counts categories that
 * have at least one graded item, so early-semester numbers are meaningful.
 */
export function calculateCourseGrade(categories: GradeCategory[]): CourseGradeResult {
  const totalWeight = categories.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
  let earned = 0;
  let gradedWeight = 0;

  const details = categories.map((category) => {
    const graded = gradedItems(category.items);
    const sorted = [...graded].sort((a, b) => itemPercent(a) - itemPercent(b));
    const dropCount = Math.min(Math.max(0, category.dropLowest ?? 0), Math.max(0, sorted.length - 1));
    const dropped = sorted.slice(0, dropCount);
    const kept = sorted.slice(dropCount);
    const percent =
      kept.length > 0
        ? kept.reduce((sum, item) => sum + itemPercent(item), 0) / kept.length
        : null;

    if (percent !== null) {
      earned += (percent * (Number(category.weight) || 0)) / 100;
      gradedWeight += Number(category.weight) || 0;
    }
    return {
      name: category.name,
      weight: category.weight,
      percent: percent === null ? null : round(percent),
      dropped: dropped.map((item) => item.title),
      gradedCount: kept.length,
    };
  });

  const currentPercent = gradedWeight > 0 ? round((earned / gradedWeight) * 100) : null;
  return {
    currentPercent,
    letter: percentToLetter(currentPercent),
    gradedWeight: round(gradedWeight),
    totalWeight: round(totalWeight),
    categories: details,
  };
}

export interface FinalExamNeed {
  neededPercent: number | null;
  possible: boolean;
  alreadySecured: boolean;
  message: string;
  currentPercent: number | null;
}

/**
 * "What do I need on the final?" The final is treated as a separate category.
 * If a category named finalName exists, its weight is used and its items are
 * excluded from the current grade (so an ungraded final is not counted).
 */
export function whatDoINeed(
  categories: GradeCategory[],
  targetPercent: number,
  options: { finalName?: string; finalWeight?: number } = {},
): FinalExamNeed {
  const finalName = (options.finalName ?? "Final Exam").toLowerCase();
  const existingFinal = categories.find((c) => c.name.toLowerCase() === finalName);
  const finalWeight = existingFinal ? existingFinal.weight : options.finalWeight ?? 20;
  const others = categories.filter((c) => c.name.toLowerCase() !== finalName);

  const otherResult = calculateCourseGrade(others);
  const totalWeight = others.reduce((sum, c) => sum + (Number(c.weight) || 0), 0) + finalWeight;
  const earned = ((otherResult.currentPercent ?? 0) / 100) * otherResult.gradedWeight;
  const targetPoints = (targetPercent / 100) * totalWeight;
  const needed = finalWeight > 0 ? ((targetPoints - earned) / finalWeight) * 100 : Infinity;

  if (!Number.isFinite(needed)) {
    return {
      neededPercent: null,
      possible: false,
      alreadySecured: false,
      message: "Enter a final exam weight greater than zero.",
      currentPercent: otherResult.currentPercent,
    };
  }
  if (needed <= 0) {
    return {
      neededPercent: 0,
      possible: true,
      alreadySecured: true,
      message: `You have already secured ${targetPercent}% before the final.`,
      currentPercent: otherResult.currentPercent,
    };
  }
  if (needed > 100) {
    return {
      neededPercent: round(needed),
      possible: false,
      alreadySecured: false,
      message: `That target needs ${round(needed)}% on the final. Talk with your instructor about a realistic target.`,
      currentPercent: otherResult.currentPercent,
    };
  }
  return {
    neededPercent: round(Math.max(0, needed)),
    possible: true,
    alreadySecured: false,
    message: `Score at least ${round(needed)}% on the final to reach ${targetPercent}% overall.`,
    currentPercent: otherResult.currentPercent,
  };
}

export interface GpaCourse {
  credits: number;
  gradePoints: number; // 4.0 scale points per credit
}

/** Credit-weighted GPA. Returns 0 for no credits. */
export function calculateGpa(courses: GpaCourse[]): number {
  const credits = courses.reduce((sum, c) => sum + (Number(c.credits) || 0), 0);
  if (credits <= 0) return 0;
  const points = courses.reduce(
    (sum, c) => sum + (Number(c.credits) || 0) * (Number(c.gradePoints) || 0),
    0,
  );
  return round(points / credits, 2);
}

export function cumulativeGpa(
  priorGpa: number,
  priorCredits: number,
  courses: GpaCourse[],
): number {
  const newCredits = courses.reduce((sum, c) => sum + (Number(c.credits) || 0), 0);
  const totalCredits = priorCredits + newCredits;
  if (totalCredits <= 0) return round(priorGpa, 2);
  const newPoints = courses.reduce((sum, c) => sum + c.credits * c.gradePoints, 0);
  return round((priorGpa * priorCredits + newPoints) / totalCredits, 2);
}

/** GPA if every course in `courses` got a hypothetical grade. */
export function whatIfGpa(
  courses: GpaCourse[],
  courseId: number,
  hypotheticalPoints: number,
): number {
  return calculateGpa(
    courses.map((course, index) =>
      index === courseId ? { ...course, gradePoints: hypotheticalPoints } : course,
    ),
  );
}
