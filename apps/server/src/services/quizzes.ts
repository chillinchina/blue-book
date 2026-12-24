import { decryptJson, encryptJson } from "../crypto";
import { createId, getDb, nowIso, parseJson } from "../db";
import { HttpError } from "../auth";

export type QuizQuestionType = "multiple_choice" | "short_answer" | "essay";

export interface StoredQuestion {
  id: string;
  quizId: string;
  position: number;
  type: QuizQuestionType;
  prompt: string;
  options: string[];
  answer: string;
  correctIndex: number | null;
  explanation: string;
  optionRationales: string[];
  rubric: { criterion: string; weight: number; detail: string }[];
  topic: string;
  points: number;
}

export interface PublicQuestion {
  id: string;
  position: number;
  type: QuizQuestionType;
  prompt: string;
  options: string[];
  rubric: { criterion: string; weight: number; detail: string }[];
  topic: string;
  points: number;
}

export interface QuizRecord {
  id: string;
  title: string;
  source: string;
  sourceId: string | null;
  difficulty: string;
  timeLimitSec: number | null;
  level: number;
  highScoreStreak: number;
  createdAt: string;
  lastAttemptAt: string | null;
}

export interface GeneratedQuestionInput {
  type?: string;
  prompt: string;
  options?: string[];
  correctIndex?: number;
  answer?: string;
  explanation?: string;
  optionRationales?: string[];
  rubric?: { criterion: string; weight: number; detail: string }[];
  topic?: string;
  points?: number;
}

export class QuizServiceError extends Error {}

function normalizeQuestion(raw: GeneratedQuestionInput, position: number): Omit<StoredQuestion, "id" | "quizId"> {
  const type: QuizQuestionType = raw.type === "short_answer" || raw.type === "essay" ? raw.type : "multiple_choice";
  const options = Array.isArray(raw.options) ? raw.options.map((o) => String(o)) : [];
  let correctIndex: number | null = null;
  let answer = raw.answer ? String(raw.answer) : "";
  if (type === "multiple_choice") {
    if (options.length < 2) throw new QuizServiceError("A multiple-choice question needs at least two options.");
    if (typeof raw.correctIndex === "number" && raw.correctIndex >= 0 && raw.correctIndex < options.length) {
      correctIndex = raw.correctIndex;
    } else if (answer) {
      const found = options.findIndex((option) => option.trim().toLowerCase() === answer.trim().toLowerCase());
      correctIndex = found >= 0 ? found : 0;
    } else {
      correctIndex = 0;
    }
    answer = options[correctIndex];
  }
  if (!answer) throw new QuizServiceError("A question is missing its answer.");
  return {
    position,
    type,
    prompt: String(raw.prompt ?? "").trim(),
    options,
    answer,
    correctIndex,
    explanation: String(raw.explanation ?? "").trim() || (type === "multiple_choice" ? `The correct answer is: ${answer}` : "Compare your answer with the key ideas in your notes."),
    optionRationales: Array.isArray(raw.optionRationales) ? raw.optionRationales.map((r) => String(r)) : [],
    rubric: Array.isArray(raw.rubric) ? raw.rubric.map((r) => ({ criterion: String(r.criterion ?? "Criterion"), weight: Number(r.weight ?? 0), detail: String(r.detail ?? "") })) : [],
    topic: String(raw.topic ?? "General").trim() || "General",
    points: Math.max(1, Number(raw.points ?? (type === "essay" ? 5 : type === "short_answer" ? 2 : 1))),
  };
}

