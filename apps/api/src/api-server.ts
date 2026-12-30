// The main service: API, admin console and Vapi webhook.
import { closeDb, recoverInterruptedRuns } from "@cas/db";
import { setPipelineLogger } from "@cas/ingest";
import { buildApp } from "./app";
import { config } from "./config";
import { startJobserveScheduler } from "./jobserve/scheduler";

export async function startApi() {
  const app = await buildApp();
  setPipelineLogger(app.log);

  // Anything left running by a previous instance was interrupted: mark it failed so it can be retried.
  try {
    const n = await recoverInterruptedRuns();
    if (n) app.log.warn({ steps: n }, "marked interrupted pipeline steps as failed");
  } catch (err) {
    app.log.error({ err }, "pipeline recovery failed");
  }

  await app.listen({ port: config.port, host: "0.0.0.0" });
  const stopJobserve = startJobserveScheduler(app.log);

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, async () => {
      stopJobserve();
      await app.close();
      await closeDb();
      process.exit(0);
    });
  }
}
