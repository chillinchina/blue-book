import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import crypto from "node:crypto";

/**
 * E2E coverage for the ten additions: password reset and email verification, push controls,
 * offline study and sync, scanned PDF OCR, recorded WAV upload, phone-size layout, note
 * history, .ics calendar import, timed exam, and AI usage meter.
 * Runs against the seeded mock server; every test registers its own account.
 */

const PASSWORD = "BluebookPass123!";
const NEW_PASSWORD = "NewBluebookPass456!";

interface Account {
  email: string;
  token: string;
  devVerifyLink?: string;
  userId: string;
}

async function newAccount(request: APIRequestContext, withSample = true): Promise<Account> {
  const email = `e2e-${Date.now()}-${crypto.randomBytes(3).toString("hex")}@example.com`;
  const res = await request.post("/api/auth/register", {
    data: { email, password: PASSWORD, displayName: "E2E Student", withSample },
  });
  expect(res.status(), await res.text()).toBe(201);
  const body = await res.json();
  return { email, token: body.token, devVerifyLink: body.devVerifyLink, userId: body.user.id };
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

async function getJson(request: APIRequestContext, token: string, path: string): Promise<any> {
  const res = await request.get(path, { headers: auth(token) });
  expect(res.ok(), `${path} -> ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

async function postJson(request: APIRequestContext, token: string, path: string, data: unknown): Promise<any> {
  const res = await request.post(path, { headers: auth(token), data });
  expect(res.ok(), `${path} -> ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

async function openWithToken(browser: Browser, token: string, options: Parameters<Browser["newContext"]>[0] = {}): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext(options);
  await context.addInitScript((value) => {
    try { window.localStorage.setItem("bb_token", value); } catch { /* ignore */ }
  }, token);
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Home", exact: true })).toBeVisible({ timeout: 30_000 });
  return { page, close: () => context.close() };
}

/** Build a small multi-page PDF with real page objects so pdf.js can render each page to a canvas. */
function buildPdf(pageCount: number): Buffer {
  const objects: string[] = [];
  const pageIds = Array.from({ length: pageCount }, (_, index) => 4 + index * 2);
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  for (let index = 0; index < pageCount; index += 1) {
    const pageId = pageIds[index];
    const stream = `BT /F1 24 Tf 72 700 Td (Scanned study notes page ${index + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId + 1} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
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
  return Buffer.from(pdf, "latin1");
}

/* --------------------- Auth, verification, reset --------------------- */

test("email verification, password reset, AI usage meter, and push controls", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  expect(account.devVerifyLink).toContain("/verify-email?token=");

  const first = await openWithToken(browser, account.token);
  const page = first.page;

  // Email verification card in Settings → Privacy & data.
  await page.goto("/settings?tab=privacy");
  await expect(page.getByRole("heading", { name: "Email address" })).toBeVisible();
  await expect(page.getByText("Not verified yet")).toBeVisible();
  await page.getByRole("button", { name: "Resend verification email" }).click();
  const verifyLink = page.getByRole("link", { name: "Open verification link" });
  await expect(verifyLink).toBeVisible({ timeout: 15_000 });
  await verifyLink.click();
  await expect(page.getByRole("heading", { name: "Email verified." })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(new RegExp(account.email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).first()).toBeVisible();
  await page.goto("/settings?tab=privacy");
  await expect(page.getByText("Verified", { exact: true })).toBeVisible({ timeout: 15_000 });

  // AI usage meter and daily counter.
  const before = await getJson(request, account.token, "/api/ai/usage");
  await page.goto("/settings?tab=ai");
  await expect(page.getByRole("heading", { name: "Daily AI use" })).toBeVisible();
  const meter = page.getByRole("progressbar", { name: /AI requests used today/ });
  await expect(meter).toBeVisible();
  expect(Number(await meter.getAttribute("aria-valuenow"))).toBe(before.usage.used);
  await postJson(request, account.token, "/api/ai/chat", { mode: "tutor", message: "Explain one idea about mitosis.", saveHistory: false });
  const after = await getJson(request, account.token, "/api/ai/usage");
  expect(after.usage.used).toBe(before.usage.used + 1);
  expect(after.usage.byTask.chat).toBeGreaterThanOrEqual(1);
  await page.getByRole("button", { name: "Refresh AI usage" }).click();
  await expect.poll(async () => Number(await meter.getAttribute("aria-valuenow"))).toBe(after.usage.used);

  // Push reminder controls and VAPID key.
  await page.goto("/settings?tab=notifications");
  await expect(page.getByRole("heading", { name: "Push reminders when the app is closed" })).toBeVisible();
  await expect(page.getByRole("switch", { name: /Send push reminders when Blue Book is closed|Push reminders are on for this device|Push not supported in this browser|Blocked in browser settings/ })).toBeVisible();
  const key = await getJson(request, account.token, "/api/push/key");
  expect(key.publicKey.length).toBeGreaterThan(80);
  const pushTest = await request.post("/api/push/test", { headers: auth(account.token), data: {} });
  expect(pushTest.status()).toBe(400);
  await first.close();

  // Forgot password → development reset link → new password → sign in.
  const second = await browser.newContext();
  const authPage = await second.newPage();
  await authPage.goto("/");
  await authPage.getByRole("button", { name: "Forgot password?" }).click();
  await authPage.locator("#forgot-email").fill(account.email);
  await authPage.getByRole("button", { name: "Send reset link" }).click();
  const resetLink = authPage.getByRole("link", { name: "Open reset link" });
  await expect(resetLink).toBeVisible({ timeout: 15_000 });
  await resetLink.click();
  await expect(authPage).toHaveURL(/\/reset-password\?token=/);
  await authPage.locator("#reset-password").fill(NEW_PASSWORD);
  await authPage.locator("#reset-confirm").fill(NEW_PASSWORD);
  await authPage.getByRole("button", { name: "Change my password" }).click();
  await expect(authPage.getByText(/Your password was changed/)).toBeVisible({ timeout: 15_000 });
  await authPage.getByRole("link", { name: "Go to sign in" }).click();
  await authPage.locator("#email").fill(account.email);
  await authPage.locator("#password").fill(NEW_PASSWORD);
  await authPage.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(authPage.getByRole("link", { name: "Home", exact: true })).toBeVisible({ timeout: 25_000 });
  await second.close();
});

/* -------------------------- Note version history --------------------- */

test("note history saves earlier versions and restores them", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  const created = await postJson(request, account.token, "/api/notes", {
    title: "History Note",
    contentHtml: "<p>First version words here.</p>",
    template: "blank",
  });
  const noteId = created.note.id;
  const { page, close } = await openWithToken(browser, account.token);

  await page.goto(`/notes/${noteId}`);
  const editor = page.locator(".ProseMirror");
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("Second version content for history.");
  await expect(page.getByText(/^Saved\b/).first()).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Version history" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Version history" })).toBeVisible();
  await expect(dialog.getByText("Before an edit").first()).toBeVisible();
  await expect(dialog.getByText(/First version words here/).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Restore" }).first().click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(editor).toContainText("First version words here");
  await expect(editor).not.toContainText("Second version content");

  await page.getByRole("button", { name: "Version history" }).click();
  await expect(page.getByRole("dialog").getByText("Before a restore").first()).toBeVisible();
  await expect(page.getByRole("dialog").getByText(/Second version content/).first()).toBeVisible();
  await close();
});

/* --------------------------- School calendar .ics -------------------- */

test(".ics school calendar imports deadlines and study blocks", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  const { page, close } = await openWithToken(browser, account.token);

  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//E2E School//Canvas//EN",
    "BEGIN:VEVENT",
    "UID:e2e-problem-set",
    "SUMMARY:Problem Set 4",
    "DTSTART:20270310T235900Z",
    "DESCRIPTION:<p>Submit chapter 4</p>",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:e2e-final-exam",
    "SUMMARY:Final Exam",
    "DUE;VALUE=DATE:20270315",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  await page.goto("/calendar");
  await expect(page.getByRole("heading", { name: /calendar/i }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Import to your calendar" })).toBeVisible();
  await dialog.getByRole("tab", { name: "School calendar (.ics)" }).click();
  await dialog.getByRole("button", { name: "Upload .ics file" }).click();
  await dialog.locator('input[type="file"]').setInputFiles({ name: "school.ics", mimeType: "text/calendar", buffer: Buffer.from(ics, "utf8") });
  await expect(dialog.getByRole("button", { name: "Choose a different .ics file" })).toBeVisible();
  await dialog.getByRole("button", { name: "Import school calendar" }).click();
  await expect(dialog.getByText(/Imported dates/i)).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText("Final Exam").first()).toBeVisible();
  await expect(dialog.getByText("Study blocks", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();

  const data = await getJson(request, account.token, "/api/calendar/events");
  const events: any[] = data.events ?? [];
  const imported = events.filter((event) => event.source === "ics");
  expect(imported).toHaveLength(2);
  expect(imported.find((event) => event.title === "Final Exam")?.type).toBe("exam");
  expect(imported.find((event) => event.title === "Problem Set 4")?.type).toBe("deadline");
  const blocks = events.filter((event) => event.source === "ics-study");
  expect(blocks.length).toBeGreaterThanOrEqual(2);
  expect(blocks.every((block) => block.type === "study" && block.title.startsWith("Study: "))).toBe(true);
  await close();
});

/* ------------------------------ Timed exam --------------------------- */

test("timed exam builds from missed questions and shows a study plan", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  const generated = await postJson(request, account.token, "/api/quizzes/generate", {
    title: "Cell Biology Source Quiz",
    count: 5,
    difficulty: "easy",
    text: "Mitosis divides one cell's copied DNA into two identical daughter cells. Interphase is the growth and preparation period. A chromosome is a packed strand of DNA carrying genetic information. Cytokinesis splits the cytoplasm after mitosis. Checkpoints stop the cell cycle when DNA is damaged.",
  });
  const quizId = generated.quiz.id;
  const offline = await getJson(request, account.token, `/api/quizzes/${quizId}/offline`);
  const wrongAnswers = offline.questions.map((question: any) =>
    question.type === "multiple_choice"
      ? { questionId: question.id, response: question.correctIndex === 0 ? 1 : 0 }
      : { questionId: question.id, response: "I do not remember.", score: 0 },
  );
  await postJson(request, account.token, `/api/quizzes/${quizId}/finish`, { answers: wrongAnswers, durationSec: 45 });

  const { page, close } = await openWithToken(browser, account.token);
  await page.goto("/quizzes");
  await page.getByRole("button", { name: "Timed exam" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Timed exam from weak topics" })).toBeVisible();
  await dialog.locator("#exam-count").selectOption("5");
  await dialog.locator("#exam-minutes").selectOption("10");
  await dialog.getByRole("button", { name: "Hard" }).click();
  await dialog.getByRole("button", { name: "Build timed exam" }).click();
  await expect(dialog.getByRole("heading", { name: "Your timed exam is ready" })).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText(/Previously missed/)).toBeVisible();
  await expect(dialog.getByText("Weak topics", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Open timed exam" }).click();
  await expect(page).toHaveURL(/\/quizzes\/quiz_/);
  await expect(page.getByText(/Timed exam/).first()).toBeVisible();

  await page.getByRole("button", { name: /^(Start quiz|Start a new attempt)$/ }).first().click();
  await expect(page.getByRole("timer")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Finish attempt" }).first().click();
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await confirm.getByRole("button", { name: /Finish & see report|Finish anyway/ }).click();
  await expect(page.getByText(/Short study plan/)).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(/min/).first()).toBeVisible();

  const quizzes = await getJson(request, account.token, "/api/quizzes");
  const exam = quizzes.quizzes.find((quiz: any) => quiz.source === "exam");
  expect(exam).toBeTruthy();
  expect(exam.timeLimitSec).toBe(600);
  await close();
});

/* -------------------- Scanned PDF rendered to OCR -------------------- */

test("scanned PDF pages render in the browser and go through photo OCR", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  const { page, close } = await openWithToken(browser, account.token);

  const uploads: string[] = [];
  let calls = 0;
  // Simulate an image-only PDF: no selectable text, so its pages must go through OCR.
  await page.route("**/api/files/extract", async (route) => {
    await route.fulfill({
      status: 422,
      contentType: "application/json",
      body: JSON.stringify({ error: "No selectable text was found in that PDF. It may be a scanned image." }),
    });
  });
  await page.route("**/api/ai/extract-text", async (route) => {
    calls += 1;
    const body = route.request().postDataBuffer();
    uploads.push(body ? body.toString("latin1") : "");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ text: `OCR text from PDF page ${calls}. Cells copy DNA before division.`, mock: false, provider: "mock", mockNotice: null }),
    });
  });

  await page.goto("/quizzes?new=1");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Generate a practice quiz" })).toBeVisible({ timeout: 25_000 });
  await dialog.getByRole("button", { name: /^Photos/ }).click();
  const input = dialog.locator('input[type="file"]');
  expect(await input.getAttribute("accept")).toContain("application/pdf");
  await input.setInputFiles({ name: "scanned-notes.pdf", mimeType: "application/pdf", buffer: buildPdf(11) });

  const textarea = dialog.locator("#quiz-photo-text");
  await expect(textarea).toHaveValue(/OCR text from PDF page 10\./, { timeout: 45_000 });
  expect(calls).toBe(10); // 11-page PDF is capped at 10 pages
  const value = await textarea.inputValue();
  expect(value).toContain("OCR text from PDF page 1.");
  expect(value).toContain("OCR text from PDF page 10.");
  expect(value.split("\n\n")).toHaveLength(10);
  expect(uploads.every((body) => /Content-Type: image\/jpeg/i.test(body) && /-page-\d+\.jpg/.test(body))).toBe(true);
  await expect(dialog.getByRole("status")).toContainText("Text was pulled from 10 pages");
  await expect(dialog.getByRole("status")).toContainText("only the first 10 were read");
  await close();
});

test("text-based worksheet PDF uses its selectable text without OCR", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  const { page, close } = await openWithToken(browser, account.token);

  let ocrCalls = 0;
  await page.route("**/api/ai/extract-text", async (route) => {
    ocrCalls += 1;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "OCR should not run for a text PDF." }) });
  });

  await page.goto("/quizzes?new=1");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Generate a practice quiz" })).toBeVisible({ timeout: 25_000 });
  await dialog.getByRole("button", { name: /^Photos/ }).click();
  await dialog.locator('input[type="file"]').setInputFiles({ name: "worksheet.pdf", mimeType: "application/pdf", buffer: buildPdf(1) });

  const textarea = dialog.locator("#quiz-photo-text");
  await expect(textarea).toHaveValue(/Scanned study notes page 1/, { timeout: 30_000 });
  await expect(dialog.getByRole("status")).toContainText("Text was pulled from your PDF");
  await expect(dialog.getByRole("status")).toContainText("Copied from the PDF's own text");
  expect(ocrCalls).toBe(0);
  await close();
});

/* ------------------- Recorded lecture converts to WAV --------------- */

test("recorded lecture converts WebM to WAV before upload", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  const { page, close } = await openWithToken(browser, account.token);

  let uploadBody: Buffer | null = null;
  await page.route("**/api/lectures", async (route) => {
    if (route.request().method() === "POST") {
      uploadBody = route.request().postDataBuffer();
      expect(route.request().headers()["content-type"]).toContain("multipart/form-data");
    }
    await route.continue();
  });

  await page.goto("/lectures?new=1");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Record or upload a lecture")).toBeVisible({ timeout: 25_000 });
  await dialog.locator("#lecture-title").fill("Recorded WAV Lecture");
  await dialog.getByRole("button", { name: "Start recording" }).click();
  const stop = dialog.getByRole("button", { name: "Stop & transcribe" });
  await expect(stop).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText("Recording", { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(1800);
  await stop.click();
  await expect(page).toHaveURL(/\/lectures\/lec_/, { timeout: 45_000 });
  await expect(page.getByRole("heading", { name: "Transcript" })).toBeVisible();

  expect(uploadBody).not.toBeNull();
  const text = uploadBody!.toString("latin1");
  expect(text).toContain('filename="lecture-recording.wav"');
  expect(text).toMatch(/Content-Type: audio\/wav/i);
  expect(text).toContain("RIFF");
  expect(text).toContain("WAVE");
  expect(text).not.toContain("audio/webm");
  await close();
});

/* -------------------- Offline study packs and sync ------------------- */

test("offline deck and quiz work without a network and sync later", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  const deckRes = await postJson(request, account.token, "/api/decks", { title: "Offline Biology Deck", description: "Saved pack test" });
  const deckId = deckRes.deck.id;
  await postJson(request, account.token, `/api/decks/${deckId}/cards`, { type: "basic", front: "What does mitosis make?", back: "Two identical daughter cells." });
  await postJson(request, account.token, `/api/decks/${deckId}/cards`, { type: "basic", front: "What is a chromosome?", back: "A packed strand of DNA." });

  const generated = await postJson(request, account.token, "/api/quizzes/generate", {
    title: "Offline Quiz",
    count: 4,
    difficulty: "easy",
    text: "Mitosis divides one cell's copied DNA into two identical daughter cells. Interphase is the growth and preparation period. A chromosome is a packed strand of DNA carrying genetic information. Cytokinesis splits the cytoplasm after mitosis. Checkpoints stop the cell cycle when DNA is damaged.",
  });
  const quizId = generated.quiz.id;
  const offlineQuiz = await getJson(request, account.token, `/api/quizzes/${quizId}/offline`);
  const mcIndex = offlineQuiz.questions.findIndex((question: any) => question.type === "multiple_choice");
  expect(mcIndex).toBeGreaterThanOrEqual(0);

  const { page, close } = await openWithToken(browser, account.token);
  await page.goto("/flashcards");
  const deckCard = page.locator("article").filter({ hasText: "Offline Biology Deck" });
  await expect(deckCard).toBeVisible({ timeout: 20_000 });
  await deckCard.getByRole("button", { name: "Save offline" }).click();
  await expect(deckCard.getByRole("button", { name: "Saved offline" })).toBeVisible({ timeout: 15_000 });

  await page.goto("/quizzes");
  await expect(page.getByRole("heading", { name: "Open quiz: Offline Quiz" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Save offline" }).first().click();
  await expect(page.getByRole("button", { name: "Saved offline" }).first()).toBeVisible({ timeout: 15_000 });

  // Go offline: block the API, then study the saved deck inside the app.
  await page.route("**/api/**", (route) => route.abort());
  const navigateInApp = async (path: string) => {
    await page.evaluate((target) => {
      window.history.pushState({}, "", target);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  };
  await navigateInApp(`/flashcards/${deckId}/study`);
  await expect(page.getByText("Offline study.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Offline pack", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show answer" }).click();
  await page.getByRole("button", { name: /^Good/ }).click();
  await expect(page.getByText(/saved on this device/i).first()).toBeVisible({ timeout: 15_000 });

  await navigateInApp("/flashcards");
  await expect(page.getByText("Offline study packs")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/change waiting to sync/)).toBeVisible({ timeout: 15_000 });
  await page.unroute("**/api/**");
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByText("All synced")).toBeVisible({ timeout: 25_000 });
  const syncedDeck = await getJson(request, account.token, `/api/decks/${deckId}`);
  expect(syncedDeck.cards.some((card: any) => Number(card.reps ?? 0) >= 1)).toBe(true);

  // Offline quiz: grade multiple choice on the device, queue the attempt, then sync it.
  await page.route("**/api/**", (route) => route.abort());
  await navigateInApp(`/quizzes/${quizId}`);
  await expect(page.getByText("Offline pack", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^(Start quiz|Start a new attempt)$/ }).first().click();
  await expect(page.locator("#question-heading")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: new RegExp(`^Question ${mcIndex + 1}:`) }).click();
  await page.getByRole("radio").first().click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await expect(page.getByText(/^(Correct\.|Not quite\.)$/).first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Finish attempt" }).first().click();
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await confirm.getByRole("button", { name: /Finish & see report|Finish anyway/ }).click();
  await expect(page.getByText("Saved on this device.").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Waiting to sync").first()).toBeVisible();

  await page.unroute("**/api/**");
  await navigateInApp("/quizzes");
  await expect(page.getByText("Offline study packs")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/change waiting to sync/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByText("All synced")).toBeVisible({ timeout: 30_000 });
  const afterSync = await getJson(request, account.token, `/api/quizzes/${quizId}/offline`);
  expect(afterSync.attempts.length).toBeGreaterThanOrEqual(1);
  await close();
});

/* ------------------- Phone-size layout and install ------------------- */

async function phonePass(browser: Browser, request: APIRequestContext, device: { label: string; width: number; height: number; userAgent: string; platform: string }) {
  test.setTimeout(180_000);
  const account = await newAccount(request, true);
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    screen: { width: device.width, height: device.height },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    userAgent: device.userAgent,
    extraHTTPHeaders: { "sec-ch-ua-platform": device.platform },
  });
  await context.addInitScript((value) => {
    try { window.localStorage.setItem("bb_token", value); } catch { /* ignore */ }
  }, account.token);
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));

  await page.goto("/");
  await expect(page.getByRole("link", { name: "Home", exact: true })).toBeVisible({ timeout: 30_000 });

  // Install metadata (manifest + service worker).
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(manifestHref).toBeTruthy();
  const manifest = await (await request.get(new URL(manifestHref!, page.url()).toString())).json();
  expect(manifest.name).toContain("Blue Book");
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons.some((icon: any) => icon.sizes === "192x192")).toBe(true);
  expect(manifest.icons.some((icon: any) => icon.sizes === "512x512")).toBe(true);
  const swActive = await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return false;
    const ready = await Promise.race([
      navigator.serviceWorker.ready.then((registration) => Boolean(registration.active)),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 12_000)),
    ]);
    return ready;
  });
  expect(swActive).toBe(true);

  // Screen edges: no sideways scrolling on the main screens, and the bottom nav fits.
  const routes = ["/", "/notes", "/flashcards", "/quizzes", "/lectures", "/calendar", "/homework", "/ai", "/settings", "/more"];
  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator("main")).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(350);
    const metrics = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Primary"]');
      const navRect = nav?.getBoundingClientRect();
      const main = document.querySelector("main");
      return {
        overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
        navRight: navRect ? navRect.right : 0,
        navBottom: navRect ? navRect.bottom : 0,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        mainPadBottom: main ? parseFloat(getComputedStyle(main).paddingBottom) : 0,
        navHeight: navRect?.height ?? 0,
      };
    });
    expect(metrics.overflow, `${device.label} ${route} has horizontal overflow`).toBeLessThanOrEqual(1);
    expect(metrics.navRight).toBeLessThanOrEqual(metrics.innerWidth + 1);
    expect(metrics.navBottom).toBeLessThanOrEqual(metrics.innerHeight + 1);
    expect(metrics.mainPadBottom).toBeGreaterThanOrEqual(metrics.navHeight - 1);
  }

  // Keyboard: inputs are 16px or more so iOS does not zoom when the keyboard opens.
  await page.goto("/settings?tab=profile");
  const displayInput = page.locator("input:visible").first();
  await expect(displayInput).toBeVisible({ timeout: 15_000 });
  const fontSize = await displayInput.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(16);

  // Camera upload: photo input accepts PDF too, Homework opens the rear camera, lecture takes audio/video.
  await page.goto("/quizzes?new=1");
  const quizDialog = page.getByRole("dialog");
  await expect(quizDialog.getByRole("heading", { name: "Generate a practice quiz" })).toBeVisible({ timeout: 25_000 });
  await quizDialog.getByRole("button", { name: /^Photos/ }).click();
  const quizAccept = await quizDialog.locator('input[type="file"]').getAttribute("accept");
  expect(quizAccept).toContain("application/pdf");
  expect(quizAccept).toContain("image/jpeg");

  await page.goto("/homework");
  await expect(page.locator("main")).toBeVisible({ timeout: 20_000 });
  const homeworkCamera = page.locator('input[type="file"][capture="environment"]');
  await expect(homeworkCamera).toHaveCount(1);
  expect(await homeworkCamera.getAttribute("accept")).toContain("application/pdf");
  expect(await homeworkCamera.getAttribute("accept")).toContain("image/jpeg");

  await page.goto("/lectures?new=1");
  const lectureDialog = page.getByRole("dialog");
  await expect(lectureDialog.getByText("Record or upload a lecture")).toBeVisible({ timeout: 25_000 });
  expect(await lectureDialog.locator('input[type="file"]').getAttribute("accept")).toContain("audio/*");
  await expect(lectureDialog.getByRole("button", { name: "Start recording" })).toBeVisible();
  await expect(lectureDialog.getByText(/converted to WAV/i)).toBeVisible();

  expect(consoleErrors).toEqual([]);
  await context.close();
}

test("AI Buddy Stop restores the question and Try again answers it", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  const { page, close } = await openWithToken(browser, account.token, { viewport: { width: 1280, height: 900 } });
  let delayNext = true;
  await page.route("**/api/ai/chat", async (route) => {
    if (route.request().method() === "POST" && delayNext) {
      delayNext = false;
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }
    try { await route.continue(); } catch { /* request was stopped */ }
  });
  await page.goto("/ai");
  const composer = page.locator("#ai-composer");
  await expect(composer).toBeVisible({ timeout: 20_000 });
  await expect(composer).toBeFocused();
  await composer.fill("What is 2+2?");
  await page.keyboard.press("Enter");
  await expect(page.locator('[aria-label="AI is answering"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText(/Answer stopped/)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[aria-label="AI is answering"]')).toHaveCount(0);
  await expect(composer).toHaveValue("What is 2+2?");
  await page.unroute("**/api/ai/chat");
  const before = await page.locator("ol li").count();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(/Answer stopped/)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => page.locator("ol li").count(), { timeout: 15_000 }).toBeGreaterThan(before);
  await close();
});

test("recipe library and adulting guides search, filter, and page", async ({ browser, request }) => {
  const account = await newAccount(request, false);
  const { page, close } = await openWithToken(browser, account.token, { viewport: { width: 1280, height: 900 } });
  await page.goto("/food?tab=recipes");
  const search = page.locator("#recipe-search");
  await expect(search).toBeVisible({ timeout: 25_000 });
  expect(await search.getAttribute("placeholder")).toContain("150");
  await expect(page.getByText("Showing 24 of 150 matching recipes")).toBeVisible();
  await page.getByRole("button", { name: /Show 24 more recipes/ }).click();
  await expect(page.getByText("Showing 48 of 150 matching recipes")).toBeVisible();
  await search.fill("rice");
  await expect(page.getByText(/Showing 24 of (?!150\b)[\d,]+ matching recipes/)).toBeVisible();
  await search.fill("");
  await expect(page.getByText("Showing 24 of 150 matching recipes")).toBeVisible();
  await page.selectOption('select[aria-label="Filter by meal"]', "breakfast");
  await page.selectOption('select[aria-label="Sort recipes"]', "steps");
  await expect(page.locator("article").first()).toContainText(/Breakfast/i);
  await expect(page.locator("article").first()).toContainText(/9 steps|10 steps/);
  await page.goto("/life");
  const guideSearch = page.locator("#guide-search");
  await expect(guideSearch).toBeVisible({ timeout: 25_000 });
  expect(await guideSearch.getAttribute("placeholder")).toContain("204");
  await expect(page.getByText("Showing 12 of 204 matching guides")).toBeVisible();
  await page.getByRole("button", { name: /Surprise me/ }).click();
  await expect(page.locator("button[aria-expanded]")).toHaveCount(12);
  await expect(page.locator('button[aria-expanded="true"]')).toHaveCount(1);
  await expect(page.getByRole("button", { name: /Show 12 more guides/ })).toBeVisible();
  await page.locator('button[aria-expanded="true"]').click();
  await page.getByRole("button", { name: /^Money/ }).first().click();
  await expect(page.getByText("Showing 12 of 20 matching guides")).toBeVisible();
  await page.getByRole("button", { name: /^All/ }).first().click();
  await guideSearch.fill("lease");
  await expect(page.getByText(/Showing 12 of \d+ matching guides/)).toBeVisible();
  await page.locator("button[aria-expanded]").first().click();
  await expect(page.locator('[id^="guide-"]:not(#guide-search) ol > li')).toHaveCount(6);
  await guideSearch.fill("");
  await expect(page.getByText("Showing 12 of 204 matching guides")).toBeVisible();
  await page.getByRole("button", { name: /Show 12 more guides/ }).click();
  await expect(page.getByText("Showing 24 of 204 matching guides")).toBeVisible();
  await close();
});

test("phone pass: iPhone-size viewport (Chromium emulation)", async ({ browser, request }) => {
  await phonePass(browser, request, {
    label: "iPhone-size",
    width: 390,
    height: 844,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    platform: "iOS",
  });
});

test("phone pass: Android-size viewport (Chromium emulation)", async ({ browser, request }) => {
  await phonePass(browser, request, {
    label: "Android-size",
    width: 412,
    height: 915,
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    platform: "Android",
  });
});
