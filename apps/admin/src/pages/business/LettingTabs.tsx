// Admin sections for the letting_agent vertical.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Home, Plus, Wrench } from "lucide-react";
import { useState } from "react";
import { londonToUtc, type Business, type MaintenanceTicket, type Property, type PropertyInput, type Viewing } from "@cas/shared/browser";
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
  const [type, setType] = useState<"all" | "rent" | "sale">("all");
  const remove = useMutation({
    mutationFn: (id: string) => api(`/businesses/${business.id}/lettings/properties/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["properties", business.id] }),
  });
  const all = props.data ?? [];
  const rows = type === "all" ? all : all.filter((p) => (p.listing_type ?? "rent") === type);
  const count = (t: "rent" | "sale") => all.filter((p) => (p.listing_type ?? "rent") === t && p.status === "available").length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div className="flex items-center gap-3">
          <Select aria-label="Listing type" value={type} onChange={(e) => setType(e.target.value as typeof type)} className="w-40">
            <option value="all">All listings</option><option value="rent">To let</option><option value="sale">For sale</option>
          </Select>
          <p className="text-sm text-gray-500">{count("rent")} to let and {count("sale")} for sale available · the agent searches these live during calls.</p>
        </div>
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing({ listing_type: type === "sale" ? "sale" : "rent", status: "available", furnished: type === "sale" ? null : "unfurnished" })}>Add listing</Button>
      </div>
      {props.isLoading ? <TableSkeleton /> : rows.length === 0 ? (
        <EmptyState icon={<Home className="h-12 w-12" />} title="No listings" description="Crawl the website and apply extracted listings from Review, or add one." />
      ) : (
        <Table>
          <THead columns={["Property", "Type", "Beds", "Price", "Available", "Status", "Details", { label: "Actions", align: "right" }]} />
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
                  <TD><Badge tone={p.listing_type === "sale" ? "purple" : "blue"}>{p.listing_type === "sale" ? "For sale" : "To let"}</Badge></TD>
                  <TD>{p.bedrooms === 0 ? "Studio" : p.bedrooms}</TD>
                  <TD className="whitespace-nowrap">{p.listing_type === "sale"
                    ? <>{p.price_qualifier && <span className="text-xs text-gray-500">{p.price_qualifier} </span>}{p.price != null ? gbp(p.price) : "—"}</>
                    : <>{p.rent_pcm != null ? gbp(p.rent_pcm) : "—"} pcm</>}</TD>
                  <TD>{p.listing_type === "sale" ? "—" : p.available_from ? formatDay(p.available_from) : "Now"}</TD>
                  <TD><Badge tone={s.tone}>{s.label}</Badge></TD>
                  <TD className="max-w-xs text-xs">{(p.listing_type === "sale"
                    ? [p.tenure, p.epc && `EPC ${p.epc}`, p.council_tax_band && `Band ${p.council_tax_band}`]
                    : [p.furnished, p.pets_policy, p.epc && `EPC ${p.epc}`, p.council_tax_band && `Band ${p.council_tax_band}`]).filter(Boolean).join(" · ")}</TD>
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
  const sale = form.listing_type === "sale";
  const save = useMutation({
    mutationFn: () => api(`/businesses/${business.id}/lettings/properties`, {
      method: "PUT",
      body: {
        ref: form.ref, address: form.address, area: form.area, postcode: form.postcode ?? null, bedrooms: Number(form.bedrooms),
        listing_type: sale ? "sale" : "rent",
        rent_pcm: sale ? null : Number(form.rent_pcm),
        price: sale ? Number(form.price) : null, price_qualifier: sale ? form.price_qualifier || null : null, tenure: sale ? form.tenure || null : null,
        furnished: sale ? null : form.furnished ?? null, available_from: form.available_from || null, pets_policy: form.pets_policy || null,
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
            <FormField label="Listing type" htmlFor="p-type">
              <Select id="p-type" value={form.listing_type ?? "rent"} disabled={!!value?.ref}
                onChange={(e) => { set("listing_type", e.target.value); set("status", "available"); }}>
                <option value="rent">To let</option><option value="sale">For sale</option>
              </Select>
            </FormField>
            {field("ref", "Reference", { required: true, disabled: !!value?.ref })}
            {field("address", "Address", { required: true })}
            {field("area", "Area", { required: true })}
            {field("postcode", "Postcode")}
            {field("bedrooms", "Bedrooms (0 = studio)", { type: "number", min: 0, required: true })}
            {sale ? (
              <>
                {field("price", "Asking price (£)", { type: "number", min: 1000, required: true })}
                {field("price_qualifier", "Price qualifier (e.g. Offers over)")}
                {field("tenure", "Tenure (e.g. Leasehold)")}
              </>
            ) : (
              <>
                {field("rent_pcm", "Rent per month (£)", { type: "number", min: 1, required: true })}
                <FormField label="Furnished" htmlFor="p-furn">
                  <Select id="p-furn" value={form.furnished ?? ""} onChange={(e) => set("furnished", e.target.value || null)}>
                    <option value="">Not stated</option><option value="furnished">Furnished</option><option value="part-furnished">Part-furnished</option><option value="unfurnished">Unfurnished</option>
                  </Select>
                </FormField>
                {field("available_from", "Available from", { type: "date" })}
                {field("pets_policy", "Pets policy")}
              </>
            )}
            {field("council_tax_band", "Council tax band")}
            {field("epc", "EPC rating")}
            <FormField label="Status" htmlFor="p-status">
              <Select id="p-status" value={form.status ?? "available"} onChange={(e) => set("status", e.target.value)}>
                <option value="available">Available</option>
                {sale
                  ? <><option value="under_offer">Under offer</option><option value="sold_stc">Sold STC</option></>
                  : <option value="let_agreed">Let agreed</option>}
                <option value="withdrawn">Withdrawn</option>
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

const VIEWING_STATUS: Record<string, { label: string; tone: "blue" | "gray" | "green" | "red" }> = {
  booked: { label: "Booked", tone: "blue" },
  completed: { label: "Done", tone: "green" },
  cancelled: { label: "Cancelled", tone: "gray" },
  no_show: { label: "No-show", tone: "red" },
};

/** "2026-12-18T10:00:00Z" → { date: "2026-12-18", time: "10:00" } in London time. */
function londonParts(iso: string): { date: string; time: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export function ViewingsTab({ business }: { business: Business }) {
  const q = useQuery({ queryKey: ["viewings", business.id], queryFn: () => api<Viewing[]>(`/businesses/${business.id}/lettings/viewings`) });
  const [editing, setEditing] = useState<Viewing | null>(null);
  const rows = q.data ?? [];
  if (q.isLoading) return <TableSkeleton />;
  if (!rows.length) return <EmptyState icon={<CalendarDays className="h-12 w-12" />} title="No viewings yet" description="Viewings booked by the agent appear here." />;
  return (
    <>
      <Table>
        <THead columns={["When", "Property", "Applicant", "Status", "Notes", "Booked", { label: "", align: "right" }]} />
        <TBody>
          {rows.map((v) => {
            const st = VIEWING_STATUS[v.status] ?? { label: v.status, tone: "gray" as const };
            return (
              <TR key={v.id}>
                <TD className={`whitespace-nowrap font-medium ${v.status === "cancelled" ? "text-gray-400 line-through" : "text-gray-900"}`}>{formatDate(v.slot_start)}</TD>
                <TD><div className="flex flex-col"><span className="text-gray-900">{v.property_address}</span><span className="text-xs">{v.property_ref}</span></div></TD>
                <TD><div className="flex flex-col"><span className="text-gray-900">{v.full_name}</span><span className="text-xs font-mono">{v.mobile}</span>{v.email && <span className="text-xs">{v.email}</span>}</div></TD>
                <TD><Badge tone={st.tone}>{st.label}</Badge></TD>
                <TD className="max-w-xs">{v.notes ?? "—"}</TD>
                <TD>{formatDate(v.created_at)}</TD>
                <TD right><LinkButton onClick={() => setEditing(v)}>Edit</LinkButton></TD>
              </TR>
            );
          })}
        </TBody>
      </Table>
      <ViewingModal business={business} viewing={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function ViewingModal({ business, viewing, onClose }: { business: Business; viewing: Viewing | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ date: "", time: "", full_name: "", mobile: "", email: "", notes: "", status: "booked" });
  const [last, setLast] = useState<Viewing | null>(null);
  if (viewing !== last) {
    setLast(viewing);
    if (viewing) {
      const { date, time } = londonParts(viewing.slot_start);
      setForm({ date, time, full_name: viewing.full_name, mobile: viewing.mobile, email: viewing.email ?? "", notes: viewing.notes ?? "", status: viewing.status });
    }
  }
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => api(`/businesses/${business.id}/lettings/viewings/${viewing!.id}`, {
      method: "PATCH",
      body: {
        slot_start: londonToUtc(form.date, form.time).toISOString(),
        full_name: form.full_name, mobile: form.mobile, email: form.email, notes: form.notes, status: form.status,
      },
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["viewings", business.id] }); onClose(); },
  });
  return (
    <Modal open={!!viewing} onClose={onClose} title={`Edit viewing${viewing?.property_ref ? `: ${viewing.property_ref}` : ""}`} size="lg">
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <ModalContent>
          {save.error && <Alert tone="red">{(save.error as Error).message}</Alert>}
          <p className="text-sm text-gray-600 mb-4">{viewing?.property_address}. Changes here don't message the applicant: let them know if you move the time.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Date" htmlFor="v-date" required><Input id="v-date" type="date" value={form.date} onChange={(e) => set("date", e.target.value)} required /></FormField>
            <FormField label="Time (UK)" htmlFor="v-time" required><Input id="v-time" type="time" step={900} value={form.time} onChange={(e) => set("time", e.target.value)} required /></FormField>
            <FormField label="Name" htmlFor="v-name" required><Input id="v-name" value={form.full_name} onChange={(e) => set("full_name", e.target.value)} required /></FormField>
            <FormField label="Mobile" htmlFor="v-mobile" required><Input id="v-mobile" value={form.mobile} onChange={(e) => set("mobile", e.target.value)} required /></FormField>
            <FormField label="Email" htmlFor="v-email"><Input id="v-email" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} /></FormField>
            <FormField label="Status" htmlFor="v-status">
              <Select id="v-status" value={form.status} onChange={(e) => set("status", e.target.value)}>
                <option value="booked">Booked</option><option value="completed">Done</option><option value="cancelled">Cancelled (frees the slot)</option><option value="no_show">No-show</option>
              </Select>
            </FormField>
          </div>
          <FormField label="Notes" htmlFor="v-notes"><Input id="v-notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} /></FormField>
        </ModalContent>
        <ModalFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" isLoading={save.isPending}>Save viewing</Button></ModalFooter>
      </form>
    </Modal>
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
