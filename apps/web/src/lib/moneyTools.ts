/* Pure helpers for the Money tools page. No DOM and no network here, so they are easy to test. */

import { dateKeyLocal } from "./collegeTools";

export function roundMoney(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

/* ------------------------------ Receipts ------------------------------ */

export interface ParsedReceipt {
  merchant: string;
  amount: number | null;
  date: string;
}

function validDateKey(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function findReceiptDate(text: string): string | null {
  const flat = text.replace(/\s+/g, " ");
  const yearFirst = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(flat);
  if (yearFirst) {
    const key = validDateKey(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]));
    if (key) return key;
  }
  const monthFirst = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(flat);
  if (monthFirst) {
    const rawYear = Number(monthFirst[3]);
    const year = monthFirst[3].length <= 2 ? 2000 + rawYear : rawYear;
    const first = Number(monthFirst[1]);
    const second = Number(monthFirst[2]);
    const key = validDateKey(year, first, second) ?? validDateKey(year, second, first);
    if (key) return key;
  }
  return null;
}

function receiptAmounts(line: string, requireCurrency: boolean): number[] {
  const amounts: number[] = [];
  const pattern = requireCurrency
    ? /\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/g
    : /\b(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})\b/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line))) {
    const value = Number(match[1].replace(/,/g, ""));
    if (Number.isFinite(value) && value > 0) amounts.push(value);
  }
  return amounts;
}

const TOTAL_LINE = /\b(grand\s+total|total\s+due|amount\s+due|balance\s+due|total|balance)\b/i;
const NOT_TOTAL_LINE = /\b(sub\s*-?total|subtotal|tax|tip|discount|savings|change|cash|items?|qty|quantity)\b/i;

/**
 * Pull a merchant, total, and date out of text read from a receipt photo.
 * Returns nulls when the text does not look like a receipt, so the student can type it in.
 */
export function parseReceiptText(text: string, todayKey: string = dateKeyLocal()): ParsedReceipt {
  const clean = (text ?? "").replace(/\r/g, "");
  const lines = clean
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  let amount: number | null = null;
  for (let index = lines.length - 1; index >= 0 && amount === null; index -= 1) {
    const line = lines[index];
    if (!TOTAL_LINE.test(line) || NOT_TOTAL_LINE.test(line)) continue;
    const own = receiptAmounts(line, true);
    if (own.length > 0) {
      amount = own[own.length - 1];
      break;
    }
    const plain = receiptAmounts(line, false);
    if (plain.length > 0) {
      amount = plain[plain.length - 1];
      break;
    }
    const next = lines[index + 1] ? receiptAmounts(lines[index + 1], true) : [];
    if (next.length > 0) {
      amount = next[0];
      break;
    }
  }
  if (amount === null) {
    const candidates: number[] = [];
    for (const line of lines) {
      if (/\b(cash|change|tip|discount|savings)\b/i.test(line)) continue;
      candidates.push(...receiptAmounts(line, true));
    }
    if (candidates.length > 0) amount = Math.max(...candidates);
  }
  if (amount !== null) {
    amount = roundMoney(amount);
    if (amount <= 0 || amount > 1_000_000) amount = null;
  }

  const skipMerchant = /^\s*(receipt|invoice|thank\s+you|welcome|date|time|order|cashier|tel|phone|www\.|http)/i;
  const merchantLine = lines.find((line) => /[a-z]{3,}/i.test(line) && !skipMerchant.test(line) && !/[$€£]/.test(line));
  const merchant = merchantLine ? merchantLine.slice(0, 80) : "";

  return { merchant, amount, date: findReceiptDate(clean) ?? todayKey };
}

/* ------------------------------ Bill split ---------------------------- */

export interface BillPerson {
  id: string;
  name: string;
  weight: number;
}

export interface BillShare {
  id: string;
  name: string;
  weight: number;
  amount: number;
}

/**
 * Split a total across people. Weights allow unequal shares (for example, a bigger room).
 * Shares are rounded to cents and adjusted so they add up to the exact total.
 */
export function splitBill(total: number, people: BillPerson[]): { shares: BillShare[]; totalAssigned: number; remainder: number } {
  const safeTotal = Math.max(0, Number.isFinite(total) ? total : 0);
  const valid = people
    .filter((person) => person.name.trim().length > 0)
    .map((person) => ({ ...person, weight: Number.isFinite(person.weight) && person.weight > 0 ? person.weight : 1 }));
  if (valid.length === 0 || safeTotal <= 0) {
    return { shares: [], totalAssigned: 0, remainder: roundMoney(safeTotal) };
  }
  const weightSum = valid.reduce((sum, person) => sum + person.weight, 0);
  const centsTotal = Math.round(safeTotal * 100);
  const split = valid.map((person) => ({
    id: person.id,
    name: person.name.trim(),
    weight: person.weight,
    cents: Math.round((centsTotal * person.weight) / weightSum),
  }));
  let diff = centsTotal - split.reduce((sum, person) => sum + person.cents, 0);
  const direction = diff >= 0 ? 1 : -1;
  let cursor = 0;
  let guard = 0;
  while (diff !== 0 && guard < 10_000) {
    split[cursor % split.length].cents += direction;
    diff -= direction;
    cursor += 1;
    guard += 1;
  }
  return {
    shares: split.map((person) => ({ id: person.id, name: person.name, weight: person.weight, amount: person.cents / 100 })),
    totalAssigned: roundMoney(safeTotal),
    remainder: 0,
  };
}

