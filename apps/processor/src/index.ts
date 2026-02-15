import { createWriteStream, promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { EventDoc, LeadAiScoring, LeadDoc, LeadInput, NoteDoc, TaskDoc } from "@finideas/shared";
import { normalizeEmail, normalizePhone } from "@finideas/shared";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

type ProcessorConfig = {
  couchdbUrl: string;
  username: string;
  password: string;
  dbName: string;
  pollIntervalMs: number;
};

type AvailableTools = {
  whisper: boolean;
  tesseract: boolean;
};

type LinkedDoc = NoteDoc | TaskDoc | EventDoc;

type LeadIntelligenceResult = {
  score: number;
  category: "Cold" | "Warm" | "Hot" | "Very Hot";
  capital_detected: string;
  primary_trigger: string;
  intent_level: "Low" | "Medium" | "High";
  emotional_drivers: string[];
  recommended_products: string[];
  next_best_action: string;
  reason: string;
};

type IntelligenceSourceKind = "transcript" | "text_note";

type PendingIntelligenceJob = {
  leadId: string;
  sourceKind: IntelligenceSourceKind;
  sourceNoteId: string;
  text: string;
  retryCount: number;
  nextAttemptAt: number;
};

const pendingIntelligenceJobs = new Map<string, PendingIntelligenceJob>();
let lastIntelligenceWarnAt = 0;
let lastBackfillScanAt = 0;

function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Missing env var ${name}`);
  return value;
}

function buildConfig(): ProcessorConfig {
  const couchdbUrl = process.env.COUCHDB_URL ?? process.env.VITE_COUCHDB_URL ?? "http://127.0.0.1:5984";
  const dbName = process.env.COUCHDB_DB ?? "finideas_leads";
  const username = process.env.COUCHDB_USER ?? process.env.VITE_COUCHDB_USER ?? "admin";
  const password = process.env.COUCHDB_PASSWORD ?? process.env.VITE_COUCHDB_PASSWORD ?? "admin123";
  const pollIntervalMs = Number(process.env.PROCESSOR_POLL_MS ?? "1500");
  return { couchdbUrl, username, password, dbName, pollIntervalMs };
}

function authHeader(username: string, password: string): string {
  const token = Buffer.from(`${username}:${password}`).toString("base64");
  return `Basic ${token}`;
}

async function couchFetch(
  config: ProcessorConfig,
  urlPath: string,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(urlPath, config.couchdbUrl);
  const headers = new Headers(init?.headers);
  headers.set("Authorization", authHeader(config.username, config.password));
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  return fetch(url, { ...init, headers });
}

async function couchJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`CouchDB ${response.status}: ${text}`);
  }
  return JSON.parse(text) as T;
}

async function getDoc<T>(config: ProcessorConfig, docId: string): Promise<T> {
  const res = await couchFetch(config, `/${encodeURIComponent(config.dbName)}/${encodeURIComponent(docId)}`);
  return couchJson<T>(res);
}

async function listDocsByPrefix<T>(config: ProcessorConfig, prefix: string): Promise<T[]> {
  const startkey = encodeURIComponent(`"${prefix}:"`);
  const endkey = encodeURIComponent(`"${prefix}:\ufff0"`);
  const res = await couchFetch(
    config,
    `/${encodeURIComponent(config.dbName)}/_all_docs?include_docs=true&startkey=${startkey}&endkey=${endkey}`,
  );
  const data = await couchJson<{ rows: Array<{ doc?: T }> }>(res);
  return data.rows.map((row) => row.doc).filter((doc): doc is T => !!doc);
}

async function putDoc(config: ProcessorConfig, doc: { _id: string } & object): Promise<void> {
  const res = await couchFetch(
    config,
    `/${encodeURIComponent(config.dbName)}/${encodeURIComponent(doc._id)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(doc),
    },
  );
  await couchJson(res);
}

function toQualityScore(score: number): LeadDoc["qualityScore"] {
  if (score > 80) return "high";
  if (score >= 60) return "medium";
  return "low";
}

