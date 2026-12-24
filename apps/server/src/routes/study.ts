import { Router } from "express";
import multer from "multer";
import JSZip from "jszip";
import { readAnkiNotes } from "../platform/ankiStore";
import { z } from "zod";
import { HttpError, asyncRoute, parseBody, requireUser } from "../auth";
import { getDb } from "../db";
import { htmlToText } from "../text";
import {
  createCard,
  createDeck,
  deckSummaries,
  deckToCsv,
  deleteCard,
  getCardRecord,
  getCardsForDeck,
  getCramCards,
  getDeckRecord,
  parseCsv,
  reviewCard,
  studyStats,
  updateCard,
} from "../services/study";
import { runTask } from "../services/ai";
import { awardXp, getGamification } from "../services/gamification";
import { getNoteRecord } from "../services/notes";
import { getLecture } from "../services/lectures";
import type { AuthedRequest } from "../types";
import type { Rating } from "@bluebook/shared";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024 } });

export const studyRouter = Router();

const deckSchema = z.object({
  title: z.string().trim().min(1, "Give your deck a title.").max(120, "Keep the title under 120 characters."),
  description: z.string().trim().max(600).optional(),
  className: z.string().trim().max(80).optional(),
  examDate: z.string().nullable().optional(),
});

const cardSchema = z.object({
  type: z.enum(["basic", "cloze", "multiple_choice", "occlusion", "audio"]).default("basic"),
  front: z.string().trim().min(1, "Add the front of the card.").max(5000),
  back: z.string().trim().min(1, "Add the back of the card.").max(5000),
  data: z.record(z.unknown()).optional(),
  tags: z.array(z.string().trim().max(40)).max(12).optional(),
});

/* ------------------------------- Decks ------------------------------- */

studyRouter.get(
  "/decks",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ decks: deckSummaries(user.id) });
  }),
);

studyRouter.post(
  "/decks",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(deckSchema, req.body);
    const deck = createDeck(user.id, body);
    res.status(201).json({ deck: { ...deck, total: 0, due: 0, newCards: 0, learned: 0, retention: 0, weakest: null } });
  }),
);

studyRouter.get(
  "/decks/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const deck = getDeckRecord(user.id, String(req.params.id));
    res.json({ deck, cards: getCardsForDeck(user.id, deck.id) });
  }),
);

studyRouter.patch(
  "/decks/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(deckSchema.partial(), req.body);
    const deck = getDeckRecord(user.id, String(req.params.id));
    getDb()
      .prepare("UPDATE decks SET title = ?, description = ?, class_name = ?, exam_date = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .run(body.title ?? deck.title, body.description ?? deck.description, body.className ?? deck.className, body.examDate !== undefined ? body.examDate : deck.examDate, new Date().toISOString(), deck.id, user.id);
    res.json({ deck: getDeckRecord(user.id, deck.id) });
  }),
);

studyRouter.delete(
  "/decks/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const deck = getDeckRecord(user.id, String(req.params.id));
    const db = getDb();
    db.prepare("DELETE FROM decks WHERE id = ? AND user_id = ?").run(deck.id, user.id);
    db.prepare("DELETE FROM cards WHERE deck_id = ? AND user_id = ?").run(deck.id, user.id);
    db.prepare("DELETE FROM reviews WHERE deck_id = ? AND user_id = ?").run(deck.id, user.id);
    db.prepare("UPDATE lectures SET deck_id = NULL WHERE deck_id = ? AND user_id = ?").run(deck.id, user.id);
    res.json({ ok: true });
  }),
);

studyRouter.get(
  "/decks/:id/cram",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const deck = getDeckRecord(user.id, String(req.params.id));
    res.json({ deck, cards: getCramCards(user.id, deck.id) });
  }),
);

/* --------------------------- Generate cards -------------------------- */

