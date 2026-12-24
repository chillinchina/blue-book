// Live smoke test for the keyless Free AI provider against a running Blue Book server
// started with no AI keys (AI_PROVIDER unset and no provider keys).
// Run: BASE_URL=http://127.0.0.1:3000 node scripts/qa/smoke-free.mjs
// Optional: OCR_IMAGE=/path/to/image.png to check image OCR with a real request.
// This script makes real requests to the public free gateways, so it uses their rate limits.
import fs from "node:fs";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const OCR_IMAGE = process.env.OCR_IMAGE || "";
let failures = 0;

function check(name, condition, detail) {
  if (condition) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${detail !== undefined ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}` : ""}`);
  }
}

async function api(path, { method = "GET", token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers, body: payload });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

const health = await api("/api/health");
check("health reports free provider live with no key", health.json?.ai?.name === "free" && health.json?.ai?.mock === false && health.json?.ai?.available === true && typeof health.json?.ai?.model === "string" && health.json.ai.model.length > 0 && (health.json?.ai?.pool?.chatModels ?? 0) >= 20, health.json);

const login = await api("/api/auth/login", { method: "POST", body: { email: "demo@bluebook.app", password: "bluebook123" } });
const token = login.json?.token;
check("login works and reports the free provider", login.status === 200 && Boolean(token) && login.json?.provider?.name === "free" && login.json?.provider?.mock === false, login.json);

const chat = await api("/api/ai/chat", { method: "POST", token, body: { mode: "tutor", message: "In one short sentence, why are leaves green?" } });
const reply = typeof chat.json?.reply === "string" ? chat.json.reply.trim() : "";
check("tutor chat returns a live reply from Free AI", chat.status === 200 && chat.json?.provider === "free" && chat.json?.mock === false && reply.length >= 8, chat.json);

const noteText = "Photosynthesis converts light energy into chemical energy in chloroplasts. Chlorophyll absorbs light energy and releases oxygen as a byproduct.";
const cards = await api("/api/ai/task", { method: "POST", token, body: { task: "flashcards", payload: { text: noteText, count: 2 } } });
const cardList = cards.json?.result?.cards;
check(
  "flashcards task returns structured cards from Free AI",
  cards.status === 200 && cards.json?.provider === "free" && cards.json?.mock === false && Array.isArray(cardList) && cardList.length >= 1 && typeof cardList[0]?.front === "string" && cardList[0].front.length > 0 && typeof cardList[0]?.back === "string" && cardList[0].back.length > 0,
  cards.json,
);

const brief = await api("/api/ai/daily-brief", { token });
const briefText = typeof brief.json?.brief === "string" ? brief.json.brief.trim() : "";
check("daily brief is written live by the free provider", brief.status === 200 && brief.json?.provider?.name === "free" && briefText.length >= 20 && !/not available right now/i.test(briefText), brief.json);

const quiz = await api("/api/quizzes/generate", { method: "POST", token, body: { text: noteText, source: "photo", count: 3, difficulty: "easy", title: "Smoke quiz" } });
check(
  "quiz generation returns questions from the free provider and keeps the photo source",
  quiz.status === 201 && quiz.json?.provider === "free" && quiz.json?.mock === false && quiz.json?.questionCount >= 3 && quiz.json?.quiz?.source === "photo" && Boolean(quiz.json?.quiz?.id),
  quiz.json,
);
if (quiz.json?.quiz?.id) {
  const quizId = quiz.json.quiz.id;
  const full = await api(`/api/quizzes/${quizId}`, { token });
  const questions = full.json?.questions ?? [];
  check("generated quiz stores readable questions", full.status === 200 && questions.length >= 3 && questions.every((q) => typeof q.prompt === "string" && q.prompt.length > 5), full.json);
  const open = questions.find((q) => q.type !== "multiple_choice");
  if (open) {
    const answer = await api(`/api/quizzes/${quizId}/answer`, {
      method: "POST",
      token,
      body: {
        questionId: open.id,
        response:
          open.type === "essay"
            ? "Photosynthesis takes place in chloroplasts. Chlorophyll absorbs light energy, oxygen is released as a byproduct, and the Calvin cycle uses carbon dioxide to build glucose."
            : "Carbon dioxide",
      },
    });
    check(
      "open quiz answers are graded live by the free provider",
      answer.status === 200 && answer.json?.provider === "free" && answer.json?.mock === false && typeof answer.json?.feedback === "string" && answer.json.feedback.length > 5,
      answer.json,
    );
  } else {
    console.log("SKIP open-answer grading (the quiz had only multiple-choice questions)");
  }
}

const tts = await api("/api/ai/tts", { method: "POST", token, body: { text: "Hello there, this is Blue Book.", language: "en-US" } });
check("TTS asks the browser to read aloud (Free AI has no speech model)", tts.status === 200 && tts.json?.provider === "free" && tts.json?.browserFallback === true && !tts.json?.audioBase64, tts.json);

if (OCR_IMAGE && fs.existsSync(OCR_IMAGE)) {
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(OCR_IMAGE)], { type: "image/png" }), "ocr.png");
  const ocr = await api("/api/ai/extract-text", { method: "POST", token, form });
  check("image OCR reads the test PNG", ocr.status === 200 && ocr.json?.provider === "free" && /BLUE BOOK 42/i.test(ocr.json?.text ?? ""), ocr.json);
} else {
  console.log("SKIP image OCR (set OCR_IMAGE to a PNG path to include it)");
}

const broken = new FormData();
broken.append("file", new Blob([Buffer.from("not an image")], { type: "image/png" }), "broken.png");
const brokenOcr = await api("/api/ai/extract-text", { method: "POST", token, form: broken });
check("a corrupt image returns a clean error", brokenOcr.status === 502 && typeof brokenOcr.json?.error === "string" && /Could not read that file/i.test(brokenOcr.json.error), brokenOcr.json);
const healthAfter = await api("/api/health");
check("the server stays healthy after a corrupt OCR upload", healthAfter.status === 200 && healthAfter.json?.ok === true, healthAfter.json);

console.log(failures === 0 ? "SUMMARY: ALL PASS" : `SUMMARY: ${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
