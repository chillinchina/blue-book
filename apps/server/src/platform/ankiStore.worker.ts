import { queryReadOnlySqlite } from "../worker/db";
import type { AnkiNoteRow } from "./ankiStore";

/** Sites Worker implementation: read the Anki collection with sql.js in memory. */
export async function readAnkiNotes(data: Uint8Array): Promise<AnkiNoteRow[]> {
  return queryReadOnlySqlite<AnkiNoteRow>(data, "SELECT flds, tags, type FROM notes");
}
