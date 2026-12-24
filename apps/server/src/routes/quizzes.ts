import { Router } from "express";
import { z } from "zod";
import { HttpError, asyncRoute, parseBody, requireUser } from "../auth";
import { getDb, nowIso } from "../db";
import { htmlToText } from "../text";
import {
  createQuizRecord,
  finishQuizAttempt,
  getQuizAttempts,
  getQuizRecord,
  getReviewQueue,
  getStoredQuestion,
  getStoredQuestions,
  listQuizzes,
  publicQuestion,
} from "../services/quizzes";
import { runTask } from "../services/ai";
import { INCOMPLETE_GRADE_MESSAGE, normalizeEssayGrade, normalizeOpenGrade } from "../ai/grading";
import { awardXp, getGamification } from "../services/gamification";
import { getNoteRecord } from "../services/notes";
import { getCardsForDeck, getDeckRecord } from "../services/study";
import { getLecture } from "../services/lectures";
import { createTimedExam } from "../services/exams";
import type { AuthedRequest } from "../types";

export const quizzesRouter = Router();

function levelFromDifficulty(difficulty: string | undefined, fallback = 1): number {
  if (difficulty === "hard") return 3;
  if (difficulty === "medium") return 2;
  if (difficulty === "easy") return 1;
  return fallback;
}

function difficultyFromLevel(level: number): string {
  return level >= 3 ? "hard" : level === 2 ? "medium" : "easy";
}

async function loadSourceText(userId: string, input: { text?: string; noteId?: string; deckId?: string; lectureId?: string; source?: "text" | "photo" }): Promise<{ text: string; source: string; sourceId: string | null; title: string }> {
  if (input.text?.trim()) return { text: input.text.trim(), source: input.source === "photo" ? "photo" : "text", sourceId: null, title: "" };
  if (input.noteId) {
    const note = getNoteRecord(userId, input.noteId);
    return { text: htmlToText(note.contentHtml), source: "note", sourceId: note.id, title: note.title };
  }
  if (input.deckId) {
    const deck = getDeckRecord(userId, input.deckId);
    const cards = getCardsForDeck(userId, deck.id);
    const text = cards.map((card) => `${card.front.replace(/\{\{c1::(.+?)\}\}/g, "$1")} ${card.back}`).join(". ");
    return { text, source: "deck", sourceId: deck.id, title: deck.title };
  }
  if (input.lectureId) {
    const lecture = getLecture(userId, input.lectureId);
    return { text: lecture.transcriptText, source: "lecture", sourceId: lecture.id, title: lecture.title };
  }
  throw new HttpError(400, "Add source text, a note, a deck, or a lecture to generate a quiz.");
}

quizzesRouter.get(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ quizzes: listQuizzes(user.id), reviewQueue: getReviewQueue(user.id) });
  }),
);

const generateSchema = z.object({
  text: z.string().max(80_000).optional(),
  source: z.enum(["text", "photo"]).optional(),
  noteId: z.string().optional(),
  deckId: z.string().optional(),
  lectureId: z.string().optional(),
  count: z.number().int().min(3).max(20).optional(),
  difficulty: z.enum(["easy", "medium", "hard"]).optional(),
  timeLimitSec: z.number().int().min(0).max(4 * 3600).nullable().optional(),
  title: z.string().trim().max(120).optional(),
});

quizzesRouter.post(
  "/generate",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(generateSchema, req.body);
    const source = await loadSourceText(user.id, body);
    if (!source.text.trim()) throw new HttpError(400, "That source is empty. Add some notes or cards first.");
    const count = body.count ?? 6;
    const difficulty = body.difficulty ?? "medium";
    const result = await runTask<{ title: string; questions: Parameters<typeof createQuizRecord>[1]["questions"] }>({
      userId: user.id, task: "quiz", payload: { text: source.text, count, difficulty, title: body.title || `${source.title || "Practice"} — Practice quiz` }, includeContext: false,
    });
    const questions = result.result.questions ?? [];
    if (questions.length === 0) throw new HttpError(400, "No questions could be made from that source. Add more detailed notes and try again.");
    const quiz = createQuizRecord(user.id, {
      title: body.title || result.result.title || `${source.title || "Practice"} — Practice quiz`,
      source: source.source, sourceId: source.sourceId, difficulty, timeLimitSec: body.timeLimitSec ?? null, level: levelFromDifficulty(difficulty),
      questions: questions.slice(0, 20),
    });
    res.status(201).json({ quiz: { ...quiz, levelLabel: difficulty === "hard" ? "Hard" : difficulty === "medium" ? "Medium" : "Easy" }, questionCount: questions.length, provider: result.provider, mock: result.mock });
  }),
);

/** Timed exam built from weak topics and previously missed questions. */
quizzesRouter.post(
  "/exam",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({
        questionCount: z.number().int().min(3).max(20).optional(),
        timeLimitMinutes: z.number().int().min(5).max(180).optional(),
        difficulty: z.enum(["easy", "medium", "hard"]).optional(),
      }),
      req.body ?? {},
    );
    const result = createTimedExam(user.id, body);
    res.status(201).json({
      quiz: { ...result.quiz, levelLabel: result.quiz.level >= 3 ? "Hard" : result.quiz.level === 2 ? "Medium" : "Easy" },
      questionCount: result.questionCount,
      weakTopics: result.weakTopics,
      missedCount: result.missedCount,
      available: result.available,
    });
  }),
);

