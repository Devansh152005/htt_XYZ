import type { LeadAiScoring, LeadDoc, LeadInput, LeadSource, LeadStage, QualityScore, TaskDoc } from "./types";

const MAX_NAME_LENGTH = 80;
const MAX_COMPANY_LENGTH = 100;
const MAX_ROLE_LENGTH = 80;
const MAX_CITY_LENGTH = 80;
const MAX_EVENT_LENGTH = 120;
const MAX_CAPTURED_BY_LENGTH = 80;
const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 24;
const MAX_TASK_TITLE_LENGTH = 120;
const MAX_MEETING_LINK_LENGTH = 500;
const MAX_NEXT_ACTION_LENGTH = 200;
const MAX_NOTE_TEXT_LENGTH = 2000;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_MIN_DIGITS = 7;
const PHONE_MAX_DIGITS = 15;

const VALID_SOURCES: LeadSource[] = ["stall", "field"];
const VALID_STAGES: LeadStage[] = [
  "captured",
  "qualified",
  "meeting_scheduled",
  "meeting_done",
  "closed_won",
  "closed_lost",
];

const MUTABLE_LEAD_FIELDS = new Set([
  "name",
  "company",
  "role",
  "phone",
  "email",
  "city",
  "tags",
  "source",
  "eventName",
  "capturedBy",
  "stage",
  "aiScoring",
  "aiScoredAt",
  "aiTranscript",
  "qualityScore",
]);

const VALID_AI_CATEGORIES: LeadAiScoring["category"][] = ["Cold", "Warm", "Hot", "Very Hot"];
const VALID_AI_INTENT_LEVELS: LeadAiScoring["intent_level"][] = ["Low", "Medium", "High"];

function ensureStringArray(values: string[], field: string, maxItems: number, maxItemLength: number): string[] {
  const cleaned: string[] = [];
  for (const value of values) {
    const next = value.trim();
    if (!next) continue;
    if (next.length > maxItemLength) {
      throw new Error(`${field} entries must be at most ${maxItemLength} characters`);
    }
    cleaned.push(next);
  }
  if (cleaned.length > maxItems) {
    throw new Error(`${field} can include at most ${maxItems} entries`);
  }
  return cleaned;
}

function validateLeadAiScoring(input: LeadAiScoring): LeadAiScoring {
  if (!Number.isFinite(input.score) || input.score < 0 || input.score > 100) {
    throw new Error("aiScoring.score must be between 0 and 100");
  }
  if (!VALID_AI_CATEGORIES.includes(input.category)) {
    throw new Error("aiScoring.category is invalid");
  }
  if (!VALID_AI_INTENT_LEVELS.includes(input.intent_level)) {
    throw new Error("aiScoring.intent_level is invalid");
  }

  return {
    score: Math.round(input.score),
    category: input.category,
    capital_detected: ensureString(input.capital_detected, "aiScoring.capital_detected", 200, true),
    primary_trigger: ensureString(input.primary_trigger, "aiScoring.primary_trigger", 200, true),
    intent_level: input.intent_level,
    emotional_drivers: ensureStringArray(input.emotional_drivers, "aiScoring.emotional_drivers", 20, 80),
    recommended_products: ensureStringArray(input.recommended_products, "aiScoring.recommended_products", 20, 80),
    next_best_action: ensureString(input.next_best_action, "aiScoring.next_best_action", 300, true),
    reason: ensureString(input.reason, "aiScoring.reason", 1000, true),
  };
}

function ensureString(value: string, field: string, maxLength: number, required = false): string {
  const cleaned = value.trim();
  if (required && !cleaned) {
    throw new Error(`${field} is required`);
  }
  if (cleaned.length > maxLength) {
    throw new Error(`${field} must be at most ${maxLength} characters`);
  }
  return cleaned;
}

function ensurePhone(phone: string): string {
  const cleaned = phone.trim();
  if (!cleaned) return "";
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length < PHONE_MIN_DIGITS || digits.length > PHONE_MAX_DIGITS) {
    throw new Error(`phone must contain ${PHONE_MIN_DIGITS}-${PHONE_MAX_DIGITS} digits`);
  }
  return cleaned;
}

