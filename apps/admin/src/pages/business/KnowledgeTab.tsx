import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Plus, Search } from "lucide-react";
import { useState } from "react";
import type { Business, ChecklistStatus, KbChunk, KbDocument, PipelineRun } from "@cas/shared/browser";
import {
  Alert, Badge, Button, Card, CardContent, CardHeader, EmptyState, FormField, Input, LinkButton, Modal, ModalContent, ModalFooter, Select,
  Slideout, Table, TableSkeleton, TBody, TD, Textarea, THead, TR,
} from "../../components/ui";
import { api, relativeTime } from "../../lib/api";
import { docStatus } from "../../lib/status";
import { RunSlideout } from "./PipelineTab";

export function KnowledgeTab({ business }: { business: Business }) {
  const qc = useQueryClient();
  const docs = useQuery({ queryKey: ["kb", business.id], queryFn: () => api<KbDocument[]>(`/businesses/${business.id}/kb`) });
  const checklist = useQuery({ queryKey: ["checklist", business.id], queryFn: () => api<ChecklistStatus[]>(`/businesses/${business.id}/checklist`) });
  const topics = (checklist.data ?? []).filter((i) => i.kind === "knowledge");
  const topicLabel = (key: string | null) => (key ? topics.find((t) => t.key === key)?.label ?? key : null);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [run, setRun] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const invalidate = () => { qc.invalidateQueries({ queryKey: ["kb", business.id] }); qc.invalidateQueries({ queryKey: ["checklist", business.id] }); };
  const approve = useMutation({
    mutationFn: (body: { documentIds?: string[]; allDrafts?: boolean }) => api<PipelineRun>(`/businesses/${business.id}/kb/approve`, { body }),
    onSuccess: (r) => { setSelected(new Set()); setRun(r.id); },
  });
  const search = useMutation({ mutationFn: () => api<KbChunk[]>(`/businesses/${business.id}/kb/search`, { body: { query } }) });

  const rows = docs.data ?? [];
  const drafts = rows.filter((d) => d.status === "draft");
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">
          {rows.length} documents · {drafts.length} drafts waiting for review. Only approved documents are chunked, embedded and used by the agent.
        </p>
        <div className="flex gap-2">
          {selected.size > 0 && <Button isLoading={approve.isPending} onClick={() => approve.mutate({ documentIds: [...selected] })}>Approve {selected.size} selected</Button>}
          {drafts.length > 0 && selected.size === 0 && <Button variant="outline" isLoading={approve.isPending} onClick={() => approve.mutate({ allDrafts: true })}>Approve all drafts</Button>}
          <Button variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add document</Button>
        </div>
      </div>
      {approve.error && <Alert tone="red">{(approve.error as Error).message}</Alert>}

      {docs.isLoading ? <TableSkeleton /> : rows.length === 0 ? (
        <EmptyState icon={<BookOpen className="h-12 w-12" />} title="No knowledge yet" description="Crawl the website or add a document." />
      ) : (
        <Table>
          <THead columns={["", "Document", "Checklist topic", "Status", "Source", "Chunks", "Updated"]} />
          <TBody>
            {rows.map((d) => {
              const s = docStatus(d.status);
              return (
                <TR key={d.id} onClick={() => setOpen(d.id)}>
                  <TD className="w-10">
                    <input type="checkbox" aria-label={`Select ${d.title}`} className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                      checked={selected.has(d.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(d.id)} />
                  </TD>
                  <TD><span className="text-sm font-medium text-gray-900">{d.title}</span></TD>
                  <TD>{topicLabel(d.topic) ?? <span className="text-yellow-700">Not tagged</span>}</TD>
                  <TD><Badge tone={s.tone}>{s.label}</Badge></TD>
                  <TD>{d.source}</TD>
                  <TD>{d.chunk_count ?? 0}</TD>
                  <TD>{relativeTime(d.updated_at)}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}

      <Card>
        <CardHeader title="Test retrieval" subtitle="What the agent would find for a caller's question (top 5 chunks, approved documents only)." />
        <CardContent className="space-y-4">
          <form className="flex gap-3" onSubmit={(e) => { e.preventDefault(); search.mutate(); }}>
            <Input aria-label="Question" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="How much is the holding deposit?" />
            <Button type="submit" icon={<Search className="h-4 w-4" />} isLoading={search.isPending}>Search</Button>
          </form>
          {search.data && (search.data.length === 0 ? <p className="text-sm text-gray-500">No approved content matches.</p> : (
            <ol className="space-y-2">
              {search.data.map((c) => (
                <li key={c.id} className="border border-gray-200 rounded-md p-3">
                  <p className="text-xs text-gray-400 mb-1">similarity {c.similarity?.toFixed(3)}</p>
                  <p className="text-sm text-gray-700 whitespace-pre-wrap">{c.content}</p>
                </li>
              ))}
            </ol>
          ))}
        </CardContent>
      </Card>

      <DocumentSlideout docId={open} topics={topics} onClose={() => { setOpen(null); invalidate(); }} />
      <AddDocumentModal business={business} topics={topics} open={adding} onClose={() => { setAdding(false); invalidate(); }} />
      <RunSlideout runId={run} onClose={() => { setRun(null); invalidate(); }} />
    </div>
  );
}

function DocumentSlideout({ docId, topics, onClose }: { docId: string | null; topics: ChecklistStatus[]; onClose: () => void }) {
  const qc = useQueryClient();
  const doc = useQuery({ queryKey: ["doc", docId], queryFn: () => api<KbDocument & { chunks: KbChunk[] }>(`/kb/${docId}`), enabled: !!docId });
  const [draft, setDraft] = useState<{ title: string; content: string; topic: string | null } | null>(null);
  const d = doc.data;
  const editing = draft ?? (d ? { title: d.title, content: d.content, topic: d.topic } : null);

  const save = useMutation({
    mutationFn: () => api(`/kb/${docId}`, { method: "PATCH", body: editing }),
    onSuccess: () => { setDraft(null); qc.invalidateQueries({ queryKey: ["doc", docId] }); },
  });
  const remove = useMutation({ mutationFn: () => api(`/kb/${docId}`, { method: "DELETE" }), onSuccess: () => { setDraft(null); onClose(); } });
  const s = d ? docStatus(d.status) : null;

  return (
    <Slideout open={!!docId} onClose={() => { setDraft(null); onClose(); }} title={d?.title ?? "Document"} width="sm:max-w-3xl"
      subtitle={d && <span className="flex items-center gap-2 mt-0.5">{s && <Badge tone={s.tone}>{s.label}</Badge>}{d.source_url && <a href={d.source_url} target="_blank" rel="noreferrer" className="text-primary-600 hover:text-primary-900 truncate">{d.source_url}</a>}</span>}
      banner={d?.status === "approved" ? "Editing the content sends this document back to draft until it's approved again." : undefined}>
      {!editing ? <TableSkeleton /> : (
        <div className="space-y-4">
          {save.error && <Alert tone="red">{(save.error as Error).message}</Alert>}
          <FormField label="Title" htmlFor="doc-title"><Input id="doc-title" value={editing.title} onChange={(e) => setDraft({ ...editing, title: e.target.value })} /></FormField>
          <FormField label="Checklist topic" htmlFor="doc-topic">
            <Select id="doc-topic" value={editing.topic ?? ""} onChange={(e) => setDraft({ ...editing, topic: e.target.value || null })}>
              <option value="">Not tagged</option>
              {topics.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </Select>
          </FormField>
          <FormField label="Content (markdown)" htmlFor="doc-content"><Textarea id="doc-content" rows={14} className="font-mono text-xs" value={editing.content} onChange={(e) => setDraft({ ...editing, content: e.target.value })} /></FormField>
          <div className="flex justify-between">
            <Button variant="danger" size="sm" isLoading={remove.isPending} onClick={() => remove.mutate()}>Delete document</Button>
            <Button disabled={!draft} isLoading={save.isPending} onClick={() => save.mutate()}>Save</Button>
          </div>
          {d && d.chunks.length > 0 && (
            <div className="pt-2">
              <p className="text-xs font-medium text-gray-400 uppercase tracking-wider mb-2">{d.chunks.length} chunks · {d.chunks[0]?.embedding_model}</p>
              <ol className="space-y-2">
                {d.chunks.map((c) => (
                  <li key={c.id} className="border border-gray-200 rounded-md p-3 text-sm text-gray-700 whitespace-pre-wrap">
                    <span className="text-xs text-gray-400">#{c.chunk_index + 1} · ~{c.token_estimate} tokens</span>{"\n"}{c.content}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </Slideout>
  );
}

function AddDocumentModal({ business, topics, open, onClose }: { business: Business; topics: ChecklistStatus[]; open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ title: "", topic: "", content: "" });
  const add = useMutation({
    mutationFn: () => api(`/businesses/${business.id}/kb`, { body: { ...form, topic: form.topic || null } }),
    onSuccess: () => { setForm({ title: "", topic: "", content: "" }); onClose(); },
  });
  return (
    <Modal open={open} onClose={onClose} title="Add a document" size="lg">
      <form onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <ModalContent>
          {add.error && <Alert tone="red">{(add.error as Error).message}</Alert>}
          <FormField label="Title" htmlFor="new-title" required><Input id="new-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></FormField>
          <FormField label="Checklist topic" htmlFor="new-topic">
            <Select id="new-topic" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })}>
              <option value="">Not tagged</option>
              {topics.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </Select>
          </FormField>
          <FormField label="Content" htmlFor="new-content" required hint="Paste text or markdown. It's saved as a draft; approve it to embed.">
            <Textarea id="new-content" rows={12} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} required />
          </FormField>
        </ModalContent>
        <ModalFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" isLoading={add.isPending}>Save draft</Button></ModalFooter>
      </form>
    </Modal>
  );
}
