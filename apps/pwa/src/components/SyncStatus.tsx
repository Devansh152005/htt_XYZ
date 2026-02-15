import { useEffect, useMemo, useState } from "react";
import type { SyncStatus as CoreSyncStatus } from "@finideas/core";

type SyncLikeCore = {
  getSyncStatus: () => CoreSyncStatus;
  syncNow: () => Promise<unknown>;
};

type SyncStatusProps = {
  coreApi: SyncLikeCore;
};

function formatDate(value?: string): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Never";
  return date.toLocaleString();
}

export function SyncStatus({ coreApi }: SyncStatusProps) {
  const [expanded, setExpanded] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [syncState, setSyncState] = useState(coreApi.getSyncStatus());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);

    const timer = window.setInterval(() => {
      setSyncState(coreApi.getSyncStatus());
    }, 2000);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.clearInterval(timer);
    };
  }, [coreApi]);

  async function onSyncNow() {
    setBusy(true);
    try {
      await coreApi.syncNow();
    } finally {
      setSyncState(coreApi.getSyncStatus());
      setBusy(false);
    }
  }

  const networkLabel = online ? "Online" : "Offline";
  const summaryClass = useMemo(() => {
    if (syncState.state === "error") return "sync-widget error";
    if (syncState.state === "syncing") return "sync-widget syncing";
    return "sync-widget";
  }, [syncState.state]);

  return (
    <div className="sync-status-root">
      <button
        className={summaryClass}
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        aria-controls="sync-status-panel"
        aria-label="Open sync status panel"
      >
        <span>Network: {networkLabel}</span>
        <span>Sync: {syncState.state}</span>
        <span>Pending: {syncState.pending}</span>
      </button>

      {expanded ? (
        <div id="sync-status-panel" className="sync-panel" role="dialog" aria-label="Sync status details">
          <p>Last attempt: {formatDate(syncState.lastAttemptedAt)}</p>
          <p>Last synced: {formatDate(syncState.lastSuccessAt)}</p>
          <p>Conflicts resolved: {syncState.lastConflictResolvedCount ?? 0}</p>
          {syncState.lastError ? <p className="error">Error: {syncState.lastError}</p> : null}
          <button onClick={() => void onSyncNow()} disabled={busy || syncState.state === "syncing"}>
            {busy || syncState.state === "syncing" ? "Syncing..." : "Sync Now"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
