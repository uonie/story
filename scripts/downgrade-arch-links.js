#!/usr/bin/env node
// Rollback helper for the multi-link ARCH format. LOSSY: rewrites stored workspaces so the previous release can read them.
// Per shape, `links` is replaced by its first WIKI link (stored as the legacy `link`); every other link is dropped.
// Per edge end, a chosen connection `side` is removed. Nothing else changes.
// Dry-run (default) only reads and prints the affected counts; --apply rewrites every affected snapshot in one transaction,
// guarded by its revision, and bumps that revision so open tabs reload instead of overwriting the result.
import { pathToFileURL } from 'node:url';
import { validateWorkspace } from '../src/customers.js';

const AFFECTED = `jsonb_path_exists(snapshot,'$.customers[*].architectureDiagrams[*].shapes[*].links')
  OR jsonb_path_exists(snapshot,'$.customers[*].architectureDiagrams[*].edges[*].src.side')
  OR jsonb_path_exists(snapshot,'$.customers[*].architectureDiagrams[*].edges[*].tgt.side')`;

const record = value => value && typeof value === 'object' && !Array.isArray(value);

function downgradeShape(shape,report) {
  if (!record(shape) || !Array.isArray(shape.links)) return shape;
  const {links,link,...rest} = shape;
  const wiki = [link,...links].find(item => item?.type === 'wiki');
  report.shapes++;
  report.droppedLinks += (link ? 1 : 0) + links.length - (wiki ? 1 : 0);
  return {...rest,...(wiki && {link:{type:'wiki',id:wiki.id}})};
}

function downgradeEnd(end,report) {
  if (!record(end) || !('side' in end)) return end;
  const {side:_side,...rest} = end;
  report.sides++;
  return rest;
}

// Pure planner for one stored snapshot: the downgraded workspace plus what was lost.
export function downgradeArchitectureLinks(snapshot) {
  const report = {diagrams:0,shapes:0,droppedLinks:0,sides:0};
  const customers = (Array.isArray(snapshot?.customers) ? snapshot.customers : []).map(customer => {
    if (!Array.isArray(customer?.architectureDiagrams)) return customer;
    const architectureDiagrams = customer.architectureDiagrams.map(diagram => {
      if (!Array.isArray(diagram?.shapes) && !Array.isArray(diagram?.edges)) return diagram;
      const before = {...report};
      const next = {...diagram,
        ...(Array.isArray(diagram.shapes) && {shapes:diagram.shapes.map(shape => downgradeShape(shape,report))}),
        ...(Array.isArray(diagram.edges) && {edges:diagram.edges.map(edge => record(edge) ?
          {...edge,src:downgradeEnd(edge.src,report),tgt:downgradeEnd(edge.tgt,report)} : edge)})};
      if (report.shapes === before.shapes && report.sides === before.sides) return diagram;
      report.diagrams++;
      return next;
    });
    return {...customer,architectureDiagrams};
  });
  return {report,workspace:validateWorkspace({...snapshot,customers},{allowEmpty:true})};
}

export async function downgradeArchLinks(db,{apply = false,log = console.log} = {}) {
  const {rows} = await db.query(`SELECT account_id,revision,snapshot FROM udon_workspace WHERE ${AFFECTED}
    ORDER BY account_id${apply ? ' FOR UPDATE' : ''}`);
  const summary = {workspaces:rows.length,downgraded:0,failed:0,diagrams:0,shapes:0,droppedLinks:0,sides:0};
  const plans = [];
  for (const row of rows) {
    try { plans.push([row,downgradeArchitectureLinks(row.snapshot)]); }
    catch (error) {
      summary.failed++;
      log(JSON.stringify({account:row.account_id,revision:row.revision,error:error.message}));
    }
  }
  if (apply && summary.failed) throw new Error(`${summary.failed} workspace(s) could not be downgraded; nothing was written.`);
  for (const [row,{report,workspace}] of plans) {
    for (const key of ['diagrams','shapes','droppedLinks','sides']) summary[key] += report[key];
    log(JSON.stringify({account:row.account_id,revision:row.revision,...report}));
    if (!apply) continue;
    const {rowCount} = await db.query('UPDATE udon_workspace SET snapshot=$2::jsonb,revision=revision+1 WHERE account_id=$1 AND revision=$3',
      [row.account_id,JSON.stringify(workspace),row.revision]);
    if (rowCount !== 1) throw new Error(`Workspace ${row.account_id} changed during the downgrade.`);
    summary.downgraded++;
  }
  log(JSON.stringify({mode:apply ? 'apply' : 'dry-run',lossy:true,...summary}));
  return summary;
}

async function main(argv) {
  const unknown = argv.filter(arg => arg !== '--apply');
  if (unknown.length) throw new Error('Usage: node scripts/downgrade-arch-links.js [--apply]');
  const apply = argv.includes('--apply');
  const { createPool, transaction } = await import('../server/db.js');
  const pool = createPool();
  try {
    const summary = apply ? await transaction(pool,db => downgradeArchLinks(db,{apply:true})) :
      await transaction(pool,async db => {
        await db.query('SET TRANSACTION READ ONLY');
        return downgradeArchLinks(db);
      });
    if (summary.failed) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
