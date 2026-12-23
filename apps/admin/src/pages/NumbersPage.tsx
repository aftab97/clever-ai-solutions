import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Phone, Plus, RefreshCw, ShoppingCart } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { Business, PhoneNumber, PipelineRun } from "@cas/shared/browser";
import { DEMO_DAYS, INACTIVE_DAYS } from "@cas/shared/browser";
import {
  Alert, Badge, Button, EmptyState, FormField, Input, LinkButton, Modal, ModalContent, ModalFooter, Select, Stat, Table, TableSkeleton,
  TBody, TD, THead, TR,
} from "../components/ui";
import { usePageHeader } from "../layout/AppLayout";
import { api, formatDate, relativeTime } from "../lib/api";
import { businessStatus, numberPurpose } from "../lib/status";
import { RunSlideout } from "./business/PipelineTab";


function availability(n: PhoneNumber): { label: string; tone: "green" | "yellow" | "gray" | "blue" } {
  if (n.purpose === "public_demo") return { label: "Website demo line", tone: "blue" };
  if (!n.vapi_phone_number_id) return { label: "Not registered with Vapi", tone: "yellow" };
  if (!n.business_id) return { label: "Free", tone: "green" };
  if (n.purpose === "client") return { label: "In use (client)", tone: "gray" };
  if (n.expires_at && new Date(n.expires_at) < new Date()) return { label: "Reusable: demo expired", tone: "green" };
  const last = n.last_called_at ?? n.assigned_at ?? n.created_at;
  if (Date.now() - new Date(last).getTime() > INACTIVE_DAYS * 86400_000) return { label: `Reusable: ${INACTIVE_DAYS}+ days quiet`, tone: "green" };
  return { label: "In use (demo)", tone: "gray" };
}