function intelligenceJobKey(sourceKind: IntelligenceSourceKind, sourceNoteId: string): string {
  return `${sourceKind}:${sourceNoteId}`;
}

function getIntelligenceBackoffMs(retryCount: number): number {
  const base = Number(process.env.LEAD_INTELLIGENCE_BACKOFF_BASE_MS ?? "1000");
  const max = Number(process.env.LEAD_INTELLIGENCE_BACKOFF_MAX_MS ?? "60000");
  return Math.min(max, base * 2 ** Math.max(0, retryCount));
}

function warnIntelligenceThrottled(message: string): void {
  const interval = Number(process.env.LEAD_INTELLIGENCE_WARN_INTERVAL_MS ?? "30000");
  const now = Date.now();
  if (now - lastIntelligenceWarnAt < interval) return;
  lastIntelligenceWarnAt = now;
  console.warn(message);
}

function scheduleIntelligenceJob(
  leadId: string,
  sourceKind: IntelligenceSourceKind,
  sourceNoteId: string,
  text: string,
): void {
  const normalizedText = text.trim();
  if (!normalizedText) return;

  const key = intelligenceJobKey(sourceKind, sourceNoteId);
  const existing = pendingIntelligenceJobs.get(key);
  if (existing) {
    pendingIntelligenceJobs.set(key, {
      ...existing,
      text: normalizedText,
      nextAttemptAt: Math.min(existing.nextAttemptAt, Date.now()),
    });
    return;
  }

  pendingIntelligenceJobs.set(key, {
    leadId,
    sourceKind,
    sourceNoteId,
    text: normalizedText,
    retryCount: 0,
    nextAttemptAt: Date.now(),
  });
}

async function enqueueBackfillLeadIntelligenceJobs(config: ProcessorConfig): Promise<number> {
  const leads = (await listDocsByPrefix<LeadDoc>(config, "lead")).filter(
    (lead) => lead.type === "lead" && !lead.mergedIntoId && !lead.aiScoring,
  );
  if (!leads.length) return 0;

  const notes = (await listDocsByPrefix<NoteDoc>(config, "note")).filter((note) => note.type === "note");
  const bestByLead = new Map<
    string,
    {
      sourceKind: IntelligenceSourceKind;
      sourceNoteId: string;
      text: string;
      sortAt: string;
    }
  >();

  for (const note of notes) {
    if (note.kind === "text" && typeof note.text === "string" && note.text.trim()) {
      const candidate = {
        sourceKind: "text_note" as const,
        sourceNoteId: note._id,
        text: note.text.trim(),
        sortAt: note.updatedAt || note.createdAt,
      };
      const current = bestByLead.get(note.leadId);
      if (!current || current.sortAt.localeCompare(candidate.sortAt) < 0) {
        bestByLead.set(note.leadId, candidate);
      }
    }

    if (
      note.kind === "audio" &&
      note.transcriptStatus === "done" &&
      typeof note.transcriptText === "string" &&
      note.transcriptText.trim()
    ) {
      const candidate = {
        sourceKind: "transcript" as const,
        sourceNoteId: note._id,
        text: note.transcriptText.trim(),
        sortAt: note.transcriptUpdatedAt || note.updatedAt || note.createdAt,
      };
      const current = bestByLead.get(note.leadId);
      if (!current || current.sortAt.localeCompare(candidate.sortAt) < 0) {
        bestByLead.set(note.leadId, candidate);
      }
    }
  }

  let queued = 0;
  for (const lead of leads) {
    const candidate = bestByLead.get(lead._id);
    if (!candidate) continue;
    scheduleIntelligenceJob(lead._id, candidate.sourceKind, candidate.sourceNoteId, candidate.text);
    queued += 1;
  }

  return queued;
}

