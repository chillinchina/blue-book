export type VocabSource = "roleplay" | "manual";

export interface ReviewVocabItem {
  id: string;
  word: string;
  translation: string;
  mastery: number;
  addedAt?: string;
  language: string;
  source?: VocabSource;
  lastReviewedAt?: string;
  reviewCount?: number;
}

export interface VocabReviewState {
  streak: number;
  lastCompletedOn: string;
}

export const MAX_DAILY_REVIEW = 6;

/** Local calendar day as YYYY-MM-DD, so reviews reset at the user's midnight. */
export function localDayKey(date: Date = new Date()): string {
  if (Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function previousLocalDayKey(date: Date): string {
  return localDayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1));
}

/** Days until a reviewed word comes back: 1 for new, 2 for learning, 7 for known. */
export function reviewIntervalDays(mastery: number): number {
  const level = Math.max(0, Math.min(2, Math.round(Number(mastery) || 0)));
  if (level >= 2) return 7;
  if (level === 1) return 2;
  return 1;
}

/** Move mastery one step toward Known when remembered; never retire a word. */
export function nextMastery(mastery: number, remembered: boolean): number {
  const base = Math.max(0, Math.min(2, Math.round(Number(mastery) || 0)));
  return remembered ? Math.min(2, base + 1) : Math.min(base, 1);
}

/** True when a word is due again on its spaced schedule. */
export function isDueForReview(item: Pick<ReviewVocabItem, "mastery" | "lastReviewedAt">, now: Date = new Date()): boolean {
  const mastery = Math.max(0, Math.min(2, Number(item.mastery) || 0));
  if (!item.lastReviewedAt) return mastery < 2;
  const reviewed = new Date(item.lastReviewedAt);
  if (Number.isNaN(reviewed.getTime())) return mastery < 2;
  const elapsedDays = (now.getTime() - reviewed.getTime()) / 86_400_000;
  return elapsedDays >= reviewIntervalDays(mastery);
}

/**
 * Pick words due for a short daily review. Words saved from roleplay come
 * first, then new words, then older reviews. Reviewed words return on a
 * spaced schedule (new sooner, Known after a week) instead of retiring.
 */
export function selectDailyReview<T extends ReviewVocabItem>(
  vocab: T[],
  language: string,
  now: Date = new Date(),
  limit: number = MAX_DAILY_REVIEW,
): T[] {
  const sourceRank = (item: T): number => (item.source === "roleplay" ? 0 : 1);
  const lastReviewedRank = (item: T): number => {
    if (!item.lastReviewedAt) return 0;
    const time = new Date(item.lastReviewedAt).getTime();
    return Number.isFinite(time) ? time : 0;
  };
  return vocab
    .filter((item) => item.language === language && isDueForReview(item, now))
    .sort(
      (a, b) =>
        sourceRank(a) - sourceRank(b) ||
        (Number(a.mastery) || 0) - (Number(b.mastery) || 0) ||
        lastReviewedRank(a) - lastReviewedRank(b) ||
        (a.addedAt ?? "").localeCompare(b.addedAt ?? "") ||
        a.word.localeCompare(b.word),
    )
    .slice(0, Math.max(0, limit));
}

/** Advance the daily review streak once a review round is completed. */
export function completeDailyReview(stats: VocabReviewState | null | undefined, now: Date = new Date()): VocabReviewState {
  const today = localDayKey(now);
  const previous = stats ?? { streak: 0, lastCompletedOn: "" };
  if (previous.lastCompletedOn === today) return { streak: Math.max(0, previous.streak), lastCompletedOn: today };
  const streak = previous.lastCompletedOn === previousLocalDayKey(now) ? Math.max(0, previous.streak) + 1 : 1;
  return { streak, lastCompletedOn: today };
}
