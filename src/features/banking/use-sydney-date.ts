import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { sydneyDate } from "./normalise";

/** Refresh both after midnight and when returning from a suspended app. */
export function useSydneyDate() {
  const [today, setToday] = useState(sydneyDate);
  useEffect(() => {
    const update = () => setToday(sydneyDate());
    const timer = setInterval(update, 60_000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") update();
    });
    update();
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return today;
}
