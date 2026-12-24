/** Conflict-free class schedule builder. Days use 0 = Monday ... 6 = Sunday. */

export interface SectionOption {
  id: string;
  label?: string;
  days: number[];
  start: number; // minutes after midnight
  end: number;
  building: string;
  professor?: string;
  rating?: number; // only if the student entered it
}

export interface CourseOption {
  id: string;
  code: string;
  name: string;
  sections: SectionOption[];
}

export interface ScheduleConstraints {
  earliestStart?: number; // minutes after midnight, e.g. 9:00 = 540
  latestEnd?: number; // minutes after midnight, e.g. 18:00 = 1080
  preferredDays?: number[]; // if set, every class must be on these days
  maxWalkingMinutes?: number; // maximum walking time between back-to-back classes
  walkingTimes?: Record<string, number>; // "Building A|Building B" -> minutes
  maxGapMinutes?: number; // longest allowed gap between classes on the same day
}

export interface ScheduledSection {
  courseId: string;
  code: string;
  name: string;
  section: SectionOption;
}

export interface GeneratedSchedule {
  sections: ScheduledSection[];
  totalCreditsNote?: string;
  warnings: string[];
  walkingMinutes: number;
  earliest: number;
  latest: number;
}

const toMinutes = (time: string): number => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + (m || 0);
};
export const parseTime = toMinutes;

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function hasConflict(a: SectionOption, b: SectionOption): boolean {
  const sharedDay = a.days.some((day) => b.days.includes(day));
  return sharedDay && a.start < b.end && b.start < a.end;
}

/** Walking minutes between two buildings. Falls back to `fallback` if unknown. */
export function walkTime(
  from: string,
  to: string,
  walkingTimes: Record<string, number> = {},
  fallback = 5,
): number {
  if (from === to) return 0;
  return (
    walkingTimes[`${from}|${to}`] ??
    walkingTimes[`${to}|${from}`] ??
    fallback
  );
}

function pairIsValid(
  a: ScheduledSection,
  b: ScheduledSection,
  constraints: ScheduleConstraints,
): boolean {
  const sa = a.section;
  const sb = b.section;
  if (hasConflict(sa, sb)) return false;
  const sharedDays = sa.days.filter((day) => sb.days.includes(day));
  if (sharedDays.length === 0) return true;

  const walk = walkTime(sa.building, sb.building, constraints.walkingTimes);
  // Back-to-back or overlapping risk: require enough time to walk between rooms.
  if (sa.end <= sb.start && sb.start - sa.end < walk) return false;
  if (sb.end <= sa.start && sa.start - sb.end < walk) return false;

  const earlier = sa.start <= sb.start ? sa : sb;
  const later = sa.start <= sb.start ? sb : sa;
  const gap = later.start - earlier.end;
  if (gap > 0 && gap > (constraints.maxGapMinutes ?? Infinity)) return false;
  return true;
}

/**
 * Enumerate conflict-free schedules. Options are tried in the order given, so
 * put preferred sections first. Capped at `limit` results to keep UI fast.
 */
export function buildSchedules(
  courses: CourseOption[],
  constraints: ScheduleConstraints = {},
  limit = 20,
): GeneratedSchedule[] {
  if (courses.length === 0) return [];
  const earliestAllowed = constraints.earliestStart ?? 0;
  const latestAllowed = constraints.latestEnd ?? 24 * 60;
  const preferred = constraints.preferredDays?.length ? new Set(constraints.preferredDays) : null;

  const filtered = courses.map((course) => ({
    ...course,
    sections: course.sections.filter((section) => {
      if (section.end <= section.start) return false;
      if (section.start < earliestAllowed || section.end > latestAllowed) return false;
      if (preferred && !section.days.every((day) => preferred.has(day))) return false;
      return true;
    }),
  }));

  if (filtered.some((course) => course.sections.length === 0)) return [];

  const results: GeneratedSchedule[] = [];
  const chosen: ScheduledSection[] = [];

  const walkTotal = (sections: ScheduledSection[]): number => {
    let total = 0;
    for (let i = 0; i < sections.length; i += 1) {
      for (let j = i + 1; j < sections.length; j += 1) {
        const shared = sections[i].section.days.some((d) => sections[j].section.days.includes(d));
        if (shared) {
          total += walkTime(
            sections[i].section.building,
            sections[j].section.building,
            constraints.walkingTimes,
          );
        }
      }
    }
    return total;
  };

  const recurse = (index: number) => {
    if (results.length >= limit) return;
    if (index === filtered.length) {
      const sections = [...chosen].sort(
        (a, b) => a.section.start - b.section.start || a.section.days[0] - b.section.days[0],
      );
      const warnings: string[] = [];
      results.push({
        sections,
        warnings,
        walkingMinutes: walkTotal(sections),
        earliest: Math.min(...sections.map((s) => s.section.start)),
        latest: Math.max(...sections.map((s) => s.section.end)),
      });
      return;
    }

    const course = filtered[index];
    for (const section of course.sections) {
      const candidate: ScheduledSection = {
        courseId: course.id,
        code: course.code,
        name: course.name,
        section,
      };
      if (chosen.every((existing) => pairIsValid(existing, candidate, constraints))) {
        chosen.push(candidate);
        recurse(index + 1);
        chosen.pop();
        if (results.length >= limit) return;
      }
    }
  };

  recurse(0);
  return results;
}

/** Human-readable conflict check used by the manual schedule editor. */
export function findConflicts(sections: SectionOption[]): [number, number][] {
  const pairs: [number, number][] = [];
  for (let i = 0; i < sections.length; i += 1) {
    for (let j = i + 1; j < sections.length; j += 1) {
      if (hasConflict(sections[i], sections[j])) pairs.push([i, j]);
    }
  }
  return pairs;
}
