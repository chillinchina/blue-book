import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { HttpError, asyncRoute, getProfile, getSettings, parseBody, requireUser } from "../auth";
import { decryptJson, encryptText } from "../crypto";
import { createId, getDb, nowIso } from "../db";
import { CRISIS_RESOURCES } from "../ai/safety";
import { getAIProvider } from "../ai";
import {
  acknowledgeSafety,
  aiProviderSummary,
  assertSafeToContinue,
  clearChatHistory,
  getChatHistory,
  getSafetyState,
  listMemories,
  makeCrisisBlock,
  runChat,
  runTask,
} from "../services/ai";
import { awardXp } from "../services/gamification";
import { consumeAiUsage, getAiUsage } from "../services/aiUsage";
import { listEvents } from "../services/calendar";
import { getReviewQueue } from "../services/quizzes";
import type { AuthedRequest } from "../types";

export const aiRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 } });

/** Short-lived cache so reloading the page or switching tabs does not pay for a new AI brief. */
const dailyBriefCache = new Map<string, { key: string; brief: string; expiresAt: number }>();
const DAILY_BRIEF_TTL_MS = 10 * 60_000;

const chatSchema = z.object({
  mode: z.enum(["tutor", "planner", "writing_coach", "advisor", "casual", "roleplay", "reading"]).default("tutor"),
  message: z.string().trim().min(1, "Write a message first.").max(12_000, "That message is too long. Break it into smaller parts."),
  noteId: z.string().optional(),
  payload: z.record(z.unknown()).optional(),
  saveHistory: z.boolean().optional(),
});

aiRouter.post(
  "/chat",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(chatSchema, req.body);
    const result = await runChat({ userId: user.id, mode: body.mode, message: body.message, noteId: body.noteId, payload: body.payload, saveHistory: body.saveHistory });
    res.json(result);
  }),
);

aiRouter.get(
  "/chat/history",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const mode = typeof req.query.mode === "string" ? req.query.mode : undefined;
    res.json({ messages: getChatHistory(user.id, mode) });
  }),
);

aiRouter.delete(
  "/chat/history",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const mode = typeof req.query.mode === "string" ? req.query.mode : undefined;
    clearChatHistory(user.id, mode);
    res.json({ ok: true });
  }),
);

/* ------------------------------ Memories ------------------------------ */

aiRouter.get(
  "/memories",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ memories: listMemories(user.id) });
  }),
);

aiRouter.post(
  "/memories",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ content: z.string().trim().min(3, "Write something to remember.").max(300), category: z.string().trim().max(40).optional() }), req.body);
    const id = createId("mem");
    const now = nowIso();
    getDb().prepare("INSERT INTO ai_memories (id, user_id, content_enc, category, source, created_at, updated_at) VALUES (?, ?, ?, ?, 'manual', ?, ?)").run(id, user.id, encryptText(body.content), body.category ?? "note", now, now);
    res.status(201).json({ memory: { id, content: body.content, category: body.category ?? "note", source: "manual", createdAt: now, updatedAt: now }, memories: listMemories(user.id) });
  }),
);

aiRouter.patch(
  "/memories/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ content: z.string().trim().min(3, "A memory needs at least 3 characters.").max(300) }), req.body);
    const result = getDb().prepare("UPDATE ai_memories SET content_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(encryptText(body.content), nowIso(), String(req.params.id), user.id);
    if (result.changes === 0) throw new HttpError(404, "Memory not found.");
    res.json({ memories: listMemories(user.id) });
  }),
);

aiRouter.delete(
  "/memories/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const result = getDb().prepare("DELETE FROM ai_memories WHERE id = ? AND user_id = ?").run(String(req.params.id), user.id);
    if (result.changes === 0) throw new HttpError(404, "Memory not found.");
    res.json({ ok: true, memories: listMemories(user.id) });
  }),
);

/* --------------------------- Structured tasks ------------------------ */

aiRouter.post(
  "/task",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ task: z.string().trim().min(1).max(60), payload: z.record(z.unknown()).default({}), includeContext: z.boolean().optional() }), req.body);
    const result = await runTask({ userId: user.id, task: body.task, payload: body.payload, includeContext: body.includeContext });
    res.json(result);
  }),
);

/* -------------------------- Safety baseline -------------------------- */

aiRouter.get(
  "/safety/state",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const state = getSafetyState(user.id);
    if (!state.active) {
      res.json({ active: false, resources: CRISIS_RESOURCES, trustedContact: getProfile(user.id).trustedContact ?? null });
      return;
    }
    const block = makeCrisisBlock(user.id, state.kind ?? "self_harm");
    res.json({ active: true, ...block, resources: CRISIS_RESOURCES, trustedContact: block.trustedContact ?? null });
  }),
);

aiRouter.post(
  "/safety/ack",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ safe: z.boolean() }), req.body);
    const result = acknowledgeSafety(user.id, body.safe);
    res.json(result);
  }),
);

/* ------------------------------- Usage ------------------------------- */

aiRouter.get(
  "/usage",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ usage: getAiUsage(user.id), provider: aiProviderSummary() });
  }),
);

/* ----------------------------- Daily brief --------------------------- */

