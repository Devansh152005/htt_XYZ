import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SyncStatus as CoreSyncStatus } from "@finideas/core";
import { SyncStatus } from "../components/SyncStatus";

function status(overrides: Partial<CoreSyncStatus> = {}): CoreSyncStatus {
  return {
    state: "idle",
    pending: 2,
    lastAttemptedAt: "2026-02-15T00:00:00.000Z",
    lastSuccessAt: "2026-02-15T00:01:00.000Z",
    lastConflictResolvedCount: 1,
    ...overrides,
  };
}

describe("SyncStatus", () => {
  it("renders summary widget", () => {
    const coreApi = {
      getSyncStatus: () => status(),
      syncNow: async () => ({ ok: true }),
    };

    render(<SyncStatus coreApi={coreApi} />);
    expect(screen.getByText(/Network:/)).toBeInTheDocument();
    expect(screen.getByText(/Sync: idle/)).toBeInTheDocument();
    expect(screen.getByText(/Pending: 2/)).toBeInTheDocument();
  });

  it("expands panel and shows details", async () => {
    const user = userEvent.setup();
    const coreApi = {
      getSyncStatus: () => status({ pending: 3 }),
      syncNow: async () => ({ ok: true }),
    };

    render(<SyncStatus coreApi={coreApi} />);
    await user.click(screen.getByLabelText("Open sync status panel"));

    expect(screen.getByRole("dialog", { name: "Sync status details" })).toBeInTheDocument();
    expect(screen.getByText(/Last attempt:/)).toBeInTheDocument();
    expect(screen.getByText(/Last synced:/)).toBeInTheDocument();
    expect(screen.getByText(/Conflicts resolved:/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sync Now" })).toBeInTheDocument();
  });
});