/** Full quiz data for offline study packs, including answers and explanations. */
quizzesRouter.get(
  "/:id/offline",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const quiz = getQuizRecord(user.id, String(req.params.id));
    const questions = getStoredQuestions(quiz.id);
    res.json({
      quiz: { ...quiz, levelLabel: quiz.level >= 3 ? "Hard" : quiz.level === 2 ? "Medium" : "Easy" },
      questions,
      attempts: getQuizAttempts(user.id, quiz.id),
      savedAt: nowIso(),
    });
  }),
);

quizzesRouter.get(
  "/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const quiz = getQuizRecord(user.id, String(req.params.id));
    const questions = getStoredQuestions(quiz.id);
    res.json({
      quiz: { ...quiz, levelLabel: quiz.level >= 3 ? "Hard" : quiz.level === 2 ? "Medium" : "Easy" },
      questions: questions.map(publicQuestion),
      attempts: getQuizAttempts(user.id, quiz.id),
    });
  }),
);

quizzesRouter.post(
  "/:id/answer",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const quiz = getQuizRecord(user.id, String(req.params.id));
    const body = parseBody(z.object({ questionId: z.string(), response: z.union([z.string(), z.number()]) }), req.body);
    const question = getStoredQuestion(quiz.id, body.questionId);

    if (question.type === "multiple_choice") {
      const selected = Number(body.response);
      const correct = selected === question.correctIndex;
      res.json({
        questionId: question.id, type: question.type, correct, score: correct ? 1 : 0,
        correctIndex: question.correctIndex, correctAnswer: question.answer,
        explanation: question.explanation, optionRationales: question.optionRationales,
        selectedIndex: selected,
      });
      return;
    }

    const responseText = String(body.response ?? "").trim();
    if (!responseText) throw new HttpError(400, "Write an answer before checking it.");
    if (question.type === "short_answer") {
      const result = await runTask<{ score: number; correct: boolean; feedback: string; missing?: string[] }>({
        userId: user.id, task: "grade_open", payload: { answer: responseText, expected: question.answer, prompt: question.prompt }, includeContext: false,
      });
      const grade = normalizeOpenGrade(result.result);
      if (!grade) throw new HttpError(502, INCOMPLETE_GRADE_MESSAGE);
      res.json({
        questionId: question.id, type: question.type, correct: grade.correct, score: Math.max(0, Math.min(1, grade.score / 100)),
        correctAnswer: question.answer, explanation: question.explanation, feedback: grade.feedback, missing: grade.missing, provider: result.provider, mock: result.mock,
      });
      return;
    }
    // Essay questions are graded against the rubric.
    const result = await runTask<{ score: number; rubric: { criterion: string; score: number; feedback: string }[]; feedback: string; strengths?: string[]; improvements?: string[] }>({
      userId: user.id, task: "essay_grade", payload: { answer: responseText, rubric: question.rubric, prompt: question.prompt }, includeContext: false,
    });
    const grade = normalizeEssayGrade(result.result);
    if (!grade) throw new HttpError(502, INCOMPLETE_GRADE_MESSAGE);
    res.json({
      questionId: question.id, type: question.type, correct: grade.score >= 60, score: Math.max(0, Math.min(1, grade.score / 100)),
      correctAnswer: question.answer, explanation: question.explanation, feedback: grade.feedback,
      rubric: grade.rubric, strengths: grade.strengths, improvements: grade.improvements, provider: result.provider, mock: result.mock,
    });
  }),
);

