import { existsSync } from "node:fs";
import { portalRoutes } from "./portal/routes";
import { resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import { db } from "@cas/db";
import Fastify from "fastify";
import { adminRoutes } from "./admin/routes";
import { config } from "./config";
import { opsRoutes } from "./ops/routes";
import { vapiRoutes } from "./vapi/webhook";

// Cloud Logging reads `severity` and `message` from JSON lines, so filtering by severity works.
const SEVERITY: Record<string, string> = { trace: "DEBUG", debug: "DEBUG", info: "INFO", warn: "WARNING", error: "ERROR", fatal: "CRITICAL" };

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      messageKey: "message",
      formatters: { level: (label) => ({ severity: SEVERITY[label] ?? "DEFAULT" }) },
    },
    // Cloud Run already logs every request (method, path, status, latency); we log only problems below.
    disableRequestLogging: true,
    bodyLimit: 5 * 1024 * 1024,
    trustProxy: true,
    routerOptions: { ignoreTrailingSlash: true },
  });

  // Backstop to the Firebase Hosting config: through the portal domain, only the portal is reachable.
  app.addHook("onRequest", async (req, reply) => {
    if (!config.portalHost) return;
    const fwd = String(req.headers["x-forwarded-host"] ?? "").split(",")[0]?.trim().toLowerCase();
    if (fwd !== config.portalHost) return;
    if (!isPortalPath(req.url)) return reply.code(404).send({ error: "not found" });
  });

  app.addHook("onResponse", async (req, reply) => {
    // Portal links are bearer links: keep only the first 6 characters of the token in logs.
    const path = (req.url.split("?")[0] ?? "").replace(/(\/portal\/)([a-f0-9]{6})[a-f0-9]{58}/, "$1$2…");
    if (reply.statusCode < 400 || path.startsWith("/api/ops")) return;
    const level = reply.statusCode >= 500 ? "error" : "warn";
    req.log[level]({ event: "http", method: req.method, path, status: reply.statusCode, ms: Math.round(reply.elapsedTime) }, `${req.method} ${path} → ${reply.statusCode}`);
  });
  app.addHook("onError", async (req, _reply, err) => {
    req.log.error({ event: "http_error", method: req.method, path: req.url.split("?")[0], err }, err.message);
  });

  app.get("/api/health", async () => {
    await db()`select 1`;
    return { ok: true };
  });

  await app.register(vapiRoutes);
  await app.register(adminRoutes, { prefix: "/api/admin" });
  await app.register(opsRoutes, { prefix: "/api/ops" });
  await app.register(portalRoutes, { prefix: "/api/portal" });

  // Serve the built admin UI from the same service (one Cloud Run service for everything).
  const adminDist = config.adminDist ? resolve(config.adminDist) : resolve(process.cwd(), "../admin/dist");
  if (existsSync(adminDist)) {
    await app.register(fastifyStatic, { root: adminDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== "GET" || req.url.startsWith("/api/") || req.url.startsWith("/vapi/")) return reply.code(404).send({ error: "not found" });
      // The client portal is its own bundle (no admin code); never indexed, never cached.
      if (req.url === "/portal" || req.url.startsWith("/portal/")) {
        return reply.header("X-Robots-Tag", "noindex, nofollow").header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer").sendFile("portal.html");
      }
      return reply.sendFile("index.html");
      return reply.code(404).send({ error: "not found" });
    });
  }

  return app;
}

/** Paths the portal domain may serve: the portal page, its read-only API and the built assets. */
export function isPortalPath(url: string): boolean {
  const path = url.split("?")[0] ?? "";
  return path === "/portal" || path.startsWith("/portal/") || path.startsWith("/api/portal/") || path.startsWith("/assets/");
}
