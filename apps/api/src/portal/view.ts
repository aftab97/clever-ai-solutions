// Maps admin records to the narrower, masked shapes the read-only client portal gets. Pure functions:
// the only place deciding what a portal viewer can see, so it's easy to audit and test.
import {
  maskPhone, shortName, type Business, type CallRecord, type ChecklistStatus, type KbDocument, type Lead, type MaintenanceTicket,
  type Message, type PortalActivity, type PortalArticle, type PortalChecklistItem, type PortalListing, type PortalProfile,
  type PortalRepair, type PortalStats, type PortalViewing, type Property, type ViewingSchedule, type Viewing,
} from "@cas/shared";

export function toProfile(b: Business): PortalProfile {
  const s = b.settings as { viewing_schedule?: ViewingSchedule; viewing_capacity?: number };
  return {
    name: b.name,
    branch_name: b.branch_name,
    description: b.description,
    address: b.address,
    website: b.website,
    phone: b.phone,
    email: b.email,
    areas: b.areas,
    office_hours: b.office_hours,
    viewing_schedule: s.viewing_schedule ?? {},
    viewing_capacity: Number(s.viewing_capacity ?? 2),
  };
}

export function toActivity(
  a: { calls: CallRecord[]; leads: Lead[]; messages: Message[] },
  outOfHours: (at: Date) => boolean,
): PortalActivity {
  return {
    calls: a.calls
      .filter((c) => !c.ended_reason?.startsWith("limit:"))
      .map((c) => {
        const at = c.started_at ?? c.created_at;
        return {
          id: c.id,
          startedAt: at,
          durationSeconds: c.duration_seconds,
          caller: maskPhone(c.customer_number),
          endedReason: c.ended_reason,
          summary: c.summary,
          transcript: c.transcript,
          outOfHours: outOfHours(new Date(at)),
        };
      }),
    leads: a.leads.map((l) => ({ id: l.id, kind: l.kind, name: shortName(l.full_name), mobile: maskPhone(l.mobile), summary: l.summary, createdAt: l.created_at })),
    messages: a.messages.map((m) => ({
      id: m.id, forTeam: m.for_team, name: shortName(m.caller_name), mobile: maskPhone(m.mobile), message: m.message, priority: m.priority, createdAt: m.created_at,
    })),
  };
}

export function toStats(a: PortalActivity, viewings: number, repairs: number): PortalStats {
  return {
    calls: a.calls.length,
    viewings,
    repairs,
    leads: a.leads.length,
    outOfHoursCalls: a.calls.filter((c) => c.outOfHours).length,
  };
}

export const toListing = (p: Property): PortalListing => ({
  ref: p.ref, address: p.address, area: p.area, bedrooms: p.bedrooms, listingType: p.listing_type, rentPcm: p.rent_pcm,
  price: p.price, priceQualifier: p.price_qualifier, furnished: p.furnished, availableFrom: p.available_from, status: p.status,
});

export const toViewing = (v: Viewing): PortalViewing => ({
  id: v.id, slotStart: v.slot_start, propertyRef: v.property_ref ?? null, propertyAddress: v.property_address ?? null,
  name: shortName(v.full_name), mobile: maskPhone(v.mobile), status: v.status,
});

export const toRepair = (t: MaintenanceTicket): PortalRepair => ({
  ref: t.ref, createdAt: t.created_at, propertyAddress: t.property_address, category: t.category, description: t.description,
  urgency: t.urgency, escalated: !!t.escalated_at, name: shortName(t.tenant_name), status: t.status,
});

export const toArticle = (d: KbDocument): PortalArticle => ({ id: d.id, title: d.title, topic: d.topic, content: d.content, updatedAt: d.updated_at });

/** Checklist in plain words: no extraction hints, no "approved documents" or pipeline wording. */
export function toChecklist(items: ChecklistStatus[]): PortalChecklistItem[] {
  return items.map((i) => {
    let detail: string;
    if (i.kind === "structured") detail = i.detail.replace(/^(\d+) available$/, (_, n) => `${n} available listing${n === "1" ? "" : "s"}`);
    else if (i.kind === "knowledge") {
      const n = Number(i.detail.match(/^(\d+)/)?.[1] ?? 0);
      detail = n ? `${n} article${n === 1 ? "" : "s"}` : "Not added yet";
    } else if (i.kind === "setting" && !i.complete && /demo uses/.test(i.detail)) detail = "Demo uses Monday to Friday, 9am to 5pm";
    else detail = i.complete ? "Added" : "Not added yet";
    return { key: i.key, label: i.label, complete: i.complete, detail };
  });
}
