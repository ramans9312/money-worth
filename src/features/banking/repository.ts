import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import {
  isValidLocalDate,
  daysInMonth,
  monthDate,
  shiftLocalDateDays,
  shiftMonth,
} from "@/shared/dates";
import { sydneyDate } from "./normalise";
import { calculateDiscretionaryPlan } from "./discretionary-plan";
import { AGGREGATE_RULE_MATCH, DISCRETIONARY_RULE_MATCH } from "./schema";

export interface BankAccount {
  id: string;
  connection_id: string;
  external_id: string;
  name: string;
  provider: string;
  account_type: string;
  currency: string | null;
  masked_number: string | null;
  alias: string | null;
  selected: number;
  available: number;
  updated_at: string;
}
export type ReviewState = "unreviewed" | "full" | "none" | "partial";
export interface Review {
  source_id: string;
  state: ReviewState;
  amount_minor: number;
  category_id: string | null;
  note: string | null;
  classification: "ordinary" | "transfer" | "refund";
  counterpart_id: string | null;
  refund_of: string | null;
  duplicate_of: string | null;
  corrected_minor: number | null;
  corrected_on: string | null;
  corrected_currency: string | null;
  needs_review: number;
  updated_at: string;
  classification_origin: "user" | "auto";
  rule_override: number;
}
export interface ReviewTransaction {
  id: string;
  source: "manual" | "bank";
  account_id: string | null;
  account_name: string;
  signed_minor: number | null;
  currency: string | null;
  occurred_on: string | null;
  description: string;
  source_note: string | null;
  status: string;
  attention: string | null;
  category_id: string;
  state: ReviewState;
  allocation_minor: number;
  classification: Review["classification"];
  note: string | null;
  needs_review: number;
  duplicate_of: string | null;
  refund_of: string | null;
  aggregate_exclusion: string | null;
  discretionary_rule: string | null;
  rule_override: number;
}
const EFFECTIVE_STATE =
  "COALESCE(NULLIF(r.state,'unreviewed'),d.state,'unreviewed')";
const REVIEW_SELECT = `SELECT t.*, ${EFFECTIVE_STATE} AS state,
 CASE WHEN d.state='full' THEN ABS(t.signed_minor) WHEN d.state='none' THEN 0 ELSE COALESCE(r.amount_minor,0) END AS allocation_minor,
 COALESCE(r.classification,'ordinary') AS classification,
 r.note, COALESCE(r.needs_review,0) AS needs_review, r.duplicate_of, r.refund_of,
 d.match_text AS discretionary_rule, COALESCE(r.rule_override,0) AS rule_override,
 (SELECT x.match_text FROM aggregate_exclusion_rules x WHERE ${AGGREGATE_RULE_MATCH} ORDER BY x.id LIMIT 1) AS aggregate_exclusion
 FROM review_transactions t LEFT JOIN transaction_reviews r ON r.source_id=t.id
 LEFT JOIN discretionary_rules d ON d.id=(SELECT x.id FROM discretionary_rules x
 WHERE ${DISCRETIONARY_RULE_MATCH} AND COALESCE(r.state,'unreviewed')='unreviewed'
 AND COALESCE(r.rule_override,0)=0
 ORDER BY length(x.match_text) DESC,x.created_at,x.id LIMIT 1)`;

export function eligibleExpense(row: ReviewTransaction): boolean {
  return (
    row.signed_minor !== null &&
    row.signed_minor < 0 &&
    row.status === "POSTED" &&
    !row.attention &&
    row.classification === "ordinary" &&
    !row.duplicate_of
  );
}

export function eligibleDiscretionaryDecision(row: ReviewTransaction): boolean {
  return eligibleExpense({
    ...row,
    status: row.status === "PENDING" ? "POSTED" : row.status,
  });
}

export function discretionaryDecisionLabel(
  row: ReviewTransaction,
  money: (minor: number) => string,
): string {
  const label =
    row.state === "full"
      ? "Discretionary"
      : row.state === "none"
        ? "Not discretionary"
        : row.state === "partial"
          ? `Split · ${money(row.allocation_minor)} discretionary of ${money(Math.abs(row.signed_minor ?? 0))}`
          : "Unreviewed";
  return `${label}${row.discretionary_rule ? " · by rule" : ""}${row.status === "PENDING" && row.state !== "unreviewed" ? " · pending" : ""}`;
}

/** Same identity or reconciled replacement, safe currency and allocation. */
export function canCarryPendingDecision(
  review: Review,
  source: ReviewTransaction,
): boolean {
  return (
    !review.needs_review &&
    review.classification === "ordinary" &&
    !review.duplicate_of &&
    review.corrected_minor === null &&
    review.corrected_currency === null &&
    review.corrected_on === null &&
    eligibleDiscretionaryDecision(source) &&
    (review.state === "full" ||
      review.state === "none" ||
      (review.state === "partial" &&
        review.amount_minor > 0 &&
        review.amount_minor <= Math.abs(source.signed_minor!)))
  );
}

