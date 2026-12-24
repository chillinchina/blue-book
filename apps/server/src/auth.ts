import type { NextFunction, Response } from "express";
import { z } from "zod";
import { config } from "./config";
import {
  decryptJson,
  encryptJson,
  hashPassword,
  hashToken,
  randomToken,
  verifyPassword,
} from "./crypto";
import { createId, getDb, nowIso } from "./db";
import type { AuthedRequest, AuthUser, UserProfile, UserSettings } from "./types";
import { DEFAULT_PROFILE, DEFAULT_SETTINGS } from "./types";

export class HttpError extends Error {
  constructor(public status: number, message: string, public fields?: Record<string, string>) {
    super(message);
  }
}

export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z
    .string()
    .min(8, "Use at least 8 characters for your password.")
    .max(200, "That password is too long."),
});

function deepMerge<T extends Record<string, unknown>>(base: T, patch: Partial<T> | undefined): T {
  if (!patch) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const current = out[key];
    if (value && typeof value === "object" && !Array.isArray(value) && current && typeof current === "object" && !Array.isArray(current)) {
      out[key] = deepMerge(current as Record<string, unknown>, value as Record<string, unknown>);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out as T;
}

export function getSettings(userId: string): UserSettings {
  const row = getDb().prepare("SELECT data_enc FROM settings WHERE user_id = ?").get(userId) as { data_enc: Buffer } | undefined;
  const saved = row ? decryptJson<Partial<UserSettings>>(row.data_enc, {}) : {};
  return deepMerge(DEFAULT_SETTINGS as unknown as Record<string, unknown>, saved as Record<string, unknown>) as unknown as UserSettings;
}

export function saveSettings(userId: string, patch: Partial<UserSettings>): UserSettings {
  const current = getSettings(userId) as unknown as Record<string, unknown>;
  const merged = deepMerge(current, patch as Record<string, unknown>) as unknown as UserSettings;
  getDb()
    .prepare(
      `INSERT INTO settings (user_id, data_enc, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`,
    )
    .run(userId, encryptJson(merged), nowIso());
  return merged;
}

export function getProfile(userId: string): UserProfile {
  const row = getDb().prepare("SELECT display_name_enc, profile_enc FROM users WHERE id = ?").get(userId) as
    | { display_name_enc: Buffer | null; profile_enc: Buffer | null }
    | undefined;
  if (!row) return { ...DEFAULT_PROFILE };
  const profile = decryptJson<Partial<UserProfile>>(row.profile_enc, {});
  const displayName = row.display_name_enc ? decryptJson<string>(row.display_name_enc, "") : "";
  return { ...DEFAULT_PROFILE, ...profile, displayName: profile.displayName || displayName || "" };
}

export function saveProfile(userId: string, patch: Partial<UserProfile>): UserProfile {
  const current = getProfile(userId);
  const merged: UserProfile = { ...current, ...patch };
  getDb()
    .prepare("UPDATE users SET display_name_enc = ?, profile_enc = ? WHERE id = ?")
    .run(
      encryptJson(merged.displayName || ""),
      encryptJson({ ...merged, displayName: "" }),
      userId,
    );
  return merged;
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = randomToken(32);
  const expires = new Date(Date.now() + config.sessionDays * 86_400_000).toISOString();
  getDb()
    .prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .run(hashToken(token), userId, nowIso(), expires);
  return { token, expiresAt: expires };
}

export function deleteSession(token: string): void {
  getDb().prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
}

export function deleteAllSessions(userId: string): void {
  getDb().prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function createUser(input: {
  email?: string | null;
  password?: string | null;
  isGuest?: boolean;
  displayName?: string;
}): AuthUser {
  const db = getDb();
  const id = createId("usr");
  const now = nowIso();
  const email = input.email ? input.email.trim().toLowerCase() : null;
  if (email) {
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) throw new HttpError(409, "An account with this email already exists. Sign in instead.");
  }
  const displayName = input.displayName?.trim() || "";
  db.prepare(
    `INSERT INTO users (id, email, password_hash, is_guest, display_name_enc, profile_enc, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    email,
    input.password ? hashPassword(input.password) : null,
    input.isGuest ? 1 : 0,
    encryptJson(displayName),
    encryptJson({ ...DEFAULT_PROFILE }),
    now,
  );
  db.prepare("INSERT INTO settings (user_id, data_enc, updated_at) VALUES (?, ?, ?)").run(
    id,
    encryptJson(DEFAULT_SETTINGS),
    now,
  );
  return { id, email, isGuest: Boolean(input.isGuest) };
}

export function findUserByEmail(email: string): { id: string; email: string; password_hash: string | null; is_guest: number } | undefined {
  return getDb()
    .prepare("SELECT id, email, password_hash, is_guest FROM users WHERE email = ?")
    .get(email.trim().toLowerCase()) as { id: string; email: string; password_hash: string | null; is_guest: number } | undefined;
}

export function verifyLogin(email: string, password: string): AuthUser {
  const row = findUserByEmail(email);
  if (!row || !row.password_hash || !verifyPassword(row.password_hash, password)) {
    throw new HttpError(401, "Email or password is not correct.");
  }
  return { id: row.id, email: row.email, isGuest: false };
}

/** Remove every row that belongs to a user. Used for deletion and expired guests. */
export function purgeUser(userId: string): void {
  const db = getDb();
  const tables = [
    "sessions", "settings", "notes", "note_chunks", "note_shares", "note_comments", "decks", "cards",
    "reviews", "quizzes", "quiz_attempts", "lectures", "lecture_notes", "calendar_events", "courses",
    "grade_categories", "grade_items", "feed_tokens", "ai_memories", "chat_messages", "module_states",
    "xp_events", "streak_freezes", "review_queue", "notifications", "note_versions", "push_subscriptions",
    "push_deliveries", "ai_usage", "auth_tokens", "email_outbox", "users",
  ];
  const run = db.transaction(() => {
    // Child rows that do not carry a user_id.
    db.prepare("DELETE FROM note_links WHERE from_note_id IN (SELECT id FROM notes WHERE user_id = ?) OR to_note_id IN (SELECT id FROM notes WHERE user_id = ?)").run(userId, userId);
    db.prepare("DELETE FROM quiz_questions WHERE quiz_id IN (SELECT id FROM quizzes WHERE user_id = ?)").run(userId);
    for (const table of tables) {
      db.prepare(`DELETE FROM ${table} WHERE ${table === "users" ? "id" : table === "settings" ? "user_id" : "user_id"} = ?`).run(userId);
    }
  });
  run();
}

/** Permanently delete accounts whose 7-day grace period has ended. */
export function purgeExpiredAccounts(): void {
  const db = getDb();
  const due = db
    .prepare("SELECT id FROM users WHERE deletion_due_at IS NOT NULL AND deletion_due_at <= ?")
    .all(nowIso()) as { id: string }[];
  for (const row of due) purgeUser(row.id);
}

export function authMiddleware(req: AuthedRequest, _res: Response, next: NextFunction): void {
  try {
    purgeExpiredAccounts();
    const header = req.headers.authorization;
    let token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    // Media elements and download links cannot set headers, so those routes accept ?token=.
    if (!token && typeof req.query.token === "string" && req.query.token) token = req.query.token;
    if (!token) {
      next();
      return;
    }
    const row = getDb()
      .prepare(
        `SELECT u.id, u.email, u.is_guest, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      )
      .get(hashToken(token)) as { id: string; email: string | null; is_guest: number; expires_at: string } | undefined;
    if (row && row.expires_at > nowIso()) {
      req.user = { id: row.id, email: row.email, isGuest: Boolean(row.is_guest), token };
    }
    next();
  } catch (error) {
    next(error);
  }
}

