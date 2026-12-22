import { useMemo, useState } from "react";
import {
  type GestureResponderEvent,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Svg, { Circle, Line, Polyline, Rect } from "react-native-svg";

import { useAppTheme } from "./theme";
import { BodyText } from "./ui";

export interface ChartSeries {
  label: string;
  color: string;
}

export interface LineChartPoint {
  label: string;
  values: number[];
}

export function InteractiveLineChart({
  points,
  series,
  formatValue,
  stepped = false,
  emptyText = "Add more data to build this chart.",
}: {
  points: LineChartPoint[];
  series: ChartSeries[];
  formatValue: (value: number) => string;
  stepped?: boolean;
  emptyText?: string;
}) {
  const { colors } = useAppTheme();
  const [selected, setSelected] = useState(Math.max(points.length - 1, 0));
  const [width, setWidth] = useState(1);
  const values = points.flatMap((point) => point.values);
  if (points.length === 0) return <BodyText muted>{emptyText}</BodyText>;

  const min = Math.min(...values, 0);
  const max = Math.max(...values, 0);
  const span = Math.max(max - min, 1);
  const xFor = (index: number) =>
    points.length === 1 ? 150 : 10 + (index / (points.length - 1)) * 280;
  const yFor = (value: number) => 140 - ((value - min) / span) * 120;
  const selectedIndex = Math.min(selected, points.length - 1);

  function selectFromTouch(event: GestureResponderEvent) {
    const ratio = Math.min(Math.max(event.nativeEvent.locationX / width, 0), 1);
    setSelected(Math.round(ratio * (points.length - 1)));
  }

  return (
    <View
      accessible
      accessibilityLabel={`${points[selectedIndex].label}. ${series
        .map(
          (item, index) =>
            `${item.label} ${formatValue(points[selectedIndex].values[index] ?? 0)}`,
        )
        .join(", ")}`}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onTouchEnd={selectFromTouch}
      style={styles.chart}
    >
      <View style={styles.tooltip}>
        <Text style={[styles.tooltipDate, { color: colors.text }]}>
          {points[selectedIndex].label}
        </Text>
        <View style={styles.legendRow}>
          {series.map((item, index) => (
            <View key={item.label} style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: item.color }]} />
              <Text style={[styles.legendText, { color: colors.muted }]}>
                {item.label}{" "}
                {formatValue(points[selectedIndex].values[index] ?? 0)}
              </Text>
            </View>
          ))}
        </View>
      </View>
      <Svg width="100%" height={190} viewBox="0 0 300 160">
        <Line
          x1="10"
          x2="290"
          y1={yFor(0)}
          y2={yFor(0)}
          stroke={colors.border}
          strokeWidth="1"
        />
        {series.map((item, seriesIndex) => {
          const coordinates = points.map((point, index) => ({
            x: xFor(index),
            y: yFor(point.values[seriesIndex] ?? 0),
          }));
          const plotPoints = stepped
            ? coordinates
                .flatMap((point, index) => {
                  if (index === 0) return [point];
                  const previous = coordinates[index - 1];
                  return [{ x: point.x, y: previous.y }, point];
                })
                .map((point) => `${point.x},${point.y}`)
                .join(" ")
            : coordinates.map((point) => `${point.x},${point.y}`).join(" ");
          return (
            <Polyline
              key={item.label}
              points={plotPoints}
              fill="none"
              stroke={item.color}
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          );
        })}
        {series.map((item, seriesIndex) => (
          <Circle
            key={item.label}
            cx={xFor(selectedIndex)}
            cy={yFor(points[selectedIndex].values[seriesIndex] ?? 0)}
            r="4"
            fill={item.color}
            stroke={colors.surface}
            strokeWidth="2"
          />
        ))}
      </Svg>
      <View style={styles.axisLabels}>
        <BodyText muted>{points[0].label}</BodyText>
        {points.length > 1 ? (
          <BodyText muted>{points.at(-1)?.label}</BodyText>
        ) : null}
      </View>
    </View>
  );
}

