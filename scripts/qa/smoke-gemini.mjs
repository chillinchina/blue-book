// End-to-end AI route smoke test against a running Blue Book server configured with
// AI_PROVIDER=gemini GEMINI_API_KEY=fake-key GEMINI_BASE_URL=http://127.0.0.1:4010/v1beta
// and scripts/qa/fake-gemini.mjs running. Uses a seeded DATA_DIR (demo@bluebook.app / bluebook123).
const BASE = process.env.BASE_URL || "http://127.0.0.1:3100";
const FAKE = process.env.FAKE_URL || "http://127.0.0.1:4010";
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

await fetch(`${FAKE}/reset`, { method: "POST" });
const health = await api("/api/health");
check("health reports gemini live", health.json?.ai?.name === "gemini" && health.json?.ai?.mock === false && health.json?.ai?.model === "gemini-3.5-flash-lite", health.json);

const login = await api("/api/auth/login", { method: "POST", body: { email: "demo@bluebook.app", password: "bluebook123" } });
const token = login.json?.token;
check("login works and reports gemini provider", login.status === 200 && Boolean(token) && login.json?.provider?.name === "gemini" && login.json?.provider?.mock === false, login.json);

// Chat + roleplay
const chat = await api("/api/ai/chat", { method: "POST", token, body: { mode: "tutor", message: "Explain photosynthesis simply." } });
check("tutor chat uses Gemini", chat.status === 200 && chat.json?.provider === "gemini" && chat.json?.mock === false && /Fake Gemini reply/.test(chat.json?.reply ?? ""), chat.json);
const roleplay = await api("/api/ai/chat", { method: "POST", token, body: { mode: "roleplay", message: "Hola", payload: { scenario: "ordering food at a cafe", language: "Spanish", level: "beginner", transcript: "" } } });
check("roleplay chat passes scenario to Gemini", roleplay.status === 200 && roleplay.json?.provider === "gemini" && /ordering food at a cafe/.test(roleplay.json?.reply ?? ""), roleplay.json);

// Daily brief
const brief = await api("/api/ai/daily-brief", { token });
check("daily brief uses Gemini", brief.status === 200 && brief.json?.provider?.name === "gemini" && /Fake Gemini reply/.test(brief.json?.brief ?? ""), brief.json?.brief ?? brief.json);

