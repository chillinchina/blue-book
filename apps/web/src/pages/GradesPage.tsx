import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, Calculator, Check, CheckCircle2, ChevronDown, ChevronUp, GraduationCap, Loader2,
  Pencil, Plus, Sparkles, Target, Trash2, TrendingUp, X,
} from "lucide-react";
import { calculateGpa, cumulativeGpa, letterToPoints, whatDoINeed, type GradeCategory } from "@bluebook/shared";
import { computeNextItemNeed, explainGrades, forecastCourseGrade, forecastSemesterGpa } from "../lib/gradeTools";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { ApiError, api, errorMessage } from "../lib/api";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, ProgressBar, Select } from "../components/ui";
import { cn, courseHex, formatDate, pct, uid } from "../lib/utils";

/* ------------------------------ Types ------------------------------- */

interface GradeItem { id?: string; title: string; score: number | null; maxScore: number; dueDate?: string | null }
interface GradeCategoryRecord { id?: string; name: string; weight: number; dropLowest?: number; items: GradeItem[] }
interface CourseGrade {
  currentPercent: number | null; letter: string; gradedWeight: number; totalWeight: number;
  categories: { name: string; weight: number; percent: number | null; dropped: string[]; gradedCount: number }[];
}
interface Course {
  id: string; name: string; code: string; color: string; credits: number; professor: string;
  meetingDays: number[]; startTime: string | null; endTime: string | null; location: string;
  categories: GradeCategoryRecord[]; grade: CourseGrade; gradePoints: number | null;
}

const LETTERS = ["A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-"];
const LETTER_MIN: Record<string, number> = { A: 93, "A-": 90, "B+": 87, B: 83, "B-": 80, "C+": 77, C: 73, "C-": 70, "D+": 67, D: 63, "D-": 60, F: 0 };
const COLOR_OPTIONS = [
  { key: "blue", label: "Cobalt blue" }, { key: "coral", label: "Coral" }, { key: "green", label: "Mint green" },
  { key: "yellow", label: "Lemon yellow" }, { key: "purple", label: "Lilac purple" }, { key: "pink", label: "Berry pink" },
];

const toGradeCategories = (categories: GradeCategoryRecord[]): GradeCategory[] =>
  categories.map((category) => ({
    name: category.name, weight: Number(category.weight) || 0, dropLowest: Number(category.dropLowest) || 0,
    items: category.items.map((item) => ({ title: item.title, score: item.score, maxScore: Number(item.maxScore) || 0 })),
  }));

/* ================================ PAGE =============================== */

