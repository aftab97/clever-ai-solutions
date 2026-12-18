// A business's own spend timeline: the Spend page locked to this business, starting at its current demo period.
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import type { Business } from "@cas/shared/browser";
import { isRangeId, type RangeId, SpendTimeline } from "../../components/spend/SpendTimeline";
import { api } from "../../lib/api";

type Spend = { since: string | null };

export function SpendTab({ business }: { business: Business }) {
  const [params, setParams] = useSearchParams();
  // Same query as the Overview spend card, so it's usually cached already.
  const spend = useQuery({ queryKey: ["spend", business.id], queryFn: () => api<Spend>(`/businesses/${business.id}/spend`) });
  const requested = params.get("range");
  const range: RangeId = isRangeId(requested) ? requested : "demo";
  const hasDemo = Boolean(spend.data?.since);

  return (
    <SpendTimeline
      business={business.id}
      businessName={business.name}
      range={range}
      onRange={(r) => setParams((p) => { const n = new URLSearchParams(p); n.set("range", r); return n; }, { replace: true })}
      demoLabel={spend.data && !hasDemo ? "All time" : undefined}
    />
  );
}
