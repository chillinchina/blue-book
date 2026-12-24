import { computeBadges, levelFromXp, studyStreak, xpForLevel } from "@bluebook/shared";
import { decryptJson } from "../crypto";
import { createId, getDb, nowIso } from "../db";
import { getSettings } from "../auth";

export type XpKind =
  | "review"
  | "note"
  | "quizComplete"
  | "lecture"
  | "mealPlan"
  | "focusSession"
  | "homework"
  | "flashcardGen"
  | "dailyFirst"
  | "game"
  | "badge";

/** XP for a completed arcade round: 5–30 XP, based on correct answers and accuracy. */
export function arcadeGameXp(correct: number, total: number): number {
  if (!Number.isFinite(total) || total < 1 || !Number.isFinite(correct) || correct < 0) return 0;
  const safeCorrect = Math.min(Math.floor(correct), Math.floor(total));
  const accuracy = safeCorrect / total;
  return Math.min(30, Math.max(5, Math.round((5 + safeCorrect * 2) * (0.75 + 0.25 * accuracy))));
}

/** Fixed sample deck size; keep in sync with STARTER_CARDS in apps/web/src/lib/arcade.ts. */
export const STARTER_DECK_SIZE = 12;

// Games where attempts can exceed the card count (repeated questions, wrong taps, or cycling
// through rounds) need a fixed cap; question-per-card games are capped by the deck's size.
const ARCADE_TOTAL_CAPS: Partial<Record<string, number>> = {
  "match-mania": 6,
  "letter-saver": 5,
  "term-bingo": 12,
  "tic-tac-toe": 9,
  "boss-battle": 24,
  "tower-stack": 24,
};

/** Largest honest round total for a game on a deck with this many cards. */
export function arcadeGameTotalCap(game: string, deckCardCount: number): number {
  if (!Number.isFinite(deckCardCount) || deckCardCount <= 0) return 0;
  return ARCADE_TOTAL_CAPS[game] ?? Math.min(2000, Math.floor(deckCardCount));
}

/** One XP award per game, deck, and UTC day. */
export function arcadeRewardKey(game: string, deckId: string | null | undefined, day: string): string {
  return `${game}:${deckId || "starter"}:${day}`;
}

export function awardXp(
  userId: string,
  kind: XpKind,
  points: number,
  refId?: string,
  meta: Record<string, unknown> = {},
): { xp: number; leveledUp: boolean; level: number } {
  const db = getDb();
  const before = totalXp(userId);
  db.prepare("INSERT INTO xp_events (id, user_id, kind, points, ref_id, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    createId("xp"),
    userId,
    kind,
    points,
    refId ?? null,
    JSON.stringify(meta),
    nowIso(),
  );
  const after = before + points;
  const beforeLevel = levelFromXp(before).level;
  const afterLevel = levelFromXp(after).level;
  if (afterLevel > beforeLevel) {
    addNotification(userId, `Level ${afterLevel} — ${levelFromXp(after).title}`, "You reached a new level. Your streak and badges are on your home screen.", "xp");
  }
  return { xp: after, leveledUp: afterLevel > beforeLevel, level: afterLevel };
}

export function totalXp(userId: string): number {
  const row = getDb().prepare("SELECT COALESCE(SUM(points), 0) AS total FROM xp_events WHERE user_id = ?").get(userId) as { total: number };
  return row.total;
}

