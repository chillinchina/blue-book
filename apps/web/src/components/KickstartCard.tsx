import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, BookOpen, Check, Home, ListChecks, Shuffle, Sparkles, Users } from "lucide-react";
import { buildKickstartFocus, KICKSTART_KIND_LABEL, pickKickstart, type KickstartKind } from "../lib/kickstart";
import { dateKeyLocal } from "../lib/collegeTools";
import { useNow } from "../lib/hooks";
import { Button } from "./ui";
import { cn } from "../lib/utils";
import { useApp } from "../context/AppContext";

type SavedState = { done: boolean; offset: number };

const KIND_ICON: Record<KickstartKind, React.ComponentType<{ className?: string }>> = {
  study: BookOpen,
  home: Home,
  wellbeing: Sparkles,
  admin: ListChecks,
  social: Users,
};

function readSaved(storageKey: string): SavedState {
  try {
    if (typeof window === "undefined") return { done: false, offset: 0 };
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return { done: false, offset: 0 };
    const parsed = JSON.parse(raw) as Partial<SavedState>;
    return { done: Boolean(parsed.done), offset: Math.max(0, Math.floor(Number(parsed.offset) || 0)) };
  } catch {
    return { done: false, offset: 0 };
  }
}

/**
 * The first thing on Home: one small, doable prompt for today.
 * The main prompt rotates everyday college-life ideas such as "Clean your room
 * for 10 minutes" and "Study for your test for 25 minutes". A near deadline or
 * due cards appear as focus links beside it, without hiding the life prompt.
 */
export function KickstartCard({
  userId, dueCards, nextDeadline,
}: {
  userId?: string;
  dueCards: number;
  nextDeadline: { title: string; startAt: string; type?: string } | null;
}) {
  const navigate = useNavigate();
  const { toast } = useApp();
  // Refresh once a minute so a tab left open across midnight moves to the new day.
  const now = useNow(60_000);
  const todayKey = dateKeyLocal(now);
  const storageKey = `bb_kickstart_v1_${userId ?? "guest"}_${todayKey}`;

  const [saved, setSaved] = useState<SavedState>(() => readSaved(storageKey));
  useEffect(() => {
    setSaved(readSaved(storageKey));
  }, [storageKey]);

  const persist = (next: SavedState) => {
    setSaved(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // The prompt still works if storage is blocked; it just will not remember "done" for today.
    }
  };

  const idea = useMemo(
    () => pickKickstart({ now, offset: saved.offset }),
    [todayKey, saved.offset],
  );
  const focus = useMemo(
    () => buildKickstartFocus({ now, dueCards, nextDeadline }),
    [todayKey, dueCards, nextDeadline],
  );
  const Icon = saved.done ? Check : KIND_ICON[idea.kind] ?? Sparkles;

  const nextIdea = () => persist({ done: false, offset: saved.offset + 1 });
  const markDone = () => {
    persist({ done: true, offset: saved.offset });
    toast("Marked done for today. That counts.", "success");
  };

  return (
    <section className="card-lemon mb-6 p-5 sm:p-6" aria-labelledby="kickstart-title">
      <div className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full border-[20px] border-[#12151f]/10" aria-hidden="true" />
      <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[#12151f]", saved.done ? "bg-[#12151f] text-[#ffe45c]" : "bg-[#fbf8f0] text-[#12151f]")}>
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#12151f]/60">
              {saved.done ? "Start here · Done for today" : `Start here · ${KICKSTART_KIND_LABEL[idea.kind]} · about ${idea.minutes} min`}
            </p>
            <h2 id="kickstart-title" className="mt-1 font-display text-3xl leading-[1.05] text-[#12151f] sm:text-4xl">
              {idea.title}
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#12151f]/75">
              {saved.done
                ? "Nice. That is one thing off your mind today. Pick another small thing if you have five minutes."
                : idea.detail}
            </p>
          </div>
        </div>
        <div className="relative z-10 flex shrink-0 flex-wrap gap-2">
          {!saved.done && (
            <Button variant="ink" onClick={() => navigate(idea.path)}>
              {idea.cta} <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
          {!saved.done && (
            <button type="button" onClick={markDone} className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#12151f] bg-[#fbf8f0]/70 px-3.5 py-2.5 text-sm font-bold text-[#12151f] transition hover:bg-[#fbf8f0]">
              <Check className="h-4 w-4" aria-hidden="true" /> Done
            </button>
          )}
          <button type="button" onClick={nextIdea} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#12151f]/70 transition hover:bg-[#12151f]/10 hover:text-[#12151f]">
            <Shuffle className="h-4 w-4" aria-hidden="true" /> Another idea
          </button>
        </div>
      </div>
      {focus.length > 0 && (
        <div className="relative z-10 mt-4 flex flex-wrap items-center gap-2 border-t border-[#12151f]/15 pt-3.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#12151f]/60">Also on your plate</span>
          {focus.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.path)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#12151f]/20 bg-[#fbf8f0]/75 px-3 py-1.5 text-xs font-bold text-[#12151f] transition hover:bg-[#fbf8f0]"
            >
              {item.title} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
