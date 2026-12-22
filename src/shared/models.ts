export type ThemePreference = "system" | "light" | "dark";
export type TransactionKind = "income" | "expense";
export type NetWorthKind = "asset" | "liability";
export type ItemStatus = "active" | "archived";

export interface SyncMetadata {
  id: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  version: number;
  modifiedByDeviceId: string;
}

export interface AppProfile extends SyncMetadata {
  baseCurrency: string;
  locale: string;
}

export interface Category extends SyncMetadata {
  name: string;
  kind: TransactionKind | NetWorthKind;
  icon: string;
  color: string;
  archivedAt: string | null;
}

export interface PaymentLabel extends SyncMetadata {
  name: string;
  archivedAt: string | null;
}

export interface Transaction extends SyncMetadata {
  source?: "manual" | "bank";
  description?: string;
  accountName?: string;
  kind: TransactionKind;
  amountMinor: number;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  occurredAt: string;
  occurredOn: string;
  note: string | null;
  paymentLabelId: string | null;
  paymentLabelName: string | null;
}

export interface TransactionInput {
  kind: TransactionKind;
  amountMinor: number;
  categoryId: string;
  occurredAt: string;
  occurredOn: string;
  note?: string | null;
  paymentLabel?: string | null;
}

export interface TransactionFilters {
  kind?: TransactionKind;
  categoryId?: string;
  search?: string;
}

export interface CategoryTotal {
  categoryId: string;
  name: string;
  color: string;
  amountMinor: number;
}

export interface MonthlySummary {
  incomeMinor: number;
  expenseMinor: number;
  balanceMinor: number;
  expenseByCategory: CategoryTotal[];
}

export interface NetWorthItem extends SyncMetadata {
  kind: NetWorthKind;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  name: string;
  note: string | null;
  currentValueMinor: number;
  status: ItemStatus;
}

export interface NetWorthItemInput {
  kind: NetWorthKind;
  categoryId: string;
  name: string;
  note?: string | null;
  initialValueMinor: number;
  effectiveAt: string;
  effectiveOn: string;
}

export interface NetWorthMetadataInput {
  kind: NetWorthKind;
  categoryId: string;
  name: string;
  note?: string | null;
}

export interface NetWorthValue extends SyncMetadata {
  itemId: string;
  valueMinor: number;
  effectiveAt: string;
  effectiveOn: string;
  note: string | null;
}

export interface ValueUpdateInput {
  valueMinor: number;
  effectiveAt: string;
  effectiveOn: string;
  note?: string | null;
}

export interface PortfolioHistoryPoint {
  date: string;
  assetsMinor: number;
  liabilitiesMinor: number;
  netWorthMinor: number;
}

export interface NetWorthPosition {
  assetsMinor: number;
  liabilitiesMinor: number;
  netWorthMinor: number;
  items: NetWorthItem[];
}

export interface DateRange {
  from?: string;
  to?: string;
}

export type BudgetScope = "overall" | "category";

export interface ExpenditureBudget extends SyncMetadata {
  month: string;
  scope: BudgetScope;
  categoryId: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  amountMinor: number;
}

export interface BudgetProgress extends ExpenditureBudget {
  spentMinor: number;
  remainingMinor: number;
  progress: number;
}

export interface MonthBudgetStatus {
  overall: BudgetProgress | null;
  categories: BudgetProgress[];
}

export interface MonthlyTrendPoint {
  month: string;
  incomeMinor: number;
  expenseMinor: number;
  balanceMinor: number;
  savingsRate: number | null;
}

export interface DailySpendPoint {
  day: number;
  selectedMinor: number;
  comparisonMinor: number;
}

export interface CategoryComparison extends CategoryTotal {
  comparisonMinor: number;
  changeMinor: number;
  changePercent: number | null;
  share: number;
}

export interface ExpenditurePeriodSummary {
  incomeMinor: number;
  expenseMinor: number;
  balanceMinor: number;
  savingsRate: number | null;
}

export interface ExpenditureInsights {
  month: string;
  comparisonMonth: string;
  comparisonThroughDay: number | null;
  selected: ExpenditurePeriodSummary;
  comparison: ExpenditurePeriodSummary;
  topComparison: ExpenditurePeriodSummary;
  topComparisonMonths: 1 | 3 | 6 | 12;
  isCurrentMonth: boolean;
  incomeChangePercent: number | null;
  expenseChangePercent: number | null;
  balanceChangeMinor: number;
  trends: MonthlyTrendPoint[];
  averageIncomeMinor: number;
  averageExpenseMinor: number;
  averageSavingsRate: number | null;
  dailySpending: DailySpendPoint[];
  categories: CategoryComparison[];
  largestExpense: Transaction | null;
}

export type NetWorthRange = "7D" | "1M" | "3M" | "6M" | "1Y" | "ALL";

export interface AllocationSlice {
  categoryId: string;
  name: string;
  color: string;
  amountMinor: number;
  share: number;
}

export interface ItemContribution {
  itemId: string;
  name: string;
  kind: NetWorthKind;
  categoryColor: string;
  startContributionMinor: number;
  endContributionMinor: number;
  changeMinor: number;
}

export interface StaleNetWorthItem {
  itemId: string;
  name: string;
  lastUpdatedOn: string;
  daysSinceUpdate: number;
}

export interface NetWorthInsights {
  sinceFirstRecord: boolean;
  recordedValueCount: number;
  range: NetWorthRange;
  from: string;
  to: string;
  history: PortfolioHistoryPoint[];
  start: PortfolioHistoryPoint;
  end: PortfolioHistoryPoint;
  changeMinor: number;
  changePercent: number | null;
  assetAllocation: AllocationSlice[];
  liabilityAllocation: AllocationSlice[];
  contributions: ItemContribution[];
  staleItems: StaleNetWorthItem[];
}

export interface NetWorthGoal extends SyncMetadata {
  targetAmountMinor: number;
  targetOn: string | null;
}

export interface NetWorthGoalProgress {
  goal: NetWorthGoal;
  currentMinor: number;
  remainingMinor: number;
  progress: number;
  state: "active" | "achieved" | "overdue";
  requiredMonthlyMinor: number | null;
}
