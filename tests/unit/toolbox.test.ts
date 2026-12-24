import { describe, expect, it } from "vitest";
import {
  backupIntervalDays,
  backupStatus,
  buildDigestSections,
  buildDigestText,
  buildRecapText,
  captureDraftFromShare,
  captureKindLabel,
  capturesToText,
  defaultDigestSettings,
  groupTimelineByMonth,
  initialState,
  MAX_CAPTURES,
  MAX_SYLLABUS_ITEMS,
  MAX_SYLLABUS_TEXT,
  mergeTimeline,
  monthLabelFromKey,
  normalizeToolboxState,
  normalizeUrl,
  parseShareParams,
  parseSyllabusItems,
  shortDayLabel,
  syllabusEventPayload,
  timeLabel,
  weekRangeLabel,
  weekXpFromChart,
  type Milestone,
} from "../../apps/web/src/lib/toolbox";

const NOW = new Date(2026, 11, 23, 12, 0, 0); // Wednesday, December 23, 2026 (local time)
const iso = (year: number, month: number, day: number, hour = 12) => new Date(year, month - 1, day, hour, 0, 0).toISOString();

describe("share params and link handling", () => {
  it("reads title, text, and url from a share query", () => {
    const share = parseShareParams("?title=Hello%20class&text=Read%20this&url=https%3A%2F%2Fexample.com%2Fa");
    expect(share).toEqual({ title: "Hello class", text: "Read this", url: "https://example.com/a", hasShare: true });
  });

  it("handles a leading question mark either way", () => {
    expect(parseShareParams("title=Lab%20notes").title).toBe("Lab notes");
    expect(parseShareParams("?title=Lab%20notes").hasShare).toBe(true);
  });

  it("treats an empty or unrelated query as no share", () => {
    expect(parseShareParams("")).toEqual({ title: "", text: "", url: "", hasShare: false });
    expect(parseShareParams("?tab=digest").hasShare).toBe(false);
  });

  it("cuts very long shared fields down to a safe size", () => {
    const share = parseShareParams(`?title=${"a".repeat(400)}&text=${"b".repeat(5000)}&url=${"c".repeat(1200)}`);
    expect(share.title).toHaveLength(300);
    expect(share.text).toHaveLength(4000);
    expect(share.url).toHaveLength(1000);
  });

  it("accepts web links, adds https to bare domains, and blocks unsafe schemes", () => {
    expect(normalizeUrl("example.com/notes")).toBe("https://example.com/notes");
    expect(normalizeUrl("https://canvas.instructure.com/courses/1")).toBe("https://canvas.instructure.com/courses/1");
    expect(normalizeUrl("http://localhost:3000")).toBe("http://localhost:3000");
    expect(normalizeUrl("javascript:alert(1)")).toBe("");
    expect(normalizeUrl("data:text/html,hi")).toBe("");
    expect(normalizeUrl("file:///etc/passwd")).toBe("");
    expect(normalizeUrl("not a url")).toBe("");
    expect(normalizeUrl("   ")).toBe("");
  });

  it("builds a draft from shared fields", () => {
    expect(captureDraftFromShare({ title: "", text: "Look at this", url: "https://a.com", hasShare: true }))
      .toEqual({ text: "Look at this", url: "https://a.com", kind: "link" });
    expect(captureDraftFromShare({ title: "Idea title", text: "", url: "", hasShare: true }))
      .toEqual({ text: "Idea title", url: "", kind: "note" });
    expect(captureDraftFromShare({ title: "", text: "Note", url: "javascript:alert(1)", hasShare: true }))
      .toEqual({ text: "Note", url: "", kind: "note" });
    expect(captureDraftFromShare({ title: "Shared link", text: "Read this later", url: "https://example.com", hasShare: true }))
      .toEqual({ text: "Shared link\nRead this later", url: "https://example.com", kind: "link" });
    expect(captureDraftFromShare({ title: "Reading list", text: "Reading list for BIO 101", url: "", hasShare: true }))
      .toEqual({ text: "Reading list for BIO 101", url: "", kind: "note" });
  });

  it("labels kinds and formats all items as text", () => {
    expect(captureKindLabel("link")).toBe("Link");
    expect(captureKindLabel("task")).toBe("Task");
    expect(captureKindLabel("idea")).toBe("Idea");
    const text = capturesToText([
      { id: "1", kind: "note", text: "Buy milk", url: "", createdAt: "2026-12-20T10:00:00.000Z" },
      { id: "2", kind: "link", text: "Reading", url: "https://x.com/a", createdAt: "2026-12-20T10:00:00.000Z" },
    ]);
    expect(text).toBe("[Note] Buy milk\n[Link] Reading (https://x.com/a)");
    expect(capturesToText([])).toBe("");
  });
});

