import { describe, expect, it } from "vitest";
import {
  breathingAt, clockLabel, countdownLabel, curfewTime, dueNudges, initialState, joinDoneThisWeek, minutesLate, moodLabel,
  moodTrend, nextOccurrence, normalizeWellnessState, safetyMessage, safetyStatus, searchFoodResources, sickEmailDraft,
  suggestJoinIdea, upsertMood, workoutSummary,
  type FoodResource, type JoinIdea, type MoodEntry,
} from "../../apps/web/src/lib/wellness";

const mood = (date: string, value: number, energy = 3, note = ""): MoodEntry => ({ id: `m-${date}`, date, mood: value, energy, note });

describe("moodTrend", () => {
  it("builds seven days ending today and averages logged days only", () => {
    const entries = [mood("2026-10-15", 4), mood("2026-10-13", 2), mood("2026-10-01", 5)];
    const trend = moodTrend(entries, "2026-10-15");
    expect(trend.chart).toHaveLength(7);
    expect(trend.chart[0].date).toBe("2026-10-09");
    expect(trend.chart[6].date).toBe("2026-10-15");
    expect(trend.chart[6].value).toBe(4);
    expect(trend.chart[5].value).toBe(0);
    expect(trend.chart[4].value).toBe(2);
    expect(trend.chart[3].value).toBe(0);
    expect(trend.chart.every((day) => day.label.length === 1)).toBe(true);
    expect(trend.logged).toBe(2);
    expect(trend.average).toBe(3);
    expect(trend.today?.mood).toBe(4);
  });

  it("handles no entries and a missing today", () => {
    const empty = moodTrend([], "2026-10-15");
    expect(empty.logged).toBe(0);
    expect(empty.average).toBeNull();
    expect(empty.today).toBeNull();
    const old = moodTrend([mood("2026-10-01", 5)], "2026-10-16");
    expect(old.logged).toBe(0);
    expect(old.average).toBeNull();
    expect(old.today).toBeNull();
  });

  it("rounds the average to one decimal", () => {
    const trend = moodTrend([mood("2026-10-14", 4), mood("2026-10-15", 5), mood("2026-10-13", 4)], "2026-10-15");
    expect(trend.average).toBe(4.3);
  });
});

describe("upsertMood", () => {
  it("replaces the same date and keeps newest first", () => {
    const start = [mood("2026-10-14", 2)];
    const added = upsertMood(start, mood("2026-10-15", 4));
    expect(added.map((entry) => entry.date)).toEqual(["2026-10-15", "2026-10-14"]);
    const replaced = upsertMood(added, { ...mood("2026-10-15", 5), note: "better" });
    expect(replaced).toHaveLength(2);
    expect(replaced[0].mood).toBe(5);
    expect(replaced[0].note).toBe("better");
  });
});

describe("time helpers", () => {
  it("formats 24-hour times as clock labels", () => {
    expect(clockLabel("00:05")).toBe("12:05 AM");
    expect(clockLabel("12:00")).toBe("12:00 PM");
    expect(clockLabel("23:30")).toBe("11:30 PM");
    expect(clockLabel("bad")).toBe("bad");
  });

  it("computes the curfew before bedtime across midnight", () => {
    expect(curfewTime("23:30", 45)).toBe("22:45");
    expect(curfewTime("00:20", 45)).toBe("23:35");
    expect(curfewTime("23:00", 0)).toBe("23:00");
    expect(curfewTime("07:00", 0)).toBe("07:00");
    expect(curfewTime("07:00", 9999)).toBe("07:00");
  });

  it("finds the next occurrence today or tomorrow", () => {
    const morning = nextOccurrence("23:00", new Date(2026, 9, 15, 10, 0));
    const morningDate = new Date(morning);
    expect(morningDate.getDate()).toBe(15);
    expect(morningDate.getHours()).toBe(23);
    expect(morningDate.getMinutes()).toBe(0);

    const late = nextOccurrence("23:00", new Date(2026, 9, 15, 23, 30));
    const lateDate = new Date(late);
    expect(lateDate.getDate()).toBe(16);
    expect(lateDate.getHours()).toBe(23);
    expect(nextOccurrence("nope")).toBe("");
  });

  it("steps through box-breathing phases", () => {
    const first = breathingAt(0);
    expect(first.label).toBe("Breathe in");
    expect(first.secondsLeft).toBe(4);
    expect(first.index).toBe(0);
    expect(first.cycle).toBe(1);
    expect(breathingAt(4000).label).toBe("Hold");
    expect(breathingAt(8000).label).toBe("Breathe out");
    expect(breathingAt(12000).label).toBe("Hold");
    expect(breathingAt(7500).secondsLeft).toBe(1);
    const secondCycle = breathingAt(16000);
    expect(secondCycle.label).toBe("Breathe in");
    expect(secondCycle.cycle).toBe(2);
    expect(breathingAt(-100).label).toBe("Breathe in");
  });
});

