import { saveAudio, deleteAudio } from "../platform/audioStore";
import { decryptJson, encryptJson } from "../crypto";
import { createId, getDb, nowIso } from "../db";
import { HttpError } from "../auth";
import { getAIProvider } from "../ai";
import type { TranscriptSegment } from "../ai/types";
import { runTask } from "./ai";
import { consumeAiUsage } from "./aiUsage";
import { createCard, createDeck } from "./study";
import { createQuizRecord } from "./quizzes";
import { createEvent } from "./calendar";
import { addNotification, awardXp } from "./gamification";
import { titleFromText, htmlToText } from "../text";
import { getNoteRecord } from "./notes";

export interface StudyGuide {
  keyTerms: { term: string; definition: string }[];
  examQuestions: { question: string; type: string; why: string }[];
  summary: string;
}

export interface LectureRecord {
  id: string;
  title: string;
  className: string;
  durationSec: number;
  status: string;
  transcript: TranscriptSegment[];
  transcriptText: string;
  studyGuide: StudyGuide | null;
  summary: string;
  bookmarks: { id: string; timeSec: number; label: string }[];
  notes: { id: string; text: string; timeSec: number; createdAt: string }[];
  audioPath: string | null;
  audioMime: string | null;
  deckId: string | null;
  quizId: string | null;
  eventId: string | null;
  createdAt: string;
  updatedAt: string;
  mock?: boolean;
}

function rowToLecture(row: Record<string, unknown>): LectureRecord {
  const transcript = decryptJson<TranscriptSegment[]>(row.transcript_enc, []);
  const notes = getDb().prepare("SELECT id, text_enc, time_sec, created_at FROM lecture_notes WHERE lecture_id = ? ORDER BY time_sec, created_at").all(String(row.id)) as { id: string; text_enc: Buffer; time_sec: number; created_at: string }[];
  return {
    id: String(row.id), title: String(row.title), className: String(row.class_name ?? ""), durationSec: Number(row.duration_sec ?? 0),
    status: String(row.status), transcript, transcriptText: transcript.map((s) => s.text).join(" "),
    studyGuide: row.study_guide_enc ? decryptJson<StudyGuide | null>(row.study_guide_enc, null) : null,
    summary: decryptJson<string>(row.summary_enc, ""), bookmarks: decryptJson(row.bookmarks_enc, []),
    notes: notes.map((n) => ({ id: n.id, text: decryptJson(n.text_enc, ""), timeSec: n.time_sec, createdAt: n.created_at })),
    audioPath: row.audio_path ? String(row.audio_path) : null, audioMime: row.audio_mime ? String(row.audio_mime) : null,
    deckId: row.deck_id ? String(row.deck_id) : null, quizId: row.quiz_id ? String(row.quiz_id) : null, eventId: row.event_id ? String(row.event_id) : null,
    createdAt: String(row.created_at), updatedAt: String(row.updated_at),
  };
}

export function getLecture(userId: string, lectureId: string): LectureRecord {
  const row = getDb().prepare("SELECT * FROM lectures WHERE id = ? AND user_id = ?").get(lectureId, userId) as Record<string, unknown> | undefined;
  if (!row) throw new HttpError(404, "Lecture not found.");
  return rowToLecture(row);
}

export function listLectures(userId: string) {
  const rows = getDb().prepare("SELECT * FROM lectures WHERE user_id = ? ORDER BY created_at DESC").all(userId) as Record<string, unknown>[];
  return rows.map((row) => {
    const lecture = rowToLecture(row);
    return {
      id: lecture.id, title: lecture.title, className: lecture.className, durationSec: lecture.durationSec, status: lecture.status,
      summary: lecture.summary, createdAt: lecture.createdAt, segmentCount: lecture.transcript.length, bookmarks: lecture.bookmarks.length,
      deckId: lecture.deckId, quizId: lecture.quizId, eventId: lecture.eventId, noteCount: lecture.notes.length,
    };
  });
}

/**
 * The cross-module pipeline: transcript -> study guide -> cards -> quiz -> review reminder.
 * Everything here happens in one request so the student sees a complete result.
 */
