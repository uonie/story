import assert from 'node:assert/strict';
import test from 'node:test';
import { addCustomer, emptyWorkspace, migrateWorkspace, serializeCustomerBackup, serializeWorkspace, validateWorkspace } from '../src/customers.js';
import { planCustomerImport, restoreMissingWiki, undoCustomerImport } from '../src/customer-import-model.js';
import { markdownLinkHrefs } from '../src/event-markdown.js';
import { wikiHeadingEntries, wikiLinkMarkdown } from '../src/wiki-markdown.js';
import { deleteWikiPage, indexWiki, moveWikiPage, validateWikiPages, writeWikiPage } from '../src/wiki-model.js';
import { parseWikiReference, wikiMentionIndex, wikiReferenceHref } from '../src/wiki-references.js';
import { fixtureCustomer, fixtureNode, fixtureWorkspace } from './customer-import-fixtures.js';

const createdAt = '2026-03-17T02:03:04.567Z';
const page = (id,parentId=null,markdown='')=>({id,parentId,title:id,markdown,createdAt,updatedAt:createdAt});
const selection = (sourceId,id,...modules)=>[{sourceId,destination:{kind:'overwrite',id},modules}];

test('only actual title or Markdown saves change page timestamps; hierarchy operations retain content and promote direct children on delete',()=>{
  const first = writeWikiPage([], {id:'root',title:' Root ',markdown:'First\r\nline'},new Date(createdAt));
  assert.deepEqual(first,[{...page('root',null,'First\nline'),title:'Root'}]);
  assert.equal(writeWikiPage(first,{id:'root',title:'Root',markdown:'First\nline'},new Date()),first);
  const updatedAt = '2026-03-18T02:03:04.567Z';
  const renamed = writeWikiPage(first,{id:'root',title:'Renamed',markdown:'First\nline'},new Date(updatedAt));
  assert.deepEqual(renamed[0],{...first[0],title:'Renamed',updatedAt});
  const original = validateWikiPages([...renamed,page('child','root'),page('grandchild','child'),page('other')]);
  const inside = moveWikiPage(original,'root',{targetId:'other'});
  assert.deepEqual(indexWiki(inside).ancestors('grandchild').map(item=>item.id),['other','root','child']);
  assert.throws(()=>moveWikiPage(inside,'root',{targetId:'grandchild',position:'after'}),/自身或后代/);
  assert.throws(()=>moveWikiPage(inside,'root',{targetId:'root'}),/自身或后代/);
  const up = moveWikiPage(inside,'root',{targetId:'other',position:'before'});
  assert.deepEqual(indexWiki(up).children().map(item=>item.id),['root','other']);
  assert.equal(moveWikiPage(up,'root',{targetId:'other',position:'before'}),up);
  const next = deleteWikiPage(up,'root');
  assert.deepEqual(indexWiki(next).children().map(item=>item.id),['child','other']);
  assert.equal(indexWiki(next).children('child')[0].parentId,'child');
  assert.deepEqual(up.find(item=>item.id==='root'),renamed[0],'structural moves do not update timestamps');
});

test('workspace rejects malformed Wiki pages without treating them as empty or modifying another customer',()=>{
  const good = fixtureWorkspace({...fixtureCustomer('a','Wiki A','A'),wikiPages:[page('root'),page('child','root')]},
    {...fixtureCustomer('b','Wiki B','B'),wikiPages:[page('root')]});
  assert.deepEqual(JSON.parse(serializeWorkspace(good)),good);
  assert.deepEqual(JSON.parse(serializeCustomerBackup(good,'b')).customers,[good.customers[1]]);
  const before = structuredClone(good);
  for (const corrupt of [
    null,[page('root'),page('root')],[page('alone','missing')],[page('loop','loop')],
    [{...page('root'),updatedAt:'2026-02-31T02:03:04.567Z'}],[{...page('root'),updatedAt:'2025-03-17T02:03:04.567Z'}],
    [{...page('root'),title:'two\nlines'}],[page('root',null,'x\0')],[page('root',null,'x'.repeat(200_001))],
    Array.from({length:17},(_,i)=>page(`level-${i}`,i ? `level-${i-1}` : null))
  ]) {
    const invalid = structuredClone(good); invalid.customers[0].wikiPages = corrupt;
    assert.throws(()=>validateWorkspace(invalid),/Wiki|标题|自身或后代/);
    assert.deepEqual(good,before);
  }
  assert.deepEqual(addCustomer(good,'Fresh','fresh').customers.at(-1).wikiPages,[]);
  assert.equal(migrateWorkspace({version:1,nodes:[],edges:[]}).customers[0].wikiPages,undefined);
});

