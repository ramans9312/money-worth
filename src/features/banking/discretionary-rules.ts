import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { DISCRETIONARY_RULE_MATCH } from "./schema";
import { validateRefundAllocations } from "./repository";

export interface DiscretionaryRule {
  id: string;
  match_text: string;
  state: "full" | "none";
  enabled: number;
  created_at: string;
  updated_at: string;
}

function validate(matchText: string, state: string) {
  const text = matchText.trim();
  if (!text || text.length > 200 || !["full", "none"].includes(state))
    throw new Error(
      "Enter 1–200 characters and choose discretionary or not discretionary.",
    );
  return text;
}

export function listDiscretionaryRules(db: SQLiteDatabase) {
  return db.getAllAsync<DiscretionaryRule>(
    "SELECT * FROM discretionary_rules ORDER BY length(match_text) DESC,created_at,id",
  );
}

async function validateLinkedRefunds(db: SQLiteDatabase) {
  const purchases = await db.getAllAsync<{ id: string }>(
    "SELECT DISTINCT refund_of AS id FROM transaction_reviews WHERE classification='refund' AND refund_of IS NOT NULL",
  );
  for (const purchase of purchases)
    await validateRefundAllocations(db, purchase.id);
}

export async function saveDiscretionaryRule(
  db: SQLiteDatabase,
  matchText: string,
  state: DiscretionaryRule["state"],
  id?: string,
) {
  const text = validate(matchText, state);
  const ruleId = id ?? randomUUID();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const duplicate = await tx.getFirstAsync<{ id: string }>(
      "SELECT id FROM discretionary_rules WHERE lower(match_text)=lower(?) AND id<>?",
      text,
      ruleId,
    );
    if (duplicate)
      throw new Error(
        "This matching text already has a rule. Edit or enable it instead.",
      );
    const now = new Date().toISOString();
    await tx.runAsync(
      `INSERT INTO discretionary_rules(id,match_text,state,enabled,created_at,updated_at) VALUES(?,?,?,1,?,?)
       ON CONFLICT(id) DO UPDATE SET match_text=excluded.match_text,state=excluded.state,updated_at=excluded.updated_at`,
      ruleId,
      text,
      state,
      now,
      now,
    );
    await validateLinkedRefunds(tx);
  });
  return ruleId;
}

export async function setDiscretionaryRuleEnabled(
  db: SQLiteDatabase,
  id: string,
  enabled: boolean,
) {
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync(
      "UPDATE discretionary_rules SET enabled=?,updated_at=? WHERE id=?",
      Number(enabled),
      new Date().toISOString(),
      id,
    );
    await validateLinkedRefunds(tx);
  });
}

export async function previewDiscretionaryRule(
  db: SQLiteDatabase,
  matchText: string,
) {
  const text = validate(matchText, "full");
  const from = `WITH x AS (SELECT ? AS match_text,1 AS enabled)
    SELECT t.*, CASE WHEN COALESCE(r.state,'unreviewed')<>'unreviewed' OR COALESCE(r.rule_override,0)=1 THEN 1 ELSE 0 END AS protected
    FROM review_transactions t LEFT JOIN transaction_reviews r ON r.source_id=t.id CROSS JOIN x
    WHERE ${DISCRETIONARY_RULE_MATCH}`;
  const rows = await db.getAllAsync<{
    id: string;
    description: string;
    account_name: string;
    occurred_on: string;
    signed_minor: number;
    status: string;
    protected: number;
  }>(`${from} ORDER BY t.occurred_on DESC,t.id LIMIT 5`, text);
  const totals = await db.getFirstAsync<{
    count: number;
    protectedCount: number;
  }>(
    `SELECT COUNT(*) AS count,COALESCE(SUM(protected),0) AS protectedCount FROM (${from})`,
    text,
  );
  return {
    rows,
    count: totals?.count ?? 0,
    protectedCount: totals?.protectedCount ?? 0,
  };
}
