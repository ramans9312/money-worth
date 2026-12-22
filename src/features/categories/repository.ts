import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { getDeviceId } from "@/db/database";
import type { Category, NetWorthKind, TransactionKind } from "@/shared/models";

type CategoryDomain = "transaction" | "net-worth";

interface CategoryRow {
  id: string;
  kind: TransactionKind | NetWorthKind;
  name: string;
  icon: string;
  color: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
  modified_by_device_id: string;
}

function tableFor(
  domain: CategoryDomain,
): "transaction_categories" | "net_worth_categories" {
  return domain === "transaction"
    ? "transaction_categories"
    : "net_worth_categories";
}

function mapCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    icon: row.icon,
    color: row.color,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    version: row.version,
    modifiedByDeviceId: row.modified_by_device_id,
  };
}

export async function listCategories(
  db: SQLiteDatabase,
  domain: CategoryDomain,
  kind?: TransactionKind | NetWorthKind,
  includeArchived = false,
): Promise<Category[]> {
  const table = tableFor(domain);
  const conditions = ["deleted_at IS NULL"];
  const parameters: string[] = [];
  if (!includeArchived) conditions.push("archived_at IS NULL");
  if (kind) {
    conditions.push("kind = ?");
    parameters.push(kind);
  }
  const rows = await db.getAllAsync<CategoryRow>(
    `SELECT * FROM ${table} WHERE ${conditions.join(" AND ")} ORDER BY kind, name COLLATE NOCASE`,
    ...parameters,
  );
  return rows.map(mapCategory);
}

export async function createCategory(
  db: SQLiteDatabase,
  domain: CategoryDomain,
  input: {
    kind: TransactionKind | NetWorthKind;
    name: string;
    icon: string;
    color: string;
  },
): Promise<Category> {
  const table = tableFor(domain);
  const deviceId = await getDeviceId(db);
  const id = randomUUID();
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO ${table}(
      id, kind, name, icon, color, archived_at, created_at, updated_at,
      deleted_at, version, modified_by_device_id
    ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NULL, 1, ?)`,
    id,
    input.kind,
    input.name.trim(),
    input.icon.trim() || "●",
    input.color,
    now,
    now,
    deviceId,
  );
  const row = await db.getFirstAsync<CategoryRow>(
    `SELECT * FROM ${table} WHERE id = ?`,
    id,
  );
  if (!row) throw new Error("Failed to create category.");
  return mapCategory(row);
}

export async function setCategoryArchived(
  db: SQLiteDatabase,
  domain: CategoryDomain,
  id: string,
  archived: boolean,
): Promise<void> {
  const table = tableFor(domain);
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.runAsync(
    `UPDATE ${table}
       SET archived_at = ?, updated_at = ?, version = version + 1, modified_by_device_id = ?
     WHERE id = ? AND deleted_at IS NULL`,
    archived ? now : null,
    now,
    deviceId,
    id,
  );
}
