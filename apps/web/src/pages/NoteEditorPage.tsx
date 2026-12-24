import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BubbleMenu, EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import LinkExtension from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Mathematics from "@tiptap/extension-mathematics";
import Placeholder from "@tiptap/extension-placeholder";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";
import {
  ArrowLeft, ArrowRight, Bold, Check, Code, Copy, Download, ExternalLink, FileText, Heading1,
  Heading2, Heading3, History, Image as ImageIcon, Italic, Link2, List, ListOrdered, ListTodo, Loader2,
  MessageSquare, Network, Pencil, Plus, Printer, Quote, Redo2, RotateCcw, Share2, Sigma, Sparkles,
  SquareCode, Strikethrough, Table2, Trash2, Underline as UnderlineIcon, Undo2, Volume2, VolumeX,
  Layers, ListChecks, Lightbulb, X, AlertCircle, Minus, Save,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage, withToken } from "../lib/api";
import { Button, Card, ConfirmDialog, ErrorState, InlineNotice, Input, LoadingState, Modal, Pill, SectionTitle } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { cn, downloadBlob, fileToDataUrl, formatDateTime, safeFilename, speak, stopSpeaking, speechSupported, stripHtml, timeAgo } from "../lib/utils";

const lowlight = createLowlight(common);

interface NoteComment { id: string; authorName: string; body: string; createdAt: string }
interface NoteDetail {
  id: string; title: string; contentHtml: string; template: string; color: string; createdAt: string; updatedAt: string;
  backlinks: { id: string; title: string }[]; comments: NoteComment[]; shareToken: string | null; plainText: string;
}
interface NoteVersion { id: string; noteId: string; title: string; excerpt: string; wordCount: number; reason: string; createdAt: string }
interface OutlineResult { sections: { heading: string; points: string[] }[] }
interface ConceptMapResult { nodes: { id: string; label: string; group: number }[]; edges: { source: string; target: string; label: string }[] }
type AiAction = "summarize" | "outline" | "concept_map" | "flashcards" | "quiz" | "explain";
type AiResult =
  | { action: "summarize"; summary: string; mock: boolean }
  | { action: "outline"; outline: OutlineResult; mock: boolean }
  | { action: "concept_map"; conceptMap: ConceptMapResult; mock: boolean }
  | { action: "explain"; explanation: string; mock: boolean }
  | { action: "flashcards"; deckId: string; deckTitle: string; cardsCount: number; mock: boolean }
  | { action: "quiz"; quizId: string; title: string; questionCount: number; mock: boolean };

