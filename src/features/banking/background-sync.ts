import type { SQLiteDatabase } from "expo-sqlite";
import { getAppProfile } from "@/features/settings/repository";
import { getReviewReminder } from "@/features/reminders/repository";
import {
  dueAccountIds,
  refreshAccounts,
  syncTransactions,
  type FeedClient,
} from "./importer";
import { listAccounts, listReviewTransactions } from "./repository";

export interface BackgroundSyncStatus {
  last_attempt_at: string | null;
  last_success_at: string | null;
  status: "never" | "running" | "success" | "failed" | "skipped";
  error: string | null;
  notified_queue: string;
}
export function getBackgroundSyncStatus(db: SQLiteDatabase) {
  return db.getFirstAsync<BackgroundSyncStatus>(
    "SELECT * FROM device_bank_sync WHERE singleton_id=1",
  );
}

interface SyncAlerts {
  permission: (request: boolean) => Promise<boolean>;
  synced: (count: number, days: number) => Promise<void>;
}

/** Runs with no mounted UI. Never prompts for consent or notification permission. */
export async function runBackgroundSync(
  db: SQLiteDatabase,
  client: FeedClient,
  alerts: SyncAlerts,
  options: { now?: Date; signal?: AbortSignal } = {},
): Promise<"success" | "failed" | "skipped"> {
  if (!(await getReviewReminder(db)).enabled || !(await getAppProfile(db)))
    return "skipped";
  const now = options.now ?? new Date();
  const claimed = await db.runAsync(
    `UPDATE device_bank_sync SET status='running',last_attempt_at=?,error=NULL
     WHERE singleton_id=1 AND (status<>'running' OR last_attempt_at<?)`,
    now.toISOString(),
    new Date(now.getTime() - 5 * 60_000).toISOString(),
  );
  if (!claimed.changes) return "skipped";
  try {
    const selected = (await listAccounts(db)).filter((a) => a.selected);
    if (!selected.length) {
      await db.runAsync(
        "UPDATE device_bank_sync SET status='skipped',error='Select bank accounts to import.' WHERE singleton_id=1",
      );
      return "skipped";
    }
    await refreshAccounts(db, client, undefined, options.signal);
    const available = (await listAccounts(db)).filter(
      (a) => a.selected && a.available,
    );
    if (available.length !== selected.length)
      throw new Error("Bank access needs attention.");
    const due = await dueAccountIds(db, now);
    if (!due.length) {
      await db.runAsync(
        "UPDATE device_bank_sync SET status='skipped',error=NULL WHERE singleton_id=1",
      );
      return "skipped";
    }
    const results = await syncTransactions(db, client, {
      mode: "incremental",
      accountIds: due,
      now,
      signal: options.signal,
    });
    if (
      results.length !== due.length ||
      results.some((result) => result.status !== "success")
    ) {
      throw new Error("Some accounts could not be imported.");
    }
    await db.runAsync(
      "UPDATE device_bank_sync SET last_success_at=?,error=NULL WHERE singleton_id=1",
      now.toISOString(),
    );
    // A user may have switched the feature off while the network request ran.
    if (!(await getReviewReminder(db)).enabled || options.signal?.aborted) {
      await db.runAsync(
        "UPDATE device_bank_sync SET status='success' WHERE singleton_id=1",
      );
      return "success";
    }
    const queue = [];
    for (let offset = 0; ; offset += 200) {
      const page = await listReviewTransactions(db, {
        state: "review",
        source: "bank",
        limit: 200,
        offset,
      });
      queue.push(...page);
      if (page.length < 200) break;
    }
    const tokens = queue.map((row) =>
      JSON.stringify([
        row.id,
        row.status,
        row.signed_minor,
        row.occurred_on,
        row.state,
        row.allocation_minor,
        row.needs_review,
      ]),
    );
    const stored = await getBackgroundSyncStatus(db);
    const previous = new Set<string>(
      JSON.parse(stored?.notified_queue ?? "[]"),
    );
    const newCount = tokens.filter((token) => !previous.has(token)).length;
    if (!queue.length) {
      await db.runAsync(
        "UPDATE device_bank_sync SET notified_queue='[]' WHERE singleton_id=1",
      );
    } else if (
      newCount &&
      (await alerts.permission(false)) &&
      (await getReviewReminder(db)).enabled &&
      !options.signal?.aborted
    ) {
      // Include all history in the tap destination so older backfilled items are visible.
      await alerts.synced(queue.length, 2557);
      await db.runAsync(
        "UPDATE device_bank_sync SET notified_queue=? WHERE singleton_id=1",
        JSON.stringify(tokens),
      );
    }
    await db.runAsync(
      "UPDATE device_bank_sync SET status='success' WHERE singleton_id=1",
    );
    return "success";
  } catch {
    // Don't put bank payloads, auth errors or identifiers on the lock screen.
    await db.runAsync(
      "UPDATE device_bank_sync SET status='failed',error=? WHERE singleton_id=1",
      "Background import or review alert could not finish. Open Bank accounts to retry and check the connection.",
    );
    return "failed";
  }
}
