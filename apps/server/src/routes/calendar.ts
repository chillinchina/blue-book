import { Router } from "express";
import { z } from "zod";
import { calculateCourseGrade, letterToPoints, type GradeCategory } from "@bluebook/shared";
import { HttpError, asyncRoute, parseBody, requireUser } from "../auth";
import { createId, getDb, nowIso, parseJson } from "../db";
import {
  breakdownEvent,
  buildICal,
  createEvent,
  deleteEvent,
  getEvent,
  listEvents,
  updateEvent,
} from "../services/calendar";
import { runTask } from "../services/ai";
import { addNotification, awardXp } from "../services/gamification";
import { fetchIcsFeed, importIcsEvents } from "../services/ics";
import type { AuthedRequest } from "../types";

export const calendarRouter = Router();

const eventSchema = z.object({
  title: z.string().trim().min(1, "Add a title.").max(160),
  description: z.string().max(4000).optional(),
  startAt: z.string().min(1, "Pick a date and time."),
  endAt: z.string().optional(),
  allDay: z.boolean().optional(),
  type: z.enum(["deadline", "exam", "study", "class", "personal"]).optional(),
  priority: z.number().int().min(1).max(3).optional(),
  weight: z.number().min(0).max(100).optional(),
  effortMinutes: z.number().int().min(5).max(1200).optional(),
  courseId: z.string().nullable().optional(),
  completed: z.boolean().optional(),
});

calendarRouter.get(
  "/events",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const start = typeof req.query.start === "string" ? req.query.start : undefined;
    const end = typeof req.query.end === "string" ? req.query.end : undefined;
    res.json({ events: listEvents(user.id, { start, end }) });
  }),
);

calendarRouter.post(
  "/events",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(eventSchema, req.body);
    const event = createEvent(user.id, body);
    res.status(201).json({ event });
  }),
);

calendarRouter.patch(
  "/events/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(eventSchema.partial(), req.body);
    const event = updateEvent(user.id, String(req.params.id), body);
    res.json({ event });
  }),
);

calendarRouter.delete(
  "/events/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    deleteEvent(user.id, String(req.params.id));
    res.json({ ok: true });
  }),
);

calendarRouter.post(
  "/events/:id/breakdown",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const steps = breakdownEvent(user.id, String(req.params.id));
    res.status(201).json({ steps });
  }),
);

/* --------------------------- Syllabus import ------------------------- */

calendarRouter.post(
  "/syllabus/parse",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({
        text: z.string().trim().min(30, "Paste the syllabus text or upload a PDF first.").max(80_000, "That syllabus is very long. Paste the schedule and grading sections."),
        courseName: z.string().trim().max(120).optional(),
      }),
      req.body,
    );
    const result = await runTask<{ course: { name?: string; code?: string; credits?: number }; events: { title: string; date: string; type?: string; weight?: number; effortMinutes?: number; description?: string }[]; grading: { name: string; weight: number }[]; warnings: string[] }>({
      userId: user.id, task: "syllabus", payload: { text: body.text, courseName: body.courseName ?? "" }, includeContext: false,
    });
    const draft = result.result;
    res.json({
      draft: {
        course: { name: body.courseName || draft.course?.name || "Course from syllabus", code: draft.course?.code ?? "", credits: draft.course?.credits ?? 3 },
        events: (draft.events ?? []).filter((event) => /^\d{4}-\d{2}-\d{2}$/.test(event.date)).slice(0, 60),
        grading: (draft.grading ?? []).filter((item) => item.name && item.weight > 0).slice(0, 20),
        warnings: draft.warnings ?? [],
      },
      provider: result.provider,
      mock: result.mock,
    });
  }),
);

calendarRouter.post(
  "/syllabus/commit",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({
        course: z.object({
          name: z.string().trim().min(1, "Add the course name.").max(120),
          code: z.string().trim().max(20).optional(),
          credits: z.number().min(0).max(12).optional(),
          color: z.string().max(20).optional(),
        }),
        events: z.array(
          z.object({
            title: z.string().trim().min(1).max(160),
            date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must use YYYY-MM-DD."),
            type: z.enum(["deadline", "exam", "study"]).optional(),
            weight: z.number().min(0).max(100).optional(),
            effortMinutes: z.number().int().min(5).max(1200).optional(),
            description: z.string().max(1000).optional(),
          }),
        ).max(80),
        grading: z.array(z.object({ name: z.string().trim().min(1).max(80), weight: z.number().min(0).max(100) })).max(20).optional(),
      }),
      req.body,
    );
    const db = getDb();
    const courseId = createId("crs");
    const now = nowIso();
    db.prepare("INSERT INTO courses (id, user_id, name, code, color, credits, professor, meeting_days_json, start_time, end_time, location, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '', '[]', NULL, NULL, '', ?, ?)").run(
      courseId, user.id, body.course.name, body.course.code ?? "", body.course.color ?? "blue", body.course.credits ?? 3, now, now,
    );
    (body.grading ?? []).forEach((category, index) => {
      db.prepare("INSERT INTO grade_categories (id, course_id, user_id, name, weight, drop_lowest, position) VALUES (?, ?, ?, ?, ?, 0, ?)").run(
        createId("cat"), courseId, user.id, category.name, category.weight, index,
      );
    });
    const events = body.events.map((event) => {
      const startLocal = new Date(`${event.date}T23:59:00`);
      const effort = event.effortMinutes ?? (event.type === "exam" ? 180 : 60);
      return createEvent(user.id, {
        title: event.title, description: event.description ?? "Added from your syllabus.", startAt: startLocal.toISOString(), endAt: new Date(startLocal.getTime() + Math.min(effort, 120) * 60_000).toISOString(),
        type: event.type ?? "deadline", weight: event.weight ?? 0, effortMinutes: effort, courseId, source: "syllabus",
      });
    });
    addNotification(user.id, "Syllabus added", `${body.course.name}: ${events.length} dates and ${(body.grading ?? []).length} grading categories saved. Check each one against your syllabus.`, "calendar");
    res.status(201).json({ courseId, eventCount: events.length, events });
  }),
);

