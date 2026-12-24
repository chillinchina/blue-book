import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Briefcase, CalendarDays, Check, Copy, FileText, GraduationCap, MessageSquare, Mic, MicOff, Plus, Printer,
  Sparkles, Trash2,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { useModuleState } from "../lib/useModuleState";
import {
  Button, Card, Checkbox, ErrorState, Field, InlineNotice, Input, LoadingState, PageHeader, Pill, ProgressBar,
  SectionTitle, Select, Tabs, Textarea,
} from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { dateKeyLocal, daysBetweenKeys } from "../lib/collegeTools";
import { cn, formatDate, formatDateTime, minutesToTimeLabel, parseTimeToMinutes, uid } from "../lib/utils";
import {
  ALUMNI_QUESTIONS, ALUMNI_STATUSES, APP_STATUSES, DEFAULT_OFFER_WEIGHTS, GRAD_MATERIALS, INTERVIEW_QUESTIONS,
  INTERVIEW_TRACKS, INTERVIEW_TRACK_LABELS, PITCH_CHECKLIST, PITCH_TARGET_SECONDS, PITCH_WORDS_PER_MINUTE,
  PORTFOLIO_KINDS, SKILL_ACTION_TYPES, analyzeResume, buildAlumniEmail, buildCareerFairFollowUp,
  buildRecommendationReminderEmail, buildRecommendationRequestEmail, compareOffers, countWords, coursesFromApi,
  findScheduleConflicts, findTightGaps, formatInternshipLog, formatPortfolioText, gradProgress,
  internLogTotalHours, nextInterviewQuestion, normalizeResumeFeedback, pitchStats, planProgress,
  scoreInterviewAnswer,
  type AlumniContact, type AppStatus, type GradProgram, type InternLogEntry, type InterviewHistoryItem,
  type InterviewTrack, type JobApplication, type JobOffer, type OfferWeights, type PortfolioKind, type PortfolioProject,
  type ResumeFeedbackResult, type SkillAction, type SkillActionType, type WorkShift,
} from "../lib/careerPlus";

/* ================================ TYPES =============================== */

type TabId = "applications" | "resume" | "interview" | "grad" | "log";

interface Recommender {
  id: string;
  name: string;
  title: string;
  email: string;
  courseOrRole: string;
  deadline: string;
  programName: string;
  highlights: string[];
  requested: boolean;
  thanked: boolean;
}

type CareerPlusState = {
  applications: JobApplication[];
  resume: { resumeText: string; jobPost: string; ai: ResumeFeedbackResult | null; aiMock: boolean; aiAt: string };
  pitch: { text: string; checklist: Record<string, boolean> };
  offers: JobOffer[];
  offerWeights: OfferWeights;
  gradPrograms: GradProgram[];
  recommenders: Recommender[];
  alumni: AlumniContact[];
  projects: PortfolioProject[];
  skillPlan: { jobPost: string; skills: string; actions: SkillAction[] };
  interview: {
    role: string; track: InterviewTrack; question: string; answer: string; score: number | null;
    strengths: string[]; improvements: string[]; aiReply: string; aiMock: boolean; history: InterviewHistoryItem[];
  };
  shifts: WorkShift[];
  internLog: InternLogEntry[];
};

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: "applications", label: "Applications", icon: <Briefcase className="h-3.5 w-3.5" /> },
  { id: "resume", label: "Resume & skills", icon: <FileText className="h-3.5 w-3.5" /> },
  { id: "interview", label: "Interview & offers", icon: <MessageSquare className="h-3.5 w-3.5" /> },
  { id: "grad", label: "Grad & letters", icon: <GraduationCap className="h-3.5 w-3.5" /> },
  { id: "log", label: "Schedule & log", icon: <CalendarDays className="h-3.5 w-3.5" /> },
];

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEIGHT_LABELS: Record<keyof OfferWeights, string> = { pay: "Pay", cost: "Local cost", growth: "Growth", flexibility: "Remote days" };

function initialState(): CareerPlusState {
  return {
    applications: [],
    resume: { resumeText: "", jobPost: "", ai: null, aiMock: false, aiAt: "" },
    pitch: { text: "", checklist: {} },
    offers: [],
    offerWeights: { ...DEFAULT_OFFER_WEIGHTS },
    gradPrograms: [],
    recommenders: [],
    alumni: [],
    projects: [],
    skillPlan: { jobPost: "", skills: "", actions: [] },
    interview: {
      role: "", track: "behavioral", question: "", answer: "", score: null, strengths: [], improvements: [],
      aiReply: "", aiMock: false, history: [],
    },
    shifts: [],
    internLog: [],
  };
}

/* ----------------------------- Normalizers --------------------------- */

const text = (value: unknown, max = 200) => (typeof value === "string" ? value : value == null ? "" : String(value)).trim().slice(0, max);
const longText = (value: unknown, max: number) => (value == null ? "" : String(value)).slice(0, max);
const num = (value: unknown, min: number, max: number, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};
const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")) : []);
const dateField = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");
const timeField = (value: unknown) => (typeof value === "string" && /^\d{2}:\d{2}$/.test(value) ? value : "");
const stringList = (value: unknown, max = 16, itemMax = 200) => (Array.isArray(value) ? value.map((item) => text(item, itemMax)).filter(Boolean).slice(0, max) : []);
const boolMap = (value: unknown, keys: string[]): Record<string, boolean> => {
  const source = obj(value);
  const out: Record<string, boolean> = {};
  for (const key of keys) out[key] = source[key] === true;
  return out;
};

function normalizeCareerPlusState(raw: unknown): CareerPlusState {
  const base = initialState();
  const value = obj(raw);
  const resume = obj(value.resume);
  const interview = obj(value.interview);
  const interviewTrack: InterviewTrack = (INTERVIEW_TRACKS as readonly string[]).includes(String(interview.track)) ? (interview.track as InterviewTrack) : "behavioral";
  const weights = obj(value.offerWeights);
  const pitch = obj(value.pitch);

  return {
    applications: list(value.applications).slice(0, 300).map((item) => {
      const status = APP_STATUSES.some((option) => option.value === item.status) ? (item.status as AppStatus) : "saved";
      return {
        id: text(item.id, 64) || uid("app"), company: text(item.company, 120), role: text(item.role, 120), link: text(item.link, 500),
        location: text(item.location, 120), deadline: dateField(item.deadline), status, followUpAt: dateField(item.followUpAt),
        followUpDone: item.followUpDone === true, notes: text(item.notes, 800), createdAt: text(item.createdAt, 40) || new Date().toISOString(),
      };
    }).filter((item) => item.company || item.role),
    resume: {
      resumeText: longText(resume.resumeText, 12_000), jobPost: longText(resume.jobPost, 12_000),
      ai: normalizeResumeFeedback(resume.ai), aiMock: resume.aiMock === true, aiAt: text(resume.aiAt, 40),
    },
    pitch: { text: longText(pitch.text, 2000), checklist: boolMap(pitch.checklist, PITCH_CHECKLIST.map((item) => item.key)) },
    offers: list(value.offers).slice(0, 40).map((item) => ({
      id: text(item.id, 64) || uid("offer"), company: text(item.company, 120), role: text(item.role, 120),
      baseSalary: num(item.baseSalary, 0, 10_000_000), signingBonus: num(item.signingBonus, 0, 10_000_000),
      relocation: num(item.relocation, 0, 10_000_000), annualBonus: num(item.annualBonus, 0, 10_000_000),
      costIndex: num(item.costIndex, 50, 300, 100), remoteDays: Math.round(num(item.remoteDays, 0, 5)),
      benefitsNotes: text(item.benefitsNotes, 500), growth: Math.round(num(item.growth, 0, 5, 3)),
    })).filter((item) => item.company || item.role),
    offerWeights: {
      pay: num(weights.pay, 0, 100, base.offerWeights.pay), cost: num(weights.cost, 0, 100, base.offerWeights.cost),
      growth: num(weights.growth, 0, 100, base.offerWeights.growth), flexibility: num(weights.flexibility, 0, 100, base.offerWeights.flexibility),
    },
    gradPrograms: list(value.gradPrograms).slice(0, 40).map((item) => ({
      id: text(item.id, 64) || uid("grad"), school: text(item.school, 160), program: text(item.program, 160),
      deadline: dateField(item.deadline), notes: text(item.notes, 600),
      materials: boolMap(item.materials, GRAD_MATERIALS.map((material) => material.key)),
    })).filter((item) => item.school || item.program),
    recommenders: list(value.recommenders).slice(0, 40).map((item) => ({
      id: text(item.id, 64) || uid("rec"), name: text(item.name, 120), title: text(item.title, 120), email: text(item.email, 200),
      courseOrRole: text(item.courseOrRole, 160), deadline: dateField(item.deadline), programName: text(item.programName, 160),
      highlights: stringList(item.highlights, 12, 240), requested: item.requested === true, thanked: item.thanked === true,
    })).filter((item) => item.name),
    alumni: list(value.alumni).slice(0, 100).map((item) => {
      const status = ALUMNI_STATUSES.some((option) => option.value === item.status) ? (item.status as AlumniContact["status"]) : "not-contacted";
      return {
        id: text(item.id, 64) || uid("alum"), name: text(item.name, 120), company: text(item.company, 160), role: text(item.role, 160),
        program: text(item.program, 160), email: text(item.email, 200), status, notes: text(item.notes, 600),
      };
    }).filter((item) => item.name),
    projects: list(value.projects).slice(0, 80).map((item) => ({
      id: text(item.id, 64) || uid("proj"), title: text(item.title, 160), course: text(item.course, 160),
      kind: (PORTFOLIO_KINDS.some((kind) => kind.value === item.kind) ? item.kind : "project") as PortfolioKind,
      dates: text(item.dates, 80), description: text(item.description, 1200), skills: stringList(item.skills, 20, 60), link: text(item.link, 500),
    })).filter((item) => item.title),
    skillPlan: {
      jobPost: longText(obj(value.skillPlan).jobPost, 12_000), skills: longText(obj(value.skillPlan).skills, 4000),
      actions: list(obj(value.skillPlan).actions).slice(0, 200).map((item) => ({
        id: text(item.id, 64) || uid("act"), skill: text(item.skill, 80),
        type: (SKILL_ACTION_TYPES.some((option) => option.value === item.type) ? item.type : "course") as SkillActionType,
        task: text(item.task, 240), due: dateField(item.due), done: item.done === true,
      })).filter((item) => item.skill),
    },
    interview: {
      role: text(interview.role, 120), track: interviewTrack, question: text(interview.question, 400), answer: longText(interview.answer, 6000),
      score: interview.score === null || interview.score === undefined || !Number.isFinite(Number(interview.score)) ? null : Math.round(num(interview.score, 0, 100)),
      strengths: stringList(interview.strengths, 10, 300), improvements: stringList(interview.improvements, 10, 300),
      aiReply: longText(interview.aiReply, 6000), aiMock: interview.aiMock === true,
      history: list(interview.history).slice(0, 60).map((item) => ({
        id: text(item.id, 64) || uid("int"), role: text(item.role, 120),
        track: (INTERVIEW_TRACKS as readonly string[]).includes(String(item.track)) ? (item.track as InterviewTrack) : "general",
        question: text(item.question, 400), answer: text(item.answer, 2000), score: Math.round(num(item.score, 0, 100)),
        strengths: stringList(item.strengths, 8, 300), improvements: stringList(item.improvements, 8, 300), at: text(item.at, 40),
      })).filter((item) => item.question),
    },
    shifts: list(value.shifts).slice(0, 40).map((item) => ({
      id: text(item.id, 64) || uid("shift"), title: text(item.title, 120), day: Math.round(num(item.day, 0, 6)),
      start: timeField(item.start), end: timeField(item.end),
    })).filter((item) => item.start && item.end),
    internLog: list(value.internLog).slice(0, 60).map((item) => ({
      id: text(item.id, 64) || uid("log"), week: text(item.week, 20), dates: text(item.dates, 80), hours: num(item.hours, 0, 168),
      tasks: text(item.tasks, 2000), supervisor: text(item.supervisor, 120), reflection: text(item.reflection, 2000),
      goal: text(item.goal, 500), signedOff: item.signedOff === true,
    })).filter((item) => item.week || item.tasks || item.hours > 0),
  };
}

