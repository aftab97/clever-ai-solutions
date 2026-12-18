// Knowledge the receptionist answers from, grouped by topic. Opening an article shows it in full; nothing is editable.
import { BookOpen, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { PortalArticle } from "@cas/shared/browser";
import { Slideout } from "../../components/ui";
import { formatDay } from "../../lib/format";
import { Resource, SectionCard } from "../components/display";
import { useResource } from "../context";

const humanise = (key: string) => key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, " ");

export function KnowledgeTab() {
  const q = useResource("knowledge");
  const labels = new Map((useResource("checklist").data ?? []).map((i) => [i.key, i.label]));
  const [open, setOpen] = useState<PortalArticle | null>(null);
  return (
    <Resource query={q} empty={{ title: "No articles yet", description: "Information your receptionist uses to answer questions appears here." }}>
      {(docs) => {
        const groups = new Map<string, PortalArticle[]>();
        for (const d of docs) {
          const label = d.topic ? labels.get(d.topic) ?? humanise(d.topic) : "General";
          groups.set(label, [...(groups.get(label) ?? []), d]);
        }
        return (
          <div className="space-y-6">
            {[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([label, items]) => (
              <SectionCard key={label} title={label} subtitle={`${items.length} article${items.length === 1 ? "" : "s"}`} flush>
                <ul className="divide-y divide-gray-100">
                  {items.map((d) => (
                    <li key={d.id}>
                      <button type="button" onClick={() => setOpen(d)} className="flex w-full items-center gap-3 px-6 py-3 text-left hover:bg-gray-50">
                        <BookOpen className="h-4 w-4 shrink-0 text-primary-600" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-gray-900">{d.title}</span>
                          <span className="block truncate text-xs text-gray-500">{d.content.slice(0, 140)}</span>
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />
                      </button>
                    </li>
                  ))}
                </ul>
              </SectionCard>
            ))}
            <Slideout open={!!open} onClose={() => setOpen(null)} title={open?.title ?? ""} subtitle={open ? `Updated ${formatDay(open.updatedAt)}` : undefined}>
              {open && <div className="whitespace-pre-wrap text-sm leading-relaxed text-gray-800">{open.content}</div>}
            </Slideout>
          </div>
        );
      }}
    </Resource>
  );
}
