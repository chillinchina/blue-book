import { Router } from "express";
import multer from "multer";
import JSZip from "jszip";
import { HttpError, asyncRoute, requireUser } from "../auth";
import { htmlToText } from "../text";
import { extractPdfText } from "../ai/pdf";
import type { AuthedRequest } from "../types";

export const filesRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

async function extractEpub(buffer: Buffer): Promise<string> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new HttpError(422, "That EPUB could not be opened. The file may be damaged or protected.");
  }
  const entries = Object.values(zip.files)
    .filter((file) => !file.dir && /\.(x?html?|htm)$/i.test(file.name) && !/META-INF/i.test(file.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const parts: string[] = [];
  for (const entry of entries.slice(0, 200)) {
    const html = await entry.async("string");
    const text = htmlToText(html);
    if (text) parts.push(text);
  }
  return parts.join("\n\n");
}

/**
 * Offline-friendly text extraction for uploads (PDF, EPUB, TXT, Markdown).
 * PDFs must have selectable text; scanned page images need the AI OCR route.
 */
filesRouter.post(
  "/extract",
  upload.single("file"),
  asyncRoute(async (req: AuthedRequest, res) => {
    requireUser(req);
    const file = req.file;
    if (!file) throw new HttpError(400, "Choose a PDF, EPUB, TXT or Markdown file.");
    const name = file.originalname.toLowerCase();
    const mime = file.mimetype;
    let kind: "pdf" | "epub" | "text" = "text";
    let text = "";
    if (mime === "application/pdf" || name.endsWith(".pdf")) {
      kind = "pdf";
      text = await extractPdfText(file.buffer);
      if (!text) throw new HttpError(422, "No selectable text was found in that PDF. It may be a scanned image. Take a photo of each page and use the photo import instead.");
    } else if (mime === "application/epub+zip" || name.endsWith(".epub")) {
      kind = "epub";
      text = await extractEpub(file.buffer);
      if (!text) throw new HttpError(422, "No readable chapters were found in that EPUB.");
    } else if (/text\/|markdown|json/.test(mime) || /\.(txt|md|markdown|text)$/.test(name)) {
      text = file.buffer.toString("utf8");
    } else {
      throw new HttpError(415, "Use a PDF, EPUB, TXT or Markdown file. For photos, use the photo upload in Homework or Flashcards.");
    }
    if (text.length > 500_000) text = text.slice(0, 500_000);
    res.json({ text, kind, chars: text.length, words: (text.match(/\b[\w'-]+\b/g) ?? []).length, filename: file.originalname });
  }),
);
