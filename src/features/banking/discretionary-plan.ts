import { daysInMonth, isValidLocalDate } from "@/shared/dates";

export interface DiscretionaryPlanInput {
  month: string;
  today: string;
  budgetMinor: number | null;
  spentMinor: number;
  spentBeforeTodayMinor: number;
  spentTodayMinor: number;
}

/** Recomputed from records; carry-over is confined to the selected month. */
export function calculateDiscretionaryPlan(input: DiscretionaryPlanInput) {
  const {
    month,
    today,
    budgetMinor,
    spentMinor,
    spentBeforeTodayMinor,
    spentTodayMinor,
  } = input;
  if (!isValidLocalDate(`${month}-01`) || !isValidLocalDate(today))
    throw new Error("Choose a valid month and date.");
  if (budgetMinor === null || budgetMinor <= 0) return null;

  const days = daysInMonth(month);
  const period =
    month < today.slice(0, 7)
      ? "past"
      : month > today.slice(0, 7)
        ? "future"
        : "current";
  // Keep the exact allocation for accrual, so fractional cents never accumulate
  // drift. Spendable daily targets round down to whole cents.
  const allocation = budgetMinor / days;
  const dailyAllowanceMinor = Math.floor(allocation);
  const minimumGoalMinor = Math.min(
    dailyAllowanceMinor,
    Math.ceil(allocation / 3),
  );
  const day = period === "current" ? Number(today.slice(8, 10)) : null;
  const daysRemaining = day === null ? null : days - day + 1;
  const accruedMinor =
    period === "future" ? 0 : Math.round((budgetMinor * (day ?? days)) / days);
  const paceBalanceMinor =
    period === "future"
      ? null
      : accruedMinor -
        (period === "past"
          ? spentMinor
          : spentBeforeTodayMinor + spentTodayMinor);
  const openingBalanceMinor =
    day === null
      ? null
      : Math.round((budgetMinor * (day - 1)) / days) - spentBeforeTodayMinor;
  const catchUp = openingBalanceMinor !== null && openingBalanceMinor < 0;
  const requiredGoal =
    daysRemaining === null
      ? null
      : (budgetMinor - spentBeforeTodayMinor) / daysRemaining;
  const dailyGoalMinor =
    requiredGoal === null
      ? null
      : catchUp
        ? Math.max(
            minimumGoalMinor,
            Math.min(dailyAllowanceMinor, Math.floor(requiredGoal)),
          )
        : dailyAllowanceMinor;
  const leftTodayMinor =
    dailyGoalMinor === null ? null : dailyGoalMinor - spentTodayMinor;
  const floorLimited = catchUp && requiredGoal! < minimumGoalMinor;
  // Account for purchases already exceeding today's goal when projecting.
  const projectedOverspendMinor =
    dailyGoalMinor === null
      ? null
      : Math.max(
          0,
          spentBeforeTodayMinor +
            Math.max(spentTodayMinor, dailyGoalMinor) +
            dailyGoalMinor * (daysRemaining! - 1) -
            budgetMinor,
        );

  return {
    period,
    daysInMonth: days,
    day,
    daysRemaining,
    dailyAllowanceMinor,
    minimumGoalMinor,
    accruedMinor,
    paceBalanceMinor,
    openingBalanceMinor,
    dailyGoalMinor,
    spentTodayMinor: period === "current" ? spentTodayMinor : null,
    leftTodayMinor,
    catchUp,
    floorLimited,
    projectedOverspendMinor,
  };
}

export type DiscretionaryPlan = NonNullable<
  ReturnType<typeof calculateDiscretionaryPlan>
>;
