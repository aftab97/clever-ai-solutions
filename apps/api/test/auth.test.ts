// Bearer auth for /api/admin and /api/ops: admin token or the agent token (checked by its SHA-256 only).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const agent = "c".repeat(64);
process.env.ADMIN_TOKEN = "a".repeat(40);
process.env.VAPI_WEBHOOK_TOKEN = "b".repeat(40);
process.env.AGENT_TOKEN_SHA256 = createHash("sha256").update(agent).digest("hex");

const { bearerAllowed } = await import("../src/auth");

assert.equal(bearerAllowed(`Bearer ${"a".repeat(40)}`), true, "admin token works");
assert.equal(bearerAllowed(`Bearer ${agent}`), true, "agent token works");
assert.equal(bearerAllowed(`Bearer ${"a".repeat(39)}`), false);
assert.equal(bearerAllowed(`Bearer ${process.env.AGENT_TOKEN_SHA256}`), false, "the hash itself is not a token");
assert.equal(bearerAllowed(undefined), false);
assert.equal(bearerAllowed(""), false);
assert.equal(bearerAllowed(agent), false, "needs the Bearer prefix");
console.log("auth tests passed");