export function discretionaryAmount(row: ReviewTransaction): number {
  if (
    row.needs_review ||
    row.attention ||
    (row.status !== "POSTED" && row.status !== "PENDING") ||
    row.duplicate_of ||
    row.classification === "transfer"
  )
    return 0;
  if (row.classification === "refund")
    return row.status === "POSTED" && (row.signed_minor ?? 0) > 0
      ? -row.allocation_minor
      : 0;
  if (!eligibleDiscretionaryDecision(row)) return 0;
  if (row.state === "full") return Math.abs(row.signed_minor!);
  if (
    row.state === "partial" &&
    row.allocation_minor > 0 &&
    (row.allocation_minor < Math.abs(row.signed_minor!) ||
      (row.status === "PENDING" &&
        row.allocation_minor === Math.abs(row.signed_minor!)))
  )
    return row.allocation_minor;
  return 0;
}

export async function listAccounts(db: SQLiteDatabase): Promise<BankAccount[]> {
  return db.getAllAsync<BankAccount>(
    "SELECT * FROM bank_accounts ORDER BY COALESCE(alias,name),id",
  );
}

export async function setAccountSelected(
  db: SQLiteDatabase,
  id: string,
  selected: boolean,
) {
  await db.runAsync(
    "UPDATE bank_accounts SET selected=?,updated_at=? WHERE id=?",
    Number(selected),
    new Date().toISOString(),
    id,
  );
}

export async function setAccountAlias(
  db: SQLiteDatabase,
  id: string,
  alias: string,
) {
  await db.runAsync(
    "UPDATE bank_accounts SET alias=?,updated_at=? WHERE id=?",
    alias.trim() || null,
    new Date().toISOString(),
    id,
  );
}

export type ReviewFilterState =
  ReviewState | "review" | "transfer" | "pending" | "attention";
export interface ReviewFilters {
  from?: string;
  to?: string;
  accountId?: string;
  accountIds?: string[];
  search?: string;
  state?: ReviewFilterState;
  states?: ReviewFilterState[];
  minMinor?: number;
  maxMinor?: number;
  offset?: number;
  limit?: number;
  includeCached?: boolean;
  kind?: "income" | "expense";
  kinds?: ("income" | "expense")[];
  categoryId?: string;
  categoryIds?: string[];
  source?: "manual" | "bank";
  currency?: string;
}

export async function listReviewTransactions(
  db: SQLiteDatabase,
  filters: ReviewFilters = {},
): Promise<ReviewTransaction[]> {
  if (
    (filters.from && !isValidLocalDate(filters.from)) ||
    (filters.to && !isValidLocalDate(filters.to)) ||
    (filters.from && filters.to && filters.from > filters.to)
  )
    throw new Error("Choose a valid date range with the start before the end.");
  if (
    [filters.minMinor, filters.maxMinor].some(
      (value) =>
        value !== undefined && (!Number.isSafeInteger(value) || value < 0),
    ) ||
    (filters.minMinor !== undefined &&
      filters.maxMinor !== undefined &&
      filters.minMinor > filters.maxMinor)
  )
    throw new Error("Choose valid minimum and maximum amounts.");
  const conditions = ["t.deleted_at IS NULL"];
  const args: (string | number)[] = [];
  if (filters.from) {
    conditions.push("(t.occurred_on>=? OR t.occurred_on IS NULL)");
    args.push(filters.from);
  }
  if (filters.to) {
    conditions.push("(t.occurred_on<=? OR t.occurred_on IS NULL)");
    args.push(filters.to);
  }
  // Empty selections mean All; OR within a group, AND between groups.
  const matchAny = (column: string, values: string[]) => {
    const unique = [...new Set(values)];
    if (!unique.length) return;
    conditions.push(`${column} IN (${unique.map(() => "?").join(",")})`);
    args.push(...unique);
  };
  matchAny(
    "t.account_id",
    filters.accountIds ?? (filters.accountId ? [filters.accountId] : []),
  );
  if (filters.source) {
    conditions.push("t.source=?");
    args.push(filters.source);
  }
  if (filters.currency) {
    conditions.push("t.currency=?");
    args.push(filters.currency);
  }
  if (filters.search) {
    conditions.push(
      "(t.description LIKE ? ESCAPE '\\' OR t.account_name LIKE ? ESCAPE '\\' OR COALESCE(r.note,t.source_note) LIKE ? ESCAPE '\\')",
    );
    const term = `%${filters.search.replace(/[\\%_]/g, "\\$&")}%`;
    args.push(term, term, term);
  }
  if (filters.minMinor !== undefined) {
    conditions.push("ABS(t.signed_minor)>=?");
    args.push(filters.minMinor);
  }
  if (filters.maxMinor !== undefined) {
    conditions.push("ABS(t.signed_minor)<=?");
    args.push(filters.maxMinor);
  }
  const kinds = [
    ...new Set(filters.kinds ?? (filters.kind ? [filters.kind] : [])),
  ];
  if (kinds.length)
    conditions.push(
      `(${kinds
        .map((kind) =>
          kind === "expense"
            ? "(t.signed_minor<0 OR r.classification='refund')"
            : "(t.signed_minor>0 AND COALESCE(r.classification,'ordinary')<>'refund')",
        )
        .join(" OR ")})`,
    );
  matchAny(
    "COALESCE(r.category_id,t.category_id)",
    filters.categoryIds ?? (filters.categoryId ? [filters.categoryId] : []),
  );
  const states = [
    ...new Set(filters.states ?? (filters.state ? [filters.state] : [])),
  ];
  const stateConditions = states.map((state) => {
    switch (state) {
      case "review":
        return `t.signed_minor<0 AND t.status IN ('POSTED','PENDING') AND t.attention IS NULL AND COALESCE(r.classification,'ordinary')='ordinary' AND r.duplicate_of IS NULL AND (${EFFECTIVE_STATE}='unreviewed' OR r.needs_review=1)`;
      case "transfer":
        return "r.classification='transfer'";
      case "pending":
        return "t.status='PENDING'";
      case "attention":
        return "(t.attention IS NOT NULL OR t.status='UNKNOWN' OR r.needs_review=1)";
      default:
        args.push(state);
        return `${EFFECTIVE_STATE}=?`;
    }
  });
  if (stateConditions.length)
    conditions.push(
      `(${stateConditions.map((condition) => `(${condition})`).join(" OR ")})`,
    );
  const limit = Math.min(200, Math.max(1, filters.limit ?? 60));
  return db.getAllAsync<ReviewTransaction>(
    `${filters.includeCached ? REVIEW_SELECT.replace("FROM review_transactions", "FROM all_review_transactions") : REVIEW_SELECT} WHERE ${conditions.join(" AND ")} ORDER BY t.occurred_on DESC,t.id LIMIT ? OFFSET ?`,
    ...args,
    limit,
    Math.max(0, filters.offset ?? 0),
  );
}