test('mentions use stable IDs and exact board membership, not titles or historical tracks; Markdown links and headings round trip',()=>{
  const graph = fixtureWorkspace(fixtureCustomer('only','Wiki','Board')).customers[0].graph;
  graph.nodes.push(fixtureNode('person-2',graph.nodes.find(({id})=>id==='person').title));
  const refs = wikiMentionIndex(graph), first = refs.get(wikiReferenceHref('node','person'));
  const other = refs.get(wikiReferenceHref('node','person-2'));
  assert.equal(first.label,other.label);
  assert.notEqual(first.href,other.href);
  assert.equal(first.context,'Board Story');
  assert.equal(refs.get(wikiReferenceHref('card','track-live','card')).context,'Board Track primary / Board live sprint');
  for (const href of [wikiReferenceHref('card','track-paused','card'),wikiReferenceHref('card','track-live','lane'),wikiReferenceHref('track','history-inline')]) {
    assert.equal(refs.has(href),false);
  }
  graph.nodes[1].legacyTrackId = 'track-live';
  assert(!wikiMentionIndex(graph).has(wikiReferenceHref('track','track-live')),'an ambiguous track ID cannot select the first board');
  const href = wikiReferenceHref('page','真实 (page)/#');
  const link = wikiLinkMarkdown('Text [label] <b>',href);
  assert.deepEqual([...markdownLinkHrefs(`${link}\n\n\`\`\`\n${wikiLinkMarkdown('literal',first.href)}\n\`\`\``)],[href]);
  assert.deepEqual(parseWikiReference(href),{kind:'page',ids:['真实 (page)/#'],href});
  assert.equal(parseWikiReference('udon-wiki:card:broken%'),null);
  assert.deepEqual(wikiHeadingEntries(['Title','Title','Title-2','你好']).map(item=>item.href),['#title','#title-2','#title-2-2','#%E4%BD%A0%E5%A5%BD']);
});

test('selective Wiki import preserves other modules and undo; legacy omission and foreign reference collisions are not silently applied',()=>{
  const target = fixtureCustomer('target','Shared','Target'), source = fixtureCustomer('source','Shared','Source');
  target.wikiPages = [page('retained')];
  for (const customer of [target,source]) { delete customer.events; delete customer.eventFolders; }
  source.wikiPages = [page('incoming',null,wikiLinkMarkdown('Person',wikiReferenceHref('node','person')))];
  const before = fixtureWorkspace(target), backup = fixtureWorkspace(source);
  assert.throws(()=>planCustomerImport(before,backup,selection('source','target','wiki')),/错误连接到 ID person/);
  const together = planCustomerImport(before,backup,selection('source','target','wiki','story'));
  assert.deepEqual(together.workspace.customers[0].wikiPages,source.wikiPages);
  assert.deepEqual(together.workspace.customers[0].architectureDiagrams,before.customers[0].architectureDiagrams);
  assert.deepEqual(undoCustomerImport(together.workspace,together.changes),before);
  const copy = planCustomerImport(emptyWorkspace(),backup,[{sourceId:'source',destination:{kind:'new'},modules:['wiki']}],()=> 'copied');
  assert.deepEqual(copy.workspace.customers[0].wikiPages,source.wikiPages);
  assert.equal(wikiMentionIndex(copy.workspace.customers[0].graph).size,0,'Wiki-only copies may carry unavailable references, never the source account graph');
  const partial = structuredClone(backup); delete partial.customers[0].wikiPages;
  assert.throws(()=>planCustomerImport(before,partial,selection('source','target','wiki')),/没有 Wiki/);
  const oldSameId = structuredClone(before); delete oldSameId.customers[0].wikiPages;
  assert.deepEqual(restoreMissingWiki(before,oldSameId),before);
  assert.throws(()=>restoreMissingWiki(before,partial),/移除含有 Wiki/);
  const legacy = migrateWorkspace({version:1,nodes:[],edges:[]});
  const active = fixtureWorkspace({...target,id:legacy.activeCustomerId});
  assert.deepEqual(restoreMissingWiki(active,legacy,{legacy:true}).customers[0].wikiPages,target.wikiPages);
  const archived = fixtureWorkspace({...target,id:legacy.activeCustomerId,archived:true});
  assert.throws(()=>restoreMissingWiki(archived,legacy,{legacy:true}),/移除含有 Wiki/,'the synthetic v1 migration ID is not a customer identity');
  const explicitlyEmpty = fixtureWorkspace({...source,wikiPages:[]});
  const onlyWiki = planCustomerImport(before,explicitlyEmpty,selection('source','target','wiki'));
  assert.deepEqual(onlyWiki.workspace.customers[0],{...before.customers[0],wikiPages:[]});
});
