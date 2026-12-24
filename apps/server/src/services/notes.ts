import { decryptJson, encryptJson, randomToken } from "../crypto";
import { createId, getDb, nowIso } from "../db";
import { getAIProvider } from "../ai";
import { cosineSimilarity, mockEmbed } from "../ai/mock";
import { chunkText, htmlToText, keyTerms } from "../text";
import { HttpError } from "../auth";

export interface NoteRecord {
  id: string;
  title: string;
  contentHtml: string;
  template: string;
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface NoteSummary extends NoteRecord {
  excerpt: string;
  wordCount: number;
  backlinks: { id: string; title: string }[];
  commentCount: number;
}

export type NoteTemplate = "blank" | "cornell" | "lab" | "meeting";

export const TEMPLATES: Record<NoteTemplate, { label: string; description: string; html: string }> = {
  blank: { label: "Blank note", description: "A clean page. Start anywhere.", html: "<p></p>" },
  cornell: {
    label: "Cornell notes",
    description: "Cues, notes, and a summary row for review.",
    html: `<h1>Topic</h1><table><tbody><tr><th><p>Cues &amp; questions</p></th><th><p>Lecture notes</p></th></tr><tr><td><p>Key term?</p></td><td><p>Write the main idea here.</p></td></tr><tr><td><p>Why it matters?</p></td><td><p>Add an example or cause-and-effect chain.</p></td></tr></tbody></table><h2>Summary</h2><p>Write 2–3 sentences in your own words.</p>`,
  },
  lab: {
    label: "Lab report",
    description: "Question, hypothesis, method, data, and conclusion.",
    html: `<h1>Lab title</h1><h2>Question</h2><p>What are you trying to find out?</p><h2>Hypothesis</h2><p>If … then … because …</p><h2>Materials &amp; method</h2><ol><li>Step one</li><li>Step two</li></ol><h2>Data</h2><table><tbody><tr><th>Trial</th><th>Measurement</th><th>Notes</th></tr><tr><td>1</td><td></td><td></td></tr></tbody></table><h2>Conclusion</h2><p>What do the data show? What is one source of error?</p>`,
  },
  meeting: {
    label: "Meeting notes",
    description: "Agenda, decisions, and action items.",
    html: `<h1>Meeting — date</h1><p><strong>Attendees:</strong> </p><h2>Agenda</h2><ul><li>Topic one</li><li>Topic two</li></ul><h2>Decisions</h2><ul><li></li></ul><h2>Action items</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Owner — task — due date</p></div></li></ul>`,
  },
};

function rowToNote(row: Record<string, unknown>): NoteRecord {
  return {
    id: String(row.id),
    title: decryptJson<string>(row.title_enc, ""),
    contentHtml: decryptJson<string>(row.content_enc, "<p></p>"),
    template: String(row.template ?? "blank"),
    color: String(row.color ?? "blue"),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function getNoteRecord(userId: string, noteId: string): NoteRecord {
  const row = getDb().prepare("SELECT * FROM notes WHERE id = ? AND user_id = ?").get(noteId, userId) as Record<string, unknown> | undefined;
  if (!row) throw new HttpError(404, "Note not found.");
  return rowToNote(row);
}

export interface NoteVersionSummary {
  id: string;
  noteId: string;
  title: string;
  excerpt: string;
  wordCount: number;
  reason: string;
  createdAt: string;
}

function countWords(text: string): number {
  return (text.match(/\b[\w'-]+\b/g) ?? []).length;
}

/** Save a snapshot of the current note before it changes. Identical snapshots and old extras are skipped/trimmed. */
function snapshotNoteVersion(userId: string, note: NoteRecord, reason = "edit"): void {
  const db = getDb();
  const last = db.prepare("SELECT title_enc, content_enc FROM note_versions WHERE note_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(note.id, userId) as
    | { title_enc: Buffer; content_enc: Buffer }
    | undefined;
  if (last && decryptJson(last.title_enc, "") === note.title && decryptJson(last.content_enc, "") === note.contentHtml) return;
  db.prepare("INSERT INTO note_versions (id, note_id, user_id, title_enc, content_enc, word_count, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    createId("nver"), note.id, userId, encryptJson(note.title), encryptJson(note.contentHtml), countWords(htmlToText(note.contentHtml)), reason, nowIso(),
  );
  db.prepare("DELETE FROM note_versions WHERE note_id = ? AND user_id = ? AND id NOT IN (SELECT id FROM note_versions WHERE note_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50)").run(
    note.id, userId, note.id, userId,
  );
}

export function listNoteVersions(userId: string, noteId: string): NoteVersionSummary[] {
  getNoteRecord(userId, noteId);
  const rows = getDb().prepare("SELECT id, note_id, title_enc, content_enc, word_count, reason, created_at FROM note_versions WHERE note_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50").all(noteId, userId) as
    { id: string; note_id: string; title_enc: Buffer; content_enc: Buffer; word_count: number; reason: string; created_at: string }[];
  return rows.map((row) => {
    const content = decryptJson(row.content_enc, "");
    return {
      id: row.id,
      noteId: row.note_id,
      title: decryptJson(row.title_enc, ""),
      excerpt: htmlToText(content).replace(/\s+/g, " ").slice(0, 220),
      wordCount: Number(row.word_count ?? 0),
      reason: row.reason,
      createdAt: row.created_at,
    };
  });
}

export async function restoreNoteVersion(userId: string, noteId: string, versionId: string): Promise<NoteRecord> {
  getNoteRecord(userId, noteId);
  const row = getDb().prepare("SELECT title_enc, content_enc FROM note_versions WHERE id = ? AND note_id = ? AND user_id = ?").get(versionId, noteId, userId) as
    | { title_enc: Buffer; content_enc: Buffer }
    | undefined;
  if (!row) throw new HttpError(404, "That note version was not found.");
  return updateNote(userId, noteId, { title: decryptJson(row.title_enc, ""), contentHtml: decryptJson(row.content_enc, "<p></p>") }, { reason: "restore" });
}

export function backlinksFor(noteId: string): { id: string; title: string }[] {
  const rows = getDb()
    .prepare("SELECT n.id, n.title_enc FROM note_links l JOIN notes n ON n.id = l.from_note_id WHERE l.to_note_id = ?")
    .all(noteId) as { id: string; title_enc: Buffer }[];
  return rows.map((row) => ({ id: row.id, title: decryptJson(row.title_enc, "") }));
}

export function listNoteRecords(userId: string): NoteSummary[] {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM notes WHERE user_id = ? ORDER BY updated_at DESC").all(userId) as Record<string, unknown>[];
  return rows.map((row) => {
    const note = rowToNote(row);
    const text = htmlToText(note.contentHtml);
    const commentCount = (db.prepare("SELECT COUNT(*) AS c FROM note_comments WHERE note_id = ?").get(note.id) as { c: number }).c;
    return {
      ...note,
      excerpt: text.replace(/\s+/g, " ").slice(0, 180),
      wordCount: (text.match(/\b[\w'-]+\b/g) ?? []).length,
      backlinks: backlinksFor(note.id),
      commentCount,
    };
  });
}

/** Rebuild search chunks and wiki links for a note. Called after every save. */
export async function indexNote(note: NoteRecord, userId: string): Promise<void> {
  const db = getDb();
  db.prepare("DELETE FROM note_chunks WHERE note_id = ?").run(note.id);
  db.prepare("DELETE FROM note_links WHERE from_note_id = ?").run(note.id);

  // Wiki links: [[Another note title]]
  const titles = [...note.contentHtml.matchAll(/\[\[([^\]|#]{1,120})(?:\|[^\]]+)?\]\]/g)].map((m) => m[1].trim().toLowerCase());
  if (titles.length > 0) {
    const targets = db.prepare("SELECT id, title_enc FROM notes WHERE user_id = ? AND id != ?").all(userId, note.id) as { id: string; title_enc: Buffer }[];
    for (const target of targets) {
      const targetTitle = decryptJson(target.title_enc, "").trim().toLowerCase();
      if (targetTitle && titles.includes(targetTitle)) {
        db.prepare("INSERT OR IGNORE INTO note_links (from_note_id, to_note_id) VALUES (?, ?)").run(note.id, target.id);
      }
    }
  }

  const text = `${note.title}\n\n${htmlToText(note.contentHtml)}`;
  const chunks = chunkText(text, 600);
  if (chunks.length === 0) return;
  let vectors: number[][];
  try {
    vectors = await getAIProvider().embed(chunks, { purpose: "passage" });
  } catch {
    vectors = chunks.map((chunk) => mockEmbed(chunk));
  }
  const insert = db.prepare("INSERT INTO note_chunks (note_id, user_id, chunk_index, text_enc, embedding_json, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  const run = db.transaction(() => {
    chunks.forEach((chunk, index) => {
      const vector = vectors[index] ?? mockEmbed(chunk);
      insert.run(note.id, userId, index, encryptJson(chunk), JSON.stringify(vector), nowIso());
    });
  });
  run();
}

export async function createNote(
  userId: string,
  input: { title?: string; contentHtml?: string; template?: string; color?: string },
  options: { index?: boolean } = {},
): Promise<NoteRecord> {
  const db = getDb();
  const template = (input.template && input.template in TEMPLATES ? input.template : "blank") as NoteTemplate;
  const title = (input.title ?? "").trim() || "Untitled note";
  const contentHtml = input.contentHtml ?? TEMPLATES[template].html;
  const id = createId("note");
  const now = nowIso();
  db.prepare("INSERT INTO notes (id, user_id, title_enc, content_enc, template, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, userId, encryptJson(title), encryptJson(contentHtml), template, input.color ?? "blue", now, now,
  );
  const note: NoteRecord = { id, title, contentHtml, template, color: input.color ?? "blue", createdAt: now, updatedAt: now };
  if (options.index !== false) await indexNote(note, userId);
  return note;
}

export async function updateNote(
  userId: string,
  noteId: string,
  patch: { title?: string; contentHtml?: string; color?: string; template?: string },
  options: { reason?: string } = {},
): Promise<NoteRecord> {
  const current = getNoteRecord(userId, noteId);
  const next: NoteRecord = {
    ...current,
    title: patch.title !== undefined ? patch.title.trim() || "Untitled note" : current.title,
    contentHtml: patch.contentHtml !== undefined ? patch.contentHtml : current.contentHtml,
    color: patch.color ?? current.color,
    template: patch.template ?? current.template,
    updatedAt: nowIso(),
  };
  const changed = next.title !== current.title || next.contentHtml !== current.contentHtml || next.color !== current.color || next.template !== current.template;
  if (!changed) return current;
  snapshotNoteVersion(userId, current, options.reason ?? "edit");
  getDb().prepare("UPDATE notes SET title_enc = ?, content_enc = ?, color = ?, template = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(
    encryptJson(next.title), encryptJson(next.contentHtml), next.color, next.template, next.updatedAt, noteId, userId,
  );
  await indexNote(next, userId);
  return next;
}

export function deleteNote(userId: string, noteId: string): void {
  const db = getDb();
  db.prepare("DELETE FROM notes WHERE id = ? AND user_id = ?").run(noteId, userId);
  db.prepare("DELETE FROM note_chunks WHERE note_id = ?").run(noteId);
  db.prepare("DELETE FROM note_links WHERE from_note_id = ? OR to_note_id = ?").run(noteId, noteId);
  db.prepare("DELETE FROM note_comments WHERE note_id = ?").run(noteId);
  db.prepare("DELETE FROM note_versions WHERE note_id = ? AND user_id = ?").run(noteId, userId);
  db.prepare("DELETE FROM note_shares WHERE note_id = ?").run(noteId);
  db.prepare("UPDATE cards SET source_note_id = NULL WHERE source_note_id = ? AND user_id = ?").run(noteId, userId);
}

export interface SearchResult {
  noteId: string;
  title: string;
  passage: string;
  score: number;
  updatedAt: string;
  chunkIndex: number;
}

/** Re-embed a user's stored chunks with the active provider (for example after switching from mock to Gemini). */
async function reembedChunks(userId: string, chunks: { noteId: string; chunkIndex: number; text: string }[]): Promise<void> {
  if (chunks.length === 0) return;
  const vectors = await getAIProvider().embed(chunks.map((chunk) => chunk.text), { purpose: "passage" });
  const update = getDb().prepare("UPDATE note_chunks SET embedding_json = ? WHERE note_id = ? AND user_id = ? AND chunk_index = ?");
  const run = getDb().transaction(() => {
    chunks.forEach((chunk, index) => {
      const vector = vectors[index];
      if (vector?.length) update.run(JSON.stringify(vector), chunk.noteId, userId, chunk.chunkIndex);
    });
  });
  run();
}

/** "Ask your notes": cosine similarity over encrypted-at-rest chunks. */
export function semanticSearch(userId: string, query: string, limit = 6): Promise<SearchResult[]> {
  return semanticSearchWithRetry(userId, query, limit, false);
}

async function semanticSearchWithRetry(userId: string, query: string, limit: number, retried: boolean): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  let queryVector: number[];
  try {
    const [embedded] = await getAIProvider().embed([trimmed], { purpose: "query" });
    queryVector = embedded ?? mockEmbed(trimmed);
  } catch {
    queryVector = mockEmbed(trimmed);
  }
  const rows = getDb()
    .prepare(
      `SELECT c.note_id, c.chunk_index, c.text_enc, c.embedding_json, c.created_at, n.title_enc, n.updated_at
       FROM note_chunks c JOIN notes n ON n.id = c.note_id WHERE c.user_id = ?`,
    )
    .all(userId) as { note_id: string; chunk_index: number; text_enc: Buffer; embedding_json: string; created_at: string; title_enc: Buffer; updated_at: string }[];

  let dimensionMismatch = false;
  const scored: SearchResult[] = [];
  for (const row of rows) {
    let vector: number[];
    try {
      vector = JSON.parse(row.embedding_json) as number[];
    } catch {
      continue;
    }
    if (vector.length !== queryVector.length) {
      dimensionMismatch = true;
      break;
    }
    const score = cosineSimilarity(queryVector, vector);
    scored.push({
      noteId: row.note_id,
      title: decryptJson(row.title_enc, ""),
      passage: decryptJson(row.text_enc, ""),
      score: Math.round(score * 1000) / 1000,
      updatedAt: row.updated_at,
      chunkIndex: row.chunk_index,
    });
  }
  if (dimensionMismatch) {
    // Embedding model changed after notes were indexed (for example mock -> Gemini).
    // Re-embed the stored chunks once with the active provider, then retry the search.
    if (!retried) {
      try {
        await reembedChunks(
          userId,
          rows.map((row) => ({ noteId: row.note_id, chunkIndex: row.chunk_index, text: decryptJson(row.text_enc, "") })),
        );
        return await semanticSearchWithRetry(userId, trimmed, limit, true);
      } catch {
        // Fall through to keyword search if re-embedding is unavailable.
      }
    }
    return fallbackKeywordSearch(userId, trimmed, limit);
  }
  // Hybrid ranking: embedding similarity plus a small exact-term boost for the
  // title and passage. This keeps keyword questions sharp with the mock embedder.
  const queryTerms = keyTerms(trimmed, 6).filter((term) => !["write", "wrote", "written", "says", "said", "learned"].includes(term));
  for (const item of scored) {
    const titleLower = item.title.toLowerCase();
    const passageLower = item.passage.toLowerCase();
    let lexical = 0;
    for (const term of queryTerms) {
      if (titleLower.includes(term)) lexical += 0.22;
      if (passageLower.includes(term)) lexical += 0.1;
    }
    item.score = Math.round((item.score + lexical) * 1000) / 1000;
  }
  return scored
    .filter((item) => item.score > 0.02)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

function fallbackKeywordSearch(userId: string, query: string, limit: number): SearchResult[] {
  const terms = query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const results: SearchResult[] = [];
  for (const note of listNoteRecords(userId)) {
    const text = htmlToText(note.contentHtml);
    const lower = text.toLowerCase();
    const hits = terms.filter((term) => lower.includes(term)).length;
    if (hits === 0) continue;
    const index = Math.max(0, lower.indexOf(terms.find((term) => lower.includes(term)) ?? ""));
    results.push({
      noteId: note.id, title: note.title, passage: text.slice(Math.max(0, index - 80), index + 260), score: hits / Math.max(1, terms.length), updatedAt: note.updatedAt, chunkIndex: 0,
    });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, limit);
}

export function createShareToken(userId: string, noteId: string, rotate = false): string {
  const db = getDb();
  getNoteRecord(userId, noteId);
  if (rotate) db.prepare("DELETE FROM note_shares WHERE note_id = ? AND user_id = ?").run(noteId, userId);
  const existing = db.prepare("SELECT token FROM note_shares WHERE note_id = ? AND user_id = ?").get(noteId, userId) as { token: string } | undefined;
  if (existing) return existing.token;
  const token = randomToken(18);
  db.prepare("INSERT INTO note_shares (id, note_id, user_id, token, created_at) VALUES (?, ?, ?, ?, ?)").run(createId("shr"), noteId, userId, token, nowIso());
  return token;
}

export function noteByShareToken(token: string): NoteRecord {
  const share = getDb().prepare("SELECT note_id, user_id FROM note_shares WHERE token = ?").get(token) as { note_id: string; user_id: string } | undefined;
  if (!share) throw new HttpError(404, "This shared note link is no longer active.");
  return getNoteRecord(share.user_id, share.note_id);
}

export function commentsForNote(noteId: string): { id: string; authorName: string; body: string; createdAt: string; mine?: boolean }[] {
  const rows = getDb().prepare("SELECT id, author_name, body_enc, created_at, user_id FROM note_comments WHERE note_id = ? ORDER BY created_at").all(noteId) as { id: string; author_name: string; body_enc: Buffer; created_at: string; user_id: string }[];
  return rows.map((row) => ({ id: row.id, authorName: row.author_name, body: decryptJson(row.body_enc, ""), createdAt: row.created_at }));
}


function plainTextToHtml(text: string): string {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const paragraphs = text.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  if (paragraphs.length === 0) return "<p></p>";
  return paragraphs.map((block) => `<p>${block.split("\n").map(escape).join("<br>")}</p>`).join("");
}

/** Save plain-text edits from a collaboration room back into the owner's encrypted note. */
export async function saveSharedNoteText(token: string, text: string): Promise<void> {
  const share = getDb().prepare("SELECT note_id, user_id FROM note_shares WHERE token = ?").get(token) as { note_id: string; user_id: string } | undefined;
  if (!share) return;
  const current = getNoteRecord(share.user_id, share.note_id);
  const plain = htmlToText(current.contentHtml).trim();
  const next = text.trim();
  if (plain === next) return;
  await updateNote(share.user_id, share.note_id, { contentHtml: plainTextToHtml(next) }, { reason: "collab" });
}
