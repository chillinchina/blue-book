import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Loader2, MailCheck, XCircle } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { useApp } from "../context/AppContext";
import { InlineNotice } from "../components/ui";
import { LogoMark } from "../components/Logo";
import { useDocumentTitle } from "../lib/hooks";

/** Confirms an email address from the 24-hour verification link. */
export default function VerifyEmailPage() {
  useDocumentTitle("Verify email");
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const { status, refreshMe } = useApp();
  const [state, setState] = useState<"working" | "done" | "error">(token ? "working" : "error");
  const [message, setMessage] = useState(token ? "" : "This verification link is missing its token. Open the link from your email again.");
  const [email, setEmail] = useState("");
  const startedRef = useRef(false);
  const statusRef = useRef(status);
  const refreshMeRef = useRef(refreshMe);
  statusRef.current = status;
  refreshMeRef.current = refreshMe;

  useEffect(() => {
    if (!token || startedRef.current) return;
    startedRef.current = true;
    let active = true;
    (async () => {
      try {
        const result = await api<{ verified: boolean; email: string }>("/api/auth/verify-email", { method: "POST", body: { token }, cache: false, queue: false });
        if (!active) return;
        setEmail(result.email);
        setState("done");
        // The auth status can change while this request is in flight (loading → authed).
        // Read it from a ref so the result is never dropped.
        if (statusRef.current === "authed") await refreshMeRef.current();
      } catch (err) {
        if (!active) return;
        setMessage(errorMessage(err));
        setState("error");
      }
    })();
    return () => { active = false; };
  }, [token]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-paper px-4 py-10">
      <div className="w-full max-w-[460px]">
        <Link to="/" className="mb-5 inline-flex items-center gap-2.5">
          <LogoMark className="h-10 w-10" />
          <span className="font-display text-2xl leading-none text-ink">Blue Book</span>
        </Link>
        <div className="card overflow-hidden">
          <div className="border-b border-line bg-paper/60 px-5 py-5 sm:px-6">
            <p className="section-label mb-1.5">Email verification</p>
            <h1 className="font-display text-[2.1rem] leading-[1.05] text-ink">
              {state === "working" ? "Checking your link…" : state === "done" ? "Email verified." : "This link did not work."}
            </h1>
          </div>
          <div className="p-5 sm:p-6">
            {state === "working" && (
              <p className="flex items-center gap-2.5 text-sm text-muted" role="status"><Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" /> One moment while we confirm your email.</p>
            )}
            {state === "done" && (
              <div>
                <InlineNotice tone="success">
                  <span className="inline-flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> <span>{email ? <><strong className="font-semibold">{email}</strong> is confirmed.</> : "Your email is confirmed."} Password reset and account emails can now reach you.</span></span>
                </InlineNotice>
                <Link to="/" className="btn-primary mt-4 w-full">Continue to Blue Book</Link>
              </div>
            )}
            {state === "error" && (
              <div>
                <InlineNotice tone="danger">
                  <span className="inline-flex items-start gap-2"><XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {message || "This verification link is expired or was already used."}</span>
                </InlineNotice>
                <p className="mt-3 text-sm leading-relaxed text-muted">Sign in and open Settings → Privacy &amp; data to send a fresh verification email.</p>
                <Link to="/" className="btn-primary mt-4 w-full">Go to sign in</Link>
              </div>
            )}
          </div>
        </div>
        <p className="mt-4 flex items-start gap-2 px-1 text-[11px] leading-relaxed text-muted">
          <MailCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>Verification links work once and expire after 24 hours.</span>
        </p>
        <Link to="/" className="mt-3 inline-flex items-center gap-1.5 px-1 text-xs font-semibold text-muted hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to sign in</Link>
      </div>
    </div>
  );
}
