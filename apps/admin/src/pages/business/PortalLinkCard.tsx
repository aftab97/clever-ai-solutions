// The business's read-only client portal link: copy, open, or replace it (the old link stops working at once).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, ExternalLink, RefreshCw } from "lucide-react";
import { useState } from "react";
import type { Business } from "@cas/shared/browser";
import { Alert, Button, Card, CardContent, CardHeader, Modal, ModalContent, ModalFooter } from "../../components/ui";
import { api, formatDate } from "../../lib/api";

type PortalLink = { url: string; issuedAt: string | null; expiresAt: string | null };

export function PortalLinkCard({ business }: { business: Business }) {
  const qc = useQueryClient();
  const key = ["portal-link", business.id];
  const link = useQuery({ queryKey: key, queryFn: () => api<PortalLink | null>(`/businesses/${business.id}/portal`) });
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const regenerate = useMutation({
    mutationFn: () => api<PortalLink>(`/businesses/${business.id}/portal/regenerate`, { method: "POST" }),
    onSuccess: (data) => { qc.setQueryData(key, data); setConfirming(false); },
  });
  const l = link.data;
  const expired = !!l?.expiresAt && new Date(l.expiresAt) <= new Date();
  const copy = async () => {
    if (!l) return;
    await navigator.clipboard.writeText(l.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Card>
      <CardHeader title="Client portal" subtitle="A view-only dashboard the agency can open from a link. No sign-in, nothing editable, no recordings." />
      <CardContent className="space-y-3">
        {link.error && <Alert tone="red">{(link.error as Error).message}</Alert>}
        {l ? (
          <>
            <p className="break-all rounded-md border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700">{l.url}</p>
            <p className={`text-xs ${expired ? "text-red-600" : "text-gray-500"}`}>
              {l.expiresAt
                ? `${expired ? "Expired" : "Works until"} ${formatDate(l.expiresAt)}${l.issuedAt ? ` · issued ${formatDate(l.issuedAt)}` : ""}`
                : "Doesn't expire (client number)"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" icon={<Copy className="h-4 w-4" />} onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
              <Button size="sm" variant="outline" icon={<ExternalLink className="h-4 w-4" />} onClick={() => window.open(l.url, "_blank", "noopener")}>Open</Button>
              <Button size="sm" variant="outline" icon={<RefreshCw className="h-4 w-4" />} onClick={() => setConfirming(true)}>Regenerate</Button>
            </div>
          </>
        ) : !link.isPending && <p className="text-sm text-gray-500">No portal link yet.</p>}
      </CardContent>
      <Modal open={confirming} onClose={() => setConfirming(false)} title="Replace the portal link?">
        <ModalContent>
          <p className="text-sm text-gray-600">
            The current link stops working straight away. {l?.expiresAt !== null && "The new link works for 7 days."} No data is changed or deleted.
          </p>
          {regenerate.error && <Alert tone="red">{(regenerate.error as Error).message}</Alert>}
        </ModalContent>
        <ModalFooter>
          <Button variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
          <Button isLoading={regenerate.isPending} onClick={() => regenerate.mutate()}>Replace link</Button>
        </ModalFooter>
      </Modal>
    </Card>
  );
}
