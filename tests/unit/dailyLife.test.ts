import { describe, expect, it } from "vitest";
import {
  buildSickDayEmail, callDueStatus, checksForDay, checksForMonth, choreCheckKey, defaultAdultingItems, defaultChores,
  defaultDinnerIdeas, defaultFirstWeekItems, defaultMorningItems, defaultMoveItems, defaultPackingItems, formatMinutesAsTime,
  formatMsClock, laundryStatus, leaveByClock, leaveByStatus, leftoverStatus, listProgress, pantryCombo, parseClockMinutes,
  pickDinner, refillStatus, rotaOwner, sortLeftovers, toggleCheckForDay, toggleCheckForMonth, upcomingClassOccurrences,
  type DayCheckState, type MonthCheckState, type ScheduleCourse,
} from "../../apps/web/src/lib/dailyLife";
import { addDaysToKey } from "../../apps/web/src/lib/collegeTools";

const RANDOM_ZERO = () => 0;

describe("clock helpers", () => {
  it("parses valid 24-hour times and rejects bad values", () => {
    expect(parseClockMinutes("09:05")).toBe(545);
    expect(parseClockMinutes("23:59")).toBe(1439);
    expect(parseClockMinutes("9:05")).toBe(545);
    expect(parseClockMinutes("24:00")).toBeNull();
    expect(parseClockMinutes("12:60")).toBeNull();
    expect(parseClockMinutes("noon")).toBeNull();
    expect(parseClockMinutes("")).toBeNull();
    expect(parseClockMinutes(null)).toBeNull();
  });

  it("formats minutes after midnight as a 12-hour clock and wraps around", () => {
    expect(formatMinutesAsTime(7 * 60 + 40)).toBe("7:40 AM");
    expect(formatMinutesAsTime(12 * 60)).toBe("12:00 PM");
    expect(formatMinutesAsTime(0)).toBe("12:00 AM");
    expect(formatMinutesAsTime(23 * 60 + 59)).toBe("11:59 PM");
    expect(formatMinutesAsTime(-30)).toBe("11:30 PM");
  });

  it("computes leave-by clock times from prep and walk minutes", () => {
    expect(leaveByClock("10:00", 10, 15)).toBe("9:35 AM");
    expect(leaveByClock("08:00", 20, 10)).toBe("7:30 AM");
    expect(leaveByClock("00:10", 10, 15)).toBe("11:45 PM");
    expect(leaveByClock(null, 10, 15)).toBeNull();
    expect(leaveByClock("bad", 10, 15)).toBeNull();
  });

  it("reports minutes until leaving and whether it is time to go", () => {
    const startsAt = new Date(2026, 11, 23, 10, 0, 0);
    const early = leaveByStatus(startsAt, 10, 15, new Date(2026, 11, 23, 9, 30, 0));
    expect(early.minutesUntilLeave).toBe(5);
    expect(early.mustLeaveNow).toBe(false);
    expect(early.leaveAt.getHours()).toBe(9);
    expect(early.leaveAt.getMinutes()).toBe(35);

    const due = leaveByStatus(startsAt, 10, 15, new Date(2026, 11, 23, 9, 40, 0));
    expect(due.minutesUntilLeave).toBe(-5);
    expect(due.mustLeaveNow).toBe(true);

    const started = leaveByStatus(startsAt, 10, 15, new Date(2026, 11, 23, 10, 1, 0));
    expect(started.mustLeaveNow).toBe(false);
  });
});

