import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { claimImport, renewImport, releaseImport } from "./import-lock";
import { shiftLocalDateDays, isValidLocalDate } from "@/shared/dates";
import {
  historyRange,
  normaliseTransaction,
  sydneyDate,
  type SourceRecord,
} from "./normalise";
import {
  listAccounts,
  validateRefundAllocations,
  getReview,
  getReviewTransaction,
  canCarryPendingDecision,
  writeReview,
  type BankAccount,
} from "./repository";
import { reconcileTransactions } from "./reconciliation";
import { reconcilePendingTransactions } from "./pending-reconciliation";

export interface FeedPage {
  data: SourceRecord[];
  next: string | null;
}
export interface FeedClient {
  resource: string;
  grants(signal?: AbortSignal): Promise<string[]>;
  get(path: string, grantId: string, signal?: AbortSignal): Promise<FeedPage>;
}
export interface SyncState {
  account_id: string;
  checkpoint: string | null;
  coverage_from: string | null;
  coverage_to: string | null;
  outstanding_from: string | null;
  last_reconciled_at: string | null;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_result: string | null;
  empty_attempts: number;
  next_retry_at: string | null;
}
export interface ImportResult {
  accountId: string;
  status: "success" | "failed" | "cancelled";
  pages: number;
  added: number;
  updated: number;
  unchanged: number;
  pending: number;
  attention: number;
  error?: string;
}
export interface ImportProgress {
  accountName: string;
  accountIndex: number;
  accountCount: number;
  page: number;
  records: number;
}
let active = false;

function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted)
    throw new Error(
      "Import cancelled. Previously published transactions are unchanged.",
    );
}

function validatedNext(
  next: string | null,
  current: string,
  resource: string,
): string | null {
  if (!next) return null;
  const url = new URL(next, new URL(current, resource));
  const original = new URL(current, resource);
  if (
    url.origin !== new URL(resource).origin ||
    url.pathname !== original.pathname ||
    url.hash ||
    url.username ||
    url.password
  )
    throw new Error(
      "The bank returned an unexpected pagination address. Import stopped.",
    );
  return url.toString();
}

async function allPages(
  client: FeedClient,
  path: string,
  grant: string,
  signal?: AbortSignal,
) {
  const records: SourceRecord[] = [],
    seen = new Set<string>();
  let next: string | null = path;
  while (next) {
    checkCancelled(signal);
    const absolute = new URL(next, client.resource).toString();
    if (seen.has(absolute) || seen.size >= 10000)
      throw new Error("Repeated or excessive pages from the bank.");
    seen.add(absolute);
    const page = await client.get(next, grant, signal);
    records.push(...page.data);
    next = validatedNext(page.next, next, client.resource);
  }
  return records;
}

