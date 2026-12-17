import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateWorkspace, emptyWorkspace, validateWorkspace, WORKSPACE_BACKUP_LIMIT } from '../src/customers.js';
import { validateData, listTracks } from '../src/model.js';
import { IMPORT_MODULES, planCustomerImport, undoCustomerImport } from '../src/customer-import-model.js';
import { wikiLinkMarkdown, wikiReferenceHref } from '../src/wiki-references.js';
import { customerImportFixtures, fixtureCustomer, fixtureNode, fixtureNote, fixtureWorkspace } from './customer-import-fixtures.js';

const overwrite = (sourceId,id,...modules)=>({sourceId,modules,destination:{kind:'overwrite',id}});
const create = (sourceId,name,...modules)=>({sourceId,modules,destination:{kind:'new',name}});
const makeId = ()=>'new-stable-fixture';

test('selective overwrite uses the chosen stable ID, new name gets a fresh ID, and other customers and modules stay unchanged',()=>{
  const {current,source} = customerImportFixtures();
  const before = structuredClone(current), backup = structuredClone(source);
  const plan = planCustomerImport(current,source,[
    overwrite('active-echo','archived-echo','knowMe'),
    create('untouched',' Fixture Echo Copy ',...IMPORT_MODULES)
  ],makeId);
  const [active,archived,other,copy] = plan.workspace.customers;
  assert.deepEqual(active,before.customers[0],'source customer ID is never an implicit overwrite target');
  assert.deepEqual(archived,{...before.customers[1],knowMeCards:source.customers[0].knowMeCards});
  assert.deepEqual(other,before.customers[2]);
  assert.deepEqual(copy,{...backup.customers[1],name:'Fixture Echo Copy',id:makeId()},'incl. Story title, shortcut, logo, Wiki, and Architecture IDs');
  assert.deepEqual(plan.review.map(({after,modules})=>[after.id,modules]),[
    ['archived-echo',['knowMe']],[makeId(),IMPORT_MODULES]
  ]);
  assert.deepEqual(current,before); assert.deepEqual(source,backup);
  assert.deepEqual(undoCustomerImport(plan.workspace,plan.changes),before);
  plan.workspace.customers[2].name = 'Unrelated subsequent edit';
  assert.equal(undoCustomerImport(plan.workspace,plan.changes).customers[2].name,'Unrelated subsequent edit');
  archived.graph.nodes[0].x = 220;
  assert.equal(undoCustomerImport(plan.workspace,plan.changes,{allowDerivedLayout:true}).customers[1].graph.nodes[0].x,220);
  archived.shortcut = 'XX';
  assert.throws(()=>undoCustomerImport(plan.workspace,plan.changes,{allowDerivedLayout:true}),/archived-echo.*无法安全撤销/);
});

test('selection rejects unapproved, mismatched and duplicate destinations without building a partial result',()=>{
  const {current,source} = customerImportFixtures(), before = structuredClone(current);
  const approved = overwrite('active-echo','archived-echo','knowMe');
  for (const [selectors,error] of [
    [[],/至少一个工作区/],
    [[overwrite('active-echo','archived-echo')],/至少一个模块/],
    [[{...approved,destination:null}],/指定有效的同名覆盖目标/],
    [[overwrite('active-echo','untouched','knowMe')],/指定有效的同名覆盖目标/],
    [[approved,overwrite('untouched','archived-echo','story')],/同一个覆盖目标/],
    [[approved,create('untouched',' Fixture Echo ','knowMe')],/已存在/],
    [[approved,approved],/重新选择/]
  ]) {
    assert.throws(()=>planCustomerImport(current,source,selectors,makeId),error);
    assert.deepEqual(current,before);
  }
  let nextId = 0;
  assert.throws(()=>planCustomerImport(emptyWorkspace(),source,[
    create('active-echo',undefined,'knowMe'),create('untouched',undefined,'knowMe')
  ],()=>`fresh-${++nextId}`),/多个工作区/);
  assert.throws(()=>planCustomerImport(current,current,[overwrite('active-echo','active-echo','knowMe')]),/没有变化/);
  const [newCustomer] = planCustomerImport(emptyWorkspace(),source,[create('active-echo',undefined,'knowMe')],makeId).workspace.customers;
  assert.deepEqual(newCustomer.graph,{version:1,nodes:[],edges:[]});
  assert.deepEqual([newCustomer.wikiPages,newCustomer.architectureDiagrams],[[],[]]);
  assert(!Object.hasOwn(newCustomer,'events')&&!Object.hasOwn(newCustomer,'eventFolders'));
  assert.equal(newCustomer.viewInitialized,false);
  assert.equal(newCustomer.logo,source.customers[0].logo);
});

