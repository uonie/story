import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createHostedServer } from '../server/http.js';
import { SESSION_LIMIT_SECONDS, SESSION_SECONDS, sessionRenewal } from '../server/session-renewal.js';
import { failureReason, loadBudget, retryable } from '../src/request-retry.js';

const unavailable = reason => Object.assign(new Error('unavailable'),{code:'unavailable',reason});
function clock() {
  let time = 0;
  const slept = [];
  return {now:() => time, sleep:async ms => { slept.push(ms);time += ms; }, advance:ms => { time += ms; }, slept};
}

test('startup reads back off 1s, 3s, 7s and then report the last failure', async () => {
  const fake = clock(), retries = [];
  const read = loadBudget({now:fake.now,sleep:fake.sleep,onRetry:(error,attempt,delay) => retries.push([error.reason,attempt,delay])});
  let calls = 0;
  await assert.rejects(read('GET',async () => { calls++;throw unavailable('server'); }),{reason:'server'});
  assert.equal(calls,4);
  assert.deepEqual(fake.slept,[1000,3000,7000]);
  assert.deepEqual(retries,[['server',1,1000],['server',2,3000],['server',3,7000]]);
});

test('a retried read succeeds once the server is back', async () => {
  const fake = clock();
  const read = loadBudget({now:fake.now,sleep:fake.sleep});
  let calls = 0;
  assert.equal(await read('GET',async () => { if (++calls < 3) throw unavailable('network');return 'ok'; }),'ok');
  assert.deepEqual(fake.slept,[1000,3000]);
});

test('only idempotent reads are retried; writes are refused before any attempt', async () => {
  const read = loadBudget({sleep:async () => {}});
  let called = false;
  for (const method of ['POST','PUT','DELETE','PATCH'])
    await assert.rejects(read(method,async () => { called = true; }),TypeError);
  assert.equal(called,false);
});

test('the 25 second startup budget caps attempts and their timeouts', async () => {
  const fake = clock(), limits = [];
  const read = loadBudget({now:fake.now,sleep:fake.sleep});
  await assert.rejects(read('GET',async limit => { limits.push(limit);fake.advance(limit);throw unavailable('timeout'); }),{reason:'timeout'});
  // A hung attempt uses its 12s timeout, waits 1s, and the second attempt gets the 12s left; no third attempt fits.
  assert.deepEqual(limits,[12000,12000]);
  assert.deepEqual(fake.slept,[1000]);
  assert.ok(fake.now() <= 25000);
});

test('session, permission and caller-aborted failures are never retried', async () => {
  for (const error of [Object.assign(new Error(),{code:'unauthenticated',reason:undefined}),
    Object.assign(new Error(),{code:'session_changed'}),Object.assign(new Error(),{code:'disabled'}),
    Object.assign(new Error(),{code:'forbidden'}),unavailable(undefined)]) {
    const fake = clock();
    let calls = 0;
    await assert.rejects(loadBudget({now:fake.now,sleep:fake.sleep})('GET',async () => { calls++;throw error; }));
    assert.equal(calls,1);
    assert.deepEqual(fake.slept,[]);
  }
});

test('failures are classified as timeout, network or server', () => {
  assert.equal(failureReason({thrown:true,timedOut:true}),'timeout');
  assert.equal(failureReason({thrown:true}),'network');
  assert.equal(failureReason({thrown:true,aborted:true}),undefined);
  for (const status of [500,502,503,504]) assert.equal(failureReason({status}),'server');
  assert.equal(failureReason({status:503,code:'service_unavailable'}),'server');
  assert.equal(failureReason({status:401,code:'unauthenticated'}),undefined);
  assert.equal(retryable({code:'service_unavailable',reason:'server'}),true);
  assert.equal(retryable({code:'unauthenticated'}),false);
});

