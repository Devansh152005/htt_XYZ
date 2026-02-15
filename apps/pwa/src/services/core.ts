import { CoreAPI } from "@finideas/core";

const remoteDbUrl =
  import.meta.env.VITE_COUCHDB_URL ?? "http://127.0.0.1:5984/finideas_leads";
const remoteUsername = import.meta.env.VITE_COUCHDB_USER ?? "admin";
const remotePassword = import.meta.env.VITE_COUCHDB_PASSWORD ?? "admin123";

export const core = new CoreAPI({
  localDbName: "finideas-local",
  remoteDbUrl,
  remoteUsername,
  remotePassword,
  deviceId: globalThis.crypto?.randomUUID?.() ?? `device-${Date.now()}`,
});
