import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronLeft, Download, FileText, Flame, Image as ImageIcon,
  Gamepad2, Layers, ListChecks, Pencil, Play, Plus, RefreshCw, Search, Sparkles, SquareCode, Trash2, Volume2,
  VolumeX, X, CalendarDays, AlertCircle, Upload, RotateCcw, Clock, Zap,
} from "lucide-react";
import { useApi, useDocumentTitle, useNow } from "../lib/hooks";
import { ApiError, api, errorMessage, withToken } from "../lib/api";
import { useApp } from "../context/AppContext";
import {
  Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal,
  Pill, SectionTitle, Select, Textarea,
} from "../components/ui";
import { PhotoTextUpload } from "../components/PhotoTextUpload";
import { appendPhotoText } from "../lib/photoText";
import {
  clamp, cn, downloadBlob, fileToDataUrl, formatDate, formatDateLong, prettyExamDate, providerDisplayName, relativeDay,
  safeFilename, speak, speechSupported, stopSpeaking,
} from "../lib/utils";

/* ============================ SHARED TYPES ========================== */

export type CardType = "basic" | "cloze" | "multiple_choice" | "occlusion" | "audio";

export interface StudyCard {
  id: string;
  deckId?: string;
  type: CardType;
  front: string;
  back: string;
  data: Record<string, unknown>;
  tags?: string[];
  due?: string;
  stability?: number;
  difficulty?: number;
  elapsedDays?: number;
  scheduledDays?: number;
  reps?: number;
  lapses?: number;
  state?: number;
  lastReview?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface DeckRecord {
  id: string;
  title: string;
  description: string;
  className: string;
  examDate: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface OcclusionBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const CARD_TYPE_LABELS: Record<string, string> = {
  basic: "Basic",
  cloze: "Fill in the blank",
  multiple_choice: "Multiple choice",
  occlusion: "Image occlusion",
  audio: "Audio",
};

export const CARD_TYPE_ORDER: CardType[] = ["basic", "cloze", "multiple_choice", "occlusion", "audio"];

/** Read multiple-choice options from a card's data blob, ignoring blanks. */
export function parseChoices(data: Record<string, unknown>): string[] {
  const raw = data?.choices;
  if (!Array.isArray(raw)) return [];
  return raw.map((choice) => String(choice ?? "").trim()).filter(Boolean);
}

/** Read image-occlusion boxes. Coordinates are fractions of the image (0 to 1). */
export function parseBoxes(data: Record<string, unknown>): OcclusionBox[] {
  const raw = data?.boxes;
  if (!Array.isArray(raw)) return [];
  const boxes: OcclusionBox[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const box = item as Record<string, unknown>;
    const x = Number(box.x);
    const y = Number(box.y);
    const w = Number(box.w);
    const h = Number(box.h);
    if (![x, y, w, h].every(Number.isFinite)) continue;
    boxes.push({ x: clamp(x, 0, 1), y: clamp(y, 0, 1), w: clamp(w, 0, 1), h: clamp(h, 0, 1) });
  }
  return boxes.filter((box) => box.w > 0.001 && box.h > 0.001);
}

/** Pull the first hidden answer out of a cloze front like "The {{c1::nucleus}} divides". */
export function clozeAnswer(front: string): string {
  const match = /\{\{c\d+::([\s\S]*?)(?:::[^}]*)?\}\}/.exec(front);
  return match ? match[1].trim() : "";
}

/** Replace cloze markers with blanks (before reveal) or highlighted answers (after reveal). */
export function ClozeText({ text, revealed, className }: { text: string; revealed: boolean; className?: string }) {
  const nodes: React.ReactNode[] = [];
  const regex = /\{\{c\d+::([\s\S]*?)(?:::(.*?))?\}\}/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(<React.Fragment key={`t-${key++}`}>{text.slice(lastIndex, match.index)}</React.Fragment>);
    }
    const answer = match[1];
    const hint = match[2]?.trim();
    if (revealed) {
      nodes.push(
        <mark key={`c-${key++}`} className="rounded-md bg-lemon px-1.5 py-0.5 font-bold text-[#12151f]">
          {answer}
        </mark>,
      );
    } else {
      nodes.push(
        <span key={`c-${key++}`} className="mx-0.5 inline-flex items-baseline gap-1 rounded-md border-b-2 border-dashed border-primary bg-primary/10 px-2 py-0.5 align-baseline text-[0.92em] font-semibold text-primary">
          <span aria-hidden="true">{"_".repeat(Math.min(8, Math.max(3, Math.ceil(answer.length / 2))))}</span>
          <span className="sr-only">blank</span>
          {hint && <span className="text-[0.75em] font-medium text-muted">({hint})</span>}
        </span>,
      );
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    nodes.push(<React.Fragment key={`t-${key++}`}>{text.slice(lastIndex)}</React.Fragment>);
  }
  return <span className={cn("whitespace-pre-wrap", className)}>{nodes}</span>;
}

/** Image with boxes drawn over the hidden labels. Boxes disappear when revealed. */
export function OcclusionDiagram({
  image, boxes, revealed, alt = "Diagram with parts hidden for self-testing", className,
}: {
  image: string;
  boxes: OcclusionBox[];
  revealed: boolean;
  alt?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative w-full select-none overflow-hidden rounded-2xl border border-line bg-white", className)}>
      <img src={image} alt={alt} className="block h-auto w-full" draggable={false} />
      {boxes.map((box, index) => (
        <div
          key={index}
          aria-hidden="true"
          className={cn(
            "absolute rounded-[5px] border-2 transition-opacity duration-200",
            revealed ? "pointer-events-none border-transparent bg-transparent opacity-0" : "border-[#12151f] bg-[#12151f] opacity-100",
          )}
          style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
        />
      ))}
    </div>
  );
}

/* ============================== PAGE ================================ */

