// Browser check for live-provider read-aloud. Requires a fake provider server (fake-gemini.mjs or
// fake-nvidia.mjs) and a seeded server configured for it (see scripts/qa/smoke-gemini.mjs or
// scripts/qa/smoke-nvidia.mjs). Verifies that clicking "Listen" calls /api/ai/tts and plays audio
// instead of using browser speech synthesis. Set EXPECT_REPLY and EXPECT_PROVIDER for other fakes.
import { chromium } from "@playwright/test";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3100";
const EXPECT_REPLY = process.env.EXPECT_REPLY || "Fake Gemini reply";
const EXPECT_PROVIDER = process.env.EXPECT_PROVIDER || "gemini · gemini-3.5-flash-lite";
const login = await fetch(`${BASE}/api/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: "demo@bluebook.app", password: "bluebook123" }),
}).then((res) => res.json());

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const context = await browser.newContext({ serviceWorkers: "block" });
const page = await context.newPage();
const tts = { calls: 0, status: 0, mime: null, error: null };
page.on("response", async (res) => {
  if (res.url().endsWith("/api/ai/tts")) {
    tts.calls += 1;
    tts.status = res.status();
    try {
      const json = await res.json();
      tts.mime = json.mime ?? null;
      tts.error = json.error ?? null;
    } catch {
      // ignore
    }
  }
});

await page.addInitScript(({ token }) => {
  window.localStorage.setItem("bb_token", token);
  window.__browserSpeak = 0;
  if (window.speechSynthesis) {
    const original = window.speechSynthesis.speak.bind(window.speechSynthesis);
    window.speechSynthesis.speak = (utterance) => {
      window.__browserSpeak += 1;
      try {
        original(utterance);
      } catch {
        // headless browsers may have no voices
      }
    };
  }
  window.__audioPlays = 0;
  const OriginalAudio = window.Audio;
  window.Audio = function PatchedAudio(...args) {
    const audio = new OriginalAudio(...args);
    const play = audio.play.bind(audio);
    audio.play = () => {
      window.__audioPlays += 1;
      return play();
    };
    return audio;
  };
}, { token: login.token });

await page.goto(`${BASE}/ai`, { waitUntil: "networkidle" });
await page.waitForTimeout(800);
const bodyText = await page.locator("body").innerText();
const input = page.locator("textarea").first();
await input.fill("Explain photosynthesis briefly.");
await page.getByRole("button", { name: "Send message" }).click();
await page.getByText(EXPECT_REPLY).last().waitFor({ timeout: 15000 });
await page.waitForTimeout(600);
await page.getByRole("button", { name: "Listen" }).last().click();
await page.waitForTimeout(2500);
const stats = await page.evaluate(() => ({
  browserSpeak: window.__browserSpeak,
  audioPlays: window.__audioPlays,
  readAloudButtons: Array.from(document.querySelectorAll("button"))
    .filter((button) => /Listen|Stop/.test(button.textContent || ""))
    .map((button) => (button.textContent || "").trim()),
}));
const result = { providerShowsExpected: bodyText.includes(EXPECT_PROVIDER), tts, ...stats };
console.log(JSON.stringify(result, null, 2));
await browser.close();
if (!(result.providerShowsExpected && tts.calls >= 1 && tts.status === 200 && tts.mime === "audio/wav" && stats.audioPlays >= 1 && stats.browserSpeak === 0)) {
  console.log("TTS UI CHECK FAILED");
  process.exit(1);
}
console.log("TTS UI CHECK PASSED");