// Structured tasks
const noteText = "Photosynthesis converts light energy into chemical energy in chloroplasts. Chlorophyll absorbs light energy and releases oxygen as a byproduct.";
const ALL_TASKS = [
  ["flashcards", { text: noteText, count: 2 }, (r) => r?.cards?.length === 2],
  ["summary", { text: noteText }, (r) => /Fake Gemini summary/.test(r?.summary ?? "")],
  ["outline", { text: noteText }, (r) => r?.sections?.[0]?.heading === "Photosynthesis"],
  ["concept_map", { text: noteText }, (r) => r?.nodes?.length === 3 && r?.edges?.length === 2],
  ["explain", { passage: noteText }, (r) => /Fake Gemini explanation/.test(r?.explanation ?? "")],
  ["quiz", { text: noteText, count: 3 }, (r) => r?.questions?.length === 3],
  ["study_guide", { text: noteText }, (r) => r?.keyTerms?.length === 1],
  ["homework", { problem: "A ball is thrown upward at 20 m/s. Find the maximum height.", mode: "hint_first", graded: false, hintLevel: 1 }, (r) => Array.isArray(r?.hints) && r.hints.length > 0],
  ["writing_feedback", { text: "This essay is about pollution.", kind: "thesis" }, (r) => Array.isArray(r?.issues) && Array.isArray(r?.questions)],
  ["paraphrase_check", { source: noteText, paraphrase: "Plants turn light into stored energy.", cited: false }, (r) => typeof r?.tooClose === "boolean" && Array.isArray(r?.suggestions)],
  ["email", { kind: "extension", tone: "polite", facts: "Lab report due Friday; ask for two extra days." }, (r) => Boolean(r?.subject) && Boolean(r?.body)],
  ["roleplay_debrief", { scenario: "ordering food", language: "Spanish", level: "beginner", transcript: "Hola, yo quiere un cafe." }, (r) => Array.isArray(r?.strengths) && Array.isArray(r?.corrections)],
  ["interview_turn", { track: "internship", role: "Data Analyst", index: 0, answer: "" }, (r) => Boolean(r?.question) && r?.questionIndex === 0],
  ["resume_feedback", { resume: "BIO101 student. Built a SQL dashboard for a class project.", jobDescription: "Seeking a data analyst intern with SQL skills." }, (r) => typeof r?.score === "number" && Array.isArray(r?.issues)],
  ["cover_letter_feedback", { letter: "Dear Hiring Manager, I am a biology student who built a SQL dashboard.", jobDescription: "Data analyst intern." }, (r) => typeof r?.score === "number" && Array.isArray(r?.issues)],
  ["advisor_questions", { major: "Biology", interests: "ecology", concerns: "graduation timeline" }, (r) => Array.isArray(r?.questions) && r.questions.length === 2],
  ["degree_audit", { text: "BIO101 Intro Biology 4 credits complete. Major requirement satisfied." }, (r) => Array.isArray(r?.requirements) && r.requirements.length === 1],
  ["grade_open", { answer: "Chlorophyll", expected: "Chlorophyll", prompt: "Name the pigment that absorbs light." }, (r) => typeof r?.score === "number" && typeof r?.correct === "boolean"],
  ["essay_grade", { answer: "Chlorophyll captures light energy and converts it to glucose, releasing oxygen.", rubric: [{ criterion: "Light capture", weight: 50 }, { criterion: "Products", weight: 50 }], prompt: "Explain photosynthesis." }, (r) => typeof r?.score === "number" && Array.isArray(r?.rubric)],
  ["similar_problems", { problem: "A ball is thrown upward at 20 m/s. Find the maximum height." }, (r) => r?.problems?.length === 1],
  ["practice_questions", { exam: "GRE", count: 1 }, (r) => r?.questions?.length === 1 && Array.isArray(r.questions[0].options)],
  ["paraphrase", { text: noteText }, (r) => /Plants turn sunlight/.test(r?.paraphrase ?? "")],
];
for (const [task, payload, pick] of ALL_TASKS) {
  const res = await api("/api/ai/task", { method: "POST", token, body: { task, payload } });
  check(`task ${task} uses Gemini`, res.status === 200 && res.json?.provider === "gemini" && res.json?.mock === false && pick(res.json?.result), res.json);
}

// TTS
const tts = await api("/api/ai/tts", { method: "POST", token, body: { text: "Hola, ¿cómo estás?", speed: 0.8 } });
check("TTS returns WAV audio from Gemini", tts.status === 200 && tts.json?.provider === "gemini" && tts.json?.mime === "audio/wav" && tts.json?.browserFallback === false && String(tts.json?.audioBase64).startsWith("UklGR"), { status: tts.status, provider: tts.json?.provider, mime: tts.json?.mime, head: String(tts.json?.audioBase64).slice(0, 8), error: tts.json?.error });

// Speech scoring: the fake transcript starts "Fake Gemini transcript...", so the target words are compared
// against different recognized words and get low word-level scores.
const speechForm = new FormData();
speechForm.append("target", "hola amigo");
speechForm.append("language", "Spanish");
speechForm.append("audio", new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: "audio/webm" }), "speech.webm");
const speech = await api("/api/ai/speech/score", { method: "POST", token, form: speechForm });
check(
  "speech scoring transcribes audio with Gemini",
  speech.status === 200 &&
    speech.json?.provider === "gemini" &&
    typeof speech.json?.score?.overall === "number" &&
    speech.json.score.overall > 0 &&
    speech.json.score.overall < 96 &&
    speech.json?.score?.words?.length === 2 &&
    speech.json?.score?.words?.every((word) => word.score < 96) &&
    speech.json?.score?.providerSupportsPhonemes === false,
  speech.json,
);

// OCR image
const imageForm = new FormData();
imageForm.append("file", new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }), "page.png");
const ocr = await api("/api/ai/extract-text", { method: "POST", token, form: imageForm });
check("image OCR uses Gemini", ocr.status === 200 && ocr.json?.mock === false && ocr.json?.provider === "gemini" && /Fake OCR/.test(ocr.json?.text ?? "") && ocr.json?.mockNotice === null, ocr.json);