export async function getReviewTransaction(
  db: SQLiteDatabase,
  id: string,
  includeCached = false,
) {
  return db.getFirstAsync<ReviewTransaction>(
    `${includeCached ? REVIEW_SELECT.replace("FROM review_transactions", "FROM all_review_transactions") : REVIEW_SELECT} WHERE t.id=? AND t.deleted_at IS NULL`,
    id,
  );
}

// An open details screen may outlive a pending row during background sync.
// Return the settled row so its current id is used for every subsequent edit.
export async function getReviewTransactionDetails(
  db: SQLiteDatabase,
  id: string,
) {
  const row = await getReviewTransaction(db, id, true);
  if (row) return row;
  const review = await getReview(db, id);
  return review?.duplicate_of
    ? getReviewTransaction(db, review.duplicate_of, true)
    : null;
}

export async function getReview(db: SQLiteDatabase, id: string) {
  return db.getFirstAsync<Review>(
    "SELECT * FROM transaction_reviews WHERE source_id=?",
    id,
  );
}

export async function writeReview(db: SQLiteDatabase, review: Review) {
  const columns = Object.keys(review) as (keyof Review)[];
  await db.runAsync(
    `INSERT INTO transaction_reviews(${columns.join(",")}) VALUES(${columns.map(() => "?").join(",")}) ON CONFLICT(source_id) DO UPDATE SET ${columns
      .filter((key) => key !== "source_id")
      .map((key) => `${key}=excluded.${key}`)
      .join(",")}`,
    ...columns.map((key) => review[key]),
  );
}

export function emptyReview(id: string): Review {
  return {
    source_id: id,
    state: "unreviewed",
    amount_minor: 0,
    category_id: null,
    note: null,
    classification: "ordinary",
    classification_origin: "user",
    rule_override: 0,
    counterpart_id: null,
    refund_of: null,
    duplicate_of: null,
    corrected_minor: null,
    corrected_on: null,
    corrected_currency: null,
    needs_review: 0,
    updated_at: new Date().toISOString(),
  };
}

export interface UndoDecision {
  id: string;
  before: Review | null;
  savedAt: string;
}

