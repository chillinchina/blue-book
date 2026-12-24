import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle, ArrowLeft, ArrowRight, BookOpen, Bookmark, CalendarDays, Check, CheckCircle2,
  Clock, Copy, Download, ExternalLink, FileText, GraduationCap, Info, Layers, ListChecks,
  Loader2, Mic, Pause, Pencil, Play, Plus, RotateCcw, Search, SkipBack, SkipForward, Sparkles,
  Trash2, Volume2, VolumeX, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage, withToken } from "../lib/api";
import { Button, Card, ConfirmDialog, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, Pill, SectionTitle } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { cn, downloadBlob, formatClock, formatDate, safeFilename, speak, speechSupported, stopSpeaking, timeAgo, uid } from "../lib/utils";

interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

interface StudyGuide {
  keyTerms: { term: string; definition: string }[];
  examQuestions: { question: string; type: string; why: string }[];
  summary: string;
}

interface LectureNote {
  id: string;
  text: string;
  timeSec: number;
  createdAt: string;
}

interface LectureBookmark {
  id: string;
  timeSec: number;
  label: string;
}

interface LectureDetail {
  id: string;
  title: string;
  className: string;
  durationSec: number;
  status: string;
  transcript: TranscriptSegment[];
  transcriptText: string;
  studyGuide: StudyGuide | null;
  summary: string;
  bookmarks: LectureBookmark[];
  notes: LectureNote[];
  audioUrl: string | null;
  deckId: string | null;
  quizId: string | null;
  eventId: string | null;
  createdAt: string;
  updatedAt: string;
}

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

