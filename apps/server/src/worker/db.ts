import initSqlJs, {
  type BindParams,
  type Database as SqlDatabase,
  type SqlJsStatic,
  type SqlValue,
  type Statement as SqlStatement,
} from "sql.js";
import type BetterSqlite3 from "better-sqlite3";
import initSql from "../migrations/001_init.sql";
import featuresSql from "../migrations/002_features.sql";

const MIGRATIONS: { version: string; sql: string }[] = [
  { version: "001_init.sql", sql: initSql },
  { version: "002_features.sql", sql: featuresSql },
];

let SQL: SqlJsStatic | null = null;
let current: WorkerDatabase | null = null;

async function getSql(): Promise<SqlJsStatic> {
  if (SQL) return SQL;
  // The Worker bundle swaps sql.js for its asm.js build: Workers block runtime
  // WebAssembly compilation, so initSqlJs needs no wasmBinary here.
  SQL = await initSqlJs();
  return SQL;
}

type Row = Record<string, unknown>;
type RunResult = { changes: number; lastInsertRowid: number };

function normalizeValue(value: unknown): SqlValue {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number" || typeof value === "string") return value;
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function bindParams(params: unknown[]): BindParams {
  const first = params[0];
  if (
    params.length === 1 &&
    first !== null &&
    typeof first === "object" &&
    !(first instanceof Uint8Array) &&
    !Array.isArray(first) &&
    !ArrayBuffer.isView(first) &&
    !(first instanceof ArrayBuffer)
  ) {
    const out: Record<string, SqlValue> = {};
    for (const [key, value] of Object.entries(first as Record<string, unknown>)) {
      out[`:${key}`] = normalizeValue(value);
    }
    return out;
  }
  return params.map(normalizeValue);
}

/** Convert BLOB columns to Buffer, matching the BLOB type better-sqlite3 returns. */
function toRow(raw: Row): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value instanceof Uint8Array) {
      out[key] = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    } else {
      out[key] = value;
    }
  }
  return out;
}

class WorkerStatement {
  constructor(private adapter: WorkerDatabase, private sql: string) {}

  private bound(params: unknown[]): SqlStatement {
    const statement = this.adapter.raw.prepare(this.sql);
    const bound = bindParams(params);
    if (Array.isArray(bound) ? bound.length > 0 : Object.keys(bound as Record<string, unknown>).length > 0) {
      statement.bind(bound);
    }
    return statement;
  }

  get(...params: unknown[]): Row | undefined {
    const statement = this.bound(params);
    try {
      if (!statement.step()) return undefined;
      return toRow(statement.getAsObject());
    } finally {
      statement.free();
    }
  }

  all(...params: unknown[]): Row[] {
    const statement = this.bound(params);
    try {
      const rows: Row[] = [];
      while (statement.step()) rows.push(toRow(statement.getAsObject()));
      return rows;
    } finally {
      statement.free();
    }
  }

  run(...params: unknown[]): RunResult {
    const raw = this.adapter.raw;
    const statement = this.bound(params);
    try {
      while (statement.step()) {
        // Drain rows for statements with RETURNING clauses.
      }
    } finally {
      statement.free();
    }
    const changes = raw.getRowsModified();
    if (changes > 0) this.adapter.dirty = true;
    let lastInsertRowid = 0;
    try {
      const result = raw.exec("SELECT last_insert_rowid()");
      lastInsertRowid = Number(result[0]?.values?.[0]?.[0] ?? 0);
    } catch {
      // Ignore: lastInsertRowid is not used by the server routes.
    }
    return { changes, lastInsertRowid };
  }

  iterate(..._params: unknown[]): IterableIterator<Row> {
    throw new Error("iterate() is not supported in the hosted Worker database adapter. Use all().");
  }

  pluck(): this {
    throw new Error("pluck() is not supported in the hosted Worker database adapter.");
  }

  raw(): this {
    throw new Error("raw() is not supported in the hosted Worker database adapter.");
  }
}

class WorkerDatabase {
  dirty = false;

  constructor(public raw: SqlDatabase) {}

  prepare(sql: string): WorkerStatement {
    return new WorkerStatement(this, sql);
  }

  exec(sql: string): this {
    this.raw.exec(sql);
    this.dirty = true;
    return this;
  }

  pragma(_sql: string): unknown[] {
    // sql.js runs in memory, so WAL and busy-timeout pragmas are not needed.
    return [];
  }

  transaction<T extends (...args: never[]) => unknown>(fn: T): T {
    const wrapped = (...args: Parameters<T>): ReturnType<T> => {
      this.raw.exec("BEGIN");
      try {
        const result = fn(...args);
        this.raw.exec("COMMIT");
        return result as ReturnType<T>;
      } catch (error) {
        try {
          this.raw.exec("ROLLBACK");
        } catch {
          // The transaction may already be closed after a failed commit.
        }
        throw error;
      }
    };
    return wrapped as T;
  }

  close(): void {
    this.raw.close();
    if (current === this) current = null;
  }
}

function migrate(raw: SqlDatabase, adapter: WorkerDatabase): void {
  raw.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);");
  const result = raw.exec("SELECT version FROM schema_migrations");
  const applied = new Set<string>(result[0]?.values.map((row) => String(row[0])) ?? []);
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    raw.exec("BEGIN");
    try {
      raw.exec(migration.sql);
      raw.run("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)", [migration.version, new Date().toISOString()]);
      raw.exec("COMMIT");
    } catch (error) {
      raw.exec("ROLLBACK");
      throw error;
    }
    adapter.dirty = true;
  }
}

/** Load the database snapshot from R2, or create a new database and apply migrations. */
export async function openWorkerDb(snapshot: Uint8Array | null): Promise<void> {
  const sql = await getSql();
  const raw = snapshot && snapshot.byteLength > 0 ? new sql.Database(snapshot) : new sql.Database();
  raw.exec("PRAGMA foreign_keys = OFF;");
  const adapter = new WorkerDatabase(raw);
  current = adapter;
  migrate(raw, adapter);
}

export function closeWorkerDb(): void {
  if (!current) return;
  const adapter = current;
  current = null;
  adapter.raw.close();
}

export function exportWorkerDb(): Uint8Array {
  if (!current) throw new Error("The Worker database is not open.");
  return current.raw.export();
}

export function isWorkerDbDirty(): boolean {
  return Boolean(current?.dirty);
}

/** Read rows from a standalone SQLite file (used for Anki .apkg imports). */
export async function queryReadOnlySqlite<T = Record<string, unknown>>(bytes: Uint8Array, sql: string): Promise<T[]> {
  const SQL = await getSql();
  const temp = new SQL.Database(bytes);
  try {
    const result = temp.exec(sql);
    if (!result.length) return [];
    const { columns, values } = result[0];
    return values.map((row) => {
      const out: Record<string, unknown> = {};
      columns.forEach((column, index) => {
        const value = row[index];
        out[column] = value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : value;
      });
      return out as T;
    });
  } finally {
    temp.close();
  }
}

export function getDb(): BetterSqlite3.Database {
  if (!current) throw new Error("The Worker database is not open. Open it before handling a request.");
  return current as unknown as BetterSqlite3.Database;
}

export const nowIso = () => new Date().toISOString();

export function createId(prefix = ""): string {
  const random = globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  return prefix ? `${prefix}_${random}` : random;
}

/** Parse JSON columns without throwing on old or malformed rows. */
export function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "string") return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
