// The summary Aftab gets after each JobServe run.
import type { JobserveJob, JobserveQuestion, JobserveRun } from "@cas/shared";
import { bullets, details, heading, notice, para, renderEmail, type Email, type Part } from "../email-layout";

const line = (j: JobserveJob) => `${j.title}${j.agency ? `, ${j.agency}` : ""}${j.location_salary ? ` (${j.location_salary})` : ""}`;

export function jobserveRunEmail(run: JobserveRun, jobs: JobserveJob[], unanswered: JobserveQuestion[], formChanges: string[] = [], skills: string[] = []): Email {
  const n = (k: string) => run.counts[k] ?? 0;
  const live = run.mode === "live";
  const by = (s: string) => jobs.filter((j) => j.status === s);
  const headline = run.status !== "done" ? "The JobServe run stopped early" : live ? `Applied for ${n("submitted")} jobs` : `Test run: ${n("test_ready")} forms filled in, none sent`;
  const list = (title: string, items: string[]): Part[] => (items.length ? [heading(title), bullets(items)] : []);
  return renderEmail({
    subject: `JobServe: ${headline}`,
    eyebrow: "Job applications",
    title: headline,
    salesContact: false,
    body: [
      ...(run.error ? [notice(run.error, "Why:")] : []),
      details([
        { label: "Jobs found", value: String(n("found")) },
        { label: "On JobServe", value: `${n("onsite")} (${n("external")} skipped: other sites)` },
        { label: "Already done", value: String(n("already_done")) },
        { label: "Not a close match", value: String(n("poor_fit")) },
        { label: "Not applied for", value: String(n("needs_answer") + n("rejected") + n("unconfirmed") + n("errors")) },
      ]),
      ...list("Finish these yourself: the recruiter has a second form", by("to_finish").map((j) => `${line(j)}: ${j.reason?.match(/https?:\S+/)?.[0] ?? "open it on JobServe"}`)),
      ...list("Questions that need your answer", unanswered.map((q) => `${q.label}${q.options ? ` (${q.options.join(" / ")})` : ""}`)),
      ...list("JobServe's forms have changed", formChanges),
      ...list("Not applied for, and why", jobs.filter((j) => ["needs_answer", "rejected", "error"].includes(j.status)).map((j) => `${line(j)}: ${j.reason ?? ""}`)),
      ...list("Skills jobs asked for that aren't on your CVs", skills),
      ...list("Applied for", by("submitted").map(line)),
      ...list("Not confirmed: check these on JobServe", by("unconfirmed").map(line)),
      ...list("Ready (test mode, not sent)", by("test_ready").map(line)),
      ...list("Skipped: not a close match for your CVs", by("skipped").filter((j) => /^Fit \d/.test(j.reason ?? "")).map((j) => `${line(j)}: ${j.reason}`)),
      ...(jobs.length ? [] : [para("No new jobs were processed.")]),
    ],
  });
}
