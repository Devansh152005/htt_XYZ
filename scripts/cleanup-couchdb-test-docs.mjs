import fs from "node:fs";
import path from "node:path";

const TEST_DOC_IDS = ["event:validation_smoke_test", "lead:invalid_schema_test"];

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
  const dbName = process.env.COUCHDB_DB || fileEnv.COUCHDB_DB || "finideas_leads";

  return { baseUrl, username, password, dbName };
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

async function deleteIfExists(config, id) {
  try {
    const doc = await couchRequest(
      config,
      "GET",
      `/${encodeURIComponent(config.dbName)}/${encodeURIComponent(id)}`,
      undefined,
      [200],
    );
    await couchRequest(
      config,
      "DELETE",
      `/${encodeURIComponent(config.dbName)}/${encodeURIComponent(id)}?rev=${encodeURIComponent(doc._rev)}`,
      undefined,
      [200, 202],
    );
    console.log(`[couchdb-cleanup] deleted ${id}`);
  } catch (error) {
    if (error instanceof Error && error.message.includes("(404)")) {
      console.log(`[couchdb-cleanup] skipped ${id} (not found)`);
      return;
    }
    throw error;
  }
}

async function main() {
  const config = getConfig();
  console.log(`[couchdb-cleanup] cleaning test docs in ${config.baseUrl}/${config.dbName}`);
  for (const id of TEST_DOC_IDS) {
    await deleteIfExists(config, id);
  }
  console.log("[couchdb-cleanup] done");
}

main().catch((error) => {
  console.error("[couchdb-cleanup] failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
