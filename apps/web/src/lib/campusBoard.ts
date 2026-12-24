/* Pure helpers and state types for the Campus board page. No DOM and no network here, so they are easy to test. */
import { addDaysToKey, dateKeyLocal, dateKeyToDay, daysBetweenKeys, weekStartKey } from "./collegeTools";
import { uid } from "./utils";

/* ------------------------------ Constants ------------------------------ */

export const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export type QuietLevel = "quiet" | "mixed" | "talk";
export const QUIET_LABELS: Record<QuietLevel, string> = { quiet: "Very quiet", mixed: "Mixed", talk: "Group talk ok" };

export type JobStatus = "interested" | "applied" | "interview" | "offer" | "closed";
export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  interested: "Interested", applied: "Applied", interview: "Interview", offer: "Offer", closed: "Closed",
};

export type GoingStatus = "going" | "maybe";

export type ConflictIssue = "noise" | "chores" | "guests" | "money" | "cleanliness";

export interface SavedClub {
  id: string; name: string; interest: string; day: number; time: string; place: string;
  contact: string; link: string; wantVisit: boolean; signupDeadline: string;
}
export interface FoodEntry {
  id: string; what: string; place: string; date: string; startTime: string; endTime: string; notes: string; gone: boolean;
}
export interface StudyPlace {
  id: string; name: string; building: string; room: string; floor: string; hours: string;
  quiet: QuietLevel; notes: string; favorite: boolean;
}
export interface GoingEvent {
  id: string; title: string; date: string; startTime: string; place: string; link: string; status: GoingStatus;
}
export interface ConflictNote {
  issue: ConflictIssue; feeling: string; when: string; need: string; notes: string;
}
export interface ActiveWalk {
  id: string; friend: string; phone: string; startedAtMs: number; minutes: number;
}
export interface WalkHistoryEntry {
  id: string; friend: string; endedAt: string; outcome: "home" | "late";
}
export interface JobOpening {
  id: string; title: string; employer: string; pay: string; hours: string; location: string;
  deadline: string; link: string; notes: string; status: JobStatus;
}
export interface SportSignup {
  id: string; sport: string; team: string; deadline: string; fee: string; place: string; contact: string; signedUp: boolean;
}
export interface Meetup {
  id: string; title: string; major: string; year: string; place: string; date: string; time: string;
  signupBy: string; spots: string; interested: boolean;
}
export interface Commute {
  id: string; from: string; to: string; date: string; time: string; mode: string; contact: string; matched: boolean;
}
export interface Birthday {
  id: string; name: string; month: number; day: number; remindDays: number; sentForYear: number | null;
}
export interface DiningHall {
  id: string; name: string; open: string; close: string; closedDays: number[]; menu: string; notes: string; favorite: boolean;
}
export interface CampusResource {
  id: string; name: string; category: string; location: string; hours: string; phone: string; link: string; notes: string;
}
export interface OneNewState {
  week: string; offset: number; done: boolean;
}
export interface FreeSlot {
  id: string; day: number; start: string; end: string;
}
export interface FreeTimeFriend {
  id: string; name: string; slots: FreeSlot[];
}
export interface FreeTimeState {
  me: string; slots: FreeSlot[]; friends: FreeTimeFriend[];
}

export interface CampusBoardState {
  clubs: SavedClub[];
  food: FoodEntry[];
  places: StudyPlace[];
  events: GoingEvent[];
  conflict: ConflictNote;
  walk: { active: ActiveWalk | null; history: WalkHistoryEntry[] };
  jobs: JobOpening[];
  sports: SportSignup[];
  meetups: Meetup[];
  commutes: Commute[];
  birthdays: Birthday[];
  halls: DiningHall[];
  resources: CampusResource[];
  oneNew: OneNewState;
  freeTime: FreeTimeState;
}

/* ------------------------------ Defaults ------------------------------- */

const MAX_ITEMS = 150;

export interface ClubIdea {
  id: string;
  name: string;
  tags: string[];
  /** Common meeting days (0 = Monday). These are only a hint. */
  days: number[];
  blurb: string;
}