async function callLeadIntelligence(text: string): Promise<LeadIntelligenceResult> {
  const endpoint = process.env.LEAD_INTELLIGENCE_URL ?? "http://127.0.0.1:8001/lead-intelligence/score";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Number(process.env.LEAD_INTELLIGENCE_TIMEOUT_MS ?? "45000"));

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ transcript: text }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Lead intelligence ${response.status}: ${body}`);
    }

    return (await response.json()) as LeadIntelligenceResult;
  } finally {
    clearTimeout(timeout);
  }
}

async function getLatestCompletedTranscriptForLead(
  config: ProcessorConfig,
  leadId: string,
): Promise<{ noteId: string; text: string; sortAt: string } | null> {
  const notes = (await listDocsByPrefix<NoteDoc>(config, "note")).filter(
    (note) =>
      note.type === "note" &&
      note.leadId === leadId &&
      note.kind === "audio" &&
      note.transcriptStatus === "done" &&
      typeof note.transcriptText === "string" &&
      note.transcriptText.trim().length > 0,
  );

  if (!notes.length) return null;

  let latest = notes[0];
  let latestSortAt = latest.transcriptUpdatedAt || latest.updatedAt || latest.createdAt;

  for (const note of notes.slice(1)) {
    const sortAt = note.transcriptUpdatedAt || note.updatedAt || note.createdAt;
    if (latestSortAt.localeCompare(sortAt) < 0) {
      latest = note;
      latestSortAt = sortAt;
    }
  }

  return {
    noteId: latest._id,
    text: latest.transcriptText!.trim(),
    sortAt: latestSortAt,
  };
}

async function applyLeadIntelligenceToLead(
  config: ProcessorConfig,
  leadId: string,
  sourceKind: IntelligenceSourceKind,
  sourceNoteId: string,
  text: string,
): Promise<void> {
  let normalizedText = text.trim();
  if (!normalizedText) return;

  if (sourceKind === "transcript") {
    const latestTranscript = await getLatestCompletedTranscriptForLead(config, leadId);
    if (!latestTranscript) return;

    if (latestTranscript.noteId !== sourceNoteId) {
      console.log(
        `[processor] skipping stale transcript intelligence for ${sourceNoteId}; latest is ${latestTranscript.noteId}`,
      );
      return;
    }

    normalizedText = latestTranscript.text;
  }

  const intelligence = await callLeadIntelligence(normalizedText);

  const nextQuality = toQualityScore(intelligence.score);
  const now = new Date().toISOString();
  const aiScoring: LeadAiScoring = {
    score: intelligence.score,
    category: intelligence.category,
    capital_detected: intelligence.capital_detected,
    primary_trigger: intelligence.primary_trigger,
    intent_level: intelligence.intent_level,
    emotional_drivers: intelligence.emotional_drivers ?? [],
    recommended_products: intelligence.recommended_products ?? [],
    next_best_action: intelligence.next_best_action,
    reason: intelligence.reason,
  };

  await updateLeadWithRetry(config, leadId, (lead) => ({
    ...lead,
    qualityScore: nextQuality,
    aiScoring,
    aiScoredAt: now,
    aiTranscript: normalizedText,
    updatedAt: now,
    updatedBy: "ai-processor",
  }));

  const timelineEvent: EventDoc = {
    _id: `event:${randomUUID()}`,
    type: "event",
    leadId,
    eventType: "lead_updated",
    actor: "ai-processor",
    payload: {
      reason: "ai_score_updated",
      sourceKind,
      sourceNoteId,
      score: intelligence.score,
      qualityScore: nextQuality,
      transcriptSource: normalizedText,
      aiScoring,
    },
    createdAt: now,
    updatedAt: now,
  };
  await putDoc(config, timelineEvent);
}

async function processPendingIntelligenceJobs(config: ProcessorConfig): Promise<void> {
  if (pendingIntelligenceJobs.size === 0) return;

  const now = Date.now();
  const maxRetries = Number(process.env.LEAD_INTELLIGENCE_MAX_RETRIES ?? "6");

  for (const [key, job] of pendingIntelligenceJobs.entries()) {
    if (job.nextAttemptAt > now) continue;

    try {
      await applyLeadIntelligenceToLead(config, job.leadId, job.sourceKind, job.sourceNoteId, job.text);
      pendingIntelligenceJobs.delete(key);
      if (job.retryCount > 0) {
        console.log(`[processor] lead intelligence recovered for ${job.sourceKind} ${job.sourceNoteId}`);
      }
    } catch (error) {
      const nextRetryCount = job.retryCount + 1;
      if (nextRetryCount > maxRetries) {
        pendingIntelligenceJobs.delete(key);
        warnIntelligenceThrottled(
          `[processor] lead intelligence dropped after ${maxRetries} retries for ${job.sourceKind} ${job.sourceNoteId}: ${String(error)}`,
        );
        continue;
      }

      const backoffMs = getIntelligenceBackoffMs(nextRetryCount);
      pendingIntelligenceJobs.set(key, {
        ...job,
        retryCount: nextRetryCount,
        nextAttemptAt: Date.now() + backoffMs,
      });

      warnIntelligenceThrottled(
        `[processor] lead intelligence temporary error (${job.sourceKind} ${job.sourceNoteId}): ${String(error)}; retry ${nextRetryCount}/${maxRetries} in ${backoffMs}ms`,
      );
    }
  }
}

function isConflictError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("CouchDB 409") || message.toLowerCase().includes("conflict");
}

async function updateNoteWithRetry(
  config: ProcessorConfig,
  noteId: string,
  updater: (current: NoteDoc) => NoteDoc | null,
  maxAttempts = 4,
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const current = await getDoc<NoteDoc>(config, noteId);
    if (current.type !== "note") return;

    const next = updater(current);
    if (!next) return;

    try {
      await putDoc(config, next);
      return;
    } catch (error) {
      if (!isConflictError(error) || attempt === maxAttempts) {
        throw error;
      }
      await delay(80 * attempt);
    }
  }
}

async function updateLeadWithRetry(
  config: ProcessorConfig,
  leadId: string,
  updater: (current: LeadDoc) => LeadDoc | null,
  maxAttempts = 4,
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const current = await getDoc<LeadDoc>(config, leadId);
    if (current.type !== "lead") return;

    const next = updater(current);
    if (!next) return;

    try {
      await putDoc(config, next);
      return;
    } catch (error) {
      if (!isConflictError(error) || attempt === maxAttempts) {
        throw error;
      }
      await delay(80 * attempt);
    }
  }
}

function chooseField(aValue: string, bValue: string, aUpdatedAt: string, bUpdatedAt: string): string {
  if (!aValue && bValue) return bValue;
  if (!bValue && aValue) return aValue;
  if (!aValue && !bValue) return "";
  return new Date(aUpdatedAt).getTime() >= new Date(bUpdatedAt).getTime() ? aValue : bValue;
}

function chooseCanonical(a: LeadDoc, b: LeadDoc): { canonical: LeadDoc; duplicate: LeadDoc } {
  const aTime = new Date(a.updatedAt).getTime();
  const bTime = new Date(b.updatedAt).getTime();
  if (aTime > bTime) return { canonical: a, duplicate: b };
  if (bTime > aTime) return { canonical: b, duplicate: a };
  return a._id < b._id ? { canonical: a, duplicate: b } : { canonical: b, duplicate: a };
}

function mergeLeadPair(base: LeadDoc, incoming: LeadDoc): LeadDoc {
  const fieldUpdatedAt = {
    ...base.fieldUpdatedAt,
    ...incoming.fieldUpdatedAt,
  };
  return {
    ...base,
    name: chooseField(
      base.name,
      incoming.name,
      base.fieldUpdatedAt.name ?? base.updatedAt,
      incoming.fieldUpdatedAt.name ?? incoming.updatedAt,
    ),
    company: chooseField(
      base.company,
      incoming.company,
      base.fieldUpdatedAt.company ?? base.updatedAt,
      incoming.fieldUpdatedAt.company ?? incoming.updatedAt,
    ),
    role: chooseField(
      base.role,
      incoming.role,
      base.fieldUpdatedAt.role ?? base.updatedAt,
      incoming.fieldUpdatedAt.role ?? incoming.updatedAt,
    ),
    phone: chooseField(
      base.phone,
      incoming.phone,
      base.fieldUpdatedAt.phone ?? base.updatedAt,
      incoming.fieldUpdatedAt.phone ?? incoming.updatedAt,
    ),
    email: chooseField(
      base.email,
      incoming.email,
      base.fieldUpdatedAt.email ?? base.updatedAt,
      incoming.fieldUpdatedAt.email ?? incoming.updatedAt,
    ),
    city: chooseField(
      base.city,
      incoming.city,
      base.fieldUpdatedAt.city ?? base.updatedAt,
      incoming.fieldUpdatedAt.city ?? incoming.updatedAt,
    ),
    tags: [...new Set([...(base.tags ?? []), ...(incoming.tags ?? [])])],
    qualityScore:
      new Date(base.updatedAt).getTime() >= new Date(incoming.updatedAt).getTime()
        ? base.qualityScore
        : incoming.qualityScore,
    updatedAt:
      new Date(base.updatedAt).getTime() >= new Date(incoming.updatedAt).getTime()
        ? base.updatedAt
        : incoming.updatedAt,
    updatedBy:
      new Date(base.updatedAt).getTime() >= new Date(incoming.updatedAt).getTime()
        ? base.updatedBy
        : incoming.updatedBy,
    needsReview: false,
    duplicateCandidateIds: [],
    fieldUpdatedAt,
  };
}

async function updateLinkedDocsLeadId(config: ProcessorConfig, fromLeadId: string, toLeadId: string): Promise<void> {
  const [notes, tasks, events] = await Promise.all([
    listDocsByPrefix<NoteDoc>(config, "note"),
    listDocsByPrefix<TaskDoc>(config, "task"),
    listDocsByPrefix<EventDoc>(config, "event"),
  ]);

  const linkedDocs: LinkedDoc[] = [...notes, ...tasks, ...events].filter(
    (doc) => (doc as LinkedDoc).leadId === fromLeadId,
  );

  for (const doc of linkedDocs) {
    const latest = await getDoc<LinkedDoc>(config, doc._id);
    if (latest.leadId !== fromLeadId) continue;
    const updated = {
      ...latest,
      leadId: toLeadId,
      updatedAt: new Date().toISOString(),
    } as LinkedDoc;
    await putDoc(config, updated);
  }
}

async function mergeRemoteLeadPair(config: ProcessorConfig, first: LeadDoc, second: LeadDoc): Promise<void> {
  const freshFirst = await getDoc<LeadDoc>(config, first._id);
  const freshSecond = await getDoc<LeadDoc>(config, second._id);
  if (freshFirst.type !== "lead" || freshSecond.type !== "lead") return;
  if (freshFirst.mergedIntoId || freshSecond.mergedIntoId) return;

  const { canonical, duplicate } = chooseCanonical(freshFirst, freshSecond);
  const merged = mergeLeadPair(canonical, duplicate);
  const now = new Date().toISOString();
  const canonicalUpdate: LeadDoc = {
    ...merged,
    _rev: canonical._rev,
    updatedAt: now,
    updatedBy: "system",
  };
  await putDoc(config, canonicalUpdate);

  const duplicateUpdate: LeadDoc = {
    ...duplicate,
    _rev: duplicate._rev,
    mergedIntoId: canonical._id,
    needsReview: false,
    duplicateCandidateIds: [],
    updatedAt: now,
    updatedBy: "system",
  };
  await putDoc(config, duplicateUpdate);

  await updateLinkedDocsLeadId(config, duplicate._id, canonical._id);
}

async function reconcileRemoteExactDuplicates(config: ProcessorConfig): Promise<number> {
  let mergedCount = 0;

  function identity(lead: LeadDoc): { email: string; phone: string } {
    return {
      email: lead.normalizedEmail || normalizeEmail(lead.email || ""),
      phone: lead.normalizedPhone || normalizePhone(lead.phone || "").normalizedPhone,
    };
  }

  while (true) {
    const leads = (await listDocsByPrefix<LeadDoc>(config, "lead")).filter(
      (lead) => lead.type === "lead" && !lead.mergedIntoId,
    );

    let pair: [LeadDoc, LeadDoc] | null = null;
    for (let i = 0; i < leads.length; i += 1) {
      for (let j = i + 1; j < leads.length; j += 1) {
        const first = leads[i];
        const second = leads[j];
        const firstIdentity = identity(first);
        const secondIdentity = identity(second);
        const exact =
          (!!firstIdentity.email && firstIdentity.email === secondIdentity.email) ||
          (!!firstIdentity.phone && firstIdentity.phone === secondIdentity.phone);
        if (exact) {
          pair = [first, second];
          break;
        }
      }
      if (pair) break;
    }

    if (!pair) break;
    try {
      await mergeRemoteLeadPair(config, pair[0], pair[1]);
      mergedCount += 1;
    } catch (error) {
      if (!isConflictError(error)) throw error;
    }
  }

  return mergedCount;
}

async function downloadAttachment(
  config: ProcessorConfig,
  docId: string,
  attachmentName: string,
  outFile: string,
): Promise<void> {
  const res = await couchFetch(
    config,
    `/${encodeURIComponent(config.dbName)}/${encodeURIComponent(docId)}/${encodeURIComponent(attachmentName)}`,
    {
      headers: { Accept: "application/octet-stream" },
    },
  );
  if (!res.ok) throw new Error(`Failed to download attachment ${docId}/${attachmentName}: ${res.status}`);

  await fs.mkdir(path.dirname(outFile), { recursive: true });
  const fileStream = createWriteStream(outFile);
  await new Promise<void>((resolve, reject) => {
    if (!res.body) {
      reject(new Error("No response body"));
      return;
    }
    const reader = res.body.getReader();
    function pump(): void {
      reader
        .read()
        .then(({ done, value }) => {
          if (done) {
            fileStream.end();
            resolve();
            return;
          }
          fileStream.write(Buffer.from(value));
          pump();
        })
        .catch((error) => {
          fileStream.end();
          reject(error);
        });
    }
    pump();
  });
}

function runCommand(command: string, args: string[], timeoutMs = 120_000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => (stdout += String(chunk)));
    child.stderr.on("data", (chunk) => (stderr += String(chunk)));

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`${command} exited ${code}: ${stderr || stdout}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function commandExists(command: string, args: string[]): Promise<boolean> {
  try {
    await runCommand(command, args, 15_000);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // ENOENT shows up as "spawn <cmd> ENOENT" in Node errors.
    if (message.includes("ENOENT")) return false;
    // If the command exists but returns non-zero, that's still "exists".
    return true;
  }
}

