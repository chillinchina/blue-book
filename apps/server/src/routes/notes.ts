import { Router } from "express";
import { z } from "zod";
import { HttpError, asyncRoute, getProfile, parseBody, requireUser } from "../auth";
import { createId, getDb, nowIso } from "../db";
import { encryptJson, decryptJson } from "../crypto";
import { htmlToText } from "../text";
import {
  TEMPLATES,
  backlinksFor,
  commentsForNote,
  createNote,
  createShareToken,
  deleteNote,
  getNoteRecord,
  listNoteRecords,
  listNoteVersions,
  noteByShareToken,
  restoreNoteVersion,
  saveSharedNoteText,
  semanticSearch,
  updateNote,
} from "../services/notes";
import { runTask } from "../services/ai";
import { awardXp } from "../services/gamification";
import { createCard, createDeck } from "../services/study";
import { createQuizRecord } from "../services/quizzes";
import type { AuthedRequest } from "../types";

export const notesRouter = Router();

const noteCreateSchema = z.object({
  title: z.string().trim().max(160, "Keep the title under 160 characters.").optional(),
  contentHtml: z.string().max(400_000, "This note is too large. Split it into two notes.").optional(),
  template: z.enum(["blank", "cornell", "lab", "meeting"]).optional(),
  color: z.string().max(24).optional(),
});
const noteUpdateSchema = noteCreateSchema.partial();

notesRouter.get(
  "/templates",
  asyncRoute(async (_req, res) => {
    res.json({ templates: Object.entries(TEMPLATES).map(([id, value]) => ({ id, label: value.label, description: value.description, html: value.html })) });
  }),
);

notesRouter.get(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    let notes = listNoteRecords(user.id);
    if (q) notes = notes.filter((note) => note.title.toLowerCase().includes(q) || note.excerpt.toLowerCase().includes(q));
    res.json({ notes });
  }),
);

notesRouter.get(
  "/search-semantic",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const q = typeof req.query.q === "string" ? req.query.q : "";
    if (!q.trim()) throw new HttpError(400, "Type a question to search your notes.");
    const results = await semanticSearch(user.id, q, 6);
    res.json({ query: q, results });
  }),
);

notesRouter.post(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(noteCreateSchema, req.body ?? {});
    const note = await createNote(user.id, body);
    awardXp(user.id, "note", 15, note.id, { action: "create" });
    res.status(201).json({ note: { ...note, backlinks: [], commentCount: 0 } });
  }),
);

notesRouter.get(
  "/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const note = getNoteRecord(user.id, String(req.params.id));
    const share = getDb().prepare("SELECT token FROM note_shares WHERE note_id = ? AND user_id = ?").get(note.id, user.id) as { token: string } | undefined;
    res.json({
      note: {
        ...note,
        backlinks: backlinksFor(note.id),
        comments: commentsForNote(note.id),
        shareToken: share?.token ?? null,
        plainText: htmlToText(note.contentHtml),
      },
    });
  }),
);

notesRouter.patch(
  "/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(noteUpdateSchema, req.body ?? {});
    const note = await updateNote(user.id, String(req.params.id), body);
    res.json({ note: { ...note, backlinks: backlinksFor(note.id) } });
  }),
);

notesRouter.get(
  "/:id/versions",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ versions: listNoteVersions(user.id, String(req.params.id)) });
  }),
);

notesRouter.post(
  "/:id/versions/:versionId/restore",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const note = await restoreNoteVersion(user.id, String(req.params.id), String(req.params.versionId));
    res.json({ note: { ...note, backlinks: backlinksFor(note.id) } });
  }),
);

notesRouter.delete(
  "/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    deleteNote(user.id, String(req.params.id));
    res.json({ ok: true });
  }),
);

