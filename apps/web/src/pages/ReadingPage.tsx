import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, BookOpen, Bookmark, Check, CheckCircle2, Clock, FileUp, HelpCircle, Lightbulb,
  ListChecks, Loader2, Pause, PencilLine, Play, RotateCcw, Sparkles, Square, Trash2, TriangleAlert,
  Upload, Volume2, VolumeX, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, InlineNotice, Input, PageHeader, Pill, ProgressBar, SectionTitle } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { clamp, cn, providerDisplayName, speechSupported, stopSpeaking, timeAgo, uid } from "../lib/utils";

/* ------------------------------ Constants ------------------------------ */

const MAX_LIBRARY = 5;
const MAX_DOC_CHARS = 80_000;
const TOOL_CHARS = 12_000;
const RATES = [0.7, 0.85, 1, 1.25, 1.5];
const KIND_LABEL: Record<string, string> = { pdf: "PDF", epub: "EPUB", text: "Text file", pasted: "Pasted article" };

const TTS_CSS = `
.rb-tts-active {
  background: rgb(var(--lemon));
  color: #12151f;
  border-radius: 0.25rem;
  box-shadow: 0 0 0 2px rgb(var(--lemon));
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 2px;
}
.rb-spot {
  background: rgb(var(--primary) / 0.13);
  border-bottom: 2px solid rgb(var(--primary));
  border-radius: 2px;
  font-weight: 600;
}
`;

/* ------------------------------- Types --------------------------------- */

interface ReadingItem {
  id: string;
  title: string;
  kind: string;
  text: string;
  addedAt: string;
  progress: number;
  bookmarkChar: number;
  finished: boolean;
  lastOpenedAt: string | null;
  truncated: boolean;
}
interface WordTok { text: string; start: number; end: number; index: number; para: number }
interface ParaTok { text: string; wordIndex: number | null; start: number; end: number }
interface Para { index: number; tokens: ParaTok[]; start: number; end: number }
interface Tokenized { paras: Para[]; words: WordTok[] }

type ToolKind = "summary" | "terms" | "questions" | "explain";
interface SummaryResult { text: string; depth: "short" | "deep"; mock: boolean }
interface TermsResult { items: { term: string; definition: string }[]; mock: boolean }
interface QuestionsResult { items: string[] }
interface ExplainResult { passage: string; text: string; mock: boolean }

/* ------------------------------ Helpers -------------------------------- */

function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function normalizeState(raw: unknown): { items: ReadingItem[]; activeId: string | null } {
  const record = (raw && typeof raw === "object" ? raw : {}) as { items?: unknown; activeId?: unknown };
  const list = Array.isArray(record.items) ? record.items : [];
  const items: ReadingItem[] = list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => {
      const text = String(item.text ?? "");
      const len = text.length;
      const rawProgress = Number(item.progress);
      const rawChar = Number(item.bookmarkChar);
      const bookmarkChar = Number.isFinite(rawChar) ? clamp(Math.round(rawChar), 0, len) : clamp(Math.round((Number.isFinite(rawProgress) ? rawProgress : 0) * len), 0, len);
      return {
        id: String(item.id ?? uid("read")),
        title: String(item.title ?? "Untitled reading").slice(0, 160) || "Untitled reading",
        kind: String(item.kind ?? "pasted"),
        text,
        addedAt: String(item.addedAt ?? new Date().toISOString()),
        progress: len > 0 ? clamp(bookmarkChar / len, 0, 1) : 0,
        bookmarkChar,
        finished: Boolean(item.finished),
        lastOpenedAt: item.lastOpenedAt ? String(item.lastOpenedAt) : null,
        truncated: Boolean(item.truncated),
      };
    })
    .filter((item) => item.text.trim().length > 0)
    .slice(0, MAX_LIBRARY);
  const activeId = typeof record.activeId === "string" && items.some((item) => item.id === record.activeId) ? record.activeId : null;
  return { items, activeId };
}

function tokenize(text: string): Tokenized {
  const paras: Para[] = [];
  const words: WordTok[] = [];
  const paraRegex = /[^\n]+(?:\n(?!\s*\n)[^\n]*)*/g;
  let pm: RegExpExecArray | null;
  let pIndex = 0;
  while ((pm = paraRegex.exec(text)) !== null) {
    const raw = pm[0];
    const base = pm.index;
    const tokens: ParaTok[] = [];
    const wordRegex = /\S+/g;
    let wm: RegExpExecArray | null;
    let last = 0;
    while ((wm = wordRegex.exec(raw)) !== null) {
      if (wm.index > last) {
        tokens.push({ text: raw.slice(last, wm.index), wordIndex: null, start: base + last, end: base + wm.index });
      }
      const index = words.length;
      const start = base + wm.index;
      const end = start + wm[0].length;
      words.push({ text: wm[0], start, end, index, para: pIndex });
      tokens.push({ text: wm[0], wordIndex: index, start, end });
      last = wm.index + wm[0].length;
    }
    if (last < raw.length) {
      tokens.push({ text: raw.slice(last), wordIndex: null, start: base + last, end: base + raw.length });
    }
    paras.push({ index: pIndex, tokens, start: base, end: base + raw.length });
    pIndex += 1;
  }
  return { paras, words };
}

