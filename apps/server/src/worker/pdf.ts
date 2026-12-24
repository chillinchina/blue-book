import { extractText, getDocumentProxy } from "unpdf";

/** Sites Worker implementation: pull selectable text from a PDF with unpdf (pdf.js for Workers). */
export async function extractPdfText(data: Uint8Array): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(data));
    const { text } = await extractText(pdf, { mergePages: true });
    const merged = Array.isArray(text) ? text.join("\n") : text;
    return (merged ?? "").trim();
  } catch {
    return "";
  }
}
