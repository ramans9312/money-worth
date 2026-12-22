import { useEffect, useState } from "react";
import { DiscretionaryBudgetEditor } from "@/features/banking/discretionary-panel";
import { Alert, StyleSheet, Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import { listCategories } from "@/features/categories/repository";
import {
  copyMonthBudgets,
  listMonthBudgets,
  replaceMonthBudgets,
} from "@/features/expenditure/repository";
import { getAppProfile } from "@/features/settings/repository";
import { currentMonth, shiftMonth } from "@/shared/dates";
import { MonthNavigation } from "@/shared/month-navigation";
import { minorToInput, parseMoneyToMinor } from "@/shared/money";
import { queryKeys } from "@/shared/query-keys";
import { useAppTheme } from "@/shared/theme";
import {
  AppButton,
  BodyText,
  Card,
  Field,
  LoadingState,
  QueryError,
  Screen,
  SectionTitle,
  uiStyles,
} from "@/shared/ui";

export default function BudgetScreen() {
  const params = useLocalSearchParams<{ month?: string }>();
  const [month, setMonth] = useState(params.month ?? currentMonth());
  const [overall, setOverall] = useState("");
  const [categoryValues, setCategoryValues] = useState<Record<string, string>>(
    {},
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const db = useSQLiteContext();
  const queryClient = useQueryClient();
  const { colors } = useAppTheme();
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const categories = useQuery({
    queryKey: queryKeys.transactionCategories("expense"),
    queryFn: () => listCategories(db, "transaction", "expense"),
  });
  const budgets = useQuery({
    queryKey: queryKeys.monthBudgets(month),
    queryFn: () => listMonthBudgets(db, month),
  });

  useEffect(() => {
    if (!budgets.data) return;
    const overallBudget = budgets.data.find((item) => item.scope === "overall");
    const timer = setTimeout(() => {
      setOverall(overallBudget ? minorToInput(overallBudget.amountMinor) : "");
      setCategoryValues(
        Object.fromEntries(
          budgets.data
            .filter(
              (item): item is typeof item & { categoryId: string } =>
                item.scope === "category" && Boolean(item.categoryId),
            )
            .map((item) => [item.categoryId, minorToInput(item.amountMinor)]),
        ),
      );
    }, 0);
    return () => clearTimeout(timer);
  }, [budgets.data]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["budgets"] }),
      queryClient.invalidateQueries({ queryKey: ["expenditure-insights"] }),
    ]);
  }

  async function save() {
    setError(null);
    const overallMinor = overall.trim() ? parseMoneyToMinor(overall) : null;
    if (overall.trim() && overallMinor === null) {
      setError("Enter a positive overall budget with at most two decimals.");
      return;
    }
    const parsedCategories: { categoryId: string; amountMinor: number }[] = [];
    for (const [categoryId, value] of Object.entries(categoryValues)) {
      if (!value.trim()) continue;
      const amountMinor = parseMoneyToMinor(value);
      if (amountMinor === null) {
        const category = categories.data?.find(
          (item) => item.id === categoryId,
        );
        setError(
          `Enter a valid budget for ${category?.name ?? "the category"}.`,
        );
        return;
      }
      parsedCategories.push({ categoryId, amountMinor });
    }
    setSaving(true);
    try {
      await replaceMonthBudgets(db, month, overallMinor, parsedCategories);
      await refresh();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not save budgets.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function copyPrevious() {
    const sourceMonth = shiftMonth(month, -1);
    const source = await listMonthBudgets(db, sourceMonth);
    if (source.length === 0) {
      Alert.alert("Nothing to copy", "The previous month has no budgets.");
      return;
    }
    const execute = async () => {
      await copyMonthBudgets(db, sourceMonth, month);
      await refresh();
    };
    if ((budgets.data?.length ?? 0) > 0) {
      Alert.alert(
        "Replace this month’s budgets?",
        "The current limits will be replaced with the previous month’s limits.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Replace", onPress: execute },
        ],
      );
    } else {
      await execute();
    }
  }

  if ([profile, categories, budgets].some((query) => query.isError))
    return (
      <Screen>
        <QueryError queries={[profile, categories, budgets]} />
      </Screen>
    );
  if (!profile.data || !categories.data || !budgets.data)
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );

  return (
    <Screen safeTop={false}>
      <MonthNavigation
        month={month}
        locale={profile.data.locale}
        onChange={setMonth}
      />
      <DiscretionaryBudgetEditor month={month} />
      <Card>
        <Field
          label="Overall spending limit (optional)"
          placeholder="0.00"
          keyboardType="decimal-pad"
          value={overall}
          onChangeText={setOverall}
        />
        <BodyText muted>
          Category limits are independent and do not need to add up to the
          overall limit.
        </BodyText>
      </Card>
      <SectionTitle>Category limits</SectionTitle>
      <Card>
        {categories.data.map((category) => (
          <View key={category.id} style={uiStyles.row}>
            <View style={[styles.dot, { backgroundColor: category.color }]} />
            <View style={uiStyles.flex}>
              <Field
                label={category.name}
                placeholder="No limit"
                keyboardType="decimal-pad"
                value={categoryValues[category.id] ?? ""}
                onChangeText={(value) =>
                  setCategoryValues((current) => ({
                    ...current,
                    [category.id]: value,
                  }))
                }
              />
            </View>
          </View>
        ))}
      </Card>
      {error ? <Text style={{ color: colors.danger }}>{error}</Text> : null}
      <AppButton
        label={saving ? "Saving…" : "Save budgets"}
        onPress={save}
        disabled={saving}
      />
      <AppButton
        label="Copy previous month"
        variant="secondary"
        onPress={copyPrevious}
      />
      {(budgets.data?.length ?? 0) > 0 ? (
        <AppButton
          label="Clear this month"
          variant="danger"
          onPress={() =>
            Alert.alert(
              "Clear this month’s budgets?",
              "Spending entries will not be changed.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Clear",
                  style: "destructive",
                  onPress: async () => {
                    await replaceMonthBudgets(db, month, null, []);
                    await refresh();
                  },
                },
              ],
            )
          }
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  monthPicker: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
  },
  arrow: { fontSize: 34, paddingHorizontal: 12 },
  month: { fontSize: 18, fontWeight: "700" },
  dot: { width: 12, height: 12, borderRadius: 6 },
});
