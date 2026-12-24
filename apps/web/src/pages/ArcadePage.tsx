import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Dices, Gamepad2, Loader2, Palette, Play, Sparkles, Trophy, Zap } from "lucide-react";
import {
  ARCADE_GAMES, DEFAULT_ARCADE_SETTINGS, EMPTY_ARCADE_PROGRESS, STARTER_CARDS, avatarById, dailyGameId, gameMeta,
  isGameId, normalizeProgress, paceConfig, stageById,
  type ArcadeCard, type ArcadeProgress, type ArcadeSettings, type GameId,
} from "../lib/arcade";
import { api, errorMessage } from "../lib/api";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { useApp } from "../context/AppContext";
import { Card, InlineNotice, Modal } from "../components/ui";
import { ArcadeGameHost, GAME_ICONS, GAME_TONE_TILES, type ArcadeSession } from "../components/arcade/ArcadeGameHost";
import { FunControls } from "../components/arcade/FunControls";
import { playGameTone } from "../components/arcade/effects";
import { cn } from "../lib/utils";

interface DeckSummary {
  id: string;
  title: string;
  className: string;
  total: number;
  due: number;
  newCards: number;
  learned: number;
}

/** Add two progress records: round counts add, best scores keep the higher value. */
function mergeArcadeProgress(base: ArcadeProgress, extra: ArcadeProgress): ArcadeProgress {
  const best: ArcadeProgress["best"] = { ...base.best };
  for (const [game, score] of Object.entries(extra.best)) {
    if (!isGameId(game) || typeof score !== "number" || !Number.isFinite(score)) continue;
    if (score > (best[game] ?? 0)) best[game] = Math.floor(score);
  }
  const dates = [base.lastPlayed, extra.lastPlayed].filter((value): value is string => typeof value === "string").sort();
  return normalizeProgress({
    plays: base.plays + extra.plays,
    wins: base.wins + extra.wins,
    best,
    lastPlayed: dates[dates.length - 1],
  });
}

