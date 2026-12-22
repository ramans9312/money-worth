import { Pressable, StyleSheet, Text, View } from "react-native";
import type { NetWorthItem, PortfolioHistoryPoint } from "@/shared/models";
import { formatMoney } from "@/shared/money";
import { useAppTheme } from "@/shared/theme";
import { HistoryChart } from "@/shared/history-chart";
import { Icon } from "@/shared/icons";
import { SegmentedControl, uiStyles } from "@/shared/ui";
import { historyRanges, useChartPreferences } from "./chart-preferences";

export function NetWorthItemRow({
  item,
  currency,
  locale,
  onPress,
}: {
  item: NetWorthItem;
  currency: string;
  locale: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        item.name +
        ", " +
        formatMoney(item.currentValueMinor, currency, locale) +
        ", " +
        item.status
      }
      onPress={onPress}
      style={({ pressed }) => [styles.itemRow, { opacity: pressed ? 0.6 : 1 }]}
    >
      <View style={[styles.marker, { backgroundColor: colors.elevated }]}>
        <View
          style={{
            width: 11,
            height: 11,
            borderRadius: 6,
            backgroundColor: item.categoryColor,
          }}
        />
      </View>
      <View style={styles.itemDetails}>
        <Text style={[styles.name, { color: colors.text }]}>{item.name}</Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          {item.categoryName}
          {item.status === "archived" ? " · Archived" : ""}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end", flexShrink: 1, gap: 3 }}>
        <Text style={[styles.value, { color: colors.text }]}>
          {formatMoney(item.currentValueMinor, currency, locale)}
        </Text>
        <Icon name="chevron-right" size={14} color={colors.muted} />
      </View>
    </Pressable>
  );
}

export function HistoryControls() {
  const { range, setRange, scale, setScale } = useChartPreferences();
  const { colors } = useAppTheme();
  return (
    <View style={{ gap: 4 }}>
      <SegmentedControl
        value={range}
        onChange={setRange}
        options={historyRanges}
      />
      <View style={[uiStyles.between, { minHeight: 48 }]}>
        <Text style={{ color: colors.muted, fontSize: 12 }}>
          Recorded balance history
        </Text>
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: scale === "zero" }}
          accessibilityLabel="Include zero in chart scale"
          onPress={() => setScale(scale === "auto" ? "zero" : "auto")}
          style={{ minHeight: 48, justifyContent: "center", paddingLeft: 8 }}
        >
          <Text
            style={{ fontSize: 12, fontWeight: "600", color: colors.primary }}
          >
            {scale === "auto" ? "Auto scale" : "Includes zero"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function NetWorthChart({
  points,
  currency,
  locale,
}: {
  points: PortfolioHistoryPoint[];
  currency: string;
  locale: string;
}) {
  const { colors } = useAppTheme();
  const { scale } = useChartPreferences();
  return (
    <HistoryChart
      points={points.map((point) => ({
        date: point.date,
        values: [point.netWorthMinor],
      }))}
      series={[{ label: "Net worth", color: colors.primary }]}
      currency={currency}
      locale={locale}
      scale={scale}
    />
  );
}
const styles = StyleSheet.create({
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    minHeight: 64,
  },
  marker: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  itemDetails: { flex: 1, gap: 4 },
  name: { fontSize: 15, fontWeight: "600" },
  value: { fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] },
});
