// Test-only adapter: Node's SQLite engine exercises actual constraints/transactions.
import type { SQLiteDatabase } from "expo-sqlite";
type Value = string | number | bigint | null | Uint8Array;
const { DatabaseSync } = require("node:sqlite");
export function testDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  const adapter = {
    execAsync: async (sql: string) => sqlite.exec(sql),
    runAsync: async (sql: string, ...parameters: Value[]) =>
      sqlite.prepare(sql).run(...parameters.flat()),
    getFirstAsync: async (sql: string, ...parameters: Value[]) =>
      sqlite.prepare(sql).get(...parameters.flat()) ?? null,
    getAllAsync: async (sql: string, ...parameters: Value[]) =>
      sqlite.prepare(sql).all(...parameters.flat()),
    withExclusiveTransactionAsync: async (
      task: (db: SQLiteDatabase) => Promise<void>,
    ) => {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        await task(adapter as unknown as SQLiteDatabase);
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { db: adapter as unknown as SQLiteDatabase, sqlite };
}

export function removeBankingSchema(sqlite: { exec: (sql: string) => void }) {
  sqlite.exec(`DROP VIEW financial_transactions; DROP VIEW review_transactions; DROP VIEW all_review_transactions;
    DROP TABLE aggregate_exclusion_rules; DROP TABLE discretionary_rules;
    DROP TABLE bank_reconciliation_suggestions; DROP TABLE bank_sync_coverage;
    DROP TABLE bank_import_staging;DROP TABLE bank_import_runs;DROP TABLE bank_sync_state;
    DROP TABLE transaction_reviews;DROP TABLE bank_transactions;DROP TABLE bank_accounts;
    DROP TABLE bank_connections;DROP TABLE discretionary_budgets;DROP TABLE banking_preferences;
    DELETE FROM schema_migrations WHERE version>=3;`);
}