/** Common kinds of campus clubs. Not real, named clubs: use them to know what to look for. */
export const CLUB_IDEAS: ClubIdea[] = [
  { id: "major-club", name: "Major or department club", tags: ["academic", "major", "career"], days: [0, 1, 2, 3], blurb: "Meet students in your department, hear about research, and get tips on classes and internships." },
  { id: "honor-society", name: "Honor society or academic team", tags: ["academic", "honors", "competition"], days: [2, 4], blurb: "Study teams, academic competitions, and honor societies for strong students." },
  { id: "pre-professional", name: "Pre-professional club (pre-med, pre-law, pre-health)", tags: ["academic", "career", "pre-health", "pre-law"], days: [0, 1, 3], blurb: "Advising, test prep, shadowing ideas, and guest speakers for a career path." },
  { id: "first-gen", name: "First-generation student group", tags: ["support", "community", "first-gen"], days: [2, 4], blurb: "Mentors, quiet support, and people who understand the hidden rules of college." },
  { id: "cultural", name: "Cultural or heritage student club", tags: ["cultural", "community", "food"], days: [3, 5], blurb: "Celebrate a culture, share food, and meet students with similar roots." },
  { id: "international", name: "International students club", tags: ["international", "cultural", "community"], days: [2, 5], blurb: "Trips, cooking nights, and help settling into campus life." },
  { id: "lgbtq", name: "LGBTQ+ student group", tags: ["community", "support", "social"], days: [3, 4], blurb: "A safe space for LGBTQ+ students and allies, with social events and support." },
  { id: "women-stem", name: "Women in STEM group", tags: ["academic", "stem", "community"], days: [0, 1, 3], blurb: "Mentorship, panels, and study connections for women in science and tech." },
  { id: "service", name: "Service and volunteering club", tags: ["service", "volunteer", "community"], days: [5, 6], blurb: "Short volunteer shifts near campus. Good for service hours and meeting kind people." },
  { id: "student-gov", name: "Student government or class council", tags: ["leadership", "service", "policy"], days: [2, 4], blurb: "Shape campus events and budgets, and learn how an organization runs." },
  { id: "debate", name: "Debate, speech, or mock trial", tags: ["academic", "speaking", "competition"], days: [0, 1, 3], blurb: "Practice arguing and public speaking in a low-stakes team." },
  { id: "model-un", name: "Model UN or policy club", tags: ["academic", "policy", "speaking"], days: [4], blurb: "Research global issues and role-play diplomacy at conferences." },
  { id: "media", name: "Newspaper, magazine, or radio station", tags: ["media", "writing", "creative"], days: [0, 1, 2, 3, 4], blurb: "Write, edit, take photos, or host a show. Good clips for your portfolio." },
  { id: "writing", name: "Creative writing or literary club", tags: ["writing", "creative", "arts"], days: [3, 5], blurb: "Workshops, open mics, and a friendly room for drafts." },
  { id: "theater", name: "Theater, improv, or dance", tags: ["arts", "performance", "social"], days: [1, 2, 4, 6], blurb: "Auditions, improv nights, and dance teams for every level." },
  { id: "music", name: "A cappella, choir, or band", tags: ["music", "arts", "performance"], days: [0, 1, 3, 5], blurb: "Sing or play with a group. Many ensembles welcome beginners." },
  { id: "film", name: "Film, photography, or design club", tags: ["arts", "media", "creative"], days: [2, 4], blurb: "Photo walks, short film projects, and portfolio feedback." },
  { id: "gaming", name: "Gaming, anime, or tabletop club", tags: ["social", "gaming", "hobby"], days: [4, 5, 6], blurb: "Board games, video games, and watch nights. Easy place to meet people." },
  { id: "sports", name: "Club or intramural sport", tags: ["sports", "fitness", "team"], days: [0, 1, 3, 5, 6], blurb: "Casual leagues and club teams in soccer, basketball, volleyball, and more." },
  { id: "outdoors", name: "Outdoor, hiking, or climbing club", tags: ["outdoors", "fitness", "adventure"], days: [5, 6], blurb: "Weekend hikes and trips. Often has gear you can borrow." },
  { id: "faith", name: "Faith or spirituality group", tags: ["faith", "community", "support"], days: [0, 1, 3, 5], blurb: "Services, small groups, and shared meals for many faiths." },
  { id: "entrepreneur", name: "Entrepreneurship or startup club", tags: ["career", "business", "innovation"], days: [2, 4], blurb: "Pitch nights, startup speakers, and teammates for ideas." },
  { id: "finance", name: "Investing, consulting, or business club", tags: ["career", "business", "finance"], days: [0, 1, 3], blurb: "Case practice, stock pitches, and interview prep." },
  { id: "robotics", name: "Robotics, coding, or hackathon club", tags: ["stem", "tech", "academic"], days: [2, 4, 6], blurb: "Build things, prep for hackathons, and meet project partners." },
  { id: "environment", name: "Environmental or sustainability club", tags: ["service", "outdoors", "advocacy"], days: [2, 4], blurb: "Campus gardens, cleanups, and sustainability projects." },
  { id: "cooking", name: "Cooking or food club", tags: ["food", "social", "hobby"], days: [3, 5], blurb: "Cook together, share recipes, and split grocery costs." },
  { id: "language", name: "Language exchange or conversation club", tags: ["language", "cultural", "academic"], days: [2, 4], blurb: "Practice a language over coffee with native and learner speakers." },
  { id: "running", name: "Running or fitness club", tags: ["fitness", "sports", "outdoors"], days: [0, 1, 3, 5, 6], blurb: "Group runs and workout buddies at every pace." },
];

