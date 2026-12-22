import { useEffect, useState } from "react";
import { Alert } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import {
  clearNetWorthGoal,
  getNetWorthGoal,
  saveNetWorthGoal,
} from "@/features/net-worth/repository";
import { getAppProfile } from "@/features/settings/repository";
import { minorToInput, parseMoneyToMinor } from "@/shared/money";
import { queryKeys } from "@/shared/query-keys";
import { DateField } from "@/shared/date-field";
import { isValidLocalDate } from "@/shared/dates";
import {
  AppButton,
  BodyText,
  Card,
  Field,
  LoadingState,
  QueryError,
  Screen,
} from "@/shared/ui";

export default function NetWorthGoalScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const [targetOn, setTargetOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const goal = useQuery({
    queryKey: queryKeys.netWorthGoal,
    queryFn: () => getNetWorthGoal(db),
  });

  useEffect(() => {
    if (!goal.data) return;
    const savedGoal = goal.data;
    const timer = setTimeout(() => {
      setAmount(minorToInput(savedGoal.targetAmountMinor));
      setTargetOn(savedGoal.targetOn ?? "");
    }, 0);
    return () => clearTimeout(timer);
  }, [goal.data]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["net-worth-goal"] });
  }

  async function save() {
    setError(null);
    const targetAmountMinor = parseMoneyToMinor(amount);
    if (targetAmountMinor === null) {
      setError("Enter a positive target amount with at most two decimals.");
      return;
    }
    if (targetOn.trim() && !isValidLocalDate(targetOn.trim())) {
      setError("Choose a valid target date.");
      return;
    }
    setSaving(true);
    try {
      await saveNetWorthGoal(db, targetAmountMinor, targetOn.trim() || null);
      await refresh();
      router.back();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not save the goal.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (profile.isError || goal.isError)
    return (
      <Screen>
        <QueryError queries={[profile, goal]} />
      </Screen>
    );
  if (!profile.data || goal.isPending)
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );

  return (
    <Screen safeTop={false}>
      <Card>
        <Field
          label={`Target amount (${profile.data.baseCurrency})`}
          amount
          placeholder="0.00"
          keyboardType="decimal-pad"
          value={amount}
          onChangeText={setAmount}
        />
        <DateField
          label="Target date (optional)"
          value={targetOn}
          onChange={setTargetOn}
          optional
          locale={profile.data.locale}
        />
        <BodyText muted>
          A date adds a required monthly pace. It is guidance, not a projection.
        </BodyText>
        {error ? <BodyText>{error}</BodyText> : null}
        <AppButton
          label={saving ? "Saving…" : "Save goal"}
          onPress={save}
          disabled={saving}
        />
      </Card>
      {goal.data ? (
        <AppButton
          label="Remove goal"
          variant="danger"
          onPress={() =>
            Alert.alert(
              "Remove net-worth goal?",
              "Your item history is unaffected.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Remove",
                  style: "destructive",
                  onPress: async () => {
                    await clearNetWorthGoal(db);
                    await refresh();
                    router.back();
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
