import { describe, expect, it } from "vitest";
import {
  CLUB_IDEAS, CONFLICT_GUIDE, birthdayLabel, buildConflictScript, clockLabel, collectSignupDeadlines, currentOneNew,
  deadlineLabel, extendWalk, filterSavedClubs, freeSlotLabel, freeTimeOverlap, hallOpenNow, hallStatus, initialCampusBoardState,
  isValidClock, isValidDateKey, minutesToClock, nextBirthday, normalizeCampusBoardState, parseClockToMinutes, pickOneNewIdea,
  searchClubIdeas, walkDeadlineMs, walkEtaLabel, walkRemainingMs, ONE_NEW_IDEAS,
  type ActiveWalk, type CampusBoardState, type FreeSlot, type JobOpening, type Meetup, type SavedClub, type SportSignup,
} from "../../apps/web/src/lib/campusBoard";

function slot(id: string, day: number, start: string, end: string): FreeSlot {
  return { id, day, start, end };
}

function club(overrides: Partial<SavedClub> = {}): SavedClub {
  return {
    id: "club-1", name: "Film club", interest: "arts", day: 2, time: "6 PM", place: "Hall 2",
    contact: "", link: "", wantVisit: false, signupDeadline: "", ...overrides,
  };
}

describe("campus board clock helpers", () => {
  it("parses valid clocks and rejects bad values", () => {
    expect(parseClockToMinutes("00:00")).toBe(0);
    expect(parseClockToMinutes("09:30")).toBe(570);
    expect(parseClockToMinutes("23:59")).toBe(1439);
    expect(parseClockToMinutes("24:00")).toBeNull();
    expect(parseClockToMinutes("9:30")).toBeNull();
    expect(parseClockToMinutes("noon")).toBeNull();
    expect(isValidClock("08:05")).toBe(true);
    expect(isValidClock("8:05")).toBe(false);
  });

  it("formats minutes and clocks for display", () => {
    expect(minutesToClock(570)).toBe("09:30");
    expect(minutesToClock(-20)).toBe("00:00");
    expect(minutesToClock(5000)).toBe("23:59");
    expect(clockLabel("00:00")).toBe("12:00 AM");
    expect(clockLabel("12:00")).toBe("12:00 PM");
    expect(clockLabel("13:05")).toBe("1:05 PM");
  });

  it("checks date keys", () => {
    expect(isValidDateKey("2026-12-23")).toBe(true);
    expect(isValidDateKey("2026-02-30")).toBe(false);
    expect(isValidDateKey("")).toBe(false);
  });
});

describe("club finder helpers", () => {
  it("searches built-in ideas by text and day", () => {
    expect(CLUB_IDEAS.length).toBeGreaterThan(20);
    expect(searchClubIdeas("music").some((idea) => /music|choir|band/i.test(idea.name))).toBe(true);
    expect(searchClubIdeas("zzzz-nothing").length).toBe(0);
    const monday = searchClubIdeas("", 0);
    expect(monday.length).toBeGreaterThan(0);
    expect(monday.every((idea) => idea.days.includes(0))).toBe(true);
    expect(searchClubIdeas("", 6).every((idea) => idea.days.includes(6))).toBe(true);
  });

  it("filters saved clubs by query and day", () => {
    const clubs = [club({ id: "a", name: "Film club", day: 2 }), club({ id: "b", name: "Robotics club", interest: "stem", day: 4 })];
    expect(filterSavedClubs(clubs, "film").map((item) => item.id)).toEqual(["a"]);
    expect(filterSavedClubs(clubs, "", 4).map((item) => item.id)).toEqual(["b"]);
    expect(filterSavedClubs(clubs, "club", null).length).toBe(2);
    expect(filterSavedClubs(clubs, "stem").map((item) => item.id)).toEqual(["b"]);
  });
});

describe("free time overlap", () => {
  it("finds overlapping windows on the same day", () => {
    const mine = [slot("a", 0, "10:00", "12:00"), slot("b", 0, "14:00", "16:00")];
    const theirs = [slot("c", 0, "11:00", "15:00")];
    expect(freeTimeOverlap(mine, theirs)).toEqual([
      { day: 0, start: "11:00", end: "12:00", minutes: 60 },
      { day: 0, start: "14:00", end: "15:00", minutes: 60 },
    ]);
  });

  it("returns nothing for different days or touching slots", () => {
    expect(freeTimeOverlap([slot("a", 0, "10:00", "12:00")], [slot("b", 1, "10:00", "12:00")])).toEqual([]);
    expect(freeTimeOverlap([slot("a", 0, "10:00", "12:00")], [slot("b", 0, "12:00", "14:00")])).toEqual([]);
  });

  it("sorts by day and start and ignores invalid slots", () => {
    const mine = [slot("a", 4, "09:00", "11:00"), slot("b", 0, "15:00", "17:00"), slot("bad", 0, "13:00", "12:00")];
    const theirs = [slot("c", 0, "14:00", "16:00"), slot("d", 4, "10:00", "12:00"), slot("bad2", 0, "nope", "16:00")];
    expect(freeTimeOverlap(mine, theirs)).toEqual([
      { day: 0, start: "15:00", end: "16:00", minutes: 60 },
      { day: 4, start: "10:00", end: "11:00", minutes: 60 },
    ]);
  });

  it("formats a slot label", () => {
    expect(freeSlotLabel({ day: 2, start: "13:00", end: "14:30" })).toBe("Wed 1:00 PM–2:30 PM");
  });
});