export function createQuizRecord(
  userId: string,
  input: {
    title: string;
    source?: string;
    sourceId?: string | null;
    difficulty?: string;
    timeLimitSec?: number | null;
    level?: number;
    questions: GeneratedQuestionInput[];
  },
): QuizRecord {
  const db = getDb();
  if (!input.questions || input.questions.length === 0) throw new QuizServiceError("The quiz has no questions. Add more source text and try again.");
  const normalized = input.questions.map((q, index) => normalizeQuestion(q, index));
  const id = createId("quiz");
  const now = nowIso();
  const level = Math.max(1, Math.min(3, input.level ?? 1));
  const run = db.transaction(() => {
    db.prepare("INSERT INTO quizzes (id, user_id, title, source, source_id, difficulty, time_limit_sec, level, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id, userId, input.title.trim() || "Practice quiz", input.source ?? "manual", input.sourceId ?? null, input.difficulty ?? "medium", input.timeLimitSec ?? null, level, now,
    );
    const insert = db.prepare(
      "INSERT INTO quiz_questions (id, quiz_id, position, type, prompt_enc, options_enc, answer_enc, explanation_enc, rubric_enc, topic, points) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const q of normalized) {
      insert.run(
        createId("q"), id, q.position, q.type, encryptJson(q.prompt), encryptJson({ options: q.options, optionRationales: q.optionRationales }),
        encryptJson({ answer: q.answer, correctIndex: q.correctIndex }), encryptJson(q.explanation), encryptJson(q.rubric), q.topic, q.points,
      );
    }
  });
  run();
  return getQuizRecord(userId, id);
}

function rowToQuiz(row: Record<string, unknown>): QuizRecord {
  return {
    id: String(row.id), title: String(row.title), source: String(row.source), sourceId: row.source_id ? String(row.source_id) : null,
    difficulty: String(row.difficulty ?? "medium"), timeLimitSec: row.time_limit_sec === null || row.time_limit_sec === undefined ? null : Number(row.time_limit_sec),
    level: Number(row.level ?? 1), highScoreStreak: Number(row.high_score_streak ?? 0), createdAt: String(row.created_at), lastAttemptAt: row.last_attempt_at ? String(row.last_attempt_at) : null,
  };
}

export function getQuizRecord(userId: string, quizId: string): QuizRecord {
  const row = getDb().prepare("SELECT * FROM quizzes WHERE id = ? AND user_id = ?").get(quizId, userId) as Record<string, unknown> | undefined;
  if (!row) throw new HttpError(404, "Quiz not found.");
  return rowToQuiz(row);
}

export function getStoredQuestions(quizId: string): StoredQuestion[] {
  const rows = getDb().prepare("SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY position").all(quizId) as Record<string, unknown>[];
  return rows.map((row) => {
    const optionData = decryptJson<{ options?: string[]; optionRationales?: string[] }>(row.options_enc, {});
    const answerData = decryptJson<{ answer?: string; correctIndex?: number | null }>(row.answer_enc, {});
    return {
      id: String(row.id), quizId: String(row.quiz_id), position: Number(row.position), type: row.type as QuizQuestionType,
      prompt: decryptJson(row.prompt_enc, ""), options: optionData.options ?? [], answer: answerData.answer ?? "",
      correctIndex: typeof answerData.correctIndex === "number" ? answerData.correctIndex : null,
      explanation: decryptJson(row.explanation_enc, ""), optionRationales: optionData.optionRationales ?? [],
      rubric: decryptJson(row.rubric_enc, []), topic: String(row.topic ?? "General"), points: Number(row.points ?? 1),
    };
  });
}

export function getStoredQuestion(quizId: string, questionId: string): StoredQuestion {
  const question = getStoredQuestions(quizId).find((q) => q.id === questionId);
  if (!question) throw new HttpError(404, "Question not found.");
  return question;
}

export function publicQuestion(q: StoredQuestion): PublicQuestion {
  return { id: q.id, position: q.position, type: q.type, prompt: q.prompt, options: q.options, rubric: q.rubric, topic: q.topic, points: q.points };
}

