// Clever AI Solutions brand, contact details and the demo disclaimer: one place, used by emails and the client portal.
// Colours and fonts follow cleveraisolutions.co.uk (Shopify theme).

export const COMPANY = {
  name: "Clever AI Solutions",
  website: "https://cleveraisolutions.co.uk",
  websiteLabel: "cleveraisolutions.co.uk",
} as const;

/** Who prospects contact about the product. Change here and every email and portal page follows. */
export const SALES_CONTACT = {
  name: "Aftab Alam",
  email: "sales@cleveraisolutions.co.uk",
  phone: "07491 950049",
  phoneE164: "+447491950049",
} as const;

/** Shown on every demo email and every portal page. "May be deleted": nothing is deleted automatically today. */
export const DEMO_DISCLAIMER =
  "This is a demo. The information shown is for demonstration only and may be deleted at any time once the demo ends.";

/** How long a demo business's portal link works after it's issued. Client businesses' links don't expire. */
/** How long a new demo runs: its number, calls and portal link share this one end date. */
export const DEMO_DAYS = 14;
/** A demo number nobody has called for this many days can be reclaimed for a new demo. Matches DEMO_DAYS so a number
 * isn't taken while its demo is still running. */
export const INACTIVE_DAYS = 14;
/** Days added by the "Extend" button (same link, demo and number move together). */
export const DEMO_EXTEND_DAYS = 14;

export const BRAND = {
  navy: "#0E1B2E",
  blue: "#1D4ED8",
  blueHover: "#2C5CE3",
  blueSoft: "#A9C1FF",
  text: "#0E1B2E",
  muted: "#5B6573",
  border: "#E2E7ED",
  surface: "#F2F4F7",
  headingFont: "'Space Grotesk', 'Segoe UI', Arial, sans-serif",
  bodyFont: "'IBM Plex Sans', 'Segoe UI', Arial, sans-serif",
  radius: "6px",
} as const;
