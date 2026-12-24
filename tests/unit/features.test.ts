import crypto from "node:crypto";
import http from "node:http";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../apps/server/src/ai", () => ({
  getAIProvider: () => ({
    embed: async (texts: string[]) => texts.map(() => [1, 0, 0, 0]),
  }),
}));

import { runMigrations, setDbForTests } from "../../apps/server/src/db";
import { decryptText, initCrypto } from "../../apps/server/src/crypto";
import { config } from "../../apps/server/src/config";
import { DEFAULT_SETTINGS, type UserSettings } from "../../apps/server/src/types";
import { saveSettings } from "../../apps/server/src/auth";
import { consumeAuthToken, createAuthToken, sendEmail } from "../../apps/server/src/services/email";
import { assertAiQuota, consumeAiUsage, getAiUsage, recordAiUsage } from "../../apps/server/src/services/aiUsage";
import { fetchIcsFeed, importIcsEvents, parseIcs } from "../../apps/server/src/services/ics";
import { createNote, listNoteVersions, restoreNoteVersion, updateNote } from "../../apps/server/src/services/notes";
import { createTimedExam } from "../../apps/server/src/services/exams";
import { createQuizRecord, finishQuizAttempt, getStoredQuestions } from "../../apps/server/src/services/quizzes";
import { createEvent } from "../../apps/server/src/services/calendar";
import { inQuietHours, runPushReminderScan } from "../../apps/server/src/services/pushReminders";
import { assertPublicPushEndpoint, createVapidAuthHeader, encryptPushPayload, resetVapidCacheForTests, sendWebPush } from "../../apps/server/src/services/webPush";
import { isPrivateHostname, isPrivateIp } from "../../apps/server/src/services/netGuard";
import { encodeWav, mixToMono, resampleMono } from "../../apps/web/src/lib/audioConvert";
import { extractSelectablePdfText, formatPageRanges } from "../../apps/web/src/lib/pdfText";
import { extractPdfText } from "../../apps/server/src/ai/pdf";
import {
  PBKDF2_ITERATIONS as WORKER_PBKDF2_ITERATIONS,
  hashPassword as hashWorkerPassword,
  verifyPassword as verifyWorkerPassword,
} from "../../apps/server/src/worker/crypto";

/* --------------------------- Worker passwords ------------------------- */

describe("Sites Worker password hashing", () => {
  it("stays within the hosted Cloudflare Workers PBKDF2 limit", () => {
    // Hosted Workers reject PBKDF2 above 100,000 iterations at runtime; local wrangler dev does not.
    expect(WORKER_PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(10_000);
    expect(WORKER_PBKDF2_ITERATIONS).toBeLessThanOrEqual(100_000);
  });

  it("writes the iteration count into the hash and verifies it", () => {
    const hash = hashWorkerPassword("bluebook123");
    expect(hash.startsWith(`pbkdf2-sha256$${WORKER_PBKDF2_ITERATIONS}$`)).toBe(true);
    expect(verifyWorkerPassword(hash, "bluebook123")).toBe(true);
    expect(verifyWorkerPassword(hash, "wrong-password")).toBe(false);
    expect(verifyWorkerPassword("not-a-hash", "bluebook123")).toBe(false);
  });
});

/* ------------------------------ Helpers ------------------------------ */

const b64url = (value: Buffer) => value.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (value: string) => Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");

function newKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const raw = spki.subarray(spki.length - 65);
  const jwk = privateKey.export({ format: "jwk" }) as crypto.JsonWebKey;
  return { publicKey, privateKey, raw, jwk };
}

let db: Database.Database;

beforeAll(async () => {
  process.env.DATA_ENCRYPTION_KEY = "11".repeat(32);
  await initCrypto();
  db = new Database(":memory:");
  runMigrations(db);
  setDbForTests(db);
});

afterAll(() => {
  setDbForTests(null);
  db.close();
});

/* --------------------------- WAV conversion --------------------------- */