describe("toolbox state normalization", () => {
  it("returns safe defaults for empty or broken data", () => {
    expect(normalizeToolboxState(null)).toEqual(initialState());
    const broken = normalizeToolboxState({
      captures: "nope",
      milestones: 5,
      digest: { time: "25:00", quietStart: "x", quietEnd: "23:59", enabled: false },
      backup: { interval: "yearly", lastBackupAt: "not-a-date" },
      buddyStreak: 12,
      recaps: [{ id: "r1" }],
    });
    expect(broken.captures).toEqual([]);
    expect(broken.milestones).toEqual([]);
    expect(broken.digest.time).toBe("08:00");
    expect(broken.digest.quietStart).toBe("22:00");
    expect(broken.digest.quietEnd).toBe("23:59");
    expect(broken.digest.enabled).toBe(false);
    expect(broken.buddyStreak).toBe("");
    expect(broken.backup.interval).toBe("weekly");
    expect(broken.backup.lastBackupAt).toBeNull();
    expect(broken.recaps).toHaveLength(1);
    expect(broken.recaps[0].xp).toBe(0);
  });

  it("keeps valid items, normalizes links, and caps long lists", () => {
    const captures = Array.from({ length: 305 }, (_, i) => ({
      id: `c${i}`, kind: i % 2 ? "link" : "note", text: `Item ${i}`, url: i % 2 ? "example.com" : "", createdAt: "2026-12-20T10:00:00.000Z",
    }));
    const huge = normalizeToolboxState({
      captures,
      buddyName: "  Maya  ",
      buddyStreak: " 12 ",
      backup: { interval: "off", lastBackupAt: "2026-12-01T10:00:00.000Z" },
      syllabusText: "x".repeat(MAX_SYLLABUS_TEXT + 50),
      syllabusItems: Array.from({ length: 70 }, (_, i) => ({ id: `s${i}`, title: `Exam ${i}`, date: "2026-12-30", type: "exam" })),
      milestones: Array.from({ length: 305 }, (_, i) => ({ id: `m${i}`, title: `M${i}`, date: "2026-12-30", type: "break", course: "", notes: "" })),
    });
    expect(huge.captures).toHaveLength(MAX_CAPTURES);
    expect(huge.captures[1].url).toBe("https://example.com");
    expect(huge.buddyName).toBe("Maya");
    expect(huge.buddyStreak).toBe("12");
    expect(huge.backup.interval).toBe("off");
    expect(huge.syllabusItems).toHaveLength(MAX_SYLLABUS_ITEMS);
    expect(huge.syllabusText).toHaveLength(MAX_SYLLABUS_TEXT);
    expect(huge.milestones).toHaveLength(300);
  });

  it("keeps at most 12 recap snapshots", () => {
    const recaps = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, savedAt: "2026-12-20T10:00:00.000Z", xp: i, text: "recap" }));
    expect(normalizeToolboxState({ recaps }).recaps).toHaveLength(12);
  });

  it("drops captures with no text or link and milestones with no title or date", () => {
    const state = normalizeToolboxState({
      captures: [{ kind: "note", text: "", url: "" }, { kind: "note", text: "Keep me" }, { kind: "link", url: "https://ok.example" }],
      milestones: [{ title: "", date: "2026-12-30" }, { title: "No date", date: "" }, { title: "Good", date: "2026-12-30", type: "exam" }],
    });
    expect(state.captures.map((item) => item.text || item.url)).toEqual(["Keep me", "https://ok.example"]);
    expect(state.milestones.map((item) => item.title)).toEqual(["Good"]);
    expect(state.milestones[0].type).toBe("exam");
  });
});

