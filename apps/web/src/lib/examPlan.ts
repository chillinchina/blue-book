import { addDaysToKey, dateKeyToDay } from "./collegeTools";

export type ExamConfidence = "low" | "medium" | "high";

export interface ExamTopic {
  id: string;
  name: string;
  confidence: ExamConfidence;
  done: boolean;
}

export interface ExamRecord {
  id: string;
  title: string;
  course: string;
  date: string;
  time: string;
  location: string;
  hoursPerDay: number;
  notes: string;
  topics: ExamTopic[];
  createdAt: string;
}

export interface ExamPlanBlock {
  topicId: string;
  topicName: string;
  minutes: number;
}

export interface ExamPlanDay {
  date: string;
  blocks: ExamPlanBlock[];
  totalMinutes: number;
}

export const CONFIDENCE_LABEL: Record<ExamConfidence, string> = {
  low: "Needs work",
  medium: "Getting there",
  high: "Confident",
};

const CONFIDENCE_WEIGHT: Record<ExamConfidence, number> = { low: 3, medium: 2, high: 1 };

/**
 * Build a day-by-day study plan for the days before an exam.
 * Weaker topics get more minutes. At most the final 14 days are planned.
 */
export function buildExamPlan(exam: Pick<ExamRecord, "date" | "hoursPerDay" | "topics">, todayKey: string): ExamPlanDay[] {
  const examDay = dateKeyToDay(exam.date);
  const today = dateKeyToDay(todayKey);
  if (examDay === null || today === null || examDay < today) return [];

  const active = exam.topics.filter((topic) => !topic.done && topic.name.trim());
  if (active.length === 0) return [];

  const rawMinutes = (Number(exam.hoursPerDay) || 1) * 60;
  const dailyMinutes = Math.min(480, Math.max(15, Math.round(rawMinutes / 5) * 5));
  const isExamToday = examDay === today;
  const firstStudyDay = isExamToday ? today : Math.max(today, examDay - 14);
  const dayCount = isExamToday ? 1 : examDay - firstStudyDay;
  if (dayCount <= 0) return [];

  const capacity = dayCount * dailyMinutes;
  const n = active.length;
  const weights = active.map((topic) => CONFIDENCE_WEIGHT[topic.confidence] ?? 2);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  let allocations: number[];

  if (capacity < n * 5) {
    // Not enough time for every topic: put the minutes on the weakest topics first.
    allocations = new Array<number>(n).fill(0);
    const order = active
      .map((_, index) => index)
      .sort((a, b) => weights[b] - weights[a] || active[a].name.localeCompare(active[b].name));
    let left = capacity;
    for (const index of order) {
      if (left < 5) break;
      allocations[index] = 5;
      left -= 5;
    }
  } else {
    // Give every topic a 5-minute base, then share the rest by confidence weight.
    const base = 5;
    const remainingCapacity = capacity - n * base;
    const exact = weights.map((weight) => (remainingCapacity * weight) / totalWeight);
    const adds = exact.map((value) => Math.floor(value / 5) * 5);
    let left = remainingCapacity - adds.reduce((sum, value) => sum + value, 0);
    const order = active
      .map((_, index) => index)
      .sort((a, b) => exact[b] - adds[b] - (exact[a] - adds[a]) || weights[b] - weights[a] || active[a].name.localeCompare(active[b].name));
    let cursor = 0;
    while (left >= 5) {
      adds[order[cursor % n]] += 5;
      left -= 5;
      cursor += 1;
    }
    allocations = adds.map((value) => value + base);
  }

  const remaining = [...allocations];
  const dayKeys: string[] = [];
  const firstOffset = firstStudyDay - today;
  for (let index = 0; index < dayCount; index += 1) dayKeys.push(addDaysToKey(todayKey, firstOffset + index));

  const plan: ExamPlanDay[] = [];
  for (const date of dayKeys) {
    let dayLeft = dailyMinutes;
    const blocks: ExamPlanBlock[] = [];
    while (dayLeft > 0) {
      let pick = -1;
      for (let index = 0; index < n; index += 1) {
        if (remaining[index] <= 0) continue;
        if (pick === -1) {
          pick = index;
          continue;
        }
        if (remaining[index] > remaining[pick] || (remaining[index] === remaining[pick] && weights[index] > weights[pick])) {
          pick = index;
        }
      }
      if (pick === -1) break;
      const minutes = Math.min(dayLeft, remaining[pick], 45);
      if (minutes <= 0) break;
      remaining[pick] -= minutes;
      dayLeft -= minutes;
      const existing = blocks.find((block) => block.topicId === active[pick].id);
      if (existing) existing.minutes += minutes;
      else blocks.push({ topicId: active[pick].id, topicName: active[pick].name, minutes });
    }
    if (blocks.length > 0) plan.push({ date, blocks, totalMinutes: blocks.reduce((sum, block) => sum + block.minutes, 0) });
  }
  return plan;
}

/** Total planned minutes across all days. */
export function examPlanMinutes(plan: ExamPlanDay[]): number {
  return plan.reduce((sum, day) => sum + day.totalMinutes, 0);
}
