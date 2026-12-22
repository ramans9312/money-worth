import type { SQLiteDatabase } from "expo-sqlite";
import {
  daysBetween,
  isValidLocalDate,
  shiftLocalDateDays,
} from "@/shared/dates";
import { isCancelledStatus, type SourceRecord } from "./normalise";
import { sameCbaSettlementMerchant } from "./settlement-merchant";
import { listPendingMatchCandidates } from "./pending-match-candidates";
import {
  canCarryPendingDecision,
  emptyReview,
  getReview,
  getReviewTransaction,
  validateRefundAllocations,
  writeReview,
} from "./repository";

interface SettlementFact {
  id: string;
  account_id: string;
  provider: string;
  signed_minor: number | null;
  currency: string | null;
  occurred_on: string | null;
  description: string;
  merchant: string | null;
  status: string;
  attention: string | null;
  raw_json: string;
  deleted_at: string | null;
  duplicate_of: string | null;
  linked_settlement: number;
  first_seen_at: string;
}

function raw(fact: SettlementFact): SourceRecord {
  try {
    const record = JSON.parse(fact.raw_json);
    return record && typeof record === "object" && !Array.isArray(record)
      ? record
      : {};
  } catch {
    return {};
  }
}

function merchantLabel(value: unknown): string {
  if (typeof value !== "string") return "";
  const label = value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\b(?:pending|processing)\b/g, " ")
    .trim()
    .replace(
      /^(?:(?:debit|credit|visa|mastercard|eftpos)\s+)?card\s+(?:purchase|payment)\s+/,
      "",
    )
    .replace(
      /^(?:visa purchase|mastercard purchase|eftpos purchase|purchase|pos)\s+/,
      "",
    )
    .replace(/\s+(?:au|aus|australia)$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return label.length >= 4 &&
    !/^(?:bank transaction|card payment|card purchase|payment|purchase|transfer|pending)$/.test(
      label,
    )
    ? label
    : "";
}

function sameMerchantOrReference(a: SettlementFact, b: SettlementFact) {
  const left = raw(a),
    right = raw(b);
  const reference =
    typeof left.reference === "string" ? left.reference.trim() : "";
  if (
    reference.length >= 8 &&
    /\d/.test(reference) &&
    !/card|pan|redact|masked|ending|xxxx|\*{2,}/i.test(reference) &&
    !/^(?:payment|purchase|transfer|pending)\s*\d*$/i.test(reference) &&
    reference ===
      (typeof right.reference === "string" ? right.reference.trim() : "")
  )
    return true;
  const names = (fact: SettlementFact, record: SourceRecord) =>
    [fact.merchant, record.merchantName, fact.description, record.description]
      .map(merchantLabel)
      .filter(Boolean);
  const leftNames = new Set(names(a, left));
  if (names(b, right).some((name) => leftNames.has(name))) return true;
  // Some holders provide merchantName only while pending, then put it in the
  // longer settled description. Require the named merchant as complete words.
  const namedMerchantInDescription = (
    merchant: unknown,
    description: string,
  ) => {
    const name = merchantLabel(merchant),
      label = merchantLabel(description);
    return name.length >= 5 && ` ${label} `.includes(` ${name} `);
  };
  return (
    namedMerchantInDescription(
      a.merchant ?? left.merchantName,
      b.description,
    ) ||
    namedMerchantInDescription(
      b.merchant ?? right.merchantName,
      a.description,
    ) ||
    sameCbaSettlementMerchant(
      a.provider,
      { merchant: a.merchant, description: a.description, record: left },
      { merchant: b.merchant, description: b.description, record: right },
      merchantLabel,
    )
  );
}

function matchesSettlement(pending: SettlementFact, posted: SettlementFact) {
  return (
    pending.account_id === posted.account_id &&
    pending.currency === posted.currency &&
    pending.signed_minor === posted.signed_minor &&
    pending.occurred_on &&
    posted.occurred_on &&
    daysBetween(pending.occurred_on, posted.occurred_on) >= 0 &&
    daysBetween(pending.occurred_on, posted.occurred_on) <= 7 &&
    Date.parse(posted.first_seen_at) >= Date.parse(pending.first_seen_at) &&
    sameMerchantOrReference(pending, posted)
  );
}

