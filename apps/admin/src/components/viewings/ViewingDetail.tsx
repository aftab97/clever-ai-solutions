// Everything about one viewing: when, the property, the person, and the call it was booked on.
import type { ReactNode } from "react";
import type { CalendarViewing } from "@cas/shared/browser";
import { Badge } from "../ui";
import { formatDate } from "../../lib/format";
import { bedroomsText, KIND_STYLE, priceText, propertyStatusText, viewingKind, viewingStatus } from "./viewingStyle";

type Row = { label: string; value: ReactNode; wide?: boolean };

function Section({ title, rows, children }: { title: string; rows?: Row[]; children?: ReactNode }) {
  const shown = (rows ?? []).filter((r) => r.value !== null && r.value !== undefined && r.value !== "");
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
      {shown.length > 0 && (
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border border-gray-200 p-4 sm:grid-cols-2">
          {shown.map((r) => (
            <div key={r.label} className={r.wide ? "sm:col-span-2" : undefined}>
              <dt className="text-xs text-gray-500">{r.label}</dt>
              <dd className="mt-0.5 text-sm text-gray-900 [overflow-wrap:anywhere]">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </section>
  );
}

const masked = (s: string) => s.includes("•");

export function whenText(v: CalendarViewing, slotMinutes: number): string {
  const start = new Date(v.slotStart);
  const end = new Date(start.getTime() + slotMinutes * 60_000);
  const day = start.toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const t = (d: Date) => d.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
  return `${day}, ${t(start)} to ${t(end)}`;
}

export function ViewingDetail({ viewing: v, slotMinutes, call, actions }: {
  viewing: CalendarViewing; slotMinutes: number; call: ReactNode; actions?: ReactNode;
}) {
  const st = viewingStatus(v.status);
  const kind = KIND_STYLE[viewingKind(v)];
  const p = v.property;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-base font-medium text-gray-900">{whenText(v, slotMinutes)}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={st.tone}>{st.label}</Badge>
            <span className="inline-flex items-center gap-1.5 text-xs text-gray-600"><span className={`h-2.5 w-2.5 rounded-full ${kind.dot}`} />{p.listingType === "sale" ? "Sales viewing" : "Lettings viewing"}</span>
          </div>
        </div>
        {actions}
      </div>

      <Section title="Property" rows={[
        { label: "Address", value: p.address, wide: true },
        { label: p.listingType === "sale" ? "Asking price" : "Rent", value: priceText(p) },
        { label: "Bedrooms", value: bedroomsText(p.bedrooms) },
        { label: "Listing", value: [p.listingType === "sale" ? "For sale" : p.listingType === "rent" ? "To let" : null, propertyStatusText(p.status)].filter(Boolean).join(", ") },
        { label: "Furnishing", value: p.furnished },
        { label: "Area", value: p.area },
        { label: "Reference", value: p.ref },
        { label: "Features", value: p.features, wide: true },
      ]} />

      <Section title="Who's viewing" rows={[
        { label: "Name", value: v.name },
        { label: "Mobile", value: masked(v.mobile) ? <span className="font-mono">{v.mobile}</span> : <a className="font-mono text-primary-600 hover:underline" href={`tel:${v.mobile.replace(/\s/g, "")}`}>{v.mobile}</a> },
        { label: "Email", value: v.email ? (masked(v.email) ? v.email : <a className="text-primary-600 hover:underline" href={`mailto:${v.email}`}>{v.email}</a>) : "Not given" },
        { label: "Email checked", value: v.email ? "Spelled back and confirmed on the call" : null },
        { label: "Notes", value: v.notes, wide: true },
        { label: "Booked", value: formatDate(v.bookedAt) },
      ]} />

      <Section title="Booked during this call">
        {v.call ? call : <p className="rounded-lg border border-dashed border-gray-200 px-4 py-5 text-sm text-gray-500">Added manually, not booked on a call.</p>}
      </Section>
    </div>
  );
}
