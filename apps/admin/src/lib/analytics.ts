import type { EventDoc, LeadDoc, NoteDoc, TaskDoc } from "@finideas/core";

export interface AdminDataset {
  leads: LeadDoc[];
  tasks: TaskDoc[];
  notesByLead: Record<string, NoteDoc[]>;
  eventsByLead: Record<string, EventDoc[]>;
}

export interface RepPerformance {
  rep: string;
  leadsCreated: number;
  meetingsSet: number;
  wins: number;
  overdueOpenTasks: number;
  outcomes: Partial<Record<NonNullable<TaskDoc["outcome"]>, number>>;
}

export function buildRepPerformance(dataset: AdminDataset): RepPerformance[] {
  const leadsById = new Map(dataset.leads.map((lead) => [lead._id, lead]));
  const reps = new Map<string, RepPerformance>();

  function ensureRep(rep: string): RepPerformance {
    const current = reps.get(rep);
    if (current) return current;
    const created: RepPerformance = {
      rep,
      leadsCreated: 0,
      meetingsSet: 0,
      wins: 0,
      overdueOpenTasks: 0,
      outcomes: {},
    };
    reps.set(rep, created);
    return created;
  }

  for (const lead of dataset.leads) {
    const rep = ensureRep(lead.capturedBy || "unknown");
    rep.leadsCreated += 1;
    if (lead.stage === "closed_won") {
      rep.wins += 1;
    }
  }

  const now = Date.now();
  for (const task of dataset.tasks) {
    const lead = leadsById.get(task.leadId);
    const repName = lead?.capturedBy || "unknown";
    const rep = ensureRep(repName);

    if (task.status === "open" && new Date(task.dueAt).getTime() < now) {
      rep.overdueOpenTasks += 1;
    }

    if (task.outcome) {
      rep.outcomes[task.outcome] = (rep.outcomes[task.outcome] ?? 0) + 1;
      if (task.outcome === "meeting_set") {
        rep.meetingsSet += 1;
      }
    }
  }

  return [...reps.values()].sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.meetingsSet !== a.meetingsSet) return b.meetingsSet - a.meetingsSet;
    return b.leadsCreated - a.leadsCreated;
  });
}

export function getLeadDetailSummary(lead: LeadDoc, dataset: AdminDataset) {
  const notes = dataset.notesByLead[lead._id] ?? [];
  const events = dataset.eventsByLead[lead._id] ?? [];
  const counts = {
    text: notes.filter((note) => note.kind === "text").length,
    audio: notes.filter((note) => note.kind === "audio").length,
    image: notes.filter((note) => note.kind === "image").length,
  };

  const audioNotes = notes.filter((note) => note.kind === "audio");
  const imageNotes = notes.filter((note) => note.kind === "image");

  const transcriptDone = audioNotes.filter((note) => note.transcriptStatus === "done").length;
  const ocrDone = imageNotes.filter((note) => note.ocrStatus === "done").length;

  const timeline = [...notes, ...events]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 5);

  return {
    counts,
    transcriptRate: audioNotes.length ? Math.round((transcriptDone / audioNotes.length) * 100) : null,
    ocrRate: imageNotes.length ? Math.round((ocrDone / imageNotes.length) * 100) : null,
    timeline,
  };
}