export const ONE_NEW_IDEAS: string[] = [
  "Visit one club meeting for 20 minutes. You can leave early.",
  "Try a dining hall you have never eaten at before.",
  "Go to one office hour and ask a question about the class.",
  "Study in a new spot on campus for one hour.",
  "Say hello to one person in your next class.",
  "Check the campus events page and save one free thing to do.",
  "Walk a different route across campus and find one new place.",
  "Use the rec center or join a drop-in workout.",
  "Read the bulletin boards in your department building.",
  "Ask a classmate to swap notes for one day.",
  "Go to a campus talk that has nothing to do with your major.",
  "Find the writing center or tutoring desk and see how it works.",
];

export const RESOURCE_TEMPLATES: { key: string; name: string; category: string }[] = [
  { key: "tutoring", name: "Tutoring center", category: "Academic help" },
  { key: "writing", name: "Writing center", category: "Academic help" },
  { key: "advising", name: "Academic advising office", category: "Academic help" },
  { key: "library", name: "Library help desk", category: "Academic help" },
  { key: "counseling", name: "Counseling center", category: "Health & support" },
  { key: "health", name: "Student health center", category: "Health & support" },
  { key: "pantry", name: "Campus food pantry", category: "Food & basics" },
  { key: "it", name: "IT help desk", category: "Campus services" },
  { key: "aid", name: "Financial aid office", category: "Money" },
  { key: "career", name: "Career center", category: "Career" },
  { key: "rec", name: "Recreation center", category: "Campus services" },
  { key: "international", name: "International student office", category: "Campus services" },
];

export function defaultResources(): CampusResource[] {
  return RESOURCE_TEMPLATES.map((item) => ({
    id: `res-${item.key}`, name: item.name, category: item.category, location: "", hours: "", phone: "", link: "", notes: "",
  }));
}

export interface ConflictGuide {
  label: string;
  tip: string;
  steps: string[];
}

export const CONFLICT_GUIDE: Record<ConflictIssue, ConflictGuide> = {
  noise: {
    label: "Noise",
    tip: "Talk about specific times and needs, not about the person. Agree on quiet hours you both can live with.",
    steps: [
      "Pick a calm time, not the moment you are annoyed.",
      "Name the one behavior and when it happens.",
      "Say how it affects sleep or study.",
      "Ask for one concrete change and offer one of your own.",
      "Agree on a quiet-hours window and check in again in a week.",
    ],
  },
  chores: {
    label: "Chores and cleaning",
    tip: "A written rota works better than memory. Split by area and agree on what “done” means.",
    steps: [
      "List the shared chores and how often each one should happen.",
      "Split chores by the week, and write the rota where you can both see it.",
      "Describe the standard in one sentence, like “dishes dry and put away”.",
      "Agree on a short reminder signal for missed chores.",
      "Review the rota in two weeks and swap anything that feels unfair.",
    ],
  },
  guests: {
    label: "Guests and shared space",
    tip: "Most guest problems are surprises. Agree on notice and limits before the next visit.",
    steps: [
      "Say what bothers you: late guests, noise, or not being asked first.",
      "Ask for a heads-up before guests come over.",
      "Agree on quiet hours and how long a guest can stay.",
      "Decide which shared spaces guests can use.",
      "Check in after the next visit to see if the plan is working.",
    ],
  },
  money: {
    label: "Shared money",
    tip: "Put shared costs and who paid in writing. Settle small amounts often so they do not pile up.",
    steps: [
      "List every shared bill and who pays it now.",
      "Agree on a fair split, or on amounts if incomes differ.",
      "Pick a due date and a way to pay each other back.",
      "Record shared purchases in one place.",
      "Check the shared list once a month.",
    ],
  },
  cleanliness: {
    label: "Cleanliness",
    tip: "People mean different things by clean. Describe the one or two things that matter most to you.",
    steps: [
      "Pick the top two things that bother you, not everything at once.",
      "Describe what “clean enough” looks like for each one.",
      "Agree on who does it and when.",
      "Set a five-minute daily reset for shared areas.",
      "Talk again in a week and adjust.",
    ],
  },
};

