// Source facts and user decisions are separate so imports cannot overwrite a review.
export const BANKING_MIGRATION = `
CREATE TABLE bank_connections (
 id TEXT PRIMARY KEY NOT NULL, grant_id TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE bank_accounts (
 id TEXT PRIMARY KEY NOT NULL, connection_id TEXT NOT NULL REFERENCES bank_connections(id),
 external_id TEXT NOT NULL, name TEXT NOT NULL, provider TEXT NOT NULL,
 account_type TEXT NOT NULL, currency TEXT, masked_number TEXT, alias TEXT,
 selected INTEGER NOT NULL DEFAULT 0 CHECK(selected IN (0,1)),
 available INTEGER NOT NULL DEFAULT 1 CHECK(available IN (0,1)), updated_at TEXT NOT NULL,
 UNIQUE(connection_id, external_id)
);
CREATE TABLE bank_transactions (
 id TEXT PRIMARY KEY NOT NULL, account_id TEXT NOT NULL REFERENCES bank_accounts(id),
 external_id TEXT NOT NULL, signed_minor INTEGER, currency TEXT, occurred_on TEXT,
 description TEXT NOT NULL, merchant TEXT, status TEXT NOT NULL,
 attention TEXT, raw_json TEXT NOT NULL, fingerprint TEXT NOT NULL,
 first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, deleted_at TEXT,
 UNIQUE(account_id, external_id)
);
CREATE INDEX idx_bank_transaction_date ON bank_transactions(occurred_on,account_id);
CREATE TABLE transaction_reviews (
 source_id TEXT PRIMARY KEY NOT NULL,
 state TEXT NOT NULL DEFAULT 'unreviewed' CHECK(state IN ('unreviewed','full','none','partial')),
 amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(amount_minor >= 0),
 category_id TEXT REFERENCES transaction_categories(id), note TEXT,
 classification TEXT NOT NULL DEFAULT 'ordinary' CHECK(classification IN ('ordinary','transfer','refund')),
 counterpart_id TEXT, refund_of TEXT, duplicate_of TEXT,
 corrected_minor INTEGER, corrected_on TEXT, corrected_currency TEXT,
 needs_review INTEGER NOT NULL DEFAULT 0 CHECK(needs_review IN (0,1)), updated_at TEXT NOT NULL
);
CREATE TABLE discretionary_budgets (
 id TEXT PRIMARY KEY NOT NULL, month TEXT NOT NULL CHECK(length(month)=7),
 mode TEXT NOT NULL CHECK(mode IN ('default','override')),
 amount_minor INTEGER CHECK(amount_minor IS NULL OR amount_minor > 0), updated_at TEXT NOT NULL,
 UNIQUE(month,mode)
);
CREATE TABLE banking_preferences (
 id INTEGER PRIMARY KEY CHECK(id=1), include_manual INTEGER NOT NULL DEFAULT 1 CHECK(include_manual IN (0,1))
);
INSERT INTO banking_preferences(id,include_manual) VALUES(1,1);
CREATE TABLE bank_sync_state (
 account_id TEXT PRIMARY KEY NOT NULL REFERENCES bank_accounts(id), checkpoint TEXT,
 coverage_from TEXT, coverage_to TEXT, outstanding_from TEXT, last_reconciled_at TEXT,
 last_attempt_at TEXT, last_success_at TEXT, last_result TEXT
);
CREATE TABLE bank_import_runs (
 id TEXT PRIMARY KEY NOT NULL, account_id TEXT NOT NULL REFERENCES bank_accounts(id),
 started_at TEXT NOT NULL, finished_at TEXT, from_on TEXT NOT NULL, to_on TEXT NOT NULL,
 mode TEXT NOT NULL, status TEXT NOT NULL, pages INTEGER NOT NULL DEFAULT 0,
 new_count INTEGER NOT NULL DEFAULT 0, updated_count INTEGER NOT NULL DEFAULT 0,
 unchanged_count INTEGER NOT NULL DEFAULT 0, pending_count INTEGER NOT NULL DEFAULT 0,
 attention_count INTEGER NOT NULL DEFAULT 0, error TEXT
);
CREATE TABLE bank_import_staging (
 run_id TEXT NOT NULL REFERENCES bank_import_runs(id) ON DELETE CASCADE,
 external_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(run_id,external_id)
);

CREATE VIEW review_transactions AS
 SELECT t.id, 'manual' AS source, NULL AS account_id, 'Manual entry' AS account_name,
 CASE WHEN t.kind='expense' THEN -t.amount_minor ELSE t.amount_minor END AS signed_minor,
 t.occurred_on, t.occurred_at, COALESCE(t.note,c.name) AS description,
 'POSTED' AS status, NULL AS attention, p.base_currency AS currency,
 t.category_id, t.payment_label_id, t.note AS source_note,
 t.created_at,t.updated_at,t.deleted_at,t.version,t.modified_by_device_id
 FROM transactions t JOIN transaction_categories c ON c.id=t.category_id
 JOIN app_profile p ON p.deleted_at IS NULL
 WHERE (SELECT include_manual FROM banking_preferences WHERE id=1)=1
 UNION ALL
 SELECT b.id,'bank',b.account_id,COALESCE(a.alias,a.name),
 COALESCE(r.corrected_minor,b.signed_minor), COALESCE(r.corrected_on,b.occurred_on),
 COALESCE(r.corrected_on,b.occurred_on)||'T12:00:00Z',COALESCE(b.merchant,b.description),
 b.status,
 CASE WHEN COALESCE(r.corrected_minor,b.signed_minor) IS NULL THEN 'Missing or invalid amount'
      WHEN COALESCE(r.corrected_on,b.occurred_on) IS NULL THEN 'Missing or invalid date'
      WHEN COALESCE(r.corrected_currency,b.currency) IS NULL OR
           COALESCE(r.corrected_currency,b.currency)<>p.base_currency THEN 'Currency needs resolution'
      ELSE NULL END,
 COALESCE(r.corrected_currency,b.currency),
 COALESCE(r.category_id,CASE WHEN COALESCE(r.corrected_minor,b.signed_minor)<0
 THEN '11111111-1111-4111-8111-111111111105' ELSE '11111111-1111-4111-8111-111111111107' END),
 NULL,b.description,b.first_seen_at,b.last_seen_at,b.deleted_at,1,'openfeed'
 FROM bank_transactions b JOIN bank_accounts a ON a.id=b.account_id
 JOIN app_profile p ON p.deleted_at IS NULL
 LEFT JOIN transaction_reviews r ON r.source_id=b.id WHERE a.selected=1;

CREATE VIEW financial_transactions AS
 SELECT t.id, CASE WHEN r.classification='refund' OR t.signed_minor<0 THEN 'expense' ELSE 'income' END AS kind,
 CASE WHEN r.classification='refund' THEN -ABS(t.signed_minor) ELSE ABS(t.signed_minor) END AS amount_minor,
 COALESCE(r.category_id,t.category_id) AS category_id,t.payment_label_id,t.occurred_at,t.occurred_on,COALESCE(r.note,t.source_note) AS note,
 t.created_at,t.updated_at,t.deleted_at,t.version,t.modified_by_device_id,t.source,
 t.description,t.account_name
 FROM review_transactions t LEFT JOIN transaction_reviews r ON r.source_id=t.id
 WHERE t.status='POSTED' AND t.attention IS NULL AND t.signed_minor<>0
 AND COALESCE(r.classification,'ordinary')<>'transfer' AND r.duplicate_of IS NULL;
`;

