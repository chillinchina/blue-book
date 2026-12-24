import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against a seeded server (mock AI provider).
 *
 *   npm run seed
 *   AI_PROVIDER=mock npm run dev:server   # or: npm run build && AI_PROVIDER=mock DATA_ENCRYPTION_KEY=... npm start
 *   npx playwright install chromium
 *   npm run test:e2e
 *
 * Override the target with E2E_BASE_URL=http://localhost:3000 npm run test:e2e
 */
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  projects: [{
    name: "chromium",
    use: {
      ...devices["Desktop Chrome"],
      // Fake microphone for tests that record audio in the browser.
      launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] },
    },
  }],
});
