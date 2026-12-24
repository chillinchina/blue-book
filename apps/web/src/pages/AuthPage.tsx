import React, { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import {
  ArrowRight, Eye, EyeOff, Flame, GraduationCap, Layers, Mic, ShieldCheck, Sparkles, Check, WifiOff,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { ApiError, api, errorMessage } from "../lib/api";
import { Button, Field, Input, InlineNotice } from "../components/ui";
import { LogoMark } from "../components/Logo";
import { useDocumentTitle } from "../lib/hooks";
import { cn } from "../lib/utils";

type Mode = "signin" | "register";

export default function AuthPage() {
  useDocumentTitle("Sign in");
  const { status, login, register, continueAsGuest } = useApp();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [withSample, setWithSample] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState<"form" | "guest" | "demo" | null>(null);
  const [error, setError] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotError, setForgotError] = useState("");
  const [forgotMessage, setForgotMessage] = useState("");
  const [forgotDevLink, setForgotDevLink] = useState("");

  if (status === "authed") return <Navigate to="/" replace />;

  const resetErrors = () => {
    setError("");
    setFields({});
  };

  const handleError = (err: unknown) => {
    if (err instanceof ApiError) {
      setFields(err.fields ?? {});
      setError(err.message);
    } else {
      setError(errorMessage(err));
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    resetErrors();
    const nextFields: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) nextFields.email = "Enter a valid email address, like you@school.edu.";
    if (password.length < 8) nextFields.password = "Use at least 8 characters for your password.";
    if (mode === "register" && displayName.trim().length > 80) nextFields.displayName = "Keep your name under 80 characters.";
    if (Object.keys(nextFields).length > 0) {
      setFields(nextFields);
      setError("Check the highlighted fields and try again.");
      return;
    }
    setBusy("form");
    try {
      if (mode === "signin") await login(email.trim(), password);
      else {
        const result = await register({ email: email.trim(), password, displayName: displayName.trim() || undefined, withSample });
        if (result.devVerifyLink) {
          try { window.sessionStorage.setItem("bb_dev_verify_link", result.devVerifyLink); } catch { /* ignore */ }
        }
      }
      navigate("/", { replace: true });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(null);
    }
  };

  const runGuest = async () => {
    resetErrors();
    setBusy("guest");
    try {
      await continueAsGuest();
      navigate("/", { replace: true });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(null);
    }
  };

  const runDemo = async () => {
    resetErrors();
    setBusy("demo");
    try {
      setEmail("demo@bluebook.app");
      setPassword("bluebook123");
      await login("demo@bluebook.app", "bluebook123");
      navigate("/", { replace: true });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(null);
    }
  };

  const requestReset = async () => {
    setForgotError("");
    setForgotMessage("");
    setForgotDevLink("");
    setFields({});
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFields({ email: "Enter a valid email address, like you@school.edu." });
      return;
    }
    setForgotBusy(true);
    try {
      const result = await api<{ message?: string; devLink?: string }>("/api/auth/forgot-password", {
        method: "POST",
        body: { email: email.trim() },
        cache: false,
        queue: false,
      });
      setForgotMessage(result.message || "If an account exists for that email, a password reset link is on its way.");
      if (result.devLink) setForgotDevLink(result.devLink);
    } catch (err) {
      setForgotError(errorMessage(err));
    } finally {
      setForgotBusy(false);
    }
  };

  const closeForgot = () => {
    setForgotOpen(false);
    setForgotError("");
    setForgotMessage("");
    setForgotDevLink("");
    resetErrors();
  };

  return (
    <div className="min-h-dvh bg-paper lg:grid lg:grid-cols-[1.08fr_0.92fr]">
      {/* ------------------------------ Hero ------------------------------ */}
      <section className="relative overflow-hidden bg-[#12151f] px-5 pb-10 pt-5 text-[#f4f1ea] sm:px-8 sm:pb-12 sm:pt-7 lg:flex lg:min-h-dvh lg:flex-col lg:justify-between lg:px-12 lg:py-9 xl:px-16">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-primary opacity-80 blur-[2px]" aria-hidden="true" />
        <div className="pointer-events-none absolute right-16 top-16 h-24 w-24 rounded-full bg-[#ffe45c]" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-28 -left-20 h-72 w-72 rounded-full border-[28px] border-[#ff7a59]/80" aria-hidden="true" />
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: "radial-gradient(#fff 1px, transparent 1px)", backgroundSize: "18px 18px" }}
          aria-hidden="true"
        />

        <div className="relative z-10 flex items-center justify-between">
          <span className="inline-flex items-center gap-2.5">
            <LogoMark className="h-10 w-10" />
            <span className="flex flex-col leading-none">
              <span className="font-display text-[1.8rem] leading-none">Blue Book</span>
              <span className="mt-1 text-[9px] font-bold uppercase tracking-[0.22em] text-white/55">study, calmly</span>
            </span>
          </span>
          <span className="hidden items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[11px] font-semibold text-white/75 sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-[#b9e6d3]" /> Free core tools · no upgrade nags
          </span>
        </div>

        <div className="relative z-10 mt-10 max-w-[620px] lg:mt-8">
          <p className="mb-4 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-[#ffe45c]">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> The all-in-one college notebook
          </p>
          <h1 className="font-display text-[3.2rem] leading-[0.94] tracking-[-0.015em] sm:text-[4.2rem] lg:text-[4.6rem] xl:text-[5.2rem]">
            Your whole semester, in one <span className="relative inline-block text-[#ffe45c]">blue book.<svg className="absolute -bottom-2 left-0 h-3 w-full text-[#ff7a59]" viewBox="0 0 300 12" preserveAspectRatio="none" aria-hidden="true"><path d="M2 9C60 2 150 2 298 7" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" /></svg></span>
          </h1>
          <p className="mt-7 max-w-lg text-[15px] leading-relaxed text-white/72 sm:text-base">
            Record a lecture. Get notes, flashcards, a practice quiz, and a review reminder. Plan meals, track grades, prep for your career. Built for one hand on your phone at 1 a.m.
          </p>

          <ul className="mt-7 grid gap-3 text-sm text-white/85 sm:grid-cols-2">
            {[
              { icon: Mic, text: "Lecture → notes → cards → quiz → calendar" },
              { icon: Sparkles, text: "Hints first. Full solutions when you ask." },
              { icon: ShieldCheck, text: "Encrypted notes. You control what AI sees." },
              { icon: WifiOff, text: "Works offline. Syncs when you reconnect." },
            ].map((item) => (
              <li key={item.text} className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white/10 text-[#ffe45c]">
                  <item.icon className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="leading-snug">{item.text}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Floating product preview cards */}
        <div className="relative z-10 mt-10 hidden h-[190px] select-none sm:block lg:mt-6" aria-hidden="true">
          <div className="absolute left-0 top-2 w-[245px] -rotate-3 rounded-2xl border border-white/10 bg-[#fbf8f0] p-4 text-[#12151f] shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-[#ffe45c] px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider">Due now · 24 cards</span>
              <Flame className="h-4 w-4 text-[#ff7a59]" />
            </div>
            <p className="mt-3 text-[11px] font-bold uppercase tracking-wider text-[#6b7180]">Cell Biology · BIOL 201</p>
            <p className="mt-1 text-base font-bold leading-snug">What does the spindle checkpoint wait for before anaphase?</p>
            <div className="mt-3 flex gap-1.5">
              <span className="rounded-lg bg-[#12151f]/5 px-2 py-1 text-[10px] font-semibold">Again</span>
              <span className="rounded-lg bg-[#12151f]/5 px-2 py-1 text-[10px] font-semibold">Hard</span>
              <span className="rounded-lg bg-[#1f4bff] px-2 py-1 text-[10px] font-semibold text-white">Good</span>
              <span className="rounded-lg bg-[#12151f]/5 px-2 py-1 text-[10px] font-semibold">Easy</span>
            </div>
          </div>
          <div className="absolute left-[228px] top-10 w-[220px] rotate-2 rounded-2xl border border-white/10 bg-[#fbf8f0] p-4 text-[#12151f] shadow-2xl xl:left-[270px]">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#1f4bff] text-white"><Mic className="h-3.5 w-3.5" /></span>
              <div>
                <p className="text-[11px] font-bold">Lecture 7 · Mitosis</p>
                <p className="text-[9px] text-[#6b7180]">10:00 · transcript ready</p>
              </div>
            </div>
            <div className="mt-3 flex h-7 items-end gap-[3px]">
              {[5, 10, 18, 12, 22, 28, 14, 20, 9, 25, 16, 11, 21, 8, 15, 24, 10, 6].map((h, i) => (
                <span key={i} className={cn("w-1.5 rounded-full", i < 11 ? "bg-[#1f4bff]" : "bg-[#1f4bff]/20")} style={{ height: `${h}px` }} />
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-1">
              <span className="rounded-full bg-[#b9e6d3] px-2 py-0.5 text-[9px] font-bold">8 cards made</span>
              <span className="rounded-full bg-[#ffd6c9] px-2 py-0.5 text-[9px] font-bold">Quiz ready</span>
              <span className="rounded-full bg-[#d6ccff] px-2 py-0.5 text-[9px] font-bold">Review Thu 5pm</span>
            </div>
          </div>
          <div className="absolute right-0 top-0 hidden w-[165px] rotate-6 rounded-2xl bg-[#ffe45c] p-3.5 text-[#12151f] shadow-2xl xl:block">
            <p className="text-[9px] font-bold uppercase tracking-[0.15em]">Today’s plan</p>
            <p className="mt-1.5 text-sm font-bold leading-snug">Start Problem Set 3: draw the graph first.</p>
            <p className="mt-2 text-[10px] font-medium text-[#12151f]/65">25 focused minutes is enough for step one.</p>
          </div>
        </div>

        <div className="relative z-10 mt-8 hidden items-center gap-4 text-[11px] font-medium text-white/45 lg:flex">
          <span className="inline-flex items-center gap-1.5"><GraduationCap className="h-3.5 w-3.5" /> Built with students, not for their data</span>
          <span>·</span>
          <span>No ads. No streaks that punish rest.</span>
        </div>
      </section>

      {/* ------------------------------ Form ------------------------------ */}
      <section className="flex items-center justify-center px-4 py-9 sm:px-6 lg:min-h-dvh lg:px-10" aria-labelledby="auth-heading">
        <div className="w-full max-w-[430px]">
          <div className="mb-6 lg:hidden">
            <p className="section-label mb-1.5">Welcome</p>
            <h2 id="auth-heading" className="font-display text-4xl leading-none text-ink">Pick up where you left off.</h2>
          </div>

          <div className="card overflow-hidden">
            <div className="grid grid-cols-2 border-b border-line bg-paper/60 p-1.5" role="tablist" aria-label="Account options">
              {(["signin", "register"] as Mode[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={mode === item}
                  onClick={() => {
                    setMode(item);
                    closeForgot();
                  }}
                  className={cn("rounded-xl px-3 py-2.5 text-sm font-semibold transition", mode === item ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink")}
                >
                  {item === "signin" ? "Sign in" : "Create account"}
                </button>
              ))}
            </div>

            {forgotOpen ? (
              <form onSubmit={(event) => { event.preventDefault(); void requestReset(); }} className="space-y-4 p-5 sm:p-6" noValidate>
                <div>
                  <p className="section-label mb-1.5">Account recovery</p>
                  <h2 className="font-display text-[2.1rem] leading-[1.05] text-ink">Forgot your password?</h2>
                  <p className="mt-2 text-sm leading-relaxed text-muted">Enter your account email and we will send a one-hour link to choose a new password.</p>
                </div>
                {forgotError && <InlineNotice tone="danger">{forgotError}</InlineNotice>}
                {forgotMessage && (
                  <InlineNotice tone={forgotDevLink ? "info" : "success"}>
                    {forgotMessage}
                    {forgotDevLink && (
                      <span className="mt-2 block text-xs leading-relaxed">
                        This server has no mail service set up, so here is the development reset link:{" "}
                        <a href={forgotDevLink} className="link break-all font-semibold">Open reset link</a>
                      </span>
                    )}
                  </InlineNotice>
                )}
                <Field label="Email" htmlFor="forgot-email" error={fields.email}>
                  <Input id="forgot-email" name="email" type="email" inputMode="email" autoComplete="email" placeholder="you@school.edu" value={email} onChange={(event) => { setEmail(event.target.value); setFields({}); setForgotError(""); }} invalid={Boolean(fields.email)} required />
                </Field>
                <Button type="submit" className="w-full" size="lg" loading={forgotBusy} icon={!forgotBusy ? <ArrowRight className="h-4 w-4" /> : undefined}>
                  Send reset link
                </Button>
                <button type="button" onClick={closeForgot} className="w-full text-center text-xs font-semibold text-muted transition hover:text-ink">
                  Back to sign in
                </button>
              </form>
            ) : (
            <form onSubmit={submit} className="space-y-4 p-5 sm:p-6" noValidate>
              <div className="hidden lg:block">
                <p className="section-label mb-1.5">{mode === "signin" ? "Welcome back" : "Start fresh"}</p>
                <h2 id="auth-heading" className="font-display text-[2.1rem] leading-[1.05] text-ink">
                  {mode === "signin" ? "Pick up where you left off." : "A calmer semester starts here."}
                </h2>
              </div>

              {error && (
                <InlineNotice tone="danger" className="animate-fade-up">
                  {error}
                </InlineNotice>
              )}

              {mode === "register" && (
                <Field label="What should we call you?" htmlFor="displayName" error={fields.displayName} optional>
                  <Input id="displayName" name="displayName" autoComplete="nickname" placeholder="Alex" value={displayName} onChange={(event) => setDisplayName(event.target.value)} invalid={Boolean(fields.displayName)} maxLength={80} />
                </Field>
              )}

              <Field label="Email" htmlFor="email" error={fields.email}>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="you@school.edu"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  invalid={Boolean(fields.email)}
                  aria-describedby={fields.email ? "email-error" : undefined}
                  required
                />
              </Field>

              <Field label="Password" htmlFor="password" error={fields.password} hint={mode === "register" ? "At least 8 characters. A short passphrase works well." : undefined}>
                <div className="relative">
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={mode === "signin" ? "current-password" : "new-password"}
                    placeholder={mode === "register" ? "At least 8 characters" : "Your password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    invalid={Boolean(fields.password)}
                    className="pr-11"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition hover:bg-ink/[0.05] hover:text-ink"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </Field>

              {mode === "signin" && (
                <div className="flex justify-end">
                  <button type="button" onClick={() => { setForgotOpen(true); resetErrors(); setForgotError(""); setForgotMessage(""); setForgotDevLink(""); }} className="text-xs font-semibold text-primary underline decoration-primary/30 underline-offset-2 transition hover:decoration-primary">
                    Forgot password?
                  </button>
                </div>
              )}

              {mode === "register" && (
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-paper/50 px-3.5 py-3">
                  <input type="checkbox" checked={withSample} onChange={(event) => setWithSample(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
                  <span className="text-xs leading-relaxed">
                    <span className="block font-semibold text-ink">Start with a sample semester</span>
                    <span className="mt-0.5 block text-muted">Four classes, notes, and a meal plan you can edit or delete. Lectures, flashcards, and quizzes stay empty for you to fill. Uncheck for a blank notebook.</span>
                  </span>
                </label>
              )}

              <Button type="submit" className="w-full" size="lg" loading={busy === "form"} icon={busy === "form" ? undefined : <ArrowRight className="h-4 w-4" />}>
                {mode === "signin" ? "Sign in" : "Create my Blue Book"}
              </Button>

              {mode === "signin" && (
                <button type="button" onClick={runDemo} disabled={Boolean(busy)} className="flex w-full items-center justify-between gap-2 rounded-xl border border-dashed border-line bg-paper/50 px-3.5 py-2.5 text-left text-xs transition hover:border-primary/40 hover:bg-paper disabled:opacity-60">
                  <span>
                    <span className="block font-semibold text-ink">Just looking? Open the demo account</span>
                    <span className="mt-0.5 block text-muted">demo@bluebook.app · bluebook123 · full sample semester</span>
                  </span>
                  {busy === "demo" ? <span className="text-[11px] font-semibold text-primary">Opening…</span> : <ArrowRight className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />}
                </button>
              )}
            </form>
            )}

            <div className="border-t border-line bg-paper/40 px-5 py-4 sm:px-6">
              <div className="flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">
                <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
              </div>
              <Button variant="secondary" className="mt-3 w-full" onClick={runGuest} loading={busy === "guest"} icon={busy === "guest" ? undefined : <Sparkles className="h-4 w-4 text-primary" />}>
                Continue as a guest
              </Button>
              <p className="mt-2.5 text-center text-[11px] leading-relaxed text-muted">
                No email needed. Guest mode starts with the sample semester. You can add an email later in Settings and keep everything.
              </p>
            </div>
          </div>

          <div className="mt-5 flex items-start gap-2 px-1 text-[11px] leading-relaxed text-muted">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
            <p>
              Notes, AI memory, and account details are encrypted at rest. Core study tools are free and never push an upgrade. We do not sell your data or train on your notes.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-faint">
            <span className="inline-flex items-center gap-1"><Check className="h-3 w-3 text-success" /> No Google sign-in in v1</span>
            <span className="inline-flex items-center gap-1"><Check className="h-3 w-3 text-success" /> Export everything as JSON</span>
            <span className="inline-flex items-center gap-1"><Layers className="h-3 w-3 text-primary" /> Installable on your phone</span>
          </div>
        </div>
      </section>
    </div>
  );
}
