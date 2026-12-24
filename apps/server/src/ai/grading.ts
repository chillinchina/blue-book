/**
 * Validation and cleanup for open-answer and essay grading replies. A free
 * gateway sometimes returns valid JSON that is missing the score or feedback.
 * These helpers detect that case so grading can retry or show a clear message.
 */

export type GradeTask = "grade_open" | "essay_grade";

export interface OpenGrade {
  score: number;
  correct: boolean;
  feedback: string;
  missing: string[];
}

export interface EssayRubricScore {
  criterion: string;
  score: number;
  feedback: string;
}

export interface EssayGrade {
  score: number;
  rubric: EssayRubricScore[];
  feedback: string;
  strengths: string[];
  improvements: string[];
}

/** Message shown to the student when the grader never returns a complete grade. */
export const INCOMPLETE_GRADE_MESSAGE = "The AI grader did not return a score and feedback. Try again.";

/** Reason added by the validator; providers put it into combined gateway errors. */
export const MISSING_GRADE_FIELDS = "The grade reply was missing a score or feedback.";

export function isGradeTask(task: string): task is GradeTask {
  return task === "grade_open" || task === "essay_grade";
}

export function isIncompleteGradeMessage(message: string): boolean {
  return message.includes(MISSING_GRADE_FIELDS) || message.includes(INCOMPLETE_GRADE_MESSAGE);
}

function toRawScore(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, score));
}

function toText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function toList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(toText).filter(Boolean) : [];
}

export function normalizeOpenGrade(raw: unknown): OpenGrade | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const rawScore = toRawScore(record.score);
  if (rawScore === null) return null;
  const score = clampScore(rawScore);
  const feedback = toText(record.feedback);
  if (!feedback) return null;
  // A score outside 0-100 cannot be trusted, so derive correct from the clamped score.
  const correct = score === rawScore && typeof record.correct === "boolean" ? record.correct : score >= 60;
  return { score, correct, feedback, missing: toList(record.missing) };
}

export function normalizeEssayGrade(raw: unknown): EssayGrade | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const rawScore = toRawScore(record.score);
  if (rawScore === null) return null;
  const score = clampScore(rawScore);
  const feedback = toText(record.feedback);
  if (!feedback) return null;
  const rubric: EssayRubricScore[] = [];
  if (Array.isArray(record.rubric)) {
    for (const item of record.rubric) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const criterion = toText(row.criterion);
      const itemScore = toRawScore(row.score);
      if (!criterion || itemScore === null) continue;
      rubric.push({ criterion, score: clampScore(itemScore), feedback: toText(row.feedback) });
    }
  }
  // The rubric breakdown is part of an essay grade; at least one usable row is required.
  if (rubric.length === 0) return null;
  return { score, rubric, feedback, strengths: toList(record.strengths), improvements: toList(record.improvements) };
}

/** Throw a recognisable error when a grading reply lacks a score or feedback. */
export function validateGrade(task: GradeTask, raw: unknown): void {
  const grade = task === "grade_open" ? normalizeOpenGrade(raw) : normalizeEssayGrade(raw);
  if (!grade) throw new Error(MISSING_GRADE_FIELDS);
}

/**
 * Ask the provider for a grade. If the reply has no score or feedback, retry
 * once. Providers with a backup route get the validator so they can try it
 * during the same attempt. After two incomplete replies, throw a clear error.
 */
export async function gradeWithRetry<T>(task: GradeTask, call: (validate: (value: unknown) => void) => Promise<T>): Promise<T> {
  const validate = (value: unknown) => validateGrade(task, value);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const result = await call(validate);
      validate(result);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!isIncompleteGradeMessage(message)) throw error;
    }
  }
  throw new Error(INCOMPLETE_GRADE_MESSAGE);
}
