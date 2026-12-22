import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { AppState, Platform } from "react-native";
import { useSQLiteContext } from "expo-sqlite";
import { useQueryClient } from "@tanstack/react-query";
import { bankingAvailable, bankingClient } from "./client";
import {
  recoverInterruptedImports,
  refreshAccounts,
  dueAccountIds,
  syncTransactions,
  type ImportProgress,
  type ImportResult,
} from "./importer";

interface SyncContext {
  busy: boolean;
  progress: ImportProgress | null;
  results: ImportResult[];
  error: string | null;
  refresh: (grant?: string) => Promise<void>;
  sync: (
    mode: "range" | "incremental",
    days?: number,
    accountIds?: string[],
  ) => Promise<void>;
  cancel: () => void;
}
const Context = createContext<SyncContext | null>(null);
export function BankSyncProvider({ children }: PropsWithChildren) {
  const db = useSQLiteContext(),
    queries = useQueryClient();
  const [busy, setBusy] = useState(false),
    [progress, setProgress] = useState<ImportProgress | null>(null),
    [results, setResults] = useState<ImportResult[]>([]),
    [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (controller.current) return;
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setError(null);
    try {
      await task(current.signal);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Bank connection failed.",
      );
    } finally {
      controller.current = null;
      setBusy(false);
      setProgress(null);
      await queries.invalidateQueries();
    }
  }
  const refresh = (grant?: string) =>
    run(async (signal) => {
      await refreshAccounts(db, bankingClient, grant, signal);
    });
  const sync = (
    mode: "range" | "incremental",
    days = 30,
    accountIds?: string[],
  ) =>
    run(async (signal) => {
      setResults([]);
      setResults(
        await syncTransactions(db, bankingClient, {
          mode,
          days,
          accountIds,
          signal,
          progress: setProgress,
        }),
      );
    });
  useEffect(() => {
    let mounted = true;
    const foreground = async () => {
      if (
        !bankingAvailable ||
        !mounted ||
        controller.current ||
        Platform.OS === "web"
      )
        return;
      const accountIds = await dueAccountIds(db);
      if (accountIds.length)
        await run(async (signal) => {
          await refreshAccounts(db, bankingClient, undefined, signal);
          setResults(
            await syncTransactions(db, bankingClient, {
              mode: "incremental",
              accountIds,
              signal,
              progress: setProgress,
            }),
          );
        });
    };
    void recoverInterruptedImports(db)
      .then(() => queries.invalidateQueries())
      .then(foreground)
      .catch(() =>
        setError(
          "Cached transactions could not be prepared. Restart the app to retry.",
        ),
      );
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active")
        void queries
          .invalidateQueries()
          .then(foreground)
          .catch(() =>
            setError("Automatic import failed. Open Bank accounts to retry."),
          );
    });
    return () => {
      mounted = false;
      subscription.remove();
      controller.current?.abort();
    };
    // The callback reads the current controller and stable database; state changes do not restart sync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db]);
  return (
    <Context.Provider
      value={{
        busy,
        progress,
        results,
        error,
        refresh,
        sync,
        cancel: () => controller.current?.abort(),
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useBankSync() {
  const value = useContext(Context);
  if (!value) throw new Error("BankSyncProvider missing.");
  return value;
}
