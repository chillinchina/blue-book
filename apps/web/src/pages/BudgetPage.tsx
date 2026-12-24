import { useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useDocumentTitle } from "../lib/hooks";
import { useModuleState } from "../lib/useModuleState";
import {
  BUDGET_CATEGORIES, budgetSummary, dateKeyLocal, daysInMonth, monthKey, monthLabel, shiftMonth,
  type BudgetTransaction,
} from "../lib/collegeTools";
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState, Modal, PageHeader, Pill, ProgressBar, Select } from "../components/ui";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import { cn, formatDate, uid } from "../lib/utils";

type BudgetState = {
  monthlyIncome: number;
  savingsGoal: number;
  categoryLimits: Record<string, number>;
  transactions: BudgetTransaction[];
};

function initialState(): BudgetState {
  return { monthlyIncome: 0, savingsGoal: 0, categoryLimits: {}, transactions: [] };
}

function normalizeBudgetState(raw: unknown): BudgetState {
  if (!raw || typeof raw !== "object") return initialState();
  const value = raw as { monthlyIncome?: unknown; savingsGoal?: unknown; categoryLimits?: unknown; transactions?: unknown };
  const limits: Record<string, number> = {};
  if (value.categoryLimits && typeof value.categoryLimits === "object") {
    for (const [name, amount] of Object.entries(value.categoryLimits as Record<string, unknown>)) {
      const parsed = Number(amount);
      if (name.trim() && Number.isFinite(parsed) && parsed > 0) limits[name.trim().slice(0, 60)] = Math.min(1_000_000, parsed);
    }
  }
  const transactions: BudgetTransaction[] = Array.isArray(value.transactions)
    ? value.transactions
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          id: String(item.id ?? uid("tx")),
          amount: Math.min(1_000_000, Math.max(0, Number(item.amount) || 0)),
          category: String(item.category ?? "Other").trim().slice(0, 60) || "Other",
          note: String(item.note ?? "").trim().slice(0, 160),
          date: typeof item.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? item.date : dateKeyLocal(),
        }))
        .filter((item) => item.amount > 0)
        .slice(0, 1000)
    : [];
  return {
    monthlyIncome: Math.min(10_000_000, Math.max(0, Number(value.monthlyIncome) || 0)),
    savingsGoal: Math.min(10_000_000, Math.max(0, Number(value.savingsGoal) || 0)),
    categoryLimits: limits,
    transactions,
  };
}

function money(value: number, digits?: number): string {
  const abs = Math.abs(value);
  const fractionDigits = digits ?? (Math.abs(abs - Math.round(abs)) > 0.004 ? 2 : 0);
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits }).format(value);
}

function emptyExpense(month: string, todayKey: string) {
  return {
    amount: "",
    category: "Food & groceries" as string,
    date: month === todayKey.slice(0, 7) ? todayKey : `${month}-01`,
    note: "",
  };
}