export const BANKING_RECONCILIATION_MIGRATION = `
ALTER TABLE transaction_reviews ADD COLUMN classification_origin TEXT NOT NULL DEFAULT 'user' CHECK(classification_origin IN ('user','auto'));
ALTER TABLE bank_sync_state ADD COLUMN empty_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bank_sync_state ADD COLUMN next_retry_at TEXT;
CREATE TABLE bank_sync_coverage (
 id TEXT PRIMARY KEY NOT NULL, account_id TEXT NOT NULL REFERENCES bank_accounts(id),
 from_on TEXT NOT NULL, to_on TEXT NOT NULL, queried_at TEXT NOT NULL,
 CHECK(from_on<=to_on), UNIQUE(account_id,from_on,to_on)
);
CREATE TABLE bank_reconciliation_suggestions (
 id TEXT PRIMARY KEY NOT NULL, source_id TEXT NOT NULL REFERENCES bank_transactions(id),
 target_id TEXT NOT NULL REFERENCES bank_transactions(id),
 kind TEXT NOT NULL CHECK(kind IN ('transfer','pending')),
 evidence TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','dismissed','resolved')),
 UNIQUE(source_id,target_id,kind)
);
CREATE INDEX idx_bank_suggestion_source ON bank_reconciliation_suggestions(source_id,status);
DROP VIEW financial_transactions;
CREATE VIEW financial_transactions AS
 SELECT t.id, CASE WHEN r.classification='refund' AND t.signed_minor>0 OR t.signed_minor<0 THEN 'expense' ELSE 'income' END AS kind,
 CASE WHEN r.classification='refund' AND t.signed_minor>0 THEN -ABS(t.signed_minor) ELSE ABS(t.signed_minor) END AS amount_minor,
 COALESCE(r.category_id,t.category_id) AS category_id,t.payment_label_id,t.occurred_at,t.occurred_on,COALESCE(r.note,t.source_note) AS note,
 t.created_at,t.updated_at,t.deleted_at,t.version,t.modified_by_device_id,t.source,t.description,t.account_name
 FROM review_transactions t LEFT JOIN transaction_reviews r ON r.source_id=t.id
 WHERE t.status='POSTED' AND t.attention IS NULL AND t.signed_minor<>0
 AND COALESCE(r.classification,'ordinary')<>'transfer' AND r.duplicate_of IS NULL;
`;