async function detectTools(): Promise<AvailableTools> {
  const [whisper, tesseract] = await Promise.all([
    commandExists("whisper", ["--help"]),
    commandExists("tesseract", ["--version"]),
  ]);
  return { whisper, tesseract };
}

function parseOcrToLead(text: string): Partial<LeadInput> {
  // Very lightweight heuristic parser for hackathon demos.
  // Processor writes raw OCR to `ocrText`, plus best-effort structured fields.
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const joined = lines.join(" \n ");

  const emailMatch = joined.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const phoneMatch = joined.match(/(\+?\d[\d\s().-]{7,}\d)/);

  const extracted: Partial<LeadInput> = {
    name: "",
    company: "",
    role: "",
    phone: phoneMatch?.[1]?.trim() ?? "",
    email: emailMatch?.[0]?.trim() ?? "",
    city: "",
    tags: [],
    source: "stall",
    eventName: "",
    capturedBy: "",
  };

  // Guess name/company from first couple of non-empty lines.
  if (lines[0]) extracted.name = lines[0];
  if (lines[1]) extracted.company = lines[1];

  // Clean empties (so UI won't overwrite existing with blanks)
  const cleaned: Partial<LeadInput> = {};
  for (const [key, value] of Object.entries(extracted) as [keyof LeadInput, LeadInput[keyof LeadInput]][]) {
    if (Array.isArray(value)) {
      if (value.length) (cleaned as any)[key] = value;
      continue;
    }
    if (typeof value === "string" && value.trim()) (cleaned as any)[key] = value.trim();
  }

  return cleaned;
}

