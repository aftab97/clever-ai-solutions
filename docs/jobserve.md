# JobServe applications (`cas-jobserve`)

Aftab's own job search, kept apart from the receptionist product. Twice a day it searches JobServe for jobs posted in the
last day, tailors a copy of his closest CV to each one that takes applications on JobServe itself, fills in the form and
(in live mode) applies. Runs at 12:00 and 16:00 London time once switched on, or whenever asked. There's no page for it:
everything goes through the **JobServe** GitHub workflow (GitHub app, or `gh workflow run jobserve.yml -f action=run`).

## Flow

1. `cas-api` checks the London clock each minute (`apps/api/src/jobserve/scheduler.ts`) and starts the Cloud Run job
   `cas-jobserve` at each run time. The database lets a slot run once only. (Not Cloud Scheduler: the deploy account can't create it.)
2. The job (`packages/jobserve/src/run.ts`) copies the base CVs from Google Drive, searches each keyword, reads each job, then its form.
3. The CV is tailored, the form filled in and checked, and Apply pressed only in live mode.
4. `cas-api` emails a summary: applied, not applied and why, questions to answer, form changes.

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

## Forms that change

Nothing is guessed. A required question without an answer holds that job (`needs_answer`) and appears in the summary email; answering it once
covers every later form. Before Apply, the form is compared with what we understood: fields we don't know and required ones still blank are
logged as `form_changed` with a screenshot. If JobServe hands the form back, the job is `rejected` with its message and the blank fields, and is
tried again next run. `submitting`, `submitted` and `unconfirmed` are never tried again. Three unclear results in a row stop the run. The same title
and company reposted under a new id within 30 days is skipped too.

## CVs

Google Drive files starting "Aftab Alam CV", shared (viewer) with the job's own account (Terraform output `jobserve_account`).
Originals are never changed. The CV whose name matches the job title is used; ties and no matches are settled on the whole advert.
In the copy: the headline takes the advert's title; the summary, skills and two newest jobs are rewritten towards the advert; older jobs are
condensed to about two lines; formatting stays.

**Nothing untrue goes out.** Code, not the model, throws away any rewrite naming a skill, product or number that isn't in the CV or confirmed.
Skills adverts ask for that he hasn't got on paper are listed in the logs and summary email. Once he says where he used one, it's used from then on.

## Reading the logs

`/api/ops/jobserve` (same token as the rest of `/api/ops`, not part of `/all`):

| Path | Shows |
|---|---|
| `?minutes=1440&level=warn` | runs, log, jobs, unknown questions |
| `?status=problems` | every job not applied for, with the reason |
| `/jobs/<id>` | one job's whole history: form, answers, CV edits, log, page captures |
| `/snapshots`, `/snapshots/<n>/image` | what the page looked like |

Without a token: `gh workflow run jobserve.yml -f action=logs` (or `-f action=job -f data=<id>`), then `gh run view <id> --log` (personal data masked).
Logs and page text are kept for good; screenshots for 30 days.
