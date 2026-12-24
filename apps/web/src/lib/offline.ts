import { openDB, type IDBPDatabase } from "idb";

/**
 * Offline support: GET responses are cached in IndexedDB, mutations that fail
 * because the device is offline go into an outbox, and downloaded study packs
 * (decks and quizzes) live in their own store. The outbox replays in order when
 * the browser comes back online.
 */
const DB_NAME = "bluebook-offline";
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase> | null = null;
function db(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains("cache")) database.createObjectStore("cache");
        if (!database.objectStoreNames.contains("outbox")) database.createObjectStore("outbox", { keyPath: "id", autoIncrement: true });
        if (!database.objectStoreNames.contains("packs")) database.createObjectStore("packs");
      },
    });
  }
  return dbPromise;
}

export interface CacheEntry<T = unknown> {
  data: T;
  savedAt: string;
}

export async function cacheGet<T>(key: string): Promise<CacheEntry<T> | null> {
  try {
    const entry = (await (await db()).get("cache", key)) as CacheEntry<T> | undefined;
    return entry ?? null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, data: unknown): Promise<void> {
  try {
    await (await db()).put("cache", { data, savedAt: new Date().toISOString() }, key);
  } catch {
    // Storage may be full or blocked in private mode. Caching is best-effort.
  }
}

/* ----------------------------- Study packs ----------------------------- */

export async function packGet<T = unknown>(key: string): Promise<T | null> {
  try {
    const value = (await (await db()).get("packs", key)) as T | undefined;
    return value ?? null;
  } catch {
    return null;
  }
}

export async function packSet(key: string, value: unknown): Promise<void> {
  await (await db()).put("packs", value, key);
}

export async function packDelete(key: string): Promise<void> {
  await (await db()).delete("packs", key);
}

export async function packList<T = unknown>(): Promise<T[]> {
  try {
    const values = (await (await db()).getAll("packs")) as T[];
    return values ?? [];
  } catch {
    return [];
  }
}

export async function clearOfflineData(): Promise<void> {
  try {
    const database = await db();
    await database.clear("cache");
    await database.clear("outbox");
    await database.clear("packs");
  } catch {
    // ignore
  }
}

export interface OutboxItem {
  id?: number;
  path: string;
  method: string;
  body: string | null;
  headers: Record<string, string>;
  createdAt: string;
  label?: string;
}

export async function enqueueMutation(item: Omit<OutboxItem, "id" | "createdAt">): Promise<void> {
  await (await db()).add("outbox", { ...item, createdAt: new Date().toISOString() });
}

export async function getOutbox(): Promise<OutboxItem[]> {
  try {
    return (await (await db()).getAll("outbox")) as OutboxItem[];
  } catch {
    return [];
  }
}

export async function removeOutboxItem(id: number): Promise<void> {
  await (await db()).delete("outbox", id);
}

export async function outboxCount(): Promise<number> {
  try {
    return await (await db()).count("outbox");
  } catch {
    return 0;
  }
}
