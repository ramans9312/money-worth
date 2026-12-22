import { Pressable, StyleSheet, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { TransactionRow } from "@/features/expenditure/components";
import {
  getExpenditureInsights,
  getMonthBudgetStatus,
  listTransactionsForMonth,
  summarizeMonth,
} from "@/features/expenditure/repository";
import { ProgressBar } from "@/shared/charts";
import { getAppProfile } from "@/features/settings/repository";
import { currentMonth } from "@/shared/dates";
import { MonthNavigation } from "@/shared/month-navigation";
import { formatMoney } from "@/shared/money";
import { queryKeys } from "@/shared/query-keys";
import { useAppTheme } from "@/shared/theme";
import {
  AppButton,
  BodyText,
  Card,
  EmptyState,
  LoadingState,
  QueryError,
  Screen,
  SectionTitle,
  Title,
  uiStyles,
} from "@/shared/ui";
import { useEffect, useState } from "react";
import { DiscretionaryPanel } from "@/features/banking/discretionary-panel";
import { useSydneyDate } from "@/features/banking/use-sydney-date";

export default function MonthScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const params = useLocalSearchParams<{ fromWidget?: string }>();
  const today = useSydneyDate();
  const { colors } = useAppTheme();
  const [month, setMonth] = useState(
    params.fromWidget ? today.slice(0, 7) : currentMonth(),
  );
  const [widgetOpen, setWidgetOpen] = useState(0);
  useEffect(() => {
    if (!params.fromWidget) return;
    const timer = setTimeout(() => {
      setMonth(today.slice(0, 7));
      setWidgetOpen((value) => value + 1);
      router.setParams({ fromWidget: undefined });
    }, 0);
    return () => clearTimeout(timer);
  }, [params.fromWidget, router, today]);
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const summary = useQuery({
    queryKey: queryKeys.monthlySummary(month),
    queryFn: () => summarizeMonth(db, month),
  });
  const transactions = useQuery({
    queryKey: queryKeys.transactions(month),
    queryFn: () => listTransactionsForMonth(db, month),
  });

  const insights = useQuery({
    queryKey: queryKeys.expenditureInsights(month, 3),
    queryFn: () => getExpenditureInsights(db, month, 3),
  });
  const budgets = useQuery({
    queryKey: queryKeys.monthBudgetStatus(month),
    queryFn: () => getMonthBudgetStatus(db, month),
  });

  const queries = [profile, summary];
  if (queries.some((query) => query.isError))
    return (
      <Screen>
        <QueryError queries={queries} />
      </Screen>
    );
  if (!profile.data || !summary.data)
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );
  const { baseCurrency, locale } = profile.data;
  const monthSummary = summary.data;
  const monthTransactions = transactions.data ?? [];
  const monthInsights = insights.data ?? {
    selected: { savingsRate: null },
    expenseChangePercent: null,
  };
  const budgetStatus = budgets.data ?? { overall: null, categories: [] };
  const maxCategory = Math.max(
    ...monthSummary.expenseByCategory.map((item) => item.amountMinor),
    1,
  );

  return (
    <Screen key={widgetOpen}>
      <View style={uiStyles.between}>
        <View>
          <Title>Month</Title>
          <BodyText muted>Your month at a glance</BodyText>
        </View>
        <AppButton label="Add" onPress={() => router.push("/transaction")} />
      </View>
      <MonthNavigation month={month} locale={locale} onChange={setMonth} />
      <DiscretionaryPanel
        month={month}
        currency={baseCurrency}
        locale={locale}
      />
      <QueryError queries={[transactions, insights, budgets]} />
      <Card>
        <BodyText muted>
          Overall cash flow · own transfers and exclusion rules applied
        </BodyText>
        <Text
          style={[
            styles.balance,
            {
              color:
                monthSummary.balanceMinor >= 0 ? colors.income : colors.expense,
            },
          ]}
        >
          {formatMoney(monthSummary.balanceMinor, baseCurrency, locale)}
        </Text>
        <View style={styles.summaryRow}>
          <View style={uiStyles.flex}>
            <BodyText muted>Income</BodyText>
            <Text style={[styles.money, { color: colors.income }]}>
              {formatMoney(monthSummary.incomeMinor, baseCurrency, locale)}
            </Text>
          </View>
          <View style={uiStyles.flex}>
            <BodyText muted>Spent</BodyText>
            <Text style={[styles.money, { color: colors.text }]}>
              {formatMoney(monthSummary.expenseMinor, baseCurrency, locale)}
            </Text>
          </View>
        </View>
        <View style={uiStyles.between}>
          <BodyText muted>Savings rate</BodyText>
          <BodyText>
            {monthInsights.selected.savingsRate === null
              ? "Not available"
              : `${Math.round(monthInsights.selected.savingsRate * 100)}%`}
          </BodyText>
        </View>
        <View style={uiStyles.between}>
          <BodyText muted>Spent vs previous</BodyText>
          <Text
            style={{
              color:
                (monthInsights.expenseChangePercent ?? 0) <= 0
                  ? colors.income
                  : colors.expense,
              fontWeight: "700",
            }}
          >
            {monthInsights.expenseChangePercent === null
              ? "Not available"
              : `${monthInsights.expenseChangePercent >= 0 ? "+" : ""}${Math.round(
                  monthInsights.expenseChangePercent * 100,
                )}%`}
          </Text>
        </View>
      </Card>
      <View style={styles.actionRow}>
        <AppButton
          label="View insights"
          variant="secondary"
          onPress={() =>
            router.push({
              pathname: "/expenditure-insights",
              params: { month },
            })
          }
        />
        <AppButton
          label="Set budgets"
          variant="secondary"
          onPress={() =>
            router.push({ pathname: "/budget", params: { month } })
          }
        />
      </View>
      {budgetStatus.overall || budgetStatus.categories.length ? (
        <>
          <SectionTitle>Budget progress</SectionTitle>
          <Card>
            {!budgetStatus.overall && budgetStatus.categories.length === 0 ? (
              <EmptyState
                title="No budgets for this month"
                detail="Add an overall limit or category limits when you want spending guidance."
              />
            ) : (
              <>
                {budgetStatus.overall ? (
                  <View style={styles.budgetBlock}>
                    <View style={uiStyles.between}>
                      <BodyText>Overall</BodyText>
                      <BodyText>
                        {formatMoney(
                          budgetStatus.overall.spentMinor,
                          baseCurrency,
                          locale,
                        )}{" "}
                        /{" "}
                        {formatMoney(
                          budgetStatus.overall.amountMinor,
                          baseCurrency,
                          locale,
                        )}
                      </BodyText>
                    </View>
                    <ProgressBar
                      progress={budgetStatus.overall.progress}
                      color={
                        budgetStatus.overall.progress > 1
                          ? colors.expense
                          : colors.primary
                      }
                      accessibilityLabel="Overall monthly budget used"
                    />
                    <BodyText muted>
                      {budgetStatus.overall.remainingMinor >= 0
                        ? `${formatMoney(
                            budgetStatus.overall.remainingMinor,
                            baseCurrency,
                            locale,
                          )} remaining`
                        : `${formatMoney(
                            Math.abs(budgetStatus.overall.remainingMinor),
                            baseCurrency,
                            locale,
                          )} over budget`}
                    </BodyText>
                  </View>
                ) : null}
                {budgetStatus.categories.map((budget) => (
                  <View key={budget.id} style={styles.budgetBlock}>
                    <View style={uiStyles.between}>
                      <BodyText>{budget.categoryName}</BodyText>
                      <BodyText>
                        {Math.round(budget.progress * 100)}% used
                      </BodyText>
                    </View>
                    <ProgressBar
                      progress={budget.progress}
                      color={
                        budget.progress > 1
                          ? colors.expense
                          : (budget.categoryColor ?? colors.primary)
                      }
                      accessibilityLabel={`${budget.categoryName} budget used`}
                    />
                  </View>
                ))}
              </>
            )}
          </Card>
        </>
      ) : null}
      <SectionTitle>Spending by category</SectionTitle>
      <Card>
        {monthSummary.expenseByCategory.length === 0 ? (
          <BodyText muted>No expenses in this month.</BodyText>
        ) : (
          monthSummary.expenseByCategory.map((item) => (
            <View key={item.categoryId} style={styles.category}>
              <View style={uiStyles.between}>
                <BodyText>{item.name}</BodyText>
                <BodyText>
                  {formatMoney(item.amountMinor, baseCurrency, locale)}
                </BodyText>
              </View>
              <View
                style={[styles.track, { backgroundColor: colors.elevated }]}
              >
                <View
                  style={[
                    styles.fill,
                    {
                      backgroundColor: item.color,
                      width: `${Math.max(5, (item.amountMinor / maxCategory) * 100)}%`,
                    },
                  ]}
                />
              </View>
            </View>
          ))
        )}
      </Card>
      <View style={uiStyles.between}>
        <SectionTitle>Recent entries</SectionTitle>
        <Pressable
          onPress={() =>
            router.push({ pathname: "/(tabs)/entries", params: { month } })
          }
        >
          <Text style={{ color: colors.primary, fontWeight: "700" }}>
            See all
          </Text>
        </Pressable>
      </View>
      <Card>
        {monthTransactions.length === 0 ? (
          <EmptyState
            title="No entries yet"
            detail="Add income or an expense to start this month."
          />
        ) : (
          monthTransactions.slice(0, 5).map((transaction) => (
            <TransactionRow
              key={transaction.id}
              transaction={transaction}
              currency={baseCurrency}
              locale={locale}
              onPress={() =>
                router.push({
                  pathname: "/bank-transaction",
                  params: { id: transaction.id },
                })
              }
            />
          ))
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  monthPicker: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
  },
  arrow: { fontSize: 34, paddingHorizontal: 12 },
  month: { fontSize: 18, fontWeight: "700" },
  summaryRow: { flexDirection: "row", gap: 12 },
  money: { fontSize: 17, fontWeight: "800" },
  balance: {
    fontSize: 36,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    letterSpacing: -1,
  },
  category: { gap: 6, marginVertical: 4 },
  track: { height: 8, borderRadius: 4, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4 },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  budgetBlock: { gap: 6 },
});
