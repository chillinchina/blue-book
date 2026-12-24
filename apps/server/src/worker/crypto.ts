import {
  createCipheriv,
  createDecipheriv,
  createHash,
  pbkdf2Sync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { config } from "../config";

/**
 * Sites Worker crypto. Libsodium's browser build does not start inside Workers,
 * so the Worker uses Node's Web Crypto-compatible primitives instead: AES-256-GCM
 * for stored data and PBKDF2-SHA256 for passwords. The Node server keeps libsodium.
 * Each deployment's database uses one format consistently.
 */

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
/**
 * The hosted Cloudflare Workers runtime rejects PBKDF2 above 100,000 iterations
 * ("Pbkdf2 failed: iteration counts above 100000 are not supported"), which makes
 * account creation, guest upgrade and password reset return a 500 error (and
 * makes existing passwords fail to verify). Local `wrangler dev` does not enforce
 * that limit, so raising this value breaks only the deployed site. Keep it at or
 * below 100,000.
 */
export const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_PREFIX = "pbkdf2-sha256";

let key: Buffer | null = null;

function decodeKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  try {
    const bytes = Buffer.from(trimmed, "base64");
    if (bytes.length === KEY_BYTES) return bytes;
  } catch {
    // Fall through to the error below.
  }
  throw new Error(
    "DATA_ENCRYPTION_KEY must be 32 bytes encoded as hex (64 chars) or base64. Generate one with: openssl rand -hex 32",
  );
}

export async function initCrypto(): Promise<void> {
  if (key) return;
  if (!config.dataEncryptionKey) {
    throw new Error("DATA_ENCRYPTION_KEY is required in production. Generate one with: openssl rand -hex 32");
  }
  key = decodeKey(config.dataEncryptionKey);
}

function getKey(): Buffer {
  if (!key) throw new Error("Crypto is not initialized. Call initCrypto() first.");
  return key;
}

function toBytes(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (typeof value === "string") return Buffer.from(value, "utf8");
  throw new Error("Encrypted value is not valid.");
}

/** Encrypt UTF-8 text. Output layout: 12-byte IV || 16-byte GCM tag || ciphertext. */
export function encryptText(plain: string): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]);
}

export function decryptText(blob: unknown): string {
  if (blob === null || blob === undefined) return "";
  const bytes = toBytes(blob);
  if (bytes.length < IV_BYTES + TAG_BYTES) {
    throw new Error("Encrypted value is too short or corrupt.");
  }
  const iv = bytes.subarray(0, IV_BYTES);
  const tag = bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = bytes.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", getKey(), iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  if (!plain) throw new Error("Could not decrypt value. Check DATA_ENCRYPTION_KEY.");
  return plain.toString("utf8");
}

export function encryptJson(value: unknown): Buffer {
  return encryptText(JSON.stringify(value));
}

export function decryptJson<T>(blob: unknown, fallback: T): T {
  try {
    const text = decryptText(blob);
    if (!text) return fallback;
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/** Hash passwords with PBKDF2-SHA256 and a random salt. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 32, "sha256");
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function verifyPassword(hash: string, password: string): boolean {
  try {
    const parts = hash.split("$");
    if (parts.length !== 4 || parts[0] !== PBKDF2_PREFIX) return false;
    const iterations = Number(parts[1]);
    if (!Number.isFinite(iterations) || iterations < 1000) return false;
    const salt = Buffer.from(parts[2], "hex");
    const expected = Buffer.from(parts[3], "hex");
    if (!salt.length || !expected.length) return false;
    const actual = pbkdf2Sync(password, salt, iterations, expected.length, "sha256");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