describe("signup deadlines", () => {
  const today = "2026-12-23";
  const clubs: SavedClub[] = [club({ id: "c1", name: "Film club", signupDeadline: "2026-12-30", wantVisit: true }), club({ id: "c2", name: "No date", signupDeadline: "" })];
  const sports: SportSignup[] = [
    { id: "s1", sport: "Soccer", team: "Rockets", deadline: "2026-12-23", fee: "", place: "", contact: "", signedUp: false },
    { id: "s2", sport: "Basketball", team: "", deadline: "2026-12-20", fee: "", place: "", contact: "", signedUp: false },
  ];
  const meetups: Meetup[] = [{ id: "m1", title: "CS meetup", major: "", year: "", place: "", date: "", time: "", signupBy: "2027-01-05", spots: "", interested: false }];
  const jobs: JobOpening[] = [
    { id: "j1", title: "Library aide", employer: "Library", pay: "", hours: "", location: "", deadline: "2026-12-24", link: "", notes: "", status: "applied" },
    { id: "j2", title: "Closed job", employer: "", pay: "", hours: "", location: "", deadline: "2026-12-22", link: "", notes: "", status: "closed" },
  ];

  it("collects upcoming deadlines first, sorted by date", () => {
    const rows = collectSignupDeadlines({ clubs, sports, meetups, jobs }, today);
    expect(rows.map((row) => `${row.kind}:${row.id}`)).toEqual([
      "sport:s1", "job:j1", "club:c1", "meetup:m1", "job:j2", "sport:s2",
    ]);
    expect(rows[0]).toMatchObject({ daysLeft: 0, passed: false, urgent: true, label: "Due today", done: false });
    expect(rows[1]).toMatchObject({ daysLeft: 1, urgent: true, label: "Due tomorrow" });
    expect(rows[2]).toMatchObject({ daysLeft: 7, urgent: true, done: true, title: "Film club" });
    expect(rows[3]).toMatchObject({ daysLeft: 13, urgent: false, label: "Due in 13 days" });
    expect(rows[4]).toMatchObject({ passed: true, done: true });
    expect(rows[5]).toMatchObject({ passed: true, done: false, daysLeft: -3, label: "Passed 3 days ago" });
  });

  it("handles empty input and labels", () => {
    expect(collectSignupDeadlines({ clubs: [], sports: [], meetups: [], jobs: [] }, today)).toEqual([]);
    expect(deadlineLabel(-1)).toBe("Passed yesterday");
    expect(deadlineLabel(2)).toBe("Due in 2 days");
  });
});

describe("birthday helpers", () => {
  it("finds the next birthday this year", () => {
    expect(nextBirthday(12, 25, "2026-12-23")).toEqual({ dateKey: "2026-12-25", daysAway: 2 });
    expect(nextBirthday(12, 23, "2026-12-23")).toEqual({ dateKey: "2026-12-23", daysAway: 0 });
  });

  it("rolls over to next year after the date has passed", () => {
    expect(nextBirthday(12, 22, "2026-12-23")).toEqual({ dateKey: "2027-12-22", daysAway: 364 });
    expect(nextBirthday(1, 1, "2026-12-31")).toEqual({ dateKey: "2027-01-01", daysAway: 1 });
  });

  it("handles Feb 29 in non-leap years", () => {
    expect(nextBirthday(2, 29, "2026-01-10")).toEqual({ dateKey: "2026-02-28", daysAway: 49 });
    expect(nextBirthday(2, 29, "2027-03-01")).toEqual({ dateKey: "2028-02-29", daysAway: 365 });
  });

  it("rejects impossible dates", () => {
    expect(nextBirthday(0, 10, "2026-01-01")).toBeNull();
    expect(nextBirthday(13, 10, "2026-01-01")).toBeNull();
    expect(nextBirthday(4, 31, "2026-01-01")).toBeNull();
    expect(nextBirthday(2, 30, "2026-01-01")).toBeNull();
    expect(nextBirthday(5, 10, "not-a-date")).toBeNull();
  });

  it("labels days away", () => {
    expect(birthdayLabel(0)).toBe("Today");
    expect(birthdayLabel(1)).toBe("Tomorrow");
    expect(birthdayLabel(9)).toBe("In 9 days");
  });
});

