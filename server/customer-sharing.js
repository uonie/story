import { createHash, randomUUID } from 'node:crypto';
import { validateWorkspace } from '../src/customers.js';
import { shareMask, shareModules } from '../src/share-modules.js';
import { normalizeUsername } from './passwords.js';
import { projectSharedCustomer } from './share-projection.js';

const customerAt = (snapshot,key) => `(
  SELECT record FROM jsonb_array_elements(${snapshot}->'customers') AS c(record) WHERE record->>'id'=${key}
)`;
const archived = customer => `COALESCE(${customer} @> '{"archived":true}'::jsonb,false)`;
// Accepted grants the recipient currently sees in shareIndex's received list (owner approved, workspace present, not archived,
// at least one module). Used for the read-only count in user management.
export const acceptedSharedCount = recipient => `(SELECT count(*)::int FROM udon_share_grant m
  JOIN udon_customer_share s ON s.id=m.share_id JOIN udon_workspace w ON w.account_id=s.owner_id
  JOIN udon_account o ON o.id=s.owner_id AND o.status='approved'
  CROSS JOIN LATERAL (SELECT ${customerAt('w.snapshot','s.customer_id')} AS record) c
  WHERE m.recipient_id=${recipient} AND m.status='accepted' AND m.modules<>0 AND c.record IS NOT NULL AND NOT ${archived('c.record')})`;
const access = row => ({id:row.id,version:row.version,status:row.status,modules:shareModules(row.modules)});
const grantFields = 'm.id,m.version,m.status,m.modules';

async function logGrant(db,actor,action,{share_id,recipient_id,id,modules},keepModules = false) {
  await db.query(`INSERT INTO udon_share_audit (share_id,grant_id,actor_id,recipient_id,action,modules)
    VALUES ($1,$2,$3,$4,$5,$6)`,[share_id,id,actor,recipient_id,action,keepModules?modules:null]);
}

export async function invalidateAccountShares(db,actor,id,action) {
  await db.query(`WITH affected AS (
    SELECT m.id FROM udon_share_grant m JOIN udon_customer_share s ON s.id=m.share_id
    WHERE s.owner_id=$2 OR m.recipient_id=$2 ORDER BY m.id FOR UPDATE OF m
  ), removed AS (
    DELETE FROM udon_share_grant m USING affected WHERE m.id=affected.id RETURNING m.*
  )
  INSERT INTO udon_share_audit (share_id,grant_id,actor_id,recipient_id,action)
    SELECT share_id,id,$1,recipient_id,$3 FROM removed`,[actor,id,action]);
}

// A stored snapshot still holding EVENT records compares in its converted Wiki form (the same normalisation a PUT applies), so an unchanged backup
// imported before scripts/migrate-legacy-events.js --apply keeps its shares. Returns null for current snapshots.
export async function storedWorkspace(db,owner) {
  const {rows:[row]} = await db.query(`SELECT snapshot FROM udon_workspace WHERE account_id=$1 AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(snapshot->'customers')='array' THEN snapshot->'customers' ELSE '[]'::jsonb END) c(record)
    WHERE c.record ? 'events' OR c.record ? 'eventFolders')`,[owner]);
  if (!row) return null;
  // An unreadable snapshot keeps the raw comparison; the PUT itself still validates the incoming workspace.
  try { return JSON.stringify(validateWorkspace(row.snapshot,{allowEmpty:true})); }
  catch { return null; }
}

export async function guardSharedWorkspace(db,owner,snapshot,operation,fail,stored = null) {
  // The caller holds the workspace row lock, also used by invite and grant changes.
  const {rows} = await db.query(`SELECT incoming.record IS NOT NULL AS retained,
    incoming.record IS NOT DISTINCT FROM previous.record AS unchanged
    FROM udon_customer_share s JOIN udon_workspace w ON w.account_id=s.owner_id
    CROSS JOIN LATERAL (SELECT ${customerAt("COALESCE($3::jsonb,w.snapshot)","s.customer_id")} AS record) previous
    CROSS JOIN LATERAL (SELECT ${customerAt("$2::jsonb","s.customer_id")} AS record) incoming
    WHERE s.owner_id=$1 AND EXISTS (SELECT 1 FROM udon_share_grant m WHERE m.share_id=s.id)`,[owner,snapshot,stored]);
  if (!rows.length) return;
  if (!operation) fail(409,'share_writer_required');
  if (operation==='restore' || rows.some(({retained,unchanged}) => !retained || operation==='import' && !unchanged))
    fail(409,'share_protected');
}

export async function pruneShareAnchors(db,owner,snapshot,operation,stored = null) {
  const incoming = customerAt('$2::jsonb','s.customer_id'), previous = customerAt('COALESCE($4::jsonb,w.snapshot)','s.customer_id');
  await db.query(`DELETE FROM udon_customer_share s USING udon_workspace w
    WHERE s.owner_id=$1 AND w.account_id=s.owner_id AND (
      $3::text IS NULL OR $3='restore' OR ${incoming} IS NULL OR ($3='import' AND ${previous} IS DISTINCT FROM ${incoming})
    )`,[owner,snapshot,operation??null,stored]);
}

