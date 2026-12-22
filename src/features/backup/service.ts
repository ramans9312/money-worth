import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { SQLiteDatabase } from "expo-sqlite";
import { z } from "zod";
import { bankingBackupShape } from "@/features/banking/backup-schema";
import { validateRefundAllocations } from "@/features/banking/repository";

const metadataShape = {
  id: z.string().uuid(),
  created_at: z.string().min(1),
  updated_at: z.string().min(1),
  deleted_at: z.string().nullable(),
  version: z.number().int().positive(),
  modified_by_device_id: z.string().min(1),
};

const profileSchema = z.object({
  ...metadataShape,
  base_currency: z.string().length(3),
  locale: z.string().min(1),
});

const transactionCategorySchema = z.object({
  ...metadataShape,
  kind: z.enum(["income", "expense"]),
  name: z.string().min(1),
  icon: z.string(),
  color: z.string().min(1),
  archived_at: z.string().nullable(),
});

const paymentLabelSchema = z.object({
  ...metadataShape,
  name: z.string().min(1),
  archived_at: z.string().nullable(),
});

const transactionSchema = z.object({
  ...metadataShape,
  kind: z.enum(["income", "expense"]),
  amount_minor: z.number().int().positive(),
  category_id: z.string().uuid(),
  payment_label_id: z.string().uuid().nullable(),
  occurred_at: z.string().min(1),
  occurred_on: z.string().length(10),
  note: z.string().nullable(),
});

const netWorthCategorySchema = z.object({
  ...metadataShape,
  kind: z.enum(["asset", "liability"]),
  name: z.string().min(1),
  icon: z.string(),
  color: z.string().min(1),
  archived_at: z.string().nullable(),
});

const netWorthItemSchema = z.object({
  ...metadataShape,
  kind: z.enum(["asset", "liability"]),
  category_id: z.string().uuid(),
  name: z.string().min(1),
  note: z.string().nullable(),
});

const netWorthValueSchema = z.object({
  ...metadataShape,
  item_id: z.string().uuid(),
  value_minor: z.number().int().nonnegative(),
  effective_at: z.string().min(1),
  effective_on: z.string().length(10),
  note: z.string().nullable(),
});

const netWorthStatusSchema = z.object({
  ...metadataShape,
  item_id: z.string().uuid(),
  status: z.enum(["active", "archived"]),
  effective_at: z.string().min(1),
  effective_on: z.string().length(10),
});

const expenditureBudgetSchema = z.object({
  ...metadataShape,
  month: z.string().length(7),
  scope: z.enum(["overall", "category"]),
  category_id: z.string().uuid().nullable(),
  amount_minor: z.number().int().positive(),
});

const netWorthGoalSchema = z.object({
  ...metadataShape,
  goal_key: z.literal("net_worth"),
  target_amount_minor: z.number().int().positive(),
  target_on: z.string().length(10).nullable(),
});

export const backupSchema = z.object({
  format: z.literal("moneyworth-backup"),
  schemaVersion: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.literal(5),
    z.literal(6),
  ]),
  exportedAt: z.string().min(1),
  profile: profileSchema,
  data: z.object({
    ...bankingBackupShape,
    transaction_categories: z.array(transactionCategorySchema),
    payment_labels: z.array(paymentLabelSchema),
    transactions: z.array(transactionSchema),
    expenditure_budgets: z.array(expenditureBudgetSchema).default([]),
    net_worth_categories: z.array(netWorthCategorySchema),
    net_worth_items: z.array(netWorthItemSchema),
    net_worth_value_history: z.array(netWorthValueSchema),
    net_worth_status_history: z.array(netWorthStatusSchema),
    net_worth_goals: z.array(netWorthGoalSchema).default([]),
  }),
});

export type MoneyWorthBackup = z.infer<typeof backupSchema>;
type BackupTable = keyof MoneyWorthBackup["data"];
type BackupRow = Record<string, string | number | null>;

