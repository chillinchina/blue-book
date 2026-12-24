import { describe, expect, it } from "vitest";
import { freeWindowsForDay, suggestStudyBlocks, weeklyFreeMinutes, type PlanClassBlock } from "../../apps/web/src/lib/schedulePlan";

const MIN = 60;
const mondayClass: PlanClassBlock[] = [{ days: [0], start: 10 * MIN, end: 11 * MIN + 30 }];

describe("free windows around classes", () => {
  it("finds free windows between classes inside 9 AM to 9 PM", () => {
    expect(freeWindowsForDay(mondayClass, 0)).toEqual([
      { start: 9 * MIN, end: 10 * MIN },
      { start: 11 * MIN + 30, end: 21 * MIN },
    ]);
    expect(weeklyFreeMinutes(mondayClass, [0])).toBe(630);
  });

  it("treats a day with no classes as a full free window", () => {
    expect(freeWindowsForDay(mondayClass, 1)).toEqual([{ start: 9 * MIN, end: 21 * MIN }]);
  });

  it("merges overlapping class blocks and ignores short passing gaps", () => {
    const blocks: PlanClassBlock[] = [
      { days: [0], start: 9 * MIN, end: 10 * MIN },
      { days: [0], start: 9 * MIN + 30, end: 11 * MIN },
      { days: [0], start: 11 * MIN + 5, end: 12 * MIN },
    ];
    // The 5-minute gap between 11:00 and 11:05 is shorter than the 15-minute minimum.
    expect(freeWindowsForDay(blocks, 0)).toEqual([{ start: 12 * MIN, end: 21 * MIN }]);
  });
});

describe("suggested study blocks", () => {
  it("places blocks inside free windows with a margin from class", () => {
    const blocks = suggestStudyBlocks(mondayClass, {
      count: 3,
      lengthMinutes: 50,
      days: [0],
      maxPerDay: 3,
      marginMinutes: 15,
      breakMinutes: 10,
    });
    expect(blocks).toEqual([
      { day: 0, start: 11 * MIN + 45, end: 12 * MIN + 35 },
      { day: 0, start: 12 * MIN + 45, end: 13 * MIN + 35 },
      { day: 0, start: 13 * MIN + 45, end: 14 * MIN + 35 },
    ]);
    for (const block of blocks) {
      expect(block.end - block.start).toBe(50);
      expect(block.end <= 10 * MIN || block.start >= 11 * MIN + 30).toBe(true);
    }
  });

  it("never overlaps class blocks on any day", () => {
    const classes: PlanClassBlock[] = [
      { days: [0, 2], start: 9 * MIN, end: 12 * MIN },
      { days: [0], start: 14 * MIN, end: 15 * MIN + 30 },
      { days: [1, 3], start: 13 * MIN, end: 14 * MIN + 30 },
    ];
    const blocks = suggestStudyBlocks(classes, { count: 8, lengthMinutes: 50 });
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block.day).toBeGreaterThanOrEqual(0);
      expect(block.day).toBeLessThanOrEqual(4);
      expect(block.start).toBeGreaterThanOrEqual(9 * MIN);
      expect(block.end).toBeLessThanOrEqual(21 * MIN);
      for (const lesson of classes) {
        if (!lesson.days.includes(block.day)) continue;
        expect(block.end <= lesson.start || block.start >= lesson.end).toBe(true);
      }
    }
  });

  it("spreads blocks across weekdays before doubling up", () => {
    const five = suggestStudyBlocks([], { count: 5, lengthMinutes: 50, days: [0, 1, 2, 3, 4] });
    expect(five.map((block) => block.day)).toEqual([0, 1, 2, 3, 4]);
    const six = suggestStudyBlocks([], { count: 6, lengthMinutes: 50, days: [0, 1, 2, 3, 4] });
    expect(six.filter((block) => block.day === 0)).toHaveLength(2);
  });

  it("returns no blocks when the plan leaves no window long enough", () => {
    const packed: PlanClassBlock[] = [{ days: [0], start: 9 * MIN, end: 21 * MIN }];
    expect(suggestStudyBlocks(packed, { count: 2, lengthMinutes: 50, days: [0] })).toEqual([]);
  });
});
