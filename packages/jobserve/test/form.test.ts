// Form logic against the 7 layouts seen on 65 live JobServe forms (30 Dec 2026).
import assert from "node:assert/strict";
import { DEFAULT_JOBSERVE_SETTINGS, type JobserveProfile } from "@cas/shared";
import { isKnown, pickBand, pickOption, planForm, type FormField } from "../src/form";

const f = (code: string, label: string, required = false, options: string[] | null = null): FormField =>
  ({ code, name: `x$${code}_ans`, label, required, options, type: options ? "select" : "text", maxLength: null });
const HOURLY = ["0 - £10 Per Hour", "£10 - £20 Per Hour", "£20 - £30 Per Hour", "£30 - £40 Per Hour", "£40 - £50 Per Hour", "£50 - £65 Per Hour", "£65 - £80 Per Hour", "£80 - £100 Per Hour", ">£100"];
const SALARY = ["0 - £15,000", "£15,000 - £20,000", "£20,000 - £25,000", "£25,000 - £30,000", "£30,000 - £40,000", "£40,000 - £50,000", "£50,000 - £75,000", "£75,000 - £100,000", ">£100,000"];
const WORK = ["UK Citizen", "Indefinite Leave to Remain", "EU Citizen", "Work Permit Holder (No Sponsor Required)", "Work Permit Holder (New Sponsor Required)", "Sponsorship Required (No Work Permit)"];
const CLEAR = ["None but prepared to undertake security clearance", "Counter Terrorism Check (CTC)", "Security Check (SC)", "Developed Vetting (DV)", "None"];

const profile: JobserveProfile = { ...DEFAULT_JOBSERVE_SETTINGS.profile, first_name: "Sam", last_name: "Example", email: "sam@example.com", mobile: "07700 900123", notice: "1 Month", salary: 90000, hourly_rate: 75, travel_miles: 40, work_status: "UK Citizen" };

assert.equal(pickBand(HOURLY, 75), "£65 - £80 Per Hour");
assert.equal(pickBand(HOURLY, 100), "£80 - £100 Per Hour");
assert.equal(pickBand(HOURLY, 140), ">£100");
assert.equal(pickBand(SALARY, 90000), "£75,000 - £100,000");
assert.equal(pickBand(SALARY, 120000), ">£100,000");
assert.equal(pickBand(["Up to 5", "Up to 15", "Up to 30", "Up to 50", "50+"], 40), "Up to 50");
assert.equal(pickBand(["0 to 5", "6 to 15", "16 to 30", "31 to 50", "50+"], 80), "50+");
assert.equal(pickBand(HOURLY, null), null);
assert.equal(pickOption(["UK/EU Citizen", "Indefinite Leave to Remain"], "UK Citizen"), "UK/EU Citizen");
assert.equal(pickOption(["None", "Security Check (SC)"], "None but prepared to undertake security clearance"), null, "never a near miss");
console.log("✓ bands and options");

const email = f("Q0006", "Email Address", true), work = f("Q0133", "Select your working status in the UK", true, WORK);
const standard = [email, work, f("CV", "CV", true), f("Q0001", "First Name"), f("Q0009", "Availability/Notice", false, ["Immediate", "1 Month"]), f("Q0015", "Hourly Rate GBP", false, HOURLY), f("Q0007", "Home Telephone"), f("COVER_TEXT", "Covering letter")];
let p = planForm(standard, profile, {}, "Dear Hiring Manager");
assert.deepEqual(Object.fromEntries(p.fills.map((x) => [x.field.code, x.value])), { Q0006: "sam@example.com", Q0133: "UK Citizen", Q0001: "Sam", Q0009: "1 Month", Q0015: "£65 - £80 Per Hour", COVER_TEXT: "Dear Hiring Manager" });
assert.equal(p.missing.length + p.unknownOptional.length, 0, "blank optional answers are left alone");

p = planForm([email, f("Q0142", "Describe your level of Security clearance in the UK", true, CLEAR)], profile, {}, "");
assert.equal(p.fills[1]!.value, "None but prepared to undertake security clearance");

p = planForm([email, f("Q1002", "What qualifies you to work in the UK?", true, ["UK/EU Citizen", "Sponsorship required"]), f("Q1969", "First Name", true), f("Q1970", "Surname", true)], profile, {}, "");
assert.deepEqual(p.fills.map((x) => x.value), ["sam@example.com", "UK/EU Citizen", "Sam", "Example"]);

// Something new: required holds the job, optional is left blank, and a saved answer covers it next time.
const novel = f("Q4242", "Do you hold a driving licence?", true, ["Yes", "No"]);
p = planForm([email, novel, f("Q5000", "Twitter handle")], profile, {}, "");
assert.deepEqual([p.missing.map((x) => x.code), p.unknownOptional.map((x) => x.code)], [["Q4242"], ["Q5000"]]);
assert.equal(planForm([novel], profile, { "Q4242|Do you hold a driving licence?": "Yes" }, "").fills[0]!.value, "Yes");
assert.equal(isKnown(f("Q0001", "Favourite colour", true)), false, "a reused code with a new question isn't trusted");
assert.equal(planForm([f("Q0133", "Select your working status in the UK", true, ["Something new"])], profile, {}, "").missing.length, 1, "changed options hold the job");
console.log("✓ form plans");
