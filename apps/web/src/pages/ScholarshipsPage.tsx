import { useMemo, useState } from "react";
import { Award, Check, ExternalLink, Plus, Trash2, Pencil, X } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import { dateKeyLocal, dateKeyToDay, scholarshipDeadline } from "../lib/collegeTools";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, ProgressBar, Select, Tabs, Textarea } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatDate, uid } from "../lib/utils";

type ScholarshipStatus = "saved" | "drafting" | "submitted" | "awarded" | "rejected" | "missed";
type Requirement = { id: string; label: string; done: boolean };
type Scholarship = {
  id: string;
  name: string;
  provider: string;
  amount: number | null;
  deadline: string;
  url: string;
  status: ScholarshipStatus;
  requirements: Requirement[];
  notes: string;
  createdAt: string;
};
type ScholarshipState = { scholarships: Scholarship[] };
type ScholarshipFilter = "all" | "active" | "submitted" | "closed";

const STATUS_OPTIONS: { value: ScholarshipStatus; label: string }[] = [
  { value: "saved", label: "Saved" },
  { value: "drafting", label: "Drafting" },
  { value: "submitted", label: "Submitted" },
  { value: "awarded", label: "Awarded" },
  { value: "rejected", label: "Not selected" },
  { value: "missed", label: "Missed deadline" },
];
const STATUS_VALUES = STATUS_OPTIONS.map((item) => item.value);
const CLOSED_STATUSES: ScholarshipStatus[] = ["awarded", "rejected", "missed"];

function defaultRequirements(): Requirement[] {
  return [
    { id: uid("req"), label: "Check eligibility and rules", done: false },
    { id: uid("req"), label: "Ask for a recommendation letter", done: false },
    { id: uid("req"), label: "Write and proofread the essay", done: false },
    { id: uid("req"), label: "Gather transcript or proof of enrollment", done: false },
    { id: uid("req"), label: "Submit the application", done: false },
  ];
}

function initialState(): ScholarshipState {
  return { scholarships: [] };
}

function normalizeScholarshipState(raw: unknown): ScholarshipState {
  if (!raw || typeof raw !== "object") return initialState();
  const value = raw as { scholarships?: unknown };
  const scholarships: Scholarship[] = Array.isArray(value.scholarships)
    ? value.scholarships
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
          const requirements: Requirement[] = Array.isArray(item.requirements)
            ? item.requirements
                .filter((req): req is Record<string, unknown> => Boolean(req && typeof req === "object"))
                .map((req) => ({
                  id: String(req.id ?? uid("req")),
                  label: String(req.label ?? "").trim().slice(0, 120),
                  done: Boolean(req.done),
                }))
                .filter((req) => req.label.length > 0)
                .slice(0, 20)
            : [];
          const rawAmount = item.amount;
          const amount = rawAmount === null || rawAmount === undefined || rawAmount === "" ? null : Math.min(1_000_000, Math.max(0, Number(rawAmount) || 0));
          return {
            id: String(item.id ?? uid("sch")),
            name: String(item.name ?? "").trim().slice(0, 120),
            provider: String(item.provider ?? "").trim().slice(0, 100),
            amount,
            deadline: typeof item.deadline === "string" && dateKeyToDay(item.deadline) !== null ? item.deadline : "",
            url: typeof item.url === "string" && /^https?:\/\//i.test(item.url.trim()) ? item.url.trim().slice(0, 500) : "",
            status: (STATUS_VALUES.includes(item.status as ScholarshipStatus) ? item.status : "saved") as ScholarshipStatus,
            requirements,
            notes: String(item.notes ?? "").slice(0, 1600),
            createdAt: String(item.createdAt ?? new Date().toISOString()),
          };
        })
        .filter((item) => item.name.length > 0)
        .slice(0, 100)
    : [];
  return { scholarships };
}

function money(value: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
}

function emptyDraft() {
  return { name: "", provider: "", amount: "", deadline: "", url: "", status: "saved" as ScholarshipStatus, notes: "" };
}