export async function refreshAccounts(
  db: SQLiteDatabase,
  client: FeedClient,
  chosenGrant?: string,
  signal?: AbortSignal,
) {
  const grants = await client.grants(signal);
  await db.withExclusiveTransactionAsync(async (tx) => {
    const connections = await tx.getAllAsync<{ id: string; grant_id: string }>(
      "SELECT id,grant_id FROM bank_connections",
    );
    for (const connection of connections) {
      if (!grants.includes(connection.grant_id))
        await tx.runAsync(
          "UPDATE bank_accounts SET available=0 WHERE connection_id=?",
          connection.id,
        );
    }
  });
  const stored = await db.getFirstAsync<{ grant_id: string }>(
    "SELECT grant_id FROM bank_connections WHERE id='openfeed'",
  );
  const wanted = chosenGrant ?? stored?.grant_id;
  const grant =
    wanted && grants.includes(wanted)
      ? wanted
      : !wanted && grants.length === 1
        ? grants[0]
        : null;
  if (!grant)
    throw new Error(
      grants.length
        ? "Choose an active disclosure grant in Bank accounts."
        : "No active disclosure grant. Reconnect MoneyWorth in Openfeed.",
    );
  const records = await allPages(
    client,
    "/v1/banking/accounts?limit=1000&offset=0",
    grant,
    signal,
  );
  for (const record of records)
    if (typeof record.accountId !== "string" || !record.accountId)
      throw new Error("Bank account identifier missing.");
  checkCancelled(signal);
  await db.withExclusiveTransactionAsync(async (tx) => {
    const now = new Date().toISOString();
    const old = await tx.getFirstAsync<{ grant_id: string }>(
      "SELECT grant_id FROM bank_connections WHERE id='openfeed'",
    );
    // Account identities from different grants must never share review records.
    const connectionId = `openfeed:${grant}`;
    await tx.runAsync(
      "INSERT INTO bank_connections(id,grant_id,updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET grant_id=excluded.grant_id,updated_at=excluded.updated_at",
      connectionId,
      grant,
      now,
    );
    await tx.runAsync(
      "INSERT INTO bank_connections(id,grant_id,updated_at) VALUES('openfeed',?,?) ON CONFLICT(id) DO UPDATE SET grant_id=excluded.grant_id,updated_at=excluded.updated_at",
      grant,
      now,
    );
    if (old && old.grant_id !== grant)
      await tx.runAsync(
        "UPDATE bank_accounts SET selected=0,available=0 WHERE connection_id<>?",
        connectionId,
      );
    await tx.runAsync(
      "UPDATE bank_accounts SET available=0 WHERE connection_id=?",
      connectionId,
    );
    for (const record of records) {
      const number =
        typeof record.maskedNumber === "string"
          ? record.maskedNumber
          : typeof record.accountNumber === "string"
            ? `•••• ${record.accountNumber.slice(-4)}`
            : null;
      await tx.runAsync(
        `INSERT INTO bank_accounts(id,connection_id,external_id,name,provider,account_type,currency,masked_number,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(connection_id,external_id) DO UPDATE SET name=excluded.name,provider=excluded.provider,account_type=excluded.account_type,currency=excluded.currency,masked_number=excluded.masked_number,available=1,updated_at=excluded.updated_at`,
        randomUUID(),
        connectionId,
        record.accountId as string,
        typeof record.displayName === "string"
          ? record.displayName
          : typeof record.nickname === "string"
            ? record.nickname
            : "Bank account",
        typeof record.providerName === "string" ? record.providerName : "Bank",
        typeof record.productCategory === "string"
          ? record.productCategory
          : "Account",
        typeof record.currency === "string" ? record.currency : null,
        number,
        now,
      );
    }
  });
  return listAccounts(db);
}

export async function recoverInterruptedImports(db: SQLiteDatabase) {
  if (active) return;
  const owner = await claimImport(db);
  if (!owner) return;
  try {
    await db.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync(
        "DELETE FROM bank_import_staging; UPDATE bank_import_runs SET status='interrupted',error='App closed before import completed' WHERE status='running';",
      );
    });
    // Repair existing cached pairs even when the next bank fetch is not due or
    // the phone is offline. Reconciliation is idempotent after a pair is linked.
    await reconcileTransactions(db);
  } finally {
    await releaseImport(db, owner);
  }
}