export async function setDecisions(
  db: SQLiteDatabase,
  ids: string[],
  state: ReviewState,
  amountMinor = 0,
  overwrite = false,
  protectReviewed = ids.length > 1,
): Promise<UndoDecision[]> {
  if (!ids.length) return [];
  if (state === "partial" && ids.length !== 1)
    throw new Error("Split one transaction at a time.");
  const undo: UndoDecision[] = [];
  await db.withExclusiveTransactionAsync(async (tx) => {
    for (const id of [...new Set(ids)]) {
      const source = await getReviewTransaction(tx, id);
      if (!source || !eligibleDiscretionaryDecision(source))
        throw new Error(
          "Select settled or pending expenses that are not transfers or duplicates.",
        );
      const before = await getReview(tx, id);
      if (protectReviewed && source.state !== "unreviewed" && !overwrite)
        throw new Error(
          "Choose whether to overwrite existing decisions before applying this selection.",
        );
      const total = Math.abs(source.signed_minor!);
      if (
        !Number.isSafeInteger(amountMinor) ||
        amountMinor < 0 ||
        (state === "partial" && amountMinor > total)
      )
        throw new Error(
          "The discretionary amount must be between zero and the full purchase amount.",
        );
      const actualState =
        state === "partial"
          ? amountMinor === 0
            ? "none"
            : amountMinor === total
              ? "full"
              : "partial"
          : state;
      const savedAt = new Date().toISOString() + `:${randomUUID()}`;
      await writeReview(tx, {
        ...(before ?? emptyReview(id)),
        state: actualState,
        rule_override: 1,
        amount_minor:
          actualState === "full"
            ? total
            : actualState === "partial"
              ? amountMinor
              : 0,
        needs_review: 0,
        updated_at: savedAt,
      });
      undo.push({ id, before, savedAt });
      undo.push(...(await validateRefundAllocations(tx, id)));
    }
  });
  return undo;
}

export async function enableDiscretionaryRulesForTransaction(
  db: SQLiteDatabase,
  id: string,
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const source = await getReviewTransaction(tx, id);
    if (
      !source ||
      source.source !== "bank" ||
      !eligibleDiscretionaryDecision(source)
    )
      throw new Error("Choose an eligible bank expense to use matching rules.");
    await writeReview(tx, {
      ...((await getReview(tx, id)) ?? emptyReview(id)),
      state: "unreviewed",
      amount_minor: 0,
      rule_override: 0,
      needs_review: 0,
      updated_at: new Date().toISOString() + `:${randomUUID()}`,
    });
    await validateRefundAllocations(tx, id);
  });
}

export async function undoDecisions(
  db: SQLiteDatabase,
  decisions: UndoDecision[],
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    for (const item of decisions) {
      const current = await getReview(tx, item.id);
      if (current?.updated_at !== item.savedAt)
        throw new Error(
          "This transaction changed since the decision. Review its current details before undoing.",
        );
      if (item.before) await writeReview(tx, item.before);
      else
        await tx.runAsync(
          "DELETE FROM transaction_reviews WHERE source_id=?",
          item.id,
        );
    }
  });
}

export async function annotateTransaction(
  db: SQLiteDatabase,
  id: string,
  changes: Partial<
    Pick<
      Review,
      | "note"
      | "category_id"
      | "corrected_minor"
      | "corrected_on"
      | "corrected_currency"
    >
  >,
) {
  if (
    changes.corrected_minor != null &&
    (!Number.isSafeInteger(changes.corrected_minor) ||
      changes.corrected_minor === 0)
  )
    throw new Error("Enter a valid nonzero signed amount.");
  if (changes.corrected_on != null && !isValidLocalDate(changes.corrected_on))
    throw new Error("Choose a valid reporting date.");
  if (
    changes.corrected_currency != null &&
    !/^[A-Z]{3}$/.test(changes.corrected_currency)
  )
    throw new Error("Enter a three-letter currency code.");
  await db.withExclusiveTransactionAsync(async (tx) => {
    const source = await getReviewTransaction(tx, id);
    if (!source)
      throw new Error("Transaction unavailable in the selected account scope.");
    if (
      source.source === "manual" &&
      ("corrected_minor" in changes ||
        "corrected_on" in changes ||
        "corrected_currency" in changes)
    )
      throw new Error("Edit manual source values in the manual entry form.");
    if (changes.category_id) {
      const category = await tx.getFirstAsync<{ kind: string }>(
        "SELECT kind FROM transaction_categories WHERE id=? AND deleted_at IS NULL",
        changes.category_id,
      );
      const expected =
        source.classification === "refund" ||
        (changes.corrected_minor ?? source.signed_minor ?? 0) < 0
          ? "expense"
          : "income";
      if (category?.kind !== expected)
        throw new Error(
          "Choose a category matching this transaction's financial classification.",
        );
    }
    await writeReview(tx, {
      ...((await getReview(tx, id)) ?? emptyReview(id)),
      ...changes,
      updated_at: new Date().toISOString(),
    });
    if (
      "corrected_minor" in changes ||
      "corrected_on" in changes ||
      "corrected_currency" in changes
    ) {
      await tx.runAsync(
        "UPDATE transaction_reviews SET needs_review=1,updated_at=? WHERE source_id=? AND state<>'unreviewed'",
        new Date().toISOString(),
        id,
      );
      await validateRefundAllocations(tx, id);
    }
  });
}

