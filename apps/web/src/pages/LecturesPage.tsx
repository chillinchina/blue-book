import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertCircle, ArrowLeft, ArrowRight, BookOpen, Bookmark, CalendarDays, CheckCircle2, Clock,
  FileText, Layers, ListChecks, Loader2, Mic, Pause, Play, Plus, Radio, RotateCcw, Search,
  Sparkles, Square, Trash2, Upload, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { convertAudioForProvider } from "../lib/audioConvert";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill } from "../components/ui";
import { cn, formatClock, formatDate, timeAgo, uid } from "../lib/utils";

interface LectureSummary {
  id: string;
  title: string;
  className: string;
  durationSec: number;
  status: string;
  summary: string;
  createdAt: string;
  segmentCount: number;
  bookmarks: number;
  deckId: string | null;
  quizId: string | null;
  eventId: string | null;
  noteCount: number;
}

interface TempBookmark {
  id: string;
  timeSec: number;
  label: string;
}

type Phase = "form" | "recording" | "paused" | "uploading";

interface PendingUpload {
  blob: Blob;
  filename: string;
  durationSec: number;
  bookmarks: TempBookmark[];
}

const PIPELINE_STEPS = [
  "Uploading your recording…",
  "Transcribing speech with timestamps…",
  "Writing your study guide…",
  "Making flashcards from the lecture…",
  "Building a practice quiz…",
  "Scheduling a review reminder…",
];

const DEMO_TITLE = "Mitosis and the Cell Cycle";
const DEMO_CLASS = "BIOL 201";
const MAX_UPLOAD_MB = 80;

function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  return secs >= 5 ? `${mins}m ${secs}s` : `${mins} min`;
}

function pickAudioMime(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/mpeg"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

function extensionForMime(mime: string, fallbackName?: string): string {
  if (fallbackName) {
    const match = /\.([a-z0-9]{2,5})$/i.exec(fallbackName);
    if (match) return match[1].toLowerCase();
  }
  const clean = (mime || "").toLowerCase();
  if (clean.includes("webm")) return "webm";
  if (clean.includes("mp4") || clean.includes("m4a") || clean.includes("aac")) return "mp4";
  if (clean.includes("ogg")) return "ogg";
  if (clean.includes("wav")) return "wav";
  if (clean.includes("mpeg")) return "mp3";
  return "webm";
}

function microphoneErrorMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name ?? "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Microphone access was blocked. Allow microphone permission for this site (the lock icon in the address bar), then try again. You can also upload a recording instead.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone was found on this device. Plug one in, or upload an audio or video file instead.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Your microphone is busy in another app or could not start. Close the other app and try again.";
  }
  if (name === "OverconstrainedError") {
    return "Your microphone does not support the requested settings. Try uploading a file instead.";
  }
  return "Could not start recording. Check that a microphone is connected and allowed, or upload a file instead.";
}

/** Read a media file's duration in the browser. Resolves 0 when it cannot be read. */
function readMediaDuration(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") { resolve(0); return; }
    const url = URL.createObjectURL(file);
    const el = document.createElement("video");
    let settled = false;
    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      el.removeAttribute("src");
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(0), 4000);
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      const value = Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration) : 0;
      finish(value);
    };
    el.onerror = () => finish(0);
    el.src = url;
  });
}

