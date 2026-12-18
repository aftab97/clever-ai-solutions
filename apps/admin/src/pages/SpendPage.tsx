// Spend: voice cost over time across all businesses (or one). Each business also has its own Spend tab.
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import type { Business } from "@cas/shared/browser";
import { Select } from "../components/ui";
import { isRangeId, type RangeId, SpendTimeline } from "../components/spend/SpendTimeline";
import { usePageHeader } from "../layout/AppLayout";
import { api } from "../lib/api";

export function SpendPage() {
  const [params, setParams] = useSearchParams();
  const business = params.get("business") ?? "all";
  const requested = params.get("range");
  const range: RangeId = isRangeId(requested) && !(requested === "demo" && business === "all") ? requested : "7d";

  const set = (next: { business?: string; range?: RangeId }) => {
    const p = new URLSearchParams(params);
    if (next.business !== undefined) p.set("business", next.business);
    if (next.range !== undefined) p.set("range", next.range);
    setParams(p, { replace: true });
  };

  const businesses = useQuery({ queryKey: ["businesses"], queryFn: () => api<Business[]>("/businesses") });
  const selected = businesses.data?.find((b) => b.id === business);
  usePageHeader({
    title: "Spend",
    subtitle: "Voice cost over time. Click a point or a row to open the call, its transcript and what happened.",
  }, []);

  return (
    <div className="p-4 sm:p-6">
      <SpendTimeline
        business={business}
        businessName={selected?.name}
        range={range}
        onRange={(r) => set({ range: r })}
        toolbar={
          <div className="w-72">
            <Select aria-label="Business" value={business} onChange={(e) => set({ business: e.target.value })}>
              <option value="all">All businesses</option>
              {(businesses.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </div>
        }
      />
    </div>
  );
}
