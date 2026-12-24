import { applyConfigEnv, config } from "../config";
import { initCrypto } from "../crypto";
import { aiProviderSummary } from "../services/ai";
import { closeWorkerDb, exportWorkerDb, isWorkerDbDirty, openWorkerDb } from "./db";

/** Minimal shapes for the bindings Freebuff Sites attaches to the Worker. */
export interface WorkerFiles {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: Uint8Array): Promise<unknown>;
  delete(key: string): Promise<void>;
}

export interface WorkerDatabaseBinding {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<{ meta?: { changes?: number } }>;
    };
  };
}

export interface WorkerAssets {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  DB?: WorkerDatabaseBinding;
  FILES?: WorkerFiles;
  ASSETS?: WorkerAssets;
  [key: string]: unknown;
}

const DB_KEY = "bluebook/db.sqlite";
const LOCK_ID = 1;
const LOCK_TTL_MS = 120_000;
const LOCK_WAIT_MS = 35_000;
const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "microphone=(self), camera=(), geolocation=()",
};

let envRef: WorkerEnv | null = null;
let cryptoReady: Promise<void> | null = null;
let lockTableReady = false;
let localQueue: Promise<void> = Promise.resolve();

export function getWorkerEnv(): WorkerEnv {
  if (!envRef) throw new Error("The Worker environment is not ready.");
  return envRef;
}

export function getWorkerFiles(): WorkerFiles {
  const files = getWorkerEnv().FILES;
  if (!files) throw new Error("Blue Book file storage is not attached yet.");
  return files;
}

function envStrings(env: WorkerEnv, request: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") out[key] = value;
  }
  out.NODE_ENV = out.NODE_ENV || "production";
  if (!out.PUBLIC_URL) out.PUBLIC_URL = new URL(request.url).origin;
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS },
  });
}

function jsonError(status: number, message: string): Response {
  return jsonResponse(status, { error: message });
}

/** Serialize work inside this isolate so the in-memory sql.js database has one owner. */
function enqueueLocal<T>(task: () => Promise<T>): Promise<T> {
  const run = localQueue.then(task, task);
  localQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function ensureLockTable(db: WorkerDatabaseBinding): Promise<void> {
  if (lockTableReady) return;
  await db
    .prepare("CREATE TABLE IF NOT EXISTS worker_locks (id INTEGER PRIMARY KEY, owner TEXT NOT NULL, expires_at INTEGER NOT NULL)")
    .bind()
    .run();
  await db.prepare("INSERT OR IGNORE INTO worker_locks (id, owner, expires_at) VALUES (?, '', 0)").bind(LOCK_ID).run();
  lockTableReady = true;
}

async function acquireLock(db: WorkerDatabaseBinding, owner: string): Promise<boolean> {
  await ensureLockTable(db);
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const now = Date.now();
    const updated = await db
      .prepare("UPDATE worker_locks SET owner = ?, expires_at = ? WHERE id = ? AND expires_at < ?")
      .bind(owner, now + LOCK_TTL_MS, LOCK_ID, now)
      .run();
    if ((updated.meta?.changes ?? 0) >= 1) return true;
    if (Date.now() >= deadline) return false;
    await sleep(90 + Math.floor(Math.random() * 110));
  }
}

async function releaseLock(db: WorkerDatabaseBinding, owner: string): Promise<void> {
  try {
    await db.prepare("UPDATE worker_locks SET expires_at = 0 WHERE id = ? AND owner = ?").bind(LOCK_ID, owner).run();
  } catch {
    // The lock also has a time limit, so a failed release cannot block forever.
  }
}

async function loadSnapshot(files: WorkerFiles): Promise<Uint8Array | null> {
  const object = await files.get(DB_KEY);
  return object ? new Uint8Array(await object.arrayBuffer()) : null;
}

/**
 * Run a read request against a private copy of the latest snapshot without taking the
 * D1 write lock. If the handler changes the database (for example, creating a feed
 * token), the copy is discarded and the request runs again under the lock.
 */
