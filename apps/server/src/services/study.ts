import {
  cramOrder,
  estimatedRetention,
  newCard,
  scheduleCard,
  type CardState,
  type Rating,
  type SchedulerCard,
} from "@bluebook/shared";
import { decryptJson, encryptJson } from "../crypto";
import { createId, getDb, nowIso, parseJson } from "../db";
import { HttpError } from "../auth";
import { getAIProvider } from "../ai";

export type CardType = "basic" | "cloze" | "multiple_choice" | "occlusion" | "audio";

export interface CardRecord extends SchedulerCard {
  id: string;
  deckId: string;
  type: CardType;
  front: string;
  back: string;
  data: Record<string, unknown>;
  tags: string[];
  sourceNoteId: string | null;
  lectureId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeckRecord {
  id: string;
  title: string;
  description: string;
  className: string;
  examDate: string | null;
  createdAt: string;
  updatedAt: string;
}

function rowToCard(row: Record<string, unknown>): CardRecord {
  return {
    id: String(row.id),
    deckId: String(row.deck_id),
    type: (row.type as CardType) ?? "basic",
    front: decryptJson(row.front_enc, ""),
    back: decryptJson(row.back_enc, ""),
    data: row.data_enc ? decryptJson<Record<string, unknown>>(row.data_enc, {}) : {},
    tags: parseJson<string[]>(row.tags_json, []),
    sourceNoteId: row.source_note_id ? String(row.source_note_id) : null,
    lectureId: row.lecture_id ? String(row.lecture_id) : null,
    due: String(row.due),
    stability: Number(row.stability ?? 0),
    difficulty: Number(row.difficulty ?? 0),
    elapsedDays: Number(row.elapsed_days ?? 0),
    scheduledDays: Number(row.scheduled_days ?? 0),
    reps: Number(row.reps ?? 0),
    lapses: Number(row.lapses ?? 0),
    state: Number(row.state ?? 0) as CardState,
    lastReview: row.last_review ? String(row.last_review) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function getDeckRecord(userId: string, deckId: string): DeckRecord {
  const row = getDb().prepare("SELECT * FROM decks WHERE id = ? AND user_id = ?").get(deckId, userId) as Record<string, unknown> | undefined;
  if (!row) throw new HttpError(404, "Deck not found.");
  return { id: String(row.id), title: String(row.title), description: String(row.description ?? ""), className: String(row.class_name ?? ""), examDate: row.exam_date ? String(row.exam_date) : null, createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
}

export function createDeck(userId: string, input: { title: string; description?: string; className?: string; examDate?: string | null }): DeckRecord {
  const id = createId("deck");
  const now = nowIso();
  getDb().prepare("INSERT INTO decks (id, user_id, title, description, class_name, exam_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, userId, input.title.trim() || "Untitled deck", input.description?.trim() ?? "", input.className?.trim() ?? "", input.examDate || null, now, now,
  );
  return getDeckRecord(userId, id);
}

export function getCardsForDeck(userId: string, deckId: string): CardRecord[] {
  const rows = getDb().prepare("SELECT * FROM cards WHERE deck_id = ? AND user_id = ? ORDER BY created_at").all(deckId, userId) as Record<string, unknown>[];
  return rows.map(rowToCard);
}

export function deckSummaries(userId: string) {
  const decks = getDb().prepare("SELECT * FROM decks WHERE user_id = ? ORDER BY updated_at DESC").all(userId) as Record<string, unknown>[];
  const now = Date.now();
  return decks.map((row) => {
    const deck = { id: String(row.id), title: String(row.title), description: String(row.description ?? ""), className: String(row.class_name ?? ""), examDate: row.exam_date ? String(row.exam_date) : null, createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
    const cards = getCardsForDeck(userId, deck.id);
    const due = cards.filter((c) => new Date(c.due).getTime() <= now).length;
    return {
      ...deck,
      total: cards.length,
      due,
      newCards: cards.filter((c) => c.state === 0).length,
      learned: cards.filter((c) => c.state === 2).length,
      retention: estimatedRetention(cards),
      weakest: [...cards].filter((c) => c.reps > 0).sort((a, b) => a.stability - b.stability)[0]?.front ?? null,
    };
  });
}

export function createCard(
  userId: string,
  deckId: string,
  input: { type?: CardType; front: string; back: string; data?: Record<string, unknown>; tags?: string[]; due?: string; sourceNoteId?: string | null; lectureId?: string | null; scheduler?: Partial<SchedulerCard> },
): CardRecord {
  const db = getDb();
  const id = createId("card");
  const now = nowIso();
  const base = newCard(new Date(input.due ?? now));
  const sched = { ...base, ...(input.scheduler ?? {}) };
  const type = input.type ?? "basic";
  const tags = [...new Set((input.tags ?? []).map((tag) => tag.trim()).filter(Boolean))];
  db.prepare(
    `INSERT INTO cards (id, user_id, deck_id, type, front_enc, back_enc, data_enc, tags_json, source_note_id, lecture_id, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, state, last_review, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, userId, deckId, type, encryptJson(input.front), encryptJson(input.back), encryptJson(input.data ?? {}), JSON.stringify(tags), input.sourceNoteId ?? null, input.lectureId ?? null,
    sched.due, sched.stability, sched.difficulty, sched.elapsedDays, sched.scheduledDays, sched.reps, sched.lapses, sched.state, sched.lastReview, now, now,
  );
  db.prepare("UPDATE decks SET updated_at = ? WHERE id = ?").run(now, deckId);
  return getCardRecord(userId, id);
}

export function getCardRecord(userId: string, cardId: string): CardRecord {
  const row = getDb().prepare("SELECT * FROM cards WHERE id = ? AND user_id = ?").get(cardId, userId) as Record<string, unknown> | undefined;
  if (!row) throw new HttpError(404, "Card not found.");
  return rowToCard(row);
}

export function updateCard(
  userId: string,
  cardId: string,
  patch: { type?: CardType; front?: string; back?: string; data?: Record<string, unknown>; tags?: string[] },
): CardRecord {
  const current = getCardRecord(userId, cardId);
  const next = {
    type: patch.type ?? current.type,
    front: patch.front ?? current.front,
    back: patch.back ?? current.back,
    data: patch.data ?? current.data,
    tags: patch.tags ?? current.tags,
  };
  getDb().prepare("UPDATE cards SET type = ?, front_enc = ?, back_enc = ?, data_enc = ?, tags_json = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(
    next.type, encryptJson(next.front), encryptJson(next.back), encryptJson(next.data), JSON.stringify(next.tags), nowIso(), cardId, userId,
  );
  return getCardRecord(userId, cardId);
}

export function deleteCard(userId: string, cardId: string): void {
  const card = getCardRecord(userId, cardId);
  getDb().prepare("DELETE FROM cards WHERE id = ? AND user_id = ?").run(cardId, userId);
  getDb().prepare("UPDATE decks SET updated_at = ? WHERE id = ?").run(nowIso(), card.deckId);
}

/** Apply a review rating using the FSRS scheduler and store the log. */
export function reviewCard(
  userId: string,
  cardId: string,
  rating: Rating,
  elapsedMs = 0,
  now = new Date(),
): { card: CardRecord; intervalLabel: string; nextDue: string; xpAwarded: number } {
  const card = getCardRecord(userId, cardId);
  if (![1, 2, 3, 4].includes(rating)) throw new HttpError(400, "Choose Again, Hard, Good or Easy.");
  const before = { ...card };
  const result = scheduleCard(
    { due: card.due, stability: card.stability, difficulty: card.difficulty, elapsedDays: card.elapsedDays, scheduledDays: card.scheduledDays, reps: card.reps, lapses: card.lapses, state: card.state, lastReview: card.lastReview },
    rating,
    now,
  );
  const db = getDb();
  const nowStr = now.toISOString();
  const run = db.transaction(() => {
    db.prepare(
      `UPDATE cards SET due = ?, stability = ?, difficulty = ?, elapsed_days = ?, scheduled_days = ?, reps = ?, lapses = ?, state = ?, last_review = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    ).run(result.due, result.stability, result.difficulty, result.elapsedDays, result.scheduledDays, result.reps, result.lapses, result.state, result.lastReview, nowStr, cardId, userId);
    db.prepare("INSERT INTO reviews (id, card_id, user_id, deck_id, rating, reviewed_at, elapsed_ms, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      createId("rev"), cardId, userId, card.deckId, rating, nowStr, Math.max(0, Math.min(600_000, Math.round(elapsedMs))), result.state,
    );
    db.prepare("UPDATE decks SET updated_at = ? WHERE id = ?").run(nowStr, card.deckId);
  });
  run();
  // XP and level-up are handled by the route so seed data can skip it.
  return { card: getCardRecord(userId, cardId), intervalLabel: result.intervalLabel, nextDue: result.due, xpAwarded: 0 };
}

export function getCramCards(userId: string, deckId: string): CardRecord[] {
  getDeckRecord(userId, deckId);
  return cramOrder(getCardsForDeck(userId, deckId).map((card) => ({ ...card })));
}

export function studyStats(userId: string) {
  const db = getDb();
  const cards = (db.prepare("SELECT * FROM cards WHERE user_id = ?").all(userId) as Record<string, unknown>[]).map(rowToCard);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const reviews = db.prepare("SELECT rating, reviewed_at, elapsed_ms FROM reviews WHERE user_id = ? ORDER BY reviewed_at").all(userId) as { rating: number; reviewed_at: string; elapsed_ms: number }[];
  const todayReviews = reviews.filter((r) => r.reviewed_at >= todayStart);
  const weak = cards
    .filter((c) => c.reps > 0)
    .sort((a, b) => a.stability - b.stability || b.lapses - a.lapses)
    .slice(0, 5)
    .map((c) => ({ id: c.id, deckId: c.deckId, front: c.front, stability: Number(c.stability.toFixed(1)), lapses: c.lapses, retention: Math.round(estimatedRetention([c]) ) }));
  const days: { day: string; date: string; minutes: number; reviews: number }[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const key = d.toISOString().slice(0, 10);
    const dayReviews = reviews.filter((r) => r.reviewed_at.slice(0, 10) === key);
    days.push({
      day: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
      date: key,
      minutes: Math.round(dayReviews.reduce((sum, r) => sum + r.elapsed_ms, 0) / 60000),
      reviews: dayReviews.length,
    });
  }
  return {
    totalCards: cards.length,
    dueNow: cards.filter((c) => new Date(c.due).getTime() <= now.getTime()).length,
    newCards: cards.filter((c) => c.state === 0).length,
    retention: estimatedRetention(cards),
    reviewsToday: todayReviews.length,
    minutesToday: Math.round(todayReviews.reduce((sum, r) => sum + r.elapsed_ms, 0) / 60000),
    totalReviews: reviews.length,
    weakCards: weak,
    byDay: days,
  };
}

/** Parse a simple CSV file: front,back,tags. Handles quoted commas and escaped quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') inQuotes = true;
    else if (char === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i += 1;
      row.push(cell.trim());
      cell = "";
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
    } else {
      cell += char;
    }
  }
  row.push(cell.trim());
  if (row.some((value) => value.length > 0)) rows.push(row);
  return rows;
}

export function csvEscape(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function deckToCsv(cards: CardRecord[]): string {
  const lines = ["front,back,type,tags"];
  for (const card of cards) {
    lines.push([card.front, card.back, card.type, card.tags.join(" ")].map(csvEscape).join(","));
  }
  return lines.join("\n");
}
