// Admin sections for the letting_agent vertical.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Home, Plus, Wrench } from "lucide-react";
import { useState } from "react";
import type { Business, MaintenanceTicket, Property, PropertyInput, Viewing } from "@cas/shared/browser";
import {
  Alert, Badge, Button, EmptyState, FormField, Input, LinkButton, Modal, ModalContent, ModalFooter, Select, Table, TableSkeleton, TBody, TD,
  THead, TR,
} from "../../components/ui";
import { api, formatDate, formatDay, gbp } from "../../lib/api";
import { propertyStatus, urgency } from "../../lib/status";

export function ListingsTab({ business }: { business: Business }) {
  const qc = useQueryClient();
  const props = useQuery({ queryKey: ["properties", business.id], queryFn: () => api<Property[]>(`/businesses/${business.id}/lettings/properties`) });
  const [editing, setEditing] = useState<Partial<PropertyInput> | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/businesses/${business.id}/lettings/properties/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["properties", business.id] }),
  });
  const rows = props.data ?? [];
  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <p className="text-sm text-gray-500">{rows.filter((p) => p.status === "available").length} available · the agent searches these live during calls.</p>
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing({ status: "available", furnished: "unfurnished" })}>Add listing</Button>
      </div>
      {props.isLoading ? <TableSkeleton /> : rows.length === 0 ? (
        <EmptyState icon={<Home className="h-12 w-12" />} title="No listings" description="Crawl the website and apply extracted listings from Review, or add one." />
      ) : (
        <Table>
          <THead columns={["Property", "Beds", "Rent", "Available", "Status", "Details", { label: "Actions", align: "right" }]} />
          <TBody>
            {rows.map((p) => {
              const s = propertyStatus(p.status);
              return (
                <TR key={p.id}>
                  <TD>
                    <div className="flex flex-col">
                      <span className="text-sm font-medium text-gray-900">{p.address}</span>
                      <span className="text-xs text-gray-500">{p.ref} · {p.area}{p.source_url && " · from website"}</span>
                    </div>
                  </TD>
                  <TD>{p.bedrooms === 0 ? "Studio" : p.bedrooms}</TD>
                  <TD className="whitespace-nowrap">{gbp(p.rent_pcm)} pcm</TD>
                  <TD>{p.available_from ? formatDay(p.available_from) : "Now"}</TD>
                  <TD><Badge tone={s.tone}>{s.label}</Badge></TD>
                  <TD className="max-w-xs text-xs">{[p.furnished, p.pets_policy, p.epc && `EPC ${p.epc}`, p.council_tax_band && `Band ${p.council_tax_band}`].filter(Boolean).join(" · ")}</TD>
                  <TD right>
                    <LinkButton onClick={() => setEditing(p)}>Edit</LinkButton>
                    <LinkButton tone="red" onClick={() => remove.mutate(p.id)}>Delete</LinkButton>
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
      <PropertyModal business={business} value={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function PropertyModal({ business, value, onClose }: { business: Business; value: Partial<PropertyInput> | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Partial<PropertyInput>>({});
  const [lastValue, setLastValue] = useState<unknown>(null);
  if (value !== lastValue) { setLastValue(value); setForm(value ?? {}); }
  const set = (k: keyof PropertyInput, v: unknown) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => api(`/businesses/${business.id}/lettings/properties`, {
      method: "PUT",
      body: {
        ref: form.ref, address: form.address, area: form.area, postcode: form.postcode ?? null, bedrooms: Number(form.bedrooms), rent_pcm: Number(form.rent_pcm),
        furnished: form.furnished ?? null, available_from: form.available_from || null, pets_policy: form.pets_policy || null,
        council_tax_band: form.council_tax_band || null, epc: form.epc || null, features: form.features || null, status: form.status ?? "available",
      },
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["properties", business.id] }); qc.invalidateQueries({ queryKey: ["checklist", business.id] }); onClose(); },
  });
  const field = (k: keyof PropertyInput, label: string, props: Record<string, unknown> = {}) => (
    <FormField label={label} htmlFor={`p-${k}`}><Input id={`p-${k}`} value={(form[k] as string | number | undefined) ?? ""} onChange={(e) => set(k, e.target.value)} {...props} /></FormField>
  );
  return (
    <Modal open={!!value} onClose={onClose} title={value?.ref ? `Edit ${value.ref}` : "Add listing"} size="lg">
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <ModalContent>
          {save.error && <Alert tone="red">{(save.error as Error).message}</Alert>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {field("ref", "Reference", { required: true, disabled: !!value?.ref })}
            {field("address", "Address", { required: true })}
            {field("area", "Area", { required: true })}
            {field("postcode", "Postcode")}
            {field("bedrooms", "Bedrooms (0 = studio)", { type: "number", min: 0, required: true })}
            {field("rent_pcm", "Rent per month (£)", { type: "number", min: 1, required: true })}
            <FormField label="Furnished" htmlFor="p-furn">
              <Select id="p-furn" value={form.furnished ?? ""} onChange={(e) => set("furnished", e.target.value || null)}>
                <option value="">Not stated</option><option value="furnished">Furnished</option><option value="part-furnished">Part-furnished</option><option value="unfurnished">Unfurnished</option>
              </Select>
            </FormField>
            {field("available_from", "Available from", { type: "date" })}
            {field("pets_policy", "Pets policy")}
            {field("council_tax_band", "Council tax band")}
            {field("epc", "EPC rating")}
            <FormField label="Status" htmlFor="p-status">
              <Select id="p-status" value={form.status ?? "available"} onChange={(e) => set("status", e.target.value)}>
                <option value="available">Available</option><option value="let_agreed">Let agreed</option><option value="withdrawn">Withdrawn</option>
              </Select>
            </FormField>
          </div>
          {field("features", "Key features")}
        </ModalContent>
        <ModalFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" isLoading={save.isPending}>Save listing</Button></ModalFooter>
      </form>
    </Modal>
  );
}

export function ViewingsTab({ business }: { business: Business }) {
  const q = useQuery({ queryKey: ["viewings", business.id], queryFn: () => api<Viewing[]>(`/businesses/${business.id}/lettings/viewings`) });
  const rows = q.data ?? [];
  if (q.isLoading) return <TableSkeleton />;
  if (!rows.length) return <EmptyState icon={<CalendarDays className="h-12 w-12" />} title="No viewings yet" description="Viewings booked by the agent appear here." />;
  return (
    <Table>
      <THead columns={["When", "Property", "Applicant", "Notes", "Booked"]} />
      <TBody>
        {rows.map((v) => (
          <TR key={v.id}>
            <TD className="whitespace-nowrap text-gray-900 font-medium">{formatDate(v.slot_start)}</TD>
            <TD><div className="flex flex-col"><span className="text-gray-900">{v.property_address}</span><span className="text-xs">{v.property_ref}</span></div></TD>
            <TD><div className="flex flex-col"><span className="text-gray-900">{v.full_name}</span><span className="text-xs font-mono">{v.mobile}</span>{v.email && <span className="text-xs">{v.email}</span>}</div></TD>
            <TD className="max-w-xs">{v.notes ?? "—"}</TD>
            <TD>{formatDate(v.created_at)}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

export function MaintenanceTab({ business }: { business: Business }) {
  const q = useQuery({ queryKey: ["tickets", business.id], queryFn: () => api<MaintenanceTicket[]>(`/businesses/${business.id}/lettings/tickets`) });
  const rows = q.data ?? [];
  if (q.isLoading) return <TableSkeleton />;
  if (!rows.length) return <EmptyState icon={<Wrench className="h-12 w-12" />} title="No repair requests" description="Repairs logged by tenants on calls appear here, with emergencies escalated automatically." />;
  return (
    <Table>
      <THead columns={["Ref", "Urgency", "Issue", "Property", "Tenant", "Escalated", "Logged"]} />
      <TBody>
        {rows.map((t) => {
          const u = urgency(t.urgency);
          return (
            <TR key={t.id}>
              <TD className="font-mono text-xs text-gray-900">{t.ref}</TD>
              <TD><Badge tone={u.tone}>{u.label}</Badge>{t.vulnerable_occupants && <Badge tone="purple" className="ml-1">Vulnerable</Badge>}</TD>
              <TD className="max-w-sm"><div className="flex flex-col"><span className="text-gray-900">{t.description}</span><span className="text-xs">{t.category.replace(/_/g, " ")}{t.access_notes && ` · ${t.access_notes}`}</span></div></TD>
              <TD>{t.property_address}</TD>
              <TD><div className="flex flex-col"><span className="text-gray-900">{t.tenant_name}</span><span className="text-xs font-mono">{t.mobile}</span></div></TD>
              <TD>{t.escalated_at ? formatDate(t.escalated_at) : "—"}</TD>
              <TD>{formatDate(t.created_at)}</TD>
            </TR>
          );
        })}
      </TBody>
    </Table>
  );
}