export default function NoteEditorPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useApp();
  const { data, loading, error, reload } = useApi<{ note: NoteDetail }>(id ? `/api/notes/${id}` : null, [id]);
  const note = data?.note;

  const [title, setTitle] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error" | "dirty">("idle");
  const [saveError, setSaveError] = useState("");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [wordCount, setWordCount] = useState(0);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // AI state
  const [aiBusy, setAiBusy] = useState<AiAction | null>(null);
  const [aiPanel, setAiPanel] = useState<AiResult | null>(null);
  const [aiModal, setAiModal] = useState<AiResult | null>(null);
  const [aiError, setAiError] = useState("");
  const [selectedNode, setSelectedNode] = useState<string | null>(null);

  // Comments + share
  const [comments, setComments] = useState<NoteComment[]>([]);
  const [commentText, setCommentText] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(true);
  const [shareToken, setShareToken] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  // Version history
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versions, setVersions] = useState<NoteVersion[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [restoreBusy, setRestoreBusy] = useState<string | null>(null);

  // Editor tool modals
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState("");
  const [mathOpen, setMathOpen] = useState(false);
  const [mathLatex, setMathLatex] = useState("");
  const [drawOpen, setDrawOpen] = useState(false);
  const [listening, setListening] = useState(false);

  const readyRef = useRef(false);
  const titleRef = useRef(title);
  const htmlRef = useRef("");
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);
  const saveRef = useRef<(() => Promise<void>) | null>(null);
  const scheduleRef = useRef<(() => void) | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const loadedNoteId = useRef<string | null>(null);

  titleRef.current = title;
  dirtyRef.current = saveState === "dirty" || saveState === "saving";

  const onEditorUpdateRef = useRef<(editor: Editor) => void>(() => {});
  onEditorUpdateRef.current = (current: Editor) => {
    if (!readyRef.current) return;
    htmlRef.current = current.getHTML();
    setWordCount((stripHtml(htmlRef.current).match(/\b[\w'-]+\b/g) ?? []).length);
    scheduleRef.current?.();
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false, heading: { levels: [1, 2, 3] } }),
      Underline,
      LinkExtension.configure({ openOnClick: false, autolink: true, HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } }),
      Image.configure({ allowBase64: true }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: false }),
      Mathematics.configure({ katexOptions: { throwOnError: false, strict: false } }),
      Placeholder.configure({ placeholder: "Start writing. Select text to make a flashcard, quiz, or ask for an explanation. Type [[Note title]] to link notes." }),
      CodeBlockLowlight.configure({ lowlight }),
    ],
    content: "<p></p>",
    editorProps: { attributes: { class: "prose-bluebook tiptap min-h-[420px] focus:outline-none", "aria-label": "Note editor", spellcheck: "true" } },
    onUpdate: ({ editor: current }) => onEditorUpdateRef.current(current),
  });
  editorRef.current = editor;

  /* --------------------------- Load content -------------------------- */
  useEffect(() => {
    if (!note || !editor || loadedNoteId.current === note.id) return;
    loadedNoteId.current = note.id;
    readyRef.current = false;
    setTitle(note.title);
    titleRef.current = note.title;
    setComments(note.comments ?? []);
    setShareToken(note.shareToken ?? null);
    setLastSavedAt(note.updatedAt);
    setSaveState("saved");
    htmlRef.current = note.contentHtml || "<p></p>";
    setWordCount((stripHtml(htmlRef.current).match(/\b[\w'-]+\b/g) ?? []).length);
    editor.commands.setContent(note.contentHtml || "<p></p>", false);
    readyRef.current = true;
    setSelectedNode(null);
    setAiPanel(null);
    setAiModal(null);
    setAiError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note, editor]);

  useDocumentTitle(note?.title || "Note");

  const doSave = useCallback(async () => {
    if (!id || !editorRef.current) return;
    if (!readyRef.current) return;
    const html = editorRef.current.getHTML();
    const nextTitle = (titleRef.current || "").trim() || "Untitled note";
    setSaveState("saving");
    setSaveError("");
    try {
      await api(`/api/notes/${id}`, { method: "PATCH", body: { title: nextTitle, contentHtml: html } });
      setLastSavedAt(new Date().toISOString());
      setSaveState("saved");
      if ((titleRef.current || "").trim() === "") setTitle("Untitled note");
    } catch (err) {
      const message = errorMessage(err);
      if (message) {
        setSaveState("error");
        setSaveError(message);
      }
    }
  }, [id]);
  saveRef.current = doSave;

  const scheduleSave = useCallback(() => {
    setSaveState("dirty");
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { void saveRef.current?.(); }, 1200);
  }, []);
  scheduleRef.current = scheduleSave;

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.clearTimeout(timerRef.current);
      if (dirtyRef.current) void saveRef.current?.();
      stopSpeaking();
    };
  }, []);

  const markDirty = () => {
    if (!readyRef.current) return;
    scheduleSave();
  };

  const onTitleChange = (value: string) => {
    setTitle(value.slice(0, 160));
    titleRef.current = value.slice(0, 160);
    markDirty();
  };

  /* ------------------------------ AI -------------------------------- */
  const runAi = async (action: AiAction, selection?: string) => {
    if (!id) return;
    setAiError("");
    setAiBusy(action);
    try {
      const payload: Record<string, unknown> = { action };
      if (selection && selection.trim()) payload.selection = selection.trim();
      if (action === "flashcards") payload.count = 8;
      if (action === "quiz") payload.count = 6;
      const result = await api<Record<string, unknown>>(`/api/notes/${id}/ai`, { method: "POST", body: payload });
      const typed = { ...result, action, mock: Boolean(result.mock) } as unknown as AiResult;
      if (action === "flashcards" || action === "quiz" || action === "explain") {
        setAiModal(typed);
      } else {
        setAiPanel(typed);
        if (action === "concept_map") setSelectedNode(null);
      }
    } catch (err) {
      const message = errorMessage(err);
      if (message) {
        setAiError(message);
        toast(message, "danger");
      }
    } finally {
      setAiBusy(null);
    }
  };

  const selectedText = () => {
    const current = editorRef.current;
    if (!current) return "";
    const { from, to } = current.state.selection;
    if (from === to) return "";
    return current.state.doc.textBetween(from, to, " ");
  };

  /* --------------------------- Listen / TTS -------------------------- */
  const toggleListen = () => {
    if (listening) {
      stopSpeaking();
      setListening(false);
      return;
    }
    const text = editorRef.current ? stripHtml(editorRef.current.getHTML()) : "";
    if (!text.trim()) {
      toast("Nothing to read yet. Write a few sentences first.", "info");
      return;
    }
    if (!speechSupported()) {
      toast("This browser does not support read-aloud. Try Chrome, Edge, or Safari.", "danger");
      return;
    }
    const started = speak(text.slice(0, 12_000), { rate: 1, onEnd: () => setListening(false) });
    if (started) {
      setListening(true);
      toast("Reading your note aloud. Tap Listen again to stop.", "info");
    }
  };

  /* -------------------------- Sharing / comments -------------------- */
  const shareUrl = shareToken ? `${window.location.origin}/collab/${shareToken}` : "";
  const createShare = async (rotate = false) => {
    if (!id) return;
    setShareBusy(true);
    try {
      const result = await api<{ token: string; path: string }>(`/api/notes/${id}/share`, { method: "POST", body: { rotate } });
      setShareToken(result.token);
      setCopied(false);
      setShareOpen(true);
      if (rotate) toast("New link created. The old link no longer works.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setShareBusy(false);
    }
  };

  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toast("Link copied.", "success");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast("Could not copy automatically. Select the link and copy it.", "info");
    }
  };

  const postComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!id) return;
    const body = commentText.trim();
    if (!body) {
      toast("Write a comment first.", "info");
      return;
    }
    setCommentBusy(true);
    try {
      const result = await api<{ comment: NoteComment }>(`/api/notes/${id}/comments`, { method: "POST", body: { body } });
      setComments((current) => [...current, result.comment]);
      setCommentText("");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setCommentBusy(false);
    }
  };

  /* -------------------------- Version history ----------------------- */
  const loadVersions = async (noteId: string) => {
    const result = await api<{ versions: NoteVersion[] }>(`/api/notes/${noteId}/versions`, { cache: false, queue: false });
    setVersions(result.versions ?? []);
  };

  const openHistory = async () => {
    if (!id) return;
    setHistoryOpen(true);
    setHistoryBusy(true);
    setHistoryError("");
    try {
      await loadVersions(id);
    } catch (err) {
      setHistoryError(errorMessage(err));
    } finally {
      setHistoryBusy(false);
    }
  };

  const restoreVersion = async (version: NoteVersion) => {
    if (!id || restoreBusy || !editorRef.current) return;
    setRestoreBusy(version.id);
    setHistoryError("");
    try {
      window.clearTimeout(timerRef.current);
      const result = await api<{ note: NoteDetail }>(`/api/notes/${id}/versions/${version.id}/restore`, { method: "POST", body: {}, cache: false, queue: false });
      const restored = result.note;
      const nextTitle = restored.title || "Untitled note";
      const nextHtml = restored.contentHtml || "<p></p>";
      readyRef.current = false;
      setTitle(nextTitle);
      titleRef.current = nextTitle;
      htmlRef.current = nextHtml;
      setWordCount((stripHtml(nextHtml).match(/\b[\w'-]+\b/g) ?? []).length);
      editorRef.current.commands.setContent(nextHtml, false);
      readyRef.current = true;
      setLastSavedAt(restored.updatedAt || new Date().toISOString());
      setSaveState("saved");
      setSaveError("");
      await loadVersions(id).catch(() => {});
      setHistoryOpen(false);
      reload();
      toast(`Restored “${version.title || "Untitled note"}” from ${formatDateTime(version.createdAt)}. The current version was kept in history.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      setHistoryError(message || "Could not restore that version. Try again.");
    } finally {
      setRestoreBusy(null);
    }
  };

  /* ----------------------------- Export ----------------------------- */
  const exportMarkdown = () => {
    if (!id || !note) return;
    const link = document.createElement("a");
    link.href = withToken(`/api/notes/${id}/export?format=md`);
    link.download = `${safeFilename(title || note.title)}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast("Markdown file download started.", "info");
  };

  const confirmDelete = async () => {
    if (!id) return;
    setDeleting(true);
    try {
      await api(`/api/notes/${id}`, { method: "DELETE" });
      loadedNoteId.current = null;
      navigate("/notes");
      toast("Note deleted.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeleting(false);
    }
  };

  if (loading && !data) {
    return (
      <div>
        <div className="skeleton h-5 w-24" />
        <div className="skeleton mt-4 h-12 w-2/3" />
        <LoadingState rows={3} label="Opening note" className="mt-5" />
      </div>
    );
  }
  if (error && !data) {
    return (
      <div>
        <Link to="/notes" className="link inline-flex items-center gap-1.5 text-sm"><ArrowLeft className="h-4 w-4" /> All notes</Link>
        <ErrorState message={error} onRetry={reload} className="mt-5" />
      </div>
    );
  }
  if (!note || !editor) return null;

  const saveLabel = saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : saveState === "dirty" ? "Unsaved changes" : saveState === "error" ? "Save failed" : "Saved";

  return (
    <div className="animate-fade-up">
      {/* Top bar */}
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link to="/notes" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted transition hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All notes
        </Link>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn("mr-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold", saveState === "error" ? "bg-danger/10 text-danger" : saveState === "saved" ? "text-muted" : "bg-lemon/60 text-[#12151f]")} role="status" aria-live="polite">
            {saveState === "saving" ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : saveState === "error" ? <AlertCircle className="h-3 w-3" aria-hidden="true" /> : <Check className="h-3 w-3" aria-hidden="true" />}
            {saveLabel}
          </span>
          <button type="button" onClick={toggleListen} className={cn("btn-secondary btn-sm", listening && "!border-primary !text-primary")} aria-pressed={listening} title="Read this note aloud">
            {listening ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
            {listening ? "Stop" : "Listen"}
          </button>
          <button type="button" onClick={() => void openHistory()} className="btn-secondary btn-sm" title="Version history" aria-label="Version history">
            <History className="h-3.5 w-3.5" aria-hidden="true" /> <span className="hidden sm:inline">History</span>
          </button>
          <button type="button" onClick={exportMarkdown} className="btn-secondary btn-sm" title="Download as Markdown">
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> <span className="hidden sm:inline">Markdown</span>
          </button>
          <button type="button" onClick={() => { stopSpeaking(); setListening(false); window.setTimeout(() => window.print(), 80); }} className="btn-secondary btn-sm" title="Print or save as PDF">
            <Printer className="h-3.5 w-3.5" aria-hidden="true" /> <span className="hidden sm:inline">PDF</span>
          </button>
          <button type="button" onClick={() => setShareOpen(true)} className="btn-secondary btn-sm" title="Share and collaborate">
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" /> <span className="hidden sm:inline">Share</span>
          </button>
          <button type="button" onClick={() => setDeleteOpen(true)} className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label="Delete note">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {saveState === "error" && (
        <InlineNotice tone="danger" className="no-print mb-4" action={<Button variant="secondary" size="sm" onClick={() => void doSave()}>Retry save</Button>}>
          <strong className="font-semibold">Your latest changes are not saved yet.</strong> {saveError} {!navigator.onLine && "You’re offline — edits will stay on this page and try again when you reconnect."}
        </InlineNotice>
      )}
      {aiError && (
        <InlineNotice tone="danger" className="no-print mb-4">{aiError}</InlineNotice>
      )}

      <div className="grid gap-5 xl:grid-cols-12">
        {/* ----------------------------- Editor ---------------------------- */}
        <div className="min-w-0 xl:col-span-8">
          <Card className="overflow-visible">
            <div className="border-b border-line px-5 pb-3 pt-5 sm:px-7 sm:pt-6">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Pill tone="muted" className="capitalize">{note.template === "cornell" ? "Cornell notes" : note.template === "lab" ? "Lab report" : note.template === "meeting" ? "Meeting notes" : "Note"}</Pill>
                <span className="text-[11px] text-muted">Updated {formatDateTime(lastSavedAt ?? note.updatedAt)} · {wordCount} words</span>
              </div>
              <label htmlFor="note-title" className="sr-only">Note title</label>
              <input
                id="note-title"
                value={title}
                onChange={(event) => onTitleChange(event.target.value)}
                onBlur={() => { if (!title.trim()) onTitleChange("Untitled note"); }}
                placeholder="Untitled note"
                maxLength={160}
                className="w-full border-0 bg-transparent p-0 font-display text-[2.1rem] leading-[1.08] tracking-[-0.01em] text-ink placeholder:text-faint focus:outline-none sm:text-[2.6rem]"
              />
            </div>

            {/* Toolbar */}
            <div className="no-print sticky top-14 z-20 flex flex-wrap items-center gap-0.5 border-b border-line bg-surface/95 px-3 py-2 backdrop-blur sm:px-5 lg:top-16" role="toolbar" aria-label="Formatting">
              <TB label="Undo" onClick={() => editor.chain().focus().undo().run()} disabled={!editor.can().undo()}><Undo2 className="h-4 w-4" /></TB>
              <TB label="Redo" onClick={() => editor.chain().focus().redo().run()} disabled={!editor.can().redo()}><Redo2 className="h-4 w-4" /></TB>
              <span className="toolbar-divider" />
              <TB label="Bold" active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}><Bold className="h-4 w-4" /></TB>
              <TB label="Italic" active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic className="h-4 w-4" /></TB>
              <TB label="Underline" active={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}><UnderlineIcon className="h-4 w-4" /></TB>
              <TB label="Strikethrough" active={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough className="h-4 w-4" /></TB>
              <TB label="Inline code" active={editor.isActive("code")} onClick={() => editor.chain().focus().toggleCode().run()}><Code className="h-4 w-4" /></TB>
              <span className="toolbar-divider" />
              <TB label="Heading 1" active={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}><Heading1 className="h-4 w-4" /></TB>
              <TB label="Heading 2" active={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}><Heading2 className="h-4 w-4" /></TB>
              <TB label="Heading 3" active={editor.isActive("heading", { level: 3 })} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}><Heading3 className="h-4 w-4" /></TB>
              <TB label="Paragraph" active={editor.isActive("paragraph")} onClick={() => editor.chain().focus().setParagraph().run()}><Pencil className="h-4 w-4" /></TB>
              <span className="toolbar-divider" />
              <TB label="Bullet list" active={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}><List className="h-4 w-4" /></TB>
              <TB label="Numbered list" active={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered className="h-4 w-4" /></TB>
              <TB label="Checklist" active={editor.isActive("taskList")} onClick={() => editor.chain().focus().toggleTaskList().run()}><ListTodo className="h-4 w-4" /></TB>
              <TB label="Quote" active={editor.isActive("blockquote")} onClick={() => editor.chain().focus().toggleBlockquote().run()}><Quote className="h-4 w-4" /></TB>
              <TB label="Code block" active={editor.isActive("codeBlock")} onClick={() => editor.chain().focus().toggleCodeBlock().run()}><SquareCode className="h-4 w-4" /></TB>
              <TB label="Horizontal rule" onClick={() => editor.chain().focus().setHorizontalRule().run()}><Minus className="h-4 w-4" /></TB>
              <span className="toolbar-divider" />
              <TB label="Insert table" onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Table2 className="h-4 w-4" /></TB>
              <TB label="Insert math" onClick={() => { setMathLatex(""); setMathOpen(true); }}><Sigma className="h-4 w-4" /></TB>
              <TB label="Insert link" active={editor.isActive("link")} onClick={() => { setLinkUrl(editor.getAttributes("link").href ?? ""); setLinkError(""); setLinkOpen(true); }}><Link2 className="h-4 w-4" /></TB>
              <TB label="Insert image" onClick={() => imageInputRef.current?.click()}><ImageIcon className="h-4 w-4" /></TB>
              <TB label="Draw a diagram" onClick={() => setDrawOpen(true)}><Pencil className="h-4 w-4 text-primary" /></TB>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  if (file.size > 3 * 1024 * 1024) { toast("Pick an image under 3 MB so notes stay fast.", "info"); return; }
                  try {
                    const dataUrl = await fileToDataUrl(file);
                    editor.chain().focus().setImage({ src: dataUrl, alt: file.name.replace(/\.[a-z0-9]+$/i, "") }).run();
                  } catch (err) { toast(errorMessage(err), "danger"); }
                }}
              />
            </div>

            {/* Contextual table controls */}
            {editor.isActive("table") && (
              <div className="no-print flex flex-wrap items-center gap-1.5 border-b border-line bg-paper/70 px-4 py-2.5 text-xs">
                <span className="mr-1 font-bold text-muted">Table:</span>
                <button type="button" className="btn-secondary btn-sm" onClick={() => editor.chain().focus().addRowAfter().run()}><Plus className="h-3 w-3" /> Row</button>
                <button type="button" className="btn-secondary btn-sm" onClick={() => editor.chain().focus().addColumnAfter().run()}><Plus className="h-3 w-3" /> Column</button>
                <button type="button" className="btn-secondary btn-sm" onClick={() => editor.chain().focus().deleteRow().run()}>Delete row</button>
                <button type="button" className="btn-secondary btn-sm" onClick={() => editor.chain().focus().deleteColumn().run()}>Delete column</button>
                <button type="button" className="btn-secondary btn-sm" onClick={() => editor.chain().focus().deleteTable().run()}><Trash2 className="h-3 w-3" /> Delete table</button>
              </div>
            )}

            {editor && (
              <BubbleMenu editor={editor} tippyOptions={{ duration: 120, placement: "top" }}>
                <div className="flex items-center gap-0.5 rounded-2xl border border-[#2c3142] bg-[#12151f] p-1.5 text-[#f4f1ea] shadow-2xl">
                  <button type="button" className="bubble-btn" onMouseDown={(event) => event.preventDefault()} onClick={() => { const text = selectedText(); if (text) void runAi("flashcards", text); else toast("Select some text first.", "info"); }} disabled={Boolean(aiBusy)}>
                    <Layers className="h-3.5 w-3.5 text-[#ffe45c]" aria-hidden="true" /> Flashcard
                  </button>
                  <button type="button" className="bubble-btn" onMouseDown={(event) => event.preventDefault()} onClick={() => { const text = selectedText(); if (text) void runAi("quiz", text); else toast("Select some text first.", "info"); }} disabled={Boolean(aiBusy)}>
                    <ListChecks className="h-3.5 w-3.5 text-[#b9e6d3]" aria-hidden="true" /> Quiz
                  </button>
                  <button type="button" className="bubble-btn" onMouseDown={(event) => event.preventDefault()} onClick={() => { const text = selectedText(); if (text) void runAi("explain", text); else toast("Select some text first.", "info"); }} disabled={Boolean(aiBusy)}>
                    <Lightbulb className="h-3.5 w-3.5 text-[#ffb4a2]" aria-hidden="true" /> Explain
                  </button>
                  <button type="button" className="bubble-btn" onMouseDown={(event) => event.preventDefault()} onClick={() => { const text = selectedText(); if (!text) return; stopSpeaking(); const started = speak(text, { onEnd: () => setListening(false) }); if (started) { setListening(true); toast("Reading the selection aloud.", "info"); } else toast("Read-aloud is not supported in this browser.", "danger"); }}>
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" /> Listen
                  </button>
                  {aiBusy && <Loader2 className="mx-1.5 h-3.5 w-3.5 animate-spin text-[#ffe45c]" aria-label="Working" />}
                </div>
              </BubbleMenu>
            )}

            <div className="px-5 py-5 sm:px-7 sm:py-6" onClick={() => editor.chain().focus().run()}>
              <EditorContent editor={editor} />
            </div>
            <div className="no-print border-t border-line bg-paper/40 px-5 py-3 text-[11px] leading-relaxed text-muted sm:px-7">
              Type <span className="kbd">$x^2$</span> for math, <span className="kbd">```</span> for a code block, and <span className="kbd">[[Note title]]</span> to link another note. Select text for flashcard, quiz, explain, and listen actions.
            </div>
          </Card>

          {/* Comments */}
          <Card className="no-print mt-5">
            <button type="button" className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left" onClick={() => setCommentsOpen((value) => !value)} aria-expanded={commentsOpen}>
              <span className="inline-flex items-center gap-2 text-[15px] font-bold text-ink"><MessageSquare className="h-4 w-4 text-primary" aria-hidden="true" /> Comments <span className="rounded-full bg-ink/[0.07] px-2 py-0.5 text-[11px] font-bold text-muted">{comments.length}</span></span>
              <span className="text-xs font-semibold text-muted">{commentsOpen ? "Hide" : "Show"}</span>
            </button>
            {commentsOpen && (
              <div className="border-t border-line px-5 py-4">
                {comments.length === 0 ? (
                  <p className="text-sm leading-relaxed text-muted">No comments yet. Leave a question for yourself, or share the note and discuss a passage together.</p>
                ) : (
                  <ul className="space-y-3">
                    {comments.map((comment) => (
                      <li key={comment.id} className="rounded-xl bg-paper/70 px-3.5 py-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-ink">{comment.authorName}</span>
                          <span className="text-[10px] font-medium text-faint">{timeAgo(comment.createdAt)}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink/85">{comment.body}</p>
                      </li>
                    ))}
                  </ul>
                )}
                <form onSubmit={postComment} className="mt-4">
                  <label htmlFor="new-comment" className="sr-only">Add a comment</label>
                  <textarea id="new-comment" value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder="Ask a question or leave a note for your study group…" className="input min-h-[76px]" maxLength={2000} />
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-faint">{commentText.length}/2000</span>
                    <Button type="submit" size="sm" loading={commentBusy} disabled={!commentText.trim()}>Post comment</Button>
                  </div>
                </form>
              </div>
            )}
          </Card>
        </div>

        {/* ------------------------------ Side rail ------------------------- */}
        <aside className="no-print space-y-5 xl:col-span-4">
          {/* Study tools */}
          <Card className="p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">Study tools</p>
                <h2 className="mt-1 text-[15px] font-bold text-ink">Turn this note into practice</h2>
              </div>
              {aiBusy && <Loader2 className="mt-1 h-4 w-4 animate-spin text-primary" aria-label="Generating" />}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => runAi("summarize", selectedText() || undefined)} disabled={Boolean(aiBusy)} className="tool-btn">
                {aiBusy === "summarize" ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : <FileText className="h-4 w-4 text-primary" />} Summarize
              </button>
              <button type="button" onClick={() => runAi("outline", selectedText() || undefined)} disabled={Boolean(aiBusy)} className="tool-btn">
                {aiBusy === "outline" ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : <List className="h-4 w-4 text-primary" />} Outline
              </button>
              <button type="button" onClick={() => runAi("concept_map", selectedText() || undefined)} disabled={Boolean(aiBusy)} className="tool-btn">
                {aiBusy === "concept_map" ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : <Network className="h-4 w-4 text-primary" />} Concept map
              </button>
              <button type="button" onClick={() => runAi("flashcards", selectedText() || undefined)} disabled={Boolean(aiBusy)} className="tool-btn">
                {aiBusy === "flashcards" ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : <Layers className="h-4 w-4 text-primary" />} Flashcards
              </button>
              <button type="button" onClick={() => runAi("quiz", selectedText() || undefined)} disabled={Boolean(aiBusy)} className="tool-btn">
                {aiBusy === "quiz" ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : <ListChecks className="h-4 w-4 text-primary" />} Practice quiz
              </button>
              <button type="button" onClick={toggleListen} className="tool-btn">
                <Volume2 className="h-4 w-4 text-primary" /> {listening ? "Stop reading" : "Read aloud"}
              </button>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">
              If you have text selected, tools use just that selection. Otherwise they use the whole note. You can edit or delete anything generated.
            </p>
            {aiBusy === "concept_map" && <div className="mt-3 flex items-center gap-2 rounded-xl bg-paper px-3 py-2.5 text-xs font-medium text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Drawing your concept map…</div>}
          </Card>

          {/* AI result panel */}
          {aiPanel && (
            <Card className="animate-fade-up p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-[15px] font-bold text-ink">
                  {aiPanel.action === "summarize" ? "Summary" : aiPanel.action === "outline" ? "One-click outline" : "Concept map"}
                </h3>
                <button type="button" onClick={() => setAiPanel(null)} className="btn-icon h-8 w-8" aria-label="Dismiss result"><X className="h-4 w-4" /></button>
              </div>
              {aiPanel.mock && <p className="mb-3 rounded-lg bg-paper px-2.5 py-1.5 text-[11px] text-muted">Mock AI made this. Add a real AI key on the server for deeper results.</p>}
              {aiPanel.action === "summarize" && <Markdown className="text-sm">{aiPanel.summary}</Markdown>}
              {aiPanel.action === "outline" && (
                aiPanel.outline.sections.length === 0 ? <p className="text-sm text-muted">No outline could be made. Add more detail to the note.</p> : (
                  <ol className="space-y-3">
                    {aiPanel.outline.sections.map((section, index) => (
                      <li key={index}>
                        <p className="text-sm font-bold text-ink">{index + 1}. {section.heading}</p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm leading-relaxed text-muted">
                          {section.points.map((point, pointIndex) => <li key={pointIndex}>{point}</li>)}
                        </ul>
                      </li>
                    ))}
                  </ol>
                )
              )}
              {aiPanel.action === "concept_map" && (
                <ConceptMap
                  graph={aiPanel.conceptMap}
                  selected={selectedNode}
                  onSelect={(nodeId) => setSelectedNode((current) => (current === nodeId ? null : nodeId))}
                />
              )}
            </Card>
          )}

          {/* Backlinks */}
          <Card className="p-5">
            <SectionTitle title="Backlinks" description="Notes that mention this one with [[double brackets]]." />
            {note.backlinks.length === 0 ? (
              <p className="text-sm leading-relaxed text-muted">No other note links here yet. In any note, type <span className="kbd">[[{note.title}]]</span> and it will show up in this list.</p>
            ) : (
              <ul className="space-y-2">
                {note.backlinks.map((backlink) => (
                  <li key={backlink.id}>
                    <Link to={`/notes/${backlink.id}`} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-paper/50 px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:border-primary/40 hover:text-primary">
                      <span className="truncate">{backlink.title}</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Share */}
          <Card className="p-5">
            <SectionTitle title="Share & collaborate" description="Invite a classmate to edit together in real time and comment." />
            {shareToken ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="secondary" className="flex-1" icon={<Copy className="h-4 w-4" />} onClick={copyShareLink}>Copy link</Button>
                <Link to={`/collab/${shareToken}`} className="btn-primary flex-1"><ExternalLink className="h-4 w-4" /> Open room</Link>
              </div>
            ) : (
              <Button variant="secondary" className="w-full" icon={<Share2 className="h-4 w-4" />} loading={shareBusy} onClick={() => void createShare(false)}>Create a share link</Button>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-muted">Anyone with the link can open the note and leave comments. Only you and invited collaborators in the room can edit. Reset the link any time.</p>
          </Card>
        </aside>
      </div>

      {/* ----------------------------- Modals ---------------------------- */}
      <Modal
        open={historyOpen}
        onClose={() => { if (!restoreBusy) setHistoryOpen(false); }}
        title="Version history"
        description="A snapshot is saved before every edit, including collab edits that replace formatting. Restoring also saves the current note first, so you can undo a restore."
        size="lg"
      >
        {historyError && <InlineNotice tone="danger" className="mb-3">{historyError}</InlineNotice>}
        {historyBusy ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted" role="status"><Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" /> Loading versions…</p>
        ) : versions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-8 text-center">
            <History className="mx-auto h-6 w-6 text-muted" aria-hidden="true" />
            <p className="mt-2 text-sm font-semibold text-ink">No earlier versions yet</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">The next time this note changes, the version before the change will appear here.</p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {versions.map((version) => (
              <li key={version.id} className="rounded-2xl border border-line bg-paper/40 px-4 py-3.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-bold text-ink">{version.title || "Untitled note"}</p>
                      <Pill tone={version.reason === "collab" ? "lemon" : version.reason === "restore" ? "primary" : "muted"} className="!py-0.5 !text-[10px]">
                        {version.reason === "collab" ? "Before a collab edit" : version.reason === "restore" ? "Before a restore" : "Before an edit"}
                      </Pill>
                    </div>
                    <p className="mt-1 text-[11px] text-muted">{formatDateTime(version.createdAt)} · {timeAgo(version.createdAt)} · {version.wordCount} word{version.wordCount === 1 ? "" : "s"}</p>
                    <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted">{version.excerpt || "This version was empty."}</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0 self-start"
                    loading={restoreBusy === version.id}
                    disabled={Boolean(restoreBusy)}
                    icon={restoreBusy === version.id ? undefined : <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={() => void restoreVersion(version)}
                  >
                    Restore
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <ConfirmDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} onConfirm={confirmDelete} title="Delete this note?" confirmLabel="Delete note" busy={deleting}>
        <p>“{title || note.title}” will be removed from your notebook, along with its backlinks and comments. Cards made from it stay in their decks. This cannot be undone.</p>
      </ConfirmDialog>

      {/* AI result modal */}
      <Modal
        open={Boolean(aiModal)}
        onClose={() => setAiModal(null)}
        title={aiModal?.action === "flashcards" ? "Flashcards ready" : aiModal?.action === "quiz" ? "Practice quiz ready" : "Plain-English explanation"}
        description={aiModal?.action === "flashcards" ? "Made from the text you selected." : aiModal?.action === "quiz" ? "Questions are waiting in Quizzes. Wrong answers go to your review queue." : "A different way of saying the same idea."}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAiModal(null)}>Close</Button>
            {aiModal?.action === "flashcards" && (
              <>
                <Link to={`/flashcards/${aiModal.deckId}`} className="btn-secondary"><Layers className="h-4 w-4" /> Open deck</Link>
                <Link to={`/flashcards/${aiModal.deckId}/study`} className="btn-primary">Study now <ArrowRight className="h-4 w-4" /></Link>
              </>
            )}
            {aiModal?.action === "quiz" && (
              <Link to={`/quizzes/${aiModal.quizId}`} className="btn-primary">Start quiz <ArrowRight className="h-4 w-4" /></Link>
            )}
          </>
        }
      >
        {aiModal?.action === "flashcards" && (
          <div>
            <div className="flex items-start gap-3 rounded-2xl bg-lemon/50 p-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-ink"><Layers className="h-5 w-5" /></span>
              <div>
                <p className="text-lg font-bold text-ink">{aiModal.cardsCount} new card{aiModal.cardsCount === 1 ? "" : "s"} in “{aiModal.deckTitle}”</p>
                <p className="mt-0.5 text-sm text-muted">They’re due now. Rate them Again, Hard, Good, or Easy to set the next date.</p>
              </div>
            </div>
            {aiModal.mock && <p className="mt-3 text-xs text-muted">Mock AI generated these cards from your text. Review them before your exam.</p>}
          </div>
        )}
        {aiModal?.action === "quiz" && (
          <div>
            <div className="flex items-start gap-3 rounded-2xl bg-primary/[0.07] p-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-coral/20 text-coral"><ListChecks className="h-5 w-5" /></span>
              <div>
                <p className="text-lg font-bold text-ink">{aiModal.title}</p>
                <p className="mt-0.5 text-sm text-muted">{aiModal.questionCount} questions · untimed by default. Take it once to see what needs another look.</p>
              </div>
            </div>
            {aiModal.mock && <p className="mt-3 text-xs text-muted">Mock AI wrote these questions from your note. If something looks off, trust your course material.</p>}
          </div>
        )}
        {aiModal?.action === "explain" && (
          <div>
            <Markdown>{aiModal.explanation}</Markdown>
            <p className="mt-4 rounded-xl bg-paper px-3.5 py-2.5 text-xs leading-relaxed text-muted">
              {aiModal.mock ? "Mock AI gives a short template explanation. Add a real AI key on the server for a fuller, more specific answer." : "AI can be wrong. Check formulas and facts against your course material."}
            </p>
          </div>
        )}
      </Modal>

      {/* Share modal */}
      <Modal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title="Share this note"
        description="Real-time collaboration with comments. Anyone with the link can view and comment."
        size="md"
        footer={
          <>
            <Button variant="secondary" loading={shareBusy} icon={<RotateCcw className="h-4 w-4" />} onClick={() => void createShare(true)}>Reset link</Button>
            <Button className="flex-1 sm:flex-none" icon={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} onClick={copyShareLink}>{copied ? "Copied" : "Copy link"}</Button>
          </>
        }
      >
        {shareToken ? (
          <>
            {shareBusy && <p className="mb-2 inline-flex items-center gap-2 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Creating a new link…</p>}
            <label htmlFor="share-link" className="label">Share link</label>
            <div className="flex gap-2">
              <Input id="share-link" readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} className="font-mono text-xs" />
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to={`/collab/${shareToken}`} className="btn-primary" onClick={() => setShareOpen(false)}><ExternalLink className="h-4 w-4" /> Open collaboration room</Link>
              {window.isSecureContext && "share" in navigator && (
                <Button variant="secondary" icon={<Share2 className="h-4 w-4" />} onClick={() => void navigator.share({ title: title || note.title, url: shareUrl }).catch(() => {})}>Share…</Button>
              )}
            </div>
            <ul className="mt-4 space-y-1.5 text-xs leading-relaxed text-muted">
              <li>• Collaborators open the link, type a name, and edit together. Changes merge live.</li>
              <li>• Resetting the link stops old links from opening the note. The current link keeps working if you close this dialog.</li>
              <li>• The note is still encrypted at rest in your notebook. Shared rooms keep a live copy on the server while you edit.</li>
            </ul>
          </>
        ) : (
          <div className="py-2">
            <p className="text-sm leading-relaxed text-muted">No share link exists for this note yet.</p>
            <Button className="mt-4" icon={<Share2 className="h-4 w-4" />} loading={shareBusy} onClick={() => void createShare(false)}>Create a share link</Button>
          </div>
        )}
      </Modal>

      {/* Link modal */}
      <Modal
        open={linkOpen}
        onClose={() => setLinkOpen(false)}
        title="Add a link"
        size="sm"
        footer={
          <>
            {editor.isActive("link") && <Button variant="ghost" onClick={() => { editor.chain().focus().extendMarkRange("link").unsetLink().run(); setLinkOpen(false); }}>Remove link</Button>}
            <Button variant="secondary" onClick={() => setLinkOpen(false)}>Cancel</Button>
            <Button
              onClick={() => {
                let url = linkUrl.trim();
                if (!url) { setLinkError("Paste a web address first."); return; }
                if (!/^(https?:\/\/|mailto:|tel:)/i.test(url)) url = `https://${url}`;
                try { new URL(url); } catch { setLinkError("That does not look like a valid address."); return; }
                editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
                setLinkOpen(false);
              }}
            >
              {editor.isActive("link") ? "Update link" : "Add link"}
            </Button>
          </>
        }
      >
        <label htmlFor="link-url" className="label">Web address</label>
        <Input id="link-url" value={linkUrl} onChange={(event) => { setLinkUrl(event.target.value); setLinkError(""); }} placeholder="https://…" invalid={Boolean(linkError)} autoFocus />
        {linkError ? <p className="error-text">{linkError}</p> : <p className="hint">If you selected text, the link is applied to it. Otherwise the address is inserted at your cursor.</p>}
      </Modal>

      {/* Math modal */}
      <Modal
        open={mathOpen}
        onClose={() => setMathOpen(false)}
        title="Insert math"
        description="Write LaTeX between dollar signs. It renders right in your note."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMathOpen(false)}>Cancel</Button>
            <Button
              icon={<Sigma className="h-4 w-4" />}
              onClick={() => {
                const latex = mathLatex.trim();
                if (!latex) { toast("Type a formula first, like E = mc^2.", "info"); return; }
                editor.chain().focus().insertContent(` $${latex.replace(/\$/g, "")}$ `).run();
                setMathOpen(false);
              }}
            >
              Insert formula
            </Button>
          </>
        }
      >
        <label htmlFor="math-latex" className="label">LaTeX formula</label>
        <Input id="math-latex" value={mathLatex} onChange={(event) => setMathLatex(event.target.value)} placeholder="e.g. \frac{a}{b} = c^2" className="font-mono" autoFocus />
        <div className="mt-3 rounded-xl border border-line bg-paper p-3 text-sm">
          <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-faint">Preview</p>
          {mathLatex.trim() ? <LatexPreview latex={mathLatex.trim()} /> : <span className="text-muted">Your formula preview shows here.</span>}
        </div>
      </Modal>

      {/* Drawing modal */}
      <DrawingModal open={drawOpen} onClose={() => setDrawOpen(false)} onInsert={(dataUrl) => { editor.chain().focus().setImage({ src: dataUrl, alt: "Hand-drawn diagram" }).run(); setDrawOpen(false); toast("Drawing added to your note.", "success"); }} />
    </div>
  );
}