test('Story and Track split independently in v2, including shared, paused and historical boards',()=>{
  const {current,source} = customerImportFixtures();
  const [original] = current.customers, [incoming] = source.customers;
  const stories = planCustomerImport(current,source,[overwrite(incoming.id,original.id,'story')]).workspace.customers[0];
  const tracks = planCustomerImport(current,source,[overwrite(incoming.id,original.id,'track')]).workspace.customers[0];
  const storyFields = ({graph})=>graph.nodes.map(({isProject,trackPaused,legacyTrackId,workPackages,boardColumns,...story})=>story);
  const trackFields = ({graph})=>listTracks(graph,{includePaused:true}).map(({id,primary,board,paused})=>
    [id,primary.id,paused,board.status,board.workPackages,board.boardColumns]);
  assert.deepEqual(storyFields(stories),storyFields(incoming));
  assert.deepEqual(trackFields(stories),trackFields(original));
  assert.deepEqual(stories.graph.tracks,original.graph.tracks);
  assert.deepEqual(stories.wikiPages,original.wikiPages);
  assert.deepEqual(storyFields(tracks),storyFields(original));
  assert.deepEqual(tracks.graph.edges,original.graph.edges);
  assert.deepEqual(trackFields(tracks),trackFields(incoming));
  assert.deepEqual(tracks.graph.tracks,incoming.graph.tracks);
  assert.deepEqual(tracks.wikiPages,original.wikiPages);
});

test('a v1 inline Track keeps its status and identity separately from a retained or imported Story status',()=>{
  const {legacy} = customerImportFixtures();
  const source = migrateWorkspace(legacy), [incoming] = source.customers;
  const current = fixtureWorkspace({...incoming,id:'legacy-target',graph:validateData({...legacy,nodes:legacy.nodes.map(node=>
    ({...node,title:`Existing ${node.title}`,status:'未开始'}))})});
  const withTrack = planCustomerImport(current,source,[overwrite(incoming.id,'legacy-target','track')]).workspace.customers[0].graph;
  assert.equal(withTrack.version,2);
  assert.equal(withTrack.nodes[1].title,'Existing Legacy board primary'); assert.equal(withTrack.nodes[1].status,'未开始');
  const track = listTracks(withTrack)[0], legacyTrack = listTracks(incoming.graph)[0];
  assert.deepEqual(track.board,{id:'primary',primaryNodeId:'primary',status:'已完成',
    workPackages:legacyTrack.board.workPackages,boardColumns:legacyTrack.board.boardColumns});
  const withStory = planCustomerImport(current,source,[overwrite(incoming.id,'legacy-target','story')]).workspace.customers[0].graph;
  assert.equal(withStory.nodes[1].status,'已完成');
  assert.equal(listTracks(withStory)[0].board.status,'未开始');
  assert.equal(listTracks(withStory)[0].id,'primary');
  assert.deepEqual(listTracks(withStory)[0].board.workPackages,legacyTrack.board.workPackages);
  const paused = migrateWorkspace({...legacy,nodes:[legacy.nodes[0],{...legacy.nodes[1],isProject:false,trackPaused:true}]});
  const pausedGraph = planCustomerImport(current,paused,[overwrite(incoming.id,'legacy-target','track')]).workspace.customers[0].graph;
  assert.deepEqual(listTracks(pausedGraph),[]);
  assert.equal(listTracks(pausedGraph,{includePaused:true})[0].board.status,'已完成');
  const historical = structuredClone(paused);delete historical.customers[0].graph.nodes[1].trackPaused;
  assert.throws(()=>planCustomerImport(current,historical,[overwrite(incoming.id,'legacy-target','track')]),/历史 Track.*共用一个状态/);
  const saved = planCustomerImport(emptyWorkspace(),source,[create(incoming.id,undefined,'story','track')],makeId).workspace;
  assert.deepEqual(saved.customers[0].graph,source.customers[0].graph,'complete old canvas remains version 1 inside the standard workspace');
});

