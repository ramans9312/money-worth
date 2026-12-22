// Node 22's SQLite engine exercises real transactions without replacing expo-sqlite in the app.
type SQLInputValue = string | number | bigint | null | Uint8Array;
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (path: string) => {
    exec: (sql: string) => void;
    prepare: (sql: string) => {
      run: (...params: SQLInputValue[]) => unknown;
      get: (...params: SQLInputValue[]) => unknown;
      all: (...params: SQLInputValue[]) => unknown[];
    };
    close: () => void;
  };
};
import type { SQLiteDatabase } from "expo-sqlite";
import { initializeDatabase } from "./database";
import { removeBankingSchema } from "./test-database";
import { createAppProfile } from "@/features/settings/repository";
import { createCategory } from "@/features/categories/repository";
import { createTransaction } from "@/features/expenditure/repository";
import {
  createNetWorthItem,
  getNetWorthInsights,
  recordNetWorthValue,
  archiveNetWorthItem,
  restoreNetWorthItem,
  updateNetWorthMetadata,
  rangeStart,
  saveNetWorthGoal,
} from "@/features/net-worth/repository";
import {
  backupSchema,
  buildBackup,
  replaceFromBackup,
} from "@/features/backup/service";

jest.mock("expo-crypto", () => ({
  randomUUID: () => require("node:crypto").randomUUID(),
}));
jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-sharing", () => ({}));

function testDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  const adapter = {
    execAsync: async (sql: string) => {
      sqlite.exec(sql);
    },
    runAsync: async (sql: string, ...parameters: SQLInputValue[]) =>
      sqlite.prepare(sql).run(...parameters.flat()),
    getFirstAsync: async (sql: string, ...parameters: SQLInputValue[]) =>
      sqlite.prepare(sql).get(...parameters.flat()) ?? null,
    getAllAsync: async (sql: string, ...parameters: SQLInputValue[]) =>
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

async function fixture(db: SQLiteDatabase) {
  await initializeDatabase(db);
  await createAppProfile(db, "AUD", "en-AU");
  const category = await createCategory(db, "net-worth", {
    kind: "asset",
    name: "Savings",
    icon: "S",
    color: "#137A52",
  });
  const expense = await createCategory(db, "transaction", {
    kind: "expense",
    name: "Food",
    icon: "F",
    color: "#137A52",
  });
  const item = await createNetWorthItem(db, {
    kind: "asset",
    categoryId: category.id,
    name: "Test savings",
    initialValueMinor: 100_000_000,
    effectiveAt: "2026-08-01T12:00:00Z",
    effectiveOn: "2026-08-01",
  });
  await recordNetWorthValue(db, item.id, {
    valueMinor: 100_300_000,
    effectiveAt: "2026-09-10T12:00:00Z",
    effectiveOn: "2026-09-10",
    note: "Synthetic update",
  });
  await createTransaction(db, {
    kind: "expense",
    categoryId: expense.id,
    amountMinor: 4599,
    occurredAt: "2026-09-10T12:00:00Z",
    occurredOn: "2026-09-10",
    note: "Synthetic expense",
    paymentLabel: "Card",
  });
  await saveNetWorthGoal(db, 150_000_000, null);
  return item;
}

describe("existing database and backup compatibility", () => {
  it("leaves every version-2 business record and device setting unchanged on repeated initialization", async () => {
    const { db, sqlite } = testDatabase();
    await fixture(db);
    const before = await buildBackup(db);
    const device = await db.getFirstAsync("SELECT * FROM device_settings");
    await initializeDatabase(db);
    await initializeDatabase(db);
    const after = await buildBackup(db);
    expect(after.data).toEqual(before.data);
    expect(after.profile).toEqual(before.profile);
    expect(await db.getFirstAsync("SELECT * FROM device_settings")).toEqual(
      device,
    );
    sqlite.close();
  });
  it("upgrades a populated version-1 database without replacing its records", async () => {
    const { db, sqlite } = testDatabase();
    await fixture(db);
    const before = await buildBackup(db);
    removeBankingSchema(sqlite);
    sqlite.exec(
      "DROP TABLE expenditure_budgets; DROP TABLE net_worth_goals; DELETE FROM schema_migrations WHERE version = 2; PRAGMA user_version = 1;",
    );
    await initializeDatabase(db);
    const after = await buildBackup(db);
    expect(after.profile).toEqual(before.profile);
    expect(after.data.transactions).toEqual(before.data.transactions);
    expect(after.data.net_worth_value_history).toEqual(
      before.data.net_worth_value_history,
    );
    expect(after.data.net_worth_status_history).toEqual(
      before.data.net_worth_status_history,
    );
    expect(after.data.net_worth_goals).toEqual([]);
    expect(await db.getFirstAsync("PRAGMA user_version")).toEqual({
      user_version: 9,
    });
    sqlite.close();
  });
  it.each([1, 2])(
    "restores a version %i backup and preserves device preferences",
    async (version) => {
      const source = testDatabase(),
        target = testDatabase();
      await fixture(source.db);
      await fixture(target.db);
      const exported = await buildBackup(source.db);
      const raw = JSON.parse(JSON.stringify(exported));
      raw.schemaVersion = version;
      if (version === 1) {
        delete raw.data.expenditure_budgets;
        delete raw.data.net_worth_goals;
      }
      const backup = backupSchema.parse(raw);
      const device = await target.db.getFirstAsync(
        "SELECT * FROM device_settings",
      );
      await replaceFromBackup(target.db, backup);
      const restored = await buildBackup(target.db);
      expect(restored.data).toEqual(backup.data);
      expect(restored.profile).toEqual(backup.profile);
      expect(
        await target.db.getFirstAsync("SELECT * FROM device_settings"),
      ).toEqual(device);
      source.sqlite.close();
      target.sqlite.close();
    },
  );
  it("rolls back a restore with broken relationships, and rejects invalid versions before mutation", async () => {
    const { db, sqlite } = testDatabase();
    await fixture(db);
    const before = await buildBackup(db);
    const invalid = JSON.parse(JSON.stringify(before));
    invalid.data.transactions[0].category_id =
      "00000000-0000-4000-8000-000000000001";
    await expect(replaceFromBackup(db, invalid)).rejects.toThrow();
    expect((await buildBackup(db)).data).toEqual(before.data);
    await expect(
      replaceFromBackup(db, {
        ...before,
        schemaVersion: 99,
      } as unknown as typeof before),
    ).rejects.toThrow();
    expect((await buildBackup(db)).data).toEqual(before.data);
    expect(() => backupSchema.parse({})).toThrow();
    sqlite.close();
  });
});

describe("range history and separate financial domains", () => {
  it("carries an opening balance into the range and uses the selected period for change", async () => {
    const { db, sqlite } = testDatabase();
    await fixture(db);
    const result = await getNetWorthInsights(db, "1M", "2026-09-14");
    expect(result.from).toBe("2026-08-14");
    expect(result.start.netWorthMinor).toBe(100_000_000);
    expect(result.end.netWorthMinor).toBe(100_300_000);
    expect(result.changeMinor).toBe(300_000);
    expect(result.changePercent).toBeCloseTo(0.003);
    expect(rangeStart("7D", "2026-09-14")).toBe("2026-09-08");
    sqlite.close();
  });
  it("does not invent a zero before tracking began, and handles no records", async () => {
    const { db, sqlite } = testDatabase();
    await initializeDatabase(db);
    expect((await getNetWorthInsights(db, "1M", "2026-09-14")).history).toEqual(
      [],
    );
    await fixture(db);
    const result = await getNetWorthInsights(db, "1Y", "2026-09-14");
    expect(result.sinceFirstRecord).toBe(true);
    expect(result.from).toBe("2026-08-01");
    expect(result.start.netWorthMinor).toBe(100_000_000);
    sqlite.close();
  });
  it("retains archive/restore steps without creating expenditure entries", async () => {
    const { db, sqlite } = testDatabase();
    const item = await fixture(db);
    const before = await buildBackup(db);
    await archiveNetWorthItem(
      db,
      item.id,
      "2026-09-11T12:00:00Z",
      "2026-09-11",
    );
    await restoreNetWorthItem(
      db,
      item.id,
      "2026-09-12T12:00:00Z",
      "2026-09-12",
    );
    const result = await getNetWorthInsights(db, "7D", "2026-09-14");
    expect(
      result.history.find((point) => point.date === "2026-09-11")
        ?.netWorthMinor,
    ).toBe(0);
    expect(result.end.netWorthMinor).toBe(100_300_000);
    expect((await buildBackup(db)).data.transactions).toEqual(
      before.data.transactions,
    );
    await updateNetWorthMetadata(db, item.id, {
      kind: "asset",
      categoryId: item.categoryId,
      name: "Renamed",
      note: "Details only",
    });
    expect((await buildBackup(db)).data.net_worth_value_history).toEqual(
      before.data.net_worth_value_history,
    );
    sqlite.close();
  });
});
