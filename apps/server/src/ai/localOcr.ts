import fs from "node:fs";
import path from "node:path";
import { createWorker, type Worker } from "tesseract.js";
import { config } from "../config";

/** True on the Node server, false in the hosted Sites Worker (see worker/localOcr.ts). */
export const LOCAL_OCR_AVAILABLE = true;

const WORKER_START_TIMEOUT_MS = 60_000;
const RECOGNIZE_TIMEOUT_MS = 60_000;

/**
 * Local OCR fallback for images. Tesseract runs in this Node process, so it needs
 * no API key, no upload, and no quota after its English model is cached in data/ocr.
 * The first run downloads that model file (about 5 MB) from the Tesseract CDN.
 */

export interface LocalOcr {
  recognizeImageText(data: Buffer): Promise<string>;
}

export interface LocalOcrOptions {
  /** Creates one Tesseract worker. Tests can pass a fake. */
  createWorker?: () => Promise<Worker>;
  cachePath?: string;
  workerStartTimeoutMs?: number;
  recognizeTimeoutMs?: number;
}

/** Tesseract rejects with strings ("Error: ..."), so turn any rejection into a real Error. */
function toError(error: unknown): Error {
  if (error instanceof Error) return error;
  let text = "";
  if (typeof error === "string") text = error;
  else {
    try {
      const json = JSON.stringify(error);
      if (json && json !== "{}") text = json;
    } catch {
      text = "";
    }
  }
  return new Error(text.replace(/^Error:\s*/, "").trim() || "Local OCR failed.");
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)} seconds.`)), ms);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

export function createLocalOcr(options: LocalOcrOptions = {}): LocalOcr {
  const cachePath = options.cachePath ?? path.join(config.dataDir, "ocr");
  const workerStartTimeoutMs = options.workerStartTimeoutMs ?? WORKER_START_TIMEOUT_MS;
  const recognizeTimeoutMs = options.recognizeTimeoutMs ?? RECOGNIZE_TIMEOUT_MS;
  const makeWorker =
    options.createWorker ??
    (async () => {
      fs.mkdirSync(cachePath, { recursive: true });
      // errorHandler keeps tesseract.js from throwing an uncaught error on a bad image,
      // so recognize() rejects and the request fails cleanly instead of the server crashing.
      return createWorker("eng", 1, { cachePath, logger: () => {}, errorHandler: () => {} });
    });

  let workerPromise: Promise<Worker> | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  function startWorker(): Promise<Worker> {
    const started = makeWorker();
    const limited = withTimeout(started, workerStartTimeoutMs, "Local OCR startup");
    limited.catch(() => {
      // A worker that finishes starting after the timeout is no longer needed.
      started.then((worker) => worker.terminate()).catch(() => undefined);
    });
    return limited;
  }

  function dropWorker(pending: Promise<Worker>): void {
    if (workerPromise === pending) workerPromise = null;
    pending.then((worker) => worker.terminate()).catch(() => undefined);
  }

  async function run(data: Buffer): Promise<string> {
    if (!workerPromise) workerPromise = startWorker();
    const pending = workerPromise;
    let worker: Worker;
    try {
      worker = await pending;
    } catch (error) {
      if (workerPromise === pending) workerPromise = null;
      throw toError(error);
    }
    try {
      const result = await withTimeout(worker.recognize(data), recognizeTimeoutMs, "Local OCR");
      return (result.data.text ?? "").replace(/\r\n/g, "\n").trim();
    } catch (error) {
      // A failed or stuck read can leave the worker unusable: drop it so the next call starts fresh.
      dropWorker(pending);
      throw toError(error);
    }
  }

  return {
    recognizeImageText(data: Buffer): Promise<string> {
      // One Tesseract worker reads one image at a time, so concurrent requests wait in line.
      const job = queue.then(() => run(data));
      queue = job.then(
        () => undefined,
        () => undefined,
      );
      return job;
    },
  };
}

const localOcr = createLocalOcr();

/** Read printed text from an image on this server. */
export function recognizeImageText(data: Buffer): Promise<string> {
  return localOcr.recognizeImageText(data);
}