describe("upcomingClassOccurrences", () => {
  const courses: ScheduleCourse[] = [
    { id: "c1", name: "Biology", code: "BIO 101", location: "Hall 2", meetingDays: [2], startTime: "10:00", endTime: "11:15" },
    { id: "c2", name: "Early Chem", code: "CHEM 101", location: "Lab 1", meetingDays: [2], startTime: "08:00", endTime: "09:00" },
    { id: "c3", name: "History", code: "HIST 200", location: "Room 4", meetingDays: [3], startTime: "09:15", endTime: "10:30" },
    { id: "c4", name: "No Time", code: "GEN 100", location: "", meetingDays: [2], startTime: null, endTime: null },
    { id: "c5", name: "Friday Only", code: "FRI 101", location: "", meetingDays: [4], startTime: "13:00", endTime: "14:00" },
  ];
  const now = new Date(2026, 11, 23, 9, 0, 0); // Wednesday, Dec 23, 2026

  it("lists classes that have not started yet, soonest first", () => {
    const list = upcomingClassOccurrences(courses, now, 3);
    expect(list.map((item) => item.course.id)).toEqual(["c1", "c3", "c5"]);
    expect(list[0].dayOffset).toBe(0);
    expect(list[0].startsAt.getHours()).toBe(10);
    expect(list[0].endsAt?.getHours()).toBe(11);
    expect(list[1].dayOffset).toBe(1);
    expect(list[2].dayOffset).toBe(2);
  });

  it("skips a class that starts exactly now and classes without a start time", () => {
    const list = upcomingClassOccurrences(courses, new Date(2026, 11, 23, 10, 0, 0), 1);
    expect(list.map((item) => item.course.id)).toEqual([]);
  });

  it("returns nothing for empty courses or empty days", () => {
    expect(upcomingClassOccurrences([], now, 7)).toEqual([]);
    expect(upcomingClassOccurrences(courses, now, 0).length).toBeGreaterThan(0);
  });
});

describe("daily and monthly resets", () => {
  it("resets day checks when the date changes", () => {
    const start: DayCheckState = { dayKey: "2026-12-23", checks: { bag: true } };
    expect(checksForDay(start, "2026-12-23")).toEqual({ bag: true });
    expect(checksForDay(start, "2026-12-24")).toEqual({});

    const toggled = toggleCheckForDay(start, "keys", "2026-12-23");
    expect(toggled).toEqual({ dayKey: "2026-12-23", checks: { bag: true, keys: true } });

    const nextDay = toggleCheckForDay(toggled, "keys", "2026-12-24");
    expect(nextDay).toEqual({ dayKey: "2026-12-24", checks: { keys: true } });

    const untoggled = toggleCheckForDay(toggled, "bag", "2026-12-23");
    expect(untoggled.checks.bag).toBe(false);
  });

  it("resets month checks when the month changes and keeps extra fields", () => {
    const start: MonthCheckState & { extra: string } = { month: "2026-12", checks: { rent: true }, extra: "keep" };
    expect(checksForMonth(start, "2026-12")).toEqual({ rent: true });
    expect(checksForMonth(start, "2027-01")).toEqual({});

    const toggled = toggleCheckForMonth(start, "bills", "2027-01");
    expect(toggled.month).toBe("2027-01");
    expect(toggled.checks).toEqual({ bills: true });
    expect(toggled.extra).toBe("keep");
  });

  it("counts checklist progress safely", () => {
    expect(listProgress(["a", "b", "c"], { a: true, c: true })).toEqual({ done: 2, total: 3, percent: 67 });
    expect(listProgress([], {})).toEqual({ done: 0, total: 0, percent: 0 });
    expect(listProgress(["a"], { a: false })).toEqual({ done: 0, total: 1, percent: 0 });
  });
});

describe("roommate chore rota", () => {
  const week = "2026-12-21"; // Monday

  it("rotates owners week by week and covers every roommate", () => {
    const owners = [0, 1, 2].map((weekOffset) => rotaOwner(0, 3, addDaysToKey(week, weekOffset * 7)));
    expect(new Set(owners).size).toBe(3);
    expect(rotaOwner(0, 3, addDaysToKey(week, 7))).not.toBe(rotaOwner(0, 3, week));
    expect(rotaOwner(1, 3, week)).not.toBe(rotaOwner(0, 3, week));
    expect(rotaOwner(0, 3, addDaysToKey(week, 21))).toBe(rotaOwner(0, 3, week)); // 0 -> 1 -> 2 -> 0 after 3 weeks
    expect(rotaOwner(0, 3, addDaysToKey(week, 14))).toBe(rotaOwner(0, 3, addDaysToKey(week, -7)));
  });

  it("handles missing roommates and stays deterministic", () => {
    expect(rotaOwner(0, 0, week)).toBe(-1);
    expect(rotaOwner(5, -2, week)).toBe(-1);
    expect(rotaOwner(2, 2, week)).toBe(rotaOwner(2, 2, week));
    expect(rotaOwner(2, 2, week)).toBeGreaterThanOrEqual(0);
    expect(rotaOwner(2, 2, week)).toBeLessThan(2);
    expect(choreCheckKey("2026-12-21", "chore-trash")).toBe("2026-12-21:chore-trash");
  });
});

