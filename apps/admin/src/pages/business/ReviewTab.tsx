import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Inbox } from "lucide-react";
import { useState } from "react";
import type { Business, ExtractedRecord } from "@cas/shared/browser";
import {
  Alert, Badge, Button, EmptyState, LinkButton, Modal, ModalContent, ModalFooter, Table, TableSkeleton, TabBar, TBody, TD, Textarea, THead, TR,
} from "../../components/ui";
import { api, gbp, relativeTime } from "../../lib/api";

function describe(r: ExtractedRecord): { title: string; detail: string } {
  const d = r.data as Record<string, unknown>;
  if (r.dataset === "listings") {
    const beds = d.bedrooms === 0 ? "Studio" : `${d.bedrooms} bed`;
    return {
      title: String(d.address ?? "Listing"),
      detail: (d.listing_type === "sale"
        ? ["For sale", beds, typeof d.price === "number" ? `${d.price_qualifier ? `${d.price_qualifier} ` : ""}${gbp(d.price)}` : null, d.tenure,
            d.status === "under_offer" ? "under offer" : d.status === "sold_stc" ? "sold STC" : null]
        : ["To let", beds, typeof d.rent_pcm === "number" ? `${gbp(d.rent_pcm)} pcm` : null, d.furnished, d.status === "let_agreed" ? "let agreed" : null, d.available_from ? `from ${d.available_from}` : null])
        .filter(Boolean).join(" · "),
    };
  }
  if (r.dataset === "profile") {
    const fields = Object.entries(d).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && v.length === 0) && !(v && typeof v === "object" && !Array.isArray(v) && !Object.values(v).some(Boolean)));
    return { title: "Business profile", detail: fields.map(([k]) => k.replace(/_/g, " ")).join(", ") };
  }
  return { title: r.dataset, detail: JSON.stringify(d).slice(0, 120) };
}

export function ReviewTab({ business }: { business: Business }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<"pending" | "applied" | "rejected">("pending");
  const [editing, setEditing] = useState<ExtractedRecord | null>(null);
  const records = useQuery({
    queryKey: ["extracted", business.id, status],
    queryFn: () => api<ExtractedRecord[]>(`/businesses/${business.id}/extracted?status=${status}`),
  });
  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ["extracted", business.id] });
    qc.invalidateQueries({ queryKey: ["checklist", business.id] });
    qc.invalidateQueries({ queryKey: ["business", business.id] });
    qc.invalidateQueries({ queryKey: ["properties", business.id] });
  };
  const apply = useMutation({ mutationFn: ({ id, data }: { id: string; data?: unknown }) => api(`/extracted/${id}/apply`, { body: { data } }), onSuccess: refreshAll });
  const reject = useMutation({ mutationFn: (id: string) => api(`/extracted/${id}/reject`, { body: {} }), onSuccess: refreshAll });
  const applyAll = useMutation({
    mutationFn: async (rows: ExtractedRecord[]) => { for (const r of rows) await api(`/extracted/${r.id}/apply`, { body: {} }).catch(() => undefined); },
    onSuccess: refreshAll,
  });

  const rows = records.data ?? [];
  const listingRows = rows.filter((r) => r.dataset === "listings");

  return (
    <div className="space-y-4">
      <Alert>
        The extraction model's findings wait here until you check them. Applying a listing writes it to Listings (matching by reference or address,
        so nothing duplicates); applying a profile fills in the business details. Edit anything that's wrong before applying.
      </Alert>
      {(apply.error || reject.error) && <Alert tone="red">{((apply.error ?? reject.error) as Error).message}</Alert>}

      <div className="flex items-center justify-between">
        <TabBar active={status} onChange={(s) => setStatus(s as typeof status)}
          tabs={[{ id: "pending", label: "To review" }, { id: "applied", label: "Applied" }, { id: "rejected", label: "Rejected" }]} />
        {status === "pending" && listingRows.length > 0 && (
          <Button variant="outline" isLoading={applyAll.isPending} onClick={() => applyAll.mutate(listingRows)}>Apply all {listingRows.length} listings</Button>
        )}
      </div>

      {records.isLoading ? <TableSkeleton /> : rows.length === 0 ? (
        <EmptyState icon={<Inbox className="h-12 w-12" />} title={status === "pending" ? "Nothing to review" : `Nothing ${status}`}
          description={status === "pending" ? "Crawl the website from the Pipeline tab. Extracted profile details and listings appear here." : undefined} />
      ) : (
        <Table>
          <THead columns={["Item", "Type", "Source", "Found", { label: "Actions", align: "right" }]} />
          <TBody>
            {rows.map((r) => {
              const d = describe(r);
              return (
                <TR key={r.id}>
                  <TD>
                    <div className="flex flex-col">
                      <span className="text-sm font-medium text-gray-900">{d.title}</span>
                      <span className="text-xs text-gray-500">{d.detail}</span>
                      {r.error && <span className="text-xs text-red-600 mt-1">Couldn't apply: {r.error}</span>}
                      {r.applied_ref && <span className="text-xs text-green-700 mt-1">Applied: {r.applied_ref}</span>}
                    </div>
                  </TD>
                  <TD><Badge tone={r.dataset === "profile" ? "purple" : "blue"}>{r.dataset}</Badge></TD>
                  <TD className="max-w-xs truncate">{r.source_url ? <a className="text-primary-600 hover:text-primary-900" href={r.source_url} target="_blank" rel="noreferrer">{r.source_url}</a> : "—"}</TD>
                  <TD>{relativeTime(r.created_at)}</TD>
                  <TD right>
                    {r.status === "pending" && (
                      <>
                        <LinkButton tone="green" disabled={apply.isPending} onClick={() => apply.mutate({ id: r.id })}>Apply</LinkButton>
                        <LinkButton onClick={() => setEditing(r)}>Edit</LinkButton>
                        <LinkButton tone="red" disabled={reject.isPending} onClick={() => reject.mutate(r.id)}>Reject</LinkButton>
                      </>
                    )}
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
      <EditModal record={editing} onClose={() => setEditing(null)} onApply={(data) => apply.mutateAsync({ id: editing!.id, data }).then(() => setEditing(null))} />
    </div>
  );
}

function EditModal({ record, onClose, onApply }: { record: ExtractedRecord | null; onClose: () => void; onApply: (data: unknown) => Promise<unknown> }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastId, setLastId] = useState<string | null>(null);
  if (record && record.id !== lastId) {
    setLastId(record.id);
    setText(JSON.stringify(record.data, null, 2));
    setError(null);
  }
  return (
    <Modal open={!!record} onClose={onClose} title="Edit before applying" size="lg">
      <ModalContent>
        {error && <Alert tone="red">{error}</Alert>}
        <Textarea aria-label="Extracted data" rows={18} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
      </ModalContent>
      <ModalFooter>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button isLoading={busy} onClick={async () => {
          try {
            setBusy(true);
            await onApply(JSON.parse(text));
          } catch (e) {
            setError(e instanceof SyntaxError ? "That isn't valid JSON." : (e as Error).message);
          } finally {
            setBusy(false);
          }
        }}>Apply edited</Button>
      </ModalFooter>
    </Modal>
  );
}
