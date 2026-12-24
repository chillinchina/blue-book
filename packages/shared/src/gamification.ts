/** Small, guilt-free gamification helpers. No penalties, ever. */

export interface XpEvent {
  kind: string;
  points: number;
  createdAt: string; // ISO
}

/** Level curve: level 2 at 100 XP, level 3 at 260 XP, and so on. */
export function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  return Math.round(50 * (level - 1) * (level + 1));
}

export function levelFromXp(xp: number): { level: number; title: string; current: number; next: number; progress: number } {
  const safeXp = Math.max(0, xp);
  let level = 1;
  while (level < 99 && safeXp >= xpForLevel(level + 1)) level += 1;
  const current = xpForLevel(level);
  const next = xpForLevel(level + 1);
  const span = Math.max(1, next - current);
  return {
    level,
    title: levelTitle(level),
    current,
    next,
    progress: Math.min(1, Math.max(0, (safeXp - current) / span)),
  };
}

function levelTitle(level: number): string {
  if (level >= 20) return "Campus legend";
  if (level >= 14) return "Blue Book scholar";
  if (level >= 10) return "Steady climber";
  if (level >= 6) return "Semester strategist";
  if (level >= 3) return "Momentum maker";
  return "Fresh page";
}

/**
 * Count consecutive study days ending today or yesterday. Freeze dates bridge
 * a missed day without breaking the streak and without adding XP.
 */
export function studyStreak(events: Pick<XpEvent, "createdAt">[], freezeDates: string[] = [], now = new Date()): number {
  const activeDays = new Set(events.map((event) => event.createdAt.slice(0, 10)));
  const freezes = new Set(freezeDates);
  let cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const key = (d: Date) => d.toISOString().slice(0, 10);

  if (!activeDays.has(key(cursor)) && !freezes.has(key(cursor))) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  let streak = 0;
  let guard = 0;
  while (guard < 3650) {
    guard += 1;
    const day = key(cursor);
    if (activeDays.has(day)) {
      streak += 1;
    } else if (freezes.has(day)) {
      // Freeze keeps the chain alive but does not count as a study day.
    } else {
      break;
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export interface Badge {
  id: string;
  name: string;
  description: string;
  earned: boolean;
  progress: number; // 0..1
}

export function computeBadges(stats: {
  cardsReviewed: number;
  notes: number;
  quizzes: number;
  lectures: number;
  meals: number;
  streak: number;
  focusSessions: number;
}): Badge[] {
  const badge = (id: string, name: string, description: string, value: number, target: number): Badge => ({
    id,
    name,
    description,
    earned: value >= target,
    progress: Math.min(1, Math.max(0, value / target)),
  });
  return [
    badge("first-note", "First page", "Write your first note", stats.notes, 1),
    badge("ten-cards", "Ten deep", "Review 10 cards", stats.cardsReviewed, 10),
    badge("century", "Century club", "Review 100 cards", stats.cardsReviewed, 100),
    badge("quiz-whiz", "Quiz whiz", "Finish 3 practice quizzes", stats.quizzes, 3),
    badge("lecture-notes", "Front row", "Record a lecture", stats.lectures, 1),
    badge("meal-prep", "Batch boss", "Plan a week of meals", stats.meals, 1),
    badge("streak-7", "Seven in a row", "Study for 7 days", stats.streak, 7),
    badge("focus-5", "Deep work", "Finish 5 focus sessions", stats.focusSessions, 5),
  ];
}

export const XP = {
  review: 5,
  note: 15,
  quizComplete: 25,
  lecture: 30,
  mealPlan: 20,
  focusSession: 15,
  homework: 10,
  flashcardGen: 10,
  dailyFirst: 10,
} as const;
