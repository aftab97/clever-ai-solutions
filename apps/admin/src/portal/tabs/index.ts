// The portal's tabs in one place: the sidebar, the mobile nav and the router all read this list.
import { BookOpen, Building, CalendarCheck, ClipboardCheck, LayoutDashboard, PhoneCall, Wrench } from "lucide-react";
import type { ComponentType } from "react";
import type { PortalSummary } from "@cas/shared/browser";
import { CallsTab } from "./Calls";
import { ChecklistTab } from "./Checklist";
import { KnowledgeTab } from "./Knowledge";
import { ListingsTab } from "./Listings";
import { OverviewTab } from "./Overview";
import { RepairsTab } from "./Repairs";
import { ViewingsTab } from "./Viewings";

export type PortalTab = {
  id: string;
  label: string;
  title: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
  Component: ComponentType;
};

export const TABS: PortalTab[] = [
  { id: "overview", label: "Overview", title: "Overview", description: "What your AI receptionist has handled, and what it tells callers.", icon: LayoutDashboard, Component: OverviewTab },
  { id: "calls", label: "Calls & leads", title: "Calls & leads", description: "Every call answered, with a summary and transcript, plus the leads and messages taken.", icon: PhoneCall, Component: CallsTab },
  { id: "viewings", label: "Viewings", title: "Viewings", description: "Viewings booked by your receptionist, straight into your diary.", icon: CalendarCheck, Component: ViewingsTab },
  { id: "repairs", label: "Repairs", title: "Repairs", description: "Repairs reported by tenants, triaged by urgency. Emergencies alert your on-call team.", icon: Wrench, Component: RepairsTab },
  { id: "listings", label: "Listings", title: "Listings", description: "The properties your receptionist can answer questions about and book viewings for.", icon: Building, Component: ListingsTab },
  { id: "knowledge", label: "Knowledge base", title: "Knowledge base", description: "The information your receptionist answers callers' questions from.", icon: BookOpen, Component: KnowledgeTab },
  { id: "checklist", label: "Checklist", title: "Checklist", description: "What your receptionist knows about your business.", icon: ClipboardCheck, Component: ChecklistTab },
];

export const tabFor = (id: string | undefined, _summary?: PortalSummary) => TABS.find((t) => t.id === id) ?? TABS[0]!;
