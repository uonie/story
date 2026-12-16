import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateLegacyEvents, planLegacyEvents } from '../src/wiki-migrate.js';
import { WIKI_PAGE_LIMIT, WIKI_TEXT_LIMIT, WIKI_TITLE_LIMIT } from '../src/wiki-model.js';
import { WIKI_UNRESOLVED_CARD, parseWikiReference, retargetWikiCards, wikiLinkMarkdown, wikiReferenceHref } from '../src/wiki-references.js';
import { shareMask, shareModules, SHARE_MODULES } from '../src/share-modules.js';

const event = (id,extra={}) => ({id,date:'2026-03-17',time:'',type:'event',title:`Event ${id}`,body:[],...extra});
const wikiPage = id => ({id,parentId:null,title:`Page ${id}`,markdown:'',createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'});
const hrefs = markdown => [...markdown.matchAll(/\]\(<([^>]+)>\)/g)].map(match=>parseWikiReference(match[1]));

test('every legacy body part becomes the same Markdown an @ mention would insert',()=>{
  const customer = {id:'c',wikiPages:[wikiPage('w')],eventFolders:[{id:'f',name:'Folder'}],events:[
    event('e1',{type:'meeting',time:'09:30',folderId:'f',wikiParentId:'w',wikiOrder:2,body:[
      {type:'text',text:'Intro **bold**\r\n'},
      {type:'person',nodeId:'n1',label:'Ann [lead]'},
      {type:'text',text:' and '},
      {type:'page',eventId:'e2',label:'Follow up'},
      {type:'workCard',trackId:'t1',cardId:'k1',label:'Card  one'},
      {type:'workCard',trackId:'t2',cardId:'k2',label:'Gone',unavailable:true}
    ]}),
    event('e2',{type:'incident'})
  ]};
  const {customer:result,report} = planLegacyEvents(customer);
  assert(!('events' in result) && !('eventFolders' in result));
  assert.deepEqual(result.wikiPages.map(page=>page.id),['w','e1','e2'],'converted pages follow existing pages in EVENT order');
  const [,first,second] = result.wikiPages;
  assert.deepEqual(first,{id:'e1',parentId:null,title:'Event e1',createdAt:'2026-03-17T00:00:00.000Z',updatedAt:'2026-03-17T00:00:00.000Z',
    tag:'meeting',date:'2026-03-17',time:'09:30',markdown:'Intro **bold**\n'+wikiLinkMarkdown('Ann [lead]',wikiReferenceHref('node','n1'))+' and '+
      wikiLinkMarkdown('Follow up',wikiReferenceHref('page','e2'))+wikiLinkMarkdown('Card  one',wikiReferenceHref('card','t1','k1'))+
      wikiLinkMarkdown('Gone',wikiReferenceHref('card','t2','k2'))});
  assert.equal(second.tag,'incident');assert(!('time' in second),'an empty time is omitted');
  assert.deepEqual(hrefs(first.markdown).map(ref=>ref.kind),['node','page','card','card'],'every reference part stays a resolvable link shape');
  assert.deepEqual(report.links,{expected:4,actual:4});
  assert.equal(report.folders,1);
});

test('blank and overlong titles keep every character',()=>{
  const long = 'x'.repeat(WIKI_TITLE_LIMIT+20);
  const pages = migrateLegacyEvents({events:[event('a',{title:'   ',date:'2026-02-03'}),event('b',{title:long})]}).wikiPages;
  assert.equal(pages[0].title,'2026-02-03');
  assert.equal(pages[1].title.length,WIKI_TITLE_LIMIT);assert(pages[1].title.endsWith('…'));
  assert(pages[1].markdown.startsWith(`${long}\n\n`),'the full title opens the page body');
});

test('colliding or invalid IDs are remapped and every reference follows, while dangling links stay dangling',()=>{
  const bad = ' padded ';
  const customer = {wikiPages:[wikiPage('dup'),wikiPage('taken')],events:[
    event('dup',{body:[{type:'page',eventId:bad,label:'to padded'},{type:'page',eventId:'gone',label:'missing'},
      {type:'page',eventId:'taken',label:'collides with an unrelated page'}]}),
    event(bad,{body:[{type:'page',eventId:'dup',label:'back'}]})
  ],architectureDiagrams:[{id:'d',nodes:[{id:'n1',eventId:'dup'},{id:'n2',eventId:bad},{id:'n3',eventId:'gone'},{id:'n4',eventId:'taken'},{id:'n5'}]}]};
  const before = structuredClone(customer);
  const {customer:result,report} = planLegacyEvents(customer);
  assert.deepEqual(customer,before,'the input is not mutated');
  assert.deepEqual(report.remapped,[{from:'dup',to:'event-1'},{from:bad,to:'event-2'}]);
  assert.deepEqual(report.unresolved,[{from:'taken',to:'missing-event-1'}]);
  const pages = new Map(result.wikiPages.map(page=>[page.id,page]));
  assert.deepEqual([...pages.keys()],['dup','taken','event-1','event-2']);
  assert.deepEqual(hrefs(pages.get('event-1').markdown).map(ref=>ref.ids[0]),['event-2','gone','missing-event-1']);
  assert.deepEqual(hrefs(pages.get('event-2').markdown).map(ref=>ref.ids[0]),['event-1']);
  assert.deepEqual(result.architectureDiagrams[0].nodes,[{id:'n1',eventId:'event-1'},{id:'n2',eventId:'event-2'},
    {id:'n3',eventId:'gone'},{id:'n4',eventId:'missing-event-1'},{id:'n5'}],'ARCH links follow remaps; dangling links never bind to an existing page');
  assert.deepEqual(report.architecture,{linked:4,resolved:2,dangling:1,detached:1});
});

test('conversion is deterministic and idempotent',()=>{
  const customer = {id:'c',events:[event('a',{body:[{type:'person',nodeId:'n',label:'N'}]})],eventFolders:[]};
  const once = migrateLegacyEvents(customer);
  assert.deepEqual(migrateLegacyEvents(structuredClone(customer)),once);
  assert.equal(migrateLegacyEvents(once),once,'new-format customers pass through unchanged');
  assert.deepEqual(migrateLegacyEvents({id:'c',events:[],eventFolders:[]}),{id:'c'},'empty legacy fields are simply dropped');
});

test('conversion fails loudly instead of truncating or dropping records',()=>{
  const pages = Array.from({length:WIKI_PAGE_LIMIT},(_,index)=>wikiPage(`p${index}`));
  assert.throws(()=>migrateLegacyEvents({wikiPages:pages,events:[event('a')]}),new RegExp(String(WIKI_PAGE_LIMIT)));
  assert.throws(()=>migrateLegacyEvents({events:[event('a',{body:[{type:'text',text:'x'.repeat(WIKI_TEXT_LIMIT+1)}]})]}),new RegExp(String(WIKI_TEXT_LIMIT)));
  for (const broken of [event('a',{type:'party'}),event('a',{body:[{type:'video'}]}),{...event('a'),extra:1}])
    assert.throws(()=>migrateLegacyEvents({events:[broken]}),/EVENT/);
  assert.throws(()=>migrateLegacyEvents({events:[event('a'),event('a')]}),/EVENT/,'duplicate event IDs are rejected');
});

test('lane transfers retarget Wiki card links like EVENT used to',()=>{
  const link = (track,card) => wikiLinkMarkdown(card,wikiReferenceHref('card',track,card));
  const pages = [{...wikiPage('a'),markdown:`${link('src','moved')} ${link('src','stays')} ${link('dst','moved')} ${link('other','moved')}`},wikiPage('b')];
  const next = retargetWikiCards(pages,'src','dst',new Set(['moved']));
  assert.equal(next[1],pages[1]);
  assert.deepEqual(hrefs(next[0].markdown).map(ref=>ref?.ids ?? null),[['dst','moved'],['src','stays'],null,['other','moved']]);
  assert(next[0].markdown.includes(`(<${WIKI_UNRESOLVED_CARD}>)`),'a link that was dangling in the target track stays unresolved');
  assert.equal(retargetWikiCards(pages,'x','y',new Set(['moved'])),pages,'no change keeps identity');
});

test('share modules drop the EVENT bit and five modules count as all',()=>{
  assert.deepEqual(SHARE_MODULES,['story','track','note','wiki','architecture']);
  assert.equal(shareMask(['event']),null);assert.equal(shareMask(['wiki','event']),null);
  assert.equal(shareMask(SHARE_MODULES),47);
  const migrate = mask => mask & ~16;
  assert.deepEqual([migrate(63),migrate(24),migrate(8)],[47,8,8]);
  assert.deepEqual(shareModules(63),SHARE_MODULES,'a stale EVENT bit is ignored');
  assert.deepEqual(shareModules(16),[]);
});
