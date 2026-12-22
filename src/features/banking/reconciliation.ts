import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { daysBetween } from "@/shared/dates";
import { emptyReview, getReview, writeReview } from "./repository";
import { reconcilePendingTransactions } from "./pending-reconciliation";

import {
  ownTransferMatches,
  transferRecord,
  type TransferFact,
  type TransferAccount,
} from "./own-transfer-matching";
import type { Review } from "./repository";

export interface Suggestion {
  id: string;
  source_id: string;
  target_id: string;
  kind: "transfer";
  evidence: string;
  status: "open" | "dismissed" | "resolved";
}
export async function reconcileTransactions(db: SQLiteDatabase) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    await reconcilePendingTransactions(tx);
    const accounts = await tx.getAllAsync<TransferAccount>(
      "SELECT id,connection_id,provider,masked_number FROM bank_accounts",
    );
    const facts = await tx.getAllAsync<TransferFact>(
      `SELECT b.id,b.account_id,a.connection_id,a.provider,
       COALESCE(r.corrected_minor,b.signed_minor) AS signed_minor,COALESCE(r.corrected_on,b.occurred_on) AS occurred_on,
       COALESCE(r.corrected_currency,b.currency) AS currency,b.status,b.raw_json,b.attention,
       r.needs_review,r.duplicate_of,r.classification,r.classification_origin
       FROM bank_transactions b JOIN bank_accounts a ON a.id=b.account_id
       LEFT JOIN transaction_reviews r ON r.source_id=b.id WHERE b.deleted_at IS NULL`,
    );
    const matches = ownTransferMatches(facts, accounts);
    const oldPairs = await tx.getAllAsync<Review>(
      "SELECT * FROM transaction_reviews WHERE classification='transfer' AND classification_origin='auto'",
    );
    // Revalidate both legs, including hidden/cancelled pending facts. All updates
    // share this transaction so exclusions and reciprocal links change together.
    for (const review of oldPairs) {
      if (matches.get(review.source_id) === review.counterpart_id) continue;
      await writeReview(tx, {
        ...review,
        classification: "ordinary",
        counterpart_id: null,
        updated_at: new Date().toISOString(),
      });
    }
    for (const [sourceId, targetId] of matches) {
      const review = await getReview(tx, sourceId);
      if (
        review?.classification !== "transfer" ||
        review.counterpart_id !== targetId
      )
        await writeReview(tx, {
          ...(review ?? emptyReview(sourceId)),
          classification: "transfer",
          classification_origin: "auto",
          counterpart_id: targetId,
          updated_at: new Date().toISOString(),
        });
      await tx.runAsync(
        "UPDATE bank_reconciliation_suggestions SET status='resolved' WHERE kind='transfer' AND (source_id=? OR target_id=?)",
        sourceId,
        sourceId,
      );
    }
    // Keep the existing, explicitly confirmed suggestion path for weaker evidence.
    const settled = facts.filter(
      (fact) =>
        fact.status === "POSTED" &&
        fact.signed_minor &&
        fact.currency &&
        fact.occurred_on &&
        !fact.duplicate_of &&
        !matches.has(fact.id) &&
        (!fact.classification ||
          fact.classification === "ordinary" ||
          (fact.classification === "transfer" &&
            fact.classification_origin === "auto")),
    );
    const settledByAmount = new Map<string, TransferFact[]>();
    const amountKey = (fact: TransferFact, amount: number) =>
      JSON.stringify([fact.connection_id, fact.currency, amount]);
    for (const fact of settled) {
      const key = amountKey(fact, fact.signed_minor!);
      settledByAmount.set(key, [...(settledByAmount.get(key) ?? []), fact]);
    }
    for (const fact of settled) {
      const record = transferRecord(fact);
      if (
        record.transactionType !== "TRANSFER_OUTGOING" &&
        record.transactionType !== "TRANSFER_INCOMING" &&
        !/transfer|repayment/i.test(String(record.description ?? ""))
      )
        continue;
      for (const other of settledByAmount.get(
        amountKey(fact, -fact.signed_minor!),
      ) ?? []) {
        if (
          other.account_id === fact.account_id ||
          other.connection_id !== fact.connection_id ||
          other.signed_minor !== -fact.signed_minor! ||
          other.currency !== fact.currency ||
          Math.abs(daysBetween(fact.occurred_on!, other.occurred_on!)) > 3
        )
          continue;
        await tx.runAsync(
          `INSERT INTO bank_reconciliation_suggestions(id,source_id,target_id,kind,evidence) VALUES(?,?,?,'transfer',?) ON CONFLICT(source_id,target_id,kind) DO NOTHING`,
          randomUUID(),
          fact.id,
          other.id,
          "Opposite equal amounts on owned accounts within three days. Confirm ownership and purpose; similarity alone does not exclude spending.",
        );
      }
    }
  });
}

export function listSuggestions(
  db: SQLiteDatabase,
  sourceId?: string,
): Promise<Suggestion[]> {
  return db.getAllAsync<Suggestion>(
    `SELECT s.* FROM bank_reconciliation_suggestions s JOIN bank_transactions b ON b.id=s.source_id
     JOIN bank_transactions target ON target.id=s.target_id AND target.deleted_at IS NULL
     JOIN bank_accounts a ON a.id=b.account_id
     WHERE s.status='open' AND s.kind='transfer' AND b.deleted_at IS NULL AND a.selected=1
     ${sourceId ? "AND s.source_id=?" : ""} ORDER BY s.kind,s.id`,
    ...(sourceId ? [sourceId] : []),
  );
}
export async function dismissSuggestion(db: SQLiteDatabase, id: string) {
  await db.runAsync(
    "UPDATE bank_reconciliation_suggestions SET status='dismissed' WHERE id=?",
    id,
  );
}
