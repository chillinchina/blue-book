import { Router } from "express";
import { z } from "zod";
import { HttpError, asyncRoute, getProfile, getSettings, parseBody, requireUser } from "../auth";
import { decryptJson, encryptJson } from "../crypto";
import { createId, getDb, nowIso } from "../db";
import {
  arcadeGameTotalCap, arcadeGameXp, arcadeRewardKey, STARTER_DECK_SIZE, useStreakFreeze, getGamification, awardXp, addNotification,
} from "../services/gamification";
import { deckSummaries } from "../services/study";
import { listEvents } from "../services/calendar";
import { getReviewQueue, listQuizzes } from "../services/quizzes";
import { listNoteRecords } from "../services/notes";
import { studyStats } from "../services/study";
import { parseMeetingDays } from "../services/calendar";
import { aiProviderSummary } from "../services/ai";
import type { AuthedRequest } from "../types";

/* -------------------------- Module states ---------------------------- */

export const stateRouter = Router();

const ALLOWED_MODULES = new Set([
  "food", "language", "career", "campus", "life", "projects", "advisor", "focus",
  "friends", "writing", "reading", "homework", "schedule", "cheatsheet", "calendar", "arcade",
  "habits", "tasks", "reset", "attendance", "exams", "budget", "scholarships", "readings", "sleep",
  "daily", "studytools", "studykit", "campusboard", "moneyplus", "careerplus", "wellness", "toolbox",
]);

stateRouter.get(
  "/:module",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const moduleName = String(req.params.module);
    if (!ALLOWED_MODULES.has(moduleName)) throw new HttpError(404, "Unknown module.");
    const row = getDb().prepare("SELECT data_enc, updated_at FROM module_states WHERE user_id = ? AND module = ?").get(user.id, moduleName) as { data_enc: Buffer; updated_at: string } | undefined;
    if (!row) {
      res.json({ data: null, updatedAt: null });
      return;
    }
    res.json({ data: decryptJson<unknown>(row.data_enc, null), updatedAt: row.updated_at });
  }),
);

stateRouter.put(
  "/:module",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const moduleName = String(req.params.module);
    if (!ALLOWED_MODULES.has(moduleName)) throw new HttpError(404, "Unknown module.");
    const body = parseBody(z.object({ data: z.record(z.unknown()) }), req.body);
    const serialized = JSON.stringify(body.data);
    if (serialized.length > 800_000) throw new HttpError(413, "This data is too large to sync. Remove large files or photos.");
    const now = nowIso();
    getDb()
      .prepare(
        `INSERT INTO module_states (user_id, module, data_enc, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, module) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`,
      )
      .run(user.id, moduleName, encryptJson(body.data), now);

    let xpAwarded = 0;
    if (moduleName === "food" && Array.isArray((body.data as { plan?: unknown[] }).plan) && ((body.data as { plan?: unknown[] }).plan?.length ?? 0) > 0) {
      const weekKey = new Date().toISOString().slice(0, 10);
      const existing = getDb().prepare("SELECT 1 FROM xp_events WHERE user_id = ? AND kind = 'mealPlan' AND ref_id = ?").get(user.id, weekKey);
      if (!existing) {
        awardXp(user.id, "mealPlan", 20, weekKey, { source: "mealPlan" });
        xpAwarded = 20;
      }
    }
    res.json({ data: body.data, updatedAt: now, xpAwarded });
  }),
);

/* --------------------------- Gamification ---------------------------- */

export const gamificationRouter = Router();

gamificationRouter.get(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ gamification: getGamification(user.id), stats: studyStats(user.id) });
  }),
);

const GAME_REWARD_IDS = [
  "quiz-rush", "type-blitz", "match-mania", "true-false", "boss-battle",
  "tower-stack", "tic-tac-toe", "term-bingo", "word-scramble", "letter-saver",
] as const;

/** Award arcade XP once per game + deck per UTC day. Replays still count for best scores. */
gamificationRouter.post(
  "/game",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({
        game: z.enum(GAME_REWARD_IDS),
        deckId: z.string().trim().max(80).optional(),
        score: z.number().int().min(0).max(1_000_000),
        correct: z.number().int().min(0).max(2000),
        total: z.number().int().min(0).max(2000),
      }),
      req.body,
    );
    if (body.total < 1 || body.correct > body.total) throw new HttpError(400, "That game result is not valid.");
    const day = new Date().toISOString().slice(0, 10);
    const db = getDb();
    let deckKey = "starter";
    let deckCardCount = STARTER_DECK_SIZE;
    if (body.deckId) {
      const ownedDeck = db.prepare("SELECT 1 FROM decks WHERE id = ? AND user_id = ?").get(body.deckId, user.id);
      if (!ownedDeck) throw new HttpError(404, "That deck was not found.");
      const counted = db.prepare("SELECT COUNT(*) AS c FROM cards WHERE deck_id = ? AND user_id = ?").get(body.deckId, user.id) as { c: number };
      deckCardCount = counted?.c ?? 0;
      deckKey = body.deckId;
    }
    if (body.total > arcadeGameTotalCap(body.game, deckCardCount)) {
      throw new HttpError(400, "That round size is too large for this deck.");
    }
    const ref = arcadeRewardKey(body.game, deckKey, day);
    const existing = db.prepare("SELECT 1 FROM xp_events WHERE user_id = ? AND kind = 'game' AND ref_id = ?").get(user.id, ref);
    let xpAwarded = 0;
    if (!existing) {
      xpAwarded = arcadeGameXp(body.correct, body.total);
      awardXp(user.id, "game", xpAwarded, ref, {
        game: body.game,
        deckId: deckKey,
        score: body.score,
        correct: body.correct,
        total: body.total,
      });
    }
    res.json({ xpAwarded, alreadyAwarded: Boolean(existing), gamification: getGamification(user.id) });
  }),
);

