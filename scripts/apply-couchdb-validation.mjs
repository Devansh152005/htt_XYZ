import fs from "node:fs";
import path from "node:path";

const DEFAULT_DB = "finideas_leads";
const DESIGN_DOC_ID = "_design/schema_validation";

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/);
  const values = {};

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    values[key] = value;
  }

  return values;
}

function getConfig() {
  const root = process.cwd();
  const envPath = path.join(root, "infra", ".env");
  const fileEnv = parseEnvFile(envPath);

  const port = process.env.COUCHDB_PORT || fileEnv.COUCHDB_PORT || "5984";
  const baseUrl = (process.env.COUCHDB_URL || `http://127.0.0.1:${port}`).replace(/\/$/, "");
  const username = process.env.COUCHDB_USER || fileEnv.COUCHDB_USER || "admin";
  const password = process.env.COUCHDB_PASSWORD || fileEnv.COUCHDB_PASSWORD || "admin123";
  const dbName = process.env.COUCHDB_DB || fileEnv.COUCHDB_DB || DEFAULT_DB;

  return { baseUrl, username, password, dbName };
}

function buildValidationFunction() {
  return `function(newDoc, oldDoc, userCtx, secObj) {
  function forbidden(message) { throw({ forbidden: message }); }

  function isObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
  }

  function isString(value, max) {
    return typeof value === 'string' && value.length <= max;
  }

  function requireString(doc, field, max) {
    if (!isString(doc[field], max)) forbidden(field + ' must be a string <= ' + max + ' chars');
    if (doc[field].trim().length === 0) forbidden(field + ' is required');
  }

  function optionalString(doc, field, max) {
    if (doc[field] === undefined) return;
    if (!isString(doc[field], max)) forbidden(field + ' must be a string <= ' + max + ' chars');
  }

  function normalizeDigits(value) {
    return value.replace(/\D/g, '');
  }

  function optionalEmail(doc, field, max) {
    if (doc[field] === undefined) return;
    if (!isString(doc[field], max)) forbidden(field + ' must be a string <= ' + max + ' chars');
    if (doc[field].trim().length === 0) return;
    var email = doc[field].trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) forbidden(field + ' format is invalid');
  }

  function optionalPhone(doc, field, max) {
    if (doc[field] === undefined) return;
    if (!isString(doc[field], max)) forbidden(field + ' must be a string <= ' + max + ' chars');
    if (doc[field].trim().length === 0) return;
    var digits = normalizeDigits(doc[field]);
    if (digits.length < 7 || digits.length > 15) forbidden(field + ' must contain 7-15 digits');
  }

  function requireArrayOfStrings(doc, field, maxItems, maxLen) {
    if (!Array.isArray(doc[field])) forbidden(field + ' must be an array');
    if (doc[field].length > maxItems) forbidden(field + ' can have at most ' + maxItems + ' values');
    for (var i = 0; i < doc[field].length; i += 1) {
      if (!isString(doc[field][i], maxLen)) forbidden(field + ' entries must be strings <= ' + maxLen + ' chars');
      if (doc[field][i].trim().length === 0) forbidden(field + ' entries cannot be blank');
    }
  }

  function optionalIsoString(doc, field) {
    if (doc[field] === undefined) return;
    if (!isString(doc[field], 40)) forbidden(field + ' must be an ISO datetime string');
  }

  function optionalEnum(doc, field, values) {
    if (doc[field] === undefined) return;
    if (values.indexOf(doc[field]) < 0) forbidden(field + ' has invalid value');
  }

  function requireEnum(doc, field, values) {
    if (values.indexOf(doc[field]) < 0) forbidden(field + ' has invalid value');
  }

  if (newDoc._deleted) return;
  if (newDoc._id && newDoc._id.indexOf('_design/') === 0) return;

  if (!isString(newDoc.type, 20)) forbidden('type is required');

  if (newDoc.type === 'lead') {
    if (newDoc._id.indexOf('lead:') !== 0) forbidden('_id must start with lead:');

    requireString(newDoc, 'name', 80);
    optionalString(newDoc, 'company', 100);
    optionalString(newDoc, 'role', 80);
    optionalPhone(newDoc, 'phone', 30);
    optionalEmail(newDoc, 'email', 120);
    optionalString(newDoc, 'city', 80);
    requireArrayOfStrings(newDoc, 'tags', 10, 24);
    requireEnum(newDoc, 'source', ['stall', 'field']);
    requireString(newDoc, 'eventName', 120);
    requireString(newDoc, 'capturedBy', 80);
    requireEnum(newDoc, 'stage', ['captured', 'qualified', 'meeting_scheduled', 'meeting_done', 'closed_won', 'closed_lost']);
    requireEnum(newDoc, 'qualityScore', ['high', 'medium', 'low']);

    if (typeof newDoc.needsReview !== 'boolean') forbidden('needsReview must be boolean');
    requireArrayOfStrings(newDoc, 'duplicateCandidateIds', 200, 64);
    if (newDoc.dismissedCandidateIds !== undefined) {
      requireArrayOfStrings(newDoc, 'dismissedCandidateIds', 200, 64);
    }
    optionalString(newDoc, 'mergedIntoId', 64);

    requireString(newDoc, 'createdAt', 40);
    requireString(newDoc, 'updatedAt', 40);
    requireString(newDoc, 'capturedAt', 40);
    requireString(newDoc, 'updatedBy', 80);
    requireString(newDoc, 'deviceId', 120);
    optionalEmail(newDoc, 'normalizedEmail', 120);
    optionalPhone(newDoc, 'normalizedPhone', 20);
    optionalString(newDoc, 'phoneLast10', 10);

    if (!isObject(newDoc.fieldUpdatedAt)) forbidden('fieldUpdatedAt must be an object');
    for (var key in newDoc.fieldUpdatedAt) {
      if (!isString(newDoc.fieldUpdatedAt[key], 40)) forbidden('fieldUpdatedAt values must be datetime strings');
    }
    return;
  }

  if (newDoc.type === 'note') {
    if (newDoc._id.indexOf('note:') !== 0) forbidden('_id must start with note:');

    requireString(newDoc, 'leadId', 64);
    requireEnum(newDoc, 'kind', ['text', 'audio', 'image']);
    requireString(newDoc, 'createdBy', 80);
    requireString(newDoc, 'createdAt', 40);
    requireString(newDoc, 'updatedAt', 40);

    if (newDoc.kind === 'text') {
      requireString(newDoc, 'text', 2000);
    } else {
      optionalString(newDoc, 'text', 2000);
    }

    if (newDoc.durationMs !== undefined) {
      if (typeof newDoc.durationMs !== 'number' || newDoc.durationMs < 0) forbidden('durationMs must be a non-negative number');
    }

    optionalEnum(newDoc, 'transcriptStatus', ['none', 'pending', 'done', 'error']);
    optionalString(newDoc, 'transcriptText', 20000);
    optionalString(newDoc, 'transcriptUpdatedAt', 40);
    optionalString(newDoc, 'transcriptError', 500);

    optionalEnum(newDoc, 'ocrStatus', ['none', 'pending', 'done', 'error']);
    optionalString(newDoc, 'ocrText', 20000);
    if (newDoc.ocrExtracted !== undefined && !isObject(newDoc.ocrExtracted)) forbidden('ocrExtracted must be an object');
    optionalString(newDoc, 'ocrUpdatedAt', 40);
    optionalString(newDoc, 'ocrError', 500);
    return;
  }

  if (newDoc.type === 'task') {
    if (newDoc._id.indexOf('task:') !== 0) forbidden('_id must start with task:');

    requireString(newDoc, 'leadId', 64);
    requireString(newDoc, 'title', 120);
    requireString(newDoc, 'dueAt', 40);
    requireEnum(newDoc, 'status', ['open', 'done']);
    requireString(newDoc, 'createdAt', 40);
    requireString(newDoc, 'updatedAt', 40);
    optionalString(newDoc, 'nextAction', 200);
    optionalEnum(newDoc, 'outcome', ['no_answer', 'call_back', 'meeting_set', 'meeting_done', 'not_interested', 'converted']);

    if (newDoc.meetingLink !== undefined) {
      if (!isString(newDoc.meetingLink, 500)) forbidden('meetingLink must be a string <= 500 chars');
      if (newDoc.meetingLink.indexOf('http://') !== 0 && newDoc.meetingLink.indexOf('https://') !== 0) {
        forbidden('meetingLink must start with http:// or https://');
      }
    }
    return;
  }

  if (newDoc.type === 'event') {
    if (newDoc._id.indexOf('event:') !== 0) forbidden('_id must start with event:');

    requireString(newDoc, 'leadId', 64);
    requireString(newDoc, 'eventType', 40);
    requireString(newDoc, 'actor', 80);
    if (!isObject(newDoc.payload)) forbidden('payload must be an object');
    requireString(newDoc, 'createdAt', 40);
    requireString(newDoc, 'updatedAt', 40);
    return;
  }

  forbidden('Unsupported doc type');
}`;
}

