import { useMemo, useState } from "react";
import { BarChart3, Flame, Thermometer, Wallet, Mic, FileText, TrendingUp, Inbox } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { EventDoc, LeadDoc, NoteDoc } from "@finideas/core";
import type { AdminDataset } from "../lib/analytics";

type TimelineEntry = {
  id: string;
  date: string;
  title: string;
  detail?: string;
  icon: "created" | "audio" | "transcript" | "score";
};

const SCORE_BY_QUALITY: Record<LeadDoc["qualityScore"], number> = {
  high: 85,
  medium: 70,
  low: 45,
};

export function SmartDashboard({ dataset }: { dataset: AdminDataset }) {
  const [selectedLeadId, setSelectedLeadId] = useState<string>(dataset.leads[0]?._id ?? "");

  const leads = dataset.leads;
  const selectedLead = useMemo(
    () => leads.find((lead) => lead._id === selectedLeadId) ?? leads[0] ?? null,
    [leads, selectedLeadId],
  );

  const totalLeads = leads.length;
  const hotLeads = leads.filter((lead) => SCORE_BY_QUALITY[lead.qualityScore] > 80).length;
  const warmLeads = leads.filter((lead) => {
    const score = SCORE_BY_QUALITY[lead.qualityScore];
    return score >= 60 && score <= 79;
  }).length;

  const funnelData = useMemo(() => {
    const stageCount = {
      New: 0,
      Contacted: 0,
      Proposal: 0,
      Closed: 0,
    };

    for (const lead of leads) {
      if (lead.stage === "captured") stageCount.New += 1;
      if (lead.stage === "qualified") stageCount.Contacted += 1;
      if (lead.stage === "meeting_scheduled" || lead.stage === "meeting_done") stageCount.Proposal += 1;
      if (lead.stage === "closed_won" || lead.stage === "closed_lost") stageCount.Closed += 1;
    }

    return [
      { stage: "New", value: stageCount.New },
      { stage: "Contacted", value: stageCount.Contacted },
      { stage: "Proposal", value: stageCount.Proposal },
      { stage: "Closed", value: stageCount.Closed },
    ];
  }, [leads]);

  const temperatureData = useMemo(() => {
    let hot = 0;
    let warm = 0;
    let cold = 0;

    for (const lead of leads) {
      const score = SCORE_BY_QUALITY[lead.qualityScore];
      if (score > 80) hot += 1;
      else if (score >= 60) warm += 1;
      else cold += 1;
    }

    return [
      { name: "Hot", value: hot, color: "#fb7185" },
      { name: "Warm", value: warm, color: "#f59e0b" },
      { name: "Cold", value: cold, color: "#22d3ee" },
    ];
  }, [leads]);

  const timeline = useMemo(() => {
    if (!selectedLead) return [];
    return buildTimeline(
      selectedLead,
      dataset.notesByLead[selectedLead._id] ?? [],
      dataset.eventsByLead[selectedLead._id] ?? [],
    );
  }, [selectedLead, dataset.notesByLead, dataset.eventsByLead]);

  return (
    <section className="relative min-h-[calc(100vh-200px)] overflow-hidden rounded-3xl border border-slate-700/70 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-800 p-4 text-slate-100 shadow-[0_18px_60px_rgba(2,6,23,0.55)] md:p-6">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_0%,rgba(56,189,248,0.12),transparent_38%)]" />
      <div className="grid gap-4 md:grid-cols-3">
        <KpiCard title="Total Leads" value={totalLeads} icon={<Wallet size={18} />} tone="slate" />
        <KpiCard title="Hot Leads" value={hotLeads} icon={<Flame size={18} />} tone="rose" />
        <KpiCard title="Warm Leads" value={warmLeads} icon={<Thermometer size={18} />} tone="amber" />
      </div>

      <div className="relative mt-5 grid gap-4 xl:grid-cols-[2fr_1fr]">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-700/70 bg-slate-900/50 p-4 backdrop-blur-lg">
            <div className="mb-3 flex items-center gap-2 text-sm text-slate-200">
              <BarChart3 size={16} />
              <h3 className="font-semibold">Funnel View</h3>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={funnelData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="stage" stroke="#cbd5e1" interval={0} tickMargin={8} />
                  <YAxis allowDecimals={false} stroke="#cbd5e1" />
                  <Tooltip cursor={{ fill: "rgba(51, 65, 85, 0.35)" }} />
                  <Bar dataKey="value" radius={[8, 8, 0, 0]} fill="#60a5fa" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-700/70 bg-slate-900/50 p-4 backdrop-blur-lg">
            <div className="mb-3 flex items-center gap-2 text-sm text-slate-200">
              <Thermometer size={16} />
              <h3 className="font-semibold">Lead Temperature</h3>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={temperatureData} dataKey="value" nameKey="name" innerRadius={60} outerRadius={88}>
                    {temperatureData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-300">
              {temperatureData.map((entry) => (
                <span className="inline-flex items-center gap-1" key={entry.name}>
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: entry.color }} />
                  {entry.name}: {entry.value}
                </span>
              ))}
            </div>
          </div>
        </div>

        <aside className="rounded-2xl border border-slate-700/70 bg-slate-900/55 p-4 backdrop-blur-lg">
          <h3 className="mb-2 text-sm font-semibold text-slate-100">Interaction History</h3>
          <select
            className="mb-3 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm"
            value={selectedLead?._id ?? ""}
            onChange={(event) => setSelectedLeadId(event.target.value)}
          >
            {leads.map((lead) => (
              <option key={lead._id} value={lead._id}>
                {lead.name || lead.company || lead._id}
              </option>
            ))}
          </select>

          {!selectedLead ? (
            <p className="text-sm text-slate-400">No lead selected.</p>
          ) : (
            <ol className="relative border-s border-slate-700 pl-4">
              {timeline.map((entry) => (
                <li key={entry.id} className="mb-5 ms-2">
                  <span className="absolute -start-2 flex h-4 w-4 items-center justify-center rounded-full bg-slate-800 ring-2 ring-slate-600">
                    <TimelineIcon type={entry.icon} />
                  </span>
                  <time className="mb-1 block text-xs text-slate-400">{new Date(entry.date).toLocaleString()}</time>
                  <h4 className="text-sm font-medium text-slate-100">{entry.title}</h4>
                  {entry.detail ? <p className="text-xs text-slate-300">{entry.detail}</p> : null}
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>
    </section>
  );
}

function KpiCard({
  title,
  value,
  icon,
  tone,
}: {
  title: string;
  value: number;
  icon: JSX.Element;
  tone: "slate" | "rose" | "amber";
}) {
  const toneMap: Record<typeof tone, string> = {
    slate: "from-slate-900/70 to-slate-800/70 border-slate-700/80",
    rose: "from-rose-900/50 to-slate-800/70 border-rose-700/60",
    amber: "from-amber-900/45 to-slate-800/70 border-amber-700/60",
  };

  return (
    <article className={`rounded-2xl border bg-gradient-to-br p-4 backdrop-blur-lg ${toneMap[tone]}`}>
      <div className="flex items-center justify-between text-slate-200">
        <p className="text-sm">{title}</p>
        {icon}
      </div>
      <p className="mt-2 text-3xl font-bold tracking-tight text-white">{value}</p>
    </article>
  );
}

function buildTimeline(lead: LeadDoc, notes: NoteDoc[], events: EventDoc[]): TimelineEntry[] {
  const audioNotes = notes.filter((note) => note.kind === "audio").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const transcriptNotes = audioNotes
    .filter((note) => note.transcriptStatus === "done" && note.transcriptUpdatedAt)
    .sort((a, b) => (a.transcriptUpdatedAt ?? "").localeCompare(b.transcriptUpdatedAt ?? ""));

  const entries: TimelineEntry[] = [
    {
      id: `${lead._id}-created`,
      date: lead.capturedAt,
      title: "Lead Created 📥",
      icon: "created",
    },
  ];

  if (audioNotes[0]) {
    entries.push({
      id: `${lead._id}-audio`,
      date: audioNotes[0].createdAt,
      title: "Audio Note Added 🎙️",
      icon: "audio",
    });
  }

  if (transcriptNotes[0]?.transcriptUpdatedAt) {
    entries.push({
      id: `${lead._id}-transcript`,
      date: transcriptNotes[0].transcriptUpdatedAt as string,
      title: "Transcript Generated 📝",
      icon: "transcript",
    });
  }

  const aiScoreEvents = events
    .filter((event) => event.eventType === "lead_updated")
    .filter((event) => event.payload?.reason === "ai_score_updated")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const event of aiScoreEvents) {
    const score = typeof event.payload?.score === "number" ? event.payload.score : null;
    const summary = typeof event.payload?.summary === "string" ? event.payload.summary : "AI scoring updated";
    const extractedKeywords = Array.isArray(event.payload?.extractedKeywords)
      ? event.payload.extractedKeywords.filter((item) => typeof item === "string")
      : [];
    const keywordText = extractedKeywords.length ? ` Keywords: ${extractedKeywords.join(", ")}.` : "";

    entries.push({
      id: event._id,
      date: event.createdAt,
      title: "AI Score Updated 📈",
      detail: `${score === null ? "" : `Score: ${score}. `}${summary}${keywordText}`.trim(),
      icon: "score",
    });
  }

  return entries.sort((a, b) => b.date.localeCompare(a.date));
}

function TimelineIcon({ type }: { type: TimelineEntry["icon"] }) {
  if (type === "created") return <Inbox size={10} className="text-cyan-400" />;
  if (type === "audio") return <Mic size={10} className="text-amber-300" />;
  if (type === "transcript") return <FileText size={10} className="text-violet-300" />;
  return <TrendingUp size={10} className="text-rose-300" />;
}
