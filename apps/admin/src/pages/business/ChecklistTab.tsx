import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Circle, Plus } from "lucide-react";
import { useState } from "react";
import type { Business, ChecklistStatus } from "@cas/shared/browser";
import {
  Alert, Badge, Button, Checkbox, FormField, Input, LinkButton, Modal, ModalContent, ModalFooter, Table, TableSkeleton, TBody, TD, Textarea, THead, TR,
} from "../../components/ui";
import { api } from "../../lib/api";

const KIND_LABELS: Record<ChecklistStatus["kind"], string> = {
  profile: "Profile field",
  setting: "Setting",
  structured: "Structured data",
  knowledge: "Knowledge base",
};

export function ChecklistTab({ business }: { business: Business }) {
  const qc = useQueryClient();
  const checklist = useQuery({ queryKey: ["checklist", business.id], queryFn: () => api<ChecklistStatus[]>(`/businesses/${business.id}/checklist`) });
  const [adding, setAdding] = useState(false);
  const remove = useMutation({
    mutationFn: (key: string) => api(`/businesses/${business.id}/checklist/${key}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["checklist", business.id] }); qc.invalidateQueries({ queryKey: ["business", business.id] }); },
  });

  if (checklist.isLoading) return <TableSkeleton />;
  const items = checklist.data ?? [];
  const required = items.filter((i) => i.required);
  const done = required.filter((i) => i.complete).length;
  const ready = done === required.length;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1">
          <Alert tone={ready ? "green" : "yellow"} title={ready ? "Ready to go live" : `${required.length - done} required item${required.length - done === 1 ? "" : "s"} missing`}>
            {done} of {required.length} required items complete. Core items apply to every business; the rest come from the vertical, plus any you add.
            {items.some((i) => i.optionalForDemo && !i.required) && " Demos only need the basics: items marked “Optional for demos” become required when the business goes live."}
          </Alert>
        </div>
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add item</Button>
      </div>

      <Table>
        <THead columns={["Item", "Where it's stored", "Status", "What to look for", { label: "", align: "right" }]} />
        <TBody>
          {items.map((i) => (
            <TR key={i.key}>
              <TD>
                <div className="flex items-start gap-3">
                  {i.complete ? <CheckCircle2 className="h-5 w-5 text-green-600 flex-shrink-0" /> : <Circle className="h-5 w-5 text-gray-300 flex-shrink-0" />}
                  <div>
                    <span className="text-sm font-medium text-gray-900">{i.label}</span>
                    <div className="mt-0.5 flex gap-1">
                      {i.required && <Badge tone="blue">Required</Badge>}
                      {!i.required && i.optionalForDemo && <Badge tone="gray">Optional for demos</Badge>}
                      {i.custom && <Badge tone="purple">Custom</Badge>}
                    </div>
                  </div>
                </div>
              </TD>
              <TD className="whitespace-nowrap">{KIND_LABELS[i.kind]}</TD>
              <TD className="whitespace-nowrap">{i.detail}</TD>
              <TD className="max-w-md">{i.hint}</TD>
              <TD right>{i.custom && <LinkButton tone="red" onClick={() => remove.mutate(i.key)}>Remove</LinkButton>}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <AddItemModal business={business} open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function AddItemModal({ business, open, onClose }: { business: Business; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ label: "", hint: "", required: false });
  const add = useMutation({
    mutationFn: () => api(`/businesses/${business.id}/checklist`, { body: form }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["checklist", business.id] });
      qc.invalidateQueries({ queryKey: ["business", business.id] });
      setForm({ label: "", hint: "", required: false });
      onClose();
    },
  });
  return (
    <Modal open={open} onClose={onClose} title="Add a checklist item">
      <form onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <ModalContent>
          {add.error && <Alert tone="red">{(add.error as Error).message}</Alert>}
          <FormField label="Item" htmlFor="label" required hint="e.g. Parking, Student lets, Short-term lets">
            <Input id="label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required />
          </FormField>
          <FormField label="What to look for" htmlFor="hint" hint="Shown to reviewers and given to the extraction model and page mapper.">
            <Textarea id="hint" rows={3} value={form.hint} onChange={(e) => setForm({ ...form, hint: e.target.value })} />
          </FormField>
          <Checkbox id="required" checked={form.required} onChange={(v) => setForm({ ...form, required: v })} label="Required before going live" />
        </ModalContent>
        <ModalFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" isLoading={add.isPending}>Add item</Button></ModalFooter>
      </form>
    </Modal>
  );
}
