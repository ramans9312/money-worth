import type { PropsWithChildren } from "react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";
import { useSQLiteContext } from "expo-sqlite";

import {
  getThemePreference,
  setThemePreference,
} from "@/features/settings/repository";
import type { ThemePreference } from "./models";

const lightColors = {
  background: "#F5F6F5",
  surface: "#FFFFFF",
  elevated: "#EEF1EF",
  text: "#19241F",
  muted: "#5C6B63",
  border: "#E1E7E3",
  primary: "#137A52",
  primarySoft: "#D9F3E7",
  income: "#0F8A5F",
  expense: "#D24B40",
  warning: "#A66B00",
  danger: "#C9362B",
  white: "#FFFFFF",
  onPrimary: "#FFFFFF",
  onDanger: "#FFFFFF",
};

const darkColors = {
  background: "#111614",
  surface: "#1B211E",
  elevated: "#252D28",
  text: "#EFF7F2",
  muted: "#9EB0A6",
  border: "#354139",
  primary: "#55D69E",
  primarySoft: "#173F2F",
  income: "#55D69E",
  expense: "#FF8D83",
  warning: "#E6B95C",
  danger: "#FF8D83",
  white: "#FFFFFF",
  onPrimary: "#10251A",
  onDanger: "#35110E",
};

export type AppColors = typeof lightColors;

interface ThemeContextValue {
  colors: AppColors;
  preference: ThemePreference;
  isDark: boolean;
  updatePreference: (preference: ThemePreference) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue>({
  colors: lightColors,
  preference: "system",
  isDark: false,
  updatePreference: async () => undefined,
});

export function AppThemeProvider({ children }: PropsWithChildren) {
  const db = useSQLiteContext();
  const systemScheme = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference>("system");

  useEffect(() => {
    getThemePreference(db)
      .then(setPreference)
      .catch(() => setPreference("system"));
  }, [db]);

  const isDark =
    preference === "dark" ||
    (preference === "system" && systemScheme === "dark");
  const value = useMemo<ThemeContextValue>(
    () => ({
      colors: isDark ? darkColors : lightColors,
      preference,
      isDark,
      updatePreference: async (next) => {
        await setThemePreference(db, next);
        setPreference(next);
      },
    }),
    [db, isDark, preference],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useAppTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
