import { useEffect } from "react";
import { AppState, Platform } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useAppTheme } from "@/shared/theme";
import { useSydneyDate } from "./use-sydney-date";
import { refreshDiscretionaryWidgets } from "./widget-sync";

export function DiscretionaryWidgetProvider() {
  const queries = useQueryClient();
  const today = useSydneyDate();
  const { preference } = useAppTheme();
  useEffect(() => {
    if (Platform.OS !== "android") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let running = false;
    let pending = false;
    const refresh = async () => {
      if (running || stopped) return;
      running = true;
      try {
        while (pending && !stopped) {
          pending = false;
          await refreshDiscretionaryWidgets();
        }
      } catch (error) {
        console.warn("Discretionary widget refresh failed", error);
      } finally {
        running = false;
      }
    };
    const schedule = () => {
      pending = true;
      clearTimeout(timer);
      timer = setTimeout(() => {
        void refresh();
      }, 300);
    };
    const unsubscribe = queries.getQueryCache().subscribe((event) => {
      // Financial changes invalidate summaries; data reset removes cached queries.
      if (
        (event.type === "updated" && event.action.type === "invalidate") ||
        event.type === "removed"
      )
        schedule();
    });
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") schedule();
    });
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
      subscription.remove();
    };
  }, [queries, today, preference]);
  return null;
}
