import type { SQLiteDatabase } from "expo-sqlite";
import {
  getAppProfile,
  getThemePreference,
} from "@/features/settings/repository";
import { formatMoney } from "@/shared/money";
import { monthLabel } from "@/shared/dates";
import { sydneyDate } from "./normalise";
import { bankingCompleteness, discretionarySummary } from "./repository";

export const DISCRETIONARY_WIDGET_NAME = "DiscretionaryBudget";
export const DISCRETIONARY_WIDGET_URI = "moneyworth:///month?fromWidget=1";

export async function getDiscretionaryWidgetData(
  db: SQLiteDatabase,
  now = new Date(),
) {
  const today = sydneyDate(now);
  const month = today.slice(0, 7);
  const profile = await getAppProfile(db);
  if (!profile) return null;
  // Sequential reads also work inside a consistent, independent SQLite snapshot.
  const summary = await discretionarySummary(db, month, today);
  const completeness = await bankingCompleteness(db, month, today);
  const theme = await getThemePreference(db);
  return {
    today,
    month,
    profile,
    summary,
    completeness,
    theme,
    checkedAt: now.toISOString(),
  };
}

export type DiscretionaryWidgetData = NonNullable<
  Awaited<ReturnType<typeof getDiscretionaryWidgetData>>
>;

/** Text is shared by the native layout and its accessibility description. */
export function discretionaryWidgetModel(data: DiscretionaryWidgetData) {
  const { summary, completeness, profile } = data;
  const daily = summary.daily;
  const money = (minor: number) =>
    formatMoney(minor, profile.baseCurrency, profile.locale);
  const overBudget =
    summary.budgetMinor !== null && summary.spentMinor > summary.budgetMinor;
  const todayOver = (daily?.leftTodayMinor ?? 0) < 0;
  const todaySpent = daily?.spentTodayMinor ?? 0;
  const todayGoal = daily?.dailyGoalMinor ?? 0;
  const dailyProgress =
    todayGoal > 0
      ? Math.max(0, Math.min(1, todaySpent / todayGoal))
      : todaySpent > 0
        ? 1
        : 0;
  const status =
    [
      overBudget ? "Over budget" : null,
      daily?.catchUp
        ? daily.floorLimited
          ? "Catch-up · minimum goal"
          : "Catch-up"
        : null,
    ]
      .filter(Boolean)
      .join(" · ") || "Daily goal";
  const progress = summary.budgetMinor
    ? Math.max(0, Math.min(1, summary.spentMinor / summary.budgetMinor))
    : 0;
  const percentUsed = summary.budgetMinor
    ? Math.max(0, Math.round((summary.spentMinor / summary.budgetMinor) * 100))
    : null;
  const reviewNotice = [
    summary.unreviewedCount ? `${summary.unreviewedCount} to review` : null,
    summary.attentionCount ||
    completeness.incompleteAccounts ||
    completeness.incompleteImports
      ? "Totals incomplete"
      : null,
    completeness.pendingCount
      ? `${completeness.pendingCount} pending; reviewed discretionary amounts included`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const dateTime = (value: string) =>
    new Intl.DateTimeFormat(profile.locale, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "Australia/Sydney",
    }).format(new Date(value));
  const freshness = completeness.trackedAccounts
    ? completeness.oldestSuccess
      ? `Bank data: ${dateTime(completeness.oldestSuccess)} (Sydney)`
      : "Bank data has not synced"
    : `Updated ${dateTime(data.checkedAt)} (Sydney)`;
  const model = {
    month: monthLabel(data.month, profile.locale),
    status,
    dailyGoal: daily ? money(daily.dailyGoalMinor!) : "Set budget",
    today: daily ? `${money(todaySpent)} / ${money(todayGoal)}` : "Set budget",
    dailyProgress,
    leftLabel: todayOver ? "Over today’s goal" : "Left today",
    leftToday: daily ? money(Math.abs(daily.leftTodayMinor!)) : "—",
    todayOver,
    paceBalance: daily
      ? `${daily.paceBalanceMinor! >= 0 ? "+" : "−"}${money(Math.abs(daily.paceBalanceMinor!))}`
      : "—",
    behind: (daily?.paceBalanceMinor ?? 0) < 0,
    allowance: daily
      ? `${money(daily.dailyAllowanceMinor)} / day`
      : "No monthly budget",
    monthly:
      summary.budgetMinor === null
        ? `${money(summary.spentMinor)} spent`
        : `${money(summary.spentMinor)} / ${money(summary.budgetMinor)}`,
    percent: percentUsed === null ? "" : `${percentUsed}% used`,
    progress,
    overBudget,
    forecast: daily?.floorLimited
      ? `Projected overspend: ${money(daily.projectedOverspendMinor!)}`
      : "",
    reviewNotice,
    freshness,
  };
  return {
    ...model,
    accessibilityLabel: `Discretionary spending. ${model.month}. Monthly spending against budget: ${model.monthly}${overBudget ? ", over budget" : ""}. Today's spending against daily goal: ${model.today}${todayOver ? ", over goal" : ""}. ${model.reviewNotice}. ${model.freshness}. Tap for details.`,
  };
}
