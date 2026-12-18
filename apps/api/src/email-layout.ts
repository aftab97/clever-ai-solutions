// The one email layout every email uses (Clever AI Solutions look: navy header, blue button, Space Grotesk /
// IBM Plex Sans with safe fallbacks). Table layout and inline styles so Gmail, Outlook and Apple Mail agree.
// Content is built from small parts that each render both HTML and plain text, so the two never drift apart.
import { BRAND as B, COMPANY, DEMO_DISCLAIMER, SALES_CONTACT } from "@cas/shared";
import { config } from "./config";

/** Absolute URL of a brand image (email clients need PNGs on a public host). Null when the server doesn't know its URL. */
const brandImage = (file: string) => (config.publicBaseUrl ? `${config.publicBaseUrl}/brand/${file}` : null);
const MONO = "'IBM Plex Mono', 'Courier New', monospace";

export type Part = { html: string; text: string };
export type Email = { subject: string; html: string; text: string };

export const esc = (s: string | number | null | undefined) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const P = `margin:0 0 16px;font-size:15px;line-height:23px;color:${B.text}`;

// ---------------------------------------------------------------- content parts

/** A paragraph. `html` lets a caller pass pre-escaped markup (links); plain text is escaped. */
export const para = (text: string, html?: string): Part => ({ html: `<p style="${P}">${html ?? esc(text)}</p>`, text });

export const heading = (text: string): Part => ({
  html: `<p style="margin:24px 0 8px;font-family:${B.headingFont};font-size:16px;font-weight:600;color:${B.text}">${esc(text)}</p>`,
  text: `\n${text}`,
});

/** Label/value rows in a bordered box. Values are plain text; `htmlValue` overrides for one row. */
export function details(rows: { label: string; value: string; htmlValue?: string }[]): Part {
  const cell = (n: number) => `padding:10px 14px;${n ? `border-top:1px solid ${B.border};` : ""}`;
  return {
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${B.border};border-radius:${B.radius};font-size:14px;line-height:20px;margin:0 0 16px">
${rows.map((r, n) => `<tr><td style="${cell(n)}width:140px;color:${B.muted};vertical-align:top">${esc(r.label)}</td><td style="${cell(n)}color:${B.text}">${r.htmlValue ?? esc(r.value)}</td></tr>`).join("\n")}
</table>`,
    text: rows.map((r) => `  ${r.label}: ${r.value}`).join("\n"),
  };
}

export const bullets = (items: string[]): Part => ({
  html: `<ul style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:22px;color:${B.text}">${items.map((i) => `<li style="margin:0 0 4px">${esc(i)}</li>`).join("")}</ul>`,
  text: items.map((i) => `- ${i}`).join("\n"),
});

/** A quoted block, e.g. a call summary. */
export const quote = (text: string): Part => ({
  html: `<div style="margin:0 0 16px;padding:12px 16px;background:${B.surface};border-left:3px solid ${B.blue};border-radius:${B.radius};font-size:14px;line-height:22px;color:${B.text}">${esc(text).replace(/\n/g, "<br>")}</div>`,
  text: text.split("\n").map((l) => `> ${l}`).join("\n"),
});

export const link = (label: string, url: string): Part => ({
  html: `<p style="margin:0 0 16px;font-size:14px"><a href="${esc(url)}" style="color:${B.blue}">${esc(label)}</a></p>`,
  text: `${label}: ${url}`,
});

/** Amber notice, used for "DEMO ONLY" lines inside the body. */
export const notice = (text: string, strong?: string): Part => ({
  html: `<div style="margin:0 0 16px;padding:12px 16px;background:#FEF3C7;border:1px solid #F59E0B;border-radius:${B.radius};font-size:14px;line-height:20px;color:#92400E">${strong ? `<strong>${esc(strong)}</strong> ` : ""}${esc(text)}</div>`,
  text: `${strong ? `${strong} ` : ""}${text}`,
});

// ---------------------------------------------------------------- layout

export type LayoutInput = {
  subject: string;
  /** Inbox preview line. */
  preheader?: string;
  /** Small label above the title, e.g. the agency name. */
  eyebrow?: string;
  title: string;
  body: Part[];
  button?: { label: string; url: string };
  /** Demo emails carry an amber note at the top (demoNote, else the disclaimer) and the disclaimer in the footer. */
  demo?: boolean;
  demoNote?: string;
  /** Our sales contact in the footer. On for anything a prospect reads; off for a real client's tenants. */
  salesContact?: boolean;
  /** Extra footer lines, e.g. a client agency's address. */
  footerLines?: string[];
};

function button(label: string, url: string): Part {
  return {
    html: `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="background:${B.blue};border-radius:${B.radius}">
<a href="${esc(url)}" style="display:inline-block;padding:14px 24px;font-family:${B.bodyFont};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:${B.radius}">${esc(label)}</a>
</td></tr></table>`,
    text: `${label}: ${url}`,
  };
}