/* ------------------------------ Draft form --------------------------- */

function emptyDraft() {
  return {
    appCompany: "", appRole: "", appLink: "", appLocation: "", appDeadline: "", appFollowUp: "", appNotes: "",
    projectTitle: "", projectCourse: "", projectKind: "project" as PortfolioKind, projectDates: "", projectDescription: "", projectSkills: "", projectLink: "",
    actionSkill: "", actionType: "course" as SkillActionType, actionTask: "", actionDue: "",
    offerCompany: "", offerRole: "", offerBase: "", offerSigning: "", offerRelocation: "", offerBonus: "", offerCostIndex: "100", offerRemoteDays: "0", offerBenefits: "", offerGrowth: "3",
    gradSchool: "", gradProgram: "", gradDeadline: "", gradNotes: "",
    recName: "", recTitle: "", recEmail: "", recRole: "", recDeadline: "", recProgramName: "", recHighlights: "",
    alumniName: "", alumniCompany: "", alumniRole: "", alumniProgram: "", alumniEmail: "",
    shiftTitle: "", shiftDay: "0", shiftStart: "", shiftEnd: "",
    logWeek: "", logDates: "", logHours: "", logTasks: "", logSupervisor: "", logReflection: "", logGoal: "",
  };
}

type Draft = ReturnType<typeof emptyDraft>;

/* ------------------------------- Speech ------------------------------ */

type SpeechEvent = { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> };
type SpeechRecognitionLike = {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((event: SpeechEvent) => void) | null; onerror: (() => void) | null; onend: (() => void) | null;
  start: () => void; stop: () => void;
};
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

/* ------------------------------- Helpers ----------------------------- */

