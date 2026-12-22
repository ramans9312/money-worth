import { useState } from "react";
import { Linking, Switch, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSQLiteContext } from "expo-sqlite";
import { useRouter } from "expo-router";
import { getBackgroundSyncStatus } from "@/features/banking/background-sync";
import { useAppTheme } from "@/shared/theme";
import { AppButton, BodyText, Card, SectionTitle, uiStyles } from "@/shared/ui";
import { useReviewReminder } from "./provider";

export function ReviewReminderSettings() {
  const reminder = useReviewReminder();
  const db = useSQLiteContext();
  const router = useRouter();
  const { colors } = useAppTheme();
  const [message, setMessage] = useState<string | null>(null);
  const status = useQuery({
    queryKey: ["background-bank-sync"],
    queryFn: () => getBackgroundSyncStatus(db),
  });
  const unsupported = reminder.status === "unsupported";
  const disabled = unsupported || reminder.loading || reminder.busy;
  const localTime = (value: string) => new Date(value).toLocaleString();
  return (
    <>
      <SectionTitle>Background imports & review alerts</SectionTitle>
      <Card>
        <View style={uiStyles.between}>
          <BodyText>Import twice a day</BodyText>
          <Switch
            accessibilityLabel="Background transaction imports and review alerts"
            value={reminder.preferences.enabled}
            disabled={disabled}
            trackColor={{ true: colors.primary }}
            onValueChange={(enabled) => {
              setMessage(null);
              void reminder
                .save({ ...reminder.preferences, enabled })
                .catch(() => undefined);
            }}
          />
        </View>
        <BodyText muted>
          {unsupported
            ? "Background imports and notifications are available in the Android app."
            : "Import selected bank accounts roughly every 12 hours. Get an alert after a successful sync when there are new items to review. Tap it to open the review queue."}
        </BodyText>
        {!unsupported ? (
          <>
            <BodyText muted>
              Android chooses the exact time based on battery and network
              availability. Force-stopping the app pauses jobs until you open it
              again. The old daily reminder is replaced by sync alerts.
            </BodyText>
            {reminder.status === "scheduled" ? (
              <BodyText>Background imports and review alerts are on.</BodyText>
            ) : null}
            {reminder.status === "blocked" ? (
              <BodyText>
                Background imports are on, but notifications are blocked. Allow
                notifications in phone settings to receive review alerts.
              </BodyText>
            ) : null}
            {reminder.status === "restricted" ? (
              <BodyText>
                Android background jobs are unavailable. Use an updated
                installed build and allow background activity in phone settings.
                Manual imports still work.
              </BodyText>
            ) : null}
            {reminder.status === "blocked" ||
            reminder.status === "restricted" ? (
              <AppButton
                label="Open phone settings"
                variant="secondary"
                onPress={() =>
                  void Linking.openSettings().catch(() =>
                    setMessage("Open MoneyWorth in your phone’s app settings."),
                  )
                }
              />
            ) : null}
            <BodyText muted>
              {status.data?.last_attempt_at
                ? `Last background attempt: ${localTime(status.data.last_attempt_at)} · ${status.data.status}`
                : "No background import has run yet."}
            </BodyText>
            {status.data?.last_success_at ? (
              <BodyText muted>
                Last successful import: {localTime(status.data.last_success_at)}
              </BodyText>
            ) : null}
            {status.data?.error ? (
              <BodyText>{status.data.error}</BodyText>
            ) : null}
            {status.isError ? (
              <BodyText>Could not load background import status.</BodyText>
            ) : null}
            <AppButton
              label="Bank accounts & import now"
              variant="secondary"
              onPress={() => router.push("/bank-accounts")}
            />
            {reminder.status === "scheduled" ? (
              <AppButton
                label="Send test notification"
                variant="ghost"
                disabled={disabled}
                onPress={() => {
                  void reminder
                    .sendTest()
                    .then(() =>
                      setMessage(
                        "Test notification scheduled for 5 seconds from now.",
                      ),
                    )
                    .catch(() => undefined);
                }}
              />
            ) : null}
          </>
        ) : null}
        {reminder.error ? <BodyText>{reminder.error}</BodyText> : null}
        {message ? <BodyText>{message}</BodyText> : null}
      </Card>
    </>
  );
}
