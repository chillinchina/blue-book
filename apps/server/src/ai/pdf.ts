import { extractText, getDocumentProxy } from "unpdf";

/**
 * Pull selectable text out of a PDF with unpdf (pdf.js), the same library the
 * hosted Worker uses. Returns "" for scanned or unreadable PDFs.
 */
export async function extractPdfText(data: Buffer): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(data));
    const { text } = await extractText(pdf, { mergePages: true });
    const merged = Array.isArray(text) ? text.join("\n") : text;
    return (merged ?? "").trim();
  } catch {
    return "";
  }
}
