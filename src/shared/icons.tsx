import Svg, { Path, Rect, Circle } from "react-native-svg";
import type { ColorValue } from "react-native";

export type IconName =
  | "month"
  | "entries"
  | "net-worth"
  | "settings"
  | "calendar"
  | "chevron-down"
  | "chevron-right"
  | "chevron-left"
  | "plus"
  | "filter"
  | "check"
  | "clock";

export function Icon({
  name,
  color,
  size = 22,
}: {
  name: IconName;
  color: ColorValue;
  size?: number;
}) {
  const paths: Partial<Record<IconName, string>> = {
    "net-worth": "M3 17l6-6 4 4 8-10M15 5h6v6",
    entries: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
    "chevron-down": "M6 9l6 6 6-6",
    "chevron-right": "M9 5l7 7-7 7",
    "chevron-left": "M15 5l-7 7 7 7",
    plus: "M12 5v14M5 12h14",
    filter: "M4 6h16M7 12h10M10 18h4",
    check: "M5 12l4 4L19 6",
    settings: "M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z",
  };
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === "calendar" || name === "month" ? (
        <>
          <Rect x={3} y={5} width={18} height={16} rx={3} />
          <Path d="M7 3v4M17 3v4M3 11h18M7 15h3M14 15h3" />
        </>
      ) : name === "clock" ? (
        <>
          <Circle cx={12} cy={12} r={9} />
          <Path d="M12 7v5l3 2" />
        </>
      ) : (
        <Path d={paths[name]} />
      )}
      {name === "settings" ? <Circle cx={12} cy={12} r={3} /> : null}
    </Svg>
  );
}