export async function markTransfer(
  db: SQLiteDatabase,
  id: string,
  confirmed: boolean,
  counterpartId?: string,
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const source = await getReviewTransaction(tx, id);
    if (!source) throw new Error("Transaction not found.");
    const old = await getReview(tx, id);
    // Clear the old counterpart together when unpairing or replacing a pair.
    if (old?.counterpart_id && old.counterpart_id !== counterpartId) {
      const pair = await getReview(tx, old.counterpart_id);
      if (pair?.counterpart_id === id)
        await writeReview(tx, {
          ...pair,
          classification: "ordinary",
          classification_origin: "user",
          counterpart_id: null,
          updated_at: new Date().toISOString(),
        });
    }
    if (counterpartId) {
      const pair = await getReviewTransaction(tx, counterpartId, true);
      if (
        !pair ||
        !pair.account_id ||
        !source.account_id ||
        pair.status !== "POSTED" ||
        source.status !== "POSTED" ||
        !pair.signed_minor ||
        !source.signed_minor ||
        !pair.currency ||
        pair.id === id ||
        pair.signed_minor !== -(source.signed_minor ?? 0) ||
        pair.currency !== source.currency ||
        pair.account_id === source.account_id
      )
        throw new Error(
          "Transfer legs must have opposite equal amounts in the same currency and different accounts.",
        );
      const existingPair = await getReview(tx, counterpartId);
      if (existingPair?.counterpart_id && existingPair.counterpart_id !== id)
        throw new Error(
          "That transaction is already paired. Unpair it before choosing a different counterpart.",
        );
      await writeReview(tx, {
        ...((await getReview(tx, counterpartId)) ?? emptyReview(counterpartId)),
        classification: confirmed ? "transfer" : "ordinary",
        classification_origin: "user",
        counterpart_id: confirmed ? id : null,
        updated_at: new Date().toISOString(),
      });
    }
    await writeReview(tx, {
      ...(old ?? emptyReview(id)),
      classification: confirmed ? "transfer" : "ordinary",
      classification_origin: "user",
      counterpart_id: confirmed ? (counterpartId ?? null) : null,
      refund_of: null,
      updated_at: new Date().toISOString(),
    });
    await validateRefundAllocations(tx, id);
    await tx.runAsync(
      "UPDATE bank_reconciliation_suggestions SET status=? WHERE kind='transfer' AND (source_id=? OR target_id=?)",
      confirmed ? "resolved" : "dismissed",
      id,
      id,
    );
  });
}

export async function markRefund(
  db: SQLiteDatabase,
  id: string,
  purchaseId: string | null,
  allocationMinor?: number,
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const refund = await getReviewTransaction(tx, id);
    if (
      !refund ||
      refund.status !== "POSTED" ||
      refund.attention ||
      (refund.signed_minor ?? 0) <= 0
    )
      throw new Error("Only a settled credit can be classified as a refund.");
    const purchase = purchaseId
      ? await getReviewTransaction(tx, purchaseId, true)
      : null;
    if (
      purchaseId &&
      (!purchase ||
        !eligibleExpense(purchase) ||
        purchase.currency !== refund.currency)
    )
      throw new Error("Choose an eligible purchase in the same currency.");
    const original = purchase ? discretionaryAmount(purchase) : 0;
    const used = purchaseId
      ? await tx.getFirstAsync<{ n: number }>(
          "SELECT COALESCE(SUM(r.amount_minor),0) AS n FROM transaction_reviews r JOIN all_review_transactions t ON t.id=r.source_id WHERE r.refund_of=? AND r.classification='refund' AND r.needs_review=0 AND t.deleted_at IS NULL AND t.status='POSTED' AND t.attention IS NULL AND t.signed_minor>0 AND r.source_id<>?",
          purchaseId,
          id,
        )
      : null;
    const remaining = Math.max(0, original - (used?.n ?? 0));
    const proposal = purchase
      ? Math.min(
          remaining,
          proportionalMinor(
            refund.signed_minor!,
            original,
            Math.abs(purchase.signed_minor!),
          ),
        )
      : 0;
    const allocation = allocationMinor ?? proposal;
    if (
      !Number.isSafeInteger(allocation) ||
      allocation < 0 ||
      allocation > refund.signed_minor! ||
      (purchase && allocation > remaining) ||
      (!purchase && allocation !== 0)
    )
      throw new Error(
        "Refund allocation exceeds the purchase's remaining discretionary amount.",
      );
    await writeReview(tx, {
      ...((await getReview(tx, id)) ?? emptyReview(id)),
      classification: "refund",
      classification_origin: "user",
      needs_review: 0,
      refund_of: purchaseId,
      counterpart_id: null,
      state: "none",
      amount_minor: allocation,
      category_id:
        purchase?.category_id ?? "11111111-1111-4111-8111-111111111105",
      updated_at: new Date().toISOString(),
    });
  });
}