describe("recorded audio to WAV", () => {
  it("encodes a valid mono 16-bit PCM WAV header and clamped samples", () => {
    const samples = new Float32Array([0, 1, -1, 0.5, -0.5, 2, -2]);
    const buffer = encodeWav(samples, 16000);
    const view = new DataView(buffer);
    const text = (offset: number, length: number) => String.fromCharCode(...new Uint8Array(buffer, offset, length));
    expect(text(0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + samples.length * 2);
    expect(text(8, 4)).toBe("WAVE");
    expect(text(12, 4)).toBe("fmt ");
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(28, true)).toBe(32000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(text(36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(32767);
    expect(view.getInt16(48, true)).toBe(-32768);
    expect(view.getInt16(50, true)).toBe(Math.round(0.5 * 32767));
    expect(view.getInt16(52, true)).toBe(Math.round(-0.5 * 32768));
    expect(view.getInt16(54, true)).toBe(32767);
    expect(view.getInt16(56, true)).toBe(-32768);
  });

  it("resamples and mixes channels to mono", () => {
    const input = new Float32Array([0, 1, 0, -1, 0, 1, 0, -1]);
    const down = resampleMono(input, 16000, 8000);
    expect(down.length).toBe(4);
    expect(down[0]).toBeCloseTo(0);
    expect(resampleMono(input, 16000, 16000)).toBe(input);
    const mono = mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])]);
    expect([...mono]).toEqual([0.5, 0.5]);
    expect(mixToMono([new Float32Array([0.25, 0.75])])[1]).toBe(0.75);
  });

  it("keeps a 15-minute 8 kHz mono WAV under the 15 MB provider limit", () => {
    const fifteenMinutes = 15 * 60 * 8000;
    const bytes = 44 + fifteenMinutes * 2;
    expect(bytes).toBeLessThan(15 * 1024 * 1024);
  });
});

/* ----------------------------- PDF helpers ---------------------------- */