/* ------------------------------ Afford check -------------------------- */

export interface AffordResult {
  weekly: number;
  monthly: number;
  fits: boolean | null;
  left: number | null;
  over: number;
  weeksAtSafe: number | null;
}

/** Check a purchase against a weekly safe-to-spend amount. `fits` is null when no safe amount is set. */
export function affordCheck(amount: number, timesPerWeek: number, safePerWeek: number | null): AffordResult {
  const price = Math.max(0, Number.isFinite(amount) ? amount : 0);
  const times = Math.max(0, Number.isFinite(timesPerWeek) ? timesPerWeek : 0);
  const rawWeek = price * times;
  const weekly = roundMoney(rawWeek);
  const monthly = roundMoney((rawWeek * 52) / 12);
  if (safePerWeek === null || !Number.isFinite(safePerWeek)) {
    return { weekly, monthly, fits: null, left: null, over: 0, weeksAtSafe: null };
  }
  const safe = Math.max(0, safePerWeek);
  const fits = safePerWeek >= 0 && rawWeek <= safe + 0.004;
  return {
    weekly,
    monthly,
    fits,
    left: fits ? roundMoney(safe - rawWeek) : null,
    over: fits ? 0 : roundMoney(rawWeek - safePerWeek),
    weeksAtSafe: !fits && safe > 0 && rawWeek > 0 ? Math.ceil(rawWeek / safe) : null,
  };
}

/* ------------------------------ Book prices --------------------------- */

export interface PriceOffer {
  store: string;
  price: number;
}

export function compareBookPrices(prices: PriceOffer[]): {
  lowest: PriceOffer | null;
  highest: PriceOffer | null;
  savings: number;
  count: number;
} {
  const valid = prices.filter((offer) => offer.store.trim().length > 0 && Number.isFinite(offer.price) && offer.price >= 0);
  if (valid.length === 0) return { lowest: null, highest: null, savings: 0, count: 0 };
  const sorted = [...valid].sort((a, b) => a.price - b.price);
  const lowest = { store: sorted[0].store.trim(), price: sorted[0].price };
  const highest = { store: sorted[sorted.length - 1].store.trim(), price: sorted[sorted.length - 1].price };
  return { lowest, highest, savings: roundMoney(highest.price - lowest.price), count: valid.length };
}

/* ------------------------------ Unit prices --------------------------- */

export type UnitKind = "weight" | "volume" | "count";

interface UnitInfo {
  kind: UnitKind;
  factor: number;
  label: string;
}

const UNIT_INFO: Record<string, UnitInfo> = {
  oz: { kind: "weight", factor: 1, label: "oz" },
  lb: { kind: "weight", factor: 16, label: "oz" },
  g: { kind: "weight", factor: 1 / 28.349523125, label: "oz" },
  kg: { kind: "weight", factor: 1000 / 28.349523125, label: "oz" },
  "fl oz": { kind: "volume", factor: 1, label: "fl oz" },
  cup: { kind: "volume", factor: 8, label: "fl oz" },
  pint: { kind: "volume", factor: 16, label: "fl oz" },
  quart: { kind: "volume", factor: 32, label: "fl oz" },
  gallon: { kind: "volume", factor: 128, label: "fl oz" },
  ml: { kind: "volume", factor: 1 / 29.5735295625, label: "fl oz" },
  l: { kind: "volume", factor: 1000 / 29.5735295625, label: "fl oz" },
  count: { kind: "count", factor: 1, label: "count" },
  ct: { kind: "count", factor: 1, label: "count" },
  each: { kind: "count", factor: 1, label: "count" },
};

export const UNIT_OPTIONS: { value: string; label: string }[] = [
  { value: "oz", label: "oz" },
  { value: "lb", label: "lb" },
  { value: "g", label: "grams" },
  { value: "kg", label: "kg" },
  { value: "fl oz", label: "fl oz" },
  { value: "cup", label: "cups" },
  { value: "pint", label: "pints" },
  { value: "quart", label: "quarts" },
  { value: "gallon", label: "gallons" },
  { value: "ml", label: "mL" },
  { value: "l", label: "L" },
  { value: "count", label: "count / each" },
];

