import { existsSync } from "node:fs";
import { resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import { db } from "@cas/db";
import Fastify from "fastify";
import { adminRoutes } from "./admin/routes";
import { config } from "./config";
import { vapiRoutes } from "./vapi/webhook";

export async function buildApp() {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "info" },
    bodyLimit: 5 * 1024 * 1024,
    trustProxy: true,
  });

  app.get("/api/health", async () => {
    await db()`select 1`;
    return { ok: true };
  });

  await app.register(vapiRoutes);
  await app.register(adminRoutes, { prefix: "/api/admin" });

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
