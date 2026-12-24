/* Pure reading-time helpers for the Course readings page. No DOM or network. */

export const DEFAULT_PAGES_PER_HOUR = 20;
export const MIN_PAGES_PER_HOUR = 5;
export const MAX_PAGES_PER_HOUR = 200;
export const DEFAULT_PAGES_TONIGHT = 10;

/** Clamp a reading speed to a sensible range. Returns the default for bad input. */
export function clampPagesPerHour(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_PAGES_PER_HOUR;
  return Math.min(MAX_PAGES_PER_HOUR, Math.max(MIN_PAGES_PER_HOUR, Math.round(value)));
}

/** Minutes needed to read a number of pages at a given speed. Null for bad input. */
export function minutesForPages(pages: number, pagesPerHour: number): number | null {
  if (!Number.isFinite(pages) || pages < 0) return null;
  if (!Number.isFinite(pagesPerHour) || pagesPerHour <= 0) return null;
  if (pages === 0) return 0;
  return Math.round((pages / pagesPerHour) * 60);
}

/** Human-friendly reading time like "35 min" or "1 h 20 min". */
export function formatReadingMinutes(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return "—";
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} min`;
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** Pages per night needed to finish in the nights left. Due today or overdue means all pages now. */
export function pagesPerNightNeeded(pagesLeft: number, nightsLeft: number): number | null {
  if (!Number.isFinite(pagesLeft) || pagesLeft < 0) return null;
  if (pagesLeft === 0) return 0;
  if (!Number.isFinite(nightsLeft)) return null;
  if (nightsLeft <= 0) return Math.ceil(pagesLeft);
  return Math.ceil(pagesLeft / nightsLeft);
}

export interface ReadingPaceInput {
  pagesLeft: number;
  /** Whole days until the due date. Negative or zero means due now. Null when no due date is set. */
  daysLeft: number | null;
  pagesPerHour: number;
  /** How many pages the student plans to read tonight. */
  pagesTonight: number;
}

export interface ReadingPace {
  pagesLeft: number;
  /** Minutes for tonight's planned pages (capped at what is left). */
  minutesTonight: number | null;
  /** Minutes for all pages left. */
  minutesToFinish: number | null;
  /** Days needed to finish at the nightly plan. Null when the plan is zero. */
  daysToFinishAtPlan: number | null;
  /** Nights until the due date (0 when due today or overdue). Null when no due date. */
  nightsLeft: number | null;
  /** Pages per night needed to finish on time. Null when no due date. */
  pagesPerNight: number | null;
  /** Minutes per night needed at the student's reading speed. Null when no due date. */
  minutesPerNight: number | null;
  /** True when tonight's plan covers the needed pages per night. Null when there is no due date. */
  onPace: boolean | null;
  /** Short plain-language status for the UI. */
  status: "done" | "no-due-date" | "due-now" | "on-pace" | "behind" | "unknown";
}

export function readingPace(input: ReadingPaceInput): ReadingPace {
  const pagesLeft = Number.isFinite(input.pagesLeft) ? Math.max(0, input.pagesLeft) : 0;
  const speed = Number.isFinite(input.pagesPerHour) && input.pagesPerHour > 0 ? input.pagesPerHour : DEFAULT_PAGES_PER_HOUR;
  const pagesTonight = Number.isFinite(input.pagesTonight) ? Math.max(0, input.pagesTonight) : 0;
  const minutesTonight = minutesForPages(Math.min(pagesLeft, pagesTonight), speed);
  const minutesToFinish = minutesForPages(pagesLeft, speed);
  const daysToFinishAtPlan = pagesLeft === 0 ? 0 : pagesTonight > 0 ? Math.ceil(pagesLeft / pagesTonight) : null;

  if (pagesLeft === 0) {
    return {
      pagesLeft: 0,
      minutesTonight: 0,
      minutesToFinish: 0,
      daysToFinishAtPlan: 0,
      nightsLeft: 0,
      pagesPerNight: 0,
      minutesPerNight: 0,
      onPace: true,
      status: "done",
    };
  }

  if (input.daysLeft === null || !Number.isFinite(input.daysLeft)) {
    return {
      pagesLeft,
      minutesTonight,
      minutesToFinish,
      daysToFinishAtPlan,
      nightsLeft: null,
      pagesPerNight: null,
      minutesPerNight: null,
      onPace: null,
      status: "no-due-date",
    };
  }

  const daysLeft = Math.floor(input.daysLeft);
  const nightsLeft = Math.max(0, daysLeft);
  const pagesPerNight = pagesPerNightNeeded(pagesLeft, nightsLeft);
  const minutesPerNight = pagesPerNight === null ? null : minutesForPages(pagesPerNight, speed);
  const onPace = pagesPerNight === null ? null : pagesTonight >= pagesPerNight;
  let status: ReadingPace["status"];
  if (nightsLeft <= 0) status = onPace ? "on-pace" : "due-now";
  else status = onPace ? "on-pace" : "behind";

  return {
    pagesLeft,
    minutesTonight,
    minutesToFinish,
    daysToFinishAtPlan,
    nightsLeft,
    pagesPerNight,
    minutesPerNight,
    onPace,
    status,
  };
}
