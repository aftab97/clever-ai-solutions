// Domain types shared by the API, ingestion pipeline and admin UI.
// A "business" is one of our customers (e.g. a letting agency). Verticals add their own types below.

import type { ChecklistItem, VerticalId } from "./verticals";

export type BusinessStatus = "demo" | "active" | "inactive";
export type PhoneNumberPurpose = "client" | "demo" | "public_demo";
export type WeekdayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
/** Opening hours per weekday, e.g. { mon: ["09:00", "18:00"], sun: null }. */
export type OfficeHours = Partial<Record<WeekdayKey, [string, string] | null>>;

export interface Business {
  id: string;
  slug: string;
  name: string;
  vertical: VerticalId;
  branch_name: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  areas: string[];
  website: string | null;
  office_hours: OfficeHours;
  on_call_mobile: string | null;
  alert_mobile: string | null;
  alert_email: string | null;
  settings: Record<string, unknown>;
  description: string | null;
  custom_items: ChecklistItem[];
  status: BusinessStatus;
  demo_expires_at: string | null;
  /** Voice spend cap (USD) for demo lines, counted from the current demo number's assignment. Null = no cap. Postgres numeric arrives as a string. */
  voice_cap_usd: string | number | null;
  /** Read-only client portal link token (/portal/<token>). Admin only; never sent to the portal itself. */
  portal_token?: string;
  portal_issued_at?: string;
  portal_expires_at?: string;
  created_at: string;
  updated_at: string;
}

export type BusinessInput = Pick<Business, "name" | "slug" | "vertical"> &
  Partial<
    Pick<
      Business,
      "branch_name" | "address" | "phone" | "email" | "areas" | "website" | "office_hours" | "on_call_mobile" | "alert_mobile" | "alert_email" | "settings" | "description" | "custom_items" | "status" | "demo_expires_at" | "voice_cap_usd"
    >
  >;

export interface PhoneNumber {
  number: string;
  business_id: string | null;
  business_name?: string | null;
  purpose: PhoneNumberPurpose;
  vapi_phone_number_id: string | null;
  twilio_sid: string | null;
  label: string | null;
  assigned_at: string | null;
  expires_at: string | null;
  last_called_at: string | null;
  call_count: number;
  created_at: string;
  business_status?: BusinessStatus | null;
}

export interface KbDocument {
  id: string;
  business_id: string;
  title: string;
  topic: string | null;
  source: "seed" | "manual" | "crawl";
  source_url: string | null;
  content: string;
  status: "draft" | "approved";
  created_at: string;
  updated_at: string;
  chunk_count?: number;
}

export interface KbChunk {
  id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  token_estimate: number;
  embedding_model: string;
  similarity?: number;
}

export type PipelineRunKind = "crawl" | "refresh" | "embed" | "provision";
export type PipelineRunStatus = "queued" | "running" | "succeeded" | "partial" | "failed";
export type PipelineStage = "discover" | "fetch" | "extract" | "map" | "embed" | "sync" | "register" | "assign";
export type PipelineStepStatus = "pending" | "running" | "succeeded" | "failed" | "skipped";

