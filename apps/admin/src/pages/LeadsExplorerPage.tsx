import { useMemo, useState } from "react";
import type { EventDoc, LeadDoc, NoteDoc } from "@finideas/core";
import { getLeadDetailSummary, type AdminDataset } from "../lib/analytics";

type LeadSortKey = "updatedAt" | "stage" | "qualityScore";

export function LeadsExplorerPage({
  dataset,
  onUpdateLeadStage,
}: {
  dataset: AdminDataset;
  onUpdateLeadStage: (leadId: string, stage: LeadDoc["stage"]) => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<LeadSortKey>("updatedAt");
  const [selectedLeadId, setSelectedLeadId] = useState<string>(dataset.leads[0]?._id ?? "");
  const [stageDraft, setStageDraft] = useState<LeadDoc["stage"]>("captured");
  const [actionStatus, setActionStatus] = useState("");
  const [actionError, setActionError] = useState("");

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    let filtered = dataset.leads;
    if (term) {
      filtered = dataset.leads.filter((lead) =>
        [lead.name, lead.company, lead.email, lead.phone].some((value) => value?.toLowerCase().includes(term)),
      );
    }

    const sorted = [...filtered];
    if (sortKey === "updatedAt") {
      sorted.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } else if (sortKey === "stage") {
      sorted.sort((a, b) => a.stage.localeCompare(b.stage));
    } else {
      sorted.sort((a, b) => a.qualityScore.localeCompare(b.qualityScore));
    }
    return sorted;
  }, [dataset.leads, search, sortKey]);

  const selectedLead = rows.find((lead) => lead._id === selectedLeadId) ?? rows[0] ?? null;
  const detail = selectedLead ? getLeadDetailSummary(selectedLead, dataset) : null;

  async function updateStage() {
    if (!selectedLead) return;
    setActionStatus("");
    setActionError("");
    try {
      await onUpdateLeadStage(selectedLead._id, stageDraft);
      setActionStatus("Lead stage updated successfully.");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to update stage");
    }
  }

  return (
    <section>
      <h2>Leads Explorer</h2>
      <div className="toolbar">
        <input
          placeholder="Search name/company/email/phone"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select value={sortKey} onChange={(event) => setSortKey(event.target.value as LeadSortKey)}>
          <option value="updatedAt">Sort: Updated</option>
          <option value="stage">Sort: Stage</option>
          <option value="qualityScore">Sort: Quality</option>
        </select>
      </div>

      <div className="explorer-layout">
        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Company</th>
                <th>Stage</th>
                <th>Quality</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((lead) => (
                <tr
                  key={lead._id}
                  onClick={() => {
                    setSelectedLeadId(lead._id);
                    setStageDraft(lead.stage);
                    setActionStatus("");
                    setActionError("");
                  }}
                  className={selectedLead?._id === lead._id ? "selected-row" : ""}
                >
                  <td>{lead.name}</td>
                  <td>{lead.company || "-"}</td>
                  <td>{lead.stage}</td>
                  <td>{lead.qualityScore}</td>
                  <td>{new Date(lead.updatedAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <aside className="card side-panel">
          {!selectedLead || !detail ? (
            <p>Select a lead to view details.</p>
          ) : (
            <>
              <h3>{selectedLead.name}</h3>
              <p className="muted">{selectedLead.company || "No company"}</p>
              <ul className="list plain">
                <li>Phone: {selectedLead.phone || "-"}</li>
                <li>Email: {selectedLead.email || "-"}</li>
                <li>City: {selectedLead.city || "-"}</li>
                <li>Captured By: {selectedLead.capturedBy}</li>
                <li>Source: {selectedLead.source}</li>
              </ul>

              <h4>Notes Summary</h4>
              <ul className="list plain">
                <li>Text: {detail.counts.text}</li>
                <li>Audio: {detail.counts.audio}</li>
                <li>Image: {detail.counts.image}</li>
                <li>Transcript Availability: {detail.transcriptRate === null ? "-" : `${detail.transcriptRate}%`}</li>
                <li>OCR Availability: {detail.ocrRate === null ? "-" : `${detail.ocrRate}%`}</li>
              </ul>

              <h4>Recent Timeline (last 5)</h4>
              <ul className="list plain compact">
                {detail.timeline.map((item) => (
                  <li key={item._id}>
                    <TimelineLabel item={item} />
                    <span className="muted">{new Date(item.createdAt).toLocaleString()}</span>
                  </li>
                ))}
              </ul>

              <h4>Manager Actions</h4>
              <div className="action-block">
                <select value={stageDraft} onChange={(event) => setStageDraft(event.target.value as LeadDoc["stage"])}>
                  <option value="captured">captured</option>
                  <option value="qualified">qualified</option>
                  <option value="meeting_scheduled">meeting_scheduled</option>
                  <option value="meeting_done">meeting_done</option>
                  <option value="closed_won">closed_won</option>
                  <option value="closed_lost">closed_lost</option>
                </select>
                <button onClick={() => void updateStage()}>Update Stage</button>
              </div>
              {actionStatus ? <p className="status-ok">{actionStatus}</p> : null}
              {actionError ? <p className="error">{actionError}</p> : null}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}

function TimelineLabel({ item }: { item: NoteDoc | EventDoc }) {
  if (item.type === "note") {
    if (item.kind === "text") {
      return <span>Text Note</span>;
    }
    if (item.kind === "audio") {
      return <span>Audio Note</span>;
    }
    return <span>Image Note</span>;
  }
  return <span>Event: {item.eventType}</span>;
}
