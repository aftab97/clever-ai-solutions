// The browser client against a small imitation of the JobServe pages it uses (same ids and field names, made-up jobs).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { DEFAULT_JOBSERVE_SETTINGS } from "@cas/shared";
import { BlockedError, JobserveClient, planForm } from "../src/index";

process.env.CHROMIUM_PATH ||= existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : "";
if (!process.env.CHROMIUM_PATH && !process.env.PLAYWRIGHT_BROWSERS_PATH) { console.log("- client tests skipped (no Chrome found; set CHROMIUM_PATH)"); process.exit(0); }

const A = "A".repeat(17) + "1", B = "B".repeat(17) + "2";
const pad = `<!--${"x".repeat(600)}-->`;
let submitted = "", blocked = false, changed = false, giveBack = false, second = false, looks = 0;
const page = (body: string) => `<!doctype html><html><head><title>JobServe</title></head><body>${body}${pad}</body></html>`;
const q = (code: string, label: string, required: boolean, input: string) =>
  `<div class="questionblock"><span class="questionText">${label} <span class="qmand">${required ? "*" : ""}</span></span><div class="questionInput">${input.replace("NAME", `name="r$${code}_ans" id="${code}_ans"`)}</div></div>`;
const server = createServer((req, res) => {
  const url = new URL(req.url!, "http://x");
  let body = "";
  req.on("data", (c) => (body += c)).on("end", () => {
    const html = (s: string, status = 200) => { res.writeHead(status, { "content-type": "text/html" }); res.end(s); };
    if (blocked) return html(page("Forbidden"), 403);
    if (url.pathname === "/gb/en/Job-Search/") {
      if (req.method === "GET") return html(page(`<form method="post"><input id="txtKey" name="k"><select id="selAge" name="age"><option value="7">7<option value="1">1</select>
        <select id="selJType" name="t"><option value="15">Any<option value="1">P<option value="2">C<option value="3">CP<option value="8">T</select><input type="hidden" id="currentView" name="view" value=""><input type="submit" id="btnSearch" value="Search"></form>`));
      const f = new URLSearchParams(body);
      res.writeHead(302, { location: `/gb/en/JobSearch.aspx?k=${f.get("view") ? f.get("k") : ""}&age=${f.get("age")}&t=${f.get("t")}` });
      return res.end();
    }
    if (url.pathname === "/gb/en/JobSearch.aspx") {
      const k = url.searchParams.get("k");
      assert.equal(url.searchParams.get("age"), "1");
      const type = url.searchParams.get("t"), radio = (t: string | null) => `<input type="radio" name="RDOJOBTYPE" value="${t}" checked>`;
      // Seen on the real site: the heading is right, but first the list and then the job type are everyone's.
      if (k === "Node" && ++looks < 3) return html(page(`<h2>1 jobs for Node</h2>${radio(looks === 1 ? type : "15")}<input type="hidden" id="jobIDs" value="${looks === 1 ? `${A}#${B}` : B}">`));
      if (k === "Node") return html(page(`<h2>1 jobs for Node</h2>${radio(type)}<input type="hidden" id="jobIDs" value="${type === "2" ? A : B}">`));
      return html(page(k ? `<h2>2 jobs for ${k}</h2><input type="hidden" id="jobIDs" value="${A}#${B}">` : `<h2>2,460 jobs found</h2>`));
    }
    if (url.pathname === "/hAbc1") return html(page(`<input type="hidden" id="jidval" value="${A}">`));
    if (url.pathname === "/hGone") return html(page("This job has expired"));
    if (url.pathname.endsWith("RetrieveSingleJobDetail")) {
      const id = (JSON.parse(body) as { id: string }).id;
      const href = id === A ? "javascript:void(0);" : "/gb/en/WABC123.jsap";
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ d: { JobDetailHtml: `<h1 id="positiontitle"><a id="td_jobpositionlink">React Developer</a></h1><span id="td_location_salary">London - &#163;500</span><span id="td_posted_by"><span>Posted by:</span> Example Ltd</span><div id="apply_btn"><a href="${href}">Apply</a></div><div id="md_skills"><p>React and AWS</p></div>` } }));
    }
    if (url.pathname === "/gb/en/ApplicationForm.aspx") {
      if (req.method === "POST" && second) return html(page(`<p>Job Application first step complete. You need to finish your job application, please complete the application form provided by the recruiter by <a href="https://recruiter.example/form?x=1" target="_blank">clicking here</a> (a new browser tab will open).</p>`));
      if (req.method === "POST" && !giveBack) { submitted = body; return html(page("<p>Thank you for your application. It has been sent.</p>")); }
      return html(page(`<form id="appForm" action="${url.pathname}${url.search}" method="post" enctype="multipart/form-data">
        <div style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden" aria-hidden="true"><label>Where did you hear about us?</label><input type="text" id="referralSource" name="referralSource"></div>
        <div id="appQs">${q("Q0006", "Email Address", true, `<input type="text" NAME>`)}${q("Q0133", "Select your working status in the UK", true, `<select NAME><option></option><option>UK Citizen</option></select>`)}
        <input type="file" id="filCV" name="filCV"><span id="qcover">Optional covering letter</span><textarea id="txtCov" name="txtCov">Dear Sir/Madam</textarea></div>
        ${changed ? `<div class="newpanel"><label>Do you hold a driving licence? *</label><input type="text" id="licence" name="licence"></div>` : ""}
        ${giveBack && req.method === "POST" ? `<span class="error">Please answer all required questions</span>` : ""}
        <a id="btn1" href="javascript:document.getElementById('appForm').submit()">Apply</a>
        <div id="cpApp2">${q("Q0001", "First Name", false, `<input type="text" NAME>`)}</div><input type="hidden" id="pressed" name="pressed" value="top"><a id="btn2" href="javascript:document.getElementById('pressed').value='bottom';document.getElementById('appForm').submit()">Apply</a></form>`));
    }
    html(page("not found"), 404);
  });
});
await new Promise<void>((r) => server.listen(0, r));
const client = new JobserveClient({ base: `http://localhost:${(server.address() as { port: number }).port}`, paceMs: 10 });
try {
  await client.open();
  assert.deepEqual(await client.search("AWS"), { ids: [A, B], total: 2 }, "keyword registers even when the page's hidden setting is blank");
  assert.deepEqual([await client.search("Node", true), looks], [{ ids: [A], total: 1 }, 3], "contracts only, and unfiltered results are refused");
  const job = await client.detail(A);
  assert.deepEqual([job.title, job.agency, job.applyMode, job.locationSalary], ["React Developer", "Example Ltd", "onsite", "London - £500"]);
  assert.equal((await client.detail(B)).applyMode, "external");
  console.log("✓ search and details");

  for (const link of ["https://www.jobserve.com/hAbc1", "hAbc1", `https://www.jobserve.com/gb/en/search-jobs-in-London/REACT-DEVELOPER-${A}/`, A.toLowerCase()]) assert.equal(await client.resolve(link), A, link);
  await assert.rejects(client.resolve("https://www.jobserve.com/hGone"), /expired/);
  await assert.rejects(client.resolve("https://example.com/hAbc1"), /isn't a JobServe job link/);
  await assert.rejects(client.resolve("JS"), /isn't a JobServe job link/);
  console.log("✓ one job from its link");

  const fields = await client.openForm(A);
  assert.deepEqual(fields.map((f) => [f.code, f.label, f.required]), [["Q0006", "Email Address", true], ["Q0133", "Select your working status in the UK", true], ["Q0001", "First Name", false], ["CV", "CV", true], ["COVER_TEXT", "Covering letter", false]]);
  const profile = { ...DEFAULT_JOBSERVE_SETTINGS.profile, first_name: "Sam", last_name: "Example", email: "sam@example.com", work_status: "UK Citizen" };
  const plan = planForm(fields, profile, {});
  assert.deepEqual(await client.fill(plan, { filename: "Sam Example CV.docx", docx: Buffer.from("cv") }), []);
  assert.equal(submitted, "", "filling in never submits");
  assert.deepEqual(await client.check(), { blank: [], unrecognised: [] }, "nothing missed on a normal form");
  const snap = await client.snapshot(true);
  assert.ok(snap.screenshot!.length > 1000 && snap.text.includes("Email Address"));
  assert.equal((await client.submit()).outcome, "submitted");
  assert.match(submitted, /sam@example\.com[\s\S]*UK Citizen[\s\S]*filename="Sam Example CV\.docx"/);
  assert.match(submitted, /name="txtCov"\r\n\r\nDear Sir\/Madam\r\n/, "JobServe's own letter is left as it is");
  assert.match(submitted, /name="pressed"\r\n\r\nbottom/, "the lower Apply is the one pressed");
  assert.match(submitted, /name="referralSource"\r\n\r\n\r\n/, "a field nobody can see is left as it was");
  console.log("✓ form read, filled in and sent");

  second = true;
  await client.fill(planForm(await client.openForm(A), profile, {}), { filename: "x.docx", docx: Buffer.from("cv") });
  const more = await client.submit();
  assert.deepEqual([more.outcome, more.link], ["to_finish", "https://recruiter.example/form?x=1"]);
  second = false;
  console.log("✓ a recruiter's second form is spotted, with its link");

  // JobServe adds a field in a layout we've never seen: noticed before Apply, and explained if the form comes back.
  changed = giveBack = true;
  await client.fill(planForm(await client.openForm(A), profile, {}), { filename: "x.docx", docx: Buffer.from("cv") });
  assert.deepEqual(await client.check(), { blank: ["Do you hold a driving licence?"], unrecognised: ["Do you hold a driving licence?"] });
  const back = await client.submit();
  assert.deepEqual([back.outcome, back.text], ["rejected", "Please answer all required questions"]);
  assert.ok(back.blank!.includes("Do you hold a driving licence?"));
  console.log("✓ form changes and returned forms are spotted");

  blocked = true;
  await assert.rejects(client.openForm(A), BlockedError);
  console.log("✓ stops when refused");
} finally {
  await client.close();
  server.close();
}
