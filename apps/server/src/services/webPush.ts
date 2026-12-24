import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config";
import { assertPublicNetworkHost } from "./netGuard";

/**
 * Minimal Web Push sender (RFC 8030 + RFC 8291 aes128gcm + VAPID RFC 8292) using Node crypto.
 * No third-party dependency; subscriptions come from the browser PushManager.
 */

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface StoredVapid {
  publicKey: string;
  privateKeyJwk: crypto.JsonWebKey;
}

const b64url = (value: Buffer) => value.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (value: string) => Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");

const P256_SPKI_PREFIX = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");

let cachedKeys: StoredVapid | null = null;

export function resetVapidCacheForTests(): void {
  cachedKeys = null;
}

/** True inside the Cloudflare Worker runtime (Freebuff Sites), false on Node. */
export function isWorkerRuntime(): boolean {
  return typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== "undefined";
}

/** True when both VAPID keys are present in the environment. */
export function vapidConfigured(): boolean {
  return Boolean(config.vapidPublicKey && config.vapidPrivateKey);
}

/** Load VAPID keys from env vars or generate and save them once in DATA_DIR/vapid.json. */
export function getVapidKeys(): StoredVapid {
  if (cachedKeys) return cachedKeys;
  if (config.vapidPublicKey && config.vapidPrivateKey) {
    const pub = fromB64url(config.vapidPublicKey);
    const d = fromB64url(config.vapidPrivateKey);
    if (pub.length === 65 && d.length === 32) {
      cachedKeys = {
        publicKey: config.vapidPublicKey,
        privateKeyJwk: {
          kty: "EC",
          crv: "P-256",
          x: b64url(pub.subarray(1, 33)),
          y: b64url(pub.subarray(33, 65)),
          d: b64url(d),
          ext: true,
        },
      };
      return cachedKeys;
    }
  }
  if (isWorkerRuntime()) {
    // Workers have no persistent disk, so generated keys would change on every isolate.
    throw new Error("Web Push keys are not set. Add VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to the site secrets.");
  }
  const file = path.join(config.dataDir, "vapid.json");
  try {
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, "utf8")) as StoredVapid;
      if (saved.publicKey && saved.privateKeyJwk) {
        cachedKeys = saved;
        return saved;
      }
    }
  } catch {
    // Regenerate below if the file is damaged.
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const rawPublic = spki.subarray(spki.length - 65);
  const jwk = privateKey.export({ format: "jwk" }) as crypto.JsonWebKey;
  cachedKeys = { publicKey: b64url(rawPublic), privateKeyJwk: jwk };
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cachedKeys), { mode: 0o600 });
  } catch (err) {
    console.error("Could not save VAPID keys:", (err as Error).message);
  }
  return cachedKeys;
}

export function createVapidAuthHeader(endpoint: string, options: { keys?: StoredVapid; subject?: string; now?: number } = {}): string {
  const keys = options.keys ?? getVapidKeys();
  const audience = new URL(endpoint).origin;
  const nowSec = Math.floor((options.now ?? Date.now()) / 1000);
  const encoder = (value: unknown) => b64url(Buffer.from(JSON.stringify(value), "utf8"));
  const unsigned = `${encoder({ typ: "JWT", alg: "ES256" })}.${encoder({
    aud: audience,
    exp: nowSec + 12 * 3600,
    sub: options.subject ?? config.vapidSubject,
  })}`;
  const privateKey = crypto.createPrivateKey({ key: keys.privateKeyJwk, format: "jwk" });
  const signature = crypto.sign("sha256", Buffer.from(unsigned, "utf8"), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64url(signature)}, k=${keys.publicKey}`;
}

/** Encrypt a push payload per RFC 8291 (aes128gcm, single record). */
export function encryptPushPayload(subscription: PushSubscriptionRecord, payload: Buffer): Buffer {
  const receiverPublicRaw = fromB64url(subscription.keys.p256dh);
  const authSecret = fromB64url(subscription.keys.auth);
  if (receiverPublicRaw.length !== 65 || authSecret.length !== 16) throw new Error("Invalid push subscription keys.");
  const receiverKey = crypto.createPublicKey({ key: Buffer.concat([P256_SPKI_PREFIX, receiverPublicRaw]), format: "der", type: "spki" });
  const { publicKey: senderPublic, privateKey: senderPrivate } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const senderSpki = senderPublic.export({ type: "spki", format: "der" });
  const senderRaw = senderSpki.subarray(senderSpki.length - 65);
  const sharedSecret = crypto.diffieHellman({ privateKey: senderPrivate, publicKey: receiverKey });
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "utf8"), receiverPublicRaw, senderRaw]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32));
  const salt = crypto.randomBytes(16);
  const contentKey = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12));
  const cipher = crypto.createCipheriv("aes-128-gcm", contentKey, nonce);
  const plaintext = Buffer.concat([payload, Buffer.from([0x02])]);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096, 0);
  const header = Buffer.concat([salt, recordSize, Buffer.from([senderRaw.length]), senderRaw]);
  return Buffer.concat([header, ciphertext, tag]);
}

export class PushSendError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

/**
 * Browser push services must be public HTTPS endpoints. Rejecting localhost, private IPs, and
 * hostnames that resolve to private addresses prevents using /api/push as an SSRF relay.
 */
export async function assertPublicPushEndpoint(endpoint: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new PushSendError("The push subscription is not valid.");
  }
  if (url.protocol !== "https:") throw new PushSendError("Push subscription endpoints must use https.");
  if (url.username || url.password) throw new PushSendError("The push subscription is not valid.");
  try {
    await assertPublicNetworkHost(url.hostname);
  } catch {
    throw new PushSendError("Push subscription endpoint must be a public internet address.");
  }
}

export async function sendWebPush(
  subscription: PushSubscriptionRecord,
  payload: unknown,
  options: {
    ttlSec?: number;
    urgency?: "very-low" | "low" | "normal" | "high";
    now?: Date;
    /** Test hook only: skips the public-endpoint check so a local fake receiver can be used. */
    allowUnsafeEndpoint?: boolean;
  } = {},
): Promise<void> {
  if (!options.allowUnsafeEndpoint) await assertPublicPushEndpoint(subscription.endpoint);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  if (plaintext.length > 3000) throw new PushSendError("Push payload is too large.");
  let body: Buffer;
  try {
    body = encryptPushPayload(subscription, plaintext);
  } catch (err) {
    throw new PushSendError((err as Error).message);
  }
  const headers: Record<string, string> = {
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: String(options.ttlSec ?? 86_400),
    Urgency: options.urgency ?? "normal",
    Authorization: createVapidAuthHeader(subscription.endpoint, { now: options.now?.getTime() }),
  };
  let response: Response;
  try {
    response = await fetch(subscription.endpoint, {
      method: "POST",
      headers,
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(12_000),
    });
  } catch (err) {
    throw new PushSendError(`Push service unreachable: ${(err as Error).message}`);
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    throw new PushSendError(`Push service returned ${response.status}${detail ? `: ${detail}` : ""}`, response.status);
  }
}
