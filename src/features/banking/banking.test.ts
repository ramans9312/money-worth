import { testDatabase, removeBankingSchema } from "@/db/test-database";
import { initializeDatabase } from "@/db/database";
import { migrateDatabase } from "@/db/migrations";
import { BANKING_RECONCILIATION_MIGRATION } from "./schema";
import { createAppProfile } from "@/features/settings/repository";
import {
  createTransaction,
  updateTransaction,
  summarizeMonth,
  getExpenditureInsights,
} from "@/features/expenditure/repository";
import { buildBackup, replaceFromBackup } from "@/features/backup/service";
import {
  refreshAccounts,
  syncTransactions,
  recoverInterruptedImports,
  type FeedClient,
  type FeedPage,
  dueAccountIds,
} from "./importer";
import {
  getReviewTransaction,
  getReviewTransactionDetails,
  annotateTransaction,
  enableDiscretionaryRulesForTransaction,
  listAccounts,
  setAccountSelected,
  setDecisions,
  undoDecisions,
  discretionarySummary,
  discretionaryTrends,
  discretionaryDailyPace,
  includeManualEntries,
  saveDiscretionaryBudget,
  markTransfer,
  markRefund,
  linkManualDuplicate,
  listReviewTransactions,
  mergeCoverageIntervals,
  bankingCompleteness,
} from "./repository";
import {
  listSuggestions,
  dismissSuggestion,
  reconcileTransactions,
} from "./reconciliation";
import { listPendingMatchCandidates } from "./pending-match-candidates";
import { confirmPendingMatch } from "./pending-reconciliation";
import {
  historyRange,
  normaliseTransaction,
  signedMinor,
  sydneyDate,
} from "./normalise";
import type { SourceRecord } from "./normalise";
import { signAssertion } from "./signing";
import {
  listAggregateRules,
  previewAggregateRule,
  saveAggregateRule,
  setAggregateRuleEnabled,
} from "./aggregate-rules";
import {
  listDiscretionaryRules,
  saveDiscretionaryRule,
  setDiscretionaryRuleEnabled,
  previewDiscretionaryRule,
} from "./discretionary-rules";

jest.mock("expo-crypto", () => ({
  randomUUID: () => require("node:crypto").randomUUID(),
  getRandomBytesAsync: async (n: number) => {
    // Match Expo's public API contract instead of silently accepting oversized requests.
    if (n < 0 || n > 1024)
      throw new TypeError("expo-crypto expected a byte count from 0...1024");
    return new Uint8Array(require("node:crypto").randomBytes(n));
  },
}));
jest.mock("expo-document-picker", () => ({}));
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-sharing", () => ({}));

class TestFeed implements FeedClient {
  resource = "https://api.openfeed.example";
  calls: string[] = [];
  rows: Record<string, SourceRecord[]> = { a: [], b: [], c: [] };
  failOffset: number | null = null;
  nextOverride: string | null = null;
  grantIds = ["grant-fixture"];
  async grants() {
    return this.grantIds;
  }
  async get(path: string): Promise<FeedPage> {
    this.calls.push(path);
    const url = new URL(path, this.resource);
    if (url.pathname === "/v1/banking/accounts")
      return {
        data: ["a", "b", "c"].map((id) => ({
          accountId: id,
          displayName: `Account ${id}`,
          providerName: "Commonwealth Bank",
          currency: "AUD",
        })),
        next: null,
      };
    const id = url.pathname.split("/")[4];
    const offset = Number(url.searchParams.get("offset"));
    if (offset === this.failOffset) throw new Error("Synthetic page failure");
    const rows = this.rows[id];
    const data = rows.slice(offset, offset + 1000);
    if (offset + 1000 < rows.length) {
      url.searchParams.set("offset", String(offset + 1000));
      return { data, next: this.nextOverride ?? url.toString() };
    }
    return { data, next: this.nextOverride };
  }
}
function record(
  id: string,
  amount: string,
  account = "a",
  extra: SourceRecord = {},
) {
  return {
    transactionId: id,
    accountId: account,
    amount,
    currency: "AUD",
    transactionDate: "2026-10-05",
    description: id,
    status: "POSTED",
    ...extra,
  };
}
async function fixture() {
  const holder = testDatabase();
  await initializeDatabase(holder.db);
  await createAppProfile(holder.db, "AUD", "en-AU");
  const feed = new TestFeed();
  await refreshAccounts(holder.db, feed);
  const accounts = await listAccounts(holder.db);
  await setAccountSelected(holder.db, accounts[0].id, true);
  await setAccountSelected(holder.db, accounts[1].id, true);
  return { ...holder, feed, accounts };
}
const options = {
  mode: "range" as const,
  days: 30,
  now: new Date("2026-10-05T03:00:00Z"),
};

describe("corroborated CBA own-account transfers", () => {
  async function cardFixture() {
    const context = await fixture();
    for (const [externalId, suffix] of [
      ["a", "1111"],
      ["b", "2222"],
      ["c", "3333"],
    ])
      await context.db.runAsync(
        "UPDATE bank_accounts SET masked_number=?,provider='CommBank' WHERE external_id=?",
        "xxxx xxxx " + suffix,
        externalId,
      );
    context.feed.rows.a = [
      record("card-out", "-1200", "a", {
        description: "Transfer to xx2222 CommBank app",
        transactionType: "TRANSFER_OUTGOING",
        reference: "N000000000001",
        executionDateTime: "2026-10-05T10:15:30.200Z",
      }),
    ];
    context.feed.rows.b = [
      record("card-in", "1200", "b", {
        description: "NETBANK TRANSFER       OTHERBROOK    AUS",
        transactionType: "TRANSFER_INCOMING",
        reference: "",
        executionDateTime: "2026-10-05T10:15:30Z",
        status: "PENDING",
      }),
    ];
    return context;
  }

  it("excludes the corroborated settled debit and pending card credit, retaining the pair through settlement and restore", async () => {
    const { db, sqlite, feed } = await cardFixture();
    try {
      await syncTransactions(db, feed, options);
      const before = await db.getAllAsync<{
        source_id: string;
        counterpart_id: string;
      }>(
        "SELECT source_id,counterpart_id FROM transaction_reviews WHERE classification='transfer'",
      );
      expect(before).toHaveLength(2);
      expect(before[0].counterpart_id).toBe(before[1].source_id);
      expect(before[1].counterpart_id).toBe(before[0].source_id);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
      expect((await discretionarySummary(db, "2026-10")).unreviewedCount).toBe(
        0,
      );
      expect(await listSuggestions(db)).toHaveLength(0);
      const reviews = await db.getAllAsync(
        "SELECT * FROM transaction_reviews ORDER BY source_id",
      );
      await recoverInterruptedImports(db);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews ORDER BY source_id",
        ),
      ).toEqual(reviews);
      feed.rows.b[0] = {
        ...feed.rows.b[0],
        status: "POSTED",
        description: "PAYMENT RECEIVED, THANK YOU",
        reference: "N000000000001",
        postedDateTime: "2026-10-06T14:00:00Z",
      };
      await syncTransactions(db, feed, options);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
      expect((await summarizeMonth(db, "2026-10")).incomeMinor).toBe(0);
      await replaceFromBackup(db, await buildBackup(db));
      await recoverInterruptedImports(db);
      expect(
        await db.getAllAsync(
          "SELECT source_id,counterpart_id FROM transaction_reviews WHERE classification='transfer'",
        ),
      ).toEqual(before);
    } finally {
      sqlite.close();
    }
  });

  it("matches a settled credit with a blank reference using equivalent zoned execution instants", async () => {
    const { db, sqlite, feed } = await cardFixture();
    try {
      feed.rows.b[0].status = "POSTED";
      feed.rows.b[0].executionDateTime = "2026-10-05T21:15:30+11:00";
      await syncTransactions(db, feed, options);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
      expect((await summarizeMonth(db, "2026-10")).incomeMinor).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  it.each([
    "wrong destination",
    "duplicate owned suffix",
    "different bank",
    "missing execution time",
    "date-only execution time",
    "execution time outside one second",
    "conflicting references",
    "different amounts",
    "different currency",
    "outgoing purchase",
    "incoming payment",
    "pending debit",
  ])("leaves %s unclassified rather than guessing", async (scenario) => {
    const { db, sqlite, feed } = await cardFixture();
    try {
      const out = feed.rows.a[0],
        incoming = feed.rows.b[0];
      switch (scenario) {
        case "wrong destination":
          out.description = "Transfer to xx9999 CommBank app";
          break;
        case "duplicate owned suffix":
          await db.runAsync(
            "UPDATE bank_accounts SET masked_number='xxxx 2222' WHERE external_id='c'",
          );
          break;
        case "different bank":
          await db.runAsync("UPDATE bank_accounts SET provider='Other Bank'");
          break;
        case "missing execution time":
          incoming.executionDateTime = null;
          break;
        case "date-only execution time":
          incoming.executionDateTime = "2026-10-05";
          break;
        case "execution time outside one second":
          incoming.executionDateTime = "2026-10-05T10:15:31.201Z";
          break;
        case "conflicting references":
          incoming.reference = "N999999999999";
          break;
        case "different amounts":
          incoming.amount = "1199.99";
          break;
        case "different currency":
          incoming.currency = "USD";
          break;
        case "outgoing purchase":
          out.transactionType = "PAYMENT";
          break;
        case "incoming payment":
          incoming.transactionType = "PAYMENT";
          break;
        case "pending debit":
          out.status = "PENDING";
          break;
      }
      await syncTransactions(db, feed, options);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE classification='transfer'",
        ),
      ).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  it("revalidates previously matched pairs when another plausible credit arrives", async () => {
    const { db, sqlite, feed } = await cardFixture();
    try {
      await syncTransactions(db, feed, options);
      feed.rows.b.push({ ...feed.rows.b[0], transactionId: "second-card-in" });
      await syncTransactions(db, feed, options);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE classification='transfer'",
        ),
      ).toHaveLength(0);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(120000);
    } finally {
      sqlite.close();
    }
  });

  it("does not reuse a credit when two debits fit, even if one debit has a saved manual decision", async () => {
    const { db, sqlite, feed } = await cardFixture();
    try {
      feed.rows.a.push({ ...feed.rows.a[0], transactionId: "competing-out" });
      await syncTransactions(db, feed, options);
      const out = (await db.getFirstAsync<{ id: string }>(
        "SELECT id FROM bank_transactions WHERE external_id='card-out'",
      ))!;
      await setDecisions(db, [out.id], "full");
      await reconcileTransactions(db);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE classification='transfer'",
        ),
      ).toHaveLength(0);
      expect((await getReviewTransaction(db, out.id))?.state).toBe("full");
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(240000);
    } finally {
      sqlite.close();
    }
  });

  it("removes the exclusion if a provisional credit changes amount instead of retaining a stale pair", async () => {
    const { db, sqlite, feed } = await cardFixture();
    try {
      await syncTransactions(db, feed, options);
      feed.rows.b[0].amount = "1199.99";
      await syncTransactions(db, feed, options);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE classification='transfer' OR counterpart_id IS NOT NULL",
        ),
      ).toHaveLength(0);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(120000);
    } finally {
      sqlite.close();
    }
  });

  it("keeps repeated equal transfers separate by bank execution instant and respects a manual ordinary classification", async () => {
    const { db, sqlite, feed } = await cardFixture();
    try {
      feed.rows.a.push({
        ...feed.rows.a[0],
        transactionId: "second-out",
        reference: "N000000000002",
        executionDateTime: "2026-10-05T10:20:00.200Z",
      });
      feed.rows.b.push({
        ...feed.rows.b[0],
        transactionId: "second-in",
        executionDateTime: "2026-10-05T10:20:00Z",
      });
      await syncTransactions(db, feed, options);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE classification='transfer'",
        ),
      ).toHaveLength(4);
      const out = (await db.getFirstAsync<{ id: string }>(
        "SELECT id FROM bank_transactions WHERE external_id='card-out'",
      ))!;
      await markTransfer(db, out.id, false);
      await reconcileTransactions(db);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE classification='transfer'",
        ),
      ).toHaveLength(2);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(120000);
    } finally {
      sqlite.close();
    }
  });

  it("unpairs both sides after pending cancellation, retaining valid reciprocal links in backups", async () => {
    const { db, sqlite, feed } = await cardFixture();
    try {
      await syncTransactions(db, feed, options);
      feed.rows.b[0].status = "CANCELLED";
      await syncTransactions(db, feed, options);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE classification='transfer' OR counterpart_id IS NOT NULL",
        ),
      ).toHaveLength(0);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(120000);
      await replaceFromBackup(db, await buildBackup(db));
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(120000);
    } finally {
      sqlite.close();
    }
  });

  it("repairs a cached pair offline and relinks a changed-ID settlement after the pending leg disappears", async () => {
    const { db, sqlite, feed } = await cardFixture();
    try {
      await syncTransactions(db, feed, options);
      await db.runAsync("DELETE FROM transaction_reviews");
      await recoverInterruptedImports(db);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
      feed.rows.b = [
        {
          ...feed.rows.b[0],
          transactionId: "settled-card-in",
          status: "POSTED",
          description: "PAYMENT RECEIVED, THANK YOU",
          reference: "N000000000001",
        },
      ];
      await syncTransactions(db, feed, options);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE classification='transfer'",
        ),
      ).toHaveLength(2);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
      expect((await summarizeMonth(db, "2026-10")).incomeMinor).toBe(0);
      await replaceFromBackup(db, await buildBackup(db));
      await recoverInterruptedImports(db);
      expect(
        (await listReviewTransactions(db)).filter(
          (r) => r.classification === "transfer",
        ),
      ).toHaveLength(2);
    } finally {
      sqlite.close();
    }
  });
});

