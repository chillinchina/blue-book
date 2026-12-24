import { HttpError } from "../auth";
import { decryptJson } from "../crypto";
import { getDb } from "../db";
import { createQuizRecord, getStoredQuestions, type GeneratedQuestionInput, type QuizRecord, type StoredQuestion } from "./quizzes";

function levelFromDifficulty(difficulty: string): number {
  return difficulty === "hard" ? 3 : difficulty === "easy" ? 1 : 2;
}

interface AnswerRow {
  questionId?: string;
  response?: string | number;
  score?: number;
}

interface Candidate {
  question: StoredQuestion;
  missed: boolean;
  missCount: number;
  weakTopic: boolean;
  weakMisses: number;
  order: number;
}

/**
 * Assemble a timed exam from the student's weak topics and previously missed questions.
 * Uses the questions already in their quizzes, so it works with any provider and offline mock.
 */
export function createTimedExam(
  userId: string,
  input: { questionCount?: number; timeLimitMinutes?: number; difficulty?: string } = {},
): { quiz: QuizRecord; questionCount: number; weakTopics: string[]; missedCount: number; available: number } {
  const db = getDb();
  const count = Math.max(3, Math.min(20, Math.round(input.questionCount ?? 10)));
  const minutes = Math.max(5, Math.min(180, Math.round(input.timeLimitMinutes ?? 15)));
  const difficulty = input.difficulty === "easy" || input.difficulty === "hard" ? input.difficulty : "medium";

  const quizzes = db.prepare("SELECT id, created_at FROM quizzes WHERE user_id = ? ORDER BY created_at DESC").all(userId) as { id: string; created_at: string }[];
  if (quizzes.length === 0) {
    throw new HttpError(400, "Take a practice quiz first. Blue Book needs your quiz history to find weak topics and missed questions.");
  }
  const quizOrder = new Map(quizzes.map((quiz, index) => [quiz.id, index]));

  const weakMisses = new Map<string, number>();
  for (const row of db.prepare("SELECT topic, misses, cleared FROM review_queue WHERE user_id = ?").all(userId) as { topic: string; misses: number; cleared: number }[]) {
    if (!row.cleared) weakMisses.set(row.topic, Number(row.misses ?? 1));
  }

  const missCounts = new Map<string, number>();
  const attempts = db.prepare("SELECT quiz_id, answers_enc FROM quiz_attempts WHERE user_id = ? ORDER BY completed_at DESC").all(userId) as { quiz_id: string; answers_enc: Buffer | null }[];
  const questionsByQuiz = new Map<string, StoredQuestion[]>();
  for (const quiz of quizzes) questionsByQuiz.set(quiz.id, getStoredQuestions(quiz.id));

  for (const attempt of attempts) {
    const questions = questionsByQuiz.get(attempt.quiz_id) ?? [];
    if (questions.length === 0) continue;
    const answers = decryptJson<AnswerRow[]>(attempt.answers_enc, []);
    if (!Array.isArray(answers)) continue;
    const byQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));
    for (const question of questions) {
      const answer = byQuestion.get(question.id);
      if (!answer) continue;
      let score: number;
      if (question.type === "multiple_choice") {
        score = Number(answer.response) === question.correctIndex ? 1 : 0;
      } else {
        if (answer.response === undefined || answer.response === "" || answer.response === null) continue;
        score = Number(answer.score ?? 0);
      }
      if (score < 0.6) {
        missCounts.set(question.id, (missCounts.get(question.id) ?? 0) + 1);
        weakMisses.set(question.topic, (weakMisses.get(question.topic) ?? 0) + 1);
      }
    }
  }

  const weakTopics = [...weakMisses.entries()].sort((a, b) => b[1] - a[1]).map(([topic]) => topic).filter((topic) => topic && topic !== "General");
  const weakSet = new Set(weakTopics);

  const candidates: Candidate[] = [];
  const seenPrompts = new Set<string>();
  for (const quiz of quizzes) {
    for (const question of questionsByQuiz.get(quiz.id) ?? []) {
      const key = question.prompt.trim().toLowerCase().replace(/\s+/g, " ");
      if (!key || seenPrompts.has(key)) continue;
      seenPrompts.add(key);
      const missCount = missCounts.get(question.id) ?? 0;
      candidates.push({
        question,
        missed: missCount > 0,
        missCount,
        weakTopic: weakSet.has(question.topic),
        weakMisses: weakMisses.get(question.topic) ?? 0,
        order: (quizOrder.get(quiz.id) ?? 0) * 1000 + question.position,
      });
    }
  }

  if (candidates.length === 0) {
    throw new HttpError(400, "No questions found in your quizzes yet. Generate a practice quiz first.");
  }

  const priority = (candidate: Candidate) =>
    (candidate.missed ? 1000 : 0) + candidate.missCount * 100 + (candidate.weakTopic ? 200 : 0) + Math.min(50, candidate.weakMisses * 10);
  candidates.sort((a, b) => priority(b) - priority(a) || a.order - b.order);

  // Prefer a mix of weak topics and missed items; fill any remaining slots with other questions.
  const selected: Candidate[] = [];
  const picked = new Set<string>();
  const pickedTopics = new Map<string, number>();
  for (const candidate of candidates) {
    if (selected.length >= count) break;
    const currentTopicCount = pickedTopics.get(candidate.question.topic) ?? 0;
    if ((candidate.missed || candidate.weakTopic) && currentTopicCount >= 3 && candidates.length > count) continue;
    selected.push(candidate);
    picked.add(candidate.question.id);
    pickedTopics.set(candidate.question.topic, currentTopicCount + 1);
  }
  for (const candidate of candidates) {
    if (selected.length >= count) break;
    if (picked.has(candidate.question.id)) continue;
    selected.push(candidate);
    picked.add(candidate.question.id);
  }

  const examQuestions: GeneratedQuestionInput[] = selected.map(({ question }) => ({
    type: question.type,
    prompt: question.prompt,
    options: question.options,
    ...(question.correctIndex !== null ? { correctIndex: question.correctIndex } : {}),
    answer: question.answer,
    explanation: question.explanation,
    optionRationales: question.optionRationales,
    rubric: question.rubric,
    topic: question.topic,
    points: question.points,
  }));

  const label = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const quiz = createQuizRecord(userId, {
    title: `Timed exam · ${label}`,
    source: "exam",
    sourceId: null,
    difficulty,
    timeLimitSec: minutes * 60,
    level: levelFromDifficulty(difficulty),
    questions: examQuestions,
  });

  return {
    quiz,
    questionCount: examQuestions.length,
    weakTopics: weakTopics.slice(0, 6),
    missedCount: selected.filter((candidate) => candidate.missed).length,
    available: candidates.length,
  };
}
