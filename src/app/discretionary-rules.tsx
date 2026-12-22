import { useState } from "react";
import { View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSQLiteContext } from "expo-sqlite";
import { getAppProfile } from "@/features/settings/repository";
import {
  listDiscretionaryRules,
  previewDiscretionaryRule,
  saveDiscretionaryRule,
  setDiscretionaryRuleEnabled,
  type DiscretionaryRule,
} from "@/features/banking/discretionary-rules";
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

export default function DiscretionaryRulesScreen() {
  const params = useLocalSearchParams<{ description?: string }>();
  const db = useSQLiteContext(),
    queries = useQueryClient();
  const [text, setText] = useState((params.description ?? "").slice(0, 200));
  const [state, setState] = useState<DiscretionaryRule["state"]>("full");
  const [editing, setEditing] = useState<string | undefined>();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState<string | null>(null);
  const rules = useQuery({
    queryKey: ["discretionary-rules"],
    queryFn: () => listDiscretionaryRules(db),
  });
  const profile = useQuery({
    queryKey: ["profile"],
    queryFn: () => getAppProfile(db),
  });
  const preview = useQuery({
    queryKey: ["discretionary-rule-preview", text.trim()],
    queryFn: () => previewDiscretionaryRule(db, text),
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
      <BodyText muted>
        Automatically choose discretionary or not discretionary for matching
        bank expenses, including pending items. Applies to imported history and
        future imports across tracked accounts. Your saved decisions and splits
        take priority. Aggregate income and expenditure are unchanged.
      </BodyText>
      <Card>
        <SectionTitle>
          {editing ? "Edit discretionary rule" : "New discretionary rule"}
        </SectionTitle>
        <Field
          label="Description contains"
          placeholder="Cafe or merchant name"
          value={text}
          onChangeText={setText}
          maxLength={200}
        />
        <BodyText muted>
          Literal text, ignoring letter case. Matches the bank description or
          merchant; no wildcards. Income, transfers, refunds and duplicates are
          not matched.
        </BodyText>
        <ChoiceChips
          value={state}
          onChange={setState}
          options={[
            { value: "full", label: "Discretionary" },
            { value: "none", label: "Not discretionary" },
          ]}
        />
        <QueryError queries={[preview]} />
        {preview.data && text.trim() ? (
          <>
            <BodyText>
              {preview.data.count} matching{" "}
              {preview.data.count === 1 ? "expense" : "expenses"} ·{" "}
              {preview.data.protectedCount} with protected manual decisions
            </BodyText>
            <BodyText muted>
              Preview includes eligible settled and pending expenses. A longer
              matching rule can take priority.
            </BodyText>
            {preview.data.rows.map((row) => (
              <View key={row.id} style={{ gap: 4 }}>
                <BodyText>
                  {row.description} · {money(Math.abs(row.signed_minor))}
                </BodyText>
                <BodyText muted>
                  {row.account_name} · {row.occurred_on} ·{" "}
                  {row.status === "PENDING"
                    ? "Pending · counts after settlement"
                    : "Settled"}
                  {row.protected ? " · manual decision protected" : ""}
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
                : "Save discretionary rule"
          }
          disabled={busy || !text.trim()}
          onPress={() =>
            void change(async () => {
              await saveDiscretionaryRule(db, text, state, editing);
              setEditing(undefined);
              setText("");
            }, "Rule saved. Automatic choices and discretionary totals updated.")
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
      <SectionTitle>Saved discretionary rules</SectionTitle>
      <BodyText muted>
        Longest matching text wins. Equal-length matches use the oldest rule.
        Editing or disabling a rule updates automatic choices; manual choices
        stay saved. Pending items count zero until settled.
      </BodyText>
      <QueryError queries={[rules, profile]} />
      {rules.data?.length === 0 ? (
        <BodyText muted>No discretionary rules yet.</BodyText>
      ) : null}
      {rules.data?.map((rule) => (
        <Card key={rule.id}>
          <BodyText>“{rule.match_text}”</BodyText>
          <BodyText muted>
            {rule.state === "full"
              ? "Mark discretionary"
              : "Mark not discretionary"}{" "}
            · {rule.enabled ? "Enabled" : "Disabled"}
          </BodyText>
          <View style={[uiStyles.row, { flexWrap: "wrap" }]}>
            <AppButton
              label="Edit discretionary rule"
              variant="secondary"
              disabled={busy}
              onPress={() => {
                setEditing(rule.id);
                setText(rule.match_text);
                setState(rule.state);
                setMessage(null);
              }}
            />
            <AppButton
              label={
                rule.enabled
                  ? "Disable discretionary rule"
                  : "Enable discretionary rule"
              }
              variant="ghost"
              disabled={busy}
              onPress={() =>
                void change(
                  () => setDiscretionaryRuleEnabled(db, rule.id, !rule.enabled),
                  rule.enabled
                    ? "Rule disabled. Automatic choices updated."
                    : "Rule enabled. Automatic choices updated.",
                )
              }
            />
          </View>
        </Card>
      ))}
    </Screen>
  );
}
