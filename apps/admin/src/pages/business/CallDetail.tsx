import { useEffect, useMemo, useState } from "react";
import type { CallRecord } from "@cas/shared/browser";
import { api, formatDate } from "../../lib/api";

type Turn = { speaker: "receptionist" | "caller" | "other"; text: string };

const duration = (s: number | null) => (s == null ? "—" : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);

/** Vapi transcripts are "AI: …" / "User: …" lines. Consecutive lines from the same speaker become one bubble. */
export function parseTranscript(raw: string | null): Turn[] {
  if (!raw?.trim()) return [];
  const turns: Turn[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*(AI|Assistant|Bot|User|Customer|Caller)\s*:\s*(.*)$/i);
    const who = m?.[1] ?? "";
    const speaker: Turn["speaker"] = m ? (/^(ai|assistant|bot)$/i.test(who) ? "receptionist" : "caller") : "other";
    const text = (m?.[2] ?? line).trim();
    if (!text) continue;
    const last = turns[turns.length - 1];
    if (last && (last.speaker === speaker || (speaker === "other" && last))) last.text += ` ${text}`;
    else turns.push({ speaker, text });
  }
  return turns;
}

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

export function CallDetail({ call }: { call: CallRecord }) {
  const turns = useMemo(() => parseTranscript(call.transcript), [call.transcript]);
  const [copied, setCopied] = useState(false);
  const callerTurns = turns.filter((t) => t.speaker === "caller").length;

  const copy = async () => {
    await navigator.clipboard.writeText(turns.map((t) => `${t.speaker === "caller" ? "Caller" : t.speaker === "receptionist" ? "Receptionist" : ""}: ${t.text}`).join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["When", formatDate(call.started_at ?? call.created_at)],
          ["Length", duration(call.duration_seconds)],
          ["Caller", call.customer_number ?? "Unknown"],
          ["Ended", call.ended_reason?.replace(/-/g, " ") ?? "—"],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg border border-gray-200 bg-white px-3 py-2">
            <dt className="text-[11px] font-medium uppercase tracking-wider text-gray-400">{k}</dt>
            <dd className="mt-0.5 truncate text-sm text-gray-900" title={v}>{v}</dd>
          </div>
        ))}
      </dl>

      {call.summary && (
        <div className="rounded-lg border border-primary-100 bg-primary-50 px-4 py-3">
          <p className="mb-1 text-xs font-medium uppercase tracking-wider text-primary-700">Summary</p>
          <p className="text-sm leading-relaxed text-gray-800">{call.summary}</p>
        </div>
      )}

      {call.recording_url && <RecordingPlayer callId={call.id} />}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-medium uppercase tracking-wider text-gray-400">
            Transcript {turns.length > 0 && <span className="normal-case tracking-normal text-gray-400">· {turns.length} turns, {callerTurns} from the caller</span>}
          </p>
          {turns.length > 0 && (
            <button type="button" onClick={copy} className="text-xs font-medium text-primary-600 hover:text-primary-700">{copied ? "Copied" : "Copy"}</button>
          )}
        </div>
        {turns.length === 0 ? (
          <p className="rounded-lg border border-dashed border-gray-200 px-4 py-6 text-center text-sm text-gray-400">No transcript for this call</p>
        ) : (
          <ol className="space-y-3">
            {turns.map((t, i) => (
              <li key={i} className={`flex ${t.speaker === "caller" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] ${t.speaker === "caller" ? "items-end" : "items-start"} flex flex-col`}>
                  <span className="mb-1 px-1 text-[11px] font-medium text-gray-400">
                    {t.speaker === "caller" ? "Caller" : t.speaker === "receptionist" ? "AI receptionist" : "Note"}
                  </span>
                  <p
                    className={`whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                      t.speaker === "caller"
                        ? "rounded-br-md bg-primary-600 text-white"
                        : t.speaker === "receptionist"
                          ? "rounded-bl-md bg-gray-100 text-gray-900"
                          : "bg-amber-50 text-amber-900"
                    }`}
                  >
                    {t.text}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
