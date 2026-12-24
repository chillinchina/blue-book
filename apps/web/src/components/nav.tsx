import React from "react";
import {
  Home, NotebookPen, Layers, Mic, ListChecks, Lightbulb, BookOpen, PenLine, Timer, FileText, Gamepad2,
  Sparkles, GraduationCap, Mail, CalendarDays, Calculator, CalendarRange, Users, Utensils,
  Languages, Briefcase, MapPin, HeartHandshake,
  Repeat, ListTodo, RotateCcw, Moon, CalendarClock, BookMarked, UserCheck, Wallet, Award,
  Sun, HeartPulse, BookOpenCheck, Compass, LayoutGrid, Wrench, Coins,
} from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  shortLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  description?: string;
  end?: boolean;
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    label: "Overview",
    items: [
      { to: "/", label: "Home", icon: Home, end: true, description: "Today at a glance" },
      { to: "/toolbox", label: "Toolbox", icon: Wrench, description: "Quick capture, recap, timeline, digest, backup" },
    ],
  },
  {
    label: "Daily",
    items: [
      { to: "/daily", label: "Daily life", icon: Sun, description: "Leave-by time, chores, meds, checklists" },
      { to: "/wellness", label: "Wellness", icon: HeartPulse, description: "Mood, wind-down, safety, care cards" },
      { to: "/habits", label: "Habits & routines", shortLabel: "Habits", icon: Repeat, description: "Daily check-ins and streaks" },
      { to: "/tasks", label: "To-dos & chores", shortLabel: "To-dos", icon: ListTodo, description: "Quick tasks, homework, cleaning" },
      { to: "/reset", label: "Weekly reset", icon: RotateCcw, description: "Life-admin checklist each week" },
      { to: "/sleep", label: "Sleep log", icon: Moon, description: "Bedtime, hours, and weekly average" },
    ],
  },
  {
    label: "Study",
    items: [
      { to: "/study-hub", label: "Study hub", icon: BookOpenCheck, description: "Practice exams, corrections, formulas, class" },
      { to: "/study-kit", label: "Study kit", icon: LayoutGrid, description: "Catch-up plans, quotes, glossary, mixed quiz" },
      { to: "/notes", label: "Notes", icon: NotebookPen, description: "Write, link, and ask your notes" },
      { to: "/flashcards", label: "Flashcards", icon: Layers, description: "Spaced repetition decks" },
      { to: "/arcade", label: "Arcade", icon: Gamepad2, description: "10 games made from your flashcards" },
      { to: "/lectures", label: "Lectures", icon: Mic, description: "Record, transcribe, study guide" },
      { to: "/quizzes", label: "Quizzes", icon: ListChecks, description: "Practice exams and weak topics" },
      { to: "/exams", label: "Exam planner", icon: CalendarClock, description: "Topics, confidence, day-by-day plan" },
      { to: "/readings", label: "Course readings", icon: BookMarked, description: "Page progress and due dates" },
      { to: "/homework", label: "Homework help", icon: Lightbulb, description: "Hints first, then walkthroughs" },
      { to: "/reading", label: "Reading", icon: BookOpen, description: "Summaries and read-aloud" },
      { to: "/writing", label: "Writing", icon: PenLine, description: "Feedback, citations, paraphrase" },
      { to: "/focus", label: "Focus", icon: Timer, description: "Pomodoro, sounds, study rooms" },
      { to: "/cheatsheet", label: "Cheat sheets", icon: FileText, description: "One-page print-ready sheets" },
    ],
  },
  {
    label: "AI",
    items: [
      { to: "/ai", label: "AI buddy", icon: Sparkles, description: "Tutor, planner, coach, advisor" },
      { to: "/advisor", label: "Advisor", icon: GraduationCap, description: "Degree audit and semester plan" },
      { to: "/emails", label: "Email drafts", icon: Mail, description: "Draft, edit, send yourself" },
    ],
  },
  {
    label: "Plan",
    items: [
      { to: "/calendar", label: "Calendar", icon: CalendarDays, description: "Deadlines, syllabus import, iCal" },
      { to: "/grades", label: "Grades & GPA", icon: Calculator, description: "Weighted grades and what-if" },
      { to: "/schedule", label: "Schedule builder", icon: CalendarRange, description: "Conflict-free class plans" },
      { to: "/groups", label: "Group projects", icon: Users, description: "Tasks, chat, files, meetings" },
      { to: "/attendance", label: "Attendance", icon: UserCheck, description: "Classes attended, missed, and limits" },
      { to: "/money-tools", label: "Money tools", icon: Coins, description: "Receipts, bills, trips, school money" },
      { to: "/budget", label: "Budget", icon: Wallet, description: "Monthly spending and safe-to-spend" },
      { to: "/scholarships", label: "Scholarships", icon: Award, description: "Deadlines, essays, and checklists" },
    ],
  },
  {
    label: "Life",
    items: [
      { to: "/food", label: "Food", icon: Utensils, description: "Cheap meal plans and pantry" },
      { to: "/language", label: "Language", icon: Languages, description: "Roleplay, pronunciation, vocab" },
      { to: "/career", label: "Career", icon: Briefcase, description: "Resume, interviews, applications" },
      { to: "/campus", label: "Campus life", icon: MapPin, description: "Events, map, roommates, lost & found" },
      { to: "/campus-board", label: "Campus board", icon: Compass, description: "Clubs, free food, study rooms, safety" },
      { to: "/career-plus", label: "Career toolkit", icon: Briefcase, description: "Applications, offers, grad school, logs" },
      { to: "/life", label: "Life skills", icon: HeartHandshake, description: "Guides and five-minute starts" },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_SECTIONS.flatMap((section) => section.items);