export default function DeckDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useApp();
  const now = useNow(60_000);
  const dataApi = useApi<{ deck: DeckRecord; cards: StudyCard[] }>(id ? `/api/decks/${id}` : null, [id]);
  const deck = dataApi.data?.deck;
  const cards = useMemo(() => dataApi.data?.cards ?? [], [dataApi.data]);

  useDocumentTitle(deck?.title ?? "Deck");

  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | CardType>("all");
  const [editDeckOpen, setEditDeckOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [cardModal, setCardModal] = useState<{ mode: "create" } | { mode: "edit"; card: StudyCard } | null>(null);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [cardToDelete, setCardToDelete] = useState<StudyCard | null>(null);
  const [deleteCardBusy, setDeleteCardBusy] = useState(false);

  const dueCount = cards.filter((card) => card.due && new Date(card.due).getTime() <= now.getTime()).length;
  const newCount = cards.filter((card) => (card.state ?? 0) === 0 || !card.reps).length;
  const reviewCount = cards.filter((card) => (card.state ?? 0) === 2).length;

  const filteredCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((card) => {
      if (typeFilter !== "all" && card.type !== typeFilter) return false;
      if (!q) return true;
      const tags = (card.tags ?? []).join(" ");
      const choices = parseChoices(card.data).join(" ");
      return `${card.front} ${card.back} ${tags} ${choices}`.toLowerCase().includes(q);
    });
  }, [cards, query, typeFilter]);

  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const card of cards) counts[card.type] = (counts[card.type] ?? 0) + 1;
    return counts;
  }, [cards]);

  const exportCsv = () => {
    if (!id || !deck) return;
    const link = document.createElement("a");
    link.href = withToken(`/api/decks/${id}/export.csv`);
    link.download = `${safeFilename(deck.title, "deck")}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast("CSV export started. Open it in Sheets or Excel.", "info");
  };

  const confirmDeleteDeck = async () => {
    if (!id || !deck) return;
    setDeleteBusy(true);
    try {
      await api(`/api/decks/${id}`, { method: "DELETE" });
      setDeleteOpen(false);
      navigate("/flashcards");
      toast(`Deleted “${deck.title}”.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeleteBusy(false);
    }
  };

  const confirmDeleteCard = async () => {
    if (!cardToDelete) return;
    setDeleteCardBusy(true);
    try {
      await api(`/api/cards/${cardToDelete.id}`, { method: "DELETE" });
      setCardToDelete(null);
      dataApi.reload();
      toast("Card deleted.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeleteCardBusy(false);
    }
  };

  const onCardSaved = () => {
    setCardModal(null);
    dataApi.reload();
  };

  const examText = deck?.examDate ? (() => {
    const date = new Date(`${deck.examDate}T12:00:00`);
    if (Number.isNaN(date.getTime())) return null;
    const left = Math.ceil((new Date(`${deck.examDate}T23:59:59`).getTime() - now.getTime()) / 86_400_000);
    return `${prettyExamDate(deck.examDate)}${left >= 0 ? ` · ${left === 0 ? "today" : `in ${left} day${left === 1 ? "" : "s"}`}` : " · past"}`;
  })() : null;

  if (dataApi.loading && !dataApi.data) {
    return (
      <div>
        <Link to="/flashcards" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All decks
        </Link>
        <div className="skeleton mt-4 h-10 w-2/3" />
        <div className="skeleton mt-3 h-4 w-1/2" />
        <LoadingState rows={4} label="Loading deck" className="mt-6" />
      </div>
    );
  }

  if ((dataApi.error && !dataApi.data) || (!dataApi.loading && !deck)) {
    return (
      <div>
        <Link to="/flashcards" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All decks
        </Link>
        <ErrorState
          className="mt-5"
          message={dataApi.error || "This deck could not be found. It may have been deleted."}
          onRetry={dataApi.reload}
        />
        <div className="mt-4">
          <Link to="/flashcards" className="btn-secondary">Back to flashcards</Link>
        </div>
      </div>
    );
  }

  if (!deck || !id) return null;

  return (
    <div className="animate-fade-up">
      <Link to="/flashcards" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted transition hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All decks
      </Link>

      {/* ----------------------------- Header ---------------------------- */}
      <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {deck.className && <Pill tone="primary">{deck.className}</Pill>}
            <Pill tone="muted">{cards.length} card{cards.length === 1 ? "" : "s"}</Pill>
          </div>
          <h1 className="page-title mt-2 break-words">{deck.title}</h1>
          {deck.description && <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted sm:text-[15px]">{deck.description}</p>}
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-muted">
            {examText && (
              <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                <CalendarDays className="h-3.5 w-3.5 text-coral" aria-hidden="true" /> Exam: {examText}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Updated {deck.updatedAt ? relativeDay(deck.updatedAt) : "recently"}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button variant="secondary" size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditDeckOpen(true)}>
            Edit deck
          </Button>
          <Button variant="secondary" size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={exportCsv}>
            Export CSV
          </Button>
          <Button variant="ghost" size="sm" icon={<Trash2 className="h-3.5 w-3.5" />} className="!text-danger hover:!bg-danger/10" onClick={() => setDeleteOpen(true)}>
            Delete
          </Button>
        </div>
      </div>

      {/* ------------------------------ Stats ---------------------------- */}
      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card p-4">
          <p className="section-label">Total cards</p>
          <p className="mt-1.5 font-display text-4xl leading-none text-ink">{cards.length}</p>
        </div>
        <div className="card p-4">
          <p className="section-label inline-flex items-center gap-1.5"><Flame className="h-3.5 w-3.5 text-coral" aria-hidden="true" /> Due now</p>
          <p className="mt-1.5 font-display text-4xl leading-none text-ink">{dueCount}</p>
        </div>
        <div className="card p-4">
          <p className="section-label">New</p>
          <p className="mt-1.5 font-display text-4xl leading-none text-ink">{newCount}</p>
        </div>
        <div className="card p-4">
          <p className="section-label">In review</p>
          <p className="mt-1.5 font-display text-4xl leading-none text-ink">{reviewCount}</p>
        </div>
      </div>

      {/* --------------------------- Study actions ----------------------- */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {dueCount > 0 ? (
          <Link to={`/flashcards/${id}/study`} className="btn-primary">
            <Play className="h-4 w-4" aria-hidden="true" /> Study {dueCount} due
          </Link>
        ) : (
          <Link to={`/flashcards/${id}/study`} className="btn-secondary">
            <Play className="h-4 w-4" aria-hidden="true" /> {cards.length > 0 ? "Open study screen" : "Study screen"}
          </Link>
        )}
        {cards.length > 0 && (
          <Link to={`/flashcards/${id}/study?cram=1`} className="btn-secondary" title="Practice the highest-priority cards first. Due dates stay the same.">
            <Zap className="h-4 w-4 text-primary" aria-hidden="true" /> Cram mode
          </Link>
        )}
        {cards.length > 0 && (
          <Link to={`/arcade?deck=${id}`} className="btn-secondary" title="Play 10 games made from this deck's cards.">
            <Gamepad2 className="h-4 w-4 text-primary" aria-hidden="true" /> Play games
          </Link>
        )}
        <Button
          variant={dueCount > 0 ? "secondary" : "primary"}
          icon={<Plus className="h-4 w-4" />}
          onClick={() => setCardModal({ mode: "create" })}
        >
          Add card
        </Button>
        <Button variant="secondary" icon={<Sparkles className="h-4 w-4 text-primary" />} onClick={() => setGenerateOpen(true)}>
          Generate cards
        </Button>
      </div>
      {cards.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          New cards appear in study right away. Cram mode is practice only — it never changes due dates. Play games with this deck from the Arcade button above; games never change due dates either.
        </p>
      )}

      {/* ------------------------------- Cards --------------------------- */}
      <section className="mt-7" aria-labelledby="cards-title">
        <SectionTitle
          title={<span id="cards-title">Cards in this deck</span>}
          description={cards.length > 0 ? `${cards.length} card${cards.length === 1 ? "" : "s"} · ${CARD_TYPE_ORDER.filter((type) => typeCounts[type]).map((type) => `${typeCounts[type]} ${CARD_TYPE_LABELS[type].toLowerCase()}`).join(" · ")}` : undefined}
        />

        {cards.length === 0 ? (
          <EmptyState
            icon={<Layers className="h-6 w-6" />}
            title="No cards in this deck yet"
            description="Add your first card by hand — basic, fill-in-the-blank, multiple choice, image occlusion, or audio. Or let Blue Book generate cards from a paragraph, a photo, a note, or a lecture."
            action={
              <>
                <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCardModal({ mode: "create" })}>Add your first card</Button>
                <Button variant="secondary" icon={<Sparkles className="h-4 w-4" />} onClick={() => setGenerateOpen(true)}>Generate cards</Button>
              </>
            }
          />
        ) : (
          <>
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search cards or tags…" className="input pl-9" aria-label="Search cards" />
              </div>
              <div className="w-full sm:w-52">
                <label htmlFor="card-type-filter" className="sr-only">Filter by card type</label>
                <Select id="card-type-filter" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as "all" | CardType)}>
                  <option value="all">All card types ({cards.length})</option>
                  {CARD_TYPE_ORDER.map((type) => (
                    <option key={type} value={type}>{CARD_TYPE_LABELS[type]} ({typeCounts[type] ?? 0})</option>
                  ))}
                </Select>
              </div>
              {(query.trim() || typeFilter !== "all") && (
                <button type="button" className="btn-ghost btn-sm" onClick={() => { setQuery(""); setTypeFilter("all"); }}>
                  Clear filters
                </button>
              )}
              <span className="text-xs text-muted sm:ml-auto">Showing {filteredCards.length} of {cards.length}</span>
            </div>

            {filteredCards.length === 0 ? (
              <EmptyState
                icon={<Search className="h-6 w-6" />}
                title="No cards match these filters"
                description="Try a shorter search or show every card type."
                action={<Button variant="secondary" onClick={() => { setQuery(""); setTypeFilter("all"); }}>Show all cards</Button>}
              />
            ) : (
              <ul className="space-y-3">
                {filteredCards.map((card) => (
                  <li key={card.id}>
                    <Card className="p-4 sm:p-5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <Pill tone="primary" className="!text-[10px]">{CARD_TYPE_LABELS[card.type] ?? "Card"}</Pill>
                          <CardDuePill card={card} now={now} />
                          {(card.tags ?? []).slice(0, 4).map((tag) => <Pill key={tag} tone="muted" className="!text-[10px]">{tag}</Pill>)}
                          {(card.tags?.length ?? 0) > 4 && <span className="text-[10px] text-faint">+{(card.tags?.length ?? 0) - 4}</span>}
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            className="btn-icon h-8 w-8"
                            aria-label={`Edit card: ${card.front.slice(0, 60)}`}
                            title="Edit card"
                            onClick={() => setCardModal({ mode: "edit", card })}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                            aria-label={`Delete card: ${card.front.slice(0, 60)}`}
                            title="Delete card"
                            onClick={() => setCardToDelete(card)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className={cn("mt-3", card.type === "multiple_choice" ? "grid gap-4 sm:grid-cols-2" : "space-y-3")}>
                        <div className="min-w-0">
                          {card.type === "occlusion" ? (
                            <CardPreviewFront card={card} />
                          ) : (
                            <>
                              <p className="section-label mb-1 text-[10px]">Question</p>
                              <CardPreviewFront card={card} />
                            </>
                          )}
                        </div>
                        <div className={cn("min-w-0", card.type !== "occlusion" && "rounded-xl bg-paper/70 px-3.5 py-3")}>
                          <p className="section-label mb-1 text-[10px]">Answer</p>
                          <CardPreviewBack card={card} />
                        </div>
                      </div>

                      {card.reps !== undefined && card.reps > 0 && (
                        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line/70 pt-2.5 text-[11px] text-muted">
                          <span>{card.reps} review{card.reps === 1 ? "" : "s"}</span>
                          {card.lapses ? <span>{card.lapses} lapse{card.lapses === 1 ? "" : "s"}</span> : null}
                          {card.stability !== undefined && <span>stability {Number(card.stability).toFixed(1)}d</span>}
                          {card.lastReview && <span>last reviewed {relativeDay(card.lastReview)}</span>}
                        </p>
                      )}
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {/* ------------------------------ Modals --------------------------- */}
      <EditDeckModal
        open={editDeckOpen}
        deck={deck}
        onClose={() => setEditDeckOpen(false)}
        onSaved={() => {
          setEditDeckOpen(false);
          dataApi.reload();
          toast("Deck updated.", "success");
        }}
      />

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={confirmDeleteDeck}
        title={`Delete “${deck.title}”?`}
        confirmLabel="Delete deck"
        busy={deleteBusy}
      >
        <p>This deletes the deck and all {cards.length} card{cards.length === 1 ? "" : "s"}, plus their review history. Lectures that linked to this deck stay, but their deck link is removed. This cannot be undone.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(cardToDelete)}
        onClose={() => setCardToDelete(null)}
        onConfirm={confirmDeleteCard}
        title="Delete this card?"
        confirmLabel="Delete card"
        busy={deleteCardBusy}
      >
        <p>“{cardToDelete?.front.replace(/\{\{c\d+::(.*?)(?:::[^}]*)?\}\}/g, "$1").slice(0, 120)}{(cardToDelete?.front.length ?? 0) > 120 ? "…" : ""}” will be removed from this deck along with its review history. This cannot be undone.</p>
      </ConfirmDialog>

      <CardModal
        open={Boolean(cardModal)}
        deckId={id}
        card={cardModal?.mode === "edit" ? cardModal.card : null}
        onClose={() => setCardModal(null)}
        onSaved={onCardSaved}
        onError={(message) => toast(message, "danger")}
      />

      <GenerateCardsModal
        open={generateOpen}
        deckId={id}
        deckTitle={deck.title}
        onClose={() => setGenerateOpen(false)}
        onGenerated={(result) => {
          setGenerateOpen(false);
          dataApi.reload();
          toast(`${result.count} card${result.count === 1 ? "" : "s"} added${result.mock ? " with mock AI" : ""}. Review them before your exam.`, "success");
        }}
      />
    </div>
  );
}

/* =========================== PREVIEW BITS =========================== */

function CardDuePill({ card, now }: { card: StudyCard; now: Date }) {
  if (!card.reps) return <Pill tone="lemon" className="!text-[10px]">New</Pill>;
  const due = card.due ? new Date(card.due) : null;
  if (due && due.getTime() <= now.getTime()) return <Pill tone="lemon" className="!text-[10px]">Due now</Pill>;
  if (due) {
    const label = relativeDay(due);
    return <Pill tone="muted" className="!text-[10px]">Due {label.toLowerCase()}</Pill>;
  }
  return null;
}

/** Compact answer preview for the card list (cloze shown with its answers visible). */
function CardPreviewFront({ card }: { card: StudyCard }) {
  const data = card.data ?? {};
  if (card.type === "occlusion") {
    const image = typeof data.image === "string" ? data.image : "";
    const boxes = parseBoxes(data);
    return (
      <div>
        {card.front && <p className="mb-2 text-sm leading-relaxed text-ink">{card.front}</p>}
        {image ? (
          <OcclusionDiagram image={image} boxes={boxes} revealed alt="Image occlusion card diagram with labels shown for editing" className="max-w-md" />
        ) : (
          <p className="text-sm text-muted">No diagram image saved. Edit this card to add one.</p>
        )}
        <p className="mt-2 text-[11px] text-muted">{boxes.length} box{boxes.length === 1 ? "" : "es"} hidden during study.</p>
      </div>
    );
  }
  if (card.type === "multiple_choice") {
    const choices = parseChoices(data);
    const correct = typeof data.correctIndex === "number" ? data.correctIndex : -1;
    return (
      <div>
        <p className="whitespace-pre-wrap text-sm font-semibold leading-relaxed text-ink">{card.front}</p>
        <ul className="mt-2 space-y-1.5">
          {choices.map((choice, index) => (
            <li key={index} className={cn("flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-sm", index === correct ? "bg-success/10 font-semibold text-ink" : "text-muted")}>
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-current text-[9px] font-bold" aria-hidden="true">{String.fromCharCode(65 + index)}</span>
              <span className="min-w-0 flex-1">{choice}</span>
              {index === correct && <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Correct choice" />}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (card.type === "cloze") {
    return <ClozeText text={card.front} revealed className="text-sm leading-relaxed text-ink" />;
  }
  if (card.type === "audio") {
    return (
      <div>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{card.front}</p>
        <AudioPreview card={card} />
      </div>
    );
  }
  return <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{card.front}</p>;
}

function CardPreviewBack({ card }: { card: StudyCard }) {
  const data = card.data ?? {};
  const explanation = typeof data.explanation === "string" ? data.explanation.trim() : "";
  const audioText = typeof data.audioText === "string" ? data.audioText.trim() : "";
  if (card.type === "cloze") {
    return (
      <div>
        <p className="text-sm font-semibold leading-relaxed text-ink">{card.back || clozeAnswer(card.front) || "—"}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">Full sentence: <ClozeText text={card.front} revealed /></p>
      </div>
    );
  }
  if (card.type === "multiple_choice") {
    return (
      <div>
        <p className="whitespace-pre-wrap text-sm font-semibold leading-relaxed text-ink">{card.back}</p>
        {explanation && <p className="mt-1.5 text-xs leading-relaxed text-muted">{explanation}</p>}
      </div>
    );
  }
  if (card.type === "audio") {
    return (
      <div>
        <p className="whitespace-pre-wrap text-sm font-semibold leading-relaxed text-ink">{card.back}</p>
        {audioText && <p className="mt-1.5 text-xs leading-relaxed text-muted">Transcript: <span lang="es">{audioText}</span></p>}
      </div>
    );
  }
  return <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{card.back || "—"}</p>;
}

function AudioPreview({ card }: { card: StudyCard }) {
  const data = card.data ?? {};
  const [speaking, setSpeaking] = useState(false);
  const audioSrc = typeof data.audio === "string" ? data.audio : "";
  const audioText = typeof data.audioText === "string" ? data.audioText.trim() : "";
  const language = typeof data.language === "string" ? data.language : "en-US";
  useEffect(() => () => stopSpeaking(), []);
  if (audioSrc) {
    return <audio controls src={audioSrc} preload="none" className="mt-2 h-9 w-full max-w-xs" aria-label="Card audio" />;
  }
  if (!audioText) return null;
  const toggle = () => {
    if (speaking) { stopSpeaking(); setSpeaking(false); return; }
    if (!speechSupported()) return;
    const started = speak(audioText, { lang: language, onEnd: () => setSpeaking(false) });
    if (started) setSpeaking(true);
  };
  return (
    <button type="button" onClick={toggle} className="btn-secondary btn-sm mt-2" aria-pressed={speaking} title="Play the audio prompt">
      {speaking ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
      {speaking ? "Stop audio" : "Play audio"}
    </button>
  );
}

/* ========================= EDIT DECK MODAL ========================== */

function EditDeckModal({
  open, deck, onClose, onSaved,
}: {
  open: boolean;
  deck: DeckRecord;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(deck.title);
  const [description, setDescription] = useState(deck.description ?? "");
  const [className, setClassName] = useState(deck.className ?? "");
  const [examDate, setExamDate] = useState(deck.examDate ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(deck.title);
    setDescription(deck.description ?? "");
    setClassName(deck.className ?? "");
    setExamDate(deck.examDate ?? "");
    setErrors({});
    setFormError("");
    setBusy(false);
  }, [open, deck]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "A deck needs a title.";
    if (title.trim().length > 120) next.title = "Keep the title under 120 characters.";
    if (description.trim().length > 600) next.description = "Keep the description under 600 characters.";
    if (className.trim().length > 80) next.className = "Keep the class name under 80 characters.";
    if (Object.keys(next).length > 0) { setErrors(next); return; }
    setErrors({});
    setFormError("");
    setBusy(true);
    try {
      await api(`/api/decks/${deck.id}`, {
        method: "PATCH",
        body: { title: title.trim(), description: description.trim(), className: className.trim(), examDate: examDate || null },
      });
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      const message = errorMessage(err);
      if (message) setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title="Edit deck"
      description="Rename the deck, move the exam date, or change the class label."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="edit-deck-form" loading={busy}>Save changes</Button>
        </>
      }
    >
      <form id="edit-deck-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
        <Field label="Deck title" htmlFor="edit-deck-title" error={errors.title}>
          <Input id="edit-deck-title" value={title} onChange={(event) => { setTitle(event.target.value); setErrors((c) => ({ ...c, title: "" })); }} invalid={Boolean(errors.title)} maxLength={120} autoFocus />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Class" htmlFor="edit-deck-class" error={errors.className} optional>
            <Input id="edit-deck-class" value={className} onChange={(event) => { setClassName(event.target.value); setErrors((c) => ({ ...c, className: "" })); }} placeholder="BIOL 201" invalid={Boolean(errors.className)} maxLength={80} />
          </Field>
          <Field label="Exam date" htmlFor="edit-deck-exam" optional hint="Leave blank to clear.">
            <Input id="edit-deck-exam" type="date" value={examDate} onChange={(event) => setExamDate(event.target.value)} />
          </Field>
        </div>
        <Field label="Description" htmlFor="edit-deck-desc" error={errors.description} optional>
          <Textarea id="edit-deck-desc" value={description} onChange={(event) => { setDescription(event.target.value); setErrors((c) => ({ ...c, description: "" })); }} rows={3} maxLength={600} invalid={Boolean(errors.description)} />
        </Field>
      </form>
    </Modal>
  );
}

/* =========================== CARD MODAL ============================= */

const TTS_LANGUAGES = [
  { value: "es-ES", label: "Spanish (Spain)" },
  { value: "fr-FR", label: "French" },
  { value: "de-DE", label: "German" },
  { value: "it-IT", label: "Italian" },
  { value: "pt-BR", label: "Portuguese (Brazil)" },
  { value: "ja-JP", label: "Japanese" },
  { value: "zh-CN", label: "Chinese (Mandarin)" },
  { value: "ko-KR", label: "Korean" },
  { value: "en-US", label: "English (US)" },
];

const CARD_TYPE_HELP: Record<CardType, string> = {
  basic: "A question or prompt on the front, the answer on the back.",
  cloze: "Write a sentence and wrap the hidden part in {{c1::double braces}}.",
  multiple_choice: "One prompt, 2–6 choices, and one correct answer. You can add an explanation.",
  occlusion: "Upload a diagram, then drag boxes over the labels you want hidden during study.",
  audio: "Upload a short clip, or type text and let the voice read it aloud.",
};

interface CardModalProps {
  open: boolean;
  deckId: string;
  card: StudyCard | null;
  onClose: () => void;
  onSaved: () => void;
  onError: (message: string) => void;
}

function CardModal({ open, deckId, card, onClose, onSaved, onError }: CardModalProps) {
  const editing = Boolean(card);
  const [type, setType] = useState<CardType>("basic");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [tags, setTags] = useState("");
  const [choices, setChoices] = useState<string[]>(["", ""]);
  const [correctIndex, setCorrectIndex] = useState(0);
  const [explanation, setExplanation] = useState("");
  const [image, setImage] = useState("");
  const [boxes, setBoxes] = useState<OcclusionBox[]>([]);
  const [audioData, setAudioData] = useState("");
  const [audioName, setAudioName] = useState("");
  const [audioText, setAudioText] = useState("");
  const [language, setLanguage] = useState("es-ES");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fileError, setFileError] = useState("");
  const [previewSpeaking, setPreviewSpeaking] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const frontRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) {
      stopSpeaking();
      setPreviewSpeaking(false);
      return;
    }
    const data = (card?.data ?? {}) as Record<string, unknown>;
    setType((card?.type as CardType) ?? "basic");
    setFront(card?.front ?? "");
    setBack(card?.back ?? "");
    setTags((card?.tags ?? []).join(", "));
    const existingChoices = parseChoices(data);
    setChoices(existingChoices.length >= 2 ? existingChoices : [existingChoices[0] ?? "", existingChoices[1] ?? ""]);
    setCorrectIndex(typeof data.correctIndex === "number" ? data.correctIndex : 0);
    setExplanation(typeof data.explanation === "string" ? data.explanation : "");
    setImage(typeof data.image === "string" ? data.image : "");
    setBoxes(parseBoxes(data));
    setAudioData(typeof data.audio === "string" ? data.audio : "");
    setAudioName("");
    setAudioText(typeof data.audioText === "string" ? data.audioText : "");
    setLanguage(typeof data.language === "string" ? data.language : "es-ES");
    setErrors({});
    setFormError("");
    setFileError("");
    setBusy(false);
    if (imageInputRef.current) imageInputRef.current.value = "";
    if (audioInputRef.current) audioInputRef.current.value = "";
  }, [open, card]);

  const clearError = (key: string) => setErrors((current) => ({ ...current, [key]: "" }));

  const switchType = (next: CardType) => {
    if (next === type) return;
    setType(next);
    setErrors({});
    setFormError("");
    setFileError("");
  };

  const insertClozeMarker = () => {
    const marker = "{{c1::hidden text}}";
    const current = front;
    if (/\{\{c1::.+?\}\}/.test(current)) return;
    const next = current.trim() ? `${current.trimEnd()} ${marker}` : `The ${marker} is …`;
    setFront(next);
    clearError("front");
    frontRef.current?.focus();
  };

  const uploadImage = async (file: File | null) => {
    setFileError("");
    clearError("image");
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) {
      setFileError("Choose a PNG, JPG, WebP, or GIF image.");
      return;
    }
    if (file.size > 1.2 * 1024 * 1024) {
      setFileError("That image is larger than 1.2 MB. Choose a smaller diagram or take a screenshot of just the figure.");
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setImage(dataUrl);
      setBoxes([]);
    } catch (err) {
      setFileError(errorMessage(err));
    }
  };

  const uploadAudio = async (file: File | null) => {
    setFileError("");
    clearError("audio");
    if (!file) return;
    if (!/^audio\//i.test(file.type)) {
      setFileError("Choose an audio file, like MP3, M4A, OGG, or WAV.");
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      setFileError("That audio clip is larger than 1.5 MB. Trim it to a few seconds, or use typed text instead.");
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setAudioData(dataUrl);
      setAudioName(file.name);
    } catch (err) {
      setFileError(errorMessage(err));
    }
  };

  const previewVoice = () => {
    if (previewSpeaking) { stopSpeaking(); setPreviewSpeaking(false); return; }
    if (!audioText.trim()) { setErrors((c) => ({ ...c, audioText: "Type the words for the voice to say first." })); return; }
    if (!speechSupported()) { setFileError("This browser does not support read-aloud. Upload an audio clip instead."); return; }
    const started = speak(audioText.trim(), { lang: language, onEnd: () => setPreviewSpeaking(false) });
    if (started) setPreviewSpeaking(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    const trimmedFront = front.trim();
    const trimmedBack = back.trim();
    const tagList = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
    if (tagList.length > 12) next.tags = "Use up to 12 tags.";
    if (tagList.some((tag) => tag.length > 40)) next.tags = "Keep each tag under 40 characters.";

    let finalFront = trimmedFront;
    let finalBack = trimmedBack;
    let data: Record<string, unknown> = {};

    if (type === "basic") {
      if (!trimmedFront) next.front = "Add a question or prompt for the front of the card.";
      if (!trimmedBack) next.back = "Add the answer for the back of the card.";
      if (trimmedFront.length > 5000) next.front = "Keep the front under 5,000 characters.";
      if (trimmedBack.length > 5000) next.back = "Keep the back under 5,000 characters.";
    } else if (type === "cloze") {
      if (!trimmedFront) next.front = "Write a sentence with a hidden part, like “The {{c1::nucleus}} holds DNA.”";
      else if (!/\{\{c1::.+?\}\}/.test(trimmedFront)) next.front = "Wrap the hidden part in double braces, like {{c1::term}}. Use the button below to insert one.";
      if (trimmedFront.length > 5000) next.front = "Keep the text under 5,000 characters.";
      finalBack = trimmedBack || clozeAnswer(trimmedFront) || "Cloze";
      if (finalBack.length > 5000) next.back = "Keep the answer under 5,000 characters.";
    } else if (type === "multiple_choice") {
      if (!trimmedFront) next.front = "Add the question or prompt.";
      const cleaned = choices.map((choice) => choice.trim());
      if (cleaned.length < 2 || cleaned.some((choice) => !choice)) {
        next.choices = "Fill in at least two choices (up to six), with no blank rows.";
      } else if (correctIndex < 0 || correctIndex >= cleaned.length) {
        next.choices = "Pick which choice is correct.";
      }
      if (trimmedFront.length > 5000) next.front = "Keep the prompt under 5,000 characters.";
      if (!next.front) {
        finalFront = trimmedFront;
        finalBack = cleaned[correctIndex] ?? "";
        data = { choices: cleaned, correctIndex, ...(explanation.trim() ? { explanation: explanation.trim() } : {}) };
      }
    } else if (type === "occlusion") {
      if (!image) next.image = "Upload a diagram image first.";
      if (boxes.length === 0) next.boxes = "Drag over the image to add at least one box over a label.";
      finalFront = trimmedFront || "Label the diagram.";
      finalBack = trimmedBack || "Reveal the labels";
      if (image && boxes.length > 0) {
        data = { image, boxes: boxes.map((box) => ({ x: Number(box.x.toFixed(4)), y: Number(box.y.toFixed(4)), w: Number(box.w.toFixed(4)), h: Number(box.h.toFixed(4)) })) };
      }
    } else if (type === "audio") {
      finalFront = trimmedFront || "Listen, then say what it means.";
      if (!audioData && !audioText.trim()) next.audio = "Upload an audio clip or type text for the voice to say.";
      if (!trimmedBack) next.back = "Add what the audio means or the answer you want to recall.";
      if (trimmedBack.length > 5000) next.back = "Keep the back under 5,000 characters.";
      data = {
        ...(audioData ? { audio: audioData } : {}),
        ...(audioText.trim() ? { audioText: audioText.trim() } : {}),
        language,
      };
    }

    if (Object.keys(next).length > 0) {
      setErrors(next);
      setFormError("");
      return;
    }
    setErrors({});
    setFormError("");
    setBusy(true);
    try {
      const payload = { type, front: finalFront, back: finalBack, data, tags: tagList };
      if (editing && card) {
        await api(`/api/cards/${card.id}`, { method: "PATCH", body: payload });
      } else {
        await api(`/api/decks/${deckId}/cards`, { method: "POST", body: payload });
      }
      stopSpeaking();
      setPreviewSpeaking(false);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      const message = errorMessage(err);
      if (message) setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  const typeIcons: Record<CardType, React.ReactNode> = {
    basic: <FileText className="h-3.5 w-3.5" aria-hidden="true" />,
    cloze: <SquareCode className="h-3.5 w-3.5" aria-hidden="true" />,
    multiple_choice: <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />,
    occlusion: <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />,
    audio: <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />,
  };

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) { stopSpeaking(); onClose(); } }}
      title={editing ? "Edit card" : "Add a card"}
      description="Pick a card type. You can change any card later."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={() => { stopSpeaking(); onClose(); }} disabled={busy}>Cancel</Button>
          <Button type="submit" form="card-form" loading={busy} icon={!busy ? (editing ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />) : undefined}>
            {editing ? "Save changes" : "Add card"}
          </Button>
        </>
      }
    >
      <form id="card-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}

        {/* Type picker */}
        <div>
          <p className="label">Card type</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="group" aria-label="Card type">
            {CARD_TYPE_ORDER.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => switchType(option)}
                aria-pressed={type === option}
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2.5 text-xs font-semibold transition",
                  type === option ? "border-primary bg-primary/10 text-primary" : "border-line bg-paper/50 text-muted hover:border-primary/35 hover:text-ink",
                )}
              >
                {typeIcons[option]}
                <span className="truncate">{CARD_TYPE_LABELS[option]}</span>
              </button>
            ))}
          </div>
          <p className="hint">{CARD_TYPE_HELP[type]}</p>
        </div>

        {/* Front / back */}
        {type !== "occlusion" && (
          <Field
            label={
              type === "basic" ? "Front (question or prompt)" :
              type === "cloze" ? "Sentence with a hidden part" :
              type === "multiple_choice" ? "Question or prompt" :
              "Prompt shown before playing"
            }
            htmlFor="card-front"
            error={errors.front}
            hint={type === "cloze" ? "Example: The powerhouse of the cell is {{c1::the mitochondria}}, which makes ATP." : undefined}
            optional={type === "audio"}
          >
            <Textarea
              ref={frontRef}
              id="card-front"
              value={front}
              onChange={(event) => { setFront(event.target.value); clearError("front"); }}
              placeholder={
                type === "basic" ? "e.g. What does the spindle checkpoint wait for?" :
                type === "cloze" ? "e.g. DNA replication happens during {{c1::S phase}} of interphase." :
                type === "multiple_choice" ? "e.g. Which phase comes right after metaphase?" :
                "e.g. Listen, then say what it means in English. (Optional — a default is used.)"
              }
              rows={type === "cloze" ? 3 : 2}
              maxLength={5000}
              invalid={Boolean(errors.front)}
            />
          </Field>
        )}

        {type === "cloze" && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" icon={<SquareCode className="h-3.5 w-3.5" />} onClick={insertClozeMarker}>
              Insert {"{{c1::…}}"}
            </Button>
            <span className="text-xs text-muted">The hidden answer becomes the back automatically unless you write your own.</span>
          </div>
        )}

        {type === "basic" && (
          <Field label="Back (answer)" htmlFor="card-back" error={errors.back}>
            <Textarea
              id="card-back"
              value={back}
              onChange={(event) => { setBack(event.target.value); clearError("back"); }}
              placeholder="e.g. Every chromosome to be attached to spindle fibers under tension."
              rows={3}
              maxLength={5000}
              invalid={Boolean(errors.back)}
            />
          </Field>
        )}

        {type === "cloze" && (
          <Field label="Back (optional)" htmlFor="card-back-cloze" error={errors.back} hint="Leave blank to use the hidden text as the answer. Add extra context here if it helps.">
            <Input
              id="card-back-cloze"
              value={back}
              onChange={(event) => { setBack(event.target.value); clearError("back"); }}
              placeholder={clozeAnswer(front) || "Filled from the hidden part automatically"}
              maxLength={5000}
              invalid={Boolean(errors.back)}
            />
          </Field>
        )}

        {/* Multiple choice */}
        {type === "multiple_choice" && (
          <div>
            <p className="label">Choices</p>
            <p className="hint -mt-1 mb-2">Add 2 to 6 choices. Tap the circle next to the correct one.</p>
            <div className="space-y-2">
              {choices.map((choice, index) => (
                <div key={index} className="flex items-center gap-2">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={correctIndex === index}
                    aria-label={`Mark choice ${String.fromCharCode(65 + index)} as correct`}
                    onClick={() => { setCorrectIndex(index); clearError("choices"); }}
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold transition",
                      correctIndex === index ? "border-success bg-success text-white" : "border-line bg-surface text-muted hover:border-primary",
                    )}
                  >
                    {correctIndex === index ? <Check className="h-4 w-4" aria-hidden="true" /> : String.fromCharCode(65 + index)}
                  </button>
                  <label htmlFor={`choice-${index}`} className="sr-only">Choice {String.fromCharCode(65 + index)}</label>
                  <Input
                    id={`choice-${index}`}
                    value={choice}
                    onChange={(event) => {
                      const next = [...choices];
                      next[index] = event.target.value;
                      setChoices(next);
                      clearError("choices");
                    }}
                    placeholder={index === 0 ? "Correct answer" : `Wrong answer ${index}`}
                    maxLength={500}
                    invalid={Boolean(errors.choices)}
                  />
                  <button
                    type="button"
                    className="btn-icon h-9 w-9 shrink-0"
                    aria-label={`Remove choice ${String.fromCharCode(65 + index)}`}
                    onClick={() => {
                      if (choices.length <= 2) return;
                      const next = choices.filter((_, i) => i !== index);
                      setChoices(next);
                      setCorrectIndex((current) => (current === index ? 0 : current > index ? current - 1 : current));
                      clearError("choices");
                    }}
                    disabled={choices.length <= 2}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
            {errors.choices && (
              <p className="error-text" role="alert"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{errors.choices}</span></p>
            )}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => { if (choices.length < 6) { setChoices([...choices, ""]); clearError("choices"); } }}
                disabled={choices.length >= 6}
              >
                Add choice
              </Button>
              <span className="text-[11px] text-muted">Correct answer: <strong className="font-semibold text-ink">{choices[correctIndex]?.trim() || "not set yet"}</strong></span>
            </div>
            <Field label="Explanation" htmlFor="card-explanation" optional className="mt-3" hint="Shown after you answer. Why is the correct choice right and the others wrong?">
              <Textarea
                id="card-explanation"
                value={explanation}
                onChange={(event) => setExplanation(event.target.value)}
                placeholder="e.g. Anaphase is when sister chromatids separate; metaphase is the alignment before it."
                rows={2}
                maxLength={2000}
              />
            </Field>
          </div>
        )}

        {/* Occlusion */}
        {type === "occlusion" && (
          <div className="space-y-3">
            <Field label="Question" htmlFor="card-occlusion-front" optional hint="Shown above the diagram. Defaults to “Label the diagram.”">
              <Input id="card-occlusion-front" value={front} onChange={(event) => { setFront(event.target.value); clearError("front"); }} placeholder="Label the diagram." maxLength={5000} />
            </Field>
            <div>
              <label htmlFor="card-occlusion-image" className="label">Diagram image</label>
              <input
                ref={imageInputRef}
                id="card-occlusion-image"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="block w-full cursor-pointer rounded-xl border border-line bg-raised text-sm text-muted file:mr-3 file:rounded-l-xl file:border-0 file:bg-paper file:px-4 file:py-2.5 file:text-sm file:font-semibold file:text-ink hover:file:bg-ink/[0.06]"
                onChange={(event) => void uploadImage(event.target.files?.[0] ?? null)}
              />
              <p className="hint">PNG, JPG, WebP, or GIF up to 1.2 MB. Only the image is stored with this card.</p>
            </div>
            {fileError && (
              <p className="error-text" role="alert"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{fileError}</span></p>
            )}
            {errors.image && (
              <p className="error-text" role="alert"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{errors.image}</span></p>
            )}
            {image ? (
              <OcclusionEditor
                image={image}
                boxes={boxes}
                onChange={(next) => { setBoxes(next); clearError("boxes"); }}
              />
            ) : (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-8 text-center">
                <ImageIcon className="h-6 w-6 text-muted" aria-hidden="true" />
                <p className="mt-2 text-sm font-semibold text-ink">No diagram yet</p>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">Upload an image above, then drag across each label or region you want hidden. During study, boxes cover the labels until you reveal the answer.</p>
              </div>
            )}
            {errors.boxes && (
              <p className="error-text" role="alert"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{errors.boxes}</span></p>
            )}
            <Field label="Answer / back" htmlFor="card-occlusion-back" error={errors.back} optional hint="Defaults to “Reveal the labels”. Add a short note about what is hidden if that helps.">
              <Input id="card-occlusion-back" value={back} onChange={(event) => { setBack(event.target.value); clearError("back"); }} placeholder="Reveal the labels" maxLength={5000} invalid={Boolean(errors.back)} />
            </Field>
          </div>
        )}

        {/* Audio */}
        {type === "audio" && (
          <div className="space-y-3">
            <div className="rounded-2xl border border-line bg-paper/50 p-3.5">
              <p className="label">Audio source</p>
              <p className="hint -mt-1 mb-2">Upload a recording, type words for the voice to say, or use both. A clip up to 1.5 MB is stored with the card.</p>
              {audioData && (
                <div className="mb-2 rounded-xl border border-line bg-surface p-2.5">
                  <audio controls src={audioData} preload="metadata" className="h-9 w-full" aria-label="Uploaded card audio preview" />
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted">
                    <span className="truncate">{audioName || "Uploaded audio clip"}</span>
                    <button type="button" className="link text-[11px]" onClick={() => { setAudioData(""); setAudioName(""); if (audioInputRef.current) audioInputRef.current.value = ""; }}>
                      Remove clip
                    </button>
                  </div>
                </div>
              )}
              <label htmlFor="card-audio-file" className="sr-only">Upload audio clip</label>
              <input
                ref={audioInputRef}
                id="card-audio-file"
                type="file"
                accept="audio/*"
                className="block w-full cursor-pointer rounded-xl border border-line bg-raised text-sm text-muted file:mr-3 file:rounded-l-xl file:border-0 file:bg-paper file:px-4 file:py-2.5 file:text-sm file:font-semibold file:text-ink hover:file:bg-ink/[0.06]"
                onChange={(event) => void uploadAudio(event.target.files?.[0] ?? null)}
              />
            </div>
            <Field label="Text for the voice to say" htmlFor="card-audio-text" error={errors.audioText || errors.audio} optional hint="Uses your device’s built-in voice. Great for vocabulary and phrases.">
              <Textarea
                id="card-audio-text"
                value={audioText}
                onChange={(event) => { setAudioText(event.target.value); clearError("audioText"); clearError("audio"); }}
                placeholder="e.g. Un café, por favor."
                rows={2}
                maxLength={500}
                invalid={Boolean(errors.audioText || errors.audio)}
              />
            </Field>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[190px] flex-1">
                <label htmlFor="card-audio-lang" className="label">Voice language</label>
                <Select id="card-audio-lang" value={language} onChange={(event) => setLanguage(event.target.value)}>
                  {TTS_LANGUAGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </Select>
              </div>
              <Button type="button" variant="secondary" onClick={previewVoice} disabled={!audioText.trim()} icon={previewSpeaking ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}>
                {previewSpeaking ? "Stop preview" : "Preview voice"}
              </Button>
            </div>
            <Field label="Back (what it means or the answer)" htmlFor="card-audio-back" error={errors.back}>
              <Textarea
                id="card-audio-back"
                value={back}
                onChange={(event) => { setBack(event.target.value); clearError("back"); }}
                placeholder="e.g. A coffee, please."
                rows={2}
                maxLength={5000}
                invalid={Boolean(errors.back)}
              />
            </Field>
            {fileError && (
              <p className="error-text" role="alert"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{fileError}</span></p>
            )}
          </div>
        )}

        {/* Tags */}
        <Field label="Tags" htmlFor="card-tags" error={errors.tags} optional hint="Comma separated, e.g. exam 2, chapter 5, mitosis.">
          <Input id="card-tags" value={tags} onChange={(event) => { setTags(event.target.value); clearError("tags"); }} placeholder="exam 2, chapter 5" invalid={Boolean(errors.tags)} />
        </Field>
      </form>
    </Modal>
  );
}

