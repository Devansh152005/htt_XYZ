import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { LeadDoc } from "@finideas/core";
import { core } from "../services/core";
import { LeadList } from "../components/LeadList";

export function LeadsPage() {
  const navigate = useNavigate();
  const [allLeads, setAllLeads] = useState<LeadDoc[]>([]);
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState<"all" | LeadDoc["stage"]>("all");
  const [syncState, setSyncState] = useState(core.getSyncStatus());
  const [metrics, setMetrics] = useState({
    total: 0,
    qualified: 0,
    meetingScheduled: 0,
    meetingDone: 0,
    won: 0,
    lost: 0,
    openTasks: 0,
    needsReview: 0,
  });
  const [notificationSummary, setNotificationSummary] = useState({ overdue: 0, dueSoon: 0 });

  async function load() {
    const [all, tasks, pipelineMetrics] = await Promise.all([
      core.listLeads(),
      core.listOpenTasks(),
      core.getPipelineMetrics(),
    ]);

    const now = Date.now();
    const in24h = now + 24 * 3600 * 1000;
    const overdue = tasks.filter((task) => new Date(task.dueAt).getTime() < now).length;
    const dueSoon = tasks.filter((task) => {
      const due = new Date(task.dueAt).getTime();
      return due >= now && due <= in24h;
    }).length;

    setAllLeads(all);
    setMetrics(pipelineMetrics);
    setNotificationSummary({ overdue, dueSoon });
    setSyncState(core.getSyncStatus());
  }

  useEffect(() => {
    load();
  }, []);

  async function onSync() {
    await core.syncNow();
    await load();
  }

  async function onExportCsv() {
    const csv = await core.exportLeadsCsv();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `finideas-leads-${new Date().toISOString().slice(0, 19)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function onDismissDuplicate(leadId: string, candidateId: string) {
    await core.dismissDuplicate(leadId, candidateId, "operator");
    await load();
  }

  async function onForceMerge(leadId: string, candidateId: string) {
    await core.forceMerge(leadId, candidateId, "operator");
    await load();
  }

  async function onSeedDemo() {
    await core.seedDemoData("demo-operator");
    await load();
  }

  return (
    <section className="page-shell leads-page">
      <div className="kpi-grid">
        <div className="card kpi">
          <div className="kpi-label">Total Leads</div>
          <div className="kpi-value">{metrics.total}</div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">Qualified</div>
          <div className="kpi-value">{metrics.qualified}</div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">Meetings</div>
          <div className="kpi-value">{metrics.meetingScheduled + metrics.meetingDone}</div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">Open Tasks</div>
          <div className="kpi-value">{metrics.openTasks}</div>
        </div>
      </div>

      <div className="toolbar">
        <button onClick={onSync}>Sync Now</button>
        <button onClick={onExportCsv}>Export CSV</button>
        {import.meta.env.DEV ? <button onClick={onSeedDemo}>Seed Demo Data</button> : null}
      </div>

      <div className="card soft">
        <p>
          Alerts: <strong>{notificationSummary.overdue}</strong> overdue follow-ups, <strong>{notificationSummary.dueSoon}</strong> due in next 24h
        </p>
      </div>
      {syncState.lastError ? <p className="error">Last sync error: {syncState.lastError}</p> : null}

      <LeadList
        leads={allLeads}
        query={query}
        stage={stage}
        onQueryChange={setQuery}
        onStageChange={setStage}
        onOpenLead={(leadId) => navigate(`/lead/${encodeURIComponent(leadId)}`)}
        onAddNote={(leadId) => navigate(`/lead/${encodeURIComponent(leadId)}`)}
        renderLeadFooter={(lead) =>
          lead.needsReview && lead.duplicateCandidateIds.length > 0 ? (
            <div className="review-box">
              <strong>Duplicate Review</strong>
              <ul>
                {lead.duplicateCandidateIds.map((candidateId) => (
                  <li key={candidateId}>
                    <CandidatePreview lead={lead} candidate={allLeads.find((item) => item._id === candidateId)} />
                    <div className="toolbar compact">
                      <button onClick={() => void onForceMerge(lead._id, candidateId)}>Merge</button>
                      <button onClick={() => void onDismissDuplicate(lead._id, candidateId)}>Not Duplicate</button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null
        }
      />
    </section>
  );
}

function CandidatePreview({ lead, candidate }: { lead: LeadDoc; candidate?: LeadDoc }) {
  if (!candidate) {
    return <span>Candidate not found</span>;
  }

  return (
    <div className="candidate-preview">
      <div>
        <strong>{candidate.name || "Unnamed"}</strong> — {candidate.company || "No company"}
      </div>
      <small>
        Email: {candidate.email || "n/a"} | Phone: {candidate.phone || "n/a"}
      </small>
      <small>
        Match basis: {lead.normalizedEmail && candidate.normalizedEmail === lead.normalizedEmail ? "email" : "fuzzy/phone"}
      </small>
    </div>
  );
}
