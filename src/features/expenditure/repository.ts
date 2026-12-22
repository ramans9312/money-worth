import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

import { getDeviceId } from "@/db/database";
import {
  getReview,
  validateRefundAllocations,
} from "@/features/banking/repository";
import { daysInMonth, localDate, monthDate, shiftMonth } from "@/shared/dates";
import type {
  BudgetProgress,
  CategoryComparison,
  ExpenditureBudget,
  ExpenditureInsights,
  ExpenditurePeriodSummary,
  MonthBudgetStatus,
  MonthlySummary,
  MonthlyTrendPoint,
  Transaction,
  TransactionFilters,
  TransactionInput,
} from "@/shared/models";

import {
  buildAverageDailySpendPoints,
  calculateBudgetProgress,
  changePercent,
  comparisonCutoffs,
  fillMonthlyTrends,
  savingsRate,
  toPeriodSummary,
} from "./analytics";

interface TransactionRow {
  source?: "manual" | "bank";
  description?: string;
  account_name?: string;
  id: string;
  kind: "income" | "expense";
  amount_minor: number;
  category_id: string;
  category_name: string;
  category_color: string;
  occurred_at: string;
  occurred_on: string;
  note: string | null;
  payment_label_id: string | null;
  payment_label_name: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
  modified_by_device_id: string;
}

interface BudgetRow {
  id: string;
  month: string;
  scope: "overall" | "category";
  category_id: string | null;
  category_name: string | null;
  category_color: string | null;
  amount_minor: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
  modified_by_device_id: string;
}

const SELECT_TRANSACTION = `
  SELECT t.*, c.name AS category_name, c.color AS category_color,
         p.name AS payment_label_name
    FROM financial_transactions t
    JOIN transaction_categories c ON c.id = t.category_id
    LEFT JOIN payment_labels p ON p.id = t.payment_label_id
`;

function mapTransaction(row: TransactionRow): Transaction {
  return {
    source: row.source ?? "manual",
    description: row.description,
    accountName: row.account_name,
    id: row.id,
    kind: row.kind,
    amountMinor: row.amount_minor,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryColor: row.category_color,
    occurredAt: row.occurred_at,
    occurredOn: row.occurred_on,
    note: row.note,
    paymentLabelId: row.payment_label_id,
    paymentLabelName: row.payment_label_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    version: row.version,
    modifiedByDeviceId: row.modified_by_device_id,
  };
}

function mapBudget(row: BudgetRow): ExpenditureBudget {
  return {
    id: row.id,
    month: row.month,
    scope: row.scope,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryColor: row.category_color,
    amountMinor: row.amount_minor,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    version: row.version,
    modifiedByDeviceId: row.modified_by_device_id,
  };
}

async function ensurePaymentLabel(
  db: SQLiteDatabase,
  value: string | null | undefined,
  deviceId: string,
  now: string,
): Promise<string | null> {
  const name = value?.trim();
  if (!name) return null;
  const existing = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM payment_labels WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL LIMIT 1",
    name,
  );
  if (existing) return existing.id;
  const id = randomUUID();
  await db.runAsync(
    `INSERT INTO payment_labels(
      id, name, archived_at, created_at, updated_at, deleted_at, version, modified_by_device_id
    ) VALUES (?, ?, NULL, ?, ?, NULL, 1, ?)`,
    id,
    name,
    now,
    now,
    deviceId,
  );
  return id;
}

export async function getTransaction(
  db: SQLiteDatabase,
  id: string,
): Promise<Transaction | null> {
  const row = await db.getFirstAsync<TransactionRow>(
    `${SELECT_TRANSACTION.replace("FROM financial_transactions", "FROM transactions")} WHERE t.id = ? AND t.deleted_at IS NULL`,
    id,
  );
  return row ? mapTransaction(row) : null;
}