describe("user-confirmed pending matches", () => {
  const pendingRecord = (extra: SourceRecord = {}) =>
    record("manual-pending", "-36.50", "a", {
      description: "Samplemart 4001 Samplewood",
      status: "PENDING",
      ...extra,
    });
  const settledRecord = (extra: SourceRecord = {}) =>
    record("manual-posted", "-36.50", "a", {
      description: "Samplemart 4001 Samplewood groceries",
      transactionDate: "2026-10-06",
      ...extra,
    });
  const later = { ...options, now: new Date("2026-10-06T03:00:00Z") };
  async function pair(archived = false, amount = "-36.50") {
    const context = await fixture();
    const { db, feed } = context;
    feed.rows.a = [pendingRecord({ amount })];
    await syncTransactions(db, feed, options);
    const pending = (await listReviewTransactions(db))[0];
    feed.rows.a = [...(archived ? [] : feed.rows.a), settledRecord({ amount })];
    await syncTransactions(db, feed, later);
    const settled = (await listReviewTransactions(db)).find(
      (row) => row.status === "POSTED",
    )!;
    return { ...context, pending, settled };
  }

  it.each(["full", "none", "partial"] as const)(
    "confirms a fuzzy match using the pending %s choice once, with later edits and backups preserved",
    async (state) => {
      const { db, sqlite, feed, pending, settled } = await pair();
      try {
        await setDecisions(
          db,
          [pending.id],
          state,
          state === "partial" ? 2000 : 0,
        );
        await setDecisions(
          db,
          [settled.id],
          state === "none" ? "full" : "none",
        );
        const before = (await listPendingMatchCandidates(db, [settled.id]))[
          settled.id
        ];
        expect(before).toHaveLength(1);
        expect(before[0]).toMatchObject({
          pendingId: pending.id,
          state,
          archived: false,
          daysEarlier: 1,
        });
        // Fetching suggestions is read-only and never quietly joins a fuzzy pair.
        expect(await listReviewTransactions(db)).toHaveLength(2);
        await confirmPendingMatch(
          db,
          settled.id,
          pending.id,
          before[0].version,
        );
        const expected =
          state === "full" ? 3650 : state === "partial" ? 2000 : 0;
        expect(await listReviewTransactions(db)).toHaveLength(1);
        expect(await getReviewTransaction(db, settled.id)).toMatchObject({
          state,
          allocation_minor: expected,
          needs_review: 0,
        });
        expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(
          expected,
        );
        expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(3650);
        expect((await getReviewTransactionDetails(db, pending.id))?.id).toBe(
          settled.id,
        );
        await syncTransactions(db, feed, later);
        await replaceFromBackup(db, await buildBackup(db));
        await recoverInterruptedImports(db);
        expect(
          (await listPendingMatchCandidates(db, [settled.id]))[settled.id],
        ).toEqual([]);
        await setDecisions(db, [settled.id], "partial", 1000, true);
        await syncTransactions(db, feed, later);
        expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(
          1000,
        );
      } finally {
        sqlite.close();
      }
    },
  );

  it("finds archived pending history outside the automatic seven-day window and preserves a settled choice when the pending entry is unreviewed", async () => {
    const { db, sqlite, pending, settled } = await pair(true);
    try {
      await db.runAsync(
        "UPDATE bank_transactions SET occurred_on='2026-09-25' WHERE id=?",
        pending.id,
      );
      await setDecisions(db, [settled.id], "partial", 1500);
      const matches = (await listPendingMatchCandidates(db, [settled.id]))[
        settled.id
      ];
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        archived: true,
        daysEarlier: 11,
        state: "unreviewed",
      });
      await confirmPendingMatch(db, settled.id, pending.id, matches[0].version);
      expect(
        (await getReviewTransaction(db, settled.id))?.allocation_minor,
      ).toBe(1500);
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(1500);
    } finally {
      sqlite.close();
    }
  });

  it("offers positive income matches without reversing the sign or creating discretionary spending", async () => {
    const { db, sqlite, pending, settled } = await pair(false, "125.50");
    try {
      await annotateTransaction(db, pending.id, {
        note: "Pending payment note",
      });
      const match = (await listPendingMatchCandidates(db, [settled.id]))[
        settled.id
      ][0];
      expect(match.signedMinor).toBe(12550);
      await confirmPendingMatch(db, settled.id, pending.id, match.version);
      expect(await listReviewTransactions(db)).toHaveLength(1);
      expect((await getReviewTransaction(db, settled.id))?.note).toBe(
        "Pending payment note",
      );
      expect((await summarizeMonth(db, "2026-10")).incomeMinor).toBe(12550);
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    } finally {
      sqlite.close();
    }
  });

  it.each([
    "opposite direction",
    "amount",
    "currency",
    "other account",
    "unselected account",
    "cancelled",
    "unrelated name",
    "too old",
    "future pending",
    "classified transfer",
    "corrected source",
  ])(
    "rejects %s suggestions and direct confirmation attempts",
    async (scenario) => {
      const { db, sqlite, pending, settled } = await pair();
      try {
        const original = (await listPendingMatchCandidates(db, [settled.id]))[
          settled.id
        ][0];
        switch (scenario) {
          case "opposite direction":
            await db.runAsync(
              "UPDATE bank_transactions SET signed_minor=3650 WHERE id=?",
              pending.id,
            );
            break;
          case "amount":
            await db.runAsync(
              "UPDATE bank_transactions SET signed_minor=-4500 WHERE id=?",
              pending.id,
            );
            break;
          case "currency":
            await db.runAsync(
              "UPDATE bank_transactions SET currency='USD' WHERE id=?",
              pending.id,
            );
            break;
          case "other account":
            await db.runAsync(
              "UPDATE bank_transactions SET account_id=(SELECT id FROM bank_accounts WHERE external_id='b') WHERE id=?",
              pending.id,
            );
            break;
          case "unselected account":
            await db.runAsync(
              "UPDATE bank_accounts SET selected=0 WHERE external_id='a'",
            );
            break;
          case "cancelled":
            await db.runAsync(
              "UPDATE bank_transactions SET raw_json=? WHERE id=?",
              JSON.stringify(pendingRecord({ status: "CANCELLED" })),
              pending.id,
            );
            break;
          case "unrelated name":
            await db.runAsync(
              "UPDATE bank_transactions SET description='Fuel station',raw_json='{}' WHERE id=?",
              pending.id,
            );
            break;
          case "too old":
            await db.runAsync(
              "UPDATE bank_transactions SET occurred_on='2026-09-20' WHERE id=?",
              pending.id,
            );
            break;
          case "future pending":
            await db.runAsync(
              "UPDATE bank_transactions SET occurred_on='2026-10-07' WHERE id=?",
              pending.id,
            );
            break;
          case "classified transfer":
            await markTransfer(db, pending.id, true);
            break;
          case "corrected source":
            await annotateTransaction(db, pending.id, {
              corrected_minor: -3650,
            });
            break;
        }
        expect(
          (await listPendingMatchCandidates(db, [settled.id]))[settled.id],
        ).toHaveLength(0);
        await expect(
          confirmPendingMatch(db, settled.id, pending.id, original.version),
        ).rejects.toThrow("changed or were already matched");
        expect(
          await db.getAllAsync(
            "SELECT * FROM transaction_reviews WHERE duplicate_of IS NOT NULL",
          ),
        ).toHaveLength(0);
      } finally {
        sqlite.close();
      }
    },
  );

  it("requires a fresh confirmation after either saved decision changes", async () => {
    const { db, sqlite, pending, settled } = await pair();
    try {
      const old = (await listPendingMatchCandidates(db, [settled.id]))[
        settled.id
      ][0];
      await setDecisions(db, [pending.id], "partial", 2000);
      await expect(
        confirmPendingMatch(db, settled.id, pending.id, old.version),
      ).rejects.toThrow("changed");
      const fresh = (await listPendingMatchCandidates(db, [settled.id]))[
        settled.id
      ][0];
      await setDecisions(db, [settled.id], "none");
      await expect(
        confirmPendingMatch(db, settled.id, pending.id, fresh.version),
      ).rejects.toThrow("changed");
      const reviewed = (await listPendingMatchCandidates(db, [settled.id]))[
        settled.id
      ][0];
      await confirmPendingMatch(db, settled.id, pending.id, reviewed.version);
      expect(
        (await getReviewTransaction(db, settled.id))?.allocation_minor,
      ).toBe(2000);
    } finally {
      sqlite.close();
    }
  });

  it("allows choosing one ambiguous candidate but never using a pending entry or settled target twice", async () => {
    const { db, sqlite, feed, pending, settled } = await pair();
    try {
      feed.rows.a.push(
        pendingRecord({ transactionId: "other-pending" }),
        settledRecord({ transactionId: "other-posted" }),
      );
      await syncTransactions(db, feed, later);
      const other = (await listReviewTransactions(db)).find(
        (row) => row.status === "POSTED" && row.id !== settled.id,
      )!;
      const matches = await listPendingMatchCandidates(db, [
        settled.id,
        other.id,
      ]);
      expect(matches[settled.id]).toHaveLength(2);
      const chosen = matches[settled.id].find(
        (row) => row.pendingId === pending.id,
      )!;
      const competing = matches[other.id].find(
        (row) => row.pendingId === pending.id,
      )!;
      await confirmPendingMatch(db, settled.id, pending.id, chosen.version);
      await expect(
        confirmPendingMatch(db, other.id, pending.id, competing.version),
      ).rejects.toThrow("changed");
      expect(
        (await listPendingMatchCandidates(db, [settled.id]))[settled.id],
      ).toHaveLength(0);
      expect(
        (await listPendingMatchCandidates(db, [other.id]))[other.id],
      ).toHaveLength(1);
    } finally {
      sqlite.close();
    }
  });

  it("rolls back decision inheritance if hiding the duplicate fails", async () => {
    const { db, sqlite, pending, settled } = await pair();
    try {
      await setDecisions(db, [pending.id], "partial", 2000);
      await setDecisions(db, [settled.id], "none");
      const match = (await listPendingMatchCandidates(db, [settled.id]))[
        settled.id
      ][0];
      await db.execAsync(
        "CREATE TRIGGER fail_manual_match BEFORE UPDATE OF deleted_at ON bank_transactions WHEN NEW.deleted_at IS NOT NULL BEGIN SELECT RAISE(ABORT,'Synthetic failure'); END;",
      );
      await expect(
        confirmPendingMatch(db, settled.id, pending.id, match.version),
      ).rejects.toThrow("Synthetic failure");
      expect(await listReviewTransactions(db)).toHaveLength(2);
      expect((await getReviewTransaction(db, settled.id))?.state).toBe("none");
      expect(
        (await getReviewTransaction(db, pending.id))?.allocation_minor,
      ).toBe(2000);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE duplicate_of IS NOT NULL",
        ),
      ).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  it("batches counts across long lists and suggests a very close single-word spelling", async () => {
    const { db, sqlite, pending, settled } = await pair();
    try {
      await db.runAsync(
        "UPDATE bank_transactions SET description='Samplmart',raw_json='{}' WHERE id=?",
        pending.id,
      );
      await db.runAsync(
        "UPDATE bank_transactions SET description='Samplemart',raw_json='{}' WHERE id=?",
        settled.id,
      );
      const matches = await listPendingMatchCandidates(db, [
        ...Array.from({ length: 201 }, (_, i) => `missing-${i}`),
        settled.id,
        settled.id,
      ]);
      expect(matches[settled.id]).toHaveLength(1);
      expect(matches["missing-200"]).toEqual([]);
    } finally {
      sqlite.close();
    }
  });
});

