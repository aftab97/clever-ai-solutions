import postgres from "postgres";
import { requireEnv } from "@cas/shared";

export type Sql = postgres.Sql;

let instance: Sql | undefined;

/** Shared Postgres connection pool. Reads DATABASE_URL on first use. */
export function db(): Sql {
  if (!instance) {
    instance = postgres(requireEnv("DATABASE_URL"), {
      max: Number(process.env.DB_POOL_SIZE ?? 5),
      idle_timeout: 30,
      // Supabase's pooler (port 6543) runs in transaction mode, which doesn't support prepared statements.
      prepare: !requireEnv("DATABASE_URL").includes(":6543"),
      // Keep `date` columns as plain "YYYY-MM-DD" strings (no timezone shifts); timestamps stay Dates → ISO.
      types: {
        date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
      },
    });
  }
  return instance;
}

export async function closeDb(): Promise<void> {
  if (instance) {
    await instance.end({ timeout: 5 });
    instance = undefined;
  }
}

/** pgvector literal for a number array, e.g. "[0.1,0.2]". */
export function toVector(values: number[]): string {
  return `[${values.join(",")}]`;
}