async function tryReadOnlyRequest(files: WorkerFiles, handler: () => Promise<Response> | Response): Promise<Response | null> {
  try {
    await openWorkerDb(await loadSnapshot(files));
  } catch (error) {
    console.error("Worker snapshot read failed:", error);
    return jsonError(500, "Something went wrong on our side. Try again in a moment.");
  }
  let response: Response | undefined;
  let failure: unknown;
  let dirty = false;
  try {
    response = await handler();
    dirty = isWorkerDbDirty();
  } catch (error) {
    failure = error;
  }
  try {
    closeWorkerDb();
  } catch {
    // Ignore close errors; the isolate will drop the database object.
  }
  if (failure) {
    console.error("Worker API request failed:", failure);
    return jsonError(500, "Something went wrong on our side. Try again in a moment.");
  }
  if (dirty) return null;
  return response ?? jsonError(500, "Something went wrong on our side. Try again in a moment.");
}

/** Run one changing request under the D1 lease, then save the snapshot back to R2. */
async function runLockedRequest(
  env: WorkerEnv,
  request: Request,
  handler: () => Promise<Response> | Response,
): Promise<Response> {
  envRef = env;
  applyConfigEnv(envStrings(env, request));
  if (!cryptoReady) {
    cryptoReady = initCrypto().catch((error) => {
      cryptoReady = null;
      throw error;
    });
  }
  try {
    await cryptoReady;
  } catch (error) {
    console.error("Worker crypto setup failed:", error);
    return jsonError(500, "Blue Book is not configured yet. Add DATA_ENCRYPTION_KEY to the site secrets.");
  }

  const db = env.DB;
  const files = env.FILES;
  if (!db || !files) {
    return jsonError(503, "Blue Book storage is not attached yet. Deploy the site after adding the DB and FILES bindings.");
  }

  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    const readOnly = await tryReadOnlyRequest(files, handler);
    if (readOnly) return readOnly;
    // The handler needed to write. Run it again on the latest snapshot under the lock.
  }

  const owner = crypto.randomUUID();
  let locked = false;
  try {
    locked = await acquireLock(db, owner);
  } catch (error) {
    console.error("Worker lock failed:", error);
    return jsonError(503, "Blue Book could not reach its database. Try again in a moment.");
  }
  if (!locked) {
    return jsonError(503, "Blue Book is busy saving another change. Wait a few seconds and try again.");
  }

  let response: Response | undefined;
  let failure: unknown;
  try {
    await openWorkerDb(await loadSnapshot(files));
    response = await handler();
    if (isWorkerDbDirty()) {
      await files.put(DB_KEY, exportWorkerDb());
    }
  } catch (error) {
    failure = error;
  }
  try {
    closeWorkerDb();
  } catch {
    // Ignore close errors; the isolate will drop the database object.
  }
  await releaseLock(db, owner);

  if (failure) {
    console.error("Worker API request failed:", failure);
    return jsonError(500, "Something went wrong on our side. Try again in a moment.");
  }
  if (!response) return jsonError(500, "Something went wrong on our side. Try again in a moment.");
  return response;
}

/**
 * Handle one API request. Health checks skip storage and crypto. Other requests share one
 * in-isolate queue; reads use a snapshot without the D1 lock, and writes use the D1 lease.
 */
export async function runApiRequest(
  env: WorkerEnv,
  request: Request,
  handler: () => Promise<Response> | Response,
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/api/health") {
    try {
      // Only synchronous work here: no await between config refresh and summary.
      applyConfigEnv(envStrings(env, request));
      return jsonResponse(200, { ok: true, name: "Blue Book API", time: new Date().toISOString(), ai: aiProviderSummary() });
    } catch (error) {
      console.error("Worker health check failed:", error);
      return jsonError(500, "Something went wrong on our side. Try again in a moment.");
    }
  }
  return enqueueLocal(() => runLockedRequest(env, request, handler));
}

/** Exposed for tests and diagnostics. */
export function workerConfigSummary(): { publicUrl: string; storage: boolean } {
  return { publicUrl: config.publicUrl, storage: Boolean(envRef?.FILES) };
}