describe("timeline", () => {
  const milestones: Milestone[] = [
    { id: "m1", title: "Spring break", date: "2027-03-08", type: "break", course: "", notes: "Rest" },
    { id: "m2", title: "Advisor meeting", date: "2027-02-10", type: "social", course: "BIO 201", notes: "" },
  ];
  const events = [
    { id: "e1", title: "Paper due", startAt: iso(2027, 2, 1, 15), type: "deadline" },
    { id: "e2", title: "Midterm", startAt: iso(2027, 3, 8, 9), type: "exam" },
    { id: "e3", title: "Movie night", startAt: iso(2027, 3, 8, 19), type: "personal" },
    { id: "e4", title: "Bad date", startAt: "not-a-date", type: "deadline" },
    { id: "e5", title: "Career fair", startAt: iso(2027, 2, 10, 10), type: "deadline" },
  ];

  it("merges milestones with calendar events in date order and drops bad dates", () => {
    const merged = mergeTimeline(milestones, events);
    expect(merged.map((item) => item.title)).toEqual(["Paper due", "Advisor meeting", "Career fair", "Spring break", "Midterm", "Movie night"]);
    expect(merged.find((item) => item.title === "Bad date")).toBeUndefined();
    expect(merged.find((item) => item.title === "Paper due")).toMatchObject({ type: "deadline", source: "calendar", date: "2027-02-01" });
    expect(merged.find((item) => item.title === "Midterm")).toMatchObject({ type: "exam", source: "calendar" });
    expect(merged.find((item) => item.title === "Movie night")).toMatchObject({ type: "social" });
    expect(merged.find((item) => item.title === "Spring break")).toMatchObject({ type: "break", source: "milestone", time: "", notes: "Rest", id: "mile:m1" });
    expect(merged.find((item) => item.title === "Advisor meeting")).toMatchObject({ course: "BIO 201", type: "social" });
  });

  it("groups timeline items by month", () => {
    const groups = groupTimelineByMonth(mergeTimeline(milestones, events));
    expect(groups.map((group) => group.label)).toEqual(["February 2027", "March 2027"]);
    expect(groups[0].items.map((item) => item.title)).toEqual(["Paper due", "Advisor meeting", "Career fair"]);
    expect(groups[1].items.map((item) => item.title)).toEqual(["Spring break", "Midterm", "Movie night"]);
    expect(monthLabelFromKey("2027-03")).toBe("March 2027");
    expect(monthLabelFromKey("2027-13")).toBe("2027-13");
    expect(monthLabelFromKey("nope")).toBe("nope");
  });

  it("gives calendar events with no description an empty note", () => {
    const merged = mergeTimeline([], [{ id: "x", title: "Quiz", startAt: iso(2027, 1, 5, 9), type: "exam" }]);
    expect(merged[0]).toMatchObject({ notes: "", course: "", type: "exam" });
  });
});

describe("weekly recap", () => {
  it("sums positive XP values only", () => {
    expect(weekXpFromChart([{ day: "M", xp: 10 }, { day: "T", xp: 25 }, { day: "W", xp: -4 }])).toBe(35);
    expect(weekXpFromChart([])).toBe(0);
    expect(weekXpFromChart(null)).toBe(0);
    expect(weekXpFromChart(undefined)).toBe(0);
  });

  it("builds a recap with finished work, deadlines, weak topics, and a reflection", () => {
    const text = buildRecapText({
      xpThisWeek: 120,
      streak: 4,
      dueCards: 7,
      minutesToday: 30,
      levelLabel: "Level 3 · Scholar",
      deadlines: [{ title: "Paper", startAt: iso(2027, 2, 1, 15) }],
      weakTopics: ["Mitosis", "Cells"],
      reflection: "Sleep helped",
    }, NOW);
    expect(text).toContain("Blue Book recap · Week of Dec 21");
    expect(text).toContain("Finished: 120 XP this week, 4-day streak, Level 3 · Scholar.");
    expect(text).toContain("7 cards ready to review.");
    expect(text).toContain("Coming up:");
    expect(text).toContain("- Paper (Feb 1)");
    expect(text).toContain("Worth another look: Mitosis, Cells.");
    expect(text).toContain("Note to self: Sleep helped");
  });

  it("handles a quiet week with nothing due", () => {
    const text = buildRecapText({
      xpThisWeek: 0, streak: 0, dueCards: 0, minutesToday: 0, levelLabel: "", deadlines: [], weakTopics: [], reflection: "",
    }, NOW);
    expect(text).toContain("Finished: 0 XP this week, 0-day streak.");
    expect(text).toContain("No cards due right now.");
    expect(text).toContain("Coming up: nothing due on your calendar.");
    expect(text).not.toContain("Worth another look");
    expect(text).not.toContain("Note to self");
  });

  it("labels the week range and upcoming days", () => {
    expect(weekRangeLabel(NOW)).toBe("Dec 21 – Dec 27");
    expect(shortDayLabel(iso(2026, 12, 23), NOW)).toBe("Today");
    expect(shortDayLabel(iso(2026, 12, 24), NOW)).toBe("Tomorrow");
    expect(shortDayLabel(iso(2026, 12, 26), NOW)).toBe("in 3 days");
    expect(shortDayLabel(iso(2026, 12, 31), NOW)).toBe("Dec 31");
    expect(shortDayLabel("bad", NOW)).toBe("date not set");
  });
});