export async function createTransaction(
  db: SQLiteDatabase,
  input: TransactionInput,
): Promise<Transaction> {
  const deviceId = await getDeviceId(db);
  const id = randomUUID();
  const now = new Date().toISOString();
  await db.withExclusiveTransactionAsync(async (transaction) => {
    const paymentLabelId = await ensurePaymentLabel(
      transaction,
      input.paymentLabel,
      deviceId,
      now,
    );
    await transaction.runAsync(
      `INSERT INTO transactions(
        id, kind, amount_minor, category_id, payment_label_id, occurred_at, occurred_on, note,
        created_at, updated_at, deleted_at, version, modified_by_device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)`,
      id,
      input.kind,
      input.amountMinor,
      input.categoryId,
      paymentLabelId,
      input.occurredAt,
      input.occurredOn,
      input.note?.trim() || null,
      now,
      now,
      deviceId,
    );
  });
  const created = await getTransaction(db, id);
  if (!created) throw new Error("Failed to create transaction.");
  return created;
}

export async function updateTransaction(
  db: SQLiteDatabase,
  id: string,
  input: TransactionInput,
): Promise<Transaction> {
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.withExclusiveTransactionAsync(async (transaction) => {
    const previous = await getTransaction(transaction, id);
    if ((await getReview(transaction, id))?.duplicate_of)
      throw new Error(
        "Unlink this manual duplicate in transaction details before editing it.",
      );
    const paymentLabelId = await ensurePaymentLabel(
      transaction,
      input.paymentLabel,
      deviceId,
      now,
    );
    await transaction.runAsync(
      `UPDATE transactions SET
        kind = ?, amount_minor = ?, category_id = ?, payment_label_id = ?,
        occurred_at = ?, occurred_on = ?, note = ?, updated_at = ?,
        version = version + 1, modified_by_device_id = ?
       WHERE id = ? AND deleted_at IS NULL`,
      input.kind,
      input.amountMinor,
      input.categoryId,
      paymentLabelId,
      input.occurredAt,
      input.occurredOn,
      input.note?.trim() || null,
      now,
      deviceId,
      id,
    );
    if (
      previous &&
      (previous.amountMinor !== input.amountMinor ||
        previous.kind !== input.kind ||
        previous.occurredOn !== input.occurredOn)
    ) {
      await transaction.runAsync(
        "UPDATE transaction_reviews SET needs_review=1,updated_at=? WHERE source_id=? AND state<>'unreviewed'",
        now,
        id,
      );
      await validateRefundAllocations(transaction, id);
    }
  });
  const updated = await getTransaction(db, id);
  if (!updated) throw new Error("Transaction was not found.");
  return updated;
}

export async function duplicateTransaction(
  db: SQLiteDatabase,
  id: string,
): Promise<Transaction> {
  const existing = await getTransaction(db, id);
  if (!existing) throw new Error("Transaction was not found.");
  return createTransaction(db, {
    kind: existing.kind,
    amountMinor: existing.amountMinor,
    categoryId: existing.categoryId,
    occurredAt: existing.occurredAt,
    occurredOn: existing.occurredOn,
    note: existing.note,
    paymentLabel: existing.paymentLabelName,
  });
}

export async function softDeleteTransaction(
  db: SQLiteDatabase,
  id: string,
): Promise<void> {
  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.withExclusiveTransactionAsync(async (transaction) => {
    await transaction.runAsync(
      `UPDATE transactions SET deleted_at = ?, updated_at = ?, version = version + 1,
       modified_by_device_id = ? WHERE id = ? AND deleted_at IS NULL`,
      now,
      now,
      deviceId,
      id,
    );
    await validateRefundAllocations(transaction, id);
  });
}

export async function listTransactionsForMonth(
  db: SQLiteDatabase,
  month: string,
  filters: TransactionFilters = {},
): Promise<Transaction[]> {
  const conditions = [
    "t.deleted_at IS NULL",
    "substr(t.occurred_on, 1, 7) = ?",
  ];
  const parameters: string[] = [month];
  if (filters.kind) {
    conditions.push("t.kind = ?");
    parameters.push(filters.kind);
  }
  if (filters.categoryId) {
    conditions.push("t.category_id = ?");
    parameters.push(filters.categoryId);
  }
  if (filters.search?.trim()) {
    conditions.push(
      "(t.note LIKE ? OR c.name LIKE ? OR COALESCE(p.name, '') LIKE ?)",
    );
    const search = `%${filters.search.trim()}%`;
    parameters.push(search, search, search);
  }
  const rows = await db.getAllAsync<TransactionRow>(
    `${SELECT_TRANSACTION} WHERE ${conditions.join(" AND ")}
     ORDER BY t.occurred_at DESC, t.created_at DESC`,
    ...parameters,
  );
  return rows.map(mapTransaction);
}

