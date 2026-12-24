import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight, Brain, CalendarRange, Check, Compass, Copy, GraduationCap, Lightbulb, ListChecks,
  Loader2, MessageCircle, PenLine, RotateCcw, Send, Settings2, ShieldCheck, Sparkles, Square,
  Volume2, VolumeX, X, AlertCircle,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { Button, Card, ConfirmDialog, ErrorState, InlineNotice, LoadingState, PageHeader, Pill } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { cn, providerDisplayName, speak, speechSupported, stopSpeaking, timeAgo, uid } from "../lib/utils";

type Mode = "tutor" | "planner" | "writing_coach" | "advisor" | "casual";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  mode?: string;
  createdAt: string;
  mock?: boolean;
}

interface ChatResult {
  reply: string;
  provider: string;
  model: string;
  mock: boolean;
  memoriesAdded?: string[];
  messageId?: string;
}

interface BriefData {
  items: { id: string; title: string; startAt: string; type: string }[];
  dueCards: number;
  weakTopics: string[];
  brief: string;
  firstStep: { title: string; path: string } | null;
  provider: { name: string; mock: boolean };
}

const MODES: {
  id: Mode;
  label: string;
  short: string;
  icon: React.ComponentType<{ className?: string }>;
  blurb: string;
  starters: string[];
  followUps: string[];
  emptyTitle: string;
  emptyText: string;
}[] = [
  {
    id: "tutor",
    label: "Tutor",
    short: "Tutor",
    icon: GraduationCap,
    blurb: "Hints first. Explanations several ways until it clicks.",
    starters: ["Explain the hardest idea from my notes", "Quiz me with 3 quick questions on a topic I'm studying", "I don't understand this concept — start simple"],
    followUps: ["Explain with an analogy", "Show a worked example", "Go step by step"],
    emptyTitle: "What are we learning today?",
    emptyText: "Paste a concept, a question, or ask about your notes. I’ll start with a hint or a plain-language idea before any answer.",
  },
  {
    id: "planner",
    label: "Planner",
    short: "Planner",
    icon: CalendarRange,
    blurb: "Turns deadlines and due cards into a realistic first step.",
    starters: ["What should I start first this week?", "Break my next deadline into small steps", "Plan a 25-minute study session for tonight"],
    followUps: ["What should I do first?", "Turn this into 15-minute steps", "What can wait until later?"],
    emptyTitle: "Let’s make a plan that fits real life.",
    emptyText: "I can see your calendar only if you allow it in AI settings. Ask what to start first, or paste a deadline you’re worried about.",
  },
  {
    id: "writing_coach",
    label: "Writing coach",
    short: "Writing",
    icon: PenLine,
    blurb: "Asks questions and gives feedback. It won’t rewrite your essay for you.",
    starters: ["Give me feedback on a paragraph", "Is my thesis arguable?", "Help me outline an essay without writing it"],
    followUps: ["Ask me questions about my paragraph", "Is my claim arguable enough?", "What should each paragraph do?"],
    emptyTitle: "Let’s make your ideas clearer.",
    emptyText: "Paste a paragraph or a thesis. I’ll point to what works and ask questions about what needs another pass. Integrity mode keeps me from writing graded work for you.",
  },
  {
    id: "advisor",
    label: "Advisor",
    short: "Advisor",
    icon: Compass,
    blurb: "Prep for real advising: classes, credits, majors, questions.",
    starters: ["Plan next semester's classes", "Help me compare a major and a minor", "What should I ask my advisor?"],
    followUps: ["What prerequisites should I check?", "Which official page should I check?", "Help me prepare for my advising meeting"],
    emptyTitle: "Prep for your next advising meeting.",
    emptyText: "Tell me your major, classes, or worries. I’ll help you think it through and build questions for your advisor. Official requirements always come from your registrar and advisor.",
  },
  {
    id: "casual",
    label: "Casual",
    short: "Casual",
    icon: MessageCircle,
    blurb: "No agenda. Talk through the day, or think out loud.",
    starters: ["I'm stressed about exams", "Help me stop scrolling and start", "I just need to think out loud"],
    followUps: ["Give me one tiny next step", "Help me reset for 10 minutes", "Just listen for a minute"],
    emptyTitle: "No agenda needed here.",
    emptyText: "Say what’s on your mind. No guilt, no lectures, no streak pressure. If something hard comes up, I’ll pause and help you find real support.",
  },
];