export default function GradesPage() {
  useDocumentTitle("Grades & GPA");
  const { profile, toast } = useApp();
  const { data, loading, error, reload, setData } = useApi<{ courses: Course[] }>("/api/courses");
  const courses = data?.courses ?? [];

  const [courseModal, setCourseModal] = useState<{ open: boolean; course: Course | null }>({ open: false, course: null });
  const [gradeCourse, setGradeCourse] = useState<Course | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Course | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [whatIf, setWhatIf] = useState<Record<string, string>>({});
  const [quizCourseId, setQuizCourseId] = useState("");
  const [quizWeight, setQuizWeight] = useState("10");
  const [quizTarget, setQuizTarget] = useState("B");
  const [manualQuiz, setManualQuiz] = useState({ current: "", gradedWeight: "", totalWeight: "100" });

  const upsertCourse = (course: Course) => {
    setData((prev) => {
      const list = prev?.courses ?? [];
      return { courses: list.some((item) => item.id === course.id) ? list.map((item) => (item.id === course.id ? course : item)) : [...list, course] };
    });
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await api(`/api/courses/${deleteTarget.id}`, { method: "DELETE" });
      setData((prev) => ({ courses: (prev?.courses ?? []).filter((item) => item.id !== deleteTarget.id) }));
      setWhatIf((prev) => { const next = { ...prev }; delete next[deleteTarget.id]; return next; });
      toast(`Removed ${deleteTarget.name}. Calendar items for it were kept but unlinked.`, "success");
      setDeleteTarget(null);
    } catch (err) {
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    } finally {
      setDeleteBusy(false);
    }
  };

  /* ------------------------- GPA calculations ------------------------ */
  const priorGpa = Number(profile.priorGpa ?? 0) || 0;
  const priorCredits = Number(profile.priorCredits ?? 0) || 0;
  const gradedCourses = courses.filter((course) => course.gradePoints !== null);
  const gpaInputs = gradedCourses.map((course) => ({ credits: Number(course.credits) || 0, gradePoints: Number(course.gradePoints) || 0 }));
  const semesterGpa = calculateGpa(gpaInputs);
  const gradedCredits = gradedCourses.reduce((sum, course) => sum + (Number(course.credits) || 0), 0);
  const totalCredits = courses.reduce((sum, course) => sum + (Number(course.credits) || 0), 0);
  const cumulative = cumulativeGpa(priorGpa, priorCredits, gpaInputs);
  const hasGrades = gradedCourses.length > 0;

  // What-if: each course can be projected to a letter grade, including courses without grades yet.
  const projectedInputs = useMemo(() => {
    const list: { credits: number; gradePoints: number }[] = [];
    for (const course of courses) {
      const picked = whatIf[course.id];
      if (picked) list.push({ credits: Number(course.credits) || 0, gradePoints: letterToPoints(picked) });
      else if (course.gradePoints !== null) list.push({ credits: Number(course.credits) || 0, gradePoints: Number(course.gradePoints) || 0 });
    }
    return list;
  }, [courses, whatIf]);
  const projectedHas = projectedInputs.length > 0;
  const projectedGpa = projectedHas ? calculateGpa(projectedInputs) : 0;
  const projectedCumulative = projectedHas ? cumulativeGpa(priorGpa, priorCredits, projectedInputs) : 0;
  const anyWhatIf = Object.values(whatIf).some(Boolean);
  const gpaDelta = projectedHas && hasGrades ? projectedGpa - semesterGpa : null;

  /* ------------------- Next quiz, forecast, explainer ------------------ */
  const effectiveQuizCourseId = quizCourseId || (courses[0]?.id ?? "__manual");
  const quizCourse = courses.find((course) => course.id === effectiveQuizCourseId) ?? null;
  const nextQuizNeed = computeNextItemNeed({
    currentPercent: quizCourse
      ? quizCourse.grade.currentPercent
      : manualQuiz.current.trim() === "" ? null : Number(manualQuiz.current),
    gradedWeight: quizCourse ? quizCourse.grade.gradedWeight : Number(manualQuiz.gradedWeight) || 0,
    totalWeight: quizCourse ? (quizCourse.grade.totalWeight > 0 ? quizCourse.grade.totalWeight : 100) : Number(manualQuiz.totalWeight) || 100,
    itemWeight: Number(quizWeight),
    targetPercent: LETTER_MIN[quizTarget] ?? 83,
  });
  const forecasts = useMemo(
    () => courses.map((course) => ({ course, forecast: forecastCourseGrade(toGradeCategories(course.categories)) })),
    [courses],
  );
  const semesterForecast = useMemo(
    () => forecastSemesterGpa(
      forecasts.map(({ course, forecast }) => ({ credits: Number(course.credits) || 0, projectedPercent: forecast.projectedPercent })),
      priorGpa,
      priorCredits,
    ),
    [forecasts, priorGpa, priorCredits],
  );
  const explanation = explainGrades({
    courses: gradedCourses.map((course) => ({
      name: course.name, credits: Number(course.credits) || 0, letter: course.grade.letter, gradePoints: Number(course.gradePoints) || 0,
    })),
    semesterGpa,
    priorGpa,
    priorCredits,
  });

  if (loading && !data) {
    return (
      <div>
        <PageHeader eyebrow="Plan" title="Grades & GPA." />
        <LoadingState rows={4} label="Loading your gradebook" />
      </div>
    );
  }
  if (error && !data) {
    return (
      <div>
        <PageHeader eyebrow="Plan" title="Grades & GPA." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Plan"
        title="Grades & GPA."
        description="Track weighted grades by category with drop-lowest rules, see exactly what you need on the final, and test “what if” scenarios before finals week."
        actions={
          <>
            <Link to="/schedule" className="btn-secondary"><GraduationCap className="h-4 w-4" aria-hidden="true" /> Schedule builder</Link>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCourseModal({ open: true, course: null })}>Add course</Button>
          </>
        }
      />

      {error && data && (
        <InlineNotice tone="warning" className="mb-4" action={<Button variant="secondary" size="sm" onClick={reload}>Refresh</Button>}>
          Showing saved gradebook data. Latest changes could not load: {error}
        </InlineNotice>
      )}

      {courses.length === 0 ? (
        <EmptyState
          icon={<Calculator className="h-6 w-6" />}
          title="No courses yet"
          description="Add a course to start tracking grades. You can import grading weights from a syllabus on the Calendar page, or type categories in by hand."
          action={
            <>
              <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCourseModal({ open: true, course: null })}>Add your first course</Button>
              <Link to="/calendar?import=1" className="btn-secondary">Import a syllabus</Link>
            </>
          }
        />
      ) : (
        <>
          {/* ------------------------- GPA hero ------------------------- */}
          <div className="mb-6 grid gap-4 lg:grid-cols-12">
            <section className="card-ink flex flex-col justify-between p-5 sm:p-6 lg:col-span-7" aria-labelledby="gpa-snapshot-title">
              <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full border-[22px] border-[#ffe45c]/90" aria-hidden="true" />
              <div className="relative z-10 flex items-center justify-between gap-3">
                <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]"><TrendingUp className="h-3.5 w-3.5" aria-hidden="true" /> Semester snapshot</p>
                <Link to="/settings?tab=profile" className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white/75 transition hover:bg-white/15">Edit prior GPA</Link>
              </div>
              <div className="relative z-10 mt-4 flex flex-wrap items-end gap-x-8 gap-y-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/45">Semester GPA</p>
                  <p className="font-display text-7xl leading-[0.85] text-[#f4f1ea]" id="gpa-snapshot-title">{hasGrades ? semesterGpa.toFixed(2) : "—"}</p>
                  <p className="mt-2 text-xs font-medium text-white/60">{hasGrades ? `${gradedCourses.length} graded course${gradedCourses.length === 1 ? "" : "s"} · ${gradedCredits} credits` : "Add grades to see your GPA"}</p>
                </div>
                <div className="border-l border-white/15 pl-6">
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/45">Cumulative GPA</p>
                  <p className="font-display text-5xl leading-[0.9] text-[#ffe45c]">{hasGrades || priorCredits > 0 ? cumulative.toFixed(2) : "—"}</p>
                  <p className="mt-2 text-xs font-medium text-white/60">{priorCredits > 0 ? `Includes ${priorCredits} prior credits at ${priorGpa.toFixed(2)}` : "No prior credits added yet"}</p>
                </div>
              </div>
              <div className="relative z-10 mt-5 grid grid-cols-3 gap-3 border-t border-white/10 pt-4 text-xs">
                <div>
                  <p className="font-display text-2xl leading-none text-white">{courses.length}</p>
                  <p className="mt-1 text-white/50">Course{courses.length === 1 ? "" : "s"} this term</p>
                </div>
                <div>
                  <p className="font-display text-2xl leading-none text-white">{totalCredits}</p>
                  <p className="mt-1 text-white/50">Credits enrolled</p>
                </div>
                <div>
                  <p className="font-display text-2xl leading-none text-white">{gradedCredits}</p>
                  <p className="mt-1 text-white/50">Credits with grades</p>
                </div>
              </div>
            </section>

            <Card className="p-5 lg:col-span-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="section-label">What-if planner</p>
                  <h2 className="mt-1 text-[15px] font-bold text-ink">Try a different grade</h2>
                </div>
                <span className="icon-tile h-9 w-9 rounded-xl"><Sparkles className="h-4 w-4 text-primary" aria-hidden="true" /></span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">Pick a letter for any course to see your projected semester and cumulative GPA. Nothing is saved — this is just for planning.</p>

              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {courses.map((course) => (
                  <div key={course.id} className="min-w-0">
                    <label htmlFor={`whatif-${course.id}`} className="mb-1 block truncate text-[11px] font-bold text-ink" title={course.name}>
                      <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: courseHex(course.color) }} aria-hidden="true" />
                      {course.code || course.name}
                    </label>
                    <Select
                      id={`whatif-${course.id}`}
                      value={whatIf[course.id] ?? ""}
                      onChange={(event) => setWhatIf((current) => ({ ...current, [course.id]: event.target.value }))}
                      className="!py-2 !text-xs"
                    >
                      <option value="">{course.grade.currentPercent === null ? "Not graded yet" : `Current — ${course.grade.letter} (${course.grade.currentPercent}%)`}</option>
                      {LETTERS.map((letter) => <option key={letter} value={letter}>What if {letter}?</option>)}
                    </Select>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-end justify-between gap-3 rounded-2xl bg-paper px-4 py-3.5">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Projected semester GPA</p>
                  <p className="mt-1 flex items-baseline gap-2">
                    <span className="font-display text-4xl leading-none text-ink">{projectedHas ? projectedGpa.toFixed(2) : "—"}</span>
                    {gpaDelta !== null && Math.abs(gpaDelta) >= 0.005 && (
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold", gpaDelta > 0 ? "bg-success/15 text-success" : "bg-danger/10 text-danger")}>
                        {gpaDelta > 0 ? "+" : ""}{gpaDelta.toFixed(2)}
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-[11px] text-muted">Projected cumulative: <strong className="font-semibold text-ink">{projectedHas || priorCredits > 0 ? projectedCumulative.toFixed(2) : "—"}</strong></p>
                </div>
                {anyWhatIf && (
                  <button type="button" className="link text-xs" onClick={() => setWhatIf({})}>Reset scenario</button>
                )}
              </div>
              {!hasGrades && !anyWhatIf && <p className="mt-2 text-[11px] leading-relaxed text-muted">Add grades to your courses below, or pick letters above to preview a GPA.</p>}
            </Card>
          </div>

          {/* ------------------- Next quiz + semester forecast ------------------ */}
          <div className="mb-6 grid gap-4 lg:grid-cols-12">
            <Card className="p-5 sm:p-6 lg:col-span-5" aria-labelledby="next-quiz-title">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="section-label">Next quiz</p>
                  <h2 id="next-quiz-title" className="mt-1 text-[15px] font-bold text-ink">What do I need on the next quiz?</h2>
                </div>
                <span className="icon-tile h-9 w-9 rounded-xl"><Target className="h-4 w-4 text-primary" aria-hidden="true" /></span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">Enter what the next quiz or assignment is worth. Blue Book assumes your other ungraded work scores at the average you have now.</p>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field label="Course" htmlFor="quiz-course" className="sm:col-span-2">
                  <Select id="quiz-course" value={effectiveQuizCourseId} onChange={(event) => setQuizCourseId(event.target.value)} className="!py-2 !text-xs">
                    {courses.map((course) => (
                      <option key={course.id} value={course.id}>
                        {course.code || course.name}{course.grade.currentPercent !== null ? ` — ${course.grade.currentPercent}%` : " — no grades yet"}
                      </option>
                    ))}
                    <option value="__manual">Enter weights myself</option>
                  </Select>
                </Field>

                {quizCourse ? (
                  <div className="rounded-xl bg-paper px-3.5 py-2.5 text-xs sm:col-span-2">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">Current course grade</span>
                    <span className="mt-0.5 block font-semibold leading-relaxed text-ink">
                      {quizCourse.grade.currentPercent !== null ? `${quizCourse.grade.currentPercent}% (${quizCourse.grade.letter})` : "No graded work yet"}
                      {" · "}{quizCourse.grade.gradedWeight}% of {quizCourse.grade.totalWeight > 0 ? quizCourse.grade.totalWeight : 100}% weight graded
                    </span>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
                    <Field label="Current average (%)" htmlFor="quiz-current">
                      <Input id="quiz-current" type="number" min={0} max={100} step="0.1" inputMode="decimal" value={manualQuiz.current} onChange={(event) => setManualQuiz((current) => ({ ...current, current: event.target.value }))} placeholder="e.g. 82" className="!py-2 !text-xs" />
                    </Field>
                    <Field label="Graded weight (%)" htmlFor="quiz-graded-weight">
                      <Input id="quiz-graded-weight" type="number" min={0} max={100} step="0.5" inputMode="decimal" value={manualQuiz.gradedWeight} onChange={(event) => setManualQuiz((current) => ({ ...current, gradedWeight: event.target.value }))} placeholder="e.g. 40" className="!py-2 !text-xs" />
                    </Field>
                    <Field label="Course total (%)" htmlFor="quiz-total-weight">
                      <Input id="quiz-total-weight" type="number" min={1} max={200} step="0.5" inputMode="decimal" value={manualQuiz.totalWeight} onChange={(event) => setManualQuiz((current) => ({ ...current, totalWeight: event.target.value }))} placeholder="100" className="!py-2 !text-xs" />
                    </Field>
                  </div>
                )}

                <Field label="Quiz is worth (%)" htmlFor="quiz-weight">
                  <Input id="quiz-weight" type="number" min={0.5} max={100} step="0.5" inputMode="decimal" value={quizWeight} onChange={(event) => setQuizWeight(event.target.value)} className="!py-2 !text-xs" invalid={!(Number(quizWeight) > 0 && Number(quizWeight) <= 100)} />
                </Field>
                <Field label="Target course grade" htmlFor="quiz-target">
                  <Select id="quiz-target" value={quizTarget} onChange={(event) => setQuizTarget(event.target.value)} className="!py-2 !text-xs">
                    {LETTERS.map((letter) => <option key={letter} value={letter}>{letter} — at least {LETTER_MIN[letter]}%</option>)}
                  </Select>
                </Field>
              </div>

              <div className="mt-4 rounded-2xl border border-line bg-paper/60 px-4 py-3.5" role="status" aria-live="polite">
                <div className="flex items-start gap-3">
                  <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full", nextQuizNeed.alreadySecured ? "bg-success/15 text-success" : nextQuizNeed.possible ? "bg-primary/10 text-primary" : "bg-coral/15 text-coral")}>
                    {nextQuizNeed.alreadySecured ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : nextQuizNeed.possible ? <Target className="h-4 w-4" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4" aria-hidden="true" />}
                  </span>
                  <div className="min-w-0">
                    {nextQuizNeed.neededPercent !== null ? (
                      <p className="text-sm font-semibold leading-snug text-ink">
                        {nextQuizNeed.alreadySecured ? (
                          <>Target secured: {quizTarget} ({LETTER_MIN[quizTarget]}%)</>
                        ) : nextQuizNeed.possible ? (
                          <>You need <span className="font-display text-2xl leading-none text-primary">{nextQuizNeed.neededPercent}%</span> on this quiz for a {quizTarget}.</>
                        ) : (
                          <>That takes {nextQuizNeed.neededPercent}% on this quiz for a {quizTarget}.</>
                        )}
                      </p>
                    ) : (
                      <p className="text-sm font-semibold leading-snug text-ink">Check the quiz weight and target above.</p>
                    )}
                    <p className="mt-1 text-xs leading-relaxed text-muted">{nextQuizNeed.message}</p>
                  </div>
                </div>
              </div>
            </Card>

            <Card className="p-5 sm:p-6 lg:col-span-7" aria-labelledby="forecast-title">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="section-label">Forecast</p>
                  <h2 id="forecast-title" className="mt-1 text-[15px] font-bold text-ink">Where your final grades are heading</h2>
                </div>
                <span className="icon-tile h-9 w-9 rounded-xl"><TrendingUp className="h-4 w-4 text-primary" aria-hidden="true" /></span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">Projects each course from the category averages you have now. Categories with no scores yet are assumed to match your current course average.</p>

              {forecasts.every(({ forecast }) => forecast.projectedPercent === null) ? (
                <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
                  <p className="text-sm font-semibold text-ink">No forecast yet</p>
                  <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Add at least one graded item to a course and its projected final grade will appear here.</p>
                </div>
              ) : (
                <>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {forecasts.map(({ course, forecast }) => (
                      <div key={course.id} className="rounded-2xl border border-line bg-paper/40 p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-ink">{course.name}</p>
                            <p className="mt-0.5 text-[11px] text-muted">{course.credits} credit{course.credits === 1 ? "" : "s"} · {forecast.remainingWeight}% still ungraded</p>
                          </div>
                          {forecast.projectedPercent !== null ? (
                            <div className="flex shrink-0 items-baseline gap-2">
                              <span className="font-display text-2xl leading-none text-ink">{forecast.projectedPercent}%</span>
                              <span className="rounded-lg border border-primary/25 bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">{forecast.letter}</span>
                            </div>
                          ) : (
                            <Pill tone="muted">No grades yet</Pill>
                          )}
                        </div>
                        {forecast.projectedPercent !== null && forecast.assumedCategories.length > 0 && (
                          <p className="mt-2 text-[11px] leading-relaxed text-muted">Assumes {forecast.assumedCategories.join(", ")} matches your current average.</p>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 flex flex-wrap items-end justify-between gap-3 rounded-2xl bg-paper px-4 py-3.5">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Projected semester GPA</p>
                      <p className="mt-1 flex items-baseline gap-2">
                        <span className="font-display text-4xl leading-none text-ink">{semesterForecast.gpa !== null ? semesterForecast.gpa.toFixed(2) : "—"}</span>
                        <Pill tone="lemon">Estimate</Pill>
                      </p>
                      <p className="mt-1 text-[11px] text-muted">
                        Projected cumulative: <strong className="font-semibold text-ink">{semesterForecast.cumulative !== null ? semesterForecast.cumulative.toFixed(2) : "—"}</strong>
                        {" · "}{semesterForecast.countedCourses} course{semesterForecast.countedCourses === 1 ? "" : "s"} with grades so far
                      </p>
                    </div>
                  </div>
                </>
              )}
              <p className="mt-3 text-[11px] leading-relaxed text-muted">Forecast only: one strong or weak final can change it. Check your syllabus for exact weights.</p>
            </Card>
          </div>

          {/* ---------------------- Plain-words GPA explainer ------------------ */}
          <Card className="mb-6 p-5 sm:p-6" aria-labelledby="grade-words-title">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="section-label">In plain words</p>
                <h2 id="grade-words-title" className="mt-1 text-[15px] font-bold text-ink">Explain my grade and GPA</h2>
              </div>
              <span className="icon-tile h-9 w-9 rounded-xl"><Sparkles className="h-4 w-4 text-primary" aria-hidden="true" /></span>
            </div>
            <div className="mt-3 space-y-2 text-sm leading-relaxed text-ink">
              <p>{explanation.summary}</p>
              {explanation.strongest && <p className="rounded-xl bg-success/[0.07] px-3.5 py-2.5 text-[13px]">{explanation.strongest}</p>}
              {explanation.toughest && <p className="rounded-xl bg-coral/[0.07] px-3.5 py-2.5 text-[13px]">{explanation.toughest}</p>}
              {explanation.tip && <p className="rounded-xl bg-primary/[0.06] px-3.5 py-2.5 text-[13px]">{explanation.tip}</p>}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">Based on the grades entered on this page. Your school’s official GPA rules may differ.</p>
          </Card>

          {/* ----------------------- Course grade cards ----------------------- */}
          <div className="space-y-4">
            {courses.map((course) => (
              <CourseCard
                key={course.id}
                course={course}
                onEditGrades={() => setGradeCourse(course)}
                onEditCourse={() => setCourseModal({ open: true, course })}
                onDelete={() => setDeleteTarget(course)}
              />
            ))}
          </div>

          <p className="mt-5 text-[11px] leading-relaxed text-muted">
            Grades are estimates based on the weights and scores you enter. Check your official grades in your school’s portal. GPA uses a standard 4.0 scale (A = 4.0, A- = 3.7, B+ = 3.3, and so on). Your school may round or weight differently.
          </p>
        </>
      )}

      {/* ------------------------------ Modals ----------------------------- */}
      <CourseModal
        open={courseModal.open}
        course={courseModal.course}
        onClose={() => setCourseModal({ open: false, course: null })}
        onSaved={(course, created) => {
          upsertCourse(course);
          setCourseModal({ open: false, course: null });
          toast(created ? "Course added. Now add its gradebook." : "Course details updated.", "success");
          if (created) setGradeCourse(course);
        }}
      />

      {gradeCourse && (
        <GradeEditorModal
          course={gradeCourse}
          onClose={() => setGradeCourse(null)}
          onSaved={(course) => {
            upsertCourse(course);
            setGradeCourse(null);
            toast("Grades saved.", "success");
          }}
        />
      )}

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title={`Remove ${deleteTarget?.name ?? "course"}?`} confirmLabel="Remove course" busy={deleteBusy}>
        <p>Its grading categories and all grade items will be removed. Calendar items linked to this course stay on your calendar but lose their course tag. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}

/* ============================= Course card =========================== */

function CourseCard({
  course, onEditGrades, onEditCourse, onDelete,
}: {
  course: Course; onEditGrades: () => void; onEditCourse: () => void; onDelete: () => void;
}) {
  const [finalOpen, setFinalOpen] = useState(false);
  const [target, setTarget] = useState("B");
  const [finalWeight, setFinalWeight] = useState("20");

  const grade = course.grade;
  const hasAnyGrades = grade.currentPercent !== null;
  const gradedWeightPct = grade.totalWeight > 0 ? (grade.gradedWeight / grade.totalWeight) * 100 : 0;

  const finalCategory = course.categories.find((category) => /final/i.test(category.name));
  const finalName = finalCategory?.name ?? "Final Exam";
  const finalWeightNumber = finalCategory ? Number(finalCategory.weight) || 0 : Number(finalWeight);
  const hasOtherGraded = course.categories.some(
    (category) => !/final/i.test(category.name) && category.items.some((item) => item.score !== null && Number(item.maxScore) > 0),
  );
  const targetPercent = LETTER_MIN[target] ?? 83;
  const need = whatDoINeed(toGradeCategories(course.categories), targetPercent, { finalName, finalWeight: finalCategory ? undefined : Number.isFinite(finalWeightNumber) ? finalWeightNumber : 0 });

  const totalItems = course.categories.reduce((sum, category) => sum + category.items.length, 0);
  const gradedItems = course.categories.reduce((sum, category) => sum + category.items.filter((item) => item.score !== null).length, 0);

  return (
    <Card className="overflow-hidden">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-line px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
        <div className="flex min-w-0 items-start gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl font-display text-xl" style={{ backgroundColor: `${courseHex(course.color)}1f`, color: courseHex(course.color), border: `1px solid ${courseHex(course.color)}33` }} aria-hidden="true">
            {(course.code || course.name).replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "C"}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">{course.name}</h2>
              {course.code && <Pill tone="muted">{course.code}</Pill>}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted">
              <span>{course.credits} credit{course.credits === 1 ? "" : "s"}</span>
              {course.professor && <span>· {course.professor}</span>}
              <span>· {totalItems} item{totalItems === 1 ? "" : "s"}{totalItems > 0 ? ` (${gradedItems} graded)` : ""}</span>
            </p>
            {(course.meetingDays.length > 0 || course.startTime) && (
              <p className="mt-0.5 text-[11px] text-faint">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].filter((_, index) => course.meetingDays.includes(index)).join(" · ")}
                {course.startTime ? ` · ${course.startTime}${course.endTime ? `–${course.endTime}` : ""}` : ""}
                {course.location ? ` · ${course.location}` : ""}
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-4 sm:gap-5">
          <div className="text-right">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Current grade</p>
            <div className="mt-0.5 flex items-baseline justify-end gap-2">
              <span className="font-display text-4xl leading-none text-ink">{hasAnyGrades ? `${grade.currentPercent}%` : "—"}</span>
              <span className={cn("flex h-11 w-11 items-center justify-center rounded-2xl border text-lg font-bold", hasAnyGrades ? "border-primary/25 bg-primary/10 text-primary" : "border-line bg-paper text-faint")} title={hasAnyGrades ? `Letter grade ${grade.letter}` : "No grades yet"}>
                {hasAnyGrades ? grade.letter : "–"}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-muted">{hasAnyGrades ? `${pct(grade.gradedWeight, 0)} of ${pct(grade.totalWeight, 0)} weight graded` : "No grades entered yet"}</p>
          </div>
          <div className="flex flex-col gap-1">
            <button type="button" className="btn-icon h-8 w-8" onClick={onEditCourse} aria-label={`Edit course details for ${course.name}`} title="Edit course details"><Pencil className="h-3.5 w-3.5" /></button>
            <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" onClick={onDelete} aria-label={`Remove ${course.name}`} title="Remove course"><Trash2 className="h-3.5 w-3.5" /></button>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="px-4 py-4 sm:px-6 sm:py-5">
        {hasAnyGrades && grade.totalWeight > 0 && (
          <div className="mb-4">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-muted">
              <span>Graded weight</span>
              <span>{grade.gradedWeight} / {grade.totalWeight}%</span>
            </div>
            <ProgressBar value={gradedWeightPct} label={`${course.name}: ${Math.round(gradedWeightPct)}% of course weight graded`} tone={gradedWeightPct >= 99 ? "success" : "primary"} />
            {grade.gradedWeight + 0.01 < grade.totalWeight && (
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">Your current grade only counts categories that have at least one score. It will shift as more work is graded.</p>
            )}
          </div>
        )}

        {course.categories.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
            <p className="text-sm font-semibold text-ink">No gradebook yet</p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">Add categories like Homework (20%), Quizzes (15%), Midterm (25%), and Final Exam (30%), then enter your scores. Drop-lowest rules are supported per category.</p>
            <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={onEditGrades}>Set up grades</Button>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {course.categories.map((category, index) => {
              const detail = grade.categories[index];
              const dropped = detail?.dropped ?? [];
              return (
                <div key={category.id ?? `${category.name}-${index}`} className="rounded-2xl border border-line bg-paper/40 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-ink">{category.name}</p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {category.weight}% of grade
                        {(category.dropLowest ?? 0) > 0 ? ` · drops lowest ${category.dropLowest}` : ""}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-bold text-ink">{detail?.percent !== null && detail?.percent !== undefined ? `${detail.percent}%` : "—"}</p>
                      <p className="text-[10px] text-muted">{detail?.percent !== null && detail?.percent !== undefined ? `avg of ${detail.gradedCount}` : "not graded yet"}</p>
                    </div>
                  </div>
                  {dropped.length > 0 && (
                    <p className="mt-2 rounded-lg bg-lemon/40 px-2 py-1 text-[11px] font-medium leading-snug text-[#12151f]">
                      Dropped lowest: {dropped.join(", ")}
                    </p>
                  )}
                  {category.items.length === 0 ? (
                    <p className="mt-2.5 text-xs text-muted">No items yet. Edit grades to add one.</p>
                  ) : (
                    <ul className="mt-2.5 space-y-1">
                      {category.items.map((item, itemIndex) => {
                        const isDropped = dropped.includes(item.title);
                        const itemPercent = item.score !== null && item.maxScore > 0 ? (item.score / item.maxScore) * 100 : null;
                        return (
                          <li key={item.id ?? `${item.title}-${itemIndex}`} className={cn("flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs", isDropped ? "bg-ink/[0.03] text-muted" : "bg-surface/80 text-ink")}>
                            <span className="min-w-0 flex-1">
                              <span className={cn("block truncate font-medium", isDropped && "line-through opacity-70")}>{item.title}</span>
                              {item.dueDate && <span className="block text-[10px] text-faint">Due {formatDate(`${item.dueDate.length <= 10 ? `${item.dueDate}T12:00:00` : item.dueDate}`)}</span>}
                            </span>
                            <span className="flex shrink-0 items-center gap-2 text-right">
                              <span className={cn("tabular-nums", item.score === null && "text-faint")}>{item.score === null ? "Not graded" : `${item.score}/${item.maxScore}`}</span>
                              {itemPercent !== null && (
                                <span className={cn("w-12 rounded-full px-1.5 py-0.5 text-center text-[10px] font-bold", itemPercent >= 90 ? "bg-success/15 text-success" : itemPercent >= 80 ? "bg-primary/10 text-primary" : itemPercent >= 70 ? "bg-lemon/60 text-[#12151f]" : "bg-coral/15 text-coral")}>
                                  {Math.round(itemPercent)}%
                                </span>
                              )}
                              {isDropped && <span className="text-[9px] font-bold uppercase tracking-wide text-faint">dropped</span>}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Actions */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={onEditGrades}>{course.categories.length === 0 ? "Set up grades" : "Edit grades"}</Button>
          <Button variant="secondary" size="sm" icon={<Target className="h-3.5 w-3.5" />} onClick={() => setFinalOpen((value) => !value)} aria-expanded={finalOpen} aria-controls={`final-calc-${course.id}`}>
            What do I need on the final?
            {finalOpen ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
          </Button>
        </div>

        {/* Final exam calculator */}
        {finalOpen && (
          <div id={`final-calc-${course.id}`} className="mt-3 animate-fade-up rounded-2xl border border-primary/20 bg-primary/[0.045] p-4">
            <div className="flex flex-wrap items-end gap-4">
              <div className="min-w-[150px]">
                <label htmlFor={`target-${course.id}`} className="label">Target course grade</label>
                <Select id={`target-${course.id}`} value={target} onChange={(event) => setTarget(event.target.value)} className="!py-2 !text-xs">
                  {LETTERS.map((letter) => <option key={letter} value={letter}>{letter} — at least {LETTER_MIN[letter]}%</option>)}
                </Select>
              </div>
              {!finalCategory && (
                <div className="w-36">
                  <label htmlFor={`final-weight-${course.id}`} className="label">Final is worth (%)</label>
                  <Input id={`final-weight-${course.id}`} type="number" min={0} max={100} step="0.5" value={finalWeight} onChange={(event) => setFinalWeight(event.target.value)} className="!py-2 !text-xs" invalid={!(Number(finalWeight) > 0 && Number(finalWeight) <= 100)} />
                </div>
              )}
              {finalCategory && (
                <div className="rounded-xl bg-surface/80 px-3.5 py-2 text-xs">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">Final category</span>
                  <span className="mt-0.5 block font-semibold text-ink">“{finalCategory.name}” is worth {finalCategory.weight}%</span>
                </div>
              )}
            </div>

            {!hasOtherGraded ? (
              <p className="mt-3 text-xs leading-relaxed text-muted">Add at least one graded item outside the final category first. Then Blue Book can estimate what you need on the final.</p>
            ) : !finalCategory && !(Number(finalWeight) > 0 && Number(finalWeight) <= 100) ? (
              <p className="mt-3 text-xs font-medium text-danger" role="alert">Enter how much the final is worth, from 0.5% to 100%.</p>
            ) : (
              <div className="mt-3 rounded-xl bg-surface/85 px-4 py-3.5">
                <div className="flex flex-wrap items-center gap-3">
                  {need.alreadySecured ? (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-success/15 text-success"><CheckCircle2 className="h-5 w-5" aria-hidden="true" /></span>
                  ) : need.possible ? (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Target className="h-5 w-5" aria-hidden="true" /></span>
                  ) : (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-coral/15 text-coral"><AlertTriangle className="h-5 w-5" aria-hidden="true" /></span>
                  )}
                  <div className="min-w-0 flex-1">
                    {need.possible && !need.alreadySecured && need.neededPercent !== null ? (
                      <p className="text-sm font-semibold leading-snug text-ink">
                        You need <span className="font-display text-3xl leading-none text-primary">{need.neededPercent}%</span> on the final to finish with a <strong className="font-bold">{target}</strong> ({targetPercent}%).
                      </p>
                    ) : need.alreadySecured ? (
                      <p className="text-sm font-semibold leading-snug text-ink">You’ve already secured a <strong className="font-bold">{target}</strong> — even a {need.neededPercent ?? 0}% on the final keeps you there.</p>
                    ) : (
                      <p className="text-sm font-semibold leading-snug text-ink">A <strong className="font-bold">{target}</strong> would take {need.neededPercent ?? "more than 100"}% on the final.</p>
                    )}
                    <p className="mt-1 text-xs leading-relaxed text-muted">{need.message}</p>
                  </div>
                </div>
                <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
                  Estimate only: it assumes your current average holds for other graded work, that the final is worth {finalWeightNumber}% of the course, and that the final category has no other scores counted yet. Check your syllabus and ask your instructor if you are close.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

/* ============================ Course modal =========================== */

function CourseModal({
  open, course, onClose, onSaved,
}: {
  open: boolean; course: Course | null; onClose: () => void; onSaved: (course: Course, created: boolean) => void;
}) {
  const [form, setForm] = useState({ name: "", code: "", credits: "3", professor: "", color: "blue" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormError("");
    setForm(course ? { name: course.name, code: course.code, credits: String(course.credits ?? 3), professor: course.professor ?? "", color: course.color || "blue" } : { name: "", code: "", credits: "3", professor: "", color: "blue" });
  }, [open, course]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!form.name.trim()) next.name = "Add a course name, like “Cell Biology”.";
    else if (form.name.trim().length > 120) next.name = "Keep the name under 120 characters.";
    const credits = Number(form.credits);
    if (form.credits === "" || !Number.isFinite(credits) || credits < 0 || credits > 12) next.credits = "Enter credits from 0 to 12.";
    if (form.code.trim().length > 20) next.code = "Keep the course code under 20 characters.";
    if (form.professor.trim().length > 100) next.professor = "Keep the professor’s name under 100 characters.";
    if (Object.keys(next).length > 0) { setErrors(next); setFormError("Check the highlighted fields and try again."); return; }
    setFormError("");
    setBusy(true);
    try {
      const body = { name: form.name.trim(), code: form.code.trim(), credits, professor: form.professor.trim(), color: form.color };
      const result = course
        ? await api<{ course: Course }>(`/api/courses/${course.id}`, { method: "PATCH", body })
        : await api<{ course: Course }>("/api/courses", { method: "POST", body });
      onSaved(result.course, !course);
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      const message = errorMessage(err);
      if (message) setFormError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title={course ? "Edit course details" : "Add a course"}
      description={course ? "This changes the name, code, credits, and color shown across Blue Book." : "Just the basics. Next you’ll add grading categories and scores."}
      size="md"
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Course name" htmlFor="course-name" error={errors.name} className="sm:col-span-2">
            <Input id="course-name" value={form.name} onChange={(event) => { setForm((c) => ({ ...c, name: event.target.value })); setErrors((c) => ({ ...c, name: "" })); }} placeholder="e.g. Cell Biology" invalid={Boolean(errors.name)} maxLength={120} data-autofocus />
          </Field>
          <Field label="Course code" htmlFor="course-code" error={errors.code} optional>
            <Input id="course-code" value={form.code} onChange={(event) => { setForm((c) => ({ ...c, code: event.target.value })); setErrors((c) => ({ ...c, code: "" })); }} placeholder="BIOL 201" invalid={Boolean(errors.code)} maxLength={20} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Credits" htmlFor="course-credits" error={errors.credits}>
            <Input id="course-credits" type="number" inputMode="decimal" min={0} max={12} step="0.5" value={form.credits} onChange={(event) => { setForm((c) => ({ ...c, credits: event.target.value })); setErrors((c) => ({ ...c, credits: "" })); }} invalid={Boolean(errors.credits)} />
          </Field>
          <Field label="Professor" htmlFor="course-professor" error={errors.professor} optional className="sm:col-span-2">
            <Input id="course-professor" value={form.professor} onChange={(event) => { setForm((c) => ({ ...c, professor: event.target.value })); setErrors((c) => ({ ...c, professor: "" })); }} placeholder="Dr. Rivera" invalid={Boolean(errors.professor)} maxLength={100} />
          </Field>
        </div>
        <Field label="Color" htmlFor="course-color" hint="Used on the calendar and grade cards.">
          <div className="flex flex-wrap items-center gap-2">
            {COLOR_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setForm((c) => ({ ...c, color: option.key }))}
                aria-pressed={form.color === option.key}
                aria-label={option.label}
                title={option.label}
                className={cn("flex h-9 w-9 items-center justify-center rounded-full border-2 transition hover:scale-105", form.color === option.key ? "border-ink ring-2 ring-primary/25 ring-offset-2 ring-offset-surface" : "border-transparent")}
                style={{ backgroundColor: courseHex(option.key) }}
              >
                {form.color === option.key && <Check className="h-4 w-4 text-white" aria-hidden="true" />}
              </button>
            ))}
          </div>
        </Field>
        <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" loading={busy} icon={!busy ? <Check className="h-4 w-4" /> : undefined}>{course ? "Save course" : "Add course"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/* ========================= Grade editor modal ======================== */

interface DraftItem { key: string; title: string; score: string; maxScore: string; dueDate?: string | null }
interface DraftCategory { key: string; name: string; weight: string; dropLowest: string; items: DraftItem[] }

function GradeEditorModal({
  course, onClose, onSaved,
}: {
  course: Course; onClose: () => void; onSaved: (course: Course) => void;
}) {
  const [draft, setDraft] = useState<DraftCategory[]>(() => {
    if (course.categories.length > 0) {
      return course.categories.map((category) => ({
        key: category.id ?? uid("cat"), name: category.name, weight: String(category.weight), dropLowest: String(category.dropLowest ?? 0),
        items: category.items.map((item) => ({ key: item.id ?? uid("item"), title: item.title, score: item.score === null ? "" : String(item.score), maxScore: String(item.maxScore), dueDate: item.dueDate ?? null })),
      }));
    }
    return [{ key: uid("cat"), name: "", weight: "100", dropLowest: "0", items: [{ key: uid("item"), title: "", score: "", maxScore: "100" }] }];
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const dirty = useMemo(() => {
    const initial = JSON.stringify(course.categories.map((c) => ({ name: c.name, weight: c.weight, dropLowest: c.dropLowest ?? 0, items: c.items.map((i) => ({ title: i.title, score: i.score, maxScore: i.maxScore })) })));
    const current = JSON.stringify(draft.filter((c) => c.name.trim() || c.items.some((i) => i.title.trim() || i.score.trim())).map((c) => ({ name: c.name.trim(), weight: Number(c.weight), dropLowest: Number(c.dropLowest) || 0, items: c.items.filter((i) => i.title.trim() || i.score.trim()).map((i) => ({ title: i.title.trim(), score: i.score.trim() === "" ? null : Number(i.score), maxScore: Number(i.maxScore) })) })));
    return initial !== current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const requestClose = () => {
    if (busy) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  };

  const addCategory = () => setDraft((current) => [...current, { key: uid("cat"), name: "", weight: "", dropLowest: "0", items: [] }]);
  const removeCategory = (key: string) => setDraft((current) => current.filter((category) => category.key !== key));
  const updateCategory = (key: string, patch: Partial<DraftCategory>) => { setDraft((current) => current.map((category) => (category.key === key ? { ...category, ...patch } : category))); setErrors([]); };
  const addItem = (categoryKey: string) => setDraft((current) => current.map((category) => (category.key === categoryKey ? { ...category, items: [...category.items, { key: uid("item"), title: "", score: "", maxScore: "100" }] } : category)));
  const updateItem = (categoryKey: string, itemKey: string, patch: Partial<DraftItem>) => { setDraft((current) => current.map((category) => (category.key === categoryKey ? { ...category, items: category.items.map((item) => (item.key === itemKey ? { ...item, ...patch } : item)) } : category))); setErrors([]); };
  const removeItem = (categoryKey: string, itemKey: string) => setDraft((current) => current.map((category) => (category.key === categoryKey ? { ...category, items: category.items.filter((item) => item.key !== itemKey) } : category)));

  const weightTotal = draft.reduce((sum, category) => sum + (category.name.trim() ? Number(category.weight) || 0 : 0), 0);

  const submit = async () => {
    const problems: string[] = [];
    const payloadCategories: { name: string; weight: number; dropLowest?: number; items: { title: string; score: number | null; maxScore: number; dueDate?: string | null }[] }[] = [];

    draft.forEach((category, categoryIndex) => {
      const label = category.name.trim() ? `“${category.name.trim()}”` : `Category ${categoryIndex + 1}`;
      const hasAnyContent = category.name.trim() || category.items.some((item) => item.title.trim() || item.score.trim());
      if (!hasAnyContent) {
        // A completely blank category row from a new gradebook setup is ignored.
        if (category.items.length === 0) return;
        problems.push(`${label} needs a name.`);
        return;
      }
      if (!category.name.trim()) { problems.push(`${label} needs a name.`); return; }
      if (category.name.trim().length > 80) { problems.push(`${label}: keep the category name under 80 characters.`); return; }
      const weight = Number(category.weight);
      if (category.weight.trim() === "" || !Number.isFinite(weight) || weight < 0 || weight > 200) { problems.push(`${label}: weight must be between 0 and 200%.`); return; }
      const dropLowest = Number(category.dropLowest || 0);
      if (!Number.isInteger(dropLowest) || dropLowest < 0 || dropLowest > 10) { problems.push(`${label}: “drop lowest” must be a whole number from 0 to 10.`); return; }

      const items: { title: string; score: number | null; maxScore: number; dueDate?: string | null }[] = [];
      category.items.forEach((item, itemIndex) => {
        const itemLabel = item.title.trim() ? `“${item.title.trim()}”` : `Item ${itemIndex + 1} in ${label}`;
        if (!item.title.trim() && !item.score.trim() && item.maxScore.trim() === "100") {
          // Untouched placeholder row.
          return;
        }
        if (!item.title.trim()) { problems.push(`${itemLabel} needs a name, or remove the row.`); return; }
        if (item.title.trim().length > 100) { problems.push(`${itemLabel}: keep the name under 100 characters.`); return; }
        const maxScore = Number(item.maxScore);
        if (item.maxScore.trim() === "" || !Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 100000) { problems.push(`${itemLabel}: points possible must be greater than 0.`); return; }
        let score: number | null = null;
        if (item.score.trim() !== "") {
          score = Number(item.score);
          if (!Number.isFinite(score) || score < 0) { problems.push(`${itemLabel}: score must be 0 or more, or leave it blank if not graded yet.`); return; }
        }
        items.push({ title: item.title.trim(), score, maxScore, dueDate: item.dueDate ?? null });
      });
      payloadCategories.push({ name: category.name.trim(), weight, dropLowest: dropLowest || undefined, items });
    });

    if (problems.length > 0) {
      setErrors(problems.slice(0, 6));
      return;
    }
    setErrors([]);
    setBusy(true);
    try {
      const result = await api<{ course: Course }>(`/api/courses/${course.id}/grades`, { method: "PUT", body: { categories: payloadCategories } });
      onSaved(result.course);
    } catch (err) {
      const message = errorMessage(err);
      setErrors([message || "Could not save grades. Try again."]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal
        open
        onClose={requestClose}
        title={`Edit grades · ${course.name}`}
        description="Add categories with their weight in the course, then add items and scores. Leave a score blank until it is graded. Drop lowest removes the lowest-scoring items in that category."
        size="xl"
        footer={
          <>
            <span className="mr-auto hidden self-center text-xs text-muted sm:block">Weights total <strong className="font-semibold text-ink">{Math.round(weightTotal * 10) / 10}%</strong>{Math.abs(weightTotal - 100) > 0.01 && weightTotal > 0 ? " — check against your syllabus" : ""}</span>
            <Button variant="secondary" onClick={requestClose} disabled={busy}>Cancel</Button>
            <Button loading={busy} icon={!busy ? <Check className="h-4 w-4" /> : undefined} onClick={() => void submit()}>{busy ? "Saving…" : "Save grades"}</Button>
          </>
        }
      >
        {errors.length > 0 && (
          <div className="mb-4 rounded-xl border border-danger/25 bg-danger/[0.05] px-4 py-3 text-sm text-ink" role="alert">
            <p className="flex items-center gap-2 font-semibold text-danger"><AlertTriangle className="h-4 w-4" aria-hidden="true" /> Fix these before saving</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed">{errors.map((problem, index) => <li key={index}>{problem}</li>)}</ul>
          </div>
        )}

        {draft.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-8 text-center">
            <p className="text-sm font-semibold text-ink">No categories yet</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Add a category like “Homework” or “Exams”, give it the weight from your syllabus, then add items with your scores.</p>
            <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={addCategory}>Add a category</Button>
          </div>
        ) : (
          <div className="space-y-4">
            {draft.map((category, categoryIndex) => (
              <div key={category.key} className="rounded-2xl border border-line bg-paper/35 p-3.5 sm:p-4">
                <div className="flex flex-wrap items-end gap-2.5">
                  <div className="min-w-[160px] flex-1">
                    <label htmlFor={`cat-name-${category.key}`} className="label">Category name</label>
                    <Input id={`cat-name-${category.key}`} value={category.name} onChange={(event) => updateCategory(category.key, { name: event.target.value })} placeholder={categoryIndex === 0 ? "e.g. Homework" : "e.g. Exams"} maxLength={80} />
                  </div>
                  <div className="w-24">
                    <label htmlFor={`cat-weight-${category.key}`} className="label">Weight %</label>
                    <Input id={`cat-weight-${category.key}`} type="number" inputMode="decimal" min={0} max={200} step="0.5" value={category.weight} onChange={(event) => updateCategory(category.key, { weight: event.target.value })} placeholder="20" />
                  </div>
                  <div className="w-28">
                    <label htmlFor={`cat-drop-${category.key}`} className="label">Drop lowest</label>
                    <Input id={`cat-drop-${category.key}`} type="number" inputMode="numeric" min={0} max={10} step={1} value={category.dropLowest} onChange={(event) => updateCategory(category.key, { dropLowest: event.target.value })} title="Drop this many of the lowest-scoring graded items in this category" />
                  </div>
                  <button type="button" className="btn-icon mb-0.5 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove category ${category.name || categoryIndex + 1}`} onClick={() => removeCategory(category.key)} title="Remove category">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3">
                  {category.items.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-line px-3 py-2.5 text-xs text-muted">No items in this category yet. A category with no graded items is left out of your current grade.</p>
                  ) : (
                    <div className="space-y-2">
                      <div className="hidden gap-2 px-1 text-[10px] font-bold uppercase tracking-wider text-muted sm:grid sm:grid-cols-12">
                        <span className="sm:col-span-6">Item</span>
                        <span className="sm:col-span-2">Score</span>
                        <span className="sm:col-span-2">Out of</span>
                        <span className="sm:col-span-2"><span className="sr-only">Actions</span></span>
                      </div>
                      {category.items.map((item, itemIndex) => (
                        <div key={item.key} className="grid gap-2 rounded-xl bg-surface/70 p-2 sm:grid-cols-12 sm:items-center sm:bg-transparent sm:p-0">
                          <div className="sm:col-span-6">
                            <label htmlFor={`item-title-${item.key}`} className="sr-only">Item name</label>
                            <Input id={`item-title-${item.key}`} value={item.title} onChange={(event) => updateItem(category.key, item.key, { title: event.target.value })} placeholder={itemIndex === 0 && categoryIndex === 0 ? "e.g. Problem Set 1" : "e.g. Quiz 2"} maxLength={100} />
                          </div>
                          <div className="sm:col-span-2">
                            <label htmlFor={`item-score-${item.key}`} className="sr-only">Score earned</label>
                            <Input id={`item-score-${item.key}`} type="number" inputMode="decimal" min={0} step="any" value={item.score} onChange={(event) => updateItem(category.key, item.key, { score: event.target.value })} placeholder="Not graded" title="Score earned — leave blank if not graded yet" />
                          </div>
                          <div className="sm:col-span-2">
                            <label htmlFor={`item-max-${item.key}`} className="sr-only">Points possible</label>
                            <Input id={`item-max-${item.key}`} type="number" inputMode="decimal" min={0.01} step="any" value={item.maxScore} onChange={(event) => updateItem(category.key, item.key, { maxScore: event.target.value })} placeholder="100" title="Points possible" />
                          </div>
                          <div className="flex items-center justify-end sm:col-span-2">
                            <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${item.title || `item ${itemIndex + 1}`}`} onClick={() => removeItem(category.key, item.key)} title="Remove item">
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <button type="button" className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold text-primary transition hover:bg-primary/[0.07]" onClick={() => addItem(category.key)}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add item to {category.name.trim() || "this category"}
                  </button>
                </div>
              </div>
            ))}
            <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-primary/35 bg-primary/[0.03] px-4 py-2.5 text-sm font-bold text-primary transition hover:bg-primary/[0.07]" onClick={addCategory}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Add another category
            </button>
          </div>
        )}

        <div className="mt-4 rounded-2xl bg-paper px-4 py-3 text-xs leading-relaxed text-muted">
          <strong className="font-semibold text-ink">How the math works:</strong> each category averages its graded items (after dropping the lowest scores you chose) and is weighted by its percentage. Categories with no scores yet are left out of your current grade. Example: Homework 80% at weight 20% and Midterm 85% at weight 25% gives 80×0.20 + 85×0.25 = 37.25 out of 45 graded weight → 82.8%.
        </div>
      </Modal>

      <ConfirmDialog open={confirmClose} onClose={() => setConfirmClose(false)} onConfirm={() => { setConfirmClose(false); onClose(); }} title="Discard unsaved grade changes?" confirmLabel="Discard changes">
        <p>Your edits to this course’s gradebook have not been saved. Closing now will lose them.</p>
      </ConfirmDialog>
    </>
  );
}

/* Keep unused icon import referenced when tree-shaken. */
void Loader2;
