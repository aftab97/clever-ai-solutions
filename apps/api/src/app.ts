import { existsSync } from "node:fs";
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

  app.addHook("onResponse", async (req, reply) => {
    const path = req.url.split("?")[0] ?? "";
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

  // Serve the built admin UI from the same service (one Cloud Run service for everything).
  const adminDist = config.adminDist ? resolve(config.adminDist) : resolve(process.cwd(), "../admin/dist");
  if (existsSync(adminDist)) {
    await app.register(fastifyStatic, { root: adminDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/") && !req.url.startsWith("/vapi/")) return reply.sendFile("index.html");
      return reply.code(404).send({ error: "not found" });
    });
  }

  return app;
}
