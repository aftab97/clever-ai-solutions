import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Globe, Phone, RefreshCw, RotateCcw, Workflow } from "lucide-react";
import { useState } from "react";
import type { Business, PipelineRun, PipelineStep } from "@cas/shared/browser";
import {
  Alert, Badge, Button, Card, CardContent, CardHeader, EmptyState, FormField, Input, LinkButton, Slideout, Spinner, Table, TableSkeleton,
  TBody, TD, THead, TR,
} from "../../components/ui";
import { api, formatDate, relativeTime } from "../../lib/api";
import { RUN_KIND_LABELS, runStatus, STAGE_LABELS, stepStatus } from "../../lib/status";

const isLive = (r?: PipelineRun | null) => r?.status === "queued" || r?.status === "running";

export function PipelineTab({ business }: { business: Business }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState(business.website ?? "");
  const [maxPages, setMaxPages] = useState("25");
  const [openRun, setOpenRun] = useState<string | null>(null);

  const runs = useQuery({
    queryKey: ["runs", business.id],
    queryFn: () => api<PipelineRun[]>(`/businesses/${business.id}/pipeline/runs`),
    refetchInterval: (q) => ((q.state.data ?? []).some(isLive) ? 2000 : false),
  });

  const start = (path: string, body: unknown) =>
    api<PipelineRun>(`/businesses/${business.id}/pipeline/${path}`, { body }).then((run) => {
      qc.invalidateQueries({ queryKey: ["runs", business.id] });
      setOpenRun(run.id);
      return run;
    });
  const crawl = useMutation({ mutationFn: () => start("crawl", { url, maxPages: Number(maxPages) }) });
  const refresh = useMutation({ mutationFn: () => start("refresh", {}) });
  const provision = useMutation({ mutationFn: () => start("provision", { assign: true }) });
  const error = crawl.error ?? refresh.error ?? provision.error;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Run the pipeline"
          subtitle="Crawl: discover → fetch → extract (LLM) → map to checklist. Nothing goes live until you review it." />
        <CardContent className="space-y-4">
          {error && <Alert tone="red">{(error as Error).message}</Alert>}
          <form className="flex flex-col md:flex-row md:items-end gap-3" onSubmit={(e) => { e.preventDefault(); crawl.mutate(); }}>
            <div className="flex-1"><FormField label="Website" htmlFor="crawl-url"><Input id="crawl-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.example.co.uk" required /></FormField></div>
            <div className="w-32"><FormField label="Max pages" htmlFor="max"><Input id="max" type="number" min={1} max={100} value={maxPages} onChange={(e) => setMaxPages(e.target.value)} /></FormField></div>
            <Button type="submit" icon={<Globe className="h-4 w-4" />} isLoading={crawl.isPending}>Crawl website</Button>
          </form>
          <div className="flex flex-wrap gap-3 pt-1">
            <Button variant="outline" icon={<RefreshCw className="h-4 w-4" />} isLoading={refresh.isPending} onClick={() => refresh.mutate()}>Refresh (re-crawl, update changes)</Button>
            <Button variant="outline" icon={<Phone className="h-4 w-4" />} isLoading={provision.isPending} onClick={() => provision.mutate()}>Provision number</Button>
          </div>
        </CardContent>
      </Card>

      {runs.isLoading ? <TableSkeleton /> : (runs.data ?? []).length === 0 ? (
        <EmptyState icon={<Workflow className="h-12 w-12" />} title="No runs yet" description="Crawl the website or provision a number to start." />
      ) : (
        <Table>
          <THead columns={["Run", "Status", "Steps", "Started", "Finished", { label: "", align: "right" }]} />
          <TBody>
            {runs.data!.map((r) => {
              const s = runStatus(r.status);
              return (
                <TR key={r.id} onClick={() => setOpenRun(r.id)}>
                  <TD>
                    <div className="flex flex-col">
                      <span className="text-sm font-medium text-gray-900">{RUN_KIND_LABELS[r.kind] ?? r.kind}</span>
                      {typeof r.params.startUrl === "string" && <span className="text-xs text-gray-500 truncate max-w-xs">{r.params.startUrl}</span>}
                    </div>
                  </TD>
                  <TD><span className="inline-flex items-center gap-2"><Badge tone={s.tone}>{s.label}</Badge>{isLive(r) && <Spinner className="h-4 w-4 text-primary-600" />}</span></TD>
                  <TD><StepCounts summary={r.summary} /></TD>
                  <TD>{relativeTime(r.created_at)}</TD>
                  <TD>{r.finished_at ? formatDate(r.finished_at) : "—"}</TD>
                  <TD right><LinkButton onClick={() => setOpenRun(r.id)}>View</LinkButton></TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
      <RunSlideout runId={openRun} onClose={() => setOpenRun(null)} />
    </div>
  );
}

function StepCounts({ summary }: { summary: Record<string, number> }) {
  const parts = (["succeeded", "skipped", "failed"] as const).filter((k) => summary[k]);
  if (!parts.length) return <span className="text-gray-400">—</span>;
  return (
    <span className="flex gap-1.5">
      {parts.map((k) => <Badge key={k} tone={stepStatus(k).tone}>{summary[k]} {k}</Badge>)}
    </span>
  );
}

/** Live view of one run: every step with its status, attempts, output and error, plus retry controls. */
export function RunSlideout({ runId, onClose }: { runId: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["run", runId],
    queryFn: () => api<{ run: PipelineRun; steps: PipelineStep[] }>(`/pipeline/runs/${runId}`),
    enabled: !!runId,
    refetchInterval: (query) => (isLive(query.state.data?.run) || query.state.data?.steps.some((s) => s.status === "running") ? 1500 : false),
  });
  const after = () => {
    qc.invalidateQueries({ queryKey: ["run", runId] });
    qc.invalidateQueries({ queryKey: ["runs"] });
  };
  const retryStep = useMutation({ mutationFn: (id: string) => api(`/pipeline/steps/${id}/retry`, { body: {} }), onSuccess: after });
  const retryFailed = useMutation({ mutationFn: () => api(`/pipeline/runs/${runId}/retry-failed`, { body: {} }), onSuccess: after });

  const run = q.data?.run;
  const steps = q.data?.steps ?? [];
  const failed = steps.filter((s) => s.status === "failed");
  const s = run ? runStatus(run.status) : null;

  return (
    <Slideout open={!!runId} onClose={onClose} width="sm:max-w-4xl"
      title={run ? RUN_KIND_LABELS[run.kind] ?? run.kind : "Run"}
      subtitle={run && (
        <span className="flex items-center gap-2 mt-0.5">
          {s && <Badge tone={s.tone}>{s.label}</Badge>}
          {isLive(run) && <Spinner className="h-4 w-4 text-primary-600" />}
          <span>Started {formatDate(run.started_at ?? run.created_at)}</span>
        </span>
      )}
      banner={failed.length > 0 ? (
        <span className="flex items-center justify-between gap-4">
          <span>{failed.length} step{failed.length === 1 ? "" : "s"} failed. Each shows why. Retrying is safe: pages update in place and listings merge.</span>
          <Button size="sm" icon={<RotateCcw className="h-4 w-4" />} isLoading={retryFailed.isPending} onClick={() => retryFailed.mutate()}>Retry all failed</Button>
        </span>
      ) : undefined}>
      {!q.data ? <TableSkeleton /> : (
        <div className="space-y-3">
          {run?.error && failed.length === 0 && <Alert tone="red">{run.error}</Alert>}
          {steps.length === 0 && <p className="text-sm text-gray-500">Waiting for the first step…</p>}
          {steps.map((step) => {
            const st = stepStatus(step.status);
            const open = expanded === step.id || step.status === "failed";
            const code = step.output.errorCode as string | undefined;
            return (
              <div key={step.id} className="border border-gray-200 rounded-lg p-4 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-gray-400 w-6">#{step.seq}</span>
                  <span className="text-sm font-medium text-gray-900">{STAGE_LABELS[step.stage] ?? step.stage}</span>
                  <Badge tone={st.tone}>{st.label}</Badge>
                  {step.status === "running" && <Spinner className="h-4 w-4 text-primary-600" />}
                  {code && <span className="px-2 py-0.5 bg-gray-100 text-gray-700 text-xs font-mono rounded">{code}</span>}
                  {step.attempts > 1 && <span className="text-xs text-gray-500">{step.attempts} attempts</span>}
                  <span className="ml-auto flex items-center gap-3">
                    {step.status === "failed" && (
                      <Button size="sm" variant="outline" icon={<RotateCcw className="h-4 w-4" />} isLoading={retryStep.isPending && retryStep.variables === step.id}
                        onClick={() => retryStep.mutate(step.id)}>Retry</Button>
                    )}
                    {step.status !== "failed" && (
                      <LinkButton onClick={() => setExpanded(open ? null : step.id)}>{open ? "Hide" : "Details"}</LinkButton>
                    )}
                  </span>
                </div>
                <p className="text-xs text-gray-500 font-mono truncate pl-8" title={step.target}>{step.target}</p>
                <StepSummary step={step} />
                {step.error && (
                  <div className="pl-8 pr-8 relative">
                    <p className="text-sm text-red-700">{step.error}</p>
                    {step.output.retryable === false && <p className="text-xs text-gray-500 mt-1">Retrying won't help until the cause is fixed.</p>}
                    <button onClick={() => navigator.clipboard.writeText(`${step.stage} ${step.target}: ${step.error}`)} title="Copy error"
                      className="absolute top-0 right-0 p-1 text-gray-400 hover:text-gray-600 rounded hover:bg-gray-100"><Copy className="w-4 h-4" /></button>
                  </div>
                )}
                {open && Object.keys(step.output).length > 0 && (
                  <pre className="ml-8 bg-gray-50 border border-gray-200 rounded-md p-3 text-xs text-gray-700 overflow-auto max-h-56">{JSON.stringify(step.output, null, 2)}</pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Slideout>
  );
}

/** One-line human summary of a step's output. */
function StepSummary({ step }: { step: PipelineStep }) {
  const o = step.output as Record<string, unknown>;
  let text: string | null = null;
  if (step.stage === "discover" && o.pages != null) text = `Found ${o.pages} pages${o.fromSitemap ? ` (${o.fromSitemap} from sitemap)` : ""}${o.blockedByRobots ? `, ${o.blockedByRobots} blocked by robots.txt` : ""}${o.startPageVia === "browser" ? ". Start page needed the browser" : ""}`;
  if (step.stage === "fetch" && o.action) text = `${o.title ?? ""}: ${o.action}`;
  if (step.stage === "fetch" && o.fetchedWith === "browser") {
    const data = Number(o.dataResponses ?? 0);
    const secs = o.renderMs ? ` in ${(Number(o.renderMs) / 1000).toFixed(1)}s` : "";
    text = `${text ? `${text}. ` : ""}Rendered in the browser${secs}${data ? `, ${data} data response${data === 1 ? "" : "s"} captured` : ""}${o.browserReason ? ` (${o.browserReason})` : ""}`;
  } else if (step.stage === "fetch" && o.note) {
    text = `${text ? `${text}. ` : ""}${o.note}`;
  }
  if (step.stage === "extract") {
    if (o.reason) text = String(o.reason);
    else if (o.extracted) {
      const parts = Object.entries(o.extracted as Record<string, number>).map(([k, n]) => `${n} ${k}`);
      text = `${o.pageType ?? "page"} → ${parts.length ? parts.join(", ") : "nothing to extract"} via ${o.model}${o.note ? `. ${o.note}` : ""}`;
    }
  }
  if (step.stage === "map") text = o.topic ? `Tagged as ${o.label ?? o.topic}` : String(o.note ?? o.reason ?? "");
  if (step.stage === "embed" && o.chunks != null) text = `${o.title}: ${o.chunks} chunks (${o.model})`;
  if (step.stage === "sync" && o.onTwilio != null) text = `${o.onTwilio} numbers on Twilio, ${o.addedToPool} new in the pool`;
  if (step.stage === "register" && o.vapiPhoneNumberId) text = `Registered: ${o.vapiPhoneNumberId}`;
  if (step.stage === "assign" && o.number) text = `Assigned ${o.number} (${o.picked ?? "free"})${o.reclaimedFrom ? `, reclaimed from ${o.reclaimedFrom}` : ""}`;
  if (step.stage === "assign" && o.reason) text = String(o.reason);
  if (step.status === "skipped" && o.reason && !text) text = String(o.reason);
  return text ? <p className="text-sm text-gray-700 pl-8">{text}</p> : null;
}
