import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "./layout/AppLayout";
import { getToken } from "./lib/api";
import { BusinessPage } from "./pages/business/BusinessPage";
import { BusinessesPage } from "./pages/BusinessesPage";
import { LoginPage } from "./pages/LoginPage";
import { JobservePage } from "./pages/JobservePage";
import { NumbersPage } from "./pages/NumbersPage";
import { SettingsPage } from "./pages/SettingsPage";
import "./styles.css";

// The Spend page carries the chart library, so it loads only when opened.
const SpendPage = lazy(() => import("./pages/SpendPage").then((m) => ({ default: m.SpendPage })));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 5_000 } },
});

function App() {
  const [signedIn, setSignedIn] = useState(() => !!getToken());
  useEffect(() => {
    const onUnauthorised = () => setSignedIn(false);
    window.addEventListener("cas:unauthorised", onUnauthorised);
    return () => window.removeEventListener("cas:unauthorised", onUnauthorised);
  }, []);

  if (!signedIn) return <LoginPage onSignedIn={() => setSignedIn(true)} />;

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout onSignOut={() => setSignedIn(false)} />}>
          <Route index element={<Navigate to="/businesses" replace />} />
          <Route path="/businesses" element={<BusinessesPage />} />
          <Route path="/businesses/:id/:tab?" element={<BusinessPage />} />
          <Route path="/numbers" element={<NumbersPage />} />
          <Route path="/spend" element={<Suspense fallback={null}><SpendPage /></Suspense>} />
          <Route path="/job-applications" element={<JobservePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/businesses" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