describe("leftovers", () => {
  const today = "2026-12-23";

  it("labels eat-by dates", () => {
    expect(leftoverStatus("2026-12-21", today)).toMatchObject({ daysLeft: -2, tone: "danger", expired: true });
    expect(leftoverStatus("2026-12-21", today).label).toContain("2 days");
    expect(leftoverStatus(today, today)).toMatchObject({ daysLeft: 0, label: "Eat today", expired: false });
    expect(leftoverStatus("2026-12-24", today)).toMatchObject({ daysLeft: 1, tone: "warning" });
    expect(leftoverStatus("2026-12-28", today)).toMatchObject({ daysLeft: 5, tone: "ok" });
    expect(leftoverStatus("not-a-date", today)).toMatchObject({ daysLeft: null, tone: "muted", expired: false });
  });

  it("sorts uneaten leftovers by eat-by date with undated items last", () => {
    const items = [
      { id: "later", eatBy: "2026-12-27", eaten: false },
      { id: "gone", eatBy: "2026-12-20", eaten: true },
      { id: "soon", eatBy: "2026-12-23", eaten: false },
      { id: "none", eatBy: "bad", eaten: false },
      { id: "next", eatBy: "2026-12-25", eaten: false },
    ];
    expect(sortLeftovers(items, today).map((item) => item.id)).toEqual(["soon", "next", "later", "none"]);
    expect(sortLeftovers([], today)).toEqual([]);
  });
});

describe("dinner picker", () => {
  it("picks from ideas and avoids repeating the last pick when possible", () => {
    expect(pickDinner([], null)).toBeNull();
    expect(pickDinner(["Pasta"], "Pasta", RANDOM_ZERO)).toBe("Pasta");
    expect(pickDinner(["Pasta", "Tacos"], "Pasta", RANDOM_ZERO)).toBe("Tacos");
    expect(pickDinner(["Pasta", "Pasta", " Tacos "], null, RANDOM_ZERO)).toBe("Pasta");
    expect(pickDinner(["Pasta", "Tacos"], "Something else", () => 0.99)).toBe("Tacos");
  });

  it("builds a combo from pantry items without duplicates", () => {
    expect(pantryCombo([])).toBeNull();
    expect(pantryCombo(["Rice", "Beans"], RANDOM_ZERO, 3)).toBe("Rice + Beans");
    const combo = pantryCombo(["Rice", "Beans", "Eggs", "Cheese"], () => 0.4, 3);
    const parts = (combo ?? "").split(" + ");
    expect(parts.length).toBe(3);
    expect(new Set(parts).size).toBe(3);
  });
});

describe("sick-day email draft", () => {
  it("writes a short absence email with the class details", () => {
    const draft = buildSickDayEmail({
      studentName: "Alex Rivera",
      courseName: "CHEM 101",
      professorName: "Dr. Chen",
      classTime: "Tue 10:00 AM",
    });
    expect(draft.subject).toBe("Absence from CHEM 101 today");
    expect(draft.body).toContain("Dear Dr. Chen,");
    expect(draft.body).toContain("CHEM 101 at Tue 10:00 AM today");
    expect(draft.body).toContain("Best,\nAlex Rivera");
    expect(draft.body).not.toMatch(/fever|cough|covid/i);
  });

  it("uses placeholders when fields are empty and adds an optional note", () => {
    const draft = buildSickDayEmail({ studentName: "", courseName: "", extraNote: "Can I submit the quiz late?" });
    expect(draft.subject).toBe("Absence from [Course name] today");
    expect(draft.body).toContain("Dear Professor,");
    expect(draft.body).toContain("[Your name]");
    expect(draft.body).toContain("Can I submit the quiz late?");
    const plain = buildSickDayEmail({ studentName: "Sam", courseName: "ART 10" });
    expect(plain.body).not.toContain("Can I submit");
  });
});