describe("PDF page helpers", () => {
  it("groups page numbers into readable ranges", () => {
    expect(formatPageRanges([1, 2, 3, 5, 7, 8])).toBe("1-3, 5, 7-8");
    expect(formatPageRanges([4, 1, 4, 2])).toBe("1-2, 4");
    expect(formatPageRanges([])).toBe("");
  });

  it("pulls selectable text from a PDF with unpdf", async () => {
    const stream = "BT /F1 18 Tf 72 720 Td (Algebra worksheet question one) Tj ET";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ];
    let pdf = "%PDF-1.4\n";
    const offsets: number[] = [];
    objects.forEach((body, index) => {
      offsets.push(Buffer.byteLength(pdf, "latin1"));
      pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = Buffer.byteLength(pdf, "latin1");
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    expect(await extractPdfText(Buffer.from(pdf, "latin1"))).toContain("Algebra worksheet question one");
  });

  it("asks the server for selectable PDF text", async () => {
    try {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ text: "  worksheet text  " }), { status: 200, headers: { "Content-Type": "application/json" } })));
      expect(await extractSelectablePdfText(new Blob(["pdf"]), { filename: "worksheet.pdf" })).toBe("worksheet text");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns empty text when the PDF has no selectable text", async () => {
    try {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "No selectable text was found in that PDF." }), { status: 422, headers: { "Content-Type": "application/json" } })));
      expect(await extractSelectablePdfText(new Blob(["pdf"]), { filename: "scan.pdf" })).toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns empty text when the extraction request fails", async () => {
    try {
      vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
      expect(await extractSelectablePdfText(new Blob(["pdf"]), { filename: "offline.pdf" })).toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/* -------------------------- Auth email tokens ------------------------- */

describe("password reset and email verification tokens", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    config.nodeEnv = "test";
    config.emailApiKey = "";
  });

  it("creates a single-use hashed token and replaces older tokens for the same purpose", () => {
    const first = createAuthToken("u_token", "Student@Example.com", "reset_password", 60_000);
    const second = createAuthToken("u_token", "student@example.com", "reset_password", 60_000);
    expect(first).not.toBe(second);
    expect(consumeAuthToken(first, "reset_password")).toBeNull();
    expect(consumeAuthToken(second, "verify_email")).toBeNull();
    expect(consumeAuthToken(second, "reset_password")).toEqual({ userId: "u_token", email: "student@example.com" });
    expect(consumeAuthToken(second, "reset_password")).toBeNull();
    const stored = db.prepare("SELECT token_hash FROM auth_tokens WHERE user_id = ?").all("u_token") as { token_hash: string }[];
    expect(stored.some((row) => row.token_hash === second)).toBe(false);
  });

  it("rejects expired tokens and empty tokens", () => {
    const expired = createAuthToken("u_expired", "late@example.com", "verify_email", -5_000);
    expect(consumeAuthToken(expired, "verify_email")).toBeNull();
    expect(consumeAuthToken("", "verify_email")).toBeNull();
    expect(consumeAuthToken("not-a-real-token", "verify_email")).toBeNull();
  });

  it("saves email to the outbox and returns a dev preview link outside production", async () => {
    const result = await sendEmail({
      userId: "u_mail",
      to: "u_mail@example.com",
      subject: "Reset your Blue Book password",
      text: "Use the link",
      html: "<p>Use the link</p>",
      kind: "reset_password",
      link: "http://localhost:3000/reset-password?token=abc",
    });
    expect(result.delivered).toBe(false);
    expect(result.devPreview).toBe("http://localhost:3000/reset-password?token=abc");
    const row = db.prepare("SELECT to_email, kind, delivered, link, text_body FROM email_outbox WHERE user_id = ?").get("u_mail") as { to_email: string; kind: string; delivered: number; link: Buffer; text_body: Buffer };
    expect(row).toMatchObject({ to_email: "u_mail@example.com", kind: "reset_password", delivered: 0 });
    // The outbox stores the link and body encrypted, not as a live token in plaintext.
    expect(row.link.toString("utf8")).not.toContain("token=abc");
    expect(decryptText(row.link)).toBe("http://localhost:3000/reset-password?token=abc");
    expect(decryptText(row.text_body)).toBe("Use the link");

    config.emailApiKey = "";
    config.nodeEnv = "production";
    const prod = await sendEmail({ to: "p@example.com", subject: "Hi", text: "Hi", html: "Hi", kind: "verify_email", link: "http://example.com/verify" });
    expect(prod.devPreview).toBeUndefined();
  });

  it("sends through the HTTPS email API when a key is set", async () => {
    config.emailApiKey = "re_test_key";
    config.nodeEnv = "production";
    const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      sent.push({
        url: String(url),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ id: "em_1" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const result = await sendEmail({
      userId: "u_mail_http",
      to: "student@example.com",
      subject: "Verify your Blue Book email",
      text: "Use the link: https://bluebook.example.com/verify-email?token=abc",
      html: "<p>Use the link</p>",
      kind: "verify_email",
      link: "https://bluebook.example.com/verify-email?token=abc",
    });
    expect(result.delivered).toBe(true);
    expect(result.devPreview).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(config.emailApiUrl);
    expect(sent[0].headers.Authorization).toBe("Bearer re_test_key");
    expect(sent[0].body).toMatchObject({
      from: config.emailFrom,
      to: ["student@example.com"],
      subject: "Verify your Blue Book email",
    });
    const row = db.prepare("SELECT delivered, link FROM email_outbox WHERE user_id = ?").get("u_mail_http") as { delivered: number; link: Buffer };
    expect(row.delivered).toBe(1);
    expect(decryptText(row.link)).toBe("https://bluebook.example.com/verify-email?token=abc");
  });
});

/* ------------------------------ AI usage ------------------------------ */

describe("daily AI usage meter and limit", () => {
  const originalLimit = config.aiDailyLimit;
  afterEach(() => {
    config.aiDailyLimit = originalLimit;
  });

  it("counts requests per day and task, and blocks over the limit", () => {
    config.aiDailyLimit = 2;
    const day = new Date("2026-04-05T10:00:00.000Z");
    expect(getAiUsage("u_ai", day)).toMatchObject({ day: "2026-04-05", used: 0, limit: 2, unlimited: false, remaining: 2, percent: 0 });
    consumeAiUsage("u_ai", "chat", day);
    consumeAiUsage("u_ai", "quiz", day);
    const full = getAiUsage("u_ai", day);
    expect(full).toMatchObject({ used: 2, remaining: 0, percent: 100, resetAt: "2026-04-06T00:00:00.000Z" });
    expect(full.byTask).toEqual({ chat: 1, quiz: 1 });
    expect(() => assertAiQuota("u_ai", day)).toThrow(/AI limit of 2/);
    expect(() => consumeAiUsage("u_ai", "chat", day)).toThrow(/AI limit/);
    // The next UTC day starts fresh.
    expect(consumeAiUsage("u_ai", "chat", new Date("2026-04-06T00:00:01.000Z")).used).toBe(1);
  });

  it("supports an unlimited setting (0) and records usage without a limit", () => {
    config.aiDailyLimit = 0;
    recordAiUsage("u_ai_unlimited", "grade", new Date("2026-04-05T10:00:00.000Z"));
    const usage = getAiUsage("u_ai_unlimited", new Date("2026-04-05T12:00:00.000Z"));
    expect(usage).toMatchObject({ used: 1, unlimited: true, limit: 0, remaining: null, percent: null });
    expect(() => assertAiQuota("u_ai_unlimited", new Date("2026-04-05T12:00:00.000Z"))).not.toThrow();
  });
});

