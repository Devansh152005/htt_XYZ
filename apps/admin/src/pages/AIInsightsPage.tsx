import { useMemo, useState } from "react";
import type { LeadAiScoring, LeadDoc } from "@finideas/core";
import type { AdminDataset } from "../lib/analytics";
import { core } from "../services/core";

type AiLeadRow = {
  leadId: string;
  name: string;
  company: string;
  stage: LeadDoc["stage"];
  qualityScore: LeadDoc["qualityScore"];
  updatedAt: string;
  aiScoring: LeadAiScoring | null;
  transcriptText: string;
};

type CategoryFilter = "All" | LeadAiScoring["category"];

function parseAiErrorMessage(raw: string, status: number): string {
  const text = (raw || "").trim();
  if (!text) return `AI scoring request failed (${status}).`;

  try {
    const parsed = JSON.parse(text) as { detail?: unknown };
    if (Array.isArray(parsed.detail)) {
      const first = parsed.detail[0] as { msg?: string; loc?: unknown[]; type?: string } | undefined;
      if (first?.msg) return `AI scoring failed: ${first.msg}`;
      if (first?.type === "missing") return "AI scoring failed: transcript text is missing for this lead.";
    }
    if (typeof parsed.detail === "string" && parsed.detail.trim()) {
      return `AI scoring failed: ${parsed.detail.trim()}`;
    }
  } catch {
    // keep raw text fallback
  }

  if (/missing/i.test(text)) {
    return "AI scoring failed: transcript text is missing for this lead.";
  }
  return text;
}

function scoreTone(score: number): string {
  if (score >= 81) return "veryhot";
  if (score >= 61) return "hot";
  if (score >= 31) return "warm";
  return "cold";
}