export function listQuizzes(userId: string) {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM quizzes WHERE user_id = ? ORDER BY created_at DESC").all(userId) as Record<string, unknown>[];
  return rows.map((row) => {
    const quiz = rowToQuiz(row);
    const attempts = db.prepare("SELECT score, correct, total, duration_sec, completed_at FROM quiz_attempts WHERE quiz_id = ? AND user_id = ? ORDER BY completed_at DESC").all(quiz.id, userId) as { score: number | null; correct: number | null; total: number | null; duration_sec: number; completed_at: string }[];
    const best = attempts.reduce((max, a) => Math.max(max, Number(a.score ?? 0)), 0);
    const count = (db.prepare("SELECT COUNT(*) AS c FROM quiz_questions WHERE quiz_id = ?").get(quiz.id) as { c: number }).c;
    return {
      ...quiz,
      questionCount: count,
      attempts: attempts.length,
      bestScore: attempts.length > 0 ? Math.round(best) : null,
      lastScore: attempts.length > 0 ? Math.round(Number(attempts[0].score ?? 0)) : null,
      levelLabel: quiz.level >= 3 ? "Hard" : quiz.level === 2 ? "Medium" : "Easy",
    };
  });
}

export interface SubmittedAnswer {
  questionId: string;
  response: unknown;
  score?: number; // fraction 0..1 for open questions, from the answer check
}