const generateSchema = z.object({
  text: z.string().max(80_000).optional(),
  noteId: z.string().optional(),
  lectureId: z.string().optional(),
  count: z.number().int().min(1).max(25).optional(),
  tags: z.array(z.string().trim().max(40)).max(8).optional(),
  title: z.string().trim().max(120).optional(),
  createNewDeck: z.boolean().optional(),
  className: z.string().trim().max(80).optional(),
});

/** Add generated cards to a deck from pasted text, a note, or a lecture transcript. */
studyRouter.post(
  "/decks/:id/generate",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(generateSchema, req.body);
    const deck = getDeckRecord(user.id, String(req.params.id));
    let text = body.text?.trim() ?? "";
    let sourceNoteId: string | null = null;
    let lectureId: string | null = null;
    if (!text && body.noteId) {
      const note = getNoteRecord(user.id, body.noteId);
      text = htmlToText(note.contentHtml);
      sourceNoteId = note.id;
    }
    if (!text && body.lectureId) {
      const lecture = getLecture(user.id, body.lectureId);
      text = lecture.transcriptText;
      lectureId = lecture.id;
    }
    if (!text.trim()) throw new HttpError(400, "Paste some text, pick a note, or pick a lecture first.");

    const result = await runTask<{ cards: { type: "basic" | "cloze"; front: string; back: string; tags?: string[] }[] }>({
      userId: user.id, task: "flashcards", payload: { text, count: body.count ?? 8, tags: [...(body.tags ?? []), ...(deck.className ? [deck.className] : [])] }, includeContext: false,
    });
    const generated = (result.result.cards ?? []).filter((card) => card.front && card.back);
    if (generated.length === 0) throw new HttpError(400, "No cards could be made from that text. Add a few full sentences and try again.");
    const created = generated.map((card) =>
      createCard(user.id, deck.id, {
        type: card.type === "cloze" && /\{\{c1::.+\}\}/.test(card.front) ? "cloze" : "basic",
        front: card.front, back: card.back, tags: [...(card.tags ?? []), ...(body.tags ?? [])], sourceNoteId, lectureId,
      }),
    );
    awardXp(user.id, "flashcardGen", 10, deck.id, { source: "generate", count: created.length });
    res.status(201).json({ cards: created, count: created.length, provider: result.provider, mock: result.mock });
  }),
);

/** Create a whole new deck from pasted text (the fast path from the Flashcards page). */
studyRouter.post(
  "/generate-deck",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      generateSchema.extend({ title: z.string().trim().min(1, "Name the new deck.").max(120), initialText: z.string().trim().min(30, "Add text with at least a few sentences.").max(80_000) }),
      req.body,
    );
    const result = await runTask<{ cards: { type: "basic" | "cloze"; front: string; back: string; tags?: string[] }[] }>({
      userId: user.id, task: "flashcards", payload: { text: body.initialText, count: body.count ?? 8, tags: body.tags ?? [] }, includeContext: false,
    });
    const generated = (result.result.cards ?? []).filter((card) => card.front && card.back);
    if (generated.length === 0) throw new HttpError(400, "No cards could be made from that text. Add a few full sentences and try again.");
    const deck = createDeck(user.id, { title: body.title, description: "Generated from text or photos.", className: body.className ?? "", examDate: null });
    const created = generated.map((card) =>
      createCard(user.id, deck.id, {
        type: card.type === "cloze" && /\{\{c1::.+\}\}/.test(card.front) ? "cloze" : "basic",
        front: card.front, back: card.back, tags: card.tags ?? [],
      }),
    );
    awardXp(user.id, "flashcardGen", 10, deck.id, { source: "generate-deck", count: created.length });
    res.status(201).json({ deck, cards: created, count: created.length, provider: result.provider, mock: result.mock });
  }),
);

/* -------------------------------- Cards ------------------------------ */

