import { describe, expect, it } from "vitest";
import {
  CREDIT_CARD_STEPS,
  TAX_CHECKLIST,
  TAX_FORMS,
  affordCheck,
  compareBookPrices,
  compareUnitPrices,
  emergencyFundPlan,
  habitCosts,
  nextYearKey,
  parseReceiptText,
  rollRecurringDate,
  splitBill,
  subscriptionMonthly,
  subscriptionTotals,
  tripTotals,
  unitKind,
  unitLabel,
  unitPrice,
  wordCount,
  type UnitPriceItem,
} from "../../apps/web/src/lib/moneyTools";

describe("receipt parsing", () => {
  it("reads merchant, total, and date from a typical receipt", () => {
    const text = [
      "Corner Market",
      "123 Main St",
      "Date: 12/21/2026",
      "Milk 4.29",
      "Bread 2.99",
      "Subtotal $7.28",
      "Tax $0.58",
      "TOTAL $7.86",
      "Visa $7.86",
    ].join("\n");
    expect(parseReceiptText(text, "2026-12-23")).toEqual({ merchant: "Corner Market", amount: 7.86, date: "2026-12-21" });
  });

  it("handles a grand total on its own line", () => {
    const text = "Campus Bookstore\nOrder 5512\nGrand total\n$42.50\n";
    const parsed = parseReceiptText(text, "2026-12-23");
    expect(parsed.amount).toBe(42.5);
    expect(parsed.merchant).toBe("Campus Bookstore");
    expect(parsed.date).toBe("2026-12-23");
  });

  it("reads a total without a dollar sign", () => {
    const text = "Dorm Cafe\nTOTAL 12.50\n";
    expect(parseReceiptText(text, "2026-12-23").amount).toBe(12.5);
  });

  it("ignores subtotal and tax lines and falls back to the largest charge", () => {
    expect(parseReceiptText("City Transit\nSubtotal $2.50\nTax $0.25\nFare $2.75\n", "2026-12-23").amount).toBe(2.75);
    const noTotal = "Quick Print\nCopies $3.00\nBinding $6.00\nCash $9.00";
    expect(parseReceiptText(noTotal, "2026-12-23").amount).toBe(6);
  });

  it("accepts ISO and day-first dates", () => {
    expect(parseReceiptText("Shop\n2026-11-02\nTotal $5.00", "2026-12-23").date).toBe("2026-11-02");
    expect(parseReceiptText("Shop\n21/12/2026\nTotal $5.00", "2026-12-23").date).toBe("2026-12-21");
  });

  it("returns nulls when the text does not look like a receipt", () => {
    const parsed = parseReceiptText("hello there\nno prices here", "2026-12-23");
    expect(parsed.amount).toBeNull();
    expect(parsed.merchant).toBe("hello there");
    expect(parsed.date).toBe("2026-12-23");
  });

  it("does not treat receipt headers as the merchant", () => {
    expect(parseReceiptText("RECEIPT\nThank you\nCorner Cafe\nTotal $9.75", "2026-12-23").merchant).toBe("Corner Cafe");
  });
});

describe("bill split", () => {
  const people = [
    { id: "a", name: "Maya", weight: 1 },
    { id: "b", name: "Devon", weight: 1 },
    { id: "c", name: "Lina", weight: 1 },
  ];

  it("splits evenly and adds up to the exact total", () => {
    const result = splitBill(100, people);
    expect(result.shares.map((share) => share.amount)).toEqual([33.34, 33.33, 33.33]);
    expect(result.shares.reduce((sum, share) => sum + share.amount, 0)).toBeCloseTo(100, 10);
    expect(result.remainder).toBe(0);
  });

  it("supports unequal weights", () => {
    const result = splitBill(900, [
      { id: "a", name: "Big room", weight: 2 },
      { id: "b", name: "Small room", weight: 1 },
    ]);
    expect(result.shares[0].amount).toBe(600);
    expect(result.shares[1].amount).toBe(300);
  });

  it("skips blank names and treats bad weights as 1", () => {
    const result = splitBill(50, [
      { id: "a", name: "You", weight: 0 },
      { id: "b", name: "   ", weight: 2 },
      { id: "c", name: "Sam", weight: Number.NaN },
    ]);
    expect(result.shares).toHaveLength(2);
    expect(result.shares[0].amount).toBe(25);
    expect(result.shares[1].amount).toBe(25);
  });

  it("handles no people or no total", () => {
    expect(splitBill(0, people).shares).toEqual([]);
    expect(splitBill(40, []).shares).toEqual([]);
  });
});

