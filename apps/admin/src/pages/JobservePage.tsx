import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CLEARANCE_OPTIONS, NOTICE_OPTIONS, PROBLEM_STATUSES, WORK_STATUS_OPTIONS, type JobserveJob, type JobserveQuestion, type JobserveRun, type JobserveSettings, type JobserveSkill } from "@cas/shared/browser";
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Card, CardContent, CardFooter, CardHeader, Checkbox, EmptyState, FormField, Input, LinkButton, Select, Textarea, type BadgeTone } from "../components/ui";
import { usePageHeader } from "../layout/AppLayout";
import { api, formatDate } from "../lib/api";

type Data = { settings: JobserveSettings; missing: string[]; cvs: { id: string; name: string; from_drive: boolean }[]; skills: JobserveSkill[]; account: string | null; runs: JobserveRun[]; jobs: JobserveJob[]; questions: JobserveQuestion[] };

const JOB_STATUS: Record<JobserveJob["status"], [string, BadgeTone]> = {
  found: ["Found", "gray"], skipped: ["Skipped", "gray"], needs_answer: ["Needs your answer", "yellow"], test_ready: ["Filled in, not sent", "blue"],
  submitting: ["Applying", "purple"], submitted: ["Applied", "green"], unconfirmed: ["Not confirmed", "orange"], rejected: ["Sent back", "red"], error: ["Error", "red"],
};
const RUN_STATUS: Record<JobserveRun["status"], [string, BadgeTone]> = { queued: ["Starting", "gray"], running: ["Running", "purple"], done: ["Done", "green"], blocked: ["Stopped", "orange"], failed: ["Failed", "red"] };

const saveFile = (filename: string, base64: string) => {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};
const toBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(new Error("Couldn't read that file"));
  r.readAsDataURL(file);
});

export function JobservePage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["jobserve"], queryFn: () => api<Data>("/jobserve"), refetchInterval: (x) => (x.state.data?.runs.some((r) => r.status === "queued" || r.status === "running") ? 10_000 : false) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["jobserve"] });
  const run = useMutation({ mutationFn: () => api("/jobserve/run", { method: "POST", body: {} }), onSettled: refresh });
  const active = q.data?.runs.some((r) => r.status === "queued" || r.status === "running") ?? false;
  const live = q.data?.settings.mode === "live";

  usePageHeader({
    title: "Job applications", subtitle: "Finds JobServe jobs from the last day, tailors your CV and applies",
    actions: <Button isLoading={run.isPending} disabled={active || !q.data || q.data.missing.length > 0} onClick={() => run.mutate()}>{active ? "Running…" : live ? "Run now (live)" : "Run a test"}</Button>,
  }, [active, live, run.isPending, q.data]);

  if (!q.data) return <div className="p-4 sm:p-6">{q.error ? <Alert tone="red">{(q.error as Error).message}</Alert> : null}</div>;
  const d = q.data;
  const open = d.questions.filter((x) => !x.known);

  return (
    <div className="p-4 sm:p-6 max-w-4xl space-y-6">
      {run.error && <Alert tone="red">{(run.error as Error).message}</Alert>}
      {d.missing.length > 0
        ? <Alert tone="yellow" title="Before the first run">Still needed: {d.missing.join(", ")}.</Alert>
        : live
          ? <Alert tone="blue" title="Live mode">Runs send real applications{d.settings.enabled ? ` every day at ${d.settings.run_times.join(" and ")}` : " when you press Run now"}.</Alert>
          : <Alert tone="blue" title="Test mode">Runs fill in every form but never press Apply{d.settings.enabled ? `. Daily at ${d.settings.run_times.join(" and ")}` : ""}.</Alert>}
      {open.length > 0 && <Questions questions={open} onSaved={refresh} />}
      {d.skills.length > 0 && <Skills skills={d.skills} onSaved={refresh} />}
      <Runs runs={d.runs} />
      <Jobs jobs={d.jobs} />
      <Cvs cvs={d.cvs} account={d.account} prefix={d.settings.cv_prefix} onChange={refresh} />
      <SettingsCard settings={d.settings} onSaved={refresh} />
    </div>
  );
}

