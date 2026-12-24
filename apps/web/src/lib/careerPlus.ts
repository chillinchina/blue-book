/* Pure helpers for the Career toolkit page. No DOM and no network here. */

import { dateKeyLocal, daysBetweenKeys } from "./collegeTools";

/* ----------------------------- Applications -------------------------- */

export type AppStatus = "saved" | "applied" | "interview" | "offer" | "rejected" | "withdrawn";

export const APP_STATUSES: { value: AppStatus; label: string }[] = [
  { value: "saved", label: "Saved" },
  { value: "applied", label: "Applied" },
  { value: "interview", label: "Interviewing" },
  { value: "offer", label: "Offer" },
  { value: "rejected", label: "Not selected" },
  { value: "withdrawn", label: "Withdrawn" },
];

export interface JobApplication {
  id: string;
  company: string;
  role: string;
  link: string;
  location: string;
  deadline: string;
  status: AppStatus;
  followUpAt: string;
  followUpDone: boolean;
  notes: string;
  createdAt: string;
}

/* ------------------------------- Keywords ---------------------------- */

const STOP_WORDS = new Set(
  (
    "a an the and or but if then than so because as of to in on at for with by from into over under about after before " +
    "between through during is are was were be been being am do does did done have has had will would can could should may " +
    "might must not no yes you your yours we our ours they their them he him his she her it its this that these those who " +
    "whom whose which what when where why how all any both each few more most other some such only own same too very just " +
    "also up out off per via etc including include includes required requirement requirements preferred ability able looking " +
    "seeking join team teams work working role position job candidate candidates experience years year strong excellent good " +
    "great new well using use used help helps make makes made within across while like related field degree skills skill " +
    "knowledge understanding familiarity plus bonus responsibilities qualifications minimum least one two three will you'll " +
    "day days week weeks month months time times people person student students college school program programs apply " +
    "application benefits salary opportunity opportunities company companies employer employers work-life equal"
  ).split(/\s+/),
);

const SKILL_PHRASES = [
  "customer service", "project management", "data analysis", "data entry", "microsoft office", "microsoft excel",
  "google workspace", "social media", "public speaking", "time management", "problem solving", "critical thinking",
  "team collaboration", "written communication", "verbal communication", "event planning", "budget management",
  "graphic design", "software development", "version control", "presentation skills", "research skills",
  "patient care", "lesson planning", "clinical experience", "laboratory experience", "financial analysis",
];

