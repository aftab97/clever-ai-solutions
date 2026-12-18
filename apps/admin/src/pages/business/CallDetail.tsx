// Admin call view: the shared CallView plus the recording player (admins only; the client portal has no audio).
import { useEffect, useState, type ReactNode } from "react";
import type { CallRecord } from "@cas/shared/browser";
import { CallView } from "../../components/calls/CallView";
import { api } from "../../lib/api";

function RecordingPlayer({ callId }: { callId: string }) {
  const [state, setState] = useState<{ status: "idle" | "loading" | "ready" | "error"; url?: string; error?: string }>({ status: "idle" });
  useEffect(() => setState({ status: "idle" }), [callId]);

  const load = async () => {
    setState({ status: "loading" });
    try {
      const { url } = await api<{ url: string }>(`/calls/${encodeURIComponent(callId)}/recording`);
      setState({ status: "ready", url });
    } catch (err) {
      setState({ status: "error", error: (err as Error).message });
    }
  };

  if (state.status === "ready" && state.url) {
    return (
      <div className="space-y-2">
        <audio controls autoPlay src={state.url} className="w-full" onError={() => setState({ status: "error", error: "The recording link expired or couldn't be played. Try again." })} />
        <div className="flex justify-end">
          <a href={state.url} target="_blank" rel="noreferrer" className="text-xs font-medium text-primary-600 hover:text-primary-700">Download recording</a>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
      <button
        type="button"
        onClick={load}
        disabled={state.status === "loading"}
        aria-label="Play recording"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-600 text-white shadow-sm hover:bg-primary-700 disabled:opacity-60"
      >
        {state.status === "loading" ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
        ) : (
          <svg viewBox="0 0 20 20" fill="currentColor" className="ml-0.5 h-5 w-5"><path d="M6.3 2.84A1.5 1.5 0 0 0 4 4.11v11.78a1.5 1.5 0 0 0 2.3 1.27l9.344-5.891a1.5 1.5 0 0 0 0-2.538L6.3 2.841Z" /></svg>
        )}
      </button>
      <div className="min-w-0">
        <p className="text-sm font-medium text-gray-900">Call recording</p>
        <p className={`text-xs ${state.status === "error" ? "text-red-600" : "text-gray-500"}`}>
          {state.status === "error" ? state.error : state.status === "loading" ? "Fetching a secure link…" : "Press play to listen"}
        </p>
      </div>
    </div>
  );
}

/** `events` (the call's event timeline) shows under the summary, above the recording. */
export function CallDetail({ call, events }: { call: CallRecord; events?: ReactNode }) {
  return (
    <CallView
      call={{
        startedAt: call.started_at ?? call.created_at,
        durationSeconds: call.duration_seconds,
        caller: call.customer_number ?? "Unknown",
        endedReason: call.ended_reason,
        summary: call.summary,
        transcript: call.transcript,
      }}
      media={events || call.recording_url ? <>{events}{call.recording_url && <RecordingPlayer callId={call.id} />}</> : undefined}
    />
  );
}