export default function ScholarshipsPage() {
  useDocumentTitle("Scholarships");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("scholarships", normalizeScholarshipState, initialState);
  const [filter, setFilter] = useState<ScholarshipFilter>("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Scholarship | null>(null);
  const [draft, setDraft] = useState(emptyDraft());
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Scholarship | null>(null);

  const todayKey = dateKeyLocal();

  const stats = useMemo(() => {
    let pending = 0;
    let won = 0;
    let active = 0;
    let dueSoon = 0;
    for (const item of state.scholarships) {
      const amount = item.amount ?? 0;
      if (item.status === "awarded") won += amount;
      else if (item.status !== "rejected" && item.status !== "missed") pending += amount;
      if (item.status === "saved" || item.status === "drafting") {
        active += 1;
        const when = scholarshipDeadline(item.deadline, todayKey);
        if (when.daysLeft !== null && when.daysLeft >= 0 && when.daysLeft <= 14) dueSoon += 1;
      }
      if (item.status === "submitted") active += 1;
    }
    return { pending, won, active, dueSoon };
  }, [state.scholarships, todayKey]);

  const sorted = useMemo(() => {
    const rank = (item: Scholarship): number => {
      if (!CLOSED_STATUSES.includes(item.status) && item.status !== "submitted") return 0;
      if (item.status === "submitted") return 1;
      return 2;
    };
    return [...state.scholarships].sort((a, b) => {
      const order = rank(a) - rank(b);
      if (order !== 0) return order;
      if (a.deadline && b.deadline) return a.deadline.localeCompare(b.deadline);
      if (a.deadline) return -1;
      if (b.deadline) return 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [state.scholarships]);

  const visible = useMemo(() => {
    if (filter === "all") return sorted;
    if (filter === "active") return sorted.filter((item) => item.status === "saved" || item.status === "drafting");
    if (filter === "submitted") return sorted.filter((item) => item.status === "submitted");
    return sorted.filter((item) => CLOSED_STATUSES.includes(item.status));
  }, [sorted, filter]);

  const openAdd = () => {
    setEditing(null);
    setDraft(emptyDraft());
    setFormError("");
    setModalOpen(true);
  };

  const openEdit = (item: Scholarship) => {
    setEditing(item);
    setDraft({
      name: item.name, provider: item.provider, amount: item.amount === null ? "" : String(item.amount),
      deadline: item.deadline, url: item.url, status: item.status, notes: item.notes,
    });
    setFormError("");
    setModalOpen(true);
  };

  const saveScholarship = () => {
    const name = draft.name.trim();
    if (name.length < 2) { setFormError("Add the scholarship name."); return; }
    if (name.length > 120) { setFormError("Keep the name under 120 characters."); return; }
    let amount: number | null = null;
    if (draft.amount.trim() !== "") {
      const parsed = Number(draft.amount);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) { setFormError("Award amount must be between 0 and 1,000,000, or blank if unknown."); return; }
      amount = Math.round(parsed);
    }
    if (draft.deadline && dateKeyToDay(draft.deadline) === null) { setFormError("Choose a valid deadline, or leave it blank."); return; }
    const url = draft.url.trim();
    if (url && (!/^https?:\/\//i.test(url) || url.length > 500)) { setFormError("The link must start with http:// or https:// and be under 500 characters."); return; }
    if (editing) {
      update((current) => ({
        scholarships: current.scholarships.map((item) => item.id === editing.id
          ? { ...item, name, provider: draft.provider.trim().slice(0, 100), amount, deadline: draft.deadline, url, status: draft.status, notes: draft.notes.slice(0, 1600) }
          : item),
      }));
      toast("Scholarship updated.", "success");
    } else {
      if (state.scholarships.length >= 100) { setFormError("You have 100 scholarships saved. Remove one before adding another."); return; }
      const created: Scholarship = {
        id: uid("sch"), name, provider: draft.provider.trim().slice(0, 100), amount, deadline: draft.deadline,
        url, status: draft.status, requirements: defaultRequirements(), notes: draft.notes.slice(0, 1600), createdAt: new Date().toISOString(),
      };
      update((current) => ({ scholarships: [...current.scholarships, created] }));
      toast("Scholarship added with a starter checklist.", "success");
    }
    setModalOpen(false);
  };

  const updateScholarship = (id: string, updater: (item: Scholarship) => Scholarship) => {
    update((current) => ({ scholarships: current.scholarships.map((item) => (item.id === id ? updater(item) : item)) }));
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    update((current) => ({ scholarships: current.scholarships.filter((item) => item.id !== deleteTarget.id) }));
    toast("Scholarship removed.", "info");
    setDeleteTarget(null);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Money" title="Scholarships." />
        <LoadingState rows={3} label="Loading your scholarships" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Money" title="Scholarships." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  const tabs: { id: ScholarshipFilter; label: string; count?: number }[] = [
    { id: "all", label: "All", count: state.scholarships.length },
    { id: "active", label: "In progress", count: state.scholarships.filter((item) => item.status === "saved" || item.status === "drafting").length },
    { id: "submitted", label: "Submitted", count: state.scholarships.filter((item) => item.status === "submitted").length },
    { id: "closed", label: "Closed", count: state.scholarships.filter((item) => CLOSED_STATUSES.includes(item.status)).length },
  ];

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Money"
        title="Scholarships."
        description="Track scholarships, deadlines, essays, and recommendation letters in one place. Add each one once, then check the next small step so you do not miss a deadline."
        actions={
          <>
            <SaveStatus saving={saving} error={saveError} />
            <Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add scholarship</Button>
          </>
        }
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <InlineNotice tone="mock" className="mb-5">
        <strong className="font-semibold">Check the official page.</strong> Real scholarships do not charge an application fee. Verify every deadline, eligibility rule, and essay prompt with the provider before you pay or send anything.
      </InlineNotice>

      {state.scholarships.length === 0 ? (
        <EmptyState
          icon={<Award className="h-6 w-6" />}
          title="No scholarships tracked yet"
          description="Start with your school's scholarship portal, your department, and local community awards. Add one here with its deadline and checklist."
          action={<Button icon={<Plus className="h-4 w-4" />} onClick={openAdd}>Add your first scholarship</Button>}
        />
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-4">
              <p className="section-label !text-[10px]">Potential awards</p>
              <p className="mt-1 font-display text-3xl leading-none text-ink sm:text-4xl">{money(stats.pending)}</p>
              <p className="mt-1 text-[11px] text-muted">Not won yet</p>
            </Card>
            <Card className="p-4">
              <p className="section-label !text-[10px]">Won</p>
              <p className="mt-1 font-display text-3xl leading-none text-ink sm:text-4xl">{money(stats.won)}</p>
              <p className="mt-1 text-[11px] text-muted">Awarded total</p>
            </Card>
            <Card className="p-4">
              <p className="section-label !text-[10px]">Active</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{stats.active}</p>
              <p className="mt-1 text-[11px] text-muted">Saved, drafting, sent</p>
            </Card>
            <Card className={cn("p-4", stats.dueSoon > 0 && "border-coral/40 bg-coral/[0.04]")}>
              <p className="section-label !text-[10px]">Due in 14 days</p>
              <p className="mt-1 font-display text-4xl leading-none text-ink">{stats.dueSoon}</p>
              <p className="mt-1 text-[11px] text-muted">Still to send</p>
            </Card>
          </div>

          <div className="mb-4">
            <Tabs items={tabs} value={filter} onChange={(next) => setFilter(next as ScholarshipFilter)} ariaLabel="Filter scholarships" />
          </div>

          {visible.length === 0 ? (
            <EmptyState
              icon={<Award className="h-6 w-6" />}
              title="Nothing in this view"
              description="Try another filter, or add a new scholarship to track."
              action={<Button variant="secondary" onClick={() => setFilter("all")}>Show all</Button>}
            />
          ) : (
            <div className="space-y-4">
              {visible.map((item) => (
                <ScholarshipCard
                  key={item.id}
                  item={item}
                  todayKey={todayKey}
                  onEdit={() => openEdit(item)}
                  onDelete={() => setDeleteTarget(item)}
                  onUpdate={(updater) => updateScholarship(item.id, updater)}
                />
              ))}
            </div>
          )}

          <p className="mt-5 text-[11px] leading-relaxed text-muted">
            Blue Book stores only what you type here. It does not submit applications or check provider sites. Always keep your own copy of submitted essays and confirmation emails.
          </p>
        </>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit scholarship" : "Add a scholarship"}
        description={editing ? "Update the details. Your checklist stays as it is." : "Add the basics now. Blue Book starts a five-step checklist so you can track essays and letters."}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button icon={<Check className="h-4 w-4" />} onClick={saveScholarship}>{editing ? "Save scholarship" : "Add scholarship"}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Scholarship name" htmlFor="sch-name" className="sm:col-span-2">
              <Input id="sch-name" value={draft.name} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setFormError(""); }} placeholder="e.g. Women in STEM Merit Award" maxLength={120} data-autofocus />
            </Field>
            <Field label="Provider or organization" htmlFor="sch-provider" optional>
              <Input id="sch-provider" value={draft.provider} onChange={(event) => setDraft((current) => ({ ...current, provider: event.target.value }))} placeholder="e.g. State University Foundation" maxLength={100} />
            </Field>
            <Field label="Award amount (USD)" htmlFor="sch-amount" optional>
              <Input id="sch-amount" type="number" min={0} step={1} inputMode="decimal" value={draft.amount} onChange={(event) => { setDraft((current) => ({ ...current, amount: event.target.value })); setFormError(""); }} placeholder="e.g. 2500" />
            </Field>
            <Field label="Deadline" htmlFor="sch-deadline" optional>
              <Input id="sch-deadline" type="date" value={draft.deadline} onChange={(event) => { setDraft((current) => ({ ...current, deadline: event.target.value })); setFormError(""); }} />
            </Field>
            <Field label="Status" htmlFor="sch-status">
              <Select id="sch-status" value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value as ScholarshipStatus }))}>
                {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="Official link" htmlFor="sch-url" optional className="sm:col-span-2">
              <Input id="sch-url" type="url" value={draft.url} onChange={(event) => { setDraft((current) => ({ ...current, url: event.target.value })); setFormError(""); }} placeholder="https://…" maxLength={500} />
            </Field>
          </div>
          <Field label="Notes" htmlFor="sch-notes" optional>
            <Textarea id="sch-notes" value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="Essay prompt, word limit, contact person, login details to remember…" maxLength={1600} />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title={`Remove “${deleteTarget?.name ?? "scholarship"}”?`} confirmLabel="Remove scholarship">
        <p>Its checklist and notes will be removed. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}

function ScholarshipCard({
  item, todayKey, onEdit, onDelete, onUpdate,
}: {
  item: Scholarship;
  todayKey: string;
  onEdit: () => void;
  onDelete: () => void;
  onUpdate: (updater: (item: Scholarship) => Scholarship) => void;
}) {
  const { toast } = useApp();
  const [newRequirement, setNewRequirement] = useState("");
  const [reqError, setReqError] = useState("");
  const when = scholarshipDeadline(item.deadline, todayKey);
  const doneCount = item.requirements.filter((req) => req.done).length;
  const progress = item.requirements.length > 0 ? (doneCount / item.requirements.length) * 100 : 0;
  const isClosed = CLOSED_STATUSES.includes(item.status);
  const needsDeadlineAttention = !isClosed && when.passed && item.status !== "submitted";

  const toggleRequirement = (reqId: string) => {
    onUpdate((current) => ({ ...current, requirements: current.requirements.map((req) => (req.id === reqId ? { ...req, done: !req.done } : req)) }));
  };

  const addRequirement = () => {
    const label = newRequirement.trim();
    if (label.length < 2) { setReqError("Add a checklist item with at least 2 characters."); return; }
    if (label.length > 120) { setReqError("Keep the item under 120 characters."); return; }
    if (item.requirements.length >= 20) { setReqError("You have 20 checklist items. Remove one first."); return; }
    onUpdate((current) => ({ ...current, requirements: [...current.requirements, { id: uid("req"), label, done: false }] }));
    setNewRequirement("");
    setReqError("");
  };

  const removeRequirement = (reqId: string) => {
    onUpdate((current) => ({ ...current, requirements: current.requirements.filter((req) => req.id !== reqId) }));
  };

  const setStatus = (status: ScholarshipStatus) => {
    onUpdate((current) => ({ ...current, status }));
    if (status === "awarded") toast("Congratulations! Award added to your total.", "success");
  };

  return (
    <Card className={cn("overflow-hidden", needsDeadlineAttention && "border-coral/45", isClosed && item.status !== "awarded" && "opacity-85")}>
      <div className="flex flex-col gap-4 border-b border-line px-4 py-4 sm:px-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">{item.name}</h2>
            {item.amount !== null && <Pill tone="lemon">{money(item.amount)}</Pill>}
            {item.status === "awarded" && <Pill tone="success">Awarded</Pill>}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted">
            {item.provider && <span>{item.provider}</span>}
            {item.provider && item.deadline && <span>·</span>}
            {item.deadline && <span className="inline-flex items-center gap-1"><Award className="h-3.5 w-3.5" aria-hidden="true" /> Due {formatDate(`${item.deadline}T12:00:00`, { weekday: "short" })}</span>}
            {!item.deadline && <span>No deadline set</span>}
            {item.deadline && !isClosed && (
              <>
                <span>·</span>
                <span className={cn("font-semibold", when.urgent ? "text-coral" : when.passed ? "text-danger" : "text-muted")}>{when.label}</span>
              </>
            )}
            {item.url && (
              <>
                <span>·</span>
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1 text-xs">Official page <ExternalLink className="h-3 w-3" aria-hidden="true" /></a>
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <label htmlFor={`sch-status-${item.id}`} className="sr-only">Status for {item.name}</label>
          <Select id={`sch-status-${item.id}`} value={item.status} onChange={(event) => setStatus(event.target.value as ScholarshipStatus)} className="!w-auto !py-2 !text-xs">
            {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
          <button type="button" className="btn-icon h-9 w-9" aria-label={`Edit ${item.name}`} title="Edit details" onClick={onEdit}><Pencil className="h-3.5 w-3.5" /></button>
          <button type="button" className="btn-icon h-9 w-9 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${item.name}`} title="Remove scholarship" onClick={onDelete}><Trash2 className="h-3.5 w-3.5" /></button>
        </div>
      </div>

      <div className="grid gap-5 px-4 py-4 sm:px-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-ink">Application checklist</h3>
            <span className="text-[11px] font-semibold text-muted">{doneCount} of {item.requirements.length} done</span>
          </div>
          <ProgressBar value={progress} tone={progress >= 100 ? "success" : "primary"} label={`${doneCount} of ${item.requirements.length} checklist items done`} />
          {item.requirements.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-line bg-paper/40 px-3.5 py-3 text-xs text-muted">No checklist items yet. Add the first step below.</p>
          ) : (
            <ul className="mt-3 space-y-1.5">
              {item.requirements.map((req) => (
                <li key={req.id} className="flex items-start gap-2.5 rounded-xl px-2 py-1.5 transition hover:bg-paper/60">
                  <button
                    type="button"
                    aria-pressed={req.done}
                    aria-label={req.done ? `Mark ${req.label} as not done` : `Mark ${req.label} as done`}
                    onClick={() => toggleRequirement(req.id)}
                    className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition", req.done ? "border-success bg-success text-white" : "border-line bg-surface text-transparent hover:border-primary")}
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <span className={cn("min-w-0 flex-1 text-sm leading-snug text-ink", req.done && "text-muted line-through")}>{req.label}</span>
                  <button type="button" className="btn-icon h-6 w-6 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove checklist item ${req.label}`} title="Remove item" onClick={() => removeRequirement(req.id)}>
                    <X className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex gap-2">
            <label htmlFor={`new-req-${item.id}`} className="sr-only">Add a checklist item</label>
            <Input
              id={`new-req-${item.id}`}
              value={newRequirement}
              onChange={(event) => { setNewRequirement(event.target.value); setReqError(""); }}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addRequirement(); } }}
              placeholder="Add a step, e.g. ask Ms. Lee for a letter…"
              maxLength={120}
              className="h-9 text-xs"
            />
            <Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={addRequirement}>Add</Button>
          </div>
          {reqError && <p className="mt-1.5 text-xs font-medium text-danger" role="alert">{reqError}</p>}
        </div>

        <div className="lg:col-span-5">
          {needsDeadlineAttention && (
            <InlineNotice tone="warning" className="mb-3">The deadline has passed. Check the official page in case it was extended, or set the status to “Missed deadline”.</InlineNotice>
          )}
          {item.notes ? (
            <div className="rounded-2xl border border-line bg-paper/40 p-3.5">
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Notes</p>
              <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-ink">{item.notes}</p>
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-line bg-paper/40 px-3.5 py-4 text-xs leading-relaxed text-muted">No notes yet. Add the essay prompt, word limit, or contact person when you edit this scholarship.</p>
          )}
        </div>
      </div>
    </Card>
  );
}