export interface PipelineRun {
  id: string;
  business_id: string | null;
  kind: PipelineRunKind;
  status: PipelineRunStatus;
  params: Record<string, unknown>;
  summary: Record<string, number>;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface PipelineStep {
  id: string;
  run_id: string;
  business_id: string | null;
  seq: number;
  stage: PipelineStage;
  target: string;
  status: PipelineStepStatus;
  attempts: number;
  error: string | null;
  output: Record<string, unknown>;
  started_at: string | null;
  finished_at: string | null;
}

export interface ExtractedRecord {
  id: string;
  business_id: string;
  run_id: string | null;
  step_id: string | null;
  dataset: string;
  source_url: string | null;
  data: Record<string, unknown>;
  status: "pending" | "applied" | "rejected";
  applied_ref: string | null;
  error: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface CallRecord {
  id: string;
  business_id: string | null;
  called_number: string | null;
  customer_number: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number | null;
  ended_reason: string | null;
  summary: string | null;
  transcript: string | null;
  recording_url: string | null;
  cost_usd: string | null;
  created_at: string;
}

export interface Lead {
  id: string;
  business_id: string;
  call_id: string | null;
  kind: string;
  full_name: string;
  mobile: string;
  email: string | null;
  summary: string;
  details: Record<string, unknown>;
  status: string;
  created_at: string;
}

export interface Message {
  id: string;
  business_id: string;
  call_id: string | null;
  for_team: string;
  caller_name: string;
  mobile: string;
  caller_type: string | null;
  message: string;
  priority: "high" | "normal";
  created_at: string;
}

export interface NotificationRecord {
  id: string;
  business_id: string | null;
  channel: "sms" | "voice" | "email";
  /** Phone number, or email address for channel "email". */
  to_number: string;
  body: string;
  status: "logged" | "sent" | "failed";
  provider_id: string | null;
  error: string | null;
  /** The call that sent it, when sent during a call (recorded from 18 Dec 2026). */
  call_id?: string | null;
  created_at: string;
}

export interface CoreActivity {
  calls: CallRecord[];
  leads: Lead[];
  messages: Message[];
  notifications: NotificationRecord[];
}

// ------------------------------------------------------------ letting_agent

/** Viewing slot start times per weekday, e.g. { sat: ["10:00", "11:00"] }. Stored in businesses.settings. */
export type ViewingSchedule = Partial<Record<WeekdayKey, string[]>>;

/** Viewing slots a demo agency offers when none are set: Monday to Friday, hourly, 9am (last start 4pm). */
export const DEMO_VIEWING_SCHEDULE: ViewingSchedule = Object.fromEntries(
  (["mon", "tue", "wed", "thu", "fri"] as const).map((d) => [d, ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00"]]),
);

export interface LettingSettings {
  viewing_schedule?: ViewingSchedule;
  viewing_capacity?: number;
}

export type PropertyStatus = "available" | "let_agreed" | "withdrawn" | "under_offer" | "sold_stc";
/** 'rent' listings carry rent_pcm; 'sale' listings carry price (asking price). */
export type ListingType = "rent" | "sale";
export type Urgency = "emergency" | "urgent" | "routine";

export interface Property {
  id: string;
  business_id: string;
  ref: string;
  address: string;
  area: string;
  postcode: string | null;
  bedrooms: number;
  listing_type: ListingType;
  rent_pcm: number | null;
  /** Asking price in GBP, sales only. */
  price: number | null;
  /** "Guide price", "Offers over", "Offers in the region of"... sales only. */
  price_qualifier: string | null;
  /** Freehold, leasehold, share of freehold... sales only. */
  tenure: string | null;
  furnished: "furnished" | "unfurnished" | "part-furnished" | null;
  available_from: string | null;
  pets_policy: string | null;
  council_tax_band: string | null;
  epc: string | null;
  features: string | null;
  status: PropertyStatus;
  source_url: string | null;
  updated_at: string;
}

export type PropertyInput = Omit<Property, "id" | "business_id" | "updated_at" | "source_url" | "listing_type" | "price" | "price_qualifier" | "tenure"> & {
  source_url?: string | null;
  listing_type?: ListingType; // default 'rent'
  price?: number | null;
  price_qualifier?: string | null;
  tenure?: string | null;
};

export interface Viewing {
  id: string;
  business_id: string;
  property_id: string;
  property_ref?: string;
  property_address?: string;
  call_id: string | null;
  slot_start: string;
  full_name: string;
  mobile: string;
  email: string | null;
  notes: string | null;
  status: string;
  created_at: string;
}

export interface MaintenanceTicket {
  id: string;
  business_id: string;
  ref: string;
  call_id: string | null;
  tenant_name: string;
  mobile: string;
  property_address: string;
  category: string;
  description: string;
  urgency: Urgency;
  vulnerable_occupants: boolean;
  access_notes: string | null;
  escalated_at: string | null;
  status: string;
  created_at: string;
}

/**
 * Demo businesses: prospects trying a demo line, and the fictional public demo agency.
 * Their callers hear, and their texts and emails say, that it's a demo and nothing was really booked.
 */
export function isDemoBusiness(b: Pick<Business, "status" | "slug">, publicDemoSlug: string): boolean {
  return b.status === "demo" || b.slug === publicDemoSlug;
}

export type CallEventKind = "call_start" | "tool" | "notification" | "limit" | "call_end" | "booking" | "repair" | "lead" | "message";

/** One thing that happened during a call, for the admin's call event timeline. */
export interface CallEvent {
  at: string;
  kind: CallEventKind;
  label: string;
  detail: string | null;
  ok: boolean | null;
}

/** One call on the Spend timeline, with the running total up to and including it. */
export interface SpendPoint {
  id: string;
  business_id: string | null;
  business_name: string | null;
  at: string;
  duration_seconds: number | null;
  cost_usd: number;
  cumulative_usd: number;
  ended_reason: string | null;
  customer_number: string | null;
  summary: string | null;
}

export interface SpendTimeline {
  from: string | null;
  to: string | null;
  business_id: string | null;
  calls: SpendPoint[];
  total_usd: number;
  /** Only when one business is selected: its cap and when its current demo period started. */
  cap_usd: number | null;
  period_start: string | null;
}

export interface CallEventsResponse {
  call: CallRecord & { business_name: string | null };
  events: CallEvent[];
  /** False for calls before detailed event recording started; their events are derived from other records. */
  detailed: boolean;
}
