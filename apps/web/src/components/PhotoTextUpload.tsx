import React, { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { PHOTO_TEXT_LIMIT, combinePhotoText } from "../lib/photoText";
import { extractSelectablePdfText, renderPdfPagesToImages } from "../lib/pdfText";
import { recognizeImageInBrowser } from "../lib/browserOcr";
import { Button, InlineNotice } from "./ui";

const PHOTO_TYPES = /^image\/(png|jpe?g|webp|heic|heif)$/i;
const PHOTO_EXTENSIONS = /\.(png|jpe?g|webp|heic|heif)$/i;
const PDF_TYPES = /^application\/pdf$/i;
const PDF_EXTENSIONS = /\.pdf$/i;
const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
const MAX_PHOTOS_AT_ONCE = 10;

type PhotoFailure = { name: string; message: string };

function describeFailures(failures: PhotoFailure[]): string {
  const details = failures.map((item) => `${item.name}: ${item.message.replace(/\.$/, "")}`).join("; ");
  return failures.length === 1
    ? `One photo was not read (${details}).`
    : `${failures.length} photos were not read (${details}).`;
}

function isPdfFile(file: File): boolean {
  return PDF_TYPES.test(file.type) || PDF_EXTENSIONS.test(file.name);
}

/**
 * Upload one or more photos or PDFs of notes or textbook pages and get their text back.
 * Text-based PDFs are read from their own selectable text first. Scanned PDFs (no
 * selectable text) are rendered to images in the browser, and every image goes through
 * the same /api/ai/extract-text route as Homework help, one image at a time.
 * The text from every file in the batch is joined and handed to onText once.
 */
export function PhotoTextUpload({
  onText,
  onBusyChange,
  disabled = false,
}: {
  onText: (text: string) => void;
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [stageLabel, setStageLabel] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState<{ message: string; mock: boolean } | null>(null);
  const aliveRef = useRef(true);
  const attemptRef = useRef(0);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const onTextRef = useRef(onText);
  const onBusyChangeRef = useRef(onBusyChange);
  onTextRef.current = onText;
  onBusyChangeRef.current = onBusyChange;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      // A read that finishes after the dialog closes must not touch the next dialog's text.
      aliveRef.current = false;
      attemptRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      if (busyRef.current) {
        busyRef.current = false;
        onBusyChangeRef.current?.(false);
      }
    };
  }, []);

  const setReading = (next: boolean) => {
    busyRef.current = next;
    onBusyChangeRef.current?.(next);
    if (aliveRef.current) {
      setBusy(next);
      if (!next) {
        setProgress(null);
        setStageLabel(null);
      }
    }
  };

  const stopReading = () => {
    if (!busyRef.current) return;
    abortRef.current?.abort();
  };

  const onFilesChosen = async (fileList: FileList | null | undefined) => {
    const chosen = Array.from(fileList ?? []);
    if (chosen.length === 0 || busyRef.current) return;
    setError("");
    setNote(null);
    if (chosen.length > MAX_PHOTOS_AT_ONCE) {
      setError(chosen.every(isPdfFile)
        ? `Choose up to ${MAX_PHOTOS_AT_ONCE} PDFs at a time, then add the rest after this batch.`
        : `Choose up to ${MAX_PHOTOS_AT_ONCE} photos at a time, then add the rest after this batch.`);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    const valid: File[] = [];
    const failures: PhotoFailure[] = [];
    for (const file of chosen) {
      const name = file.name || "photo";
      const isPdf = isPdfFile(file);
      if (!isPdf && !PHOTO_TYPES.test(file.type) && !PHOTO_EXTENSIONS.test(file.name)) {
        failures.push({ name, message: "use a PNG, JPG, WebP, HEIC, or PDF file" });
      } else if (file.size > MAX_PHOTO_BYTES) {
        failures.push({ name, message: "larger than 25 MB" });
      } else {
        valid.push(file);
      }
    }
    if (valid.length === 0) {
      setError(describeFailures(failures));
      if (inputRef.current) inputRef.current.value = "";
      return;
    }

    const attempt = attemptRef.current + 1;
    attemptRef.current = attempt;
    const controller = new AbortController();
    abortRef.current = controller;
    setReading(true);
    setProgress({ current: 0, total: valid.length });
    const jobs: { name: string; blob: Blob }[] = [];
    const texts: string[] = [];
    const warnings: string[] = [];
    let hadPdf = false;
    let selectablePdfReads = 0;
    let stopped = false;

    // 1. Read selectable PDF text first; render only scanned PDFs to images (up to 10 pages each).
    for (const file of valid) {
      if (!aliveRef.current || attemptRef.current !== attempt) return;
      if (controller.signal.aborted) { stopped = true; break; }
      const name = file.name || "file";
      if (!isPdfFile(file)) {
        jobs.push({ name, blob: file });
        continue;
      }
      hadPdf = true;
      setStageLabel(`Reading text from “${name}”…`);
      const pdfText = await extractSelectablePdfText(file, { filename: name, signal: controller.signal });
      if (!aliveRef.current || attemptRef.current !== attempt) return;
      if (controller.signal.aborted) { stopped = true; break; }
      if (pdfText) {
        if (pdfText.length > PHOTO_TEXT_LIMIT) {
          warnings.push(`“${name}” is long; only the first ${PHOTO_TEXT_LIMIT.toLocaleString()} characters were used.`);
          texts.push(pdfText.slice(0, PHOTO_TEXT_LIMIT));
        } else {
          texts.push(pdfText);
        }
        selectablePdfReads += 1;
        continue;
      }
      setStageLabel(`Rendering “${name}” to images…`);
      try {
        const rendered = await renderPdfPagesToImages(file, {
          maxPages: 10,
          filename: name,
          onProgress: (page, total) => {
            if (aliveRef.current && attemptRef.current === attempt) setStageLabel(`Rendering PDF page ${page} of ${total}…`);
          },
        });
        if (!aliveRef.current || attemptRef.current !== attempt) return;
        for (const page of rendered.pages) jobs.push({ name: page.name, blob: page.blob });
        if (rendered.truncated) warnings.push(`“${name}” has ${rendered.totalPages} pages; only the first ${rendered.renderedPages} were read.`);
        if (rendered.pages.length === 0) failures.push({ name, message: "no pages could be rendered from this PDF" });
      } catch (err) {
        if (!aliveRef.current || attemptRef.current !== attempt) return;
        failures.push({ name, message: errorMessage(err) || "could not be rendered" });
      }
    }
    setStageLabel(null);
    if (!aliveRef.current || attemptRef.current !== attempt) return;
    if (jobs.length === 0 && texts.length === 0) {
      abortRef.current = null;
      setReading(false);
      if (stopped) {
        setNote({ mock: false, message: "Reading was stopped before any page was read. No new text was added." });
      } else {
        setError(describeFailures(failures) || "Nothing could be read from those files.");
      }
      if (inputRef.current) inputRef.current.value = "";
      return;
    }

    // 2. Send each rendered page or photo through the existing photo OCR route.
    let processed = 0;
    let mock = false;
    let mockNotice: string | null = null;
    let localReads = 0;
    if (jobs.length > 0) setProgress({ current: 0, total: jobs.length });

    for (let index = 0; index < jobs.length; index += 1) {
      if (!aliveRef.current || attemptRef.current !== attempt) return;
      if (controller.signal.aborted) {
        stopped = true;
        break;
      }
      const job = jobs[index];
      const name = job.name || "photo";
      setProgress({ current: index + 1, total: jobs.length });
      const formData = new FormData();
      formData.append("file", job.blob, name);
      let serverMessage = "";
      try {
        const response = await api<{ text: string; mock: boolean; mockNotice: string | null }>("/api/ai/extract-text", {
          method: "POST",
          formData,
          queue: false,
          cache: false,
          signal: controller.signal,
        });
        if (!aliveRef.current || attemptRef.current !== attempt) return;
        if (controller.signal.aborted) {
          stopped = true;
          break;
        }
        processed += 1;
        const text = typeof response.text === "string" ? response.text.trim() : "";
        if (text) {
          if (response.mock) {
            mock = true;
            mockNotice = response.mockNotice ?? mockNotice;
          }
          texts.push(text);
          continue;
        }
      } catch (err) {
        if (!aliveRef.current || attemptRef.current !== attempt) return;
        if (controller.signal.aborted) {
          stopped = true;
          break;
        }
        processed += 1;
        serverMessage = errorMessage(err);
      }
      // Server OCR failed, was busy, or returned no text: read the image on this device instead.
      setStageLabel(`Reading “${name}” on this device…`);
      try {
        const localText = (await recognizeImageInBrowser(job.blob)).trim();
        if (!aliveRef.current || attemptRef.current !== attempt) return;
        if (controller.signal.aborted) {
          stopped = true;
          break;
        }
        if (localText) {
          texts.push(localText);
          localReads += 1;
          continue;
        }
        failures.push({ name, message: "no text was found; try a sharper, closer image with good light" });
      } catch (localErr) {
        if (!aliveRef.current || attemptRef.current !== attempt) return;
        const localMessage = errorMessage(localErr);
        failures.push({
          name,
          message: serverMessage
            ? `${serverMessage}. ${localMessage}`.replace(/\.\s*\./g, ".")
            : localMessage || "no text was found; try a sharper, closer image with good light",
        });
      } finally {
        if (aliveRef.current && attemptRef.current === attempt) setStageLabel(null);
      }
    }
    if (!aliveRef.current || attemptRef.current !== attempt) return;
    abortRef.current = null;
    const combined = combinePhotoText(texts);
    const uniqueCount = new Set(texts.map((item) => item.trim())).size;
    setReading(false);
    if (combined) onTextRef.current(combined);
    if (failures.length > 0) setError(describeFailures(failures));
    const warningText = warnings.length > 0 ? ` ${warnings.join(" ")}` : "";
    const stopLabel = processed === 0
      ? (texts.length > 0 ? "Reading was stopped early." : "Reading was stopped before any page was read.")
      : `Reading stopped after ${processed} of ${jobs.length} ${hadPdf ? "pages" : "photos"}.`;
    if (combined) {
      const pulled = uniqueCount === 1
        ? (hadPdf ? "your PDF" : "your photo")
        : jobs.length === 0 && selectablePdfReads > 1
          ? `${selectablePdfReads} PDFs`
          : hadPdf ? `${uniqueCount} pages` : `${uniqueCount} photos`;
      const localNote = localReads > 0 ? " Read on this device when the server OCR did not return text." : "";
      const directNote = selectablePdfReads > 0 ? " Copied from the PDF's own text." : "";
      setNote({
        mock,
        message: mock
          ? (mockNotice || "Mock OCR cannot read photos or PDF pages. Sample text was filled in below — edit it before you generate.") + warningText
          : stopped
            ? `${stopLabel} Text was pulled from ${pulled}.${localNote}${directNote} Fix any mistakes before you generate.${warningText}`
            : `Text was pulled from ${pulled}.${localNote}${directNote} Fix any mistakes before you generate.${warningText}`,
      });
    } else if (stopped) {
      setNote({ mock: false, message: `${stopLabel} No new text was added.` });
    }
    if (inputRef.current) inputRef.current.value = "";
  };

  const busyLabel =
    stageLabel ??
    (progress && progress.total > 1
      ? `Reading photo ${progress.current} of ${progress.total}…`
      : "Reading photo…");

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={busy}
          disabled={disabled}
          icon={!busy ? <Camera className="h-3.5 w-3.5" aria-hidden="true" /> : undefined}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? busyLabel : "Upload photos"}
        </Button>
        {busy && (
          <Button type="button" variant="ghost" size="sm" onClick={stopReading}>
            Stop
          </Button>
        )}
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif,application/pdf,.pdf"
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => void onFilesChosen(event.target.files)}
        />
        <span className="text-[11px] leading-relaxed text-muted">Pick photos or a PDF · PNG, JPG, WebP, HEIC, or PDF · PDF text is copied first; scanned PDF pages are read in your browser (first 10 pages) · up to 25 MB each</span>
      </div>
      {error && (
        <div role="alert" className="mt-2.5">
          <InlineNotice tone="danger">{error}</InlineNotice>
        </div>
      )}
      {note && (
        <div role="status" className="mt-2.5">
          <InlineNotice tone={note.mock ? "mock" : "info"}>{note.message}</InlineNotice>
        </div>
      )}
    </div>
  );
}
