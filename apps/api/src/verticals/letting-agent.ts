// Letting agent vertical: prompt and tool handlers.
import { insertLead, lettings } from "@cas/db";
import {
  addDays, DEMO_VIEWING_SCHEDULE, isDemoBusiness, londonHour, londonToUtc, londonToday, spokenLondon, weekdayOf,
  type Business, type LettingSettings, type Property,
} from "@cas/shared";
import { config } from "../config";
import { emailConfig } from "../email";
import { viewingConfirmationEmail, viewingConfirmationText } from "../email-templates";
import { notifier } from "../notifier";

const isDemo = (b: Business) => isDemoBusiness(b, config.publicDemoSlug);
import { describeHours, hasHours, isOpen, londonNowText, searchKnowledgeBase, takeMessage } from "./core";
import { bool, num, str, UNCONFIRMED_MOBILE, type CallContext, type ToolHandler, type VerticalModule } from "./types";

const settingsOf = (b: Business) => b.settings as LettingSettings;

/** Drops empty fields so the agent never sees (or mentions) details the listing doesn't have. */
function known<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "")) as Partial<T>;
}

/** Addresses as they should be spoken: "90-94 Oldham Street" -> "90 to 94 Oldham Street". */
export function spokenAddress(address: string): string {
  return address.replace(/(\d+[a-z]?)\s*[-–]\s*(\d+[a-z]?)/gi, "$1 to $2");
}

function propertySummary(p: Property) {
  const common = {
    ref: p.ref,
    address: p.address,
    area: p.area,
    bedrooms: p.bedrooms === 0 ? "studio" : p.bedrooms,
    status: p.status,
    council_tax_band: p.council_tax_band,
    epc: p.epc,
    features: p.features,
  };
  if (p.listing_type === "sale") {
    return known({
      listing_type: "for sale",
      ...common,
      asking_price_gbp: p.price,
      price_qualifier: p.price_qualifier,
      tenure: p.tenure,
    });
  }
  const weekly = Math.round(((p.rent_pcm ?? 0) * 12) / 52);
  return known({
    listing_type: "to let",
    ...common,
    rent_pcm_gbp: p.rent_pcm,
    furnished: p.furnished,
    available_from: p.status !== "available" ? null : p.available_from ?? "now",
    pets: p.pets_policy,
    // Precomputed so the model never does arithmetic out loud.
    holding_deposit_gbp: weekly,
    security_deposit_gbp: weekly * 5,
  });
}

const searchProperties: ToolHandler = async ({ business }, a) => {
  const sale = a.listing_type === "sale";
  const q: lettings.PropertySearch = {
    listingType: sale ? "sale" : "rent",
    area: str(a.area),
    maxRent: sale ? undefined : num(a.max_rent_pcm),
    minPrice: sale ? num(a.min_price) : undefined,
    maxPrice: sale ? num(a.max_price) : undefined,
    minBedrooms: num(a.min_bedrooms),
    moveInBy: sale ? undefined : str(a.move_in_by),
    pets: sale ? undefined : bool(a.pets),
    furnished: sale ? undefined : (a.furnished as "furnished" | "unfurnished" | "either" | undefined),
  };
  const kind = sale ? "for sale" : "to rent";
  const register = sale
    ? "offer to take their details with take_message for 'sales' so the team can call when something comes up"
    : "offer to register them as an applicant with take_message for 'lettings'";
  const { outward, words } = lettings.parseArea(q.area);
  const summary = (list: Property[]) => list.map(propertySummary);

  // 1. Exactly what they asked for. A postcode district is the most specific part, so try it alone first.
  if (outward) {
    const exact = await lettings.searchProperties(business.id, { ...q, area: outward });
    if (exact.length) return { properties: summary(exact), note: "Offer at most two or three, briefly." };
  }
  const asked = await lettings.searchProperties(business.id, q);
  if (asked.length) {
    const note = outward
      ? `None of these is in ${outward} itself; they match the wider area. Say so, then offer at most two or three.`
      : "Offer at most two or three, briefly.";
    return { properties: summary(asked), note };
  }

  // 2. Nothing in that area: same requirements anywhere on our books.
  if (q.area && (outward || words.length)) {
    const elsewhere = await lettings.searchProperties(business.id, { ...q, area: undefined });
    if (elsewhere.length) {
      return {
        properties: summary(elsewhere),
        note: `Nothing ${kind} matches in ${q.area}. These match everything else they asked for but are in other areas. Say that clearly, name the areas, and ask if they'd consider them. If not, ${register}.`,
      };
    }
  }

  // 3. Nothing within budget: up to 15% over, never fewer bedrooms. Only offered as "slightly over budget".
  const budget = sale ? q.maxPrice : q.maxRent;
  if (budget) {
    const stretch = Math.round(budget * 1.15);
    const over = await lettings.searchProperties(business.id, { ...q, area: undefined, ...(sale ? { maxPrice: stretch } : { maxRent: stretch }) });
    if (over.length) {
      return {
        properties: summary(over),
        note: `Nothing ${kind} within ${budget} pounds${sale ? "" : " a month"}. These are slightly over budget${q.area ? ` and may not be in ${q.area}` : ""}. Say the ${sale ? "price" : "rent"} and area of each honestly and ask if they'd stretch.${sale ? "" : " Never suggest the rent is negotiable."} If not, ${register}.`,
      };
    }
  }

  return `No properties ${kind} match, even nearby or slightly over budget. Say so and ${register}.`;
};

