# JobServe applications (`cas-jobserve`)

Aftab's own job search, kept apart from the receptionist product. Twice a day it searches JobServe for jobs posted in the
last day (contracts only, unless `contracts_only` is false), tailors a copy of his closest CV to each one that takes applications on JobServe itself, fills in the form and
(in live mode) applies. Runs at 12:00 and 16:00 London time once switched on, or whenever asked. There's no page for it:
everything goes through the **JobServe** GitHub workflow (GitHub app, or `gh workflow run jobserve.yml -f action=run`).

## Flow

1. `cas-api` checks the London clock each minute (`apps/api/src/jobserve/scheduler.ts`) and starts the Cloud Run job
   `cas-jobserve` at each run time. The database lets a slot run once only. (Not Cloud Scheduler: the deploy account can't create it.)
2. The job (`packages/jobserve/src/run.ts`) copies the base CVs from the CV bucket, searches each keyword, reads each job, checks it suits his CVs, then reads its form.
3. The CV is tailored, the form filled in and checked, and Apply pressed only in live mode.
4. `cas-api` emails a summary: applied, not applied and why, questions to answer, form changes.

## Which jobs it applies for

With `apply_to: "good_fit"`, the title is checked first. If it names anything in `always_apply` (AWS, Azure, GCP, React, NodeJS, Frontend, Full Stack, AI Engineer...),
the job is applied for whatever it would score. Other spellings count ("Front-End", "Node.js", "Google Cloud"). Management, sales and business analyst titles
don't qualify ("Azure Project Manager"): they're judged like the rest. These words are searched for as well as `keywords`.

Every other advert is judged before its form is opened or a CV is written (`packages/jobserve/src/screen.ts`), against all his CVs together:

- **Role first.** A different kind of job (project manager, product owner, security analyst, SAP...) scores 20 at most, whatever skills it mentions.
- **Must-haves next.** The exact skill counts in full and a close equivalent (Azure for AWS, Angular for React) counts 85%. Nice-to-haves don't count.
- **Ruled out:** jobs needing active clearance he doesn't hold, and jobs mainly about one specialist product he hasn't used.

The model reads the advert; the score is worked out in code. Below `min_fit` (60 unless changed) the job is `skipped` with the reason in the log and email.
A skipped job is judged again if it's still in the next search. `apply_to: "all"` turns this off, and a job picked by its link is never judged.

A wide list of keywords is safe with this on: the keywords find jobs and the check decides. A keyword that won't search is logged and the rest carry on.

## How JobServe works (checked 30 Dec 2026)

- Plain HTTP requests get a blank page, so it runs in headless Chromium with its normal identity.
- Results: `JobSearch.aspx?shid=…` carries the job ids. Details: `POST /WebServices/JobSearch.asmx/RetrieveSingleJobDetail` (JSON holding HTML).
- **No API returns the form fields.** The form is a page, `ApplicationForm.aspx?id=…`. Every question has a fixed code (Q0001 first name,
  Q0006 email, Q0133 working status…). 65 live forms used 7 layouts and 17 codes; `form.ts` maps them.
- On-site jobs have `javascript:` on the Apply button. Others link out through `/gb/en/W….jsap` and are skipped.
- **Their servers don't share state.** A results link can show the right jobs or every job, and the cookie choice may not be saved.
  The client checks for both and tries again.
- Every form has an off-screen field (`referralSource`) that people can't see. Only visible, labelled questions are ever filled in.
- JobServe's terms don't allow automated use. Aftab knows and accepted the risk (30 Dec 2026). The service doesn't disguise itself and
  **stops** on a refusal or CAPTCHA. Don't add anything to get past one.

Jobs are done strictly one at a time, with a pause between pages. When the AI service is busy its client waits and retries; three CV failures running stop
the run, and what's left is picked up next time. `max_per_run` caps a run.

## Forms that change

No covering letter is written. JobServe pre-fills that box with its own short one, which is left as it is. The lower of the two Apply buttons is pressed.

Nothing is guessed. A required question without an answer holds that job (`needs_answer`) and appears in the summary email; answering it once
covers every later form. Before Apply, the form is compared with what we understood: fields we don't know and required ones still blank are
logged as `form_changed` with a screenshot. If JobServe hands the form back, the job is `rejected` with its message and the blank fields, and is
tried again next run. `submitting`, `submitted`, `to_finish` and `unconfirmed` are never tried again.
Some recruiters want a second form on their own site: that job is `to_finish`, with the link in the summary email for Aftab to complete. Three unclear results in a row stop the run. The same title
and company reposted under a new id within 30 days is skipped too.

## CVs

Word files starting "Aftab Alam CV" in the private bucket `<project>-jobserve-cvs`, uploaded by Aftab in the Google Cloud console. Uploading a file
with the same name replaces it; the next run uses it. The CV used for each job is added to it: `applied/<job id>/<title - agency date time>.docx` once sent, `tested/<job id>/…` for a test.
The job can add files but not change or delete any. Never make this bucket public or commit CVs here: some hold referees' contact details.
Originals are never changed. The CV whose name matches the job title is used; ties and no matches are settled on the whole advert.
A CV is only used if its newest jobs are Capgemini then Flexera (`recent_employers`) and it doesn't mention travelling.

Every tailored copy has the same format, whatever the base CV looks like: Summary, Skills, Qualifications, Work History, References, one column,
title and dates on one line, company on the next, then bullets. The headline takes the advert's title. The summary, skills and two newest jobs are
rewritten towards the advert; every job after the two newest is cut to two one-line bullets that suit the title. Referees' contact details are replaced with "available on request".
The two newest job titles use whichever title Aftab already uses for that employer in any of his CVs is closest to the advert; never the advert's own title.

**Nothing untrue goes out.** Code, not the model, throws away any rewrite naming a skill, product or number that isn't in the CV or confirmed.
Skills adverts ask for that he hasn't got on paper are listed in the logs and summary email. Once he says where he used one, it's used from then on.

## Endpoints: how to run and check it

Base URL: the `cas-api` service. Header on every call: `Authorization: Bearer <ADMIN_TOKEN or Claude's agent token>`.
From anywhere without a token, use the workflow in the last column; it calls the same endpoints.

| Do this | Endpoint | `gh workflow run jobserve.yml` |
|---|---|---|
| **Run now**, same as a scheduled run | `POST /api/admin/jobserve/run` body `{}` | `-f action=run` |
| **Test one job** (stops before Apply) | `POST /api/admin/jobserve/run` body `{"job":"<JobServe link>"}` | `-f action=test-job -f data='<link>'` |
| **Apply to one job** for real | same, body `{"job":"<link>","mode":"live"}` | `-f action=send-job -f data='<link>'` |
| See settings, runs, jobs, questions, skills | `GET /api/admin/jobserve` | |
| Change settings | `PUT /api/admin/jobserve/settings` body `{"enabled":true,"mode":"test","run_times":["12:00","16:00"],"profile":{…}}` (any subset) | `-f action=settings -f data='{…}'` |
| Confirm a skill | `PUT /api/admin/jobserve/skills` body `{"key":"kubernetes","has":true,"where_used":"…"}` | `-f action=skill -f data='{…}'` |
| Answer a form question | `PUT /api/admin/jobserve/questions` body `{"code":"Q9999","label":"…","answer":"…"}` | `-f action=question -f data='{…}'` |
| A job's tailored CV | `GET /api/admin/jobserve/jobs/<id>/cv` → `{filename, base64}` | |
| Logs | `GET /api/ops/jobserve?minutes=1440&level=warn&runId=&jobId=&limit=300` | `-f action=logs` |
| Jobs not applied for, with reasons | `GET /api/ops/jobserve?status=problems` | |
| One job's whole history | `GET /api/ops/jobserve/jobs/<id>` | `-f action=job -f data=<id>` |
| Page captures | `GET /api/ops/jobserve/snapshots?runId=`, image at `/snapshots/<n>/image` | |

Read workflow output with `gh run view <run id> --log`. Personal data is masked there. Logs and page text are kept for good; screenshots for 30 days.

## Moving it out of this repo

It's here temporarily and shares nothing with the product's UI. To move: `packages/jobserve`, `packages/db/src/jobserve.ts`,
`packages/db/migrations/011_jobserve.sql`, `packages/shared/src/jobserve.ts`, `apps/api/src/jobserve*`, `apps/api/src/ops/jobserve.ts`,
`apps/api/test/jobserve.test.ts`, `infra/terraform/jobserve.tf`, `.github/workflows/jobserve.yml`. The only hooks in existing files are one line each in
`admin/routes.ts`, `ops/routes.ts` and `api-server.ts`, the second entry in `build.mjs`, the package line in the `Dockerfile`, exports in the
`db` and `shared` indexes, and two env vars in `main.tf`. It borrows the model picker from `@cas/ingest` and email from `apps/api/src/email*.ts`.
