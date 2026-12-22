import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { getNetWorthInsights } from "@/features/net-worth/repository";
import { getAppProfile } from "@/features/settings/repository";
import { DonutChart } from "@/shared/charts";
import { HistoryChart } from "@/shared/history-chart";
import { HistoryControls } from "@/features/net-worth/components";
import { useChartPreferences } from "@/features/net-worth/chart-preferences";
import { formatPercentChange } from "@/shared/chart-math";
import { displayDate } from "@/shared/dates";
import { formatCompactMoney, formatMoney } from "@/shared/money";
import { queryKeys } from "@/shared/query-keys";
import { useAppTheme } from "@/shared/theme";
import {
  BodyText,
  Card,
  ChoiceChips,
  EmptyState,
  LoadingState,
  QueryError,
  SegmentedControl,
  Screen,
  SectionTitle,
  uiStyles,
} from "@/shared/ui";

type SeriesMode = "net-worth" | "assets" | "liabilities" | "all";
type AllocationMode = "assets" | "liabilities";

export default function NetWorthInsightsScreen() {
  const { range, scale } = useChartPreferences();
  const [seriesMode, setSeriesMode] = useState<SeriesMode>("net-worth");
  const [allocationMode, setAllocationMode] =
    useState<AllocationMode>("assets");
  const db = useSQLiteContext();
  const router = useRouter();
  const { colors } = useAppTheme();
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const insights = useQuery({
    queryKey: queryKeys.netWorthInsights(range),
    queryFn: () => getNetWorthInsights(db, range),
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
  const chartSeries =
    seriesMode === "all"
      ? [
          {
            key: "netWorthMinor" as const,
            label: "Net worth",
            color: colors.primary,
          },
          {
            key: "assetsMinor" as const,
            label: "Assets",
            color: colors.income,
          },
          {
            key: "liabilitiesMinor" as const,
            label: "Liabilities",
            color: colors.expense,
          },
        ]
      : seriesMode === "assets"
        ? [
            {
              key: "assetsMinor" as const,
              label: "Assets",
              color: colors.income,
            },
          ]
        : seriesMode === "liabilities"
          ? [
              {
                key: "liabilitiesMinor" as const,
                label: "Liabilities",
                color: colors.expense,
              },
            ]
          : [
              {
                key: "netWorthMinor" as const,
                label: "Net worth",
                color: colors.primary,
              },
            ];
  const allocation =
    allocationMode === "assets"
      ? data.assetAllocation
      : data.liabilityAllocation;

  return (
    <Screen safeTop={false}>
      <HistoryControls />
      <Card>
        <BodyText muted>
          {data.sinceFirstRecord ? "Since first record" : "Period change"} ·{" "}
          {displayDate(data.from, appProfile.locale)} –{" "}
          {displayDate(data.to, appProfile.locale)}
        </BodyText>
        <Text
          style={[
            styles.change,
            { color: data.changeMinor >= 0 ? colors.income : colors.expense },
          ]}
        >
          {data.changeMinor >= 0 ? "+" : ""}
          {money(data.changeMinor)}
        </Text>
        <BodyText muted>
          {formatPercentChange(data.changePercent, appProfile.locale)}
          {data.changePercent === null
            ? " · zero starting balance"
            : data.start.netWorthMinor < 0
              ? " · relative to the absolute starting balance"
              : ""}
        </BodyText>
        <View style={uiStyles.between}>
          <BodyText>Assets</BodyText>
          <BodyText>{money(data.end.assetsMinor)}</BodyText>
        </View>
        <View style={uiStyles.between}>
          <BodyText>Liabilities</BodyText>
          <BodyText>{money(data.end.liabilitiesMinor)}</BodyText>
        </View>
      </Card>

      <SectionTitle>History</SectionTitle>
      <SegmentedControl
        value={seriesMode}
        onChange={setSeriesMode}
        options={[
          { value: "net-worth", label: "Net worth" },
          { value: "assets", label: "Assets" },
          { value: "liabilities", label: "Liabilities" },
          { value: "all", label: "All" },
        ]}
      />
      <Card>
        <BodyText muted>
          Values change only on the dates you recorded an update.
        </BodyText>
        <HistoryChart
          points={data.history.map((point) => ({
            date: point.date,
            values: chartSeries.map((series) => point[series.key]),
          }))}
          series={chartSeries.map(({ label, color }) => ({ label, color }))}
          currency={appProfile.baseCurrency}
          locale={appProfile.locale}
          scale={scale}
        />
      </Card>

      <View style={uiStyles.between}>
        <SectionTitle>Current allocation</SectionTitle>
        <ChoiceChips
          value={allocationMode}
          onChange={setAllocationMode}
          options={[
            { value: "assets", label: "Assets" },
            { value: "liabilities", label: "Liabilities" },
          ]}
        />
      </View>
      <Card>
        <DonutChart
          slices={allocation.map((item) => ({
            label: item.name,
            color: item.color,
            value: item.amountMinor,
          }))}
          formatValue={compactMoney}
          emptyText={`No active ${allocationMode} to display.`}
        />
      </Card>

      <SectionTitle>Drivers of change</SectionTitle>
      <Card>
        {data.contributions.length === 0 ? (
          <EmptyState
            title="No change in this period"
            detail="Value updates and archive or restore events will appear here."
          />
        ) : (
          data.contributions.map((item) => (
            <View key={item.itemId} style={uiStyles.between}>
              <View style={uiStyles.row}>
                <View
                  style={[styles.dot, { backgroundColor: item.categoryColor }]}
                />
                <View>
                  <BodyText>{item.name}</BodyText>
                  <BodyText muted>
                    {item.kind === "asset" ? "Asset" : "Liability"}
                  </BodyText>
                </View>
              </View>
              <Text
                style={{
                  color: item.changeMinor >= 0 ? colors.income : colors.expense,
                  fontWeight: "800",
                }}
              >
                {item.changeMinor >= 0 ? "+" : ""}
                {money(item.changeMinor)}
              </Text>
            </View>
          ))
        )}
      </Card>

      <SectionTitle>Values needing attention</SectionTitle>
      <Card>
        {data.staleItems.length === 0 ? (
          <BodyText muted>
            All active values were updated within 90 days.
          </BodyText>
        ) : (
          data.staleItems.map((item) => (
            <Text
              accessibilityRole="button"
              key={item.itemId}
              onPress={() =>
                router.push({
                  pathname: "/net-worth-item",
                  params: { id: item.itemId },
                })
              }
              style={[styles.staleLink, { color: colors.warning }]}
            >
              {item.name} · {item.daysSinceUpdate} days since update
            </Text>
          ))
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  change: { fontSize: 30, fontWeight: "800" },
  dot: { width: 10, height: 10, borderRadius: 5 },
  staleLink: { fontSize: 15, lineHeight: 22, fontWeight: "700" },
});
