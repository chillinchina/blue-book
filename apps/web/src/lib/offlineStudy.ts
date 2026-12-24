import { api, syncOutbox, type SyncRejection } from "./api";
import { packDelete, packGet, packList, packSet, outboxCount } from "./offline";

export type OfflineCardType = "basic" | "cloze" | "multiple_choice" | "occlusion" | "audio";

export interface OfflineCard {
  id: string;
  deckId?: string;
  type: OfflineCardType;
  front: string;
  back: string;
  data: Record<string, unknown>;
  tags?: string[];
  due?: string;
  stability?: number;
  difficulty?: number;
  elapsedDays?: number;
  scheduledDays?: number;
  reps?: number;
  lapses?: number;
  state?: number;
  lastReview?: string | null;
}

export interface OfflineDeck {
  id: string;
  title: string;
  description: string;
  className: string;
  examDate: string | null;
}

export interface OfflineDeckPack {
  key: string;
  kind: "deck";
  id: string;
  title: string;
  className: string;
  savedAt: string;
  deck: OfflineDeck;
  cards: OfflineCard[];
}

export interface StoredOfflineQuestion {
  id: string;
  quizId?: string;
  position: number;
  type: "multiple_choice" | "short_answer" | "essay";
  prompt: string;
  options: string[];
  answer: string;
  correctIndex: number | null;
  explanation: string;
  optionRationales: string[];
  rubric: { criterion: string; weight: number; detail: string }[];
  topic: string;
  points: number;
}

export interface OfflineQuizRecord {
  id: string;
  title: string;
  source: string;
  sourceId: string | null;
  difficulty: string;
  timeLimitSec: number | null;
  level: number;
  highScoreStreak: number;
  createdAt: string;
  lastAttemptAt: string | null;
  levelLabel?: string;
}

export interface OfflineQuizAttempt {
  id: string;
  completedAt: string;
  report: { scorePercent?: number; timedOut?: boolean } | null;
}

export interface OfflineQuizPack {
  key: string;
  kind: "quiz";
  id: string;
  title: string;
  savedAt: string;
  quiz: OfflineQuizRecord;
  questions: StoredOfflineQuestion[];
  attempts: OfflineQuizAttempt[];
}

export type OfflinePack = OfflineDeckPack | OfflineQuizPack;

export interface OfflinePackMeta {
  key: string;
  kind: "deck" | "quiz";
  id: string;
  title: string;
  savedAt: string;
  count: number;
  subtitle: string;
}

export const deckPackKey = (id: string) => `deck:${id}`;
export const quizPackKey = (id: string) => `quiz:${id}`;

export async function saveDeckPack(deckId: string): Promise<OfflineDeckPack> {
  const data = await api<{ deck: OfflineDeck; cards: OfflineCard[] }>(`/api/decks/${deckId}`, { cache: false, queue: false });
  const pack: OfflineDeckPack = {
    key: deckPackKey(deckId),
    kind: "deck",
    id: deckId,
    title: data.deck.title,
    className: data.deck.className || "",
    savedAt: new Date().toISOString(),
    deck: data.deck,
    cards: data.cards ?? [],
  };
  await packSet(pack.key, pack);
  window.dispatchEvent(new Event("bb:offline-packs"));
  return pack;
}

export async function saveQuizPack(quizId: string): Promise<OfflineQuizPack> {
  const data = await api<{
    quiz: OfflineQuizRecord;
    questions: StoredOfflineQuestion[];
    attempts?: OfflineQuizAttempt[];
    savedAt?: string;
  }>(`/api/quizzes/${quizId}/offline`, { cache: false, queue: false });
  const pack: OfflineQuizPack = {
    key: quizPackKey(quizId),
    kind: "quiz",
    id: quizId,
    title: data.quiz.title,
    savedAt: new Date().toISOString(),
    quiz: data.quiz,
    questions: data.questions ?? [],
    attempts: data.attempts ?? [],
  };
  await packSet(pack.key, pack);
  window.dispatchEvent(new Event("bb:offline-packs"));
  return pack;
}

export async function getDeckPack(deckId: string): Promise<OfflineDeckPack | null> {
  const pack = await packGet<OfflineDeckPack>(deckPackKey(deckId));
  return pack && pack.kind === "deck" ? pack : null;
}

export async function getQuizPack(quizId: string): Promise<OfflineQuizPack | null> {
  const pack = await packGet<OfflineQuizPack>(quizPackKey(quizId));
  return pack && pack.kind === "quiz" ? pack : null;
}

export async function updateDeckPackCards(deckId: string, updater: (cards: OfflineCard[]) => OfflineCard[]): Promise<void> {
  const pack = await getDeckPack(deckId);
  if (!pack) return;
  const next: OfflineDeckPack = { ...pack, cards: updater(pack.cards), savedAt: new Date().toISOString() };
  await packSet(next.key, next);
}

export async function removeOfflinePack(key: string): Promise<void> {
  await packDelete(key);
  window.dispatchEvent(new Event("bb:offline-packs"));
}

export async function listOfflinePacks(): Promise<OfflinePackMeta[]> {
  const values = await packList<OfflinePack>();
  return values
    .filter((pack): pack is OfflinePack => Boolean(pack && (pack.kind === "deck" || pack.kind === "quiz")))
    .map((pack) => ({
      key: pack.key,
      kind: pack.kind,
      id: pack.id,
      title: pack.title,
      savedAt: pack.savedAt,
      count: pack.kind === "deck" ? pack.cards.length : pack.questions.length,
      subtitle:
        pack.kind === "deck"
          ? `${pack.cards.length} card${pack.cards.length === 1 ? "" : "s"}${pack.className ? ` · ${pack.className}` : ""}`
          : `${pack.questions.length} question${pack.questions.length === 1 ? "" : "s"}${pack.quiz.timeLimitSec ? " · timed" : ""}`,
    }))
    .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
}

export async function pendingSyncCount(): Promise<number> {
  return outboxCount();
}

export async function syncOfflineNow(): Promise<{ synced: number; remaining: number; rejected: SyncRejection[] }> {
  const result = await syncOutbox();
  window.dispatchEvent(new Event("bb:offline-packs"));
  return result;
}
