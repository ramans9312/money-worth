import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import { useQueryClient } from "@tanstack/react-query";
import { displayDate } from "@/shared/dates";
import { useAppTheme } from "@/shared/theme";
import { AppButton, BodyText, Card, SectionTitle, Sheet } from "@/shared/ui";
import {
  discretionaryDecisionLabel,
  type ReviewTransaction,
} from "./repository";
import { confirmPendingMatch } from "./pending-reconciliation";
import type { PendingMatchCandidate } from "./pending-match-candidates";

function pendingDecision(
  candidate: PendingMatchCandidate,
  money: (minor: number) => string,
) {
  if (candidate.state === "partial")
    return `Split · ${money(candidate.allocationMinor)} discretionary of ${money(Math.abs(candidate.signedMinor))}`;
  return candidate.state === "full"
    ? "Discretionary"
    : candidate.state === "none"
      ? "Not discretionary"
      : "Unreviewed";
}

export function PendingMatchReview({
  settled,
  candidates,
  money,
  locale,
  disabled = false,
  onMatched,
}: {
  settled: ReviewTransaction;
  candidates: PendingMatchCandidate[];
  money: (minor: number) => string;
  locale: string;
  disabled?: boolean;
  onMatched?: () => void;
}) {
  const db = useSQLiteContext(),
    queries = useQueryClient(),
    { colors } = useAppTheme();
  const [open, setOpen] = useState(false),
    [chosen, setChosen] = useState<PendingMatchCandidate | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [success, setSuccess] = useState(false);
  const close = () => {
    if (!busy) {
      setOpen(false);
      setChosen(null);
      setError(null);
    }
  };
  async function confirm() {
    if (!chosen || busy) return;
    setBusy(true);
    setError(null);
    try {
      await confirmPendingMatch(
        db,
        settled.id,
        chosen.pendingId,
        chosen.version,
      );
      setOpen(false);
      setChosen(null);
      setSuccess(true);
      onMatched?.();
      await queries.invalidateQueries();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not match these transactions. Try again.",
      );
      setChosen(null);
      await queries.invalidateQueries({
        queryKey: ["pending-match-candidates"],
      });
    } finally {
      setBusy(false);
    }
  }
  if (!candidates.length && !open && !success) return null;
  return (
    <>
      {success ? (
        <BodyText>
          Pending transaction matched. Only the settled entry counts.
        </BodyText>
      ) : null}
      {candidates.length ? (
        <AppButton
          label={`${candidates.length} possible pending ${candidates.length === 1 ? "match" : "matches"}`}
          variant="secondary"
          disabled={disabled || busy}
          onPress={() => {
            setChosen(null);
            setError(null);
            setOpen(true);
          }}
        />
      ) : null}
      <Sheet title="Match a pending transaction" visible={open} onClose={close}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 16, paddingBottom: 16 }}
        >
          <BodyText muted>
            These are suggestions, not confirmed matches. Compare the names,
            dates and amounts before choosing.
          </BodyText>
          <Card>
            <SectionTitle>Settled transaction</SectionTitle>
            <BodyText>{settled.description}</BodyText>
            <BodyText>
              {money(settled.signed_minor ?? 0)} · {settled.account_name} ·{" "}
              {settled.occurred_on
                ? displayDate(settled.occurred_on, locale)
                : "Date unavailable"}
            </BodyText>
            <BodyText>{discretionaryDecisionLabel(settled, money)}</BodyText>
          </Card>
          {candidates.map((candidate) => (
            <Card
              key={candidate.pendingId}
              style={
                chosen?.pendingId === candidate.pendingId
                  ? { borderColor: colors.primary, borderWidth: 2 }
                  : undefined
              }
            >
              <BodyText>{candidate.description}</BodyText>
              <BodyText>
                {money(candidate.signedMinor)} ·{" "}
                {displayDate(candidate.occurredOn, locale)} ·{" "}
                {candidate.accountName}
              </BodyText>
              <BodyText>{pendingDecision(candidate, money)}</BodyText>
              <BodyText muted>
                Similar name · Same amount and direction ·{" "}
                {candidate.daysEarlier === 0
                  ? "Same bank date"
                  : `${candidate.daysEarlier} ${candidate.daysEarlier === 1 ? "day" : "days"} earlier`}
              </BodyText>
              {candidate.archived ? (
                <BodyText muted>
                  This pending entry is no longer returned by the bank. Its
                  saved choice is still available.
                </BodyText>
              ) : null}
              <AppButton
                label={
                  chosen?.pendingId === candidate.pendingId
                    ? "Selected pending transaction"
                    : "Choose this pending transaction"
                }
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  setChosen(candidate);
                  setError(null);
                }}
              />
            </Card>
          ))}
          {!candidates.length ? (
            <BodyText>
              No pending matches remain. The transactions may have changed or
              already matched.
            </BodyText>
          ) : null}
          {chosen ? (
            <View style={{ gap: 12 }}>
              <SectionTitle>Confirm this match</SectionTitle>
              <BodyText>
                {chosen.description} → {settled.description}
              </BodyText>
              <BodyText>
                {chosen.state === "partial" &&
                (chosen.allocationMinor <= 0 ||
                  chosen.allocationMinor > Math.abs(chosen.signedMinor))
                  ? "The saved pending split no longer fits the charge. It will be retained for review on the settled entry and excluded from discretionary totals until corrected."
                  : chosen.state === "unreviewed"
                    ? "The settled choice will be kept because the pending entry has no saved discretionary choice."
                    : `The settled choice will be replaced with the pending choice: ${pendingDecision(chosen, money)}.`}
              </BodyText>
              <BodyText>
                The pending duplicate will be hidden. Only the settled entry
                will count. You can edit its discretionary choice afterward.
              </BodyText>
              <AppButton
                label={busy ? "Matching…" : "Match these transactions"}
                disabled={busy}
                onPress={() => void confirm()}
              />
            </View>
          ) : null}
          {error ? <BodyText>{error}</BodyText> : null}
        </ScrollView>
      </Sheet>
    </>
  );
}
