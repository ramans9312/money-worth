import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSQLiteContext } from "expo-sqlite";
import { useRouter } from "expo-router";
import {
  discretionarySummary,
  listAccounts,
  getBankingPreferences,
  bankingCompleteness,
  saveDiscretionaryBudget,
} from "./repository";
import { useBankSync } from "./provider";
import { useSydneyDate } from "./use-sydney-date";
import {
  AppButton,
  BodyText,
  Card,
  ChoiceChips,
  Field,
  QueryError,
  SectionTitle,
  uiStyles,
} from "@/shared/ui";
import { ProgressBar } from "@/shared/charts";
import { formatMoney, minorToInput, parseMoneyToMinor } from "@/shared/money";
import { useAppTheme } from "@/shared/theme";

export function DiscretionaryPanel({
  month,
  currency,
  locale,
}: {
  month: string;
  currency: string;
  locale: string;
}) {
  const db = useSQLiteContext(),
    router = useRouter(),
    { colors } = useAppTheme(),
    sync = useBankSync();
  const today = useSydneyDate();
  const [showDailyHelp, setShowDailyHelp] = useState(false);
  const summary = useQuery({
      queryKey: ["discretionary", month, today],
      queryFn: () => discretionarySummary(db, month, today),
    }),
    accounts = useQuery({
      queryKey: ["bank-accounts"],
      queryFn: () => listAccounts(db),
    });
  const money = (minor: number) => formatMoney(minor, currency, locale),
    s = summary.data;
  const preferences = useQuery({
    queryKey: ["banking-preferences-summary"],
    queryFn: () => getBankingPreferences(db),
  });
  const completeness = useQuery({
    queryKey: ["bank-completeness", month, today],
    queryFn: () => bankingCompleteness(db, month, today),
  });
  return (
    <Card style={{ borderColor: colors.primary }}>
      <BodyText muted>Discretionary spending</BodyText>
      <QueryError queries={[summary, accounts]} />
      {s ? (
        <>
          <Text
            style={{
              fontSize: 34,
              fontWeight: "700",
              fontVariant: ["tabular-nums"],
              color: colors.text,
            }}
          >
            {money(s.spentMinor)}
          </Text>
          {s.budgetMinor !== null ? (
            <>
              <View style={uiStyles.between}>
                <BodyText>Monthly budget</BodyText>
                <BodyText>
                  {money(s.spentMinor)} / {money(s.budgetMinor)}
                </BodyText>
              </View>
              <BodyText>
                {s.spentMinor > s.budgetMinor
                  ? `${money(s.spentMinor - s.budgetMinor)} over budget`
                  : `${money(s.budgetMinor - s.spentMinor)} remaining`}{" "}
                · {money(s.budgetMinor)} budget
              </BodyText>
              <ProgressBar
                progress={Math.max(
                  0,
                  Math.min(1, s.spentMinor / s.budgetMinor),
                )}
                color={
                  s.spentMinor > s.budgetMinor ? colors.expense : colors.primary
                }
                accessibilityLabel="Discretionary monthly budget used"
              />
              <BodyText muted>
                {Math.max(0, Math.round((s.spentMinor / s.budgetMinor) * 100))}%
                used
              </BodyText>
              {s.daily ? (
                <View style={[styles.daily, { borderTopColor: colors.border }]}>
                  {s.daily.period === "current" ? (
                    <>
                      <View
                        style={[
                          uiStyles.between,
                          { flexWrap: "wrap", gap: 16 },
                        ]}
                      >
                        <View>
                          <BodyText muted>
                            Daily goal{s.daily.catchUp ? " · Catch-up" : ""}
                          </BodyText>
                          <Text
                            style={[styles.goal, { color: colors.primary }]}
                          >
                            {money(s.daily.dailyGoalMinor!)}
                          </Text>
                        </View>
                        <View>
                          <BodyText muted>
                            {s.daily.leftTodayMinor! < 0
                              ? "Over today’s goal"
                              : "Left today"}
                          </BodyText>
                          <Text
                            style={[
                              styles.goal,
                              {
                                color:
                                  s.daily.leftTodayMinor! < 0
                                    ? colors.expense
                                    : colors.text,
                              },
                            ]}
                          >
                            {money(Math.abs(s.daily.leftTodayMinor!))}
                          </Text>
                        </View>
                      </View>
                      <BodyText>
                        {money(s.daily.spentTodayMinor!)} spent today ·{" "}
                        {s.daily.daysRemaining} days left, including today
                      </BodyText>
                    </>
                  ) : null}
                  {s.daily.paceBalanceMinor !== null ? (
                    <View style={uiStyles.between}>
                      <BodyText>
                        {s.daily.period === "past"
                          ? "Final budget balance"
                          : "Pace balance"}
                      </BodyText>
                      <Text
                        style={[
                          styles.balance,
                          {
                            color:
                              s.daily.paceBalanceMinor < 0
                                ? colors.expense
                                : colors.income,
                          },
                        ]}
                      >
                        {s.daily.paceBalanceMinor >= 0 ? "+" : "−"}
                        {money(Math.abs(s.daily.paceBalanceMinor))}
                      </Text>
                    </View>
                  ) : null}
                  <BodyText muted>
                    {money(s.daily.dailyAllowanceMinor)} daily allowance ·{" "}
                    {money(s.daily.minimumGoalMinor)} minimum goal
                  </BodyText>
                  {s.daily.period === "current" ? (
                    <>
                      <BodyText muted>
                        {money(s.daily.accruedMinor)} allocated through today.
                      </BodyText>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: showDailyHelp }}
                        onPress={() => setShowDailyHelp((value) => !value)}
                      >
                        <Text style={{ color: colors.primary, fontSize: 14 }}>
                          {showDailyHelp
                            ? "Hide daily goal details"
                            : "How daily goals work"}
                        </Text>
                      </Pressable>
                      {showDailyHelp ? (
                        <BodyText muted>
                          Positive pace balance is carried allowance; negative
                          is ahead-of-time spending. Today’s full allocation is
                          included. Carry-over resets next month.
                        </BodyText>
                      ) : null}
                    </>
                  ) : (
                    <BodyText muted>
                      {s.daily.period === "past"
                        ? "Month complete. Daily carry-over resets each month."
                        : "Daily goals start when this month begins."}
                    </BodyText>
                  )}
                  {s.daily.catchUp && showDailyHelp ? (
                    <BodyText muted>
                      Catch-up spreads the budget remaining at the start of
                      today over the days left. Purchases today reduce “Left
                      today”; they do not lower today’s goal.
                    </BodyText>
                  ) : null}
                  {s.daily.floorLimited ? (
                    <Text
                      style={{
                        color: colors.warning,
                        fontSize: 14,
                        lineHeight: 20,
                      }}
                    >
                      Minimum goal reached. At this goal, projected month-end
                      overspend: {money(s.daily.projectedOverspendMinor!)}.
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </>
          ) : (
            <BodyText muted>
              No discretionary budget set for this month.
            </BodyText>
          )}
          <BodyText>
            {s.unreviewedCount} expenses still to review ·{" "}
            {money(s.unreviewedMinor)}
          </BodyText>
          {s.attentionCount ? (
            <BodyText>
              {s.attentionCount}{" "}
              {s.attentionCount === 1
                ? "transaction needs"
                : "transactions need"}{" "}
              attention; confirmed discretionary spending may be incomplete.
            </BodyText>
          ) : null}
        </>
      ) : (
        <BodyText>Loading discretionary totals…</BodyText>
      )}
      <View style={[uiStyles.row, { flexWrap: "wrap" }]}>
        <AppButton
          label="Review transactions"
          onPress={() =>
            router.push({ pathname: "/(tabs)/entries", params: { month } })
          }
        />
        <AppButton
          label="Discretionary budget"
          variant="secondary"
          onPress={() =>
            router.push({ pathname: "/budget", params: { month } })
          }
        />
        <AppButton
          label={sync.busy ? "Importing…" : "Sync / Accounts"}
          variant="ghost"
          onPress={() => router.push("/bank-accounts")}
        />
      </View>
      <BodyText muted>
        {accounts.data?.filter((account) => account.selected).length ?? 0}{" "}
        tracked accounts · settled transactions · manual entries{" "}
        {preferences.data?.includeManual === false ? "excluded" : "included"}
      </BodyText>
      {sync.error ? (
        <BodyText>Sync needs attention: {sync.error}</BodyText>
      ) : null}
      <QueryError queries={[completeness]} />
      {completeness.data?.incompleteImports && !sync.busy ? (
        <BodyText>
          The latest import did not complete for{" "}
          {completeness.data.incompleteImports} tracked accounts. Cached totals
          and decisions are retained. Open Sync / Accounts to retry.
        </BodyText>
      ) : null}
      {sync.busy ? (
        <BodyText muted>
          Import running. Showing the last completed records.
        </BodyText>
      ) : null}
      {completeness.data?.futureMonth ? (
        <BodyText muted>This month is in the future.</BodyText>
      ) : completeness.data?.incompleteAccounts ? (
        <BodyText>
          History is incomplete for {completeness.data.incompleteAccounts}{" "}
          tracked accounts. Import history for the viewed month before relying
          on its totals.
        </BodyText>
      ) : null}
      {completeness.data?.pendingCount ? (
        <BodyText muted>
          {completeness.data.pendingCount} pending{" "}
          {completeness.data.pendingCount === 1
            ? "transaction"
            : "transactions"}{" "}
          awaiting settlement. Reviewed discretionary amounts already count in
          daily and monthly spending; aggregate totals wait for settlement.
        </BodyText>
      ) : null}
      {completeness.data?.oldestSuccess ? (
        <BodyText muted>
          Oldest completed import:{" "}
          {new Intl.DateTimeFormat(locale, {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "Australia/Sydney",
          }).format(new Date(completeness.data.oldestSuccess))}{" "}
          (Sydney).
        </BodyText>
      ) : null}
    </Card>
  );
}

export function DiscretionaryBudgetEditor({ month }: { month: string }) {
  const db = useSQLiteContext(),
    queries = useQueryClient();
  const summary = useQuery({
    queryKey: ["discretionary", month],
    queryFn: () => discretionarySummary(db, month),
  });
  const [amount, setAmount] = useState(""),
    [mode, setMode] = useState<"default" | "override">("override"),
    [error, setError] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      setAmount(
        summary.data?.budgetMinor ? minorToInput(summary.data.budgetMinor) : "",
      );
    }, 0);
    return () => clearTimeout(timer);
  }, [month, summary.data?.budgetMinor]);
  async function save(clear = false) {
    const parsed = clear ? null : parseMoneyToMinor(amount);
    if (!clear && parsed === null) {
      setError("Enter a positive budget with at most two decimals.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveDiscretionaryBudget(db, month, parsed, mode);
      await queries.invalidateQueries({ queryKey: ["discretionary"] });
      setMessage(
        clear
          ? "Budget cleared. Allocations retained."
          : "Discretionary budget saved.",
      );
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not save budget.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <SectionTitle>Discretionary budget</SectionTitle>
      <BodyText muted>
        This limit is separate from overall and category spending budgets. A
        recurring default starts with the viewed month; earlier months keep
        their limits. Daily allowance carries within the month and resets next
        month. Catch-up goals have a minimum of one-third of the normal daily
        allowance.
      </BodyText>
      <ChoiceChips
        value={mode}
        onChange={setMode}
        options={[
          { value: "override", label: "This month only" },
          { value: "default", label: "Monthly from here" },
        ]}
      />
      <Field
        label="Monthly discretionary budget"
        amount
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        error={error ?? undefined}
      />
      <View style={[uiStyles.row, { flexWrap: "wrap" }]}>
        <AppButton
          label="Save discretionary budget"
          disabled={busy}
          onPress={() => void save()}
        />
        <AppButton
          label="Clear discretionary budget"
          variant="secondary"
          disabled={busy}
          onPress={() => void save(true)}
        />
      </View>
      {message ? <BodyText>{message}</BodyText> : null}
      <QueryError queries={[summary]} />
    </Card>
  );
}

const styles = StyleSheet.create({
  daily: { borderTopWidth: 1, paddingTop: 16, marginTop: 4, gap: 10 },
  goal: { fontSize: 28, fontWeight: "700", fontVariant: ["tabular-nums"] },
  balance: { fontSize: 18, fontWeight: "700", fontVariant: ["tabular-nums"] },
});