export function requireUser(req: AuthedRequest): AuthUser {
  if (!req.user) throw new HttpError(401, "Sign in to continue.");
  return req.user;
}

/** Wrap async route handlers so errors reach the error middleware. */
export function asyncRoute(
  handler: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<unknown> | unknown,
) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

/** Parse a request body with zod and throw a friendly 400 with field errors. */
export function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join(".") || "form";
      if (!fields[key]) fields[key] = issue.message;
    }
    throw new HttpError(400, Object.values(fields)[0] ?? "Please check the form.", fields);
  }
  return result.data;
}

export function accountExport(userId: string): Record<string, unknown> {
  const db = getDb();
  const user = db.prepare("SELECT id, email, is_guest, created_at, deletion_requested_at, deletion_due_at FROM users WHERE id = ?").get(userId);
  const notes = (db.prepare("SELECT id, title_enc, content_enc, template, color, created_at, updated_at FROM notes WHERE user_id = ?").all(userId) as { id: string; title_enc: Buffer; content_enc: Buffer; template: string; color: string; created_at: string; updated_at: string }[]).map((n) => ({
    id: n.id, title: decryptJson(n.title_enc, ""), contentHtml: decryptJson(n.content_enc, ""), template: n.template, color: n.color, createdAt: n.created_at, updatedAt: n.updated_at,
  }));
  const decks = (db.prepare("SELECT * FROM decks WHERE user_id = ?").all(userId) as Record<string, unknown>[]).map((d) => ({
    ...d,
    cards: (db.prepare("SELECT * FROM cards WHERE deck_id = ?").all(d.id) as Record<string, unknown>[]).map((c) => ({
      id: c.id, type: c.type, front: decryptJson(c.front_enc, ""), back: decryptJson(c.back_enc, ""), data: c.data_enc ? decryptJson(c.data_enc, {}) : null, tags: JSON.parse(String(c.tags_json ?? "[]")), due: c.due, stability: c.stability, difficulty: c.difficulty, reps: c.reps, lapses: c.lapses, state: c.state, lastReview: c.last_review,
    })),
  }));
  const decodeJsonRows = (rows: Record<string, unknown>[], jsonCols: string[] = []) =>
    rows.map((row) => {
      const out: Record<string, unknown> = { ...row };
      for (const [key, value] of Object.entries(row)) {
        if (key.endsWith("_enc") && value) {
          const cleanKey = key.replace(/_enc$/, "");
          out[cleanKey] = decryptJson(value, "");
          delete out[key];
        }
      }
      for (const col of jsonCols) if (typeof out[col] === "string") out[col.replace(/_json$/, "")] = JSON.parse(out[col] as string);
      return out;
    });
  const tables: [string, string[]][] = [
    ["notes", []], ["decks", []],
    ["quizzes", []], ["quiz_attempts", ["answers_enc", "report_enc"]],
    ["lectures", []], ["lecture_notes", []],
    ["calendar_events", []], ["courses", ["meeting_days_json"]],
    ["ai_memories", []], ["chat_messages", []], ["module_states", []],
    ["xp_events", ["meta_json"]], ["notifications", []], ["review_queue", []],
  ];
  const data: Record<string, unknown> = {
    exportedAt: nowIso(),
    account: user,
    profile: getProfile(userId),
    settings: getSettings(userId),
    notes,
    decks,
  };
  for (const [table, jsonCols] of tables.slice(2)) {
    if (table === "module_states") {
      const rows = db.prepare("SELECT module, data_enc, updated_at FROM module_states WHERE user_id = ?").all(userId) as { module: string; data_enc: Buffer; updated_at: string }[];
      data.moduleStates = Object.fromEntries(rows.map((row) => [row.module, { data: decryptJson(row.data_enc, null), updatedAt: row.updated_at }]));
    } else {
      const rows = db.prepare(`SELECT * FROM ${table} WHERE user_id = ?`).all(userId) as Record<string, unknown>[];
      data[table] = decodeJsonRows(rows, jsonCols);
    }
  }
  const categories = db.prepare("SELECT * FROM grade_categories WHERE user_id = ?").all(userId) as Record<string, unknown>[];
  const items = db.prepare("SELECT * FROM grade_items WHERE user_id = ?").all(userId) as Record<string, unknown>[];
  data.gradeCategories = categories.map((c) => ({ ...c, items: items.filter((i) => i.category_id === c.id) }));
  const versions = db.prepare("SELECT id, note_id, title_enc, content_enc, word_count, reason, created_at FROM note_versions WHERE user_id = ? ORDER BY created_at DESC").all(userId) as { id: string; note_id: string; title_enc: Buffer; content_enc: Buffer; word_count: number; reason: string; created_at: string }[];
  data.noteVersions = versions.map((v) => ({
    id: v.id, noteId: v.note_id, title: decryptJson(v.title_enc, ""), contentHtml: decryptJson(v.content_enc, ""), wordCount: v.word_count, reason: v.reason, createdAt: v.created_at,
  }));
  return data;
}
