// Local fake Gemini API server for QA. Used by scripts/qa/smoke-gemini.mjs and docs.
// Run: node scripts/qa/fake-gemini.mjs   (listens on 127.0.0.1:4010, expects key "fake-key")
import http from "node:http";

const PORT = Number(process.env.FAKE_PORT || 4010);
const calls = [];
const kinds = {};

function wavSilence(ms = 500, rate = 24000) {
  const samples = Math.round((rate * ms) / 1000);
  const data = Buffer.alloc(samples * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function embedText(text, dims) {
  const vector = new Array(dims).fill(0);
  for (const token of text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) {
    let hash = 2166136261;
    for (const ch of token) {
      hash ^= ch.codePointAt(0);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    vector[hash % dims] += 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0)) || 1;
  return vector.map((x) => x / norm);
}

function reply(res, status, json) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(json));
}

const TASK_FIXTURES = {
  flashcards: {
    cards: [
      { type: "basic", front: "What does photosynthesis convert?", back: "Light energy into chemical energy", tags: ["biology"] },
      { type: "cloze", front: "Chlorophyll absorbs {{c1::light}} energy.", back: "light", tags: [] },
    ],
  },
  summary: { summary: "Fake Gemini summary: photosynthesis converts light energy into chemical energy in chloroplasts." },
  outline: { sections: [{ heading: "Photosynthesis", points: ["Chlorophyll captures light.", "Chloroplasts make glucose.", "Oxygen is released."] }] },
  concept_map: {
    nodes: [
      { id: "n1", label: "Light energy", group: 0 },
      { id: "n2", label: "Chlorophyll", group: 1 },
      { id: "n3", label: "Glucose", group: 2 },
    ],
    edges: [
      { source: "n1", target: "n2", label: "absorbed by" },
      { source: "n2", target: "n3", label: "helps produce" },
    ],
  },
  explain: { explanation: "Fake Gemini explanation: plants use light to make sugar in their leaves." },
  study_guide: {
    keyTerms: [{ term: "Photosynthesis", definition: "The process plants use to turn light energy into chemical energy." }],
    examQuestions: [
      { question: "What is photosynthesis?", type: "short_answer", why: "Core definition." },
      { question: "Explain the role of chlorophyll.", type: "essay", why: "Tests mechanism." },
    ],
    summary: "Fake Gemini study guide: photosynthesis captures light with chlorophyll and stores it as glucose, releasing oxygen.",
  },
  quiz: {
    title: "Fake Gemini Quiz",
    questions: [
      {
        type: "multiple_choice",
        prompt: "What does photosynthesis convert light energy into?",
        options: ["Chemical energy", "Sound energy", "Nuclear energy", "Kinetic energy"],
        correctIndex: 0,
        answer: "Chemical energy",
        explanation: "Plants store light energy as chemical energy.",
        optionRationales: ["Correct.", "Plants do not store sound.", "Not nuclear.", "Not kinetic."],
        topic: "Photosynthesis",
        points: 1,
      },
      {
        type: "short_answer",
        prompt: "Name the pigment that absorbs light in plants.",
        answer: "Chlorophyll",
        explanation: "Chlorophyll absorbs light energy.",
        topic: "Photosynthesis",
        points: 2,
      },
      {
        type: "essay",
        prompt: "Explain how photosynthesis changes light energy.",
        answer: "Plants capture light energy with chlorophyll and convert it into chemical energy stored in glucose, releasing oxygen.",
        explanation: "Look for light capture, chemical energy or glucose, and oxygen release.",
        rubric: [
          { criterion: "Mentions light capture", weight: 50, detail: "Chlorophyll absorbs light." },
          { criterion: "Mentions glucose or oxygen", weight: 50, detail: "Products of photosynthesis." },
        ],
        topic: "Photosynthesis",
        points: 5,
      },
    ],
  },
  homework: {
    mode: "hint_first",
    subject: "Physics",
    concept: "Vertical motion under gravity",
    conceptExplanation: "Use the kinematic equations with constant acceleration g.",
    hintLevel: 1,
    hints: ["Find the velocity at the top: it is zero there."],
    hasMoreHints: true,
    steps: [],
    answer: null,
    firstError: "",
    integrityNotice: null,
    similarProblems: [{ problem: "A ball is thrown upward at 15 m/s. Find its maximum height.", hint: "Use v^2 = u^2 + 2as with v = 0." }],
  },
  writing_feedback: {
    summary: "Clear topic, but the thesis needs to be more arguable.",
    strengths: ["Specific opening example."],
    questions: ["What counterargument are you responding to?"],
    issues: [{ excerpt: "This essay is about pollution.", type: "thesis", explanation: "It names a topic but makes no claim.", question: "What exact claim will you defend?" }],
  },
  paraphrase_check: {
    tooClose: false,
    similarity: 22,
    sharedPhrases: ["light energy"],
    citationPresent: false,
    verdict: "Mostly your own wording, but add a citation.",
    suggestions: ["Add an in-text citation after the second sentence."],
  },
  email: {
    subject: "Request for a short extension on the lab report",
    body: "Dear Professor [Name],\n\nI am writing to ask for a short extension on the lab report due [date]. [Add one sentence about the reason.]\n\nThank you,\n[Your name]",
    tips: ["Fill in the bracketed placeholders.", "Send it before the deadline."],
  },
  roleplay_debrief: {
    strengths: ["Polite greeting and clear order."],
    corrections: [{ original: "Yo quiere un cafe", fixed: "Yo quiero un café", why: "Use the first-person form quiero." }],
    usefulPhrases: [{ phrase: "Me gustaría", meaning: "I would like" }],
  },
  interview_turn: {
    question: "Tell me about a time you solved a hard problem.",
    questionIndex: 0,
    done: false,
    feedback: null,
  },
  resume_feedback: {
    score: 72,
    summary: "Strong coursework section; add outcomes to your project bullets.",
    strengths: ["Clear education section."],
    missingKeywords: ["data analysis"],
    issues: ["Add a result or number to the lab project bullet."],
    questions: ["How many students used your dashboard?"],
    tailoringSuggestions: ["Move the SQL project above coursework."],
  },
  cover_letter_feedback: {
    score: 70,
    summary: "Good fit, but the middle paragraph needs one concrete example.",
    strengths: ["Specific opening."],
    issues: ["The second paragraph repeats the resume without an example."],
    questions: ["Which project best shows your data skills?"],
  },
  advisor_questions: {
    questions: ["Which required courses am I missing for my major?", "How do I check my official degree audit before registration?"],
  },
  degree_audit: {
    requirements: [{ name: "Intro Biology", category: "Major", credits: 4, status: "complete", courses: ["BIO101"] }],
    totalCredits: 4,
    warnings: ["Confirm every requirement with the registrar."],
  },
  grade_open: { score: 85, correct: true, feedback: "Good answer: it names chlorophyll, the light-absorbing pigment.", missing: [] },
  essay_grade: {
    score: 80,
    rubric: [
      { criterion: "Mentions light capture", score: 40, feedback: "Clear description of chlorophyll." },
      { criterion: "Mentions glucose or oxygen", score: 40, feedback: "Both products are named." },
    ],
    feedback: "Solid answer with accurate details.",
    strengths: ["Accurate mechanism."],
    improvements: ["Add the role of water."],
  },
  similar_problems: { problems: [{ problem: "A ball is thrown upward at 15 m/s. Find its maximum height.", hint: "Use v^2 = u^2 + 2as with v = 0." }] },
  practice_questions: { questions: [{ prompt: "Which process converts light energy into chemical energy?", options: ["Photosynthesis", "Respiration", "Digestion", "Osmosis"], answer: "Photosynthesis", explanation: "Plants capture light energy during photosynthesis." }] },
  paraphrase: { paraphrase: "Plants turn sunlight into stored chemical energy." },
  syllabus: {
    course: { name: "Biology 101", code: "BIO101", credits: 3 },
    events: [{ title: "Midterm Exam", date: "2026-10-15", type: "exam", weight: 25, effortMinutes: 120, description: "Covers weeks 1-6." }],
    grading: [
      { name: "Midterm", weight: 25 },
      { name: "Final", weight: 35 },
    ],
    warnings: ["Confirm dates with the instructor."],
  },
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/calls") return reply(res, 200, { total: calls.length, kinds, calls });
    if (req.method === "POST" && req.url === "/reset") {
      calls.length = 0;
      for (const key of Object.keys(kinds)) delete kinds[key];
      return reply(res, 200, { ok: true });
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      body = {};
    }
    const path = req.url || "";
    const apiKey = req.headers["x-goog-api-key"];
    const cfg = body.generationConfig || {};
    const sys = (body.systemInstruction?.parts || []).map((p) => p.text || "").join(" ");
    const parts = (body.contents || []).flatMap((c) => c.parts || []);
    const promptText = parts.map((p) => p.text || "").join("\n");
    let kind = "chat";
    if (path.includes(":batchEmbedContents")) kind = "embed";
    else if ((cfg.responseModalities || []).includes("AUDIO")) kind = "tts";
    else if (/Transcribe this recording verbatim/.test(promptText)) kind = "transcribe";
    else if (/Transcribe all readable text/.test(promptText)) kind = parts.some((p) => p.inlineData?.mimeType === "application/pdf") ? "pdf" : "ocr";
    else if (/Task: (\w+)/.test(sys)) kind = `task:${/Task: (\w+)/.exec(sys)[1]}`;
    else if (/language roleplay mode/i.test(sys)) kind = "roleplay";
    calls.push({
      path,
      kind,
      keyPresent: Boolean(apiKey),
      keyOk: apiKey === "fake-key",
      hasInlineAudio: parts.some((p) => /^audio\//.test(p.inlineData?.mimeType || "")),
    });
    kinds[kind] = (kinds[kind] || 0) + 1;
    if (apiKey !== "fake-key") return reply(res, 401, { error: { message: "API key not valid." } });

    if (kind === "embed") {
      const requests = body.requests || [];
      return reply(res, 200, {
        embeddings: requests.map((request) => ({
          values: embedText((request.content?.parts || []).map((p) => p.text || "").join(" "), request.outputDimensionality || 768),
        })),
      });
    }

    const ok = (outParts) => reply(res, 200, { candidates: [{ content: { parts: outParts }, finishReason: "STOP" }] });
    const textOut = (text) => ok([{ text: "internal thinking that must be ignored", thought: true }, { text }]);

    if (kind === "tts") {
      const voiceConfig = cfg.speechConfig?.voiceConfig || {};
      if (!voiceConfig.voice && !voiceConfig.prebuiltVoiceConfig?.voiceName) {
        return reply(res, 400, { error: { message: "Missing voice config." } });
      }
      return ok([{ inlineData: { mimeType: "audio/wav", data: wavSilence(300).toString("base64") } }]);
    }
    if (kind === "transcribe") {
      return textOut(
        JSON.stringify({
          language: "English",
          segments: [
            { start: 0, end: 4.5, speaker: "Instructor", text: "Fake Gemini transcript: photosynthesis converts light energy into chemical energy." },
            { start: 4.5, end: 9, speaker: "Instructor", text: "Chlorophyll absorbs light in chloroplasts." },
          ],
        }),
      );
    }
    if (kind === "ocr" || kind === "pdf") {
      return textOut("Fake OCR: A ball is thrown upward at 20 m/s. Find its maximum height.");
    }
    if (kind.startsWith("task:")) {
      const task = kind.slice(5);
      return textOut(JSON.stringify(TASK_FIXTURES[task] ?? { error: `no fixture for ${task}` }));
    }
    if (kind === "roleplay") {
      const scenario = /Scenario: (.*?)\. Target language/.exec(sys)?.[1] ?? "roleplay";
      return textOut(`¡Hola! Fake Gemini roleplay (${scenario}): ¿Qué quieres pedir?`);
    }
    return textOut("Fake Gemini reply: start with the nearest deadline and review your due cards first.");
  } catch (error) {
    reply(res, 500, { error: { message: String(error?.stack || error) } });
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`fake gemini on ${PORT}`));
