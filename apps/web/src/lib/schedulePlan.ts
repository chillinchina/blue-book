export interface PlanClassBlock {
  days: number[];
  start: number;
  end: number;
}

export interface FreeWindow {
  start: number;
  end: number;
}

export interface StudyBlock {
  day: number;
  start: number;
  end: number;
}

/** Study-time suggestions stay inside a normal waking/study window. */
export const STUDY_DAY_START = 9 * 60;
export const STUDY_DAY_END = 21 * 60;
export const MIN_FREE_GAP_MINUTES = 15;

function mergeIntervals(intervals: FreeWindow[]): FreeWindow[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: FreeWindow[] = [];
  for (const item of sorted) {
    const last = merged[merged.length - 1];
    if (last && item.start <= last.end) last.end = Math.max(last.end, item.end);
    else merged.push({ ...item });
  }
  return merged;
}

/**
 * Free windows on one day inside [dayStart, dayEnd], around class blocks.
 * Gaps shorter than minGapMinutes are ignored so passing periods are not
 * counted as free time.
 */
export function freeWindowsForDay(
  blocks: PlanClassBlock[],
  day: number,
  dayStart: number = STUDY_DAY_START,
  dayEnd: number = STUDY_DAY_END,
  minGapMinutes: number = MIN_FREE_GAP_MINUTES,
): FreeWindow[] {
  if (dayEnd <= dayStart) return [];
  const dayBlocks = blocks
    .filter((block) => block.days.includes(day) && block.end > dayStart && block.start < dayEnd)
    .map((block) => ({ start: Math.max(dayStart, block.start), end: Math.min(dayEnd, block.end) }))
    .filter((block) => block.end > block.start);
  const merged = mergeIntervals(dayBlocks);

  const windows: FreeWindow[] = [];
  let cursor = dayStart;
  for (const block of merged) {
    const gapEnd = Math.min(block.start, dayEnd);
    if (gapEnd - cursor >= minGapMinutes) windows.push({ start: cursor, end: gapEnd });
    cursor = Math.max(cursor, block.end);
  }
  if (dayEnd - cursor >= minGapMinutes) windows.push({ start: cursor, end: dayEnd });
  return windows;
}

/** Total free minutes across the selected days (Monday-Friday by default). */
export function weeklyFreeMinutes(
  blocks: PlanClassBlock[],
  days: number[] = [0, 1, 2, 3, 4],
  dayStart: number = STUDY_DAY_START,
  dayEnd: number = STUDY_DAY_END,
): number {
  return days.reduce(
    (total, day) => total + freeWindowsForDay(blocks, day, dayStart, dayEnd).reduce((sum, window) => sum + (window.end - window.start), 0),
    0,
  );
}

export interface StudyBlockOptions {
  count?: number;
  lengthMinutes?: number;
  days?: number[];
  dayStart?: number;
  dayEnd?: number;
  maxPerDay?: number;
  /** Space kept between a class and a study block. */
  marginMinutes?: number;
  /** Break kept between two study blocks on the same day. */
  breakMinutes?: number;
}

/**
 * Suggest study blocks inside free windows around classes. Blocks spread across
 * days first (up to maxPerDay), keep a margin from classes, and never overlap
 * a class or another study block.
 */
export function suggestStudyBlocks(blocks: PlanClassBlock[], options: StudyBlockOptions = {}): StudyBlock[] {
  const count = Math.max(0, Math.min(14, Math.round(options.count ?? 4)));
  const length = Math.max(15, Math.min(180, Math.round(options.lengthMinutes ?? 50)));
  const dayStart = options.dayStart ?? STUDY_DAY_START;
  const dayEnd = options.dayEnd ?? STUDY_DAY_END;
  const days = Array.from(new Set((options.days ?? [0, 1, 2, 3, 4]).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))).sort((a, b) => a - b);
  const maxPerDay = Math.max(1, Math.round(options.maxPerDay ?? 2));
  const margin = Math.max(0, Math.round(options.marginMinutes ?? 15));
  const breakMinutes = Math.max(0, Math.round(options.breakMinutes ?? 10));

  interface Slot { start: number; end: number; }
  const slotsByDay = new Map<number, Slot[]>();
  for (const day of days) {
    const slots: Slot[] = [];
    for (const window of freeWindowsForDay(blocks, day, dayStart, dayEnd)) {
      const start = window.start + (window.start > dayStart ? margin : 0);
      const end = window.end - (window.end < dayEnd ? margin : 0);
      if (end - start >= length) slots.push({ start, end });
    }
    slotsByDay.set(day, slots);
  }

  const placed: StudyBlock[] = [];
  const perDay = new Map<number, number>(days.map((day) => [day, 0]));
  while (placed.length < count) {
    let bestDay = -1;
    let bestPlaced = Infinity;
    let bestRemaining = 0;
    for (const day of days) {
      const used = perDay.get(day) ?? 0;
      if (used >= maxPerDay) continue;
      const remaining = (slotsByDay.get(day) ?? []).reduce((sum, slot) => sum + Math.max(0, slot.end - slot.start), 0);
      if (remaining < length) continue;
      if (used < bestPlaced || (used === bestPlaced && remaining > bestRemaining)) {
        bestDay = day;
        bestPlaced = used;
        bestRemaining = remaining;
      }
    }
    if (bestDay < 0) break;

    const slots = slotsByDay.get(bestDay) ?? [];
    const slot = slots[0];
    if (!slot) break;
    const start = slot.start;
    const end = start + length;
    placed.push({ day: bestDay, start, end });
    perDay.set(bestDay, (perDay.get(bestDay) ?? 0) + 1);
    slot.start = end + breakMinutes;
    if (slot.end - slot.start < length) slots.shift();
  }

  return placed.sort((a, b) => a.day - b.day || a.start - b.start);
}