describe("refills, calls, and laundry", () => {
  const today = "2026-12-23";

  it("flags refill dates that are near or past", () => {
    expect(refillStatus("", today)).toMatchObject({ dueSoon: false, overdue: false, daysLeft: null });
    expect(refillStatus("2026-12-20", today)).toMatchObject({ overdue: true, dueSoon: true, daysLeft: -3 });
    expect(refillStatus("2026-12-20", today).label).toContain("overdue");
    expect(refillStatus(today, today)).toMatchObject({ label: "Refill today", dueSoon: true });
    expect(refillStatus("2026-12-26", today)).toMatchObject({ dueSoon: true, overdue: false });
    expect(refillStatus("2027-01-20", today)).toMatchObject({ dueSoon: false, overdue: false });
  });

  it("decides when it is time to call home", () => {
    expect(callDueStatus("", 7, today)).toMatchObject({ overdue: true, daysSince: null });
    expect(callDueStatus(today, 7, today)).toMatchObject({ overdue: false, dueInDays: 7, label: "Due in 7 days" });
    expect(callDueStatus("2026-12-16", 7, today)).toMatchObject({ overdue: true, dueInDays: 0, label: "Call today" });
    expect(callDueStatus("2026-12-13", 7, today)).toMatchObject({ overdue: true, daysSince: 10, dueInDays: -3 });
    expect(callDueStatus("2026-12-13", 7, today).label).toContain("3 days past");
    expect(callDueStatus("2026-12-22", 1, today)).toMatchObject({ overdue: true, dueInDays: 0 });
  });

  it("runs the laundry stages and countdown labels", () => {
    expect(laundryStatus(null, null, 1000)).toEqual({ stage: "idle", remainingMs: 0 });
    expect(laundryStatus(5000, null, 1000)).toEqual({ stage: "washing", remainingMs: 4000 });
    expect(laundryStatus(5000, null, 5000)).toEqual({ stage: "move-to-dryer", remainingMs: 0 });
    expect(laundryStatus(null, 9000, 1000)).toEqual({ stage: "drying", remainingMs: 8000 });
    expect(laundryStatus(null, 9000, 9500)).toEqual({ stage: "dryer-done", remainingMs: 0 });

    expect(formatMsClock(0)).toBe("0:00");
    expect(formatMsClock(-500)).toBe("0:00");
    expect(formatMsClock(61_000)).toBe("1:01");
    expect(formatMsClock(59_001)).toBe("1:00");
    expect(formatMsClock(3_661_000)).toBe("1:01:01");
  });
});

describe("default lists", () => {
  it("returns fresh copies of the starter lists", () => {
    const morning = defaultMorningItems();
    expect(morning.map((item) => item.name)).toEqual(["Shower", "Meds", "Bag", "Keys", "Charger"]);
    morning[0].name = "Changed";
    expect(defaultMorningItems()[0].name).toBe("Shower");

    expect(defaultAdultingItems().some((item) => item.id === "adulting-rent")).toBe(true);
    expect(defaultChores().length).toBeGreaterThanOrEqual(5);
    expect(defaultPackingItems().some((item) => item.name === "Charger")).toBe(true);
    expect(defaultFirstWeekItems().length).toBeGreaterThanOrEqual(5);
    expect(defaultDinnerIdeas().length).toBeGreaterThanOrEqual(3);
    const move = defaultMoveItems();
    expect(move.some((item) => item.category === "Bedding")).toBe(true);
    expect(move.some((item) => item.category === "Documents")).toBe(true);
    move[0].name = "Changed";
    expect(defaultMoveItems()[0].name).not.toBe("Changed");
  });
});
