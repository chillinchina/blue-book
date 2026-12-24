import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle, ArrowRight, BarChart3, Briefcase, CalendarDays, Check, CheckCircle2, Clock, Copy,
  Download, ExternalLink, FileText, Globe, GraduationCap, Link2, ListChecks, Loader2, Mail,
  MessageSquare, Mic, MicOff, Pencil, Plus, Printer, RotateCcw, Send, Sparkles, Target, Trash2,
  Trophy, Users, Volume2, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import {
  Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState,
  Modal, PageHeader, Pill, ProgressBar, SectionTitle, Select, Tabs, Textarea,
} from "../components/ui";
import {
  cn, daysUntil, downloadBlob, formatClock, formatDate, formatDateLong, formatDateTime, isoDate, safeFilename,
  speak, stopSpeaking, timeAgo, uid,
} from "../lib/utils";
import { PRESENTATION_TARGET_WPM, analyzePresentation, countPresentationWords, type PresentationMetrics } from "../lib/presentation";

/* ================================ TYPES =============================== */

type CareerTab = "resume" | "interviews" | "presentation" | "applications" | "networking" | "portfolio" | "grad";
type ResumeTemplate = "classic" | "modern" | "compact";
type AppStatus = "saved" | "applied" | "interview" | "offer" | "rejected" | "ghosted" | "withdrawn";

interface EducationEntry { id: string; school: string; degree: string; dates: string; details: string }
interface ExperienceEntry { id: string; role: string; org: string; dates: string; bullets: string[] }
interface ProjectEntry { id: string; name: string; dates: string; bullets: string[] }
interface Resume {
  name: string; headline: string; email: string; phone: string; location: string; summary: string;
  education: EducationEntry[]; experience: ExperienceEntry[]; projects: ProjectEntry[];
  skills: string[]; awards: string[];
}
interface CoverLetterDraft { company: string; role: string; jobDescription: string; text: string }
interface SavedLetter { id: string; company: string; role: string; text: string; createdAt: string; jobDescription: string }

interface AppHistory { at: string; label: string }
interface Application {
  id: string; company: string; role: string; status: AppStatus; appliedAt: string; contact: string;
  followUpAt: string | null; followUpDone: boolean; notes: string; history: AppHistory[];
}
interface ConversationLog { id: string; date: string; channel: string; summary: string }
interface NetContact {
  id: string; name: string; org: string; role: string; metAt: string; lastContact: string;
  nextFollowUp: string; followedUp: boolean; notes: string; conversations: ConversationLog[];
}
interface PortfolioLink { label: string; url: string }
interface PortfolioItem { id: string; kind: "project" | "paper" | "skill"; title: string; subtitle: string; dates: string; description: string; skills: string[]; link: string }
interface PortfolioState { headline: string; about: string; links: PortfolioLink[]; items: PortfolioItem[]; included: Record<string, boolean> }
interface GradTask { id: string; label: string; done: boolean; dueDate?: string }
interface TestAttempt { id: string; exam: string; score: number; total: number; takenAt: string }
interface GradSchoolState {
  exam: string; targetDate: string; weeklyHours: number; tasks: GradTask[]; statementDraft: string; attempts: TestAttempt[];
}
interface InterviewHistoryEntry { id: string; track: string; role: string; average: number; rounds: number; takenAt: string }
interface PresentationFeedback { summary: string; strengths: string[]; improvements: string[]; practicePlan: string }
interface PresentationAttempt {
  id: string; title: string; takenAt: string; durationSec: number; targetMinutes: number;
  wordCount: number; wpm: number; fillerTotal: number; fillerRate: number;
  fillers: { word: string; count: number }[]; pacing: string; transcript: string;
  feedback: PresentationFeedback | null; mock?: boolean;
}

interface CareerState {
  resume: Resume;
  resumeTemplate: ResumeTemplate;
  coverLetter: CoverLetterDraft;
  coverLetters: SavedLetter[];
  applications: Application[];
  networking: NetContact[];
  portfolio: PortfolioState;
  gradSchool: GradSchoolState;
  interviewHistory: InterviewHistoryEntry[];
  presentationHistory: PresentationAttempt[];
}

type Mutate = (updater: (current: CareerState) => CareerState, message?: string) => void;
type Toast = (message: string, tone?: "default" | "success" | "danger" | "info") => void;

interface CareerDefaults { name?: string; major?: string; email?: string }

const APP_STATUSES: { value: AppStatus; label: string }[] = [
  { value: "saved", label: "Saved" },
  { value: "applied", label: "Applied" },
  { value: "interview", label: "Interviewing" },
  { value: "offer", label: "Offer" },
  { value: "rejected", label: "Not selected" },
  { value: "ghosted", label: "No reply" },
  { value: "withdrawn", label: "Withdrawn" },
];
const CLOSED_STATUSES: AppStatus[] = ["offer", "rejected", "withdrawn"];
const EXAMS = ["GRE", "LSAT", "MCAT", "GMAT"];
const TABS: { id: CareerTab; label: string; icon: React.ReactNode }[] = [
  { id: "resume", label: "Resume & letters", icon: <FileText className="h-3.5 w-3.5" /> },
  { id: "interviews", label: "Mock interviews", icon: <MessageSquare className="h-3.5 w-3.5" /> },
  { id: "presentation", label: "Presentation coach", icon: <Mic className="h-3.5 w-3.5" /> },
  { id: "applications", label: "Applications", icon: <Briefcase className="h-3.5 w-3.5" /> },
  { id: "networking", label: "Networking", icon: <Users className="h-3.5 w-3.5" /> },
  { id: "portfolio", label: "Portfolio", icon: <Globe className="h-3.5 w-3.5" /> },
  { id: "grad", label: "Grad school & tests", icon: <GraduationCap className="h-3.5 w-3.5" /> },
];

/* ============================== HELPERS =============================== */

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function strList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item ?? "")) : [];
}

function normalizeCareerState(raw: Record<string, unknown> | null | undefined, defaults: CareerDefaults = {}): CareerState {
  const data = (raw ?? {}) as Record<string, any>;
  const rawResume = (data.resume ?? {}) as Record<string, any>;
  const resume: Resume = {
    name: str(rawResume.name, defaults.name ?? ""),
    headline: str(rawResume.headline, defaults.major ? `${defaults.major} student` : ""),
    email: str(rawResume.email, defaults.email ?? ""),
    phone: str(rawResume.phone),
    location: str(rawResume.location),
    summary: str(rawResume.summary),
    education: Array.isArray(rawResume.education)
      ? rawResume.education.map((item: any) => ({ id: str(item?.id) || uid("edu"), school: str(item?.school), degree: str(item?.degree), dates: str(item?.dates), details: str(item?.details) }))
      : [],
    experience: Array.isArray(rawResume.experience)
      ? rawResume.experience.map((item: any) => ({ id: str(item?.id) || uid("exp"), role: str(item?.role), org: str(item?.org), dates: str(item?.dates), bullets: strList(item?.bullets) }))
      : [],
    projects: Array.isArray(rawResume.projects)
      ? rawResume.projects.map((item: any) => ({ id: str(item?.id) || uid("prj"), name: str(item?.name), dates: str(item?.dates), bullets: strList(item?.bullets) }))
      : [],
    skills: strList(rawResume.skills),
    awards: strList(rawResume.awards),
  };

  const template: ResumeTemplate = ["classic", "modern", "compact"].includes(data.resumeTemplate) ? data.resumeTemplate : "classic";

  const rawCover = (data.coverLetter ?? {}) as Record<string, any>;
  const coverLetter: CoverLetterDraft = {
    company: str(rawCover.company), role: str(rawCover.role), jobDescription: str(rawCover.jobDescription), text: str(rawCover.text),
  };
  const coverLetters: SavedLetter[] = Array.isArray(data.coverLetters)
    ? data.coverLetters.map((item: any) => ({ id: str(item?.id) || uid("cl"), company: str(item?.company), role: str(item?.role), text: str(item?.text), createdAt: str(item?.createdAt, new Date().toISOString()), jobDescription: str(item?.jobDescription) }))
    : [];

  const applications: Application[] = Array.isArray(data.applications)
    ? data.applications.map((item: any) => {
        const status = APP_STATUSES.some((option) => option.value === item?.status) ? (item.status as AppStatus) : "saved";
        return {
          id: str(item?.id) || uid("app"), company: str(item?.company), role: str(item?.role), status,
          appliedAt: str(item?.appliedAt), contact: str(item?.contact),
          followUpAt: item?.followUpAt ? str(item.followUpAt) : null,
          followUpDone: Boolean(item?.followUpDone),
          notes: str(item?.notes),
          history: Array.isArray(item?.history) ? item.history.map((h: any) => ({ at: str(h?.at, new Date().toISOString()), label: str(h?.label) })) : [],
        };
      })
    : [];

  const networking: NetContact[] = Array.isArray(data.networking)
    ? data.networking.map((item: any) => ({
        id: str(item?.id) || uid("net"), name: str(item?.name), org: str(item?.org), role: str(item?.role),
        metAt: str(item?.metAt), lastContact: str(item?.lastContact),
        nextFollowUp: str(item?.nextFollowUp), followedUp: Boolean(item?.followedUp), notes: str(item?.notes),
        conversations: Array.isArray(item?.conversations)
          ? item.conversations.map((c: any) => ({ id: str(c?.id) || uid("conv"), date: str(c?.date), channel: str(c?.channel, "Email"), summary: str(c?.summary) }))
          : [],
      }))
    : [];

  const rawPortfolio = (data.portfolio ?? {}) as Record<string, any>;
  const defaultItems: PortfolioItem[] = resume.projects.map((project) => ({
    id: uid("pf"), kind: "project", title: project.name, subtitle: "", dates: project.dates,
    description: project.bullets.filter(Boolean).join(" "), skills: [], link: "",
  }));
  const items: PortfolioItem[] = Array.isArray(rawPortfolio.items)
    ? rawPortfolio.items.map((item: any) => ({
        id: str(item?.id) || uid("pf"),
        kind: item?.kind === "paper" || item?.kind === "skill" ? item.kind : "project",
        title: str(item?.title), subtitle: str(item?.subtitle), dates: str(item?.dates), description: str(item?.description),
        skills: strList(item?.skills), link: str(item?.link),
      }))
    : defaultItems;
  const included: Record<string, boolean> = {};
  items.forEach((item) => {
    included[item.id] = rawPortfolio.included && typeof rawPortfolio.included[item.id] === "boolean" ? rawPortfolio.included[item.id] : true;
  });
  const portfolio: PortfolioState = {
    headline: str(rawPortfolio.headline, resume.name ? `${resume.name} — portfolio` : ""),
    about: str(rawPortfolio.about, resume.summary),
    links: Array.isArray(rawPortfolio.links) ? rawPortfolio.links.map((l: any) => ({ label: str(l?.label), url: str(l?.url) })) : [],
    items, included,
  };

  const rawGrad = (data.gradSchool ?? {}) as Record<string, any>;
  const gradSchool: GradSchoolState = {
    exam: EXAMS.includes(str(rawGrad.exam).toUpperCase()) ? str(rawGrad.exam).toUpperCase() : "GRE",
    targetDate: str(rawGrad.targetDate), weeklyHours: Math.max(0, Number(rawGrad.weeklyHours) || 0),
    tasks: Array.isArray(rawGrad.tasks) ? rawGrad.tasks.map((task: any) => ({ id: str(task?.id) || uid("gs"), label: str(task?.label), done: Boolean(task?.done), dueDate: task?.dueDate ? str(task.dueDate) : undefined })).filter((task: GradTask) => task.label) : [],
    statementDraft: str(rawGrad.statementDraft),
    attempts: Array.isArray(rawGrad.attempts) ? rawGrad.attempts.map((a: any) => ({ id: str(a?.id) || uid("att"), exam: str(a?.exam, "GRE"), score: Number(a?.score) || 0, total: Number(a?.total) || 0, takenAt: str(a?.takenAt, new Date().toISOString()) })) : [],
  };

  const interviewHistory: InterviewHistoryEntry[] = Array.isArray(data.interviewHistory)
    ? data.interviewHistory.map((entry: any) => ({ id: str(entry?.id) || uid("int"), track: str(entry?.track, "behavioral"), role: str(entry?.role), average: Number(entry?.average) || 0, rounds: Number(entry?.rounds) || 0, takenAt: str(entry?.takenAt, new Date().toISOString()) }))
    : [];

  const presentationHistory: PresentationAttempt[] = Array.isArray(data.presentationHistory)
    ? data.presentationHistory
        .filter((entry: any) => entry && typeof entry === "object")
        .map((entry: any) => ({
          id: str(entry.id) || uid("pres"),
          title: str(entry.title),
          takenAt: str(entry.takenAt, new Date().toISOString()),
          durationSec: Math.max(0, Number(entry.durationSec) || 0),
          targetMinutes: Math.max(0.5, Number(entry.targetMinutes) || 3),
          wordCount: Math.max(0, Number(entry.wordCount) || 0),
          wpm: Math.max(0, Number(entry.wpm) || 0),
          fillerTotal: Math.max(0, Number(entry.fillerTotal) || 0),
          fillerRate: Math.max(0, Number(entry.fillerRate) || 0),
          fillers: Array.isArray(entry.fillers)
            ? entry.fillers
                .filter((filler: any) => filler && typeof filler.word === "string")
                .map((filler: any) => ({ word: str(filler.word), count: Math.max(0, Math.round(Number(filler.count) || 0)) }))
                .slice(0, 8)
            : [],
          pacing: str(entry.pacing, "unknown"),
          transcript: str(entry.transcript),
          feedback: entry.feedback && typeof entry.feedback === "object"
            ? { summary: str(entry.feedback.summary), strengths: strList(entry.feedback.strengths), improvements: strList(entry.feedback.improvements), practicePlan: str(entry.feedback.practicePlan) }
            : null,
          mock: Boolean(entry.mock),
        }))
        .slice(0, 20)
    : [];

  return { resume, resumeTemplate: template, coverLetter, coverLetters, applications, networking, portfolio, gradSchool, interviewHistory, presentationHistory };
}