function findWordAtChar(words: WordTok[], char: number): number {
  if (words.length === 0) return -1;
  let low = 0;
  let high = words.length - 1;
  let answer = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (words[mid].start <= char) {
      answer = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return answer;
}

function wordCountOf(text: string): number {
  return (text.match(/\b[\w'-]+\b/g) ?? []).length;
}

function stripExtension(filename: string): string {
  return filename.replace(/\.[a-z0-9]{1,6}$/i, "").trim() || "Uploaded reading";
}

const STOP_WORDS = new Set([
  "about", "above", "after", "again", "against", "because", "before", "being", "below", "between", "could", "during", "every", "further", "having", "however", "might", "other", "ought", "really", "should", "since", "some", "their", "there", "these", "thing", "think", "those", "through", "under", "until", "where", "which", "while", "would", "these", "those", "using", "used", "often", "first", "second", "third", "important", "different", "example", "examples",
]);

/** Local fallback terms so discussion questions still work offline or if the AI is unavailable. */
function deriveClientTerms(text: string): { term: string; definition: string }[] {
  const counts = new Map<string, number>();
  for (const word of text.toLowerCase().match(/[a-z][a-z'-]{5,}/g) ?? []) {
    if (STOP_WORDS.has(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 4)
    .map(([word]) => ({ term: word.charAt(0).toUpperCase() + word.slice(1), definition: "" }));
}

function buildDiscussionQuestions(terms: { term: string; definition: string }[]): string[] {
  const t0 = terms[0]?.term;
  const t1 = terms[1]?.term;
  const t2 = terms[2]?.term;
  const questions: string[] = [
    "What is the main claim or purpose of this reading, and which two details support it?",
  ];
  if (t0) questions.push(`How does this reading explain ${t0}? What example or detail makes it concrete?`);
  if (t0 && t1) questions.push(`How are ${t0} and ${t1} connected here? What would change if one of them were missing?`);
  else if (t2) questions.push(`Where else have you seen ${t2}? How is this author's use of it similar or different?`);
  questions.push(
    "What is one assumption the author makes? How could a skeptical reader test or challenge it?",
    "Which sentence would you underline as the most important? Explain why to someone who has not read the piece.",
    "What question would you ask the author if they visited your class?",
  );
  return questions.slice(0, 6);
}

/* ------------------------------- Page ---------------------------------- */

export default function ReadingPage() {
  useDocumentTitle("Reading assistant");
  const { toast, provider } = useApp();
  const { data: stateData, loading: stateLoading, error: stateError, reload } = useApi<{ data: unknown; updatedAt: string | null }>("/api/state/reading");

  /* ---------------------------- Library state ---------------------------- */
  const [items, setItems] = useState<ReadingItem[]>([]);
  const itemsRef = useRef<ReadingItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const hydratedRef = useRef(false);
  const pendingRef = useRef(false);
  const versionRef = useRef(0);
  const saveSeq = useRef(0);
  const timerRef = useRef<number | undefined>(undefined);
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error" | "offline">("saved");
  const [saveError, setSaveError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // Add-reading form
  const [addTab, setAddTab] = useState<"upload" | "paste">("upload");
  const [extractBusy, setExtractBusy] = useState(false);
  const [addError, setAddError] = useState("");
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [pasteError, setPasteError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const pasteTitleRef = useRef<HTMLInputElement>(null);
  const pasteTextRef = useRef<HTMLTextAreaElement>(null);
  const [deleteTarget, setDeleteTarget] = useState<ReadingItem | null>(null);

  // Reader + TTS
  const [speechOk] = useState(() => speechSupported());
  const [isPlaying, setIsPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [rate, setRate] = useState(1);
  const [progressDraft, setProgressDraft] = useState(0);
  const playingRef = useRef(false);
  const pausedRef = useRef(false);
  const rateRef = useRef(1);
  const utterRef = useRef<SpeechSynthesisUtterance | null>(null);
  const currentCharRef = useRef(0);
  const activeElRef = useRef<HTMLElement | null>(null);
  const spotElRef = useRef<HTMLElement | null>(null);
  const textContainerRef = useRef<HTMLDivElement>(null);
  const wordsRef = useRef<WordTok[]>([]);

  // Tools
  const [toolLoading, setToolLoading] = useState<ToolKind | null>(null);
  const [toolError, setToolError] = useState("");
  const [summary, setSummary] = useState<SummaryResult | null>(null);
  const [terms, setTerms] = useState<TermsResult | null>(null);
  const [questions, setQuestions] = useState<QuestionsResult | null>(null);
  const [explain, setExplain] = useState<ExplainResult | null>(null);
  const [passage, setPassage] = useState("");

  const activeItem = useMemo(() => items.find((item) => item.id === activeId) ?? null, [items, activeId]);
  const tokenized = useMemo<Tokenized>(() => (activeItem ? tokenize(activeItem.text) : { paras: [], words: [] }), [activeItem?.id, activeItem?.text]);
  wordsRef.current = tokenized.words;

  /* --------------------------- Hydrate from API --------------------------- */
  useEffect(() => {
    if (hydratedRef.current || !stateData) return;
    const normalized = normalizeState(stateData.data);
    itemsRef.current = normalized.items;
    setItems(normalized.items);
    activeIdRef.current = normalized.activeId;
    setActiveId(normalized.activeId);
    const first = normalized.items.find((item) => item.id === normalized.activeId);
    if (first) {
      currentCharRef.current = first.bookmarkChar;
      setProgressDraft(clamp(first.bookmarkChar / Math.max(1, first.text.length), 0, 1));
    }
    setSavedAt(stateData.updatedAt);
    hydratedRef.current = true;
    setSaveState("saved");
  }, [stateData]);

  /* ------------------------------ Persistence ----------------------------- */
  const saveNowRef = useRef<() => Promise<void>>(async () => {});
  const scheduleSaveRef = useRef<() => void>(() => {});

  const scheduleSave = () => {
    setSaveState("dirty");
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { void saveNowRef.current(); }, 700);
  };
  scheduleSaveRef.current = scheduleSave;

  saveNowRef.current = async () => {
    window.clearTimeout(timerRef.current);
    const seq = ++saveSeq.current;
    const version = versionRef.current;
    setSaveState("saving");
    setSaveError("");
    try {
      const response = await api<{ queued?: boolean; updatedAt?: string }>("/api/state/reading", {
        method: "PUT",
        body: { data: { items: itemsRef.current, activeId: activeIdRef.current } },
      });
      if (seq !== saveSeq.current) return;
      if (response?.queued) {
        setSaveState("offline");
        return;
      }
      if (versionRef.current === version) {
        pendingRef.current = false;
        setSavedAt(response?.updatedAt ?? new Date().toISOString());
        setSaveState("saved");
      }
    } catch (err) {
      if (seq !== saveSeq.current) return;
      const message = errorMessage(err);
      setSaveError(message || "Changes are not saved yet.");
      setSaveState("error");
    }
  };

  const mutateItem = (id: string, updater: (item: ReadingItem) => ReadingItem) => {
    const next = itemsRef.current.map((item) => (item.id === id ? updater(item) : item));
    itemsRef.current = next;
    setItems(next);
    pendingRef.current = true;
    versionRef.current += 1;
    scheduleSaveRef.current();
  };

  const mutateAll = (updater: (current: ReadingItem[]) => ReadingItem[]) => {
    const next = updater(itemsRef.current);
    itemsRef.current = next;
    setItems(next);
    pendingRef.current = true;
    versionRef.current += 1;
    scheduleSaveRef.current();
  };

  // Stop speech and save pending progress when leaving the page.
  useEffect(() => {
    return () => {
      window.clearTimeout(timerRef.current);
      playingRef.current = false;
      pausedRef.current = false;
      utterRef.current = null;
      stopSpeaking();
      const id = activeIdRef.current;
      if (id) {
        const current = itemsRef.current.find((item) => item.id === id);
        if (current) {
          const char = clamp(currentCharRef.current, 0, current.text.length);
          const progress = current.text.length > 0 ? char / current.text.length : 0;
          if (Math.abs(char - current.bookmarkChar) > 0 || Math.abs(progress - current.progress) > 0.001) {
            const next = itemsRef.current.map((item) =>
              item.id === id ? { ...item, bookmarkChar: Math.round(char), progress, finished: progress >= 0.995 ? true : item.finished } : item,
            );
            itemsRef.current = next;
            pendingRef.current = true;
          }
        }
      }
      if (pendingRef.current) {
        pendingRef.current = false;
        void api("/api/state/reading", { method: "PUT", body: { data: { items: itemsRef.current, activeId: activeIdRef.current } }, queue: true }).catch(() => {});
      }
    };
  }, []);

  /* -------------------------------- TTS ---------------------------------- */
  const clearHighlight = () => {
    if (activeElRef.current) activeElRef.current.classList.remove("rb-tts-active");
    activeElRef.current = null;
  };

  const setHighlight = (wordIndex: number) => {
    clearHighlight();
    if (wordIndex < 0) return;
    const el = textContainerRef.current?.querySelector<HTMLElement>(`[data-w="${wordIndex}"]`);
    if (!el) return;
    el.classList.add("rb-tts-active");
    activeElRef.current = el;
    const rect = el.getBoundingClientRect();
    if (rect.top < 70 || rect.bottom > window.innerHeight - 16) {
      el.scrollIntoView({ block: "center", behavior: "auto" });
    }
  };

  const clearSpotHighlight = () => {
    if (spotElRef.current) spotElRef.current.classList.remove("rb-spot");
    spotElRef.current = null;
  };

  const moveSpotHighlight = (char: number) => {
    clearSpotHighlight();
    const wordIndex = findWordAtChar(wordsRef.current, char);
    if (wordIndex < 0) return;
    const el = textContainerRef.current?.querySelector<HTMLElement>(`[data-w="${wordIndex}"]`);
    if (el) {
      el.classList.add("rb-spot");
      spotElRef.current = el;
    }
  };

  const commitProgress = (char: number, markFinished = false) => {
    const id = activeIdRef.current;
    if (!id) return;
    const current = itemsRef.current.find((item) => item.id === id);
    if (!current) return;
    const clamped = clamp(char, 0, current.text.length);
    const progress = current.text.length > 0 ? clamped / current.text.length : 0;
    mutateItem(id, (item) => ({
      ...item,
      bookmarkChar: Math.round(clamped),
      progress,
      finished: markFinished ? true : progress >= 0.995 ? true : item.finished,
    }));
  };

  /** Clear any active highlight and stop audio, optionally saving progress. */
  function stopSpeech(commit: boolean) {
    playingRef.current = false;
    pausedRef.current = false;
    utterRef.current = null;
    stopSpeaking();
    clearHighlight();
    setIsPlaying(false);
    setPaused(false);
    if (commit) {
      const char = currentCharRef.current;
      const current = itemsRef.current.find((item) => item.id === activeIdRef.current);
      setProgressDraft(current && current.text.length > 0 ? clamp(char / current.text.length, 0, 1) : 0);
      commitProgress(char);
    }
  }

  /** Speak the document from a character offset, one sentence-sized chunk at a time. */
  function speakFrom(fromChar: number) {
    const current = itemsRef.current.find((item) => item.id === activeIdRef.current);
    if (!current) return;
    const text = current.text;
    if (fromChar >= text.length) {
      finishPlayback();
      return;
    }
    let end = Math.min(text.length, fromChar + 950);
    const lookEnd = Math.min(text.length, fromChar + 1500);
    const windowSlice = text.slice(Math.min(text.length, fromChar + 320), lookEnd);
    const sentenceEnd = windowSlice.search(/[.!?]["')\]]?\s/);
    if (sentenceEnd >= 0) end = Math.max(fromChar + 1, Math.min(text.length, fromChar + 320 + sentenceEnd + 1));
    end = Math.max(end, Math.min(text.length, fromChar + 1));
    const chunk = text.slice(fromChar, end);

    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.rate = clamp(rateRef.current, 0.5, 2);
    utterance.lang = "en-US";
    utterance.onboundary = (event) => {
      if (utterRef.current !== utterance) return;
      const absolute = fromChar + event.charIndex;
      currentCharRef.current = absolute;
      const wordIndex = findWordAtChar(wordsRef.current, absolute);
      setHighlight(wordIndex);
    };
    utterance.onend = () => {
      if (utterRef.current !== utterance || !playingRef.current) return;
      currentCharRef.current = end;
      setProgressDraft(clamp(end / text.length, 0, 1));
      speakFrom(end);
    };
    utterRef.current = utterance;
    playingRef.current = true;
    pausedRef.current = false;
    setIsPlaying(true);
    setPaused(false);
    clearSpotHighlight();
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    const firstWord = findWordAtChar(wordsRef.current, fromChar);
    setHighlight(firstWord);
  }

  function finishPlayback() {
    const current = itemsRef.current.find((item) => item.id === activeIdRef.current);
    playingRef.current = false;
    pausedRef.current = false;
    utterRef.current = null;
    clearHighlight();
    setIsPlaying(false);
    setPaused(false);
    if (!current) return;
    currentCharRef.current = current.text.length;
    setProgressDraft(1);
    commitProgress(current.text.length, true);
    toast("You reached the end. This reading is marked finished.", "success");
  }

  function startFromChar(char: number) {
    const current = itemsRef.current.find((item) => item.id === activeIdRef.current);
    if (!current) return;
    if (!speechOk) {
      setToolError("Read-aloud is not supported in this browser. Try Chrome, Edge, or Safari. Your spot was still updated.");
      const clamped = clamp(char, 0, current.text.length);
      currentCharRef.current = clamped;
      setProgressDraft(current.text.length > 0 ? clamped / current.text.length : 0);
      moveSpotHighlight(clamped);
      commitProgress(clamped);
      return;
    }
    if (playingRef.current) stopSpeech(false);
    const from = clamp(char, 0, current.text.length);
    currentCharRef.current = from;
    setProgressDraft(current.text.length > 0 ? from / current.text.length : 0);
    setToolError("");
    speakFrom(from);
  }

  function togglePlayPause() {
    const current = itemsRef.current.find((item) => item.id === activeIdRef.current);
    if (!current) return;
    if (!speechOk) {
      setToolError("Read-aloud is not supported in this browser. Try Chrome, Edge, or Safari.");
      return;
    }
    if (playingRef.current && !pausedRef.current) {
      try { window.speechSynthesis.pause(); } catch { /* ignore */ }
      pausedRef.current = true;
      setPaused(true);
      commitProgress(currentCharRef.current);
      return;
    }
    if (playingRef.current && pausedRef.current) {
      try { window.speechSynthesis.resume(); } catch { /* ignore */ }
      pausedRef.current = false;
      setPaused(false);
      return;
    }
    const startAt = currentCharRef.current >= current.text.length - 1 ? 0 : currentCharRef.current;
    startFromChar(startAt);
  }

  function changeRate(next: number) {
    setRate(next);
    rateRef.current = next;
    if (playingRef.current) {
      const current = itemsRef.current.find((item) => item.id === activeIdRef.current);
      if (!current) return;
      const wordIndex = findWordAtChar(wordsRef.current, currentCharRef.current);
      const wordStart = wordIndex >= 0 ? wordsRef.current[wordIndex].start : currentCharRef.current;
      // Restart from the current word so the new speed applies immediately.
      utterRef.current = null;
      stopSpeaking();
      playingRef.current = false;
      pausedRef.current = false;
      setPaused(false);
      currentCharRef.current = wordStart;
      speakFrom(wordStart);
    }
  }

  /* ------------------------- Progress + bookmarks ------------------------ */
  function saveSpot() {
    const current = activeIdRef.current ? itemsRef.current.find((item) => item.id === activeIdRef.current) : null;
    if (!current) return;
    const char = clamp(currentCharRef.current, 0, current.text.length);
    moveSpotHighlight(char);
    commitProgress(char);
    toast(`Spot saved at ${Math.round((char / Math.max(1, current.text.length)) * 100)}%. You’ll resume here next time.`, "success");
  }

  function markFinished() {
    stopSpeech(false);
    clearSpotHighlight();
    const current = itemsRef.current.find((item) => item.id === activeIdRef.current);
    if (!current) return;
    currentCharRef.current = current.text.length;
    setProgressDraft(1);
    commitProgress(current.text.length, true);
    toast("Marked as finished. It stays in your library if you want to revisit it.", "success");
  }

  function restartReading() {
    stopSpeech(false);
    clearSpotHighlight();
    const id = activeIdRef.current;
    if (!id) return;
    currentCharRef.current = 0;
    setProgressDraft(0);
    mutateItem(id, (item) => ({ ...item, progress: 0, bookmarkChar: 0, finished: false }));
    setPassage("");
    setSummary(null);
    setTerms(null);
    setQuestions(null);
    setExplain(null);
    toast("Progress reset. You’re back at the start.", "info");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Highlight the saved spot whenever a reading opens (including the initial restore).
  useEffect(() => {
    if (!activeId) return;
    const timer = window.setTimeout(() => {
      const item = itemsRef.current.find((entry) => entry.id === activeId);
      if (!item || item.bookmarkChar <= 0) return;
      moveSpotHighlight(item.bookmarkChar);
      if (spotElRef.current) {
        const rect = spotElRef.current.getBoundingClientRect();
        if (rect.top < 0 || rect.bottom > window.innerHeight) spotElRef.current.scrollIntoView({ block: "center" });
      }
    }, 140);
    return () => {
      window.clearTimeout(timer);
      clearSpotHighlight();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tokenized]);

  /* ------------------------- Open / close readings ----------------------- */
  const resetTools = () => {
    setToolLoading(null);
    setToolError("");
    setSummary(null);
    setTerms(null);
    setQuestions(null);
    setExplain(null);
    setPassage("");
  };

  const openItem = (item: ReadingItem) => {
    if (activeIdRef.current === item.id) return;
    stopSpeech(true);
    clearHighlight();
    clearSpotHighlight();
    resetTools();
    activeIdRef.current = item.id;
    setActiveId(item.id);
    const char = clamp(item.bookmarkChar, 0, item.text.length);
    currentCharRef.current = char;
    setProgressDraft(item.text.length > 0 ? char / item.text.length : 0);
    mutateItem(item.id, (entry) => ({ ...entry, lastOpenedAt: new Date().toISOString() }));
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const backToLibrary = () => {
    stopSpeech(true);
    clearHighlight();
    clearSpotHighlight();
    resetTools();
    activeIdRef.current = null;
    setActiveId(null);
    pendingRef.current = true;
    versionRef.current += 1;
    scheduleSaveRef.current();
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  /* ----------------------------- Add readings ---------------------------- */
  const addToLibrary = (input: { title: string; kind: string; text: string }): ReadingItem | string => {
    if (itemsRef.current.length >= MAX_LIBRARY) {
      return `Your library holds up to ${MAX_LIBRARY} readings so it stays fast and fits in sync. Delete an older reading first.`;
    }
    let text = normalizeText(input.text);
    if (text.length < 20) return "There isn’t enough text to read yet. Add at least a couple of sentences.";
    let truncated = false;
    if (text.length > MAX_DOC_CHARS) {
      text = text.slice(0, MAX_DOC_CHARS);
      truncated = true;
    }
    const item: ReadingItem = {
      id: uid("read"),
      title: (input.title || "Untitled reading").trim().slice(0, 160) || "Untitled reading",
      kind: input.kind,
      text,
      addedAt: new Date().toISOString(),
      progress: 0,
      bookmarkChar: 0,
      finished: false,
      lastOpenedAt: new Date().toISOString(),
      truncated,
    };
    mutateAll((current) => [item, ...current]);
    if (truncated) toast(`This reading is longer than ${MAX_DOC_CHARS.toLocaleString()} characters. Blue Book kept the first part for your library.`, "info");
    return item;
  };

  const onFileChosen = async (file: File | null | undefined) => {
    if (!file) return;
    setAddError("");
    if (itemsRef.current.length >= MAX_LIBRARY) {
      setAddError(`Your library holds up to ${MAX_LIBRARY} readings. Delete an older reading first.`);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    const name = file.name.toLowerCase();
    const okType = file.type === "application/pdf" || file.type === "application/epub+zip" || /^text\//.test(file.type) || /markdown|json/.test(file.type) || /\.(pdf|epub|txt|md|markdown|text)$/.test(name);
    if (!okType) {
      setAddError("Use a PDF, EPUB, TXT or Markdown file. For a webpage, copy the text and use the Paste text tab.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    if (file.size > 40 * 1024 * 1024) {
      setAddError("That file is larger than 40 MB. Try a smaller file or just the chapter you need.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setExtractBusy(true);
    try {
      const formData = new FormData();
      formData.append("file", file, file.name || "reading.pdf");
      const response = await api<{ text: string; kind: string; chars: number; words: number; filename: string }>("/api/files/extract", {
        method: "POST",
        formData,
        queue: false,
        cache: false,
      });
      const added = addToLibrary({ title: stripExtension(response.filename || file.name), kind: response.kind || "text", text: response.text });
      if (typeof added === "string") {
        setAddError(added);
        return;
      }
      openItem(added);
    } catch (err) {
      const message = errorMessage(err);
      if (message) setAddError(message);
    } finally {
      setExtractBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const openPasted = (event: React.FormEvent) => {
    event.preventDefault();
    setAddError("");
    setPasteError("");
    if (itemsRef.current.length >= MAX_LIBRARY) {
      setAddError(`Your library holds up to ${MAX_LIBRARY} readings. Delete an older reading first.`);
      return;
    }
    const text = pasteText.trim();
    if (text.length < 40) {
      setPasteError("Paste at least a paragraph (40 characters or more) so there’s something to read and study.");
      pasteTextRef.current?.focus();
      return;
    }
    const added = addToLibrary({ title: pasteTitle.trim() || "Pasted article", kind: "pasted", text });
    if (typeof added === "string") {
      setAddError(added);
      return;
    }
    setPasteTitle("");
    setPasteText("");
    openItem(added);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    if (activeIdRef.current === target.id) {
      stopSpeech(false);
      clearSpotHighlight();
      resetTools();
      activeIdRef.current = null;
      setActiveId(null);
    }
    mutateAll((current) => current.filter((item) => item.id !== target.id));
    toast(`“${target.title}” was removed from your library.`, "success");
  };

  /* -------------------------------- Tools -------------------------------- */
  const captureSelection = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;
    const node = selection.anchorNode;
    if (!node || !textContainerRef.current?.contains(node)) return;
    const text = selection.toString().trim();
    if (text.length < 8) return;
    setPassage(text.slice(0, 4000));
    setToolError("");
  };

  const activeDocSnapshot = () => {
    const item = activeIdRef.current ? itemsRef.current.find((entry) => entry.id === activeIdRef.current) : null;
    return item;
  };

  const runSummary = async (depth: "short" | "deep") => {
    const doc = activeDocSnapshot();
    if (!doc || toolLoading) return;
    const docId = doc.id;
    setToolLoading("summary");
    setToolError("");
    try {
      const response = await api<{ result: { summary: string }; mock: boolean }>("/api/ai/task", {
        method: "POST",
        body: { task: "summary", payload: { text: doc.text.slice(0, TOOL_CHARS), depth }, includeContext: false },
        queue: false,
        cache: false,
      });
      if (activeIdRef.current !== docId) return;
      setSummary({ text: response.result?.summary ?? "", depth, mock: Boolean(response.mock) });
    } catch (err) {
      const message = errorMessage(err);
      if (message) setToolError(message);
    } finally {
      setToolLoading(null);
    }
  };

  const runKeyTerms = async () => {
    const doc = activeDocSnapshot();
    if (!doc || toolLoading) return;
    const docId = doc.id;
    setToolLoading("terms");
    setToolError("");
    try {
      const response = await api<{ result: { keyTerms?: { term: string; definition: string }[]; summary?: string }; mock: boolean }>("/api/ai/task", {
        method: "POST",
        body: { task: "study_guide", payload: { text: doc.text.slice(0, TOOL_CHARS) }, includeContext: false },
        queue: false,
        cache: false,
      });
      if (activeIdRef.current !== docId) return;
      const list = (response.result?.keyTerms ?? []).filter((entry) => entry && entry.term).map((entry) => ({ term: String(entry.term), definition: String(entry.definition ?? "") }));
      if (list.length === 0) {
        setToolError("No key terms stood out in the first part of this reading. Try a longer or more detailed text.");
        return;
      }
      setTerms({ items: list, mock: Boolean(response.mock) });
    } catch (err) {
      const message = errorMessage(err);
      if (message) setToolError(message);
    } finally {
      setToolLoading(null);
    }
  };

  const runDiscussionQuestions = () => {
    if (toolLoading) return;
    const sourceTerms = terms?.items?.length ? terms.items : deriveClientTerms(activeItem?.text.slice(0, TOOL_CHARS) ?? "");
    setQuestions({ items: buildDiscussionQuestions(sourceTerms) });
    setToolError("");
  };

  const runExplain = async () => {
    const doc = activeDocSnapshot();
    if (!doc || toolLoading) return;
    const target = passage.trim();
    if (target.length < 10) {
      setToolError("Select a passage in the reading first, or paste a paragraph in the box, then press Explain like I’m new.");
      return;
    }
    const docId = doc.id;
    setToolLoading("explain");
    setToolError("");
    try {
      const response = await api<{ reply: string; mock: boolean }>("/api/ai/chat", {
        method: "POST",
        body: { mode: "reading", message: target.slice(0, 4000), saveHistory: false },
        queue: false,
        cache: false,
      });
      if (activeIdRef.current !== docId) return;
      setExplain({ passage: target.slice(0, 600), text: response.reply ?? "", mock: Boolean(response.mock) });
    } catch (err) {
      const message = errorMessage(err);
      if (message) setToolError(message);
    } finally {
      setToolLoading(null);
    }
  };

  /* ------------------------------- Render -------------------------------- */
  if (stateLoading && !stateData) {
    return (
      <div className="animate-fade-up">
        <div className="skeleton h-4 w-28" />
        <div className="skeleton mt-3 h-12 w-80 max-w-full" />
        <div className="mt-5 grid gap-5 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-28 w-full rounded-2xl" />)}</div>
          <div className="skeleton h-72 w-full rounded-2xl lg:col-span-5" />
        </div>
      </div>
    );
  }
  if (stateError && !stateData) {
    return (
      <div className="animate-fade-up">
        <PageHeader eyebrow="Study" title="Reading assistant." description="Upload a reading, get the main idea, and listen with the words highlighted as they are read." />
        <ErrorState message={stateError} onRetry={reload} />
      </div>
    );
  }

  const atCap = items.length >= MAX_LIBRARY;
  const bookmarkedWordIndex = activeItem ? findWordAtChar(tokenized.words, activeItem.bookmarkChar) : -1;
  const resumePercent = Math.round(clamp(progressDraft, 0, 1) * 100);
  const toolsTruncated = Boolean(activeItem && activeItem.text.length > TOOL_CHARS);

  return (
    <div className="animate-fade-up">
      <style>{TTS_CSS}</style>

      {/* ============================== READER ============================== */}
      {activeItem ? (
        <>
          <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={backToLibrary} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted transition hover:text-ink">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All readings
            </button>
            <SaveBadge state={saveState} error={saveError} savedAt={savedAt} onRetry={() => void saveNowRef.current()} />
          </div>

          <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Pill tone="primary">{KIND_LABEL[activeItem.kind] ?? activeItem.kind}</Pill>
                {activeItem.finished && <Pill tone="success"><CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Finished</Pill>}
                {activeItem.truncated && <Pill tone="lemon">First {MAX_DOC_CHARS.toLocaleString()} characters kept</Pill>}
              </div>
              <h1 className="font-display text-[2.35rem] leading-[1.04] tracking-[-0.01em] text-ink sm:text-[2.9rem]">{activeItem.title}</h1>
              <p className="mt-1.5 text-xs text-muted">
                {wordCountOf(activeItem.text).toLocaleString()} words · {activeItem.text.length.toLocaleString()} characters · Added {timeAgo(activeItem.addedAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" icon={<Bookmark className="h-3.5 w-3.5" />} onClick={saveSpot}>Save my spot</Button>
              <Button variant="secondary" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={markFinished}>{activeItem.finished ? "Finished" : "Mark finished"}</Button>
              <Button variant="ghost" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={restartReading}>Start over</Button>
            </div>
          </div>

          <div className="no-print mb-5 rounded-2xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-ink">
              <span>Reading progress</span>
              <span aria-live="polite">{resumePercent}% read{activeItem.bookmarkChar > 0 && !activeItem.finished ? ` · saved spot at ${Math.round((clamp(activeItem.bookmarkChar, 0, activeItem.text.length) / Math.max(1, activeItem.text.length)) * 100)}%` : ""}</span>
            </div>
            <ProgressBar className="mt-2" value={resumePercent} tone={activeItem.finished ? "success" : "primary"} label={`Reading progress ${resumePercent}%`} />
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              {speechOk
                ? "Press Read aloud to hear the text with each word highlighted. Use “Read from here” on any paragraph to move your spot, or “Save my spot” to bookmark where you are."
                : "This browser does not support read-aloud. You can still set your spot with “Set spot here” on any paragraph and use all the study tools."}
            </p>
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            {/* Reading text */}
            <Card className="min-w-0 overflow-hidden lg:col-span-7">
              <div className="no-print sticky top-14 z-20 flex flex-wrap items-center gap-2 border-b border-line bg-surface/95 px-4 py-3 backdrop-blur sm:px-5 lg:top-16">
                <Button onClick={togglePlayPause} size="sm" icon={!isPlaying ? <Play className="h-3.5 w-3.5" /> : paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />} disabled={!speechOk && !isPlaying && !paused}>
                  {isPlaying ? (paused ? "Resume" : "Pause") : resumePercent > 0 && resumePercent < 100 ? `Read from ${resumePercent}%` : resumePercent >= 100 ? "Read again" : "Read aloud"}
                </Button>
                {(isPlaying || paused) && (
                  <Button variant="secondary" size="sm" icon={<Square className="h-3.5 w-3.5" />} onClick={() => stopSpeech(true)}>Stop</Button>
                )}
                <div className="ml-auto flex items-center gap-1.5">
                  <label htmlFor="reading-speed" className="text-[11px] font-semibold text-muted">Speed</label>
                  <select
                    id="reading-speed"
                    value={rate}
                    onChange={(event) => changeRate(Number(event.target.value))}
                    className="rounded-lg border border-line bg-raised px-2 py-1.5 text-xs font-semibold text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25"
                    aria-label="Read-aloud speed"
                  >
                    {RATES.map((value) => <option key={value} value={value}>{value}× {value === 1 ? "(normal)" : value < 1 ? "(slow)" : "(fast)"}</option>)}
                  </select>
                </div>
              </div>

              {!speechOk && (
                <div className="no-print px-4 pt-4 sm:px-5">
                  <InlineNotice tone="info">
                    <strong className="font-semibold">Read-aloud is not available in this browser.</strong> Try Chrome, Edge, or Safari for word-highlighted listening. The summary, key terms, and questions tools still work.
                  </InlineNotice>
                </div>
              )}

              <div className="px-5 py-5 sm:px-7 sm:py-6" onMouseUp={captureSelection} onKeyUp={captureSelection} onTouchEnd={captureSelection}>
                <div
                  ref={textContainerRef}
                  className="prose-bluebook text-[1.02rem] leading-[1.85] selection:bg-primary/20"
                  aria-label={`Reading text: ${activeItem.title}`}
                  tabIndex={-1}
                >
                  {tokenized.paras.map((para) => (
                    <div key={para.index} className="group relative">
                      <button
                        type="button"
                        onClick={() => startFromChar(para.start)}
                        className="no-print mb-0.5 inline-flex items-center gap-1 rounded-md px-1 text-[10px] font-bold uppercase tracking-[0.12em] text-muted opacity-70 transition hover:text-primary focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                        aria-label={`${speechOk ? "Read from here" : "Set my spot here"}: paragraph ${para.index + 1}`}
                      >
                        {speechOk ? <Volume2 className="h-3 w-3" aria-hidden="true" /> : <Bookmark className="h-3 w-3" aria-hidden="true" />}
                        {speechOk ? "Read from here" : "Set spot here"}
                      </button>
                      <p className="my-2 whitespace-pre-wrap">
                        {para.tokens.map((token, index) =>
                          token.wordIndex !== null ? (
                            <span key={index} data-w={token.wordIndex} data-char={token.start} className="rb-word">
                              {token.text}
                            </span>
                          ) : (
                            <React.Fragment key={index}>{token.text}</React.Fragment>
                          ),
                        )}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="no-print mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-xs text-muted">
                  <span>Tip: select any sentence to send it to “Explain like I’m new” in the tools panel.</span>
                  <Button variant="secondary" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={markFinished}>{activeItem.finished ? "Finished" : "Mark finished"}</Button>
                </div>
              </div>
            </Card>

            {/* Tools rail */}
            <aside className="no-print min-w-0 space-y-5 lg:col-span-5">
              <Card className="p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="section-label">Reading tools</p>
                    <h2 className="mt-1 text-[15px] font-bold text-ink">Get through it faster, then understand it</h2>
                  </div>
                  <span className="chip shrink-0"><Sparkles className="h-3 w-3 text-primary" aria-hidden="true" /> {provider.mock ? "Mock AI" : providerDisplayName(provider.name)}</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button type="button" className="tool-btn" onClick={() => void runSummary("short")} disabled={Boolean(toolLoading)}>
                    {toolLoading === "summary" && summary?.depth !== "deep" && !summary ? <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" /> : <Lightbulb className="h-4 w-4 text-primary" aria-hidden="true" />}
                    Short summary
                  </button>
                  <button type="button" className="tool-btn" onClick={() => void runSummary("deep")} disabled={Boolean(toolLoading)}>
                    {toolLoading === "summary" ? <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" /> : <BookOpen className="h-4 w-4 text-primary" aria-hidden="true" />}
                    Deep summary
                  </button>
                  <button type="button" className="tool-btn" onClick={() => void runKeyTerms()} disabled={Boolean(toolLoading)}>
                    {toolLoading === "terms" ? <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" /> : <ListChecks className="h-4 w-4 text-primary" aria-hidden="true" />}
                    Key terms
                  </button>
                  <button type="button" className="tool-btn" onClick={runDiscussionQuestions} disabled={Boolean(toolLoading)}>
                    <HelpCircle className="h-4 w-4 text-primary" aria-hidden="true" />
                    Discussion questions
                  </button>
                </div>
                <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
                  {toolsTruncated ? `Tools look at the first ${TOOL_CHARS.toLocaleString()} characters of this reading so they stay fast. ` : ""}
                  Key terms come from the AI; discussion questions are built from the reading and you can edit them in your head or notes. AI can miss nuance — check important points against the text.
                </p>

                <div className="mt-4 border-t border-line pt-4">
                  <label htmlFor="reading-passage" className="label">Explain like I’m new</label>
                  <textarea
                    id="reading-passage"
                    value={passage}
                    onChange={(event) => { setPassage(event.target.value.slice(0, 4000)); setToolError(""); }}
                    placeholder="Select a passage in the reading, or paste a paragraph here…"
                    className="input min-h-[92px] text-sm leading-relaxed"
                    maxLength={4000}
                    aria-describedby="reading-passage-hint"
                  />
                  <p id="reading-passage-hint" className="hint">Selecting text in the reading fills this box automatically. Explain rewrites just that part in plain words.</p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => void runExplain()} loading={toolLoading === "explain"} disabled={Boolean(toolLoading) && toolLoading !== "explain"} icon={toolLoading !== "explain" ? <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> : undefined}>
                      {toolLoading === "explain" ? "Rewriting…" : "Explain like I’m new"}
                    </Button>
                    {passage && <Button variant="ghost" size="sm" onClick={() => { setPassage(""); setToolError(""); }}>Clear passage</Button>}
                  </div>
                </div>

                {toolError && (
                  <InlineNotice tone={toolError.startsWith("Read-aloud") ? "info" : "danger"} className="mt-3" action={<button type="button" className="btn-icon h-6 w-6 shrink-0" aria-label="Dismiss message" onClick={() => setToolError("")}><X className="h-3.5 w-3.5" /></button>}>
                    {toolError}
                  </InlineNotice>
                )}
              </Card>

              {summary && (
                <Card className="animate-fade-up p-5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[15px] font-bold text-ink">{summary.depth === "short" ? "Short summary" : "Deep summary"}</h3>
                      {summary.mock && <Pill tone="muted">Mock AI</Pill>}
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" className="btn-icon h-8 w-8" onClick={() => void runSummary(summary.depth === "short" ? "deep" : "short")} disabled={Boolean(toolLoading)} aria-label={summary.depth === "short" ? "Switch to deep summary" : "Switch to short summary"} title={summary.depth === "short" ? "Switch to deep summary" : "Switch to short summary"}>
                        {summary.depth === "short" ? <BookOpen className="h-4 w-4" /> : <Lightbulb className="h-4 w-4" />}
                      </button>
                      <button type="button" className="btn-icon h-8 w-8" onClick={() => setSummary(null)} aria-label="Dismiss summary"><X className="h-4 w-4" /></button>
                    </div>
                  </div>
                  <Markdown className="text-sm">{summary.text}</Markdown>
                  {summary.mock && <p className="mt-3 rounded-xl bg-paper px-3 py-2 text-[11px] leading-relaxed text-muted">Mock summary picks the first sentences and key ideas. Add a real AI key on the server for a fuller summary.</p>}
                </Card>
              )}

              {terms && (
                <Card className="animate-fade-up p-5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[15px] font-bold text-ink">Key terms</h3>
                      {terms.mock && <Pill tone="muted">Mock AI</Pill>}
                    </div>
                    <button type="button" className="btn-icon h-8 w-8" onClick={() => setTerms(null)} aria-label="Dismiss key terms"><X className="h-4 w-4" /></button>
                  </div>
                  <dl className="divide-y divide-line/70">
                    {terms.items.map((entry, index) => (
                      <div key={`${entry.term}-${index}`} className="py-2.5 first:pt-0 last:pb-0">
                        <dt className="text-sm font-bold text-ink">{entry.term}</dt>
                        {entry.definition && <dd className="mt-0.5 text-sm leading-relaxed text-muted">{entry.definition}</dd>}
                      </div>
                    ))}
                  </dl>
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">Definitions are written from this reading and may simplify nuance. Check exact wording in the text for exams.</p>
                </Card>
              )}

              {questions && (
                <Card className="animate-fade-up p-5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-[15px] font-bold text-ink">Discussion questions</h3>
                    <div className="flex items-center gap-1">
                      <button type="button" className="btn-icon h-8 w-8" onClick={runDiscussionQuestions} aria-label="Regenerate discussion questions" title="Regenerate"><RotateCcw className="h-4 w-4" /></button>
                      <button type="button" className="btn-icon h-8 w-8" onClick={() => setQuestions(null)} aria-label="Dismiss discussion questions"><X className="h-4 w-4" /></button>
                    </div>
                  </div>
                  <ol className="list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-ink">
                    {questions.items.map((question, index) => <li key={index}>{question}</li>)}
                  </ol>
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">Original prompts built from this reading’s key terms. Use them for seminar prep, study groups, or a writing warm-up.</p>
                </Card>
              )}

              {explain && (
                <Card className="animate-fade-up p-5">
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[15px] font-bold text-ink">In plain words</h3>
                      {explain.mock && <Pill tone="muted">Mock AI</Pill>}
                    </div>
                    <button type="button" className="btn-icon h-8 w-8" onClick={() => setExplain(null)} aria-label="Dismiss explanation"><X className="h-4 w-4" /></button>
                  </div>
                  <blockquote className="mb-3 rounded-xl border-l-4 border-primary bg-paper/60 px-3.5 py-2.5 text-xs italic leading-relaxed text-muted">“{explain.passage}{explain.passage.length >= 600 ? "…" : ""}”</blockquote>
                  <Markdown className="text-sm">{explain.text}</Markdown>
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">
                    {explain.mock ? "Mock mode swaps a few long words and restates the first sentence. Add a real AI key on the server for a true plain-language rewrite." : "This is a simplified rewrite, not a substitute for the original. Re-read the passage afterward and check that the meaning still matches."}
                  </p>
                </Card>
              )}

              <Card className="p-5">
                <p className="section-label">Where you left off</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  {activeItem.finished
                    ? "You marked this finished. Start over any time to read it again."
                    : activeItem.bookmarkChar > 0
                      ? `Your saved spot is at ${Math.round((clamp(activeItem.bookmarkChar, 0, activeItem.text.length) / Math.max(1, activeItem.text.length)) * 100)}% (word ${bookmarkedWordIndex + 1} of ${tokenized.words.length}). It is highlighted in the text when you open this reading.`
                      : "No saved spot yet. Press “Save my spot” while you read, or use “Read from here” on a paragraph."}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">Progress and your spot save automatically to your account, so you can pick this reading up on another device.</p>
              </Card>
            </aside>
          </div>
        </>
      ) : (
        <>
          {/* ============================== LIBRARY ============================== */}
          <PageHeader
            eyebrow="Study"
            title="Reading assistant."
            description="Upload a reading or paste an article. Get a summary, key terms, discussion questions, and a plain-language rewrite of any section. Read aloud with the current word highlighted."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip"><BookOpen className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> {items.length} of {MAX_LIBRARY} saved</span>
                <span className="chip"><Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> {provider.mock ? "Mock AI" : providerDisplayName(provider.name)}</span>
              </div>
            }
          />

          <div className="grid gap-5 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-7">
              <div className="mb-3 flex items-end justify-between gap-3">
                <div>
                  <p className="section-label">Your library</p>
                  <h2 className="mt-1 text-[17px] font-bold tracking-[-0.01em] text-ink">Pick up a reading</h2>
                </div>
                <SaveBadge state={saveState} error={saveError} savedAt={savedAt} onRetry={() => void saveNowRef.current()} />
              </div>

              {items.length === 0 ? (
                <EmptyState
                  icon={<BookOpen className="h-6 w-6" />}
                  title="No readings yet"
                  description="Add a PDF, EPUB, TXT or Markdown file, or paste an article. Blue Book keeps up to five readings so they sync fast and work offline."
                  action={<Button onClick={() => { setAddTab("upload"); window.setTimeout(() => fileRef.current?.click(), 60); }} icon={<FileUp className="h-4 w-4" />}>Add your first reading</Button>}
                />
              ) : (
                <ul className="space-y-3">
                  {items.map((item) => {
                    const pct = Math.round(clamp(item.progress, 0, 1) * 100);
                    const words = wordCountOf(item.text);
                    return (
                      <li key={item.id}>
                        <Card className="group p-4 transition hover:-translate-y-0.5 hover:border-primary/35 sm:p-5">
                          <div className="flex items-start gap-3.5">
                            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"><BookOpen className="h-5 w-5" aria-hidden="true" /></span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Pill tone="muted">{KIND_LABEL[item.kind] ?? item.kind}</Pill>
                                {item.finished && <Pill tone="success"><CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Finished</Pill>}
                                {item.truncated && <Pill tone="lemon">Trimmed</Pill>}
                              </div>
                              <h3 className="mt-1.5 text-[16px] font-bold leading-snug tracking-[-0.01em] text-ink">{item.title}</h3>
                              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-muted">
                                <span>{words.toLocaleString()} words</span>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" /> {item.lastOpenedAt ? `Opened ${timeAgo(item.lastOpenedAt)}` : `Added ${timeAgo(item.addedAt)}`}</span>
                              </p>
                              <div className="mt-3">
                                <ProgressBar value={pct} tone={item.finished ? "success" : "primary"} label={`${item.title}: ${pct}% read`} />
                                <p className="mt-1.5 text-[11px] font-medium text-muted">
                                  {item.finished
                                    ? "Finished. Open it again any time."
                                    : item.bookmarkChar > 0
                                      ? `${pct}% read · where you left off is saved`
                                      : "Not started yet"}
                                </p>
                              </div>
                              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                                <Button size="sm" onClick={() => openItem(item)} icon={<Play className="h-3.5 w-3.5" aria-hidden="true" />}>
                                  {item.finished ? "Read again" : item.bookmarkChar > 0 ? `Resume at ${pct}%` : "Start reading"}
                                </Button>
                                <button
                                  type="button"
                                  className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                                  aria-label={`Delete reading: ${item.title}`}
                                  onClick={() => setDeleteTarget(item)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        </Card>
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="mt-5 rounded-2xl border border-dashed border-line bg-surface/60 p-4 text-xs leading-relaxed text-muted">
                <p className="font-semibold text-ink">What “where I left off” does</p>
                <p className="mt-1">Blue Book saves your progress and a spot inside each reading. When you reopen it, the saved word is highlighted and “Read aloud” starts near it. Progress saves to your account, so it follows you to other devices.</p>
              </div>
            </div>

            {/* Add reading */}
            <div className="lg:col-span-5">
              <Card className="overflow-hidden">
                <div className="border-b border-line bg-paper/50 px-5 py-4">
                  <p className="section-label">Add a reading</p>
                  <h2 className="mt-1 text-[17px] font-bold tracking-[-0.01em] text-ink">Bring in what you have to read</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted">Text stays in your library, encrypted at rest and available offline.</p>
                </div>
                <div className="p-5">
                  <div className="grid grid-cols-2 gap-1 rounded-full border border-line bg-paper/60 p-1" role="tablist" aria-label="Add reading method">
                    {(["upload", "paste"] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={addTab === tab}
                        onClick={() => { setAddTab(tab); setAddError(""); }}
                        className={cn("inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[13px] font-semibold transition", addTab === tab ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
                      >
                        {tab === "upload" ? <Upload className="h-3.5 w-3.5" aria-hidden="true" /> : <PencilLine className="h-3.5 w-3.5" aria-hidden="true" />}
                        {tab === "upload" ? "Upload file" : "Paste text"}
                      </button>
                    ))}
                  </div>

                  {atCap && (
                    <InlineNotice tone="warning" className="mt-4">
                      <strong className="font-semibold">Your library is full ({items.length} of {MAX_LIBRARY}).</strong> Delete a reading from the library to add another. This keeps sync fast.
                    </InlineNotice>
                  )}
                  {addError && <InlineNotice tone="danger" className="mt-4" action={<button type="button" className="btn-icon h-6 w-6 shrink-0" aria-label="Dismiss error" onClick={() => setAddError("")}><X className="h-3.5 w-3.5" /></button>}>{addError}</InlineNotice>}

                  {addTab === "upload" ? (
                    <div className="mt-4">
                      <label
                        htmlFor="reading-file"
                        className={cn(
                          "flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line bg-paper/40 px-4 py-9 text-center transition hover:border-primary/45 hover:bg-paper",
                          (extractBusy || atCap) && "pointer-events-none opacity-55",
                        )}
                      >
                        {extractBusy ? <Loader2 className="h-7 w-7 animate-spin text-primary" aria-hidden="true" /> : <FileUp className="h-7 w-7 text-primary" aria-hidden="true" />}
                        <span className="mt-2.5 text-sm font-bold text-ink">{extractBusy ? "Extracting text…" : "Choose a PDF, EPUB, TXT or MD file"}</span>
                        <span className="mt-1 max-w-[250px] text-xs leading-relaxed text-muted">Up to 40 MB. Scanned PDFs without selectable text won’t work — use the photo import in Homework instead.</span>
                      </label>
                      <input
                        id="reading-file"
                        ref={fileRef}
                        type="file"
                        accept=".pdf,.epub,.txt,.md,.markdown,application/pdf,application/epub+zip,text/plain,text/markdown"
                        className="sr-only"
                        disabled={extractBusy || atCap}
                        onChange={(event) => void onFileChosen(event.target.files?.[0])}
                      />
                      {extractBusy && <p className="mt-2 text-center text-xs font-medium text-muted" role="status">Reading the file and cleaning up the text…</p>}
                      <p className="mt-3 text-[11px] leading-relaxed text-muted">Readings longer than {MAX_DOC_CHARS.toLocaleString()} characters keep the first part in your library so everything stays fast and syncs reliably.</p>
                    </div>
                  ) : (
                    <form onSubmit={openPasted} className="mt-4 space-y-3.5" noValidate>
                      <div>
                        <label htmlFor="paste-title" className="label">Title <span className="font-normal text-faint">(optional)</span></label>
                        <Input id="paste-title" ref={pasteTitleRef} value={pasteTitle} onChange={(event) => setPasteTitle(event.target.value)} placeholder="e.g. The Myth of the Robber Barons" maxLength={160} />
                      </div>
                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <label htmlFor="paste-text" className="text-[13px] font-semibold text-ink">Article text</label>
                          <span className="text-[11px] font-medium text-faint">{pasteText.length.toLocaleString()} chars</span>
                        </div>
                        <textarea
                          id="paste-text"
                          ref={pasteTextRef}
                          value={pasteText}
                          onChange={(event) => { setPasteText(event.target.value); setPasteError(""); }}
                          placeholder="Paste the article or chapter text here…"
                          className={cn("input min-h-[200px] leading-relaxed", pasteError && "input-error")}
                          aria-invalid={Boolean(pasteError)}
                          aria-describedby={pasteError ? "paste-text-error" : "paste-text-hint"}
                        />
                        {pasteError ? <p id="paste-text-error" className="error-text" role="alert"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{pasteError}</span></p> : <p id="paste-text-hint" className="hint">Paragraph breaks are kept. Up to {MAX_DOC_CHARS.toLocaleString()} characters are saved.</p>}
                      </div>
                      <Button type="submit" className="w-full" disabled={atCap || extractBusy} icon={<BookOpen className="h-4 w-4" />}>Open reading</Button>
                    </form>
                  )}

                  <div className="mt-5 border-t border-line pt-4 text-[11px] leading-relaxed text-muted">
                    <p className="font-semibold text-ink">Study tools included</p>
                    <p className="mt-1">Short and deep summaries, key terms with definitions, discussion questions, plain-language rewrites of any selected passage, and read-aloud with word highlighting.</p>
                  </div>
                </div>
              </Card>

              <Card className="mt-4 p-5">
                <p className="section-label">Privacy</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  Your readings are encrypted at rest in your library. AI tools send only the text needed for that request to the {provider.mock ? "mock provider on this server (nothing leaves Blue Book)" : provider.name === "free" ? "free public gateways (Free.ai and Kilo AI Gateway)" : `${provider.name} API`}. {toolsTruncatedNote()}
                </p>
              </Card>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title="Delete this reading?" confirmLabel="Delete reading">
        <p>“{deleteTarget?.title}” and its saved progress will be removed from your library on all your devices. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}

function toolsTruncatedNote(): string {
  return `Study tools look at up to the first ${TOOL_CHARS.toLocaleString()} characters of a reading.`;
}

function SaveBadge({ state, error, savedAt, onRetry }: { state: "saved" | "dirty" | "saving" | "error" | "offline"; error: string; savedAt: string | null; onRetry: () => void }) {
  if (state === "error") {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-danger/10 px-2.5 py-1.5 text-[11px] font-medium text-danger" role="alert">
        <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">{error || "Library changes are not saved yet."}</span>
        <button type="button" className="font-bold underline underline-offset-2" onClick={onRetry}>Retry</button>
      </div>
    );
  }
  return (
    <p className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-muted" role="status" aria-live="polite">
      {state === "saving" ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : state === "dirty" ? <PencilLine className="h-3 w-3" aria-hidden="true" /> : state === "offline" ? <Upload className="h-3 w-3" aria-hidden="true" /> : <Check className="h-3 w-3 text-success" aria-hidden="true" />}
      {state === "saving" ? "Saving…" : state === "dirty" ? "Unsaved changes" : state === "offline" ? "Saved offline — syncs later" : savedAt ? `Saved ${timeAgo(savedAt)}` : "Saved"}
    </p>
  );
}
