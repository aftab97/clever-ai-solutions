import { useState } from "react";
import type { PortalListing } from "@cas/shared/browser";
import { TabBar } from "../../components/ui";
import { formatDay, gbp } from "../../lib/format";
import { DataTable, Resource, StatusBadge, type Column } from "../components/display";
import { useResource } from "../context";

const price = (p: PortalListing) =>
  p.listingType === "sale"
    ? p.price ? `${p.priceQualifier ? `${p.priceQualifier} ` : ""}${gbp(p.price)}` : "—"
    : p.rentPcm ? `${gbp(p.rentPcm)} pcm` : "—";

const columns: Column<PortalListing>[] = [
  { key: "address", label: "Property", render: (p) => (
    <div><p className="text-gray-900">{p.address}</p><p className="text-xs text-gray-400">{p.area} · Ref {p.ref}</p></div>
  ) },
  { key: "beds", label: "Beds", render: (p) => (p.bedrooms === 0 ? "Studio" : p.bedrooms), hideOnMobile: true },
  { key: "price", label: "Price", render: (p) => <span className="whitespace-nowrap text-gray-900">{price(p)}</span> },
  { key: "available", label: "Available", render: (p) => (p.listingType === "rent" ? formatDay(p.availableFrom) : "—"), hideOnMobile: true },
  { key: "status", label: "Status", render: (p) => <StatusBadge status={p.status} /> },
];

export function ListingsTab() {
  const q = useResource("listings");
  const [type, setType] = useState<"rent" | "sale">("rent");
  return (
    <Resource query={q} empty={{ title: "No listings yet", description: "The properties your receptionist can answer questions about appear here." }}>
      {(rows) => {
        const sales = rows.filter((p) => p.listingType === "sale");
        const lets = rows.filter((p) => p.listingType === "rent");
        const active = sales.length && !lets.length ? "sale" : type;
        return (
          <div className="space-y-4">
            {sales.length > 0 && lets.length > 0 && (
              <TabBar active={active} onChange={(id) => setType(id as "rent" | "sale")} tabs={[
                { id: "rent", label: "To let", count: lets.length },
                { id: "sale", label: "For sale", count: sales.length },
              ]} />
            )}
            <DataTable columns={columns} rows={active === "sale" ? sales : lets} rowKey={(p) => `${p.listingType}-${p.ref}`} />
          </div>
        );
      }}
    </Resource>
  );
}
