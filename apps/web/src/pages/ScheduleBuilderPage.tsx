import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, ArrowRight, BookOpen, Building2, CalendarDays, Check, ChevronLeft, ChevronRight, Clock,
  GraduationCap, Info, Loader2, MapPin, Pencil, Plus, RefreshCw, RotateCcw, Sparkles, Star, Trash2, Users,
} from "lucide-react";
import {
  buildSchedules, hasConflict, parseTime, walkTime, type CourseOption, type GeneratedSchedule,
  type ScheduleConstraints, type SectionOption,
} from "@bluebook/shared";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, Select } from "../components/ui";
import { DAY_LONG, DAY_NAMES, cn, courseHex, formatDate, formatMinutesLabel, minutesToTimeLabel, uid } from "../lib/utils";
import { suggestStudyBlocks, weeklyFreeMinutes, type PlanClassBlock, type StudyBlock } from "../lib/schedulePlan";

/* ------------------------------ Types ------------------------------- */

interface BuilderSection extends SectionOption {
  label?: string; days: number[]; start: number; end: number; building: string;
  professor?: string; rating?: number; ratingNote?: string;
}
interface BuilderCourse {
  id: string; code: string; name: string; credits: number; color: string; serverCourseId?: string; sections: BuilderSection[];
}
interface StoredConstraints {
  earliest: string; latest: string; preferredDays: number[]; maxWalkingMinutes: number; maxGapMinutes: string;
  walkingTimes: Record<string, number>;
}
interface CurrentCourse {
  id: string; name: string; code: string; color: string; credits: number; professor: string;
  meetingDays: number[]; startTime: string | null; endTime: string | null; location: string;
}
interface StoredStudyPlan { count: number; lengthMinutes: number }
interface StoredState { courseOptions: BuilderCourse[]; constraints: StoredConstraints; studyPlan: StoredStudyPlan }

const DEFAULT_CONSTRAINTS: StoredConstraints = {
  earliest: "", latest: "", preferredDays: [], maxWalkingMinutes: 10, maxGapMinutes: "", walkingTimes: {},
};
const DEFAULT_STUDY_PLAN: StoredStudyPlan = { count: 4, lengthMinutes: 50 };
const STUDY_BLOCK_COUNTS = [2, 4, 6, 8, 10];
const STUDY_BLOCK_LENGTHS = [25, 50, 90];

const OPTION_COLORS = [
  { key: "blue", label: "Cobalt blue" }, { key: "coral", label: "Coral" }, { key: "green", label: "Mint green" },
  { key: "yellow", label: "Lemon yellow" }, { key: "purple", label: "Lilac purple" }, { key: "pink", label: "Berry pink" },
];