function isoToday(offsetDays = 0): string {
  return isoDate(new Date(Date.now() + offsetDays * 86_400_000));
}

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function openPrintWindow(title: string, bodyHtml: string): boolean {
  try {
    const win = window.open("", "_blank", "width=900,height=1100");
    if (!win) return false;
    win.document.open();
    win.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
      *{box-sizing:border-box} body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#12151f;margin:0;background:#fff;line-height:1.5}
      .sheet{max-width:8.5in;margin:0 auto;padding:0.6in 0.65in} h1,h2,h3{margin:0} a{color:#1f4bff;text-decoration:none}
      @media print{@page{margin:0.5in} .sheet{max-width:none;padding:0}}
    </style></head><body>${bodyHtml}</body></html>`);
    win.document.close();
    win.focus();
    window.setTimeout(() => { try { win.print(); } catch { /* user can print from the tab */ } }, 250);
    return true;
  } catch {
    return false;
  }
}

async function copyText(text: string, toast: Toast, okMessage = "Copied."): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMessage, "success");
  } catch {
    toast("Could not copy automatically. Select the text and copy it.", "info");
  }
}

function resumeToText(resume: Resume): string {
  const lines: string[] = [];
  const header = [resume.name, resume.headline, [resume.email, resume.phone, resume.location].filter(Boolean).join(" · ")].filter(Boolean);
  lines.push(...header);
  if (resume.summary.trim()) lines.push("", "SUMMARY", resume.summary.trim());
  if (resume.education.length > 0) {
    lines.push("", "EDUCATION");
    resume.education.forEach((edu) => lines.push(`${edu.degree} — ${edu.school}${edu.dates ? ` (${edu.dates})` : ""}${edu.details ? `\n${edu.details}` : ""}`));
  }
  if (resume.experience.length > 0) {
    lines.push("", "EXPERIENCE");
    resume.experience.forEach((exp) => {
      lines.push(`${exp.role}${exp.org ? ` — ${exp.org}` : ""}${exp.dates ? ` (${exp.dates})` : ""}`);
      exp.bullets.map((b) => b.trim()).filter(Boolean).forEach((bullet) => lines.push(`- ${bullet}`));
    });
  }
  if (resume.projects.length > 0) {
    lines.push("", "PROJECTS");
    resume.projects.forEach((project) => {
      lines.push(`${project.name}${project.dates ? ` (${project.dates})` : ""}`);
      project.bullets.map((b) => b.trim()).filter(Boolean).forEach((bullet) => lines.push(`- ${bullet}`));
    });
  }
  const skills = resume.skills.map((s) => s.trim()).filter(Boolean);
  if (skills.length > 0) lines.push("", "SKILLS", skills.join(", "));
  const awards = resume.awards.map((a) => a.trim()).filter(Boolean);
  if (awards.length > 0) lines.push("", "AWARDS", ...awards.map((award) => `- ${award}`));
  return lines.join("\n").trim();
}

function buildCoverLetter(resume: Resume, company: string, role: string, jobDescription: string): string {
  const name = resume.name.trim() || "[Your name]";
  const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const jobLower = jobDescription.toLowerCase();
  const matchedSkills = resume.skills.map((skill) => skill.trim()).filter((skill) => skill && (!jobLower || jobLower.includes(skill.toLowerCase()))).slice(0, 5);
  const firstExp = resume.experience[0];
  const realBullets = firstExp ? firstExp.bullets.map((b) => b.trim()).filter(Boolean).slice(0, 2) : [];
  const firstProject = resume.projects[0];
  const projectBullets = firstProject ? firstProject.bullets.map((b) => b.trim()).filter(Boolean).slice(0, 1) : [];
  const paragraphs: string[] = [];

  paragraphs.push(`Dear Hiring Manager,`);
  paragraphs.push(`I am writing to apply for the ${role} position at ${company}. ${resume.headline ? `I am a ${resume.headline.replace(/^I am a\s+/i, "")}, and I` : "I"} would welcome the chance to contribute to your team.`);
  if (resume.summary.trim()) paragraphs.push(resume.summary.trim());
  if (firstExp) {
    const intro = `In my role as ${firstExp.role}${firstExp.org ? ` at ${firstExp.org}` : ""}, I`;
    if (realBullets.length > 0) {
      const bullets = realBullets.map((bullet) => bullet.replace(/^[-•*]\s*/, "").replace(/[.]$/, ""));
      paragraphs.push(`${intro} ${bullets.join(". I also ")}. These experiences taught me how to follow through on details and communicate clearly with the people I work with.`);
    } else {
      paragraphs.push(`${intro} built experience that I believe would transfer well to this role. [Add one specific, true example of your work here.]`);
    }
  }
  if (firstProject && projectBullets.length > 0) {
    paragraphs.push(`Outside of class, I worked on ${firstProject.name}: ${projectBullets[0].replace(/^[-•*]\s*/, "").replace(/[.]$/, "")}. I enjoy turning ideas into something people can actually use.`);
  }
  if (matchedSkills.length > 0) {
    paragraphs.push(`I would bring hands-on experience with ${matchedSkills.join(", ")}. [Connect one of these skills to a real example from your experience, and say why it matters for ${company}.]`);
  } else {
    paragraphs.push(`[Add one or two skills from your resume that honestly match this posting. Mention a real example of using each one.]`);
  }
  paragraphs.push(`I would be glad to share more about how my experience fits the ${role} role. Thank you for your time and consideration.`);
  paragraphs.push(`Sincerely,\n${name}\n${[resume.email, resume.phone].filter(Boolean).join(" · ")}`);

  return [
    name,
    [resume.email, resume.phone, resume.location].filter(Boolean).join(" · "),
    "",
    today,
    "",
    `Hiring Manager\n${company}`,
    "",
    ...paragraphs.flatMap((paragraph) => [paragraph, ""]),
  ].join("\n").trim();
}

const FACT_STOPWORDS = new Set([
  "the", "and", "for", "your", "you", "this", "that", "use", "add", "only", "not", "if", "in", "on", "at", "with",
  "move", "put", "paste", "mirror", "include", "mention", "show", "keep", "tailor", "highlight", "focus", "resume",
  "experience", "skills", "projects", "job", "description", "recruiters", "action", "verbs", "results", "mock",
  "ai", "do", "make", "start", "each", "more", "most", "list", "also", "can", "try", "give", "write", "like",
]);

/** Flag capitalized names, numbers, or quoted phrases in suggestions that do not appear in the student's resume. */
function findUnsupportedFacts(suggestion: string, source: string): string[] {
  const lowerSource = source.toLowerCase();
  const found: string[] = [];
  const add = (token: string) => {
    const clean = token.trim();
    if (clean.length < 2) return;
    if (FACT_STOPWORDS.has(clean.toLowerCase())) return;
    if (lowerSource.includes(clean.toLowerCase())) return;
    if (!found.some((item) => item.toLowerCase() === clean.toLowerCase())) found.push(clean);
  };
  for (const match of suggestion.matchAll(/["“]([^"”]{3,60})["”]/g)) add(match[1]);
  for (const match of suggestion.matchAll(/\b[A-Z][A-Za-z0-9+#&.-]{2,}\b/g)) add(match[0]);
  for (const match of suggestion.matchAll(/\b\d+(?:\.\d+)?%?\b/g)) add(match[0]);
  return found.slice(0, 5);
}

/* ========================= RESUME PREVIEW ============================ */

function ResumePreview({ resume, template }: { resume: Resume; template: ResumeTemplate }) {
  const skills = resume.skills.map((s) => s.trim()).filter(Boolean);
  const awards = resume.awards.map((a) => a.trim()).filter(Boolean);
  const contact = [resume.email, resume.phone, resume.location].filter(Boolean);
  const isModern = template === "modern";
  const isCompact = template === "compact";
  const headingCls = cn(
    "mt-5 mb-2 border-b pb-1 text-[10px] font-bold uppercase tracking-[0.16em]",
    isModern ? "border-[#1f4bff]/30 text-[#1f4bff]" : "border-[#12151f]/20 text-[#12151f]",
  );

  return (
    <div className={cn("mx-auto w-full max-w-[720px] bg-white text-[#12151f] shadow-sm", isCompact ? "p-5 text-[11.5px] leading-[1.42]" : "p-6 text-[12.5px] leading-[1.5]", isModern && "border-t-[6px] border-[#1f4bff]")} aria-label="Resume preview">
      <header className={cn(isModern ? "text-left" : "text-center", isCompact ? "pb-2" : "pb-3")}>
        <h2 className={cn("font-display leading-none tracking-[-0.01em]", isCompact ? "text-[1.7rem]" : "text-[2.1rem]")}>{resume.name || "Your name"}</h2>
        {resume.headline && <p className={cn("mt-1 font-semibold", isModern ? "text-[#1f4bff]" : "text-[#3a3f4d]")}>{resume.headline}</p>}
        {contact.length > 0 && <p className="mt-1.5 text-[11px] text-[#4c5262]">{contact.join("  ·  ")}</p>}
      </header>
      {resume.summary.trim() && (
        <>
          <h3 className={headingCls}>Summary</h3>
          <p>{resume.summary.trim()}</p>
        </>
      )}
      {resume.education.length > 0 && (
        <>
          <h3 className={headingCls}>Education</h3>
          <div className="space-y-1.5">
            {resume.education.map((edu) => (
              <div key={edu.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="font-bold">{edu.degree || "Degree"}{edu.school ? <span className="font-normal"> — {edu.school}</span> : null}</p>
                  {edu.dates && <span className="text-[11px] font-medium text-[#5a6070]">{edu.dates}</span>}
                </div>
                {edu.details && <p className="text-[11.5px] text-[#3a3f4d]">{edu.details}</p>}
              </div>
            ))}
          </div>
        </>
      )}
      {resume.experience.length > 0 && (
        <>
          <h3 className={headingCls}>Experience</h3>
          <div className="space-y-2.5">
            {resume.experience.map((exp) => (
              <div key={exp.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="font-bold">{exp.role || "Role"}{exp.org ? <span className="font-normal"> · {exp.org}</span> : null}</p>
                  {exp.dates && <span className="text-[11px] font-medium text-[#5a6070]">{exp.dates}</span>}
                </div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {exp.bullets.map((b) => b.trim()).filter(Boolean).map((bullet, index) => <li key={index}>{bullet}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}
      {resume.projects.length > 0 && (
        <>
          <h3 className={headingCls}>Projects</h3>
          <div className="space-y-2.5">
            {resume.projects.map((project) => (
              <div key={project.id}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="font-bold">{project.name || "Project"}</p>
                  {project.dates && <span className="text-[11px] font-medium text-[#5a6070]">{project.dates}</span>}
                </div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {project.bullets.map((b) => b.trim()).filter(Boolean).map((bullet, index) => <li key={index}>{bullet}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}
      {skills.length > 0 && (
        <>
          <h3 className={headingCls}>Skills</h3>
          <p>{skills.join("  ·  ")}</p>
        </>
      )}
      {awards.length > 0 && (
        <>
          <h3 className={headingCls}>Awards & activities</h3>
          <ul className="list-disc space-y-0.5 pl-4">
            {awards.map((award, index) => <li key={index}>{award}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}

function resumePrintHtml(resume: Resume, template: ResumeTemplate): string {
  const skills = resume.skills.map((s) => s.trim()).filter(Boolean);
  const awards = resume.awards.map((a) => a.trim()).filter(Boolean);
  const modern = template === "modern";
  const compact = template === "compact";
  const accent = modern ? "#1f4bff" : "#12151f";
  const h = (label: string) => `<h3 style="font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:${accent};border-bottom:1px solid ${modern ? "rgba(31,75,255,.3)" : "rgba(18,21,31,.2)"};padding-bottom:3px;margin:${compact ? "12px 0 6px" : "17px 0 8px"}">${escapeHtml(label)}</h3>`;
  const parts: string[] = [];
  parts.push(`<div class="sheet" style="font-size:${compact ? "11.5px" : "12.5px"};line-height:${compact ? "1.42" : "1.5"};${modern ? "border-top:6px solid #1f4bff;padding-top:26px" : ""}">`);
  parts.push(`<header style="text-align:${modern ? "left" : "center"};padding-bottom:10px">
    <h1 style="font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:${compact ? "30px" : "36px"};line-height:1.05">${escapeHtml(resume.name || "Your name")}</h1>
    ${resume.headline ? `<p style="margin:4px 0 0;font-weight:600;color:${modern ? "#1f4bff" : "#3a3f4d"}">${escapeHtml(resume.headline)}</p>` : ""}
    ${[resume.email, resume.phone, resume.location].filter(Boolean).length ? `<p style="margin:5px 0 0;font-size:11px;color:#4c5262">${escapeHtml([resume.email, resume.phone, resume.location].filter(Boolean).join("  ·  "))}</p>` : ""}
  </header>`);
  if (resume.summary.trim()) parts.push(h("Summary") + `<p style="margin:0">${escapeHtml(resume.summary.trim())}</p>`);
  if (resume.education.length) {
    parts.push(h("Education"));
    resume.education.forEach((edu) => parts.push(`<div style="margin-bottom:6px"><div style="display:flex;justify-content:space-between;gap:12px"><strong>${escapeHtml(edu.degree || "Degree")}${edu.school ? ` <span style="font-weight:400">— ${escapeHtml(edu.school)}</span>` : ""}</strong><span style="font-size:11px;color:#5a6070">${escapeHtml(edu.dates)}</span></div>${edu.details ? `<div style="font-size:11.5px;color:#3a3f4d">${escapeHtml(edu.details)}</div>` : ""}</div>`));
  }
  if (resume.experience.length) {
    parts.push(h("Experience"));
    resume.experience.forEach((exp) => parts.push(`<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:12px"><strong>${escapeHtml(exp.role || "Role")}${exp.org ? ` <span style="font-weight:400">· ${escapeHtml(exp.org)}</span>` : ""}</strong><span style="font-size:11px;color:#5a6070">${escapeHtml(exp.dates)}</span></div><ul style="margin:4px 0 0;padding-left:18px">${exp.bullets.map((b) => b.trim()).filter(Boolean).map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul></div>`));
  }
  if (resume.projects.length) {
    parts.push(h("Projects"));
    resume.projects.forEach((project) => parts.push(`<div style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:12px"><strong>${escapeHtml(project.name || "Project")}</strong><span style="font-size:11px;color:#5a6070">${escapeHtml(project.dates)}</span></div><ul style="margin:4px 0 0;padding-left:18px">${project.bullets.map((b) => b.trim()).filter(Boolean).map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul></div>`));
  }
  if (skills.length) parts.push(h("Skills") + `<p style="margin:0">${escapeHtml(skills.join("  ·  "))}</p>`);
  if (awards.length) parts.push(h("Awards & activities") + `<ul style="margin:0;padding-left:18px">${awards.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>`);
  parts.push("</div>");
  return parts.join("");
}

/* ============================= RESUME TAB ============================ */

interface ResumeFeedback {
  score: number; summary: string; strengths?: string[]; missingKeywords?: string[]; issues?: string[];
  questions?: string[]; tailoringSuggestions?: string[]; disclaimer?: string;
}
interface CoverFeedback { score: number; summary: string; strengths?: string[]; issues?: string[]; questions?: string[]; disclaimer?: string }

function ResumeTab({ state, mutate, toast }: { state: CareerState; mutate: Mutate; toast: Toast }) {
  const [view, setView] = useState<"builder" | "cover">("builder");
  const resume = state.resume;
  const template = state.resumeTemplate;

  const setResume = (updater: (current: Resume) => Resume) => mutate((current) => ({ ...current, resume: updater(current.resume) }));

  // AI resume feedback
  const [jobDescription, setJobDescription] = useState(state.coverLetter.jobDescription || "");
  const [feedback, setFeedback] = useState<ResumeFeedback | null>(null);
  const [feedbackMock, setFeedbackMock] = useState(false);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");

  const runResumeFeedback = async () => {
    const resumeText = resumeToText(resume);
    if (resumeText.length < 60) { setFeedbackError("Add a summary, education, or experience before asking for feedback."); return; }
    setFeedbackError("");
    setFeedbackBusy(true);
    try {
      const response = await api<{ result: ResumeFeedback; mock: boolean }>("/api/ai/task", { method: "POST", body: { task: "resume_feedback", payload: { resume: resumeText, jobDescription: jobDescription.trim() }, includeContext: false } });
      setFeedback(response.result);
      setFeedbackMock(Boolean(response.mock));
    } catch (err) {
      const message = errorMessage(err);
      if (message) setFeedbackError(message);
    } finally {
      setFeedbackBusy(false);
    }
  };

  const printResume = () => {
    if (!openPrintWindow(`${resume.name || "Resume"} — Resume`, resumePrintHtml(resume, template))) toast("Your browser blocked the print window. Allow pop-ups, or download the text version instead.", "info");
  };
  const downloadResumeText = () => {
    downloadBlob(`${safeFilename(resume.name || "resume")}-resume.txt`, resumeToText(resume));
    toast("Resume text downloaded.", "success");
  };

  /* ------------------------- Cover letter -------------------------- */
  const cover = state.coverLetter;
  const [coverFeedback, setCoverFeedback] = useState<CoverFeedback | null>(null);
  const [coverMock, setCoverMock] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverError, setCoverError] = useState("");
  const [coverJobDescription, setCoverJobDescription] = useState(cover.jobDescription || "");

  const setCover = (patch: Partial<CoverLetterDraft>) => mutate((current) => ({ ...current, coverLetter: { ...current.coverLetter, ...patch } }));

  const generateCover = () => {
    if (!cover.company.trim() || !cover.role.trim()) { setCoverError("Add the company and role first so the letter can name them."); return; }
    if (resumeToText(resume).length < 40) { setCoverError("Fill in your resume first. The letter only uses facts from your resume."); return; }
    setCoverError("");
    const text = buildCoverLetter(resume, cover.company.trim(), cover.role.trim(), coverJobDescription.trim());
    setCover({ text, jobDescription: coverJobDescription.trim() });
    setCoverFeedback(null);
    toast("Draft built from your resume facts. Personalize the bracketed parts before sending.", "success");
  };

  const checkCover = async () => {
    if (cover.text.trim().length < 80) { setCoverError("Write or generate a cover letter draft first."); return; }
    setCoverError("");
    setCoverBusy(true);
    try {
      const response = await api<{ result: CoverFeedback; mock: boolean }>("/api/ai/task", { method: "POST", body: { task: "cover_letter_feedback", payload: { letter: cover.text, jobDescription: coverJobDescription.trim() }, includeContext: false } });
      setCoverFeedback(response.result);
      setCoverMock(Boolean(response.mock));
    } catch (err) {
      const message = errorMessage(err);
      if (message) setCoverError(message);
    } finally {
      setCoverBusy(false);
    }
  };

  const saveLetter = () => {
    if (!cover.text.trim()) { setCoverError("Generate or write a draft before saving it."); return; }
    const entry: SavedLetter = { id: uid("cl"), company: cover.company.trim() || "Untitled company", role: cover.role.trim() || "Role", text: cover.text, createdAt: new Date().toISOString(), jobDescription: coverJobDescription.trim() };
    mutate((current) => ({ ...current, coverLetters: [entry, ...current.coverLetters].slice(0, 12) }), "Cover letter saved to your library.");
  };

  const printCover = () => {
    if (!cover.text.trim()) { setCoverError("Generate or write a draft before printing."); return; }
    const paragraphs = cover.text.split(/\n{2,}/).map((block) => `<p style="margin:0 0 12px">${escapeHtml(block).replace(/\n/g, "<br>")}</p>`).join("");
    if (!openPrintWindow("Cover letter", `<div class="sheet" style="font-size:12.5px;line-height:1.6;max-width:7.2in">${paragraphs}</div>`)) toast("Your browser blocked the print window. Allow pop-ups, or download the text file instead.", "info");
  };

  return (
    <div>
      <div className="no-print mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs items={[{ id: "builder", label: "Resume builder", icon: <FileText className="h-3.5 w-3.5" /> }, { id: "cover", label: "Cover letter", icon: <Mail className="h-3.5 w-3.5" /> }]} value={view} onChange={setView} ariaLabel="Resume and cover letter" />
        <p className="text-xs text-muted">Everything here uses only the facts you type. Nothing is invented for you.</p>
      </div>

      {view === "builder" && (
        <>
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Editor */}
            <div className="space-y-5 lg:col-span-7">
              <Card className="p-5">
                <h2 className="text-[15px] font-bold text-ink">Contact & summary</h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <Field label="Full name" htmlFor="res-name"><Input id="res-name" value={resume.name} onChange={(event) => setResume((r) => ({ ...r, name: event.target.value }))} placeholder="Alex Rivera" maxLength={100} /></Field>
                  <Field label="Headline" htmlFor="res-headline" optional><Input id="res-headline" value={resume.headline} onChange={(event) => setResume((r) => ({ ...r, headline: event.target.value }))} placeholder="Computer Science student · Sophomore" maxLength={140} /></Field>
                  <Field label="Email" htmlFor="res-email"><Input id="res-email" type="email" value={resume.email} onChange={(event) => setResume((r) => ({ ...r, email: event.target.value }))} placeholder="you@school.edu" maxLength={120} /></Field>
                  <Field label="Phone" htmlFor="res-phone" optional><Input id="res-phone" type="tel" value={resume.phone} onChange={(event) => setResume((r) => ({ ...r, phone: event.target.value }))} placeholder="(555) 010-0199" maxLength={40} /></Field>
                  <Field label="Location" htmlFor="res-location" optional className="sm:col-span-2"><Input id="res-location" value={resume.location} onChange={(event) => setResume((r) => ({ ...r, location: event.target.value }))} placeholder="State University · Open to remote" maxLength={100} /></Field>
                  <Field label="Short summary" htmlFor="res-summary" hint="Two or three sentences about what you study, what you do, and what you want next." className="sm:col-span-2" optional>
                    <Textarea id="res-summary" value={resume.summary} onChange={(event) => setResume((r) => ({ ...r, summary: event.target.value }))} placeholder="Second-year student who likes making tools easier to use…" maxLength={600} />
                  </Field>
                </div>
              </Card>

              <Card className="p-5">
                <SectionTitle title="Education" action={<Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setResume((r) => ({ ...r, education: [...r.education, { id: uid("edu"), school: "", degree: "", dates: "", details: "" }] }))}>Add education</Button>} />
                {resume.education.length === 0 ? <p className="text-sm text-muted">No education added yet. Add your school and degree so recruiters see it first.</p> : (
                  <div className="space-y-3">
                    {resume.education.map((edu) => (
                      <div key={edu.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="School" htmlFor={`edu-school-${edu.id}`}><Input id={`edu-school-${edu.id}`} value={edu.school} onChange={(event) => setResume((r) => ({ ...r, education: r.education.map((item) => item.id === edu.id ? { ...item, school: event.target.value } : item) }))} placeholder="State University" maxLength={120} /></Field>
                          <Field label="Degree or program" htmlFor={`edu-degree-${edu.id}`}><Input id={`edu-degree-${edu.id}`} value={edu.degree} onChange={(event) => setResume((r) => ({ ...r, education: r.education.map((item) => item.id === edu.id ? { ...item, degree: event.target.value } : item) }))} placeholder="B.S. Computer Science" maxLength={120} /></Field>
                          <Field label="Dates" htmlFor={`edu-dates-${edu.id}`} optional><Input id={`edu-dates-${edu.id}`} value={edu.dates} onChange={(event) => setResume((r) => ({ ...r, education: r.education.map((item) => item.id === edu.id ? { ...item, dates: event.target.value } : item) }))} placeholder="2025 – 2029" maxLength={60} /></Field>
                          <Field label="Details" htmlFor={`edu-details-${edu.id}`} optional><Input id={`edu-details-${edu.id}`} value={edu.details} onChange={(event) => setResume((r) => ({ ...r, education: r.education.map((item) => item.id === edu.id ? { ...item, details: event.target.value } : item) }))} placeholder="GPA 3.5 · Dean's List" maxLength={160} /></Field>
                        </div>
                        <div className="mt-2 flex justify-end"><button type="button" className="link text-xs text-danger" onClick={() => setResume((r) => ({ ...r, education: r.education.filter((item) => item.id !== edu.id) }))}>Remove education</button></div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5">
                <SectionTitle title="Experience" action={<Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setResume((r) => ({ ...r, experience: [...r.experience, { id: uid("exp"), role: "", org: "", dates: "", bullets: [""] }] }))}>Add experience</Button>} />
                {resume.experience.length === 0 ? <p className="text-sm text-muted">Add jobs, volunteering, clubs, or research. Short bullet points work best.</p> : (
                  <div className="space-y-3">
                    {resume.experience.map((exp) => (
                      <div key={exp.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Role" htmlFor={`exp-role-${exp.id}`}><Input id={`exp-role-${exp.id}`} value={exp.role} onChange={(event) => setResume((r) => ({ ...r, experience: r.experience.map((item) => item.id === exp.id ? { ...item, role: event.target.value } : item) }))} placeholder="Peer Tutor" maxLength={100} /></Field>
                          <Field label="Organization" htmlFor={`exp-org-${exp.id}`} optional><Input id={`exp-org-${exp.id}`} value={exp.org} onChange={(event) => setResume((r) => ({ ...r, experience: r.experience.map((item) => item.id === exp.id ? { ...item, org: event.target.value } : item) }))} placeholder="Learning Center" maxLength={100} /></Field>
                          <Field label="Dates" htmlFor={`exp-dates-${exp.id}`} optional className="sm:col-span-2"><Input id={`exp-dates-${exp.id}`} value={exp.dates} onChange={(event) => setResume((r) => ({ ...r, experience: r.experience.map((item) => item.id === exp.id ? { ...item, dates: event.target.value } : item) }))} placeholder="Sep 2026 – Present" maxLength={60} /></Field>
                        </div>
                        <Field label="Bullets (one per line)" htmlFor={`exp-bullets-${exp.id}`} hint="Start with an action verb. Add real numbers only where you know them." className="mt-3">
                          <Textarea id={`exp-bullets-${exp.id}`} value={exp.bullets.join("\n")} onChange={(event) => setResume((r) => ({ ...r, experience: r.experience.map((item) => item.id === exp.id ? { ...item, bullets: event.target.value.split("\n") } : item) }))} placeholder={"Tutor 12–15 students each week in introductory programming.\nWrote short practice sets used by 20+ students."} className="min-h-[80px]" />
                        </Field>
                        <div className="mt-2 flex justify-end"><button type="button" className="link text-xs text-danger" onClick={() => setResume((r) => ({ ...r, experience: r.experience.filter((item) => item.id !== exp.id) }))}>Remove experience</button></div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5">
                <SectionTitle title="Projects" action={<Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setResume((r) => ({ ...r, projects: [...r.projects, { id: uid("prj"), name: "", dates: "", bullets: [""] }] }))}>Add project</Button>} />
                {resume.projects.length === 0 ? <p className="text-sm text-muted">Class projects, hackathons, and side builds belong here. Say what you made and what changed.</p> : (
                  <div className="space-y-3">
                    {resume.projects.map((project) => (
                      <div key={project.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Project name" htmlFor={`prj-name-${project.id}`}><Input id={`prj-name-${project.id}`} value={project.name} onChange={(event) => setResume((r) => ({ ...r, projects: r.projects.map((item) => item.id === project.id ? { ...item, name: event.target.value } : item) }))} placeholder="Study Sprint" maxLength={100} /></Field>
                          <Field label="Dates" htmlFor={`prj-dates-${project.id}`} optional><Input id={`prj-dates-${project.id}`} value={project.dates} onChange={(event) => setResume((r) => ({ ...r, projects: r.projects.map((item) => item.id === project.id ? { ...item, dates: event.target.value } : item) }))} placeholder="Spring 2026" maxLength={60} /></Field>
                        </div>
                        <Field label="Bullets (one per line)" htmlFor={`prj-bullets-${project.id}`} className="mt-3">
                          <Textarea id={`prj-bullets-${project.id}`} value={project.bullets.join("\n")} onChange={(event) => setResume((r) => ({ ...r, projects: r.projects.map((item) => item.id === project.id ? { ...item, bullets: event.target.value.split("\n") } : item) }))} className="min-h-[72px]" />
                        </Field>
                        <div className="mt-2 flex justify-end"><button type="button" className="link text-xs text-danger" onClick={() => setResume((r) => ({ ...r, projects: r.projects.filter((item) => item.id !== project.id) }))}>Remove project</button></div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5">
                <h2 className="text-[15px] font-bold text-ink">Skills & awards</h2>
                <div className="mt-4 grid gap-4">
                  <Field label="Skills" htmlFor="res-skills" hint="Separate with commas. Include tools, languages, and strengths you could talk about in an interview.">
                    <Input id="res-skills" value={resume.skills.join(", ")} onChange={(event) => setResume((r) => ({ ...r, skills: event.target.value.split(",").map((item) => item.trimStart()) }))} placeholder="Python, JavaScript, React, Figma" />
                  </Field>
                  <Field label="Awards & activities" htmlFor="res-awards" hint="Separate with commas. Scholarships, honors, leadership, or notable volunteer work." optional>
                    <Input id="res-awards" value={resume.awards.join(", ")} onChange={(event) => setResume((r) => ({ ...r, awards: event.target.value.split(",").map((item) => item.trimStart()) }))} placeholder="Dean's List, Hackathon finalist" />
                  </Field>
                </div>
              </Card>
            </div>

            {/* Preview */}
            <div className="lg:col-span-5">
              <div className="space-y-4 lg:sticky lg:top-24">
                <Card className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1" role="group" aria-label="Resume template">
                      {(["classic", "modern", "compact"] as ResumeTemplate[]).map((option) => (
                        <button key={option} type="button" aria-pressed={template === option} onClick={() => mutate((current) => ({ ...current, resumeTemplate: option }))} className={cn("rounded-full px-3 py-1.5 text-xs font-semibold capitalize transition", template === option ? "bg-ink text-paper" : "text-muted hover:bg-ink/[0.06] hover:text-ink")}>{option}</button>
                      ))}
                    </div>
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="secondary" icon={<Printer className="h-3.5 w-3.5" />} onClick={printResume}>Print / PDF</Button>
                      <Button size="sm" variant="ghost" icon={<Download className="h-3.5 w-3.5" />} onClick={downloadResumeText}>Text</Button>
                    </div>
                  </div>
                </Card>
                <div className="overflow-x-auto rounded-2xl border border-line bg-paper p-3 sm:p-4">
                  <ResumePreview resume={resume} template={template} />
                </div>
                <p className="px-1 text-[11px] leading-relaxed text-muted">Print opens a clean print view. Save it as a PDF in the print dialog. One page is ideal for most student resumes.</p>
              </div>
            </div>
          </div>

          {/* AI feedback & per-job tailoring */}
          <Card className="mt-5 p-5 sm:p-6">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="section-label">AI resume feedback & tailoring</p>
                <h2 className="mt-1 font-display text-2xl leading-tight text-ink">Check your fit for a specific job</h2>
                <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">Paste a job description to see keyword overlap, structure issues, and questions to ask yourself. The AI uses only facts already in your resume, and anything it suggests that is not in your resume is flagged below.</p>
              </div>
              <Pill tone="lemon" className="shrink-0">Never invents experience</Pill>
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <label htmlFor="job-description" className="label">Job description (optional, but needed for tailoring)</label>
                <Textarea id="job-description" value={jobDescription} onChange={(event) => setJobDescription(event.target.value)} placeholder="Paste the posting here: responsibilities, required skills, and keywords…" className="min-h-[170px]" maxLength={12_000} />
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button loading={feedbackBusy} icon={!feedbackBusy ? <Sparkles className="h-4 w-4" /> : undefined} onClick={runResumeFeedback}>{feedbackBusy ? "Reviewing…" : jobDescription.trim() ? "Check fit & tailor" : "Get resume feedback"}</Button>
                  <span className="text-xs text-muted">Only the resume text above and this posting are sent.</span>
                </div>
                {feedbackError && <p className="error-text" role="alert">{feedbackError}</p>}
              </div>
              <div className="lg:col-span-7">
                {!feedback && !feedbackBusy && (
                  <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-paper/40 px-5 py-8 text-center">
                    <span className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Target className="h-5 w-5" aria-hidden="true" /></span>
                    <p className="text-sm font-semibold text-ink">Feedback shows up here</p>
                    <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">You’ll get a structure score, strengths, issues, missing job keywords, and tailoring suggestions. Suggested facts not found in your resume are flagged so you never accidentally claim something untrue.</p>
                  </div>
                )}
                {feedback && (
                  <div className="rounded-2xl border border-line bg-paper/40 p-4 sm:p-5" aria-live="polite">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Structure score</p>
                        <p className="mt-0.5 font-display text-4xl leading-none text-ink">{Math.round(feedback.score)}<span className="font-sans text-sm font-semibold text-muted">/100</span></p>
                      </div>
                      <ProgressBar value={feedback.score} className="mt-2 sm:mt-3 sm:w-48" label="Resume feedback score" />
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-ink">{feedback.summary}</p>
                    {feedbackMock && <p className="mt-2 text-[11px] text-muted">Mock AI check: it looks at structure, action verbs, numbers, and keyword overlap. Add a real AI key on the server for a deeper review.</p>}
                    {feedback.strengths && feedback.strengths.length > 0 && (
                      <div className="mt-4">
                        <p className="text-xs font-bold text-ink">What works</p>
                        <ul className="mt-1.5 space-y-1 text-sm leading-relaxed text-ink/85">{feedback.strengths.map((item, i) => <li key={i} className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> {item}</li>)}</ul>
                      </div>
                    )}
                    {feedback.issues && feedback.issues.length > 0 && (
                      <div className="mt-4">
                        <p className="text-xs font-bold text-ink">Fix these</p>
                        <ul className="mt-1.5 space-y-1 text-sm leading-relaxed text-ink/85">{feedback.issues.map((item, i) => <li key={i} className="flex gap-2"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" /> {item}</li>)}</ul>
                      </div>
                    )}
                    {feedback.missingKeywords && feedback.missingKeywords.length > 0 && (
                      <div className="mt-4">
                        <p className="text-xs font-bold text-ink">Words in the posting that are not in your resume</p>
                        <p className="mt-0.5 text-[11px] text-muted">Add only the ones that honestly describe work you did. Never list a skill you cannot discuss.</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">{feedback.missingKeywords.slice(0, 14).map((word) => <Pill key={word} tone="muted">{word}</Pill>)}</div>
                      </div>
                    )}
                    {feedback.tailoringSuggestions && feedback.tailoringSuggestions.length > 0 && (
                      <div className="mt-4">
                        <p className="text-xs font-bold text-ink">Tailoring suggestions</p>
                        <ul className="mt-1.5 space-y-2 text-sm leading-relaxed text-ink/85">
                          {feedback.tailoringSuggestions.map((suggestion, i) => {
                            const unsupported = findUnsupportedFacts(suggestion, resumeToText(resume));
                            return (
                              <li key={i}>
                                <p className="flex gap-2"><ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" /> {suggestion}</p>
                                {unsupported.length > 0 && (
                                  <p className="ml-5 mt-1 flex items-start gap-1.5 rounded-lg bg-coral/10 px-2.5 py-1.5 text-[11px] font-medium leading-relaxed text-ink">
                                    <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-coral" aria-hidden="true" />
                                    Not in your resume: {unsupported.join(", ")}. Only add it if it is true, and write the real detail yourself.
                                  </p>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                    {feedback.questions && feedback.questions.length > 0 && (
                      <div className="mt-4">
                        <p className="text-xs font-bold text-ink">Questions to strengthen it</p>
                        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted">{feedback.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </Card>
        </>
      )}

      {view === "cover" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            <Card className="p-5 sm:p-6">
              <h2 className="text-[15px] font-bold text-ink">Target role</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">Blue Book builds a first draft from facts in your resume: your summary, experience bullets, projects, and matching skills. It leaves bracketed prompts where only you can add the personal detail.</p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label="Company" htmlFor="cl-company"><Input id="cl-company" value={cover.company} onChange={(event) => { setCover({ company: event.target.value }); setCoverError(""); }} placeholder="Northstar Labs" maxLength={100} /></Field>
                <Field label="Role" htmlFor="cl-role"><Input id="cl-role" value={cover.role} onChange={(event) => { setCover({ role: event.target.value }); setCoverError(""); }} placeholder="Software Engineering Intern" maxLength={100} /></Field>
                <Field label="Job description or key requirements" htmlFor="cl-job" hint="Used to pick which of your real skills to mention and to check fit." className="sm:col-span-2" optional>
                  <Textarea id="cl-job" value={coverJobDescription} onChange={(event) => setCoverJobDescription(event.target.value)} placeholder="Paste the posting here…" className="min-h-[110px]" maxLength={8000} />
                </Field>
              </div>
              {coverError && <p className="error-text" role="alert">{coverError}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button icon={<Sparkles className="h-4 w-4" />} onClick={generateCover}>Generate draft from my resume</Button>
                <Button variant="secondary" loading={coverBusy} icon={!coverBusy ? <CheckCircle2 className="h-4 w-4" /> : undefined} onClick={checkCover}>Get feedback</Button>
              </div>
            </Card>

            <Card className="p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-bold text-ink">Your draft</h2>
                <span className="text-[11px] text-muted">{(cover.text.match(/\b[\w'-]+\b/g) ?? []).length} words · edit freely</span>
              </div>
              <label htmlFor="cl-text" className="sr-only">Cover letter draft</label>
              <Textarea id="cl-text" value={cover.text} onChange={(event) => setCover({ text: event.target.value })} placeholder="Click “Generate draft from my resume”, or write your own letter here. You always edit before copying or sending." className="mt-3 min-h-[360px] font-[inherit] leading-relaxed" maxLength={12_000} />
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => { if (cover.text.trim()) void copyText(cover.text, toast, "Cover letter copied."); }}>Copy</Button>
                <Button size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={() => { if (!cover.text.trim()) { setCoverError("Generate or write a draft before downloading."); return; } downloadBlob(`${safeFilename(cover.company || "cover-letter")}-cover-letter.txt`, cover.text); }}>Download .txt</Button>
                <Button size="sm" variant="secondary" icon={<Printer className="h-3.5 w-3.5" />} onClick={printCover}>Print / PDF</Button>
                <Button size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={saveLetter}>Save draft</Button>
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-muted">Blue Book never sends email or applications for you. Check every claim and replace bracketed prompts before you send.</p>
            </Card>

            {coverFeedback && (
              <Card className="p-5 sm:p-6" aria-live="polite">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[15px] font-bold text-ink">Cover letter feedback</h2>
                  <Pill tone={coverFeedback.score >= 75 ? "success" : "lemon"}>{Math.round(coverFeedback.score)}/100</Pill>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-ink">{coverFeedback.summary}</p>
                {coverMock && <p className="mt-1.5 text-[11px] text-muted">Mock feedback checks length and structure only.</p>}
                {coverFeedback.strengths && coverFeedback.strengths.length > 0 && (
                  <ul className="mt-3 space-y-1 text-sm leading-relaxed text-ink/85">{coverFeedback.strengths.map((item, i) => <li key={i} className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> {item}</li>)}</ul>
                )}
                {coverFeedback.issues && coverFeedback.issues.length > 0 && (
                  <div className="mt-3">
                    <p className="text-xs font-bold text-ink">Fix these</p>
                    <ul className="mt-1 space-y-1 text-sm leading-relaxed text-ink/85">{coverFeedback.issues.map((item, i) => <li key={i} className="flex gap-2"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" /> {item}</li>)}</ul>
                  </div>
                )}
                {coverFeedback.questions && coverFeedback.questions.length > 0 && (
                  <div className="mt-3">
                    <p className="text-xs font-bold text-ink">Ask yourself</p>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted">{coverFeedback.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
                  </div>
                )}
              </Card>
            )}
          </div>

          <aside className="space-y-4 lg:col-span-5">
            <Card className="p-5">
              <SectionTitle title="Saved drafts" description="Kept in your encrypted notebook." />
              {state.coverLetters.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
                  <p className="text-sm font-semibold text-ink">No saved drafts yet</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">Use “Save draft” to keep a version for each job so you can compare and reuse the good parts.</p>
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {state.coverLetters.map((letter) => (
                    <li key={letter.id} className="rounded-xl border border-line bg-paper/40 p-3.5">
                      <p className="text-sm font-bold text-ink">{letter.role || "Role"}{letter.company ? <span className="font-normal text-muted"> · {letter.company}</span> : null}</p>
                      <p className="mt-0.5 text-[11px] text-muted">Saved {timeAgo(letter.createdAt)} · {letter.text.split(/\s+/).filter(Boolean).length} words</p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => { setCover({ company: letter.company, role: letter.role, text: letter.text, jobDescription: letter.jobDescription }); setCoverJobDescription(letter.jobDescription); setCoverFeedback(null); toast("Draft loaded.", "info"); }}>Load</Button>
                        <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copyText(letter.text, toast, "Copied.")}>Copy</Button>
                        <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => mutate((current) => ({ ...current, coverLetters: current.coverLetters.filter((item) => item.id !== letter.id) }), "Saved draft deleted.")}>Delete</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <InlineNotice tone="info">
              <strong className="font-semibold">A strong one-page letter has four moves:</strong> name the role and company, give one true example that proves fit, connect it to what they need, and ask for a next step. Delete any sentence you could swap into another application without changing it.
            </InlineNotice>
          </aside>
        </div>
      )}
    </div>
  );
}

/* =========================== INTERVIEWS TAB ========================== */

interface InterviewFeedback { score: number; strengths: string[]; improvements: string[]; outline: string }
interface InterviewRound { question: string; answer: string; feedback: InterviewFeedback | null; index: number }
interface InterviewSession {
  track: "behavioral" | "technical"; role: string; mode: "text" | "voice";
  question: string; index: number; answer: string; feedback: InterviewFeedback | null; done: boolean; rounds: InterviewRound[];
}

type SpeechRecognitionLike = {
  continuous: boolean; interimResults: boolean; lang: string;
  start: () => void; stop: () => void; abort?: () => void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

function InterviewsTab({ state, mutate, toast }: { state: CareerState; mutate: Mutate; toast: Toast }) {
  const [track, setTrack] = useState<"behavioral" | "technical">("behavioral");
  const [role, setRole] = useState("");
  const [mode, setMode] = useState<"text" | "voice">("text");
  const [session, setSession] = useState<InterviewSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  const recognitionSupported = typeof window !== "undefined" && Boolean((window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition);

  useEffect(() => () => {
    try { recRef.current?.stop(); } catch { /* ignore */ }
    stopSpeaking();
  }, []);

  const startInterview = async () => {
    setError("");
    setBusy(true);
    setListening(false);
    stopSpeaking();
    try {
      const response = await api<{ result: { question: string; questionIndex: number } }>("/api/ai/task", { method: "POST", body: { task: "interview_turn", payload: { track, role: role.trim(), index: 0, answer: "" }, includeContext: false } });
      setSession({ track, role: role.trim(), mode, question: response.result.question, index: 0, answer: "", feedback: null, done: false, rounds: [] });
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  const stopVoice = () => {
    try { recRef.current?.stop(); } catch { /* ignore */ }
    setListening(false);
  };

  const startVoice = () => {
    if (!recognitionSupported) { toast("Voice input is not supported in this browser. Type your answer instead.", "info"); return; }
    if (!session) return;
    const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;
    try {
      const recognition = new Ctor();
      recRef.current = recognition;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-US";
      let base = session.answer ? `${session.answer.trim()} ` : "";
      recognition.onresult = (event) => {
        let finalText = "";
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i][0]?.transcript ?? "";
          if (event.results[i].isFinal) finalText += piece;
          else interim += piece;
        }
        if (finalText) base = `${base}${finalText.trim()} `;
        const nextAnswer = `${base}${interim}`.trim();
        setSession((current) => current ? { ...current, answer: nextAnswer } : current);
      };
      recognition.onerror = (event) => {
        setListening(false);
        if (event.error === "not-allowed" || event.error === "service-not-allowed") toast("Microphone permission was blocked. Allow it in your browser, or type your answer.", "info");
        else if (event.error !== "no-speech" && event.error !== "aborted") toast("Voice input stopped. You can type the rest.", "info");
      };
      recognition.onend = () => setListening(false);
      recognition.start();
      setListening(true);
    } catch {
      setListening(false);
      toast("Could not start voice input. Type your answer instead.", "info");
    }
  };

  const submitAnswer = async () => {
    if (!session) return;
    const answer = session.answer.trim();
    if (answer.length < 10) { setError("Add a real answer first — at least a sentence or two. If you are stuck, say what you would do first."); return; }
    setError("");
    setBusy(true);
    stopVoice();
    try {
      const response = await api<{ result: { question: string; questionIndex: number; done: boolean; total?: number; feedback: InterviewFeedback | null } }>("/api/ai/task", {
        method: "POST",
        body: { task: "interview_turn", payload: { track: session.track, role: session.role, index: session.index, answer }, includeContext: false },
      });
      const result = response.result;
      const round: InterviewRound = { question: session.question, answer, feedback: result.feedback, index: session.index };
      const rounds = [...session.rounds.filter((item) => item.index !== session.index), round].sort((a, b) => a.index - b.index);
      setSession({ ...session, question: result.question, index: result.questionIndex, answer: "", feedback: result.feedback, done: Boolean(result.done), rounds });

      if (result.feedback && result.done) {
        const scored = rounds.map((item) => item.feedback).filter((item): item is InterviewFeedback => Boolean(item));
        const average = scored.length > 0 ? Math.round(scored.reduce((sum, item) => sum + item.score, 0) / scored.length) : 0;
        const entry: InterviewHistoryEntry = { id: uid("int"), track: session.track, role: session.role, average, rounds: rounds.length, takenAt: new Date().toISOString() };
        mutate((current) => ({ ...current, interviewHistory: [entry, ...current.interviewHistory].slice(0, 20) }));
      }
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  const retryRound = (round: InterviewRound) => {
    if (!session) return;
    stopVoice();
    stopSpeaking();
    setError("");
    setSession({ ...session, question: round.question, index: round.index, answer: "", feedback: null, done: false, rounds: session.rounds.filter((item) => item.index !== round.index) });
  };

  const restartQuestion = () => {
    if (!session) return;
    stopVoice();
    stopSpeaking();
    setError("");
    setBusy(true);
    void (async () => {
      try {
        const response = await api<{ result: { question: string; questionIndex: number } }>("/api/ai/task", { method: "POST", body: { task: "interview_turn", payload: { track: session.track, role: session.role, index: session.index, answer: "" }, includeContext: false } });
        setSession({ ...session, question: response.result.question, answer: "", feedback: null, done: false });
      } catch (err) {
        const message = errorMessage(err);
        if (message) setError(message);
      } finally {
        setBusy(false);
      }
    })();
  };

  const scoredRounds = session ? session.rounds.map((round) => round.feedback).filter((item): item is InterviewFeedback => Boolean(item)) : [];
  const average = scoredRounds.length > 0 ? Math.round(scoredRounds.reduce((sum, item) => sum + item.score, 0) / scoredRounds.length) : 0;
  const totalRounds = Math.max(4, session ? session.rounds.length + (session.done ? 0 : 1) : 4);
  const lastRound = session && session.feedback ? session.rounds[session.rounds.length - 1] : null;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-8">
        {!session && (
          <Card className="p-5 sm:p-6">
            <p className="section-label">Practice interview</p>
            <h2 className="mt-1 font-display text-3xl leading-none text-ink">Rehearse out loud, or type it out.</h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">Pick a track, answer one question at a time, and get a score with strengths, improvements, and a stronger answer outline. Questions are original and generic; the AI never invents experience for you.</p>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <p className="label">Interview track</p>
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Interview track">
                  {(["behavioral", "technical"] as const).map((option) => (
                    <button key={option} type="button" aria-pressed={track === option} onClick={() => setTrack(option)} className={cn("rounded-xl border-2 px-3 py-2.5 text-left text-sm font-semibold capitalize transition", track === option ? "border-primary bg-primary/[0.06] text-ink" : "border-line bg-paper/40 text-muted hover:border-primary/35 hover:text-ink")}>
                      {option === "behavioral" ? "Behavioral (STAR)" : "Technical & problem solving"}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="label">Answer mode</p>
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Answer mode">
                  {(["text", "voice"] as const).map((option) => (
                    <button key={option} type="button" aria-pressed={mode === option} onClick={() => setMode(option)} className={cn("inline-flex items-center justify-center gap-1.5 rounded-xl border-2 px-3 py-2.5 text-sm font-semibold capitalize transition", mode === option ? "border-primary bg-primary/[0.06] text-ink" : "border-line bg-paper/40 text-muted hover:border-primary/35 hover:text-ink")}>
                      {option === "voice" ? <Mic className="h-3.5 w-3.5" aria-hidden="true" /> : <Pencil className="h-3.5 w-3.5" aria-hidden="true" />} {option}
                    </button>
                  ))}
                </div>
              </div>
              <Field label="Role or field you are preparing for" htmlFor="interview-role" hint="Optional. For example: software engineering intern, research assistant, retail supervisor." className="sm:col-span-2" optional>
                <Input id="interview-role" value={role} onChange={(event) => setRole(event.target.value)} placeholder="Software engineering intern" maxLength={100} />
              </Field>
            </div>
            {mode === "voice" && !recognitionSupported && (
              <InlineNotice tone="warning" className="mt-4">Voice input is not available in this browser (it works best in Chrome and Edge). You can still read questions aloud and type your answer.</InlineNotice>
            )}
            {mode === "voice" && recognitionSupported && (
              <InlineNotice tone="info" className="mt-4">Voice mode uses your browser’s speech-to-text. Speak in a quiet place and check the transcript before submitting. You can edit the text before you send it.</InlineNotice>
            )}
            {error && <p className="error-text" role="alert">{error}</p>}
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button size="lg" loading={busy} icon={!busy ? <MessageSquare className="h-4 w-4" /> : undefined} onClick={startInterview}>{busy ? "Getting your first question…" : "Begin mock interview"}</Button>
              <span className="text-xs text-muted">4 questions · about 10–15 minutes · nothing is shared with employers.</span>
            </div>
            {state.interviewHistory.length > 0 && (
              <div className="mt-6 border-t border-line pt-4">
                <p className="text-xs font-bold text-ink">Recent practice</p>
                <ul className="mt-2 space-y-1.5">
                  {state.interviewHistory.slice(0, 5).map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-2 rounded-xl bg-paper/60 px-3 py-2 text-xs">
                      <span className="min-w-0 truncate font-medium capitalize text-ink">{entry.track}{entry.role ? ` · ${entry.role}` : ""} <span className="font-normal text-muted">· {timeAgo(entry.takenAt)}</span></span>
                      <Pill tone={entry.average >= 75 ? "success" : entry.average >= 55 ? "lemon" : "muted"}>{entry.average}/100</Pill>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        )}

        {session && !session.done && (
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone="primary" className="capitalize">{session.track}</Pill>
                {session.role && <Pill tone="muted">{session.role}</Pill>}
                <Pill tone="muted" className="capitalize">{session.mode} mode</Pill>
              </div>
              <button type="button" className="link text-xs" onClick={() => { stopVoice(); stopSpeaking(); setSession(null); setError(""); }}>Leave interview</button>
            </div>
            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-muted"><span>Question {Math.min(session.index + 1, totalRounds)} of {totalRounds}</span><span>{busy ? "Interviewer is thinking…" : "Take your time"}</span></div>
              <ProgressBar value={(session.index / totalRounds) * 100} label="Interview progress" />
            </div>
            <div className="card-ink mt-5 p-5">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">Interviewer</p>
              <p className="mt-2 font-display text-[1.7rem] leading-[1.15] text-white sm:text-[2rem]">{session.question}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20" onClick={() => { stopSpeaking(); if (!speak(session.question, { rate: 0.98 })) toast("Read-aloud is not supported in this browser.", "info"); }}>
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" /> Read question aloud
                </button>
                <button type="button" className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20" onClick={() => { stopSpeaking(); setSession({ ...session, answer: "", feedback: null }); }}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Start over on this question
                </button>
              </div>
            </div>

            {lastRound && session.feedback && !session.done && (
              <FeedbackCard question={lastRound.question} answer={lastRound.answer} feedback={session.feedback} onRetry={() => retryRound(lastRound)} />
            )}

            <div className="mt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="interview-answer" className="label mb-0">Your answer</label>
                {session.mode === "voice" && (
                  recognitionSupported ? (
                    <button type="button" onClick={() => { if (listening) stopVoice(); else startVoice(); }} aria-pressed={listening} className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition", listening ? "border-danger/30 bg-danger/10 text-danger" : "border-line bg-paper text-ink hover:border-primary/40")}>
                      {listening ? <MicOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Mic className="h-3.5 w-3.5" aria-hidden="true" />} {listening ? "Stop voice input" : "Speak answer"}
                    </button>
                  ) : <span className="text-[11px] font-medium text-muted">Voice input not supported — type instead</span>
                )}
              </div>
              <Textarea id="interview-answer" value={session.answer} onChange={(event) => { setSession({ ...session, answer: event.target.value }); setError(""); }} placeholder="Answer as you would in the room. A story with a situation, what you did, and how it turned out works well." className="mt-2 min-h-[170px]" maxLength={6000} />
              {listening && <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-primary"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" /> Listening… speak at a normal pace, then stop voice input to review the transcript.</p>}
              {error && <p className="error-text" role="alert">{error}</p>}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-muted">{(session.answer.match(/\b[\w'-]+\b/g) ?? []).length} words · aim for 45–90 words with one real example.</span>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={restartQuestion} disabled={busy}>Reset question</Button>
                  <Button loading={busy} icon={!busy ? <Send className="h-4 w-4" /> : undefined} onClick={submitAnswer}>{session.index + 1 >= totalRounds ? "Submit final answer" : "Submit answer"}</Button>
                </div>
              </div>
            </div>
          </Card>
        )}

        {session && session.done && (
          <Card className="p-5 sm:p-6">
            <p className="section-label">Interview complete</p>
            <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
              <h2 className="font-display text-4xl leading-none text-ink">Nice work showing up.</h2>
              <div className="text-right">
                <p className="font-display text-5xl leading-none text-primary">{average}<span className="font-sans text-sm font-semibold text-muted">/100</span></p>
                <p className="text-[11px] font-semibold text-muted">Average across {scoredRounds.length} answer{scoredRounds.length === 1 ? "" : "s"}</p>
              </div>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-muted">This score is a practice signal, not a verdict. Read the outlines below, then retry the answer that felt weakest.</p>
            <div className="mt-4 space-y-3">
              {session.rounds.map((round) => (
                <div key={round.index} className="rounded-2xl border border-line bg-paper/40 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 text-sm font-bold text-ink">Q{round.index + 1}. {round.question}</p>
                    {round.feedback && <Pill tone={round.feedback.score >= 75 ? "success" : round.feedback.score >= 55 ? "lemon" : "danger"}>{round.feedback.score}/100</Pill>}
                  </div>
                  {round.feedback && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-success">What worked</p>
                        <ul className="mt-1 space-y-1 text-sm leading-relaxed text-ink/85">{round.feedback.strengths.map((item, i) => <li key={i}>• {item}</li>)}</ul>
                      </div>
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-warning">Next time</p>
                        <ul className="mt-1 space-y-1 text-sm leading-relaxed text-ink/85">{round.feedback.improvements.map((item, i) => <li key={i}>• {item}</li>)}</ul>
                      </div>
                    </div>
                  )}
                  {round.feedback?.outline && <p className="mt-3 rounded-xl bg-surface px-3 py-2 text-xs leading-relaxed text-muted"><strong className="font-semibold text-ink">A stronger outline:</strong> {round.feedback.outline}</p>}
                  <div className="mt-3"><Button size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => retryRound(round)}>Retry this question</Button></div>
                </div>
              ))}
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button icon={<MessageSquare className="h-4 w-4" />} onClick={() => { setSession(null); setError(""); }}>Start a new interview</Button>
              <Button variant="secondary" onClick={() => { stopVoice(); stopSpeaking(); setSession(null); setError(""); }}>Back to setup</Button>
            </div>
          </Card>
        )}
      </div>

      <aside className="space-y-4 lg:col-span-4">
        <Card className="p-5">
          <p className="section-label">How scoring works</p>
          <p className="mt-2 text-xs leading-relaxed text-muted">With the current AI provider, each answer gets feedback on detail, structure, and concrete results. A strong answer usually: states the situation in one line, spends most of the time on what you did, and ends with a result or lesson.</p>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-muted">
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Use real examples from your resume and life.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Quantify only what you can stand behind.</li>
            <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Keep answers to about 60–90 seconds spoken.</li>
          </ul>
        </Card>
        <InlineNotice tone="mock">
          <strong className="font-semibold">Honest limits.</strong> The mock provider scores length, structure words, and numbers using simple rules. It does not understand the quality of your story. Add a real AI key on the server for richer feedback. Neither is a hiring decision.
        </InlineNotice>
      </aside>
    </div>
  );
}

function FeedbackCard({ question, answer, feedback, onRetry }: { question: string; answer: string; feedback: InterviewFeedback; onRetry: () => void }) {
  return (
    <div className="mt-5 rounded-2xl border border-line bg-paper/50 p-4 sm:p-5" aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Feedback on your last answer</p>
          <p className="mt-0.5 line-clamp-1 text-xs font-semibold text-muted">“{question}”</p>
        </div>
        <Pill tone={feedback.score >= 75 ? "success" : feedback.score >= 55 ? "lemon" : "danger"}>{feedback.score}/100</Pill>
      </div>
      <p className="mt-3 rounded-xl bg-surface px-3 py-2 text-xs leading-relaxed text-muted"><strong className="font-semibold text-ink">You said:</strong> {answer.length > 220 ? `${answer.slice(0, 220)}…` : answer}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-success">What worked</p>
          <ul className="mt-1 space-y-1 text-sm leading-relaxed text-ink/85">{feedback.strengths.map((item, i) => <li key={i}>• {item}</li>)}</ul>
        </div>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-warning">Next time</p>
          <ul className="mt-1 space-y-1 text-sm leading-relaxed text-ink/85">{feedback.improvements.map((item, i) => <li key={i}>• {item}</li>)}</ul>
        </div>
      </div>
      {feedback.outline && <p className="mt-3 rounded-xl bg-surface px-3 py-2 text-xs leading-relaxed text-muted"><strong className="font-semibold text-ink">A stronger outline:</strong> {feedback.outline}</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">The next question is waiting below when you’re ready.</p>
        <Button size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={onRetry}>Retry that answer</Button>
      </div>
    </div>
  );
}

/* ========================== APPLICATIONS TAB ========================= */

function statusLabel(status: AppStatus): string {
  return APP_STATUSES.find((item) => item.value === status)?.label ?? status;
}

function followUpBucket(iso: string): "overdue" | "today" | "upcoming" {
  const due = new Date(iso).getTime();
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(); end.setHours(23, 59, 59, 999);
  if (due < start.getTime()) return "overdue";
  if (due <= end.getTime()) return "today";
  return "upcoming";
}

function ApplicationsTab({ state, mutate, toast }: { state: CareerState; mutate: Mutate; toast: Toast }) {
  const [filter, setFilter] = useState<"all" | "active" | "closed">("all");
  const [modal, setModal] = useState<{ open: boolean; editing: Application | null }>({ open: false, editing: null });
  const [form, setForm] = useState({ company: "", role: "", status: "saved" as AppStatus, appliedAt: isoToday(), contact: "", followUpAt: "", notes: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<Application | null>(null);

  const openModal = (editing: Application | null) => {
    setErrors({});
    setForm(editing ? { company: editing.company, role: editing.role, status: editing.status, appliedAt: editing.appliedAt || isoToday(), contact: editing.contact, followUpAt: toLocalInput(editing.followUpAt), notes: editing.notes } : { company: "", role: "", status: "saved", appliedAt: isoToday(), contact: "", followUpAt: "", notes: "" });
    setModal({ open: true, editing });
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!form.company.trim()) nextErrors.company = "Add the company or organization name.";
    if (!form.role.trim()) nextErrors.role = "Add the role or position title.";
    if (Object.keys(nextErrors).length > 0) { setErrors(nextErrors); return; }
    const now = new Date().toISOString();
    const followUpAt = fromLocalInput(form.followUpAt);
    if (modal.editing) {
      const editing = modal.editing;
      const statusChanged = editing.status !== form.status;
      const history = statusChanged ? [...editing.history, { at: now, label: `Status moved to ${statusLabel(form.status)}` }] : editing.history;
      mutate((current) => ({
        ...current,
        applications: current.applications.map((app) => app.id === editing.id ? {
          ...app, company: form.company.trim(), role: form.role.trim(), status: form.status, appliedAt: form.appliedAt,
          contact: form.contact.trim(), followUpAt, followUpDone: followUpAt && followUpAt === app.followUpAt ? app.followUpDone : false, notes: form.notes.trim(), history,
        } : app),
      }), "Application updated.");
    } else {
      const entry: Application = {
        id: uid("app"), company: form.company.trim(), role: form.role.trim(), status: form.status, appliedAt: form.appliedAt,
        contact: form.contact.trim(), followUpAt, followUpDone: false, notes: form.notes.trim(), history: [{ at: now, label: statusLabel(form.status) }],
      };
      mutate((current) => ({ ...current, applications: [entry, ...current.applications] }), "Application added.");
    }
    setModal({ open: false, editing: null });
  };

  const changeStatus = (app: Application, status: AppStatus) => {
    if (status === app.status) return;
    mutate((current) => ({
      ...current,
      applications: current.applications.map((item) => item.id === app.id ? { ...item, status, history: [...item.history, { at: new Date().toISOString(), label: `Status moved to ${statusLabel(status)}` }] } : item),
    }), `Marked as ${statusLabel(status)}.`);
  };

  const markFollowUp = (app: Application) => {
    if (!app.followUpAt) return;
    mutate((current) => ({
      ...current,
      applications: current.applications.map((item) => item.id === app.id ? { ...item, followUpDone: true, history: [...item.history, { at: new Date().toISOString(), label: "Follow-up sent" }] } : item),
    }), "Follow-up logged.");
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    mutate((current) => ({ ...current, applications: current.applications.filter((item) => item.id !== deleteTarget.id) }), "Application removed.");
    setDeleteTarget(null);
  };

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    APP_STATUSES.forEach((status) => { map[status.value] = 0; });
    state.applications.forEach((app) => { map[app.status] = (map[app.status] ?? 0) + 1; });
    return map;
  }, [state.applications]);

  const followUps = useMemo(() => state.applications
    .filter((app) => app.followUpAt && !app.followUpDone && !CLOSED_STATUSES.includes(app.status))
    .map((app) => ({ app, bucket: followUpBucket(app.followUpAt as string) }))
    .sort((a, b) => new Date(a.app.followUpAt as string).getTime() - new Date(b.app.followUpAt as string).getTime()), [state.applications]);

  const visible = state.applications.filter((app) => filter === "all" ? true : filter === "closed" ? CLOSED_STATUSES.includes(app.status) : !CLOSED_STATUSES.includes(app.status));
  const overdueCount = followUps.filter((item) => item.bucket === "overdue").length;

  return (
    <div>
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[{ label: "Active", value: state.applications.filter((app) => !CLOSED_STATUSES.includes(app.status)).length, tone: "bg-primary text-primary-ink" }, { label: "Interviewing", value: counts.interview ?? 0, tone: "bg-lemon text-[#12151f]" }, { label: "Offers", value: counts.offer ?? 0, tone: "bg-mint/60 text-[#12151f]" }, { label: "Follow-ups due", value: followUps.length, tone: overdueCount > 0 ? "bg-coral/20 text-ink" : "bg-surface text-ink" }].map((tile) => (
          <div key={tile.label} className={cn("rounded-2xl border border-line p-4", tile.tone)}>
            <p className="font-display text-4xl leading-none">{tile.value}</p>
            <p className="mt-1.5 text-[11px] font-bold uppercase tracking-[0.12em] opacity-70">{tile.label}</p>
          </div>
        ))}
      </div>

      {followUps.length > 0 && (
        <Card className="mb-5 border-coral/30 p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold text-ink">Follow-ups</h2>
              <p className="mt-0.5 text-xs text-muted">A short, polite nudge is normal and helps. Blue Book reminds you; it never sends the message for you.</p>
            </div>
            <Link to="/emails" className="btn-secondary btn-sm"><Mail className="h-3.5 w-3.5" /> Draft an email</Link>
          </div>
          <ul className="mt-3 space-y-2">
            {followUps.map(({ app, bucket }) => (
              <li key={app.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-paper/50 px-3.5 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink">{app.company} · {app.role}</p>
                  <p className="mt-0.5 text-xs text-muted">{bucket === "overdue" ? "Was due " : bucket === "today" ? "Due today · " : "Planned for "}{formatDateTime(app.followUpAt)}{app.contact ? ` · ${app.contact}` : ""}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {bucket === "overdue" && <Pill tone="danger">Overdue</Pill>}
                  {bucket === "today" && <Pill tone="lemon">Today</Pill>}
                  <Button size="sm" variant="secondary" icon={<Check className="h-3.5 w-3.5" />} onClick={() => markFollowUp(app)}>Mark sent</Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-full border border-line bg-surface p-1" role="group" aria-label="Filter applications">
          {([{ id: "all", label: "All" }, { id: "active", label: "Active" }, { id: "closed", label: "Closed" }] as const).map((option) => (
            <button key={option.id} type="button" aria-pressed={filter === option.id} onClick={() => setFilter(option.id)} className={cn("rounded-full px-3.5 py-1.5 text-xs font-semibold transition", filter === option.id ? "bg-ink text-paper" : "text-muted hover:text-ink")}>{option.label}</button>
          ))}
        </div>
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => openModal(null)}>Add application</Button>
      </div>

      {state.applications.length === 0 ? (
        <EmptyState icon={<Briefcase className="h-6 w-6" />} title="No applications tracked yet" description="Add an internship, campus job, or research role you are going for. Follow-up reminders and a status history help you stay on top of it without spreadsheets." action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => openModal(null)}>Add your first application</Button>} />
      ) : visible.length === 0 ? (
        <EmptyState icon={<Briefcase className="h-6 w-6" />} title={`No ${filter} applications`} description="Try a different filter, or add a new application." action={<Button variant="secondary" onClick={() => setFilter("all")}>Show all</Button>} />
      ) : (
        <div className="space-y-3">
          {visible.map((app) => {
            const bucket = app.followUpAt && !app.followUpDone && !CLOSED_STATUSES.includes(app.status) ? followUpBucket(app.followUpAt) : null;
            return (
              <Card key={app.id} className="p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-[17px] font-bold leading-snug text-ink">{app.role}</h3>
                    <p className="mt-0.5 text-sm font-semibold text-muted">{app.company}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <label htmlFor={`app-status-${app.id}`} className="sr-only">Status for {app.role} at {app.company}</label>
                    <Select id={`app-status-${app.id}`} value={app.status} onChange={(event) => changeStatus(app, event.target.value as AppStatus)} className="h-9 w-auto min-w-[140px] py-1.5 text-xs">
                      {APP_STATUSES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </Select>
                    <button type="button" className="btn-icon h-9 w-9" aria-label={`Edit application for ${app.role} at ${app.company}`} onClick={() => openModal(app)}><Pencil className="h-4 w-4" /></button>
                    <button type="button" className="btn-icon h-9 w-9 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete application for ${app.role} at ${app.company}`} onClick={() => setDeleteTarget(app)}><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
                  {app.appliedAt && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Applied {formatDate(`${app.appliedAt}T12:00:00`)}</span>}
                  {app.contact && <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" aria-hidden="true" /> {app.contact}</span>}
                  {app.followUpAt && !CLOSED_STATUSES.includes(app.status) && (
                    <span className={cn("inline-flex items-center gap-1 font-semibold", bucket === "overdue" ? "text-danger" : bucket === "today" ? "text-ink" : "text-muted")}>
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {app.followUpDone ? "Follow-up sent" : `Follow up ${formatDateTime(app.followUpAt)}`}{bucket === "overdue" && !app.followUpDone ? " · overdue" : ""}
                    </span>
                  )}
                </div>
                {app.notes && <p className="mt-3 rounded-xl bg-paper/60 px-3.5 py-2.5 text-sm leading-relaxed text-ink/85">{app.notes}</p>}
                {app.history.length > 0 && (
                  <details className="mt-3 text-xs text-muted">
                    <summary className="cursor-pointer font-semibold text-muted hover:text-ink">History ({app.history.length})</summary>
                    <ul className="mt-2 space-y-1 border-l-2 border-line pl-3">
                      {app.history.slice().reverse().map((entry, index) => <li key={index}><span className="font-semibold text-ink">{entry.label}</span> · {formatDate(entry.at)}</li>)}
                    </ul>
                  </details>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={modal.open}
        onClose={() => setModal({ open: false, editing: null })}
        title={modal.editing ? "Edit application" : "Add application"}
        description="Track where you applied, who to contact, and when to follow up."
        size="lg"
        footer={<><Button variant="secondary" onClick={() => setModal({ open: false, editing: null })}>Cancel</Button><Button onClick={save}>{modal.editing ? "Save changes" : "Add application"}</Button></>}
      >
        <form onSubmit={save} noValidate className="grid gap-4 sm:grid-cols-2">
          <Field label="Company or organization" htmlFor="app-company" error={errors.company}><Input id="app-company" value={form.company} onChange={(event) => { setForm({ ...form, company: event.target.value }); setErrors({ ...errors, company: "" }); }} placeholder="Northstar Labs" invalid={Boolean(errors.company)} maxLength={100} autoFocus /></Field>
          <Field label="Role" htmlFor="app-role" error={errors.role}><Input id="app-role" value={form.role} onChange={(event) => { setForm({ ...form, role: event.target.value }); setErrors({ ...errors, role: "" }); }} placeholder="Software Engineering Intern" invalid={Boolean(errors.role)} maxLength={100} /></Field>
          <Field label="Status" htmlFor="app-status">
            <Select id="app-status" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as AppStatus })}>{APP_STATUSES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>
          </Field>
          <Field label="Date applied" htmlFor="app-applied" hint="Leave today’s date if you have not applied yet."><Input id="app-applied" type="date" value={form.appliedAt} onChange={(event) => setForm({ ...form, appliedAt: event.target.value })} /></Field>
          <Field label="Contact" htmlFor="app-contact" optional className="sm:col-span-2"><Input id="app-contact" value={form.contact} onChange={(event) => setForm({ ...form, contact: event.target.value })} placeholder="Riley Kim, campus recruiter" maxLength={140} /></Field>
          <Field label="Follow-up reminder" htmlFor="app-followup" hint="Pick a quiet weekday morning about 5–7 days after applying. Leave blank if you don’t want a reminder." optional className="sm:col-span-2"><Input id="app-followup" type="datetime-local" value={form.followUpAt} onChange={(event) => setForm({ ...form, followUpAt: event.target.value })} /></Field>
          <Field label="Notes" htmlFor="app-notes" optional className="sm:col-span-2"><Textarea id="app-notes" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="Where you applied, who referred you, what to bring to the interview…" maxLength={1200} /></Field>
          <div className="hidden sm:block"><button type="submit" className="sr-only" tabIndex={-1}>Save</button></div>
        </form>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title="Remove this application?" confirmLabel="Remove application">
        <p>“{deleteTarget?.role}” at {deleteTarget?.company} and its history will be removed. You can add it again later if you need to.</p>
      </ConfirmDialog>
    </div>
  );
}

/* =========================== NETWORKING TAB ========================== */

type OutreachType = "connection" | "informational" | "thank_you";

function buildOutreach(type: OutreachType, contact: NetContact, purpose: string, studentName: string): string {
  const first = contact.name.trim().split(/\s+/)[0] || "there";
  const org = contact.org.trim() || "[organization]";
  const roleText = contact.role.trim() || "your role";
  const met = contact.metAt.trim();
  const detail = purpose.trim() || "[add one specific thing you want to ask or discuss]";
  const name = studentName.trim() || "[Your name]";
  if (type === "connection") {
    return `Hi ${first},\n\nI ${met ? `met you at ${met}` : "found your profile through [where you found them]"} and was glad to hear about your work as ${roleText} at ${org}. I’m exploring the field and would love to follow your updates.\n\nWould you be open to a short 15-minute chat sometime in the next couple of weeks about your path to ${roleText}? I’m especially curious about ${detail}.\n\nEither way, thank you for your time.\n\nBest,\n${name}`;
  }
  if (type === "informational") {
    return `Subject: Quick question about your work as ${roleText} at ${org}\n\nHi ${first},\n\nThank you for being open to connecting. I’m a student learning more about ${roleText} roles at ${org}.\n\nWould you have 15–20 minutes for a short informational chat? I’d value your perspective on ${detail}. I’m happy to work around your schedule — a phone call or video chat both work for me.\n\nIf it’s easier, I can send a few questions by email instead.\n\nThank you for considering it.\n\nBest,\n${name}`;
  }
  return `Subject: Thank you for your time\n\nHi ${first},\n\nThank you for taking the time to talk with me about your work as ${roleText} at ${org}. I really appreciated hearing about ${detail}.\n\nI’ll follow up on the step we talked about: [write the one next step you agreed on here]. I’ll keep you posted on how it goes.\n\nThanks again for your help.\n\nBest,\n${name}`;
}

function NetworkingTab({ state, mutate, toast }: { state: CareerState; mutate: Mutate; toast: Toast }) {
  const { profile } = useApp();
  const studentName = state.resume.name || profile.displayName || "";
  const [modal, setModal] = useState<{ open: boolean; editing: NetContact | null }>({ open: false, editing: null });
  const [form, setForm] = useState({ name: "", org: "", role: "", metAt: "", lastContact: isoToday(), nextFollowUp: "", notes: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<NetContact | null>(null);
  const [outreach, setOutreach] = useState<{ contact: NetContact; type: OutreachType; purpose: string; draft: string } | null>(null);
  const [logTarget, setLogTarget] = useState<NetContact | null>(null);
  const [logForm, setLogForm] = useState({ date: isoToday(), channel: "Email", summary: "" });
  const [logError, setLogError] = useState("");

  const openModal = (editing: NetContact | null) => {
    setErrors({});
    setForm(editing ? { name: editing.name, org: editing.org, role: editing.role, metAt: editing.metAt, lastContact: editing.lastContact || isoToday(), nextFollowUp: editing.nextFollowUp, notes: editing.notes } : { name: "", org: "", role: "", metAt: "", lastContact: isoToday(), nextFollowUp: "", notes: "" });
    setModal({ open: true, editing });
  };

  const saveContact = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) { setErrors({ name: "Add the person’s name." }); return; }
    if (modal.editing) {
      const editing = modal.editing;
      const newFollowUp = form.nextFollowUp.trim();
      mutate((current) => ({
        ...current,
        networking: current.networking.map((contact) => contact.id === editing.id ? {
          ...contact, name: form.name.trim(), org: form.org.trim(), role: form.role.trim(), metAt: form.metAt.trim(),
          lastContact: form.lastContact, nextFollowUp: newFollowUp, followedUp: newFollowUp && newFollowUp !== editing.nextFollowUp ? false : contact.followedUp, notes: form.notes.trim(),
        } : contact),
      }), "Contact updated.");
    } else {
      const entry: NetContact = { id: uid("net"), name: form.name.trim(), org: form.org.trim(), role: form.role.trim(), metAt: form.metAt.trim(), lastContact: form.lastContact, nextFollowUp: form.nextFollowUp.trim(), followedUp: false, notes: form.notes.trim(), conversations: [] };
      mutate((current) => ({ ...current, networking: [entry, ...current.networking] }), "Contact added.");
    }
    setModal({ open: false, editing: null });
  };

  const openLog = (contact: NetContact) => { setLogTarget(contact); setLogForm({ date: isoToday(), channel: "Email", summary: "" }); setLogError(""); };
  const saveLog = (event: React.FormEvent) => {
    event.preventDefault();
    if (!logTarget) return;
    if (logForm.summary.trim().length < 3) { setLogError("Write a sentence about what you talked about."); return; }
    const entry: ConversationLog = { id: uid("conv"), date: logForm.date || isoToday(), channel: logForm.channel, summary: logForm.summary.trim() };
    mutate((current) => ({
      ...current,
      networking: current.networking.map((contact) => contact.id === logTarget.id ? { ...contact, conversations: [entry, ...contact.conversations], lastContact: entry.date } : contact),
    }), "Conversation logged.");
    setLogTarget(null);
  };

  const markFollowUp = (contact: NetContact) => {
    const today = isoToday();
    mutate((current) => ({
      ...current,
      networking: current.networking.map((item) => item.id === contact.id ? { ...item, followedUp: true, nextFollowUp: "", lastContact: today, conversations: [{ id: uid("conv"), date: today, channel: "Follow-up", summary: "Sent a follow-up message." }, ...item.conversations] } : item),
    }), "Follow-up logged.");
  };

  const generateOutreach = () => {
    if (!outreach) return;
    setOutreach({ ...outreach, draft: buildOutreach(outreach.type, outreach.contact, outreach.purpose, studentName) });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    mutate((current) => ({ ...current, networking: current.networking.filter((item) => item.id !== deleteTarget.id) }), "Contact removed.");
    setDeleteTarget(null);
  };

  const followUpsDue = state.networking.filter((contact) => contact.nextFollowUp && !contact.followedUp && new Date(`${contact.nextFollowUp}T23:59:59`).getTime() < Date.now());

  return (
    <div>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-3xl leading-none text-ink">People who can help you see the path.</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">Track who you met, what you talked about, and when to follow up. Drafts are built from your notes and never sent automatically — you personalize and send them yourself.</p>
        </div>
        <Button className="shrink-0" icon={<Plus className="h-4 w-4" />} onClick={() => openModal(null)}>Add contact</Button>
      </div>

      {followUpsDue.length > 0 && (
        <InlineNotice tone="warning" className="mb-5">
          <strong className="font-semibold">{followUpsDue.length} follow-up{followUpsDue.length === 1 ? " is" : "s are"} past due:</strong> {followUpsDue.map((contact) => contact.name).join(", ")}. A short thank-you or check-in is enough.
        </InlineNotice>
      )}

      {state.networking.length === 0 ? (
        <EmptyState icon={<Users className="h-6 w-6" />} title="No contacts yet" description="Add a recruiter from a career fair, a alum who spoke in class, a supervisor, or a professor. One thoughtful follow-up can open a door." action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => openModal(null)}>Add your first contact</Button>} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {state.networking.map((contact) => {
            const due = contact.nextFollowUp && !contact.followedUp;
            const overdue = due && new Date(`${contact.nextFollowUp}T23:59:59`).getTime() < Date.now();
            return (
              <Card key={contact.id} className="flex flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 font-display text-xl text-primary" aria-hidden="true">{contact.name.trim().charAt(0).toUpperCase() || "?"}</span>
                    <div className="min-w-0">
                      <h3 className="truncate text-[16px] font-bold text-ink">{contact.name}</h3>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted">{contact.role || "Contact"}{contact.org ? ` · ${contact.org}` : ""}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${contact.name}`} onClick={() => openModal(contact)}><Pencil className="h-3.5 w-3.5" /></button>
                    <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete ${contact.name}`} onClick={() => setDeleteTarget(contact)}><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl bg-paper/60 px-3 py-2"><dt className="font-semibold text-muted">Met at</dt><dd className="mt-0.5 text-ink">{contact.metAt || "Not noted"}</dd></div>
                  <div className="rounded-xl bg-paper/60 px-3 py-2"><dt className="font-semibold text-muted">Last contact</dt><dd className="mt-0.5 text-ink">{contact.lastContact ? formatDate(`${contact.lastContact}T12:00:00`) : "Not yet"}</dd></div>
                </dl>
                {contact.notes && <p className="mt-3 rounded-xl bg-paper/60 px-3.5 py-2.5 text-sm leading-relaxed text-ink/85">{contact.notes}</p>}
                {contact.nextFollowUp && (
                  <div className={cn("mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs", contact.followedUp ? "border-line bg-paper/40 text-muted" : overdue ? "border-coral/40 bg-coral/10 text-ink" : "border-primary/20 bg-primary/[0.05] text-ink")}>
                    <span className="font-semibold">{contact.followedUp ? "Follow-up sent" : overdue ? "Follow-up overdue" : "Follow up"} · {formatDate(`${contact.nextFollowUp}T12:00:00`)}</span>
                    {!contact.followedUp && <button type="button" className="link text-xs" onClick={() => markFollowUp(contact)}>Mark sent</button>}
                  </div>
                )}
                <div className="mt-4 flex flex-wrap gap-1.5">
                  <Button size="sm" icon={<Sparkles className="h-3.5 w-3.5" />} onClick={() => setOutreach({ contact, type: "informational", purpose: "", draft: "" })}>Draft outreach</Button>
                  <Button size="sm" variant="secondary" icon={<MessageSquare className="h-3.5 w-3.5" />} onClick={() => openLog(contact)}>Log conversation</Button>
                </div>
                {contact.conversations.length > 0 && (
                  <div className="mt-4 border-t border-line pt-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Conversations ({contact.conversations.length})</p>
                    <ul className="mt-2 space-y-2">
                      {contact.conversations.slice(0, 3).map((conversation) => (
                        <li key={conversation.id} className="text-xs leading-relaxed text-ink/85"><span className="font-semibold text-ink">{formatDate(`${conversation.date}T12:00:00`)} · {conversation.channel}:</span> {conversation.summary}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Contact modal */}
      <Modal open={modal.open} onClose={() => setModal({ open: false, editing: null })} title={modal.editing ? "Edit contact" : "Add contact"} description="A few details now make your follow-up message much easier to write later." size="lg" footer={<><Button variant="secondary" onClick={() => setModal({ open: false, editing: null })}>Cancel</Button><Button onClick={saveContact}>{modal.editing ? "Save changes" : "Add contact"}</Button></>}>
        <form onSubmit={saveContact} noValidate className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="net-name" error={errors.name}><Input id="net-name" value={form.name} onChange={(event) => { setForm({ ...form, name: event.target.value }); setErrors({}); }} placeholder="Riley Kim" invalid={Boolean(errors.name)} maxLength={80} autoFocus /></Field>
          <Field label="Organization" htmlFor="net-org" optional><Input id="net-org" value={form.org} onChange={(event) => setForm({ ...form, org: event.target.value })} placeholder="Northstar Labs" maxLength={100} /></Field>
          <Field label="Their role" htmlFor="net-role" optional><Input id="net-role" value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })} placeholder="Campus recruiter" maxLength={100} /></Field>
          <Field label="How you met" htmlFor="net-met" optional><Input id="net-met" value={form.metAt} onChange={(event) => setForm({ ...form, metAt: event.target.value })} placeholder="Fall career fair" maxLength={100} /></Field>
          <Field label="Last contact" htmlFor="net-last"><Input id="net-last" type="date" value={form.lastContact} onChange={(event) => setForm({ ...form, lastContact: event.target.value })} /></Field>
          <Field label="Next follow-up" htmlFor="net-next" hint="Leave blank if no follow-up is needed." optional><Input id="net-next" type="date" value={form.nextFollowUp} onChange={(event) => setForm({ ...form, nextFollowUp: event.target.value })} /></Field>
          <Field label="Notes" htmlFor="net-notes" optional className="sm:col-span-2"><Textarea id="net-notes" value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="What did you talk about? What should you remember for next time?" maxLength={1200} /></Field>
        </form>
      </Modal>

      {/* Outreach modal */}
      <Modal open={Boolean(outreach)} onClose={() => setOutreach(null)} title={outreach ? `Draft a message for ${outreach.contact.name}` : "Draft outreach"} description="Built from the contact details you entered. Personalize every bracketed part before sending." size="lg" footer={<><Button variant="secondary" onClick={() => setOutreach(null)}>Close</Button><Button variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} disabled={!outreach?.draft} onClick={() => { if (outreach?.draft) void copyText(outreach.draft, toast, "Message copied."); }}>Copy message</Button></>}>
        {outreach && (
          <div className="space-y-4">
            <div>
              <p className="label">Message type</p>
              <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Message type">
                {([{ id: "connection", label: "Connection request", hint: "Short intro to connect" }, { id: "informational", label: "Informational chat", hint: "Ask for 15–20 minutes" }, { id: "thank_you", label: "Thank-you note", hint: "After a conversation" }] as const).map((option) => (
                  <button key={option.id} type="button" aria-pressed={outreach.type === option.id} onClick={() => setOutreach({ ...outreach, type: option.id, draft: "" })} className={cn("rounded-xl border-2 px-3 py-2.5 text-left transition", outreach.type === option.id ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35")}>
                    <span className="block text-sm font-bold text-ink">{option.label}</span>
                    <span className="mt-0.5 block text-[11px] text-muted">{option.hint}</span>
                  </button>
                ))}
              </div>
            </div>
            <Field label={outreach.type === "thank_you" ? "What did you talk about or appreciate?" : "What do you want to ask about?"} htmlFor="outreach-purpose" hint="One specific detail gets a much better reply than a generic message.">
              <Textarea id="outreach-purpose" value={outreach.purpose} onChange={(event) => setOutreach({ ...outreach, purpose: event.target.value, draft: "" })} placeholder={outreach.type === "thank_you" ? "their advice on breaking into accessibility work" : "how you moved from a student role into a full-time position"} className="min-h-[80px]" maxLength={400} />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Button icon={<Sparkles className="h-4 w-4" />} onClick={generateOutreach}>Draft the message</Button>
              <span className="text-xs text-muted">You always review and send it yourself. Blue Book never sends messages or emails for you.</span>
            </div>
            {outreach.draft && (
              <div>
                <label htmlFor="outreach-draft" className="label">Your draft (editable)</label>
                <Textarea id="outreach-draft" value={outreach.draft} onChange={(event) => setOutreach({ ...outreach, draft: event.target.value })} className="min-h-[240px] leading-relaxed" maxLength={4000} />
                <p className="hint">Local template from your contact notes. No AI model was used and no facts were added beyond what you entered.</p>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Log conversation modal */}
      <Modal open={Boolean(logTarget)} onClose={() => setLogTarget(null)} title={logTarget ? `Log a conversation with ${logTarget.name}` : "Log conversation"} size="md" footer={<><Button variant="secondary" onClick={() => setLogTarget(null)}>Cancel</Button><Button onClick={saveLog}>Save conversation</Button></>}>
        <form onSubmit={saveLog} noValidate className="grid gap-4 sm:grid-cols-2">
          <Field label="Date" htmlFor="log-date"><Input id="log-date" type="date" value={logForm.date} onChange={(event) => setLogForm({ ...logForm, date: event.target.value })} /></Field>
          <Field label="Channel" htmlFor="log-channel"><Select id="log-channel" value={logForm.channel} onChange={(event) => setLogForm({ ...logForm, channel: event.target.value })}>{["Email", "LinkedIn", "Phone call", "Video chat", "In person", "Event", "Follow-up"].map((channel) => <option key={channel} value={channel}>{channel}</option>)}</Select></Field>
          <Field label="What did you talk about?" htmlFor="log-summary" error={logError} className="sm:col-span-2"><Textarea id="log-summary" value={logForm.summary} onChange={(event) => { setLogForm({ ...logForm, summary: event.target.value }); setLogError(""); }} placeholder="They suggested applying before the priority deadline and offered to look over my resume." invalid={Boolean(logError)} maxLength={1200} autoFocus /></Field>
        </form>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title="Remove this contact?" confirmLabel="Remove contact">
        <p>{deleteTarget?.name} and their conversation log will be removed from your notebook.</p>
      </ConfirmDialog>
    </div>
  );
}

/* ============================ PORTFOLIO TAB ========================== */

function safeUrl(url: string): string | null {
  const trimmed = url.trim();
  if (/^(https?:\/\/|mailto:|tel:)/i.test(trimmed)) return trimmed;
  return null;
}

function portfolioSelected(state: CareerState): PortfolioItem[] {
  return state.portfolio.items.filter((item) => state.portfolio.included[item.id] !== false && item.title.trim());
}

function portfolioMarkdown(state: CareerState): string {
  const p = state.portfolio;
  const selected = portfolioSelected(state);
  const lines: string[] = [`# ${p.headline || state.resume.name || "Portfolio"}`, ""];
  if (p.about.trim()) lines.push(p.about.trim(), "");
  if (p.links.length > 0) {
    lines.push(...p.links.filter((link) => link.label.trim()).map((link) => `- ${link.label}: ${link.url}`), "");
  }
  (["project", "paper"] as const).forEach((kind) => {
    const items = selected.filter((item) => item.kind === kind);
    if (items.length === 0) return;
    lines.push(`## ${kind === "project" ? "Projects" : "Papers & writing"}`, "");
    items.forEach((item) => {
      lines.push(`### ${item.title}${item.dates ? ` (${item.dates})` : ""}`);
      if (item.subtitle) lines.push(`*${item.subtitle}*`);
      if (item.description) lines.push(item.description);
      if (item.skills.length > 0) lines.push(`Skills: ${item.skills.join(", ")}`);
      if (item.link) lines.push(`Link: ${item.link}`);
      lines.push("");
    });
  });
  const skills = [...new Set([...state.resume.skills.map((s) => s.trim()).filter(Boolean), ...selected.filter((item) => item.kind === "skill").flatMap((item) => item.skills.length ? item.skills : item.title.split(","))])];
  if (skills.length > 0) lines.push("## Skills", "", skills.join(" · "), "");
  return lines.join("\n").trim() + "\n";
}

function portfolioBodyHtml(state: CareerState): string {
  const p = state.portfolio;
  const selected = portfolioSelected(state);
  const linksHtml = p.links.filter((link) => link.label.trim()).map((link) => {
    const href = safeUrl(link.url);
    return href ? `<a href="${escapeHtml(href)}" style="color:#1f4bff;text-decoration:none;font-weight:600;margin-right:14px">${escapeHtml(link.label)}</a>` : `<span style="margin-right:14px;color:#4c5262">${escapeHtml(link.label)}${link.url ? `: ${escapeHtml(link.url)}` : ""}</span>`;
  }).join("");
  const itemHtml = (item: PortfolioItem) => `<article style="margin:0 0 20px;padding-bottom:16px;border-bottom:1px solid #e5e1d8">
    <div style="display:flex;justify-content:space-between;gap:12px;align-items:baseline"><h3 style="margin:0;font-size:16px">${escapeHtml(item.title)}</h3>${item.dates ? `<span style="font-size:11px;color:#5a6070">${escapeHtml(item.dates)}</span>` : ""}</div>
    ${item.subtitle ? `<p style="margin:3px 0 0;font-style:italic;color:#4c5262;font-size:13px">${escapeHtml(item.subtitle)}</p>` : ""}
    ${item.description ? `<p style="margin:6px 0 0;font-size:13px;line-height:1.6">${escapeHtml(item.description)}</p>` : ""}
    ${item.skills.length ? `<p style="margin:6px 0 0;font-size:11px;color:#1f4bff;font-weight:600">${escapeHtml(item.skills.join(" · "))}</p>` : ""}
    ${item.link && safeUrl(item.link) ? `<p style="margin:5px 0 0;font-size:12px"><a href="${escapeHtml(safeUrl(item.link) as string)}" style="color:#1f4bff">${escapeHtml(item.link)}</a></p>` : item.link ? `<p style="margin:5px 0 0;font-size:12px;color:#4c5262">${escapeHtml(item.link)}</p>` : ""}
  </article>`;
  const projects = selected.filter((item) => item.kind === "project");
  const papers = selected.filter((item) => item.kind === "paper");
  const skills = [...new Set([...state.resume.skills.map((s) => s.trim()).filter(Boolean), ...selected.filter((item) => item.kind === "skill").flatMap((item) => item.skills.length ? item.skills : item.title.split(","))])].map((s) => s.trim()).filter(Boolean);
  return `<div class="sheet" style="max-width:7.6in">
    <header style="border-bottom:3px solid #1f4bff;padding-bottom:16px;margin-bottom:22px">
      <h1 style="font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:34px;line-height:1.1">${escapeHtml(p.headline || state.resume.name || "Portfolio")}</h1>
      ${p.about.trim() ? `<p style="margin:8px 0 0;font-size:14px;line-height:1.6;color:#3a3f4d">${escapeHtml(p.about.trim())}</p>` : ""}
      ${linksHtml ? `<p style="margin:10px 0 0;font-size:12px">${linksHtml}</p>` : ""}
    </header>
    ${projects.length ? `<h2 style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#1f4bff;margin:0 0 12px">Projects</h2>${projects.map(itemHtml).join("")}` : ""}
    ${papers.length ? `<h2 style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#1f4bff;margin:22px 0 12px">Papers & writing</h2>${papers.map(itemHtml).join("")}` : ""}
    ${skills.length ? `<h2 style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#1f4bff;margin:22px 0 8px">Skills</h2><p style="margin:0;font-size:13px">${escapeHtml(skills.join("  ·  "))}</p>` : ""}
  </div>`;
}

function PortfolioTab({ state, mutate, toast }: { state: CareerState; mutate: Mutate; toast: Toast }) {
  const p = state.portfolio;
  const selected = portfolioSelected(state);
  const [modal, setModal] = useState<{ open: boolean; editing: PortfolioItem | null }>({ open: false, editing: null });
  const [form, setForm] = useState({ kind: "project" as PortfolioItem["kind"], title: "", subtitle: "", dates: "", description: "", skills: "", link: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<PortfolioItem | null>(null);

  const setPortfolio = (updater: (current: PortfolioState) => PortfolioState) => mutate((current) => ({ ...current, portfolio: updater(current.portfolio) }));

  const openModal = (editing: PortfolioItem | null) => {
    setErrors({});
    setForm(editing ? { kind: editing.kind, title: editing.title, subtitle: editing.subtitle, dates: editing.dates, description: editing.description, skills: editing.skills.join(", "), link: editing.link } : { kind: "project", title: "", subtitle: "", dates: "", description: "", skills: "", link: "" });
    setModal({ open: true, editing });
  };

  const saveItem = (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.title.trim()) { setErrors({ title: form.kind === "paper" ? "Add the paper or essay title." : form.kind === "skill" ? "Add the skill or skill group name." : "Add the project name." }); return; }
    const fields = { kind: form.kind, title: form.title.trim(), subtitle: form.subtitle.trim(), dates: form.dates.trim(), description: form.description.trim(), skills: form.skills.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12), link: form.link.trim() };
    if (modal.editing) {
      const editing = modal.editing;
      setPortfolio((current) => ({ ...current, items: current.items.map((item) => item.id === editing.id ? { ...item, ...fields } : item) }));
      toast("Portfolio item updated.", "success");
    } else {
      const id = uid("pf");
      setPortfolio((current) => ({ ...current, items: [...current.items, { id, ...fields }], included: { ...current.included, [id]: true } }));
      toast("Portfolio item added.", "success");
    }
    setModal({ open: false, editing: null });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    setPortfolio((current) => {
      const included = { ...current.included }; delete included[id];
      return { ...current, items: current.items.filter((item) => item.id !== id), included };
    });
    toast("Portfolio item removed.", "success");
    setDeleteTarget(null);
  };

  const printPortfolio = () => {
    if (selected.length === 0 && !p.about.trim()) { toast("Add and select at least one project, paper, or skill first.", "info"); return; }
    if (!openPrintWindow(p.headline || "Portfolio", portfolioBodyHtml(state))) toast("Your browser blocked the print window. Allow pop-ups, or download the HTML file instead.", "info");
  };

  const downloadHtml = () => {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(p.headline || "Portfolio")}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#12151f;margin:0;background:#f4f1ea;line-height:1.55}.sheet{max-width:820px;margin:32px auto;background:#fff;padding:48px;border-radius:18px}a{color:#1f4bff}</style></head><body>${portfolioBodyHtml(state)}</body></html>`;
    downloadBlob(`${safeFilename(p.headline || state.resume.name || "portfolio")}.html`, html, "text/html;charset=utf-8");
    toast("Portfolio HTML downloaded. You can open it in a browser or share the file.", "success");
  };

  const skills = [...new Set([...state.resume.skills.map((s) => s.trim()).filter(Boolean), ...selected.filter((item) => item.kind === "skill").flatMap((item) => item.skills.length ? item.skills : item.title.split(","))])].map((s) => s.trim()).filter(Boolean);
  const selectedProjects = selected.filter((item) => item.kind === "project");
  const selectedPapers = selected.filter((item) => item.kind === "paper");

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-6">
        <Card className="p-5 sm:p-6">
          <h2 className="text-[15px] font-bold text-ink">Page header</h2>
          <div className="mt-4 space-y-4">
            <Field label="Headline" htmlFor="pf-headline"><Input id="pf-headline" value={p.headline} onChange={(event) => setPortfolio((current) => ({ ...current, headline: event.target.value }))} placeholder="Alex Rivera — CS student & builder" maxLength={140} /></Field>
            <Field label="About" htmlFor="pf-about" hint="Two or three sentences: what you build, what you care about, and what you want to do next."><Textarea id="pf-about" value={p.about} onChange={(event) => setPortfolio((current) => ({ ...current, about: event.target.value }))} placeholder="I build calm, accessible study tools and enjoy explaining hard ideas simply." maxLength={700} /></Field>
            <div>
              <div className="mb-2 flex items-center justify-between"><p className="label mb-0">Links</p><Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setPortfolio((current) => ({ ...current, links: [...current.links, { label: "", url: "" }] }))}>Add link</Button></div>
              {p.links.length === 0 ? <p className="text-xs text-muted">Add a GitHub, LinkedIn, email, or writing sample link.</p> : (
                <div className="space-y-2">
                  {p.links.map((link, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <label className="sr-only" htmlFor={`pf-link-label-${index}`}>Link label</label>
                      <Input id={`pf-link-label-${index}`} value={link.label} onChange={(event) => setPortfolio((current) => ({ ...current, links: current.links.map((item, i) => i === index ? { ...item, label: event.target.value } : item) }))} placeholder="GitHub" className="w-32 shrink-0" maxLength={40} />
                      <label className="sr-only" htmlFor={`pf-link-url-${index}`}>Link URL</label>
                      <Input id={`pf-link-url-${index}`} value={link.url} onChange={(event) => setPortfolio((current) => ({ ...current, links: current.links.map((item, i) => i === index ? { ...item, url: event.target.value } : item) }))} placeholder="https://github.com/…" />
                      <button type="button" className="btn-icon h-9 w-9 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${link.label || "link"}`} onClick={() => setPortfolio((current) => ({ ...current, links: current.links.filter((_, i) => i !== index) }))}><X className="h-4 w-4" /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <SectionTitle title="Items" description="Tick the ones to show on your page. Projects, papers, and skills can all be included." action={<Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => openModal(null)}>Add item</Button>} />
          {p.items.length === 0 ? <p className="text-sm leading-relaxed text-muted">No items yet. Add a project, paper, or skill group. Your resume projects can be copied here and edited freely.</p> : (
            <ul className="space-y-2.5">
              {p.items.map((item) => {
                const shown = p.included[item.id] !== false;
                return (
                  <li key={item.id} className={cn("rounded-2xl border px-3.5 py-3 transition", shown ? "border-line bg-paper/40" : "border-dashed border-line bg-transparent opacity-70")}>
                    <div className="flex items-start gap-3">
                      <input id={`pf-show-${item.id}`} type="checkbox" checked={shown} onChange={(event) => setPortfolio((current) => ({ ...current, included: { ...current.included, [item.id]: event.target.checked } }))} className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--primary))]" />
                      <label htmlFor={`pf-show-${item.id}`} className="min-w-0 flex-1 cursor-pointer">
                        <span className="flex flex-wrap items-center gap-2"><Pill tone="muted" className="capitalize">{item.kind === "paper" ? "Paper" : item.kind === "skill" ? "Skill group" : "Project"}</Pill>{item.dates && <span className="text-[11px] text-muted">{item.dates}</span>}</span>
                        <span className="mt-1 block truncate text-sm font-bold text-ink">{item.title || "Untitled item"}</span>
                        {item.description && <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-muted">{item.description}</span>}
                      </label>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${item.title || "item"}`} onClick={() => openModal(item)}><Pencil className="h-3.5 w-3.5" /></button>
                        <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete ${item.title || "item"}`} onClick={() => setDeleteTarget(item)}><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <div className="lg:col-span-6">
        <div className="space-y-4 lg:sticky lg:top-24">
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-muted">Preview · {selected.length} item{selected.length === 1 ? "" : "s"} shown</p>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" icon={<Printer className="h-3.5 w-3.5" />} onClick={printPortfolio}>Print / PDF</Button>
                <Button size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={downloadHtml}>HTML</Button>
                <Button size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={() => { downloadBlob(`${safeFilename(p.headline || "portfolio")}.md`, portfolioMarkdown(state)); toast("Portfolio Markdown downloaded.", "success"); }}>Markdown</Button>
                <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copyText(portfolioMarkdown(state), toast, "Portfolio text copied.")}>Copy</Button>
              </div>
            </div>
          </Card>
          <div className="overflow-x-auto rounded-2xl border border-line bg-paper p-3 sm:p-5">
            <div className="mx-auto max-w-[720px] rounded-xl bg-white p-6 text-[#12151f] shadow-sm sm:p-8">
              <header className="border-b-[3px] border-[#1f4bff] pb-4">
                <h2 className="font-display text-[2rem] leading-[1.05] sm:text-[2.4rem]">{p.headline || state.resume.name || "Your portfolio"}</h2>
                {p.about.trim() && <p className="mt-2 text-sm leading-relaxed text-[#3a3f4d]">{p.about.trim()}</p>}
                {p.links.length > 0 && <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold">{p.links.filter((link) => link.label.trim()).map((link, index) => { const href = safeUrl(link.url); return href ? <a key={index} href={href} target="_blank" rel="noopener noreferrer" className="text-[#1f4bff] underline underline-offset-2">{link.label}</a> : <span key={index} className="text-[#4c5262]">{link.label}{link.url ? `: ${link.url}` : ""}</span>; })}</div>}
              </header>
              {selectedProjects.length > 0 && (
                <section className="mt-6">
                  <h3 className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#1f4bff]">Projects</h3>
                  <div className="mt-3 space-y-5">
                    {selectedProjects.map((item) => (
                      <div key={item.id} className="border-b border-[#e5e1d8] pb-4 last:border-0 last:pb-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3"><p className="font-bold">{item.title}</p>{item.dates && <span className="text-[11px] text-[#5a6070]">{item.dates}</span>}</div>
                        {item.subtitle && <p className="mt-0.5 text-xs italic text-[#4c5262]">{item.subtitle}</p>}
                        {item.description && <p className="mt-1.5 text-[13px] leading-relaxed text-[#2a2f3d]">{item.description}</p>}
                        {item.skills.length > 0 && <p className="mt-1.5 text-[11px] font-semibold text-[#1f4bff]">{item.skills.join(" · ")}</p>}
                        {item.link && (safeUrl(item.link) ? <a href={safeUrl(item.link) as string} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-semibold text-[#1f4bff] underline underline-offset-2">View work ↗</a> : <p className="mt-1 text-xs text-[#4c5262]">{item.link}</p>)}
                      </div>
                    ))}
                  </div>
                </section>
              )}
              {selectedPapers.length > 0 && (
                <section className="mt-6">
                  <h3 className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#1f4bff]">Papers & writing</h3>
                  <div className="mt-3 space-y-5">
                    {selectedPapers.map((item) => (
                      <div key={item.id} className="border-b border-[#e5e1d8] pb-4 last:border-0 last:pb-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3"><p className="font-bold">{item.title}</p>{item.dates && <span className="text-[11px] text-[#5a6070]">{item.dates}</span>}</div>
                        {item.subtitle && <p className="mt-0.5 text-xs italic text-[#4c5262]">{item.subtitle}</p>}
                        {item.description && <p className="mt-1.5 text-[13px] leading-relaxed text-[#2a2f3d]">{item.description}</p>}
                      </div>
                    ))}
                  </div>
                </section>
              )}
              {skills.length > 0 && (
                <section className="mt-6">
                  <h3 className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#1f4bff]">Skills</h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-[#2a2f3d]">{skills.join("  ·  ")}</p>
                </section>
              )}
              {selected.length === 0 && !p.about.trim() && <p className="mt-8 rounded-xl border border-dashed border-[#12151f]/15 p-6 text-center text-sm text-[#5a6070]">Add an about section and a few items to see your portfolio page.</p>}
            </div>
          </div>
          <InlineNotice tone="mock"><strong className="font-semibold">Exportable, not hosted.</strong> Blue Book does not publish a public portfolio URL in v1. Use Print / PDF or download the HTML or Markdown file and host it wherever you like.</InlineNotice>
        </div>
      </div>

      <Modal open={modal.open} onClose={() => setModal({ open: false, editing: null })} title={modal.editing ? "Edit portfolio item" : "Add portfolio item"} description="Use facts you would be comfortable explaining in an interview." size="lg" footer={<><Button variant="secondary" onClick={() => setModal({ open: false, editing: null })}>Cancel</Button><Button onClick={saveItem}>{modal.editing ? "Save changes" : "Add item"}</Button></>}>
        <form onSubmit={saveItem} noValidate className="grid gap-4 sm:grid-cols-2">
          <Field label="Type" htmlFor="pf-kind"><Select id="pf-kind" value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as PortfolioItem["kind"] })}><option value="project">Project</option><option value="paper">Paper or essay</option><option value="skill">Skill group</option></Select></Field>
          <Field label={form.kind === "paper" ? "Title" : form.kind === "skill" ? "Skill group name" : "Project name"} htmlFor="pf-title" error={errors.title}><Input id="pf-title" value={form.title} onChange={(event) => { setForm({ ...form, title: event.target.value }); setErrors({}); }} placeholder={form.kind === "paper" ? "The effect of light on seedling growth" : form.kind === "skill" ? "Programming & data" : "Study Sprint"} invalid={Boolean(errors.title)} maxLength={120} autoFocus /></Field>
          <Field label={form.kind === "paper" ? "Course or venue" : "Subtitle or role"} htmlFor="pf-subtitle" optional><Input id="pf-subtitle" value={form.subtitle} onChange={(event) => setForm({ ...form, subtitle: event.target.value })} placeholder={form.kind === "paper" ? "BIOL 201 final paper" : "Built with a partner"} maxLength={120} /></Field>
          <Field label="Dates" htmlFor="pf-dates" optional><Input id="pf-dates" value={form.dates} onChange={(event) => setForm({ ...form, dates: event.target.value })} placeholder="Spring 2026" maxLength={60} /></Field>
          <Field label="Description" htmlFor="pf-desc" optional className="sm:col-span-2"><Textarea id="pf-desc" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="What is it, what did you do, and what changed because of it?" maxLength={1200} /></Field>
          <Field label="Skills used" htmlFor="pf-skills" hint="Separate with commas. For a skill group, leave this blank and put the skills in the title." optional className="sm:col-span-2"><Input id="pf-skills" value={form.skills} onChange={(event) => setForm({ ...form, skills: event.target.value })} placeholder="React, user research, Figma" /></Field>
          <Field label="Link" htmlFor="pf-link" hint="Optional. A live demo, GitHub repo, or PDF of the paper." optional className="sm:col-span-2"><Input id="pf-link" value={form.link} onChange={(event) => setForm({ ...form, link: event.target.value })} placeholder="https://…" maxLength={300} /></Field>
        </form>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title="Remove this portfolio item?" confirmLabel="Remove item"><p>“{deleteTarget?.title}” will be removed from your portfolio page. Your resume is not changed.</p></ConfirmDialog>
    </div>
  );
}

/* ============================ GRAD & TESTS =========================== */

interface PracticeQuestion { prompt: string; options: string[]; answer: string; explanation: string }
interface WritingIssue { excerpt: string; type?: string; explanation: string; question: string }
interface WritingFeedback { summary?: string; strengths?: string[]; questions?: string[]; issues?: WritingIssue[]; disclaimer?: string }

const GRAD_DEFAULT_TASKS: { label: string; offsetDays: number }[] = [
  { label: "Shortlist 6 target programs", offsetDays: -120 },
  { label: "Ask 3 people for recommendation letters", offsetDays: -75 },
  { label: "Draft personal statement", offsetDays: -60 },
  { label: "Order transcripts", offsetDays: -45 },
  { label: "Complete financial aid / FAFSA", offsetDays: -40 },
  { label: "Submit applications", offsetDays: 0 },
];

function GradTab({ state, mutate, toast }: { state: CareerState; mutate: Mutate; toast: Toast }) {
  const grad = state.gradSchool;
  const setGrad = (updater: (current: GradSchoolState) => GradSchoolState) => mutate((current) => ({ ...current, gradSchool: updater(current.gradSchool) }));

  const [newTask, setNewTask] = useState("");
  const [newDue, setNewDue] = useState("");
  const [taskError, setTaskError] = useState("");

  const [statementFeedback, setStatementFeedback] = useState<WritingFeedback | null>(null);
  const [statementMock, setStatementMock] = useState(false);
  const [statementBusy, setStatementBusy] = useState(false);
  const [statementError, setStatementError] = useState("");

  const [practiceExam, setPracticeExam] = useState(grad.exam);
  const [practiceCount, setPracticeCount] = useState(5);
  const [practice, setPractice] = useState<{ exam: string; questions: PracticeQuestion[]; index: number; answers: Record<number, string>; done: boolean } | null>(null);
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [practiceError, setPracticeError] = useState("");

  const targetDays = grad.targetDate ? Math.ceil((new Date(`${grad.targetDate}T12:00:00`).getTime() - Date.now()) / 86_400_000) : null;
  const doneTasks = grad.tasks.filter((task) => task.done).length;
  const words = (grad.statementDraft.match(/\b[\w'-]+\b/g) ?? []).length;

  const addTask = (event: React.FormEvent) => {
    event.preventDefault();
    const label = newTask.trim();
    if (label.length < 3) { setTaskError("Write a task with at least a few characters."); return; }
    setTaskError("");
    setGrad((current) => ({ ...current, tasks: [...current.tasks, { id: uid("gs"), label, done: false, dueDate: newDue || undefined }] }));
    setNewTask(""); setNewDue("");
  };

  const addDefaultChecklist = () => {
    setGrad((current) => {
      const existing = new Set(current.tasks.map((task) => task.label.toLowerCase()));
      const base = current.targetDate ? new Date(`${current.targetDate}T12:00:00`).getTime() : null;
      const additions: GradTask[] = GRAD_DEFAULT_TASKS.filter((task) => !existing.has(task.label.toLowerCase())).map((task) => ({
        id: uid("gs"), label: task.label, done: false,
        dueDate: base !== null && task.offsetDays !== 0 ? isoDate(new Date(base + task.offsetDays * 86_400_000)) : base !== null ? current.targetDate : undefined,
      }));
      if (additions.length === 0) return current;
      return { ...current, tasks: [...current.tasks, ...additions] };
    });
    toast("Application checklist added. Edit dates to match your programs.", "success");
  };

  const requestStatementFeedback = async () => {
    if (words < 25) { setStatementError("Write at least a short paragraph (about 25 words) before asking for feedback."); return; }
    setStatementError("");
    setStatementBusy(true);
    try {
      const response = await api<{ result: WritingFeedback; mock: boolean }>("/api/ai/task", { method: "POST", body: { task: "writing_feedback", payload: { text: grad.statementDraft, kind: "paragraph", context: "personal statement for graduate or professional school" }, includeContext: false } });
      setStatementFeedback(response.result);
      setStatementMock(Boolean(response.mock));
    } catch (err) {
      const message = errorMessage(err);
      if (message) setStatementError(message);
    } finally {
      setStatementBusy(false);
    }
  };

  const startPractice = async () => {
    setPracticeError("");
    setPracticeBusy(true);
    try {
      const response = await api<{ result: { questions: PracticeQuestion[] }; mock: boolean }>("/api/ai/task", { method: "POST", body: { task: "practice_questions", payload: { exam: practiceExam, count: practiceCount }, includeContext: false } });
      const questions = (response.result.questions ?? []).filter((q) => q.prompt && Array.isArray(q.options) && q.options.length >= 2);
      if (questions.length === 0) { setPracticeError("No practice questions came back. Try again in a moment."); return; }
      setPractice({ exam: practiceExam, questions, index: 0, answers: {}, done: false });
    } catch (err) {
      const message = errorMessage(err);
      if (message) setPracticeError(message);
    } finally {
      setPracticeBusy(false);
    }
  };

  const chooseAnswer = (option: string) => {
    if (!practice) return;
    if (practice.answers[practice.index] !== undefined) return;
    setPractice({ ...practice, answers: { ...practice.answers, [practice.index]: option } });
  };

  const nextQuestion = () => {
    if (!practice) return;
    if (practice.answers[practice.index] === undefined) return;
    if (practice.index + 1 < practice.questions.length) {
      setPractice({ ...practice, index: practice.index + 1 });
      return;
    }
    const score = practice.questions.filter((q, i) => practice.answers[i] === q.answer).length;
    const attempt: TestAttempt = { id: uid("att"), exam: practice.exam, score, total: practice.questions.length, takenAt: new Date().toISOString() };
    setGrad((current) => ({ ...current, attempts: [attempt, ...current.attempts].slice(0, 30) }));
    setPractice({ ...practice, done: true });
    toast(`Practice set scored ${score}/${practice.questions.length}.`, "success");
  };

  const bestByExam = useMemo(() => {
    const map: Record<string, { best: number; attempts: number }> = {};
    grad.attempts.forEach((attempt) => {
      const pct = attempt.total > 0 ? Math.round((attempt.score / attempt.total) * 100) : 0;
      const entry = map[attempt.exam] ?? { best: 0, attempts: 0 };
      entry.best = Math.max(entry.best, pct); entry.attempts += 1;
      map[attempt.exam] = entry;
    });
    return map;
  }, [grad.attempts]);

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Timeline */}
        <Card className="p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="section-label">Graduate & professional school</p>
              <h2 className="mt-1 font-display text-3xl leading-none text-ink">Your application timeline</h2>
            </div>
            {targetDays !== null && (
              <Pill tone={targetDays < 0 ? "muted" : targetDays <= 30 ? "danger" : targetDays <= 90 ? "lemon" : "primary"}>
                {targetDays < 0 ? `${Math.abs(targetDays)} days past target` : targetDays === 0 ? "Target is today" : `${targetDays} days to target`}
              </Pill>
            )}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label="Target deadline" htmlFor="grad-date"><Input id="grad-date" type="date" value={grad.targetDate} onChange={(event) => setGrad((current) => ({ ...current, targetDate: event.target.value }))} /></Field>
            <Field label="Primary exam" htmlFor="grad-exam"><Select id="grad-exam" value={grad.exam} onChange={(event) => { const exam = event.target.value; setGrad((current) => ({ ...current, exam })); setPracticeExam(exam); }}>{EXAMS.map((exam) => <option key={exam} value={exam}>{exam}</option>)}</Select></Field>
            <Field label="Study hours per week" htmlFor="grad-hours"><Input id="grad-hours" type="number" min={0} max={60} step={1} value={grad.weeklyHours} onChange={(event) => setGrad((current) => ({ ...current, weeklyHours: Math.max(0, Math.min(60, Number(event.target.value) || 0)) }))} /></Field>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">Deadlines vary by program. Always confirm dates on each program’s official admissions page. This timeline is your personal checklist, not an official source.</p>

          <div className="mt-5 flex items-center justify-between gap-2">
            <div><p className="text-sm font-bold text-ink">Checklist</p><p className="text-xs text-muted">{doneTasks} of {grad.tasks.length} done</p></div>
            <Button size="sm" variant="secondary" icon={<ListChecks className="h-3.5 w-3.5" />} onClick={addDefaultChecklist}>Add standard steps</Button>
          </div>
          <ProgressBar value={grad.tasks.length ? (doneTasks / grad.tasks.length) * 100 : 0} className="mt-2" label="Graduate school checklist progress" />
          {grad.tasks.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
              <p className="text-sm font-semibold text-ink">No steps yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Add the standard application steps, then adjust dates and add school-specific items like tests, portfolio, or interviews.</p>
            </div>
          ) : (
            <ul className="mt-3 space-y-1.5">
              {grad.tasks.slice().sort((a, b) => Number(a.done) - Number(b.done) || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999")).map((task) => (
                <li key={task.id} className={cn("flex items-center gap-3 rounded-xl border px-3 py-2.5", task.done ? "border-line bg-paper/30" : "border-line bg-paper/60")}>
                  <input id={`grad-task-${task.id}`} type="checkbox" checked={task.done} onChange={(event) => setGrad((current) => ({ ...current, tasks: current.tasks.map((item) => item.id === task.id ? { ...item, done: event.target.checked } : item) }))} className="h-4 w-4 shrink-0 accent-[rgb(var(--primary))]" />
                  <label htmlFor={`grad-task-${task.id}`} className={cn("min-w-0 flex-1 cursor-pointer text-sm", task.done ? "text-muted line-through" : "font-medium text-ink")}>
                    {task.label}
                    {task.dueDate && <span className="ml-2 whitespace-nowrap text-[11px] font-normal text-muted no-underline">{formatDate(`${task.dueDate}T12:00:00`)}</span>}
                  </label>
                  <label className="sr-only" htmlFor={`grad-due-${task.id}`}>Due date for {task.label}</label>
                  <input id={`grad-due-${task.id}`} type="date" value={task.dueDate ?? ""} onChange={(event) => setGrad((current) => ({ ...current, tasks: current.tasks.map((item) => item.id === task.id ? { ...item, dueDate: event.target.value || undefined } : item) }))} className="hidden w-[128px] rounded-lg border border-line bg-surface px-2 py-1 text-[11px] text-muted sm:block" title="Change due date" />
                  <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete task: ${task.label}`} onClick={() => setGrad((current) => ({ ...current, tasks: current.tasks.filter((item) => item.id !== task.id) }))}><Trash2 className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={addTask} className="mt-4 flex flex-col gap-2 sm:flex-row" noValidate>
            <div className="flex-1"><label htmlFor="grad-new-task" className="sr-only">New checklist task</label><Input id="grad-new-task" value={newTask} onChange={(event) => { setNewTask(event.target.value); setTaskError(""); }} placeholder="e.g. Request transcript from registrar" maxLength={140} invalid={Boolean(taskError)} /></div>
            <label htmlFor="grad-new-due" className="sr-only">Due date (optional)</label><Input id="grad-new-due" type="date" value={newDue} onChange={(event) => setNewDue(event.target.value)} className="sm:w-[150px]" />
            <Button type="submit" icon={<Plus className="h-4 w-4" />}>Add step</Button>
          </form>
          {taskError && <p className="error-text" role="alert">{taskError}</p>}
        </Card>

        {/* Statement */}
        <Card className="p-5 sm:p-6 lg:col-span-5">
          <p className="section-label">Personal statement</p>
          <h2 className="mt-1 font-display text-3xl leading-none text-ink">Feedback that asks questions</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">Paste a draft. You’ll get questions and structure notes to help you sharpen your own voice — not a rewritten essay in someone else’s.</p>
          <label htmlFor="statement-draft" className="sr-only">Personal statement draft</label>
          <Textarea id="statement-draft" value={grad.statementDraft} onChange={(event) => { setGrad((current) => ({ ...current, statementDraft: event.target.value })); setStatementError(""); }} placeholder="Start with the moment or question that pulled you into this field…" className="mt-3 min-h-[220px] leading-relaxed" maxLength={20_000} />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-muted">{words} words · saved automatically</span>
            <Button loading={statementBusy} icon={!statementBusy ? <Sparkles className="h-4 w-4" /> : undefined} onClick={requestStatementFeedback}>{statementBusy ? "Reading…" : "Get feedback"}</Button>
          </div>
          {statementError && <p className="error-text" role="alert">{statementError}</p>}
          {statementFeedback && (
            <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-4" aria-live="polite">
              {statementFeedback.summary && <p className="text-sm leading-relaxed text-ink">{statementFeedback.summary}</p>}
              {statementMock && <p className="mt-1.5 text-[11px] text-muted">Mock writing coach: feedback is based on structure and wording patterns, not a full read for meaning.</p>}
              {statementFeedback.strengths && statementFeedback.strengths.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm leading-relaxed text-ink/85">{statementFeedback.strengths.map((item, i) => <li key={i} className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> {item}</li>)}</ul>
              )}
              {statementFeedback.issues && statementFeedback.issues.length > 0 && (
                <div className="mt-3 space-y-2.5">
                  {statementFeedback.issues.map((issue, i) => (
                    <div key={i} className="rounded-xl bg-surface px-3 py-2.5 text-xs leading-relaxed">
                      {issue.excerpt && <p className="font-semibold text-ink">“{issue.excerpt}”</p>}
                      <p className="mt-1 text-muted">{issue.explanation}</p>
                      {issue.question && <p className="mt-1 font-semibold text-primary">Ask yourself: {issue.question}</p>}
                    </div>
                  ))}
                </div>
              )}
              {statementFeedback.questions && statementFeedback.questions.length > 0 && (
                <div className="mt-3"><p className="text-xs font-bold text-ink">Questions to answer next</p><ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted">{statementFeedback.questions.map((q, i) => <li key={i}>{q}</li>)}</ul></div>
              )}
              {!statementFeedback.summary && !(statementFeedback.issues?.length) && !(statementFeedback.questions?.length) && <p className="text-sm text-muted">No specific feedback came back. Try adding a little more detail.</p>}
            </div>
          )}
        </Card>
      </div>

      {/* Test prep */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="section-label">Test prep</p>
            <h2 className="mt-1 font-display text-3xl leading-none text-ink">Practice questions, written fresh</h2>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">Short original practice sets for GRE, LSAT, MCAT, and GMAT. Every question is written for Blue Book — no real or copied test questions. Scores here are practice signals, not predicted test scores.</p>
          </div>
          <div className="flex flex-wrap gap-2">{EXAMS.map((exam) => { const stat = bestByExam[exam]; return stat ? <Pill key={exam} tone="muted">{exam} best {stat.best}%</Pill> : null; })}</div>
        </div>

        {!practice && (
          <div className="mt-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:max-w-xl">
              <Field label="Exam" htmlFor="practice-exam"><Select id="practice-exam" value={practiceExam} onChange={(event) => setPracticeExam(event.target.value)}>{EXAMS.map((exam) => <option key={exam} value={exam}>{exam}</option>)}</Select></Field>
              <Field label="Questions in this set" htmlFor="practice-count"><Select id="practice-count" value={practiceCount} onChange={(event) => setPracticeCount(Number(event.target.value))}>{[3, 5].map((count) => <option key={count} value={count}>{count} questions</option>)}</Select></Field>
            </div>
            {practiceError && <p className="error-text" role="alert">{practiceError}</p>}
            <div className="mt-3"><Button loading={practiceBusy} icon={!practiceBusy ? <Target className="h-4 w-4" /> : undefined} onClick={startPractice}>{practiceBusy ? "Writing questions…" : `Start ${practiceExam} practice set`}</Button></div>
          </div>
        )}

        {practice && !practice.done && (() => {
          const question = practice.questions[practice.index];
          const selected = practice.answers[practice.index];
          const answered = selected !== undefined;
          const correct = answered && selected === question.answer;
          return (
            <div className="mt-5 rounded-2xl border border-line bg-paper/40 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Pill tone="primary">{practice.exam} · original practice</Pill>
                <span className="text-xs font-semibold text-muted">Question {practice.index + 1} of {practice.questions.length}</span>
              </div>
              <ProgressBar value={(practice.index / practice.questions.length) * 100} className="mt-2" label="Practice set progress" />
              <p className="mt-4 text-[15px] font-semibold leading-relaxed text-ink sm:text-base">{question.prompt}</p>
              <div className="mt-4 grid gap-2" role="group" aria-label="Answer choices">
                {question.options.map((option, i) => {
                  const isSelected = selected === option;
                  const isCorrect = option === question.answer;
                  return (
                    <button
                      key={`${i}-${option}`}
                      type="button"
                      disabled={answered}
                      onClick={() => chooseAnswer(option)}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-xl border-2 px-3.5 py-3 text-left text-sm font-medium transition",
                        !answered && "border-line bg-surface text-ink hover:border-primary/45 hover:bg-paper",
                        answered && isCorrect && "border-success/60 bg-success/10 text-ink",
                        answered && isSelected && !isCorrect && "border-danger/50 bg-danger/10 text-ink",
                        answered && !isSelected && !isCorrect && "border-line bg-surface text-muted opacity-60",
                      )}
                      aria-pressed={isSelected}
                    >
                      <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold", answered && isCorrect ? "border-success bg-success text-white" : answered && isSelected ? "border-danger bg-danger text-white" : "border-line bg-paper text-muted")}>
                        {answered && isCorrect ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : answered && isSelected ? <X className="h-3.5 w-3.5" aria-hidden="true" /> : String.fromCharCode(65 + i)}
                      </span>
                      <span className="min-w-0 flex-1 leading-relaxed">{option}</span>
                    </button>
                  );
                })}
              </div>
              {answered && (
                <div className={cn("mt-4 rounded-xl border px-4 py-3.5 text-sm leading-relaxed", correct ? "border-success/30 bg-success/[0.07]" : "border-coral/40 bg-coral/[0.08]")} role="status">
                  <p className="font-bold text-ink">{correct ? "Correct." : `Not quite. The answer is “${question.answer}”.`}</p>
                  <p className="mt-1 text-ink/85">{question.explanation}</p>
                </div>
              )}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                <button type="button" className="link text-xs" onClick={() => { setPractice(null); setPracticeError(""); }}>Exit practice set</button>
                <Button disabled={!answered} onClick={nextQuestion}>{practice.index + 1 < practice.questions.length ? "Next question" : "See my score"} <ArrowRight className="h-4 w-4" /></Button>
              </div>
            </div>
          );
        })()}

        {practice && practice.done && (() => {
          const score = practice.questions.filter((q, i) => practice.answers[i] === q.answer).length;
          const pct = Math.round((score / practice.questions.length) * 100);
          return (
            <div className="mt-5 rounded-2xl border border-line bg-paper/40 p-4 sm:p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="section-label">{practice.exam} practice set complete</p>
                  <h3 className="mt-1 font-display text-4xl leading-none text-ink">{score} / {practice.questions.length} correct</h3>
                  <p className="mt-1 text-sm text-muted">{pct >= 80 ? "Strong round. Review anything you guessed, then try a fresh set." : pct >= 60 ? "Solid base. Read each explanation, then try a new set in a day or two." : "Early days. Read every explanation slowly, then retry these same questions."}</p>
                </div>
                <Pill tone={pct >= 80 ? "success" : pct >= 60 ? "lemon" : "danger"} className="!text-sm">{pct}%</Pill>
              </div>
              <ol className="mt-4 space-y-3">
                {practice.questions.map((question, i) => {
                  const chosen = practice.answers[i];
                  const correct = chosen === question.answer;
                  return (
                    <li key={i} className={cn("rounded-xl border px-3.5 py-3 text-sm", correct ? "border-success/25 bg-success/[0.05]" : "border-coral/35 bg-coral/[0.06]")}>
                      <p className="font-semibold leading-relaxed text-ink"><span className="mr-1.5 font-bold">{i + 1}.</span>{question.prompt}</p>
                      <p className="mt-1.5 text-xs text-ink/85"><strong className="font-semibold">Your answer:</strong> {chosen ?? "Skipped"} {correct ? "✓" : `· Correct answer: ${question.answer}`}</p>
                      <p className="mt-1 text-xs leading-relaxed text-muted">{question.explanation}</p>
                    </li>
                  );
                })}
              </ol>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button icon={<RotateCcw className="h-4 w-4" />} onClick={() => setPractice({ ...practice, index: 0, answers: {}, done: false })}>Retry these questions</Button>
                <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={startPractice}>New practice set</Button>
                <Button variant="ghost" onClick={() => { setPractice(null); setPracticeError(""); }}>Back to test setup</Button>
              </div>
            </div>
          );
        })()}

        {grad.attempts.length > 0 && (
          <div className="mt-6 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-bold text-ink">Practice history</p><span className="text-[11px] text-muted">Saved to your account</span></div>
            <ul className="mt-2 divide-y divide-line/70">
              {grad.attempts.slice(0, 8).map((attempt) => {
                const pct = attempt.total > 0 ? Math.round((attempt.score / attempt.total) * 100) : 0;
                return (
                  <li key={attempt.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span className="min-w-0"><span className="font-bold text-ink">{attempt.exam}</span> <span className="text-xs text-muted">· {timeAgo(attempt.takenAt)}</span></span>
                    <span className="flex items-center gap-2"><span className="text-xs font-semibold text-ink">{attempt.score}/{attempt.total} ({pct}%)</span><Pill tone={pct >= 80 ? "success" : pct >= 60 ? "lemon" : "muted"}>{pct}%</Pill></span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
}

/* ========================== PRESENTATION TAB ========================= */

function PresentationTab({ state, mutate, toast }: { state: CareerState; mutate: Mutate; toast: Toast }) {
  const [title, setTitle] = useState("");
  const [targetMinutes, setTargetMinutes] = useState("3");
  const [spokenSeconds, setSpokenSeconds] = useState("60");
  const [transcript, setTranscript] = useState("");
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<{ metrics: PresentationMetrics; durationSec: number; transcript: string; title: string; targetMinutes: number; attemptId: string } | null>(null);
  const [feedback, setFeedback] = useState<PresentationFeedback | null>(null);
  const [feedbackMock, setFeedbackMock] = useState(false);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [error, setError] = useState("");
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const recordingRef = useRef(false);
  const startedAtRef = useRef(0);
  const transcriptRef = useRef("");
  const baseRef = useRef("");
  const abortedRef = useRef(false);
  const stopFallbackRef = useRef<number | undefined>(undefined);
  const activeAttemptRef = useRef<string | null>(null);

  const recognitionSupported = typeof window !== "undefined" && Boolean((window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition);

  const updateTranscript = (value: string) => {
    transcriptRef.current = value;
    setTranscript(value);
  };

  useEffect(() => {
    if (!recording) return undefined;
    const timer = window.setInterval(() => {
      setElapsed(Math.max(0, Math.round((Date.now() - startedAtRef.current) / 1000)));
    }, 250);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => () => {
    window.clearTimeout(stopFallbackRef.current);
    recordingRef.current = false;
    const recognition = recRef.current;
    recRef.current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try { recognition.abort?.(); } catch { /* ignore */ }
    }
  }, []);

  const cleanupRecognition = () => {
    window.clearTimeout(stopFallbackRef.current);
    stopFallbackRef.current = undefined;
    const recognition = recRef.current;
    recRef.current = null;
    if (!recognition) return;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    try { recognition.abort?.(); } catch { /* ignore */ }
  };

  const runAnalysis = (rawTranscript: string, seconds: number, targetValue: string) => {
    const clean = rawTranscript.trim();
    if (!clean) {
      setError((previous) => previous || "No speech was captured. Type or paste what you said, then analyze the transcript.");
      return;
    }
    const words = countPresentationWords(clean);
    if (words < 12) {
      setError("Add at least a few sentences (12 or more words) so the pacing and filler feedback is useful.");
      return;
    }
    if (!Number.isFinite(seconds) || seconds < 5) {
      setError("Speaking time must be at least 5 seconds. Enter how long you spoke for a typed transcript.");
      return;
    }
    const parsedTarget = Math.max(0.5, Math.min(60, Number(targetValue) || 3));
    const metrics = analyzePresentation(clean, seconds);
    const id = uid("pres");
    const entry: PresentationAttempt = {
      id, title: title.trim(), takenAt: new Date().toISOString(), durationSec: seconds, targetMinutes: parsedTarget,
      wordCount: metrics.wordCount, wpm: metrics.wpm, fillerTotal: metrics.fillerTotal, fillerRate: metrics.fillerRate,
      fillers: metrics.fillers, pacing: metrics.pacing, transcript: clean, feedback: null, mock: false,
    };
    activeAttemptRef.current = id;
    mutate((current) => ({ ...current, presentationHistory: [entry, ...current.presentationHistory].slice(0, 20) }));
    setResult({ metrics, durationSec: seconds, transcript: clean, title: title.trim(), targetMinutes: parsedTarget, attemptId: id });
    setFeedback(null);
    setFeedbackMock(false);
    setFeedbackError("");
    setError("");
  };

  const finalizeRecording = (skip = false) => {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    const seconds = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
    setRecording(false);
    setElapsed(seconds);
    setSpokenSeconds(String(seconds));
    cleanupRecognition();
    if (skip) return;
    runAnalysis(transcriptRef.current, seconds, targetMinutes);
  };

  const startRecording = () => {
    if (recordingRef.current || recording || feedbackBusy) return;
    const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      toast("Live speech recognition is not supported in this browser. Type or paste your transcript and analyze it instead.", "info");
      return;
    }
    setError("");
    setFeedbackError("");
    try {
      const recognition = new Ctor();
      recRef.current = recognition;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-US";
      baseRef.current = transcriptRef.current.trim();
      abortedRef.current = false;
      recognition.onresult = (event) => {
        let finalText = "";
        let interim = "";
        for (let i = 0; i < event.results.length; i += 1) {
          const piece = event.results[i]?.[0]?.transcript ?? "";
          if (event.results[i]?.isFinal) finalText += `${piece} `;
          else interim += piece;
        }
        const combined = `${baseRef.current ? `${baseRef.current} ` : ""}${finalText}${interim}`.replace(/\s+/g, " ").trim();
        updateTranscript(combined);
      };
      recognition.onerror = (event) => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          abortedRef.current = true;
          setError("Microphone permission was blocked. Allow the microphone in your browser, or type your transcript instead.");
        } else if (event.error === "audio-capture") {
          abortedRef.current = true;
          setError("No microphone was found. Check your device, or type your transcript instead.");
        } else if (event.error === "network") {
          setError("Your browser’s speech recognition needs a network connection. Type your transcript instead, or try again online.");
        } else if (event.error && event.error !== "no-speech" && event.error !== "aborted") {
          setError("Voice capture stopped unexpectedly. You can type the rest of your transcript.");
        }
      };
      recognition.onend = () => {
        if (recordingRef.current) finalizeRecording(abortedRef.current);
      };
      recordingRef.current = true;
      startedAtRef.current = Date.now();
      setElapsed(0);
      setRecording(true);
      setResult(null);
      setFeedback(null);
      setFeedbackError("");
      setError("");
      recognition.start();
    } catch {
      recordingRef.current = false;
      setRecording(false);
      cleanupRecognition();
      toast("Could not start the microphone. Type or paste your transcript instead.", "info");
    }
  };

  const stopRecording = () => {
    if (!recordingRef.current) return;
    try { recRef.current?.stop(); } catch { /* fall through to the fallback timer */ }
    stopFallbackRef.current = window.setTimeout(() => {
      if (recordingRef.current) finalizeRecording(abortedRef.current);
    }, 900);
  };

  const analyzeTyped = () => {
    if (recording || feedbackBusy) return;
    runAnalysis(transcript, Math.round(Number(spokenSeconds)), targetMinutes);
  };

  const requestFeedback = async () => {
    if (!result || feedbackBusy) return;
    setFeedbackBusy(true);
    setFeedbackError("");
    const attemptId = result.attemptId;
    try {
      const response = await api<{ result: PresentationFeedback; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: {
          task: "presentation_feedback",
          payload: {
            title: result.title,
            transcript: result.transcript,
            durationSec: result.durationSec,
            targetMinutes: result.targetMinutes,
            targetWpm: PRESENTATION_TARGET_WPM,
            wordCount: result.metrics.wordCount,
            wpm: result.metrics.wpm,
            fillerTotal: result.metrics.fillerTotal,
            fillerRate: result.metrics.fillerRate,
            fillers: result.metrics.fillers,
          },
          includeContext: false,
          cache: false,
          queue: false,
        },
      });
      const nextFeedback = response.result;
      const isMock = Boolean(response.mock);
      if (activeAttemptRef.current === attemptId) {
        setFeedback(nextFeedback);
        setFeedbackMock(isMock);
      }
      mutate(
        (current) => ({
          ...current,
          presentationHistory: current.presentationHistory.map((attempt) => (attempt.id === attemptId ? { ...attempt, feedback: nextFeedback, mock: isMock } : attempt)),
        }),
        isMock ? "Mock presentation feedback ready." : "Presentation feedback ready.",
      );
    } catch (err) {
      const message = errorMessage(err);
      if (message) setFeedbackError(message);
    } finally {
      setFeedbackBusy(false);
    }
  };

  const openAttempt = (attempt: PresentationAttempt) => {
    if (recording || feedbackBusy) return;
    const metrics = analyzePresentation(attempt.transcript, attempt.durationSec);
    setTitle(attempt.title);
    setTargetMinutes(String(attempt.targetMinutes));
    setSpokenSeconds(String(attempt.durationSec));
    updateTranscript(attempt.transcript);
    setError("");
    setFeedbackError("");
    activeAttemptRef.current = attempt.id;
    setResult({ metrics, durationSec: attempt.durationSec, transcript: attempt.transcript, title: attempt.title, targetMinutes: attempt.targetMinutes, attemptId: attempt.id });
    setFeedback(attempt.feedback);
    setFeedbackMock(Boolean(attempt.mock));
  };

  const deleteAttempt = (attempt: PresentationAttempt) => {
    mutate((current) => ({ ...current, presentationHistory: current.presentationHistory.filter((item) => item.id !== attempt.id) }), "Practice attempt deleted.");
    if (activeAttemptRef.current === attempt.id) {
      activeAttemptRef.current = null;
      setResult(null);
      setFeedback(null);
      setFeedbackMock(false);
      setFeedbackError("");
    }
  };

  const clearTranscript = () => {
    if (recording) return;
    updateTranscript("");
    setError("");
  };

  const metrics = result?.metrics ?? null;
  const pacingTone = !metrics ? "muted" : metrics.pacing === "steady" ? "success" : metrics.pacing === "slow" ? "lemon" : metrics.pacing === "fast" ? "danger" : "muted";
  const pacingRead = !metrics
    ? ""
    : metrics.pacing === "steady"
      ? "Your pace is in a comfortable range (about 110–160 words per minute)."
      : metrics.pacing === "slow"
        ? "This is slower than a typical presentation pace. Planned pauses are fine; try not to fill them with extra words."
        : metrics.pacing === "fast"
          ? "This is faster than a typical presentation pace. Pause at the end of each main point."
          : "The sample is too short to judge pacing. Try at least 12 words over 5 or more seconds.";
  const wordCountNow = countPresentationWords(transcript);
  const history = state.presentationHistory;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-5 lg:col-span-7">
        <Card className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Mic className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <p className="section-label">Presentation coach</p>
              <h2 className="mt-1 text-[17px] font-bold text-ink">Practice out loud and check your pace</h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">Record yourself on this device, or paste a transcript. Blue Book counts your words per minute and possible filler words, then you can ask the coach for feedback on pacing and clarity.</p>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label="Presentation title (optional)" htmlFor="presentation-title">
              <Input id="presentation-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Final project pitch" maxLength={100} disabled={recording} />
            </Field>
            <Field label="Target length (minutes)" htmlFor="presentation-target">
              <Input id="presentation-target" type="number" inputMode="decimal" min={0.5} max={60} step={0.5} value={targetMinutes} onChange={(event) => setTargetMinutes(event.target.value)} disabled={recording} />
            </Field>
          </div>

          <div className="mt-4">
            <label htmlFor="presentation-transcript" className="label">Transcript</label>
            <Textarea
              id="presentation-transcript"
              value={transcript}
              onChange={(event) => { updateTranscript(event.target.value); if (error) setError(""); }}
              placeholder="Start recording and your words appear here, or type / paste what you said."
              className="min-h-[180px] text-[15px] leading-relaxed"
              maxLength={12000}
              disabled={recording || feedbackBusy}
            />
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
              <span>{wordCountNow} words{recording ? ` · recording ${formatClock(elapsed)}` : ""}</span>
              <span>{transcript.length.toLocaleString()}/12,000 characters</span>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label="Speaking time used (seconds)" htmlFor="presentation-seconds" hint="Live recording fills this in. For a typed transcript, enter how long you spoke.">
              <Input id="presentation-seconds" type="number" inputMode="numeric" min={5} max={3600} step={1} value={spokenSeconds} onChange={(event) => setSpokenSeconds(event.target.value)} disabled={recording || feedbackBusy} />
            </Field>
            <div className="flex flex-col justify-end">
              <p className="text-[11px] leading-relaxed text-muted">Counts come from this transcript and your speaking time. They estimate pacing; they do not grade your ideas.</p>
            </div>
          </div>

          {!recognitionSupported && (
            <InlineNotice tone="info" className="mt-3">Live speech recognition is not supported in this browser. Type or paste your transcript and enter your speaking time, or try Chrome, Edge, or Safari for microphone capture.</InlineNotice>
          )}
          {error && <InlineNotice tone="danger" className="mt-3"><span role="alert">{error}</span></InlineNotice>}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {recording ? (
              <Button variant="danger" onClick={stopRecording} icon={<MicOff className="h-4 w-4" />}>Stop &amp; analyze · {formatClock(elapsed)}</Button>
            ) : (
              <Button onClick={startRecording} disabled={feedbackBusy} icon={<Mic className="h-4 w-4" />}>Start recording</Button>
            )}
            <Button variant="secondary" onClick={analyzeTyped} disabled={recording || feedbackBusy} icon={<Sparkles className="h-4 w-4" />}>Analyze transcript</Button>
            {(transcript || result) && !recording && <Button variant="ghost" onClick={clearTranscript} icon={<RotateCcw className="h-4 w-4" />}>Clear transcript</Button>}
            {recording && <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-danger" role="status"><span className="h-2 w-2 animate-pulse rounded-full bg-danger" aria-hidden="true" /> Recording</span>}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">Microphone capture is handled by your browser. Recording adds to whatever is already in the transcript box; use Clear transcript for a fresh run. No audio file is uploaded or saved — only the transcript and stats.</p>
        </Card>

        {result && metrics && (
          <Card className="p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="section-label">Pacing &amp; filler check</p>
                <h2 className="mt-1 text-[17px] font-bold text-ink">{result.title || "Practice attempt"}</h2>
                <p className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] text-muted"><Check className="h-3 w-3 text-success" aria-hidden="true" /> Saved to your practice history</p>
              </div>
              <Pill tone={pacingTone}>{metrics.pacing === "unknown" ? "Pace: too short" : `Pace: ${metrics.pacing}`}</Pill>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl bg-paper px-3 py-3"><p className="font-display text-3xl leading-none text-ink">{metrics.pacing === "unknown" ? "—" : metrics.wpm}</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Words / minute</p></div>
              <div className="rounded-xl bg-paper px-3 py-3"><p className="font-display text-3xl leading-none text-ink">{formatClock(result.durationSec)}</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Target {result.targetMinutes} min</p></div>
              <div className="rounded-xl bg-paper px-3 py-3"><p className="font-display text-3xl leading-none text-ink">{metrics.wordCount}</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Words spoken</p></div>
              <div className="rounded-xl bg-paper px-3 py-3"><p className="font-display text-3xl leading-none text-ink">{metrics.fillerTotal}</p><p className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">Possible fillers · {metrics.fillerRate}%</p></div>
            </div>
            <p className="mt-3 rounded-xl border border-line bg-paper/50 px-3.5 py-2.5 text-xs leading-relaxed text-ink">{pacingRead}</p>

            <div className="mt-4">
              <p className="section-label mb-2">Possible filler words</p>
              {metrics.fillers.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {metrics.fillers.map((filler) => <Pill key={filler.word} tone="lemon">{filler.word} × {filler.count}</Pill>)}
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-muted">No common filler words found in this transcript.</p>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-muted">Counts are heuristics from the transcript. Words such as “like” can be real content, so check each one in context.</p>
            </div>

            <div className="mt-5 border-t border-line pt-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="section-label">AI coach feedback</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">Get feedback on pacing, filler words, clarity, and structure from this transcript.</p>
                </div>
                {!feedback && (
                  <Button size="sm" loading={feedbackBusy} onClick={() => void requestFeedback()} icon={!feedbackBusy ? <Sparkles className="h-3.5 w-3.5" /> : undefined}>Get AI coach feedback</Button>
                )}
              </div>
              {feedbackError && <InlineNotice tone="danger" className="mt-3"><span role="alert">{feedbackError}</span></InlineNotice>}
              {feedback && (
                <div className="mt-3 rounded-2xl border border-line bg-paper/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-bold text-ink">Coach summary</p>
                    <div className="flex items-center gap-1.5">
                      {feedbackMock && <Pill tone="lemon">Mock AI</Pill>}
                      <Button size="sm" variant="ghost" onClick={() => void requestFeedback()} loading={feedbackBusy} icon={!feedbackBusy ? <RotateCcw className="h-3.5 w-3.5" /> : undefined}>Ask again</Button>
                    </div>
                  </div>
                  <p className="mt-1.5 text-sm font-semibold leading-relaxed text-ink">{feedback.summary}</p>
                  {feedback.strengths.length > 0 && (
                    <div className="mt-3">
                      <p className="section-label mb-1.5">What worked</p>
                      <ul className="space-y-1.5">
                        {feedback.strengths.map((item, index) => (
                          <li key={index} className="flex items-start gap-2 text-xs leading-relaxed text-ink"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {feedback.improvements.length > 0 && (
                    <div className="mt-3">
                      <p className="section-label mb-1.5">What to work on</p>
                      <ul className="space-y-1.5">
                        {feedback.improvements.map((item, index) => (
                          <li key={index} className="flex items-start gap-2 text-xs leading-relaxed text-ink"><Target className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {feedback.practicePlan && (
                    <p className="mt-3 rounded-xl bg-primary/[0.06] px-3.5 py-2.5 text-xs leading-relaxed text-ink"><strong className="font-semibold">Practice plan:</strong> {feedback.practicePlan}</p>
                  )}
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">Coach feedback uses only this transcript and stats. Pacing numbers are estimates.</p>
                </div>
              )}
            </div>
          </Card>
        )}
      </div>

      <aside className="space-y-4 lg:col-span-5">
        <Card className="p-5">
          <p className="section-label">What good pacing looks like</p>
          <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-muted">
            <li><strong className="font-semibold text-ink">About 130 words per minute</strong> is a common presentation target. 110–160 is a comfortable range.</li>
            <li><strong className="font-semibold text-ink">Pauses are your friend.</strong> A one-second pause sounds calm; “um” fills the same space and sounds less sure.</li>
            <li><strong className="font-semibold text-ink">Slow down for key points.</strong> Say the most important sentence a little slower and pause after it.</li>
            <li><strong className="font-semibold text-ink">No mic? Type it.</strong> Paste a transcript, enter how many seconds you spoke, and analyze it.</li>
          </ul>
        </Card>
        <Card className="p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="section-label">Practice history</p>
            <Pill tone="muted">{history.length} saved</Pill>
          </div>
          {history.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
              <p className="text-sm font-semibold text-ink">No practice attempts yet</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">Analyze a recording or a typed transcript and it will be saved here with its pacing and feedback.</p>
            </div>
          ) : (
            <>
              <ul className="mt-3 space-y-2.5">
                {history.slice(0, 12).map((attempt) => (
                  <li key={attempt.id} className="rounded-xl border border-line bg-paper/40 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-ink">{attempt.title || "Untitled practice"}</p>
                        <p className="mt-0.5 text-[11px] text-muted">{timeAgo(attempt.takenAt)} · {attempt.wpm} wpm · {formatClock(attempt.durationSec)} · {attempt.fillerTotal} possible filler{attempt.fillerTotal === 1 ? "" : "s"}</p>
                      </div>
                      {attempt.feedback && <Pill tone="primary" className="shrink-0 !text-[10px]">Coach feedback</Pill>}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Button size="sm" variant="secondary" onClick={() => openAttempt(attempt)} disabled={recording || feedbackBusy}>Open</Button>
                      <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => deleteAttempt(attempt)} disabled={recording || feedbackBusy}>Delete</Button>
                    </div>
                  </li>
                ))}
              </ul>
              {history.length > 12 && <p className="mt-2 text-[11px] text-muted">Showing the 12 most recent attempts.</p>}
            </>
          )}
        </Card>
      </aside>
    </div>
  );
}

/* ================================ PAGE ================================ */

export default function CareerPage() {
  useDocumentTitle("Career");
  const { toast, profile, user } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") as CareerTab | null;
  const tab: CareerTab = rawTab && TABS.some((item) => item.id === rawTab) ? rawTab : "resume";

  const { data, loading, error, reload } = useApi<{ data: Record<string, unknown> | null; updatedAt: string | null }>("/api/state/career");
  const [state, setState] = useState<CareerState | null>(null);
  const stateRef = useRef<CareerState | null>(null);
  const initialized = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const pendingRef = useRef<CareerState | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState("");

  // Load once from the server. Seed data is normalized into our richer local shape.
  useEffect(() => {
    if (initialized.current || !data) return;
    initialized.current = true;
    const loaded = normalizeCareerState(data.data, { name: profile.displayName || "", major: profile.major || "", email: user?.email || "" });
    stateRef.current = loaded;
    setState(loaded);
    setSaveState("saved");
  }, [data, profile.displayName, profile.major, user?.email]);

  const persistNow = useCallback(async () => {
    const next = pendingRef.current ?? stateRef.current;
    if (!next) return;
    pendingRef.current = null;
    setSaveState("saving");
    setSaveError("");
    try {
      const result = await api<{ queued?: boolean; offline?: boolean }>("/api/state/career", { method: "PUT", body: { data: next as unknown as Record<string, unknown> } });
      setSaveState("saved");
      if (result?.queued) {
        toast("Saved on this device. It will sync when you reconnect.", "info");
      }
    } catch (err) {
      const message = errorMessage(err);
      setSaveState("error");
      setSaveError(message || "Could not save your career workspace.");
    }
  }, [toast]);
  const persistRef = useRef(persistNow);
  persistRef.current = persistNow;

  // Save on unmount so typing right before leaving is not lost.
  useEffect(() => () => {
    window.clearTimeout(saveTimer.current);
    if (pendingRef.current) void persistRef.current();
  }, []);

  const mutate = useCallback<Mutate>((updater, message) => {
    const current = stateRef.current;
    if (!current) return;
    const next = updater(current);
    stateRef.current = next;
    pendingRef.current = next;
    setState(next);
    setSaveState("saving");
    if (message) toast(message, "success");
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { void persistRef.current(); }, 700);
  }, [toast]);

  const setTab = (next: CareerTab) => {
    setSearchParams(next === "resume" ? {} : { tab: next }, { replace: true });
  };

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Career"
        title="Build your launch plan."
        description="Resume, cover letters, mock interviews, presentation practice, applications, networking, portfolio, and grad school prep. Everything uses facts you enter — the AI never invents experience, and Blue Book never sends messages for you."
        actions={
          <div className="flex items-center gap-2" role="status" aria-live="polite">
            {saveState === "saving" && <span className="inline-flex items-center gap-1.5 rounded-full bg-lemon/60 px-2.5 py-1 text-[11px] font-semibold text-[#12151f]"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Saving…</span>}
            {saveState === "saved" && <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold text-muted"><Check className="h-3 w-3 text-success" aria-hidden="true" /> Saved to your account</span>}
            {saveState === "error" && (
              <span className="inline-flex flex-wrap items-center gap-2 rounded-full bg-danger/10 px-2.5 py-1 text-[11px] font-semibold text-danger"><AlertCircle className="h-3 w-3" aria-hidden="true" /> {saveError || "Save failed"}<button type="button" className="underline underline-offset-2" onClick={() => void persistNow()}>Retry</button></span>
            )}
          </div>
        }
      />

      <div className="no-print mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Career sections" />
      </div>

      {loading && !data && <LoadingState rows={4} label="Loading your career workspace" />}
      {error && !data && <ErrorState message={error} onRetry={reload} />}
      {!loading && data && !state && (
        <ErrorState message="Your career workspace could not be read. Try reloading." onRetry={reload} />
      )}

      {state && (
        <>
          {tab === "resume" && <ResumeTab state={state} mutate={mutate} toast={toast} />}
          {tab === "interviews" && <InterviewsTab state={state} mutate={mutate} toast={toast} />}
          {tab === "presentation" && <PresentationTab state={state} mutate={mutate} toast={toast} />}
          {tab === "applications" && <ApplicationsTab state={state} mutate={mutate} toast={toast} />}
          {tab === "networking" && <NetworkingTab state={state} mutate={mutate} toast={toast} />}
          {tab === "portfolio" && <PortfolioTab state={state} mutate={mutate} toast={toast} />}
          {tab === "grad" && <GradTab state={state} mutate={mutate} toast={toast} />}
        </>
      )}
    </div>
  );
}

