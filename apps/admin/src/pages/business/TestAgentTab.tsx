// Run the agent's tools directly, as if during a call, to check a business's data without a phone.
import { useMutation } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { useState } from "react";
import { TOOL_DEFINITIONS, type Business, type VerticalDefinition } from "@cas/shared/browser";
import { Alert, Button, Card, CardContent, CardHeader, CodeBlock, FormField, Select, Textarea } from "../../components/ui";
import { api } from "../../lib/api";

const EXAMPLES: Record<string, Record<string, unknown>> = {
  search_properties: { area: "Islington", max_rent_pcm: 2500, min_bedrooms: 1 },
  get_property_details: { address_hint: "Mildmay Grove" },
  check_viewing_availability: { property_ref: "HW-1031", time_of_day: "morning" },
  search_knowledge_base: { query: "Do you charge tenant fees?" },
  take_message: { for_team: "lettings", caller_name: "Test Caller", mobile: "07700900123", message: "Testing from the console" },
  capture_landlord_lead: { full_name: "Test Landlord", mobile: "07700900124", property_address: "1 Test Street", bedrooms: 2, service_interest: "full_management" },
  log_maintenance_request: { tenant_name: "Test Tenant", mobile: "07700900125", property_address: "Flat 3, 12 Canonbury Road", category: "appliance", description: "Oven not heating", urgency: "routine" },
};

export function TestAgentTab({ business, vertical }: { business: Business; vertical?: VerticalDefinition }) {
  const tools = TOOL_DEFINITIONS.filter((t) => vertical?.tools.includes(t.function.name) && t.function.name !== "book_viewing");
  const [tool, setTool] = useState<string>(tools[0]?.function.name ?? "search_knowledge_base");
  const [args, setArgs] = useState(JSON.stringify(EXAMPLES[tool] ?? {}, null, 2));
  const [parseError, setParseError] = useState<string | null>(null);
  const run = useMutation({ mutationFn: (body: unknown) => api<{ result: unknown }>(`/businesses/${business.id}/test-tool`, { body }) });
  const def = tools.find((t) => t.function.name === tool);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card>
        <CardHeader title="Call a tool" subtitle="Runs exactly what the voice agent runs mid-call, against this business's live data." />
        <CardContent className="space-y-4">
          <Alert tone="yellow">Messages, leads and repairs created here are real records, and alerts are sent if Twilio is enabled. Booking is left out on purpose.</Alert>
          <FormField label="Tool" htmlFor="tool" hint={def?.function.description}>
            <Select id="tool" value={tool} onChange={(e) => { setTool(e.target.value); setArgs(JSON.stringify(EXAMPLES[e.target.value] ?? {}, null, 2)); run.reset(); }}>
              {tools.map((t) => <option key={t.function.name} value={t.function.name}>{t.function.name}</option>)}
            </Select>
          </FormField>
          <FormField label="Arguments (JSON)" htmlFor="args" error={parseError ?? undefined}>
            <Textarea id="args" rows={10} className="font-mono text-xs" value={args} onChange={(e) => setArgs(e.target.value)} />
          </FormField>
          <Button icon={<Play className="h-4 w-4" />} isLoading={run.isPending} onClick={() => {
            try {
              setParseError(null);
              run.mutate({ tool, args: JSON.parse(args) });
            } catch {
              setParseError("That isn't valid JSON.");
            }
          }}>Run tool</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader title="What the agent receives" />
        <CardContent>
          {run.error && <Alert tone="red">{(run.error as Error).message}</Alert>}
          {run.data ? <CodeBlock>{typeof run.data.result === "string" ? run.data.result : JSON.stringify(run.data.result, null, 2)}</CodeBlock>
            : <p className="text-sm text-gray-500">Run a tool to see its result.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
