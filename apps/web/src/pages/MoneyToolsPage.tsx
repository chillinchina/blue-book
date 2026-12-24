import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  BookOpen, Calculator, Copy, CreditCard, ExternalLink, FileText, GraduationCap, Landmark, Pencil, PiggyBank, Plane, Plus,
  Receipt, Repeat, Scale, Search, ShieldCheck, Tags, Trash2, TrendingUp, Wallet,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { useModuleState, type ModuleStateResult } from "../lib/useModuleState";
import {
  BUDGET_CATEGORIES, budgetSummary, dateKeyLocal, daysBetweenKeys, monthKey, monthLabel, type BudgetTransaction,
} from "../lib/collegeTools";
import {
  CREDIT_CARD_STEPS, TAX_CHECKLIST, TAX_FORMS, UNIT_OPTIONS, affordCheck, compareBookPrices, compareUnitPrices,
  emergencyFundPlan, habitCosts, parseReceiptText, rollRecurringDate, splitBill, subscriptionTotals, tripTotals, wordCount,
  type UnitPriceItem,
} from "../lib/moneyTools";
import { PhotoTextUpload } from "../components/PhotoTextUpload";
import { SaveErrorNotice, SaveStatus } from "../components/SaveStatus";
import {
  Button, Checkbox, ErrorState, Field, InlineNotice, Input, LoadingState, PageHeader, Pill, ProgressBar,
  SectionTitle, Select, Tabs, Textarea,
} from "../components/ui";
import { formatDate, uid } from "../lib/utils";

/* ================================ TYPES =============================== */

interface ReceiptRecord {
  id: string;
  merchant: string;
  amount: number;
  date: string;
  category: string;
  note: string;
  budgetAdded: boolean;
}
interface RoommateShare {
  id: string;
  name: string;
  weight: number;
}
interface Bill {
  id: string;
  name: string;
  total: number;
  people: RoommateShare[];
  paid: Record<string, boolean>;
}
interface BookPrice {
  id: string;
  store: string;
  price: number;
}
type SaleStatus = "none" | "listed" | "sold";
interface Book {
  id: string;
  title: string;
  isbn: string;
  prices: BookPrice[];
  asking: number;
  saleStatus: SaleStatus;
}
type SubscriptionCycle = "monthly" | "yearly";
type SubscriptionUsage = "often" | "sometimes" | "rarely";
interface SubscriptionRecord {
  id: string;
  name: string;
  cost: number;
  cycle: SubscriptionCycle;
  renewal: string;
  usage: SubscriptionUsage;
  cancelled: boolean;
}
interface TripItem {
  id: string;
  label: string;
  category: string;
  amount: number;
}
interface Trip {
  id: string;
  name: string;
  start: string;
  end: string;
  budget: number;
  items: TripItem[];
}
interface Essay {
  id: string;
  title: string;
  prompt: string;
  tags: string;
  text: string;
  updatedAt: string;
}
type ResaleStatus = "listed" | "pending" | "sold";
interface ResaleItem {
  id: string;
  name: string;
  asking: number;
  listedDate: string;
  platform: string;
  buyer: string;
  status: ResaleStatus;
}
interface Habit {
  id: string;
  name: string;
  cost: number;
  timesPerWeek: number;
}
interface AidReminder {
  id: string;
  label: string;
  date: string;
  done: boolean;
}
interface TaxNotes {
  employer: string;
  wages: string;
  withheld: string;
  notes: string;
  checklist: Record<string, boolean>;
}
interface BudgetData {
  monthlyIncome?: number;
  savingsGoal?: number;
  categoryLimits?: Record<string, number>;
  transactions?: Partial<BudgetTransaction>[];
}
interface MoneyToolsState {
  receipts: ReceiptRecord[];
  bills: Bill[];
  books: Book[];
  subscriptions: SubscriptionRecord[];
  trips: Trip[];
  essays: Essay[];
  emergencyFund: { target: number; saved: number; monthly: number };
  creditChecklist: Record<string, boolean>;
  creditNotes: string;
  unitPrices: UnitPriceItem[];
  resale: ResaleItem[];
  habits: Habit[];
  tax: TaxNotes;
  aidReminders: AidReminder[];
}

type Toast = (message: string, tone?: "default" | "success" | "danger" | "info") => void;
type Update = ModuleStateResult<MoneyToolsState>["update"];
type MoneyTab = "spending" | "bills" | "school" | "guides";

const TRIP_CATEGORIES = ["Travel", "Food", "Lodging", "Tickets", "Other"] as const;
const MAX_ITEMS = 300;

const DEFAULT_HABITS: Habit[] = [
  { id: "habit_coffee", name: "Coffee", cost: 4.5, timesPerWeek: 4 },
  { id: "habit_snacks", name: "Snacks", cost: 3, timesPerWeek: 3 },
  { id: "habit_rides", name: "Rides", cost: 8, timesPerWeek: 2 },
  { id: "habit_takeout", name: "Takeout", cost: 16, timesPerWeek: 1 },
];

function defaultAidReminders(): AidReminder[] {
  return [
    { id: "aid_fafsa", label: "FAFSA renewal", date: "", done: false },
    { id: "aid_state", label: "State aid deadline", date: "", done: false },
    { id: "aid_school", label: "School financial aid office documents", date: "", done: false },
    { id: "aid_scholarships", label: "Scholarship renewals", date: "", done: false },
  ];
}

function initialState(): MoneyToolsState {
  return {
    receipts: [],
    bills: [],
    books: [],
    subscriptions: [],
    trips: [],
    essays: [],
    emergencyFund: { target: 0, saved: 0, monthly: 0 },
    creditChecklist: {},
    creditNotes: "",
    unitPrices: [],
    resale: [],
    habits: DEFAULT_HABITS.map((habit) => ({ ...habit })),
    tax: { employer: "", wages: "", withheld: "", notes: "", checklist: {} },
    aidReminders: defaultAidReminders(),
  };
}

/* ------------------------------ Normalize ----------------------------- */

const asRecordList = (value: unknown, limit = MAX_ITEMS): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")).slice(0, limit)
    : [];
const asString = (value: unknown, max = 200): string => (typeof value === "string" ? value.slice(0, max) : "");
const asNumber = (value: unknown, min = 0, max = 10_000_000): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : 0;
};
const asDateKey = (value: unknown, fallback = ""): string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback;
const asId = (value: unknown, prefix: string, index: number): string =>
  asString(value, 80) || `${prefix}_${index}_${Math.random().toString(36).slice(2, 8)}`;
const asChecked = (value: unknown, ids: readonly { id: string }[]): Record<string, boolean> => {
  const out: Record<string, boolean> = {};
  if (!value || typeof value !== "object") return out;
  for (const step of ids) {
    if ((value as Record<string, unknown>)[step.id] === true) out[step.id] = true;
  }
  return out;
};

function normalizeMoneyToolsState(raw: unknown): MoneyToolsState {
  const base = initialState();
  if (!raw || typeof raw !== "object") return base;
  const value = raw as Record<string, unknown>;

  const receipts: ReceiptRecord[] = asRecordList(value.receipts)
    .map((item, index) => ({
      id: asId(item.id, "rcpt", index),
      merchant: asString(item.merchant, 100),
      amount: asNumber(item.amount, 0, 1_000_000),
      date: asDateKey(item.date, dateKeyLocal()),
      category: asString(item.category, 60).trim() || "Food & groceries",
      note: asString(item.note, 200),
      budgetAdded: item.budgetAdded === true,
    }))
    .filter((item) => item.amount > 0);

  const bills: Bill[] = asRecordList(value.bills)
    .map((item, index) => {
      const people = asRecordList(item.people, 20)
        .map((person, personIndex) => ({
          id: asId(person.id, "per", personIndex),
          name: asString(person.name, 60),
          weight: asNumber(person.weight, 0.01, 1000),
        }))
        .filter((person) => person.name.trim().length > 0);
      const rawPaid = item.paid && typeof item.paid === "object" ? (item.paid as Record<string, unknown>) : {};
      const paid: Record<string, boolean> = {};
      for (const person of people) if (rawPaid[person.id] === true) paid[person.id] = true;
      return {
        id: asId(item.id, "bill", index),
        name: asString(item.name, 80).trim() || "Bill",
        total: asNumber(item.total, 0, 1_000_000),
        people,
        paid,
      };
    })
    .filter((bill) => bill.total > 0 && bill.people.length > 0);

  const books: Book[] = asRecordList(value.books).map((item, index) => {
    const prices = asRecordList(item.prices, 20)
      .map((offer, offerIndex) => ({
        id: asId(offer.id, "price", offerIndex),
        store: asString(offer.store, 80),
        price: asNumber(offer.price, 0, 1_000_000),
      }))
      .filter((offer) => offer.store.trim().length > 0);
    const status: SaleStatus = item.saleStatus === "listed" || item.saleStatus === "sold" ? item.saleStatus : "none";
    return {
      id: asId(item.id, "book", index),
      title: asString(item.title, 160).trim() || "Untitled book",
      isbn: asString(item.isbn, 30),
      prices,
      asking: asNumber(item.asking, 0, 100_000),
      saleStatus: status,
    };
  });

  const subscriptions: SubscriptionRecord[] = asRecordList(value.subscriptions).map((item, index) => {
    const cycle: SubscriptionCycle = item.cycle === "yearly" ? "yearly" : "monthly";
    const usage: SubscriptionUsage = item.usage === "often" || item.usage === "rarely" ? item.usage : "sometimes";
    return {
      id: asId(item.id, "sub", index),
      name: asString(item.name, 80).trim() || "Subscription",
      cost: asNumber(item.cost, 0, 100_000),
      cycle,
      renewal: asDateKey(item.renewal, ""),
      usage,
      cancelled: item.cancelled === true,
    };
  });

  const trips: Trip[] = asRecordList(value.trips).map((item, index) => {
    const items: TripItem[] = asRecordList(item.items, 100)
      .map((entry, entryIndex) => ({
        id: asId(entry.id, "tripitem", entryIndex),
        label: asString(entry.label, 80).trim() || "Item",
        category: asString(entry.category, 40).trim() || "Other",
        amount: asNumber(entry.amount, 0, 1_000_000),
      }))
      .filter((entry) => entry.amount > 0);
    return {
      id: asId(item.id, "trip", index),
      name: asString(item.name, 100).trim() || "Trip",
      start: asDateKey(item.start, ""),
      end: asDateKey(item.end, ""),
      budget: asNumber(item.budget, 0, 10_000_000),
      items,
    };
  });

  const essays: Essay[] = asRecordList(value.essays)
    .map((item, index) => ({
      id: asId(item.id, "essay", index),
      title: asString(item.title, 120).trim() || "Untitled essay",
      prompt: asString(item.prompt, 1000),
      tags: asString(item.tags, 200),
      text: asString(item.text, 20_000),
      updatedAt: asString(item.updatedAt, 40) || new Date().toISOString(),
    }))
    .filter((essay) => essay.text.trim().length > 0 || essay.prompt.trim().length > 0);

  const fundRaw = value.emergencyFund && typeof value.emergencyFund === "object" ? (value.emergencyFund as Record<string, unknown>) : {};
  const emergencyFund = {
    target: asNumber(fundRaw.target, 0, 100_000_000),
    saved: asNumber(fundRaw.saved, 0, 100_000_000),
    monthly: asNumber(fundRaw.monthly, 0, 100_000_000),
  };

  const unitPrices: UnitPriceItem[] = asRecordList(value.unitPrices)
    .map((item, index) => ({
      id: asId(item.id, "unit", index),
      name: asString(item.name, 80).trim(),
      store: asString(item.store, 80),
      price: asNumber(item.price, 0, 1_000_000),
      quantity: asNumber(item.quantity, 0, 1_000_000),
      unit: asString(item.unit, 20).trim().toLowerCase() || "oz",
    }))
    .filter((item) => item.name.length > 0 && item.price > 0 && item.quantity > 0);

  const resale: ResaleItem[] = asRecordList(value.resale).map((item, index) => {
    const status: ResaleStatus = item.status === "pending" || item.status === "sold" ? item.status : "listed";
    return {
      id: asId(item.id, "resale", index),
      name: asString(item.name, 100).trim() || "Item",
      asking: asNumber(item.asking, 0, 100_000),
      listedDate: asDateKey(item.listedDate, dateKeyLocal()),
      platform: asString(item.platform, 60),
      buyer: asString(item.buyer, 80),
      status,
    };
  });

  const habits: Habit[] = Array.isArray(value.habits)
    ? asRecordList(value.habits, 200).map((item, index) => ({
        id: asId(item.id, "habit", index),
        name: asString(item.name, 60),
        cost: asNumber(item.cost, 0, 10_000),
        timesPerWeek: asNumber(item.timesPerWeek, 0, 200),
      }))
    : base.habits;

  const taxRaw = value.tax && typeof value.tax === "object" ? (value.tax as Record<string, unknown>) : {};
  const tax: TaxNotes = {
    employer: asString(taxRaw.employer, 100),
    wages: asString(taxRaw.wages, 40),
    withheld: asString(taxRaw.withheld, 40),
    notes: asString(taxRaw.notes, 4000),
    checklist: asChecked(taxRaw.checklist, TAX_CHECKLIST),
  };

  const aidReminders: AidReminder[] = Array.isArray(value.aidReminders)
    ? asRecordList(value.aidReminders, 100).map((item, index) => ({
        id: asId(item.id, "aid", index),
        label: asString(item.label, 120).trim() || "Aid reminder",
        date: asDateKey(item.date, ""),
        done: item.done === true,
      }))
    : base.aidReminders;

  return {
    receipts,
    bills,
    books,
    subscriptions,
    trips,
    essays,
    emergencyFund,
    creditChecklist: asChecked(value.creditChecklist, CREDIT_CARD_STEPS),
    creditNotes: asString(value.creditNotes, 2000),
    unitPrices,
    resale,
    habits,
    tax,
    aidReminders,
  };
}

