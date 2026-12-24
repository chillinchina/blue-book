// Live browser check for the keyless Free AI provider. Run against a running Blue Book
// server started with no AI keys: BASE_URL=http://127.0.0.1:3000 node scripts/qa/ui-free-check.mjs
// Logs in as the demo user and checks the live features in the browser:
// AI Buddy chat, read-aloud, daily brief, photo-to-quiz (two photos combined + generate + grade),
// photo-to-flashcards (new deck + add-to-deck tab), photo OCR in Homework help, and Settings.
// This script makes real requests to the public free gateways, so it uses their rate limits.
import { chromium } from "@playwright/test";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
let failures = 0;

function check(name, condition, detail) {
  if (condition) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${detail !== undefined ? ` :: ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}` : ""}`);
  }
}

const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: "demo@bluebook.app", password: "bluebook123" }),
}).then((res) => res.json());
check("login reports the free provider", login?.provider?.name === "free" && login?.provider?.mock === false && Boolean(login?.token), login?.provider);

const browser = await chromium.launch();
const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1360, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(20000);
await page.addInitScript(({ token }) => {
  window.localStorage.setItem("bb_token", token);
  // Stand-in for the browser speech voice, so read-aloud can be checked without audio hardware.
  window.__spoken = [];
  try {
    const speech = {
      speak(utterance) {
        window.__spoken.push(String(utterance?.text ?? ""));
        setTimeout(() => {
          try {
            utterance.onend?.();
          } catch {
            // ignore
          }
        }, 30);
      },
      cancel() {},
      pause() {},
      resume() {},
      getVoices() {
        return [];
      },
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: speech });
    if (typeof window.SpeechSynthesisUtterance === "undefined") {
      window.SpeechSynthesisUtterance = class SpeechSynthesisUtterance {
        constructor(text) {
          this.text = text;
        }
      };
    }
  } catch (error) {
    window.__speechStubError = String(error);
  }
}, { token: login.token });

// Render a clean test image with real text, so the OCR check needs no file on disk.
const ocrContext = await browser.newContext({ serviceWorkers: "block", viewport: { width: 760, height: 360 }, deviceScaleFactor: 2 });
const ocrPage = await ocrContext.newPage();
await ocrPage.setContent(
  '<body style="margin:0;background:#ffffff"><div style="padding:26px 32px;font-family:\'DejaVu Sans\',Arial,Helvetica,sans-serif;color:#111"><div style="font-size:56px;font-weight:700;letter-spacing:1px;line-height:1.1">BLUE BOOK 42</div><div style="margin-top:14px;font-size:22px;line-height:1.45">Photosynthesis converts light energy into chemical energy in chloroplasts.<br>Chlorophyll absorbs light energy and releases oxygen as a byproduct.<br>The Calvin cycle uses carbon dioxide to build glucose.</div></div></body>',
);
const ocrPng = await ocrPage.screenshot({ type: "png" });
await ocrPage.setContent(
  '<body style="margin:0;background:#ffffff"><div style="padding:26px 32px;font-family:\'DejaVu Sans\',Arial,Helvetica,sans-serif;color:#111"><div style="font-size:56px;font-weight:700;letter-spacing:1px;line-height:1.1">QUIZ PAGE 7</div><div style="margin-top:14px;font-size:22px;line-height:1.45">Cellular respiration releases energy from glucose in the mitochondria.<br>Cells use ATP made by respiration to power their work.<br>Oxygen is used and carbon dioxide is released.</div></div></body>',
);
const ocrPngTwo = await ocrPage.screenshot({ type: "png" });
await ocrContext.close();

/* --------------------------- AI Buddy: chat --------------------------- */

await page.goto(`${BASE}/ai`, { waitUntil: "domcontentloaded" });
// The page also loads a daily brief; do not wait for it, because free-gateway calls can take many seconds.
await page.locator("textarea").first().waitFor({ timeout: 20000 });
await page.getByText("Free AI (no key) · auto").first().waitFor({ timeout: 20000 });
const before = await page.locator("body").innerText();
check("AI Buddy shows the Free AI provider badge", before.includes("Free AI (no key) · auto"), before.slice(0, 300));

const input = page.locator("textarea").first();
await input.fill("In one short sentence, why is the sky blue?");
const chatResponse = page.waitForResponse((res) => res.url().endsWith("/api/ai/chat") && res.request().method() === "POST", { timeout: 120000 });
await page.getByRole("button", { name: "Send message" }).click();
const response = await chatResponse;
let chat = {};
try {
  chat = await response.json();
} catch {
  chat = {};
}
const reply = typeof chat.reply === "string" ? chat.reply.trim() : "";
check("AI Buddy chat got a live reply from the free provider", response.status() === 200 && chat.provider === "free" && chat.mock === false && reply.length >= 10, chat);

await page.getByRole("button", { name: "Listen" }).last().waitFor({ timeout: 15000 });
const after = await page.locator("body").innerText();
check("the live reply is rendered in the chat", after.includes("Listen") && after.length > before.length && !/AI request failed|could not reach/i.test(after), after.slice(-400));
await page.screenshot({ path: "/tmp/free-ai.png", fullPage: false });

/* -------------------------- AI Buddy: read-aloud ---------------------- */

const ttsResponse = page.waitForResponse((res) => res.url().endsWith("/api/ai/tts") && res.request().method() === "POST", { timeout: 60000 });
await page.getByRole("button", { name: "Listen" }).last().click();
const ttsRes = await ttsResponse;
let tts = {};
try {
  tts = await ttsRes.json();
} catch {
  tts = {};
}
check("read-aloud calls the TTS route and gets the browser-voice fallback", ttsRes.status() === 200 && tts.provider === "free" && tts.browserFallback === true, tts);
try {
  await page.waitForFunction(() => Array.isArray(window.__spoken) && window.__spoken.length > 0, null, { timeout: 10000 });
} catch {
  // checked below
}
const spoken = await page.evaluate(() => ({ words: window.__spoken || [], stubError: window.__speechStubError || null }));
check("read-aloud hands the reply text to the browser speech voice", spoken.words.length > 0 && spoken.words[0].length >= 10, { words: spoken.words.slice(0, 1), stubError: spoken.stubError });

/* ----------------------------- Daily brief ---------------------------- */

const briefResponse = page.waitForResponse((res) => res.url().endsWith("/api/ai/daily-brief") && res.request().method() === "GET", { timeout: 120000 });
await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
const briefRes = await briefResponse;
let brief = {};
try {
  brief = await briefRes.json();
} catch {
  brief = {};
}
const briefText = typeof brief.brief === "string" ? brief.brief.trim() : "";
let shownBrief = "";
try {
  await page.locator(".daily-brief").first().waitFor({ timeout: 20000 });
  shownBrief = (await page.locator(".daily-brief").first().innerText()).trim();
} catch {
  shownBrief = "";
}
check(
  "Home daily brief is written live by the free provider",
  briefRes.status() === 200 && brief.provider?.name === "free" && briefText.length >= 20 && shownBrief.length >= 20 && !/not available right now/i.test(shownBrief),
  { status: briefRes.status(), brief: briefText.slice(0, 200), shown: shownBrief.slice(0, 200) },
);
await page.screenshot({ path: "/tmp/free-home.png", fullPage: false });

/* ------------------- Quiz from a photo: upload + generate ------------- */

await page.goto(`${BASE}/quizzes?new=1`, { waitUntil: "domcontentloaded" });
const quizDialog = page.locator('[role="dialog"]');
await quizDialog.locator("#quiz-text").waitFor({ timeout: 20000 });
await quizDialog.getByRole("button", { name: /^Photos/ }).click();
await quizDialog.locator("#quiz-photo-text").waitFor({ timeout: 15000 });
const quizUploadButton = quizDialog.getByRole("button", { name: "Upload photos", exact: true });
const quizFileInput = quizDialog.locator('input[type="file"]');
const quizInputMultiple = await quizFileInput.evaluate((el) => Boolean(el.multiple)).catch(() => false);
check("the quiz generator offers a photo source that accepts several photos at once", (await quizUploadButton.count()) === 1 && quizInputMultiple, (await quizDialog.innerText()).slice(0, 240));
const quizOcrResults = [];
const onQuizOcrResponse = async (res) => {
  if (res.url().endsWith("/api/ai/extract-text") && res.request().method() === "POST") {
    let body = {};
    try {
      body = await res.json();
    } catch {
      body = {};
    }
    quizOcrResults.push({ status: res.status(), body });
  }
};
page.on("response", onQuizOcrResponse);
await quizFileInput.setInputFiles([
  { name: "ocr-1.png", mimeType: "image/png", buffer: ocrPng },
  { name: "ocr-2.png", mimeType: "image/png", buffer: ocrPngTwo },
]);
await page.waitForFunction(() => {
  const value = document.querySelector("#quiz-photo-text")?.value || "";
  return /BLUE\s*BOOK\s*42/i.test(value) && /QUIZ\s*PAGE\s*7/i.test(value);
}, null, { timeout: 240000 }).catch(() => {});
for (let waited = 0; waited < 50 && quizOcrResults.length < 2; waited += 1) await page.waitForTimeout(100);
page.off("response", onQuizOcrResponse);
const [firstOcr, secondOcr] = quizOcrResults;
const quizOcrTextOne = typeof firstOcr?.body?.text === "string" ? firstOcr.body.text : "";
const quizOcrTextTwo = typeof secondOcr?.body?.text === "string" ? secondOcr.body.text : "";
check(
  "the quiz generator reads both photos with the free provider",
  quizOcrResults.length === 2 && firstOcr?.status === 200 && secondOcr?.status === 200 && firstOcr?.body?.mock === false && secondOcr?.body?.mock === false && /BLUE\s*BOOK\s*42/i.test(quizOcrTextOne) && /Photosynthesis/i.test(quizOcrTextOne) && /QUIZ\s*PAGE\s*7/i.test(quizOcrTextTwo) && /respiration/i.test(quizOcrTextTwo),
  quizOcrResults.map((item) => ({ status: item.status, body: JSON.stringify(item.body).slice(0, 200) })),
);
const quizPhotoText = await quizDialog.locator("#quiz-photo-text").inputValue().catch(() => "");
const quizDialogAfterOcr = await quizDialog.innerText();
const firstPhotoIndex = quizPhotoText.search(/BLUE\s*BOOK\s*42/i);
const secondPhotoIndex = quizPhotoText.search(/QUIZ\s*PAGE\s*7/i);
check(
  "the text from both photos lands in the quiz generator box combined",
  firstPhotoIndex >= 0 && secondPhotoIndex > firstPhotoIndex && quizPhotoText.includes("\n\n") && quizPhotoText.trim().length >= 80 && /Text was pulled from 2 photos/i.test(quizDialogAfterOcr),
  { text: quizPhotoText.slice(0, 240), note: quizDialogAfterOcr.slice(0, 200) },
);
await quizDialog.locator("#quiz-count").selectOption("3");
const generateResponse = page.waitForResponse((res) => res.url().endsWith("/api/quizzes/generate") && res.request().method() === "POST", { timeout: 180000 });
await quizDialog.getByRole("button", { name: "Generate quiz", exact: true }).click();
const genRes = await generateResponse;
let generated = {};
try {
  generated = await genRes.json();
} catch {
  generated = {};
}
const questionTotal = Number(generated.questionCount ?? 0);
check(
  "a quiz is generated from the photo text and saved as a photo quiz",
  genRes.status() === 201 && generated.provider === "free" && generated.mock === false && generated.quiz?.source === "photo" && questionTotal >= 3 && Boolean(generated.quiz?.id),
  { status: genRes.status(), body: JSON.stringify(generated).slice(0, 300) },
);

let answered = 0;
let liveGraded = 0;
let quizGradeError = "";
if (genRes.status() === 201 && generated.quiz?.id) {
  await page.getByText("Your quiz is ready").first().waitFor({ timeout: 20000 });
  await page.locator('[role="dialog"]').getByRole("button", { name: "Start quiz", exact: true }).click();
  await page.waitForURL(/\/quizzes\/[^/]+$/, { timeout: 15000 });
  await page.getByRole("button", { name: /^(Start quiz|Start a new attempt)$/ }).first().click();
  for (let index = 0; index < questionTotal; index += 1) {
    await page.getByRole("button", { name: "Check answer", exact: true }).waitFor({ timeout: 20000 });
    const heading = (await page.locator("#question-heading").innerText()).trim();
    const shortBox = page.locator("#short-answer");
    const essayBox = page.locator("#essay-answer");
    const isOpen = (await shortBox.count()) > 0 || (await essayBox.count()) > 0;
    const answerResponse = isOpen
      ? page.waitForResponse((res) => /\/api\/quizzes\/[^/]+\/answer$/.test(res.url()) && res.request().method() === "POST", { timeout: 120000 }).catch(() => null)
      : null;
    if ((await shortBox.count()) > 0) {
      await shortBox.fill("Chloroplasts use chlorophyll to absorb light energy, oxygen is released as a byproduct, and the Calvin cycle uses carbon dioxide to build glucose.");
    } else if ((await essayBox.count()) > 0) {
      await essayBox.fill("Photosynthesis takes place in chloroplasts, where chlorophyll absorbs light energy. Oxygen is released as a byproduct, and the Calvin cycle uses carbon dioxide to build glucose. Together these steps turn light energy into chemical energy.");
    } else {
      await page.getByRole("radio").first().click();
    }
    await page.getByRole("button", { name: "Check answer", exact: true }).click();
    let gradeFailed = false;
    if (answerResponse) {
      const answerRes = await answerResponse;
      let answer = {};
      try {
        answer = answerRes ? await answerRes.json() : {};
      } catch {
        answer = {};
      }
      const completeGrade =
        answerRes?.status() === 200 &&
        answer.provider === "free" &&
        typeof answer.feedback === "string" &&
        answer.feedback.trim().length > 5 &&
        typeof answer.score === "number" &&
        Number.isFinite(answer.score) &&
        typeof answer.correct === "boolean";
      if (completeGrade) {
        liveGraded += 1;
      } else {
        gradeFailed = true;
        const alertText = await page.getByRole("alert").first().innerText({ timeout: 3000 }).catch(() => "");
        quizGradeError = JSON.stringify({ status: answerRes?.status(), answer, alertText }).slice(0, 300);
      }
    }
    if (gradeFailed) break;
    try {
      await page.getByText(/^(Correct\.|Not quite\.|Good answer|Not there yet)/).first().waitFor({ timeout: 30000 });
      answered += 1;
    } catch {
      quizGradeError = `no feedback text for question ${index + 1}`;
      break;
    }
    if (index === 0) await page.screenshot({ path: "/tmp/free-quiz.png", fullPage: false });
    if (index + 1 < questionTotal) {
      await page.locator(`button[aria-label^="Question ${index + 2}:"]:visible`).first().click();
      await page.waitForFunction((previous) => {
        const node = document.querySelector("#question-heading");
        return Boolean(node) && node.textContent.trim() !== previous;
      }, heading, { timeout: 15000 }).catch(() => {});
    }
  }
}
check("quiz questions can be answered in the browser and show feedback", answered === questionTotal && questionTotal >= 3, { answered, questionTotal, error: quizGradeError });
if (liveGraded > 0 || quizGradeError) {
  check("open quiz answers are graded live by the free provider", liveGraded > 0 && !quizGradeError, { liveGraded, error: quizGradeError });
} else {
  console.log("SKIP open-answer live grading check (quiz had only multiple-choice questions)");
}

/* ----------------------- Flashcards from a photo ---------------------- */

await page.goto(`${BASE}/flashcards?new=1`, { waitUntil: "domcontentloaded" });
const deckDialog = page.locator('[role="dialog"]');
await deckDialog.locator("#gen-title").waitFor({ timeout: 20000 });
const deckTitle = `QA photo deck ${Date.now()}`;
await deckDialog.locator("#gen-title").fill(deckTitle);
const deckUploadButton = deckDialog.getByRole("button", { name: "Upload photos", exact: true });
const deckInputMultiple = await deckDialog.locator('input[type="file"]').evaluate((el) => Boolean(el.multiple)).catch(() => false);
check(
  "the flashcard generator offers a photo upload that accepts several photos at once",
  /Generate cards from text or photos/i.test(await deckDialog.innerText()) && (await deckUploadButton.count()) === 1 && deckInputMultiple,
  (await deckDialog.innerText()).slice(0, 240),
);
const deckOcrWait = page.waitForResponse((res) => res.url().endsWith("/api/ai/extract-text") && res.request().method() === "POST", { timeout: 120000 });
await deckDialog.locator('input[type="file"]').setInputFiles({ name: "ocr.png", mimeType: "image/png", buffer: ocrPng });
const deckOcrRes = await deckOcrWait;
let deckOcr = {};
try {
  deckOcr = await deckOcrRes.json();
} catch {
  deckOcr = {};
}
check(
  "the flashcard generator reads a photo into text",
  deckOcrRes.status() === 200 && deckOcr.mock === false && /BLUE\s*BOOK\s*42/i.test(String(deckOcr.text || "")) && String(deckOcr.text || "").trim().length >= 30,
  { status: deckOcrRes.status(), body: JSON.stringify(deckOcr).slice(0, 300) },
);
await page.waitForFunction(() => (document.querySelector("#gen-text")?.value || "").trim().length >= 30, null, { timeout: 20000 }).catch(() => {});
const deckSourceText = await deckDialog.locator("#gen-text").inputValue().catch(() => "");
const deckDialogAfterOcr = await deckDialog.innerText();
check(
  "the text from the photo lands in the flashcard generator",
  /BLUE\s*BOOK\s*42/i.test(deckSourceText) && deckSourceText.trim().length >= 30 && /Text was pulled from your photo/i.test(deckDialogAfterOcr),
  { text: deckSourceText.slice(0, 160) },
);
await deckDialog.locator("#gen-count").selectOption("4");
const deckGenerateWait = page.waitForResponse((res) => res.url().endsWith("/api/generate-deck") && res.request().method() === "POST", { timeout: 180000 });
await deckDialog.getByRole("button", { name: "Make my deck", exact: true }).click();
const deckGenRes = await deckGenerateWait;
let deckGenerated = {};
try {
  deckGenerated = await deckGenRes.json();
} catch {
  deckGenerated = {};
}
const deckCardCount = Number(deckGenerated.count ?? deckGenerated.cards?.length ?? 0);
check(
  "a flashcard deck is generated from the photo text",
  deckGenRes.status() === 201 && deckGenerated.provider === "free" && deckGenerated.mock === false && deckCardCount >= 4 && Boolean(deckGenerated.deck?.id),
  { status: deckGenRes.status(), body: JSON.stringify(deckGenerated).slice(0, 300) },
);
let deckPageReady = false;
let deckPageText = "";
try {
  await page.waitForURL(/\/flashcards\/deck_/, { timeout: 20000 });
  await page.waitForFunction((title) => document.body.innerText.includes(title), deckTitle, { timeout: 20000 }).catch(() => {});
  deckPageText = await page.locator("body").innerText();
  deckPageReady = Boolean(deckGenerated.deck?.id) && page.url().includes(`/flashcards/${deckGenerated.deck.id}`) && deckPageText.includes(deckTitle);
} catch {
  deckPageReady = false;
}
check("the new photo deck opens with its cards", deckPageReady, { url: page.url(), body: deckPageText.slice(0, 200) });
await page.screenshot({ path: "/tmp/free-photo-deck.png", fullPage: false });

// Add-to-deck generator: the Photos tab uses the same upload control.
let addPhotoTabReady = false;
try {
  await page.getByRole("button", { name: "Generate cards", exact: true }).first().click();
  const addDialog = page.locator('[role="dialog"]');
  await addDialog.getByRole("tab", { name: "Photos", exact: true }).click();
  await addDialog.locator("#gen-cards-photo-text").waitFor({ timeout: 10000 });
  addPhotoTabReady =
    (await addDialog.locator("#gen-cards-photo-text").count()) === 1 &&
    (await addDialog.getByRole("button", { name: "Upload photos", exact: true }).count()) === 1;
  await addDialog.getByRole("button", { name: "Close dialog" }).click();
} catch {
  addPhotoTabReady = false;
}
check("the add-to-deck generator has a Photos tab with an upload button and text box", addPhotoTabReady);

/* ------------------------------ Photo OCR ----------------------------- */

await page.goto(`${BASE}/homework`, { waitUntil: "domcontentloaded" });
await page.locator("#hw-problem").waitFor({ timeout: 20000 });
const ocrResponse = page.waitForResponse((res) => res.url().endsWith("/api/ai/extract-text") && res.request().method() === "POST", { timeout: 90000 });
await page.locator('input[type="file"]').setInputFiles({ name: "ocr.png", mimeType: "image/png", buffer: ocrPng });
const ocrRes = await ocrResponse;
let ocr = {};
try {
  ocr = await ocrRes.json();
} catch {
  ocr = {};
}
const ocrText = typeof ocr.text === "string" ? ocr.text : "";
check("photo OCR reads the test image with the free provider", ocrRes.status() === 200 && ocr.provider === "free" && ocr.mock === false && /BLUE\s*BOOK\s*42/i.test(ocrText), { status: ocrRes.status(), body: JSON.stringify(ocr).slice(0, 300) });
await page.waitForFunction(() => /BLUE\s*BOOK\s*42/i.test(document.querySelector("#hw-problem")?.value || ""), null, { timeout: 15000 }).catch(() => {});
const ocrValue = await page.locator("#hw-problem").inputValue().catch(() => "");
const homeworkText = await page.locator("body").innerText();
check("the OCR text lands in the problem box", /BLUE\s*BOOK\s*42/i.test(ocrValue), { value: ocrValue.slice(0, 120) });
check("the OCR note tells the user to check the text", /Text was pulled from your file/i.test(homeworkText), homeworkText.slice(0, 200));
await page.screenshot({ path: "/tmp/free-ocr.png", fullPage: false });

/* ------------------------------ Settings ------------------------------ */

await page.goto(`${BASE}/settings?tab=ai`, { waitUntil: "domcontentloaded" });
await page.getByText("Free.ai's free Qwen engine").first().waitFor({ timeout: 20000 });
const settings = await page.locator("body").innerText();
check("Settings shows Free AI as the active provider", settings.includes("Free AI (no key)") && /active ai provider/i.test(settings), settings.slice(0, 400));
check("Settings explains the free keyless gateways", settings.includes("Free.ai") && settings.includes("Kilo AI Gateway") && settings.includes("rate limits") && !settings.includes("NVIDIA Nemotron models. They have"), settings.slice(-1200));
await page.screenshot({ path: "/tmp/free-settings.png", fullPage: false });

await browser.close();
console.log(failures === 0 ? "SUMMARY: ALL PASS" : `SUMMARY: ${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