/** One-click AI actions from a note. Selection text wins over the whole note. */
notesRouter.post(
  "/:id/ai",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({
        action: z.enum(["summarize", "outline", "concept_map", "explain", "flashcards", "quiz"]),
        selection: z.string().max(30_000).optional(),
        count: z.number().int().min(1).max(25).optional(),
        depth: z.enum(["short", "deep"]).optional(),
      }),
      req.body,
    );
    const note = getNoteRecord(user.id, String(req.params.id));
    const fullText = htmlToText(note.contentHtml);
    const text = body.selection?.trim() || fullText;
    if (!text.trim()) throw new HttpError(400, "Write something in the note first.");

    if (body.action === "summarize") {
      const result = await runTask<{ summary: string }>({ userId: user.id, task: "summary", payload: { text, depth: body.depth ?? "short" }, includeContext: false });
      res.json({ action: body.action, summary: result.result.summary, provider: result.provider, mock: result.mock });
      return;
    }
    if (body.action === "outline") {
      const result = await runTask<{ sections: { heading: string; points: string[] }[] }>({ userId: user.id, task: "outline", payload: { text }, includeContext: false });
      res.json({ action: body.action, outline: result.result, provider: result.provider, mock: result.mock });
      return;
    }
    if (body.action === "concept_map") {
      const result = await runTask<{ nodes: { id: string; label: string; group: number }[]; edges: { source: string; target: string; label: string }[] }>({ userId: user.id, task: "concept_map", payload: { text }, includeContext: false });
      res.json({ action: body.action, conceptMap: result.result, provider: result.provider, mock: result.mock });
      return;
    }
    if (body.action === "explain") {
      const result = await runTask<{ explanation: string }>({ userId: user.id, task: "explain", payload: { passage: body.selection || fullText, context: fullText.slice(0, 2000) }, includeContext: false });
      res.json({ action: body.action, explanation: result.result.explanation, provider: result.provider, mock: result.mock });
      return;
    }
    if (body.action === "flashcards") {
      const result = await runTask<{ cards: { type: "basic" | "cloze"; front: string; back: string; tags?: string[] }[] }>({
        userId: user.id, task: "flashcards", payload: { text, count: body.count ?? 8, tags: [note.title] }, includeContext: false,
      });
      const generated = (result.result.cards ?? []).filter((card) => card.front && card.back);
      if (generated.length === 0) throw new HttpError(400, "No cards could be made from that text. Add a few full sentences and try again.");
      const deck = createDeck(user.id, { title: `${note.title} — Flashcards`, description: `Generated from your note "${note.title}".`, className: "", examDate: null });
      const created = generated.map((card) =>
        createCard(user.id, deck.id, {
          type: card.type === "cloze" && /\{\{c1::.+\}\}/.test(card.front) ? "cloze" : "basic",
          front: card.front, back: card.back, tags: [...(card.tags ?? []), note.title], sourceNoteId: note.id,
        }),
      );
      awardXp(user.id, "flashcardGen", 10, deck.id, { source: "note", noteId: note.id, count: created.length });
      res.json({ action: body.action, deckId: deck.id, deckTitle: deck.title, cardsCount: created.length, cards: created.slice(0, 3), provider: result.provider, mock: result.mock });
      return;
    }
    if (body.action === "quiz") {
      const result = await runTask<{ title: string; questions: Parameters<typeof createQuizRecord>[1]["questions"] }>({
        userId: user.id, task: "quiz", payload: { text, count: body.count ?? 6, title: `${note.title} — Practice quiz` }, includeContext: false,
      });
      const quiz = createQuizRecord(user.id, {
        title: `${note.title} — Practice quiz`, source: "note", sourceId: note.id, difficulty: "medium", timeLimitSec: null,
        questions: result.result.questions ?? [],
      });
      res.json({ action: body.action, quizId: quiz.id, title: quiz.title, questionCount: (result.result.questions ?? []).length, provider: result.provider, mock: result.mock });
      return;
    }
    throw new HttpError(400, "Unknown action.");
  }),
);

notesRouter.post(
  "/:id/share",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ rotate: z.boolean().optional() }), req.body ?? {});
    const token = createShareToken(user.id, String(req.params.id), Boolean(body.rotate));
    res.json({ token, path: `/collab/${token}` });
  }),
);

notesRouter.get(
  "/:id/comments",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    getNoteRecord(user.id, String(req.params.id));
    res.json({ comments: commentsForNote(String(req.params.id)) });
  }),
);

