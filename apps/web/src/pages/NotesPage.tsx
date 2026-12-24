import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRight, ArrowUpRight, BookOpen, FileText, FlaskConical, MessageSquare, NotebookPen, Plus,
  Search, Sparkles, Users, X, Clock, Layers,
} from "lucide-react";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { Button, Card, EmptyState, ErrorState, InlineNotice, LoadingState, Modal, PageHeader, Pill } from "../components/ui";
import { cn, stripHtml, timeAgo } from "../lib/utils";
import { useApp } from "../context/AppContext";

interface NoteSummary {
  id: string;
  title: string;
  contentHtml: string;
  template: string;
  color: string;
  createdAt: string;
  updatedAt: string;
  excerpt: string;
  wordCount: number;
  backlinks: { id: string; title: string }[];
  commentCount: number;
}

interface Template {
  id: "blank" | "cornell" | "lab" | "meeting";
  label: string;
  description: string;
  html: string;
}

interface SearchResult {
  noteId: string;
  title: string;
  passage: string;
  score: number;
  updatedAt: string;
  chunkIndex: number;
}

const TEMPLATE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  blank: FileText,
  cornell: BookOpen,
  lab: FlaskConical,
  meeting: Users,
};

const ASK_SUGGESTIONS = [
  "What did I write about mitosis?",
  "Where did I note the Pythagorean theorem?",
  "What are the steps for the scientific method?",
];