export function proportionalMinor(
  amount: number,
  numerator: number,
  denominator: number,
): number {
  if (
    ![amount, numerator, denominator].every(Number.isSafeInteger) ||
    amount < 0 ||
    numerator < 0 ||
    denominator <= 0
  )
    throw new Error("Invalid proportional allocation.");
  return Number(
    (BigInt(amount) * BigInt(numerator) + BigInt(Math.floor(denominator / 2))) /
      BigInt(denominator),
  );
}

// Called within the caller's write transaction; invalid refunds are withheld, never clamped.
export async function validateRefundAllocations(
  db: SQLiteDatabase,
  purchaseId: string,
): Promise<UndoDecision[]> {
  const refunds = await db.getAllAsync<Review>(
    "SELECT * FROM transaction_reviews WHERE refund_of=? AND classification='refund'",
    purchaseId,
  );
  if (!refunds.length) return [];
  const purchase = await getReviewTransaction(db, purchaseId, true);
  const cap = purchase ? discretionaryAmount(purchase) : 0;
  const active: { review: Review; source: ReviewTransaction }[] = [];
  for (const review of refunds) {
    const source = await getReviewTransaction(db, review.source_id, true);
    if (source) active.push({ review, source });
  }
  const total = active
    .filter(
      ({ review, source }) =>
        !review.needs_review && source.status === "POSTED" && !source.attention,
    )
    .reduce((sum, { review }) => sum + review.amount_minor, 0);
  const changes: UndoDecision[] = [];
  for (const { review, source } of active) {
    if (
      !review.needs_review &&
      review.amount_minor > 0 &&
      (total > cap ||
        source.signed_minor === null ||
        review.amount_minor > source.signed_minor ||
        source.currency !== purchase?.currency ||
        !purchase ||
        !eligibleExpense(purchase))
    ) {
      const savedAt = new Date().toISOString() + `:${randomUUID()}`;
      await writeReview(db, {
        ...review,
        needs_review: 1,
        updated_at: savedAt,
      });
      changes.push({ id: review.source_id, before: review, savedAt });
    }
  }
  return changes;
}

export async function clearRefund(db: SQLiteDatabase, id: string) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const review = await getReview(tx, id);
    if (review?.classification === "refund")
      await writeReview(tx, {
        ...review,
        classification: "ordinary",
        classification_origin: "user",
        needs_review: 0,
        refund_of: null,
        amount_minor: 0,
        state: "unreviewed",
        category_id: null,
        updated_at: new Date().toISOString(),
      });
  });
}

export async function linkManualDuplicate(
  db: SQLiteDatabase,
  manualId: string,
  bankId: string | null,
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const manual = await getReviewTransaction(tx, manualId);
    if (!manual || manual.source !== "manual")
      throw new Error("Choose a manual transaction.");
    const existing = await getReview(tx, manualId);
    if (bankId) {
      const bank = await getReviewTransaction(tx, bankId);
      if (
        !bank ||
        bank.source !== "bank" ||
        bank.signed_minor !== manual.signed_minor ||
        bank.currency !== manual.currency
      )
        throw new Error(
          "Choose the matching bank transaction with the same amount and currency.",
        );
      const bankReview = await getReview(tx, bankId);
      if (
        bankReview &&
        (bankReview.state !== "unreviewed" ||
          bankReview.classification !== "ordinary" ||
          bankReview.note !== null ||
          bankReview.category_id !== null)
      )
        throw new Error(
          "The bank transaction already has a decision. Resolve it before linking this manual entry.",
        );
      await writeReview(tx, {
        ...(existing ?? emptyReview(bankId)),
        source_id: bankId,
        duplicate_of: null,
        note: existing?.note ?? manual.source_note,
        category_id: manual.category_id,
        updated_at: new Date().toISOString(),
      });
    }
    await writeReview(tx, {
      ...(existing ?? emptyReview(manualId)),
      duplicate_of: bankId,
      updated_at: new Date().toISOString(),
    });
  });
}

export interface CoverageInterval {
  from_on: string;
  to_on: string;
}
export function mergeCoverageIntervals(
  intervals: CoverageInterval[],
): CoverageInterval[] {
  const result: CoverageInterval[] = [];
  for (const interval of [...intervals].sort((a, b) =>
    a.from_on.localeCompare(b.from_on),
  )) {
    if (
      !isValidLocalDate(interval.from_on) ||
      !isValidLocalDate(interval.to_on) ||
      interval.from_on > interval.to_on
    )
      throw new Error("Invalid history coverage interval.");
    const last = result.at(-1);
    if (last && interval.from_on <= shiftLocalDateDays(last.to_on, 1)) {
      if (interval.to_on > last.to_on) last.to_on = interval.to_on;
    } else result.push({ ...interval });
  }
  return result;
}