async function couchRequest(config, method, route, body, okStatuses = [200]) {
  const endpoint = `${config.baseUrl}${route}`;
  const auth = Buffer.from(`${config.username}:${config.password}`).toString("base64");
  const response = await fetch(endpoint, {
    method,
    headers: {
      Authorization: `Basic ${auth}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!okStatuses.includes(response.status)) {
    const reason = json?.reason || text || "Unknown error";
    throw new Error(`${method} ${route} failed (${response.status}): ${reason}`);
  }
  return json;
}

async function upsertValidationDesignDoc(config) {
  await couchRequest(config, "PUT", `/${encodeURIComponent(config.dbName)}`, undefined, [201, 202, 412]);

  let existing = null;
  try {
    existing = await couchRequest(
      config,
      "GET",
      `/${encodeURIComponent(config.dbName)}/${DESIGN_DOC_ID}`,
      undefined,
      [200],
    );
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("(404)")) {
      throw error;
    }
  }

  const designDoc = {
    _id: DESIGN_DOC_ID,
    language: "javascript",
    validate_doc_update: buildValidationFunction(),
  };

  if (existing && existing._rev) {
    designDoc._rev = existing._rev;
  }

  await couchRequest(
    config,
    "PUT",
    `/${encodeURIComponent(config.dbName)}/${DESIGN_DOC_ID}`,
    designDoc,
    [201, 202],
  );
}

async function main() {
  const config = getConfig();
  console.log(`[couchdb-validation] applying to ${config.baseUrl}/${config.dbName}`);
  await upsertValidationDesignDoc(config);
  console.log("[couchdb-validation] schema validation is active");
}

main().catch((error) => {
  console.error("[couchdb-validation] failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
