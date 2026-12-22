import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { Platform } from "react-native";

import { migrateDatabase } from "./migrations";

export async function initializeDatabase(db: SQLiteDatabase): Promise<void> {
  // Expo's web SQLite driver has no exclusive-connection transaction method.
  // The development preview serialises writes on its single connection instead.
  if (Platform.OS === "web") {
    let queue = Promise.resolve();
    const raw = {
      execAsync: db.execAsync.bind(db),
      runAsync: db.runAsync.bind(db),
      getFirstAsync: db.getFirstAsync.bind(db),
      getAllAsync: db.getAllAsync.bind(db),
    };
    const enqueue = <T>(task: () => Promise<T>) => {
      const operation = queue.then(task);
      queue = operation.then(
        () => undefined,
        () => undefined,
      );
      return operation;
    };
    const transaction = Object.assign(Object.create(db), raw) as SQLiteDatabase;
    db.execAsync = (...args) => enqueue(() => raw.execAsync(...args));
    db.runAsync = ((...args: Parameters<typeof db.runAsync>) =>
      enqueue(() => raw.runAsync(...args))) as typeof db.runAsync;
    db.getFirstAsync = ((...args: Parameters<typeof db.getFirstAsync>) =>
      enqueue(() => raw.getFirstAsync(...args))) as typeof db.getFirstAsync;
    db.getAllAsync = ((...args: Parameters<typeof db.getAllAsync>) =>
      enqueue(() => raw.getAllAsync(...args))) as typeof db.getAllAsync;
    db.withExclusiveTransactionAsync = (task) =>
      enqueue(async () => {
        await raw.execAsync("BEGIN IMMEDIATE");
        try {
          await task(transaction as Parameters<typeof task>[0]);
          await raw.execAsync("COMMIT");
        } catch (error) {
          await raw.execAsync("ROLLBACK");
          throw error;
        }
      });
  }
  await migrateDatabase(db);
  const existing = await db.getFirstAsync<{ device_id: string }>(
    "SELECT device_id FROM device_settings WHERE singleton_id = 1",
  );
  if (!existing) {
    await db.runAsync(
      `INSERT INTO device_settings(singleton_id, device_id, theme, onboarding_complete)
       VALUES (1, ?, 'system', 0)`,
      randomUUID(),
    );
  }
}

export async function getDeviceId(db: SQLiteDatabase): Promise<string> {
  const row = await db.getFirstAsync<{ device_id: string }>(
    "SELECT device_id FROM device_settings WHERE singleton_id = 1",
  );
  if (!row) throw new Error("Device settings have not been initialized.");
  return row.device_id;
}

export const DATABASE_NAME = "moneyworth.db";
