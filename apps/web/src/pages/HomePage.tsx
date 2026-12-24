import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight, ArrowUpRight, BookOpen, CalendarDays, CheckCircle2, Clock, Flame, Gamepad2, Layers, Mic,
  NotebookPen, Play, Plus, Sparkles, Snowflake, Target, Timer, Trophy, Zap, AlertTriangle, ListTodo, RotateCcw,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { Button, Card, EmptyState, ErrorState, InlineNotice, Input, LoadingState, MiniBars, Pill, ProgressBar, SectionTitle } from "../components/ui";
import { Markdown } from "../components/Markdown";
import { KickstartCard } from "../components/KickstartCard";
import { cn, formatDate, formatMinutesLabel, formatTime, greeting, isoDate, relativeDay, softColorStyle } from "../lib/utils";
import { avatarById, stageById } from "../lib/arcade";

interface DashboardData {
  profile: { displayName: string; major: string; year: string; school: string };
  todayClasses: { id: string; name: string; code: string; color: string; startTime: string; endTime: string | null; location: string }[];
  nextDeadline: { id: string; title: string; startAt: string; weight: number; effortMinutes: number; type: string } | null;
  deadlines: { id: string; title: string; startAt: string; type: string; weight: number; effortMinutes: number; courseId: string | null }[];
  dueCards: number;
  decks: { id: string; title: string; className: string; total: number; due: number; retention: number; examDate: string | null; weakest: string | null }[];
  recentNotes: { id: string; title: string; excerpt: string; updatedAt: string }[];
  quizzes: { id: string; title: string; questionCount: number; levelLabel: string }[];
  openReviews: { id: string; topic: string; misses: number }[];
  upcomingCount: number;
  study: { reviewsToday: number; minutesToday: number; retention: number; totalCards: number };
  gamification: {
    xp: number; streak: number; freezesAvailable: number; level: { level: number; title: string; current: number; next: number; progress: number };
    chart: { day: string; xp: number }[]; badges: { id: string; name: string; description: string; earned: boolean; progress: number }[];
  };
  provider: { name: string } | null;
}

interface BriefData {
  items: { id: string; title: string; startAt: string; type: string; weight: number; effortMinutes: number; courseName: string; path: string }[];
  dueCards: number;
  weakTopics: string[];
  brief: string;
  firstStep: { title: string; path: string; startAt?: string } | null;
  provider: { name: string; mock: boolean; available?: boolean; error?: string | null };
}

interface CourseSlot {
  id: string;
  name: string;
  code: string;
  color: string;
  meetingDays: number[];
  startTime: string | null;
  endTime: string | null;
  location: string;
}

interface NextClassInfo {
  course: CourseSlot;
  start: Date;
  end: Date | null;
  isNow: boolean;
}

const HOME_WALK_KEY = "bb_home_walk_min";
const DEFAULT_WALK_MIN = 10;

function readWalkMinutes(): number {
  try {
    const raw = window.localStorage.getItem(HOME_WALK_KEY);
    if (raw === null) return DEFAULT_WALK_MIN;
    const value = Number(raw);
    if (!Number.isFinite(value)) return DEFAULT_WALK_MIN;
    return Math.min(120, Math.max(0, Math.round(value)));
  } catch {
    return DEFAULT_WALK_MIN;
  }
}

function parseClock(value: string | null): { hours: number; minutes: number } | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

/** Next class in the next 7 days (0 = Monday in meetingDays). Prefers upcoming classes; falls back to one in progress. */
function nextClassSlot(courses: CourseSlot[], now: Date): NextClassInfo | null {
  let upcoming: NextClassInfo | null = null;
  let inProgress: NextClassInfo | null = null;
  for (const course of courses) {
    const startClock = parseClock(course.startTime);
    if (!startClock || !Array.isArray(course.meetingDays) || course.meetingDays.length === 0) continue;
    const endClock = parseClock(course.endTime);
    for (let offset = 0; offset <= 7; offset += 1) {
      const day = new Date(now);
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() + offset);
      const dayIndex = (day.getDay() + 6) % 7;
      if (!course.meetingDays.includes(dayIndex)) continue;
      const start = new Date(day);
      start.setHours(startClock.hours, startClock.minutes, 0, 0);
      const end = endClock ? new Date(day) : null;
      if (end && endClock) end.setHours(endClock.hours, endClock.minutes, 0, 0);
      const isNow = Boolean(end && now.getTime() >= start.getTime() && now.getTime() < end.getTime());
      if (isNow) {
        if (!inProgress || start.getTime() > inProgress.start.getTime()) inProgress = { course, start, end, isNow };
      } else if (start.getTime() > now.getTime()) {
        if (!upcoming || start.getTime() < upcoming.start.getTime()) upcoming = { course, start, end, isNow };
        break;
      }
    }
  }
  return upcoming ?? inProgress;
}