async function shareIndex(db,actor) {
  const {rows} = await db.query(`SELECT ${grantFields},s.id AS "shareId",s.customer_id AS "customerId",
    s.owner_id=$1 AS owned,a.username AS owner,r.username AS recipient,c.record->>'name' AS name,
    ${archived('c.record')} AS archived
    FROM udon_share_grant m JOIN udon_customer_share s ON s.id=m.share_id
    JOIN udon_workspace w ON w.account_id=s.owner_id
    JOIN udon_account a ON a.id=s.owner_id AND a.status='approved'
    JOIN udon_account r ON r.id=m.recipient_id AND r.status='approved'
    CROSS JOIN LATERAL (SELECT ${customerAt('w.snapshot','s.customer_id')} AS record) c
    WHERE c.record IS NOT NULL AND (s.owner_id=$1 OR
      (m.recipient_id=$1 AND m.modules<>0 AND NOT ${archived('c.record')}))
    ORDER BY c.record->>'name',a.username,s.id,r.username,m.id`,[actor]);
  const owned = new Map(), received = [];
  for (const row of rows) {
    // Incoming rows never expose the owner's private customer ID; grants sharing nothing stay hidden from recipients.
    if (row.owned) {
      const entry = owned.get(row.customerId) ?? {customerId:row.customerId,name:row.name,
        archived:row.archived,accepted:false,grants:[]};
      entry.accepted ||= row.status==='accepted' && row.modules!==0;
      entry.grants.push({...access(row),username:row.recipient});
      owned.set(row.customerId,entry);
    } else received.push({...access(row),shareId:row.shareId,owner:row.owner,name:row.name});
  }
  return {owned:[...owned.values()],received};
}

async function ownerCustomer(db,owner,id,fail) {
  const {rows:[row]} = await db.query(`SELECT revision,${customerAt('snapshot','$2')} AS customer
    FROM udon_workspace WHERE account_id=$1 FOR UPDATE`,[owner,id]);
  if (!row?.customer) fail(404,'share_missing');
  return row;
}

async function members(db,owner,customerId,{customer,revision}) {
  const {rows} = await db.query(`SELECT ${grantFields},r.username
    FROM udon_customer_share s JOIN udon_share_grant m ON m.share_id=s.id
    JOIN udon_account r ON r.id=m.recipient_id AND r.status='approved'
    WHERE s.owner_id=$1 AND s.customer_id=$2 ORDER BY r.username`,[owner,customerId]);
  return {name:customer.name,archived:customer.archived===true,revision,grants:rows.map(row=>({...access(row),username:row.username}))};
}

async function manageShares(db,actor,body,{fields,validGrant,validVersion,fail,limit}) {
  const {customerId,action} = body ?? {};
  if (typeof customerId!=='string' || !customerId || customerId.length>100 || !customerId.isWellFormed() || customerId.includes('\0') ||
    !(action==='list' && fields(body,'action','customerId') ||
      action==='invite' && fields(body,'action','customerId','username','modules','revision') && validVersion(body.revision) ||
      action==='scope' && fields(body,'action','customerId','id','version','modules') && validGrant(body) ||
      action==='remove' && fields(body,'action','customerId','id','version') && validGrant(body))) fail(400,'invalid_request');
  const mask = shareMask(body.modules);
  if (['invite','scope'].includes(action) && mask===null) fail(400,'share_modules');
  const current = await ownerCustomer(db,actor,customerId,fail);
  if (action==='scope' && current.customer.archived) fail(409,'share_archived');
  if (action==='invite') {
    if (current.customer.archived) fail(409,'share_archived');
    if (current.revision!==body.revision) fail(409,'share_changed');
    limit(actor);
    const username = normalizeUsername(body.username);
    if (!username) fail(400,'invalid_username');
    const {rows:[recipient]} = await db.query(`SELECT id FROM udon_account
      WHERE username=$1 AND status='approved' AND id<>$2 FOR SHARE`,[username,actor]);
    if (!recipient) fail(404,'share_recipient');
    const {rows:[anchor]} = await db.query(`SELECT id FROM udon_customer_share WHERE owner_id=$1 AND customer_id=$2`,[actor,customerId]);
    const shareId = anchor?.id ?? randomUUID();
    if (!anchor) await db.query('INSERT INTO udon_customer_share (id,owner_id,customer_id) VALUES ($1,$2,$3)',[shareId,actor,customerId]);
    const {rows:[created]} = await db.query(`INSERT INTO udon_share_grant (id,share_id,recipient_id,status,modules)
      VALUES ($1,$2,$3,'pending',$4) ON CONFLICT (share_id,recipient_id) DO NOTHING RETURNING *`,
    [randomUUID(),shareId,recipient.id,mask]);
    if (!created) fail(409,'share_duplicate');
    await logGrant(db,actor,'invite',created,true);
  } else if (action==='scope' || action==='remove') {
    const where = 's.id=m.share_id AND s.owner_id=$1 AND s.customer_id=$2 AND m.id=$3 AND m.version=$4';
    const args = [actor,customerId,body.id,body.version];
    const {rows:[changed]} = await (action==='scope' ?
      db.query(`UPDATE udon_share_grant m SET modules=$5,version=m.version+1 FROM udon_customer_share s
        WHERE ${where} RETURNING m.*`,[...args,mask]) :
      db.query(`DELETE FROM udon_share_grant m USING udon_customer_share s WHERE ${where} RETURNING m.*`,args));
    if (!changed) fail(409,'share_changed');
    await logGrant(db,actor,action==='scope'?'scope':changed.status==='pending'?'withdraw':'revoke',changed,action==='scope');
  }
  return members(db,actor,customerId,current);
}

