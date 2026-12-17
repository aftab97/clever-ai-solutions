// Ops endpoints: redaction rules, public/locked access, and that sources fail soft.
// Run: pnpm --filter @cas/api test (needs DATABASE_URL, like the other tests).
import assert from "node:assert/strict";

process.env.OPS_PUBLIC = "true";
process.env.OPS_REDACT = "false";
process.env.ADMIN_TOKEN = "a".repeat(40);
process.env.VAPI_WEBHOOK_TOKEN = "b".repeat(40);
delete process.env.VAPI_API_KEY;
delete process.env.TWILIO_ACCOUNT_SID;

const { scrub, scrubText, maskNumber } = await import("../src/ops/redact");

// ---- redaction
const cases: [string, string][] = [
  ["caller +447700900123 asked", "caller •••123 asked"],
  ["call me on 07700 900123", "call me on •••123"],
  ["office 020 7946 0123", "office •••123"],
  ["email jane.doe@example.com", "email •••@example.com"],
  ["postcode N16 8AB please", "postcode N16 ••• please"],
  ["url postgresql://postgres.x:pw@host:6543/postgres", "url [redacted-db-url]"],
  ["Authorization: Bearer abc.def", "Authorization: Bearer [redacted]"],
  ["key sk-proj-abcdefghijklmnop1234", "key [redacted-key]"],
  [`token ${"f".repeat(64)}`, "token [redacted-token]"],
  ["at 2026-12-17T11:28:55Z took 1234 ms", "at 2026-12-17T11:28:55Z took 1234 ms"],
  ["twilio CA35a106029683e0912f8005b7ebc9ce69 ok", "twilio CA35a106029683e0912f8005b7ebc9ce69 ok"],
  ["vapi id 3f2a9c1e-7b4d-4e8a-9c0b-1d2e3f4a5b6c", "vapi id 3f2a9c1e-7b4d-4e8a-9c0b-1d2e3f4a5b6c"],
];
for (const [input, expected] of cases) assert.equal(scrubText(input), expected, input);

const scrubbed = scrub({
  message: "tool book_viewing ok",
  transcript: "AI: Hello. User: I'm Jane, 07700 900123",
  args: { name: "Jane", phone: "07700900123" },
  nested: { customer: { number: "+447700900123" }, note: "ring +447700900123", ok: true, n: 3 },
});
assert.deepEqual(scrubbed, { message: "tool book_viewing ok", nested: { note: "ring •••123", ok: true, n: 3 } });
assert.equal(maskNumber("+447700900123"), "•••123");
assert.equal(maskNumber(null), null);
console.log("✓ redacted mode");

// Raw mode: personal data kept, secrets still masked
assert.equal(scrubText("caller +447700900123 at jane@example.com", "raw"), "caller +447700900123 at jane@example.com");
assert.equal(scrubText("db postgresql://u:pw@h:5432/p key sk-proj-abcdefghijklmnop1234", "raw"), "db [redacted-db-url] key [redacted-key]");
assert.deepEqual(
  scrub({ transcript: "User: 07700 900123", args: { phone: "07700900123" }, authorization: "Bearer x", nested: { apiKey: "k", ok: 1 } }, "raw"),
  { transcript: "User: 07700 900123", args: { phone: "07700900123" }, nested: { ok: 1 } },
);
assert.deepEqual(scrub({ at: new Date("2026-12-17T16:00:00Z") }, "raw"), { at: "2026-12-17T16:00:00.000Z" });
console.log("✓ raw mode (secrets still masked)");

// ---- endpoints
const { buildApp } = await import("../src/app");
const app = await buildApp();

const index = await app.inject({ method: "GET", url: "/api/ops" });
assert.equal(index.statusCode, 200, index.body);
assert.equal(index.headers["cache-control"], "no-store");

const status = await app.inject({ method: "GET", url: "/api/ops/status" });
assert.equal(status.statusCode, 200, status.body);
const s = status.json();
assert.equal(s.database.ok, true, JSON.stringify(s.database));
assert.equal(s.configured.vapi, false);
assert.deepEqual(s.ops, { public: true, redacted: false });
assert.equal(typeof s.database.businesses, "number");

const logs = await app.inject({ method: "GET", url: "/api/ops/logs?minutes=5" });
assert.equal(logs.statusCode, 200);
assert.equal(logs.json().ok, false); // no Cloud Run metadata server here: fails soft with a reason
assert.match(logs.json().error, /Cloud Run|metadata/);

const vapi = await app.inject({ method: "GET", url: "/api/ops/vapi/calls" });
assert.deepEqual(vapi.json(), { ok: false, error: "VAPI_API_KEY isn't set" });

const all = await app.inject({ method: "GET", url: "/api/ops/all?minutes=10" });
assert.equal(all.statusCode, 200);
assert.deepEqual(Object.keys(all.json()).sort(), ["generatedAt", "logs", "minutes", "notifications", "status", "twilio", "vapi"]);
const pipe = await app.inject({ method: "GET", url: "/api/ops/pipeline?minutes=10080&limit=2" });
assert.equal(pipe.json().ok, true, pipe.body);
const notes = await app.inject({ method: "GET", url: "/api/ops/notifications?minutes=60" });
assert.equal(notes.json().ok, true, notes.body);
console.log("✓ ops endpoints (public, fail-soft sources)");

// Checklist: demos only need the basics
const { getBusinessBySlug } = await import("@cas/db");
const hartwell = await getBusinessBySlug("hartwell-demo");
const checklist = await app.inject({ method: "GET", url: `/api/admin/businesses/${hartwell!.id}/checklist`, headers: { authorization: `Bearer ${"a".repeat(40)}` } });
const items = checklist.json() as { key: string; required: boolean; optionalForDemo: boolean }[];
assert.equal(items.find((i) => i.key === "viewing_times")?.required, false, checklist.body);
assert.equal(items.find((i) => i.key === "viewing_times")?.optionalForDemo, true);
assert.equal(items.find((i) => i.key === "listings")?.required, true);
console.log("✓ checklist: demo businesses only require the basics");

// Admin stays locked even though ops is public
const admin = await app.inject({ method: "GET", url: "/api/admin/verticals" });
assert.equal(admin.statusCode, 401);
console.log("✓ admin API still requires the token");

await app.close();
const { closeDb } = await import("@cas/db");
await closeDb();
