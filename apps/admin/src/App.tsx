import { Link, Route, Routes, useLocation } from "react-router-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import type { EventDoc, LeadDoc, NoteDoc, TaskDoc } from "@finideas/core";
import { remoteDbUrl, remotePassword, remoteUsername } from "./services/core";
import { buildRepPerformance, type AdminDataset } from "./lib/analytics";
import { SmartDashboard } from "./pages/SmartDashboard";
import { LeadsExplorerPage } from "./pages/LeadsExplorerPage";
import { TasksPage } from "./pages/TasksPage";
import { AIInsightsPage } from "./pages/AIInsightsPage";

function Nav() {
  const location = useLocation();
  const navRef = useRef<HTMLElement | null>(null);
  const linkRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const [indicator, setIndicator] = useState({ left: 0, width: 0, visible: false });

  const items = [
    { to: "/", label: "Dashboard" },
    { to: "/leads", label: "Leads Explorer" },
    { to: "/tasks", label: "Tasks" },
    { to: "/ai-insights", label: "AI Insights" },
  ];

  const active = (path: string) => (location.pathname === path ? "active" : "");

  useEffect(() => {
    function updateIndicator() {
      const activePath = items.find((item) => item.to === location.pathname)?.to;
      if (!activePath) {
        setIndicator((prev) => ({ ...prev, visible: false }));
        return;
      }

      const nav = navRef.current;
      const activeLink = linkRefs.current[activePath];
      if (!nav || !activeLink) {
        setIndicator((prev) => ({ ...prev, visible: false }));
        return;
      }

      const navRect = nav.getBoundingClientRect();
      const linkRect = activeLink.getBoundingClientRect();
      const left = linkRect.left - navRect.left;
      setIndicator({ left, width: linkRect.width, visible: true });
    }

    updateIndicator();
    window.addEventListener("resize", updateIndicator);
    return () => window.removeEventListener("resize", updateIndicator);
  }, [location.pathname]);

  return (
    <nav className="header-nav" ref={navRef}>
      {items.map((item) => (
        <Link
          key={item.to}
          className={`nav-item ${active(item.to)}`}
          to={item.to}
          ref={(element) => {
            linkRefs.current[item.to] = element;
          }}
        >
          {item.label}
        </Link>
      ))}
      <span
        className="nav-active-indicator"
        style={{
          transform: `translateX(${indicator.left}px)`,
          width: `${indicator.width}px`,
          opacity: indicator.visible ? 1 : 0,
        }}
      />
    </nav>
  );
}

const emptyDataset: AdminDataset = {
  leads: [],
  tasks: [],
  notesByLead: {},
  eventsByLead: {},
};

type DatasetDoc = LeadDoc | NoteDoc | TaskDoc | EventDoc;

function authHeaders(): HeadersInit {
  const token = globalThis.btoa(`${remoteUsername}:${remotePassword}`);
  return {
    Accept: "application/json",
    Authorization: `Basic ${token}`,
  };
}

async function fetchRemoteDoc<T extends DatasetDoc>(id: string): Promise<T> {
  const response = await fetch(`${remoteDbUrl}/${encodeURIComponent(id)}`, {
    headers: authHeaders(),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Failed to load document ${id} (${response.status})`);
  }
  return (await response.json()) as T;
}

async function putRemoteDoc<T extends DatasetDoc>(doc: T): Promise<T> {
  const response = await fetch(`${remoteDbUrl}/${encodeURIComponent(doc._id)}`, {
    method: "PUT",
    headers: {
      ...authHeaders(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(doc),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Failed to update document ${doc._id} (${response.status})`);
  }
  const payload = (await response.json()) as { rev?: string };
  return { ...doc, _rev: payload.rev ?? doc._rev };
}

function stageFromOutcome(outcome: NonNullable<TaskDoc["outcome"]>): LeadDoc["stage"] | null {
  if (outcome === "meeting_set") return "meeting_scheduled";
  if (outcome === "meeting_done") return "meeting_done";
  if (outcome === "converted") return "closed_won";
  if (outcome === "not_interested") return "closed_lost";
  return null;
}