async function processAudio(config: ProcessorConfig, tools: AvailableTools, note: NoteDoc): Promise<void> {
  // Uses local `whisper` CLI if installed (e.g., whisper.cpp / openai-whisper).
  // If not installed, marks transcriptError and moves on.
  if (!tools.whisper) {
    await updateNoteWithRetry(config, note._id, (fresh) => {
      if (fresh.type !== "note" || fresh.kind !== "audio") return null;
      if (fresh.transcriptStatus !== "pending") return null;
      const now = new Date().toISOString();
      return {
        ...fresh,
        transcriptStatus: "error",
        transcriptError:
          "Missing 'whisper' CLI. Install (macOS): brew install ffmpeg && pipx install openai-whisper (or: python -m pip install -U openai-whisper)",
        transcriptUpdatedAt: now,
        updatedAt: now,
      };
    });
    return;
  }

  const workDir = await fs.mkdtemp(path.join(tmpdir(), "finideas-audio-"));
  const audioFile = path.join(workDir, `${note._id.replace(/[:/]/g, "_")}.webm`);

  await downloadAttachment(config, note._id, "audio", audioFile);

  // Try a couple common CLI entrypoints.
  // 1) `whisper` (openai-whisper python package)
  // 2) `whisper-cpp` isn't standardized; we won't assume.
  let transcriptText: string | null = null;
  let lastError: string | null = null;

  try {
    // openai-whisper writes files; easiest is use --output_format txt.
    await runCommand("whisper", [audioFile, "--model", process.env.WHISPER_MODEL ?? "tiny.en", "--output_format", "txt", "--output_dir", workDir]);
    const txtPath = audioFile.replace(/\.webm$/i, ".txt");
    // openai-whisper names output after input filename.
    const possible = [
      path.join(workDir, path.basename(audioFile).replace(/\.[^.]+$/, "") + ".txt"),
      path.join(workDir, path.basename(txtPath)),
    ];
    for (const p of possible) {
      try {
        const content = await fs.readFile(p, "utf8");
        if (content.trim()) {
          transcriptText = content.trim();
          break;
        }
      } catch {
        // ignore
      }
    }
    if (!transcriptText) {
      lastError = "Whisper ran but produced no transcript";
    }
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
  }

  await updateNoteWithRetry(config, note._id, (fresh) => {
    if (fresh.type !== "note" || fresh.kind !== "audio") return null;
    if (fresh.transcriptStatus !== "pending") return null;

    const now = new Date().toISOString();
    const updated: NoteDoc = {
      ...fresh,
      transcriptUpdatedAt: now,
      updatedAt: now,
    };

    if (transcriptText) {
      updated.transcriptStatus = "done";
      updated.transcriptText = transcriptText;
      updated.transcriptError = undefined;
    } else {
      updated.transcriptStatus = "error";
      updated.transcriptError = lastError ?? "Transcription failed";
    }

    return updated;
  });

  if (transcriptText) {
    scheduleIntelligenceJob(note.leadId, "transcript", note._id, transcriptText);
  }
}