gamificationRouter.post(
  "/freeze",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), req.body ?? {});
    try {
      const result = useStreakFreeze(user.id, body.date);
      res.json({ ...result, gamification: getGamification(user.id) });
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
  }),
);

/* ---------------------------- Notifications -------------------------- */

export const notificationsRouter = Router();

notificationsRouter.get(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const rows = getDb().prepare("SELECT id, title, body, kind, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40").all(user.id) as { id: string; title: string; body: string; kind: string; read_at: string | null; created_at: string }[];
    res.json({
      notifications: rows.map((row) => ({ id: row.id, title: row.title, body: row.body, kind: row.kind, readAt: row.read_at, createdAt: row.created_at })),
      unread: rows.filter((row) => !row.read_at).length,
    });
  }),
);

notificationsRouter.patch(
  "/:id/read",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    getDb().prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL").run(nowIso(), String(req.params.id), user.id);
    res.json({ ok: true });
  }),
);

notificationsRouter.post(
  "/read-all",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    getDb().prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(nowIso(), user.id);
    res.json({ ok: true });
  }),
);

notificationsRouter.post(
  "/test",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    addNotification(user.id, "Test reminder", "This is how a Blue Book reminder looks. You control reminders in Settings → Notifications.", "info", { bypassQuiet: true });
    res.json({ ok: true });
  }),
);

/* ------------------------------ Dashboard ---------------------------- */

export const dashboardRouter = Router();

dashboardRouter.get(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const db = getDb();
    const now = new Date();
    const events = listEvents(user.id);
    const upcoming = events.filter((event) => !event.completed && new Date(event.endAt).getTime() >= now.getTime() - 86_400_000);
    const deadlines = upcoming.filter((event) => event.type === "deadline" || event.type === "exam").sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
    const courseRows = db.prepare("SELECT id, name, code, color, meeting_days_json, start_time, end_time, location FROM courses WHERE user_id = ?").all(user.id) as { id: string; name: string; code: string; color: string; meeting_days_json: string; start_time: string | null; end_time: string | null; location: string }[];
    const todayDay = (now.getDay() + 6) % 7; // 0 = Monday
    const todayClasses = courseRows
      .filter((course) => parseMeetingDays(course.meeting_days_json).includes(todayDay) && course.start_time)
      .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
      .map((course) => ({ id: course.id, name: course.name, code: course.code, color: course.color, startTime: course.start_time, endTime: course.end_time, location: course.location }));
    const dueCards = (db.prepare("SELECT COUNT(*) AS c FROM cards WHERE user_id = ? AND due <= ?").get(user.id, now.toISOString()) as { c: number }).c;
    const decks = deckSummaries(user.id).filter((deck) => deck.total > 0).sort((a, b) => b.due - a.due || b.total - a.total).slice(0, 4);
    const notes = listNoteRecords(user.id).slice(0, 3);
    const quizzes = listQuizzes(user.id).filter((quiz) => quiz.attempts === 0).slice(0, 2);
    const openReviews = getReviewQueue(user.id).filter((q) => !q.cleared);
    const profile = getProfile(user.id);
    const nowIsoStr = now.toISOString();

    res.json({
      profile: { displayName: profile.displayName, major: profile.major, year: profile.year, school: profile.school },
      todayClasses,
      nextDeadline: deadlines.find((event) => new Date(event.startAt).getTime() >= now.getTime() - 86_400_000) ?? null,
      deadlines: deadlines.slice(0, 5),
      dueCards,
      decks,
      recentNotes: notes,
      quizzes,
      openReviews: openReviews.slice(0, 4),
      upcomingCount: upcoming.length,
      study: studyStats(user.id),
      gamification: getGamification(user.id),
      provider: getSettings(user.id).ai.showProvider ? { name: aiProviderSummary().name } : null,
      generatedAt: nowIsoStr,
    });
  }),
);

/* --------------------------- Account helpers ------------------------- */

export const lookupRouter = Router();

lookupRouter.get(
  "/dashboard-bootstrap",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ courses: (getDb().prepare("SELECT id, name, code FROM courses WHERE user_id = ?").all(user.id) as { id: string; name: string; code: string }[]) });
  }),
);