export async function summarizeMonth(
  db: SQLiteDatabase,
  month: string,
): Promise<MonthlySummary> {
  const totals = await db.getAllAsync<{
    kind: "income" | "expense";
    total: number;
  }>(
    `SELECT kind, COALESCE(SUM(amount_minor), 0) AS total
       FROM financial_transactions
      WHERE deleted_at IS NULL AND substr(occurred_on, 1, 7) = ?
      GROUP BY kind`,
    month,
  );
  const incomeMinor = totals.find((row) => row.kind === "income")?.total ?? 0;
  const expenseMinor = totals.find((row) => row.kind === "expense")?.total ?? 0;
  const expenseByCategory = await db.getAllAsync<{
    categoryId: string;
    name: string;
    color: string;
    amountMinor: number;
  }>(
    `SELECT c.id AS categoryId, c.name, c.color, SUM(t.amount_minor) AS amountMinor
       FROM financial_transactions t
       JOIN transaction_categories c ON c.id = t.category_id
      WHERE t.deleted_at IS NULL AND t.kind = 'expense'
        AND substr(t.occurred_on, 1, 7) = ?
      GROUP BY c.id, c.name, c.color
      ORDER BY amountMinor DESC`,
    month,
  );
  return {
    incomeMinor,
    expenseMinor,
    balanceMinor: incomeMinor - expenseMinor,
    expenseByCategory,
  };
}

async function summarizePeriod(
  db: SQLiteDatabase,
  month: string,
  throughDay: number,
): Promise<ExpenditurePeriodSummary> {
  const row = await db.getFirstAsync<{
    incomeMinor: number;
    expenseMinor: number;
  }>(
    `SELECT
       COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_minor ELSE 0 END), 0) AS incomeMinor,
       COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS expenseMinor
     FROM financial_transactions
     WHERE deleted_at IS NULL AND occurred_on BETWEEN ? AND ?`,
    monthDate(month, 1),
    monthDate(month, throughDay),
  );
  return toPeriodSummary(row?.incomeMinor ?? 0, row?.expenseMinor ?? 0);
}

async function averagePreviousPeriods(
  db: SQLiteDatabase,
  month: string,
  count: 3 | 6 | 12,
  throughDay: number,
): Promise<ExpenditurePeriodSummary> {
  const firstMonth = shiftMonth(month, -count);
  const rows = await db.getAllAsync<{
    month: string;
    day: number;
    kind: "income" | "expense";
    amountMinor: number;
  }>(
    `SELECT substr(occurred_on,1,7) AS month,
       CAST(substr(occurred_on,9,2) AS INTEGER) AS day,
       kind,COALESCE(SUM(amount_minor),0) AS amountMinor
     FROM financial_transactions
     WHERE deleted_at IS NULL AND occurred_on>=? AND occurred_on<?
     GROUP BY month,day,kind ORDER BY month,day`,
    monthDate(firstMonth, 1),
    monthDate(month, 1),
  );
  let incomeMinor = 0;
  let expenseMinor = 0;
  for (let offset = 1; offset <= count; offset++) {
    const priorMonth = shiftMonth(month, -offset);
    const cutoff = Math.min(throughDay, daysInMonth(priorMonth));
    for (const row of rows) {
      if (row.month !== priorMonth || row.day > cutoff) continue;
      if (row.kind === "income") incomeMinor += row.amountMinor;
      else expenseMinor += row.amountMinor;
    }
  }
  return toPeriodSummary(
    Math.round(incomeMinor / count),
    Math.round(expenseMinor / count),
  );
}