function highlightPassage(passage: string, query: string): React.ReactNode {
  const terms = Array.from(new Set((query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((term) => !["what", "did", "write", "wrote", "about", "where", "note", "notes", "the", "and", "for"].includes(term))));
  if (terms.length === 0) return passage;
  const pattern = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  const parts = passage.split(pattern);
  return parts.map((part, index) =>
    terms.includes(part.toLowerCase()) ? (
      <mark key={index} className="rounded bg-lemon px-0.5 text-[#12151f]">{part}</mark>
    ) : (
      <React.Fragment key={index}>{part}</React.Fragment>
    ),
  );
}

export default function NotesPage() {
  useDocumentTitle("Notes");
  const navigate = useNavigate();
  const { toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, loading, error, reload } = useApi<{ notes: NoteSummary[] }>("/api/notes");
  const [query, setQuery] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [createError, setCreateError] = useState("");

  // "Ask your notes" state
  const askRef = useRef<HTMLDivElement>(null);
  const askInputRef = useRef<HTMLInputElement>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [askQuery, setAskQuery] = useState("");
  const [askedQuery, setAskedQuery] = useState("");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [askLoading, setAskLoading] = useState(false);
  const [askError, setAskError] = useState("");

  const runAsk = async (raw: string) => {
    const q = raw.trim();
    if (!q) {
      setAskError("Type a question about your notes first.");
      return;
    }
    setAskError("");
    setAskLoading(true);
    setAskedQuery(q);
    setResults(null);
    try {
      const response = await api<{ query: string; results: SearchResult[] }>(`/api/notes/search-semantic?q=${encodeURIComponent(q)}`);
      setResults(response.results);
    } catch (err) {
      setAskError(errorMessage(err));
    } finally {
      setAskLoading(false);
    }
  };

  // Deep links: ?new=1 opens the template picker, ?ask=1 opens the ask panel, ?ask=<question> runs a search.
  useEffect(() => {
    const newParam = searchParams.get("new");
    const askParam = searchParams.get("ask");
    if (newParam === "1") {
      setTemplateOpen(true);
      setSearchParams({}, { replace: true });
    } else if (askParam) {
      setAskOpen(true);
      window.setTimeout(() => {
        askRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        askInputRef.current?.focus();
      }, 120);
      if (askParam !== "1") {
        setAskQuery(askParam);
        void runAsk(askParam);
      }
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const notes = data?.notes ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((note) => note.title.toLowerCase().includes(q) || stripHtml(note.excerpt).toLowerCase().includes(q));
  }, [notes, query]);

  const createFromTemplate = async (template: Template) => {
    setCreating(template.id);
    setCreateError("");
    try {
      const response = await api<{ note: NoteSummary }>("/api/notes", { method: "POST", body: { template: template.id, title: template.id === "blank" ? "Untitled note" : template.label === "Cornell notes" ? "Cornell notes" : template.id === "lab" ? "Lab report" : "Meeting notes" } });
      setTemplateOpen(false);
      navigate(`/notes/${response.note.id}`);
    } catch (err) {
      setCreateError(errorMessage(err));
    } finally {
      setCreating(null);
    }
  };

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Your notebook."
        description="Write it once, then turn any selection into cards, a quiz, or a plain-English explanation. Link related notes with [[double brackets]] and ask across all of them."
        actions={
          <>
            <Button variant="secondary" icon={<Sparkles className="h-4 w-4 text-primary" />} onClick={() => { setAskOpen(true); window.setTimeout(() => { askRef.current?.scrollIntoView({ behavior: "smooth" }); askInputRef.current?.focus(); }, 60); }}>
              Ask your notes
            </Button>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => { setCreateError(""); setTemplateOpen(true); }}>
              New note
            </Button>
          </>
        }
      />

      {/* ------------------------- Ask your notes ------------------------- */}
      {askOpen && (
        <section ref={askRef} className="card-ink mb-6 scroll-mt-24 p-5 sm:p-6" aria-labelledby="ask-notes-title">
          <div className="pointer-events-none absolute -right-14 -top-16 h-44 w-44 rounded-full border-[20px] border-primary/70" aria-hidden="true" />
          <div className="relative z-10 flex items-start justify-between gap-3">
            <div>
              <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Ask your notes
              </p>
              <h2 id="ask-notes-title" className="mt-1.5 font-display text-3xl leading-none sm:text-4xl">What did you write about…</h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/65">Semantic search looks at meaning, not just exact words. It returns the note and the passage it came from.</p>
            </div>
            <button type="button" onClick={() => setAskOpen(false)} className="rounded-xl p-2 text-white/60 transition hover:bg-white/10 hover:text-white" aria-label="Close ask your notes">
              <X className="h-4 w-4" />
            </button>
          </div>
          <form
            className="relative z-10 mt-4 flex flex-col gap-2 sm:flex-row"
            onSubmit={(event) => { event.preventDefault(); void runAsk(askQuery); }}
          >
            <label className="sr-only" htmlFor="ask-notes-input">Ask a question about your notes</label>
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/45" aria-hidden="true" />
              <input
                ref={askInputRef}
                id="ask-notes-input"
                value={askQuery}
                onChange={(event) => setAskQuery(event.target.value)}
                placeholder="e.g. What did I write about mitosis?"
                className="h-12 w-full rounded-xl border border-white/15 bg-white/10 pl-10 pr-4 text-sm text-white placeholder:text-white/40 focus:border-[#ffe45c] focus:outline-none focus:ring-2 focus:ring-[#ffe45c]/30"
                autoComplete="off"
              />
            </div>
            <Button type="submit" variant="lemon" size="md" loading={askLoading} className="h-12 shrink-0">
              {askLoading ? "Searching…" : "Search notes"} <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </form>
          {!results && !askLoading && (
            <div className="relative z-10 mt-3 flex flex-wrap gap-2">
              {ASK_SUGGESTIONS.map((suggestion) => (
                <button key={suggestion} type="button" onClick={() => { setAskQuery(suggestion); void runAsk(suggestion); }} className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white/75 transition hover:border-[#ffe45c]/50 hover:text-white">
                  {suggestion}
                </button>
              ))}
            </div>
          )}
          {askError && <p className="relative z-10 mt-3 text-sm font-medium text-[#ffb4a2]" role="alert">{askError}</p>}
          {askLoading && (
            <div className="relative z-10 mt-5 space-y-2.5" role="status" aria-label="Searching your notes">
              {[0, 1].map((i) => <div key={i} className="h-20 animate-pulse rounded-2xl bg-white/[0.07]" />)}
            </div>
          )}
          {results && !askLoading && (
            <div className="relative z-10 mt-5">
              <p className="mb-2 text-xs font-semibold text-white/55">
                {results.length === 0 ? `No passages matched “${askedQuery}”.` : `${results.length} passage${results.length === 1 ? "" : "s"} for “${askedQuery}”, best match first.`}
              </p>
              {results.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/20 bg-white/[0.04] p-5 text-sm leading-relaxed text-white/65">
                  Try simpler words, or write a note about this topic first. Search only looks at notes saved in your notebook.
                </div>
              ) : (
                <ol className="space-y-2.5">
                  {results.map((result) => (
                    <li key={`${result.noteId}-${result.chunkIndex}`}>
                      <Link to={`/notes/${result.noteId}`} className="group block rounded-2xl bg-[#fbf8f0] p-4 text-[#12151f] transition hover:-translate-y-0.5 hover:shadow-xl">
                        <span className="flex items-start justify-between gap-3">
                          <span className="font-display text-xl leading-tight">{result.title}</span>
                          <span className="mt-0.5 shrink-0 rounded-full bg-[#1f4bff]/10 px-2 py-0.5 text-[10px] font-bold text-[#1f4bff]">match {Math.round(result.score * 100)}%</span>
                        </span>
                        <span className="mt-1.5 block text-sm leading-relaxed text-[#3a3f4d]">{highlightPassage(result.passage, askedQuery)}</span>
                        <span className="mt-2.5 inline-flex items-center gap-1 text-xs font-bold text-[#1f4bff]">Open note <ArrowUpRight className="h-3.5 w-3.5" /></span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </section>
      )}

      {/* ------------------------------ Filters --------------------------- */}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter by title or text…" className="input pl-9" aria-label="Filter notes" />
        </div>
        {data && (
          <p className="text-xs font-medium text-muted">
            {notes.length} note{notes.length === 1 ? "" : "s"} · {notes.reduce((sum, note) => sum + note.wordCount, 0).toLocaleString()} words saved
          </p>
        )}
      </div>

      {loading && !data && <LoadingState rows={4} label="Loading your notes" />}
      {error && !data && <ErrorState message={error} onRetry={reload} />}

      {data && notes.length === 0 && (
        <EmptyState
          icon={<NotebookPen className="h-6 w-6" />}
          title="Your notebook is empty"
          description="Start with a blank page or a ready-made template. Every note is encrypted at rest and available offline."
          action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => { setCreateError(""); setTemplateOpen(true); }}>Write your first note</Button>}
        />
      )}

      {data && notes.length > 0 && filtered.length === 0 && (
        <EmptyState
          icon={<Search className="h-6 w-6" />}
          title={`No notes match “${query.trim()}”`}
          description="Try a shorter word, or search by meaning across every note."
          action={
            <>
              <Button variant="secondary" onClick={() => setQuery("")}>Clear filter</Button>
              <Button icon={<Sparkles className="h-4 w-4" />} onClick={() => { setAskQuery(query.trim()); setAskOpen(true); window.setTimeout(() => { void runAsk(query.trim()); askRef.current?.scrollIntoView({ behavior: "smooth" }); }, 80); }}>Ask your notes instead</Button>
            </>
          }
        />
      )}

      {data && filtered.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((note) => {
            const Icon = TEMPLATE_ICONS[note.template] ?? FileText;
            return (
              <article key={note.id} className="card group relative flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:border-primary/35">
                <div className="flex items-start justify-between gap-3 p-5 pb-3">
                  <span className="icon-tile"><Icon className="h-5 w-5 text-primary" aria-hidden="true" /></span>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {note.template !== "blank" && <Pill tone="muted" className="capitalize">{note.template === "cornell" ? "Cornell" : note.template === "lab" ? "Lab" : "Meeting"}</Pill>}
                  </div>
                </div>
                <div className="flex-1 px-5">
                  <h2 className="text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">
                    <Link to={`/notes/${note.id}`} className="after:absolute after:inset-0 focus:outline-none">
                      <span className="line-clamp-2">{note.title}</span>
                    </Link>
                  </h2>
                  <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted">{note.excerpt || "Empty note — open to start writing."}</p>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line/70 px-5 py-3 text-[11px] font-medium text-muted">
                  <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" /> {timeAgo(note.updatedAt)}</span>
                  <span>{note.wordCount} words</span>
                  {note.commentCount > 0 && <span className="inline-flex items-center gap-1"><MessageSquare className="h-3 w-3" aria-hidden="true" /> {note.commentCount}</span>}
                  {note.backlinks.length > 0 && <span className="inline-flex items-center gap-1 text-primary"><Layers className="h-3 w-3" aria-hidden="true" /> {note.backlinks.length} backlink{note.backlinks.length === 1 ? "" : "s"}</span>}
                  <span className="ml-auto inline-flex items-center gap-1 font-semibold text-primary opacity-0 transition group-hover:opacity-100">Open <ArrowRight className="h-3 w-3" aria-hidden="true" /></span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* --------------------------- Template modal ----------------------- */}
      <Modal
        open={templateOpen}
        onClose={() => { if (!creating) setTemplateOpen(false); }}
        title="Start a new note"
        description="Pick a template. Templates just fill in headings you can edit or delete."
        size="lg"
      >
        {createError && <InlineNotice tone="danger" className="mb-4">{createError}</InlineNotice>}
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            { id: "blank" as const, label: "Blank note", description: "A clean page. Start anywhere.", html: "" },
            { id: "cornell" as const, label: "Cornell notes", description: "Cues, notes, and a summary row for review.", html: "" },
            { id: "lab" as const, label: "Lab report", description: "Question, hypothesis, method, data, and conclusion.", html: "" },
            { id: "meeting" as const, label: "Meeting notes", description: "Agenda, decisions, and action items.", html: "" },
          ].map((template) => {
            const Icon = TEMPLATE_ICONS[template.id] ?? FileText;
            const isBusy = creating === template.id;
            return (
              <button
                key={template.id}
                type="button"
                onClick={() => void createFromTemplate(template)}
                disabled={Boolean(creating)}
                className={cn("flex items-start gap-3 rounded-2xl border border-line bg-paper/50 p-4 text-left transition hover:border-primary/45 hover:bg-paper disabled:opacity-60", template.id === "blank" && "border-primary/25 bg-primary/[0.04]")}
              >
                <span className="icon-tile bg-surface"><Icon className="h-5 w-5 text-primary" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-ink">{template.label}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted">{template.description}</span>
                  <span className="mt-2 inline-block text-xs font-bold text-primary">{isBusy ? "Creating…" : "Use template →"}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-4 text-center text-xs text-muted">You can also open any note and turn selected text into flashcards or a quiz.</p>
        <div className="mt-2 text-center">
          <button type="button" className="link text-xs" onClick={() => { setTemplateOpen(false); toast("Tip: inside a note, select text to make cards, a quiz, or ask for an explanation.", "info"); }}>
            What can I do inside a note?
          </button>
        </div>
      </Modal>
    </div>
  );
}
