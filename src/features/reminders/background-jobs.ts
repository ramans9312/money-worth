import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";

export const BANK_SYNC_TASK = "moneyworth-bank-sync-v1";
export interface BackgroundJobs {
  supported: boolean;
  schedule: () => Promise<boolean>;
  cancel: () => Promise<void>;
}
export const backgroundJobs: BackgroundJobs = {
  supported: Platform.OS === "android",
  async schedule() {
    if (!(await TaskManager.isAvailableAsync())) return false;
    if (
      (await BackgroundTask.getStatusAsync()) !==
      BackgroundTask.BackgroundTaskStatus.Available
    )
      return false;
    if (!(await TaskManager.isTaskRegisteredAsync(BANK_SYNC_TASK))) {
      await BackgroundTask.registerTaskAsync(BANK_SYNC_TASK, {
        minimumInterval: 12 * 60,
      });
    }
    return true;
  },
  async cancel() {
    if (await TaskManager.isTaskRegisteredAsync(BANK_SYNC_TASK))
      await BackgroundTask.unregisterTaskAsync(BANK_SYNC_TASK);
  },
};
