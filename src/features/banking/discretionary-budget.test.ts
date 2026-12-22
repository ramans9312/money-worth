import { testDatabase } from "@/db/test-database";
import { initializeDatabase } from "@/db/database";
import { createAppProfile } from "@/features/settings/repository";
import {
  createTransaction,
  summarizeMonth,
} from "@/features/expenditure/repository";
import { refreshAccounts, syncTransactions, type FeedClient } from "./importer";
import type { SourceRecord } from "./normalise";
import {
  discretionarySummary,
  includeManualEntries,
  markRefund,
  saveDiscretionaryBudget,
  setDecisions,
  listAccounts,
  listReviewTransactions,
  setAccountSelected,
} from "./repository";
import {
  discretionaryWidgetModel,
  getDiscretionaryWidgetData,
} from "./widget-data";

jest.mock("expo-crypto", () => ({
  randomUUID: () => require("node:crypto").randomUUID(),
}));

async function fixture() {
  const holder = testDatabase();
  await initializeDatabase(holder.db);
  await createAppProfile(holder.db, "AUD", "en-AU");
  return holder;
}

describe("daily discretionary summary and widget data", () => {
  it("includes pending full and split choices in today's widget and monthly budget, and removes cancelled spending", async () => {
    const { db, sqlite } = await fixture();
    try {
      const pending = (id: string, amount: string, date = "2026-10-09") => ({
        transactionId: id,
        accountId: "a",
        description: id,
        amount,
        currency: "AUD",
        status: "PENDING",
        transactionDate: date,
      });
      let records: SourceRecord[] = [
        pending("Full purchase", "-20"),
        pending("Split purchase", "-36.50"),
        pending("Not discretionary", "-30"),
        pending("Unreviewed", "-40"),
        pending("Income", "100"),
      ];
      const feed: FeedClient = {
        resource: "https://api.openfeed.example",
        grants: async () => ["fixture"],
        get: async (path) => ({
          data: path.includes("/transactions")
            ? records
            : [
                {
                  accountId: "a",
                  displayName: "Test account",
                  currency: "AUD",
                },
              ],
          next: null,
        }),
      };
      await refreshAccounts(db, feed);
      const account = (await listAccounts(db))[0];
      await setAccountSelected(db, account.id, true);
      const now = new Date("2026-10-09T03:00:00Z");
      const sync = () =>
        syncTransactions(db, feed, { mode: "range", days: 30, now });
      await sync();
      const rows = await listReviewTransactions(db);
      const full = rows.find((r) => r.description === "Full purchase")!;
      const split = rows.find((r) => r.description === "Split purchase")!;
      await setDecisions(db, [full.id], "full");
      await setDecisions(db, [split.id], "partial", 500);
      await setDecisions(
        db,
        [rows.find((r) => r.description === "Not discretionary")!.id],
        "none",
      );
      await saveDiscretionaryBudget(db, "2026-10", 31000, "default");
      const summary = await discretionarySummary(db, "2026-10", "2026-10-09");
      expect(summary).toMatchObject({
        spentMinor: 2500,
        unreviewedCount: 1,
        daily: {
          spentTodayMinor: 2500,
          leftTodayMinor: -1500,
          dailyGoalMinor: 1000,
        },
      });
      expect(
        discretionaryWidgetModel((await getDiscretionaryWidgetData(db, now))!),
      ).toMatchObject({
        monthly: "$25.00 / $310.00",
        today: "$25.00 / $10.00",
        leftToday: "$15.00",
        todayOver: true,
      });
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(0);
      // Changing a saved split updates both totals immediately.
      await setDecisions(db, [split.id], "partial", 1000, true);
      expect(
        (await discretionarySummary(db, "2026-10", "2026-10-09")).daily
          ?.spentTodayMinor,
      ).toBe(3000);
      await setAccountSelected(db, account.id, false);
      expect(
        (await discretionarySummary(db, "2026-10", "2026-10-09")).spentMinor,
      ).toBe(0);
      await setAccountSelected(db, account.id, true);
      // Cancellation removes the counted authorisation; a matched posted replacement
      // of the other purchase preserves its saved split and is counted exactly once.
      records = records.map((r) =>
        r.transactionId === "Full purchase" ? { ...r, status: "CANCELLED" } : r,
      );
      records.push({
        ...pending("Split purchase", "-36.50"),
        transactionId: "settled-split",
        status: "POSTED",
      });
      await sync();
      await sync();
      expect(
        await discretionarySummary(db, "2026-10", "2026-10-09"),
      ).toMatchObject({
        spentMinor: 1000,
        daily: { spentTodayMinor: 1000, leftTodayMinor: 0 },
      });
      expect(
        (await listReviewTransactions(db)).filter(
          (r) => r.description === "Split purchase",
        ),
      ).toHaveLength(1);
      expect((await summarizeMonth(db, "2026-10")).expenseMinor).toBe(3650);
    } finally {
      sqlite.close();
    }
  });

  it("shares allocations, refunds and review eligibility with the monthly total", async () => {
    const { db, sqlite } = await fixture();
    try {
      const add = (
        amountMinor: number,
        occurredOn: string,
        kind: "income" | "expense" = "expense",
      ) =>
        createTransaction(db, {
          kind,
          amountMinor,
          occurredOn,
          occurredAt: `${occurredOn}T02:00:00Z`,
          categoryId:
            kind === "expense"
              ? "11111111-1111-4111-8111-111111111105"
              : "11111111-1111-4111-8111-111111111101",
        });
      const previous = await add(42000, "2026-06-10");
      const today = await add(800, "2026-06-11");
      const split = await add(10000, "2026-06-11");
      const refund = await add(1000, "2026-06-11", "income");
      await add(50000, "2026-06-11"); // Remains unreviewed.
      const future = await add(8000, "2026-06-20");
      await setDecisions(db, [previous.id, today.id, future.id], "full");
      await setDecisions(db, [split.id], "partial", 2000);
      await markRefund(db, refund.id, previous.id);
      await saveDiscretionaryBudget(db, "2026-06", 90000, "default");

      const summary = await discretionarySummary(db, "2026-06", "2026-06-11");
      expect(summary).toMatchObject({
        spentMinor: 51800,
        unreviewedCount: 1,
        daily: {
          dailyGoalMinor: 2400,
          spentTodayMinor: 1800,
          leftTodayMinor: 600,
          paceBalanceMinor: -10800,
        },
      });
      const data = (await getDiscretionaryWidgetData(
        db,
        new Date("2026-06-11T03:00:00Z"),
      ))!;
      expect(data.summary).toEqual(summary);
      expect(discretionaryWidgetModel(data)).toMatchObject({
        dailyGoal: "$24.00",
        leftToday: "$6.00",
        monthly: "$518.00 / $900.00",
        reviewNotice: "1 to review",
      });

      expect(
        (await discretionarySummary(db, "2026-06", "2026-06-12")).daily,
      ).toMatchObject({ dailyGoalMinor: 2431, spentTodayMinor: 0 });
      await includeManualEntries(db, false);
      expect(
        (await discretionarySummary(db, "2026-06", "2026-06-11")).daily,
      ).toMatchObject({ dailyGoalMinor: 3000, paceBalanceMinor: 33000 });
    } finally {
      sqlite.close();
    }
  });

  it("always loads Sydney's current month and resets carry-over with the scheduled budget", async () => {
    const { db, sqlite } = await fixture();
    try {
      await saveDiscretionaryBudget(db, "2026-06", 90000, "default");
      await saveDiscretionaryBudget(db, "2026-07", 62000, "override");
      const data = (await getDiscretionaryWidgetData(
        db,
        new Date("2026-06-30T14:05:00Z"),
      ))!;
      expect(data).toMatchObject({
        month: "2026-07",
        today: "2026-07-01",
        summary: {
          budgetMinor: 62000,
          spentMinor: 0,
          daily: {
            dailyGoalMinor: 2000,
            openingBalanceMinor: 0,
            paceBalanceMinor: 2000,
            catchUp: false,
          },
        },
      });
      await saveDiscretionaryBudget(db, "2026-07", null, "override");
      const cleared = (await getDiscretionaryWidgetData(
        db,
        new Date("2026-06-30T14:05:00Z"),
      ))!;
      expect(discretionaryWidgetModel(cleared)).toMatchObject({
        dailyGoal: "Set budget",
        allowance: "No monthly budget",
        progress: 0,
      });
    } finally {
      sqlite.close();
    }
  });

  it("handles onboarding with no profile", async () => {
    const { db, sqlite } = testDatabase();
    try {
      await initializeDatabase(db);
      expect(await getDiscretionaryWidgetData(db)).toBeNull();
    } finally {
      sqlite.close();
    }
  });
});
