import type { SQLiteDatabase } from "expo-sqlite";

export interface ReviewReminderPreferences {
  enabled: boolean;
  hour: number;
  minute: number;
}

export const DEFAULT_REVIEW_REMINDER: ReviewReminderPreferences = {
  enabled: false,
  hour: 19,
  minute: 0,
};

export function validateReminder(preferences: ReviewReminderPreferences) {
  if (
    !Number.isInteger(preferences.hour) ||
    preferences.hour < 0 ||
    preferences.hour > 23 ||
    !Number.isInteger(preferences.minute) ||
    preferences.minute < 0 ||
    preferences.minute > 59
  ) {
    throw new Error("Choose a valid reminder time.");
  }
}

export function reminderTime(preferences: ReviewReminderPreferences) {
  return `${String(preferences.hour).padStart(2, "0")}:${String(preferences.minute).padStart(2, "0")}`;
}

export function parseReminderTime(time: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error("Enter a time in HH:MM format, for example 19:00.");
  }
  const [hour, minute] = time.split(":").map(Number);
  return { hour, minute };
}

export async function getReviewReminder(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{
    enabled: number;
    hour: number;
    minute: number;
  }>(
    "SELECT enabled,hour,minute FROM device_review_reminder WHERE singleton_id=1",
  );
  return row
    ? { enabled: row.enabled === 1, hour: row.hour, minute: row.minute }
    : { ...DEFAULT_REVIEW_REMINDER };
}

export async function saveReviewReminder(
  db: SQLiteDatabase,
  preferences: ReviewReminderPreferences,
) {
  validateReminder(preferences);
  await db.runAsync(
    `INSERT OR REPLACE INTO device_review_reminder(singleton_id,enabled,hour,minute)
     VALUES(1,?,?,?)`,
    preferences.enabled ? 1 : 0,
    preferences.hour,
    preferences.minute,
  );
}