aiRouter.get(
  "/daily-brief",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    assertSafeToContinue(user.id);
    const settings = getSettings(user.id);
    const now = Date.now();
    const weekEnd = new Date(now + 7 * 86_400_000).toISOString();
    const events = listEvents(user.id).filter((event) => !event.completed && new Date(event.startAt).getTime() <= now + 7 * 86_400_000 && new Date(event.endAt).getTime() >= now - 86_400_000);
    const courseRows = getDb().prepare("SELECT id, name, code FROM courses WHERE user_id = ?").all(user.id) as { id: string; name: string; code: string }[];
    const courseName = (id: string | null) => courseRows.find((c) => c.id === id)?.name ?? "";
    const items = events
      .filter((event) => event.type !== "study" || event.title.startsWith("Review:"))
      .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())
      .map((event) => ({
        id: event.id, title: event.title, startAt: event.startAt, type: event.type, weight: event.weight, effortMinutes: event.effortMinutes,
        courseName: courseName(event.courseId), path: "/calendar",
      }));
    const dueCards = (getDb().prepare("SELECT COUNT(*) AS c FROM cards WHERE user_id = ? AND due <= ?").get(user.id, new Date(now).toISOString()) as { c: number }).c;
    const queue = getReviewQueue(user.id).filter((item) => !item.cleared);

    if (!settings.ai.context.calendar) {
      items.length = 0;
    }
    const briefKey = [
      new Date(now).toISOString().slice(0, 10),
      items.slice(0, 5).map((item) => `${item.id}@${item.startAt}`).join(","),
      `cards:${dueCards}`,
      queue.slice(0, 4).map((item) => item.topic).join(","),
    ].join("|");
    const cached = dailyBriefCache.get(user.id);
    let brief = cached && cached.key === briefKey && cached.expiresAt > Date.now() ? cached.brief : "";
    if (!brief) {
      const message = dueCards > 0 || items.length > 0
        ? `Give me a short daily brief. What should I start first? Upcoming: ${items.slice(0, 5).map((i) => `${i.title} due ${i.startAt}`).join("; ") || "nothing on the calendar"}. Cards due: ${dueCards}.`
        : "Give me a short daily brief for an open day. What is one small thing I could start?";
      try {
        const result = await runChat({ userId: user.id, mode: "planner", message, saveHistory: false, payload: { due: items.slice(0, 5).map((i) => ({ title: i.title, due: i.startAt, weight: i.weight })) } });
        brief = result.reply;
        dailyBriefCache.set(user.id, { key: briefKey, brief, expiresAt: Date.now() + DAILY_BRIEF_TTL_MS });
        if (dailyBriefCache.size > 500) {
          const oldest = dailyBriefCache.keys().next().value;
          if (oldest !== undefined) dailyBriefCache.delete(oldest);
        }
      } catch (error) {
        if (error instanceof HttpError && error.status === 502) brief = "AI briefing is not available right now. The deadline list below is still up to date.";
        else throw error;
      }
    }
    res.json({
      items: items.slice(0, 6), dueCards, weakTopics: queue.slice(0, 4).map((q) => q.topic), brief,
      firstStep: items[0] ?? (dueCards > 0 ? { title: "Review your due cards", path: "/flashcards", startAt: new Date(now).toISOString() } : null),
      provider: aiProviderSummary(),
    });
  }),
);

/* --------------------------- Speech and OCR -------------------------- */

aiRouter.post(
  "/extract-text",
  upload.single("file"),
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const file = req.file;
    if (!file) throw new HttpError(400, "Add a photo or PDF first.");
    const isPdf = file.mimetype === "application/pdf" || /\.pdf$/i.test(file.originalname);
    const isImage = /^image\/(png|jpe?g|webp|heic|gif)$/i.test(file.mimetype);
    if (!isPdf && !isImage) throw new HttpError(415, "Use a PNG, JPG, WebP or PDF file.");
    consumeAiUsage(user.id, "ocr");
    const provider = getAIProvider();
    let extracted;
    try {
      extracted = await provider.extractText({ kind: isPdf ? "pdf" : "image", data: file.buffer, mime: file.mimetype, name: file.originalname });
    } catch (error) {
      throw new HttpError(502, `Could not read that file: ${(error as Error).message}`);
    }
    res.json({ text: extracted.text, mock: Boolean(extracted.mock), provider: provider.name, mockNotice: extracted.mock ? "The mock provider cannot see images. Edit the sample text below before using it, or add a real AI key for real OCR." : null });
  }),
);

aiRouter.post(
  "/tts",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({ text: z.string().trim().min(1).max(4000), speed: z.number().min(0.5).max(2).optional(), language: z.string().trim().max(20).optional() }),
      req.body,
    );
    consumeAiUsage(user.id, "tts");
    const provider = getAIProvider();
    try {
      const audio = await provider.synthesizeSpeech({ text: body.text, speed: body.speed, language: body.language });
      res.json({ ...audio, provider: provider.name });
    } catch (error) {
      throw new HttpError(502, `Speech could not be generated: ${(error as Error).message}`);
    }
  }),
);

aiRouter.post(
  "/speech/score",
  upload.single("audio"),
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = (req.body ?? {}) as Record<string, string | undefined>;
    const target = (body.target ?? "").trim();
    if (!target) throw new HttpError(400, "Type or choose a word or sentence to practice.");
    consumeAiUsage(user.id, "speech");
    const provider = getAIProvider();
    try {
      const result = await provider.scoreSpeech({
        target, recognized: body.recognized?.trim() || undefined, language: body.language || "English",
        audio: req.file?.buffer, mime: req.file?.mimetype,
      });
      res.json({ score: result, provider: provider.name });
    } catch (error) {
      throw new HttpError(502, `Speech could not be scored: ${(error as Error).message}`);
    }
  }),
);

/* ---------------------------- Small extras --------------------------- */

aiRouter.post(
  "/practice/reward",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ kind: z.enum(["focusSession", "homework"]), refId: z.string().max(80).optional() }), req.body);
    const points = body.kind === "focusSession" ? 15 : 10;
    const result = awardXp(user.id, body.kind, points, body.refId, { source: "practice" });
    res.json({ xpAwarded: points, gamification: result });
  }),
);

export function safeJsonHead(value: string): string {
  return decryptJson(encryptText(value).length > 0 ? encryptText(value) : null, value);
}
