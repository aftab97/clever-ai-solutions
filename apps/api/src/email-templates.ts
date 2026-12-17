// Email templates. Table layout and inline styles so they render the same in Gmail, Outlook and Apple Mail.
import type { Business, Property } from "@cas/shared";

const esc = (s: string | number | null | undefined) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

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

export function viewingConfirmationEmail(i: ViewingEmailInput): { subject: string; html: string; text: string } {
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

  const subject = `${i.demo ? "[DEMO] " : ""}Viewing confirmed: ${p.address}, ${i.when}`;

  const rows: [string, string][] = [
    ["Property", `${esc(p.address)}<br><span style="color:#6b7280">Ref ${esc(p.ref)}</span>`],
    ["Date and time", `<strong>${esc(i.when)}</strong>`],
    [sale ? "Price" : "Rent", esc(priceText)],
    ["Type", `${beds}${!sale && p.furnished ? `, ${esc(p.furnished)}` : ""}${sale && p.tenure ? `, ${esc(p.tenure)}` : ""}`],
    ...(!sale && p.available_from ? [["Available from", esc(new Date(p.available_from).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }))] as [string, string]] : []),
  ];

  const banner = i.demo
    ? `<tr><td style="background:#fef3c7;border:1px solid #f59e0b;border-radius:6px;padding:12px 16px;color:#92400e;font-size:14px;line-height:20px">
         <strong>DEMO ONLY.</strong> ${esc(DEMO_NOTICE(agency))}</td></tr><tr><td style="height:16px"></td></tr>`
    : "";

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 0">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;font-family:Arial,Helvetica,sans-serif;color:#111827">
  ${banner}
  <tr><td style="background:#1d4ed8;border-radius:8px 8px 0 0;padding:20px 24px;color:#ffffff">
    <div style="font-size:18px;font-weight:bold">${esc(agency)}${b.branch_name ? ` <span style="font-weight:normal">· ${esc(b.branch_name)}</span>` : ""}</div>
    <div style="font-size:14px;opacity:.9;margin-top:4px">Viewing confirmation</div>
  </td></tr>
  <tr><td style="background:#ffffff;padding:24px;border-left:1px solid #e5e7eb;border-right:1px solid #e5e7eb">
    <p style="margin:0 0 16px;font-size:15px;line-height:22px">Dear ${esc(firstName)},</p>
    <p style="margin:0 0 20px;font-size:15px;line-height:22px">Thank you for your interest. Your viewing is booked:</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:6px;font-size:14px;line-height:20px">
      ${rows.map(([k, v], n) => `<tr><td style="padding:10px 14px;width:140px;color:#6b7280;vertical-align:top${n ? ";border-top:1px solid #e5e7eb" : ""}">${k}</td><td style="padding:10px 14px${n ? ";border-top:1px solid #e5e7eb" : ""}">${v}</td></tr>`).join("")}
    </table>
    <p style="margin:20px 0 8px;font-size:15px;font-weight:bold">On the day</p>
    <ul style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:22px">
      ${sale
        ? `<li>A member of our sales team will meet you at the property. Please arrive a few minutes early.</li>
      <li>If you'd like to make an offer, it helps to have your mortgage agreement in principle or proof of funds ready.</li>`
        : `<li>A member of our lettings team will meet you at the property. Please arrive a few minutes early.</li>
      <li>If you decide to apply, you'll need photo ID (passport or driving licence) for the Right to Rent check.</li>
      <li>If you apply, the holding deposit is ${money(weekly)}: one week's rent, the most allowed under the Tenant Fees Act. There are no other fees to apply.</li>`}
    </ul>
    <p style="margin:0 0 20px;font-size:14px;line-height:22px"><a href="${mapUrl}" style="color:#1d4ed8">View on Google Maps</a></p>
    <p style="margin:0;font-size:14px;line-height:22px">${i.demo
      ? "As this is a demo, there's nothing to change or cancel."
      : `Need to change or cancel? Please ${contact ? esc(contact) : "contact us"} as soon as you can.`}</p>
  </td></tr>
  <tr><td style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:0 0 8px 8px;padding:16px 24px;font-size:12px;line-height:18px;color:#6b7280">
    ${esc(agency)}${b.address ? `<br>${esc(b.address)}` : ""}${b.phone ? `<br>${esc(b.phone)}` : ""}${b.website ? `<br>${esc(b.website)}` : ""}
    ${i.demo ? `<br><br><strong>Demo only.</strong> ${esc(DEMO_NOTICE(agency))} Sent by Clever AI Solutions.` : ""}
  </td></tr>
</table>
</td></tr></table></body></html>`;

  const text = [
    ...(i.demo ? [`DEMO ONLY. ${DEMO_NOTICE(agency)}`, ""] : []),
    `${agency}: viewing confirmation`,
    "",
    `Dear ${firstName},`,
    "",
    "Your viewing is booked:",
    `  Property: ${p.address} (ref ${p.ref})`,
    `  Date and time: ${i.when}`,
    `  ${sale ? "Price" : "Rent"}: ${priceText}`,
    `  Type: ${beds}${!sale && p.furnished ? `, ${p.furnished}` : ""}${sale && p.tenure ? `, ${p.tenure}` : ""}`,
    "",
    ...(sale
      ? ["On the day: a member of our sales team will meet you at the property. If you'd like to make an offer, have your mortgage agreement in principle or proof of funds ready."]
      : [
          "On the day: a member of our lettings team will meet you at the property. If you decide to apply, bring photo ID for the Right to Rent check.",
          `Holding deposit if you apply: ${money(weekly)} (one week's rent, the most allowed under the Tenant Fees Act). No other fees to apply.`,
        ]),
    `Map: ${mapUrl}`,
    "",
    i.demo ? "As this is a demo, there's nothing to change or cancel." : `Need to change or cancel? Please ${contact || "contact us"}.`,
    "",
    [agency, b.address, b.phone].filter(Boolean).join(" · "),
  ].join("\n");

  return { subject, html, text };
}

/** Text message for a booked viewing. Demo businesses say so first. */
export function viewingConfirmationText(agency: string, address: string, when: string, demo: boolean): string {
  return demo
    ? `DEMO ONLY, no viewing has been arranged. ${agency} AI receptionist demo (Clever AI Solutions): viewing of ${address} booked for ${when}.`
    : `${agency}: your viewing of ${address} is booked for ${when}. Reply or call us if you need to change it.`;
}
