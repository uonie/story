import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectSharedCustomer } from '../server/share-projection.js';
import { adaptSharedCustomer } from '../src/shared-adapter.js';
import { listTracks } from '../src/model.js';
import { SHARE_MODULES } from '../src/share-modules.js';
import { sharingWorkspace, shareText } from './share-fixtures.js';

const customer = sharingWorkspace().customers[0];
const snapshot = modules => ({id:'share-1',version:1,name:customer.name,owner:'owner',modules,
  ...projectSharedCustomer(customer,modules,'share-1')});
const adapt = modules => adaptSharedCustomer(snapshot(modules),{unavailableLabel:'Unavailable'});

test('every grant set adapts into a customer that the owner renderers accept',()=>{
  for (let mask = 0; mask < 1 << SHARE_MODULES.length; mask++) {
    const modules = SHARE_MODULES.filter((_,index)=>mask & (1 << index));
    const adapted = adapt(modules);
    assert.deepEqual(adapted.granted,modules);
    assert.equal(adapted.id,'share:share-1');
    assert.equal(adapted.viewInitialized,false);
    if (!modules.includes('story')) assert(adapted.graph.nodes.every(node=>node.isProject),'only synthetic Track anchors without STORY');
    if (!modules.includes('track')) assert.equal(adapted.graph.tracks.length,0);
    if (!modules.includes('note')) assert.equal(adapted.knowMeCards.length,0);
    if (!modules.includes('wiki')) assert.equal(adapted.wikiPages.length,0);
    assert(!('events' in adapted) && !('eventFolders' in adapted));
    if (!modules.includes('architecture')) assert.equal(adapted.architectureDiagrams.length,0);
  }
});

test('adapted content keeps the owner layout and resolves Track anchors to Story cards',()=>{
  const owner = customer, adapted = adapt([...SHARE_MODULES]);
  assert.deepEqual(adapted.graph.nodes.map(({x,y,width,title})=>({x,y,width,title})),owner.graph.nodes.map(({x,y,width,title})=>({x,y,width,title})));
  const projected = snapshot([...SHARE_MODULES]).content.track;
  assert.equal(listTracks(adapted.graph).length,projected.length);
  for (const track of projected) assert(adapted.graph.nodes.find(node=>node.id===track.nodeId)?.isProject);
  assert.deepEqual(adapted.knowMeCards.map(({x,y,width,height})=>({x,y,width,height})),owner.knowMeCards.map(({x,y,width,height})=>({x,y,width,height})));
  assert(adapted.wikiPages.every(page=>Array.isArray(page.tokens) && page.markdown === undefined));
  assert.equal(adapted.architectureDiagrams.length,owner.architectureDiagrams.length);
  const [diagram] = adapted.architectureDiagrams;
  assert.deepEqual([diagram.schema,diagram.rev,diagram.masked,diagram.shapes[0].link?.type],[2,0,0,'wiki'],'shared ARCH is a read-only v2 doc');
  assert.equal(adapt(['architecture']).architectureDiagrams[0].masked,1,'masked count survives adaptation');
});

test('references to ungranted modules stay unavailable in tagged WIKI pages and never leak text',()=>{
  const adapted = adapt(['wiki']);
  const page = adapted.wikiPages.find(page=>page.tag==='event');
  assert.deepEqual([page.date,page.time],['2026-01-02','10:00']);
  assert.equal(JSON.stringify(page.tokens).match(/share-unavailable/g).length,2);
  for (const text of [shareText.story,shareText.eventPerson,shareText.eventCard]) assert(!JSON.stringify(adapted).includes(text));
});