function insertNotification(userId: string, title: string, body: string, kind: string): void {
  getDb().prepare("INSERT INTO notifications (id, user_id, title, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(createId("ntf"), userId, title, body, kind, nowIso());
}

/**
 * Add an in-app notification. Module switches can mute a module, and quiet hours
 * defer reminders until the quiet window ends instead of buzzing at 2 a.m.
 */
export function addNotification(userId: string, title: string, body: string, kind = "info", options: { bypassQuiet?: boolean } = {}): void {
  let settings: ReturnType<typeof getSettings>;
  try {
    settings = getSettings(userId);
  } catch {
    insertNotification(userId, title, body, kind);
    return;
  }
  const moduleEnabled = settings.notifications.modules?.[kind];
  if (moduleEnabled === false) return;

  const quiet = settings.notifications.quietHours;
  const now = new Date();
  if (quiet?.enabled && !options.bypassQuiet) {
    const [startH, startM] = quiet.start.split(":").map(Number);
    const [endH, endM] = quiet.end.split(":").map(Number);
    const startMin = (startH || 0) * 60 + (startM || 0);
    const endMin = (endH || 0) * 60 + (endM || 0);
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const inQuiet = startMin === endMin ? true : startMin < endMin ? nowMin >= startMin && nowMin < endMin : nowMin >= startMin || nowMin < endMin;
    if (inQuiet) {
      let delayMinutes = startMin === endMin ? 24 * 60 : (endMin - nowMin + 24 * 60) % (24 * 60);
      if (delayMinutes <= 0) delayMinutes = 1;
      const timer = setTimeout(() => insertNotification(userId, title, body, kind), Math.min(delayMinutes, 12 * 60) * 60_000);
      timer.unref?.();
      return;
    }
  }
  insertNotification(userId, title, body, kind);
}

export function getGamification(userId: string) {
  const db = getDb();
  const events = db.prepare("SELECT kind, points, created_at FROM xp_events WHERE user_id = ? ORDER BY created_at").all(userId) as { kind: string; points: number; created_at: string }[];
  const freezes = (db.prepare("SELECT freeze_date FROM streak_freezes WHERE user_id = ?").all(userId) as { freeze_date: string }[]).map((r) => r.freeze_date);
  const xp = events.reduce((sum, e) => sum + e.points, 0);
  const level = levelFromXp(xp);
  // Badge awards carry 0 XP and are written when gamification loads, so they
  // must not count as a study day or start a streak on a fresh account.
  const streak = studyStreak(
    events.filter((e) => e.kind !== "badge").map((e) => ({ createdAt: e.created_at })),
    freezes,
  );
  const countKind = (kind: string) => events.filter((e) => e.kind === kind).length;
  const stats = {
    cardsReviewed: db.prepare("SELECT COUNT(*) AS c FROM reviews WHERE user_id = ?").get(userId) as { c: number },
    notes: db.prepare("SELECT COUNT(*) AS c FROM notes WHERE user_id = ?").get(userId) as { c: number },
    quizzes: db.prepare("SELECT COUNT(*) AS c FROM quiz_attempts WHERE user_id = ? AND completed_at IS NOT NULL").get(userId) as { c: number },
    lectures: db.prepare("SELECT COUNT(*) AS c FROM lectures WHERE user_id = ? AND status = 'ready'").get(userId) as { c: number },
    meals: countKind("mealPlan"),
    focusSessions: countKind("focusSession"),
  };
  const badges = computeBadges({
    cardsReviewed: stats.cardsReviewed.c,
    notes: stats.notes.c,
    quizzes: stats.quizzes.c,
    lectures: stats.lectures.c,
    meals: stats.meals,
    streak,
    focusSessions: stats.focusSessions,
  });
  // Store newly earned badges once so they can trigger a toast/notification.
  for (const badge of badges) {
    if (!badge.earned) continue;
    const exists = db.prepare("SELECT 1 FROM xp_events WHERE user_id = ? AND kind = 'badge' AND ref_id = ?").get(userId, badge.id);
    if (!exists) {
      db.prepare("INSERT INTO xp_events (id, user_id, kind, points, ref_id, meta_json, created_at) VALUES (?, ?, 'badge', 0, ?, '{}', ?)").run(createId("xp"), userId, badge.id, nowIso());
      addNotification(userId, `Badge earned: ${badge.name}`, badge.description, "badge");
    }
  }
  return {
    xp,
    level,
    streak,
    freezes,
    freezesAvailable: Math.max(0, 2 - freezes.length),
    badges,
    totals: {
      cardsReviewed: stats.cardsReviewed.c,
      notes: stats.notes.c,
      quizzes: stats.quizzes.c,
      lectures: stats.lectures.c,
      focusSessions: stats.focusSessions,
    },
    chart: buildWeeklyXp(events),
    xpForNextLevel: xpForLevel(level.level + 1),
  };
}

function buildWeeklyXp(events: { points: number; created_at: string }[]): { day: string; xp: number }[] {
  const out: { day: string; xp: number }[] = [];
  const now = new Date();
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const key = d.toISOString().slice(0, 10);
    out.push({
      day: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
      xp: events.filter((e) => e.created_at.slice(0, 10) === key).reduce((sum, e) => sum + e.points, 0),
    });
  }
  return out;
}

/** Spend a freeze token for a missed day (yesterday by default). Never penalizes. */
export function useStreakFreeze(userId: string, date?: string): { freezeDate: string; freezesLeft: number } {
  const db = getDb();
  const target = date ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const existing = db.prepare("SELECT 1 FROM streak_freezes WHERE user_id = ? AND freeze_date = ?").get(userId, target);
  if (existing) {
    const count = (db.prepare("SELECT COUNT(*) AS c FROM streak_freezes WHERE user_id = ?").get(userId) as { c: number }).c;
    return { freezeDate: target, freezesLeft: Math.max(0, 2 - count) };
  }
  const used = (db.prepare("SELECT COUNT(*) AS c FROM streak_freezes WHERE user_id = ?").get(userId) as { c: number }).c;
  if (used >= 2) throw new Error("You have used both streak freezes for now. Your streak is still safe — no guilt here.");
  db.prepare("INSERT INTO streak_freezes (user_id, freeze_date, created_at) VALUES (?, ?, ?)").run(userId, target, nowIso());
  return { freezeDate: target, freezesLeft: Math.max(0, 2 - (used + 1)) };
}

/** Module state helper shared by routes that keep flexible feature data. */
export function getModuleState<T>(userId: string, module: string, fallback: T): T {
  const row = getDb().prepare("SELECT data_enc FROM module_states WHERE user_id = ? AND module = ?").get(userId, module) as { data_enc: Buffer } | undefined;
  if (!row) return fallback;
  return decryptJson<T>(row.data_enc, fallback);
}
