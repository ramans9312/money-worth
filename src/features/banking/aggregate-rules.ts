import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { AGGREGATE_RULE_MATCH } from "./schema";

export interface AggregateRule {
  id: string;
  match_text: string;
  direction: "expense" | "income";
  enabled: number;
  updated_at: string;
}

function validate(matchText: string, direction: string) {
  const text = matchText.trim();
  if (!text || text.length > 200 || !["expense", "income"].includes(direction))
    throw new Error(
      "Enter 1–200 characters to match and choose money out or money in.",
    );
  return text;
}

export function listAggregateRules(db: SQLiteDatabase) {
  return db.getAllAsync<AggregateRule>(
    "SELECT * FROM aggregate_exclusion_rules ORDER BY direction,match_text,id",
  );
}

export async function saveAggregateRule(
  db: SQLiteDatabase,
  matchText: string,
  direction: AggregateRule["direction"],
  id?: string,
) {
  const text = validate(matchText, direction);
  const duplicate = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM aggregate_exclusion_rules WHERE lower(match_text)=lower(?) AND direction=? AND id<>?",
    text,
    direction,
    id ?? "",
  );
  if (duplicate)
    throw new Error(
      "This rule already exists. Edit or enable the existing rule.",
    );
  const ruleId = id ?? randomUUID();
  await db.runAsync(
    `INSERT INTO aggregate_exclusion_rules(id,match_text,direction,enabled,updated_at) VALUES(?,?,?,1,?)
     ON CONFLICT(id) DO UPDATE SET match_text=excluded.match_text,direction=excluded.direction,updated_at=excluded.updated_at`,
    ruleId,
    text,
    direction,
    new Date().toISOString(),
  );
  return ruleId;
}

export async function setAggregateRuleEnabled(
  db: SQLiteDatabase,
  id: string,
  enabled: boolean,
) {
  await db.runAsync(
    "UPDATE aggregate_exclusion_rules SET enabled=?,updated_at=? WHERE id=?",
    Number(enabled),
    new Date().toISOString(),
    id,
  );
}

export async function previewAggregateRule(
  db: SQLiteDatabase,
  matchText: string,
  direction: AggregateRule["direction"],
) {
  const text = validate(matchText, direction);
  const from = `WITH x AS (SELECT ? AS match_text, ? AS direction, 1 AS enabled)
    SELECT t.* FROM review_transactions t CROSS JOIN x
    WHERE t.deleted_at IS NULL AND t.status='POSTED' AND t.attention IS NULL AND ${AGGREGATE_RULE_MATCH}`;
  const rows = await db.getAllAsync<{
    id: string;
    description: string;
    account_name: string;
    occurred_on: string;
    signed_minor: number;
  }>(`${from} ORDER BY t.occurred_on DESC,t.id LIMIT 5`, text, direction);
  const totals = await db.getFirstAsync<{ count: number; amountMinor: number }>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(ABS(signed_minor)),0) AS amountMinor FROM (${from})`,
    text,
    direction,
  );
  return {
    rows,
    count: totals?.count ?? 0,
    amountMinor: totals?.amountMinor ?? 0,
  };
}