export function NumbersPage() {
  const qc = useQueryClient();
  const numbers = useQuery({ queryKey: ["numbers"], queryFn: () => api<PhoneNumber[]>("/phone-numbers") });
  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => api<Business[]>("/businesses") });
  const accountRuns = useQuery({ queryKey: ["account-runs"], queryFn: () => api<PipelineRun[]>("/pipeline/account-runs") });
  const [adding, setAdding] = useState(false);
  const [buying, setBuying] = useState(false);
  const [assigning, setAssigning] = useState<PhoneNumber | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);

  const sync = useMutation({
    mutationFn: () => api<PipelineRun>("/phone-numbers/sync", { body: {} }),
    onSuccess: (run) => { qc.invalidateQueries({ queryKey: ["account-runs"] }); setOpenRun(run.id); },
  });
  const release = useMutation({
    mutationFn: (n: PhoneNumber) => api(`/phone-numbers/${encodeURIComponent(n.number)}/assign`, { body: { business_id: null } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["numbers"] }),
  });

  const remove = useMutation({
    mutationFn: (n: PhoneNumber) => api(`/phone-numbers/${encodeURIComponent(n.number)}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["numbers"] }),
  });

  usePageHeader({
    title: "Phone numbers",
    subtitle: "Which business each number answers for, and which are free to reuse",
    actions: (
      <>
        <Button variant="outline" icon={<RefreshCw className="h-4 w-4" />} isLoading={sync.isPending} onClick={() => sync.mutate()}>Sync from Twilio</Button>
        <Button variant="outline" icon={<ShoppingCart className="h-4 w-4" />} onClick={() => setBuying(true)}>Buy UK number</Button>
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add number</Button>
      </>
    ),
  }, [sync.isPending]);

  const list = numbers.data ?? [];
  const free = list.filter((n) => availability(n).tone === "green").length;
  const lastSync = accountRuns.data?.[0];

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {sync.error && <Alert tone="red">{(sync.error as Error).message}</Alert>}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Numbers" value={list.length} />
        <Stat label="Free or reusable" value={free} hint={`Unused, expired, or demo quiet ${INACTIVE_DAYS}+ days`} />
        <Stat label="Client numbers" value={list.filter((n) => n.purpose === "client" && n.business_id).length} />
        <Stat label="Last Twilio sync" value={<span className="text-base">{relativeTime(lastSync?.created_at)}</span>}
          hint={lastSync && <button className="text-primary-600 hover:text-primary-900" onClick={() => setOpenRun(lastSync.id)}>View run</button>} />
      </div>

      {numbers.isLoading ? <TableSkeleton /> : list.length === 0 ? (
        <EmptyState icon={<Phone className="h-12 w-12" />} title="No numbers yet"
          description="Buy UK numbers on Twilio (or with Buy UK number), then Sync from Twilio to add them to the pool." />
      ) : (
        <Table>
          <THead columns={["Number", "Business", "Purpose", "Availability", "Last called", "Calls", "Expires", { label: "Actions", align: "right" }]} />
          <TBody>
            {list.map((n) => {
              const purpose = numberPurpose(n.purpose);
              const avail = availability(n);
              const status = n.business_status ? businessStatus(n.business_status) : null;
              return (
                <TR key={n.number}>
                  <TD>
                    <div className="flex flex-col">
                      <span className="font-mono text-sm text-gray-900">{n.number}</span>
                      {n.label && <span className="text-xs text-gray-500">{n.label}</span>}
                    </div>
                  </TD>
                  <TD>
                    {n.business_id ? (
                      <div className="flex items-center gap-2">
                        <Link to={`/businesses/${n.business_id}`} className="text-sm font-medium text-primary-600 hover:text-primary-900">{n.business_name}</Link>
                        {status && <Badge tone={status.tone}>{status.label}</Badge>}
                      </div>
                    ) : <span className="text-gray-400">Unassigned</span>}
                  </TD>
                  <TD><Badge tone={purpose.tone}>{purpose.label}</Badge></TD>
                  <TD><Badge tone={avail.tone}>{avail.label}</Badge></TD>
                  <TD title={formatDate(n.last_called_at)}>{n.last_called_at ? relativeTime(n.last_called_at) : "Never"}</TD>
                  <TD>{n.call_count}</TD>
                  <TD>{n.expires_at ? new Date(n.expires_at).toLocaleDateString("en-GB") : "—"}</TD>
                  <TD right>
                    <LinkButton onClick={() => setAssigning(n)}>{n.business_id ? "Reassign" : "Assign"}</LinkButton>
                    {n.business_id && n.purpose !== "public_demo" && (
                      <LinkButton tone="red" disabled={release.isPending} onClick={() => release.mutate(n)}>Release</LinkButton>
                    )}
                    {!n.twilio_sid && (
                      <LinkButton tone="red" disabled={remove.isPending}
                        onClick={() => { if (window.confirm(`Remove ${n.number} from the pool? It isn't a Twilio number, so nothing is cancelled on Twilio. Call history stays with the business.`)) remove.mutate(n); }}>
                        Remove
                      </LinkButton>
                    )}
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}

      <p className="text-xs text-gray-500">
        Releasing or reassigning a number keeps the business's calls, leads and history. To remove caller data, use Delete caller data on the business.
      </p>

      <AddNumberModal open={adding} onClose={() => setAdding(false)} />
      <BuyNumberModal open={buying} onClose={() => setBuying(false)} />
      <AssignModal number={assigning} businesses={businesses.data ?? []} onClose={() => setAssigning(null)} />
      <RunSlideout runId={openRun} onClose={() => setOpenRun(null)} />
    </div>
  );
}

function AddNumberModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ number: "", purpose: "demo", vapi_phone_number_id: "", label: "" });
  const add = useMutation({
    mutationFn: () => api("/phone-numbers", { body: { ...form, vapi_phone_number_id: form.vapi_phone_number_id || undefined, label: form.label || undefined } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["numbers"] }); onClose(); },
  });
  return (
    <Modal open={open} onClose={onClose} title="Add a number manually">
      <form onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <ModalContent>
          {add.error && <Alert tone="red">{(add.error as Error).message}</Alert>}
          <Alert>Numbers bought on Twilio are added automatically by Sync from Twilio. Use this for numbers set up elsewhere.</Alert>
          <FormField label="Number (E.164)" htmlFor="num" required><Input id="num" value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} placeholder="+442071234567" required /></FormField>
          <FormField label="Purpose" htmlFor="purpose">
            <Select id="purpose" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })}>
              <option value="demo">Demo pool</option><option value="client">Client</option><option value="public_demo">Public demo line</option>
            </Select>
          </FormField>
          <FormField label="Vapi phone number ID" htmlFor="vapi" hint="Only if it's already imported into Vapi."><Input id="vapi" value={form.vapi_phone_number_id} onChange={(e) => setForm({ ...form, vapi_phone_number_id: e.target.value })} /></FormField>
          <FormField label="Label" htmlFor="label"><Input id="label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></FormField>
        </ModalContent>
        <ModalFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" isLoading={add.isPending}>Add number</Button></ModalFooter>
      </form>
    </Modal>
  );
}

function BuyNumberModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [areaCode, setAreaCode] = useState("");
  const buy = useMutation({
    mutationFn: () => api<{ number: string }>("/phone-numbers/buy", { body: { areaCode, confirm: true } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["numbers"] }),
  });
  return (
    <Modal open={open} onClose={() => { buy.reset(); onClose(); }} title="Buy a UK number on Twilio">
      <ModalContent>
        {buy.error && <Alert tone="red">{(buy.error as Error).message}</Alert>}
        {buy.data ? (
          <Alert tone="green" title="Number bought">{buy.data.number} is in the pool. Next: click Sync from Twilio to register it with Vapi, then assign it to a business.</Alert>
        ) : (
          <>
            <Alert tone="yellow" title="This charges your Twilio account">
              Twilio bills a monthly fee per number. It uses your approved UK regulatory bundle (TWILIO_BUNDLE_SID and TWILIO_ADDRESS_SID).
            </Alert>
            <FormField label="Area code (optional)" htmlFor="area" hint="20 for London (020). Leave blank for any UK local number.">
              <Input id="area" value={areaCode} onChange={(e) => setAreaCode(e.target.value)} placeholder="20" />
            </FormField>
          </>
        )}
      </ModalContent>
      <ModalFooter>
        <Button variant="outline" onClick={() => { buy.reset(); onClose(); }}>{buy.data ? "Close" : "Cancel"}</Button>
        {!buy.data && <Button isLoading={buy.isPending} onClick={() => buy.mutate()}>Confirm purchase</Button>}
      </ModalFooter>
    </Modal>
  );
}

function AssignModal({ number, businesses, onClose }: { number: PhoneNumber | null; businesses: Business[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [businessId, setBusinessId] = useState("");
  const [days, setDays] = useState(String(DEMO_DAYS));
  const [purpose, setPurpose] = useState<"" | "client" | "demo" | "public_demo">("");
  const target = businesses.find((b) => b.id === businessId);
  // Default from the business: demos get a demo line, everyone else a client line.
  const effectivePurpose = purpose || (target?.status === "demo" ? "demo" : "client");
  const assign = useMutation({
    mutationFn: () =>
      api(`/phone-numbers/${encodeURIComponent(number!.number)}/assign`, {
        body: {
          business_id: businessId,
          purpose: effectivePurpose,
          expires_at: effectivePurpose === "demo" ? new Date(Date.now() + Number(days) * 86400_000).toISOString() : null,
        },
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["numbers"] }); onClose(); },
  });
  return (
    <Modal open={!!number} onClose={onClose} title={`Assign ${number?.number ?? ""}`}>
      <form onSubmit={(e) => { e.preventDefault(); assign.mutate(); }}>
        <ModalContent>
          {assign.error && <Alert tone="red">{(assign.error as Error).message}</Alert>}
          {number?.business_name && <Alert tone="yellow">Currently assigned to {number.business_name}. Their history stays with them.</Alert>}
          <FormField label="Business" htmlFor="biz" required>
            <Select id="biz" value={businessId} onChange={(e) => setBusinessId(e.target.value)} required>
              <option value="">Choose a business…</option>
              {businesses.map((b) => <option key={b.id} value={b.id}>{b.name}{b.branch_name ? ` (${b.branch_name})` : ""}</option>)}
            </Select>
          </FormField>
          <FormField label="Use" htmlFor="purpose"
            hint={`Demo lines can be reclaimed after they expire or go quiet for ${INACTIVE_DAYS} days. Client and website demo lines are never reassigned automatically.`}>
            <Select id="purpose" value={effectivePurpose} onChange={(e) => setPurpose(e.target.value as typeof purpose)}>
              <option value="demo">Prospect demo (expires)</option>
              <option value="client">Client line</option>
              <option value="public_demo">Website demo line (permanent)</option>
            </Select>
          </FormField>
          {effectivePurpose === "demo" && (
            <FormField label="Demo length (days)" htmlFor="days" hint="From today. The demo, this number and the client dashboard link all end on the same date."><Input id="days" type="number" min={1} max={60} value={days} onChange={(e) => setDays(e.target.value)} /></FormField>
          )}
        </ModalContent>
        <ModalFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" isLoading={assign.isPending}>Assign</Button></ModalFooter>
      </form>
    </Modal>
  );
}
