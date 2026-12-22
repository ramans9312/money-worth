import { StyleSheet, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import {
  HistoryControls,
  NetWorthChart,
  NetWorthItemRow,
} from "@/features/net-worth/components";
import { useChartPreferences } from "@/features/net-worth/chart-preferences";
import {
  getNetWorthGoalProgress,
  getNetWorthInsights,
  getNetWorthPosition,
} from "@/features/net-worth/repository";
import { getAppProfile } from "@/features/settings/repository";
import { ProgressBar } from "@/shared/charts";
import { formatPercentChange } from "@/shared/chart-math";
import { displayDate } from "@/shared/dates";
import { formatMoney } from "@/shared/money";
import { queryKeys } from "@/shared/query-keys";
import { useAppTheme } from "@/shared/theme";
import {
  AppButton,
  BodyText,
  Card,
  Disclosure,
  EmptyState,
  LoadingState,
  PageHeader,
  QueryError,
  Screen,
  SectionTitle,
  uiStyles,
} from "@/shared/ui";

export default function NetWorthScreen() {
  const db = useSQLiteContext(),
    router = useRouter();
  const { colors } = useAppTheme();
  const { range } = useChartPreferences();
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const position = useQuery({
    queryKey: queryKeys.netWorth,
    queryFn: () => getNetWorthPosition(db),
  });
  const insights = useQuery({
    queryKey: queryKeys.netWorthInsights(range),
    queryFn: () => getNetWorthInsights(db, range),
  });
  const goal = useQuery({
    queryKey: queryKeys.netWorthGoalProgress,
    queryFn: () => getNetWorthGoalProgress(db),
  });
  const queries = [profile, position];
  if (queries.some((query) => query.isError))
    return (
      <Screen>
        <QueryError queries={queries} />
      </Screen>
    );
  if (!profile.data || !position.data)
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );
  const appProfile = profile.data,
    data = insights.data ?? {
      history: [],
      changeMinor: 0,
      changePercent: null,
      sinceFirstRecord: false,
      from: "",
      recordedValueCount: 0,
    },
    current = position.data;
  const money = (value: number) =>
    formatMoney(value, appProfile.baseCurrency, appProfile.locale);
  const active = current.items.filter((item) => item.status === "active");
  const archived = current.items.filter((item) => item.status === "archived");
  const openItem = (id: string) =>
    router.push({ pathname: "/net-worth-item", params: { id } });
  const changeColor =
    data.changeMinor > 0
      ? colors.income
      : data.changeMinor < 0
        ? colors.expense
        : colors.muted;
  return (
    <Screen>
      <PageHeader
        title="Net worth"
        action={
          <AppButton
            label="Add item"
            onPress={() => router.push("/net-worth-item")}
          />
        }
      />
      <Card>
        <QueryError queries={[insights]} />
        <View style={{ gap: 6 }}>
          <BodyText muted>Your net worth</BodyText>
          <Text style={[styles.balance, { color: colors.text }]}>
            {money(current.netWorthMinor)}
          </Text>
          {data.history.length ? (
            <>
              <Text
                style={{
                  color: changeColor,
                  fontWeight: "600",
                  fontSize: 15,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {data.changeMinor > 0 ? "+" : ""}
                {money(data.changeMinor)} ·{" "}
                {formatPercentChange(data.changePercent, appProfile.locale)}
              </Text>
              <BodyText muted>
                {data.sinceFirstRecord ? "Since first record" : "Change since"}{" "}
                · {displayDate(data.from, appProfile.locale)}
              </BodyText>
            </>
          ) : null}
        </View>
        <HistoryControls />
        {data.history.length ? (
          <>
            <NetWorthChart
              points={data.history}
              currency={appProfile.baseCurrency}
              locale={appProfile.locale}
            />
            {data.recordedValueCount === 1 ? (
              <BodyText muted>
                One recorded value. Add an update to see movement.
              </BodyText>
            ) : null}
          </>
        ) : (
          <EmptyState
            title="Your history starts here"
            detail="Add an asset or liability with its current value."
            action={
              <AppButton
                label="Add your first item"
                onPress={() => router.push("/net-worth-item")}
              />
            }
          />
        )}
        <View style={[styles.totals, { borderTopColor: colors.border }]}>
          <View style={uiStyles.flex}>
            <BodyText muted>Assets</BodyText>
            <Text style={[styles.total, { color: colors.text }]}>
              {money(current.assetsMinor)}
            </Text>
          </View>
          <View style={uiStyles.flex}>
            <BodyText muted>Liabilities</BodyText>
            <Text style={[styles.total, { color: colors.text }]}>
              {money(current.liabilitiesMinor)}
            </Text>
          </View>
        </View>
      </Card>
      <View style={uiStyles.between}>
        <SectionTitle>Your items</SectionTitle>
        <AppButton
          label="Insights"
          variant="ghost"
          onPress={() => router.push("/net-worth-insights")}
        />
      </View>
      {(["asset", "liability"] as const).map((kind) => {
        const items = active.filter((item) => item.kind === kind);
        if (!items.length) return null;
        const categoryIds = [...new Set(items.map((item) => item.categoryId))];
        return (
          <Card key={kind}>
            <SectionTitle>
              {kind === "asset" ? "Assets" : "Liabilities"}
            </SectionTitle>
            {categoryIds.map((categoryId) => {
              const categoryItems = items.filter(
                (item) => item.categoryId === categoryId,
              );
              return (
                <View key={categoryId}>
                  <View
                    style={[
                      uiStyles.between,
                      {
                        borderBottomWidth: 1,
                        borderBottomColor: colors.border,
                        paddingBottom: 10,
                      },
                    ]}
                  >
                    <BodyText muted>{categoryItems[0].categoryName}</BodyText>
                    <BodyText muted>
                      {money(
                        categoryItems.reduce(
                          (sum, item) => sum + item.currentValueMinor,
                          0,
                        ),
                      )}
                    </BodyText>
                  </View>
                  {categoryItems.map((item) => (
                    <NetWorthItemRow
                      key={item.id}
                      item={item}
                      currency={appProfile.baseCurrency}
                      locale={appProfile.locale}
                      onPress={() => openItem(item.id)}
                    />
                  ))}
                </View>
              );
            })}
          </Card>
        );
      })}
      <QueryError queries={[goal]} />
      {goal.data ? (
        <Card>
          <View style={uiStyles.between}>
            <SectionTitle>
              {goal.data.state === "achieved"
                ? "Goal achieved"
                : goal.data.state === "overdue"
                  ? "Goal overdue"
                  : "Your next milestone"}
            </SectionTitle>
            <AppButton
              label="Edit"
              variant="ghost"
              onPress={() => router.push("/net-worth-goal")}
            />
          </View>
          <View style={uiStyles.between}>
            <Text style={[styles.total, { color: colors.text }]}>
              {money(goal.data.goal.targetAmountMinor)}
            </Text>
            <BodyText>{Math.round(goal.data.progress * 100)}%</BodyText>
          </View>
          <ProgressBar
            progress={goal.data.progress}
            color={
              goal.data.state === "overdue" ? colors.warning : colors.primary
            }
            accessibilityLabel="Net-worth goal progress"
          />
          {goal.data.remainingMinor > 0 ? (
            <BodyText muted>
              {money(goal.data.remainingMinor)} remaining
              {goal.data.goal.targetOn
                ? " · " +
                  displayDate(goal.data.goal.targetOn, appProfile.locale)
                : ""}
            </BodyText>
          ) : null}
          {goal.data.requiredMonthlyMinor !== null ? (
            <BodyText muted>
              Required pace: {money(goal.data.requiredMonthlyMinor)} per month
            </BodyText>
          ) : null}
        </Card>
      ) : !goal.isError && !goal.isPending ? (
        <AppButton
          label="Set a net-worth goal"
          variant="secondary"
          onPress={() => router.push("/net-worth-goal")}
        />
      ) : null}
      {archived.length ? (
        <Card>
          <Disclosure title={"Archived items · " + archived.length}>
            {archived.map((item) => (
              <NetWorthItemRow
                key={item.id}
                item={item}
                currency={appProfile.baseCurrency}
                locale={appProfile.locale}
                onPress={() => openItem(item.id)}
              />
            ))}
          </Disclosure>
        </Card>
      ) : null}
    </Screen>
  );
}
const styles = StyleSheet.create({
  balance: {
    fontSize: 36,
    fontWeight: "600",
    letterSpacing: -1,
    fontVariant: ["tabular-nums"],
  },
  total: { fontSize: 19, fontWeight: "600", fontVariant: ["tabular-nums"] },
  totals: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 16,
    paddingTop: 18,
    borderTopWidth: 1,
  },
});
