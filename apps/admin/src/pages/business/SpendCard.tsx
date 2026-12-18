import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Business } from "@cas/shared/browser";
import { Alert, Button, Card, CardContent, CardHeader, FormField, Input } from "../../components/ui";
import { api, formatDate } from "../../lib/api";

type Spend = { spent_usd: number; cap_usd: number | null; since: string | null; number: string | null; has_client_number: boolean; over_cap: boolean };
const usd = (n: number) => `$${n.toFixed(2)}`;

/** Demo spend since the current demo number was assigned, and the editable cap (blank = no cap). */
export function SpendCard({ business }: { business: Business }) {
  const qc = useQueryClient();
  const spend = useQuery({ queryKey: ["spend", business.id], queryFn: () => api<Spend>(`/businesses/${business.id}/spend`), refetchInterval: 60_000 });
  const initial = business.voice_cap_usd == null ? "" : String(Number(business.voice_cap_usd));
  const [cap, setCap] = useState(initial);
  useEffect(() => setCap(initial), [initial]);
  const save = useMutation({
    mutationFn: () => api<Business>(`/businesses/${business.id}`, { method: "PATCH", body: { voice_cap_usd: cap.trim() === "" ? null : Number(cap) } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["business", business.id] });
      qc.invalidateQueries({ queryKey: ["spend", business.id] });
    },
  });

  const s = spend.data;
  const pct = s?.cap_usd ? Math.min(100, (s.spent_usd / s.cap_usd) * 100) : 0;
  return (
    <Card>
      <CardHeader title="Demo spend" subtitle="Voice costs on this business's demo number. A new number assignment resets it."
        actions={<Link to={`/spend?business=${business.id}&range=${spend.data?.since ? "demo" : "30d"}`} className="text-sm font-medium text-primary-600 hover:text-primary-700">View spend timeline</Link>} />
      <CardContent className="space-y-4">
        {spend.error && <Alert tone="red">{(spend.error as Error).message}</Alert>}
        {s && (s.has_client_number ? (
          <p className="text-sm text-gray-600">Client number: calls on it are never capped.</p>
        ) : !s.number ? (
          <p className="text-sm text-gray-600">No demo number assigned. The cap applies once one is.</p>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-gray-900">
              <span className="font-semibold">{usd(s.spent_usd)}</span>
              {s.cap_usd != null ? <> of {usd(s.cap_usd)}</> : <> (no cap)</>}
              {s.since && <span className="text-gray-500"> since {formatDate(s.since)}</span>}
            </p>
            {s.cap_usd != null && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
                <div className={`h-full rounded-full ${s.over_cap ? "bg-red-500" : pct > 75 ? "bg-amber-500" : "bg-primary-600"}`} style={{ width: `${pct}%` }} />
              </div>
            )}
            {s.over_cap && <Alert tone="yellow">Cap reached: callers hear "This demo has reached its limit" and the call ends. Raise or clear the cap to reopen it.</Alert>}
          </div>
        ))}
        {save.error && <Alert tone="red">{(save.error as Error).message}</Alert>}
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <FormField label="Spend cap (USD)" htmlFor="voice-cap" hint="Blank = no cap">
              <Input id="voice-cap" type="number" min={0} step="0.5" placeholder="No cap" value={cap} onChange={(e) => setCap(e.target.value)} />
            </FormField>
          </div>
          <Button variant="outline" isLoading={save.isPending} disabled={cap === initial} onClick={() => save.mutate()}>Save</Button>
        </div>
      </CardContent>
    </Card>
  );
}
