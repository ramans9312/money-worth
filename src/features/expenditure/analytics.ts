import { daysInMonth, shiftMonth } from "@/shared/dates";
import type {
  BudgetProgress,
  DailySpendPoint,
  ExpenditureBudget,
  ExpenditurePeriodSummary,
  MonthlyTrendPoint,
} from "@/shared/models";

export function savingsRate(
  incomeMinor: number,
  balanceMinor: number,
): number | null {
  return incomeMinor > 0 ? balanceMinor / incomeMinor : null;
}

export function changePercent(
  current: number,
  previous: number,
): number | null {
  return previous === 0 ? null : (current - previous) / Math.abs(previous);
}

export function toPeriodSummary(
  incomeMinor: number,
  expenseMinor: number,
): ExpenditurePeriodSummary {
  const balanceMinor = incomeMinor - expenseMinor;
  return {
    incomeMinor,
    expenseMinor,
    balanceMinor,
    savingsRate: savingsRate(incomeMinor, balanceMinor),
  };
}

export function comparisonCutoffs(
  month: string,
  today: string,
): {
  comparisonMonth: string;
  selectedThroughDay: number;
  comparisonThroughDay: number;
  isCurrentMonth: boolean;
} {
  const comparisonMonth = shiftMonth(month, -1);
  const isCurrentMonth = month === today.slice(0, 7);
  const selectedThroughDay = isCurrentMonth
    ? Math.min(Number(today.slice(8, 10)), daysInMonth(month))
    : daysInMonth(month);
  const comparisonThroughDay = isCurrentMonth
    ? Math.min(selectedThroughDay, daysInMonth(comparisonMonth))
    : daysInMonth(comparisonMonth);
  return {
    comparisonMonth,
    selectedThroughDay,
    comparisonThroughDay,
    isCurrentMonth,
  };
}

export function fillMonthlyTrends(
  endMonth: string,
  count: number,
  rows: { month: string; incomeMinor: number; expenseMinor: number }[],
): MonthlyTrendPoint[] {
  const firstMonth = shiftMonth(endMonth, -(count - 1));
  const byMonth = new Map(rows.map((row) => [row.month, row]));
  return Array.from({ length: count }, (_, index) => {
    const month = shiftMonth(firstMonth, index);
    const row = byMonth.get(month);
    const incomeMinor = row?.incomeMinor ?? 0;
    const expenseMinor = row?.expenseMinor ?? 0;
    const balanceMinor = incomeMinor - expenseMinor;
    return {
      month,
      incomeMinor,
      expenseMinor,
      balanceMinor,
      savingsRate: savingsRate(incomeMinor, balanceMinor),
    };
  });
}

export function buildDailySpendPoints(
  selected: Map<number, number>,
  comparison: Map<number, number>,
  selectedThroughDay: number,
  comparisonThroughDay: number,
): DailySpendPoint[] {
  let selectedCumulative = 0;
  let comparisonCumulative = 0;
  return Array.from({ length: selectedThroughDay }, (_, index) => {
    const day = index + 1;
    selectedCumulative += selected.get(day) ?? 0;
    if (day <= comparisonThroughDay)
      comparisonCumulative += comparison.get(day) ?? 0;
    return {
      day,
      selectedMinor: selectedCumulative,
      comparisonMinor: comparisonCumulative,
    };
  });
}

export function buildAverageDailySpendPoints(
  selected: Map<number, number>,
  previousMonths: { month: string; daily: Map<number, number> }[],
  selectedThroughDay: number,
): DailySpendPoint[] {
  let selectedCumulative = 0;
  const previousCumulative = previousMonths.map(() => 0);
  return Array.from({ length: selectedThroughDay }, (_, index) => {
    const day = index + 1;
    selectedCumulative += selected.get(day) ?? 0;
    previousMonths.forEach(({ month, daily }, monthIndex) => {
      if (day <= daysInMonth(month))
        previousCumulative[monthIndex] += daily.get(day) ?? 0;
    });
    return {
      day,
      selectedMinor: selectedCumulative,
      comparisonMinor: previousMonths.length
        ? Math.round(
            previousCumulative.reduce((sum, value) => sum + value, 0) /
              previousMonths.length,
          )
        : 0,
    };
  });
}

export function calculateBudgetProgress(
  budget: ExpenditureBudget,
  spentMinor: number,
): BudgetProgress {
  return {
    ...budget,
    spentMinor,
    remainingMinor: budget.amountMinor - spentMinor,
    progress: spentMinor / budget.amountMinor,
  };
}