describe("dueNudges", () => {
  const settings = { enabled: true, eyesMin: 20, moveMin: 40, waterMin: 60 };

  it("shows nothing before the first interval or when disabled", () => {
    expect(dueNudges(0, settings)).toEqual([]);
    expect(dueNudges(19, settings)).toEqual([]);
    expect(dueNudges(100, { ...settings, enabled: false })).toEqual([]);
  });

  it("returns the nudge that became due and its count", () => {
    const due = dueNudges(20, settings);
    expect(due).toHaveLength(1);
    expect(due[0].kind).toBe("eyes");
    expect(due[0].count).toBe(1);
    expect(due[0].title.length).toBeGreaterThan(0);
  });

  it("does not repeat after it is acknowledged, and only reports newly due kinds", () => {
    expect(dueNudges(25, settings, { eyes: 1 })).toEqual([]);
    const atForty = dueNudges(40, settings, { eyes: 2 });
    expect(atForty.map((item) => item.kind)).toEqual(["move"]);
    const atSixty = dueNudges(60, settings, { eyes: 3, move: 1 });
    expect(atSixty.map((item) => item.kind)).toEqual(["water"]);
    expect(atSixty[0].count).toBe(1);
  });

  it("ignores bad minutes and zero intervals", () => {
    expect(dueNudges(Number.NaN, settings)).toEqual([]);
    const due = dueNudges(5, { enabled: true, eyesMin: 0, moveMin: 0, waterMin: 0 });
    expect(due.map((item) => item.kind)).toEqual(["eyes", "move", "water"]);
  });
});

describe("workoutSummary", () => {
  it("totals minutes and counts the current Monday-based week", () => {
    const now = new Date(2026, 9, 15, 12, 0); // Thursday
    const summary = workoutSummary(
      [
        { id: "1", date: "2026-10-12", routineId: "a", routineName: "Stretch", minutes: 10 },
        { id: "2", date: "2026-10-14", routineId: "b", routineName: "Strength", minutes: 6 },
        { id: "3", date: "2026-10-05", routineId: "a", routineName: "Stretch", minutes: 20 },
      ],
      now,
    );
    expect(summary).toEqual({ count: 3, minutes: 36, weekCount: 2, weekMinutes: 16 });
  });
});

describe("sickEmailDraft", () => {
  it("writes a polite draft with the course, professor, date, and reason", () => {
    const draft = sickEmailDraft({ studentName: "Alex", course: "BIOL 201", professor: "Dr. Rivera", date: "2026-10-14", reason: "a fever" });
    expect(draft.subject).toContain("BIOL 201");
    expect(draft.subject).toContain("Alex");
    expect(draft.body).toContain("Dear Dr. Rivera,");
    expect(draft.body).toContain("a fever");
    expect(draft.body).toContain("Alex");
    expect(draft.body).not.toMatch(/undefined/);
  });

  it("uses safe wording when fields are blank", () => {
    const draft = sickEmailDraft({ course: "  ", professor: " ", date: "2026-10-14", reason: "" });
    expect(draft.subject).toContain("our class");
    expect(draft.body).toContain("Dear Professor,");
    expect(draft.body).toContain("an illness");
  });
});

