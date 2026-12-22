import { z } from "zod";
import { isValidLocalDate } from "@/shared/dates";

const id = z.string().uuid();
const text = z.string().nullable();
const money = z.number().int().safe().nullable();
const flag = z.union([z.literal(0), z.literal(1)]);
const localDate = z.string().refine(isValidLocalDate, "Invalid reporting date");
const currencyCode = z.string().regex(/^[A-Z]{3}$/);
export const bankingBackupShape = {
  discretionary_rules: z
    .array(
      z.object({
        id,
        match_text: z.string().trim().min(1).max(200),
        state: z.enum(["full", "none"]),
        enabled: flag,
        created_at: z.string(),
        updated_at: z.string(),
      }),
    )
    .default([]),
  aggregate_exclusion_rules: z
    .array(
      z.object({
        id,
        match_text: z.string().trim().min(1).max(200),
        direction: z.enum(["expense", "income"]),
        enabled: flag,
        updated_at: z.string(),
      }),
    )
    .default([]),
  bank_connections: z
    .array(
      z.object({
        id: z.string().min(1),
        grant_id: z.string().min(1),
        updated_at: z.string(),
      }),
    )
    .default([]),
  bank_accounts: z
    .array(
      z.object({
        id,
        connection_id: z.string(),
        external_id: z.string().min(1),
        name: z.string(),
        provider: z.string(),
        account_type: z.string(),
        currency: text,
        masked_number: text,
        alias: text,
        selected: flag,
        available: flag,
        updated_at: z.string(),
      }),
    )
    .default([]),
  bank_transactions: z
    .array(
      z.object({
        id,
        account_id: id,
        external_id: z.string().min(1),
        signed_minor: money,
        currency: text,
        occurred_on: text,
        description: z.string(),
        merchant: text,
        status: z.enum(["POSTED", "PENDING", "UNKNOWN"]),
        attention: text,
        raw_json: z.string(),
        fingerprint: z.string(),
        first_seen_at: z.string(),
        last_seen_at: z.string(),
        deleted_at: text,
      }),
    )
    .default([]),
  transaction_reviews: z
    .array(
      z.object({
        source_id: id,
        state: z.enum(["unreviewed", "full", "none", "partial"]),
        amount_minor: z.number().int().safe().nonnegative(),
        category_id: id.nullable(),
        note: text,
        classification: z.enum(["ordinary", "transfer", "refund"]),
        classification_origin: z.enum(["user", "auto"]).default("user"),
        rule_override: flag.default(0),
        counterpart_id: id.nullable(),
        refund_of: id.nullable(),
        duplicate_of: id.nullable(),
        corrected_minor: money,
        corrected_on: localDate.nullable(),
        corrected_currency: currencyCode.nullable(),
        needs_review: flag,
        updated_at: z.string(),
      }),
    )
    .default([]),
  discretionary_budgets: z
    .array(
      z.object({
        id,
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        mode: z.enum(["default", "override"]),
        amount_minor: z.number().int().safe().positive().nullable(),
        updated_at: z.string(),
      }),
    )
    .default([]),
  bank_sync_state: z
    .array(
      z.object({
        account_id: id,
        checkpoint: z.iso.datetime().nullable(),
        coverage_from: localDate.nullable(),
        coverage_to: localDate.nullable(),
        outstanding_from: localDate.nullable(),
        last_reconciled_at: z.iso.datetime().nullable(),
        last_attempt_at: z.iso.datetime().nullable(),
        last_success_at: z.iso.datetime().nullable(),
        last_result: text,
        empty_attempts: z.number().int().nonnegative().default(0),
        next_retry_at: z.iso.datetime().nullable().default(null),
      }),
    )
    .default([]),
  banking_preferences: z
    .array(z.object({ id: z.literal(1), include_manual: flag }))
    .default([{ id: 1, include_manual: 1 }]),
  bank_sync_coverage: z
    .array(
      z.object({
        id,
        account_id: id,
        from_on: localDate,
        to_on: localDate,
        queried_at: z.string(),
      }),
    )
    .default([]),
  bank_reconciliation_suggestions: z
    .array(
      z.object({
        id,
        source_id: id,
        target_id: id,
        kind: z.enum(["transfer", "pending"]),
        evidence: z.string(),
        status: z.enum(["open", "dismissed", "resolved"]),
      }),
    )
    .default([]),
};
