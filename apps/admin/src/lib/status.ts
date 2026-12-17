// Status → pill tone/label mappings shared across pages.
import type { BadgeTone } from "../components/ui";

type Config = { label: string; tone: BadgeTone };

const map = (entries: Record<string, Config>) => (status: string | null | undefined): Config =>
  (status && entries[status]) || { label: status ?? "Unknown", tone: "gray" };

export const businessStatus = map({
  active: { label: "Active", tone: "green" },
  demo: { label: "Demo", tone: "blue" },
  inactive: { label: "Inactive", tone: "gray" },
});

export const runStatus = map({
  queued: { label: "Queued", tone: "gray" },
  running: { label: "Running", tone: "blue" },
  succeeded: { label: "Succeeded", tone: "green" },
  partial: { label: "Partly failed", tone: "yellow" },
  failed: { label: "Failed", tone: "red" },
});

export const stepStatus = map({
  pending: { label: "Pending", tone: "gray" },
  running: { label: "Running", tone: "blue" },
  succeeded: { label: "Succeeded", tone: "green" },
  skipped: { label: "Skipped", tone: "gray" },
  failed: { label: "Failed", tone: "red" },
});

export const docStatus = map({
  draft: { label: "Draft", tone: "yellow" },
  approved: { label: "Approved", tone: "green" },
});

export const urgency = map({
  emergency: { label: "Emergency", tone: "red" },
  urgent: { label: "Urgent", tone: "orange" },
  routine: { label: "Routine", tone: "gray" },
});

export const propertyStatus = map({
  available: { label: "Available", tone: "green" },
  let_agreed: { label: "Let agreed", tone: "yellow" },
  withdrawn: { label: "Withdrawn", tone: "gray" },
  under_offer: { label: "Under offer", tone: "yellow" },
  sold_stc: { label: "Sold STC", tone: "gray" },
});

export const numberPurpose = map({
  client: { label: "Client", tone: "green" },
  demo: { label: "Demo", tone: "blue" },
  public_demo: { label: "Public demo", tone: "purple" },
});

export const STAGE_LABELS: Record<string, string> = {
  discover: "Discover pages",
  fetch: "Fetch page",
  extract: "Extract with LLM",
  map: "Map to checklist",
  embed: "Chunk & embed",
  sync: "Sync Twilio numbers",
  register: "Register with Vapi",
  assign: "Assign number",
};

export const RUN_KIND_LABELS: Record<string, string> = {
  crawl: "Website crawl",
  refresh: "Refresh",
  embed: "Embed knowledge",
  provision: "Provision number",
};
