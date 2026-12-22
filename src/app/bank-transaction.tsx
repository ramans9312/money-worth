import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  useQuery,
  useQueryClient,
  useInfiniteQuery,
} from "@tanstack/react-query";
import { useSQLiteContext } from "expo-sqlite";
import { useLocalSearchParams, useRouter } from "expo-router";
import { listCategories } from "@/features/categories/repository";
import { getAppProfile } from "@/features/settings/repository";
import { displayDate } from "@/shared/dates";
import {
  getReviewTransactionDetails,
  annotateTransaction,
  markTransfer,
  markRefund,
  clearRefund,
  listReviewTransactions,
  linkManualDuplicate,
  eligibleExpense,
  discretionaryDecisionLabel,
  type ReviewTransaction,
} from "@/features/banking/repository";
import {
  formatMoney,
  parseNonNegativeMoneyToMinor,
  minorToInput,
} from "@/shared/money";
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
  Sheet,
  uiStyles,
} from "@/shared/ui";
import { signedMinor } from "@/features/banking/normalise";
import { DateField } from "@/shared/date-field";
import {
  listSuggestions,
  dismissSuggestion,
} from "@/features/banking/reconciliation";
import { DecisionEditor } from "@/features/banking/decision-editor";
import { listPendingMatchCandidates } from "@/features/banking/pending-match-candidates";
import { PendingMatchReview } from "@/features/banking/pending-match-review";

