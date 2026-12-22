import { Pressable, StyleSheet, Text, View } from "react-native";

import type { Transaction } from "@/shared/models";
import { formatMoney } from "@/shared/money";
import { useAppTheme } from "@/shared/theme";

export function TransactionRow({
  transaction,
  currency,
  locale,
  onPress,
}: {
  transaction: Transaction;
  currency: string;
  locale: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const amountColor =
    transaction.kind === "income" ? colors.income : colors.expense;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${transaction.description ?? transaction.note ?? transaction.categoryName}, ${formatMoney(transaction.amountMinor, currency, locale)}, ${transaction.kind}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}
    >
      <View
        style={[styles.dot, { backgroundColor: transaction.categoryColor }]}
      />
      <View style={styles.details}>
        <Text style={[styles.name, { color: colors.text }]}>
          {transaction.description ??
            transaction.note ??
            transaction.categoryName}
        </Text>
        <Text style={[styles.meta, { color: colors.muted }]} numberOfLines={2}>
          {transaction.occurredOn}
          {transaction.accountName ? ` · ${transaction.accountName}` : ""}
          {` · ${transaction.categoryName}`}
          {transaction.paymentLabelName
            ? ` · ${transaction.paymentLabelName}`
            : ""}
        </Text>
      </View>
      <Text style={[styles.amount, { color: amountColor }]}>
        {transaction.kind === "expense" ? "−" : "+"}
        {formatMoney(transaction.amountMinor, currency, locale)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingVertical: 10,
  },
  dot: { width: 10, height: 28, borderRadius: 5 },
  details: { flex: 1, gap: 2 },
  name: { fontSize: 15, fontWeight: "600" },
  meta: { fontSize: 14, lineHeight: 20 },
  amount: {
    fontSize: 15,
    fontWeight: "600",
    flexShrink: 1,
    fontVariant: ["tabular-nums"],
  },
});