export default function LecturesPage() {
  useDocumentTitle("Lectures");
  const navigate = useNavigate();
  const { provider, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, loading, error, reload, setData } = useApi<{ lectures: LectureSummary[] }>("/api/lectures");
  const [query, setQuery] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<LectureSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  // ----------------------------- Recorder state -----------------------------
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("form");
  const [title, setTitle] = useState("");
  const [className, setClassName] = useState("");
  const [titleError, setTitleError] = useState("");
  const [recError, setRecError] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [tempBookmarks, setTempBookmarks] = useState<TempBookmark[]>([]);
  const [pendingUpload, setPendingUpload] = useState<PendingUpload | null>(null);
  const [busyStep, setBusyStep] = useState(0);
  const [demoBusy, setDemoBusy] = useState(false);

  const titleRef = useRef(title);
  const classRef = useRef(className);
  const bookmarksRef = useRef<TempBookmark[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const segmentStartRef = useRef(0);
  const accumulatedRef = useRef(0);
  const pendingRef = useRef<PendingUpload | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stepTimerRef = useRef<number | undefined>(undefined);
  const mountedRef = useRef(true);

  titleRef.current = title;
  classRef.current = className;
  bookmarksRef.current = tempBookmarks;
  pendingRef.current = pendingUpload;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearInterval(stepTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.onstop = null;
        try { recorderRef.current.stop(); } catch { /* ignore */ }
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, []);

  // The timer only runs while actively recording; pauses freeze the clock.
  useEffect(() => {
    if (phase !== "recording") return;
    const tick = () => {
      if (segmentStartRef.current > 0) {
        setElapsed(accumulatedRef.current + (Date.now() - segmentStartRef.current));
      }
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [phase]);

  const currentElapsedMs = () => accumulatedRef.current + (segmentStartRef.current > 0 ? Date.now() - segmentStartRef.current : 0);

  const resetRecorderState = () => {
    window.clearInterval(stepTimerRef.current);
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.onstop = null;
      try { recorderRef.current.stop(); } catch { /* ignore */ }
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    segmentStartRef.current = 0;
    accumulatedRef.current = 0;
    setPhase("form");
    setElapsed(0);
    setTempBookmarks([]);
    setPendingUpload(null);
    setRecError("");
    setUploadError("");
    setTitle("");
    setClassName("");
    setTitleError("");
    setBusyStep(0);
  };

  const openRecorder = () => {
    resetRecorderState();
    setRecorderOpen(true);
  };

  // Deep link: /lectures?new=1 opens the recorder.
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      openRecorder();
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCloseRecorder = () => {
    if (phase === "uploading") {
      toast("Your lecture is still processing. Keep this window open for a moment.", "info");
      return;
    }
    resetRecorderState();
    setRecorderOpen(false);
  };

  // ----------------------------- Upload pipeline ----------------------------
  const submitUpload = async (pending: PendingUpload) => {
    setUploadError("");
    setRecError("");
    setPhase("uploading");
    setBusyStep(0);
    window.clearInterval(stepTimerRef.current);
    stepTimerRef.current = window.setInterval(() => setBusyStep((value) => Math.min(PIPELINE_STEPS.length - 1, value + 1)), 1400);

    try {
      // Browser recordings are often WebM. Convert to WAV so the keyless free provider can transcribe them.
      let prepared: { blob: Blob; filename: string; durationSec: number };
      try {
        prepared = await convertAudioForProvider(pending.blob, pending.filename);
      } catch (convertError) {
        window.clearInterval(stepTimerRef.current);
        if (!mountedRef.current) return;
        setUploadError(errorMessage(convertError));
        setPendingUpload(null);
        setPhase("form");
        return;
      }
      const form = new FormData();
      const fallbackExt = extensionForMime(pending.blob.type);
      const filename = prepared.filename.includes(".") ? prepared.filename : `${prepared.filename}.${fallbackExt}`;
      form.append("media", new File([prepared.blob], filename, { type: prepared.blob.type || "audio/wav" }));
      form.append("title", titleRef.current.trim() || "Recorded lecture");
      form.append("className", classRef.current.trim());
      const durationSec = Math.max(0, Math.round(prepared.durationSec || pending.durationSec));
      form.append("durationSec", String(durationSec));

      const result = await api<{ lecture: { id: string } }>("/api/lectures", { method: "POST", formData: form, queue: false, cache: false });
      const lectureId = result.lecture?.id;

      // Save any moments bookmarked while recording.
      if (lectureId && pending.bookmarks.length > 0) {
        try {
          await api(`/api/lectures/${lectureId}`, { method: "PATCH", body: { bookmarks: pending.bookmarks }, queue: false });
        } catch {
          // The lecture itself exists; losing a bookmark should not block it.
        }
      }
      window.clearInterval(stepTimerRef.current);
      if (!mountedRef.current) return;
      resetRecorderState();
      setRecorderOpen(false);
      toast("Lecture ready: transcript, study guide, cards, quiz and reminder.", "success");
      if (lectureId) navigate(`/lectures/${lectureId}`);
      else reload();
    } catch (err) {
      window.clearInterval(stepTimerRef.current);
      const message = errorMessage(err);
      setUploadError(message || "The lecture could not be processed. Please try again.");
      setPendingUpload(pending);
      setPhase("form");
    }
  };

  // --------------------------------- Record ---------------------------------
  const startRecording = async () => {
    setRecError("");
    setUploadError("");
    if (title.trim().length > 160) {
      setTitleError("Keep the title under 160 characters.");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setRecError("This browser cannot record audio here. Recording needs a recent browser on HTTPS or localhost. Upload an audio or video file instead.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setRecError("This browser does not support in-browser recording. Try Chrome, Edge, Firefox, or Safari, or upload an audio or video file instead.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      setRecError(microphoneErrorMessage(err));
      return;
    }
    try {
      const mime = pickAudioMime();
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      streamRef.current = stream;
      chunksRef.current = [];
      setTempBookmarks([]);
      bookmarksRef.current = [];
      setPendingUpload(null);
      accumulatedRef.current = 0;
      segmentStartRef.current = Date.now();
      setElapsed(0);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        segmentStartRef.current = 0;
        accumulatedRef.current = 0;
        setPhase("form");
        setRecError("Recording stopped because of a microphone error. Try again, or upload a file instead.");
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        segmentStartRef.current = 0;
        const mimeType = recorder.mimeType || mime || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];
        const durationSec = Math.max(0, Math.round(accumulatedRef.current / 1000));
        accumulatedRef.current = 0;
        if (blob.size === 0) {
          setPhase("form");
          setElapsed(0);
          setRecError("The recording was empty. Check your microphone, speak for a few seconds, and try again.");
          return;
        }
        const pending: PendingUpload = {
          blob,
          filename: `lecture-recording.${extensionForMime(mimeType)}`,
          durationSec,
          bookmarks: bookmarksRef.current,
        };
        setPendingUpload(pending);
        void submitUpload(pending);
      };

      recorder.start(1000);
      setPhase("recording");
    } catch (err) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      recorderRef.current = null;
      setRecError(microphoneErrorMessage(err));
    }
  };

  const pauseRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    try {
      recorder.pause();
      accumulatedRef.current += Date.now() - segmentStartRef.current;
      segmentStartRef.current = 0;
      setElapsed(accumulatedRef.current);
      setPhase("paused");
    } catch {
      setRecError("Could not pause the recording. You can stop it and try again.");
    }
  };

  const resumeRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "paused") return;
    try {
      recorder.resume();
      segmentStartRef.current = Date.now();
      setPhase("recording");
    } catch {
      setRecError("Could not resume the recording. Stop and upload what you have.");
    }
  };

  const addTempBookmark = () => {
    if (phase !== "recording" && phase !== "paused") return;
    const timeSec = Math.max(0, Math.floor(currentElapsedMs() / 1000));
    const next: TempBookmark = { id: uid("bm"), timeSec, label: `Bookmark at ${formatClock(timeSec)}` };
    bookmarksRef.current = [...bookmarksRef.current, next].sort((a, b) => a.timeSec - b.timeSec);
    setTempBookmarks(bookmarksRef.current);
  };

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.state === "recording" && segmentStartRef.current > 0) {
      accumulatedRef.current += Date.now() - segmentStartRef.current;
    }
    segmentStartRef.current = 0;
    setElapsed(accumulatedRef.current);
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {
      setRecError("Could not finish the recording. Please try again.");
      setPhase("form");
    }
  };

  // ------------------------------- File upload ------------------------------
  const handleFileChosen = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setRecError("");
    setUploadError("");
    if (!/^(audio|video)\//.test(file.type)) {
      setRecError("Pick an audio or video file, like an MP3, M4A, WebM, MP4, or MOV.");
      return;
    }
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setRecError(`That file is larger than ${MAX_UPLOAD_MB} MB. Split it into shorter parts, or record directly in the browser.`);
      return;
    }
    if (title.trim().length > 160) {
      setTitleError("Keep the title under 160 characters.");
      return;
    }
    if (!titleRef.current.trim()) {
      const guessed = file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").trim();
      const nextTitle = guessed.slice(0, 160) || "Uploaded lecture";
      setTitle(nextTitle);
      titleRef.current = nextTitle;
    }
    const durationSec = await readMediaDuration(file);
    const pending: PendingUpload = { blob: file, filename: file.name, durationSec, bookmarks: [] };
    setTempBookmarks([]);
    bookmarksRef.current = [];
    setPendingUpload(pending);
    void submitUpload(pending);
  };

  // --------------------------------- Demo -----------------------------------
  const runDemo = async () => {
    setRecError("");
    setUploadError("");
    setDemoBusy(true);
    try {
      const demoTitle = titleRef.current.trim() || DEMO_TITLE;
      const demoClass = classRef.current.trim() || DEMO_CLASS;
      const result = await api<{ lecture: { id: string } }>("/api/lectures", {
        method: "POST",
        body: { title: demoTitle, className: demoClass, durationSec: 600 },
        queue: false,
        cache: false,
      });
      resetRecorderState();
      setRecorderOpen(false);
      toast("Demo lecture created: 10-minute mock transcript with study guide, cards, quiz and reminder.", "success");
      navigate(`/lectures/${result.lecture.id}`);
    } catch (err) {
      const message = errorMessage(err);
      setRecError(message || "Could not create the demo lecture. Please try again.");
    } finally {
      setDemoBusy(false);
    }
  };

  // ------------------------------ List actions ------------------------------
  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/api/lectures/${deleteTarget.id}`, { method: "DELETE" });
      setData((current) => (current ? { lectures: current.lectures.filter((item) => item.id !== deleteTarget.id) } : current));
      toast(`“${deleteTarget.title}” deleted. Its cards stay in their deck.`, "success");
      setDeleteTarget(null);
      reload();
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeleting(false);
    }
  };

  const lectures = data?.lectures ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return lectures;
    return lectures.filter((lecture) => `${lecture.title} ${lecture.className} ${lecture.summary}`.toLowerCase().includes(q));
  }, [lectures, query]);

  const mock = provider.mock;
  const isRecording = phase === "recording" || phase === "paused";
  const recordingSeconds = elapsed / 1000;
  const canRetry = Boolean(pendingUpload) && phase === "form";

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Lectures, turned into study kits."
        description="Record a class or upload an audio or video file. Blue Book transcribes it with timestamps, then builds a study guide, flashcards, a practice quiz, and a review reminder."
        actions={
          <>
            {mock && (
              <Button variant="secondary" icon={<Sparkles className="h-4 w-4 text-primary" />} loading={demoBusy} onClick={() => void runDemo()}>
                Try a demo lecture
              </Button>
            )}
            <Button icon={<Mic className="h-4 w-4" />} onClick={openRecorder}>
              Record or upload
            </Button>
          </>
        }
      />

      {mock && (
        <InlineNotice tone="mock" className="mb-5">
          <strong className="font-semibold">Mock transcription is on.</strong> Recordings and uploads are stored, but the transcript, study guide, and cards come from a clearly labelled sample script based on your lecture title. The mock cannot listen to real audio. Add a real AI key on the server (see README) to transcribe speech and get feedback on your actual recording.
        </InlineNotice>
      )}

      {lectures.length > 0 && (
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search lectures…" className="input pl-9" aria-label="Search lectures" />
          </div>
          <p className="text-xs font-medium text-muted">
            {lectures.length} lecture{lectures.length === 1 ? "" : "s"} · {lectures.reduce((sum, lecture) => sum + lecture.segmentCount, 0)} transcript segments
          </p>
        </div>
      )}

      {loading && !data && <LoadingState rows={3} label="Loading your lectures" />}
      {error && !data && <ErrorState message={error} onRetry={reload} />}

      {data && lectures.length === 0 && (
        <EmptyState
          icon={<Mic className="h-6 w-6" />}
          title="No lectures yet"
          description="Record a class in the browser, upload a recording, or run a demo lecture to see the whole pipeline: transcript → study guide → flashcards → quiz → calendar reminder."
          action={
            <>
              <Button icon={<Mic className="h-4 w-4" />} onClick={openRecorder}>Record your first lecture</Button>
              {mock && <Button variant="secondary" icon={<Sparkles className="h-4 w-4" />} loading={demoBusy} onClick={() => void runDemo()}>Try a demo lecture</Button>}
            </>
          }
        />
      )}

      {data && lectures.length > 0 && filtered.length === 0 && (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title={`No lectures match “${query.trim()}”`}
          description="Try a shorter search, or clear the filter to see every lecture."
          action={<Button variant="secondary" onClick={() => setQuery("")}>Clear search</Button>}
        />
      )}

      {data && filtered.length > 0 && (
        <div className="space-y-4">
          {filtered.map((lecture) => {
            const ready = lecture.status === "ready";
            const failed = lecture.status === "error" || lecture.status === "failed";
            const processing = !ready && !failed;
            return (
              <article key={lecture.id} className="card p-5 transition hover:border-primary/30 sm:p-6">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex min-w-0 flex-1 items-start gap-3.5">
                    <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl", ready ? "bg-primary text-primary-ink" : failed ? "bg-danger/10 text-danger" : "bg-lemon text-[#12151f]")}>
                      {failed ? <AlertCircle className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {lecture.className && <Pill tone="primary">{lecture.className}</Pill>}
                        {ready && <Pill tone="success">Ready</Pill>}
                        {processing && <Pill tone="lemon">Processing…</Pill>}
                        {failed && <Pill tone="danger">Couldn’t process</Pill>}
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
                          <Clock className="h-3 w-3" aria-hidden="true" /> {formatDuration(lecture.durationSec)}
                        </span>
                      </div>
                      <h2 className="mt-2 text-[18px] font-bold leading-snug tracking-[-0.01em] text-ink">
                        <Link to={`/lectures/${lecture.id}`} className="hover:text-primary hover:underline hover:underline-offset-2">
                          {lecture.title}
                        </Link>
                      </h2>
                      <p className="mt-1 text-xs text-muted">
                        {formatDate(lecture.createdAt, { weekday: "short", year: "numeric" })} · {timeAgo(lecture.createdAt)} · {lecture.segmentCount} segment{lecture.segmentCount === 1 ? "" : "s"}{lecture.noteCount > 0 ? ` · ${lecture.noteCount} note${lecture.noteCount === 1 ? "" : "s"}` : ""}{lecture.bookmarks > 0 ? ` · ${lecture.bookmarks} bookmark${lecture.bookmarks === 1 ? "" : "s"}` : ""}
                      </p>
                      {lecture.summary && <p className="mt-2.5 line-clamp-2 max-w-3xl text-sm leading-relaxed text-muted">{lecture.summary}</p>}

                      {/* Pipeline chips */}
                      <ul className="mt-3.5 flex flex-wrap items-center gap-1.5" aria-label="Study kit pieces">
                        <PipelineChip done={ready && lecture.segmentCount > 0} icon={<FileText className="h-3 w-3" />} label="Transcript" href={ready ? `/lectures/${lecture.id}` : undefined} />
                        <PipelineChip done={ready} icon={<BookOpen className="h-3 w-3" />} label="Study guide" href={ready ? `/lectures/${lecture.id}` : undefined} />
                        <PipelineChip done={Boolean(lecture.deckId)} icon={<Layers className="h-3 w-3" />} label={lecture.deckId ? "Flashcards" : "No cards"} href={lecture.deckId ? `/flashcards/${lecture.deckId}` : undefined} />
                        <PipelineChip done={Boolean(lecture.quizId)} icon={<ListChecks className="h-3 w-3" />} label={lecture.quizId ? "Practice quiz" : "No quiz"} href={lecture.quizId ? `/quizzes/${lecture.quizId}` : undefined} />
                        <PipelineChip done={Boolean(lecture.eventId)} icon={<CalendarDays className="h-3 w-3" />} label={lecture.eventId ? "Review reminder" : "No reminder"} href={lecture.eventId ? "/calendar" : undefined} />
                      </ul>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2 lg:flex-col lg:items-stretch">
                    <Link to={`/lectures/${lecture.id}`} className="btn-primary btn-sm">
                      Open study kit <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                    <div className="flex gap-1.5">
                      {lecture.deckId && <Link to={`/flashcards/${lecture.deckId}/study`} className="btn-secondary btn-sm flex-1">Study cards</Link>}
                      {lecture.quizId && <Link to={`/quizzes/${lecture.quizId}`} className="btn-secondary btn-sm flex-1">Take quiz</Link>}
                      <button type="button" onClick={() => setDeleteTarget(lecture)} className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete lecture: ${lecture.title}`}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="mt-6 flex items-start gap-2.5 rounded-2xl border border-line bg-paper/50 px-4 py-3 text-xs leading-relaxed text-muted">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        <p>
          <strong className="font-semibold text-ink">Before you record:</strong> recording laws differ by place and school. Ask your instructor before recording a class, and don’t share recordings of other people without their permission. Recordings you make here stay in your account and are never shared automatically.
        </p>
      </div>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => { if (!deleting) setDeleteTarget(null); }} onConfirm={confirmDelete} title="Delete this lecture?" confirmLabel="Delete lecture" busy={deleting}>
        <p>“{deleteTarget?.title}” will be removed, along with its transcript, study guide, notes, bookmarks, and stored audio. Flashcards already made from it stay in their deck, and the calendar reminder stays on your calendar.</p>
      </ConfirmDialog>

      {/* ============================ Recorder modal ============================ */}
      <Modal
        open={recorderOpen}
        onClose={handleCloseRecorder}
        title={isRecording ? (phase === "paused" ? "Recording paused" : "Recording lecture") : phase === "uploading" ? "Building your study kit" : "Record or upload a lecture"}
        description={
          phase === "uploading"
            ? "Keep this tab open while Blue Book transcribes your lecture and builds the study kit."
            : isRecording
              ? "Bookmark important moments as you listen. Closing this window cancels the recording."
              : "Use your device’s microphone, upload an existing file, or try a demo lecture."
        }
        size="lg"
        hideClose={phase === "uploading"}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,video/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => void handleFileChosen(event)}
        />

        {/* Title + class fields are locked while recording or uploading. */}
        {(phase === "form" || isRecording) && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Lecture title" htmlFor="lecture-title" error={titleError} hint="Used to label the transcript, cards, quiz, and reminder.">
              <Input
                id="lecture-title"
                value={title}
                onChange={(event) => { setTitle(event.target.value); setTitleError(""); }}
                placeholder={mock ? "e.g. Mitosis and the Cell Cycle" : "e.g. Lecture 7: Cell Division"}
                maxLength={160}
                invalid={Boolean(titleError)}
                disabled={isRecording}
              />
            </Field>
            <Field label="Class or course" htmlFor="lecture-class" optional hint="Shown as a tag so you can filter later.">
              <Input
                id="lecture-class"
                value={className}
                onChange={(event) => setClassName(event.target.value)}
                placeholder="e.g. BIOL 201"
                maxLength={80}
                disabled={isRecording}
              />
            </Field>
          </div>
        )}

        {/* ------------------------------ Recording UI ----------------------------- */}
        {isRecording && (
          <div className="mt-5">
            {recError && <InlineNotice tone="danger" className="mb-4">{recError}</InlineNotice>}
            <div className="card-ink p-5 sm:p-6">
              <div className="relative z-10 flex flex-col items-center text-center">
                <span className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-[0.16em]", phase === "paused" ? "border-white/20 bg-white/10 text-white/70" : "border-[#ffb4a2]/40 bg-[#ffb4a2]/15 text-[#ffd6c9]")}>
                  <span className={cn("h-2 w-2 rounded-full", phase === "paused" ? "bg-white/50" : "animate-pulse bg-[#ff7a59]")} aria-hidden="true" />
                  {phase === "paused" ? "Paused" : "Recording"}
                </span>
                <p className="mt-3 select-none font-display text-6xl leading-none tabular-nums text-white sm:text-7xl" aria-live="off">
                  {formatClock(recordingSeconds)}
                </p>
                <p className="mt-2 text-xs text-white/55">Elapsed recording time. Audio stays on this device until you stop.</p>

                {/* Decorative level bars */}
                <div className="mt-4 flex h-8 items-center gap-1" aria-hidden="true">
                  {[10, 18, 26, 14, 30, 22, 12, 24, 16, 28, 12, 20, 10, 24, 16, 8, 18, 12, 26, 14, 20, 10].map((height, index) => (
                    <span key={index} className={cn("w-1.5 rounded-full", phase === "paused" ? "bg-white/20" : "animate-pulse bg-[#ffe45c]")} style={{ height: `${phase === "paused" ? 4 : height}px`, animationDelay: `${index * 70}ms` }} />
                  ))}
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  {phase === "recording" ? (
                    <button type="button" onClick={pauseRecording} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/15">
                      <Pause className="h-4 w-4" aria-hidden="true" /> Pause
                    </button>
                  ) : (
                    <button type="button" onClick={resumeRecording} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/15">
                      <Play className="h-4 w-4" aria-hidden="true" /> Resume
                    </button>
                  )}
                  <button type="button" onClick={addTempBookmark} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/15">
                    <Bookmark className="h-4 w-4 text-[#ffe45c]" aria-hidden="true" /> Bookmark moment
                  </button>
                  <button type="button" onClick={stopRecording} className="inline-flex items-center gap-2 rounded-xl bg-[#ffe45c] px-4 py-2.5 text-sm font-bold text-[#12151f] shadow-[0_2px_0_rgba(0,0,0,0.35)] transition hover:brightness-95">
                    <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" /> Stop & transcribe
                  </button>
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-white/50">
                  “Bookmark moment” marks this timestamp so you can jump back to it later. Typing notes while you listen happens on the lecture page.
                </p>
              </div>
            </div>

            {tempBookmarks.length > 0 && (
              <div className="mt-4">
                <p className="section-label mb-2">Bookmarks in this recording</p>
                <ul className="flex flex-wrap gap-2">
                  {tempBookmarks.map((bookmark) => (
                    <li key={bookmark.id} className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/[0.06] px-2.5 py-1 text-xs font-semibold text-primary">
                      <Bookmark className="h-3 w-3" aria-hidden="true" /> {formatClock(bookmark.timeSec)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {recError && (
              <Button variant="secondary" className="mt-4" onClick={startRecording}>Restart microphone</Button>
            )}
            <div className="mt-4 flex justify-end">
              <Button variant="ghost" onClick={handleCloseRecorder}>Cancel recording</Button>
            </div>
          </div>
        )}

        {/* ------------------------------ Uploading UI ----------------------------- */}
        {phase === "uploading" && (
          <div className="py-6 text-center" role="status" aria-live="polite">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-primary/10 text-primary">
              <Loader2 className="h-8 w-8 animate-spin" aria-hidden="true" />
            </span>
            <p className="mt-4 font-display text-3xl leading-tight text-ink">{PIPELINE_STEPS[busyStep]}</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
              This usually takes a few seconds. Keep this window open. {mock && "With the mock provider, the transcript is a labelled sample script for your title."}
            </p>
            <ol className="mx-auto mt-5 grid max-w-md gap-2 text-left">
              {PIPELINE_STEPS.slice(1).map((step, index) => {
                const stepIndex = index + 1;
                const done = busyStep > stepIndex;
                const active = busyStep === stepIndex;
                return (
                  <li key={step} className={cn("flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm transition", active ? "border-primary/35 bg-primary/[0.06] font-semibold text-ink" : done ? "border-line bg-paper/50 text-muted" : "border-line/60 text-faint")}>
                    {done ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" /> : active ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" /> : <span className="h-4 w-4 shrink-0 rounded-full border border-line" aria-hidden="true" />}
                    {step}
                  </li>
                );
              })}
            </ol>
          </div>
        )}

        {/* -------------------------------- Form UI -------------------------------- */}
        {phase === "form" && (
          <div className="mt-5">
            {recError && <InlineNotice tone="danger" className="mb-4">{recError}</InlineNotice>}
            {uploadError && (
              <InlineNotice
                tone="danger"
                className="mb-4"
                action={canRetry ? (
                  <button type="button" onClick={() => pendingUpload && void submitUpload(pendingUpload)} className="btn-secondary btn-sm shrink-0">
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Try again
                  </button>
                ) : undefined}
              >
                <strong className="font-semibold">That didn’t finish.</strong> {uploadError}
                {pendingUpload && <span className="mt-1 block text-xs opacity-80">Your {pendingUpload.blob.type.startsWith("video/") ? "recording" : "file"} is still here. Retry the upload, or record/choose another file.</span>}
              </InlineNotice>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col rounded-2xl border-2 border-primary/25 bg-primary/[0.04] p-4">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-ink"><Mic className="h-5 w-5" aria-hidden="true" /></span>
                <h3 className="mt-3 text-sm font-bold text-ink">Record in browser</h3>
                <p className="mt-1 flex-1 text-xs leading-relaxed text-muted">Uses your device’s microphone. Press pause any time, and bookmark moments as the lecture happens. Recordings are converted to WAV in your browser so the free provider can transcribe them; up to about 15 minutes fits without a key.</p>
                <Button className="mt-3 w-full" icon={<Radio className="h-4 w-4" />} onClick={() => void startRecording()}>
                  Start recording
                </Button>
              </div>

              <div className="flex flex-col rounded-2xl border border-line bg-paper/40 p-4">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface text-ink"><Upload className="h-5 w-5" aria-hidden="true" /></span>
                <h3 className="mt-3 text-sm font-bold text-ink">Upload audio or video</h3>
                <p className="mt-1 flex-1 text-xs leading-relaxed text-muted">MP3, M4A, WAV, WebM, OGG, MP4, MOV, and similar files up to {MAX_UPLOAD_MB} MB. The file is stored privately in your account.</p>
                <Button variant="secondary" className="mt-3 w-full" icon={<Upload className="h-4 w-4" />} onClick={() => fileInputRef.current?.click()}>
                  Choose a file
                </Button>
              </div>
            </div>

            {mock && (
              <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-dashed border-line bg-lemon/30 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lemon text-[#12151f]"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
                  <div>
                    <p className="text-sm font-bold text-ink">Try a demo lecture</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">A 10-minute mock lecture with a sample transcript, study guide, at least 5 flashcards, a quiz, and a review reminder. Uses your title and class if filled in.</p>
                  </div>
                </div>
                <Button variant="ink" className="shrink-0" loading={demoBusy} onClick={() => void runDemo()}>
                  {demoBusy ? "Building…" : "Run demo"}
                </Button>
              </div>
            )}

            <InlineNotice tone="info" className="mt-4">
              <strong className="font-semibold">What happens next:</strong> the transcript gets timestamps, then Blue Book writes a study guide, flashcards, a practice quiz, and a review reminder on your calendar. {mock ? "The mock provider builds these from a sample script, not from your actual audio." : "Real transcription runs on the server with your configured provider."}
            </InlineNotice>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">
              Only record people who know and agree. Recording laws and school policies differ by place. Closing this window cancels an in-progress recording.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}

function PipelineChip({ done, icon, label, href }: { done: boolean; icon: React.ReactNode; label: string; href?: string }) {
  const classes = cn(
    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition",
    done ? "border-line bg-paper/70 text-ink" : "border-dashed border-line bg-transparent text-faint",
    href && "hover:border-primary/45 hover:text-primary",
  );
  const content = (
    <>
      <span className={done ? "text-success" : "text-faint"} aria-hidden="true">{done ? <CheckCircle2 className="h-3 w-3" /> : icon}</span>
      {label}
    </>
  );
  if (href) return <li><Link to={href} className={classes} title={done ? `Open ${label.toLowerCase()}` : undefined}>{content}</Link></li>;
  return <li><span className={classes} title={done ? undefined : `${label.replace(/^No /, "")} was not created for this lecture.`}>{content}</span></li>;
}
