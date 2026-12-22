import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { getDeviceId } from "@/db/database";
import {
  daysBetween,
  localDate,
  shiftLocalDateDays,
  shiftLocalDateMonths,
} from "@/shared/dates";
import type {
  AllocationSlice,
  DateRange,
  ItemContribution,
  ItemStatus,
  NetWorthGoal,
  NetWorthGoalProgress,
  NetWorthInsights,
  NetWorthItem,
  NetWorthItemInput,
  NetWorthMetadataInput,
  NetWorthPosition,
  NetWorthRange,
  NetWorthValue,
  PortfolioHistoryPoint,
  ValueUpdateInput,
} from "@/shared/models";

import {
  buildPortfolioHistory,
  buildPortfolioSnapshotItems,
  type HistoryItem,
  type HistoryStatus,
  type HistoryValue,
} from "./history";

interface ItemRow {
  id: string;
  kind: "asset" | "liability";
  category_id: string;
  category_name: string;
  category_color: string;
  name: string;
  note: string | null;
  current_value_minor: number | null;
  status: ItemStatus | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
  modified_by_device_id: string;
}

interface ValueRow {
  id: string;
  item_id: string;
  value_minor: number;
  effective_at: string;
  effective_on: string;
  note: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
  modified_by_device_id: string;
}

interface StatusRow {
  id: string;
  item_id: string;
  status: ItemStatus;
  effective_at: string;
  effective_on: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
  modified_by_device_id: string;
}

interface GoalRow {
  id: string;
  target_amount_minor: number;
  target_on: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
  modified_by_device_id: string;
}

const SELECT_ITEMS = `
  SELECT i.*, c.name AS category_name, c.color AS category_color,
    (SELECT v.value_minor FROM net_worth_value_history v
      WHERE v.item_id = i.id AND v.deleted_at IS NULL
      ORDER BY v.effective_at DESC, v.created_at DESC LIMIT 1) AS current_value_minor,
    (SELECT s.status FROM net_worth_status_history s
      WHERE s.item_id = i.id AND s.deleted_at IS NULL
      ORDER BY s.effective_at DESC, s.created_at DESC LIMIT 1) AS status
  FROM net_worth_items i
  JOIN net_worth_categories c ON c.id = i.category_id
`;

function mapItem(row: ItemRow): NetWorthItem {
  return {
    id: row.id,
    kind: row.kind,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryColor: row.category_color,
    name: row.name,
    note: row.note,
    currentValueMinor: row.current_value_minor ?? 0,
    status: row.status ?? "archived",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    version: row.version,
    modifiedByDeviceId: row.modified_by_device_id,
  };
}

function mapValue(row: ValueRow): NetWorthValue {
  return {
    id: row.id,
    itemId: row.item_id,
    valueMinor: row.value_minor,
    effectiveAt: row.effective_at,
    effectiveOn: row.effective_on,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    version: row.version,
    modifiedByDeviceId: row.modified_by_device_id,
  };
}

function mapGoal(row: GoalRow): NetWorthGoal {
  return {
    id: row.id,
    targetAmountMinor: row.target_amount_minor,
    targetOn: row.target_on,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    version: row.version,
    modifiedByDeviceId: row.modified_by_device_id,
  };
}

export async function listNetWorthItems(
  db: SQLiteDatabase,
): Promise<NetWorthItem[]> {
  const rows = await db.getAllAsync<ItemRow>(
    `${SELECT_ITEMS} WHERE i.deleted_at IS NULL ORDER BY i.kind, i.name COLLATE NOCASE`,
  );
  return rows.map(mapItem);
}

export async function getNetWorthItem(
  db: SQLiteDatabase,
  id: string,
): Promise<NetWorthItem | null> {
  const row = await db.getFirstAsync<ItemRow>(
    `${SELECT_ITEMS} WHERE i.id = ? AND i.deleted_at IS NULL`,
    id,
  );
  return row ? mapItem(row) : null;
}

export async function getNetWorthPosition(
  db: SQLiteDatabase,
): Promise<NetWorthPosition> {
  const items = await listNetWorthItems(db);
  const activeItems = items.filter((item) => item.status === "active");
  const assetsMinor = activeItems
    .filter((item) => item.kind === "asset")
    .reduce((sum, item) => sum + item.currentValueMinor, 0);
  const liabilitiesMinor = activeItems
    .filter((item) => item.kind === "liability")
    .reduce((sum, item) => sum + item.currentValueMinor, 0);
  return {
    assetsMinor,
    liabilitiesMinor,
    netWorthMinor: assetsMinor - liabilitiesMinor,
    items,
  };
}

