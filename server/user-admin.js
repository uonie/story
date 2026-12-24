import { acceptedSharedCount } from './customer-sharing.js';
// Administrator user management: approval lives in /api/admin/decision; this module lists accounts and applies
// account-level actions. It never changes share permissions; it only reads the existing delete/disable guards and a
// read-only count of accepted workspaces shared with each user.
const filters = {all:'true',pending:"a.status='pending'",disabled:"a.status='disabled'",admin:"a.role='admin'"};
const control = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const REMARK_LIMIT = 64;
const SEARCH_LIMIT = 64;

export function normalizeRemark(value) {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const remark = value.trim();
  if (!remark) return null;
  return [...remark].length > REMARK_LIMIT || control.test(remark) ? undefined : remark;
}

const likePattern = value => `%${value.replace(/[\\%_]/g,match=>`\\${match}`)}%`;

// A Hosted rollback may let older code create the first administrator after migration 007; restore the owner lazily.
async function ensureOwner(db) {
  const {rows:[{present}]} = await db.query('SELECT EXISTS (SELECT 1 FROM udon_account WHERE is_owner) AS present');
  if (present) return;
  await db.query("SELECT pg_advisory_xact_lock(hashtext('udon_account_owner'))");
  await db.query(`UPDATE udon_account SET is_owner=true WHERE NOT EXISTS (SELECT 1 FROM udon_account WHERE is_owner)
    AND id=(SELECT id FROM udon_account WHERE role='admin' AND status='approved' ORDER BY created_at,id LIMIT 1)`);
}

async function viewerIsOwner(db, viewerId) {
  await ensureOwner(db);
  const {rows:[row]} = await db.query('SELECT is_owner FROM udon_account WHERE id=$1',[viewerId]);
  return row?.is_owner === true;
}

export async function listUsers(db, url, viewerId, {fail, emptySnapshot, pageSize}) {
  const params = new URLSearchParams(url.split('?',2)[1]);
  const single = key => params.getAll(key).length <= 1;
  const after = params.get('after'), cursor = /^(0|1):([a-z0-9._-]{3,64})$/.exec(after ?? '');
  const filter = params.get('filter') ?? 'all', q = (params.get('q') ?? '').trim();
  if ([...params.keys()].some(key=>!['after','filter','q'].includes(key)) || !['after','filter','q'].every(single) ||
    (after!==null && !cursor) || !Object.hasOwn(filters,filter) || [...q].length > SEARCH_LIMIT || control.test(q)) fail(400,'invalid_request');
  const owner = await viewerIsOwner(db,viewerId);
  // TRACK counts each primary node once, as listTracks(graph,{includePaused:true}) does for active and paused tracks;
  // older inactive inline boards (its legacy entries) are history, not tracks, and are not counted.
  const {rows} = await db.query(`WITH page AS (
    SELECT a.id,a.username,a.role,a.status,a.created_at,a.is_owner,a.remark,a.status<>'pending' AS past_pending
    FROM udon_account a
    WHERE ($1::boolean IS NULL OR (a.status<>'pending',a.username)>($1,$2::text COLLATE "C")) AND ${filters[filter]}
      AND ($5::text IS NULL OR a.username ILIKE $5 ESCAPE '\\' OR a.remark ILIKE $5 ESCAPE '\\')
    ORDER BY past_pending,a.username LIMIT $3
  )
  SELECT a.id,a.username,a.role,a.status,a.created_at AS "createdAt",a.is_owner AS "isOwner",a.remark,
    counts.customers,counts.tracks,counts.notes,counts.wikis,counts.archs,${acceptedSharedCount('a.id')} AS "sharedIn",
    a.role='member' AND (w.account_id IS NULL OR w.snapshot=$4::jsonb) AND NOT EXISTS (
      SELECT 1 FROM udon_customer_share sh JOIN udon_share_grant g ON g.share_id=sh.id WHERE sh.owner_id=a.id
    ) AS "canDelete"
  FROM page a LEFT JOIN udon_workspace w ON w.account_id=a.id
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS customers,COALESCE(sum((
      SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.record->'graph'->'nodes')='array'
        THEN c.record->'graph'->'nodes' ELSE '[]'::jsonb END) AS n(record)
      WHERE n.record @> '{"isProject":true}' OR n.record @> '{"trackPaused":true}' OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.record->'graph'->'tracks')='array'
          THEN c.record->'graph'->'tracks' ELSE '[]'::jsonb END) AS t(record)
        WHERE jsonb_typeof(t.record)='object' AND t.record->'primaryNodeId'=n.record->'id'
      )
    )),0)::int AS tracks,
    COALESCE(sum(CASE WHEN jsonb_typeof(c.record->'knowMeCards')='array' THEN jsonb_array_length(c.record->'knowMeCards') END),0)::int AS notes,
    COALESCE(sum(CASE WHEN jsonb_typeof(c.record->'wikiPages')='array' THEN jsonb_array_length(c.record->'wikiPages') END),0)::int AS wikis,
    COALESCE(sum(CASE WHEN jsonb_typeof(c.record->'architectureDiagrams')='array' THEN jsonb_array_length(c.record->'architectureDiagrams') END),0)::int AS archs
    FROM jsonb_array_elements(CASE WHEN w.snapshot->'version'='2'::jsonb AND jsonb_typeof(w.snapshot->'customers')='array'
      THEN w.snapshot->'customers' ELSE '[]'::jsonb END) AS c(record)
    WHERE jsonb_typeof(c.record)='object' AND NOT c.record @> '{"archived":true}'
  ) counts
  ORDER BY a.past_pending,a.username`,
  [cursor ? cursor[1]==='1' : null,cursor?.[2] ?? '',pageSize+1,emptySnapshot,q ? likePattern(q) : null]);
  const {rows:[{pending}]} = await db.query("SELECT count(*)::int AS pending FROM udon_account WHERE status='pending'");
  const users = rows.slice(0,pageSize).map(user=>{
    const member = user.role==='member';
    return {...user,canManage:member,canPromote:owner&&member&&user.status==='approved',
      canRevoke:owner&&user.role==='admin'&&!user.isOwner,canEditRemark:member||owner};
  });
  const last = users.at(-1);
  return {users,next:rows.length>pageSize?`${Number(last.status!=='pending')}:${last.username}`:null,
    pendingCount:pending,viewerIsOwner:owner};
}