const MODE_MAP = Object.fromEntries(MODES.map((item) => [item.id, item])) as Record<Mode, (typeof MODES)[number]>;

function cleanForSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " Code block omitted. ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_#>`~]/g, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export default function AiBuddyPage() {
  useDocumentTitle("AI buddy");
  const { profile, provider, settings, toast } = useApp();
  const [mode, setMode] = useState<Mode>("tutor");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [historyLoadedMode, setHistoryLoadedMode] = useState<Mode | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [recentMemories, setRecentMemories] = useState<string[]>([]);
  const [briefDismissed, setBriefDismissed] = useState(false);
  const [waitSeconds, setWaitSeconds] = useState(0);
  const [lastFailed, setLastFailed] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const requestSeq = useRef(0);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);

  const brief = useApi<BriefData>("/api/ai/daily-brief");
  const memoryPreview = useApi<{ memories: { id: string; content: string }[] }>("/api/ai/memories");
  const currentMode = MODE_MAP[mode];
  const firstName = (profile.displayName || "there").split(" ")[0];

  /* --------------------------- History ----------------------------- */
  const loadHistory = useCallback(async (target: Mode) => {
    setHistoryLoading(true);
    setHistoryError("");
    setHistoryLoadedMode(null);
    try {
      const result = await api<{ messages: ChatMessage[] }>(`/api/ai/chat/history?mode=${target}`, { cache: false, queue: false });
      if (modeRef.current !== target) return;
      setMessages(result.messages ?? []);
    } catch (err) {
      if (modeRef.current !== target) return;
      const message = errorMessage(err);
      setHistoryError(message || "Your chat history could not load. You can still start a new conversation.");
      setMessages([]);
    } finally {
      if (modeRef.current === target) {
        setHistoryLoading(false);
        setHistoryLoadedMode(target);
      }
    }
  }, []);

  useEffect(() => {
    setSendError("");
    setLastFailed(null);
    setMessages([]);
    void loadHistory(mode);
  }, [mode, loadHistory]);

  // Focus the composer on desktop once history is ready so a question can be typed right away.
  useEffect(() => {
    if (historyLoading || mode !== historyLoadedMode) return;
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches) inputRef.current?.focus();
  }, [historyLoading, historyLoadedMode, mode]);

  // Press "/" anywhere outside a field to jump to the composer.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Show how long the current answer is taking and make long waits easy to stop.
  useEffect(() => {
    if (!sending) {
      setWaitSeconds(0);
      return;
    }
    const startedAt = Date.now();
    setWaitSeconds(0);
    const id = window.setInterval(() => setWaitSeconds(Math.floor((Date.now() - startedAt) / 1000)), 500);
    return () => window.clearInterval(id);
  }, [sending]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Auto-scroll to the newest message.
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: settings.reduceMotion ? "auto" : "smooth", block: "end" });
  }, [messages.length, sending, settings.reduceMotion]);

  // Stop any read-aloud when leaving the page.
  useEffect(() => () => stopSpeaking(), []);

  /* ----------------------------- Send ------------------------------ */
  const sendMessage = async (raw?: string, overrideMode?: Mode) => {
    const text = (raw ?? input).trim();
    if (!text || sending) return;
    const targetMode = overrideMode ?? mode;
    const currentModeRef = modeRef.current;
    setSendError("");
    if (!raw) setInput("");
    const optimisticId = uid("local");
    const optimistic: ChatMessage = { id: optimisticId, role: "user", content: text, mode: targetMode, createdAt: new Date().toISOString() };
    setMessages((current) => [...current, optimistic]);
    setSending(true);
    setLastFailed(null);
    const seq = ++requestSeq.current;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await api<ChatResult>("/api/ai/chat", { method: "POST", body: { mode: targetMode, message: text }, queue: false, cache: false, signal: controller.signal });
      if (seq !== requestSeq.current || modeRef.current !== currentModeRef) return;
      setMessages((current) => [
        ...current,
        { id: result.messageId ?? uid("ai"), role: "assistant", content: result.reply, mode: targetMode, createdAt: new Date().toISOString(), mock: result.mock },
      ]);
      if (result.memoriesAdded && result.memoriesAdded.length > 0) {
        setRecentMemories((current) => [...new Set([...result.memoriesAdded!, ...current])].slice(0, 4));
        memoryPreview.reload();
      }
    } catch (err) {
      if (seq !== requestSeq.current) return;
      // Safety check-ins open their own full-screen panel; errorMessage is blank for those.
      setMessages((current) => current.filter((item) => item.id !== optimisticId));
      if (controller.signal.aborted) {
        setSendError("Answer stopped. Your question is back in the box, ready to send again.");
        setLastFailed(text);
        setInput(text);
      } else {
        const message = errorMessage(err);
        if (message) {
          setSendError(message);
          setLastFailed(text);
          if (!raw) setInput(text);
        }
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (seq === requestSeq.current) setSending(false);
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  };

  const stopSending = (event?: { preventDefault: () => void }) => {
    // The button swaps to "Send" on the same DOM node when the request ends, so cancel the click's default action first.
    event?.preventDefault();
    abortRef.current?.abort();
  };

  const quizMe = () => {
    const prompt = "Quiz me with 3 quick questions on a topic I'm studying. Ask one question at a time, wait for my answer, then explain what I missed.";
    if (mode === "tutor") {
      void sendMessage(prompt);
      return;
    }
    // Switch to Tutor first; the effect below sends the prompt after that mode's history loads.
    setPendingPrompt(prompt);
    setMode("tutor");
  };

  useEffect(() => {
    if (!pendingPrompt || mode !== "tutor" || historyLoading || sending || historyLoadedMode !== "tutor") return;
    const prompt = pendingPrompt;
    setPendingPrompt(null);
    void sendMessage(prompt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt, mode, historyLoading, sending, historyLoadedMode]);

  const clearChat = async () => {
    setClearBusy(true);
    try {
      await api(`/api/ai/chat/history?mode=${mode}`, { method: "DELETE" });
      setMessages([]);
      setSendError("");
      setConfirmClear(false);
      toast(`${currentMode.label} chat cleared.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setClearBusy(false);
    }
  };

  /* ----------------------- Speech & clipboard ---------------------- */
  const toggleSpeak = (message: ChatMessage) => {
    if (speakingId === message.id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    if (!speechSupported()) {
      toast("This browser does not support read-aloud. Try Chrome, Edge, or Safari.", "danger");
      return;
    }
    stopSpeaking();
    const started = speak(cleanForSpeech(message.content).slice(0, 8000), {
      rate: 1,
      onEnd: () => setSpeakingId((current) => (current === message.id ? null : current)),
    });
    if (started) setSpeakingId(message.id);
    else toast("Read-aloud could not start.", "danger");
  };

  const copyMessage = async (message: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId((current) => (current === message.id ? null : current)), 1800);
      toast("Copied to clipboard.", "success");
    } catch {
      toast("Could not copy automatically. Select the text and copy it.", "info");
    }
  };

  /* ---------------------------- Context ---------------------------- */
  const context = settings.ai.context;
  const enabledContext = useMemo(() => {
    const items: string[] = [];
    if (context.notes) items.push("Notes");
    if (context.calendar) items.push("Calendar");
    if (context.classes) items.push("Classes");
    if (context.goals) items.push("Goals");
    if (context.memories && settings.ai.memoryEnabled) items.push("Memories");
    return items;
  }, [context, settings.ai.memoryEnabled]);

  const memories = memoryPreview.data?.memories ?? [];
  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i].role === "assistant") return messages[i].id;
    return null;
  }, [messages]);

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Personal AI"
        title="Your AI buddy."
        description="A tutor, planner, writing coach, and advising prep partner in one place. It works from the context you allow, admits when it is unsure, and never writes graded work for you."
        actions={
          <>
            <Pill tone={provider.mock || provider.available === false ? "lemon" : "success"} icon={<Sparkles className="h-3 w-3" aria-hidden="true" />}>
              {provider.mock ? "Mock AI — no key needed" : provider.available === false ? `${providerDisplayName(provider.name)} · not configured` : `${providerDisplayName(provider.name)} · ${provider.model}`}
            </Pill>
            <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setConfirmClear(true)} disabled={messages.length === 0 && !sending}>
              New chat
            </Button>
          </>
        }
      />

      {/* ------------------------- Daily brief ------------------------- */}
      {!briefDismissed && (
        <section className="card-ink mb-5 p-5 sm:p-6" aria-labelledby="buddy-brief-title">
          <div className="pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full border-[22px] border-[#ffe45c]/85" aria-hidden="true" />
          <div className="relative z-10 flex items-start justify-between gap-3">
            <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Your daily brief
            </p>
            <button type="button" onClick={() => setBriefDismissed(true)} className="rounded-lg p-1.5 text-white/55 transition hover:bg-white/10 hover:text-white" aria-label="Dismiss daily brief">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="relative z-10 mt-2 grid gap-4 lg:grid-cols-[1fr_auto] lg:items-end">
            <div className="min-w-0">
              {brief.loading && !brief.data ? (
                <div className="space-y-2" role="status" aria-label="Writing your daily brief">
                  <div className="skeleton h-4 w-3/4 !bg-white/10" />
                  <div className="skeleton h-4 w-1/2 !bg-white/10" />
                </div>
              ) : brief.data?.brief ? (
                <Markdown className="max-w-3xl text-sm leading-relaxed text-white/85 [&_strong]:text-white">{brief.data.brief}</Markdown>
              ) : (
                <p className="text-sm leading-relaxed text-white/65">No brief yet. Ask the planner what to start first, or add a deadline to your calendar.</p>
              )}
            </div>
            {brief.data?.firstStep && (
              <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center lg:flex-col lg:items-end">
                <div className="min-w-0 text-left lg:text-right">
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/45">Start here</p>
                  <p className="mt-0.5 max-w-[240px] truncate text-sm font-semibold text-white">{brief.data.firstStep.title}</p>
                </div>
                <Link to={brief.data.firstStep.path || "/calendar"} className="btn-lemon btn-sm">
                  Open first step <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
          {brief.data && (
            <p className="relative z-10 mt-3 text-[11px] text-white/45">
              {brief.data.items.length} upcoming item{brief.data.items.length === 1 ? "" : "s"} · {brief.data.dueCards} card{brief.data.dueCards === 1 ? "" : "s"} due
              {brief.data.weakTopics.length > 0 ? ` · flagged topics: ${brief.data.weakTopics.join(", ")}` : ""}
              {brief.data.provider.mock ? " · Mock planner" : ""}
            </p>
          )}
        </section>
      )}

      {/* ------------------------- Mode selector ----------------------- */}
      <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="AI buddy modes">
        {MODES.map((item) => {
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => { if (mode !== item.id) { setPendingPrompt(null); setMode(item.id); } }}
              className={cn(
                "inline-flex shrink-0 items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition",
                active ? "border-ink bg-ink text-paper shadow-sm" : "border-line bg-surface text-ink hover:border-primary/40",
              )}
            >
              <span className={cn("flex h-8 w-8 items-center justify-center rounded-xl", active ? "bg-[#ffe45c] text-[#12151f]" : "bg-paper text-primary")}>
                <item.icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>
                <span className="block text-[13px] font-bold leading-tight">{item.label}</span>
                <span className={cn("mt-0.5 hidden text-[10.5px] leading-tight sm:block", active ? "text-paper/60" : "text-muted")}>
                  {item.id === "tutor" ? "Hints first" : item.id === "planner" ? "Realistic plans" : item.id === "writing_coach" ? "Feedback, not rewrites" : item.id === "advisor" ? "Prep for real advising" : "No agenda"}
                </span>
              </span>
            </button>
          );
        })}
        <Link to="/settings?tab=ai" className="ml-auto hidden shrink-0 items-center gap-1.5 self-center rounded-full px-3 py-2 text-xs font-semibold text-muted transition hover:text-primary xl:inline-flex">
          <Settings2 className="h-3.5 w-3.5" aria-hidden="true" /> AI settings
        </Link>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* ----------------------------- Chat --------------------------- */}
        <Card className="flex min-h-[68vh] flex-col overflow-hidden lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-paper/50 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">{currentMode.label}</p>
              <p className="mt-0.5 truncate text-xs text-muted">{currentMode.blurb}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {settings.ai.integrityMode && (
                <Pill tone="success" icon={<ShieldCheck className="h-3 w-3" aria-hidden="true" />}>Integrity mode on</Pill>
              )}
            </div>
          </div>

          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-5" aria-live="polite" aria-busy={sending}>
            {historyLoading ? (
              <div className="space-y-4">
                <div className="ml-auto h-12 w-2/3 max-w-sm rounded-2xl rounded-br-md bg-primary/10" />
                <div className="flex gap-2.5">
                  <span className="h-8 w-8 shrink-0 rounded-xl bg-primary/10" />
                  <div className="h-28 w-4/5 rounded-2xl bg-ink/[0.05]" />
                </div>
                <span className="sr-only" role="status">Loading your conversation…</span>
              </div>
            ) : historyError ? (
              <ErrorState message={historyError} onRetry={() => void loadHistory(mode)} />
            ) : messages.length === 0 && !sending ? (
              <div className="flex h-full flex-col items-center justify-center px-2 py-6 text-center">
                <span className="flex h-16 w-16 items-center justify-center rounded-[1.4rem] border-2 border-ink bg-lemon text-[#12151f] shadow-[3px_3px_0_#12151f]">
                  <currentMode.icon className="h-7 w-7" aria-hidden="true" />
                </span>
                <h2 className="mt-5 font-display text-3xl leading-[1.05] text-ink sm:text-4xl">{currentMode.emptyTitle}</h2>
                <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">{currentMode.emptyText}</p>
                <div className="mt-5 grid w-full max-w-xl gap-2 sm:grid-cols-3">
                  {currentMode.starters.map((starter) => (
                    <button key={starter} type="button" onClick={() => void sendMessage(starter)} className="rounded-2xl border border-line bg-paper/60 px-3 py-3 text-left text-xs font-semibold leading-relaxed text-ink transition hover:-translate-y-0.5 hover:border-primary/45 hover:bg-paper">
                      <span className="mb-1.5 flex h-6 w-6 items-center justify-center rounded-lg bg-surface text-primary"><Lightbulb className="h-3.5 w-3.5" aria-hidden="true" /></span>
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ol className="space-y-5">
                {messages.map((message) => {
                  const mine = message.role === "user";
                  if (mine) {
                    return (
                      <li key={message.id} className="flex justify-end">
                        <div className="max-w-[88%] sm:max-w-[78%]">
                          <div className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-4 py-3 text-sm leading-relaxed text-primary-ink">{message.content}</div>
                          <p className="mt-1 text-right text-[10px] font-medium text-faint">You · {timeAgo(message.createdAt)}</p>
                        </div>
                      </li>
                    );
                  }
                  const isLast = message.id === lastAssistantId;
                  return (
                    <li key={message.id} className="flex gap-2.5 sm:gap-3">
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-ink" aria-hidden="true">
                        <Sparkles className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 max-w-[92%] flex-1 sm:max-w-[88%]">
                        <div className="rounded-2xl rounded-tl-md border border-line bg-paper/55 px-4 py-3">
                          <Markdown className="text-[14.5px] leading-relaxed">{message.content}</Markdown>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <button type="button" onClick={() => toggleSpeak(message)} className={cn("inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition hover:bg-ink/[0.06]", speakingId === message.id ? "text-primary" : "text-muted")} aria-pressed={speakingId === message.id}>
                            {speakingId === message.id ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
                            {speakingId === message.id ? "Stop" : "Listen"}
                          </button>
                          <button type="button" onClick={() => void copyMessage(message)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-muted transition hover:bg-ink/[0.06]">
                            {copiedId === message.id ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                            {copiedId === message.id ? "Copied" : "Copy"}
                          </button>
                          {message.mock && <span className="rounded-full bg-ink/[0.05] px-2 py-0.5 text-[10px] font-semibold text-faint">Mock reply</span>}
                          <span className="text-[10px] text-faint">{timeAgo(message.createdAt)}</span>
                        </div>
                        {isLast && !sending && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-faint">Quick replies</span>
                            {currentMode.followUps.map((followUp) => (
                              <button key={followUp} type="button" onClick={() => void sendMessage(followUp)} className="rounded-full border border-primary/25 bg-primary/[0.05] px-2.5 py-1 text-[11px] font-semibold text-primary transition hover:bg-primary/10">
                                {followUp}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
                {sending && (
                  <li className="flex gap-2.5 sm:gap-3" role="status" aria-label="AI is answering">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-ink" aria-hidden="true"><Sparkles className="h-4 w-4" /></span>
                    <div className="flex flex-wrap items-center gap-2 rounded-2xl rounded-tl-md border border-line bg-paper/55 px-4 py-3 text-sm text-muted">
                      <span className="flex gap-1" aria-hidden="true">
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.2s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.1s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary" />
                      </span>
                      <span>Answering…{waitSeconds > 0 ? ` ${waitSeconds}s` : ""}</span>
                      <button type="button" onClick={(event) => stopSending(event)} className="ml-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-muted underline underline-offset-2 transition hover:bg-ink/[0.06] hover:text-ink">Stop waiting</button>
                    </div>
                  </li>
                )}
              </ol>
            )}
            <div ref={endRef} />
          </div>

          {/* Composer */}
          <div className="border-t border-line bg-surface px-4 pb-4 pt-3 sm:px-5">
            {sendError && (
              <InlineNotice
                tone="danger"
                className="mb-3"
                action={lastFailed ? <Button variant="secondary" size="sm" onClick={() => { const retry = lastFailed; setInput(""); void sendMessage(retry); }}>Try again</Button> : undefined}
              >
                {sendError}
              </InlineNotice>
            )}
            {recentMemories.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl bg-primary/[0.05] px-3 py-2 text-[11px] text-muted">
                <Brain className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span className="font-semibold text-ink">Just remembered:</span>
                {recentMemories.map((item) => <span key={item} className="rounded-full bg-surface px-2 py-0.5 font-medium text-ink">{item}</span>)}
                <Link to="/settings?tab=ai" className="ml-auto font-semibold text-primary underline underline-offset-2">Manage</Link>
              </div>
            )}
            <form
              onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}
              className="flex items-end gap-2"
            >
              <label htmlFor="ai-composer" className="sr-only">Message your AI buddy</label>
              <textarea
                id="ai-composer"
                ref={inputRef}
                value={input}
                onChange={(event) => { setInput(event.target.value); if (sendError) setSendError(""); }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void sendMessage();
                  }
                }}
                rows={2}
                maxLength={12000}
                placeholder={sending ? "Answering… press Stop to cancel" : `Message your ${currentMode.label.toLowerCase()}… (/ to focus)`}
                className="input min-h-[58px] flex-1 resize-none leading-relaxed"
                disabled={sending}
              />
              {sending ? (
                <Button key="stop" type="button" variant="secondary" className="h-[58px] shrink-0" onClick={(event) => stopSending(event)} icon={<Square className="h-4 w-4" aria-hidden="true" />}>
                  Stop
                </Button>
              ) : (
                <Button key="send" type="submit" className="h-[58px] w-[58px] shrink-0 !p-0" disabled={!input.trim()} aria-label="Send message">
                  <Send className="h-5 w-5" aria-hidden="true" />
                </Button>
              )}
            </form>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted">
              <span>Enter to send · Shift+Enter for a new line · / to focus</span>
              <span>{provider.mock ? "Mock AI gives simpler answers. Add a real AI key on the server for a full model." : provider.available === false ? "The AI provider is not configured on the server. Add the missing key and restart." : "AI can be wrong. Check deadlines, policies, and formulas against official sources."}</span>
            </div>
          </div>
        </Card>

        {/* ----------------------------- Aside -------------------------- */}
        <aside className="space-y-4 lg:col-span-4">
          {/* Context */}
          <Card className="p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">What AI can see</p>
                <p className="mt-1 text-sm font-bold text-ink">You control the context</p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><ShieldCheck className="h-4 w-4" aria-hidden="true" /></span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {enabledContext.length === 0 ? (
                <p className="text-xs leading-relaxed text-muted">No personal context is shared right now. The AI only sees what you type in the chat.</p>
              ) : (
                enabledContext.map((item) => <Pill key={item} tone="primary">{item}</Pill>)
              )}
            </div>
            <div className="mt-3 space-y-1 text-xs leading-relaxed text-muted">
              <p>{profile.major ? `Major: ${profile.major}` : "Add your major in Settings so answers fit your program."}</p>
              <p>Integrity mode: <strong className="font-semibold text-ink">{settings.ai.integrityMode ? "On" : "Off"}</strong> · Memory: <strong className="font-semibold text-ink">{settings.ai.memoryEnabled ? "On" : "Off"}</strong></p>
            </div>
            <Link to="/settings?tab=ai" className="link mt-3 inline-flex items-center gap-1 text-xs">
              Choose what AI can see <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Card>

          {/* Exam quiz shortcut */}
          <Card className="p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-coral/15 text-coral"><ListChecks className="h-5 w-5" aria-hidden="true" /></span>
              <div>
                <p className="text-sm font-bold text-ink">Exam coming up?</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">Ask the tutor to quiz you one question at a time and explain what you missed. You can also take a full practice quiz with a timer.</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={quizMe} disabled={sending} icon={sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GraduationCap className="h-3.5 w-3.5" />}>Quiz me</Button>
              <Link to="/quizzes" className="btn-secondary btn-sm">Practice quizzes <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
            </div>
          </Card>

          {/* Memories */}
          <Card className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="section-label">AI memory</p>
              <Brain className="h-4 w-4 text-primary" aria-hidden="true" />
            </div>
            {!settings.ai.memoryEnabled ? (
              <p className="mt-2 text-xs leading-relaxed text-muted">Memory is off. The AI will not save or use memories until you turn it on in AI settings.</p>
            ) : memories.length === 0 ? (
              <p className="mt-2 text-xs leading-relaxed text-muted">No memories yet. When you mention a recurring struggle, the AI can remember it and bring it up later. You can view, edit, or delete every memory.</p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {memories.slice(0, 3).map((memory) => (
                  <li key={memory.id} className="rounded-xl bg-paper/70 px-3 py-2 text-xs leading-relaxed text-ink">{memory.content}</li>
                ))}
              </ul>
            )}
            <Link to="/settings?tab=ai" className="link mt-3 inline-block text-xs">View and edit all memories</Link>
          </Card>

          {/* How it behaves */}
          <Card className="p-5">
            <p className="section-label">How your buddy behaves</p>
            <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
              <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Says when it is unsure and points you to official sources for deadlines, policies, and graduation rules.</li>
              <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Asks at most one clarifying question at a time.</li>
              <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Never invents citations, statistics, or professor ratings.</li>
              <li className="flex gap-2"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-coral" aria-hidden="true" /> If you mention self-harm or an emergency, study help pauses and shows 988, 911, and your trusted contact. It is not a counselor.</li>
            </ul>
          </Card>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmClear}
        onClose={() => { if (!clearBusy) setConfirmClear(false); }}
        onConfirm={() => void clearChat()}
        title={`Clear your ${currentMode.label.toLowerCase()} chat?`}
        confirmLabel="Clear conversation"
        busy={clearBusy}
      >
        <p>This deletes the saved messages for the <strong className="font-semibold text-ink">{currentMode.label}</strong> mode only. Your other modes, memories, and notes are not touched. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}
