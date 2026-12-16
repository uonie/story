import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectSharedCustomer } from '../server/share-projection.js';
import { wikiReferenceHref } from '../src/wiki-references.js';
import { fixtureCustomerId, sharingWorkspace, shareText, sourceIds } from './share-fixtures.js';

const customer = sharingWorkspace().customers[0];
const project = (...modules) => projectSharedCustomer(customer,modules,'fixture-share');
const has = (object,text) => JSON.stringify(object).includes(text);
const exclude = (object,...texts) => { for (const text of texts) assert(!has(object,text),`projection exposed ${text}`); };

test('TRACK and STORY have disjoint allowlists for both inline and independent boards',()=>{
  const track = project('track'), story = project('story');
  assert.deepEqual(Object.keys(track.content),['track']);
  assert.deepEqual(track.content.track.map(board=>[board.title,board.status]),[['Inline project','进行中'],['Independent project','有风险']]);
  for (const text of [shareText.inline,shareText.independent,'Card comment text','Release sprint']) assert(has(track,text));
  exclude(track,fixtureCustomerId,...Object.values(sourceIds),shareText.story,shareText.person,shareText.personDetail,shareText.owner,'Only Story subtitle',
    shareText.note,'Hidden paused board body','primaryNodeId','nodeIds','private-comment-id','edges');
  assert.deepEqual(Object.keys(story.content),['story']);
  assert(has(story,shareText.story));
  assert.equal(story.content.story.edges[0].target,story.content.story.nodes[2].id);
  exclude(story,shareText.inline,shareText.independent,'boardColumns','workPackages','tracks','legacyTrackId',shareText.note);
});

test('WIKI keeps real Markdown structure but never serializes ungranted automatic references',()=>{
  const wiki = project('wiki');
  exclude(wiki,shareText.wikiPerson,shareText.wikiCard,...Object.values(sourceIds),'Hidden definition title',shareText.person);
  const [root,child] = wiki.content.wiki;
  assert.deepEqual(root.tokens[0],{type:'heading',depth:1,tokens:[{type:'text',text:shareText.wiki}]});
  assert.equal(root.tokens.filter(token=>token.tokens?.[0]?.type==='share-unavailable').length,2);
  assert.equal(child.parentId,root.id);
  assert(has(wiki,wikiReferenceHref('page',child.id)));
  assert(has(wiki,'https://example.invalid/fixture'));
  assert(has(wiki,'Manual examples remain'));
  exclude(wiki,'Embedded automatic label');
  const both = project('wiki','track');
  assert(has(both, wikiReferenceHref('card', both.content.track[1].id,both.content.track[1].workPackages[1].id)));
  exclude(both,shareText.wikiPerson,shareText.wikiCard,shareText.person);
});

test('legacy EVENT records are WIKI pages: WIKI shows tagged pages, masks ungranted labels, and ARCHITECTURE links only to visible pages',()=>{
  const [wiki,arch] = [project('wiki'),project('architecture')];
  const tagged = wiki.content.wiki.find(page=>page.tag==='event');
  assert.deepEqual([tagged.title,tagged.date,tagged.time,tagged.parentId],['Root Event','2026-01-02','10:00',null]);
  assert.equal(wiki.content.wiki.length,3,'WIKI sees every page, tagged or not');
  assert.equal(JSON.stringify(tagged.tokens).match(/share-unavailable/g).length,2);
  assert(has(tagged,shareText.event));
  exclude(wiki,shareText.eventPerson,shareText.eventCard,...Object.values(sourceIds),'event-folder','Fixture Folder');
  assert(!('event' in wiki.content));
  exclude(arch,sourceIds.event,'eventId',shareText.event);
  exclude(arch,'"entry"','"db"','"edge"','"arch"','"v1"','"rev"');
  const [diagram] = arch.content.architecture;
  assert.equal(diagram.schema,2,'v1 diagrams are projected as migrated v2 docs');
  assert.equal(diagram.shapes[0].text,shareText.architecture);
  assert.equal(diagram.masked,1,'the WIKI link is masked when WIKI is not granted');
  assert(!('link' in diagram.shapes[0]));
  assert.deepEqual(diagram.edges[0].src,{id:diagram.shapes[0].id});
  const all = project('story','track','wiki','architecture','note');
  const {story,track,wiki:pages,architecture,note} = all.content;
  const page = pages.find(page=>page.tag==='event'), json = JSON.stringify(page.tokens);
  assert(json.includes(wikiReferenceHref('node',story.nodes[2].id)));
  assert(json.includes(wikiReferenceHref('card',track[0].id,track[0].workPackages[1].id)));
  for (const board of track) assert(story.nodes.some(node=>node.id===board.nodeId),'TRACK links to its aliased Story node only when STORY is granted');
  assert(project('track').content.track.every(board=>!('nodeId' in board)));
  assert.deepEqual(architecture[0].shapes[0].link,{type:'wiki',id:page.id},'ARCHITECTURE opens the tagged WIKI page through its share alias');
  assert.equal(architecture[0].masked,0);
  assert(!('link' in architecture[0].shapes[1]));
  assert.equal(note[0].content,shareText.note);
  exclude(all,shareText.eventPerson,shareText.eventCard,...Object.values(sourceIds));
});

test('ARCH v2 projection aliases every id, keeps only visible WIKI links and reports the masked count',()=>{
  const pageId = customer.wikiPages[0].id;
  const doc = {schema:2,id:'secret-doc',title:'V2 fixture',rev:7,meta:{grid:true,snap:true,gridSize:10,defaultRoute:'orthogonal',bg:'#ffffff'},
    shapes:[{id:'secret-group',kind:'group',x:0,y:0,w:400,h:300,text:'Group'},
      {id:'secret-a',kind:'cloud.app1',x:10,y:10,w:100,h:60,text:'A',parent:'secret-group',link:{type:'wiki',id:pageId}},
      {id:'secret-b',kind:'cloud.db1',x:200,y:10,w:100,h:60,text:'B',link:{type:'wiki',id:'secret-missing-page'}}],
    edges:[{id:'secret-edge',src:{id:'secret-a'},tgt:{id:'secret-b'},route:'orthogonal',points:[{x:1,y:2}],label:'calls'},
      {id:'secret-free',src:{id:'secret-b'},tgt:{x:500,y:5},route:'straight',points:[]}],
    v1:{id:'secret-doc',title:'V1 backup secret',nodes:[],edges:[]}};
  const source = {...customer,architectureDiagrams:[doc]};
  const only = projectSharedCustomer(source,['architecture'],'fixture-share');
  const both = projectSharedCustomer(source,['architecture','wiki'],'fixture-share');
  for (const view of [only,both]) exclude(view.content.architecture,'secret-','V1 backup','"rev"','"v1"');
  const [a,b] = [only.content.architecture[0],both.content.architecture[0]];
  assert.equal(a.masked,2,'both links are masked without WIKI');
  assert.equal(b.masked,1,'only the missing page stays masked with WIKI');
  assert.deepEqual(b.shapes[1].link,{type:'wiki',id:both.content.wiki.find(page=>page.title===customer.wikiPages[0].title).id});
  assert.equal(b.shapes[1].parent,b.shapes[0].id);
  assert.deepEqual(b.edges[0].src,{id:b.shapes[1].id});
  assert.deepEqual(b.edges[1].tgt,{x:500,y:5});
  assert.equal(b.edges[0].label,'calls');
});