export async function createNetWorthItem(
  db: SQLiteDatabase,
  input: NetWorthItemInput,
): Promise<NetWorthItem> {
  const deviceId = await getDeviceId(db);
  const itemId = randomUUID();
  const now = new Date().toISOString();
  await db.withExclusiveTransactionAsync(async (transaction) => {
    await transaction.runAsync(
      `INSERT INTO net_worth_items(
        id, kind, category_id, name, note, created_at, updated_at, deleted_at,
        version, modified_by_device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)`,
      itemId,
      input.kind,
      input.categoryId,
      input.name.trim(),
      input.note?.trim() || null,
      now,
      now,
      deviceId,
    );
    await transaction.runAsync(
      `INSERT INTO net_worth_value_history(
        id, item_id, value_minor, effective_at, effective_on, note, created_at,
        updated_at, deleted_at, version, modified_by_device_id
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NULL, 1, ?)`,
      randomUUID(),
      itemId,
      input.initialValueMinor,
      input.effectiveAt,
      input.effectiveOn,
      now,
      now,
      deviceId,
    );
    await transaction.runAsync(
      `INSERT INTO net_worth_status_history(
        id, item_id, status, effective_at, effective_on, created_at, updated_at,
        deleted_at, version, modified_by_device_id
      ) VALUES (?, ?, 'active', ?, ?, ?, ?, NULL, 1, ?)`,
      randomUUID(),
      itemId,
      input.effectiveAt,
      input.effectiveOn,
      now,
      now,
      deviceId,
    );
  });
  const item = await getNetWorthItem(db, itemId);
  if (!item) throw new Error("Failed to create net-worth item.");
  return item;
}

export async function updateNetWorthMetadata(
  db: SQLiteDatabase,
  id: string,
  input: NetWorthMetadataInput,
): Promise<NetWorthItem> {
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.runAsync(
    `UPDATE net_worth_items SET kind = ?, category_id = ?, name = ?, note = ?,
       updated_at = ?, version = version + 1, modified_by_device_id = ?
     WHERE id = ? AND deleted_at IS NULL`,
    input.kind,
    input.categoryId,
    input.name.trim(),
    input.note?.trim() || null,
    now,
    deviceId,
    id,
  );
  const item = await getNetWorthItem(db, id);
  if (!item) throw new Error("Net-worth item was not found.");
  return item;
}

export async function recordNetWorthValue(
  db: SQLiteDatabase,
  itemId: string,
  input: ValueUpdateInput,
): Promise<NetWorthValue> {
  const deviceId = await getDeviceId(db);
  const id = randomUUID();
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO net_worth_value_history(
      id, item_id, value_minor, effective_at, effective_on, note, created_at,
      updated_at, deleted_at, version, modified_by_device_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)`,
    id,
    itemId,
    input.valueMinor,
    input.effectiveAt,
    input.effectiveOn,
    input.note?.trim() || null,
    now,
    now,
    deviceId,
  );
  const value = await getNetWorthValue(db, id);
  if (!value) throw new Error("Failed to record value.");
  return value;
}

export async function getNetWorthValue(
  db: SQLiteDatabase,
  id: string,
): Promise<NetWorthValue | null> {
  const row = await db.getFirstAsync<ValueRow>(
    "SELECT * FROM net_worth_value_history WHERE id = ? AND deleted_at IS NULL",
    id,
  );
  return row ? mapValue(row) : null;
}

export async function listNetWorthValues(
  db: SQLiteDatabase,
  itemId: string,
): Promise<NetWorthValue[]> {
  const rows = await db.getAllAsync<ValueRow>(
    `SELECT * FROM net_worth_value_history
      WHERE item_id = ? AND deleted_at IS NULL
      ORDER BY effective_at DESC, created_at DESC`,
    itemId,
  );
  return rows.map(mapValue);
}

export async function updateNetWorthValue(
  db: SQLiteDatabase,
  id: string,
  input: ValueUpdateInput,
): Promise<NetWorthValue> {
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.runAsync(
    `UPDATE net_worth_value_history SET value_minor = ?, effective_at = ?, effective_on = ?,
       note = ?, updated_at = ?, version = version + 1, modified_by_device_id = ?
     WHERE id = ? AND deleted_at IS NULL`,
    input.valueMinor,
    input.effectiveAt,
    input.effectiveOn,
    input.note?.trim() || null,
    now,
    deviceId,
    id,
  );
  const value = await getNetWorthValue(db, id);
  if (!value) throw new Error("Value history entry was not found.");
  return value;
}

export async function deleteNetWorthValue(
  db: SQLiteDatabase,
  id: string,
): Promise<void> {
  const value = await getNetWorthValue(db, id);
  if (!value) return;
  const count = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM net_worth_value_history
      WHERE item_id = ? AND deleted_at IS NULL`,
    value.itemId,
  );
  if ((count?.count ?? 0) <= 1)
    throw new Error("An item must keep at least one value.");
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.runAsync(
    `UPDATE net_worth_value_history SET deleted_at = ?, updated_at = ?,
       version = version + 1, modified_by_device_id = ? WHERE id = ?`,
    now,
    now,
    deviceId,
    id,
  );
}

