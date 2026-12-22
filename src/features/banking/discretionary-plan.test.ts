import {
  calculateDiscretionaryPlan,
  type DiscretionaryPlanInput,
} from "./discretionary-plan";

const input: DiscretionaryPlanInput = {
  month: "2026-06",
  today: "2026-06-11",
  budgetMinor: 90000,
  spentMinor: 42000,
  spentBeforeTodayMinor: 42000,
  spentTodayMinor: 0,
};

describe("discretionary daily planning", () => {
  it("accrues the full current day's allowance and carries underspending", () => {
    expect(
      calculateDiscretionaryPlan({
        ...input,
        spentMinor: 20000,
        spentBeforeTodayMinor: 20000,
      }),
    ).toMatchObject({
      dailyAllowanceMinor: 3000,
      accruedMinor: 33000,
      paceBalanceMinor: 13000,
      openingBalanceMinor: 10000,
      dailyGoalMinor: 3000,
      leftTodayMinor: 3000,
      daysRemaining: 20,
      catchUp: false,
      floorLimited: false,
    });
  });

  it("catches up over all remaining days, including today, without shifting today's goal", () => {
    const opening = calculateDiscretionaryPlan(input)!;
    const afterPurchase = calculateDiscretionaryPlan({
      ...input,
      spentMinor: 42800,
      spentTodayMinor: 800,
    })!;
    expect(opening).toMatchObject({
      openingBalanceMinor: -12000,
      dailyGoalMinor: 2400,
      minimumGoalMinor: 1000,
      catchUp: true,
    });
    expect(afterPurchase).toMatchObject({
      dailyGoalMinor: 2400,
      leftTodayMinor: 1600,
      paceBalanceMinor: -9800,
    });
    expect(
      calculateDiscretionaryPlan({
        ...input,
        spentMinor: 45000,
        spentTodayMinor: 3000,
      }),
    ).toMatchObject({ dailyGoalMinor: 2400, leftTodayMinor: -600 });
  });

  it("retains the opening goal even if today's allocation restores a positive pace balance", () => {
    expect(
      calculateDiscretionaryPlan({
        ...input,
        spentMinor: 31000,
        spentBeforeTodayMinor: 31000,
      }),
    ).toMatchObject({
      paceBalanceMinor: 2000,
      openingBalanceMinor: -1000,
      dailyGoalMinor: 2950,
      catchUp: true,
    });
  });

  it("applies the one-third floor and discloses the unrecoverable amount", () => {
    expect(
      calculateDiscretionaryPlan({
        ...input,
        spentMinor: 84000,
        spentBeforeTodayMinor: 84000,
      }),
    ).toMatchObject({
      dailyGoalMinor: 1000,
      floorLimited: true,
      projectedOverspendMinor: 14000,
    });
    expect(
      calculateDiscretionaryPlan({
        ...input,
        spentMinor: 104000,
        spentBeforeTodayMinor: 100000,
        spentTodayMinor: 4000,
      }),
    ).toMatchObject({
      dailyGoalMinor: 1000,
      leftTodayMinor: -3000,
      projectedOverspendMinor: 33000,
    });
  });

  it("handles the first and final day, including exhausted budgets", () => {
    expect(
      calculateDiscretionaryPlan({
        ...input,
        today: "2026-06-01",
        spentMinor: 3500,
        spentBeforeTodayMinor: 0,
        spentTodayMinor: 3500,
      }),
    ).toMatchObject({
      daysRemaining: 30,
      dailyGoalMinor: 3000,
      paceBalanceMinor: -500,
      catchUp: false,
    });
    expect(
      calculateDiscretionaryPlan({
        ...input,
        today: "2026-06-30",
        spentMinor: 91000,
        spentBeforeTodayMinor: 91000,
      }),
    ).toMatchObject({
      daysRemaining: 1,
      dailyGoalMinor: 1000,
      floorLimited: true,
      projectedOverspendMinor: 2000,
    });
  });

  it("does not inflate the goal after refunds or underspending", () => {
    expect(
      calculateDiscretionaryPlan({
        ...input,
        spentMinor: -2000,
        spentBeforeTodayMinor: -1000,
        spentTodayMinor: -1000,
      }),
    ).toMatchObject({
      dailyGoalMinor: 3000,
      leftTodayMinor: 4000,
      paceBalanceMinor: 35000,
    });
  });

  it("uses the actual month length, rounds spendable targets down and preserves accrual cents", () => {
    expect(
      calculateDiscretionaryPlan({
        ...input,
        month: "2028-02",
        today: "2028-02-29",
        budgetMinor: 10000,
        spentMinor: 0,
        spentBeforeTodayMinor: 0,
      }),
    ).toMatchObject({
      daysInMonth: 29,
      dailyAllowanceMinor: 344,
      minimumGoalMinor: 115,
      accruedMinor: 10000,
      daysRemaining: 1,
    });
    expect(
      calculateDiscretionaryPlan({
        ...input,
        budgetMinor: 1,
        spentMinor: 1,
        spentBeforeTodayMinor: 1,
      }),
    ).toMatchObject({ dailyGoalMinor: 0, minimumGoalMinor: 0 });
  });

  it("shows a final balance for past months and no active daily target for future months", () => {
    expect(
      calculateDiscretionaryPlan({ ...input, today: "2026-07-01" }),
    ).toMatchObject({
      period: "past",
      paceBalanceMinor: 48000,
      dailyGoalMinor: null,
      daysRemaining: null,
    });
    expect(
      calculateDiscretionaryPlan({ ...input, today: "2026-05-31" }),
    ).toMatchObject({
      period: "future",
      paceBalanceMinor: null,
      dailyGoalMinor: null,
      accruedMinor: 0,
    });
    expect(
      calculateDiscretionaryPlan({
        ...input,
        month: "2026-07",
        today: "2026-07-01",
        spentMinor: 0,
        spentBeforeTodayMinor: 0,
      }),
    ).toMatchObject({
      openingBalanceMinor: 0,
      catchUp: false,
    });
  });

  it("does not calculate without a positive budget and rejects invalid dates", () => {
    expect(
      calculateDiscretionaryPlan({ ...input, budgetMinor: null }),
    ).toBeNull();
    expect(calculateDiscretionaryPlan({ ...input, budgetMinor: 0 })).toBeNull();
    expect(() =>
      calculateDiscretionaryPlan({ ...input, today: "2026-02-30" }),
    ).toThrow();
  });
});
