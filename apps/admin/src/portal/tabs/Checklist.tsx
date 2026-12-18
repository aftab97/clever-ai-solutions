// What the receptionist knows about the business, as a progress list.
import { CheckCircle2, Circle } from "lucide-react";
import { Resource, SectionCard } from "../components/display";
import { useResource } from "../context";

export function ChecklistTab() {
  return (
    <Resource query={useResource("checklist")} empty={{ title: "Nothing to show yet" }}>
      {(items) => {
        const done = items.filter((i) => i.complete).length;
        const pct = Math.round((done / items.length) * 100);
        return (
          <SectionCard title="What your receptionist knows" subtitle={`${done} of ${items.length} covered`} flush>
            <div className="px-6 pt-4">
              <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                <div className="h-full rounded-full bg-primary-600" style={{ width: `${pct}%` }} />
              </div>
            </div>
            <ul className="divide-y divide-gray-100 px-2 py-2">
              {items.map((i) => (
                <li key={i.key} className="flex items-center gap-3 px-4 py-3">
                  {i.complete ? <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" /> : <Circle className="h-5 w-5 shrink-0 text-gray-300" />}
                  <span className="flex-1 text-sm text-gray-900">{i.label}</span>
                  <span className={`text-xs ${i.complete ? "text-gray-500" : "text-gray-400"}`}>{i.detail}</span>
                </li>
              ))}
            </ul>
          </SectionCard>
        );
      }}
    </Resource>
  );
}