describe("food resources", () => {
  const resources: FoodResource[] = [
    { id: "1", name: "Campus Pantry", offers: "Free groceries", location: "Student Union", hours: "Tue 2-5", phone: "", notes: "" },
    { id: "2", name: "Community Fridge", offers: "Bread and produce", location: "Oak Street", hours: "Daily", phone: "", notes: "" },
  ];

  it("filters by text across fields and returns all for an empty query", () => {
    expect(searchFoodResources(resources, "").length).toBe(2);
    expect(searchFoodResources(resources, "produce").map((item) => item.id)).toEqual(["2"]);
    expect(searchFoodResources(resources, "pantry").map((item) => item.id)).toEqual(["1"]);
    expect(searchFoodResources(resources, "zzz")).toEqual([]);
  });
});

describe("join one thing", () => {
  const idea = (id: string, overrides: Partial<JoinIdea> = {}): JoinIdea => ({
    id, name: `Idea ${id}`, category: "Clubs", link: "", doneWeek: "", triedCount: 0, lastTriedAt: "", ...overrides,
  });

  it("gives a stable suggestion for the same week and offset", () => {
    const ideas = [idea("a"), idea("b"), idea("c")];
    const first = suggestJoinIdea(ideas, "2026-10-12");
    expect(first).not.toBeNull();
    expect(suggestJoinIdea(ideas, "2026-10-12")).toEqual(first);
    const other = suggestJoinIdea(ideas, "2026-10-12", 1);
    expect(other).not.toBeNull();
    expect(other!.id).not.toBe(first!.id);
  });

  it("skips ideas done this week, prefers untried ideas, and returns null when all are done", () => {
    const ideas = [idea("a", { triedCount: 2 }), idea("b"), idea("c")];
    const pick = suggestJoinIdea(ideas, "2026-10-12");
    expect(["b", "c"]).toContain(pick!.id);

    const done = ideas.map((item) => ({ ...item, doneWeek: "2026-10-12" }));
    expect(suggestJoinIdea(done, "2026-10-12")).toBeNull();
    expect(joinDoneThisWeek(done, "2026-10-12").length).toBe(3);
    expect(joinDoneThisWeek(ideas, "2026-10-12")).toEqual([]);
  });

  it("wraps around a larger offset and handles an empty list", () => {
    const ideas = [idea("a"), idea("b")];
    const a = suggestJoinIdea(ideas, "2026-10-12", 0);
    const b = suggestJoinIdea(ideas, "2026-10-12", 2);
    expect(a!.id).toBe(b!.id);
    expect(suggestJoinIdea([], "2026-10-12")).toBeNull();
  });
});

describe("night-out safety helpers", () => {
  it("reports idle, active, and overdue states", () => {
    const until = "2026-10-15T23:00:00.000Z";
    expect(safetyStatus({ active: false, until }, Date.parse("2026-10-15T22:00:00.000Z"))).toBe("idle");
    expect(safetyStatus({ active: true, until }, Date.parse("2026-10-15T22:00:00.000Z"))).toBe("active");
    expect(safetyStatus({ active: true, until }, Date.parse("2026-10-15T23:00:00.000Z"))).toBe("overdue");
    expect(safetyStatus({ active: true, until: "bad" }, 1)).toBe("active");
  });

  it("writes a message with the buddy, place, and return time", () => {
    const text = safetyMessage({ buddyName: "Sam", destination: "the union party", until: "2026-10-15T23:00:00.000Z" });
    expect(text).toContain("Hey Sam,");
    expect(text).toContain("the union party");
    expect(text).toMatch(/back around/);
    expect(text).not.toContain("Invalid");
    expect(safetyMessage({ buddyName: "", destination: "", until: "" })).toContain("Hey friend,");
    expect(safetyMessage({ buddyName: "", destination: "", until: "" })).toContain("later");
  });

  it("computes minutes late and labels countdowns", () => {
    expect(minutesLate("2026-10-15T23:00:00.000Z", "2026-10-15T23:20:00.000Z")).toBe(20);
    expect(minutesLate("2026-10-15T23:00:00.000Z", "2026-10-15T22:50:00.000Z")).toBe(0);
    expect(countdownLabel(30_000)).toBe("under 1 min");
    expect(countdownLabel(12 * 60_000)).toBe("12 min");
    expect(countdownLabel(65 * 60_000)).toBe("1 h 5 min");
    expect(countdownLabel(120 * 60_000)).toBe("2 h");
  });
});

