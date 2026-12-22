import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import {
  createCategory,
  listCategories,
  setCategoryArchived,
} from "@/features/categories/repository";
import type { NetWorthKind, TransactionKind } from "@/shared/models";
import { useAppTheme } from "@/shared/theme";
import {
  AppButton,
  BodyText,
  Card,
  ChoiceChips,
  Field,
  LoadingState,
  QueryError,
  Screen,
  SectionTitle,
  uiStyles,
} from "@/shared/ui";

const COLORS = [
  "#10B981",
  "#3B82F6",
  "#8B5CF6",
  "#F59E0B",
  "#EC4899",
  "#EF4444",
  "#64748B",
];

export default function CategoryManagerScreen() {
  const params = useLocalSearchParams<{ domain?: string; kind?: string }>();
  const domain = params.domain === "net-worth" ? "net-worth" : "transaction";
  const fallbackKind = domain === "transaction" ? "expense" : "asset";
  const kind = (params.kind ?? fallbackKind) as TransactionKind | NetWorthKind;
  const db = useSQLiteContext();
  const queryClient = useQueryClient();
  const { colors } = useAppTheme();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("●");
  const [color, setColor] = useState(COLORS[0]);
  const [error, setError] = useState<string | null>(null);
  const categories = useQuery({
    queryKey: ["categories", domain, kind, "all"],
    queryFn: () => listCategories(db, domain, kind, true),
  });

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["categories", domain] }),
      queryClient.invalidateQueries({
        queryKey:
          domain === "transaction"
            ? ["expenditure-insights"]
            : ["net-worth-insights"],
      }),
      queryClient.invalidateQueries({
        queryKey: domain === "transaction" ? ["budgets"] : ["net-worth"],
      }),
    ]);
  }

  async function add() {
    if (!name.trim()) return setError("Enter a category name.");
    setError(null);
    try {
      await createCategory(db, domain, { kind, name, icon, color });
      setName("");
      setIcon("●");
      await refresh();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not add category.",
      );
    }
  }

  if (categories.isError)
    return (
      <Screen>
        <QueryError queries={[categories]} />
      </Screen>
    );
  if (categories.isPending)
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );

  return (
    <Screen safeTop={false}>
      <SectionTitle>
        {kind === "expense"
          ? "Expense"
          : kind === "income"
            ? "Income"
            : kind === "asset"
              ? "Asset"
              : "Liability"}{" "}
        categories
      </SectionTitle>
      <Card>
        {(categories.data ?? []).map((category) => (
          <View key={category.id} style={uiStyles.between}>
            <View style={[uiStyles.row, uiStyles.flex]}>
              <View style={[styles.dot, { backgroundColor: category.color }]} />
              <BodyText>
                {category.icon} {category.name}
              </BodyText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${category.archivedAt ? "Restore" : "Archive"} ${category.name}`}
              style={({ pressed }) => ({
                minHeight: 48,
                minWidth: 48,
                paddingHorizontal: 12,
                justifyContent: "center",
                opacity: pressed ? 0.6 : 1,
              })}
              onPress={async () => {
                try {
                  await setCategoryArchived(
                    db,
                    domain,
                    category.id,
                    !category.archivedAt,
                  );
                  await queryClient.invalidateQueries();
                  setError(null);
                } catch (reason) {
                  setError(
                    reason instanceof Error
                      ? reason.message
                      : "Could not update category.",
                  );
                }
              }}
            >
              <Text
                style={{
                  color: category.archivedAt ? colors.primary : colors.muted,
                  fontWeight: "700",
                }}
              >
                {category.archivedAt ? "Restore" : "Archive"}
              </Text>
            </Pressable>
          </View>
        ))}
      </Card>
      <Card>
        <SectionTitle>Add category</SectionTitle>
        <Field label="Name" value={name} onChangeText={setName} />
        <Field
          label="Icon or emoji"
          value={icon}
          onChangeText={setIcon}
          maxLength={4}
        />
        <ChoiceChips
          value={color}
          onChange={setColor}
          options={COLORS.map((item) => ({
            value: item,
            label: "●",
            color: item,
            labelColor: item,
            swatchColor: item,
            accessibilityLabel: `Category color ${item}`,
          }))}
        />
        {error ? <BodyText>{error}</BodyText> : null}
        <AppButton label="Add category" onPress={add} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  dot: { width: 10, height: 10, borderRadius: 5 },
});