test('Track dependency checks use actual primary and legacy reference IDs, including paused and dormant records',()=>{
  const {current,source,legacy} = customerImportFixtures();
  const [incoming] = source.customers;
  const missingPrimary = structuredClone(current);
  missingPrimary.customers[0] = {...missingPrimary.customers[0],graph:{version:1,edges:[],
    nodes:[fixtureNode('same-title-different-id',incoming.graph.nodes[1].title)]}};
  assert.throws(()=>planCustomerImport(missingPrimary,source,[overwrite(incoming.id,'active-echo','track')]),/主节点.*\(primary\)/);
  assert.throws(()=>planCustomerImport(current,source,[create(incoming.id,'New Track only','track')],makeId),/主节点.*\(primary\)/);
  const missingPaused = structuredClone(source);
  missingPaused.customers[0].graph.nodes = missingPaused.customers[0].graph.nodes.filter(node=>node.id!=='paused');
  assert.throws(()=>planCustomerImport(current,missingPaused,[overwrite(incoming.id,'active-echo','story')]),/主节点.*\(paused\)/);
  const missingLegacyLink = structuredClone(source);
  missingLegacyLink.customers[0].graph.nodes = missingLegacyLink.customers[0].graph.nodes.filter(node=>node.id!=='root');
  missingLegacyLink.customers[0].graph.edges = []; delete missingLegacyLink.customers[0].graph.tracks[0].nodeIds;
  assert.throws(()=>planCustomerImport(current,missingLegacyLink,[overwrite(incoming.id,'active-echo','story')]),/旧关联.*\(root\)/);
  const ambiguity = structuredClone(source); ambiguity.customers[0].graph.nodes[1].legacyTrackId='track-live';
  assert.throws(()=>planCustomerImport(current,validateWorkspace(ambiguity),[overwrite(incoming.id,'active-echo','track')]),/多个 Track 使用 ID track-live/);
  const dormant = migrateWorkspace({...legacy,nodes:[legacy.nodes[0],{...legacy.nodes[1],isProject:false}]});
  assert.throws(()=>planCustomerImport(emptyWorkspace(),dormant,[create(dormant.activeCustomerId,undefined,'track')],makeId),/主节点.*\(primary\)/);
});

