import { randomUUID } from 'node:crypto';
import { transaction } from './db.js';

export const setupHex = value => typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/.test(value);

export function accountCreation(pool, work) {
  return transaction(pool, async db => {
    // Account checks must see commits made by the previous lock holder.
    await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED; SELECT pg_advisory_xact_lock(790621, 2)');
    return work(db);
  });
}

export async function hasAccounts(db) {
  const {rows:[row]} = await db.query('SELECT EXISTS (SELECT 1 FROM udon_account) AS present');
  return row.present;
}

export async function activeSetupHash(db) {
  const {rows:[row]} = await db.query(`SELECT code_hash FROM udon_bootstrap
    WHERE expires_at > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM udon_account)`);
  return row?.code_hash;
}

export async function insertInitialAdmin(db, username, hash) {
  const {rows:[admin]} = await db.query(`INSERT INTO udon_account (id,username,password_hash,role,status,decided_at,is_owner)
    SELECT $1,$2,$3,'admin','approved',now(),true WHERE NOT EXISTS (SELECT 1 FROM udon_account WHERE role='admin')
    ON CONFLICT (username) DO NOTHING RETURNING id,username,role`,[randomUUID(),username,hash]);
  return admin;
}
