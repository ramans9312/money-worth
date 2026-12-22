import { initializeDatabase } from "@/db/database";
import { testDatabase } from "@/db/test-database";
import { createAppProfile } from "@/features/settings/repository";
import { saveReviewReminder } from "@/features/reminders/repository";
import { getBackgroundSyncStatus, runBackgroundSync } from "./background-sync";
import {
  refreshAccounts,
  recoverInterruptedImports,
  syncTransactions,
  type FeedClient,
} from "./importer";
import {
  listAccounts,
  listReviewTransactions,
  setAccountSelected,
  setDecisions,
} from "./repository";
import { claimImport, releaseImport, renewImport } from "./import-lock";
import type { SourceRecord } from "./normalise";

jest.mock("expo-crypto", () => ({
  randomUUID: () => require("node:crypto").randomUUID(),
}));
const now = new Date("2026-10-09T00:00:00Z");
const later = (days: number) => new Date(now.getTime() + days * 86400000);
const purchase = (id: string, extra = {}) => ({
  transactionId: id,
  accountId: "a",
  amount: "-36.50",
  currency: "AUD",
  description: id,
  status: "POSTED",
  transactionDate: "2026-10-09",
  ...extra,
});
async function fixture() {
  const { db, sqlite } = testDatabase();
  await initializeDatabase(db);
  await createAppProfile(db, "AUD", "en-AU");
  await saveReviewReminder(db, { enabled: true, hour: 19, minute: 0 });
  let rows: SourceRecord[] = [purchase("Fresco")];
  let fail = false;
  const get = jest.fn(async (path: string) => {
    if (path.startsWith("/v1/banking/accounts?"))
      return {
        data: ["a", "b"].map((id) => ({
          accountId: id,
          displayName: id,
          currency: "AUD",
          providerName: "Commonwealth Bank",
        })),
        next: null,
      };
    if (fail) throw new Error("Synthetic network failure");
    return { data: rows, next: null };
  });
  const feed: FeedClient = {
    resource: "https://api.openfeed.example",
    grants: async () => ["fixture-grant"],
    get,
  };
  await refreshAccounts(db, feed);
  await setAccountSelected(
    db,
    (await listAccounts(db)).find((a) => a.external_id === "a")!.id,
    true,
  );
  const alerts = {
    permission: jest.fn(async (_request: boolean) => true),
    synced: jest.fn(async (_count: number, _days: number) => undefined),
  };
  return {
    db,
    sqlite,
    feed,
    get,
    alerts,
    rows: (next: SourceRecord[]) => {
      rows = next;
    },
    fail: () => {
      fail = true;
    },
  };
}

it("imports selected accounts incrementally and alerts once for an unchanged review queue across restarts", async () => {
  const f = await fixture();
  try {
    expect(await runBackgroundSync(f.db, f.feed, f.alerts, { now })).toBe(
      "success",
    );
    expect(f.alerts.permission).toHaveBeenCalledWith(false);
    expect(f.alerts.synced).toHaveBeenCalledWith(1, 2557);
    expect(
      f.get.mock.calls
        .filter(([p]) => p.includes("/transactions"))
        .every(([p]) => p.includes("/a/transactions")),
    ).toBe(true);
    expect(
      await runBackgroundSync(f.db, f.feed, f.alerts, { now: later(1) }),
    ).toBe("success");
    expect(f.alerts.synced).toHaveBeenCalledTimes(1);
    f.rows([purchase("Fresco"), purchase("New purchase")]);
    await runBackgroundSync(f.db, f.feed, f.alerts, { now: later(2) });
    expect(f.alerts.synced).toHaveBeenLastCalledWith(2, 2557);
    expect((await getBackgroundSyncStatus(f.db))?.status).toBe("success");
  } finally {
    f.sqlite.close();
  }
});

it("stays quiet for already reviewed expenses, income and cancelled items", async () => {
  const f = await fixture();
  try {
    await syncTransactions(f.db, f.feed, { mode: "incremental", now });
    await setDecisions(
      f.db,
      [(await listReviewTransactions(f.db))[0].id],
      "none",
    );
    f.rows([
      purchase("Fresco"),
      purchase("Income", { amount: "100.00" }),
      purchase("Cancelled", { status: "CANCELLED" }),
    ]);
    await runBackgroundSync(f.db, f.feed, f.alerts, { now: later(1) });
    expect(f.alerts.synced).not.toHaveBeenCalled();
  } finally {
    f.sqlite.close();
  }
});