/* ------------------------------ ICS import ---------------------------- */

describe("school calendar .ics import", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:assign-1",
    "SUMMARY:Problem Set\\, 4",
    "DTSTART:20270310T235900Z",
    "DESCRIPTION:<p>Submit <b>chapter 4</b></p>",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:exam-1",
    "SUMMARY:Final Exam",
    "DUE;VALUE=DATE:20270315",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "SUMMARY:Folded title line ",
    " that continues",
    "DTSTART;TZID=America/New_York:20270312T090000",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  it("parses folded lines, escaped text, UTC times, local times, and all-day deadlines", () => {
    const parsed = parseIcs(ics);
    expect(parsed.skipped).toBe(0);
    expect(parsed.events).toHaveLength(3);
    const [assignment, exam, folded] = parsed.events;
    expect(assignment.summary).toBe("Problem Set, 4");
    expect(assignment.description).toBe("Submit chapter 4");
    expect(assignment.startAt).toBe("2027-03-10T23:59:00.000Z");
    expect(assignment.allDay).toBe(false);
    expect(exam.summary).toBe("Final Exam");
    expect(exam.allDay).toBe(true);
    expect(new Date(exam.startAt).getHours()).toBe(0);
    expect(new Date(exam.endAt).getHours()).toBe(23);
    expect(folded.summary).toBe("Folded title line that continues");
    expect(new Date(folded.startAt).getHours()).toBe(9);
    expect(parseIcs("BEGIN:VCALENDAR\r\nEND:VCALENDAR").events).toHaveLength(0);
  });

  it("imports deadlines as events and study blocks, and updates on re-import", () => {
    const now = new Date(2027, 2, 1, 10, 0, 0);
    const first = importIcsEvents("u_ics", ics, { addStudyBlocks: true, now });
    expect(first).toMatchObject({ imported: 3, updated: 0, studyBlocks: 3, sourceEvents: 3 });
    const finalExam = first.events.find((event) => event.title === "Final Exam");
    expect(finalExam).toMatchObject({ type: "exam", source: "ics", allDay: true });
    const blocks = db.prepare("SELECT title, type, source FROM calendar_events WHERE user_id = ? AND source = 'ics-study'").all("u_ics") as { title: string; type: string; source: string }[];
    expect(blocks).toHaveLength(3);
    expect(blocks.every((block) => block.type === "study" && block.title.startsWith("Study: "))).toBe(true);

    const second = importIcsEvents("u_ics", ics, { addStudyBlocks: true, now });
    expect(second).toMatchObject({ imported: 0, updated: 3, studyBlocks: 0, sourceEvents: 3 });
    const third = importIcsEvents("u_ics", ics, { addStudyBlocks: false, now });
    expect(third).toMatchObject({ imported: 0, updated: 3, studyBlocks: 0 });
    expect(() => importIcsEvents("u_ics", "BEGIN:VCALENDAR\r\nEND:VCALENDAR", { now })).toThrow(/No events/);
  });

  it("rejects private feed URLs before fetching", async () => {
    await expect(fetchIcsFeed("http://127.0.0.1/calendar.ics")).rejects.toThrow(/public calendar feed/);
    await expect(fetchIcsFeed("http://192.168.1.5/calendar.ics")).rejects.toThrow(/public calendar feed/);
    await expect(fetchIcsFeed("ftp://example.com/calendar.ics")).rejects.toThrow(/must start with/);
    await expect(fetchIcsFeed("not a url")).rejects.toThrow(/valid calendar feed URL/);
    await expect(fetchIcsFeed("http://[::ffff:127.0.0.1]:3011/api/health")).rejects.toThrow(/public calendar feed/);
    await expect(fetchIcsFeed("http://localhost/calendar.ics")).rejects.toThrow(/public calendar feed/);
    await expect(fetchIcsFeed("http://[::1]/calendar.ics")).rejects.toThrow(/public calendar feed/);
  });
});