function clampNumber(value: string, min: number, max: number, fallback: number): number {
  if (value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function safeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

const DATE_SHORT: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
const DATE_LONG: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };

function deadlinePill(deadline: string, todayKey: string): { text: string; tone: "danger" | "lemon" | "default" } | null {
  if (!deadline) return null;
  const left = daysBetweenKeys(todayKey, deadline);
  if (left === null) return null;
  if (left < 0) return { text: `Past due ${Math.abs(left)}d`, tone: "danger" };
  if (left === 0) return { text: "Due today", tone: "danger" };
  if (left <= 7) return { text: `${left}d left`, tone: "lemon" };
  return { text: `${left}d left`, tone: "default" };
}

/* ================================= PAGE ============================== */

export default function CareerPlusPage() {
  useDocumentTitle("Career toolkit");
  const { profile, toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("careerplus", normalizeCareerPlusState, initialState);
  const coursesApi = useApi<{ courses: unknown[] }>("/api/courses");
  const [tab, setTab] = useState<TabId>("applications");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [skillFilter, setSkillFilter] = useState("all");
  const [appFilter, setAppFilter] = useState<"all" | AppStatus>("all");
  const [alumniQuestionIds, setAlumniQuestionIds] = useState<string[]>(["path", "advice"]);
  const [listening, setListening] = useState(false);
  const [questionStep, setQuestionStep] = useState(0);
  const [busy, setBusy] = useState<"" | "resume" | "interview">("");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const todayKey = dateKeyLocal();
  const studentName = (profile.displayName || "").trim();

  useEffect(() => () => {
    try { recognitionRef.current?.stop(); } catch { /* ignore */ }
  }, []);

  const setD = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const copy = async (value: string, ok = "Copied.") => {
    if (!value.trim()) { toast("Nothing to copy yet.", "info"); return; }
    try {
      await navigator.clipboard.writeText(value);
      toast(ok, "success");
    } catch {
      toast("Could not copy. Select the text and copy it yourself.", "info");
    }
  };

  /* ----------------------------- Derived ----------------------------- */

  const resumeAnalysis = useMemo(() => analyzeResume(state.resume.resumeText, state.resume.jobPost), [state.resume.resumeText, state.resume.jobPost]);
  const skillAnalysis = useMemo(() => analyzeResume(state.skillPlan.skills, state.skillPlan.jobPost), [state.skillPlan.skills, state.skillPlan.jobPost]);
  const skillPlanProgress = useMemo(() => planProgress(state.skillPlan.actions), [state.skillPlan.actions]);
  const comparisons = useMemo(() => compareOffers(state.offers, state.offerWeights), [state.offers, state.offerWeights]);
  const pitch = useMemo(() => pitchStats(state.pitch.text), [state.pitch.text]);
  const allSkills = useMemo(() => Array.from(new Set(state.projects.flatMap((project) => project.skills))).sort((a, b) => a.localeCompare(b)), [state.projects]);
  const filteredProjects = useMemo(
    () => (skillFilter === "all" ? state.projects : state.projects.filter((project) => project.skills.some((skill) => skill.toLowerCase() === skillFilter.toLowerCase()))),
    [state.projects, skillFilter],
  );
  const filteredApplications = useMemo(
    () => (appFilter === "all" ? state.applications : state.applications.filter((app) => app.status === appFilter)),
    [state.applications, appFilter],
  );
  const classes = useMemo(() => coursesFromApi(coursesApi.data?.courses), [coursesApi.data]);
  const conflicts = useMemo(() => findScheduleConflicts(classes, state.shifts), [classes, state.shifts]);
  const tightGaps = useMemo(() => findTightGaps(classes, state.shifts, 30), [classes, state.shifts]);
  const internHours = useMemo(() => internLogTotalHours(state.internLog), [state.internLog]);
  const pitchDone = PITCH_CHECKLIST.filter((item) => state.pitch.checklist[item.key]).length;

  /* --------------------------- Applications -------------------------- */

  const addApplication = () => {
    const company = draft.appCompany.trim().slice(0, 120);
    const role = draft.appRole.trim().slice(0, 120);
    if (!company && !role) { toast("Add a company or a role first.", "info"); return; }
    if (state.applications.length >= 300) { toast("You reached 300 applications. Remove one first.", "info"); return; }
    const item: JobApplication = {
      id: uid("app"), company, role, link: draft.appLink.trim().slice(0, 500), location: draft.appLocation.trim().slice(0, 120),
      deadline: draft.appDeadline, status: "saved", followUpAt: draft.appFollowUp, followUpDone: false,
      notes: draft.appNotes.trim().slice(0, 800), createdAt: new Date().toISOString(),
    };
    update((current) => ({ ...current, applications: [item, ...current.applications] }));
    setD({ appCompany: "", appRole: "", appLink: "", appLocation: "", appDeadline: "", appFollowUp: "", appNotes: "" });
    toast("Application added.", "success");
  };

  const setApplicationStatus = (id: string, status: AppStatus) => {
    update((current) => ({ ...current, applications: current.applications.map((app) => (app.id === id ? { ...app, status } : app)) }));
  };

  const markFollowUp = (id: string) => {
    update((current) => ({ ...current, applications: current.applications.map((app) => (app.id === id ? { ...app, followUpDone: true } : app)) }));
    toast("Follow-up marked as sent.", "success");
  };

  const removeApplication = (id: string) => {
    update((current) => ({ ...current, applications: current.applications.filter((app) => app.id !== id) }));
  };

  /* ------------------------------- Pitch ----------------------------- */

  const togglePitch = (key: string) => {
    update((current) => ({ ...current, pitch: { ...current.pitch, checklist: { ...current.pitch.checklist, [key]: !current.pitch.checklist[key] } } }));
  };

  const resetPitchChecklist = () => {
    update((current) => ({ ...current, pitch: { ...current.pitch, checklist: {} } }));
  };

  /* ------------------------------ Resume ----------------------------- */

  const setResumeField = (field: "resumeText" | "jobPost", value: string) => {
    update((current) => ({ ...current, resume: { ...current.resume, [field]: value.slice(0, 12_000) } }));
  };

  const askResumeAi = async () => {
    if (countWords(state.resume.resumeText) < 15) { toast("Add more of your resume first so the AI has something to review.", "info"); return; }
    setBusy("resume");
    try {
      const response = await api<{ result: unknown; mock?: boolean }>("/api/ai/task", {
        method: "POST", queue: false, cache: false,
        body: {
          task: "resume_feedback",
          payload: { resume: state.resume.resumeText.trim().slice(0, 8000), jobDescription: state.resume.jobPost.trim().slice(0, 4000) },
          includeContext: false,
        },
      });
      const feedback = normalizeResumeFeedback(response.result);
      if (!feedback) throw new Error("The AI reply was incomplete. Try again.");
      update((current) => ({ ...current, resume: { ...current.resume, ai: feedback, aiMock: Boolean(response.mock), aiAt: new Date().toISOString() } }));
      if (response.mock) toast("Mock AI gave sample feedback. Edit it to fit your real experience.", "info");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setBusy("");
    }
  };

  /* ---------------------------- Skill plan --------------------------- */

  const setSkillPlanField = (field: "jobPost" | "skills", value: string) => {
    update((current) => ({ ...current, skillPlan: { ...current.skillPlan, [field]: value.slice(0, 12_000) } }));
  };

  const addSkillAction = () => {
    const skill = draft.actionSkill.trim().slice(0, 80);
    if (!skill) { toast("Choose or type a skill first.", "info"); return; }
    if (state.skillPlan.actions.length >= 200) { toast("You reached 200 actions. Remove one first.", "info"); return; }
    const item: SkillAction = { id: uid("act"), skill, type: draft.actionType, task: draft.actionTask.trim().slice(0, 240), due: draft.actionDue, done: false };
    update((current) => ({ ...current, skillPlan: { ...current.skillPlan, actions: [item, ...current.skillPlan.actions] } }));
    setD({ actionSkill: "", actionTask: "", actionDue: "" });
    toast("Learning action added.", "success");
  };

  const toggleSkillAction = (id: string) => {
    update((current) => ({ ...current, skillPlan: { ...current.skillPlan, actions: current.skillPlan.actions.map((action) => (action.id === id ? { ...action, done: !action.done } : action)) } }));
  };

  const removeSkillAction = (id: string) => {
    update((current) => ({ ...current, skillPlan: { ...current.skillPlan, actions: current.skillPlan.actions.filter((action) => action.id !== id) } }));
  };

  /* ----------------------------- Portfolio --------------------------- */

  const addProject = () => {
    const title = draft.projectTitle.trim().slice(0, 160);
    if (!title) { toast("Add a project title first.", "info"); return; }
    if (state.projects.length >= 80) { toast("You reached 80 projects. Remove one first.", "info"); return; }
    const project: PortfolioProject = {
      id: uid("proj"), title, course: draft.projectCourse.trim().slice(0, 160), kind: draft.projectKind, dates: draft.projectDates.trim().slice(0, 80),
      description: draft.projectDescription.trim().slice(0, 1200),
      skills: draft.projectSkills.split(",").map((item) => item.trim().slice(0, 60)).filter(Boolean).slice(0, 20),
      link: draft.projectLink.trim().slice(0, 500),
    };
    update((current) => ({ ...current, projects: [project, ...current.projects] }));
    setD({ projectTitle: "", projectCourse: "", projectKind: "project", projectDates: "", projectDescription: "", projectSkills: "", projectLink: "" });
    toast("Project added to your portfolio.", "success");
  };

  const removeProject = (id: string) => {
    update((current) => ({ ...current, projects: current.projects.filter((project) => project.id !== id) }));
  };

  /* ----------------------------- Interview --------------------------- */

  const patchInterview = (patch: Partial<CareerPlusState["interview"]>) => {
    update((current) => ({ ...current, interview: { ...current.interview, ...patch } }));
  };

  const startQuestion = () => {
    const track = state.interview.track;
    const index = state.interview.history.length + questionStep;
    setQuestionStep((current) => current + 1);
    patchInterview({
      question: nextInterviewQuestion(track, index), answer: "", score: null,
      strengths: [], improvements: [], aiReply: "",
    });
  };

  const scoreInterview = () => {
    const answer = state.interview.answer.trim();
    if (!state.interview.question) { toast("Start with a question first.", "info"); return; }
    if (!answer) { toast("Type or dictate an answer first.", "info"); return; }
    if (!state.interview.question) return;
    const result = scoreInterviewAnswer(answer);
    const item: InterviewHistoryItem = {
      id: uid("int"), role: state.interview.role.trim().slice(0, 120), track: state.interview.track, question: state.interview.question,
      answer: answer.slice(0, 2000), score: result.score, strengths: result.strengths, improvements: result.improvements, at: new Date().toISOString(),
    };
    update((current) => ({
      ...current,
      interview: {
        ...current.interview, score: result.score, strengths: result.strengths, improvements: result.improvements,
        history: [item, ...current.interview.history].slice(0, 60),
      },
    }));
    toast(`Scored ${result.score}/100. Saved to your practice history.`, "success");
  };

  const askInterviewAi = async () => {
    if (!state.interview.question) { toast("Start with a question first.", "info"); return; }
    const answer = state.interview.answer.trim();
    if (!answer) { toast("Type or dictate an answer first.", "info"); return; }
    setBusy("interview");
    try {
      const response = await api<{ reply?: string; mock?: boolean }>("/api/ai/chat", {
        method: "POST", queue: false, cache: false,
        body: {
          mode: "casual",
          saveHistory: false,
          message: [
            "You are a friendly career coach. I practiced an interview answer.",
            `Role: ${state.interview.role.trim() || "student internship"}`,
            `Question: ${state.interview.question}`,
            `My answer: ${answer.slice(0, 3000)}`,
            "Give 2 short strengths, 2 short improvements, and one next step. Use only what I wrote. Do not invent experience. Keep it under 180 words.",
          ].join("\n\n"),
        },
      });
      const reply = typeof response.reply === "string" ? response.reply.trim() : "";
      if (!reply) throw new Error("AI returned an empty reply. Try again.");
      update((current) => ({ ...current, interview: { ...current.interview, aiReply: reply.slice(0, 6000), aiMock: Boolean(response.mock) } }));
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setBusy("");
    }
  };

  const toggleDictation = () => {
    if (listening) {
      try { recognitionRef.current?.stop(); } catch { /* ignore */ }
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognition();
    if (!Ctor) {
      toast("Voice input is not supported in this browser. Type your answer instead.", "info");
      return;
    }
    try {
      const recognition = new Ctor();
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang = "en-US";
      recognition.onresult = (event) => {
        let spoken = "";
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          spoken += event.results[index]?.[0]?.transcript ?? "";
        }
        const addition = spoken.trim();
        if (!addition) return;
        update((current) => {
          const previous = current.interview.answer;
          const next = `${previous}${previous.trim() ? " " : ""}${addition}`.slice(0, 6000);
          return { ...current, interview: { ...current.interview, answer: next, aiReply: "" } };
        });
      };
      recognition.onerror = () => setListening(false);
      recognition.onend = () => setListening(false);
      recognition.start();
      recognitionRef.current = recognition;
      setListening(true);
    } catch {
      toast("Could not start the microphone. Type your answer instead.", "info");
      setListening(false);
    }
  };

  const removeHistoryItem = (id: string) => {
    update((current) => ({ ...current, interview: { ...current.interview, history: current.interview.history.filter((item) => item.id !== id) } }));
  };

  const clearHistory = () => {
    update((current) => ({ ...current, interview: { ...current.interview, history: [] } }));
  };

  /* ------------------------------ Offers ----------------------------- */

  const addOffer = () => {
    const company = draft.offerCompany.trim().slice(0, 120);
    const role = draft.offerRole.trim().slice(0, 120);
    const base = Number(draft.offerBase);
    if (!company && !role) { toast("Add a company or a role first.", "info"); return; }
    if (!Number.isFinite(base) || base <= 0) { toast("Enter a base salary greater than 0.", "info"); return; }
    if (state.offers.length >= 40) { toast("You reached 40 offers. Remove one first.", "info"); return; }
    const offer: JobOffer = {
      id: uid("offer"), company, role,
      baseSalary: Math.min(10_000_000, base), signingBonus: clampNumber(draft.offerSigning, 0, 10_000_000, 0),
      relocation: clampNumber(draft.offerRelocation, 0, 10_000_000, 0), annualBonus: clampNumber(draft.offerBonus, 0, 10_000_000, 0),
      costIndex: clampNumber(draft.offerCostIndex, 50, 300, 100), remoteDays: Math.round(clampNumber(draft.offerRemoteDays, 0, 5, 0)),
      benefitsNotes: draft.offerBenefits.trim().slice(0, 500), growth: Math.round(clampNumber(draft.offerGrowth, 1, 5, 3)),
    };
    update((current) => ({ ...current, offers: [offer, ...current.offers] }));
    setD({ offerCompany: "", offerRole: "", offerBase: "", offerSigning: "", offerRelocation: "", offerBonus: "", offerCostIndex: "100", offerRemoteDays: "0", offerBenefits: "", offerGrowth: "3" });
    toast("Offer added.", "success");
  };

  const removeOffer = (id: string) => {
    update((current) => ({ ...current, offers: current.offers.filter((offer) => offer.id !== id) }));
  };

  const setWeight = (key: keyof OfferWeights, value: string) => {
    update((current) => ({ ...current, offerWeights: { ...current.offerWeights, [key]: clampNumber(value, 0, 100, 0) } }));
  };

  /* ---------------------------- Grad school -------------------------- */

  const addGradProgram = () => {
    const school = draft.gradSchool.trim().slice(0, 160);
    const program = draft.gradProgram.trim().slice(0, 160);
    if (!school && !program) { toast("Add a school or a program first.", "info"); return; }
    if (state.gradPrograms.length >= 40) { toast("You reached 40 programs. Remove one first.", "info"); return; }
    const item: GradProgram = {
      id: uid("grad"), school, program, deadline: draft.gradDeadline, notes: draft.gradNotes.trim().slice(0, 600),
      materials: Object.fromEntries(GRAD_MATERIALS.map((material) => [material.key, false])),
    };
    update((current) => ({ ...current, gradPrograms: [item, ...current.gradPrograms] }));
    setD({ gradSchool: "", gradProgram: "", gradDeadline: "", gradNotes: "" });
    toast("Program added.", "success");
  };

  const toggleGradMaterial = (programId: string, key: string) => {
    update((current) => ({
      ...current,
      gradPrograms: current.gradPrograms.map((program) => (program.id === programId ? { ...program, materials: { ...program.materials, [key]: !program.materials[key] } } : program)),
    }));
  };

  const removeGradProgram = (id: string) => {
    update((current) => ({ ...current, gradPrograms: current.gradPrograms.filter((program) => program.id !== id) }));
  };

  /* --------------------------- Recommenders -------------------------- */

  const addRecommender = () => {
    const name = draft.recName.trim().slice(0, 120);
    if (!name) { toast("Add the recommender's name first.", "info"); return; }
    if (state.recommenders.length >= 40) { toast("You reached 40 recommenders. Remove one first.", "info"); return; }
    const item: Recommender = {
      id: uid("rec"), name, title: draft.recTitle.trim().slice(0, 120), email: draft.recEmail.trim().slice(0, 200),
      courseOrRole: draft.recRole.trim().slice(0, 160), deadline: draft.recDeadline, programName: draft.recProgramName.trim().slice(0, 160),
      highlights: draft.recHighlights.split("\n").map((line) => line.trim().slice(0, 240)).filter(Boolean).slice(0, 12),
      requested: false, thanked: false,
    };
    update((current) => ({ ...current, recommenders: [item, ...current.recommenders] }));
    setD({ recName: "", recTitle: "", recEmail: "", recRole: "", recDeadline: "", recProgramName: "", recHighlights: "" });
    toast("Recommender added.", "success");
  };

  const patchRecommender = (id: string, patch: Partial<Recommender>) => {
    update((current) => ({ ...current, recommenders: current.recommenders.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  };

  const removeRecommender = (id: string) => {
    update((current) => ({ ...current, recommenders: current.recommenders.filter((item) => item.id !== id) }));
  };

  /* ------------------------------ Alumni ----------------------------- */

  const addAlumni = () => {
    const name = draft.alumniName.trim().slice(0, 120);
    if (!name) { toast("Add the person's name first.", "info"); return; }
    if (state.alumni.length >= 100) { toast("You reached 100 contacts. Remove one first.", "info"); return; }
    const item: AlumniContact = {
      id: uid("alum"), name, company: draft.alumniCompany.trim().slice(0, 160), role: draft.alumniRole.trim().slice(0, 160),
      program: draft.alumniProgram.trim().slice(0, 160), email: draft.alumniEmail.trim().slice(0, 200), status: "not-contacted", notes: "",
    };
    update((current) => ({ ...current, alumni: [item, ...current.alumni] }));
    setD({ alumniName: "", alumniCompany: "", alumniRole: "", alumniProgram: "", alumniEmail: "" });
    toast("Alumni contact added.", "success");
  };

  const patchAlumni = (id: string, patch: Partial<AlumniContact>) => {
    update((current) => ({ ...current, alumni: current.alumni.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  };

  const removeAlumni = (id: string) => {
    update((current) => ({ ...current, alumni: current.alumni.filter((item) => item.id !== id) }));
  };

  const toggleAlumniQuestion = (id: string) => {
    setAlumniQuestionIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  /* ----------------------------- Shifts ------------------------------ */

  const addShift = () => {
    const start = draft.shiftStart;
    const end = draft.shiftEnd;
    const startMin = parseTimeToMinutes(start);
    const endMin = parseTimeToMinutes(end);
    if (!start || !end || endMin <= startMin) { toast("Choose a start and end time. The end must be after the start.", "info"); return; }
    if (state.shifts.length >= 40) { toast("You reached 40 shifts. Remove one first.", "info"); return; }
    const shift: WorkShift = { id: uid("shift"), title: draft.shiftTitle.trim().slice(0, 120) || "Work shift", day: clampNumber(draft.shiftDay, 0, 6, 0), start, end };
    update((current) => ({ ...current, shifts: [shift, ...current.shifts] }));
    setD({ shiftTitle: "", shiftStart: "", shiftEnd: "" });
    toast("Shift added and checked against your classes.", "success");
  };

  const removeShift = (id: string) => {
    update((current) => ({ ...current, shifts: current.shifts.filter((shift) => shift.id !== id) }));
  };

  /* ----------------------------- Intern log -------------------------- */

  const addLogEntry = () => {
    const week = draft.logWeek.trim().slice(0, 20);
    const tasks = draft.logTasks.trim().slice(0, 2000);
    const hours = clampNumber(draft.logHours, 0, 168, 0);
    if (!week && !tasks && hours <= 0) { toast("Add a week, some hours, or tasks first.", "info"); return; }
    if (state.internLog.length >= 60) { toast("You reached 60 log entries. Remove one first.", "info"); return; }
    const entry: InternLogEntry = {
      id: uid("log"), week, dates: draft.logDates.trim().slice(0, 80), hours, tasks,
      supervisor: draft.logSupervisor.trim().slice(0, 120), reflection: draft.logReflection.trim().slice(0, 2000),
      goal: draft.logGoal.trim().slice(0, 500), signedOff: false,
    };
    update((current) => ({ ...current, internLog: [entry, ...current.internLog].slice(0, 60) }));
    setD({ logWeek: "", logDates: "", logHours: "", logTasks: "", logSupervisor: "", logReflection: "", logGoal: "" });
    toast("Log entry added.", "success");
  };

  const toggleLogSigned = (id: string) => {
    update((current) => ({ ...current, internLog: current.internLog.map((entry) => (entry.id === id ? { ...entry, signedOff: !entry.signedOff } : entry)) }));
  };

  const removeLogEntry = (id: string) => {
    update((current) => ({ ...current, internLog: current.internLog.filter((entry) => entry.id !== id) }));
  };

  /* ------------------------------ Guards ----------------------------- */

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Life" title="Career toolkit." />
        <LoadingState rows={3} label="Loading your career toolkit" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Life" title="Career toolkit." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  /* =============================== RENDER ============================= */

  const renderApplications = () => (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-bold text-ink">Internship and job tracker</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Keep each application, deadline, and follow-up in one list.</p>
          </div>
          <Pill tone="primary">{state.applications.length} saved</Pill>
        </div>
        {state.applications.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {APP_STATUSES.map((status) => {
              const count = state.applications.filter((app) => app.status === status.value).length;
              return count > 0 ? <Pill key={status.value}>{status.label}: {count}</Pill> : null;
            })}
          </div>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Company" htmlFor="cp-app-company">
            <Input id="cp-app-company" value={draft.appCompany} maxLength={120} onChange={(event) => setD({ appCompany: event.target.value })} placeholder="e.g. City Hospital" />
          </Field>
          <Field label="Role" htmlFor="cp-app-role">
            <Input id="cp-app-role" value={draft.appRole} maxLength={120} onChange={(event) => setD({ appRole: event.target.value })} placeholder="e.g. Summer intern" />
          </Field>
          <Field label="Location" htmlFor="cp-app-location" optional>
            <Input id="cp-app-location" value={draft.appLocation} maxLength={120} onChange={(event) => setD({ appLocation: event.target.value })} placeholder="e.g. Remote or Chicago" />
          </Field>
          <Field label="Application deadline" htmlFor="cp-app-deadline" optional>
            <Input id="cp-app-deadline" type="date" value={draft.appDeadline} onChange={(event) => setD({ appDeadline: event.target.value })} />
          </Field>
          <Field label="Follow-up date" htmlFor="cp-app-followup" optional>
            <Input id="cp-app-followup" type="date" value={draft.appFollowUp} onChange={(event) => setD({ appFollowUp: event.target.value })} />
          </Field>
          <Field label="Listing link" htmlFor="cp-app-link" optional>
            <Input id="cp-app-link" value={draft.appLink} maxLength={500} onChange={(event) => setD({ appLink: event.target.value })} placeholder="https://…" />
          </Field>
        </div>
        <Field label="Notes" htmlFor="cp-app-notes" optional className="mt-3">
          <Textarea id="cp-app-notes" value={draft.appNotes} maxLength={800} onChange={(event) => setD({ appNotes: event.target.value })} placeholder="Contact name, interview steps, or a reminder." />
        </Field>
        <Button className="mt-3" icon={<Plus className="h-4 w-4" />} onClick={addApplication}>Add application</Button>
      </Card>

      {state.applications.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="cp-app-filter" className="text-xs font-semibold text-muted">Show</label>
          <Select id="cp-app-filter" value={appFilter} onChange={(event) => setAppFilter(event.target.value as "all" | AppStatus)} className="!w-auto !py-1.5 !text-xs">
            <option value="all">All applications</option>
            {APP_STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
          </Select>
        </div>
      )}

      {filteredApplications.length === 0 ? (
        <Card className="p-5">
          <p className="text-sm leading-relaxed text-muted">
            {state.applications.length === 0 ? "No applications yet. Add one above. Change its status as you move through each step." : "No applications in this status."}
          </p>
        </Card>
      ) : (
        <ul className="space-y-3">
          {filteredApplications.map((app) => {
            const pill = deadlinePill(app.deadline, todayKey);
            const link = safeUrl(app.link);
            return (
              <li key={app.id}>
                <Card className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink">{app.role || "Role not set"}{app.company ? ` · ${app.company}` : ""}</p>
                      <p className="mt-0.5 text-xs text-muted">{app.location || "Location not set"}{app.createdAt ? ` · added ${formatDate(app.createdAt)}` : ""}</p>
                    </div>
                    <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete application ${app.company || app.role}`} onClick={() => removeApplication(app.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Select aria-label={`Status for ${app.company || app.role}`} value={app.status} onChange={(event) => setApplicationStatus(app.id, event.target.value as AppStatus)} className="!w-auto !py-1.5 !text-xs">
                      {APP_STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                    </Select>
                    {pill && <Pill tone={pill.tone}>{pill.text}</Pill>}
                    {app.followUpAt && (
                      <Pill tone={app.followUpDone ? "success" : "lemon"}>
                        {app.followUpDone ? "Follow-up sent" : `Follow up ${formatDate(`${app.followUpAt}T12:00:00`, DATE_SHORT)}`}
                      </Pill>
                    )}
                    {link && <a href={link} target="_blank" rel="noreferrer" className="link text-xs">Open listing</a>}
                  </div>
                  {app.followUpAt && !app.followUpDone && (
                    <Button size="sm" variant="ghost" className="mt-2" icon={<Check className="h-3.5 w-3.5" />} onClick={() => markFollowUp(app.id)}>Mark follow-up sent</Button>
                  )}
                  {app.notes && <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted">{app.notes}</p>}
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-bold text-ink">Career fair prep and 30-second intro</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Pack, practice, and follow up. A quick intro helps you start a real talk with a recruiter.</p>
          </div>
          <Pill tone={pitchDone === PITCH_CHECKLIST.length ? "success" : "default"}>{pitchDone} of {PITCH_CHECKLIST.length} done</Pill>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {PITCH_CHECKLIST.map((item) => (
            <Checkbox key={item.key} id={`cp-pitch-${item.key}`} label={item.label} checked={Boolean(state.pitch.checklist[item.key])} onChange={() => togglePitch(item.key)} />
          ))}
        </div>
        <div className="mt-4">
          <Field
            label="Your intro pitch"
            htmlFor="cp-pitch-text"
            hint={`${pitch.words} word${pitch.words === 1 ? "" : "s"} · about ${pitch.seconds} second${pitch.seconds === 1 ? "" : "s"} at ${PITCH_WORDS_PER_MINUTE} words per minute. Aim for ${PITCH_TARGET_SECONDS} seconds (about 65 words).`}
          >
            <Textarea
              id="cp-pitch-text"
              value={state.pitch.text}
              maxLength={2000}
              onChange={(event) => update((current) => ({ ...current, pitch: { ...current.pitch, text: event.target.value.slice(0, 2000) } }))}
              placeholder="Hi, I'm … I study … I'm looking for … One thing I built or led is …"
            />
          </Field>
          {pitch.tooLong && <InlineNotice tone="warning" className="mt-2">Your pitch is longer than 30 seconds. Cut one detail so it is easy to remember.</InlineNotice>}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} disabled={!state.pitch.text.trim()} onClick={() => copy(state.pitch.text, "Pitch copied.")}>Copy pitch</Button>
            <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copy(buildCareerFairFollowUp({ company: "", role: "", studentName }).body, "Follow-up email copied.")}>Copy follow-up email</Button>
            <Button size="sm" variant="ghost" onClick={resetPitchChecklist}>Reset checklist</Button>
          </div>
        </div>
      </Card>
    </div>
  );

  const renderResume = () => (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="text-[15px] font-bold text-ink">Tailor your resume to a job post</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">Paste your resume and the job post. The local check finds words the post uses that your resume does not. Add a word only if it is true for you.</p>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Field label="Your resume text" htmlFor="cp-resume-text" hint="Copy the text from your resume. Formatting is not needed.">
            <Textarea id="cp-resume-text" className="min-h-[180px]" value={state.resume.resumeText} maxLength={12_000} onChange={(event) => setResumeField("resumeText", event.target.value)} placeholder="Summary, education, experience, projects, skills…" />
          </Field>
          <Field label="Job post text" htmlFor="cp-resume-job" hint="Paste the duties and qualifications from the listing.">
            <Textarea id="cp-resume-job" className="min-h-[180px]" value={state.resume.jobPost} maxLength={12_000} onChange={(event) => setResumeField("jobPost", event.target.value)} placeholder="Responsibilities, required skills, preferred skills…" />
          </Field>
        </div>
        {!state.resume.jobPost.trim() ? (
          <p className="mt-3 text-xs text-muted">Paste a job post to see your keyword match.</p>
        ) : (
          <div className="mt-4 rounded-2xl border border-line bg-paper/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-ink">{resumeAnalysis.keywords.length === 0 ? "Not enough text yet" : `${resumeAnalysis.matchPercent}% keyword match`}</p>
              <Pill tone={resumeAnalysis.matchPercent >= 75 ? "success" : resumeAnalysis.matchPercent >= 45 ? "lemon" : "danger"}>
                {resumeAnalysis.matched.length} of {resumeAnalysis.keywords.length} key words
              </Pill>
            </div>
            {resumeAnalysis.keywords.length > 0 && (
              <>
                <ProgressBar className="mt-2" value={resumeAnalysis.matchPercent} tone={resumeAnalysis.matchPercent >= 75 ? "success" : resumeAnalysis.matchPercent >= 45 ? "lemon" : "coral"} label="Resume keyword match" />
                <p className="mt-2 text-[11px] leading-relaxed text-muted">This is a word check only. It does not judge your real fit or replace a person reading your resume.</p>
                {resumeAnalysis.missing.length > 0 && (
                  <div className="mt-3">
                    <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Words in the post that are not in your resume</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {resumeAnalysis.missing.slice(0, 18).map((keyword) => <Pill key={keyword} tone="lemon">{keyword}</Pill>)}
                    </div>
                  </div>
                )}
                {resumeAnalysis.matched.length > 0 && (
                  <div className="mt-3">
                    <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Words you already have</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {resumeAnalysis.matched.slice(0, 18).map((keyword) => <Pill key={keyword} tone="success">{keyword}</Pill>)}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {resumeAnalysis.suggestions.length > 0 && (
          <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted">
            {resumeAnalysis.suggestions.map((suggestion) => <li key={suggestion}>{suggestion}</li>)}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} disabled={resumeAnalysis.missing.length === 0} onClick={() => copy(resumeAnalysis.missing.join(", "), "Missing keywords copied.")}>Copy missing keywords</Button>
          <Button size="sm" variant="secondary" icon={<Sparkles className="h-3.5 w-3.5" />} loading={busy === "resume"} disabled={busy !== ""} onClick={() => void askResumeAi()}>Ask AI for feedback</Button>
        </div>
        {state.resume.ai && (
          <div className="mt-4 rounded-2xl border border-primary/20 bg-primary/[0.04] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-ink">AI resume feedback</p>
              <Pill tone={state.resume.ai.score >= 75 ? "success" : state.resume.ai.score >= 50 ? "lemon" : "danger"}>{state.resume.ai.score}/100</Pill>
            </div>
            {state.resume.ai.summary && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink">{state.resume.ai.summary}</p>}
            {state.resume.aiMock && <p className="mt-1 text-[11px] text-muted">Mock AI wrote this sample feedback. Check each point against your real experience.</p>}
            {state.resume.ai.strengths.length > 0 && (
              <div className="mt-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Strengths</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-ink">{state.resume.ai.strengths.map((item) => <li key={item}>{item}</li>)}</ul>
              </div>
            )}
            {state.resume.ai.issues.length > 0 && (
              <div className="mt-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Issues to fix</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-ink">{state.resume.ai.issues.map((item) => <li key={item}>{item}</li>)}</ul>
              </div>
            )}
            {state.resume.ai.tailoringSuggestions.length > 0 && (
              <div className="mt-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Tailoring ideas</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-ink">{state.resume.ai.tailoringSuggestions.map((item) => <li key={item}>{item}</li>)}</ul>
              </div>
            )}
            {state.resume.ai.missingKeywords.length > 0 && (
              <div className="mt-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Possible missing keywords</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">{state.resume.ai.missingKeywords.map((item) => <Pill key={item} tone="lemon">{item}</Pill>)}</div>
              </div>
            )}
            {state.resume.ai.questions.length > 0 && (
              <div className="mt-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Questions for you</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-ink">{state.resume.ai.questions.map((item) => <li key={item}>{item}</li>)}</ul>
              </div>
            )}
            <p className="mt-2 text-[10px] text-faint">Saved {formatDateTime(state.resume.aiAt)}. AI can be wrong. Never add experience you do not have.</p>
          </div>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="text-[15px] font-bold text-ink">Skill gap plan</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">Paste a job post and your current skills. Pick the gaps you want to close, then add one small action for each.</p>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Field label="Job post" htmlFor="cp-skill-job">
            <Textarea id="cp-skill-job" value={state.skillPlan.jobPost} maxLength={12_000} onChange={(event) => setSkillPlanField("jobPost", event.target.value)} placeholder="Paste the job post here…" />
          </Field>
          <Field label="Your skills" htmlFor="cp-skill-mine" hint="Separate skills with commas or spaces. Example: Excel, Python, customer service, writing">
            <Textarea id="cp-skill-mine" value={state.skillPlan.skills} maxLength={4000} onChange={(event) => setSkillPlanField("skills", event.target.value)} placeholder="Excel, Python, customer service, writing…" />
          </Field>
        </div>
        {state.skillPlan.jobPost.trim() && (
          <div className="mt-4 rounded-2xl border border-line bg-paper/60 p-4">
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted">Missing skills from the post</p>
            {skillAnalysis.missing.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{skillAnalysis.keywords.length === 0 ? "The post is too short to find skills yet." : "No missing keywords found. Nice match."}</p>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {skillAnalysis.missing.slice(0, 20).map((skill) => (
                    <button key={skill} type="button" className="inline-flex items-center gap-1 rounded-full border border-lemon/70 bg-lemon/30 px-2.5 py-1 text-[11px] font-bold text-ink transition hover:border-primary" onClick={() => setD({ actionSkill: skill })} title="Use this skill in the action form">
                      {skill} <Plus className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-muted">Tap a skill to put it in the action form below. Only plan skills that fit your goals.</p>
              </>
            )}
          </div>
        )}
        <div className="mt-4 rounded-2xl border border-line p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-ink">Your learning actions</p>
            <Pill tone={skillPlanProgress.percent === 100 && skillPlanProgress.total > 0 ? "success" : "default"}>{skillPlanProgress.done} of {skillPlanProgress.total} done</Pill>
          </div>
          {skillPlanProgress.total > 0 && <ProgressBar className="mt-2" value={skillPlanProgress.percent} tone="success" label="Skill plan progress" />}
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Skill" htmlFor="cp-action-skill">
              <Input id="cp-action-skill" value={draft.actionSkill} maxLength={80} onChange={(event) => setD({ actionSkill: event.target.value })} placeholder="e.g. data analysis" />
            </Field>
            <Field label="Type" htmlFor="cp-action-type">
              <Select id="cp-action-type" value={draft.actionType} onChange={(event) => setD({ actionType: event.target.value as SkillActionType })}>
                {SKILL_ACTION_TYPES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="What will you do?" htmlFor="cp-action-task" optional>
              <Input id="cp-action-task" value={draft.actionTask} maxLength={240} onChange={(event) => setD({ actionTask: event.target.value })} placeholder="e.g. Finish Excel module 2" />
            </Field>
            <Field label="Target date" htmlFor="cp-action-due" optional>
              <Input id="cp-action-due" type="date" value={draft.actionDue} onChange={(event) => setD({ actionDue: event.target.value })} />
            </Field>
          </div>
          <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addSkillAction}>Add learning action</Button>
          {state.skillPlan.actions.length > 0 && (
            <ul className="mt-3 space-y-2">
              {state.skillPlan.actions.map((action) => (
                <li key={action.id} className="flex items-start gap-3 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                  <Checkbox aria-label={`Mark ${action.skill} action done`} checked={action.done} onChange={() => toggleSkillAction(action.id)} label={<span className={cn("text-sm font-semibold", action.done && "text-muted line-through")}>{action.skill}</span>} className="min-w-0 flex-1" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-muted">{SKILL_ACTION_TYPES.find((option) => option.value === action.type)?.label}{action.task ? ` · ${action.task}` : ""}{action.due ? ` · by ${formatDate(`${action.due}T12:00:00`, DATE_SHORT)}` : ""}</p>
                  </div>
                  <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete action for ${action.skill}`} onClick={() => removeSkillAction(action.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-bold text-ink">Class project portfolio</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">List class projects, papers, and research. Copy a plain-text summary or print this page. A personal website is not included.</p>
          </div>
          <Pill tone="default">{state.projects.length} project{state.projects.length === 1 ? "" : "s"}</Pill>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Project title" htmlFor="cp-proj-title">
            <Input id="cp-proj-title" value={draft.projectTitle} maxLength={160} onChange={(event) => setD({ projectTitle: event.target.value })} placeholder="e.g. Campus water study" />
          </Field>
          <Field label="Course" htmlFor="cp-proj-course" optional>
            <Input id="cp-proj-course" value={draft.projectCourse} maxLength={160} onChange={(event) => setD({ projectCourse: event.target.value })} placeholder="e.g. ENVS 210" />
          </Field>
          <Field label="Kind" htmlFor="cp-proj-kind">
            <Select id="cp-proj-kind" value={draft.projectKind} onChange={(event) => setD({ projectKind: event.target.value as PortfolioKind })}>
              {PORTFOLIO_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
            </Select>
          </Field>
          <Field label="Dates" htmlFor="cp-proj-dates" optional>
            <Input id="cp-proj-dates" value={draft.projectDates} maxLength={80} onChange={(event) => setD({ projectDates: event.target.value })} placeholder="e.g. Spring 2026" />
          </Field>
          <Field label="Skills" htmlFor="cp-proj-skills" optional>
            <Input id="cp-proj-skills" value={draft.projectSkills} maxLength={400} onChange={(event) => setD({ projectSkills: event.target.value })} placeholder="Comma-separated: Excel, interviews" />
          </Field>
          <Field label="Link" htmlFor="cp-proj-link" optional>
            <Input id="cp-proj-link" value={draft.projectLink} maxLength={500} onChange={(event) => setD({ projectLink: event.target.value })} placeholder="https://…" />
          </Field>
        </div>
        <Field label="Description" htmlFor="cp-proj-description" optional className="mt-3">
          <Textarea id="cp-proj-description" value={draft.projectDescription} maxLength={1200} onChange={(event) => setD({ projectDescription: event.target.value })} placeholder="What you did, what tool you used, and what you found." />
        </Field>
        <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addProject}>Add project</Button>

        {state.projects.length > 0 && (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {allSkills.length > 0 && (
                <>
                  <label htmlFor="cp-proj-filter" className="text-xs font-semibold text-muted">Filter by skill</label>
                  <Select id="cp-proj-filter" value={skillFilter} onChange={(event) => setSkillFilter(event.target.value)} className="!w-auto !py-1.5 !text-xs">
                    <option value="all">All projects</option>
                    {allSkills.map((skill) => <option key={skill} value={skill}>{skill}</option>)}
                  </Select>
                </>
              )}
              <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copy(formatPortfolioText(`${studentName || "My"} class project portfolio`, filteredProjects), "Portfolio summary copied.")}>Copy summary</Button>
              <Button size="sm" variant="secondary" icon={<Printer className="h-3.5 w-3.5" />} onClick={() => window.print()}>Print</Button>
            </div>
            <ul className="mt-3 space-y-3">
              {filteredProjects.map((project) => {
                const link = safeUrl(project.link);
                return (
                  <li key={project.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-ink">{project.title}</p>
                        <p className="mt-0.5 text-xs text-muted">
                          {PORTFOLIO_KINDS.find((kind) => kind.value === project.kind)?.label}
                          {project.course ? ` · ${project.course}` : ""}{project.dates ? ` · ${project.dates}` : ""}
                        </p>
                      </div>
                      <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete project ${project.title}`} onClick={() => removeProject(project.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {project.description && <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted">{project.description}</p>}
                    {project.skills.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{project.skills.map((skill) => <Pill key={skill}>{skill}</Pill>)}</div>}
                    {link && <a href={link} target="_blank" rel="noreferrer" className="link mt-2 inline-block text-xs">Open project link</a>}
                  </li>
                );
              })}
              {filteredProjects.length === 0 && <li className="text-sm text-muted">No projects use this skill yet.</li>}
            </ul>
          </>
        )}
      </Card>
    </div>
  );

  const renderInterview = () => (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="text-[15px] font-bold text-ink">Voice mock interview with feedback</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">Pick a track, read the question, and answer out loud or by typing. The local score looks for a clear example with a result. Ask AI for a second opinion if you want one.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Role you are practicing for" htmlFor="cp-int-role">
            <Input id="cp-int-role" value={state.interview.role} maxLength={120} onChange={(event) => patchInterview({ role: event.target.value.slice(0, 120) })} placeholder="e.g. Lab assistant" />
          </Field>
          <Field label="Question track" htmlFor="cp-int-track">
            <Select
              id="cp-int-track"
              value={state.interview.track}
              onChange={(event) => {
                const nextTrack = event.target.value as InterviewTrack;
                setQuestionStep(0);
                patchInterview({ track: nextTrack, question: "", answer: "", score: null, strengths: [], improvements: [], aiReply: "" });
              }}
            >
              {INTERVIEW_TRACKS.map((track) => <option key={track} value={track}>{INTERVIEW_TRACK_LABELS[track]} ({INTERVIEW_QUESTIONS[track].length} questions)</option>)}
            </Select>
          </Field>
        </div>
        {!state.interview.question ? (
          <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 p-4">
            <p className="text-sm text-muted">No question is open yet. Start with one from the {INTERVIEW_TRACK_LABELS[state.interview.track].toLowerCase()} set.</p>
            <Button className="mt-3" size="sm" icon={<MessageSquare className="h-3.5 w-3.5" />} onClick={startQuestion}>Start with a question</Button>
          </div>
        ) : (
          <div className="mt-4">
            <div className="rounded-2xl border border-primary/20 bg-primary/[0.05] p-4">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Interview question</p>
              <p className="mt-1 text-[15px] font-bold leading-snug text-ink">{state.interview.question}</p>
            </div>
            <Field label="Your answer" htmlFor="cp-int-answer" className="mt-3" hint="Use a real example. Say what happened, what you did, and how it ended.">
              <Textarea
                id="cp-int-answer"
                className="min-h-[140px]"
                value={state.interview.answer}
                maxLength={6000}
                onChange={(event) => patchInterview({ answer: event.target.value, aiReply: "" })}
                placeholder="Speak or type your answer here…"
              />
            </Field>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon={listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                onClick={toggleDictation}
                aria-pressed={listening}
              >
                {listening ? "Stop dictating" : "Dictate answer"}
              </Button>
              <Button size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={scoreInterview}>Score my answer</Button>
              <Button size="sm" variant="secondary" icon={<Sparkles className="h-3.5 w-3.5" />} loading={busy === "interview"} disabled={busy !== ""} onClick={() => void askInterviewAi()}>Ask AI for feedback</Button>
              <Button size="sm" variant="ghost" onClick={startQuestion}>Next question</Button>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">Voice dictation uses your browser’s speech recognition (for example Chrome or Edge). If it is not available, type your answer. Dictation may stop after a pause; tap Dictate again to continue.</p>
            {listening && <InlineNotice tone="info" className="mt-2">Listening… speak your answer. Tap Stop dictating when you finish.</InlineNotice>}
            {state.interview.score !== null && (
              <div className="mt-4 rounded-2xl border border-line bg-paper/60 p-4" role="status" aria-live="polite">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-ink">Practice score</p>
                  <Pill tone={state.interview.score >= 75 ? "success" : state.interview.score >= 50 ? "lemon" : "danger"}>{state.interview.score}/100</Pill>
                </div>
                {state.interview.strengths.length > 0 && (
                  <div className="mt-2">
                    <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">What worked</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-ink">{state.interview.strengths.map((item) => <li key={item}>{item}</li>)}</ul>
                  </div>
                )}
                {state.interview.improvements.length > 0 && (
                  <div className="mt-2">
                    <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">What to improve</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-ink">{state.interview.improvements.map((item) => <li key={item}>{item}</li>)}</ul>
                  </div>
                )}
                <p className="mt-2 text-[10px] text-faint">This is a practice rubric based on length, action verbs, numbers, and structure. It is not a hiring decision.</p>
              </div>
            )}
            {state.interview.aiReply && (
              <div className="mt-3 rounded-2xl border border-primary/20 bg-primary/[0.04] p-4">
                <p className="text-sm font-bold text-ink">AI coach feedback</p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink">{state.interview.aiReply}</p>
                {state.interview.aiMock && <p className="mt-1 text-[11px] text-muted">Mock AI wrote this sample feedback. Use only the parts that fit your real example.</p>}
              </div>
            )}
          </div>
        )}
        {state.interview.history.length > 0 && (
          <div className="mt-5">
            <SectionTitle
              title="Practice history"
              description="Saved after each local score. Open the list to compare your scores."
              action={<Button size="sm" variant="ghost" onClick={clearHistory}>Clear history</Button>}
            />
            <ul className="space-y-2">
              {state.interview.history.map((item) => (
                <li key={item.id} className="flex items-start gap-3 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{item.question}</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {INTERVIEW_TRACK_LABELS[item.track]}{item.role ? ` · ${item.role}` : ""} · {item.at ? formatDate(item.at) : "Today"}
                    </p>
                  </div>
                  <Pill tone={item.score >= 75 ? "success" : item.score >= 50 ? "lemon" : "danger"}>{item.score}/100</Pill>
                  <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete practice answer for ${item.question}`} onClick={() => removeHistoryItem(item.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="text-[15px] font-bold text-ink">Job offer comparison</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">Add each offer. Blue Book adds first-year pay, adjusts for local cost, and scores growth and remote days with the weights you set.</p>
        <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-3.5">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted">Your weights (0 to 100)</p>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(Object.keys(WEIGHT_LABELS) as (keyof OfferWeights)[]).map((key) => (
              <Field key={key} label={WEIGHT_LABELS[key]} htmlFor={`cp-weight-${key}`}>
                <Input id={`cp-weight-${key}`} type="number" min={0} max={100} step={5} inputMode="numeric" value={state.offerWeights[key]} onChange={(event) => setWeight(key, event.target.value)} />
              </Field>
            ))}
          </div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Company" htmlFor="cp-offer-company">
            <Input id="cp-offer-company" value={draft.offerCompany} maxLength={120} onChange={(event) => setD({ offerCompany: event.target.value })} placeholder="e.g. North Labs" />
          </Field>
          <Field label="Role" htmlFor="cp-offer-role">
            <Input id="cp-offer-role" value={draft.offerRole} maxLength={120} onChange={(event) => setD({ offerRole: event.target.value })} placeholder="e.g. Junior analyst" />
          </Field>
          <Field label="Base salary (USD per year)" htmlFor="cp-offer-base">
            <Input id="cp-offer-base" type="number" min={0} step={500} inputMode="decimal" value={draft.offerBase} onChange={(event) => setD({ offerBase: event.target.value })} placeholder="e.g. 55000" />
          </Field>
          <Field label="Signing bonus (USD)" htmlFor="cp-offer-signing" optional>
            <Input id="cp-offer-signing" type="number" min={0} step={100} inputMode="decimal" value={draft.offerSigning} onChange={(event) => setD({ offerSigning: event.target.value })} placeholder="0" />
          </Field>
          <Field label="Relocation help (USD)" htmlFor="cp-offer-relocation" optional>
            <Input id="cp-offer-relocation" type="number" min={0} step={100} inputMode="decimal" value={draft.offerRelocation} onChange={(event) => setD({ offerRelocation: event.target.value })} placeholder="0" />
          </Field>
          <Field label="Yearly bonus (USD)" htmlFor="cp-offer-bonus" optional>
            <Input id="cp-offer-bonus" type="number" min={0} step={100} inputMode="decimal" value={draft.offerBonus} onChange={(event) => setD({ offerBonus: event.target.value })} placeholder="0" />
          </Field>
          <Field label="Local cost index" htmlFor="cp-offer-cost" hint="100 = average U.S. city. A higher number means a higher cost of living.">
            <Input id="cp-offer-cost" type="number" min={50} max={300} step={1} inputMode="numeric" value={draft.offerCostIndex} onChange={(event) => setD({ offerCostIndex: event.target.value })} />
          </Field>
          <Field label="Remote days per week" htmlFor="cp-offer-remote">
            <Input id="cp-offer-remote" type="number" min={0} max={5} step={1} inputMode="numeric" value={draft.offerRemoteDays} onChange={(event) => setD({ offerRemoteDays: event.target.value })} />
          </Field>
          <Field label="Growth rating (1 to 5)" htmlFor="cp-offer-growth" hint="Your own read on learning and promotion.">
            <Select id="cp-offer-growth" value={draft.offerGrowth} onChange={(event) => setD({ offerGrowth: event.target.value })}>
              {[1, 2, 3, 4, 5].map((value) => <option key={value} value={String(value)}>{value}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Benefits notes" htmlFor="cp-offer-benefits" optional className="mt-3">
          <Input id="cp-offer-benefits" value={draft.offerBenefits} maxLength={500} onChange={(event) => setD({ offerBenefits: event.target.value })} placeholder="Health cover, tuition help, commute, time off…" />
        </Field>
        <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addOffer}>Add offer</Button>

        {comparisons.length > 0 && (
          <div className="mt-4 space-y-3">
            {comparisons.map((offer) => (
              <div key={offer.id} className={cn("rounded-2xl border p-4", offer.isBest ? "border-success/40 bg-success/[0.05]" : "border-line bg-paper/40")}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-ink">{offer.role || "Role not set"}{offer.company ? ` · ${offer.company}` : ""}</p>
                    <p className="mt-0.5 text-xs text-muted">Rank {offer.rank} · ${offer.totalComp.toLocaleString("en-US")} first-year total · ${offer.adjustedComp.toLocaleString("en-US")} after local cost</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {offer.isBest && <Pill tone="success">Best fit for your weights</Pill>}
                    <Pill tone={offer.score >= 80 ? "success" : offer.score >= 55 ? "lemon" : "default"}>{offer.score}</Pill>
                    <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete offer from ${offer.company || offer.role}`} onClick={() => removeOffer(offer.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <ProgressBar className="mt-2" value={offer.score} tone={offer.isBest ? "success" : "primary"} label={`Offer score for ${offer.company || offer.role}`} />
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  Base ${offer.baseSalary.toLocaleString("en-US")}{offer.signingBonus > 0 ? ` · signing $${offer.signingBonus.toLocaleString("en-US")}` : ""}{offer.relocation > 0 ? ` · relocation $${offer.relocation.toLocaleString("en-US")}` : ""}{offer.annualBonus > 0 ? ` · yearly bonus $${offer.annualBonus.toLocaleString("en-US")}` : ""} · cost index {offer.costIndex} · {offer.remoteDays} remote day{offer.remoteDays === 1 ? "" : "s"}/week · growth {offer.growth}/5
                </p>
                {offer.benefitsNotes && <p className="mt-1 text-xs text-muted">Benefits: {offer.benefitsNotes}</p>}
              </div>
            ))}
            <p className="text-[11px] leading-relaxed text-muted">Estimates only. The score compares the offers you entered with your weights. It is not financial advice. Check taxes, benefits, and contract terms before you decide.</p>
          </div>
        )}
      </Card>
    </div>
  );

  const renderGrad = () => (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="text-[15px] font-bold text-ink">Grad school checklist with deadlines</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">Add each program. Tick the materials as you finish them, and keep the deadline in view.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="School" htmlFor="cp-grad-school">
            <Input id="cp-grad-school" value={draft.gradSchool} maxLength={160} onChange={(event) => setD({ gradSchool: event.target.value })} placeholder="e.g. State University" />
          </Field>
          <Field label="Program" htmlFor="cp-grad-program">
            <Input id="cp-grad-program" value={draft.gradProgram} maxLength={160} onChange={(event) => setD({ gradProgram: event.target.value })} placeholder="e.g. M.S. Public Health" />
          </Field>
          <Field label="Deadline" htmlFor="cp-grad-deadline">
            <Input id="cp-grad-deadline" type="date" value={draft.gradDeadline} onChange={(event) => setD({ gradDeadline: event.target.value })} />
          </Field>
          <Field label="Notes" htmlFor="cp-grad-notes" optional>
            <Input id="cp-grad-notes" value={draft.gradNotes} maxLength={600} onChange={(event) => setD({ gradNotes: event.target.value })} placeholder="Fee code, portal login, contact…" />
          </Field>
        </div>
        <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addGradProgram}>Add program</Button>
        {state.gradPrograms.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No programs yet. Add one above to build your checklist.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {state.gradPrograms.map((program) => {
              const progress = gradProgress(program.materials, program.deadline, todayKey);
              const pill = deadlinePill(program.deadline, todayKey);
              return (
                <li key={program.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink">{program.program || "Program not set"}{program.school ? ` · ${program.school}` : ""}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        {progress.done} of {progress.total} materials done{progress.next ? ` · next: ${progress.next}` : " · all done"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {pill && <Pill tone={pill.tone}>{pill.text}</Pill>}
                      <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete program ${program.program || program.school}`} onClick={() => removeGradProgram(program.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <ProgressBar className="mt-2" value={progress.percent} tone={progress.percent === 100 ? "success" : "primary"} label={`${program.program || program.school} checklist progress`} />
                  {program.deadline && <p className="mt-1 text-[11px] text-muted">Deadline: {formatDate(`${program.deadline}T12:00:00`, DATE_LONG)}</p>}
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {GRAD_MATERIALS.map((material) => (
                      <Checkbox key={material.key} id={`cp-grad-${program.id}-${material.key}`} label={material.label} checked={Boolean(program.materials[material.key])} onChange={() => toggleGradMaterial(program.id, material.key)} />
                    ))}
                  </div>
                  {program.notes && <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted">{program.notes}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="text-[15px] font-bold text-ink">Recommendation letter helper</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">Keep your recommenders, a short brag sheet, and ready-to-copy request and reminder emails. Blue Book does not send email for you.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Recommender name" htmlFor="cp-rec-name">
            <Input id="cp-rec-name" value={draft.recName} maxLength={120} onChange={(event) => setD({ recName: event.target.value })} placeholder="e.g. Dr. Rivera" />
          </Field>
          <Field label="Title or department" htmlFor="cp-rec-title" optional>
            <Input id="cp-rec-title" value={draft.recTitle} maxLength={120} onChange={(event) => setD({ recTitle: event.target.value })} placeholder="e.g. Biology professor" />
          </Field>
          <Field label="Email" htmlFor="cp-rec-email" optional>
            <Input id="cp-rec-email" type="email" value={draft.recEmail} maxLength={200} onChange={(event) => setD({ recEmail: event.target.value })} placeholder="name@school.edu" />
          </Field>
          <Field label="Class or role they know you from" htmlFor="cp-rec-role" optional>
            <Input id="cp-rec-role" value={draft.recRole} maxLength={160} onChange={(event) => setD({ recRole: event.target.value })} placeholder="e.g. BIO 201 lab, Fall 2025" />
          </Field>
          <Field label="Letter deadline" htmlFor="cp-rec-deadline" optional>
            <Input id="cp-rec-deadline" type="date" value={draft.recDeadline} onChange={(event) => setD({ recDeadline: event.target.value })} />
          </Field>
          <Field label="Program or goal" htmlFor="cp-rec-program" optional>
            <Input id="cp-rec-program" value={draft.recProgramName} maxLength={160} onChange={(event) => setD({ recProgramName: event.target.value })} placeholder="e.g. the summer research program" />
          </Field>
        </div>
        <Field label="Brag sheet highlights (one per line)" htmlFor="cp-rec-highlights" optional className="mt-3" hint="Add real moments: a strong paper, a lab skill, how you helped a team, or your grade and effort.">
          <Textarea id="cp-rec-highlights" value={draft.recHighlights} maxLength={2000} onChange={(event) => setD({ recHighlights: event.target.value })} placeholder={"Earned an A on the final lab report\nRan the group's data analysis\nAsked thoughtful questions in office hours"} />
        </Field>
        <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addRecommender}>Add recommender</Button>
        {state.recommenders.length > 0 && (
          <ul className="mt-4 space-y-3">
            {state.recommenders.map((person) => {
              const input = {
                recommender: person.name, studentName, courseOrRole: person.courseOrRole || "[class or role]", deadline: person.deadline ? formatDate(`${person.deadline}T12:00:00`, DATE_LONG) : "[deadline]",
                highlights: person.highlights, program: person.programName,
              };
              return (
                <li key={person.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink">{person.name}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        {[person.title, person.email].filter(Boolean).join(" · ") || "No title or email yet"}
                        {person.courseOrRole ? ` · ${person.courseOrRole}` : ""}
                      </p>
                    </div>
                    <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete recommender ${person.name}`} onClick={() => removeRecommender(person.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {person.highlights.length > 0 && (
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs leading-relaxed text-muted">
                      {person.highlights.map((highlight) => <li key={highlight}>{highlight}</li>)}
                    </ul>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copy(buildRecommendationRequestEmail(input).body, "Request email copied.")}>Copy request email</Button>
                    <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copy(buildRecommendationReminderEmail(input).body, "Reminder email copied.")}>Copy reminder</Button>
                    <Checkbox id={`cp-rec-req-${person.id}`} label="Requested" checked={person.requested} onChange={() => patchRecommender(person.id, { requested: !person.requested })} />
                    <Checkbox id={`cp-rec-thx-${person.id}`} label="Thank-you sent" checked={person.thanked} onChange={() => patchRecommender(person.id, { thanked: !person.thanked })} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="text-[15px] font-bold text-ink">Alumni outreach</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">Save alumni contacts, pick the questions you want to ask, and copy an outreach email. Blue Book does not send messages for you.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Name" htmlFor="cp-alum-name">
            <Input id="cp-alum-name" value={draft.alumniName} maxLength={120} onChange={(event) => setD({ alumniName: event.target.value })} placeholder="e.g. Jordan Lee" />
          </Field>
          <Field label="Company or org" htmlFor="cp-alum-company" optional>
            <Input id="cp-alum-company" value={draft.alumniCompany} maxLength={160} onChange={(event) => setD({ alumniCompany: event.target.value })} placeholder="e.g. City Health" />
          </Field>
          <Field label="Role" htmlFor="cp-alum-role" optional>
            <Input id="cp-alum-role" value={draft.alumniRole} maxLength={160} onChange={(event) => setD({ alumniRole: event.target.value })} placeholder="e.g. Program coordinator" />
          </Field>
          <Field label="Program or major" htmlFor="cp-alum-program" optional>
            <Input id="cp-alum-program" value={draft.alumniProgram} maxLength={160} onChange={(event) => setD({ alumniProgram: event.target.value })} placeholder="e.g. Public health" />
          </Field>
          <Field label="Email" htmlFor="cp-alum-email" optional>
            <Input id="cp-alum-email" type="email" value={draft.alumniEmail} maxLength={200} onChange={(event) => setD({ alumniEmail: event.target.value })} placeholder="name@work.org" />
          </Field>
        </div>
        <div className="mt-3">
          <p className="label">Questions to include in the email</p>
          <div className="mt-1 grid gap-2 sm:grid-cols-2">
            {ALUMNI_QUESTIONS.map((question) => (
              <Checkbox key={question.id} id={`cp-alum-q-${question.id}`} label={question.text} checked={alumniQuestionIds.includes(question.id)} onChange={() => toggleAlumniQuestion(question.id)} />
            ))}
          </div>
        </div>
        <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addAlumni}>Add alumni contact</Button>
        {state.alumni.length > 0 && (
          <ul className="mt-4 space-y-3">
            {state.alumni.map((person) => {
              const selectedQuestions = ALUMNI_QUESTIONS.filter((question) => alumniQuestionIds.includes(question.id)).map((question) => question.text);
              return (
                <li key={person.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink">{person.name}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        {[person.role, person.company].filter(Boolean).join(" · ") || "No role yet"}{person.program ? ` · ${person.program}` : ""}{person.email ? ` · ${person.email}` : ""}
                      </p>
                    </div>
                    <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete alumni contact ${person.name}`} onClick={() => removeAlumni(person.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Select
                      aria-label={`Outreach status for ${person.name}`}
                      value={person.status}
                      onChange={(event) => patchAlumni(person.id, { status: event.target.value as AlumniContact["status"] })}
                      className="!w-auto !py-1.5 !text-xs"
                    >
                      {ALUMNI_STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                    </Select>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Copy className="h-3.5 w-3.5" />}
                      onClick={() => copy(buildAlumniEmail({ name: person.name, company: person.company, role: person.role, program: person.program, studentName, questions: selectedQuestions }).body, "Outreach email copied. Fill in your school and contact details before you send it.")}
                    >
                      Copy outreach email
                    </Button>
                  </div>
                  <Field label="Notes" htmlFor={`cp-alum-notes-${person.id}`} optional className="mt-2">
                    <Textarea id={`cp-alum-notes-${person.id}`} className="min-h-[64px]" value={person.notes} maxLength={600} onChange={(event) => patchAlumni(person.id, { notes: event.target.value.slice(0, 600) })} placeholder="What you talked about, advice, or a follow-up date." />
                  </Field>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );

  const renderLog = () => (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="text-[15px] font-bold text-ink">Part-time job schedule check</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">Add your work shifts. Blue Book compares them with your class timetable from the schedule builder.</p>
        {coursesApi.loading && !coursesApi.data ? (
          <p className="mt-3 text-sm text-muted">Loading your classes…</p>
        ) : classes.length === 0 ? (
          <InlineNotice tone="info" className="mt-3">
            No classes with meeting times were found. Add your classes in the <Link to="/schedule" className="link font-semibold">schedule builder</Link>, then come back. You can still add shifts now.
          </InlineNotice>
        ) : (
          <p className="mt-3 text-xs text-muted">Checking against {classes.length} class{classes.length === 1 ? "" : "es"} from your timetable. Times use your local clock.</p>
        )}
        {coursesApi.error && <p className="mt-2 text-xs text-danger">Could not load your classes: {coursesApi.error}</p>}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Shift name" htmlFor="cp-shift-title">
            <Input id="cp-shift-title" value={draft.shiftTitle} maxLength={120} onChange={(event) => setD({ shiftTitle: event.target.value })} placeholder="e.g. Dining hall shift" />
          </Field>
          <Field label="Day" htmlFor="cp-shift-day">
            <Select id="cp-shift-day" value={draft.shiftDay} onChange={(event) => setD({ shiftDay: event.target.value })}>
              {DAY_NAMES.map((name, index) => <option key={name} value={String(index)}>{name}</option>)}
            </Select>
          </Field>
          <Field label="Start time" htmlFor="cp-shift-start">
            <Input id="cp-shift-start" type="time" value={draft.shiftStart} onChange={(event) => setD({ shiftStart: event.target.value })} />
          </Field>
          <Field label="End time" htmlFor="cp-shift-end">
            <Input id="cp-shift-end" type="time" value={draft.shiftEnd} onChange={(event) => setD({ shiftEnd: event.target.value })} />
          </Field>
        </div>
        <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addShift}>Add shift</Button>

        {state.shifts.length > 0 && (
          <>
            {conflicts.length > 0 && (
              <InlineNotice tone="danger" className="mt-4">
                <strong className="font-semibold">{conflicts.length} class conflict{conflicts.length === 1 ? "" : "s"} found.</strong> These shifts overlap a class:
                <ul className="mt-1.5 list-disc space-y-1 pl-5">
                  {conflicts.map((conflict) => (
                    <li key={`${conflict.shiftId}-${conflict.classId}-${conflict.startMin}`}>
                      {DAY_NAMES[conflict.day]} {minutesToTimeLabel(conflict.startMin)}–{minutesToTimeLabel(conflict.endMin)}: “{conflict.shiftTitle}” overlaps {conflict.className} ({conflict.minutes} min).
                    </li>
                  ))}
                </ul>
              </InlineNotice>
            )}
            {tightGaps.length > 0 && (
              <InlineNotice tone="warning" className="mt-3">
                <strong className="font-semibold">Short gaps between class and work:</strong>
                <ul className="mt-1.5 list-disc space-y-1 pl-5">
                  {tightGaps.map((gap) => (
                    <li key={`${gap.shiftId}-${gap.classId}-${gap.before}-${gap.gapMinutes}`}>
                      {DAY_NAMES[gap.day]}: only {gap.gapMinutes} min between {gap.before === "class-first" ? `${gap.className} and “${gap.shiftTitle}”` : `“${gap.shiftTitle}” and ${gap.className}`}.
                    </li>
                  ))}
                </ul>
              </InlineNotice>
            )}
            {conflicts.length === 0 && tightGaps.length === 0 && classes.length > 0 && (
              <InlineNotice tone="success" className="mt-4">No class conflicts or tight gaps found for these shifts.</InlineNotice>
            )}
            {state.shifts.length > 0 && classes.length === 0 && (
              <p className="mt-3 text-xs text-muted">Shifts are saved. Add classes to see conflict checks.</p>
            )}
            <ul className="mt-4 space-y-2">
              {state.shifts.map((shift) => {
                const startMin = parseTimeToMinutes(shift.start);
                const endMin = parseTimeToMinutes(shift.end);
                return (
                  <li key={shift.id} className="flex items-center gap-3 rounded-xl border border-line bg-paper/40 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{shift.title}</p>
                      <p className="text-xs text-muted">{DAY_NAMES[shift.day]} · {minutesToTimeLabel(startMin)}–{minutesToTimeLabel(endMin)} · {Math.max(0, Math.round(((endMin - startMin + 1440) % 1440) / 6) / 10)} hr</p>
                    </div>
                    <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete shift ${shift.title}`} onClick={() => removeShift(shift.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">Checks use the times you enter. Keep 15 to 30 minutes for travel between campus and work. Overnight shifts are not supported.</p>
          </>
        )}
      </Card>

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-bold text-ink">Internship weekly log for course credit</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Log each week’s hours, tasks, learning goal, and reflection. Copy the full log for a supervisor sign-off or credit packet.</p>
          </div>
          <Pill tone="primary">{internHours} hour{internHours === 1 ? "" : "s"}</Pill>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Week" htmlFor="cp-log-week">
            <Input id="cp-log-week" value={draft.logWeek} maxLength={20} onChange={(event) => setD({ logWeek: event.target.value })} placeholder="e.g. 3" />
          </Field>
          <Field label="Dates" htmlFor="cp-log-dates" optional>
            <Input id="cp-log-dates" value={draft.logDates} maxLength={80} onChange={(event) => setD({ logDates: event.target.value })} placeholder="e.g. Feb 10–14" />
          </Field>
          <Field label="Hours" htmlFor="cp-log-hours">
            <Input id="cp-log-hours" type="number" min={0} max={168} step={0.5} inputMode="decimal" value={draft.logHours} onChange={(event) => setD({ logHours: event.target.value })} placeholder="e.g. 12" />
          </Field>
          <Field label="Supervisor" htmlFor="cp-log-supervisor" optional>
            <Input id="cp-log-supervisor" value={draft.logSupervisor} maxLength={120} onChange={(event) => setD({ logSupervisor: event.target.value })} placeholder="e.g. A. Patel" />
          </Field>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Learning goal" htmlFor="cp-log-goal" optional>
            <Input id="cp-log-goal" value={draft.logGoal} maxLength={500} onChange={(event) => setD({ logGoal: event.target.value })} placeholder="e.g. Learn intake interviews" />
          </Field>
          <Field label="Tasks" htmlFor="cp-log-tasks" optional>
            <Input id="cp-log-tasks" value={draft.logTasks} maxLength={2000} onChange={(event) => setD({ logTasks: event.target.value })} placeholder="What you worked on this week" />
          </Field>
        </div>
        <Field label="Reflection" htmlFor="cp-log-reflection" optional className="mt-3">
          <Textarea id="cp-log-reflection" className="min-h-[72px]" value={draft.logReflection} maxLength={2000} onChange={(event) => setD({ logReflection: event.target.value })} placeholder="What you learned, what was hard, and what you want to try next." />
        </Field>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addLogEntry}>Add week</Button>
          <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} disabled={state.internLog.length === 0} onClick={() => copy(formatInternshipLog(state.internLog, "Internship", studentName), "Internship log copied.")}>Copy full log</Button>
        </div>
        {state.internLog.length > 0 && (
          <ul className="mt-4 space-y-3">
            {state.internLog.map((entry) => (
              <li key={entry.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-ink">Week {entry.week || "—"} · {entry.hours} hour{entry.hours === 1 ? "" : "s"}</p>
                    <p className="mt-0.5 text-xs text-muted">{[entry.dates, entry.supervisor].filter(Boolean).join(" · ") || "No dates or supervisor yet"}</p>
                  </div>
                  <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete log entry for week ${entry.week || "?"}`} onClick={() => removeLogEntry(entry.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {entry.goal && <p className="mt-2 text-xs leading-relaxed text-ink"><span className="font-semibold">Goal:</span> {entry.goal}</p>}
                {entry.tasks && <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted"><span className="font-semibold text-ink">Tasks:</span> {entry.tasks}</p>}
                {entry.reflection && <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted"><span className="font-semibold text-ink">Reflection:</span> {entry.reflection}</p>}
                <Checkbox className="mt-2" id={`cp-log-signed-${entry.id}`} label="Supervisor signed off this week" checked={entry.signedOff} onChange={() => toggleLogSigned(entry.id)} />
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[11px] leading-relaxed text-muted">Check your course’s credit rules. Your school or supervisor may need their own form or signatures.</p>
      </Card>
    </div>
  );

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Life"
        title="Career toolkit."
        description="Track applications, tailor your resume, practice interviews, compare offers, plan grad school, and check that work fits your classes."
        actions={<SaveStatus saving={saving} error={saveError} />}
      />
      <SaveErrorNotice message={saveError} className="mb-4" />
      <InlineNotice tone="mock" className="mb-4">
        These trackers are separate lists from the general <Link to="/career" className="link font-semibold">Career page</Link> (which has its own resume builder, mock interviews, applications, networking, portfolio, and grad-school tabs). Pick one place for each list so it stays current.
      </InlineNotice>
      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Career toolkit sections" />
      </div>
      {tab === "applications" && renderApplications()}
      {tab === "resume" && renderResume()}
      {tab === "interview" && renderInterview()}
      {tab === "grad" && renderGrad()}
      {tab === "log" && renderLog()}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <Link to="/career" className="link">Open general career tools (resume builder, networking, portfolio)</Link>
        <span>Everything here saves to your account when you are signed in.</span>
      </div>
    </div>
  );
}
