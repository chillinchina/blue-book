import { getWorkerFiles } from "../worker/runtime";

/** Sites Worker implementation: lecture recordings live in the R2 bucket (binding FILES). */
const PREFIX = "r2:audio/";

export async function saveAudio(id: string, data: Uint8Array, _mime: string): Promise<string> {
  const key = `audio/${id}`;
  await getWorkerFiles().put(key, data);
  return `${PREFIX}${key}`;
}

export async function readAudio(ref: string): Promise<Uint8Array | null> {
  if (!ref.startsWith(PREFIX)) return null;
  const object = await getWorkerFiles().get(ref.slice(PREFIX.length));
  if (!object) return null;
  return new Uint8Array(await object.arrayBuffer());
}

export async function deleteAudio(ref: string): Promise<void> {
  if (!ref.startsWith(PREFIX)) return;
  try {
    await getWorkerFiles().delete(ref.slice(PREFIX.length));
  } catch {
    // Ignore cleanup failures; the database row is already removed.
  }
}
