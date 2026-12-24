import { Router } from "express";
import { z } from "zod";
import { asyncRoute, getProfile, getSettings, parseBody, requireUser, saveProfile, saveSettings } from "../auth";
import type { AuthedRequest } from "../types";

export const settingsRouter = Router();

const profileSchema = z.object({
  displayName: z.string().trim().max(80).optional(),
  major: z.string().trim().max(100).optional(),
  year: z.string().trim().max(40).optional(),
  school: z.string().trim().max(120).optional(),
  goals: z.array(z.string().trim().max(160)).max(12).optional(),
  interests: z.array(z.string().trim().max(80)).max(20).optional(),
  classes: z.array(z.object({ id: z.string(), name: z.string(), code: z.string().optional(), color: z.string().optional() })).max(12).optional(),
  trustedContact: z.object({ name: z.string().trim().max(80), phone: z.string().trim().max(40) }).optional(),
  priorGpa: z.number().min(0).max(4).optional(),
  priorCredits: z.number().min(0).max(400).optional(),
  timezone: z.string().max(80).optional(),
});

settingsRouter.patch(
  "/profile",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const patch = parseBody(profileSchema, req.body);
    const profile = saveProfile(user.id, patch);
    res.json({ profile });
  }),
);

const settingsSchema = z
  .object({
    theme: z.enum(["light", "dark", "system"]).optional(),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Accent must be a hex color like #1f4bff.").optional(),
    fontScale: z.number().min(0.85, "Text size cannot go below 85%.").max(1.4, "Text size cannot go above 140%.").optional(),
    dyslexicFont: z.boolean().optional(),
    colorBlindPalette: z.boolean().optional(),
    reduceMotion: z.boolean().optional(),
    ai: z
      .object({
        context: z
          .object({ notes: z.boolean().optional(), calendar: z.boolean().optional(), classes: z.boolean().optional(), goals: z.boolean().optional(), memories: z.boolean().optional() })
          .partial()
          .optional(),
        memoryEnabled: z.boolean().optional(),
        integrityMode: z.boolean().optional(),
        showProvider: z.boolean().optional(),
      })
      .partial()
      .optional(),
    notifications: z
      .object({
        quietHours: z.object({ enabled: z.boolean().optional(), start: z.string().regex(/^\d{2}:\d{2}$/).optional(), end: z.string().regex(/^\d{2}:\d{2}$/).optional() }).partial().optional(),
        modules: z.record(z.boolean()).optional(),
        browserEnabled: z.boolean().optional(),
      })
      .partial()
      .optional(),
    privacy: z.object({ shareAnonymousUsage: z.boolean().optional() }).partial().optional(),
    fun: z
      .object({
        playerName: z.string().trim().max(24, "Keep your player name under 24 characters.").optional(),
        avatar: z.enum(["fox", "panda", "frog", "owl", "octopus", "unicorn", "bee", "penguin", "cat", "robot"]).optional(),
        stage: z.enum(["galaxy", "ocean", "candy", "forest", "classic"]).optional(),
        sound: z.boolean().optional(),
        confetti: z.boolean().optional(),
        pace: z.enum(["chill", "normal", "turbo"]).optional(),
        timer: z.union([z.literal(0), z.literal(10), z.literal(15), z.literal(20), z.literal(30)]).optional(),
        direction: z.enum(["forward", "reverse", "mixed"]).optional(),
      })
      .partial()
      .optional(),
  })
  .partial();

settingsRouter.patch(
  "/settings",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    const patch = parseBody(settingsSchema, req.body);
    const settings = saveSettings(user.id, patch as Parameters<typeof saveSettings>[1]);
    res.json({ settings });
  }),
);

settingsRouter.get(
  "/profile",
  asyncRoute(async (req: AuthedRequest, res) => {
    const user = requireUser(req);
    res.json({ profile: getProfile(user.id), settings: getSettings(user.id) });
  }),
);
