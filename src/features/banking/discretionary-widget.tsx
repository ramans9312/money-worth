"use no memo";

import { FlexWidget, SvgWidget, TextWidget } from "react-native-android-widget";
import {
  DISCRETIONARY_WIDGET_URI,
  discretionaryWidgetModel,
  type DiscretionaryWidgetData,
} from "./widget-data";

type Color = `#${string}`;

function BudgetRow({
  label,
  value,
  progress,
  width,
  color,
  text,
  muted,
  track,
  textHeight,
  barHeight,
  barMargin,
}: {
  label: string;
  value: string;
  progress: number;
  width: number;
  color: Color;
  text: Color;
  muted: Color;
  track: Color;
  textHeight: number;
  barHeight: number;
  barMargin: number;
}) {
  "use no memo";
  return (
    <FlexWidget style={{ width: "match_parent" }}>
      <FlexWidget
        style={{
          flexDirection: "row",
          width: "match_parent",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <TextWidget
          text={label}
          maxLines={1}
          style={{
            width: width * 0.24,
            height: textHeight,
            fontSize: 12,
            color: muted,
            adjustsFontSizeToFit: true,
          }}
        />
        <TextWidget
          text={value}
          maxLines={1}
          style={{
            width: width * 0.76,
            height: textHeight,
            fontSize: 13,
            fontWeight: "500",
            textAlign: "right",
            color: text,
            adjustsFontSizeToFit: true,
          }}
        />
      </FlexWidget>
      <SvgWidget
        svg={`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${barHeight}"><rect width="${width}" height="${barHeight}" rx="${barHeight / 2}" fill="${track}"/><rect width="${width * progress}" height="${barHeight}" rx="${barHeight / 2}" fill="${color}"/></svg>`}
        style={{ width, height: barHeight, marginTop: barMargin }}
      />
    </FlexWidget>
  );
}

// Widget functions run without a mounted React tree, including in headless JS.
export function DiscretionaryWidget({
  data,
  dark,
  width,
  height = 80,
  unavailable = false,
}: {
  data: DiscretionaryWidgetData | null;
  dark: boolean;
  width: number;
  height?: number;
  unavailable?: boolean;
}) {
  "use no memo";
  const colors = dark
    ? ({
        surface: "#1B211E",
        text: "#EFF7F2",
        muted: "#9EB0A6",
        monthly: "#82A995",
        daily: "#55D69E",
        expense: "#FF8D83",
        track: "#354139",
      } as const)
    : ({
        surface: "#F7F9F7",
        text: "#19241F",
        muted: "#65746B",
        monthly: "#8BAA99",
        daily: "#137A52",
        expense: "#D24B40",
        track: "#E1E7E3",
      } as const);
  const model = data ? discretionaryWidgetModel(data) : null;
  const barWidth = Math.max(1, width - 32);
  // Launchers retain old spans and report different single-row heights. Keep
  // the visible card compact in a tall slot, while fitting even a 40dp row.
  const cardHeight = Math.min(80, height > 0 ? height : 80);
  const compact = cardHeight < 72;
  const paddingVertical = compact ? 2 : 8;
  const rowGap = compact ? 2 : 8;
  const barHeight = compact ? 2 : 4;
  const barMargin = compact ? 1 : 3;
  const textHeight = Math.max(
    1,
    Math.min(
      20,
      Math.floor((cardHeight - paddingVertical * 2 - rowGap) / 2) -
        barHeight -
        barMargin,
    ),
  );
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: DISCRETIONARY_WIDGET_URI }}
      accessibilityLabel={
        model?.accessibilityLabel ??
        "MoneyWorth discretionary spending. Open the app to load your budget."
      }
      style={{
        width: "match_parent",
        height: "match_parent",
        justifyContent: "center",
      }}
    >
      <FlexWidget
        style={{
          width: "match_parent",
          height: cardHeight,
          paddingHorizontal: 16,
          paddingVertical,
          borderRadius: 20,
          backgroundColor: colors.surface,
          justifyContent: "center",
          flexGap: rowGap,
        }}
      >
        {model ? (
          <BudgetRow
            label="Month"
            value={model.monthly}
            progress={model.progress}
            width={barWidth}
            color={model.overBudget ? colors.expense : colors.monthly}
            text={model.overBudget ? colors.expense : colors.text}
            muted={colors.muted}
            track={colors.track}
            textHeight={textHeight}
            barHeight={barHeight}
            barMargin={barMargin}
          />
        ) : (
          <TextWidget
            text="Discretionary"
            maxLines={1}
            style={{
              height: textHeight,
              fontSize: 12,
              fontWeight: "500",
              color: colors.text,
              adjustsFontSizeToFit: true,
            }}
          />
        )}
        {model ? (
          <BudgetRow
            label="Today"
            value={model.today}
            progress={model.dailyProgress}
            width={barWidth}
            color={model.todayOver ? colors.expense : colors.daily}
            text={model.todayOver ? colors.expense : colors.text}
            muted={colors.muted}
            track={colors.track}
            textHeight={textHeight}
            barHeight={barHeight}
            barMargin={barMargin}
          />
        ) : (
          <TextWidget
            text={
              unavailable
                ? "Open MoneyWorth to refresh your budget"
                : "Open MoneyWorth to set up your budget"
            }
            maxLines={1}
            style={{
              height: textHeight,
              width: "match_parent",
              fontSize: 12,
              color: colors.muted,
              adjustsFontSizeToFit: true,
            }}
          />
        )}
      </FlexWidget>
    </FlexWidget>
  );
}