export async function syncTransactions(
  db: SQLiteDatabase,
  client: FeedClient,
  options: {
    mode: "incremental" | "range";
    days?: number;
    from?: string;
    to?: string;
    accountIds?: string[];
    signal?: AbortSignal;
    progress?: (value: ImportProgress) => void;
    now?: Date;
  },
): Promise<ImportResult[]> {
  if (active) throw new Error("An import is already running.");
  active = true;
  let owner: string | null = null;
  const results: ImportResult[] = [];
  try {
    owner = await claimImport(db);
    if (!owner) throw new Error("An import is already running.");
    const started = options.now ?? new Date(),
      startedAt = started.toISOString(),
      today = sydneyDate(started);
    const range =
      options.from && options.to
        ? { from: options.from, to: options.to }
        : historyRange(options.days ?? 30, today);
    if (
      !isValidLocalDate(range.from) ||
      !isValidLocalDate(range.to) ||
      range.from > range.to ||
      range.to > today
    )
      throw new Error("Choose a history range ending no later than today.");
    const accounts = (await listAccounts(db)).filter(
      (account) =>
        account.selected &&
        account.available &&
        (!options.accountIds || options.accountIds.includes(account.id)),
    );
    if (!accounts.length)
      throw new Error("Select at least one available bank account first.");
    const profile = await db.getFirstAsync<{ base_currency: string }>(
      "SELECT base_currency FROM app_profile WHERE deleted_at IS NULL LIMIT 1",
    );
    if (!profile) throw new Error("Finish MoneyWorth setup first.");
    for (const [index, account] of accounts.entries()) {
      if (options.signal?.aborted) break;
      const connection = await db.getFirstAsync<{ grant_id: string }>(
        "SELECT grant_id FROM bank_connections WHERE id=?",
        account.connection_id,
      );
      if (!connection) throw new Error("Refresh the bank connection first.");
      const state = await db.getFirstAsync<SyncState>(
        "SELECT * FROM bank_sync_state WHERE account_id=?",
        account.id,
      );
      const reconciliationDue =
        options.mode === "incremental" &&
        state?.coverage_from &&
        (!state.last_reconciled_at ||
          started.getTime() - Date.parse(state.last_reconciled_at) >=
            30 * 86400000);
      let from =
        options.mode === "range"
          ? range.from
          : (state?.outstanding_from ??
            (reconciliationDue
              ? state!.coverage_from!
              : state?.checkpoint
                ? shiftLocalDateDays(
                    sydneyDate(new Date(state.checkpoint)),
                    -14,
                  )
                : range.from));
      if (
        options.mode === "incremental" &&
        state?.outstanding_from &&
        state.outstanding_from < from
      )
        from = state.outstanding_from;
      const to = options.mode === "range" ? range.to : today;
      const runId = randomUUID();
      const result: ImportResult = {
        accountId: account.id,
        status: "failed",
        pages: 0,
        added: 0,
        updated: 0,
        unchanged: 0,
        pending: 0,
        attention: 0,
      };
      await db.runAsync(
        "INSERT INTO bank_import_runs(id,account_id,started_at,from_on,to_on,mode,status) VALUES(?,?,?,?,?,?,'running')",
        runId,
        account.id,
        startedAt,
        from,
        to,
        options.mode,
      );
      await db.runAsync(
        "INSERT INTO bank_sync_state(account_id,last_attempt_at) VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET last_attempt_at=excluded.last_attempt_at",
        account.id,
        startedAt,
      );
      try {
        const external = encodeURIComponent(account.external_id).replace(
          /%3D/gi,
          "=",
        );
        let next: string | null =
          `/v1/banking/accounts/${external}/transactions?limit=1000&offset=0&oldestDate=${from}&newestDate=${to}`;
        const seen = new Set<string>();
        let records = 0;
        while (next) {
          checkCancelled(options.signal);
          await renewImport(db, owner);
          const absolute = new URL(next, client.resource).toString();
          if (seen.has(absolute) || seen.size >= 10000)
            throw new Error(
              "Repeated or excessive transaction pages. Previous checkpoint retained.",
            );
          seen.add(absolute);
          const page = await client.get(
            next,
            connection.grant_id,
            options.signal,
          );
          checkCancelled(options.signal);
          // Persist staging only; it is never a source for financial screens.
          await db.withExclusiveTransactionAsync(async (tx) => {
            await renewImport(tx, owner!);
            for (const raw of page.data) {
              if (raw.accountId !== account.external_id)
                throw new Error(
                  "Transaction belongs to an unexpected bank account.",
                );
              const normal = normaliseTransaction(raw, profile.base_currency);
              await tx.runAsync(
                "INSERT INTO bank_import_staging(run_id,external_id,payload) VALUES(?,?,?) ON CONFLICT(run_id,external_id) DO UPDATE SET payload=excluded.payload",
                runId,
                normal.externalId,
                JSON.stringify(normal),
              );
            }
            await tx.runAsync(
              "UPDATE bank_import_runs SET pages=pages+1 WHERE id=?",
              runId,
            );
          });
          records += page.data.length;
          result.pages++;
          options.progress?.({
            accountName: account.alias ?? account.name,
            accountIndex: index + 1,
            accountCount: accounts.length,
            page: result.pages,
            records,
          });
          next = validatedNext(page.next, next, client.resource);
        }
        checkCancelled(options.signal);
        await publishAccount(
          db,
          account,
          runId,
          state,
          from,
          to,
          startedAt,
          today,
          Boolean(reconciliationDue),
          result,
          options.signal,
          owner,
        );
        result.status = "success";
      } catch (reason) {
        result.added = 0;
        result.updated = 0;
        result.unchanged = 0;
        result.pending = 0;
        result.attention = 0;
        result.status = options.signal?.aborted ? "cancelled" : "failed";
        result.error =
          reason instanceof Error
            ? reason.message
            : "Import failed. Retry this account.";
        await db.withExclusiveTransactionAsync(async (tx) => {
          await tx.runAsync(
            "DELETE FROM bank_import_staging WHERE run_id=?",
            runId,
          );
          await tx.runAsync(
            "UPDATE bank_import_runs SET status=?,finished_at=?,error=? WHERE id=?",
            result.status,
            new Date().toISOString(),
            result.error!,
            runId,
          );
          await tx.runAsync(
            "UPDATE bank_sync_state SET last_result=? WHERE account_id=?",
            result.error!,
            account.id,
          );
        });
      }
      results.push(result);
    }
    await reconcileTransactions(db);
    return results;
  } finally {
    active = false;
    if (owner) await releaseImport(db, owner);
  }
}