describe("smart digest", () => {
  const settings = defaultDigestSettings();

  it("has sensible defaults", () => {
    expect(settings).toMatchObject({ enabled: true, time: "08:00", quietStart: "22:00", quietEnd: "07:00", deadlines: true, dueCards: true, habits: true, events: true });
  });

  it("builds sections from the chosen pieces", () => {
    const sections = buildDigestSections({
      classes: [{ name: "Bio", startTime: "09:00", location: "Hall 2" }],
      deadlines: [{ title: "Paper", startAt: iso(2027, 2, 1, 15) }],
      dueCards: 3,
      weakTopics: ["Mitosis"],
      openTasks: ["Buy milk"],
      habitsLeft: ["Clean room"],
      settings,
    });
    expect(sections.map((section) => section.title)).toEqual(["Today's classes", "Deadlines", "Cards", "Habits & to-dos"]);
    expect(sections[0].lines).toEqual(["9:00 AM · Bio · Hall 2"]);
    expect(sections[1].lines).toEqual(["Paper — Feb 1"]);
    expect(sections[2].lines).toEqual(["3 cards ready to review.", "Worth another look: Mitosis."]);
    expect(sections[3].lines).toEqual(["Habits left today: Clean room.", "Open to-dos: Buy milk."]);
  });

  it("leaves out sections that are turned off", () => {
    const sections = buildDigestSections({
      classes: [], deadlines: [], dueCards: 1, weakTopics: [], openTasks: [], habitsLeft: [],
      settings: { ...settings, events: false, habits: false },
    });
    expect(sections.map((section) => section.title)).toEqual(["Deadlines", "Cards"]);
    expect(sections[0].lines).toEqual(["Nothing due soon."]);
    expect(sections[1].lines).toEqual(["1 card ready to review."]);
  });

  it("uses calm empty lines when everything is clear", () => {
    const sections = buildDigestSections({
      classes: [], deadlines: [], dueCards: 0, weakTopics: [], openTasks: [], habitsLeft: [], settings,
    });
    expect(sections[0].lines).toEqual(["No classes on your timetable today."]);
    expect(sections[2].lines).toEqual(["No cards due right now."]);
    expect(sections[3].lines).toEqual(["No habits left today.", "No open to-dos."]);
  });

  it("formats digest text and clock times", () => {
    const sections = buildDigestSections({
      classes: [{ name: "Bio", startTime: "09:00", location: "Hall 2" }], deadlines: [], dueCards: 0, weakTopics: [], openTasks: [], habitsLeft: [], settings,
    });
    const text = buildDigestText("Wednesday, December 23", sections);
    expect(text.startsWith("Blue Book digest · Wednesday, December 23")).toBe(true);
    expect(text).toContain("Today's classes\n- 9:00 AM · Bio · Hall 2");
    expect(timeLabel("08:00")).toBe("8:00 AM");
    expect(timeLabel("00:15")).toBe("12:15 AM");
    expect(timeLabel("12:00")).toBe("12:00 PM");
    expect(timeLabel("23:45")).toBe("11:45 PM");
    expect(timeLabel("25:00")).toBe("25:00");
  });
});

