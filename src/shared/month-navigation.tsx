import { Pressable, View } from "react-native";
import { monthLabel, shiftMonth } from "./dates";
import { Icon } from "./icons";
import { useAppTheme } from "./theme";
import { SectionTitle } from "./ui";
export function MonthNavigation({
  month,
  locale,
  onChange,
}: {
  month: string;
  locale: string;
  onChange: (month: string) => void;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Previous month"
        onPress={() => onChange(shiftMonth(month, -1))}
        style={({ pressed }) => ({
          minWidth: 48,
          minHeight: 48,
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Icon name="chevron-left" color={colors.primary} />
      </Pressable>
      <View style={{ flex: 1, alignItems: "center" }}>
        <SectionTitle>{monthLabel(month, locale)}</SectionTitle>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Next month"
        onPress={() => onChange(shiftMonth(month, 1))}
        style={({ pressed }) => ({
          minWidth: 48,
          minHeight: 48,
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Icon name="chevron-right" color={colors.primary} />
      </Pressable>
    </View>
  );
}
