import { Suspense } from "react";
import { ActivityIndicator, View } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { SQLiteProvider } from "expo-sqlite";
import { StatusBar } from "expo-status-bar";

import { DATABASE_NAME, initializeDatabase } from "@/db/database";
import { AppThemeProvider, useAppTheme } from "@/shared/theme";
import { ChartPreferencesProvider } from "@/features/net-worth/chart-preferences";
import { BankSyncProvider } from "@/features/banking/provider";
import { DiscretionaryWidgetProvider } from "@/features/banking/widget-provider";
import { ReviewReminderProvider } from "@/features/reminders/provider";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, retry: 1 },
    mutations: { retry: 0 },
  },
});

function Navigator() {
  const { colors, isDark } = useAppTheme();
  return (
    <>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.surface },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen
          name="bank-accounts"
          options={{ title: "Bank accounts" }}
        />
        <Stack.Screen
          name="bank-transaction"
          options={{ title: "Transaction details" }}
        />
        <Stack.Screen
          name="transaction-rules"
          options={{ title: "Aggregate exclusion rules" }}
        />
        <Stack.Screen
          name="discretionary-rules"
          options={{ title: "Discretionary rules" }}
        />
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="transaction"
          options={{ title: "Transaction", presentation: "modal" }}
        />
        <Stack.Screen
          name="net-worth-item"
          options={{ title: "Net-worth item", presentation: "modal" }}
        />
        <Stack.Screen
          name="net-worth-value"
          options={{ title: "Value update", presentation: "modal" }}
        />
        <Stack.Screen
          name="category-manager"
          options={{ title: "Categories", presentation: "modal" }}
        />
        <Stack.Screen
          name="expenditure-insights"
          options={{ title: "Expenditure insights" }}
        />
        <Stack.Screen
          name="budget"
          options={{ title: "Monthly budgets", presentation: "modal" }}
        />
        <Stack.Screen
          name="net-worth-insights"
          options={{ title: "Net-worth insights" }}
        />
        <Stack.Screen
          name="net-worth-goal"
          options={{ title: "Net-worth goal", presentation: "modal" }}
        />
      </Stack>
      <StatusBar style={isDark ? "light" : "dark"} />
    </>
  );
}

export default function RootLayout() {
  return (
    <Suspense
      fallback={
        <View
          style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
        >
          <ActivityIndicator />
        </View>
      }
    >
      <SQLiteProvider
        databaseName={DATABASE_NAME}
        onInit={initializeDatabase}
        useSuspense
      >
        <QueryClientProvider client={queryClient}>
          <AppThemeProvider>
            <DiscretionaryWidgetProvider />
            <ReviewReminderProvider>
              <BankSyncProvider>
                <ChartPreferencesProvider>
                  <Navigator />
                </ChartPreferencesProvider>
              </BankSyncProvider>
            </ReviewReminderProvider>
          </AppThemeProvider>
        </QueryClientProvider>
      </SQLiteProvider>
    </Suspense>
  );
}
