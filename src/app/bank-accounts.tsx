import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSQLiteContext } from "expo-sqlite";
import { useRouter } from "expo-router";
import {
  bankingAvailable,
  bankingClient,
  bankingMode,
  demoControls,
} from "@/features/banking/client";
import { useBankSync } from "@/features/banking/provider";
import {
  listAccounts,
  setAccountSelected,
  setAccountAlias,
  mergeCoverageIntervals,
  includeManualEntries,
  type CoverageInterval,
  type BankAccount,
} from "@/features/banking/repository";
import { historyRange } from "@/features/banking/normalise";
import type { SyncState } from "@/features/banking/importer";
import { useAppTheme } from "@/shared/theme";
import {
  AppButton,
  BodyText,
  Card,
  ChoiceChips,
  Field,
  PageHeader,
  QueryError,
  Screen,
  SectionTitle,
  Sheet,
  uiStyles,
} from "@/shared/ui";

export default function BankAccountsScreen() {
  const db = useSQLiteContext(),
    queries = useQueryClient(),
    router = useRouter(),
    sync = useBankSync(),
    { colors } = useAppTheme();
  const [days, setDays] = useState("30"),
    [mode, setMode] = useState<"incremental" | "range">("incremental"),
    [message, setMessage] = useState<string | null>(null),
    [editing, setEditing] = useState<BankAccount | null>(null),
    [alias, setAlias] = useState("");
  const accounts = useQuery({
    queryKey: ["bank-accounts"],
    queryFn: () => listAccounts(db),
  });
  const states = useQuery({
    queryKey: ["bank-sync-state"],
    queryFn: () => db.getAllAsync<SyncState>("SELECT * FROM bank_sync_state"),
  });
  const [grants, setGrants] = useState<string[]>([]);
  const coverage = useQuery({
    queryKey: ["bank-coverage"],
    queryFn: () =>
      db.getAllAsync<CoverageInterval & { account_id: string }>(
        "SELECT account_id,from_on,to_on FROM bank_sync_coverage",
      ),
  });
  const manual = useQuery({
    queryKey: ["banking-preferences"],
    queryFn: () =>
      db.getFirstAsync<{ include_manual: number }>(
        "SELECT include_manual FROM banking_preferences WHERE id=1",
      ),
  });
  const selected = accounts.data?.filter((account) => account.selected) ?? [];
  let rangeText: string;
  try {
    const range = historyRange(Number(days));
    rangeText = `${range.from} to ${range.to} · inclusive`;
  } catch {
    rangeText = "Enter a whole number of days from 1 to 2,557.";
  }
  async function change(task: () => Promise<unknown>) {
    setMessage(null);
    try {
      await task();
      await queries.invalidateQueries();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not save account settings.",
      );
    }
  }
  return (
    <Screen safeTop={false}>
      <PageHeader title="Bank accounts" />
      <BodyText muted>{bankingMode}</BodyText>
      <AppButton
        label="Aggregate exclusion rules"
        variant="secondary"
        onPress={() => router.push("/transaction-rules")}
      />
      <AppButton
        label="Discretionary rules"
        variant="secondary"
        onPress={() => router.push("/discretionary-rules")}
      />
      <Card>
        <SectionTitle>Accounts to track</SectionTitle>
        <BodyText muted>
          Checked accounts are imported and included in both spending reports.
          Unchecking retains history and decisions, and recalculates past
          reports. It does not change Openfeed consent.
        </BodyText>
        <AppButton
          label={sync.busy ? "Connecting…" : "Refresh accounts"}
          disabled={sync.busy || !bankingAvailable}
          variant="secondary"
          onPress={() => void sync.refresh()}
        />
        {sync.error ? <BodyText>{sync.error}</BodyText> : null}
        <QueryError queries={[accounts, states]} />
        {accounts.data?.length === 0 ? (
          <BodyText>
            {bankingAvailable
              ? "No accounts loaded. Refresh to discover accounts shared with MoneyWorth."
              : "No accounts loaded."}
          </BodyText>
        ) : null}
        {accounts.data?.map((account) => {
          const state = states.data?.find(
            (item) => item.account_id === account.id,
          );
          return (
            <View
              key={account.id}
              style={{
                gap: 8,
                borderTopWidth: 1,
                borderColor: colors.border,
                paddingTop: 12,
              }}
            >
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={`Track ${account.alias ?? account.name}`}
                accessibilityState={{
                  checked: Boolean(account.selected),
                  disabled:
                    sync.busy || (!account.available && !account.selected),
                }}
                disabled={
                  sync.busy || (!account.available && !account.selected)
                }
                onPress={() =>
                  void change(() =>
                    setAccountSelected(db, account.id, !account.selected),
                  )
                }
                style={({ pressed }) => ({
                  minHeight: 64,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 12,
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <Text style={{ fontSize: 24, color: colors.primary }}>
                  {account.selected ? "☑" : "☐"}
                </Text>
                <View style={{ flex: 1, gap: 4 }}>
                  <SectionTitle>{account.alias ?? account.name}</SectionTitle>
                  <BodyText muted>
                    {account.provider} ·{" "}
                    {account.masked_number ?? account.account_type}
                  </BodyText>
                  <BodyText muted>
                    {account.available
                      ? state?.last_success_at
                        ? `Last imported ${new Date(state.last_success_at).toLocaleString()}`
                        : "Not imported yet"
                      : "No longer available in this grant"}
                  </BodyText>
                </View>
              </Pressable>
              {state?.coverage_from ? (
                <BodyText muted>
                  Queried ranges:{" "}
                  {mergeCoverageIntervals(
                    coverage.data?.filter(
                      (interval) => interval.account_id === account.id,
                    ) ?? [],
                  )
                    .map(
                      (interval) => `${interval.from_on} to ${interval.to_on}`,
                    )
                    .join("; ") ||
                    `${state.coverage_from} to ${state.coverage_to}`}
                  {state.outstanding_from ? " · History still outstanding" : ""}
                </BodyText>
              ) : null}
              {state?.next_retry_at ? (
                <BodyText muted>
                  Next automatic history retry:{" "}
                  {new Date(state.next_retry_at).toLocaleString()}. Manual retry
                  is available now.
                </BodyText>
              ) : null}
              {state?.last_result ? (
                <BodyText muted>{state.last_result}</BodyText>
              ) : null}
              {state?.last_attempt_at &&
              (!state.last_success_at ||
                state.last_attempt_at > state.last_success_at) ? (
                <AppButton
                  label={`Retry ${account.alias ?? account.name}`}
                  variant="secondary"
                  disabled={
                    sync.busy || !account.selected || !account.available
                  }
                  onPress={() =>
                    void sync.sync(mode, Number(days), [account.id])
                  }
                />
              ) : null}
              <AppButton
                label={`Rename ${account.alias ?? account.name}`}
                variant="ghost"
                disabled={sync.busy}
                onPress={() => {
                  setEditing(account);
                  setAlias(account.alias ?? account.name);
                }}
              />
            </View>
          );
        })}
      </Card>
      <Card>
        <SectionTitle>Import transactions</SectionTitle>
        <ChoiceChips
          value={mode}
          onChange={setMode}
          options={[
            { value: "incremental", label: "Sync new" },
            { value: "range", label: "Days back" },
          ]}
        />
        {mode === "range" ||
        selected.some(
          (account) =>
            !states.data?.find((state) => state.account_id === account.id)
              ?.checkpoint,
        ) ? (
          <>
            <BodyText muted>Initial history / manual import</BodyText>
            <ChoiceChips
              value={days}
              onChange={setDays}
              options={["7", "30", "90", "365"].map((value) => ({
                value,
                label: `${value} days`,
              }))}
            />
            <Field
              label="Days back"
              value={days}
              onChangeText={setDays}
              keyboardType="number-pad"
            />
            <BodyText muted>{rangeText}</BodyText>
          </>
        ) : (
          <BodyText muted>
            Imports since each account&apos;s last completed sync, with a 14-day
            overlap. Previously imported history is reconciled monthly.
          </BodyText>
        )}
        <BodyText>{selected.length} selected accounts</BodyText>
        <BodyText muted>
          MoneyWorth&apos;s import time is shown separately from the bank&apos;s
          refresh cycle. A queried range does not guarantee complete bank
          history.
        </BodyText>
        {sync.progress ? (
          <BodyText>
            Account {sync.progress.accountIndex}/{sync.progress.accountCount} ·{" "}
            {sync.progress.accountName} · page {sync.progress.page} ·{" "}
            {sync.progress.records} records
          </BodyText>
        ) : null}
        <AppButton
          label={
            sync.busy
              ? "Importing…"
              : mode === "range"
                ? "Import selected history"
                : "Sync transactions"
          }
          disabled={
            sync.busy ||
            !bankingAvailable ||
            !selected.some((account) => account.available) ||
            !Number.isSafeInteger(Number(days)) ||
            Number(days) < 1 ||
            Number(days) > 2557
          }
          onPress={() => void sync.sync(mode, Number(days))}
        />
        {sync.busy ? (
          <AppButton
            label="Cancel import"
            variant="secondary"
            onPress={sync.cancel}
          />
        ) : null}
        {sync.results.map((result) => (
          <View key={result.accountId} style={{ gap: 8 }}>
            <BodyText>
              {
                accounts.data?.find(
                  (account) => account.id === result.accountId,
                )?.name
              }
              : {result.status} · {result.added} new · {result.updated} updated
              · {result.unchanged} unchanged · {result.pending} pending ·{" "}
              {result.attention} need attention
            </BodyText>
            {result.error ? (
              <>
                <BodyText>{result.error}</BodyText>
                <AppButton
                  label="Retry account"
                  variant="secondary"
                  disabled={sync.busy}
                  onPress={() =>
                    void sync.sync(mode, Number(days), [result.accountId])
                  }
                />
              </>
            ) : null}
          </View>
        ))}
        {sync.results.some((result) => result.status === "success") ? (
          <AppButton
            label="Review transactions"
            onPress={() =>
              router.push({
                pathname: "/(tabs)/entries",
                params: { review: "yes", days },
              })
            }
          />
        ) : null}
      </Card>
      <Card>
        <SectionTitle>Manual entries in reports</SectionTitle>
        <BodyText muted>
          Keep existing manual entries included, or report on bank accounts
          only. Entries and annotations remain stored.
        </BodyText>
        <ChoiceChips
          value={manual.data?.include_manual ? "yes" : "no"}
          onChange={(value) =>
            void change(() => includeManualEntries(db, value === "yes"))
          }
          options={[
            { value: "yes", label: "Include manual" },
            { value: "no", label: "Bank accounts only" },
          ]}
        />
      </Card>
      {sync.error ? (
        <Card>
          <BodyText>{sync.error}</BodyText>
          <AppButton
            label="List available grants"
            variant="secondary"
            disabled={sync.busy}
            onPress={() =>
              void change(async () => setGrants(await bankingClient.grants()))
            }
          />
          {grants.map((grant, index) => (
            <AppButton
              key={grant}
              label={`Use disclosure grant ${index + 1}`}
              variant="secondary"
              onPress={() => void sync.refresh(grant)}
            />
          ))}
        </Card>
      ) : null}
      {message ? <BodyText>{message}</BodyText> : null}
      {demoControls ? (
        <Card>
          <SectionTitle>Browser test controls</SectionTitle>
          <AppButton
            label="Demo settle pending"
            variant="secondary"
            onPress={() => {
              demoControls!.settlePending();
              setMessage(
                "Synthetic pending charge will settle at $28 on the next sync.",
              );
            }}
          />
          <AppButton
            label="Demo broker transfers"
            variant="secondary"
            onPress={() => {
              demoControls!.addBrokerTransfers();
              setMessage(
                "Synthetic broker transfers will appear on the next sync.",
              );
            }}
          />
          <BodyText muted>
            Synthetic fixture only. These controls and records are excluded from
            Android.
          </BodyText>
          <View style={[uiStyles.row, { flexWrap: "wrap" }]}>
            {(["normal", "empty", "failed", "slow"] as const).map((value) => (
              <AppButton
                key={value}
                label={`Demo ${value}`}
                variant="secondary"
                onPress={() => {
                  demoControls!.setBehaviour(value);
                  setMessage(`Demo response: ${value}`);
                }}
              />
            ))}
          </View>
        </Card>
      ) : null}
      <Sheet
        title="Account alias"
        visible={Boolean(editing)}
        onClose={() => setEditing(null)}
      >
        <Field label="Account name" value={alias} onChangeText={setAlias} />
        <AppButton
          label="Save account name"
          onPress={() =>
            void change(async () => {
              await setAccountAlias(db, editing!.id, alias);
              setEditing(null);
            })
          }
        />
      </Sheet>
    </Screen>
  );
}
