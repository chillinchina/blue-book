import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage, getToken, isCrisisError, setToken, syncOutbox, type CrisisBlock } from "../lib/api";
import { clearOfflineData } from "../lib/offline";
import { Markdown } from "../components/Markdown";
import { setLiveTtsEnabled } from "../lib/utils";
import { DEFAULT_ARCADE_SETTINGS, type ArcadeSettings } from "../lib/arcade";

/* ------------------------------ Types ------------------------------- */

export interface UserProfile {
  displayName: string;
  major: string;
  year: string;
  school: string;
  goals: string[];
  interests: string[];
  classes: { id: string; name: string; code?: string; color?: string }[];
  trustedContact?: { name: string; phone: string };
  priorGpa?: number;
  priorCredits?: number;
  timezone?: string;
}

export interface UserSettings {
  theme: "light" | "dark" | "system";
  accent: string;
  fontScale: number;
  dyslexicFont: boolean;
  colorBlindPalette: boolean;
  reduceMotion: boolean;
  ai: {
    context: { notes: boolean; calendar: boolean; classes: boolean; goals: boolean; memories: boolean };
    memoryEnabled: boolean;
    integrityMode: boolean;
    showProvider: boolean;
  };
  notifications: {
    quietHours: { enabled: boolean; start: string; end: string };
    modules: Record<string, boolean>;
    browserEnabled: boolean;
  };
  privacy: { shareAnonymousUsage: boolean };
  fun: ArcadeSettings;
}

export interface Badge {
  id: string;
  name: string;
  description: string;
  earned: boolean;
  progress: number;
}

export interface Gamification {
  xp: number;
  level: { level: number; title: string; current: number; next: number; progress: number };
  streak: number;
  freezes: string[];
  freezesAvailable: number;
  badges: Badge[];
  totals: { cardsReviewed: number; notes: number; quizzes: number; lectures: number; focusSessions: number };
  chart: { day: string; xp: number }[];
  xpForNextLevel: number;
}

export interface ProviderInfo {
  name: string;
  model: string;
  mock: boolean;
  supportsPhonemes?: boolean;
  available?: boolean;
  error?: string | null;
  pool?: { chatModels: number; visionModels: number; gateways: number };
}

export interface MeResponse {
  user: { id: string; email: string | null; isGuest: boolean; emailVerified?: boolean; createdAt: string };
  profile: UserProfile;
  settings: UserSettings;
  gamification: Gamification;
  pendingDeletion: { requestedAt: string; dueAt: string } | null;
  provider: ProviderInfo;
  token?: string;
}

export const FALLBACK_PROFILE: UserProfile = {
  displayName: "",
  major: "",
  year: "",
  school: "",
  goals: [],
  interests: [],
  classes: [],
};

export const FALLBACK_SETTINGS: UserSettings = {
  theme: "light",
  accent: "#1f4bff",
  fontScale: 1,
  dyslexicFont: false,
  colorBlindPalette: false,
  reduceMotion: false,
  ai: {
    context: { notes: true, calendar: true, classes: true, goals: true, memories: true },
    memoryEnabled: true,
    integrityMode: true,
    showProvider: true,
  },
  notifications: {
    quietHours: { enabled: true, start: "23:00", end: "07:30" },
    modules: { study: true, calendar: true, food: false, wellbeing: true, career: true, campus: true },
    browserEnabled: false,
  },
  privacy: { shareAnonymousUsage: false },
  fun: { ...DEFAULT_ARCADE_SETTINGS },
};

const FALLBACK_GAMIFICATION: Gamification = {
  xp: 0,
  level: { level: 1, title: "Fresh page", current: 0, next: 150, progress: 0 },
  streak: 0,
  freezes: [],
  freezesAvailable: 2,
  badges: [],
  totals: { cardsReviewed: 0, notes: 0, quizzes: 0, lectures: 0, focusSessions: 0 },
  chart: [],
  xpForNextLevel: 150,
};

type Status = "loading" | "anon" | "authed";

interface Toast {
  id: number;
  message: string;
  tone: "default" | "success" | "danger" | "info";
}

