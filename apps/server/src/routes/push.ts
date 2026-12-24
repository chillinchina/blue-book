import { Router } from "express";
import { z } from "zod";
import { HttpError, asyncRoute, parseBody, requireUser } from "../auth";
import { createId, getDb, nowIso } from "../db";
import { assertPublicPushEndpoint, getVapidKeys, isWorkerRuntime, sendWebPush, vapidConfigured, PushSendError } from "../services/webPush";
import type { AuthedRequest } from "../types";

export const pushRouter = Router();

function subscriptionCount(userId: string): number {
  return (getDb().prepare("SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?").get(userId) as { c: number }).c;
}

pushRouter.get(
  "/key",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    // The hosted Worker has no disk to store generated keys; it needs the VAPID secrets.
    if (isWorkerRuntime() && !vapidConfigured()) {
      res.json({
        enabled: false,
        publicKey: null,
        subscriptions: subscriptionCount(user.id),
        reason: "Push reminders need VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the site secrets.",
      });
      return;
    }
    res.json({
      enabled: true,
      publicKey: getVapidKeys().publicKey,
      subscriptions: subscriptionCount(user.id),
    });
  }),
);

pushRouter.post(
  "/subscribe",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({
        endpoint: z.string().url("The push subscription is not valid.").max(2000),
        keys: z.object({
          p256dh: z.string().min(20, "The push subscription is missing its key.").max(300),
          auth: z.string().min(8, "The push subscription is missing its secret.").max(200),
        }),
      }),
      req.body,
    );
    try {
      await assertPublicPushEndpoint(body.endpoint);
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    const db = getDb();
    const now = nowIso();
    const existing = db.prepare("SELECT id, user_id FROM push_subscriptions WHERE endpoint = ?").get(body.endpoint) as { id: string; user_id: string } | undefined;
    if (existing) {
      db.prepare("UPDATE push_subscriptions SET user_id = ?, p256dh = ?, auth = ?, user_agent = ?, updated_at = ? WHERE id = ?").run(
        user.id, body.keys.p256dh, body.keys.auth, String(req.headers["user-agent"] ?? "").slice(0, 300), now, existing.id,
      );
    } else {
      db.prepare(
        "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(createId("sub"), user.id, body.endpoint, body.keys.p256dh, body.keys.auth, String(req.headers["user-agent"] ?? "").slice(0, 300), now, now);
    }
    res.status(201).json({ ok: true, subscriptions: subscriptionCount(user.id) });
  }),
);

pushRouter.post(
  "/unsubscribe",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ endpoint: z.string().max(2000).optional() }), req.body ?? {});
    if (body.endpoint) {
      getDb().prepare("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?").run(user.id, body.endpoint);
    } else {
      getDb().prepare("DELETE FROM push_subscriptions WHERE user_id = ?").run(user.id);
    }
    res.json({ ok: true, subscriptions: subscriptionCount(user.id) });
  }),
);

/** Send a test push right now, ignoring quiet hours and the daily reminder de-duplication. */
pushRouter.post(
  "/test",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const rows = getDb().prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?").all(user.id) as { endpoint: string; p256dh: string; auth: string }[];
    if (rows.length === 0) throw new HttpError(400, "Turn on push reminders first, then send a test.");
    let sent = 0;
    let failed = 0;
    let removed = 0;
    for (const row of rows) {
      try {
        await sendWebPush(
          { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
          { title: "Blue Book test reminder", body: "Push reminders work on this device. Quiet hours apply to normal reminders.", url: "/settings", kind: "test" },
          { urgency: "high" },
        );
        sent += 1;
      } catch (error) {
        failed += 1;
        const status = error instanceof PushSendError ? error.status : undefined;
        if (status === 404 || status === 410) {
          getDb().prepare("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?").run(user.id, row.endpoint);
          removed += 1;
        }
      }
    }
    res.json({ sent, failed, removed, subscriptions: subscriptionCount(user.id) });
  }),
);
