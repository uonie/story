import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { addCustomer, emptyWorkspace, removeCustomer, setCustomerArchived, validateWorkspace } from '../src/customers.js';
import { createPool, transaction } from '../server/db.js';
import { migrateLegacyEvents } from '../scripts/migrate-legacy-events.js';
import { downgradeArchLinks } from '../scripts/downgrade-arch-links.js';
import { hashPassword } from '../server/passwords.js';
import { multiLinkWorkspace } from './architecture-compat-fixtures.js';
import { fixtureCustomerId, legacySharingWorkspace, sharedName, sharingWorkspace, shareText, sourceIds } from './share-fixtures.js';

const password = () => `z8!${randomBytes(12).toString('hex')}`;
const tokenHash = cookie => createHash('sha256').update(cookie.slice(cookie.indexOf('=')+1)).digest('hex');
const workspaceWriter = {'X-Udon-Workspace-Writer':'arch-v4'};
const setupGrant = () => {
  const code = randomBytes(32).toString('hex');
  return {code,sha256:createHash('sha256').update(code,'utf8').digest('hex')};
};
const activation = ({sha256}, minutes) => JSON.stringify({sha256,expiresAt:new Date(Date.now()+minutes*60000).toISOString()});
function checkPrivateOutput(result, {code,sha256}) {
  assert.ok([code,sha256].every(value=>!(result.stdout+result.stderr).includes(value)),
    'Maintenance output must not echo setup material');
}
async function availablePort() {
  const socket = createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const {port} = socket.address();
  socket.close();await once(socket,'close');
  return port;
}

const hostedTest = (name, check) => test(name, {timeout:120000}, async t => {
  assert.ok(process.env.UDON_TEST_DATABASE_URL,'Set UDON_TEST_DATABASE_URL to a dedicated udon_test_* database.');
  const source = new URL(process.env.UDON_TEST_DATABASE_URL);
  assert.match(source.pathname,/^\/udon_test_[a-z0-9_]+$/,'Use a dedicated udon_test_* database, never a deployment database.');
  const owner = new pg.Client({connectionString:source.href});
  await owner.connect();
  const schema = `acceptance_${randomBytes(6).toString('hex')}`;
  let created = false, pool, child;
  const port = await availablePort(), origin = `http://127.0.0.1:${port}`;
  source.searchParams.set('options',`-c search_path=${schema}`);
  const env = {...process.env,UDON_DATABASE_URL:source.href,UDON_ORIGIN:origin,UDON_PORT:String(port),
    UDON_ALLOW_HTTP_LOOPBACK:'1',UDON_TRUST_PROXY:'0'};
  async function stopWeb() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child,'exit');child.kill();await exited;
  }
  async function startWeb(overrides={}) {
    child = spawn(process.execPath,['server/start.js'],{env:{...env,...overrides},stdio:['ignore','pipe','pipe']});
    let output = '';
    await new Promise((resolve,reject) => {
      const timer = setTimeout(()=>reject(new Error('Hosted startup timed out.')),8000);
      child.stderr.on('data',chunk=>{output+=chunk;});
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('exit',code=>{clearTimeout(timer);reject(new Error(`Hosted exited (${code}): ${output}`));});
      child.stdout.on('data',chunk=>{
        output+=chunk;
        if (output.includes('Udon Hosted: listening')) {clearTimeout(timer);resolve();}
      });
    });
  }
  function maintenance(args,input,expected=0) {
    const result = spawnSync(process.execPath,['server/maintain.js',...args],{env,input,encoding:'utf8',timeout:15000});
    assert.equal(result.status,expected,args[0].startsWith('bootstrap:') ? 'Unexpected setup maintenance exit status' :
      result.error?.message ?? result.stderr);
    return result;
  }
  function activate(grant,minutes=15,expected=0) {
    checkPrivateOutput(maintenance(['bootstrap:activate'],`${activation(grant,minutes)}\n`,expected),grant);
  }
  async function api(path, expected, {method='GET',session,proof=session?.proof,body,from=origin,
    writer=path==='workspace'&&method==='PUT'?workspaceWriter:{}}={}) {
    const result = await fetch(`${origin}/api/${path}`,{method,signal:AbortSignal.timeout(12000),headers:{
      ...(from && {Origin:from}),...(session && {Cookie:session.cookie}),...(proof && {'X-Udon-Session':proof}),
      ...(body && {'Content-Type':'application/json'}),...writer},body:body===undefined?undefined:JSON.stringify(body)});
    const value = [204,304].includes(result.status) ? undefined : await result.json();
    if (expected !== undefined) assert.equal(result.status,expected,`${method} /api/${path}`);
    return {value, cookie:result.headers.get('set-cookie'), status:result.status,headers:result.headers};
  }
  async function setupAvailable(expected) {
    const {value} = await api('bootstrap',200);
    assert.deepEqual(Object.keys(value),['available']);
    assert.equal(value.available,expected);
  }
  const register = (username,password,expected=201,from=origin) =>
    api('register',expected,{method:'POST',from,body:{username,password,passwordConfirmation:password}});
  const signIn = (username,password,expected=200) => api('login',expected,{method:'POST',body:{username,password}});
  async function login(username,password) {
    const {value,cookie} = await signIn(username,password);
    assert.match(cookie,/HttpOnly; SameSite=Strict; Max-Age=43200/);
    return {...value,cookie:cookie.split(';',1)[0]};
  }
  const decide = (session,id,status='approved',expected=200) => api('admin/decision',expected,{method:'POST',session,body:{id,status}});
  const read = async session => (await api('workspace',200,{session})).value;
  const write = (session,revision,workspace,expected=200) => api('workspace',expected,{method:'PUT',session,body:{revision,workspace}});
  try {
    await owner.query(`CREATE SCHEMA ${schema}`);created=true;
    pool = createPool(env);
    const {rows:[db]} = await pool.query('SELECT version(),current_schema() AS schema');
    assert.equal(db.schema,schema);
    t.diagnostic(db.version.split(' on ')[0]);
    await check({origin,pool,startWeb,stopWeb,maintenance,activate,api,setupAvailable,register,signIn,login,decide,read,write});
  } finally {
    await stopWeb();
    await pool?.end();
    if (created) await owner.query(`DROP SCHEMA ${schema} CASCADE`);
    await owner.end();
  }
});

