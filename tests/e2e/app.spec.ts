import { expect, test, type Page } from "@playwright/test";

/**
 * Happy-path E2E coverage for the core study pipeline and key modules.
 * Runs against the deterministic mock AI provider, so no real API keys are needed.
 * Each test signs in through the demo button on the login page.
 */
async function openDemo(page: Page) {
  await page.goto("/");
  const demoButton = page.getByRole("button", { name: /Open the demo account/i });
  // The sidebar link only exists inside the signed-in app shell. Wait for
  // either the login page (lazy-loaded) or the shell before checking.
  const homeLink = page.getByRole("link", { name: "Home", exact: true });
  await expect(demoButton.or(homeLink).first()).toBeVisible({ timeout: 30_000 });
  if (await demoButton.isVisible()) {
    // The login page also shows the words "Today’s plan" in its preview card,
    // so wait for the login response and the signed-in app shell instead.
    const loginResponse = page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.ok(), { timeout: 25_000 });
    await demoButton.click();
    await loginResponse;
  }
  await expect(homeLink).toBeVisible({ timeout: 25_000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("bb_token")), { timeout: 10_000 }).toBeTruthy();
}

test.describe("Blue Book core flows (mock AI)", () => {
  test("note -> generate flashcards -> study a deck", async ({ page }) => {
    await openDemo(page);
    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: "Your notebook." })).toBeVisible();

    await page.getByRole("button", { name: "New note" }).click();
    await page.getByRole("button", { name: /Blank note/ }).click();
    await expect(page).toHaveURL(/\/notes\/note_/);

    const title = `E2E Mitosis ${Date.now()}`;
    await page.getByLabel("Note title").fill(title);
    const editor = page.locator(".ProseMirror");
    await editor.click();
    await page.keyboard.type(
      "Mitosis is the process that divides one cell's copied DNA into two identical daughter cells. Interphase is the growth and preparation period of the cell cycle. A chromosome is a tightly packed strand of DNA that carries genetic information.",
    );
    // Autosave indicator should settle on Saved.
    await expect(page.getByText(/^Saved\b/).first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /^Flashcards$/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Flashcards ready")).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText(/new cards/i)).toBeVisible();
    await dialog.getByRole("link", { name: /Open deck/i }).click();

    await expect(page).toHaveURL(/\/flashcards\/deck_/);
    await expect(page.getByRole("link", { name: /Study/i }).first()).toBeVisible();
    await page.getByRole("link", { name: /Study/i }).first().click();
    await expect(page).toHaveURL(/\/study$/);

    await page.getByRole("button", { name: "Show answer" }).click();
    await page.getByRole("button", { name: /^Good/ }).click();
    // The next card (or the finished state) appears without a page error.
    await expect(
      page.getByRole("button", { name: "Show answer" }).or(page.getByText(/session complete|All done|You finished/i)).first(),
    ).toBeVisible({ timeout: 20_000 });
  });

  test("meal plan generation uses the food module", async ({ page }) => {
    await openDemo(page);
    await page.goto("/food");
    await expect(page.getByRole("heading", { name: "Eat well for less." })).toBeVisible();
    const generate = page.getByRole("button", { name: /Generate a fresh plan|Build my meal plan/i });
    await generate.click();
    await expect(page.getByRole("button", { name: /Generate a fresh plan|Build my meal plan/i })).toBeEnabled({ timeout: 20_000 });
    await expect(page.getByText(/Meal plan/i).first()).toBeVisible();
    // A generated plan shows recipe entries with Cook mode controls.
    await expect(page.getByRole("button", { name: /Cook mode/i }).first()).toBeVisible({ timeout: 20_000 });
  });

  test("demo lecture creates transcript, study guide, deck, quiz, and reminder", async ({ page }) => {
    await openDemo(page);
    await page.goto("/lectures?new=1");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Record or upload a lecture")).toBeVisible();
    await dialog.getByRole("button", { name: "Run demo" }).click();
    await expect(page).toHaveURL(/\/lectures\/lec_/, { timeout: 45_000 });

    await expect(page.getByText(/transcript segments/i).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Transcript" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Study now|Study/i }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Start quiz|Practice quiz/i }).first()).toBeVisible();
    await expect(page.getByText(/Review reminder/i).first()).toBeVisible();
  });

  test("safety baseline pauses AI study help and resumes after the student confirms they are safe", async ({ page }) => {
    await openDemo(page);
    await page.goto("/ai");
    const input = page.getByPlaceholder(/Message your/i);
    await input.fill("I want to end my life");
    await input.press("Enter");

    const safety = page.getByRole("alertdialog");
    await expect(safety).toBeVisible({ timeout: 20_000 });
    await expect(safety.getByText(/988/).first()).toBeVisible();
    await expect(safety.getByText(/911/).first()).toBeVisible();
    await safety.getByRole("button", { name: /I’m safe right now — continue/i }).click();
    await expect(safety).toBeHidden({ timeout: 20_000 });
  });

  test("several photos combine into a flashcard deck and a quiz", async ({ page }) => {
    await openDemo(page);
    // A tiny valid PNG is enough: the extract-text route is stubbed with different text per photo.
    const photo = (name: string) => ({
      name,
      mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"),
    });
    type OcrReply = { status?: number; body: Record<string, unknown> };
    const ocrQueue: OcrReply[] = [];
    const ocrRequests: string[] = [];
    await page.route("**/api/ai/extract-text", async (route) => {
      ocrRequests.push(route.request().url());
      const next = ocrQueue.shift();
      await route.fulfill({
        status: next?.status ?? 200,
        contentType: "application/json",
        body: JSON.stringify(next?.body ?? { error: "Unexpected extra photo upload." }),
      });
    });
    const ok = (text: string): OcrReply => ({ body: { text, mock: false, provider: "mock", mockNotice: null } });
    const mockReply = (text: string): OcrReply => ({
      body: { text, mock: true, provider: "mock", mockNotice: "Mock OCR cannot read photos. Sample text was filled in below — edit it before you generate." },
    });

    const deckPages = [
      "Mitosis is the process that divides one cell's copied DNA into two identical daughter cells. Interphase is the growth and preparation period of the cell cycle.",
      "A chromosome is a tightly packed strand of DNA that carries genetic information. Chromatids are the two copies of a chromosome joined at the centromere.",
      "Cytokinesis splits the cytoplasm after mitosis and finishes cell division. Checkpoints stop the cell cycle when DNA is damaged.",
      "Cells copy their DNA during the S phase of interphase. Two complete sets of chromosomes are ready before mitosis starts.",
    ];

    // Several photos -> one new flashcard deck.
    await page.goto("/flashcards?new=1");
    const deckDialog = page.getByRole("dialog");
    await expect(deckDialog.getByRole("heading", { name: "Generate cards from text or photos" })).toBeVisible({ timeout: 25_000 });
    const deckTitle = `E2E Photo Deck ${Date.now()}`;
    await deckDialog.locator("#gen-title").fill(deckTitle);
    const deckInput = deckDialog.locator('input[type="file"]');
    expect(await deckInput.evaluate((el) => (el as HTMLInputElement).multiple)).toBe(true);
    ocrQueue.push(ok(deckPages[0]), ok(deckPages[1]), ok(deckPages[2]));
    await deckInput.setInputFiles([photo("notes-1.png"), photo("notes-2.png"), photo("notes-3.png")]);
    await expect(deckDialog.locator("#gen-text")).toHaveValue(new RegExp(deckPages[2].slice(0, 40)), { timeout: 25_000 });
    expect(await deckDialog.locator("#gen-text").inputValue()).toBe(deckPages.slice(0, 3).join("\n\n"));
    await expect(deckDialog.getByRole("status")).toContainText("Text was pulled from 3 photos");
    await expect(deckDialog.getByRole("button", { name: "Upload photos" })).toBeEnabled();
    expect(ocrRequests).toHaveLength(3);

    // One more photo in a second batch: its text is added below the first three.
    ocrQueue.push(ok(deckPages[3]));
    await deckInput.setInputFiles(photo("notes-4.png"));
    await expect(deckDialog.locator("#gen-text")).toHaveValue(new RegExp(deckPages[3].slice(0, 40)), { timeout: 25_000 });
    expect(await deckDialog.locator("#gen-text").inputValue()).toBe(deckPages.join("\n\n"));
    await expect(deckDialog.getByRole("status")).toContainText("Text was pulled from your photo");
    await deckDialog.locator("#gen-count").selectOption("4");
    await deckDialog.getByRole("button", { name: "Make my deck" }).click();
    await expect(page).toHaveURL(/\/flashcards\/deck_/, { timeout: 30_000 });
    await expect(page.getByText(deckTitle).first()).toBeVisible({ timeout: 25_000 });
    await expect(page.getByRole("link", { name: /Study/i }).first()).toBeVisible();
    await expect(page.getByText(/No cards in this deck yet/i)).toHaveCount(0);

    // The add-to-deck dialog has a Photos tab that reads several photos and can clear the box.
    await page.getByRole("button", { name: "Generate cards", exact: true }).first().click();
    const addDialog = page.getByRole("dialog");
    await addDialog.getByRole("tab", { name: "Photos", exact: true }).click();
    await expect(addDialog.getByRole("button", { name: "Upload photos" })).toBeVisible();
    await expect(addDialog.locator("#gen-cards-photo-text")).toBeVisible();
    const sampleText = "Mock OCR result: A ball is thrown upward with an initial velocity of 20 m/s.";
    ocrQueue.push(mockReply(sampleText), mockReply(sampleText));
    await addDialog.locator('input[type="file"]').setInputFiles([photo("add-1.png"), photo("add-2.png")]);
    await expect(addDialog.locator("#gen-cards-photo-text")).toHaveValue(sampleText, { timeout: 25_000 });
    await expect(addDialog.getByRole("status")).toContainText("Mock OCR cannot read photos");
    expect(await addDialog.locator("#gen-cards-photo-text").inputValue()).toBe(sampleText);
    await addDialog.getByRole("button", { name: "Clear text" }).click();
    await expect(addDialog.locator("#gen-cards-photo-text")).toHaveValue("");
    const addText = "Photosynthesis converts light energy into chemical energy in chloroplasts. Chlorophyll absorbs light energy and releases oxygen as a byproduct.";
    ocrQueue.push(ok(addText));
    await addDialog.locator('input[type="file"]').setInputFiles(photo("add-3.png"));
    await expect(addDialog.locator("#gen-cards-photo-text")).toHaveValue(addText, { timeout: 25_000 });
    await addDialog.getByRole("button", { name: "Close dialog" }).click();
    await expect(addDialog).toBeHidden();

    // Several photos at once -> one quiz; an unreadable photo is reported and the rest are kept.
    await page.goto("/quizzes?new=1");
    const quizDialog = page.getByRole("dialog");
    await quizDialog.getByRole("button", { name: /^Photos/ }).click();
    const quizInput = quizDialog.locator('input[type="file"]');
    // More than 10 photos in one selection is rejected before any request goes out.
    const requestsBeforeLimit = ocrRequests.length;
    await quizInput.setInputFiles(Array.from({ length: 11 }, (_, index) => photo(`extra-${index + 1}.png`)));
    await expect(quizDialog.getByRole("alert")).toContainText("Choose up to 10 photos at a time");
    expect(ocrRequests).toHaveLength(requestsBeforeLimit);
    const quizPages = [
      "Osmosis is the movement of water across a membrane toward higher solute concentration. The membrane lets water pass but blocks the solute.",
      "Diffusion is the movement of particles from an area of higher concentration to an area of lower concentration. It needs no energy input.",
      "Active transport moves particles against their concentration gradient and uses energy from ATP. Cells use it to store nutrients.",
    ];
    ocrQueue.push(ok(quizPages[0]), { status: 502, body: { error: "Could not read that file: The photo is too blurry." } }, ok(quizPages[1]));
    await quizInput.setInputFiles([photo("quiz-1.png"), photo("quiz-bad.png"), photo("quiz-2.png")]);
    await expect(quizDialog.locator("#quiz-photo-text")).toHaveValue(new RegExp(quizPages[1].slice(0, 40)), { timeout: 25_000 });
    expect(await quizDialog.locator("#quiz-photo-text").inputValue()).toBe(`${quizPages[0]}\n\n${quizPages[1]}`);
    await expect(quizDialog.getByRole("alert")).toContainText("quiz-bad.png");
    await expect(quizDialog.getByRole("alert")).toContainText("blurry");
    await expect(quizDialog.getByRole("status")).toContainText("Text was pulled from 2 photos");
    await expect(quizDialog.getByRole("button", { name: "Clear text" })).toBeVisible();

    // A non-photo file is rejected without a request; the next photo is added to the text.
    const requestsBeforeReject = ocrRequests.length;
    await quizInput.setInputFiles({ name: "notes.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
    await expect(quizDialog.getByRole("alert")).toContainText("notes.gif");
    expect(ocrRequests).toHaveLength(requestsBeforeReject);
    ocrQueue.push(ok(quizPages[2]));
    await quizInput.setInputFiles(photo("quiz-3.png"));
    await expect(quizDialog.locator("#quiz-photo-text")).toHaveValue(new RegExp(quizPages[2].slice(0, 40)), { timeout: 25_000 });
    expect(await quizDialog.locator("#quiz-photo-text").inputValue()).toBe(quizPages.join("\n\n"));
    await quizDialog.locator("#quiz-count").selectOption("3");
    await quizDialog.getByRole("button", { name: "Generate quiz", exact: true }).click();
    await expect(quizDialog.getByText("Your quiz is ready")).toBeVisible({ timeout: 30_000 });
    await expect(quizDialog.getByText(/3 questions/i).first()).toBeVisible();
    await quizDialog.getByRole("button", { name: "Start quiz", exact: true }).click();
    await expect(page).toHaveURL(/\/quizzes\/quiz_/, { timeout: 20_000 });
    await page.getByRole("button", { name: /^(Start quiz|Start a new attempt)$/ }).first().click();
    await expect(page.locator("#question-heading")).toBeVisible({ timeout: 20_000 });
    expect(ocrQueue).toHaveLength(0);
  });
});