const hour = 3600000, at = ms => new Date(Date.UTC(2025,0,1)+ms);
test('sessions are renewed only after half their lifetime and only while active', () => {
  const createdAt = at(0);
  assert.equal(sessionRenewal({active:true,now:at(5*hour),expiresAt:at(12*hour),createdAt}),null);
  assert.equal(sessionRenewal({active:false,now:at(7*hour),expiresAt:at(12*hour),createdAt}),null);
  assert.equal(sessionRenewal({active:true,now:at(13*hour),expiresAt:at(12*hour),createdAt}),null);
  const renewed = sessionRenewal({active:true,now:at(7*hour),expiresAt:at(12*hour),createdAt});
  assert.deepEqual(renewed,{expiresAt:at(19*hour),maxAge:SESSION_SECONDS});
  assert.equal(renewed.expiresAt.getTime()-at(7*hour).getTime(),renewed.maxAge*1000);
});

test('renewal never extends a session past seven days after sign-in', () => {
  const createdAt = at(0), limit = at(SESSION_LIMIT_SECONDS*1000);
  const renewed = sessionRenewal({active:true,now:at(160*hour),expiresAt:at(163*hour),createdAt});
  assert.deepEqual(renewed,{expiresAt:limit,maxAge:8*3600});
  assert.equal(sessionRenewal({active:true,now:at(165*hour),expiresAt:limit,createdAt}),null);
});

async function hosted(session) {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  const proof = createHash('sha256').update(`udon-session:${token}`).digest('hex');
  const queries = [];
  const pool = {async query(sql,params) {
    queries.push(sql);
    const now = new Date();
    if (sql.includes('JOIN udon_account'))
      return {rows:params[0] === hash && session.expires_at > now ? [{id:'a1',username:'nate',role:'user',status:'approved'}] : []};
    if (sql.startsWith('SELECT expires_at,created_at'))
      return {rows:params[0] === hash ? [{...session,now}] : []};
    if (sql.startsWith('UPDATE udon_session SET expires_at')) {
      if (params[0] !== hash || !(session.expires_at > now && session.expires_at < params[1])) return {rowCount:0};
      session.expires_at = params[1];return {rowCount:1};
    }
    throw new Error(`Unexpected query: ${sql}`);
  }};
  const server = createHostedServer(pool,{host:'127.0.0.1',port:0,origin:'https://udon.example',secure:true,trustProxy:false});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const get = headers => fetch(`http://127.0.0.1:${server.address().port}/api/session`,
    {headers:{cookie:`__Host-udon_session=${token}`,...headers}});
  return {get,proof,queries,close:() => new Promise(resolve => server.close(resolve))};
}

test('an active tab with its proof renews the session; cookie Max-Age matches the stored expiry', async () => {
  const session = {expires_at:new Date(Date.now()+5*hour),created_at:new Date(Date.now()-7*hour)};
  const server = await hosted(session);
  try {
    const response = await server.get({'x-udon-session':server.proof,'x-udon-active':'1'});
    assert.equal(response.status,200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie,/^__Host-udon_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200; Secure$/);
    const expected = Date.now()+43200*1000;
    assert.ok(Math.abs(session.expires_at.getTime()-expected) < 5000);
  } finally { await server.close(); }
});

test('idle polls, missing proofs and fresh sessions do not renew', async () => {
  const fresh = new Date(Date.now()+11*hour);
  for (const [session,headers] of [
    [{expires_at:new Date(Date.now()+5*hour)},{}],
    [{expires_at:new Date(Date.now()+5*hour)},{'x-udon-active':'1'}],
    [{expires_at:new Date(Date.now()+5*hour)},{'x-udon-active':'1','x-udon-session':'0'.repeat(64)}],
    [{expires_at:fresh},{'x-udon-active':'1',proof:true}]]) {
    session.created_at = new Date(Date.now()-hour);
    const before = session.expires_at;
    const server = await hosted(session);
    try {
      const {proof,...rest} = headers;
      const response = await server.get(proof ? {...rest,'x-udon-session':server.proof} : rest);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('set-cookie'),null);
      assert.equal(session.expires_at,before);
      assert.ok(!server.queries.some(sql => sql.startsWith('UPDATE')));
    } finally { await server.close(); }
  }
});