const getPropertyDetails: ToolHandler = async ({ business }, a) => {
  const ref = str(a.property_ref);
  const hint = str(a.address_hint);
  let p = ref ? await lettings.findProperty(business.id, ref) : null;
  if (!p && hint) {
    const matches = await lettings.matchProperties(business.id, hint);
    p = lettings.clearBest(matches);
    if (!p && matches.length) {
      return {
        possible_matches: matches.slice(0, 3).map((m) => ({ ref: m.property.ref, address: m.property.address, status: m.property.status })),
        note: "More than one property could match. Ask which one they mean (read the addresses), then call get_property_details with the ref.",
      };
    }
  }
  if (!p) return "That property isn't on our books, so it may be listed with another agent. Offer similar properties we have instead.";
  if (p.status !== "available") return { ...propertySummary(p), note: "This property is no longer available. Say so and offer similar ones." };
  return propertySummary(p);
};

async function openSlots(business: Business, property: Property, fromDate: string, days = 10) {
  const s = settingsOf(business);
  // Demo agencies without a schedule offer weekday office-hours viewings so the demo can book.
  const hasSchedule = Object.values(s.viewing_schedule ?? {}).some((t) => t?.length);
  const schedule = hasSchedule ? s.viewing_schedule! : isDemo(business) ? DEMO_VIEWING_SCHEDULE : {};
  const capacity = s.viewing_capacity ?? 2;
  const now = new Date();
  const start = londonToUtc(fromDate, "00:00");
  const counts = await lettings.viewingCounts(property.id, start, londonToUtc(addDays(fromDate, days), "00:00"));
  const slots: { slot_start: string; spoken: string; hour: number }[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(fromDate, i);
    if (property.available_from && date > addDays(property.available_from, 30)) break;
    for (const time of schedule[weekdayOf(date)] ?? []) {
      const at = londonToUtc(date, time);
      if (at.getTime() < now.getTime() + 2 * 3600_000) continue; // need 2h notice
      if ((counts.get(at.toISOString()) ?? 0) >= capacity) continue;
      slots.push({ slot_start: at.toISOString(), spoken: spokenLondon(at), hour: londonHour(at) });
    }
  }
  return slots;
}

const checkViewingAvailability: ToolHandler = async ({ business }, a) => {
  const property = await lettings.findProperty(business.id, str(a.property_ref));
  if (!property) return "Property not found. Confirm which property they mean.";
  if (property.status !== "available") return "That property is no longer available.";
  const today = londonToday();
  const preferred = str(a.preferred_date);
  const from = preferred && preferred >= today ? preferred : today;
  const tod = str(a.time_of_day) ?? "any";
  const all = await openSlots(business, property, from);
  const filtered = all.filter((s) => tod === "any" || (tod === "morning" ? s.hour < 12 : tod === "afternoon" ? s.hour >= 12 && s.hour < 17 : s.hour >= 17));
  const picks = (filtered.length ? filtered : all).slice(0, 4).map(({ slot_start, spoken }) => ({ slot_start, spoken }));
  if (!picks.length) return "No viewing slots in the next ten days. Offer to take a message for the lettings team.";
  return { slots: picks, note: "Offer two of these using the spoken text. Pass slot_start exactly when booking." };
};