describe("syllabus dates", () => {
  const sepToday = new Date(2026, 8, 1, 12, 0, 0); // September 1, 2026

  it("reads dated items, fixes up titles, and skips impossible dates", () => {
    const text = [
      "Exam 1 — Sep 30",
      "Quiz 2 on Oct 14",
      "Homework 3 due 10/20",
      "Final exam: Dec 12, 2026",
      "Reading: Chapter 4 (Nov 2)",
      "No date here",
      "Lab report due Feb 30",
    ].join("\n");
    const items = parseSyllabusItems(text, sepToday);
    expect(items.map((item) => [item.title, item.type, item.date])).toEqual([
      ["Exam 1", "exam", "2026-09-30"],
      ["Quiz 2", "exam", "2026-10-14"],
      ["Homework 3", "assignment", "2026-10-20"],
      ["Reading: Chapter 4", "reading", "2026-11-02"],
      ["Final exam", "exam", "2026-12-12"],
    ]);
    expect(items[0].id).toContain("20260930");
  });

  it("rolls every dateless past date to the next upcoming year", () => {
    const items = parseSyllabusItems("Exam 1 — Sep 30\nFinal: Dec 12\nReading due May 5", NOW);
    // NOW is December 23, 2026, so all three dates are ahead in 2027.
    expect(items.map((item) => item.title)).toEqual(["Reading", "Exam 1", "Final"]);
    expect(items.map((item) => item.date)).toEqual(["2027-05-05", "2027-09-30", "2027-12-12"]);
    // A date written with an explicit year stays as written.
    expect(parseSyllabusItems("Final: Dec 12, 2026", NOW).map((item) => item.date)).toEqual(["2026-12-12"]);
  });

  it("handles ISO dates, numeric years, and duplicate lines", () => {
    const items = parseSyllabusItems("Final: 2027-01-15\nQuiz 10/20/27\nQuiz on 9/31\nQuiz 10/20/27", sepToday);
    expect(items.map((item) => [item.title, item.type, item.date])).toEqual([
      ["Final", "exam", "2027-01-15"],
      ["Quiz", "exam", "2027-10-20"],
    ]);
  });

  it("keeps a time after a date without treating it as a year", () => {
    const items = parseSyllabusItems("Final exam: Dec 12, 10:00 AM", sepToday);
    expect(items).toHaveLength(1);
    expect(items[0].date).toBe("2026-12-12");
    expect(items[0].title).toBe("Final exam: 10:00 AM");
  });

  it("returns nothing for blank text and caps the list at 60 items", () => {
    expect(parseSyllabusItems("", sepToday)).toEqual([]);
    expect(parseSyllabusItems("No dates in this syllabus at all.", sepToday)).toEqual([]);
    const many = Array.from({ length: 70 }, (_, i) => `Quiz ${i + 1} on Oct ${(i % 28) + 1}`).join("\n");
    expect(parseSyllabusItems(many, sepToday)).toHaveLength(MAX_SYLLABUS_ITEMS);
  });

  it("builds calendar event payloads with safe types", () => {
    const exam = syllabusEventPayload({ id: "s1", title: "Exam 1", type: "exam", date: "2026-10-05" });
    expect(exam).toMatchObject({ title: "Exam 1", type: "exam", allDay: true, description: "Added from a syllabus in Toolbox." });
    const start = new Date(exam.startAt);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(9);
    expect(start.getDate()).toBe(5);
    expect(syllabusEventPayload({ id: "s2", title: "Essay", type: "assignment", date: "2026-10-06" }).type).toBe("deadline");
    expect(syllabusEventPayload({ id: "s3", title: "Chapter", type: "reading", date: "2026-10-07" }).type).toBe("deadline");
  });
});

describe("backup reminder", () => {
  const backupNow = new Date("2026-12-23T12:00:00.000Z");
  const daysAgo = (days: number) => new Date(backupNow.getTime() - days * 86_400_000).toISOString();

  it("maps intervals to days", () => {
    expect(backupIntervalDays("weekly")).toBe(7);
    expect(backupIntervalDays("monthly")).toBe(30);
    expect(backupIntervalDays("off")).toBe(0);
  });

  it("is due when no backup was marked yet", () => {
    expect(backupStatus({ lastBackupAt: null, interval: "weekly" }, backupNow)).toEqual({ due: true, daysLeft: 0, daysSince: null });
  });

  it("counts days since the last backup and days until the next reminder", () => {
    expect(backupStatus({ lastBackupAt: daysAgo(3), interval: "weekly" }, backupNow)).toEqual({ due: false, daysLeft: 4, daysSince: 3 });
    expect(backupStatus({ lastBackupAt: daysAgo(8), interval: "weekly" }, backupNow)).toEqual({ due: true, daysLeft: 0, daysSince: 8 });
    expect(backupStatus({ lastBackupAt: daysAgo(10), interval: "monthly" }, backupNow)).toEqual({ due: false, daysLeft: 20, daysSince: 10 });
  });

  it("never reminds when the interval is off and handles a broken date", () => {
    expect(backupStatus({ lastBackupAt: null, interval: "off" }, backupNow)).toEqual({ due: false, daysLeft: null, daysSince: null });
    expect(backupStatus({ lastBackupAt: "not-a-date", interval: "weekly" }, backupNow)).toEqual({ due: true, daysLeft: 0, daysSince: null });
  });
});
