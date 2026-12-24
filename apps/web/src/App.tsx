import React, { Suspense, lazy } from "react";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import { useApp } from "./context/AppContext";
import { AppSplash, MorePage, Shell } from "./components/Shell";

// Route-level code splitting keeps the first load small on a mid-range phone.
const AuthPage = lazy(() => import("./pages/AuthPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const VerifyEmailPage = lazy(() => import("./pages/VerifyEmailPage"));
const HomePage = lazy(() => import("./pages/HomePage"));
const NotesPage = lazy(() => import("./pages/NotesPage"));
const NoteEditorPage = lazy(() => import("./pages/NoteEditorPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const CollabPage = lazy(() => import("./pages/CollabPage"));
const FlashcardsPage = lazy(() => import("./pages/FlashcardsPage"));
const DeckDetailPage = lazy(() => import("./pages/DeckDetailPage"));
const StudyPage = lazy(() => import("./pages/StudyPage"));
const ArcadePage = lazy(() => import("./pages/ArcadePage"));
const LecturesPage = lazy(() => import("./pages/LecturesPage"));
const LectureDetailPage = lazy(() => import("./pages/LectureDetailPage"));
const QuizzesPage = lazy(() => import("./pages/QuizzesPage"));
const QuizPage = lazy(() => import("./pages/QuizPage"));
const HomeworkPage = lazy(() => import("./pages/HomeworkPage"));
const ReadingPage = lazy(() => import("./pages/ReadingPage"));
const WritingPage = lazy(() => import("./pages/WritingPage"));
const FocusPage = lazy(() => import("./pages/FocusPage"));
const CheatSheetPage = lazy(() => import("./pages/CheatSheetPage"));
const AiBuddyPage = lazy(() => import("./pages/AiBuddyPage"));
const AdvisorPage = lazy(() => import("./pages/AdvisorPage"));
const EmailsPage = lazy(() => import("./pages/EmailsPage"));
const CalendarPage = lazy(() => import("./pages/CalendarPage"));
const GradesPage = lazy(() => import("./pages/GradesPage"));
const ScheduleBuilderPage = lazy(() => import("./pages/ScheduleBuilderPage"));
const GroupsPage = lazy(() => import("./pages/GroupsPage"));
const FoodPage = lazy(() => import("./pages/FoodPage"));
const LanguagePage = lazy(() => import("./pages/LanguagePage"));
const CareerPage = lazy(() => import("./pages/CareerPage"));
const CampusPage = lazy(() => import("./pages/CampusPage"));
const LifeSkillsPage = lazy(() => import("./pages/LifeSkillsPage"));
const HabitsPage = lazy(() => import("./pages/HabitsPage"));
const TasksPage = lazy(() => import("./pages/TasksPage"));
const WeeklyResetPage = lazy(() => import("./pages/WeeklyResetPage"));
const AttendancePage = lazy(() => import("./pages/AttendancePage"));
const ExamPlannerPage = lazy(() => import("./pages/ExamPlannerPage"));
const BudgetPage = lazy(() => import("./pages/BudgetPage"));
const ScholarshipsPage = lazy(() => import("./pages/ScholarshipsPage"));
const ReadingsPage = lazy(() => import("./pages/ReadingsPage"));
const SleepPage = lazy(() => import("./pages/SleepPage"));
const DailyLifePage = lazy(() => import("./pages/DailyLifePage"));
const StudyHubPage = lazy(() => import("./pages/StudyHubPage"));
const StudyKitPage = lazy(() => import("./pages/StudyKitPage"));
const CampusBoardPage = lazy(() => import("./pages/CampusBoardPage"));
const MoneyToolsPage = lazy(() => import("./pages/MoneyToolsPage"));
const CareerPlusPage = lazy(() => import("./pages/CareerPlusPage"));
const WellnessPage = lazy(() => import("./pages/WellnessPage"));
const ToolboxPage = lazy(() => import("./pages/ToolboxPage"));

function NotFound() {
  return (
    <div className="card-ink mx-auto max-w-2xl p-8 text-center">
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]">404 · Lost page</p>
      <h1 className="mt-2 font-display text-5xl leading-none">This page isn’t in the book.</h1>
      <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-white/70">The link may be old, or the page may have moved. Your notes and cards are safe.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link to="/" className="btn-lemon">Back to home</Link>
        <Link to="/notes" className="rounded-xl border border-white/20 px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/10">Open notes</Link>
      </div>
    </div>
  );
}

function AuthedRoutes() {
  const { status } = useApp();
  if (status === "loading") return <AppSplash />;
  if (status === "anon") {
    return (
      <Suspense fallback={<AppSplash />}>
        <AuthPage />
      </Suspense>
    );
  }
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/notes" element={<NotesPage />} />
        <Route path="/notes/:id" element={<NoteEditorPage />} />
        <Route path="/flashcards" element={<FlashcardsPage />} />
        <Route path="/flashcards/:id" element={<DeckDetailPage />} />
        <Route path="/flashcards/:id/study" element={<StudyPage />} />
        <Route path="/arcade" element={<ArcadePage />} />
        <Route path="/lectures" element={<LecturesPage />} />
        <Route path="/lectures/:id" element={<LectureDetailPage />} />
        <Route path="/quizzes" element={<QuizzesPage />} />
        <Route path="/quizzes/:id" element={<QuizPage />} />
        <Route path="/homework" element={<HomeworkPage />} />
        <Route path="/reading" element={<ReadingPage />} />
        <Route path="/writing" element={<WritingPage />} />
        <Route path="/focus" element={<FocusPage />} />
        <Route path="/cheatsheet" element={<CheatSheetPage />} />
        <Route path="/ai" element={<AiBuddyPage />} />
        <Route path="/advisor" element={<AdvisorPage />} />
        <Route path="/emails" element={<EmailsPage />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/grades" element={<GradesPage />} />
        <Route path="/schedule" element={<ScheduleBuilderPage />} />
        <Route path="/groups" element={<GroupsPage />} />
        <Route path="/food" element={<FoodPage />} />
        <Route path="/language" element={<LanguagePage />} />
        <Route path="/career" element={<CareerPage />} />
        <Route path="/campus" element={<CampusPage />} />
        <Route path="/life" element={<LifeSkillsPage />} />
        <Route path="/habits" element={<HabitsPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/reset" element={<WeeklyResetPage />} />
        <Route path="/attendance" element={<AttendancePage />} />
        <Route path="/exams" element={<ExamPlannerPage />} />
        <Route path="/budget" element={<BudgetPage />} />
        <Route path="/scholarships" element={<ScholarshipsPage />} />
        <Route path="/readings" element={<ReadingsPage />} />
        <Route path="/sleep" element={<SleepPage />} />
        <Route path="/daily" element={<DailyLifePage />} />
        <Route path="/wellness" element={<WellnessPage />} />
        <Route path="/study-hub" element={<StudyHubPage />} />
        <Route path="/study-kit" element={<StudyKitPage />} />
        <Route path="/campus-board" element={<CampusBoardPage />} />
        <Route path="/money-tools" element={<MoneyToolsPage />} />
        <Route path="/career-plus" element={<CareerPlusPage />} />
        <Route path="/toolbox" element={<ToolboxPage />} />
        <Route path="/capture" element={<ToolboxPage />} />
        <Route path="/more" element={<MorePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/collab/:token"
          element={
            <Suspense fallback={<AppSplash />}>
              <CollabPage />
            </Suspense>
          }
        />
        <Route
          path="/reset-password"
          element={
            <Suspense fallback={<AppSplash />}>
              <ResetPasswordPage />
            </Suspense>
          }
        />
        <Route
          path="/verify-email"
          element={
            <Suspense fallback={<AppSplash />}>
              <VerifyEmailPage />
            </Suspense>
          }
        />
        <Route path="*" element={<AuthedRoutes />} />
      </Routes>
    </BrowserRouter>
  );
}