/** Finish an attempt that was answered offline. Written answers are AI-graded now, during sync. */
quizzesRouter.post(
  "/:id/offline-submit",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const quiz = getQuizRecord(user.id, String(req.params.id));
    const body = parseBody(
      z.object({
        answers: z.array(z.object({ questionId: z.string(), response: z.union([z.string(), z.number()]).optional(), score: z.number().min(0).max(1).optional() })).max(100),
        durationSec: z.number().min(0).max(4 * 3600).default(0),
        timedOut: z.boolean().optional(),
      }),
      req.body,
    );
    const questions = getStoredQuestions(quiz.id);
    const submitted = new Map(body.answers.map((answer) => [answer.questionId, answer]));
    const graded: { questionId: string; response: string | number; score: number }[] = [];
    for (const question of questions) {
      const answer = submitted.get(question.id);
      if (!answer) continue;
      if (question.type === "multiple_choice") {
        const selected = Number(answer.response);
        graded.push({ questionId: question.id, response: selected, score: selected === question.correctIndex ? 1 : 0 });
        continue;
      }
      const responseText = String(answer.response ?? "").trim();
      if (!responseText) continue;
      if (question.type === "short_answer") {
        const result = await runTask<{ score: number; correct: boolean; feedback: string; missing?: string[] }>({
          userId: user.id, task: "grade_open", payload: { answer: responseText, expected: question.answer, prompt: question.prompt }, includeContext: false,
        });
        const grade = normalizeOpenGrade(result.result);
        if (!grade) throw new HttpError(502, INCOMPLETE_GRADE_MESSAGE);
        graded.push({ questionId: question.id, response: responseText, score: Math.max(0, Math.min(1, grade.score / 100)) });
      } else {
        const result = await runTask<{ score: number; rubric: { criterion: string; score: number; feedback: string }[]; feedback: string; strengths?: string[]; improvements?: string[] }>({
          userId: user.id, task: "essay_grade", payload: { answer: responseText, rubric: question.rubric, prompt: question.prompt }, includeContext: false,
        });
        const grade = normalizeEssayGrade(result.result);
        if (!grade) throw new HttpError(502, INCOMPLETE_GRADE_MESSAGE);
        graded.push({ questionId: question.id, response: responseText, score: Math.max(0, Math.min(1, grade.score / 100)) });
      }
    }
    const result = finishQuizAttempt(user.id, quiz.id, { answers: graded, durationSec: body.durationSec, timedOut: body.timedOut });
    const xp = awardXp(user.id, "quizComplete", 25, quiz.id, { scorePercent: result.report.scorePercent, offline: true });
    res.json({ attemptId: result.attemptId, report: result.report, quiz: result.quiz, gamification: { xp: xp.xp, level: xp.level, leveledUp: xp.leveledUp }, reviewQueue: getReviewQueue(user.id) });
  }),
);

quizzesRouter.post(
  "/:id/finish",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const quiz = getQuizRecord(user.id, String(req.params.id));
    const body = parseBody(
      z.object({
        answers: z.array(z.object({ questionId: z.string(), response: z.union([z.string(), z.number()]).optional(), score: z.number().min(0).max(1).optional() })).max(100),
        durationSec: z.number().min(0).max(4 * 3600).default(0),
        timedOut: z.boolean().optional(),
      }),
      req.body,
    );
    const result = finishQuizAttempt(user.id, quiz.id, { answers: body.answers.map((a) => ({ questionId: a.questionId, response: a.response ?? "", score: a.score })), durationSec: body.durationSec, timedOut: body.timedOut });
    const xp = awardXp(user.id, "quizComplete", 25, quiz.id, { scorePercent: result.report.scorePercent });
    res.json({ attemptId: result.attemptId, report: result.report, quiz: result.quiz, gamification: { xp: xp.xp, level: xp.level, leveledUp: xp.leveledUp }, reviewQueue: getReviewQueue(user.id) });
  }),
);

/** Generate a fresh round from the same source at the quiz's current adaptive level. */
quizzesRouter.post(
  "/:id/next-round",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const quiz = getQuizRecord(user.id, String(req.params.id));
    const questions = getStoredQuestions(quiz.id);
    const difficulty = difficultyFromLevel(quiz.level);
    const source = await loadSourceText(user.id, {
      noteId: quiz.source === "note" ? quiz.sourceId ?? undefined : undefined,
      deckId: quiz.source === "deck" ? quiz.sourceId ?? undefined : undefined,
      lectureId: quiz.source === "lecture" ? quiz.sourceId ?? undefined : undefined,
    });
    if (!source.text.trim()) throw new HttpError(400, "The original source is no longer available. Generate a new quiz from your notes.");
    const result = await runTask<{ title: string; questions: Parameters<typeof createQuizRecord>[1]["questions"] }>({
      userId: user.id, task: "quiz", payload: { text: source.text, count: Math.max(3, questions.length), difficulty, title: quiz.title }, includeContext: false,
    });
    const newQuiz = createQuizRecord(user.id, {
      title: quiz.title, source: quiz.source, sourceId: quiz.sourceId, difficulty, timeLimitSec: quiz.timeLimitSec, level: quiz.level,
      questions: result.result.questions ?? [],
    });
    res.status(201).json({ quiz: { ...newQuiz, levelLabel: difficulty === "hard" ? "Hard" : difficulty === "medium" ? "Medium" : "Easy" }, questionCount: (result.result.questions ?? []).length });
  }),
);

/* --------------------------- Review queue ---------------------------- */

export const reviewQueueRouter = Router();

reviewQueueRouter.get(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ queue: getReviewQueue(user.id) });
  }),
);

reviewQueueRouter.post(
  "/:id/clear",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const result = getDb().prepare("UPDATE review_queue SET cleared = 1, updated_at = ? WHERE id = ? AND user_id = ?").run(nowIso(), String(req.params.id), user.id);
    if (result.changes === 0) throw new HttpError(404, "Review item not found.");
    res.json({ ok: true, queue: getReviewQueue(user.id) });
  }),
);

reviewQueueRouter.post(
  "/:id/reopen",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const result = getDb().prepare("UPDATE review_queue SET cleared = 0, updated_at = ? WHERE id = ? AND user_id = ?").run(nowIso(), String(req.params.id), user.id);
    if (result.changes === 0) throw new HttpError(404, "Review item not found.");
    res.json({ ok: true, queue: getReviewQueue(user.id) });
  }),
);
