import express from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { config } from "./config";
import { HttpError, authMiddleware } from "./auth";
import { CrisisBlockedError } from "./services/ai";
import { authRouter, accountRouter } from "./routes/auth";
import { settingsRouter } from "./routes/account";
import { notesRouter, sharedRouter } from "./routes/notes";
import { studyRouter } from "./routes/study";
import { quizzesRouter, reviewQueueRouter } from "./routes/quizzes";
import { lecturesRouter } from "./routes/lectures";
import { calendarRouter, coursesRouter, feedsRouter } from "./routes/calendar";
import { aiRouter } from "./routes/ai";
import {
  stateRouter,
  gamificationRouter,
  notificationsRouter,
  dashboardRouter,
} from "./routes/state";
import { citationsRouter } from "./routes/citations";
import { filesRouter } from "./routes/files";
import { pushRouter } from "./routes/push";
import { aiProviderSummary } from "./services/ai";

/**
 * Build the Express app. The Node server serves the built PWA from disk; the
 * Cloudflare Worker entry sets serveStatic=false and serves assets itself.
 */
/**
 * Writes from a browser must come from this site. Requests without an Origin
 * header (curl, native apps, server-to-server calls) still work.
 */
export function isSameOriginWrite(req: Pick<express.Request, "method" | "headers">): boolean {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase())) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  // Browsers set Sec-Fetch-Site from what the page sees, so it stays correct
  // when a local preview proxy rewrites Host to localhost.
  const fetchSite = req.headers["sec-fetch-site"];
  if (typeof fetchSite === "string" && fetchSite.trim().toLowerCase() === "same-origin") return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = req.headers["x-forwarded-host"];
    const hosts = [forwardedHost, req.headers.host]
      .flatMap((value) => (typeof value === "string" ? value.split(",") : []))
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    if (hosts.includes(originHost)) return true;
    if (config.publicUrl) {
      try {
        if (new URL(config.publicUrl).origin.toLowerCase() === new URL(origin).origin.toLowerCase()) return true;
      } catch {
        // Ignore a malformed PUBLIC_URL and fall through.
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Vite puts a content hash in every file name under /assets/, so those files can
 * stay in the browser cache for a year. Everything else (index.html, sw.js,
 * push-sw.js, the manifest, icons) must be revalidated so a new deploy reaches
 * the browser without a manual cache clear.
 */
export function staticCacheControl(filePath: string, status = 200): string {
  const normalized = filePath.replace(/\\/g, "/");
  const ok = status === 200 || status === 304;
  if (ok && /(?:^|\/)assets\//.test(normalized) && /\.(?:js|css|woff2?|png|svg|webp)$/i.test(normalized)) {
    return "public, max-age=31536000, immutable";
  }
  return "no-cache";
}

export function buildApp(options: { serveStatic?: boolean } = {}): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "microphone=(self), camera=(), geolocation=()");
    next();
  });
  app.use(express.json({ limit: "3mb" }));
  app.use(express.urlencoded({ extended: true, limit: "3mb" }));
  app.use((req, res, next) => {
    if (isSameOriginWrite(req)) {
      next();
      return;
    }
    res.status(403).json({ error: "This request came from another site. Reload Blue Book and try again." });
  });
  app.use(authMiddleware);

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, name: "Blue Book API", time: new Date().toISOString(), ai: aiProviderSummary() });
  });

  // Public, token-protected routes.
  app.use("/api/shared", sharedRouter);
  app.use("/api/feeds", feedsRouter);

  app.use("/api/auth", authRouter);
  app.use("/api/account", accountRouter);
  app.use("/api/settings", settingsRouter);
  app.use("/api/notes", notesRouter);
  app.use("/api", studyRouter);
  app.use("/api/quizzes", quizzesRouter);
  app.use("/api/review-queue", reviewQueueRouter);
  app.use("/api/lectures", lecturesRouter);
  app.use("/api/calendar", calendarRouter);
  app.use("/api/courses", coursesRouter);
  app.use("/api/ai", aiRouter);
  app.use("/api/state", stateRouter);
  app.use("/api/gamification", gamificationRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/citations", citationsRouter);
  app.use("/api/files", filesRouter);
  app.use("/api/push", pushRouter);
  app.use("/api/dashboard", dashboardRouter);
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "That API route does not exist." });
  });

  // Serve the built PWA in production. In development Vite serves the UI on 5173.
  const serveStatic = options.serveStatic !== false;
  const dist = config.webDist;
  if (serveStatic && fs.existsSync(path.join(dist, "index.html"))) {
    app.use(
      express.static(dist, {
        index: false,
        setHeaders: (res, filePath) => {
          res.setHeader("Cache-Control", staticCacheControl(filePath, res.statusCode));
        },
      }),
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(dist, "index.html"));
    });
  } else if (serveStatic) {
    app.get("/", (_req, res) => {
      res.type("text/plain").send("Blue Book API is running. Start the web UI with `npm run dev:web`, or run `npm run build` and restart.");
    });
  }

  // Central error handler. Safety check-ins are a normal 200 response with a marker.
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof CrisisBlockedError) {
      res.status(200).json(error.block);
      return;
    }
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message, fields: error.fields });
      return;
    }
    if (error instanceof multer.MulterError) {
      const message = error.code === "LIMIT_FILE_SIZE" ? "That file is too large. Choose a smaller file." : `Upload failed: ${error.message}`;
      res.status(413).json({ error: message });
      return;
    }
    if (error instanceof SyntaxError && "body" in error) {
      res.status(400).json({ error: "The request body is not valid JSON." });
      return;
    }
    console.error("Unhandled API error:", error);
    res.status(500).json({ error: "Something went wrong on our side. Try again in a moment." });
  });

  return app;
}