/* --------------------------- Note version history --------------------- */

describe("note version history and restore", () => {
  it("saves a version on each edit and restores it without losing later edits", async () => {
    const userId = "u_notes";
    const created = await createNote(userId, { title: "Lecture 1", contentHtml: "<p>Version one content.</p>" });
    expect(listNoteVersions(userId, created.id)).toHaveLength(0);

    const updated = await updateNote(userId, created.id, { title: "Lecture 1", contentHtml: "<p>Version two content.</p>" });
    const versions = listNoteVersions(userId, created.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ title: "Lecture 1", reason: "edit", wordCount: 3 });
    expect(versions[0].excerpt).toContain("Version one content");

    // Saving identical content does not add a duplicate snapshot.
    await updateNote(userId, created.id, { title: "Lecture 1", contentHtml: "<p>Version two content.</p>" });
    expect(listNoteVersions(userId, created.id)).toHaveLength(1);

    await updateNote(userId, created.id, { title: "Lecture 1 edited", contentHtml: "<p>Version three content.</p>" });
    expect(listNoteVersions(userId, created.id)).toHaveLength(2);

    const restored = await restoreNoteVersion(userId, created.id, versions[0].id);
    expect(restored.title).toBe("Lecture 1");
    expect(restored.contentHtml).toBe("<p>Version one content.</p>");
    const afterRestore = listNoteVersions(userId, created.id);
    expect(afterRestore).toHaveLength(3);
    expect(afterRestore[0].reason).toBe("restore");
    expect(afterRestore[0].excerpt).toContain("Version three content");
    expect(updated.contentHtml).toBe("<p>Version two content.</p>");
  });
});

/* ------------------------------- Exams -------------------------------- */

describe("timed exam from weak topics and missed questions", () => {
  it("builds a timed exam from stored quiz questions, prioritizing missed topics", () => {
    const userId = "u_exam";
    const source = createQuizRecord(userId, {
      title: "Cell Biology Quiz",
      source: "note",
      difficulty: "medium",
      questions: [
        { type: "multiple_choice", prompt: "Mitosis question one?", options: ["A", "B", "C"], correctIndex: 0, answer: "A", explanation: "Mitosis keeps chromosome number.", topic: "Mitosis", points: 1 },
        { type: "multiple_choice", prompt: "Mitosis question two?", options: ["A", "B", "C"], correctIndex: 0, answer: "A", explanation: "Spindle fibers.", topic: "Mitosis", points: 1 },
        { type: "multiple_choice", prompt: "Meiosis question one?", options: ["X", "Y", "Z"], correctIndex: 0, answer: "X", explanation: "Crossing over.", topic: "Meiosis", points: 1 },
        { type: "short_answer", prompt: "Explain cytokinesis.", answer: "Cytoplasm divides.", topic: "Cytokinesis", points: 2 },
      ],
    });
    expect(() => createTimedExam("u_no_quizzes")).toThrow(/Take a practice quiz first/);

    const questions = getStoredQuestions(source.id);
    const finished = finishQuizAttempt(userId, source.id, {
      durationSec: 120,
      answers: [
        { questionId: questions[0].id, response: 1 }, // missed (correct is 0)
        { questionId: questions[1].id, response: 0 }, // correct
        { questionId: questions[2].id, response: 2 }, // missed
        { questionId: questions[3].id, response: "The cell splits.", score: 0.5 }, // missed (below 0.6)
      ],
    });
    const report = finished.report as { studyPlan: { topic: string; minutes: number; action: string }[]; studyPlanMinutes: number; weakTopics: string[] };
    expect(report.weakTopics).toEqual(expect.arrayContaining(["Mitosis", "Meiosis", "Cytokinesis"]));
    expect(report.studyPlan.length).toBeGreaterThan(0);
    expect(report.studyPlanMinutes).toBe(report.studyPlan.reduce((sum, step) => sum + step.minutes, 0));
    expect(report.studyPlan[0].action).toContain(report.studyPlan[0].topic);

    const exam = createTimedExam(userId, { questionCount: 3, timeLimitMinutes: 20, difficulty: "hard" });
    expect(exam.quiz.source).toBe("exam");
    expect(exam.quiz.title).toMatch(/^Timed exam/);
    expect(exam.quiz.timeLimitSec).toBe(20 * 60);
    expect(exam.quiz.level).toBe(3);
    expect(exam.questionCount).toBe(3);
    expect(exam.available).toBe(4);
    expect(exam.missedCount).toBe(3);
    expect(exam.weakTopics).toEqual(expect.arrayContaining(["Mitosis", "Meiosis", "Cytokinesis"]));
    const examQuestions = getStoredQuestions(exam.quiz.id);
    expect(examQuestions[0].topic).toMatch(/Mitosis|Meiosis|Cytokinesis/);
    expect(examQuestions[0].prompt).toMatch(/question one|question two|question one\?|Explain/);

    const small = createTimedExam(userId, { questionCount: 1, timeLimitMinutes: 1, difficulty: "other" });
    expect(small.questionCount).toBe(3); // clamped to at least 3 pickable questions (pool has 4)
    expect(small.quiz.timeLimitSec).toBe(5 * 60);
    expect(small.quiz.difficulty).toBe("medium");
  });
});

