import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { emptyWorkspace, serializeWorkspace, validateWorkspace, WORKSPACE_BACKUP_LIMIT, WORKSPACE_OPERATION_HEADER, WORKSPACE_WRITER_HEADER, WORKSPACE_WRITER_VERSION } from '../src/customers.js';
import { staticHandler } from '../scripts/static.js';
import { accountCreation, activeSetupHash, hasAccounts, insertInitialAdmin, setupHex } from './account-setup.js';
import { guardSharedWorkspace, handleSharing, invalidateAccountShares, pruneShareAnchors, storedWorkspace } from './customer-sharing.js';
import { transaction } from './db.js';
import { SESSION_SECONDS, sessionRenewal } from './session-renewal.js';
import { commonPassword, hashPassword, normalizePassword, normalizeUsername, verifyPassword } from './passwords.js';

const HOST = '127.0.0.1';
const sessionSeconds = SESSION_SECONDS;
const userPageSize = 50;
const emptySnapshot = JSON.stringify(emptyWorkspace());
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const digest = value => createHash('sha256').update(value).digest('hex');
const proofFor = token => digest(`udon-session:${token}`);
const fields = (value, ...keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));

class RequestError extends Error {
  constructor(status, code, retryAfter) { super(code); Object.assign(this,{status,code,retryAfter}); }
}
const fail = (status, code, retryAfter) => { throw new RequestError(status,code,retryAfter); };

export function hostedConfig(env = process.env) {
  let origin;
  try { origin = new URL(env.UDON_ORIGIN); }
  catch { throw new Error('Set UDON_ORIGIN to the public HTTPS origin.'); }
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash)
    throw new Error('UDON_ORIGIN must be an origin, without credentials or a path.');
  const secure = origin.protocol === 'https:';
  const port = Number(env.UDON_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid UDON_PORT.');
  if (!secure && !(env.UDON_ALLOW_HTTP_LOOPBACK === '1' && origin.protocol === 'http:' &&
    origin.hostname === HOST && Number(origin.port || 80) === port))
    throw new Error('Hosted requires HTTPS; explicit HTTP is allowed only on the configured loopback test port.');
  return {host:HOST,port,origin:origin.origin,secure,trustProxy:env.UDON_TRUST_PROXY === '1'};
}

function rateLimit(limit, seconds) {
  const entries = new Map(), duration = seconds * 1000;
  let sweepAt = 0;
  return key => {
    const now = Date.now();
    if (now >= sweepAt) {
      for (const [id,entry] of entries) if (now >= entry.until) entries.delete(id);
      sweepAt = now + duration;
    }
    let entry = entries.get(key);
    if (!entry || now >= entry.until) {
      if (!entry && entries.size >= 10000) fail(429,'rate_limited',seconds);
      entries.set(key,entry={count:0,until:now+duration});
    }
    if (++entry.count > limit) fail(429,'rate_limited',Math.ceil((entry.until-now)/1000));
  };
}

function send(res, status, value, headers = {}) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});
  res.end(value === undefined ? undefined : JSON.stringify(value));
}

async function json(req, limit = 4096) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) fail(415,'expected_json');
  if (Number(req.headers['content-length']) > limit) fail(413,'request_too_large');
  let length = 0;
  const chunks = [];
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    length += chunk.length;
    if (length > limit) fail(413,'request_too_large');
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))); }
  catch { fail(400,'invalid_request'); }
}

function credentials(value) {
  return {username:normalizeUsername(value.username),password:normalizePassword(value.password)};
}

function newCredentials(value) {
  const {username,password} = credentials(value);
  if (!username) fail(400,'invalid_username');
  if (!password) fail(400,'invalid_password');
  if (commonPassword(password,username)) fail(400,'weak_password');
  return {username,password};
}

