import { randomUUID } from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";

// Foreground and headless runtimes need a shared lock, not just a JS flag.
// A terminated process leaves a lease which expires; each page renews it.
const LEASE_MS = 5 * 60_000;
export async function claimImport(db: SQLiteDatabase, now = Date.now()) {
  const owner = randomUUID();
  const result = await db.runAsync(
    `INSERT INTO bank_import_lock(singleton_id,owner,expires_at) VALUES(1,?,?)
     ON CONFLICT(singleton_id) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at
     WHERE bank_import_lock.expires_at<=?`,
    owner,
    now + LEASE_MS,
    now,
  );
  return result.changes ? owner : null;
}
export async function renewImport(db: SQLiteDatabase, owner: string) {
  const result = await db.runAsync(
    "UPDATE bank_import_lock SET expires_at=? WHERE singleton_id=1 AND owner=? AND expires_at>?",
    Date.now() + LEASE_MS,
    owner,
    Date.now(),
  );
  if (!result.changes)
    throw new Error("Import interrupted. Retry this account.");
}
export async function releaseImport(db: SQLiteDatabase, owner: string) {
  await db.runAsync(
    "DELETE FROM bank_import_lock WHERE singleton_id=1 AND owner=?",
    owner,
  );
}