describe("dining hall hours", () => {
  const hall = { open: "08:00", close: "20:00", closedDays: [5, 6] };

  it("checks normal open hours", () => {
    expect(hallOpenNow(hall, 0, 7 * 60 + 59)).toBe(false);
    expect(hallOpenNow(hall, 0, 8 * 60)).toBe(true);
    expect(hallOpenNow(hall, 0, 19 * 60 + 59)).toBe(true);
    expect(hallOpenNow(hall, 0, 20 * 60)).toBe(false);
    expect(hallOpenNow(hall, 5, 12 * 60)).toBe(false);
    expect(hallOpenNow(hall, 6, 12 * 60)).toBe(false);
  });

  it("checks overnight hours", () => {
    const late = { open: "22:00", close: "02:00", closedDays: [] };
    expect(hallOpenNow(late, 1, 23 * 60)).toBe(true);
    expect(hallOpenNow(late, 1, 60)).toBe(true);
    expect(hallOpenNow(late, 1, 12 * 60)).toBe(false);
  });

  it("reports a clear status", () => {
    expect(hallStatus(hall, 0, 9 * 60)).toBe("open");
    expect(hallStatus(hall, 0, 21 * 60)).toBe("closed");
    expect(hallStatus(hall, 5, 12 * 60)).toBe("closed-today");
    expect(hallStatus({ open: "", close: "20:00", closedDays: [] }, 0, 600)).toBe("unset");
    expect(hallOpenNow({ open: "10:00", close: "10:00", closedDays: [] }, 0, 600)).toBe(false);
  });
});

describe("walk-home timer", () => {
  const walk: ActiveWalk = { id: "w1", friend: "Sam", phone: "", startedAtMs: 1_000_000, minutes: 20 };

  it("computes the deadline and remaining time", () => {
    expect(walkDeadlineMs(walk)).toBe(1_000_000 + 20 * 60_000);
    expect(walkRemainingMs(walk, 1_000_000)).toBe(1_200_000);
    expect(walkRemainingMs(walk, 1_000_000 + 20 * 60_000)).toBe(0);
    expect(walkRemainingMs(walk, 1_000_000 + 25 * 60_000)).toBe(-300_000);
    expect(walkEtaLabel(walk)).toMatch(/\d{1,2}:\d{2}\s?(AM|PM)/);
  });

  it("extends an overdue walk from now, not from the old start", () => {
    const nowMs = 1_000_000 + 25 * 60_000;
    const next = extendWalk(walk, 5, nowMs);
    expect(next.startedAtMs).toBe(nowMs);
    expect(next.minutes).toBe(5);
    expect(walkRemainingMs(next, nowMs)).toBe(5 * 60_000);
    expect(next.friend).toBe("Sam");
  });

  it("extends a walk that is still in progress from its original start", () => {
    const nowMs = 1_000_000 + 5 * 60_000;
    const next = extendWalk(walk, 5, nowMs);
    expect(next.startedAtMs).toBe(walk.startedAtMs);
    expect(next.minutes).toBe(25);
    expect(walkRemainingMs(next, nowMs)).toBe(20 * 60_000);
  });

  it("clamps extra minutes", () => {
    expect(extendWalk(walk, -4, 1_000_000).minutes).toBe(21);
    expect(extendWalk(walk, 10_000, 1_000_000).minutes).toBe(140);
  });
});

describe("one new thing", () => {
  it("picks ideas with wrap-around", () => {
    expect(pickOneNewIdea(0)).toBe(ONE_NEW_IDEAS[0]);
    expect(pickOneNewIdea(ONE_NEW_IDEAS.length)).toBe(ONE_NEW_IDEAS[0]);
    expect(pickOneNewIdea(ONE_NEW_IDEAS.length + 1)).toBe(ONE_NEW_IDEAS[1]);
    expect(pickOneNewIdea(-1)).toBe(ONE_NEW_IDEAS[ONE_NEW_IDEAS.length - 1]);
  });

  it("rolls over when the week changes", () => {
    const wednesday = new Date(2026, 11, 23, 12);
    const sameWeek = currentOneNew({ week: "2026-12-21", offset: 3, done: true }, wednesday);
    expect(sameWeek).toEqual({ week: "2026-12-21", offset: 3, done: true });
    const nextWeek = currentOneNew({ week: "2026-12-21", offset: 3, done: true }, new Date(2026, 11, 28, 12));
    expect(nextWeek).toEqual({ week: "2026-12-28", offset: 0, done: false });
  });
});

