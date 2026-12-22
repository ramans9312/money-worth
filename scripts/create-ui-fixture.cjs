/* global __dirname */
// Synthetic UI data only. Run with Node 22.16+: node scripts/create-ui-fixture.cjs
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const root = path.resolve(__dirname, "..");
const output = path.join(root, "builds", "ui-fixture");
fs.mkdirSync(output, { recursive: true });
const now = new Date();
const date = (offset) => {
  const value = new Date(now);
  value.setDate(value.getDate() + offset);
  return value.toISOString().slice(0, 10);
};
const device = randomUUID();
const meta = () => ({
  id: randomUUID(),
  created_at: now.toISOString(),
  updated_at: now.toISOString(),
  deleted_at: null,
  version: 1,
  modified_by_device_id: device,
});
const category = (kind, name, icon, color) => ({
  ...meta(),
  kind,
  name,
  icon,
  color,
  archived_at: null,
});
const cash = category("asset", "Cash & savings", "S", "#137A52");
const investments = category("asset", "Investments", "I", "#5379B9");
const debt = category("liability", "Loans", "L", "#AD6861");
const food = category("expense", "Groceries", "G", "#BD7542");
const salary = category("income", "Salary", "S", "#137A52");
const item = (kind, name, categoryId) => ({
  ...meta(),
  kind,
  name,
  category_id: categoryId,
  note: "Synthetic UI test data",
});
const savings = item("asset", "Everyday savings", cash.id),
  shares = item("asset", "Index fund", investments.id),
  loan = item("liability", "Home loan", debt.id);
const value = (itemId, amount, offset) => ({
  ...meta(),
  item_id: itemId,
  value_minor: amount,
  effective_at: date(offset) + "T12:00:00Z",
  effective_on: date(offset),
  note: null,
});
const transaction = (kind, categoryId, amount, offset, note) => ({
  ...meta(),
  kind,
  category_id: categoryId,
  amount_minor: amount,
  occurred_at: date(offset) + "T12:00:00Z",
  occurred_on: date(offset),
  payment_label_id: null,
  note,
});
const backup = {
  format: "moneyworth-backup",
  schemaVersion: 2,
  exportedAt: now.toISOString(),
  profile: { ...meta(), base_currency: "AUD", locale: "en-AU" },
  data: {
    transaction_categories: [food, salary],
    payment_labels: [],
    transactions: [
      transaction("income", salary.id, 400000, -7, "Monthly salary"),
      transaction("expense", food.id, 5000, -2, "Weekly groceries"),
      transaction("expense", food.id, 1500, -1, "Fresh produce"),
    ],
    expenditure_budgets: [
      {
        ...meta(),
        month: date(0).slice(0, 7),
        scope: "overall",
        category_id: null,
        amount_minor: 200000,
      },
    ],
    net_worth_categories: [cash, investments, debt],
    net_worth_items: [savings, shares, loan],
    net_worth_value_history: [
      value(savings.id, 1000000, -50),
      value(shares.id, 2000000, -50),
      value(loan.id, 500000, -50),
      value(savings.id, 1010000, -12),
      value(savings.id, 1030000, -3),
    ],
    net_worth_status_history: [savings, shares, loan].map((record) => ({
      ...meta(),
      item_id: record.id,
      status: "active",
      effective_at: date(-50) + "T12:00:00Z",
      effective_on: date(-50),
    })),
    net_worth_goals: [
      {
        ...meta(),
        goal_key: "net_worth",
        target_amount_minor: 5000000,
        target_on: null,
      },
    ],
  },
};
fs.writeFileSync(
  path.join(output, "moneyworth-synthetic.json"),
  JSON.stringify(backup, null, 2),
);
const dbPath = path.join(output, "moneyworth-" + Date.now() + ".db");
const db = new DatabaseSync(dbPath);
const migrations = fs.readFileSync(
  path.join(root, "src/db/migrations.ts"),
  "utf8",
);
for (const version of [1, 2]) {
  const sql = migrations.match(
    new RegExp("const MIGRATION_" + version + " = `([\\s\\S]*?)`;"),
  )[1];
  db.exec(sql);
  db.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run(
    version,
    now.toISOString(),
  );
}
db.exec("PRAGMA user_version = 2; PRAGMA foreign_keys = ON;");
const insert = (table, row) => {
  const keys = Object.keys(row);
  db.prepare(
    "INSERT INTO " +
      table +
      " (" +
      keys.join(",") +
      ") VALUES (" +
      keys.map(() => "?").join(",") +
      ")",
  ).run(...Object.values(row));
};
insert("device_settings", {
  singleton_id: 1,
  device_id: device,
  theme: "light",
  onboarding_complete: 1,
});
insert("app_profile", backup.profile);
for (const [table, rows] of Object.entries(backup.data))
  for (const row of rows) insert(table, row);
db.close();
console.log(dbPath);
console.log(path.join(output, "moneyworth-synthetic.json"));
