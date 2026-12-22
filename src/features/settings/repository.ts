import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { getDeviceId } from "@/db/database";
import type { AppProfile, ThemePreference } from "@/shared/models";

interface ProfileRow {
  id: string;
  base_currency: string;
  locale: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
  modified_by_device_id: string;
}

function mapProfile(row: ProfileRow): AppProfile {
  return {
    id: row.id,
    baseCurrency: row.base_currency,
    locale: row.locale,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    version: row.version,
    modifiedByDeviceId: row.modified_by_device_id,
  };
}

export async function getAppProfile(
  db: SQLiteDatabase,
): Promise<AppProfile | null> {
  const row = await db.getFirstAsync<ProfileRow>(
    "SELECT * FROM app_profile WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1",
  );
  return row ? mapProfile(row) : null;
}

export async function createAppProfile(
  db: SQLiteDatabase,
  baseCurrency: string,
  locale: string,
): Promise<AppProfile> {
  const deviceId = await getDeviceId(db);
  const id = randomUUID();
  const now = new Date().toISOString();
  const normalizedCurrency = baseCurrency.trim().toUpperCase();

  await db.withExclusiveTransactionAsync(async (transaction) => {
    await transaction.runAsync("DELETE FROM app_profile");
    await transaction.runAsync(
      `INSERT INTO app_profile(
        id, base_currency, locale, created_at, updated_at, deleted_at, version, modified_by_device_id
      ) VALUES (?, ?, ?, ?, ?, NULL, 1, ?)`,
      id,
      normalizedCurrency,
      locale,
      now,
      now,
      deviceId,
    );
    await transaction.runAsync(
      "UPDATE device_settings SET onboarding_complete = 1 WHERE singleton_id = 1",
    );
  });

  const profile = await getAppProfile(db);
  if (!profile) throw new Error("Failed to create the application profile.");
  return profile;
}

export async function getThemePreference(
  db: SQLiteDatabase,
): Promise<ThemePreference> {
  const row = await db.getFirstAsync<{ theme: ThemePreference }>(
    "SELECT theme FROM device_settings WHERE singleton_id = 1",
  );
  return row?.theme ?? "system";
}

export async function setThemePreference(
  db: SQLiteDatabase,
  preference: ThemePreference,
): Promise<void> {
  await db.runAsync(
    "UPDATE device_settings SET theme = ? WHERE singleton_id = 1",
    preference,
  );
}

export async function clearAllFinancialData(db: SQLiteDatabase): Promise<void> {
  await db.withExclusiveTransactionAsync(async (transaction) => {
    await transaction.execAsync(`
      DELETE FROM bank_import_staging;
      DELETE FROM bank_import_runs;
      DELETE FROM bank_reconciliation_suggestions;
      DELETE FROM bank_sync_coverage;
      DELETE FROM transaction_reviews;
      DELETE FROM bank_transactions;
      DELETE FROM bank_sync_state;
      DELETE FROM bank_accounts;
      DELETE FROM bank_connections;
      DELETE FROM discretionary_budgets;
      UPDATE banking_preferences SET include_manual=1 WHERE id=1;
      DELETE FROM expenditure_budgets;
      DELETE FROM net_worth_goals;
      DELETE FROM net_worth_status_history;
      DELETE FROM net_worth_value_history;
      DELETE FROM net_worth_items;
      DELETE FROM transactions;
      DELETE FROM payment_labels;
      DELETE FROM app_profile;
      UPDATE transaction_categories
        SET archived_at = NULL, deleted_at = NULL
        WHERE modified_by_device_id = 'seed';
      DELETE FROM transaction_categories WHERE modified_by_device_id <> 'seed';
      UPDATE net_worth_categories
        SET archived_at = NULL, deleted_at = NULL
        WHERE modified_by_device_id = 'seed';
      DELETE FROM net_worth_categories WHERE modified_by_device_id <> 'seed';
      UPDATE device_settings SET onboarding_complete = 0 WHERE singleton_id = 1;
      UPDATE device_review_reminder SET enabled = 0 WHERE singleton_id = 1;
      UPDATE device_bank_sync SET status='never',last_attempt_at=NULL,last_success_at=NULL,error=NULL,notified_queue='[]' WHERE singleton_id=1;
    `);
  });
}
