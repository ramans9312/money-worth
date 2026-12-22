import { type ReviewReminderPreferences, validateReminder } from "./repository";
import type { BackgroundJobs } from "./background-jobs";

export interface ReminderNotifications {
  supported: boolean;
  permission: (request: boolean) => Promise<boolean>;
  cancelLegacy: () => Promise<void>;
  synced: (count: number, days: number) => Promise<void>;
  cancel: () => Promise<void>;
  test: () => Promise<void>;
}

export interface ReminderState {
  preferences: ReviewReminderPreferences;
  status: "off" | "scheduled" | "blocked" | "restricted" | "unsupported";
}

interface ReminderStore {
  read: () => Promise<ReviewReminderPreferences>;
  write: (preferences: ReviewReminderPreferences) => Promise<void>;
  hasProfile: () => Promise<boolean>;
}

// Serialize startup, foreground checks and settings changes so an older async
// permission/scheduling result cannot overwrite a newer user choice.
export class ReviewReminderController {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private store: ReminderStore,
    private notifications: ReminderNotifications,
    private jobs: BackgroundJobs,
  ) {}

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async apply(
    preferences: ReviewReminderPreferences,
    requestPermission: boolean,
  ): Promise<ReminderState> {
    if (!this.notifications.supported || !this.jobs.supported) {
      return { preferences, status: "unsupported" };
    }
    await this.notifications.cancelLegacy();
    if (!preferences.enabled || !(await this.store.hasProfile())) {
      await this.jobs.cancel();
      await this.notifications.cancel();
      return { preferences, status: "off" };
    }
    const scheduled = await this.jobs.schedule();
    const allowed = await this.notifications.permission(requestPermission);
    if (!allowed) {
      await this.notifications.cancel();
    }
    return {
      preferences,
      status: !scheduled ? "restricted" : allowed ? "scheduled" : "blocked",
    };
  }

  refresh() {
    return this.enqueue(async () => this.apply(await this.store.read(), false));
  }

  save(preferences: ReviewReminderPreferences) {
    return this.enqueue(async () => {
      validateReminder(preferences);
      const previous = await this.store.read();
      try {
        const state = await this.apply(preferences, preferences.enabled);
        if (state.status === "unsupported") {
          return { ...state, preferences: previous };
        }
        // Imports still work when notifications are blocked. Preserve the user's
        // desired setting if Android temporarily restricts background execution.
        await this.store.write(preferences);
        return state;
      } catch (error) {
        // Keep the persisted choice and OS schedule aligned if saving fails.
        await this.apply(previous, false).catch(() => undefined);
        throw error;
      }
    });
  }

  sendTest() {
    return this.enqueue(async () => {
      if (!this.notifications.supported) {
        throw new Error("Reminders are available in the Android app.");
      }
      if (!(await this.notifications.permission(false))) {
        throw new Error("Allow notifications in your phone settings first.");
      }
      await this.notifications.test();
    });
  }
}

export interface ReminderTap {
  identifier: string;
  date: number;
  days?: number;
}

export function reminderTapKey(tap: ReminderTap) {
  // Sync alerts reuse an identifier; the delivery date distinguishes taps.
  return `${tap.identifier}:${tap.date}`;
}