interface AppContextValue {
  status: Status;
  user: MeResponse["user"] | null;
  profile: UserProfile;
  settings: UserSettings;
  gamification: Gamification;
  provider: ProviderInfo;
  pendingDeletion: MeResponse["pendingDeletion"];
  resolvedTheme: "light" | "dark";
  refreshMe: () => Promise<void>;
  refreshGamification: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { email: string; password: string; displayName?: string; withSample?: boolean }) => Promise<{ devVerifyLink?: string }>;
  continueAsGuest: () => Promise<void>;
  logout: () => Promise<void>;
  patchProfile: (patch: Partial<UserProfile>) => Promise<void>;
  patchSettings: (patch: DeepPartial<UserSettings>) => Promise<void>;
  toast: (message: string, tone?: Toast["tone"]) => void;
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

const AppContext = createContext<AppContextValue | null>(null);

/* --------------------------- Small helpers -------------------------- */

function deepMerge<T extends Record<string, unknown>>(base: T, patch: DeepPartial<T> | Record<string, unknown>): T {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const current = out[key];
    if (value && typeof value === "object" && !Array.isArray(value) && current && typeof current === "object" && !Array.isArray(current)) {
      out[key] = deepMerge(current as Record<string, unknown>, value as Record<string, unknown>);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out as T;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1] ?? "1f4bff";
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function luminance([r, g, b]: [number, number, number]): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/* ------------------------------ Provider ---------------------------- */

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<MeResponse["user"] | null>(null);
  const [profile, setProfile] = useState<UserProfile>(FALLBACK_PROFILE);
  const [settings, setSettings] = useState<UserSettings>(FALLBACK_SETTINGS);
  const [gamification, setGamification] = useState<Gamification>(FALLBACK_GAMIFICATION);
  const [provider, setProvider] = useState<ProviderInfo>({ name: "mock", model: "bluebook-mock-v1", mock: true });
  const [pendingDeletion, setPendingDeletion] = useState<MeResponse["pendingDeletion"]>(null);
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">("light");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [crisis, setCrisis] = useState<CrisisBlock | null>(null);
  const toastId = useRef(0);

  const applyMe = useCallback((payload: MeResponse, token?: string) => {
    if (token) setToken(token);
    setUser(payload.user);
    setProfile({ ...FALLBACK_PROFILE, ...payload.profile });
    setSettings(deepMerge(FALLBACK_SETTINGS as unknown as Record<string, unknown>, payload.settings as unknown as Record<string, unknown>) as unknown as UserSettings);
    setGamification(payload.gamification ?? FALLBACK_GAMIFICATION);
    setProvider(payload.provider ?? { name: "mock", model: "bluebook-mock-v1", mock: true });
    setPendingDeletion(payload.pendingDeletion ?? null);
    setStatus("authed");
  }, []);

  // Read-aloud uses the live provider's TTS route only when a real provider is configured and available.
  const liveTts = provider.mock === false && provider.available !== false;
  useEffect(() => {
    setLiveTtsEnabled(liveTts);
  }, [liveTts]);

  const refreshMe = useCallback(async () => {
    if (!getToken()) {
      setStatus("anon");
      return;
    }
    try {
      const payload = await api<MeResponse>("/api/auth/me", { cache: false, queue: false });
      applyMe(payload);
    } catch (error) {
      if (getToken()) {
        // Keep the session on transient network errors; the offline cache still works.
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          const cached = window.localStorage.getItem("bb_me_cache");
          if (cached) {
            try {
              applyMe(JSON.parse(cached) as MeResponse);
              return;
            } catch {
              // ignore corrupt cache
            }
          }
        }
        setStatus("anon");
      }
      void error;
    }
  }, [applyMe]);

  // Initial session restore.
  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  // Persist the last account payload for offline starts.
  useEffect(() => {
    if (status === "authed" && user) {
      try {
        window.localStorage.setItem("bb_me_cache", JSON.stringify({ user, profile, settings, gamification, provider, pendingDeletion }));
      } catch {
        // ignore quota errors
      }
    }
  }, [status, user, profile, settings, gamification, provider, pendingDeletion]);

  const toast = useCallback((message: string, tone: Toast["tone"] = "default") => {
    toastId.current += 1;
    const id = toastId.current;
    setToasts((current) => [...current.slice(-3), { id, message, tone }]);
    window.setTimeout(() => setToasts((current) => current.filter((item) => item.id !== id)), 3800);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const payload = await api<MeResponse>("/api/auth/login", { method: "POST", body: { email, password }, queue: false, cache: false });
    applyMe(payload, payload.token);
  }, [applyMe]);

  const register = useCallback(async (input: { email: string; password: string; displayName?: string; withSample?: boolean }) => {
    const payload = await api<MeResponse & { devVerifyLink?: string }>("/api/auth/register", { method: "POST", body: input, queue: false, cache: false });
    applyMe(payload, payload.token);
    return payload.devVerifyLink ? { devVerifyLink: payload.devVerifyLink } : {};
  }, [applyMe]);

  const continueAsGuest = useCallback(async () => {
    const payload = await api<MeResponse>("/api/auth/guest", { method: "POST", body: { withSample: true }, queue: false, cache: false });
    applyMe(payload, payload.token);
  }, [applyMe]);

  const logout = useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST", queue: false, cache: false });
    } catch {
      // Signing out locally is what matters.
    }
    setToken(null);
    await clearOfflineData();
    try {
      window.localStorage.removeItem("bb_me_cache");
    } catch {
      // ignore
    }
    setUser(null);
    setProfile(FALLBACK_PROFILE);
    setSettings(FALLBACK_SETTINGS);
    setGamification(FALLBACK_GAMIFICATION);
    setPendingDeletion(null);
    setStatus("anon");
  }, []);

  const patchProfile = useCallback(async (patch: Partial<UserProfile>) => {
    const previous = profile;
    setProfile((current) => ({ ...current, ...patch }));
    try {
      const result = await api<{ profile: UserProfile }>("/api/settings/profile", { method: "PATCH", body: patch, queue: false });
      setProfile({ ...FALLBACK_PROFILE, ...result.profile });
    } catch (error) {
      setProfile(previous);
      throw error;
    }
  }, [profile]);

  const patchSettings = useCallback(async (patch: DeepPartial<UserSettings>) => {
    const previous = settings;
    const optimistic = deepMerge(settings as unknown as Record<string, unknown>, patch as Record<string, unknown>) as unknown as UserSettings;
    setSettings(optimistic);
    try {
      const result = await api<{ settings: UserSettings }>("/api/settings/settings", { method: "PATCH", body: patch, queue: false });
      setSettings(deepMerge(FALLBACK_SETTINGS as unknown as Record<string, unknown>, result.settings as unknown as Record<string, unknown>) as unknown as UserSettings);
    } catch (error) {
      setSettings(previous);
      throw error;
    }
  }, [settings]);

  const refreshGamification = useCallback(async () => {
    if (!getToken()) return;
    try {
      const result = await api<{ gamification: Gamification }>("/api/gamification", { cache: false, queue: false });
      if (result.gamification) setGamification(result.gamification);
    } catch {
      // quiet: XP refresh should never interrupt studying
    }
  }, []);

  /* ---------------------------- Theme ------------------------------ */

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const theme = settings.theme === "system" ? (media.matches ? "dark" : "light") : settings.theme;
      setResolvedTheme(theme);
      const root = document.documentElement;
      root.dataset.theme = theme;
      root.dataset.dyslexic = String(Boolean(settings.dyslexicFont));
      root.dataset.cb = String(Boolean(settings.colorBlindPalette));
      root.dataset.reduceMotion = String(Boolean(settings.reduceMotion));
      root.style.fontSize = `${Math.round(16 * (settings.fontScale || 1) * 100) / 100}px`;
      // The default blue gets a lighter companion in dark mode so text contrast stays strong.
      const accent = theme === "dark" && settings.accent.toLowerCase() === "#1f4bff" ? "#7c96ff" : settings.accent;
      const rgb = hexToRgb(accent);
      root.style.setProperty("--primary", rgb.join(" "));
      root.style.setProperty("--primary-ink", luminance(rgb) > 0.48 ? "12 16 28" : "255 255 255");
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", theme === "dark" ? "#0a0d14" : accent);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [settings]);

  /* --------------------- Safety + auth events ---------------------- */

  useEffect(() => {
    const onCrisis = (event: Event) => setCrisis((event as CustomEvent<CrisisBlock>).detail);
    const onUnauthorized = () => {
      setUser(null);
      setStatus("anon");
    };
    window.addEventListener("bb:crisis", onCrisis);
    window.addEventListener("bb:unauthorized", onUnauthorized);
    return () => {
      window.removeEventListener("bb:crisis", onCrisis);
      window.removeEventListener("bb:unauthorized", onUnauthorized);
    };
  }, []);

  // Check for an unresolved safety check-in at startup / after sign-in.
  useEffect(() => {
    if (status !== "authed" || !user) return;
    let active = true;
    api<({ active: boolean } & Partial<CrisisBlock>)>("/api/ai/safety/state", { cache: false, queue: false })
      .then((state) => {
        if (active && state.active && state.blocked) setCrisis(state as CrisisBlock);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [status, user]);

  // Replay offline edits when the connection returns.
  useEffect(() => {
    if (status !== "authed") return;
    let cancelled = false;
    const run = async () => {
      const result = await syncOutbox();
      if (cancelled) return;
      if (result.rejected.length > 0) {
        const first = result.rejected[0];
        toast(`${result.rejected.length} offline ${result.rejected.length === 1 ? "change" : "changes"} could not be saved: ${first.message}`, "danger");
      }
      if (result.synced > 0) {
        toast(`${result.synced} offline ${result.synced === 1 ? "change" : "changes"} synced.`, "success");
        refreshGamification();
      }
    };
    window.addEventListener("online", run);
    const timer = window.setTimeout(run, 800);
    return () => {
      cancelled = true;
      window.removeEventListener("online", run);
      window.clearTimeout(timer);
    };
  }, [status, toast, refreshGamification]);

  const value = useMemo<AppContextValue>(
    () => ({
      status, user, profile, settings, gamification, provider, pendingDeletion, resolvedTheme,
      refreshMe, refreshGamification, login, register, continueAsGuest, logout, patchProfile, patchSettings, toast,
    }),
    [status, user, profile, settings, gamification, provider, pendingDeletion, resolvedTheme, refreshMe, refreshGamification, login, register, continueAsGuest, logout, patchProfile, patchSettings, toast],
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <SafetyGate crisis={crisis} setCrisis={setCrisis} />
      <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[130] flex flex-col items-center gap-2 px-4 sm:bottom-6" aria-live="polite" aria-atomic="false">
        {toasts.map((item) => (
          <div
            key={item.id}
            role="status"
            className={`pointer-events-auto flex max-w-md animate-fade-up items-start gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-lift ${
              item.tone === "success"
                ? "border-success/30 bg-surface text-ink"
                : item.tone === "danger"
                  ? "border-danger/30 bg-surface text-ink"
                  : item.tone === "info"
                    ? "border-primary/25 bg-surface text-ink"
                    : "border-transparent bg-ink text-paper"
            }`}
          >
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.tone === "success" ? "bg-success" : item.tone === "danger" ? "bg-danger" : item.tone === "info" ? "bg-primary" : "bg-lemon"}`} />
            <span>{item.message}</span>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

/* ----------------------------- Safety gate -------------------------- */

function SafetyGate({ crisis, setCrisis }: { crisis: CrisisBlock | null; setCrisis: (block: CrisisBlock | null) => void }) {
  const [urgent, setUrgent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (crisis) setUrgent(false);
  }, [crisis]);

  if (!crisis) return null;
  const trusted = crisis.trustedContact;

  const confirmSafe = async () => {
    setBusy(true);
    try {
      await api("/api/ai/safety/ack", { method: "POST", body: { safe: true }, queue: false, cache: false });
      setCrisis(null);
      setUrgent(false);
    } catch (error) {
      if (isCrisisError(error)) setCrisis(error.block);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] overflow-y-auto bg-[#080c18]/90 px-4 py-6 backdrop-blur-md sm:py-10" role="alertdialog" aria-modal="true" aria-labelledby="safety-title" aria-describedby="safety-body">
      <div className="mx-auto w-full max-w-2xl animate-pop-in overflow-hidden rounded-[1.75rem] border border-white/10 bg-[#fbf8f0] text-[#12151f] shadow-2xl">
        <div className="border-b border-[#12151f]/10 bg-[#12151f] px-6 py-5 text-[#f4f1ea] sm:px-8">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">A check-in, not a lesson</p>
            <span className="rounded-full border border-white/20 px-2.5 py-1 text-[10px] font-semibold text-white/70">Study tasks are paused</span>
          </div>
          <h2 id="safety-title" className="mt-2 font-display text-4xl leading-[1.05] sm:text-5xl">
            You matter more than the assignment.
          </h2>
        </div>
        <div id="safety-body" className="px-6 py-6 sm:px-8">
          <div className="prose-bluebook text-[15px] prose-p:text-[#2a2f3d] prose-strong:text-[#12151f]">
            <Markdown>{crisis.message}</Markdown>
          </div>

          {urgent && (
            <div className="mt-4 rounded-2xl border-2 border-[#c8382f] bg-[#c8382f]/10 px-4 py-3 text-sm font-semibold leading-relaxed text-[#7a1c16]" role="alert">
              Please call or text 988 now (US), or call 911 if you are in immediate danger. If you can, move near another person and stay with them. You can use the buttons below.
            </div>
          )}

          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <a href="tel:988" className="flex flex-col rounded-2xl bg-[#12151f] px-4 py-4 text-[#f4f1ea] transition hover:bg-[#1d2233] focus-visible:outline-[#12151f]">
              <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#ffe45c]">US · call now</span>
              <span className="mt-1 font-display text-4xl leading-none">988</span>
              <span className="mt-1.5 text-xs text-white/70">Suicide &amp; Crisis Lifeline</span>
            </a>
            <a href="sms:988" className="flex flex-col rounded-2xl border-2 border-[#12151f] px-4 py-4 transition hover:bg-[#ffe45c]">
              <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#5a6070]">US · text</span>
              <span className="mt-1 font-display text-4xl leading-none">988</span>
              <span className="mt-1.5 text-xs text-[#4c5262]">Free, confidential, 24/7</span>
            </a>
            <a href="tel:911" className="flex flex-col rounded-2xl border-2 border-[#12151f] px-4 py-4 transition hover:bg-[#ffe45c]">
              <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#5a6070]">Immediate danger</span>
              <span className="mt-1 font-display text-4xl leading-none">911</span>
              <span className="mt-1.5 text-xs text-[#4c5262]">Emergency services</span>
            </a>
          </div>

          <div className="mt-4 flex flex-col gap-2 text-sm text-[#3d4352] sm:flex-row sm:items-center sm:justify-between">
            <span>
              Outside the US?{" "}
              <a href="https://findahelpline.com" target="_blank" rel="noopener noreferrer" className="font-semibold text-[#1f4bff] underline underline-offset-2">
                findahelpline.com
              </a>{" "}
              lists local crisis lines.
            </span>
            {trusted?.name && (
              <span className="inline-flex items-center gap-2 rounded-full border border-[#12151f]/15 bg-white px-3 py-1.5 text-xs font-semibold">
                Trusted contact: {trusted.name}
                {trusted.phone && (
                  <a href={`tel:${trusted.phone.replace(/[^\d+]/g, "")}`} className="text-[#1f4bff] underline underline-offset-2">
                    {trusted.phone}
                  </a>
                )}
              </span>
            )}
          </div>

          <div className="mt-6 flex flex-col-reverse gap-3 border-t border-[#12151f]/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <button type="button" onClick={() => setUrgent(true)} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-[#5a6070] underline decoration-[#5a6070]/40 underline-offset-4 hover:text-[#12151f]">
              I’m not safe right now
            </button>
            <button type="button" onClick={confirmSafe} disabled={busy} className="inline-flex items-center justify-center rounded-xl bg-[#1f4bff] px-5 py-3 text-sm font-bold text-white shadow-[0_2px_0_#12151f] transition hover:brightness-110 disabled:opacity-60">
              {busy ? "One moment…" : "I’m safe right now — continue"}
            </button>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-[#6b7180]">
            Blue Book pauses AI study and planning help until you tell us you are safe. You can come back to this panel any time from Settings → Get help now. If you are in immediate danger, please contact emergency services first.
          </p>
        </div>
      </div>
    </div>
  );
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp must be used inside AppProvider");
  return context;
}

/** Convenience helper for showing an API error as a toast unless it is a safety check-in. */
export function toastError(toast: (message: string, tone?: "default" | "success" | "danger" | "info") => void, error: unknown): void {
  const message = errorMessage(error);
  if (message) toast(message, "danger");
}
