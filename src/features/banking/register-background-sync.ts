import { Platform } from "react-native";
import * as TaskManager from "expo-task-manager";
import * as BackgroundTask from "expo-background-task";
import { openDatabaseAsync } from "expo-sqlite";
import { DATABASE_NAME } from "@/db/database";
import { BANK_SYNC_TASK } from "@/features/reminders/background-jobs";
import { reminderNotifications } from "@/features/reminders/notifications";
import { bankingAvailable, bankingClient } from "./client";
import { runBackgroundSync } from "./background-sync";
import { refreshDiscretionaryWidgets } from "./widget-sync";

if (Platform.OS === "android") {
  TaskManager.defineTask(BANK_SYNC_TASK, async () => {
    // Unconfigured public builds never attempt a bank import.
    if (!bankingAvailable) return BackgroundTask.BackgroundTaskResult.Success;
    const db = await openDatabaseAsync(DATABASE_NAME, {
      useNewConnection: true,
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 110_000);
    try {
      // Upgrades belong to the foreground app, never a headless task.
      const schema = await db.getFirstAsync<{ user_version: number }>(
        "PRAGMA user_version",
      );
      if (schema?.user_version !== 9)
        return BackgroundTask.BackgroundTaskResult.Success;
      await db.execAsync("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;");
      const result = await runBackgroundSync(
        db,
        bankingClient,
        reminderNotifications,
        { signal: controller.signal },
      );
      if (result === "success")
        await refreshDiscretionaryWidgets().catch(() => undefined);
      return result === "failed"
        ? BackgroundTask.BackgroundTaskResult.Failed
        : BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    } finally {
      clearTimeout(timeout);
      await db.closeAsync();
    }
  });
}
