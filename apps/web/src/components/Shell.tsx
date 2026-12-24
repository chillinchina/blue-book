import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Bell, ChevronRight, Flame, LogOut, Search, Settings, Sparkles, Utensils, WifiOff, X, Zap, Layers, Home, MoreHorizontal, Check, Inbox, Camera,
} from "lucide-react";
import { NAV_SECTIONS, ALL_NAV_ITEMS } from "./nav";
import { Wordmark, LogoMark } from "./Logo";
import { useApp } from "../context/AppContext";
import { useApi, useDebouncedValue, useDocumentTitle, useOnline } from "../lib/hooks";
import { api } from "../lib/api";
import { avatarById, stageById } from "../lib/arcade";
import { cn, providerDisplayName, timeAgo } from "../lib/utils";
import { Button, Modal } from "./ui";

interface NotificationItem {
  id: string;
  title: string;
  body: string;
  kind: string;
  readAt: string | null;
  createdAt: string;
}

export function Shell() {
  const { profile, gamification, provider, settings, logout, toast, refreshGamification } = useApp();
  const location = useLocation();
  const online = useOnline();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);

  // Global keyboard shortcut for the command palette.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Close the mobile/desktop overlays on navigation and scroll to the top.
  useEffect(() => {
    setPaletteOpen(false);
    setBellOpen(false);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [location.pathname]);

  useEffect(() => {
    refreshGamification();
  }, [location.pathname, refreshGamification]);

  const displayName = profile.displayName || "Student";
  const level = gamification.level;
  const playerAvatar = avatarById(settings.fun?.avatar);

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[268px_minmax(0,1fr)]">
      <a href="#main" className="sr-only z-[100] rounded-lg bg-primary px-4 py-2 text-white focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to main content
      </a>

      {/* ------------------------------ Sidebar ------------------------------ */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface/85 backdrop-blur-xl lg:flex" aria-label="Main navigation">
        <div className="flex items-center justify-between px-5 pb-3 pt-5">
          <Link to="/" aria-label="Blue Book home" className="rounded-xl">
            <Wordmark />
          </Link>
        </div>
        <div className="px-4 pb-3">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex w-full items-center gap-2.5 rounded-xl border border-line bg-paper/70 px-3 py-2.5 text-left text-[13px] text-muted transition hover:border-primary/40 hover:bg-paper"
            aria-label="Search notes and pages (Command or Control K)"
          >
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">Search or jump to…</span>
            <span className="kbd">⌘K</span>
          </button>
        </div>
        <nav className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {NAV_SECTIONS.map((section) => (
            <div key={section.label} className="mb-4">
              <p className="section-label mb-1.5 px-3">{section.label}</p>
              <div className="space-y-0.5">
                {section.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => cn("nav-link", isActive && "nav-link-active")}
                  >
                    <item.icon className="h-[17px] w-[17px] shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="border-t border-line p-3">
          {settings.ai.showProvider && (
            <Link to="/settings" className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-dashed border-line bg-paper/60 px-3 py-2 text-[11px] font-semibold text-muted transition hover:border-primary/40" title="Change AI provider in Settings">
              <span className="inline-flex items-center gap-1.5">
                <span className={cn("h-1.5 w-1.5 rounded-full", provider.mock || provider.available === false ? "bg-warning" : "bg-success")} />
                {provider.mock ? "Mock AI — no key needed" : provider.available === false ? `${providerDisplayName(provider.name)} · not configured` : `${providerDisplayName(provider.name)} · ${provider.model}`}
              </span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          )}
          <div className="flex items-center gap-2">
            <Link to="/settings" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1.5 transition hover:bg-ink/[0.05]" aria-label="Open profile and settings">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-base" role="img" aria-label={`${playerAvatar.label} avatar`}>{playerAvatar.emoji}</span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-semibold text-ink">{displayName}</span>
                <span className="block truncate text-[11px] text-muted">Level {level.level} · {level.title}</span>
              </span>
            </Link>
            <Link to="/settings" className="btn-icon h-9 w-9" aria-label="Settings">
              <Settings className="h-4 w-4" />
            </Link>
            <button
              type="button"
              className="btn-icon h-9 w-9"
              aria-label="Sign out"
              onClick={async () => {
                await logout();
                toast("Signed out. Your offline copy was cleared from this device.", "info");
              }}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* ------------------------------ Main -------------------------------- */}
      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="safe-top sticky top-0 z-40 border-b border-line bg-paper/85 backdrop-blur-xl no-print">
          <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6 lg:h-16 lg:px-8">
            <div className="flex items-center gap-2 lg:hidden">
              <Link to="/" aria-label="Blue Book home" className="rounded-xl">
                <Wordmark compact />
              </Link>
            </div>
            <div className="hidden min-w-0 flex-1 items-center gap-2 lg:flex">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="group flex w-full max-w-sm items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-left text-[13px] text-muted transition hover:border-primary/40"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                <span className="flex-1 truncate">Search your notes or jump to a tool…</span>
                <span className="kbd">⌘K</span>
              </button>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-xs font-bold text-ink" title={`${gamification.streak}-day study streak. Rest days never break it.`}>
                <Flame className="h-3.5 w-3.5 text-coral" aria-hidden="true" />
                {gamification.streak}
                <span className="hidden font-medium text-muted sm:inline">day{gamification.streak === 1 ? "" : "s"}</span>
              </span>
              <span className="hidden items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-xs font-bold text-ink sm:inline-flex" title={`${gamification.xp} XP · Level ${level.level}`}>
                <Zap className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
                {gamification.xp} XP
              </span>
              <Link to="/capture" className="btn-icon h-9 w-9 sm:h-10 sm:w-10" aria-label="Quick capture" title="Quick capture a link or note">
                <Camera className="h-[18px] w-[18px]" aria-hidden="true" />
              </Link>
              <button type="button" className="btn-icon relative h-9 w-9 sm:h-10 sm:w-10" aria-label="Open notifications" onClick={() => setBellOpen(true)}>
                <Bell className="h-[18px] w-[18px]" />
                <NotificationDot />
              </button>
              <Link to="/settings" className="hidden h-9 w-9 items-center justify-center rounded-full bg-primary text-base sm:flex lg:hidden" aria-label="Profile and settings">
                <span aria-hidden="true">{playerAvatar.emoji}</span>
              </Link>
            </div>
          </div>
          {!online && (
            <div className="flex items-center justify-center gap-2 bg-[#12151f] px-4 py-2 text-center text-xs font-medium text-[#f4f1ea]" role="status">
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#ffe45c]" aria-hidden="true" />
              You’re offline. Saved notes and cards still work. Your edits sync when you reconnect.
            </div>
          )}
        </header>

        <main id="main" className="mx-auto w-full min-w-0 max-w-[1320px] flex-1 px-4 pb-28 pt-5 sm:px-6 sm:pt-7 lg:px-8 lg:pb-12">
          <Suspense fallback={<div className="space-y-4" role="status" aria-label="Loading page"><div className="skeleton h-8 w-56" /><div className="skeleton h-4 w-80 max-w-full" /><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-44 w-full rounded-2xl" />)}</div></div>}><Outlet /></Suspense>
        </main>
      </div>

      {/* --------------------------- Mobile bottom nav ----------------------- */}
      <nav className="fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface/95 backdrop-blur-xl no-print lg:hidden" aria-label="Primary">
        <div className="safe-bottom mx-auto grid h-[62px] max-w-lg grid-cols-5 items-center px-2">
          <MobileTab to="/" label="Home" icon={Home} end />
          <MobileTab to="/flashcards" label="Cards" icon={Layers} />
          <Link to="/ai" className="-mt-6 flex flex-col items-center gap-1" aria-label="AI buddy">
            <span className={cn("flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-paper shadow-lift transition", location.pathname.startsWith("/ai") ? "bg-lemon text-[#12151f]" : "bg-primary text-primary-ink")}>
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className={cn("text-[10px] font-semibold", location.pathname.startsWith("/ai") ? "text-ink" : "text-muted")}>AI</span>
          </Link>
          <MobileTab to="/food" label="Food" icon={Utensils} />
          <MobileTab to="/more" label="More" icon={MoreHorizontal} />
        </div>
      </nav>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <NotificationsModal open={bellOpen} onClose={() => setBellOpen(false)} />
    </div>
  );
}

function MobileTab({ to, label, icon: Icon, end }: { to: string; label: string; icon: React.ComponentType<{ className?: string }>; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => cn("relative flex h-full flex-col items-center justify-center gap-1 text-[10px] font-semibold transition", isActive ? "text-primary" : "text-muted")}>
      {({ isActive }) => (
        <>
          <Icon className="h-[19px] w-[19px]" aria-hidden="true" />
          <span>{label}</span>
          {isActive && <span className="absolute bottom-1 h-1 w-5 rounded-full bg-primary" aria-hidden="true" />}
        </>
      )}
    </NavLink>
  );
}

function NotificationDot() {
  const { data } = useApi<{ unread: number }>("/api/notifications");
  if (!data?.unread) return null;
  return <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-coral px-1 text-[9px] font-bold text-[#12151f]" aria-label={`${data.unread} unread notifications`}>{data.unread > 9 ? "9+" : data.unread}</span>;
}

/* --------------------------- Command palette ------------------------- */

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 200);
  const { data: notesData } = useApi<{ notes: { id: string; title: string; excerpt: string; updatedAt: string }[] }>(open && debounced.trim().length > 0 ? `/api/notes?q=${encodeURIComponent(debounced.trim())}` : null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  const pages = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_NAV_ITEMS.slice(0, 8);
    return ALL_NAV_ITEMS.filter((item) => `${item.label} ${item.description ?? ""}`.toLowerCase().includes(q)).slice(0, 8);
  }, [query]);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  return (
    <Modal open={open} onClose={onClose} title="Search or jump to" description="Find a page or a note. Press Esc to close." size="md">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Try “mitosis”, “grades”, “meal plan”…"
          className="input pl-9"
          aria-label="Search pages and notes"
          data-autofocus
          onKeyDown={(event) => {
            if (event.key === "Enter" && pages[0]) {
              event.preventDefault();
              go(pages[0].to);
            }
          }}
        />
      </div>
      {notesData?.notes && notesData.notes.length > 0 && (
        <div className="mt-5">
          <p className="section-label mb-2">Notes</p>
          <div className="space-y-1">
            {notesData.notes.slice(0, 5).map((note) => (
              <button key={note.id} type="button" onClick={() => go(`/notes/${note.id}`)} className="menu-item items-start">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{note.title}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">{note.excerpt || "Empty note"}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="mt-5">
        <p className="section-label mb-2">Pages</p>
        {pages.length === 0 && query.trim() && !notesData?.notes?.length ? (
          <div className="rounded-xl bg-paper px-4 py-5 text-sm text-muted">
            Nothing matched “{query}”. Try a different word, or{" "}
            <button type="button" className="link" onClick={() => go(`/notes?ask=${encodeURIComponent(query.trim())}`)}>
              ask your notes
            </button>
            .
          </div>
        ) : (
          <div className="space-y-0.5">
            {pages.map((item) => (
              <button key={item.to} type="button" onClick={() => go(item.to)} className="menu-item">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-paper text-ink">
                  <item.icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{item.label}</span>
                  {item.description && <span className="block truncate text-xs text-muted">{item.description}</span>}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {query.trim() && (
        <button type="button" onClick={() => go(`/notes?ask=${encodeURIComponent(query.trim())}`)} className="mt-4 flex w-full items-center justify-between gap-2 rounded-xl border border-primary/20 bg-primary/[0.06] px-4 py-3 text-left text-sm font-semibold text-primary transition hover:bg-primary/10">
          <span className="inline-flex items-center gap-2">
            <Sparkles className="h-4 w-4" aria-hidden="true" /> Ask your notes: “{query.trim()}”
          </span>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </Modal>
  );
}

/* -------------------------- Notifications --------------------------- */

function NotificationsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, loading, reload } = useApi<{ notifications: NotificationItem[]; unread: number }>(open ? "/api/notifications" : null, [open], { cache: false });
  const { settings, toast } = useApp();
  const [busyId, setBusyId] = useState<string | null>(null);

  const markRead = async (item: NotificationItem) => {
    if (item.readAt) return;
    setBusyId(item.id);
    try {
      await api(`/api/notifications/${item.id}/read`, { method: "PATCH" });
      reload();
      window.dispatchEvent(new Event("bb:notifications"));
    } catch {
      // ignore
    } finally {
      setBusyId(null);
    }
  };

  const markAll = async () => {
    try {
      await api("/api/notifications/read-all", { method: "POST" });
      reload();
      window.dispatchEvent(new Event("bb:notifications"));
      toast("All caught up.", "success");
    } catch {
      toast("Could not mark notifications as read.", "danger");
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Notifications"
      description={settings.notifications.quietHours.enabled ? `Quiet hours are on from ${settings.notifications.quietHours.start} to ${settings.notifications.quietHours.end}. Reminders wait until morning.` : "Quiet hours are off. You can change this in Settings."}
      size="md"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Link to="/settings" className="text-xs font-semibold text-primary underline underline-offset-2" onClick={onClose}>
            Notification settings
          </Link>
          <Button variant="secondary" size="sm" onClick={markAll} disabled={!data?.unread}>
            Mark all read
          </Button>
        </div>
      }
    >
      {loading && <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 w-full" />)}</div>}
      {!loading && data && data.notifications.length === 0 && (
        <div className="flex flex-col items-center py-8 text-center">
          <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-paper text-muted"><Inbox className="h-5 w-5" /></span>
          <p className="font-semibold">No notifications yet</p>
          <p className="mt-1 max-w-xs text-sm text-muted">Reminders about due cards, lectures ready, and deadlines will show up here.</p>
        </div>
      )}
      <div className="space-y-2">
        {data?.notifications.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => markRead(item)}
            disabled={busyId === item.id}
            className={cn("flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition hover:bg-paper", item.readAt ? "border-transparent bg-transparent" : "border-primary/15 bg-primary/[0.045]")}
          >
            <span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full", item.readAt ? "bg-ink/[0.06] text-muted" : "bg-primary/10 text-primary")}>
              {item.readAt ? <Check className="h-4 w-4" /> : <Bell className="h-3.5 w-3.5" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-start justify-between gap-2">
                <span className={cn("text-sm", item.readAt ? "font-medium text-muted" : "font-semibold text-ink")}>{item.title}</span>
                <span className="shrink-0 text-[10px] font-medium text-faint">{timeAgo(item.createdAt)}</span>
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted">{item.body}</span>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

/* ------------------------------- More -------------------------------- */

export function MorePage() {
  useDocumentTitle("More");
  const { profile, gamification, logout, settings, provider } = useApp();
  const navigate = useNavigate();
  const displayName = profile.displayName || "Student";
  const playerAvatar = avatarById(settings.fun?.avatar);
  const playerStage = stageById(settings.fun?.stage);
  return (
    <div>
      <div className="card-ink mb-6 p-6">
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#ffe45c] text-3xl" role="img" aria-label={`${playerAvatar.label} avatar`}>{playerAvatar.emoji}</span>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#ffe45c]">All tools</p>
            <h1 className="font-display text-4xl leading-none">{displayName}</h1>
            <p className="mt-1 text-sm text-white/65">Level {gamification.level.level} · {gamification.level.title} · {gamification.xp} XP</p>
          </div>
        </div>
        <p className="mt-5 max-w-lg text-sm leading-relaxed text-white/75">
          Notes, cards, lectures, exam prep, habits, to-dos, money, sleep, wellness, and campus life. Plus daily life, study labs, the campus board, the career toolkit, the toolbox, and the Arcade: ten games built from your flashcards. Pick a tool below.
        </p>
      </div>
      {NAV_SECTIONS.filter((section) => section.label !== "Overview").map((section) => (
        <section key={section.label} className="mb-7">
          <h2 className="section-label mb-3">{section.label}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {section.items.map((item) => (
              <Link key={item.to} to={item.to} className="card group flex flex-col gap-3 p-4 transition hover:-translate-y-0.5 hover:border-primary/35">
                <span className="icon-tile transition group-hover:bg-primary group-hover:text-primary-ink">
                  <item.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span>
                  <span className="block text-sm font-bold text-ink">{item.label}</span>
                  {item.description && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{item.description}</span>}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}
      <section className="card p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-bold">Account & app</p>
            <p className="mt-0.5 text-xs text-muted">
              {provider.mock ? "Mock AI is on — no keys needed." : provider.available === false ? "AI provider is not configured on the server." : `Live AI: ${provider.model}`} {settings.ai.integrityMode ? "Integrity mode is on." : "Integrity mode is off."}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => navigate("/settings")} icon={<Settings className="h-4 w-4" />}>Settings</Button>
            <Button variant="ghost" onClick={async () => { await logout(); navigate("/"); }} icon={<LogOut className="h-4 w-4" />}>Sign out</Button>
          </div>
        </div>
      </section>
    </div>
  );
}

/** Branded full-screen loading state used while the session is restored. */
export function AppSplash() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-paper px-6 text-center">
      <LogoMark className="h-16 w-16 animate-bounce-soft" />
      <div>
        <p className="font-display text-4xl text-ink">Blue Book</p>
        <p className="mt-1 text-sm text-muted">Opening your notebook…</p>
      </div>
    </div>
  );
}

export { X };
