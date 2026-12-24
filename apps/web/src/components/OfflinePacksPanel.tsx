import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, CloudOff, Download, Layers, ListChecks, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { Button, Card, Pill } from "./ui";
import { cn, formatDate, timeAgo } from "../lib/utils";
import { listOfflinePacks, pendingSyncCount, removeOfflinePack, syncOfflineNow, type OfflinePackMeta } from "../lib/offlineStudy";

/** Lists downloaded decks and quizzes, plus queued offline changes that still need to sync. */
export function OfflinePacksPanel({ className }: { className?: string }) {
  const { toast } = useApp();
  const [packs, setPacks] = useState<OfflinePackMeta[]>([]);
  const [pending, setPending] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [removing, setRemoving] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [nextPacks, nextPending] = await Promise.all([listOfflinePacks(), pendingSyncCount()]);
    setPacks(nextPacks);
    setPending(nextPending);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const onRefresh = () => void refresh();
    const onOnline = () => { setOnline(true); void refresh(); };
    const onOffline = () => setOnline(false);
    window.addEventListener("bb:offline-packs", onRefresh);
    window.addEventListener("bb:queued", onRefresh);
    window.addEventListener("bb:synced", onRefresh);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("bb:offline-packs", onRefresh);
      window.removeEventListener("bb:queued", onRefresh);
      window.removeEventListener("bb:synced", onRefresh);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [refresh]);

  const sync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      if (!navigator.onLine) {
        toast("You are still offline. Changes will sync when the connection returns.", "info");
        return;
      }
      const result = await syncOfflineNow();
      const rejected = result.rejected ?? [];
      if (rejected.length > 0) {
        const first = rejected[0];
        toast(`${rejected.length} offline ${rejected.length === 1 ? "change" : "changes"} could not be saved: ${first.message}`, "danger");
        if (result.synced > 0) toast(`${result.synced} other offline ${result.synced === 1 ? "change" : "changes"} synced.`, "success");
      } else if (result.synced > 0) toast(`${result.synced} offline ${result.synced === 1 ? "change" : "changes"} synced${result.remaining > 0 ? ` · ${result.remaining} still waiting` : ""}.`, "success");
      else toast(result.remaining > 0 ? "Nothing could sync yet. Check your connection and try again." : "Everything is already in sync.", result.remaining > 0 ? "danger" : "info");
    } catch {
      toast("Sync failed. Check your connection and try again.", "danger");
    } finally {
      setSyncing(false);
      void refresh();
    }
  };

  const remove = async (pack: OfflinePackMeta) => {
    setRemoving(pack.key);
    try {
      await removeOfflinePack(pack.key);
      toast(`Removed “${pack.title}” from this device. Your account data is not changed.`, "info");
    } catch {
      toast("Could not remove that offline pack. Try again.", "danger");
    } finally {
      setRemoving(null);
    }
  };

  if (loading) return null;
  if (packs.length === 0 && pending === 0) return null;

  return (
    <Card className={cn("overflow-hidden", className)} aria-labelledby="offline-packs-title">
      <div className="flex flex-col gap-3 border-b border-line bg-paper/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 id="offline-packs-title" className="inline-flex items-center gap-2 text-[15px] font-bold text-ink">
            <Download className="h-4 w-4 text-primary" aria-hidden="true" /> Offline study packs
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Saved on this device. Decks and multiple-choice quizzes work without a network; results sync when you reconnect.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pending > 0 ? (
            <Pill tone={online ? "lemon" : "danger"} icon={<CloudOff className="h-3 w-3" />}>{pending} change{pending === 1 ? "" : "s"} waiting to sync</Pill>
          ) : (
            <Pill tone="success" icon={<CheckCircle2 className="h-3 w-3" />}>All synced</Pill>
          )}
          {pending > 0 && (
            <Button variant="secondary" size="sm" loading={syncing} disabled={!online || syncing} icon={!syncing ? <RefreshCw className="h-3.5 w-3.5" /> : undefined} onClick={() => void sync()}>
              {online ? "Sync now" : "Offline"}
            </Button>
          )}
        </div>
      </div>
      {packs.length > 0 ? (
        <ul className="divide-y divide-line/70">
          {packs.map((pack) => (
            <li key={pack.key} className="flex flex-col gap-2.5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <span className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", pack.kind === "deck" ? "bg-primary/10 text-primary" : "bg-coral/15 text-coral")}>
                  {pack.kind === "deck" ? <Layers className="h-4 w-4" aria-hidden="true" /> : <ListChecks className="h-4 w-4" aria-hidden="true" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-ink">{pack.title}</p>
                  <p className="mt-0.5 text-[11px] text-muted">{pack.kind === "deck" ? "Deck" : "Quiz"} · {pack.subtitle} · saved {timeAgo(pack.savedAt)}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Link to={pack.kind === "deck" ? `/flashcards/${pack.id}/study?cram=1` : `/quizzes/${pack.id}`} className="btn-secondary btn-sm">
                  Open <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={() => void remove(pack)}
                  disabled={removing === pack.key}
                  className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger disabled:opacity-50"
                  aria-label={`Remove ${pack.title} from this device`}
                  title={`Saved ${formatDate(pack.savedAt)}`}
                >
                  {removing === pack.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 py-4 text-xs text-muted">No study packs are saved on this device yet.</p>
      )}
    </Card>
  );
}
