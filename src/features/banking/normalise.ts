import { isValidLocalDate, shiftLocalDateDays } from "@/shared/dates";

export type SourceRecord = Record<string, unknown>;
export interface NormalisedTransaction {
  externalId: string;
  signedMinor: number | null;
  currency: string | null;
  occurredOn: string | null;
  description: string;
  merchant: string | null;
  status: "POSTED" | "PENDING" | "UNKNOWN";
  cancelled: boolean;
  attention: string | null;
  rawJson: string;
  fingerprint: string;
}

export function sydneyDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((item) => item.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function historyRange(days: number, today = sydneyDate()) {
  if (!Number.isSafeInteger(days) || days < 1 || days > 2557)
    throw new Error("Choose a whole number of days between 1 and 2,557.");
  return { from: shiftLocalDateDays(today, 1 - days), to: today };
}

export function signedMinor(value: unknown): number | null {
  if (typeof value !== "string" || !/^[+-]?\d+(\.\d{1,2})?$/.test(value))
    return null;
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^[+-]/, "").split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(result) ? result * (negative ? -1 : 1) : null;
}

function sourceDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (isValidLocalDate(value)) return value;
  // Require a timezone on instants: device-local parsing must not shift bank dates.
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? sydneyDate(date) : null;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function isCancelledStatus(status: unknown): boolean {
  return (
    typeof status === "string" &&
    ["CANCELLED", "CANCELED", "VOID", "VOIDED"].includes(
      status.trim().toUpperCase(),
    )
  );
}

export function normaliseTransaction(
  record: SourceRecord,
  baseCurrency: string,
): NormalisedTransaction {
  if (typeof record.transactionId !== "string" || !record.transactionId)
    throw new Error(
      "The bank returned a transaction without a stable identifier. Import was not published.",
    );
  const amount = signedMinor(record.amount);
  const currency =
    typeof record.currency === "string" && /^[A-Z]{3}$/.test(record.currency)
      ? record.currency
      : null;
  const date =
    [
      record.transactionDate,
      record.postedDateTime,
      record.executionDateTime,
      record.valueDate,
    ]
      .map(sourceDate)
      .find((item) => item !== null) ?? null;
  const status =
    record.status === "POSTED"
      ? "POSTED"
      : record.status === "PENDING"
        ? "PENDING"
        : "UNKNOWN";
  const cancelled = isCancelledStatus(record.status);
  const description =
    typeof record.description === "string" && record.description.trim()
      ? record.description
      : "Bank transaction";
  const merchant =
    typeof record.merchantName === "string" && record.merchantName.trim()
      ? record.merchantName
      : null;
  return {
    externalId: record.transactionId,
    signedMinor: amount,
    currency,
    occurredOn: date,
    description,
    merchant,
    status,
    cancelled,
    attention: cancelled
      ? null
      : amount === null
        ? "Missing or invalid amount"
        : date === null
          ? "Missing or invalid date"
          : currency !== baseCurrency
            ? "Currency needs resolution"
            : status === "UNKNOWN"
              ? "Unknown settlement status"
              : null,
    rawJson: JSON.stringify(record),
    fingerprint: canonical(record),
  };
}