describe("afford check", () => {
  it("says when a purchase fits and what is left", () => {
    const result = affordCheck(12, 2, 40);
    expect(result.weekly).toBe(24);
    expect(result.monthly).toBe(104);
    expect(result.fits).toBe(true);
    expect(result.left).toBe(16);
    expect(result.weeksAtSafe).toBeNull();
  });

  it("says how far over a purchase is and how many weeks it takes", () => {
    const result = affordCheck(30, 2, 40);
    expect(result.weekly).toBe(60);
    expect(result.fits).toBe(false);
    expect(result.over).toBe(20);
    expect(result.weeksAtSafe).toBe(2);
  });

  it("returns a null verdict when no safe amount is set", () => {
    const result = affordCheck(10, 1, null);
    expect(result.fits).toBeNull();
    expect(result.weekly).toBe(10);
  });

  it("never says yes when the plan is already over", () => {
    const result = affordCheck(10, 1, -5);
    expect(result.fits).toBe(false);
    expect(result.over).toBe(15);
    expect(result.weeksAtSafe).toBeNull();
  });
});

describe("book price comparison", () => {
  it("finds the lowest and highest prices and the savings", () => {
    const result = compareBookPrices([
      { store: "Bookstore", price: 96 },
      { store: "Used online", price: 41.5 },
      { store: "Rental", price: 29.99 },
    ]);
    expect(result.lowest).toEqual({ store: "Rental", price: 29.99 });
    expect(result.highest).toEqual({ store: "Bookstore", price: 96 });
    expect(result.savings).toBe(66.01);
    expect(result.count).toBe(3);
  });

  it("handles one offer, ties, and empty lists", () => {
    expect(compareBookPrices([{ store: "Bookstore", price: 50 }]).savings).toBe(0);
    const tie = compareBookPrices([
      { store: "A", price: 20 },
      { store: "B", price: 20 },
    ]);
    expect(tie.savings).toBe(0);
    expect(tie.lowest?.price).toBe(20);
    expect(compareBookPrices([]).lowest).toBeNull();
    expect(compareBookPrices([{ store: "  ", price: 10 }]).count).toBe(0);
  });
});

describe("unit prices", () => {
  it("compares prices across compatible units", () => {
    expect(unitPrice(4, 16, "oz")).toBeCloseTo(0.25, 6);
    expect(unitPrice(3.2, 1, "lb")).toBeCloseTo(0.2, 6);
    expect(unitPrice(3.99, 1, "kg")).toBeCloseTo(unitPrice(3.99, 1000, "g") ?? Number.NaN, 6);
    expect(unitPrice(2.5, 1, "quart")).toBeCloseTo(unitPrice(2.5, 32, "fl oz") ?? Number.NaN, 6);
    expect(unitPrice(1.5, 1, "l")).toBeCloseTo(unitPrice(1.5, 1000, "ml") ?? Number.NaN, 6);
    expect(unitPrice(6, 12, "count")).toBeCloseTo(0.5, 6);
    expect(unitPrice(5, 2, "each")).toBeCloseTo(2.5, 6);
  });

  it("returns null for bad numbers or unknown units", () => {
    expect(unitPrice(4, 0, "oz")).toBeNull();
    expect(unitPrice(4, -2, "oz")).toBeNull();
    expect(unitPrice(Number.NaN, 2, "oz")).toBeNull();
    expect(unitPrice(4, 2, "handful")).toBeNull();
  });

  it("names unit kinds and base labels", () => {
    expect(unitKind("LB")).toBe("weight");
    expect(unitKind("gallon")).toBe("volume");
    expect(unitKind("ct")).toBe("count");
    expect(unitKind("scoop")).toBeNull();
    expect(unitLabel("kg")).toBe("oz");
    expect(unitLabel("l")).toBe("fl oz");
    expect(unitLabel("count")).toBe("count");
    expect(unitLabel("scoop")).toBeNull();
  });

  it("marks the cheapest entry per item and unit kind", () => {
    const items: UnitPriceItem[] = [
      { id: "1", name: "Rice", store: "Market", price: 4, quantity: 16, unit: "oz" },
      { id: "2", name: "rice", store: "Bulk store", price: 3.2, quantity: 1, unit: "lb" },
      { id: "3", name: "Rice", store: "Corner", price: 6, quantity: 3, unit: "lb" },
      { id: "4", name: "Rice", store: "Box", price: 2, quantity: 4, unit: "count" },
      { id: "5", name: "Rice", store: "Weird", price: 2, quantity: 1, unit: "scoop" },
    ];
    const groups = compareUnitPrices(items);
    const weightGroup = groups.find((group) => group.rows.some((row) => row.id === "1"));
    expect(weightGroup?.bestId).toBe("3");
    expect(weightGroup?.rows.find((row) => row.id === "1")?.isBest).toBe(false);
    expect(weightGroup?.rows.find((row) => row.id === "2")?.per).toBe("oz");
    expect(weightGroup?.bestUnitPrice).toBeCloseTo(0.125, 6);
    const countGroup = groups.find((group) => group.rows.some((row) => row.id === "4"));
    expect(countGroup?.bestId).toBe("4");
    expect(compareUnitPrices(items).find((group) => group.rows.some((row) => row.id === "5"))?.bestId).toBeNull();
  });

  it("ignores entries with blank names", () => {
    expect(compareUnitPrices([{ id: "1", name: " ", store: "X", price: 1, quantity: 1, unit: "oz" }])).toEqual([]);
  });
});

