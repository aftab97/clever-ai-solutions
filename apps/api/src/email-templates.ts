// Email content. Every email goes through renderEmail (email-layout.ts) for the shared look, contact and disclaimer.
import { COMPANY, type Business, type Property } from "@cas/shared";
import { bullets, details, esc, heading, link, para, renderEmail, type Email } from "./email-layout";

const money = (n: number) => `£${n.toLocaleString("en-GB")}`;

export type ViewingEmailInput = {
  business: Pick<Business, "name" | "branch_name" | "address" | "phone" | "email" | "website">;
  property: Pick<Property, "ref" | "address" | "bedrooms" | "rent_pcm" | "furnished" | "available_from">
    & Partial<Pick<Property, "listing_type" | "price" | "price_qualifier" | "tenure">>;
  fullName: string;
  /** e.g. "Friday 18 December at 10:00" (London time) */
  when: string;
  demo: boolean;
};

export const DEMO_NOTICE = (agency: string) =>
  `This booking was made with an AI receptionist demo that Clever AI Solutions set up for ${agency}. ${agency} has not received it and no viewing has been arranged.`;

export function viewingConfirmationEmail(i: ViewingEmailInput): Email {
  const { business: b, property: p } = i;
  const agency = b.name;
  const firstName = i.fullName.trim().split(/\s+/)[0] ?? i.fullName;
  const beds = p.bedrooms === 0 ? "Studio" : `${p.bedrooms} bedroom${p.bedrooms === 1 ? "" : "s"}`;
  const sale = p.listing_type === "sale";
  const weekly = Math.round(((p.rent_pcm ?? 0) * 12) / 52);
  const priceText = sale
    ? `${p.price_qualifier ? `${p.price_qualifier} ` : ""}${money(p.price ?? 0)}`
    : `${money(p.rent_pcm ?? 0)} pcm`;
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.address)}`;
  const contact = [b.phone && `call ${b.phone}`, b.email && `email ${b.email}`].filter(Boolean).join(" or ");
  const type = `${beds}${!sale && p.furnished ? `, ${p.furnished}` : ""}${sale && p.tenure ? `, ${p.tenure}` : ""}`;

  return renderEmail({
    subject: `${i.demo ? "[DEMO] " : ""}Viewing confirmed: ${p.address}, ${i.when}`,
    preheader: `${p.address}, ${i.when}`,
    eyebrow: `${agency}${b.branch_name ? ` · ${b.branch_name}` : ""}`,
    title: "Your viewing is booked",
    demo: i.demo,
    demoNote: DEMO_NOTICE(agency),
    salesContact: i.demo,
    body: [
      para(`Dear ${firstName},`),
      para("Thank you for your interest. Here are the details:"),
      details([
        { label: "Property", value: `${p.address} (ref ${p.ref})`, htmlValue: `${esc(p.address)}<br><span style="color:#5B6573">Ref ${esc(p.ref)}</span>` },
        { label: "Date and time", value: i.when, htmlValue: `<strong>${esc(i.when)}</strong>` },
        { label: sale ? "Price" : "Rent", value: priceText },
        { label: "Type", value: type },
        ...(!sale && p.available_from
          ? [{ label: "Available from", value: new Date(p.available_from).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) }]
          : []),
      ]),
      heading("On the day"),
      bullets(sale
        ? [
            "A member of our sales team will meet you at the property. Please arrive a few minutes early.",
            "If you'd like to make an offer, it helps to have your mortgage agreement in principle or proof of funds ready.",
          ]
        : [
            "A member of our lettings team will meet you at the property. Please arrive a few minutes early.",
            "If you decide to apply, you'll need photo ID (passport or driving licence) for the Right to Rent check.",
            `If you apply, the holding deposit is ${money(weekly)}: one week's rent, the most allowed under the Tenant Fees Act. There are no other fees to apply.`,
          ]),
      link("View on Google Maps", mapUrl),
      para(i.demo ? "As this is a demo, there's nothing to change or cancel." : `Need to change or cancel? Please ${contact || "contact us"} as soon as you can.`),
    ],
    footerLines: [agency, b.address ?? "", b.phone ?? "", b.website ?? ""],
  });
}

/** Workspace delegation check (admin → POST /email/test). */
export function testEmail(from: string): Email {
  return renderEmail({
    subject: `${COMPANY.name}: test email`,
    title: "Test email",
    body: [para(`This is a test email from ${from}.`), para("If you can read it, booking confirmations will send.")],
    salesContact: false,
  });
}

/** Internal alert to Aftab when demo spend reaches the daily cap. */
export function dailyCapEmail(spent: number, cap: number): Email {
  return renderEmail({
    subject: `${COMPANY.name}: daily demo spend cap reached`,
    title: "Daily demo spend cap reached",
    body: [
      para(`Demo calls have used $${spent.toFixed(2)} today, which reaches the daily cap of $${cap.toFixed(2)}.`),
      para("Demo lines will play the limit message until midnight (London time). Client numbers are unaffected."),
      para("Change the cap in Settings → Spend limits."),
    ],
    salesContact: false,
  });
}

/** Text message for a booked viewing. Demo businesses say so first. */
export function viewingConfirmationText(agency: string, address: string, when: string, demo: boolean): string {
  return demo
    ? `DEMO ONLY, no viewing has been arranged. ${agency} AI receptionist demo (Clever AI Solutions): viewing of ${address} booked for ${when}.`
    : `${agency}: your viewing of ${address} is booked for ${when}. Reply or call us if you need to change it.`;
}
