import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Bell, Brain, Check, Clock, Download, Eye, Gamepad2, Globe, HeartHandshake, KeyRound, Loader2, Monitor,
  Moon, Palette, Pencil, Phone, Play, Plus, RefreshCw, RotateCcw, Save, Shield, ShieldCheck, Sparkles, Sun, Trash2,
  Type, User, X, Zap, LogOut, AlertCircle,
} from "lucide-react";
import { useApp, type UserProfile, type UserSettings } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { ApiError, api, errorMessage, withToken } from "../lib/api";
import { Button, Card, ConfirmDialog, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, Pill, Select, Switch, Tabs } from "../components/ui";
import { SchoolPicker } from "../components/SchoolPicker";
import { FunControls } from "../components/arcade/FunControls";
import { DEFAULT_ARCADE_SETTINGS, avatarById, stageById } from "../lib/arcade";
import { US_SCHOOL_COUNT, US_STATE_NAMES, findSchool } from "../lib/schools";
import { cn, formatDateLong, providerDisplayName } from "../lib/utils";
import { disablePush, enablePush, getPushState, type PushState } from "../lib/push";

type TabId = "profile" | "appearance" | "play" | "ai" | "notifications" | "privacy";
const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: "profile", label: "Profile", icon: <User className="h-3.5 w-3.5" /> },
  { id: "appearance", label: "Appearance", icon: <Palette className="h-3.5 w-3.5" /> },
  { id: "play", label: "Play & fun", icon: <Gamepad2 className="h-3.5 w-3.5" /> },
  { id: "ai", label: "AI & memory", icon: <Sparkles className="h-3.5 w-3.5" /> },
  { id: "notifications", label: "Notifications", icon: <Bell className="h-3.5 w-3.5" /> },
  { id: "privacy", label: "Privacy & data", icon: <Shield className="h-3.5 w-3.5" /> },
];

export default function SettingsPage() {
  useDocumentTitle("Settings");
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") as TabId | null;
  const tab: TabId = rawTab && TABS.some((item) => item.id === rawTab) ? rawTab : "profile";
  const { profile, pendingDeletion } = useApp();
  const displayName = profile.displayName || "Student";

  return (
    <div className="animate-fade-up">
      <div className="mb-6">
        <p className="section-label mb-2">Your account</p>
        <h1 className="page-title">Settings</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted sm:text-[15px]">
          Hi {displayName.split(" ")[0]}. Control how Blue Book looks and plays, what the AI can see, when reminders arrive, and what happens to your data. Changes save as you go unless a Save button is shown.
        </p>
      </div>

      {pendingDeletion && (
        <InlineNotice tone="warning" className="mb-5" action={<Link to="/settings?tab=privacy" className="btn-secondary btn-sm shrink-0">Review</Link>}>
          <strong className="font-semibold">This account is scheduled for deletion.</strong> It will be erased on {formatDateLong(pendingDeletion.dueAt)} unless you keep it.
        </InlineNotice>
      )}

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={(next) => setSearchParams({ tab: next }, { replace: true })} ariaLabel="Settings sections" />
      </div>

      {tab === "profile" && <ProfilePanel />}
      {tab === "appearance" && <AppearancePanel />}
      {tab === "play" && <PlayPanel />}
      {tab === "ai" && <AiPanel />}
      {tab === "notifications" && <NotificationsPanel />}
      {tab === "privacy" && <PrivacyPanel />}

      <SupportCard />
    </div>
  );
}

/* ============================== PROFILE ============================== */

