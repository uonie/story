import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { accountCreation, hasAccounts, insertInitialAdmin, setupHex } from './account-setup.js';
import { createPool, migrate, verifySchema } from './db.js';
import { commonPassword, hashPassword, normalizePassword, normalizeUsername } from './passwords.js';

async function readPassword() {
  const rl = createInterface({input:process.stdin,terminal:!!process.stdin.isTTY,
    output:new Writable({write(chunk,encoding,done){done();}})});
  try {
    if (process.stdin.isTTY) {
      const abort = new AbortController();
      rl.once('SIGINT', () => abort.abort());
      rl.once('close', () => abort.abort());
      process.stderr.write('Administrator password (hidden): ');
      try {
        const first = await rl.question('',{signal:abort.signal});
        process.stderr.write('\nRepeat password (hidden): ');
        return [first,await rl.question('',{signal:abort.signal})];
      } catch (error) {
        if (abort.signal.aborted) throw new Error('Administrator creation cancelled.');
        throw error;
      }
    }
    const lines = [];
    for await (const line of rl) {
      lines.push(line);
      if (lines.length > 2) throw new Error('Expected exactly two matching password lines on stdin.');
    }
    return lines;
  } finally { rl.close(); if (process.stdin.isTTY) process.stderr.write('\n'); }
}

async function readActivation() {
  const invalid = new Error('Pipe one JSON line with sha256 and a UTC ISO expiresAt to bootstrap:activate.');
  if (process.stdin.isTTY) throw invalid;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 1024) throw invalid;
    chunks.push(chunk);
  }
  const line = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
  if (/[\r\n]/.test(line)) throw invalid;
  let value;
  try { value = JSON.parse(line); }
  catch { throw invalid; }
  if (!value || Object.keys(value).length !== 2 || !setupHex(value.sha256) || typeof value.expiresAt !== 'string')
    throw invalid;
  const utc = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|\+00:00)$/.exec(value.expiresAt);
  const expiry = new Date(value.expiresAt);
  if (!utc || !Number.isFinite(expiry.getTime()) || !expiry.toISOString().startsWith(`${utc[1]}.`)) throw invalid;
  return {sha256:value.sha256,expiresAt:expiry.toISOString()};
}

let pool;
try {
  const [command,usernameArg,...extra] = process.argv.slice(2);
  if (command === 'migrate' && !usernameArg && !extra.length) {
    pool = createPool();
    await migrate(pool);
    console.log('Udon migrations applied.');
  } else if (command === 'create-admin' && usernameArg && !extra.length) {
    const username = normalizeUsername(usernameArg);
    if (!username) throw new Error('Use 3–64 ASCII letters, digits, dots, underscores or hyphens for the username.');
    pool = createPool();
    await verifySchema(pool);
    const [first,second] = await readPassword();
    const password = normalizePassword(first);
    if (!password || first !== second) throw new Error('Supply two matching password lines, each 8–128 characters with a letter, digit and symbol.');
    if (commonPassword(password,username)) throw new Error('Choose a password that is not common or easily guessed.');
    const hash = await hashPassword(password);
    await accountCreation(pool,async db => {
      if (!await insertInitialAdmin(db,username,hash)) throw new Error('An administrator already exists or this username is taken.');
      await db.query('DELETE FROM udon_bootstrap');
    });
    console.log('Initial Udon administrator created.');
  } else if (command === 'bootstrap:activate' && usernameArg === undefined) {
    const {sha256,expiresAt} = await readActivation();
    pool = createPool();
    await verifySchema(pool);
    await accountCreation(pool,async db => {
      if (await hasAccounts(db)) throw new Error('First administrator setup requires an empty account table.');
      const {rowCount} = await db.query(`WITH db_clock AS (SELECT clock_timestamp() AS ts)
        INSERT INTO udon_bootstrap (code_hash,expires_at)
        SELECT $1,$2::timestamptz FROM db_clock WHERE $2::timestamptz > ts AND $2::timestamptz <= ts + interval '30 minutes'
        ON CONFLICT (singleton) DO UPDATE SET code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at`,[sha256,expiresAt]);
      if (!rowCount) throw new Error('Setup authorization must expire in the next 30 minutes.');
    });
    console.log('First administrator setup activated.');
  } else if (command === 'bootstrap:revoke' && usernameArg === undefined) {
    pool = createPool();
    await verifySchema(pool);
    await accountCreation(pool,db => db.query('DELETE FROM udon_bootstrap'));
    console.log('First administrator setup revoked.');
  } else {
    throw new Error('Use migrate, create-admin <username>, bootstrap:activate or bootstrap:revoke. Supply passwords and activation JSON only via stdin.');
  }
} catch (error) {
  console.error(error.code ? `Udon maintenance failed (${error.code}); check database configuration and migrations.` : error.message);
  process.exitCode = 1;
} finally { await pool?.end(); }
