// Local fake NVIDIA NIM server for QA. Used by scripts/qa/smoke-nvidia.mjs and docs.
// Run: node scripts/qa/fake-nvidia.mjs   (listens on 127.0.0.1:4011, expects key "fake-key")
import http from "node:http";

const PORT = Number(process.env.FAKE_PORT || 4011);
const calls = [];
const kinds = {};
const THINK_OPEN = "\u003cthink\u003e";
const THINK_CLOSE = "\u003c/think\u003e";

function wavSilence(ms = 300, rate = 22050) {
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

function field(raw, name) {
  const match = new RegExp(`name="${name}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`).exec(raw);
  return match ? match[1] : null;
}

const TASK_FIXTURES = {
  flashcards: {
    cards: [
      { type: "basic", front: "What does photosynthesis convert?", back: "Light energy into chemical energy", tags: ["biology"] },
      { type: "cloze", front: "Chlorophyll absorbs {{c1::light}} energy.", back: "light", tags: [] },
    ],
  },
  summary: { summary: "Fake NVIDIA summary: photosynthesis converts light energy into chemical energy in chloroplasts." },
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
  explain: { explanation: "Fake NVIDIA explanation: plants use light to make sugar in their leaves." },
  study_guide: {
    keyTerms: [{ term: "Photosynthesis", definition: "The process plants use to turn light energy into chemical energy." }],
    examQuestions: [
      { question: "What is photosynthesis?", type: "short_answer", why: "Core definition." },
      { question: "Explain the role of chlorophyll.", type: "essay", why: "Tests mechanism." },
    ],
    summary: "Fake NVIDIA study guide: photosynthesis captures light with chlorophyll and stores it as glucose, releasing oxygen.",
  },
  quiz: {
    title: "Fake NVIDIA Quiz",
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
    const rawBuffer = Buffer.concat(chunks);
    const raw = rawBuffer.toString("utf8");
    const path = req.url || "";
    const keyPresent = Boolean(req.headers.authorization);
    const keyOk = req.headers.authorization === "Bearer fake-key";
    const record = (kind, extra = {}) => {
      calls.push({ path, kind, keyPresent, keyOk, ...extra });
      kinds[kind] = (kinds[kind] || 0) + 1;
    };

    // Hosted Magpie TTS: multipart form data, WAV response.
    if (path === "/v1/audio/synthesize") {
      const text = field(raw, "text") ?? "";
      const sampleRate = Number(field(raw, "sample_rate_hz") || 22050);
      record("tts", {
        keyPresent,
        keyOk,
        chars: text.length,
        language: field(raw, "language"),
        voice: field(raw, "voice"),
        encoding: field(raw, "encoding"),
        sampleRate,
      });
      if (!keyOk) return reply(res, 401, { error: { message: "Invalid API key" } });
      if (!text) return reply(res, 400, { error: { message: "Missing text" } });
      if (text.length > 2000) return reply(res, 400, { error: { message: "text exceeds 2000 characters" } });
      const wav = wavSilence(Math.min(400, 40 + text.length), sampleRate);
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wav.length });
      return res.end(wav);
    }

    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      body = {};
    }

    if (path === "/v1/embeddings") {
      const input = Array.isArray(body.input) ? body.input : [body.input];
      const dims = Number(body.dimensions) || 4096;
      record("embed", {
        keyPresent,
        keyOk,
        inputType: body.input_type ?? null,
        dimensions: dims,
        model: body.model ?? null,
        count: input.length,
      });
      if (!keyOk) return reply(res, 401, { error: { message: "Invalid API key" } });
      if (!body.input_type) return reply(res, 422, { error: { message: "input_type is required" } });
      const data = input.map((text, index) => ({ object: "embedding", index, embedding: embedText(String(text), dims) })).reverse();
      return reply(res, 200, { object: "list", data, model: body.model });
    }

    if (path === "/v1/chat/completions") {
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const parts = messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []));
      const system = messages
        .filter((message) => message.role === "system")
        .map((message) => String(message.content || ""))
        .join("\n");
      let kind = "chat";
      if (parts.some((part) => part.type === "audio_url")) kind = "transcribe";
      else if (parts.some((part) => part.type === "image_url")) kind = "ocr";
      else if (/Task: (\w+)/.test(system)) kind = `task:${/Task: (\w+)/.exec(system)[1]}`;
      else if (/language roleplay mode/i.test(system)) kind = "roleplay";
      record(kind, {
        keyPresent,
        keyOk,
        model: body.model ?? null,
        hasAudio: parts.some((part) => part.type === "audio_url"),
        hasImage: parts.some((part) => part.type === "image_url"),
        thinkingDisabled: body.chat_template_kwargs?.enable_thinking === false,
        jsonMode: body.response_format?.type === "json_object",
      });
      if (!keyOk) return reply(res, 401, { error: { message: "Invalid API key" } });
      if (!body.model) return reply(res, 400, { error: { message: "model is required" } });
      const ok = (content, extra = {}) =>
        reply(res, 200, {
          id: "fake-completion",
          object: "chat.completion",
          model: body.model,
          choices: [{ index: 0, message: { role: "assistant", content, ...extra }, finish_reason: "stop" }],
        });
      const withThinking = (text) => `${THINK_OPEN}\nLet me think about this task.${THINK_CLOSE}\n${text}`;
      if (kind === "transcribe") {
        return ok(
          JSON.stringify({
            language: "English",
            segments: [
              { start: 0, end: 4.5, speaker: "Instructor", text: "Fake NVIDIA transcript: photosynthesis converts light energy into chemical energy." },
              { start: 4.5, end: 9, speaker: "Instructor", text: "Chlorophyll absorbs light in chloroplasts." },
            ],
          }),
        );
      }
      if (kind === "ocr") return ok(withThinking("Fake OCR: A ball is thrown upward at 20 m/s. Find its maximum height."));
      if (kind.startsWith("task:")) {
        const task = kind.slice(5);
        return ok(withThinking(JSON.stringify(TASK_FIXTURES[task] ?? { error: `no fixture for ${task}` })));
      }
      if (kind === "roleplay") {
        const scenario = /Scenario: (.*?)\. Target language/.exec(system)?.[1] ?? "roleplay";
        return ok(`¡Hola! Fake NVIDIA roleplay (${scenario}): ¿Qué quieres pedir?`, { reasoning_content: "hidden reasoning that must be ignored" });
      }
      return ok("Fake NVIDIA reply: start with the nearest deadline and review your due cards first.", { reasoning_content: "hidden reasoning" });
    }

    return reply(res, 404, { error: { message: `Unknown path ${path}` } });
  } catch (error) {
    reply(res, 500, { error: { message: String(error?.stack || error) } });
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`fake nvidia on ${PORT}`));