async function monthlyTrends(
  db: SQLiteDatabase,
  endMonth: string,
  count: number,
): Promise<MonthlyTrendPoint[]> {
  const firstMonth = shiftMonth(endMonth, -(count - 1));
  const rows = await db.getAllAsync<{
    month: string;
    incomeMinor: number;
    expenseMinor: number;
  }>(
    `SELECT substr(occurred_on, 1, 7) AS month,
       COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_minor ELSE 0 END), 0) AS incomeMinor,
       COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS expenseMinor
     FROM financial_transactions
     WHERE deleted_at IS NULL AND substr(occurred_on, 1, 7) BETWEEN ? AND ?
     GROUP BY substr(occurred_on, 1, 7)
     ORDER BY month`,
    firstMonth,
    endMonth,
  );
  return fillMonthlyTrends(endMonth, count, rows);
}

export async function getExpenditureTrends(
  db: SQLiteDatabase,
  endMonth: string,
  count: 3 | 6 | 9 | 12,
): Promise<MonthlyTrendPoint[]> {
  return monthlyTrends(db, endMonth, count);
}

async function categoryTotalsForPeriod(
  db: SQLiteDatabase,
  month: string,
  throughDay: number,
): Promise<
  { categoryId: string; name: string; color: string; amountMinor: number }[]
> {
  return db.getAllAsync(
    `SELECT c.id AS categoryId, c.name, c.color,
       COALESCE(SUM(t.amount_minor), 0) AS amountMinor
     FROM financial_transactions t
     JOIN transaction_categories c ON c.id = t.category_id
     WHERE t.deleted_at IS NULL AND t.kind = 'expense'
       AND t.occurred_on BETWEEN ? AND ?
     GROUP BY c.id, c.name, c.color
     ORDER BY amountMinor DESC`,
    monthDate(month, 1),
    monthDate(month, throughDay),
  );
}

async function dailyExpenseTotals(
  db: SQLiteDatabase,
  month: string,
  throughDay: number,
): Promise<Map<number, number>> {
  const rows = await db.getAllAsync<{ day: number; amountMinor: number }>(
    `SELECT CAST(substr(occurred_on, 9, 2) AS INTEGER) AS day,
       COALESCE(SUM(amount_minor), 0) AS amountMinor
     FROM financial_transactions
     WHERE deleted_at IS NULL AND kind = 'expense'
       AND occurred_on BETWEEN ? AND ?
     GROUP BY day ORDER BY day`,
    monthDate(month, 1),
    monthDate(month, throughDay),
  );
  return new Map(rows.map((row) => [row.day, row.amountMinor]));
}

async function previousDailyExpenseTotals(
  db: SQLiteDatabase,
  month: string,
  count: 1 | 3 | 6 | 12,
) {
  const rows = await db.getAllAsync<{
    month: string;
    day: number;
    amountMinor: number;
  }>(
    `SELECT substr(occurred_on, 1, 7) AS month,
       CAST(substr(occurred_on, 9, 2) AS INTEGER) AS day,
       COALESCE(SUM(amount_minor), 0) AS amountMinor
     FROM financial_transactions
     WHERE deleted_at IS NULL AND kind = 'expense'
       AND occurred_on >= ? AND occurred_on < ?
     GROUP BY month, day ORDER BY month, day`,
    monthDate(shiftMonth(month, -count), 1),
    monthDate(month, 1),
  );
  return Array.from({ length: count }, (_, index) => {
    const previousMonth = shiftMonth(month, -(index + 1));
    return {
      month: previousMonth,
      daily: new Map(
        rows
          .filter((row) => row.month === previousMonth)
          .map((row) => [row.day, row.amountMinor]),
      ),
    };
  });
}