export async function saveDiscretionaryBudget(
  db: SQLiteDatabase,
  month: string,
  amountMinor: number | null,
  mode: "default" | "override",
) {
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    (amountMinor !== null &&
      (!Number.isSafeInteger(amountMinor) || amountMinor <= 0))
  )
    throw new Error("Choose a month and a positive budget amount.");
  await db.runAsync(
    `INSERT INTO discretionary_budgets(id,month,mode,amount_minor,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(month,mode) DO UPDATE SET amount_minor=excluded.amount_minor,updated_at=excluded.updated_at`,
    randomUUID(),
    month,
    mode,
    amountMinor,
    new Date().toISOString(),
  );
}

export async function getDiscretionaryBudget(
  db: SQLiteDatabase,
  month: string,
): Promise<number | null> {
  const row = await db.getFirstAsync<{ amount_minor: number | null }>(
    `SELECT amount_minor FROM discretionary_budgets WHERE (mode='override' AND month=?) OR (mode='default' AND month<=?) ORDER BY CASE mode WHEN 'override' THEN 0 ELSE 1 END,month DESC LIMIT 1`,
    month,
    month,
  );
  return row?.amount_minor ?? null;
}

export async function discretionarySummary(
  db: SQLiteDatabase,
  month = sydneyDate().slice(0, 7),
  today = sydneyDate(),
) {
  // Use the exact same eligibility rules for summaries and review rows.
  const rows = await db.getAllAsync<ReviewTransaction>(
    `${REVIEW_SELECT} WHERE t.deleted_at IS NULL AND (substr(t.occurred_on,1,7)=? OR t.occurred_on IS NULL)`,
    month,
  );
  const unresolved = rows.filter(
    (row) =>
      eligibleDiscretionaryDecision(row) &&
      (row.state === "unreviewed" ||
        row.needs_review ||
        (row.state === "partial" &&
          (row.allocation_minor > Math.abs(row.signed_minor!) ||
            (row.status === "POSTED" &&
              row.allocation_minor === Math.abs(row.signed_minor!))))),
  );
  const spentMinor = rows.reduce(
    (sum, row) => sum + discretionaryAmount(row),
    0,
  );
  const spentBeforeTodayMinor = rows.reduce(
    (sum, row) =>
      sum +
      (row.occurred_on && row.occurred_on < today
        ? discretionaryAmount(row)
        : 0),
    0,
  );
  const spentTodayMinor = rows.reduce(
    (sum, row) =>
      sum + (row.occurred_on === today ? discretionaryAmount(row) : 0),
    0,
  );
  const budgetMinor = await getDiscretionaryBudget(db, month);
  return {
    monthEndsOn: `${month}-${daysInMonth(month)}`,
    spentMinor,
    budgetMinor,
    daily: calculateDiscretionaryPlan({
      month,
      today,
      budgetMinor,
      spentMinor,
      spentBeforeTodayMinor,
      spentTodayMinor,
    }),
    unreviewedCount: unresolved.length,
    unreviewedMinor: unresolved.reduce(
      (sum, row) => sum + Math.abs(row.signed_minor!),
      0,
    ),
    attentionCount: rows.filter(
      (row) => row.attention || row.status === "UNKNOWN" || row.needs_review,
    ).length,
  };
}

/** Monthly allocations use the same rules as the discretionary card, including refunds. */
export async function discretionaryTrends(
  db: SQLiteDatabase,
  endMonth: string,
  rangeMonths: 3 | 6 | 9 | 12 = 6,
) {
  const firstMonth = shiftMonth(endMonth, -(rangeMonths - 1));
  const rows = await db.getAllAsync<ReviewTransaction>(
    `${REVIEW_SELECT} WHERE t.deleted_at IS NULL AND (t.occurred_on BETWEEN ? AND ? OR t.occurred_on IS NULL)`,
    monthDate(firstMonth, 1),
    monthDate(endMonth, 31),
  );
  const points = Array.from({ length: rangeMonths }, (_, index) => ({
    month: shiftMonth(firstMonth, index),
    spentMinor: 0,
  }));
  const byMonth = new Map(points.map((point) => [point.month, point]));
  for (const row of rows) {
    const point = byMonth.get(row.occurred_on?.slice(0, 7) ?? "");
    if (point) point.spentMinor += discretionaryAmount(row);
  }
  return {
    points,
    selectedMinor: points.at(-1)!.spentMinor,
    averageMinor: Math.round(
      points.reduce((sum, point) => sum + point.spentMinor, 0) / rangeMonths,
    ),
    unreviewedCount: rows.filter(
      (row) =>
        eligibleDiscretionaryDecision(row) &&
        (row.state === "unreviewed" ||
          row.needs_review ||
          (row.state === "partial" &&
            (row.allocation_minor > Math.abs(row.signed_minor!) ||
              (row.status === "POSTED" &&
                row.allocation_minor === Math.abs(row.signed_minor!))))),
    ).length,
    attentionCount: rows.filter(
      (row) => row.attention || row.status === "UNKNOWN" || row.needs_review,
    ).length,
  };
}