/** Highlight search terms inside transcript text without injecting HTML. */
function HighlightText({ text, query }: { text: string; query: string }) {
  const terms = Array.from(new Set((query.trim().toLowerCase().match(/[a-z0-9]{2,}/g) ?? [])));
  if (terms.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, index) =>
        terms.includes(part.toLowerCase()) ? (
          <mark key={index} className="rounded bg-lemon px-0.5 text-[#12151f]">{part}</mark>
        ) : (
          <React.Fragment key={index}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

function buildStudyGuideMarkdown(lecture: LectureDetail): string {
  const lines: string[] = [];
  lines.push(`# ${lecture.title}`, "");
  const meta = [lecture.className, formatDate(lecture.createdAt, { weekday: "long", year: "numeric" }), lecture.durationSec > 0 ? formatDuration(lecture.durationSec) : ""].filter(Boolean);
  if (meta.length > 0) lines.push(`*${meta.join(" · ")}*`, "");
  const guide = lecture.studyGuide;
  lines.push("## Summary", "", guide?.summary || lecture.summary || "No summary was generated.", "");
  if (guide?.keyTerms?.length) {
    lines.push("## Key terms", "");
    for (const item of guide.keyTerms) lines.push(`- **${item.term}**: ${item.definition}`);
    lines.push("");
  }
  if (guide?.examQuestions?.length) {
    lines.push("## Likely exam questions", "");
    guide.examQuestions.forEach((item, index) => {
      lines.push(`${index + 1}. ${item.question}${item.type ? ` *(${item.type})*` : ""}${item.why ? ` — ${item.why}` : ""}`);
    });
    lines.push("");
  }
  if (lecture.bookmarks.length > 0) {
    lines.push("## Bookmarks", "");
    for (const bookmark of [...lecture.bookmarks].sort((a, b) => a.timeSec - b.timeSec)) lines.push(`- [${formatClock(bookmark.timeSec)}] ${bookmark.label}`);
    lines.push("");
  }
  if (lecture.notes.length > 0) {
    lines.push("## My timestamped notes", "");
    for (const note of [...lecture.notes].sort((a, b) => a.timeSec - b.timeSec)) lines.push(`- **[${formatClock(note.timeSec)}]** ${note.text.replace(/\n+/g, " ")}`);
    lines.push("");
  }
  if (lecture.transcript.length > 0) {
    lines.push("## Transcript", "");
    for (const segment of lecture.transcript) lines.push(`**[${formatClock(segment.start)}]** ${segment.text}`, "");
  }
  lines.push("---", "", "Generated with Blue Book. Check key terms and exam questions against your course material.");
  return lines.join("\n");
}

export default function LectureDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { provider, toast, settings } = useApp();
  const { data, loading, error, reload, setData } = useApi<{ lecture: LectureDetail }>(id ? `/api/lectures/${id}` : null, [id]);
  const lecture = data?.lecture;

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  // Timestamped notes
  const [noteText, setNoteText] = useState("");
  const [noteError, setNoteError] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);

  // Bookmarks
  const [bookmarkLabel, setBookmarkLabel] = useState("");
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [deletingBookmarkId, setDeletingBookmarkId] = useState<string | null>(null);

  // Edit details
  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editClass, setEditClass] = useState("");
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [editBusy, setEditBusy] = useState(false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const segmentRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const listenToggleRef = useRef(false);

  useDocumentTitle(lecture?.title || "Lecture");

  useEffect(() => {
    stopSpeaking();
    setSpeaking(false);
    setSelectedIndex(null);
    setCurrentTime(0);
    setPlaying(false);
    setAudioError("");
    setTranscriptQuery("");
    setNoteText("");
    setNoteError("");
    setBookmarkLabel("");
  }, [id]);

  useEffect(() => () => stopSpeaking(), []);

  /** Merge a server lecture response while keeping the tokenised audio URL. */
  const applyLecture = (updated: Partial<LectureDetail> | null | undefined) => {
    if (!updated) return;
    setData((previous) => {
      if (!previous) return previous;
      return { lecture: { ...previous.lecture, ...updated, audioUrl: updated.audioUrl ?? previous.lecture.audioUrl } };
    });
  };

  const transcript = lecture?.transcript ?? [];
  const totalDuration = audioDuration > 0 ? audioDuration : lecture?.durationSec ?? 0;

  const computedActiveIndex = useMemo(() => {
    if (transcript.length === 0) return -1;
    if (!lecture?.audioUrl) return -1;
    const time = currentTime + 0.05;
    const exact = transcript.findIndex((segment) => time >= segment.start && time < segment.end);
    if (exact >= 0) return exact;
    // Before the first segment or after the last one, keep the nearest line lit.
    if (time < transcript[0].start) return 0;
    for (let i = transcript.length - 1; i >= 0; i -= 1) {
      if (time >= transcript[i].start) return i;
    }
    return -1;
  }, [transcript, currentTime, lecture?.audioUrl]);

  const activeIndex = lecture?.audioUrl ? computedActiveIndex : selectedIndex;

  // Follow the active transcript line while audio plays.
  useEffect(() => {
    if (!playing || computedActiveIndex < 0) return;
    const node = segmentRefs.current[computedActiveIndex];
    if (node) node.scrollIntoView({ block: "nearest", behavior: settings.reduceMotion ? "auto" : "smooth" });
  }, [computedActiveIndex, playing, settings.reduceMotion]);

  const filteredSegments = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    return transcript.map((segment, index) => ({ segment, index })).filter(({ segment }) => !q || segment.text.toLowerCase().includes(q));
  }, [transcript, transcriptQuery]);

  const seekTo = (seconds: number, autoPlay = false, segmentIndex?: number) => {
    const audio = audioRef.current;
    if (typeof segmentIndex === "number") setSelectedIndex(segmentIndex);
    if (!audio) return;
    const max = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : totalDuration || seconds;
    const target = Math.max(0, Math.min(seconds, max));
    try {
      audio.currentTime = target;
      setCurrentTime(target);
      if (autoPlay && audio.paused) {
        void audio.play().catch(() => {
          // If play is blocked, the transcript still shows the position.
        });
      }
    } catch {
      setAudioError("This browser could not seek in the audio. The transcript is still complete.");
    }
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch(() => setAudioError("Audio could not start. Tap play again, or check that the recording is supported in this browser."));
    } else {
      audio.pause();
    }
  };

  const changeSpeed = (value: string) => {
    const audio = audioRef.current;
    const rate = Number(value) || 1;
    if (audio) audio.playbackRate = rate;
  };

  const copyTranscript = async () => {
    if (!lecture) return;
    const text = transcript.map((segment) => `[${formatClock(segment.start)}] ${segment.text}`).join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast("Transcript copied to your clipboard.", "success");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast("Could not copy automatically. Select the transcript text and copy it manually.", "info");
    }
  };

  const exportMarkdown = () => {
    if (!lecture) return;
    downloadBlob(`${safeFilename(lecture.title, "lecture")}-study-guide.md`, buildStudyGuideMarkdown(lecture), "text/markdown;charset=utf-8");
    toast("Study guide downloaded as Markdown.", "success");
  };

  const toggleStudyGuideReadAloud = () => {
    if (!lecture) return;
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    const guide = lecture.studyGuide;
    const parts: string[] = [];
    parts.push(`Summary. ${guide?.summary || lecture.summary || "No summary."}`);
    if (guide?.keyTerms?.length) {
      parts.push("Key terms.");
      guide.keyTerms.forEach((item) => parts.push(`${item.term}: ${item.definition}`));
    }
    if (guide?.examQuestions?.length) {
      parts.push("Likely exam questions.");
      guide.examQuestions.forEach((item, index) => parts.push(`Question ${index + 1}. ${item.question}`));
    }
    const ok = speak(parts.join(" ").slice(0, 12_000), {
      rate: 1,
      onEnd: () => {
        if (!listenToggleRef.current) setSpeaking(false);
      },
    });
    listenToggleRef.current = false;
    if (ok) {
      setSpeaking(true);
      toast("Reading your study guide aloud. Tap Stop reading to pause.", "info");
    } else {
      toast("This browser does not support read-aloud. Try Chrome, Edge, or Safari.", "danger");
    }
  };

  // ------------------------------- Notes ------------------------------------
  const addNote = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!id || !lecture) return;
    const text = noteText.trim();
    if (!text) {
      setNoteError("Write a note first, then add it at the current timestamp.");
      return;
    }
    if (text.length > 4000) {
      setNoteError("Keep each note under 4000 characters. Split longer thoughts into smaller notes.");
      return;
    }
    setNoteError("");
    setNoteBusy(true);
    const timeSec = lecture.audioUrl ? Math.floor(audioRef.current?.currentTime ?? currentTime) : 0;
    try {
      const result = await api<{ lecture: Partial<LectureDetail> }>(`/api/lectures/${id}/notes`, { method: "POST", body: { text, timeSec } });
      applyLecture(result.lecture);
      setNoteText("");
      toast(lecture.audioUrl ? `Note saved at ${formatClock(timeSec)}.` : "Note saved.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setNoteError(message);
    } finally {
      setNoteBusy(false);
    }
  };

  const deleteNote = async (noteId: string) => {
    if (!id) return;
    setDeletingNoteId(noteId);
    try {
      const result = await api<{ lecture: Partial<LectureDetail> }>(`/api/lectures/${id}/notes/${noteId}`, { method: "DELETE" });
      applyLecture(result.lecture);
      toast("Note deleted.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeletingNoteId(null);
    }
  };

  // ----------------------------- Bookmarks ----------------------------------
  const addBookmark = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!id || !lecture) return;
    if (!lecture.audioUrl) return;
    const timeSec = Math.max(0, Math.floor(audioRef.current?.currentTime ?? currentTime));
    const label = bookmarkLabel.trim().slice(0, 120) || `Bookmark at ${formatClock(timeSec)}`;
    const next: LectureBookmark[] = [...(lecture.bookmarks ?? []), { id: uid("bm"), timeSec, label }].sort((a, b) => a.timeSec - b.timeSec);
    setBookmarkBusy(true);
    try {
      const result = await api<{ lecture: Partial<LectureDetail> }>(`/api/lectures/${id}`, { method: "PATCH", body: { bookmarks: next } });
      applyLecture(result.lecture);
      setBookmarkLabel("");
      toast(`Bookmark saved at ${formatClock(timeSec)}.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setBookmarkBusy(false);
    }
  };

  const deleteBookmark = async (bookmarkId: string) => {
    if (!id || !lecture) return;
    setDeletingBookmarkId(bookmarkId);
    const next = (lecture.bookmarks ?? []).filter((item) => item.id !== bookmarkId);
    try {
      const result = await api<{ lecture: Partial<LectureDetail> }>(`/api/lectures/${id}`, { method: "PATCH", body: { bookmarks: next } });
      applyLecture(result.lecture);
      toast("Bookmark removed.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeletingBookmarkId(null);
    }
  };

  // ------------------------------ Edit details -------------------------------
  const openEdit = () => {
    if (!lecture) return;
    setEditTitle(lecture.title);
    setEditClass(lecture.className);
    setEditErrors({});
    setEditOpen(true);
  };

  const saveEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!id) return;
    const errors: Record<string, string> = {};
    if (!editTitle.trim()) errors.title = "Add a title so you can find this lecture later.";
    if (editTitle.trim().length > 160) errors.title = "Keep the title under 160 characters.";
    if (editClass.trim().length > 80) errors.className = "Keep the class name under 80 characters.";
    if (Object.keys(errors).length > 0) {
      setEditErrors(errors);
      return;
    }
    setEditBusy(true);
    try {
      const result = await api<{ lecture: Partial<LectureDetail> }>(`/api/lectures/${id}`, { method: "PATCH", body: { title: editTitle.trim(), className: editClass.trim() } });
      applyLecture(result.lecture);
      setEditOpen(false);
      toast("Lecture details updated.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setEditBusy(false);
    }
  };

  /* ------------------------------- Render --------------------------------- */
  if (loading && !data) {
    return (
      <div>
        <div className="skeleton h-5 w-28" />
        <div className="skeleton mt-4 h-12 w-2/3" />
        <div className="skeleton mt-3 h-4 w-1/2" />
        <LoadingState rows={3} label="Opening lecture" className="mt-5" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div>
        <Link to="/lectures" className="link inline-flex items-center gap-1.5 text-sm"><ArrowLeft className="h-4 w-4" /> All lectures</Link>
        <ErrorState message={error} onRetry={reload} className="mt-5" />
        <div className="mt-4">
          <Link to="/lectures" className="btn-secondary">Back to lectures</Link>
        </div>
      </div>
    );
  }

  if (!lecture) return null;

  const guide = lecture.studyGuide;
  const sortedNotes = [...(lecture.notes ?? [])].sort((a, b) => a.timeSec - b.timeSec || a.createdAt.localeCompare(b.createdAt));
  const sortedBookmarks = [...(lecture.bookmarks ?? [])].sort((a, b) => a.timeSec - b.timeSec);
  const mock = provider.mock;
  const failed = lecture.status === "error" || lecture.status === "failed";
  const processing = !failed && lecture.status !== "ready";
  const hasAudio = Boolean(lecture.audioUrl);
  const audioSrc = withToken(`/api/lectures/${lecture.id}/audio`);
  const nextNoteTime = hasAudio ? formatClock(audioRef.current?.currentTime ?? currentTime) : null;

  return (
    <div className="animate-fade-up">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link to="/lectures" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted transition hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All lectures
        </Link>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={openEdit} className="btn-secondary btn-sm" title="Edit lecture title and class">
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit details
          </button>
          <button type="button" onClick={copyTranscript} className="btn-secondary btn-sm" title="Copy transcript">
            {copied ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />} {copied ? "Copied" : "Copy transcript"}
          </button>
          <button type="button" onClick={exportMarkdown} className="btn-secondary btn-sm" title="Download study guide as Markdown">
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Study guide .md
          </button>
        </div>
      </div>

      {/* ------------------------------ Header ------------------------------- */}
      <header className="card-ink mb-5 p-5 sm:p-7">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border-[26px] border-[#ffe45c]/85" aria-hidden="true" />
        <div className="relative z-10">
          <div className="flex flex-wrap items-center gap-2">
            <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">
              <Mic className="h-3.5 w-3.5" aria-hidden="true" /> Lecture study kit
            </p>
            {lecture.className && <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white/85">{lecture.className}</span>}
            {failed && <span className="rounded-full bg-[#ffb4a2] px-2.5 py-1 text-[11px] font-bold text-[#4a130b]">Couldn’t process</span>}
            {processing && <span className="rounded-full bg-[#ffe45c] px-2.5 py-1 text-[11px] font-bold text-[#12151f]">Processing…</span>}
          </div>
          <h1 className="mt-2 max-w-3xl font-display text-4xl leading-[1.03] sm:text-5xl">{lecture.title}</h1>
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/65">
            <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" aria-hidden="true" /> {formatDuration(lecture.durationSec)}</span>
            <span>· {formatDate(lecture.createdAt, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</span>
            <span>· Added {timeAgo(lecture.createdAt)}</span>
            <span>· {transcript.length} transcript segment{transcript.length === 1 ? "" : "s"}</span>
            {!hasAudio && <span className="inline-flex items-center gap-1.5">· <Info className="h-3.5 w-3.5" aria-hidden="true" /> No audio stored</span>}
          </p>
        </div>
      </header>

      {mock && (
        <InlineNotice tone="mock" className="mb-5">
          <strong className="font-semibold">Mock transcript.</strong> {hasAudio
            ? "Your recording is stored and playable, but this transcript, study guide, cards, and quiz are a clearly labelled sample script for your title. The mock provider cannot listen to audio."
            : "This lecture has no recording; its transcript, study guide, cards, and quiz are a sample script for your title."} Add a real AI key on the server to transcribe real speech.
        </InlineNotice>
      )}

      {failed && (
        <InlineNotice tone="danger" className="mb-5">
          <strong className="font-semibold">This lecture did not finish processing.</strong> The transcript and study kit were not created. Go back to Lectures to record or upload it again. {transcript.length > 0 ? "Any partial transcript below is still readable." : ""}
        </InlineNotice>
      )}

      {processing && (
        <InlineNotice
          tone="warning"
          className="mb-5"
          action={<Button variant="secondary" size="sm" onClick={reload} icon={<RotateCcw className="h-3.5 w-3.5" />}>Refresh</Button>}
        >
          <strong className="font-semibold">Still processing.</strong> The transcript and study kit are not saved yet. Refresh in a moment, or return to Lectures to check its status.
        </InlineNotice>
      )}

      {/* --------------------------- Study kit strip -------------------------- */}
      <section className="mb-5" aria-labelledby="study-kit-title">
        <h2 id="study-kit-title" className="sr-only">Study kit from this lecture</h2>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <Link to="/lectures" onClick={(event) => { event.preventDefault(); document.getElementById("transcript")?.scrollIntoView({ behavior: settings.reduceMotion ? "auto" : "smooth" }); }} className="card flex items-center gap-3 p-3.5 transition hover:-translate-y-0.5 hover:border-primary/35">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-ink"><FileText className="h-4.5 w-4.5" aria-hidden="true" /></span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-ink">Transcript</span>
              <span className="block text-[11px] text-muted">{transcript.length > 0 ? `${transcript.length} timestamped segments · searchable` : "Not available"}</span>
            </span>
          </Link>
          {lecture.deckId ? (
            <Link to={`/flashcards/${lecture.deckId}`} className="card flex items-center gap-3 p-3.5 transition hover:-translate-y-0.5 hover:border-primary/35">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lemon text-[#12151f]"><Layers className="h-4.5 w-4.5" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-ink">Flashcards</span>
                <span className="block text-[11px] text-muted">Deck linked to this lecture</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            </Link>
          ) : (
            <div className="card flex items-center gap-3 border-dashed p-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-paper text-faint"><Layers className="h-4.5 w-4.5" aria-hidden="true" /></span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-muted">No flashcards yet</span>
                <span className="block text-[11px] text-faint">Card generation did not finish for this lecture.</span>
              </span>
            </div>
          )}
          {lecture.quizId ? (
            <Link to={`/quizzes/${lecture.quizId}`} className="card flex items-center gap-3 p-3.5 transition hover:-translate-y-0.5 hover:border-primary/35">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-coral/20 text-coral"><ListChecks className="h-4.5 w-4.5" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-ink">Practice quiz</span>
                <span className="block text-[11px] text-muted">Mock exam with explanations</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            </Link>
          ) : (
            <div className="card flex items-center gap-3 border-dashed p-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-paper text-faint"><ListChecks className="h-4.5 w-4.5" aria-hidden="true" /></span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-muted">No quiz yet</span>
                <span className="block text-[11px] text-faint">Quiz generation did not finish for this lecture.</span>
              </span>
            </div>
          )}
          {lecture.eventId ? (
            <Link to="/calendar" className="card flex items-center gap-3 p-3.5 transition hover:-translate-y-0.5 hover:border-primary/35">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mint/50 text-ink"><CalendarDays className="h-4.5 w-4.5" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-ink">Review reminder</span>
                <span className="block text-[11px] text-muted">25-minute review on your calendar</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            </Link>
          ) : (
            <div className="card flex items-center gap-3 border-dashed p-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-paper text-faint"><CalendarDays className="h-4.5 w-4.5" aria-hidden="true" /></span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-muted">No reminder yet</span>
                <span className="block text-[11px] text-faint">A review event was not added to your calendar.</span>
              </span>
            </div>
          )}
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-12">
        {/* ============================ Main column ============================ */}
        <div className="min-w-0 space-y-5 xl:col-span-8">
          {/* ------------------------- Audio + transcript ----------------------- */}
          <Card id="transcript" className="scroll-mt-24 overflow-hidden">
            {hasAudio ? (
              <div className="border-b border-line bg-[#12151f] p-4 text-[#f4f1ea] sm:p-5">
                <audio
                  ref={audioRef}
                  src={audioSrc}
                  preload="metadata"
                  onLoadedMetadata={(event) => {
                    const value = event.currentTarget.duration;
                    if (Number.isFinite(value) && value > 0) setAudioDuration(value);
                  }}
                  onDurationChange={(event) => {
                    const value = event.currentTarget.duration;
                    if (Number.isFinite(value) && value > 0) setAudioDuration(value);
                  }}
                  onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
                  onSeeked={(event) => setCurrentTime(event.currentTarget.currentTime)}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)}
                  onError={() => { setPlaying(false); setAudioError("This recording could not play in this browser. The transcript, study guide, and notes are still complete below."); }}
                  className="hidden"
                />
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={togglePlay}
                    disabled={Boolean(audioError)}
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#ffe45c] text-[#12151f] shadow-[0_2px_0_rgba(0,0,0,0.35)] transition hover:brightness-95 disabled:opacity-50"
                    aria-label={playing ? "Pause recording" : "Play recording"}
                  >
                    {playing ? <Pause className="h-5 w-5 fill-current" aria-hidden="true" /> : <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-white/65">
                      <span className="inline-flex items-center gap-1.5"><Volume2 className="h-3.5 w-3.5 text-[#ffe45c]" aria-hidden="true" /> {playing ? "Playing your recording" : "Lecture recording"}</span>
                      <span className="tabular-nums text-white/80">{formatClock(currentTime)} / {formatClock(totalDuration)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(totalDuration, 0.1)}
                      step={0.1}
                      value={Math.min(currentTime, Math.max(totalDuration, 0.1))}
                      onChange={(event) => seekTo(Number(event.target.value), false)}
                      className="mt-2 h-2 w-full cursor-pointer accent-[#ffe45c]"
                      aria-label="Audio position"
                      aria-valuetext={`${formatClock(currentTime)} of ${formatClock(totalDuration)}`}
                    />
                  </div>
                  <div className="hidden shrink-0 items-center gap-1 sm:flex">
                    <button type="button" onClick={() => seekTo(currentTime - 10, false)} className="flex h-8 w-8 items-center justify-center rounded-lg text-white/70 transition hover:bg-white/10 hover:text-white" aria-label="Back 10 seconds" title="Back 10 seconds">
                      <SkipBack className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => seekTo(currentTime + 10, false)} className="flex h-8 w-8 items-center justify-center rounded-lg text-white/70 transition hover:bg-white/10 hover:text-white" aria-label="Forward 10 seconds" title="Forward 10 seconds">
                      <SkipForward className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <label className="shrink-0">
                    <span className="sr-only">Playback speed</span>
                    <select
                      defaultValue="1"
                      onChange={(event) => changeSpeed(event.target.value)}
                      className="h-8 rounded-lg border border-white/20 bg-white/10 px-2 text-xs font-bold text-white focus:border-[#ffe45c] focus:outline-none"
                      aria-label="Playback speed"
                    >
                      {[0.75, 1, 1.25, 1.5, 2].map((rate) => <option key={rate} value={rate} className="text-[#12151f]">{rate}×</option>)}
                    </select>
                  </label>
                </div>
                {audioError && (
                  <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#ffb4a2]/40 bg-[#ffb4a2]/10 px-3 py-2 text-xs leading-relaxed text-[#ffd6c9]" role="alert">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {audioError}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-start gap-3 border-b border-line bg-paper/60 px-5 py-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-muted"><Mic className="h-4 w-4" aria-hidden="true" /></span>
                <div>
                  <p className="text-sm font-bold text-ink">No audio file is stored for this lecture</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">Transcript, study guide, and notes still work. Click a line to highlight it and add notes at any point; audio seeking and bookmarks need a recording.</p>
                </div>
              </div>
            )}

            <div className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-[15px] font-bold text-ink">Transcript</h2>
                <p className="mt-0.5 text-xs text-muted">
                  {transcript.length > 0
                    ? hasAudio ? "Click any line to jump the audio there. The active line follows playback." : "Click any line to focus it while you read."
                    : "No transcript is available for this lecture."}
                </p>
              </div>
              {transcript.length > 0 && (
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                  <input
                    value={transcriptQuery}
                    onChange={(event) => setTranscriptQuery(event.target.value)}
                    placeholder="Search transcript…"
                    className="input py-2 pl-9 pr-8 text-xs"
                    aria-label="Search the transcript"
                  />
                  {transcriptQuery && (
                    <button type="button" onClick={() => setTranscriptQuery("")} className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:bg-ink/[0.06] hover:text-ink" aria-label="Clear transcript search">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {transcript.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <p className="text-sm font-semibold text-ink">No transcript yet</p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">When a lecture finishes processing, timestamped lines appear here. If it failed earlier, record or upload it again from Lectures.</p>
                <Link to="/lectures?new=1" className="btn-secondary btn-sm mt-3">Record a new lecture</Link>
              </div>
            ) : filteredSegments.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <p className="text-sm font-semibold text-ink">No lines match “{transcriptQuery.trim()}”</p>
                <p className="mt-1 text-xs text-muted">Try a different word. Search only checks the transcript text.</p>
                <Button variant="secondary" size="sm" className="mt-3" onClick={() => setTranscriptQuery("")}>Clear search</Button>
              </div>
            ) : (
              <div className="max-h-[540px] overflow-y-auto px-2 py-2 sm:px-3" role="list" aria-label="Lecture transcript">
                {filteredSegments.map(({ segment, index }) => {
                  const isActive = activeIndex === index;
                  return (
                    <button
                      key={`${segment.start}-${index}`}
                      ref={(node) => { segmentRefs.current[index] = node; }}
                      type="button"
                      role="listitem"
                      onClick={() => {
                        if (hasAudio) seekTo(segment.start, true, index);
                        else setSelectedIndex(index);
                      }}
                      aria-current={isActive ? "true" : undefined}
                      className={cn(
                        "group flex w-full items-start gap-3 rounded-xl border-l-[3px] px-3 py-3 text-left transition sm:gap-4 sm:px-4",
                        isActive ? "border-primary bg-primary/[0.065]" : "border-transparent hover:bg-paper/70",
                      )}
                    >
                      <span className={cn("mt-0.5 shrink-0 rounded-lg px-2 py-1 font-mono text-[11px] font-bold tabular-nums transition", isActive ? "bg-primary text-primary-ink" : "bg-paper text-muted group-hover:text-ink")}>
                        {formatClock(segment.start)}
                      </span>
                      <span className="min-w-0 flex-1">
                        {segment.speaker && <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-faint">{segment.speaker}</span>}
                        <span className={cn("block text-[14.5px] leading-relaxed", isActive ? "text-ink" : "text-ink/85")}>
                          <HighlightText text={segment.text} query={transcriptQuery} />
                        </span>
                      </span>
                      {hasAudio && (
                        <span className={cn("mt-1 hidden shrink-0 items-center gap-1 text-[11px] font-semibold sm:inline-flex", isActive ? "text-primary" : "text-faint opacity-0 transition group-hover:opacity-100")}>
                          {isActive && playing ? <Volume2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3 w-3" aria-hidden="true" />} {isActive && playing ? "Playing" : "Jump here"}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {transcript.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-paper/40 px-5 py-3 text-[11px] text-muted">
                <span>{transcriptQuery.trim() ? `${filteredSegments.length} of ${transcript.length} line${transcript.length === 1 ? "" : "s"} match your search` : `${transcript.length} line${transcript.length === 1 ? "" : "s"} · times shown as start of each segment`}</span>
                <span>{hasAudio ? "Audio stays private in your account" : "Text-only lecture"}</span>
              </div>
            )}
          </Card>

          {/* --------------------------- Timestamped notes ---------------------- */}
          <Card className="p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-bold text-ink">Notes synced to the lecture</h2>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  {hasAudio ? "Type while you listen (or pause anywhere). Each note saves at the current audio time, and clicking its time jumps back there." : "Type notes here as you read the transcript. This lecture has no audio, so notes are saved without a timestamp."}
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-ink/[0.07] px-2.5 py-1 text-[11px] font-bold text-muted">{sortedNotes.length}</span>
            </div>

            <form onSubmit={addNote} className="mt-4">
              <label htmlFor="lecture-note" className="sr-only">Write a note for this lecture</label>
              <textarea
                id="lecture-note"
                value={noteText}
                onChange={(event) => { setNoteText(event.target.value); setNoteError(""); }}
                placeholder={hasAudio ? "e.g. The spindle checkpoint is a quality-control pause before anaphase…" : "e.g. Compare mitosis and meiosis: two identical diploid cells vs four haploid gametes…"}
                className={cn("input min-h-[92px] resize-y", noteError && "input-error")}
                maxLength={4000}
                aria-invalid={Boolean(noteError) || undefined}
                aria-describedby={noteError ? "lecture-note-error" : "lecture-note-hint"}
              />
              {noteError ? (
                <p id="lecture-note-error" className="error-text" role="alert"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{noteError}</span></p>
              ) : (
                <p id="lecture-note-hint" className="hint">
                  {hasAudio ? (playing ? "Audio is playing — notes attach to where you are right now." : "Tip: press play first, or click a transcript line to move the audio to a moment.") : "Notes are saved to this lecture only."}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-faint">{noteText.length}/4000 characters</span>
                <div className="flex items-center gap-2">
                  {hasAudio && (
                    <button
                      type="button"
                      onClick={() => seekTo(audioRef.current?.currentTime ?? currentTime, false)}
                      className="chip"
                      title="The time your note will be saved at"
                    >
                      <Clock className="h-3 w-3" aria-hidden="true" /> at {nextNoteTime}
                    </button>
                  )}
                  <Button type="submit" size="sm" loading={noteBusy} disabled={!noteText.trim()} icon={!noteBusy ? <Plus className="h-3.5 w-3.5" /> : undefined}>
                    {hasAudio ? `Add note at ${nextNoteTime}` : "Add note"}
                  </Button>
                </div>
              </div>
            </form>

            <div className="mt-5 border-t border-line pt-4">
              {sortedNotes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center">
                  <p className="text-sm font-semibold text-ink">No notes for this lecture yet</p>
                  <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Capture the one idea you want to remember. When you review later, one tap takes you back to the exact moment.</p>
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {sortedNotes.map((note) => (
                    <li key={note.id} className="group flex items-start gap-3 rounded-2xl border border-line bg-paper/40 px-3.5 py-3">
                      {hasAudio ? (
                        <button
                          type="button"
                          onClick={() => seekTo(note.timeSec, false)}
                          className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary px-2 py-1 font-mono text-[11px] font-bold tabular-nums text-primary-ink transition hover:brightness-110"
                          aria-label={`Jump to note at ${formatClock(note.timeSec)}`}
                          title="Jump the audio to this note"
                        >
                          <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" /> {formatClock(note.timeSec)}
                        </button>
                      ) : (
                        <span className="mt-0.5 shrink-0 rounded-lg bg-paper px-2 py-1 font-mono text-[11px] font-bold tabular-nums text-muted">{formatClock(note.timeSec)}</span>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{note.text}</p>
                        <p className="mt-1 text-[10px] font-medium text-faint">Saved {timeAgo(note.createdAt)}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void deleteNote(note.id)}
                        disabled={deletingNoteId === note.id}
                        className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                        aria-label={`Delete note: ${note.text.slice(0, 60)}`}
                        title="Delete note"
                      >
                        {deletingNoteId === note.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </div>

        {/* ============================= Side column =========================== */}
        <aside className="min-w-0 space-y-5 xl:col-span-4">
          {/* ------------------------------ Study guide ------------------------- */}
          <Card className="p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="section-label">Study guide</p>
                <h2 className="mt-1 font-display text-[2rem] leading-none text-ink">The one-page version.</h2>
              </div>
              <button
                type="button"
                onClick={toggleStudyGuideReadAloud}
                className="btn-icon h-9 w-9 shrink-0"
                aria-label={speaking ? "Stop reading the study guide aloud" : "Read the study guide aloud"}
                aria-pressed={speaking}
                title={speaking ? "Stop reading aloud" : "Read the study guide aloud"}
              >
                {speaking ? <VolumeX className="h-4 w-4 text-primary" /> : <Volume2 className="h-4 w-4" />}
              </button>
            </div>

            {!guide && !lecture.summary ? (
              <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center">
                <p className="text-sm font-semibold text-ink">No study guide was generated</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">The transcript may still be useful. You can generate flashcards or a quiz from the lecture page in Flashcards or Quizzes.</p>
              </div>
            ) : (
              <>
                <section className="mt-4 rounded-2xl bg-paper/70 p-4" aria-labelledby="guide-summary">
                  <h3 id="guide-summary" className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-muted"><BookOpen className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> One-paragraph summary</h3>
                  <Markdown className="text-sm leading-relaxed">{guide?.summary || lecture.summary}</Markdown>
                </section>

                <section className="mt-4" aria-labelledby="guide-terms">
                  <h3 id="guide-terms" className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Key terms</h3>
                  {guide?.keyTerms?.length ? (
                    <dl className="space-y-2.5">
                      {guide.keyTerms.map((item, index) => (
                        <div key={`${item.term}-${index}`} className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
                          <dt className="text-sm font-bold text-ink">{item.term}</dt>
                          <dd className="mt-0.5 text-[13px] leading-relaxed text-muted">{item.definition}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="text-xs leading-relaxed text-muted">No key terms were generated for this lecture. Look for bold ideas in the summary and transcript.</p>
                  )}
                </section>

                <section className="mt-4" aria-labelledby="guide-questions">
                  <h3 id="guide-questions" className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-muted"><GraduationCap className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> Likely exam questions</h3>
                  {guide?.examQuestions?.length ? (
                    <ol className="space-y-2.5">
                      {guide.examQuestions.map((item, index) => (
                        <li key={index} className="rounded-xl border border-line bg-surface px-3.5 py-3">
                          <div className="flex items-start gap-2.5">
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary">{index + 1}</span>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold leading-snug text-ink">{item.question}</p>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                {item.type && <Pill tone="muted" className="capitalize">{item.type.replace(/_/g, " ")}</Pill>}
                              </div>
                              {item.why && <p className="mt-1.5 text-xs leading-relaxed text-muted"><span className="font-semibold text-ink/70">Why it’s likely: </span>{item.why}</p>}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-xs leading-relaxed text-muted">No exam questions were generated. Try explaining the summary out loud as a test of yourself.</p>
                  )}
                </section>
              </>
            )}

            <p className="mt-4 flex items-start gap-1.5 text-[11px] leading-relaxed text-faint">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Study guides can miss nuance or contain mistakes. Check key terms and exam predictions against your course notes and syllabus before relying on them.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={exportMarkdown} className="btn-secondary btn-sm"><Download className="h-3.5 w-3.5" aria-hidden="true" /> Download .md</button>
              {lecture.quizId && <Link to={`/quizzes/${lecture.quizId}`} className="btn-primary btn-sm">Test yourself <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>}
            </div>
          </Card>

          {/* -------------------------------- Bookmarks -------------------------- */}
          <Card className="p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-ink">Bookmarks</h2>
              <span className="rounded-full bg-ink/[0.07] px-2.5 py-1 text-[11px] font-bold text-muted">{sortedBookmarks.length}</span>
            </div>

            {hasAudio ? (
              <>
                <p className="mt-1 text-xs leading-relaxed text-muted">Mark a moment you’ll want to replay. Bookmarks save the current audio time with an optional label.</p>
                <form onSubmit={addBookmark} className="mt-3">
                  <label htmlFor="bookmark-label" className="sr-only">Bookmark label (optional)</label>
                  <div className="flex flex-col gap-2 sm:flex-row xl:flex-col">
                    <Input
                      id="bookmark-label"
                      value={bookmarkLabel}
                      onChange={(event) => setBookmarkLabel(event.target.value)}
                      placeholder={`Label (optional) — at ${formatClock(audioRef.current?.currentTime ?? currentTime)}`}
                      maxLength={120}
                      className="text-xs"
                    />
                    <Button type="submit" size="sm" variant="secondary" loading={bookmarkBusy} icon={!bookmarkBusy ? <Bookmark className="h-3.5 w-3.5 text-primary" /> : undefined} className="shrink-0">
                      Bookmark this moment
                    </Button>
                  </div>
                </form>
                {sortedBookmarks.length === 0 ? (
                  <div className="mt-3 rounded-2xl border border-dashed border-line bg-paper/40 px-3.5 py-4 text-center">
                    <p className="text-xs font-semibold text-ink">No bookmarks yet</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted">Play the recording, pause where something important is said, and tap “Bookmark this moment”.</p>
                  </div>
                ) : (
                  <ul className="mt-3 space-y-1.5">
                    {sortedBookmarks.map((bookmark) => (
                      <li key={bookmark.id} className="flex items-start gap-2 rounded-xl border border-line bg-paper/40 px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() => seekTo(bookmark.timeSec, true)}
                          className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-lg bg-lemon px-2 py-1 font-mono text-[11px] font-bold tabular-nums text-[#12151f] transition hover:brightness-95"
                          aria-label={`Play from bookmark at ${formatClock(bookmark.timeSec)}: ${bookmark.label}`}
                          title="Jump to this bookmark"
                        >
                          <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" /> {formatClock(bookmark.timeSec)}
                        </button>
                        <span className="min-w-0 flex-1 pt-0.5 text-xs font-medium leading-snug text-ink">{bookmark.label}</span>
                        <button
                          type="button"
                          onClick={() => void deleteBookmark(bookmark.id)}
                          disabled={deletingBookmarkId === bookmark.id}
                          className="btn-icon h-7 w-7 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                          aria-label={`Delete bookmark: ${bookmark.label}`}
                          title="Remove bookmark"
                        >
                          {deletingBookmarkId === bookmark.id ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3 w-3" aria-hidden="true" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <div className="mt-3 rounded-2xl border border-dashed border-line bg-paper/40 px-3.5 py-4">
                <p className="text-xs font-semibold text-ink">No audio to bookmark</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">Bookmarks attach to a point in the recording. This lecture was created without audio, so the button stays off. Typed notes above still work.</p>
              </div>
            )}
          </Card>

          {/* ---------------------------- Details / next ------------------------ */}
          <Card className="p-5">
            <SectionTitle title="Keep going" description="Close the loop while it’s fresh." />
            <div className="space-y-2">
              {lecture.deckId ? (
                <Link to={`/flashcards/${lecture.deckId}/study`} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper/50 px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:border-primary/40 hover:text-primary">
                  <span className="inline-flex items-center gap-2"><Layers className="h-4 w-4 text-primary" aria-hidden="true" /> Study the flashcards</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ) : null}
              {lecture.quizId ? (
                <Link to={`/quizzes/${lecture.quizId}`} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper/50 px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:border-primary/40 hover:text-primary">
                  <span className="inline-flex items-center gap-2"><ListChecks className="h-4 w-4 text-coral" aria-hidden="true" /> Take the practice quiz</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ) : null}
              <Link to="/notes?new=1" className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper/50 px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:border-primary/40 hover:text-primary">
                <span className="inline-flex items-center gap-2"><Pencil className="h-4 w-4 text-primary" aria-hidden="true" /> Turn this into a full note</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link to="/lectures?new=1" className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper/50 px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:border-primary/40 hover:text-primary">
                <span className="inline-flex items-center gap-2"><Mic className="h-4 w-4 text-primary" aria-hidden="true" /> Record the next lecture</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            <button type="button" onClick={openEdit} className="link mt-3 inline-flex items-center gap-1 text-xs">
              <Pencil className="h-3 w-3" aria-hidden="true" /> Rename or change class
            </button>
          </Card>
        </aside>
      </div>

      {/* ------------------------------ Edit modal ---------------------------- */}
      <Modal
        open={editOpen}
        onClose={() => { if (!editBusy) setEditOpen(false); }}
        title="Edit lecture details"
        description="A clear title and class name make lectures easier to find and link to the right course."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditOpen(false)} disabled={editBusy}>Cancel</Button>
            <Button type="submit" form="edit-lecture-form" loading={editBusy}>Save changes</Button>
          </>
        }
      >
        <form id="edit-lecture-form" onSubmit={saveEdit} className="space-y-4" noValidate>
          <Field label="Lecture title" htmlFor="edit-lecture-title" error={editErrors.title}>
            <Input id="edit-lecture-title" value={editTitle} onChange={(event) => { setEditTitle(event.target.value); setEditErrors((current) => ({ ...current, title: "" })); }} maxLength={160} invalid={Boolean(editErrors.title)} data-autofocus />
          </Field>
          <Field label="Class or course" htmlFor="edit-lecture-class" error={editErrors.className} optional>
            <Input id="edit-lecture-class" value={editClass} onChange={(event) => { setEditClass(event.target.value); setEditErrors((current) => ({ ...current, className: "" })); }} placeholder="e.g. BIOL 201" maxLength={80} invalid={Boolean(editErrors.className)} />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