const TABLE_ORDER: BackupTable[] = [
  "discretionary_rules",
  "aggregate_exclusion_rules",
  "bank_connections",
  "bank_accounts",
  "transaction_categories",
  "payment_labels",
  "transactions",
  "expenditure_budgets",
  "net_worth_categories",
  "net_worth_items",
  "net_worth_value_history",
  "net_worth_status_history",
  "net_worth_goals",
  "bank_transactions",
  "transaction_reviews",
  "discretionary_budgets",
  "bank_sync_state",
  "banking_preferences",
  "bank_sync_coverage",
  "bank_reconciliation_suggestions",
];

const DELETE_ORDER = [...TABLE_ORDER].reverse();

function backupFilename(prefix = "moneyworth-backup"): string {
  return `${prefix}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
}

export async function buildBackup(
  db: SQLiteDatabase,
): Promise<MoneyWorthBackup> {
  let snapshot!: MoneyWorthBackup;
  await db.withExclusiveTransactionAsync(async (transaction) => {
    snapshot = await readBackupSnapshot(transaction);
  });
  return snapshot;
}

async function readBackupSnapshot(
  db: SQLiteDatabase,
): Promise<MoneyWorthBackup> {
  const profile = await db.getFirstAsync<MoneyWorthBackup["profile"]>(
    "SELECT * FROM app_profile WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1",
  );
  if (!profile) throw new Error("Finish setup before exporting a backup.");

  const data = {} as MoneyWorthBackup["data"];
  for (const table of TABLE_ORDER) {
    const rows = await db.getAllAsync<BackupRow>(`SELECT * FROM ${table}`);
    Object.assign(data, { [table]: rows });
  }

  return backupSchema.parse({
    format: "moneyworth-backup",
    schemaVersion: 6,
    exportedAt: new Date().toISOString(),
    profile,
    data,
  });
}

export async function writeBackupFile(
  db: SQLiteDatabase,
  prefix?: string,
): Promise<File> {
  const backup = await buildBackup(db);
  const directory = new Directory(Paths.document, "backups");
  directory.create({ idempotent: true, intermediates: true });
  const file = new File(directory, backupFilename(prefix));
  if (file.exists) file.delete();
  file.create();
  file.write(JSON.stringify(backup, null, 2));
  return file;
}

export async function shareBackupFile(file: File): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Android sharing is not available on this device.");
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: "application/json",
    dialogTitle: "Save MoneyWorth backup",
  });
}

export async function exportBackup(
  db: SQLiteDatabase,
  prefix?: string,
): Promise<File> {
  const file = await writeBackupFile(db, prefix);
  await shareBackupFile(file);
  return file;
}

export async function chooseAndValidateBackup(): Promise<MoneyWorthBackup | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: "application/json",
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (result.canceled) return null;
  const file = new File(result.assets[0].uri);
  return readBackupFile(file);
}

export async function readBackupFile(file: File): Promise<MoneyWorthBackup> {
  return backupSchema.parse(JSON.parse(await file.text()));
}

export function listSafetyBackups(): File[] {
  const directory = new Directory(Paths.document, "backups");
  if (!directory.exists) return [];
  return directory
    .list()
    .filter(
      (file): file is File =>
        file instanceof File &&
        file.name.startsWith("moneyworth-safety-backup-"),
    )
    .sort((a, b) => b.name.localeCompare(a.name));
}

function insertStatement(
  table: string,
  row: BackupRow,
): [string, (string | number | null)[]] {
  const columns = Object.keys(row);
  const placeholders = columns.map(() => "?").join(", ");
  return [
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders})`,
    columns.map((column) => row[column]),
  ];
}

