// Checklist status for a business: what the receptionist knows. Used by the admin API and the client portal.
import { approvedTopicCounts, lettings } from "@cas/db";
import { checklistFor, isDemoBusiness, type Business, type ChecklistStatus } from "@cas/shared";
import { config } from "./config";

export async function checklistStatus(b: Business): Promise<ChecklistStatus[]> {
  const demo = isDemoBusiness(b, config.publicDemoSlug);
  const topics = await approvedTopicCounts(b.id);
  const listings = b.vertical === "letting_agent" ? await lettings.countAvailable(b.id) : 0;
  const customKeys = new Set(b.custom_items.map((i) => i.key));
  return checklistFor(b.vertical, b.custom_items).map((item) => {
    let complete = false;
    let detail = "";
    if (item.kind === "profile") {
      const v = (b as unknown as Record<string, unknown>)[item.target ?? item.key];
      complete = Array.isArray(v) ? v.length > 0 : v && typeof v === "object" ? Object.values(v).some(Boolean) : !!v;
      detail = complete ? "Set on the profile" : "Missing from the profile";
    } else if (item.kind === "setting") {
      const v = b.settings[item.target ?? item.key];
      complete = !!v && (typeof v !== "object" || Object.values(v as object).some((x) => (Array.isArray(x) ? x.length > 0 : !!x)));
      detail = complete ? "Configured" : "Not configured";
      if (!complete && demo && item.target === "viewing_schedule") detail = "Not set: demo uses Mon–Fri, 9am–5pm";
    } else if (item.kind === "structured") {
      complete = listings > 0;
      detail = `${listings} available`;
    } else {
      const n = topics.get(item.key) ?? 0;
      complete = n > 0;
      detail = n ? `${n} approved document${n === 1 ? "" : "s"}` : "No approved documents";
    }
    const optionalForDemo = item.required && !item.demoRequired;
    return { ...item, required: demo ? item.required && !!item.demoRequired : item.required, complete, detail, custom: customKeys.has(item.key), optionalForDemo };
  });
}
