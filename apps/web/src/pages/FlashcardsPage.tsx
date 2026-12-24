import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowRight, BookOpen, Check, CheckCircle2, Download, FileText, FileUp, Gamepad2, Layers, Loader2, Plus, RefreshCw,
  Search, Sparkles, Target, Flame, TrendingDown, Upload, X, Play, CalendarDays, AlertCircle,
} from "lucide-react";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { ApiError, api, errorMessage } from "../lib/api";
import { appendPhotoText } from "../lib/photoText";
import { useApp } from "../context/AppContext";
import {
  Button, Card, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, Pill,
  ProgressBar, SectionTitle, Select, Textarea,
} from "../components/ui";
import { PhotoTextUpload } from "../components/PhotoTextUpload";
import { OfflinePacksPanel } from "../components/OfflinePacksPanel";
import { listOfflinePacks, saveDeckPack } from "../lib/offlineStudy";
import {
  cn, daysUntil, formatDate, formatDateLong, formatMinutesLabel, prettyExamDate, providerDisplayName, relativeDay, timeAgo,
} from "../lib/utils";

/* ------------------------------ Types ------------------------------- */

interface DeckSummary {
  id: string;
  title: string;
  description: string;
  className: string;
  examDate: string | null;
  createdAt: string;
  updatedAt: string;
  total: number;
  due: number;
  newCards: number;
  learned: number;
  retention: number;
  weakest: string | null;
}

interface StudyStats {
  totalCards: number;
  dueNow: number;
  newCards: number;
  retention: number;
  reviewsToday: number;
  minutesToday: number;
  totalReviews: number;
  weakCards: { id: string; deckId: string; front: string; stability: number; lapses: number; retention: number }[];
  byDay: { day: string; date: string; minutes: number; reviews: number }[];
}

/* --------------------------- Shared helpers ------------------------- */

