import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, Copy, MessageSquare, Pencil, Send, Users, Wifi, WifiOff, ShieldCheck } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { Button, Card, ErrorState, InlineNotice, LoadingState, Pill } from "../components/ui";
import { Wordmark } from "../components/Logo";
import { cn, initials, timeAgo } from "../lib/utils";

interface SharedNote {
  id: string; title: string; contentHtml: string; text?: string; updatedAt: string;
  comments: { id: string; authorName: string; body: string; createdAt: string }[];
}
interface Peer { clientId: number; name: string; color: string; isSelf: boolean }

const PEER_COLORS = ["#1f4bff", "#e0613d", "#1f8a68", "#7651d8", "#b06c06", "#c2417b", "#0e7490"];

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) hash = (hash * 31 + value.charCodeAt(index)) | 0;
  return Math.abs(hash);
}

function plainTextFromHtml(html: string): string {
  try {
    return new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
  } catch {
    return html.replace(/<[^>]+>/g, " ");
  }
}

/**
 * Shared note room. Edits save over HTTPS after a short pause, and the room polls
 * for new text and comments every few seconds. It works with or without WebSockets.
 */
export default function CollabPage() {
  const { token } = useParams<{ token: string }>();
  const { profile, status } = useApp();
  useDocumentTitle("Shared note");
  const { data, loading, error, reload } = useApi<{ note: SharedNote }>(token ? `/api/shared/${token}` : null, [token], { cache: false });
  const note = data?.note;

  const [name, setName] = useState(() => {
    try { return window.sessionStorage.getItem("bb_collab_name") ?? ""; } catch { return ""; }
  });
  const [nameError, setNameError] = useState("");
  const [joined, setJoined] = useState(false);

  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [conn, setConn] = useState<"connecting" | "connected" | "disconnected">("connecting");
  const [updatedAt, setUpdatedAt] = useState("");
  const [comments, setComments] = useState<SharedNote["comments"]>([]);
  const [commentText, setCommentText] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState("");
  const [copied, setCopied] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef("");
  const savedRef = useRef("");
  const pendingRef = useRef(false);
  const saveFailedRef = useRef(false);
  const savingRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const saveRef = useRef<(value: string) => void>(() => undefined);

  useEffect(() => {
    if (profile.displayName && !name) setName(profile.displayName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.displayName]);

  // Load the current shared text when the visitor joins the room.
  useEffect(() => {
    if (!joined || !note) return;
    const initial = note.text ?? plainTextFromHtml(note.contentHtml ?? "");
    textRef.current = initial;
    savedRef.current = initial;
    pendingRef.current = false;
    saveFailedRef.current = false;
    setPending(false);
    setSaveFailed(false);
    setText(initial);
    setComments(note.comments ?? []);
    setUpdatedAt(note.updatedAt ?? "");
    setLoaded(true);
    setConn("connected");
    return () => {
      setLoaded(false);
    };
  }, [joined, note]);

  const scheduleSave = useCallback((delay: number) => {
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      if (pendingRef.current && textRef.current !== savedRef.current) void saveRef.current(textRef.current);
    }, delay);
  }, []);

  const saveNow = useCallback(async (value: string) => {
    if (!token || savingRef.current) return;
    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    savingRef.current = true;
    setSaving(true);
    let failed = false;
    try {
      const result = await api<{ ok: boolean; updatedAt: string }>(`/api/shared/${token}`, {
        method: "PUT",
        body: { text: value },
        cache: false,
        queue: false,
      });
      savedRef.current = value;
      saveFailedRef.current = false;
      setSaveFailed(false);
      if (textRef.current === value) {
        pendingRef.current = false;
        setPending(false);
      }
      if (result.updatedAt) setUpdatedAt(result.updatedAt);
      setConn("connected");
    } catch {
      failed = true;
      saveFailedRef.current = true;
      setSaveFailed(true);
      setConn("disconnected");
      setPending(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    // Retry failed saves, or save again if the text changed while the request was in flight.
    if (failed) {
      scheduleSave(3000);
    } else if (pendingRef.current && textRef.current !== savedRef.current) {
      scheduleSave(900);
    }
  }, [token, scheduleSave]);

  useEffect(() => {
    saveRef.current = saveNow;
  }, [saveNow]);

  // Poll shared text and comments so other editors see changes within a few seconds.
  useEffect(() => {
    if (!joined || !token || !note) return;
    let active = true;
    const poll = async () => {
      try {
        const fresh = await api<{ note: SharedNote }>(`/api/shared/${token}`, { cache: false, queue: false });
        if (!active) return;
        setConn("connected");
        const freshText = fresh.note.text ?? "";
        if (freshText !== savedRef.current && !pendingRef.current && textRef.current === savedRef.current) {
          savedRef.current = freshText;
          textRef.current = freshText;
          setText(freshText);
        }
        if (fresh.note.updatedAt) setUpdatedAt(fresh.note.updatedAt);
        setComments(fresh.note.comments ?? []);
        // If an earlier save failed, the next successful poll also retries it.
        if (pendingRef.current && !savingRef.current && textRef.current !== savedRef.current && !retryTimerRef.current) {
          void saveRef.current(textRef.current);
        }
      } catch {
        if (active) setConn("disconnected");
      }
    };
    const timer = window.setInterval(() => void poll(), 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [joined, token, note]);

  // Flush a pending edit when the page closes or moves to another note.
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      if (pendingRef.current && token && textRef.current !== savedRef.current) {
        const body = JSON.stringify({ text: textRef.current });
        // keepalive requests are limited to 64 KB by browsers; larger notes rely on the debounced save.
        if (body.length <= 60_000) {
          void fetch(`/api/shared/${token}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body,
            keepalive: true,
          }).catch(() => undefined);
        }
      }
      pendingRef.current = false;
    };
  }, [token]);

  const join = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setNameError("Add a name so others know who is typing.");
      return;
    }
    if (name.trim().length > 40) {
      setNameError("Keep your name under 40 characters.");
      return;
    }
    try { window.sessionStorage.setItem("bb_collab_name", name.trim()); } catch { /* ignore */ }
    setNameError("");
    setJoined(true);
  };

  const onLocalChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = event.target.value;
    setText(next);
    textRef.current = next;
    pendingRef.current = true;
    saveFailedRef.current = false;
    setPending(true);
    setSaveFailed(false);
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void saveRef.current(textRef.current);
    }, 900);
  };

  const postComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token) return;
    const body = commentText.trim();
    if (!body) { setCommentError("Write a comment first."); return; }
    setCommentError("");
    setCommentBusy(true);
    try {
      await api(`/api/shared/${token}/comments`, { method: "POST", body: { body, authorName: name.trim() || "Guest" }, cache: false, queue: false });
      const fresh = await api<{ comments: SharedNote["comments"] }>(`/api/shared/${token}/comments`, { cache: false, queue: false });
      setComments(fresh.comments ?? []);
      setCommentText("");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setCommentError(message);
    } finally {
      setCommentBusy(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const wordCount = useMemo(() => (text.match(/\b[\w'-]+\b/g) ?? []).length, [text]);
  const peers = useMemo<Peer[]>(() => [{ clientId: 1, name: name.trim() || "You", color: PEER_COLORS[0], isSelf: true }], [name]);

  /* ----------------------------- Render ----------------------------- */
  if (loading && !data) {
    return (
      <div className="min-h-dvh bg-paper px-4 py-10">
        <div className="mx-auto max-w-2xl"><LoadingState rows={3} label="Opening the shared note" /></div>
      </div>
    );
  }

  if (error || !note) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-paper px-4 py-10">
        <div className="w-full max-w-lg text-center">
          <Wordmark className="mb-6 justify-center" />
          <ErrorState message={error || "This shared link is not active."} onRetry={reload} />
          <p className="mt-4 text-sm leading-relaxed text-muted">Ask the owner for a fresh link. Links stop working when the owner resets them or deletes the note.</p>
          <Link to={status === "authed" ? "/" : "/"} className="btn-secondary mt-5"><ArrowLeft className="h-4 w-4" /> Back to Blue Book</Link>
        </div>
      </div>
    );
  }

  /* ------------------------- Name gate ------------------------------- */
  if (!joined) {
    return (
      <div className="min-h-dvh bg-paper">
        <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 py-6 sm:px-6">
          <div className="flex items-center justify-between">
            <Link to="/" aria-label="Blue Book home"><Wordmark /></Link>
            <Link to={status === "authed" ? "/notes" : "/"} className="link text-sm">Back to Blue Book</Link>
          </div>
          <div className="flex flex-1 items-center justify-center py-10">
            <div className="w-full max-w-lg">
              <div className="card-ink p-6 sm:p-8">
                <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]"><Users className="h-3.5 w-3.5" /> Shared note</p>
                <h1 className="mt-2 font-display text-4xl leading-[1.02] sm:text-5xl">“{note.title}”</h1>
                <p className="mt-3 text-sm leading-relaxed text-white/70">You’ve been invited to edit this note with other people. Add your name so comments make sense.</p>
              </div>
              <Card className="mt-4 p-5 sm:p-6">
                <form onSubmit={join} noValidate>
                  <label htmlFor="collab-name" className="label">Your name</label>
                  <input id="collab-name" value={name} onChange={(event) => { setName(event.target.value); setNameError(""); }} placeholder="e.g. Sam" maxLength={40} className={cn("input", nameError && "input-error")} autoFocus aria-invalid={Boolean(nameError)} aria-describedby={nameError ? "collab-name-error" : "collab-name-hint"} />
                  {nameError ? <p id="collab-name-error" className="error-text" role="alert">{nameError}</p> : <p id="collab-name-hint" className="hint">Only people with this link can open the room. Your name shows on your comments.</p>}
                  <Button type="submit" size="lg" className="mt-4 w-full">Join the note <ArrowRight className="h-4 w-4" /></Button>
                </form>
                <div className="mt-5 border-t border-line pt-4 text-xs leading-relaxed text-muted">
                  <p className="font-semibold text-ink">What to expect</p>
                  <ul className="mt-1.5 space-y-1">
                    <li>• Changes save after a short pause, and other editors see them within a few seconds.</li>
                    <li>• The room edits as plain text. Formatting, equations, and drawings stay in the original note; when edits happen here, the owner’s note is updated with the text as simple paragraphs.</li>
                    <li>• Anyone with the link can view, edit, and comment. Be careful about personal details.</li>
                  </ul>
                </div>
              </Card>
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* --------------------------- Room view ----------------------------- */
  const connLabel = saving || (pending && !saveFailed)
    ? "Saving…"
    : pending && saveFailed
      ? "Not saved — retrying…"
      : conn === "connected" && loaded
        ? "Saved"
        : conn === "disconnected"
          ? "Offline — retrying…"
          : "Connecting…";
  const connHealthy = conn === "connected" && loaded && !saving && !pending && !saveFailed;

  return (
    <div className="min-h-dvh bg-paper">
      <header className="sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link to="/" aria-label="Blue Book home" className="shrink-0"><Wordmark compact /></Link>
            <span className="hidden h-6 w-px bg-line sm:block" aria-hidden="true" />
            <span className="hidden items-center gap-1.5 text-xs font-semibold text-muted sm:inline-flex"><Users className="h-3.5 w-3.5" /> Collaboration room</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold", connHealthy ? "border-success/30 bg-success/10 text-success" : "border-warning/35 bg-warning/10 text-ink")} role="status" aria-live="polite">
              {connHealthy ? <Wifi className="h-3 w-3" aria-hidden="true" /> : <WifiOff className="h-3 w-3" aria-hidden="true" />}
              {connLabel}
            </span>
            <div className="flex -space-x-2" aria-label={`${peers.length} ${peers.length === 1 ? "person" : "people"} in this room`}>
              {peers.slice(0, 4).map((peer) => (
                <span key={peer.clientId} className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-paper text-[10px] font-bold text-white" style={{ backgroundColor: peer.color }} title={`${peer.name}${peer.isSelf ? " (you)" : ""}`}>
                  {initials(peer.name)}
                </span>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-5 sm:px-6 sm:pt-7">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="section-label mb-1.5">Shared note{updatedAt ? ` · edited ${timeAgo(updatedAt)}` : ""}</p>
            <h1 className="font-display text-4xl leading-[1.05] text-ink sm:text-5xl">{note.title}</h1>
            <p className="mt-1.5 text-xs text-muted">
              {wordCount} words · shared with anyone who has the link
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button variant="secondary" size="sm" icon={copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />} onClick={copyLink}>{copied ? "Link copied" : "Copy invite link"}</Button>
            {status === "authed" && <Link to="/notes" className="btn-secondary btn-sm"><ArrowLeft className="h-3.5 w-3.5" /> My notes</Link>}
          </div>
        </div>

        <InlineNotice tone="mock" className="mb-5">
          <strong className="font-semibold">Plain-text room.</strong> Rich formatting, equations, and drawings stay in the original note. Text edits here are saved back to the owner’s notebook as simple paragraphs after a short pause. {name.trim() && <>You’re editing as <strong className="font-semibold">{name.trim()}</strong>.</>}
        </InlineNotice>

        <div className="grid gap-5 lg:grid-cols-12">
          {/* Editor */}
          <Card className="overflow-hidden lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-3 sm:px-5">
              <span className="inline-flex items-center gap-2 text-[13px] font-bold text-ink"><Pencil className="h-4 w-4 text-primary" aria-hidden="true" /> Edit together</span>
              <div className="flex items-center gap-1.5" aria-hidden="true">
                {peers.slice(0, 5).map((peer) => (
                  <span key={peer.clientId} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white" style={{ backgroundColor: peer.color }}>{peer.isSelf ? "You" : peer.name.split(" ")[0]}</span>
                ))}
              </div>
            </div>
            {!loaded && (
              <div className="flex items-center gap-2 border-b border-line bg-paper px-5 py-2.5 text-xs font-medium text-muted" role="status">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" /> Loading the latest shared text…
              </div>
            )}
            <label htmlFor="collab-editor" className="sr-only">Shared note text</label>
            <textarea
              id="collab-editor"
              ref={textareaRef}
              value={text}
              onChange={onLocalChange}
              placeholder="Start typing together…"
              spellCheck
              aria-describedby="collab-editor-hint"
              className="min-h-[60vh] w-full resize-y border-0 bg-surface px-5 py-5 text-[15px] leading-[1.75] text-ink placeholder:text-faint focus:outline-none focus:ring-0 sm:px-7 sm:py-6"
              style={{ fontFamily: "inherit" }}
            />
            <div id="collab-editor-hint" className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-paper/50 px-5 py-3 text-[11px] text-muted">
              <span>Changes save to the owner’s note after a short pause. Other editors see them within a few seconds.</span>
              <span>Press blank lines to start a new paragraph.</span>
            </div>
          </Card>

          {/* Comments */}
          <aside className="lg:col-span-4">
            <Card className="p-5">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-primary" aria-hidden="true" />
                <h2 className="text-[15px] font-bold text-ink">Comments</h2>
                <span className="rounded-full bg-ink/[0.07] px-2 py-0.5 text-[11px] font-bold text-muted">{comments.length}</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">Leave a question or note for the group. Comments update every few seconds for everyone.</p>

              {comments.length === 0 ? (
                <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-6 text-center">
                  <p className="text-sm font-semibold text-ink">No comments yet</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">Be the first to start the discussion. Mention a paragraph or ask a clarifying question.</p>
                </div>
              ) : (
                <ul className="mt-4 space-y-3">
                  {comments.map((comment) => {
                    const palette = PEER_COLORS[hashString(comment.authorName) % PEER_COLORS.length];
                    return (
                      <li key={comment.id} className="rounded-xl bg-paper/70 px-3.5 py-3">
                        <div className="flex items-center gap-2">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white" style={{ backgroundColor: palette }} aria-hidden="true">{initials(comment.authorName)}</span>
                          <span className="min-w-0 flex-1 truncate text-xs font-bold text-ink">{comment.authorName}{comment.authorName === name.trim() && <span className="ml-1 font-medium text-faint">(you)</span>}</span>
                          <span className="shrink-0 text-[10px] font-medium text-faint">{timeAgo(comment.createdAt)}</span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-ink/85">{comment.body}</p>
                      </li>
                    );
                  })}
                </ul>
              )}

              <form onSubmit={postComment} className="mt-4 border-t border-line pt-4">
                <label htmlFor="collab-comment" className="sr-only">Add a comment</label>
                <textarea id="collab-comment" value={commentText} onChange={(event) => { setCommentText(event.target.value); setCommentError(""); }} placeholder="Add a comment for the group…" className={cn("input min-h-[84px]", commentError && "input-error")} maxLength={2000} />
                {commentError && <p className="error-text" role="alert">{commentError}</p>}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-faint">{commentText.length}/2000</span>
                  <Button type="submit" size="sm" loading={commentBusy} disabled={!commentText.trim()} icon={!commentBusy ? <Send className="h-3.5 w-3.5" /> : undefined}>Post</Button>
                </div>
              </form>
            </Card>
            <div className="mt-4 flex items-start gap-2 px-1 text-[11px] leading-relaxed text-muted">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
              <p>Shared rooms are readable by anyone with the link. Don’t paste passwords, financial details, or private health information.</p>
            </div>
            <Pill tone="muted" className="mt-3">Shared plain-text room</Pill>
          </aside>
        </div>
      </main>
    </div>
  );
}
