import { useState } from "react";
import Constants from "expo-constants";
import type { File } from "expo-file-system";
import {
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";

import {
  chooseAndValidateBackup,
  exportBackup,
  replaceFromBackup,
  shareBackupFile,
  writeBackupFile,
  listSafetyBackups,
  readBackupFile,
} from "@/features/backup/service";
import {
  clearAllFinancialData,
  getAppProfile,
} from "@/features/settings/repository";
import type { ThemePreference } from "@/shared/models";
import { ReviewReminderSettings } from "@/features/reminders/settings";
import { useReviewReminder } from "@/features/reminders/provider";
import { queryKeys } from "@/shared/query-keys";
import { useAppTheme } from "@/shared/theme";
import {
  AppButton,
  BodyText,
  Card,
  ChoiceChips,
  Disclosure,
  QueryError,
  LoadingState,
  Screen,
  SectionTitle,
  Title,
  uiStyles,
} from "@/shared/ui";

function confirm(
  title: string,
  message: string,
  destructive = false,
): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        {
          text: destructive ? "Replace" : "Continue",
          style: destructive ? "destructive" : "default",
          onPress: () => resolve(true),
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export default function SettingsScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors, preference, updatePreference } = useAppTheme();
  const reminder = useReviewReminder();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const safetyCopies = useQuery({
    enabled: Platform.OS !== "web",
    queryKey: ["safety-backups"],
    queryFn: listSafetyBackups,
  });
  if (profile.isError)
    return (
      <Screen>
        <QueryError queries={[profile]} />
      </Screen>
    );
  if (!profile.data)
    return (
      <Screen>
        <LoadingState />
      </Screen>
    );

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await task();
    } catch (reason) {
      setMessage(
        reason instanceof Error ? reason.message : "The operation failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function restore(safetyCopy?: File) {
    await run(async () => {
      const backup = safetyCopy
        ? await readBackupFile(safetyCopy)
        : await chooseAndValidateBackup();
      if (!backup) return;
      await writeBackupFile(db, "moneyworth-safety-backup");
      await safetyCopies.refetch();
      const approved = await confirm(
        "Replace local data?",
        "Backup exported " +
          backup.exportedAt.slice(0, 10) +
          ". Contains " +
          backup.data.transactions.filter((row) => !row.deleted_at).length +
          " entries, " +
          backup.data.net_worth_items.filter((row) => !row.deleted_at).length +
          " net-worth items and " +
          backup.data.net_worth_value_history.filter((row) => !row.deleted_at)
            .length +
          " value records. This replaces your current financial data, including newer entries. A safety copy has been saved on this device; you can restore it under Data & Backup.",
        true,
      );
      if (!approved) return;
      await replaceFromBackup(db, backup);
      await queryClient.invalidateQueries();
      setMessage("Backup restored successfully.");
    });
  }

  function clearData() {
    Alert.alert(
      "Clear all financial data?",
      "This removes transactions, net-worth items, and history from this device. Export a backup first if needed.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear",
          style: "destructive",
          onPress: () =>
            run(async () => {
              await reminder.save({ ...reminder.preferences, enabled: false });
              await clearAllFinancialData(db);
              queryClient.clear();
              router.replace("/onboarding");
            }),
        },
      ],
    );
  }

  const categoryLinks: {
    label: string;
    domain: "transaction" | "net-worth";
    kind: string;
  }[] = [
    { label: "Expense categories", domain: "transaction", kind: "expense" },
    { label: "Income categories", domain: "transaction", kind: "income" },
    { label: "Asset categories", domain: "net-worth", kind: "asset" },
    { label: "Liability categories", domain: "net-worth", kind: "liability" },
  ];

  return (
    <Screen>
      <Title>Settings</Title>
      <SectionTitle>Banking</SectionTitle>
      <Card>
        <BodyText>
          Choose accounts, import history and review connection status.
        </BodyText>
        <AppButton
          label="Bank accounts"
          onPress={() => router.push("/bank-accounts")}
        />
      </Card>
      <ReviewReminderSettings />
      <SectionTitle>Profile</SectionTitle>
      <Card>
        <View style={uiStyles.between}>
          <BodyText>Currency</BodyText>
          <Text style={[styles.value, { color: colors.text }]}>
            {profile.data.baseCurrency}
          </Text>
        </View>
        <BodyText muted>
          The currency is locked after setup; stored values are never converted.
        </BodyText>
      </Card>
      <SectionTitle>Appearance</SectionTitle>
      <Card>
        <ChoiceChips<ThemePreference>
          value={preference}
          onChange={(value) => void updatePreference(value)}
          options={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
      </Card>
      <SectionTitle>Categories</SectionTitle>
      <Card>
        {categoryLinks.map((link) => (
          <Pressable
            key={link.label}
            accessibilityRole="button"
            accessibilityLabel={link.label}
            onPress={() =>
              router.push({
                pathname: "/category-manager",
                params: { domain: link.domain, kind: link.kind },
              })
            }
            style={[uiStyles.between, { minHeight: 48 }]}
          >
            <BodyText>{link.label}</BodyText>
            <Text style={{ color: colors.primary, fontSize: 20 }}>›</Text>
          </Pressable>
        ))}
      </Card>
      <SectionTitle>Data &amp; Backup</SectionTitle>
      <Card>
        <BodyText>
          Your backup is a versioned JSON file. It is not encrypted, so store it
          somewhere private.
        </BodyText>
        {Platform.OS === "web" ? (
          <BodyText muted>
            Backup export and restore use the Android file picker and sharing.
            Open MoneyWorth on Android to use them.
          </BodyText>
        ) : null}
        <AppButton
          label={busy ? "Working…" : "Export backup"}
          disabled={busy || Platform.OS === "web"}
          onPress={() =>
            run(async () => {
              await exportBackup(db);
              setMessage(
                "Backup saved on this device and prepared for sharing. Choose a destination to save an external copy.",
              );
            })
          }
        />
        <AppButton
          label="Restore backup"
          variant="secondary"
          disabled={busy || Platform.OS === "web"}
          onPress={() => {
            void restore();
          }}
        />
        <BodyText muted>
          Choose a JSON file from Google Drive or Files. Restoring replaces your
          data; it does not merge entries.
        </BodyText>
        <QueryError queries={[safetyCopies]} />
        {safetyCopies.data?.length ? (
          <Disclosure
            title="Recovery copies"
            hint="Saved automatically before restoring"
          >
            <BodyText muted>
              These copies stay on this device. Share one to keep it outside the
              app.
            </BodyText>
            {safetyCopies.data.slice(0, 5).map((file) => (
              <View key={file.uri} style={{ gap: 8 }}>
                <BodyText>
                  {file.name
                    .replace("moneyworth-safety-backup-", "")
                    .replace(".json", "")}
                </BodyText>
                <View style={uiStyles.row}>
                  <AppButton
                    label="Share copy"
                    variant="secondary"
                    disabled={busy}
                    onPress={() => {
                      void run(() => shareBackupFile(file));
                    }}
                  />
                  <AppButton
                    label="Restore copy"
                    variant="ghost"
                    disabled={busy}
                    onPress={() => {
                      void restore(file);
                    }}
                  />
                </View>
              </View>
            ))}
          </Disclosure>
        ) : null}
        {message ? <BodyText>{message}</BodyText> : null}
      </Card>
      <SectionTitle>Privacy</SectionTitle>
      <Card>
        <BodyText>
          MoneyWorth stores your entries, imported transactions and review
          decisions in its private SQLite database. If this build has a bank
          connection configured, imports contact Openfeed for the accounts you
          select. You can review cached transactions offline. Exporting a backup
          creates an external copy of your financial data.
        </BodyText>
      </Card>
      <Card>
        <Disclosure title="Manage data">
          <AppButton
            label="Clear all financial data"
            variant="danger"
            onPress={clearData}
            disabled={busy}
          />
        </Disclosure>
      </Card>
      <BodyText muted>
        MoneyWorth {Constants.expoConfig?.version ?? "1.2.0"} · Stored on your
        device
      </BodyText>
    </Screen>
  );
}

const styles = StyleSheet.create({ value: { fontWeight: "800" } });
