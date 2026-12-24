import { useMemo, useState } from "react";
import { CalendarCheck, Check, Info, Minus, Pencil, Plus, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import { attendanceStats } from "../lib/collegeTools";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, ProgressBar } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, uid } from "../lib/utils";

type AttendanceClass = {
  id: string;
  name: string;
  code: string;
  allowedAbsences: number | null;
  attended: number;
  missed: number;
  createdAt: string;
};

type AttendanceState = { classes: AttendanceClass[] };

type CourseLite = { id: string; name: string; code: string; color?: string };

const MAX_CLASSES = 30;
const RISK_ORDER: Record<string, number> = { over: 0, limit: 1, watch: 2, ok: 3, none: 4 };

const STATUS_META: Record<string, { label: string; tone: "danger" | "lemon" | "success" | "muted" }> = {
  over: { label: "Over limit", tone: "danger" },
  limit: { label: "At limit", tone: "danger" },
  watch: { label: "1 left", tone: "lemon" },
  ok: { label: "On track", tone: "success" },
  none: { label: "Limit not set", tone: "muted" },
};

function initialState(): AttendanceState {
  return { classes: [] };
}

function normalizeAttendanceState(raw: unknown): AttendanceState {
  if (!raw || typeof raw !== "object") return initialState();
  const value = raw as { classes?: unknown };
  const classes: AttendanceClass[] = Array.isArray(value.classes)
    ? value.classes
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
          const rawLimit = item.allowedAbsences;
          const allowedAbsences = rawLimit === null || rawLimit === undefined || rawLimit === "" ? null : Math.min(60, Math.max(0, Math.floor(Number(rawLimit) || 0)));
          return {
            id: String(item.id ?? uid("cls")),
            name: String(item.name ?? "").trim().slice(0, 100),
            code: String(item.code ?? "").trim().slice(0, 20),
            allowedAbsences,
            attended: Math.min(500, Math.max(0, Math.floor(Number(item.attended) || 0))),
            missed: Math.min(500, Math.max(0, Math.floor(Number(item.missed) || 0))),
            createdAt: String(item.createdAt ?? new Date().toISOString()),
          };
        })
        .filter((item) => item.name.length > 0)
        .slice(0, MAX_CLASSES)
    : [];
  return { classes };
}

function emptyDraft() {
  return { name: "", code: "", allowedAbsences: "", attended: "0", missed: "0" };
}