studyRouter.post(
  "/decks/:id/cards",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(cardSchema, req.body);
    const deck = getDeckRecord(user.id, String(req.params.id));
    if (body.type === "multiple_choice") {
      const choices = Array.isArray(body.data?.choices) ? (body.data.choices as unknown[]).filter((c) => String(c).trim()) : [];
      if (choices.length < 2) throw new HttpError(400, "Multiple choice cards need at least two choices.");
      if (typeof body.data?.correctIndex !== "number" || body.data.correctIndex < 0 || body.data.correctIndex >= choices.length) throw new HttpError(400, "Pick which choice is correct.");
    }
    if (body.type === "cloze" && !/\{\{c1::.+\}\}/.test(body.front)) throw new HttpError(400, "Cloze cards need a hidden part like {{c1::term}} in the front.");
    if (body.type === "occlusion") {
      const boxes = Array.isArray(body.data?.boxes) ? body.data.boxes : [];
      if (!body.data?.image) throw new HttpError(400, "Add a diagram image for image occlusion.");
      if (boxes.length === 0) throw new HttpError(400, "Draw at least one box over the labels you want to hide.");
    }
    const card = createCard(user.id, deck.id, { type: body.type, front: body.front, back: body.back, data: body.data ?? {}, tags: body.tags ?? [] });
    res.status(201).json({ card });
  }),
);

studyRouter.patch(
  "/cards/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(cardSchema.partial(), req.body);
    const card = updateCard(user.id, String(req.params.id), { type: body.type, front: body.front, back: body.back, data: body.data, tags: body.tags });
    res.json({ card });
  }),
);

studyRouter.delete(
  "/cards/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    deleteCard(user.id, String(req.params.id));
    res.json({ ok: true });
  }),
);

studyRouter.post(
  "/cards/:id/review",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({
        rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)], { errorMap: () => ({ message: "Choose Again, Hard, Good or Easy." }) }),
        elapsedMs: z.number().min(0).max(600_000).optional(),
      }),
      req.body,
    );
    const result = reviewCard(user.id, String(req.params.id), body.rating as Rating, body.elapsedMs ?? 0);
    const xp = awardXp(user.id, "review", 5, String(req.params.id), { rating: body.rating, deckId: result.card.deckId });
    res.json({ card: result.card, intervalLabel: result.intervalLabel, nextDue: result.nextDue, xpAwarded: 5, gamification: { xp: xp.xp, level: xp.level, leveledUp: xp.leveledUp } });
  }),
);

studyRouter.get(
  "/study/stats",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ stats: studyStats(user.id), gamification: getGamification(user.id) });
  }),
);

studyRouter.get(
  "/decks/:id/export.csv",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const deck = getDeckRecord(user.id, String(req.params.id));
    const csv = deckToCsv(getCardsForDeck(user.id, deck.id));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${deck.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 40) || "deck"}.csv"`);
    res.send(csv);
  }),
);

/* ----------------------------- CSV import ---------------------------- */

studyRouter.post(
  "/decks/import/csv",
  upload.single("file"),
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const file = req.file;
    const csvText = file ? file.buffer.toString("utf8") : String((req.body as { csv?: string }).csv ?? "");
    if (!csvText.trim()) throw new HttpError(400, "Add a CSV file with front,back columns.");
    const deckTitle = String((req.body as { title?: string }).title ?? "").trim() || (file?.originalname ?? "Imported deck").replace(/\.csv$/i, "");
    const rows = parseCsv(csvText).slice(0, 1000);
    if (rows.length === 0) throw new HttpError(400, "That CSV file is empty.");
    const start = rows[0][0]?.toLowerCase() === "front" ? 1 : 0;
    const dataRows = rows.slice(start).filter((row) => row.length >= 2 && row[0] && row[1]);
    if (dataRows.length === 0) throw new HttpError(400, "No cards found. The CSV needs a front column and a back column.");
    const deck = createDeck(user.id, { title: deckTitle });
    const created = dataRows.map((row) =>
      createCard(user.id, deck.id, {
        type: /<[a-z][\s\S]*>/i.test(row[0]) || /<[a-z][\s\S]*>/i.test(row[1]) ? "basic" : /\{\{c1::.+\}\}/.test(row[0]) ? "cloze" : "basic",
        front: /<[a-z][\s\S]*>/i.test(row[0]) ? htmlToText(row[0]) : row[0],
        back: /<[a-z][\s\S]*>/i.test(row[1]) ? htmlToText(row[1]) : row[1],
        tags: (row[2] ?? "").split(/\s+/).filter(Boolean).slice(0, 8),
      }),
    );
    res.status(201).json({ deck, imported: created.length, skipped: rows.length - 1 - dataRows.length });
  }),
);

