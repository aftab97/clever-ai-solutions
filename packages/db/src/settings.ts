import { db } from "./client";

export async function getSetting<T>(key: string): Promise<T | null> {
  const rows = await db()<{ value: T }[]>`select value from app_settings where key = ${key}`;
  return rows[0]?.value ?? null;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await db()`
    insert into app_settings (key, value) values (${key}, ${db().json(value as never)})
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
}