export function createHostedServer(pool, config) {
  const serve = staticHandler(resolve('dist'),{hosted:true});
  const apiLimit = rateLimit(300,60), authLimit = rateLimit(30,900), userLimit = rateLimit(10,900);
  const inviteLimit = rateLimit(24,60);
  let hashesInFlight = 0;
  async function boundedHash(run) {
    if (hashesInFlight >= 2) fail(429,'rate_limited',2);
    hashesInFlight++;
    try { return await run(); }
    finally { hashesInFlight--; }
  }
  const cookieName = config.secure ? '__Host-udon_session' : 'udon_loopback_session';
  const cookie = (value, age) => `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${config.secure?'; Secure':''}`;
  const sessionHeaders = (value = '', age = 0) => ({'Set-Cookie':cookie(value,age)});

  function tokenFrom(req) {
    const candidates = (req.headers.cookie ?? '').split(';').map(value=>value.trim()).filter(value=>value.startsWith(`${cookieName}=`));
    const token = candidates.length === 1 ? candidates[0].slice(cookieName.length+1) : '';
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  }

  const proofMatches = (req, token) => {
    const proof = req.headers['x-udon-session'];
    return !!token && typeof proof === 'string' && /^[0-9a-f]{64}$/.test(proof) &&
      timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(proofFor(token),'hex'));
  };
  function sessionProof(req, token) {
    if (!token) fail(401,'unauthenticated');
    if (!proofMatches(req,token)) fail(401,'session_changed');
  }
  // Only a tab holding this session's proof and reporting recent user input may extend it; the cookie mirrors the stored expiry.
  async function renewSession(req, token) {
    if (req.headers['x-udon-active'] !== '1' || !proofMatches(req,token)) return;
    const {rows:[row]} = await pool.query('SELECT expires_at,created_at,now() AS now FROM udon_session WHERE token_hash=$1',[digest(token)]);
    const renewed = row && sessionRenewal({active:true,now:row.now,expiresAt:row.expires_at,createdAt:row.created_at});
    if (!renewed) return;
    const {rowCount} = await pool.query('UPDATE udon_session SET expires_at=$2 WHERE token_hash=$1 AND expires_at>now() AND expires_at<$2',
      [digest(token),renewed.expiresAt]);
    return rowCount === 1 ? sessionHeaders(token,renewed.maxAge) : undefined;
  }

  async function account(db, token, lock = false) {
    if (!token) fail(401,'unauthenticated');
    const {rows:[row]} = await db.query(`SELECT a.id,a.username,a.role,a.status FROM udon_session AS s
      JOIN udon_account AS a ON a.id=s.account_id
      WHERE s.token_hash=$1 AND s.expires_at>now()${lock?' FOR SHARE OF a,s':''}`, [digest(token)]);
    if (row?.status === 'disabled') fail(403,'disabled');
    if (row?.status !== 'approved') fail(401,'unauthenticated');
    return row;
  }
  const identity = (row, token) => ({id:row.id,username:row.username,role:row.role,proof:proofFor(token)});

  async function newSession(db, accountId, previous) {
    const next = randomBytes(32).toString('base64url');
    await db.query('DELETE FROM udon_session WHERE expires_at<=now() OR token_hash=$1',[previous?digest(previous):null]);
    await db.query(`INSERT INTO udon_session (token_hash,account_id,expires_at) VALUES ($1,$2,now()+$3*interval '1 second')`,
      [digest(next),accountId,sessionSeconds]);
    return next;
  }

  async function managedUsers(db, req) {
    const params = new URLSearchParams(req.url.split('?',2)[1]);
    const after = params.get('after'), cursor = /^(0|1):([a-z0-9._-]{3,64})$/.exec(after ?? '');
    if ([...params.keys()].some(key=>key!=='after') || params.getAll('after').length>1 || (after!==null && !cursor)) fail(400,'invalid_request');
    const {rows} = await db.query(`WITH page AS (
      SELECT id,username,role,status,created_at,status<>'pending' AS past_pending
      FROM udon_account WHERE $1::boolean IS NULL OR (status<>'pending',username)>($1,$2::text COLLATE "C")
      ORDER BY past_pending,username LIMIT $3
    )
    SELECT a.id,a.username,a.role,a.status,a.created_at AS "createdAt",counts.customers,counts.tracks,
      a.role='member' AND (w.account_id IS NULL OR w.snapshot=$4::jsonb) AND NOT EXISTS (
        SELECT 1 FROM udon_customer_share sh JOIN udon_share_grant g ON g.share_id=sh.id WHERE sh.owner_id=a.id
      ) AS "canDelete"
    FROM page a LEFT JOIN udon_workspace w ON w.account_id=a.id
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS customers,COALESCE(sum((
        SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.record->'graph'->'nodes')='array'
          THEN c.record->'graph'->'nodes' ELSE '[]'::jsonb END) AS n(record)
        WHERE n.record @> '{"isProject":true}'
      )),0)::int AS tracks
      FROM jsonb_array_elements(CASE WHEN w.snapshot->'version'='2'::jsonb AND jsonb_typeof(w.snapshot->'customers')='array'
        THEN w.snapshot->'customers' ELSE '[]'::jsonb END) AS c(record)
      WHERE jsonb_typeof(c.record)='object' AND NOT c.record @> '{"archived":true}'
    ) counts
    ORDER BY a.past_pending,a.username`, [cursor ? cursor[1]==='1' : null,cursor?.[2] ?? '',userPageSize+1,emptySnapshot]);
    const users = rows.slice(0,userPageSize), last = users.at(-1);
    return {users,next:rows.length>userPageSize?`${Number(last.status!=='pending')}:${last.username}`:null};
  }

  async function manageUser(db, body, adminId) {
    const deleting = body?.action === 'delete';
    if (!(deleting ? fields(body,'id','action','username') : fields(body,'id','action')) ||
      typeof body.id !== 'string' || !uuid.test(body.id) || !['disable','enable','delete'].includes(body.action) ||
      (deleting && (typeof body.username!=='string' || normalizeUsername(body.username)!==body.username))) fail(400,'invalid_request');
    const {rows:[target]} = await db.query('SELECT username,role,status FROM udon_account WHERE id=$1 FOR UPDATE',[body.id]);
    if (!target) fail(409,'user_changed');
    if (target.role !== 'member') fail(403,'forbidden');
    if (deleting) {
      if (target.username!==body.username) fail(409,'user_changed');
      // The target account lock excludes workspace saves. Compare the latest row with the complete canonical empty snapshot.
      const {rowCount}=await db.query(`SELECT 1 FROM udon_workspace WHERE account_id=$1 AND (snapshot<>$2::jsonb OR EXISTS (
        SELECT 1 FROM udon_customer_share sh JOIN udon_share_grant g ON g.share_id=sh.id WHERE sh.owner_id=$1
      ))`,[body.id,emptySnapshot]);
      if(rowCount)fail(409,'user_has_data');
      await invalidateAccountShares(db,adminId,body.id,'delete');
      await db.query('DELETE FROM udon_account WHERE id=$1',[body.id]);
      return {deleted:true};
    }
    const enabling = body.action==='enable';
    if (target.status !== (enabling?'disabled':'approved')) fail(409,'user_changed');
    // Disabled sessions can report the reason but cannot read or write. Re-enabling requires a fresh login.
    if (enabling) await db.query('DELETE FROM udon_session WHERE account_id=$1',[body.id]);
    const status = enabling?'approved':'disabled';
    await db.query('UPDATE udon_account SET status=$2 WHERE id=$1',[body.id,status]);
    if (!enabling) await invalidateAccountShares(db,adminId,body.id,'disable');
    return {status};
  }

  async function api(req, res, path) {
    const ip = config.trustProxy && isIP(req.headers['x-real-ip'] ?? '') ? req.headers['x-real-ip'] : req.socket.remoteAddress;
    apiLimit(ip);
    const method = req.method, token = tokenFrom(req);
    if (!['GET','HEAD'].includes(method) && req.headers.origin !== config.origin) fail(403,'origin_required');
    if (path === '/api/bootstrap' && method === 'GET') {
      send(res,200,{available:!!await activeSetupHash(pool)});
      return;
    }
    if (path === '/api/bootstrap' && method === 'POST') {
      authLimit(ip);
      const body = await json(req);
      if (!fields(body,'code','username','password')) fail(400,'invalid_request');
      if (!setupHex(body.code)) fail(403,'setup_unavailable');
      const claimed = digest(body.code), activeHash = await activeSetupHash(pool);
      if (!activeHash || !timingSafeEqual(Buffer.from(claimed,'hex'),Buffer.from(activeHash,'hex'))) fail(403,'setup_unavailable');
      const {username,password} = newCredentials(body);
      const hash = await boundedHash(() => hashPassword(password));
      const {admin,next} = await accountCreation(pool,async db => {
        const {rowCount} = await db.query(`DELETE FROM udon_bootstrap WHERE code_hash=$1 AND expires_at > clock_timestamp()
          AND NOT EXISTS (SELECT 1 FROM udon_account)`,[claimed]);
        if (!rowCount) fail(403,'setup_unavailable');
        const admin = await insertInitialAdmin(db,username,hash);
        if (!admin) fail(403,'setup_unavailable');
        return {admin,next:await newSession(db,admin.id,token)};
      });
      send(res,201,identity(admin,next),sessionHeaders(next,sessionSeconds));
      return;
    }
    if (path === '/api/register' && method === 'POST') {
      authLimit(ip);
      const body = await json(req);
      if (!fields(body,'username','password','passwordConfirmation')) fail(400,'invalid_request');
      const {username,password} = newCredentials(body);
      if (body.passwordConfirmation !== body.password) fail(400,'password_mismatch');
      const hash = await boundedHash(() => hashPassword(password));
      const inserted = await accountCreation(pool,async db => {
        if (!await hasAccounts(db)) fail(409,'registration_unavailable');
        return db.query('INSERT INTO udon_account (id,username,password_hash) VALUES ($1,$2,$3) ON CONFLICT (username) DO NOTHING',
          [randomUUID(),username,hash]);
      });
      if (!inserted.rowCount) fail(409,'username_taken');
      send(res,201,{status:'pending'});
      return;
    }
    if (path === '/api/login' && method === 'POST') {
      authLimit(ip);
      const body = await json(req);
      if (!fields(body,'username','password')) fail(400,'invalid_request');
      const {username,password} = credentials(body);
      if (!username || !password) fail(401,'invalid_credentials');
      userLimit(username);
      const {rows:[row]} = await pool.query('SELECT id,password_hash FROM udon_account WHERE username=$1',[username]);
      if (!await boundedHash(() => verifyPassword(password,row?.password_hash))) fail(401,'invalid_credentials');
      const {active,next} = await transaction(pool,async db => {
        const {rows:[verified]} = await db.query('SELECT id,username,role,status FROM udon_account WHERE id=$1 AND password_hash=$2 FOR SHARE',
          [row.id,row.password_hash]);
        if (!verified) fail(401,'invalid_credentials');
        if (verified.status !== 'approved') fail(403,verified.status);
        return {active:verified,next:await newSession(db,verified.id,token)};
      });
      send(res,200,identity(active,next),sessionHeaders(next,sessionSeconds));
      return;
    }
    if (path === '/api/session' && method === 'GET') {
      const active = await account(pool,token);
      send(res,200,identity(active,token),await renewSession(req,token));
      return;
    }
    if (path === '/api/logout' && method === 'POST') {
      sessionProof(req,token);
      await pool.query('DELETE FROM udon_session WHERE token_hash=$1',[digest(token)]);
      send(res,204,undefined,sessionHeaders());
      return;
    }
    if (path === '/api/workspace' && ['GET','PUT'].includes(method)) {
      sessionProof(req,token);
      const body = method === 'PUT' ? await json(req,WORKSPACE_BACKUP_LIMIT+1024) : null;
      const result = await transaction(pool,async db => {
        const {id} = await account(db,token,true);
        if (method === 'GET') {
          const {rows:[row]} = await db.query('SELECT revision,snapshot FROM udon_workspace WHERE account_id=$1',[id]);
          return row ? {revision:row.revision,workspace:validateWorkspace(row.snapshot,{allowEmpty:true})} : {revision:0,workspace:emptyWorkspace()};
        }
        if (!fields(body,'revision','workspace') || !Number.isInteger(body.revision) || body.revision < 0 ||
          body.revision >= 2147483647) fail(400,'invalid_request');
        let snapshot;
        try { snapshot = serializeWorkspace(body.workspace,{allowEmpty:true}); }
        catch { fail(422,'invalid_workspace'); }
        if (Buffer.byteLength(snapshot) > WORKSPACE_BACKUP_LIMIT) fail(413,'request_too_large');
        // An older client can read the current revision but strip Wiki pages on save.
        if (req.headers[WORKSPACE_WRITER_HEADER] !== WORKSPACE_WRITER_VERSION) fail(409,'workspace_conflict');
        const operation = req.headers[WORKSPACE_OPERATION_HEADER];
        if (operation!==undefined && !['edit','import','restore'].includes(operation)) fail(400,'invalid_request');
        if (body.revision>0) {
          const {rows:[current]} = await db.query('SELECT revision FROM udon_workspace WHERE account_id=$1 FOR UPDATE',[id]);
          if (current?.revision!==body.revision) fail(409,'workspace_conflict');
        }
        let updated;
        try {
          if (body.revision>0) {
            const stored = await storedWorkspace(db,id);
            await guardSharedWorkspace(db,id,snapshot,operation,fail,stored);
            await pruneShareAnchors(db,id,snapshot,operation,stored);
          }
          updated = body.revision === 0 ?
            await db.query(`INSERT INTO udon_workspace (account_id,revision,snapshot) VALUES ($1,1,$2)
              ON CONFLICT (account_id) DO NOTHING RETURNING revision`,[id,snapshot]) :
            await db.query(`UPDATE udon_workspace SET snapshot=$2,revision=revision+1
              WHERE account_id=$1 AND revision=$3 RETURNING revision`,[id,snapshot,body.revision]);
        } catch (error) {
          if (['22P02','22P05'].includes(error.code)) fail(422,'invalid_workspace');
          throw error;
        }
        if (!updated.rowCount) fail(409,'workspace_conflict');
        return updated.rows[0];
      });
      send(res,200,result);
      return;
    }
    if ((path==='/api/shares' || path.startsWith('/api/shares/')) && ['GET','POST'].includes(method)) {
      sessionProof(req,token);
      if (req.url!==path) fail(400,'invalid_request');
      const body = method==='POST'?await json(req):null;
      const result = await transaction(pool,async db => {
        const {id} = await account(db,token,true);
        return handleSharing(db,id,{method,path,body,etag:req.headers['if-none-match']},{fields,uuid,fail,limit:inviteLimit});
      });
      send(res,result.status,result.value,result.headers);
      return;
    }
    const userManagement=path==='/api/admin/users';
    if ((path === '/api/admin/pending' && method === 'GET') || (path === '/api/admin/decision' && method === 'POST') ||
      (userManagement && ['GET','POST'].includes(method))) {
      sessionProof(req,token);
      const body = method === 'POST' ? await json(req) : null;
      const result = await transaction(pool,async db => {
        const admin = await account(db,token,true);
        if (admin.role !== 'admin') fail(403,'forbidden');
        if (userManagement) return method==='GET'?managedUsers(db,req):manageUser(db,body,admin.id);
        if (method === 'GET') {
          const {rows} = await db.query("SELECT id,username FROM udon_account WHERE status='pending' ORDER BY created_at,id LIMIT 100");
          return {pending:rows};
        }
        if (!fields(body,'id','status') || typeof body.id !== 'string' || !uuid.test(body.id) ||
          !['approved','rejected'].includes(body.status)) fail(400,'invalid_request');
        const decision = await db.query(`UPDATE udon_account SET status=$2,decided_at=now(),decided_by=$3
          WHERE id=$1 AND role='member' AND status='pending'`,[body.id,body.status,admin.id]);
        if (!decision.rowCount) fail(409,'already_decided');
        return {status:body.status};
      });
      send(res,200,result);
      return;
    }
    fail(404,'not_found');
  }

  return createServer({requestTimeout:15000,headersTimeout:10000},async (req,res) => {
    const path = req.url?.split('?',1)[0];
    if (!path?.startsWith('/api/')) { await serve(req,res); return; }
    try { await api(req,res,path); }
    catch (error) {
      req.resume();
      if (error instanceof RequestError) {
        const headers = error.retryAfter ? {'Retry-After':error.retryAfter} : {};
        send(res,error.status,{error:error.code},error.status===413?{...headers,Connection:'close'}:headers);
      } else {
        // Driver messages and detail may include credentials or workspace contents.
        console.error('Udon API request failed:',error.code ?? error.name);
        send(res,503,{error:'service_unavailable'});
      }
    }
  });
}