const pad = (n: number) => String(n).padStart(2, "0");
const minutesToHHMM = (minutes: number) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(Math.round(minutes % 60))}`;
const dayLabel = (days: number[]) => (days.length === 0 ? "No days" : [...days].sort((a, b) => a - b).map((day) => DAY_NAMES[day]).join(" · "));
const ratingText = (section: { rating?: number; ratingNote?: string } | null | undefined) =>
  section?.rating ? `My rating: ${section.rating}/5${section.ratingNote ? ` — ${section.ratingNote}` : ""}` : "Not rated yet";
const courseColor = (course: BuilderCourse | undefined) => courseHex(course?.color ?? "blue");
const prettyTime = (minutes: number) => minutesToTimeLabel(minutes);

/* =========================== Stored state ============================ */

function parseStoredState(raw: unknown): StoredState | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as { courseOptions?: unknown; constraints?: unknown; studyPlan?: unknown };
  if (!Array.isArray(data.courseOptions)) return null;
  const courseOptions: BuilderCourse[] = [];
  for (const item of data.courseOptions) {
    if (!item || typeof item !== "object") continue;
    const course = item as Partial<BuilderCourse>;
    if (typeof course.id !== "string" || typeof course.name !== "string") continue;
    const sections: BuilderSection[] = [];
    if (Array.isArray(course.sections)) {
      for (const rawSection of course.sections) {
        if (!rawSection || typeof rawSection !== "object") continue;
        const s = rawSection as Partial<BuilderSection>;
        if (typeof s.id !== "string" || !Array.isArray(s.days) || typeof s.start !== "number" || typeof s.end !== "number") continue;
        const days = s.days.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6);
        if (days.length === 0 || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end <= s.start) continue;
        sections.push({
          id: s.id, label: typeof s.label === "string" ? s.label : "", days, start: s.start, end: s.end,
          building: typeof s.building === "string" && s.building ? s.building : "Campus",
          professor: typeof s.professor === "string" ? s.professor : "",
          rating: typeof s.rating === "number" && s.rating >= 1 && s.rating <= 5 ? s.rating : undefined,
          ratingNote: typeof s.ratingNote === "string" ? s.ratingNote : "",
        });
      }
    }
    courseOptions.push({
      id: course.id, name: course.name.slice(0, 120), code: (course.code ?? "").slice(0, 20),
      credits: Number.isFinite(Number(course.credits)) ? Math.max(0, Math.min(12, Number(course.credits))) : 3,
      color: typeof course.color === "string" ? course.color : "blue",
      serverCourseId: typeof course.serverCourseId === "string" ? course.serverCourseId : undefined, sections,
    });
  }
  const rawConstraints = (data.constraints && typeof data.constraints === "object" ? data.constraints : {}) as Partial<StoredConstraints>;
  const walkingTimes: Record<string, number> = {};
  if (rawConstraints.walkingTimes && typeof rawConstraints.walkingTimes === "object") {
    for (const [key, value] of Object.entries(rawConstraints.walkingTimes)) {
      const minutes = Number(value);
      if (Number.isFinite(minutes) && minutes >= 0 && minutes <= 60) walkingTimes[key] = minutes;
    }
  }
  const rawStudyPlan = (data.studyPlan && typeof data.studyPlan === "object" ? data.studyPlan : {}) as Partial<StoredStudyPlan>;
  const studyPlan: StoredStudyPlan = {
    count: STUDY_BLOCK_COUNTS.includes(Number(rawStudyPlan.count)) ? Number(rawStudyPlan.count) : DEFAULT_STUDY_PLAN.count,
    lengthMinutes: STUDY_BLOCK_LENGTHS.includes(Number(rawStudyPlan.lengthMinutes)) ? Number(rawStudyPlan.lengthMinutes) : DEFAULT_STUDY_PLAN.lengthMinutes,
  };
  return {
    courseOptions,
    constraints: {
      earliest: typeof rawConstraints.earliest === "string" && /^\d{2}:\d{2}$/.test(rawConstraints.earliest) ? rawConstraints.earliest : "",
      latest: typeof rawConstraints.latest === "string" && /^\d{2}:\d{2}$/.test(rawConstraints.latest) ? rawConstraints.latest : "",
      preferredDays: Array.isArray(rawConstraints.preferredDays) ? rawConstraints.preferredDays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6) : [],
      maxWalkingMinutes: Number.isFinite(Number(rawConstraints.maxWalkingMinutes)) ? Math.max(0, Math.min(60, Number(rawConstraints.maxWalkingMinutes))) : 10,
      maxGapMinutes: typeof rawConstraints.maxGapMinutes === "string" ? rawConstraints.maxGapMinutes : "",
      walkingTimes,
    },
    studyPlan,
  };
}

function optionsFromCurrent(courses: CurrentCourse[]): BuilderCourse[] {
  return courses
    .filter((course) => course.startTime && course.endTime && course.meetingDays.length > 0)
    .map((course) => ({
      id: course.id, serverCourseId: course.id, name: course.name, code: course.code, credits: Number(course.credits) || 3,
      color: course.color || "blue",
      sections: [{
        id: `${course.id}-current`, label: "Current section", days: [...course.meetingDays].sort((a, b) => a - b),
        start: parseTime(course.startTime as string), end: parseTime(course.endTime as string),
        building: course.location?.trim() || "Campus", professor: course.professor || "", rating: undefined, ratingNote: "",
      }],
    }));
}

function planMeetsWalkBudget(plan: GeneratedSchedule, constraints: StoredConstraints, maxWalk: number): boolean {
  const sections = plan.sections;
  for (let i = 0; i < sections.length; i += 1) {
    for (let j = i + 1; j < sections.length; j += 1) {
      const a = sections[i].section;
      const b = sections[j].section;
      const sharesDay = a.days.some((day) => b.days.includes(day));
      if (!sharesDay) continue;
      const earlier = a.start <= b.start ? a : b;
      const later = a.start <= b.start ? b : a;
      const gap = later.start - earlier.end;
      // Only short passing periods are true "back-to-back" walks. Longer gaps give plenty of time.
      if (gap >= 0 && gap <= 30) {
        const walk = walkTime(earlier.building, later.building, constraints.walkingTimes, 5);
        if (walk > maxWalk) return false;
      }
    }
  }
  return true;
}

/* ================================ PAGE =============================== */

export default function ScheduleBuilderPage() {
  useDocumentTitle("Schedule builder");
  const { toast } = useApp();
  const coursesApi = useApi<{ courses: CurrentCourse[] }>("/api/courses");
  const stateApi = useApi<{ data: unknown; updatedAt: string | null }>("/api/state/schedule");

  const [hydrated, setHydrated] = useState(false);
  const [courseOptions, setCourseOptions] = useState<BuilderCourse[]>([]);
  const [constraints, setConstraints] = useState<StoredConstraints>(DEFAULT_CONSTRAINTS);
  const [nonce, setNonce] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [optionModal, setOptionModal] = useState<{ open: boolean; course: BuilderCourse | null }>({ open: false, course: null });
  const [removeTarget, setRemoveTarget] = useState<BuilderCourse | null>(null);
  const [loadCurrentOpen, setLoadCurrentOpen] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [savedFlash, setSavedFlash] = useState("");
  const [persistState, setPersistState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [walkOpen, setWalkOpen] = useState(false);
  const [studyBlockCount, setStudyBlockCount] = useState(DEFAULT_STUDY_PLAN.count);
  const [studyBlockLength, setStudyBlockLength] = useState(DEFAULT_STUDY_PLAN.lengthMinutes);

  const currentCourses = coursesApi.data?.courses ?? [];
  const stateFailed = Boolean(stateApi.error && !stateApi.data);
  const stateLoading = stateApi.loading && !stateApi.data;
  const coursesLoading = coursesApi.loading && !coursesApi.data;

  // Hydrate once: saved builder state if it exists, otherwise build from the current timetable.
  useEffect(() => {
    if (hydrated) return;
    if (stateLoading || coursesLoading) return;
    const stored = parseStoredState(stateApi.data?.data);
    if (stored) {
      setCourseOptions(stored.courseOptions);
      setConstraints(stored.constraints);
      setStudyBlockCount(stored.studyPlan.count);
      setStudyBlockLength(stored.studyPlan.lengthMinutes);
    } else if (coursesApi.data) {
      setCourseOptions(optionsFromCurrent(coursesApi.data.courses ?? []));
    }
    setHydrated(true);
  }, [hydrated, stateLoading, coursesLoading, stateApi.data, coursesApi.data]);

  // Persist changes to module state with a short debounce.
  const persistTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!hydrated || stateFailed) return;
    setPersistState("saving");
    window.clearTimeout(persistTimer.current);
    persistTimer.current = window.setTimeout(async () => {
      try {
        await api("/api/state/schedule", { method: "PUT", body: { data: { courseOptions, constraints, studyPlan: { count: studyBlockCount, lengthMinutes: studyBlockLength } } } });
        setPersistState("saved");
      } catch {
        setPersistState("error");
      }
    }, 650);
    return () => window.clearTimeout(persistTimer.current);
  }, [hydrated, stateFailed, courseOptions, constraints, studyBlockCount, studyBlockLength]);

  // Pick up saved schedule after a reconnect.
  useEffect(() => {
    const onSynced = () => { setNonce((value) => value + 1); };
    window.addEventListener("bb:synced", onSynced);
    return () => window.removeEventListener("bb:synced", onSynced);
  }, []);

  /* ------------------------- Keep constraints ------------------------ */
  const setConstraint = <K extends keyof StoredConstraints>(key: K, value: StoredConstraints[K]) => {
    setConstraints((current) => ({ ...current, [key]: value }));
  };
  const togglePreferredDay = (day: number) => {
    setConstraints((current) => ({
      ...current,
      preferredDays: current.preferredDays.includes(day) ? current.preferredDays.filter((d) => d !== day) : [...current.preferredDays, day].sort((a, b) => a - b),
    }));
  };
  void hasConflict; // shared helper kept available for future manual conflict flags

  /* --------------------------- Build plans -------------------------- */
  const optionMap = useMemo(() => new Map(courseOptions.map((course) => [course.id, course])), [courseOptions]);

  const buildResult = useMemo(() => {
    if (!hydrated) return { results: [] as GeneratedSchedule[], skipped: 0, error: "", totalValid: 0 };
    const options = courseOptions.filter((course) => course.sections.length > 0);
    const skipped = courseOptions.length - options.length;
    if (options.length === 0) return { results: [], skipped, error: "", totalValid: 0 };

    let ruleError = "";
    if (constraints.earliest && constraints.latest && parseTime(constraints.latest) <= parseTime(constraints.earliest)) {
      ruleError = "The latest class end time must be after the earliest start time.";
    }
    const maxWalk = Number(constraints.maxWalkingMinutes);
    if (!ruleError && (!Number.isFinite(maxWalk) || maxWalk < 0 || maxWalk > 60)) {
      ruleError = "Max walking time must be between 0 and 60 minutes.";
    }
    if (!ruleError && constraints.maxGapMinutes !== "") {
      const gap = Number(constraints.maxGapMinutes);
      if (!Number.isFinite(gap) || gap < 5 || gap > 600) ruleError = "Max break between classes must be between 5 and 600 minutes, or left blank.";
    }
    if (ruleError) return { results: [], skipped, error: ruleError, totalValid: 0 };

    const sharedConstraints: ScheduleConstraints = {
      earliestStart: constraints.earliest ? parseTime(constraints.earliest) : undefined,
      latestEnd: constraints.latest ? parseTime(constraints.latest) : undefined,
      preferredDays: constraints.preferredDays.length > 0 ? constraints.preferredDays : undefined,
      maxGapMinutes: constraints.maxGapMinutes !== "" ? Number(constraints.maxGapMinutes) : undefined,
      walkingTimes: constraints.walkingTimes,
    };
    const candidates = buildSchedules(options as unknown as CourseOption[], sharedConstraints, 80);
    const valid = candidates.filter((plan) => planMeetsWalkBudget(plan, constraints, Number.isFinite(maxWalk) ? maxWalk : 10));
    return { results: valid.slice(0, 12), skipped, error: "", totalValid: valid.length };
  }, [hydrated, courseOptions, constraints, nonce]);

  const results = buildResult.results;
  useEffect(() => {
    setSelectedIndex((index) => Math.min(index, Math.max(0, results.length - 1)));
  }, [results.length]);
  const plan = results[selectedIndex] ?? results[0] ?? null;

  /* ---------------------- Study blocks & free time ------------------- */
  const planClassBlocks: PlanClassBlock[] = useMemo(
    () => (plan ? plan.sections.map((section) => ({ days: section.section.days, start: section.section.start, end: section.section.end })) : []),
    [plan],
  );
  const studyBlocks: StudyBlock[] = useMemo(
    () => (plan ? suggestStudyBlocks(planClassBlocks, { count: studyBlockCount, lengthMinutes: studyBlockLength }) : []),
    [plan, planClassBlocks, studyBlockCount, studyBlockLength],
  );
  const freeMinutes = useMemo(() => (plan ? weeklyFreeMinutes(planClassBlocks) : 0), [plan, planClassBlocks]);
  const classMinutesWeekly = useMemo(
    () => planClassBlocks.reduce((sum, block) => sum + (block.end - block.start) * block.days.filter((day) => day >= 0 && day <= 4).length, 0),
    [planClassBlocks],
  );
  const studyMinutes = studyBlocks.reduce((sum, block) => sum + (block.end - block.start), 0);

  /* ------------------------ Buildings & pairs ----------------------- */
  const buildings = useMemo(() => {
    const set = new Set<string>();
    for (const course of courseOptions) for (const section of course.sections) set.add(section.building || "Campus");
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [courseOptions]);
  const buildingPairs = useMemo(() => {
    const pairs: { key: string; a: string; b: string }[] = [];
    for (let i = 0; i < buildings.length; i += 1) for (let j = i + 1; j < buildings.length; j += 1) pairs.push({ key: `${buildings[i]}|${buildings[j]}`, a: buildings[i], b: buildings[j] });
    return pairs;
  }, [buildings]);
  const pairValue = (key: string) => (constraints.walkingTimes[key] ?? 5);
  const setPairValue = (key: string, value: string) => {
    const minutes = Math.max(0, Math.min(60, Math.round(Number(value) || 0)));
    setConstraints((current) => ({ ...current, walkingTimes: { ...current.walkingTimes, [key]: minutes } }));
  };

  /* ----------------------------- Actions ---------------------------- */
  const planCredits = plan ? plan.sections.reduce((sum, section) => sum + (optionMap.get(section.courseId)?.credits ?? 0), 0) : 0;

  const resetRules = () => setConstraints((current) => ({ ...DEFAULT_CONSTRAINTS, walkingTimes: current.walkingTimes }));

  const savePlanAsCourses = async () => {
    if (!plan) return;
    setSaveBusy(true);
    setSavedFlash("");
    try {
      const serverIds: Record<string, string> = {};
      let updated = 0;
      let created = 0;
      for (const section of plan.sections) {
        const option = optionMap.get(section.courseId);
        const body = {
          name: section.name, code: section.code || option?.code || "", credits: option?.credits ?? 3,
          professor: section.section.professor ?? "", color: option?.color ?? "blue",
          meetingDays: section.section.days, startTime: minutesToHHMM(section.section.start), endTime: minutesToHHMM(section.section.end),
          location: section.section.building === "Campus" ? "" : section.section.building,
        };
        const existing = (option?.serverCourseId ? currentCourses.find((course) => course.id === option.serverCourseId) : undefined)
          ?? currentCourses.find((course) => (section.code && course.code && course.code.toUpperCase() === section.code.toUpperCase()) || course.name.trim().toLowerCase() === section.name.trim().toLowerCase());
        if (existing) {
          await api(`/api/courses/${existing.id}`, { method: "PATCH", body });
          serverIds[section.courseId] = existing.id;
          updated += 1;
        } else {
          const result = await api<{ course: { id: string } }>("/api/courses", { method: "POST", body });
          serverIds[section.courseId] = result.course.id;
          created += 1;
        }
      }
      setCourseOptions((current) => current.map((option) => (serverIds[option.id] ? { ...option, serverCourseId: serverIds[option.id] } : option)));
      coursesApi.reload();
      const message = `Saved to your timetable: ${updated} updated${created > 0 ? `, ${created} added` : ""}. Today’s classes and the dashboard now follow this plan.`;
      setSavedFlash(message);
      toast(message, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setSaveBusy(false);
    }
  };

  const confirmLoadCurrent = () => {
    const options = optionsFromCurrent(currentCourses);
    setCourseOptions(options);
    setLoadCurrentOpen(false);
    setSelectedIndex(0);
    setSavedFlash("");
    if (options.length === 0) toast("None of your current courses have meeting days and times yet. Add options by hand instead.", "info");
    else toast(`Loaded ${options.length} course${options.length === 1 ? "" : "s"} from your timetable as options.`, "success");
  };

  /* ----------------------------- Render ----------------------------- */
  if (!hydrated && (stateLoading || coursesLoading)) {
    return (
      <div>
        <PageHeader eyebrow="Plan" title="Schedule builder." />
        <LoadingState rows={4} label="Loading your course options" />
      </div>
    );
  }

  const hasOptionsWithSections = courseOptions.some((course) => course.sections.length > 0);
  const rulesSummary: string[] = [];
  if (constraints.earliest) rulesSummary.push(`No classes before ${prettyTime(parseTime(constraints.earliest))}`);
  if (constraints.latest) rulesSummary.push(`No classes after ${prettyTime(parseTime(constraints.latest))}`);
  if (constraints.preferredDays.length > 0) rulesSummary.push(`Only on ${dayLabel(constraints.preferredDays)}`);
  if (Number(constraints.maxWalkingMinutes) !== 10) rulesSummary.push(constraints.maxWalkingMinutes === 0 ? "No walking between buildings" : `At most ${constraints.maxWalkingMinutes} min walk`);
  if (constraints.maxGapMinutes !== "") rulesSummary.push(`Breaks up to ${constraints.maxGapMinutes} min`);

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Plan"
        title="Schedule builder."
        description="List the sections you’re considering. Blue Book finds conflict-free weekly plans that respect your earliest class, preferred days, and how far you’re willing to walk between buildings."
        actions={
          <>
            <Link to="/calendar" className="btn-secondary"><CalendarDays className="h-4 w-4" aria-hidden="true" /> Calendar</Link>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setOptionModal({ open: true, course: null })}>Add course option</Button>
          </>
        }
      />

      {stateFailed && (
        <InlineNotice tone="warning" className="mb-4">
          Could not load your saved builder setup{stateApi.error ? ` (${stateApi.error})` : ""}. Showing options from your current courses. Changes on this page won’t sync until you reload.
        </InlineNotice>
      )}
      {coursesApi.error && !coursesApi.data && (
        <InlineNotice tone="warning" className="mb-4" action={<Button variant="secondary" size="sm" onClick={coursesApi.reload}>Try again</Button>}>
          Your current timetable could not load ({coursesApi.error}). You can still add course options and build plans; saving to your timetable may fail until it loads.
        </InlineNotice>
      )}

      <div className="grid gap-5 xl:grid-cols-12">
        {/* ----------------------- Left: options & rules ------------------- */}
        <div className="space-y-5 xl:col-span-5">
          <Card className="p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="section-label">Course options</p>
                <h2 className="mt-1 text-[15px] font-bold text-ink">{courseOptions.length} course{courseOptions.length === 1 ? "" : "s"} in the mix</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => setLoadCurrentOpen(true)} disabled={currentCourses.length === 0 && coursesApi.loading} title="Replace these options with your current timetable">
                  Load current
                </Button>
                <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOptionModal({ open: true, course: null })}>Add</Button>
              </div>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">Add each course you might take, with every section you’d accept. More sections means more conflict-free plans.</p>

            {courseOptions.length === 0 ? (
              <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
                <span className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-surface text-primary"><BookOpen className="h-5 w-5" aria-hidden="true" /></span>
                <p className="text-sm font-semibold text-ink">No course options yet</p>
                <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-muted">Add a course with one or more sections, or load the courses already on your timetable to rearrange them.</p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setOptionModal({ open: true, course: null })}>Add a course option</Button>
                  {optionsFromCurrent(currentCourses).length > 0 && (
                    <Button variant="secondary" size="sm" onClick={() => setLoadCurrentOpen(true)}>Load my current courses</Button>
                  )}
                </div>
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {courseOptions.map((course) => (
                  <li key={course.id} className="rounded-2xl border border-line bg-paper/35 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: courseColor(course) }} aria-hidden="true" />
                          <p className="text-sm font-bold leading-snug text-ink">{course.name}</p>
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {course.code && `${course.code} · `}{course.credits} credit{course.credits === 1 ? "" : "s"} · {course.sections.length} section{course.sections.length === 1 ? "" : "s"}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${course.name} option and sections`} title="Edit course option" onClick={() => setOptionModal({ open: true, course })}>
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${course.name} from the mix`} title="Remove course option" onClick={() => setRemoveTarget(course)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {course.sections.length === 0 ? (
                      <p className="mt-2.5 rounded-xl bg-warning/15 px-3 py-2 text-xs font-medium leading-relaxed text-ink">
                        No sections yet. This course is skipped when building plans. Edit it to add at least one section.
                      </p>
                    ) : (
                      <ul className="mt-2.5 space-y-2">
                        {course.sections.map((section) => (
                          <li key={section.id} className="rounded-xl bg-surface/80 px-3 py-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                              <span className="text-xs font-bold text-ink">{section.label || "Section"}</span>
                              <span className="text-xs font-semibold tabular-nums text-ink">{prettyTime(section.start)} – {prettyTime(section.end)}</span>
                            </div>
                            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                              <span className="font-semibold text-primary">{dayLabel(section.days)}</span>
                              <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" aria-hidden="true" />{section.building || "Campus"}</span>
                              {section.professor && <span>· {section.professor}</span>}
                            </p>
                            <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted">
                              <Star className={cn("h-3 w-3", section.rating ? "fill-lemon text-lemon" : "text-faint")} aria-hidden="true" />
                              {ratingText(section)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
              Professor ratings are only what you type in yourself. Blue Book never scrapes rating sites or makes up a rating. “Not rated yet” stays blank until you add one.
            </p>
            <div className="mt-3 border-t border-line/70 pt-3 text-[11px] text-muted">
              {persistState === "saving" && <span className="inline-flex items-center gap-1.5"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Saving your setup…</span>}
              {persistState === "saved" && <span className="inline-flex items-center gap-1.5"><Check className="h-3 w-3 text-success" aria-hidden="true" /> Setup saved to your account.</span>}
              {persistState === "error" && <span className="font-medium text-danger">Could not sync your setup. It stays in this tab; check your connection.</span>}
              {persistState === "idle" && <span>Your options and rules save automatically.</span>}
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">Rules</p>
                <h2 className="mt-1 text-[15px] font-bold text-ink">What does a good week look like?</h2>
              </div>
              <button type="button" className="link text-xs" onClick={resetRules}>Reset rules</button>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="No classes before" htmlFor="rule-earliest" hint="Leave blank for no limit.">
                <Input id="rule-earliest" type="time" value={constraints.earliest} onChange={(event) => setConstraint("earliest", event.target.value)} />
              </Field>
              <Field label="No classes after" htmlFor="rule-latest" hint="Based on when class ends.">
                <Input id="rule-latest" type="time" value={constraints.latest} onChange={(event) => setConstraint("latest", event.target.value)} />
              </Field>
            </div>

            <div className="mt-4">
              <p className="label">Preferred days</p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Preferred days. If any are selected, every class must fall only on these days.">
                {DAY_NAMES.map((day, index) => {
                  const active = constraints.preferredDays.includes(index);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={active}
                      aria-label={`${DAY_LONG[index]}${active ? ", selected" : ""}`}
                      onClick={() => togglePreferredDay(index)}
                      className={cn("h-9 min-w-[44px] rounded-xl border px-2 text-xs font-bold transition", active ? "border-primary bg-primary text-primary-ink" : "border-line bg-paper/50 text-muted hover:border-primary/40 hover:text-ink")}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
              <p className="hint">
                {constraints.preferredDays.length === 0
                  ? "Any day is fine. Pick days to keep every class on those days (for example, to protect a work shift or a free Friday)."
                  : `Every class must fall only on ${dayLabel(constraints.preferredDays)}. Classes that meet partly on other days will be skipped.`}
              </p>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="Max walk between buildings (minutes)" htmlFor="rule-walk" hint="For back-to-back classes (30 min apart or less), the walk between buildings must fit the gap and stay within this limit.">
                <Input id="rule-walk" type="number" inputMode="numeric" min={0} max={60} step={1} value={String(constraints.maxWalkingMinutes)} onChange={(event) => setConstraint("maxWalkingMinutes", Math.max(0, Math.min(60, Number(event.target.value) || 0)))} />
              </Field>
              <Field label="Max break between classes (minutes)" htmlFor="rule-gap" hint="Optional. Blank means no limit. Useful if you don’t want a 4-hour gap on campus.">
                <Input id="rule-gap" type="number" inputMode="numeric" min={5} max={600} step={5} value={constraints.maxGapMinutes} onChange={(event) => setConstraint("maxGapMinutes", event.target.value)} placeholder="No limit" />
              </Field>
            </div>

            <div className="mt-4 rounded-xl border border-line bg-paper/40">
              <button type="button" className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left" onClick={() => setWalkOpen((value) => !value)} aria-expanded={walkOpen}>
                <span className="text-xs font-bold text-ink">Building walk times <span className="font-medium text-muted">({buildings.length} building{buildings.length === 1 ? "" : "s"} · default 5 min)</span></span>
                <span className="text-[11px] font-semibold text-primary">{walkOpen ? "Hide" : "Adjust"}</span>
              </button>
              {walkOpen && (
                <div className="border-t border-line px-3.5 py-3">
                  <p className="text-[11px] leading-relaxed text-muted">We assume 5 minutes between different buildings unless you change it. Set 0 for classes in the same building complex. These times are saved with your rules.</p>
                  {buildingPairs.length === 0 ? (
                    <p className="mt-2 text-xs text-muted">Add sections with building names to see building pairs here.</p>
                  ) : (
                    <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                      {buildingPairs.map((pair) => (
                        <li key={pair.key} className="flex items-center justify-between gap-2 rounded-lg bg-surface/80 px-2.5 py-2">
                          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-ink" title={`${pair.a} to ${pair.b}`}>{pair.a} ↔ {pair.b}</span>
                          <span className="flex shrink-0 items-center gap-1">
                            <label htmlFor={`walk-${pair.key}`} className="sr-only">Walk minutes from {pair.a} to {pair.b}</label>
                            <input id={`walk-${pair.key}`} type="number" min={0} max={60} step={1} value={pairValue(pair.key)} onChange={(event) => setPairValue(pair.key, event.target.value)} className="input !w-16 !px-2 !py-1 text-center !text-xs" aria-label={`Walk minutes between ${pair.a} and ${pair.b}`} />
                            <span className="text-[10px] font-medium text-muted">min</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* ------------------------- Right: plans -------------------------- */}
        <div className="min-w-0 space-y-4 xl:col-span-7">
          {!hasOptionsWithSections ? (
            <EmptyState
              icon={<CalendarDays className="h-6 w-6" />}
              title="Build a week that actually works"
              description="Add the courses you’re considering on the left. Blue Book tries every section combination and shows plans with no time conflicts, respecting your rules."
              action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setOptionModal({ open: true, course: null })}>Add your first course option</Button>}
            />
          ) : buildResult.error ? (
            <Card className="border-danger/25 bg-danger/[0.04] p-5" role="alert">
              <p className="flex items-center gap-2 text-sm font-bold text-ink"><AlertTriangle className="h-4 w-4 text-danger" aria-hidden="true" /> Check your rules</p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{buildResult.error}</p>
            </Card>
          ) : results.length === 0 ? (
            <Card className="p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-coral/15 text-coral"><AlertTriangle className="h-5 w-5" aria-hidden="true" /></span>
                <div>
                  <h2 className="font-display text-2xl leading-tight text-ink">No conflict-free plan with these rules</h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">
                    Every combination either overlaps in time, breaks one of your rules, or has no section that fits. Try one of these changes:
                  </p>
                </div>
              </div>
              {rulesSummary.length > 0 && (
                <div className="mt-4 rounded-xl bg-paper px-3.5 py-3 text-xs">
                  <p className="font-bold text-ink">Rules currently applied</p>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted">{rulesSummary.map((rule) => <li key={rule}>{rule}</li>)}</ul>
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {(constraints.earliest || constraints.latest) && <Button variant="secondary" size="sm" onClick={() => setConstraints((current) => ({ ...current, earliest: "", latest: "" }))}>Clear time limits</Button>}
                {constraints.preferredDays.length > 0 && <Button variant="secondary" size="sm" onClick={() => setConstraint("preferredDays", [])}>Allow any day</Button>}
                {constraints.maxGapMinutes !== "" && <Button variant="secondary" size="sm" onClick={() => setConstraint("maxGapMinutes", "")}>Clear max break</Button>}
                {optionsFromCurrent(currentCourses).length > 0 && <Button variant="secondary" size="sm" onClick={() => setLoadCurrentOpen(true)}>Load current timetable</Button>}
              </div>
              <ul className="mt-4 space-y-1.5 text-xs leading-relaxed text-muted">
                <li>• Add another section for the course with the fewest options. One extra time slot often unlocks several plans.</li>
                <li>• Raise “Max walk” if back-to-back classes are being rejected for walking time.</li>
                <li>• Double-check each section’s days and times if a plan seems impossible.</li>
              </ul>
              {buildResult.skipped > 0 && (
                <p className="mt-3 text-xs font-medium text-warning">{buildResult.skipped} course option{buildResult.skipped === 1 ? " has" : "s have"} no sections and {buildResult.skipped === 1 ? "was" : "were"} skipped. Add at least one section to include {buildResult.skipped === 1 ? "it" : "them"}.</p>
              )}
            </Card>
          ) : (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="section-label">Conflict-free plans</p>
                  <h2 className="mt-1 font-display text-3xl leading-none text-ink">
                    {buildResult.totalValid} plan{buildResult.totalValid === 1 ? "" : "s"} found
                    <span className="ml-2 font-sans text-xs font-medium text-muted">{buildResult.totalValid > results.length ? `showing first ${results.length}` : "ready to compare"}</span>
                  </h2>
                </div>
                <Button variant="secondary" size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => setNonce((value) => value + 1)}>Rebuild plans</Button>
              </div>

              {buildResult.skipped > 0 && (
                <InlineNotice tone="warning">{buildResult.skipped} course option{buildResult.skipped === 1 ? " has" : "s have"} no sections and {buildResult.skipped === 1 ? "was" : "were"} skipped in these plans.</InlineNotice>
              )}

              {/* Plan picker */}
              <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Schedule plans">
                {results.map((option, index) => {
                  const credits = option.sections.reduce((sum, section) => sum + (optionMap.get(section.courseId)?.credits ?? 0), 0);
                  const active = index === selectedIndex;
                  return (
                    <button
                      key={index}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedIndex(index)}
                      className={cn("shrink-0 rounded-2xl border px-3.5 py-2.5 text-left transition", active ? "border-primary bg-primary text-primary-ink shadow-sm" : "border-line bg-surface text-ink hover:border-primary/40")}
                    >
                      <span className="block text-xs font-bold">Plan {index + 1}</span>
                      <span className={cn("mt-0.5 block whitespace-nowrap text-[10px] font-medium", active ? "text-primary-ink/75" : "text-muted")}>
                        {prettyTime(option.earliest)}–{prettyTime(option.latest)} · {credits} cr
                      </span>
                    </button>
                  );
                })}
              </div>

              {plan && (
                <Card className="overflow-hidden">
                  {/* Plan summary */}
                  <div className="flex flex-col gap-3 border-b border-line px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper px-2.5 py-1 text-[11px] font-bold text-ink"><Clock className="h-3 w-3 text-primary" aria-hidden="true" /> {prettyTime(plan.earliest)} – {prettyTime(plan.latest)}</span>
                      <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold", planCredits > 18 ? "border-coral/40 bg-coral/15 text-ink" : "border-line bg-paper text-ink")}>
                        <GraduationCap className="h-3 w-3 text-primary" aria-hidden="true" /> {planCredits} credits
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper px-2.5 py-1 text-[11px] font-bold text-ink" title="Total walking minutes across all building changes in this plan">
                        <MapPin className="h-3 w-3 text-primary" aria-hidden="true" /> {plan.walkingMinutes} min campus walking
                      </span>
                      <Pill tone="success" className="!text-[11px]"><Check className="h-3 w-3" aria-hidden="true" /> No time conflicts</Pill>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button type="button" className="btn-icon h-8 w-8 border border-line" aria-label="Previous plan" disabled={selectedIndex <= 0} onClick={() => setSelectedIndex((index) => Math.max(0, index - 1))}><ChevronLeft className="h-4 w-4" /></button>
                      <span className="text-xs font-semibold tabular-nums text-muted">{selectedIndex + 1} / {results.length}</span>
                      <button type="button" className="btn-icon h-8 w-8 border border-line" aria-label="Next plan" disabled={selectedIndex >= results.length - 1} onClick={() => setSelectedIndex((index) => Math.min(results.length - 1, index + 1))}><ChevronRight className="h-4 w-4" /></button>
                    </div>
                  </div>

                  {planCredits > 18 && (
                    <div className="border-b border-coral/20 bg-coral/[0.07] px-4 py-3 sm:px-5">
                      <p className="flex items-start gap-2 text-xs font-medium leading-relaxed text-ink" role="note">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-coral" aria-hidden="true" />
                        <span><strong className="font-bold">Credit-load warning:</strong> {planCredits} credits is a heavy load. Full-time is often 12–15, and many schools cap a normal semester at 18. More credits can mean more exams in the same week — talk with your advisor before committing.</span>
                      </p>
                    </div>
                  )}

                  {/* Weekly grid */}
                  <div className="px-3 py-4 sm:px-5">
                    <ScheduleGrid plan={plan} optionMap={optionMap} studyBlocks={studyBlocks} />
                  </div>

                  {/* Study blocks & free time */}
                  <div className="border-t border-line px-4 py-4 sm:px-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                      <div>
                        <p className="section-label">Study blocks &amp; free time</p>
                        <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">Study blocks fit inside free windows around your classes, with a 15-minute gap from classes. They are suggestions and are not added to your calendar automatically.</p>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-3">
                        <Field label="Blocks per week" htmlFor="study-block-count">
                          <Select id="study-block-count" value={String(studyBlockCount)} onChange={(event) => setStudyBlockCount(Number(event.target.value))}>
                            {STUDY_BLOCK_COUNTS.map((count) => <option key={count} value={count}>{count} blocks</option>)}
                          </Select>
                        </Field>
                        <Field label="Block length" htmlFor="study-block-length">
                          <Select id="study-block-length" value={String(studyBlockLength)} onChange={(event) => setStudyBlockLength(Number(event.target.value))}>
                            {STUDY_BLOCK_LENGTHS.map((minutes) => <option key={minutes} value={minutes}>{minutes} min</option>)}
                          </Select>
                        </Field>
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div className="rounded-xl bg-paper px-3 py-2.5"><p className="text-sm font-bold text-ink">{formatMinutesLabel(classMinutesWeekly)}</p><p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Class time M–F</p></div>
                      <div className="rounded-xl bg-paper px-3 py-2.5"><p className="text-sm font-bold text-ink">{formatMinutesLabel(freeMinutes)}</p><p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Free · 9 AM–9 PM</p></div>
                      <div className="rounded-xl bg-success/10 px-3 py-2.5"><p className="text-sm font-bold text-ink">{studyBlocks.length > 0 ? formatMinutesLabel(studyMinutes) : "None"}</p><p className="text-[10px] font-semibold uppercase tracking-wider text-muted">{studyBlocks.length} study block{studyBlocks.length === 1 ? "" : "s"}</p></div>
                      <div className="rounded-xl bg-paper px-3 py-2.5"><p className="text-sm font-bold text-ink">{formatMinutesLabel(Math.max(0, freeMinutes - studyMinutes))}</p><p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Open after study</p></div>
                    </div>
                    {studyBlocks.length > 0 ? (
                      <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
                        {studyBlocks.map((block, index) => (
                          <li key={`${block.day}-${block.start}-${index}`} className="flex items-center justify-between gap-2 rounded-xl border border-success/25 bg-success/[0.06] px-3 py-2 text-xs">
                            <span className="font-semibold text-ink">{DAY_LONG[block.day]} · {prettyTime(block.start)}–{prettyTime(block.end)}</span>
                            <span className="shrink-0 text-[11px] text-muted">{block.end - block.start} min</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-3 rounded-xl border border-dashed border-line bg-paper/40 px-3.5 py-3 text-xs leading-relaxed text-muted">No free window is long enough for these study blocks. Try a shorter block length or check your class times.</p>
                    )}
                    <p className="mt-2 text-[11px] leading-relaxed text-muted">Free time counts gaps of 15+ minutes on Monday–Friday between 9 AM and 9 PM. Study suggestions keep a 15-minute buffer from classes and a 10-minute break between blocks. Always confirm class times with your school.</p>
                  </div>

                  {/* Sections list */}
                  <div className="border-t border-line px-4 py-4 sm:px-5">
                    <p className="section-label mb-2.5">Classes in plan {selectedIndex + 1}</p>
                    <ul className="space-y-2">
                      {plan.sections.map((section) => {
                        const option = optionMap.get(section.courseId);
                        return (
                          <li key={`${section.courseId}-${section.section.id}`} className="flex flex-col gap-1.5 rounded-xl border border-line bg-paper/40 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex min-w-0 items-start gap-2.5">
                              <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: courseColor(option) }} aria-hidden="true" />
                              <div className="min-w-0">
                                <p className="text-sm font-bold leading-snug text-ink">{section.name} {section.code ? <span className="font-medium text-muted">· {section.code}</span> : null}</p>
                                <p className="mt-0.5 text-xs text-muted">
                                  {section.section.label || "Section"} · {dayLabel(section.section.days)} · {prettyTime(section.section.start)}–{prettyTime(section.section.end)} · {section.section.building || "Campus"}
                                </p>
                                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                                  {section.section.professor ? <span>{section.section.professor}</span> : <span className="text-faint">Professor not entered</span>}
                                  <span className="inline-flex items-center gap-1"><Star className={cn("h-3 w-3", section.section.rating ? "fill-lemon text-lemon" : "text-faint")} aria-hidden="true" />{ratingText(section.section)}</span>
                                </p>
                              </div>
                            </div>
                            <span className="shrink-0 self-start rounded-full bg-surface px-2.5 py-1 text-[11px] font-bold text-ink sm:self-center">{option?.credits ?? 3} cr</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  {/* Save */}
                  <div className="flex flex-col gap-3 border-t border-line bg-paper/40 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                    <p className="max-w-md text-[11px] leading-relaxed text-muted">
                      <strong className="font-semibold text-ink">Save as my courses</strong> updates these courses’ meeting days, times, rooms, and professors in your timetable. Other courses stay in your list. You can edit everything later on the Calendar or Grades page.
                    </p>
                    <Button loading={saveBusy} icon={!saveBusy ? <Check className="h-4 w-4" /> : undefined} onClick={() => void savePlanAsCourses()} className="shrink-0">
                      {saveBusy ? "Saving…" : `Save plan ${selectedIndex + 1} as my courses`}
                    </Button>
                  </div>
                </Card>
              )}
              {savedFlash && <InlineNotice tone="success">{savedFlash}</InlineNotice>}
              <p className="text-[11px] leading-relaxed text-muted">
                Plans are built locally in your browser from the sections you entered. Always confirm section times and rooms in your school’s official course schedule before you register.
              </p>
            </>
          )}
        </div>
      </div>

      {/* ------------------------------ Modals ----------------------------- */}
      {optionModal.open && (
        <CourseOptionModal
          course={optionModal.course}
          defaultColor={OPTION_COLORS[courseOptions.length % OPTION_COLORS.length].key}
          onClose={() => setOptionModal({ open: false, course: null })}
          onSave={(saved) => {
            setCourseOptions((current) => (current.some((item) => item.id === saved.id) ? current.map((item) => (item.id === saved.id ? saved : item)) : [...current, saved]));
            setOptionModal({ open: false, course: null });
            setSavedFlash("");
            toast(optionModal.course ? "Course option updated. Plans rebuilt." : "Course option added. Plans rebuilt.", "success");
            setNonce((value) => value + 1);
          }}
        />
      )}

      <ConfirmDialog open={Boolean(removeTarget)} onClose={() => setRemoveTarget(null)} onConfirm={() => { if (removeTarget) { setCourseOptions((current) => current.filter((course) => course.id !== removeTarget.id)); toast(`${removeTarget.name} removed from the mix.`, "success"); } setRemoveTarget(null); }} title={`Remove ${removeTarget?.name ?? "course"} from the mix?`} confirmLabel="Remove option">
        <p>Its sections are removed from the builder and from any plans. Courses already on your timetable are not deleted; you can load them again with “Load current”.</p>
      </ConfirmDialog>

      <ConfirmDialog open={loadCurrentOpen} onClose={() => setLoadCurrentOpen(false)} onConfirm={confirmLoadCurrent} title="Load your current courses?" confirmLabel="Replace options" tone="primary">
        <p>This replaces the course options above with the {optionsFromCurrent(currentCourses).length} course{optionsFromCurrent(currentCourses).length === 1 ? "" : "s"} on your timetable that have meeting days and times. Your rules stay the same. Changes are not saved to your timetable until you press “Save plan as my courses”.</p>
      </ConfirmDialog>
    </div>
  );
}

/* ========================== Weekly grid view ======================== */

const HOUR_PX = 46;

function ScheduleGrid({ plan, optionMap, studyBlocks = [] }: { plan: GeneratedSchedule; optionMap: Map<string, BuilderCourse>; studyBlocks?: StudyBlock[] }) {
  const usedDays = new Set<number>();
  for (const section of plan.sections) for (const day of section.section.days) usedDays.add(day);
  for (const block of studyBlocks) usedDays.add(block.day);
  const days = [0, 1, 2, 3, 4].concat(usedDays.has(5) ? [5] : [], usedDays.has(6) ? [6] : []);
  const earliest = Math.min(...plan.sections.map((section) => section.section.start), ...studyBlocks.map((block) => block.start));
  const latest = Math.max(...plan.sections.map((section) => section.section.end), ...studyBlocks.map((block) => block.end));
  const rangeStart = Math.max(5, Math.floor(Math.min(earliest, 8 * 60) / 60)) * 60;
  const rangeEnd = Math.min(24, Math.ceil(Math.max(latest, 17 * 60) / 60)) * 60;
  const totalHours = Math.max(1, (rangeEnd - rangeStart) / 60);
  const height = totalHours * HOUR_PX;
  const hours = Array.from({ length: totalHours + 1 }, (_, index) => rangeStart + index * 60);
  const gridCols = `repeat(${days.length}, minmax(0, 1fr))`;

  return (
    <div>
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[640px]">
          {/* Day headers */}
          <div className="flex">
            <div className="w-14 shrink-0" />
            <div className="grid flex-1 gap-1" style={{ gridTemplateColumns: gridCols }}>
              {days.map((day) => (
                <div key={day} className="rounded-lg bg-paper px-1 py-1.5 text-center text-[11px] font-bold uppercase tracking-wider text-muted">
                  {DAY_NAMES[day]}
                </div>
              ))}
            </div>
          </div>
          {/* Body */}
          <div className="mt-1 flex">
            <div className="relative w-14 shrink-0" style={{ height }}>
              {hours.map((minutes) => (
                <span key={minutes} className="absolute right-2 -translate-y-1/2 text-[10px] font-semibold tabular-nums text-faint" style={{ top: ((minutes - rangeStart) / 60) * HOUR_PX }}>
                  {minutes === rangeStart ? "" : prettyTime(minutes).replace(":00", "")}
                </span>
              ))}
            </div>
            <div className="grid flex-1 gap-1" style={{ gridTemplateColumns: gridCols }}>
              {days.map((day) => {
                const daySections = plan.sections.filter((section) => section.section.days.includes(day));
                const dayStudyBlocks = studyBlocks.filter((block) => block.day === day);
                return (
                  <div
                    key={day}
                    className="relative overflow-hidden rounded-xl border border-line/70 bg-paper/35"
                    style={{ height, backgroundImage: `repeating-linear-gradient(to bottom, transparent, transparent ${HOUR_PX - 1}px, rgb(var(--line) / 0.55) ${HOUR_PX - 1}px, rgb(var(--line) / 0.55) ${HOUR_PX}px)` }}
                  >
                    {daySections.length === 0 && dayStudyBlocks.length === 0 && (
                      <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-[10px] font-medium text-faint">Free</span>
                    )}
                    {daySections.map((section) => {
                      const option = optionMap.get(section.courseId);
                      const hex = courseColor(option);
                      const top = ((section.section.start - rangeStart) / 60) * HOUR_PX;
                      const blockHeight = Math.max(28, ((section.section.end - section.section.start) / 60) * HOUR_PX - 2);
                      const compact = blockHeight < 42;
                      return (
                        <div
                          key={`${section.courseId}-${section.section.id}`}
                          className="absolute inset-x-1 overflow-hidden rounded-lg border-l-4 px-1.5 py-1 shadow-sm"
                          style={{ top: top + 1, height: blockHeight, backgroundColor: `${hex}26`, borderLeftColor: hex }}
                          title={`${section.name}${section.code ? ` (${section.code})` : ""} · ${section.section.label ?? "Section"} · ${prettyTime(section.section.start)}–${prettyTime(section.section.end)} · ${section.section.building || "Campus"}${section.section.professor ? ` · ${section.section.professor}` : ""}`}
                          role="group"
                          aria-label={`${section.name}, ${prettyTime(section.section.start)} to ${prettyTime(section.section.end)}, ${section.section.building || "Campus"}`}
                        >
                          <p className={cn("truncate font-bold leading-tight text-ink", compact ? "text-[10px]" : "text-[11px]")}>{section.code || section.name}</p>
                          {!compact && <p className="truncate text-[10px] leading-tight text-muted">{prettyTime(section.section.start)}–{prettyTime(section.section.end)}</p>}
                          {!compact && blockHeight >= 58 && <p className="truncate text-[10px] leading-tight text-muted">{section.section.building || "Campus"}</p>}
                        </div>
                      );
                    })}
                    {dayStudyBlocks.map((block, index) => {
                      const top = ((block.start - rangeStart) / 60) * HOUR_PX;
                      const blockHeight = Math.max(24, ((block.end - block.start) / 60) * HOUR_PX - 2);
                      return (
                        <div
                          key={`study-${block.day}-${block.start}-${index}`}
                          className="absolute inset-x-1 overflow-hidden rounded-lg border border-dashed border-success/70 bg-success/15 px-1.5 py-1"
                          style={{ top: top + 1, height: blockHeight }}
                          title={`Suggested study block · ${prettyTime(block.start)}–${prettyTime(block.end)}`}
                          aria-label={`Suggested study block, ${prettyTime(block.start)} to ${prettyTime(block.end)}`}
                        >
                          <p className="truncate text-[10px] font-bold leading-tight text-ink">Study</p>
                          {blockHeight >= 38 && <p className="truncate text-[10px] leading-tight text-muted">{minutesToHHMM(block.start)}–{minutesToHHMM(block.end)}</p>}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-muted">Grid shows {prettyTime(rangeStart)} to {prettyTime(rangeEnd)}. Blank space is free time; green blocks are suggested study time. Scroll sideways on a narrow screen. Times are shown in your device’s local time.</p>
    </div>
  );
}

/* ======================== Course option modal ======================== */

interface SectionDraft { key: string; label: string; days: number[]; start: string; end: string; building: string; professor: string; rating: string; ratingNote: string }

function CourseOptionModal({
  course, defaultColor, onClose, onSave,
}: {
  course: BuilderCourse | null; defaultColor: string; onClose: () => void; onSave: (course: BuilderCourse) => void;
}) {
  const [name, setName] = useState(course?.name ?? "");
  const [code, setCode] = useState(course?.code ?? "");
  const [credits, setCredits] = useState(String(course?.credits ?? 3));
  const [color, setColor] = useState(course?.color ?? defaultColor);
  const [sections, setSections] = useState<SectionDraft[]>(() => {
    if (course && course.sections.length > 0) {
      return course.sections.map((section) => ({
        key: section.id, label: section.label ?? "", days: [...section.days], start: minutesToHHMM(section.start), end: minutesToHHMM(section.end),
        building: section.building === "Campus" ? "" : section.building, professor: section.professor ?? "",
        rating: section.rating ? String(section.rating) : "", ratingNote: section.ratingNote ?? "",
      }));
    }
    return [{ key: uid("sec"), label: "Section A", days: [], start: "10:00", end: "10:50", building: "", professor: "", rating: "", ratingNote: "" }];
  });
  const [errors, setErrors] = useState<string[]>([]);

  const addSection = () => setSections((current) => [...current, { key: uid("sec"), label: `Section ${String.fromCharCode(65 + current.length)}`, days: [], start: "11:00", end: "11:50", building: "", professor: "", rating: "", ratingNote: "" }]);
  const removeSection = (key: string) => setSections((current) => current.filter((section) => section.key !== key));
  const updateSection = (key: string, patch: Partial<SectionDraft>) => { setSections((current) => current.map((section) => (section.key === key ? { ...section, ...patch } : section))); setErrors([]); };
  const toggleDay = (key: string, day: number) => {
    setSections((current) => current.map((section) => (section.key === key ? { ...section, days: section.days.includes(day) ? section.days.filter((d) => d !== day) : [...section.days, day].sort((a, b) => a - b) } : section)));
    setErrors([]);
  };

  const submit = () => {
    const problems: string[] = [];
    if (!name.trim()) problems.push("Add the course name.");
    else if (name.trim().length > 120) problems.push("Keep the course name under 120 characters.");
    if (code.trim().length > 20) problems.push("Keep the course code under 20 characters.");
    const creditNum = Number(credits);
    if (credits.trim() === "" || !Number.isFinite(creditNum) || creditNum < 0 || creditNum > 12) problems.push("Credits must be between 0 and 12.");
    if (sections.length === 0) problems.push("Add at least one section for this course.");
    sections.forEach((section, index) => {
      const label = section.label.trim() || `Section ${index + 1}`;
      if (section.days.length === 0) problems.push(`${label}: pick at least one meeting day.`);
      if (!/^\d{2}:\d{2}$/.test(section.start) || !/^\d{2}:\d{2}$/.test(section.end)) problems.push(`${label}: enter a start and end time.`);
      else if (parseTime(section.end) <= parseTime(section.start)) problems.push(`${label}: the end time must be after the start time.`);
      if (section.building.trim().length > 60) problems.push(`${label}: keep the building name under 60 characters.`);
      if (section.professor.trim().length > 100) problems.push(`${label}: keep the professor’s name under 100 characters.`);
      if (section.ratingNote.trim().length > 120) problems.push(`${label}: keep the rating note under 120 characters.`);
      if (section.rating && !["1", "2", "3", "4", "5"].includes(section.rating)) problems.push(`${label}: rating must be 1 to 5, or Not rated.`);
    });
    if (problems.length > 0) { setErrors(problems.slice(0, 5)); return; }
    const saved: BuilderCourse = {
      id: course?.id ?? uid("opt"), serverCourseId: course?.serverCourseId, name: name.trim(), code: code.trim().toUpperCase(),
      credits: Number(credits), color,
      sections: sections.map((section, index) => ({
        id: section.key, label: section.label.trim() || `Section ${String.fromCharCode(65 + index)}`,
        days: [...section.days].sort((a, b) => a - b), start: parseTime(section.start), end: parseTime(section.end),
        building: section.building.trim() || "Campus", professor: section.professor.trim() || undefined,
        rating: section.rating ? Number(section.rating) : undefined, ratingNote: section.ratingNote.trim() || undefined,
      })),
    };
    onSave(saved);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={course ? `Edit ${course.name || "course option"}` : "Add a course option"}
      description="Add every section you would accept for this course. Each section needs its meeting days, start and end time, and building."
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button icon={<Check className="h-4 w-4" />} onClick={submit}>{course ? "Save course option" : "Add course option"}</Button>
        </>
      }
    >
      {errors.length > 0 && (
        <div className="mb-4 rounded-xl border border-danger/25 bg-danger/[0.05] px-4 py-3 text-sm" role="alert">
          <p className="flex items-center gap-2 font-semibold text-danger"><AlertTriangle className="h-4 w-4" aria-hidden="true" /> Fix these before continuing</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink">{errors.map((problem, index) => <li key={index}>{problem}</li>)}</ul>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-12">
        <Field label="Course name" htmlFor="opt-name" className="sm:col-span-5">
          <Input id="opt-name" value={name} onChange={(event) => { setName(event.target.value); setErrors([]); }} placeholder="e.g. Cell Biology" maxLength={120} invalid={!name.trim() && errors.length > 0} data-autofocus />
        </Field>
        <Field label="Course code" htmlFor="opt-code" className="sm:col-span-3" optional>
          <Input id="opt-code" value={code} onChange={(event) => { setCode(event.target.value); setErrors([]); }} placeholder="BIOL 201" maxLength={20} />
        </Field>
        <Field label="Credits" htmlFor="opt-credits" className="sm:col-span-2">
          <Input id="opt-credits" type="number" inputMode="decimal" min={0} max={12} step="0.5" value={credits} onChange={(event) => { setCredits(event.target.value); setErrors([]); }} />
        </Field>
        <div className="sm:col-span-2">
          <p className="label">Color</p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {OPTION_COLORS.map((option) => (
              <button key={option.key} type="button" aria-label={option.label} title={option.label} aria-pressed={color === option.key} onClick={() => setColor(option.key)} className={cn("h-7 w-7 rounded-full border-2 transition hover:scale-105", color === option.key ? "border-ink ring-2 ring-primary/25 ring-offset-1 ring-offset-surface" : "border-transparent")} style={{ backgroundColor: courseHex(option.key) }} />
            ))}
          </div>
        </div>
      </div>

      <div className="mt-5">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div>
            <p className="section-label">Sections</p>
            <p className="mt-0.5 text-xs text-muted">Add all sections you’d take. Duplicate a section and change its time or days if needed.</p>
          </div>
          <Button variant="secondary" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addSection}>Add section</Button>
        </div>

        <div className="space-y-3">
          {sections.map((section, index) => (
            <div key={section.key} className="rounded-2xl border border-line bg-paper/35 p-3.5 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold text-ink">Section {index + 1}</p>
                {sections.length > 1 && (
                  <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove section ${index + 1}`} onClick={() => removeSection(section.key)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-12">
                <Field label="Section label" htmlFor={`sec-label-${section.key}`} className="sm:col-span-4" hint="For example: Section 01, Lab, Honors.">
                  <Input id={`sec-label-${section.key}`} value={section.label} onChange={(event) => updateSection(section.key, { label: event.target.value })} placeholder="Section A" maxLength={40} />
                </Field>
                <Field label="Start time" htmlFor={`sec-start-${section.key}`} className="sm:col-span-4">
                  <Input id={`sec-start-${section.key}`} type="time" value={section.start} onChange={(event) => updateSection(section.key, { start: event.target.value })} />
                </Field>
                <Field label="End time" htmlFor={`sec-end-${section.key}`} className="sm:col-span-4">
                  <Input id={`sec-end-${section.key}`} type="time" value={section.end} onChange={(event) => updateSection(section.key, { end: event.target.value })} />
                </Field>
              </div>

              <div className="mt-3">
                <p className="label" id={`sec-days-label-${section.key}`}>Meeting days</p>
                <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={`sec-days-label-${section.key}`}>
                  {DAY_NAMES.map((day, dayIndex) => {
                    const active = section.days.includes(dayIndex);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={active}
                        aria-label={`${DAY_LONG[dayIndex]}${active ? ", selected" : ""}`}
                        onClick={() => toggleDay(section.key, dayIndex)}
                        className={cn("h-9 min-w-[44px] rounded-xl border px-2 text-xs font-bold transition", active ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-muted hover:border-primary/40 hover:text-ink")}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
                {section.days.length === 0 && <p className="hint">Pick at least one day.</p>}
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-12">
                <Field label="Building" htmlFor={`sec-building-${section.key}`} className="sm:col-span-4" hint="Used for walking times. Blank becomes “Campus”.">
                  <Input id={`sec-building-${section.key}`} value={section.building} onChange={(event) => updateSection(section.key, { building: event.target.value })} placeholder="e.g. Science Hall" maxLength={60} />
                </Field>
                <Field label="Professor (optional)" htmlFor={`sec-prof-${section.key}`} className="sm:col-span-4">
                  <Input id={`sec-prof-${section.key}`} value={section.professor} onChange={(event) => updateSection(section.key, { professor: event.target.value })} placeholder="e.g. Dr. Rivera" maxLength={100} />
                </Field>
                <Field label="Your rating (optional)" htmlFor={`sec-rating-${section.key}`} className="sm:col-span-4" hint="Only what you enter. Never scraped or invented.">
                  <Select id={`sec-rating-${section.key}`} value={section.rating} onChange={(event) => updateSection(section.key, { rating: event.target.value })}>
                    <option value="">Not rated yet</option>
                    <option value="1">1 — Very tough</option>
                    <option value="2">2 — Tough</option>
                    <option value="3">3 — Okay</option>
                    <option value="4">4 — Good</option>
                    <option value="5">5 — Great</option>
                  </Select>
                </Field>
              </div>
              {section.rating && (
                <div className="mt-3">
                  <label htmlFor={`sec-rating-note-${section.key}`} className="label">Rating note (optional)</label>
                  <Input id={`sec-rating-note-${section.key}`} value={section.ratingNote} onChange={(event) => updateSection(section.key, { ratingNote: event.target.value })} placeholder="e.g. Clear lectures, fast pace, weekly quizzes" maxLength={120} />
                </div>
              )}
            </div>
          ))}
        </div>
        {sections.length > 0 && sections.every((section) => section.days.length > 0 && section.start && section.end && parseTime(section.end) > parseTime(section.start)) && (
          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted"><Check className="h-3 w-3 text-success" aria-hidden="true" /> Sections look complete. Any conflict between them will be caught when plans are built.</p>
        )}
      </div>
    </Modal>
  );
}

/* Keep unused imports referenced (tree-shaken in production). */
void Sparkles; void Users; void Building2; void ArrowRight; void formatDate; void CalendarDays;
