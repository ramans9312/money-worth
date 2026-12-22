import { initializeDatabase } from "@/db/database";
import { testDatabase } from "@/db/test-database";
import { buildBackup, replaceFromBackup } from "@/features/backup/service";
import {
  clearAllFinancialData,
  createAppProfile,
} from "@/features/settings/repository";
import {
  DEFAULT_REVIEW_REMINDER,
  getReviewReminder,
  parseReminderTime,
  reminderTime,
  saveReviewReminder,
  type ReviewReminderPreferences,
} from "./repository";
import {
  ReviewReminderController,
  reminderTapKey,
  type ReminderNotifications,
} from "./service";

jest.mock("expo-crypto", () => ({
  // Jest hoists the factory, so resolve the Node helper inside it.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  randomUUID: () => require("node:crypto").randomUUID(),
}));
jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-sharing", () => ({}));

const enabled = { enabled: true, hour: 19, minute: 0 };

function setup() {
  let saved = { ...DEFAULT_REVIEW_REMINDER };
  const store = {
    read: jest.fn(async () => ({ ...saved })),
    write: jest.fn(async (next: ReviewReminderPreferences) => {
      saved = { ...next };
    }),
    hasProfile: jest.fn(async () => true),
  };
  const notifications: jest.Mocked<ReminderNotifications> = {
    supported: true,
    permission: jest.fn(async (_request: boolean): Promise<boolean> => true),
    cancelLegacy: jest.fn(async () => undefined),
    synced: jest.fn(
      async (_count: number, _days: number): Promise<void> => undefined,
    ),
    cancel: jest.fn(async () => undefined),
    test: jest.fn(async () => undefined),
  };
  const jobs = {
    supported: true,
    schedule: jest.fn(async () => true),
    cancel: jest.fn(async () => undefined),
  };
  return {
    controller: new ReviewReminderController(store, notifications, jobs),
    store,
    notifications,
    jobs,
  };
}

describe("background imports and review alerts", () => {
  it("starts off, removes old reminders and never prompts on launch", async () => {
    const { controller, notifications, jobs } = setup();
    expect((await controller.refresh()).status).toBe("off");
    expect(notifications.cancelLegacy).toHaveBeenCalled();
    expect(jobs.schedule).not.toHaveBeenCalled();
    expect(notifications.permission).not.toHaveBeenCalled();
    await controller.save(enabled);
    expect(notifications.permission).toHaveBeenLastCalledWith(true);
    await controller.refresh();
    expect(notifications.permission).toHaveBeenLastCalledWith(false);
    expect(notifications.synced).not.toHaveBeenCalled();
  });
  it("keeps importing when notifications are denied and resumes alerts when permission returns", async () => {
    const { controller, notifications, store, jobs } = setup();
    notifications.permission.mockResolvedValue(false);
    expect((await controller.save(enabled)).status).toBe("blocked");
    expect((await store.read()).enabled).toBe(true);
    expect(jobs.schedule).toHaveBeenCalled();
    notifications.permission.mockResolvedValue(true);
    expect((await controller.refresh()).status).toBe("scheduled");
  });
  it("surfaces restricted jobs, cancels on disable and never registers without a profile", async () => {
    const { controller, jobs, store } = setup();
    jobs.schedule.mockResolvedValue(false);
    expect((await controller.save(enabled)).status).toBe("restricted");
    expect((await store.read()).enabled).toBe(true);
    await controller.save({ ...enabled, enabled: false });
    expect(jobs.cancel).toHaveBeenCalledTimes(1);
    store.hasProfile.mockResolvedValue(false);
    await controller.save(enabled);
    expect(jobs.cancel).toHaveBeenCalledTimes(2);
  });
  it("serializes an enable awaiting permission with a later disable", async () => {
    const { controller, notifications, store, jobs } = setup();
    let release!: (value: boolean) => void;
    notifications.permission.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const enabling = controller.save(enabled);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(release).toBeDefined();
    const disabling = controller.save({ ...enabled, enabled: false });
    release(true);
    await Promise.all([enabling, disabling]);
    expect((await store.read()).enabled).toBe(false);
    expect(jobs.cancel).toHaveBeenCalledTimes(1);
  });
  it("restores the old job setting if persistence fails", async () => {
    const { controller, store, jobs } = setup();
    store.write.mockRejectedValueOnce(new Error("Disk full"));
    await expect(controller.save(enabled)).rejects.toThrow("Disk full");
    expect((await store.read()).enabled).toBe(false);
    expect(jobs.cancel).toHaveBeenCalledTimes(1);
  });
  it("does not start native jobs in browser previews", async () => {
    const { controller, notifications, jobs } = setup();
    notifications.supported = false;
    jobs.supported = false;
    expect((await controller.refresh()).status).toBe("unsupported");
    expect((await controller.save(enabled)).preferences.enabled).toBe(false);
    await expect(controller.sendTest()).rejects.toThrow("Android app");
    expect(jobs.schedule).not.toHaveBeenCalled();
  });
  it("uses explicit test alerts without claiming data was synced", async () => {
    const { controller, notifications } = setup();
    await controller.sendTest();
    expect(notifications.permission).toHaveBeenCalledWith(false);
    expect(notifications.test).toHaveBeenCalledTimes(1);
    expect(reminderTapKey({ identifier: "sync", date: 1 })).not.toBe(
      reminderTapKey({ identifier: "sync", date: 2 }),
    );
  });
  it("retains valid legacy time preferences without scheduling daily reminders", () => {
    expect(parseReminderTime("00:00")).toEqual({ hour: 0, minute: 0 });
    expect(reminderTime({ enabled: false, hour: 8, minute: 5 })).toBe("08:05");
  });
});

describe("device reminder preferences", () => {
  it("upgrades a version-7 database safely and preserves the choice on repeated initialization", async () => {
    const { db, sqlite } = testDatabase();
    try {
      await initializeDatabase(db);
      await createAppProfile(db, "AUD", "en-AU");
      const before = await buildBackup(db);
      sqlite.exec(
        "DROP TABLE device_review_reminder; DELETE FROM schema_migrations WHERE version=8; PRAGMA user_version=7;",
      );
      await initializeDatabase(db);
      expect(await getReviewReminder(db)).toEqual(DEFAULT_REVIEW_REMINDER);
      expect((await buildBackup(db)).data).toEqual(before.data);
      await saveReviewReminder(db, { ...enabled, hour: 8, minute: 15 });
      await initializeDatabase(db);
      expect(await getReviewReminder(db)).toEqual({
        ...enabled,
        hour: 8,
        minute: 15,
      });
      expect(await db.getFirstAsync("PRAGMA user_version")).toEqual({
        user_version: 9,
      });
    } finally {
      sqlite.close();
    }
  });

  it("keeps reminder settings on the target device during backup restore and disables them on data clear", async () => {
    const source = testDatabase(),
      target = testDatabase();
    try {
      for (const { db } of [source, target]) {
        await initializeDatabase(db);
        await createAppProfile(db, "AUD", "en-AU");
      }
      await saveReviewReminder(source.db, { ...enabled, hour: 8 });
      await saveReviewReminder(target.db, enabled);
      const backup = await buildBackup(source.db);
      expect(backup.data).not.toHaveProperty("device_review_reminder");
      await replaceFromBackup(target.db, backup);
      expect(await getReviewReminder(target.db)).toEqual(enabled);
      await clearAllFinancialData(target.db);
      expect(await getReviewReminder(target.db)).toEqual({
        ...enabled,
        enabled: false,
      });
    } finally {
      source.sqlite.close();
      target.sqlite.close();
    }
  });
});
