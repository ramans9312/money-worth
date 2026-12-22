import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { backgroundJobs, BANK_SYNC_TASK } from "./background-jobs";
jest.mock("expo-background-task", () => ({
  BackgroundTaskStatus: { Available: 2, Restricted: 1 },
  getStatusAsync: jest.fn(async () => 2),
  registerTaskAsync: jest.fn(async () => undefined),
  unregisterTaskAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-task-manager", () => ({
  isAvailableAsync: jest.fn(async () => true),
  isTaskRegisteredAsync: jest.fn(async () => false),
}));
beforeEach(() => jest.clearAllMocks());
it("registers a 12-hour task only once without postponing it on every app open", async () => {
  expect(await backgroundJobs.schedule()).toBe(true);
  expect(BackgroundTask.registerTaskAsync).toHaveBeenCalledWith(
    BANK_SYNC_TASK,
    { minimumInterval: 720 },
  );
  jest.mocked(TaskManager.isTaskRegisteredAsync).mockResolvedValueOnce(true);
  await backgroundJobs.schedule();
  expect(BackgroundTask.registerTaskAsync).toHaveBeenCalledTimes(1);
});
it("reports unavailable tasks and unregisters only its own job", async () => {
  jest.mocked(TaskManager.isAvailableAsync).mockResolvedValueOnce(false);
  expect(await backgroundJobs.schedule()).toBe(false);
  expect(BackgroundTask.registerTaskAsync).not.toHaveBeenCalled();
  jest.mocked(TaskManager.isTaskRegisteredAsync).mockResolvedValueOnce(true);
  await backgroundJobs.cancel();
  expect(BackgroundTask.unregisterTaskAsync).toHaveBeenCalledWith(
    BANK_SYNC_TASK,
  );
});
