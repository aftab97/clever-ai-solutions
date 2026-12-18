import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ModelChoice, ModelOption, ModelProvider } from "@cas/shared/browser";
import { PROVIDER_LABELS } from "@cas/shared/browser";
import { Alert, Badge, Button, Card, CardContent, CardFooter, CardHeader, FormField, Input, Select } from "../components/ui";
import { usePageHeader } from "../layout/AppLayout";
import { api } from "../lib/api";

type ModelSettingsResponse = {
  extraction: ModelChoice | null;
  agent: ModelChoice | null;
  providersConfigured: Record<ModelProvider, boolean>;
  options: { extraction: ModelOption[]; agent: ModelOption[] };
  keyEnv: Record<ModelProvider, string>;
};

const CUSTOM = "__custom__";

/** Dropdown of curated models grouped by provider, with a "custom model id" escape hatch. */
export function ModelPicker({ id, label, hint, options, value, onChange, providersConfigured, keyEnv, showKeyStatus, allowInherit }: {
  id: string; label: string; hint?: string; options: ModelOption[]; value: ModelChoice | null; onChange: (v: ModelChoice | null) => void;
  providersConfigured?: Record<ModelProvider, boolean>; keyEnv?: Record<ModelProvider, string>; showKeyStatus?: boolean; allowInherit?: string;
}) {
  const known = value && options.some((o) => o.provider === value.provider && o.id === value.model);
  const selectValue = !value ? "" : known ? `${value.provider}:${value.model}` : CUSTOM;
  const [custom, setCustom] = useState<ModelChoice>(value && !known ? value : { provider: "openai", model: "" });
  const providers = [...new Set(options.map((o) => o.provider))];

  return (
    <div className="space-y-3">
      <FormField label={label} htmlFor={id} hint={hint}>
        <Select id={id} value={selectValue} onChange={(e) => {
          const v = e.target.value;
          if (v === "") onChange(null);
          else if (v === CUSTOM) onChange(custom.model ? custom : { ...custom, model: "" });
          else { const [provider, ...rest] = v.split(":"); onChange({ provider: provider as ModelProvider, model: rest.join(":") }); }
        }}>
          {allowInherit && <option value="">{allowInherit}</option>}
          {!allowInherit && !value && <option value="">Choose a model…</option>}
          {providers.map((p) => (
            <optgroup key={p} label={`${PROVIDER_LABELS[p]}${showKeyStatus && providersConfigured && !providersConfigured[p] ? " (API key not set)" : ""}`}>
              {options.filter((o) => o.provider === p).map((o) => (
                <option key={o.id} value={`${o.provider}:${o.id}`}>
                  {o.label}{o.price ? ` · $${o.price[0]} / $${o.price[1]} per 1M tokens` : ""}{o.note ? ` · ${o.note}` : ""}
                </option>
              ))}
            </optgroup>
          ))}
          <option value={CUSTOM}>Other model id…</option>
        </Select>
      </FormField>
      {selectValue === CUSTOM && (
        <div className="grid grid-cols-3 gap-3">
          <Select aria-label="Provider" value={custom.provider} onChange={(e) => { const c = { ...custom, provider: e.target.value as ModelProvider }; setCustom(c); onChange(c); }}>
            {(Object.keys(PROVIDER_LABELS) as ModelProvider[]).map((p) => <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>)}
          </Select>
          <Input className="col-span-2" aria-label="Model id" placeholder="model id, e.g. gpt-5-mini" value={custom.model}
            onChange={(e) => { const c = { ...custom, model: e.target.value }; setCustom(c); onChange(c); }} />
        </div>
      )}
      {showKeyStatus && value && providersConfigured && keyEnv && (
        providersConfigured[value.provider]
          ? <Badge tone="green">{keyEnv[value.provider]} is set</Badge>
          : <Alert tone="yellow">{keyEnv[value.provider]} isn't set on the server, so extraction steps will be skipped until it is.</Alert>
      )}
    </div>
  );
}

type Limits = { daily_demo_cap_usd: number | null; caller_calls_per_hour: number | null };