function normalizeWords(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim()} `;
}

/** Pull the most useful words and skill phrases from a job post. */
export function extractKeywords(text: string, limit = 24): string[] {
  const max = Math.max(1, Math.min(60, Math.floor(limit) || 24));
  const normalized = normalizeWords(text);
  const phraseHits = SKILL_PHRASES.filter((phrase) => normalized.includes(` ${phrase} `));
  const phraseWords = new Set(phraseHits.flatMap((phrase) => phrase.split(" ")));
  const counts = new Map<string, number>();
  for (const raw of text.toLowerCase().match(/[a-z][a-z0-9+#.-]*/g) ?? []) {
    const word = raw.replace(/[.-]+$/g, "");
    if (word.length < 3 || STOP_WORDS.has(word) || phraseWords.has(word) || /^\d+$/.test(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  const words = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([word]) => word);
  const out: string[] = [];
  for (const keyword of [...phraseHits, ...words]) {
    if (!out.includes(keyword)) out.push(keyword);
    if (out.length >= max) break;
  }
  return out;
}

function resumeHasKeyword(normalizedResume: string, keyword: string): boolean {
  return normalizedResume.includes(` ${keyword} `) || normalizedResume.includes(` ${keyword}s `);
}

export interface ResumeAnalysis {
  keywords: string[];
  matched: string[];
  missing: string[];
  matchPercent: number;
  suggestions: string[];
}

export function countWords(text: string): number {
  return (text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? []).length;
}

/** Compare a resume with a job post using local keyword matching. */
export function analyzeResume(resumeText: string, jobText: string): ResumeAnalysis {
  const keywords = extractKeywords(jobText);
  const normalizedResume = normalizeWords(resumeText);
  const matched: string[] = [];
  const missing: string[] = [];
  for (const keyword of keywords) {
    if (resumeHasKeyword(normalizedResume, keyword)) matched.push(keyword);
    else missing.push(keyword);
  }
  const matchPercent = keywords.length > 0 ? Math.round((matched.length / keywords.length) * 100) : 0;
  const suggestions: string[] = [];
  const cleanResume = resumeText.trim();
  if (cleanResume && !/\d/.test(cleanResume)) suggestions.push("Add real numbers where you can, such as hours, team size, or results.");
  if (cleanResume && countWords(cleanResume) < 80) suggestions.push("Add more real detail from your classes, jobs, or projects.");
  for (const keyword of missing.slice(0, 5)) {
    suggestions.push(`Add “${keyword}” only if you have real experience with it.`);
  }
  if (keywords.length === 0) suggestions.push("Paste a longer job post so there is something to compare.");
  else if (matchPercent >= 80) suggestions.push("Strong match. Keep your top bullets tied to the job post.");
  return { keywords, matched, missing, matchPercent, suggestions: suggestions.slice(0, 8) };
}

/* ------------------------------- Offers ------------------------------ */

export interface JobOffer {
  id: string;
  company: string;
  role: string;
  baseSalary: number;
  signingBonus: number;
  relocation: number;
  annualBonus: number;
  costIndex: number;
  remoteDays: number;
  benefitsNotes: string;
  growth: number;
}

export interface OfferWeights {
  pay: number;
  cost: number;
  growth: number;
  flexibility: number;
}

export const DEFAULT_OFFER_WEIGHTS: OfferWeights = { pay: 40, cost: 20, growth: 20, flexibility: 20 };

export interface OfferComparison extends JobOffer {
  totalComp: number;
  adjustedComp: number;
  score: number;
  rank: number;
  isBest: boolean;
}

/**
 * Compare offers with first-year pay, local buying power, growth, and remote days.
 * Weights are normalized, so any positive numbers work. Ties fall back to pay.
 */
export function compareOffers(offers: JobOffer[], weights: OfferWeights = DEFAULT_OFFER_WEIGHTS): OfferComparison[] {
  if (!Array.isArray(offers) || offers.length === 0) return [];
  const safeW = {
    pay: Math.max(0, Number(weights?.pay) || 0),
    cost: Math.max(0, Number(weights?.cost) || 0),
    growth: Math.max(0, Number(weights?.growth) || 0),
    flexibility: Math.max(0, Number(weights?.flexibility) || 0),
  };
  let weightSum = safeW.pay + safeW.cost + safeW.growth + safeW.flexibility;
  if (weightSum <= 0) {
    Object.assign(safeW, DEFAULT_OFFER_WEIGHTS);
    weightSum = DEFAULT_OFFER_WEIGHTS.pay + DEFAULT_OFFER_WEIGHTS.cost + DEFAULT_OFFER_WEIGHTS.growth + DEFAULT_OFFER_WEIGHTS.flexibility;
  }
  const rows = offers.map((offer) => {
    const base = Math.max(0, Number(offer.baseSalary) || 0);
    const signing = Math.max(0, Number(offer.signingBonus) || 0);
    const reloc = Math.max(0, Number(offer.relocation) || 0);
    const bonus = Math.max(0, Number(offer.annualBonus) || 0);
    const totalComp = base + signing + reloc + bonus;
    const costIndex = Math.min(300, Math.max(50, Number(offer.costIndex) || 100));
    const adjustedComp = totalComp / (costIndex / 100);
    const growth = Math.min(5, Math.max(0, Number(offer.growth) || 0));
    const remote = Math.min(5, Math.max(0, Number(offer.remoteDays) || 0));
    return { offer, totalComp, adjustedComp, growth, remote };
  });
  const maxTotal = Math.max(0, ...rows.map((row) => row.totalComp));
  const maxAdjusted = Math.max(0, ...rows.map((row) => row.adjustedComp));
  const scored = rows.map((row) => {
    const pay = maxTotal > 0 ? row.totalComp / maxTotal : 0;
    const cost = maxAdjusted > 0 ? row.adjustedComp / maxAdjusted : 0;
    const growth = row.growth / 5;
    const flex = row.remote / 5;
    const weighted = pay * safeW.pay + cost * safeW.cost + growth * safeW.growth + flex * safeW.flexibility;
    const score = Math.round((weighted / weightSum) * 1000) / 10;
    return { ...row.offer, totalComp: Math.round(row.totalComp), adjustedComp: Math.round(row.adjustedComp), score };
  });
  scored.sort((a, b) => b.score - a.score || b.adjustedComp - a.adjustedComp || b.totalComp - a.totalComp || a.company.localeCompare(b.company));
  return scored.map((row, index) => ({ ...row, rank: index + 1, isBest: index === 0 }));
}

/* --------------------------- Schedule checker ------------------------ */

export interface ClassSlot {
  id: string;
  name: string;
  code?: string;
  days: number[];
  startTime: string | null;
  endTime: string | null;
  location?: string;
}

export interface CourseApiRecord {
  id?: unknown;
  name?: unknown;
  code?: unknown;
  meetingDays?: unknown;
  days?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  location?: unknown;
}

/**
 * Convert course rows from GET /api/courses into schedule slots.
 * The API returns `meetingDays` (0 = Monday); older saved slots may use `days`.
 */
export function coursesFromApi(raw: unknown): ClassSlot[] {
  if (!Array.isArray(raw)) return [];
  const out: ClassSlot[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as CourseApiRecord;
    const id = String(row.id ?? "").trim();
    if (!id) continue;
    const daySource = Array.isArray(row.meetingDays) ? row.meetingDays : Array.isArray(row.days) ? row.days : [];
    const days = Array.from(new Set(daySource.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)));
    out.push({
      id,
      name: String(row.name ?? row.code ?? "Class").trim() || "Class",
      code: typeof row.code === "string" && row.code.trim() ? row.code.trim() : undefined,
      days,
      startTime: typeof row.startTime === "string" && row.startTime ? row.startTime : null,
      endTime: typeof row.endTime === "string" && row.endTime ? row.endTime : null,
      location: typeof row.location === "string" ? row.location : undefined,
    });
  }
  return out;
}

export interface WorkShift {
  id: string;
  title: string;
  day: number;
  start: string;
  end: string;
}

export interface ScheduleConflict {
  shiftId: string;
  shiftTitle: string;
  classId: string;
  className: string;
  day: number;
  startMin: number;
  endMin: number;
  minutes: number;
}

export interface TightGap {
  shiftId: string;
  shiftTitle: string;
  classId: string;
  className: string;
  day: number;
  gapMinutes: number;
  before: "class-first" | "shift-first";
}

/** Parse HH:MM (24-hour) into minutes after midnight. Returns null for bad input. */
export function parseClockMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function findScheduleConflicts(classes: ClassSlot[], shifts: WorkShift[]): ScheduleConflict[] {
  const out: ScheduleConflict[] = [];
  for (const shift of shifts) {
    const shiftStart = parseClockMinutes(shift.start);
    const shiftEnd = parseClockMinutes(shift.end);
    if (shiftStart === null || shiftEnd === null || shiftEnd <= shiftStart) continue;
    for (const cls of classes) {
      const classDays = Array.isArray(cls.days) ? cls.days : [];
      if (!classDays.includes(shift.day) || !cls.startTime || !cls.endTime) continue;
      const classStart = parseClockMinutes(cls.startTime);
      const classEnd = parseClockMinutes(cls.endTime);
      if (classStart === null || classEnd === null || classEnd <= classStart) continue;
      const overlap = Math.min(shiftEnd, classEnd) - Math.max(shiftStart, classStart);
      if (overlap > 0) {
        out.push({
          shiftId: shift.id, shiftTitle: shift.title, classId: cls.id, className: cls.name, day: shift.day,
          startMin: Math.max(shiftStart, classStart), endMin: Math.min(shiftEnd, classEnd), minutes: overlap,
        });
      }
    }
  }
  return out.sort((a, b) => a.day - b.day || a.startMin - b.startMin);
}

/** Find class-to-shift gaps shorter than `minGap` minutes on the same day. */
export function findTightGaps(classes: ClassSlot[], shifts: WorkShift[], minGap = 30): TightGap[] {
  const out: TightGap[] = [];
  const limit = Math.max(1, Number(minGap) || 30);
  for (const shift of shifts) {
    const shiftStart = parseClockMinutes(shift.start);
    const shiftEnd = parseClockMinutes(shift.end);
    if (shiftStart === null || shiftEnd === null || shiftEnd <= shiftStart) continue;
    for (const cls of classes) {
      const classDays = Array.isArray(cls.days) ? cls.days : [];
      if (!classDays.includes(shift.day) || !cls.startTime || !cls.endTime) continue;
      const classStart = parseClockMinutes(cls.startTime);
      const classEnd = parseClockMinutes(cls.endTime);
      if (classStart === null || classEnd === null || classEnd <= classStart) continue;
      let gap = 0;
      let before: TightGap["before"] | null = null;
      if (shiftStart >= classEnd) {
        gap = shiftStart - classEnd;
        before = "class-first";
      } else if (classStart >= shiftEnd) {
        gap = classStart - shiftEnd;
        before = "shift-first";
      }
      if (before && gap > 0 && gap < limit) {
        out.push({
          shiftId: shift.id, shiftTitle: shift.title, classId: cls.id, className: cls.name, day: shift.day,
          gapMinutes: gap, before,
        });
      }
    }
  }
  return out.sort((a, b) => a.day - b.day || a.gapMinutes - b.gapMinutes);
}

/* ------------------------------ Interviews --------------------------- */

export const INTERVIEW_TRACKS = ["behavioral", "internship", "general"] as const;
export type InterviewTrack = (typeof INTERVIEW_TRACKS)[number];

export const INTERVIEW_TRACK_LABELS: Record<InterviewTrack, string> = {
  behavioral: "Behavioral",
  internship: "Internship",
  general: "General",
};

export const INTERVIEW_QUESTIONS: Record<InterviewTrack, string[]> = {
  behavioral: [
    "Tell me about a time you worked in a team to finish something hard.",
    "Describe a time you made a mistake. What did you do next?",
    "Tell me about a time you had to manage several deadlines at once.",
    "Describe a time you helped someone learn something.",
    "Tell me about a goal you set and how you reached it.",
  ],
  internship: [
    "Why do you want this internship, and what do you want to learn?",
    "Tell me about a class project that shows your skills for this role.",
    "How would you handle a task when the instructions are not clear?",
    "Describe a time you got feedback and used it.",
    "What is one skill you want to build in this role?",
  ],
  general: [
    "Walk me through your resume and why you are a good fit.",
    "What are your strengths, with one real example?",
    "Where do you see yourself in two years?",
    "How do you stay organized during a busy week?",
    "What questions do you have for us?",
  ],
};

export function nextInterviewQuestion(track: InterviewTrack, index: number): string {
  const bank = INTERVIEW_QUESTIONS[track] ?? INTERVIEW_QUESTIONS.general;
  const safeIndex = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  return bank[safeIndex % bank.length];
}

export interface InterviewHistoryItem {
  id: string;
  role: string;
  track: InterviewTrack;
  question: string;
  answer: string;
  score: number;
  strengths: string[];
  improvements: string[];
  at: string;
}

export interface InterviewScore {
  score: number;
  wordCount: number;
  strengths: string[];
  improvements: string[];
}

const ACTION_VERBS = [
  "led", "built", "created", "organized", "managed", "helped", "solved", "designed", "wrote", "analyzed", "improved",
  "taught", "planned", "coordinated", "fixed", "researched", "presented", "started", "ran", "made", "supported",
  "trained", "checked", "tested", "coded", "volunteered", "learned", "worked",
];
const STRUCTURE_WORDS = ["because", "first", "then", "finally", "when", "after", "as a result", "my role", "so", "situation", "task", "action", "result"];
const RESULT_WORDS = ["result", "improved", "learned", "achieved", "reduced", "increased", "saved", "grew", "finished", "delivered", "outcome"];
const FILLER_WORDS = new Set(["um", "uh", "basically", "actually", "literally"]);

/** Local rubric for a mock interview answer. A practice aid, not a hiring score. */
export function scoreInterviewAnswer(answer: string): InterviewScore {
  const clean = String(answer ?? "").trim();
  const words = clean.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) ?? [];
  const wordCount = words.length;
  if (wordCount === 0) {
    return { score: 0, wordCount: 0, strengths: [], improvements: ["Add an answer with one real example."] };
  }
  const lower = ` ${clean.toLowerCase()} `;
  const hasNumbers = /\d/.test(clean);
  const hasAction = ACTION_VERBS.some((verb) => lower.includes(` ${verb} `));
  const hasStructure = STRUCTURE_WORDS.some((word) => lower.includes(` ${word} `));
  const hasResult = RESULT_WORDS.some((word) => lower.includes(` ${word} `));
  const fillerCount = words.filter((word) => FILLER_WORDS.has(word.toLowerCase())).length;

  let score = 25;
  if (wordCount >= 20) score += 10;
  if (wordCount >= 40 && wordCount <= 220) score += 15;
  if (wordCount > 260) score -= 15;
  if (hasNumbers) score += 15;
  if (hasAction) score += 15;
  if (hasStructure) score += 10;
  if (hasResult) score += 10;
  if (fillerCount > 3) score -= 10;
  score = Math.max(0, Math.min(100, score));

  const strengths: string[] = [];
  const improvements: string[] = [];
  if (wordCount >= 40 && wordCount <= 220) strengths.push("Good length: enough detail without rambling.");
  if (hasNumbers) strengths.push("Uses a real number or date as evidence.");
  if (hasAction) strengths.push("Uses an action verb to say what you did.");
  if (hasStructure) strengths.push("Shows a clear situation, action, and result.");
  if (hasResult) strengths.push("Names the outcome or what you learned.");
  if (wordCount >= 20 && fillerCount === 0) strengths.push("No filler words found.");

  if (wordCount < 40) improvements.push("Add more detail. Aim for about 40 to 220 words.");
  if (wordCount > 220) improvements.push("Shorten it. Lead with the result, then give key details.");
  if (!hasNumbers) improvements.push("Add a real number, date, or result if you can.");
  if (!hasAction) improvements.push("Say what you did with a clear action verb.");
  if (!hasStructure) improvements.push("Use STAR: situation, task, action, result.");
  if (!hasResult) improvements.push("End with the result or what you learned.");
  if (fillerCount > 3) improvements.push("Cut filler words such as “um” or “basically”.");
  if (improvements.length === 0) improvements.push("Ready to practice out loud. Ask AI for a second opinion if you want.");
  return { score, wordCount, strengths, improvements };
}

export interface ResumeFeedbackResult {
  score: number;
  summary: string;
  strengths: string[];
  missingKeywords: string[];
  issues: string[];
  questions: string[];
  tailoringSuggestions: string[];
}

/** Parse an AI resume_feedback result without trusting its shape. */
export function normalizeResumeFeedback(raw: unknown): ResumeFeedbackResult | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const collect = (input: unknown) => (Array.isArray(input) ? input.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 12) : []);
  const summary = typeof value.summary === "string" ? value.summary.trim().slice(0, 2000) : "";
  if (!summary && value.score === undefined) return null;
  return {
    score: Math.min(100, Math.max(0, Math.round(Number(value.score) || 0))),
    summary,
    strengths: collect(value.strengths),
    missingKeywords: collect(value.missingKeywords),
    issues: collect(value.issues),
    questions: collect(value.questions),
    tailoringSuggestions: collect(value.tailoringSuggestions),
  };
}

/* ------------------------- Career fair and pitch --------------------- */

export const PITCH_CHECKLIST = [
  { key: "research", label: "Research 3 employers and the roles you want" },
  { key: "resume", label: "Update your resume and print 5 copies" },
  { key: "intro", label: "Practice your 30-second intro pitch" },
  { key: "questions", label: "Write 3 questions to ask recruiters" },
  { key: "contact", label: "Prepare a short way to share your contact info" },
  { key: "id", label: "Pack your student ID, notes, and a pen" },
  { key: "followup", label: "Plan to send a follow-up email within 24 hours" },
];

export const PITCH_TARGET_SECONDS = 30;
export const PITCH_WORDS_PER_MINUTE = 130;

export function pitchStats(text: string): { words: number; seconds: number; tooLong: boolean } {
  const words = countWords(text);
  const seconds = Math.round((words / PITCH_WORDS_PER_MINUTE) * 60);
  return { words, seconds, tooLong: words > Math.round((PITCH_TARGET_SECONDS / 60) * PITCH_WORDS_PER_MINUTE) };
}

export function buildCareerFairFollowUp(input: { company: string; studentName: string; role?: string; recruiterName?: string }): { subject: string; body: string } {
  const company = (input.company ?? "").trim() || "[Company]";
  const role = (input.role ?? "").trim() || "[Role]";
  const student = input.studentName.trim() || "[Your name]";
  const greeting = input.recruiterName?.trim() ? `Dear ${input.recruiterName.trim()},` : "Hello,";
  return {
    subject: `Thank you — ${student} from the career fair`,
    body: [
      greeting,
      "",
      `Thank you for taking the time to talk with me at the career fair about the ${role} role at ${company}. I enjoyed learning about the team and the work.`,
      "",
      `I have attached my resume for the ${role} role. I would be glad to share more about my class projects and experience.`,
      "",
      "Thank you for your time and consideration.",
      "",
      "Best regards,",
      student,
    ].join("\n"),
  };
}

/* ------------------------------- Grad school ------------------------- */

export const GRAD_MATERIALS = [
  { key: "application", label: "Application form" },
  { key: "fee", label: "Application fee" },
  { key: "transcript", label: "Transcript" },
  { key: "statement", label: "Statement of purpose" },
  { key: "testScores", label: "Test scores" },
  { key: "recommendations", label: "Recommendation letters" },
  { key: "interview", label: "Interview prep" },
];

export interface GradProgram {
  id: string;
  school: string;
  program: string;
  deadline: string;
  notes: string;
  materials: Record<string, boolean>;
}

export interface GradProgress {
  done: number;
  total: number;
  percent: number;
  daysLeft: number | null;
  next: string | null;
}

export function gradProgress(materials: Record<string, boolean>, deadline = "", todayKey = dateKeyLocal()): GradProgress {
  const total = GRAD_MATERIALS.length;
  const done = GRAD_MATERIALS.filter((item) => materials?.[item.key] === true).length;
  const next = GRAD_MATERIALS.find((item) => materials?.[item.key] !== true)?.label ?? null;
  const daysLeft = deadline ? daysBetweenKeys(todayKey, deadline) : null;
  return { done, total, percent: Math.round((done / total) * 100), daysLeft, next };
}

/* --------------------------- Letters and alumni ---------------------- */

export interface RecRequestInput {
  recommender: string;
  studentName: string;
  courseOrRole: string;
  deadline: string;
  highlights: string[];
  program?: string;
}

export function buildRecommendationRequestEmail(input: RecRequestInput): { subject: string; body: string } {
  const name = input.recommender.trim() || "Professor";
  const student = input.studentName.trim() || "[Your name]";
  const context = input.courseOrRole.trim() || "[class or role]";
  const program = input.program?.trim() ? ` for ${input.program.trim()}` : "";
  const deadline = input.deadline.trim() || "[deadline]";
  const highlights = (input.highlights ?? []).map((item) => item.trim()).filter(Boolean);
  const body = [
    `Dear ${name},`,
    "",
    `I hope you are well. I am applying${program} and would be grateful if you could write a recommendation letter for me.`,
    `You taught or supervised me in ${context}, and your perspective on my work would mean a lot.`,
    "",
    ...(highlights.length > 0 ? ["A few things that may be helpful to mention:", ...highlights.map((item) => `- ${item}`), ""] : []),
    `The letter is due on ${deadline}. I can send my resume, the program details, and any forms you need. Please let me know if you have time to write it.`,
    "",
    "Thank you for considering this.",
    "",
    "Best regards,",
    student,
  ].join("\n");
  return { subject: `Recommendation letter request from ${student}`, body };
}

export function buildRecommendationReminderEmail(input: RecRequestInput): { subject: string; body: string } {
  const name = input.recommender.trim() || "Professor";
  const student = input.studentName.trim() || "[Your name]";
  const deadline = input.deadline.trim() || "[deadline]";
  return {
    subject: `Quick check-in: recommendation letter for ${student}`,
    body: [
      `Dear ${name},`,
      "",
      `I wanted to check in about the recommendation letter for my application${input.program?.trim() ? ` to ${input.program.trim()}` : ""}, which is due on ${deadline}.`,
      "",
      "Please let me know if you need my resume, a reminder of the deadline link, or any other details from me. I really appreciate your help.",
      "",
      "Best regards,",
      student,
    ].join("\n"),
  };
}

export const ALUMNI_QUESTIONS = [
  { id: "path", text: "How did you get into your current role after graduation?" },
  { id: "internships", text: "What internships or projects helped you most?" },
  { id: "courses", text: "Which courses or skills were most useful in your work?" },
  { id: "advice", text: "What do you wish you had known as a student in this program?" },
  { id: "referrals", text: "Are there groups, events, or people I should connect with?" },
];

export interface AlumniContact {
  id: string;
  name: string;
  company: string;
  role: string;
  program: string;
  email: string;
  status: "not-contacted" | "reached-out" | "replied" | "met";
  notes: string;
}

export const ALUMNI_STATUSES: { value: AlumniContact["status"]; label: string }[] = [
  { value: "not-contacted", label: "Not contacted" },
  { value: "reached-out", label: "Reached out" },
  { value: "replied", label: "Replied" },
  { value: "met", label: "Talked" },
];

export function buildAlumniEmail(input: { name: string; company?: string; role?: string; program?: string; studentName: string; questions: string[] }): { subject: string; body: string } {
  const name = input.name.trim() || "there";
  const program = input.program?.trim() || "your program";
  const workplace = [input.role?.trim(), input.company?.trim()].filter(Boolean).join(" at ");
  const questions = (input.questions ?? []).map((item) => item.trim()).filter(Boolean).slice(0, 6);
  const body = [
    `Dear ${name},`,
    "",
    workplace
      ? `I am a student in ${program}, and I saw that you work as ${workplace}. I would love to learn from your experience.`
      : `I am a student in ${program}, and I saw that you are an alum. I would love to learn from your experience.`,
    "",
    "Would you be open to a short chat, or to answer a few questions by email?",
    "",
    ...(questions.length > 0 ? questions.map((question) => `- ${question}`) : ["- What advice do you have for a student in this program?"]),
    "",
    "Thank you for your time.",
    "",
    "Best regards,",
    input.studentName.trim() || "[Your name]",
  ].join("\n");
  return { subject: `Student in ${program} hoping to learn about your path`, body };
}

/* ------------------------------- Portfolio --------------------------- */

export type PortfolioKind = "project" | "paper" | "research";

export const PORTFOLIO_KINDS: { value: PortfolioKind; label: string }[] = [
  { value: "project", label: "Project" },
  { value: "paper", label: "Paper" },
  { value: "research", label: "Research" },
];

export interface PortfolioProject {
  id: string;
  title: string;
  course: string;
  kind: PortfolioKind;
  dates: string;
  description: string;
  skills: string[];
  link: string;
}

export function formatPortfolioText(headline: string, projects: PortfolioProject[]): string {
  const lines: string[] = [headline.trim() || "Class project portfolio", ""];
  if (projects.length === 0) lines.push("No projects added yet.");
  for (const project of projects) {
    const kind = PORTFOLIO_KINDS.find((item) => item.value === project.kind)?.label ?? project.kind;
    lines.push(`${project.title}${kind ? ` (${kind})` : ""}`);
    const meta = [project.course, project.dates].filter(Boolean).join(" · ");
    if (meta) lines.push(meta);
    if (project.description.trim()) lines.push(project.description.trim());
    if (project.skills.length > 0) lines.push(`Skills: ${project.skills.join(", ")}`);
    if (project.link.trim()) lines.push(project.link.trim());
    lines.push("");
  }
  return lines.join("\n").trim();
}

/* ------------------------------- Skill plan -------------------------- */

export type SkillActionType = "course" | "project" | "resource" | "practice";

export const SKILL_ACTION_TYPES: { value: SkillActionType; label: string }[] = [
  { value: "course", label: "Course or class" },
  { value: "project", label: "Project to build" },
  { value: "resource", label: "Book, site, or video" },
  { value: "practice", label: "Practice or drill" },
];

export interface SkillAction {
  id: string;
  skill: string;
  type: SkillActionType;
  task: string;
  due: string;
  done: boolean;
}

export function planProgress(actions: SkillAction[]): { done: number; total: number; percent: number } {
  const total = actions.length;
  const done = actions.filter((item) => item.done).length;
  return { done, total, percent: total > 0 ? Math.round((done / total) * 100) : 0 };
}

/* ------------------------------ Internship --------------------------- */

export interface InternLogEntry {
  id: string;
  week: string;
  dates: string;
  hours: number;
  tasks: string;
  supervisor: string;
  reflection: string;
  goal: string;
  signedOff: boolean;
}

export function internLogTotalHours(entries: InternLogEntry[]): number {
  return Math.round(entries.reduce((sum, entry) => sum + (Number(entry.hours) || 0), 0) * 10) / 10;
}

export function formatInternshipLog(entries: InternLogEntry[], role = "Internship", studentName = ""): string {
  const lines = [
    `${role.trim() || "Internship"} weekly log${studentName.trim() ? ` for ${studentName.trim()}` : ""}`,
    `Total hours: ${internLogTotalHours(entries)}`,
    "",
  ];
  const sorted = [...entries].sort((a, b) => (a.week || "").localeCompare(b.week || "", undefined, { numeric: true }));
  if (sorted.length === 0) lines.push("No entries yet.");
  for (const entry of sorted) {
    lines.push(`Week ${entry.week || "?"}${entry.dates ? ` (${entry.dates})` : ""} — ${entry.hours || 0} hour${entry.hours === 1 ? "" : "s"}${entry.signedOff ? " · supervisor signed off" : ""}`);
    if (entry.goal) lines.push(`Learning goal: ${entry.goal}`);
    if (entry.tasks) lines.push(`Tasks: ${entry.tasks}`);
    if (entry.reflection) lines.push(`Reflection: ${entry.reflection}`);
    if (entry.supervisor) lines.push(`Supervisor: ${entry.supervisor}`);
    lines.push("");
  }
  return lines.join("\n").trim();
}
