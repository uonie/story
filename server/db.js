import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const directory = new URL('./migrations/', import.meta.url);
const migrations = async () => (await readdir(directory)).filter(name => /^\d+-[\w-]+\.sql$/.test(name)).sort();

export function createPool(env = process.env) {
  let url;
  try { url = new URL(env.UDON_DATABASE_URL); }
  catch { throw new Error('Set UDON_DATABASE_URL to the dedicated PostgreSQL database URL.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || url.pathname.length < 2)
    throw new Error('UDON_DATABASE_URL must specify a PostgreSQL host, user and database.');
  const pool = new pg.Pool({connectionString:url.href, max:8, connectionTimeoutMillis:3000, statement_timeout:5000});
  pool.on('error', error => console.error('Udon database connection lost:', error.code ?? error.name));
  return pool;
}

export async function transaction(pool, work) {
  const db = await pool.connect();
  let releaseError;
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try { await db.query('ROLLBACK'); }
    catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally {
    db.release(releaseError);
  }
}

export async function migrate(pool) {
  await transaction(pool, async db => {
    await db.query('SELECT pg_advisory_xact_lock(790621, 1)');
    await db.query('CREATE TABLE IF NOT EXISTS udon_migration (name text PRIMARY KEY)');
    const applied = new Set((await db.query('SELECT name FROM udon_migration')).rows.map(row => row.name));
    for (const name of await migrations()) {
      if (applied.has(name)) continue;
      await db.query(await readFile(new URL(name, directory), 'utf8'));
      await db.query('INSERT INTO udon_migration (name) VALUES ($1)', [name]);
    }
  });
}

export async function verifySchema(pool) {
  const applied = new Set((await pool.query('SELECT name FROM udon_migration')).rows.map(row => row.name));
  if ((await migrations()).some(name => !applied.has(name))) throw new Error('Run npm run db:migrate before starting Hosted.');
}
