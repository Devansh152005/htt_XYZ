import Fuse from "fuse.js";
import PouchDB from "pouchdb-browser";
import { ulid } from "ulid";
import {
  getNextBestAction,
  normalizeEmail,
  normalizePhone,
  scoreLeadQuality,
  validateFollowUpTaskInput,
  validateLeadInput,
  validateLeadPatch,
  validateTaskCompletionInput,
  validateTextNote,
  type DuplicateCandidate,
  type EventDoc,
  type LeadDoc,
  type LeadInput,
  type NoteDoc,
  type SyncResult,
  type SyncStatus,
  type TaskDoc,
} from "@finideas/shared";
import { mergeLeadPair } from "./merge";

type AnyDoc = LeadDoc | NoteDoc | TaskDoc | EventDoc;

type NoteProcessingPatch = Partial<
  Pick<
    NoteDoc,
    | "transcriptStatus"
    | "transcriptText"
    | "transcriptUpdatedAt"
    | "transcriptError"
    | "ocrStatus"
    | "ocrText"
    | "ocrExtracted"
    | "ocrUpdatedAt"
    | "ocrError"
  >
>;

export interface CoreConfig {
  localDbName?: string;
  remoteDbUrl?: string;
  remoteUsername?: string;
  remotePassword?: string;
  deviceId: string;
}

export class CoreAPI {
  private db: PouchDB.Database<AnyDoc>;
  private remote?: PouchDB.Database<AnyDoc>;
  private syncStatus: SyncStatus = { state: "idle", pending: 0 };

  constructor(private config: CoreConfig) {
    this.db = new PouchDB<AnyDoc>(config.localDbName ?? "finideas-local");
    if (config.remoteDbUrl) {
      this.remote = new PouchDB<AnyDoc>(config.remoteDbUrl, {
        auth:
          config.remoteUsername && config.remotePassword
            ? { username: config.remoteUsername, password: config.remotePassword }
            : undefined,
      });
    }
  }

  private now(): string {
    return new Date().toISOString();
  }

  private triggerOnlineSync(): void {
    if (!this.remote) return;
    if (this.syncStatus.state === "syncing") return;
    const isOnline = typeof navigator === "undefined" ? true : navigator.onLine;
    if (!isOnline) return;
    void this.syncNow();
  }

  private async allDocsByPrefix(prefix: string): Promise<AnyDoc[]> {
    const rows = await this.db.allDocs<AnyDoc>({
      include_docs: true,
      startkey: `${prefix}:`,
      endkey: `${prefix}:\ufff0`,
    });
    return rows.rows
      .map((row: { doc?: AnyDoc }) => row.doc)
      .filter((doc: AnyDoc | undefined): doc is AnyDoc => !!doc);
  }