function leaveByTime(start: Date, walkMinutes: number): Date {
  return new Date(start.getTime() - Math.max(0, walkMinutes) * 60_000);
}

function dayLabelFor(date: Date, now: Date): string {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfDay = new Date(date);
  startOfDay.setHours(0, 0, 0, 0);
  const diff = Math.round((startOfDay.getTime() - startOfToday.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}

export default function HomePage() {
  useDocumentTitle("Home");
  const { profile, settings, toast, user } = useApp();
  const navigate = useNavigate();
  const playerAvatar = avatarById(settings.fun?.avatar);
  const playerStage = stageById(settings.fun?.stage);
  const dashboard = useApi<DashboardData>("/api/dashboard");
  const brief = useApi<BriefData>("/api/ai/daily-brief");
  const coursesApi = useApi<{ courses: CourseSlot[] }>("/api/courses");
  const [freezeBusy, setFreezeBusy] = useState(false);
  const [walkMinutes, setWalkMinutes] = useState<number>(() => readWalkMinutes());

  const changeWalkMinutes = (raw: string) => {
    const value = Number(raw);
    const next = raw.trim() === "" || !Number.isFinite(value) ? 0 : Math.min(120, Math.max(0, Math.round(value)));
    setWalkMinutes(next);
    try {
      window.localStorage.setItem(HOME_WALK_KEY, String(next));
    } catch {
      // The widget still works without localStorage; it just forgets the setting on reload.
    }
  };

  const today = new Date();
  const firstName = (profile.displayName || dashboard.data?.profile.displayName || "there").split(" ")[0];
  const dateLabel = today.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const d = dashboard.data;

  const useFreeze = async () => {
    setFreezeBusy(true);
    try {
      await api("/api/gamification/freeze", { method: "POST", body: {} });
      toast("Streak freeze saved for yesterday. Rest is part of studying.", "success");
      dashboard.reload();
      brief.reload();
    } catch (error) {
      toast(errorMessage(error), "danger");
    } finally {
      setFreezeBusy(false);
    }
  };

  if (dashboard.loading && !d) {
    return (
      <div>
        <div className="mb-6">
          <div className="skeleton h-4 w-40" />
          <div className="skeleton mt-3 h-12 w-80 max-w-full" />
          <div className="skeleton mt-3 h-4 w-96 max-w-full" />
        </div>
        <LoadingState rows={4} label="Loading your day" />
      </div>
    );
  }

  if (dashboard.error && !d) {
    return (
      <div>
        <KickstartCard userId={user?.id} dueCards={0} nextDeadline={null} />
        <div className="mb-6">
          <p className="section-label mb-2">{dateLabel}</p>
          <h1 className="page-title">Home</h1>
        </div>
        <ErrorState message={dashboard.error} onRetry={dashboard.reload} />
      </div>
    );
  }
  if (!d) return null;

  const g = d.gamification;
  const nextDeadline = d.nextDeadline;
  const daysToDeadline = nextDeadline ? Math.max(0, Math.ceil((new Date(nextDeadline.startAt).getTime() - Date.now()) / 86_400_000)) : null;
  const firstStep = brief.data?.firstStep;
  const streakAtRisk = g.streak === 0 || g.freezesAvailable > 0; // shown as an optional, guilt-free tool
  const nextClass = nextClassSlot(coursesApi.data?.courses ?? [], today);
  const leaveBy = nextClass ? leaveByTime(nextClass.start, walkMinutes) : null;
  const minutesToLeave = leaveBy ? Math.ceil((leaveBy.getTime() - today.getTime()) / 60_000) : null;

  // Weakest topics from quiz misses and the weakest card topic in each deck.
  const weakTopics: { key: string; topic: string; detail: string; to: string; action: string }[] = [];
  const seenWeakTopics = new Set<string>();
  for (const item of d.openReviews) {
    const topic = item.topic.trim();
    const key = topic.toLowerCase();
    if (!key || seenWeakTopics.has(key)) continue;
    seenWeakTopics.add(key);
    weakTopics.push({
      key: `review-${item.id}`, topic,
      detail: `${item.misses} missed quiz question${item.misses === 1 ? "" : "s"}`,
      to: "/quizzes", action: "Review quiz",
    });
  }
  for (const deck of d.decks) {
    const weakest = deck.weakest?.trim();
    if (!weakest) continue;
    const key = weakest.toLowerCase();
    if (seenWeakTopics.has(key)) continue;
    seenWeakTopics.add(key);
    weakTopics.push({
      key: `deck-${deck.id}`, topic: weakest,
      detail: `Weakest card${deck.className ? ` · ${deck.className}` : ""} in ${deck.title}`,
      to: `/flashcards/${deck.id}/study?cram=1`, action: "Cram deck",
    });
  }
  const topWeakTopics = weakTopics.slice(0, 3);

  return (
    <div className="animate-fade-up">
      {/* Daily kickstart prompt: one small thing to do first */}
      <KickstartCard userId={user?.id} dueCards={d.dueCards} nextDeadline={nextDeadline} />

      {/* Next class widget: leave-by time plus a compact Start here reminder */}
      <Card className="mb-5 p-4 sm:p-5" aria-labelledby="next-class-widget-title">
        {coursesApi.loading && !coursesApi.data ? (
          <div className="flex items-center gap-3" role="status" aria-label="Loading your next class">
            <div className="skeleton h-10 w-10 rounded-xl" />
            <div className="flex-1">
              <div className="skeleton h-3 w-24" />
              <div className="skeleton mt-2 h-4 w-56 max-w-full" />
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Clock className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0">
                  <p className="section-label !text-[10px]">Next class</p>
                  {nextClass && leaveBy ? (
                    <>
                      <p id="next-class-widget-title" className="mt-0.5 text-sm font-bold leading-snug text-ink">
                        {nextClass.course.name}
                        <span className="font-medium text-muted">
                          {" · "}{nextClass.course.code ? `${nextClass.course.code} · ` : ""}{dayLabelFor(nextClass.start, today)} {formatTime(nextClass.start)}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted">
                        {nextClass.course.location ? `${nextClass.course.location} · ` : ""}
                        {nextClass.isNow
                          ? "In class now."
                          : minutesToLeave !== null && minutesToLeave <= 0
                            ? `Leave now for ${formatTime(nextClass.start)} (leave-by was ${formatTime(leaveBy)}).`
                            : `Leave by ${formatTime(leaveBy)} (${minutesToLeave} min).`}
                      </p>
                    </>
                  ) : coursesApi.error ? (
                    <p id="next-class-widget-title" className="mt-0.5 text-sm leading-relaxed text-muted">
                      Your timetable could not load. <Link to="/schedule" className="link">Open timetable</Link>
                    </p>
                  ) : (
                    <p id="next-class-widget-title" className="mt-0.5 text-sm leading-relaxed text-muted">
                      No classes on your timetable yet. <Link to="/schedule" className="link">Add your classes</Link>
                    </p>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3 self-end sm:self-center">
                <label htmlFor="home-walk-min" className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted">
                  Walk min
                  <Input
                    id="home-walk-min"
                    type="number"
                    min={0}
                    max={120}
                    step={1}
                    inputMode="numeric"
                    value={walkMinutes}
                    onChange={(event) => changeWalkMinutes(event.target.value)}
                    className="!w-16 !py-1.5 !text-xs"
                    aria-label="Minutes it takes to walk to class"
                  />
                </label>
                <Link to="/daily" className="link text-xs">All leave-by times</Link>
              </div>
            </div>
            <p className="mt-3 border-t border-line/70 pt-2.5 text-[11px] leading-relaxed text-muted">
              Your Start here prompt is above · {d.dueCards} card{d.dueCards === 1 ? "" : "s"} due now{nextDeadline ? ` · next deadline: ${nextDeadline.title}` : ""}.
            </p>
          </>
        )}
      </Card>

      {/* ------------------------------ Header ----------------------------- */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="section-label mb-2">{dateLabel}</p>
          <h1 className="page-title">
            {greeting(today)}, {firstName}.
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted sm:text-[15px]">
            {d.dueCards > 0 && nextDeadline
              ? `${d.dueCards} cards are ready when you are, and ${nextDeadline.title} is due ${relativeDay(nextDeadline.startAt).toLowerCase()}. Start small.`
              : d.dueCards > 0
                ? `${d.dueCards} cards are due today. One round is enough to keep things moving.`
                : nextDeadline
                  ? `Nothing due in cards right now. Next up: ${nextDeadline.title}, due ${relativeDay(nextDeadline.startAt).toLowerCase()}.`
                  : "Your calendar is clear. Pick one small thing, or take the rest you need."}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link to="/notes?new=1" className="btn-secondary">
            <NotebookPen className="h-4 w-4" aria-hidden="true" /> New note
          </Link>
          <Link to="/ai" className="btn-primary">
            <Sparkles className="h-4 w-4" aria-hidden="true" /> Ask AI buddy
          </Link>
        </div>
      </div>

      {/* ----------------------------- Hero grid --------------------------- */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="card-ink flex min-h-[290px] flex-col justify-between p-5 sm:p-6 lg:col-span-7" aria-labelledby="today-plan-title">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full border-[22px] border-[#ffe45c]/90" aria-hidden="true" />
          <div className="relative z-10 flex items-center justify-between gap-3">
            <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Today’s plan
            </p>
            {brief.data?.provider.mock && (
              <Link to="/settings" className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white/75 transition hover:bg-white/15" title="Using the mock AI provider. No key needed.">
                Mock AI
              </Link>
            )}
          </div>
          <div className="relative z-10 my-4 min-h-[96px]">
            {brief.loading && !brief.data ? (
              <div className="space-y-2.5" role="status" aria-label="Writing your daily brief">
                <div className="skeleton h-5 w-4/5 !bg-white/10" />
                <div className="skeleton h-5 w-3/5 !bg-white/10" />
                <div className="skeleton h-4 w-2/3 !bg-white/10" />
              </div>
            ) : brief.data?.brief ? (
              <Markdown className="daily-brief max-w-2xl text-[15px] leading-relaxed text-white/85 [&_em]:text-white/55 [&_strong]:text-white">{brief.data.brief}</Markdown>
            ) : (
              <p className="max-w-xl text-sm leading-relaxed text-white/70">
                {brief.error || "Your brief will appear here once your calendar or cards have something for today."}
              </p>
            )}
          </div>
          <div className="relative z-10 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
            {firstStep ? (
              <>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/45">Start here</p>
                  <p className="mt-0.5 truncate text-sm font-semibold text-white">{firstStep.title}</p>
                </div>
                <Button variant="lemon" onClick={() => navigate(firstStep.path)} className="shrink-0">
                  <Play className="h-3.5 w-3.5" aria-hidden="true" /> Start first step
                </Button>
              </>
            ) : (
              <p className="text-sm text-white/65">Nothing is on fire. Add a deadline or record a lecture when you’re ready.</p>
            )}
          </div>
        </section>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-5">
          {/* Next deadline */}
          <Card className="flex flex-col justify-between p-5">
            <div className="flex items-center justify-between">
              <p className="section-label">Next deadline</p>
              <span className="icon-tile h-8 w-8 rounded-lg"><CalendarDays className="h-4 w-4" aria-hidden="true" /></span>
            </div>
            {nextDeadline ? (
              <>
                <div className="mt-3">
                  <p className="text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">{nextDeadline.title}</p>
                  <p className="mt-1 text-xs text-muted">
                    {relativeDay(nextDeadline.startAt)} · {formatTime(nextDeadline.startAt)}{nextDeadline.weight ? ` · ${nextDeadline.weight}% of grade` : ""}
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between gap-2">
                  <span className="inline-flex items-baseline gap-1 font-display text-4xl leading-none text-ink">
                    {daysToDeadline}<span className="font-sans text-xs font-semibold text-muted">{daysToDeadline === 1 ? "day left" : "days left"}</span>
                  </span>
                  <Link to="/calendar" className="link inline-flex items-center gap-1 text-xs">Calendar <ArrowUpRight className="h-3.5 w-3.5" /></Link>
                </div>
              </>
            ) : (
              <>
                <p className="mt-3 text-sm leading-relaxed text-muted">Nothing due in the next week. Add a deadline when you learn about one.</p>
                <Link to="/calendar" className="link mt-3 inline-flex items-center gap-1 text-xs">Add to calendar <Plus className="h-3.5 w-3.5" /></Link>
              </>
            )}
          </Card>

          {/* Cards due */}
          <Card className="flex flex-col justify-between overflow-hidden p-5">
            <div className="flex items-center justify-between">
              <p className="section-label">Cards due</p>
              <span className="icon-tile h-8 w-8 rounded-lg"><Layers className="h-4 w-4" aria-hidden="true" /></span>
            </div>
            <div className="mt-2 flex items-end justify-between gap-2">
              <span className="font-display text-6xl leading-[0.8] text-ink">{d.dueCards}</span>
              <span className="mb-1 rounded-full bg-lemon px-2 py-1 text-[10px] font-bold text-[#12151f]">{d.study.retention ? `${d.study.retention}% retention` : "new cards"}</span>
            </div>
            <div className="mt-4">
              {d.decks[0] && d.decks[0].due > 0 ? (
                <Link to={`/flashcards/${d.decks[0].id}/study`} className="btn-primary w-full">
                  Study {d.decks[0].due} in {d.decks[0].title.length > 22 ? `${d.decks[0].title.slice(0, 22)}…` : d.decks[0].title} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : (
                <Link to="/flashcards" className="btn-secondary w-full">Open flashcards <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
              )}
            </div>
          </Card>

          {/* Today's classes */}
          <Card className="p-5 sm:col-span-2">
            <div className="flex items-center justify-between">
              <p className="section-label">Today’s classes</p>
              <Link to="/schedule" className="link text-xs">Timetable</Link>
            </div>
            {d.todayClasses.length === 0 ? (
              <div className="mt-3 flex items-center gap-3 rounded-xl bg-paper/70 px-3.5 py-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-muted"><BookOpen className="h-4 w-4" aria-hidden="true" /></span>
                <p className="text-sm leading-relaxed text-muted">No classes on your timetable today. A good day for a 25-minute review or a head start on the next deadline.</p>
              </div>
            ) : (
              <ul className="mt-2 divide-y divide-line/70">
                {d.todayClasses.map((cls) => (
                  <li key={cls.id} className="flex items-center gap-3 py-2.5">
                    <span className="h-9 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: softColorStyle(cls.color).color as string }} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{cls.name}</p>
                      <p className="text-xs text-muted">{cls.code}{cls.location ? ` · ${cls.location}` : ""}</p>
                    </div>
                    <span className="shrink-0 text-xs font-semibold tabular-nums text-ink">{formatTime(`2000-01-01T${cls.startTime}:00`)}{cls.endTime ? `–${formatTime(`2000-01-01T${cls.endTime}:00`)}` : ""}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {/* --------------------------- Quick actions ------------------------- */}
      <div className="no-scrollbar mt-5 flex gap-2 overflow-x-auto pb-1">
        {[
          { to: "/lectures?new=1", icon: Mic, label: "Record a lecture" },
          { to: "/flashcards?new=1", icon: Layers, label: "Make cards from photos or text" },
          { to: "/arcade", icon: Gamepad2, label: "Play flashcard games" },
          { to: "/quizzes", icon: Target, label: "Practice quiz" },
          { to: "/food", icon: Timer, label: "Plan cheap meals" },
          { to: "/focus", icon: Clock, label: "Start a focus timer" },
          { to: "/tasks", icon: ListTodo, label: "Add a to-do or chore" },
          { to: "/reset", icon: RotateCcw, label: "Weekly reset" },
        ].map((item) => (
          <Link key={item.to + item.label} to={item.to} className="inline-flex shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2 text-[13px] font-semibold text-ink transition hover:-translate-y-0.5 hover:border-primary/40 hover:text-primary">
            <item.icon className="h-4 w-4 text-primary" aria-hidden="true" /> {item.label}
          </Link>
        ))}
      </div>

      {/* ------------------------------ Arcade banner ---------------------- */}
      <Link
        to="/arcade"
        className="group relative mt-5 flex flex-col gap-4 overflow-hidden rounded-[1.75rem] p-5 text-white shadow-lift transition hover:-translate-y-0.5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
        style={{ backgroundImage: playerStage.bg }}
      >
        <div className="pointer-events-none absolute -right-9 -top-12 h-36 w-36 rounded-full border-[20px] border-white/10" aria-hidden="true" />
        <div className="relative z-10 flex items-center gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/20 bg-white/15 text-2xl" role="img" aria-label={`${playerAvatar.label} avatar`}>
            {playerAvatar.emoji}
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color: playerStage.glow }}>Arcade · 10 games</p>
            <p className="mt-0.5 font-display text-2xl leading-none sm:text-3xl">Study break? Turn your cards into a game.</p>
            <p className="mt-1 text-xs text-white/80 sm:text-sm">Quiz Rush, Match Mania, Boss Battle, Term Bingo, and more. Built from your decks.</p>
          </div>
        </div>
        <span className="relative z-10 inline-flex shrink-0 items-center gap-2 self-start rounded-xl bg-lemon px-4 py-2.5 text-sm font-bold text-[#12151f] sm:self-center">
          Play now <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" aria-hidden="true" />
        </span>
      </Link>

      {/* ------------------------------ Lower grid ------------------------- */}
      <div className="mt-7 grid gap-5 xl:grid-cols-12">
        <div className="space-y-7 xl:col-span-8">
          {/* Continue studying */}
          <section aria-labelledby="continue-title">
            <SectionTitle
              title={<span id="continue-title">Continue studying</span>}
              description="Decks with cards due now. Cram order puts the weakest first."
              action={<Link to="/flashcards" className="link inline-flex items-center gap-1 text-xs">All decks <ArrowRight className="h-3.5 w-3.5" /></Link>}
            />
            {d.decks.length === 0 ? (
              <EmptyState
                icon={<Layers className="h-6 w-6" />}
                title="No decks yet"
                description="Paste a paragraph from your notes and Blue Book will make the first cards in seconds."
                action={<Link to="/flashcards?new=1" className="btn-primary"><Plus className="h-4 w-4" /> Make my first deck</Link>}
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {d.decks.map((deck, index) => {
                  const done = deck.total > 0 ? ((deck.total - deck.due) / deck.total) * 100 : 0;
                  return (
                    <Card key={deck.id} className="group flex flex-col p-4 transition hover:-translate-y-0.5 hover:border-primary/35">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          {deck.className && <Pill tone="primary" className="mb-2">{deck.className}</Pill>}
                          <h3 className="truncate text-[15px] font-bold tracking-[-0.01em] text-ink">{deck.title}</h3>
                          <p className="mt-0.5 text-xs text-muted">{deck.total} cards{deck.examDate ? ` · exam ${formatDate(`${deck.examDate}T12:00:00`)}` : ""}</p>
                        </div>
                        <span className={cn("flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-2xl text-center", deck.due > 0 ? (index === 0 ? "bg-primary text-primary-ink" : "bg-lemon text-[#12151f]") : "bg-mint/50 text-ink")}>
                          <span className="text-base font-bold leading-none">{deck.due}</span>
                          <span className="mt-0.5 text-[8px] font-bold uppercase tracking-wider">due</span>
                        </span>
                      </div>
                      <div className="mt-4">
                        <ProgressBar value={done} tone={deck.due === 0 ? "success" : index === 0 ? "primary" : "lemon"} label={`${deck.title}: ${Math.round(done)}% not due`} />
                      </div>
                      <div className="mt-4 flex items-center justify-between gap-2">
                        <span className="text-xs text-muted">{deck.retention ? `${deck.retention}% est. retention` : "New deck"}</span>
                        <div className="flex gap-1.5">
                          {deck.examDate && <Link to={`/flashcards/${deck.id}/study?cram=1`} className="btn-secondary btn-sm">Cram</Link>}
                          <Link to={`/flashcards/${deck.id}/study`} className="btn-primary btn-sm">{deck.due > 0 ? "Study" : "Preview"} <ArrowRight className="h-3.5 w-3.5" /></Link>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>

          {/* Upcoming deadlines */}
          <section aria-labelledby="deadlines-title">
            <SectionTitle
              title={<span id="deadlines-title">Coming up</span>}
              description="Sorted by due date. Grade weight and effort are on the calendar."
              action={<Link to="/calendar" className="link inline-flex items-center gap-1 text-xs">Open calendar <ArrowRight className="h-3.5 w-3.5" /></Link>}
            />
            {d.deadlines.length === 0 ? (
              <EmptyState
                icon={<CalendarDays className="h-6 w-6" />}
                title="No deadlines on the calendar"
                description="Upload a syllabus and Blue Book can pull out the dates and grading weights for you to review."
                action={<Link to="/calendar?import=1" className="btn-primary">Import a syllabus</Link>}
              />
            ) : (
              <Card className="overflow-hidden">
                <ul className="divide-y divide-line/70">
                  {d.deadlines.map((event) => {
                    const date = new Date(event.startAt);
                    const day = date.getDate();
                    const month = date.toLocaleDateString("en-US", { month: "short" });
                    const soon = new Date(event.startAt).getTime() - Date.now() < 2 * 86_400_000;
                    return (
                      <li key={event.id} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
                        <span className={cn("flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border text-center", soon ? "border-lemon bg-lemon text-[#12151f]" : "border-line bg-paper text-ink")}>
                          <span className="text-[9px] font-bold uppercase tracking-wider opacity-70">{month}</span>
                          <span className="font-display text-2xl leading-none">{day}</span>
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-ink">{event.title}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                            <span>{relativeDay(event.startAt)} · {formatTime(event.startAt)}</span>
                            {event.type === "exam" && <Pill tone="danger" className="!py-0.5 !text-[10px]">Exam</Pill>}
                            {event.weight > 0 && <span>· {event.weight}% of grade</span>}
                            <span>· about {formatMinutesLabel(event.effortMinutes)}</span>
                          </p>
                        </div>
                        <Link to="/calendar" className="btn-icon h-9 w-9" aria-label={`Open ${event.title} in calendar`}>
                          <ArrowUpRight className="h-4 w-4" />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )}
          </section>

          {/* Weak topics from quizzes */}
          {d.openReviews.length > 0 && (
            <section aria-labelledby="review-title">
              <SectionTitle title={<span id="review-title">Worth another look</span>} description="Topics a quiz flagged. They clear when you get them right next time." action={<Link to="/quizzes" className="link text-xs">Review queue</Link>} />
              <div className="flex flex-wrap gap-2">
                {d.openReviews.map((item) => (
                  <Link key={item.id} to="/quizzes" className="inline-flex items-center gap-2 rounded-2xl border border-coral/30 bg-coral/[0.07] px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:border-coral">
                    <AlertTriangle className="h-4 w-4 text-coral" aria-hidden="true" />
                    {item.topic}
                    <span className="text-xs font-medium text-muted">{item.misses} miss{item.misses === 1 ? "" : "es"}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* ------------------------------ Side rail ------------------------- */}
        <aside className="space-y-5 xl:col-span-4">
          {/* Study pulse */}
          <section className="card-lemon p-5" aria-labelledby="pulse-title">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#12151f]/60">Study pulse</p>
                <h2 id="pulse-title" className="mt-1 font-display text-[2.2rem] leading-none text-[#12151f]">{g.streak}-day streak</h2>
                <p className="mt-1 text-xs font-medium text-[#12151f]/65">Rest days are allowed. A freeze covers a missed day.</p>
              </div>
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[#12151f] bg-[#fbf8f0] text-[#12151f]">
                <Flame className="h-6 w-6 text-[#ff7a59]" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-4 rounded-2xl border border-[#12151f]/10 bg-[#fbf8f0]/80 p-3.5">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-[#12151f]">Level {g.level.level} · {g.level.title}</span>
                <span className="text-[#12151f]/60">{g.xp} / {g.level.next} XP</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#12151f]/10">
                <div className="h-full rounded-full bg-[#1f4bff]" style={{ width: `${Math.round(g.level.progress * 100)}%` }} />
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <p className="font-display text-3xl leading-none text-[#12151f]">{g.xp}</p>
                <p className="mt-1 text-[11px] font-semibold text-[#12151f]/60">Total XP</p>
              </div>
              <div>
                <p className="font-display text-3xl leading-none text-[#12151f]">{d.study.minutesToday}<span className="ml-1 font-sans text-xs font-semibold">min</span></p>
                <p className="mt-1 text-[11px] font-semibold text-[#12151f]/60">Studied today</p>
              </div>
            </div>
            {g.chart.length > 0 && (
              <div className="mt-4 rounded-2xl bg-[#fbf8f0]/80 p-3">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#12151f]/55">XP this week</p>
                <MiniBars data={g.chart.map((c) => ({ label: c.day.slice(0, 1), value: c.xp }))} tone="primary" height={62} formatValue={(v) => `${v} XP`} />
              </div>
            )}
            {g.badges.some((badge) => badge.earned) && (
              <div className="mt-4">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#12151f]/55">Badges earned</p>
                <div className="flex flex-wrap gap-1.5">
                  {g.badges.filter((badge) => badge.earned).slice(0, 5).map((badge) => (
                    <span key={badge.id} className="inline-flex items-center gap-1 rounded-full border border-[#12151f]/15 bg-[#fbf8f0] px-2.5 py-1 text-[11px] font-bold text-[#12151f]" title={badge.description}>
                      <Trophy className="h-3 w-3 text-[#b06c06]" aria-hidden="true" /> {badge.name}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {streakAtRisk && g.freezesAvailable > 0 && (
              <button type="button" onClick={useFreeze} disabled={freezeBusy} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#12151f]/20 bg-[#fbf8f0]/70 px-3 py-2.5 text-xs font-bold text-[#12151f] transition hover:bg-[#fbf8f0] disabled:opacity-60">
                <Snowflake className="h-3.5 w-3.5" aria-hidden="true" /> {freezeBusy ? "Saving freeze…" : `Use a freeze for yesterday (${g.freezesAvailable} left)`}
              </button>
            )}
          </section>

          {/* Weakest topic this week */}
          <Card className="p-5" aria-labelledby="weak-topic-title">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">Weakest topic this week</p>
                <h2 id="weak-topic-title" className="mt-1 text-[15px] font-bold text-ink">Start with the shakiest one</h2>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-coral/15 text-coral"><AlertTriangle className="h-4 w-4" aria-hidden="true" /></span>
            </div>
            {topWeakTopics.length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed text-muted">No weak spots yet. Quiz misses and the weakest topics in your decks will show up here.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {topWeakTopics.map((item, index) => (
                  <li key={item.key}>
                    <Link to={item.to} className="group flex items-center gap-3 rounded-xl border border-coral/25 bg-coral/[0.05] px-3.5 py-2.5 transition hover:border-coral/60">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-coral/15 text-[11px] font-bold text-coral">{index + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-ink">{item.topic}</span>
                        <span className="block truncate text-[11px] text-muted">{item.detail}</span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-primary">{item.action} <ArrowRight className="h-3 w-3" aria-hidden="true" /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-[11px] leading-relaxed text-muted">Built from quiz misses and the weakest topics in your decks. Clearing one topic is enough for today.</p>
          </Card>

          {/* Recent notes */}
          <section aria-labelledby="notes-title">
            <SectionTitle title={<span id="notes-title">Pick up a note</span>} action={<Link to="/notes" className="link text-xs">All notes</Link>} />
            {d.recentNotes.length === 0 ? (
              <Card className="p-4">
                <p className="text-sm leading-relaxed text-muted">No notes yet. Start with a blank page, or use a Cornell or lab report template.</p>
                <Link to="/notes?new=1" className="btn-primary btn-sm mt-3"><Plus className="h-3.5 w-3.5" /> New note</Link>
              </Card>
            ) : (
              <div className="space-y-2.5">
                {d.recentNotes.map((note) => (
                  <Link key={note.id} to={`/notes/${note.id}`} className="card group flex items-start gap-3 p-3.5 transition hover:-translate-y-0.5 hover:border-primary/35">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <NotebookPen className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-ink">{note.title}</span>
                      <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-muted">{note.excerpt || "Empty note"}</span>
                    </span>
                    <ArrowUpRight className="mt-1 h-3.5 w-3.5 shrink-0 text-faint transition group-hover:text-primary" aria-hidden="true" />
                  </Link>
                ))}
              </div>
            )}
            <Link to="/notes?ask=1" className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-dashed border-primary/30 bg-primary/[0.045] px-4 py-3 text-sm font-semibold text-primary transition hover:bg-primary/[0.08]">
              <span className="inline-flex items-center gap-2"><Sparkles className="h-4 w-4" aria-hidden="true" /> Ask your notes a question</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </section>

          {/* Quiz nudge */}
          {d.quizzes.length > 0 && (
            <section aria-labelledby="quiz-nudge-title">
              <SectionTitle title={<span id="quiz-nudge-title">Ready when you are</span>} />
              <div className="space-y-2.5">
                {d.quizzes.map((quiz) => (
                  <Card key={quiz.id} className="flex items-center gap-3 p-3.5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-coral/15 text-coral"><CheckCircle2 className="h-5 w-5" aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-ink">{quiz.title}</p>
                      <p className="text-xs text-muted">{quiz.questionCount} questions · {quiz.levelLabel} · not tried yet</p>
                    </div>
                    <Link to={`/quizzes/${quiz.id}`} className="btn-secondary btn-sm">Start</Link>
                  </Card>
                ))}
              </div>
            </section>
          )}

          {/* Honest provider note */}
          {brief.data?.provider.mock && (
            <InlineNotice tone="mock">
              <strong className="font-semibold">Mock AI is on.</strong> Everything works without a key. Tutor answers and briefs are simpler until you add a real AI key on the server.
            </InlineNotice>
          )}
          {brief.data?.provider.available === false && (
            <InlineNotice tone="mock">
              <strong className="font-semibold">AI provider not configured.</strong> {brief.data.provider.error ?? "Add the missing API key on the server and restart."}
            </InlineNotice>
          )}
        </aside>
      </div>
    </div>
  );
}
