import { config } from "../config";
import { HttpError } from "../auth";
import { getDb, nowIso, parseJson } from "../db";

export interface AiUsageSummary {
  day: string;
  used: number;
  limit: number;
  unlimited: boolean;
  remaining: number | null;
  percent: number | null;
  byTask: Record<string, number>;
  resetAt: string;
}

function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function nextUtcMidnight(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

export function getAiUsage(userId: string, now = new Date()): AiUsageSummary {
  const day = utcDay(now);
  const row = getDb()
    .prepare("SELECT requests, by_task_json FROM ai_usage WHERE user_id = ? AND day = ?")
    .get(userId, day) as { requests: number; by_task_json: string } | undefined;
  const used = Number(row?.requests ?? 0);
  const limit = config.aiDailyLimit;
  const unlimited = limit <= 0;
  return {
    day,
    used,
    limit,
    unlimited,
    remaining: unlimited ? null : Math.max(0, limit - used),
    percent: unlimited ? null : Math.min(100, Math.round((used / Math.max(1, limit)) * 100)),
    byTask: parseJson<Record<string, number>>(row?.by_task_json, {}),
    resetAt: nextUtcMidnight(now),
  };
}

export function assertAiQuota(userId: string, now = new Date()): void {
  const usage = getAiUsage(userId, now);
  if (!usage.unlimited && usage.used >= usage.limit) {
    throw new HttpError(
      429,
      `You reached today's AI limit of ${usage.limit} requests. Try again tomorrow (UTC), or ask your administrator to raise AI_DAILY_LIMIT.`,
    );
  }
}

export function recordAiUsage(userId: string, kind: string, now = new Date()): AiUsageSummary {
  const day = utcDay(now);
  const db = getDb();
  const row = db.prepare("SELECT requests, by_task_json FROM ai_usage WHERE user_id = ? AND day = ?").get(userId, day) as
    | { requests: number; by_task_json: string }
    | undefined;
  const byTask = parseJson<Record<string, number>>(row?.by_task_json, {});
  byTask[kind] = (byTask[kind] ?? 0) + 1;
  const existing = Number(row?.requests ?? 0);
  if (row) {
    db.prepare("UPDATE ai_usage SET requests = ?, by_task_json = ?, updated_at = ? WHERE user_id = ? AND day = ?").run(
      existing + 1, JSON.stringify(byTask), nowIso(), userId, day,
    );
  } else {
    db.prepare("INSERT INTO ai_usage (user_id, day, requests, by_task_json, updated_at) VALUES (?, ?, 1, ?, ?)").run(
      userId, day, JSON.stringify(byTask), nowIso(),
    );
  }
  return getAiUsage(userId, now);
}

/** Check the daily limit and count one request. Call after safety checks, before the provider call. */
export function consumeAiUsage(userId: string, kind: string, now = new Date()): AiUsageSummary {
  assertAiQuota(userId, now);
  return recordAiUsage(userId, kind, now);
}