/* ----------------------------- Helpers ------------------------------ */

function TB({ label, active, onClick, disabled, children }: { label: string; active?: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn("inline-flex h-8 w-8 items-center justify-center rounded-lg transition hover:bg-ink/[0.07] disabled:pointer-events-none disabled:opacity-30", active ? "bg-primary/15 text-primary" : "text-ink/75")}
    >
      {children}
    </button>
  );
}

function LatexPreview({ latex }: { latex: string }) {
  // Lazy import keeps KaTeX out of the initial note-list bundle path.
  const [html, setHtml] = useState("");
  useEffect(() => {
    let active = true;
    import("katex")
      .then((mod) => {
        if (!active) return;
        const katex = mod.default;
        setHtml(katex.renderToString(latex, { displayMode: false, throwOnError: false, strict: false }));
      })
      .catch(() => {
        if (active) setHtml("");
      });
    return () => { active = false; };
  }, [latex]);
  if (!html) return <code className="text-xs">{latex}</code>;
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}

/* --------------------------- Concept map ---------------------------- */

const GROUP_COLORS = [
  { fill: "#dbe4ff", stroke: "#1f4bff", text: "#13256b" },
  { fill: "#ffe8df", stroke: "#e0613d", text: "#6b250f" },
  { fill: "#fdf0b5", stroke: "#b58a00", text: "#4a3800" },
  { fill: "#d4f2e6", stroke: "#1f8a68", text: "#0d3d2e" },
  { fill: "#eadfff", stroke: "#7651d8", text: "#35206e" },
];