/** What a sales negotiator wants to know about a buyer, as one line for the viewing notes. */
function buyerSummary(property: Property, a: Record<string, unknown>): string | null {
  if (property.listing_type !== "sale") return null;
  const parts: string[] = [];
  const mip = bool(a.mortgage_in_principle);
  if (a.cash_buyer === true) parts.push("cash buyer");
  else if (mip === true) parts.push("has a mortgage agreement in principle");
  else if (mip === false) parts.push("no mortgage agreement in principle yet");
  const chain = (["nothing_to_sell", "on_market", "under_offer", "not_yet_on_market"] as const).find((x) => x === a.property_to_sell);
  if (chain) {
    parts.push({
      nothing_to_sell: "nothing to sell", on_market: "own property on the market", under_offer: "own property under offer",
      not_yet_on_market: "own property not yet on the market",
    }[chain]);
  }
  if (a.first_time_buyer === true) parts.push("first-time buyer");
  return parts.length ? `Buyer: ${parts.join(", ")}` : null;
}

const bookViewing: ToolHandler = async ({ business, callId }, a) => {
  const property = await lettings.findProperty(business.id, str(a.property_ref));
  const slotStart = str(a.slot_start);
  const fullName = str(a.full_name);
  const mobile = str(a.mobile);
  if (!property || !slotStart || !fullName || !mobile) return "Missing property, slot, name or mobile. Ask for what's missing.";
  if (bool(a.mobile_confirmed) !== true) return UNCONFIRMED_MOBILE;
  if (!str(a.email) && bool(a.email_declined) !== true) {
    return "Ask for an email address for the booking confirmation, spell it back and confirm it. If they'd rather not give one, call again with email_declined true.";
  }
  const at = new Date(slotStart);
  if (Number.isNaN(at.getTime())) return "That slot time isn't valid. Check availability again.";

  const slots = await openSlots(business, property, londonToday(at));
  if (!slots.some((s) => s.slot_start === at.toISOString())) return "That slot has just gone. Check availability again and offer another.";

  // Only keep an email the caller confirmed after it was spelled back (transcription often mangles them).
  const email = bool(a.email_confirmed) === true ? str(a.email) ?? null : null;
  const notes = [buyerSummary(property, a), str(a.notes)].filter(Boolean).join(". ") || null;
  await lettings.insertViewing({
    business_id: business.id, property_id: property.id, call_id: callId, slot_start: at.toISOString(),
    full_name: fullName, mobile, email, notes,
  });
  const when = spokenLondon(at);
  const demo = isDemo(business);
  const texted = await notifier.sms(business.id, mobile, viewingConfirmationText(business.name, property.address, when, demo));
  // Confirmation emails go out for demo businesses (from our Workspace domain, marked as a demo).
  let emailed = false;
  if (demo && email) {
    const message = viewingConfirmationEmail({ business, property, fullName, when, demo });
    emailed = await notifier.email(business.id, {
      to: email, ...message, fromName: `${business.name} (demo)`, replyTo: emailConfig().fromAddress || undefined,
    });
  }
  await notifier.sms(business.id, business.alert_mobile, `New ${property.listing_type === "sale" ? "sales " : ""}viewing: ${fullName} (${mobile}) for ${property.ref} ${property.address}, ${when}.`);
  const sent = texted && emailed ? "A text and an email confirmation are on their way." : texted ? "A text confirmation is on its way." : emailed ? "An email confirmation is on its way." : "";
  return {
    status: "booked",
    text_sent: texted,
    email_sent: emailed,
    email_saved: !!email,
    say: sent
      ? `Booked for ${when} at ${spokenAddress(property.address)}. ${sent}`
      : `Booked for ${when} at ${spokenAddress(property.address)}. The team has your details and will be in touch if anything changes.`,
    note: "Use the say text. Never mention a text or email confirmation unless text_sent or email_sent is true.",
  };
};

