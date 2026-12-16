import assert from 'node:assert/strict';
import test from 'node:test';
import { projectSharedCustomer } from '../server/share-projection.js';
import { serializeWorkspace, validateWorkspace, WORKSPACE_WRITER_VERSION } from '../src/customers.js';
import { adaptSharedCustomer } from '../src/shared-adapter.js';
import { moveWikiPage, setWikiTag, taggedWiki, validateWikiPages, writeWikiPage } from '../src/wiki-model.js';
import { wikiReferenceHref } from '../src/wiki-references.js';
import { sharingWorkspace, sourceIds } from './share-fixtures.js';

const at = '2026-03-17T02:03:04.567Z', later = new Date('2026-04-01T00:00:00.000Z');
const page = (id,fields={}) => ({id,parentId:null,title:id,markdown:'',createdAt:at,updatedAt:at,...fields});

test('tag, date and time are validated; legacy pages without them stay unchanged',()=>{
  const legacy = page('legacy');
  assert.deepEqual(validateWikiPages([legacy]),[legacy]);
  assert.deepEqual(validateWikiPages([page('n',{tag:null,date:null,time:null})]),[page('n')]);
  const tagged = page('m',{tag:'meeting',date:'2026-02-28',time:'09:30'});
  assert.deepEqual(validateWikiPages([tagged]),[tagged]);
  assert.deepEqual(validateWikiPages([page('kept',{date:'2026-02-28'})]),[page('kept',{date:'2026-02-28'})],'untagged date survives');
  for (const bad of [{tag:'todo',date:'2026-01-01'},{tag:'meeting'},{tag:'event',date:'2026-02-30'},{tag:'event',date:'2026-1-01'},
    {tag:'event',date:'2026-01-01',time:'24:00'},{time:'10:00'},{tag:'Meeting',date:'2026-01-01'}])
    assert.throws(()=>validateWikiPages([page('x',bad)]),undefined,JSON.stringify(bad));
  assert.throws(()=>validateWikiPages([page('x',{order:1})]),'unknown fields stay rejected');
  assert.throws(()=>validateWikiPages([page('p',{tag:'event',date:'2026-01-01'}),page('c',{parentId:'p'})]),/子页面|subpages/i);
  assert.throws(()=>validateWikiPages([page('p'),page('c',{parentId:'p',tag:'event',date:'2026-01-01'})]),/顶层|top level/i);
  const workspace = sharingWorkspace();
  workspace.customers[0].wikiPages.push(page('w-tag',{tag:'incident',date:'2026-02-02',time:'08:00'}));
  assert.deepEqual(validateWorkspace(JSON.parse(serializeWorkspace(workspace))).customers[0].wikiPages.at(-1),
    page('w-tag',{tag:'incident',date:'2026-02-02',time:'08:00'}),'the server round-trip keeps the new fields');
  workspace.customers[0].wikiPages.at(-1).tag = 'todo';
  assert.throws(()=>validateWorkspace(workspace),'the server rejects an invalid tag');
  assert.ok(!['wiki-v1','wiki-v2'].includes(WORKSPACE_WRITER_VERSION),'old cached clients (wiki-v2, still writing EVENT) are refused with 409 workspace_conflict');
});

test('tagging lifts a page to the top level, untagging keeps its date and pages with children cannot be tagged',()=>{
  const pages = validateWikiPages([page('a'),page('a1',{parentId:'a'}),page('b'),page('b1',{parentId:'b'}),page('leaf',{parentId:'b1'})]);
  assert.throws(()=>setWikiTag(pages,'a',{tag:'meeting',date:'2026-01-01'}),/子页面|subpages/i);
  assert.throws(()=>setWikiTag(pages,'leaf',{tag:'meeting'}),'a tag needs a date');
  const tagged = setWikiTag(pages,'leaf',{tag:'meeting',date:'2026-01-02',time:'10:00'},later);
  const leaf = tagged.find(item=>item.id==='leaf');
  assert.deepEqual([leaf.parentId,leaf.tag,leaf.date,leaf.time,leaf.updatedAt],[null,'meeting','2026-01-02','10:00',later.toISOString()]);
  assert.throws(()=>moveWikiPage(tagged,'a1',{targetId:'leaf'}),/子页面|subpages/i,'tagged pages cannot get children');
  const untagged = moveWikiPage(tagged,'leaf',{targetId:'a'});
  const moved = untagged.find(item=>item.id==='leaf');
  assert.deepEqual([moved.parentId,moved.tag,moved.date,moved.time],['a',undefined,'2026-01-02','10:00']);
  const cleared = setWikiTag(tagged,'leaf',{tag:null});
  assert.deepEqual(['tag','date','time'].map(key=>cleared.find(item=>item.id==='leaf')[key]),[undefined,'2026-01-02','10:00']);
  const created = writeWikiPage(pages,{id:'new',parentId:'a',afterId:'a1',title:'New',markdown:'',tag:'event',date:'2026-05-05'},later);
  assert.deepEqual(created.at(-1).parentId,null,'a tagged page is always created at the top level');
  assert.throws(()=>writeWikiPage(pages,{id:'new',title:'New',markdown:'',tag:'event'}));
});

