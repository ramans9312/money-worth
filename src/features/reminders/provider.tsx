import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { AppState } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRootNavigationState, useRouter, useSegments } from "expo-router";
import { useSQLiteContext } from "expo-sqlite";
import { getAppProfile } from "@/features/settings/repository";
import { queryKeys } from "@/shared/query-keys";
import { backgroundJobs } from "./background-jobs";
import {
  clearReminderTap,
  getReminderTap,
  reminderNotifications,
  subscribeReminderTap,
} from "./notifications";
import {
  DEFAULT_REVIEW_REMINDER,
  getReviewReminder,
  saveReviewReminder,
  type ReviewReminderPreferences,
} from "./repository";
import {
  ReviewReminderController,
  reminderTapKey,
  type ReminderState,
  type ReminderTap,
} from "./service";

interface ReminderContext extends ReminderState {
  loading: boolean;
  busy: boolean;
  error: string | null;
  save: (preferences: ReviewReminderPreferences) => Promise<ReminderState>;
  sendTest: () => Promise<void>;
}

const Context = createContext<ReminderContext | null>(null);

export function ReviewReminderProvider({ children }: PropsWithChildren) {
  const db = useSQLiteContext();
  const router = useRouter();
  const navigation = useRootNavigationState();
  const segments = useSegments();
  const profile = useQuery({
    queryKey: queryKeys.profile,
    queryFn: () => getAppProfile(db),
  });
  const controller = useMemo(
    () =>
      new ReviewReminderController(
        {
          read: () => getReviewReminder(db),
          write: (preferences) => saveReviewReminder(db, preferences),
          hasProfile: async () => Boolean(await getAppProfile(db)),
        },
        reminderNotifications,
        backgroundJobs,
      ),
    [db],
  );
  const [state, setState] = useState<ReminderState>({
    preferences: DEFAULT_REVIEW_REMINDER,
    status: reminderNotifications.supported ? "off" : "unsupported",
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tap, setTap] = useState<ReminderTap | null>(getReminderTap);
  const handled = useRef<string | null>(null);

  const refresh = useCallback(
    () =>
      controller
        .refresh()
        .then((next) => {
          setState(next);
          setError(null);
        })
        .catch((reason) => {
          setError(
            reason instanceof Error
              ? reason.message
              : "Could not set up background imports.",
          );
        })
        .finally(() => setLoading(false)),
    [controller],
  );

  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void refresh();
    });
    return () => subscription.remove();
  }, [refresh, profile.data?.id]);

  useEffect(() => {
    const unsubscribe = subscribeReminderTap(setTap);
    return unsubscribe;
  }, []);

  useEffect(() => {
    // Defer a cold-start tap until the root and onboarding redirect are ready.
    if (
      !tap ||
      !navigation?.key ||
      !profile.data ||
      !segments.length ||
      segments[0] === "onboarding"
    )
      return;
    const key = reminderTapKey(tap);
    if (handled.current === key) return;
    handled.current = key;
    router.push({
      pathname: "/(tabs)/entries",
      params: { review: "1", days: String(tap.days ?? 30), reminder: key },
    });
    clearReminderTap(tap);
  }, [tap, navigation?.key, profile.data, segments, router]);

  async function save(preferences: ReviewReminderPreferences) {
    setBusy(true);
    setError(null);
    try {
      const next = await controller.save(preferences);
      setState(next);
      return next;
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not save the reminder.",
      );
      throw reason;
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setError(null);
    try {
      await controller.sendTest();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not send a test reminder.",
      );
      throw reason;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Context.Provider
      value={{ ...state, loading, busy, error, save, sendTest }}
    >
      {children}
    </Context.Provider>
  );
}

export function useReviewReminder() {
  const context = useContext(Context);
  if (!context) throw new Error("ReviewReminderProvider is missing.");
  return context;
}
