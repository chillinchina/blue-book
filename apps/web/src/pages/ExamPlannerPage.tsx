import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BookOpen, CalendarClock, Check, Clock, Pencil, Plus, Target, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import { dateKeyLocal, daysBetweenKeys, dateKeyToDay } from "../lib/collegeTools";
import { buildExamPlan, CONFIDENCE_LABEL, examPlanMinutes, type ExamConfidence, type ExamRecord, type ExamTopic } from "../lib/examPlan";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, ProgressBar, Textarea } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatDate, uid } from "../lib/utils";

type ExamState = { exams: ExamRecord[] };

function initialState(): ExamState {
  return { exams: [] };
}

function normalizeExamState(raw: unknown): ExamState {
  if (!raw || typeof raw !== "object") return initialState();
  const value = raw as { exams?: unknown };
  const exams: ExamRecord[] = Array.isArray(value.exams)
    ? value.exams
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
          const topics: ExamTopic[] = Array.isArray(item.topics)
            ? item.topics
                .filter((topic): topic is Record<string, unknown> => Boolean(topic && typeof topic === "object"))
                .map((topic) => ({
                  id: String(topic.id ?? uid("topic")),
                  name: String(topic.name ?? "").trim().slice(0, 120),
                  confidence: (["low", "medium", "high"].includes(String(topic.confidence)) ? topic.confidence : "medium") as ExamConfidence,
                  done: Boolean(topic.done),
                }))
                .filter((topic) => topic.name.length > 0)
                .slice(0, 60)
            : [];
          return {
            id: String(item.id ?? uid("exam")),
            title: String(item.title ?? "").trim().slice(0, 120),
            course: String(item.course ?? "").trim().slice(0, 80),
            date: typeof item.date === "string" && dateKeyToDay(item.date) !== null ? item.date : "",
            time: String(item.time ?? "").slice(0, 10),
            location: String(item.location ?? "").trim().slice(0, 100),
            hoursPerDay: Math.min(8, Math.max(0.5, Number(item.hoursPerDay) || 1.5)),
            notes: String(item.notes ?? "").slice(0, 1200),
            topics,
            createdAt: String(item.createdAt ?? new Date().toISOString()),
          };
        })
        .filter((exam) => exam.title.length > 0)
        .slice(0, 40)
    : [];
  return { exams };
}

function emptyDraft() {
  return { title: "", course: "", date: "", time: "", location: "", hoursPerDay: "1.5", notes: "", topics: "" };
}

function examWhen(exam: ExamRecord, todayKey: string): { label: string; passed: boolean; urgent: boolean; soon: boolean } {
  const days = daysBetweenKeys(todayKey, exam.date);
  if (days === null) return { label: "No date set", passed: false, urgent: false, soon: false };
  if (days < 0) return { label: `Date passed ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} ago`, passed: true, urgent: false, soon: false };
  if (days === 0) return { label: "Exam is today", passed: false, urgent: true, soon: true };
  if (days === 1) return { label: "Exam is tomorrow", passed: false, urgent: true, soon: true };
  return { label: `Exam in ${days} days`, passed: false, urgent: days <= 5, soon: days <= 14 };
}

function prettyDay(day: string, todayKey: string, tomorrowKey: string): string {
  if (day === todayKey) return "Today";
  if (day === tomorrowKey) return "Tomorrow";
  return formatDate(`${day}T12:00:00`, { weekday: "long" });
}