export async function replaceFromBackup(
  db: SQLiteDatabase,
  backup: MoneyWorthBackup,
): Promise<void> {
  const validated = backupSchema.parse(backup);
  await db.withExclusiveTransactionAsync(async (transaction) => {
    await transaction.execAsync(
      "DELETE FROM bank_import_staging; DELETE FROM bank_import_runs;",
    );
    for (const table of DELETE_ORDER)
      await transaction.execAsync(`DELETE FROM ${table}`);
    await transaction.execAsync("DELETE FROM app_profile");

    const [profileSql, profileValues] = insertStatement(
      "app_profile",
      validated.profile as BackupRow,
    );
    await transaction.runAsync(profileSql, ...profileValues);

    for (const table of TABLE_ORDER) {
      for (const typedRow of validated.data[table]) {
        const [sql, values] = insertStatement(table, typedRow as BackupRow);
        await transaction.runAsync(sql, ...values);
      }
    }

    const foreignKeyErrors = await transaction.getAllAsync(
      "PRAGMA foreign_key_check",
    );
    if (foreignKeyErrors.length > 0)
      throw new Error("Backup contains invalid record relationships.");
    const reviews = validated.data.transaction_reviews;
    const sourceIds = new Set([
      ...validated.data.transactions.map((row) => row.id),
      ...validated.data.bank_transactions.map((row) => row.id),
    ]);
    if (
      sourceIds.size !==
      validated.data.transactions.length +
        validated.data.bank_transactions.length
    )
      throw new Error(
        "Backup contains overlapping manual and bank identifiers.",
      );
    const reviewMap = new Map(
      reviews.map((review) => [review.source_id, review]),
    );
    const manualIds = new Set(validated.data.transactions.map((row) => row.id));
    const bankMap = new Map(
      validated.data.bank_transactions.map((row) => [row.id, row]),
    );
    for (const review of reviews) {
      if (
        !sourceIds.has(review.source_id) ||
        [review.counterpart_id, review.refund_of, review.duplicate_of].some(
          (target) =>
            target && (!sourceIds.has(target) || target === review.source_id),
        )
      )
        throw new Error("Backup contains invalid review links.");
      if (
        manualIds.has(review.source_id) &&
        (review.corrected_minor !== null ||
          review.corrected_on !== null ||
          review.corrected_currency !== null)
      )
        throw new Error("Backup applies bank corrections to a manual entry.");
      if (
        review.counterpart_id &&
        (review.classification !== "transfer" ||
          reviewMap.get(review.counterpart_id)?.counterpart_id !==
            review.source_id ||
          reviewMap.get(review.counterpart_id)?.classification !== "transfer")
      )
        throw new Error("Backup contains a nonreciprocal transfer pair.");
      if (review.refund_of && review.classification !== "refund")
        throw new Error(
          "Backup contains a refund link on another classification.",
        );
      if (
        review.classification === "refund" &&
        !review.refund_of &&
        review.amount_minor !== 0
      )
        throw new Error("Backup allocates a refund without a linked purchase.");
      if (review.duplicate_of) {
        // Explicit manual duplicates and confirmed pending replacements point to bank records.
        if (
          !bankMap.has(review.duplicate_of) ||
          reviewMap.get(review.duplicate_of)?.duplicate_of
        )
          throw new Error("Backup contains invalid duplicate relationships.");
        if (
          bankMap.has(review.source_id) &&
          (!bankMap.get(review.source_id)?.deleted_at ||
            bankMap.get(review.source_id)?.account_id !==
              bankMap.get(review.duplicate_of)?.account_id)
        )
          throw new Error("Backup contains an unsupported bank duplicate.");
      }
    }
    for (const purchaseId of new Set(
      reviews
        .map((review) => review.refund_of)
        .filter((id): id is string => Boolean(id)),
    )) {
      if ((await validateRefundAllocations(transaction, purchaseId)).length)
        throw new Error(
          "Backup contains refund allocations that exceed their purchase or source amount.",
        );
    }
    await transaction.runAsync(
      "UPDATE device_settings SET onboarding_complete = 1 WHERE singleton_id = 1",
    );
  });
}
