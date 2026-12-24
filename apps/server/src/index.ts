import "dotenv/config";
import http from "node:http";
import path from "node:path";
import { config, ensureDataDirs } from "./config";
import { initCrypto } from "./crypto";
import { getDb } from "./db";
import { buildApp } from "./app";
import { aiProviderSummary } from "./services/ai";
import { startPushScheduler } from "./services/pushReminders";

export async function createApp() {
  await initCrypto();
  ensureDataDirs();
  getDb();
  return buildApp();
}

async function main() {
  const app = await createApp();
  const server = http.createServer(app);
  server.listen(config.port, config.host, () => {
    const ai = aiProviderSummary();
    console.log(`Blue Book listening on http://localhost:${config.port} (AI: ${ai.name} · ${ai.model})`);
  });
  startPushScheduler();
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