// Scanned PDF fallback
const pdfForm = new FormData();
pdfForm.append("file", new Blob([new TextEncoder().encode("%PDF-1.4 fake pdf bytes")], { type: "application/pdf" }), "scan.pdf");
const pdf = await api("/api/ai/extract-text", { method: "POST", token, form: pdfForm });
check("image-only PDF falls back to Gemini document reading", pdf.status === 200 && pdf.json?.mock === false && /Fake OCR/.test(pdf.json?.text ?? ""), pdf.json);

// Notes: semantic search on mock-era vectors triggers re-embed; new note uses Gemini embeddings.
const before = await (await fetch(`${FAKE}/calls`)).json();
const embedBefore = before.kinds.embed ?? 0;
const searchOld = await api("/api/notes/search-semantic?q=photosynthesis%20light", { token });
const afterOld = await (await fetch(`${FAKE}/calls`)).json();
check("seed-era notes are re-embedded and searched with Gemini", searchOld.status === 200 && Array.isArray(searchOld.json?.results) && (afterOld.kinds.embed ?? 0) >= embedBefore + 2, { status: searchOld.status, before: embedBefore, after: afterOld.kinds.embed, body: searchOld.json });

const noteRes = await api("/api/notes", {
  method: "POST",
  token,
  body: { title: "Photosynthesis", contentHtml: "<h1>Photosynthesis</h1><p>Photosynthesis converts light energy into chemical energy in chloroplasts. Chlorophyll absorbs light energy and releases oxygen.</p>" },
});
const noteId = noteRes.json?.note?.id;
check("note created", noteRes.status === 201 && Boolean(noteId), noteRes.json);
const searchNew = await api("/api/notes/search-semantic?q=photosynthesis%20light%20energy", { token });
check("semantic search finds the note with Gemini embeddings", searchNew.status === 200 && (searchNew.json?.results ?? []).some((r) => r.noteId === noteId), searchNew.json);

for (const action of ["summarize", "outline", "concept_map", "explain", "flashcards", "quiz"]) {
  const res = await api(`/api/notes/${noteId}/ai`, { method: "POST", token, body: { action, selection: action === "explain" ? "Chlorophyll absorbs light energy." : undefined, count: action === "quiz" ? 3 : 2 } });
  check(`note AI action ${action} uses Gemini`, res.status === 200 && res.json?.provider === "gemini" && res.json?.mock === false, res.json);
}

// Quiz generate + grading routes (multiple choice is local; short answer uses grade_open; essay uses essay_grade).
const quizGen = await api("/api/quizzes/generate", { method: "POST", token, body: { text: noteText, count: 3, title: "Gemini Quiz" } });
check("quiz generate uses Gemini", quizGen.status === 201 && quizGen.json?.provider === "gemini" && quizGen.json?.mock === false && quizGen.json?.questionCount === 3, quizGen.json);
const quizId = quizGen.json?.quiz?.id;
const quizGet = await api(`/api/quizzes/${quizId}`, { token });
const quizQuestions = quizGet.json?.questions ?? [];
const shortQuestion = quizQuestions.find((q) => q.type === "short_answer");
const essayQuestion = quizQuestions.find((q) => q.type === "essay");
const mcQuestion = quizQuestions.find((q) => q.type === "multiple_choice");
const mcAnswer = await api(`/api/quizzes/${quizId}/answer`, { method: "POST", token, body: { questionId: mcQuestion?.id, response: 0 } });
check("multiple choice answer is graded locally", mcAnswer.status === 200 && mcAnswer.json?.correct === true, mcAnswer.json);
const shortAnswer = await api(`/api/quizzes/${quizId}/answer`, { method: "POST", token, body: { questionId: shortQuestion?.id, response: "Chlorophyll" } });
check("short-answer grading sends grade_open to Gemini", shortAnswer.status === 200 && shortAnswer.json?.provider === "gemini" && shortAnswer.json?.mock === false && /chlorophyll/i.test(shortAnswer.json?.feedback ?? ""), shortAnswer.json);
const essayAnswer = await api(`/api/quizzes/${quizId}/answer`, { method: "POST", token, body: { questionId: essayQuestion?.id, response: "Chlorophyll captures light energy and stores it as glucose, releasing oxygen." } });
check("essay grading sends essay_grade to Gemini", essayAnswer.status === 200 && essayAnswer.json?.provider === "gemini" && essayAnswer.json?.mock === false && Array.isArray(essayAnswer.json?.rubric), essayAnswer.json);

