export interface TransferAccount {
  id: string;
  connection_id: string;
  provider: string;
  masked_number: string | null;
}

export interface TransferFact {
  id: string;
  account_id: string;
  connection_id: string;
  provider: string;
  signed_minor: number | null;
  occurred_on: string | null;
  currency: string | null;
  status: string;
  raw_json: string;
  attention: string | null;
  needs_review: number | null;
  duplicate_of: string | null;
  classification: string | null;
  classification_origin: string | null;
}

export function transferRecord(fact: TransferFact): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(fact.raw_json);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function reference(record: Record<string, unknown>) {
  return typeof record.reference === "string" ? record.reference.trim() : "";
}

function instant(value: unknown): number | null {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    )
  )
    return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function accountSuffix(account: TransferAccount) {
  return account.masked_number?.match(/(?:^|\D)(\d{4})\s*$/)?.[1];
}

function corroboratedTransfer(
  a: TransferFact,
  b: TransferFact,
  accounts: TransferAccount[],
) {
  const out = a.signed_minor! < 0 ? a : b;
  const incoming = a.signed_minor! > 0 ? a : b;
  const outgoingRecord = transferRecord(out),
    incomingRecord = transferRecord(incoming);
  if (
    outgoingRecord.transactionType !== "TRANSFER_OUTGOING" ||
    incomingRecord.transactionType !== "TRANSFER_INCOMING" ||
    out.status !== "POSTED"
  )
    return false;

  const outReference = reference(outgoingRecord),
    inReference = reference(incomingRecord);
  if (
    incoming.status === "POSTED" &&
    outReference.length >= 8 &&
    outReference === inReference &&
    /\d/.test(outReference) &&
    !/^(transfer|payment|salary|rent|repayment|refund)\s*\d*$/i.test(
      outReference,
    )
  )
    return true;

  // CBA card repayments can arrive pending without a reference. The exact
  // destination and bank execution instant corroborate both owned ledgers;
  // amount/date similarity or a suffix alone never proves a transfer.
  if (
    !/^(CommBank|Commonwealth Bank)$/i.test(out.provider) ||
    (outReference && inReference && outReference !== inReference)
  )
    return false;
  const destination =
    typeof outgoingRecord.description === "string"
      ? outgoingRecord.description
          .trim()
          .match(/^Transfer\s+to\s+xx(\d{4})\s+CommBank\s+app$/i)?.[1]
      : undefined;
  if (!destination) return false;
  // Include unchecked/unavailable accounts in the collision check as well.
  const ownedDestinations = accounts.filter(
    (account) =>
      account.connection_id === out.connection_id &&
      account.provider === out.provider &&
      accountSuffix(account) === destination,
  );
  if (
    ownedDestinations.length !== 1 ||
    ownedDestinations[0].id !== incoming.account_id
  )
    return false;
  const outTime = instant(outgoingRecord.executionDateTime),
    inTime = instant(incomingRecord.executionDateTime);
  return (
    outTime !== null && inTime !== null && Math.abs(outTime - inTime) <= 1000
  );
}

export function ownTransferMatches(
  facts: TransferFact[],
  accounts: TransferAccount[],
): Map<string, string> {
  const valid = facts.filter(
    (fact) =>
      fact.signed_minor !== null &&
      fact.signed_minor !== 0 &&
      fact.currency &&
      fact.occurred_on &&
      Number.isFinite(Date.parse(fact.occurred_on)) &&
      ["POSTED", "PENDING"].includes(fact.status) &&
      !fact.attention &&
      !fact.needs_review &&
      !fact.duplicate_of,
  );
  const byAmount = new Map<string, TransferFact[]>();
  const key = (fact: TransferFact, amount: number) =>
    JSON.stringify([fact.connection_id, fact.provider, fact.currency, amount]);
  for (const fact of valid) {
    const bucket = key(fact, fact.signed_minor!);
    byAmount.set(bucket, [...(byAmount.get(bucket) ?? []), fact]);
  }
  const candidates = new Map(
    valid.map((fact) => [
      fact.id,
      (byAmount.get(key(fact, -fact.signed_minor!)) ?? []).filter(
        (other) =>
          other.account_id !== fact.account_id &&
          Math.abs(
            Date.parse(fact.occurred_on!) - Date.parse(other.occurred_on!),
          ) <=
            3 * 86400000 &&
          corroboratedTransfer(fact, other, accounts),
      ),
    ]),
  );
  const matches = new Map<string, string>();
  const canClassify = (fact: TransferFact) =>
    fact.classification_origin !== "user" &&
    (!fact.classification ||
      fact.classification === "ordinary" ||
      (fact.classification === "transfer" &&
        fact.classification_origin === "auto"));
  for (const fact of valid) {
    const targets = candidates.get(fact.id)!;
    if (targets.length !== 1) continue;
    const other = targets[0];
    // Build the graph before changing classifications. Claimed/manual records
    // still count as competing candidates and cannot create a false unique pair.
    const reverse = candidates.get(other.id)!;
    if (
      reverse.length === 1 &&
      reverse[0].id === fact.id &&
      canClassify(fact) &&
      canClassify(other)
    )
      matches.set(fact.id, other.id);
  }
  return matches;
}