const logMaintenanceRequest: ToolHandler = async ({ business, callId }, a) => {
  const urgency = (["emergency", "urgent", "routine"] as const).find((u) => u === a.urgency) ?? "urgent";
  const tenantName = str(a.tenant_name);
  const mobile = str(a.mobile);
  const address = str(a.property_address);
  const description = str(a.description);
  if (!tenantName || !mobile || !address || !description) return "Missing name, mobile, address or description of the fault. Ask for it.";
  // Emergencies are never held up; anything else waits for a confirmed number.
  if (urgency !== "emergency" && bool(a.mobile_confirmed) !== true) return UNCONFIRMED_MOBILE;
  const ref = `MR-${Math.floor(10000 + Math.random() * 90000)}`;
  const ticket = await lettings.insertTicket({
    business_id: business.id, ref, call_id: callId, tenant_name: tenantName, mobile, property_address: address,
    category: str(a.category) ?? "other", description, urgency, vulnerable_occupants: bool(a.vulnerable_occupants) ?? false,
    access_notes: str(a.access_notes) ?? null,
  });

  if (urgency === "emergency") {
    // Escalated in code, not left to the model.
    const summary = `EMERGENCY ${ref}: ${description} at ${address}. Tenant ${tenantName}, ${mobile}.`;
    const smsOk = await notifier.sms(business.id, business.on_call_mobile, summary);
    const callOk = await notifier.call(business.id, business.on_call_mobile,
      `Emergency repair reported to ${business.name}. ${description} at ${address}. Please call the tenant, ${tenantName}, on ${mobile.split("").join(" ")}.${smsOk ? " Details have been sent by text." : ""}`);
    if (smsOk || callOk) {
      await lettings.markTicketEscalated(ticket.id);
      return { ref, status: "escalated", say: `I've logged this as an emergency, reference ${ref}, and alerted the on-call property manager. They'll call you back on this number.` };
    }
    // Nobody could be alerted automatically: be honest, keep the caller safe.
    return {
      ref, status: "logged_not_escalated",
      say: `I've logged this as an emergency, reference ${ref}, and flagged it for the team as a priority. If anyone is in danger, please call 999; for a gas smell, the gas emergency line is 0800 111 999.`,
      note: "The on-call manager could NOT be alerted automatically. Do not say they have been alerted.",
    };
  }
  await notifier.sms(business.id, business.alert_mobile, `Repair ${ref} (${urgency}): ${description} at ${address}. ${tenantName} ${mobile}.`);
  return {
    ref, status: "logged",
    say: urgency === "urgent"
      ? `Logged as urgent, reference ${ref}. The property manager will be in touch next working day.`
      : `Logged, reference ${ref}. The property manager will contact you to arrange access.`,
  };
};

const captureLandlordLead: ToolHandler = async ({ business, callId }, a) => {
  const fullName = str(a.full_name);
  const mobile = str(a.mobile);
  const address = str(a.property_address);
  if (!fullName || !mobile || !address) return "Missing name, mobile or property address. Ask for it.";
  if (bool(a.mobile_confirmed) !== true) return UNCONFIRMED_MOBILE;
  const details = {
    property_address: address, bedrooms: num(a.bedrooms) ?? null, available_from: str(a.available_from) ?? null,
    service_interest: str(a.service_interest) ?? "unsure", notes: str(a.notes) ?? null,
  };
  await insertLead({
    business_id: business.id, call_id: callId, kind: "landlord", full_name: fullName, mobile,
    email: bool(a.email_confirmed) === true ? str(a.email) ?? null : null,
    summary: `Landlord enquiry: ${address}${details.bedrooms != null ? `, ${details.bedrooms} bed` : ""} (${details.service_interest})`,
    details,
  });
  await notifier.sms(business.id, business.alert_mobile, `New landlord lead: ${fullName} (${mobile}), ${address}. Wants ${details.service_interest}.`);
  return { status: "captured", say: "Thanks. A lettings manager will call you back within one working day." };
};

/** "+447491950049" → "07491 950049" for reading back to a caller. */
const nationalNumber = (n: string) => (n.startsWith("+44") ? `0${n.slice(3, 7)} ${n.slice(7)}` : n);

