import React, { useMemo, useState } from "react";
import {
  AlertTriangle, CalendarDays, Check, Copy, ExternalLink, Footprints, Gift, Plus, Search, ShieldCheck, Sparkles, Star,
  Trash2, Trophy, Users, Utensils,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle, useNow } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import { dateKeyLocal, daysBetweenKeys } from "../lib/collegeTools";
import {
  birthdayLabel, buildConflictScript, clockLabel, collectSignupDeadlines, CONFLICT_GUIDE, currentOneNew, DAY_LABELS,
  deadlineLabel, extendWalk, filterSavedClubs, freeSlotLabel, freeTimeOverlap, hallStatus, initialCampusBoardState,
  isValidDateKey, JOB_STATUS_LABEL, nextBirthday, normalizeCampusBoardState, parseClockToMinutes, pickOneNewIdea,
  QUIET_LABELS, searchClubIdeas, walkEtaLabel, walkRemainingMs,
  type Birthday, type CampusBoardState, type CampusResource, type ClubIdea, type Commute, type ConflictIssue, type DiningHall,
  type FoodEntry, type FreeSlot, type FreeTimeState, type GoingEvent, type GoingStatus, type JobOpening, type JobStatus,
  type Meetup, type QuietLevel, type SavedClub, type SportSignup, type StudyPlace,
} from "../lib/campusBoard";
import { Button, Card, ErrorState, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, Select, Tabs, Textarea } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatClock, formatDate, timeAgo, uid } from "../lib/utils";

type Toast = (message: string, tone?: "default" | "success" | "danger" | "info") => void;
type Mutate = (updater: (current: CampusBoardState) => CampusBoardState) => void;
interface SectionProps { state: CampusBoardState; mutate: Mutate; toast: Toast }

type TabId = "people" | "spaces" | "plan" | "safety" | "dates";

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: "people", label: "Find your people", icon: <Users className="h-3.5 w-3.5" /> },
  { id: "spaces", label: "Food & spaces", icon: <Utensils className="h-3.5 w-3.5" /> },
  { id: "plan", label: "Plan & share", icon: <CalendarDays className="h-3.5 w-3.5" /> },
  { id: "safety", label: "Safety & jobs", icon: <ShieldCheck className="h-3.5 w-3.5" /> },
  { id: "dates", label: "Dates", icon: <Gift className="h-3.5 w-3.5" /> },
];

const MAX_LIST = 150;

/* ------------------------------ Shared bits ---------------------------- */

async function copyText(text: string, toast: Toast, ok = "Copied."): Promise<void> {
  const clean = text.trim();
  if (!clean) {
    toast("Nothing to copy yet.", "info");
    return;
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(clean);
      toast(ok, "success");
      return;
    }
    throw new Error("Clipboard not available");
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = clean;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const done = document.execCommand("copy");
      area.remove();
      if (!done) throw new Error("Copy failed");
      toast(ok, "success");
    } catch {
      toast("Could not copy. Select the text and copy it yourself.", "danger");
    }
  }
}