test('a v2 backup with legacy events imports them as tagged Wiki pages whose links and Architecture references stay live',()=>{
  const {current,source} = customerImportFixtures();
  const choices = (...modules)=>[overwrite('active-echo','active-echo',...modules)];
  const [incoming] = source.customers, [target] = current.customers;
  assert.deepEqual(incoming.wikiPages.map(({id,parentId,tag})=>[id,parentId,tag??null]),
    [['customer-page',null,null],['event-root',null,'event'],['event-wiki',null,'meeting']],'legacy events and folders become flat tagged pages');
  assert(!Object.hasOwn(incoming,'events') && !Object.hasOwn(incoming,'eventFolders'));
  assert.equal(incoming.wikiPages[1].markdown,
    [wikiLinkMarkdown('Fixture Person',wikiReferenceHref('node','person')),' and ',
      wikiLinkMarkdown('Fixture Card',wikiReferenceHref('card','track-live','card')),
      wikiLinkMarkdown('Paused Card',wikiReferenceHref('card','track-paused','card')),
      wikiLinkMarkdown('Fixture Wiki',wikiReferenceHref('page','event-wiki'))].join(''));
  const [wikiOnly] = planCustomerImport(current,source,choices('wiki')).workspace.customers;
  assert.deepEqual(wikiOnly,{...target,wikiPages:incoming.wikiPages});
  const [archOnly] = planCustomerImport(current,source,choices('architecture')).workspace.customers;
  assert.deepEqual(archOnly,{...target,architectureDiagrams:incoming.architectureDiagrams});
  assert.throws(()=>planCustomerImport(current,source,[create(incoming.id,'Architecture without Wiki','architecture')],makeId),/需要.*Wiki.*event-root/i);
  const noPage = structuredClone(source);
  noPage.customers[0].wikiPages = noPage.customers[0].wikiPages.filter(page=>page.id!=='event-root');
  noPage.customers[0].wikiPages.find(page=>page.id==='event-wiki').markdown='';
  assert.throws(()=>planCustomerImport(current,validateWorkspace(noPage),choices('wiki')),/架构图.*event-root|Architecture.*event-root/);
  const fromLegacy = planCustomerImport(emptyWorkspace(),source,[create(incoming.id,undefined,...IMPORT_MODULES)],makeId).workspace.customers[0];
  assert.deepEqual(fromLegacy.wikiPages,incoming.wikiPages,'importing the same old file always yields the same pages');
});

test('Architecture STORY / TRACK / card links require their module and keep their state',()=>{
  const {current,source} = customerImportFixtures();
  const links = [{type:'node',id:'person'},{type:'card',track:'track-live',id:'card'}];
  const withLinks = structuredClone(source);
  withLinks.customers[0].architectureDiagrams = [{schema:2,id:'linked',title:'Linked',rev:0,meta:{grid:true,snap:true,gridSize:10,defaultRoute:'orthogonal',bg:'#ffffff'},
    shapes:[{id:'a',kind:'rect',x:0,y:0,w:100,h:60,text:'A',links}],edges:[]}];
  const backup = validateWorkspace(withLinks), id = backup.customers[0].id;
  assert.throws(()=>planCustomerImport(emptyWorkspace(),backup,[create(id,'Arch only','architecture')],makeId),/STORY|TRACK|Story|Track/);
  const all = planCustomerImport(emptyWorkspace(),backup,[create(id,'All',...IMPORT_MODULES)],makeId).workspace.customers[0];
  assert.deepEqual(all.architectureDiagrams[0].shapes[0].links,links);
  const missing = structuredClone(withLinks);
  missing.customers[0].architectureDiagrams[0].shapes[0].links = [{type:'card',track:'track-live',id:'no-such-card'}];
  const kept = planCustomerImport(emptyWorkspace(),validateWorkspace(missing),[create(id,'Missing',...IMPORT_MODULES)],makeId).workspace.customers[0];
  assert.equal(kept.architectureDiagrams[0].shapes[0].links[0].id,'no-such-card','an already broken link stays as it was');
});

test('combined import enforces the 5 MiB UTF-8 limit, even when both input workspaces fit',()=>{
  const notes = Array.from({length:100},(_,i)=>({...fixtureNote(`Note ${i}`),id:`note-${i}`,content:'字'.repeat(10000)}));
  const current = fixtureWorkspace({...fixtureCustomer('before','Large fixture','Before'),knowMeCards:notes});
  const backup = fixtureWorkspace({...fixtureCustomer('after','Another fixture','After'),knowMeCards:notes});
  for (const input of [current,backup]) assert(Buffer.byteLength(JSON.stringify(input,null,2))<WORKSPACE_BACKUP_LIMIT);
  assert.throws(()=>planCustomerImport(current,backup,[create('after',undefined,'knowMe')],makeId),/超过 5 MB/);
  assert.equal(current.customers.length,1);
});
