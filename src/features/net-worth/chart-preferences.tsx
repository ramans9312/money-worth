import {
  createContext,
  useContext,
  useState,
  type PropsWithChildren,
} from "react";
import type { NetWorthRange } from "@/shared/models";
import type { ScaleMode } from "@/shared/chart-math";

const Context = createContext<{
  range: NetWorthRange;
  setRange: (value: NetWorthRange) => void;
  scale: ScaleMode;
  setScale: (value: ScaleMode) => void;
} | null>(null);
export function ChartPreferencesProvider({ children }: PropsWithChildren) {
  const [range, setRange] = useState<NetWorthRange>("1M");
  const [scale, setScale] = useState<ScaleMode>("auto");
  return (
    <Context.Provider value={{ range, setRange, scale, setScale }}>
      {children}
    </Context.Provider>
  );
}
export function useChartPreferences() {
  const value = useContext(Context);
  if (!value) throw new Error("Chart preferences provider is missing.");
  return value;
}
export const historyRanges: { value: NetWorthRange; label: string }[] = [
  { value: "7D", label: "7D" },
  { value: "1M", label: "1M" },
  { value: "3M", label: "3M" },
  { value: "6M", label: "6M" },
  { value: "1Y", label: "1Y" },
  { value: "ALL", label: "All" },
];
