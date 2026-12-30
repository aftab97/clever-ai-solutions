// Cloud Run job "cas-jobserve": does one queued JobServe run, then exits. Started by the API (jobserve/scheduler.ts).
import { closeDb, jobserve as store } from "@cas/db";
import { JobserveClient, loadBucketCvs, saveTailoredCv, runJobserve } from "@cas/jobserve";
import { loadEnv } from "@cas/shared";

loadEnv();

const run = await store.claimRun();
if (!run) console.log(JSON.stringify({ severity: "WARNING", message: "jobserve: nothing queued" }));
else await runJobserve(run, await store.getJobserveSettings(), { client: new JobserveClient(), loadCvs: (prefix) => loadBucketCvs(prefix), saveCv: (cv) => saveTailoredCv(cv) });
await closeDb();
process.exit(0);