describe("multiple transaction filters", () => {
  it("unions decisions within a group and intersects accounts, categories, dates and amounts", async () => {
    const { db, sqlite, feed, accounts } = await fixture();
    try {
      feed.rows.a = [
        record("Full", "-20"),
        record("Split", "-30"),
        record("None", "-25"),
        record("Other category", "-40"),
        record("Too large", "-100"),
        record("Earlier", "-20", "a", { transactionDate: "2026-10-01" }),
      ];
      feed.rows.b = [record("Rule full", "-25", "b")];
      await syncTransactions(db, feed, options);
      const rows = await listReviewTransactions(db);
      const id = (name: string) =>
        rows.find((row) => row.description === name)!.id;
      await setDecisions(
        db,
        [id("Full"), id("Other category"), id("Too large"), id("Earlier")],
        "full",
      );
      await setDecisions(db, [id("Split")], "partial", 1000);
      await setDecisions(db, [id("None")], "none");
      await saveDiscretionaryRule(db, "Rule full", "full");
      const groceries = "11111111-1111-4111-8111-111111111101";
      const transport = "11111111-1111-4111-8111-111111111102";
      for (const name of [
        "Full",
        "Split",
        "None",
        "Too large",
        "Earlier",
        "Rule full",
      ]) {
        await annotateTransaction(db, id(name), {
          category_id: name === "Split" ? transport : groceries,
        });
      }
      const filters = {
        states: ["full", "partial"] as ("full" | "partial")[],
        accountIds: accounts.slice(0, 2).map((a) => a.id),
        categoryIds: [groceries, transport],
        minMinor: 1000,
        maxMinor: 5000,
        from: "2026-10-05",
        to: "2026-10-05",
      };
      expect(
        (await listReviewTransactions(db, filters))
          .map((row) => row.description)
          .sort(),
      ).toEqual(["Full", "Rule full", "Split"]);
      expect(
        (
          await listReviewTransactions(db, {
            ...filters,
            accountIds: [accounts[0].id],
          })
        )
          .map((row) => row.description)
          .sort(),
      ).toEqual(["Full", "Split"]);
      expect(
        (
          await listReviewTransactions(db, {
            ...filters,
            categoryIds: [groceries],
          })
        )
          .map((row) => row.description)
          .sort(),
      ).toEqual(["Full", "Rule full"]);
      expect(
        (await listReviewTransactions(db, { ...filters, search: "Split" })).map(
          (row) => row.description,
        ),
      ).toEqual(["Split"]);
      expect(
        await listReviewTransactions(db, { accountIds: ["' OR 1=1 --"] }),
      ).toHaveLength(0);
      await setAccountSelected(db, accounts[1].id, false);
      expect(
        (await listReviewTransactions(db, filters))
          .map((row) => row.description)
          .sort(),
      ).toEqual(["Full", "Split"]);
    } finally {
      sqlite.close();
    }
  });

  it("does not duplicate overlapping statuses or pagination and clears empty groups to All", async () => {
    const { db, sqlite, feed } = await fixture();
    try {
      feed.rows.a = [
        record("Pending full", "-20", "a", { status: "PENDING" }),
        record("Posted full", "-10"),
        record("Other", "-30"),
        record("Income", "100"),
      ];
      await syncTransactions(db, feed, options);
      const all = await listReviewTransactions(db);
      await setDecisions(
        db,
        all
          .filter((row) => row.description.endsWith("full"))
          .map((row) => row.id),
        "full",
      );
      const selected = await listReviewTransactions(db, {
        states: ["full", "pending", "full"],
      });
      expect(selected).toHaveLength(2);
      const page1 = await listReviewTransactions(db, {
        states: ["full", "pending"],
        limit: 1,
      });
      const page2 = await listReviewTransactions(db, {
        states: ["full", "pending"],
        limit: 1,
        offset: 1,
      });
      expect([...page1, ...page2].map((row) => row.id)).toEqual(
        selected.map((row) => row.id),
      );
      expect(
        await listReviewTransactions(db, {
          states: [],
          accountIds: [],
          categoryIds: [],
          kinds: [],
        }),
      ).toHaveLength(4);
      expect(
        await listReviewTransactions(db, { kinds: ["income", "expense"] }),
      ).toHaveLength(4);
      expect(
        await listReviewTransactions(db, { kinds: ["income"] }),
      ).toHaveLength(1);
      expect(
        (await listReviewTransactions(db, { states: ["review"] })).map(
          (row) => row.description,
        ),
      ).toEqual(["Other"]);
      expect(
        (await listReviewTransactions(db, { state: "full" })).map(
          (row) => row.id,
        ),
      ).toEqual(selected.map((row) => row.id));
    } finally {
      sqlite.close();
    }
  });
});

describe("discretionary matching rules", () => {
  it("automates bank expenses only and leaves aggregate totals untouched", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("purchase", "-100", "a", { description: "Cafe purchase" }),
      record("pending", "-20", "a", {
        description: "Cafe pending",
        status: "PENDING",
      }),
      record("income", "200", "a", { description: "Cafe income" }),
      record("transfer", "-50", "a", { description: "Cafe transfer" }),
      record("invalid", "-30", "a", {
        description: "Cafe invalid",
        currency: null,
      }),
    ];
    await syncTransactions(db, feed, options);
    const initial = await listReviewTransactions(db);
    const transfer = initial.find((r) => r.description === "Cafe transfer")!;
    await markTransfer(db, transfer.id, true);
    const manual = await createTransaction(db, {
      kind: "expense",
      amountMinor: 1000,
      categoryId: "11111111-1111-4111-8111-111111111105",
      occurredAt: "2026-10-05T12:00:00Z",
      occurredOn: "2026-10-05",
      note: "Cafe manual",
    });
    const before = await summarizeMonth(db, "2026-10");
    await saveDiscretionaryRule(db, "cAfE", "full");
    expect(await summarizeMonth(db, "2026-10")).toEqual(before);
    const rows = await listReviewTransactions(db);
    expect(rows.find((r) => r.description === "Cafe purchase")).toMatchObject({
      state: "full",
      allocation_minor: 10000,
      discretionary_rule: "cAfE",
    });
    expect(rows.find((r) => r.status === "PENDING")).toMatchObject({
      state: "full",
      allocation_minor: 2000,
    });
    for (const row of rows.filter(
      (r) =>
        r.id === manual.id ||
        r.signed_minor! > 0 ||
        r.classification === "transfer" ||
        r.attention,
    ))
      expect(row.discretionary_rule).toBeNull();
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(12000);
    expect((await discretionaryTrends(db, "2026-10", 3)).selectedMinor).toBe(
      12000,
    );
    expect(await previewDiscretionaryRule(db, "cafe")).toMatchObject({
      count: 2,
      protectedCount: 0,
    });
    expect((await listReviewTransactions(db, { state: "full" })).length).toBe(
      2,
    );
    expect(
      (await listReviewTransactions(db, { state: "review" })).map((r) => r.id),
    ).toEqual([manual.id]);
    sqlite.close();
  });

  it("preserves manual full, none, splits and unreviewed choices, supports undo and opting back into rules", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("shop", "-100")];
    await syncTransactions(db, feed, options);
    const row = (await listReviewTransactions(db))[0];
    const rule = await saveDiscretionaryRule(db, "shop", "full");
    await expect(
      setDecisions(db, [row.id], "none", 0, false, true),
    ).rejects.toThrow("overwrite");
    const undo = await setDecisions(db, [row.id], "partial", 3500, true);
    expect(await getReviewTransaction(db, row.id)).toMatchObject({
      state: "partial",
      rule_override: 1,
      discretionary_rule: null,
    });
    await saveDiscretionaryRule(db, "shop", "none", rule);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(3500);
    await undoDecisions(db, undo);
    expect(await getReviewTransaction(db, row.id)).toMatchObject({
      state: "none",
      discretionary_rule: "shop",
    });
    for (const state of ["full", "none", "unreviewed"] as const) {
      await setDecisions(db, [row.id], state, 0, true);
      await saveDiscretionaryRule(db, "shop", "full", rule);
      expect(await getReviewTransaction(db, row.id)).toMatchObject({
        state,
        rule_override: 1,
        discretionary_rule: null,
      });
    }
    await enableDiscretionaryRulesForTransaction(db, row.id);
    expect(await getReviewTransaction(db, row.id)).toMatchObject({
      state: "full",
      rule_override: 0,
      discretionary_rule: "shop",
    });
    await setDiscretionaryRuleEnabled(db, rule, false);
    expect(await getReviewTransaction(db, row.id)).toMatchObject({
      state: "unreviewed",
      discretionary_rule: null,
    });
    await saveDiscretionaryRule(db, "shop", "none", rule);
    expect((await listDiscretionaryRules(db))[0].enabled).toBe(0);
    await setDiscretionaryRuleEnabled(db, rule, true);
    expect(await getReviewTransaction(db, row.id)).toMatchObject({
      state: "none",
      discretionary_rule: "shop",
    });
    sqlite.close();
  });

  it("uses literal matching on bank description and merchant and gives more specific rules priority", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("purchase", "-50", "a", {
        description: "Cafe special",
        merchantName: "Merchant %_",
      }),
      record("unrelated", "-40"),
    ];
    await syncTransactions(db, feed, options);
    const row = (await listReviewTransactions(db)).find(
      (r) => r.signed_minor === -5000,
    )!;
    await saveDiscretionaryRule(db, "cafe", "full");
    const specific = await saveDiscretionaryRule(db, "CAFE SPECIAL", "none");
    expect(await getReviewTransaction(db, row.id)).toMatchObject({
      state: "none",
      discretionary_rule: "CAFE SPECIAL",
    });
    await setDiscretionaryRuleEnabled(db, specific, false);
    expect((await getReviewTransaction(db, row.id))?.state).toBe("full");
    expect((await previewDiscretionaryRule(db, "%_")).count).toBe(1);
    await saveDiscretionaryRule(db, "Merchant %_", "none");
    expect((await getReviewTransaction(db, row.id))?.state).toBe("none");
    await expect(saveDiscretionaryRule(db, " cafe ", "none")).rejects.toThrow(
      "already has a rule",
    );
    await expect(saveDiscretionaryRule(db, " ", "full")).rejects.toThrow(
      "1–200",
    );
    await expect(
      saveDiscretionaryRule(db, "x".repeat(201), "full"),
    ).rejects.toThrow("1–200");
    const other = await saveDiscretionaryRule(db, "special", "full");
    await db.runAsync(
      "UPDATE discretionary_rules SET created_at='1900' WHERE id=?",
      other,
    );
    await saveDiscretionaryRule(db, "merchan", "none");
    // Equal-length rules choose the older creation time, not edit time.
    await setDiscretionaryRuleEnabled(
      db,
      (await listDiscretionaryRules(db)).find(
        (r) => r.match_text === "Merchant %_",
      )!.id,
      false,
    );
    expect((await getReviewTransaction(db, row.id))?.discretionary_rule).toBe(
      "special",
    );
    sqlite.close();
  });

  it("applies to future imports and pending settlement, but never counts cancelled or unselected records", async () => {
    const { db, sqlite, feed, accounts } = await fixture();
    await saveDiscretionaryRule(db, "cafe", "full");
    feed.rows.a = [
      record("pending", "-20", "a", { description: "Cafe", status: "PENDING" }),
    ];
    await syncTransactions(db, feed, options);
    const row = (await listReviewTransactions(db))[0];
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2000);
    await syncTransactions(db, feed, options);
    expect((await getReviewTransaction(db, row.id))?.state).toBe("full");
    feed.rows.a[0] = record("pending", "-25", "a", { description: "Cafe" });
    await syncTransactions(db, feed, options);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2500);
    feed.rows.a[0] = record("pending", "-25", "a", {
      description: "Cafe",
      status: "CANCELLED",
    });
    await syncTransactions(db, feed, options);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    feed.rows.a.push(record("future", "-30", "a", { description: "Cafe" }));
    await syncTransactions(db, feed, options);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(3000);
    await setAccountSelected(db, accounts[0].id, false);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    expect((await previewDiscretionaryRule(db, "cafe")).count).toBe(0);
    sqlite.close();
  });

  it("withholds linked refund allocations if changing a rule removes their purchase allocation", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("shop", "-100"), record("credit", "20")];
    await syncTransactions(db, feed, options);
    const rows = await listReviewTransactions(db),
      purchase = rows.find((r) => r.signed_minor! < 0)!,
      refund = rows.find((r) => r.signed_minor! > 0)!;
    const rule = await saveDiscretionaryRule(db, "shop", "full");
    await markRefund(db, refund.id, purchase.id);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(8000);
    await saveDiscretionaryRule(db, "shop", "none", rule);
    expect((await getReviewTransaction(db, refund.id))?.needs_review).toBe(1);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    expect(
      (await getReviewTransaction(db, refund.id))?.discretionary_rule,
    ).toBeNull();
    const target = testDatabase();
    await initializeDatabase(target.db);
    await replaceFromBackup(target.db, await buildBackup(db));
    expect((await discretionarySummary(target.db, "2026-10")).spentMinor).toBe(
      0,
    );
    sqlite.close();
    target.sqlite.close();
  });

  it("upgrades schema six and round-trips rules and overrides while accepting format five backups", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("shop", "-100"), record("shop partial", "-80")];
    await syncTransactions(db, feed, options);
    const rows = await listReviewTransactions(db),
      manual = rows.find((r) => r.signed_minor === -8000)!;
    await setDecisions(db, [manual.id], "partial", 3500);
    await db.execAsync(
      "DROP TABLE discretionary_rules; ALTER TABLE transaction_reviews DROP COLUMN rule_override; DELETE FROM schema_migrations WHERE version=7; PRAGMA user_version=6;",
    );
    await migrateDatabase(db);
    await migrateDatabase(db);
    expect(await db.getFirstAsync("PRAGMA user_version")).toEqual({
      user_version: 9,
    });
    await saveDiscretionaryRule(db, "shop", "full");
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(13500);
    await setDecisions(db, [manual.id], "unreviewed", 0, true);
    const backup = await buildBackup(db),
      target = testDatabase();
    await initializeDatabase(target.db);
    await replaceFromBackup(target.db, backup);
    expect((await buildBackup(target.db)).data).toEqual(backup.data);
    expect((await getReviewTransaction(target.db, manual.id))?.state).toBe(
      "unreviewed",
    );
    const legacy = JSON.parse(JSON.stringify(backup));
    legacy.schemaVersion = 5;
    delete legacy.data.discretionary_rules;
    legacy.data.transaction_reviews.forEach(
      (r: Record<string, unknown>) => delete r.rule_override,
    );
    await replaceFromBackup(target.db, legacy);
    expect(await listDiscretionaryRules(target.db)).toEqual([]);
    expect(
      (await getReviewTransaction(target.db, manual.id))?.rule_override,
    ).toBe(0);
    sqlite.close();
    target.sqlite.close();
  });
});