function ensureEmail(email: string): string {
  const cleaned = email.trim();
  if (!cleaned) return "";
  if (!EMAIL_REGEX.test(cleaned)) {
    throw new Error("email format is invalid");
  }
  return cleaned;
}

function ensureTags(tags: string[]): string[] {
  const unique = new Set<string>();
  for (const tag of tags) {
    const cleaned = tag.trim();
    if (!cleaned) continue;
    if (cleaned.length > MAX_TAG_LENGTH) {
      throw new Error(`each tag must be at most ${MAX_TAG_LENGTH} characters`);
    }
    unique.add(cleaned.toLowerCase());
  }
  if (unique.size > MAX_TAGS) {
    throw new Error(`you can add up to ${MAX_TAGS} tags`);
  }
  return [...unique];
}

function ensureMeetingLink(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value.trim();
  if (!cleaned) return undefined;
  if (cleaned.length > MAX_MEETING_LINK_LENGTH) {
    throw new Error(`meetingLink must be at most ${MAX_MEETING_LINK_LENGTH} characters`);
  }
  try {
    const url = new URL(cleaned);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("Meeting link must use http or https");
    }
  } catch {
    throw new Error("meetingLink must be a valid URL");
  }
  return cleaned;
}

export function validateLeadInput(input: LeadInput): LeadInput {
  const source = input.source;
  if (!VALID_SOURCES.includes(source)) {
    throw new Error("source must be stall or field");
  }

  return {
    name: ensureString(input.name, "name", MAX_NAME_LENGTH, true),
    company: ensureString(input.company, "company", MAX_COMPANY_LENGTH),
    role: ensureString(input.role, "role", MAX_ROLE_LENGTH),
    phone: ensurePhone(input.phone),
    email: ensureEmail(input.email),
    city: ensureString(input.city, "city", MAX_CITY_LENGTH),
    tags: ensureTags(input.tags),
    source,
    eventName: ensureString(input.eventName, "eventName", MAX_EVENT_LENGTH, true),
    capturedBy: ensureString(input.capturedBy, "capturedBy", MAX_CAPTURED_BY_LENGTH, true),
  };
}

export function validateLeadPatch(patch: Partial<LeadDoc>): Partial<LeadDoc> {
  const next: Partial<LeadDoc> = {};
  for (const field of Object.keys(patch)) {
    if (!MUTABLE_LEAD_FIELDS.has(field)) {
      throw new Error(`field ${field} cannot be updated`);
    }
  }

  if (patch.name !== undefined) next.name = ensureString(patch.name, "name", MAX_NAME_LENGTH, true);
  if (patch.company !== undefined) next.company = ensureString(patch.company, "company", MAX_COMPANY_LENGTH);
  if (patch.role !== undefined) next.role = ensureString(patch.role, "role", MAX_ROLE_LENGTH);
  if (patch.phone !== undefined) next.phone = ensurePhone(patch.phone);
  if (patch.email !== undefined) next.email = ensureEmail(patch.email);
  if (patch.city !== undefined) next.city = ensureString(patch.city, "city", MAX_CITY_LENGTH);
  if (patch.tags !== undefined) next.tags = ensureTags(patch.tags);
  if (patch.source !== undefined) {
    if (!VALID_SOURCES.includes(patch.source)) throw new Error("source must be stall or field");
    next.source = patch.source;
  }
  if (patch.stage !== undefined) {
    if (!VALID_STAGES.includes(patch.stage)) throw new Error("invalid stage value");
    next.stage = patch.stage;
  }
  if (patch.eventName !== undefined) next.eventName = ensureString(patch.eventName, "eventName", MAX_EVENT_LENGTH, true);
  if (patch.capturedBy !== undefined) {
    next.capturedBy = ensureString(patch.capturedBy, "capturedBy", MAX_CAPTURED_BY_LENGTH, true);
  }
  if (patch.qualityScore !== undefined) {
    if (!["high", "medium", "low"].includes(patch.qualityScore)) {
      throw new Error("qualityScore must be high, medium, or low");
    }
    next.qualityScore = patch.qualityScore;
  }
  if (patch.aiScoredAt !== undefined) {
    const value = patch.aiScoredAt.trim();
    if (!value || Number.isNaN(new Date(value).getTime())) {
      throw new Error("aiScoredAt must be a valid datetime");
    }
    next.aiScoredAt = value;
  }
  if (patch.aiTranscript !== undefined) {
    next.aiTranscript = ensureString(patch.aiTranscript, "aiTranscript", 20000, true);
  }
  if (patch.aiScoring !== undefined) {
    if (!patch.aiScoring || typeof patch.aiScoring !== "object") {
      throw new Error("aiScoring must be an object");
    }
    next.aiScoring = validateLeadAiScoring(patch.aiScoring);
  }
  return next;
}

