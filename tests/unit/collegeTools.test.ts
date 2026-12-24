import { describe, expect, it } from "vitest";
import {
  addDaysToKey,
  attendanceStats,
  budgetSummary,
  countInWeek,
  dateKeyLocal,
  dateKeyToDay,
  daysBetweenKeys,
  habitStreak,
  monthLabel,
  readingProgress,
  resetWeekIsStale,
  scholarshipDeadline,
  shiftMonth,
  sortTasks,
  taskCounts,
  taskDueState,
  weekStartKey,
  daysInMonth,
  type BudgetTransaction,
  type TaskItem,
} from "../../apps/web/src/lib/collegeTools";
import { buildKickstartFocus, buildKickstartIdeas, pickKickstart } from "../../apps/web/src/lib/kickstart";
import { buildExamPlan, examPlanMinutes, type ExamTopic } from "../../apps/web/src/lib/examPlan";
import { computeSleepHours, defaultSleepDate, sleepQualityLabel, sleepSummary, type SleepEntry } from "../../apps/web/src/lib/sleep";

/* ----------------------------- Date helpers --------------------------- */

describe("date helpers", () => {
  it("formats a local date key", () => {
    expect(dateKeyLocal(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("parses valid keys and rejects impossible dates", () => {
    expect(dateKeyToDay("1970-01-01")).toBe(0);
    expect(dateKeyToDay("2026-02-30")).toBeNull();
    expect(dateKeyToDay("not-a-date")).toBeNull();
    expect(dateKeyToDay("2026-2-3")).toBeNull();
  });

  it("adds days across month and year boundaries", () => {
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToKey("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDaysToKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDaysToKey("bad", 1)).toBe("bad");
  });

  it("counts whole days between keys", () => {
    expect(daysBetweenKeys("2026-12-23", "2026-12-30")).toBe(7);
    expect(daysBetweenKeys("2026-12-23", "2026-12-20")).toBe(-3);
    expect(daysBetweenKeys("2026-12-23", "bad")).toBeNull();
  });

  it("finds the Monday that starts the local week", () => {
    expect(weekStartKey(new Date(2026, 11, 23))).toBe("2026-12-21"); // Wednesday
    expect(weekStartKey(new Date(2026, 11, 21))).toBe("2026-12-21"); // Monday
    expect(weekStartKey(new Date(2026, 11, 27))).toBe("2026-12-21"); // Sunday
    expect(weekStartKey(new Date(2026, 11, 28))).toBe("2026-12-28"); // next Monday
  });

  it("marks a weekly reset as stale when the week changes", () => {
    const wednesday = new Date(2026, 11, 23, 10);
    expect(resetWeekIsStale("2026-12-21", wednesday)).toBe(false);
    expect(resetWeekIsStale("2026-12-14", wednesday)).toBe(true);
    expect(resetWeekIsStale(null, wednesday)).toBe(true);
  });
});

/* --------------------------- Daily kickstart -------------------------- */

describe("daily kickstart prompt", () => {
  const morning = new Date(2026, 11, 23, 9, 0);

  it("includes everyday prompts like clean your room and study for your test", () => {
    const ideas = buildKickstartIdeas({ now: morning });
    const titles = ideas.map((idea) => idea.title);
    expect(titles).toContain("Clean your room for 10 minutes");
    expect(titles).toContain("Study for your test for 25 minutes");
    expect(ideas).toHaveLength(11);
    expect(ideas.every((idea) => idea.title.length > 0 && idea.detail.length > 0 && idea.path.startsWith("/"))).toBe(true);
  });

  it("always picks an everyday prompt as the main idea, even with due cards or a near deadline", () => {
    const startAt = new Date(2026, 11, 26, 10, 0).toISOString();
    const input = { now: morning, dueCards: 12, nextDeadline: { title: "Biology Midterm", startAt, type: "exam" } };
    const daily = buildKickstartIdeas(input);
    for (let offset = 0; offset < daily.length; offset += 1) {
      const picked = pickKickstart({ ...input, offset });
      expect(daily.map((idea) => idea.id)).toContain(picked.id);
      expect(picked.id).not.toMatch(/^(deadline-|due-cards$)/);
    }
  });

  it("rotates through every everyday prompt when tapping Another idea", () => {
    const ideas = buildKickstartIdeas({ now: morning });
    const ids = new Set<string>();
    for (let offset = 0; offset < ideas.length; offset += 1) ids.add(pickKickstart({ now: morning, offset }).id);
    expect(ids.size).toBe(ideas.length);
    expect(pickKickstart({ now: morning, offset: ideas.length }).id).toBe(ideas[0].id);
    expect(pickKickstart({ now: morning, offset: -3 }).id).toBe(ideas[0].id);
  });

  it("keeps the same prompt for the same date and offset across the day", () => {
    const evening = new Date(2026, 11, 23, 21, 0);
    expect(pickKickstart({ now: morning, offset: 2 }).id).toBe(pickKickstart({ now: evening, offset: 2 }).id);
  });

  it("shows a near exam and due cards as focus items", () => {
    const startAt = new Date(2026, 11, 26, 10, 0).toISOString();
    const focus = buildKickstartFocus({ now: morning, dueCards: 12, nextDeadline: { title: "Biology Midterm", startAt, type: "exam" } });
    expect(focus.map((idea) => idea.id)).toEqual(["deadline-exam", "due-cards"]);
    expect(focus[0].title).toBe("Study for Biology Midterm");
    expect(focus[0].path).toBe("/exams");
    expect(focus[1].title).toBe("Review 12 due cards");
  });

  it("shows due cards as a focus item when there is no near deadline", () => {
    const farAway = new Date(2027, 1, 15, 10, 0).toISOString();
    const focus = buildKickstartFocus({ now: morning, dueCards: 2, nextDeadline: { title: "Far Essay", startAt: farAway, type: "assignment" } });
    expect(focus.map((idea) => idea.id)).toEqual(["due-cards"]);
    expect(focus[0].title).toBe("Review 2 due cards");
    expect(focus[0].path).toBe("/flashcards");
  });

  it("turns a near non-exam deadline into a small start", () => {
    const startAt = new Date(2026, 11, 24, 17, 0).toISOString();
    const focus = buildKickstartFocus({ now: morning, nextDeadline: { title: "Lab Report", startAt, type: "assignment" } });
    expect(focus).toHaveLength(1);
    expect(focus[0].id).toBe("deadline-work");
    expect(focus[0].title).toBe("Make a start on Lab Report");
    expect(focus[0].detail).toContain("tomorrow");
  });

  it("ignores invalid or far deadlines and returns no focus items when nothing is due", () => {
    expect(buildKickstartFocus({ now: morning })).toEqual([]);
    expect(buildKickstartFocus({ now: morning, nextDeadline: { title: "Broken", startAt: "not-a-date" } })).toEqual([]);
    const farAway = new Date(2027, 1, 15, 10, 0).toISOString();
    expect(buildKickstartFocus({ now: morning, nextDeadline: { title: "Far Essay", startAt: farAway, type: "assignment" } })).toEqual([]);
  });
});

/* -------------------------------- To-dos ------------------------------ */

function task(overrides: Partial<TaskItem>): TaskItem {
  return {
    id: "task-1",
    title: "Task",
    kind: "other",
    course: "",
    dueDate: "",
    priority: "medium",
    minutes: null,
    notes: "",
    done: false,
    createdAt: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

describe("to-do helpers", () => {
  const today = "2026-12-23";

  it("classifies due states", () => {
    expect(taskDueState({ done: true, dueDate: "2026-12-20" }, today)).toBe("done");
    expect(taskDueState({ done: false, dueDate: "" }, today)).toBe("none");
    expect(taskDueState({ done: false, dueDate: "2026-12-22" }, today)).toBe("overdue");
    expect(taskDueState({ done: false, dueDate: "2026-12-23" }, today)).toBe("today");
    expect(taskDueState({ done: false, dueDate: "2026-12-24" }, today)).toBe("upcoming");
  });

  it("sorts overdue, today, upcoming, no date, then done, with priority inside a group", () => {
    const tasks = [
      task({ id: "done", done: true, dueDate: "2026-12-20" }),
      task({ id: "today-low", dueDate: "2026-12-23", priority: "low" }),
      task({ id: "today-high", dueDate: "2026-12-23", priority: "high" }),
      task({ id: "overdue-late", dueDate: "2026-12-22" }),
      task({ id: "overdue-early", dueDate: "2026-12-21" }),
      task({ id: "upcoming", dueDate: "2026-12-25" }),
      task({ id: "none", dueDate: "" }),
    ];
    expect(sortTasks(tasks, today).map((item) => item.id)).toEqual([
      "overdue-early", "overdue-late", "today-high", "today-low", "upcoming", "none", "done",
    ]);
  });

  it("counts open, due today, overdue, and done tasks", () => {
    const counts = taskCounts([
      task({ id: "a", dueDate: "2026-12-23" }),
      task({ id: "b", dueDate: "2026-12-21" }),
      task({ id: "c", dueDate: "2026-12-30" }),
      task({ id: "d", done: true, dueDate: "2026-12-21" }),
    ], today);
    expect(counts).toEqual({ open: 3, dueToday: 1, overdue: 1, done: 1 });
  });
});

/* ------------------------------ Attendance ---------------------------- */

describe("attendance stats", () => {
  it("returns no rate before any class is held", () => {
    expect(attendanceStats({ attended: 0, missed: 0, allowedAbsences: 4 })).toMatchObject({ held: 0, rate: null, remaining: 4, status: "ok" });
  });

  it("computes rate and remaining absences", () => {
    const stats = attendanceStats({ attended: 12, missed: 2, allowedAbsences: 5 });
    expect(stats.held).toBe(14);
    expect(stats.rate).toBeCloseTo(85.714, 2);
    expect(stats.remaining).toBe(3);
    expect(stats.missedOver).toBe(0);
    expect(stats.status).toBe("ok");
  });

  it("warns at one absence left, hits the limit at the limit, and flags over-limit", () => {
    expect(attendanceStats({ attended: 10, missed: 4, allowedAbsences: 5 }).status).toBe("watch");
    expect(attendanceStats({ attended: 10, missed: 5, allowedAbsences: 5 }).status).toBe("limit");
    const over = attendanceStats({ attended: 10, missed: 7, allowedAbsences: 5 });
    expect(over.status).toBe("over");
    expect(over.remaining).toBe(0);
    expect(over.missedOver).toBe(2);
  });

  it("leaves the status neutral when no limit is set", () => {
    const stats = attendanceStats({ attended: 3, missed: 9, allowedAbsences: null });
    expect(stats.hasLimit).toBe(false);
    expect(stats.remaining).toBeNull();
    expect(stats.status).toBe("none");
    expect(stats.rate).toBe(25);
  });
});

/* -------------------------------- Budget ------------------------------ */

function tx(id: string, amount: number, category: string, date: string): BudgetTransaction {
  return { id, amount, category, note: "", date };
}

describe("budget helpers", () => {
  it("shifts months across year boundaries and formats labels", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(monthLabel("2026-12")).toBe("December 2026");
    expect(daysInMonth("2024-02")).toBe(29);
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("2026-12")).toBe(31);
  });

  it("sums the selected month, savings, and safe-to-spend", () => {
    const summary = budgetSummary({
      transactions: [
        tx("1", 100, "Food & groceries", "2026-12-02"),
        tx("2", 50, "Transport", "2026-12-10"),
        tx("3", 30, "Transport", "2026-12-11"),
        tx("4", 500, "Rent & housing", "2026-11-30"),
        tx("5", 0, "Food & groceries", "2026-12-12"),
        tx("6", -20, "Food & groceries", "2026-12-13"),
      ],
      month: "2026-12",
      income: 1000,
      savingsGoal: 200,
      categoryLimits: { "Food & groceries": 80, Transport: 100 },
      today: new Date(2026, 11, 23, 12),
    });
    expect(summary.spent).toBe(180);
    expect(summary.remaining).toBe(820);
    expect(summary.afterSavings).toBe(620);
    expect(summary.weeksLeft).toBe(2); // Dec 23-31 is 9 days, rounded up to 2 weeks
    expect(summary.safePerWeek).toBe(310);
    expect(summary.transactions.map((item) => item.id)).toEqual(["3", "2", "1"]);
    const food = summary.categories.find((item) => item.name === "Food & groceries");
    expect(food).toMatchObject({ spent: 100, limit: 80 });
    expect(food?.share).toBeCloseTo(100 / 180, 5);
    expect(summary.overBudgetCategories).toEqual(["Food & groceries"]);
  });

  it("returns no safe-to-spend for a past month", () => {
    const summary = budgetSummary({
      transactions: [tx("1", 300, "Food & groceries", "2026-11-05")],
      month: "2026-11",
      income: 900,
      savingsGoal: 100,
      categoryLimits: {},
      today: new Date(2026, 11, 23, 12),
    });
    expect(summary.spent).toBe(300);
    expect(summary.weeksLeft).toBe(0);
    expect(summary.safePerWeek).toBeNull();
    expect(summary.afterSavings).toBe(500);
  });

  it("uses the full month for a future month and can go negative", () => {
    const summary = budgetSummary({
      transactions: [tx("1", 1200, "Other", "2027-01-03")],
      month: "2027-01",
      income: 1000,
      savingsGoal: 100,
      categoryLimits: { Other: 500 },
      today: new Date(2026, 11, 23, 12),
    });
    expect(summary.weeksLeft).toBe(5); // 31 days -> ceil(31/7) = 5
    expect(summary.afterSavings).toBe(-300);
    expect(summary.safePerWeek).toBe(-60);
    expect(summary.overBudgetCategories).toEqual(["Other"]);
  });
});

/* ---------------------------- Scholarships ---------------------------- */

describe("scholarship deadlines", () => {
  const today = "2026-12-23";
  it("handles a missing or invalid deadline", () => {
    expect(scholarshipDeadline("", today)).toEqual({ daysLeft: null, passed: false, urgent: false, label: "No deadline set" });
  });

  it("labels passed deadlines", () => {
    const result = scholarshipDeadline("2026-12-22", today);
    expect(result.passed).toBe(true);
    expect(result.urgent).toBe(false);
    expect(result.daysLeft).toBe(-1);
  });

  it("marks today, tomorrow, and the next 7 days as urgent", () => {
    expect(scholarshipDeadline("2026-12-23", today)).toMatchObject({ label: "Due today", urgent: true });
    expect(scholarshipDeadline("2026-12-24", today)).toMatchObject({ label: "Due tomorrow", urgent: true });
    expect(scholarshipDeadline("2026-12-30", today)).toMatchObject({ daysLeft: 7, label: "Due in 7 days", urgent: true });
    expect(scholarshipDeadline("2026-12-31", today)).toMatchObject({ daysLeft: 8, label: "Due in 8 days", urgent: false, passed: false });
  });
});

/* ------------------------------ Readings ------------------------------ */

describe("reading progress", () => {
  it("tracks pages, percent, and pages left", () => {
    expect(readingProgress({ currentPage: 24, totalPages: 48, finished: false })).toEqual({ percent: 50, pagesLeft: 24, status: "reading" });
    expect(readingProgress({ currentPage: 0, totalPages: 30, finished: false })).toEqual({ percent: 0, pagesLeft: 30, status: "not-started" });
    expect(readingProgress({ currentPage: 30, totalPages: 30, finished: false })).toEqual({ percent: 100, pagesLeft: 0, status: "done" });
    expect(readingProgress({ currentPage: 99, totalPages: 30, finished: false })).toMatchObject({ percent: 100, pagesLeft: 0, status: "done" });
    expect(readingProgress({ currentPage: 10, totalPages: 30, finished: true })).toMatchObject({ percent: 33, status: "done" });
  });

  it("counts logged pages when no total is set", () => {
    expect(readingProgress({ currentPage: 0, totalPages: null, finished: false })).toEqual({ percent: null, pagesLeft: null, status: "not-started" });
    expect(readingProgress({ currentPage: 12, totalPages: null, finished: false })).toEqual({ percent: null, pagesLeft: null, status: "reading" });
    expect(readingProgress({ currentPage: 0, totalPages: null, finished: true })).toEqual({ percent: null, pagesLeft: null, status: "done" });
    expect(readingProgress({ currentPage: 5, totalPages: 0, finished: false })).toMatchObject({ percent: null, status: "reading" });
  });
});

/* ------------------------- Habits and routines ------------------------ */

describe("habit helpers", () => {
  const today = "2026-12-23";

  it("counts a streak that includes today", () => {
    expect(habitStreak(["2026-12-21", "2026-12-22", "2026-12-23"], today)).toBe(3);
  });

  it("keeps a streak alive through yesterday when today is not checked yet", () => {
    expect(habitStreak(["2026-12-20", "2026-12-21", "2026-12-22"], today)).toBe(3);
  });

  it("stops at a missed day and ignores future dates", () => {
    expect(habitStreak(["2026-12-20", "2026-12-22"], today)).toBe(1);
    expect(habitStreak(["2026-12-23", "2026-12-24"], today)).toBe(1);
    expect(habitStreak([], today)).toBe(0);
  });

  it("counts checks inside the Monday-based week only", () => {
    const week = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-27", "2026-12-28", "2026-12-20"];
    expect(countInWeek(week, "2026-12-21")).toBe(4);
    expect(countInWeek(week, "2026-12-28")).toBe(1);
    expect(countInWeek(week, "bad")).toBe(0);
  });
});

/* ----------------------------- Exam planner --------------------------- */

function topic(id: string, name: string, confidence: ExamTopic["confidence"], done = false): ExamTopic {
  return { id, name, confidence, done };
}

describe("exam study plan", () => {
  const today = "2026-12-23";

  it("returns an empty plan for a past exam or a finished topic list", () => {
    expect(buildExamPlan({ date: "2026-12-20", hoursPerDay: 2, topics: [topic("a", "Cells", "low")] }, today)).toEqual([]);
    expect(buildExamPlan({ date: "2027-01-10", hoursPerDay: 2, topics: [topic("a", "Cells", "low", true)] }, today)).toEqual([]);
    expect(buildExamPlan({ date: "not-a-date", hoursPerDay: 2, topics: [topic("a", "Cells", "low")] }, today)).toEqual([]);
  });

  it("plans only the final 14 days before the exam", () => {
    const plan = buildExamPlan({
      date: "2027-01-12", // 20 days after Dec 23
      hoursPerDay: 1,
      topics: [topic("a", "Cells", "low"), topic("b", "Genetics", "high")],
    }, today);
    expect(plan).toHaveLength(14);
    expect(plan[0].date).toBe("2026-12-29");
    expect(plan[plan.length - 1].date).toBe("2027-01-11");
    expect(plan.every((day) => day.totalMinutes === 60)).toBe(true);
    expect(examPlanMinutes(plan)).toBe(840);
  });

  it("gives weaker topics more minutes and leaves out done topics", () => {
    const plan = buildExamPlan({
      date: "2026-12-26",
      hoursPerDay: 2,
      topics: [topic("low", "Weak topic", "low"), topic("mid", "Middle topic", "medium"), topic("high", "Strong topic", "high"), topic("done", "Finished topic", "low", true)],
    }, today);
    const minutes = new Map<string, number>();
    for (const day of plan) {
      for (const block of day.blocks) minutes.set(block.topicId, (minutes.get(block.topicId) ?? 0) + block.minutes);
    }
    expect([...minutes.keys()].sort()).toEqual(["high", "low", "mid"]);
    expect(minutes.get("low")!).toBeGreaterThan(minutes.get("mid")!);
    expect(minutes.get("mid")!).toBeGreaterThan(minutes.get("high")!);
    expect([...minutes.values()].reduce((sum, value) => sum + value, 0)).toBe(3 * 120);
    expect(plan[plan.length - 1].date).toBe("2026-12-25");
  });

  it("puts all planned minutes on the weakest topics when time is short", () => {
    const plan = buildExamPlan({
      date: "2026-12-24",
      hoursPerDay: 0.25, // clamped to 15 minutes
      topics: [topic("h1", "Strong one", "high"), topic("l1", "Weak one", "low"), topic("m1", "Middle one", "medium"), topic("m2", "Middle two", "medium"), topic("h2", "Strong two", "high")],
    }, today);
    const minutes = new Map<string, number>();
    for (const day of plan) for (const block of day.blocks) minutes.set(block.topicId, (minutes.get(block.topicId) ?? 0) + block.minutes);
    expect(minutes.get("l1")).toBe(5);
    expect([...minutes.values()].reduce((sum, value) => sum + value, 0)).toBe(15);
    expect(minutes.size).toBe(3);
    expect(minutes.has("h2")).toBe(false);
  });

  it("plans a single day when the exam is today", () => {
    const plan = buildExamPlan({ date: today, hoursPerDay: 1, topics: [topic("a", "Cells", "low"), topic("b", "Genetics", "high")] }, today);
    expect(plan).toHaveLength(1);
    expect(plan[0].date).toBe(today);
    expect(plan[0].totalMinutes).toBe(60);
    expect(examPlanMinutes(plan)).toBe(60);
  });
});

/* ------------------------------ Sleep log ----------------------------- */

function sleep(id: string, date: string, hours: number, quality: number): SleepEntry {
  return { id, date, bedtime: "23:00", wakeTime: "07:00", hours, quality, note: "" };
}

describe("sleep log", () => {
  it("works out hours across midnight and same-day sleeps", () => {
    expect(computeSleepHours("23:30", "07:30")).toBe(8);
    expect(computeSleepHours("23:15", "06:45")).toBe(7.5);
    expect(computeSleepHours("13:00", "14:30")).toBe(1.5);
    expect(computeSleepHours("22:00", "05:20")).toBe(7.3); // 440 minutes, nearest 0.1 hour
    expect(computeSleepHours("08:00", "08:00")).toBe(0);
    expect(computeSleepHours("bad", "07:00")).toBe(0);
    expect(computeSleepHours("24:00", "07:00")).toBe(0);
  });

  it("labels sleep quality from 1 to 5", () => {
    expect(sleepQualityLabel(5)).toBe("Great");
    expect(sleepQualityLabel(4)).toBe("Good");
    expect(sleepQualityLabel(3)).toBe("Okay");
    expect(sleepQualityLabel(2)).toBe("Rough");
    expect(sleepQualityLabel(1)).toBe("Very rough");
  });

  it("summarises only the last 7 nights ending today", () => {
    const entries = [
      sleep("today", "2026-12-23", 8, 4),
      sleep("yesterday", "2026-12-22", 6.5, 3),
      sleep("old", "2026-12-16", 10, 5), // 7 days ago, outside the window
      sleep("future", "2026-12-24", 5, 2),
      sleep("future-day", "2027-01-05", 7, 4),
    ];
    const summary = sleepSummary(entries, "2026-12-23", 8);
    expect(summary.nightsLogged).toBe(2);
    expect(summary.averageHours).toBeCloseTo(7.25, 5);
    expect(summary.averageQuality).toBeCloseTo(3.5, 5);
    expect(summary.nightsAtGoal).toBe(1);
    expect(summary.chart).toHaveLength(7);
    expect(summary.chart[0]).toMatchObject({ label: "T", value: 0 }); // Dec 17
    expect(summary.chart[5]).toMatchObject({ label: "T", value: 6.5 }); // Dec 22
    expect(summary.chart[6]).toMatchObject({ label: "W", value: 8 }); // Dec 23
    expect(summary.weekEntries.map((entry) => entry.id)).toEqual(["yesterday", "today"]);
  });

  it("uses a later valid entry when the same date is logged twice and skips bad dates", () => {
    const summary = sleepSummary([
      sleep("first", "2026-12-23", 6, 2),
      sleep("second", "2026-12-23", 8, 4),
      sleep("bad", "2026-02-30", 7, 3),
    ], "2026-12-23", 8);
    expect(summary.nightsLogged).toBe(1);
    expect(summary.averageHours).toBe(8);
    expect(summary.averageQuality).toBe(4);
    expect(summary.nightsAtGoal).toBe(1);
  });

  it("returns an empty summary with zero-filled bars when nothing is logged", () => {
    const summary = sleepSummary([], "2026-12-23", 8);
    expect(summary.nightsLogged).toBe(0);
    expect(summary.averageHours).toBeNull();
    expect(summary.averageQuality).toBeNull();
    expect(summary.chart.map((day) => day.value)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(defaultSleepDate(new Date(2026, 11, 23, 9))).toBe("2026-12-23");
  });
});
