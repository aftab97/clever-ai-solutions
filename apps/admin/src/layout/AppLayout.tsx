import { Building2, ChevronLeft, ChevronRight, LineChart, LogOut, Phone, Settings } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { NavLink, Outlet } from "react-router-dom";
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
  { section: "Configuration", items: [{ to: "/settings", label: "Settings", icon: <Settings className="h-5 w-5" /> }] },
];

export function AppLayout({ onSignOut }: { onSignOut: () => void }) {
  const [collapsed, setCollapsed] = useState(false);
  const [header, setHeader] = useState<HeaderState>({ title: "" });

  return (
    <HeaderContext.Provider value={setHeader}>
      <div className="flex h-screen overflow-hidden">
        <aside className={`${collapsed ? "w-16" : "w-64"} flex-shrink-0 bg-white border-r border-gray-200 transition-all duration-300`}>
          <div className="flex flex-col h-full">
            <div className="flex items-center justify-between p-4 border-b border-gray-50">
              {!collapsed && (
                <div className="flex items-center gap-2 min-w-0">
                  <div className="h-8 w-8 rounded-md bg-primary-600 text-white flex items-center justify-center text-sm font-bold flex-shrink-0">C</div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate">Clever AI Solutions</p>
                    <p className="text-xs text-gray-400">Receptionist console</p>
                  </div>
                </div>
              )}
              <button onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                className="p-1.5 rounded-md text-gray-600 hover:bg-gray-100 hover:text-gray-900">
                {collapsed ? <ChevronRight className="h-5 w-5" /> : <ChevronLeft className="h-5 w-5" />}
              </button>
            </div>

            <nav className="flex-1 py-4 overflow-y-auto">
              <ul className="space-y-1 px-2">
                {NAV.map((group) => (
                  <li key={group.section}>
                    {!collapsed && (
                      <div className="px-3 pt-4 pb-2">
                        <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">{group.section}</span>
                      </div>
                    )}
                    <ul className="space-y-1">
                      {group.items.map((item) => (
                        <li key={item.to}>
                          <NavLink to={item.to} title={collapsed ? item.label : undefined}
                            className={({ isActive }) =>
                              `flex items-center gap-3 px-3 py-2.5 rounded-md transition-colors ${
                                isActive ? "bg-gray-100 text-gray-900" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                              } ${collapsed ? "justify-center" : ""}`}>
                            {item.icon}
                            {!collapsed && <span className="text-sm font-medium">{item.label}</span>}
                          </NavLink>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="p-2 border-t border-gray-200">
              <button onClick={() => { setToken(null); onSignOut(); }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-gray-600 hover:bg-gray-100 hover:text-gray-900 ${collapsed ? "justify-center" : ""}`}>
                <LogOut className="h-5 w-5" />
                {!collapsed && <span className="text-sm font-medium">Sign out</span>}
              </button>
            </div>
          </div>
        </aside>

        <div className="flex-1 flex flex-col min-w-0">
          <header className="flex items-center justify-between gap-4 px-6 py-3 bg-white border-b border-gray-200 min-h-[64px]">
            <div className="min-w-0">
              {header.title && <h1 className="text-lg font-semibold text-gray-900 truncate">{header.title}</h1>}
              {header.subtitle && <div className="text-sm text-gray-500 truncate">{header.subtitle}</div>}
            </div>
            <div className="flex items-center gap-3 flex-shrink-0">{header.actions}</div>
          </header>
          <main className="flex-1 overflow-y-auto">
            <Outlet />
          </main>
        </div>
      </div>
    </HeaderContext.Provider>
  );
}
