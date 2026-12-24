import { describe, expect, it } from "vitest";
import { completeDailyReview, isDueForReview, localDayKey, nextMastery, selectDailyReview, type ReviewVocabItem } from "../../apps/web/src/lib/vocabReview";

const now = new Date(2026, 11, 20, 12, 0, 0);
const yesterday = new Date(2026, 11, 19, 10, 0, 0).toISOString();
const todayEarlier = new Date(2026, 11, 20, 8, 0, 0).toISOString();

const vocab: ReviewVocabItem[] = [
  { id: "r1", word: "hola", translation: "hi", mastery: 0, addedAt: "2026-12-01T10:00:00.000Z", language: "Spanish", source: "roleplay" },
  { id: "r5", word: "gracias", translation: "thanks", mastery: 0, addedAt: "2026-12-02T10:00:00.000Z", language: "Spanish", source: "roleplay", lastReviewedAt: yesterday },
  { id: "r2", word: "por favor", translation: "please", mastery: 1, addedAt: "2026-12-03T10:00:00.000Z", language: "Spanish", source: "roleplay" },
  { id: "r3", word: "adiós", translation: "bye", mastery: 2, addedAt: "2026-12-04T10:00:00.000Z", language: "Spanish", source: "roleplay" },
  { id: "r4", word: "bueno", translation: "good", mastery: 0, addedAt: "2026-12-05T10:00:00.000Z", language: "Spanish", source: "roleplay", lastReviewedAt: todayEarlier },
  { id: "m1", word: "libro", translation: "book", mastery: 0, addedAt: "2026-12-06T10:00:00.000Z", language: "Spanish", source: "manual" },
  { id: "m2", word: "mesa", translation: "table", mastery: 1, addedAt: "2026-12-07T10:00:00.000Z", language: "Spanish", source: "manual" },
  { id: "m3", word: "silla", translation: "chair", mastery: 2, addedAt: "2026-12-08T10:00:00.000Z", language: "Spanish", source: "manual" },
  { id: "o1", word: "bonjour", translation: "hello", mastery: 0, addedAt: "2026-12-09T10:00:00.000Z", language: "French", source: "roleplay" },
];

describe("daily vocab review selection", () => {
  it("puts roleplay words first, then new words, then older reviews", () => {
    const due = selectDailyReview(vocab, "Spanish", now, 10);
    expect(due.map((item) => item.id)).toEqual(["r1", "r5", "r2", "m1", "m2"]);
  });

  it("excludes known words, words reviewed today, and other languages", () => {
    const due = selectDailyReview(vocab, "Spanish", now, 10).map((item) => item.id);
    expect(due).not.toContain("r3");
    expect(due).not.toContain("r4");
    expect(due).not.toContain("m3");
    expect(due).not.toContain("o1");
  });

  it("limits how many words a review round shows", () => {
    const due = selectDailyReview(vocab, "Spanish", now, 3);
    expect(due.map((item) => item.id)).toEqual(["r1", "r5", "r2"]);
  });

  it("returns an empty list when everything is known or already reviewed", () => {
    const caughtUp = vocab.filter((item) => item.id === "r3" || item.id === "r4");
    expect(selectDailyReview(caughtUp, "Spanish", now)).toEqual([]);
  });
});

describe("spaced return after review", () => {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const item = (mastery: number, days: number): ReviewVocabItem => ({
    id: `item-${mastery}-${days}`, word: "palabra", translation: "word", mastery, language: "Spanish", source: "roleplay", lastReviewedAt: daysAgo(days),
  });

  it("brings words back sooner when new and later when known", () => {
    expect(isDueForReview(item(0, 0.5), now)).toBe(false);
    expect(isDueForReview(item(0, 1), now)).toBe(true);
    expect(isDueForReview(item(1, 1), now)).toBe(false);
    expect(isDueForReview(item(1, 2), now)).toBe(true);
    expect(isDueForReview(item(2, 6), now)).toBe(false);
    expect(isDueForReview(item(2, 7), now)).toBe(true);
  });

  it("keeps legacy Known words out until they have a review date", () => {
    expect(isDueForReview({ mastery: 2 }, now)).toBe(false);
  });

  it("returns a word rated Got it again in a later round", () => {
    const known: ReviewVocabItem = { id: "k1", word: "hola", translation: "hi", mastery: 2, language: "Spanish", source: "roleplay", lastReviewedAt: now.toISOString() };
    expect(selectDailyReview([known], "Spanish", now)).toEqual([]);
    const weekLater = new Date(now.getTime() + 7 * 86_400_000);
    expect(selectDailyReview([known], "Spanish", weekLater).map((entry) => entry.id)).toEqual(["k1"]);
  });

  it("moves mastery toward Known without retiring a word", () => {
    expect(nextMastery(0, true)).toBe(1);
    expect(nextMastery(1, true)).toBe(2);
    expect(nextMastery(2, true)).toBe(2);
    expect(nextMastery(0, false)).toBe(0);
    expect(nextMastery(1, false)).toBe(1);
  });
});

describe("daily review streak", () => {
  it("starts at 1 on the first completed review", () => {
    expect(completeDailyReview({ streak: 0, lastCompletedOn: "" }, now)).toEqual({ streak: 1, lastCompletedOn: localDayKey(now) });
  });

  it("continues a streak from yesterday and does not double count the same day", () => {
    const yesterdayKey = localDayKey(new Date(2026, 11, 19, 12, 0, 0));
    const continued = completeDailyReview({ streak: 3, lastCompletedOn: yesterdayKey }, now);
    expect(continued).toEqual({ streak: 4, lastCompletedOn: "2026-12-20" });
    expect(completeDailyReview({ streak: 4, lastCompletedOn: "2026-12-20" }, now).streak).toBe(4);
  });

  it("resets after a missed day", () => {
    expect(completeDailyReview({ streak: 9, lastCompletedOn: "2026-12-18" }, now)).toEqual({ streak: 1, lastCompletedOn: "2026-12-20" });
  });
});
