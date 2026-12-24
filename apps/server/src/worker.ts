import http from "node:http";
import { handleAsNodeRequest } from "cloudflare:node";
import { buildApp, staticCacheControl } from "./app";
import { runApiRequest, type WorkerEnv } from "./worker/runtime";

const PORT = 8080;

// Express runs on the Workers Node HTTP bridge. The app is built once per isolate;
// every API request opens the latest database snapshot before Express handles it.
const app = buildApp({ serveStatic: false });
const server = http.createServer(app);
server.listen(PORT);

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

/**
 * Assets bypass Express, so add the same baseline security headers and cache
 * policy here: hashed /assets/ files cache for a year, shell files revalidate.
 */
function withStaticHeaders(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "microphone=(self), camera=(), geolocation=()");
  headers.set("Cache-Control", staticCacheControl(pathname, response.status));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request: Request, env: WorkerEnv, _ctx: unknown): Promise<Response> {
    const url = new URL(request.url);
    if (!isApiPath(url.pathname)) {
      if (env.ASSETS) return withStaticHeaders(await env.ASSETS.fetch(request), url.pathname);
      return withStaticHeaders(
        new Response("Blue Book is running.", {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        }),
        url.pathname,
      );
    }
    return runApiRequest(env, request, () => handleAsNodeRequest(PORT, request));
  },
};