export function GroupedBarChart({
  points,
  series,
  formatValue,
}: {
  points: LineChartPoint[];
  series: ChartSeries[];
  formatValue: (value: number) => string;
}) {
  const { colors } = useAppTheme();
  const [selected, setSelected] = useState(Math.max(points.length - 1, 0));
  const [width, setWidth] = useState(1);
  const max = Math.max(...points.flatMap((point) => point.values), 1);
  const segmentWidth = 300 / Math.max(points.length, 1);
  const groupWidth = segmentWidth * 0.72;
  const barWidth = groupWidth / Math.max(series.length, 1);
  if (points.length === 0)
    return <BodyText muted>Add transactions to build this chart.</BodyText>;
  const selectedIndex = Math.min(selected, points.length - 1);

  function selectFromTouch(event: GestureResponderEvent) {
    const ratio = Math.min(Math.max(event.nativeEvent.locationX / width, 0), 1);
    setSelected(Math.min(Math.floor(ratio * points.length), points.length - 1));
  }

  return (
    <View
      accessible
      accessibilityLabel={`${points[selectedIndex].label}. ${series
        .map(
          (item, index) =>
            `${item.label} ${formatValue(points[selectedIndex].values[index] ?? 0)}`,
        )
        .join(", ")}`}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onTouchEnd={selectFromTouch}
      style={styles.chart}
    >
      <View style={styles.tooltip}>
        <Text style={[styles.tooltipDate, { color: colors.text }]}>
          {points[selectedIndex].label}
        </Text>
        <View style={styles.legendRow}>
          {series.map((item, index) => (
            <View key={item.label} style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: item.color }]} />
              <Text style={[styles.legendText, { color: colors.muted }]}>
                {item.label}{" "}
                {formatValue(points[selectedIndex].values[index] ?? 0)}
              </Text>
            </View>
          ))}
        </View>
      </View>
      <Svg width="100%" height={190} viewBox="0 0 300 160">
        <Line
          x1="0"
          x2="300"
          y1="145"
          y2="145"
          stroke={colors.border}
          strokeWidth="1"
        />
        {points.flatMap((point, pointIndex) =>
          series.map((item, seriesIndex) => {
            const value = point.values[seriesIndex] ?? 0;
            const height = (value / max) * 125;
            const x =
              pointIndex * segmentWidth +
              (segmentWidth - groupWidth) / 2 +
              seriesIndex * barWidth;
            return (
              <Rect
                key={`${point.label}-${item.label}`}
                x={x}
                y={145 - height}
                width={Math.max(barWidth - 2, 2)}
                height={height}
                rx="2"
                fill={item.color}
                opacity={pointIndex === selectedIndex ? 1 : 0.7}
              />
            );
          }),
        )}
      </Svg>
      <View style={styles.axisLabels}>
        <BodyText muted>{points[0].label}</BodyText>
        <BodyText muted>{points.at(-1)?.label}</BodyText>
      </View>
    </View>
  );
}

export interface DonutSlice {
  label: string;
  color: string;
  value: number;
}

export function DonutChart({
  slices,
  formatValue,
  emptyText = "No values to display.",
}: {
  slices: DonutSlice[];
  formatValue: (value: number) => string;
  emptyText?: string;
}) {
  const { colors } = useAppTheme();
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const circumference = 2 * Math.PI * 40;
  const rendered = useMemo(
    () =>
      slices.reduce<(DonutSlice & { length: number; offset: number })[]>(
        (result, slice) => {
          const length = total > 0 ? (slice.value / total) * circumference : 0;
          const offset = result.reduce((sum, item) => sum + item.length, 0);
          return [...result, { ...slice, length, offset }];
        },
        [],
      ),
    [circumference, slices, total],
  );
  if (total <= 0) return <BodyText muted>{emptyText}</BodyText>;

  return (
    <View style={styles.donutRow}>
      <View
        accessible
        accessibilityLabel={slices
          .map(
            (slice) =>
              `${slice.label} ${formatValue(slice.value)}, ${Math.round((slice.value / total) * 100)} percent`,
          )
          .join(". ")}
        style={styles.donut}
      >
        <Svg width={150} height={150} viewBox="0 0 100 100">
          <Circle
            cx="50"
            cy="50"
            r="40"
            fill="none"
            stroke={colors.elevated}
            strokeWidth="14"
          />
          {rendered.map((slice) => (
            <Circle
              key={slice.label}
              cx="50"
              cy="50"
              r="40"
              fill="none"
              stroke={slice.color}
              strokeWidth="14"
              strokeDasharray={`${slice.length} ${circumference}`}
              strokeDashoffset={-slice.offset}
              strokeLinecap="butt"
              transform="rotate(-90 50 50)"
            />
          ))}
        </Svg>
        <View pointerEvents="none" style={styles.donutCenter}>
          <Text style={[styles.donutTotal, { color: colors.text }]}>
            {formatValue(total)}
          </Text>
        </View>
      </View>
      <View style={styles.donutLegend}>
        {slices.map((slice) => (
          <View key={slice.label} style={styles.legendItem}>
            <View style={[styles.dot, { backgroundColor: slice.color }]} />
            <View style={styles.legendCopy}>
              <Text style={[styles.legendText, { color: colors.text }]}>
                {slice.label}
              </Text>
              <Text style={[styles.legendText, { color: colors.muted }]}>
                {formatValue(slice.value)} ·{" "}
                {Math.round((slice.value / total) * 100)}%
              </Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

export function ProgressBar({
  progress,
  color,
  accessibilityLabel,
}: {
  progress: number;
  color: string;
  accessibilityLabel: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
      style={[styles.progressTrack, { backgroundColor: colors.elevated }]}
    >
      <View
        style={[
          styles.progressFill,
          {
            backgroundColor: color,
            width: `${Math.min(Math.max(progress, 0), 1) * 100}%`,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { gap: 2 },
  tooltip: { gap: 5 },
  tooltipDate: { fontSize: 14, fontWeight: "700" },
  legendRow: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendText: { fontSize: 12, lineHeight: 17 },
  legendCopy: { flex: 1 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  axisLabels: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: -20,
  },
  donutRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  donut: { width: 150, height: 150, alignItems: "center" },
  donutCenter: {
    position: "absolute",
    inset: 0,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 38,
  },
  donutTotal: { fontSize: 12, fontWeight: "800", textAlign: "center" },
  donutLegend: { flex: 1, gap: 9 },
  progressTrack: { height: 10, borderRadius: 5, overflow: "hidden" },
  progressFill: { height: 10, borderRadius: 5 },
});