export function finishQuizAttempt(
  userId: string,
  quizId: string,
  input: { answers: SubmittedAnswer[]; durationSec: number; timedOut?: boolean },
): { attemptId: string; report: Record<string, unknown>; quiz: QuizRecord } {
  const db = getDb();
  const quiz = getQuizRecord(userId, quizId);
  const questions = getStoredQuestions(quizId);
  const answerMap = new Map(input.answers.map((a) => [a.questionId, a]));
  let earned = 0;
  let totalPoints = 0;
  let correctCount = 0;
  const weakTopics: string[] = [];
  const byTopic = new Map<string, { topic: string; earned: number; total: number; missed: number }>();

  for (const question of questions) {
    totalPoints += question.points;
    const submitted = answerMap.get(question.id);
    let score = 0;
    if (submitted) {
      if (question.type === "multiple_choice") {
        score = Number(submitted.response) === question.correctIndex ? 1 : 0;
      } else {
        score = Math.max(0, Math.min(1, Number(submitted.score ?? 0)));
      }
    }
    earned += score * question.points;
    if (score >= 0.6) correctCount += 1;
    else weakTopics.push(question.topic);
    const t = byTopic.get(question.topic) ?? { topic: question.topic, earned: 0, total: 0, missed: 0 };
    t.earned += score * question.points;
    t.total += question.points;
    if (score < 0.6) t.missed += 1;
    byTopic.set(question.topic, t);
  }

  const scorePercent = totalPoints > 0 ? Math.round((earned / totalPoints) * 100) : 0;
  const uniqueWeak = [...new Set(weakTopics)];
  let newLevel = quiz.level;
  let streak = quiz.highScoreStreak;
  let levelUp = false;
  if (scorePercent >= 80) {
    streak += 1;
    if (streak >= 2 && newLevel < 3) {
      newLevel += 1;
      levelUp = true;
      streak = 0;
    }
  } else {
    streak = 0;
  }

  const attemptId = createId("att");
  const now = nowIso();
  const studyPlan = uniqueWeak.length > 0
    ? uniqueWeak.slice(0, 4).map((topic) => ({
      topic,
      minutes: 15,
      action: `Review "${topic}" in your notes for 15 minutes, then redo the missed questions without notes.`,
    }))
    : [{
      topic: scorePercent >= 80 ? "Keep it fresh" : "Shake off the rust",
      minutes: 10,
      action: scorePercent >= 80
        ? "Try a harder round or a timed exam in two days to lock it in."
        : "Do one short review round in two days and retry a practice quiz.",
    }];
  const report = {
    quizId, quizTitle: quiz.title, scorePercent, earnedPoints: Math.round(earned * 10) / 10, totalPoints,
    correctCount, totalQuestions: questions.length, weakTopics: uniqueWeak,
    byTopic: [...byTopic.values()].map((t) => ({ ...t, percent: Math.round((t.earned / Math.max(1, t.total)) * 100) })),
    timeSpentSec: Math.max(0, Math.round(input.durationSec)), timedOut: Boolean(input.timedOut),
    levelUp, level: newLevel, levelLabel: newLevel >= 3 ? "Hard" : newLevel === 2 ? "Medium" : "Easy",
    adaptiveMessage: levelUp
      ? `Two rounds above 80% in a row. The next quiz from this set moves up to ${newLevel >= 3 ? "Hard" : "Medium"} difficulty.`
      : newLevel < 3
        ? `${scorePercent >= 80 ? "One more score above 80% unlocks the next difficulty level." : "Score 80% or higher two rounds in a row to unlock the next difficulty level."}`
        : "You are at the highest difficulty level for this quiz.",
    nextSteps: uniqueWeak.length > 0 ? uniqueWeak.map((topic) => `Review "${topic}" in your notes, then try a cram session on the linked deck.`) : ["Try the quiz again in a few days to check that it stuck."],
    studyPlan,
    studyPlanMinutes: studyPlan.reduce((sum, step) => sum + step.minutes, 0),
    generatedAt: now,
  };

  const run = db.transaction(() => {
    db.prepare("INSERT INTO quiz_attempts (id, quiz_id, user_id, answers_enc, score, correct, total, completed_at, duration_sec, report_enc, level) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      attemptId, quizId, userId, encryptJson(input.answers), scorePercent, correctCount, questions.length, now, report.timeSpentSec, encryptJson(report), quiz.level,
    );
    db.prepare("UPDATE quizzes SET high_score_streak = ?, level = ?, last_attempt_at = ?, difficulty = ? WHERE id = ? AND user_id = ?").run(
      streak, newLevel, now, newLevel >= 3 ? "hard" : newLevel === 2 ? "medium" : "easy", quizId, userId,
    );
    const upsert = db.prepare(
      `INSERT INTO review_queue (id, user_id, topic, source, misses, cleared, updated_at) VALUES (?, ?, ?, 'quiz', 1, 0, ?)
       ON CONFLICT(user_id, topic) DO UPDATE SET misses = review_queue.misses + 1, cleared = 0, updated_at = excluded.updated_at`,
    );
    for (const topic of uniqueWeak) upsert.run(createId("rq"), userId, topic, now);
    // A correct answer on a queued topic marks it as reviewed, but only if it was not missed today.
    const clear = db.prepare("UPDATE review_queue SET cleared = 1, updated_at = ? WHERE user_id = ? AND topic = ?");
    const missed = new Set(uniqueWeak);
    for (const question of questions) {
      if (!missed.has(question.topic)) clear.run(now, userId, question.topic);
    }
  });
  run();
  return { attemptId, report, quiz: getQuizRecord(userId, quizId) };
}

export function getReviewQueue(userId: string) {
  const rows = getDb().prepare("SELECT * FROM review_queue WHERE user_id = ? ORDER BY cleared ASC, misses DESC, updated_at DESC").all(userId) as { id: string; topic: string; source: string; misses: number; cleared: number; updated_at: string }[];
  return rows.map((row) => ({ id: row.id, topic: row.topic, source: row.source, misses: row.misses, cleared: Boolean(row.cleared), updatedAt: row.updated_at }));
}

export function getQuizAttempts(userId: string, quizId: string) {
  const rows = getDb().prepare("SELECT id, report_enc, completed_at FROM quiz_attempts WHERE quiz_id = ? AND user_id = ? ORDER BY completed_at DESC").all(quizId, userId) as { id: string; report_enc: Buffer | null; completed_at: string }[];
  return rows.map((row) => ({ id: row.id, completedAt: row.completed_at, report: decryptJson(row.report_enc, {}) }));
}

export function parseRubric(value: unknown): { criterion: string; weight: number; detail: string }[] {
  return parseJson(value, []);
}