async function respondToShare(db,actor,shareId,body,{fields,validGrant,fail}) {
  if (!fields(body,'action','id','version') || !validGrant(body) ||
    !['accept','decline','leave'].includes(body.action)) fail(400,'invalid_request');
  // Resolve an owned membership before taking any lock on another workspace.
  const {rows:[target]} = await db.query(`SELECT s.owner_id,s.customer_id FROM udon_share_grant m
    JOIN udon_customer_share s ON s.id=m.share_id
    WHERE m.id=$1 AND m.share_id=$2 AND m.recipient_id=$3 AND m.modules<>0`,[body.id,shareId,actor]);
  if (!target) fail(404,'share_missing');
  const {customer} = await ownerCustomer(db,target.owner_id,target.customer_id,fail);
  if (customer.archived && body.action==='accept') fail(409,'share_archived');
  const where = `m.id=$1 AND m.share_id=$2 AND m.recipient_id=$3 AND m.version=$4 AND m.status=$5 AND m.modules<>0
    AND EXISTS (SELECT 1 FROM udon_account WHERE id=$6 AND status='approved')`;
  const args = [body.id,shareId,actor,body.version,body.action==='leave'?'accepted':'pending',target.owner_id];
  const {rows:[changed]} = await (body.action==='accept' ?
    db.query(`UPDATE udon_share_grant m SET status='accepted',version=m.version+1 WHERE ${where} RETURNING m.*`,args) :
    db.query(`DELETE FROM udon_share_grant m WHERE ${where} RETURNING m.*`,args));
  if (!changed) fail(409,'share_changed');
  await logGrant(db,actor,body.action,changed,body.action==='accept');
}

async function sharedCustomer(db,actor,shareId,fail) {
  // Authorize and retrieve the latest committed source in the same statement.
  const {rows:[row]} = await db.query(`SELECT ${grantFields},a.username AS owner,c.record AS customer
    FROM udon_share_grant m JOIN udon_customer_share s ON s.id=m.share_id
    JOIN udon_workspace w ON w.account_id=s.owner_id
    JOIN udon_account a ON a.id=s.owner_id AND a.status='approved'
    CROSS JOIN LATERAL (SELECT ${customerAt('w.snapshot','s.customer_id')} AS record) c
    WHERE m.share_id=$2 AND m.recipient_id=$1 AND m.status='accepted' AND m.modules<>0
      AND c.record IS NOT NULL AND NOT ${archived('c.record')}`,[actor,shareId]);
  if (!row) fail(404,'share_missing');
  const {customers:[customer]} = validateWorkspace({version:2,view:'customer',activeCustomerId:row.customer.id,customers:[row.customer]});
  const grant = access(row);
  const value = {...grant,shareId,owner:row.owner,...projectSharedCustomer(customer,grant.modules,shareId)};
  const etag = `"${createHash('sha256').update(JSON.stringify(value)).digest('base64url')}"`;
  return {value,etag};
}

export async function handleSharing(db,actor,{method,path,body,etag},{fields,uuid,fail,limit}) {
  const validVersion = version => Number.isInteger(version) && version>0 && version<=2147483647;
  const validGrant = value => typeof value.id==='string' && uuid.test(value.id) &&
    validVersion(value.version);
  const rules = {fields,validGrant,validVersion,fail,limit};
  if (path==='/api/shares' && method==='GET') return {status:200,value:await shareIndex(db,actor)};
  if (path==='/api/shares/owner' && method==='POST') return {status:200,value:await manageShares(db,actor,body,rules)};
  const shareId = path.slice('/api/shares/'.length);
  if (!uuid.test(shareId)) fail(404,'share_missing');
  if (method==='POST') {
    await respondToShare(db,actor,shareId,body,rules);
    return {status:204};
  }
  if (method==='GET') {
    const result = await sharedCustomer(db,actor,shareId,fail);
    return {status:etag===result.etag?304:200,value:etag===result.etag?undefined:result.value,headers:{ETag:result.etag}};
  }
  fail(404,'share_missing');
}
