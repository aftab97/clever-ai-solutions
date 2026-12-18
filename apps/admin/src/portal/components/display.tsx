// Read-only building blocks every portal tab is made of. None of them takes input or changes data.
import type { UseQueryResult } from "@tanstack/react-query";
import { AlertTriangle, Inbox } from "lucide-react";
import type { ReactNode } from "react";
import { Badge, Card, CardContent, CardHeader, EmptyState, TableSkeleton, type BadgeTone } from "../../components/ui";

export function SectionCard({ title, subtitle, actions, children, flush = false }: {
  title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean;
}) {
  return (
    <Card>
      <CardHeader title={title} subtitle={subtitle} actions={actions} />
      {flush ? children : <CardContent>{children}</CardContent>}
    </Card>
  );
}

export type Field = { label: string; value: ReactNode; hint?: string; wide?: boolean };

/** Label/value pairs. Empty values show a dash, never an input. */
export function FieldList({ fields }: { fields: Field[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
      {fields.map((f) => (
        <div key={f.label} className={f.wide ? "sm:col-span-2" : undefined}>
          <dt className="text-xs font-medium uppercase tracking-wider text-gray-400">{f.label}</dt>
          {f.hint && <p className="mt-0.5 text-xs text-gray-400">{f.hint}</p>}
          <dd className="mt-1 text-sm text-gray-900">{isEmpty(f.value) ? <span className="text-gray-400">—</span> : f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const isEmpty = (v: ReactNode) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** Day-by-day rows (opening hours, viewing times). */
export function WeekTable({ rows }: { rows: { day: string; value: string | null; empty: string }[] }) {
  return (
    <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
      {rows.map((r) => (
        <li key={r.day} className="flex items-center justify-between px-4 py-2 text-sm">
          <span className="w-12 font-medium text-gray-600">{r.day}</span>
          <span className={r.value ? "text-gray-900" : "text-gray-400"}>{r.value ?? r.empty}</span>
        </li>
      ))}
    </ul>
  );
}

export function StatTile({ icon, label, value, hint }: { icon: ReactNode; label: string; value: ReactNode; hint?: string }) {
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-500">{label}</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-gray-900 sm:text-3xl">{value}</p>
          {hint && <p className="mt-1 hidden text-xs text-gray-400 sm:block">{hint}</p>}
        </div>
        <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-700 sm:flex">{icon}</div>
      </div>
    </Card>
  );
}

export type Column<T> = {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  align?: "left" | "right";
  /** Hidden on small screens to keep tables readable on a phone. */
  hideOnMobile?: boolean;
  className?: string;
};

export function DataTable<T>({ columns, rows, rowKey, onRowClick }: {
  columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; onRowClick?: (row: T) => void;
}) {
  const hide = (c: Column<T>) => (c.hideOnMobile ? "hidden md:table-cell" : "");
  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={`px-4 py-3 text-xs font-medium uppercase tracking-wider text-gray-500 sm:px-6 ${c.align === "right" ? "text-right" : "text-left"} ${hide(c)}`}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 bg-white">
            {rows.map((r) => (
              <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={onRowClick ? "cursor-pointer hover:bg-gray-50" : ""}>
                {columns.map((c) => (
                  <td key={c.key} className={`px-4 py-3 align-top text-sm text-gray-600 sm:px-6 ${c.align === "right" ? "text-right whitespace-nowrap" : ""} ${hide(c)} ${c.className ?? ""}`}>
                    {c.render(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Loading, error and empty states around any portal query, so tabs only describe the happy path. */
export function Resource<T>({ query, empty, isEmpty: emptyTest, children }: {
  query: UseQueryResult<T, unknown>;
  empty: { title: string; description?: string };
  isEmpty?: (data: T) => boolean;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <TableSkeleton rows={6} />;
  if (query.isError || query.data === undefined) {
    return <EmptyState icon={<AlertTriangle className="h-8 w-8" />} title="Couldn't load this section" description="Please refresh the page in a moment." />;
  }
  const blank = emptyTest ? emptyTest(query.data) : Array.isArray(query.data) && query.data.length === 0;
  if (blank) return <EmptyState icon={<Inbox className="h-8 w-8" />} title={empty.title} description={empty.description} />;
  return <>{children(query.data)}</>;
}

const TONES: Record<string, BadgeTone> = {
  available: "green", booked: "blue", confirmed: "green", completed: "gray", cancelled: "gray", let_agreed: "purple",
  under_offer: "orange", sold_stc: "purple", open: "yellow", new: "blue", closed: "gray", resolved: "green",
  emergency: "red", urgent: "orange", routine: "gray", high: "red", normal: "gray",
};
const LABELS: Record<string, string> = { let_agreed: "Let agreed", sold_stc: "Sold STC", under_offer: "Under offer" };

export function StatusBadge({ status }: { status: string }) {
  const label = LABELS[status] ?? status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ");
  return <Badge tone={TONES[status] ?? "gray"}>{label}</Badge>;
}
