import { useState } from "react";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useSQLiteContext } from "expo-sqlite";
import { minorToInput, parseNonNegativeMoneyToMinor } from "@/shared/money";
import {
  AppButton,
  BodyText,
  Card,
  ChoiceChips,
  Field,
  SectionTitle,
} from "@/shared/ui";
import {
  discretionaryDecisionLabel,
  eligibleDiscretionaryDecision,
  setDecisions,
  enableDiscretionaryRulesForTransaction,
  type ReviewState,
  type ReviewTransaction,
} from "./repository";

export function DecisionEditor({
  row,
  money,
}: {
  row: ReviewTransaction;
  money: (minor: number) => string;
}) {
  const db = useSQLiteContext(),
    queries = useQueryClient();
  const router = useRouter();
  const [state, setState] = useState<ReviewState>(row.state);
  const [amount, setAmount] = useState(
    row.state === "partial" ? minorToInput(row.allocation_minor) : "",
  );
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState<string | null>(null);
  if (!eligibleDiscretionaryDecision(row)) return null;
  return (
    <Card>
      <SectionTitle>Discretionary decision</SectionTitle>
      <BodyText>Current: {discretionaryDecisionLabel(row, money)}</BodyText>
      {row.discretionary_rule ? (
        <BodyText muted>
          Automatic choice from rule: “{row.discretionary_rule}”. Save a
          decision below to override it for this transaction.
        </BodyText>
      ) : row.source === "bank" && row.rule_override ? (
        <BodyText muted>
          Your saved choice takes priority over matching rules.
        </BodyText>
      ) : null}
      {row.status === "PENDING" ? (
        <BodyText muted>
          Discretionary choices count in daily and monthly spending while
          pending. On settlement, full choices follow the final charge and
          splits keep the saved amount. Cancelled purchases are removed from
          spending.
        </BodyText>
      ) : null}
      {row.needs_review ? (
        <BodyText>
          Source values changed. Confirm or edit your previous decision below.
        </BodyText>
      ) : null}
      <ChoiceChips
        value={state}
        onChange={setState}
        options={[
          { value: "full", label: "Discretionary" },
          { value: "none", label: "Not discretionary" },
          { value: "partial", label: "Split" },
          { value: "unreviewed", label: "Unreviewed" },
        ]}
      />
      {state === "partial" ? (
        <Field
          label="Discretionary amount"
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
        />
      ) : null}
      {state === "partial" ? (
        <BodyText muted>
          Out of {money(Math.abs(row.signed_minor ?? 0))}. The rest is not
          discretionary.
        </BodyText>
      ) : null}
      {message ? <BodyText>{message}</BodyText> : null}
      <AppButton
        label={busy ? "Saving decision…" : "Save discretionary decision"}
        disabled={busy}
        onPress={() => {
          const allocation =
            state === "partial" ? parseNonNegativeMoneyToMinor(amount) : 0;
          if (allocation === null) {
            setMessage("Enter a valid amount with at most two decimals.");
            return;
          }
          setBusy(true);
          setMessage(null);
          void setDecisions(db, [row.id], state, allocation, true)
            .then(async () => {
              await queries.invalidateQueries();
              setMessage(
                row.status === "PENDING"
                  ? "Decision saved. Discretionary totals include this pending choice."
                  : "Discretionary decision saved.",
              );
            })
            .catch((error: unknown) =>
              setMessage(
                error instanceof Error
                  ? error.message
                  : "Could not save decision.",
              ),
            )
            .finally(() => setBusy(false));
        }}
      />
      {row.source === "bank" ? (
        <>
          <AppButton
            label={
              row.discretionary_rule
                ? "Manage discretionary rules"
                : "Create discretionary rule"
            }
            variant="secondary"
            disabled={busy}
            onPress={() =>
              router.push({
                pathname: "/discretionary-rules",
                params: row.discretionary_rule
                  ? {}
                  : { description: row.source_note ?? row.description },
              })
            }
          />
          {row.rule_override ||
          (!row.discretionary_rule && row.state !== "unreviewed") ? (
            <AppButton
              label="Use matching rules instead"
              variant="ghost"
              disabled={busy}
              onPress={() => {
                setBusy(true);
                setMessage(null);
                void enableDiscretionaryRulesForTransaction(db, row.id)
                  .then(async () => {
                    await queries.invalidateQueries();
                    setMessage(
                      "Using matching rules. Unmatched expenses stay unreviewed.",
                    );
                  })
                  .catch((error: unknown) =>
                    setMessage(
                      error instanceof Error
                        ? error.message
                        : "Could not use rules.",
                    ),
                  )
                  .finally(() => setBusy(false));
              }}
            />
          ) : null}
        </>
      ) : null}
    </Card>
  );
}
