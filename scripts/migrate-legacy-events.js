#!/usr/bin/env node
// Converts stored workspaces that still hold EVENT records into tagged Wiki pages.
// Dry-run (default) only reads; --apply rewrites every affected snapshot in one transaction and bumps its revision.
import { pathToFileURL } from 'node:url';
import { validateWorkspace } from '../src/customers.js';
import { hasLegacyEvents, planLegacyEvents } from '../src/wiki-migrate.js';

const LEGACY = `EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(snapshot->'customers')='array'
  THEN snapshot->'customers' ELSE '[]'::jsonb END) c(record) WHERE c.record ? 'events' OR c.record ? 'eventFolders')`;

// Plans one stored snapshot: per-customer conversion reports plus the fully validated result a PUT would store.
export function planWorkspace(snapshot) {
  const customers = (Array.isArray(snapshot?.customers) ? snapshot.customers : []).filter(hasLegacyEvents).map(customer => {
    const {customer:converted,report} = planLegacyEvents(customer);
    const pages = new Set((converted.wikiPages ?? []).map(page => page.id));
    const linked = (converted.architectureDiagrams ?? []).flatMap(diagram => diagram.nodes ?? [])
      .filter(node => typeof node?.eventId === 'string');
    const resolved = linked.filter(node => pages.has(node.eventId)).length;
    if (report.links.expected !== report.links.actual || resolved !== report.architecture.resolved)
      throw new Error('Converted references do not match the original EVENT records.');
    return {id:customer.id,name:customer.name,...report};
  });
  return {customers,workspace:validateWorkspace(snapshot,{allowEmpty:true})};
}

export async function migrateLegacyEvents(db,{apply = false,log = console.log} = {}) {
  const {rows} = await db.query(`SELECT account_id,revision,snapshot FROM udon_workspace WHERE ${LEGACY}
    ORDER BY account_id${apply ? ' FOR UPDATE' : ''}`);
  const summary = {workspaces:rows.length,converted:0,failed:0};
  for (const row of rows) {
    let plan;
    try { plan = planWorkspace(row.snapshot); }
    catch (error) {
      summary.failed++;
      log(JSON.stringify({account:row.account_id,revision:row.revision,error:error.message}));
      continue;
    }
    log(JSON.stringify({account:row.account_id,revision:row.revision,customers:plan.customers}));
    if (!apply) continue;
    const {rowCount} = await db.query('UPDATE udon_workspace SET snapshot=$2::jsonb,revision=revision+1 WHERE account_id=$1 AND revision=$3',
      [row.account_id,JSON.stringify(plan.workspace),row.revision]);
    if (rowCount !== 1) throw new Error(`Workspace ${row.account_id} changed during migration.`);
    summary.converted++;
  }
  if (apply && summary.failed) throw new Error(`${summary.failed} workspace(s) could not be converted; nothing was written.`);
  log(JSON.stringify({mode:apply ? 'apply' : 'dry-run',...summary}));
  return summary;
}

async function main(argv) {
  const unknown = argv.filter(arg => arg !== '--apply');
  if (unknown.length) throw new Error(`Usage: node scripts/migrate-legacy-events.js [--apply]`);
  const apply = argv.includes('--apply');
  const { createPool, transaction } = await import('../server/db.js');
  const pool = createPool();
  try {
    const summary = apply ? await transaction(pool,db => migrateLegacyEvents(db,{apply:true})) :
      await transaction(pool,async db => {
        await db.query('SET TRANSACTION READ ONLY');
        return migrateLegacyEvents(db);
      });
    if (summary.failed) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
