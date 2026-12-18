// Client portal entry: a separate bundle from the admin console (no admin API client, no tokens).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, useParams } from "react-router-dom";
import { Spinner } from "../components/ui";
import "../styles.css";
import { PortalError, usePortalSummary } from "./api";
import { PortalContext } from "./context";
import { LinkProblem } from "./LinkProblem";
import { PortalShell } from "./PortalShell";
import { tabFor } from "./tabs";

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

function Portal() {
  const { token = "", tab: tabId } = useParams();
  const summary = usePortalSummary(token);
  const tab = tabFor(tabId);
  useEffect(() => {
    if (summary.data) document.title = `${tab.title} · ${summary.data.profile.name} · Clever AI Solutions`;
  }, [summary.data, tab]);

  if (summary.isPending) return <div className="flex min-h-screen items-center justify-center"><Spinner className="h-8 w-8 text-primary-600" /></div>;
  if (summary.isError) {
    const e = summary.error;
    return e instanceof PortalError ? <LinkProblem kind={e.kind} businessName={e.businessName} /> : <LinkProblem kind="error" />;
  }
  return (
    <PortalContext.Provider value={{ token, summary: summary.data }}>
      <PortalShell tab={tab}><tab.Component /></PortalShell>
    </PortalContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/portal/:token/:tab?" element={<Portal />} />
          <Route path="*" element={<LinkProblem kind="invalid" />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