/* -------------------- School calendar import (.ics) ------------------ */

calendarRouter.post(
  "/import/ics",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({
        url: z.string().trim().max(2000).optional(),
        text: z.string().max(3_000_000, "That calendar file is larger than 3 MB.").optional(),
        addStudyBlocks: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    let text = body.text?.trim() ?? "";
    if (!text && body.url?.trim()) text = await fetchIcsFeed(body.url.trim());
    if (!text) throw new HttpError(400, "Paste a calendar feed link or upload an .ics file first.");
    const result = importIcsEvents(user.id, text, { addStudyBlocks: body.addStudyBlocks });
    addNotification(
      user.id,
      "School calendar imported",
      `${result.imported + result.updated} dates saved from your calendar feed${result.studyBlocks ? ` with ${result.studyBlocks} study blocks` : ""}.`,
      "calendar",
    );
    res.json(result);
  }),
);

/* ------------------------------ iCal ------------------------------- */

calendarRouter.get(
  "/export.ics",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const ics = buildICal(listEvents(user.id), "Blue Book — My calendar");
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="blue-book-calendar.ics"');
    res.send(ics);
  }),
);

export const feedsRouter = Router();

/** Public, read-only, unguessable-token feed for Apple Calendar, Google Calendar, Outlook, etc. */
feedsRouter.get(
  "/:token/calendar.ics",
  asyncRoute(async (req, res) => {
    const row = getDb().prepare("SELECT user_id FROM feed_tokens WHERE token = ?").get(String(req.params.token)) as { user_id: string } | undefined;
    if (!row) throw new HttpError(404, "This calendar feed is not active.");
    const ics = buildICal(listEvents(row.user_id), "Blue Book — Read-only feed");
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300");
    res.setHeader("Content-Disposition", 'inline; filename="blue-book-feed.ics"');
    res.send(ics);
  }),
);

/* ------------------------------ Courses ------------------------------ */

export const coursesRouter = Router();

const courseSchema = z.object({
  name: z.string().trim().min(1, "Add a course name.").max(120),
  code: z.string().trim().max(20).optional(),
  credits: z.number().min(0).max(12).optional(),
  professor: z.string().trim().max(100).optional(),
  color: z.string().max(20).optional(),
  meetingDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  location: z.string().trim().max(100).optional(),
  categories: z.array(z.object({ name: z.string().trim().min(1).max(80), weight: z.number().min(0).max(200), dropLowest: z.number().int().min(0).max(10).optional() })).max(15).optional(),
});

function getCourseWithGrades(userId: string, courseId: string) {
  const db = getDb();
  const course = db.prepare("SELECT * FROM courses WHERE id = ? AND user_id = ?").get(courseId, userId) as Record<string, unknown> | undefined;
  if (!course) throw new HttpError(404, "Course not found.");
  const categories = db.prepare("SELECT * FROM grade_categories WHERE course_id = ? AND user_id = ? ORDER BY position, name").all(courseId, userId) as Record<string, unknown>[];
  const cats = categories.map((cat) => ({
    id: String(cat.id), name: String(cat.name), weight: Number(cat.weight), dropLowest: Number(cat.drop_lowest),
    items: (db.prepare("SELECT * FROM grade_items WHERE category_id = ? AND user_id = ? ORDER BY position, due_date").all(cat.id, userId) as Record<string, unknown>[]).map((item) => ({
      id: String(item.id), title: String(item.title), score: item.score === null || item.score === undefined ? null : Number(item.score), maxScore: Number(item.max_score), dueDate: item.due_date ? String(item.due_date) : null,
    })),
  }));
  const grade = calculateCourseGrade(cats);
  return {
    id: String(course.id), name: String(course.name), code: String(course.code ?? ""), color: String(course.color ?? "blue"), credits: Number(course.credits ?? 3),
    professor: String(course.professor ?? ""), meetingDays: parseJson<number[]>(course.meeting_days_json, []), startTime: course.start_time ? String(course.start_time) : null,
    endTime: course.end_time ? String(course.end_time) : null, location: String(course.location ?? ""), categories: cats,
    grade, gradePoints: grade.currentPercent === null ? null : letterToPoints(grade.letter),
  };
}

