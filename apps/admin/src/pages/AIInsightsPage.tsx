import { useMemo, useState } from "react";
import type { LeadAiScoring, LeadDoc } from "@finideas/core";
import type { AdminDataset } from "../lib/analytics";
import { core } from "../services/core";

type TranscriptSnippet = {
  leadId: string;
  noteId: string;
  sourceType: "text_note" | "audio_transcript";
  createdAt: string;
  text: string;
};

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

type ParsedTranscriptEntry = {
  createdAt: string;
  sourceType: string;
  leadId: string;
  text: string;
};

function normalizeEmailForIdentity(value: string | undefined): string {
  return (value || "").trim().toLowerCase();
}

function normalizePhoneForIdentity(value: string | undefined): string {
  return (value || "").replace(/\D/g, "").slice(-10);
}

function getLeadIdentity(lead: LeadDoc): { email: string; phone: string } {
  return {
    email: lead.normalizedEmail || normalizeEmailForIdentity(lead.email),
    phone: lead.normalizedPhone || normalizePhoneForIdentity(lead.phone),
  };
}

function resolveIdentityCluster(seedLead: LeadDoc, allLeads: LeadDoc[]): LeadDoc[] {
  const byId = new Map(allLeads.map((lead) => [lead._id, lead]));
  const emailToIds = new Map<string, Set<string>>();
  const phoneToIds = new Map<string, Set<string>>();

  for (const lead of allLeads) {
    const identity = getLeadIdentity(lead);
    if (identity.email) {
      if (!emailToIds.has(identity.email)) emailToIds.set(identity.email, new Set());
      emailToIds.get(identity.email)!.add(lead._id);
    }
    if (identity.phone) {
      if (!phoneToIds.has(identity.phone)) phoneToIds.set(identity.phone, new Set());
      phoneToIds.get(identity.phone)!.add(lead._id);
    }
  }

  const queue: string[] = [seedLead._id];
  const seen = new Set<string>();
  const cluster: LeadDoc[] = [];

  while (queue.length) {
    const currentId = queue.shift()!;
    if (seen.has(currentId)) continue;
    seen.add(currentId);

    const current = byId.get(currentId);
    if (!current) continue;
    cluster.push(current);

    const identity = getLeadIdentity(current);
    const emailMatches = identity.email ? emailToIds.get(identity.email) : undefined;
    const phoneMatches = identity.phone ? phoneToIds.get(identity.phone) : undefined;

    for (const nextId of [...(emailMatches ?? []), ...(phoneMatches ?? [])]) {
      if (!seen.has(nextId)) queue.push(nextId);
    }
  }

  return cluster.sort((a, b) => a._id.localeCompare(b._id));
}

function chooseCanonicalLead(cluster: LeadDoc[]): LeadDoc {
  return [...cluster].sort((a, b) => {
    const time = b.updatedAt.localeCompare(a.updatedAt);
    if (time !== 0) return time;
    return a._id.localeCompare(b._id);
  })[0];
}

function fingerprintText(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function aggregateMergedTranscript(cluster: LeadDoc[], dataset: AdminDataset): {
  mergedTranscript: string;
  sourceLeadIds: string[];
  sourceNoteIds: string[];
  snippetCount: number;
} | null {
  const snippets: TranscriptSnippet[] = [];

  for (const lead of cluster) {
    const notes = dataset.notesByLead[lead._id] ?? [];
    for (const note of notes) {
      if (note.kind === "text" && note.text?.trim()) {
        snippets.push({
          leadId: lead._id,
          noteId: note._id,
          sourceType: "text_note",
          createdAt: note.createdAt,
          text: note.text.trim(),
        });
      }

      if (note.kind === "audio" && note.transcriptStatus === "done" && note.transcriptText?.trim()) {
        snippets.push({
          leadId: lead._id,
          noteId: note._id,
          sourceType: "audio_transcript",
          createdAt: note.createdAt,
          text: note.transcriptText.trim(),
        });
      }
    }
  }

  if (!snippets.length) return null;

  const ordered = snippets.sort((a, b) => {
    const time = a.createdAt.localeCompare(b.createdAt);
    if (time !== 0) return time;
    return a.noteId.localeCompare(b.noteId);
  });

  const seenFingerprint = new Set<string>();
  const unique: TranscriptSnippet[] = [];
  for (const snippet of ordered) {
    const fingerprint = fingerprintText(snippet.text);
    if (!fingerprint || seenFingerprint.has(fingerprint)) continue;
    seenFingerprint.add(fingerprint);
    unique.push(snippet);
  }

  if (!unique.length) return null;

  const mergedTranscript = unique
    .map(
      (snippet) =>
        `[${snippet.createdAt}] (${snippet.sourceType}) [${snippet.leadId}] ${snippet.text}`,
    )
    .join("\n\n");

  return {
    mergedTranscript,
    sourceLeadIds: [...new Set(unique.map((snippet) => snippet.leadId))],
    sourceNoteIds: unique.map((snippet) => snippet.noteId),
    snippetCount: unique.length,
  };
}

function isConflictLikeError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.toLowerCase().includes("conflict") || message.includes("409");
}

