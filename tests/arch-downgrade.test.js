import test from 'node:test';
import assert from 'node:assert/strict';
import { downgradeArchitectureLinks } from '../scripts/downgrade-arch-links.js';
import { serializeWorkspace, validateWorkspace } from '../src/customers.js';
import { multiLinkWorkspace, releasedArchitectureWorkspace } from './architecture-compat-fixtures.js';

test('the ARCH downgrade keeps the first WIKI link, drops the rest and every side, and reports the loss', () => {
  const upgraded = multiLinkWorkspace();
  const {report,workspace} = downgradeArchitectureLinks(structuredClone(upgraded));
  assert.deepEqual(report,{diagrams:1,shapes:2,droppedLinks:4,sides:2});
  const [a,b] = workspace.customers[0].architectureDiagrams[2].shapes;
  assert.deepEqual(a.link,{type:'wiki',id:'page-a'});
  assert(!('links' in a) && !('link' in b) && !('links' in b));
  assert.deepEqual(workspace.customers[0].architectureDiagrams[2].edges[0].src,{id:'a'});
  assert.deepEqual(workspace.customers[0].architectureDiagrams[2].edges[0].tgt,{id:'b'});
  assert(!serializeWorkspace(workspace).includes('"links"') && !serializeWorkspace(workspace).includes('"side"'));
  // Released data is untouched and the downgrade is idempotent.
  const released = validateWorkspace(releasedArchitectureWorkspace());
  assert.equal(serializeWorkspace(downgradeArchitectureLinks(released).workspace),serializeWorkspace(released));
  assert.deepEqual(downgradeArchitectureLinks(workspace).report,{diagrams:0,shapes:0,droppedLinks:0,sides:0});
});
