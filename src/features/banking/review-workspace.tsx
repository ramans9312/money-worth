import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useSQLiteContext } from "expo-sqlite";
import { useLocalSearchParams, useRouter } from "expo-router";
import { getAppProfile } from "@/features/settings/repository";
import { MonthNavigation } from "@/shared/month-navigation";
import { displayDate, isValidLocalDate, monthDate } from "@/shared/dates";
import { listCategories } from "@/features/categories/repository";
import {
  formatMoney,
  minorToInput,
  parseNonNegativeMoneyToMinor,
} from "@/shared/money";
import { useAppTheme } from "@/shared/theme";
import {
  AppButton,
  BodyText,
  Card,
  ChoiceChips,
  MultiChoiceChips,
  EmptyState,
  Field,
  PageHeader,
  QueryError,
  Screen,
  Sheet,
  uiStyles,
} from "@/shared/ui";
import { DateField } from "@/shared/date-field";
import { historyRange, sydneyDate } from "./normalise";
import { useBankSync } from "./provider";
import { listPendingMatchCandidates } from "./pending-match-candidates";
import { PendingMatchReview } from "./pending-match-review";
import {
  discretionarySummary,
  eligibleDiscretionaryDecision,
  discretionaryDecisionLabel,
  listAccounts,
  getBankingPreferences,
  proportionalMinor,
  listReviewTransactions,
  setDecisions,
  undoDecisions,
  type ReviewFilters,
  type ReviewFilterState,
  type ReviewTransaction,
  type UndoDecision,
} from "./repository";

const stateOptions: { value: ReviewFilterState; label: string }[] = [
  { value: "unreviewed", label: "Unreviewed" },
  { value: "full", label: "Discretionary" },
  { value: "partial", label: "Partial discretionary" },
  { value: "none", label: "Non-discretionary" },
  { value: "transfer", label: "Transfers" },
  { value: "pending", label: "Pending" },
  { value: "attention", label: "Needs attention" },
];