describe("roommate conflict script", () => {
  it("has a guide for every issue", () => {
    expect(Object.keys(CONFLICT_GUIDE).sort()).toEqual(["chores", "cleanliness", "guests", "money", "noise"]);
    for (const guide of Object.values(CONFLICT_GUIDE)) {
      expect(guide.steps.length).toBeGreaterThanOrEqual(4);
      expect(guide.tip.length).toBeGreaterThan(10);
    }
  });

  it("builds a script with the filled blanks and sensible defaults", () => {
    const script = buildConflictScript({ issue: "noise", feeling: "tired", when: "when music plays after midnight", need: "quiet after 11 pm weekdays" });
    expect(script).toContain("I feel tired when music plays after midnight.");
    expect(script).toContain("quiet after 11 pm weekdays");
    expect(script).toContain("Noise".toLowerCase());
    const fallback = buildConflictScript({ issue: "guests", feeling: "", when: "", need: "" });
    expect(fallback).toContain("I feel frustrated when it happens late at night.");
    expect(fallback).toContain("a quiet room after 11 pm");
  });
});

describe("campus board state normalization", () => {
  it("returns defaults for bad input", () => {
    const base = normalizeCampusBoardState(null);
    expect(base).toEqual(initialCampusBoardState());
    expect(base.resources.length).toBeGreaterThan(5);
    expect(base.resources.find((item) => item.id === "res-tutoring")?.name).toBe("Tutoring center");
    expect(normalizeCampusBoardState("nope")).toEqual(initialCampusBoardState());
  });

  it("drops bad entries and clamps values", () => {
    const state = normalizeCampusBoardState({
      clubs: [
        { id: "c1", name: "  Film club  ", interest: "arts", day: 2, wantVisit: true, signupDeadline: "2026-12-30" },
        { name: "   " },
        { name: "Bad day", day: 99, signupDeadline: "not-a-date" },
        "nope",
      ],
      food: [{ what: "Pizza", date: "2026-02-30" }, { what: "" }],
      walk: { active: { friend: "Sam", minutes: 5000, startedAtMs: Date.now() }, history: [{ friend: "Sam", outcome: "late" }] },
      birthdays: [{ name: "Jo", month: 99, day: -2, remindDays: 500, sentForYear: "2026" }],
      halls: [{ name: "East", open: "08:00", close: "20:00", closedDays: [0, 9, 0, "x"] }],
      jobs: [{ title: "Aide", status: "weird" }],
      oneNew: { week: "bad", offset: -5, done: "yes" },
      freeTime: {
        me: "Sam",
        slots: [{ day: 1, start: "10:00", end: "12:00" }, { day: 1, start: "12:00", end: "10:00" }],
        friends: [{ name: "Jo", slots: [{ day: 7, start: "09:00", end: "10:00" }] }, { name: "" }],
      },
    });
    expect(state.clubs.length).toBe(2);
    expect(state.clubs[0]).toMatchObject({ id: "c1", name: "Film club", day: 2, wantVisit: true, signupDeadline: "2026-12-30" });
    expect(state.clubs[1]).toMatchObject({ name: "Bad day", day: -1, signupDeadline: "" });
    expect(state.food.length).toBe(1);
    expect(state.food[0].date).not.toBe("2026-02-30");
    expect(state.walk.active?.minutes).toBe(600);
    expect(state.walk.history.length).toBe(1);
    expect(state.walk.history[0].outcome).toBe("late");
    expect(state.birthdays[0]).toMatchObject({ month: 12, day: 1, remindDays: 60, sentForYear: 2026 });
    expect(state.halls[0].closedDays).toEqual([0]);
    expect(state.jobs[0].status).toBe("interested");
    expect(state.oneNew).toEqual({ week: "", offset: 0, done: false });
    expect(state.freeTime.slots.length).toBe(1);
    expect(state.freeTime.friends.length).toBe(1);
    expect(state.freeTime.friends[0].slots[0].day).toBe(0);
  });

  it("keeps an empty resource list when the user removed every resource", () => {
    const state: Partial<CampusBoardState> = { resources: [] };
    expect(normalizeCampusBoardState(state).resources).toEqual([]);
    expect(normalizeCampusBoardState({}).resources.length).toBeGreaterThan(0);
  });

  it("caps long lists at 150 items", () => {
    const many = Array.from({ length: 200 }, (_, index) => ({ name: `Club ${index}` }));
    expect(normalizeCampusBoardState({ clubs: many }).clubs.length).toBe(150);
  });
});