// Cached counterparts may be inspected without enabling their accounts in reports.
export const BANKING_SCOPE_MIGRATION = `
DROP VIEW financial_transactions;
DROP VIEW review_transactions;
${BANKING_MIGRATION.slice(
  BANKING_MIGRATION.indexOf("CREATE VIEW review_transactions AS"),
  BANKING_MIGRATION.indexOf("CREATE VIEW financial_transactions AS"),
)
  .replace(
    "CREATE VIEW review_transactions AS",
    "CREATE VIEW all_review_transactions AS",
  )
  .replace(
    "WHERE (SELECT include_manual FROM banking_preferences WHERE id=1)=1",
    "",
  )
  .replace("WHERE a.selected=1", "")}
CREATE VIEW review_transactions AS SELECT t.* FROM all_review_transactions t
 WHERE (t.source='manual' AND (SELECT include_manual FROM banking_preferences WHERE id=1)=1)
 OR (t.source='bank' AND EXISTS(SELECT 1 FROM bank_accounts a WHERE a.id=t.account_id AND a.selected=1));
${BANKING_RECONCILIATION_MIGRATION.slice(BANKING_RECONCILIATION_MIGRATION.indexOf("CREATE VIEW financial_transactions AS"))}
`;

// Reporting rules are evaluated against current source descriptions, never written into bank facts.
export const AGGREGATE_RULE_MATCH = `t.source='bank' AND x.enabled=1
 AND ((x.direction='expense' AND t.signed_minor<0) OR (x.direction='income' AND t.signed_minor>0
 AND NOT EXISTS(SELECT 1 FROM transaction_reviews refund WHERE refund.source_id=t.id AND refund.classification='refund')))
 AND instr(lower(COALESCE(t.description,'')||' '||COALESCE(t.source_note,'')),lower(x.match_text))>0`;

export const BANKING_RULES_MIGRATION = `
CREATE TABLE aggregate_exclusion_rules (
 id TEXT PRIMARY KEY NOT NULL,
 match_text TEXT NOT NULL CHECK(length(trim(match_text)) BETWEEN 1 AND 200),
 direction TEXT NOT NULL CHECK(direction IN ('expense','income')),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 updated_at TEXT NOT NULL
);
DROP VIEW financial_transactions;
${BANKING_RECONCILIATION_MIGRATION.slice(
  BANKING_RECONCILIATION_MIGRATION.indexOf(
    "CREATE VIEW financial_transactions AS",
  ),
).replace(
  "AND r.duplicate_of IS NULL;",
  `AND r.duplicate_of IS NULL
 AND NOT EXISTS(SELECT 1 FROM aggregate_exclusion_rules x WHERE ${AGGREGATE_RULE_MATCH});`,
)}
`;

export const DISCRETIONARY_RULE_MATCH = `t.source='bank' AND t.signed_minor<0
 AND t.status IN ('POSTED','PENDING') AND t.attention IS NULL AND t.deleted_at IS NULL
 AND COALESCE(r.classification,'ordinary')='ordinary' AND r.duplicate_of IS NULL
 AND COALESCE(r.needs_review,0)=0 AND x.enabled=1
 AND instr(lower(COALESCE(t.description,'')||' '||COALESCE(t.source_note,'')),lower(x.match_text))>0`;

export const BANKING_DISCRETIONARY_RULES_MIGRATION = `
CREATE TABLE discretionary_rules (
 id TEXT PRIMARY KEY NOT NULL,
 match_text TEXT NOT NULL CHECK(length(trim(match_text)) BETWEEN 1 AND 200),
 state TEXT NOT NULL CHECK(state IN ('full','none')),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_discretionary_rule_text ON discretionary_rules(lower(match_text));
ALTER TABLE transaction_reviews ADD COLUMN rule_override INTEGER NOT NULL DEFAULT 0 CHECK(rule_override IN (0,1));
`;
