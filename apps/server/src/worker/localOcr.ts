/** Sites Worker implementation: no Tesseract worker. FreeProvider skips the local fallback when this flag is false. */
export const LOCAL_OCR_AVAILABLE = false;

export async function recognizeImageText(_data: Buffer): Promise<string> {
  throw new Error("Local OCR is not available in the hosted web version.");
}
