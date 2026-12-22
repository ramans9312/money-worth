import type { ReminderNotifications, ReminderTap } from "./service";

// Browser previews must not import or initialize the native notification SDK.
export const reminderNotifications: ReminderNotifications = {
  supported: false,
  permission: async () => false,
  cancelLegacy: async () => undefined,
  synced: async () => undefined,
  cancel: async () => undefined,
  test: async () => undefined,
};

export function getReminderTap(): ReminderTap | null {
  return null;
}
export function subscribeReminderTap(_listener: (tap: ReminderTap) => void) {
  return () => undefined;
}
export function clearReminderTap(_tap: ReminderTap) {}
