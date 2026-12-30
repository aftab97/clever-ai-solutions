// One-off, not for merging: scores the jobs already applied for with the new relevance check. Only reads. Never opens JobServe.
import { closeDb, db, jobserve as store } from "@cas/db";
import type { JobDetail } from "./src/client";
import { outOfDate } from "./src/cv";
import { screenJob } from "./src/screen";

await db()`set session characteristics as transaction read only`; // the database itself refuses any write
const settings = await store.getJobserveSettings();
const cvs = (await store.loadCvs()).filter((c) => !outOfDate(c.text, settings.recent_employers));
const confirmed = await store.confirmedSkills();
const rows = await db()`select jobserve_id, title, agency, location_salary, job_type, posted, description, fit, status from jobserve_jobs
  where status in ('submitted', 'unconfirmed') order by applied_at`;
console.log(`BT ${JSON.stringify({ cvs: cvs.length, focus: settings.confirmed_focus, confirmed: confirmed.length, jobs: rows.length, min_fit: settings.min_fit })}`);
const queue = [...rows];
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let r; (r = queue.shift()); ) {
    const job: JobDetail = { id: r.jobserve_id, title: r.title, agency: r.agency, locationSalary: r.location_salary, jobType: r.job_type, posted: r.posted, description: r.description, applyMode: "onsite" };
    const passes: unknown[] = [];
    for (let i = 0; i < 2; i++) {
      try { passes.push(await screenJob(job, cvs, settings.profile.clearance, confirmed, settings.confirmed_focus)); }
      catch (e) { passes.push({ error: (e as Error).message.split("\n")[0] }); }
    }
    console.log(`BT ${JSON.stringify({ id: r.jobserve_id, title: r.title, old: r.fit, advert: r.description.length, passes })}`);
  }
}));
await closeDb();