hostedTest('Hosted first administrator requires live one-time authorization', async ({
  origin,pool,startWeb,stopWeb,maintenance,activate,api,setupAvailable,register
}) => {
  maintenance(['migrate']);
  const httpsOrigin = 'https://udon.example.invalid';
  await startWeb({UDON_ORIGIN:httpsOrigin,UDON_ALLOW_HTTP_LOOPBACK:'0'});
  const grant = setupGrant(), wrong = setupGrant(), adminPassword = password();
  const claim = (body,expected,from=httpsOrigin) => api('bootstrap',expected,{method:'POST',from,body});
  const draft = {username:'first-admin',password:adminPassword,code:grant.code};
  async function denied(body) {
    const {value,cookie} = await claim(body,403);
    assert.equal(value.error,'setup_unavailable');
    assert.equal(cookie,null);
  }
  async function raceClaims(attempts, beforeUnlock) {
    const blocker = await pool.connect();
    let responses, committed = false;
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT pg_advisory_xact_lock(790621, 2)');
      responses = Promise.allSettled(attempts.map(body=>claim(body)));
      for (let i=0;;i++) {
        const {rows:[{waiting}]} = await blocker.query(`SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype='advisory'
          AND classid=790621 AND objid=2 AND objsubid=2 AND NOT granted
          AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`);
        if (waiting === attempts.length) break;
        assert.ok(i<120,'Setup requests did not reach the shared account lock');
        await sleep(25);
      }
      if (beforeUnlock) await beforeUnlock(blocker);
      await blocker.query('COMMIT');committed = true;
    } finally {
      try { if (!committed) await blocker.query('ROLLBACK'); }
      finally { blocker.release();await responses; }
    }
    return (await responses).map(result=>{
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
  }

  await setupAvailable(false);
  assert.equal((await api('login',401,{method:'POST',from:httpsOrigin,body:{username:draft.username,password:adminPassword}})).cookie,null);
  assert.equal((await register('early-user',password(),409,httpsOrigin)).value.error,
    'registration_unavailable');
  await claim({username:draft.username,password:adminPassword},400);
  await denied(draft);
  assert.equal((await pool.query('SELECT 1 FROM udon_account')).rowCount,0);

  activate(grant,31,1);
  activate(grant,-1,1);
  checkPrivateOutput(maintenance(['bootstrap:activate'],`${activation(grant,15)}\n\n`,1),grant);
  checkPrivateOutput(maintenance(['bootstrap:activate'],`{"sha256":"${grant.sha256}"`,1),grant);
  await setupAvailable(false);
  activate(grant);
  await setupAvailable(true);
  assert.equal((await pool.query('SELECT code_hash=$1 AS matches FROM udon_bootstrap',[grant.sha256])).rows[0].matches,true);
  for (let i=0;i<2;i++) checkPrivateOutput(maintenance(['bootstrap:revoke']),grant);
  await setupAvailable(false);
  await denied(draft);

  activate(grant);
  assert.equal((await claim(draft,403,origin)).value.error,'origin_required');
  await denied({...draft,code:wrong.code});
  assert.equal((await claim({...draft,password:'Password!1'},400)).value.error,'weak_password');
  assert.equal((await register('early-user',password(),409,httpsOrigin)).value.error,
    'registration_unavailable');
  const [expired] = await raceClaims([draft],db=>db.query('UPDATE udon_bootstrap SET expires_at=clock_timestamp()'));
  assert.equal(expired.status,403);
  assert.equal(expired.value.error,'setup_unavailable');
  await setupAvailable(false);
  await denied(draft);
  assert.equal((await pool.query('SELECT 1 FROM udon_account')).rowCount,0);

  activate(grant);
  const results = await raceClaims([draft,{...draft,username:'second-admin'}]);
  assert.deepEqual(results.map(result=>result.status).sort(),[201,403]);
  const winner = results.find(result=>result.status===201), loser = results.find(result=>result.status===403);
  assert.equal(winner.value.role,'admin');
  assert.match(winner.cookie,/^__Host-udon_session=[^;]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200; Secure$/);
  assert.equal(loser.value.error,'setup_unavailable');
  assert.equal(loser.cookie,null);
  assert.deepEqual((await pool.query('SELECT username,role,status FROM udon_account')).rows,
    [{username:winner.value.username,role:'admin',status:'approved'}]);
  const session = {...winner.value,cookie:winner.cookie.split(';',1)[0]};
  assert.deepEqual((await api('session',200,{session})).value,winner.value);
  assert.equal((await pool.query('SELECT 1 FROM udon_bootstrap')).rowCount,0);
  await setupAvailable(false);
  await denied(draft);
  activate(wrong,15,1);
  assert.equal((await register('new-member',password(),201,httpsOrigin)).value.status,'pending');
  await stopWeb();await startWeb({UDON_ORIGIN:httpsOrigin,UDON_ALLOW_HTTP_LOOPBACK:'0'});
  for (let i=0;i<30;i++) await denied(draft);
  assert.equal((await claim(draft,429)).value.error,'rate_limited');
});

hostedTest('Migrated nonempty account tables need trusted administrator recovery', async ({
  pool,startWeb,maintenance,activate,api,setupAvailable,login
}) => {
  await pool.query(await readFile(new URL('../server/migrations/001-accounts.sql',import.meta.url),'utf8'));
  await pool.query(`CREATE TABLE udon_migration (name text PRIMARY KEY);
    INSERT INTO udon_migration VALUES ('001-accounts.sql')`);
  const id = randomUUID(), username = 'legacy-member', legacyHash = await hashPassword(password());
  await pool.query('INSERT INTO udon_account (id,username,password_hash) VALUES ($1,$2,$3)',[id,username,legacyHash]);
  maintenance(['migrate']);
  await startWeb();
  const grant = setupGrant(), adminPassword = password();
  for (const status of ['pending','rejected']) {
    if (status === 'rejected') await pool.query("UPDATE udon_account SET status='rejected' WHERE id=$1",[id]);
    activate(grant,15,1);
    await pool.query(`INSERT INTO udon_bootstrap (code_hash,expires_at) VALUES ($1,clock_timestamp()+interval '15 minutes')
      ON CONFLICT (singleton) DO UPDATE SET expires_at=EXCLUDED.expires_at`,[grant.sha256]);
    await setupAvailable(false);
    for (const candidate of [username,'new-web-admin']) {
      const denied = await api('bootstrap',403,{method:'POST',body:{username:candidate,password:adminPassword,code:grant.code}});
      assert.equal(denied.value.error,'setup_unavailable');
      assert.equal(denied.cookie,null);
    }
    assert.deepEqual((await pool.query('SELECT id,username,role,status,password_hash=$1 AS same_hash FROM udon_account',[legacyHash])).rows,
      [{id,username,role:'member',status,same_hash:true}]);
  }
  maintenance(['create-admin',username],`${adminPassword}\n${adminPassword}\n`,1);
  maintenance(['create-admin','legacy-maintainer'],`${adminPassword}\n${adminPassword}\n`);
  assert.equal((await login('legacy-maintainer',adminPassword)).role,'admin');
  assert.deepEqual((await pool.query('SELECT username,role,status FROM udon_account WHERE id=$1',[id])).rows,
    [{username,role:'member',status:'rejected'}]);
  assert.equal((await pool.query('SELECT 1 FROM udon_bootstrap')).rowCount,0);
});

hostedTest('Hosted accounts against PostgreSQL', async ({
  origin,pool,startWeb,stopWeb,maintenance,api,register,signIn,login,decide,read,write
}) => {
    maintenance(['migrate']);maintenance(['migrate']);
    const adminPassword = password(), firstPassword = `q6$${randomBytes(3).toString('hex').slice(0,5)}`, secondPassword = `${password()}${'z'.repeat(65)}`;
    await startWeb();
    const index = await fetch(origin);
    const html = await index.text();
    assert.match(html,/name="udon-mode" content="hosted"/);
    assert.match(html,/<title[^>]*>Story<\/title>/);
    assert.equal(index.headers.get('cache-control'),'no-store');
    for (const path of ['session','workspace','admin/pending']) await api(path,401);
    await write(undefined,0,emptyWorkspace(),401);
    assert.equal((await register('ab',firstPassword,400)).value.error,'invalid_username');
    for (const invalid of ['a9!qwer','abcdefgh','abcde123','abcd!!!?','12345!!!'])
      assert.equal((await register('invalid-name',invalid,400)).value.error,'invalid_password');
    assert.equal((await register('blocked-name','Password!1',400)).value.error,'weak_password');
    maintenance(['create-admin','another-admin'],`${password()}\n${password()}\n`,1);
    maintenance(['create-admin','Maintainer'],`${adminPassword}\n${adminPassword}\n`);
    maintenance(['create-admin','another-admin'],`${adminPassword}\n${adminPassword}\n`,1);
    assert.equal((await register('  AxA  ',firstPassword)).value.status,'pending');
    assert.equal((await register('aXa',password(),409)).value.error,'username_taken');
    await register('workspace-b',secondPassword);
    const rejectedPassword = password();
    await register('declined-user',rejectedPassword);
    const pending = await signIn('AXA',firstPassword,403);
    assert.equal(pending.value.error,'pending');assert.equal(pending.cookie,null);
    const admin = await login('MAINTAINER',adminPassword);
    assert.equal(admin.role,'admin');
    const accounts = (await api('admin/pending',200,{session:admin})).value.pending;
    assert.deepEqual(accounts.map(row=>row.username),['axa','workspace-b','declined-user']);
    assert.ok(accounts.every(row=>Object.keys(row).sort().join(',')==='id,username'));
    for (const {id,username} of accounts) await decide(admin,id,username==='declined-user'?'rejected':'approved');
    await decide(admin,accounts[2].id,'approved',409);
    const rejected = await signIn('declined-user',rejectedPassword,403);
    assert.equal(rejected.value.error,'rejected');assert.equal(rejected.cookie,null);

    const a=await login('AXA',firstPassword), b=await login('workspace-b',secondPassword);
    assert.equal(a.username,'axa');assert.equal(a.role,'member');
    await api('admin/pending',403,{session:a});
    await decide(a,accounts[2].id,'approved',403);
    assert.deepEqual(await read(a),{revision:0,workspace:emptyWorkspace()});
    const first = addCustomer(emptyWorkspace(),'Synthetic Shared Name','synthetic-a');
    const second = addCustomer(emptyWorkspace(),'Synthetic Shared Name','synthetic-b');
    for (const [workspace,title] of [[first,'Workspace A'],[second,'Workspace B']]) {
      const base = {date:'2026-03-17',time:'',type:'event',folderId:'docs',wikiOrder:0};
      Object.assign(workspace.customers[0],{
        wikiPages:[{id:'page',parentId:null,title,markdown:`# ${title}`,
          createdAt:'2026-03-17T00:00:00.000Z',updatedAt:'2026-03-17T00:00:00.000Z'}],
        eventFolders:[{id:'docs',name:'Release notes'}],
        events:[{...base,id:'parent',title,body:[]},{...base,id:'child',title:`${title} page`,body:[],wikiParentId:'parent'}],
        architectureDiagrams:[{id:'topology',title,nodes:[{id:'worker',type:'service',title,x:16,y:24,eventId:'child'}],edges:[]}]
      });
    }
    // Legacy EVENT records sent by any path are stored as tagged Wiki pages, never as events or folders.
    const converted = workspace => validateWorkspace(structuredClone(workspace));
    assert.equal((await write(a,0,first)).value.revision,1);
    assert.deepEqual(await read(b),{revision:0,workspace:emptyWorkspace()});
    assert.equal((await write(b,0,second)).value.revision,1);
    const storedFirst = converted(first);
    assert.deepEqual(storedFirst.customers[0].wikiPages.map(({id,tag,parentId})=>[id,tag??null,parentId]),
      [['page',null,null],['parent','event',null],['child','event',null]]);
    assert.ok(!('events' in storedFirst.customers[0]) && !('eventFolders' in storedFirst.customers[0]));
    assert.equal(storedFirst.customers[0].architectureDiagrams[0].nodes[0].eventId,'child');
    await api(`workspace/${b.id}`,404,{session:a});
    await api('workspace',401,{session:b,proof:a.proof});
    await api('workspace',400,{method:'PUT',session:a,body:{revision:1,workspace:first,accountId:b.id}});
    await api('workspace',403,{method:'PUT',session:a,body:{revision:1,workspace:first},from:'https://example.invalid'});
    assert.equal((await write(a,1,{...first,customers:[]},422)).value.error,'invalid_workspace');
    const invalidEvent = structuredClone(first), invalidWiki = structuredClone(first);
    invalidEvent.customers[0].events[0].type = 'unknown';
    invalidWiki.customers[0].wikiPages[0].parentId = 'page';
    for (const invalid of [invalidEvent,invalidWiki]) {
      assert.equal((await write(a,1,invalid,422)).value.error,'invalid_workspace');
      assert.deepEqual(await read(a),{revision:1,workspace:storedFirst},'rejected records must not change any module or revision');
    }
    assert.deepEqual(await read(admin),{revision:0,workspace:emptyWorkspace()});
    assert.deepEqual(await read(b),{revision:1,workspace:converted(second)});
    const secondDevice = await login('axa',firstPassword);
    const current = await read(secondDevice), {revision} = current;
    const legacy = structuredClone(current);
    legacy.workspace.customers[0].name='Legacy writer name change';
    delete legacy.workspace.customers[0].wikiPages;
    const directSnapshot=async()=>(await pool.query('SELECT revision,snapshot FROM udon_workspace WHERE account_id=$1',[a.id])).rows[0];
    const acknowledged=await directSnapshot();
    assert.deepEqual(acknowledged,{revision,snapshot:storedFirst});
    for (const writer of [{},{'X-Udon-Workspace-Writer':'unknown'},{'X-Udon-Workspace-Writer':'wiki-v1'},{'X-Udon-Workspace-Writer':'wiki-v2'},{'X-Udon-Workspace-Writer':'wiki-v3'},{'X-Udon-Workspace-Writer':'arch-v3'}]) {
      const {value}=await api('workspace',409,{method:'PUT',session:secondDevice,body:legacy,writer});
      assert.equal(value.error,'workspace_conflict','a legacy writer with the current revision cannot erase the Wiki');
    }
    assert.deepEqual(await directSnapshot(),acknowledged);
    assert.deepEqual(await read(secondDevice),current,'GET without the marker is unchanged and leaves the revision intact');
    assert.equal((await api('workspace',401,{method:'PUT',body:legacy,writer:{}})).value.error,'unauthenticated');
    assert.equal((await api('workspace',401,{method:'PUT',session:b,proof:a.proof,body:legacy,writer:{}})).value.error,'session_changed');
    assert.equal((await api('workspace',403,{method:'PUT',session:a,body:legacy,from:'https://example.invalid',writer:{}})).value.error,'origin_required');
    assert.equal((await api('workspace',422,{method:'PUT',session:a,body:{revision,workspace:invalidWiki},writer:{}})).value.error,'invalid_workspace');
    const changes = ['Synthetic edit one','Synthetic edit two'].map(name=>({...first,customers:[{...first.customers[0],name}]}));
    const saves = await Promise.all([a,secondDevice].map((session,i)=>fetch(`${origin}/api/workspace`,{method:'PUT',
      headers:{Origin:origin,Cookie:session.cookie,'X-Udon-Session':session.proof,'Content-Type':'application/json',...workspaceWriter},
      body:JSON.stringify({revision,workspace:changes[i]}),signal:AbortSignal.timeout(12000)})));
    assert.deepEqual(saves.map(res=>res.status).sort(),[200,409]);
    const saved = {revision:2,workspace:converted(changes[saves.findIndex(res=>res.ok)])};
    assert.deepEqual(await read(a),saved);
    await stopWeb();await startWeb();
    assert.deepEqual(await read(secondDevice),saved);
    assert.deepEqual(await read(b),{revision:1,workspace:converted(second)});

    const blocker = await pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('LOCK TABLE udon_workspace IN ACCESS EXCLUSIVE MODE');
      assert.equal((await write(a,2,first,503)).value.error,'service_unavailable');
    } finally { await blocker.query('ROLLBACK');blocker.release(); }
    assert.deepEqual(await read(a),saved,'a failed database write must leave the acknowledged snapshot intact');

    const cleared=structuredClone(saved.workspace);
    cleared.customers[0].wikiPages=[];
    assert.equal((await write(a,2,cleared)).value.revision,3);
    assert.deepEqual(await read(a),{revision:3,workspace:cleared},'an explicit Wiki clear through the current writer still succeeds');
    assert.deepEqual(await read(b),{revision:1,workspace:converted(second)},'clearing Wiki cannot touch another account');
    assert.equal((await write(b,1,emptyWorkspace())).value.revision,2);
    assert.deepEqual(await read(b),{revision:2,workspace:emptyWorkspace()},'deleting the last customer with Wiki is still supported');

    await pool.query("UPDATE udon_session SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[tokenHash(a.cookie)]);
    await api('workspace',401,{session:a});await write(a,3,first,401);
    await pool.query("UPDATE udon_account SET status='rejected' WHERE id=$1",[b.id]);
    await api('workspace',401,{session:b});await write(b,2,second,401);
    assert.match((await api('logout',204,{method:'POST',session:secondDevice})).cookie,/Max-Age=0/);
    assert.equal((await pool.query('SELECT 1 FROM udon_session WHERE token_hash=$1',[tokenHash(secondDevice.cookie)])).rowCount,0);
    await api('session',401,{session:secondDevice});

    const httpsOrigin='https://udon.example.invalid';
    await stopWeb();await startWeb({UDON_ORIGIN:httpsOrigin,UDON_ALLOW_HTTP_LOOPBACK:'0'});
    const secure = await api('login',200,{method:'POST',from:httpsOrigin,body:{username:'maintainer',password:adminPassword}});
    assert.match(secure.cookie,/^__Host-udon_session=[^;]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200; Secure$/);
    for (let i=0;i<=10;i++) {
      const {value}=await api('login',i<10?401:429,{method:'POST',from:httpsOrigin,body:{username:'rate-fixture',password:firstPassword}});
      assert.equal(value.error,i<10?'invalid_credentials':'rate_limited');
    }
});

hostedTest('User Management discloses only counts and can delete only a verified empty member', async ({
  pool,startWeb,maintenance,api,register,signIn,login,decide,read,write
})=>{
  maintenance(['migrate']);
  const adminPassword=password(), secret=password(), username='member-fixture';
  maintenance(['create-admin','fixture-admin'],`${adminPassword}\n${adminPassword}\n`);
  await startWeb();
  for(const body of [{username,password:secret},{username,password:secret,passwordConfirmation:password()}]){
    const response=await api('register',400,{method:'POST',body});
    assert.equal(response.value.error,body.passwordConfirmation?'password_mismatch':'invalid_request');
  }
  assert.equal((await pool.query('SELECT id FROM udon_account WHERE username=$1',[username])).rowCount,0);
  await register(username,secret);
  const admin=await login('fixture-admin',adminPassword);
  const users=async (session=admin,path='admin/users',expected=200)=>(await api(path,expected,{session})).value;
  const manage=(session,body,expected=200)=>api('admin/users',expected,{session,method:'POST',body});
  await api('admin/users',401);
  await api('admin/users',401,{session:admin,proof:null});
  const pending=(await users()).users;
  assert.deepEqual(pending.map(user=>user.status),['pending','approved']);
  assert.deepEqual(Object.keys(pending[0]).sort(),['archs','canDelete','canEditRemark','canManage','canPromote','canRevoke','createdAt',
    'customers','id','isOwner','notes','remark','role','sharedIn','status','tracks','username','wikis']);
  assert.deepEqual(pending.map(user=>user.canDelete),[true,false]);
  await decide(admin,pending[0].id);
  const member=await login(username,secret);
  await users(member,'admin/users',403);
  await manage(member,{id:member.id,action:'disable'},403);
  await api('admin/users',401,{method:'POST',session:admin,proof:null,body:{id:member.id,action:'disable'}});
  await api('admin/users',403,{method:'POST',session:admin,from:'https://example.invalid',body:{id:member.id,action:'disable'}});
  await manage(admin,{id:admin.id,action:'disable'},403);
  await manage(admin,{id:admin.id,action:'delete',username:admin.username},403);
  const node={id:'fixture-node',title:'Private Track name',type:'business',status:'进行中',x:0,y:0,owner:'',detail:'',collapsed:false,isProject:true};
  const fixture=addCustomer(addCustomer(emptyWorkspace(),'Private synthetic customer','active'),'Archived synthetic customer','archive');
  const stamp='2026-03-17T00:00:00.000Z';
  for(const customer of fixture.customers)Object.assign(customer,{
    graph:{...customer.graph,nodes:[node]},
    knowMeCards:['a','b'].map((id,index)=>({id,title:'Card',content:'',color:'#FFFFFF',x:0,y:index*200,width:180,height:120})),
    wikiPages:['p','q','r'].map(id=>({id,parentId:null,title:id,markdown:'',createdAt:stamp,updatedAt:stamp})),
    architectureDiagrams:[{id:'topology',title:'Topology',nodes:[],edges:[]}]
  });
  const workspace=setCustomerArchived(validateWorkspace(fixture),'archive',true);
  await write(member,0,workspace);
  const summary=(await users()).users.find(user=>user.id===member.id);
  assert.deepEqual([summary.customers,summary.tracks,summary.notes,summary.wikis,summary.archs,summary.canDelete],[1,1,2,3,1,false]);
  const deletion={id:member.id,action:'delete',username};
  assert.equal((await manage(admin,deletion,409)).value.error,'user_has_data');
  assert.deepEqual(await read(member),{revision:1,workspace});
  assert.doesNotMatch(JSON.stringify(await users()),/Private|Archived|snapshot|password/);
  await manage(admin,{id:member.id,action:'disable'});
  assert.equal((await api('session',403,{session:member})).value.error,'disabled');
  assert.equal((await api('workspace',403,{session:member})).value.error,'disabled');
  await write(member,1,workspace,403);
  assert.equal((await api('workspace',403,{method:'PUT',session:member,body:{revision:1,workspace},writer:{}})).value.error,'disabled');
  assert.equal((await signIn(username,secret,403)).value.error,'disabled');
  assert.equal((await signIn(username,password(),401)).value.error,'invalid_credentials');
  assert.equal((await users()).users.find(user=>user.id===member.id).status,'disabled');
  await manage(admin,{id:member.id,action:'enable'});
  await api('session',401,{session:member});
  const renewed=await login(username,secret);
  assert.deepEqual(await read(renewed),{revision:1,workspace});
  await manage(admin,{id:member.id,action:'delete'},400);
  await manage(admin,{id:member.id,action:'delete',username:admin.username},409);
  const archived=setCustomerArchived(workspace,'active',true);
  await write(renewed,1,archived);
  const archiveOnly=(await users()).users.find(user=>user.id===member.id);
  assert.deepEqual([archiveOnly.customers,archiveOnly.tracks,archiveOnly.canDelete],[0,0,false]);
  assert.equal((await manage(admin,deletion,409)).value.error,'user_has_data');
  assert.deepEqual(await read(renewed),{revision:2,workspace:archived});

  const deleteFixture=(id,username)=>({id,username,action:'delete'});
  const addFixture=async name=>{
    await register(name,secret);
    return (await users()).users.find(user=>user.username===name);
  };
  const absent=await addFixture('empty-no-row');
  assert.equal(absent.canDelete,true);
  assert.deepEqual((await manage(admin,deleteFixture(absent.id,absent.username))).value,{deleted:true});
  const savedEmpty=await addFixture('empty-with-row');
  await decide(admin,savedEmpty.id);
  const emptyViewer=await login(savedEmpty.username,secret);
  await write(emptyViewer,0,emptyWorkspace());
  assert.equal((await users()).users.find(user=>user.id===savedEmpty.id).canDelete,true);
  await manage(admin,deleteFixture(savedEmpty.id,savedEmpty.username));
  await api('session',401,{session:emptyViewer});
  assert.equal((await pool.query('SELECT 1 FROM udon_workspace WHERE account_id=$1',[savedEmpty.id])).rowCount,0);

  const corrupt=await addFixture('unknown-shape');
  const snapshotFor=async id=>(await pool.query('SELECT revision,snapshot FROM udon_workspace WHERE account_id=$1',[id])).rows[0];
  for(const snapshot of [{...emptyWorkspace(),version:3},{...emptyWorkspace(),customers:{}},{...emptyWorkspace(),unrecognized:[]}]) {
    await pool.query(`INSERT INTO udon_workspace (account_id,revision,snapshot) VALUES ($1,7,$2)
      ON CONFLICT (account_id) DO UPDATE SET snapshot=EXCLUDED.snapshot`,[corrupt.id,JSON.stringify(snapshot)]);
    const listed=(await users()).users.find(user=>user.id===corrupt.id);
    assert.deepEqual([listed.customers,listed.tracks,listed.canDelete],[0,0,false]);
    assert.equal((await manage(admin,deleteFixture(corrupt.id,corrupt.username),409)).value.error,'user_has_data');
    assert.deepEqual(await snapshotFor(corrupt.id),{revision:7,snapshot});
  }
  // TRACK counts active and paused tracks once per primary node, including a shared board on an unmarked
  // primary from older data; inactive legacy inline history is not a track.
  const trackFixture=addCustomer(emptyWorkspace(),'Track count fixture','active');
  const trackNode=(id,extra={})=>({id,title:id,type:'business',status:'进行中',x:0,y:0,owner:'',detail:'',collapsed:false,...extra});
  const board=(id,primaryNodeId)=>({id,primaryNodeId,status:'进行中',boardColumns:[],workPackages:[]});
  trackFixture.customers[0].graph={...trackFixture.customers[0].graph,
    nodes:[trackNode('active',{isProject:true}),trackNode('active-shared',{isProject:true}),trackNode('paused',{trackPaused:true}),
      trackNode('paused-shared',{trackPaused:true}),trackNode('board-only'),trackNode('legacy',{legacyTrackId:'old-inline'}),trackNode('plain')],
    tracks:[board('b1','active-shared'),board('b2','paused-shared'),board('b3','board-only'),'not-a-board']};
  await pool.query('UPDATE udon_workspace SET snapshot=$2::jsonb WHERE account_id=$1',[corrupt.id,JSON.stringify(trackFixture)]);
  assert.equal((await users()).users.find(user=>user.id===corrupt.id).tracks,5);

  // The read-only received count matches the accepted, visible entries of the recipient's own shared list.
  const sharer=await addFixture('shared-count-owner'),recipient=await addFixture('shared-count-recipient');
  await decide(admin,sharer.id);await decide(admin,recipient.id);
  let shared=emptyWorkspace();
  for(const id of ['accepted','pending','archived','no-modules','outgoing'])shared=addCustomer(shared,`Shared ${id}`,id);
  const saveShared=snapshot=>pool.query(`INSERT INTO udon_workspace (account_id,revision,snapshot) VALUES ($1,1,$2)
    ON CONFLICT (account_id) DO UPDATE SET snapshot=EXCLUDED.snapshot`,[sharer.id,JSON.stringify(snapshot)]);
  await saveShared(shared);
  const grant=async(customer,recipientId,status,modules)=>{
    const share=randomUUID();
    await pool.query('INSERT INTO udon_customer_share (id,owner_id,customer_id) VALUES ($1,$2,$3)',[share,sharer.id,customer]);
    await pool.query('INSERT INTO udon_share_grant (id,share_id,recipient_id,status,modules) VALUES ($1,$2,$3,$4,$5)',[randomUUID(),share,recipientId,status,modules]);
  };
  await grant('accepted',recipient.id,'accepted',3);
  await grant('pending',recipient.id,'pending',3);
  await grant('archived',recipient.id,'accepted',3);
  await grant('no-modules',recipient.id,'accepted',0);
  const sharedCounts=async()=>{const listed=(await users()).users;return [sharer.id,recipient.id].map(id=>listed.find(user=>user.id===id).sharedIn);};
  assert.deepEqual(await sharedCounts(),[0,2]);
  await saveShared(setCustomerArchived(shared,'archived',true));
  assert.deepEqual(await sharedCounts(),[0,1],'pending, archived and module-less grants are not counted; outgoing shares never count');
  assert.equal((await users()).users.find(user=>user.id===recipient.id).customers,0,'received workspaces are not owned counts');

  const race=await addFixture('race-fixture');
  await decide(admin,race.id);
  const racer=await login(race.username,secret);
  assert.equal(race.canDelete,true);
  async function waitForLock(query) {
    for(let i=0;i<80;i++){
      const {rows:[row]}=await pool.query(`SELECT EXISTS (
        SELECT FROM pg_stat_activity WHERE datname=current_database() AND query LIKE $1 AND cardinality(pg_blocking_pids(pid))>0
      ) AS blocked`,[query]);
      if(row.blocked)return;
      await sleep(25);
    }
    assert.fail(`Expected blocked query: ${query}`);
  }
  const blocker=await pool.connect();
  let writing,deleting,committed=false;
  try {
    await blocker.query('BEGIN');
    await blocker.query('LOCK TABLE udon_workspace IN ACCESS EXCLUSIVE MODE');
    writing=write(racer,0,workspace);void writing.catch(()=>{});
    await waitForLock('INSERT INTO udon_workspace%');
    deleting=manage(admin,deleteFixture(race.id,race.username),409);void deleting.catch(()=>{});
    await waitForLock('SELECT username,role,status,is_owner FROM udon_account WHERE id=%FOR UPDATE');
    await blocker.query('COMMIT');committed=true;
    assert.equal((await writing).value.revision,1);
    assert.equal((await deleting).value.error,'user_has_data');
    assert.deepEqual(await read(racer),{revision:1,workspace},'deletion must inspect the snapshot committed by an already-started write');
  }finally{
    try {if(!committed)await blocker.query('ROLLBACK');}
    finally {blocker.release();await Promise.allSettled([writing,deleting]);}
  }
  await pool.query(`INSERT INTO udon_account (id,username,password_hash)
    SELECT gen_random_uuid(),'fixture-'||lpad(n::text,2,'0'),$1 FROM generate_series(1,51) n`,[await hashPassword(password())]);
  const first=await users();
  assert.equal(first.users.length,50);
  assert(first.users.every(user=>user.status==='pending'));
  const second=await users(admin,`admin/users?after=${encodeURIComponent(first.next)}`);
  assert.deepEqual(second.users.map(user=>user.username),['fixture-51','unknown-shape','fixture-admin','member-fixture','race-fixture','shared-count-owner','shared-count-recipient']);
  assert.equal(second.next,null);
});

hostedTest('Active sessions renew in PostgreSQL up to the absolute limit; idle or unproven reads do not', async ({
  pool,startWeb,maintenance,api,login
})=>{
  maintenance(['migrate']);
  const adminPassword=password();
  maintenance(['create-admin','renewal-admin'],`${adminPassword}\n${adminPassword}\n`);
  await startWeb();
  const session=await login('renewal-admin',adminPassword), hash=tokenHash(session.cookie);
  const active={'X-Udon-Active':'1'};
  const stored=async ()=>(await pool.query('SELECT expires_at,created_at,now() AS now FROM udon_session WHERE token_hash=$1',[hash])).rows[0];
  const nearExpiry=(created,expires='1 hour')=>pool.query(`UPDATE udon_session SET expires_at=now()+$3::interval,
    created_at=now()-$2::interval WHERE token_hash=$1`,[hash,created,expires]);
  const maxAge=cookie=>Number(cookie.match(/; Max-Age=(\d+)/)[1]);

  await nearExpiry('1 hour');
  const renewed=await api('session',200,{session,writer:active});
  assert.match(renewed.cookie,/^udon_loopback_session=[^;]+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200$/);
  assert.equal(renewed.cookie.split(';',1)[0],session.cookie,'renewal keeps the same token');
  let row=await stored();
  assert(Math.abs(row.expires_at-row.now-43200*1000)<5000,'stored expiry moves to about now()+12h');
  assert(Math.abs(row.expires_at-(Date.now()+maxAge(renewed.cookie)*1000))<5000,'cookie Max-Age matches the stored expiry');

  await nearExpiry('7 days -1 hour','30 minutes');
  row=await stored();
  const capped=await api('session',200,{session,writer:active});
  assert(Math.abs(maxAge(capped.cookie)-3600)<=5,'renewal stops at seven days after sign-in');
  const after=await stored();
  const limit=row.created_at.getTime()+7*24*60*60*1000;
  assert(after.expires_at.getTime()<=limit&&limit-after.expires_at.getTime()<1000,'stored expiry equals created_at+7d (to the second)');
  assert(after.expires_at>row.expires_at);

  await nearExpiry('1 hour');
  const before=(await stored()).expires_at.getTime();
  for (const options of [{session},{session,writer:active,proof:'0'.repeat(64)}]) {
    const result=await api('session',200,options);
    assert.equal(result.cookie,null,'idle or unproven reads never set a cookie');
    assert.equal((await stored()).expires_at.getTime(),before,'idle or unproven reads keep the stored expiry');
  }
});

hostedTest('User Management roles: only the owner grants admin, admins manage members only', async ({
  pool,startWeb,stopWeb,maintenance,api,register,login,decide,write
})=>{
  maintenance(['migrate']);
  const secret=password();
  maintenance(['create-admin','fixture-owner'],`${secret}\n${secret}\n`);
  await startWeb();
  const owner=await login('fixture-owner',secret);
  const list=async (session,query='',expected=200)=>(await api(`admin/users${query}`,expected,{session})).value;
  const manage=async (session,body,expected=200)=>(await api('admin/users',expected,{session,method:'POST',body})).value;
  const find=async (name,session=owner)=>(await list(session,`?q=${encodeURIComponent(name)}`)).users.find(user=>user.username===name);
  for(const name of ['fixture-deputy','fixture-member','fixture-waiting'])await register(name,secret);
  for(const name of ['fixture-deputy','fixture-member'])await decide(owner,(await find(name)).id);
  const deputyRow=await find('fixture-deputy'), memberRow=await find('fixture-member'), waiting=await find('fixture-waiting'),
    ownerRow=await find('fixture-owner');
  assert.deepEqual([ownerRow.isOwner,ownerRow.role,ownerRow.canEditRemark,ownerRow.canRevoke,ownerRow.canDelete],[true,'admin',true,false,false]);
  assert.deepEqual([memberRow.canPromote,waiting.canPromote,memberRow.canManage],[true,false,true]);
  const overview=await list(owner);
  assert.deepEqual([overview.pendingCount,overview.viewerIsOwner,overview.users[0].username],[1,true,'fixture-waiting']);

  assert.equal((await manage(owner,{id:waiting.id,action:'promote'},409)).error,'user_changed');
  assert.deepEqual(await manage(owner,{id:deputyRow.id,action:'promote'}),{role:'admin'});
  assert.equal((await manage(owner,{id:deputyRow.id,action:'promote'},409)).error,'user_changed');
  const deputy=await login('fixture-deputy',secret);
  const deputyView=await list(deputy);
  assert.equal(deputyView.viewerIsOwner,false);
  assert(deputyView.users.every(user=>!user.canPromote&&!user.canRevoke));
  assert.deepEqual(deputyView.users.filter(user=>user.canEditRemark).map(user=>user.username).sort(),['fixture-member','fixture-waiting']);
  for(const action of ['promote','revoke'])
    assert.equal((await manage(deputy,{id:memberRow.id,action},403)).error,'forbidden');
  for(const target of [ownerRow,deputyRow]) {
    for(const body of [{action:'disable'},{action:'enable'},{action:'revoke'},{action:'delete',username:target.username},{action:'remark',remark:'x'}])
      assert.equal((await manage(deputy,{id:target.id,...body},403)).error,'forbidden');
  }
  for(const body of [{action:'disable'},{action:'revoke'},{action:'delete',username:'fixture-owner'}])
    assert.equal((await manage(owner,{id:ownerRow.id,...body},403)).error,'forbidden');
  assert.deepEqual(await manage(owner,{id:ownerRow.id,action:'remark',remark:'  Nate  '}),{remark:'Nate'});
  assert.deepEqual(await manage(owner,{id:deputyRow.id,action:'remark',remark:'Deputy'}),{remark:'Deputy'});
  assert.deepEqual(await manage(deputy,{id:waiting.id,action:'remark',remark:'Pending 50%_off \\ test'}),{remark:'Pending 50%_off \\ test'});
  assert.deepEqual(await manage(deputy,{id:memberRow.id,action:'remark',remark:'Finance team'}),{remark:'Finance team'});
  for(const remark of ['x'.repeat(65),'a\u0007b','a\u2028b','a\u2029b',42])
    assert.equal((await manage(deputy,{id:memberRow.id,action:'remark',remark},400)).error,'invalid_remark');
  assert.deepEqual(await manage(deputy,{id:memberRow.id,action:'remark',remark:'é'.repeat(64)}),{remark:'é'.repeat(64)});
  assert.deepEqual(await manage(deputy,{id:memberRow.id,action:'remark',remark:'   '}),{remark:null});
  assert.equal((await pool.query('SELECT remark FROM udon_account WHERE id=$1',[memberRow.id])).rows[0].remark,null);
  await manage(deputy,{id:memberRow.id,action:'remark',remark:'Finance team'});
  await manage(deputy,{id:memberRow.id,action:'remark'},400);
  await manage(deputy,{id:memberRow.id,action:'disable',remark:'x'},400);

  const names=async (query,session=deputy)=>(await list(session,query)).users.map(user=>user.username);
  assert.deepEqual(await names('?q=FINANCE'),['fixture-member']);
  assert.deepEqual(await names('?q=deputy'),['fixture-deputy']);
  assert.deepEqual(await names(`?q=${encodeURIComponent('50%_')}`),['fixture-waiting']);
  assert.deepEqual(await names(`?q=${encodeURIComponent('%')}`),['fixture-waiting']);
  assert.deepEqual(await names(`?q=${encodeURIComponent('_')}`),['fixture-waiting']);
  assert.deepEqual(await names(`?q=${encodeURIComponent('\\')}`),['fixture-waiting']);
  assert.deepEqual(await names('?filter=pending'),['fixture-waiting']);
  assert.deepEqual(await names('?filter=admin'),['fixture-deputy','fixture-owner']);
  await manage(deputy,{id:memberRow.id,action:'disable'});
  assert.deepEqual(await names('?filter=disabled&q=fin'),['fixture-member']);
  assert.deepEqual(await names('?filter=disabled&q=nobody'),[]);
  for(const query of ['?filter=bogus','?filter=all&filter=pending','?q=a&q=b','?page=1','?after=bad',`?q=${'x'.repeat(65)}`,'?q=%07'])
    assert.equal((await list(deputy,query,400)).error,'invalid_request');
  await manage(owner,{id:memberRow.id,action:'promote'},409);
  await manage(deputy,{id:memberRow.id,action:'enable'});

  assert.deepEqual(await manage(owner,{id:deputyRow.id,action:'revoke'}),{role:'member'});
  assert.equal((await manage(owner,{id:deputyRow.id,action:'revoke'},409)).error,'user_changed');
  assert.equal((await api('admin/users',403,{session:deputy})).value.error,'forbidden');
  assert.equal((await api('session',200,{session:deputy})).value.role,'member');
  assert.deepEqual(await manage(owner,{id:deputyRow.id,action:'disable'}),{status:'disabled'});
  await manage(owner,{id:deputyRow.id,action:'enable'});
  await pool.query("UPDATE udon_account SET status='disabled' WHERE id=$1",[deputyRow.id]);
  await assert.rejects(pool.query("UPDATE udon_account SET role='admin',is_owner=true WHERE id=$1",[deputyRow.id]),/udon_account_owner_check|udon_single_owner/);
  await pool.query("UPDATE udon_account SET status='approved',role='admin' WHERE id=$1",[deputyRow.id]);
  await assert.rejects(pool.query('UPDATE udon_account SET is_owner=true WHERE id=$1',[deputyRow.id]),/udon_single_owner/);
  await assert.rejects(pool.query("UPDATE udon_account SET remark=' padded' WHERE id=$1",[deputyRow.id]),/udon_account_remark_check/);

  // Rolled-back code can bootstrap without setting is_owner; the earliest approved admin becomes owner on next use.
  await pool.query('UPDATE udon_account SET is_owner=false');
  const deputyAgain=await login('fixture-deputy',secret);
  assert.equal((await list(deputyAgain)).viewerIsOwner,false);
  assert.equal((await pool.query('SELECT username FROM udon_account WHERE is_owner')).rows[0].username,'fixture-owner');
  await stopWeb();
});

async function sharingAccounts({pool,maintenance,startWeb,login,write}) {
  const secret = password(), ownerName = 'fixture-share-owner', firstName = 'fixture-share-story',
    secondName = 'fixture-share-track', adminName = 'fixture-share-admin';
  maintenance(['migrate']);
  maintenance(['create-admin',adminName],`${secret}\n${secret}\n`);
  const hash = await hashPassword(secret);
  await pool.query(`INSERT INTO udon_account (id,username,password_hash,status)
    SELECT gen_random_uuid(),name,$1,'approved' FROM unnest($2::text[]) AS test(name)`,[hash,[ownerName,firstName,secondName]]);
  await pool.query('INSERT INTO udon_account (id,username,password_hash) VALUES ($1,$2,$3)',[randomUUID(),'fixture-share-pending',hash]);
  await startWeb();
  const owner = await login(ownerName,secret);
  await write(owner,0,sharingWorkspace());
  return {secret,ownerName,firstName,secondName,adminName,owner};
}

if (process.env.UDON_TEST_SHARING_BROWSER==='1') hostedTest('Hosted workspace sharing in a real browser',async ctx=>{
  const {origin,api} = ctx, settings = await sharingAccounts(ctx);
  const {verifyHostedBrowser} = await import('./browser-accounts.js');
  await verifyHostedBrowser({origin,password,sharing:{...settings,async changeSecond(action) {
    const manage = async body => (await api('shares/owner',200,{method:'POST',session:settings.owner,
      body:{...body,customerId:fixtureCustomerId}})).value;
    const {grants} = await manage({action:'list'});
    const {id,version} = grants.find(grant=>grant.username===settings.secondName);
    await manage(action==='scope'?{action,id,version,modules:['wiki']}:
      action==='all'?{action:'scope',id,version,modules:['story','track','note','wiki','architecture']}:{action:'remove',id,version});
  }}});
});

hostedTest('Hosted workspace sharing isolates live module data, grants, and workspace lifetimes', async ctx=>{
  const {api,pool,login,read,write} = ctx;
  const {secret,owner,firstName,secondName,adminName} = await sharingAccounts(ctx);
  const first = await login(firstName,secret), second = await login(secondName,secret), admin = await login(adminName,secret);
  const identicalIdentity = addCustomer(emptyWorkspace(),sharedName,fixtureCustomerId);
  identicalIdentity.customers[0].graph={version:1,nodes:[{id:'private-first-node',title:'Recipient private sentinel',type:'customer',
    status:'未开始',owner:'',detail:'',x:0,y:0,collapsed:false}],edges:[]};
  await write(first,0,identicalIdentity);
  const manage = (session,action,args={},expected=200) => api('shares/owner',expected,{session,method:'POST',
    body:{customerId:fixtureCustomerId,action,...args}});
  const index = async session => (await api('shares',200,{session})).value;
  const invite = (username,modules,revision=1,expected=200) => manage(owner,'invite',{username,modules,revision},expected);
  const act = (session,{shareId,id,version},action,expected=204) => api(`shares/${shareId}`,expected,{
    session,method:'POST',body:{action,id,version}});
  const view = (session,shareId,expected=200,etag) => api(`shares/${shareId}`,expected,{session,writer:etag?{'If-None-Match':etag}:{}});
  const save = (revision,workspace,operation='edit',expected=200) => api('workspace',expected,{session:owner,method:'PUT',
    body:{revision,workspace},writer:{...workspaceWriter,...(operation&&{'X-Udon-Workspace-Operation':operation})}});
  const adminAction = (id,action,username,expected=200) => api('admin/users',expected,{session:admin,method:'POST',
    body:{id,action,...(username&&{username})}});
  const readGrant = async session => (await index(session)).received[0];
  const assertAbsent = (value,texts) => { for (const text of texts) assert(!JSON.stringify(value).includes(text),`exposed ${text}`); };

  await api('shares',401);
  await api('shares',401,{session:owner,proof:undefined,writer:{'X-Udon-Session':'0'.repeat(64)}});
  await api('shares?username=fixture-share',400,{session:owner});
  assert.equal((await manage(admin,'list',{},404)).value.error,'share_missing');
  assert.deepEqual((await manage(first,'list')).value.grants,[]);
  assert.equal((await invite('fixture-share', ['story'],1,404)).value.error,'share_recipient');
  assert.equal((await invite('fixture-share-pending',['story'],1,404)).value.error,'share_recipient');
  assert.equal((await invite(firstName,['story','nope'],1,400)).value.error,'share_modules');
  assert.equal((await invite(firstName,['story','story'],1,400)).value.error,'share_modules');
  assert.equal((await invite(firstName,['story','event'],1,400)).value.error,'share_modules','EVENT is no longer a share module');
  await Promise.all([invite(firstName,['story','architecture']),invite(secondName,['track','wiki'])]);
  assert.equal((await invite(firstName,['note'],1,409)).value.error,'share_duplicate');
  const ownedPending = (await index(owner)).owned;
  assert.deepEqual(ownedPending.map(({customerId,name,archived,accepted})=>({customerId,name,archived,accepted})),
    [{customerId:fixtureCustomerId,name:sharedName,archived:false,accepted:false}]);
  assert.deepEqual(ownedPending[0].grants.map(({username,status,modules})=>({username,status,modules})),
    [{username:firstName,status:'pending',modules:['story','architecture']},{username:secondName,status:'pending',modules:['track','wiki']}]);
  // A pending invitation can be rescoped; sharing nothing hides it from the recipient until a module returns.
  const hiddenInvite = await readGrant(second);
  const pendingScope = ownedPending[0].grants.find(grant=>grant.username===secondName);
  const emptied = (await manage(owner,'scope',{id:pendingScope.id,version:pendingScope.version,modules:[]})).value
    .grants.find(grant=>grant.id===pendingScope.id);
  assert.deepEqual(emptied.modules,[]);
  assert.equal((await index(second)).received.length,0);
  await act(second,{...hiddenInvite,version:emptied.version},'accept',404);
  await act(second,{...hiddenInvite,version:emptied.version},'decline',404);
  await manage(owner,'scope',{id:emptied.id,version:emptied.version,modules:['track','wiki']});
  const [pendingFirst,pendingSecond] = await Promise.all([readGrant(first),readGrant(second)]);
  const {shareId} = pendingFirst;
  assert.equal(pendingSecond.shareId,shareId);
  assert.notEqual(shareId,fixtureCustomerId);
  assert.notEqual(pendingFirst.id,pendingSecond.id);
  assert.deepEqual((await index(owner)).owned.map(({customerId,name,archived,accepted})=>({customerId,name,archived,accepted})),
    [{customerId:fixtureCustomerId,name:sharedName,archived:false,accepted:false}]);
  assertAbsent(pendingSecond,[fixtureCustomerId,shareText.inline,shareText.story]);
  await Promise.all([view(first,shareId,404),view(second,shareId,404),view(admin,shareId,404),view(owner,shareId,404)]);
  await act(first,pendingSecond,'accept',404);
  const before = await read(owner);
  const replacement = structuredClone(before.workspace);replacement.customers[0].name='A replacement with the same ID';
  assert.equal((await save(1,replacement,'restore',409)).value.error,'share_protected');
  assert.equal((await save(1,replacement,null,409)).value.error,'share_writer_required');
  assert.equal((await save(1,replacement,'import',409)).value.error,'share_protected');
  assert.equal((await save(1,removeCustomer(before.workspace,fixtureCustomerId),'edit',409)).value.error,'share_protected');
  assert.deepEqual(await read(owner),before);
  await Promise.all([act(first,pendingFirst,'accept'),act(second,pendingSecond,'accept')]);
  const [firstGrant,secondGrant] = await Promise.all([readGrant(first),readGrant(second)]);
  const [storyBoard,trackBoard] = await Promise.all([view(first,shareId),view(second,shareId)]);
  assert.equal(storyBoard.headers.get('cache-control'),'no-store');
  assert.deepEqual(Object.keys(storyBoard.value.content),['story','architecture']);
  assert.deepEqual(Object.keys(trackBoard.value.content),['track','wiki']);
  // Without WIKI the ARCH node keeps no link to the converted Event page.
  assert(storyBoard.value.content.architecture[0].shapes.every(shape=>!('link' in shape)&&!('links' in shape)));
  // WIKI shows every page, including the tagged page converted from the old Event.
  for (const text of [shareText.inline,shareText.independent,shareText.wiki,shareText.event]) assert(JSON.stringify(trackBoard.value).includes(text));
  assert.deepEqual(trackBoard.value.content.wiki.filter(page=>page.tag).map(({tag,date,time})=>({tag,date,time})),
    [{tag:'event',date:'2026-01-02',time:'10:00'}]);
  assertAbsent(storyBoard.value,[fixtureCustomerId,shareText.inline,shareText.independent,shareText.note,'workPackages','boardColumns',shareText.eventCard,
    shareText.eventPerson,'Recipient private sentinel']);
  assertAbsent(trackBoard.value,[fixtureCustomerId,shareText.story,shareText.owner,shareText.person,shareText.note,shareText.eventPerson,shareText.wikiPerson,
    shareText.wikiCard,'Hidden definition title','primaryNodeId',...Object.values(sourceIds),'Recipient private sentinel']);
  await view(admin,shareId,404,trackBoard.headers.get('etag'));
  await view(second,shareId,304,trackBoard.headers.get('etag'));
  assert.equal((await read(second)).workspace.customers.length,0);
  assert.equal((await read(first)).workspace.customers[0].graph.nodes[0].title,'Recipient private sentinel');
  assert.deepEqual(await read(owner),before,'sharing actions do not write either personal workspace');
  assert.equal((await adminAction(owner.id,'delete',owner.username,409)).value.error,'user_has_data');

  const update = structuredClone(before.workspace);
  update.customers[0].graph.nodes[0].detail = 'Owner live acknowledged body';
  assert.equal((await save(1,update)).value.revision,2);
  assert(JSON.stringify((await view(first,shareId)).value).includes('Owner live acknowledged body'));
  await view(second,shareId,304,trackBoard.headers.get('etag')); // a hidden Story edit is not exposed even via the validator tag
  await save(2,addCustomer(update,'Unrelated import','unrelated-customer'),'import');
  const withImport=(await read(owner)).workspace;
  const archived = setCustomerArchived(withImport,fixtureCustomerId,true);
  await save(3,archived);
  assert.equal((await index(first)).received.length,0);
  await view(second,shareId,404);
  const suspended = (await manage(owner,'list')).value;
  assert.equal(suspended.archived,true);
  assert.equal(suspended.grants.length,2);
  await invite(firstName,['story'],4,409);
  const suspendedGrant = suspended.grants[0];
  assert.equal((await manage(owner,'scope',{id:suspendedGrant.id,version:suspendedGrant.version,modules:['wiki']},409)).value.error,'share_archived');
  await save(4,setCustomerArchived(archived,fixtureCustomerId,false));
  await view(first,shareId);
  await view(second,shareId);

  await manage(owner,'scope',{id:firstGrant.id,version:firstGrant.version,modules:['note']});
  assert.deepEqual(Object.keys((await view(first,shareId)).value.content),['note']);
  await view(second,shareId,304,trackBoard.headers.get('etag'));
  await act(first,firstGrant,'leave',409);
  const noted = await readGrant(first);
  // An accepted grant sharing nothing disappears for the recipient and returns when a module is selected again.
  const {value:{grants:emptiedGrants}} = await manage(owner,'scope',{id:noted.id,version:noted.version,modules:[]});
  const emptiedFirst = emptiedGrants.find(grant=>grant.id===noted.id);
  assert.equal(emptiedFirst.status,'accepted');
  assert.equal((await index(first)).received.length,0);
  await view(first,shareId,404);
  await act(first,{...noted,version:emptiedFirst.version},'leave',404);
  assert.equal((await index(owner)).owned[0].accepted,true);
  await manage(owner,'scope',{id:emptiedFirst.id,version:emptiedFirst.version,modules:['note']});
  assert.deepEqual(Object.keys((await view(first,shareId)).value.content),['note']);
  const revisedFirst = await readGrant(first);
  await manage(owner,'remove',{id:revisedFirst.id,version:revisedFirst.version});
  await view(first,shareId,404);
  await view(second,shareId);

  await invite(firstName,['story'],4,409);
  await invite(firstName,['story'],5);
  const withdrawn = await readGrant(first);
  await manage(owner,'remove',{id:withdrawn.id,version:withdrawn.version});
  await invite(firstName,['wiki'],5);
  const declined = await readGrant(first);
  assert.notEqual(withdrawn.id,declined.id);
  await act(first,withdrawn,'accept',404);
  await act(first,declined,'decline');
  await act(second,secondGrant,'leave');
  assert.deepEqual((await index(owner)).owned,[]);
  await view(second,shareId,404);

  await invite(secondName,['story'],5);
  await act(second,await readGrant(second),'accept');
  await adminAction(second.id,'disable');
  await view(second,shareId,403);
  await adminAction(second.id,'enable');
  const newSecond = await login(secondName,secret);
  await view(newSecond,shareId,404);
  await invite(firstName,['story'],5);
  await act(first,await readGrant(first),'accept');
  await adminAction(owner.id,'disable');
  await view(first,shareId,404);
  await adminAction(owner.id,'enable');
  const newOwner = await login(owner.username,secret);
  await view(first,shareId,404);
  await manage(newOwner,'invite',{username:secondName,modules:['note'],revision:5});
  await adminAction(second.id,'delete',secondName);
  const {value:deletedGrant} = await manage(newOwner,'list');
  assert.equal(deletedGrant.grants.length,0);
  await api('workspace',200,{session:newOwner,method:'PUT',body:{revision:5,workspace:emptyWorkspace()},
    writer:{...workspaceWriter,'X-Udon-Workspace-Operation':'edit'}});
  await api('workspace',200,{session:newOwner,method:'PUT',body:{revision:6,workspace:sharingWorkspace()},
    writer:{...workspaceWriter,'X-Udon-Workspace-Operation':'restore'}});
  await manage(newOwner,'invite',{username:firstName,modules:['story'],revision:7});
  assert.notEqual((await readGrant(first)).shareId,shareId,'reconstructing an ID does not reconstruct its share identity');
  assert.deepEqual((await pool.query('SELECT DISTINCT action FROM udon_share_audit ORDER BY action')).rows.map(row=>row.action),
    ['accept','decline','delete','disable','invite','leave','revoke','scope','withdraw']);
});

hostedTest('Hosted EVENT conversion keeps shared legacy customers editable, importable, and migratable', async ctx=>{
  const {api,pool,read,login} = ctx;
  const {secret,owner,firstName} = await sharingAccounts(ctx);
  const first = await login(firstName,secret);
  await api('shares/owner',200,{session:owner,method:'POST',body:{customerId:fixtureCustomerId,action:'invite',
    username:firstName,modules:['wiki','architecture'],revision:1}});
  const {received:[pending]} = (await api('shares',200,{session:first})).value;
  await api(`shares/${pending.shareId}`,204,{session:first,method:'POST',body:{action:'accept',id:pending.id,version:pending.version}});
  const legacy = legacySharingWorkspace(), converted = validateWorkspace(structuredClone(legacy));
  const storeLegacy = () => pool.query('UPDATE udon_workspace SET snapshot=$2::jsonb WHERE account_id=$1',[owner.id,JSON.stringify(legacy)]);
  const stored = async () => (await pool.query('SELECT revision,snapshot FROM udon_workspace WHERE account_id=$1',[owner.id])).rows[0];
  const save = (revision,workspace,operation,expected=200) => api('workspace',expected,{session:owner,method:'PUT',
    body:{revision,workspace},writer:{...workspaceWriter,'X-Udon-Workspace-Operation':operation}});
  const shared = async () => {
    const {value} = await api(`shares/${pending.shareId}`,200,{session:first});
    const page = value.content.wiki.find(page=>page.tag==='event');
    assert(page && JSON.stringify(page).includes(shareText.event),'the old Event is shared as a tagged Wiki page');
    assert.equal(value.content.architecture[0].shapes[0].link.id,page.id,'ARCH links to the Wiki alias of the converted page');
    return value;
  };
  const accepted = async () => assert.deepEqual((await api('shares',200,{session:first})).value.received.map(grant=>grant.status),['accepted']);

  await storeLegacy();
  assert.deepEqual((await read(owner)).workspace,converted,'reads convert a stored legacy snapshot');
  const baseline = await shared();
  // A normal edit of a shared legacy customer saves and keeps the grant.
  const edited = structuredClone(converted);edited.customers[0].wikiPages[0].title = 'Edited after conversion';
  assert.equal((await save(1,edited,'edit')).value.revision,2);
  const after = (await stored()).snapshot.customers[0];
  assert(!('events' in after) && !('eventFolders' in after));
  await accepted();
  await shared();

  // An untouched legacy backup imports before the script runs (the guard converts the stored record first).
  await storeLegacy();
  const modified = structuredClone(converted);modified.customers[0].wikiPages[0].title = 'Changed in the backup';
  assert.equal((await save(2,modified,'import',409)).value.error,'share_protected');
  assert.equal((await save(2,validateWorkspace(structuredClone(legacy)),'import')).value.revision,3);
  assert.deepEqual((await shared()).content,baseline.content);

  // Dry-run reads only; apply converts once; a second apply finds nothing.
  await storeLegacy();
  const lines = [], log = line => lines.push(JSON.parse(line));
  const dry = await transaction(pool,db=>migrateLegacyEvents(db,{log}));
  assert.deepEqual(dry,{workspaces:1,converted:0,failed:0});
  assert.equal(lines[0].customers[0].events,1);
  assert.deepEqual(await stored(),{revision:3,snapshot:legacy});
  assert.deepEqual(await transaction(pool,db=>migrateLegacyEvents(db,{apply:true,log})),{workspaces:1,converted:1,failed:0});
  const applied = await stored();
  assert.equal(applied.revision,4);
  assert.deepEqual(applied.snapshot,converted);
  assert.deepEqual(await transaction(pool,db=>migrateLegacyEvents(db,{apply:true,log})),{workspaces:0,converted:0,failed:0});
  assert.equal((await stored()).revision,4);
  // The same untouched backup still imports after the script ran.
  assert.equal((await save(4,validateWorkspace(structuredClone(legacy)),'import')).value.revision,5);
  await accepted();
  assert.deepEqual((await shared()).content,baseline.content);
});

hostedTest('ARCH rollback downgrade is dry-run by default, revision guarded, and idempotent', async ctx=>{
  const {pool} = ctx;
  const {owner} = await sharingAccounts(ctx);
  const upgraded = multiLinkWorkspace();
  await pool.query('UPDATE udon_workspace SET snapshot=$2::jsonb,revision=7 WHERE account_id=$1',[owner.id,JSON.stringify(upgraded)]);
  const stored = async () => (await pool.query('SELECT revision,snapshot FROM udon_workspace WHERE account_id=$1',[owner.id])).rows[0];
  const lines = [], log = line => lines.push(JSON.parse(line));
  const counts = {diagrams:1,shapes:2,droppedLinks:4,sides:2};
  assert.deepEqual(await transaction(pool,db=>downgradeArchLinks(db,{log})),{workspaces:1,downgraded:0,failed:0,...counts});
  assert.deepEqual(lines[0],{account:owner.id,revision:7,...counts});
  assert.deepEqual(await stored(),{revision:7,snapshot:upgraded});
  assert.deepEqual(await transaction(pool,db=>downgradeArchLinks(db,{apply:true,log})),{workspaces:1,downgraded:1,failed:0,...counts});
  const applied = await stored();
  assert.equal(applied.revision,8);
  assert(!JSON.stringify(applied.snapshot).includes('"links"') && !JSON.stringify(applied.snapshot).includes('"side"'));
  assert.deepEqual(applied.snapshot.customers[0].architectureDiagrams[2].shapes[0].link,{type:'wiki',id:'page-a'});
  assert.deepEqual(await transaction(pool,db=>downgradeArchLinks(db,{apply:true,log})),
    {workspaces:0,downgraded:0,failed:0,diagrams:0,shapes:0,droppedLinks:0,sides:0});
  assert.equal((await stored()).revision,8);
});

if (process.env.UDON_TEST_BROWSER === '1') hostedTest('Hosted first setup and workspace regressions in Edge', async ({
  origin,pool,startWeb,maintenance,activate,api,login,read,write
}) => {
  maintenance(['migrate']);
  await startWeb();
  const adminPassword = password(), {verifyHostedBrowser} = await import('./browser-accounts.js'), devices = new Map();
  await verifyHostedBrowser({origin,pool,adminPassword,password,
    activate:()=>{
      const grant = setupGrant();
      activate(grant);
      return grant.code;
    },
    wrongCode:setupGrant().code,
    revoke:()=>maintenance(['bootstrap:revoke']),
    disableActiveMember:async id=>{
      const session=await login('maintainer',adminPassword);
      await api('admin/users',200,{session,method:'POST',body:{id,action:'disable'}});
    },
    // One reusable session per account keeps repeated conflicts under the per-username login limit.
    secondDevice:async (username,secret,name)=>{
      const key=`${username}\n${secret}`;
      let session=devices.get(key),current;
      if (session) {
        const cached=await api('workspace',undefined,{session});
        if (cached.status!==401) {assert.equal(cached.status,200,'GET /api/workspace');current=cached.value;}
      }
      if (!current) {session=await login(username,secret);devices.set(key,session);current=await read(session);}
      const {revision,workspace}=current;
      workspace.customers[0].name=name;await write(session,revision,workspace);
    }
  });
});

if (process.env.UDON_TEST_IMPORT_BROWSER === '1') hostedTest('Hosted selective workspace import in Edge', async ({
  origin,pool,startWeb,maintenance,register,login,decide,read,write
})=>{
  maintenance(['migrate']);
  const otherUsername='fixture-import-admin', username='fixture-import-member', adminPassword=password(), secret=password();
  maintenance(['create-admin',otherUsername],`${adminPassword}\n${adminPassword}\n`);
  await startWeb();
  const admin=await login(otherUsername,adminPassword);
  await write(admin,0,addCustomer(emptyWorkspace(),'Other test account','other-account'));
  await register(username,secret);
  const {rows:[member]}=await pool.query('SELECT id FROM udon_account WHERE username=$1',[username]);
  await decide(admin,member.id);
  const {verifyHostedBrowser}=await import('./browser-accounts.js');
  await verifyHostedBrowser({origin,pool,password,customerImport:{
    username,secret,otherUsername,
    withSaveFailure:async check=>{
      const {rows:[{revision}]}=await pool.query('SELECT revision FROM udon_workspace WHERE account_id=$1',[member.id]);
      assert(Number.isInteger(revision));
      await pool.query(`ALTER TABLE udon_workspace ADD CONSTRAINT fixture_import_failure CHECK (revision <= ${revision}) NOT VALID`);
      try {await check();}
      finally {await pool.query('ALTER TABLE udon_workspace DROP CONSTRAINT fixture_import_failure');}
    },
    secondDevice:async()=>{
      const session=await login(username,secret), {revision,workspace}=await read(session);
      workspace.customers[0].name='Other device revision winner';
      await write(session,revision,workspace);
    }
  }});
});

if (process.env.UDON_TEST_WIKI_BROWSER === '1') hostedTest('Hosted Workspace Story Wiki in Edge', async ({
  origin,pool,startWeb,maintenance,register,login,decide,read,write
})=>{
  maintenance(['migrate']);
  const username='fixture-wiki-member', otherUsername='fixture-wiki-admin', secret=password(), otherSecret=password();
  maintenance(['create-admin',otherUsername],`${otherSecret}\n${otherSecret}\n`);
  await startWeb();
  const admin=await login(otherUsername,otherSecret);
  await register(username,secret);
  const {rows:[member]}=await pool.query('SELECT id FROM udon_account WHERE username=$1',[username]);
  await decide(admin,member.id);
  const createFixture = title=>{
    const workspace=addCustomer(emptyWorkspace(),'Shared synthetic Wiki','same-customer-id');
    workspace.customers[0].wikiPages=[
      {id:'same-page-id',parentId:null,title,markdown:`# ${title}\n\n{{children}}`,
        createdAt:'2026-03-17T00:00:00.000Z',updatedAt:'2026-03-17T00:00:00.000Z'},
      {id:'child',parentId:'same-page-id',title:`${title} child`,markdown:`${title} body`,
        createdAt:'2026-03-17T00:00:00.000Z',updatedAt:'2026-03-17T00:00:00.000Z'}
    ];
    return workspace;
  };
  await write(admin,0,createFixture('Other account'));
  await write(await login(username,secret),0,createFixture('Member page'));
  const {verifyHostedBrowser}=await import('./browser-accounts.js');
  await verifyHostedBrowser({origin,pool,password,wiki:{
    username,secret,otherUsername,otherSecret,
    withSaveFailure:async check=>{
      const {rows:[{revision}]}=await pool.query('SELECT revision FROM udon_workspace WHERE account_id=$1',[member.id]);
      assert(Number.isInteger(revision));
      await pool.query(`ALTER TABLE udon_workspace ADD CONSTRAINT fixture_wiki_failure CHECK (revision <= ${revision}) NOT VALID`);
      try {await check();}
      finally {await pool.query('ALTER TABLE udon_workspace DROP CONSTRAINT fixture_wiki_failure');}
    },
    secondDevice:async()=>{
      const session=await login(username,secret), {revision,workspace}=await read(session);
      workspace.customers[0].wikiPages[0].title='Second device winner';
      workspace.customers[0].wikiPages[0].updatedAt=new Date().toISOString();
      await write(session,revision,workspace);
      return {snapshot:workspace,revision:revision+1};
    }
  }});
});