coursesRouter.get(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const rows = getDb().prepare("SELECT id FROM courses WHERE user_id = ? ORDER BY created_at").all(user.id) as { id: string }[];
    res.json({ courses: rows.map((row) => getCourseWithGrades(user.id, row.id)) });
  }),
);

coursesRouter.post(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(courseSchema, req.body);
    const db = getDb();
    const id = createId("crs");
    const now = nowIso();
    db.prepare("INSERT INTO courses (id, user_id, name, code, color, credits, professor, meeting_days_json, start_time, end_time, location, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id, user.id, body.name, body.code ?? "", body.color ?? "blue", body.credits ?? 3, body.professor ?? "", JSON.stringify(body.meetingDays ?? []), body.startTime ?? null, body.endTime ?? null, body.location ?? "", now, now,
    );
    (body.categories ?? []).forEach((category, index) => {
      db.prepare("INSERT INTO grade_categories (id, course_id, user_id, name, weight, drop_lowest, position) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        createId("cat"), id, user.id, category.name, category.weight, category.dropLowest ?? 0, index,
      );
    });
    res.status(201).json({ course: getCourseWithGrades(user.id, id) });
  }),
);

coursesRouter.patch(
  "/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(courseSchema.partial(), req.body);
    const current = getCourseWithGrades(user.id, String(req.params.id));
    getDb().prepare("UPDATE courses SET name = ?, code = ?, color = ?, credits = ?, professor = ?, meeting_days_json = ?, start_time = ?, end_time = ?, location = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(
      body.name ?? current.name, body.code ?? current.code, body.color ?? current.color, body.credits ?? current.credits, body.professor ?? current.professor,
      JSON.stringify(body.meetingDays ?? current.meetingDays), body.startTime !== undefined ? body.startTime : current.startTime, body.endTime !== undefined ? body.endTime : current.endTime,
      body.location ?? current.location, nowIso(), current.id, user.id,
    );
    res.json({ course: getCourseWithGrades(user.id, current.id) });
  }),
);

coursesRouter.delete(
  "/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const course = getCourseWithGrades(user.id, String(req.params.id));
    const db = getDb();
    db.prepare("DELETE FROM courses WHERE id = ? AND user_id = ?").run(course.id, user.id);
    db.prepare("DELETE FROM grade_items WHERE category_id IN (SELECT id FROM grade_categories WHERE course_id = ?)").run(course.id);
    db.prepare("DELETE FROM grade_categories WHERE course_id = ? AND user_id = ?").run(course.id, user.id);
    db.prepare("UPDATE calendar_events SET course_id = NULL WHERE course_id = ? AND user_id = ?").run(course.id, user.id);
    res.json({ ok: true });
  }),
);

/** Replace the gradebook for a course in one transaction. */
coursesRouter.put(
  "/:id/grades",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const course = getCourseWithGrades(user.id, String(req.params.id));
    const body = parseBody(
      z.object({
        categories: z.array(
          z.object({
            name: z.string().trim().min(1, "Every category needs a name.").max(80),
            weight: z.number().min(0, "Weights cannot be negative.").max(200, "Keep a category weight at 200% or below."),
            dropLowest: z.number().int().min(0).max(10).optional(),
            items: z.array(
              z.object({
                title: z.string().trim().min(1, "Every grade item needs a name.").max(100),
                score: z.number().min(0, "Scores cannot be negative.").nullable(),
                maxScore: z.number().positive("Max score must be greater than zero.").max(100000),
                dueDate: z.string().nullable().optional(),
              }),
            ).max(100),
          }),
        ).max(20),
      }),
      req.body,
    );
    const db = getDb();
    const run = db.transaction(() => {
      db.prepare("DELETE FROM grade_items WHERE category_id IN (SELECT id FROM grade_categories WHERE course_id = ?)").run(course.id);
      db.prepare("DELETE FROM grade_categories WHERE course_id = ? AND user_id = ?").run(course.id, user.id);
      const insertCat = db.prepare("INSERT INTO grade_categories (id, course_id, user_id, name, weight, drop_lowest, position) VALUES (?, ?, ?, ?, ?, ?, ?)");
      const insertItem = db.prepare("INSERT INTO grade_items (id, category_id, user_id, title, score, max_score, due_date, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
      body.categories.forEach((category, catIndex) => {
        const catId = createId("cat");
        insertCat.run(catId, course.id, user.id, category.name, category.weight, category.dropLowest ?? 0, catIndex);
        category.items.forEach((item, itemIndex) => {
          insertItem.run(createId("grd"), catId, user.id, item.title, item.score, item.maxScore, item.dueDate ?? null, itemIndex);
        });
      });
    });
    run();
    const updated = getCourseWithGrades(user.id, course.id);
    res.json({ course: updated });
  }),
);

export type { GradeCategory };