/* ======================== OCCLUSION EDITOR ========================== */

function OcclusionEditor({ image, boxes, onChange }: { image: string; boxes: OcclusionBox[]; onChange: (boxes: OcclusionBox[]) => void }) {
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const draftRef = useRef<OcclusionBox | null>(null);
  const [draft, setDraft] = useState<OcclusionBox | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const pointFromEvent = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      y: clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1),
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointFromEvent(event);
    startRef.current = point;
    const next = { x: point.x, y: point.y, w: 0, h: 0 };
    draftRef.current = next;
    setDraft(next);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start) return;
    const point = pointFromEvent(event);
    const next = {
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      w: Math.abs(point.x - start.x),
      h: Math.abs(point.y - start.y),
    };
    draftRef.current = next;
    setDraft(next);
  };

  const finish = () => {
    const finalDraft = draftRef.current;
    startRef.current = null;
    draftRef.current = null;
    setDraft(null);
    if (finalDraft && finalDraft.w >= 0.02 && finalDraft.h >= 0.02) {
      onChange([...boxes, { x: finalDraft.x, y: finalDraft.y, w: finalDraft.w, h: finalDraft.h }]);
    }
  };

  const cancel = () => {
    startRef.current = null;
    draftRef.current = null;
    setDraft(null);
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-ink">
          {boxes.length === 0 ? "Drag across each label to hide it" : `${boxes.length} hidden region${boxes.length === 1 ? "" : "s"} · drag to add another`}
        </p>
        <div className="flex gap-1.5">
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => onChange(boxes.slice(0, -1))}
            disabled={boxes.length === 0}
            title="Remove the most recent box"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" /> Undo box
          </button>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => onChange([])}
            disabled={boxes.length === 0}
          >
            Clear boxes
          </button>
        </div>
      </div>
      <div
        ref={containerRef}
        className="relative w-full cursor-crosshair touch-none select-none overflow-hidden rounded-2xl border-2 border-dashed border-primary/40 bg-white"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={cancel}
        role="application"
        aria-label="Diagram editor. Drag across labels to hide them. Use Undo box or Clear boxes buttons to adjust."
      >
        <img src={image} alt="Uploaded diagram to annotate with hidden regions" className="pointer-events-none block h-auto w-full" draggable={false} />
        {boxes.map((box, index) => (
          <div
            key={index}
            aria-hidden="true"
            className="pointer-events-none absolute rounded-[5px] border-2 border-white/80 bg-[#12151f]/90"
            style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
          >
            <span className="absolute left-1 top-0.5 text-[10px] font-bold text-white">{index + 1}</span>
          </div>
        ))}
        {draft && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute rounded-[5px] border-2 border-primary bg-primary/25"
            style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }}
          />
        )}
      </div>
      <p className="hint">Drag with a mouse, finger, or stylus. Boxes become solid covers during study, and disappear when you reveal the answer. Very small drags are ignored.</p>
    </div>
  );
}