async function processImage(config: ProcessorConfig, tools: AvailableTools, note: NoteDoc): Promise<void> {
  // Uses local `tesseract` CLI if installed.
  if (!tools.tesseract) {
    await updateNoteWithRetry(config, note._id, (fresh) => {
      if (fresh.type !== "note" || fresh.kind !== "image") return null;
      if (fresh.ocrStatus !== "pending") return null;
      const now = new Date().toISOString();
      return {
        ...fresh,
        ocrStatus: "error",
        ocrError: "Missing 'tesseract' CLI. Install (macOS): brew install tesseract",
        ocrUpdatedAt: now,
        updatedAt: now,
      };
    });
    return;
  }

  const workDir = await fs.mkdtemp(path.join(tmpdir(), "finideas-ocr-"));
  const imageFile = path.join(workDir, `${note._id.replace(/[:/]/g, "_")}.img`);

  await downloadAttachment(config, note._id, "image", imageFile);

  let ocrText: string | null = null;
  let lastError: string | null = null;

  try {
    // `tesseract <image> stdout` prints recognized text.
    const result = await runCommand("tesseract", [imageFile, "stdout", "-l", process.env.OCR_LANG ?? "eng"]);
    ocrText = result.stdout.trim();
    if (!ocrText) lastError = "Tesseract produced no text";
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
  }

  await updateNoteWithRetry(config, note._id, (fresh) => {
    if (fresh.type !== "note" || fresh.kind !== "image") return null;
    if (fresh.ocrStatus !== "pending") return null;

    const now = new Date().toISOString();
    const updated: NoteDoc = {
      ...fresh,
      ocrUpdatedAt: now,
      updatedAt: now,
    };

    if (ocrText) {
      updated.ocrStatus = "done";
      updated.ocrText = ocrText;
      updated.ocrExtracted = parseOcrToLead(ocrText);
      updated.ocrError = undefined;
    } else {
      updated.ocrStatus = "error";
      updated.ocrError = lastError ?? "OCR failed";
    }

    return updated;
  });

}

