// Shapes the read-only client portal receives (/api/portal/:token/*). Deliberately narrower than the admin
// types: no internal ids beyond what a row needs, no recordings, costs, sources or extraction details,
// and caller contact details masked.
import type { ListingType, OfficeHours, PropertyStatus, Urgency, ViewingSchedule } from "./types";

export interface PortalProfile {
  name: string;
  branch_name: string | null;
  description: string | null;
  address: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  areas: string[];
  office_hours: OfficeHours;
  viewing_schedule: ViewingSchedule;
  viewing_capacity: number;
}

export interface PortalStats {
  calls: number;
  viewings: number;
  repairs: number;
  leads: number;
  outOfHoursCalls: number;
}

export interface PortalSummary {
  profile: PortalProfile;
  stats: PortalStats;
  demo: boolean;
  /** ISO time the link stops working; null if it doesn't expire. */
  expiresAt: string | null;
  /** True when the business sells as well as lets, so tabs can say "listings" rather than "rentals". */
  hasSales: boolean;
}

export interface PortalCall {
  id: string;
  startedAt: string;
  durationSeconds: number | null;
  caller: string;
  endedReason: string | null;
  summary: string | null;
  transcript: string | null;
  outOfHours: boolean;
}

export interface PortalLead {
  id: string;
  kind: string;
  name: string;
  mobile: string;
  summary: string;
  createdAt: string;
}

export interface PortalMessage {
  id: string;
  forTeam: string;
  name: string;
  mobile: string;
  message: string;
  priority: "high" | "normal";
  createdAt: string;
}

export interface PortalActivity {
  calls: PortalCall[];
  leads: PortalLead[];
  messages: PortalMessage[];
}

export interface PortalListing {
  ref: string;
  address: string;
  area: string;
  bedrooms: number;
  listingType: ListingType;
  rentPcm: number | null;
  price: number | null;
  priceQualifier: string | null;
  furnished: string | null;
  availableFrom: string | null;
  status: PropertyStatus;
}

/** The call a viewing was booked on, as both views show it (no recording or cost here). */
export interface ViewingCall {
  id: string;
  startedAt: string;
  durationSeconds: number | null;
  caller: string;
  endedReason: string | null;
  summary: string | null;
  transcript: string | null;
}

/** The property a viewing is for. Only fields the listing has are filled; the rest are null. */
export interface ViewingProperty {
  ref: string | null;
  address: string | null;
  area: string | null;
  listingType: ListingType | null;
  rentPcm: number | null;
  price: number | null;
  priceQualifier: string | null;
  bedrooms: number | null;
  status: PropertyStatus | null;
  furnished: string | null;
  features: string | null;
}

/**
 * One viewing as the calendar shows it, in the admin (full details) and the client portal (masked).
 * `call` is the call the receptionist booked it on; null means it was added by hand.
 */
export interface CalendarViewing {
  id: string;
  slotStart: string;
  status: string;
  bookedAt: string;
  name: string;
  mobile: string;
  /** Only ever stored once the caller confirmed it. */
  email: string | null;
  notes: string | null;
  property: ViewingProperty;
  call: ViewingCall | null;
}

export type PortalViewing = CalendarViewing;

export interface PortalRepair {
  ref: string;
  createdAt: string;
  propertyAddress: string;
  category: string;
  description: string;
  urgency: Urgency;
  escalated: boolean;
  name: string;
  status: string;
}

export interface PortalArticle {
  id: string;
  title: string;
  topic: string | null;
  content: string;
  updatedAt: string;
}

export interface PortalChecklistItem {
  key: string;
  label: string;
  complete: boolean;
  detail: string;
}

/** "neeloferuk@yahoo.co.uk" → "n•••@yahoo.co.uk" */
export function maskEmail(v: string | null | undefined): string | null {
  const m = (v ?? "").trim().match(/^([^@\s])[^@\s]*@([^@\s]+)$/);
  return m ? `${m[1]}•••@${m[2]}` : null;
}

/** Phone numbers in the portal show only their last 3 digits: callers to a demo line aren't all the agency's. */
export function maskPhone(v: string | null | undefined): string {
  const digits = (v ?? "").replace(/\D/g, "");
  return digits.length >= 3 ? `•••• ${digits.slice(-3)}` : "Unknown";
}

/** "Samantha Jones" → "Samantha J." */
export function shortName(v: string | null | undefined): string {
  const parts = (v ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Unknown";
  return parts.length === 1 ? parts[0]! : `${parts[0]} ${parts[parts.length - 1]![0]!.toUpperCase()}.`;
}