/* ---------------------------- Anki import ---------------------------- */

interface AnkiNote {
  flds: string;
  tags: string;
  type?: number;
}

async function parseApkg(buffer: Buffer): Promise<{ notes: AnkiNote[]; warning?: string }> {
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files);
  const entryName = ["collection.anki21", "collection.anki2"].find((name) => names.includes(name));
  if (!entryName) {
    if (names.some((name) => name.startsWith("collection.anki21b"))) {
      throw new HttpError(422, "This .apkg uses Anki's newer zstd-compressed format. Export it from Anki with 'Support older Anki versions' enabled, then import again.");
    }
    throw new HttpError(422, "This file does not look like an Anki deck. It has no collection.anki2 inside.");
  }
  const data = await zip.files[entryName].async("uint8array");
  const notes = (await readAnkiNotes(data)) as AnkiNote[];
  return { notes };
}

studyRouter.post(
  "/decks/import/anki",
  upload.single("file"),
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const file = req.file;
    if (!file) throw new HttpError(400, "Choose an Anki .apkg file to import.");
    if (file.size > 50 * 1024 * 1024) throw new HttpError(413, "That .apkg is larger than 50 MB. Export a smaller deck from Anki.");
    const deckTitle = String((req.body as { title?: string }).title ?? "").trim() || file.originalname.replace(/\.apkg$/i, "");
    let parsed: { notes: AnkiNote[] };
    try {
      parsed = await parseApkg(file.buffer);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(422, "Could not read that .apkg file. It may be damaged or password-protected.");
    }
    const deck = createDeck(user.id, { title: deckTitle, description: "Imported from Anki." });
    let imported = 0;
    let skipped = 0;
    for (const note of parsed.notes.slice(0, 2000)) {
      const fields = note.flds.split("\x1f");
      if (fields.length < 2) {
        skipped += 1;
        continue;
      }
      let front = fields[0];
      let back = fields[1];
      const isCloze = /\{\{c\d+::/.test(front);
      if (isCloze) {
        // Convert Anki cloze numbering to the c1 format our card renderer understands.
        front = front.replace(/\{\{c\d+::/g, "{{c1::");
        const match = front.match(/\{\{c1::(.+?)(?:::[^}]*)?\}\}/);
        back = match?.[1] ?? fields[1] ?? "Cloze";
        front = front.replace(/::[^}]*\}\}/g, "}}");
      }
      front = htmlToText(front.replace(/<br\s*\/?>/gi, "\n"));
      back = htmlToText(back.replace(/<br\s*\/?>/gi, "\n"));
      if (!front.trim() || !back.trim()) {
        skipped += 1;
        continue;
      }
      createCard(user.id, deck.id, {
        type: isCloze ? "cloze" : "basic",
        front,
        back,
        tags: (note.tags ?? "").split(/\s+/).filter(Boolean).slice(0, 8),
      });
      imported += 1;
    }
    if (imported === 0) {
      getDb().prepare("DELETE FROM decks WHERE id = ?").run(deck.id);
      throw new HttpError(422, "No importable notes were found in that .apkg. Image-only or cloze-only decks may need manual review.");
    }
    res.status(201).json({ deck, imported, skipped });
  }),
);

