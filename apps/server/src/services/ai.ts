import { decryptJson, decryptText, encryptJson, encryptText } from "../crypto";
import { createId, getDb, nowIso } from "../db";
import { HttpError, getProfile, getSettings } from "../auth";
import { getAIProvider } from "../ai";
import { AI_BEHAVIOR_RULES, CHAT_MODE_PROMPTS, CHAT_STYLE_GUIDE, TASK_INSTRUCTIONS } from "../ai/prompts";
import { checkSafety, safetyResponse, CRISIS_RESOURCES, type SafetyResult } from "../ai/safety";
import type { AIMessage } from "../ai/types";
import { gradeWithRetry, isGradeTask, isIncompleteGradeMessage, INCOMPLETE_GRADE_MESSAGE } from "../ai/grading";
import { excerptAround, htmlToText } from "../text";
import { consumeAiUsage } from "./aiUsage";
import type { UserProfile, UserSettings } from "../types";

/** Chat messages and AI memories are stored with encryptText (plain text, not JSON), so read them with decryptText. */
function decryptStoredText(blob: unknown): string {
  try {
    return decryptText(blob);
  } catch {
    return "";
  }
}

export interface SafetyState {
  active: boolean;
  kind?: SafetyResult["kind"];
  since?: string;
}

export interface CrisisBlock {
  blocked: true;
  crisis: true;
  kind: SafetyResult["kind"];
  message: string;
  resources: typeof CRISIS_RESOURCES;
  trustedContact?: { name: string; phone: string };
}

export class CrisisBlockedError extends Error {
  constructor(public block: CrisisBlock) {
    super("Safety check-in is active.");
  }
}

export function getSafetyState(userId: string): SafetyState {
  const row = getDb().prepare("SELECT data_enc FROM module_states WHERE user_id = ? AND module = 'safety'").get(userId) as { data_enc: Buffer } | undefined;
  return row ? decryptJson<SafetyState>(row.data_enc, { active: false }) : { active: false };
}

function writeSafetyState(userId: string, state: SafetyState): void {
  getDb()
    .prepare(
      `INSERT INTO module_states (user_id, module, data_enc, updated_at) VALUES (?, 'safety', ?, ?)
       ON CONFLICT(user_id, module) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`,
    )
    .run(userId, encryptJson(state), nowIso());
}

export function makeCrisisBlock(userId: string, kind: SafetyResult["kind"] = "self_harm"): CrisisBlock {
  const profile = getProfile(userId);
  writeSafetyState(userId, { active: true, kind, since: nowIso() });
  return {
    blocked: true,
    crisis: true,
    kind,
    message: safetyResponse(kind, profile.trustedContact),
    resources: CRISIS_RESOURCES,
    trustedContact: profile.trustedContact,
  };
}

/** Acknowledge safety. Only after this can AI tasks continue. */
export function acknowledgeSafety(userId: string, safe: boolean): { active: boolean } {
  if (safe) {
    writeSafetyState(userId, { active: false });
    return { active: false };
  }
  // The student says they are not safe. Keep the check-in active and show the panel again.
  const current = getSafetyState(userId);
  throw new CrisisBlockedError(makeCrisisBlock(userId, current.kind ?? "self_harm"));
}

export function assertSafeToContinue(userId: string): void {
  const state = getSafetyState(userId);
  if (state.active) throw new CrisisBlockedError(makeCrisisBlock(userId, state.kind ?? "self_harm"));
}

function checkUserText(userId: string, text: string): void {
  const result = checkSafety(text);
  if (result.triggered) throw new CrisisBlockedError(makeCrisisBlock(userId, result.kind));
}

/** Pull text-like fields out of a task payload for the safety scan. */
function textFromPayload(payload: Record<string, unknown>): string {
  const keys = ["text", "notes", "transcript", "problem", "studentWork", "message", "passage", "source", "paraphrase", "answer", "details", "letter", "resume", "jobDescription", "concerns", "reason", "explanation", "reference", "concept", "goal"];
  return keys.map((key) => (typeof payload[key] === "string" ? String(payload[key]) : "")).filter(Boolean).join("\n");
}

