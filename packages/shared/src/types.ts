export type LeadSource = "stall" | "field";

export type LeadStage =
  | "captured"
  | "qualified"
  | "meeting_scheduled"
  | "meeting_done"
  | "closed_won"
  | "closed_lost";

export type QualityScore = "high" | "medium" | "low";

export type LeadHeatCategory = "Cold" | "Warm" | "Hot" | "Very Hot";
export type LeadIntentLevel = "Low" | "Medium" | "High";

export interface LeadAiScoring {
  score: number;
  category: LeadHeatCategory;
  capital_detected: string;
  primary_trigger: string;
  intent_level: LeadIntentLevel;
  emotional_drivers: string[];
  recommended_products: string[];
  next_best_action: string;
  reason: string;
}

export interface FieldUpdatedAt {
  [fieldName: string]: string;
}

export interface BaseDoc {
  _id: string;
  _rev?: string;
  type: "lead" | "note" | "task" | "event";
  createdAt: string;
  updatedAt: string;
}

export interface LeadDoc extends BaseDoc {
  type: "lead";
  name: string;
  company: string;
  role: string;
  phone: string;
  email: string;
  city: string;
  tags: string[];
  source: LeadSource;
  eventName: string;
  capturedAt: string;
  capturedBy: string;
  stage: LeadStage;
  qualityScore: QualityScore;
  needsReview: boolean;
  duplicateCandidateIds: string[];
  dismissedCandidateIds?: string[];
  mergedIntoId?: string;
  updatedBy: string;
  deviceId: string;
  normalizedEmail: string;
  normalizedPhone: string;
  phoneLast10: string;
  fieldUpdatedAt: FieldUpdatedAt;
  aiScoring?: LeadAiScoring;
  aiScoredAt?: string;
  aiTranscript?: string;
}

export type NoteKind = "text" | "audio" | "image";

export interface NoteDoc extends BaseDoc {
  type: "note";
  leadId: string;
  kind: NoteKind;
  text?: string;
  createdBy: string;
  durationMs?: number;

  transcriptStatus?: "none" | "pending" | "done" | "error";
  transcriptText?: string;
  transcriptUpdatedAt?: string;
  transcriptError?: string;

  ocrStatus?: "none" | "pending" | "done" | "error";
  ocrText?: string;
  ocrExtracted?: Partial<LeadInput>;
  ocrUpdatedAt?: string;
  ocrError?: string;
}

export type TaskStatus = "open" | "done";

export type TaskOutcome =
  | "no_answer"
  | "call_back"
  | "meeting_set"
  | "meeting_done"
  | "not_interested"
  | "converted";

export interface TaskDoc extends BaseDoc {
  type: "task";
  leadId: string;
  title: string;
  dueAt: string;
  meetingLink?: string;
  status: TaskStatus;
  outcome?: TaskOutcome;
  nextAction?: string;
}

export interface EventDoc extends BaseDoc {
  type: "event";
  leadId: string;
  eventType:
    | "lead_created"
    | "lead_updated"
    | "lead_merged"
    | "note_added"
    | "task_created"
    | "task_completed"
    | "duplicate_dismissed"
    | "sync"
    | "conflict_resolved";
  actor: string;
  payload: Record<string, unknown>;
}

export interface SyncStatus {
  state: "idle" | "syncing" | "error";
  lastSuccessAt?: string;
  lastAttemptedAt?: string;
  lastError?: string;
  lastConflictResolvedCount?: number;
  pending: number;
}

export interface SyncResult {
  ok: boolean;
  pushed: number;
  pulled: number;
  error?: string;
}

export interface DuplicateCandidate {
  leadId: string;
  candidates: string[];
}

export interface LeadInput {
  name: string;
  company: string;
  role: string;
  phone: string;
  email: string;
  city: string;
  tags: string[];
  source: LeadSource;
  eventName: string;
  capturedBy: string;
}

export interface LeadRepository {
  createLead(input: LeadInput, actor: string): Promise<LeadDoc>;
  updateLead(leadId: string, patch: Partial<LeadDoc>, actor: string): Promise<LeadDoc>;
  listLeads(): Promise<LeadDoc[]>;
  searchLeads(query: string): Promise<LeadDoc[]>;
  getLead(leadId: string): Promise<LeadDoc | null>;
  getDuplicateCandidates(leadId?: string): Promise<DuplicateCandidate[]>;
}
