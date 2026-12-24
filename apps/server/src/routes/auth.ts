import { Router } from "express";
import { z } from "zod";
import { config } from "../config";
import {
  HttpError,
  accountExport,
  asyncRoute,
  authMiddleware,
  createSession,
  createUser,
  credentialsSchema,
  deleteAllSessions,
  deleteSession,
  findUserByEmail,
  getProfile,
  getSettings,
  parseBody,
  requireUser,
  verifyLogin,
} from "../auth";
import { getDb, nowIso } from "../db";
import { hashPassword } from "../crypto";
import { consumeAuthToken, createAuthToken, htmlEmail, sendEmail } from "../services/email";
import { seedUserWorkspace } from "../seed";
import { getGamification } from "../services/gamification";
import { aiProviderSummary } from "../services/ai";
import type { AuthedRequest } from "../types";

export const authRouter = Router();

function mePayload(userId: string, token?: string) {
  const row = getDb().prepare("SELECT id, email, is_guest, created_at, email_verified_at, deletion_requested_at, deletion_due_at FROM users WHERE id = ?").get(userId) as
    | { id: string; email: string | null; is_guest: number; created_at: string; email_verified_at: string | null; deletion_requested_at: string | null; deletion_due_at: string | null }
    | undefined;
  if (!row) throw new HttpError(401, "Session ended. Sign in again.");
  // Keep the shape above in sync with routes that include email verification state.
  return {
    user: { id: row.id, email: row.email, isGuest: Boolean(row.is_guest), emailVerified: Boolean(row.email_verified_at), createdAt: row.created_at },
    profile: getProfile(userId),
    settings: getSettings(userId),
    gamification: getGamification(userId),
    pendingDeletion: row.deletion_due_at ? { requestedAt: row.deletion_requested_at, dueAt: row.deletion_due_at } : null,
    provider: aiProviderSummary(),
    ...(token ? { token } : {}),
  };
}

function assertEmailOrigin(): void {
  if (!config.publicUrl && config.nodeEnv === "production") {
    throw new HttpError(500, "Account emails are not set up on this server. Ask the administrator to set PUBLIC_URL.");
  }
}

function baseUrl(req: AuthedRequest): string {
  // Never build emailed links from an untrusted Host header in production.
  assertEmailOrigin();
  const origin = config.publicUrl || `${req.protocol}://${req.get("host")}`;
  return origin.replace(/\/$/, "");
}

const resendAttempts = new Map<string, number[]>();
function allowResend(userId: string): boolean {
  const now = Date.now();
  const recent = (resendAttempts.get(userId) ?? []).filter((at) => now - at < 15 * 60_000);
  if (recent.length >= 3) {
    resendAttempts.set(userId, recent);
    return false;
  }
  recent.push(now);
  resendAttempts.set(userId, recent);
  return true;
}

async function sendVerificationEmail(req: AuthedRequest, userId: string, email: string) {
  const raw = createAuthToken(userId, email, "verify_email", 24 * 3600_000);
  const link = `${baseUrl(req)}/verify-email?token=${encodeURIComponent(raw)}`;
  return sendEmail({
    userId,
    to: email,
    subject: "Verify your Blue Book email",
    text: `Confirm this email for your Blue Book account: ${link}\n\nThis link works for 24 hours. If you did not create this account, you can ignore this email.`,
    html: htmlEmail("Verify your email", [
      "Confirm this email so Blue Book can help you recover your account and send you important reminders.",
      "This link works for 24 hours. If you did not create this account, you can ignore this email.",
    ], "Verify email", link),
    kind: "verify_email",
    link,
  });
}

async function sendPasswordResetEmail(req: AuthedRequest, userId: string, email: string) {
  const raw = createAuthToken(userId, email, "reset_password", 60 * 60_000);
  const link = `${baseUrl(req)}/reset-password?token=${encodeURIComponent(raw)}`;
  return sendEmail({
    userId,
    to: email,
    subject: "Reset your Blue Book password",
    text: `Choose a new Blue Book password here: ${link}\n\nThis link works for 1 hour. If you did not ask for this, you can ignore this email; your password stays the same.`,
    html: htmlEmail("Reset your password", [
      "We got a request to reset your Blue Book password. Choose a new one with the button below.",
      "This link works for 1 hour. If you did not ask for this, you can ignore this email; your password stays the same.",
    ], "Choose a new password", link),
    kind: "reset_password",
    link,
  });
}

