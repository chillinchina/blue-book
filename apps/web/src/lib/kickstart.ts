import { dateKeyLocal, dateKeyToDay } from "./collegeTools";

export type KickstartKind = "study" | "home" | "wellbeing" | "admin" | "social";

export interface KickstartIdea {
  id: string;
  title: string;
  detail: string;
  kind: KickstartKind;
  minutes: number;
  path: string;
  cta: string;
}

export interface KickstartInput {
  now?: Date;
  dueCards?: number;
  nextDeadline?: { title: string; startAt: string; type?: string } | null;
  offset?: number;
}

export const KICKSTART_KIND_LABEL: Record<KickstartKind, string> = {
  study: "Study",
  home: "Room & home",
  wellbeing: "You",
  admin: "Life admin",
  social: "People",
};

const CORE_LIFE_IDEAS: KickstartIdea[] = [
  {
    id: "clean-room",
    title: "Clean your room for 10 minutes",
    detail: "Set a 10-minute timer. Put away clothes, clear your desk, and take out trash. Stop when the timer rings. A tidier room makes the next study block easier.",
    kind: "home",
    minutes: 10,
    path: "/habits?pick=Clean%20room",
    cta: "Open habits",
  },
  {
    id: "study-for-test",
    title: "Study for your test for 25 minutes",
    detail: "Open your exam planner, pick your weakest topic, and do one focused block. A little practice now beats a long panic later.",
    kind: "study",
    minutes: 25,
    path: "/exams",
    cta: "Open exam planner",
  },
  {
    id: "water",
    title: "Drink a glass of water",
    detail: "Fill your bottle and take a short screen break. Even a small reset helps you come back to your work with a clearer head.",
    kind: "wellbeing",
    minutes: 2,
    path: "/habits?pick=Drink%20water",
    cta: "Open habits",
  },
  {
    id: "laundry",
    title: "Start one load of laundry",
    detail: "Gather towels and clothes you keep moving off your chair. Start the washer now, then fold it tonight while a podcast plays.",
    kind: "home",
    minutes: 10,
    path: "/reset",
    cta: "Open weekly reset",
  },
  {
    id: "desk-reset",
    title: "Clear your desk and pack your bag",
    detail: "Throw out old notes and wrappers, stack your books, and put tomorrow's essentials in your bag. Future you will be grateful.",
    kind: "home",
    minutes: 8,
    path: "/reset",
    cta: "Open weekly reset",
  },
  {
    id: "message",
    title: "Send one message you have been putting off",
    detail: "Email a professor, reply to a teammate, or ask a classmate about notes. Keep it short and friendly. Two sentences is enough.",
    kind: "admin",
    minutes: 5,
    path: "/tasks",
    cta: "Open to-dos",
  },
  {
    id: "next-deadline",
    title: "Check your next deadline",
    detail: "Look at the next two weeks and write down one small step for the closest due date. Then put it on your list.",
    kind: "admin",
    minutes: 5,
    path: "/calendar",
    cta: "Open calendar",
  },
  {
    id: "walk",
    title: "Step outside for a 10-minute walk",
    detail: "Leave your phone in your pocket and get some fresh air. Moving your body can make the next study block feel easier.",
    kind: "wellbeing",
    minutes: 10,
    path: "/sleep",
    cta: "Open sleep log",
  },
  {
    id: "easy-meals",
    title: "Plan three easy meals for the week",
    detail: "Pick breakfast, lunch, and dinner you can actually make with what you have. Add missing items to your grocery list.",
    kind: "home",
    minutes: 10,
    path: "/food",
    cta: "Open food planner",
  },
  {
    id: "text-friend",
    title: "Text a friend to study together",
    detail: "Pick a time and place, or share a focus room code. A 25-minute session with someone else is easier to start.",
    kind: "social",
    minutes: 3,
    path: "/focus",
    cta: "Open focus room",
  },
  {
    id: "wind-down",
    title: "Set a bedtime alarm for tonight",
    detail: "Choose a lights-out time before you get tired. Put your charger across the room and plan one thing to finish before bed.",
    kind: "wellbeing",
    minutes: 3,
    path: "/sleep",
    cta: "Open sleep log",
  },
];

function deadlineDaysLeft(startAt: string, now: Date): number | null {
  const date = new Date(startAt);
  if (Number.isNaN(date.getTime())) return null;
  const startDay = dateKeyToDay(dateKeyLocal(date));
  const today = dateKeyToDay(dateKeyLocal(now));
  return startDay !== null && today !== null ? startDay - today : null;
}

/**
 * Deadlines within 10 days and due cards shown beside the main prompt.
 * These use real data, so the student sees urgent work without losing the
 * everyday life prompt that makes the opener feel human.
 */
export function buildKickstartFocus(input: KickstartInput = {}): KickstartIdea[] {
  const now = input.now ?? new Date();
  const ideas: KickstartIdea[] = [];
  const deadline = input.nextDeadline;
  if (deadline?.title) {
    const days = deadlineDaysLeft(deadline.startAt, now);
    if (days !== null && days >= 0 && days <= 10) {
      const isExam = deadline.type === "exam" || /\b(exam|test|quiz|midterm|final)\b/i.test(deadline.title);
      const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
      if (isExam) {
        ideas.push({
          id: "deadline-exam",
          title: `Study for ${deadline.title}`,
          detail: `It is ${when}. Open your exam planner, list the topics you are least sure about, and start one 25-minute block.`,
          kind: "study",
          minutes: 25,
          path: "/exams",
          cta: "Open exam planner",
        });
      } else {
        ideas.push({
          id: "deadline-work",
          title: `Make a start on ${deadline.title}`,
          detail: `It is ${when}. Write down the first small step and add it to your to-do list. Ten minutes of starting counts.`,
          kind: "admin",
          minutes: 10,
          path: "/tasks",
          cta: "Open to-dos",
        });
      }
    }
  }
  const dueCards = Math.max(0, Math.floor(Number(input.dueCards) || 0));
  if (dueCards > 0) {
    ideas.push({
      id: "due-cards",
      title: `Review ${dueCards} due card${dueCards === 1 ? "" : "s"}`,
      detail: "A short round keeps the material fresh. Rate cards honestly and stop when the round is done.",
      kind: "study",
      minutes: 15,
      path: "/flashcards",
      cta: "Open flashcards",
    });
  }
  return ideas;
}

/**
 * Everyday life prompts in today's rotation order, starting with "Clean your room"
 * or "Study for your test" style ideas. Rotates by local date so the morning
 * prompt changes each day. "Another idea" walks this list with `pickKickstart`.
 */
export function buildKickstartIdeas(input: KickstartInput = {}): KickstartIdea[] {
  const now = input.now ?? new Date();
  const today = dateKeyToDay(dateKeyLocal(now)) ?? 0;
  const start = ((today % CORE_LIFE_IDEAS.length) + CORE_LIFE_IDEAS.length) % CORE_LIFE_IDEAS.length;
  return [...CORE_LIFE_IDEAS.slice(start), ...CORE_LIFE_IDEAS.slice(0, start)];
}

/**
 * Pick the main everyday prompt. Offset 0 is today's life prompt; each +1
 * ("Another idea") moves to the next life prompt and wraps. Urgent deadlines
 * and due cards are shown separately by `buildKickstartFocus`.
 */
export function pickKickstart(input: KickstartInput = {}): KickstartIdea {
  const ideas = buildKickstartIdeas(input);
  const offset = Math.max(0, Math.floor(Number(input.offset) || 0));
  return ideas[offset % ideas.length];
}
