// One call, read-only: key facts, summary and the transcript as a chat. Shared by the admin and the client portal;
// anything extra (the admin's recording player) comes in through the `media` slot.
import { useMemo, useState, type ReactNode } from "react";
import { duration, formatDate } from "../../lib/format";

export type CallViewData = {
  startedAt: string;
  durationSeconds: number | null;
  caller: string;
  endedReason: string | null;
  summary: string | null;
  transcript: string | null;
};

type Turn = { speaker: "receptionist" | "caller" | "other"; text: string };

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

const speakerLabel = { caller: "Caller", receptionist: "AI receptionist", other: "Note" } as const;
const bubble = {
  caller: "rounded-br-md bg-primary-600 text-white",
  receptionist: "rounded-bl-md bg-gray-100 text-gray-900",
  other: "bg-amber-50 text-amber-900",
} as const;

export function Transcript({ raw }: { raw: string | null }) {
  const turns = useMemo(() => parseTranscript(raw), [raw]);
  const [copied, setCopied] = useState(false);
  const callerTurns = turns.filter((t) => t.speaker === "caller").length;
  const copy = async () => {
    await navigator.clipboard.writeText(turns.map((t) => `${speakerLabel[t.speaker]}: ${t.text}`).join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-medium uppercase tracking-wider text-gray-400">
          Transcript {turns.length > 0 && <span className="normal-case tracking-normal">· {turns.length} turns, {callerTurns} from the caller</span>}
        </p>
        {turns.length > 0 && <button type="button" onClick={copy} className="text-xs font-medium text-primary-600 hover:text-primary-700">{copied ? "Copied" : "Copy"}</button>}
      </div>
      {turns.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-200 px-4 py-6 text-center text-sm text-gray-400">No transcript for this call</p>
      ) : (
        <ol className="space-y-3">
          {turns.map((t, i) => (
            <li key={i} className={`flex ${t.speaker === "caller" ? "justify-end" : "justify-start"}`}>
              <div className={`flex max-w-[85%] flex-col ${t.speaker === "caller" ? "items-end" : "items-start"}`}>
                <span className="mb-1 px-1 text-[11px] font-medium text-gray-400">{speakerLabel[t.speaker]}</span>
                <p className={`whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${bubble[t.speaker]}`}>{t.text}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function CallView({ call, media }: { call: CallViewData; media?: ReactNode }) {
  const facts: [string, string][] = [
    ["When", formatDate(call.startedAt)],
    ["Length", duration(call.durationSeconds)],
    ["Caller", call.caller],
    ["Ended", call.endedReason?.replace(/-/g, " ") ?? "—"],
  ];
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {facts.map(([k, v]) => (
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
      {media}
      <Transcript raw={call.transcript} />
    </div>
  );
}