function unitDetails(unit: string): UnitInfo | null {
  return UNIT_INFO[unit.trim().toLowerCase()] ?? null;
}

export function unitKind(unit: string): UnitKind | null {
  return unitDetails(unit)?.kind ?? null;
}

/** The base unit used when comparing prices: ounces for weight, fluid ounces for volume, count for items. */
export function unitLabel(unit: string): string | null {
  return unitDetails(unit)?.label ?? null;
}

/** Price for one base unit (oz, fl oz, or count). Returns null for unknown units or bad numbers. */
export function unitPrice(price: number, quantity: number, unit: string): number | null {
  const info = unitDetails(unit);
  if (!info) return null;
  if (!Number.isFinite(price) || price < 0 || !Number.isFinite(quantity) || quantity <= 0) return null;
  return price / (quantity * info.factor);
}

export interface UnitPriceItem {
  id: string;
  name: string;
  store: string;
  price: number;
  quantity: number;
  unit: string;
}

export interface UnitPriceRow {
  id: string;
  unitPrice: number | null;
  per: string | null;
  isBest: boolean;
}

export interface UnitPriceGroup {
  name: string;
  bestId: string | null;
  bestUnitPrice: number | null;
  rows: UnitPriceRow[];
}

/** Group grocery entries by item and unit kind, and mark the cheapest one per group. */
export function compareUnitPrices(items: UnitPriceItem[]): UnitPriceGroup[] {
  const groups = new Map<string, UnitPriceItem[]>();
  for (const item of items) {
    const name = item.name.trim();
    if (!name) continue;
    const info = unitDetails(item.unit);
    const key = `${name.toLowerCase()}|${info ? info.kind : item.unit.trim().toLowerCase()}`;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  const result: UnitPriceGroup[] = [];
  for (const list of groups.values()) {
    const rows: UnitPriceRow[] = list.map((item) => {
      const info = unitDetails(item.unit);
      return { id: item.id, unitPrice: unitPrice(item.price, item.quantity, item.unit), per: info ? info.label : null, isBest: false };
    });
    let bestId: string | null = null;
    let bestUnitPrice: number | null = null;
    for (const row of rows) {
      if (row.unitPrice === null) continue;
      if (bestUnitPrice === null || row.unitPrice < bestUnitPrice - 1e-9) {
        bestUnitPrice = row.unitPrice;
        bestId = row.id;
      }
    }
    result.push({
      name: list[0].name.trim(),
      bestId,
      bestUnitPrice,
      rows: rows.map((row) => ({ ...row, isBest: row.id === bestId })),
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

/* ------------------------------- Trips -------------------------------- */

export function tripTotals(budget: number, amounts: number[]): { total: number; remaining: number; overBudget: boolean; percentUsed: number } {
  const safeBudget = Math.max(0, Number.isFinite(budget) ? budget : 0);
  const total = amounts.reduce((sum, value) => sum + (Number.isFinite(value) && value > 0 ? value : 0), 0);
  const percentUsed = safeBudget > 0 ? Math.round((total / safeBudget) * 1000) / 10 : total > 0 ? 100 : 0;
  return {
    total: roundMoney(total),
    remaining: roundMoney(safeBudget - total),
    overBudget: total > safeBudget + 1e-9,
    percentUsed,
  };
}

/* --------------------------- Emergency fund --------------------------- */

export function emergencyFundPlan(target: number, saved: number, monthly: number): { remaining: number; percent: number; months: number | null; done: boolean } {
  const goal = Math.max(0, Number.isFinite(target) ? target : 0);
  const have = Math.max(0, Number.isFinite(saved) ? saved : 0);
  const perMonth = Math.max(0, Number.isFinite(monthly) ? monthly : 0);
  const remaining = Math.max(0, goal - have);
  const percent = goal > 0 ? Math.min(100, Math.round((have / goal) * 100)) : 0;
  const done = goal > 0 && have >= goal;
  const months = remaining > 0 && perMonth > 0 ? Math.ceil(remaining / perMonth) : null;
  return { remaining: roundMoney(remaining), percent, months, done };
}

/* ------------------------------ Habits cost --------------------------- */

export function habitCosts(habits: { cost: number; timesPerWeek: number }[], weeksInSemester = 15): { weekly: number; monthly: number; semester: number } {
  const weekly = habits.reduce((sum, habit) => {
    const cost = Number.isFinite(habit.cost) ? Math.max(0, habit.cost) : 0;
    const times = Number.isFinite(habit.timesPerWeek) ? Math.max(0, habit.timesPerWeek) : 0;
    return sum + cost * times;
  }, 0);
  const weeks = Number.isFinite(weeksInSemester) && weeksInSemester > 0 ? weeksInSemester : 15;
  return { weekly: roundMoney(weekly), monthly: roundMoney((weekly * 52) / 12), semester: roundMoney(weekly * weeks) };
}

/* ---------------------------- Subscriptions --------------------------- */

export type SubscriptionCycle = "monthly" | "yearly";

export function subscriptionMonthly(cost: number, cycle: SubscriptionCycle): number {
  const safe = Number.isFinite(cost) ? Math.max(0, cost) : 0;
  return cycle === "yearly" ? safe / 12 : safe;
}

export function subscriptionTotals(
  items: { cost: number; cycle: SubscriptionCycle; cancelled?: boolean; usage?: string }[],
): { monthly: number; yearly: number; cancelMonthly: number } {
  let monthly = 0;
  let cancelMonthly = 0;
  for (const item of items) {
    if (item.cancelled) continue;
    const perMonth = subscriptionMonthly(item.cost, item.cycle);
    monthly += perMonth;
    if (item.usage === "rarely") cancelMonthly += perMonth;
  }
  return { monthly: roundMoney(monthly), yearly: roundMoney(monthly * 12), cancelMonthly: roundMoney(cancelMonthly) };
}

/* ------------------------------- Dates -------------------------------- */

export function nextYearKey(key: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return key;
  const year = Number(match[1]) + 1;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const lastDay = new Date(year, month, 0).getDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

/** Roll a yearly date (like FAFSA or a scholarship renewal) forward until it is today or later. */
export function rollRecurringDate(key: string, todayKey: string = dateKeyLocal()): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  let next = key;
  let guard = 0;
  while (next < todayKey && guard < 50) {
    next = nextYearKey(next);
    guard += 1;
  }
  return next;
}

/* -------------------------------- Text -------------------------------- */

export function wordCount(text: string): number {
  return (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

/* ------------------------------ Checklists ---------------------------- */

export interface ChecklistStep {
  id: string;
  label: string;
  detail: string;
}

export const CREDIT_CARD_STEPS: ChecklistStep[] = [
  { id: "report", label: "Check your credit reports for free", detail: "Use AnnualCreditReport.com. Look for accounts or addresses that are not yours and dispute mistakes." },
  { id: "terms", label: "Read the APR and the grace period", detail: "If you pay the full statement balance by the due date, you usually pay no interest. Interest starts on cash advances right away." },
  { id: "full", label: "Plan to pay the full statement balance", detail: "The minimum payment keeps the account open but interest adds up fast. Pay the full balance when you can." },
  { id: "autopay", label: "Set autopay for at least the minimum", detail: "Autopay for the full balance is best. At minimum, set it for the minimum payment so one busy week cannot cause a late fee." },
  { id: "utilization", label: "Keep your balance under 30% of the limit", detail: "On a $500 limit, that is $150 at most. A low balance on the statement date helps your credit score." },
  { id: "advances", label: "Skip cash advances and convenience checks", detail: "Cash advances often have a higher APR and a fee, and no grace period." },
  { id: "protect", label: "Protect your card and report a loss fast", detail: "Save the card issuer's phone number. Report a lost or stolen card right away; you are not responsible for unauthorized charges." },
  { id: "starter", label: "Start with a student or secured card", detail: "A student card or a secured card with a cash deposit is easier to get while you build credit. Use a prequalification check first." },
  { id: "repair", label: "Do not pay for credit repair", detail: "You can fix errors yourself for free. No company can remove accurate negative information from your report." },
];

export const TAX_FORMS: { form: string; what: string; when: string }[] = [
  { form: "W-4", what: "The form you give a new employer so they know how much federal tax to take out of each paycheck.", when: "When you start a job or your situation changes." },
  { form: "W-2", what: "The form your employer sends that shows your pay and the tax taken out for the year.", when: "Your employer should send it by the end of January." },
  { form: "1098-T", what: "The tuition statement from your school. It shows qualified tuition and scholarships or grants.", when: "Usually available from your student portal in January." },
  { form: "1040", what: "The federal tax return you file each year. If your income was low, you may still need to file to get withheld tax back.", when: "The usual deadline is April 15. An extension to file is not an extension to pay." },
];

export const TAX_CHECKLIST: ChecklistStep[] = [
  { id: "stubs", label: "Save every pay stub", detail: "A photo or PDF of each stub helps you check your W-2." },
  { id: "w2", label: "Check your W-2 and other forms for mistakes", detail: "Compare the pay and tax numbers with your last pay stub of the year." },
  { id: "school", label: "Download your 1098-T from the bursar", detail: "Ask the financial aid office if it is missing." },
  { id: "file", label: "File on time or request an extension", detail: "Use IRS Free File if you qualify. An extension only moves the filing date, not the payment date." },
  { id: "intl", label: "International students: ask the international office first", detail: "Rules for visa holders differ. Get help from your school before you file." },
];