// Run inside the caller's transaction so source publication and decision inheritance
// become visible together. Archived, unlinked pending facts remain matchable for late settlements.
export async function reconcilePendingTransactions(
  db: SQLiteDatabase,
  accountId?: string,
) {
  // Replacement suggestions are obsolete, including old dismissed suggestions.
  // Saved annotations and past dismissals must not veto a reliable bank match.
  await db.runAsync(
    "UPDATE bank_reconciliation_suggestions SET status='resolved' WHERE kind='pending' AND status<>'resolved'",
  );
  const facts = await db.getAllAsync<SettlementFact>(
    `SELECT b.*,a.provider,r.duplicate_of,
       EXISTS(SELECT 1 FROM transaction_reviews linked JOIN bank_transactions prior ON prior.id=linked.source_id
       WHERE linked.duplicate_of=b.id) AS linked_settlement FROM bank_transactions b
     JOIN bank_accounts a ON a.id=b.account_id
     LEFT JOIN transaction_reviews r ON r.source_id=b.id
     WHERE (b.deleted_at IS NULL OR b.status='PENDING')
       AND r.duplicate_of IS NULL ${accountId ? "AND b.account_id=?" : ""}`,
    ...(accountId ? [accountId] : []),
  );
  const now = new Date().toISOString();
  for (const fact of facts) {
    if (isCancelledStatus(raw(fact).status)) {
      await db.runAsync(
        "UPDATE bank_transactions SET deleted_at=? WHERE id=?",
        now,
        fact.id,
      );
      await db.runAsync(
        "UPDATE bank_reconciliation_suggestions SET status='resolved' WHERE source_id=? OR target_id=?",
        fact.id,
        fact.id,
      );
      fact.deleted_at = now;
    }
  }
  const valid = facts.filter(
    (fact) =>
      !isCancelledStatus(raw(fact).status) &&
      fact.signed_minor !== null &&
      fact.signed_minor !== 0 &&
      fact.currency &&
      fact.occurred_on &&
      isValidLocalDate(fact.occurred_on) &&
      !fact.attention,
  );
  const pending = valid.filter((fact) => fact.status === "PENDING");
  const posted = valid.filter(
    (fact) =>
      fact.status === "POSTED" && !fact.deleted_at && !fact.linked_settlement,
  );
  const byAccountDay = new Map<string, SettlementFact[]>();
  const dayKey = (fact: SettlementFact, date: string) =>
    `${fact.account_id}:${fact.currency}:${date}`;
  for (const fact of posted) {
    const key = dayKey(fact, fact.occurred_on!);
    const bucket = byAccountDay.get(key) ?? [];
    bucket.push(fact);
    byAccountDay.set(key, bucket);
  }
  const reliable = new Map(
    pending.map((source) => {
      const nearby = Array.from(
        { length: 8 },
        (_, index) =>
          byAccountDay.get(
            dayKey(source, shiftLocalDateDays(source.occurred_on!, index)),
          ) ?? [],
      ).flat();
      return [
        source.id,
        nearby.filter((target) => matchesSettlement(source, target)),
      ];
    }),
  );
  for (const source of pending) {
    const matches = reliable.get(source.id)!;
    if (matches.length !== 1) continue;
    const target = matches[0];
    const reverse = pending.filter((other) =>
      reliable.get(other.id)!.some((candidate) => candidate.id === target.id),
    );
    if (reverse.length !== 1) continue;
    await inheritPendingTransaction(db, source.id, target.id);
  }
}