describe("reconciliation, coverage and safe financial updates", () => {
  it("compares spending pace with prior-month averages using tracked, settled, rule-filtered expenditure", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("july", "-60", "a", { transactionDate: "2026-07-02" }),
      record("september", "-30", "a", { transactionDate: "2026-09-01" }),
      record("late-september", "-90", "a", { transactionDate: "2026-09-20" }),
      record("excluded", "-500", "a", {
        transactionDate: "2026-09-01",
        description: "Transfer to Example Broker",
      }),
      record("pending-history", "-100", "a", {
        transactionDate: "2026-09-01",
        status: "PENDING",
      }),
      record("current", "-15", "a", { transactionDate: "2026-10-01" }),
      record("future", "-200", "a", { transactionDate: "2026-10-20" }),
    ];
    await syncTransactions(db, feed, { ...options, days: 120 });
    await saveAggregateRule(db, "Example Broker", "expense");
    const single = await getExpenditureInsights(
      db,
      "2026-10",
      3,
      "2026-10-05",
      1,
    );
    expect(single.dailySpending).toHaveLength(5);
    expect(single.dailySpending[4]).toEqual({
      day: 5,
      selectedMinor: 1500,
      comparisonMinor: 3000,
    });
    const average = await getExpenditureInsights(
      db,
      "2026-10",
      3,
      "2026-10-05",
      3,
    );
    expect(average.dailySpending[0]).toEqual({
      day: 1,
      selectedMinor: 1500,
      comparisonMinor: 1000,
    });
    expect(average.dailySpending[4]).toEqual({
      day: 5,
      selectedMinor: 1500,
      comparisonMinor: 3000,
    });
    const completed = await getExpenditureInsights(
      db,
      "2026-10",
      3,
      "2026-11-05",
      3,
    );
    expect(completed.dailySpending[30].comparisonMinor).toBe(6000);
    sqlite.close();
  });
  it("protects an already-reviewed single selection in bulk operations", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("purchase", "-100")];
    await syncTransactions(db, feed, options);
    const row = (await listReviewTransactions(db))[0];
    await setDecisions(db, [row.id], "partial", 3500);
    await expect(
      setDecisions(db, [row.id], "full", 0, false, true),
    ).rejects.toThrow("overwrite");
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(3500);
    await setDecisions(db, [row.id], "full", 0, true, true);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(10000);
    sqlite.close();
  });
  it("marks revoked grants unavailable while retaining selected accounts and cached decisions", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("purchase", "-100")];
    await syncTransactions(db, feed, options);
    const row = (await listReviewTransactions(db))[0];
    await setDecisions(db, [row.id], "partial", 3500);
    feed.grantIds = [];
    await expect(refreshAccounts(db, feed)).rejects.toThrow(
      "No active disclosure grant",
    );
    expect(
      (await listAccounts(db))
        .filter((account) => account.selected)
        .every((account) => !account.available),
    ).toBe(true);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(3500);
    expect(await dueAccountIds(db)).toEqual([]);
    sqlite.close();
  });
  it("reports missing monthly coverage and pending work without claiming all accounts were checked", async () => {
    const { db, sqlite, feed, accounts } = await fixture();
    feed.rows.a = [record("pending", "-25", "a", { status: "PENDING" })];
    await syncTransactions(db, feed, {
      ...options,
      accountIds: [accounts[0].id],
    });
    expect(
      await bankingCompleteness(db, "2026-10", "2026-10-05"),
    ).toMatchObject({
      incompleteAccounts: 1,
      pendingCount: 1,
      oldestSuccess: null,
    });
    await setAccountSelected(db, accounts[1].id, false);
    expect(
      await bankingCompleteness(db, "2026-10", "2026-10-05"),
    ).toMatchObject({
      incompleteAccounts: 0,
      trackedAccounts: 1,
      pendingCount: 1,
    });
    expect(
      (await bankingCompleteness(db, "2026-08", "2026-10-05"))
        .incompleteAccounts,
    ).toBe(1);
    expect(
      mergeCoverageIntervals([
        { from_on: "2026-01-01", to_on: "2026-01-10" },
        { from_on: "2026-01-11", to_on: "2026-01-31" },
      ]),
    ).toEqual([{ from_on: "2026-01-01", to_on: "2026-01-31" }]);
    sqlite.close();
  });
  it("withholds linked refund allocations after a manual purchase edit", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("refund", "50")];
    await syncTransactions(db, feed, options);
    const input = {
      kind: "expense" as const,
      amountMinor: 10000,
      categoryId: "11111111-1111-4111-8111-111111111105",
      occurredAt: "2026-10-05T12:00:00Z",
      occurredOn: "2026-10-05",
    };
    const purchase = await createTransaction(db, input),
      refund = (await listReviewTransactions(db)).find(
        (r) => r.description === "refund",
      )!;
    await setDecisions(db, [purchase.id], "partial", 4000);
    await markRefund(db, refund.id, purchase.id);
    await updateTransaction(db, purchase.id, { ...input, amountMinor: 2000 });
    expect((await getReviewTransaction(db, purchase.id))?.needs_review).toBe(1);
    expect((await getReviewTransaction(db, refund.id))?.needs_review).toBe(1);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    const backup = await buildBackup(db);
    await replaceFromBackup(db, backup);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    sqlite.close();
  });
  it("rejects malformed review relationships atomically while restoring valid paired transfers", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("out", "-10")];
    feed.rows.b = [record("in", "10", "b")];
    await syncTransactions(db, feed, options);
    const rows = await listReviewTransactions(db);
    await markTransfer(db, rows[0].id, true, rows[1].id);
    const backup = await buildBackup(db),
      invalid = JSON.parse(JSON.stringify(backup));
    invalid.data.transaction_reviews[0].counterpart_id = null;
    await expect(replaceFromBackup(db, invalid)).rejects.toThrow(
      "nonreciprocal",
    );
    expect((await buildBackup(db)).data).toEqual(backup.data);
    await replaceFromBackup(db, backup);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
    sqlite.close();
  });
  it("only automatically excludes a unique corroborated own-transfer pair and restores changed facts", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("out", "-500", "a", {
        transactionType: "TRANSFER_OUTGOING",
        reference: "CBA-TXN-314159",
      }),
    ];
    feed.rows.b = [
      record("in", "500", "b", {
        transactionType: "TRANSFER_INCOMING",
        reference: "CBA-TXN-314159",
      }),
    ];
    await syncTransactions(db, feed, options);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
    expect((await summarizeMonth(db, "2026-10")).incomeMinor).toBe(0);
    expect(
      await db.getAllAsync(
        "SELECT classification_origin FROM transaction_reviews",
      ),
    ).toEqual([
      { classification_origin: "auto" },
      { classification_origin: "auto" },
    ]);
    feed.rows.b[0].amount = "499";
    await syncTransactions(db, feed, options);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(50000);
    expect((await summarizeMonth(db, "2026-10")).incomeMinor).toBe(49900);
    sqlite.close();
  });
  it("keeps ambiguous transfers in cash flow, persists dismissals and permits pairing an unchecked owned account", async () => {
    const { db, sqlite, feed, accounts } = await fixture();
    feed.rows.a = [
      record("out", "-500", "a", { description: "Transfer to Savings" }),
    ];
    feed.rows.b = [
      record("in", "500", "b", { description: "Transfer from Everyday" }),
    ];
    await syncTransactions(db, feed, options);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(50000);
    const suggestions = await listSuggestions(db);
    expect(suggestions).toHaveLength(2);
    await dismissSuggestion(db, suggestions[0].id);
    await syncTransactions(db, feed, options);
    expect(await listSuggestions(db)).toHaveLength(1);
    const rows = await listReviewTransactions(db);
    await setAccountSelected(db, accounts[1].id, false);
    await markTransfer(
      db,
      rows.find((r) => r.description === "Transfer to Savings")!.id,
      true,
      rows.find((r) => r.description === "Transfer from Everyday")!.id,
    );
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
    sqlite.close();
  });
  it("keeps equal amounts without merchant evidence separate without offering manual replacement", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("pending", "-25", "a", { status: "PENDING" }),
      record("posted", "-25"),
    ];
    await syncTransactions(db, feed, options);
    expect(await listSuggestions(db)).toHaveLength(0);
    expect(await listReviewTransactions(db)).toHaveLength(2);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(2500);
    await syncTransactions(db, feed, options);
    expect(
      (await listReviewTransactions(db)).filter((r) => r.status === "PENDING"),
    ).toHaveLength(1);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(2500);
    sqlite.close();
  });
  it("withholds refund allocations when their purchase allocation shrinks, and undo restores both", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("purchase", "-100"), record("refund", "50")];
    await syncTransactions(db, feed, options);
    const rows = await listReviewTransactions(db),
      purchase = rows.find((r) => r.description === "purchase")!,
      refund = rows.find((r) => r.description === "refund")!;
    await setDecisions(db, [purchase.id], "partial", 4000);
    await markRefund(db, refund.id, purchase.id);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2000);
    const undo = await setDecisions(db, [purchase.id], "partial", 1000, true);
    expect((await getReviewTransaction(db, refund.id))?.needs_review).toBe(1);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(1000);
    await undoDecisions(db, undo);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2000);
    sqlite.close();
  });
  it("retains coverage gaps and honours each account's empty-history retry time", async () => {
    expect(
      mergeCoverageIntervals([
        { from_on: "2026-01-01", to_on: "2026-01-10" },
        { from_on: "2026-01-05", to_on: "2026-01-20" },
        { from_on: "2026-03-01", to_on: "2026-03-10" },
      ]),
    ).toEqual([
      { from_on: "2026-01-01", to_on: "2026-01-20" },
      { from_on: "2026-03-01", to_on: "2026-03-10" },
    ]);
    const { db, sqlite, feed, accounts } = await fixture();
    await syncTransactions(db, feed, options);
    expect(await dueAccountIds(db, new Date("2026-10-05T04:00:00Z"))).toEqual(
      [],
    );
    await db.runAsync(
      "UPDATE bank_sync_state SET last_attempt_at=NULL WHERE account_id=?",
      accounts[1].id,
    );
    expect(await dueAccountIds(db, new Date("2026-10-05T04:00:00Z"))).toEqual([
      accounts[1].id,
    ]);
    const result = await syncTransactions(db, feed, {
      ...options,
      mode: "incremental",
      accountIds: [accounts[1].id],
    });
    expect(result).toHaveLength(1);
    sqlite.close();
  });
});