export function AIInsightsPage({ dataset }: { dataset: AdminDataset }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("All");
  const [selectedLeadId, setSelectedLeadId] = useState("");
  const [runError, setRunError] = useState("");
  const [runningLeadId, setRunningLeadId] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);

  async function scoreLead(lead: LeadDoc): Promise<boolean> {
    const notes = (dataset.notesByLead[lead._id] ?? []).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const transcript =
      notes.find((note) => note.transcriptText?.trim())?.transcriptText?.trim() ??
      notes.find((note) => note.text?.trim())?.text?.trim() ??
      "";

    if (!transcript) {
      return false;
    }

    const response = await fetch("/lead-intelligence/score", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ transcript }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(parseAiErrorMessage(body, response.status));
    }

    const data = (await response.json()) as LeadAiScoring & { score: number };
    const qualityScore: LeadDoc["qualityScore"] = data.score > 80 ? "high" : data.score >= 60 ? "medium" : "low";
    const now = new Date().toISOString();

    await core.updateLead(
      lead._id,
      {
        aiScoring: {
          score: data.score,
          category: data.category,
          capital_detected: data.capital_detected,
          primary_trigger: data.primary_trigger,
          intent_level: data.intent_level,
          emotional_drivers: data.emotional_drivers,
          recommended_products: data.recommended_products,
          next_best_action: data.next_best_action,
          reason: data.reason,
        },
        aiScoredAt: now,
        aiTranscript: transcript,
        qualityScore,
      },
      "manager-ai",
    );

    return true;
  }

  async function onRunSelected() {
    if (!selected) return;
    setRunError("");
    setRunningLeadId(selected.leadId);
    try {
      const lead = dataset.leads.find((item) => item._id === selected.leadId);
      if (!lead) throw new Error("Selected lead not found.");

      const scored = await scoreLead(lead);
      if (!scored) {
        throw new Error("No transcript or text note found for this lead.");
      }

      await core.syncNow();
      window.location.reload();
    } catch (caught) {
      setRunError(caught instanceof Error ? caught.message : "Failed to run AI scoring");
    } finally {
      setRunningLeadId(null);
    }
  }

  async function onRunAll() {
    setRunError("");
    setRunningAll(true);
    try {
      const leadsToScore = dataset.leads;
      if (!leadsToScore.length) {
        throw new Error("No leads available for scoring.");
      }

      let scoredCount = 0;
      for (const lead of leadsToScore) {
        const scored = await scoreLead(lead);
        if (scored) scoredCount += 1;
      }

      if (!scoredCount) {
        throw new Error("No eligible transcripts or text notes were found.");
      }

      await core.syncNow();
      window.location.reload();
    } catch (caught) {
      setRunError(caught instanceof Error ? caught.message : "Failed to run AI scoring");
    } finally {
      setRunningAll(false);
    }
  }

  const aiLeads = useMemo<AiLeadRow[]>(() => {
    const rows: AiLeadRow[] = [];
    for (const lead of dataset.leads) {
      const latestAiEvent = (dataset.eventsByLead[lead._id] ?? [])
        .filter((event) => event.payload && typeof event.payload === "object" && "aiScoring" in event.payload)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      const eventAiScoring = latestAiEvent?.payload?.aiScoring as LeadAiScoring | undefined;
      const aiScoring = lead.aiScoring ?? eventAiScoring ?? null;
      const notes = (dataset.notesByLead[lead._id] ?? []).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const transcriptText =
        notes.find((note) => note.transcriptText?.trim())?.transcriptText?.trim() ??
        notes.find((note) => note.text?.trim())?.text?.trim() ??
        lead.aiTranscript?.trim() ??
        "Transcript not available for this lead in the local dataset.";
      rows.push({
        leadId: lead._id,
        name: lead.name || "Unnamed Lead",
        company: lead.company || "No Company",
        stage: lead.stage,
        qualityScore: lead.qualityScore,
        updatedAt: lead.aiScoredAt ?? latestAiEvent?.createdAt ?? lead.updatedAt,
        aiScoring,
        transcriptText,
      });
    }
    return rows.sort((a, b) => {
      const bScore = b.aiScoring?.score ?? -1;
      const aScore = a.aiScoring?.score ?? -1;
      if (bScore !== aScore) {
        return bScore - aScore;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [dataset.eventsByLead, dataset.leads, dataset.notesByLead]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return aiLeads.filter((item) => {
      if (category !== "All" && item.aiScoring?.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.company.toLowerCase().includes(q) ||
        item.aiScoring?.primary_trigger.toLowerCase().includes(q) ||
        item.aiScoring?.recommended_products.join(" ").toLowerCase().includes(q) ||
        item.qualityScore.toLowerCase().includes(q)
      );
    });
  }, [aiLeads, category, query]);

  const selected = useMemo(() => {
    if (!filtered.length) return null;
    return filtered.find((item) => item.leadId === selectedLeadId) ?? filtered[0];
  }, [filtered, selectedLeadId]);

  const stats = useMemo(() => {
    const scored = aiLeads.filter((lead) => !!lead.aiScoring);
    const total = aiLeads.length;
    const veryHot = scored.filter((lead) => lead.aiScoring?.category === "Very Hot").length;
    const avgScore = scored.length ? Math.round(scored.reduce((sum, row) => sum + (row.aiScoring?.score ?? 0), 0) / scored.length) : 0;
    const highIntent = scored.filter((lead) => lead.aiScoring?.intent_level === "High").length;
    return { total, veryHot, avgScore, highIntent, scoredCount: scored.length };
  }, [aiLeads]);

  return (
    <section className="ai-shell">
      <div className="ai-hero">
        <div>
          <p className="eyebrow">AI SIGNAL INTELLIGENCE</p>
          <h2>Ollama Lead Scoring Console</h2>
          <p className="muted">Interactive view of every scoring field generated by your local model.</p>
        </div>
        <div className="ai-hero-actions">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search"
            aria-label="Search AI insights"
          />
          <select value={category} onChange={(event) => setCategory(event.target.value as CategoryFilter)}>
            <option value="All">All Categories</option>
            <option value="Cold">Cold</option>
            <option value="Warm">Warm</option>
            <option value="Hot">Hot</option>
            <option value="Very Hot">Very Hot</option>
          </select>
          <button onClick={() => void onRunAll()} disabled={runningAll || !!runningLeadId}>
            {runningAll ? "Running AI for leads..." : "Run AI For All"}
          </button>
          <button onClick={() => void onRunSelected()} disabled={!selected || runningAll || !!runningLeadId}>
            {runningLeadId ? "Running AI..." : "Run AI For Selected"}
          </button>
        </div>
      </div>

      {runError ? <p className="error">{runError}</p> : null}

      <div className="ai-kpis">
        <article className="kpi-tile">
          <span>Total Leads</span>
          <strong>{stats.total}</strong>
        </article>
        <article className="kpi-tile">
          <span>AI Scored Leads</span>
          <strong>{stats.scoredCount}</strong>
        </article>
        <article className="kpi-tile">
          <span>Average Score</span>
          <strong>{stats.avgScore}</strong>
        </article>
        <article className="kpi-tile">
          <span>Very Hot Leads</span>
          <strong>{stats.veryHot}</strong>
        </article>
        <article className="kpi-tile">
          <span>High Intent Leads</span>
          <strong>{stats.highIntent}</strong>
        </article>
      </div>

      <div className="ai-layout">
        <aside className="ai-list card">
          <h3>Scored Leads</h3>
          {!filtered.length ? (
            <p className="muted">No leads with AI scoring found yet.</p>
          ) : (
            <ul>
              {filtered.map((item) => {
                const tone = scoreTone(item.aiScoring?.score ?? 0);
                const isActive = selected?.leadId === item.leadId;
                return (
                  <li key={item.leadId}>
                    <button className={`ai-row ${tone} ${isActive ? "active" : ""}`} onClick={() => setSelectedLeadId(item.leadId)}>
                      <div>
                        <strong>{item.name}</strong>
                        <span>{item.company} • Quality: {item.qualityScore}</span>
                      </div>
                      <div className="ai-row-right">
                        {item.aiScoring ? (
                          <>
                            <b>{item.aiScoring.score}</b>
                            <small>{item.aiScoring.category}</small>
                          </>
                        ) : (
                          <>
                            <b>—</b>
                            <small>Not scored</small>
                          </>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        <article className="ai-details card">
          {selected ? (
            <>
              <header className="ai-details-header">
                <div>
                  <h3>{selected.name}</h3>
                  <p className="muted">
                    {selected.company} • {selected.stage.replace(/_/g, " ")} • Quality: {selected.qualityScore}
                  </p>
                </div>
                {selected.aiScoring ? (
                  <div className={`score-pill ${scoreTone(selected.aiScoring.score)}`}>
                    {selected.aiScoring.score} • {selected.aiScoring.category}
                  </div>
                ) : (
                  <div className="score-pill">Not scored</div>
                )}
              </header>

              {selected.aiScoring ? (
                <div className="score-meter">
                  <span style={{ width: `${selected.aiScoring.score}%` }} />
                </div>
              ) : null}

              {selected.aiScoring ? (
                <>
                  <div className="ai-grid">
                    <Info label="Capital Detected" value={selected.aiScoring.capital_detected} />
                    <Info label="Intent Level" value={selected.aiScoring.intent_level} />
                    <Info label="Primary Trigger" value={selected.aiScoring.primary_trigger} />
                    <Info label="Next Best Action" value={selected.aiScoring.next_best_action} />
                  </div>

                  <div className="ai-tag-block">
                    <p className="label">Emotional Drivers</p>
                    <TagList items={selected.aiScoring.emotional_drivers} />
                  </div>

                  <div className="ai-tag-block">
                    <p className="label">Recommended Products</p>
                    <TagList items={selected.aiScoring.recommended_products} />
                  </div>

                  <div className="ai-reason">
                    <p className="label">Reason</p>
                    <p>{selected.aiScoring.reason}</p>
                  </div>
                </>
              ) : (
                <p className="muted">AI scoring is not available yet for this lead. Use Run AI to generate insights.</p>
              )}

              <div className="ai-reason transcript-block">
                <p className="label">Transcript Used For Scoring</p>
                <p>{selected.transcriptText}</p>
              </div>

              {selected.aiScoring ? (
                <details className="json-drawer" open>
                  <summary>Raw Ollama JSON</summary>
                  <pre>{JSON.stringify(selected.aiScoring, null, 2)}</pre>
                </details>
              ) : null}
            </>
          ) : (
            <p className="muted">Select a lead to inspect model output.</p>
          )}
        </article>
      </div>
    </section>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="info-card">
      <p className="label">{label}</p>
      <p>{value}</p>
    </div>
  );
}

function TagList({ items }: { items: string[] }) {
  if (!items.length) return <p className="muted">None</p>;
  return (
    <div className="tag-row">
      {items.map((item) => (
        <span key={item} className="chip">
          {item}
        </span>
      ))}
    </div>
  );
}