test('tagged pages group by tag and year in date then time order, and are indexed by date',()=>{
  const {groups,byDate,siblings} = taggedWiki(validateWikiPages([page('old',{tag:'meeting',date:'2025-03-01'}),
    page('am',{tag:'meeting',date:'2026-01-10',time:'09:00'}),page('pm',{tag:'meeting',date:'2026-01-10',time:'14:00'}),
    page('i',{tag:'incident',date:'2026-02-02'}),page('plain',{date:'2026-01-10'})]));
  assert.deepEqual(groups.map(({tag,count,years})=>[tag,count,years.map(({year,pages})=>[year,pages.map(item=>item.id)])]),[
    ['meeting',3,[['2026',['pm','am']],['2025',['old']]]],['event',0,[]],['incident',1,[['2026',['i']]]]]);
  assert.deepEqual(byDate.get('2026-01-10').map(item=>item.id),['pm','am'],'untagged pages never appear on the calendar index');
  assert.deepEqual(siblings('meeting').map(item=>item.id),['pm','am','old']);
});

test('shares pass tag, date and time through without timestamps and mask every unresolvable reference',()=>{
  const workspace = sharingWorkspace(), customer = workspace.customers[0];
  const hrefs = {node:wikiReferenceHref('node',sourceIds.person),track:wikiReferenceHref('track',sourceIds.track),
    card:wikiReferenceHref('card',sourceIds.track,sourceIds.card),paused:wikiReferenceHref('track','paused-primary'),
    missing:wikiReferenceHref('node','no-such-node'),page:wikiReferenceHref('page','gone-page')};
  customer.wikiPages.push(page('tagged',{tag:'event',date:'2026-02-03',time:'07:15',
    markdown:Object.entries(hrefs).map(([label,href])=>`[secret-${label}](<${href}>)`).join('\n\n')}));
  const snapshot = modules => ({id:'s',version:1,name:customer.name,owner:'o',modules,...projectSharedCustomer(validateWorkspace(workspace).customers[0],modules,'s')});
  const shared = snapshot(['wiki']), tagged = shared.content.wiki.at(-1);
  assert.deepEqual(Object.keys(tagged).sort(),['date','id','parentId','tag','time','title','tokens']);
  assert.deepEqual([tagged.tag,tagged.date,tagged.time],['event','2026-02-03','07:15']);
  assert(shared.content.wiki.every(item=>!('updatedAt' in item) && !('createdAt' in item)));
  assert.deepEqual(shared.content.wiki.slice(0,-1).filter(item=>'tag' in item).map(item=>item.title),['Root Event'],'only the migrated legacy event is tagged');
  const masked = modules => JSON.stringify(snapshot(modules).content.wiki.at(-1).tokens);
  const wikiOnly = masked(['wiki']);
  assert(!/secret-/.test(wikiOnly),'no STORY/TRACK grant: every label is masked');
  assert.equal(wikiOnly.match(/share-unavailable/g).length,6);
  const granted = masked(['wiki','story','track']);
  assert.equal(granted.match(/share-unavailable/g).length,3,'paused track, missing node and invisible page stay masked');
  assert(!/Not on the active shared board/.test(granted),'paused track title never leaks');
  const adapted = adaptSharedCustomer(snapshot(['wiki']));
  assert.deepEqual(adapted.wikiPages.at(-1),{...adapted.wikiPages.at(-1),tag:'event',date:'2026-02-03',time:'07:15'});
  assert.equal(adaptSharedCustomer(snapshot(['story'])).wikiPages.length,0,'no WIKI bit, no pages');
  const forged = adaptSharedCustomer({...shared,content:{wiki:[{id:'f',parentId:null,title:'F',tokens:[],tag:'todo',date:'bad',time:'x',updatedAt:at}]}});
  assert.deepEqual(forged.wikiPages,[{id:'f',parentId:null,title:'F',tokens:[]}]);
});
