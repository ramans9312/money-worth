import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import {
  type ReminderNotifications,
  type ReminderTap,
  reminderTapKey,
} from "./service";

const CHANNEL = "transaction-review";
const DAILY_ID = "moneyworth-daily-transaction-review";
const TEST_ID = "moneyworth-transaction-review-test";
const SYNC_ID = "moneyworth-synced-transactions";
const KIND = "moneyworth-transaction-review";
const content = {
  title: "MoneyWorth test notification",
  body: "Background sync alerts will open your transaction review queue.",
  data: { kind: KIND },
  sound: "default" as const,
};

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const ours = notification.request.content.data?.kind === KIND;
    return {
      shouldShowBanner: ours,
      shouldShowList: ours,
      shouldPlaySound: ours,
      shouldSetBadge: false,
    };
  },
});

async function prepareChannel() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: "Transaction review alerts",
      description: "Alerts after bank imports when transactions need review",
      importance: Notifications.AndroidImportance.DEFAULT,
      sound: "default",
    });
  }
}

function allowed(permission: Notifications.NotificationPermissionsStatus) {
  return (
    permission.granted ||
    permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  );
}

export const reminderNotifications: ReminderNotifications = {
  supported: true,
  async permission(request) {
    // Android requires a channel before the permission dialog can be displayed.
    await prepareChannel();
    let result = await Notifications.getPermissionsAsync();
    if (!allowed(result) && request && result.canAskAgain) {
      result = await Notifications.requestPermissionsAsync();
    }
    if (!allowed(result)) return false;
    if (Platform.OS === "android") {
      const channel = await Notifications.getNotificationChannelAsync(CHANNEL);
      if (channel?.importance === Notifications.AndroidImportance.NONE)
        return false;
    }
    return true;
  },
  async cancelLegacy() {
    await Notifications.cancelScheduledNotificationAsync(DAILY_ID);
  },
  async synced(count, days) {
    await prepareChannel();
    await Notifications.scheduleNotificationAsync({
      identifier: SYNC_ID,
      content: {
        ...content,
        title: "Transactions synced",
        body: `${count} transaction${count === 1 ? "" : "s"} ready to review in MoneyWorth.`,
        data: { kind: KIND, days },
      },
      trigger: { channelId: CHANNEL },
    });
  },
  async cancel() {
    await Notifications.cancelScheduledNotificationAsync(DAILY_ID);
    await Notifications.cancelScheduledNotificationAsync(TEST_ID);
    await Notifications.cancelScheduledNotificationAsync(SYNC_ID);
    await Notifications.dismissNotificationAsync(SYNC_ID);
  },
  async test() {
    await Notifications.scheduleNotificationAsync({
      identifier: TEST_ID,
      content,
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: 5,
        channelId: CHANNEL,
      },
    });
  },
};

function tapFromResponse(
  response: Notifications.NotificationResponse | null,
): ReminderTap | null {
  if (
    !response ||
    response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER ||
    response.notification.request.content.data?.kind !== KIND
  )
    return null;
  return {
    identifier: response.notification.request.identifier,
    date: response.notification.date,
    days: response.notification.request.content.data?.days === 2557 ? 2557 : 30,
  };
}

export function getReminderTap() {
  return tapFromResponse(Notifications.getLastNotificationResponse());
}

export function subscribeReminderTap(listener: (tap: ReminderTap) => void) {
  const subscription = Notifications.addNotificationResponseReceivedListener(
    (response) => {
      const tap = tapFromResponse(response);
      if (tap) listener(tap);
    },
  );
  // Close the gap between the initial render's read and listener registration.
  const last = getReminderTap();
  if (last) listener(last);
  return () => subscription.remove();
}

export function clearReminderTap(tap: ReminderTap) {
  const last = getReminderTap();
  if (last && reminderTapKey(last) === reminderTapKey(tap)) {
    Notifications.clearLastNotificationResponse();
  }
}