/* ------------------------------ Small UI ------------------------------ */

function money(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(safe);
}

/** Unit prices can be tiny (cents per ounce), so keep more digits for small values. */
function unitMoney(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1) return money(value);
  if (value >= 0.1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(4)}`;
}

function plainDate(key: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return "";
  return formatDate(`${key}T12:00:00`, { year: "numeric" });
}

function parseAmountInput(raw: string): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function cleanLimits(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = Number(value);
    if (key.trim() && Number.isFinite(parsed) && parsed > 0) out[key.trim()] = parsed;
  }
  return out;
}

function cleanBudgetTransactions(raw: unknown): BudgetTransaction[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item, index) => ({
      id: typeof item.id === "string" ? item.id : `tx_${index}`,
      amount: Math.max(0, Number(item.amount) || 0),
      category: typeof item.category === "string" ? item.category : "Other",
      note: typeof item.note === "string" ? item.note : "",
      date: typeof item.date === "string" ? item.date : "",
    }))
    .filter((item) => item.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(item.date));
}

async function copyText(text: string, toast: Toast, successMessage = "Copied to clipboard."): Promise<void> {
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) throw new Error("Clipboard is not available.");
    await navigator.clipboard.writeText(text);
    toast(successMessage, "success");
  } catch {
    toast("Could not copy on this device. Select the text and copy it yourself.", "danger");
  }
}

function ToolCard({ title, description, icon, children }: { title: string; description: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="card p-5" aria-label={title}>
      <div className="flex items-start gap-3">
        <span className="icon-tile h-9 w-9 shrink-0 rounded-xl" aria-hidden="true">{icon}</span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-bold tracking-[-0.01em] text-ink">{title}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p>
        </div>
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-paper/60 px-3.5 py-3">
      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">{label}</p>
      <p className="mt-1 text-lg font-bold leading-tight tabular-nums text-ink">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{hint}</p>}
    </div>
  );
}

function EditText({
  value, onCommit, ariaLabel, placeholder, className, maxLength = 100, type = "text",
}: {
  value: string;
  onCommit: (next: string) => void;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  maxLength?: number;
  type?: "text" | "number";
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <Input
      type={type}
      value={draft}
      aria-label={ariaLabel}
      placeholder={placeholder}
      className={className}
      maxLength={maxLength}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          (event.target as HTMLInputElement).blur();
        }
        if (event.key === "Escape") setDraft(value);
      }}
    />
  );
}

function EditNumber({
  value, onCommit, ariaLabel, className, min = 0, max = 10_000_000, placeholder,
}: {
  value: number;
  onCommit: (next: number) => void;
  ariaLabel: string;
  className?: string;
  min?: number;
  max?: number;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  const commit = () => {
    const parsed = Number(draft);
    const next = Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : value;
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <Input
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step="any"
      value={draft}
      aria-label={ariaLabel}
      placeholder={placeholder}
      className={className}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          (event.target as HTMLInputElement).blur();
        }
        if (event.key === "Escape") setDraft(String(value));
      }}
    />
  );
}

function EditTextarea({
  value, onCommit, ariaLabel, placeholder, maxLength = 4000, rows = 3,
}: {
  value: string;
  onCommit: (next: string) => void;
  ariaLabel: string;
  placeholder?: string;
  maxLength?: number;
  rows?: number;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  return (
    <Textarea
      value={draft}
      rows={rows}
      maxLength={maxLength}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== value) onCommit(draft);
      }}
    />
  );
}

function DeleteButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={label} title={label} onClick={onClick}>
      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

/* ================================= PAGE =============================== */

const TABS: { id: MoneyTab; label: string; icon: ReactNode }[] = [
  { id: "spending", label: "Spending", icon: <Wallet className="h-3.5 w-3.5" /> },
  { id: "bills", label: "Bills & trips", icon: <Receipt className="h-3.5 w-3.5" /> },
  { id: "school", label: "School money", icon: <GraduationCap className="h-3.5 w-3.5" /> },
  { id: "guides", label: "Guides", icon: <ShieldCheck className="h-3.5 w-3.5" /> },
];

export default function MoneyToolsPage() {
  useDocumentTitle("Money tools");
  const { toast } = useApp();
  const { state, update, ready, loading, error, saving, saveError, reload } = useModuleState("moneyplus", normalizeMoneyToolsState, initialState);
  const budget = useApi<{ data: BudgetData | null }>("/api/state/budget");
  const [tab, setTab] = useState<MoneyTab>("spending");

  if (loading && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Money" title="Money tools." />
        <LoadingState rows={3} label="Loading your money tools" />
      </div>
    );
  }
  if (error && !ready) {
    return (
      <div>
        <PageHeader eyebrow="Money" title="Money tools." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Money"
        title="Money tools."
        description="Small money jobs for college life: check a purchase before you buy it, split bills, compare prices, plan a trip, find aid dates, and keep useful guides in one place. Amounts are in USD. These tools only do the math on the numbers you enter."
        actions={<SaveStatus saving={saving} error={saveError} />}
      />

      <SaveErrorNotice message={saveError} className="mb-4" />

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="Money tool sections" />
      </div>

      {tab === "spending" && (
        <SpendingSection
          state={state}
          update={update}
          toast={toast}
          budgetData={budget.data?.data ?? null}
          budgetLoading={budget.loading}
          budgetError={budget.error}
          budgetReload={budget.reload}
        />
      )}
      {tab === "bills" && <BillsSection state={state} update={update} toast={toast} />}
      {tab === "school" && <SchoolSection state={state} update={update} toast={toast} />}
      {tab === "guides" && <GuidesSection state={state} update={update} />}

      <p className="mt-6 text-[11px] leading-relaxed text-muted">
        These tools are for planning and estimates. They are not financial, tax, or legal advice. Check official sources for aid deadlines and tax rules, and check your bank and school records for exact numbers.
      </p>
    </div>
  );
}

/* ============================ SPENDING TAB ============================ */

function SpendingSection({
  state, update, toast, budgetData, budgetLoading, budgetError, budgetReload,
}: {
  state: MoneyToolsState;
  update: Update;
  toast: Toast;
  budgetData: BudgetData | null;
  budgetLoading: boolean;
  budgetError: string;
  budgetReload: () => void;
}) {
  return (
    <div className="space-y-5">
      <AffordTool budgetData={budgetData} budgetLoading={budgetLoading} budgetError={budgetError} budgetReload={budgetReload} />
      <ReceiptsTool state={state} update={update} toast={toast} budgetReload={budgetReload} />
      <SubscriptionsTool state={state} update={update} toast={toast} />
      <HabitsCostTool state={state} update={update} toast={toast} />
    </div>
  );
}

/* --------------------------- Can I afford this? ----------------------- */

function AffordTool({
  budgetData, budgetLoading, budgetError, budgetReload,
}: {
  budgetData: BudgetData | null;
  budgetLoading: boolean;
  budgetError: string;
  budgetReload: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [times, setTimes] = useState("1");
  const [manualSafe, setManualSafe] = useState("");
  const today = new Date();
  const month = monthKey(today);
  const summary = useMemo(() => {
    if (!budgetData) return null;
    return budgetSummary({
      transactions: cleanBudgetTransactions(budgetData.transactions),
      month,
      income: Math.max(0, Number(budgetData.monthlyIncome) || 0),
      savingsGoal: Math.max(0, Number(budgetData.savingsGoal) || 0),
      categoryLimits: cleanLimits(budgetData.categoryLimits),
      today,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [budgetData, month]);

  const hasBudget = Boolean(summary && (summary.income > 0 || summary.transactions.length > 0) && summary.safePerWeek !== null);
  const budgetSafe = hasBudget && summary ? summary.safePerWeek : null;
  const manualValue = manualSafe.trim() === "" ? null : Math.max(0, parseAmountInput(manualSafe));
  const effectiveSafe = budgetSafe !== null ? budgetSafe : manualValue;
  const price = Math.max(0, parseAmountInput(amount));
  const timesPerWeek = Math.max(1, parseAmountInput(times) || 1);
  const result = affordCheck(price, timesPerWeek, effectiveSafe);
  const overPlan = budgetSafe !== null && budgetSafe < 0;

  return (
    <ToolCard
      title="Can I afford this?"
      description="Check a purchase against the safe-to-spend amount from your Budget. Enter a price and how often you would buy it."
      icon={<Calculator className="h-4 w-4" />}
    >
      {budgetLoading && !budgetData && <p className="text-xs text-muted">Reading your Budget…</p>}
      {budgetError && !budgetData && (
        <InlineNotice tone="warning" className="mb-3" action={<Button size="sm" variant="secondary" onClick={budgetReload}>Try again</Button>}>
          Could not read your Budget right now. You can still type a weekly safe-to-spend amount below.
        </InlineNotice>
      )}
      {hasBudget && summary && budgetSafe !== null ? (
        <InlineNotice tone={overPlan ? "warning" : "info"} className="mb-3">
          Using your Budget for {monthLabel(month)}: <strong className="font-semibold">{money(Math.max(0, budgetSafe))}</strong> safe to spend a week, with about {summary.weeksLeft} week{summary.weeksLeft === 1 ? "" : "s"} left.{" "}
          {overPlan ? `Spending and savings are ${money(Math.abs(budgetSafe))} over income for each week left.` : ""}{" "}
          <Link to="/budget" className="link">Open Budget</Link>
        </InlineNotice>
      ) : (
        !budgetLoading && (
          <p className="mb-3 text-xs leading-relaxed text-muted">
            No Budget plan found yet. Type a weekly amount below for a quick check, or{" "}
            <Link to="/budget" className="link">set up your Budget</Link> to use it automatically.
          </p>
        )
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Purchase price (USD)" htmlFor="afford-price">
          <Input id="afford-price" type="number" min={0} step={0.01} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="e.g. 18.50" />
        </Field>
        <Field label="Times per week" htmlFor="afford-times" hint="How often you would buy it.">
          <Input id="afford-times" type="number" min={1} step={1} inputMode="numeric" value={times} onChange={(event) => setTimes(event.target.value)} />
        </Field>
        {budgetSafe === null && (
          <Field label="Safe-to-spend per week (USD)" htmlFor="afford-manual" className="sm:col-span-2" hint="Optional. This is your own number for a quick check.">
            <Input id="afford-manual" type="number" min={0} step={0.01} inputMode="decimal" value={manualSafe} onChange={(event) => setManualSafe(event.target.value)} placeholder="e.g. 40" />
          </Field>
        )}
      </div>

      <div className="mt-3">
        {price <= 0 ? (
          <p className="text-xs text-muted">Enter a price to see the weekly and monthly cost.</p>
        ) : effectiveSafe === null ? (
          <InlineNotice tone="info">
            That is {money(result.weekly)} a week, or about {money(result.monthly)} a month. Type a weekly safe-to-spend amount to check if it fits.
          </InlineNotice>
        ) : result.fits ? (
          <InlineNotice tone="success">
            <strong className="font-semibold">Yes, it fits.</strong> {money(result.weekly)} a week is within your {money(Math.max(0, effectiveSafe))} safe-to-spend, so you would have {money(result.left ?? 0)} left this week. It costs about {money(result.monthly)} a month.
          </InlineNotice>
        ) : (
          <InlineNotice tone="warning">
            <strong className="font-semibold">Not this week.</strong>{" "}
            {overPlan
              ? "Your plan is already over this week, so any extra spending adds to it."
              : `${money(result.weekly)} a week is ${money(Math.max(0, result.over))} more than your weekly safe-to-spend of ${money(Math.max(0, effectiveSafe))}.`}{" "}
            It costs about {money(result.monthly)} a month.
            {result.weeksAtSafe ? ` At ${money(Math.max(0, effectiveSafe))} a week, it takes ${result.weeksAtSafe} week${result.weeksAtSafe === 1 ? "" : "s"} to cover it.` : ""}
          </InlineNotice>
        )}
      </div>
    </ToolCard>
  );
}

/* ------------------------------ Receipts ------------------------------ */

function ReceiptsTool({ state, update, toast, budgetReload }: { state: MoneyToolsState; update: Update; toast: Toast; budgetReload: () => void }) {
  const [draft, setDraft] = useState({
    merchant: "", amount: "", date: dateKeyLocal(), category: "Food & groceries" as string, note: "",
  });
  const [sourceText, setSourceText] = useState("");
  const [formError, setFormError] = useState("");
  const [addingId, setAddingId] = useState("");
  const categories = Array.from(new Set<string>([...BUDGET_CATEGORIES, ...state.receipts.map((receipt) => receipt.category), draft.category]));

  const applyText = (text: string) => {
    setSourceText(text);
    const parsed = parseReceiptText(text, dateKeyLocal());
    setDraft((current) => ({
      ...current,
      merchant: parsed.merchant || current.merchant,
      amount: parsed.amount !== null ? parsed.amount.toFixed(2) : current.amount,
      date: parsed.date,
    }));
    setFormError("");
    if (parsed.amount === null) toast("Receipt text was read, but no total was found. Type the total in.", "info");
    else toast("Receipt text was read. Check the total and date before you save.", "info");
  };

  const saveReceipt = () => {
    setFormError("");
    const amount = Number(draft.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
      setFormError("Enter a total greater than 0 and up to 1,000,000.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) {
      setFormError("Choose a valid date.");
      return;
    }
    if (state.receipts.length >= MAX_ITEMS) {
      setFormError(`You have ${MAX_ITEMS} receipts saved. Remove one before adding another.`);
      return;
    }
    const receipt: ReceiptRecord = {
      id: uid("rcpt"),
      merchant: draft.merchant.trim().slice(0, 100) || "Receipt",
      amount: Math.round(amount * 100) / 100,
      date: draft.date,
      category: draft.category,
      note: draft.note.trim().slice(0, 200),
      budgetAdded: false,
    };
    update((current) => ({ ...current, receipts: [receipt, ...current.receipts] }));
    setDraft({ merchant: "", amount: "", date: dateKeyLocal(), category: "Food & groceries", note: "" });
    setSourceText("");
    toast("Receipt saved.", "success");
  };

  const addToBudget = async (receipt: ReceiptRecord) => {
    if (receipt.budgetAdded || addingId) return;
    setAddingId(receipt.id);
    try {
      const current = await api<{ data: Record<string, unknown> | null }>("/api/state/budget", { cache: false });
      const raw = current.data && typeof current.data === "object" ? current.data : {};
      const existing = Array.isArray(raw.transactions) ? raw.transactions.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")) : [];
      const limits = raw.categoryLimits && typeof raw.categoryLimits === "object" && !Array.isArray(raw.categoryLimits) ? raw.categoryLimits : {};
      const next = {
        monthlyIncome: Math.max(0, Number(raw.monthlyIncome) || 0),
        savingsGoal: Math.max(0, Number(raw.savingsGoal) || 0),
        categoryLimits: limits,
        transactions: [
          ...existing,
          { id: uid("tx"), amount: receipt.amount, category: receipt.category, note: receipt.merchant || "Receipt", date: receipt.date },
        ].slice(-1000),
      };
      const result = await api<{ queued?: boolean }>("/api/state/budget", { method: "PUT", body: { data: next } });
      update((curr) => ({ ...curr, receipts: curr.receipts.map((item) => (item.id === receipt.id ? { ...item, budgetAdded: true } : item)) }));
      if (result?.queued) toast("You are offline. The new Budget expense will sync when you reconnect.", "info");
      else toast("Added to Budget expenses.", "success");
      budgetReload();
    } catch (error) {
      toast(errorMessage(error), "danger");
    } finally {
      setAddingId("");
    }
  };

  return (
    <ToolCard
      title="Receipt photo to expense"
      description="Take a photo of a receipt and Blue Book reads the text, finds the total, and lets you check it. Save the receipt here, then send it to your Budget expenses with one button."
      icon={<Receipt className="h-4 w-4" />}
    >
      <PhotoTextUpload onText={applyText} disabled={state.receipts.length >= MAX_ITEMS} />
      <p className="mt-2 text-[11px] leading-relaxed text-muted">Use a clear, flat photo with the total line visible. The photo is not saved in your account; only the fields below are saved.</p>
      {sourceText && (
        <details className="mt-3 rounded-xl border border-line bg-paper/60 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-semibold text-ink">Read text</summary>
          <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words font-sans text-xs text-muted">{sourceText.slice(0, 4000)}</pre>
        </details>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Merchant" htmlFor="receipt-merchant">
          <Input id="receipt-merchant" value={draft.merchant} onChange={(event) => { setDraft((current) => ({ ...current, merchant: event.target.value })); setFormError(""); }} placeholder="e.g. Corner Market" maxLength={100} />
        </Field>
        <Field label="Total (USD)" htmlFor="receipt-amount">
          <Input id="receipt-amount" type="number" min={0} step={0.01} inputMode="decimal" value={draft.amount} onChange={(event) => { setDraft((current) => ({ ...current, amount: event.target.value })); setFormError(""); }} placeholder="e.g. 12.50" />
        </Field>
        <Field label="Date" htmlFor="receipt-date">
          <Input id="receipt-date" type="date" value={draft.date} onChange={(event) => { setDraft((current) => ({ ...current, date: event.target.value })); setFormError(""); }} />
        </Field>
        <Field label="Category" htmlFor="receipt-category">
          <Select id="receipt-category" value={draft.category} onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))}>
            {categories.map((name) => <option key={name} value={name}>{name}</option>)}
          </Select>
        </Field>
        <Field label="Note" htmlFor="receipt-note" optional className="sm:col-span-2">
          <Input id="receipt-note" value={draft.note} onChange={(event) => setDraft((current) => ({ ...current, note: event.target.value }))} placeholder="e.g. Groceries for the week" maxLength={200} />
        </Field>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3">
        <Button icon={<Plus className="h-4 w-4" />} onClick={saveReceipt}>Save receipt</Button>
      </div>

      <div className="mt-6">
        <SectionTitle title="Saved receipts" description="Adding a receipt to Budget copies the amount, category, and merchant to your Budget expenses. Removing a receipt here does not remove the Budget expense." />
        {state.receipts.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-xs text-muted">No receipts saved yet. Read a photo above or type one in.</p>
        ) : (
          <ul className="space-y-2">
            {state.receipts.map((receipt) => (
              <li key={receipt.id} className="flex flex-col gap-2 rounded-xl border border-line bg-paper/40 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">{receipt.merchant}</p>
                  <p className="mt-0.5 text-xs text-muted">{receipt.category} · {plainDate(receipt.date)}{receipt.note ? ` · ${receipt.note}` : ""}</p>
                </div>
                <span className="shrink-0 text-sm font-bold tabular-nums text-ink">{money(receipt.amount)}</span>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {receipt.budgetAdded ? (
                    <Pill tone="success">In Budget</Pill>
                  ) : (
                    <Button size="sm" variant="secondary" loading={addingId === receipt.id} onClick={() => void addToBudget(receipt)}>Add to Budget</Button>
                  )}
                  <DeleteButton label={`Delete receipt from ${receipt.merchant}`} onClick={() => update((current) => ({ ...current, receipts: current.receipts.filter((item) => item.id !== receipt.id) }))} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ToolCard>
  );
}

/* ---------------------------- Subscriptions --------------------------- */

const USAGE_OPTIONS: { value: SubscriptionUsage; label: string }[] = [
  { value: "often", label: "Often" },
  { value: "sometimes", label: "Sometimes" },
  { value: "rarely", label: "Rarely" },
];

function SubscriptionsTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [draft, setDraft] = useState({
    name: "", cost: "", cycle: "monthly" as SubscriptionCycle, renewal: "", usage: "sometimes" as SubscriptionUsage,
  });
  const [formError, setFormError] = useState("");
  const totals = subscriptionTotals(state.subscriptions);
  const active = state.subscriptions.filter((item) => !item.cancelled);
  const nextRenewal = active.filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item.renewal)).sort((a, b) => a.renewal.localeCompare(b.renewal))[0];
  const renewalDays = nextRenewal ? daysBetweenKeys(dateKeyLocal(), nextRenewal.renewal) : null;
  const candidates = active.filter((item) => item.usage === "rarely");

  const addSubscription = () => {
    setFormError("");
    const cost = Number(draft.cost);
    if (!draft.name.trim()) {
      setFormError("Add a name for the subscription.");
      return;
    }
    if (!Number.isFinite(cost) || cost <= 0 || cost > 100_000) {
      setFormError("Enter a cost greater than 0 and up to 100,000.");
      return;
    }
    if (draft.renewal && !/^\d{4}-\d{2}-\d{2}$/.test(draft.renewal)) {
      setFormError("Choose a valid renewal date, or leave it blank.");
      return;
    }
    if (state.subscriptions.length >= MAX_ITEMS) {
      setFormError(`You have ${MAX_ITEMS} subscriptions saved. Remove one before adding another.`);
      return;
    }
    const item: SubscriptionRecord = {
      id: uid("sub"),
      name: draft.name.trim().slice(0, 80),
      cost: Math.round(cost * 100) / 100,
      cycle: draft.cycle,
      renewal: draft.renewal,
      usage: draft.usage,
      cancelled: false,
    };
    update((current) => ({ ...current, subscriptions: [item, ...current.subscriptions] }));
    setDraft({ name: "", cost: "", cycle: "monthly", renewal: "", usage: "sometimes" });
    toast("Subscription added.", "success");
  };

  const copyCancelList = () => {
    if (candidates.length === 0) return;
    const lines = candidates.map((item) => `- ${item.name}: ${money(item.cost)} ${item.cycle === "yearly" ? "per year" : "per month"}`);
    void copyText(`Subscriptions to cancel or check:\n${lines.join("\n")}\nPossible savings: about ${money(totals.cancelMonthly)} a month.`, toast, "Cancel list copied.");
  };

  return (
    <ToolCard
      title="Subscriptions"
      description="List what renews each month or year. Blue Book totals the cost and flags subscriptions you rarely use so you can cancel them before the next charge."
      icon={<Repeat className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label="Active monthly" value={money(totals.monthly)} hint={`${money(totals.yearly)} a year`} />
        <StatTile label="Cancel candidates" value={money(totals.cancelMonthly)} hint="Rarely used, per month" />
        <StatTile label="Active count" value={String(active.length)} hint={`${state.subscriptions.length - active.length} cancelled`} />
      </div>
      {nextRenewal && (
        <p className="mt-3 text-xs text-muted">
          Next renewal: <strong className="font-semibold text-ink">{nextRenewal.name}</strong> on {plainDate(nextRenewal.renewal)}
          {renewalDays !== null ? (renewalDays < 0 ? ` (${Math.abs(renewalDays)} day${Math.abs(renewalDays) === 1 ? "" : "s"} ago — update the date if it renewed)` : renewalDays === 0 ? " (today)" : ` (in ${renewalDays} day${renewalDays === 1 ? "" : "s"})`) : ""}.
        </p>
      )}
      {totals.cancelMonthly > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Pill tone="lemon">Rarely used: {money(totals.cancelMonthly)} a month</Pill>
          <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={copyCancelList}>Copy cancel list</Button>
        </div>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Name" htmlFor="sub-name">
          <Input id="sub-name" value={draft.name} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setFormError(""); }} placeholder="e.g. Streaming app" maxLength={80} />
        </Field>
        <Field label="Cost (USD)" htmlFor="sub-cost">
          <Input id="sub-cost" type="number" min={0} step={0.01} inputMode="decimal" value={draft.cost} onChange={(event) => { setDraft((current) => ({ ...current, cost: event.target.value })); setFormError(""); }} placeholder="e.g. 9.99" />
        </Field>
        <Field label="Billed" htmlFor="sub-cycle">
          <Select id="sub-cycle" value={draft.cycle} onChange={(event) => setDraft((current) => ({ ...current, cycle: event.target.value as SubscriptionCycle }))}>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </Select>
        </Field>
        <Field label="How often you use it" htmlFor="sub-usage">
          <Select id="sub-usage" value={draft.usage} onChange={(event) => setDraft((current) => ({ ...current, usage: event.target.value as SubscriptionUsage }))}>
            {USAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </Field>
        <Field label="Next renewal" htmlFor="sub-renewal" optional className="sm:col-span-2">
          <Input id="sub-renewal" type="date" value={draft.renewal} onChange={(event) => setDraft((current) => ({ ...current, renewal: event.target.value }))} />
        </Field>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3">
        <Button icon={<Plus className="h-4 w-4" />} onClick={addSubscription}>Add subscription</Button>
      </div>

      {state.subscriptions.length > 0 && (
        <ul className="mt-5 space-y-2">
          {state.subscriptions.map((item) => (
            <li key={item.id} className="rounded-xl border border-line bg-paper/40 p-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-ink">{item.name}</p>
                    {item.cancelled ? <Pill tone="success">Cancelled</Pill> : item.usage === "rarely" ? <Pill tone="lemon">Rarely used</Pill> : null}
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    {money(item.cost)} {item.cycle === "yearly" ? "per year" : "per month"}{item.cycle === "yearly" ? ` (${money(item.cost / 12)} a month)` : ""} · {item.renewal ? `Renews ${plainDate(item.renewal)}` : "No renewal date"}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Select
                    aria-label={`How often you use ${item.name}`}
                    value={item.usage}
                    className="!w-auto !py-1.5 !text-xs"
                    onChange={(event) => update((current) => ({ ...current, subscriptions: current.subscriptions.map((entry) => (entry.id === item.id ? { ...entry, usage: event.target.value as SubscriptionUsage } : entry)) }))}
                  >
                    {USAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </Select>
                  <Button size="sm" variant="ghost" onClick={() => update((current) => ({ ...current, subscriptions: current.subscriptions.map((entry) => (entry.id === item.id ? { ...entry, cancelled: !entry.cancelled } : entry)) }))}>
                    {item.cancelled ? "Reactivate" : "Mark cancelled"}
                  </Button>
                  <DeleteButton label={`Delete subscription ${item.name}`} onClick={() => update((current) => ({ ...current, subscriptions: current.subscriptions.filter((entry) => entry.id !== item.id) }))} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </ToolCard>
  );
}

/* --------------------------- Small habits cost ------------------------ */

function HabitsCostTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [draft, setDraft] = useState({ name: "", cost: "", times: "1" });
  const [formError, setFormError] = useState("");
  const costs = habitCosts(state.habits);

  const updateHabit = (id: string, patch: Partial<Habit>) => {
    update((current) => ({ ...current, habits: current.habits.map((habit) => (habit.id === id ? { ...habit, ...patch } : habit)) }));
  };

  const addHabit = () => {
    setFormError("");
    const cost = Number(draft.cost);
    const times = Number(draft.times);
    if (!draft.name.trim()) {
      setFormError("Add a habit name.");
      return;
    }
    if (!Number.isFinite(cost) || cost <= 0 || cost > 10_000) {
      setFormError("Enter a cost greater than 0 and up to 10,000.");
      return;
    }
    if (!Number.isFinite(times) || times <= 0 || times > 200) {
      setFormError("Enter times per week between 1 and 200.");
      return;
    }
    if (state.habits.length >= 100) {
      setFormError("You have 100 habits saved. Remove one before adding another.");
      return;
    }
    const habit: Habit = { id: uid("habit"), name: draft.name.trim().slice(0, 60), cost: Math.round(cost * 100) / 100, timesPerWeek: Math.round(times * 10) / 10 };
    update((current) => ({ ...current, habits: [...current.habits, habit] }));
    setDraft({ name: "", cost: "", times: "1" });
    toast("Habit added.", "success");
  };

  return (
    <ToolCard
      title="Small habits cost"
      description="Coffee, snacks, and rides add up fast. Set the cost and how many times a week you buy each one to see the real weekly, monthly, and semester cost."
      icon={<TrendingUp className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile label="Per week" value={money(costs.weekly)} />
        <StatTile label="Per month" value={money(costs.monthly)} hint="52 weeks ÷ 12" />
        <StatTile label="Per semester" value={money(costs.semester)} hint="15 weeks" />
      </div>

      {state.habits.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-xs text-muted">No habits listed. Add one below, or reset the examples.</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {state.habits.map((habit) => (
            <li key={habit.id} className="rounded-xl border border-line bg-paper/40 p-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <EditText
                  value={habit.name}
                  onCommit={(next) => updateHabit(habit.id, { name: next.slice(0, 60) })}
                  ariaLabel="Habit name"
                  placeholder="Habit name"
                  className="!py-2 !text-sm font-semibold sm:flex-1"
                  maxLength={60}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted">Cost $</span>
                  <EditNumber value={habit.cost} onCommit={(next) => updateHabit(habit.id, { cost: next })} ariaLabel={`Cost per purchase for ${habit.name || "habit"}`} className="!w-20 !py-2 !text-sm" min={0} max={10_000} />
                  <span className="text-xs text-muted">×</span>
                  <EditNumber value={habit.timesPerWeek} onCommit={(next) => updateHabit(habit.id, { timesPerWeek: next })} ariaLabel={`Times per week for ${habit.name || "habit"}`} className="!w-16 !py-2 !text-sm" min={0} max={200} />
                  <span className="text-xs text-muted">per week</span>
                  <span className="ml-1 w-20 text-right text-xs font-semibold tabular-nums text-muted">{money(habit.cost * habit.timesPerWeek)}/wk</span>
                  <DeleteButton label={`Delete habit ${habit.name || "unnamed"}`} onClick={() => update((current) => ({ ...current, habits: current.habits.filter((item) => item.id !== habit.id) }))} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <Field label="Add a habit" htmlFor="habit-name" className="sm:col-span-2">
          <Input id="habit-name" value={draft.name} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setFormError(""); }} placeholder="e.g. Bubble tea" maxLength={60} />
        </Field>
        <Field label="Cost (USD)" htmlFor="habit-cost">
          <Input id="habit-cost" type="number" min={0} step={0.01} inputMode="decimal" value={draft.cost} onChange={(event) => { setDraft((current) => ({ ...current, cost: event.target.value })); setFormError(""); }} placeholder="e.g. 5" />
        </Field>
        <Field label="Times per week" htmlFor="habit-times">
          <Input id="habit-times" type="number" min={1} step={0.5} inputMode="decimal" value={draft.times} onChange={(event) => { setDraft((current) => ({ ...current, times: event.target.value })); setFormError(""); }} />
        </Field>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button icon={<Plus className="h-4 w-4" />} onClick={addHabit}>Add habit</Button>
        <Button variant="ghost" size="sm" onClick={() => { update((current) => ({ ...current, habits: DEFAULT_HABITS.map((habit) => ({ ...habit })) })); toast("Examples restored. Edit them to match your week.", "info"); }}>Reset to examples</Button>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted">The starting examples are Coffee, Snacks, Rides, and Takeout. They are only examples — edit the cost and count to match your week.</p>
    </ToolCard>
  );
}

/* ============================= BILLS & TRIPS ========================== */

function BillsSection({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  return (
    <div className="space-y-5">
      <SplitBillTool state={state} update={update} toast={toast} />
      <TripsTool state={state} update={update} toast={toast} />
      <UnitPriceTool state={state} update={update} toast={toast} />
      <ResaleTool state={state} update={update} toast={toast} />
    </div>
  );
}

/* ------------------------------ Split bills --------------------------- */

function SplitBillTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [billName, setBillName] = useState("");
  const [total, setTotal] = useState("");
  const [people, setPeople] = useState<{ name: string; weight: string }[]>([
    { name: "You", weight: "1" },
    { name: "", weight: "1" },
  ]);
  const [formError, setFormError] = useState("");

  const updatePerson = (index: number, patch: Partial<{ name: string; weight: string }>) => {
    setPeople((current) => current.map((person, personIndex) => (personIndex === index ? { ...person, ...patch } : person)));
  };
  const removePerson = (index: number) => setPeople((current) => current.filter((_, personIndex) => personIndex !== index));

  const saveBill = () => {
    setFormError("");
    const totalValue = Number(total);
    if (!billName.trim()) {
      setFormError("Add a name for the bill, like Rent or Electric.");
      return;
    }
    if (!Number.isFinite(totalValue) || totalValue <= 0 || totalValue > 1_000_000) {
      setFormError("Enter a total greater than 0 and up to 1,000,000.");
      return;
    }
    const named = people
      .map((person) => ({ name: person.name.trim().slice(0, 60), weight: Number(person.weight) }))
      .filter((person) => person.name.length > 0)
      .map((person) => ({ id: uid("per"), name: person.name, weight: Number.isFinite(person.weight) && person.weight > 0 ? Math.min(1000, person.weight) : 1 }));
    if (named.length === 0) {
      setFormError("Add at least one person to split the bill with.");
      return;
    }
    if (state.bills.length >= MAX_ITEMS) {
      setFormError(`You have ${MAX_ITEMS} bills saved. Remove one before adding another.`);
      return;
    }
    const bill: Bill = { id: uid("bill"), name: billName.trim().slice(0, 80), total: Math.round(totalValue * 100) / 100, people: named, paid: {} };
    update((current) => ({ ...current, bills: [bill, ...current.bills] }));
    setBillName("");
    setTotal("");
    setPeople([{ name: "You", weight: "1" }, { name: "", weight: "1" }]);
    toast("Bill added. Shares are ready to mark as paid.", "success");
  };

  const togglePaid = (billId: string, personId: string, next: boolean) => {
    update((current) => ({
      ...current,
      bills: current.bills.map((bill) => (bill.id === billId ? { ...bill, paid: { ...bill.paid, [personId]: next } } : bill)),
    }));
  };

  const copyRequest = (bill: Bill) => {
    const shares = splitBill(bill.total, bill.people).shares;
    const unpaid = shares.filter((share) => !bill.paid[share.id]);
    const text = unpaid.length === 0
      ? `${bill.name}: everyone has paid.`
      : `Here is the split for ${bill.name} (${money(bill.total)} total):\n${unpaid.map((share) => `- ${share.name}: ${money(share.amount)}`).join("\n")}\nThanks!`;
    void copyText(text, toast, "Payment request copied.");
  };

  return (
    <ToolCard
      title="Split rent and bills"
      description="Split a bill evenly or give someone a bigger share with weights. Mark each person paid and copy a ready-to-send payment request."
      icon={<Scale className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Bill name" htmlFor="bill-name">
          <Input id="bill-name" value={billName} onChange={(event) => { setBillName(event.target.value); setFormError(""); }} placeholder="e.g. Electric or Rent" maxLength={80} />
        </Field>
        <Field label="Total (USD)" htmlFor="bill-total">
          <Input id="bill-total" type="number" min={0} step={0.01} inputMode="decimal" value={total} onChange={(event) => { setTotal(event.target.value); setFormError(""); }} placeholder="e.g. 96.40" />
        </Field>
      </div>
      <div className="mt-3">
        <p className="label">People and shares</p>
        <p className="mb-2 text-xs leading-relaxed text-muted">Weight 1 is an equal share. Use weight 2 for a bigger room, or type any positive number. Leave a row blank to skip it.</p>
        <div className="space-y-2">
          {people.map((person, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                aria-label={`Person ${index + 1} name`}
                value={person.name}
                onChange={(event) => updatePerson(index, { name: event.target.value })}
                placeholder={index === 0 ? "You" : "Roommate name"}
                maxLength={60}
                className="!py-2 !text-sm"
              />
              <Input
                aria-label={`Share weight for person ${index + 1}`}
                type="number"
                min={0.01}
                step={0.5}
                inputMode="decimal"
                value={person.weight}
                onChange={(event) => updatePerson(index, { weight: event.target.value })}
                className="!w-20 shrink-0 !py-2 !text-sm"
                title="Share weight"
              />
              <button
                type="button"
                className="btn-icon h-8 w-8 shrink-0 text-muted hover:!bg-danger/10 hover:!text-danger"
                aria-label={`Remove person ${index + 1}`}
                onClick={() => removePerson(index)}
                disabled={people.length <= 1}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
        <Button size="sm" variant="ghost" icon={<Plus className="h-3.5 w-3.5" />} className="mt-2" onClick={() => setPeople((current) => (current.length >= 12 ? current : [...current, { name: "", weight: "1" }]))} disabled={people.length >= 12}>
          Add person
        </Button>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3">
        <Button icon={<Plus className="h-4 w-4" />} onClick={saveBill}>Save bill</Button>
      </div>

      {state.bills.length > 0 && (
        <ul className="mt-5 space-y-3">
          {state.bills.map((bill) => {
            const shares = splitBill(bill.total, bill.people).shares;
            const paidCount = shares.filter((share) => bill.paid[share.id]).length;
            return (
              <li key={bill.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-ink">{bill.name}</h3>
                    <p className="mt-0.5 text-xs text-muted">{money(bill.total)} total · {paidCount} of {shares.length} paid</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copyRequest(bill)}>Copy request</Button>
                    <DeleteButton label={`Delete bill ${bill.name}`} onClick={() => update((current) => ({ ...current, bills: current.bills.filter((item) => item.id !== bill.id) }))} />
                  </div>
                </div>
                <ul className="mt-3 divide-y divide-line/60 rounded-xl border border-line bg-surface px-3">
                  {shares.map((share) => (
                    <li key={share.id} className="flex items-center gap-2 py-2.5 text-sm">
                      <Checkbox
                        className="min-w-0 flex-1"
                        label={<span>{share.name}{share.weight !== 1 ? <span className="ml-1 text-xs font-normal text-muted">×{share.weight}</span> : null}</span>}
                        checked={Boolean(bill.paid[share.id])}
                        onChange={(event) => togglePaid(bill.id, share.id, event.target.checked)}
                      />
                      <span className="shrink-0 font-bold tabular-nums text-ink">{money(share.amount)}</span>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </ToolCard>
  );
}

/* --------------------------- Trip budget planner ---------------------- */

function TripsTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [draft, setDraft] = useState({ name: "", start: "", end: "", budget: "" });
  const [formError, setFormError] = useState("");

  const addTrip = () => {
    setFormError("");
    const budget = draft.budget.trim() === "" ? 0 : Number(draft.budget);
    if (!draft.name.trim()) {
      setFormError("Add a name for the trip.");
      return;
    }
    if (!Number.isFinite(budget) || budget < 0 || budget > 10_000_000) {
      setFormError("Enter a budget of 0 or more, up to 10,000,000.");
      return;
    }
    if (draft.start && !/^\d{4}-\d{2}-\d{2}$/.test(draft.start)) {
      setFormError("Choose a valid start date, or leave it blank.");
      return;
    }
    if (draft.end && !/^\d{4}-\d{2}-\d{2}$/.test(draft.end)) {
      setFormError("Choose a valid end date, or leave it blank.");
      return;
    }
    if (draft.start && draft.end && draft.end < draft.start) {
      setFormError("The end date must be on or after the start date.");
      return;
    }
    if (state.trips.length >= 100) {
      setFormError("You have 100 trips saved. Remove one before adding another.");
      return;
    }
    const trip: Trip = {
      id: uid("trip"),
      name: draft.name.trim().slice(0, 100),
      start: draft.start,
      end: draft.end,
      budget: Math.round(budget * 100) / 100,
      items: [],
    };
    update((current) => ({ ...current, trips: [trip, ...current.trips] }));
    setDraft({ name: "", start: "", end: "", budget: "" });
    toast("Trip added. Add costs as you plan.", "success");
  };

  return (
    <ToolCard
      title="Trip budget planner"
      description="Plan a spring break or weekend trip. Add your budget, then log costs by category to see what is left before you go."
      icon={<Plane className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Trip name" htmlFor="trip-name">
          <Input id="trip-name" value={draft.name} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setFormError(""); }} placeholder="e.g. Spring break" maxLength={100} />
        </Field>
        <Field label="Start date" htmlFor="trip-start" optional>
          <Input id="trip-start" type="date" value={draft.start} onChange={(event) => setDraft((current) => ({ ...current, start: event.target.value }))} />
        </Field>
        <Field label="End date" htmlFor="trip-end" optional>
          <Input id="trip-end" type="date" value={draft.end} onChange={(event) => setDraft((current) => ({ ...current, end: event.target.value }))} />
        </Field>
        <Field label="Budget (USD)" htmlFor="trip-budget">
          <Input id="trip-budget" type="number" min={0} step={0.01} inputMode="decimal" value={draft.budget} onChange={(event) => { setDraft((current) => ({ ...current, budget: event.target.value })); setFormError(""); }} placeholder="e.g. 400" />
        </Field>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3">
        <Button icon={<Plus className="h-4 w-4" />} onClick={addTrip}>Add trip</Button>
      </div>

      {state.trips.length > 0 && (
        <ul className="mt-5 space-y-4">
          {state.trips.map((trip) => <TripCard key={trip.id} trip={trip} update={update} />)}
        </ul>
      )}
    </ToolCard>
  );
}

function TripCard({ trip, update }: { trip: Trip; update: Update }) {
  const [draft, setDraft] = useState({ label: "", category: "Food" as string, amount: "" });
  const [error, setError] = useState("");
  const totals = tripTotals(trip.budget, trip.items.map((item) => item.amount));

  const updateTrip = (patch: Partial<Trip>) => {
    update((current) => ({ ...current, trips: current.trips.map((entry) => (entry.id === trip.id ? { ...entry, ...patch } : entry)) }));
  };

  const addItem = () => {
    setError("");
    const amount = Number(draft.amount);
    if (!draft.label.trim()) {
      setError("Add a short label, like Hostel or Bus tickets.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
      setError("Enter a cost greater than 0 and up to 1,000,000.");
      return;
    }
    if (trip.items.length >= 100) {
      setError("This trip has 100 costs. Remove one before adding another.");
      return;
    }
    const item: TripItem = { id: uid("tripitem"), label: draft.label.trim().slice(0, 80), category: draft.category, amount: Math.round(amount * 100) / 100 };
    updateTrip({ items: [...trip.items, item] });
    setDraft({ label: "", category: draft.category, amount: "" });
  };

  const dateLine = trip.start || trip.end ? `${trip.start ? plainDate(trip.start) : "Start not set"} – ${trip.end ? plainDate(trip.end) : "End not set"}` : "";

  return (
    <li className="rounded-2xl border border-line bg-paper/40 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-ink">{trip.name}</h3>
          {dateLine && <p className="mt-0.5 text-xs text-muted">{dateLine}</p>}
        </div>
        <DeleteButton label={`Delete trip ${trip.name}`} onClick={() => update((current) => ({ ...current, trips: current.trips.filter((entry) => entry.id !== trip.id) }))} />
      </div>

      <div className="mt-3">
        <ProgressBar value={Math.min(100, totals.percentUsed)} tone={totals.overBudget ? "danger" : "primary"} label={`${trip.name}: ${money(totals.total)} of ${money(trip.budget)}`} />
        <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
          <div><p className="text-muted">Budget</p><p className="mt-0.5 font-bold tabular-nums text-ink">{money(trip.budget)}</p></div>
          <div><p className="text-muted">Spent</p><p className="mt-0.5 font-bold tabular-nums text-ink">{money(totals.total)}</p></div>
          <div><p className="text-muted">{totals.remaining < 0 ? "Over" : "Left"}</p><p className={`mt-0.5 font-bold tabular-nums ${totals.remaining < 0 ? "text-danger" : "text-success"}`}>{money(Math.abs(totals.remaining))}</p></div>
        </div>
        {trip.budget <= 0 && <p className="mt-2 text-[11px] leading-relaxed text-muted">No budget set. Add a budget when you create a trip, or delete it and add one with a budget.</p>}
      </div>

      {trip.items.length > 0 && (
        <ul className="mt-3 divide-y divide-line/60 rounded-xl border border-line bg-surface px-3">
          {trip.items.map((item) => (
            <li key={item.id} className="flex items-center gap-2 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-ink">{item.label}</p>
                <p className="text-xs text-muted">{item.category}</p>
              </div>
              <span className="shrink-0 font-bold tabular-nums text-ink">{money(item.amount)}</span>
              <DeleteButton label={`Delete trip cost ${item.label}`} onClick={() => updateTrip({ items: trip.items.filter((entry) => entry.id !== item.id) })} />
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 grid gap-2 sm:grid-cols-12">
        <Input aria-label={`Cost label for ${trip.name}`} value={draft.label} onChange={(event) => { setDraft((current) => ({ ...current, label: event.target.value })); setError(""); }} placeholder="Cost label" className="!py-2 !text-sm sm:col-span-5" maxLength={80} />
        <Select aria-label={`Cost category for ${trip.name}`} value={draft.category} onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))} className="!py-2 !text-sm sm:col-span-3">
          {TRIP_CATEGORIES.map((name) => <option key={name} value={name}>{name}</option>)}
        </Select>
        <Input aria-label={`Cost amount for ${trip.name}`} type="number" min={0} step={0.01} inputMode="decimal" value={draft.amount} onChange={(event) => { setDraft((current) => ({ ...current, amount: event.target.value })); setError(""); }} placeholder="Amount $" className="!py-2 !text-sm sm:col-span-2" />
        <Button icon={<Plus className="h-4 w-4" />} onClick={addItem} className="!py-2 !text-sm sm:col-span-2">Add</Button>
      </div>
      {error && <p className="mt-1.5 text-xs text-danger" role="alert">{error}</p>}
    </li>
  );
}

/* --------------------------- Grocery unit prices ---------------------- */

function UnitPriceTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [draft, setDraft] = useState({ name: "", store: "", price: "", quantity: "", unit: "oz" });
  const [formError, setFormError] = useState("");
  const groups = useMemo(() => compareUnitPrices(state.unitPrices), [state.unitPrices]);
  const byId = useMemo(() => new Map(state.unitPrices.map((item) => [item.id, item])), [state.unitPrices]);

  const addEntry = () => {
    setFormError("");
    const price = Number(draft.price);
    const quantity = Number(draft.quantity);
    if (!draft.name.trim()) {
      setFormError("Add the item name, like Rice or Laundry detergent.");
      return;
    }
    if (!Number.isFinite(price) || price <= 0 || price > 1_000_000) {
      setFormError("Enter a price greater than 0 and up to 1,000,000.");
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
      setFormError("Enter a quantity greater than 0.");
      return;
    }
    if (!UNIT_OPTIONS.some((option) => option.value === draft.unit)) {
      setFormError("Choose a unit from the list.");
      return;
    }
    if (state.unitPrices.length >= MAX_ITEMS) {
      setFormError(`You have ${MAX_ITEMS} prices saved. Remove one before adding another.`);
      return;
    }
    const entry: UnitPriceItem = {
      id: uid("unit"),
      name: draft.name.trim().slice(0, 80),
      store: draft.store.trim().slice(0, 80) || "Store",
      price: Math.round(price * 100) / 100,
      quantity,
      unit: draft.unit,
    };
    update((current) => ({ ...current, unitPrices: [...current.unitPrices, entry] }));
    setDraft({ name: "", store: "", price: "", quantity: "", unit: draft.unit });
    toast("Price added.", "success");
  };

  return (
    <ToolCard
      title="Grocery price per unit"
      description="Compare the same item at different stores, even when the sizes use different units. Blue Book converts ounces, pounds, grams, and liquid measures to one base unit and marks the cheapest."
      icon={<Scale className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Item" htmlFor="unit-name" className="lg:col-span-2">
          <Input id="unit-name" value={draft.name} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setFormError(""); }} placeholder="e.g. Rice" maxLength={80} />
        </Field>
        <Field label="Store" htmlFor="unit-store">
          <Input id="unit-store" value={draft.store} onChange={(event) => setDraft((current) => ({ ...current, store: event.target.value }))} placeholder="e.g. Market" maxLength={80} />
        </Field>
        <Field label="Price (USD)" htmlFor="unit-price">
          <Input id="unit-price" type="number" min={0} step={0.01} inputMode="decimal" value={draft.price} onChange={(event) => { setDraft((current) => ({ ...current, price: event.target.value })); setFormError(""); }} placeholder="e.g. 3.99" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Size" htmlFor="unit-quantity">
            <Input id="unit-quantity" type="number" min={0} step={0.01} inputMode="decimal" value={draft.quantity} onChange={(event) => { setDraft((current) => ({ ...current, quantity: event.target.value })); setFormError(""); }} placeholder="e.g. 16" />
          </Field>
          <Field label="Unit" htmlFor="unit-unit">
            <Select id="unit-unit" value={draft.unit} onChange={(event) => setDraft((current) => ({ ...current, unit: event.target.value }))}>
              {UNIT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
          </Field>
        </div>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3">
        <Button icon={<Plus className="h-4 w-4" />} onClick={addEntry}>Add price</Button>
      </div>

      {groups.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-xs text-muted">No prices yet. Add the same item from two stores to compare.</p>
      ) : (
        <div className="mt-5 space-y-4">
          {groups.map((group) => {
            const validCount = group.rows.filter((row) => row.unitPrice !== null).length;
            return (
              <div key={`${group.name}-${group.rows[0]?.id ?? ""}`}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-ink">{group.name}</h3>
                  {validCount > 1 && group.bestUnitPrice !== null && (
                    <Pill tone="success">Best: {unitMoney(group.bestUnitPrice)} per {group.rows.find((row) => row.isBest)?.per ?? "unit"}</Pill>
                  )}
                </div>
                <ul className="space-y-2">
                  {group.rows.map((row) => {
                    const item = byId.get(row.id);
                    if (!item) return null;
                    return (
                      <li key={row.id} className="flex flex-col gap-1.5 rounded-xl border border-line bg-paper/30 px-3 py-2.5 sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-ink">{item.store}</p>
                          <p className="text-xs text-muted">{money(item.price)} for {item.quantity} {item.unit}</p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {row.unitPrice !== null && row.per ? (
                            <span className={`text-sm font-bold tabular-nums ${row.isBest && validCount > 1 ? "text-success" : "text-ink"}`}>
                              {unitMoney(row.unitPrice)} <span className="text-xs font-normal text-muted">per {row.per}</span>
                            </span>
                          ) : (
                            <span className="text-xs text-muted">Cannot compare this unit</span>
                          )}
                          {row.isBest && validCount > 1 && <Pill tone="success">Best</Pill>}
                          <DeleteButton label={`Delete price for ${item.name} at ${item.store}`} onClick={() => update((current) => ({ ...current, unitPrices: current.unitPrices.filter((entry) => entry.id !== item.id) }))} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          <p className="text-[11px] leading-relaxed text-muted">Weight is compared per ounce, liquids per fluid ounce, and countable items per item. Prices with a different unit type are kept in separate groups.</p>
        </div>
      )}
    </ToolCard>
  );
}

/* ------------------------------ Resale tracker ------------------------ */

function ResaleTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [draft, setDraft] = useState({ name: "", asking: "", platform: "", listedDate: dateKeyLocal() });
  const [formError, setFormError] = useState("");
  const sold = state.resale.filter((item) => item.status === "sold");
  const open = state.resale.filter((item) => item.status !== "sold");
  const soldTotal = sold.reduce((sum, item) => sum + item.asking, 0);
  const openTotal = open.reduce((sum, item) => sum + item.asking, 0);

  const updateItem = (id: string, patch: Partial<ResaleItem>) => {
    update((current) => ({ ...current, resale: current.resale.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  };

  const addItem = () => {
    setFormError("");
    const asking = Number(draft.asking);
    if (!draft.name.trim()) {
      setFormError("Add the item name.");
      return;
    }
    if (!Number.isFinite(asking) || asking <= 0 || asking > 100_000) {
      setFormError("Enter an asking price greater than 0 and up to 100,000.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.listedDate)) {
      setFormError("Choose a valid listed date.");
      return;
    }
    if (state.resale.length >= MAX_ITEMS) {
      setFormError(`You have ${MAX_ITEMS} items saved. Remove one before adding another.`);
      return;
    }
    const item: ResaleItem = {
      id: uid("resale"),
      name: draft.name.trim().slice(0, 100),
      asking: Math.round(asking * 100) / 100,
      listedDate: draft.listedDate,
      platform: draft.platform.trim().slice(0, 60),
      buyer: "",
      status: "listed",
    };
    update((current) => ({ ...current, resale: [item, ...current.resale] }));
    setDraft({ name: "", asking: "", platform: "", listedDate: dateKeyLocal() });
    toast("Item added to your resale list.", "success");
  };

  const copyListing = (item: ResaleItem) => {
    const text = `For sale: ${item.name} — ${money(item.asking)}.${item.status === "sold" ? " Sold." : " Message me if you are interested!"}`;
    void copyText(text, toast, "Listing text copied.");
  };

  return (
    <ToolCard
      title="Resale tracker"
      description="Keep track of old books, lamps, and furniture you want to sell. Mark items as listed, pending, or sold and see what you have made."
      icon={<Tags className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <StatTile label="Sold" value={money(soldTotal)} hint={`${sold.length} item${sold.length === 1 ? "" : "s"} sold`} />
        <StatTile label="Still listed" value={money(openTotal)} hint={`${open.length} item${open.length === 1 ? "" : "s"} open`} />
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Item" htmlFor="resale-name">
          <Input id="resale-name" value={draft.name} onChange={(event) => { setDraft((current) => ({ ...current, name: event.target.value })); setFormError(""); }} placeholder="e.g. Mini fridge" maxLength={100} />
        </Field>
        <Field label="Asking price (USD)" htmlFor="resale-asking">
          <Input id="resale-asking" type="number" min={0} step={0.01} inputMode="decimal" value={draft.asking} onChange={(event) => { setDraft((current) => ({ ...current, asking: event.target.value })); setFormError(""); }} placeholder="e.g. 45" />
        </Field>
        <Field label="Where listed" htmlFor="resale-platform" optional>
          <Input id="resale-platform" value={draft.platform} onChange={(event) => setDraft((current) => ({ ...current, platform: event.target.value }))} placeholder="e.g. Campus group chat" maxLength={60} />
        </Field>
        <Field label="Listed date" htmlFor="resale-date">
          <Input id="resale-date" type="date" value={draft.listedDate} onChange={(event) => { setDraft((current) => ({ ...current, listedDate: event.target.value })); setFormError(""); }} />
        </Field>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3">
        <Button icon={<Plus className="h-4 w-4" />} onClick={addItem}>Add item</Button>
      </div>

      {state.resale.length > 0 && (
        <ul className="mt-5 space-y-2">
          {state.resale.map((item) => (
            <li key={item.id} className="rounded-xl border border-line bg-paper/40 p-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{item.name}</p>
                  <p className="text-xs text-muted">{item.platform || "No platform set"} · listed {plainDate(item.listedDate)}{item.buyer ? ` · buyer: ${item.buyer}` : ""}</p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <EditNumber value={item.asking} onCommit={(next) => updateItem(item.id, { asking: next })} ariaLabel={`Asking price for ${item.name}`} className="!w-24 !py-2 !text-sm" min={0} max={100_000} />
                  <Select aria-label={`Sale status for ${item.name}`} value={item.status} className="!w-auto !py-2 !text-xs" onChange={(event) => updateItem(item.id, { status: event.target.value as ResaleStatus })}>
                    <option value="listed">Listed</option>
                    <option value="pending">Pending</option>
                    <option value="sold">Sold</option>
                  </Select>
                  <EditText value={item.buyer} onCommit={(next) => updateItem(item.id, { buyer: next.slice(0, 80) })} ariaLabel={`Buyer for ${item.name}`} placeholder="Buyer" className="!w-28 !py-2 !text-xs" maxLength={80} />
                  <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => copyListing(item)}>Copy listing</Button>
                  <DeleteButton label={`Delete resale item ${item.name}`} onClick={() => update((current) => ({ ...current, resale: current.resale.filter((entry) => entry.id !== item.id) }))} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </ToolCard>
  );
}

/* ============================ SCHOOL MONEY ============================ */

function SchoolSection({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  return (
    <div className="space-y-5">
      <BooksTool state={state} update={update} toast={toast} />
      <AidTool state={state} update={update} toast={toast} />
      <EssaysTool state={state} update={update} toast={toast} />
      <EmergencyFundTool state={state} update={update} toast={toast} />
    </div>
  );
}

/* --------------------------- Textbook prices -------------------------- */

function BooksTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [title, setTitle] = useState("");
  const [isbn, setIsbn] = useState("");
  const [formError, setFormError] = useState("");

  const addBook = () => {
    setFormError("");
    if (!title.trim()) {
      setFormError("Add a book title.");
      return;
    }
    if (state.books.length >= 200) {
      setFormError("You have 200 books saved. Remove one before adding another.");
      return;
    }
    const book: Book = { id: uid("book"), title: title.trim().slice(0, 160), isbn: isbn.trim().slice(0, 30), prices: [], asking: 0, saleStatus: "none" };
    update((current) => ({ ...current, books: [book, ...current.books] }));
    setTitle("");
    setIsbn("");
    toast("Book added. Add a few prices to compare stores.", "success");
  };

  return (
    <ToolCard
      title="Textbook prices and sell list"
      description="Add the prices you find for each textbook and Blue Book shows the lowest one and what you save. When the class is over, set an asking price and copy a listing for your old books."
      icon={<BookOpen className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Book title" htmlFor="book-title" className="sm:col-span-2">
          <Input id="book-title" value={title} onChange={(event) => { setTitle(event.target.value); setFormError(""); }} placeholder="e.g. Organic Chemistry" maxLength={160} />
        </Field>
        <Field label="ISBN" htmlFor="book-isbn" optional>
          <Input id="book-isbn" value={isbn} onChange={(event) => setIsbn(event.target.value)} placeholder="e.g. 978-…" maxLength={30} />
        </Field>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3">
        <Button icon={<Plus className="h-4 w-4" />} onClick={addBook}>Add book</Button>
      </div>

      {state.books.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-xs text-muted">No books yet. Add one above to compare prices or list it for sale.</p>
      ) : (
        <ul className="mt-5 space-y-4">
          {state.books.map((book) => (
            <BookCard key={book.id} book={book} update={update} toast={toast} />
          ))}
        </ul>
      )}
    </ToolCard>
  );
}

function BookCard({ book, update, toast }: { book: Book; update: Update; toast: Toast }) {
  const [offerDraft, setOfferDraft] = useState({ store: "", price: "" });
  const [offerError, setOfferError] = useState("");
  const comparison = compareBookPrices(book.prices);

  const updateBook = (patch: Partial<Book>) => {
    update((current) => ({ ...current, books: current.books.map((entry) => (entry.id === book.id ? { ...entry, ...patch } : entry)) }));
  };

  const addOffer = () => {
    setOfferError("");
    const price = Number(offerDraft.price);
    if (!offerDraft.store.trim()) {
      setOfferError("Add the store or seller name.");
      return;
    }
    if (!Number.isFinite(price) || price <= 0 || price > 1_000_000) {
      setOfferError("Enter a price greater than 0 and up to 1,000,000.");
      return;
    }
    if (book.prices.length >= 20) {
      setOfferError("This book has 20 prices saved. Remove one before adding another.");
      return;
    }
    const offer: BookPrice = { id: uid("price"), store: offerDraft.store.trim().slice(0, 80), price: Math.round(price * 100) / 100 };
    updateBook({ prices: [...book.prices, offer] });
    setOfferDraft({ store: "", price: "" });
  };

  const copyListing = () => {
    if (book.asking <= 0) {
      toast("Set an asking price first.", "info");
      return;
    }
    const lowestLine = comparison.lowest ? ` Lowest price I found is ${money(comparison.lowest.price)} at ${comparison.lowest.store}.` : "";
    const text = `For sale: ${book.title}${book.isbn ? ` (ISBN ${book.isbn})` : ""} — asking ${money(book.asking)}.${lowestLine}`;
    void copyText(text, toast, "Listing text copied.");
  };

  return (
    <li className="rounded-2xl border border-line bg-paper/40 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-ink">{book.title}</h3>
          {book.isbn && <p className="mt-0.5 text-xs text-muted">ISBN {book.isbn}</p>}
        </div>
        <DeleteButton label={`Delete book ${book.title}`} onClick={() => update((current) => ({ ...current, books: current.books.filter((entry) => entry.id !== book.id) }))} />
      </div>

      {comparison.lowest && comparison.highest ? (
        comparison.count === 1 ? (
          <p className="mt-2 text-xs leading-relaxed text-muted">One price so far: {money(comparison.lowest.price)} at {comparison.lowest.store}. Add another store to compare and see the savings.</p>
        ) : (
          <InlineNotice tone="success" className="mt-2">
            <strong className="font-semibold">Lowest: {money(comparison.lowest.price)} at {comparison.lowest.store}.</strong>{" "}
            {comparison.savings > 0 ? `That saves ${money(comparison.savings)} compared with the highest price (${money(comparison.highest.price)} at ${comparison.highest.store}).` : "Every store has the same price right now."}
          </InlineNotice>
        )
      ) : (
        <p className="mt-2 text-xs leading-relaxed text-muted">No prices yet. Add prices from your campus bookstore, a used copy, a rental, or an online seller.</p>
      )}

      {book.prices.length > 0 && (
        <ul className="mt-3 space-y-2">
          {book.prices.map((offer) => {
            const isLowest = comparison.lowest !== null && offer.price === comparison.lowest.price;
            return (
              <li key={offer.id} className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{offer.store}</span>
                {isLowest && comparison.count > 1 && <Pill tone="success">Lowest</Pill>}
                <span className="text-xs text-muted">$</span>
                <EditNumber value={offer.price} onCommit={(next) => updateBook({ prices: book.prices.map((entry) => (entry.id === offer.id ? { ...entry, price: next } : entry)) })} ariaLabel={`Price at ${offer.store}`} className="!w-24 !py-1.5 !text-sm" min={0} max={1_000_000} />
                <DeleteButton label={`Delete price at ${offer.store}`} onClick={() => updateBook({ prices: book.prices.filter((entry) => entry.id !== offer.id) })} />
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
        <Input aria-label={`Store name for ${book.title}`} value={offerDraft.store} onChange={(event) => { setOfferDraft((current) => ({ ...current, store: event.target.value })); setOfferError(""); }} placeholder="Store or seller" className="!py-2 !text-sm sm:flex-1" maxLength={80} />
        <Input aria-label={`Price for ${book.title}`} type="number" min={0} step={0.01} inputMode="decimal" value={offerDraft.price} onChange={(event) => { setOfferDraft((current) => ({ ...current, price: event.target.value })); setOfferError(""); }} placeholder="Price $" className="!py-2 !text-sm sm:!w-28" />
        <Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={addOffer}>Add price</Button>
      </div>
      {offerError && <p className="mt-1.5 text-xs text-danger" role="alert">{offerError}</p>}

      <div className="mt-4 border-t border-line pt-3">
        <p className="label">Sell this book</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted">Asking $</span>
            <EditNumber value={book.asking} onCommit={(next) => updateBook({ asking: next })} ariaLabel={`Asking price for ${book.title}`} className="!w-24 !py-2 !text-sm" min={0} max={100_000} />
          </div>
          <Select aria-label={`Sale status for ${book.title}`} value={book.saleStatus} className="!w-auto !py-2 !text-xs" onChange={(event) => updateBook({ saleStatus: event.target.value as SaleStatus })}>
            <option value="none">Not listed</option>
            <option value="listed">Listed for sale</option>
            <option value="sold">Sold</option>
          </Select>
          <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={copyListing}>Copy listing</Button>
        </div>
      </div>
    </li>
  );
}

/* ----------------------------- Aid reminders -------------------------- */

function AidTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [draft, setDraft] = useState({ label: "", date: "" });
  const [formError, setFormError] = useState("");
  const todayKey = dateKeyLocal();

  const updateReminder = (id: string, patch: Partial<AidReminder>) => {
    update((current) => ({ ...current, aidReminders: current.aidReminders.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  };

  const addReminder = () => {
    setFormError("");
    if (!draft.label.trim()) {
      setFormError("Add a short name for the aid deadline.");
      return;
    }
    if (draft.date && !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) {
      setFormError("Choose a valid date, or leave it blank.");
      return;
    }
    if (state.aidReminders.length >= 100) {
      setFormError("You have 100 aid reminders saved. Remove one before adding another.");
      return;
    }
    const reminder: AidReminder = { id: uid("aid"), label: draft.label.trim().slice(0, 120), date: draft.date, done: false };
    update((current) => ({ ...current, aidReminders: [...current.aidReminders, reminder] }));
    setDraft({ label: "", date: "" });
    toast("Aid reminder added.", "success");
  };

  const renew = (reminder: AidReminder) => {
    if (!reminder.date) return;
    const next = rollRecurringDate(reminder.date, todayKey);
    updateReminder(reminder.id, { date: next, done: false });
    toast(`Date rolled to ${plainDate(next)}.`, "success");
  };

  const sorted = [...state.aidReminders].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.date && b.date && a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.date && !b.date) return -1;
    if (!a.date && b.date) return 1;
    return 0;
  });

  return (
    <ToolCard
      title="FAFSA and financial aid reminders"
      description="Keep your aid dates in one place. Add your school's and your state's dates, mark each one done, and roll a date to next year when you finish it this cycle."
      icon={<Landmark className="h-4 w-4" />}
    >
      <InlineNotice tone="info" className="mb-3">
        Aid deadlines are different for every state and school, so the dates start blank. Check{" "}
        <a href="https://studentaid.gov" target="_blank" rel="noreferrer" className="link inline-flex items-center gap-0.5">studentaid.gov <ExternalLink className="h-3 w-3" aria-hidden="true" /></a>{" "}
        and your school's financial aid portal, then add the dates here.
      </InlineNotice>

      {sorted.length > 0 && (
        <ul className="space-y-2">
          {sorted.map((reminder) => {
            const days = reminder.date ? daysBetweenKeys(todayKey, reminder.date) : null;
            const status = reminder.done ? (
              <Pill tone="success">Done</Pill>
            ) : days === null ? (
              <Pill tone="muted">No date yet</Pill>
            ) : days < 0 ? (
              <Pill tone="danger">Passed</Pill>
            ) : days === 0 ? (
              <Pill tone="lemon">Due today</Pill>
            ) : days <= 14 ? (
              <Pill tone="lemon">In {days} day{days === 1 ? "" : "s"}</Pill>
            ) : (
              <Pill>In {days} days</Pill>
            );
            return (
              <li key={reminder.id} className="rounded-xl border border-line bg-paper/40 p-3">
                <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
                  <Checkbox
                    className="min-w-0 flex-1"
                    label={<span className={reminder.done ? "text-muted line-through" : ""}>{reminder.label}</span>}
                    checked={reminder.done}
                    onChange={(event) => updateReminder(reminder.id, { done: event.target.checked })}
                  />
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {status}
                    <Input
                      type="date"
                      aria-label={`Date for ${reminder.label}`}
                      value={reminder.date}
                      onChange={(event) => updateReminder(reminder.id, { date: event.target.value })}
                      className="!w-auto !py-1.5 !text-xs"
                    />
                    <Button size="sm" variant="ghost" onClick={() => renew(reminder)} disabled={!reminder.date}>Renew next year</Button>
                    <DeleteButton label={`Delete aid reminder ${reminder.label}`} onClick={() => update((current) => ({ ...current, aidReminders: current.aidReminders.filter((item) => item.id !== reminder.id) }))} />
                  </div>
                </div>
                {days !== null && days < 0 && !reminder.done && (
                  <p className="mt-1.5 text-[11px] text-muted">This date has passed. Update it if the deadline moved, or use “Renew next year” if you are done with this cycle.</p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Field label="Add a reminder" htmlFor="aid-label" className="sm:col-span-2">
          <Input id="aid-label" value={draft.label} onChange={(event) => { setDraft((current) => ({ ...current, label: event.target.value })); setFormError(""); }} placeholder="e.g. State grant deadline" maxLength={120} />
        </Field>
        <Field label="Date" htmlFor="aid-date" optional>
          <Input id="aid-date" type="date" value={draft.date} onChange={(event) => setDraft((current) => ({ ...current, date: event.target.value }))} />
        </Field>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3">
        <Button icon={<Plus className="h-4 w-4" />} onClick={addReminder}>Add reminder</Button>
      </div>
    </ToolCard>
  );
}

/* ------------------------- Scholarship essay library ------------------ */

function EssaysTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [draft, setDraft] = useState({ title: "", prompt: "", tags: "", text: "" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [search, setSearch] = useState("");

  const resetDraft = () => {
    setDraft({ title: "", prompt: "", tags: "", text: "" });
    setEditingId(null);
    setFormError("");
  };

  const startEdit = (essay: Essay) => {
    setEditingId(essay.id);
    setDraft({ title: essay.title, prompt: essay.prompt, tags: essay.tags, text: essay.text });
    setFormError("");
  };

  const saveEssay = () => {
    setFormError("");
    if (!draft.prompt.trim() && !draft.text.trim()) {
      setFormError("Add the scholarship prompt or some essay text before saving. A title alone is not enough.");
      return;
    }
    if (draft.text.length > 20_000) {
      setFormError("Essays and paragraphs can be up to 20,000 characters.");
      return;
    }
    if (!editingId && state.essays.length >= 200) {
      setFormError("You have 200 essays and paragraphs saved. Remove one before adding another.");
      return;
    }
    const essay: Essay = {
      id: editingId ?? uid("essay"),
      title: draft.title.trim().slice(0, 120) || "Untitled essay",
      prompt: draft.prompt.trim().slice(0, 1000),
      tags: draft.tags.trim().slice(0, 200),
      text: draft.text,
      updatedAt: new Date().toISOString(),
    };
    update((current) => ({
      ...current,
      essays: editingId ? current.essays.map((item) => (item.id === editingId ? essay : item)) : [essay, ...current.essays],
    }));
    toast(editingId ? "Essay updated." : "Essay saved.", "success");
    resetDraft();
  };

  const duplicate = (essay: Essay) => {
    if (state.essays.length >= 200) {
      toast("You have 200 essays and paragraphs saved. Remove one before duplicating.", "danger");
      return;
    }
    const copy: Essay = { ...essay, id: uid("essay"), title: `${essay.title} (copy)`.slice(0, 120), updatedAt: new Date().toISOString() };
    update((current) => ({ ...current, essays: [copy, ...current.essays] }));
    toast("Copy saved.", "success");
  };

  const remove = (essay: Essay) => {
    update((current) => ({ ...current, essays: current.essays.filter((item) => item.id !== essay.id) }));
    if (editingId === essay.id) resetDraft();
  };

  const query = search.trim().toLowerCase();
  const filtered = state.essays.filter((essay) => !query || `${essay.title} ${essay.prompt} ${essay.tags} ${essay.text}`.toLowerCase().includes(query));

  return (
    <ToolCard
      title="Scholarship essay reuse library"
      description="Save essays, intros, and paragraphs that worked. Search them, copy a section into a new application, or duplicate an essay to make a new version for another scholarship."
      icon={<FileText className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Title" htmlFor="essay-title">
          <Input id="essay-title" value={draft.title} onChange={(event) => { setDraft((current) => ({ ...current, title: event.target.value })); setFormError(""); }} placeholder="e.g. Why I want to teach" maxLength={120} />
        </Field>
        <Field label="Tags" htmlFor="essay-tags" optional hint="Separate with commas, like STEM, leadership, first-gen">
          <Input id="essay-tags" value={draft.tags} onChange={(event) => setDraft((current) => ({ ...current, tags: event.target.value }))} placeholder="STEM, leadership" maxLength={200} />
        </Field>
        <Field label="Prompt" htmlFor="essay-prompt" optional className="sm:col-span-2">
          <Input id="essay-prompt" value={draft.prompt} onChange={(event) => setDraft((current) => ({ ...current, prompt: event.target.value }))} placeholder="The scholarship question or prompt" maxLength={1000} />
        </Field>
        <Field label="Text" htmlFor="essay-text" className="sm:col-span-2" hint={`${wordCount(draft.text)} words · up to 20,000 characters`}>
          <Textarea id="essay-text" rows={6} value={draft.text} onChange={(event) => { setDraft((current) => ({ ...current, text: event.target.value })); setFormError(""); }} placeholder="Paste an essay, an opening story, or a reusable paragraph." maxLength={20_000} />
        </Field>
      </div>
      {formError && <InlineNotice tone="danger" className="mt-3">{formError}</InlineNotice>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button icon={<Plus className="h-4 w-4" />} onClick={saveEssay}>{editingId ? "Update essay" : "Save essay"}</Button>
        {editingId && <Button variant="ghost" size="sm" onClick={resetDraft}>Cancel edit</Button>}
      </div>

      <div className="mt-6">
        <SectionTitle title="Saved essays and paragraphs" description={`${state.essays.length} saved · ${wordCount(state.essays.map((essay) => essay.text).join(" "))} words in total`} />
        {state.essays.length > 0 && (
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <Input aria-label="Search saved essays" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by title, tag, or words" className="!py-2 !pl-9 !text-sm" maxLength={100} />
          </div>
        )}
        {state.essays.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-xs text-muted">Nothing saved yet. Paste an essay above to start your library.</p>
        ) : filtered.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line bg-paper/40 px-4 py-5 text-center text-xs text-muted">No saved essays match “{search.trim()}”.</p>
        ) : (
          <ul className="space-y-2">
            {filtered.map((essay) => {
              const tags = essay.tags.split(",").map((tag) => tag.trim()).filter(Boolean).slice(0, 8);
              return (
                <li key={essay.id} className="rounded-xl border border-line bg-paper/40 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-ink">{essay.title}</h3>
                      <p className="mt-0.5 text-[11px] text-muted">{wordCount(essay.text)} words · {essay.text.length.toLocaleString()} characters</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      <Button size="sm" variant="secondary" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => { if (essay.text.trim()) void copyText(essay.text, toast, "Essay text copied."); else toast("This essay has no text to copy yet.", "info"); }}>Copy</Button>
                      <Button size="sm" variant="ghost" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => duplicate(essay)}>Duplicate</Button>
                      <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => startEdit(essay)}>Edit</Button>
                      <DeleteButton label={`Delete essay ${essay.title}`} onClick={() => remove(essay)} />
                    </div>
                  </div>
                  {tags.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {tags.map((tag) => <Pill key={tag}>{tag}</Pill>)}
                    </div>
                  )}
                  {essay.prompt && <p className="mt-2 text-xs italic text-muted">Prompt: {essay.prompt}</p>}
                  {essay.text && <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-muted">{essay.text}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </ToolCard>
  );
}

/* ----------------------------- Emergency fund ------------------------- */

function EmergencyFundTool({ state, update, toast }: { state: MoneyToolsState; update: Update; toast: Toast }) {
  const [addDraft, setAddDraft] = useState("");
  const fund = state.emergencyFund;
  const plan = emergencyFundPlan(fund.target, fund.saved, fund.monthly);

  const setFund = (patch: Partial<MoneyToolsState["emergencyFund"]>) => {
    update((current) => ({ ...current, emergencyFund: { ...current.emergencyFund, ...patch } }));
  };

  const addToSaved = () => {
    const amount = Number(addDraft);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
      toast("Enter an amount greater than 0 to add.", "danger");
      return;
    }
    setFund({ saved: Math.min(100_000_000, Math.round((fund.saved + amount) * 100) / 100) });
    setAddDraft("");
    toast("Added to your emergency fund.", "success");
  };

  return (
    <ToolCard
      title="Emergency fund goal"
      description="Set a small safety cushion for a broken laptop, a clinic visit, or a trip home. Track what you have saved and how long the goal will take."
      icon={<PiggyBank className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <span className="label">Goal target (USD)</span>
          <EditNumber value={fund.target} onCommit={(next) => setFund({ target: next })} ariaLabel="Emergency fund target" className="!py-2 !text-sm" min={0} max={100_000_000} placeholder="e.g. 500" />
        </div>
        <div>
          <span className="label">Saved so far (USD)</span>
          <EditNumber value={fund.saved} onCommit={(next) => setFund({ saved: next })} ariaLabel="Saved so far" className="!py-2 !text-sm" min={0} max={100_000_000} placeholder="e.g. 120" />
        </div>
        <div>
          <span className="label">Monthly contribution (USD)</span>
          <EditNumber value={fund.monthly} onCommit={(next) => setFund({ monthly: next })} ariaLabel="Monthly contribution" className="!py-2 !text-sm" min={0} max={100_000_000} placeholder="e.g. 30" />
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-line bg-paper/40 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-ink">{plan.percent}% of goal</span>
          <span className="text-muted">{plan.done ? "Goal reached" : fund.target > 0 ? `${money(plan.remaining)} to go` : "No target set yet"}</span>
        </div>
        <ProgressBar className="mt-2" value={plan.percent} tone={plan.done ? "success" : "primary"} label={`Emergency fund: ${plan.percent}% of ${money(fund.target)}`} />
        <p className="mt-2 text-xs leading-relaxed text-muted">
          {plan.done
            ? "You reached your goal. Any extra can go toward your next target."
            : fund.target <= 0
              ? "Set a target to start tracking progress."
              : plan.months !== null
                ? `At ${money(fund.monthly)} a month, you would reach it in about ${plan.months} month${plan.months === 1 ? "" : "s"}.`
                : "Add a monthly amount to see how many months it will take."}
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            aria-label="Amount to add to your emergency fund"
            type="number"
            min={0}
            step={0.01}
            inputMode="decimal"
            value={addDraft}
            onChange={(event) => setAddDraft(event.target.value)}
            placeholder="Add to saved, e.g. 20"
            className="!py-2 !text-sm sm:!w-56"
          />
          <Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={addToSaved}>Add to saved</Button>
        </div>
      </div>
    </ToolCard>
  );
}

/* ================================ GUIDES ============================== */

function GuidesSection({ state, update }: { state: MoneyToolsState; update: Update }) {
  return (
    <div className="space-y-5">
      <CreditCardTool state={state} update={update} />
      <TaxGuideTool state={state} update={update} />
    </div>
  );
}

/* --------------------------- Credit card basics ----------------------- */

function CreditCardTool({ state, update }: { state: MoneyToolsState; update: Update }) {
  const doneCount = CREDIT_CARD_STEPS.filter((step) => state.creditChecklist[step.id]).length;
  const percent = Math.round((doneCount / CREDIT_CARD_STEPS.length) * 100);

  return (
    <ToolCard
      title="First credit card basics"
      description="A plain checklist for your first student or secured card. Open each line for the short version of what it means and why it matters."
      icon={<CreditCard className="h-4 w-4" />}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-ink">{doneCount} of {CREDIT_CARD_STEPS.length} checked</span>
        <Button size="sm" variant="ghost" onClick={() => update((current) => ({ ...current, creditChecklist: {} }))}>Reset checks</Button>
      </div>
      <ProgressBar className="mt-2" value={percent} tone={doneCount === CREDIT_CARD_STEPS.length ? "success" : "primary"} label={`Credit card checklist: ${doneCount} of ${CREDIT_CARD_STEPS.length} checked`} />

      <ul className="mt-4 space-y-2">
        {CREDIT_CARD_STEPS.map((step) => (
          <li key={step.id} className="rounded-xl border border-line bg-paper/40 p-3">
            <Checkbox
              label={step.label}
              description={step.detail}
              checked={Boolean(state.creditChecklist[step.id])}
              onChange={(event) => update((current) => ({ ...current, creditChecklist: { ...current.creditChecklist, [step.id]: event.target.checked } }))}
            />
          </li>
        ))}
      </ul>

      <div className="mt-4">
        <span className="label">Your notes</span>
        <EditTextarea
          value={state.creditNotes}
          onCommit={(next) => update((current) => ({ ...current, creditNotes: next.slice(0, 2000) }))}
          ariaLabel="Credit card notes"
          placeholder="Cards to compare, questions for the bank, or a planned monthly limit."
          maxLength={2000}
          rows={3}
        />
      </div>

      <InlineNotice tone="mock" className="mt-3">
        This is general education, not financial advice. Rates, fees, and protections differ by card and issuer. Read the terms and ask your bank or a campus financial coach before you sign up.
      </InlineNotice>
    </ToolCard>
  );
}

/* ------------------------------- Tax guide ---------------------------- */

function TaxGuideTool({ state, update }: { state: MoneyToolsState; update: Update }) {
  const doneCount = TAX_CHECKLIST.filter((step) => state.tax.checklist[step.id]).length;
  const tax = state.tax;

  const updateTax = (patch: Partial<TaxNotes>) => {
    update((current) => ({ ...current, tax: { ...current.tax, ...patch } }));
  };

  const toggleTaxStep = (id: string, checked: boolean) => {
    update((current) => ({ ...current, tax: { ...current.tax, checklist: { ...current.tax.checklist, [id]: checked } } }));
  };

  return (
    <ToolCard
      title="Tax forms for campus jobs"
      description="What the common tax forms are, when they show up, and a scratchpad for your own numbers. Simple words first; ask for help before you file anything tricky."
      icon={<FileText className="h-4 w-4" />}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {TAX_FORMS.map((form) => (
          <div key={form.form} className="rounded-xl border border-line bg-paper/40 p-3">
            <p className="text-sm font-bold text-ink">{form.form}</p>
            <p className="mt-1 text-xs leading-relaxed text-ink/80">{form.what}</p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">When: {form.when}</p>
          </div>
        ))}
      </div>

      <div className="mt-5">
        <SectionTitle title="Your tax checklist" description={`${doneCount} of ${TAX_CHECKLIST.length} checked`} />
        <ul className="space-y-2">
          {TAX_CHECKLIST.map((step) => (
            <li key={step.id} className="rounded-xl border border-line bg-paper/40 p-3">
              <Checkbox
                label={step.label}
                description={step.detail}
                checked={Boolean(tax.checklist[step.id])}
                onChange={(event) => toggleTaxStep(step.id, event.target.checked)}
              />
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-5">
        <SectionTitle title="Your numbers" description="A scratchpad only. Nothing here is filed, sent, or shared. Use your W-2 or last pay stub of the year." />
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <span className="label">Employer</span>
            <EditText
              value={tax.employer}
              onCommit={(next) => updateTax({ employer: next.slice(0, 100) })}
              ariaLabel="Employer name"
              placeholder="e.g. Campus dining hall"
              className="!py-2 !text-sm"
              maxLength={100}
            />
          </div>
          <div>
            <span className="label">Wages for the year (USD)</span>
            <EditText
              value={tax.wages}
              onCommit={(next) => updateTax({ wages: next.slice(0, 40) })}
              ariaLabel="Wages for the year"
              placeholder="e.g. 3200"
              type="number"
              className="!py-2 !text-sm"
              maxLength={40}
            />
          </div>
          <div>
            <span className="label">Tax withheld (USD)</span>
            <EditText
              value={tax.withheld}
              onCommit={(next) => updateTax({ withheld: next.slice(0, 40) })}
              ariaLabel="Tax withheld"
              placeholder="e.g. 120"
              type="number"
              className="!py-2 !text-sm"
              maxLength={40}
            />
          </div>
        </div>
        <div className="mt-3">
          <span className="label">Tax notes</span>
          <EditTextarea
            value={tax.notes}
            onCommit={(next) => updateTax({ notes: next.slice(0, 4000) })}
            ariaLabel="Tax notes"
            placeholder="Where your W-2 is, questions to ask, or the free file link you used."
            maxLength={4000}
            rows={3}
          />
        </div>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-muted">
        <a href="https://www.irs.gov/filing/free-file-do-your-federal-taxes-for-free" target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1">
          IRS Free File <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>{" "}
        may let you file federal taxes for free if your income is low enough.
      </p>

      <InlineNotice tone="mock" className="mt-3">
        <strong className="font-semibold">General information, not tax advice.</strong> Tax rules change, and international students and workers on a visa have special rules. Ask a tax professional, your school's financial aid office, or the international student office about your situation.
      </InlineNotice>
    </ToolCard>
  );
}