export async function getExpenditureInsights(
  db: SQLiteDatabase,
  month: string,
  rangeMonths: 3 | 6 | 12 = 6,
  today = localDate(),
  paceMonths: 1 | 3 | 6 | 12 = 1,
  topComparisonMonths: 1 | 3 | 6 | 12 = 1,
): Promise<ExpenditureInsights> {
  const {
    comparisonMonth,
    selectedThroughDay,
    comparisonThroughDay,
    isCurrentMonth,
  } = comparisonCutoffs(month, today);

  const [
    selected,
    comparison,
    topComparison,
    trends,
    selectedCategories,
    comparisonCategories,
    selectedDaily,
    previousDaily,
    largestExpenseRow,
  ] = await Promise.all([
    summarizePeriod(db, month, selectedThroughDay),
    summarizePeriod(db, comparisonMonth, comparisonThroughDay),
    topComparisonMonths === 1
      ? summarizePeriod(db, comparisonMonth, comparisonThroughDay)
      : averagePreviousPeriods(
          db,
          month,
          topComparisonMonths,
          selectedThroughDay,
        ),
    monthlyTrends(db, month, rangeMonths),
    categoryTotalsForPeriod(db, month, selectedThroughDay),
    categoryTotalsForPeriod(db, comparisonMonth, comparisonThroughDay),
    dailyExpenseTotals(db, month, selectedThroughDay),
    previousDailyExpenseTotals(db, month, paceMonths),
    db.getFirstAsync<TransactionRow>(
      `${SELECT_TRANSACTION}
       WHERE t.deleted_at IS NULL AND t.kind = 'expense'
         AND t.occurred_on BETWEEN ? AND ?
       ORDER BY t.amount_minor DESC, t.occurred_at DESC LIMIT 1`,
      monthDate(month, 1),
      monthDate(month, selectedThroughDay),
    ),
  ]);

  const comparisonByCategory = new Map(
    comparisonCategories.map((item) => [item.categoryId, item.amountMinor]),
  );
  const categoryIds = new Set([
    ...selectedCategories.map((item) => item.categoryId),
    ...comparisonCategories.map((item) => item.categoryId),
  ]);
  const selectedByCategory = new Map(
    selectedCategories.map((item) => [item.categoryId, item]),
  );
  const comparisonDetails = new Map(
    comparisonCategories.map((item) => [item.categoryId, item]),
  );
  const categories: CategoryComparison[] = [...categoryIds]
    .map((categoryId) => {
      const detail =
        selectedByCategory.get(categoryId) ??
        comparisonDetails.get(categoryId)!;
      const amountMinor = selectedByCategory.get(categoryId)?.amountMinor ?? 0;
      const previous = comparisonByCategory.get(categoryId) ?? 0;
      return {
        ...detail,
        amountMinor,
        comparisonMinor: previous,
        changeMinor: amountMinor - previous,
        changePercent: changePercent(amountMinor, previous),
        share:
          selected.expenseMinor > 0 ? amountMinor / selected.expenseMinor : 0,
      };
    })
    .sort((left, right) => right.amountMinor - left.amountMinor);

  const dailySpending = buildAverageDailySpendPoints(
    selectedDaily,
    previousDaily,
    selectedThroughDay,
  );
  const averageIncomeMinor = Math.round(
    trends.reduce((sum, point) => sum + point.incomeMinor, 0) / trends.length,
  );
  const averageExpenseMinor = Math.round(
    trends.reduce((sum, point) => sum + point.expenseMinor, 0) / trends.length,
  );
  const averageBalance = averageIncomeMinor - averageExpenseMinor;

  return {
    month,
    comparisonMonth,
    comparisonThroughDay: isCurrentMonth ? selectedThroughDay : null,
    selected,
    comparison,
    topComparison,
    topComparisonMonths,
    isCurrentMonth,
    incomeChangePercent: changePercent(
      selected.incomeMinor,
      topComparison.incomeMinor,
    ),
    expenseChangePercent: changePercent(
      selected.expenseMinor,
      topComparison.expenseMinor,
    ),
    balanceChangeMinor: selected.balanceMinor - topComparison.balanceMinor,
    trends,
    averageIncomeMinor,
    averageExpenseMinor,
    averageSavingsRate: savingsRate(averageIncomeMinor, averageBalance),
    dailySpending,
    categories,
    largestExpense: largestExpenseRow
      ? mapTransaction(largestExpenseRow)
      : null,
  };
}

export async function listMonthBudgets(
  db: SQLiteDatabase,
  month: string,
): Promise<ExpenditureBudget[]> {
  const rows = await db.getAllAsync<BudgetRow>(
    `SELECT b.*, c.name AS category_name, c.color AS category_color
     FROM expenditure_budgets b
     LEFT JOIN transaction_categories c ON c.id = b.category_id
     WHERE b.month = ? AND b.deleted_at IS NULL
     ORDER BY CASE WHEN b.scope = 'overall' THEN 0 ELSE 1 END,
       c.name COLLATE NOCASE`,
    month,
  );
  return rows.map(mapBudget);
}