async function waitFor(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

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

function parseTranscriptEntries(transcriptText: string): ParsedTranscriptEntry[] {
  const chunks = transcriptText
    .split(/\n\s*\n/g)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  const parsed: ParsedTranscriptEntry[] = [];
  for (const chunk of chunks) {
    const match = chunk.match(/^\[(.+?)\]\s+\((.+?)\)\s+\[(.+?)\]\s+([\s\S]+)$/);
    if (!match) continue;

    parsed.push({
      createdAt: match[1],
      sourceType: match[2],
      leadId: match[3],
      text: match[4].trim(),
    });
  }

  return parsed;
}

function sourceLabel(sourceType: string): string {
  if (sourceType === "text_note") return "Text Note";
  if (sourceType === "audio_transcript") return "Audio Transcript";
  return sourceType;
}

export function AIInsightsPage({ dataset }: { dataset: AdminDataset }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("All");
  const [selectedLeadId, setSelectedLeadId] = useState("");
  const [runError, setRunError] = useState("");
  const [runningLeadId, setRunningLeadId] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);

  async function updateLeadWithRetry(leadId: string, patch: Partial<LeadDoc>, maxAttempts = 4): Promise<void> {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await core.updateLead(leadId, patch, "manager-ai");
        return;
      } catch (error) {
        if (!isConflictLikeError(error) || attempt === maxAttempts) {
          throw error;
        }
        await waitFor(attempt * 120);
      }
    }
  }

  async function scoreLead(seedLead: LeadDoc): Promise<boolean> {
    const cluster = resolveIdentityCluster(seedLead, dataset.leads);
    const canonical = chooseCanonicalLead(cluster);
    const aggregated = aggregateMergedTranscript(cluster, dataset);
    if (!aggregated) {
      return false;
    }

    const mergedTranscript = aggregated.mergedTranscript;

    if (canonical.aiScoring && (canonical.aiTranscript || "").trim() === mergedTranscript.trim()) {
      const reusePatch: Partial<LeadDoc> = {
        aiScoring: canonical.aiScoring,
        aiScoredAt: canonical.aiScoredAt ?? canonical.updatedAt,
        aiTranscript: mergedTranscript,
        qualityScore: canonical.qualityScore,
      };
      for (const lead of cluster) {
        await updateLeadWithRetry(lead._id, reusePatch);
      }
      return true;
    }

    const response = await fetch("/lead-intelligence/score", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ transcript: mergedTranscript }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(parseAiErrorMessage(body, response.status));
    }

    const data = (await response.json()) as LeadAiScoring & { score: number };
    const qualityScore: LeadDoc["qualityScore"] = data.score > 80 ? "high" : data.score >= 60 ? "medium" : "low";
    const now = new Date().toISOString();
    const aiScoring: LeadAiScoring = {
      score: data.score,
      category: data.category,
      capital_detected: data.capital_detected,
      primary_trigger: data.primary_trigger,
      intent_level: data.intent_level,
      emotional_drivers: data.emotional_drivers,
      recommended_products: data.recommended_products,
      next_best_action: data.next_best_action,
      reason: data.reason,
    };

    const patch: Partial<LeadDoc> = {
      aiScoring,
      aiScoredAt: now,
      aiTranscript: mergedTranscript,
      qualityScore,
    };

    for (const lead of cluster) {
      await updateLeadWithRetry(lead._id, patch);
    }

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
      const processedLeadIds = new Set<string>();
      for (const lead of leadsToScore) {
        if (processedLeadIds.has(lead._id)) continue;
        const cluster = resolveIdentityCluster(lead, dataset.leads);
        for (const member of cluster) processedLeadIds.add(member._id);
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
      const cluster = resolveIdentityCluster(lead, dataset.leads);
      const aggregated = aggregateMergedTranscript(cluster, dataset);
      const latestAiEvent = (dataset.eventsByLead[lead._id] ?? [])
        .filter((event) => event.payload && typeof event.payload === "object" && "aiScoring" in event.payload)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      const eventAiScoring = latestAiEvent?.payload?.aiScoring as LeadAiScoring | undefined;
      const aiScoring = lead.aiScoring ?? eventAiScoring ?? null;
      const transcriptText =
        aggregated?.mergedTranscript ??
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
          <h3>Leads</h3>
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
                <TranscriptDisplay transcriptText={selected.transcriptText} />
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

function TranscriptDisplay({ transcriptText }: { transcriptText: string }) {
  const entries = parseTranscriptEntries(transcriptText);

  if (!entries.length) {
    return <p>{transcriptText}</p>;
  }

  return (
    <div className="transcript-entries">
      {entries.map((entry, index) => (
        <article className="transcript-entry" key={`${entry.createdAt}-${entry.leadId}-${index}`}>
          <div className="transcript-entry-head">
            <span className="chip">{sourceLabel(entry.sourceType)}</span>
            <span className="muted">{new Date(entry.createdAt).toLocaleString()}</span>
          </div>
          <p className="transcript-entry-text">{entry.text}</p>
        </article>
      ))}
    </div>
  );
}