function Questions({ questions, onSaved }: { questions: JobserveQuestion[]; onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useMutation({ mutationFn: (x: { q: JobserveQuestion; answer: string }) => api("/jobserve/questions", { method: "PUT", body: { code: x.q.code, label: x.q.label, answer: x.answer } }), onSuccess: onSaved });
  return (
    <Card>
      <CardHeader title="Questions I didn't recognise" subtitle="Answer once and it's used from then on. Required ones hold their job back until you do." />
      <CardContent className="space-y-5">
        {save.error && <Alert tone="red">{(save.error as Error).message}</Alert>}
        {questions.map((q) => {
          const k = `${q.code}|${q.label}`, id = `q-${q.code}`, v = values[k] ?? q.answer ?? "";
          const set = (x: string) => setValues((s) => ({ ...s, [k]: x }));
          return (
            <FormField key={k} label={q.label} htmlFor={id} required={q.required} hint={`Seen on ${q.times_seen} form${q.times_seen === 1 ? "" : "s"}`}>
              <div className="flex gap-2">
                <div className="flex-1 min-w-0">
                  {q.options
                    ? <Select id={id} value={v} onChange={(e) => set(e.target.value)}><option value="">Choose…</option>{q.options.map((o) => <option key={o}>{o}</option>)}</Select>
                    : <Input id={id} value={v} onChange={(e) => set(e.target.value)} />}
                </div>
                <Button disabled={v === (q.answer ?? "")} onClick={() => save.mutate({ q, answer: v })}>Save</Button>
              </div>
            </FormField>
          );
        })}
      </CardContent>
    </Card>
  );
}

function Runs({ runs }: { runs: JobserveRun[] }) {
  const n = (r: JobserveRun, k: string) => r.counts[k] ?? 0;
  return (
    <Card>
      <CardHeader title="Recent runs" />
      <CardContent>
        {runs.length === 0 ? <p className="text-sm text-gray-500">No runs yet.</p> : (
          <ul className="divide-y divide-gray-100">
            {runs.map((r) => (
              <li key={r.id} className="py-3 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-gray-900">{formatDate(r.created_at)}</span>
                  <Badge tone={RUN_STATUS[r.status][1]}>{RUN_STATUS[r.status][0]}</Badge>
                  <Badge tone={r.mode === "live" ? "green" : "blue"}>{r.mode === "live" ? "Live" : "Test"}</Badge>
                </div>
                {r.finished_at && <p className="text-sm text-gray-600">{n(r, "found")} found, {n(r, "onsite")} on JobServe, {r.mode === "live" ? `${n(r, "submitted")} applied for, ${n(r, "unconfirmed")} not confirmed, ${n(r, "rejected")} sent back` : `${n(r, "test_ready")} filled in`}, {n(r, "needs_answer")} waiting for answers, {n(r, "errors")} errors{n(r, "form_changes") > 0 ? `. Forms changed: ${n(r, "form_changes")}` : ""}</p>}
                {r.error && <p className="text-sm text-red-700">{r.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Jobs({ jobs }: { jobs: JobserveJob[] }) {
  const [filter, setFilter] = useState("");
  const cv = useMutation({ mutationFn: (id: string) => api<{ filename: string; base64: string }>(`/jobserve/jobs/${id}/cv`), onSuccess: (f) => saveFile(f.filename, f.base64) });
  const shown = jobs.filter((j) => !filter || (filter === "problems" ? PROBLEM_STATUSES.includes(j.status) : j.status === filter));
  return (
    <Card>
      <CardHeader title="Jobs" subtitle="The latest 200" actions={
        <Select aria-label="Filter jobs" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All</option>
          <option value="problems">Not applied for: needs a look</option>
          {Object.entries(JOB_STATUS).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
        </Select>} />
      <CardContent>
        {cv.error && <Alert tone="red">{(cv.error as Error).message}</Alert>}
        {shown.length === 0 ? <EmptyState title="No jobs here yet" /> : (
          <ul className="divide-y divide-gray-100">
            {shown.map((j) => (
              <li key={j.jobserve_id} className="py-3 space-y-1">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 text-sm font-medium text-gray-900">{j.title}</p>
                  <Badge tone={JOB_STATUS[j.status][1]}>{JOB_STATUS[j.status][0]}</Badge>
                </div>
                <p className="text-sm text-gray-600">{[j.agency, j.location_salary, j.job_type].filter(Boolean).join(" · ")}</p>
                {j.reason && <p className="text-sm text-gray-500">{j.reason}</p>}
                <div className="flex flex-wrap items-center gap-3 text-sm text-gray-500">
                  {j.fit !== null && <span>Fit {j.fit}</span>}
                  {j.cv_name && <span>Based on {j.cv_name}</span>}
                  {j.has_cv && <LinkButton onClick={() => cv.mutate(j.jobserve_id)}>Download CV</LinkButton>}
                </div>
                {j.skills && j.skills.missing.length > 0 && <p className="text-sm text-gray-500">Asked for but not on your CV: {j.skills.missing.join(", ")}</p>}
                {j.cover_letter && <details className="text-sm text-gray-600"><summary className="cursor-pointer">Covering letter</summary><p className="mt-2 whitespace-pre-wrap">{j.cover_letter}</p></details>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Skills({ skills, onSaved }: { skills: JobserveSkill[]; onSaved: () => void }) {
  const [where, setWhere] = useState<Record<string, string>>({});
  const [all, setAll] = useState(false);
  const save = useMutation({ mutationFn: (x: { key: string; has: boolean | null; where_used?: string }) => api("/jobserve/skills", { method: "PUT", body: x }), onSuccess: onSaved });
  const waiting = skills.filter((s) => s.has === null), answered = skills.filter((s) => s.has !== null);
  return (
    <Card>
      <CardHeader title="Skills jobs asked for that aren't on your CVs" subtitle="If you have one, say where you used it. It then goes on your CV whenever a job asks for it." />
      <CardContent className="space-y-3">
        {save.error && <Alert tone="red">{(save.error as Error).message}</Alert>}
        <ul className="divide-y divide-gray-100">
          {(all ? waiting : waiting.slice(0, 10)).map((s) => (
            <li key={s.key} className="py-3 space-y-2">
              <p className="text-sm text-gray-900"><span className="font-medium">{s.skill}</span> <span className="text-gray-500">asked for {s.times_asked} time{s.times_asked === 1 ? "" : "s"}</span></p>
              <div className="flex flex-wrap gap-2">
                <div className="flex-1 min-w-[12rem]"><Input aria-label={`Where you used ${s.skill}`} placeholder="Where you used it, e.g. at Booking.com for deployments" value={where[s.key] ?? ""} onChange={(e) => setWhere((w) => ({ ...w, [s.key]: e.target.value }))} /></div>
                <Button disabled={!where[s.key]?.trim()} onClick={() => save.mutate({ key: s.key, has: true, where_used: where[s.key] })}>I have it</Button>
                <Button variant="outline" onClick={() => save.mutate({ key: s.key, has: false })}>I don't</Button>
              </div>
            </li>
          ))}
        </ul>
        {!all && waiting.length > 10 && <LinkButton onClick={() => setAll(true)}>Show all {waiting.length}</LinkButton>}
        {answered.some((s) => s.has) && <p className="text-sm text-gray-600">Confirmed: {answered.filter((s) => s.has).map((s) => s.skill).join(", ")}</p>}
      </CardContent>
    </Card>
  );
}

function Cvs({ cvs, account, prefix, onChange }: { cvs: Data["cvs"]; account: string | null; prefix: string; onChange: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const add = useMutation({
    mutationFn: async (files: File[]) => { for (const f of files) await api("/jobserve/cvs", { method: "POST", body: { name: f.name, base64: await toBase64(f) } }); },
    onSettled: onChange,
  });
  const remove = useMutation({ mutationFn: (id: string) => api(`/jobserve/cvs/${id}`, { method: "DELETE" }), onSuccess: onChange });
  return (
    <Card>
      <CardHeader title="Base CVs" subtitle={`Google Drive files starting "${prefix}". The closest one is copied and tailored for each job; the originals never change.`}
        actions={<Button variant="outline" isLoading={add.isPending} onClick={() => input.current?.click()}>Upload instead</Button>} />
      <CardContent className="space-y-3">
        {account && <p className="text-sm text-gray-600">Share your CV folder with <span className="break-all font-medium text-gray-900 select-all">{account}</span> as a viewer. It works from any Google account, and the list below updates at each run.</p>}
        <input ref={input} type="file" accept=".docx" multiple className="hidden" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) add.mutate(files); }} />
        {(add.error || remove.error) && <Alert tone="red">{((add.error || remove.error) as Error).message}</Alert>}
        {cvs.length === 0 ? <p className="text-sm text-gray-500">None read yet.</p> : (
          <ul className="divide-y divide-gray-100">
            {cvs.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 truncate text-gray-900">{c.name}</span>
                {c.from_drive ? <Badge tone="gray">Google Drive</Badge>
                  : <LinkButton tone="red" disabled={remove.isPending} onClick={() => { if (window.confirm(`Remove "${c.name}"?`)) remove.mutate(c.id); }}>Remove</LinkButton>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function SettingsCard({ settings, onSaved }: { settings: JobserveSettings; onSaved: () => void }) {
  const [s, setS] = useState(settings);
  const [keywords, setKeywords] = useState(settings.keywords.join(", "));
  const [times, setTimes] = useState(settings.run_times.join(", "));
  useEffect(() => { setS(settings); setKeywords(settings.keywords.join(", ")); setTimes(settings.run_times.join(", ")); }, [settings]);
  const save = useMutation({
    mutationFn: () => api("/jobserve/settings", { method: "PUT", body: { ...s, keywords: keywords.split(","), run_times: times.split(",").map((t) => t.trim()).filter(Boolean) } }),
    onSuccess: onSaved,
  });
  const p = s.profile;
  const set = (k: keyof typeof p, v: string) => setS({ ...s, profile: { ...p, [k]: ["salary", "hourly_rate", "travel_miles"].includes(k) ? (v === "" ? null : Number(v)) : v } });
  const field = (k: keyof typeof p, label: string, extra: { type?: string; required?: boolean; hint?: string } = {}) => (
    <FormField label={label} htmlFor={k} required={extra.required} hint={extra.hint}>
      <Input id={k} type={extra.type ?? "text"} min={extra.type === "number" ? 0 : undefined} value={p[k] ?? ""} onChange={(e) => set(k, e.target.value)} />
    </FormField>
  );
  const pick = (k: keyof typeof p, label: string, options: string[], required = false) => (
    <FormField label={label} htmlFor={k} required={required}>
      <Select id={k} value={String(p[k] ?? "")} onChange={(e) => set(k, e.target.value)}><option value="">Choose…</option>{options.map((o) => <option key={o}>{o}</option>)}</Select>
    </FormField>
  );
  return (
    <Card>
      <CardHeader title="Your answers and settings" subtitle="Used to fill in the forms. Blank optional answers are left blank on the form." />
      <CardContent className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {field("first_name", "First name", { required: true })}
          {field("last_name", "Last name", { required: true })}
          {field("email", "Email", { type: "email", required: true })}
          {field("mobile", "Mobile", { type: "tel" })}
          {field("home_phone", "Home phone", { type: "tel" })}
          {field("country", "Country")}
        </div>
        <FormField label="Address" htmlFor="address"><Textarea id="address" rows={2} value={p.address} onChange={(e) => set("address", e.target.value)} /></FormField>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {pick("work_status", "UK working status", WORK_STATUS_OPTIONS, true)}
          {pick("clearance", "Security clearance", CLEARANCE_OPTIONS, true)}
          {pick("notice", "Notice period", NOTICE_OPTIONS)}
          {field("salary", "Minimum salary (£ a year)", { type: "number" })}
          {field("hourly_rate", "Hourly rate (£)", { type: "number" })}
          {field("travel_miles", "Furthest you'd travel (miles)", { type: "number" })}
        </div>
        <FormField label="CV file names start with" htmlFor="cv_prefix"><Input id="cv_prefix" value={s.cv_prefix} onChange={(e) => setS({ ...s, cv_prefix: e.target.value })} /></FormField>
        <FormField label="Keywords" htmlFor="keywords" hint="Separate with commas. Each is searched on its own."><Input id="keywords" value={keywords} onChange={(e) => setKeywords(e.target.value)} /></FormField>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Run at (London time)" htmlFor="times" hint="For twice a day, separate with a comma: 09:00, 17:00"><Input id="times" value={times} onChange={(e) => setTimes(e.target.value)} /></FormField>
          <FormField label="Apply to" htmlFor="apply_to"><Select id="apply_to" value={s.apply_to} onChange={(e) => setS({ ...s, apply_to: e.target.value as JobserveSettings["apply_to"] })}><option value="all">Every job on JobServe itself</option><option value="good_fit">Only good fits for my CV</option></Select></FormField>
          <FormField label="Mode" htmlFor="mode"><Select id="mode" value={s.mode} onChange={(e) => setS({ ...s, mode: e.target.value as JobserveSettings["mode"] })}><option value="test">Test: fill in forms, don't send</option><option value="live">Live: send applications</option></Select></FormField>
        </div>
        <Checkbox id="enabled" label="Run every day" description="Off means it only runs when you press the button at the top." checked={s.enabled} onChange={(v) => setS({ ...s, enabled: v })} />
        {save.error && <Alert tone="red">{(save.error as Error).message}</Alert>}
        {save.isSuccess && <Alert tone="green">Saved.</Alert>}
      </CardContent>
      <CardFooter className="flex justify-end"><Button isLoading={save.isPending} onClick={() => save.mutate()}>Save</Button></CardFooter>
    </Card>
  );
}
