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

export interface PortalViewing {
  id: string;
  slotStart: string;
  propertyRef: string | null;
  propertyAddress: string | null;
  name: string;
  mobile: string;
  status: string;
}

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