export async function createLecturePipeline(
  userId: string,
  input: { title: string; className?: string; durationSec?: number; media?: { buffer: Buffer; mime: string; originalname?: string }; trigger: "recording" | "upload" | "demo" },
): Promise<LectureRecord> {
  const db = getDb();
  const title = input.title.trim() || "Untitled lecture";
  const className = input.className?.trim() ?? "";
  const id = createId("lec");
  const now = nowIso();
  let audioPath: string | null = null;
  let audioMime: string | null = null;
  if (input.media?.buffer && input.media.buffer.length > 0) {
    audioPath = await saveAudio(id, input.media.buffer, input.media.mime);
    audioMime = input.media.mime;
  }
  db.prepare("INSERT INTO lectures (id, user_id, title, class_name, duration_sec, status, audio_path, audio_mime, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'processing', ?, ?, ?, ?)").run(
    id, userId, title, className, input.durationSec ?? 0, audioPath, audioMime, now, now,
  );

  try {
    const provider = getAIProvider();
    consumeAiUsage(userId, "transcribe");
    const transcript = await provider.transcribe({
      data: input.media?.buffer ?? Buffer.alloc(0),
      mime: input.media?.mime ?? "audio/webm",
      filename: input.media?.originalname,
      durationSec: input.durationSec,
      title,
      className,
    });
    const durationSec = input.durationSec && input.durationSec > 0
      ? input.durationSec
      : transcript.segments.length > 0
        ? Math.max(...transcript.segments.map((s) => s.end))
        : 0;
    if (transcript.segments.length === 0 || !transcript.text.trim()) {
      throw new HttpError(422, "No speech was detected. Try a quieter recording or upload a clearer file.");
    }
    const transcriptText = transcript.text;
    const tags = className ? [className] : [];

    // 1. Study guide, 2. flashcards, 3. practice quiz. Each is grounded in the transcript only.
    const guideResult = await runTask<StudyGuide>({ userId, task: "study_guide", payload: { text: transcriptText }, includeContext: false });
    const guide = guideResult.result;
    const guideSummary = guide.summary || `Key ideas from ${title}.`;

    let deckId: string | null = null;
    let cardCount = 0;
    try {
      const deckResult = await runTask<{ cards: { type: "basic" | "cloze"; front: string; back: string; tags?: string[] }[] }>({
        userId, task: "flashcards", payload: { text: transcriptText, count: 8, tags: [className || "Lecture", title] }, includeContext: false,
      });
      const generated = Array.isArray(deckResult.result.cards) ? deckResult.result.cards : [];
      if (generated.length > 0) {
        const deck = createDeck(userId, {
          title: `${title} — Lecture cards`, description: `Auto-generated from the lecture "${title}". Review and edit any card.`, className,
        });
        for (const card of generated.slice(0, 12)) {
          const type = card.type === "cloze" && /\{\{c1::.+\}\}/.test(card.front) ? "cloze" : "basic";
          createCard(userId, deck.id, { type, front: card.front, back: card.back, tags: [...(card.tags ?? []), ...tags], lectureId: id, sourceNoteId: null });
          cardCount += 1;
        }
        deckId = deck.id;
      }
    } catch (error) {
      // A card-generation failure must not lose the transcript and study guide.
      console.error("Lecture card generation failed:", (error as Error).message);
    }

    let quizId: string | null = null;
    try {
      const quizResult = await runTask<{ title: string; questions: Parameters<typeof createQuizRecord>[1]["questions"] }>({
        userId, task: "quiz", payload: { text: transcriptText, count: 6, title: `${title} — Practice quiz` }, includeContext: false,
      });
      const quiz = createQuizRecord(userId, {
        title: `${title} — Practice quiz`, source: "lecture", sourceId: id, difficulty: "medium", timeLimitSec: 600,
        questions: (quizResult.result.questions ?? []).slice(0, 10),
      });
      quizId = quiz.id;
    } catch (error) {
      console.error("Lecture quiz generation failed:", (error as Error).message);
    }

    // 4. Review reminder, spaced across the next two days. Never late at night.
    let eventId: string | null = null;
    try {
      const reviewStart = new Date();
      reviewStart.setDate(reviewStart.getDate() + 1);
      reviewStart.setHours(17, 0, 0, 0);
      const event = createEvent(userId, {
        title: `Review: ${title}`, description: `Quick review of your lecture notes. ${guide.keyTerms.slice(0, 3).map((k) => k.term).join(", ")}`.trim(),
        startAt: reviewStart.toISOString(), endAt: new Date(reviewStart.getTime() + 25 * 60_000).toISOString(), type: "study", priority: 2,
        effortMinutes: 25, source: "lecture", sourceId: id, courseId: null,
      });
      eventId = event.id;
    } catch (error) {
      console.error("Lecture reminder creation failed:", (error as Error).message);
    }

    const updatedAt = nowIso();
    db.prepare(
      `UPDATE lectures SET duration_sec = ?, status = 'ready', transcript_enc = ?, study_guide_enc = ?, summary_enc = ?, bookmarks_enc = ?, deck_id = ?, quiz_id = ?, event_id = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    ).run(durationSec, encryptJson(transcript.segments), encryptJson(guide), encryptJson(guideSummary), encryptJson([]), deckId, quizId, eventId, updatedAt, id, userId);

    awardXp(userId, "lecture", 30, id, { trigger: input.trigger, cardCount });
    if (cardCount > 0) awardXp(userId, "flashcardGen", 10, deckId ?? undefined, { source: "lecture" });
    addNotification(
      userId,
      "Lecture is ready",
      `${title}: transcript, study guide${cardCount ? `, ${cardCount} cards` : ""}${quizId ? " and a practice quiz" : ""} are ready.`,
      "study",
    );
    return getLecture(userId, id);
  } catch (error) {
    db.prepare("UPDATE lectures SET status = 'error', updated_at = ? WHERE id = ? AND user_id = ?").run(nowIso(), id, userId);
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, `Could not process this lecture: ${(error as Error).message}`);
  }
}

export function updateLecture(userId: string, lectureId: string, patch: { title?: string; className?: string; bookmarks?: { id: string; timeSec: number; label: string }[] }): LectureRecord {
  const current = getLecture(userId, lectureId);
  getDb().prepare("UPDATE lectures SET title = ?, class_name = ?, bookmarks_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(
    patch.title?.trim() || current.title, patch.className ?? current.className, encryptJson(patch.bookmarks ?? current.bookmarks), nowIso(), lectureId, userId,
  );
  return getLecture(userId, lectureId);
}

export function addLectureNote(userId: string, lectureId: string, input: { text: string; timeSec?: number }): LectureRecord {
  getLecture(userId, lectureId);
  const text = input.text.trim();
  if (!text) throw new HttpError(400, "Write a note first.");
  getDb().prepare("INSERT INTO lecture_notes (id, lecture_id, user_id, text_enc, time_sec, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    createId("ln"), lectureId, userId, encryptJson(text), Math.max(0, Number(input.timeSec ?? 0)), nowIso(),
  );
  return getLecture(userId, lectureId);
}

export function deleteLectureNote(userId: string, lectureId: string, noteId: string): LectureRecord {
  getLecture(userId, lectureId);
  getDb().prepare("DELETE FROM lecture_notes WHERE id = ? AND lecture_id = ? AND user_id = ?").run(noteId, lectureId, userId);
  return getLecture(userId, lectureId);
}

export async function deleteLecture(userId: string, lectureId: string): Promise<void> {
  const lecture = getLecture(userId, lectureId);
  const db = getDb();
  db.prepare("DELETE FROM lectures WHERE id = ? AND user_id = ?").run(lectureId, userId);
  db.prepare("DELETE FROM lecture_notes WHERE lecture_id = ?").run(lectureId);
  db.prepare("UPDATE cards SET lecture_id = NULL WHERE lecture_id = ? AND user_id = ?").run(lectureId, userId);
  if (lecture.audioPath) await deleteAudio(lecture.audioPath);
}

/** Small helper for other modules that want to turn a source into cards from a note. */
export function sourceTextForNote(userId: string, noteId: string): { title: string; text: string } {
  const note = getNoteRecord(userId, noteId);
  const plain = htmlToText(note.contentHtml);
  return { title: note.title || titleFromText(plain, "Note"), text: plain };
}
