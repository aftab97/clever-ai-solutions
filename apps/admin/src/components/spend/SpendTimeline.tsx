// Voice spend over time: running total, one dot per call, with the calls table and the call slideout.
// Used by the Spend page (any business, or all) and by each business's Spend tab (that business only).
import { useQuery } from "@tanstack/react-query";
import { LineChart as LineChartIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { SpendPoint, SpendTimeline as SpendTimelineData } from "@cas/shared/browser";
import { Alert, Card, CardContent, CardHeader, EmptyState, Select, Skeleton, Stat, Table, TableSkeleton, TBody, TD, THead, TR } from "../ui";
import { api, duration, formatTime, usd } from "../../lib/api";
import { CallSlideout } from "../../pages/business/CallSlideout";

export const RANGES = [
  { id: "24h", label: "24 hours", short: "24h", hours: 24 },
  { id: "7d", label: "7 days", short: "7d", hours: 24 * 7 },
  { id: "30d", label: "30 days", short: "30d", hours: 24 * 30 },
  { id: "demo", label: "Since demo started", short: "Demo", hours: null },
] as const;
export type RangeId = (typeof RANGES)[number]["id"];

// Chart tokens: the admin's primary blue for the one series, recessive greys for grid, axes and reference lines.
const SERIES = "#2563eb";
const GRID = "#eef0f3";
const AXIS = "#6b7280";
const REF = "#4b5563";

type Point = { t: number; cumulative: number; call?: SpendPoint };

// Axis labels: clock times for a day, day + time for up to ~10 days (so ticks on the same day stay distinct), dates beyond.
const shortTime = (ms: number, spanHours: number) =>
  new Date(ms).toLocaleString("en-GB", spanHours <= 30
    ? { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" }
    : spanHours <= 24 * 10
      ? { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }
      : { timeZone: "Europe/London", day: "numeric", month: "short" });

function ChartTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: unknown }> }) {
  const p = payload?.[0]?.payload as Point | undefined;
  if (!active || !p?.call) return null;
  const c = p.call;
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-md">
      <p className="font-medium text-gray-900">{formatTime(c.at)}</p>
      <p className="mt-1 text-gray-700">This call <span className="font-semibold text-gray-900">{usd(c.cost_usd)}</span> · {duration(c.duration_seconds)}</p>
      <p className="text-gray-700">Running total <span className="font-semibold text-gray-900">{usd(c.cumulative_usd)}</span></p>
      <p className="mt-1 text-gray-500">{[c.business_name, c.customer_number].filter(Boolean).join(" · ")}</p>
      <p className="mt-1 text-primary-700">Click to open the call</p>
    </div>
  );
}