async function recordStatus(
  db: SQLiteDatabase,
  itemId: string,
  status: ItemStatus,
  effectiveAt: string,
  effectiveOn: string,
): Promise<void> {
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO net_worth_status_history(
      id, item_id, status, effective_at, effective_on, created_at, updated_at,
      deleted_at, version, modified_by_device_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)`,
    randomUUID(),
    itemId,
    status,
    effectiveAt,
    effectiveOn,
    now,
    now,
    deviceId,
  );
}

export async function archiveNetWorthItem(
  db: SQLiteDatabase,
  itemId: string,
  effectiveAt: string,
  effectiveOn: string,
): Promise<void> {
  await recordStatus(db, itemId, "archived", effectiveAt, effectiveOn);
}

export async function restoreNetWorthItem(
  db: SQLiteDatabase,
  itemId: string,
  effectiveAt: string,
  effectiveOn: string,
): Promise<void> {
  await recordStatus(db, itemId, "active", effectiveAt, effectiveOn);
}

export async function softDeleteNetWorthItem(
  db: SQLiteDatabase,
  itemId: string,
): Promise<void> {
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.withExclusiveTransactionAsync(async (transaction) => {
    for (const table of [
      "net_worth_status_history",
      "net_worth_value_history",
      "net_worth_items",
    ] as const) {
      const predicate = table === "net_worth_items" ? "id = ?" : "item_id = ?";
      await transaction.runAsync(
        `UPDATE ${table} SET deleted_at = ?, updated_at = ?, version = version + 1,
           modified_by_device_id = ? WHERE ${predicate} AND deleted_at IS NULL`,
        now,
        now,
        deviceId,
        itemId,
      );
    }
  });
}

export async function getPortfolioHistory(
  db: SQLiteDatabase,
  range: DateRange = {},
): Promise<PortfolioHistoryPoint[]> {
  const [itemRows, valueRows, statusRows] = await Promise.all([
    db.getAllAsync<{
      id: string;
      kind: "asset" | "liability";
      deleted_at: string | null;
    }>("SELECT id, kind, deleted_at FROM net_worth_items"),
    db.getAllAsync<ValueRow>("SELECT * FROM net_worth_value_history"),
    db.getAllAsync<StatusRow>("SELECT * FROM net_worth_status_history"),
  ]);

  const items: HistoryItem[] = itemRows.map((row) => ({
    id: row.id,
    kind: row.kind,
    deletedAt: row.deleted_at,
  }));
  const values: HistoryValue[] = valueRows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    valueMinor: row.value_minor,
    effectiveAt: row.effective_at,
    effectiveOn: row.effective_on,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  }));
  const statuses: HistoryStatus[] = statusRows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    status: row.status,
    effectiveAt: row.effective_at,
    effectiveOn: row.effective_on,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  }));
  return buildPortfolioHistory(items, values, statuses, range);
}

export function rangeStart(range: NetWorthRange, today: string): string {
  switch (range) {
    case "7D":
      return shiftLocalDateDays(today, -6);
    case "1M":
      return shiftLocalDateMonths(today, -1);
    case "3M":
      return shiftLocalDateMonths(today, -3);
    case "6M":
      return shiftLocalDateMonths(today, -6);
    case "1Y":
      return shiftLocalDateMonths(today, -12);
    case "ALL":
      return today;
  }
}

function buildAllocations(
  snapshots: ReturnType<typeof buildPortfolioSnapshotItems>,
  items: NetWorthItem[],
  kind: "asset" | "liability",
): AllocationSlice[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const grouped = new Map<
    string,
    { categoryId: string; name: string; color: string; amountMinor: number }
  >();
  for (const snapshot of snapshots.filter((item) => item.kind === kind)) {
    const item = byId.get(snapshot.itemId);
    if (!item) continue;
    const current = grouped.get(item.categoryId) ?? {
      categoryId: item.categoryId,
      name: item.categoryName,
      color: item.categoryColor,
      amountMinor: 0,
    };
    current.amountMinor += snapshot.valueMinor;
    grouped.set(item.categoryId, current);
  }
  const rows = [...grouped.values()].sort(
    (left, right) => right.amountMinor - left.amountMinor,
  );
  const total = rows.reduce((sum, row) => sum + row.amountMinor, 0);
  return rows.map((row) => ({
    ...row,
    share: total > 0 ? row.amountMinor / total : 0,
  }));
}

export async function getNetWorthInsights(
  db: SQLiteDatabase,
  range: NetWorthRange = "6M",
  today = localDate(),
): Promise<NetWorthInsights> {
  const [netWorthItems, valueRows, statusRows] = await Promise.all([
    listNetWorthItems(db),
    db.getAllAsync<ValueRow>("SELECT * FROM net_worth_value_history"),
    db.getAllAsync<StatusRow>("SELECT * FROM net_worth_status_history"),
  ]);
  const historyItems: HistoryItem[] = netWorthItems.map((item) => ({
    id: item.id,
    kind: item.kind,
    deletedAt: item.deletedAt,
  }));
  const values: HistoryValue[] = valueRows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    valueMinor: row.value_minor,
    effectiveAt: row.effective_at,
    effectiveOn: row.effective_on,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  }));
  const statuses: HistoryStatus[] = statusRows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    status: row.status,
    effectiveAt: row.effective_at,
    effectiveOn: row.effective_on,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  }));
  const liveIds = new Set(
    historyItems.filter((item) => !item.deletedAt).map((item) => item.id),
  );
  const activeEventDates = [...values, ...statuses]
    .filter(
      (event) =>
        !event.deletedAt &&
        liveIds.has(event.itemId) &&
        event.effectiveOn <= today,
    )
    .map((event) => event.effectiveOn)
    .sort();
  const requestedFrom =
    range === "ALL" ? (activeEventDates[0] ?? today) : rangeStart(range, today);
  const from =
    activeEventDates[0] && activeEventDates[0] > requestedFrom
      ? activeEventDates[0]
      : requestedFrom;
  const history = activeEventDates.length
    ? buildPortfolioHistory(historyItems, values, statuses, {
        from,
        to: today,
      })
    : [];
  const start = history[0] ?? {
    date: from,
    assetsMinor: 0,
    liabilitiesMinor: 0,
    netWorthMinor: 0,
  };
  const end = history.at(-1) ?? {
    date: today,
    assetsMinor: 0,
    liabilitiesMinor: 0,
    netWorthMinor: 0,
  };
  const startSnapshots = buildPortfolioSnapshotItems(
    historyItems,
    values,
    statuses,
    from,
  );
  const endSnapshots = buildPortfolioSnapshotItems(
    historyItems,
    values,
    statuses,
    today,
  );
  const startById = new Map(
    startSnapshots.map((item) => [item.itemId, item.contributionMinor]),
  );
  const endById = new Map(
    endSnapshots.map((item) => [item.itemId, item.contributionMinor]),
  );
  const contributions: ItemContribution[] = netWorthItems
    .map((item) => {
      const startContributionMinor = startById.get(item.id) ?? 0;
      const endContributionMinor = endById.get(item.id) ?? 0;
      return {
        itemId: item.id,
        name: item.name,
        kind: item.kind,
        categoryColor: item.categoryColor,
        startContributionMinor,
        endContributionMinor,
        changeMinor: endContributionMinor - startContributionMinor,
      };
    })
    .filter(
      (item) =>
        item.startContributionMinor !== 0 || item.endContributionMinor !== 0,
    )
    .sort(
      (left, right) => Math.abs(right.changeMinor) - Math.abs(left.changeMinor),
    );
  const activeIds = new Set(endSnapshots.map((item) => item.itemId));
  const staleItems = netWorthItems
    .filter((item) => activeIds.has(item.id))
    .map((item) => {
      const latest = values
        .filter(
          (value) =>
            value.itemId === item.id &&
            !value.deletedAt &&
            value.effectiveOn <= today,
        )
        .sort(
          (left, right) =>
            right.effectiveAt.localeCompare(left.effectiveAt) ||
            right.createdAt.localeCompare(left.createdAt),
        )[0];
      const lastUpdatedOn = latest?.effectiveOn ?? item.createdAt.slice(0, 10);
      return {
        itemId: item.id,
        name: item.name,
        lastUpdatedOn,
        daysSinceUpdate: daysBetween(lastUpdatedOn, today),
      };
    })
    .filter((item) => item.daysSinceUpdate >= 90)
    .sort((left, right) => right.daysSinceUpdate - left.daysSinceUpdate);
  const changeMinor = end.netWorthMinor - start.netWorthMinor;
  return {
    sinceFirstRecord: from > requestedFrom,
    recordedValueCount: values.filter(
      (event) =>
        !event.deletedAt &&
        liveIds.has(event.itemId) &&
        event.effectiveOn <= today,
    ).length,
    range,
    from,
    to: today,
    history,
    start,
    end,
    changeMinor,
    changePercent:
      start.netWorthMinor === 0
        ? null
        : changeMinor / Math.abs(start.netWorthMinor),
    assetAllocation: buildAllocations(endSnapshots, netWorthItems, "asset"),
    liabilityAllocation: buildAllocations(
      endSnapshots,
      netWorthItems,
      "liability",
    ),
    contributions,
    staleItems,
  };
}

export async function getNetWorthGoal(
  db: SQLiteDatabase,
): Promise<NetWorthGoal | null> {
  const row = await db.getFirstAsync<GoalRow>(
    "SELECT * FROM net_worth_goals WHERE deleted_at IS NULL LIMIT 1",
  );
  return row ? mapGoal(row) : null;
}

export async function saveNetWorthGoal(
  db: SQLiteDatabase,
  targetAmountMinor: number,
  targetOn: string | null,
): Promise<NetWorthGoal> {
  if (targetAmountMinor <= 0)
    throw new Error("The net-worth target must be greater than zero.");
  if (targetOn && !/^\d{4}-\d{2}-\d{2}$/.test(targetOn))
    throw new Error("Use YYYY-MM-DD for the target date.");
  const existing = await getNetWorthGoal(db);
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  if (existing) {
    await db.runAsync(
      `UPDATE net_worth_goals SET target_amount_minor = ?, target_on = ?,
       updated_at = ?, version = version + 1, modified_by_device_id = ?
       WHERE id = ? AND deleted_at IS NULL`,
      targetAmountMinor,
      targetOn,
      now,
      deviceId,
      existing.id,
    );
  } else {
    await db.runAsync(
      `INSERT INTO net_worth_goals(
        id, goal_key, target_amount_minor, target_on, created_at, updated_at,
        deleted_at, version, modified_by_device_id
       ) VALUES (?, 'net_worth', ?, ?, ?, ?, NULL, 1, ?)`,
      randomUUID(),
      targetAmountMinor,
      targetOn,
      now,
      now,
      deviceId,
    );
  }
  const goal = await getNetWorthGoal(db);
  if (!goal) throw new Error("Failed to save the net-worth goal.");
  return goal;
}

export async function clearNetWorthGoal(db: SQLiteDatabase): Promise<void> {
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.runAsync(
    `UPDATE net_worth_goals SET deleted_at = ?, updated_at = ?,
     version = version + 1, modified_by_device_id = ?
     WHERE deleted_at IS NULL`,
    now,
    now,
    deviceId,
  );
}

export async function getNetWorthGoalProgress(
  db: SQLiteDatabase,
  today = localDate(),
): Promise<NetWorthGoalProgress | null> {
  const [goal, position] = await Promise.all([
    getNetWorthGoal(db),
    getNetWorthPosition(db),
  ]);
  if (!goal) return null;
  const remainingMinor = Math.max(
    goal.targetAmountMinor - position.netWorthMinor,
    0,
  );
  const achieved = remainingMinor === 0;
  const overdue = !achieved && Boolean(goal.targetOn && goal.targetOn < today);
  const remainingDays = goal.targetOn
    ? Math.max(daysBetween(today, goal.targetOn), 0)
    : 0;
  return {
    goal,
    currentMinor: position.netWorthMinor,
    remainingMinor,
    progress: Math.min(
      Math.max(position.netWorthMinor / goal.targetAmountMinor, 0),
      1,
    ),
    state: achieved ? "achieved" : overdue ? "overdue" : "active",
    requiredMonthlyMinor:
      !achieved && goal.targetOn && remainingDays > 0
        ? Math.round(remainingMinor / (remainingDays / 30.44))
        : null,
  };
}
