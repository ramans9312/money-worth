import { useState } from "react";
import { View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSQLiteContext } from "expo-sqlite";
import { getAppProfile } from "@/features/settings/repository";
import {
  listAggregateRules,
  previewAggregateRule,
  saveAggregateRule,
  setAggregateRuleEnabled,
  type AggregateRule,
} from "@/features/banking/aggregate-rules";
import { formatMoney } from "@/shared/money";
import {
  AppButton,
  BodyText,
  Card,
  ChoiceChips,
  Field,
  QueryError,
  Screen,
  SectionTitle,
  uiStyles,
} from "@/shared/ui";

export default function TransactionRulesScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    description?: string;
    direction?: string;
  }>();
  const db = useSQLiteContext(),
    queries = useQueryClient();
  const [text, setText] = useState((params.description ?? "").slice(0, 200));
  const [direction, setDirection] = useState<AggregateRule["direction"]>(
    params.direction === "income" ? "income" : "expense",
  );
  const [editing, setEditing] = useState<string | undefined>();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState<string | null>(null);
  const rules = useQuery({
    queryKey: ["aggregate-rules"],
    queryFn: () => listAggregateRules(db),
  });
  const profile = useQuery({
    queryKey: ["profile"],
    queryFn: () => getAppProfile(db),
  });
  const preview = useQuery({
    queryKey: ["aggregate-rule-preview", text.trim(), direction],
    queryFn: () => previewAggregateRule(db, text, direction),
    enabled: Boolean(text.trim()) && text.trim().length <= 200,
  });
  const money = (amount: number) =>
    formatMoney(
      amount,
      profile.data?.baseCurrency ?? "AUD",
      profile.data?.locale ?? "en-AU",
    );
  async function change(task: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage(null);
    try {
      await task();
      await queries.invalidateQueries();
      setMessage(success);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save rule.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen safeTop={false}>
      <AppButton
        label="Discretionary rules"
        variant="secondary"
        onPress={() => router.push("/discretionary-rules")}
      />
      <BodyText muted>
        Exclude matching bank transactions from aggregate cash flow and
        Insights. Rules apply to imported history and future imports across
        tracked accounts. Records and discretionary decisions are retained.
      </BodyText>
      <Card>
        <SectionTitle>
          {editing ? "Edit exclusion rule" : "New exclusion rule"}
        </SectionTitle>
        <Field
          label="Description contains"
          placeholder="Transfer to Example Broker"
          value={text}
          onChangeText={setText}
          maxLength={200}
        />
        <BodyText muted>
          Literal text, ignoring letter case. Matches the bank description or
          merchant; no wildcards.
        </BodyText>
        <ChoiceChips
          value={direction}
          onChange={setDirection}
          options={[
            { value: "expense", label: "Money out · expenditure" },
            { value: "income", label: "Money in · income" },
          ]}
        />
        <QueryError queries={[preview]} />
        {preview.data && text.trim() ? (
          <>
            <BodyText>
              {preview.data.count} matching settled{" "}
              {preview.data.count === 1 ? "transaction" : "transactions"} ·{" "}
              {money(preview.data.amountMinor)}
            </BodyText>
            <BodyText muted>
              Preview from imported records in currently tracked accounts. Some
              matches may already be excluded as transfers or duplicates.
            </BodyText>
            {preview.data.rows.map((row) => (
              <View key={row.id} style={{ gap: 4 }}>
                <BodyText>
                  {row.description} · {money(Math.abs(row.signed_minor))}
                </BodyText>
                <BodyText muted>
                  {row.account_name} · {row.occurred_on}
                </BodyText>
              </View>
            ))}
          </>
        ) : null}
        <AppButton
          label={
            busy
              ? "Saving…"
              : editing
                ? "Save rule changes"
                : "Save exclusion rule"
          }
          disabled={busy || !text.trim()}
          onPress={() =>
            void change(async () => {
              await saveAggregateRule(db, text, direction, editing);
              setEditing(undefined);
              setText("");
            }, "Rule saved. Aggregate reports recalculated.")
          }
        />
        {editing ? (
          <AppButton
            label="Cancel editing"
            variant="ghost"
            disabled={busy}
            onPress={() => {
              setEditing(undefined);
              setText("");
              setMessage(null);
            }}
          />
        ) : null}
      </Card>
      {message ? <BodyText>{message}</BodyText> : null}
      <SectionTitle>Saved rules</SectionTitle>
      <QueryError queries={[rules, profile]} />
      {rules.data?.length === 0 ? (
        <BodyText muted>No exclusion rules yet.</BodyText>
      ) : null}
      {rules.data?.map((rule) => (
        <Card key={rule.id}>
          <BodyText>“{rule.match_text}”</BodyText>
          <BodyText muted>
            {rule.direction === "expense"
              ? "Exclude money out from expenditure"
              : "Exclude money in from income"}{" "}
            · {rule.enabled ? "Enabled" : "Disabled"}
          </BodyText>
          <View style={[uiStyles.row, { flexWrap: "wrap" }]}>
            <AppButton
              label="Edit rule"
              variant="secondary"
              disabled={busy}
              onPress={() => {
                setEditing(rule.id);
                setText(rule.match_text);
                setDirection(rule.direction);
                setMessage(null);
              }}
            />
            <AppButton
              label={rule.enabled ? "Disable rule" : "Enable rule"}
              variant="ghost"
              disabled={busy}
              onPress={() =>
                void change(
                  () => setAggregateRuleEnabled(db, rule.id, !rule.enabled),
                  rule.enabled
                    ? "Rule disabled. Aggregate reports recalculated."
                    : "Rule enabled. Aggregate reports recalculated.",
                )
              }
            />
          </View>
        </Card>
      ))}
    </Screen>
  );
}
