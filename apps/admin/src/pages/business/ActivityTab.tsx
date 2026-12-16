import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Business, CallRecord, CoreActivity, VerticalDefinition } from "@cas/shared/browser";
import { Badge, CodeBlock, EmptyState, Slideout, Stat, Table, TableSkeleton, TabBar, TBody, TD, THead, TR } from "../../components/ui";
import { api, formatDate } from "../../lib/api";

const duration = (s: number | null) => (s == null ? "—" : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);

export function ActivityTab({ business, vertical }: { business: Business; vertical?: VerticalDefinition }) {
  const q = useQuery({ queryKey: ["activity", business.id], queryFn: () => api<CoreActivity>(`/businesses/${business.id}/activity`), refetchInterval: 15000 });
  const [tab, setTab] = useState("calls");
  const [call, setCall] = useState<CallRecord | null>(null);
  if (q.isLoading) return <TableSkeleton />;
  const a = q.data ?? { calls: [], leads: [], messages: [], notifications: [] };
  const totalCost = a.calls.reduce((s, c) => s + Number(c.cost_usd ?? 0), 0);
  const minutes = Math.round(a.calls.reduce((s, c) => s + (c.duration_seconds ?? 0), 0) / 60);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Calls" value={a.calls.length} />
        <Stat label="Minutes" value={minutes} />
        <Stat label="Leads" value={a.leads.length} />
        <Stat label="Voice cost" value={`$${totalCost.toFixed(2)}`} hint="As reported by Vapi" />
      </div>
      <TabBar active={tab} onChange={setTab} tabs={[
        { id: "calls", label: "Calls", count: a.calls.length },
        { id: "leads", label: "Leads", count: a.leads.length },
        { id: "messages", label: "Messages", count: a.messages.length },
        { id: "texts", label: "Texts & alerts", count: a.notifications.length },
      ]} />

      {tab === "calls" && (a.calls.length === 0 ? <EmptyState title="No calls yet" description="Calls appear here when they end." /> : (
        <Table>
          <THead columns={["When", "Caller", "Length", "Summary", "Ended"]} />
          <TBody>
            {a.calls.map((c) => (
              <TR key={c.id} onClick={() => setCall(c)}>
                <TD className="whitespace-nowrap text-gray-900">{formatDate(c.started_at ?? c.created_at)}</TD>
                <TD className="font-mono text-xs">{c.customer_number ?? "—"}</TD>
                <TD>{duration(c.duration_seconds)}</TD>
                <TD className="max-w-md truncate">{c.summary ?? <span className="text-gray-400">No summary</span>}</TD>
                <TD>{c.ended_reason?.replace(/-/g, " ") ?? "—"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      ))}

      {tab === "leads" && (a.leads.length === 0 ? <EmptyState title="No leads yet" /> : (
        <Table>
          <THead columns={["Lead", "Type", "Contact", "Captured"]} />
          <TBody>
            {a.leads.map((l) => (
              <TR key={l.id}>
                <TD><div className="flex flex-col"><span className="text-gray-900 font-medium">{l.full_name}</span><span className="text-xs">{l.summary}</span></div></TD>
                <TD><Badge tone="purple">{vertical?.leadKinds[l.kind] ?? l.kind}</Badge></TD>
                <TD><div className="flex flex-col"><span className="font-mono text-xs">{l.mobile}</span>{l.email && <span className="text-xs">{l.email}</span>}</div></TD>
                <TD>{formatDate(l.created_at)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      ))}

      {tab === "messages" && (a.messages.length === 0 ? <EmptyState title="No messages yet" /> : (
        <Table>
          <THead columns={["For", "From", "Message", "Priority", "Taken"]} />
          <TBody>
            {a.messages.map((m) => (
              <TR key={m.id}>
                <TD className="text-gray-900">{m.for_team}</TD>
                <TD><div className="flex flex-col"><span className="text-gray-900">{m.caller_name}</span><span className="text-xs font-mono">{m.mobile}</span></div></TD>
                <TD className="max-w-md">{m.message}</TD>
                <TD><Badge tone={m.priority === "high" ? "red" : "gray"}>{m.priority}</Badge></TD>
                <TD>{formatDate(m.created_at)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      ))}

      {tab === "texts" && (a.notifications.length === 0 ? <EmptyState title="Nothing sent yet" /> : (
        <Table>
          <THead columns={["Channel", "To", "Content", "Status", "Sent"]} />
          <TBody>
            {a.notifications.map((n) => (
              <TR key={n.id}>
                <TD><Badge tone={n.channel === "voice" ? "orange" : "blue"}>{n.channel === "voice" ? "Alert call" : "SMS"}</Badge></TD>
                <TD className="font-mono text-xs">{n.to_number}</TD>
                <TD className="max-w-md">{n.body}{n.error && <span className="block text-xs text-red-600 mt-1">{n.error}</span>}</TD>
                <TD><Badge tone={n.status === "sent" ? "green" : n.status === "failed" ? "red" : "gray"}>{n.status === "logged" ? "Logged (not sent)" : n.status}</Badge></TD>
                <TD>{formatDate(n.created_at)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      ))}

      <Slideout open={!!call} onClose={() => setCall(null)} title="Call" subtitle={call && `${formatDate(call.started_at)} · ${duration(call.duration_seconds)} · ${call.customer_number ?? ""}`}>
        {call && (
          <div className="space-y-4">
            {call.summary && <div><p className="text-xs font-medium text-gray-400 uppercase tracking-wider mb-1">Summary</p><p className="text-sm text-gray-700">{call.summary}</p></div>}
            {call.recording_url && <audio controls src={call.recording_url} className="w-full" />}
            <div><p className="text-xs font-medium text-gray-400 uppercase tracking-wider mb-1">Transcript</p><CodeBlock>{call.transcript ?? "No transcript"}</CodeBlock></div>
          </div>
        )}
      </Slideout>
    </div>
  );
}
