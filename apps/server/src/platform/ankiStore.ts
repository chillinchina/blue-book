import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

export interface AnkiNoteRow {
  flds: string;
  tags: string;
  type?: number;
}

/** Node implementation: open the Anki collection from a temporary SQLite file. */
export async function readAnkiNotes(data: Uint8Array): Promise<AnkiNoteRow[]> {
  const tempPath = path.join(os.tmpdir(), `bluebook-anki-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
  fs.writeFileSync(tempPath, data);
  const db = new Database(tempPath, { readonly: true });
  try {
    return db.prepare("SELECT flds, tags, type FROM notes").all() as AnkiNoteRow[];
  } finally {
    db.close();
    fs.rmSync(tempPath, { force: true });
  }
}
