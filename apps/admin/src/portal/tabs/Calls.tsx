// Calls (with summary and transcript, no audio), leads and messages the receptionist took.
import { useState } from "react";
import type { PortalCall, PortalLead, PortalMessage } from "@cas/shared/browser";
import { CallView } from "../../components/calls/CallView";
import { Badge, Slideout, TabBar } from "../../components/ui";
import { duration, formatDate } from "../../lib/format";
import { DataTable, Resource, StatusBadge, type Column } from "../components/display";
import { useResource } from "../context";

const callColumns: Column<PortalCall>[] = [
  { key: "when", label: "When", render: (c) => <span className="whitespace-nowrap text-gray-900">{formatDate(c.startedAt)}</span> },
  { key: "caller", label: "Caller", render: (c) => <span className="font-mono text-xs">{c.caller}</span>, hideOnMobile: true },
  { key: "length", label: "Length", render: (c) => duration(c.durationSeconds), hideOnMobile: true },
  { key: "summary", label: "Summary", render: (c) => (
    <div className="max-w-xl">
      <p className="line-clamp-2 text-gray-700">{c.summary ?? "No summary"}</p>
      {c.outOfHours && <Badge tone="purple" className="mt-1">Out of hours</Badge>}
    </div>
  ) },
];

const leadColumns: Column<PortalLead>[] = [
  { key: "when", label: "When", render: (l) => <span className="whitespace-nowrap">{formatDate(l.createdAt)}</span> },
  { key: "kind", label: "Type", render: (l) => <Badge tone="blue">{l.kind.replace(/_/g, " ")}</Badge> },
  { key: "name", label: "Name", render: (l) => <span className="text-gray-900">{l.name}</span> },
  { key: "mobile", label: "Mobile", render: (l) => <span className="font-mono text-xs">{l.mobile}</span>, hideOnMobile: true },
  { key: "summary", label: "Details", render: (l) => <p className="max-w-md text-gray-700">{l.summary}</p>, hideOnMobile: true },
];

const messageColumns: Column<PortalMessage>[] = [
  { key: "when", label: "When", render: (m) => <span className="whitespace-nowrap">{formatDate(m.createdAt)}</span> },
  { key: "for", label: "For", render: (m) => m.forTeam },
  { key: "name", label: "From", render: (m) => <span className="text-gray-900">{m.name}</span>, hideOnMobile: true },
  { key: "message", label: "Message", render: (m) => <p className="max-w-md text-gray-700">{m.message}</p> },
  { key: "priority", label: "Priority", render: (m) => <StatusBadge status={m.priority} />, hideOnMobile: true },
];

export function CallsTab() {
  const q = useResource("activity");
  const [view, setView] = useState("calls");
  const [open, setOpen] = useState<PortalCall | null>(null);
  return (
    <Resource query={q} empty={{ title: "No calls yet", description: "Calls to your AI receptionist appear here." }}
      isEmpty={(a) => !a.calls.length && !a.leads.length && !a.messages.length}>
      {(a) => (
        <div className="space-y-4">
          <TabBar active={view} onChange={setView} tabs={[
            { id: "calls", label: "Calls", count: a.calls.length },
            { id: "leads", label: "Leads", count: a.leads.length },
            { id: "messages", label: "Messages", count: a.messages.length },
          ]} />
          {view === "calls" && <DataTable columns={callColumns} rows={a.calls} rowKey={(c) => c.id} onRowClick={setOpen} />}
          {view === "leads" && <DataTable columns={leadColumns} rows={a.leads} rowKey={(l) => l.id} />}
          {view === "messages" && <DataTable columns={messageColumns} rows={a.messages} rowKey={(m) => m.id} />}
          <Slideout open={!!open} onClose={() => setOpen(null)} title="Call" subtitle={open ? formatDate(open.startedAt) : undefined}>
            {open && <CallView call={open} />}
          </Slideout>
        </div>
      )}
    </Resource>
  );
}
