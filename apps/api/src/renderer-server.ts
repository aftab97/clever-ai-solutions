// cas-renderer: a small private service that opens pages in headless Chromium for the crawler.
// Same image as the API, started with RENDERER_MODE=true. Cloud Run IAM allows only the cas-api service
// account to call it, so it has no token of its own. Scales to zero between crawls.
import { closeBrowser, renderWithBrowser } from "@cas/ingest";
import Fastify from "fastify";

const SEVERITY: Record<string, string> = { trace: "DEBUG", debug: "DEBUG", info: "INFO", warn: "WARNING", error: "ERROR", fatal: "CRITICAL" };

export async function startRenderer() {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "info", messageKey: "message", formatters: { level: (l) => ({ severity: SEVERITY[l] ?? "DEFAULT" }) } },
    disableRequestLogging: true,
    bodyLimit: 64 * 1024,
  });

  app.get("/health", async () => ({ ok: true, mode: "renderer" }));

  app.post<{ Body: { url?: string } }>("/render", async (req, reply) => {
    const url = req.body?.url;
    if (typeof url !== "string") return reply.code(400).send({ error: "url required" });
    const result = await renderWithBrowser(url);
    req.log.info(
      { event: "render", url, ok: result.ok, ...(result.ok ? { ms: result.ms, dataResponses: result.data.length, htmlChars: result.html.length } : { code: result.code, error: result.error }) },
      result.ok ? `rendered ${url}` : `render failed: ${url}`,
    );
    return result;
  });

  const port = Number(process.env.PORT ?? 8080);
  await app.listen({ port, host: "0.0.0.0" });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, async () => {
      await app.close();
      await closeBrowser();
      process.exit(0);
    });
  }
}