function toDataset(docs: DatasetDoc[]): AdminDataset {
  const leads = docs
    .filter((doc): doc is LeadDoc => doc.type === "lead" && !doc.mergedIntoId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const tasks = docs
    .filter((doc): doc is TaskDoc => doc.type === "task")
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));

  const notesByLead: Record<string, NoteDoc[]> = {};
  const eventsByLead: Record<string, EventDoc[]> = {};

  for (const note of docs.filter((doc): doc is NoteDoc => doc.type === "note")) {
    if (!notesByLead[note.leadId]) notesByLead[note.leadId] = [];
    notesByLead[note.leadId].push(note);
  }
  for (const event of docs.filter((doc): doc is EventDoc => doc.type === "event")) {
    if (!eventsByLead[event.leadId]) eventsByLead[event.leadId] = [];
    eventsByLead[event.leadId].push(event);
  }

  for (const leadId of Object.keys(notesByLead)) {
    notesByLead[leadId].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  for (const leadId of Object.keys(eventsByLead)) {
    eventsByLead[leadId].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  return { leads, tasks, notesByLead, eventsByLead };
}

async function fetchRemoteDataset(): Promise<AdminDataset> {
  const response = await fetch(`${remoteDbUrl}/_all_docs?include_docs=true`, {
    headers: authHeaders(),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Failed to load admin data (${response.status})`);
  }

  const payload = (await response.json()) as { rows: Array<{ doc?: DatasetDoc }> };
  const docs = payload.rows
    .map((row) => row.doc)
    .filter((doc): doc is DatasetDoc => !!doc && ["lead", "note", "task", "event"].includes(doc.type));
  return toDataset(docs);
}

export function App() {
  const [dataset, setDataset] = useState<AdminDataset>(emptyDataset);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const remoteDataset = await fetchRemoteDataset();
      setDataset(remoteDataset);
      setLastRefreshedAt(new Date().toISOString());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to load admin data");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function onUpdateLeadStage(leadId: string, stage: LeadDoc["stage"]) {
    const lead = dataset.leads.find((item) => item._id === leadId) ?? (await fetchRemoteDoc<LeadDoc>(leadId));
    const now = new Date().toISOString();
    await putRemoteDoc<LeadDoc>({
      ...lead,
      stage,
      updatedAt: now,
      updatedBy: "manager",
    });
    await load();
  }

  async function onCompleteTask(taskId: string, outcome: NonNullable<TaskDoc["outcome"]>, nextAction?: string) {
    const task = dataset.tasks.find((item) => item._id === taskId) ?? (await fetchRemoteDoc<TaskDoc>(taskId));
    const now = new Date().toISOString();
    const cleanedNextAction = nextAction?.trim();
    if (cleanedNextAction && cleanedNextAction.length > 200) {
      throw new Error("nextAction must be <= 200 characters");
    }

    await putRemoteDoc<TaskDoc>({
      ...task,
      status: "done",
      outcome,
      nextAction: cleanedNextAction || undefined,
      updatedAt: now,
    });

    const nextStage = stageFromOutcome(outcome);
    if (nextStage) {
      const lead = dataset.leads.find((item) => item._id === task.leadId) ?? (await fetchRemoteDoc<LeadDoc>(task.leadId));
      if (lead.stage !== nextStage) {
        await putRemoteDoc<LeadDoc>({
          ...lead,
          stage: nextStage,
          updatedAt: now,
          updatedBy: "manager",
        });
      }
    }

    await load();
  }

  const repPerformance = useMemo(() => buildRepPerformance(dataset), [dataset]);

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-header-bar">
          <div className="app-header-copy">
            <h1 className="app-title">FinIdeas Admin Dashboard</h1>
            <p className="subtitle app-subtitle">Manager control center for lead progression and follow-up operations</p>
          </div>
          <div className="app-header-actions">
            <div className="toolbar header-toolbar">
              <button className="refresh-btn" onClick={() => void load()} disabled={loading}>
                <span className="refresh-icon" aria-hidden="true">↻</span>
                {loading ? "Refreshing..." : "Refresh"}
              </button>
              {lastRefreshedAt ? <span className="muted">Last refresh: {new Date(lastRefreshedAt).toLocaleString()}</span> : null}
            </div>
            <Nav />
          </div>
        </div>
      </header>

      {error ? <p className="error">{error}</p> : null}

      <main className="admin-main">
        <Routes>
          <Route
            path="/"
            element={<SmartDashboard dataset={dataset} />}
          />
          <Route
            path="/leads"
            element={<LeadsExplorerPage dataset={dataset} onUpdateLeadStage={onUpdateLeadStage} />}
          />
          <Route
            path="/tasks"
            element={<TasksPage dataset={dataset} repPerformance={repPerformance} onCompleteTask={onCompleteTask} />}
          />
          <Route
            path="/ai-insights"
            element={<AIInsightsPage dataset={dataset} />}
          />
        </Routes>
      </main>
    </div>
  );
}