function ConceptMap({ graph, selected, onSelect }: { graph: ConceptMapResult; selected: string | null; onSelect: (id: string) => void }) {
  const nodes = graph.nodes ?? [];
  const edges = graph.edges ?? [];
  const width = 660;
  const height = 420;
  const positions = useMemo(() => {
    const map: Record<string, { x: number; y: number }> = {};
    const count = nodes.length;
    if (count === 1) {
      map[nodes[0].id] = { x: width / 2, y: height / 2 };
      return map;
    }
    nodes.forEach((node, index) => {
      const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
      const rx = Math.min(260, 110 + count * 16);
      const ry = Math.min(155, 80 + count * 9);
      map[node.id] = { x: width / 2 + Math.cos(angle) * rx, y: height / 2 + Math.sin(angle) * ry };
    });
    return map;
  }, [nodes]);

  if (nodes.length === 0) {
    return <p className="text-sm text-muted">No concept map could be made. Add a few sentences with clear ideas and try again.</p>;
  }

  const neighbors = selected ? edges.filter((edge) => edge.source === selected || edge.target === selected) : [];
  const labelOf = (id: string) => nodes.find((node) => node.id === id)?.label ?? id;
  const selectedNode = nodes.find((node) => node.id === selected) ?? null;

  return (
    <div>
      <div className="overflow-hidden rounded-2xl border border-line bg-paper">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="group" aria-label={`Concept map with ${nodes.length} ideas and ${edges.length} connections`}>
          {edges.map((edge, index) => {
            const a = positions[edge.source];
            const b = positions[edge.target];
            if (!a || !b) return null;
            const active = !selected || edge.source === selected || edge.target === selected;
            const highlighted = selected && (edge.source === selected || edge.target === selected);
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            return (
              <g key={index} opacity={active ? 1 : 0.18}>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={highlighted ? "#1f4bff" : "#8b93a7"} strokeWidth={highlighted ? 2.5 : 1.5} strokeDasharray={highlighted ? undefined : "4 4"} />
                {(highlighted || edges.length <= 6) && edge.label && (
                  <text x={mx} y={my - 5} textAnchor="middle" fontSize="10" fontWeight="600" fill="#3d4352" style={{ paintOrder: "stroke", stroke: "#f4f1ea", strokeWidth: 4 }}>
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}
          {nodes.map((node) => {
            const pos = positions[node.id];
            if (!pos) return null;
            const palette = GROUP_COLORS[Math.abs(node.group ?? 0) % GROUP_COLORS.length];
            const isSelected = selected === node.id;
            const dimmed = Boolean(selected) && !isSelected && !neighbors.some((edge) => edge.source === node.id || edge.target === node.id);
            const short = node.label.length > 20 ? `${node.label.slice(0, 19)}…` : node.label;
            const w = Math.min(156, Math.max(92, short.length * 7.2 + 22));
            return (
              <g
                key={node.id}
                transform={`translate(${Math.min(width - w / 2 - 6, Math.max(w / 2 + 6, pos.x))}, ${Math.min(height - 26, Math.max(26, pos.y))})`}
                opacity={dimmed ? 0.28 : 1}
                role="button"
                tabIndex={0}
                aria-label={`${node.label}${isSelected ? ", selected" : ""}. Press Enter to focus connections.`}
                aria-pressed={isSelected}
                onClick={() => onSelect(node.id)}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(node.id); } }}
                className="cursor-pointer outline-none"
              >
                <rect x={-w / 2} y={-20} width={w} height={40} rx={13} fill={palette.fill} stroke={isSelected ? "#12151f" : palette.stroke} strokeWidth={isSelected ? 3 : 1.5} />
                <text textAnchor="middle" dominantBaseline="central" fontSize="12" fontWeight="700" fill={palette.text}>{short}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mt-3 rounded-xl bg-paper px-3.5 py-3 text-xs leading-relaxed text-muted" aria-live="polite">
        {selectedNode ? (
          <>
            <p className="font-bold text-ink">{selectedNode.label}</p>
            {neighbors.length === 0 ? (
              <p className="mt-1">No connections to other ideas yet.</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {neighbors.map((edge, index) => (
                  <li key={index}>
                    <span className="font-semibold text-primary">{edge.label || "connects to"}</span> → {labelOf(edge.source === selectedNode.id ? edge.target : edge.source)}
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="link mt-2 text-[11px]" onClick={() => onSelect(selectedNode.id)}>Show the whole map</button>
          </>
        ) : (
          <p>Tap any idea to focus its connections. {edges.length} connection{edges.length === 1 ? "" : "s"} in this map.</p>
        )}
      </div>
    </div>
  );
}

/* --------------------------- Drawing modal -------------------------- */

function DrawingModal({ open, onClose, onInsert }: { open: boolean; onClose: () => void; onInsert: (dataUrl: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastRef = useRef<{ x: number; y: number } | null>(null);
  const [color, setColor] = useState("#1f4bff");
  const [size, setSize] = useState(4);

  const resetCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);

  useEffect(() => {
    if (open) window.setTimeout(resetCanvas, 60);
  }, [open, resetCanvas]);

  const pointFromEvent = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return { x: ((event.clientX - rect.left) / rect.width) * canvas.width, y: ((event.clientY - rect.top) / rect.height) * canvas.height };
  };

  const start = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(event.pointerId);
    drawingRef.current = true;
    const point = pointFromEvent(event);
    lastRef.current = point;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, size / 2, 0, Math.PI * 2);
    ctx.fill();
  };
  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    const last = lastRef.current;
    if (!ctx || !last) return;
    const point = pointFromEvent(event);
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    lastRef.current = point;
  };
  const end = () => { drawingRef.current = false; lastRef.current = null; };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Draw a diagram"
      description="Sketch a quick diagram or label a process. It is inserted into your note as an image."
      size="lg"
      footer={
        <>
          <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={resetCanvas}>Clear</Button>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            icon={<Plus className="h-4 w-4" />}
            onClick={() => {
              const canvas = canvasRef.current;
              if (!canvas) return;
              onInsert(canvas.toDataURL("image/png"));
            }}
          >
            Add to note
          </Button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5" role="group" aria-label="Pen colour">
          {["#1f4bff", "#12151f", "#e0472f", "#1f8a68", "#b58a00"].map((swatch) => (
            <button key={swatch} type="button" onClick={() => setColor(swatch)} aria-label={`Pen colour ${swatch}`} aria-pressed={color === swatch} className={cn("h-7 w-7 rounded-full border-2 transition", color === swatch ? "scale-110 border-ink" : "border-transparent")} style={{ backgroundColor: swatch }} />
          ))}
        </div>
        <div className="flex items-center gap-1.5" role="group" aria-label="Pen size">
          {[{ label: "Thin", value: 2 }, { label: "Medium", value: 4 }, { label: "Thick", value: 8 }].map((item) => (
            <button key={item.value} type="button" onClick={() => setSize(item.value)} aria-pressed={size === item.value} className={cn("rounded-lg border px-2.5 py-1 text-xs font-semibold transition", size === item.value ? "border-primary bg-primary/10 text-primary" : "border-line text-muted hover:text-ink")}>
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <canvas
        ref={canvasRef}
        width={720}
        height={420}
        className="w-full touch-none rounded-2xl border border-line bg-white"
        style={{ aspectRatio: "720 / 420" }}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
        onPointerCancel={end}
        aria-label="Drawing canvas. Use a mouse, finger, or stylus to draw."
      />
      <p className="mt-2 text-xs text-muted">Draw with a finger, stylus, or mouse. For formulas, use the math button instead so they stay searchable and sharp.</p>
    </Modal>
  );
}
