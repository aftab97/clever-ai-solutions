import type { Business, BusinessInput, PhoneNumber, PhoneNumberPurpose } from "@cas/shared";
import { db } from "./client";
import { INACTIVE_DAYS } from "@cas/shared";

const json = (value: unknown) => db().json(value as Parameters<ReturnType<typeof db>["json"]>[0]);

export async function listBusinesses(): Promise<Business[]> {
  return db()<Business[]>`select * from businesses order by created_at desc`;
}

export async function getBusiness(id: string): Promise<Business | null> {
  const rows = await db()<Business[]>`select * from businesses where id = ${id}`;
  return rows[0] ?? null;
}

export async function getBusinessBySlug(slug: string): Promise<Business | null> {
  const rows = await db()<Business[]>`select * from businesses where slug = ${slug}`;
  return rows[0] ?? null;
}

export async function createBusiness(input: BusinessInput): Promise<Business> {
  const rows = await db()<Business[]>`
    insert into businesses (slug, name, vertical, branch_name, address, phone, email, areas, website, office_hours,
      on_call_mobile, alert_mobile, alert_email, settings, description, custom_items, status, demo_expires_at)
    values (${input.slug}, ${input.name}, ${input.vertical}, ${input.branch_name ?? null}, ${input.address ?? null},
      ${input.phone ?? null}, ${input.email ?? null},
      ${input.areas ?? []}, ${input.website ?? null}, ${json(input.office_hours ?? {})},
      ${input.on_call_mobile ?? null}, ${input.alert_mobile ?? null}, ${input.alert_email ?? null},
      ${json(input.settings ?? {})}, ${input.description ?? null}, ${json(input.custom_items ?? [])},
      ${input.status ?? "demo"}, ${input.demo_expires_at ?? null})
    returning *`;
  return rows[0]!;
}

const UPDATABLE = [
  "name", "branch_name", "address", "phone", "email", "areas", "website", "office_hours", "on_call_mobile",
  "alert_mobile", "alert_email", "settings", "description", "custom_items", "status", "demo_expires_at", "voice_cap_usd",
] as const;

export async function updateBusiness(id: string, patch: Partial<BusinessInput>): Promise<Business | null> {
  const current = await getBusiness(id);
  if (!current) return null;
  const next = { ...current } as Record<string, unknown>;
  for (const key of UPDATABLE) if (key in patch) next[key] = (patch as Record<string, unknown>)[key];
  const rows = await db()<Business[]>`
    update businesses set
      name = ${next.name as string}, branch_name = ${next.branch_name as string | null},
      address = ${next.address as string | null}, areas = ${next.areas as string[]},
      phone = ${next.phone as string | null}, email = ${next.email as string | null},
      website = ${next.website as string | null}, office_hours = ${json(next.office_hours)},
      on_call_mobile = ${next.on_call_mobile as string | null}, alert_mobile = ${next.alert_mobile as string | null},
      alert_email = ${next.alert_email as string | null}, settings = ${json(next.settings)},
      description = ${next.description as string | null}, custom_items = ${json(next.custom_items)},
      status = ${next.status as string}, demo_expires_at = ${next.demo_expires_at as string | null},
      voice_cap_usd = ${next.voice_cap_usd == null ? null : String(next.voice_cap_usd)},
      updated_at = now()
    where id = ${id}
    returning *`;
  // One end date for a demo: moving the business's demo date moves its demo number's date too, so the number
  // isn't reclaimed as "demo expired" while the demo (and its portal link) is still running.
  if ("demo_expires_at" in patch) {
    await db()`update phone_numbers set expires_at = ${next.demo_expires_at as string | null}
      where business_id = ${id} and purpose = 'demo'`;
  }
  return rows[0] ?? null;
}

// ------------------------------------------------------------------ phone numbers

export async function listPhoneNumbers(): Promise<PhoneNumber[]> {
  return db()<PhoneNumber[]>`
    select p.*, b.name as business_name, b.status as business_status
    from phone_numbers p left join businesses b on b.id = p.business_id
    order by p.purpose, p.last_called_at desc nulls last, p.number`;
}

export async function addPhoneNumber(input: {
  number: string;
  purpose: PhoneNumberPurpose;
  vapi_phone_number_id?: string | null;
  label?: string | null;
}): Promise<PhoneNumber> {
  const rows = await db()<PhoneNumber[]>`
    insert into phone_numbers (number, purpose, vapi_phone_number_id, label)
    values (${input.number}, ${input.purpose}, ${input.vapi_phone_number_id ?? null}, ${input.label ?? null})
    returning *`;
  return rows[0]!;
}

/** Point a number at a business (or release it with businessId = null). Demo numbers can expire. */
export async function assignPhoneNumber(
  number: string,
  businessId: string | null,
  expiresAt: string | null,
  purpose?: PhoneNumberPurpose,
): Promise<PhoneNumber | null> {
  // Only demo numbers expire; client and website-demo lines are never reclaimed.
  const expires = businessId && (purpose ?? "demo") === "demo" ? expiresAt : null;
  const rows = await db()<PhoneNumber[]>`
    update phone_numbers
    set business_id = ${businessId},
        assigned_at = ${businessId ? new Date().toISOString() : null},
        expires_at = ${expires},
        purpose = coalesce(${purpose ?? null}, purpose)
    where number = ${number}
    returning *`;
  return rows[0] ?? null;
}

