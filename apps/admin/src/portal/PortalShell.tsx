// Portal frame: white sidebar (desktop) or scrolling tab strip (phone), the persistent demo banner, and the page header.
import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Badge } from "../components/ui";
import { BrandMark, ContactCard, DemoBanner } from "./components/notices";
import { usePortal } from "./context";
import { TABS, type PortalTab } from "./tabs";

const linkClass = (active: boolean) =>
  `flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors ${active ? "bg-gray-100 text-gray-900" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"}`;

function BusinessName() {
  const { summary } = usePortal();
  return (
    <div className="min-w-0">
      <p className="truncate text-sm font-semibold text-gray-900">{summary.profile.name}</p>
      <div className="mt-0.5 flex items-center gap-2">
        {summary.profile.branch_name && <span className="truncate text-xs text-gray-500">{summary.profile.branch_name}</span>}
        {summary.demo && <Badge tone="yellow">Demo</Badge>}
      </div>
    </div>
  );
}

export function PortalShell({ tab, children }: { tab: PortalTab; children: ReactNode }) {
  const { token, summary } = usePortal();
  const to = (t: PortalTab) => `/portal/${token}/${t.id}`;
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-gray-200 bg-white lg:flex">
        <div className="border-b border-gray-100 p-4"><BrandMark /></div>
        <div className="border-b border-gray-100 px-4 py-3"><BusinessName /></div>
        <nav className="flex-1 overflow-y-auto px-2 py-4">
          <ul className="space-y-1">
            {TABS.map((t) => (
              <li key={t.id}>
                <NavLink to={to(t)} className={() => linkClass(t.id === tab.id)}><t.icon className="h-5 w-5" />{t.label}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="border-t border-gray-200 p-4"><ContactCard compact /></div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b border-gray-200 bg-white lg:hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3"><BrandMark /><BusinessName /></div>
          <nav className="flex gap-1 overflow-x-auto px-2 pb-2">
            {TABS.map((t) => (
              <NavLink key={t.id} to={to(t)} className={() => `${linkClass(t.id === tab.id)} shrink-0 whitespace-nowrap py-1.5`}>{t.label}</NavLink>
            ))}
          </nav>
        </header>
        {summary.demo && <DemoBanner expiresAt={summary.expiresAt} />}
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-6xl">
            <div className="mb-6">
              <h1 className="text-xl font-semibold text-gray-900">{tab.title}</h1>
              <p className="mt-1 text-sm text-gray-500">{tab.description}</p>
            </div>
            {children}
            <div className="mt-10 lg:hidden"><ContactCard /></div>
          </div>
        </main>
      </div>
    </div>
  );
}