function SpendChart({ data, from, onPick }: { data: SpendTimelineData; from: number | null; onPick: (id: string) => void }) {
  const points = useMemo<Point[]>(() => {
    const calls = data.calls.map((c) => ({ t: new Date(c.at).getTime(), cumulative: c.cumulative_usd, call: c }));
    const first = calls[0]?.t ?? Date.now();
    const start = Math.min(from ?? first, first);
    // Start the step at $0 and carry the running total on to now.
    return [{ t: start, cumulative: 0 }, ...calls, { t: Math.max(Date.now(), calls.at(-1)?.t ?? 0), cumulative: data.total_usd }];
  }, [data, from]);
  const tMin = points[0]!.t;
  const tMax = points.at(-1)!.t;
  const spanHours = (tMax - tMin) / 3600_000;
  // Evenly spaced ticks: letting the axis tick at each call stacks labels when calls bunch together.
  const ticks = tMax > tMin ? Array.from({ length: 5 }, (_, i) => tMin + ((tMax - tMin) * i) / 4) : [tMin];
  const yMax = Math.max(data.total_usd, data.cap_usd ?? 0, 0.5) * 1.15;
  const period = data.period_start ? new Date(data.period_start).getTime() : null;

  return (
    <div className="h-80 w-full" role="img" aria-label={`Running voice spend, ${usd(data.total_usd)} over ${data.calls.length} calls. The table below lists each call.`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={points}
          margin={{ top: 16, right: 24, bottom: 8, left: 4 }}
          onClick={(state) => {
            const i = state?.activeTooltipIndex;
            const call = i == null ? undefined : points[Number(i)]?.call;
            if (call) onPick(call.id);
          }}
          style={{ cursor: "pointer" }}
        >
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={[tMin, tMax]} ticks={ticks} interval="preserveStartEnd" tickFormatter={(v: number) => shortTime(v, spanHours)}
            tick={{ fill: AXIS, fontSize: 12 }} axisLine={{ stroke: "#d1d5db" }} tickLine={false} minTickGap={24} />
          <YAxis domain={[0, yMax]} tickFormatter={(v: number) => `$${v.toFixed(v < 10 ? 2 : 0)}`} tick={{ fill: AXIS, fontSize: 12 }}
            axisLine={false} tickLine={false} width={52} />
          {data.cap_usd != null && (
            <ReferenceLine y={data.cap_usd} stroke={REF} strokeDasharray="6 4" strokeWidth={1.5}
              label={{ value: `Cap ${usd(data.cap_usd)}`, position: "insideTopRight", fill: REF, fontSize: 12 }} />
          )}
          {period != null && period >= tMin && period <= tMax && (
            <ReferenceLine x={period} stroke={REF} strokeDasharray="3 3" strokeWidth={1.5}
              label={{ value: "Demo started", position: "insideTopLeft", fill: REF, fontSize: 12 }} />
          )}
          <Tooltip content={(props) => <ChartTooltip active={props.active} payload={props.payload as ReadonlyArray<{ payload?: unknown }>} />} cursor={{ stroke: "#9ca3af", strokeDasharray: "3 3" }} isAnimationActive={false} />
          <Line
            type="stepAfter"
            dataKey="cumulative"
            stroke={SERIES}
            strokeWidth={2}
            isAnimationActive={false}
            dot={(props: { cx?: number; cy?: number; index?: number; payload?: Point }) => {
              const { cx, cy, payload, index } = props;
              if (cx == null || cy == null || !payload?.call) return <g key={`d${index}`} />;
              const id = payload.call.id;
              return (
                <g key={id} onClick={(e) => { e.stopPropagation(); onPick(id); }} style={{ cursor: "pointer" }}>
                  <circle cx={cx} cy={cy} r={12} fill="transparent" />
                  <circle cx={cx} cy={cy} r={5} fill={SERIES} stroke="#ffffff" strokeWidth={2} />
                </g>
              );
            }}
            activeDot={(props: { cx?: number; cy?: number; payload?: Point }) =>
              props.cx == null || props.cy == null || !props.payload?.call
                ? <g />
                : <circle cx={props.cx} cy={props.cy} r={7} fill={SERIES} stroke="#ffffff" strokeWidth={2} />}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}


export const isRangeId = (v: string | null): v is RangeId => RANGES.some((r) => r.id === v);

type Props = {
  /** A business id, or "all". */
  business: string;
  /** Shown in the stat tile and chart subtitle; omit for all businesses. */
  businessName?: string;
  range: RangeId;
  onRange: (r: RangeId) => void;
  /** Label for the "demo" range (e.g. "All time" when the business has no demo number). */
  demoLabel?: string;
  /** Extra controls placed before the range buttons (the Spend page's business picker). */
  toolbar?: ReactNode;
};

export function SpendTimeline({ business, businessName, range, onRange, demoLabel, toolbar }: Props) {
  const all = business === "all";
  const [openCall, setOpenCall] = useState<string | null>(null);
  const [sort, setSort] = useState<"newest" | "oldest" | "cost">("newest");

  const from = useMemo(() => {
    const r = RANGES.find((x) => x.id === range)!;
    return r.hours == null ? "demo" : new Date(Date.now() - r.hours * 3600_000).toISOString();
    // Recomputed when the range changes; refetches keep the same window start.
  }, [range]);

  const spend = useQuery({
    queryKey: ["spend-timeline", business, range, from],
    queryFn: () => api<SpendTimelineData>(`/spend?business=${encodeURIComponent(business)}&from=${encodeURIComponent(from)}`),
    refetchInterval: 60_000,
  });

  const d = spend.data;
  const rows = useMemo(() => {
    const list = [...(d?.calls ?? [])];
    if (sort === "newest") list.reverse();
    if (sort === "cost") list.sort((a, b) => b.cost_usd - a.cost_usd);
    return list;
  }, [d, sort]);
  const chartFrom = d?.from ? new Date(d.from).getTime() : null;
  const minutes = Math.round((d?.calls ?? []).reduce((s, c) => s + (c.duration_seconds ?? 0), 0) / 60);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {toolbar}
        <div className="flex w-full rounded-lg border border-gray-200 bg-white p-1 sm:inline-flex sm:w-auto" role="group" aria-label="Time range">
          {RANGES.map((r) => {
            const disabled = r.id === "demo" && all;
            return (
              <button key={r.id} type="button" disabled={disabled} onClick={() => onRange(r.id)} aria-pressed={range === r.id}
                title={disabled ? "Pick a business to see its demo period" : undefined}
                className={`min-h-[40px] flex-1 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors sm:min-h-[36px] sm:flex-none ${
                  range === r.id ? "bg-primary-600 text-white" : "text-gray-600 hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-300 disabled:hover:bg-transparent"}`}>
                <span className="sm:hidden">{r.id === "demo" && demoLabel ? demoLabel : r.short}</span>
                <span className="hidden sm:inline">{r.id === "demo" && demoLabel ? demoLabel : r.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {spend.error && <Alert tone="red">{(spend.error as Error).message}</Alert>}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat label="Spend" value={d ? usd(d.total_usd) : "—"} hint={businessName ?? "All businesses"} />
        <Stat label="Calls" value={d ? d.calls.length : "—"} hint={d ? `${minutes} min talk time` : undefined} />
        <Stat label="Average per call" value={d && d.calls.length ? usd(d.total_usd / d.calls.length) : "—"} />
        <Stat label="Demo cap" value={d?.cap_usd != null ? usd(d.cap_usd) : "—"}
          hint={all ? "Pick a business" : d?.cap_usd != null ? "Counted since the demo number was assigned" : "No cap on this business"} />
      </div>

      <Card>
        <CardHeader title="Running total" subtitle={`${businessName ?? "All businesses"}: each dot is one call`} />
        <CardContent>
          {spend.isLoading ? <Skeleton className="h-80 w-full" /> : d && d.calls.length > 0 ? (
            <SpendChart data={d} from={chartFrom} onPick={setOpenCall} />
          ) : (
            <EmptyState icon={<LineChartIcon className="h-10 w-10" />} title="No calls in this period" description="Calls show here once they end. Try a longer range." />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Calls" subtitle="The same calls as the chart" actions={
          <div className="w-44">
            <Select aria-label="Sort calls" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="cost">Highest cost</option>
            </Select>
          </div>
        } />
        {spend.isLoading ? <TableSkeleton /> : rows.length === 0 ? (
          <CardContent><p className="text-sm text-gray-500">No calls in this period.</p></CardContent>
        ) : (
          <Table>
            <THead columns={["When", ...(all ? ["Business"] : []), "Caller", "Length", { label: "Cost", align: "right" }, { label: "Running total", align: "right" }, "Ended"]} />
            <TBody>
              {rows.map((c) => (
                <TR key={c.id} onClick={() => setOpenCall(c.id)}>
                  <TD>{formatTime(c.at)}</TD>
                  {all && <TD>{c.business_name ?? "—"}</TD>}
                  <TD className="font-mono text-xs">{c.customer_number ?? "—"}</TD>
                  <TD>{duration(c.duration_seconds)}</TD>
                  <TD right className="tabular-nums font-medium">{usd(c.cost_usd)}</TD>
                  <TD right className="tabular-nums text-gray-600">{usd(c.cumulative_usd)}</TD>
                  <TD className="text-gray-600">{c.ended_reason?.replace(/-/g, " ") ?? "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <CallSlideout callId={openCall} onClose={() => setOpenCall(null)} />
    </div>
  );
}
