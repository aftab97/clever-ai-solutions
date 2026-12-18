import { AlertTriangle } from "lucide-react";
import type { PortalRepair } from "@cas/shared/browser";
import { formatDate } from "../../lib/format";
import { DataTable, Resource, StatusBadge, type Column } from "../components/display";
import { useResource } from "../context";

const columns: Column<PortalRepair>[] = [
  { key: "ref", label: "Ref", render: (t) => <span className="font-mono text-xs text-gray-900">{t.ref}</span> },
  { key: "when", label: "Logged", render: (t) => <span className="whitespace-nowrap">{formatDate(t.createdAt)}</span>, hideOnMobile: true },
  { key: "issue", label: "Issue", render: (t) => (
    <div className="max-w-md">
      <p className="font-medium text-gray-900">{t.category}</p>
      <p className="text-gray-600">{t.description}</p>
      <p className="mt-0.5 text-xs text-gray-400">{t.propertyAddress} · {t.name}</p>
    </div>
  ) },
  { key: "urgency", label: "Urgency", render: (t) => (
    <div className="flex flex-col items-start gap-1">
      <StatusBadge status={t.urgency} />
      {t.escalated && <span className="flex items-center gap-1 text-xs text-red-600"><AlertTriangle className="h-3 w-3" />On-call alerted</span>}
    </div>
  ) },
  { key: "status", label: "Status", render: (t) => <StatusBadge status={t.status} />, hideOnMobile: true },
];

export function RepairsTab() {
  return (
    <Resource query={useResource("repairs")} empty={{ title: "No repairs logged yet", description: "Repairs tenants report by phone appear here, triaged by urgency." }}>
      {(rows) => <DataTable columns={columns} rows={rows} rowKey={(t) => t.ref} />}
    </Resource>
  );
}