export default function ExamPlannerPage() {
  useDocumentTitle("Exam planner");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("exams", normalizeExamState, initialState);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ExamRecord | null>(null);
  const [draft, setDraft] = useState(emptyDraft());
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ExamRecord | null>(null);

  const todayKey = dateKeyLocal();
  const tomorrowKey = dateKeyLocal(new Date(Date.now() + 86_400_000));

  const sorted = useMemo(() => {
    const upcoming = state.exams.filter((exam) => !exam.date || (daysBetweenKeys(todayKey, exam.date) ?? -1) >= 0).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
    const past = state.exams.filter((exam) => exam.date && (daysBetweenKeys(todayKey, exam.date) ?? 0) < 0).sort((a, b) => b.date.localeCompare(a.date));
    return [...upcoming, ...past];
  }, [state.exams, todayKey]);

  const openAdd = () => {
    setEditing(null);
    setDraft(emptyDraft());
    setFormError("");
    setModalOpen(true);
  };

  const openEdit = (exam: ExamRecord) => {
    setEditing(exam);
    setDraft({ title: exam.title, course: exam.course, date: exam.date, time: exam.time, location: exam.location, hoursPerDay: String(exam.hoursPerDay), notes: exam.notes, topics: "" });
    setFormError("");
    setModalOpen(true);
  };

  const saveExam = () => {
    const title = draft.title.trim();
    if (title.length < 2) { setFormError("Add a name for the exam, like “Biology Midterm 2”."); return; }
    if (title.length > 120) { setFormError("Keep the exam name under 120 characters."); return; }
    if (!draft.date || dateKeyToDay(draft.date) === null) { setFormError("Choose a valid exam date."); return; }
    const hours = Number(draft.hoursPerDay);
    if (!Number.isFinite(hours) || hours < 0.5 || hours > 8) { setFormError("Study hours per day must be between 0.5 and 8."); return; }
    if (editing) {
      update((current) => ({
        exams: current.exams.map((exam) => exam.id === editing.id
          ? { ...exam, title, course: draft.course.trim().slice(0, 80), date: draft.date, time: draft.time.slice(0, 10), location: draft.location.trim().slice(0, 100), hoursPerDay: hours, notes: draft.notes.slice(0, 1200) }
          : exam),
      }));
      toast("Exam details updated.", "success");
    } else {
      if (state.exams.length >= 40) { setFormError("You have 40 exams saved. Remove one before adding another."); return; }
      const topicNames = draft.topics.split(/\n|,/).map((line) => line.trim()).filter(Boolean);
      const topics: ExamTopic[] = Array.from(new Set(topicNames)).slice(0, 40).map((name) => ({ id: uid("topic"), name: name.slice(0, 120), confidence: "medium", done: false }));
      const exam: ExamRecord = {
        id: uid("exam"), title, course: draft.course.trim().slice(0, 80), date: draft.date, time: draft.time.slice(0, 10),
        location: draft.location.trim().slice(0, 100), hoursPerDay: hours, notes: draft.notes.slice(0, 1200), topics, createdAt: new Date().toISOString(),
      };
      update((current) => ({ exams: [...current.exams, exam] }));
      toast(topics.length > 0 ? "Exam added with topics. The study plan is ready." : "Exam added. Add topics to build a study plan.", "success");
    }
    setModalOpen(false);
  };

  const updateExam = (id: string, updater: (exam: ExamRecord) => ExamRecord) => {
    update((current) => ({ exams: current.exams.map((exam) => (exam.id === id ? updater(exam) : exam)) }));
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    update((current) => ({ exams: current.exams.filter((exam) => exam.id !== deleteTarget.id) }));
    toast("Exam and its study plan removed.", "info");
    setDeleteTarget(null);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Exam planner." />
        <LoadingState rows={3} label="Loading your exams" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Exam planner." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Study"
        title="Exam planner."
        description="List your tests and topics, mark what feels shaky, and get a simple day-by-day plan for the days before each exam. Weak topics get more minutes. Plans are a guide, not a rule."
        actions={
          <>
            <SaveStatus saving={saving} error={saveError} />
            <Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add exam</Button>
          </>
        }
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      {sorted.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-6 w-6" />}
          title="No exams planned yet"
          description="Add your next test and list a few topics. Blue Book will split them across the days before the exam so you know what to study today."
          action={<Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add your first exam</Button>}
        />
      ) : (
        <div className="space-y-5">
          {sorted.map((exam) => {
            const when = examWhen(exam, todayKey);
            return (
              <Card key={exam.id} className={cn("overflow-hidden", when.urgent && "border-coral/45")}>
                <div className="flex flex-col gap-3 border-b border-line px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">{exam.title}</h2>
                      {exam.course && <Pill tone="primary">{exam.course}</Pill>}
                      <Pill tone={when.passed ? "muted" : when.urgent ? "danger" : when.soon ? "lemon" : "muted"}>{when.label}</Pill>
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted">
                      <span className="inline-flex items-center gap-1"><CalendarClock className="h-3.5 w-3.5" aria-hidden="true" /> {exam.date ? formatDate(`${exam.date}T12:00:00`, { weekday: "short" }) : "No date"}{exam.time ? ` · ${exam.time}` : ""}</span>
                      {exam.location && <span>· {exam.location}</span>}
                      <span>· {exam.hoursPerDay} hour{exam.hoursPerDay === 1 ? "" : "s"} per day</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                    <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${exam.title}`} title="Edit exam details" onClick={() => openEdit(exam)}><Pencil className="h-3.5 w-3.5" /></button>
                    <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${exam.title}`} title="Remove exam" onClick={() => setDeleteTarget(exam)}><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                </div>

                <ExamBody exam={exam} todayKey={todayKey} tomorrowKey={tomorrowKey} when={when} onUpdate={(updater) => updateExam(exam.id, updater)} />
                {exam.notes && (
                  <div className="border-t border-line bg-paper/40 px-4 py-3 text-xs leading-relaxed text-muted sm:px-5">
                    <span className="font-semibold text-ink">Notes:</span> {exam.notes}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit exam details" : "Add an exam"}
        description={editing ? "Change the date, place, or study time. Topics stay as they are." : "Add the basics and list your topics. You can change confidence levels after you add it."}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button icon={<Check className="h-4 w-4" />} onClick={saveExam}>{editing ? "Save exam" : "Add exam"}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Exam name" htmlFor="exam-title" className="sm:col-span-2">
              <Input id="exam-title" value={draft.title} onChange={(event) => { setDraft((current) => ({ ...current, title: event.target.value })); setFormError(""); }} placeholder="e.g. Biology Midterm 2" maxLength={120} data-autofocus />
            </Field>
            <Field label="Course" htmlFor="exam-course" optional>
              <Input id="exam-course" value={draft.course} onChange={(event) => setDraft((current) => ({ ...current, course: event.target.value }))} placeholder="BIOL 201" maxLength={80} />
            </Field>
            <Field label="Exam date" htmlFor="exam-date">
              <Input id="exam-date" type="date" value={draft.date} onChange={(event) => { setDraft((current) => ({ ...current, date: event.target.value })); setFormError(""); }} />
            </Field>
            <Field label="Start time" htmlFor="exam-time" optional>
              <Input id="exam-time" type="time" value={draft.time} onChange={(event) => setDraft((current) => ({ ...current, time: event.target.value }))} />
            </Field>
            <Field label="Location" htmlFor="exam-location" optional>
              <Input id="exam-location" value={draft.location} onChange={(event) => setDraft((current) => ({ ...current, location: event.target.value }))} placeholder="e.g. Science Hall 120" maxLength={100} />
            </Field>
            <Field label="Study hours per day" htmlFor="exam-hours" hint="How much time can you give this exam on a normal day? 0.5 to 8 hours.">
              <Input id="exam-hours" type="number" min={0.5} max={8} step={0.5} inputMode="decimal" value={draft.hoursPerDay} onChange={(event) => { setDraft((current) => ({ ...current, hoursPerDay: event.target.value })); setFormError(""); }} />
            </Field>
          </div>
          {!editing && (
            <Field label="Topics to study" htmlFor="exam-topics" hint="One per line or comma-separated. You can rate each topic after you add the exam." optional>
              <Textarea id="exam-topics" value={draft.topics} onChange={(event) => setDraft((current) => ({ ...current, topics: event.target.value }))} placeholder={"Mitosis and meiosis\nMembrane transport\nEnzyme kinetics"} maxLength={2000} />
            </Field>
          )}
          <Field label="Notes" htmlFor="exam-notes" optional>
            <Textarea id="exam-notes" value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="Room change, allowed calculator, chapters covered…" maxLength={1200} />
          </Field>
          <p className="text-[11px] leading-relaxed text-muted">The plan covers at most the final 14 days before the exam. It uses only the topics and hours you enter here.</p>
        </div>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title={`Remove “${deleteTarget?.title ?? "exam"}”?`} confirmLabel="Remove exam">
        <p>Its topics, confidence marks, and study plan will be removed. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}

function ExamBody({
  exam, todayKey, tomorrowKey, when, onUpdate,
}: {
  exam: ExamRecord;
  todayKey: string;
  tomorrowKey: string;
  when: { label: string; passed: boolean; urgent: boolean; soon: boolean };
  onUpdate: (updater: (exam: ExamRecord) => ExamRecord) => void;
}) {
  const [newTopic, setNewTopic] = useState("");
  const [topicError, setTopicError] = useState("");
  const [showDone, setShowDone] = useState(false);

  const activeTopics = exam.topics.filter((topic) => !topic.done);
  const doneTopics = exam.topics.filter((topic) => topic.done);
  const plan = useMemo(() => buildExamPlan(exam, todayKey), [exam, todayKey]);
  const planMinutes = examPlanMinutes(plan);
  const topicProgress = exam.topics.length > 0 ? (doneTopics.length / exam.topics.length) * 100 : 0;

  const addTopic = () => {
    const name = newTopic.trim();
    if (name.length < 2) { setTopicError("Add a topic name with at least 2 characters."); return; }
    if (name.length > 120) { setTopicError("Keep the topic name under 120 characters."); return; }
    if (exam.topics.length >= 60) { setTopicError("You have 60 topics saved for this exam. Remove one first."); return; }
    if (exam.topics.some((topic) => topic.name.toLowerCase() === name.toLowerCase())) { setTopicError("That topic is already on the list."); return; }
    onUpdate((current) => ({ ...current, topics: [...current.topics, { id: uid("topic"), name, confidence: "medium", done: false }] }));
    setNewTopic("");
    setTopicError("");
  };

  const setConfidence = (topicId: string, confidence: ExamConfidence) => {
    onUpdate((current) => ({ ...current, topics: current.topics.map((topic) => (topic.id === topicId ? { ...topic, confidence } : topic)) }));
  };

  const toggleTopic = (topicId: string) => {
    onUpdate((current) => ({ ...current, topics: current.topics.map((topic) => (topic.id === topicId ? { ...topic, done: !topic.done } : topic)) }));
  };

  const removeTopic = (topicId: string) => {
    onUpdate((current) => ({ ...current, topics: current.topics.filter((topic) => topic.id !== topicId) }));
  };

  const shownTopics = showDone ? exam.topics : activeTopics;

  return (
    <div className="grid gap-5 px-4 py-4 sm:px-5 lg:grid-cols-12">
      {/* Topics */}
      <div className="lg:col-span-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink"><BookOpen className="h-4 w-4 text-primary" aria-hidden="true" /> Topics</h3>
          <span className="text-[11px] font-semibold text-muted">{doneTopics.length} of {exam.topics.length} done</span>
        </div>
        {exam.topics.length > 0 && <ProgressBar value={topicProgress} tone={topicProgress >= 100 ? "success" : "primary"} label={`${doneTopics.length} of ${exam.topics.length} topics marked done`} />}

        {exam.topics.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-line bg-paper/40 px-3.5 py-4 text-xs leading-relaxed text-muted">No topics yet. Add the chapters, concepts, or question types you need to review.</p>
        ) : (
          <>
            {activeTopics.length === 0 && !showDone && (
              <p className="mt-3 rounded-xl border border-success/25 bg-success/[0.06] px-3.5 py-3 text-xs leading-relaxed text-ink">Every topic is marked done. Add a new topic, or show completed topics and unmark one to keep planning.</p>
            )}
            <ul className="mt-3 space-y-2">
              {shownTopics.map((topic) => (
                <li key={topic.id} className={cn("rounded-xl border border-line bg-paper/40 p-3", topic.done && "opacity-70")}>
                  <div className="flex items-start gap-2.5">
                    <button
                      type="button"
                      aria-pressed={topic.done}
                      aria-label={topic.done ? `Mark ${topic.name} as not done` : `Mark ${topic.name} as done`}
                      onClick={() => toggleTopic(topic.id)}
                      className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition", topic.done ? "border-success bg-success text-white" : "border-line bg-surface text-transparent hover:border-primary")}
                    >
                      <Check className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <span className={cn("min-w-0 flex-1 text-sm font-semibold leading-snug text-ink", topic.done && "text-muted line-through")}>{topic.name}</span>
                    <button type="button" className="btn-icon h-7 w-7 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove topic ${topic.name}`} title="Remove topic" onClick={() => removeTopic(topic.id)}>
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  {!topic.done && (
                    <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label={`Confidence for ${topic.name}`}>
                      {(["low", "medium", "high"] as ExamConfidence[]).map((level) => (
                        <button
                          key={level}
                          type="button"
                          aria-pressed={topic.confidence === level}
                          onClick={() => setConfidence(topic.id, level)}
                          className={cn(
                            "rounded-full border px-2.5 py-1 text-[10px] font-bold transition",
                            topic.confidence === level
                              ? level === "low" ? "border-coral bg-coral/15 text-coral" : level === "medium" ? "border-warning bg-warning/15 text-ink" : "border-success bg-success/15 text-success"
                              : "border-line bg-surface text-muted hover:border-primary/35 hover:text-ink",
                          )}
                        >
                          {CONFIDENCE_LABEL[level]}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {doneTopics.length > 0 && (
              <button type="button" className="link mt-2 text-xs" onClick={() => setShowDone((value) => !value)}>
                {showDone ? "Hide completed topics" : `Show ${doneTopics.length} completed topic${doneTopics.length === 1 ? "" : "s"}`}
              </button>
            )}
          </>
        )}

        <div className="mt-3 flex gap-2">
          <label htmlFor={`new-topic-${exam.id}`} className="sr-only">Add a topic</label>
          <Input
            id={`new-topic-${exam.id}`}
            value={newTopic}
            onChange={(event) => { setNewTopic(event.target.value); setTopicError(""); }}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addTopic(); } }}
            placeholder="Add a topic…"
            maxLength={120}
            className="h-9 text-xs"
          />
          <Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={addTopic}>Add</Button>
        </div>
        {topicError && <p className="mt-1.5 text-xs font-medium text-danger" role="alert">{topicError}</p>}
      </div>

      {/* Plan */}
      <div className="lg:col-span-7">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink"><Target className="h-4 w-4 text-primary" aria-hidden="true" /> Study plan</h3>
          {plan.length > 0 && <span className="text-[11px] font-semibold text-muted">{plan.length} study day{plan.length === 1 ? "" : "s"} · {planMinutes} min total</span>}
        </div>

        {when.passed ? (
          <InlineNotice tone="warning">This exam date has passed. Edit the exam and set a new date to build a new plan.</InlineNotice>
        ) : exam.topics.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
            <p className="text-sm font-semibold text-ink">Add topics to see your plan</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">List the topics on the left, then mark each one “Needs work”, “Getting there”, or “Confident”. The plan puts more time on the weak ones.</p>
          </div>
        ) : activeTopics.length === 0 ? (
          <div className="rounded-2xl border border-success/25 bg-success/[0.06] px-4 py-6 text-center">
            <p className="text-sm font-semibold text-ink">All topics are marked done</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Unmark a topic on the left if you want to review it again, or add a new topic.</p>
          </div>
        ) : plan.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
            <p className="text-sm font-semibold text-ink">No plan days available</p>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Check that the exam date is today or later, and that study hours per day is at least 0.5.</p>
          </div>
        ) : (
          <>
            <ol className="space-y-2.5">
              {plan.map((day) => (
                <li key={day.date} className="rounded-2xl border border-line bg-paper/40 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                      <Clock className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> {prettyDay(day.date, todayKey, tomorrowKey)}
                      <span className="font-normal text-muted">· {formatDate(`${day.date}T12:00:00`)}</span>
                    </p>
                    <span className="shrink-0 text-[11px] font-bold tabular-nums text-muted">{day.totalMinutes} min</span>
                  </div>
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {day.blocks.map((block) => (
                      <li key={block.topicId} className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/[0.06] px-2.5 py-1 text-[11px] font-semibold text-ink">
                        {block.topicName}
                        <span className="font-bold text-primary">{block.minutes} min</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] leading-relaxed text-muted">
                {when.label}. {exam.date === todayKey ? "Use one short review block and stop in time to rest." : `Plan covers ${plan.length} day${plan.length === 1 ? "" : "s"} at ${exam.hoursPerDay}h per day. Adjust the hours or confidence marks anytime.`}
              </p>
              <Link to="/focus" className="btn-secondary btn-sm">Start focus timer</Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
