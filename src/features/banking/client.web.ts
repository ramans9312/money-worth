// Browser-only fixtures: Metro resolves this file instead of the private Android client.
import type { FeedClient, FeedPage } from "./importer";
import { sydneyDate, type SourceRecord } from "./normalise";
import { shiftLocalDateDays } from "@/shared/dates";
let behaviour: "normal" | "empty" | "failed" | "slow" = "normal";
let pendingSettled = false,
  brokerFixture = false;
export const bankingAvailable = true;
export const bankingMode = "Browser demo · synthetic bank data";
export const demoControls = {
  settlePending: () => {
    pendingSettled = true;
  },
  addBrokerTransfers: () => {
    brokerFixture = true;
  },
  setBehaviour: (value: "normal" | "empty" | "failed" | "slow") => {
    behaviour = value;
  },
};
export const bankingClient: FeedClient = {
  resource: "https://demo.invalid",
  async grants() {
    return ["demo-grant"];
  },
  async get(
    path: string,
    _grant: string,
    signal?: AbortSignal,
  ): Promise<FeedPage> {
    if (signal?.aborted) throw new Error("Import cancelled.");
    const url = new URL(path, "https://demo.invalid");
    if (behaviour === "failed")
      throw new Error("Demo: bank unavailable. Retry when online.");
    if (url.pathname === "/v1/banking/accounts")
      return {
        data: [
          {
            accountId: "demo-everyday",
            displayName: "Everyday",
            providerName: "Demo Bank",
            productCategory: "TRANSACTION_AND_SAVINGS_ACCOUNTS",
            maskedNumber: "•••• 1234",
            currency: "AUD",
          },
          {
            accountId: "demo-savings",
            displayName: "Savings",
            providerName: "Demo Bank",
            productCategory: "TRANSACTION_AND_SAVINGS_ACCOUNTS",
            maskedNumber: "•••• 5678",
            currency: "AUD",
          },
          {
            accountId: "demo-card",
            displayName: "Credit card",
            providerName: "Demo Bank",
            maskedNumber: "•••• 9012",
            currency: "AUD",
          },
        ],
        next: null,
      };
    if (behaviour === "empty") return { data: [], next: null };
    if (behaviour === "slow") {
      await new Promise<void>((resolve, reject) => {
        const cancel = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", cancel);
          reject(new Error("Import cancelled."));
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", cancel);
          resolve();
        }, 5000);
        signal?.addEventListener("abort", cancel, { once: true });
        if (signal?.aborted) cancel();
      });
    }
    const accountId = url.pathname.split("/")[4],
      today = sydneyDate();
    const tx = (
      transactionId: string,
      amount: string,
      description: string,
      days = 0,
      extra: SourceRecord = {},
    ) => ({
      transactionId,
      accountId,
      amount,
      currency: "AUD",
      description,
      status: "POSTED",
      transactionDate: shiftLocalDateDays(today, -days),
      ...extra,
    });
    const all: SourceRecord[] =
      accountId === "demo-everyday"
        ? [
            tx("salary", "5000.00", "Monthly salary"),
            tx("purchase", "-120.00", "Weekend shopping"),
            tx("bill", "-80.00", "Electricity bill"),
            tx("transfer-out", "-500.00", "Transfer to my Savings"),
            tx(
              "pending",
              pendingSettled ? "-28.00" : "-26.00",
              pendingSettled ? "Cafe · settled" : "Cafe · pending",
              0,
              { status: pendingSettled ? "POSTED" : "PENDING" },
            ),
            ...(brokerFixture
              ? [
                  tx("broker-out", "-500.00", "Transfer to Example Broker"),
                  tx("broker-in", "200.00", "Transfer from Example Broker"),
                ]
              : []),
            tx(
              "missing-currency",
              "-30.00",
              "Transaction needing currency",
              0,
              { currency: null },
            ),
            ...Array.from({ length: 18 }, (_, i) =>
              tx(
                `review-${i}`,
                `-${15 + i}.25`,
                ["Local cafe", "Groceries", "Restaurant", "Train fare"][i % 4],
                i % 5,
              ),
            ),
          ]
        : accountId === "demo-savings"
          ? [
              tx("transfer-in", "500.00", "Transfer from my Everyday"),
              tx("interest", "2.50", "Savings interest"),
            ]
          : [tx("card-purchase", "-75.00", "Dinner on credit card")];
    const oldest = url.searchParams.get("oldestDate") ?? "0000",
      newest = url.searchParams.get("newestDate") ?? today;
    const rows = all.filter(
      (row) =>
        typeof row.transactionDate === "string" &&
        row.transactionDate >= oldest &&
        row.transactionDate <= newest,
    );
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 1000);
    const next = offset + limit < rows.length ? new URL(url) : null;
    if (next) next.searchParams.set("offset", String(offset + limit));
    return {
      data: rows.slice(offset, offset + limit),
      next: next?.toString() ?? null,
    };
  },
};
