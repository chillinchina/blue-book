/**
 * Browser-side photo OCR fallback. When the server OCR route fails (for example,
 * every free vision gateway is rate-limited from the server's shared IP), the photo
 * is read on this device with Tesseract.js. No server call, account quota, or API key
 * is used. The English model is cached by Tesseract.js after the first run.
 */

type OcrWorker = {
  recognize: (image: Blob) => Promise<{ data: { text?: string } }>;
  terminate: () => Promise<unknown>;
};

const MAX_IMAGE_SIDE = 2400;
const WORKER_IDLE_MS = 90_000;

let workerPromise: Promise<OcrWorker> | null = null;
let idleTimer: number | undefined;

async function createOcrWorker(): Promise<OcrWorker> {
  const { createWorker } = await import("tesseract.js");
  return (await createWorker("eng", 1)) as unknown as OcrWorker;
}

function closeLater(): void {
  if (typeof window === "undefined") return;
  if (idleTimer) window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    const pending = workerPromise;
    workerPromise = null;
    idleTimer = undefined;
    if (pending) void pending.then((worker) => worker.terminate()).catch(() => undefined);
  }, WORKER_IDLE_MS);
}

async function getWorker(): Promise<OcrWorker> {
  if (!workerPromise) {
    workerPromise = createOcrWorker().catch((error) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

/** Decode and, for large phone photos, shrink the image so OCR finishes faster. */
async function prepareImage(file: Blob): Promise<Blob> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This browser could not open that image. Use a PNG, JPG, or WebP photo (convert HEIC photos first).");
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    // Shrink large phone photos for speed; enlarge small screenshots and add a quiet
    // white margin so Tesseract reads small text more reliably.
    const scale = longest > MAX_IMAGE_SIDE ? MAX_IMAGE_SIDE / longest : longest < 1000 ? Math.min(2, 1000 / Math.max(1, longest)) : 1;
    if (scale === 1 && bitmap.width >= 800) return file;
    const pad = scale !== 1 ? Math.round(24 * Math.max(1, scale)) : 24;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)) + pad * 2;
    canvas.height = Math.max(1, Math.round(bitmap.height * scale)) + pad * 2;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, pad, pad, Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const resized = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return resized ?? file;
  } finally {
    bitmap.close();
  }
}

/** Read printed text from an image in this browser with Tesseract.js. */
export async function recognizeImageInBrowser(file: Blob): Promise<string> {
  const prepared = await prepareImage(file);
  let worker: OcrWorker;
  try {
    worker = await getWorker();
  } catch {
    throw new Error("Reading on this device is not available right now (the OCR files could not load). Check your connection and try again.");
  }
  try {
    const result = await worker.recognize(prepared);
    closeLater();
    const text = (result.data.text ?? "").replace(/\r\n/g, "\n").trim();
    if (!text) throw new Error("No readable text was found on this device. Try a sharper, closer photo with good light.");
    return text;
  } catch (error) {
    if (error instanceof Error && /No readable text|not available/.test(error.message)) throw error;
    // Reset the worker after an unexpected failure so the next try starts clean.
    const failed = workerPromise;
    workerPromise = null;
    if (failed) void failed.then((worker) => worker.terminate()).catch(() => undefined);
    throw new Error("Reading on this device failed. Try a sharper, closer photo, or add a free Gemini or NVIDIA key in the server environment.");
  }
}