async function inheritPendingTransaction(
  db: SQLiteDatabase,
  pendingId: string,
  postedId: string,
) {
  const sources = await db.getAllAsync<SettlementFact>(
    `SELECT b.*,a.provider,r.duplicate_of,
       EXISTS(SELECT 1 FROM transaction_reviews linked JOIN bank_transactions prior ON prior.id=linked.source_id
       WHERE linked.duplicate_of=b.id) AS linked_settlement FROM bank_transactions b
     JOIN bank_accounts a ON a.id=b.account_id
     LEFT JOIN transaction_reviews r ON r.source_id=b.id WHERE b.id IN (?,?)`,
    pendingId,
    postedId,
  );
  const pending = sources.find((row) => row.id === pendingId),
    posted = sources.find((row) => row.id === postedId);
  if (
    !pending ||
    !posted ||
    pendingId === postedId ||
    pending.duplicate_of ||
    isCancelledStatus(raw(pending).status) ||
    pending.status !== "PENDING" ||
    posted.status !== "POSTED" ||
    posted.deleted_at ||
    posted.duplicate_of ||
    posted.linked_settlement ||
    pending.account_id !== posted.account_id ||
    pending.currency !== posted.currency ||
    pending.signed_minor !== posted.signed_minor
  ) {
    throw new Error(
      "Choose an unlinked pending and posted record on the same account in the same currency.",
    );
  }
  const old = await getReview(db, pendingId),
    existing = await getReview(db, postedId);
  const hasPendingChoice = old && old.state !== "unreviewed";
  // A saved pending decision wins on the first match. With no pending decision,
  // keep any settled choice rather than resetting it because of a pending note.
  const decision = hasPendingChoice ? old : (existing ?? old);
  const postedSource = await getReviewTransaction(db, postedId, true);
  const carry =
    decision &&
    postedSource &&
    canCarryPendingDecision(
      { ...decision, needs_review: 0 },
      {
        ...postedSource,
        signed_minor: posted.signed_minor,
        currency: posted.currency,
        occurred_on: posted.occurred_on,
        classification: decision.classification,
      },
    );
  if (decision)
    await writeReview(db, {
      ...decision,
      source_id: postedId,
      duplicate_of: null,
      note: existing?.note ?? old?.note ?? null,
      category_id: existing?.category_id ?? old?.category_id ?? null,
      state:
        hasPendingChoice &&
        carry &&
        decision.state === "partial" &&
        decision.amount_minor === Math.abs(posted.signed_minor!)
          ? "full"
          : decision.state,
      amount_minor:
        hasPendingChoice && carry && decision.state === "full"
          ? Math.abs(posted.signed_minor!)
          : decision.amount_minor,
      needs_review: hasPendingChoice ? (carry ? 0 : 1) : decision.needs_review,
      updated_at: new Date().toISOString(),
    });
  await writeReview(db, {
    ...(old ?? emptyReview(pendingId)),
    duplicate_of: postedId,
  });
  await db.runAsync(
    "UPDATE bank_transactions SET deleted_at=? WHERE id=?",
    new Date().toISOString(),
    pendingId,
  );
  await db.runAsync(
    "UPDATE transaction_reviews SET refund_of=? WHERE refund_of=?",
    postedId,
    pendingId,
  );
  await validateRefundAllocations(db, postedId);
  await db.runAsync(
    "UPDATE bank_reconciliation_suggestions SET status='resolved' WHERE kind='pending' AND (source_id=? OR target_id=?)",
    pendingId,
    postedId,
  );
}

/** User-confirmed fallback. Recheck the preview inside the same atomic write. */
export async function confirmPendingMatch(
  db: SQLiteDatabase,
  settledId: string,
  pendingId: string,
  version: string,
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    const candidates = await listPendingMatchCandidates(tx, [settledId]);
    const match = candidates[settledId]?.find(
      (candidate) => candidate.pendingId === pendingId,
    );
    if (!match || match.version !== version)
      throw new Error(
        "These transactions changed or were already matched. Review the refreshed pending matches and try again.",
      );
    await inheritPendingTransaction(tx, pendingId, settledId);
  });
}