/* ======================== GENERATE CARDS MODAL ====================== */

function GenerateCardsModal({
  open, deckId, deckTitle, onClose, onGenerated,
}: {
  open: boolean;
  deckId: string;
  deckTitle: string;
  onClose: () => void;
  onGenerated: (result: { count: number; mock?: boolean }) => void;
}) {
  const { provider } = useApp();
  const [source, setSource] = useState<"text" | "note" | "lecture" | "photo">("text");
  const [text, setText] = useState("");
  const [photoText, setPhotoText] = useState("");
  const [photoReading, setPhotoReading] = useState(false);
  const [noteId, setNoteId] = useState("");
  const [lectureId, setLectureId] = useState("");
  const [count, setCount] = useState("8");
  const [tags, setTags] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const notesApi = useApi<{ notes: { id: string; title: string }[] }>(open ? "/api/notes" : null);
  const lecturesApi = useApi<{ lectures: { id: string; title: string; className?: string }[] }>(open ? "/api/lectures" : null);

  useEffect(() => {
    if (!open) return;
    setSource("text");
    setText("");
    setPhotoText("");
    setPhotoReading(false);
    setNoteId("");
    setLectureId("");
    setCount("8");
    setTags("");
    setErrors({});
    setFormError("");
    setBusy(false);
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    const tagList = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
    if (tagList.length > 8) next.tags = "Use up to 8 tags.";
    if (tagList.some((tag) => tag.length > 40)) next.tags = "Keep each tag under 40 characters.";
    if (source === "text" && text.trim().length < 20) next.text = "Paste at least a sentence or two (20+ characters).";
    if (source === "photo" && photoText.trim().length < 20) {
      next.text = photoText.trim().length === 0
        ? "Upload at least one photo first, so Blue Book has something to make cards from."
        : "That text is too short. Upload clearer photos of full pages, or edit the text below.";
    }
    if (source === "note" && !noteId) next.noteId = "Pick a note to generate cards from.";
    if (source === "lecture" && !lectureId) next.lectureId = "Pick a lecture to generate cards from.";
    if (Object.keys(next).length > 0) { setErrors(next); setFormError(""); return; }
    setErrors({});
    setFormError("");
    setBusy(true);
    try {
      const body: Record<string, unknown> = { count: Math.max(1, Math.min(25, Number(count) || 8)), tags: tagList };
      if (source === "text") body.text = text.trim();
      if (source === "photo") body.text = photoText.trim();
      if (source === "note") body.noteId = noteId;
      if (source === "lecture") body.lectureId = lectureId;
      const result = await api<{ cards: unknown[]; count: number; provider: string; mock: boolean }>(`/api/decks/${deckId}/generate`, { method: "POST", body });
      onGenerated({ count: result.count ?? result.cards?.length ?? 0, mock: result.mock });
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      const message = errorMessage(err);
      if (message) setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  const notes = notesApi.data?.notes ?? [];
  const lectures = lecturesApi.data?.lectures ?? [];

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title="Generate cards into this deck"
      description={`New cards are added to “${deckTitle}”. Edit or delete any card that feels off.`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="generate-cards-form" loading={busy} disabled={source === "photo" && photoReading} icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>{source === "photo" && photoReading ? "Reading photos…" : "Generate cards"}</Button>
        </>
      }
    >
      <form id="generate-cards-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
        <InlineNotice tone={provider.mock ? "mock" : "info"}>
          {provider.mock
            ? "Mock AI is on, so this works without any keys. Cards follow simple rules and may miss nuance — skim them before your exam."
            : `Using ${providerDisplayName(provider.name)}. AI can miss nuance, so skim the cards before your exam.`}
        </InlineNotice>

        <div role="tablist" aria-label="Card source" className="grid w-full grid-cols-2 gap-1 rounded-2xl border border-line bg-paper p-1 sm:inline-flex sm:w-auto sm:gap-0 sm:rounded-full">
          {([
            { id: "text", label: "Paste text" },
            { id: "photo", label: "Photos" },
            { id: "note", label: "From a note" },
            { id: "lecture", label: "From a lecture" },
          ] as const).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={source === item.id}
              onClick={() => { setSource(item.id); setErrors({}); }}
              className={cn("whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-bold transition sm:flex-none sm:rounded-full", source === item.id ? "bg-ink text-paper" : "text-muted hover:text-ink")}
            >
              {item.label}
            </button>
          ))}
        </div>

        {source === "text" && (
          <Field label="Text to make cards from" htmlFor="gen-cards-text" error={errors.text} hint={`${text.trim().length} characters · 20 minimum. Card generation also includes the deck's class as a tag.`}>
            <Textarea
              id="gen-cards-text"
              value={text}
              onChange={(event) => { setText(event.target.value); setErrors((c) => ({ ...c, text: "" })); }}
              placeholder="Paste a paragraph from your notes, slides, or reading…"
              className="min-h-[150px]"
              invalid={Boolean(errors.text)}
              maxLength={80000}
            />
          </Field>
        )}

        {source === "photo" && (
          <div className="space-y-3">
            <div>
              <p className="label">Photos of your notes or textbook pages</p>
              <PhotoTextUpload
                disabled={busy}
                onBusyChange={setPhotoReading}
                onText={(value) => {
                  // Add the text from the new photos below what is already in the box.
                  setPhotoText((current) => appendPhotoText(current, value));
                  setErrors((c) => ({ ...c, text: "" }));
                  setFormError("");
                }}
              />
            </div>
            <Field
              label="Text from your photos"
              htmlFor="gen-cards-photo-text"
              error={errors.text}
              hint={`${photoText.trim().length} characters · 20 minimum. Fix any words the photos got wrong. Card generation also includes the deck's class as a tag.`}
              labelAction={photoText.trim().length > 0 ? (
                <button
                  type="button"
                  onClick={() => { setPhotoText(""); setErrors((c) => ({ ...c, text: "" })); }}
                  disabled={busy || photoReading}
                  className="text-[11px] font-bold text-primary transition hover:underline disabled:opacity-50"
                >
                  Clear text
                </button>
              ) : undefined}
            >
              <Textarea
                id="gen-cards-photo-text"
                value={photoText}
                onChange={(event) => { setPhotoText(event.target.value); setErrors((c) => ({ ...c, text: "" })); }}
                placeholder="Upload photos above, or type the text here…"
                className="min-h-[150px]"
                invalid={Boolean(errors.text)}
                maxLength={80000}
              />
            </Field>
          </div>
        )}

        {source === "note" && (
          <div>
            {notesApi.error && !notes.length ? (
              <InlineNotice tone="warning" action={<Button variant="secondary" size="sm" onClick={notesApi.reload}>Retry</Button>}>
                Couldn’t load your notes: {notesApi.error}
              </InlineNotice>
            ) : (
              <Field label="Choose a note" htmlFor="gen-cards-note" error={errors.noteId} hint={notesApi.loading && !notes.length ? "Loading your notes…" : notes.length === 0 ? "You have no notes yet. Write one in Notes, or paste text instead." : "Cards are made from the note’s plain text, and link back to the note."}>
                <Select id="gen-cards-note" value={noteId} onChange={(event) => { setNoteId(event.target.value); setErrors((c) => ({ ...c, noteId: "" })); }} invalid={Boolean(errors.noteId)} disabled={notesApi.loading || notes.length === 0}>
                  <option value="">{notesApi.loading && notes.length === 0 ? "Loading notes…" : "Select a note…"}</option>
                  {notes.map((note) => <option key={note.id} value={note.id}>{note.title}</option>)}
                </Select>
              </Field>
            )}
          </div>
        )}

        {source === "lecture" && (
          <div>
            {lecturesApi.error && !lectures.length ? (
              <InlineNotice tone="warning" action={<Button variant="secondary" size="sm" onClick={lecturesApi.reload}>Retry</Button>}>
                Couldn’t load your lectures: {lecturesApi.error}
              </InlineNotice>
            ) : (
              <Field label="Choose a lecture" htmlFor="gen-cards-lecture" error={errors.lectureId} hint={lecturesApi.loading && !lectures.length ? "Loading your lectures…" : lectures.length === 0 ? "You have no lectures yet. Record or upload one in Lectures, or paste text instead." : "Cards are made from the lecture transcript and linked to the lecture."}>
                <Select id="gen-cards-lecture" value={lectureId} onChange={(event) => { setLectureId(event.target.value); setErrors((c) => ({ ...c, lectureId: "" })); }} invalid={Boolean(errors.lectureId)} disabled={lecturesApi.loading || lectures.length === 0}>
                  <option value="">{lecturesApi.loading && lectures.length === 0 ? "Loading lectures…" : "Select a lecture…"}</option>
                  {lectures.map((lecture) => <option key={lecture.id} value={lecture.id}>{lecture.title}{lecture.className ? ` · ${lecture.className}` : ""}</option>)}
                </Select>
              </Field>
            )}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="How many cards?" htmlFor="gen-cards-count">
            <Select id="gen-cards-count" value={count} onChange={(event) => setCount(event.target.value)}>
              {[4, 6, 8, 10, 12, 15, 20].map((value) => <option key={value} value={String(value)}>{value} cards</option>)}
            </Select>
          </Field>
          <Field label="Extra tags" htmlFor="gen-cards-tags" error={errors.tags} optional hint="Comma separated, e.g. exam 2, chapter 5.">
            <Input id="gen-cards-tags" value={tags} onChange={(event) => { setTags(event.target.value); setErrors((c) => ({ ...c, tags: "" })); }} placeholder="exam 2, chapter 5" invalid={Boolean(errors.tags)} />
          </Field>
        </div>
      </form>
    </Modal>
  );
}