describe("trip budget", () => {
  it("adds items and shows what is left", () => {
    const result = tripTotals(500, [120, 85.5, 44.5]);
    expect(result.total).toBe(250);
    expect(result.remaining).toBe(250);
    expect(result.overBudget).toBe(false);
    expect(result.percentUsed).toBe(50);
  });

  it("flags an over-budget trip", () => {
    const result = tripTotals(100, [70, 60]);
    expect(result.total).toBe(130);
    expect(result.remaining).toBe(-30);
    expect(result.overBudget).toBe(true);
    expect(result.percentUsed).toBe(130);
  });

  it("ignores bad amounts and handles a zero budget", () => {
    expect(tripTotals(100, [20, -5, Number.NaN]).total).toBe(20);
    expect(tripTotals(0, []).percentUsed).toBe(0);
    expect(tripTotals(0, [10]).overBudget).toBe(true);
  });
});

describe("emergency fund plan", () => {
  it("shows progress and months to the goal", () => {
    const plan = emergencyFundPlan(600, 150, 75);
    expect(plan.remaining).toBe(450);
    expect(plan.percent).toBe(25);
    expect(plan.months).toBe(6);
    expect(plan.done).toBe(false);
  });

  it("rounds months up and marks a finished goal", () => {
    expect(emergencyFundPlan(500, 100, 150).months).toBe(3);
    const done = emergencyFundPlan(300, 320, 0);
    expect(done.done).toBe(true);
    expect(done.percent).toBe(100);
    expect(done.months).toBeNull();
  });

  it("handles no goal or no monthly amount", () => {
    expect(emergencyFundPlan(0, 100, 50).done).toBe(false);
    expect(emergencyFundPlan(0, 100, 50).percent).toBe(0);
    expect(emergencyFundPlan(400, 0, 0).months).toBeNull();
  });
});

describe("habit costs", () => {
  it("adds weekly, monthly, and semester totals", () => {
    const costs = habitCosts([
      { cost: 4.5, timesPerWeek: 4 },
      { cost: 3, timesPerWeek: 3 },
    ]);
    expect(costs.weekly).toBe(27);
    expect(costs.monthly).toBe(117);
    expect(costs.semester).toBe(405);
  });

  it("handles bad input and a custom semester length", () => {
    expect(habitCosts([{ cost: -5, timesPerWeek: 3 }, { cost: Number.NaN, timesPerWeek: 2 }]).weekly).toBe(0);
    expect(habitCosts([{ cost: 10, timesPerWeek: 1 }], 10).semester).toBe(100);
    expect(habitCosts([{ cost: 10, timesPerWeek: 1 }], 0).semester).toBe(150);
  });
});

describe("subscriptions", () => {
  it("normalizes monthly and yearly costs", () => {
    expect(subscriptionMonthly(120, "yearly")).toBe(10);
    expect(subscriptionMonthly(9.99, "monthly")).toBe(9.99);
    expect(subscriptionMonthly(-4, "monthly")).toBe(0);
  });

  it("totals active items and finds rarely used ones", () => {
    const totals = subscriptionTotals([
      { cost: 12, cycle: "monthly", usage: "often" },
      { cost: 120, cycle: "yearly", usage: "rarely" },
      { cost: 8, cycle: "monthly", usage: "rarely", cancelled: true },
    ]);
    expect(totals.monthly).toBe(22);
    expect(totals.yearly).toBe(264);
    expect(totals.cancelMonthly).toBe(10);
  });
});

describe("dates and text helpers", () => {
  it("rolls yearly dates forward", () => {
    expect(nextYearKey("2026-05-01")).toBe("2027-05-01");
    expect(nextYearKey("2024-02-29")).toBe("2025-02-28");
    expect(nextYearKey("not-a-date")).toBe("not-a-date");
    expect(rollRecurringDate("2026-12-31", "2026-12-23")).toBe("2026-12-31");
    expect(rollRecurringDate("2024-10-01", "2026-12-23")).toBe("2027-10-01");
    expect(rollRecurringDate("2026-10-01", "2026-12-23")).toBe("2027-10-01");
    expect(rollRecurringDate("", "2026-12-23")).toBe("");
  });

  it("counts words", () => {
    expect(wordCount("  My essay is well-written, and it's short.  ")).toBe(7);
    expect(wordCount("   ")).toBe(0);
  });
});

describe("guide content", () => {
  it("has unique checklist ids and useful entries", () => {
    for (const list of [CREDIT_CARD_STEPS, TAX_CHECKLIST]) {
      expect(list.length).toBeGreaterThanOrEqual(5);
      expect(new Set(list.map((step) => step.id)).size).toBe(list.length);
      for (const step of list) {
        expect(step.label.length).toBeGreaterThan(5);
        expect(step.detail.length).toBeGreaterThan(10);
      }
    }
    expect(TAX_FORMS.map((form) => form.form)).toEqual(["W-4", "W-2", "1098-T", "1040"]);
  });
});
