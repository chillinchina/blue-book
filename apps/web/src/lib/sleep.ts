import { addDaysToKey, dateKeyLocal, dateKeyToDay } from "./collegeTools";

export interface SleepEntry {
  id: string;
  date: string;
  bedtime: string;
  wakeTime: string;
  hours: number;
  quality: number;
  note: string;
}

function parseTime(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

/** Hours between bedtime and wake time, handling sleep that crosses midnight. */
export function computeSleepHours(bedtime: string, wakeTime: string): number {
  const bed = parseTime(bedtime);
  const wake = parseTime(wakeTime);
  if (bed === null || wake === null) return 0;
  let minutes = wake - bed;
  if (minutes < 0) minutes += 24 * 60;
  if (minutes === 0) return 0;
  return Math.round(minutes / 6) / 10; // nearest 0.1 hour
}

export function sleepQualityLabel(quality: number): string {
  if (quality >= 5) return "Great";
  if (quality >= 4) return "Good";
  if (quality >= 3) return "Okay";
  if (quality >= 2) return "Rough";
  return "Very rough";
}

export interface SleepSummary {
  nightsLogged: number;
  averageHours: number | null;
  averageQuality: number | null;
  nightsAtGoal: number;
  chart: { label: string; value: number }[];
  weekEntries: SleepEntry[];
}

/** Last 7 local days ending today, including days with no entry. */
export function sleepSummary(entries: SleepEntry[], todayKey: string, goalHours: number): SleepSummary {
  const byDate = new Map<string, SleepEntry>();
  for (const entry of entries) {
    if (dateKeyToDay(entry.date) === null) continue;
    const existing = byDate.get(entry.date);
    if (!existing || entry.hours > 0) byDate.set(entry.date, entry);
  }
  const dates = Array.from({ length: 7 }, (_, index) => addDaysToKey(todayKey, index - 6));
  const weekEntries = dates.map((date) => byDate.get(date)).filter((entry): entry is SleepEntry => Boolean(entry));
  const nightsLogged = weekEntries.length;
  const totalHours = weekEntries.reduce((sum, entry) => sum + entry.hours, 0);
  const totalQuality = weekEntries.reduce((sum, entry) => sum + entry.quality, 0);
  const goal = Math.max(1, Number(goalHours) || 8);
  return {
    nightsLogged,
    averageHours: nightsLogged > 0 ? totalHours / nightsLogged : null,
    averageQuality: nightsLogged > 0 ? totalQuality / nightsLogged : null,
    nightsAtGoal: weekEntries.filter((entry) => entry.hours >= goal).length,
    weekEntries,
    chart: dates.map((date) => {
      const local = dateKeyToDay(date);
      const dateObject = local === null ? new Date() : new Date(local * 86_400_000);
      const label = dateObject.toLocaleDateString("en-US", { weekday: "narrow", timeZone: "UTC" });
      const entry = byDate.get(date);
      return { label, value: entry ? entry.hours : 0 };
    }),
  };
}

/** Local date key for "last night", used as the default when logging sleep. */
export function defaultSleepDate(now: Date = new Date()): string {
  return dateKeyLocal(now);
}