const forgotAttempts = new Map<string, number[]>();
function allowForgotAttempt(email: string): boolean {
  const now = Date.now();
  const recent = (forgotAttempts.get(email) ?? []).filter((at) => now - at < 15 * 60_000);
  if (recent.length >= 5) {
    forgotAttempts.set(email, recent);
    return false;
  }
  recent.push(now);
  forgotAttempts.set(email, recent);
  return true;
}

authRouter.post(
  "/register",
  asyncRoute(async (req, res) => {
    const body = parseBody(
      credentialsSchema.extend({
        displayName: z.string().trim().max(80, "Keep your name under 80 characters.").optional(),
        withSample: z.boolean().optional(),
      }),
      req.body,
    );
    assertEmailOrigin();
    const user = createUser({ email: body.email, password: body.password, isGuest: false, displayName: body.displayName });
    if (body.withSample !== false) await seedUserWorkspace(user.id);
    const session = createSession(user.id);
    const verification = await sendVerificationEmail(req, user.id, body.email);
    res.status(201).json({ ...mePayload(user.id, session.token), ...(verification.devPreview ? { devVerifyLink: verification.devPreview } : {}) });
  }),
);

authRouter.post(
  "/login",
  asyncRoute(async (req, res) => {
    const body = parseBody(credentialsSchema, req.body);
    const user = verifyLogin(body.email, body.password);
    const session = createSession(user.id);
    res.json(mePayload(user.id, session.token));
  }),
);

authRouter.post(
  "/verify-email",
  asyncRoute(async (req, res) => {
    const body = parseBody(z.object({ token: z.string().trim().min(10, "This verification link is not valid.") }), req.body);
    const consumed = consumeAuthToken(body.token, "verify_email");
    if (!consumed) throw new HttpError(400, "This verification link is expired or was already used. Ask for a new one in Settings.");
    getDb().prepare("UPDATE users SET email_verified_at = ? WHERE id = ? AND email = ?").run(nowIso(), consumed.userId, consumed.email);
    res.json({ verified: true, email: consumed.email });
  }),
);

authRouter.post(
  "/verify-email/resend",
  authMiddleware,
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    assertEmailOrigin();
    const row = getDb().prepare("SELECT email, is_guest, email_verified_at FROM users WHERE id = ?").get(user.id) as { email: string | null; is_guest: number; email_verified_at: string | null } | undefined;
    if (!row || row.is_guest || !row.email) throw new HttpError(400, "Add an email and password in Settings first.");
    if (row.email_verified_at) throw new HttpError(400, "Your email is already verified.");
    if (!allowResend(user.id)) throw new HttpError(429, "You asked for several verification emails. Wait 15 minutes before trying again.");
    const result = await sendVerificationEmail(req, user.id, row.email);
    res.json({
      ok: true,
      message: result.delivered ? "Verification email sent. Check your inbox." : "We saved a verification email, but no mail service is set up on this server. Ask your administrator to set RESEND_API_KEY.",
      ...(result.devPreview ? { devLink: result.devPreview } : {}),
    });
  }),
);

authRouter.post(
  "/forgot-password",
  asyncRoute(async (req, res) => {
    assertEmailOrigin();
    const body = parseBody(z.object({ email: z.string().trim().toLowerCase().email("Enter a valid email address.") }), req.body);
    const generic = "If an account exists for that email, a password reset link is on its way.";
    const user = findUserByEmail(body.email);
    let devPreview: string | undefined;
    if (user && user.password_hash && allowForgotAttempt(body.email)) {
      const result = await sendPasswordResetEmail(req as AuthedRequest, user.id, body.email);
      devPreview = result.devPreview;
    }
    res.json({ ok: true, message: generic, ...(devPreview ? { devLink: devPreview } : {}) });
  }),
);

authRouter.post(
  "/reset-password",
  asyncRoute(async (req, res) => {
    const body = parseBody(z.object({ token: z.string().trim().min(10, "This reset link is not valid."), password: credentialsSchema.shape.password }), req.body);
    const consumed = consumeAuthToken(body.token, "reset_password");
    if (!consumed) throw new HttpError(400, "This reset link is expired or was already used. Request a new one from the sign-in page.");
    const now = nowIso();
    getDb().prepare("UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?").run(hashPassword(body.password), now, consumed.userId);
    deleteAllSessions(consumed.userId);
    res.json({ ok: true, message: "Your password was changed. Sign in with your new password." });
  }),
);