  private async addEvent(
    leadId: string,
    actor: string,
    eventType: EventDoc["eventType"],
    payload: Record<string, unknown>,
  ): Promise<void> {
    const now = this.now();
    const event: EventDoc = {
      _id: `event:${ulid()}`,
      type: "event",
      leadId,
      eventType,
      actor,
      payload,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.put(event);
  }

  private getAutoFollowUpDueAt(qualityScore: LeadDoc["qualityScore"]): string {
    const hours = qualityScore === "high" ? 24 : qualityScore === "medium" ? 48 : 72;
    return new Date(Date.now() + hours * 3600 * 1000).toISOString();
  }

  private async hasOpenTaskForLead(leadId: string): Promise<boolean> {
    const tasks = await this.listTasks("open");
    return tasks.some((task) => task.leadId === leadId);
  }

  async createLead(input: LeadInput, actor: string): Promise<LeadDoc> {
    const validatedInput = validateLeadInput(input);
    const now = this.now();
    const { normalizedPhone, phoneLast10 } = normalizePhone(validatedInput.phone);
    const lead: LeadDoc = {
      _id: `lead:${ulid()}`,
      type: "lead",
      name: validatedInput.name,
      company: validatedInput.company,
      role: validatedInput.role,
      phone: validatedInput.phone,
      email: validatedInput.email,
      city: validatedInput.city,
      tags: validatedInput.tags,
      source: validatedInput.source,
      eventName: validatedInput.eventName,
      capturedAt: now,
      capturedBy: validatedInput.capturedBy,
      stage: "captured",
      qualityScore: scoreLeadQuality(validatedInput),
      needsReview: false,
      duplicateCandidateIds: [],
      dismissedCandidateIds: [],
      createdAt: now,
      updatedAt: now,
      updatedBy: actor,
      deviceId: this.config.deviceId,
      normalizedEmail: normalizeEmail(validatedInput.email),
      normalizedPhone,
      phoneLast10,
      fieldUpdatedAt: {
        name: now,
        company: now,
        role: now,
        phone: now,
        email: now,
        city: now,
      },
    };

    await this.db.put(lead);
    this.syncStatus.pending += 1;
    await this.addEvent(lead._id, actor, "lead_created", { leadId: lead._id });
    if (!(await this.hasOpenTaskForLead(lead._id))) {
      const suggestion = getNextBestAction(lead);
      await this.createFollowUpTask(lead._id, suggestion.title, this.getAutoFollowUpDueAt(lead.qualityScore));
    }
    await this.evaluateDuplicates(lead, actor);
    this.triggerOnlineSync();
    return lead;
  }

  async updateLead(leadId: string, patch: Partial<LeadDoc>, actor: string): Promise<LeadDoc> {
    const existing = await this.db.get(leadId);
    if (existing.type !== "lead") throw new Error("Lead not found");
    const validatedPatch = validateLeadPatch(patch);
    const now = this.now();
    const next = { ...existing, ...validatedPatch, updatedAt: now, updatedBy: actor } as LeadDoc;

    if (validatedPatch.email !== undefined) {
      next.normalizedEmail = normalizeEmail(validatedPatch.email);
      next.fieldUpdatedAt.email = now;
    }
    if (validatedPatch.phone !== undefined) {
      const normalized = normalizePhone(validatedPatch.phone);
      next.normalizedPhone = normalized.normalizedPhone;
      next.phoneLast10 = normalized.phoneLast10;
      next.fieldUpdatedAt.phone = now;
    }

    next.qualityScore = scoreLeadQuality(next);
    await this.db.put(next);
    this.syncStatus.pending += 1;
    await this.addEvent(leadId, actor, "lead_updated", { patch: Object.keys(validatedPatch) });
    await this.evaluateDuplicates(next, actor);
    this.triggerOnlineSync();
    return next;
  }

  async getLead(leadId: string): Promise<LeadDoc | null> {
    try {
      const doc = await this.db.get(leadId);
      return doc.type === "lead" ? doc : null;
    } catch {
      return null;
    }
  }

  async listLeads(): Promise<LeadDoc[]> {
    const docs = await this.allDocsByPrefix("lead");
    return docs
      .filter((doc: AnyDoc | undefined): doc is LeadDoc => !!doc && doc.type === "lead" && !doc.mergedIntoId)
      .sort((a: LeadDoc, b: LeadDoc) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async searchLeads(query: string): Promise<LeadDoc[]> {
    const leads = await this.listLeads();
    if (!query.trim()) return leads;
    const fuse = new Fuse(leads, {
      keys: ["name", "email", "phone", "company"],
      threshold: 0.35,
    });
    return fuse.search(query).map((result) => result.item);
  }

  async listOpenTasks(): Promise<TaskDoc[]> {
    return this.listTasks("open");
  }

  async listTasks(status?: TaskDoc["status"]): Promise<TaskDoc[]> {
    const docs = await this.allDocsByPrefix("task");
    return docs
      .filter(
        (doc: AnyDoc | undefined): doc is TaskDoc =>
          !!doc && doc.type === "task" && (status ? doc.status === status : true),
      )
      .sort((a: TaskDoc, b: TaskDoc) => a.dueAt.localeCompare(b.dueAt));
  }

  async createFollowUpTask(
    leadId: string,
    title?: string,
    dueAtOverride?: string,
    meetingLink?: string,
  ): Promise<TaskDoc> {
    const lead = await this.getLead(leadId);
    if (!lead) throw new Error("Lead not found");

    if (await this.hasOpenTaskForLead(leadId)) {
      const existing = (await this.listTasks("open")).find((task) => task.leadId === leadId);
      if (existing) return existing;
    }

    const suggestion = getNextBestAction(lead);
    const now = this.now();
    const validatedTaskInput = validateFollowUpTaskInput({
      title,
      dueAt: dueAtOverride,
      meetingLink,
    });
    const dueAt = validatedTaskInput.dueAt || new Date(Date.now() + suggestion.dueInHours * 3600 * 1000).toISOString();
    const task: TaskDoc = {
      _id: `task:${ulid()}`,
      type: "task",
      leadId,
      title: validatedTaskInput.title || suggestion.title,
      dueAt,
      meetingLink: validatedTaskInput.meetingLink,
      status: "open",
      createdAt: now,
      updatedAt: now,
    };
    await this.db.put(task);
    this.syncStatus.pending += 1;
    await this.addEvent(leadId, "system", "task_created", { taskId: task._id, title: task.title });
    this.triggerOnlineSync();
    return task;
  }

  async completeTask(taskId: string, outcome: TaskDoc["outcome"], nextAction?: string): Promise<TaskDoc> {
    const existing = await this.db.get(taskId);
    if (existing.type !== "task") throw new Error("Task not found");
    const now = this.now();
    const updated: TaskDoc = {
      ...existing,
      status: "done",
      outcome,
      nextAction: validateTaskCompletionInput(nextAction),
      updatedAt: now,
    };
    await this.db.put(updated);
    this.syncStatus.pending += 1;
    await this.addEvent(updated.leadId, "system", "task_completed", {
      taskId: taskId,
      outcome,
      nextAction,
    });

    const lead = await this.getLead(updated.leadId);
    if (lead) {
      let stage = lead.stage;
      if (outcome === "meeting_set") stage = "meeting_scheduled";
      if (outcome === "meeting_done") stage = "meeting_done";
      if (outcome === "converted") stage = "closed_won";
      if (outcome === "not_interested") stage = "closed_lost";
      if (stage !== lead.stage) {
        await this.updateLead(lead._id, { stage }, "system");
      }
    }

    this.triggerOnlineSync();

    return updated;
  }

  async listNotes(leadId: string): Promise<NoteDoc[]> {
    const docs = await this.allDocsByPrefix("note");
    return docs
      .filter((doc: AnyDoc | undefined): doc is NoteDoc => !!doc && doc.type === "note" && doc.leadId === leadId)
      .sort((a: NoteDoc, b: NoteDoc) => a.createdAt.localeCompare(b.createdAt));
  }

  async addTextNote(leadId: string, text: string, actor: string): Promise<NoteDoc> {
    const now = this.now();
    const validatedText = validateTextNote(text);
    const note: NoteDoc = {
      _id: `note:${ulid()}`,
      type: "note",
      leadId,
      kind: "text",
      text: validatedText,
      createdBy: actor,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.put(note);
    this.syncStatus.pending += 1;
    await this.addEvent(leadId, actor, "note_added", { noteId: note._id, kind: "text" });
    this.triggerOnlineSync();
    return note;
  }

  async addAudioNote(
    leadId: string,
    actor: string,
    audioBlob: Blob,
    durationMs?: number,
  ): Promise<NoteDoc> {
    const now = this.now();
    const note: NoteDoc = {
      _id: `note:${ulid()}`,
      type: "note",
      leadId,
      kind: "audio",
      createdBy: actor,
      durationMs,
      transcriptStatus: "pending",
      createdAt: now,
      updatedAt: now,
    };
    await this.db.put(note);
    const saved = await this.db.get(note._id);
    await this.db.putAttachment(note._id, "audio", saved._rev!, audioBlob, audioBlob.type || "audio/webm");
    this.syncStatus.pending += 1;
    await this.addEvent(leadId, actor, "note_added", { noteId: note._id, kind: "audio" });
    this.triggerOnlineSync();
    return note;
  }

  async addImageNote(leadId: string, actor: string, imageBlob: Blob, mimeType?: string): Promise<NoteDoc> {
    const now = this.now();
    const note: NoteDoc = {
      _id: `note:${ulid()}`,
      type: "note",
      leadId,
      kind: "image",
      createdBy: actor,
      ocrStatus: "pending",
      createdAt: now,
      updatedAt: now,
    };

    await this.db.put(note);
    const saved = await this.db.get(note._id);
    await this.db.putAttachment(
      note._id,
      "image",
      saved._rev!,
      imageBlob,
      mimeType || imageBlob.type || "image/jpeg",
    );
    this.syncStatus.pending += 1;
    await this.addEvent(leadId, actor, "note_added", { noteId: note._id, kind: "image" });
    this.triggerOnlineSync();
    return note;
  }

  async getAudioBlob(noteId: string): Promise<Blob | null> {
    try {
      const attachment = await this.db.getAttachment(noteId, "audio");
      if (attachment instanceof Blob) {
        return attachment;
      }
      return new Blob([attachment as unknown as ArrayBuffer], { type: "audio/webm" });
    } catch {
      return null;
    }
  }

  async getImageBlob(noteId: string): Promise<Blob | null> {
    try {
      const attachment = await this.db.getAttachment(noteId, "image");
      if (attachment instanceof Blob) {
        return attachment;
      }
      return new Blob([attachment as unknown as ArrayBuffer], { type: "image/jpeg" });
    } catch {
      return null;
    }
  }

  private async updateNoteProcessing(noteId: string, patch: NoteProcessingPatch): Promise<NoteDoc> {
    const existing = await this.db.get(noteId);
    if (existing.type !== "note") throw new Error("Note not found");

    const now = this.now();
    const nextPatch: NoteProcessingPatch = { ...patch };

    if (
      patch.transcriptStatus !== undefined ||
      patch.transcriptText !== undefined ||
      patch.transcriptError !== undefined
    ) {
      nextPatch.transcriptUpdatedAt = now;
    }
    if (patch.ocrStatus !== undefined || patch.ocrText !== undefined || patch.ocrExtracted !== undefined || patch.ocrError !== undefined) {
      nextPatch.ocrUpdatedAt = now;
    }

    const updated: NoteDoc = {
      ...existing,
      ...nextPatch,
      updatedAt: now,
    };

    await this.db.put(updated);
    this.syncStatus.pending += 1;
    return updated;
  }

  async retryTranscript(noteId: string): Promise<NoteDoc> {
    return this.updateNoteProcessing(noteId, {
      transcriptStatus: "pending",
      transcriptText: undefined,
      transcriptError: undefined,
    });
  }

  async setTranscriptDone(noteId: string, transcriptText: string): Promise<NoteDoc> {
    return this.updateNoteProcessing(noteId, {
      transcriptStatus: "done",
      transcriptText,
      transcriptError: undefined,
    });
  }

  async setTranscriptError(noteId: string, transcriptError: string): Promise<NoteDoc> {
    return this.updateNoteProcessing(noteId, {
      transcriptStatus: "error",
      transcriptError,
    });
  }

  async retryOcr(noteId: string): Promise<NoteDoc> {
    return this.updateNoteProcessing(noteId, {
      ocrStatus: "pending",
      ocrText: undefined,
      ocrExtracted: undefined,
      ocrError: undefined,
    });
  }

  async setOcrDone(noteId: string, ocrText: string, ocrExtracted?: NoteDoc["ocrExtracted"]): Promise<NoteDoc> {
    return this.updateNoteProcessing(noteId, {
      ocrStatus: "done",
      ocrText,
      ocrExtracted,
      ocrError: undefined,
    });
  }

  async setOcrError(noteId: string, ocrError: string): Promise<NoteDoc> {
    return this.updateNoteProcessing(noteId, {
      ocrStatus: "error",
      ocrError,
    });
  }

  async listEvents(leadId: string): Promise<EventDoc[]> {
    const docs = await this.allDocsByPrefix("event");
    return docs
      .filter((doc: AnyDoc | undefined): doc is EventDoc => !!doc && doc.type === "event" && doc.leadId === leadId)
      .sort((a: EventDoc, b: EventDoc) => a.createdAt.localeCompare(b.createdAt));
  }

  async getDuplicateCandidates(leadId?: string): Promise<DuplicateCandidate[]> {
    const leads = await this.listLeads();
    const source = leadId ? leads.filter((lead) => lead._id === leadId) : leads.filter((lead) => lead.needsReview);
    return source.map((lead) => ({ leadId: lead._id, candidates: lead.duplicateCandidateIds }));
  }

  async dismissDuplicate(leadId: string, candidateId: string, actor: string): Promise<LeadDoc> {
    const lead = await this.db.get(leadId);
    if (lead.type !== "lead") throw new Error("Lead not found");
    const remaining = lead.duplicateCandidateIds.filter((id) => id !== candidateId);
    const dismissed = new Set(lead.dismissedCandidateIds ?? []);
    dismissed.add(candidateId);
    const updated: LeadDoc = {
      ...lead,
      duplicateCandidateIds: remaining,
      needsReview: remaining.length > 0,
      dismissedCandidateIds: [...dismissed],
      updatedAt: this.now(),
      updatedBy: actor,
    };
    await this.db.put(updated);
    this.syncStatus.pending += 1;
    await this.addEvent(leadId, actor, "duplicate_dismissed", { candidateId });
    return updated;
  }

  async forceMerge(leadId: string, candidateId: string, actor: string): Promise<LeadDoc | null> {
    const first = await this.getLead(leadId);
    const second = await this.getLead(candidateId);
    if (!first || !second) return null;
    await this.autoMerge(first, second, actor);
    return this.getLead(leadId);
  }

  async getPipelineMetrics(): Promise<{
    total: number;
    qualified: number;
    meetingScheduled: number;
    meetingDone: number;
    won: number;
    lost: number;
    openTasks: number;
    needsReview: number;
  }> {
    const leads = await this.listLeads();
    const tasks = await this.listOpenTasks();
    return {
      total: leads.length,
      qualified: leads.filter((lead) => lead.stage === "qualified").length,
      meetingScheduled: leads.filter((lead) => lead.stage === "meeting_scheduled").length,
      meetingDone: leads.filter((lead) => lead.stage === "meeting_done").length,
      won: leads.filter((lead) => lead.stage === "closed_won").length,
      lost: leads.filter((lead) => lead.stage === "closed_lost").length,
      openTasks: tasks.length,
      needsReview: leads.filter((lead) => lead.needsReview).length,
    };
  }

  async exportLeadsCsv(): Promise<string> {
    const leads = await this.listLeads();
    const headers = [
      "id",
      "name",
      "company",
      "role",
      "phone",
      "email",
      "city",
      "source",
      "eventName",
      "stage",
      "qualityScore",
      "needsReview",
      "capturedBy",
      "capturedAt",
      "updatedAt",
    ];
    const encode = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const rows = leads.map((lead) =>
      [
        lead._id,
        lead.name,
        lead.company,
        lead.role,
        lead.phone,
        lead.email,
        lead.city,
        lead.source,
        lead.eventName,
        lead.stage,
        lead.qualityScore,
        String(lead.needsReview),
        lead.capturedBy,
        lead.capturedAt,
        lead.updatedAt,
      ]
        .map((item) => encode(item ?? ""))
        .join(","),
    );
    return [headers.join(","), ...rows].join("\n");
  }

  async seedDemoData(actor: string, eventName = "FinIdeas Expo 2026"): Promise<{ leads: number; tasks: number }> {
    const baseLeads: LeadInput[] = [
      {
        name: "Riya Sharma",
        company: "Apex Metals",
        role: "CFO",
        phone: "+91 9876543210",
        email: "riya@apexmetals.com",
        city: "Mumbai",
        tags: ["retirement", "tax"],
        source: "stall",
        eventName,
        capturedBy: actor,
      },
      {
        name: "R. Sharma",
        company: "Apex Metals Ltd",
        role: "Finance Head",
        phone: "+91 98765 43210",
        email: "riya@apexmetals.com",
        city: "Mumbai",
        tags: ["wealth"],
        source: "field",
        eventName,
        capturedBy: actor,
      },
      {
        name: "Arjun Mehta",
        company: "BlueOrbit Labs",
        role: "Founder",
        phone: "+91 9988776655",
        email: "arjun@blueorbit.ai",
        city: "Bengaluru",
        tags: ["portfolio", "sip"],
        source: "stall",
        eventName,
        capturedBy: actor,
      },
      {
        name: "Neha Kapoor",
        company: "Nexa Realty",
        role: "Director",
        phone: "+91 9123456780",
        email: "neha@nexarealty.com",
        city: "Delhi",
        tags: ["tax"],
        source: "field",
        eventName,
        capturedBy: actor,
      },
    ];

    const createdLeads: LeadDoc[] = [];
    for (const leadInput of baseLeads) {
      const created = await this.createLead(leadInput, actor);
      createdLeads.push(created);
    }

    if (createdLeads[0]) {
      await this.addTextNote(createdLeads[0]._id, "Interested in retirement optimization and tax harvesting.", actor);
    }

    return {
      leads: createdLeads.length,
      tasks: createdLeads.length,
    };
  }

  private chooseCanonical(a: LeadDoc, b: LeadDoc): { canonical: LeadDoc; duplicate: LeadDoc } {
    const aTime = new Date(a.updatedAt).getTime();
    const bTime = new Date(b.updatedAt).getTime();
    if (aTime > bTime) return { canonical: a, duplicate: b };
    if (bTime > aTime) return { canonical: b, duplicate: a };
    return a._id < b._id ? { canonical: a, duplicate: b } : { canonical: b, duplicate: a };
  }

  private async evaluateDuplicates(lead: LeadDoc, actor: string): Promise<void> {
    const all = await this.listLeads();

    const exactCandidateIds = all
      .filter(
        (candidate) =>
          candidate._id !== lead._id &&
          ((!!lead.normalizedEmail && candidate.normalizedEmail === lead.normalizedEmail) ||
            (!!lead.normalizedPhone && candidate.normalizedPhone === lead.normalizedPhone)),
      )
      .map((candidate) => candidate._id);

    if (exactCandidateIds.length > 0) {
      const current = await this.db.get(lead._id);
      if (current.type !== "lead") return;
      current.needsReview = true;
      current.duplicateCandidateIds = [...new Set([...(current.duplicateCandidateIds ?? []), ...exactCandidateIds])];
      current.updatedAt = this.now();
      await this.db.put(current);
      this.syncStatus.pending += 1;
      return;
    }

    const recentWindowMs = 7 * 24 * 60 * 60 * 1000;
    const leadTime = new Date(lead.capturedAt).getTime();
    const candidates = all.filter((candidate) => {
      if (candidate._id === lead._id) return false;
      if (candidate.eventName !== lead.eventName) return false;
      const candidateTime = new Date(candidate.capturedAt).getTime();
      return Math.abs(leadTime - candidateTime) <= recentWindowMs;
    });

    const fuse = new Fuse(candidates, {
      keys: ["name", "company"],
      threshold: 0.28,
    });
    const dismissed = new Set(lead.dismissedCandidateIds ?? []);
    const likely = fuse
      .search(`${lead.name} ${lead.company}`)
      .map((item) => item.item._id)
      .filter((id) => !dismissed.has(id));

    if (likely.length > 0) {
      const current = await this.db.get(lead._id);
      if (current.type !== "lead") return;
      current.needsReview = true;
      current.duplicateCandidateIds = likely;
      current.updatedAt = this.now();
      await this.db.put(current);
      this.syncStatus.pending += 1;
    }
  }

  private async autoMerge(first: LeadDoc, second: LeadDoc, actor: string): Promise<void> {
    const { canonical, duplicate } = this.chooseCanonical(first, second);
    const merged = mergeLeadPair(canonical, duplicate);
    merged.updatedAt = this.now();
    merged.updatedBy = actor;
    const currentCanonical = await this.db.get(canonical._id);
    if (currentCanonical.type !== "lead") return;

    const updatedCanonical: LeadDoc = {
      ...merged,
      _rev: currentCanonical._rev,
    };
    await this.db.put(updatedCanonical);

    const currentDuplicate = await this.db.get(duplicate._id);
    if (currentDuplicate.type === "lead") {
      const duplicateUpdate: LeadDoc = {
        ...currentDuplicate,
        mergedIntoId: canonical._id,
        needsReview: false,
        duplicateCandidateIds: [],
        updatedAt: this.now(),
        updatedBy: actor,
      };
      await this.db.put(duplicateUpdate);
    }

    this.syncStatus.pending += 2;
    await this.addEvent(canonical._id, actor, "lead_merged", {
      fromLeadId: duplicate._id,
      intoLeadId: canonical._id,
    });
  }

  private getExactIdentity(lead: LeadDoc): { normalizedEmail: string; normalizedPhone: string } {
    const normalizedEmail = lead.normalizedEmail || normalizeEmail(lead.email || "");
    const normalizedPhone = lead.normalizedPhone || normalizePhone(lead.phone || "").normalizedPhone;
    return { normalizedEmail, normalizedPhone };
  }

  private isExactDuplicatePair(first: LeadDoc, second: LeadDoc): boolean {
    const firstIdentity = this.getExactIdentity(first);
    const secondIdentity = this.getExactIdentity(second);
    const sameEmail = !!firstIdentity.normalizedEmail && firstIdentity.normalizedEmail === secondIdentity.normalizedEmail;
    const samePhone = !!firstIdentity.normalizedPhone && firstIdentity.normalizedPhone === secondIdentity.normalizedPhone;
    return sameEmail || samePhone;
  }

  private async reconcileExactDuplicates(actor: string): Promise<number> {
    let mergedCount = 0;

    while (true) {
      const leads = await this.listLeads();
      let pair: [LeadDoc, LeadDoc] | null = null;

      for (let i = 0; i < leads.length; i += 1) {
        for (let j = i + 1; j < leads.length; j += 1) {
          if (this.isExactDuplicatePair(leads[i], leads[j])) {
            pair = [leads[i], leads[j]];
            break;
          }
        }
        if (pair) break;
      }

      if (!pair) break;
      await this.autoMerge(pair[0], pair[1], actor);
      mergedCount += 1;
    }

    return mergedCount;
  }

  private async resolveConflicts(): Promise<number> {
    const rows = await this.db.allDocs<AnyDoc>({ include_docs: true, conflicts: true } as PouchDB.Core.AllDocsOptions);
    let resolvedCount = 0;

    for (const row of rows.rows) {
      const doc = row.doc as (AnyDoc & { _conflicts?: string[] }) | undefined;
      if (!doc || !doc._conflicts || doc.type !== "lead") continue;

      let merged = doc as LeadDoc;
      for (const conflictRev of doc._conflicts) {
        const conflictDoc = await this.db.get(doc._id, { rev: conflictRev });
        if (conflictDoc.type !== "lead") continue;
        merged = mergeLeadPair(merged, conflictDoc as LeadDoc);
        await this.db.remove(doc._id, conflictRev);
      }

      const latest = await this.db.get(doc._id);
      if (latest.type === "lead") {
        merged._rev = latest._rev;
        merged.updatedAt = this.now();
        await this.db.put(merged);
        resolvedCount += 1;
        await this.addEvent(merged._id, "system", "conflict_resolved", {
          strategy: "field_updatedAt_then_non_empty",
        });
      }
    }

    return resolvedCount;
  }

  async syncNow(): Promise<SyncResult> {
    if (!this.remote) {
      return { ok: false, pushed: 0, pulled: 0, error: "Remote database not configured" };
    }

    this.syncStatus.state = "syncing";
    this.syncStatus.lastAttemptedAt = this.now();
    try {
      let result = await this.db.sync(this.remote, { retry: true });
      const conflictCount = await this.resolveConflicts();
      const autoMergedCount = await this.reconcileExactDuplicates("system");

      if (autoMergedCount > 0) {
        result = await this.db.sync(this.remote, { retry: true });
      }

      this.syncStatus = {
        state: "idle",
        pending: 0,
        lastSuccessAt: this.now(),
        lastAttemptedAt: this.syncStatus.lastAttemptedAt,
        lastConflictResolvedCount: conflictCount + autoMergedCount,
      };
      await this.addEvent("lead:system", "system", "sync", {
        pushed: result.push?.docs_written ?? 0,
        pulled: result.pull?.docs_read ?? 0,
        autoMergedExactDuplicates: autoMergedCount,
      });
      return {
        ok: true,
        pushed: result.push?.docs_written ?? 0,
        pulled: result.pull?.docs_read ?? 0,
      };
    } catch (error) {
      this.syncStatus = {
        ...this.syncStatus,
        state: "error",
        lastError: error instanceof Error ? error.message : "Unknown sync error",
      };
      return {
        ok: false,
        pushed: 0,
        pulled: 0,
        error: this.syncStatus.lastError,
      };
    }
  }

  async pullFromRemote(): Promise<SyncResult> {
    if (!this.remote) {
      return { ok: false, pushed: 0, pulled: 0, error: "Remote database not configured" };
    }

    this.syncStatus.state = "syncing";
    this.syncStatus.lastAttemptedAt = this.now();
    try {
      const result = await this.db.replicate.from(this.remote, { retry: false });
      this.syncStatus = {
        state: "idle",
        pending: 0,
        lastSuccessAt: this.now(),
        lastAttemptedAt: this.syncStatus.lastAttemptedAt,
      };
      return {
        ok: true,
        pushed: 0,
        pulled: result.docs_read ?? 0,
      };
    } catch (error) {
      this.syncStatus = {
        ...this.syncStatus,
        state: "error",
        lastError: error instanceof Error ? error.message : "Unknown sync error",
      };
      return {
        ok: false,
        pushed: 0,
        pulled: 0,
        error: this.syncStatus.lastError,
      };
    }
  }

  getSyncStatus(): SyncStatus {
    return { ...this.syncStatus };
  }
}

export * from "@finideas/shared";
export { mergeLeadPair } from "./merge";
