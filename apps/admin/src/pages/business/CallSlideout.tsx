// One call in a slideout: facts, summary, what happened (events), recording and transcript.
// Used by the Spend page and the business Activity tab.
import { useQuery } from "@tanstack/react-query";
import { Ban, CalendarCheck, Mail, MessageSquare, PhoneIncoming, PhoneOff, UserPlus, Wrench, Zap } from "lucide-react";
import type { ReactNode } from "react";
import type { CallEvent, CallEventKind, CallEventsResponse } from "@cas/shared/browser";
import { Alert, Slideout, Spinner } from "../../components/ui";
import { api, clockTime, duration, usd } from "../../lib/api";
import { CallDetail } from "./CallDetail";

const ICON: Record<CallEventKind, ReactNode> = {
  call_start: <PhoneIncoming className="h-4 w-4" />,
  tool: <Zap className="h-4 w-4" />,
  notification: <Mail className="h-4 w-4" />,
  limit: <Ban className="h-4 w-4" />,
  call_end: <PhoneOff className="h-4 w-4" />,
  booking: <CalendarCheck className="h-4 w-4" />,
  repair: <Wrench className="h-4 w-4" />,
  lead: <UserPlus className="h-4 w-4" />,
  message: <MessageSquare className="h-4 w-4" />,
};

/** "+1:05" from the start of the call. */
function offset(at: string, start: string): string {
  const s = Math.max(0, Math.round((new Date(at).getTime() - new Date(start).getTime()) / 1000));
  return `+${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function CallEvents({ events, detailed }: { events: CallEvent[]; detailed: boolean }) {
  const start = events[0]?.at;
  return (
    <div>
      <p className="mb-2 text-xs font-medium uppercase tracking-wider text-gray-400">What happened</p>
      {!detailed && (
        <p className="mb-3 text-xs text-gray-500">Detailed events are recorded from 18 Dec 2026. This call's list is rebuilt from its bookings, repairs, leads, messages and the texts or emails sent around it.</p>
      )}
      {events.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-200 px-4 py-4 text-center text-sm text-gray-400">No events recorded</p>
      ) : (
        <ol className="relative space-y-3 border-l border-gray-200 pl-5">
          {events.map((e, i) => (
            <li key={i} className="relative">
              <span className={`absolute -left-[31px] flex h-6 w-6 items-center justify-center rounded-full ring-4 ring-white ${
                e.ok === false ? "bg-red-50 text-red-600" : e.kind === "call_start" || e.kind === "call_end" ? "bg-gray-100 text-gray-600" : "bg-primary-50 text-primary-700"}`}>
                {ICON[e.kind]}
              </span>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className={`text-sm font-medium ${e.ok === false ? "text-red-700" : "text-gray-900"}`}>{e.label}</span>
                <span className="text-xs tabular-nums text-gray-400" title={clockTime(e.at)}>{start ? offset(e.at, start) : clockTime(e.at)}</span>
              </div>
              {e.detail && <p className="mt-0.5 break-words text-xs leading-relaxed text-gray-600">{e.detail}</p>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function CallSlideout({ callId, onClose }: { callId: string | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["call-events", callId],
    queryFn: () => api<CallEventsResponse>(`/calls/${encodeURIComponent(callId!)}/events`),
    enabled: !!callId,
  });
  const call = q.data?.call;
  const subtitle = call
    ? [call.business_name, call.customer_number ?? "Unknown caller", duration(call.duration_seconds), call.cost_usd != null ? usd(call.cost_usd) : null].filter(Boolean).join(" · ")
    : undefined;
  return (
    <Slideout open={!!callId} onClose={onClose} title="Call" subtitle={subtitle}>
      {q.isLoading && <div className="flex justify-center py-10"><Spinner /></div>}
      {q.error && <Alert tone="red">{(q.error as Error).message}</Alert>}
      {q.data && <CallDetail call={q.data.call} events={<CallEvents events={q.data.events} detailed={q.data.detailed} />} />}
    </Slideout>
  );
}
