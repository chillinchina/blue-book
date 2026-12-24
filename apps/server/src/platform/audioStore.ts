import fs from "node:fs";
import path from "node:path";
import { config, ensureDataDirs } from "../config";

/** Node implementation: lecture recordings live in DATA_DIR/uploads. */
export async function saveAudio(id: string, data: Uint8Array, _mime: string): Promise<string> {
  ensureDataDirs();
  const file = path.join(config.dataDir, "uploads", `${id}.bin`);
  fs.writeFileSync(file, data);
  return file;
}

export async function readAudio(ref: string): Promise<Uint8Array | null> {
  if (!ref || !fs.existsSync(ref)) return null;
  return fs.readFileSync(ref);
}

export async function deleteAudio(ref: string): Promise<void> {
  try {
    if (fs.existsSync(ref)) fs.unlinkSync(ref);
  } catch {
    // Ignore cleanup failures; the database row is already removed.
  }
}
