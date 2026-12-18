// Demo disclaimer and contact block. Both read the shared constants, so emails and the portal always match.
import { Info, Mail, Phone } from "lucide-react";
import { COMPANY, DEMO_DISCLAIMER, SALES_CONTACT } from "@cas/shared/browser";
import { formatDay } from "../../lib/format";

export function DemoBanner({ expiresAt }: { expiresAt: string | null }) {
  return (
    <div role="note" className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 sm:px-6">
      <p className="flex items-start gap-2 text-sm text-amber-900">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          {DEMO_DISCLAIMER}
          {expiresAt && <> This link works until <strong>{formatDay(expiresAt)}</strong>.</>}
        </span>
      </p>
    </div>
  );
}

export function ContactCard({ compact = false }: { compact?: boolean }) {
  const c = SALES_CONTACT;
  return (
    <div className={compact ? "space-y-1.5" : "space-y-1.5 rounded-lg border border-gray-200 bg-white p-4"}>
      <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Contact us</p>
      <p className="text-sm font-medium text-gray-900">{c.name}</p>
      <p className="text-xs text-gray-500">{COMPANY.name}</p>
      <a href={`mailto:${c.email}`} className={`flex items-center gap-2 ${compact ? "text-xs" : "text-sm"} text-primary-700 hover:text-primary-800`}>
        <Mail className="h-4 w-4 shrink-0" /><span className="break-all">{c.email}</span>
      </a>
      <a href={`tel:${c.phoneE164}`} className="flex items-center gap-2 text-sm text-primary-700 hover:text-primary-800">
        <Phone className="h-4 w-4 shrink-0" />{c.phone}
      </a>
    </div>
  );
}

export function BrandMark() {
  return (
    <a href={COMPANY.website} target="_blank" rel="noreferrer" className="flex items-center gap-2 min-w-0">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#0E1B2E] text-sm font-bold text-white">C</div>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-gray-900">{COMPANY.name}</p>
        <p className="text-xs text-gray-400">AI receptionist</p>
      </div>
    </a>
  );
}