describe("normalizeWellnessState", () => {
  it("returns safe defaults for missing or broken data", () => {
    const state = normalizeWellnessState(null);
    expect(state).toEqual(initialState());
    const broken = normalizeWellnessState({ moods: "nope", nudges: 7, windDown: [], safety: { active: true, until: "not-a-date" } });
    expect(broken.moods).toEqual([]);
    expect(broken.nudges).toEqual({ enabled: true, eyesMin: 20, moveMin: 40, waterMin: 60 });
    expect(broken.windDown.bedtime).toBe("23:00");
    expect(broken.windDown.checklist.length).toBeGreaterThan(0);
    expect(broken.safety.active).toBe(false);
    expect(broken.safety.until).toBe("");
    expect(broken.join.ideas.length).toBeGreaterThan(0);
  });

  it("repairs mood entries, clamps numbers, and removes duplicate dates", () => {
    const state = normalizeWellnessState({
      moods: [
        { date: "2026-10-15", mood: 99, energy: -2, note: "x".repeat(500) },
        { date: "bad-date", mood: 4 },
        { date: "2026-10-15", mood: 1 },
        { date: "2026-10-14", mood: 5, energy: 4, note: "  good day  " },
      ],
    });
    expect(state.moods).toHaveLength(2);
    expect(state.moods[0].date).toBe("2026-10-15");
    expect(state.moods[0].mood).toBe(5);
    expect(state.moods[0].energy).toBe(1);
    expect(state.moods[0].note).toHaveLength(240);
    expect(state.moods[1]).toMatchObject({ date: "2026-10-14", mood: 5, energy: 4, note: "good day" });
  });

  it("clamps nudge settings and keeps valid toggles", () => {
    const state = normalizeWellnessState({ nudges: { enabled: false, eyesMin: 1, moveMin: 999, waterMin: "abc" } });
    expect(state.nudges).toEqual({ enabled: false, eyesMin: 5, moveMin: 180, waterMin: 60 });
  });

  it("drops unknown wind-down items from nights and bad date keys", () => {
    const state = normalizeWellnessState({
      windDown: {
        nights: { "2026-10-15": ["wd-phone", "junk", "wd-phone"], "nope": ["wd-phone"], "2026-10-14": ["wd-wash"] },
      },
    });
    expect(state.windDown.nights["2026-10-15"]).toEqual(["wd-phone"]);
    expect(state.windDown.nights["2026-10-14"]).toEqual(["wd-wash"]);
    expect(state.windDown.nights.nope).toBeUndefined();
  });

  it("keeps an explicitly empty join list and trims long text fields", () => {
    const empty = normalizeWellnessState({ join: { ideas: [] } });
    expect(empty.join.ideas).toEqual([]);
    const state = normalizeWellnessState({
      emergency: { name: "  Mom  ", phone: "555", relation: "parent" },
      sick: { course: "BIO", catchup: [{ id: "a", label: "Read notes", done: true }, { id: "b", label: "" }] },
      safety: { buddyName: "Sam", until: "2026-10-15T23:00:00.000Z", active: true, logs: [{ destination: "Union", returnedAt: "2026-10-15T22:50:00.000Z" }, { destination: "Bad" }] },
    });
    expect(state.emergency).toEqual({ name: "Mom", phone: "555", relation: "parent" });
    expect(state.sick.catchup).toEqual([{ id: "a", label: "Read notes", done: true }]);
    expect(state.safety.active).toBe(true);
    expect(state.safety.logs).toHaveLength(1);
    expect(state.safety.logs[0].destination).toBe("Union");
  });
});

describe("moodLabel", () => {
  it("names each mood value and falls back safely", () => {
    expect(moodLabel(1)).toBe("Very low");
    expect(moodLabel(5)).toBe("Great");
    expect(moodLabel(0)).toBe("Okay");
  });
});
