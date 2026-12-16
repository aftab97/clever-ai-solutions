import type { PipelineRun, PipelineRunKind, PipelineRunStatus, PipelineStage, PipelineStep, PipelineStepStatus } from "@cas/shared";
import { db } from "./client";

export async function createRun(businessId: string | null, kind: PipelineRunKind, params: Record<string, unknown>): Promise<PipelineRun> {
  const rows = await db()<PipelineRun[]>`
    insert into pipeline_runs (business_id, kind, params) values (${businessId}, ${kind}, ${db().json(params as never)}) returning *`;
  return rows[0]!;
}

export async function getRun(id: string): Promise<PipelineRun | null> {
  const rows = await db()<PipelineRun[]>`select * from pipeline_runs where id = ${id}`;
  return rows[0] ?? null;
}

export async function listRuns(businessId: string, limit = 30): Promise<PipelineRun[]> {
  return db()<PipelineRun[]>`select * from pipeline_runs where business_id = ${businessId} order by created_at desc limit ${limit}`;
}

export async function setRunStatus(id: string, status: PipelineRunStatus, error: string | null = null): Promise<void> {
  const finished = status === "succeeded" || status === "partial" || status === "failed";
  await db()`
    update pipeline_runs set status = ${status}, error = ${error},
      started_at = coalesce(started_at, case when ${status} = 'running' then now() end),
      finished_at = case when ${finished} then now() else null end
    where id = ${id}`;
}

/** Recompute a run's per-status step counts and final status from its steps. */
export async function finaliseRun(id: string): Promise<PipelineRun | null> {
  const counts = await db()<{ status: PipelineStepStatus; n: number }[]>`
    select status, count(*)::int as n from pipeline_steps where run_id = ${id} group by status`;
  const summary: Record<string, number> = {};
  for (const c of counts) summary[c.status] = c.n;
  const failed = summary.failed ?? 0;
  const ok = (summary.succeeded ?? 0) + (summary.skipped ?? 0);
  const status: PipelineRunStatus = failed === 0 ? "succeeded" : ok > 0 ? "partial" : "failed";
  await db()`update pipeline_runs set summary = ${db().json(summary)} where id = ${id}`;
  await setRunStatus(id, status, failed ? `${failed} step(s) failed` : null);
  return getRun(id);
}

export async function addStep(runId: string, businessId: string | null, stage: PipelineStage, target: string): Promise<PipelineStep> {
  const rows = await db()<PipelineStep[]>`
    insert into pipeline_steps (run_id, business_id, seq, stage, target)
    values (${runId}, ${businessId}, (select coalesce(max(seq), 0) + 1 from pipeline_steps where run_id = ${runId}), ${stage}, ${target})
    returning *`;
  return rows[0]!;
}

export async function startStep(id: string): Promise<void> {
  await db()`
    update pipeline_steps set status = 'running', attempts = attempts + 1, error = null, started_at = now(), finished_at = null
    where id = ${id}`;
}

export async function finishStep(
  id: string,
  status: Exclude<PipelineStepStatus, "pending" | "running">,
  output: Record<string, unknown> = {},
  error: string | null = null,
): Promise<void> {
  await db()`
    update pipeline_steps set status = ${status}, output = ${db().json(output as never)}, error = ${error}, finished_at = now()
    where id = ${id}`;
}

export async function getStep(id: string): Promise<PipelineStep | null> {
  const rows = await db()<PipelineStep[]>`select * from pipeline_steps where id = ${id}`;
  return rows[0] ?? null;
}

export async function listSteps(runId: string): Promise<PipelineStep[]> {
  return db()<PipelineStep[]>`select * from pipeline_steps where run_id = ${runId} order by seq`;
}

export async function failedSteps(runId: string): Promise<PipelineStep[]> {
  return db()<PipelineStep[]>`select * from pipeline_steps where run_id = ${runId} and status = 'failed' order by seq`;
}

/** Steps for one target (e.g. a URL's fetch then map) within a run, in order. */
export async function stepsForTarget(runId: string, target: string): Promise<PipelineStep[]> {
  return db()<PipelineStep[]>`select * from pipeline_steps where run_id = ${runId} and target = ${target} order by seq`;
}

/** Most recent crawl/refresh start URL for a business, used by "Refresh". */
export async function lastCrawlUrl(businessId: string): Promise<string | null> {
  const rows = await db()<{ url: string }[]>`
    select params->>'startUrl' as url from pipeline_runs
    where business_id = ${businessId} and kind in ('crawl', 'refresh') and params ? 'startUrl'
    order by created_at desc limit 1`;
  return rows[0]?.url ?? null;
}

/** After a restart, anything left running was interrupted: mark it failed so it can be retried. */
export async function recoverInterruptedRuns(): Promise<number> {
  const steps = await db()<{ run_id: string }[]>`
    update pipeline_steps set status = 'failed', finished_at = now(),
      error = 'Interrupted: the server restarted while this step was running',
      output = output || '{"errorCode": "interrupted", "retryable": true}'::jsonb
    where status in ('running', 'pending') returning run_id`;
  const runIds = [...new Set(steps.map((s) => s.run_id))];
  const stale = await db()<{ id: string }[]>`select id from pipeline_runs where status in ('queued', 'running')`;
  for (const id of new Set([...runIds, ...stale.map((r) => r.id)])) await finaliseRun(id);
  return steps.length;
}

export async function listAccountRuns(limit = 20): Promise<PipelineRun[]> {
  return db()<PipelineRun[]>`select * from pipeline_runs where business_id is null order by created_at desc limit ${limit}`;
}
