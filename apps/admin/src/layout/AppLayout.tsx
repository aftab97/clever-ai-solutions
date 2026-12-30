import { Monogram } from "../components/brand/Monogram";
import { BriefcaseBusiness, Building2, ChevronLeft, ChevronRight, LineChart, LogOut, Menu, Phone, Settings, X } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { setToken } from "../lib/api";

type HeaderState = { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode };
const HeaderContext = createContext<(h: HeaderState) => void>(() => undefined);

/** Pages call this to set the top bar's title, subtitle and actions. */
export function usePageHeader(header: HeaderState, deps: unknown[]) {
  const set = useContext(HeaderContext);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => set(header), deps);
}

const NAV = [
  { section: "Workspace", items: [
    { to: "/businesses", label: "Businesses", icon: <Building2 className="h-5 w-5" /> },
    { to: "/numbers", label: "Phone numbers", icon: <Phone className="h-5 w-5" /> },
    { to: "/spend", label: "Spend", icon: <LineChart className="h-5 w-5" /> },
  ] },
  { section: "Personal", items: [{ to: "/job-applications", label: "Job applications", icon: <BriefcaseBusiness className="h-5 w-5" /> }] },
  { section: "Configuration", items: [{ to: "/settings", label: "Settings", icon: <Settings className="h-5 w-5" /> }] },
];

export function AppLayout({ onSignOut }: { onSignOut: () => void }) {
  const [collapsed, setCollapsed] = useState(false);
  // Below the lg breakpoint the sidebar is an off-canvas drawer opened from the top bar.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [header, setHeader] = useState<HeaderState>({ title: "" });
  const location = useLocation();
  useEffect(() => setDrawerOpen(false), [location.pathname]);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerOpen]);
  // The drawer always shows labels; only the desktop sidebar collapses to icons.
  const narrow = collapsed && !drawerOpen;

  return (
    <HeaderContext.Provider value={setHeader}>
      <div className="flex h-screen h-dvh overflow-hidden">
        {drawerOpen && <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setDrawerOpen(false)} aria-hidden="true" />}
        <aside className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-white border-r border-gray-200 transition-transform duration-300 lg:static lg:z-auto lg:max-w-none lg:translate-x-0 lg:transition-all ${
          drawerOpen ? "translate-x-0 shadow-xl" : "-translate-x-full"} ${collapsed ? "lg:w-16" : "lg:w-64"} flex-shrink-0 pt-[env(safe-area-inset-top)]`}>
          <div className="flex flex-col h-full">
            <div className="flex items-center justify-between p-4 border-b border-gray-50">
              {!narrow && (
                <div className="flex items-center gap-2 min-w-0">
                  <Monogram size={32} className="flex-shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate">Clever AI Solutions</p>
                    <p className="text-xs text-gray-400">Receptionist console</p>
                  </div>
                </div>
              )}
              <button onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                className="hidden lg:inline-flex p-1.5 rounded-md text-gray-600 hover:bg-gray-100 hover:text-gray-900">
                {collapsed ? <ChevronRight className="h-5 w-5" /> : <ChevronLeft className="h-5 w-5" />}
              </button>
              <button onClick={() => setDrawerOpen(false)} aria-label="Close menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-md text-gray-600 hover:bg-gray-100 lg:hidden">
                <X className="h-5 w-5" />
              </button>
            </div>

            <nav className="flex-1 py-4 overflow-y-auto">
              <ul className="space-y-1 px-2">
                {NAV.map((group) => (
                  <li key={group.section}>
                    {!narrow && (
                      <div className="px-3 pt-4 pb-2">
                        <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">{group.section}</span>
                      </div>
                    )}
                    <ul className="space-y-1">
                      {group.items.map((item) => (
                        <li key={item.to}>
                          <NavLink to={item.to} title={narrow ? item.label : undefined}
                            className={({ isActive }) =>
                              `flex items-center gap-3 px-3 py-2.5 rounded-md transition-colors ${
                                isActive ? "bg-gray-100 text-gray-900" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                              } ${narrow ? "justify-center" : ""}`}>
                            {item.icon}
                            {!narrow && <span className="text-sm font-medium">{item.label}</span>}
                          </NavLink>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="p-2 border-t border-gray-200 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
              <button onClick={() => { setToken(null); onSignOut(); }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-gray-600 hover:bg-gray-100 hover:text-gray-900 ${narrow ? "justify-center" : ""}`}>
                <LogOut className="h-5 w-5" />
                {!narrow && <span className="text-sm font-medium">Sign out</span>}
              </button>
            </div>
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 sm:px-6 py-3 bg-white border-b border-gray-200 min-h-[64px] pt-[max(0.75rem,env(safe-area-inset-top))] lg:pt-3">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <button onClick={() => setDrawerOpen(true)} aria-label="Open menu"
                className="-ml-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-gray-600 hover:bg-gray-100 lg:hidden">
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
              {header.title && <h1 className="text-lg font-semibold text-gray-900 truncate">{header.title}</h1>}
              {header.subtitle && <div className="text-sm text-gray-500 truncate">{header.subtitle}</div>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">{header.actions}</div>
          </header>
          <main className="flex-1 overflow-y-auto">
            <Outlet />
          </main>
        </div>
      </div>
    </HeaderContext.Provider>
  );
}
