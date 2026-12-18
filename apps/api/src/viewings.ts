// One mapping from a stored viewing to what the calendar shows. The admin gets it as is; the client portal
// gets it through `masked`, which hides caller contact details (see portal/view.ts for the portal's rules).
import type { lettings } from "@cas/db";
type ViewingDetail = lettings.ViewingDetail;
import { maskEmail, maskPhone, shortName, type AdminCalendarViewing, type CalendarViewing, type CallRecord } from "@cas/shared";

const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

function toCall(c: CallRecord | null, caller: (v: string | null) => string): CalendarViewing["call"] {
  if (!c) return null;
  return {
    id: c.id,
    startedAt: c.started_at ?? c.created_at,
    durationSeconds: c.duration_seconds,
    caller: caller(c.customer_number),
    endedReason: c.ended_reason,
    summary: c.summary,
    transcript: c.transcript,
  };
}

function toCalendar(v: ViewingDetail, mask: boolean): CalendarViewing {
  return {
    id: v.id,
    slotStart: new Date(v.slot_start).toISOString(),
    status: v.status,
    bookedAt: new Date(v.created_at).toISOString(),
    name: mask ? shortName(v.full_name) : v.full_name,
    mobile: mask ? maskPhone(v.mobile) : v.mobile,
    email: mask ? maskEmail(v.email) : v.email,
    notes: v.notes,
    property: {
      ref: v.property_ref ?? null,
      address: v.property_address ?? null,
      area: v.area,
      listingType: v.listing_type,
      rentPcm: n(v.rent_pcm),
      price: n(v.price),
      priceQualifier: v.price_qualifier,
      bedrooms: n(v.bedrooms),
      status: v.property_status,
      furnished: v.furnished,
      features: v.features,
    },
    call: toCall(v.call, mask ? maskPhone : (x) => x ?? "Unknown"),
  };
}

/** Admin: everything, plus the raw viewing for editing and the full call (for the recording player). */
export function adminCalendarViewing(v: ViewingDetail): AdminCalendarViewing {
  const { listing_type, rent_pcm, price, price_qualifier, bedrooms, property_status, furnished, area, features, call, ...viewing } = v;
  void listing_type; void rent_pcm; void price; void price_qualifier; void bedrooms; void property_status; void furnished; void area; void features;
  return { ...toCalendar(v, false), viewing, callRecord: call };
}

/** Client portal: caller name shortened, phone and email masked, no recording or cost. */
export const portalCalendarViewing = (v: ViewingDetail): CalendarViewing => toCalendar(v, true);