function safeHref(value: string): string {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[\w.-]+\.[a-z]{2,}([/?#].*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return "";
}

function useDraft<T extends object>(initial: T) {
  const [draft, setDraft] = useState<T>(initial);
  const setDraftValue = <K extends keyof T,>(key: K, value: T[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const reset = () => setDraft(initial);
  return { draft, setDraftValue, setDraft, reset };
}

function Tool({ n, title, hint, children }: { n: number; title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-primary/10 px-1.5 text-[10px] font-bold text-primary" aria-label={`Idea ${n}`}>
          #{n}
        </span>
        <h2 className="text-[15px] font-bold tracking-[-0.01em] text-ink">{title}</h2>
      </div>
      {hint && <p className="mb-3 text-xs leading-relaxed text-muted">{hint}</p>}
      <div className="space-y-3">{children}</div>
    </Card>
  );
}

function Labeled({ label, children, className, optional }: { label: string; children: React.ReactNode; className?: string; optional?: boolean }) {
  return (
    <label className={cn("block min-w-0", className)}>
      <span className="mb-1 block text-[11px] font-semibold text-muted">{label}{optional ? " (optional)" : ""}</span>
      {children}
    </label>
  );
}

function FormGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-2 sm:grid-cols-2">{children}</div>;
}

function EmptyHint({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line bg-paper/50 px-3.5 py-4 text-xs leading-relaxed text-muted">{children}</div>;
}

function DeleteButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={label} title={label} onClick={onClick}>
      <Trash2 className="h-3.5 w-3.5" />
    </button>
  );
}

function CopyButton({ text, toast, label = "Copy" }: { text: string; toast: Toast; label?: string }) {
  return (
    <Button type="button" size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copyText(text, toast)}>
      {label}
    </Button>
  );
}

function ToggleChip({ active, onClick, children, label }: { active: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition",
        active ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-muted hover:border-primary/40 hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

function dateLabel(value: string): string {
  return isValidDateKey(value) ? formatDate(`${value}T12:00:00`, { weekday: "short", month: "short", day: "numeric" }) : "date not set";
}

function DeadlinePill({ deadline, todayKey }: { deadline: string; todayKey: string }) {
  if (!isValidDateKey(deadline)) return null;
  const days = daysBetweenKeys(todayKey, deadline);
  if (days === null) return null;
  const tone = days < 0 ? "muted" : days <= 7 ? "lemon" : "default";
  return <Pill tone={tone}>{deadlineLabel(days)}</Pill>;
}

function LinkOut({ href, children }: { href: string; children?: React.ReactNode }) {
  const url = safeHref(href);
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" className="link inline-flex items-center gap-1 break-all text-xs">
      {children ?? "Open link"} <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
    </a>
  );
}

/* ============================== 37. CLUBS ============================== */

function ClubFinder({ state, mutate, toast }: SectionProps) {
  const [query, setQuery] = useState("");
  const [day, setDay] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const { draft, setDraftValue, reset } = useDraft({ name: "", interest: "", day: -1, time: "", place: "", contact: "", link: "", deadline: "" });
  const [error, setError] = useState("");

  const ideas = useMemo(() => searchClubIdeas(query, day), [query, day]);
  const saved = useMemo(() => filterSavedClubs(state.clubs, query, day), [state.clubs, query, day]);
  const visibleIdeas = showAll ? ideas : ideas.slice(0, 6);

  const saveIdea = (idea: ClubIdea) => {
    if (state.clubs.length >= MAX_LIST) {
      toast(`Your club list is full (${MAX_LIST}). Remove one first.`, "info");
      return;
    }
    const club: SavedClub = {
      id: uid("club"), name: idea.name, interest: idea.tags[0] ?? "", day: day ?? idea.days[0] ?? -1, time: "", place: "",
      contact: "", link: "", wantVisit: false, signupDeadline: "",
    };
    mutate((current) => ({ ...current, clubs: [...current.clubs, club] }));
    toast(`Saved “${idea.name}” to your list. Add the real club details when you find them.`, "success");
  };

  const saveClub = () => {
    if (!draft.name.trim()) { setError("Add a club name."); return; }
    if (state.clubs.length >= MAX_LIST) { setError(`Your club list is full (${MAX_LIST}). Remove one first.`); return; }
    const club: SavedClub = {
      id: uid("club"), name: draft.name.trim().slice(0, 120), interest: draft.interest.trim().slice(0, 60),
      day: draft.day, time: draft.time.trim().slice(0, 40), place: draft.place.trim().slice(0, 120),
      contact: draft.contact.trim().slice(0, 120), link: draft.link.trim().slice(0, 300),
      wantVisit: false, signupDeadline: isValidDateKey(draft.deadline) ? draft.deadline : "",
    };
    mutate((current) => ({ ...current, clubs: [...current.clubs, club] }));
    reset();
    setError("");
    setAdding(false);
    toast("Club added.", "success");
  };

  const todayKey = dateKeyLocal();

  return (
    <Tool n={37} title="Club finder" hint="Search common kinds of clubs and keep your own shortlist. These are club types, not a live directory of your school. Check your school's club list or student involvement office for real names and meeting times.">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try “music”, “service”, “pre-med”…" className="pl-9" aria-label="Search clubs by interest" />
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by meeting day">
        <ToggleChip active={day === null} onClick={() => setDay(null)}>Any day</ToggleChip>
        {DAY_LABELS.map((label, index) => (
          <ToggleChip key={label} active={day === index} onClick={() => setDay(index)}>{label}</ToggleChip>
        ))}
      </div>

      <div>
        <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Ideas to look for · days are only a common guess</p>
        {visibleIdeas.length === 0 ? (
          <EmptyHint>No club type matches that search. Try a broader word, or add your own club below.</EmptyHint>
        ) : (
          <ul className="space-y-2">
            {visibleIdeas.map((idea) => (
              <li key={idea.id} className="flex items-start gap-3 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{idea.name}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{idea.blurb}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {idea.tags.slice(0, 3).map((tag) => <Pill key={tag} className="!py-0.5 !text-[10px]">{tag}</Pill>)}
                    <Pill className="!py-0.5 !text-[10px]">{idea.days.map((value) => DAY_LABELS[value]).join(", ")} (common)</Pill>
                  </div>
                </div>
                <Button type="button" size="sm" variant="secondary" onClick={() => saveIdea(idea)}>Save</Button>
              </li>
            ))}
          </ul>
        )}
        {ideas.length > 6 && (
          <Button type="button" size="sm" variant="ghost" className="mt-2" onClick={() => setShowAll((value) => !value)}>
            {showAll ? "Show fewer ideas" : `Show all ${ideas.length} ideas`}
          </Button>
        )}
      </div>

      <div className="border-t border-line pt-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">My club list · {state.clubs.length}</p>
          <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAdding((value) => !value)}>
            {adding ? "Close" : "Add a club"}
          </Button>
        </div>
        {adding && (
          <div className="mb-3 space-y-2 rounded-xl border border-line bg-paper/40 p-3">
            {error && <InlineNotice tone="danger">{error}</InlineNotice>}
            <FormGrid>
              <Labeled label="Club name"><Input value={draft.name} onChange={(event) => setDraftValue("name", event.target.value)} placeholder="e.g. Film club" maxLength={120} aria-label="Club name" /></Labeled>
              <Labeled label="Interest or type"><Input value={draft.interest} onChange={(event) => setDraftValue("interest", event.target.value)} placeholder="arts, sports, major…" maxLength={60} aria-label="Club interest or type" /></Labeled>
              <Labeled label="Meets on">
                <Select value={draft.day} onChange={(event) => setDraftValue("day", Number(event.target.value))} aria-label="Club meeting day">
                  <option value={-1}>Day not set</option>
                  {DAY_LABELS.map((label, index) => <option key={label} value={index}>{label}</option>)}
                </Select>
              </Labeled>
              <Labeled label="Meeting time"><Input value={draft.time} onChange={(event) => setDraftValue("time", event.target.value)} placeholder="e.g. 6:30 PM" maxLength={40} aria-label="Club meeting time" /></Labeled>
              <Labeled label="Place"><Input value={draft.place} onChange={(event) => setDraftValue("place", event.target.value)} placeholder="Building or room" maxLength={120} aria-label="Club meeting place" /></Labeled>
              <Labeled label="Signup deadline"><Input type="date" value={draft.deadline} onChange={(event) => setDraftValue("deadline", event.target.value)} aria-label="Club signup deadline" /></Labeled>
              <Labeled label="Contact"><Input value={draft.contact} onChange={(event) => setDraftValue("contact", event.target.value)} placeholder="Email, phone, or @handle" maxLength={120} aria-label="Club contact" /></Labeled>
              <Labeled label="Link"><Input value={draft.link} onChange={(event) => setDraftValue("link", event.target.value)} placeholder="Optional link" maxLength={300} aria-label="Club link" /></Labeled>
            </FormGrid>
            <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={saveClub}>Save club</Button>
          </div>
        )}
        {state.clubs.length === 0 ? (
          <EmptyHint>No clubs saved yet. Save an idea above, or add a real club you found on campus.</EmptyHint>
        ) : saved.length === 0 ? (
          <EmptyHint>No saved clubs match this search or day filter.</EmptyHint>
        ) : (
          <ul className="space-y-2">
            {saved.map((club) => (
              <li key={club.id} className="flex items-start gap-2 rounded-xl border border-line px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{club.name}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    {club.interest && <span>{club.interest}</span>}
                    {club.day >= 0 && <span>· {DAY_LABELS[club.day]}{club.time ? ` ${club.time}` : ""}</span>}
                    {club.place && <span>· {club.place}</span>}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {club.wantVisit && <Pill tone="success">Want to visit</Pill>}
                    <DeadlinePill deadline={club.signupDeadline} todayKey={todayKey} />
                    {club.contact && <span className="text-[11px] text-muted">{club.contact}</span>}
                    <LinkOut href={club.link} />
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button type="button" size="sm" variant={club.wantVisit ? "primary" : "secondary"} onClick={() => mutate((current) => ({ ...current, clubs: current.clubs.map((item) => item.id === club.id ? { ...item, wantVisit: !item.wantVisit } : item) }))}>
                    {club.wantVisit ? "Visiting" : "Want to visit"}
                  </Button>
                  <DeleteButton label={`Delete ${club.name}`} onClick={() => mutate((current) => ({ ...current, clubs: current.clubs.filter((item) => item.id !== club.id) }))} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Tool>
  );
}

/* ============================ 45. MEETUPS ============================== */

function MeetupsBoard({ state, mutate, toast }: SectionProps) {
  const [open, setOpen] = useState(false);
  const { draft, setDraftValue, reset } = useDraft({ title: "", major: "", year: "", place: "", date: "", time: "", signupBy: "", spots: "" });
  const [error, setError] = useState("");
  const todayKey = dateKeyLocal();

  const rows = useMemo(() => [...state.meetups].sort((a, b) => {
    const aUpcoming = !a.date || a.date >= todayKey;
    const bUpcoming = !b.date || b.date >= todayKey;
    if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
    return (a.date || "9999").localeCompare(b.date || "9999");
  }), [state.meetups, todayKey]);

  const addMeetup = () => {
    if (!draft.title.trim()) { setError("Add a short title for the meetup."); return; }
    if (state.meetups.length >= MAX_LIST) { setError(`Your meetup list is full (${MAX_LIST}).`); return; }
    const meetup: Meetup = {
      id: uid("meetup"), title: draft.title.trim().slice(0, 140), major: draft.major.trim().slice(0, 80), year: draft.year.trim().slice(0, 40),
      place: draft.place.trim().slice(0, 140), date: isValidDateKey(draft.date) ? draft.date : "", time: draft.time.trim().slice(0, 40),
      signupBy: isValidDateKey(draft.signupBy) ? draft.signupBy : "", spots: draft.spots.trim().slice(0, 40), interested: false,
    };
    mutate((current) => ({ ...current, meetups: [...current.meetups, meetup] }));
    reset();
    setError("");
    setOpen(false);
    toast("Meetup added to your board.", "success");
  };

  return (
    <Tool n={45} title="Meetup board by major and class year" hint="A personal list of meetups you want to join, plus a ready-to-send invite. There is no live feed here. Add what you find on group chats, flyers, or class announcements.">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{state.meetups.length} meetup{state.meetups.length === 1 ? "" : "s"} saved</p>
        <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Add a meetup"}</Button>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="Title"><Input value={draft.title} onChange={(event) => setDraftValue("title", event.target.value)} placeholder="e.g. CS study meetup" maxLength={140} aria-label="Meetup title" /></Labeled>
            <Labeled label="Major or topic"><Input value={draft.major} onChange={(event) => setDraftValue("major", event.target.value)} placeholder="e.g. Computer science" maxLength={80} aria-label="Meetup major" /></Labeled>
            <Labeled label="Class year">
              <Select value={draft.year} onChange={(event) => setDraftValue("year", event.target.value)} aria-label="Meetup class year">
                <option value="">Any year</option>
                {["First year", "Second year", "Third year", "Fourth year", "Grad student", "Transfer"].map((value) => <option key={value} value={value}>{value}</option>)}
              </Select>
            </Labeled>
            <Labeled label="Place"><Input value={draft.place} onChange={(event) => setDraftValue("place", event.target.value)} placeholder="Library lobby, cafe…" maxLength={140} aria-label="Meetup place" /></Labeled>
            <Labeled label="Date"><Input type="date" value={draft.date} onChange={(event) => setDraftValue("date", event.target.value)} aria-label="Meetup date" /></Labeled>
            <Labeled label="Time"><Input value={draft.time} onChange={(event) => setDraftValue("time", event.target.value)} placeholder="e.g. 4:00 PM" maxLength={40} aria-label="Meetup time" /></Labeled>
            <Labeled label="RSVP by"><Input type="date" value={draft.signupBy} onChange={(event) => setDraftValue("signupBy", event.target.value)} aria-label="Meetup RSVP date" /></Labeled>
            <Labeled label="Spots"><Input value={draft.spots} onChange={(event) => setDraftValue("spots", event.target.value)} placeholder="e.g. 8 people" maxLength={40} aria-label="Meetup spots" /></Labeled>
          </FormGrid>
          <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={addMeetup}>Save meetup</Button>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyHint>No meetups saved. Add one with a major and year so you can find people in your classes.</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {rows.map((meetup) => {
            const invite = `Hey! I'm going to ${meetup.title}${meetup.major ? ` (${meetup.major}${meetup.year ? `, ${meetup.year}` : ""})` : meetup.year ? ` (${meetup.year})` : ""}. ${meetup.date ? `${dateLabel(meetup.date)}${meetup.time ? ` at ${meetup.time}` : ""}` : meetup.time || "Time to be decided"}${meetup.place ? ` · ${meetup.place}` : ""}. ${meetup.spots ? `Spots: ${meetup.spots}. ` : ""}Want to come with me?`;
            const past = Boolean(meetup.date) && meetup.date < todayKey;
            return (
              <li key={meetup.id} className={cn("rounded-xl border border-line px-3 py-2.5", past && "opacity-60")}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink">{meetup.title}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                      {meetup.major && <span>{meetup.major}</span>}
                      {meetup.year && <span>· {meetup.year}</span>}
                      {meetup.date && <span>· {dateLabel(meetup.date)}{meetup.time ? ` ${meetup.time}` : ""}</span>}
                      {meetup.place && <span>· {meetup.place}</span>}
                      {meetup.spots && <span>· {meetup.spots}</span>}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <DeadlinePill deadline={meetup.signupBy} todayKey={todayKey} />
                      {meetup.interested && <Pill tone="success">Interested</Pill>}
                      {past && <Pill tone="muted">Past</Pill>}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    <Button type="button" size="sm" variant={meetup.interested ? "primary" : "secondary"} onClick={() => mutate((current) => ({ ...current, meetups: current.meetups.map((item) => item.id === meetup.id ? { ...item, interested: !item.interested } : item) }))}>
                      {meetup.interested ? "Going" : "Interested"}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copyText(invite, toast, "Invite copied.")}>Invite</Button>
                    <DeleteButton label={`Delete meetup ${meetup.title}`} onClick={() => mutate((current) => ({ ...current, meetups: current.meetups.filter((item) => item.id !== meetup.id) }))} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Tool>
  );
}

/* ========================= 46. COMMUTE BUDDY =========================== */

function CommuteBoard({ state, mutate, toast }: SectionProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const { draft, setDraftValue, reset } = useDraft({ from: "", to: "", date: "", time: "", mode: "Walk", contact: "" });
  const [error, setError] = useState("");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.commutes.filter((item) => !q || `${item.from} ${item.to} ${item.mode} ${item.date}`.toLowerCase().includes(q));
  }, [state.commutes, query]);

  const addCommute = () => {
    if (!draft.from.trim() || !draft.to.trim()) { setError("Add where you leave from and where you are going."); return; }
    if (state.commutes.length >= MAX_LIST) { setError(`Your commute list is full (${MAX_LIST}).`); return; }
    const commute: Commute = {
      id: uid("commute"), from: draft.from.trim().slice(0, 120), to: draft.to.trim().slice(0, 120),
      date: isValidDateKey(draft.date) ? draft.date : "", time: draft.time.trim().slice(0, 40), mode: draft.mode,
      contact: draft.contact.trim().slice(0, 120), matched: false,
    };
    mutate((current) => ({ ...current, commutes: [...current.commutes, commute] }));
    reset();
    setError("");
    setOpen(false);
    toast("Trip added to your commute board.", "success");
  };

  return (
    <Tool n={46} title="Commute buddy board" hint="Post a trip you make often and find someone on the same route. Meet in a public place and tell a friend your plan.">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter by route or mode…" className="pl-9" aria-label="Filter commute trips" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{state.commutes.length} trip{state.commutes.length === 1 ? "" : "s"} saved</p>
        <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Add a trip"}</Button>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="From"><Input value={draft.from} onChange={(event) => setDraftValue("from", event.target.value)} placeholder="e.g. North dorm" maxLength={120} aria-label="Trip start" /></Labeled>
            <Labeled label="To"><Input value={draft.to} onChange={(event) => setDraftValue("to", event.target.value)} placeholder="e.g. Main campus" maxLength={120} aria-label="Trip end" /></Labeled>
            <Labeled label="Date"><Input type="date" value={draft.date} onChange={(event) => setDraftValue("date", event.target.value)} aria-label="Trip date" /></Labeled>
            <Labeled label="Time"><Input value={draft.time} onChange={(event) => setDraftValue("time", event.target.value)} placeholder="e.g. 8:15 AM" maxLength={40} aria-label="Trip time" /></Labeled>
            <Labeled label="Mode">
              <Select value={draft.mode} onChange={(event) => setDraftValue("mode", event.target.value)} aria-label="Trip mode">
                {["Walk", "Bus", "Shuttle", "Train", "Bike", "Drive", "Other"].map((value) => <option key={value} value={value}>{value}</option>)}
              </Select>
            </Labeled>
            <Labeled label="Contact"><Input value={draft.contact} onChange={(event) => setDraftValue("contact", event.target.value)} placeholder="How to reach you" maxLength={120} aria-label="Trip contact" /></Labeled>
          </FormGrid>
          <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={addCommute}>Save trip</Button>
        </div>
      )}
      <InlineNotice tone="info"><strong className="font-semibold">Safety first.</strong> Meet in a public place, share your trip with a friend, and trust your gut. You do not have to share your phone number or address.</InlineNotice>
      {rows.length === 0 ? (
        <EmptyHint>{state.commutes.length === 0 ? "No trips saved. Add a regular trip, like going home on Fridays." : "No saved trips match that filter."}</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {rows.map((trip) => {
            const intro = `Hi! I'm looking for a commute buddy for ${trip.from} to ${trip.to}${trip.date ? ` on ${dateLabel(trip.date)}` : ""}${trip.time ? ` at ${trip.time}` : ""} by ${trip.mode.toLowerCase()}. Want to travel together? I'd like to meet at a public spot first.`;
            return (
              <li key={trip.id} className="flex items-start gap-2 rounded-xl border border-line px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{trip.from} → {trip.to}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                    <span>{trip.mode}</span>
                    {trip.date && <span>· {dateLabel(trip.date)}</span>}
                    {trip.time && <span>· {trip.time}</span>}
                    {trip.contact && <span>· {trip.contact}</span>}
                  </p>
                  {trip.matched && <Pill tone="success" className="mt-1">Buddy found</Pill>}
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  <Button type="button" size="sm" variant={trip.matched ? "primary" : "secondary"} onClick={() => mutate((current) => ({ ...current, commutes: current.commutes.map((item) => item.id === trip.id ? { ...item, matched: !item.matched } : item) }))}>
                    {trip.matched ? "Matched" : "Mark matched"}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copyText(intro, toast, "Intro message copied.")}>Copy intro</Button>
                  <DeleteButton label={`Delete trip from ${trip.from} to ${trip.to}`} onClick={() => mutate((current) => ({ ...current, commutes: current.commutes.filter((item) => item.id !== trip.id) }))} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Tool>
  );
}

/* ========================= 40. EVENTS GOING LIST ======================== */

function EventsGoingBoard({ state, mutate, toast }: SectionProps) {
  const [open, setOpen] = useState(false);
  const { draft, setDraftValue, reset } = useDraft({ title: "", date: "", startTime: "", place: "", link: "" });
  const [error, setError] = useState("");
  const todayKey = dateKeyLocal();

  const rows = useMemo(() => [...state.events].sort((a, b) => {
    const aUpcoming = a.date >= todayKey;
    const bUpcoming = b.date >= todayKey;
    if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
    return `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`);
  }), [state.events, todayKey]);

  const addEvent = () => {
    if (!draft.title.trim()) { setError("Add an event title."); return; }
    if (state.events.length >= MAX_LIST) { setError(`Your event list is full (${MAX_LIST}).`); return; }
    const event: GoingEvent = {
      id: uid("event"), title: draft.title.trim().slice(0, 140), date: isValidDateKey(draft.date) ? draft.date : todayKey,
      startTime: draft.startTime, place: draft.place.trim().slice(0, 140), link: draft.link.trim().slice(0, 300), status: "going",
    };
    mutate((current) => ({ ...current, events: [...current.events, event] }));
    reset();
    setError("");
    setOpen(false);
    toast("Event added. Share the invite with a friend.", "success");
  };

  const setStatus = (id: string, status: GoingStatus) => mutate((current) => ({ ...current, events: current.events.map((item) => item.id === id ? { ...item, status } : item) }));

  return (
    <Tool n={40} title="Event going list" hint="Save campus events you plan to attend, mark Going or Maybe, and copy an invite to send to friends.">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{state.events.filter((item) => item.status === "going").length} going · {state.events.filter((item) => item.status === "maybe").length} maybe</p>
        <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Add an event"}</Button>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="Event"><Input value={draft.title} onChange={(event) => setDraftValue("title", event.target.value)} placeholder="e.g. Free concert on the quad" maxLength={140} aria-label="Event title" /></Labeled>
            <Labeled label="Date"><Input type="date" value={draft.date} onChange={(event) => setDraftValue("date", event.target.value)} aria-label="Event date" /></Labeled>
            <Labeled label="Start time"><Input type="time" value={draft.startTime} onChange={(event) => setDraftValue("startTime", event.target.value)} aria-label="Event start time" /></Labeled>
            <Labeled label="Place"><Input value={draft.place} onChange={(event) => setDraftValue("place", event.target.value)} placeholder="Where it is" maxLength={140} aria-label="Event place" /></Labeled>
            <Labeled label="Link" className="sm:col-span-2"><Input value={draft.link} onChange={(event) => setDraftValue("link", event.target.value)} placeholder="Optional event page or group chat link" maxLength={300} aria-label="Event link" /></Labeled>
          </FormGrid>
          <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={addEvent}>Save event</Button>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyHint>No events saved. Add one and send the invite to a friend so you do not go alone.</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {rows.map((event) => {
            const past = event.date < todayKey;
            const invite = `Want to come with me? ${event.title} on ${dateLabel(event.date)}${event.startTime ? ` at ${clockLabel(event.startTime)}` : ""}${event.place ? ` · ${event.place}` : ""}.${event.link ? ` ${event.link}` : ""} I'm going${event.status === "maybe" ? " (maybe)" : ""}.`;
            return (
              <li key={event.id} className={cn("rounded-xl border border-line px-3 py-2.5", past && "opacity-60")}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink">{event.title}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      <span>{dateLabel(event.date)}</span>
                      {event.startTime && <span>· {clockLabel(event.startTime)}</span>}
                      {event.place && <span>· {event.place}</span>}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {event.status === "going" ? <Pill tone="success">Going</Pill> : <Pill tone="lemon">Maybe</Pill>}
                      {past && <Pill tone="muted">Past</Pill>}
                      <LinkOut href={event.link} />
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    <ToggleChip active={event.status === "going"} onClick={() => setStatus(event.id, "going")} label={`Mark going to ${event.title}`}>Going</ToggleChip>
                    <ToggleChip active={event.status === "maybe"} onClick={() => setStatus(event.id, "maybe")} label={`Mark maybe for ${event.title}`}>Maybe</ToggleChip>
                    <Button type="button" size="sm" variant="ghost" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copyText(invite, toast, "Invite copied.")}>Invite</Button>
                    <DeleteButton label={`Delete event ${event.title}`} onClick={() => mutate((current) => ({ ...current, events: current.events.filter((item) => item.id !== event.id) }))} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Tool>
  );
}

/* ============================ 38. FREE FOOD ============================ */

function FreeFoodBoard({ state, mutate, toast }: SectionProps) {
  const [open, setOpen] = useState(false);
  const now = useNow(60_000);
  const todayKey = dateKeyLocal(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const { draft, setDraftValue, reset } = useDraft({ what: "", place: "", date: todayKey, startTime: "", endTime: "", notes: "" });
  const [error, setError] = useState("");

  const rows = useMemo(() => [...state.food].sort((a, b) => {
    const aUpcoming = a.date >= todayKey;
    const bUpcoming = b.date >= todayKey;
    if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
    if (aUpcoming) return `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`);
    return `${b.date} ${b.startTime}`.localeCompare(`${a.date} ${a.startTime}`);
  }), [state.food, todayKey]);

  const addFood = () => {
    if (!draft.what.trim()) { setError("Say what food or event it is."); return; }
    if (state.food.length >= MAX_LIST) { setError(`Your free food board is full (${MAX_LIST}).`); return; }
    const start = parseClockToMinutes(draft.startTime);
    const end = parseClockToMinutes(draft.endTime);
    if (draft.startTime && draft.endTime && start !== null && end !== null && end <= start) { setError("End time must be after start time."); return; }
    const entry: FoodEntry = {
      id: uid("food"), what: draft.what.trim().slice(0, 120), place: draft.place.trim().slice(0, 120),
      date: isValidDateKey(draft.date) ? draft.date : todayKey, startTime: start === null ? "" : draft.startTime,
      endTime: end === null ? "" : draft.endTime, notes: draft.notes.trim().slice(0, 300), gone: false,
    };
    mutate((current) => ({ ...current, food: [...current.food, entry] }));
    reset();
    setError("");
    setOpen(false);
    toast("Free food added.", "success");
  };

  const happeningNow = (entry: FoodEntry): boolean => {
    if (entry.date !== todayKey || entry.gone) return false;
    const start = parseClockToMinutes(entry.startTime);
    const end = parseClockToMinutes(entry.endTime);
    if (start !== null && end !== null) return nowMinutes >= start && nowMinutes < end;
    if (start !== null) return nowMinutes >= start;
    return true;
  };

  return (
    <Tool n={38} title="Free food on campus" hint="A board of free food you hear about: club cookouts, leftover pizza, events with snacks. Confirm details with the organizer before you walk over.">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{state.food.filter((item) => !item.gone && item.date >= todayKey).length} upcoming or today</p>
        <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Add free food"}</Button>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="What is there"><Input value={draft.what} onChange={(event) => setDraftValue("what", event.target.value)} placeholder="e.g. Pizza after the club meeting" maxLength={120} aria-label="Free food item" /></Labeled>
            <Labeled label="Place"><Input value={draft.place} onChange={(event) => setDraftValue("place", event.target.value)} placeholder="Building or room" maxLength={120} aria-label="Free food place" /></Labeled>
            <Labeled label="Date"><Input type="date" value={draft.date} onChange={(event) => setDraftValue("date", event.target.value)} aria-label="Free food date" /></Labeled>
            <div className="grid grid-cols-2 gap-2">
              <Labeled label="Starts"><Input type="time" value={draft.startTime} onChange={(event) => setDraftValue("startTime", event.target.value)} aria-label="Free food start time" /></Labeled>
              <Labeled label="Ends"><Input type="time" value={draft.endTime} onChange={(event) => setDraftValue("endTime", event.target.value)} aria-label="Free food end time" /></Labeled>
            </div>
            <Labeled label="Notes" className="sm:col-span-2"><Input value={draft.notes} onChange={(event) => setDraftValue("notes", event.target.value)} placeholder="e.g. Bring your own container, first come first served" maxLength={300} aria-label="Free food notes" /></Labeled>
          </FormGrid>
          <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={addFood}>Save free food</Button>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyHint>No free food saved. When you hear about snacks at an event, add it here before you forget.</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {rows.map((entry) => {
            const live = happeningNow(entry);
            const past = entry.date < todayKey;
            const share = `Free food: ${entry.what}${entry.place ? ` at ${entry.place}` : ""} on ${dateLabel(entry.date)}${entry.startTime ? ` from ${clockLabel(entry.startTime)}${entry.endTime ? ` to ${clockLabel(entry.endTime)}` : ""}` : ""}.${entry.notes ? ` ${entry.notes}` : ""}`;
            return (
              <li key={entry.id} className={cn("rounded-xl border border-line px-3 py-2.5", (entry.gone || past) && "opacity-60")}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-ink">
                      <span>{entry.what}</span>
                      {live && <Pill tone="success">Happening now</Pill>}
                      {entry.date === todayKey && !live && !entry.gone && <Pill tone="lemon">Today</Pill>}
                      {entry.gone && <Pill tone="muted">Gone</Pill>}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      <span>{dateLabel(entry.date)}</span>
                      {entry.startTime && <span>· {clockLabel(entry.startTime)}{entry.endTime ? `–${clockLabel(entry.endTime)}` : ""}</span>}
                      {entry.place && <span>· {entry.place}</span>}
                    </p>
                    {entry.notes && <p className="mt-1 text-xs leading-relaxed text-muted">{entry.notes}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    <Button type="button" size="sm" variant={entry.gone ? "primary" : "secondary"} onClick={() => mutate((current) => ({ ...current, food: current.food.map((item) => item.id === entry.id ? { ...item, gone: !item.gone } : item) }))}>
                      {entry.gone ? "Back on" : "Gone"}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copyText(share, toast, "Free food note copied.")}>Share</Button>
                    <DeleteButton label={`Delete free food ${entry.what}`} onClick={() => mutate((current) => ({ ...current, food: current.food.filter((item) => item.id !== entry.id) }))} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Tool>
  );
}

/* ========================= 39. STUDY ROOM FINDER ======================= */

function StudyRoomFinder({ state, mutate, toast }: SectionProps) {
  const [query, setQuery] = useState("");
  const [quiet, setQuiet] = useState<QuietLevel | "all">("all");
  const [open, setOpen] = useState(false);
  const { draft, setDraftValue, reset } = useDraft({ name: "", building: "", room: "", floor: "", hours: "", quiet: "mixed" as QuietLevel, notes: "" });
  const [error, setError] = useState("");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.places
      .filter((place) => (quiet === "all" || place.quiet === quiet) && (!q || `${place.name} ${place.building} ${place.room} ${place.notes}`.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name));
  }, [state.places, query, quiet]);

  const addPlace = () => {
    if (!draft.name.trim()) { setError("Add a name for the study spot."); return; }
    if (state.places.length >= MAX_LIST) { setError(`Your study spot list is full (${MAX_LIST}).`); return; }
    const place: StudyPlace = {
      id: uid("place"), name: draft.name.trim().slice(0, 120), building: draft.building.trim().slice(0, 100), room: draft.room.trim().slice(0, 60),
      floor: draft.floor.trim().slice(0, 40), hours: draft.hours.trim().slice(0, 160), quiet: draft.quiet, notes: draft.notes.trim().slice(0, 300), favorite: false,
    };
    mutate((current) => ({ ...current, places: [...current.places, place] }));
    reset();
    setError("");
    setOpen(false);
    toast("Study spot added.", "success");
  };

  const listText = rows.map((place) => `- ${place.name}${place.building || place.room ? ` (${[place.building, place.room, place.floor].filter(Boolean).join(" ")})` : ""}${place.hours ? ` · ${place.hours}` : ""} · ${QUIET_LABELS[place.quiet]}${place.notes ? ` — ${place.notes}` : ""}`).join("\n");

  return (
    <Tool n={39} title="Study room finder" hint="Keep the quiet rooms, libraries, and corners you actually like. Add hours and outlet notes so future-you can pick fast.">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by building, room, or note…" className="pl-9" aria-label="Search study spots" />
        </div>
        <Select value={quiet} onChange={(event) => setQuiet(event.target.value as QuietLevel | "all")} aria-label="Filter by noise level">
          <option value="all">Any noise level</option>
          <option value="quiet">Very quiet</option>
          <option value="mixed">Mixed</option>
          <option value="talk">Group talk ok</option>
        </Select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{state.places.length} spot{state.places.length === 1 ? "" : "s"} saved</p>
        <div className="flex flex-wrap gap-2">
          {rows.length > 0 && <CopyButton text={`Study spots:\n${listText}`} toast={toast} label="Copy list" />}
          <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Add a spot"}</Button>
        </div>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="Spot name"><Input value={draft.name} onChange={(event) => setDraftValue("name", event.target.value)} placeholder="e.g. Library 3rd floor" maxLength={120} aria-label="Study spot name" /></Labeled>
            <Labeled label="Building"><Input value={draft.building} onChange={(event) => setDraftValue("building", event.target.value)} placeholder="Building name" maxLength={100} aria-label="Study spot building" /></Labeled>
            <Labeled label="Room"><Input value={draft.room} onChange={(event) => setDraftValue("room", event.target.value)} placeholder="Room number" maxLength={60} aria-label="Study spot room" /></Labeled>
            <Labeled label="Floor"><Input value={draft.floor} onChange={(event) => setDraftValue("floor", event.target.value)} placeholder="e.g. 3" maxLength={40} aria-label="Study spot floor" /></Labeled>
            <Labeled label="Open hours"><Input value={draft.hours} onChange={(event) => setDraftValue("hours", event.target.value)} placeholder="e.g. Mon–Thu 8am–11pm" maxLength={160} aria-label="Study spot hours" /></Labeled>
            <Labeled label="Noise level">
              <Select value={draft.quiet} onChange={(event) => setDraftValue("quiet", event.target.value as QuietLevel)} aria-label="Study spot noise level">
                <option value="quiet">Very quiet</option>
                <option value="mixed">Mixed</option>
                <option value="talk">Group talk ok</option>
              </Select>
            </Labeled>
            <Labeled label="Notes" className="sm:col-span-2"><Input value={draft.notes} onChange={(event) => setDraftValue("notes", event.target.value)} placeholder="Outlets, windows, best time to go…" maxLength={300} aria-label="Study spot notes" /></Labeled>
          </FormGrid>
          <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={addPlace}>Save spot</Button>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyHint>{state.places.length === 0 ? "No study spots saved yet. Add one after your next study session." : "No spots match those filters."}</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {rows.map((place) => (
            <li key={place.id} className="flex items-start gap-2 rounded-xl border border-line px-3 py-2.5">
              <button
                type="button"
                className={cn("btn-icon mt-0.5 h-8 w-8 shrink-0", place.favorite ? "text-lemon" : "text-muted")}
                aria-label={place.favorite ? `Remove ${place.name} from favorites` : `Favorite ${place.name}`}
                aria-pressed={place.favorite}
                onClick={() => mutate((current) => ({ ...current, places: current.places.map((item) => item.id === place.id ? { ...item, favorite: !item.favorite } : item) }))}
              >
                <Star className={cn("h-4 w-4", place.favorite && "fill-current")} />
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{place.name}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                  {(place.building || place.room || place.floor) && <span>{[place.building, place.room, place.floor].filter(Boolean).join(" · ")}</span>}
                  {place.hours && <span>· {place.hours}</span>}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <Pill tone={place.quiet === "quiet" ? "success" : place.quiet === "talk" ? "lemon" : "default"}>{QUIET_LABELS[place.quiet]}</Pill>
                  {place.favorite && <Pill tone="lemon">Favorite</Pill>}
                </div>
                {place.notes && <p className="mt-1 text-xs leading-relaxed text-muted">{place.notes}</p>}
              </div>
              <DeleteButton label={`Delete study spot ${place.name}`} onClick={() => mutate((current) => ({ ...current, places: current.places.filter((item) => item.id !== place.id) }))} />
            </li>
          ))}
        </ul>
      )}
    </Tool>
  );
}

/* =========================== 49. DINING HALLS ========================== */

function DiningHallsBoard({ state, mutate, toast }: SectionProps) {
  const [open, setOpen] = useState(false);
  const now = useNow(60_000);
  const dayIndex = (now.getDay() + 6) % 7;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const { draft, setDraftValue, setDraft, reset } = useDraft({ name: "", open: "08:00", close: "20:00", menu: "", notes: "", closedDays: [] as number[] });
  const [error, setError] = useState("");

  const addHall = () => {
    if (!draft.name.trim()) { setError("Add a dining hall name."); return; }
    if (state.halls.length >= MAX_LIST) { setError(`Your dining hall list is full (${MAX_LIST}).`); return; }
    if (!draft.open || !draft.close || draft.open === draft.close) { setError("Set an opening and closing time that are different."); return; }
    const hall: DiningHall = {
      id: uid("hall"), name: draft.name.trim().slice(0, 120), open: draft.open, close: draft.close, closedDays: draft.closedDays,
      menu: draft.menu.trim().slice(0, 600), notes: draft.notes.trim().slice(0, 300), favorite: false,
    };
    mutate((current) => ({ ...current, halls: [...current.halls, hall] }));
    reset();
    setError("");
    setOpen(false);
    toast("Dining hall added.", "success");
  };

  const toggleClosedDay = (day: number) => {
    setDraft((current) => ({ ...current, closedDays: current.closedDays.includes(day) ? current.closedDays.filter((item) => item !== day) : [...current.closedDays, day].sort() }));
  };

  const openCount = state.halls.filter((hall) => hallStatus(hall, dayIndex, nowMinutes) === "open").length;

  return (
    <Tool n={49} title="Dining hall hours and today's menu" hint="Add the halls you eat at, their hours, and what is good today. Hours are what you enter, so check your school's dining page or app for changes.">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{DAY_LABELS[dayIndex]} · {openCount} open now</p>
        <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Add a dining hall"}</Button>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="Dining hall"><Input value={draft.name} onChange={(event) => setDraftValue("name", event.target.value)} placeholder="e.g. East Hall Dining" maxLength={120} aria-label="Dining hall name" /></Labeled>
            <div className="grid grid-cols-2 gap-2">
              <Labeled label="Opens"><Input type="time" value={draft.open} onChange={(event) => setDraftValue("open", event.target.value)} aria-label="Dining hall opening time" /></Labeled>
              <Labeled label="Closes"><Input type="time" value={draft.close} onChange={(event) => setDraftValue("close", event.target.value)} aria-label="Dining hall closing time" /></Labeled>
            </div>
          </FormGrid>
          <div>
            <p className="mb-1 text-[11px] font-semibold text-muted">Closed on (pick any)</p>
            <div className="flex flex-wrap gap-1.5">
              {DAY_LABELS.map((label, index) => (
                <ToggleChip key={label} active={draft.closedDays.includes(index)} onClick={() => toggleClosedDay(index)} label={`Closed on ${label}`}>{label}</ToggleChip>
              ))}
            </div>
          </div>
          <Labeled label="Today's menu or notes"><Textarea value={draft.menu} onChange={(event) => setDraftValue("menu", event.target.value)} placeholder={"One item per line, e.g.\nGrill: veggie burger\nSoup: tomato basil\nHalal option at the back counter"} maxLength={600} aria-label="Dining hall menu" /></Labeled>
          <Labeled label="Other notes"><Input value={draft.notes} onChange={(event) => setDraftValue("notes", event.target.value)} placeholder="Long lines at noon, good salad bar…" maxLength={300} aria-label="Dining hall notes" /></Labeled>
          <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={addHall}>Save dining hall</Button>
        </div>
      )}
      {state.halls.length === 0 ? (
        <EmptyHint>No dining halls saved. Add one with today's menu so you can check before you walk over.</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {state.halls.map((hall) => {
            const status = hallStatus(hall, dayIndex, nowMinutes);
            const statusLabel = status === "open" ? "Open now" : status === "closed-today" ? "Closed today" : status === "closed" ? "Closed now" : "Hours not set";
            return (
              <li key={hall.id} className="rounded-xl border border-line px-3 py-2.5">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-ink">
                      <span>{hall.name}</span>
                      <Pill tone={status === "open" ? "success" : status === "closed-today" ? "muted" : "lemon"}>{statusLabel}</Pill>
                      {hall.favorite && <Pill tone="lemon">Favorite</Pill>}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      {hallStatus(hall, dayIndex, nowMinutes) === "unset" ? "Add opening and closing times" : `${clockLabel(hall.open)}–${clockLabel(hall.close)}`}
                      {hall.closedDays.length > 0 ? ` · Closed ${hall.closedDays.map((value) => DAY_LABELS[value]).join(", ")}` : ""}
                    </p>
                    {hall.menu && (
                      <div className="mt-2 rounded-lg bg-paper/70 px-3 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Menu / notes</p>
                        <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-ink">{hall.menu}</p>
                      </div>
                    )}
                    {hall.notes && <p className="mt-1 text-xs leading-relaxed text-muted">{hall.notes}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      className={cn("btn-icon h-8 w-8", hall.favorite ? "text-lemon" : "text-muted")}
                      aria-label={hall.favorite ? `Remove ${hall.name} from favorites` : `Favorite ${hall.name}`}
                      aria-pressed={hall.favorite}
                      onClick={() => mutate((current) => ({ ...current, halls: current.halls.map((item) => item.id === hall.id ? { ...item, favorite: !item.favorite } : item) }))}
                    >
                      <Star className={cn("h-4 w-4", hall.favorite && "fill-current")} />
                    </button>
                    <DeleteButton label={`Delete dining hall ${hall.name}`} onClick={() => mutate((current) => ({ ...current, halls: current.halls.filter((item) => item.id !== hall.id) }))} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Tool>
  );
}

/* ========================== 50. CAMPUS RESOURCES ======================= */

function CampusResources({ state, mutate, toast }: SectionProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name: "", category: "Academic help", location: "", hours: "", phone: "", link: "", notes: "" });
  const [error, setError] = useState("");

  const categories = useMemo(() => Array.from(new Set(state.resources.map((item) => item.category))).sort(), [state.resources]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.resources.filter((item) => (category === "all" || item.category === category) && (!q || `${item.name} ${item.category} ${item.location} ${item.notes}`.toLowerCase().includes(q)));
  }, [state.resources, query, category]);

  const openNew = () => {
    setEditingId(null);
    setDraft({ name: "", category: categories[0] ?? "Academic help", location: "", hours: "", phone: "", link: "", notes: "" });
    setError("");
    setModalOpen(true);
  };

  const openEdit = (resource: CampusResource) => {
    setEditingId(resource.id);
    setDraft({ name: resource.name, category: resource.category, location: resource.location, hours: resource.hours, phone: resource.phone, link: resource.link, notes: resource.notes });
    setError("");
    setModalOpen(true);
  };

  const saveResource = () => {
    if (!draft.name.trim()) { setError("Add a name for the resource."); return; }
    if (!editingId && state.resources.length >= MAX_LIST) { setError(`Your resource list is full (${MAX_LIST}).`); return; }
    const clean = {
      name: draft.name.trim().slice(0, 120),
      category: draft.category.trim().slice(0, 60) || "Other",
      location: draft.location.trim().slice(0, 140),
      hours: draft.hours.trim().slice(0, 160),
      phone: draft.phone.trim().slice(0, 60),
      link: draft.link.trim().slice(0, 300),
      notes: draft.notes.trim().slice(0, 300),
    };
    if (editingId) {
      mutate((current) => ({ ...current, resources: current.resources.map((item) => item.id === editingId ? { ...item, ...clean } : item) }));
      toast("Resource updated.", "success");
    } else {
      mutate((current) => ({ ...current, resources: [...current.resources, { id: uid("res"), ...clean }] }));
      toast("Resource added.", "success");
    }
    setModalOpen(false);
  };

  const listText = rows.map((item) => {
    const lines = [`${item.name} (${item.category})`];
    if (item.location) lines.push(`  Where: ${item.location}`);
    if (item.hours) lines.push(`  Hours: ${item.hours}`);
    if (item.phone) lines.push(`  Phone: ${item.phone}`);
    if (item.link) lines.push(`  Link: ${item.link}`);
    if (item.notes) lines.push(`  Notes: ${item.notes}`);
    return lines.join("\n");
  }).join("\n");

  return (
    <Tool n={50} title="Campus resource guide" hint="Tutoring, writing center, counseling, food pantry, and more in one place. The starter names are labels only. Phone numbers, hours, and links stay blank until you add them. Check your school's official page.">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search resources…" className="pl-9" aria-label="Search campus resources" />
        </div>
        <Select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Filter resources by category">
          <option value="all">All categories</option>
          {categories.map((name) => <option key={name} value={name}>{name}</option>)}
        </Select>
        <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={openNew}>Add resource</Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{rows.length} of {state.resources.length} resource{state.resources.length === 1 ? "" : "s"}</p>
        {rows.length > 0 && <CopyButton text={`Campus resources:\n${listText}`} toast={toast} label="Copy guide" />}
      </div>
      {rows.length === 0 ? (
        <EmptyHint>{state.resources.length === 0 ? "No resources saved. Add one with the phone number and hours you need." : "No resources match that search."}</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {rows.map((item) => (
            <li key={item.id} className="rounded-xl border border-line px-3 py-2.5">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-ink">
                    <span>{item.name}</span>
                    <Pill className="!py-0.5 !text-[10px]">{item.category}</Pill>
                  </p>
                  {(item.location || item.hours || item.phone) ? (
                    <dl className="mt-1 grid gap-x-4 gap-y-0.5 text-xs text-muted sm:grid-cols-2">
                      {item.location && <div className="flex gap-1"><dt className="font-semibold">Where:</dt><dd>{item.location}</dd></div>}
                      {item.hours && <div className="flex gap-1"><dt className="font-semibold">Hours:</dt><dd>{item.hours}</dd></div>}
                      {item.phone && <div className="flex gap-1"><dt className="font-semibold">Phone:</dt><dd>{item.phone}</dd></div>}
                    </dl>
                  ) : (
                    <p className="mt-1 text-xs italic text-muted">Details not added yet. Tap Edit to fill in where it is and when it is open.</p>
                  )}
                  {item.link && <div className="mt-1"><LinkOut href={item.link} /></div>}
                  {item.notes && <p className="mt-1 text-xs leading-relaxed text-muted">{item.notes}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button type="button" size="sm" variant="secondary" onClick={() => openEdit(item)}>Edit</Button>
                  <DeleteButton label={`Delete resource ${item.name}`} onClick={() => mutate((current) => ({ ...current, resources: current.resources.filter((entry) => entry.id !== item.id) }))} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? "Edit resource" : "Add a campus resource"}
        description="Only add details you have checked. Everyone at your school has different offices and hours."
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button icon={<Check className="h-4 w-4" />} onClick={saveResource}>Save resource</Button>
          </>
        }
      >
        <div className="space-y-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="Name"><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="e.g. Math tutoring desk" maxLength={120} aria-label="Resource name" data-autofocus /></Labeled>
            <Labeled label="Category"><Input value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} placeholder="Academic help, Health…" maxLength={60} aria-label="Resource category" /></Labeled>
            <Labeled label="Location"><Input value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} placeholder="Building and room" maxLength={140} aria-label="Resource location" /></Labeled>
            <Labeled label="Hours"><Input value={draft.hours} onChange={(event) => setDraft({ ...draft, hours: event.target.value })} placeholder="e.g. Mon–Fri 9am–5pm" maxLength={160} aria-label="Resource hours" /></Labeled>
            <Labeled label="Phone"><Input value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} placeholder="Phone number" maxLength={60} aria-label="Resource phone" /></Labeled>
            <Labeled label="Link"><Input value={draft.link} onChange={(event) => setDraft({ ...draft, link: event.target.value })} placeholder="https://…" maxLength={300} aria-label="Resource link" /></Labeled>
            <Labeled label="Notes" className="sm:col-span-2"><Textarea value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder="How to book, what to bring, walk-in hours…" maxLength={300} aria-label="Resource notes" /></Labeled>
          </FormGrid>
        </div>
      </Modal>
    </Tool>
  );
}

/* ========================== 52. SHARE FREE TIME ======================== */

function SlotRows({ slots, onRemove }: { slots: FreeSlot[]; onRemove: (id: string) => void }) {
  if (slots.length === 0) return <p className="text-xs text-muted">No free slots added yet.</p>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {slots.map((slot) => (
        <li key={slot.id} className="inline-flex items-center gap-1 rounded-full border border-line bg-paper px-2.5 py-1 text-xs font-medium text-ink">
          {freeSlotLabel(slot)}
          <button type="button" className="rounded-full p-0.5 text-muted hover:text-danger" aria-label={`Remove free slot ${freeSlotLabel(slot)}`} onClick={() => onRemove(slot.id)}>
            <Trash2 className="h-3 w-3" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function SlotAdder({ slots, onChange }: { slots: FreeSlot[]; onChange: (next: FreeSlot[]) => void }) {
  const [day, setDay] = useState(0);
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("12:00");
  const [error, setError] = useState("");
  const add = () => {
    if (slots.length >= 40) { setError("Up to 40 slots. Remove one first."); return; }
    if (!start || !end || start >= end) { setError("End time must be after start time."); return; }
    setError("");
    onChange([...slots, { id: uid("slot"), day, start, end }]);
  };
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-[auto_1fr_1fr_auto]">
        <Select value={day} onChange={(event) => setDay(Number(event.target.value))} aria-label="Free slot day" className="!py-2 sm:w-24">
          {DAY_LABELS.map((label, index) => <option key={label} value={index}>{label}</option>)}
        </Select>
        <Input type="time" value={start} onChange={(event) => setStart(event.target.value)} aria-label="Free slot start time" />
        <Input type="time" value={end} onChange={(event) => setEnd(event.target.value)} aria-label="Free slot end time" />
        <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={add}>Add</Button>
      </div>
      {error && <p className="error-text" role="alert"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{error}</span></p>}
      <SlotRows slots={slots} onRemove={(id) => onChange(slots.filter((slot) => slot.id !== id))} />
    </div>
  );
}

function FreeTimeShare({ state, mutate, toast }: SectionProps) {
  const free = state.freeTime;
  const [activeFriendId, setActiveFriendId] = useState(() => free.friends[0]?.id ?? "");
  const [newFriend, setNewFriend] = useState("");
  const [friendError, setFriendError] = useState("");

  const activeFriend = free.friends.find((friend) => friend.id === activeFriendId) ?? null;
  const overlaps = useMemo(() => freeTimeOverlap(free.slots, activeFriend?.slots ?? []), [free.slots, activeFriend]);

  const updateFree = (patch: Partial<FreeTimeState>) => mutate((current) => ({ ...current, freeTime: { ...current.freeTime, ...patch } }));

  const addFriend = () => {
    const name = newFriend.trim();
    if (!name) { setFriendError("Add your friend's name or nickname."); return; }
    if (free.friends.length >= 40) { setFriendError("Up to 40 friends. Remove one first."); return; }
    const friend = { id: uid("friend"), name: name.slice(0, 80), slots: [] as FreeSlot[] };
    updateFree({ friends: [...free.friends, friend] });
    setNewFriend("");
    setFriendError("");
    setActiveFriendId(friend.id);
  };

  const removeFriend = () => {
    if (!activeFriend) return;
    updateFree({ friends: free.friends.filter((friend) => friend.id !== activeFriend.id) });
    setActiveFriendId("");
  };

  const setFriendSlots = (slots: FreeSlot[]) => {
    if (!activeFriend) return;
    updateFree({ friends: free.friends.map((friend) => friend.id === activeFriend.id ? { ...friend, slots } : friend) });
  };

  const overlapText = overlaps.map((item) => `${DAY_LABELS[item.day]} ${clockLabel(item.start)}–${clockLabel(item.end)}`).join(", ");
  const message = activeFriend
    ? [
        `Hey ${activeFriend.name}, when are we free this week?`,
        `${free.me || "Me"}: ${free.slots.length > 0 ? free.slots.map(freeSlotLabel).join(", ") : "no times added yet"}`,
        `${activeFriend.name}: ${activeFriend.slots.length > 0 ? activeFriend.slots.map(freeSlotLabel).join(", ") : "no times added yet"}`,
        overlaps.length > 0 ? `Times that work for both of us: ${overlapText}.` : "No matching times yet. Send me a few times that work for you?",
      ].join("\n")
    : "";

  return (
    <Tool n={52} title="Share free time with a friend" hint="Mark when you are free and when a friend is free. Blue Book finds the windows that work for both of you. Copy the message and send it yourself.">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          <Labeled label="Your name"><Input value={free.me} onChange={(event) => updateFree({ me: event.target.value.slice(0, 80) })} placeholder="e.g. Sam" maxLength={80} aria-label="Your name" /></Labeled>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Your free time</p>
          <SlotAdder slots={free.slots} onChange={(slots) => updateFree({ slots })} />
        </div>
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Friend</p>
          {free.friends.length > 0 && (
            <Select
              value={activeFriendId}
              onChange={(event) => setActiveFriendId(event.target.value)}
              aria-label="Choose a friend"
            >
              <option value="">Choose a friend…</option>
              {free.friends.map((friend) => <option key={friend.id} value={friend.id}>{friend.name}</option>)}
            </Select>
          )}
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <Labeled label="Add a friend"><Input value={newFriend} onChange={(event) => setNewFriend(event.target.value)} placeholder="Friend's name or nickname" maxLength={80} aria-label="New friend name" /></Labeled>
            <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} className="self-end" onClick={addFriend}>Add friend</Button>
          </div>
          {friendError && <p className="error-text" role="alert"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>{friendError}</span></p>}
          {activeFriend ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-ink">{activeFriend.name}&rsquo;s free time</p>
                <Button type="button" size="sm" variant="ghost" onClick={removeFriend}>Remove friend</Button>
              </div>
              <SlotAdder slots={activeFriend.slots} onChange={setFriendSlots} />
            </>
          ) : (
            <p className="text-xs text-muted">Add a friend above, then enter the times they are free.</p>
          )}
        </div>
      </div>

      {activeFriend ? (
        <div className="rounded-xl border border-line p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Times you are both free</p>
            <CopyButton text={message} toast={toast} label="Copy message" />
          </div>
          {overlaps.length === 0 ? (
            <p className="mt-2 text-xs leading-relaxed text-muted">No matching free time yet. Add a few more slots for you or {activeFriend.name}, then check again.</p>
          ) : (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {overlaps.map((item, index) => (
                <li key={`${item.day}-${item.start}-${index}`}>
                  <Pill tone="success">{DAY_LABELS[item.day]} {clockLabel(item.start)}–{clockLabel(item.end)}</Pill>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <EmptyHint>Add a friend and their free time to see the gaps where you are both free.</EmptyHint>
      )}
    </Tool>
  );
}

/* =========================== 51. ONE NEW THING ========================= */

function OneNewThing({ state, mutate }: SectionProps) {
  const current = currentOneNew(state.oneNew);
  const idea = pickOneNewIdea(current.offset);
  const write = (patch: { offset?: number; done?: boolean }) => {
    mutate((value) => ({ ...value, oneNew: { week: current.week, offset: patch.offset ?? current.offset, done: patch.done ?? current.done } }));
  };

  return (
    <Tool n={51} title="One new thing this week" hint="One small, low-pressure campus idea each week. Skip it if the week is full. It resets every Monday.">
      <div className={cn("rounded-2xl border p-4", current.done ? "border-success/30 bg-success/[0.07]" : "border-primary/25 bg-primary/[0.05]")}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Week of {dateLabel(current.week)}</p>
            <p className="mt-1.5 font-display text-2xl leading-tight text-ink">{idea}</p>
          </div>
          <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl", current.done ? "bg-success text-white" : "bg-primary text-primary-ink")}>
            {current.done ? <Check className="h-5 w-5" aria-hidden="true" /> : <Sparkles className="h-5 w-5" aria-hidden="true" />}
          </span>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant={current.done ? "secondary" : "primary"} icon={current.done ? <Check className="h-3.5 w-3.5" /> : undefined} onClick={() => write({ done: !current.done })}>
            {current.done ? "Done this week" : "Mark done this week"}
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => write({ offset: current.offset + 1, done: false })}>Another idea</Button>
        </div>
        {current.done && <p className="mt-2 text-xs font-medium text-ink">Done for this week. That counts. A new idea appears on Monday.</p>}
      </div>
    </Tool>
  );
}

/* ========================== 42. WALK-HOME TIMER ======================== */

function WalkHomeTimer({ state, mutate, toast }: SectionProps) {
  const { draft, setDraftValue, reset } = useDraft({ friend: "", phone: "", minutes: "20" });
  const [error, setError] = useState("");
  const now = useNow(1000);
  const nowMs = now.getTime();
  const active = state.walk.active;
  const remaining = active ? walkRemainingMs(active, nowMs) : 0;
  const overdue = Boolean(active) && remaining <= 0;
  const countdown = active ? formatClock(Math.ceil(Math.abs(remaining) / 1000)) : "";

  const start = () => {
    const minutes = Number(draft.minutes);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 600) { setError("Enter a walk time between 1 and 600 minutes."); return; }
    const walk = { id: uid("walk"), friend: draft.friend.trim().slice(0, 100), phone: draft.phone.trim().slice(0, 40), startedAtMs: Date.now(), minutes: Math.round(minutes) };
    mutate((current) => ({ ...current, walk: { ...current.walk, active: walk } }));
    setError("");
    reset();
    toast("Walk timer started. Stay aware of your surroundings.", "info");
  };

  const endWalk = (outcome: "home" | "late") => {
    if (!active) return;
    const entry = { id: uid("walk"), friend: active.friend, endedAt: new Date().toISOString(), outcome };
    mutate((current) => ({ ...current, walk: { active: null, history: [entry, ...current.walk.history].slice(0, 50) } }));
    toast(outcome === "late" ? "Check-in logged. Glad you are home." : "Check-in logged. Good night.", "success");
  };

  const extend = (extra: number) => {
    if (!active) return;
    const next = extendWalk(active, extra);
    mutate((current) => ({ ...current, walk: { ...current.walk, active: next } }));
    toast(`Added ${extra} minutes. New check-in time is ${walkEtaLabel(next)}.`, "info");
  };

  const message = active
    ? `Walking home now. Expect me by ${walkEtaLabel(active)}. I'll message when I am inside.${active.friend ? ` (Check-in with ${active.friend}${active.phone ? `, ${active.phone}` : ""}.)` : ""}`
    : "";

  return (
    <Tool n={42} title="Walk-home timer" hint="Set how long your walk takes. Text a friend your check-in time, then tap “I'm home” when you are inside. The timer stays saved if you reload the page.">
      {active ? (
        <div className={cn("rounded-2xl border p-4", overdue ? "border-danger/35 bg-danger/[0.06]" : "border-primary/25 bg-primary/[0.05]")}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">{overdue ? "Time is up" : "Time left"}</p>
              <p className="mt-1 font-display text-5xl leading-none text-ink" role="timer" aria-live="off">{countdown}</p>
              <p className="mt-2 text-xs text-muted">
                Check in by <strong className="font-semibold text-ink">{walkEtaLabel(active)}</strong>
                {active.friend ? ` · ${active.friend}${active.phone ? ` (${active.phone})` : ""}` : " · no friend added"}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Pill tone={overdue ? "danger" : "primary"}>{overdue ? "Overdue" : "Walk in progress"}</Pill>
            </div>
          </div>
          {overdue && (
            <InlineNotice tone="danger" className="mt-3">
              <strong className="font-semibold">Are you safely inside?</strong> If you are still walking, add 5 minutes so your friend knows to wait. In an emergency, call campus safety or 911.
            </InlineNotice>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={() => endWalk(overdue ? "late" : "home")}>I&rsquo;m home</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => extend(5)}>Still walking · +5 min</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => extend(10)}>Still walking · +10 min</Button>
            <CopyButton text={message} toast={toast} label="Copy check-in message" />
          </div>
        </div>
      ) : (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="Friend's name"><Input value={draft.friend} onChange={(event) => setDraftValue("friend", event.target.value)} placeholder="Who is expecting your message?" maxLength={100} aria-label="Walk check-in friend" /></Labeled>
            <Labeled label="Friend's phone" optional><Input value={draft.phone} onChange={(event) => setDraftValue("phone", event.target.value)} placeholder="Optional" maxLength={40} aria-label="Walk check-in phone" /></Labeled>
            <Labeled label="Walk time (minutes)"><Input type="number" min={1} max={600} inputMode="numeric" value={draft.minutes} onChange={(event) => setDraftValue("minutes", event.target.value)} aria-label="Walk time in minutes" /></Labeled>
          </FormGrid>
          <Button type="button" icon={<Footprints className="h-4 w-4" />} onClick={start}>Start walk timer</Button>
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-muted">
        This timer only runs on this page and does not send messages for you. Copy the check-in message and text it to a friend before you start walking. If you close Blue Book, the timer resumes from the saved start time when you open the page again.
      </p>
      {state.walk.history.length > 0 && (
        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Recent check-ins</p>
          <ul className="space-y-1.5">
            {state.walk.history.slice(0, 6).map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-x-2 rounded-lg bg-paper/60 px-3 py-2 text-xs text-muted">
                <span className="font-semibold text-ink">{entry.friend || "Walk home"}</span>
                <span>· {entry.outcome === "late" ? "Home after time was up" : "Made it home"}</span>
                <span>· {timeAgo(entry.endedAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Tool>
  );
}

/* ========================= 41. ROOMMATE CONFLICT ======================= */

function RoommateConflict({ state, mutate, toast }: SectionProps) {
  const [draft, setDraft] = useState(() => ({ ...state.conflict }));
  const [saved, setSaved] = useState(false);
  const guide = CONFLICT_GUIDE[draft.issue];
  const script = buildConflictScript({ issue: draft.issue, feeling: draft.feeling, when: draft.when, need: draft.need });

  const updateDraft = (patch: Partial<typeof draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setSaved(false);
  };

  const saveNote = () => {
    mutate((current) => ({ ...current, conflict: { ...draft, issue: draft.issue, notes: draft.notes.trim().slice(0, 800), feeling: draft.feeling.trim().slice(0, 120), when: draft.when.trim().slice(0, 200), need: draft.need.trim().slice(0, 200) } }));
    setSaved(true);
    toast("Conversation notes saved.", "success");
  };

  return (
    <Tool n={41} title="Roommate conflict script and mediation steps" hint="Pick what the issue is about, fill in a few blanks, and copy a calm opening script. A script helps you start; it does not replace talking in person.">
      <div className="grid gap-2 sm:grid-cols-[200px_1fr]">
        <Labeled label="What is it about?">
          <Select value={draft.issue} onChange={(event) => updateDraft({ issue: event.target.value as ConflictIssue })} aria-label="Roommate issue type">
            {(Object.keys(CONFLICT_GUIDE) as ConflictIssue[]).map((key) => <option key={key} value={key}>{CONFLICT_GUIDE[key].label}</option>)}
          </Select>
        </Labeled>
        <div className="rounded-xl border border-line bg-paper/50 px-3 py-2 text-xs leading-relaxed text-muted">
          <strong className="font-semibold text-ink">Tip:</strong> {guide.tip}
        </div>
      </div>
      <FormGrid>
        <Labeled label="I feel…"><Input value={draft.feeling} onChange={(event) => updateDraft({ feeling: event.target.value })} placeholder="e.g. frustrated, tired" maxLength={120} aria-label="How you feel" /></Labeled>
        <Labeled label="When…"><Input value={draft.when} onChange={(event) => updateDraft({ when: event.target.value })} placeholder="e.g. when dishes pile up for days" maxLength={200} aria-label="When the issue happens" /></Labeled>
        <Labeled label="I need…" className="sm:col-span-2"><Input value={draft.need} onChange={(event) => updateDraft({ need: event.target.value })} placeholder="e.g. a clear dishes rota by Sunday night" maxLength={200} aria-label="What you need" /></Labeled>
      </FormGrid>
      <div className="rounded-xl border border-primary/20 bg-primary/[0.04] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Your script</p>
          <CopyButton text={script} toast={toast} label="Copy script" />
        </div>
        <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-ink">{script}</p>
      </div>
      <details className="rounded-xl border border-line px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-ink">Mediation steps</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-muted">
          {guide.steps.map((step, index) => <li key={index}>{step}</li>)}
        </ol>
      </details>
      <Labeled label="Your notes (not shared with anyone)">
        <Textarea value={draft.notes} onChange={(event) => updateDraft({ notes: event.target.value })} placeholder="What happened, what you tried, what you agreed on…" maxLength={800} aria-label="Roommate conversation notes" />
      </Labeled>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={saveNote}>Save notes</Button>
        {saved && <span className="text-xs font-semibold text-success" role="status">Notes saved.</span>}
      </div>
      <InlineNotice tone="info">
        <strong className="font-semibold">If you ever feel unsafe</strong>, skip the script and talk to your resident advisor (RA), housing office, or campus support. You can find counseling and health services in the campus resource guide.
      </InlineNotice>
    </Tool>
  );
}

/* =========================== 43. CAMPUS JOBS =========================== */

function CampusJobBoard({ state, mutate, toast }: SectionProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<JobStatus | "all">("all");
  const { draft, setDraftValue, reset } = useDraft({ title: "", employer: "", pay: "", hours: "", location: "", deadline: "", link: "", notes: "" });
  const [error, setError] = useState("");
  const todayKey = dateKeyLocal();

  const rows = useMemo(() => state.jobs.filter((job) => filter === "all" || job.status === filter), [state.jobs, filter]);

  const addJob = () => {
    if (!draft.title.trim()) { setError("Add a job title."); return; }
    if (state.jobs.length >= MAX_LIST) { setError(`Your job list is full (${MAX_LIST}).`); return; }
    const job: JobOpening = {
      id: uid("job"), title: draft.title.trim().slice(0, 140), employer: draft.employer.trim().slice(0, 120),
      pay: draft.pay.trim().slice(0, 60), hours: draft.hours.trim().slice(0, 60), location: draft.location.trim().slice(0, 120),
      deadline: isValidDateKey(draft.deadline) ? draft.deadline : "", link: draft.link.trim().slice(0, 300),
      notes: draft.notes.trim().slice(0, 400), status: "interested",
    };
    mutate((current) => ({ ...current, jobs: [...current.jobs, job] }));
    reset();
    setError("");
    setOpen(false);
    toast("Campus job saved.", "success");
  };

  const summary = rows.map((job) => `${job.title}${job.employer ? ` — ${job.employer}` : ""} · ${JOB_STATUS_LABEL[job.status]}${job.pay ? ` · ${job.pay}` : ""}${job.hours ? ` · ${job.hours}` : ""}${job.location ? ` · ${job.location}` : ""}${job.deadline ? ` · apply by ${dateLabel(job.deadline)}` : ""}`).join("\n");

  return (
    <Tool n={43} title="Campus job and work-study board" hint="Keep the campus jobs and work-study roles you find, with pay, hours, and deadlines. There are no live job listings here. Add openings from your school's job board or emails.">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Select value={filter} onChange={(event) => setFilter(event.target.value as JobStatus | "all")} aria-label="Filter jobs by status" className="!w-auto !py-2 text-xs">
          <option value="all">All statuses</option>
          {(Object.keys(JOB_STATUS_LABEL) as JobStatus[]).map((status) => <option key={status} value={status}>{JOB_STATUS_LABEL[status]}</option>)}
        </Select>
        <div className="flex flex-wrap gap-2">
          {rows.length > 0 && <CopyButton text={`Campus jobs:\n${summary}`} toast={toast} label="Copy summary" />}
          <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Add a job"}</Button>
        </div>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="Job title"><Input value={draft.title} onChange={(event) => setDraftValue("title", event.target.value)} placeholder="e.g. Library front desk assistant" maxLength={140} aria-label="Job title" /></Labeled>
            <Labeled label="Employer / office"><Input value={draft.employer} onChange={(event) => setDraftValue("employer", event.target.value)} placeholder="e.g. University library" maxLength={120} aria-label="Job employer" /></Labeled>
            <Labeled label="Pay"><Input value={draft.pay} onChange={(event) => setDraftValue("pay", event.target.value)} placeholder="e.g. $15/hour" maxLength={60} aria-label="Job pay" /></Labeled>
            <Labeled label="Hours per week"><Input value={draft.hours} onChange={(event) => setDraftValue("hours", event.target.value)} placeholder="e.g. 10–12 hrs" maxLength={60} aria-label="Job hours" /></Labeled>
            <Labeled label="Location"><Input value={draft.location} onChange={(event) => setDraftValue("location", event.target.value)} placeholder="Building or remote" maxLength={120} aria-label="Job location" /></Labeled>
            <Labeled label="Apply by"><Input type="date" value={draft.deadline} onChange={(event) => setDraftValue("deadline", event.target.value)} aria-label="Job deadline" /></Labeled>
            <Labeled label="Link"><Input value={draft.link} onChange={(event) => setDraftValue("link", event.target.value)} placeholder="Application page" maxLength={300} aria-label="Job link" /></Labeled>
            <Labeled label="Notes"><Input value={draft.notes} onChange={(event) => setDraftValue("notes", event.target.value)} placeholder="Contact, requirement, work-study note…" maxLength={400} aria-label="Job notes" /></Labeled>
          </FormGrid>
          <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={addJob}>Save job</Button>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyHint>{state.jobs.length === 0 ? "No jobs saved. Add an opening from the campus job board or a work-study email." : "No saved jobs with that status."}</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {rows.map((job) => (
            <li key={job.id} className="rounded-xl border border-line px-3 py-2.5">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{job.title}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                    {job.employer && <span>{job.employer}</span>}
                    {job.pay && <span>· {job.pay}</span>}
                    {job.hours && <span>· {job.hours}</span>}
                    {job.location && <span>· {job.location}</span>}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <DeadlinePill deadline={job.deadline} todayKey={todayKey} />
                    {job.link && <LinkOut href={job.link} />}
                  </div>
                  {job.notes && <p className="mt-1 text-xs leading-relaxed text-muted">{job.notes}</p>}
                </div>
                <div className="flex shrink-0 items-start gap-1">
                  <Select
                    value={job.status}
                    onChange={(event) => mutate((current) => ({ ...current, jobs: current.jobs.map((item) => item.id === job.id ? { ...item, status: event.target.value as JobStatus } : item) }))}
                    aria-label={`Status for ${job.title}`}
                    className="!w-auto !py-1.5 text-xs"
                  >
                    {(Object.keys(JOB_STATUS_LABEL) as JobStatus[]).map((status) => <option key={status} value={status}>{JOB_STATUS_LABEL[status]}</option>)}
                  </Select>
                  <DeleteButton label={`Delete job ${job.title}`} onClick={() => mutate((current) => ({ ...current, jobs: current.jobs.filter((item) => item.id !== job.id) }))} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Tool>
  );
}

/* ========================== 44. INTRAMURAL SPORTS ====================== */

function SportsSignupList({ state, mutate }: SectionProps) {
  const [open, setOpen] = useState(false);
  const { draft, setDraftValue, reset } = useDraft({ sport: "", team: "", deadline: "", fee: "", place: "", contact: "" });
  const [error, setError] = useState("");
  const todayKey = dateKeyLocal();

  const rows = useMemo(() => [...state.sports].sort((a, b) => {
    if (a.signedUp !== b.signedUp) return a.signedUp ? 1 : -1;
    if (a.deadline && b.deadline) return a.deadline.localeCompare(b.deadline);
    if (a.deadline) return -1;
    if (b.deadline) return 1;
    return a.sport.localeCompare(b.sport);
  }), [state.sports]);

  const addSport = () => {
    if (!draft.sport.trim()) { setError("Add a sport or league name."); return; }
    if (state.sports.length >= MAX_LIST) { setError(`Your sports list is full (${MAX_LIST}).`); return; }
    const entry: SportSignup = {
      id: uid("sport"), sport: draft.sport.trim().slice(0, 100), team: draft.team.trim().slice(0, 100),
      deadline: isValidDateKey(draft.deadline) ? draft.deadline : "", fee: draft.fee.trim().slice(0, 40),
      place: draft.place.trim().slice(0, 120), contact: draft.contact.trim().slice(0, 120), signedUp: false,
    };
    mutate((current) => ({ ...current, sports: [...current.sports, entry] }));
    reset();
    setError("");
    setOpen(false);
  };

  return (
    <Tool n={44} title="Intramural sports signup list" hint="Track the leagues and teams you want to join, with signup deadlines and fees, and mark when you are signed up.">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{state.sports.filter((item) => item.signedUp).length} signed up · {state.sports.length} saved</p>
        <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Add a sport"}</Button>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="Sport or league"><Input value={draft.sport} onChange={(event) => setDraftValue("sport", event.target.value)} placeholder="e.g. Intramural soccer" maxLength={100} aria-label="Sport or league" /></Labeled>
            <Labeled label="Team (optional)"><Input value={draft.team} onChange={(event) => setDraftValue("team", event.target.value)} placeholder="Team name" maxLength={100} aria-label="Team name" /></Labeled>
            <Labeled label="Signup deadline"><Input type="date" value={draft.deadline} onChange={(event) => setDraftValue("deadline", event.target.value)} aria-label="Sport signup deadline" /></Labeled>
            <Labeled label="Fee"><Input value={draft.fee} onChange={(event) => setDraftValue("fee", event.target.value)} placeholder="e.g. $20" maxLength={40} aria-label="Sport fee" /></Labeled>
            <Labeled label="Where"><Input value={draft.place} onChange={(event) => setDraftValue("place", event.target.value)} placeholder="Gym or field" maxLength={120} aria-label="Sport place" /></Labeled>
            <Labeled label="Contact"><Input value={draft.contact} onChange={(event) => setDraftValue("contact", event.target.value)} placeholder="Who to message" maxLength={120} aria-label="Sport contact" /></Labeled>
          </FormGrid>
          <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={addSport}>Save sport</Button>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyHint>No sports saved. Add one with its signup deadline so you do not miss the cutoff.</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {rows.map((entry) => (
            <li key={entry.id} className="flex items-start gap-2 rounded-xl border border-line px-3 py-2.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Trophy className="h-4 w-4" aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{entry.sport}{entry.team ? ` · ${entry.team}` : ""}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                  {entry.fee && <span>{entry.fee}</span>}
                  {entry.place && <span>· {entry.place}</span>}
                  {entry.contact && <span>· {entry.contact}</span>}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <DeadlinePill deadline={entry.deadline} todayKey={todayKey} />
                  {entry.signedUp && <Pill tone="success">Signed up</Pill>}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button type="button" size="sm" variant={entry.signedUp ? "primary" : "secondary"} onClick={() => mutate((current) => ({ ...current, sports: current.sports.map((item) => item.id === entry.id ? { ...item, signedUp: !item.signedUp } : item) }))}>
                  {entry.signedUp ? "Signed up" : "Mark signed up"}
                </Button>
                <DeleteButton label={`Delete sport ${entry.sport}`} onClick={() => mutate((current) => ({ ...current, sports: current.sports.filter((item) => item.id !== entry.id) }))} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Tool>
  );
}

/* ========================= 47. SIGNUP DEADLINES ======================== */

const DEADLINE_KIND_LABEL: Record<string, string> = { club: "Club", sport: "Sport", meetup: "Meetup", job: "Job" };

function SignupDeadlines({ state }: SectionProps) {
  const [showPassed, setShowPassed] = useState(false);
  const todayKey = dateKeyLocal();
  const all = useMemo(() => collectSignupDeadlines(state, todayKey), [state, todayKey]);
  const upcoming = all.filter((item) => !item.passed);
  const passed = all.filter((item) => item.passed);
  const rows = showPassed ? [...upcoming, ...passed] : upcoming;

  return (
    <Tool n={47} title="Deadline reminders for club and sports signups" hint="One list of every signup date you saved for clubs, sports, meetups, and jobs. It updates by itself when you add a deadline in those tools.">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{upcoming.length} upcoming · {passed.length} passed</p>
        <ToggleChip active={showPassed} onClick={() => setShowPassed((value) => !value)}>Show passed</ToggleChip>
      </div>
      {rows.length === 0 ? (
        <EmptyHint>No signup deadlines yet. Add a signup or apply-by date to a club, sport, meetup, or job and it will appear here.</EmptyHint>
      ) : (
        <ul className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line">
          {rows.map((item) => (
            <li key={`${item.kind}-${item.id}`} className={cn("flex flex-wrap items-center gap-2 px-3 py-2.5", item.passed && "opacity-60")}>
              <Pill className="!py-0.5 !text-[10px]">{DEADLINE_KIND_LABEL[item.kind] ?? item.kind}</Pill>
              <div className="min-w-0 flex-1">
                <p className={cn("truncate text-sm font-semibold text-ink", item.done && "line-through decoration-ink/30")}>{item.title}</p>
                <p className="text-xs text-muted">{dateLabel(item.date)}</p>
              </div>
              <Pill tone={item.done ? "success" : item.passed ? "muted" : item.daysLeft <= 2 ? "danger" : item.urgent ? "lemon" : "default"}>
                {item.done ? "Done" : item.label}
              </Pill>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] leading-relaxed text-muted">Blue Book does not send a notification for these dates. Add a reminder to your phone calendar for anything you cannot miss.</p>
    </Tool>
  );
}

/* ============================ 48. BIRTHDAYS ============================ */

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function BirthdayReminders({ state, mutate }: SectionProps) {
  const today = new Date();
  const todayKey = dateKeyLocal(today);
  const [open, setOpen] = useState(false);
  const { draft, setDraftValue, reset } = useDraft({ name: "", month: 1, day: 1, remindDays: 7 });
  const [error, setError] = useState("");

  const rows = useMemo(() => state.birthdays
    .map((birthday) => ({ birthday, next: nextBirthday(birthday.month, birthday.day, todayKey) }))
    .filter((row): row is { birthday: Birthday; next: NonNullable<ReturnType<typeof nextBirthday>> } => row.next !== null)
    .sort((a, b) => a.next.daysAway - b.next.daysAway), [state.birthdays, todayKey]);

  const addBirthday = () => {
    const name = draft.name.trim();
    if (!name) { setError("Add a name."); return; }
    if (state.birthdays.length >= MAX_LIST) { setError(`Your birthday list is full (${MAX_LIST}).`); return; }
    // 2024 is a leap year, so Feb 29 is accepted here and handled by nextBirthday in other years.
    const maxDay = new Date(2024, Number(draft.month), 0).getDate();
    if (!Number.isInteger(Number(draft.day)) || Number(draft.day) < 1 || Number(draft.day) > maxDay) { setError("That date is not valid. Check the month and day."); return; }
    const entry: Birthday = {
      id: uid("bday"), name: name.slice(0, 100), month: Number(draft.month), day: Number(draft.day),
      remindDays: Math.max(0, Math.min(60, Math.round(Number(draft.remindDays) || 0))), sentForYear: null,
    };
    mutate((current) => ({ ...current, birthdays: [...current.birthdays, entry] }));
    reset();
    setError("");
    setOpen(false);
  };

  return (
    <Tool n={48} title="Birthday reminders for friends and roommates" hint="Save birthdays and how many days ahead you want to see the reminder. Birthdays on Feb 29 show on Feb 28 in other years.">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{state.birthdays.length} birthday{state.birthdays.length === 1 ? "" : "s"} saved</p>
        <Button type="button" size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOpen((value) => !value)}>{open ? "Close" : "Add a birthday"}</Button>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-paper/40 p-3">
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <FormGrid>
            <Labeled label="Name"><Input value={draft.name} onChange={(event) => setDraftValue("name", event.target.value)} placeholder="Friend or roommate" maxLength={100} aria-label="Birthday person's name" /></Labeled>
            <Labeled label="Remind me (days before)"><Input type="number" min={0} max={60} inputMode="numeric" value={draft.remindDays} onChange={(event) => setDraftValue("remindDays", Number(event.target.value))} aria-label="Remind days before birthday" /></Labeled>
            <Labeled label="Month">
              <Select value={draft.month} onChange={(event) => setDraftValue("month", Number(event.target.value))} aria-label="Birthday month">
                {MONTH_NAMES.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
              </Select>
            </Labeled>
            <Labeled label="Day"><Input type="number" min={1} max={31} inputMode="numeric" value={draft.day} onChange={(event) => setDraftValue("day", Number(event.target.value))} aria-label="Birthday day" /></Labeled>
          </FormGrid>
          <Button type="button" size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={addBirthday}>Save birthday</Button>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyHint>No birthdays saved. Add roommates and close friends so you do not have to remember dates in your head.</EmptyHint>
      ) : (
        <ul className="space-y-2">
          {rows.map(({ birthday, next }) => {
            const nextYear = Number(next.dateKey.slice(0, 4));
            const sent = birthday.sentForYear === nextYear;
            const soon = next.daysAway === 0 || next.daysAway <= birthday.remindDays;
            return (
              <li key={birthday.id} className={cn("flex items-start gap-2 rounded-xl border px-3 py-2.5", next.daysAway === 0 ? "border-lemon bg-lemon/15" : "border-line")}>
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Gift className="h-4 w-4" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{birthday.name}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {MONTH_NAMES[birthday.month - 1]} {birthday.day} · next: {dateLabel(next.dateKey)}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Pill tone={next.daysAway === 0 ? "lemon" : "default"}>{birthdayLabel(next.daysAway)}</Pill>
                    {soon && next.daysAway > 0 && <Pill tone="lemon">Reminder: {birthday.remindDays} days ahead</Pill>}
                    {sent && <Pill tone="success">Card or gift sent</Pill>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant={sent ? "primary" : "secondary"}
                    onClick={() => mutate((current) => ({ ...current, birthdays: current.birthdays.map((item) => item.id === birthday.id ? { ...item, sentForYear: sent ? null : nextYear } : item) }))}
                  >
                    {sent ? "Sent" : "Card sent"}
                  </Button>
                  <DeleteButton label={`Delete birthday for ${birthday.name}`} onClick={() => mutate((current) => ({ ...current, birthdays: current.birthdays.filter((item) => item.id !== birthday.id) }))} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Tool>
  );
}

/* ================================= PAGE ================================ */

export default function CampusBoardPage() {
  useDocumentTitle("Campus board");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("campusboard", normalizeCampusBoardState, initialCampusBoardState);
  const [tab, setTab] = useState<TabId>("people");

  const mutate: Mutate = (updater) => {
    update(updater);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Life" title="Campus board." />
        <LoadingState rows={3} label="Loading your campus board" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Life" title="Campus board." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  const props: SectionProps = { state, mutate, toast };

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Life"
        title="Campus board."
        description="Clubs, meetups, free food, study spots, safety timers, jobs, resources, signup deadlines, and birthdays in one place. Find your people and make campus feel smaller."
        actions={<SaveStatus saving={saving} error={saveError} />}
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <InlineNotice tone="info" className="mb-4">
        <strong className="font-semibold">These are your own boards.</strong> Blue Book has no live student directory or shared feed. Add what you find on campus, and use the copy buttons to send invites and messages to friends yourself.
      </InlineNotice>

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Campus board sections" />
      </div>

      {tab === "people" && (
        <div className="space-y-4">
          <ClubFinder {...props} />
          <MeetupsBoard {...props} />
          <CommuteBoard {...props} />
          <EventsGoingBoard {...props} />
        </div>
      )}
      {tab === "spaces" && (
        <div className="space-y-4">
          <FreeFoodBoard {...props} />
          <StudyRoomFinder {...props} />
          <DiningHallsBoard {...props} />
          <CampusResources {...props} />
        </div>
      )}
      {tab === "plan" && (
        <div className="space-y-4">
          <FreeTimeShare {...props} />
          <OneNewThing {...props} />
        </div>
      )}
      {tab === "safety" && (
        <div className="space-y-4">
          <WalkHomeTimer {...props} />
          <RoommateConflict {...props} />
          <CampusJobBoard {...props} />
          <SportsSignupList {...props} />
        </div>
      )}
      {tab === "dates" && (
        <div className="space-y-4">
          <SignupDeadlines {...props} />
          <BirthdayReminders {...props} />
        </div>
      )}

      <p className="mt-5 text-[11px] leading-relaxed text-muted">
        Everything on this page saves to your account through Blue Book&rsquo;s encrypted state store. Names, hours, fees, and links are only as accurate as what you enter. Check official campus pages before you go. In an emergency, call campus safety or 911.
      </p>
    </div>
  );
}