export function ReviewWorkspace() {
  const db = useSQLiteContext(),
    queries = useQueryClient(),
    router = useRouter(),
    { colors } = useAppTheme(),
    sync = useBankSync();
  const params = useLocalSearchParams<{
    month?: string;
    review?: string;
    days?: string;
  }>();
  const [month, setMonth] = useState(params.month ?? sydneyDate().slice(0, 7));
  const requestedDays = Number(params.days);
  const initial = historyRange(
    Number.isInteger(requestedDays) &&
      requestedDays > 0 &&
      requestedDays <= 2557
      ? requestedDays
      : 30,
  );
  const [from, setFrom] = useState(initial.from),
    [to, setTo] = useState(initial.to),
    [range, setRange] = useState(Boolean(params.review));
  const [view, setView] = useState<"review" | "all">("review"),
    [states, setStates] = useState<ReviewFilterState[]>([]),
    [search, setSearch] = useState(""),
    [accountIds, setAccountIds] = useState<string[]>([]);
  const [kinds, setKinds] = useState<("income" | "expense")[]>([]),
    [categoryIds, setCategoryIds] = useState<string[]>([]),
    [categorySearch, setCategorySearch] = useState("");
  const [minAmount, setMinAmount] = useState(""),
    [maxAmount, setMaxAmount] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false),
    [selection, setSelection] = useState<string[] | null>(null),
    [bulk, setBulk] = useState<"full" | "none" | null>(null),
    [overwrite, setOverwrite] = useState("no");
  const [split, setSplit] = useState<ReviewTransaction | null>(null),
    [splitAmount, setSplitAmount] = useState(""),
    [error, setError] = useState<string | null>(null),
    [message, setMessage] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [undo, setUndo] = useState<UndoDecision[]>([]);
  const [incomingMonth, setIncomingMonth] = useState(params.month);
  // Update only this component when navigation supplies a different month.
  if (incomingMonth !== params.month) {
    setIncomingMonth(params.month);
    if (params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month)) {
      setMonth(params.month);
      setRange(false);
      setSelection(null);
    }
  }
  const profile = useQuery({
    queryKey: ["profile"],
    queryFn: () => getAppProfile(db),
  });
  const accounts = useQuery({
    queryKey: ["bank-accounts"],
    queryFn: () => listAccounts(db),
  });
  const preferences = useQuery({
    queryKey: ["banking-preferences-summary"],
    queryFn: () => getBankingPreferences(db),
  });
  const categories = useQuery({
    queryKey: ["transaction-categories-filter"],
    queryFn: () => listCategories(db, "transaction", undefined, true),
  });
  const summary = useQuery({
    queryKey: ["discretionary", month],
    queryFn: () => discretionarySummary(db, month),
  });
  const filter: ReviewFilters = {
    kinds,
    categoryIds,
    from: range ? from : monthDate(month, 1),
    to: range ? to : monthDate(month, 31),
    search,
    accountIds,
    states: view === "review" ? ["review"] : states,
    minMinor: minAmount
      ? (parseNonNegativeMoneyToMinor(minAmount) ?? undefined)
      : undefined,
    maxMinor: maxAmount
      ? (parseNonNegativeMoneyToMinor(maxAmount) ?? undefined)
      : undefined,
  };
  const filterError =
    (minAmount && parseNonNegativeMoneyToMinor(minAmount) === null) ||
    (maxAmount && parseNonNegativeMoneyToMinor(maxAmount) === null)
      ? "Enter valid amounts with at most two decimals."
      : filter.minMinor !== undefined &&
          filter.maxMinor !== undefined &&
          filter.minMinor > filter.maxMinor
        ? "Minimum amount must not exceed maximum amount."
        : range &&
            (!isValidLocalDate(from) || !isValidLocalDate(to) || from > to)
          ? "Choose valid dates with the start before the end."
          : null;
  const rows = useInfiniteQuery({
    enabled: !filterError,
    queryKey: ["review-transactions", filter],
    queryFn: ({ pageParam }) =>
      listReviewTransactions(db, { ...filter, offset: pageParam, limit: 60 }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.length === 60 ? pages.length * 60 : undefined,
  });
  const data = rows.data?.pages.flat() ?? [];
  const settledIds = data
    .filter((row) => row.source === "bank" && row.status === "POSTED")
    .map((row) => row.id);
  const pendingMatches = useQuery({
    queryKey: ["pending-match-candidates", settledIds],
    queryFn: () => listPendingMatchCandidates(db, settledIds),
    enabled: settledIds.length > 0,
  });
  const currency = profile.data?.baseCurrency ?? "AUD",
    locale = profile.data?.locale ?? "en-AU",
    money = (amount: number) => formatMoney(amount, currency, locale);
  async function act(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await task();
      await queries.invalidateQueries();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The decision could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function decide(
    ids: string[],
    state: "full" | "none" | "partial",
    amount = 0,
    replace = false,
  ) {
    await act(async () => {
      const saved = await setDecisions(
        db,
        ids,
        state,
        amount,
        replace,
        Boolean(bulk),
      );
      setUndo(saved);
      setMessage(
        `${ids.length} ${ids.length === 1 ? "decision" : "decisions"} saved`,
      );
      setSplit(null);
      setBulk(null);
      setSelection(null);
    });
  }
  function openSplit(row: ReviewTransaction) {
    setError(null);
    setSplit(row);
    setSplitAmount(
      row.state === "partial" ? minorToInput(row.allocation_minor) : "",
    );
  }
  const stateFilterLabel =
    view === "review"
      ? "Needs review"
      : states.length
        ? stateOptions
            .filter((option) => states.includes(option.value))
            .map((option) => option.label)
            .join(" + ")
        : "All review states";
  return (
    <Screen scroll={false}>
      <FlatList
        data={data}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        contentContainerStyle={{
          padding: 20,
          paddingBottom: 40,
          gap: 12,
          width: "100%",
          maxWidth: 760,
          alignSelf: "center",
        }}
        ListHeaderComponent={
          <View style={{ gap: 16, paddingBottom: 4 }}>
            <PageHeader
              title="Transactions"
              action={
                <AppButton
                  label="Import / Sync"
                  variant="secondary"
                  onPress={() => router.push("/bank-accounts")}
                />
              }
            />
            <ChoiceChips
              value={view}
              onChange={(value) => {
                setView(value);
                setSelection(null);
              }}
              options={[
                { value: "review", label: "Review" },
                { value: "all", label: "All transactions" },
              ]}
            />
            <MonthNavigation
              month={month}
              locale={locale}
              onChange={(value) => {
                setMonth(value);
                setRange(false);
                setSelection(null);
              }}
            />
            <BodyText muted>
              {range ? `${from} to ${to}` : "Calendar month"} ·{" "}
              {accounts.data?.filter((account) => account.selected).length ?? 0}{" "}
              tracked accounts · manual entries{" "}
              {preferences.data?.includeManual === false
                ? "excluded"
                : "included"}
            </BodyText>
            {summary.data ? (
              <BodyText>
                {summary.data.unreviewedCount} expenses to review this month ·{" "}
                {money(summary.data.unreviewedMinor)} unreviewed
              </BodyText>
            ) : null}
            <Field
              label="Search transactions"
              placeholder="Merchant, description, account or note"
              value={search}
              onChangeText={(value) => {
                setSearch(value);
                if (selection) {
                  setSelection([]);
                  setMessage("Selection cleared when search changed.");
                }
              }}
            />
            <View style={[uiStyles.row, { flexWrap: "wrap" }]}>
              <AppButton
                label="Filters"
                variant="secondary"
                onPress={() => {
                  setSelection(null);
                  setFiltersOpen(true);
                }}
              />
              <AppButton
                label={selection ? "Cancel selection" : "Select transactions"}
                variant="secondary"
                onPress={() => setSelection(selection ? null : [])}
              />
              <AppButton
                label="Add manual entry"
                variant="ghost"
                onPress={() => router.push("/transaction")}
              />
              <AppButton
                label="Exclusion rules"
                variant="ghost"
                onPress={() => router.push("/transaction-rules")}
              />
              <AppButton
                label="Discretionary rules"
                variant="secondary"
                onPress={() => router.push("/discretionary-rules")}
              />
            </View>
            {filterError ? <BodyText>{filterError}</BodyText> : null}
            {range ||
            accountIds.length > 0 ||
            (view === "all" && states.length > 0) ||
            minAmount ||
            maxAmount ||
            kinds.length > 0 ||
            categoryIds.length > 0 ? (
              <View style={[uiStyles.row, { flexWrap: "wrap" }]}>
                <BodyText muted>
                  {accountIds.length
                    ? accounts.data
                        ?.filter((account) => accountIds.includes(account.id))
                        .map((account) => account.alias ?? account.name)
                        .join(" + ") + " · "
                    : ""}
                  {stateFilterLabel}
                  {minAmount ? ` · Minimum ${minAmount}` : ""}
                  {maxAmount ? ` · Maximum ${maxAmount}` : ""}
                  {kinds.length
                    ? ` · ${kinds.map((kind) => (kind === "expense" ? "Expenses" : "Income")).join(" + ")}`
                    : ""}
                  {categoryIds.length
                    ? ` · ${
                        categories.data
                          ?.filter((category) =>
                            categoryIds.includes(category.id),
                          )
                          .map((category) => category.name)
                          .join(" + ") ?? "Categories"
                      }`
                    : ""}
                </BodyText>
                <AppButton
                  label="Clear filters"
                  variant="ghost"
                  onPress={() => {
                    setStates([]);
                    setAccountIds([]);
                    setRange(false);
                    setMinAmount("");
                    setMaxAmount("");
                    setSearch("");
                    setKinds([]);
                    setCategoryIds([]);
                    setCategorySearch("");
                    setSelection(null);
                  }}
                />
              </View>
            ) : null}
            {selection ? (
              <Card>
                <BodyText>
                  {selection.length} eligible transactions selected ·{" "}
                  {money(
                    data
                      .filter((row) => selection.includes(row.id))
                      .reduce(
                        (sum, row) => sum + Math.abs(row.signed_minor ?? 0),
                        0,
                      ),
                  )}{" "}
                  full amount
                </BodyText>
                <View style={[uiStyles.row, { flexWrap: "wrap" }]}>
                  <AppButton
                    label="Bulk discretionary"
                    disabled={!selection.length || busy}
                    onPress={() => setBulk("full")}
                  />
                  <AppButton
                    label="Bulk not discretionary"
                    variant="secondary"
                    disabled={!selection.length || busy}
                    onPress={() => setBulk("none")}
                  />
                </View>
              </Card>
            ) : null}
            {message ? (
              <Card>
                <BodyText>{message}</BodyText>
                {undo.length ? (
                  <AppButton
                    label="Undo last decision"
                    variant="secondary"
                    disabled={busy}
                    onPress={() =>
                      void act(async () => {
                        await undoDecisions(db, undo);
                        setUndo([]);
                        setMessage("Decision undone");
                      })
                    }
                  />
                ) : null}
              </Card>
            ) : null}
            {error ? <BodyText>{error}</BodyText> : null}
            {sync.busy ? (
              <BodyText muted>
                Import running · your review choices are saved separately.
              </BodyText>
            ) : null}
            <QueryError
              queries={[profile, accounts, summary, rows, pendingMatches]}
            />
          </View>
        }
        renderItem={({ item, index }) => {
          const eligible = eligibleDiscretionaryDecision(item),
            label = item.needs_review
              ? `${discretionaryDecisionLabel(item, money)} · Source changed · review again`
              : item.classification === "transfer"
                ? "Own-account transfer"
                : item.classification === "refund"
                  ? "Refund"
                  : item.duplicate_of
                    ? "Linked manual duplicate"
                    : discretionaryDecisionLabel(item, money);
          const date = item.occurred_on ?? "Date needs attention";
          return (
            <View style={{ gap: 8 }}>
              {index === 0 ||
              data[index - 1].occurred_on !== item.occurred_on ? (
                <BodyText muted>{displayDate(date, locale)}</BodyText>
              ) : null}
              <Card style={{ gap: 12 }}>
                <Pressable
                  accessibilityRole={
                    selection && eligible ? "checkbox" : "button"
                  }
                  accessibilityLabel={`${selection && eligible ? "Select" : "Details for"} ${item.description}`}
                  accessibilityState={
                    selection && eligible
                      ? { checked: selection.includes(item.id) }
                      : undefined
                  }
                  onPress={() => {
                    if (selection && eligible)
                      setSelection(
                        selection.includes(item.id)
                          ? selection.filter((id) => id !== item.id)
                          : [...selection, item.id],
                      );
                    else
                      router.push({
                        pathname: "/bank-transaction",
                        params: { id: item.id },
                      });
                  }}
                  style={{ minHeight: 48, gap: 8 }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 12,
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          fontSize: 17,
                          fontWeight: "600",
                          color: colors.text,
                        }}
                      >
                        {selection && eligible
                          ? selection.includes(item.id)
                            ? "☑ "
                            : "☐ "
                          : ""}
                        {item.description}
                      </Text>
                    </View>
                    <Text
                      style={{
                        fontSize: 17,
                        fontWeight: "600",
                        color:
                          (item.signed_minor ?? 0) < 0
                            ? colors.expense
                            : colors.income,
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {item.signed_minor === null
                        ? "Amount unavailable"
                        : money(item.signed_minor)}
                    </Text>
                  </View>
                  <BodyText muted>
                    {item.account_name} ·{" "}
                    {item.status === "PENDING"
                      ? "Pending"
                      : item.status === "POSTED"
                        ? "Settled"
                        : "Status unknown"}
                  </BodyText>
                  <BodyText>{label}</BodyText>
                  {item.aggregate_exclusion ? (
                    <BodyText muted>
                      Excluded from aggregate{" "}
                      {(item.signed_minor ?? 0) < 0 ? "expenditure" : "income"}{" "}
                      · rule “{item.aggregate_exclusion}”
                    </BodyText>
                  ) : null}
                  {item.status === "PENDING" ? (
                    <BodyText muted>
                      Reviewed discretionary amounts count now. Aggregate totals
                      update after settlement.
                    </BodyText>
                  ) : null}
                  {item.attention ? (
                    <BodyText>{item.attention}</BodyText>
                  ) : null}
                </Pressable>
                {!selection &&
                item.source === "bank" &&
                item.status === "POSTED" ? (
                  <PendingMatchReview
                    settled={item}
                    candidates={pendingMatches.data?.[item.id] ?? []}
                    money={money}
                    locale={locale}
                    disabled={busy}
                    onMatched={() => {
                      setUndo([]);
                      setSelection(null);
                      setMessage(
                        "Pending transaction matched. The settled entry keeps the saved choice and counts once.",
                      );
                    }}
                  />
                ) : null}
                {eligible && !selection ? (
                  <View style={[uiStyles.row, { flexWrap: "wrap", gap: 8 }]}>
                    <AppButton
                      label="Discretionary"
                      disabled={busy}
                      onPress={() => void decide([item.id], "full")}
                    />
                    <AppButton
                      label="Not discretionary"
                      variant="secondary"
                      disabled={busy}
                      onPress={() => void decide([item.id], "none")}
                    />
                    <AppButton
                      label="Split amount"
                      variant="ghost"
                      disabled={busy}
                      onPress={() => openSplit(item)}
                    />
                  </View>
                ) : null}
              </Card>
            </View>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            title={
              filterError
                ? "Adjust the transaction filters"
                : rows.isPending
                  ? "Loading transactions…"
                  : view === "review"
                    ? "Nothing left in this review queue"
                    : "No matching transactions"
            }
            detail={
              filterError ??
              (view === "review"
                ? "Import history or adjust your date range. Previously saved decisions are available under All transactions."
                : "Try another range, account or search.")
            }
            action={
              <AppButton
                label={
                  view === "review" ? "See all transactions" : "Clear search"
                }
                variant="secondary"
                onPress={() => {
                  setView("all");
                  setSearch("");
                  setStates([]);
                  setSelection(null);
                }}
              />
            }
          />
        }
        ListFooterComponent={
          rows.hasNextPage ? (
            <AppButton
              label={
                rows.isFetchingNextPage ? "Loading…" : "Load more transactions"
              }
              variant="secondary"
              disabled={rows.isFetchingNextPage}
              onPress={() => void rows.fetchNextPage()}
            />
          ) : null
        }
      />
      <Sheet
        title="Split discretionary amount"
        visible={Boolean(split)}
        onClose={() => setSplit(null)}
      >
        <BodyText>
          {split?.description} · Full purchase{" "}
          {money(Math.abs(split?.signed_minor ?? 0))}
        </BodyText>
        <Field
          label="Discretionary amount"
          amount
          value={splitAmount}
          onChangeText={(value) => {
            setSplitAmount(value);
            setError(null);
          }}
          keyboardType="decimal-pad"
          error={error ?? undefined}
        />
        <View style={uiStyles.row}>
          {[25, 50, 75].map((percent) => (
            <AppButton
              key={percent}
              label={`${percent}%`}
              variant="secondary"
              onPress={() =>
                setSplitAmount(
                  minorToInput(
                    proportionalMinor(
                      Math.abs(split?.signed_minor ?? 0),
                      percent,
                      100,
                    ),
                  ),
                )
              }
            />
          ))}
        </View>
        <BodyText muted>
          {parseNonNegativeMoneyToMinor(splitAmount) !== null &&
          parseNonNegativeMoneyToMinor(splitAmount)! <=
            Math.abs(split?.signed_minor ?? 0)
            ? `Not discretionary: ${money(Math.abs(split?.signed_minor ?? 0) - parseNonNegativeMoneyToMinor(splitAmount)!)}`
            : "Enter a discretionary amount between zero and the full purchase."}
        </BodyText>
        <AppButton
          label="Save split"
          disabled={busy}
          onPress={() => {
            const amount = parseNonNegativeMoneyToMinor(splitAmount);
            if (amount === null) {
              setError(
                "Enter zero or a positive amount with at most two decimals.",
              );
              return;
            }
            void decide([split!.id], "partial", amount);
          }}
        />
      </Sheet>
      <Sheet
        title="Apply bulk decision"
        visible={Boolean(bulk)}
        onClose={() => setBulk(null)}
      >
        <BodyText>
          {selection?.length ?? 0} explicitly selected transactions will be
          marked {bulk === "full" ? "fully discretionary" : "not discretionary"}
          .
        </BodyText>
        <ChoiceChips
          value={overwrite}
          onChange={setOverwrite}
          options={[
            { value: "no", label: "Protect reviewed choices" },
            { value: "yes", label: "Overwrite reviewed choices" },
          ]}
        />
        {error ? <BodyText>{error}</BodyText> : null}
        <AppButton
          label="Apply selected decisions"
          disabled={busy}
          onPress={() =>
            void decide(selection ?? [], bulk!, 0, overwrite === "yes")
          }
        />
      </Sheet>
      <Sheet
        title="Transaction filters"
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
      >
        <FlatList
          data={[]}
          renderItem={() => null}
          ListHeaderComponent={
            <View style={{ gap: 14 }}>
              <ChoiceChips
                value={range ? "range" : "month"}
                onChange={(value) => setRange(value === "range")}
                options={[
                  { value: "month", label: "Viewed month" },
                  { value: "range", label: "Date range" },
                ]}
              />
              {range ? (
                <>
                  <DateField
                    label="From date"
                    value={from}
                    onChange={setFrom}
                  />
                  <DateField label="To date" value={to} onChange={setTo} />
                </>
              ) : null}
              <BodyText muted>
                Choose multiple options in each group. Results match any
                selected option within a group, and must also match the other
                groups. All clears the selections in that group.
              </BodyText>
              <BodyText>Decision / status (All transactions)</BodyText>
              <MultiChoiceChips
                values={view === "review" ? [] : states}
                onChange={(values) => {
                  setStates(values);
                  setView("all");
                }}
                options={stateOptions}
                allLabel="All decisions and statuses"
              />
              <BodyText>Accounts</BodyText>
              <MultiChoiceChips
                values={accountIds}
                onChange={setAccountIds}
                allLabel="All tracked accounts"
                options={
                  accounts.data
                    ?.filter((account) => account.selected)
                    .map((account) => ({
                      value: account.id,
                      label: account.alias ?? account.name,
                    })) ?? []
                }
              />
              <BodyText>Money direction</BodyText>
              <MultiChoiceChips
                values={kinds}
                onChange={(values) => {
                  setKinds(values);
                  if (values.includes("income")) setView("all");
                }}
                allLabel="All directions"
                options={[
                  { value: "income", label: "Income" },
                  { value: "expense", label: "Expenses" },
                ]}
              />
              <BodyText>
                Categories
                {categoryIds.length
                  ? " · " + categoryIds.length + " selected"
                  : ""}
              </BodyText>
              <Field
                label="Find categories"
                value={categorySearch}
                onChangeText={setCategorySearch}
                placeholder="Search category names"
              />
              <MultiChoiceChips
                values={categoryIds}
                onChange={(values) => {
                  setCategoryIds(values);
                  if (
                    categories.data?.some(
                      (category) =>
                        values.includes(category.id) &&
                        category.kind === "income",
                    )
                  )
                    setView("all");
                }}
                allLabel="All categories"
                options={
                  categories.data
                    ?.filter((category) =>
                      category.name
                        .toLocaleLowerCase()
                        .includes(categorySearch.toLocaleLowerCase()),
                    )
                    .map((category) => ({
                      value: category.id,
                      label: category.name,
                    })) ?? []
                }
              />
              <Field
                label="Minimum amount"
                value={minAmount}
                onChangeText={setMinAmount}
                keyboardType="decimal-pad"
              />
              <Field
                label="Maximum amount"
                value={maxAmount}
                onChangeText={setMaxAmount}
                keyboardType="decimal-pad"
              />
              <AppButton
                label="Apply filters"
                disabled={Boolean(filterError)}
                onPress={() => {
                  setSelection(null);
                  setFiltersOpen(false);
                }}
              />
              {filterError ? <BodyText>{filterError}</BodyText> : null}
            </View>
          }
        />
      </Sheet>
    </Screen>
  );
}
