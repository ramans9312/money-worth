import { StyleSheet, Text, View } from "react-native";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import {
  getExpenditureInsights,
  getExpenditureTrends,
} from "@/features/expenditure/repository";
import {
  discretionaryDailyPace,
  discretionaryTrends,
} from "@/features/banking/repository";
import { getAppProfile } from "@/features/settings/repository";
import {
  DonutChart,
  GroupedBarChart,
  InteractiveLineChart,
} from "@/shared/charts";
import { currentMonth, monthLabel } from "@/shared/dates";
import { formatCompactMoney, formatMoney } from "@/shared/money";
import { queryKeys } from "@/shared/query-keys";
import { useAppTheme } from "@/shared/theme";
import {
  BodyText,
  Card,
  ChoiceChips,
  LoadingState,
  QueryError,
  Screen,
  SectionTitle,
  uiStyles,
} from "@/shared/ui";
import { useState } from "react";

function formatPercent(value: number | null): string {
  if (value === null) return "Not available";
  return `${value >= 0 ? "+" : ""}${Math.round(value * 100)}%`;
}

function formatRate(value: number | null): string {
  return value === null ? "Not available" : `${Math.round(value * 100)}%`;
}

export default function ExpenditureInsightsScreen() {
  const params = useLocalSearchParams<{ month?: string }>();
  const month = params.month ?? currentMonth();
  const [range, setRange] = useState<"3" | "6" | "12">("6");
  const [discretionaryRange, setDiscretionaryRange] = useState<
    "3" | "6" | "9" | "12"
  >("6");
  const [balanceRange, setBalanceRange] = useState<"3" | "6" | "9" | "12">("6");
  const [paceRange, setPaceRange] = useState<"1" | "3" | "6" | "12">("3");
  const [comparisonRange, setComparisonRange] = useState<
    "1" | "3" | "6" | "12"
  >("1");
  const db = useSQLiteContext();
  const { colors } = useAppTheme();
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const insights = useQuery({
    queryKey: queryKeys.expenditureInsights(
      month,
      Number(range),
      Number(paceRange),
      Number(comparisonRange),
    ),
    queryFn: () =>
      getExpenditureInsights(
        db,
        month,
        Number(range) as 3 | 6 | 12,
        undefined,
        Number(paceRange) as 1 | 3 | 6 | 12,
        Number(comparisonRange) as 1 | 3 | 6 | 12,
      ),
    placeholderData: keepPreviousData,
  });
  const discretionary = useQuery({
    queryKey: [
      "expenditure-insights",
      "discretionary",
      month,
      Number(discretionaryRange),
    ],
    queryFn: () =>
      discretionaryTrends(
        db,
        month,
        Number(discretionaryRange) as 3 | 6 | 9 | 12,
      ),
  });
  const balanceTrend = useQuery({
    queryKey: [
      "expenditure-insights",
      "balance-trend",
      month,
      Number(balanceRange),
    ],
    queryFn: () =>
      getExpenditureTrends(db, month, Number(balanceRange) as 3 | 6 | 9 | 12),
  });
  const discretionaryPace = useQuery({
    queryKey: [
      "expenditure-insights",
      "discretionary-pace",
      month,
      Number(paceRange),
    ],
    queryFn: () =>
      discretionaryDailyPace(db, month, Number(paceRange) as 1 | 3 | 6 | 12),
  });
  if (profile.isError || insights.isError)
    return (
      <Screen>
        <QueryError queries={[profile, insights]} />
      </Screen>
    );
  if (!profile.data || !insights.data)
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );

  const appProfile = profile.data;
  const data = insights.data;
  const money = (value: number) =>
    formatMoney(value, appProfile.baseCurrency, appProfile.locale);
  const compactMoney = (value: number) =>
    formatCompactMoney(value, appProfile.baseCurrency, appProfile.locale);
  const comparisonLabel =
    comparisonRange === "1"
      ? data.comparisonThroughDay
        ? `Compared through day ${data.comparisonThroughDay} of ${monthLabel(
            data.comparisonMonth,
            appProfile.locale,
          )}`
        : `Compared with ${monthLabel(data.comparisonMonth, appProfile.locale)}`
      : `Compared with the average of the previous ${comparisonRange} months${data.isCurrentMonth ? ` through day ${data.comparisonThroughDay}` : ""}`;
  const topIncrease = [...data.categories]
    .filter((item) => item.changeMinor > 0)
    .sort((left, right) => right.changeMinor - left.changeMinor)[0];

  return (
    <Screen safeTop={false}>
      <BodyText muted>{monthLabel(month, appProfile.locale)}</BodyText>
      <BodyText muted>
        Overall cash flow · own-account transfers and enabled exclusion rules
        excluded.
      </BodyText>
      <Card>
        <BodyText muted>{comparisonLabel}</BodyText>
        <ChoiceChips
          value={comparisonRange}
          onChange={setComparisonRange}
          options={[
            {
              value: "1",
              label: "Last month",
              accessibilityLabel: "Compare with last month",
            },
            {
              value: "3",
              label: "3M avg",
              accessibilityLabel: "Compare with 3 month average",
            },
            {
              value: "6",
              label: "6M avg",
              accessibilityLabel: "Compare with 6 month average",
            },
            {
              value: "12",
              label: "12M avg",
              accessibilityLabel: "Compare with 12 month average",
            },
          ]}
        />
        <View style={styles.metrics}>
          <View style={styles.metric}>
            <BodyText muted>Spent</BodyText>
            <Text style={[styles.metricValue, { color: colors.expense }]}>
              {money(data.selected.expenseMinor)}
            </Text>
            <BodyText muted>
              {formatPercent(data.expenseChangePercent)} vs comparison
            </BodyText>
          </View>
          <View style={styles.metric}>
            <BodyText muted>Income</BodyText>
            <Text style={[styles.metricValue, { color: colors.income }]}>
              {money(data.selected.incomeMinor)}
            </Text>
            <BodyText muted>
              {formatPercent(data.incomeChangePercent)} vs comparison
            </BodyText>
          </View>
        </View>
        <View style={uiStyles.between}>
          <BodyText>Surplus / deficit difference</BodyText>
          <Text
            style={{
              color:
                data.balanceChangeMinor >= 0 ? colors.income : colors.expense,
              fontWeight: "800",
            }}
          >
            {data.balanceChangeMinor >= 0 ? "+" : ""}
            {money(data.balanceChangeMinor)}
          </Text>
        </View>
      </Card>

      <View style={uiStyles.between}>
        <SectionTitle>Monthly trend</SectionTitle>
        <ChoiceChips
          value={range}
          onChange={setRange}
          options={[
            { value: "3", label: "3M" },
            { value: "6", label: "6M" },
            { value: "12", label: "12M" },
          ]}
        />
      </View>
      <Card>
        <GroupedBarChart
          points={data.trends.map((point) => ({
            label: point.month,
            values: [point.incomeMinor, point.expenseMinor],
          }))}
          series={[
            { label: "Income", color: colors.income },
            { label: "Spent", color: colors.expense },
          ]}
          formatValue={compactMoney}
        />
        <View style={styles.metrics}>
          <View style={styles.metric}>
            <BodyText muted>Average income</BodyText>
            <BodyText>{money(data.averageIncomeMinor)}</BodyText>
          </View>
          <View style={styles.metric}>
            <BodyText muted>Average spent</BodyText>
            <BodyText>{money(data.averageExpenseMinor)}</BodyText>
          </View>
        </View>
        <BodyText muted>
          Average savings rate: {formatRate(data.averageSavingsRate)}
        </BodyText>
      </Card>

      <SectionTitle>Discretionary spending trend</SectionTitle>
      <Card>
        <BodyText muted>
          Full and partial discretionary choices, including pending purchases
          and rules, less linked refunds.
        </BodyText>
        <ChoiceChips
          value={discretionaryRange}
          onChange={setDiscretionaryRange}
          options={[
            {
              value: "3",
              label: "3M",
              accessibilityLabel: "Discretionary trend: 3 months",
            },
            {
              value: "6",
              label: "6M",
              accessibilityLabel: "Discretionary trend: 6 months",
            },
            {
              value: "9",
              label: "9M",
              accessibilityLabel: "Discretionary trend: 9 months",
            },
            {
              value: "12",
              label: "12M",
              accessibilityLabel: "Discretionary trend: 12 months",
            },
          ]}
        />
        <QueryError queries={[discretionary]} />
        {discretionary.data ? (
          <>
            <InteractiveLineChart
              key={`${month}-discretionary-${discretionaryRange}`}
              points={discretionary.data.points.map((point) => ({
                label: point.month,
                values: [point.spentMinor],
              }))}
              series={[{ label: "Discretionary", color: colors.primary }]}
              formatValue={compactMoney}
            />
            <View style={styles.metrics}>
              <View style={styles.metric}>
                <BodyText muted>Selected month</BodyText>
                <BodyText>{money(discretionary.data.selectedMinor)}</BodyText>
              </View>
              <View style={styles.metric}>
                <BodyText muted>Monthly average</BodyText>
                <BodyText>{money(discretionary.data.averageMinor)}</BodyText>
              </View>
            </View>
            {discretionary.data.unreviewedCount ? (
              <BodyText muted>
                {discretionary.data.unreviewedCount} expenses still to review in
                this period; discretionary totals may increase.
              </BodyText>
            ) : null}
            {discretionary.data.attentionCount ? (
              <BodyText muted>
                {discretionary.data.attentionCount}{" "}
                {discretionary.data.attentionCount === 1
                  ? "transaction needs"
                  : "transactions need"}{" "}
                attention; confirmed discretionary totals may be incomplete.
              </BodyText>
            ) : null}
            <BodyText muted>
              Uses imported history for tracked accounts and your manual-entry
              setting. Months with no marked discretionary spending show zero.
              Missing history can understate totals.
              {month === currentMonth()
                ? " The current month is still in progress."
                : ""}
            </BodyText>
          </>
        ) : !discretionary.isError ? (
          <LoadingState />
        ) : null}
      </Card>

      <SectionTitle>Balance over time</SectionTitle>
      <BodyText muted>
        (Income minus total expenditure for each month: your monthly surplus or
        deficit, not your bank account balance.)
      </BodyText>
      <Card>
        <ChoiceChips
          value={balanceRange}
          onChange={setBalanceRange}
          options={[
            {
              value: "3",
              label: "3M",
              accessibilityLabel: "Balance over time: 3 months",
            },
            {
              value: "6",
              label: "6M",
              accessibilityLabel: "Balance over time: 6 months",
            },
            {
              value: "9",
              label: "9M",
              accessibilityLabel: "Balance over time: 9 months",
            },
            {
              value: "12",
              label: "12M",
              accessibilityLabel: "Balance over time: 12 months",
            },
          ]}
        />
        <QueryError queries={[balanceTrend]} />
        {balanceTrend.data ? (
          <InteractiveLineChart
            key={`${month}-balance-${balanceRange}`}
            points={balanceTrend.data.map((point) => ({
              label: point.month,
              values: [point.balanceMinor],
            }))}
            series={[{ label: "Balance", color: colors.primary }]}
            formatValue={compactMoney}
          />
        ) : !balanceTrend.isError ? (
          <LoadingState />
        ) : null}
      </Card>

      <SectionTitle>Overall spending pace</SectionTitle>
      <Card>
        <BodyText muted>
          Cumulative total expenditure by day compared with the average of the
          previous {paceRange === "1" ? "month" : `${paceRange} months`}.
        </BodyText>
        <ChoiceChips
          value={paceRange}
          onChange={setPaceRange}
          options={[
            {
              value: "1",
              label: "1M",
              accessibilityLabel: "Overall spending pace: previous month",
            },
            {
              value: "3",
              label: "3M",
              accessibilityLabel:
                "Overall spending pace: previous 3 months average",
            },
            {
              value: "6",
              label: "6M",
              accessibilityLabel:
                "Overall spending pace: previous 6 months average",
            },
            {
              value: "12",
              label: "12M",
              accessibilityLabel:
                "Overall spending pace: previous 12 months average",
            },
          ]}
        />
        {insights.isPlaceholderData ? (
          <BodyText muted>Updating comparison…</BodyText>
        ) : null}
        <InteractiveLineChart
          key={`${month}-pace-${paceRange}`}
          points={data.dailySpending.map((point) => ({
            label: `Day ${point.day}`,
            values: [point.selectedMinor, point.comparisonMinor],
          }))}
          series={[
            { label: "Selected", color: colors.expense },
            { label: `${paceRange}M average`, color: colors.muted },
          ]}
          formatValue={compactMoney}
        />
        <BodyText muted>
          Compares the same day of each prior month. Shorter months keep their
          final total. Months without recorded spending count as zero; missing
          imported history can understate the average.
        </BodyText>
      </Card>

      <SectionTitle>Discretionary spending pace</SectionTitle>
      <Card>
        <BodyText muted>
          Cumulative discretionary spending by day compared with the average of
          the previous {paceRange === "1" ? "month" : `${paceRange} months`}.
        </BodyText>
        <ChoiceChips
          value={paceRange}
          onChange={setPaceRange}
          options={[
            {
              value: "1",
              label: "1M",
              accessibilityLabel: "Discretionary pace: previous month",
            },
            {
              value: "3",
              label: "3M",
              accessibilityLabel:
                "Discretionary pace: previous 3 months average",
            },
            {
              value: "6",
              label: "6M",
              accessibilityLabel:
                "Discretionary pace: previous 6 months average",
            },
            {
              value: "12",
              label: "12M",
              accessibilityLabel:
                "Discretionary pace: previous 12 months average",
            },
          ]}
        />
        <QueryError queries={[discretionaryPace]} />
        {discretionaryPace.data ? (
          <>
            {discretionaryPace.isPlaceholderData ? (
              <BodyText muted>Updating comparison…</BodyText>
            ) : null}
            <InteractiveLineChart
              key={`${month}-discretionary-pace-${paceRange}`}
              points={discretionaryPace.data.points.map((point) => ({
                label: `Day ${point.day}`,
                values: [point.selectedMinor, point.comparisonMinor],
              }))}
              series={[
                { label: "Selected", color: colors.primary },
                { label: `${paceRange}M average`, color: colors.muted },
              ]}
              formatValue={compactMoney}
            />
            <BodyText muted>
              Uses full and partial discretionary choices, including linked
              refunds. Marked pending expenses count immediately. Unreviewed
              choices and missing imported history may understate spending.
              Shorter months carry their final total forward; empty months count
              as zero.
            </BodyText>
          </>
        ) : !discretionaryPace.isError ? (
          <LoadingState />
        ) : null}
      </Card>

      <SectionTitle>Category mix</SectionTitle>
      <Card>
        <DonutChart
          slices={data.categories
            .filter((item) => item.amountMinor > 0)
            .map((item) => ({
              label: item.name,
              color: item.color,
              value: item.amountMinor,
            }))}
          formatValue={compactMoney}
          emptyText="No spending in this period."
        />
        {data.categories.map((item) => (
          <View key={item.categoryId} style={uiStyles.between}>
            <View style={uiStyles.row}>
              <View style={[styles.dot, { backgroundColor: item.color }]} />
              <BodyText>{item.name}</BodyText>
            </View>
            <View style={styles.right}>
              <BodyText>{money(item.amountMinor)}</BodyText>
              <BodyText muted>
                {formatPercent(item.changePercent)} vs prior
              </BodyText>
            </View>
          </View>
        ))}
      </Card>

      <SectionTitle>Useful callouts</SectionTitle>
      <Card>
        {data.largestExpense ? (
          <View style={uiStyles.between}>
            <View style={uiStyles.flex}>
              <BodyText>Largest expense</BodyText>
              <BodyText muted>
                {data.largestExpense.categoryName} ·{" "}
                {data.largestExpense.occurredOn}
              </BodyText>
            </View>
            <BodyText>{money(data.largestExpense.amountMinor)}</BodyText>
          </View>
        ) : (
          <BodyText muted>No expenses to analyse yet.</BodyText>
        )}
        {topIncrease ? (
          <View style={uiStyles.between}>
            <View style={uiStyles.flex}>
              <BodyText>Largest category increase</BodyText>
              <BodyText muted>{topIncrease.name}</BodyText>
            </View>
            <Text style={{ color: colors.expense, fontWeight: "700" }}>
              +{money(topIncrease.changeMinor)}
            </Text>
          </View>
        ) : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  metrics: { flexDirection: "row", gap: 12 },
  metric: { flex: 1, gap: 2 },
  metricValue: { fontSize: 19, fontWeight: "800" },
  dot: { width: 10, height: 10, borderRadius: 5 },
  right: { alignItems: "flex-end", flexShrink: 1 },
});
