import { Link, Route, Routes, useLocation } from "react-router-dom";
import { Suspense, lazy, useEffect } from "react";
import { core } from "./services/core";
import { SyncStatus } from "./components/SyncStatus";

const LeadsPage = lazy(() => import("./pages/LeadsPage").then((module) => ({ default: module.LeadsPage })));
const NewLeadPage = lazy(() => import("./pages/NewLeadPage").then((module) => ({ default: module.NewLeadPage })));
const LeadDetailPage = lazy(() => import("./pages/LeadDetailPage").then((module) => ({ default: module.LeadDetailPage })));

function Nav() {
  const location = useLocation();
  const active = (path: string) => (location.pathname === path ? "active" : "");
  return (
    <nav>
      <Link className={active("/")} to="/">
        Leads
      </Link>
      <Link className={active("/new")} to="/new">
        New Lead
      </Link>
    </nav>
  );
}

export function App() {
  useEffect(() => {
    const onOnline = () => {
      core.syncNow();
    };
    const interval = window.setInterval(() => {
      if (navigator.onLine) {
        core.syncNow();
      }
    }, 180000);
    window.addEventListener("online", onOnline);
    if (navigator.onLine) {
      core.syncNow();
    }
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(interval);
    };
  }, []);

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-row">
          <h1>FinIdeas Engage</h1>
          <SyncStatus coreApi={core} />
        </div>
        <Nav />
      </header>
      <main>
        <Suspense fallback={<p className="card">Loading page...</p>}>
          <Routes>
            <Route path="/" element={<LeadsPage />} />
            <Route path="/new" element={<NewLeadPage />} />
            <Route path="/lead/:leadId" element={<LeadDetailPage />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}
