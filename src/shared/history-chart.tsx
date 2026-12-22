import { useRef, useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from "react-native";
import Svg, { Circle, Line, Polyline, Text as SvgText } from "react-native-svg";
import {
  axisMoneyLabels,
  carriedPointIndex,
  chartDomain,
  dateFraction,
  dateOrdinal,
  type ScaleMode,
} from "./chart-math";
import { displayDate, shiftLocalDateDays } from "./dates";
import { formatMoney } from "./money";
import { Icon } from "./icons";
import { useAppTheme } from "./theme";
import { BodyText, uiStyles } from "./ui";

export interface HistoryChartPoint {
  date: string;
  values: number[];
}
export function HistoryChart({
  points,
  series,
  currency,
  locale,
  scale = "auto",
}: {
  points: HistoryChartPoint[];
  series: { label: string; color: string }[];
  currency: string;
  locale: string;
  scale?: ScaleMode;
}) {
  // Reset inspection when the available period changes; updates within it preserve the selected date.
  return (
    <HistoryPlot
      key={`${points[0]?.date}/${points.at(-1)?.date}`}
      points={points}
      series={series}
      currency={currency}
      locale={locale}
      scale={scale}
    />
  );
}

function HistoryPlot({
  points,
  series,
  currency,
  locale,
  scale,
}: {
  points: HistoryChartPoint[];
  series: { label: string; color: string }[];
  currency: string;
  locale: string;
  scale: ScaleMode;
}) {
  const { colors } = useAppTheme();
  const [width, setWidth] = useState(300);
  const [selected, setSelected] = useState<string | null>(null);
  const touch = useRef({ x: 0, y: 0 });
  if (!points.length) return <BodyText muted>No recorded values yet.</BodyText>;
  const from = points[0].date,
    to = points[points.length - 1].date;
  const date = selected && selected >= from && selected <= to ? selected : to;
  const selectedPoint =
    points[
      carriedPointIndex(
        points.map((point) => point.date),
        date,
      )
    ];
  const values = points.flatMap((point) => point.values);
  const domain = chartDomain(values, scale);
  const labels = axisMoneyLabels(domain.ticks, currency, locale);
  const left = Math.min(
    width * 0.36,
    Math.max(56, ...labels.map((label) => label.length * 6.3 + 10)),
  );
  const right = width - 8,
    top = 12,
    bottom = 172;
  const x = (day: string) =>
    left + dateFraction(day, from, to) * (right - left);
  const y = (value: number) =>
    bottom -
    ((value - domain.min) / (domain.max - domain.min)) * (bottom - top);
  function select(event: GestureResponderEvent) {
    const fraction = Math.min(
      1,
      Math.max(0, (event.nativeEvent.locationX - left) / (right - left)),
    );
    setSelected(
      shiftLocalDateDays(
        from,
        Math.round(fraction * (dateOrdinal(to) - dateOrdinal(from))),
      ),
    );
  }
  const flat = series.every((_, index) =>
    points.every((point) => point.values[index] === points[0].values[index]),
  );
  return (
    <View
      style={{ gap: 12 }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <View
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={`${displayDate(date, locale)}. ${series.map((item, index) => `${item.label} ${formatMoney(selectedPoint.values[index], currency, locale)}`).join(". ")}`}
        style={{ gap: 6 }}
      >
        <BodyText muted>{displayDate(date, locale)}</BodyText>
        {series.map((item, index) => (
          <View key={item.label} style={uiStyles.between}>
            <View style={uiStyles.row}>
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: item.color,
                }}
              />
              <BodyText muted>{item.label}</BodyText>
            </View>
            <Text
              style={{
                color: colors.text,
                fontSize: 17,
                fontWeight: "600",
                fontVariant: ["tabular-nums"],
                flexShrink: 1,
              }}
            >
              {formatMoney(selectedPoint.values[index], currency, locale)}
            </Text>
          </View>
        ))}
      </View>
      <View
        onTouchStart={(event) => {
          touch.current = {
            x: event.nativeEvent.pageX,
            y: event.nativeEvent.pageY,
          };
        }}
        onTouchEnd={(event) => {
          if (Math.abs(event.nativeEvent.pageY - touch.current.y) < 12)
            select(event);
        }}
        onMoveShouldSetResponder={(event) =>
          Math.abs(event.nativeEvent.pageX - touch.current.x) > 8 &&
          Math.abs(event.nativeEvent.pageX - touch.current.x) >
            Math.abs(event.nativeEvent.pageY - touch.current.y)
        }
        onResponderGrant={select}
        onResponderMove={select}
        onResponderTerminationRequest={() => true}
      >
        <Svg
          accessible={Platform.OS === "web" ? undefined : false}
          width={width}
          height={188}
          viewBox={`0 0 ${width} 188`}
        >
          {domain.ticks.map((tick, index) => (
            <ViewlessTick
              key={tick}
              tick={tick}
              label={labels[index]}
              left={left}
              right={right}
              y={y(tick)}
              color={colors.muted}
              border={colors.border}
            />
          ))}
          <Line
            x1={x(date)}
            x2={x(date)}
            y1={top}
            y2={bottom}
            stroke={colors.muted}
            strokeDasharray="3 4"
            opacity={0.6}
          />
          {series.map((item, index) => {
            const path = points
              .flatMap((point, pointIndex) =>
                pointIndex === 0
                  ? [`${x(point.date)},${y(point.values[index])}`]
                  : [
                      `${x(point.date)},${y(points[pointIndex - 1].values[index])}`,
                      `${x(point.date)},${y(point.values[index])}`,
                    ],
              )
              .join(" ");
            return (
              <Polyline
                key={item.label}
                points={path}
                fill="none"
                stroke={item.color}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}
          {series.map((item, index) => (
            <Circle
              key={item.label}
              cx={x(date)}
              cy={y(selectedPoint.values[index])}
              r={4}
              fill={item.color}
              stroke={colors.surface}
              strokeWidth={2}
            />
          ))}
        </Svg>
      </View>
      <View style={uiStyles.between}>
        <Text style={{ fontSize: 11, color: colors.muted }}>
          {displayDate(from, locale)}
        </Text>
        <Text style={{ fontSize: 11, color: colors.muted }}>
          {displayDate(to, locale)}
        </Text>
      </View>
      <View style={uiStyles.between}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous day"
          disabled={date <= from}
          accessibilityState={{ disabled: date <= from }}
          onPress={() => setSelected(shiftLocalDateDays(date, -1))}
          style={styles.step}
        >
          <Icon
            name="chevron-left"
            color={date <= from ? colors.border : colors.primary}
          />
        </Pressable>
        <Text
          style={{
            color: colors.muted,
            fontSize: 12,
            flex: 1,
            textAlign: "center",
          }}
        >
          {flat
            ? "No recorded change in this period"
            : "Tap or slide to explore"}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next day"
          disabled={date >= to}
          accessibilityState={{ disabled: date >= to }}
          onPress={() => setSelected(shiftLocalDateDays(date, 1))}
          style={styles.step}
        >
          <Icon
            name="chevron-right"
            color={date >= to ? colors.border : colors.primary}
          />
        </Pressable>
      </View>
    </View>
  );
}

function ViewlessTick({
  tick,
  label,
  left,
  right,
  y,
  color,
  border,
}: {
  tick: number;
  label: string;
  left: number;
  right: number;
  y: number;
  color: string;
  border: string;
}) {
  return (
    <>
      <Line
        x1={left}
        x2={right}
        y1={y}
        y2={y}
        stroke={tick === 0 ? color : border}
        strokeDasharray={tick === 0 ? undefined : "2 4"}
      />
      <SvgText
        x={left - 8}
        y={y + 4}
        textAnchor="end"
        fill={color}
        fontSize={11}
      >
        {label}
      </SvgText>
    </>
  );
}
const styles = StyleSheet.create({
  step: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
});
