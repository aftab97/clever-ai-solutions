import type { PortalViewing } from "@cas/shared/browser";
import { formatTime } from "../../lib/format";
import { DataTable, Resource, StatusBadge, type Column } from "../components/display";
import { useResource } from "../context";

const columns: Column<PortalViewing>[] = [
  { key: "when", label: "Viewing", render: (v) => <span className="whitespace-nowrap font-medium text-gray-900">{formatTime(v.slotStart)}</span> },
  { key: "property", label: "Property", render: (v) => (
    <div><p className="text-gray-900">{v.propertyAddress ?? "—"}</p>{v.propertyRef && <p className="text-xs text-gray-400">Ref {v.propertyRef}</p>}</div>
  ) },
  { key: "name", label: "Booked by", render: (v) => v.name, hideOnMobile: true },
  { key: "mobile", label: "Mobile", render: (v) => <span className="font-mono text-xs">{v.mobile}</span>, hideOnMobile: true },
  { key: "status", label: "Status", render: (v) => <StatusBadge status={v.status} /> },
];

export function ViewingsTab() {
  return (
    <Resource query={useResource("viewings")} empty={{ title: "No viewings booked yet", description: "Viewings your receptionist books from calls appear here." }}>
      {(rows) => <DataTable columns={columns} rows={rows} rowKey={(v) => v.id} />}
    </Resource>
  );
}
