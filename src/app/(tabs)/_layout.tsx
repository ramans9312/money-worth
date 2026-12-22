import { Tabs } from "expo-router";
import { Icon, type IconName } from "@/shared/icons";

import { useAppTheme } from "@/shared/theme";

const icons: Record<string, IconName> = {
  month: "month",
  entries: "entries",
  "net-worth": "net-worth",
  settings: "settings",
};

export default function TabLayout() {
  const { colors } = useAppTheme();
  return (
    <Tabs
      initialRouteName="month"
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
        },
        tabBarIcon: ({ color }) => (
          <Icon name={icons[route.name]} color={color} />
        ),
      })}
    >
      <Tabs.Screen name="month" options={{ title: "Month" }} />
      <Tabs.Screen name="entries" options={{ title: "Entries" }} />
      <Tabs.Screen name="net-worth" options={{ title: "Net worth" }} />
      <Tabs.Screen name="settings" options={{ title: "Settings" }} />
    </Tabs>
  );
}