// Deck generation
const deckRes = await api("/api/generate-deck", { method: "POST", token, body: { title: "Gemini Bio Deck", initialText: noteText, count: 2 } });
const deckId = deckRes.json?.deck?.id;
check("generate-deck uses Gemini", deckRes.status === 201 && deckRes.json?.provider === "gemini" && deckRes.json?.mock === false && deckRes.json?.count === 2, deckRes.json);
const addRes = await api(`/api/decks/${deckId}/generate`, { method: "POST", token, body: { text: noteText, count: 2 } });
check("deck generate-more uses Gemini", addRes.status === 201 && addRes.json?.provider === "gemini" && addRes.json?.count === 2, addRes.json);

// Lecture upload: transcription + study guide + deck + quiz pipeline
const lectureForm = new FormData();
lectureForm.append("title", "Photosynthesis Lecture");
lectureForm.append("className", "Biology 101");
lectureForm.append("durationSec", "9");
lectureForm.append("media", new Blob([new Uint8Array([26, 69, 223, 163, 1, 2, 3, 4])], { type: "audio/webm" }), "lecture.webm");
const lectureRes = await api("/api/lectures", { method: "POST", token, form: lectureForm });
const lecture = lectureRes.json?.lecture;
check("lecture upload transcribes with Gemini", lectureRes.status === 201 && /Fake Gemini transcript/.test(lecture?.transcriptText ?? "") && Array.isArray(lecture?.transcript) && lecture.transcript.length === 2, { status: lectureRes.status, keys: lecture ? Object.keys(lecture) : lectureRes.json, transcriptText: lecture?.transcriptText });
check("lecture pipeline builds study guide and quiz with Gemini", Boolean(lecture?.studyGuide) && Boolean(lecture?.quizId || lecture?.quiz), { studyGuide: Boolean(lecture?.studyGuide), quizId: lecture?.quizId, keys: lecture ? Object.keys(lecture) : null });

// Syllabus parsing
const syllabus = await api("/api/calendar/syllabus/parse", { method: "POST", token, body: { text: "Biology 101 syllabus. Grading: Midterm 25%, Final 35%. The midterm exam is on 2026-10-15 and covers weeks 1-6." } });
check("syllabus parse uses Gemini", syllabus.status === 200 && JSON.stringify(syllabus.json).includes("Midterm Exam"), syllabus.json);

// Confirm every call hit the fake Gemini with the configured key and covered every AI capability.
const all = await (await fetch(`${FAKE}/calls`)).json();
check("all Gemini calls carried x-goog-api-key", all.total > 0 && all.calls.every((call) => call.keyPresent && call.keyOk), all.calls.filter((call) => !call.keyOk));
const expected = [
  "chat", "roleplay", "transcribe", "tts", "ocr", "pdf", "embed",
  ...ALL_TASKS.filter(([task]) => task !== "study_guide" && task !== "grade_open" && task !== "essay_grade").map(([task]) => `task:${task}`),
  "task:study_guide", "task:grade_open", "task:essay_grade",
];
for (const kind of expected) {
  check(`Gemini endpoint received: ${kind}`, (all.kinds[kind] ?? 0) > 0, all.kinds);
}
check("audio was sent inline for transcription", all.calls.some((call) => call.kind === "transcribe" && call.hasInlineAudio), all.calls.filter((call) => call.kind === "transcribe"));
console.log(`\nSUMMARY: ${failures === 0 ? "ALL PASS" : `${failures} FAILED`} (${all.total} Gemini calls: ${JSON.stringify(all.kinds)})`);
process.exit(failures === 0 ? 0 : 1);