export function renderEmail(i: LayoutInput): Email {
  const salesContact = i.salesContact ?? true;
  const parts = [...(i.demo ? [notice(i.demoNote ?? DEMO_DISCLAIMER, "Demo only.")] : []), ...i.body, ...(i.button ? [button(i.button.label, i.button.url)] : [])];
  const c = SALES_CONTACT;
  const contactHtml = salesContact
    ? `<p style="margin:0 0 6px;font-family:${B.headingFont};font-size:14px;font-weight:600;color:${B.text}">Questions? Talk to ${esc(c.name)}</p>
        <p style="margin:0 0 12px"><a href="mailto:${c.email}" style="color:${B.blue}">${c.email}</a><br><a href="tel:${c.phoneE164}" style="color:${B.blue}">${esc(c.phone)}</a></p>`
    : "";
  const footerExtra = (i.footerLines ?? []).filter(Boolean).map((l) => esc(l)).join("<br>");
  const headerLogo = brandImage("clever-ai-monogram-cobalt-112.png");
  const footerLogo = salesContact ? brandImage("clever-ai-monogram-112.png") : null;

  const html = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(i.subject)}</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono&family=IBM+Plex+Sans:wght@400;600&family=Space+Grotesk:wght@500;600&display=swap" rel="stylesheet"></head>
<body style="margin:0;padding:0;background:${B.surface}">
${i.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(i.preheader)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${B.surface};padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;font-family:${B.bodyFont};color:${B.text}">
  <tr><td style="background:${B.navy};border-radius:8px 8px 0 0;padding:22px 28px">
    <a href="${COMPANY.website}" style="text-decoration:none">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      ${headerLogo ? `<td style="padding-right:12px;vertical-align:middle"><img src="${headerLogo}" width="40" height="40" alt="" style="display:block;border:0;border-radius:10px"></td>` : ""}
      <td style="vertical-align:middle;line-height:1">
        <div style="font-family:${B.headingFont};font-size:20px;font-weight:600;letter-spacing:-0.3px;color:#ffffff">Clever AI</div>
        <div style="font-family:${MONO};font-size:10px;letter-spacing:2.2px;text-transform:uppercase;color:#C3CBD8;padding-top:5px">Solutions</div>
      </td>
    </tr></table>
    </a>
  </td></tr>
  <tr><td style="background:${B.blue};height:4px;line-height:4px;font-size:0">&nbsp;</td></tr>
  <tr><td style="background:#ffffff;padding:28px;border-left:1px solid ${B.border};border-right:1px solid ${B.border}">
    ${i.eyebrow ? `<p style="margin:0 0 6px;font-size:13px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:${B.blue}">${esc(i.eyebrow)}</p>` : ""}
    <h1 style="margin:0 0 20px;font-family:${B.headingFont};font-size:24px;line-height:30px;font-weight:500;letter-spacing:-0.4px;color:${B.text}">${esc(i.title)}</h1>
    ${parts.map((p) => p.html).join("\n    ")}
  </td></tr>
  <tr><td style="background:#ffffff;border-left:1px solid ${B.border};border-right:1px solid ${B.border};border-top:1px solid ${B.border};padding:20px 28px;font-size:13px;line-height:20px;color:${B.muted}">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="vertical-align:top">
        ${contactHtml}
        ${footerExtra ? `<p style="margin:0 0 12px">${footerExtra}</p>` : ""}
        ${i.demo ? `<p style="margin:0 0 4px;font-size:12px;line-height:18px">${esc(DEMO_DISCLAIMER)}</p>` : ""}
      </td>
      <td style="vertical-align:top;text-align:right;padding-left:16px;white-space:nowrap">
        ${footerLogo ? `<img src="${footerLogo}" width="32" height="32" alt="${esc(COMPANY.name)}" style="display:inline-block;border:0;border-radius:8px"><br>` : ""}
        <a href="${COMPANY.website}" style="font-size:12px;color:${B.blue}">${esc(COMPANY.websiteLabel)}</a>
      </td>
    </tr></table>
  </td></tr>
  <tr><td style="background:${B.navy};border-radius:0 0 8px 8px;padding:12px 28px;font-size:12px;line-height:18px;color:#C3CBD8">${esc(COMPANY.name)} · AI receptionists for letting agents</td></tr>
</table>
</td></tr></table></body></html>`;

  const text = [
    ...(i.eyebrow ? [i.eyebrow] : []),
    i.title,
    "",
    ...parts.map((p) => `${p.text}\n`),
    "--",
    ...(salesContact ? [`Questions? Talk to ${c.name}: ${c.email} · ${c.phone}`] : []),
    ...(i.footerLines ?? []).filter(Boolean),
    ...(i.demo ? [DEMO_DISCLAIMER] : []),
    `${COMPANY.name} · AI receptionists for letting agents · ${COMPANY.website}`,
  ].join("\n");

  return { subject: i.subject, html, text };
}