it("does not claim success or send alerts after failed or cancelled imports", async () => {
  const f = await fixture();
  try {
    f.fail();
    expect(await runBackgroundSync(f.db, f.feed, f.alerts, { now })).toBe(
      "failed",
    );
    expect((await getBackgroundSyncStatus(f.db))?.last_success_at).toBeNull();
    expect(f.alerts.synced).not.toHaveBeenCalled();
    const controller = new AbortController();
    controller.abort();
    expect(
      await runBackgroundSync(f.db, f.feed, f.alerts, {
        now: later(1),
        signal: controller.signal,
      }),
    ).toBe("failed");
    expect(f.alerts.synced).not.toHaveBeenCalled();
  } finally {
    f.sqlite.close();
  }
});

it("keeps importing without permission and can notify the unseen queue later", async () => {
  const f = await fixture();
  try {
    f.alerts.permission.mockResolvedValue(false);
    expect(await runBackgroundSync(f.db, f.feed, f.alerts, { now })).toBe(
      "success",
    );
    expect(f.alerts.synced).not.toHaveBeenCalled();
    f.alerts.permission.mockResolvedValue(true);
    await runBackgroundSync(f.db, f.feed, f.alerts, { now: later(1) });
    expect(f.alerts.synced).toHaveBeenCalledTimes(1);
    await saveReviewReminder(f.db, { enabled: false, hour: 19, minute: 0 });
    const calls = f.get.mock.calls.length;
    expect(
      await runBackgroundSync(f.db, f.feed, f.alerts, { now: later(2) }),
    ).toBe("skipped");
    expect(f.get).toHaveBeenCalledTimes(calls);
  } finally {
    f.sqlite.close();
  }
});

it("keeps a successful account import but withholds success alerts when another account fails", async () => {
  const f = await fixture();
  try {
    await setAccountSelected(
      f.db,
      (await listAccounts(f.db)).find((a) => a.external_id === "b")!.id,
      true,
    );
    const originalGet = f.get.getMockImplementation()!;
    f.get.mockImplementation(async (path) => {
      if (path.includes("/b/transactions"))
        throw new Error("Second account unavailable");
      return originalGet(path);
    });
    expect(await runBackgroundSync(f.db, f.feed, f.alerts, { now })).toBe(
      "failed",
    );
    expect(await listReviewTransactions(f.db)).toHaveLength(1);
    expect(f.alerts.synced).not.toHaveBeenCalled();
    expect((await getBackgroundSyncStatus(f.db))?.last_success_at).toBeNull();
  } finally {
    f.sqlite.close();
  }
});

it("does not acknowledge an alert that failed to deliver", async () => {
  const f = await fixture();
  try {
    f.alerts.synced.mockRejectedValueOnce(
      new Error("Notification service unavailable"),
    );
    expect(await runBackgroundSync(f.db, f.feed, f.alerts, { now })).toBe(
      "failed",
    );
    expect((await getBackgroundSyncStatus(f.db))?.notified_queue).toBe("[]");
    await runBackgroundSync(f.db, f.feed, f.alerts, { now: later(1) });
    expect(f.alerts.synced).toHaveBeenCalledTimes(2);
  } finally {
    f.sqlite.close();
  }
});

it("keeps recovery and another runtime from interrupting a live import, and recovers expired leases", async () => {
  const f = await fixture();
  try {
    const owner = await claimImport(f.db);
    expect(owner).not.toBeNull();
    expect(await claimImport(f.db)).toBeNull();
    await f.db.runAsync(
      "INSERT INTO bank_import_runs(id,account_id,started_at,from_on,to_on,mode,status) VALUES('active',?,'2026-10-09T00:00:00Z','2026-10-01','2026-10-09','incremental','running')",
      (await listAccounts(f.db))[0].id,
    );
    await f.db.runAsync(
      "INSERT INTO bank_import_staging(run_id,external_id,payload) VALUES('active','purchase','{}')",
    );
    await recoverInterruptedImports(f.db);
    expect(
      await f.db.getFirstAsync(
        "SELECT COUNT(*) AS total FROM bank_import_staging",
      ),
    ).toEqual({ total: 1 });
    await expect(
      syncTransactions(f.db, f.feed, { mode: "incremental", now }),
    ).rejects.toThrow("already running");
    await releaseImport(f.db, owner!);
    const expired = await claimImport(f.db, Date.now() - 360000);
    const current = await claimImport(f.db);
    expect(current).not.toBeNull();
    await expect(renewImport(f.db, expired!)).rejects.toThrow("interrupted");
    await releaseImport(f.db, expired!);
    expect(await claimImport(f.db)).toBeNull();
    await releaseImport(f.db, current!);
    await recoverInterruptedImports(f.db);
    expect(
      await f.db.getFirstAsync(
        "SELECT COUNT(*) AS total FROM bank_import_staging",
      ),
    ).toEqual({ total: 0 });
  } finally {
    f.sqlite.close();
  }
});