function LimitsCard() {
  const qc = useQueryClient();
  const limits = useQuery({ queryKey: ["settings", "limits"], queryFn: () => api<Limits>("/settings/limits") });
  const [daily, setDaily] = useState("");
  const [perCaller, setPerCaller] = useState("");
  useEffect(() => {
    if (limits.data) {
      setDaily(limits.data.daily_demo_cap_usd == null ? "" : String(limits.data.daily_demo_cap_usd));
      setPerCaller(limits.data.caller_calls_per_hour == null ? "" : String(limits.data.caller_calls_per_hour));
    }
  }, [limits.data]);
  const save = useMutation({
    mutationFn: () => api<Limits>("/settings/limits", { method: "PUT", body: {
      daily_demo_cap_usd: daily.trim() === "" ? null : Number(daily),
      caller_calls_per_hour: perCaller.trim() === "" ? null : Number(perCaller),
    } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["settings", "limits"] }),
  });
  return (
    <Card>
      <CardHeader title="Spend limits" subtitle="Protects demo lines from abuse. Client numbers are never limited. Each business's own cap is on its Overview tab." />
      <CardContent className="space-y-4">
        {(limits.error || save.error) && <Alert tone="red">{((limits.error || save.error) as Error).message}</Alert>}
        {save.isSuccess && <Alert tone="green">Saved. New calls use these limits.</Alert>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Daily cap across all demo lines (USD)" htmlFor="daily-cap" hint="London day. When reached, demo calls hear the limit message and you get one email. Blank = no cap.">
            <Input id="daily-cap" type="number" min={0} step="1" placeholder="No cap" value={daily} onChange={(e) => setDaily(e.target.value)} />
          </FormField>
          <FormField label="Calls per caller per hour" htmlFor="per-caller" hint="Across all demo lines, counting refused attempts. Blank = no limit.">
            <Input id="per-caller" type="number" min={0} step="1" placeholder="No limit" value={perCaller} onChange={(e) => setPerCaller(e.target.value)} />
          </FormField>
        </div>
        <p className="text-xs text-gray-500">Demo calls also end after 6 minutes, or after 30 seconds of silence.</p>
      </CardContent>
      <CardFooter className="flex justify-end">
        <Button isLoading={save.isPending} onClick={() => save.mutate()}>Save limits</Button>
      </CardFooter>
    </Card>
  );
}

export function SettingsPage() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings", "models"], queryFn: () => api<ModelSettingsResponse>("/settings/models") });
  const [extraction, setExtraction] = useState<ModelChoice | null>(null);
  const [agent, setAgent] = useState<ModelChoice | null>(null);
  usePageHeader({ title: "Settings", subtitle: "Models, and spend limits for demo lines" }, []);

  useEffect(() => {
    if (settings.data) {
      setExtraction(settings.data.extraction ?? { provider: "openai", model: "gpt-5-nano" });
      setAgent(settings.data.agent);
    }
  }, [settings.data]);

  const save = useMutation({
    mutationFn: () => api("/settings/models", { method: "PUT", body: { ...(extraction?.model ? { extraction } : {}), ...(agent?.model ? { agent } : {}) } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["settings"] }),
  });

  if (!settings.data) return <div className="p-4 sm:p-6">{settings.error ? <Alert tone="red">{(settings.error as Error).message}</Alert> : null}</div>;
  const d = settings.data;

  return (
    <div className="p-4 sm:p-6 max-w-3xl space-y-6">
      <Card>
        <CardHeader title="Models" subtitle="Switch providers and models without code changes. API keys stay in the server's environment." />
        <CardContent className="space-y-6">
          {save.error && <Alert tone="red">{(save.error as Error).message}</Alert>}
          {save.isSuccess && <Alert tone="green">Saved. New pipeline steps and new calls use these models.</Alert>}
          <ModelPicker id="extraction" label="Extraction model (pipeline)" options={d.options.extraction} value={extraction} onChange={setExtraction}
            hint="Reads each crawled page and pulls out the profile and listings. A small, cheap model is usually enough."
            providersConfigured={d.providersConfigured} keyEnv={d.keyEnv} showKeyStatus />
          <ModelPicker id="agent" label="Voice agent model (default for all businesses)" options={d.options.agent} value={agent} onChange={setAgent}
            hint="Sent to Vapi for live calls. The id must be one Vapi supports; the provider key is configured in Vapi. Businesses can override this." />
        </CardContent>
        <CardFooter className="flex justify-end">
          <Button isLoading={save.isPending} onClick={() => save.mutate()}>Save models</Button>
        </CardFooter>
      </Card>
      <LimitsCard />
      <p className="text-xs text-gray-500">Prices are approximate list prices; check each provider's pricing page.</p>
    </div>
  );
}