export function validateTextNote(text: string): string {
  return ensureString(text, "text", MAX_NOTE_TEXT_LENGTH, true);
}

export function validateFollowUpTaskInput(input: {
  title?: string;
  dueAt?: string;
  meetingLink?: string;
}): {
  title?: string;
  dueAt?: string;
  meetingLink?: string;
} {
  const next: { title?: string; dueAt?: string; meetingLink?: string } = {};
  if (input.title !== undefined) {
    const cleaned = ensureString(input.title, "title", MAX_TASK_TITLE_LENGTH, true);
    next.title = cleaned;
  }
  if (input.dueAt !== undefined) {
    const cleaned = input.dueAt.trim();
    if (!cleaned || Number.isNaN(new Date(cleaned).getTime())) {
      throw new Error("dueAt must be a valid datetime");
    }
    next.dueAt = cleaned;
  }
  next.meetingLink = ensureMeetingLink(input.meetingLink);
  return next;
}

export function validateTaskCompletionInput(nextAction?: string): string | undefined {
  if (nextAction === undefined) return undefined;
  return ensureString(nextAction, "nextAction", MAX_NEXT_ACTION_LENGTH);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizePhone(phone: string): { normalizedPhone: string; phoneLast10: string } {
  const digits = phone.replace(/\D/g, "");
  return {
    normalizedPhone: digits,
    phoneLast10: digits.slice(-10),
  };
}

export function scoreLeadQuality(input: {
  role?: string;
  tags?: string[];
  email?: string;
  phone?: string;
  company?: string;
}): QualityScore {
  let score = 0;
  const role = (input.role ?? "").toLowerCase();
  const tags = (input.tags ?? []).map((tag) => tag.toLowerCase());

  if (/(founder|owner|ceo|cfo|director|vp|head)/.test(role)) score += 3;
  if (input.email?.trim()) score += 2;
  if (input.phone?.trim()) score += 2;
  if (input.company?.trim()) score += 1;
  if (tags.some((tag) => /(retirement|tax|wealth|portfolio|sip|mutual)/.test(tag))) score += 2;

  if (score >= 6) return "high";
  if (score >= 3) return "medium";
  return "low";
}

export function getNextBestAction(lead: Pick<LeadDoc, "tags" | "stage" | "qualityScore">): {
  title: string;
  dueInHours: number;
} {
  const tags = lead.tags.map((tag) => tag.toLowerCase());

  if (tags.some((tag) => tag.includes("retirement"))) {
    return { title: "Send retirement planning brochure", dueInHours: 48 };
  }
  if (tags.some((tag) => tag.includes("tax"))) {
    return { title: "Share tax-saving portfolio options", dueInHours: 24 };
  }
  if (lead.qualityScore === "high") {
    return { title: "Schedule advisor call", dueInHours: 24 };
  }
  if (lead.stage === "captured") {
    return { title: "Qualify needs and risk profile", dueInHours: 48 };
  }

  return { title: "Send follow-up message", dueInHours: 72 };
}
