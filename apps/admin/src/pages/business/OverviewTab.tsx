import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Phone, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { Business, ModelChoice, ModelOption, PhoneNumber, PipelineRun, VerticalDefinition, WeekdayKey } from "@cas/shared/browser";
import {
  Alert, Badge, Button, Card, CardContent, CardFooter, CardHeader, CodeBlock, FormField, Input, KeyValue, Modal, ModalContent, ModalFooter,
  Select, Textarea,
} from "../../components/ui";
import { api, formatDate, relativeTime } from "../../lib/api";
import { numberPurpose } from "../../lib/status";
import { ModelPicker } from "../SettingsPage";
import { RunSlideout } from "./PipelineTab";
import { PortalLinkCard } from "./PortalLinkCard";
import { SpendCard } from "./SpendCard";

type ViewingSchedule = Partial<Record<WeekdayKey, string[]>>;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Slot start times from first to last start, every `every` minutes. */
function slots(first: string, last: string, every: number): string[] {
  const out: string[] = [];
  for (let m = toMin(first); m <= toMin(last) && out.length < 48; m += every) out.push(toTime(m));
  return out;
}

function ViewingTimes({ schedule, capacity, demo, onChange }: {
  schedule: ViewingSchedule; capacity: number; demo: boolean;
  onChange: (schedule: ViewingSchedule, capacity: number) => void;
}) {
  const firstDay = Object.values(schedule).find((t) => t && t.length > 1);
  const [every, setEvery] = useState(firstDay ? toMin(firstDay[1]!) - toMin(firstDay[0]!) : 60);
  const empty = !Object.values(schedule).some((t) => t?.length);
  const setDay = (day: WeekdayKey, first: string | null, last?: string) =>
    onChange({ ...schedule, [day]: first ? slots(first, last ?? first, every) : [] }, capacity);
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500">
        When the agent can book viewings: the first and last start time each day.
        {empty && (demo ? " None set, so this demo offers Monday to Friday, 9am to 5pm." : " None set, so the agent can't book viewings.")}
      </p>
      {DAYS.map((d) => {
        const t = schedule[d.key] ?? [];
        const on = t.length > 0;
        return (
          <div key={d.key} className="flex items-center gap-2">
            <span className="w-12 text-sm text-gray-600">{d.label}</span>
            <div className="w-36"><Input aria-label={`${d.label} first viewing`} type="time" value={t[0] ?? ""} disabled={!on}
              onChange={(e) => setDay(d.key, e.target.value, t[t.length - 1] ?? e.target.value)} /></div>
            <div className="w-36"><Input aria-label={`${d.label} last viewing`} type="time" value={t[t.length - 1] ?? ""} disabled={!on}
              onChange={(e) => setDay(d.key, t[0] ?? e.target.value, e.target.value)} /></div>
            <label className="flex items-center gap-1.5 ml-2 text-sm text-gray-500">
              <input type="checkbox" className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500" checked={!on}
                onChange={(e) => setDay(d.key, e.target.checked ? null : "09:00", "16:00")} />
              No viewings
            </label>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-4 pt-1">
        <div className="w-48">
          <FormField label="A viewing every" htmlFor="v-every">
            <Select id="v-every" value={String(every)} onChange={(e) => {
              const n = Number(e.target.value);
              setEvery(n);
              const next: ViewingSchedule = {};
              for (const d of DAYS) { const t = schedule[d.key] ?? []; next[d.key] = t.length ? slots(t[0]!, t[t.length - 1]!, n) : []; }
              onChange(next, capacity);
            }}>
              <option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">hour</option>
            </Select>
          </FormField>
        </div>
        <div className="w-48">
          <FormField label="Viewings per slot" htmlFor="v-cap" hint="Per property">
            <Input id="v-cap" type="number" min={1} max={10} value={capacity} onChange={(e) => onChange(schedule, Math.max(1, Number(e.target.value) || 1))} />
          </FormField>
        </div>
      </div>
    </div>
  );
}

const DAYS: { key: WeekdayKey; label: string }[] = [
  { key: "mon", label: "Mon" }, { key: "tue", label: "Tue" }, { key: "wed", label: "Wed" }, { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" }, { key: "sat", label: "Sat" }, { key: "sun", label: "Sun" },
];

export function OverviewTab({ business, vertical }: { business: Business; vertical?: VerticalDefinition }) {
  const qc = useQueryClient();
  const numbers = useQuery({ queryKey: ["numbers"], queryFn: () => api<PhoneNumber[]>("/phone-numbers") });
  const models = useQuery({ queryKey: ["settings", "models"], queryFn: () => api<{ options: { agent: ModelOption[] } }>("/settings/models") });
  const [form, setForm] = useState(business);
  const [provisionRun, setProvisionRun] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [purging, setPurging] = useState(false);
  useEffect(() => setForm(business), [business]);

  const set = <K extends keyof Business>(k: K, v: Business[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => api<Business>(`/businesses/${business.id}`, {
      method: "PATCH",
      body: {
        name: form.name, branch_name: form.branch_name, description: form.description, address: form.address, phone: form.phone,
        email: form.email, website: form.website, areas: form.areas, office_hours: form.office_hours, on_call_mobile: form.on_call_mobile,
        alert_mobile: form.alert_mobile, alert_email: form.alert_email, status: form.status, demo_expires_at: form.demo_expires_at,
        settings: form.settings,
      },
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["business", business.id] });
      qc.invalidateQueries({ queryKey: ["checklist", business.id] });
      qc.invalidateQueries({ queryKey: ["businesses"] });
    },
  });
  const provision = useMutation({
    mutationFn: () => api<PipelineRun>(`/businesses/${business.id}/pipeline/provision`, { body: { assign: true } }),
    onSuccess: (run) => setProvisionRun(run.id),
  });

  const mine = (numbers.data ?? []).filter((n) => n.business_id === business.id);
  const agentOverride = (form.settings.agent_model as ModelChoice | undefined) ?? null;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
      <div className="xl:col-span-2 space-y-6">
        <Card>
          <CardHeader title="Profile" subtitle="What the agent knows about the business. Filled from the website crawl after review, or by hand." />
          <CardContent className="space-y-4">
            {save.error && <Alert tone="red">{(save.error as Error).message}</Alert>}
            {save.isSuccess && <Alert tone="green">Saved. New calls use the updated details.</Alert>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Name" htmlFor="name"><Input id="name" value={form.name} onChange={(e) => set("name", e.target.value)} /></FormField>
              <FormField label="Branch" htmlFor="branch"><Input id="branch" value={form.branch_name ?? ""} onChange={(e) => set("branch_name", e.target.value || null)} /></FormField>
            </div>
            <FormField label="What the business does" htmlFor="desc">
              <Textarea id="desc" rows={2} value={form.description ?? ""} onChange={(e) => set("description", e.target.value || null)} />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Address" htmlFor="address"><Input id="address" value={form.address ?? ""} onChange={(e) => set("address", e.target.value || null)} /></FormField>
              <FormField label="Website" htmlFor="website"><Input id="website" value={form.website ?? ""} onChange={(e) => set("website", e.target.value || null)} /></FormField>
              <FormField label="Public phone" htmlFor="phone"><Input id="phone" value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value || null)} /></FormField>
              <FormField label="Public email" htmlFor="email"><Input id="email" value={form.email ?? ""} onChange={(e) => set("email", e.target.value || null)} /></FormField>
            </div>
            <FormField label="Areas covered" htmlFor="areas" hint="Comma separated">
              <Input id="areas" value={form.areas.join(", ")} onChange={(e) => set("areas", e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} />
            </FormField>
            <div>
              <p className="block text-sm font-medium text-gray-700 mb-2">Opening hours</p>
              <div className="space-y-2">
                {DAYS.map((d) => {
                  const h = form.office_hours[d.key];
                  return (
                    <div key={d.key} className="flex items-center gap-2">
                      <span className="w-12 text-sm text-gray-600">{d.label}</span>
                      <div className="w-36"><Input aria-label={`${d.label} opens`} type="time" value={h?.[0] ?? ""} disabled={!h}
                        onChange={(e) => set("office_hours", { ...form.office_hours, [d.key]: [e.target.value, h?.[1] ?? "17:00"] })} /></div>
                      <div className="w-36"><Input aria-label={`${d.label} closes`} type="time" value={h?.[1] ?? ""} disabled={!h}
                        onChange={(e) => set("office_hours", { ...form.office_hours, [d.key]: [h?.[0] ?? "09:00", e.target.value] })} /></div>
                      <label className="flex items-center gap-1.5 ml-2 text-sm text-gray-500">
                        <input type="checkbox" className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500" checked={!h}
                          onChange={(e) => set("office_hours", { ...form.office_hours, [d.key]: e.target.checked ? null : ["09:00", "17:30"] })} />
                        Closed
                      </label>
                    </div>
                  );
                })}
              </div>
            </div>
          </CardContent>
          {business.vertical === "letting_agent" && (
            <>
              <CardHeader title="Viewing times" subtitle="Slots the agent offers callers" className="border-t" />
              <CardContent>
                <ViewingTimes
                  schedule={(form.settings.viewing_schedule as ViewingSchedule | undefined) ?? {}}
                  capacity={Number(form.settings.viewing_capacity ?? 2)}
                  demo={business.status === "demo"}
                  onChange={(schedule, capacity) => set("settings", { ...form.settings, viewing_schedule: schedule, viewing_capacity: capacity })}
                />
              </CardContent>
            </>
          )}
          <CardHeader title="Alerts" subtitle="Where the agent sends leads, messages and emergencies" className="border-t" />
          <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label="On-call mobile" htmlFor="oncall" hint="Emergencies: text + call"><Input id="oncall" value={form.on_call_mobile ?? ""} onChange={(e) => set("on_call_mobile", e.target.value || null)} /></FormField>
            <FormField label="Alerts mobile" htmlFor="alertm" hint="Leads and messages"><Input id="alertm" value={form.alert_mobile ?? ""} onChange={(e) => set("alert_mobile", e.target.value || null)} /></FormField>
            <FormField label="Alerts email" htmlFor="alerte"><Input id="alerte" value={form.alert_email ?? ""} onChange={(e) => set("alert_email", e.target.value || null)} /></FormField>
          </CardContent>
          <CardHeader title="Status, crawl and voice model" className="border-t" />
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Status" htmlFor="status">
              <Select id="status" value={form.status} onChange={(e) => set("status", e.target.value as Business["status"])}>
                <option value="demo">Demo</option><option value="active">Active</option><option value="inactive">Inactive</option>
              </Select>
            </FormField>
            {form.status === "demo" && (
              <FormField label="Demo ends" htmlFor="ends">
                <Input id="ends" type="date" value={form.demo_expires_at?.slice(0, 10) ?? ""}
                  onChange={(e) => set("demo_expires_at", e.target.value ? new Date(`${e.target.value}T23:59:00`).toISOString() : null)} />
              </FormField>
            )}
            <FormField label="Website crawl" htmlFor="crawl-render"
              hint="Auto: download pages, and open them in a headless browser only when listings or text are missing.">
              <Select id="crawl-render" value={String(form.settings.crawl_render ?? "auto")}
                onChange={(e) => {
                  const { crawl_render: _drop, ...rest } = form.settings;
                  set("settings", e.target.value === "auto" ? rest : { ...rest, crawl_render: e.target.value });
                }}>
                <option value="auto">Auto (recommended)</option>
                <option value="always">Always use the browser</option>
                <option value="never">Never use the browser (fastest)</option>
              </Select>
            </FormField>
            <div className="sm:col-span-2">
              <ModelPicker id="agent-override" label="Voice agent model" options={models.data?.options.agent ?? []} value={agentOverride}
                allowInherit="Use the default from Settings" hint="Override the model for this business only, e.g. to compare models on real calls."
                onChange={(v) => {
                  const { agent_model: _drop, ...rest } = form.settings;
                  set("settings", v ? { ...rest, agent_model: v } : rest);
                }} />
            </div>
          </CardContent>
          <CardFooter className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => setForm(business)}>Reset</Button>
            <Button isLoading={save.isPending} onClick={() => save.mutate()}>Save changes</Button>
          </CardFooter>
        </Card>
      </div>

      <div className="space-y-6">
        <PortalLinkCard business={business} />
        <SpendCard business={business} />
        <Card>
          <CardHeader title="Phone numbers" actions={<Button size="sm" variant="outline" icon={<Phone className="h-4 w-4" />} isLoading={provision.isPending} onClick={() => provision.mutate()}>Provision</Button>} />
          <CardContent>
            {provision.error && <Alert tone="red">{(provision.error as Error).message}</Alert>}
            {mine.length === 0 ? (
              <p className="text-sm text-gray-500">No number yet. Provision syncs Twilio, registers with Vapi and assigns a free number.</p>
            ) : (
              <ul className="divide-y divide-gray-200">
                {mine.map((n) => {
                  const p = numberPurpose(n.purpose);
                  return (
                    <li key={n.number} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-sm text-gray-900">{n.number}</span>
                        <Badge tone={p.tone}>{p.label}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-gray-500">
                        Last called {n.last_called_at ? relativeTime(n.last_called_at) : "never"} · {n.call_count} call{n.call_count === 1 ? "" : "s"}
                        {n.expires_at && ` · until ${formatDate(n.expires_at)}`}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader title="Agent" />
          <CardContent>
            <KeyValue items={[
              { label: "Vertical", value: vertical?.label },
              { label: "Tools", value: vertical?.tools.length },
            ]} />
          </CardContent>
          <CardFooter><Button variant="outline" size="sm" onClick={() => setPreview(true)}>Preview assistant config</Button></CardFooter>
        </Card>

        <Card>
          <CardHeader title="Caller data" subtitle="Calls, transcripts, leads, messages, viewings, repairs and texts" />
          <CardContent>
            <p className="text-sm text-gray-500">Remove personal data from callers, for example when a demo ends. The profile, listings and knowledge base are kept.</p>
          </CardContent>
          <CardFooter><Button variant="danger" size="sm" icon={<Trash2 className="h-4 w-4" />} onClick={() => setPurging(true)}>Delete caller data</Button></CardFooter>
        </Card>
      </div>

      <RunSlideout runId={provisionRun} onClose={() => { setProvisionRun(null); qc.invalidateQueries({ queryKey: ["numbers"] }); }} />
      <AssistantPreview business={business} open={preview} onClose={() => setPreview(false)} />
      <PurgeModal business={business} open={purging} onClose={() => setPurging(false)} />
    </div>
  );
}

function AssistantPreview({ business, open, onClose }: { business: Business; open: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ["assistant", business.id], queryFn: () => api<{ assistant: { model: { messages: { content: string }[] } } }>(`/businesses/${business.id}/assistant-preview`), enabled: open });
  return (
    <Modal open={open} onClose={onClose} title="Assistant sent to Vapi" size="xl">
      <ModalContent>
        {q.data ? (
          <>
            <p className="text-sm text-gray-500">System prompt, built fresh for every call:</p>
            <CodeBlock className="max-h-96">{q.data.assistant.model.messages[0]?.content ?? ""}</CodeBlock>
            <p className="text-sm text-gray-500">Full config:</p>
            <CodeBlock className="max-h-64">{JSON.stringify({ ...q.data.assistant, model: { ...q.data.assistant.model, messages: "[system prompt above]" } }, null, 2)}</CodeBlock>
          </>
        ) : <p className="text-sm text-gray-500">Loading…</p>}
      </ModalContent>
    </Modal>
  );
}

function PurgeModal({ business, open, onClose }: { business: Business; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState("");
  const purge = useMutation({
    mutationFn: () => api<Record<string, number>>(`/businesses/${business.id}/purge-caller-data`, { body: { confirm: true } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["activity", business.id] }),
  });
  const close = () => { setTyped(""); purge.reset(); onClose(); };
  return (
    <Modal open={open} onClose={close} title="Delete caller data">
      <ModalContent>
        {purge.data ? (
          <Alert tone="green" title="Deleted">
            {Object.entries(purge.data).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(", ") || "There was nothing to delete."}
          </Alert>
        ) : (
          <>
            <Alert tone="red" title="This can't be undone">
              Permanently deletes every call record, transcript, lead, message, viewing, repair ticket and text log for {business.name}.
              The profile, listings, knowledge base and phone numbers are kept.
            </Alert>
            {purge.error && <Alert tone="red">{(purge.error as Error).message}</Alert>}
            <FormField label={`Type "${business.name}" to confirm`} htmlFor="confirm-name">
              <Input id="confirm-name" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </FormField>
          </>
        )}
      </ModalContent>
      <ModalFooter>
        <Button variant="outline" onClick={close}>{purge.data ? "Close" : "Cancel"}</Button>
        {!purge.data && <Button variant="danger" disabled={typed !== business.name} isLoading={purge.isPending} onClick={() => purge.mutate()}>Delete permanently</Button>}
      </ModalFooter>
    </Modal>
  );
}