export default function AttendancePage() {
  useDocumentTitle("Attendance");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("attendance", normalizeAttendanceState, initialState);
  const coursesApi = useApi<{ courses: CourseLite[] }>("/api/courses");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AttendanceClass | null>(null);
  const [draft, setDraft] = useState(emptyDraft());
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<AttendanceClass | null>(null);

  const courses = coursesApi.data?.courses ?? [];
  const untrackedCourses = courses.filter((course) => !state.classes.some((item) => item.name === course.name || (course.code && item.code === course.code)));

  const rows = useMemo(() => {
    return state.classes
      .map((cls) => {
        const stats = attendanceStats({ attended: cls.attended, missed: cls.missed, allowedAbsences: cls.allowedAbsences });
        return { cls, stats };
      })
      .sort((a, b) => (RISK_ORDER[a.stats.status] ?? 9) - (RISK_ORDER[b.stats.status] ?? 9) || a.cls.name.localeCompare(b.cls.name));
  }, [state.classes]);

  const overall = useMemo(() => {
    const attended = state.classes.reduce((sum, cls) => sum + cls.attended, 0);
    const missed = state.classes.reduce((sum, cls) => sum + cls.missed, 0);
    const stats = attendanceStats({ attended, missed, allowedAbsences: null });
    const over = state.classes.filter((cls) => ["over", "limit"].includes(attendanceStats({ attended: cls.attended, missed: cls.missed, allowedAbsences: cls.allowedAbsences }).status)).length;
    return { ...stats, over, missed };
  }, [state.classes]);

  const openAdd = () => {
    setEditing(null);
    setDraft(emptyDraft());
    setFormError("");
    setModalOpen(true);
  };

  const openEdit = (cls: AttendanceClass) => {
    setEditing(cls);
    setDraft({ name: cls.name, code: cls.code, allowedAbsences: cls.allowedAbsences === null ? "" : String(cls.allowedAbsences), attended: String(cls.attended), missed: String(cls.missed) });
    setFormError("");
    setModalOpen(true);
  };

  const importCourses = () => {
    if (untrackedCourses.length === 0) return;
    if (state.classes.length >= MAX_CLASSES) {
      toast(`You have ${MAX_CLASSES} classes saved. Remove one before importing another.`, "info");
      return;
    }
    const createdAt = new Date().toISOString();
    const slots = Math.max(0, MAX_CLASSES - state.classes.length);
    const toAdd = untrackedCourses.slice(0, slots);
    const added: AttendanceClass[] = toAdd.map((course) => ({
      id: uid("cls"), name: course.name.slice(0, 100), code: (course.code ?? "").slice(0, 20),
      allowedAbsences: null, attended: 0, missed: 0, createdAt,
    }));
    const skipped = untrackedCourses.length - added.length;
    update((current) => ({ classes: [...current.classes, ...added].slice(0, MAX_CLASSES) }));
    toast(
      `${added.length} course${added.length === 1 ? "" : "s"} added.${skipped > 0 ? ` ${skipped} skipped because you can track ${MAX_CLASSES} classes.` : ""} Set the absence limit from each syllabus.`,
      skipped > 0 ? "info" : "success",
    );
  };

  const saveClass = () => {
    const name = draft.name.trim();
    if (name.length < 2) { setFormError("Add the course name."); return; }
    if (name.length > 100) { setFormError("Keep the course name under 100 characters."); return; }
    if (draft.code.trim().length > 20) { setFormError("Keep the course code under 20 characters."); return; }
    let allowedAbsences: number | null = null;
    if (draft.allowedAbsences.trim() !== "") {
      const allowed = Number(draft.allowedAbsences);
      if (!Number.isFinite(allowed) || allowed < 0 || allowed > 60 || !Number.isInteger(allowed)) { setFormError("Allowed absences must be a whole number from 0 to 60, or leave it blank if your syllabus does not say."); return; }
      allowedAbsences = allowed;
    }
    const attended = Number(draft.attended);
    const missed = Number(draft.missed);
    if (!Number.isInteger(attended) || attended < 0 || attended > 500) { setFormError("Classes attended must be a whole number from 0 to 500."); return; }
    if (!Number.isInteger(missed) || missed < 0 || missed > 500) { setFormError("Classes missed must be a whole number from 0 to 500."); return; }
    if (editing) {
      update((current) => ({ classes: current.classes.map((cls) => (cls.id === editing.id ? { ...cls, name, code: draft.code.trim(), allowedAbsences, attended, missed } : cls)) }));
      toast("Class updated.", "success");
    } else {
      if (state.classes.length >= MAX_CLASSES) { setFormError(`You have ${MAX_CLASSES} classes saved. Remove one before adding another.`); return; }
      const created: AttendanceClass = { id: uid("cls"), name, code: draft.code.trim(), allowedAbsences, attended, missed, createdAt: new Date().toISOString() };
      update((current) => ({ classes: [...current.classes, created] }));
      toast("Class added.", "success");
    }
    setModalOpen(false);
  };

  const adjust = (id: string, field: "attended" | "missed", delta: number) => {
    update((current) => ({ classes: current.classes.map((cls) => (cls.id === id ? { ...cls, [field]: Math.min(500, Math.max(0, cls[field] + delta)) } : cls)) }));
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    update((current) => ({ classes: current.classes.filter((cls) => cls.id !== deleteTarget.id) }));
    toast(`${deleteTarget.name} removed.`, "info");
    setDeleteTarget(null);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Plan" title="Attendance." />
        <LoadingState rows={3} label="Loading your attendance" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Plan" title="Attendance." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Plan"
        title="Attendance."
        description="Track how many classes you attended and missed, then see how many absences are left before the limit on your syllabus. The math is simple: you enter the numbers, Blue Book does the rest."
        actions={
          <>
            <SaveStatus saving={saving} error={saveError} />
            <Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add class</Button>
          </>
        }
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      {untrackedCourses.length > 0 && (
        <InlineNotice
          tone="info"
          className="mb-4"
          action={<Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={importCourses}>Add {untrackedCourses.length} course{untrackedCourses.length === 1 ? "" : "s"}</Button>}
        >
          You have {untrackedCourses.length} course{untrackedCourses.length === 1 ? "" : "s"} on your timetable that are not tracked here yet.
        </InlineNotice>
      )}

      {state.classes.length === 0 ? (
        <EmptyState
          icon={<CalendarCheck className="h-6 w-6" />}
          title="No classes tracked yet"
          description="Add a class, then log each time you attend or miss it. If your syllabus says you can miss 3 classes, enter 3 as the allowed absences."
          action={
            <>
              <Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add your first class</Button>
              <span className="text-xs text-muted">or add classes from your timetable above</span>
            </>
          }
        />
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-4">
              <p className="section-label !text-[10px]">Overall attendance</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{overall.rate === null ? "—" : `${Math.round(overall.rate)}%`}</p>
              <p className="mt-1 text-[11px] text-muted">Across {state.classes.length} class{state.classes.length === 1 ? "" : "es"}</p>
            </Card>
            <Card className="p-4">
              <p className="section-label !text-[10px]">Absences logged</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{overall.missed}</p>
              <p className="mt-1 text-[11px] text-muted">Missed classes</p>
            </Card>
            <Card className={cn("p-4", overall.over > 0 && "border-coral/40 bg-coral/[0.04]")}>
              <p className="section-label !text-[10px]">At or over limit</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{overall.over}</p>
              <p className="mt-1 text-[11px] text-muted">Classes to check</p>
            </Card>
            <Card className="p-4">
              <p className="section-label !text-[10px]">Classes tracked</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{state.classes.length}</p>
              <p className="mt-1 text-[11px] text-muted">This term</p>
            </Card>
          </div>

          <div className="space-y-4">
            {rows.map(({ cls, stats }) => {
              const meta = STATUS_META[stats.status] ?? STATUS_META.none;
              return (
                <Card key={cls.id} className={cn("overflow-hidden", stats.status === "over" && "border-coral/45")}>
                  <div className="flex flex-col gap-4 border-b border-line px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 font-display text-lg text-primary" aria-hidden="true">
                        {(cls.code || cls.name).replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "C"}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[16px] font-bold leading-snug tracking-[-0.01em] text-ink">{cls.name}</h2>
                          {cls.code && <Pill tone="muted">{cls.code}</Pill>}
                          <Pill tone={meta.tone}>{meta.label}</Pill>
                        </div>
                        <p className="mt-1 text-xs text-muted">
                          {stats.held} class{stats.held === 1 ? "" : "es"} logged
                          {stats.rate !== null ? ` · ${Math.round(stats.rate)}% attended` : " · no attendance logged yet"}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                      <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${cls.name}`} title="Edit class and limit" onClick={() => openEdit(cls)}><Pencil className="h-3.5 w-3.5" /></button>
                      <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${cls.name}`} title="Remove class" onClick={() => setDeleteTarget(cls)}><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>

                  <div className="px-4 py-4 sm:px-5">
                    <div className="grid gap-4 lg:grid-cols-12 lg:items-center">
                      <div className="lg:col-span-5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-muted">
                          <span>Attendance rate</span>
                          <span className={cn(stats.rate !== null && stats.rate < 80 ? "text-danger" : stats.rate !== null && stats.rate >= 90 ? "text-success" : "")}>
                            {stats.rate === null ? "—" : `${stats.rate.toFixed(1)}%`}
                          </span>
                        </div>
                        <ProgressBar value={stats.rate ?? 0} tone={stats.rate === null ? "primary" : stats.rate < 80 ? "danger" : stats.rate >= 90 ? "success" : "primary"} label={`${cls.name}: ${stats.rate === null ? "no data" : `${Math.round(stats.rate)}% attendance`}`} />
                        <p className="mt-2 text-xs leading-relaxed text-muted">
                          {stats.status === "none" && "Add the absence limit from your syllabus to see how many absences are left."}
                          {stats.status === "ok" && `You have ${stats.remaining} of ${stats.allowed} allowed absence${stats.allowed === 1 ? "" : "s"} left.`}
                          {stats.status === "watch" && `Only 1 absence left before your limit of ${stats.allowed}.`}
                          {stats.status === "limit" && `You have used all ${stats.allowed} allowed absence${stats.allowed === 1 ? "" : "s"}. One more goes over the limit.`}
                          {stats.status === "over" && `You are ${stats.missedOver} over the ${stats.allowed}-absence limit you set. Check your syllabus and talk to your instructor about options.`}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-3 lg:col-span-7">
                        <div className="rounded-2xl border border-line bg-paper/40 p-3">
                          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Attended</p>
                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            <span className="font-display text-4xl leading-none text-ink">{cls.attended}</span>
                            <div className="flex gap-1">
                              <button type="button" className="btn-icon h-8 w-8" aria-label={`Remove one attended class from ${cls.name}`} disabled={cls.attended === 0} onClick={() => adjust(cls.id, "attended", -1)}><Minus className="h-3.5 w-3.5" /></button>
                              <button type="button" className="btn-icon h-8 w-8" aria-label={`Add one attended class to ${cls.name}`} onClick={() => adjust(cls.id, "attended", 1)}><Plus className="h-3.5 w-3.5" /></button>
                            </div>
                          </div>
                        </div>
                        <div className="rounded-2xl border border-line bg-paper/40 p-3">
                          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Missed</p>
                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            <span className="font-display text-4xl leading-none text-ink">{cls.missed}</span>
                            <div className="flex gap-1">
                              <button type="button" className="btn-icon h-8 w-8" aria-label={`Remove one missed class from ${cls.name}`} disabled={cls.missed === 0} onClick={() => adjust(cls.id, "missed", -1)}><Minus className="h-3.5 w-3.5" /></button>
                              <button type="button" className="btn-icon h-8 w-8" aria-label={`Add one missed class to ${cls.name}`} onClick={() => adjust(cls.id, "missed", 1)}><Plus className="h-3.5 w-3.5" /></button>
                            </div>
                          </div>
                        </div>
                        <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-3.5 py-3">
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Absences left before the limit</p>
                            <p className="mt-0.5 text-sm font-bold text-ink">
                              {stats.hasLimit ? `${stats.remaining} left` : "No limit set"}
                              {stats.hasLimit && <span className="ml-1 text-xs font-medium text-muted">· limit {stats.allowed}</span>}
                            </p>
                          </div>
                          {!stats.hasLimit && <Button size="sm" variant="secondary" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => openEdit(cls)}>Set limit</Button>}
                        </div>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>

          <InlineNotice tone="mock" className="mt-5">
            <strong className="font-semibold">Check your syllabus.</strong> Attendance rules, excused absences, and grade penalties differ by school and instructor. This tracker only does math on the numbers you enter. It is not an official attendance record.
          </InlineNotice>
        </>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit class" : "Add a class"}
        description="Use the absence limit from your syllabus. Leave it blank if your syllabus does not give a number."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button icon={<Check className="h-4 w-4" />} onClick={saveClass}>{editing ? "Save class" : "Add class"}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Course name" htmlFor="att-name" className="sm:col-span-2">
              <Input id="att-name" value={draft.name} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setFormError(""); }} placeholder="e.g. Cell Biology" maxLength={100} data-autofocus />
            </Field>
            <Field label="Course code" htmlFor="att-code" optional>
              <Input id="att-code" value={draft.code} onChange={(event) => setDraft((current) => ({ ...current, code: event.target.value }))} placeholder="BIOL 201" maxLength={20} />
            </Field>
          </div>
          <Field label="Absences allowed by the syllabus" htmlFor="att-limit" hint="For example, enter 3 if the syllabus says three absences are allowed. Use 0 if none are allowed." optional>
            <Input id="att-limit" type="number" min={0} max={60} step={1} inputMode="numeric" value={draft.allowedAbsences} onChange={(event) => setDraft((current) => ({ ...current, allowedAbsences: event.target.value }))} placeholder="e.g. 3" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Classes attended so far" htmlFor="att-attended">
              <Input id="att-attended" type="number" min={0} max={500} step={1} inputMode="numeric" value={draft.attended} onChange={(event) => setDraft((current) => ({ ...current, attended: event.target.value }))} />
            </Field>
            <Field label="Classes missed so far" htmlFor="att-missed">
              <Input id="att-missed" type="number" min={0} max={500} step={1} inputMode="numeric" value={draft.missed} onChange={(event) => setDraft((current) => ({ ...current, missed: event.target.value }))} />
            </Field>
          </div>
          <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            Excused absences still count as missed classes in the attendance percentage. If your school handles excused absences differently, keep your own note in the syllabus and check the official record.
          </p>
        </div>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title={`Remove “${deleteTarget?.name ?? "class"}”?`} confirmLabel="Remove class">
        <p>Its attendance counts will be removed. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}
