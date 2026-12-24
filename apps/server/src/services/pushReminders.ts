import { getSettings } from "../auth";
import { createId, getDb, nowIso } from "../db";
import { listEvents } from "./calendar";
import { sendWebPush, type PushSubscriptionRecord } from "./webPush";
import type { UserSettings } from "../types";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** True when the local server time falls inside the student's quiet hours (handles midnight wrap). */
export function inQuietHours(settings: UserSettings, now = new Date()): boolean {
  const quiet = settings.notifications.quietHours;
  if (!quiet.enabled) return false;
  const [startH, startM] = quiet.start.split(":").map(Number);
  const [endH, endM] = quiet.end.split(":").map(Number);
  if (![startH, startM, endH, endM].every(Number.isFinite)) return false;
  const start = startH * 60 + startM;
  const end = endH * 60 + endM;
  const minutes = now.getHours() * 60 + now.getMinutes();
  // Match the Settings copy and in-app notifications: equal start and end pauses reminders all day.
  if (start === end) return true;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

function localDay(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface Reminder {
  kind: string;
  refId: string;
  title: string;
  body: string;
  url: string;
}

function subscriptionsForUser(userId: string): SubscriptionRow[] {
  return getDb()
    .prepare("SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ? ORDER BY created_at")
    .all(userId) as SubscriptionRow[];
}

function toSubscription(row: SubscriptionRow): PushSubscriptionRecord {
  return { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } };
}

/** Build the reminders due for one account at this moment (before delivery de-duplication). */
export function remindersForUser(userId: string, settings: UserSettings, now: Date): Reminder[] {
  const db = getDb();
  const reminders: Reminder[] = [];
  const modules = settings.notifications.modules;
  if (modules.calendar !== false) {
    const windowEnd = now.getTime() + 60 * 60_000;
    const events = listEvents(userId).filter((event) => {
      if (event.completed || event.allDay) return false;
      const start = new Date(event.startAt).getTime();
      return start > now.getTime() && start <= windowEnd;
    });
    for (const event of events.slice(0, 3)) {
      const start = new Date(event.startAt);
      const timeLabel = start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      reminders.push({
        kind: "event",
        refId: event.id,
        title: `Coming up: ${event.title}`,
        body: `Starts at ${timeLabel}${event.effortMinutes ? ` · about ${event.effortMinutes} min` : ""}. Open Blue Book for details.`,
        url: "/calendar",
      });
    }
  }
  if (modules.study !== false) {
    const due = (db.prepare("SELECT COUNT(*) AS c FROM cards WHERE user_id = ? AND due <= ?").get(userId, now.toISOString()) as { c: number }).c;
    if (due > 0) {
      reminders.push({
        kind: "due_cards",
        refId: "daily",
        title: `${due} card${due === 1 ? "" : "s"} due today`,
        body: "A short review keeps your streak and memory going. Tap to start.",
        url: "/flashcards",
      });
    }
  }
  return reminders;
}

export interface PushScanResult {
  users: number;
  sent: number;
  failed: number;
  skippedQuiet: number;
}

/**
 * Send due reminders to subscribed devices. Quiet hours are respected, and each reminder is
 * sent once per local day. The sender can be swapped in tests.
 */
export async function runPushReminderScan(options: {
  now?: Date;
  send?: typeof sendWebPush;
  allowUnsafeEndpoints?: boolean;
} = {}): Promise<PushScanResult> {
  const send = options.send ?? (options.allowUnsafeEndpoints ? ((sub, payload, opts) => sendWebPush(sub, payload, { ...opts, allowUnsafeEndpoint: true })) : sendWebPush);
  const db = getDb();
  const now = options.now ?? new Date();
  const sentOn = localDay(now);
  const userIds = (db.prepare("SELECT DISTINCT user_id FROM push_subscriptions").all() as { user_id: string }[]).map((row) => row.user_id);
  let sent = 0;
  let failed = 0;
  let skippedQuiet = 0;
  for (const userId of userIds) {
    const settings = getSettings(userId);
    if (!settings.notifications.browserEnabled) continue;
    if (inQuietHours(settings, now)) {
      skippedQuiet += 1;
      continue;
    }
    const rows = subscriptionsForUser(userId);
    if (rows.length === 0) continue;
    const reminders = remindersForUser(userId, settings, now);
    for (const reminder of reminders) {
      const already = db
        .prepare("SELECT 1 FROM push_deliveries WHERE user_id = ? AND kind = ? AND ref_id = ? AND sent_on = ?")
        .get(userId, reminder.kind, reminder.refId, sentOn);
      if (already) continue;
      let deliveredToAny = false;
      for (const row of rows) {
        try {
          await send(toSubscription(row), { title: reminder.title, body: reminder.body, url: reminder.url, kind: reminder.kind }, { now });
          deliveredToAny = true;
          sent += 1;
        } catch (err) {
          failed += 1;
          const status = (err as { status?: number }).status;
          if (status === 404 || status === 410) {
            db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(row.id);
          }
        }
      }
      if (deliveredToAny) {
        db.prepare(
          "INSERT OR IGNORE INTO push_deliveries (id, user_id, kind, ref_id, sent_on, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).run(createId("pd"), userId, reminder.kind, reminder.refId, sentOn, nowIso());
      }
    }
  }
  return { users: userIds.length, sent, failed, skippedQuiet };
}

/** Start the background reminder loop. Timers are unref'd so they never keep tests or scripts alive. */
export function startPushScheduler(intervalMs = 60_000): NodeJS.Timeout {
  const timer = setInterval(() => {
    void runPushReminderScan().catch((error: Error) => console.error("Push reminder scan failed:", error.message));
  }, intervalMs);
  timer.unref?.();
  return timer;
}