export async function getMonthBudgetStatus(
  db: SQLiteDatabase,
  month: string,
): Promise<MonthBudgetStatus> {
  const [budgets, summary] = await Promise.all([
    listMonthBudgets(db, month),
    summarizeMonth(db, month),
  ]);
  const categorySpend = new Map(
    summary.expenseByCategory.map((item) => [
      item.categoryId,
      item.amountMinor,
    ]),
  );
  const withProgress = (budget: ExpenditureBudget): BudgetProgress => {
    const spentMinor =
      budget.scope === "overall"
        ? summary.expenseMinor
        : (categorySpend.get(budget.categoryId ?? "") ?? 0);
    return calculateBudgetProgress(budget, spentMinor);
  };
  const overall = budgets.find((budget) => budget.scope === "overall");
  return {
    overall: overall ? withProgress(overall) : null,
    categories: budgets
      .filter((budget) => budget.scope === "category")
      .map(withProgress),
  };
}

export async function replaceMonthBudgets(
  db: SQLiteDatabase,
  month: string,
  overallAmountMinor: number | null,
  categories: { categoryId: string; amountMinor: number }[],
): Promise<void> {
  if (overallAmountMinor !== null && overallAmountMinor <= 0)
    throw new Error("Overall budget must be greater than zero.");
  if (categories.some((item) => item.amountMinor <= 0))
    throw new Error("Category budgets must be greater than zero.");
  if (
    new Set(categories.map((item) => item.categoryId)).size !==
    categories.length
  )
    throw new Error("Each category can have only one monthly budget.");

  if (categories.length > 0) {
    const placeholders = categories.map(() => "?").join(", ");
    const valid = await db.getAllAsync<{ id: string }>(
      `SELECT id FROM transaction_categories
       WHERE id IN (${placeholders}) AND kind = 'expense'
         AND deleted_at IS NULL`,
      ...categories.map((item) => item.categoryId),
    );
    if (valid.length !== categories.length)
      throw new Error("Budgets can only use available expense categories.");
  }

  const deviceId = await getDeviceId(db);
  const now = new Date().toISOString();
  await db.withExclusiveTransactionAsync(async (transaction) => {
    await transaction.runAsync(
      `UPDATE expenditure_budgets
       SET deleted_at = ?, updated_at = ?, version = version + 1,
         modified_by_device_id = ?
       WHERE month = ? AND deleted_at IS NULL`,
      now,
      now,
      deviceId,
      month,
    );
    const rows = [
      ...(overallAmountMinor === null
        ? []
        : [
            {
              scope: "overall" as const,
              categoryId: null,
              amountMinor: overallAmountMinor,
            },
          ]),
      ...categories.map((item) => ({
        scope: "category" as const,
        categoryId: item.categoryId,
        amountMinor: item.amountMinor,
      })),
    ];
    for (const row of rows) {
      await transaction.runAsync(
        `INSERT INTO expenditure_budgets(
          id, month, scope, category_id, amount_minor, created_at, updated_at,
          deleted_at, version, modified_by_device_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)`,
        randomUUID(),
        month,
        row.scope,
        row.categoryId,
        row.amountMinor,
        now,
        now,
        deviceId,
      );
    }
  });
}

export async function copyMonthBudgets(
  db: SQLiteDatabase,
  sourceMonth: string,
  targetMonth: string,
): Promise<void> {
  const source = await listMonthBudgets(db, sourceMonth);
  const overall = source.find((budget) => budget.scope === "overall");
  await replaceMonthBudgets(
    db,
    targetMonth,
    overall?.amountMinor ?? null,
    source
      .filter(
        (budget): budget is ExpenditureBudget & { categoryId: string } =>
          budget.scope === "category" && Boolean(budget.categoryId),
      )
      .map((budget) => ({
        categoryId: budget.categoryId,
        amountMinor: budget.amountMinor,
      })),
  );
}
