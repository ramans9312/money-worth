import type { SQLiteDatabase } from "expo-sqlite";
import { daysBetween, isValidLocalDate } from "@/shared/dates";
import { isCancelledStatus } from "./normalise";
import type { ReviewState } from "./repository";

interface MatchFact {
  id: string;
  account_id: string;
  account_name: string;
  selected: number;
  signed_minor: number | null;
  currency: string | null;
  occurred_on: string | null;
  description: string;
  merchant: string | null;
  status: string;
  attention: string | null;
  raw_json: string;
  fingerprint: string;
  deleted_at: string | null;
  duplicate_of: string | null;
  classification: string | null;
  counterpart_id: string | null;
  refund_of: string | null;
  state: ReviewState | null;
  amount_minor: number | null;
  review_updated_at: string | null;
  note: string | null;
  category_id: string | null;
  needs_review: number | null;
  classification_origin: string | null;
  rule_override: number | null;
  corrected_minor: number | null;
  corrected_on: string | null;
  corrected_currency: string | null;
  linked_settlement: number;
}

export interface PendingMatchCandidate {
  settledId: string;
  pendingId: string;
  description: string;
  occurredOn: string;
  accountName: string;
  signedMinor: number;
  currency: string;
  state: ReviewState;
  allocationMinor: number;
  archived: boolean;
  daysEarlier: number;
  similarity: number;
  /** A snapshot of both source facts and saved decisions, checked on confirmation. */
  version: string;
}

const FACT_SELECT = `SELECT b.*,COALESCE(a.alias,a.name) AS account_name,a.selected,
  r.duplicate_of,r.classification,r.counterpart_id,r.refund_of,r.state,r.amount_minor,
  r.updated_at AS review_updated_at,r.corrected_minor,r.corrected_on,r.corrected_currency,
  r.note,r.category_id,r.needs_review,r.classification_origin,r.rule_override,
  EXISTS(SELECT 1 FROM transaction_reviews linked WHERE linked.duplicate_of=b.id) AS linked_settlement
  FROM bank_transactions b JOIN bank_accounts a ON a.id=b.account_id
  LEFT JOIN transaction_reviews r ON r.source_id=b.id`;

function source(fact: MatchFact): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(fact.raw_json);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function eligible(fact: MatchFact) {
  return (
    fact.selected === 1 &&
    Number.isSafeInteger(fact.signed_minor) &&
    fact.signed_minor !== 0 &&
    fact.currency &&
    /^[A-Z]{3}$/.test(fact.currency) &&
    fact.occurred_on &&
    isValidLocalDate(fact.occurred_on) &&
    !fact.attention &&
    !fact.duplicate_of &&
    !fact.linked_settlement &&
    !fact.counterpart_id &&
    !fact.refund_of &&
    (!fact.classification || fact.classification === "ordinary") &&
    fact.corrected_minor === null &&
    fact.corrected_on === null &&
    fact.corrected_currency === null &&
    !isCancelledStatus(source(fact).status)
  );
}

function name(value: unknown) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(
      /\b(?:pending|processing|debit|credit|visa|mastercard|eftpos|card|purchase|payment|pos|au|aus|australia|nsw|ns|qld|ql|vic|vi|tas|ta|wa|sa|nt|act)\b/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

function nameSimilarity(a: MatchFact, b: MatchFact) {
  const names = (fact: MatchFact) =>
    [fact.merchant, fact.description, source(fact).merchantName]
      .map(name)
      .filter(
        (label) =>
          label.length >= 4 &&
          !/^(bank transaction|transfer|refund|unknown)$/.test(label),
      );
  let best = 0;
  for (const left of names(a))
    for (const right of names(b)) {
      if (left === right) {
        best = 1;
        continue;
      }
      const words = left.split(" ");
      // Shared words support longer descriptors; very close spellings also
      // allow a single-word merchant typo. These are suggestions only.
      const sharedWord = words.some(
        (word) =>
          word.length >= 3 &&
          /\p{L}/u.test(word) &&
          right.split(" ").includes(word),
      );
      const grams = (label: string) => {
        const compact = label.replace(/ /g, "");
        return new Set(
          Array.from({ length: compact.length - 1 }, (_, index) =>
            compact.slice(index, index + 2),
          ),
        );
      };
      const l = grams(left),
        r = grams(right);
      const similarity =
        (2 * [...l].filter((gram) => r.has(gram)).length) / (l.size + r.size);
      if (
        sharedWord ||
        (Math.min(left.length, right.length) >= 6 && similarity >= 0.8)
      )
        best = Math.max(best, similarity);
    }
  return best;
}

/** Advisory only. This never changes classifications, decisions or totals. */
export async function listPendingMatchCandidates(
  db: SQLiteDatabase,
  settledIds: string[],
): Promise<Record<string, PendingMatchCandidate[]>> {
  const ids = [...new Set(settledIds)];
  const result: Record<string, PendingMatchCandidate[]> = Object.fromEntries(
    ids.map((id) => [id, []]),
  );
  if (!ids.length) return result;
  const targets: MatchFact[] = [];
  for (let offset = 0; offset < ids.length; offset += 200) {
    const chunk = ids.slice(offset, offset + 200);
    targets.push(
      ...(await db.getAllAsync<MatchFact>(
        `${FACT_SELECT} WHERE b.id IN (${chunk.map(() => "?").join(",")}) AND b.status='POSTED' AND b.deleted_at IS NULL`,
        ...chunk,
      )),
    );
  }
  if (!targets.some(eligible)) return result;
  const pending = (
    await db.getAllAsync<MatchFact>(`${FACT_SELECT} WHERE b.status='PENDING'`)
  ).filter(eligible);
  for (const settled of targets.filter(eligible)) {
    for (const candidate of pending) {
      if (
        settled.account_id !== candidate.account_id ||
        settled.currency !== candidate.currency ||
        settled.signed_minor !== candidate.signed_minor
      )
        continue;
      const days = daysBetween(candidate.occurred_on!, settled.occurred_on!);
      if (days < 0 || days > 14) continue;
      const similarity = nameSimilarity(settled, candidate);
      if (similarity < 0.55) continue;
      result[settled.id].push({
        settledId: settled.id,
        pendingId: candidate.id,
        description: candidate.merchant ?? candidate.description,
        occurredOn: candidate.occurred_on!,
        accountName: candidate.account_name,
        signedMinor: candidate.signed_minor!,
        currency: candidate.currency!,
        state: candidate.state ?? "unreviewed",
        allocationMinor: candidate.amount_minor ?? 0,
        archived: Boolean(candidate.deleted_at),
        daysEarlier: days,
        similarity,
        version: JSON.stringify(
          [settled, candidate].map((fact) => [
            fact.id,
            fact.fingerprint,
            fact.signed_minor,
            fact.currency,
            fact.occurred_on,
            fact.description,
            fact.merchant,
            fact.attention,
            fact.deleted_at,
            fact.review_updated_at,
            fact.state,
            fact.amount_minor,
            fact.note,
            fact.category_id,
            fact.needs_review,
            fact.classification,
            fact.classification_origin,
            fact.rule_override,
            fact.counterpart_id,
            fact.refund_of,
            fact.duplicate_of,
          ]),
        ),
      });
    }
    result[settled.id].sort(
      (a, b) =>
        b.similarity - a.similarity ||
        a.daysEarlier - b.daysEarlier ||
        a.pendingId.localeCompare(b.pendingId),
    );
  }
  return result;
}