export default function BankTransactionScreen() {
  const { id: requestedId } = useLocalSearchParams<{ id: string }>(),
    db = useSQLiteContext(),
    queries = useQueryClient(),
    router = useRouter();
  const source = useQuery({
    queryKey: ["review-transaction", requestedId],
    queryFn: () => getReviewTransactionDetails(db, requestedId),
  });
  const id = source.data?.id ?? requestedId;
  const profile = useQuery({
    queryKey: ["profile"],
    queryFn: () => getAppProfile(db),
  });
  const categories = useQuery({
    queryKey: ["transaction-categories"],
    queryFn: () => listCategories(db, "transaction"),
  });
  const [note, setNote] = useState(""),
    [category, setCategory] = useState(""),
    [error, setError] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [linkType, setLinkType] = useState<
      "refund" | "transfer" | "duplicate" | null
    >(null),
    [search, setSearch] = useState("");
  const [correction, setCorrection] = useState(false),
    [amount, setAmount] = useState(""),
    [date, setDate] = useState(""),
    [currency, setCurrency] = useState("AUD");
  const [loadedId, setLoadedId] = useState<string | null>(null);
  useEffect(() => {
    const row = source.data;
    if (!row || loadedId === row.id) return;
    const timer = setTimeout(() => {
      setNote(
        row.note ?? (row.source === "manual" ? row.source_note : "") ?? "",
      );
      setCategory(row.category_id);
      setAmount(
        row.signed_minor === null ? "" : (row.signed_minor / 100).toFixed(2),
      );
      setDate(row.occurred_on ?? "");
      setCurrency(row.currency ?? "AUD");
      setLoadedId(row.id);
    }, 0);
    return () => clearTimeout(timer);
  }, [source.data, loadedId]);
  const suggestions = useQuery({
    queryKey: ["bank-suggestions", id],
    queryFn: () => listSuggestions(db, id),
  });
  const pendingMatches = useQuery({
    queryKey: ["pending-match-candidates", [id]],
    queryFn: () => listPendingMatchCandidates(db, [id]),
    enabled: source.data?.source === "bank" && source.data.status === "POSTED",
  });
  const [refundAmount, setRefundAmount] = useState("");
  const candidates = useInfiniteQuery({
    queryKey: ["link-candidates", id, linkType, search],
    queryFn: ({ pageParam }) =>
      listReviewTransactions(db, {
        search,
        limit: 60,
        offset: pageParam,
        includeCached: true,
        kind:
          linkType === "refund"
            ? "expense"
            : linkType === "transfer"
              ? (source.data?.signed_minor ?? 0) < 0
                ? "income"
                : "expense"
              : undefined,
        source: linkType === "refund" ? undefined : "bank",
        currency: source.data?.currency ?? undefined,
        minMinor:
          linkType === "refund"
            ? undefined
            : Math.abs(source.data?.signed_minor ?? 0),
        maxMinor:
          linkType === "refund"
            ? undefined
            : Math.abs(source.data?.signed_minor ?? 0),
      }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.length === 60 ? pages.length * 60 : undefined,
    enabled: Boolean(linkType),
  });
  async function act(task: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await task();
      setLinkType(null);
      setCorrection(false);
      await queries.invalidateQueries();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not save transaction.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (source.isError)
    return (
      <Screen>
        <QueryError queries={[source]} />
      </Screen>
    );
  if (source.isPending)
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );
  const row = source.data;
  if (!row)
    return (
      <Screen>
        <BodyText>
          Transaction unavailable in the current account scope.
        </BodyText>
      </Screen>
    );
  const money = (minor: number) =>
    formatMoney(
      minor,
      row.currency ?? profile.data?.baseCurrency ?? "AUD",
      profile.data?.locale ?? "en-AU",
    );
  const financialKind =
    row.classification === "refund" || (row.signed_minor ?? 0) < 0
      ? "expense"
      : "income";
  const selectedCategory = categories.data?.some(
    (item) => item.id === category && item.kind === financialKind,
  )
    ? category
    : row.category_id;
  const possible = (candidate: ReviewTransaction) =>
    candidate.id !== id &&
    (linkType === "refund"
      ? eligibleExpense(candidate)
      : linkType === "transfer"
        ? candidate.signed_minor === -(row.signed_minor ?? 0) &&
          candidate.status === "POSTED" &&
          candidate.account_id !== row.account_id
        : candidate.source === "bank" &&
          candidate.signed_minor === row.signed_minor);
  return (
    <Screen safeTop={false}>
      {suggestions.data?.map((suggestion) => (
        <Card key={suggestion.id}>
          <SectionTitle>Possible own-account transfer</SectionTitle>
          <BodyText>{suggestion.evidence}</BodyText>
          <AppButton
            label="Confirm suggested transfer"
            disabled={busy}
            onPress={() =>
              void act(async () => {
                await markTransfer(
                  db,
                  suggestion.source_id,
                  true,
                  suggestion.target_id,
                );
              })
            }
          />
          <AppButton
            label="Inspect counterpart"
            variant="ghost"
            onPress={() =>
              router.push({
                pathname: "/bank-transaction",
                params: {
                  id:
                    suggestion.target_id === id
                      ? suggestion.source_id
                      : suggestion.target_id,
                },
              })
            }
          />
          <AppButton
            label="Dismiss suggestion"
            variant="secondary"
            disabled={busy}
            onPress={() => void act(() => dismissSuggestion(db, suggestion.id))}
          />
        </Card>
      ))}
      <SectionTitle>{row.description}</SectionTitle>
      <Card>
        <SectionTitle>
          {row.signed_minor === null
            ? "Amount unavailable"
            : money(row.signed_minor)}
        </SectionTitle>
        <BodyText>
          {row.account_name} ·{" "}
          {row.occurred_on
            ? displayDate(row.occurred_on, profile.data?.locale ?? "en-AU")
            : "Date unavailable"}{" "}
          ·{" "}
          {row.status === "POSTED"
            ? "Settled"
            : row.status === "PENDING"
              ? "Pending"
              : "Status needs attention"}
        </BodyText>
        {row.source_note && row.source_note !== row.description ? (
          <BodyText>{row.source_note}</BodyText>
        ) : null}
        <BodyText>
          Classification: {row.classification} ·{" "}
          {discretionaryDecisionLabel(row, money)}
        </BodyText>
        {row.attention ? <BodyText>{row.attention}</BodyText> : null}
        {row.needs_review ? (
          <BodyText>
            Source changed since review. Confirm or edit the allocation in the
            discretionary decision below.
          </BodyText>
        ) : null}
        <BodyText muted>
          {row.source === "bank"
            ? "Bank source values are read-only. Notes, category and explicit corrections are stored separately."
            : "This is a manual entry."}
        </BodyText>
      </Card>
      <QueryError queries={[pendingMatches]} />
      <PendingMatchReview
        settled={row}
        candidates={pendingMatches.data?.[id] ?? []}
        money={money}
        locale={profile.data?.locale ?? "en-AU"}
        disabled={busy}
      />
      <DecisionEditor
        key={`${row.id}:${row.state}:${row.allocation_minor}:${row.needs_review}`}
        row={row}
        money={money}
      />
      <Card>
        <Field
          label="Transaction note"
          value={note}
          onChangeText={setNote}
          multiline
        />
        <BodyText>Category</BodyText>
        <ChoiceChips
          value={selectedCategory}
          onChange={setCategory}
          options={
            categories.data
              ?.filter((item) => item.kind === financialKind)
              .map((item) => ({ value: item.id, label: item.name })) ?? []
          }
        />
        <AppButton
          label="Save annotations"
          disabled={busy}
          onPress={() =>
            void act(() =>
              annotateTransaction(db, id, {
                note,
                category_id: selectedCategory,
              }),
            )
          }
        />
      </Card>
      <Card>
        <SectionTitle>Financial treatment</SectionTitle>
        <BodyText muted>
          Own-account transfers and your description rules are excluded from
          aggregate income and expenditure. Your discretionary decision is
          managed separately.
        </BodyText>
        {row.aggregate_exclusion ? (
          <BodyText>
            Excluded from aggregate{" "}
            {financialKind === "expense" ? "expenditure" : "income"} by rule: “
            {row.aggregate_exclusion}”.
          </BodyText>
        ) : null}
        {row.source === "bank" ? (
          <AppButton
            label={
              row.aggregate_exclusion
                ? "Manage exclusion rules"
                : "Create aggregate exclusion rule"
            }
            variant="secondary"
            onPress={() =>
              router.push({
                pathname: "/transaction-rules",
                params: row.aggregate_exclusion
                  ? {}
                  : {
                      description: row.source_note ?? row.description,
                      direction:
                        (row.signed_minor ?? 0) < 0 ? "expense" : "income",
                    },
              })
            }
          />
        ) : null}
        <AppButton
          label={
            row.classification === "transfer"
              ? "Restore ordinary transaction"
              : "Mark transfer between my accounts"
          }
          variant="secondary"
          disabled={busy}
          onPress={() =>
            void act(() =>
              markTransfer(db, id, row.classification !== "transfer"),
            )
          }
        />
        {row.classification !== "transfer" ? (
          <AppButton
            label="Pair own-account transfer"
            variant="ghost"
            onPress={() => setLinkType("transfer")}
          />
        ) : null}
        {(row.signed_minor ?? 0) > 0 ? (
          <>
            <AppButton
              label="Link refund to purchase"
              variant="secondary"
              disabled={busy}
              onPress={() => setLinkType("refund")}
            />
            <AppButton
              label={
                row.classification === "refund"
                  ? "Remove refund classification"
                  : "Mark refund without purchase link"
              }
              variant="ghost"
              disabled={busy}
              onPress={() =>
                void act(() =>
                  row.classification === "refund"
                    ? clearRefund(db, id)
                    : markRefund(db, id, null),
                )
              }
            />
          </>
        ) : null}
        {row.source === "manual" ? (
          <>
            <AppButton
              label={
                row.duplicate_of
                  ? "Unlink bank duplicate"
                  : "Link matching bank transaction"
              }
              variant="secondary"
              disabled={busy}
              onPress={() =>
                row.duplicate_of
                  ? void act(() => linkManualDuplicate(db, id, null))
                  : setLinkType("duplicate")
              }
            />
            <AppButton
              label="Edit manual source"
              variant="ghost"
              onPress={() =>
                router.push({ pathname: "/transaction", params: { id } })
              }
            />
          </>
        ) : null}
        {row.source === "bank" ? (
          <AppButton
            label="Correct missing or invalid values"
            variant="ghost"
            onPress={() => setCorrection(true)}
          />
        ) : null}
      </Card>
      {error ? <BodyText>{error}</BodyText> : null}
      {row.classification === "refund" ? (
        <Card>
          <SectionTitle>Refund discretionary reversal</SectionTitle>
          <BodyText>
            Currently {money(row.allocation_minor)}. A linked reversal cannot
            exceed the purchase’s remaining allocation.
          </BodyText>
          <Field
            label="Discretionary refund amount"
            value={refundAmount}
            placeholder={minorToInput(row.allocation_minor)}
            onChangeText={setRefundAmount}
            keyboardType="decimal-pad"
          />
          <AppButton
            label="Save refund allocation"
            disabled={busy}
            onPress={() => {
              const allocation = parseNonNegativeMoneyToMinor(
                refundAmount || minorToInput(row.allocation_minor),
              );
              if (allocation === null) {
                setError(
                  "Enter a valid refund allocation with at most two decimals.",
                );
                return;
              }
              void act(() => markRefund(db, id, row.refund_of, allocation));
            }}
          />
        </Card>
      ) : null}
      <Sheet
        title="Choose related transaction"
        visible={Boolean(linkType)}
        onClose={() => setLinkType(null)}
      >
        <Field
          label="Search related transactions"
          value={search}
          onChangeText={setSearch}
        />
        <BodyText muted>
          {linkType === "transfer"
            ? "Confirm that both accounts belong to you."
            : linkType === "refund"
              ? "The proposed discretionary refund uses the original purchase allocation and is capped at its remaining amount."
              : "The manual entry remains stored but is excluded from totals while linked."}
        </BodyText>
        <QueryError queries={[candidates]} />
        <ScrollView keyboardShouldPersistTaps="handled">
          {candidates.data?.pages
            .flat()
            .filter(possible)
            .map((candidate) => (
              <AppButton
                key={candidate.id}
                label={`${candidate.description} · ${candidate.occurred_on} · ${money(candidate.signed_minor ?? 0)}`}
                variant="secondary"
                disabled={busy}
                onPress={() =>
                  void act(() =>
                    linkType === "transfer"
                      ? markTransfer(db, id, true, candidate.id)
                      : linkType === "refund"
                        ? markRefund(db, id, candidate.id)
                        : linkManualDuplicate(db, id, candidate.id),
                  )
                }
              />
            ))}
          {candidates.hasNextPage ? (
            <AppButton
              label="More related transactions"
              variant="secondary"
              disabled={candidates.isFetchingNextPage}
              onPress={() => void candidates.fetchNextPage()}
            />
          ) : null}
        </ScrollView>
        {error ? <BodyText>{error}</BodyText> : null}
      </Sheet>
      <Sheet
        title="Local source correction"
        visible={correction}
        onClose={() => setCorrection(false)}
      >
        <BodyText muted>
          The original bank record is retained. Negative amounts are money out;
          positive amounts are money in.
        </BodyText>
        <Field
          label="Corrected signed amount"
          value={amount}
          onChangeText={setAmount}
          keyboardType="numbers-and-punctuation"
        />
        <DateField
          label="Corrected reporting date"
          value={date}
          onChange={setDate}
        />
        <Field
          label="Corrected currency"
          value={currency}
          onChangeText={setCurrency}
          autoCapitalize="characters"
        />
        {error ? <BodyText>{error}</BodyText> : null}
        <View style={uiStyles.row}>
          <AppButton
            label="Save correction"
            disabled={busy}
            onPress={() => {
              const parsed = signedMinor(amount);
              if (parsed === null) {
                setError(
                  "Enter a valid signed amount with at most two decimals.",
                );
                return;
              }
              void act(() =>
                annotateTransaction(db, id, {
                  corrected_minor: parsed,
                  corrected_on: date,
                  corrected_currency: currency,
                }),
              );
            }}
          />
          <AppButton
            label="Clear correction"
            variant="secondary"
            disabled={busy}
            onPress={() =>
              void act(() =>
                annotateTransaction(db, id, {
                  corrected_minor: null,
                  corrected_on: null,
                  corrected_currency: null,
                }),
              )
            }
          />
        </View>
      </Sheet>
    </Screen>
  );
}
