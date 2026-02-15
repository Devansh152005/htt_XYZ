import { CoreAPI } from "@finideas/core";

export const remoteDbUrl = import.meta.env.VITE_COUCHDB_URL ?? "/couchdb/finideas_leads";
export const remoteUsername = import.meta.env.VITE_COUCHDB_USER ?? "admin";
export const remotePassword = import.meta.env.VITE_COUCHDB_PASSWORD ?? "admin123";

export const core = new CoreAPI({
  localDbName: "finideas-admin-cache",
  remoteDbUrl,
  remoteUsername,
  remotePassword,
  deviceId: globalThis.crypto?.randomUUID?.() ?? `admin-${Date.now()}`,
});