describe("bank normalisation and native-compatible signing", () => {
  it("uses exact signed cents, Sydney dates and inclusive history", () => {
    expect(signedMinor("-120.01")).toBe(-12001);
    expect(signedMinor("12.345")).toBeNull();
    expect(signedMinor("1e3")).toBeNull();
    expect(signedMinor("900719925474099.99")).toBeNull();
    expect(historyRange(1, "2026-10-05")).toEqual({
      from: "2026-10-05",
      to: "2026-10-05",
    });
    expect(historyRange(30, "2026-10-05").from).toBe("2026-09-06");
    expect(() => historyRange(0)).toThrow();
    expect(sydneyDate(new Date("2026-10-04T14:30:00Z"))).toBe("2026-10-05");
    expect(
      normaliseTransaction(
        record("x", "-1", "a", {
          transactionDate: null,
          postedDateTime: "2026-10-04T14:30:00Z",
        }),
        "AUD",
      ).occurredOn,
    ).toBe("2026-10-05");
    const bad = normaliseTransaction(
      record("x", "broken", "a", { transactionDate: null, currency: null }),
      "AUD",
    );
    expect(bad.signedMinor).toBeNull();
    expect(bad.occurredOn).toBeNull();
    expect(bad.attention).toBeTruthy();
  });
  it("produces PS256 assertions verified independently by Node RSA", async () => {
    const crypto = require("node:crypto"),
      { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
      });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" });
    const jwt = await signAssertion(pem, "test", { aud: "issuer", jti: "one" });
    const [header, payload, signature] = jwt.split(".");
    expect(
      crypto.verify(
        "sha256",
        Buffer.from(`${header}.${payload}`),
        {
          key: publicKey,
          padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
          saltLength: 32,
        },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
    expect(
      JSON.parse(Buffer.from(header, "base64url").toString()),
    ).toMatchObject({ alg: "PS256", kid: "test" });
    expect(
      await signAssertion(pem, "test", { aud: "issuer", jti: "one" }),
    ).not.toBe(jwt);
  });
});

describe("pending settlement identity and cancellation", () => {
  const samplemartPending = (
    amount = "-31.40",
    id = "samplemart-pending",
  ): SourceRecord =>
    record(id, amount, "a", {
      description: "SAMPLEMART      4001   SMPLEWOOD AUS",
      merchantName: "Samplemart 4001 Smplewood",
      status: "PENDING",
      transactionType: "PAYMENT",
      reference: "",
      transactionDate: null,
      executionDateTime: "2026-10-16T11:05:00Z",
    });
  const samplemartPosted = (
    amount = "-31.40",
    id = "samplemart-posted",
  ): SourceRecord =>
    record(id, amount, "a", {
      description: "SAMPLEMART      4001     SMPLEWOODNS",
      merchantName: "Samplemart 4001 Smplewood NS",
      transactionType: "PAYMENT",
      reference: "MCW-TEST-1016",
      transactionDate: null,
      executionDateTime: "2026-10-16T11:05:00Z",
      postedDateTime: "2026-10-18T13:00:00Z",
    });
  const samplemartOptions = {
    ...options,
    now: new Date("2026-10-20T03:00:00Z"),
  };

  it.each(["full", "none", "partial"] as const)(
    "carries both Samplemart amounts through CBA NS suffix changes with the pending %s choice taking precedence",
    async (state) => {
      const { db, sqlite, feed } = await fixture();
      try {
        feed.rows.a = [
          samplemartPending(),
          {
            ...samplemartPending("-58.20", "samplemart-second-pending"),
            executionDateTime: "2026-10-18T07:30:00Z",
          },
        ];
        await syncTransactions(db, feed, samplemartOptions);
        const pending = await listReviewTransactions(db);
        for (const row of pending)
          await setDecisions(
            db,
            [row.id],
            state,
            state === "partial" ? 2000 : 0,
          );
        feed.rows.a.push(samplemartPosted(), {
          ...samplemartPosted("-58.20", "samplemart-second-posted"),
          executionDateTime: "2026-10-18T07:30:00Z",
          reference: "MCW-TEST-1018",
        });
        // Reproduce an older app's cached pair, where both rows already have choices.
        const described = feed.rows.a.map((row) => row.description);
        feed.rows.a = feed.rows.a.map((row) => ({
          ...row,
          description: row.transactionId,
          merchantName: null,
        }));
        await syncTransactions(db, feed, samplemartOptions);
        const posted = (await listReviewTransactions(db)).filter(
          (row) => row.status === "POSTED",
        );
        for (const row of posted)
          await setDecisions(db, [row.id], state === "none" ? "full" : "none");
        for (let i = 0; i < feed.rows.a.length; i++) {
          const row = feed.rows.a[i];
          row.description = described[i];
          row.merchantName =
            row.status === "PENDING"
              ? "Samplemart 4001 Smplewood"
              : "Samplemart 4001 Smplewood NS";
          await db.runAsync(
            "UPDATE bank_transactions SET description=?,merchant=?,raw_json=? WHERE external_id=?",
            row.description as string,
            row.merchantName as string,
            JSON.stringify(row),
            row.transactionId as string,
          );
        }
        await recoverInterruptedImports(db);
        const rows = await listReviewTransactions(db);
        expect(rows).toHaveLength(2);
        for (const row of rows)
          expect(row).toMatchObject({
            status: "POSTED",
            state,
            needs_review: 0,
          });
        const expected =
          state === "full" ? 8960 : state === "partial" ? 4000 : 0;
        await saveDiscretionaryBudget(db, "2026-10", 31000, "default");
        expect(
          await discretionarySummary(db, "2026-10", "2026-10-19"),
        ).toMatchObject({
          spentMinor: expected,
          daily: { spentTodayMinor: expected },
        });
        expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(8960);
        for (const row of pending)
          expect(await getReviewTransaction(db, row.id)).toBeNull();
        await syncTransactions(db, feed, samplemartOptions);
        await replaceFromBackup(db, await buildBackup(db));
        await recoverInterruptedImports(db);
        expect(await listReviewTransactions(db)).toHaveLength(2);
        expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(
          expected,
        );
        await setDecisions(db, [rows[0].id], "partial", 1000, true);
        await syncTransactions(db, feed, samplemartOptions);
        expect(
          (await getReviewTransaction(db, rows[0].id))?.allocation_minor,
        ).toBe(1000);
      } finally {
        sqlite.close();
      }
    },
  );

  it.each([
    ["Samplemart 4001 Smplewood NS", "SAMPLEMART      4001     SMPLEWOODNS"],
    [null, "SAMPLEMART      4001     SMPLEWOODNS"],
    [null, "SAMPLEMART      4001     SMPLEWOODAUS"],
    ["Samplemart 4001 Smplewood NSW", "SAMPLEMART 4001 SMPLEWOOD NSW"],
  ])(
    "matches state/country descriptor variants (%s) with corroborating execution instants",
    async (merchantName, description) => {
      const { db, sqlite, feed } = await fixture();
      try {
        feed.rows.a = [samplemartPending()];
        await syncTransactions(db, feed, samplemartOptions);
        await setDecisions(
          db,
          [(await listReviewTransactions(db))[0].id],
          "partial",
          2000,
        );
        feed.rows.a.push({
          ...samplemartPosted(),
          merchantName,
          description,
          executionDateTime: "2026-10-16T22:05:00.500+11:00",
        });
        await syncTransactions(db, feed, samplemartOptions);
        expect(await listReviewTransactions(db)).toHaveLength(1);
        expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(
          2000,
        );
      } finally {
        sqlite.close();
      }
    },
  );

  it.each([
    "different store",
    "different suburb",
    "conflicting region",
    "missing time",
    "date-only time",
    "different execution",
    "different reference",
    "other bank",
    "different type",
    "plain attached suffix",
  ])("does not use the descriptor fallback for %s", async (scenario) => {
    const { db, sqlite, feed } = await fixture();
    try {
      feed.rows.a = [samplemartPending()];
      await syncTransactions(db, feed, samplemartOptions);
      const posted = samplemartPosted();
      switch (scenario) {
        case "different store":
          posted.description = "SAMPLEMART      4002     SMPLEWOODNS";
          posted.merchantName = "Samplemart 4002 Smplewood NS";
          break;
        case "different suburb":
          posted.description = "SAMPLEMART      4001     OTHERBROOKNS";
          posted.merchantName = "Samplemart 4001 Otherbrook NS";
          break;
        case "conflicting region":
          feed.rows.a[0].merchantName = "Samplemart 4001 Smplewood NSW";
          feed.rows.a[0].description = "SAMPLEMART      4001     SMPLEWOODNS";
          posted.merchantName = "Samplemart 4001 Smplewood QLD";
          posted.description = "SAMPLEMART      4001     SMPLEWOODQL";
          break;
        case "missing time":
          posted.executionDateTime = null;
          break;
        case "date-only time":
          posted.executionDateTime = "2026-10-16";
          break;
        case "different execution":
          posted.executionDateTime = "2026-10-16T11:05:02Z";
          break;
        case "different reference":
          feed.rows.a[0].reference = "AUTH-OTHER-1234";
          break;
        case "other bank":
          await db.runAsync("UPDATE bank_accounts SET provider='Other Bank'");
          break;
        case "different type":
          posted.transactionType = "TRANSFER_OUTGOING";
          break;
        case "plain attached suffix":
          posted.merchantName = null;
          posted.description = "SAMPLEMART 4001 SMPLEWOODNS";
          break;
      }
      feed.rows.a.push(posted);
      await syncTransactions(db, feed, samplemartOptions);
      expect(await listReviewTransactions(db)).toHaveLength(2);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE duplicate_of IS NOT NULL",
        ),
      ).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  it("retains ambiguity when repeated same-store amounts have indistinguishable execution times", async () => {
    const { db, sqlite, feed } = await fixture();
    try {
      feed.rows.a = [
        samplemartPending(),
        samplemartPending("-31.40", "second-pending"),
      ];
      await syncTransactions(db, feed, samplemartOptions);
      await setDecisions(
        db,
        [(await listReviewTransactions(db))[0].id],
        "partial",
        2000,
      );
      feed.rows.a.push(samplemartPosted());
      await syncTransactions(db, feed, samplemartOptions);
      expect(await listReviewTransactions(db)).toHaveLength(3);
      expect(
        await db.getAllAsync(
          "SELECT * FROM transaction_reviews WHERE duplicate_of IS NOT NULL",
        ),
      ).toHaveLength(0);
    } finally {
      sqlite.close();
    }
  });

  it("pairs repeated same-store amounts only with their corresponding bank execution instants", async () => {
    const { db, sqlite, feed } = await fixture();
    try {
      feed.rows.a = [
        samplemartPending(),
        {
          ...samplemartPending("-31.40", "second-pending"),
          executionDateTime: "2026-10-16T12:05:00Z",
        },
      ];
      await syncTransactions(db, feed, samplemartOptions);
      const pending = await listReviewTransactions(db);
      const first = (await db.getFirstAsync<{ id: string }>(
        "SELECT id FROM bank_transactions WHERE external_id='samplemart-pending'",
      ))!;
      await setDecisions(db, [first.id], "partial", 2000);
      await setDecisions(
        db,
        [pending.find((row) => row.id !== first.id)!.id],
        "none",
      );
      feed.rows.a.push(samplemartPosted(), {
        ...samplemartPosted("-31.40", "second-posted"),
        executionDateTime: "2026-10-16T12:05:00Z",
        reference: "MCW-TEST-SECOND-1016",
      });
      await syncTransactions(db, feed, samplemartOptions);
      const rows = await listReviewTransactions(db);
      expect(rows).toHaveLength(2);
      const settled = (await db.getFirstAsync<{ id: string }>(
        "SELECT id FROM bank_transactions WHERE external_id='samplemart-posted'",
      ))!;
      expect(await getReviewTransaction(db, settled.id)).toMatchObject({
        state: "partial",
        allocation_minor: 2000,
      });
      expect(rows.find((row) => row.id !== settled.id)?.state).toBe("none");
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2000);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(6280);
    } finally {
      sqlite.close();
    }
  });

  const frescoPending = () =>
    record("fresco-pending", "-36.50", "a", {
      description: "Pending: FRESCO 1234 SYDNEY AU",
      status: "PENDING",
    });
  const frescoPosted = () =>
    record("fresco-settled", "-36.50", "a", {
      description: "Debit Card Purchase FRESCO 1234 Sydney Australia",
      transactionDate: "2026-10-06",
    });
  const settledOptions = { ...options, now: new Date("2026-10-06T03:00:00Z") };

  it.each(["full", "none", "partial"] as const)(
    "automatically carries Fresco $36.50 %s decisions and annotations across changed IDs exactly once",
    async (state) => {
      const { db, sqlite, feed } = await fixture();
      feed.rows.a = [frescoPending()];
      await syncTransactions(db, feed, options);
      const pending = (await listReviewTransactions(db))[0];
      await setDecisions(
        db,
        [pending.id],
        state,
        state === "partial" ? 2000 : 0,
      );
      await annotateTransaction(db, pending.id, {
        note: "Saved groceries decision",
        category_id: pending.category_id,
      });
      const expected = state === "full" ? 3650 : state === "partial" ? 2000 : 0;
      await saveDiscretionaryBudget(db, "2026-10", 31000, "default");
      expect(
        await discretionarySummary(db, "2026-10", "2026-10-05"),
      ).toMatchObject({
        spentMinor: expected,
        daily: { spentTodayMinor: expected, leftTodayMinor: 1000 - expected },
      });
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
      feed.rows.a = [frescoPending(), frescoPosted()];
      await syncTransactions(db, feed, settledOptions);
      const rows = await listReviewTransactions(db);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        state,
        status: "POSTED",
        allocation_minor: expected,
        needs_review: 0,
        note: "Saved groceries decision",
        category_id: pending.category_id,
      });
      expect(Math.abs(rows[0].signed_minor!) - rows[0].allocation_minor).toBe(
        3650 - expected,
      );
      expect(await getReviewTransaction(db, pending.id)).toBeNull();
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(3650);
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(
        expected,
      );
      expect(
        (await discretionarySummary(db, "2026-10", "2026-10-06")).daily
          ?.spentTodayMinor,
      ).toBe(expected);
      expect(
        (await discretionarySummary(db, "2026-10", "2026-10-05")).daily
          ?.spentTodayMinor,
      ).toBe(0);
      expect((await discretionaryTrends(db, "2026-10", 3)).selectedMinor).toBe(
        expected,
      );
      expect(
        (
          await discretionaryDailyPace(db, "2026-10", 3, "2026-10-06")
        ).points.at(-1)?.selectedMinor,
      ).toBe(expected);
      // Repeated pending rows, and even a late posted update of their original ID,
      // must never revive the linked source or count a second charge.
      await syncTransactions(db, feed, settledOptions);
      feed.rows.a[0] = { ...frescoPending(), status: "POSTED" };
      await syncTransactions(db, feed, settledOptions);
      expect(await listReviewTransactions(db)).toHaveLength(1);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(3650);
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(
        expected,
      );
      expect(await listSuggestions(db)).toHaveLength(0);
      sqlite.close();
    },
  );

  it("recognises a provider merchant name in a longer settled description across month boundaries", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("pending", "-36.50", "a", {
        description: "Card authorisation",
        merchantName: "Fresco",
        status: "PENDING",
        transactionDate: "2026-10-31",
      }),
    ];
    const novemberOptions = {
      ...options,
      now: new Date("2026-11-02T03:00:00Z"),
    };
    await syncTransactions(db, feed, novemberOptions);
    const pending = (await listReviewTransactions(db))[0];
    await setDecisions(db, [pending.id], "partial", 2000);
    feed.rows.a = [
      record("settled", "-36.50", "a", {
        description: "FRESCO 1234 SYDNEY AU",
        transactionDate: "2026-11-02",
      }),
    ];
    await syncTransactions(db, feed, novemberOptions);
    expect(await listReviewTransactions(db)).toHaveLength(1);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    expect((await discretionarySummary(db, "2026-11")).spentMinor).toBe(2000);
    expect((await summarizeMonth(db, "2026-11")).expenseMinor).toBe(3650);
    sqlite.close();
  });

  it("keeps repeated identical purchases ambiguous and never assigns two pending rows to one settlement", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      frescoPending(),
      { ...frescoPending(), transactionId: "second-pending" },
    ];
    await syncTransactions(db, feed, options);
    const pending = await listReviewTransactions(db);
    await setDecisions(db, [pending[0].id], "partial", 2000);
    await setDecisions(db, [pending[1].id], "none");
    feed.rows.a = [frescoPosted()];
    await syncTransactions(db, feed, settledOptions);
    const posted = (await listReviewTransactions(db)).find(
      (row) => row.status === "POSTED",
    )!;
    expect(posted.state).toBe("unreviewed");
    expect(await listSuggestions(db, posted.id)).toHaveLength(0);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(3650);
    // Missing authorisations stay archived without resurrecting manual suggestions.
    expect(await listReviewTransactions(db)).toHaveLength(1);
    // The bank later cancels one candidate, leaving one reliable match.
    const firstId = await db.getFirstAsync<{ external_id: string }>(
      "SELECT external_id FROM bank_transactions WHERE id=?",
      pending[0].id,
    );
    const secondId = await db.getFirstAsync<{ external_id: string }>(
      "SELECT external_id FROM bank_transactions WHERE id=?",
      pending[1].id,
    );
    feed.rows.a = [
      { ...frescoPending(), transactionId: firstId!.external_id },
      {
        ...frescoPending(),
        transactionId: secondId!.external_id,
        status: "CANCELLED",
      },
      frescoPosted(),
    ];
    await syncTransactions(db, feed, settledOptions);
    expect(await getReviewTransaction(db, posted.id)).toMatchObject({
      state: "partial",
      allocation_minor: 2000,
    });
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2000);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(3650);
    sqlite.close();
  });

  it("matches a distinctive shared bank reference when descriptions change", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      {
        ...frescoPending(),
        description: "Card authorisation",
        reference: "AUTH-20261005-AB12",
      },
    ];
    await syncTransactions(db, feed, options);
    await setDecisions(
      db,
      [(await listReviewTransactions(db))[0].id],
      "partial",
      2000,
    );
    feed.rows.a = [{ ...frescoPosted(), reference: "AUTH-20261005-AB12" }];
    await syncTransactions(db, feed, settledOptions);
    expect(await listReviewTransactions(db)).toHaveLength(1);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2000);
    sqlite.close();
  });

  it("never treats a shared card or masked PAN reference as purchase identity", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [{ ...frescoPending(), reference: "CARD ENDING 1234" }];
    await syncTransactions(db, feed, options);
    const pending = (await listReviewTransactions(db))[0];
    await setDecisions(db, [pending.id], "partial", 2000);
    feed.rows.a = [
      record("unrelated", "-36.50", "a", {
        description: "Samplemart",
        reference: "CARD ENDING 1234",
      }),
    ];
    await syncTransactions(db, feed, settledOptions);
    const posted = (await listReviewTransactions(db)).find(
      (row) => row.status === "POSTED",
    )!;
    expect(posted.state).toBe("unreviewed");
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    sqlite.close();
  });

  it("does not automatically join equal amounts with different merchants, accounts or currencies", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [frescoPending()];
    await syncTransactions(db, feed, options);
    const pending = (await listReviewTransactions(db))[0];
    await setDecisions(db, [pending.id], "partial", 2000);
    feed.rows.a = [
      record("different-merchant", "-36.50", "a", {
        description: "Samplemart",
      }),
      {
        ...frescoPosted(),
        transactionId: "different-currency",
        currency: "USD",
      },
    ];
    feed.rows.b = [{ ...frescoPosted(), accountId: "b" }];
    await syncTransactions(db, feed, settledOptions);
    const posted = (await listReviewTransactions(db)).filter(
      (row) => row.status === "POSTED",
    );
    expect(posted).toHaveLength(3);
    expect(posted.every((row) => row.state === "unreviewed")).toBe(true);
    expect(await listSuggestions(db)).toHaveLength(0);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    sqlite.close();
  });

  it("gives the pending split precedence over an existing settled decision", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      frescoPending(),
      record("settled", "-36.50", "a", {
        description: "Unidentified purchase",
      }),
    ];
    await syncTransactions(db, feed, options);
    const rows = await listReviewTransactions(db),
      pending = rows.find((row) => row.status === "PENDING")!,
      posted = rows.find((row) => row.status === "POSTED")!;
    await setDecisions(db, [pending.id], "partial", 3000);
    await setDecisions(db, [posted.id], "none");
    await annotateTransaction(db, posted.id, { note: "Keep my settled note" });
    feed.rows.a[1] = {
      ...frescoPosted(),
      transactionId: "settled",
      transactionDate: "2026-10-05",
    };
    await syncTransactions(db, feed, settledOptions);
    expect(await getReviewTransaction(db, posted.id)).toMatchObject({
      state: "partial",
      allocation_minor: 3000,
      note: "Keep my settled note",
      needs_review: 0,
    });
    expect(await getReviewTransaction(db, pending.id)).toBeNull();
    expect(await listSuggestions(db, posted.id)).toHaveLength(0);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(3000);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(3650);
    sqlite.close();
  });

  it("rejects an older purchase but ignores legacy dismissal once the facts prove a match", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [{ ...frescoPosted(), transactionDate: "2026-10-04" }];
    await syncTransactions(db, feed, options);
    const posted = (await listReviewTransactions(db))[0];
    feed.rows.a.push(frescoPending());
    await syncTransactions(db, feed, settledOptions);
    const pending = (await listReviewTransactions(db)).find(
      (row) => row.status === "PENDING",
    )!;
    await setDecisions(db, [pending.id], "partial", 2000);
    expect(await getReviewTransaction(db, posted.id)).toMatchObject({
      state: "unreviewed",
    });
    await db.runAsync(
      "INSERT INTO bank_reconciliation_suggestions(id,source_id,target_id,kind,evidence,status) VALUES('legacy-dismissal',?,?,'pending','Old manual flow','dismissed')",
      pending.id,
      posted.id,
    );
    // Source metadata later becomes compatible; the automatic match wins.
    await db.runAsync(
      "UPDATE bank_transactions SET occurred_on='2026-10-05',first_seen_at=? WHERE id=?",
      "2026-10-06T03:00:00.000Z",
      posted.id,
    );
    await reconcileTransactions(db);
    expect(await getReviewTransaction(db, posted.id)).toMatchObject({
      state: "partial",
      allocation_minor: 2000,
    });
    expect(await getReviewTransaction(db, pending.id)).toBeNull();
    expect(await listSuggestions(db)).toHaveLength(0);
    sqlite.close();
  });

  it.each(["CANCELLED", "CANCELED", "VOIDED"])(
    "removes %s pending authorisations from history and all totals, including after backup restore",
    async (status) => {
      const { db, sqlite, feed } = await fixture();
      feed.rows.a = [frescoPending()];
      await syncTransactions(db, feed, options);
      const pending = (await listReviewTransactions(db))[0];
      await setDecisions(db, [pending.id], "partial", 2000);
      feed.rows.a = [{ ...frescoPending(), status }];
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2000);
      await syncTransactions(db, feed, options);
      await syncTransactions(db, feed, options);
      expect(await listReviewTransactions(db)).toHaveLength(0);
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
      const restored = testDatabase();
      await initializeDatabase(restored.db);
      await replaceFromBackup(restored.db, await buildBackup(db));
      expect(await listReviewTransactions(restored.db)).toHaveLength(0);
      expect(
        (await discretionarySummary(restored.db, "2026-10")).spentMinor,
      ).toBe(0);
      restored.sqlite.close();
      sqlite.close();
    },
  );

  it("archives missing pending rows only after a complete successful in-range snapshot, retaining decisions for late settlement", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [frescoPending(), record("other-posted", "-10")];
    await syncTransactions(db, feed, options);
    const pending = (await listReviewTransactions(db)).find(
      (row) => row.status === "PENDING",
    )!;
    await setDecisions(db, [pending.id], "partial", 2000);
    feed.rows.a = [];
    feed.failOffset = 0;
    expect((await syncTransactions(db, feed, options))[0].status).toBe(
      "failed",
    );
    expect(await listReviewTransactions(db)).toHaveLength(2);
    feed.failOffset = null;
    await syncTransactions(db, feed, options);
    expect(await listReviewTransactions(db)).toHaveLength(1);
    expect(
      await db.getFirstAsync(
        "SELECT amount_minor FROM transaction_reviews WHERE source_id=?",
        pending.id,
      ),
    ).toMatchObject({ amount_minor: 2000 });
    feed.rows.a = [frescoPosted()];
    await syncTransactions(db, feed, settledOptions);
    expect(
      (await listReviewTransactions(db)).find(
        (row) => row.signed_minor === -3650,
      ),
    ).toMatchObject({
      state: "partial",
      allocation_minor: 2000,
      needs_review: 0,
    });
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(4650);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2000);
    sqlite.close();
  });

  it("restores a temporarily absent pending record and preserves its split on a same-ID settlement", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [frescoPending()];
    await syncTransactions(db, feed, options);
    const pending = (await listReviewTransactions(db))[0];
    await setDecisions(db, [pending.id], "partial", 2000);
    feed.rows.a = [];
    await syncTransactions(db, feed, options);
    expect(await listReviewTransactions(db)).toHaveLength(0);
    feed.rows.a = [frescoPending()];
    await syncTransactions(db, feed, options);
    expect(await getReviewTransaction(db, pending.id)).toMatchObject({
      state: "partial",
      allocation_minor: 2000,
      status: "PENDING",
    });
    feed.rows.a = [{ ...frescoPosted(), transactionId: "fresco-pending" }];
    await syncTransactions(db, feed, settledOptions);
    expect(await getReviewTransaction(db, pending.id)).toMatchObject({
      state: "partial",
      allocation_minor: 2000,
      status: "POSTED",
      needs_review: 0,
    });
    sqlite.close();
  });

  it("does not archive pending records outside the successfully fetched range", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [{ ...frescoPending(), transactionDate: "2026-10-01" }];
    await syncTransactions(db, feed, options);
    feed.rows.a = [];
    await syncTransactions(db, feed, { ...options, days: 1 });
    expect(await listReviewTransactions(db)).toHaveLength(1);
    sqlite.close();
  });

  it("publishes the settled fact and inherited split atomically, retrying safely after an inheritance failure", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [frescoPending()];
    await syncTransactions(db, feed, options);
    const pending = (await listReviewTransactions(db))[0];
    await setDecisions(db, [pending.id], "partial", 2000);
    const checkpoint = await db.getFirstAsync(
      "SELECT checkpoint FROM bank_sync_state WHERE account_id=?",
      pending.account_id!,
    );
    await db.execAsync(`CREATE TRIGGER fail_inheritance BEFORE INSERT ON transaction_reviews
      WHEN NEW.source_id<>'${pending.id}' BEGIN SELECT RAISE(ABORT,'Synthetic inheritance failure'); END;`);
    feed.rows.a = [frescoPosted()];
    expect((await syncTransactions(db, feed, settledOptions))[0].status).toBe(
      "failed",
    );
    expect(await listReviewTransactions(db)).toHaveLength(1);
    expect(await getReviewTransaction(db, pending.id)).toMatchObject({
      status: "PENDING",
      state: "partial",
      allocation_minor: 2000,
    });
    expect(
      await db.getFirstAsync(
        "SELECT checkpoint FROM bank_sync_state WHERE account_id=?",
        pending.account_id!,
      ),
    ).toEqual(checkpoint);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
    await db.execAsync("DROP TRIGGER fail_inheritance");
    await syncTransactions(db, feed, settledOptions);
    expect(await listReviewTransactions(db)).toHaveLength(1);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2000);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(3650);
    sqlite.close();
  });

  it.each(["full", "none", "partial"] as const)(
    "repairs cached pairs offline with the pending %s choice taking precedence exactly once",
    async (state) => {
      const { db, sqlite, feed } = await fixture();
      feed.rows.a = [frescoPending()];
      await syncTransactions(db, feed, options);
      const pending = (await listReviewTransactions(db))[0];
      await setDecisions(
        db,
        [pending.id],
        state,
        state === "partial" ? 2000 : 0,
      );
      const postedId = "00000000-0000-4000-8000-000000000001";
      const suggestionId = "00000000-0000-4000-8000-000000000002";
      // Seed what an older app left behind: two independently reviewed records.
      await db.runAsync(
        `INSERT INTO bank_transactions(id,account_id,external_id,signed_minor,currency,occurred_on,description,merchant,status,raw_json,fingerprint,first_seen_at,last_seen_at)
        SELECT ?,account_id,'cached-posted',signed_minor,currency,occurred_on,description,merchant,'POSTED',raw_json,'cached',first_seen_at,last_seen_at
        FROM bank_transactions WHERE id=?`,
        postedId,
        pending.id,
      );
      await setDecisions(db, [postedId], state === "none" ? "full" : "none");
      await db.runAsync(
        "INSERT INTO bank_reconciliation_suggestions(id,kind,source_id,target_id,status,evidence) VALUES(?,'pending',?,?,'dismissed','Old manual flow')",
        suggestionId,
        pending.id,
        postedId,
      );
      expect(await listReviewTransactions(db)).toHaveLength(2);
      await recoverInterruptedImports(db);
      const amount = state === "full" ? 3650 : state === "partial" ? 2000 : 0;
      expect(await listReviewTransactions(db)).toHaveLength(1);
      expect(await getReviewTransaction(db, pending.id)).toBeNull();
      expect(await getReviewTransactionDetails(db, pending.id)).toMatchObject({
        id: postedId,
        status: "POSTED",
        state,
        allocation_minor: amount,
        needs_review: 0,
      });
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(
        amount,
      );
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(3650);
      expect(await listSuggestions(db, postedId)).toHaveLength(0);
      expect(
        await db.getFirstAsync(
          "SELECT status FROM bank_reconciliation_suggestions WHERE id=?",
          suggestionId,
        ),
      ).toEqual({ status: "resolved" });

      // A screen opened on the old pending ID must save subsequent edits on the settlement.
      const details = await getReviewTransactionDetails(db, pending.id);
      await setDecisions(db, [details!.id], "partial", 1234);
      await recoverInterruptedImports(db);
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(1234);
      const restored = testDatabase();
      await initializeDatabase(restored.db);
      await replaceFromBackup(restored.db, await buildBackup(db));
      await recoverInterruptedImports(restored.db);
      expect(await listReviewTransactions(restored.db)).toHaveLength(1);
      expect(
        (await discretionarySummary(restored.db, "2026-10")).spentMinor,
      ).toBe(1234);
      expect((await summarizeMonth(restored.db, "2026-10")).expenseMinor).toBe(
        3650,
      );
      restored.sqlite.close();
      sqlite.close();
    },
  );

  it("keeps an existing settled choice when the pending record only has a note", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      frescoPending(),
      { ...frescoPosted(), description: "Unidentified purchase" },
    ];
    await syncTransactions(db, feed, settledOptions);
    const rows = await listReviewTransactions(db);
    const pending = rows.find((row) => row.status === "PENDING")!;
    const posted = rows.find((row) => row.status === "POSTED")!;
    await annotateTransaction(db, pending.id, { note: "Pending note" });
    await setDecisions(db, [posted.id], "partial", 1500);
    feed.rows.a = [frescoPosted()];
    await syncTransactions(db, feed, settledOptions);
    expect(await listReviewTransactions(db)).toHaveLength(1);
    expect(await getReviewTransaction(db, posted.id)).toMatchObject({
      state: "partial",
      allocation_minor: 1500,
      note: "Pending note",
      needs_review: 0,
    });
    sqlite.close();
  });

  it("repairs pre-existing changed-ID pairs and previously imported cancellations during reconciliation", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [frescoPending()];
    await syncTransactions(db, feed, options);
    const pending = (await listReviewTransactions(db))[0];
    await setDecisions(db, [pending.id], "partial", 2000);
    // Recreate the cache produced by the old importer, without using the new publication path.
    await db.runAsync(
      `INSERT INTO bank_transactions(id,account_id,external_id,signed_minor,currency,occurred_on,description,merchant,status,raw_json,fingerprint,first_seen_at,last_seen_at)
      SELECT 'cached-posted',account_id,'cached-posted',signed_minor,currency,occurred_on,description,merchant,'POSTED',raw_json,'cached',first_seen_at,last_seen_at
      FROM bank_transactions WHERE id=?`,
      pending.id,
    );
    await reconcileTransactions(db);
    expect(await listReviewTransactions(db)).toHaveLength(1);
    expect(await getReviewTransaction(db, "cached-posted")).toMatchObject({
      state: "partial",
      allocation_minor: 2000,
      needs_review: 0,
    });
    await db.runAsync(
      "UPDATE bank_transactions SET status='UNKNOWN',raw_json=? WHERE id='cached-posted'",
      JSON.stringify({ status: "CANCELLED" }),
    );
    await reconcileTransactions(db);
    expect(await listReviewTransactions(db)).toHaveLength(0);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
    sqlite.close();
  });
});