notesRouter.post(
  "/:id/comments",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    getNoteRecord(user.id, String(req.params.id));
    const body = parseBody(z.object({ body: z.string().trim().min(1, "Write a comment first.").max(2000) }), req.body);
    const authorName = getProfile(user.id).displayName || "You";
    const id = createId("cmt");
    getDb().prepare("INSERT INTO note_comments (id, note_id, user_id, author_name, body_enc, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, String(req.params.id), user.id, authorName, encryptJson(body.body), nowIso());
    res.status(201).json({ comment: { id, authorName, body: body.body, createdAt: nowIso() } });
  }),
);

/* ------------------------- Public share routes ------------------------- */

export const sharedRouter = Router();

sharedRouter.get(
  "/:token",
  asyncRoute(async (req, res) => {
    const note = noteByShareToken(String(req.params.token));
    res.json({ note: { ...note, text: htmlToText(note.contentHtml), comments: commentsForNote(note.id) } });
  }),
);

/** Save plain-text edits from the shared room. Works without WebSockets (for example on Freebuff Sites). */
sharedRouter.put(
  "/:token",
  asyncRoute(async (req, res) => {
    const token = String(req.params.token);
    noteByShareToken(token);
    const body = parseBody(z.object({ text: z.string().max(500_000, "That note is too long for the shared room.") }), req.body);
    await saveSharedNoteText(token, body.text);
    const fresh = noteByShareToken(token);
    res.json({ ok: true, updatedAt: fresh.updatedAt, text: htmlToText(fresh.contentHtml) });
  }),
);

sharedRouter.get(
  "/:token/comments",
  asyncRoute(async (req, res) => {
    const note = noteByShareToken(String(req.params.token));
    res.json({ comments: commentsForNote(note.id) });
  }),
);

sharedRouter.post(
  "/:token/comments",
  asyncRoute(async (req, res) => {
    const note = noteByShareToken(String(req.params.token));
    const body = parseBody(z.object({ body: z.string().trim().min(1, "Write a comment first.").max(2000), authorName: z.string().trim().max(60).optional() }), req.body);
    const id = createId("cmt");
    getDb().prepare("INSERT INTO note_comments (id, note_id, user_id, author_name, body_enc, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, note.id, "guest", body.authorName?.trim() || "Guest", encryptJson(body.body), nowIso());
    res.status(201).json({ comment: { id, authorName: body.authorName?.trim() || "Guest", body: body.body, createdAt: nowIso() } });
  }),
);

/* --------------------------- Markdown export --------------------------- */

function htmlToMarkdown(html: string): string {
  let out = html;
  out = out.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, "# $1\n\n");
  out = out.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, "## $1\n\n");
  out = out.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "### $1\n\n");
  out = out.replace(/<strong[^>]*>([\s\S]*?)<\/strong>|<b[^>]*>([\s\S]*?)<\/b>/gi, "**$1$2**");
  out = out.replace(/<em[^>]*>([\s\S]*?)<\/em>|<i[^>]*>([\s\S]*?)<\/i>/gi, "*$1$2*");
  out = out.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, "`$1`");
  out = out.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, "```\n$1\n```\n");
  out = out.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "- $1\n");
  out = out.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_m, row: string) => `${row.replace(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi, "$1 | ").trim()}\n`);
  out = out.replace(/<\/(p|div|blockquote|ul|ol|table)>/gi, "\n\n");
  out = out.replace(/<br\s*\/?>/gi, "\n");
  out = out.replace(/<[^>]+>/g, "");
  out = out.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

notesRouter.get(
  "/:id/export",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const note = getNoteRecord(user.id, String(req.params.id));
    const format = String(req.query.format ?? "md");
    if (format !== "md") throw new HttpError(400, "Only Markdown export is supported for notes. Use the print button for PDF.");
    const md = `# ${note.title}\n\n${htmlToMarkdown(note.contentHtml)}\n`;
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${note.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 50) || "note"}.md"`);
    res.send(md);
  }),
);

export function decodeCommentBody(blob: Buffer): string {
  return decryptJson(blob, "");
}
