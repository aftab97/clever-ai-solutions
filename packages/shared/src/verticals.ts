// Vertical registry: what makes each kind of business different.
// - The API uses it to pick the agent's tools and prompt.
// - The admin UI uses it to show the right sections and the data checklist.
// - The ingestion pipeline uses checklist hints to know what to extract from a business's website.
// To add a vertical: add an entry here, a module in apps/api/src/verticals/, and any tables it needs.

import type { ToolName } from "./tools";

export type VerticalId = "letting_agent";

/** Admin sections a vertical adds on top of the core ones. */
export type VerticalSection = "listings" | "viewings" | "maintenance";

/**
 * One thing we need to know about a business before its agent can go live.
 * `kind` says where the data lives:
 * - profile:    a column on `businesses` (target = column name)
 * - setting:    a key in `businesses.settings` (target = key)
 * - structured: rows in a vertical table (target = dataset name, counted by the vertical module)
 * - knowledge:  approved knowledge-base documents tagged with this item's key (embedded for RAG)
 */
export interface ChecklistItem {
  key: string;
  label: string;
  kind: "profile" | "setting" | "structured" | "knowledge";
  target?: string;
  required: boolean;
  /** Still required for demo businesses. Everything else is optional for a demo. */
  demoRequired?: boolean;
  /** What to look for. Shown to people in the admin UI and given to the LLM extraction step. */
  hint: string;
}

export interface VerticalDefinition {
  id: VerticalId;
  label: string;
  description: string;
  /** Lead kinds this vertical produces, for labels in the admin UI. */
  leadKinds: Record<string, string>;
  sections: VerticalSection[];
  tools: ToolName[];
  /** Vertical-specific checklist items, added after CORE_CHECKLIST. */
  checklist: ChecklistItem[];
}

const CORE_TOOLS: ToolName[] = ["search_knowledge_base", "take_message"];

/** Items every business needs, whatever the vertical. */
export const CORE_CHECKLIST: ChecklistItem[] = [
  { key: "about", label: "What the business does", kind: "profile", target: "description", required: true,
    hint: "One or two sentences on what the business does and who it serves." },
  { key: "contact", label: "Address and contact details", kind: "profile", target: "address", required: true,
    hint: "Street address, main phone number and email for the branch." },
  { key: "opening_hours", label: "Opening hours", kind: "profile", target: "office_hours", required: true,
    hint: "Opening hours for each day of the week, including closed days and bank holidays." },
  { key: "areas", label: "Areas covered", kind: "profile", target: "areas", required: false,
    hint: "Towns, neighbourhoods or postcodes the business serves." },
  { key: "services", label: "Services offered", kind: "knowledge", required: true,
    hint: "Each service the business offers, with a short description of what's included." },
  { key: "faqs", label: "Frequently asked questions", kind: "knowledge", required: false,
    hint: "Common customer questions and the business's answers, word for word where published." },
  { key: "complaints", label: "Complaints process", kind: "knowledge", required: false,
    hint: "How to make a complaint, who handles it and response times." },
];

export const VERTICALS: Record<VerticalId, VerticalDefinition> = {
  letting_agent: {
    id: "letting_agent",
    label: "Letting agent",
    description: "Applicants, tenants and landlords: listings, viewings, repair triage, landlord leads.",
    leadKinds: { landlord: "Landlord enquiry" },
    sections: ["listings", "viewings", "maintenance"],
    tools: [
      ...CORE_TOOLS,
      "search_properties",
      "get_property_details",
      "check_viewing_availability",
      "book_viewing",
      "log_maintenance_request",
      "capture_landlord_lead",
    ],
    checklist: [
      { key: "listings", label: "Current rental listings", kind: "structured", target: "listings", required: true, demoRequired: true,
        hint: "Each property to let: address, area, postcode, bedrooms, rent per month, furnished or not, available date, pets policy, council tax band, EPC rating, key features." },
      { key: "viewing_times", label: "Viewing times", kind: "setting", target: "viewing_schedule", required: true,
        hint: "Days and times when viewings can be booked, and how many people per slot." },
      { key: "fees_deposits", label: "Fees and deposits", kind: "knowledge", required: true,
        hint: "Holding deposit, security deposit, rent in advance, any permitted fees, deposit protection scheme." },
      { key: "renting_process", label: "Renting process", kind: "knowledge", required: true,
        hint: "Steps from viewing to move-in: applying, referencing, Right to Rent checks, signing, move-in day." },
      { key: "tenancy_rules", label: "Tenancy rules", kind: "knowledge", required: false,
        hint: "Tenancy type, notice periods, pets policy, rent increases, ending a tenancy." },
      { key: "landlord_services", label: "Landlord services", kind: "knowledge", required: false,
        hint: "Let-only, rent collection and full management services, with what each includes." },
      { key: "repairs_process", label: "Repairs and emergencies", kind: "knowledge", required: true,
        hint: "How tenants report repairs, what counts as an emergency, out-of-hours arrangements, safety advice." },
    ],
  },
};

export const VERTICAL_LIST: VerticalDefinition[] = Object.values(VERTICALS);

export function isVerticalId(value: string): value is VerticalId {
  return value in VERTICALS;
}

/** Full checklist for a business: core items, then its vertical's presets, then its custom items. */
export function checklistFor(vertical: VerticalId, customItems: ChecklistItem[] = []): ChecklistItem[] {
  return [...CORE_CHECKLIST, ...VERTICALS[vertical].checklist, ...customItems];
}

export interface ChecklistStatus extends ChecklistItem {
  complete: boolean;
  detail: string;
  custom: boolean;
  /** Required for a live client, optional while the business is a demo. */
  optionalForDemo: boolean;
}