/** Daily cumulative discretionary totals and a same-day average of prior months. */
export async function discretionaryDailyPace(
  db: SQLiteDatabase,
  endMonth: string,
  comparisonMonths: 1 | 3 | 6 | 12 = 3,
  today = sydneyDate(),
) {
  const selectedThroughDay =
    endMonth === today.slice(0, 7)
      ? Number(today.slice(8, 10))
      : daysInMonth(endMonth);
  const firstMonth = shiftMonth(endMonth, -comparisonMonths);
  const sourceRows = await db.getAllAsync<ReviewTransaction>(
    `${REVIEW_SELECT} WHERE t.deleted_at IS NULL AND t.occurred_on BETWEEN ? AND ?`,
    monthDate(firstMonth, 1),
    monthDate(endMonth, selectedThroughDay),
  );
  const months = Array.from({ length: comparisonMonths + 1 }, (_, index) =>
    shiftMonth(firstMonth, index),
  );
  const dailyByMonth = new Map(
    months.map((month) => [month, new Map<number, number>()]),
  );
  for (const row of sourceRows) {
    const month = row.occurred_on!.slice(0, 7);
    const daily = dailyByMonth.get(month);
    if (!daily) continue;
    const day = Number(row.occurred_on!.slice(8, 10));
    const cutoff =
      month === endMonth
        ? selectedThroughDay
        : Math.min(selectedThroughDay, daysInMonth(month));
    if (day > cutoff) continue;
    daily.set(day, (daily.get(day) ?? 0) + discretionaryAmount(row));
  }

  let selectedCumulative = 0;
  const comparisonCumulative = Array.from(
    { length: comparisonMonths },
    () => 0,
  );
  const points = Array.from({ length: selectedThroughDay }, (_, index) => {
    const day = index + 1;
    const selectedDaily = dailyByMonth.get(endMonth)!;
    selectedCumulative += selectedDaily.get(day) ?? 0;
    comparisonCumulative.forEach((_, monthIndex) => {
      const priorMonth = months[monthIndex];
      if (day <= daysInMonth(priorMonth))
        comparisonCumulative[monthIndex] +=
          dailyByMonth.get(priorMonth)!.get(day) ?? 0;
    });
    return {
      day,
      selectedMinor: selectedCumulative,
      comparisonMinor: Math.round(
        comparisonCumulative.reduce((sum, amount) => sum + amount, 0) /
          comparisonMonths,
      ),
    };
  });
  return { points, selectedThroughDay, comparisonMonths };
}

export async function includeManualEntries(
  db: SQLiteDatabase,
  include: boolean,
) {
  await db.runAsync(
    "UPDATE banking_preferences SET include_manual=? WHERE id=1",
    Number(include),
  );
}

export async function getBankingPreferences(db: SQLiteDatabase) {
  const row = await db.getFirstAsync<{ include_manual: number }>(
    "SELECT include_manual FROM banking_preferences WHERE id=1",
  );
  return { includeManual: row?.include_manual !== 0 };
}

export async function bankingCompleteness(
  db: SQLiteDatabase,
  month: string,
  today = sydneyDate(),
) {
  const accounts = (await listAccounts(db)).filter(
    (account) => account.selected,
  );
  const from = monthDate(month, 1),
    to = monthDate(month, 31) < today ? monthDate(month, 31) : today;
  const coverage = await db.getAllAsync<
    CoverageInterval & { account_id: string }
  >("SELECT account_id,from_on,to_on FROM bank_sync_coverage");
  const states = await db.getAllAsync<{
    account_id: string;
    last_success_at: string | null;
    outstanding_from: string | null;
    last_attempt_at: string | null;
  }>(
    "SELECT account_id,last_success_at,outstanding_from,last_attempt_at FROM bank_sync_state",
  );
  const incomplete = accounts.filter((account) => {
    const state = states.find((value) => value.account_id === account.id);
    return (
      !account.available ||
      !state?.last_success_at ||
      Boolean(state.outstanding_from) ||
      !mergeCoverageIntervals(
        coverage.filter((value) => value.account_id === account.id),
      ).some((interval) => interval.from_on <= from && interval.to_on >= to)
    );
  });
  const successes = accounts
    .map(
      (account) =>
        states.find((state) => state.account_id === account.id)
          ?.last_success_at,
    )
    .filter((value): value is string => Boolean(value))
    .sort();
  const pending = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) AS n FROM review_transactions WHERE deleted_at IS NULL AND status='PENDING' AND substr(occurred_on,1,7)=?",
    month,
  );
  return {
    incompleteAccounts: incomplete.length,
    trackedAccounts: accounts.length,
    pendingCount: pending?.n ?? 0,
    incompleteImports: accounts.filter((account) => {
      const state = states.find((value) => value.account_id === account.id);
      return (
        state?.last_attempt_at &&
        (!state.last_success_at ||
          state.last_attempt_at > state.last_success_at)
      );
    }).length,
    oldestSuccess:
      successes.length === accounts.length ? (successes[0] ?? null) : null,
    futureMonth: from > today,
  };
}
