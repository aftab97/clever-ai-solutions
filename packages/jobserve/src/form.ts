// JobServe's application forms differ per job, but every question has a fixed code (Q0001 = first name…).
// So: read whatever fields this form has, answer each by its code, and stop if a required one has no answer.
// Survey of 65 live forms (30 Dec 2026): 7 layouts, 17 question codes. See docs/jobserve.md.
import type { JobserveProfile } from "@cas/shared";

export interface FormField {
  /** Question code, e.g. "Q0133". File inputs are "CV" and "COVER_FILE"; the letter box is "COVER_TEXT". */
  code: string;
  /** The element's name attribute, used to fill it. */
  name: string;
  type: "text" | "textarea" | "select" | "file" | "checkbox" | "radio";
  label: string;
  required: boolean;
  options: string[] | null;
  maxLength: number | null;
}

export interface FormPlan {
  /** Field name → value to type or option text to choose. */
  fills: { field: FormField; value: string }[];
  /** Required questions with no answer: the job is held until Aftab answers. */
  missing: FormField[];
  /** Optional questions left blank because we don't know them. */
  unknownOptional: FormField[];
}

type Resolver = (p: JobserveProfile, f: FormField) => string | null;

const nums = (s: string) => [...s.replace(/,/g, "").matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));

/** The band a number falls in, from options like "£50,000 - £75,000", "Up to 15", "0 to 5", "50+", ">£100". */
export function pickBand(options: string[], n: number | null): string | null {
  if (n == null) return null;
  for (const o of options) {
    const v = nums(o);
    if (!v.length) continue;
    const open = /^\s*>|\+\s*$/.test(o);
    if (open ? n > v[0]! : n <= v[v.length - 1]!) return o;
  }
  return null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9>]+/g, " ").trim();

/** Exact option, or one listing the wanted value among alternatives ("UK/EU Citizen" for "UK Citizen"). */
export function pickOption(options: string[], want: string): string | null {
  if (!want.trim()) return null;
  const exact = options.find((o) => norm(o) === norm(want));
  if (exact) return exact;
  if (norm(want) === "uk citizen") return options.find((o) => /^uk\s*\/\s*eu citizen$/i.test(o.trim())) ?? null;
  if (norm(want) === "eu citizen") return options.find((o) => /^uk\s*\/\s*eu citizen$/i.test(o.trim())) ?? null;
  return null;
}

const text = (k: keyof JobserveProfile): Resolver => (p) => String(p[k] ?? "").trim() || null;
const option = (k: keyof JobserveProfile): Resolver => (p, f) => pickOption(f.options ?? [], String(p[k] ?? ""));
const band = (k: "salary" | "hourly_rate" | "travel_miles"): Resolver => (p, f) => pickBand(f.options ?? [], p[k]);

/** Question code → which preset answers it. `label` guards against JobServe reusing a code for something else. */
export const KNOWN: Record<string, { label: RegExp; answer: Resolver }> = {
  Q0001: { label: /first name|forename/i, answer: text("first_name") },
  Q0002: { label: /last name|surname/i, answer: text("last_name") },
  Q0003: { label: /address/i, answer: text("address") },
  Q0004: { label: /country/i, answer: option("country") },
  Q0006: { label: /e-?mail/i, answer: text("email") },
  Q0007: { label: /telephone|phone/i, answer: text("home_phone") },
  Q0008: { label: /mobile|cell/i, answer: text("mobile") },
  Q0009: { label: /availability|notice/i, answer: option("notice") },
  Q0012: { label: /salary/i, answer: band("salary") },
  Q0015: { label: /hourly rate/i, answer: band("hourly_rate") },
  Q0076: { label: /travel/i, answer: band("travel_miles") },
  Q0078: { label: /travel/i, answer: band("travel_miles") },
  Q0133: { label: /working status/i, answer: option("work_status") },
  Q0142: { label: /security clearance/i, answer: option("clearance") },
  Q1002: { label: /qualifies you to work/i, answer: option("work_status") },
  Q1969: { label: /first name|forename/i, answer: text("first_name") },
  Q1970: { label: /last name|surname/i, answer: text("last_name") },
};

export const isKnown = (f: FormField) => /^(CV|COVER_)/.test(f.code) || !!KNOWN[f.code]?.label.test(f.label);

/** Saved answers to one-off questions, keyed by questionKey(). */
export type CustomAnswers = Record<string, string>;
export const questionKey = (f: Pick<FormField, "code" | "label">) => `${f.code}|${f.label}`;

export function planForm(fields: FormField[], profile: JobserveProfile, custom: CustomAnswers, coverLetter: string): FormPlan {
  const plan: FormPlan = { fills: [], missing: [], unknownOptional: [] };
  for (const field of fields) {
    if (field.code === "CV" || field.code === "COVER_FILE") continue; // the CV is attached by the client; the letter goes in the text box
    let value: string | null = null;
    if (field.code === "COVER_TEXT") value = coverLetter;
    else {
      const own = custom[questionKey(field)];
      if (own?.trim()) value = field.options ? pickOption(field.options, own) : own.trim();
      else if (isKnown(field)) value = KNOWN[field.code]!.answer(profile, field);
    }
    if (value) plan.fills.push({ field, value: field.maxLength ? value.slice(0, field.maxLength) : value });
    else if (field.required) plan.missing.push(field);
    else if (!isKnown(field)) plan.unknownOptional.push(field);
  }
  return plan;
}
