import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { readAudio } from "../platform/audioStore";
import { config } from "../config";
import { HttpError, asyncRoute, parseBody, requireUser } from "../auth";
import { getAIProvider } from "../ai";
import {
  addLectureNote,
  createLecturePipeline,
  deleteLecture,
  deleteLectureNote,
  getLecture,
  listLectures,
  updateLecture,
} from "../services/lectures";
import type { AuthedRequest } from "../types";

export const lecturesRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 80 * 1024 * 1024 } });

lecturesRouter.get(
  "/",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ lectures: listLectures(user.id) });
  }),
);

/**
 * Record/upload or run a demo. Multipart fields: media (optional), title, className, durationSec.
 * With the mock provider and no audio, this produces a full demo lecture for the title.
 */
lecturesRouter.post(
  "/",
  upload.single("media"),
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = (req.body ?? {}) as Record<string, string | undefined>;
    const provider = getAIProvider();
    const file = req.file;
    const title = (body.title ?? "").trim() || (file ? file.originalname.replace(/\.[a-z0-9]+$/i, "") : "Mitosis and the Cell Cycle");
    const className = (body.className ?? "").trim();
    const durationSec = Number(body.durationSec ?? 0) || 0;
    if (!file && provider.name !== "mock") {
      throw new HttpError(400, "Add an audio or video file to transcribe with the live provider.");
    }
    if (file && file.size > 80 * 1024 * 1024) throw new HttpError(413, "That recording is larger than 80 MB. Split it or record in shorter parts.");
    if (file && !/^(audio|video)\//.test(file.mimetype)) throw new HttpError(415, "Upload an audio or video file.");
    const lecture = await createLecturePipeline(user.id, {
      title, className, durationSec,
      media: file ? { buffer: file.buffer, mime: file.mimetype, originalname: file.originalname } : undefined,
      trigger: file ? "upload" : "demo",
    });
    res.status(201).json({ lecture });
  }),
);

lecturesRouter.get(
  "/:id/audio",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const lecture = getLecture(user.id, String(req.params.id));
    const audio = lecture.audioPath ? await readAudio(lecture.audioPath) : null;
    if (!audio) throw new HttpError(404, "No audio file is stored for this lecture.");
    res.setHeader("Content-Type", lecture.audioMime ?? "audio/webm");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, max-age=3600");
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      const total = audio.byteLength;
      let start = match?.[1] ? Number(match[1]) : 0;
      let end = match?.[2] ? Number(match[2]) : total - 1;
      if (match && !match[1] && match[2]) {
        start = Math.max(0, total - Number(match[2]));
        end = total - 1;
      }
      if (!match || Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        res.status(416).setHeader("Content-Range", `bytes */${total}`);
        res.json({ error: "The requested audio range is not valid." });
        return;
      }
      end = Math.min(end, total - 1);
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
      res.setHeader("Content-Length", String(end - start + 1));
      res.end(Buffer.from(audio.buffer, audio.byteOffset + start, end - start + 1));
      return;
    }
    res.send(Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength));
  }),
);

lecturesRouter.get(
  "/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const lecture = getLecture(user.id, String(req.params.id));
    const token = user.token ?? "";
    const audioUrl = lecture.audioPath ? `/api/lectures/${lecture.id}/audio?token=${encodeURIComponent(token)}` : null;
    res.json({ lecture: { ...lecture, audioUrl, audioPath: undefined } });
  }),
);

lecturesRouter.patch(
  "/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(
      z.object({
        title: z.string().trim().min(1).max(160).optional(),
        className: z.string().trim().max(80).optional(),
        bookmarks: z.array(z.object({ id: z.string(), timeSec: z.number().min(0), label: z.string().max(120) })).max(100).optional(),
      }),
      req.body,
    );
    const lecture = updateLecture(user.id, String(req.params.id), body);
    res.json({ lecture });
  }),
);

lecturesRouter.post(
  "/:id/notes",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const body = parseBody(z.object({ text: z.string().trim().min(1, "Write a note first.").max(4000), timeSec: z.number().min(0).optional() }), req.body);
    const lecture = addLectureNote(user.id, String(req.params.id), body);
    res.status(201).json({ lecture });
  }),
);

lecturesRouter.delete(
  "/:id/notes/:noteId",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const lecture = deleteLectureNote(user.id, String(req.params.id), String(req.params.noteId));
    res.json({ lecture });
  }),
);

lecturesRouter.delete(
  "/:id",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    await deleteLecture(user.id, String(req.params.id));
    res.json({ ok: true });
  }),
);

export const lectureConfig = { maxUploadMb: 80, uploadsDir: `${config.dataDir}/uploads` };
