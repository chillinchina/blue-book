import { config } from "../config";
import { encryptText, hashToken, randomToken } from "../crypto";
import { createId, getDb, nowIso } from "../db";

export interface EmailInput {
  userId?: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  kind: string;
  link?: string;
}

export interface EmailResult {
  delivered: boolean;
  error?: string;
  /** Reset/verification link shown only outside production when no email could be sent. */
  devPreview?: string;
}

/**
 * Send a transactional email. Uses an HTTPS email API (Resend-compatible) when EMAIL_API_KEY /
 * RESEND_API_KEY is set. Without a key, the message is saved to email_outbox and logged; in
 * development the link is returned so local testing works without any mail account.
 */
export async function sendEmail(input: EmailInput): Promise<EmailResult> {
  const db = getDb();
  let delivered = false;
  let error: string | undefined;
  if (config.emailApiKey) {
    try {
      const response = await fetch(config.emailApiUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.emailApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: config.emailFrom,
          to: [input.to],
          subject: input.subject,
          text: input.text,
          html: input.html,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) {
        delivered = true;
      } else {
        const detail = (await response.text().catch(() => "")).slice(0, 300);
        error = `Email service returned ${response.status}${detail ? `: ${detail}` : ""}`;
      }
    } catch (err) {
      error = (err as Error).message;
    }
  }
  const now = nowIso();
  try {
    // Bodies and the live link contain single-use tokens, so keep them encrypted at rest.
    db.prepare(
      `INSERT INTO email_outbox (id, user_id, to_email, subject, text_body, html_body, link, kind, delivered, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      createId("eml"),
      input.userId ?? null,
      input.to,
      input.subject,
      encryptText(input.text),
      encryptText(input.html),
      input.link ? encryptText(input.link) : null,
      input.kind,
      delivered ? 1 : 0,
      error ?? null,
      now,
    );
  } catch (err) {
    console.error("Could not save email to the outbox:", (err as Error).message);
  }
  if (!delivered && config.nodeEnv !== "production") {
    console.log(`[email] ${input.kind} to ${input.to}: ${input.subject}${input.link ? ` — ${input.link}` : ""}${error ? ` (not delivered: ${error})` : ""}`);
  }
  const devPreview = !delivered && config.nodeEnv !== "production" ? input.link : undefined;
  return { delivered, error, ...(devPreview ? { devPreview } : {}) };
}

export type AuthTokenPurpose = "verify_email" | "reset_password";

/** Create a single-use, hashed auth token (verification or password reset). */
export function createAuthToken(userId: string, email: string, purpose: AuthTokenPurpose, ttlMs: number): string {
  const db = getDb();
  const raw = randomToken(32);
  const now = Date.now();
  const nowIsoStr = new Date(now).toISOString();
  db.prepare("DELETE FROM auth_tokens WHERE expires_at < ? OR (used_at IS NOT NULL AND created_at < ?)").run(nowIsoStr, new Date(now - 86_400_000).toISOString());
  // A new link replaces older unused links for the same account and purpose.
  db.prepare("UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL").run(nowIsoStr, userId, purpose);
  db.prepare(
    "INSERT INTO auth_tokens (token_hash, user_id, email, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(hashToken(raw), userId, email.trim().toLowerCase(), purpose, new Date(now + ttlMs).toISOString(), nowIsoStr);
  return raw;
}

/** Find and consume a valid token. Returns the user id and email, or null. */
export function consumeAuthToken(raw: string, purpose: AuthTokenPurpose): { userId: string; email: string } | null {
  if (!raw.trim()) return null;
  const db = getDb();
  const hash = hashToken(raw.trim());
  const row = db
    .prepare("SELECT user_id, email, purpose, expires_at, used_at FROM auth_tokens WHERE token_hash = ?")
    .get(hash) as { user_id: string; email: string; purpose: string; expires_at: string; used_at: string | null } | undefined;
  if (!row || row.purpose !== purpose || row.used_at || row.expires_at <= nowIso()) return null;
  const result = db.prepare("UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL").run(nowIso(), hash);
  if (result.changes === 0) return null;
  return { userId: row.user_id, email: row.email };
}

export function htmlEmail(title: string, lines: string[], linkLabel: string, link: string): string {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<!doctype html><html><body style="margin:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#12151f">
  <div style="max-width:520px;margin:24px auto;background:#ffffff;border:1px solid #e6e0d4;border-radius:16px;padding:28px">
    <p style="font-size:12px;font-weight:bold;letter-spacing:0.12em;text-transform:uppercase;color:#6b7180;margin:0 0 10px">Blue Book</p>
    <h1 style="font-size:26px;line-height:1.15;margin:0 0 14px">${escape(title)}</h1>
    ${lines.map((line) => `<p style="font-size:15px;line-height:1.55;color:#3c4250;margin:0 0 12px">${escape(line)}</p>`).join("")}
    <p style="margin:22px 0"><a href="${escape(link)}" style="display:inline-block;background:#1f4bff;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 20px;border-radius:12px">${escape(linkLabel)}</a></p>
    <p style="font-size:12px;line-height:1.5;color:#6b7180;margin:0;word-break:break-all">If the button does not work, copy this link into your browser:<br>${escape(link)}</p>
  </div></body></html>`;
}
