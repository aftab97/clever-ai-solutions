import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { Business, ChecklistStatus, ExtractedRecord, VerticalDefinition } from "@cas/shared/browser";
import { Alert, Badge, TabBar, TableSkeleton } from "../../components/ui";
import { usePageHeader } from "../../layout/AppLayout";
import { api } from "../../lib/api";
import { businessStatus } from "../../lib/status";
import { ActivityTab } from "./ActivityTab";
import { ChecklistTab } from "./ChecklistTab";
import { KnowledgeTab } from "./KnowledgeTab";
import { ListingsTab, MaintenanceTab, ViewingsTab } from "./LettingTabs";
import { OverviewTab } from "./OverviewTab";
import { PipelineTab } from "./PipelineTab";
import { ReviewTab } from "./ReviewTab";
import { TestAgentTab } from "./TestAgentTab";

// Carries the chart library, so it loads only when the tab is opened.
const SpendTab = lazy(() => import("./SpendTab").then((m) => ({ default: m.SpendTab })));

export function BusinessPage() {
  const { id = "", tab = "overview" } = useParams();
  const navigate = useNavigate();
  const business = useQuery({ queryKey: ["business", id], queryFn: () => api<Business>(`/businesses/${id}`) });
  const verticals = useQuery({ queryKey: ["verticals"], queryFn: () => api<VerticalDefinition[]>("/verticals") });
  const checklist = useQuery({ queryKey: ["checklist", id], queryFn: () => api<ChecklistStatus[]>(`/businesses/${id}/checklist`) });
  const pending = useQuery({ queryKey: ["extracted", id, "pending"], queryFn: () => api<ExtractedRecord[]>(`/businesses/${id}/extracted?status=pending`) });

  const b = business.data;
  const vertical = verticals.data?.find((v) => v.id === b?.vertical);
  const status = b ? businessStatus(b.status) : null;
  const missingRequired = checklist.data?.filter((i) => i.required && !i.complete).length ?? 0;

  usePageHeader({
    title: b ? (
      <span className="flex items-center gap-3">
        {b.name}
        {status && <Badge tone={status.tone}>{status.label}</Badge>}
      </span>
    ) : "Loading…",
    subtitle: b ? [vertical?.label, b.branch_name, b.website].filter(Boolean).join(" · ") : undefined,
  }, [b?.id, b?.name, b?.status, vertical?.label, b?.branch_name, b?.website]);

  if (business.isLoading) return <div className="p-4 sm:p-6"><TableSkeleton /></div>;
  if (business.error || !b) return <div className="p-4 sm:p-6"><Alert tone="red">{(business.error as Error)?.message ?? "Not found"}</Alert></div>;

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "checklist", label: "Data checklist", count: missingRequired },
    { id: "pipeline", label: "Pipeline" },
    { id: "review", label: "Review extracted", count: pending.data?.length ?? 0 },
    { id: "knowledge", label: "Knowledge base" },
    ...(vertical?.sections.includes("listings") ? [{ id: "listings", label: "Listings" }] : []),
    ...(vertical?.sections.includes("viewings") ? [{ id: "viewings", label: "Viewings" }] : []),
    ...(vertical?.sections.includes("maintenance") ? [{ id: "maintenance", label: "Repairs" }] : []),
    { id: "activity", label: "Calls & leads" },
    { id: "spend", label: "Spend" },
    { id: "test", label: "Test agent" },
  ];

  return (
    <div className="flex flex-col min-h-full">
      <div className="bg-white px-2 sm:px-6">
        <TabBar tabs={tabs} active={tab} onChange={(t) => navigate(`/businesses/${id}/${t}`)} />
      </div>
      <div className="p-4 sm:p-6 flex-1">
        {tab === "overview" && <OverviewTab business={b} vertical={vertical} />}
        {tab === "checklist" && <ChecklistTab business={b} />}
        {tab === "pipeline" && <PipelineTab business={b} />}
        {tab === "review" && <ReviewTab business={b} />}
        {tab === "knowledge" && <KnowledgeTab business={b} />}
        {tab === "listings" && <ListingsTab business={b} />}
        {tab === "viewings" && <ViewingsTab business={b} />}
        {tab === "maintenance" && <MaintenanceTab business={b} />}
        {tab === "activity" && <ActivityTab business={b} vertical={vertical} />}
        {tab === "spend" && <Suspense fallback={<TableSkeleton />}><SpendTab business={b} /></Suspense>}
        {tab === "test" && <TestAgentTab business={b} vertical={vertical} />}
      </div>
    </div>
  );
}