/* ------------------------------------------------------------------ */
/* Context building (privacy by default)                               */
/* ------------------------------------------------------------------ */

export interface AIContext {
  profile?: Partial<UserProfile>;
  due?: { title: string; due: string; weight?: number; course?: string }[];
  noteText?: string;
  memories?: string[];
}

function loadContext(userId: string, settings: UserSettings, options: { noteId?: string; includeNote?: boolean } = {}): AIContext {
  const context: AIContext = {};
  const profile = getProfile(userId);
  if (settings.ai.context.classes || settings.ai.context.goals) {
    context.profile = {
      ...(settings.ai.context.classes ? { major: profile.major, year: profile.year, classes: profile.classes } : {}),
      ...(settings.ai.context.goals ? { goals: profile.goals, interests: profile.interests } : {}),
    };
  }
  if (settings.ai.context.calendar) {
    const events = getDb()
      .prepare("SELECT title, start_at, weight FROM calendar_events WHERE user_id = ? AND completed = 0 AND start_at >= ? ORDER BY start_at LIMIT 10")
      .all(userId, new Date(Date.now() - 86_400_000).toISOString()) as { title: string; start_at: string; weight: number }[];
    context.due = events.map((e) => ({ title: e.title, due: e.start_at, weight: e.weight || undefined }));
  }
  if (settings.ai.memoryEnabled && settings.ai.context.memories) {
    const memories = getDb().prepare("SELECT content_enc FROM ai_memories WHERE user_id = ? ORDER BY updated_at DESC LIMIT 8").all(userId) as { content_enc: Buffer }[];
    context.memories = memories.map((m) => decryptStoredText(m.content_enc));
  }
  if (settings.ai.context.notes && options.includeNote !== false) {
    if (options.noteId) {
      const note = getDb().prepare("SELECT title_enc, content_enc FROM notes WHERE id = ? AND user_id = ?").get(options.noteId, userId) as { title_enc: Buffer; content_enc: Buffer } | undefined;
      if (note) context.noteText = `Note: ${decryptJson(note.title_enc, "")}\n${htmlToText(decryptJson(note.content_enc, ""))}`.slice(0, 5000);
    }
  }
  return context;
}

function contextBlock(context: AIContext): string {
  const parts: string[] = [];
  if (context.profile && Object.keys(context.profile).length > 0) {
    parts.push(`Student profile (only what they enabled): ${JSON.stringify(context.profile)}`);
  }
  if (context.due?.length) {
    parts.push(`Upcoming calendar items:\n${context.due.map((d) => `- ${d.title} — due ${d.due}${d.weight ? ` (${d.weight}% of grade)` : ""}`).join("\n")}`);
  }
  if (context.memories?.length) parts.push(`Things to remember (student can view/edit/delete these):\n${context.memories.map((m) => `- ${m}`).join("\n")}`);
  if (context.noteText) parts.push(`Current note (student opened this for help):\n${context.noteText}`);
  return parts.length ? `\n\nContext available to you:\n${parts.join("\n\n")}\nDo not reveal private context unnecessarily. Use it only to help with this request.` : "";
}

function mockPayloadForChat(userId: string, mode: string, message: string, context: AIContext, settings: UserSettings): Record<string, unknown> {
  const profile = getProfile(userId);
  return {
    message,
    mode,
    contextText: context.noteText ?? "",
    due: context.due ?? [],
    profile: {
      major: settings.ai.context.classes ? profile.major : "",
      goals: settings.ai.context.goals ? profile.goals : [],
    },
    language: "Spanish",
  };
}

/* ------------------------------------------------------------------ */
/* Memories                                                            */
/* ------------------------------------------------------------------ */