export async function manageUser(db, body, viewerId, {fields, uuid, fail, emptySnapshot, normalizeUsername, invalidateAccountShares}) {
  const action = body?.action;
  const shape = action==='delete' ? ['id','action','username'] : action==='remark' ? ['id','action','remark'] : ['id','action'];
  if (!fields(body,...shape) || typeof body.id !== 'string' || !uuid.test(body.id) ||
    !['disable','enable','delete','promote','revoke','remark'].includes(action) ||
    (action==='delete' && (typeof body.username!=='string' || normalizeUsername(body.username)!==body.username))) fail(400,'invalid_request');
  const remark = action==='remark' ? normalizeRemark(body.remark) : null;
  if (remark === undefined) fail(400,'invalid_remark');
  const owner = await viewerIsOwner(db,viewerId);
  if (['promote','revoke'].includes(action) && !owner) fail(403,'forbidden');
  const {rows:[target]} = await db.query('SELECT username,role,status,is_owner FROM udon_account WHERE id=$1 FOR UPDATE',[body.id]);
  if (!target) fail(409,'user_changed');
  if (target.is_owner && action!=='remark') fail(403,'forbidden');
  if (action==='remark') {
    if (target.role!=='member' && !owner) fail(403,'forbidden');
    await db.query('UPDATE udon_account SET remark=$2 WHERE id=$1',[body.id,remark]);
    return {remark};
  }
  if (action==='promote') {
    if (target.role!=='member' || target.status!=='approved') fail(409,'user_changed');
    await db.query("UPDATE udon_account SET role='admin' WHERE id=$1",[body.id]);
    return {role:'admin'};
  }
  if (action==='revoke') {
    if (target.role!=='admin') fail(409,'user_changed');
    await db.query("UPDATE udon_account SET role='member' WHERE id=$1",[body.id]);
    return {role:'member'};
  }
  if (target.role !== 'member') fail(403,'forbidden');
  if (action==='delete') {
    if (target.username!==body.username) fail(409,'user_changed');
    // The target account lock excludes workspace saves. Compare the latest row with the complete canonical empty snapshot.
    const {rowCount}=await db.query(`SELECT 1 FROM udon_workspace WHERE account_id=$1 AND (snapshot<>$2::jsonb OR EXISTS (
      SELECT 1 FROM udon_customer_share sh JOIN udon_share_grant g ON g.share_id=sh.id WHERE sh.owner_id=$1
    ))`,[body.id,emptySnapshot]);
    if(rowCount)fail(409,'user_has_data');
    await invalidateAccountShares(db,viewerId,body.id,'delete');
    await db.query('DELETE FROM udon_account WHERE id=$1',[body.id]);
    return {deleted:true};
  }
  const enabling = action==='enable';
  if (target.status !== (enabling?'disabled':'approved')) fail(409,'user_changed');
  // Disabled sessions can report the reason but cannot read or write. Re-enabling requires a fresh login.
  if (enabling) await db.query('DELETE FROM udon_session WHERE account_id=$1',[body.id]);
  const status = enabling?'approved':'disabled';
  await db.query('UPDATE udon_account SET status=$2 WHERE id=$1',[body.id,status]);
  if (!enabling) await invalidateAccountShares(db,viewerId,body.id,'disable');
  return {status};
}
