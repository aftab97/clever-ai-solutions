import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Business, PhoneNumber, VerticalDefinition } from "@cas/shared/browser";
import {
  Alert, Badge, Button, Checkbox, EmptyState, FormField, Input, Modal, ModalContent, ModalFooter, Select, Table, TableSkeleton, TBody, TD, THead, TR,
} from "../components/ui";
import { usePageHeader } from "../layout/AppLayout";
import { api, relativeTime } from "../lib/api";
import { businessStatus } from "../lib/status";

export function BusinessesPage() {
  const navigate = useNavigate();
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => api<Business[]>("/businesses") });
  const numbers = useQuery({ queryKey: ["numbers"], queryFn: () => api<PhoneNumber[]>("/phone-numbers") });
  const verticals = useQuery({ queryKey: ["verticals"], queryFn: () => api<VerticalDefinition[]>("/verticals") });

  usePageHeader({
    title: "Businesses",
    subtitle: "Every business the AI receptionist answers for",
    actions: <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New business</Button>,
  }, []);

  const numbersByBusiness = useMemo(() => {
    const m = new Map<string, PhoneNumber[]>();
    for (const n of numbers.data ?? []) if (n.business_id) m.set(n.business_id, [...(m.get(n.business_id) ?? []), n]);
    return m;
  }, [numbers.data]);

  const rows = (businesses.data ?? []).filter((b) => `${b.name} ${b.slug} ${b.branch_name ?? ""}`.toLowerCase().includes(filter.toLowerCase()));
  const verticalLabel = (id: string) => verticals.data?.find((v) => v.id === id)?.label ?? id;

  return (
    <div className="p-4 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
          <input type="text" placeholder="Search businesses…" value={filter} onChange={(e) => setFilter(e.target.value)}
            aria-label="Search businesses"
            className="w-full h-9 pl-10 pr-4 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent" />
        </div>
      </div>

      {businesses.isLoading ? (
        <TableSkeleton />
      ) : businesses.error ? (
        <Alert tone="red">{(businesses.error as Error).message}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState icon={<Building2 className="h-12 w-12" />} title={filter ? "No matching businesses" : "No businesses yet"}
          description={filter ? "Try a different search." : "Create a business to set up its AI receptionist."}
          action={!filter && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New business</Button>} />
      ) : (
        <Table>
          <THead columns={["Business", "Vertical", "Status", "Phone numbers", "Last call", { label: "Created", align: "right" }]} />
          <TBody>
            {rows.map((b) => {
              const nums = numbersByBusiness.get(b.id) ?? [];
              const lastCall = nums.map((n) => n.last_called_at).filter(Boolean).sort().pop() ?? null;
              const status = businessStatus(b.status);
              return (
                <TR key={b.id} onClick={() => navigate(`/businesses/${b.id}`)}>
                  <TD>
                    <div className="flex flex-col">
                      <span className="text-sm font-medium text-gray-900">{b.name}</span>
                      <span className="text-xs text-gray-500">{b.branch_name ?? b.slug}</span>
                    </div>
                  </TD>
                  <TD>{verticalLabel(b.vertical)}</TD>
                  <TD>
                    <Badge tone={status.tone}>{status.label}</Badge>
                    {b.status === "demo" && b.demo_expires_at && (
                      <span className="ml-2 text-xs text-gray-500">until {new Date(b.demo_expires_at).toLocaleDateString("en-GB")}</span>
                    )}
                  </TD>
                  <TD className="font-mono text-xs">{nums.length ? nums.map((n) => n.number).join(", ") : <span className="font-sans text-gray-400">None</span>}</TD>
                  <TD>{relativeTime(lastCall)}</TD>
                  <TD right>{new Date(b.created_at).toLocaleDateString("en-GB")}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}

      <CreateBusinessModal open={creating} onClose={() => setCreating(false)} verticals={verticals.data ?? []}
        onCreated={(b) => navigate(`/businesses/${b.id}/pipeline`)} />
    </div>
  );
}

function CreateBusinessModal({ open, onClose, verticals, onCreated }: {
  open: boolean; onClose: () => void; verticals: VerticalDefinition[]; onCreated: (b: Business) => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: "", branch_name: "", website: "", vertical: "letting_agent", status: "demo", assign: true, crawl: true });
  const set = (k: keyof typeof form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  const create = useMutation({
    mutationFn: () =>
      api<Business>("/businesses", {
        body: {
          name: form.name, branch_name: form.branch_name || null, website: form.website || null, vertical: form.vertical,
          status: form.status, assign_number: form.assign, crawl_website: form.crawl && !!form.website,
        },
      }),
    onSuccess: (b) => {
      qc.invalidateQueries({ queryKey: ["businesses"] });
      qc.invalidateQueries({ queryKey: ["numbers"] });
      onClose();
      onCreated(b);
    },
  });

  const vertical = verticals.find((v) => v.id === form.vertical);

  return (
    <Modal open={open} onClose={onClose} title="New business" size="lg">
      <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <ModalContent>
          {create.error && <Alert tone="red">{(create.error as Error).message}</Alert>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Business name" htmlFor="name" required>
              <Input id="name" value={form.name} onChange={(e) => set("name", e.target.value)} required placeholder="Northgate Lettings" />
            </FormField>
            <FormField label="Branch" htmlFor="branch">
              <Input id="branch" value={form.branch_name} onChange={(e) => set("branch_name", e.target.value)} placeholder="Hackney" />
            </FormField>
            <FormField label="Vertical" htmlFor="vertical" required hint={vertical?.description}>
              <Select id="vertical" value={form.vertical} onChange={(e) => set("vertical", e.target.value)}>
                {verticals.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </Select>
            </FormField>
            <FormField label="Status" htmlFor="status" hint={form.status === "demo" ? "Demo runs for 14 days (number and portal link together), then the number can be reused." : undefined}>
              <Select id="status" value={form.status} onChange={(e) => set("status", e.target.value)}>
                <option value="demo">Demo (prospect)</option>
                <option value="active">Active (paying client)</option>
              </Select>
            </FormField>
          </div>
          <FormField label="Website" htmlFor="website" hint="Used to crawl their public pages into drafts for review.">
            <Input id="website" type="url" value={form.website} onChange={(e) => set("website", e.target.value)} placeholder="https://www.example.co.uk" />
          </FormField>
          <div className="space-y-3 pt-1">
            <Checkbox id="assign" checked={form.assign} onChange={(v) => set("assign", v)} label="Assign a phone number automatically"
              description="Syncs Twilio, registers numbers with Vapi and assigns an unused, expired or 7-day-inactive demo number." />
            <Checkbox id="crawl" checked={form.crawl} onChange={(v) => set("crawl", v)} label="Crawl the website now"
              description="Pages, profile details and listings land in review before anything goes live." />
          </div>
        </ModalContent>
        <ModalFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" isLoading={create.isPending}>Create business</Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