const MEMORY_PATTERNS: RegExp[] = [
  /\b(?:i(?:'m| am)?\s+(?:really\s+)?(?:struggl(?:e|ing)|stuck)\s+(?:with|on|in))\s+([^.!?\n]{3,100})/i,
  /\b(?:i\s+)?(?:don'?t|do not)\s+(?:really\s+)?understand\s+([^.!?\n]{3,100})/i,
  /\b(?:i(?:'m| am)?\s+(?:confused|lost)\s+(?:about|by|with|on))\s+([^.!?\n]{3,100})/i,
  /\b(?:i\s+keep\s+(?:messing up|getting wrong|forgetting))\s+([^.!?\n]{3,100})/i,
];

/** Lightweight, transparent memory capture. Only runs when memory is enabled. */
export function maybeRemember(userId: string, message: string): string[] {
  const settings = getSettings(userId);
  if (!settings.ai.memoryEnabled) return [];
  const added: string[] = [];
  for (const pattern of MEMORY_PATTERNS) {
    const match = message.match(pattern);
    if (!match) continue;
    const topic = match[1].trim().replace(/\s+/g, " ").replace(/[.,;:!?]+$/, "");
    if (topic.length < 3) continue;
    const content = `Struggles with ${topic}`;
    const existing = getDb().prepare("SELECT id, content_enc FROM ai_memories WHERE user_id = ?").all(userId) as { id: string; content_enc: Buffer }[];
    const duplicate = existing.some((row) => decryptStoredText(row.content_enc).toLowerCase().includes(topic.toLowerCase()));
    if (duplicate) continue;
    getDb().prepare("INSERT INTO ai_memories (id, user_id, content_enc, category, source, created_at, updated_at) VALUES (?, ?, ?, 'struggle', 'chat', ?, ?)").run(
      createId("mem"), userId, encryptText(content), nowIso(), nowIso(),
    );
    added.push(content);
  }
  if (added.length > 0) {
    const count = (getDb().prepare("SELECT COUNT(*) AS c FROM ai_memories WHERE user_id = ?").get(userId) as { c: number }).c;
    if (count <= 5) {
      // Surface the memory right away so the student knows it was saved.
      addMemoryNote(userId);
    }
  }
  return added;
}

function addMemoryNote(userId: string): void {
  // The memories panel reads directly from /api/ai/memories; no separate note needed.
  void userId;
}

export function listMemories(userId: string) {
  const rows = getDb().prepare("SELECT id, content_enc, category, source, created_at, updated_at FROM ai_memories WHERE user_id = ? ORDER BY updated_at DESC").all(userId) as { id: string; content_enc: Buffer; category: string; source: string; created_at: string; updated_at: string }[];
  return rows.map((row) => ({ id: row.id, content: decryptStoredText(row.content_enc), category: row.category, source: row.source, createdAt: row.created_at, updatedAt: row.updated_at }));
}

/* ------------------------------------------------------------------ */
/* Chat                                                                */
/* ------------------------------------------------------------------ */

export interface ChatResult {
  reply: string;
  provider: string;
  model: string;
  mock: boolean;
  memoriesAdded?: string[];
  messageId?: string;
}

const BUDDY_MODES = new Set(["tutor", "planner", "writing_coach", "advisor", "casual"]);

export async function runChat(input: {
  userId: string;
  mode: string;
  message: string;
  noteId?: string;
  payload?: Record<string, unknown>;
  saveHistory?: boolean;
}): Promise<ChatResult> {
  const { userId, mode } = input;
  const message = input.message.trim();
  if (!message) throw new HttpError(400, "Write a message first.");
  assertSafeToContinue(userId);
  checkUserText(userId, message);
  consumeAiUsage(userId, "chat");

  const settings = getSettings(userId);
  const context = loadContext(userId, settings, { noteId: input.noteId });
  const provider = getAIProvider();
  const history = BUDDY_MODES.has(mode)
    ? (getDb().prepare("SELECT role, content_enc FROM chat_messages WHERE user_id = ? AND mode = ? ORDER BY created_at DESC LIMIT 8").all(userId, mode) as { role: string; content_enc: Buffer }[]).reverse().map((row) => ({ role: row.role as "user" | "assistant", content: decryptStoredText(row.content_enc) }))
    : [];

  let modePrompt = CHAT_MODE_PROMPTS[mode] ?? CHAT_MODE_PROMPTS.tutor;
  if (mode === "tutor" && settings.ai.integrityMode) {
    modePrompt += ` Integrity mode is ON: if the student asks you to write graded work, do not write it. Offer an outline, questions, and feedback instead. Tell them integrity mode is on and can be changed in Settings.`;
  }
  if (mode === "roleplay" && input.payload && provider.name !== "mock") {
    modePrompt += `\nScenario: ${String(input.payload.scenario ?? "")}. Target language: ${String(input.payload.language ?? "Spanish")}. Level: ${String(input.payload.level ?? "beginner")}. Conversation so far: ${String(input.payload.transcript ?? "")}`;
  }

  const messages: AIMessage[] = [
    { role: "system", content: `${AI_BEHAVIOR_RULES}\n\n${modePrompt}\n\n${CHAT_STYLE_GUIDE}${contextBlock(context)}` },
    ...history,
    { role: "user", content: message },
  ];

  let reply: string;
  try {
    reply = await provider.chat(messages, {
      mode,
      payload: { ...mockPayloadForChat(userId, mode, message, context, settings), ...(input.payload ?? {}) },
      maxTokens: 900,
    });
  } catch (error) {
    throw new HttpError(502, `The AI provider could not answer: ${(error as Error).message}`);
  }

  const memoriesAdded = BUDDY_MODES.has(mode) || mode === "roleplay" ? maybeRemember(userId, message) : [];
  let messageId: string | undefined;
  if (input.saveHistory !== false && BUDDY_MODES.has(mode)) {
    const db = getDb();
    db.prepare("INSERT INTO chat_messages (id, user_id, role, content_enc, mode, created_at) VALUES (?, ?, 'user', ?, ?, ?)").run(createId("msg"), userId, encryptText(message), mode, nowIso());
    messageId = createId("msg");
    db.prepare("INSERT INTO chat_messages (id, user_id, role, content_enc, mode, created_at) VALUES (?, ?, 'assistant', ?, ?, ?)").run(messageId, userId, encryptText(reply), mode, new Date(Date.now() + 1).toISOString());
  }
  return { reply, provider: provider.name, model: provider.model, mock: provider.name === "mock", memoriesAdded, messageId };
}

export function getChatHistory(userId: string, mode?: string): { id: string; role: "user" | "assistant"; content: string; mode: string; createdAt: string }[] {
  const rows = mode
    ? getDb().prepare("SELECT id, role, content_enc, mode, created_at FROM chat_messages WHERE user_id = ? AND mode = ? ORDER BY created_at LIMIT 200").all(userId, mode)
    : getDb().prepare("SELECT id, role, content_enc, mode, created_at FROM chat_messages WHERE user_id = ? ORDER BY created_at LIMIT 200").all(userId);
  return (rows as { id: string; role: "user" | "assistant"; content_enc: Buffer; mode: string; created_at: string }[]).map((row) => ({
    id: row.id, role: row.role, content: decryptStoredText(row.content_enc), mode: row.mode, createdAt: row.created_at,
  }));
}

export function clearChatHistory(userId: string, mode?: string): void {
  if (mode) getDb().prepare("DELETE FROM chat_messages WHERE user_id = ? AND mode = ?").run(userId, mode);
  else getDb().prepare("DELETE FROM chat_messages WHERE user_id = ?").run(userId);
}

/* ------------------------------------------------------------------ */
/* Structured tasks                                                    */
/* ------------------------------------------------------------------ */

const TASK_SCHEMAS: Record<string, { name: string; schema: Record<string, unknown> }> = {
  flashcards: { name: "flashcards", schema: { type: "object", properties: { cards: { type: "array", items: { type: "object", properties: { type: { type: "string", enum: ["basic", "cloze"] }, front: { type: "string" }, back: { type: "string" }, tags: { type: "array", items: { type: "string" } } }, required: ["type", "front", "back"] } } }, required: ["cards"] } },
  quiz: { name: "quiz", schema: { type: "object", properties: { title: { type: "string" }, questions: { type: "array", items: { type: "object", properties: { type: { type: "string", enum: ["multiple_choice", "short_answer", "essay"] }, prompt: { type: "string" }, options: { type: "array", items: { type: "string" } }, correctIndex: { type: "integer" }, answer: { type: "string" }, explanation: { type: "string" }, optionRationales: { type: "array", items: { type: "string" } }, rubric: { type: "array", items: { type: "object", properties: { criterion: { type: "string" }, weight: { type: "number" }, detail: { type: "string" } } } }, topic: { type: "string" }, points: { type: "number" } }, required: ["type", "prompt", "answer", "explanation", "topic"] } } }, required: ["title", "questions"] } },
  study_guide: { name: "study_guide", schema: { type: "object", properties: { keyTerms: { type: "array", items: { type: "object", properties: { term: { type: "string" }, definition: { type: "string" } } } }, examQuestions: { type: "array", items: { type: "object", properties: { question: { type: "string" }, type: { type: "string" }, why: { type: "string" } } } }, summary: { type: "string" } }, required: ["keyTerms", "examQuestions", "summary"] } },
  summary: { name: "summary", schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } },
  outline: { name: "outline", schema: { type: "object", properties: { sections: { type: "array", items: { type: "object", properties: { heading: { type: "string" }, points: { type: "array", items: { type: "string" } } } } } }, required: ["sections"] } },
  concept_map: { name: "concept_map", schema: { type: "object", properties: { nodes: { type: "array", items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" }, group: { type: "integer" } } } }, edges: { type: "array", items: { type: "object", properties: { source: { type: "string" }, target: { type: "string" }, label: { type: "string" } } } } }, required: ["nodes", "edges"] } },
  explain: { name: "explain", schema: { type: "object", properties: { explanation: { type: "string" } }, required: ["explanation"] } },
  homework: { name: "homework", schema: { type: "object", properties: { mode: { type: "string" }, subject: { type: "string" }, concept: { type: "string" }, conceptExplanation: { type: "string" }, hintLevel: { type: "integer" }, hints: { type: "array", items: { type: "string" } }, hasMoreHints: { type: "boolean" }, steps: { type: "array", items: { type: "object", properties: { title: { type: "string" }, detail: { type: "string" } } } }, answer: { type: ["string", "null"] }, firstError: { type: "string" }, integrityNotice: { type: ["string", "null"] }, similarProblems: { type: "array", items: { type: "object", properties: { problem: { type: "string" }, hint: { type: "string" } } } } }, required: ["mode", "concept", "hints"] } },
  writing_feedback: { name: "writing_feedback", schema: { type: "object", properties: { summary: { type: "string" }, strengths: { type: "array", items: { type: "string" } }, questions: { type: "array", items: { type: "string" } }, issues: { type: "array", items: { type: "object", properties: { excerpt: { type: "string" }, type: { type: "string" }, explanation: { type: "string" }, question: { type: "string" } } } } }, required: ["summary", "questions", "issues"] } },
  paraphrase_check: { name: "paraphrase_check", schema: { type: "object", properties: { tooClose: { type: "boolean" }, similarity: { type: "number" }, sharedPhrases: { type: "array", items: { type: "string" } }, citationPresent: { type: "boolean" }, verdict: { type: "string" }, suggestions: { type: "array", items: { type: "string" } } }, required: ["tooClose", "verdict", "suggestions"] } },
  email: { name: "email", schema: { type: "object", properties: { subject: { type: "string" }, body: { type: "string" }, tips: { type: "array", items: { type: "string" } } }, required: ["subject", "body", "tips"] } },
  roleplay_debrief: { name: "roleplay_debrief", schema: { type: "object", properties: { strengths: { type: "array", items: { type: "string" } }, corrections: { type: "array", items: { type: "object", properties: { original: { type: "string" }, fixed: { type: "string" }, why: { type: "string" } } } }, usefulPhrases: { type: "array", items: { type: "object", properties: { phrase: { type: "string" }, meaning: { type: "string" } } } } }, required: ["strengths", "corrections", "usefulPhrases"] } },
  interview_turn: { name: "interview_turn", schema: { type: "object", properties: { question: { type: "string" }, questionIndex: { type: "integer" }, done: { type: "boolean" }, feedback: { type: ["object", "null"], properties: { score: { type: "number" }, strengths: { type: "array", items: { type: "string" } }, improvements: { type: "array", items: { type: "string" } }, outline: { type: "string" } } } }, required: ["question", "questionIndex"] } },
  resume_feedback: { name: "resume_feedback", schema: { type: "object", properties: { score: { type: "number" }, summary: { type: "string" }, strengths: { type: "array", items: { type: "string" } }, missingKeywords: { type: "array", items: { type: "string" } }, issues: { type: "array", items: { type: "string" } }, questions: { type: "array", items: { type: "string" } }, tailoringSuggestions: { type: "array", items: { type: "string" } } }, required: ["score", "summary", "issues"] } },
  cover_letter_feedback: { name: "cover_letter_feedback", schema: { type: "object", properties: { score: { type: "number" }, summary: { type: "string" }, strengths: { type: "array", items: { type: "string" } }, issues: { type: "array", items: { type: "string" } }, questions: { type: "array", items: { type: "string" } } }, required: ["score", "summary", "issues"] } },
  advisor_questions: { name: "advisor_questions", schema: { type: "object", properties: { questions: { type: "array", items: { type: "string" } } }, required: ["questions"] } },
  syllabus: { name: "syllabus", schema: { type: "object", properties: { course: { type: "object" }, events: { type: "array", items: { type: "object", properties: { title: { type: "string" }, date: { type: "string" }, type: { type: "string" }, weight: { type: "number" }, effortMinutes: { type: "number" }, description: { type: "string" } }, required: ["title", "date"] } }, grading: { type: "array", items: { type: "object", properties: { name: { type: "string" }, weight: { type: "number" } } } }, warnings: { type: "array", items: { type: "string" } } }, required: ["course", "events", "warnings"] } },
  degree_audit: { name: "degree_audit", schema: { type: "object", properties: { requirements: { type: "array", items: { type: "object", properties: { name: { type: "string" }, category: { type: "string" }, credits: { type: "number" }, status: { type: "string" }, courses: { type: "array", items: { type: "string" } } } } }, totalCredits: { type: "number" }, warnings: { type: "array", items: { type: "string" } } }, required: ["requirements", "warnings"] } },
  grade_open: { name: "grade_open", schema: { type: "object", properties: { score: { type: "number" }, correct: { type: "boolean" }, feedback: { type: "string" }, missing: { type: "array", items: { type: "string" } } }, required: ["score", "correct", "feedback"] } },
  essay_grade: { name: "essay_grade", schema: { type: "object", properties: { score: { type: "number" }, rubric: { type: "array", items: { type: "object", properties: { criterion: { type: "string" }, score: { type: "number" }, feedback: { type: "string" } } } }, feedback: { type: "string" }, strengths: { type: "array", items: { type: "string" } }, improvements: { type: "array", items: { type: "string" } } }, required: ["score", "rubric", "feedback"] } },
  similar_problems: { name: "similar_problems", schema: { type: "object", properties: { problems: { type: "array", items: { type: "object", properties: { problem: { type: "string" }, hint: { type: "string" } } } } }, required: ["problems"] } },
  practice_questions: { name: "practice_questions", schema: { type: "object", properties: { questions: { type: "array", items: { type: "object", properties: { prompt: { type: "string" }, options: { type: "array", items: { type: "string" } }, answer: { type: "string" }, explanation: { type: "string" } }, required: ["prompt", "options", "answer", "explanation"] } } }, required: ["questions"] } },
  paraphrase: { name: "paraphrase", schema: { type: "object", properties: { paraphrase: { type: "string" } }, required: ["paraphrase"] } },
  explain_back: { name: "explain_back", schema: { type: "object", properties: { summary: { type: "string" }, strengths: { type: "array", items: { type: "string" } }, gaps: { type: "array", items: { type: "object", properties: { gap: { type: "string" }, correction: { type: "string" } }, required: ["gap", "correction"] } }, followUp: { type: "string" } }, required: ["summary", "strengths", "gaps", "followUp"] } },
  presentation_feedback: { name: "presentation_feedback", schema: { type: "object", properties: { summary: { type: "string" }, strengths: { type: "array", items: { type: "string" } }, improvements: { type: "array", items: { type: "string" } }, practicePlan: { type: "string" } }, required: ["summary", "strengths", "improvements", "practicePlan"] } },
};

export async function runTask<T = unknown>(input: {
  userId: string;
  task: string;
  payload: Record<string, unknown>;
  includeContext?: boolean;
}): Promise<{ result: T; provider: string; model: string; mock: boolean }> {
  const { userId, task } = input;
  const payload = { ...input.payload };
  assertSafeToContinue(userId);
  checkUserText(userId, textFromPayload(payload));
  consumeAiUsage(userId, task);
  const settings = getSettings(userId);

  // Integrity mode: graded assignments never receive a full walkthrough from the server,
  // regardless of what the client asks for.
  if (task === "homework" && payload.graded && payload.mode !== "check_work") {
    payload.mode = "hint_first";
  }
  if (task === "homework" && payload.graded) {
    payload.mode = payload.mode === "check_work" ? "check_work" : "hint_first";
  }

  const provider = getAIProvider();
  const schemaDef = TASK_SCHEMAS[task];
  if (!schemaDef) throw new HttpError(400, `Unknown AI task: ${task}`);

  const context = input.includeContext === false ? {} : loadContext(userId, settings, {});
  const profile = context.profile ?? {};
  const instruction = TASK_INSTRUCTIONS[task] ?? "Complete the requested task accurately and return JSON that matches the schema.";
  const system = `${AI_BEHAVIOR_RULES}\n\nTask: ${task}\n${instruction}\n${settings.ai.integrityMode ? "Integrity mode is ON. Never write graded work. For graded assignments, give hints and feedback only." : ""}${contextBlock({ ...context, noteText: undefined })}\n\nReturn only valid JSON matching this schema:\n${JSON.stringify(schemaDef.schema)}`;
  const userContent = `Task input:\n${JSON.stringify({ ...payload, studentProfile: profile }, null, 2)}`;

  // The mock provider needs the count/title defaults to be deterministic.
  if (provider.name === "mock" && (task === "quiz" || task === "flashcards") && !payload.count) {
    payload.count = task === "quiz" ? 6 : 8;
  }

  let result: T;
  try {
    const messages: AIMessage[] = [
      { role: "system", content: system },
      { role: "user", content: userContent },
    ];
    const options = { schema: schemaDef.schema, schemaName: schemaDef.name, system, task, payload };
    // Grading replies must include a score and feedback. Retry once if a reply is incomplete.
    result = isGradeTask(task)
      ? await gradeWithRetry(task, (validate) => provider.structured<T>(messages, { ...options, validate }))
      : await provider.structured<T>(messages, options);
  } catch (error) {
    const message = (error as Error).message;
    if (isIncompleteGradeMessage(message)) throw new HttpError(502, INCOMPLETE_GRADE_MESSAGE);
    throw new HttpError(502, `The AI provider could not complete that: ${message}`);
  }

  if (!result || typeof result !== "object") throw new HttpError(502, "The AI provider returned an unexpected result. Try again.");
  if (provider.name === "mock" && (result as { error?: string }).error) {
    throw new HttpError(500, (result as unknown as { error: string }).error);
  }
  return { result, provider: provider.name, model: provider.model, mock: provider.name === "mock" };
}

export function aiProviderSummary() {
  const provider = getAIProvider() as ReturnType<typeof getAIProvider> & {
    unavailable?: boolean;
    reason?: string;
    poolInfo?: () => { chatModels: number; visionModels: number; gateways: number };
  };
  const available = !provider.unavailable;
  return {
    name: provider.name,
    model: provider.model,
    mock: provider.name === "mock",
    supportsPhonemes: provider.supportsPhonemes,
    available,
    error: available ? null : provider.reason ?? "The AI provider is not configured.",
    ...(provider.poolInfo ? { pool: provider.poolInfo() } : {}),
  };
}


export { excerptAround };
