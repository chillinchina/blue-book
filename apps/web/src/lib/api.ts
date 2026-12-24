import { cacheGet, cacheSet, enqueueMutation, getOutbox, removeOutboxItem } from "./offline";

const TOKEN_KEY = "bb_token";

let memoryToken: string | null = null;
try {
  memoryToken = localStorage.getItem(TOKEN_KEY);
} catch {
  memoryToken = null;
}

export function getToken(): string | null {
  return memoryToken;
}

export function setToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // private mode
  }
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public fields?: Record<string, string>) {
    super(message);
    this.name = "ApiError";
  }
}

export interface CrisisBlock {
  blocked: true;
  crisis: true;
  kind: "self_harm" | "harm_others" | "emergency";
  message: string;
  resources: { region: string; label: string; detail: string; href: string }[];
  trustedContact?: { name: string; phone: string } | null;
}

export class CrisisError extends Error {
  constructor(public block: CrisisBlock) {
    super("Safety check-in");
    this.name = "CrisisError";
  }
}

export function isCrisisError(error: unknown): error is CrisisError {
  return error instanceof CrisisError;
}

/** Friendly text for a catch block. Returns "" for safety check-ins (they open their own panel). */
export function errorMessage(error: unknown): string {
  if (isCrisisError(error)) return "";
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

function isCrisisPayload(value: unknown): value is CrisisBlock {
  return Boolean(value && typeof value === "object" && (value as { blocked?: boolean; crisis?: boolean }).blocked && (value as { crisis?: boolean }).crisis);
}

function handleCrisis(block: CrisisBlock): never {
  window.dispatchEvent(new CustomEvent("bb:crisis", { detail: block }));
  throw new CrisisError(block);
}

function isOfflineError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof Error && /Failed to fetch|NetworkError|Load failed|fetch failed/i.test(error.message));
}

const NEVER_QUEUE = ["/api/ai", "/api/auth", "/api/account", "/api/citations", "/api/files", "/api/shared", "/api/notes/search-semantic"];

export interface ApiOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  formData?: FormData;
  cache?: boolean;
  queue?: boolean;
  signal?: AbortSignal;
}

async function parseError(response: Response): Promise<ApiError> {
  let message = `Request failed (${response.status}).`;
  let fields: Record<string, string> | undefined;
  try {
    const data = (await response.json()) as { error?: string; fields?: Record<string, string> };
    if (data?.error) message = data.error;
    fields = data?.fields;
  } catch {
    // keep default message
  }
  return new ApiError(response.status, message, fields);
}

/**
 * Main API helper. Adds the auth token, opens the safety panel when the server
 * returns a safety check-in, caches GET responses, and queues edits offline.
 */
export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<T> {
  const method = options.method ?? (options.body !== undefined || options.formData ? "POST" : "GET");
  const token = getToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  let serialized: string | null = null;
  if (options.formData) {
    body = options.formData;
  } else if (options.body !== undefined) {
    serialized = JSON.stringify(options.body);
    headers["Content-Type"] = "application/json";
    body = serialized;
  }

  const cacheable = method === "GET" && options.cache !== false;
  const tokenScopedKey = `${token ? token.slice(-10) : "anon"}:${path}`;

  try {
    const response = await fetch(path, { method, headers, body, signal: options.signal });
    if (response.status === 401) {
      if (token && !path.startsWith("/api/auth/")) {
        setToken(null);
        window.dispatchEvent(new Event("bb:unauthorized"));
      }
      throw await parseError(response);
    }
    if (!response.ok) throw await parseError(response);
    const data = (await response.json()) as unknown;
    if (isCrisisPayload(data)) handleCrisis(data);
    if (cacheable) void cacheSet(tokenScopedKey, data);
    return data as T;
  } catch (error) {
    if (error instanceof ApiError || isCrisisError(error)) throw error;
    if (!isOfflineError(error)) throw error;

    // Network failure: try the offline path.
    if (method === "GET") {
      const cached = await cacheGet<T>(tokenScopedKey);
      if (cached) return cached.data;
      throw new ApiError(0, "You're offline and this page isn't saved on this device yet. Reconnect once to save it for later.");
    }
    const mayQueue = options.queue ?? !NEVER_QUEUE.some((prefix) => path.startsWith(prefix));
    if (mayQueue && token) {
      await enqueueMutation({ path, method, body: serialized, headers: serialized ? { "Content-Type": "application/json" } : {}, label: `${method} ${path}` });
      window.dispatchEvent(new Event("bb:queued"));
      return { queued: true, offline: true } as T;
    }
    throw new ApiError(0, "You're offline. Reconnect and try again.");
  }
}

/** Append the auth token for downloads and media elements that cannot set headers. */
export function withToken(url: string): string {
  const token = getToken();
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

export interface SyncRejection {
  label: string;
  status: number;
  message: string;
}

/** Replay queued mutations in order. Called when the browser comes back online. */
export async function syncOutbox(): Promise<{ synced: number; remaining: number; rejected: SyncRejection[] }> {
  const token = getToken();
  if (!token || typeof navigator === "undefined" || !navigator.onLine) return { synced: 0, remaining: 0, rejected: [] };
  const items = await getOutbox();
  let synced = 0;
  let blocked = false;
  const rejected: SyncRejection[] = [];
  for (const item of items) {
    if (item.id === undefined) continue;
    if (blocked) break;
    try {
      const response = await fetch(item.path, {
        method: item.method,
        headers: { ...item.headers, Authorization: `Bearer ${token}` },
        body: item.method === "GET" ? undefined : item.body,
      });
      if (response.ok) {
        await removeOutboxItem(item.id);
        synced += 1;
      } else if (response.status >= 400 && response.status < 500 && response.status !== 401 && response.status !== 408 && response.status !== 429) {
        // A permanent validation error will never succeed on replay. Drop it so it does not block
        // other edits, but report it so the student knows that change was not saved.
        const error = await parseError(response);
        await removeOutboxItem(item.id);
        rejected.push({ label: item.label ?? `${item.method} ${item.path}`, status: response.status, message: error.message });
      } else {
        blocked = true;
      }
    } catch {
      blocked = true;
    }
  }
  const remaining = (await getOutbox()).length;
  if (synced > 0 || rejected.length > 0) {
    await cacheSet("last-sync", { synced, rejected: rejected.length, at: new Date().toISOString() });
  }
  if (synced > 0 || rejected.length > 0) {
    window.dispatchEvent(new CustomEvent("bb:synced", { detail: { synced, remaining, rejected } }));
  }
  return { synced, remaining, rejected };
}