function examLabel(deck: Pick<DeckSummary, "examDate">): string | null {
  if (!deck.examDate) return null;
  const date = new Date(`${deck.examDate}T12:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  const left = daysUntil(`${deck.examDate}T23:59:59`);
  if (left < 0) return `Exam was ${formatDate(date)}`;
  if (left === 0) return "Exam today";
  if (left === 1) return "Exam tomorrow";
  return `Exam ${formatDate(date)} · in ${left} days`;
}

/* ============================== PAGE ================================ */

export default function FlashcardsPage() {
  useDocumentTitle("Flashcards");
  const navigate = useNavigate();
  const { provider, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const decksApi = useApi<{ decks: DeckSummary[] }>("/api/decks");
  const statsApi = useApi<{ stats: StudyStats }>("/api/study/stats");

  const [query, setQuery] = useState("");
  const [onlyDue, setOnlyDue] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [chartMetric, setChartMetric] = useState<"reviews" | "minutes">("reviews");
  const [packSavingId, setPackSavingId] = useState<string | null>(null);
  const [savedDeckIds, setSavedDeckIds] = useState<Set<string>>(new Set());
  const handledNew = useRef(false);

  useEffect(() => {
    let active = true;
    const loadPacks = () => {
      listOfflinePacks()
        .then((list) => { if (active) setSavedDeckIds(new Set(list.filter((pack) => pack.kind === "deck").map((pack) => pack.id))); })
        .catch(() => {});
    };
    loadPacks();
    window.addEventListener("bb:offline-packs", loadPacks);
    return () => { active = false; window.removeEventListener("bb:offline-packs", loadPacks); };
  }, []);

  const saveDeckOffline = async (deck: DeckSummary) => {
    if (packSavingId) return;
    setPackSavingId(deck.id);
    try {
      const saved = await saveDeckPack(deck.id);
      setSavedDeckIds((current) => new Set(current).add(deck.id));
      toast(`“${deck.title}” saved on this device with ${saved.cards.length} card${saved.cards.length === 1 ? "" : "s"}. It works without a network.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setPackSavingId(null);
    }
  };

  // ?new=1 (from the home screen quick actions) opens the paragraph-to-cards modal.
  useEffect(() => {
    if (handledNew.current) return;
    if (searchParams.get("new") === "1") {
      handledNew.current = true;
      setGenerateOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const decks = decksApi.data?.decks ?? [];
  const stats = statsApi.data?.stats;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return decks.filter((deck) => {
      if (onlyDue && deck.due <= 0) return false;
      if (!q) return true;
      return `${deck.title} ${deck.className} ${deck.description}`.toLowerCase().includes(q);
    });
  }, [decks, query, onlyDue]);

  const totalDue = useMemo(() => decks.reduce((sum, deck) => sum + deck.due, 0), [decks]);
  const dueDeckCount = useMemo(() => decks.filter((deck) => deck.due > 0).length, [decks]);

  const deckById = useMemo(() => {
    const map: Record<string, DeckSummary> = {};
    for (const deck of decks) map[deck.id] = deck;
    return map;
  }, [decks]);

  const handleDeckCreated = (deck: { id: string }, message?: string) => {
    setCreateOpen(false);
    decksApi.reload();
    statsApi.reload();
    if (message) toast(message, "success");
    navigate(`/flashcards/${deck.id}`);
  };

  const handleGenerated = (result: { deck: { id: string }; count: number; mock?: boolean }) => {
    setGenerateOpen(false);
    decksApi.reload();
    statsApi.reload();
    toast(`${result.count} card${result.count === 1 ? "" : "s"} created${result.mock ? " with mock AI" : ""}. Review them before your exam.`, "success");
    navigate(`/flashcards/${result.deck.id}`);
  };

  const handleImported = (result: { deck: { id: string }; imported: number; skipped: number; kind: "csv" | "anki" }) => {
    setImportOpen(false);
    decksApi.reload();
    statsApi.reload();
    const skippedNote = result.skipped > 0 ? ` (${result.skipped} row${result.skipped === 1 ? "" : "s"} skipped)` : "";
    toast(`Imported ${result.imported} card${result.imported === 1 ? "" : "s"} from ${result.kind === "anki" ? "Anki" : "CSV"}${skippedNote}.`, "success");
    navigate(`/flashcards/${result.deck.id}`);
  };

  const chartData = stats?.byDay.map((day) => ({ label: day.day.slice(0, 2), value: day[chartMetric] })) ?? [];

  return (
    <div className="animate-fade-up">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="section-label mb-2">Study</p>
          <h1 className="page-title">Flashcards.</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted sm:text-[15px]">
            Rate each card honestly and the scheduler picks the next date for you. No cramming guilt, no punishment for a day off.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link to="/arcade" className="btn-secondary">
            <Gamepad2 className="h-4 w-4 text-primary" aria-hidden="true" /> Arcade
          </Link>
          <Button variant="secondary" icon={<Upload className="h-4 w-4" />} onClick={() => setImportOpen(true)}>
            Import
          </Button>
          <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>
            New deck
          </Button>
          <Button icon={<Sparkles className="h-4 w-4" />} onClick={() => setGenerateOpen(true)}>
            Generate from text or photos
          </Button>
        </div>
      </div>

      {/* ----------------------------- Pulse ----------------------------- */}
      <section aria-label="Study pulse" className="mb-7">
        {statsApi.loading && !stats ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-[104px] rounded-2xl" />)}
          </div>
        ) : statsApi.error && !stats ? (
          <InlineNotice
            tone="warning"
            action={<Button variant="secondary" size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={statsApi.reload}>Retry</Button>}
          >
            Couldn’t load your study stats: {statsApi.error}
          </InlineNotice>
        ) : stats ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="card-ink p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#ffe45c]">Due now</p>
                <Layers className="h-4 w-4 text-[#ffe45c]" aria-hidden="true" />
              </div>
              <p className="mt-2 font-display text-5xl leading-none text-[#fbf8f0]">{stats.dueNow}</p>
              <p className="mt-1.5 text-xs text-white/60">card{stats.dueNow === 1 ? "" : "s"} ready across all decks</p>
            </div>
            <div className="card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="section-label">Est. retention</p>
                <Target className="h-4 w-4 text-primary" aria-hidden="true" />
              </div>
              <p className="mt-2 font-display text-5xl leading-none text-ink">
                {stats.totalReviews > 0 ? <>{stats.retention}<span className="font-sans text-lg font-semibold text-muted">%</span></> : "—"}
              </p>
              <p className="mt-1.5 text-xs text-muted">{stats.totalReviews > 0 ? "average chance you recall a card" : "study a few cards to see this"}</p>
            </div>
            <div className="card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="section-label">Reviewed today</p>
                <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
              </div>
              <p className="mt-2 font-display text-5xl leading-none text-ink">{stats.reviewsToday}</p>
              <p className="mt-1.5 text-xs text-muted">{stats.minutesToday > 0 ? `${stats.minutesToday} min studied today` : "no review time logged yet"}</p>
            </div>
            <div className="card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="section-label">Total cards</p>
                <BookOpen className="h-4 w-4 text-coral" aria-hidden="true" />
              </div>
              <p className="mt-2 font-display text-5xl leading-none text-ink">{stats.totalCards}</p>
              <p className="mt-1.5 text-xs text-muted">{stats.newCards} new · {stats.totalReviews} reviews all time</p>
            </div>
          </div>
        ) : null}
      </section>

      {/* ----------------------------- Decks ----------------------------- */}
      <section aria-labelledby="decks-title">
        <SectionTitle
          title={<span id="decks-title">Your decks</span>}
          description={decks.length > 0 ? `${decks.length} deck${decks.length === 1 ? "" : "s"}${totalDue > 0 ? ` · ${totalDue} card${totalDue === 1 ? "" : "s"} due in ${dueDeckCount} deck${dueDeckCount === 1 ? "" : "s"}` : " · nothing due right now"}` : undefined}
        />

        {decksApi.loading && !decksApi.data && <LoadingState rows={4} label="Loading your decks" />}
        {decksApi.error && !decksApi.data && <ErrorState message={decksApi.error} onRetry={decksApi.reload} />}

        {decksApi.data && decks.length === 0 && (
          <EmptyState
            icon={<Layers className="h-6 w-6" />}
            title="No decks yet"
            description="Paste a paragraph or upload photos of your notes, and Blue Book will turn them into cards. You can also make a blank deck and write your own, or import from Anki or CSV."
            action={
              <>
                <Button icon={<Sparkles className="h-4 w-4" />} onClick={() => setGenerateOpen(true)}>Generate from text or photos</Button>
                <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>New blank deck</Button>
                <Button variant="ghost" icon={<Upload className="h-4 w-4" />} onClick={() => setImportOpen(true)}>Import CSV or Anki</Button>
              </>
            }
          />
        )}

        {decksApi.data && decks.length > 0 && (
          <>
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search by deck title or class…"
                  className="input pl-9"
                  aria-label="Search decks"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOnlyDue((value) => !value)}
                  aria-pressed={onlyDue}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition",
                    onlyDue ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-muted hover:border-primary/40 hover:text-ink",
                  )}
                >
                  <Flame className="h-3.5 w-3.5" aria-hidden="true" /> Due now only {totalDue > 0 ? `(${dueDeckCount})` : ""}
                </button>
                {query.trim() && (
                  <button type="button" onClick={() => setQuery("")} className="btn-ghost btn-sm">
                    Clear search
                  </button>
                )}
              </div>
            </div>

            {filtered.length === 0 ? (
              <EmptyState
                icon={<Search className="h-6 w-6" />}
                title={onlyDue && !query.trim() ? "Nothing is due right now" : `No decks match${query.trim() ? ` “${query.trim()}”` : ""}`}
                description={onlyDue && !query.trim() ? "Every card is scheduled for later. You can still cram any deck on this page, or come back when cards are due." : "Try a shorter search, or clear the filters to see all decks."}
                action={
                  <>
                    {query.trim() && <Button variant="secondary" onClick={() => setQuery("")}>Clear search</Button>}
                    {onlyDue && <Button variant="secondary" onClick={() => setOnlyDue(false)}>Show all decks</Button>}
                  </>
                }
              />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {filtered.map((deck) => {
                  const exam = examLabel(deck);
                  const upToDate = deck.total > 0 ? ((deck.total - deck.due) / deck.total) * 100 : 0;
                  return (
                    <article key={deck.id} className="card group flex flex-col p-5 transition hover:-translate-y-0.5 hover:border-primary/35">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          {deck.className && <Pill tone="primary" className="mb-2">{deck.className}</Pill>}
                          <h3 className="text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">
                            <Link to={`/flashcards/${deck.id}`} className="hover:text-primary focus:outline-none focus-visible:underline">
                              {deck.title}
                            </Link>
                          </h3>
                          {deck.description && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{deck.description}</p>}
                        </div>
                        <span
                          className={cn(
                            "flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-2xl text-center",
                            deck.due > 0 ? "bg-primary text-primary-ink" : "bg-mint/50 text-ink",
                          )}
                          title={deck.due > 0 ? `${deck.due} cards due now` : "No cards due"}
                        >
                          <span className="text-base font-bold leading-none">{deck.due}</span>
                          <span className="mt-0.5 text-[8px] font-bold uppercase tracking-wider">due</span>
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-muted">
                        <span>{deck.total} card{deck.total === 1 ? "" : "s"}</span>
                        <span>{deck.newCards} new</span>
                        {deck.retention > 0 && <span>{deck.retention}% retention</span>}
                      </div>

                      {exam && (
                        <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                          <CalendarDays className="h-3.5 w-3.5 text-coral" aria-hidden="true" /> {exam}
                        </p>
                      )}

                      <div className="mt-4">
                        <ProgressBar
                          value={upToDate}
                          tone={deck.due === 0 ? "success" : "primary"}
                          label={`${deck.title}: ${Math.round(upToDate)}% of cards not due`}
                        />
                        <p className="mt-1.5 text-[11px] text-muted">
                          {deck.total === 0 ? "Empty deck" : `${Math.round(upToDate)}% up to date${deck.weakest ? ` · weakest: “${deck.weakest.slice(0, 42)}${deck.weakest.length > 42 ? "…" : ""}”` : ""}`}
                        </p>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line/70 pt-4">
                        <button
                          type="button"
                          onClick={() => void saveDeckOffline(deck)}
                          disabled={packSavingId === deck.id}
                          className="btn-ghost btn-sm"
                          title="Save this deck on this device for study without a network"
                        >
                          {packSavingId === deck.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : savedDeckIds.has(deck.id) ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <Download className="h-3.5 w-3.5" aria-hidden="true" />}
                          {savedDeckIds.has(deck.id) ? "Saved offline" : "Save offline"}
                        </button>
                        {deck.total > 0 && (
                          <Link to={`/flashcards/${deck.id}/study?cram=1`} className="btn-secondary btn-sm" title="Practice the highest-priority cards first. Due dates stay the same.">
                            Cram
                          </Link>
                        )}
                        {deck.due > 0 ? (
                          <Link to={`/flashcards/${deck.id}/study`} className="btn-primary btn-sm">
                            Study {deck.due} due <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        ) : (
                          <Link to={`/flashcards/${deck.id}/study`} className="btn-secondary btn-sm">
                            {deck.total > 0 ? "Preview" : "Open deck"}
                          </Link>
                        )}
                        <Link to={`/flashcards/${deck.id}`} className="btn-ghost btn-sm ml-auto">
                          Open deck
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>

      {/* ------------------------- Stats & weakest ----------------------- */}
      {stats && (stats.totalCards > 0 || stats.totalReviews > 0) && (
        <section className="mt-8 grid gap-5 lg:grid-cols-12" aria-label="Study statistics">
          <Card className="p-5 sm:p-6 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-bold text-ink">This week</h2>
                <p className="mt-0.5 text-xs text-muted">What you reviewed over the last seven days. Rest days are fine.</p>
              </div>
              <div className="flex rounded-full border border-line bg-paper p-0.5" role="group" aria-label="Chart metric">
                {(["reviews", "minutes"] as const).map((metric) => (
                  <button
                    key={metric}
                    type="button"
                    onClick={() => setChartMetric(metric)}
                    aria-pressed={chartMetric === metric}
                    className={cn(
                      "rounded-full px-3 py-1 text-[11px] font-bold transition",
                      chartMetric === metric ? "bg-ink text-paper" : "text-muted hover:text-ink",
                    )}
                  >
                    {metric === "reviews" ? "Reviews" : "Minutes"}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-4">
              {chartData.some((point) => point.value > 0) ? (
                <div>
                  <div className="flex h-28 items-end gap-1.5" role="img" aria-label={`Bar chart of ${chartMetric} per day for the last seven days: ${stats.byDay.map((d) => `${d.day} ${d[chartMetric]}`).join(", ")}`}>
                    {stats.byDay.map((day) => {
                      const max = Math.max(1, ...stats.byDay.map((d) => d[chartMetric]));
                      const height = Math.max(4, Math.round((day[chartMetric] / max) * 100));
                      return (
                        <div key={day.date} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
                          <span className="text-[10px] font-bold tabular-nums text-muted">{day[chartMetric] > 0 ? day[chartMetric] : ""}</span>
                          <div
                            className={cn("w-full max-w-[44px] rounded-t-lg transition-[height]", day[chartMetric] > 0 ? "bg-primary" : "bg-ink/[0.06]")}
                            style={{ height: `${day[chartMetric] > 0 ? height : 4}%` }}
                            title={`${day.day}: ${day[chartMetric]} ${chartMetric}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-1.5 grid grid-cols-7 text-center text-[10px] font-semibold text-muted">
                    {stats.byDay.map((day) => <span key={day.date}>{day.day}</span>)}
                  </div>
                </div>
              ) : (
                <div className="flex h-32 flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-paper/50 px-4 text-center">
                  <p className="text-sm font-semibold text-ink">No reviews yet this week</p>
                  <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">Study a deck and your daily activity will show up here.</p>
                </div>
              )}
            </div>
            <p className="mt-4 text-xs text-muted">
              This week: {stats.byDay.reduce((sum, day) => sum + day.reviews, 0)} reviews · {formatMinutesLabel(stats.byDay.reduce((sum, day) => sum + day.minutes, 0))} studied.
            </p>
          </Card>

          <Card className="p-5 sm:p-6 lg:col-span-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="inline-flex items-center gap-2 text-[15px] font-bold text-ink"><TrendingDown className="h-4 w-4 text-coral" aria-hidden="true" /> Weakest cards</h2>
                <p className="mt-0.5 text-xs text-muted">Cards with the lowest stability from your reviews. Cram a deck to practice them first.</p>
              </div>
            </div>
            {stats.weakCards.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-6 text-center">
                <p className="text-sm font-semibold text-ink">Nothing to flag yet</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">Once you’ve reviewed a few cards, the ones you keep missing will show up here.</p>
              </div>
            ) : (
              <ul className="mt-4 space-y-2">
                {stats.weakCards.map((card) => {
                  const deck = deckById[card.deckId];
                  return (
                    <li key={card.id} className="flex items-start gap-3 rounded-xl border border-line bg-paper/50 px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-sm font-semibold leading-snug text-ink">{card.front.replace(/\{\{c\d+::(.*?)(?:::[^}]*)?\}\}/g, "$1")}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted">
                          <span>{deck?.title ?? "Deck"}</span>
                          <span>·</span>
                          <span>retention {card.retention}%</span>
                          {card.lapses > 0 && <><span>·</span><span>{card.lapses} lapse{card.lapses === 1 ? "" : "s"}</span></>}
                        </p>
                      </div>
                      <Link to={`/flashcards/${card.deckId}/study?cram=1`} className="btn-secondary btn-sm shrink-0" aria-label={`Cram ${deck?.title ?? "deck"} to practice weak cards`}>
                        <Play className="h-3 w-3" aria-hidden="true" /> Cram
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </section>
      )}

      <OfflinePacksPanel className="mt-7" />

      {/* ------------------------------ Modals --------------------------- */}
      <CreateDeckModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={handleDeckCreated} />
      <GenerateDeckModal open={generateOpen} onClose={() => setGenerateOpen(false)} onCreated={handleGenerated} providerMock={provider.mock} providerLabel={provider.mock ? "Mock AI" : providerDisplayName(provider.name)} />
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} onImported={handleImported} />
    </div>
  );
}

/* ========================= CREATE DECK MODAL ======================== */

function CreateDeckModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (deck: { id: string }) => void }) {
  const [title, setTitle] = useState("");
  const [className, setClassName] = useState("");
  const [examDate, setExamDate] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setClassName("");
    setExamDate("");
    setDescription("");
    setErrors({});
    setFormError("");
    setBusy(false);
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Give your deck a title, like “Cell Cycle & Mitosis”.";
    if (title.trim().length > 120) next.title = "Keep the title under 120 characters.";
    if (className.trim().length > 80) next.className = "Keep the class name under 80 characters.";
    if (description.trim().length > 600) next.description = "Keep the description under 600 characters.";
    if (Object.keys(next).length > 0) {
      setErrors(next);
      setFormError("");
      return;
    }
    setErrors({});
    setFormError("");
    setBusy(true);
    try {
      const result = await api<{ deck: { id: string } }>("/api/decks", {
        method: "POST",
        body: { title: title.trim(), className: className.trim(), description: description.trim(), examDate: examDate || null },
      });
      onCreated(result.deck);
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
      title="New deck"
      description="A deck holds cards for one exam, chapter, or class. You can add cards by hand or generate them next."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="create-deck-form" loading={busy} icon={!busy ? <Plus className="h-4 w-4" /> : undefined}>Create deck</Button>
        </>
      }
    >
      <form id="create-deck-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
        <Field label="Deck title" htmlFor="deck-title" error={errors.title}>
          <Input id="deck-title" value={title} onChange={(event) => { setTitle(event.target.value); setErrors((c) => ({ ...c, title: "" })); }} placeholder="e.g. Cell Cycle & Mitosis" invalid={Boolean(errors.title)} maxLength={120} autoFocus />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Class" htmlFor="deck-class" error={errors.className} optional hint="Shown as a pill on the deck.">
            <Input id="deck-class" value={className} onChange={(event) => { setClassName(event.target.value); setErrors((c) => ({ ...c, className: "" })); }} placeholder="BIOL 201" invalid={Boolean(errors.className)} maxLength={80} />
          </Field>
          <Field label="Exam date" htmlFor="deck-exam" optional hint="Used for cram priority.">
            <Input id="deck-exam" type="date" value={examDate} onChange={(event) => setExamDate(event.target.value)} />
          </Field>
        </div>
        <Field label="Description" htmlFor="deck-desc" error={errors.description} optional>
          <Textarea id="deck-desc" value={description} onChange={(event) => { setDescription(event.target.value); setErrors((c) => ({ ...c, description: "" })); }} placeholder="What this deck covers…" invalid={Boolean(errors.description)} rows={3} maxLength={600} />
        </Field>
      </form>
    </Modal>
  );
}

/* ======================== GENERATE DECK MODAL ======================= */

function GenerateDeckModal({
  open, onClose, onCreated, providerMock, providerLabel,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (result: { deck: { id: string }; count: number; mock?: boolean }) => void;
  providerMock: boolean;
  providerLabel: string;
}) {
  const [title, setTitle] = useState("");
  const [className, setClassName] = useState("");
  const [tags, setTags] = useState("");
  const [count, setCount] = useState("8");
  const [text, setText] = useState("");
  const [photoReading, setPhotoReading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setClassName("");
    setTags("");
    setCount("8");
    setText("");
    setPhotoReading(false);
    setErrors({});
    setFormError("");
    setBusy(false);
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    const trimmedText = text.trim();
    if (!title.trim()) next.title = "Name the new deck so you can find it later.";
    if (title.trim().length > 120) next.title = "Keep the title under 120 characters.";
    if (trimmedText.length < 30) next.text = `Add more text — at least a few full sentences (${trimmedText.length}/30 characters so far). Paste text, or upload photos with more words.`;
    const tagList = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
    if (tagList.length > 8) next.tags = "Use up to 8 tags.";
    if (tagList.some((tag) => tag.length > 40)) next.tags = "Keep each tag under 40 characters.";
    if (className.trim().length > 80) next.className = "Keep the class name under 80 characters.";
    if (Object.keys(next).length > 0) {
      setErrors(next);
      setFormError("");
      return;
    }
    setErrors({});
    setFormError("");
    setBusy(true);
    try {
      const result = await api<{ deck: { id: string }; cards: unknown[]; count: number; provider: string; mock: boolean }>("/api/generate-deck", {
        method: "POST",
        body: {
          title: title.trim(),
          initialText: trimmedText,
          count: Math.max(1, Math.min(25, Number(count) || 8)),
          className: className.trim(),
          tags: tagList,
        },
      });
      onCreated({ deck: result.deck, count: result.count ?? result.cards?.length ?? 0, mock: result.mock });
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
      title="Generate cards from text or photos"
      description="Paste notes or a lecture excerpt, or upload one or more photos of your notes, textbook pages, or slides. Blue Book reads the text from every photo and combines it, then makes basic and fill-in-the-blank cards you can edit."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="generate-deck-form" loading={busy} disabled={photoReading} icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>{photoReading ? "Reading photos…" : "Make my deck"}</Button>
        </>
      }
    >
      <form id="generate-deck-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
        <InlineNotice tone={providerMock ? "mock" : "info"}>
          {providerMock
            ? "Mock AI is on, so this works without any keys. Cards follow simple rules and may miss nuance — skim them before your exam. Add a real AI key on the server for better cards."
            : `Using ${providerLabel}. AI can miss nuance, so skim the cards before your exam.`}
        </InlineNotice>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Deck title" htmlFor="gen-title" error={errors.title}>
            <Input id="gen-title" value={title} onChange={(event) => { setTitle(event.target.value); setErrors((c) => ({ ...c, title: "" })); }} placeholder="e.g. Psych 110 — Learning & Memory" invalid={Boolean(errors.title)} maxLength={120} autoFocus />
          </Field>
          <Field label="Class" htmlFor="gen-class" error={errors.className} optional>
            <Input id="gen-class" value={className} onChange={(event) => { setClassName(event.target.value); setErrors((c) => ({ ...c, className: "" })); }} placeholder="PSYC 110" invalid={Boolean(errors.className)} maxLength={80} />
          </Field>
        </div>
        <Field label="Text to make cards from" htmlFor="gen-text" error={errors.text} hint={`${text.trim().length} characters · 30 minimum. Full sentences with clear ideas make the best cards.`}>
          <div className="space-y-2.5">
            <PhotoTextUpload
              disabled={busy}
              onBusyChange={setPhotoReading}
              onText={(value) => {
                // Do not wipe text the student already typed: add the photo text below it.
                setText((current) => appendPhotoText(current, value));
                setErrors((c) => ({ ...c, text: "" }));
                setFormError("");
              }}
            />
            <Textarea
              id="gen-text"
              value={text}
              onChange={(event) => { setText(event.target.value); setErrors((c) => ({ ...c, text: "" })); }}
              placeholder="Paste a paragraph from your notes or reading here, or upload photos above…"
              className="min-h-[170px]"
              invalid={Boolean(errors.text)}
              maxLength={80000}
            />
          </div>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="How many cards?" htmlFor="gen-count" hint="Between 4 and 20 works best.">
            <Select id="gen-count" value={count} onChange={(event) => setCount(event.target.value)}>
              {[4, 6, 8, 10, 12, 15, 20].map((value) => <option key={value} value={String(value)}>{value} cards</option>)}
            </Select>
          </Field>
          <Field label="Tags" htmlFor="gen-tags" error={errors.tags} optional hint="Comma separated, e.g. exam 2, chapter 5.">
            <Input id="gen-tags" value={tags} onChange={(event) => { setTags(event.target.value); setErrors((c) => ({ ...c, tags: "" })); }} placeholder="exam 2, chapter 5" invalid={Boolean(errors.tags)} />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

/* ============================ IMPORT MODAL ========================== */

function ImportModal({
  open, onClose, onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (result: { deck: { id: string }; imported: number; skipped: number; kind: "csv" | "anki" }) => void;
}) {
  const [mode, setMode] = useState<"csv" | "anki">("csv");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvText, setCsvText] = useState("");
  const [ankiFile, setAnkiFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const ankiInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setMode("csv");
    setCsvFile(null);
    setCsvText("");
    setAnkiFile(null);
    setTitle("");
    setError("");
    setBusy(false);
    if (csvInputRef.current) csvInputRef.current.value = "";
    if (ankiInputRef.current) ankiInputRef.current.value = "";
  }, [open]);

  const switchMode = (next: "csv" | "anki") => {
    setMode(next);
    setError("");
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const cleanTitle = title.trim();
    if (cleanTitle.length > 120) {
      setError("Keep the deck title under 120 characters.");
      return;
    }
    if (mode === "csv") {
      if (!csvFile && !csvText.trim()) {
        setError("Choose a CSV file or paste rows first. Each row needs at least a front and a back column.");
        return;
      }
      setBusy(true);
      try {
        let result: { deck: { id: string }; imported: number; skipped: number };
        if (csvFile) {
          const form = new FormData();
          form.append("file", csvFile);
          form.append("title", cleanTitle || csvFile.name.replace(/\.csv$/i, ""));
          result = await api<typeof result>("/api/decks/import/csv", { method: "POST", formData: form });
        } else {
          result = await api<typeof result>("/api/decks/import/csv", { method: "POST", body: { csv: csvText, title: cleanTitle || "Imported deck" } });
        }
        onImported({ deck: result.deck, imported: result.imported, skipped: result.skipped ?? 0, kind: "csv" });
      } catch (err) {
        const message = errorMessage(err);
        if (message) setError(message);
      } finally {
        setBusy(false);
      }
    } else {
      if (!ankiFile) {
        setError("Choose an Anki .apkg file to import.");
        return;
      }
      if (!/\.apkg$/i.test(ankiFile.name)) {
        setError("That file doesn’t look like an .apkg. Export your deck from Anki as an .apkg package first.");
        return;
      }
      setBusy(true);
      try {
        const form = new FormData();
        form.append("file", ankiFile);
        form.append("title", cleanTitle || ankiFile.name.replace(/\.apkg$/i, ""));
        const result = await api<{ deck: { id: string }; imported: number; skipped: number }>("/api/decks/import/anki", { method: "POST", formData: form });
        onImported({ deck: result.deck, imported: result.imported, skipped: result.skipped ?? 0, kind: "anki" });
      } catch (err) {
        const message = errorMessage(err);
        if (message) setError(message);
      } finally {
        setBusy(false);
      }
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title="Import cards"
      description="Bring in a deck from Anki or a spreadsheet. Importing never deletes anything you already have."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" form="import-deck-form" loading={busy} icon={!busy ? <FileUp className="h-4 w-4" /> : undefined}>{mode === "csv" ? "Import CSV" : "Import Anki deck"}</Button>
        </>
      }
    >
      <form id="import-deck-form" onSubmit={submit} className="space-y-4" noValidate>
        <div role="tablist" aria-label="Import format" className="inline-flex rounded-full border border-line bg-paper p-1">
          <button type="button" role="tab" aria-selected={mode === "csv"} onClick={() => switchMode("csv")} className={cn("rounded-full px-4 py-2 text-xs font-bold transition", mode === "csv" ? "bg-ink text-paper" : "text-muted hover:text-ink")}>
            CSV file or paste
          </button>
          <button type="button" role="tab" aria-selected={mode === "anki"} onClick={() => switchMode("anki")} className={cn("rounded-full px-4 py-2 text-xs font-bold transition", mode === "anki" ? "bg-ink text-paper" : "text-muted hover:text-ink")}>
            Anki .apkg
          </button>
        </div>

        {error && (
          <InlineNotice tone="danger">
            <span role="alert">{error}</span>
          </InlineNotice>
        )}

        {mode === "csv" ? (
          <>
            <div className="rounded-2xl border border-line bg-paper/50 p-4 text-xs leading-relaxed text-muted">
              <p className="font-semibold text-ink">Expected format</p>
              <p className="mt-1">A header row helps: <code className="rounded bg-ink/[0.07] px-1 font-mono">front,back,tags</code>. Each card is one row. Cloze cards can use <code className="rounded bg-ink/[0.07] px-1 font-mono">{"{{c1::word}}"}</code> in the front column. Up to 1,000 cards per import.</p>
            </div>
            <Field label="Deck title" htmlFor="import-csv-title" optional hint="Defaults to the file name or “Imported deck”.">
              <Input id="import-csv-title" value={title} onChange={(event) => { setTitle(event.target.value); setError(""); }} placeholder="e.g. BIOL 201 — Chapter 5" maxLength={120} />
            </Field>
            <div>
              <label htmlFor="import-csv-file" className="label">CSV file</label>
              <input
                ref={csvInputRef}
                id="import-csv-file"
                type="file"
                accept=".csv,text/csv"
                className="block w-full cursor-pointer rounded-xl border border-line bg-raised text-sm text-muted file:mr-3 file:rounded-l-xl file:border-0 file:bg-paper file:px-4 file:py-2.5 file:text-sm file:font-semibold file:text-ink hover:file:bg-ink/[0.06]"
                onChange={(event) => { setCsvFile(event.target.files?.[0] ?? null); setError(""); }}
              />
              {csvFile && <p className="hint">Selected: {csvFile.name} ({Math.max(1, Math.round(csvFile.size / 1024))} KB)</p>}
            </div>
            <Field label="Or paste CSV rows" htmlFor="import-csv-text" optional hint={csvFile ? "A chosen file is used instead of this text." : "The first row can be a header with front,back."}>
              <Textarea
                id="import-csv-text"
                value={csvText}
                onChange={(event) => { setCsvText(event.target.value); setError(""); }}
                placeholder={"front,back\nWhat is the powerhouse of the cell?,The mitochondria\nWhat is mitosis?,Division of the nucleus"}
                className="min-h-[120px] font-mono text-xs"
                disabled={Boolean(csvFile)}
              />
            </Field>
            <button
              type="button"
              onClick={() => { setCsvText("front,back,tags\nWhat is the powerhouse of the cell?,The mitochondria,organelles\nMitosis divides the {{c1::nucleus}}.,nucleus,cell cycle"); setCsvFile(null); if (csvInputRef.current) csvInputRef.current.value = ""; setError(""); }}
              className="link text-xs"
              disabled={Boolean(csvFile)}
            >
              Fill an example you can edit
            </button>
          </>
        ) : (
          <>
            <InlineNotice tone="info">
              Export the deck from Anki as an <strong className="font-semibold">.apkg</strong> package. For best results, tick “Support older Anki versions” when exporting — newer zstd-only packages can’t be read and will show a clear message. Cloze cards and plain text are converted; images and audio inside Anki cards are skipped. Up to 50 MB.
            </InlineNotice>
            <Field label="Deck title" htmlFor="import-anki-title" optional hint="Defaults to the file name.">
              <Input id="import-anki-title" value={title} onChange={(event) => { setTitle(event.target.value); setError(""); }} placeholder="e.g. Spanish 101 — Dining Out" maxLength={120} />
            </Field>
            <div>
              <label htmlFor="import-anki-file" className="label">Anki package (.apkg)</label>
              <input
                ref={ankiInputRef}
                id="import-anki-file"
                type="file"
                accept=".apkg,application/octet-stream,application/zip"
                className="block w-full cursor-pointer rounded-xl border border-line bg-raised text-sm text-muted file:mr-3 file:rounded-l-xl file:border-0 file:bg-paper file:px-4 file:py-2.5 file:text-sm file:font-semibold file:text-ink hover:file:bg-ink/[0.06]"
                onChange={(event) => { setAnkiFile(event.target.files?.[0] ?? null); setError(""); }}
              />
              {ankiFile && <p className="hint">Selected: {ankiFile.name} ({Math.max(1, Math.round(ankiFile.size / 1024))} KB)</p>}
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