describe("real SQLite import and accounting", () => {
  it("upgrades schema five without changing imported facts, decisions or existing financial totals", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("purchase", "-100")];
    await syncTransactions(db, feed, options);
    const row = (await listReviewTransactions(db))[0];
    await setDecisions(db, [row.id], "partial", 3500);
    await db.runAsync("UPDATE transaction_reviews SET rule_override=0");
    const before = await buildBackup(db);
    await db.execAsync(`DROP VIEW financial_transactions; DROP TABLE aggregate_exclusion_rules;
      DROP TABLE discretionary_rules; ALTER TABLE transaction_reviews DROP COLUMN rule_override;
      ${BANKING_RECONCILIATION_MIGRATION.slice(BANKING_RECONCILIATION_MIGRATION.indexOf("CREATE VIEW financial_transactions AS"))}
      DELETE FROM schema_migrations WHERE version>=6; PRAGMA user_version=5;`);
    await migrateDatabase(db);
    expect(await db.getFirstAsync("PRAGMA user_version")).toEqual({
      user_version: 9,
    });
    expect((await buildBackup(db)).data).toEqual(before.data);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(3500);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(10000);
    sqlite.close();
  });
  it.each(["full", "none", "partial"] as const)(
    "counts a pending %s choice in discretionary totals and replaces it on same-ID settlement",
    async (state) => {
      const { db, sqlite, feed } = await fixture();
      feed.rows.a = [record("pending", "-100", "a", { status: "PENDING" })];
      await syncTransactions(db, feed, options);
      const row = (await listReviewTransactions(db, { state: "review" }))[0];
      await setDecisions(db, [row.id], state, state === "partial" ? 3500 : 0);
      const reviewVersion = await db.getFirstAsync(
        "SELECT updated_at FROM transaction_reviews WHERE source_id=?",
        row.id,
      );
      await syncTransactions(db, feed, options);
      expect(
        await db.getFirstAsync(
          "SELECT updated_at FROM transaction_reviews WHERE source_id=?",
          row.id,
        ),
      ).toEqual(reviewVersion);
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(
        state === "full" ? 10000 : state === "partial" ? 3500 : 0,
      );
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
      if (state === "partial") {
        const restored = testDatabase();
        await initializeDatabase(restored.db);
        await replaceFromBackup(restored.db, await buildBackup(db));
        expect(await getReviewTransaction(restored.db, row.id)).toMatchObject({
          state: "partial",
          status: "PENDING",
          allocation_minor: 3500,
        });
        expect(
          (await discretionarySummary(restored.db, "2026-10")).spentMinor,
        ).toBe(3500);
        restored.sqlite.close();
      }
      feed.rows.a = [
        record("pending", "-120", "a", {
          status: "PENDING",
          transactionDate: "2026-10-04",
        }),
      ];
      await syncTransactions(db, feed, options);
      expect((await getReviewTransaction(db, row.id))?.needs_review).toBe(0);
      feed.rows.a = [
        record("pending", "-130", "a", { transactionDate: "2026-10-05" }),
      ];
      await syncTransactions(db, feed, options);
      const settled = await getReviewTransaction(db, row.id);
      expect(settled).toMatchObject({
        state,
        needs_review: 0,
        status: "POSTED",
        allocation_minor:
          state === "full" ? 13000 : state === "partial" ? 3500 : 0,
      });
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(
        state === "full" ? 13000 : state === "partial" ? 3500 : 0,
      );
      await setDecisions(db, [row.id], "none", 0, true);
      expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
      sqlite.close();
    },
  );
  it("withholds a pending split that exceeds the final charge and a changed currency", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("split", "-100", "a", { status: "PENDING" }),
      record("currency", "-100", "a", { status: "PENDING" }),
    ];
    await syncTransactions(db, feed, options);
    const rows = await listReviewTransactions(db);
    const split = rows.find((row) => row.description === "split")!,
      currency = rows.find((row) => row.description === "currency")!;
    await setDecisions(db, [split.id], "partial", 8000);
    await setDecisions(db, [currency.id], "full");
    feed.rows.a = [
      record("split", "-50"),
      record("currency", "-100", "a", { currency: "USD" }),
    ];
    await syncTransactions(db, feed, options);
    expect((await getReviewTransaction(db, split.id))?.needs_review).toBe(1);
    expect((await getReviewTransaction(db, currency.id))?.needs_review).toBe(1);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    await setDecisions(db, [split.id], "partial", 3000, true);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(3000);
    sqlite.close();
  });
  it("keeps fixed pending splits through an equal intermediate amount and normalizes an equal settled total", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("pending", "-100", "a", { status: "PENDING" }),
      record("equal", "-100", "a", { status: "PENDING" }),
    ];
    await syncTransactions(db, feed, options);
    const rows = await listReviewTransactions(db),
      pending = rows.find((row) => row.description === "pending")!,
      equal = rows.find((row) => row.description === "equal")!;
    await setDecisions(db, [pending.id], "partial", 3500);
    await setDecisions(db, [equal.id], "partial", 3500);
    feed.rows.a = [
      record("pending", "-35", "a", { status: "PENDING" }),
      record("equal", "-35"),
    ];
    await syncTransactions(db, feed, options);
    expect(await getReviewTransaction(db, pending.id)).toMatchObject({
      state: "partial",
      needs_review: 0,
      allocation_minor: 3500,
    });
    expect(await getReviewTransaction(db, equal.id)).toMatchObject({
      state: "full",
      needs_review: 0,
      allocation_minor: 3500,
    });
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(7000);
    feed.rows.a[0] = record("pending", "-50");
    await syncTransactions(db, feed, options);
    expect(await getReviewTransaction(db, pending.id)).toMatchObject({
      state: "partial",
      needs_review: 0,
      allocation_minor: 3500,
    });
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(7000);
    sqlite.close();
  });
  it("carries saved decisions automatically across changed IDs and leaves later settled edits intact", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("pending", "-100", "a", {
        status: "PENDING",
        description: "Same purchase",
      }),
    ];
    await syncTransactions(db, feed, options);
    const pending = (await listReviewTransactions(db))[0];
    await setDecisions(db, [pending.id], "partial", 3500);
    feed.rows.a.push(
      record("new-id", "-100", "a", { description: "Same purchase" }),
    );
    await syncTransactions(db, feed, options);
    const posted = (await listReviewTransactions(db)).find(
      (row) => row.status === "POSTED",
    )!;
    expect(await getReviewTransaction(db, posted.id)).toMatchObject({
      state: "partial",
      allocation_minor: 3500,
      needs_review: 0,
    });
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(3500);
    await setDecisions(db, [posted.id], "none");
    await syncTransactions(db, feed, options);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    expect(await getReviewTransaction(db, pending.id)).toBeNull();
    sqlite.close();
  });
  it("applies literal direction-specific aggregate rules retroactively while retaining reviews and discretionary totals", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("broker", "-500", "a", {
        description: "Transfer to Example Broker",
        merchantName: "Investment funding",
      }),
      record("credit", "200", "a", {
        description: "Transfer to Example Broker",
      }),
      record("bill", "-50"),
    ];
    await syncTransactions(db, feed, options);
    const broker = (await listReviewTransactions(db)).find(
      (row) => row.signed_minor === -50000,
    )!;
    await setDecisions(db, [broker.id], "partial", 1000);
    const rule = await saveAggregateRule(
      db,
      " transfer to example broker ",
      "expense",
    );
    expect(
      await previewAggregateRule(db, "TRANSFER TO EXAMPLE BROKER", "expense"),
    ).toMatchObject({ count: 1, amountMinor: 50000 });
    expect(await summarizeMonth(db, "2026-10")).toMatchObject({
      expenseMinor: 5000,
      incomeMinor: 20000,
    });
    expect(
      (await getExpenditureInsights(db, "2026-10", 3, "2026-10-05")).selected
        .expenseMinor,
    ).toBe(5000);
    expect(
      (await getReviewTransaction(db, broker.id))?.aggregate_exclusion,
    ).toBe("transfer to example broker");
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(1000);
    const incomeRule = await saveAggregateRule(db, "Example Broker", "income");
    expect((await summarizeMonth(db, "2026-10")).incomeMinor).toBe(0);
    await setAggregateRuleEnabled(db, rule, false);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(55000);
    await setAggregateRuleEnabled(db, rule, true);
    await saveAggregateRule(db, "bill", "expense", rule);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(50000);
    await expect(saveAggregateRule(db, "BILL", "expense")).rejects.toThrow(
      "already exists",
    );
    await expect(saveAggregateRule(db, "   ", "expense")).rejects.toThrow();
    expect((await previewAggregateRule(db, "%_", "expense")).count).toBe(0);
    feed.rows.a.push(record("future", "-300", "a", { description: "bill" }));
    await syncTransactions(db, feed, options);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(50000);
    // A credit marked as a refund is an expenditure reversal, not ordinary income.
    feed.rows.a[3] = record("future", "-300", "a", { description: "rent" });
    feed.rows.a.push(
      record("literal", "-10", "a", { description: "Contains literal %_" }),
    );
    await syncTransactions(db, feed, options);
    expect((await previewAggregateRule(db, "%_", "expense")).count).toBe(1);
    await saveAggregateRule(db, "%_", "expense");
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(80000);
    const credit = (await listReviewTransactions(db)).find(
      (row) => row.signed_minor! > 0,
    )!;
    await markRefund(db, credit.id, null);
    expect(
      (await getReviewTransaction(db, credit.id))?.aggregate_exclusion,
    ).toBeNull();
    const backup = await buildBackup(db),
      target = testDatabase();
    expect(backup.schemaVersion).toBe(6);
    await initializeDatabase(target.db);
    await replaceFromBackup(target.db, backup);
    expect(await listAggregateRules(target.db)).toEqual(
      await listAggregateRules(db),
    );
    expect(await summarizeMonth(target.db, "2026-10")).toEqual(
      await summarizeMonth(db, "2026-10"),
    );
    const legacy = JSON.parse(JSON.stringify(backup));
    legacy.schemaVersion = 4;
    delete legacy.data.aggregate_exclusion_rules;
    await replaceFromBackup(target.db, legacy);
    expect(await listAggregateRules(target.db)).toEqual([]);
    await setAggregateRuleEnabled(db, incomeRule, false);
    sqlite.close();
    target.sqlite.close();
  });
  it("builds discretionary-only monthly trends with partials, cross-month refunds and empty months", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("full", "-100", "a", { transactionDate: "2025-12-05" }),
      record("partial", "-80", "a", { transactionDate: "2026-02-01" }),
      record("refund", "50", "a", { transactionDate: "2026-02-02" }),
      record("unreviewed", "-500", "a", { transactionDate: "2026-02-03" }),
      record("none", "-90", "a", { transactionDate: "2026-02-03" }),
      record("transfer", "-1000", "a", { transactionDate: "2026-02-03" }),
      record("salary", "2000", "a", { transactionDate: "2026-02-03" }),
      record("pending", "-20", "a", {
        transactionDate: "2026-02-03",
        status: "PENDING",
      }),
      record("invalid", "-30", "a", {
        transactionDate: "2026-02-03",
        currency: null,
      }),
    ];
    await syncTransactions(db, feed, { ...options, days: 365 });
    const rows = await listReviewTransactions(db);
    const id = (name: string) =>
      rows.find((row) => row.description === name)!.id;
    await setDecisions(db, [id("full")], "full");
    await setDecisions(db, [id("partial")], "partial", 3000);
    await setDecisions(db, [id("none")], "none");
    await markTransfer(db, id("transfer"), true);
    await markRefund(db, id("refund"), id("full"));
    const trend = await discretionaryTrends(db, "2026-02", 3);
    expect(trend.points).toEqual([
      { month: "2025-12", spentMinor: 10000 },
      { month: "2026-01", spentMinor: 0 },
      { month: "2026-02", spentMinor: -2000 },
    ]);
    expect(trend.selectedMinor).toBe(-2000);
    expect(trend.averageMinor).toBe(2667);
    expect(trend.unreviewedCount).toBe(2);
    expect(trend.attentionCount).toBe(1);
    for (const point of trend.points)
      expect(point.spentMinor).toBe(
        (await discretionarySummary(db, point.month)).spentMinor,
      );
    expect((await discretionaryTrends(db, "2026-02", 12)).points).toHaveLength(
      12,
    );
    sqlite.close();
  });
  it("updates discretionary trends after account scope, manual preferences and review changes", async () => {
    const { db, sqlite, feed, accounts } = await fixture();
    feed.rows.a = [record("bank", "-100")];
    await syncTransactions(db, feed, options);
    const bank = (await listReviewTransactions(db))[0];
    await setDecisions(db, [bank.id], "partial", 3500);
    const manual = await createTransaction(db, {
      kind: "expense",
      amountMinor: 10000,
      categoryId: "11111111-1111-4111-8111-111111111105",
      occurredAt: "2026-10-05T12:00:00Z",
      occurredOn: "2026-10-05",
    });
    await setDecisions(db, [manual.id], "partial", 2000);
    expect((await discretionaryTrends(db, "2026-10", 6)).selectedMinor).toBe(
      5500,
    );
    await includeManualEntries(db, false);
    expect((await discretionaryTrends(db, "2026-10", 6)).selectedMinor).toBe(
      3500,
    );
    await setAccountSelected(db, accounts[0].id, false);
    expect((await discretionaryTrends(db, "2026-10", 6)).selectedMinor).toBe(0);
    await setAccountSelected(db, accounts[0].id, true);
    await setDecisions(db, [bank.id], "full", 0, true);
    expect((await discretionaryTrends(db, "2026-10", 6)).selectedMinor).toBe(
      10000,
    );
    await includeManualEntries(db, true);
    await setDecisions(db, [bank.id], "unreviewed", 0, true);
    await linkManualDuplicate(db, manual.id, bank.id);
    const trend = await discretionaryTrends(db, "2026-10", 6);
    expect(trend.selectedMinor).toBe(
      (await discretionarySummary(db, "2026-10")).spentMinor,
    );
    expect(trend.selectedMinor).toBe(2000);
    sqlite.close();
  });
  it("includes every page, fetches selected accounts only and preserves decisions on repeat imports", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = Array.from({ length: 1001 }, (_, i) =>
      record(`purchase-${i}`, "-1.00"),
    );
    const first = await syncTransactions(db, feed, options);
    expect(first[0].added).toBe(1001);
    expect(first[0].pages).toBe(2);
    expect(feed.calls.some((call) => call.includes("/c/transactions"))).toBe(
      false,
    );
    const row = (await listReviewTransactions(db, { limit: 1 }))[0];
    await setDecisions(db, [row.id], "partial", 25);
    const repeat = await syncTransactions(db, feed, options);
    expect(repeat[0].added).toBe(0);
    expect(repeat[0].unchanged).toBe(1001);
    expect((await getReviewTransaction(db, row.id))?.allocation_minor).toBe(25);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(100100);
    sqlite.close();
  });
  it("keeps discretionary, cashflow, transfers and refunds consistent, with undo and account scope", async () => {
    const { db, sqlite, feed, accounts } = await fixture();
    feed.rows.a = [
      record("Salary", "5000"),
      record("Purchase", "-120"),
      record("Bill", "-80"),
      record("Transfer out", "-500"),
      record("Rent transfer", "-90"),
      record("Refund", "40"),
    ];
    feed.rows.b = [record("Transfer in", "500", "b")];
    await syncTransactions(db, feed, options);
    const rows = await listReviewTransactions(db),
      by = (name: string) => rows.find((r) => r.description === name)!;
    await markTransfer(db, by("Transfer out").id, true, by("Transfer in").id);
    await setDecisions(db, [by("Purchase").id], "partial", 3500);
    await saveDiscretionaryBudget(db, "2026-10", 100000, "default");
    await markRefund(db, by("Refund").id, by("Purchase").id);
    const summary = await summarizeMonth(db, "2026-10");
    expect(summary.incomeMinor).toBe(500000);
    expect(summary.expenseMinor).toBe(25000); // 120+80+90-40
    const discretionary = await discretionarySummary(db, "2026-10");
    expect(discretionary.spentMinor).toBe(2333);
    expect(discretionary.budgetMinor).toBe(100000);
    const undo = await setDecisions(db, [by("Bill").id], "full");
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(10333);
    await undoDecisions(db, undo);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(2333);
    await expect(
      setDecisions(db, [by("Purchase").id], "partial", 12001),
    ).rejects.toThrow();
    await expect(setDecisions(db, [by("Salary").id], "full")).rejects.toThrow();
    await setAccountSelected(db, accounts[0].id, false);
    expect((await summarizeMonth(db, "2026-10")).incomeMinor).toBe(0);
    await setAccountSelected(db, accounts[0].id, true);
    expect((await getReviewTransaction(db, by("Purchase").id))?.state).toBe(
      "partial",
    );
    sqlite.close();
  });
  it("does not publish failed pages or advance their checkpoint; retries safely", async () => {
    const { db, sqlite, feed, accounts } = await fixture();
    feed.rows.a = Array.from({ length: 1001 }, (_, i) =>
      record(String(i), "-1"),
    );
    feed.failOffset = 1000;
    const failed = await syncTransactions(db, feed, options);
    expect(failed[0].status).toBe("failed");
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
    expect(
      await db.getFirstAsync(
        "SELECT checkpoint FROM bank_sync_state WHERE account_id=?",
        accounts[0].id,
      ),
    ).toEqual({ checkpoint: null });
    expect(
      await db.getFirstAsync("SELECT COUNT(*) AS n FROM bank_import_staging"),
    ).toEqual({ n: 0 });
    feed.failOffset = null;
    expect((await syncTransactions(db, feed, options))[0].added).toBe(1001);
    sqlite.close();
  });
  it("rejects unexpected/repeating pagination and cancellation without publishing", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [record("x", "-1")];
    feed.nextOverride =
      "https://evil.example/v1/banking/accounts/a/transactions";
    expect((await syncTransactions(db, feed, options))[0].status).toBe(
      "failed",
    );
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
    feed.nextOverride = null;
    const controller = new AbortController();
    const result = await syncTransactions(db, feed, {
      ...options,
      signal: controller.signal,
      progress: () => controller.abort(),
    });
    expect(result[0].status).toBe("cancelled");
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
    sqlite.close();
  });
  it("retains empty first-import history and withholds invalid source-update allocations", async () => {
    const { db, sqlite, feed, accounts } = await fixture();
    await syncTransactions(db, feed, { ...options, days: 365 });
    expect(
      await db.getFirstAsync(
        "SELECT outstanding_from FROM bank_sync_state WHERE account_id=?",
        accounts[0].id,
      ),
    ).toEqual({ outstanding_from: "2025-10-06" });
    feed.rows.a = [record("late", "-120")];
    feed.calls = [];
    await syncTransactions(db, feed, { ...options, mode: "incremental" });
    expect(feed.calls[0]).toContain("oldestDate=2025-10-06");
    const row = (await listReviewTransactions(db))[0];
    await setDecisions(db, [row.id], "partial", 3500);
    feed.rows.a = [record("late", "-20")];
    await syncTransactions(db, feed, options);
    expect((await getReviewTransaction(db, row.id))?.allocation_minor).toBe(
      3500,
    );
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(0);
    expect((await getReviewTransaction(db, row.id))?.needs_review).toBe(1);
    sqlite.close();
  });
  it("keeps pending/invalid records inspectable, deduplicates explicitly linked manual entries and restores v3", async () => {
    const { db, sqlite, feed } = await fixture();
    feed.rows.a = [
      record("purchase", "-120"),
      record("pending", "-20", "a", { status: "PENDING" }),
      record("invalid", "-30", "a", { currency: null }),
    ];
    await syncTransactions(db, feed, options);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(12000);
    expect(
      (await listReviewTransactions(db, { state: "pending" })).length,
    ).toBe(1);
    expect(
      (await listReviewTransactions(db, { state: "attention" })).length,
    ).toBe(1);
    const manual = await createTransaction(db, {
      kind: "expense",
      amountMinor: 12000,
      categoryId: "11111111-1111-4111-8111-111111111105",
      occurredAt: "2026-10-05T12:00:00Z",
      occurredOn: "2026-10-05",
      note: "Manual note",
    });
    await setDecisions(db, [manual.id], "partial", 3500);
    const bank = (await listReviewTransactions(db)).find(
      (row) => row.description === "purchase",
    )!;
    await linkManualDuplicate(db, manual.id, bank.id);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(12000);
    expect((await discretionarySummary(db, "2026-10")).spentMinor).toBe(3500);
    const backup = await buildBackup(db),
      target = testDatabase();
    await initializeDatabase(target.db);
    await replaceFromBackup(target.db, backup);
    expect((await buildBackup(target.db)).data).toEqual(backup.data);
    expect((await discretionarySummary(target.db, "2026-10")).spentMinor).toBe(
      3500,
    );
    expect(JSON.stringify(backup)).not.toContain("privatePem");
    sqlite.close();
    target.sqlite.close();
  });
  it("upgrades actual schema2 while preserving existing manual amounts and budgets", async () => {
    const { db, sqlite } = testDatabase();
    await initializeDatabase(db);
    await createAppProfile(db, "AUD", "en-AU");
    await createTransaction(db, {
      kind: "expense",
      amountMinor: 2000,
      categoryId: "11111111-1111-4111-8111-111111111105",
      occurredAt: "2026-10-05T12:00:00Z",
      occurredOn: "2026-10-05",
    });
    const manual = await db.getAllAsync("SELECT * FROM transactions");
    removeBankingSchema(sqlite);
    sqlite.exec("PRAGMA user_version=2;");
    await migrateDatabase(db);
    expect(await db.getAllAsync("SELECT * FROM transactions")).toEqual(manual);
    expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(2000);
    sqlite.close();
  });
  it("keeps historical default budgets stable and supports clearing a month override", async () => {
    const { db, sqlite } = await fixture();
    await saveDiscretionaryBudget(db, "2026-09", 100000, "default");
    await saveDiscretionaryBudget(db, "2026-11", 150000, "default");
    await saveDiscretionaryBudget(db, "2026-10", 80000, "override");
    expect((await discretionarySummary(db, "2026-09")).budgetMinor).toBe(
      100000,
    );
    expect((await discretionarySummary(db, "2026-10")).budgetMinor).toBe(80000);
    expect((await discretionarySummary(db, "2026-11")).budgetMinor).toBe(
      150000,
    );
    await saveDiscretionaryBudget(db, "2026-10", null, "override");
    expect((await discretionarySummary(db, "2026-10")).budgetMinor).toBeNull();
    sqlite.close();
  });
});