/* --------------------------- Web Push crypto -------------------------- */

describe("Web Push encryption and VAPID auth", () => {
  it("round-trips a push payload through RFC 8291 aes128gcm encryption", () => {
    const receiver = newKeyPair();
    const auth = crypto.randomBytes(16);
    const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: b64url(receiver.raw), auth: b64url(auth) } };
    const payload = Buffer.from(JSON.stringify({ title: "Due today", body: "3 cards due", url: "/flashcards" }), "utf8");
    const body = encryptPushPayload(subscription, payload);

    const salt = body.subarray(0, 16);
    const recordSize = body.readUInt32BE(16);
    const keyLength = body[20];
    const senderRaw = body.subarray(21, 21 + keyLength);
    expect(recordSize).toBe(4096);
    expect(keyLength).toBe(65);
    const encrypted = body.subarray(21 + keyLength, body.length - 16);
    const tag = body.subarray(body.length - 16);

    const senderKey = crypto.createPublicKey({ key: Buffer.concat([Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex"), senderRaw]), format: "der", type: "spki" });
    const shared = crypto.diffieHellman({ privateKey: receiver.privateKey, publicKey: senderKey });
    const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "utf8"), receiver.raw, senderRaw]);
    const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, auth, keyInfo, 32));
    const contentKey = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16));
    const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12));
    const decipher = crypto.createDecipheriv("aes-128-gcm", contentKey, nonce);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    expect(decrypted[decrypted.length - 1]).toBe(0x02);
    expect(JSON.parse(decrypted.subarray(0, decrypted.length - 1).toString("utf8"))).toEqual({ title: "Due today", body: "3 cards due", url: "/flashcards" });

    expect(() => encryptPushPayload({ endpoint: "https://example.com/push", keys: { p256dh: "bad", auth: "bad" } }, payload)).toThrow(/Invalid push subscription keys/);
  });

  it("signs a valid VAPID JWT with the expected audience and expiry", () => {
    const keys = newKeyPair();
    const now = 1_700_000_000_000;
    const header = createVapidAuthHeader("https://updates.push.services.mozilla.com/wpush/v2/xyz", {
      keys: { publicKey: b64url(keys.raw), privateKeyJwk: keys.jwk },
      subject: "mailto:test@example.com",
      now,
    });
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const [jwt, publicKey] = [match![1], match![2]];
    expect(publicKey).toBe(b64url(keys.raw));
    const [headerPart, payloadPart, signaturePart] = jwt.split(".");
    expect(JSON.parse(fromB64url(headerPart).toString("utf8"))).toEqual({ typ: "JWT", alg: "ES256" });
    const claims = JSON.parse(fromB64url(payloadPart).toString("utf8"));
    expect(claims).toEqual({
      aud: "https://updates.push.services.mozilla.com",
      exp: Math.floor(now / 1000) + 12 * 3600,
      sub: "mailto:test@example.com",
    });
    const verified = crypto.verify("sha256", Buffer.from(`${headerPart}.${payloadPart}`, "utf8"), { key: keys.publicKey, dsaEncoding: "ieee-p1363" }, fromB64url(signaturePart));
    expect(verified).toBe(true);
  });

  it("sendWebPush posts an encrypted record and VAPID header to a local fake receiver", async () => {
    const originalPublic = config.vapidPublicKey;
    const originalPrivate = config.vapidPrivateKey;
    const vapid = newKeyPair();
    config.vapidPublicKey = b64url(vapid.raw);
    config.vapidPrivateKey = b64url(fromB64url(String(vapid.jwk.d)));
    resetVapidCacheForTests();
    const receiver = newKeyPair();
    const auth = crypto.randomBytes(16);
    const subscription = { endpoint: "http://127.0.0.1/push", keys: { p256dh: b64url(receiver.raw), auth: b64url(auth) } };
    let captured: { headers: http.IncomingHttpHeaders; body: Buffer } | null = null;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        captured = { headers: req.headers, body: Buffer.concat(chunks) };
        res.statusCode = 201;
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      subscription.endpoint = `http://127.0.0.1:${port}/push`;
      await sendWebPush(subscription, { title: "Due today", body: "3 cards due", url: "/flashcards" }, { allowUnsafeEndpoint: true });
      expect(captured).not.toBeNull();
      const { headers, body } = captured!;
      expect(headers["content-encoding"]).toBe("aes128gcm");
      expect(String(headers.authorization)).toMatch(/^vapid t=/);
      expect(body.toString("utf8")).not.toContain("Due today");
      expect(body.readUInt32BE(16)).toBe(4096);
      const salt = body.subarray(0, 16);
      const keyLength = body[20];
      const senderRaw = body.subarray(21, 21 + keyLength);
      const encrypted = body.subarray(21 + keyLength, body.length - 16);
      const tag = body.subarray(body.length - 16);
      const senderKey = crypto.createPublicKey({ key: Buffer.concat([Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex"), senderRaw]), format: "der", type: "spki" });
      const shared = crypto.diffieHellman({ privateKey: receiver.privateKey, publicKey: senderKey });
      const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "utf8"), receiver.raw, senderRaw]);
      const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, auth, keyInfo, 32));
      const contentKey = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16));
      const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12));
      const decipher = crypto.createDecipheriv("aes-128-gcm", contentKey, nonce);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      expect(decrypted[decrypted.length - 1]).toBe(0x02);
      expect(JSON.parse(decrypted.subarray(0, decrypted.length - 1).toString("utf8"))).toEqual({ title: "Due today", body: "3 cards due", url: "/flashcards" });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      config.vapidPublicKey = originalPublic;
      config.vapidPrivateKey = originalPrivate;
      resetVapidCacheForTests();
    }
  });

  it("rejects non-HTTPS and private push endpoints before sending", async () => {
    const receiver = newKeyPair();
    const keys = { p256dh: b64url(receiver.raw), auth: b64url(crypto.randomBytes(16)) };
    const payload = { title: "Test" };
    await expect(sendWebPush({ endpoint: "http://127.0.0.1:9/push", keys }, payload)).rejects.toThrow(/https/);
    await expect(sendWebPush({ endpoint: "https://127.0.0.1:9/push", keys }, payload)).rejects.toThrow(/public internet/);
    await expect(sendWebPush({ endpoint: "https://[::ffff:127.0.0.1]/push", keys }, payload)).rejects.toThrow(/public internet/);
    await expect(sendWebPush({ endpoint: "https://localhost/push", keys }, payload)).rejects.toThrow(/public internet/);
    await expect(assertPublicPushEndpoint("https://10.0.0.5/push")).rejects.toThrow(/public internet/);
  });
});

