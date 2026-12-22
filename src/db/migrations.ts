import type { SQLiteDatabase } from "expo-sqlite";
import {
  BANKING_MIGRATION,
  BANKING_RECONCILIATION_MIGRATION,
  BANKING_SCOPE_MIGRATION,
  BANKING_RULES_MIGRATION,
  BANKING_DISCRETIONARY_RULES_MIGRATION,
} from "@/features/banking/schema";

const MIGRATION_1 = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_settings (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK (singleton_id = 1),
  device_id TEXT NOT NULL,
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'light', 'dark')),
  onboarding_complete INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_complete IN (0, 1))
);

CREATE TABLE IF NOT EXISTS app_profile (
  id TEXT PRIMARY KEY NOT NULL,
  base_currency TEXT NOT NULL CHECK (length(base_currency) = 3),
  locale TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transaction_categories (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  color TEXT NOT NULL,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_labels (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  category_id TEXT NOT NULL REFERENCES transaction_categories(id),
  payment_label_id TEXT REFERENCES payment_labels(id),
  occurred_at TEXT NOT NULL,
  occurred_on TEXT NOT NULL CHECK (length(occurred_on) = 10),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS net_worth_categories (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('asset', 'liability')),
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  color TEXT NOT NULL,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS net_worth_items (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('asset', 'liability')),
  category_id TEXT NOT NULL REFERENCES net_worth_categories(id),
  name TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS net_worth_value_history (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES net_worth_items(id),
  value_minor INTEGER NOT NULL CHECK (value_minor >= 0),
  effective_at TEXT NOT NULL,
  effective_on TEXT NOT NULL CHECK (length(effective_on) = 10),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS net_worth_status_history (
  id TEXT PRIMARY KEY NOT NULL,
  item_id TEXT NOT NULL REFERENCES net_worth_items(id),
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  effective_at TEXT NOT NULL,
  effective_on TEXT NOT NULL CHECK (length(effective_on) = 10),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transactions_month ON transactions(occurred_on, deleted_at);
CREATE INDEX IF NOT EXISTS idx_transactions_category ON transactions(category_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_values_item_date ON net_worth_value_history(item_id, effective_at, deleted_at);
CREATE INDEX IF NOT EXISTS idx_status_item_date ON net_worth_status_history(item_id, effective_at, deleted_at);
CREATE INDEX IF NOT EXISTS idx_items_category ON net_worth_items(category_id, deleted_at);

INSERT OR IGNORE INTO transaction_categories VALUES
('11111111-1111-4111-8111-111111111101','expense','Groceries','🛒','#F59E0B',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('11111111-1111-4111-8111-111111111102','expense','Transport','🚗','#3B82F6',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('11111111-1111-4111-8111-111111111103','expense','Home','🏠','#8B5CF6',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('11111111-1111-4111-8111-111111111104','expense','Leisure','🎟️','#EC4899',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('11111111-1111-4111-8111-111111111105','expense','Other','•••','#64748B',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('11111111-1111-4111-8111-111111111106','income','Salary','💼','#10B981',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('11111111-1111-4111-8111-111111111107','income','Other income','＋','#14B8A6',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed');

INSERT OR IGNORE INTO net_worth_categories VALUES
('22222222-2222-4222-8222-222222222201','asset','Cash','💵','#10B981',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('22222222-2222-4222-8222-222222222202','asset','Investments','📈','#3B82F6',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('22222222-2222-4222-8222-222222222203','asset','Property','🏡','#8B5CF6',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('22222222-2222-4222-8222-222222222204','asset','Other assets','◆','#14B8A6',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('22222222-2222-4222-8222-222222222205','liability','Mortgage','🏦','#EF4444',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('22222222-2222-4222-8222-222222222206','liability','Loans','📄','#F97316',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed'),
('22222222-2222-4222-8222-222222222207','liability','Credit cards','💳','#EC4899',NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z',NULL,1,'seed');
`;

const MIGRATION_2 = `
CREATE TABLE IF NOT EXISTS expenditure_budgets (
  id TEXT PRIMARY KEY NOT NULL,
  month TEXT NOT NULL CHECK (length(month) = 7),
  scope TEXT NOT NULL CHECK (scope IN ('overall', 'category')),
  category_id TEXT REFERENCES transaction_categories(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL,
  CHECK (
    (scope = 'overall' AND category_id IS NULL) OR
    (scope = 'category' AND category_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_expenditure_budget_overall
  ON expenditure_budgets(month)
  WHERE scope = 'overall' AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_expenditure_budget_category
  ON expenditure_budgets(month, category_id)
  WHERE scope = 'category' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_expenditure_budgets_month
  ON expenditure_budgets(month, deleted_at);

CREATE TABLE IF NOT EXISTS net_worth_goals (
  id TEXT PRIMARY KEY NOT NULL,
  goal_key TEXT NOT NULL DEFAULT 'net_worth' CHECK (goal_key = 'net_worth'),
  target_amount_minor INTEGER NOT NULL CHECK (target_amount_minor > 0),
  target_on TEXT CHECK (target_on IS NULL OR length(target_on) = 10),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  modified_by_device_id TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_net_worth_goal_active
  ON net_worth_goals(goal_key)
  WHERE deleted_at IS NULL;
`;

export async function migrateDatabase(db: SQLiteDatabase): Promise<void> {
  await db.execAsync("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  const row = await db.getFirstAsync<{ user_version: number }>(
    "PRAGMA user_version",
  );
  const currentVersion = row?.user_version ?? 0;

  if (currentVersion > 9) {
    throw new Error(
      `Database version ${currentVersion} is newer than this app supports.`,
    );
  }

  if (currentVersion < 1) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_1);
      await transaction.runAsync(
        "INSERT OR REPLACE INTO schema_migrations(version, applied_at) VALUES (?, ?)",
        1,
        new Date().toISOString(),
      );
      await transaction.execAsync("PRAGMA user_version = 1");
    });
  }

  if (currentVersion < 2) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(MIGRATION_2);
      await transaction.runAsync(
        "INSERT OR REPLACE INTO schema_migrations(version, applied_at) VALUES (?, ?)",
        2,
        new Date().toISOString(),
      );
      await transaction.execAsync("PRAGMA user_version = 2");
    });
  }
  if (currentVersion < 3) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(BANKING_MIGRATION);
      await transaction.runAsync(
        "INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)",
        3,
        new Date().toISOString(),
      );
      await transaction.execAsync("PRAGMA user_version = 3");
    });
  }
  if (currentVersion < 4) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(BANKING_RECONCILIATION_MIGRATION);
      await transaction.runAsync(
        "INSERT INTO schema_migrations(version,applied_at) VALUES(4,?)",
        new Date().toISOString(),
      );
      await transaction.execAsync("PRAGMA user_version=4");
    });
  }
  if (currentVersion < 5) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(BANKING_SCOPE_MIGRATION);
      await transaction.runAsync(
        "INSERT INTO schema_migrations(version,applied_at) VALUES(5,?)",
        new Date().toISOString(),
      );
      await transaction.execAsync("PRAGMA user_version=5");
    });
  }
  if (currentVersion < 6) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(BANKING_RULES_MIGRATION);
      await transaction.runAsync(
        "INSERT INTO schema_migrations(version,applied_at) VALUES(6,?)",
        new Date().toISOString(),
      );
      await transaction.execAsync("PRAGMA user_version=6");
    });
  }
  if (currentVersion < 7) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(BANKING_DISCRETIONARY_RULES_MIGRATION);
      await transaction.runAsync(
        "INSERT INTO schema_migrations(version,applied_at) VALUES(7,?)",
        new Date().toISOString(),
      );
      await transaction.execAsync("PRAGMA user_version=7");
    });
  }
  if (currentVersion < 8) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(`
        CREATE TABLE IF NOT EXISTS device_review_reminder (
          singleton_id INTEGER PRIMARY KEY CHECK (singleton_id=1),
          enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
          hour INTEGER NOT NULL DEFAULT 19 CHECK (hour BETWEEN 0 AND 23),
          minute INTEGER NOT NULL DEFAULT 0 CHECK (minute BETWEEN 0 AND 59)
        );
        INSERT OR IGNORE INTO device_review_reminder(singleton_id,enabled,hour,minute)
          VALUES(1,0,19,0);
      `);
      await transaction.runAsync(
        "INSERT OR REPLACE INTO schema_migrations(version,applied_at) VALUES(8,?)",
        new Date().toISOString(),
      );
      await transaction.execAsync("PRAGMA user_version=8");
    });
  }
  if (currentVersion < 9) {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(`
        CREATE TABLE IF NOT EXISTS device_bank_sync (
          singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
          last_attempt_at TEXT, last_success_at TEXT,
          status TEXT NOT NULL DEFAULT 'never', error TEXT,
          notified_queue TEXT NOT NULL DEFAULT '[]'
        );
        INSERT OR IGNORE INTO device_bank_sync(singleton_id) VALUES(1);
        CREATE TABLE IF NOT EXISTS bank_import_lock (
          singleton_id INTEGER PRIMARY KEY CHECK(singleton_id=1),
          owner TEXT NOT NULL, expires_at INTEGER NOT NULL
        );
      `);
      await transaction.runAsync(
        "INSERT OR REPLACE INTO schema_migrations(version,applied_at) VALUES(9,?)",
        new Date().toISOString(),
      );
      await transaction.execAsync("PRAGMA user_version=9");
    });
  }
}
