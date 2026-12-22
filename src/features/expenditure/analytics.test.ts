import type { ExpenditureBudget } from "@/shared/models";

import {
  buildDailySpendPoints,
  buildAverageDailySpendPoints,
  calculateBudgetProgress,
  changePercent,
  comparisonCutoffs,
  fillMonthlyTrends,
  toPeriodSummary,
} from "./analytics";

describe("expenditure analytics", () => {
  it("compares an in-progress month through the same available day", () => {
    expect(comparisonCutoffs("2026-03", "2026-03-31")).toEqual({
      comparisonMonth: "2026-02",
      selectedThroughDay: 31,
      comparisonThroughDay: 28,
      isCurrentMonth: true,
    });
    expect(comparisonCutoffs("2026-02", "2026-07-21")).toEqual({
      comparisonMonth: "2026-01",
      selectedThroughDay: 28,
      comparisonThroughDay: 31,
      isCurrentMonth: false,
    });
  });

  it("fills missing months and leaves savings rate unavailable without income", () => {
    expect(
      fillMonthlyTrends("2026-03", 3, [
        { month: "2026-01", incomeMinor: 200_00, expenseMinor: 50_00 },
        { month: "2026-03", incomeMinor: 0, expenseMinor: 20_00 },
      ]),
    ).toEqual([
      {
        month: "2026-01",
        incomeMinor: 200_00,
        expenseMinor: 50_00,
        balanceMinor: 150_00,
        savingsRate: 0.75,
      },
      {
        month: "2026-02",
        incomeMinor: 0,
        expenseMinor: 0,
        balanceMinor: 0,
        savingsRate: null,
      },
      {
        month: "2026-03",
        incomeMinor: 0,
        expenseMinor: 20_00,
        balanceMinor: -20_00,
        savingsRate: null,
      },
    ]);
    expect(toPeriodSummary(0, 10_00).savingsRate).toBeNull();
  });

  it("builds cumulative daily comparisons and carries the shorter month", () => {
    expect(
      buildDailySpendPoints(
        new Map([
          [1, 10_00],
          [3, 5_00],
        ]),
        new Map([
          [1, 8_00],
          [2, 2_00],
        ]),
        3,
        2,
      ),
    ).toEqual([
      { day: 1, selectedMinor: 10_00, comparisonMinor: 8_00 },
      { day: 2, selectedMinor: 10_00, comparisonMinor: 10_00 },
      { day: 3, selectedMinor: 15_00, comparisonMinor: 10_00 },
    ]);
  });

  it("handles zero comparison values and budget overspend", () => {
    expect(changePercent(100, 0)).toBeNull();
    const budget: ExpenditureBudget = {
      id: "budget",
      month: "2026-07",
      scope: "overall",
      categoryId: null,
      categoryName: null,
      categoryColor: null,
      amountMinor: 100_00,
      createdAt: "2026-07-01T00:00:00Z",
      updatedAt: "2026-07-01T00:00:00Z",
      deletedAt: null,
      version: 1,
      modifiedByDeviceId: "device",
    };
    expect(calculateBudgetProgress(budget, 125_00)).toMatchObject({
      spentMinor: 125_00,
      remainingMinor: -25_00,
      progress: 1.25,
    });
  });

  it("averages cumulative spending at the same day, including zero months and refunds", () => {
    expect(
      buildAverageDailySpendPoints(
        new Map([[1, 900]]),
        [
          {
            month: "2026-09",
            daily: new Map([
              [1, 1000],
              [2, -100],
            ]),
          },
          { month: "2026-08", daily: new Map([[2, 600]]) },
          { month: "2026-07", daily: new Map() },
        ],
        2,
      ),
    ).toEqual([
      { day: 1, selectedMinor: 900, comparisonMinor: 333 },
      { day: 2, selectedMinor: 900, comparisonMinor: 500 },
    ]);
  });

  it.each([1, 3, 6, 12])(
    "uses all %i prior months in the denominator",
    (count) => {
      const previousMonths = Array.from({ length: count }, (_, index) => ({
        month: "2026-09",
        daily: new Map([[1, (index + 1) * 100]]),
      }));
      expect(
        buildAverageDailySpendPoints(new Map(), previousMonths, 1)[0],
      ).toEqual({
        day: 1,
        selectedMinor: 0,
        comparisonMinor: (count + 1) * 50,
      });
    },
  );

  it("carries February totals through later days without taking future selected spending", () => {
    const points = buildAverageDailySpendPoints(
      new Map([
        [1, 500],
        [31, 999],
      ]),
      [
        { month: "2024-02", daily: new Map([[29, 1000]]) },
        { month: "2024-01", daily: new Map([[31, 2000]]) },
      ],
      30,
    );
    expect(points).toHaveLength(30);
    expect(points[27].comparisonMinor).toBe(0);
    expect(points[28].comparisonMinor).toBe(500);
    expect(points[29]).toEqual({
      day: 30,
      selectedMinor: 500,
      comparisonMinor: 500,
    });
  });
});
