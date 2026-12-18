// Bearer auth for /api/admin and /api/ops: Aftab's ADMIN_TOKEN, or the agent token Claude uses.
// The agent token itself never reaches the server: only its SHA-256 (AGENT_TOKEN_SHA256, a plain
// Terraform setting), so it can be revoked by blanking or changing that hash in Terraform.
import { createHash, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";

const sha256 = (v: string) => createHash("sha256").update(v).digest();

function same(a: Buffer, b: Buffer) {
  return a.length === b.length && timingSafeEqual(a, b);
}

export function bearerAllowed(header: string | undefined): boolean {
  const m = header?.match(/^Bearer\s+(.+)$/);
  if (!m) return false;
  const given = sha256((m[1] ?? "").trim());
  if (config.adminToken && same(given, sha256(config.adminToken))) return true;
  const agent = config.agentTokenSha256;
  return !!agent && /^[a-f0-9]{64}$/.test(agent) && same(given, Buffer.from(agent, "hex"));
}
