import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import {
  reminderNotifications,
  getReminderTap,
  clearReminderTap,
  subscribeReminderTap,
} from "./notifications";

jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => undefined),
  getNotificationChannelAsync: jest.fn(async () => ({ importance: 3 })),
  getPermissionsAsync: jest.fn(async () => ({
    granted: true,
    canAskAgain: true,
  })),
  requestPermissionsAsync: jest.fn(async () => ({
    granted: true,
    canAskAgain: true,
  })),
  scheduleNotificationAsync: jest.fn(async (request) => request.identifier),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  dismissNotificationAsync: jest.fn(async () => undefined),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({
    remove: jest.fn(),
  })),
  AndroidImportance: { NONE: 0, DEFAULT: 3 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  SchedulableTriggerInputTypes: {
    DAILY: "daily",
    TIME_INTERVAL: "timeInterval",
  },
  DEFAULT_ACTION_IDENTIFIER: "default",
}));

const daily = "moneyworth-daily-transaction-review";
const testId = "moneyworth-transaction-review-test";
function response(date = 100) {
  return {
    actionIdentifier: "default",
    notification: {
      date,
      request: {
        identifier: daily,
        content: { data: { kind: "moneyworth-transaction-review" } },
      },
    },
  } as unknown as Notifications.NotificationResponse;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, "OS", "android");
});

afterEach(() => jest.restoreAllMocks());

it("sends an immediate sync alert with only the review count and a stable identifier", async () => {
  const requests = new Map<string, Notifications.NotificationRequestInput>();
  jest
    .mocked(Notifications.scheduleNotificationAsync)
    .mockImplementation(async (request) => {
      requests.set(request.identifier!, request);
      return request.identifier!;
    });
  await reminderNotifications.synced(2, 2557);
  await reminderNotifications.synced(3, 2557);
  expect(requests.size).toBe(1);
  expect(requests.get("moneyworth-synced-transactions")?.trigger).toEqual({
    channelId: "transaction-review",
  });
  expect(requests.get("moneyworth-synced-transactions")?.content?.body).toBe(
    "3 transactions ready to review in MoneyWorth.",
  );
  expect(
    requests.get("moneyworth-synced-transactions")?.content?.body,
  ).not.toMatch(/balance|\$|account number/i);
});

it("cancels only the app's review reminders and schedules a five-second test", async () => {
  await reminderNotifications.test();
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
    expect.objectContaining({
      identifier: testId,
      trigger: {
        type: "timeInterval",
        seconds: 5,
        channelId: "transaction-review",
      },
    }),
  );
  await reminderNotifications.cancel();
  expect(
    jest.mocked(Notifications.cancelScheduledNotificationAsync).mock.calls,
  ).toEqual([[daily], [testId], ["moneyworth-synced-transactions"]]);
});

it("creates the Android channel before requesting permission and respects a disabled channel", async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce({
    granted: false,
    canAskAgain: true,
  } as Notifications.NotificationPermissionsStatus);
  await reminderNotifications.permission(true);
  expect(
    jest.mocked(Notifications.setNotificationChannelAsync).mock
      .invocationCallOrder[0],
  ).toBeLessThan(
    jest.mocked(Notifications.requestPermissionsAsync).mock
      .invocationCallOrder[0],
  );
  jest.mocked(Notifications.getNotificationChannelAsync).mockResolvedValueOnce({
    importance: 0,
  } as Notifications.NotificationChannel);
  expect(await reminderNotifications.permission(false)).toBe(false);
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce({
    granted: false,
    canAskAgain: true,
  } as Notifications.NotificationPermissionsStatus);
  expect(await reminderNotifications.permission(false)).toBe(false);
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce({
    granted: false,
    canAskAgain: false,
  } as Notifications.NotificationPermissionsStatus);
  expect(await reminderNotifications.permission(true)).toBe(false);
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
});

it("recovers a cold-start response that arrived before listener registration", () => {
  jest
    .mocked(Notifications.getLastNotificationResponse)
    .mockReturnValueOnce(response(300));
  const listener = jest.fn();
  const stop = subscribeReminderTap(listener);
  expect(listener).toHaveBeenCalledWith({
    identifier: daily,
    date: 300,
    days: 30,
  });
  stop();
});

it("opens older backfilled transactions from a sync alert", () => {
  const sync = response();
  sync.notification.request.content.data = {
    ...sync.notification.request.content.data,
    days: 2557,
  };
  jest
    .mocked(Notifications.getLastNotificationResponse)
    .mockReturnValueOnce(sync);
  expect(getReminderTap()?.days).toBe(2557);
});

it("accepts only review taps, clears only the consumed response and unsubscribes listeners", () => {
  jest
    .mocked(Notifications.getLastNotificationResponse)
    .mockReturnValueOnce(response());
  const tap = getReminderTap()!;
  expect(tap).toEqual({ identifier: daily, date: 100, days: 30 });
  jest
    .mocked(Notifications.getLastNotificationResponse)
    .mockReturnValueOnce(response(200));
  clearReminderTap(tap);
  expect(Notifications.clearLastNotificationResponse).not.toHaveBeenCalled();
  jest
    .mocked(Notifications.getLastNotificationResponse)
    .mockReturnValueOnce(response());
  clearReminderTap(tap);
  expect(Notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
  const listener = jest.fn();
  const stop = subscribeReminderTap(listener);
  const onResponse = jest.mocked(
    Notifications.addNotificationResponseReceivedListener,
  ).mock.calls[0][0];
  const other = response();
  other.notification.request.content.data = { kind: "unrelated" };
  onResponse(other);
  onResponse({ ...response(), actionIdentifier: "dismiss" });
  expect(listener).not.toHaveBeenCalled();
  onResponse(response());
  expect(listener).toHaveBeenCalledWith(tap);
  stop();
  expect(
    jest.mocked(Notifications.addNotificationResponseReceivedListener).mock
      .results[0].value.remove,
  ).toHaveBeenCalled();
});
