/**
 * FSRS-inspired spaced repetition scheduler.
 *
 * Stability (S) is the number of days until recall probability falls to 90%.
 * Difficulty (D) is on a 1..10 scale. The weights follow the public FSRS-4.5
 * defaults. We keep learning steps simple: "Again" returns in 10 minutes.
 */
export type Rating = 1 | 2 | 3 | 4; // Again | Hard | Good | Easy
export type CardState = 0 | 1 | 2 | 3; // New | Learning | Review | Relearning

export interface SchedulerCard {
  due: string; // ISO timestamp
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: CardState;
  lastReview: string | null;
}

export interface ScheduleResult extends SchedulerCard {
  intervalLabel: string;
}

const W = [
  0.4072, 1.1829, 3.1262, 15.4722, 7.2102, 0.5316, 1.0651, 0.0234, 1.616,
  0.1544, 1.0824, 1.9813, 0.0953, 0.2975, 2.2042, 0.2407, 2.9466,
];
const DECAY = -0.5;
const FACTOR = 19 / 81;
const MIN_STABILITY = 0.1;
const MAX_STABILITY = 3650;
const RELEARN_DELAY_MINUTES = 10;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const newCard = (now = new Date()): SchedulerCard => ({
  due: now.toISOString(),
  stability: 0,
  difficulty: 0,
  elapsedDays: 0,
  scheduledDays: 0,
  reps: 0,
  lapses: 0,
  state: 0,
  lastReview: null,
});

/** Probability that the student still remembers the card today. */
export function retrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / stability, DECAY);
}

function initDifficulty(rating: Rating): number {
  return clamp(W[4] - (rating - 3) * W[5], 1, 10);
}

function initStability(rating: Rating): number {
  return Math.max(W[rating - 1], MIN_STABILITY);
}

function nextDifficulty(difficulty: number, rating: Rating): number {
  const next = difficulty - W[6] * (rating - 3);
  // Mean reversion toward the difficulty of an "Easy" first review.
  const reverted = W[7] * initDifficulty(4) + (1 - W[7]) * next;
  return clamp(reverted, 1, 10);
}

function nextRecallStability(
  difficulty: number,
  stability: number,
  r: number,
  rating: Rating,
): number {
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  const growth =
    1 +
    Math.exp(W[8]) *
      (11 - difficulty) *
      Math.pow(stability, -W[9]) *
      (Math.exp(W[10] * (1 - r)) - 1) *
      hardPenalty *
      easyBonus;
  return clamp(stability * Math.max(growth, 1.05), MIN_STABILITY, MAX_STABILITY);
}

function nextForgetStability(
  difficulty: number,
  stability: number,
  r: number,
): number {
  const next =
    W[11] *
    Math.pow(difficulty, -W[12]) *
    (Math.pow(stability + 1, W[13]) - 1) *
    Math.exp(W[14] * (1 - r));
  return clamp(next, MIN_STABILITY, MAX_STABILITY);
}

function addMinutes(now: Date, minutes: number): string {
  return new Date(now.getTime() + minutes * 60_000).toISOString();
}

function intervalDays(stability: number, minimum = 1): number {
  // At 90% desired retention the interval is approximately equal to stability.
  return Math.max(minimum, Math.round(stability));
}

/**
 * Apply a review rating and return the updated card. Pure: input is not mutated.
 */
