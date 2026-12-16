import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** Load the nearest .env (walking up from cwd) into process.env. No-op in production or if none exists. */
export function loadEnv(): void {
  if (process.env.NODE_ENV === "production") return;
  let dir = process.cwd();
  for (let i = 0; i < 5; i++) {
    const candidate = join(dir, ".env");
    if (existsSync(candidate)) {
      try {
        process.loadEnvFile(candidate);
      } catch {
        // ignore malformed .env; explicit env vars still apply
      }
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}