export default function ArcadePage() {
  useDocumentTitle("Arcade");
  const { profile, settings, gamification, refreshGamification, toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryDeck = searchParams.get("deck");
  const queryGame = searchParams.get("game");

  const decksApi = useApi<{ decks: DeckSummary[] }>("/api/decks");
  const progressApi = useApi<{ data: ArcadeProgress | null }>("/api/state/arcade");
  const decks = useMemo(() => decksApi.data?.decks ?? [], [decksApi.data]);

  const fun: ArcadeSettings = useMemo(() => ({ ...DEFAULT_ARCADE_SETTINGS, ...(settings.fun ?? {}) }), [settings.fun]);
  const stage = stageById(fun.stage);
  const avatar = avatarById(fun.avatar);
  const pace = paceConfig(fun.pace, fun.timer);
  const playerName = fun.playerName || profile.displayName || "Player";
  const reduceMotion =
    Boolean(settings.reduceMotion) ||
    (typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches));

  const [selectedDeckId, setSelectedDeckId] = useState<string>(queryDeck || "starter");
  const [roundLimit, setRoundLimit] = useState(10);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [session, setSession] = useState<ArcadeSession | null>(null);
  const [launching, setLaunching] = useState(false);
  const [cardCache, setCardCache] = useState<Record<string, ArcadeCard[]>>({});
  const [progress, setProgress] = useState<ArcadeProgress>(EMPTY_ARCADE_PROGRESS);
  const progressRef = useRef<ArcadeProgress>(EMPTY_ARCADE_PROGRESS);
  const pendingProgressRef = useRef<ArcadeProgress>(EMPTY_ARCADE_PROGRESS);
  const remoteSyncedRef = useRef(false);
  const [progressReady, setProgressReady] = useState(false);
  const [decksInitialized, setDecksInitialized] = useState(false);
  const initializedRef = useRef(false);
  const autoLaunchRef = useRef(false);

  const selectedDeck = selectedDeckId === "starter" ? null : decks.find((deck) => deck.id === selectedDeckId) ?? null;
  const usingStarter = selectedDeckId === "starter" || !selectedDeck;
  const selectedCount = usingStarter ? STARTER_CARDS.length : selectedDeck.total;
  const selectedDeckTitle = usingStarter ? "Starter pack" : selectedDeck.title;

  /* Load saved best scores, merging any rounds that finished before the load returned. */
  useEffect(() => {
    if (progressApi.loading) return;
    if (!progressApi.data) {
      setProgressReady(true);
      return;
    }
    if (remoteSyncedRef.current) return;
    remoteSyncedRef.current = true;
    const server = normalizeProgress(progressApi.data.data);
    const hadPending = pendingProgressRef.current.plays > 0;
    const merged = hadPending ? mergeArcadeProgress(server, pendingProgressRef.current) : server;
    pendingProgressRef.current = EMPTY_ARCADE_PROGRESS;
    progressRef.current = merged;
    setProgress(merged);
    setProgressReady(true);
    if (hadPending) {
      void api("/api/state/arcade", { method: "PUT", body: { data: merged }, cache: false, queue: false }).catch(() => {
        toast("Your latest round finished, but Arcade stats could not sync yet.", "danger");
      });
    }
  }, [progressApi.loading, progressApi.data, toast]);

  /* Pick a sensible starting deck once the deck list arrives. */
  useEffect(() => {
    if (decksApi.loading || initializedRef.current) return;
    initializedRef.current = true;
    const list = decksApi.data?.decks ?? [];
    const firstWithCards = list.find((deck) => deck.total > 0)?.id ?? "starter";
    const hasQueryDeck = Boolean(queryDeck && (queryDeck === "starter" || list.some((deck) => deck.id === queryDeck)));
    if (hasQueryDeck && queryDeck) setSelectedDeckId(queryDeck);
    else if (queryDeck) setSelectedDeckId(firstWithCards);
    else setSelectedDeckId((current) => (current === "starter" ? firstWithCards : current));
    setDecksInitialized(true);
  }, [decksApi.loading, decksApi.data, queryDeck]);

  async function launchGame(gameId: GameId, deckIdOverride?: string) {
    if (launching || !progressReady) return;
    const targetId = deckIdOverride ?? (usingStarter ? "starter" : selectedDeckId);
    playGameTone("click", fun.sound);

    if (targetId === "starter" || !decks.some((deck) => deck.id === targetId)) {
      if (targetId !== "starter" && deckIdOverride) toast("That deck was not found, so the starter pack is loaded.", "info");
      setSession({ game: gameId, deckId: null, deckTitle: "Starter pack", cards: STARTER_CARDS });
      setCustomizeOpen(false);
      return;
    }

    const cached = cardCache[targetId];
    if (cached) {
      if (cached.length === 0) {
        toast("This deck has no cards yet. Add cards first.", "info");
        return;
      }
      setSession({
        game: gameId,
        deckId: targetId,
        deckTitle: decks.find((deck) => deck.id === targetId)?.title ?? "Deck",
        cards: cached,
      });
      setCustomizeOpen(false);
      return;
    }

    setLaunching(true);
    try {
      const data = await api<{ deck: { id: string; title: string }; cards: ArcadeCard[] }>(`/api/decks/${targetId}`, { cache: false });
      const cards = data.cards ?? [];
      setCardCache((current) => ({ ...current, [targetId]: cards }));
      if (cards.length === 0) {
        toast("This deck has no cards yet. Add cards first.", "info");
        return;
      }
      setSession({ game: gameId, deckId: targetId, deckTitle: data.deck.title, cards });
      setCustomizeOpen(false);
    } catch (error) {
      const message = errorMessage(error);
      if (message) toast(message, "danger");
    } finally {
      setLaunching(false);
    }
  }

  /* Deep links from a deck or study screen: /arcade?deck=…&game=… */
  useEffect(() => {
    if (!decksInitialized || !progressReady || !queryGame || autoLaunchRef.current || launching) return;
    if (!isGameId(queryGame)) return;
    autoLaunchRef.current = true;
    void launchGame(queryGame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decksInitialized, progressReady, queryGame, launching]);

  const completeGame = useCallback(
    async (result: { game: GameId; score: number; correct: number; total: number; won: boolean }, deckId: string | null) => {
      const round = normalizeProgress({
        plays: 1,
        wins: result.won ? 1 : 0,
        best: { [result.game]: Math.max(0, Math.round(result.score)) },
        lastPlayed: new Date().toISOString(),
      });
      let scoreSaved = true;
      if (remoteSyncedRef.current) {
        const next = mergeArcadeProgress(progressRef.current, round);
        progressRef.current = next;
        setProgress(next);
        try {
          await api("/api/state/arcade", { method: "PUT", body: { data: next }, cache: false, queue: false });
        } catch {
          scoreSaved = false;
        }
      } else {
        // Saved stats did not load earlier. Keep this round locally, then merge it with the server copy
        // before saving so an old best score is never overwritten.
        pendingProgressRef.current = mergeArcadeProgress(pendingProgressRef.current, round);
        setProgress(pendingProgressRef.current);
        try {
          const remote = await api<{ data: ArcadeProgress | null }>("/api/state/arcade", { cache: false });
          const merged = mergeArcadeProgress(normalizeProgress(remote.data), pendingProgressRef.current);
          await api("/api/state/arcade", { method: "PUT", body: { data: merged }, cache: false, queue: false });
          pendingProgressRef.current = EMPTY_ARCADE_PROGRESS;
          remoteSyncedRef.current = true;
          progressRef.current = merged;
          setProgress(merged);
          progressApi.reload();
        } catch {
          scoreSaved = false;
        }
      }
      if (!scoreSaved) toast("Your round is done, but the score could not save to your account. Check your connection and try again.", "danger");

      try {
        const total = Math.max(1, Math.round(result.total));
        const reply = await api<{ xpAwarded: number; alreadyAwarded: boolean }>("/api/gamification/game", {
          method: "POST",
          body: {
            game: result.game,
            deckId: deckId ?? undefined,
            score: Math.min(1_000_000, Math.max(0, Math.round(result.score))),
            correct: Math.max(0, Math.min(total, Math.round(result.correct))),
            total,
          },
          cache: false,
          queue: false,
        });
        if (reply.xpAwarded > 0) void refreshGamification();
        return { xpAwarded: reply.xpAwarded, alreadyAwarded: reply.alreadyAwarded };
      } catch (error) {
        const message = errorMessage(error);
        if (message) toast(message, "danger");
        throw error;
      }
    },
    [refreshGamification, progressApi, toast],
  );

  function exitGame() {
    setSession(null);
    window.scrollTo({ top: 0, behavior: "auto" });
    if (searchParams.has("game")) {
      const next = new URLSearchParams(searchParams);
      next.delete("game");
      setSearchParams(next, { replace: true });
    }
  }

  function launchDaily() {
    const gameId = dailyGameId();
    const meta = gameMeta(gameId);
    if (selectedCount < meta.minCards) {
      toast(`Today's challenge needs ${meta.minCards} cards, so the starter pack is loaded.`, "info");
      void launchGame(gameId, "starter");
      return;
    }
    void launchGame(gameId);
  }

  function launchSurprise() {
    const pool = ARCADE_GAMES.filter((meta) => selectedCount >= meta.minCards);
    if (pool.length === 0) {
      toast("Using the starter pack for this round.", "info");
      const pick = ARCADE_GAMES[Math.floor(Math.random() * ARCADE_GAMES.length)] ?? ARCADE_GAMES[0];
      void launchGame(pick.id, "starter");
      return;
    }
    const pick = pool[Math.floor(Math.random() * pool.length)] ?? pool[0];
    void launchGame(pick.id);
  }

  if (session) {
    return (
      <ArcadeGameHost
        key={`${session.game}-${session.deckId ?? "starter"}`}
        session={session}
        fun={fun}
        playerName={playerName}
        reduceMotion={reduceMotion}
        limit={roundLimit === 0 ? 1000 : roundLimit}
        bestScore={progress.best[session.game] ?? 0}
        onExit={exitGame}
        onComplete={completeGame}
      />
    );
  }

  const dailyMeta = gameMeta(dailyGameId());
  const DailyIcon = GAME_ICONS[dailyMeta.id];
  const playedMeta = ARCADE_GAMES.filter((meta) => (progress.best[meta.id] ?? 0) > 0).sort(
    (a, b) => (progress.best[b.id] ?? 0) - (progress.best[a.id] ?? 0),
  );
  const winRate = progress.plays > 0 ? Math.round((progress.wins / progress.plays) * 100) : 0;
  const directionLabel = fun.direction === "forward" ? "Front → back" : fun.direction === "reverse" ? "Back → front" : "Mixed";

  return (
    <div className="animate-fade-up space-y-5">
      {/* ------------------------------- Hero ------------------------------ */}
      <section className="relative overflow-hidden rounded-[2rem] p-5 text-white shadow-lift sm:p-8" style={{ backgroundImage: stage.bg }} aria-labelledby="arcade-title">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border-[28px] border-white/10" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-24 -left-20 h-60 w-60 rounded-full bg-white/5 blur-2xl" aria-hidden="true" />
        <div
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{ backgroundImage: "radial-gradient(rgba(255,255,255,0.22) 1px, transparent 1px)", backgroundSize: "24px 24px" }}
          aria-hidden="true"
        />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-white/90">
            <Gamepad2 className="h-3.5 w-3.5" style={{ color: stage.glow }} aria-hidden="true" /> Arcade · 10 games
          </span>
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5">
              <span aria-hidden="true">{avatar.emoji}</span> {playerName}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-1.5">
              <Zap className="h-3.5 w-3.5" style={{ color: stage.glow }} aria-hidden="true" /> {gamification.xp} XP
            </span>
            <Link to="/settings?tab=play" className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-1.5 transition hover:bg-white/20">
              <Palette className="h-3.5 w-3.5" aria-hidden="true" /> Customize
            </Link>
          </div>
        </div>

        <div className="relative z-10 mt-6 max-w-2xl">
          <h1 id="arcade-title" className="font-display text-4xl leading-[0.95] sm:text-6xl">
            Study mode: <span style={{ color: stage.glow }}>play.</span>
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-white/80 sm:text-[15px]">
            Ten fast games built from your flashcards. Pick a deck, answer, build a combo, and beat your best score. No guilt and no grind.
          </p>
        </div>

        <div className="relative z-10 mt-5 flex flex-wrap items-center gap-2">
          <button type="button" onClick={launchDaily} disabled={!progressReady || launching} className="btn-lemon btn-lg" title={`Today's challenge: ${dailyMeta.name} · ${dailyMeta.tagline}`}>
            <Sparkles className="h-4 w-4" aria-hidden="true" /> Today's challenge: {dailyMeta.name}
          </button>
          <button
            type="button"
            onClick={launchSurprise}
            disabled={!progressReady || launching}
            className="inline-flex items-center gap-2 rounded-2xl border border-white/25 bg-white/10 px-4 py-3.5 text-[15px] font-semibold text-white transition hover:bg-white/20 disabled:opacity-60"
          >
            <Dices className="h-4 w-4" aria-hidden="true" /> Surprise me
          </button>
          <button
            type="button"
            onClick={() => setCustomizeOpen(true)}
            className="inline-flex items-center gap-2 rounded-2xl border border-white/25 bg-white/10 px-4 py-3.5 text-[15px] font-semibold text-white transition hover:bg-white/20"
          >
            <Palette className="h-4 w-4" aria-hidden="true" /> Quick customize
          </button>
        </div>

        <div className="relative z-10 mt-6 grid gap-3 rounded-3xl border border-white/15 bg-black/25 p-4 backdrop-blur-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="min-w-0">
            <label htmlFor="arcade-deck" className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/70">Playing with</label>
            <select
              id="arcade-deck"
              value={usingStarter ? "starter" : selectedDeckId}
              onChange={(event) => {
                setSelectedDeckId(event.target.value);
                playGameTone("click", fun.sound);
              }}
              className="mt-1.5 w-full rounded-xl border border-white/25 bg-white px-3 py-2.5 text-sm font-bold text-[#12151f] focus:outline-none focus:ring-2 focus:ring-white/70"
            >
              <option value="starter">Starter pack · 12 cards (try it now)</option>
              {decks.map((deck) => (
                <option key={deck.id} value={deck.id}>
                  {deck.title} · {deck.total} card{deck.total === 1 ? "" : "s"}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div>
              <label htmlFor="arcade-round" className="sr-only">Cards per round</label>
              <select
                id="arcade-round"
                value={roundLimit}
                onChange={(event) => setRoundLimit(Number(event.target.value))}
                className="rounded-xl border border-white/25 bg-white/10 px-3 py-2.5 text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-white/70 [&>option]:text-[#12151f]"
              >
                <option value={10}>10 cards per round</option>
                <option value={15}>15 cards per round</option>
                <option value={20}>20 cards per round</option>
                <option value={0}>All cards in deck</option>
              </select>
            </div>
            <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-2 text-[11px] font-semibold text-white/85">
              {selectedCount} card{selectedCount === 1 ? "" : "s"} · {pace.label} · {pace.seconds}s
            </span>
          </div>
        </div>
        {(!progressReady || launching) && (
          <p className="relative z-10 mt-3 inline-flex items-center gap-2 text-xs font-semibold text-white/85" role="status">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> {launching ? "Loading deck…" : "Loading saved scores…"}
          </p>
        )}
      </section>

      {decksApi.error && (
        <InlineNotice
          tone="warning"
          action={<button type="button" className="btn-secondary btn-sm" onClick={decksApi.reload}>Retry</button>}
        >
          Could not load your decks: {decksApi.error} You can still play the starter pack.
        </InlineNotice>
      )}
      {progressApi.error && (
        <InlineNotice
          tone="warning"
          action={<button type="button" className="btn-secondary btn-sm" onClick={progressApi.reload}>Retry</button>}
        >
          Could not load your saved Arcade scores: {progressApi.error} You can still play. New rounds will merge with your saved scores when the connection returns.
        </InlineNotice>
      )}
      {!usingStarter && selectedDeck && selectedDeck.total === 0 && (
        <InlineNotice
          tone="info"
          action={<Link to={`/flashcards/${selectedDeck.id}`} className="btn-secondary btn-sm">Open deck</Link>}
        >
          “{selectedDeck.title}” has no cards yet. Add a few cards, or pick the starter pack to play now.
        </InlineNotice>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* ----------------------------- Games grid ---------------------------- */}
        <div className="space-y-4 lg:col-span-8">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="section-label">Pick a game</p>
              <h2 className="mt-0.5 font-display text-3xl leading-none text-ink">Ten ways to use your cards.</h2>
            </div>
            <p className="text-xs text-muted">Using <strong className="font-semibold text-ink">{selectedDeckTitle}</strong></p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {ARCADE_GAMES.map((meta) => {
              const Icon = GAME_ICONS[meta.id];
              const best = progress.best[meta.id] ?? 0;
              const needsMore = selectedCount < meta.minCards;
              const isDaily = meta.id === dailyMeta.id;
              return (
                <button
                  key={meta.id}
                  type="button"
                  disabled={!progressReady || launching || needsMore}
                  onClick={() => void launchGame(meta.id)}
                  aria-label={`Play ${meta.name} with ${selectedDeckTitle}`}
                  className="card group flex h-full flex-col p-4 text-left transition hover:-translate-y-0.5 hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 disabled:hover:border-line"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl", GAME_TONE_TILES[meta.tone])}>
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {isDaily && <span className="chip-lemon">Today's challenge</span>}
                      {best > 0 && (
                        <span className="chip tabular-nums">
                          <Trophy className="h-3 w-3 text-warning" aria-hidden="true" /> {best.toLocaleString("en-US")}
                        </span>
                      )}
                    </div>
                  </div>
                  <h3 className="mt-3 text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">{meta.name}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{meta.tagline}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-muted">
                    <span className="rounded-full bg-paper px-2 py-1">{meta.tag}</span>
                    <span>~{meta.minutes} min</span>
                    <span>· {meta.minCards}+ card{meta.minCards === 1 ? "" : "s"}</span>
                  </div>
                  <div className="mt-4 flex flex-1 items-end justify-between gap-2">
                    <span className="text-xs font-semibold text-primary">
                      {needsMore ? `Needs ${meta.minCards}+ cards` : <span className="inline-flex items-center gap-1.5"><Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" /> Play</span>}
                    </span>
                    <span className="text-[11px] text-muted">{meta.description.split(".")[0]}.</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="rounded-2xl border border-line bg-surface p-4 text-xs leading-relaxed text-muted">
            <strong className="font-semibold text-ink">Good to know:</strong> Playing a game never changes card due dates or your review schedule. Games read card text, so image occlusion and audio cards are skipped. Round length is a cap: matching uses up to 6 pairs, Letter Saver up to 5 words, and Term Bingo fills its own board.
          </div>
        </div>

        {/* ------------------------------ Side rail ---------------------------- */}
        <aside className="space-y-4 lg:col-span-4">
          {/* Player setup */}
          <Card className="overflow-hidden p-0">
            <div className="relative overflow-hidden p-4 text-white" style={{ backgroundImage: stage.bg }}>
              <div className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full border-[16px] border-white/10" aria-hidden="true" />
              <div className="relative flex items-center gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-white/15 text-2xl" role="img" aria-label={`${avatar.label} avatar`}>
                  {avatar.emoji}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold">{playerName}</p>
                  <p className="truncate text-[11px] text-white/75">{stage.emoji} {stage.name} stage · {avatar.label}</p>
                </div>
              </div>
            </div>
            <div className="p-4">
              <p className="section-label">Your rules</p>
              <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div><dt className="text-muted">Pace</dt><dd className="font-semibold text-ink">{pace.label}</dd></div>
                <div><dt className="text-muted">Timer</dt><dd className="font-semibold text-ink">{pace.seconds}s</dd></div>
                <div><dt className="text-muted">Direction</dt><dd className="font-semibold text-ink">{directionLabel}</dd></div>
                <div><dt className="text-muted">Round</dt><dd className="font-semibold text-ink">{roundLimit === 0 ? "All cards" : `${roundLimit} cards`}</dd></div>
                <div><dt className="text-muted">Sound</dt><dd className="font-semibold text-ink">{fun.sound ? "On" : "Off"}</dd></div>
                <div><dt className="text-muted">Confetti</dt><dd className="font-semibold text-ink">{fun.confetti && !reduceMotion ? "On" : "Off"}</dd></div>
              </dl>
              <button type="button" onClick={() => setCustomizeOpen(true)} className="btn-secondary mt-4 w-full">
                <Palette className="h-4 w-4" aria-hidden="true" /> Quick customize
              </button>
              <Link to="/settings?tab=play" className="link mt-2.5 inline-block text-xs">Open all Play &amp; fun settings</Link>
            </div>
          </Card>

          {/* Progress */}
          <Card className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="section-label">Your arcade stats</p>
              <Trophy className="h-4 w-4 text-warning" aria-hidden="true" />
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-line bg-paper/50 px-2 py-2.5">
                <p className="font-display text-2xl leading-none text-ink">{progress.plays}</p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-muted">Rounds</p>
              </div>
              <div className="rounded-xl border border-line bg-paper/50 px-2 py-2.5">
                <p className="font-display text-2xl leading-none text-ink">{progress.wins}</p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-muted">Wins</p>
              </div>
              <div className="rounded-xl border border-line bg-paper/50 px-2 py-2.5">
                <p className="font-display text-2xl leading-none text-ink">{winRate}%</p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-muted">Win rate</p>
              </div>
            </div>
            {playedMeta.length > 0 ? (
              <ul className="mt-4 space-y-1.5">
                {playedMeta.slice(0, 5).map((meta) => {
                  const Icon = GAME_ICONS[meta.id];
                  return (
                    <li key={meta.id} className="flex items-center gap-2 rounded-xl border border-line bg-paper/40 px-2.5 py-2">
                      <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", GAME_TONE_TILES[meta.tone])}>
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{meta.name}</span>
                      <span className="text-xs font-bold tabular-nums text-ink">{(progress.best[meta.id] ?? 0).toLocaleString("en-US")}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-muted">Play a round and your best scores will show up here. Scores save to your account.</p>
            )}
          </Card>

          {/* Daily challenge */}
          <Card className="p-5">
            <div className="flex items-center gap-3">
              <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl", GAME_TONE_TILES[dailyMeta.tone])}>
                <DailyIcon className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="section-label">Today's challenge</p>
                <p className="truncate text-sm font-bold text-ink">{dailyMeta.name}</p>
              </div>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-muted">{dailyMeta.description}</p>
            <button type="button" onClick={launchDaily} disabled={!progressReady || launching} className="btn-primary mt-3 w-full">
              <Sparkles className="h-4 w-4" aria-hidden="true" /> Play today's challenge
            </button>
          </Card>

          <div className="rounded-2xl border border-line bg-surface p-4 text-xs leading-relaxed text-muted">
            <p className="inline-flex items-center gap-1.5 font-semibold text-ink"><Zap className="h-3.5 w-3.5 text-warning" aria-hidden="true" /> How XP works</p>
            <p className="mt-1.5">Each game uses the fronts and backs of your cards. The first completed round of each game with a given deck each day earns up to 30 XP. Replays still update your best score.</p>
          </div>
        </aside>
      </div>

      <Modal
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        title="Make the Arcade yours"
        description="Changes save as you go and apply to every game. Sound and confetti are easy to turn off."
        size="lg"
        footer={
          <button type="button" className="btn-primary" onClick={() => setCustomizeOpen(false)}>
            Done
          </button>
        }
      >
        <FunControls />
      </Modal>
    </div>
  );
}