/* --------------------------- Push reminders --------------------------- */

describe("push reminders, quiet hours, and dedupe", () => {
  const quietSettings = (start: string, end: string, enabled = true): UserSettings => ({
    ...DEFAULT_SETTINGS,
    notifications: { ...DEFAULT_SETTINGS.notifications, quietHours: { enabled, start, end }, browserEnabled: true },
  });

  it("classifies private and public network addresses", () => {
    expect(isPrivateIp("127.0.0.1")).toBe(true);
    expect(isPrivateIp("10.1.2.3")).toBe(true);
    expect(isPrivateIp("169.254.169.254")).toBe(true);
    expect(isPrivateIp("::1")).toBe(true);
    expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateIp("::ffff:7f00:1")).toBe(true);
    expect(isPrivateIp("fe80::1")).toBe(true);
    expect(isPrivateIp("fc00::1")).toBe(true);
    expect(isPrivateIp("8.8.8.8")).toBe(false);
    expect(isPrivateIp("2001:4860:4860::8888")).toBe(false);
    expect(isPrivateHostname("localhost")).toBe(true);
    expect(isPrivateHostname("metadata.google.internal")).toBe(true);
    expect(isPrivateHostname("[::ffff:127.0.0.1]")).toBe(true);
    expect(isPrivateHostname("calendar.example.edu")).toBe(false);
  });

  it("handles quiet hours including ranges that cross midnight", () => {
    const overnight = quietSettings("22:00", "07:00");
    expect(inQuietHours(overnight, new Date(2026, 3, 5, 23, 30))).toBe(true);
    expect(inQuietHours(overnight, new Date(2026, 3, 5, 6, 59))).toBe(true);
    expect(inQuietHours(overnight, new Date(2026, 3, 5, 7, 0))).toBe(false);
    expect(inQuietHours(overnight, new Date(2026, 3, 5, 15, 0))).toBe(false);
    const daytime = quietSettings("09:00", "17:00");
    expect(inQuietHours(daytime, new Date(2026, 3, 5, 12, 0))).toBe(true);
    expect(inQuietHours(quietSettings("09:00", "17:00", false), new Date(2026, 3, 5, 12, 0))).toBe(false);
    // Equal start and end pauses reminders all day, matching the Settings warning and in-app notifications.
    expect(inQuietHours(quietSettings("08:00", "08:00"), new Date(2026, 3, 5, 8, 0))).toBe(true);
    expect(inQuietHours(quietSettings("08:00", "08:00", false), new Date(2026, 3, 5, 8, 0))).toBe(false);
  });

  it("sends due event reminders once per day, skips quiet hours, and removes gone subscriptions", async () => {
    const userId = "u_push";
    const now = new Date(2026, 3, 5, 10, 0, 0);
    saveSettings(userId, {
      notifications: {
        quietHours: { enabled: false, start: "23:00", end: "07:30" },
        browserEnabled: true,
        modules: { ...DEFAULT_SETTINGS.notifications.modules, study: false, calendar: true },
      },
    });
    createEvent(userId, {
      title: "Lab quiz",
      startAt: new Date(now.getTime() + 20 * 60_000).toISOString(),
      endAt: new Date(now.getTime() + 50 * 60_000).toISOString(),
      type: "exam",
      effortMinutes: 30,
    });
    const receiver = newKeyPair();
    const insertSub = db.prepare("INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '', ?, ?)");
    insertSub.run("sub_1", userId, "https://push.example.com/one", b64url(receiver.raw), b64url(crypto.randomBytes(16)), now.toISOString(), now.toISOString());

    const sent: { title: string }[] = [];
    const fakeSend = async (_sub: unknown, payload: unknown) => {
      sent.push(payload as { title: string });
    };
    const first = await runPushReminderScan({ now, send: fakeSend as never });
    expect(first.sent).toBe(1);
    expect(first.failed).toBe(0);
    expect(sent[0].title).toBe("Coming up: Lab quiz");

    const second = await runPushReminderScan({ now, send: fakeSend as never });
    expect(second.sent).toBe(0);
    expect(sent).toHaveLength(1);

    // Quiet hours now cover the current time: no new delivery, counted as skipped.
    saveSettings(userId, { notifications: { ...DEFAULT_SETTINGS.notifications, browserEnabled: true, quietHours: { enabled: true, start: "09:00", end: "11:00" } } });
    const quiet = await runPushReminderScan({ now, send: fakeSend as never });
    expect(quiet.skippedQuiet).toBeGreaterThanOrEqual(1);
    expect(sent).toHaveLength(1);

    // 410 Gone removes the subscription.
    saveSettings(userId, { notifications: { ...DEFAULT_SETTINGS.notifications, browserEnabled: true, quietHours: { enabled: false, start: "09:00", end: "11:00" } } });
    createEvent(userId, {
      title: "Another quiz",
      startAt: new Date(now.getTime() + 25 * 60_000).toISOString(),
      endAt: new Date(now.getTime() + 55 * 60_000).toISOString(),
    });
    const failWithGone = async () => {
      const error = new Error("gone") as Error & { status?: number };
      error.status = 410;
      throw error;
    };
    const gone = await runPushReminderScan({ now, send: failWithGone as never });
    expect(gone.failed).toBeGreaterThanOrEqual(1);
    const remaining = db.prepare("SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?").get(userId) as { c: number };
    expect(remaining.c).toBe(0);
  });
});