function ProfilePanel() {
  const { profile, patchProfile, toast } = useApp();
  const [form, setForm] = useState({
    displayName: "", major: "", year: "", school: "", goals: "", interests: "",
    priorGpa: "", priorCredits: "", trustedName: "", trustedPhone: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [syncKey, setSyncKey] = useState("");

  useEffect(() => {
    const nextKey = JSON.stringify(profile);
    if (nextKey === syncKey) return;
    setSyncKey(nextKey);
    setForm({
      displayName: profile.displayName ?? "",
      major: profile.major ?? "",
      year: profile.year ?? "",
      school: profile.school ?? "",
      goals: (profile.goals ?? []).join(", "),
      interests: (profile.interests ?? []).join(", "),
      priorGpa: profile.priorGpa !== undefined ? String(profile.priorGpa) : "",
      priorCredits: profile.priorCredits !== undefined ? String(profile.priorCredits) : "",
      trustedName: profile.trustedContact?.name ?? "",
      trustedPhone: profile.trustedContact?.phone ?? "",
    });
  }, [profile, syncKey]);

  const set = (key: keyof typeof form, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
    setSaved(false);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!form.displayName.trim()) nextErrors.displayName = "Add a name so your dashboard feels like yours.";
    if (form.displayName.trim().length > 80) nextErrors.displayName = "Keep your name under 80 characters.";
    if (form.major.trim().length > 100) nextErrors.major = "Keep your major under 100 characters.";
    if (form.school.trim().length > 120) nextErrors.school = "Keep your school under 120 characters.";
    let priorGpa: number | undefined;
    if (form.priorGpa.trim()) {
      priorGpa = Number(form.priorGpa);
      if (Number.isNaN(priorGpa) || priorGpa < 0 || priorGpa > 4) nextErrors.priorGpa = "Enter a GPA between 0 and 4.0, or leave it blank.";
    }
    let priorCredits: number | undefined;
    if (form.priorCredits.trim()) {
      priorCredits = Number(form.priorCredits);
      if (Number.isNaN(priorCredits) || priorCredits < 0 || priorCredits > 400) nextErrors.priorCredits = "Enter a credit total between 0 and 400, or leave it blank.";
    }
    const trustedName = form.trustedName.trim();
    const trustedPhone = form.trustedPhone.trim();
    if ((trustedName && !trustedPhone) || (!trustedName && trustedPhone)) {
      if (!trustedName) nextErrors.trustedName = "Add their name too, or leave both blank.";
      if (!trustedPhone) nextErrors.trustedPhone = "Add a phone number too, or leave both blank.";
    }
    if (trustedName.length > 80) nextErrors.trustedName = "Keep the name under 80 characters.";
    if (trustedPhone.length > 40) nextErrors.trustedPhone = "Keep the phone number under 40 characters.";
    const goals = form.goals.split(",").map((item) => item.trim()).filter(Boolean);
    if (goals.length > 12) nextErrors.goals = "Pick up to 12 goals so the list stays useful.";
    const interests = form.interests.split(",").map((item) => item.trim()).filter(Boolean);
    if (interests.length > 20) nextErrors.interests = "Pick up to 20 interests.";
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      const first = Object.keys(nextErrors)[0];
      document.getElementById(`profile-${first}`)?.focus();
      return;
    }

    const payload: Partial<UserProfile> = {
      displayName: form.displayName.trim(),
      major: form.major.trim(),
      year: form.year,
      school: form.school.trim(),
      goals,
      interests,
      trustedContact: trustedName && trustedPhone ? { name: trustedName, phone: trustedPhone } : undefined,
    };
    if (priorGpa !== undefined) payload.priorGpa = priorGpa;
    if (priorCredits !== undefined) payload.priorCredits = priorCredits;

    setBusy(true);
    try {
      if (!trustedName && !trustedPhone && profile.trustedContact) {
        // Clear a previously saved contact by writing empty strings.
        await patchProfile({ ...payload, trustedContact: { name: "", phone: "" } });
      } else {
        await patchProfile(payload);
      }
      setSaved(true);
      toast("Profile saved.", "success");
    } catch (error) {
      if (error instanceof ApiError && error.fields) setErrors(error.fields);
      const message = errorMessage(error);
      if (message) toast(message, "danger");
    } finally {
      setBusy(false);
    }
  };

  const chosenSchool = findSchool(form.school);
  const schoolHint = chosenSchool
    ? `${chosenSchool.city}, ${US_STATE_NAMES[chosenSchool.state] ?? chosenSchool.state}`
    : form.school.trim()
      ? "Pick a school from the list to show its location, or keep the name you typed."
      : `Search all ${US_SCHOOL_COUNT.toLocaleString("en-US")} U.S. colleges, universities, and trade schools, or type your own.`;

  return (
    <form onSubmit={submit} className="grid gap-5 lg:grid-cols-12" noValidate>
      <div className="space-y-5 lg:col-span-8">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">About you</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">This is how the app greets you and how the AI buddy understands your context. Only what you turn on in AI settings is shared with the AI.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Display name" htmlFor="profile-displayName" error={errors.displayName} className="sm:col-span-2">
              <Input id="profile-displayName" value={form.displayName} onChange={(event) => set("displayName", event.target.value)} placeholder="Alex" invalid={Boolean(errors.displayName)} maxLength={80} autoComplete="nickname" />
            </Field>
            <Field label="Major or program" htmlFor="profile-major" error={errors.major} optional>
              <Input id="profile-major" value={form.major} onChange={(event) => set("major", event.target.value)} placeholder="Biology, pre-nursing, computer science…" invalid={Boolean(errors.major)} maxLength={100} />
            </Field>
            <Field label="Year" htmlFor="profile-year" optional>
              <Select id="profile-year" value={form.year} onChange={(event) => set("year", event.target.value)}>
                <option value="">Not set</option>
                {["Freshman", "Sophomore", "Junior", "Senior", "Graduate student", "Transfer student", "Other"].map((item) => <option key={item} value={item}>{item}</option>)}
              </Select>
            </Field>
            <Field label="School or campus" htmlFor="profile-school" error={errors.school} hint={schoolHint} optional className="sm:col-span-2">
              <SchoolPicker
                id="profile-school"
                value={form.school}
                onChange={(value) => set("school", value)}
                invalid={Boolean(errors.school)}
                describedBy={errors.school ? "profile-school-error" : "profile-school-hint"}
                placeholder="State University"
                maxLength={120}
              />
            </Field>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Goals & interests</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Separate items with commas. Goals help the planner and daily brief. Interests help compare majors and find campus events.</p>
          <div className="mt-4 grid gap-4">
            <Field label="Current goals" htmlFor="profile-goals" error={errors.goals} hint="For example: pass organic chemistry, build a portfolio, sleep before 1 a.m." optional>
              <Input id="profile-goals" value={form.goals} onChange={(event) => set("goals", event.target.value)} placeholder="Pass bio, find an internship" invalid={Boolean(errors.goals)} />
            </Field>
            <Field label="Interests" htmlFor="profile-interests" error={errors.interests} hint="For example: public health, design, robotics, film, volunteering." optional>
              <Input id="profile-interests" value={form.interests} onChange={(event) => set("interests", event.target.value)} placeholder="Public health, design, robotics" invalid={Boolean(errors.interests)} />
            </Field>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Previous academics</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Used only for cumulative GPA estimates on the Grades page. Leave blank if you’re a first-semester student.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Prior GPA (out of 4.0)" htmlFor="profile-priorGpa" error={errors.priorGpa} optional>
              <Input id="profile-priorGpa" type="number" inputMode="decimal" step="0.01" min="0" max="4" value={form.priorGpa} onChange={(event) => set("priorGpa", event.target.value)} placeholder="3.40" invalid={Boolean(errors.priorGpa)} />
            </Field>
            <Field label="Prior credits earned" htmlFor="profile-priorCredits" error={errors.priorCredits} optional>
              <Input id="profile-priorCredits" type="number" inputMode="numeric" step="1" min="0" max="400" value={form.priorCredits} onChange={(event) => set("priorCredits", event.target.value)} placeholder="45" invalid={Boolean(errors.priorCredits)} />
            </Field>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-coral/15 text-coral"><HeartHandshake className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <h2 className="text-[15px] font-bold text-ink">Trusted contact</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Someone you’d reach out to at a hard moment: a friend, family member, roommate, or counselor. If a safety check-in opens, we show their name and number so you can call with one tap. The AI never contacts them for you.</p>
            </div>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Their name" htmlFor="profile-trustedName" error={errors.trustedName} optional>
              <Input id="profile-trustedName" value={form.trustedName} onChange={(event) => set("trustedName", event.target.value)} placeholder="Jordan" invalid={Boolean(errors.trustedName)} maxLength={80} />
            </Field>
            <Field label="Their phone number" htmlFor="profile-trustedPhone" error={errors.trustedPhone} optional>
              <Input id="profile-trustedPhone" type="tel" value={form.trustedPhone} onChange={(event) => set("trustedPhone", event.target.value)} placeholder="(555) 014-2000" invalid={Boolean(errors.trustedPhone)} maxLength={40} />
            </Field>
          </div>
        </Card>

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted">{saved ? "All changes saved." : "Changes are saved when you press Save profile."}</span>
          <Button type="submit" loading={busy} icon={!busy ? (saved ? <Check className="h-4 w-4" /> : <Save className="h-4 w-4" />) : undefined}>{saved ? "Saved" : "Save profile"}</Button>
        </div>
      </div>

      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">Your classes</p>
          {(profile.classes ?? []).length === 0 ? (
            <p className="mt-2 text-sm leading-relaxed text-muted">No classes yet. Add courses in the Schedule builder or Calendar so widgets and study plans know your week.</p>
          ) : (
            <ul className="mt-3 space-y-1.5">
              {profile.classes.map((cls) => (
                <li key={cls.id} className="flex items-center justify-between gap-2 rounded-xl bg-paper/70 px-3 py-2 text-sm">
                  <span className="truncate font-semibold text-ink">{cls.name}</span>
                  {cls.code && <span className="shrink-0 text-xs text-muted">{cls.code}</span>}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/schedule" className="link text-xs">Open schedule builder</Link>
            <span className="text-faint">·</span>
            <Link to="/calendar" className="link text-xs">Calendar</Link>
          </div>
        </Card>
        <Card className="p-5">
          <p className="section-label">Privacy reminder</p>
          <p className="mt-2 text-sm leading-relaxed text-muted">Profile details are encrypted at rest. Turning off AI context for classes or goals in <button type="button" className="link" onClick={() => { window.location.search = "?tab=ai"; }}>AI & memory</button> keeps them out of AI requests.</p>
        </Card>
      </aside>
    </form>
  );
}

/* ============================= APPEARANCE ============================ */

const ACCENTS = [
  { hex: "#1f4bff", name: "Cobalt" },
  { hex: "#e0522f", name: "Coral" },
  { hex: "#1f8a68", name: "Forest" },
  { hex: "#6d4fd8", name: "Violet" },
  { hex: "#c2417b", name: "Berry" },
  { hex: "#a86a00", name: "Amber" },
];

function AppearancePanel() {
  const { settings, patchSettings, toast } = useApp();
  const [scaleDraft, setScaleDraft] = useState(settings.fontScale || 1);
  const [preview, setPreview] = useState("");
  const scaleTimer = useRef<number | undefined>(undefined);

  useEffect(() => setScaleDraft(settings.fontScale || 1), [settings.fontScale]);
  useEffect(() => () => window.clearTimeout(scaleTimer.current), []);

  const update = async (patch: Parameters<typeof patchSettings>[0]) => {
    try {
      await patchSettings(patch);
    } catch (error) {
      const message = errorMessage(error);
      if (message) toast(message, "danger");
    }
  };

  const changeScale = (value: number) => {
    const clamped = Math.min(1.4, Math.max(0.85, Math.round(value * 100) / 100));
    setScaleDraft(clamped);
    window.clearTimeout(scaleTimer.current);
    scaleTimer.current = window.setTimeout(() => { void update({ fontScale: clamped }); }, 350);
  };

  const themeOptions: { id: UserSettings["theme"]; label: string; icon: React.ReactNode; hint: string }[] = [
    { id: "light", label: "Light", icon: <Sun className="h-4 w-4" />, hint: "Warm paper" },
    { id: "dark", label: "Dark", icon: <Moon className="h-4 w-4" />, hint: "Late-night ink" },
    { id: "system", label: "System", icon: <Monitor className="h-4 w-4" />, hint: "Follow device" },
  ];

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Theme</h2>
          <p className="mt-1 text-xs text-muted">Pick the light that helps you focus. Dark mode keeps contrast strong for 1 a.m. reading.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3" role="group" aria-label="Theme">
            {themeOptions.map((option) => {
              const active = settings.theme === option.id;
              return (
                <button key={option.id} type="button" onClick={() => void update({ theme: option.id })} aria-pressed={active} className={cn("flex items-center gap-3 rounded-2xl border-2 p-3.5 text-left transition", active ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35")}>
                  <span className={cn("flex h-10 w-10 items-center justify-center rounded-xl", active ? "bg-primary text-primary-ink" : "bg-surface text-ink")}>{option.icon}</span>
                  <span>
                    <span className="block text-sm font-bold text-ink">{option.label}</span>
                    <span className="block text-[11px] text-muted">{option.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-6 border-t border-line pt-5">
            <h3 className="text-sm font-bold text-ink">Accent color</h3>
            <p className="mt-1 text-xs text-muted">Buttons and highlights change right away. Text on buttons switches between light and dark automatically to keep contrast readable.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              {ACCENTS.map((accent) => {
                const active = settings.accent.toLowerCase() === accent.hex;
                return (
                  <button key={accent.hex} type="button" onClick={() => void update({ accent: accent.hex })} aria-label={`${accent.name} accent`} aria-pressed={active} title={accent.name} className={cn("flex h-10 w-10 items-center justify-center rounded-full border-2 transition hover:scale-105", active ? "border-ink ring-2 ring-primary/30 ring-offset-2 ring-offset-surface" : "border-transparent")} style={{ backgroundColor: accent.hex }}>
                    {active && <Check className="h-4 w-4 text-white" aria-hidden="true" />}
                  </button>
                );
              })}
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-line bg-paper/60 py-1.5 pl-2 pr-3 text-xs font-semibold text-ink">
                <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(settings.accent) ? settings.accent : "#1f4bff"} onChange={(event) => void update({ accent: event.target.value })} className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0" aria-label="Custom accent color" />
                Custom
              </label>
            </div>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Reading comfort</h2>
          <p className="mt-1 text-xs text-muted">These settings apply across every page and are remembered on this device and your account.</p>

          <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-4">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="text-size" className="inline-flex items-center gap-2 text-sm font-semibold text-ink"><Type className="h-4 w-4 text-primary" aria-hidden="true" /> Text size</label>
              <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-bold text-ink" aria-live="polite">{Math.round(scaleDraft * 100)}%</span>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <span className="text-xs font-bold text-muted" aria-hidden="true">A</span>
              <input id="text-size" type="range" min="0.85" max="1.4" step="0.05" value={scaleDraft} onChange={(event) => changeScale(Number(event.target.value))} className="h-2 w-full cursor-pointer accent-[rgb(var(--primary))]" aria-valuetext={`${Math.round(scaleDraft * 100)} percent`} />
              <span className="text-lg font-bold text-muted" aria-hidden="true">A</span>
              <button type="button" onClick={() => changeScale(1)} className="btn-secondary btn-sm shrink-0" title="Reset text size">Reset</button>
            </div>
            <p className="mt-3 leading-relaxed text-ink" style={{ fontSize: `${15 * scaleDraft}px` }}>
              This is how your notes and readings will look. Bigger text helps on a phone at night; smaller text fits more on a laptop screen.
            </p>
            <p className="hint">Changes from 85% to 140%. Saved automatically.</p>
          </div>

          <div className="mt-4 space-y-5">
            <Switch checked={settings.dyslexicFont} onChange={(next) => void update({ dyslexicFont: next })} label="Dyslexia-friendly font" description="Switches body text to Lexend, designed to reduce visual stress while reading. Headings stay serif." />
            <Switch checked={settings.colorBlindPalette} onChange={(next) => void update({ colorBlindPalette: next })} label="Color-blind-safe palette" description="Uses blue and orange as the main pair instead of red and green, and relies on icons and labels too, never color alone." />
            <Switch checked={settings.reduceMotion} onChange={(next) => void update({ reduceMotion: next })} label="Reduce motion" description="Turns off sliding, bouncing, and pulsing animations. Your device’s system setting may do this already." />
          </div>
        </Card>
      </div>

      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">Live preview</p>
          <div className="mt-3 rounded-2xl bg-paper p-4" style={{ fontSize: `${14 * scaleDraft}px` }}>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary btn-sm">Study now</button>
              <button type="button" className="btn-secondary btn-sm">Cram</button>
              <span className="chip-lemon">Due today</span>
            </div>
            <p className="mt-3 leading-relaxed text-ink">The spindle checkpoint waits for every chromosome to attach to the spindle before anaphase begins.</p>
            <div className="mt-3 flex items-center gap-2 text-xs text-muted"><span className="h-2 w-2 rounded-full bg-success" /> Correct <span className="ml-2 h-2 w-2 rounded-dot bg-coral" /> Needs work</div>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">Try a few accent colors and text sizes to find what is easiest on your eyes.</p>
        </Card>
        <Card className="p-5">
          <p className="section-label">Accessibility</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Keyboard navigation and a skip link on every page.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Read-aloud on notes, flashcards, readings, and AI replies.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Focus outlines stay visible and icons always have text or labels.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Forms use real labels and helpful error messages.</li>
          </ul>
        </Card>
      </aside>
    </div>
  );
}

/* ============================= PLAY & FUN =========================== */

function PlayPanel() {
  const { settings, profile, gamification } = useApp();
  const fun = { ...DEFAULT_ARCADE_SETTINGS, ...(settings.fun ?? {}) };
  const avatar = avatarById(fun.avatar);
  const stage = stageById(fun.stage);
  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        <Card className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lemon text-[#12151f]"><Gamepad2 className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <h2 className="text-[15px] font-bold text-ink">Play &amp; fun</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Study does not have to feel like a chore. Pick a player avatar and name, choose a stage, tune the pace and timer, and make the Arcade yours. These settings save to your account.</p>
            </div>
          </div>
          <div className="mt-5"><FunControls /></div>
        </Card>
      </div>
      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">Ready to play?</p>
          <p className="mt-2 text-sm leading-relaxed text-muted">Ten quick games turn your flashcards into quiz rushes, memory matches, bingo boards, boss battles, and more.</p>
          <Link to="/arcade" className="btn-primary mt-4 w-full">
            <Play className="h-4 w-4" aria-hidden="true" /> Open the Arcade
          </Link>
          <Link to="/flashcards" className="link mt-2.5 inline-block text-xs">Manage flashcards</Link>
        </Card>
        <Card className="p-5">
          <p className="section-label">Your player card</p>
          <div className="mt-3 flex items-center gap-3 rounded-2xl p-3.5 text-white" style={{ backgroundImage: stage.bg }}>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-white/15 text-2xl" role="img" aria-label={`${avatar.label} avatar`}>{avatar.emoji}</span>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">{(fun.playerName || profile.displayName || "Player").trim()}</p>
              <p className="truncate text-[11px] text-white/75">{stage.emoji} {stage.name} stage · Level {gamification.level.level} · {gamification.xp} XP</p>
            </div>
          </div>
        </Card>
        <Card className="p-5">
          <p className="section-label">Easy on the eyes and ears</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Sound effects and confetti each have a switch. Reduce motion turns celebrations off too.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Games work with a keyboard and use icons and words, not color alone.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Playing a game never changes card due dates or your review schedule.</li>
          </ul>
        </Card>
      </aside>
    </div>
  );
}

/* ================================ AI ================================ */

interface Memory { id: string; content: string; category: string; source: string; createdAt: string; updatedAt: string }

interface AiUsageSummary {
  day: string;
  used: number;
  limit: number;
  unlimited: boolean;
  remaining: number | null;
  percent: number | null;
  byTask: Record<string, number>;
  resetAt: string;
}

const AI_TASK_LABELS: Record<string, string> = {
  chat: "Chat & buddy",
  task: "Study tools",
  ocr: "Photo / PDF OCR",
  tts: "Read aloud",
  speech: "Pronunciation",
  transcribe: "Lecture transcription",
  study_guide: "Study guide",
  flashcards: "Flashcards",
  quiz: "Quiz generation",
  summary: "Summary",
  outline: "Outline",
  concept_map: "Concept map",
  explain: "Explain",
  grade_open: "Short-answer grading",
  essay_grade: "Essay grading",
  syllabus: "Syllabus import",
  daily_brief: "Daily brief",
};

function aiTaskLabel(task: string): string {
  return AI_TASK_LABELS[task] ?? task.replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase());
}

/** Shows today's AI request count and the server's daily limit for this account. */
function AiUsageCard() {
  const { data, loading, error, reload } = useApi<{ usage: AiUsageSummary }>("/api/ai/usage");
  const usage = data?.usage;
  const resetLabel = usage ? new Date(usage.resetAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
  const tasks = usage ? Object.entries(usage.byTask).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]) : [];

  return (
    <Card className="p-5 sm:p-6" aria-labelledby="ai-usage-title">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Zap className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <h2 id="ai-usage-title" className="text-[15px] font-bold text-ink">Daily AI use</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted">Every AI request from your account counts toward your daily total. The count is per account and resets at midnight UTC. This server has no daily cap unless an administrator sets one.</p>
          </div>
        </div>
        <button type="button" onClick={reload} disabled={loading} className="btn-icon h-8 w-8 shrink-0 text-muted" aria-label="Refresh AI usage" title="Refresh">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
      </div>
      {error && !usage && (
        <InlineNotice tone="warning" className="mt-4" action={<Button variant="secondary" size="sm" onClick={reload}>Try again</Button>}>{error}</InlineNotice>
      )}
      {!usage && !error && <div className="mt-4 space-y-2"><div className="skeleton h-4 w-1/3" /><div className="skeleton h-2.5 w-full" /></div>}
      {usage && (
        <div className="mt-4">
          {usage.unlimited ? (
            <div className="rounded-2xl border border-line bg-paper/50 px-4 py-3.5">
              <p className="text-sm font-semibold text-ink">No daily limit is set on this server.</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">You have made <strong className="font-bold text-ink">{usage.used}</strong> AI request{usage.used === 1 ? "" : "s"} today. An administrator can set <code className="rounded bg-ink/[0.07] px-1 py-0.5 font-mono">AI_DAILY_LIMIT</code> to add one.</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-end justify-between gap-2">
                <p className="font-display text-4xl leading-none text-ink">{usage.used}<span className="font-sans text-base font-semibold text-muted"> / {usage.limit} requests today</span></p>
                <span className={cn("rounded-full px-2.5 py-1 text-xs font-bold", (usage.remaining ?? 0) === 0 ? "bg-danger/15 text-danger" : (usage.percent ?? 0) >= 80 ? "bg-lemon text-[#12151f]" : "bg-success/15 text-success")}>
                  {(usage.remaining ?? 0) === 0 ? "Limit reached" : `${usage.remaining} left`}
                </span>
              </div>
              <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-ink/[0.08]" role="progressbar" aria-label={`AI requests used today: ${usage.used} of ${usage.limit}`} aria-valuemin={0} aria-valuemax={usage.limit} aria-valuenow={Math.min(usage.used, usage.limit)}>
                <div className={cn("h-full rounded-full transition-[width]", (usage.remaining ?? 0) === 0 ? "bg-danger" : (usage.percent ?? 0) >= 80 ? "bg-warning" : "bg-primary")} style={{ width: `${usage.percent ?? 0}%` }} />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Resets at <strong className="font-semibold text-ink">{resetLabel}</strong> local time. When the limit is reached, AI features wait until tomorrow. Notes, flashcards, decks, and other non-AI tools keep working.
              </p>
            </>
          )}
          {tasks.length > 0 && (
            <div className="mt-4 border-t border-line/70 pt-3">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Today by feature</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {tasks.map(([task, count]) => (
                  <span key={task} className="rounded-full border border-line bg-paper/60 px-2.5 py-1 text-[11px] font-semibold text-ink">{aiTaskLabel(task)} · {count}</span>
                ))}
              </div>
            </div>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-faint">
            A lecture recording uses several requests: one to transcribe and one for each study-kit piece (guide, cards, quiz). No daily limit is set by default. Ask your administrator to set <code className="rounded bg-ink/[0.07] px-1 py-0.5 font-mono">AI_DAILY_LIMIT</code> only if you want a cap.
          </p>
        </div>
      )}
    </Card>
  );
}

function AiPanel() {
  const { settings, provider, patchSettings, toast } = useApp();
  const { data, loading, error, reload, setData } = useApi<{ memories: Memory[] }>("/api/ai/memories");
  const [newMemory, setNewMemory] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Memory | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const update = async (patch: Parameters<typeof patchSettings>[0]) => {
    try {
      await patchSettings(patch);
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    }
  };

  const addMemory = async (event: React.FormEvent) => {
    event.preventDefault();
    const content = newMemory.trim();
    if (content.length < 3) { setAddError("Write at least a few characters so the memory is useful."); return; }
    setAddError("");
    setAddBusy(true);
    try {
      const result = await api<{ memories: Memory[] }>("/api/ai/memories", { method: "POST", body: { content } });
      setData({ memories: result.memories });
      setNewMemory("");
      toast("Memory added. You can edit or delete it any time.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setAddError(message);
    } finally {
      setAddBusy(false);
    }
  };

  const saveEdit = async (id: string) => {
    const content = editText.trim();
    if (content.length < 3) { setEditError("A memory needs at least 3 characters."); return; }
    setEditBusy(true);
    setEditError("");
    try {
      const result = await api<{ memories: Memory[] }>(`/api/ai/memories/${id}`, { method: "PATCH", body: { content } });
      setData({ memories: result.memories });
      setEditingId(null);
      toast("Memory updated.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setEditError(message);
    } finally {
      setEditBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const result = await api<{ memories: Memory[] }>(`/api/ai/memories/${deleteTarget.id}`, { method: "DELETE" });
      setData({ memories: result.memories });
      setDeleteTarget(null);
      toast("Memory deleted.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeleteBusy(false);
    }
  };

  const memories = data?.memories ?? [];
  const contextItems: { key: keyof UserSettings["ai"]["context"]; label: string; description: string; icon: React.ReactNode }[] = [
    { key: "notes", label: "Notes", description: "Let AI search your notes when you ask questions in the AI buddy or generate study aids from a note you opened.", icon: <Brain className="h-4 w-4" /> },
    { key: "calendar", label: "Calendar & deadlines", description: "Share upcoming deadlines and events so plans and the daily brief are realistic.", icon: <Clock className="h-4 w-4" /> },
    { key: "classes", label: "Classes & major", description: "Share your courses, major, and year so examples and plans fit your semester.", icon: <Globe className="h-4 w-4" /> },
    { key: "goals", label: "Goals & interests", description: "Share the goals you wrote in your profile so advice points in the right direction.", icon: <Sparkles className="h-4 w-4" /> },
    { key: "memories", label: "Saved memories", description: "Use the memories below so the AI remembers recurring struggles and preferences.", icon: <KeyRound className="h-4 w-4" /> },
  ];

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        <AiUsageCard />
        <Card className="p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Teaching rules</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">These apply to every AI feature. The safety baseline is always on and cannot be turned off here or anywhere else.</p>
            </div>
            <Pill tone={provider.mock || provider.available === false ? "lemon" : "success"} className="shrink-0">{provider.mock ? "Mock provider" : provider.available === false ? "Provider not configured" : "Live provider"}</Pill>
          </div>

          <div className="mt-5 rounded-2xl border-2 border-primary/20 bg-primary/[0.045] p-4">
            <Switch checked={settings.ai.integrityMode} onChange={(next) => void update({ ai: { integrityMode: next } })} label="Integrity mode (recommended, on by default)" description="When on, AI teaches the method: hints before answers, outlines, feedback, and examples from other topics. It will not write graded work for you. When off, walkthroughs and full solutions are allowed for practice, and Blue Book reminds you not to submit AI-written work." />
            {!settings.ai.integrityMode && (
              <p className="mt-3 flex items-start gap-2 rounded-xl bg-warning/15 px-3 py-2 text-xs font-medium leading-relaxed text-ink">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                Integrity mode is off. Use it for practice and checking your understanding, not for work you turn in.
              </p>
            )}
          </div>

          <div className="mt-5">
            <Switch checked={settings.ai.memoryEnabled} onChange={(next) => void update({ ai: { memoryEnabled: next } })} label="Let the AI remember recurring struggles" description="When on, the AI can save short notes like “struggles with the spindle checkpoint” and bring them up later. Every memory is listed below, and you can edit or delete each one. When off, no new memories are saved and none are used." />
          </div>

          <div className="mt-5">
            <Switch checked={settings.ai.showProvider} onChange={(next) => void update({ ai: { showProvider: next } })} label="Show which AI provider is active" description="Shows a small Mock AI or provider badge in the sidebar and on AI replies. Helpful for knowing when responses are simplified." />
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">What the AI can see</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Nothing here is shared with the AI unless you turn it on. Turn off anything you want to keep private; core study tools still work.</p>
          <div className="mt-4 divide-y divide-line/70">
            {contextItems.map((item) => {
              const checked = Boolean(settings.ai.context[item.key]);
              const disabled = item.key === "memories" && !settings.ai.memoryEnabled;
              return (
                <div key={item.key} className="py-4 first:pt-0 last:pb-0">
                  <Switch
                    checked={checked && !disabled}
                    disabled={disabled}
                    onChange={(next) => {
                      if (item.key === "memories" && !settings.ai.memoryEnabled) return;
                      void update({ ai: { context: { [item.key]: next } } });
                    }}
                    label={<span className="inline-flex items-center gap-2">{item.icon}{item.label}</span>}
                    description={disabled ? "Turn on memory above to use saved memories." : item.description}
                  />
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold text-ink">AI memories</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Every saved memory is visible here. Edit one if it’s wrong, or delete it for good. {!settings.ai.memoryEnabled && "Memory is off, so these are not being used."}</p>
            </div>
            <span className="rounded-full bg-ink/[0.07] px-2.5 py-1 text-xs font-bold text-muted">{memories.length}</span>
          </div>

          {!settings.ai.memoryEnabled && (
            <InlineNotice tone="info" className="mt-4">Memory is turned off. You can still add, edit, or delete memories below; they stay dormant until you turn memory on.</InlineNotice>
          )}

          <form onSubmit={addMemory} className="mt-4 flex flex-col gap-2 sm:flex-row">
            <div className="flex-1">
              <label htmlFor="new-memory" className="sr-only">Add a memory</label>
              <Input id="new-memory" value={newMemory} onChange={(event) => { setNewMemory(event.target.value); setAddError(""); }} placeholder="e.g. I learn best from worked examples before practice" maxLength={300} invalid={Boolean(addError)} />
            </div>
            <Button type="submit" loading={addBusy} icon={!addBusy ? <Plus className="h-4 w-4" /> : undefined} disabled={!newMemory.trim()}>Add memory</Button>
          </form>
          {addError && <p className="error-text" role="alert">{addError}</p>}

          <div className="mt-4">
            {loading && !data && <div className="space-y-2">{[0, 1].map((i) => <div key={i} className="skeleton h-14 w-full" />)}</div>}
            {error && !data && <ErrorState message={error} onRetry={reload} />}
            {data && memories.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
                <p className="text-sm font-semibold text-ink">No memories yet</p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">When the AI notices a topic you keep finding hard, it can save a short note here. You can also add your own, like “I have an exam every Thursday”.</p>
              </div>
            )}
            {memories.length > 0 && (
              <ul className="space-y-2">
                {memories.map((memory) => (
                  <li key={memory.id} className="rounded-xl border border-line bg-paper/40 px-3.5 py-3">
                    {editingId === memory.id ? (
                      <div>
                        <label htmlFor={`edit-memory-${memory.id}`} className="sr-only">Edit memory</label>
                        <textarea id={`edit-memory-${memory.id}`} value={editText} onChange={(event) => { setEditText(event.target.value); setEditError(""); }} className={cn("input min-h-[70px]", editError && "input-error")} maxLength={300} />
                        {editError && <p className="error-text" role="alert">{editError}</p>}
                        <div className="mt-2 flex justify-end gap-2">
                          <Button variant="secondary" size="sm" onClick={() => { setEditingId(null); setEditError(""); }}>Cancel</Button>
                          <Button size="sm" loading={editBusy} onClick={() => void saveEdit(memory.id)}>Save memory</Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm leading-relaxed text-ink">{memory.content}</p>
                          <p className="mt-1 text-[11px] text-muted">{memory.source === "manual" ? "Added by you" : "Noticed by AI"} · {memory.category}</p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit memory: ${memory.content}`} onClick={() => { setEditingId(memory.id); setEditText(memory.content); setEditError(""); }}>
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete memory: ${memory.content}`} onClick={() => setDeleteTarget(memory)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">Active AI provider</p>
          <div className="mt-3 flex items-center gap-3">
            <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl", provider.mock || provider.available === false ? "bg-lemon text-[#12151f]" : "bg-primary text-primary-ink")}><Sparkles className="h-5 w-5" aria-hidden="true" /></span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">{provider.mock ? "Mock provider" : provider.available === false ? "Provider not configured" : providerDisplayName(provider.name)}</p>
              <p className="truncate font-mono text-[11px] text-muted">{provider.model}</p>
            </div>
          </div>
          {provider.name === "free" && provider.pool && (
            <p className="mt-3 rounded-xl bg-paper/70 px-3 py-2 text-[11px] font-semibold leading-relaxed text-muted">
              {provider.pool.chatModels} chat models and {provider.pool.visionModels} image readers across {provider.pool.gateways} free gateways. Blue Book races up to 3 at once and skips busy ones.
            </p>
          )}
          <ul className="mt-4 space-y-2 text-xs leading-relaxed text-muted">
            {provider.mock ? (
              <>
                <li>• Runs with no keys or internet. Great for trying every feature.</li>
                <li>• Answers are deterministic and simpler than a real model.</li>
                <li>• Lecture transcripts and OCR come from clearly-labelled samples.</li>
                <li>• It cannot listen to audio or score real pronunciation.</li>
              </>
            ) : provider.available === false ? (
              <>
                <li>• The AI provider is not configured, so AI features return an error until the key is fixed.</li>
                <li>• {provider.error ?? "Add the missing API key in the server environment and restart."}</li>
              </>
            ) : provider.name === "free" ? (
              <>
                <li>• Free AI runs on public gateways that need no API key: Free.ai, Kilo AI Gateway, GrexLabs, BlockRun, OVHcloud, VLM Run, apiaifree, and Pollinations. Blue Book spreads each request across that pool, races up to 3 models at once for speed, and skips a gateway for a while after it reports a limit or error. Blue Book has no daily request limit by default. Each gateway still has its own allowance counted per server IP address, so everyone on one Blue Book server shares those allowances. If every image reader fails, a Tesseract engine reads the photo instead — on the server for Node installs, or in your browser on the hosted web version (PNG, JPG, or WebP; clear printed English text works best).</li>
                <li>• Text and images you send to AI features can go to any gateway in that pool, and audio goes to Kilo AI Gateway and its upstream model providers. Free routes may log prompts to improve their models, so do not send sensitive data you would not give a public AI service. AI can still make mistakes; check important facts.</li>
                <li>• Pronunciation feedback is word-level only. Read-aloud uses your browser’s voices, and “Ask your notes” uses a simple local keyword ranking.</li>
              </>
            ) : (
              <>
                <li>• Live responses from {provider.name}. The text and files you send to AI features are sent to that provider, so do not share sensitive data you would not give that provider. AI can still make mistakes; check important facts.</li>
                <li>• {provider.supportsPhonemes ? "Phoneme-level pronunciation feedback is available." : "Pronunciation feedback is word-level only with this provider."}</li>
                <li>• Read-aloud uses the provider's speech audio and falls back to browser voices if it fails. The Reading page reader still uses browser voices for word highlighting.</li>
              </>
            )}
          </ul>
          <div className="mt-4 rounded-xl bg-paper px-3.5 py-3 text-[11px] leading-relaxed text-muted">
            <p className="font-semibold text-ink">How Blue Book picks the AI</p>
            <p className="mt-1">With no keys set, Blue Book uses <strong className="font-semibold text-ink">Free AI</strong>: a pool of up to 53 free chat models and 16 image readers across 8 gateways (Free.ai, Kilo AI Gateway, GrexLabs, BlockRun, OVHcloud, VLM Run, apiaifree, and Pollinations) that spreads requests and races up to 3 at once, with Kilo AI Gateway for audio. For higher limits or stricter privacy, set <code className="rounded bg-ink/[0.07] px-1 py-0.5 font-mono">GEMINI_API_KEY</code> (free key from Google AI Studio), <code className="rounded bg-ink/[0.07] px-1 py-0.5 font-mono">NVIDIA_API_KEY</code> (free key from build.nvidia.com for Nemotron 3), or <code className="rounded bg-ink/[0.07] px-1 py-0.5 font-mono">OPENAI_API_KEY</code> in the server environment, then restart. If a key is set, Blue Book uses it automatically; you can also force a provider with <code className="rounded bg-ink/[0.07] px-1 py-0.5 font-mono">AI_PROVIDER</code> (<code>gemini</code>, <code>nvidia</code>, <code>openai</code>, <code>free</code>, or <code>mock</code>). Keys stay on the server. The README lists every option and the free-tier privacy notes.</p>
          </div>
        </Card>
        <Card className="p-5">
          <p className="section-label">Always on</p>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
            <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Safety check-ins pause AI study help and show 988, 911, and your trusted contact.</li>
            <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> No method information, no diagnosis, no promises of confidentiality.</li>
            <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> AI is honest when unsure and tells you to check official sources for deadlines, policies, and graduation rules.</li>
            <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> It never invents citations, statistics, or professor ratings.</li>
          </ul>
        </Card>
      </aside>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title="Delete this memory?" confirmLabel="Delete memory" busy={deleteBusy}>
        <p>“{deleteTarget?.content}” will be removed for good. The AI will not use it again.</p>
      </ConfirmDialog>
    </div>
  );
}

/* =========================== NOTIFICATIONS ========================== */

const MODULES: { key: string; label: string; description: string }[] = [
  { key: "study", label: "Study & cards", description: "Cards due, review queue, and study nudges." },
  { key: "calendar", label: "Calendar & deadlines", description: "Deadline reminders and syllabus updates." },
  { key: "food", label: "Food & meal prep", description: "Meal plan and grocery reminders." },
  { key: "wellbeing", label: "Wellbeing & rest", description: "Gentle breaks and wind-down reminders. Never guilt." },
  { key: "career", label: "Career", description: "Application follow-ups and interview practice nudges." },
  { key: "campus", label: "Campus life", description: "Group projects, events, and roommate tools." },
];

function NotificationsPanel() {
  const { settings, patchSettings, toast } = useApp();
  const [testBusy, setTestBusy] = useState(false);
  const [push, setPush] = useState<PushState>({ supported: false, permission: "unsupported", subscribed: false, endpoint: null, subscriptions: 0 });
  const [pushLoading, setPushLoading] = useState(true);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushTestBusy, setPushTestBusy] = useState(false);

  const refreshPush = async () => {
    try {
      setPush(await getPushState());
    } finally {
      setPushLoading(false);
    }
  };

  useEffect(() => {
    void refreshPush();
  }, []);

  const update = async (patch: Parameters<typeof patchSettings>[0]) => {
    try {
      await patchSettings(patch);
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    }
  };

  const toggleBrowser = async (next: boolean) => {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      if (!next) {
        const state = await disablePush();
        setPush(state);
        await update({ notifications: { browserEnabled: false } });
        toast("Push reminders are off for this device. In-app reminders still work.", "info");
        return;
      }
      const state = await enablePush();
      setPush(state);
      await update({ notifications: { browserEnabled: true } });
      toast(`Push reminders are on${state.subscriptions > 1 ? ` · ${state.subscriptions} devices on your account` : ""}. They can arrive when Blue Book is closed.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
      await refreshPush();
    } finally {
      setPushBusy(false);
    }
  };

  const sendPushTest = async () => {
    setPushTestBusy(true);
    try {
      const result = await api<{ sent: number; failed: number; removed: number; subscriptions: number }>("/api/push/test", { method: "POST", body: {}, cache: false, queue: false });
      if (result.sent > 0) toast(`Test push sent to ${result.sent} device${result.sent === 1 ? "" : "s"}${result.failed > 0 ? ` (${result.failed} failed)` : ""}. Check your notification shade.`, "success");
      else if (result.removed > 0) toast("That subscription had expired and was removed. Turn push reminders off and on to subscribe again.", "danger");
      else toast(`The push service could not deliver the test${result.failed > 0 ? ` (${result.failed} failed)` : ""}. Check your connection and try again.`, "danger");
      await refreshPush();
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setPushTestBusy(false);
    }
  };

  const sendTest = async () => {
    setTestBusy(true);
    try {
      await api("/api/notifications/test", { method: "POST", body: {} });
      toast("Test reminder added to Notifications.", "success");
      window.dispatchEvent(new Event("bb:notifications"));
      if (settings.notifications.browserEnabled && typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification("Blue Book test reminder", { body: "This is how a reminder looks. You control reminders in Settings → Notifications." });
      } else if (settings.notifications.browserEnabled) {
        toast("In-app reminder sent. Allow browser notifications to see system pop-ups.", "info");
      }
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setTestBusy(false);
    }
  };

  const quiet = settings.notifications.quietHours;
  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        <Card className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Moon className="h-5 w-5" aria-hidden="true" /></span>
            <div className="flex-1">
              <h2 className="text-[15px] font-bold text-ink">Quiet hours</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Blue Book will not create new reminders during quiet hours. They wait and arrive when the window ends. Nothing is ever sent to push you to stay up late.</p>
            </div>
          </div>
          <div className="mt-4 rounded-2xl border border-line bg-paper/40 p-4">
            <Switch checked={quiet.enabled} onChange={(next) => void update({ notifications: { quietHours: { enabled: next } } })} label="Turn on quiet hours" description={quiet.enabled ? `Reminders pause from ${formatTimeLabel(quiet.start)} to ${formatTimeLabel(quiet.end)}.` : "Reminders can arrive any time."} />
            {quiet.enabled && (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field label="Quiet from" htmlFor="quiet-start">
                  <Input id="quiet-start" type="time" value={quiet.start} onChange={(event) => { if (event.target.value) void update({ notifications: { quietHours: { start: event.target.value } } }); }} />
                </Field>
                <Field label="Until" htmlFor="quiet-end">
                  <Input id="quiet-end" type="time" value={quiet.end} onChange={(event) => { if (event.target.value) void update({ notifications: { quietHours: { end: event.target.value } } }); }} />
                </Field>
                {quiet.start === quiet.end && <p className="text-xs font-medium text-warning sm:col-span-2">Start and end are the same, so reminders would pause all day. Set a different end time.</p>}
                <p className="hint sm:col-span-2">Uses your Blue Book server’s local time. Overnight windows like 23:00 to 07:30 work as expected.</p>
              </div>
            )}
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Per-module controls</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Turn off reminders for any area you don’t want nudges about. The tools themselves stay available.</p>
          <div className="mt-4 divide-y divide-line/70">
            {MODULES.map((item) => (
              <div key={item.key} className="py-4 first:pt-0 last:pb-0">
                <Switch
                  checked={settings.notifications.modules[item.key] !== false}
                  onChange={(next) => void update({ notifications: { modules: { [item.key]: next } } })}
                  label={item.label}
                  description={item.description}
                />
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="text-[15] font-bold text-ink">Push reminders when the app is closed</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Subscribe this device to get reminders from the Blue Book server through your browser or installed app, even when Blue Book is not open. Quiet hours and the module switches above apply to push too. In-app notifications in the bell menu always work, even offline.</p>
          <div className="mt-4">
            <Switch
              checked={push.subscribed}
              onChange={(next) => void toggleBrowser(next)}
              disabled={!push.supported || push.permission === "denied" || pushBusy || pushLoading}
              label={pushLoading ? "Checking push support…" : !push.supported ? "Push not supported in this browser" : push.permission === "denied" ? "Blocked in browser settings" : pushBusy ? "Updating push reminders…" : push.subscribed ? "Push reminders are on for this device" : "Send push reminders when Blue Book is closed"}
              description={
                !push.supported
                  ? "Use Chrome, Edge, Firefox, or Safari 16.4+ on iPhone and iPad (add Blue Book to the Home Screen first). In-app reminders still work."
                  : push.permission === "denied"
                    ? "Your browser is blocking notifications for this site. Allow them in the site settings (the lock icon in the address bar), then come back here."
                    : push.subscribed
                      ? `This device is subscribed${push.subscriptions > 1 ? ` · ${push.subscriptions} devices on your account` : ""}. Reminders can arrive while Blue Book is closed, and quiet hours still hold them until morning.`
                      : "We only use this for reminders you turned on. No marketing, ever. On iPhone and iPad, push works after Blue Book is added to the Home Screen."
              }
            />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="secondary" loading={testBusy} icon={<Bell className="h-4 w-4" />} onClick={sendTest}>Send an in-app test reminder</Button>
            <Button variant="secondary" loading={pushTestBusy} disabled={!push.subscribed || pushTestBusy} icon={!pushTestBusy ? <Bell className="h-4 w-4" /> : undefined} onClick={() => void sendPushTest()}>Send a test push</Button>
            <span className="text-xs text-muted">Test pushes send right away and ignore quiet hours so you can check delivery.</span>
          </div>
        </Card>
      </div>

      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">How we nudge</p>
          <ul className="mt-2 space-y-2.5 text-xs leading-relaxed text-muted">
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Streaks never punish a rest day. Freezes cover missed days.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> No streak-loss warnings, guilt copy, or fake urgency.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Quiet hours hold reminders until morning.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> You can turn any module off above.</li>
          </ul>
        </Card>
      </aside>
    </div>
  );
}

function formatTimeLabel(value: string): string {
  const [h, m] = value.split(":").map(Number);
  const suffix = (h || 0) >= 12 ? "PM" : "AM";
  const hour = (h || 0) % 12 === 0 ? 12 : (h || 0) % 12;
  return `${hour}:${String(m || 0).padStart(2, "0")} ${suffix}`;
}

/* ============================== PRIVACY ============================= */

function PrivacyPanel() {
  const { user, profile, pendingDeletion, refreshMe, toast, logout } = useApp();
  const [exportBusy, setExportBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);

  const [upgradeEmail, setUpgradeEmail] = useState("");
  const [upgradePassword, setUpgradePassword] = useState("");
  const [upgradeErrors, setUpgradeErrors] = useState<Record<string, string>>({});
  const [upgradeBusy, setUpgradeBusy] = useState(false);
  const [upgradeError, setUpgradeError] = useState("");
  const [upgradeDevLink, setUpgradeDevLink] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState("");
  const [verifyMessage, setVerifyMessage] = useState("");
  const [verifyDevLink, setVerifyDevLink] = useState(() => {
    try { return window.sessionStorage.getItem("bb_dev_verify_link") ?? ""; } catch { return ""; }
  });

  const downloadExport = () => {
    setExportBusy(true);
    try {
      const link = document.createElement("a");
      link.href = withToken("/api/account/export");
      link.download = `blue-book-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      toast("Your JSON export is downloading. Keep it somewhere private.", "success");
    } finally {
      window.setTimeout(() => setExportBusy(false), 800);
    }
  };

  const requestDelete = async () => {
    if (deleteText.trim().toUpperCase() !== "DELETE") return;
    setDeleteBusy(true);
    try {
      await api("/api/account/delete", { method: "POST", body: { confirm: true } });
      await refreshMe();
      setDeleteOpen(false);
      setDeleteText("");
      toast("Account scheduled for deletion. You have 7 days to change your mind.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeleteBusy(false);
    }
  };

  const restore = async () => {
    setRestoreBusy(true);
    try {
      await api("/api/account/restore", { method: "POST", body: {} });
      await refreshMe();
      toast("Welcome back. Your account deletion was cancelled.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setRestoreBusy(false);
    }
  };

  const upgrade = async (event: React.FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(upgradeEmail.trim())) errors.email = "Enter a valid email address, like you@school.edu.";
    if (upgradePassword.length < 8) errors.password = "Use at least 8 characters.";
    if (Object.keys(errors).length > 0) { setUpgradeErrors(errors); return; }
    setUpgradeErrors({});
    setUpgradeError("");
    setUpgradeBusy(true);
    try {
      const result = await api<{ devVerifyLink?: string }>("/api/auth/upgrade", { method: "POST", body: { email: upgradeEmail.trim(), password: upgradePassword }, cache: false, queue: false });
      await refreshMe();
      setUpgradeEmail("");
      setUpgradePassword("");
      if (result.devVerifyLink) {
        setUpgradeDevLink(result.devVerifyLink);
        setVerifyDevLink(result.devVerifyLink);
        try { window.sessionStorage.setItem("bb_dev_verify_link", result.devVerifyLink); } catch { /* ignore */ }
      }
      toast("Your guest notebook is now a full account. Everything is still here.", "success");
    } catch (err) {
      if (err instanceof ApiError && err.fields) setUpgradeErrors(err.fields);
      const message = errorMessage(err);
      if (message) setUpgradeError(message);
    } finally {
      setUpgradeBusy(false);
    }
  };

  const resendVerification = async () => {
    setVerifyError("");
    setVerifyMessage("");
    setVerifyBusy(true);
    try {
      const result = await api<{ message?: string; devLink?: string }>("/api/auth/verify-email/resend", { method: "POST", body: {}, cache: false, queue: false });
      setVerifyMessage(result.message || "Verification email sent. Check your inbox.");
      if (result.devLink) {
        setVerifyDevLink(result.devLink);
        try { window.sessionStorage.setItem("bb_dev_verify_link", result.devLink); } catch { /* ignore */ }
      }
      await refreshMe();
    } catch (err) {
      const message = errorMessage(err);
      if (message) setVerifyError(message);
    } finally {
      setVerifyBusy(false);
    }
  };

  const isGuest = Boolean(user?.isGuest);
  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        {pendingDeletion && (
          <Card className="border-danger/30 bg-danger/[0.04] p-5 sm:p-6" role="alert">
            <h2 className="text-[15px] font-bold text-ink">Deletion is scheduled</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              Requested {formatDateLong(pendingDeletion.requestedAt)}. Your account, notes, cards, and settings will be permanently erased on <strong className="font-semibold text-ink">{formatDateLong(pendingDeletion.dueAt)}</strong>. Until then, everything works normally and you can change your mind.
            </p>
            <Button className="mt-4" loading={restoreBusy} icon={<RotateCcw className="h-4 w-4" />} onClick={restore}>Keep my account</Button>
          </Card>
        )}

        {!isGuest && user?.email && (
          <Card className="p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", user.emailVerified ? "bg-success/15 text-success" : "bg-lemon text-[#12151f]")}>
                {user.emailVerified ? <ShieldCheck className="h-5 w-5" aria-hidden="true" /> : <Bell className="h-5 w-5" aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-bold text-ink">Email address</h2>
                  <Pill tone={user.emailVerified ? "success" : "lemon"}>{user.emailVerified ? "Verified" : "Not verified yet"}</Pill>
                </div>
                <p className="mt-1 break-all text-sm font-semibold text-ink">{user.email}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  {user.emailVerified
                    ? "This email is verified. Password reset links and important account emails can reach it. To change your password, sign out and use Forgot password on the sign-in page."
                    : "Confirm this email so password reset links and important account emails can reach you. Verification does not block sign-in."}
                </p>
                {!user.emailVerified && (
                  <div className="mt-3">
                    {verifyError && <InlineNotice tone="danger" className="mb-2">{verifyError}</InlineNotice>}
                    {verifyMessage && (
                      <InlineNotice tone={verifyDevLink ? "info" : "success"} className="mb-2">
                        {verifyMessage}
                        {verifyDevLink && (
                          <span className="mt-1.5 block text-xs leading-relaxed">
                            No mail service is set up on this server. Development verification link:{" "}
                            <a href={verifyDevLink} className="link break-all font-semibold">Open verification link</a>
                          </span>
                        )}
                      </InlineNotice>
                    )}
                    {!verifyMessage && verifyDevLink && (
                      <InlineNotice tone="info" className="mb-2">
                        No mail service is set up on this server. Development verification link:{" "}
                        <a href={verifyDevLink} className="link break-all font-semibold">Open verification link</a>
                      </InlineNotice>
                    )}
                    <Button variant="secondary" size="sm" loading={verifyBusy} icon={!verifyBusy ? <Bell className="h-3.5 w-3.5" /> : undefined} onClick={() => void resendVerification()}>
                      Resend verification email
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </Card>
        )}

        <Card className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Shield className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <h2 className="text-[15px] font-bold text-ink">What Blue Book stores</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Plain answers, no fine print. Personal content is encrypted at rest with a vetted library (libsodium, XChaCha20-Poly1305). The server cannot read your notes, AI memories, or chat content without the encryption key.</p>
            </div>
          </div>
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {[
              { title: "Your notebook", body: "Notes, backlinks, chunks used for “Ask your notes”, and comments. Encrypted at rest." },
              { title: "Study activity", body: "Decks, cards, review history, quiz attempts, and lecture transcripts. Card and transcript text is encrypted at rest." },
              { title: "AI conversations & memory", body: "Chat messages and saved memories. Encrypted at rest. You can delete any memory or chat thread." },
              { title: "Account details", body: "Email, password hash (never the password), profile, and settings. Encrypted at rest, except the email needed to sign you in." },
            ].map((item) => (
              <div key={item.title} className="rounded-2xl border border-line bg-paper/40 px-4 py-3.5">
                <p className="flex items-center gap-1.5 text-sm font-bold text-ink"><ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden="true" /> {item.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{item.body}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-2xl bg-paper px-4 py-3 text-xs leading-relaxed text-muted">
            <strong className="font-semibold text-ink">What we never do:</strong> sell your data, train AI on your notes, share content without your opt-in, or run ads. Core study features stay free.
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Export everything</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">Download one JSON file with your profile, settings, notes, decks, cards, reviews, quizzes, lectures, events, courses, chats, memories, and module data. It’s yours to keep.</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="secondary" loading={exportBusy} icon={<Download className="h-4 w-4" />} onClick={downloadExport}>Download JSON export</Button>
            <span className="text-xs text-muted">Decrypted so it is readable to you. Store it somewhere safe.</span>
          </div>
        </Card>

        {isGuest && (
          <Card className="p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lemon text-[#12151f]"><User className="h-5 w-5" aria-hidden="true" /></span>
              <div>
                <h2 className="text-[15px] font-bold text-ink">Keep this guest notebook</h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">You’re using guest mode. Add an email and password to sign in on other devices and protect your work. Everything you made stays right where it is.</p>
              </div>
            </div>
            <form onSubmit={upgrade} className="mt-4 space-y-4" noValidate>
              {upgradeError && <InlineNotice tone="danger">{upgradeError}</InlineNotice>}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Email" htmlFor="upgrade-email" error={upgradeErrors.email}>
                  <Input id="upgrade-email" type="email" autoComplete="email" value={upgradeEmail} onChange={(event) => { setUpgradeEmail(event.target.value); setUpgradeErrors((current) => ({ ...current, email: "" })); }} placeholder="you@school.edu" invalid={Boolean(upgradeErrors.email)} />
                </Field>
                <Field label="Password" htmlFor="upgrade-password" error={upgradeErrors.password} hint="At least 8 characters.">
                  <Input id="upgrade-password" type="password" autoComplete="new-password" value={upgradePassword} onChange={(event) => { setUpgradePassword(event.target.value); setUpgradeErrors((current) => ({ ...current, password: "" })); }} placeholder="At least 8 characters" invalid={Boolean(upgradeErrors.password)} />
                </Field>
              </div>
              {upgradeDevLink && (
                <InlineNotice tone="info">
                  No mail service is set up on this server. Development verification link:{" "}
                  <a href={upgradeDevLink} className="link break-all font-semibold">Open verification link</a>
                </InlineNotice>
              )}
              <Button type="submit" loading={upgradeBusy}>Create my login and keep everything</Button>
            </form>
          </Card>
        )}

        <Card className="border-danger/25 p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Delete account</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Deletion removes your account, notes, cards, reviews, quizzes, lectures, chats, memories, and module data after a <strong className="font-semibold text-ink">7-day grace period</strong>. Sign in during those 7 days and the deletion is cancelled. This is not a pause or a deactivation; after 7 days it cannot be undone.
          </p>
          {!pendingDeletion ? (
            <button type="button" onClick={() => { setDeleteText(""); setDeleteOpen(true); }} className="btn-danger mt-4"><Trash2 className="h-4 w-4" /> Request account deletion</button>
          ) : (
            <p className="mt-4 text-sm font-semibold text-ink">Already scheduled. Use “Keep my account” above to cancel.</p>
          )}
        </Card>
      </div>

      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">Signed in as</p>
          <p className="mt-2 text-sm font-bold text-ink">{profile.displayName || "Student"}</p>
          <p className="text-xs text-muted">{user?.isGuest ? "Guest notebook" : user?.email}</p>
          <p className="mt-2 text-xs text-muted">Account created {formatDateLong(user?.createdAt)}</p>
          <Button variant="secondary" size="sm" className="mt-4" icon={<LogOut className="h-4 w-4" />} onClick={async () => { await logout(); toast("Signed out. This device’s offline copy was cleared.", "info"); }}>Sign out</Button>
        </Card>
        <Card className="p-5">
          <p className="section-label">Encryption at rest</p>
          <p className="mt-2 text-xs leading-relaxed text-muted">Blue Book uses libsodium’s XChaCha20-Poly1305 secretbox for personal content. In development, a key is created automatically in <code className="rounded bg-ink/[0.07] px-1 font-mono">data/dev.key</code>. In production, set <code className="rounded bg-ink/[0.07] px-1 font-mono">DATA_ENCRYPTION_KEY</code> on the server. If you lose that key, encrypted data cannot be recovered.</p>
        </Card>
        <Card className="p-5">
          <p className="section-label">AI & privacy</p>
          <p className="mt-2 text-xs leading-relaxed text-muted">With the mock provider, no data leaves this server. With a live provider (including the free no-key provider), only the text needed for your request (plus the context you enabled) is sent to that provider’s API. Check the provider’s data policy before sharing sensitive details.</p>
          <Link to="/settings?tab=ai" className="link mt-2 inline-block text-xs">Manage what AI can see</Link>
        </Card>
      </aside>

      <Modal
        open={deleteOpen}
        onClose={() => { if (!deleteBusy) setDeleteOpen(false); }}
        title="Delete your account?"
        description="There is a 7-day grace period. After that, everything is erased permanently."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteOpen(false)} disabled={deleteBusy}>Cancel</Button>
            <Button variant="danger" loading={deleteBusy} disabled={deleteText.trim().toUpperCase() !== "DELETE"} onClick={requestDelete} icon={!deleteBusy ? <Trash2 className="h-4 w-4" /> : undefined}>Schedule deletion</Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">Before you go, download a JSON export if you want to keep your notes, cards, and records. Your account stays usable during the grace period, and signing in again cancels the deletion.</p>
        <div className="mt-4 rounded-2xl border border-danger/25 bg-danger/[0.04] p-4 text-sm leading-relaxed text-ink">
          <strong className="font-semibold">What will be erased after 7 days:</strong> your profile and login, notes and comments, decks, cards and review history, quizzes, lecture transcripts, calendar events, grades, chats, AI memories, and module data.
        </div>
        <label htmlFor="delete-confirm" className="label mt-4">Type DELETE to confirm</label>
        <Input id="delete-confirm" value={deleteText} onChange={(event) => setDeleteText(event.target.value)} placeholder="DELETE" autoComplete="off" aria-describedby="delete-confirm-hint" />
        <p id="delete-confirm-hint" className="hint">This step is here so you don’t delete your account by accident.</p>
      </Modal>
    </div>
  );
}

/* ============================ SUPPORT CARD =========================== */

function SupportCard() {
  const { profile } = useApp();
  const trusted = profile.trustedContact;
  return (
    <section className="card-ink mt-8 p-5 sm:p-7" aria-labelledby="support-title">
      <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border-[26px] border-[#ffe45c]/85" aria-hidden="true" />
      <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="max-w-2xl">
          <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]"><HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" /> Get help now</p>
          <h2 id="support-title" className="mt-1.5 font-display text-3xl leading-[1.05] sm:text-4xl">Hard moment? You don’t have to study through it.</h2>
          <p className="mt-2 text-sm leading-relaxed text-white/70">
            If you’re thinking about harming yourself or someone else, or you’re in an emergency, pause here. Contact emergency services or a crisis line right away, and reach out to someone you trust. Blue Book’s AI will stop study tasks and check in with you, but it is not a counselor and cannot promise confidentiality.
          </p>
          {trusted?.name && trusted?.phone && (
            <p className="mt-3 inline-flex flex-wrap items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white">
              Your trusted contact: {trusted.name}
              <a href={`tel:${trusted.phone.replace(/[^\d+]/g, "")}`} className="text-[#ffe45c] underline underline-offset-2">{trusted.phone}</a>
            </p>
          )}
          {!trusted?.name && <p className="mt-2 text-xs text-white/50">Add a trusted contact in your Profile tab so their number appears here and in safety check-ins.</p>}
        </div>
        <div className="grid shrink-0 grid-cols-2 gap-2.5 sm:grid-cols-3 lg:w-[380px]">
          <a href="tel:988" className="flex flex-col rounded-2xl bg-[#fbf8f0] px-4 py-3.5 text-[#12151f] transition hover:-translate-y-0.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#5a6070]">US · call</span>
            <span className="font-display text-3xl leading-none">988</span>
            <span className="mt-1 text-[10px] text-[#5a6070]">Crisis Lifeline</span>
          </a>
          <a href="sms:988" className="flex flex-col rounded-2xl border border-white/25 px-4 py-3.5 text-white transition hover:bg-[#ffe45c] hover:text-[#12151f]">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] opacity-65">US · text</span>
            <span className="font-display text-3xl leading-none">988</span>
            <span className="mt-1 text-[10px] opacity-70">24/7, free</span>
          </a>
          <a href="tel:911" className="col-span-2 flex flex-col rounded-2xl border border-white/25 px-4 py-3.5 text-white transition hover:bg-[#ffe45c] hover:text-[#12151f] sm:col-span-1">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] opacity-65">Emergency</span>
            <span className="font-display text-3xl leading-none">911</span>
            <span className="mt-1 text-[10px] opacity-70">Immediate danger</span>
          </a>
        </div>
      </div>
      <div className="relative z-10 mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/55">
        <a href="https://findahelpline.com" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-white"><Globe className="h-3.5 w-3.5" aria-hidden="true" /> Outside the US? Find a helpline</a>
        <span className="inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" aria-hidden="true" /> If you can, move near another person and stay with them.</span>
      </div>
    </section>
  );
}