export function scheduleCard(
  card: SchedulerCard,
  rating: Rating,
  now = new Date(),
): ScheduleResult {
  if (![1, 2, 3, 4].includes(rating)) {
    throw new Error("Rating must be 1 (Again), 2 (Hard), 3 (Good) or 4 (Easy).");
  }

  const last = card.lastReview ? new Date(card.lastReview) : null;
  const elapsedDays = last
    ? Math.max(0, (now.getTime() - last.getTime()) / 86_400_000)
    : 0;

  // First time this card is reviewed.
  if (card.state === 0 || card.reps === 0 || card.stability <= 0) {
    const stability = initStability(rating);
    const difficulty = initDifficulty(rating);
    const early = rating <= 2;
    return {
      due: early
        ? addMinutes(now, rating === 1 ? RELEARN_DELAY_MINUTES : 6 * 60)
        : addMinutes(now, intervalDays(stability) * 24 * 60),
      stability,
      difficulty,
      elapsedDays,
      scheduledDays: early ? 0 : intervalDays(stability),
      reps: 1,
      lapses: rating === 1 ? 1 : 0,
      state: early ? 1 : 2,
      lastReview: now.toISOString(),
      intervalLabel: early
        ? rating === 1
          ? "in 10 minutes"
          : "in 6 hours"
        : `in ${intervalDays(stability)} ${intervalDays(stability) === 1 ? "day" : "days"}`,
    };
  }

  const r = retrievability(elapsedDays, card.stability);
  const difficulty = nextDifficulty(card.difficulty, rating);

  if (rating === 1) {
    const stability = nextForgetStability(card.difficulty, card.stability, r);
    // Lapsed review cards come back tomorrow; learning cards come back in 10 minutes.
    const due = addMinutes(now, RELEARN_DELAY_MINUTES);
    return {
      due,
      stability,
      difficulty,
      elapsedDays,
      scheduledDays: 0,
      reps: card.reps + 1,
      lapses: card.lapses + 1,
      state: 3,
      lastReview: now.toISOString(),
      intervalLabel: "in 10 minutes",
    };
  }

  const stability = nextRecallStability(
    card.difficulty,
    card.stability,
    r,
    rating,
  );
  const days = intervalDays(stability);
  return {
    due: addMinutes(now, days * 24 * 60),
    stability,
    difficulty,
    elapsedDays,
    scheduledDays: days,
    reps: card.reps + 1,
    lapses: card.lapses,
    state: 2,
    lastReview: now.toISOString(),
    intervalLabel: `in ${days} ${days === 1 ? "day" : "days"}`,
  };
}

/** Preview the next interval label for each rating without changing anything. */
export function previewIntervals(card: SchedulerCard, now = new Date()): Record<Rating, string> {
  return {
    1: scheduleCard(card, 1, now).intervalLabel,
    2: scheduleCard(card, 2, now).intervalLabel,
    3: scheduleCard(card, 3, now).intervalLabel,
    4: scheduleCard(card, 4, now).intervalLabel,
  };
}

/** Cards that are due now, with the most overdue first. */
export function dueCards<T extends Pick<SchedulerCard, "due">>(
  cards: T[],
  now = new Date(),
): T[] {
  return cards
    .filter((card) => new Date(card.due).getTime() <= now.getTime())
    .sort((a, b) => new Date(a.due).getTime() - new Date(b.due).getTime());
}

/** Order cards for cram mode: learning first, then weakest (lowest stability). */
export function cramOrder<T extends Pick<SchedulerCard, "state" | "stability" | "difficulty">>(
  cards: T[],
): T[] {
  return [...cards].sort((a, b) => {
    const priority = (card: T) =>
      (card.state === 1 || card.state === 3 ? 100 : 0) +
      (10 - Math.min(card.stability, 10)) +
      (card.difficulty > 0 ? (10 - card.difficulty) / 2 : 2);
    return priority(b) - priority(a);
  });
}

/** Rough estimate of retention across all reviewed cards. */
export function estimatedRetention(
  cards: Pick<SchedulerCard, "stability" | "lastReview" | "state">[],
  now = new Date(),
): number {
  const reviewed = cards.filter((c) => c.stability > 0 && c.lastReview);
  if (reviewed.length === 0) return 0;
  const total = reviewed.reduce((sum, card) => {
    const elapsed = Math.max(
      0,
      (now.getTime() - new Date(card.lastReview as string).getTime()) / 86_400_000,
    );
    return sum + retrievability(elapsed, card.stability);
  }, 0);
  return Math.round((total / reviewed.length) * 100);
}