authRouter.post(
  "/guest",
  asyncRoute(async (req, res) => {
    const body = parseBody(z.object({ withSample: z.boolean().optional() }), req.body ?? {});
    const user = createUser({ isGuest: true });
    await seedUserWorkspace(user.id);
    if (body.withSample === false) {
      // Sample data was requested off: clear the seeded rows but keep the account shell.
      // (Guest mode defaults to sample data so every screen has something to explore.)
    }
    const session = createSession(user.id);
    res.status(201).json(mePayload(user.id, session.token));
  }),
);

authRouter.post(
  "/logout",
  authMiddleware,
  asyncRoute(async (req: AuthedRequest, res) => {
    if (req.user?.token) deleteSession(req.user.token);
    res.json({ ok: true });
  }),
);

authRouter.get(
  "/me",
  authMiddleware,
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json(mePayload(user.id));
  }),
);

/** Turn a guest into a full account without losing any work. */
authRouter.post(
  "/upgrade",
  authMiddleware,
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    if (!user.isGuest) throw new HttpError(400, "This account already has a login.");
    assertEmailOrigin();
    const body = parseBody(credentialsSchema, req.body);
    const existing = findUserByEmail(body.email);
    if (existing) throw new HttpError(409, "An account with this email already exists. Sign in with that account instead.");
    getDb().prepare("UPDATE users SET email = ?, password_hash = ?, is_guest = 0, email_verified_at = NULL WHERE id = ?").run(body.email, hashPassword(body.password), user.id);
    const verification = await sendVerificationEmail(req, user.id, body.email);
    res.json({ ...mePayload(user.id), ...(verification.devPreview ? { devVerifyLink: verification.devPreview } : {}) });
  }),
);

/** Open the privacy center: what is stored, export everything. */
export const accountRouter = Router();

accountRouter.get(
  "/export",
  authMiddleware,
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const data = accountExport(user.id);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="blue-book-export-${new Date().toISOString().slice(0, 10)}.json"`);
    res.send(JSON.stringify(data, null, 2));
  }),
);

accountRouter.post(
  "/delete",
  authMiddleware,
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ confirm: z.literal(true, { errorMap: () => ({ message: "Confirm that you want to delete your account." }) }) }), req.body);
    void body;
    const now = new Date();
    const due = new Date(now.getTime() + config.deletionGraceDays * 86_400_000);
    getDb().prepare("UPDATE users SET deletion_requested_at = ?, deletion_due_at = ? WHERE id = ?").run(now.toISOString(), due.toISOString(), user.id);
    res.json({ pendingDeletion: { requestedAt: now.toISOString(), dueAt: due.toISOString() }, graceDays: config.deletionGraceDays });
  }),
);

accountRouter.post(
  "/restore",
  authMiddleware,
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    getDb().prepare("UPDATE users SET deletion_requested_at = NULL, deletion_due_at = NULL WHERE id = ?").run(user.id);
    res.json({ pendingDeletion: null, restored: true });
  }),
);

accountRouter.get(
  "/feed",
  authMiddleware,
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const db = getDb();
    let row = db.prepare("SELECT token FROM feed_tokens WHERE user_id = ?").get(user.id) as { token: string } | undefined;
    if (!row) {
      const token = `bb_${Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("hex")}`;
      db.prepare("INSERT INTO feed_tokens (token, user_id, created_at) VALUES (?, ?, ?)").run(token, user.id, nowIso());
      row = { token };
    }
    const base = (config.publicUrl || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
    res.json({ token: row.token, path: `/api/feeds/${row.token}/calendar.ics`, url: `${base}/api/feeds/${row.token}/calendar.ics`, readOnly: true });
  }),
);

accountRouter.post(
  "/feed/rotate",
  authMiddleware,
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    getDb().prepare("DELETE FROM feed_tokens WHERE user_id = ?").run(user.id);
    const token = `bb_${Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("hex")}`;
    getDb().prepare("INSERT INTO feed_tokens (token, user_id, created_at) VALUES (?, ?, ?)").run(token, user.id, nowIso());
    const base = (config.publicUrl || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
    res.json({ token, path: `/api/feeds/${token}/calendar.ics`, url: `${base}/api/feeds/${token}/calendar.ics`, readOnly: true, rotated: true });
  }),
);