async function publishAccount(
  db: SQLiteDatabase,
  account: BankAccount,
  runId: string,
  state: SyncState | null,
  from: string,
  to: string,
  startedAt: string,
  today: string,
  reconciled: boolean,
  result: ImportResult,
  signal: AbortSignal | undefined,
  owner: string,
) {
  const rows = await db.getAllAsync<{ payload: string }>(
    "SELECT payload FROM bank_import_staging WHERE run_id=?",
    runId,
  );
  await db.withExclusiveTransactionAsync(async (tx) => {
    await renewImport(tx, owner);
    for (const staged of rows) {
      checkCancelled(signal);
      const n = JSON.parse(staged.payload) as ReturnType<
        typeof normaliseTransaction
      >;
      const old = await tx.getFirstAsync<{
        id: string;
        fingerprint: string;
        signed_minor: number | null;
        status: string;
        currency: string | null;
        occurred_on: string | null;
      }>(
        "SELECT id,fingerprint,signed_minor,status,currency,occurred_on FROM bank_transactions WHERE account_id=? AND external_id=?",
        account.id,
        n.externalId,
      );
      if (n.status === "PENDING") result.pending++;
      if (n.attention) result.attention++;
      if (!old) result.added++;
      else if (old.fingerprint !== n.fingerprint) result.updated++;
      else result.unchanged++;
      await tx.runAsync(
        `INSERT INTO bank_transactions(id,account_id,external_id,signed_minor,currency,occurred_on,description,merchant,status,attention,raw_json,fingerprint,first_seen_at,last_seen_at,deleted_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,external_id) DO UPDATE SET signed_minor=excluded.signed_minor,currency=excluded.currency,occurred_on=excluded.occurred_on,description=excluded.description,merchant=excluded.merchant,status=excluded.status,attention=excluded.attention,raw_json=excluded.raw_json,fingerprint=excluded.fingerprint,last_seen_at=excluded.last_seen_at,
        deleted_at=CASE WHEN excluded.deleted_at IS NOT NULL THEN excluded.deleted_at
          WHEN EXISTS(SELECT 1 FROM transaction_reviews linked WHERE linked.source_id=bank_transactions.id AND linked.duplicate_of IS NOT NULL) THEN bank_transactions.deleted_at
          ELSE NULL END`,
        old?.id ?? randomUUID(),
        account.id,
        n.externalId,
        n.signedMinor,
        n.currency,
        n.occurredOn,
        n.description,
        n.merchant,
        n.status,
        n.attention,
        n.rawJson,
        n.fingerprint,
        startedAt,
        startedAt,
        n.cancelled ? startedAt : null,
      );
      const pendingUpdate =
        old?.status === "PENDING" &&
        old.fingerprint !== n.fingerprint &&
        (n.status === "POSTED" || n.status === "PENDING") &&
        old.currency === n.currency &&
        (old.signed_minor ?? 0) < 0;
      const review = pendingUpdate && old ? await getReview(tx, old.id) : null;
      const source =
        pendingUpdate && review && old
          ? await getReviewTransaction(tx, old.id, true)
          : null;
      if (
        pendingUpdate &&
        review &&
        source &&
        canCarryPendingDecision(review, source)
      ) {
        await writeReview(tx, {
          ...review,
          state:
            source.status === "POSTED" &&
            review.state === "partial" &&
            review.amount_minor === Math.abs(source.signed_minor!)
              ? "full"
              : review.state,
          amount_minor:
            review.state === "full"
              ? Math.abs(source.signed_minor!)
              : review.amount_minor,
          updated_at: new Date().toISOString(),
        });
      } else if (
        old &&
        (old.signed_minor !== n.signedMinor ||
          old.status !== n.status ||
          old.currency !== n.currency ||
          old.occurred_on !== n.occurredOn)
      )
        await tx.runAsync(
          "UPDATE transaction_reviews SET needs_review=1,updated_at=? WHERE source_id=? AND (state<>'unreviewed' OR classification='refund')",
          new Date().toISOString(),
          old.id,
        );
      if (old) await validateRefundAllocations(tx, old.id);
    }
    // Only a completely fetched, successfully published account range can retire
    // a no-longer-reported authorisation. Keep its review for a late settlement;
    // an absent settled transaction is never removed by this snapshot.
    await tx.runAsync(
      `UPDATE bank_transactions SET deleted_at=? WHERE account_id=? AND status='PENDING'
       AND deleted_at IS NULL AND occurred_on BETWEEN ? AND ?
       AND external_id NOT IN (SELECT external_id FROM bank_import_staging WHERE run_id=?)`,
      startedAt,
      account.id,
      from,
      to,
      runId,
    );
    await reconcilePendingTransactions(tx, account.id);
    const initialEmpty = !rows.length && !state?.checkpoint;
    // A backfill cannot advance the checkpoint past an interval that was not fetched.
    const contiguous =
      !state?.checkpoint ||
      from <= shiftLocalDateDays(sydneyDate(new Date(state.checkpoint)), 1);
    const checkpoint =
      to === today && contiguous && !initialEmpty
        ? startedAt
        : (state?.checkpoint ?? null);
    const minimum =
      state?.coverage_from && state.coverage_from < from
        ? state.coverage_from
        : from;
    const maximum =
      state?.coverage_to && state.coverage_to > to ? state.coverage_to : to;
    await tx.runAsync(
      "INSERT INTO bank_sync_coverage(id,account_id,from_on,to_on,queried_at) VALUES(?,?,?,?,?) ON CONFLICT(account_id,from_on,to_on) DO UPDATE SET queried_at=excluded.queried_at",
      randomUUID(),
      account.id,
      from,
      to,
      startedAt,
    );
    const emptyAttempts = initialEmpty ? (state?.empty_attempts ?? 0) + 1 : 0;
    const nextRetry = initialEmpty
      ? new Date(
          Date.parse(startedAt) +
            Math.min(
              7 * 86400000,
              4 * 3600000 * 2 ** Math.min(emptyAttempts - 1, 6),
            ),
        ).toISOString()
      : null;
    await tx.runAsync(
      `UPDATE bank_sync_state SET checkpoint=?,coverage_from=?,coverage_to=?,outstanding_from=?,last_reconciled_at=?,last_success_at=?,last_result=?,empty_attempts=?,next_retry_at=? WHERE account_id=?`,
      checkpoint,
      minimum,
      maximum,
      initialEmpty
        ? minimum
        : state?.outstanding_from &&
            from <= state.outstanding_from &&
            rows.length
          ? null
          : (state?.outstanding_from ?? null),
      reconciled ? startedAt : (state?.last_reconciled_at ?? startedAt),
      startedAt,
      initialEmpty
        ? "No transactions available yet — requested history will be retried"
        : `${result.added} new · ${result.updated} updated · ${result.unchanged} unchanged`,
      emptyAttempts,
      nextRetry,
      account.id,
    );
    await tx.runAsync(
      "UPDATE bank_import_runs SET status='success',finished_at=?,new_count=?,updated_count=?,unchanged_count=?,pending_count=?,attention_count=? WHERE id=?",
      new Date().toISOString(),
      result.added,
      result.updated,
      result.unchanged,
      result.pending,
      result.attention,
      runId,
    );
    await tx.runAsync("DELETE FROM bank_import_staging WHERE run_id=?", runId);
  });
}

export async function dueAccountIds(db: SQLiteDatabase, now = new Date()) {
  const due: string[] = [];
  const selected = (await listAccounts(db)).filter(
    (account) => account.selected && account.available,
  );
  for (const account of selected) {
    const state = await db.getFirstAsync<SyncState>(
      "SELECT * FROM bank_sync_state WHERE account_id=?",
      account.id,
    );
    if (
      !state?.last_attempt_at ||
      ((!state.next_retry_at ||
        now.getTime() >= Date.parse(state.next_retry_at)) &&
        now.getTime() - Date.parse(state.last_attempt_at) >= 4 * 3600000)
    )
      due.push(account.id);
  }
  return due;
}

export async function syncDue(db: SQLiteDatabase, now = new Date()) {
  return (await dueAccountIds(db, now)).length > 0;
}
