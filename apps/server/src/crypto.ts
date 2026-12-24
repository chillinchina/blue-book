import sodium from "libsodium-wrappers-sumo";
import fs from "node:fs";
import path from "node:path";
import { config, ensureDataDirs } from "./config";

let key: Uint8Array | null = null;

function decodeKey(raw: string): Uint8Array {
  const trimmed = raw.trim();
  // Accept 64-char hex or base64. Anything else is rejected to avoid weak keys.
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return new Uint8Array(Buffer.from(trimmed, "hex"));
  }
  try {
    const bytes = new Uint8Array(Buffer.from(trimmed, "base64"));
    if (bytes.length === sodium.crypto_secretbox_KEYBYTES) return bytes;
  } catch {
    // fall through to the error below
  }
  throw new Error(
    "DATA_ENCRYPTION_KEY must be 32 bytes encoded as hex (64 chars) or base64. Generate one with: openssl rand -hex 32",
  );
}

/**
 * Load the 32-byte encryption key. In development a key is generated once in
 * data/dev.key. Production requires DATA_ENCRYPTION_KEY to be set.
 */
export async function initCrypto(): Promise<void> {
  await sodium.ready;
  if (key) return;
  const envKey = config.dataEncryptionKey;
  if (envKey) {
    key = decodeKey(envKey);
    return;
  }
  if (config.nodeEnv === "production") {
    throw new Error(
      "DATA_ENCRYPTION_KEY is required in production. Generate one with: openssl rand -hex 32",
    );
  }
  ensureDataDirs();
  const devKeyPath = path.join(config.dataDir, "dev.key");
  if (fs.existsSync(devKeyPath)) {
    key = decodeKey(fs.readFileSync(devKeyPath, "utf8"));
    return;
  }
  key = sodium.randombytes_buf(sodium.crypto_secretbox_KEYBYTES);
  fs.writeFileSync(devKeyPath, Buffer.from(key).toString("base64"), { mode: 0o600 });
}

function getKey(): Uint8Array {
  if (!key) throw new Error("Crypto is not initialized. Call initCrypto() first.");
  return key;
}

/**
 * Encrypt a UTF-8 string with XChaCha20-Poly1305 (libsodium secretbox).
 * Output layout: 24-byte nonce || ciphertext. Returns a Buffer for SQLite BLOBs.
 */
export function encryptText(plain: string): Buffer {
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const cipher = sodium.crypto_secretbox_easy(
    new Uint8Array(Buffer.from(plain, "utf8")),
    nonce,
    getKey(),
  );
  return Buffer.concat([Buffer.from(nonce), Buffer.from(cipher)]);
}

export function decryptText(blob: unknown): string {
  if (blob === null || blob === undefined) return "";
  const bytes = new Uint8Array(blob as Buffer);
  const nonceLength = sodium.crypto_secretbox_NONCEBYTES;
  if (bytes.length < nonceLength + sodium.crypto_secretbox_MACBYTES) {
    throw new Error("Encrypted value is too short or corrupt.");
  }
  const nonce = bytes.slice(0, nonceLength);
  const cipher = bytes.slice(nonceLength);
  const plain = sodium.crypto_secretbox_open_easy(cipher, nonce, getKey());
  if (!plain) throw new Error("Could not decrypt value. Check DATA_ENCRYPTION_KEY.");
  return Buffer.from(plain).toString("utf8");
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

/** Hash passwords with libsodium's Argon2id implementation. */
export function hashPassword(password: string): string {
  if (!key) throw new Error("Crypto is not initialized.");
  return sodium.crypto_pwhash_str(
    password,
    sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE,
    sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE,
  );
}

export function verifyPassword(hash: string, password: string): boolean {
  try {
    return sodium.crypto_pwhash_str_verify(hash, password);
  } catch {
    return false;
  }
}

export function randomToken(bytes = 32): string {
  return sodium.to_base64(
    sodium.randombytes_buf(bytes),
    sodium.base64_variants.URLSAFE_NO_PADDING,
  );
}

export function hashToken(token: string): string {
  // Tokens have 256 bits of entropy, so a plain SHA-256 lookup hash is enough.
  return sodium.to_hex(sodium.crypto_hash_sha256(token));
}

export function sha256Hex(value: string): string {
  return sodium.to_hex(sodium.crypto_hash_sha256(value));
}
