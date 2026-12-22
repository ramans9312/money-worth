export const queryKeys = {
  profile: ["profile"] as const,
  theme: ["theme"] as const,
  transactions: (month: string, filters?: object) =>
    ["transactions", month, filters] as const,
  transaction: (id: string) => ["transaction", id] as const,
  transactionCategories: (kind?: string) =>
    ["categories", "transaction", kind] as const,
  netWorthCategories: (kind?: string) =>
    ["categories", "net-worth", kind] as const,
  monthlySummary: (month: string) => ["monthly-summary", month] as const,
  expenditureInsights: (
    month: string,
    range: number,
    paceMonths = 1,
    topComparisonMonths = 1,
  ) =>
    [
      "expenditure-insights",
      month,
      range,
      paceMonths,
      topComparisonMonths,
    ] as const,
  monthBudgets: (month: string) => ["budgets", month, "list"] as const,
  monthBudgetStatus: (month: string) => ["budgets", month, "status"] as const,
  netWorth: ["net-worth"] as const,
  netWorthItem: (id: string) => ["net-worth-item", id] as const,
  netWorthValues: (id: string) => ["net-worth-values", id] as const,
  netWorthValue: (id: string) => ["net-worth-value", id] as const,
  portfolioHistory: ["portfolio-history"] as const,
  netWorthInsights: (range: string) => ["net-worth-insights", range] as const,
  netWorthGoal: ["net-worth-goal", "record"] as const,
  netWorthGoalProgress: ["net-worth-goal", "progress"] as const,
};