async function pollChanges(config: ProcessorConfig): Promise<void> {
  // Simple polling _changes feed to avoid long-lived sockets.
  let since = process.env.PROCESSOR_SINCE ?? "0";

  // Validate DB exists
  await couchJson(await couchFetch(config, `/${encodeURIComponent(config.dbName)}`));

  const tools = await detectTools();

  console.log(`[processor] watching ${config.couchdbUrl}/${config.dbName} (since=${since})`);
  console.log(
    `[processor] tools: whisper=${tools.whisper ? "ok" : "missing"}, tesseract=${tools.tesseract ? "ok" : "missing"}`,
  );

  const backfillIntervalMs = Number(process.env.LEAD_INTELLIGENCE_BACKFILL_INTERVAL_MS ?? "300000");

  while (true) {
    try {
      const now = Date.now();
      if (now - lastBackfillScanAt >= backfillIntervalMs) {
        const queued = await enqueueBackfillLeadIntelligenceJobs(config);
        lastBackfillScanAt = now;
        if (queued > 0) {
          console.log(`[processor] queued ${queued} backfill lead intelligence job(s)`);
        }
      }

      await processPendingIntelligenceJobs(config);

      const mergedCount = await reconcileRemoteExactDuplicates(config);
      if (mergedCount > 0) {
        console.log(`[processor] merged ${mergedCount} exact duplicate lead pair(s) on remote DB`);
      }

      const res = await couchFetch(
        config,
        `/${encodeURIComponent(config.dbName)}/_changes?since=${encodeURIComponent(since)}&include_docs=true&limit=50`,
      );
      const data = await couchJson<{ last_seq: string; results: Array<{ id: string; doc?: NoteDoc }> }>(res);
      since = data.last_seq;

      for (const row of data.results) {
        const doc = row.doc;
        if (!doc || doc.type !== "note") continue;

        if (doc.kind === "text" && typeof doc.text === "string" && doc.text.trim()) {
          scheduleIntelligenceJob(doc.leadId, "text_note", doc._id, doc.text);
        }

        if (doc.kind === "audio" && (doc.transcriptStatus ?? "pending") === "pending") {
          const hasAudio = Boolean((doc as any)._attachments?.audio);
          if (!hasAudio) continue;
          void processAudio(config, tools, doc).catch((error) =>
            console.warn(`[processor] audio ${doc._id}: ${String(error)}`),
          );
        }

        if (doc.kind === "image" && (doc.ocrStatus ?? "pending") === "pending") {
          const hasImage = Boolean((doc as any)._attachments?.image);
          if (!hasImage) continue;
          void processImage(config, tools, doc).catch((error) =>
            console.warn(`[processor] image ${doc._id}: ${String(error)}`),
          );
        }
      }

      await processPendingIntelligenceJobs(config);
    } catch (error) {
      console.warn(`[processor] poll error: ${error instanceof Error ? error.message : String(error)}`);
    }

    await delay(config.pollIntervalMs);
  }
}

async function main(): Promise<void> {
  const config = buildConfig();
  await pollChanges(config);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