/** Remove a placeholder number from the pool. Real Twilio numbers are never deleted here (release them instead). */
export async function deletePhoneNumber(number: string): Promise<boolean> {
  const rows = await db()`delete from phone_numbers where number = ${number} and twilio_sid is null returning number`;
  return rows.length > 0;
}

/**
 * Find which business a call is for, from the number that was called (or Vapi's phone number id).
 * Unassigned, expired or inactive numbers fall back to the public demo business.
 */
export async function resolveBusinessForCall(
  calledNumber: string | null,
  vapiPhoneNumberId: string | null,
  fallbackSlug: string,
): Promise<Business | null> {
  const rows = await db()<(PhoneNumber & { b_id: string | null })[]>`
    select p.*, b.id as b_id
    from phone_numbers p
    left join businesses b on b.id = p.business_id
      and b.status <> 'inactive'
      and (b.demo_expires_at is null or b.demo_expires_at > now())
    where (${calledNumber}::text is not null and p.number = ${calledNumber})
       or (${vapiPhoneNumberId}::text is not null and p.vapi_phone_number_id = ${vapiPhoneNumberId})
    limit 1`;
  const row = rows[0];
  const expired = row?.expires_at ? new Date(row.expires_at) < new Date() : false;
  if (row?.b_id && !expired) return getBusiness(row.b_id);
  return getBusinessBySlug(fallbackSlug);
}

/** Add numbers found on the Twilio account to the pool (new ones become unassigned demo numbers). */
export async function upsertSyncedNumber(number: string, twilioSid: string, label: string | null): Promise<"added" | "known"> {
  const rows = await db()<{ inserted: boolean }[]>`
    insert into phone_numbers (number, twilio_sid, purpose, label) values (${number}, ${twilioSid}, 'demo', ${label})
    on conflict (number) do update set twilio_sid = excluded.twilio_sid
    returning (xmax = 0) as inserted`;
  return rows[0]?.inserted ? "added" : "known";
}

export async function setVapiPhoneNumberId(number: string, vapiId: string): Promise<void> {
  await db()`update phone_numbers set vapi_phone_number_id = ${vapiId} where number = ${number}`;
}

export async function numbersForBusiness(businessId: string): Promise<PhoneNumber[]> {
  return db()<PhoneNumber[]>`select * from phone_numbers where business_id = ${businessId}`;
}

/** Record an incoming call on a number (called on every assistant-request). */
export async function recordNumberCall(calledNumber: string | null, vapiPhoneNumberId: string | null): Promise<void> {
  if (!calledNumber && !vapiPhoneNumberId) return;
  await db()`
    update phone_numbers set last_called_at = now(), call_count = call_count + 1
    where (${calledNumber}::text is not null and number = ${calledNumber})
       or (${vapiPhoneNumberId}::text is not null and vapi_phone_number_id = ${vapiPhoneNumberId})`;
}

export { INACTIVE_DAYS };

/**
 * Claim a number for a business, atomically. Preference order:
 *   1. never-assigned / released pool numbers
 *   2. demo numbers whose demo has expired
 *   3. demo numbers with no calls for INACTIVE_DAYS+ days (reclaimed from that prospect; oldest first)
 * Client numbers and the public demo line are never reclaimed. Only numbers registered with Vapi qualify.
 */
export async function claimFreeNumber(
  businessId: string,
  purpose: "client" | "demo",
  expiresAt: string | null,
): Promise<(PhoneNumber & { reclaimed_from: string | null; reason: string }) | null> {
  return db().begin(async (tx) => {
    const candidates = await tx<(PhoneNumber & { reason: string; previous_name: string | null })[]>`
      select p.*, b.name as previous_name,
        case
          when p.business_id is null then 'unused'
          when p.expires_at is not null and p.expires_at < now() then 'demo expired'
          else 'inactive ' || ${INACTIVE_DAYS} || '+ days'
        end as reason
      from phone_numbers p
      left join businesses b on b.id = p.business_id
      where p.vapi_phone_number_id is not null
        and p.purpose <> 'public_demo'
        and (p.business_id is distinct from ${businessId})
        and (
          p.business_id is null
          or (p.purpose = 'demo' and p.expires_at is not null and p.expires_at < now())
          or (p.purpose = 'demo' and coalesce(p.last_called_at, p.assigned_at, p.created_at) < now() - make_interval(days => ${INACTIVE_DAYS}))
        )
      order by
        case when p.business_id is null then 0 when p.expires_at < now() then 1 else 2 end,
        coalesce(p.last_called_at, p.assigned_at, p.created_at) asc
      limit 1
      for update of p skip locked`;
    const pick = candidates[0];
    if (!pick) return null;
    const rows = await tx<PhoneNumber[]>`
      update phone_numbers set business_id = ${businessId}, purpose = ${purpose}, assigned_at = now(), expires_at = ${expiresAt}
      where number = ${pick.number} returning *`;
    return { ...rows[0]!, reclaimed_from: pick.business_id ? pick.previous_name : null, reason: pick.reason };
  });
}
