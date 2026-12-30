// Deciding whether a job suits the CVs: close experience counts, a different kind of job or a clearance he hasn't got doesn't.
import assert from "node:assert/strict";
import { MockLanguageModelV4 } from "ai/test";
import type { JobDetail } from "../src/client";
import { cleanTitle } from "../src/client";
import { DEFAULT_JOBSERVE_SETTINGS } from "@cas/shared";
import { alwaysApply, experience, score, screenJob, searchTerms } from "../src/screen";

const NONE = "None but prepared to undertake security clearance";
const need = (skill: string, match: "direct" | "transferable" | "none") => ({ skill, match, from: "" });
const say = (o: object) => ({ role: "cloud developer", same_kind_of_role: true, must_haves: [need("Azure", "direct")], specialist_gap: "", active_clearance_required: false, reason: "Suits him.", ...o });

const aws = score(say({ must_haves: [need("AWS", "transferable"), need("Lambda", "transferable"), need("TypeScript", "direct"), need("Terraform", "direct")] }), NONE);
assert.deepEqual([aws.fit, aws.blocker, aws.transferable], [93, null, ["AWS", "Lambda"]], "Azure experience carries over to an AWS job");
const pm = score(say({ role: "project manager", same_kind_of_role: false }), NONE);
assert.deepEqual([pm.fit, pm.blocker], [20, "different_role"], "a project manager job is out, even one full of Azure");
assert.equal(score(say({ specialist_gap: "SAP Basis" }), NONE).fit, 30);
assert.equal(score(say({ active_clearance_required: true }), NONE).blocker, "clearance");
assert.equal(score(say({ active_clearance_required: true }), "Security Check (SC)").blocker, null, "fine once he holds it");
assert.equal(score(say({ must_haves: [need("C#", "none"), need(".NET", "none"), need("Angular", "direct")] }), NONE).fit, 33);
assert.equal(score(say({ must_haves: [] }), NONE).fit, 70, "a vague advert is judged on the role");
console.log("✓ scoring");

const cv = (name: string, top: string, jobs: string) => ({ id: name, name, docx: Buffer.from(""), text: `Summary\n${top}\nWork History\n${jobs}\nReferences\nSomeone Else, +44 7700 900123` });
const cvs = [cv("CV (AI Developer)", "Builds AI agents", "Short"), cv("CV (Architect)", "Designs on Azure", "A much longer history on Azure")];
const text = experience(cvs);
assert.ok(["AI Developer", "Builds AI agents", "Designs on Azure", "A much longer history"].every((x) => text.includes(x)), "every CV counts");
assert.ok(!/Someone Else|7700|Short/.test(text), "no referees, one work history");

const job: JobDetail = { id: "A1", title: "AWS Developer", agency: "Example", locationSalary: null, jobType: "Contract", posted: null, applyMode: "onsite", description: "AWS and Lambda" };
let asked = "";
const languageModel = new MockLanguageModelV4({ doGenerate: async (o: unknown) => { asked = JSON.stringify(o); return { content: [{ type: "text", text: JSON.stringify(say({ must_haves: [need("AWS", "transferable")] })) }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] } as never; } });
assert.equal((await screenJob(job, cvs, NONE, [{ skill: "Kafka", where_used: "Example Ltd" }], ["GCP"], { languageModel, provider: "test", model: "mock" })).fit, 85);
assert.ok(["Designs on Azure", "Kafka (Example Ltd)", "GCP", "AWS Developer"].every((x) => asked.includes(x)));
console.log("✓ judged on all his CVs together");

const always = DEFAULT_JOBSERVE_SETTINGS.always_apply, named = (t: string) => alwaysApply(t, always);
for (const [title, want] of [["Senior AWS Developer", "AWS"], ["Azure Integration Engineer - Kafka", "Azure"], ["Google Cloud Engineer", "GCP"], ["React.js Developer", "React"], ["Node Developer", "NodeJS"], ["Node.js Engineer", "NodeJS"],
  ["Front-End Developer", "Frontend"], ["Front End Engineer", "Frontend"], ["Full-Stack Engineer", "Full Stack"], ["FULLSTACK DEVELOPER", "Full Stack"],
  ["Senior AI Engineer", "AI Engineer"], ["Gen AI Developer", "AI Developer"], ["AI Solution Architect", "AI Solutions Architect"], ["AI Architect", "AI Architect"], ["AI Software Engineer - Investment Management C#/.Net", "AI Software Engineer"], ["Access Specialist (AI & Developer Tooling)", null],
  ["Reactor Engineer", null], ["Java Developer", null], ["Azure Project Manager", null], ["AWS Product Owner", null], ["Business Analyst (Azure)", null]] as const) assert.equal(named(title), want, title);
assert.deepEqual(searchTerms(["AI", "aws", "Node"], ["AWS", "Full Stack"]), ["AI", "aws", "Node", "Full Stack"]);
console.log("✓ titles that are always applied for");

assert.deepEqual(["Job Title: Senior Project Manager", "Role - AWS Developer", "Position Architect", "Title:"].map(cleanTitle), ["Senior Project Manager", "AWS Developer", "Position Architect", "Title:"]);
console.log("✓ labels taken off job titles");
