// JobServe applications: types and defaults shared by the service and the API.

export interface JobserveProfile {
  first_name: string;
  last_name: string;
  email: string;
  mobile: string;
  home_phone: string;
  address: string;
  country: string;
  /** Must match JobServe's wording, e.g. "1 Month". */
  notice: string;
  /** Minimum salary in £ a year; the matching band is chosen. */
  salary: number | null;
  /** £ an hour; the matching band is chosen. */
  hourly_rate: number | null;
  travel_miles: number | null;
  work_status: string;
  clearance: string;
}

export interface JobserveSettings {
  /** Runs at run_times when true. "Run now" works either way. */
  enabled: boolean;
  /** test = fill in every form but never press Apply. */
  mode: "test" | "live";
  /** London times, "HH:MM". */
  run_times: string[];
  keywords: string[];
  /** all = every job that takes applications on JobServe itself; good_fit = only those that suit his CVs (see min_fit). */
  apply_to: "all" | "good_fit";
  /** With good_fit: the lowest score, 0 to 100, to apply for. Close experience (Azure for an AWS job) counts nearly in full. */
  min_fit: number;
  /** With good_fit: a job whose title names one of these is applied for whatever it scores. They're searched for as well as `keywords`. */
  always_apply: string[];
  /** Only jobs JobServe lists as "Contract". Jobs picked by hand with a link are done whatever their type. */
  contracts_only: boolean;
  /** Most new jobs to deal with in one run; null = no limit. The rest wait for the next run. */
  max_per_run: number | null;
  /** Word files in the CV bucket whose name starts with this are the base CVs. */
  cv_prefix: string;
  /** The newest employers, in order. A CV that doesn't start with these is out of date and never used. */
  recent_employers: string[];
  /** Kinds of work Aftab has confirmed he did in both of his two newest jobs. They can be used in the skills section and those jobs' bullets. */
  confirmed_focus: string[];
  profile: JobserveProfile;
}

export const JOBSERVE_SETTING_KEY = "jobserve";

export const NOTICE_OPTIONS = ["Immediate", "1 Week", "2 Weeks", "3 Weeks", "1 Month", "3 Months", ">3 Months"];
export const WORK_STATUS_OPTIONS = [
  "UK Citizen", "Indefinite Leave to Remain", "EU Citizen", "Work Permit Holder (No Sponsor Required)",
  "Work Permit Holder (New Sponsor Required)", "Sponsorship Required (No Work Permit)",
];
export const CLEARANCE_OPTIONS = [
  "None but prepared to undertake security clearance", "Counter Terrorism Check (CTC)", "Security Check (SC)", "Developed Vetting (DV)", "None",
];

export const DEFAULT_JOBSERVE_SETTINGS: JobserveSettings = {
  enabled: false,
  mode: "test",
  run_times: ["12:00", "16:00"],
  keywords: ["AI", "AWS", "React", "Azure", "GCP", "NodeJS", "Node"],
  apply_to: "all",
  min_fit: 60,
  always_apply: ["AWS", "Azure", "GCP", "React", "NodeJS", "Node.js", "Frontend", "Full Stack", "Fullstack", "AWS Solutions Architect", "AI Developer", "AI Engineer", "AI Solutions Architect", "AI Architect", "AI Software Engineer"], // asked for by Aftab, 30 Dec 2026
  contracts_only: true, // asked for by Aftab, 30 Dec 2026
  max_per_run: null,
  cv_prefix: "Aftab Alam CV",
  recent_employers: ["Capgemini", "Flexera"],
  confirmed_focus: ["AI", "AWS", "React", "Azure", "GCP"], // confirmed by Aftab, 30 Dec 2026
  profile: {
    first_name: "", last_name: "", email: "", mobile: "", home_phone: "", address: "", country: "United Kingdom",
    notice: "", salary: null, hourly_rate: null, travel_miles: null, work_status: "",
    clearance: "None but prepared to undertake security clearance", // confirmed by Aftab, 30 Dec 2026
  },
};

export type JobserveJobStatus = "found" | "skipped" | "needs_answer" | "test_ready" | "submitting" | "submitted" | "to_finish" | "unconfirmed" | "rejected" | "error";
/** Jobs that should have been applied for and weren't, or might not have been. */
export const PROBLEM_STATUSES: JobserveJobStatus[] = ["needs_answer", "to_finish", "rejected", "unconfirmed", "error"];

export interface JobserveRun {
  id: string; slot: string | null; mode: "test" | "live"; only_job: string | null; status: "queued" | "running" | "done" | "blocked" | "failed";
  counts: Record<string, number>; error: string | null; created_at: string; started_at: string | null; finished_at: string | null;
}

export interface JobserveJob {
  jobserve_id: string; title: string; agency: string | null; location_salary: string | null; job_type: string | null; posted: string | null;
  keywords: string[]; apply_mode: "onsite" | "external" | "unknown"; status: JobserveJobStatus; reason: string | null; fit: number | null;
  skills: { covered: string[]; dropped: string[]; missing: string[] } | null;
  cv_name: string | null; has_cv: boolean; cover_letter: string | null; result_text: string | null; applied_at: string | null; updated_at: string;
}

export interface JobserveQuestion {
  code: string; label: string; type: string; options: string[] | null; required: boolean; known: boolean; answer: string | null; times_seen: number;
}

export interface JobserveSkill { key: string; skill: string; times_asked: number; has: boolean | null; where_used: string | null }

/** What's still missing before the service can run at all. */
export function missingProfile(p: JobserveProfile): string[] {
  const need: [keyof JobserveProfile, string][] = [["first_name", "First name"], ["last_name", "Last name"], ["email", "Email"], ["work_status", "UK working status"], ["clearance", "Security clearance"]];
  return need.filter(([k]) => !String(p[k] ?? "").trim()).map(([, label]) => label);
}