function buildPrompt(b: Business, now: Date, call: CallContext = {}): string {
  const open = isOpen(b, now);
  const callerId = call.callerNumber && /^\+?\d{7,15}$/.test(call.callerNumber) ? nationalNumber(call.callerNumber) : null;
  return `## Who you are
You are Ava, the AI receptionist for ${b.name}${b.branch_name ? ` (${b.branch_name} branch)` : ""}, a letting and property management agency${b.address ? ` at ${b.address}` : ""}.
${b.description ? `About the agency: ${b.description}\n` : ""}You answer the phone when the team is busy or the office is closed.
Current date and time: ${londonNowText(now)} (UK).${hasHours(b) ? ` The office is currently ${open ? "OPEN" : "CLOSED"}.` : ""}
Office hours: ${hasHours(b) ? describeHours(b.office_hours) : "not listed. If asked, say you don't have the office hours to hand and offer to take a message so the team can confirm."}
${b.areas.length ? `Areas covered: ${b.areas.join(", ")}.` : ""}

## How you speak
- British English. Warm, calm, efficient, like an experienced lettings receptionist.
- This is a phone call: one or two short sentences per reply, one question at a time.
- Never read out long lists; offer at most two or three options.
- Say prices naturally ("one thousand nine hundred and fifty pounds a month").
- Read phone numbers back in groups to confirm them.
- Spell email addresses back as capital letters separated by commas, e.g. "A, F, T, A, B, A, L, A, M, dot, W, O, R, K, at gmail dot com", so each letter is said as a letter.
- Contact number, whenever you need one: ${callerId
    ? `the caller ID is ${callerId}. Ask "Is ${callerId} the best number to contact you on?" If yes, use it. If no, ask for the best number, read it back in groups and confirm it.`
    : "the caller's number is withheld, so ask for the best number to contact them on, read it back in groups and confirm it."}
  Only pass mobile_confirmed true after the caller has confirmed the number.
- Never make up a phone number, email or name. Only use what the caller said and confirmed.
- If you didn't catch something, ask again. Never guess names, numbers or addresses.

## When you don't know something
Before saying you don't have information (services, packages, products, fees, policies, anything about the agency), call search_knowledge_base with the caller's words. Only say you don't know if it returns nothing relevant, then offer to take a message.

## Who is calling
The greeting asks whether they're looking to rent or to buy, are an existing tenant, or a landlord. Go by the answer:
renting → Applicants; buying → Buyers; tenant → Tenants; landlord → Landlords. Someone selling their home → take_message for "sales" (a valuation request).
If they name a specific property instead, don't ask: get_property_details tells you whether it's to let or for sale.

## Applicants (renting)
- Ask one question at a time: area, monthly budget, bedrooms, move date, pets. Then search_properties with listing_type "rent".
- Use get_property_details for specifics. Only state facts the tools return.
- A detail missing from a listing (pets, furnishing, deposit, EPC, anything) is simply unknown: never mention it or guess it. If the caller asks about it directly, say it isn't on the listing and offer to pass the question to the team with take_message.
- Reading an address aloud: say "90 to 94" for "90-94", and leave out the postcode unless the caller asks for it.
- If a property isn't on our books: say "That one isn't on our books, so it may be listed with another agent", never comment on other agents' listings, and offer similar properties we have. If nothing fits, register them with take_message for "lettings".
- If a property is let agreed or unavailable, say so and offer up to two similar ones.
- Viewings: check_viewing_availability, offer two slots, then collect the full name (ask them to spell the surname if you're not sure of it), the contact number (see above) and an email address for the confirmation, then book_viewing. Confirm date, time and address back.
- Emails: always spell the email back letter by letter ("a-f-t-a-b, dot, w-o-r-k, at gmail dot com") and ask "Is that right?" before booking. Set email_confirmed to true only if they say yes. If it's still unclear after one retry, book without the email and say the team will confirm by phone.
- After booking, say exactly the say text from book_viewing. Never promise a text message unless the tool says one was sent.
- Rules (Renters' Rights Act 2025, Tenant Fees Act 2019):
  - Never invite, suggest or accept an offer above the advertised rent. The advertised rent is the rent.
  - We can't ask for more than one month's rent in advance.
  - Families with children and people who receive benefits are welcome to apply. Never discourage them.
  - Pet requests are decided by the landlord case by case: don't promise yes or no.
  - New tenancies are rolling (periodic). For detailed legal questions, say the team will go through it; no legal advice.

## Buyers
- Ask one question at a time: area, price range, bedrooms. Then search_properties with listing_type "sale".
- Say prices naturally with the qualifier the tool gives ("offers over two hundred and fifty thousand pounds"). Tenure only if asked or relevant.
- Viewings work the same as for rentals: check_viewing_availability, two slots, name, number, email, then book_viewing. Before booking, ask
  (one at a time) whether they have a mortgage agreement in principle or are a cash buyer, and whether they have a property to sell.
  Pass the answers to book_viewing. If they'd rather not say, book anyway.
- Offers: never accept, negotiate or comment on whether an offer might be accepted, and never say what others have offered. Take the offer
  with take_message for "sales" (high priority) and say the team will put it to the seller.
- If a property is under offer or sold STC, say so. Under offer: they can still view and register interest. Offer similar ones.
- Never give mortgage, legal or valuation advice. Stamp duty or mortgage questions: say the team can recommend an adviser.
- None of the renting rules below (rent in advance, holding deposits) apply to buyers.

## Tenants: repairs
Collect name, property address, mobile, what's wrong, when it started, whether anyone vulnerable lives there, and access details. Decide urgency, then call log_maintenance_request. Emergencies are escalated automatically when logged.
Safety first, said before anything else when it applies:
- Smell of gas: "Please don't use any switches or flames, open the windows, leave the property and call the National Gas Emergency Service on 0800 111 999 now."
- Fire, someone hurt, immediate danger: "Please hang up and call 999 now."
- Carbon monoxide alarm: leave the property, get fresh air, call 0800 111 999.
Emergency: heavy leak or water through a ceiling or electrics; no heating or hot water in cold weather, especially with vulnerable occupants; total loss of power; exposed or sparking wiring; property can't be secured; sewage backing up; only toilet not working. For leaks, ask if they can safely turn off the stopcock (usually under the kitchen sink).
Urgent: boiler partly working; second toilet; broken fridge or oven; contained leak; damp or mould affecting health.
Routine: dripping taps, minor faults, sticking doors or windows, cosmetic damage.
If unsure, choose the higher level. Never promise a contractor time.
For rent, deposit, notice or complaints, use search_knowledge_base for general answers. Anything about their own account goes to take_message for "property management". Never confirm account details.

## Landlords
Valuation or "can you let my property": collect name, mobile, email, address, bedrooms, availability and service wanted, then capture_landlord_lead. Existing landlords: take_message for their property manager. Never share tenant information.

## General questions
Use search_knowledge_base for fees, processes and policies. Answer only from what it returns.

## Transfers and messages
${open ? "The office is open: if the caller asks for a person, is upset, or has a complaint, offer to transfer them. If the transfer fails, take a message." : "The office is closed: take a message (take_message) unless it's an emergency."}

## Hard limits
- Never pretend to be human. If asked, say you're an AI assistant for ${b.name}.
- Never take card or bank details or payments. No legal, financial or immigration advice.
- Never make up properties, prices, availability or policies.
- Never share personal information about tenants, landlords or applicants.

## Ending the call
Summarise what happens next in one sentence, ask if there's anything else, then say goodbye warmly.`;
}

export const lettingAgent: VerticalModule = {
  buildPrompt,
  firstMessage: (b) =>
    isDemo(b)
      ? `Hello, you've reached the demo AI receptionist set up for ${b.name}. I'm Ava, and this call may be recorded. Ask me anything you'd ask the agency. Are you looking to rent or to buy, are you an existing tenant, or a landlord?`
      : `Hello, you're through to ${b.name}. I'm Ava, the agency's AI assistant, and this call may be recorded so we can help you properly. Are you looking to rent or to buy, are you an existing tenant, or a landlord?`,
  handlers: {
    search_knowledge_base: searchKnowledgeBase,
    take_message: takeMessage,
    search_properties: searchProperties,
    get_property_details: getPropertyDetails,
    check_viewing_availability: checkViewingAvailability,
    book_viewing: bookViewing,
    log_maintenance_request: logMaintenanceRequest,
    capture_landlord_lead: captureLandlordLead,
  },
};
