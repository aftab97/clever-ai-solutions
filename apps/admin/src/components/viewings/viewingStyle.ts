// How a viewing looks wherever it's shown: status labels, colours by listing type, and price wording.
import type { BadgeTone } from "../ui";
import type { CalendarViewing, ViewingProperty } from "@cas/shared/browser";
import { gbp } from "../../lib/format";

export const VIEWING_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  booked: { label: "Booked", tone: "blue" },
  completed: { label: "Done", tone: "green" },
  cancelled: { label: "Cancelled", tone: "gray" },
  no_show: { label: "No-show", tone: "red" },
};
export const viewingStatus = (s: string) => VIEWING_STATUS[s] ?? { label: s.replace(/_/g, " "), tone: "gray" as const };

type Kind = "rent" | "sale" | "cancelled";
export const viewingKind = (v: CalendarViewing): Kind =>
  v.status === "cancelled" ? "cancelled" : v.property.listingType === "sale" ? "sale" : "rent";

/** Solid blocks like Google Calendar: blue for lettings, teal for sales, grey and struck through when cancelled. */
export const KIND_STYLE: Record<Kind, { block: string; dot: string; label: string }> = {
  rent: { block: "bg-primary-600 text-white hover:bg-primary-700", dot: "bg-primary-600", label: "To let" },
  sale: { block: "bg-teal-700 text-white hover:bg-teal-800", dot: "bg-teal-700", label: "For sale" },
  cancelled: { block: "bg-gray-100 text-gray-500 line-through ring-1 ring-inset ring-gray-200 hover:bg-gray-200", dot: "bg-gray-300", label: "Cancelled" },
};

/** Done and no-show viewings stay readable but step back. */
export const fadedStatus = (s: string) => s === "completed" || s === "no_show";

export function priceText(p: ViewingProperty): string | null {
  if (p.listingType === "sale") return p.price != null ? `${p.priceQualifier ? `${p.priceQualifier} ` : ""}${gbp(p.price)}` : null;
  return p.rentPcm != null ? `${gbp(p.rentPcm)} pcm` : null;
}

export const bedroomsText = (n: number | null) => (n == null ? null : n === 0 ? "Studio" : `${n} bedroom${n === 1 ? "" : "s"}`);

/** First part of an address, for tight spaces: "The Burton Building, 90-94 Oldham Street, …" → "The Burton Building". */
export const shortAddress = (a: string | null) => (a ?? "Property").split(",")[0]!.trim();

const PROPERTY_STATUS: Record<string, string> = {
  available: "Available", let_agreed: "Let agreed", under_offer: "Under offer", sold_stc: "Sold STC", withdrawn: "Withdrawn",
};
export const propertyStatusText = (s: string | null) => (s ? PROPERTY_STATUS[s] ?? s.replace(/_/g, " ") : null);
