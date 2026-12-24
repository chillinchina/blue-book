import { api } from "./api";

/**
 * PDF helpers shared by the photo/PDF upload flows. Text-based PDFs are read
 * from their own selectable text first; PDFs with no selectable text (scans)
 * are rendered to images in the browser for OCR. pdfjs-dist is loaded only when
 * a PDF needs rendering, so it does not slow down normal page loads.
 */
export interface RenderedPdfPage {
  page: number;
  blob: Blob;
  name: string;
}

export interface RenderPdfResult {
  pages: RenderedPdfPage[];
  totalPages: number;
  renderedPages: number;
  truncated: boolean;
}

export const MAX_PDF_PAGES = 10;

function installPromiseWithResolvers(): void {
  const promise = Promise as unknown as { withResolvers?: () => unknown };
  if (typeof promise.withResolvers === "function") return;
  promise.withResolvers = function withResolvers<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const p = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise: p, resolve, reject };
  };
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The PDF page could not be turned into an image."));
      },
      "image/jpeg",
      quality,
    );
  });
}

/**
 * Ask the server to pull the PDF's own selectable text before rendering pages
 * to images for OCR. Returns "" when the PDF is a scan, has no readable text,
 * or the request fails, so the caller can fall back to rendering and OCR.
 */
export async function extractSelectablePdfText(
  file: File | Blob,
  options: { filename?: string; signal?: AbortSignal } = {},
): Promise<string> {
  const formData = new FormData();
  formData.append("file", file, options.filename || (file instanceof File ? file.name : "") || "document.pdf");
  try {
    const response = await api<{ text?: string }>("/api/files/extract", {
      method: "POST",
      formData,
      queue: false,
      cache: false,
      signal: options.signal,
    });
    return typeof response.text === "string" ? response.text.trim() : "";
  } catch {
    return "";
  }
}

export async function renderPdfPagesToImages(
  file: File | Blob,
  options: { maxPages?: number; onProgress?: (page: number, total: number) => void; filename?: string } = {},
): Promise<RenderPdfResult> {
  const maxPages = Math.max(1, options.maxPages ?? MAX_PDF_PAGES);
  installPromiseWithResolvers();
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const data = new Uint8Array(await file.arrayBuffer());
  if (data.byteLength === 0) throw new Error("That PDF file is empty.");
  const loadingTask = pdfjs.getDocument({ data, isEvalSupported: false });
  let doc: Awaited<typeof loadingTask.promise>;
  try {
    doc = await loadingTask.promise;
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    if (name === "PasswordException") throw new Error("That PDF is password-protected. Remove the password and try again.");
    throw new Error("That PDF could not be opened. It may be damaged or not a real PDF file.");
  }

  const totalPages = doc.numPages;
  const pagesToRender = Math.min(totalPages, maxPages);
  const baseName = (options.filename || (file instanceof File ? file.name : "") || "document.pdf")
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[^\w.-]+/g, "-")
    .slice(0, 60) || "document";
  const pages: RenderedPdfPage[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= pagesToRender; pageNumber += 1) {
      options.onProgress?.(pageNumber, pagesToRender);
      const page = await doc.getPage(pageNumber);
      try {
        const base = page.getViewport({ scale: 1 });
        // Aim for a readable width around 1400-1700 px but keep tall pages under 2400 px.
        const widthScale = 1500 / Math.max(1, base.width);
        const heightScale = 2300 / Math.max(1, base.height);
        const scale = Math.max(0.75, Math.min(2.4, widthScale, heightScale));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("This browser could not draw the PDF page.");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: context, viewport }).promise;
        const blob = await canvasToJpeg(canvas, 0.9);
        pages.push({ page: pageNumber, blob, name: `${baseName}-page-${pageNumber}.jpg` });
      } finally {
        page.cleanup();
      }
    }
  } finally {
    void doc.destroy();
  }

  return {
    pages,
    totalPages,
    renderedPages: pages.length,
    truncated: totalPages > pagesToRender,
  };
}

/** Group consecutive page numbers into short ranges like "1-3, 5". */
export function formatPageRanges(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let index = 1; index <= sorted.length; index += 1) {
    const current = sorted[index];
    if (current !== undefined && current === end + 1) {
      end = current;
    } else {
      if (start !== undefined) parts.push(start === end ? String(start) : `${start}-${end}`);
      start = current;
      end = current;
    }
  }
  return parts.join(", ");
}