export function buildConflictScript(input: { issue: ConflictIssue; feeling: string; when: string; need: string }): string {
  const guide = CONFLICT_GUIDE[input.issue];
  const feeling = input.feeling.trim() || "frustrated";
  const when = input.when.trim() || "when it happens late at night";
  const need = input.need.trim() || "a quiet room after 11 pm";
  return [
    `Hey, can we talk for a few minutes about ${guide.label.toLowerCase()}?`,
    `I feel ${feeling} ${when}.`,
    `I know we both want the room to work for both of us.`,
    `Could we agree on ${need}?`,
    `What would work for you? I can also help by [something you will do].`,
    `Can we check in again next week to see how it is going?`,
  ].join("\n");
}

/* ------------------------------- Parsing ------------------------------- */

const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidDateKey(value: unknown): value is string {
  return typeof value === "string" && dateKeyToDay(value) !== null;
}

export function isValidClock(value: unknown): value is string {
  return typeof value === "string" && CLOCK_RE.test(value);
}

/** "HH:MM" -> minutes after midnight, or null when invalid. */
export function parseClockToMinutes(value: string): number | null {
  if (!isValidClock(value)) return null;
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

export function minutesToClock(total: number): string {
  const safe = Math.max(0, Math.min(1439, Math.round(total)));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

export function clockLabel(value: string): string {
  const minutes = parseClockToMinutes(value);
  if (minutes === null) return value;
  const hour24 = Math.floor(minutes / 60);
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour}:${String(minutes % 60).padStart(2, "0")} ${suffix}`;
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function objectList(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")).slice(0, MAX_ITEMS);
}

function idOf(value: unknown, prefix: string): string {
  return str(value, 60) || uid(prefix);
}

function timeOrEmpty(value: unknown): string {
  return isValidClock(value) ? value : "";
}

function dateOrEmpty(value: unknown): string {
  return isValidDateKey(value) ? value : "";
}

function dayOf(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 6 ? n : 0;
}

function slotList(raw: unknown): FreeSlot[] {
  return objectList(raw).slice(0, 80).map((item) => ({
    id: idOf(item.id, "slot"),
    day: dayOf(item.day),
    start: timeOrEmpty(item.start) || "09:00",
    end: timeOrEmpty(item.end) || "10:00",
  })).filter((slot) => (parseClockToMinutes(slot.start) ?? 0) < (parseClockToMinutes(slot.end) ?? 0));
}

function defaultConflict(): ConflictNote {
  return { issue: "noise", feeling: "", when: "", need: "", notes: "" };
}

/* ------------------------------ Normalize ------------------------------ */

export function initialCampusBoardState(): CampusBoardState {
  return {
    clubs: [],
    food: [],
    places: [],
    events: [],
    conflict: defaultConflict(),
    walk: { active: null, history: [] },
    jobs: [],
    sports: [],
    meetups: [],
    commutes: [],
    birthdays: [],
    halls: [],
    resources: defaultResources(),
    oneNew: { week: "", offset: 0, done: false },
    freeTime: { me: "", slots: [], friends: [] },
  };
}

export function normalizeCampusBoardState(raw: unknown): CampusBoardState {
  const base = initialCampusBoardState();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const value = raw as Record<string, unknown>;

  const clubs: SavedClub[] = objectList(value.clubs).map((item) => ({
    id: idOf(item.id, "club"),
    name: str(item.name, 120),
    interest: str(item.interest, 60),
    day: Number.isInteger(Number(item.day)) && Number(item.day) >= 0 && Number(item.day) <= 6 ? Number(item.day) : -1,
    time: str(item.time, 40),
    place: str(item.place, 120),
    contact: str(item.contact, 120),
    link: str(item.link, 300),
    wantVisit: item.wantVisit === true,
    signupDeadline: dateOrEmpty(item.signupDeadline),
  })).filter((club) => club.name);

  const food: FoodEntry[] = objectList(value.food).map((item) => ({
    id: idOf(item.id, "food"),
    what: str(item.what, 120),
    place: str(item.place, 120),
    date: dateOrEmpty(item.date) || dateKeyLocal(),
    startTime: timeOrEmpty(item.startTime),
    endTime: timeOrEmpty(item.endTime),
    notes: str(item.notes, 300),
    gone: item.gone === true,
  })).filter((entry) => entry.what);

  const places: StudyPlace[] = objectList(value.places).map((item): StudyPlace => ({
    id: idOf(item.id, "place"),
    name: str(item.name, 120),
    building: str(item.building, 100),
    room: str(item.room, 60),
    floor: str(item.floor, 40),
    hours: str(item.hours, 160),
    quiet: item.quiet === "quiet" || item.quiet === "talk" || item.quiet === "mixed" ? item.quiet : "mixed",
    notes: str(item.notes, 300),
    favorite: item.favorite === true,
  })).filter((place) => place.name);

  const events: GoingEvent[] = objectList(value.events).map((item): GoingEvent => ({
    id: idOf(item.id, "event"),
    title: str(item.title, 140),
    date: dateOrEmpty(item.date) || dateKeyLocal(),
    startTime: timeOrEmpty(item.startTime),
    place: str(item.place, 140),
    link: str(item.link, 300),
    status: item.status === "maybe" ? "maybe" : "going",
  })).filter((event) => event.title);

  const rawConflict = value.conflict && typeof value.conflict === "object" ? value.conflict as Record<string, unknown> : {};
  const issue = rawConflict.issue === "chores" || rawConflict.issue === "guests" || rawConflict.issue === "money" || rawConflict.issue === "cleanliness" || rawConflict.issue === "noise" ? rawConflict.issue : "noise";
  const conflict: ConflictNote = {
    issue,
    feeling: str(rawConflict.feeling, 120),
    when: str(rawConflict.when, 200),
    need: str(rawConflict.need, 200),
    notes: str(rawConflict.notes, 800),
  };

  const rawWalk = value.walk && typeof value.walk === "object" ? value.walk as Record<string, unknown> : {};
  let active: ActiveWalk | null = null;
  if (rawWalk.active && typeof rawWalk.active === "object") {
    const item = rawWalk.active as Record<string, unknown>;
    const startedAtMs = Number(item.startedAtMs);
    if (Number.isFinite(startedAtMs) && startedAtMs > 0) {
      active = {
        id: idOf(item.id, "walk"),
        friend: str(item.friend, 100),
        phone: str(item.phone, 40),
        startedAtMs: Math.min(Date.now() + 86_400_000, Math.max(1, startedAtMs)),
        minutes: num(item.minutes, 1, 600, 20),
      };
    }
  }
  const walkHistory: WalkHistoryEntry[] = objectList(rawWalk.history).map((item): WalkHistoryEntry => ({
    id: idOf(item.id, "walk"),
    friend: str(item.friend, 100),
    endedAt: str(item.endedAt, 40) || new Date().toISOString(),
    outcome: item.outcome === "late" ? "late" : "home",
  })).slice(0, 50);

  const jobs: JobOpening[] = objectList(value.jobs).map((item): JobOpening => {
    const status = item.status === "applied" || item.status === "interview" || item.status === "offer" || item.status === "closed" || item.status === "interested" ? item.status : "interested";
    return {
      id: idOf(item.id, "job"),
      title: str(item.title, 140),
      employer: str(item.employer, 120),
      pay: str(item.pay, 60),
      hours: str(item.hours, 60),
      location: str(item.location, 120),
      deadline: dateOrEmpty(item.deadline),
      link: str(item.link, 300),
      notes: str(item.notes, 400),
      status,
    };
  }).filter((job) => job.title);

  const sports: SportSignup[] = objectList(value.sports).map((item) => ({
    id: idOf(item.id, "sport"),
    sport: str(item.sport, 100),
    team: str(item.team, 100),
    deadline: dateOrEmpty(item.deadline),
    fee: str(item.fee, 40),
    place: str(item.place, 120),
    contact: str(item.contact, 120),
    signedUp: item.signedUp === true,
  })).filter((sport) => sport.sport);

  const meetups: Meetup[] = objectList(value.meetups).map((item) => ({
    id: idOf(item.id, "meetup"),
    title: str(item.title, 140),
    major: str(item.major, 80),
    year: str(item.year, 40),
    place: str(item.place, 140),
    date: dateOrEmpty(item.date),
    time: str(item.time, 40),
    signupBy: dateOrEmpty(item.signupBy),
    spots: str(item.spots, 40),
    interested: item.interested === true,
  })).filter((meetup) => meetup.title);

  const commutes: Commute[] = objectList(value.commutes).map((item) => ({
    id: idOf(item.id, "commute"),
    from: str(item.from, 120),
    to: str(item.to, 120),
    date: dateOrEmpty(item.date),
    time: str(item.time, 40),
    mode: str(item.mode, 60),
    contact: str(item.contact, 120),
    matched: item.matched === true,
  })).filter((commute) => commute.from || commute.to);

  const birthdays: Birthday[] = objectList(value.birthdays).map((item) => ({
    id: idOf(item.id, "bday"),
    name: str(item.name, 100),
    month: num(item.month, 1, 12, 1),
    day: num(item.day, 1, 31, 1),
    remindDays: num(item.remindDays, 0, 60, 7),
    sentForYear: Number.isFinite(Number(item.sentForYear)) && Number(item.sentForYear) > 2000 ? Math.round(Number(item.sentForYear)) : null,
  })).filter((birthday) => birthday.name);

  const halls: DiningHall[] = objectList(value.halls).map((item) => ({
    id: idOf(item.id, "hall"),
    name: str(item.name, 120),
    open: timeOrEmpty(item.open),
    close: timeOrEmpty(item.close),
    closedDays: Array.isArray(item.closedDays)
      ? Array.from(new Set(item.closedDays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))).slice(0, 7)
      : [],
    menu: str(item.menu, 600),
    notes: str(item.notes, 300),
    favorite: item.favorite === true,
  })).filter((hall) => hall.name);

  const resources: CampusResource[] = Array.isArray(value.resources)
    ? objectList(value.resources).map((item) => ({
        id: idOf(item.id, "res"),
        name: str(item.name, 120),
        category: str(item.category, 60) || "Other",
        location: str(item.location, 140),
        hours: str(item.hours, 160),
        phone: str(item.phone, 60),
        link: str(item.link, 300),
        notes: str(item.notes, 300),
      })).filter((resource) => resource.name)
    : base.resources;

  const rawOneNew = value.oneNew && typeof value.oneNew === "object" ? value.oneNew as Record<string, unknown> : {};
  const oneNew: OneNewState = {
    week: dateOrEmpty(rawOneNew.week),
    offset: num(rawOneNew.offset, 0, 10_000, 0),
    done: rawOneNew.done === true,
  };

  const rawFree = value.freeTime && typeof value.freeTime === "object" ? value.freeTime as Record<string, unknown> : {};
  const freeTime: FreeTimeState = {
    me: str(rawFree.me, 80),
    slots: slotList(rawFree.slots),
    friends: objectList(rawFree.friends).slice(0, 40).map((item) => ({
      id: idOf(item.id, "friend"),
      name: str(item.name, 80),
      slots: slotList(item.slots),
    })).filter((friend) => friend.name),
  };

  return {
    clubs, food, places, events, conflict,
    walk: { active, history: walkHistory },
    jobs, sports, meetups, commutes, birthdays, halls, resources, oneNew, freeTime,
  };
}

/* ------------------------------ Club finder ---------------------------- */

/** Search the built-in club ideas by text and an optional meeting day (0 = Monday, null = any day). */
export function searchClubIdeas(query: string, day: number | null = null): ClubIdea[] {
  const q = query.trim().toLowerCase();
  return CLUB_IDEAS.filter((idea) => {
    if (day !== null && !idea.days.includes(day)) return false;
    if (!q) return true;
    return `${idea.name} ${idea.tags.join(" ")} ${idea.blurb}`.toLowerCase().includes(q);
  });
}

/** Filter saved clubs by text (name, interest, place) and an optional meeting day. */
export function filterSavedClubs(clubs: SavedClub[], query: string, day: number | null = null): SavedClub[] {
  const q = query.trim().toLowerCase();
  return clubs.filter((club) => {
    if (day !== null && club.day !== day) return false;
    if (!q) return true;
    return `${club.name} ${club.interest} ${club.place}`.toLowerCase().includes(q);
  });
}

/* ----------------------------- Free time ------------------------------- */

export interface FreeOverlap {
  day: number;
  start: string;
  end: string;
  minutes: number;
}

/** Overlapping free windows between two sets of weekly slots. Slots use day 0 = Monday. */
export function freeTimeOverlap(a: FreeSlot[], b: FreeSlot[]): FreeOverlap[] {
  const out: FreeOverlap[] = [];
  for (let day = 0; day < 7; day += 1) {
    const left = a.filter((slot) => slot.day === day);
    const right = b.filter((slot) => slot.day === day);
    for (const one of left) {
      const oneStart = parseClockToMinutes(one.start);
      const oneEnd = parseClockToMinutes(one.end);
      if (oneStart === null || oneEnd === null || oneEnd <= oneStart) continue;
      for (const two of right) {
        const twoStart = parseClockToMinutes(two.start);
        const twoEnd = parseClockToMinutes(two.end);
        if (twoStart === null || twoEnd === null || twoEnd <= twoStart) continue;
        const start = Math.max(oneStart, twoStart);
        const end = Math.min(oneEnd, twoEnd);
        if (end > start) out.push({ day, start: minutesToClock(start), end: minutesToClock(end), minutes: end - start });
      }
    }
  }
  return out.sort((x, y) => x.day - y.day || x.start.localeCompare(y.start));
}

/* --------------------------- Signup deadlines -------------------------- */

export type DeadlineKind = "club" | "sport" | "meetup" | "job";

export interface SignupDeadline {
  id: string;
  kind: DeadlineKind;
  title: string;
  date: string;
  daysLeft: number;
  passed: boolean;
  urgent: boolean;
  done: boolean;
  label: string;
}

export function deadlineLabel(daysLeft: number): string {
  if (daysLeft < 0) return daysLeft === -1 ? "Passed yesterday" : `Passed ${Math.abs(daysLeft)} days ago`;
  if (daysLeft === 0) return "Due today";
  if (daysLeft === 1) return "Due tomorrow";
  return `Due in ${daysLeft} days`;
}

/** Collect signup and registration deadlines from clubs, sports, meetups, and jobs. Upcoming first, then passed. */
export function collectSignupDeadlines(
  input: { clubs: SavedClub[]; sports: SportSignup[]; meetups: Meetup[]; jobs: JobOpening[] },
  todayKey: string,
): SignupDeadline[] {
  const rows: Omit<SignupDeadline, "daysLeft" | "passed" | "urgent" | "label">[] = [];
  for (const club of input.clubs) {
    if (isValidDateKey(club.signupDeadline)) rows.push({ id: club.id, kind: "club", title: club.name, date: club.signupDeadline, done: club.wantVisit });
  }
  for (const sport of input.sports) {
    if (isValidDateKey(sport.deadline)) rows.push({ id: sport.id, kind: "sport", title: `${sport.sport}${sport.team ? ` · ${sport.team}` : ""}`, date: sport.deadline, done: sport.signedUp });
  }
  for (const meetup of input.meetups) {
    if (isValidDateKey(meetup.signupBy)) rows.push({ id: meetup.id, kind: "meetup", title: meetup.title, date: meetup.signupBy, done: false });
  }
  for (const job of input.jobs) {
    if (isValidDateKey(job.deadline)) rows.push({ id: job.id, kind: "job", title: `${job.title}${job.employer ? ` · ${job.employer}` : ""}`, date: job.deadline, done: job.status === "closed" });
  }
  const withDays = rows.map((row) => {
    const daysLeft = daysBetweenKeys(todayKey, row.date) ?? 0;
    return {
      ...row,
      daysLeft,
      passed: daysLeft < 0,
      urgent: daysLeft >= 0 && daysLeft <= 7,
      label: deadlineLabel(daysLeft),
    };
  });
  return withDays.sort((a, b) => {
    if (a.passed !== b.passed) return a.passed ? 1 : -1;
    if (a.passed) return b.date.localeCompare(a.date);
    return a.date.localeCompare(b.date);
  });
}

/* ------------------------------ Birthdays ------------------------------ */

export interface NextBirthday {
  dateKey: string;
  daysAway: number;
}

function daysInMonthFor(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** The next occurrence of a birthday on or after today. Feb 29 falls on Feb 28 in non-leap years. */
export function nextBirthday(month: number, day: number, todayKey: string): NextBirthday | null {
  const todayDay = dateKeyToDay(todayKey);
  if (todayDay === null) return null;
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const year = Number(todayKey.slice(0, 4));
  // Only Feb 29 is special: it falls on Feb 28 in non-leap years. Other impossible dates are rejected.
  if (!(month === 2 && day === 29) && day > daysInMonthFor(2024, month)) return null;
  const makeKey = (y: number): string => {
    const safeDay = Math.min(day, daysInMonthFor(y, month));
    return `${y}-${String(month).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
  };
  let dateKey = makeKey(year);
  let daysAway = daysBetweenKeys(todayKey, dateKey);
  if (daysAway === null) return null;
  if (daysAway < 0) {
    dateKey = makeKey(year + 1);
    daysAway = daysBetweenKeys(todayKey, dateKey) ?? 0;
  }
  return { dateKey, daysAway };
}

export function birthdayLabel(daysAway: number): string {
  if (daysAway === 0) return "Today";
  if (daysAway === 1) return "Tomorrow";
  return `In ${daysAway} days`;
}

/* ------------------------------- Halls --------------------------------- */

/** Whether a dining hall is open at a given day (0 = Monday) and minute. Overnight hours work too. */
export function hallOpenNow(hall: Pick<DiningHall, "open" | "close" | "closedDays">, day: number, nowMinutes: number): boolean {
  if (hall.closedDays.includes(day)) return false;
  const open = parseClockToMinutes(hall.open);
  const close = parseClockToMinutes(hall.close);
  if (open === null || close === null || open === close) return false;
  if (close > open) return nowMinutes >= open && nowMinutes < close;
  return nowMinutes >= open || nowMinutes < close;
}

export function hallStatus(hall: Pick<DiningHall, "open" | "close" | "closedDays">, day: number, nowMinutes: number): "open" | "closed" | "closed-today" | "unset" {
  if (!isValidClock(hall.open) || !isValidClock(hall.close)) return "unset";
  if (hall.closedDays.includes(day)) return "closed-today";
  return hallOpenNow(hall, day, nowMinutes) ? "open" : "closed";
}

/* ------------------------------- Walk ---------------------------------- */

export function walkDeadlineMs(walk: Pick<ActiveWalk, "startedAtMs" | "minutes">): number {
  return walk.startedAtMs + walk.minutes * 60_000;
}

/** Positive while time remains, negative when overdue. */
export function walkRemainingMs(walk: Pick<ActiveWalk, "startedAtMs" | "minutes">, nowMs: number): number {
  return walkDeadlineMs(walk) - nowMs;
}

export function extendWalk<T extends ActiveWalk>(walk: T, extraMinutes: number, nowMs: number = Date.now()): T {
  const extra = Math.max(1, Math.min(120, Math.round(extraMinutes)));
  // Still walking: add the extra minutes to the current timer. Overdue: give a fresh window from now.
  if (walkRemainingMs(walk, nowMs) > 0) return { ...walk, minutes: Math.min(600, walk.minutes + extra) };
  return { ...walk, startedAtMs: nowMs, minutes: extra };
}

export function walkEtaLabel(walk: Pick<ActiveWalk, "startedAtMs" | "minutes">): string {
  return new Date(walkDeadlineMs(walk)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/* ------------------------------ One new -------------------------------- */

export function pickOneNewIdea(offset: number): string {
  const index = ((Math.floor(offset) % ONE_NEW_IDEAS.length) + ONE_NEW_IDEAS.length) % ONE_NEW_IDEAS.length;
  return ONE_NEW_IDEAS[index];
}

/** One new thing state for the current week (rolled over when a new week starts). */
export function currentOneNew(state: OneNewState, today: Date = new Date()): OneNewState {
  const week = weekStartKey(today);
  if (state.week !== week) return { week, offset: 0, done: false };
  return state;
}

/* ------------------------------ Free time ------------------------------ */

export function freeSlotLabel(slot: Pick<FreeSlot, "day" | "start" | "end">): string {
  return `${DAY_LABELS[slot.day] ?? "Mon"} ${clockLabel(slot.start)}–${clockLabel(slot.end)}`;
}

export function upcomingDateKeys(): string[] {
  return [addDaysToKey(dateKeyLocal(), 0), addDaysToKey(dateKeyLocal(), 1)];
}