export default function BudgetPage() {
  useDocumentTitle("College budget");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("budget", normalizeBudgetState, initialState);
  const currentMonth = monthKey();
  const todayKey = dateKeyLocal();
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [planOpen, setPlanOpen] = useState(false);
  const [planDraft, setPlanDraft] = useState({ income: "", savings: "", limits: {} as Record<string, string> });
  const [planError, setPlanError] = useState("");
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [editing, setEditing] = useState<BudgetTransaction | null>(null);
  const [expenseDraft, setExpenseDraft] = useState(() => emptyExpense(currentMonth, todayKey));
  const [expenseError, setExpenseError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<BudgetTransaction | null>(null);

  const summary = useMemo(
    () => budgetSummary({ transactions: state.transactions, month: selectedMonth, income: state.monthlyIncome, savingsGoal: state.savingsGoal, categoryLimits: state.categoryLimits }),
    [state, selectedMonth],
  );

  const categoryOptions = useMemo(() => {
    const extra = state.transactions.map((tx) => tx.category).filter((name) => !(BUDGET_CATEGORIES as readonly string[]).includes(name));
    return Array.from(new Set<string>([...BUDGET_CATEGORIES, ...extra]));
  }, [state.transactions]);
  const isCurrentOrFuture = selectedMonth >= currentMonth;

  const openPlan = () => {
    setPlanDraft({
      income: state.monthlyIncome ? String(state.monthlyIncome) : "",
      savings: state.savingsGoal ? String(state.savingsGoal) : "",
      limits: Object.fromEntries([...BUDGET_CATEGORIES, ...Object.keys(state.categoryLimits)].map((name) => [name, state.categoryLimits[name] ? String(state.categoryLimits[name]) : ""])),
    });
    setPlanError("");
    setPlanOpen(true);
  };

  const savePlan = () => {
    const income = planDraft.income.trim() === "" ? 0 : Number(planDraft.income);
    const savings = planDraft.savings.trim() === "" ? 0 : Number(planDraft.savings);
    if (!Number.isFinite(income) || income < 0 || income > 10_000_000) { setPlanError("Monthly income must be 0 or more."); return; }
    if (!Number.isFinite(savings) || savings < 0 || savings > 10_000_000) { setPlanError("Savings goal must be 0 or more."); return; }
    const limits: Record<string, number> = {};
    for (const [name, raw] of Object.entries(planDraft.limits)) {
      if (raw.trim() === "") continue;
      const amount = Number(raw);
      if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) { setPlanError(`Limit for ${name} must be between 0 and 1,000,000, or blank.`); return; }
      if (amount > 0) limits[name] = amount;
    }
    update((current) => ({ monthlyIncome: income, savingsGoal: savings, categoryLimits: limits, transactions: current.transactions }));
    setPlanOpen(false);
    toast("Monthly plan saved.", "success");
  };

  const openAddExpense = () => {
    setEditing(null);
    setExpenseDraft(emptyExpense(selectedMonth, todayKey));
    setExpenseError("");
    setExpenseOpen(true);
  };

  const openEditExpense = (tx: BudgetTransaction) => {
    setEditing(tx);
    setExpenseDraft({ amount: String(tx.amount), category: tx.category, date: tx.date, note: tx.note });
    setExpenseError("");
    setExpenseOpen(true);
  };

  const saveExpense = () => {
    const amount = Number(expenseDraft.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) { setExpenseError("Enter an amount greater than 0 and up to 1,000,000."); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDraft.date)) { setExpenseError("Choose a valid date."); return; }
    if (!expenseDraft.category.trim()) { setExpenseError("Choose a category."); return; }
    const rounded = Math.round(amount * 100) / 100;
    if (editing) {
      update((current) => ({ ...current, transactions: current.transactions.map((tx) => (tx.id === editing.id ? { ...tx, amount: rounded, category: expenseDraft.category, date: expenseDraft.date, note: expenseDraft.note.trim().slice(0, 160) } : tx)) }));
      toast("Expense updated.", "success");
    } else {
      if (state.transactions.length >= 1000) { setExpenseError("You have 1,000 expenses saved. Remove some before adding another."); return; }
      const tx: BudgetTransaction = { id: uid("tx"), amount: rounded, category: expenseDraft.category, date: expenseDraft.date, note: expenseDraft.note.trim().slice(0, 160) };
      update((current) => ({ ...current, transactions: [...current.transactions, tx] }));
      toast("Expense added.", "success");
    }
    const txMonth = expenseDraft.date.slice(0, 7);
    if (txMonth !== selectedMonth) setSelectedMonth(txMonth);
    setExpenseOpen(false);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    update((current) => ({ ...current, transactions: current.transactions.filter((tx) => tx.id !== deleteTarget.id) }));
    toast("Expense removed.", "info");
    setDeleteTarget(null);
  };

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Money" title="College budget." />
        <LoadingState rows={3} label="Loading your budget" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Money" title="College budget." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  const hasAnyPlan = state.monthlyIncome > 0 || state.savingsGoal > 0 || Object.keys(state.categoryLimits).length > 0;
  const monthDays = daysInMonth(selectedMonth);

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Money"
        title="College budget."
        description="A simple monthly plan for your income, savings goal, and everyday spending. See what is left, what is safe to spend each week, and where your money went. Amounts are in USD."
        actions={
          <>
            <SaveStatus saving={saving} error={saveError} />
            <Button variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={openPlan}>Edit plan</Button>
            <Button icon={<Plus className="h-4 w-4" />} onClick={openAddExpense}>Add expense</Button>
          </>
        }
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" className="btn-icon h-10 w-10" aria-label="Previous month" onClick={() => setSelectedMonth((value) => shiftMonth(value, -1))}><ChevronLeft className="h-4 w-4" /></button>
          <h2 className="min-w-[170px] text-center text-lg font-bold text-ink sm:min-w-[200px]">{monthLabel(selectedMonth)}</h2>
          <button type="button" className="btn-icon h-10 w-10" aria-label="Next month" onClick={() => setSelectedMonth((value) => shiftMonth(value, 1))}><ChevronRight className="h-4 w-4" /></button>
          {selectedMonth !== currentMonth && (
            <Button size="sm" variant="ghost" onClick={() => setSelectedMonth(currentMonth)}>This month</Button>
          )}
        </div>
        <p className="text-xs text-muted">{summary.transactions.length} expense{summary.transactions.length === 1 ? "" : "s"} in {monthLabel(selectedMonth)}</p>
      </div>

      {!hasAnyPlan && (
        <InlineNotice tone="info" className="mb-4" action={<Button size="sm" variant="secondary" onClick={openPlan}>Set up plan</Button>}>
          Start by adding your monthly income and a small savings goal. Then add expenses as you go. No bank login is needed.
        </InlineNotice>
      )}

      <div className="mb-5 grid gap-4 lg:grid-cols-12">
        <section className="card-ink p-5 sm:p-6 lg:col-span-5" aria-labelledby="budget-left-title">
          <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full border-[22px] border-[#ffe45c]/90" aria-hidden="true" />
          <div className="relative z-10">
            <div className="flex items-center justify-between gap-2">
              <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]"><Wallet className="h-3.5 w-3.5" aria-hidden="true" /> Left after savings</p>
              <Pill tone="lemon" className="!bg-white/10 !text-[#ffe45c]">{monthLabel(selectedMonth)}</Pill>
            </div>
            <p id="budget-left-title" className={cn("mt-3 font-display text-6xl leading-none", summary.afterSavings < 0 ? "text-[#ffb4a2]" : "text-white")}>{money(summary.afterSavings)}</p>
            <p className="mt-2 text-xs leading-relaxed text-white/60">
              {summary.income <= 0
                ? "Add your monthly income in Edit plan to see what is left."
                : summary.afterSavings < 0
                  ? "Spending plus your savings goal is more than your income this month. Pick one category to trim or lower the savings goal."
                  : summary.savingsGoal > 0
                    ? "This is what is left after spending and setting aside your savings goal."
                    : "This is what is left after spending this month."}
            </p>
            <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-white/10 pt-4 text-xs sm:grid-cols-3">
              <div><dt className="text-white/50">Money in</dt><dd className="mt-1 text-base font-bold text-white">{money(summary.income)}</dd></div>
              <div><dt className="text-white/50">Spent</dt><dd className="mt-1 text-base font-bold text-white">{money(summary.spent)}</dd></div>
              <div><dt className="text-white/50">Savings goal</dt><dd className="mt-1 text-base font-bold text-white">{money(summary.savingsGoal)}</dd></div>
            </dl>
          </div>
          <div className="relative z-10 mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/45">Safe to spend per week</p>
              <p className="mt-0.5 font-display text-3xl leading-none text-white">{summary.safePerWeek === null ? "—" : money(Math.max(0, summary.safePerWeek))}</p>
              {summary.safePerWeek !== null && summary.safePerWeek < 0 && <p className="mt-1 text-[11px] text-[#ffb4a2]">You are over plan by {money(Math.abs(summary.afterSavings))}.</p>}
            </div>
            <p className="text-right text-[11px] text-white/50">{isCurrentOrFuture ? `About ${summary.weeksLeft} week${summary.weeksLeft === 1 ? "" : "s"} left in view` : "Past month"}</p>
          </div>
        </section>

        <Card className="p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="section-label">Spending by category</p>
              <h2 className="mt-1 text-[15px] font-bold text-ink">{monthLabel(selectedMonth)}</h2>
            </div>
            <span className="rounded-full border border-line bg-paper px-2.5 py-1 text-[10px] font-semibold text-muted">{money(summary.spent)} spent</span>
          </div>
          {summary.categories.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-7 text-center">
              <p className="text-sm font-semibold text-ink">No spending logged for this month</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Add an expense when you buy food, pay a bill, or grab coffee. Small ones add up fast.</p>
              <Button className="mt-3" size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={openAddExpense}>Add expense</Button>
            </div>
          ) : (
            <>
              {summary.overBudgetCategories.length > 0 && (
                <InlineNotice tone="warning" className="mt-3">
                  Over your limit in {summary.overBudgetCategories.join(", ")}. One small swap or a cheaper option can bring it back.
                </InlineNotice>
              )}
              <ul className="mt-4 space-y-3">
                {summary.categories.map((category) => {
                  const limit = category.limit;
                  const over = limit > 0 && category.spent > limit;
                  const value = limit > 0 ? Math.min(100, (category.spent / limit) * 100) : category.share * 100;
                  return (
                    <li key={category.name}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate font-semibold text-ink">{category.name}</span>
                        <span className={cn("shrink-0 tabular-nums", over ? "font-bold text-danger" : "text-muted")}>
                          {money(category.spent)}{limit > 0 ? ` of ${money(limit)}` : ` · ${Math.round(category.share * 100)}%`}
                        </span>
                      </div>
                      <ProgressBar value={limit > 0 ? value : category.share * 100} tone={over ? "danger" : limit > 0 ? "primary" : "lemon"} label={`${category.name}: ${money(category.spent)}${limit > 0 ? ` of ${money(limit)} limit` : ""}`} />
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
          <div>
            <h2 className="text-[15px] font-bold text-ink">Expenses · {monthLabel(selectedMonth)}</h2>
            <p className="mt-0.5 text-xs text-muted">Newest first. Edit an amount if a receipt changes.</p>
          </div>
          <Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={openAddExpense}>Add expense</Button>
        </div>
        {summary.transactions.length === 0 ? (
          <EmptyState
            className="!border-0 !shadow-none"
            icon={<Wallet className="h-6 w-6" />}
            title="No expenses yet"
            description="Add your first expense for this month. Food and groceries are a good place to start."
            action={<Button icon={<Plus className="h-4 w-4" />} onClick={openAddExpense}>Add expense</Button>}
          />
        ) : (
          <ul className="divide-y divide-line/70">
            {summary.transactions.map((tx) => (
              <li key={tx.id} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-sm font-bold text-primary" aria-hidden="true">{(tx.category.match(/[a-z]/i)?.[0] ?? "$").toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">{tx.note || tx.category}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                    <span>{tx.category}</span>
                    <span>· {formatDate(`${tx.date}T12:00:00`, { weekday: "short" })}</span>
                  </p>
                </div>
                <span className="shrink-0 text-sm font-bold tabular-nums text-ink">{money(tx.amount, 2)}</span>
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit expense ${tx.note || tx.category}`} title="Edit expense" onClick={() => openEditExpense(tx)}><Pencil className="h-3.5 w-3.5" /></button>
                  <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete expense ${tx.note || tx.category}`} title="Delete expense" onClick={() => setDeleteTarget(tx)}><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <p className="mt-4 text-[11px] leading-relaxed text-muted">
        This is a simple planning tool, not financial advice. It shows the math from the income and expenses you enter. Check your bank and school records for official numbers. The “safe to spend” amount divides what is left after savings by the number of weeks left ({monthDays} days in {monthLabel(selectedMonth)}).
      </p>

      {/* Plan modal */}
      <Modal
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        title="Monthly plan"
        description="Enter your usual monthly income and a savings goal. Category limits are optional. They only help you spot overspending."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPlanOpen(false)}>Cancel</Button>
            <Button icon={<Check className="h-4 w-4" />} onClick={savePlan}>Save plan</Button>
          </>
        }
      >
        <div className="space-y-4">
          {planError && <InlineNotice tone="danger">{planError}</InlineNotice>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Monthly income" htmlFor="budget-income" hint="After tax, aid, or help from home. A steady number works best.">
              <Input id="budget-income" type="number" min={0} step={1} inputMode="decimal" value={planDraft.income} onChange={(event) => { setPlanDraft((current) => ({ ...current, income: event.target.value })); setPlanError(""); }} placeholder="e.g. 1200" data-autofocus />
            </Field>
            <Field label="Savings goal this month" htmlFor="budget-savings" hint="Even $20 counts. Leave blank or 0 if money is tight.">
              <Input id="budget-savings" type="number" min={0} step={1} inputMode="decimal" value={planDraft.savings} onChange={(event) => { setPlanDraft((current) => ({ ...current, savings: event.target.value })); setPlanError(""); }} placeholder="e.g. 50" />
            </Field>
          </div>
          <div>
            <p className="label">Category limits <span className="font-normal text-faint">(optional)</span></p>
            <p className="mb-3 text-xs leading-relaxed text-muted">Leave a limit blank if you do not want a cap. Limits are per month.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {Object.keys(planDraft.limits).map((name) => (
                <div key={name} className="flex items-center gap-2">
                  <label htmlFor={`limit-${name}`} className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{name}</label>
                  <div className="w-28 shrink-0">
                    <Input
                      id={`limit-${name}`}
                      type="number"
                      min={0}
                      step={1}
                      inputMode="decimal"
                      value={planDraft.limits[name] ?? ""}
                      onChange={(event) => { setPlanDraft((current) => ({ ...current, limits: { ...current.limits, [name]: event.target.value } })); setPlanError(""); }}
                      placeholder="No limit"
                      className="!py-2 !text-xs"
                      aria-label={`${name} monthly limit`}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* Expense modal */}
      <Modal
        open={expenseOpen}
        onClose={() => setExpenseOpen(false)}
        title={editing ? "Edit expense" : "Add an expense"}
        description="Add one purchase at a time. Keep the note short so you can spot it later."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setExpenseOpen(false)}>Cancel</Button>
            <Button icon={<Check className="h-4 w-4" />} onClick={saveExpense}>{editing ? "Save expense" : "Add expense"}</Button>
          </>
        }
      >
        <div className="space-y-4">
          {expenseError && <InlineNotice tone="danger">{expenseError}</InlineNotice>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (USD)" htmlFor="expense-amount">
              <Input id="expense-amount" type="number" min={0.01} step={0.01} inputMode="decimal" value={expenseDraft.amount} onChange={(event) => { setExpenseDraft((current) => ({ ...current, amount: event.target.value })); setExpenseError(""); }} placeholder="e.g. 12.50" data-autofocus />
            </Field>
            <Field label="Category" htmlFor="expense-category">
              <Select id="expense-category" value={expenseDraft.category} onChange={(event) => setExpenseDraft((current) => ({ ...current, category: event.target.value }))}>
                {categoryOptions.map((name) => <option key={name} value={name}>{name}</option>)}
              </Select>
            </Field>
            <Field label="Date" htmlFor="expense-date">
              <Input id="expense-date" type="date" value={expenseDraft.date} onChange={(event) => { setExpenseDraft((current) => ({ ...current, date: event.target.value })); setExpenseError(""); }} />
            </Field>
            <Field label="Note" htmlFor="expense-note" optional>
              <Input id="expense-note" value={expenseDraft.note} onChange={(event) => setExpenseDraft((current) => ({ ...current, note: event.target.value }))} placeholder="e.g. Groceries at Trader Joe's" maxLength={160} />
            </Field>
          </div>
          <p className="text-[11px] leading-relaxed text-muted">If the date is in another month, Blue Book switches to that month after saving so you can see the expense.</p>
        </div>
      </Modal>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDelete} title="Delete this expense?" confirmLabel="Delete expense">
        <p>{deleteTarget ? `${money(deleteTarget.amount, 2)} · ${deleteTarget.note || deleteTarget.category} on ${formatDate(`${deleteTarget.date}T12:00:00`)} will be removed.` : ""} This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}
