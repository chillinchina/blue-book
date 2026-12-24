import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { useApp } from "../context/AppContext";
import { Button, Field, InlineNotice, Input } from "../components/ui";
import { LogoMark } from "../components/Logo";
import { useDocumentTitle } from "../lib/hooks";

/** Landing page for the one-hour password reset link sent by email. */
export default function ResetPasswordPage() {
  useDocumentTitle("Reset password");
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const { status, refreshMe } = useApp();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const next: Record<string, string> = {};
    if (!token) next.token = "This reset link has no token.";
    if (password.length < 8) next.password = "Use at least 8 characters for your password.";
    if (confirm !== password) next.confirm = "The two passwords do not match.";
    if (Object.keys(next).length > 0) { setErrors(next); return; }
    setErrors({});
    setBusy(true);
    try {
      const result = await api<{ message?: string }>("/api/auth/reset-password", { method: "POST", body: { token, password }, cache: false, queue: false });
      setDone(result.message || "Your password was changed. Sign in with your new password.");
      if (status === "authed") await refreshMe();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-paper px-4 py-10">
      <div className="w-full max-w-[460px]">
        <Link to="/" className="mb-5 inline-flex items-center gap-2.5">
          <LogoMark className="h-10 w-10" />
          <span className="font-display text-2xl leading-none text-ink">Blue Book</span>
        </Link>
        <div className="card overflow-hidden">
          <div className="border-b border-line bg-paper/60 px-5 py-5 sm:px-6">
            <p className="section-label mb-1.5">Account recovery</p>
            <h1 className="font-display text-[2.1rem] leading-[1.05] text-ink">Choose a new password.</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">Your other sessions are signed out when the password changes. Notes, cards, and classes stay exactly as they are.</p>
          </div>
          <div className="p-5 sm:p-6">
            {done ? (
              <div>
                <InlineNotice tone="success">
                  <span className="inline-flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {done}</span>
                </InlineNotice>
                <Link to="/" className="btn-primary mt-4 w-full">Go to sign in</Link>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-4" noValidate>
                {!token && <InlineNotice tone="danger">This link is missing its reset token. Open the link from your reset email again, or request a new one from the sign-in page.</InlineNotice>}
                {error && <InlineNotice tone="danger">{error}</InlineNotice>}
                <Field label="New password" htmlFor="reset-password" error={errors.password} hint="At least 8 characters. A short passphrase works well.">
                  <div className="relative">
                    <Input
                      id="reset-password"
                      type={show ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      onChange={(event) => { setPassword(event.target.value); setErrors((current) => ({ ...current, password: "" })); }}
                      placeholder="At least 8 characters"
                      invalid={Boolean(errors.password)}
                      className="pr-11"
                      maxLength={200}
                      required
                    />
                    <button type="button" onClick={() => setShow((value) => !value)} className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition hover:bg-ink/[0.05] hover:text-ink" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
                      {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </Field>
                <Field label="Confirm new password" htmlFor="reset-confirm" error={errors.confirm}>
                  <Input id="reset-confirm" type={show ? "text" : "password"} autoComplete="new-password" value={confirm} onChange={(event) => { setConfirm(event.target.value); setErrors((current) => ({ ...current, confirm: "" })); }} placeholder="Type it again" invalid={Boolean(errors.confirm)} maxLength={200} required />
                </Field>
                <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!token} icon={!busy ? <KeyRound className="h-4 w-4" /> : undefined}>Change my password</Button>
              </form>
            )}
          </div>
        </div>
        <p className="mt-4 flex items-start gap-2 px-1 text-[11px] leading-relaxed text-muted">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
          <span>Reset links work once and expire after 1 hour. If this one has expired, <Link to="/" className="link">request a new link</Link> from the sign-in page.</span>
        </p>
        <Link to="/" className="mt-3 inline-flex items-center gap-1.5 px-1 text-xs font-semibold text-muted hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to sign in</Link>
      </div>
    </div>
  );
}
