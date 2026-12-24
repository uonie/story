import assert from 'node:assert/strict';
import { DEFAULT_VIEWPORT, validateWorkspace } from '../src/customers.js';
import { fixtureCustomer, fixtureNode } from './customer-import-fixtures.js';
import { wikiReferenceHref } from '../src/wiki-references.js';

const customerId = 'wiki-fixture', peerId = 'wiki-peer', q = JSON.stringify;
const page = id=>`[data-wiki-page=${q(id)}]`, row = id=>`[data-wiki-row=${q(id)}]`;
const title = '.wiki-title-input', body = '#wiki-markdown-source', save = '[data-wiki-save]', picker = '.wiki-picker input';
const readingTitle = '.wiki-page-heading h2';
const stamp = '2026-03-17T00:00:00.000Z';
const wiki = (id,fields)=>({id,parentId:null,title:id,markdown:'',createdAt:stamp,updatedAt:stamp,...fields});

// Calendar look inside a WIKI host: today (plain, then selected), one-line head, list, folded head. Restores fold and selection.
const calendarDesignFn = `async root=>{const s=root.querySelector('.wiki-calendar-slot'),q=x=>s.querySelector(x),fold=q('.wiki-cal-fold');
  const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),cs=(e,p)=>getComputedStyle(e,p),r=e=>e.getBoundingClientRect();
  const shown=e=>r(e).height>0&&cs(e).display!=='none',day=()=>q('.wiki-cal-day[aria-current=date]');
  const foldInfo=()=>({text:fold.textContent.trim(),label:fold.getAttribute('aria-label'),title:fold.title,expanded:fold.getAttribute('aria-expanded')});
  const wasFolded=s.dataset.folded==='true';
  if(wasFolded){fold.click();await frame();}
  q('.wiki-cal-today').click();await frame();
  if(day().getAttribute('aria-pressed')==='true'){day().click();await frame();}
  const look=()=>{const d=day(),n=d.querySelector('.wiki-cal-number'),c=cs(n),a=cs(n,'::after'),dr=r(d),nr=r(n),w=parseFloat(a.width),h=parseFloat(a.height);
    const left=nr.left+parseFloat(a.left)+parseFloat(a.marginLeft),bottom=nr.bottom-parseFloat(a.bottom),top=bottom-h;
    return{bg:c.backgroundColor,color:c.color,weight:c.fontWeight,ring:c.boxShadow,cell:cs(d).backgroundColor,line:[a.content,w,h,a.backgroundColor],
      centred:Math.abs(left+w/2-(nr.left+nr.width/2))<=0.5,below:top>=nr.bottom-2,
      inside:left>=dr.left-0.5&&left+w<=dr.right+0.5&&top>=dr.top-0.5&&bottom<=dr.bottom+0.5,
      clear:[...d.querySelectorAll('.wiki-cal-dots i')].map(r).every(x=>x.left>=left+w-0.5||x.right<=left+0.5)};};
  const plain=look();
  day().click();await frame();
  const pressed=look();day().click();await frame();
  const empty=[...s.querySelectorAll('.wiki-cal-day:not([aria-current])')].find(d=>!d.querySelector('.wiki-cal-dots i'));empty.click();await frame();
  const list=q('.wiki-cal-list'),lc=cs(list),grid=q('.wiki-cal-grid');
  const parts=[fold,q('.wiki-cal-month'),q('.wiki-cal-today')].map(r),mid=parts.map(x=>x.top+x.height/2);
  const out={plain,pressed,expanded:foldInfo(),
    head:{height:r(q('.wiki-cal-head')).height,row:Math.max(...mid)-Math.min(...mid)<=1,order:parts[0].right<=parts[1].left+0.5&&parts[1].right<=parts[2].left+0.5,labelHidden:r(q('.wiki-cal-label')).width<=1},
    list:{shown:!list.hidden,border:[lc.borderLeftWidth,lc.borderRightWidth,lc.borderBottomWidth,lc.borderTopWidth,lc.borderTopStyle],bg:lc.backgroundColor,radius:lc.borderRadius},
    dayHeight:[...new Set([...s.querySelectorAll('.wiki-cal-day')].map(d=>r(d).height))],
    scroll:s.scrollWidth<=s.clientWidth+1&&grid.scrollWidth<=grid.clientWidth+1&&root.scrollWidth<=root.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth};
  empty.click();await frame();
  fold.click();await frame();
  out.folded={...foldInfo(),heading:[shown(q('.wiki-cal-label')),q('.wiki-cal-label').textContent],height:r(q('.wiki-cal-head')).height,
    hidden:['.wiki-cal-month','.wiki-cal-today','.wiki-cal-body'].map(x=>!shown(q(x)))};
  fold.click();await frame();
  if(wasFolded){fold.click();await frame();}
  return out;}`;
const readOnlyCalendarDesign = `(async()=>{const {createWikiView}=await import('/src/wiki.js'),{markdownTokens}=await import('/src/event-markdown.js');
  const host=document.createElement('div');host.style.cssText='position:fixed;inset:0;background:white;z-index:9999;display:grid';document.body.append(host);
  const pages=[{id:'ro-d',parentId:null,title:'Root',tag:null,date:null,time:null,tokens:markdownTokens('Root')}];
  const view=createWikiView({host,getPages:()=>pages,getMentions:()=>new Map(),readOnly:true,savePages:()=>{},onDraftChange:()=>{},confirmAction:()=>true,openMention:()=>false});
  await new Promise(r=>requestAnimationFrame(r));
  try{return await (${calendarDesignFn})(host);}finally{view.destroy();host.remove();}})()`;
function assertCalendarDesign(d,locale,where) {
  const blue = 'rgb(0, 120, 212)', clear = 'rgba(0, 0, 0, 0)', zh = locale==='zh';
  for (const [name,look,cell] of [['today',d.plain,clear],['selected today',d.pressed,'rgb(222, 236, 249)']]) {
    assert.deepEqual([look.bg,look.color,look.weight,look.ring,look.cell,look.line],[clear,blue,'600','none',cell,['""',12,2,blue]],`${name}: blue number, short blue line, no box (${where})`);
    assert.ok(look.centred&&look.below&&look.inside&&look.clear,`${name}: line centred under the number inside the cell (${where}) ${JSON.stringify(look)}`);
  }
  const hide = zh?'收起日历':'Hide calendar', show = zh?'展开日历':'Show calendar';
  assert.deepEqual(d.expanded,{text:'',label:hide,title:hide,expanded:'true'},`fold is an icon button (${where})`);
  assert.ok(d.head.height<=28&&d.head.row&&d.head.order&&d.head.labelHidden,`fold, month and today share one head row (${where}) ${JSON.stringify(d.head)}`);
  assert.deepEqual(d.list,{shown:true,border:['0px','0px','0px','1px','solid'],bg:clear,radius:'0px'},`day list is unboxed with a top rule (${where})`);
  assert.deepEqual(d.dayHeight,[26],`day cells are 26px (${where})`);
  assert.equal(d.scroll,true,`calendar does not scroll sideways (${where})`);
  assert.deepEqual([d.folded.text,d.folded.label,d.folded.title,d.folded.expanded,d.folded.heading,d.folded.hidden],['',show,show,'false',[true,zh?'日历':'Calendar'],[true,true,true]],`folded head shows only the title (${where})`);
  assert.ok(d.folded.height<=28,`folded head height (${where}) ${d.folded.height}`);
}

export function wikiBrowserFixture() {
  const primary = fixtureCustomer(customerId,'Wiki mock','Mock');
  for (const id of ['matching-a','matching-b']) {
    primary.graph.nodes.push(fixtureNode(id,'Duplicate node'));
    primary.graph.edges.push({id:`parent-${id}`,source:'root',target:id,type:'contains'});
  }
  primary.graph.nodes[0].collapsed = true;
  delete primary.events; delete primary.eventFolders;
  primary.wikiPages = [
    wiki('p-a',{title:'Alpha guide',markdown:'{{toc}}\n\n# Alpha guide\n\n## Setup\n\nIntro text.\n\n### Details\n\n{{children}}\n\n- [x] done task\n- [ ] open task\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n~~gone~~'}),
    wiki('p-a1',{parentId:'p-a',title:'Alpha child',markdown:'Child body.'}),
    wiki('p-b',{title:'Beta notes',markdown:'Beta body.'}),
    wiki('p-refs',{title:'References',markdown:[
      `Node [Duplicate node](${wikiReferenceHref('node','matching-b')})`,
      `Track [Mock Track primary](${wikiReferenceHref('track','track-live')})`,
      `Paused [Mock paused primary](${wikiReferenceHref('track','track-paused')})`,
      `Card [Mock live card](${wikiReferenceHref('card','track-live','card')})`,
      `Missing [Ghost](${wikiReferenceHref('node','ghost-node')})`,
      `Page [Beta notes](${wikiReferenceHref('page','p-b')})`
    ].join('\n\n')}),
    wiki('p-xss',{title:'Hostile',markdown:'<script>window.wikiPwned=1</script>\n\n<img src="x" onerror="window.wikiPwned=2">\n\n[js](javascript:window.wikiPwned=3)\n\n[data](data:text/html,hi)\n\n[ext](https://example.com/x)'}),
    wiki('m-2025',{title:'Kickoff 2025',tag:'meeting',date:'2025-03-01',time:null,markdown:'Old meeting.'}),
    wiki('m-am',{title:'Morning sync',tag:'meeting',date:'2026-01-10',time:'09:00',markdown:'AM.'}),
    wiki('m-pm',{title:'Afternoon sync',tag:'meeting',date:'2026-01-10',time:'14:00',markdown:'PM.'}),
    wiki('i-1',{title:'Outage',tag:'incident',date:'2026-02-02',time:null,markdown:'Down.'})
  ];
  const peer = {id:peerId,name:'Wiki mock peer',graph:{version:1,edges:[],nodes:[fixtureNode('peer-private','Other customer only')]},
    wikiPages:[],viewport:DEFAULT_VIEWPORT,viewInitialized:true};
  return validateWorkspace({version:2,view:'customer',activeCustomerId:customerId,customers:[primary,peer]});
}

// A viewport switch has reached the page: the breakpoint matches and the rail toggle shows the rail state for it.
const breakpointApplied = width=>`(()=>{const narrow=matchMedia('(max-width: 760px)').matches,t=document.querySelector('#rail-toggle'),r=document.documentElement.classList;
  return narrow===${width<=760}&&(!t||t.getAttribute('aria-expanded')===String(narrow?r.contains('rail-open'):!r.contains('rail-collapsed'))&&(narrow||!r.contains('rail-open')));})()`;

export async function verifyWikiBrowser({send,evaluate,wait,pointerClick,nativeDrop,key,fill,workspaceStored}) {
  const dom = (selector,expression)=>evaluate(`(()=>{const el=document.querySelector(${q(selector)});return el&&(${expression});})()`);
  const visible = selector=>wait(`(()=>{const el=document.querySelector(${q(selector)});if(!el)return false;const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('[hidden]');})()`);
  const writes = ()=>evaluate('window.wikiWrites');
  const pages = async()=>(await workspaceStored()).customers.find(c=>c.id===customerId).wikiPages;
  const getPage = async id=>(await pages()).find(p=>p.id===id);
  const order = async()=>(await pages()).map(p=>p.id);
  const resize = async(width,mobile=false)=>{ await send('Emulation.setDeviceMetricsOverride',{width,height:mobile?844:960,deviceScaleFactor:1,mobile}); await wait(breakpointApplied(width)); };
  const nav = async selector=>{ await visible(selector); await evaluate(`document.querySelector(${q(selector)}).scrollIntoView({block:'center'})`); await pointerClick(selector); };
  const heading = text=>wait(`document.querySelector(${q(readingTitle)})?.textContent===${q(text)}&&!document.querySelector('.wiki-reading').hidden`);
  const open = async(id,text)=>{ await nav(page(id)); await heading(text); };
  const menuItems = ()=>evaluate("[...document.querySelectorAll('.wiki-tree-menu:popover-open button')].filter(b=>!b.hidden).map(b=>b.textContent.trim())");
  const openMenu = async id=>{
    await evaluate(`document.querySelector(${q(row(id))}).scrollIntoView({block:'center'})`);
    await pointerClick(`${row(id)} .wiki-page-actions`);
    await wait("!!document.querySelector('.wiki-tree-menu:popover-open')");
  };
  const action = async(id,text)=>{
    await openMenu(id);
    await evaluate(`[...document.querySelectorAll('.wiki-tree-menu:popover-open button')].find(b=>b.textContent.trim()===${q(text)}).click()`);
  };
  const toast = ()=>dom('.wiki-toast','!el.hidden&&el.firstElementChild.textContent');
  const undo = async()=>{ await visible('.wiki-toast button'); await pointerClick('.wiki-toast button'); };
  const treeRows = ()=>evaluate(`[...document.querySelectorAll('.wiki-tree .wiki-row')].filter(r=>r.getBoundingClientRect().height>0).map(r=>
    r.dataset.wikiRow||(r.classList.contains('wiki-cat')?'cat:'+r.dataset.wikiTag+':'+r.querySelector('.wiki-count').textContent:
    r.classList.contains('wiki-year')?'year:'+r.dataset.wikiYear+':'+r.querySelector('.wiki-count').textContent:'?'))`);
  const noHorizontalScrollExpr = 'document.documentElement.scrollWidth<=innerWidth&&document.querySelector("#wiki-host").scrollWidth<=document.querySelector("#wiki-host").clientWidth+1';
  const noHorizontalScroll = ()=>evaluate(noHorizontalScrollExpr);

  await resize(1440);
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('en'))");
  await evaluate(`(()=>{window.wikiWrites=0;const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
    if(k==='udon.workspace.v1'){if(window.rejectWikiSave)throw new DOMException('Quota','QuotaExceededError');window.wikiWrites++;}
    return set.call(this,k,v);};})()`);
  await pointerClick('#wiki-tab');
  await wait("!document.querySelector('#wiki-host').hidden&&!!document.querySelector('.wiki-tree .wiki-cats')");
  await heading('Alpha guide');

  // Tree: untagged pages on top, separator, fixed tag categories with newest years first.
  for (const fold of ['tag:meeting','tag:incident']) await evaluate(`document.querySelector('[data-wiki-tag=${q(fold.slice(4))}] .wiki-dot-toggle')?.getAttribute('aria-expanded')==='false'&&document.querySelector('[data-wiki-tag=${q(fold.slice(4))}] .wiki-dot-toggle').click()`);
  await evaluate("[...document.querySelectorAll('.wiki-year .wiki-fold[aria-expanded=false]')].forEach(b=>b.click())");
  await evaluate("[...document.querySelectorAll('.wiki-pages .wiki-fold[aria-expanded=false]')].forEach(b=>b.click())");
  assert.deepEqual(await treeRows(),['p-a','p-a1','p-b','p-refs','p-xss',
    'cat:meeting:3','year:meeting:2026:2','m-pm','m-am','year:meeting:2025:1','m-2025',
    'cat:event:0','cat:incident:1','year:incident:2026:1','i-1']);
  const style = await evaluate(`(()=>{
    const css=(el,p)=>getComputedStyle(el).getPropertyValue(p).trim(), sep=document.querySelector('.wiki-sep');
    const dot=tag=>getComputedStyle(document.querySelector('[data-wiki-tag='+tag+'] .wiki-dot')).backgroundColor;
    const guides=sel=>[...document.querySelectorAll(sel)].some(r=>{const s=getComputedStyle(r);return s.backgroundImage.includes('gradient')&&parseFloat(s.backgroundSize)>0;});
    return {sep:[css(sep,'background-color'),sep.getBoundingClientRect().height],
      dots:['meeting','event','incident'].map(dot),
      dotsElsewhere:document.querySelectorAll('.wiki-pages .wiki-dot,.wiki-year .wiki-dot,.wiki-tagged .wiki-dot').length,
      guidesTop:guides('.wiki-pages .wiki-row'),
      guidesTagged:guides('.wiki-cats .wiki-row'),
      parentWeight:getComputedStyle(document.querySelector('[data-wiki-row="p-a"] .wiki-page')).fontWeight,
      leafWeight:getComputedStyle(document.querySelector('[data-wiki-row="p-b"] .wiki-page')).fontWeight,
      current:[getComputedStyle(document.querySelector('.wiki-row.is-current')).backgroundColor,getComputedStyle(document.querySelector('.wiki-row.is-current')).boxShadow],
      heading:document.querySelector('.wiki-sidebar').textContent.includes('WIKI')};
  })()`);
  assert.deepEqual(style.sep,['rgb(240, 239, 238)',1],JSON.stringify(style));
  assert.deepEqual(style.dots,['rgb(0, 120, 212)','rgb(92, 194, 61)','rgb(255, 92, 57)']);
  assert.equal(style.dotsElsewhere,0);
  assert.equal(style.guidesTop,false,'nested untagged pages draw no guide lines');
  assert.equal(style.guidesTagged,false,'tagged categories draw no guide lines');
  assert.equal(style.parentWeight,'600'); assert.notEqual(style.leafWeight,'600');
  assert.equal(style.current[0],'rgb(238, 244, 251)'); assert.match(style.current[1],/rgb\(0, 120, 212\).*inset|inset.*rgb\(0, 120, 212\)/);
  assert.equal(style.heading,false,'no WIKI heading in the sidebar');
  assert.equal(await evaluate("[...document.querySelectorAll('.wiki-cats [draggable=true]')].filter(e=>e.closest('.wiki-cat,.wiki-year')).length"),0);

  // Filter covers untagged and tagged pages.
  await fill('.wiki-find','sync');
  await wait("!document.querySelector('[data-wiki-row=\"p-a\"]')||document.querySelector('[data-wiki-row=\"p-a\"]').getBoundingClientRect().height===0");
  assert.deepEqual((await treeRows()).filter(r=>!r.startsWith('cat')&&!r.startsWith('year')),['m-pm','m-am']);
  await fill('.wiki-find','zzz-none');
  await visible('.wiki-no-results');
  await fill('.wiki-find','');
  await visible(page('p-b'));

  // Reading view: TOC, children, GFM, read-only task boxes, breadcrumb.
  const reading = await evaluate(`(()=>{const prose=document.querySelector('.wiki-prose');return{
    crumbs:[...document.querySelectorAll('.wiki-breadcrumb > *')].map(e=>e.textContent.trim()),
    toc:[...document.querySelectorAll('.wiki-contents button')].map(b=>b.textContent.trim()),
    children:[...prose.querySelectorAll('button.wiki-reference')].map(b=>b.textContent.trim()),
    table:!!prose.querySelector('table'),del:!!prose.querySelector('del,s'),
    tasks:[...prose.querySelectorAll('input[type=checkbox]')].map(i=>[i.checked,i.disabled]),
    width:prose.getBoundingClientRect().width,pager:!!document.querySelector('.wiki-pager,.wiki-prev,.wiki-next')};})()`);
  assert.deepEqual(reading.crumbs,['WIKI','›','Alpha guide']);
  assert.deepEqual(reading.toc,['Alpha guide','Setup','Details']);
  assert.ok(reading.children.includes('Alpha child'));
  assert.ok(reading.table&&reading.del);
  assert.deepEqual(reading.tasks,[[true,true],[false,true]]);
  assert.equal(reading.pager,false,'plain pages have no prev/next pager');
  // Reading width adapts to the viewport with no cap; the contents column is clamp(220px,17vw,300px).
  const readingLayout = ()=>evaluate(`(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),c=document.querySelector('.wiki-contents'),b=document.querySelector('.wiki-body');
    const pad=getComputedStyle(b);return{prose:r('.wiki-prose').width,heading:r('.wiki-page-heading').width,grid:r('.wiki-reading-grid').width,
      body:b.clientWidth-parseFloat(pad.paddingLeft)-parseFloat(pad.paddingRight),bodyBox:b.getBoundingClientRect().width,
      toc:c.hidden||getComputedStyle(c).display==='none'?0:r('.wiki-contents').width,
      caps:[getComputedStyle(document.querySelector('.wiki-prose')).maxWidth,getComputedStyle(document.querySelector('.wiki-page-heading')).maxWidth],
      scroll:${noHorizontalScrollExpr}};})()`);
  const widths = {};
  for (const width of [1024,1280,1440,1920,2560,900,768,390]) {
    await resize(width,width===390);
    await wait(`innerWidth===${width}&&document.querySelector('.wiki-contents button')`);
    const l = await readingLayout();
    widths[width] = [Math.round(l.prose),Math.round(l.toc)];
    assert.deepEqual(l.caps,['none','none'],`no reading max-width at ${width}`);
    assert.equal(l.scroll,true,`no horizontal scroll at ${width} ${JSON.stringify(l)}`);
    assert.ok(Math.abs(l.prose-l.body)<=1,`prose fills the reading column at ${width} ${JSON.stringify(l)}`);
    if (width>900) {
      assert.ok(Math.abs(l.toc-Math.min(300,Math.max(220,width*0.17)))<=1,`contents width at ${width} ${JSON.stringify(l)}`);
      assert.ok(Math.abs(l.grid-l.toc-20-l.bodyBox)<=1,`20px gap before contents at ${width} ${JSON.stringify(l)}`);
      assert.ok(l.heading>=l.grid-1,`heading spans the reading area at ${width} ${JSON.stringify(l)}`);
    } else assert.equal(l.toc,0,`contents hidden at ${width}`);
  }
  assert.ok(widths[1920][0]>860&&widths[2560][0]>widths[1920][0]+500,`reading width has no cap ${JSON.stringify(widths)}`);
  console.log('wiki reading widths',JSON.stringify(widths));
  await resize(1440);
  await open('p-a1','Alpha child');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.wiki-breadcrumb > *')].map(e=>e.textContent.trim())"),['WIKI','›','Alpha guide','›','Alpha child']);

  // Tagged page: breadcrumb by tag and year, meta chip; no pager, header has only Edit and ⋯.
  await open('m-am','Morning sync');
  const headTools = "[...document.querySelectorAll('.wiki-head-tools > *')].filter(e=>!e.hidden&&e.getClientRects().length).map(e=>e.className)";
  const tagged = await evaluate(`({crumbs:[...document.querySelectorAll('.wiki-breadcrumb > *')].map(e=>e.textContent.trim()),
    chip:document.querySelector('.wiki-meta .wiki-tag-chip')?.textContent.trim(),when:document.querySelector('.wiki-meta .wiki-when')?.textContent,
    pager:!!document.querySelector('.wiki-pager,.wiki-prev,.wiki-next'),gone:['.wiki-add-child','.wiki-tag-select','select'].filter(s=>document.querySelector('.wiki-page-heading '+s)),tools:${headTools}})`);
  assert.deepEqual(tagged.crumbs,['WIKI','›','MEETING','›','2026','›','Morning sync']);
  assert.equal(tagged.chip,'MEETING'); assert.match(tagged.when,/2026.*09:00/);
  assert.equal(tagged.pager,false,'tagged pages have no prev/next pager');
  assert.deepEqual(tagged.gone,[]);
  assert.deepEqual(tagged.tools,['primary wiki-edit','wiki-head-actions']);
  await open('m-pm','Afternoon sync');
  await open('m-am','Morning sync');

  // Calendar: 42 days by week, centred on the open tagged page.
  const cell = date=>`.wiki-cal-day[data-date=${q(date)}]`;
  const cal = ()=>evaluate(`(()=>{const s=document.querySelector('.wiki-calendar-slot'),days=[...s.querySelectorAll('.wiki-cal-day')],list=s.querySelector('.wiki-cal-list');
    return{hidden:s.hidden,inSidebar:s.parentElement.classList.contains('wiki-sidebar'),folded:s.dataset.folded,count:days.length,first:days[0]?.dataset.date,
      row4:days.filter(d=>d.dataset.row==='4').map(d=>d.dataset.date),selected:days.filter(d=>d.getAttribute('aria-pressed')==='true').map(d=>d.dataset.date),
      month:s.querySelector('.wiki-cal-month')?.textContent,weekdays:[...s.querySelectorAll('.wiki-cal-weekdays span')].map(e=>e.textContent).join(','),
      body:s.querySelector('.wiki-cal-body').getBoundingClientRect().height>0,list:list.hidden?null:{heading:list.querySelector('.wiki-cal-list-heading')?.textContent,
      items:[...list.querySelectorAll('.wiki-cal-item')].map(b=>[b.dataset.tag,b.querySelector('.wiki-cal-item-time').textContent,b.querySelector('.wiki-cal-item-title').textContent]),
      add:list.querySelectorAll('.wiki-cal-add').length}};})()`);
  const centered = date=>wait(`[...document.querySelectorAll('.wiki-cal-day[data-row="4"]')].some(d=>d.dataset.date===${q(date)})`);
  const gridPoint = ()=>evaluate("(()=>{const r=document.querySelector('.wiki-cal-grid').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()");
  const wheel = async deltaY=>{ const {x,y}=await gridPoint(); await send('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY}); };
  const shift = (date,days)=>{ const d=new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10); };
  let state = await cal();
  assert.deepEqual([state.hidden,state.inSidebar,state.folded,state.count,state.body],[false,true,'false',42,true]);
  assert.equal(new Date(`${state.first}T00:00:00Z`).getUTCDay(),0,'grid starts on Sunday');
  assert.ok(state.row4.includes('2026-01-10'),'pager target is centred');
  assert.deepEqual(state.selected,['2026-01-10']);
  assert.equal(state.month,'January 2026'); assert.equal(state.weekdays,'Su,Mo,Tu,We,Th,Fr,Sa');
  assert.equal(await dom('.wiki-cal-today','el.title'),'Center on today');
  assert.deepEqual([await dom('.wiki-cal-fold','el.textContent'),await dom('.wiki-cal-fold','el.ariaLabel'),await dom('.wiki-cal-fold','el.getAttribute("aria-expanded")')],['','Hide calendar','true']);
  const look = await evaluate(`(()=>{const c=s=>getComputedStyle(document.querySelector(s));const days=[...document.querySelectorAll('.wiki-cal-day')];
    return{selected:c(${q(cell('2026-01-10'))}).backgroundColor,other:c(${q(cell('2025-12-31'))}).color,focus:c(${q(cell('2026-01-15'))}).color,
      plain:c(${q(cell('2026-01-15'))}).backgroundColor,dots:[...document.querySelectorAll(${q(cell('2026-01-10')+' .wiki-cal-dots i')})].map(i=>[i.dataset.tag,getComputedStyle(i).backgroundColor,i.getBoundingClientRect().width,i.getBoundingClientRect().height]),
      weight:Math.max(...days.map(d=>+getComputedStyle(d.querySelector('.wiki-cal-number')).fontWeight).filter((w,i)=>!days[i].querySelector('.wiki-cal-month-start')&&!days[i].matches('[aria-current=date],[aria-pressed=true]'))),
      underline:days.some(d=>[d,...d.querySelectorAll('*')].some(e=>getComputedStyle(e).textDecorationLine!=='none')),
      start:(e=>[e.textContent,getComputedStyle(e).fontSize,getComputedStyle(e).fontWeight])(document.querySelector(${q(cell('2026-01-01')+' .wiki-cal-month-start')})),
      overflow:days.filter(d=>{const r=d.getBoundingClientRect();return[...d.querySelectorAll('.wiki-cal-number,.wiki-cal-dots i')].some(e=>{const x=e.getBoundingClientRect();return x.left<r.left-0.5||x.right>r.right+0.5||x.top<r.top-0.5||x.bottom>r.bottom+0.5;});}).map(d=>d.dataset.date)};})()`);
  assert.equal(look.selected,'rgb(222, 236, 249)'); assert.equal(look.other,'rgb(179, 176, 173)');
  assert.notEqual(look.focus,look.other); assert.ok(['rgba(0, 0, 0, 0)','rgb(255, 255, 255)'].includes(look.plain),look.plain);
  assert.deepEqual(look.dots,[['meeting','rgb(0, 120, 212)',4,4]],'two meetings on one day give one meeting dot');
  assert.ok(look.weight<600,`day numbers are not bold (${look.weight})`); assert.equal(look.underline,false);
  assert.deepEqual(look.start,['Jan','10px','600']); assert.deepEqual(look.overflow,[]);
  const hoverAt = await evaluate(`(()=>{const r=document.querySelector(${q(cell('2026-01-15'))}).getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...hoverAt});
  await wait(`getComputedStyle(document.querySelector(${q(cell('2026-01-15'))})).backgroundColor==='rgb(240, 239, 238)'`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:5,y:5});

  // Wheel, line-mode wheel, Alt+↑↓ and arrow keys move whole weeks; the selection stays.
  await wheel(120); await centered('2026-01-17');
  await wheel(-120); await centered('2026-01-10');
  await evaluate("document.querySelector('.wiki-cal-grid').dispatchEvent(new WheelEvent('wheel',{deltaY:3,deltaMode:1,bubbles:true,cancelable:true}))");
  await centered('2026-01-17');
  await evaluate("document.querySelector('.wiki-cal-grid').dispatchEvent(new WheelEvent('wheel',{deltaY:-40,deltaMode:2,bubbles:true,cancelable:true}))");
  await centered('2026-01-10');
  assert.deepEqual((await cal()).selected,['2026-01-10']);
  await evaluate(`document.querySelector(${q(cell('2026-01-10'))}).focus()`);
  await key('ArrowDown',1); await centered('2026-01-17');
  await key('ArrowUp',1); await centered('2026-01-10');
  await evaluate(`document.querySelector(${q(cell('2026-01-24'))}).focus()`);
  await key('ArrowDown');
  await wait("document.activeElement?.dataset.date==='2026-01-31'");
  await centered('2026-01-17');
  assert.equal(await evaluate("document.activeElement.tabIndex"),0);
  // Crossing into February switches the title and the dimmed month.
  await wheel(120); await wheel(120); await centered('2026-01-31');
  assert.equal((await cal()).month,'January 2026');
  await wheel(120); await centered('2026-02-07');
  state = await cal();
  assert.equal(state.month,'February 2026');
  assert.deepEqual(await evaluate(`[${q(cell('2026-01-25'))},${q(cell('2026-02-02'))}].map(s=>getComputedStyle(document.querySelector(s)).color==='rgb(179, 176, 173)')`),[true,false]);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll(${q(cell('2026-02-02')+' .wiki-cal-dots i')})].map(i=>[i.dataset.tag,getComputedStyle(i).backgroundColor])`),[['incident','rgb(255, 92, 57)']]);
  // Touch swipe: one week per row height, the page itself does not scroll, and a tap still lands.
  await resize(1440,true);
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const rowHeight = await evaluate("document.querySelector('.wiki-cal-day').getBoundingClientRect().height+1");
  const scrollBefore = await evaluate("[document.scrollingElement.scrollTop,document.querySelector('.wiki-sidebar').scrollTop]");
  const start = await gridPoint();
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});
  await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x,y:start.y+rowHeight*1.2}]});
  await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x,y:start.y+rowHeight*2.2}]});
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await centered('2026-01-24');
  assert.deepEqual(await evaluate("[document.scrollingElement.scrollTop,document.querySelector('.wiki-sidebar').scrollTop]"),scrollBefore,'swipe does not scroll the page');
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await resize(1440);
  await pointerClick(cell('2026-02-02'));
  await heading('Outage');
  state = await cal();
  assert.ok(state.row4.includes('2026-01-24'),'clicking a day does not move the grid');
  assert.deepEqual([state.selected,state.list],[['2026-02-02'],null]);

  // Opening from the tree centres; clicking days selects, lists, toggles.
  await open('m-am','Morning sync');
  await centered('2026-01-10');
  await pointerClick(cell('2026-01-10'));
  await wait(`document.querySelector(${q(cell('2026-01-10'))}).getAttribute('aria-pressed')==='false'`);
  await pointerClick(cell('2026-01-10'));
  await visible('.wiki-cal-list');
  state = await cal();
  assert.deepEqual(state.list,{heading:'Jan 10 · 2 pages',items:[['meeting','09:00','Morning sync'],['meeting','14:00','Afternoon sync']],add:1});
  assert.ok(state.row4.includes('2026-01-10'));
  await pointerClick('.wiki-cal-item[data-id="m-pm"]');
  await heading('Afternoon sync');
  await pointerClick(cell('2026-01-12'));
  await visible('.wiki-cal-list');
  assert.deepEqual((await cal()).list,{heading:'Jan 12 · No pages',items:[],add:1});
  await pointerClick(cell('2026-01-12'));
  await wait("document.querySelector('.wiki-cal-list').hidden");
  assert.deepEqual((await cal()).selected,[]);
  await pointerClick(cell('2026-01-12'));
  await visible('.wiki-cal-add');
  assert.equal(await dom('.wiki-cal-add','el.textContent'),'＋ New page on this day');
  await pointerClick('.wiki-cal-add');
  await visible('.wiki-editor .wiki-title-input');
  assert.deepEqual(await evaluate("[!!document.querySelector('dialog[open]'),document.activeElement?.classList.contains('wiki-title-input'),document.querySelector('.wiki-edit-meta [data-tag=event] input').checked,document.querySelector('.wiki-editor [name=date]').value]"),
    [false,true,true,'2026-01-12'],'calendar ＋ opens the inline editor with EVENT and the day');
  await pointerClick('[data-wiki-cancel]');
  await wait("!document.querySelector('.wiki-editor')");

  // Today: centred, blue number with a short blue line; selected adds the cell fill, no ring.
  const calToday = await evaluate("import('/src/wiki.js').then(m=>m.wikiToday())");
  await pointerClick('.wiki-cal-today');
  await centered(calToday);
  const todayLook = ()=>evaluate(`(()=>{const d=document.querySelector(${q(cell(calToday))}),n=getComputedStyle(d.querySelector('.wiki-cal-number'));return[d.getAttribute('aria-current'),d.getAttribute('aria-pressed'),n.backgroundColor,n.color,n.boxShadow];})()`);
  assert.deepEqual(await todayLook(),['date','true','rgba(0, 0, 0, 0)','rgb(0, 120, 212)','none']);
  await pointerClick(cell(calToday));
  await wait(`document.querySelector(${q(cell(calToday))}).getAttribute('aria-pressed')==='false'`);
  assert.deepEqual(await todayLook(),['date','false','rgba(0, 0, 0, 0)','rgb(0, 120, 212)','none']);

  // Tree fold-all and calendar fold are independent.
  await pointerClick('.wiki-cal-fold');
  await wait("document.querySelector('.wiki-calendar-slot').dataset.folded==='true'");
  assert.deepEqual([(await cal()).body,await dom('.wiki-cal-fold','el.ariaLabel'),await dom('.wiki-cal-fold','el.getAttribute("aria-expanded")'),await dom('.wiki-tree','el.getBoundingClientRect().height>0')],[false,'Show calendar','false',true]);
  await pointerClick('.wiki-fold-all');
  await wait("document.querySelector('.wiki-fold-all').dataset.action==='expand'");
  assert.deepEqual(await treeRows(),['p-a','p-b','p-refs','p-xss','cat:meeting:3','cat:event:0','cat:incident:1'],'collapse all keeps only top-level rows');
  assert.equal((await cal()).folded,'true');
  await pointerClick('.wiki-cal-fold');
  await wait("document.querySelector('.wiki-calendar-slot').dataset.folded==='false'");
  assert.deepEqual(await treeRows(),['p-a','p-b','p-refs','p-xss','cat:meeting:3','cat:event:0','cat:incident:1']);
  await pointerClick('.wiki-fold-all');
  await wait("document.querySelector('.wiki-fold-all').dataset.action==='collapse'");
  assert.equal(await evaluate("document.querySelectorAll('.wiki-tree :is(.wiki-fold,.wiki-dot-toggle)[aria-expanded=false]').length"),0,'expand all opens pages, tags and years');
  assert.equal((await cal()).body,true);

  // Chinese headings follow the HOME language switch.
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('zh'))");
  await wait("document.querySelector('.wiki-cal-weekdays span')?.textContent==='日'");
  await open('m-am','Morning sync');
  state = await cal();
  assert.deepEqual([state.weekdays,state.month],['日,一,二,三,四,五,六','2026年1月']);
  assert.deepEqual(await evaluate(`[document.querySelector('.wiki-cal-today').textContent,document.querySelector('.wiki-cal-fold').ariaLabel,document.querySelector('.wiki-cal-label').textContent,document.querySelector(${q(cell('2026-01-01')+' .wiki-cal-month-start')}).textContent]`),['今天','收起日历','日历','1月']);
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('en'))");
  await wait("document.querySelector('.wiki-cal-weekdays span')?.textContent==='Su'");

  // Calendar pins to the sidebar's bottom-left; the tree scrolls instead of pushing it out.
  const size = (width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  const domClick = selector=>evaluate(`document.querySelector(${q(selector)}).click()`);
  const pinned = ()=>evaluate(`(()=>{const side=document.querySelector('.wiki-sidebar'),tree=document.querySelector('.wiki-tree'),slot=document.querySelector('.wiki-calendar-slot');
    const s=side.getBoundingClientRect(),t=tree.getBoundingClientRect(),c=slot.getBoundingClientRect(),floor=s.top+side.clientTop+side.clientHeight-parseFloat(getComputedStyle(side).paddingBottom);
    return{bottom:Math.abs(c.bottom-floor)<=1,inside:c.top>=s.top-0.5&&c.bottom<=s.bottom+0.5,gap:t.height>0?Math.round(c.top-t.bottom):null,
      treeScrolls:tree.scrollHeight>tree.clientHeight,treeHeight:Math.round(t.height),sideScrolls:side.scrollHeight>side.clientHeight+1,
      folded:slot.dataset.folded,list:!slot.querySelector('.wiki-cal-list').hidden,scroll:${noHorizontalScrollExpr}};})()`);
  const expandTree = ()=>evaluate("document.querySelectorAll('#wiki-host .wiki-tree :is(.wiki-fold,.wiki-dot-toggle)[aria-expanded=false]').forEach(b=>b.click())");
  for (const locale of ['en','zh']) {
    await evaluate(`import('/src/i18n.js').then(m=>m.setLocale(${q(locale)}))`);
    await wait(`document.querySelector('.wiki-cal-weekdays span')?.textContent===${q(locale==='zh'?'日':'Su')}`);
    for (const width of [1440,768]) {
      await resize(width);
      await open('m-am','Morning sync');
      const where = `${locale} ${width}`;
      const short = await pinned();
      assert.ok(short.bottom&&short.inside&&short.gap>=8&&!short.treeScrolls&&!short.sideScrolls&&short.scroll,`short tree: calendar at the sidebar bottom (${where}) ${JSON.stringify(short)}`);
      await domClick('.wiki-fold-all');
      await wait("document.querySelector('.wiki-fold-all').dataset.action==='expand'");
      const treeFolded = await pinned();
      assert.ok(treeFolded.bottom&&treeFolded.inside&&treeFolded.gap>=8&&treeFolded.scroll,`collapsed tree: calendar stays at the bottom (${where}) ${JSON.stringify(treeFolded)}`);
      await domClick('.wiki-fold-all');
      await wait("document.querySelector('.wiki-fold-all').dataset.action==='collapse'");
      await domClick('.wiki-cal-fold');
      await wait("document.querySelector('.wiki-calendar-slot').dataset.folded==='true'");
      const calFolded = await pinned();
      assert.ok(calFolded.bottom&&calFolded.inside&&calFolded.gap>=8&&calFolded.scroll,`folded calendar: header bar at the bottom (${where}) ${JSON.stringify(calFolded)}`);
      await domClick('.wiki-cal-fold');
      await wait("document.querySelector('.wiki-calendar-slot').dataset.folded==='false'");
      // A short window forces the expanded tree to overflow.
      await size(width,640);
      await expandTree();
      await open('m-am','Morning sync');
      const long = await pinned();
      assert.ok(long.bottom&&long.inside&&long.gap>=8&&long.treeScrolls&&!long.sideScrolls&&long.scroll,`long tree scrolls inside; calendar fully visible (${where}) ${JSON.stringify(long)}`);
      await centered('2026-01-10');
      // Opening a page may select its date; clear that before picking the two-page day.
      if (await evaluate(`document.querySelector(${q(cell('2026-01-10'))}).getAttribute('aria-pressed')==='true'`)) {
        await domClick(cell('2026-01-10'));
        await wait(`document.querySelector(${q(cell('2026-01-10'))}).getAttribute('aria-pressed')==='false'`);
      }
      await domClick(cell('2026-01-10'));
      await visible('.wiki-cal-list');
      const listed = await pinned();
      assert.ok(listed.list&&listed.bottom&&listed.inside&&listed.gap>=8&&listed.treeHeight>=72&&listed.treeHeight<long.treeHeight&&!listed.sideScrolls&&listed.scroll,
        `day list grows the calendar upward without overlap (${where}) ${JSON.stringify(listed)}`);
      // Very short window: the whole sidebar scrolls, still no overlap.
      await size(width,380);
      const tiny = await pinned();
      assert.ok(tiny.sideScrolls&&tiny.gap>=8&&tiny.treeHeight>=72&&tiny.scroll,`tiny window falls back to sidebar scroll (${where}) ${JSON.stringify(tiny)}`);
      await size(width,960);
      await domClick(cell('2026-01-10'));
      await wait("document.querySelector('.wiki-cal-list').hidden");
    }
  }
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('en'))");
  await wait("document.querySelector('.wiki-cal-weekdays span')?.textContent==='Su'");
  await resize(390,true);
  await open('m-am','Morning sync');
  const phoneStack = await evaluate(`(()=>{const side=document.querySelector('.wiki-sidebar'),kids=[...side.children].map(e=>e.className.split(' ')[0]),t=document.querySelector('.wiki-tree').getBoundingClientRect(),slot=document.querySelector('.wiki-calendar-slot'),c=slot.getBoundingClientRect();
    return{kids,gap:Math.round(c.top-t.bottom),folded:slot.dataset.folded,tail:Math.round(side.getBoundingClientRect().bottom-c.bottom),scroll:${noHorizontalScrollExpr}};})()`);
  assert.deepEqual(phoneStack,{kids:['wiki-tree-head','wiki-tree','wiki-calendar-slot'],gap:8,folded:'true',tail:7,scroll:true},'phone keeps the stacked tree and folded calendar');

  // Sidebar: no page-tree guides, tag dots fold their tag, icon-only fold-all before search, draggable width.
  const sideKey = 'udon.wiki-side.v1', side = ()=>dom('.wiki-sidebar','el.getBoundingClientRect().width');
  const treeWrites = await writes();
  for (const locale of ['en','zh']) {
    await evaluate(`import('/src/i18n.js').then(m=>m.setLocale(${q(locale)}))`);
    await wait(`document.querySelector('.wiki-cal-weekdays span')?.textContent===${q(locale==='zh'?'日':'Su')}`);
    const label = {en:['Collapse all','Expand all','Collapse “MEETING”','Expand “MEETING”','Resize sidebar'],zh:['全部收起','全部展开','折叠「MEETING」','展开「MEETING」','调整目录宽度']}[locale];
    for (const width of [1440,768,390]) {
      const where = `${locale} ${width}`, phone = width===390;
      await resize(width,phone);
      await open('m-am','Morning sync');
      await expandTree();
      const head = await evaluate(`(()=>{const b=document.querySelector('.wiki-fold-all'),f=document.querySelector('.wiki-find'),r=b.getBoundingClientRect(),s=f.getBoundingClientRect();
        const dot=document.querySelector('[data-wiki-tag=meeting] .wiki-dot-toggle'),d=dot.getBoundingClientRect(),cat=dot.closest('.wiki-row');
        return{before:b.nextElementSibling===f&&r.right<=s.left,text:b.textContent.trim(),svg:b.querySelectorAll('svg path').length,label:[b.title,b.getAttribute('aria-label')],
          action:b.dataset.action,old:document.querySelectorAll('.wiki-tree-toggle').length,
          dot:[dot.tagName,dot.getAttribute('aria-expanded'),dot.getAttribute('aria-label'),d.width>=20&&d.height>=20,cat.querySelectorAll('.wiki-fold,.wiki-fold-stub').length],
          eventDot:document.querySelector('[data-wiki-tag=event] .wiki-dot-box').tagName,
          guides:[...document.querySelectorAll('.wiki-pages .wiki-row')].some(r=>getComputedStyle(r).backgroundImage!=='none'),
          yearChevron:!!document.querySelector('.wiki-year .wiki-fold')};})()`);
      assert.deepEqual(head,{before:true,text:'',svg:2,label:[label[0],label[0]],action:'collapse',old:0,
        dot:['BUTTON','true',label[2],true,0],eventDot:'SPAN',guides:false,yearChevron:true},`sidebar head and tag dots (${where}) ${JSON.stringify(head)}`);
      // Tag dot folds its tag: hollow ring when collapsed, keyboard ←/→ still works.
      await nav('[data-wiki-tag=meeting] .wiki-dot-toggle');
      await wait("document.querySelector('[data-wiki-tag=meeting] .wiki-dot-toggle').getAttribute('aria-expanded')==='false'");
      const ring = await evaluate(`(()=>{const b=document.querySelector('[data-wiki-tag=meeting] .wiki-dot-toggle'),d=getComputedStyle(b.querySelector('.wiki-dot'));
        return[b.getAttribute('aria-label'),d.backgroundColor,d.boxShadow.includes('rgb(0, 120, 212)')&&d.boxShadow.includes('inset'),document.activeElement===b];})()`);
      assert.deepEqual(ring,[label[3],'rgba(0, 0, 0, 0)',true,true],`collapsed tag dot is a hollow ring (${where})`);
      assert.ok(!(await treeRows()).includes('m-am'),'collapsed tag hides its pages');
      await key('ArrowRight');
      await wait("document.querySelector('[data-wiki-tag=meeting] .wiki-dot-toggle').getAttribute('aria-expanded')==='true'");
      await key('ArrowLeft');
      await wait("document.querySelector('[data-wiki-tag=meeting] .wiki-dot-toggle').getAttribute('aria-expanded')==='false'");
      await key('ArrowRight');
      await wait("document.querySelector('[data-wiki-tag=meeting] .wiki-dot-toggle').getAttribute('aria-expanded')==='true'");
      // Fold-all: collapse to top-level rows, then expand everything (including tags and years).
      await nav('.wiki-fold-all');
      await wait("document.querySelector('.wiki-fold-all').dataset.action==='expand'");
      assert.deepEqual(await treeRows(),['p-a','p-b','p-refs','p-xss','cat:meeting:3','cat:event:0','cat:incident:1'],`collapse all (${where})`);
      assert.deepEqual(await dom('.wiki-fold-all','[el.title,el.getAttribute("aria-label"),el.textContent.trim(),el.querySelectorAll("svg path").length]'),[label[1],label[1],'',2]);
      await pointerClick('.wiki-fold-all');
      await wait("document.querySelector('.wiki-fold-all').dataset.action==='collapse'");
      assert.equal(await evaluate("document.querySelectorAll('.wiki-tree :is(.wiki-fold,.wiki-dot-toggle)[aria-expanded=false]').length"),0,`expand all (${where})`);
      // Searching disables fold-all.
      await fill('.wiki-find','Alpha');
      await wait("document.querySelector('.wiki-fold-all').disabled");
      await fill('.wiki-find','');
      await wait("!document.querySelector('.wiki-fold-all').disabled");
      // Width handle.
      const handle = await evaluate(`(()=>{const h=document.querySelector('.wiki-resize'),r=h.getBoundingClientRect(),s=document.querySelector('.wiki-sidebar').getBoundingClientRect();
        return{shown:getComputedStyle(h).display!=='none'&&r.width>0,role:h.getAttribute('role'),orient:h.getAttribute('aria-orientation'),label:h.getAttribute('aria-label'),
          min:h.getAttribute('aria-valuemin'),now:Number(h.getAttribute('aria-valuenow')),side:Math.round(s.width),mid:Math.abs(r.left+r.width/2-s.right)<=1.5,width:Math.round(r.width),cursor:getComputedStyle(h).cursor};})()`);
      if (phone) { assert.equal(handle.shown,false,`no resize handle on phones (${where})`); continue; }
      const fallback = Math.min(292,Math.max(220,width*0.22));
      assert.deepEqual({...handle,side:Math.abs(handle.side-fallback)<=1,now:Math.abs(handle.now-handle.side)<=1},
        {shown:true,role:'separator',orient:'vertical',label:label[4],min:'220',now:true,side:true,mid:true,width:6,cursor:'col-resize'},`default width and handle (${where}) ${JSON.stringify(handle)}`);
      // Pointer drag widens the sidebar and persists outside the workspace.
      const hx = await evaluate("(()=>{const r=document.querySelector('.wiki-resize').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+200};})()");
      const before = await side();
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...hx});
      await send('Input.dispatchMouseEvent',{type:'mousePressed',...hx,button:'left',clickCount:1});
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:hx.x+40,y:hx.y,buttons:1,button:'left'});
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:hx.x+64,y:hx.y,buttons:1,button:'left'});
      const dragging = await evaluate("[document.querySelector('#wiki-host').classList.contains('is-resizing'),getComputedStyle(document.querySelector('#wiki-host')).userSelect,getComputedStyle(document.querySelector('.wiki-resize'),'::after').backgroundColor]");
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:hx.x+64,y:hx.y,button:'left',clickCount:1});
      assert.deepEqual(dragging,[true,'none','rgb(0, 120, 212)'],`dragging shows the blue line and blocks selection (${where})`);
      const dragged = await side();
      assert.ok(Math.abs(dragged-before-64)<=1,`drag widens the sidebar (${where}) ${before}→${dragged}`);
      assert.deepEqual(await evaluate(`[JSON.parse(localStorage.getItem(${q(sideKey)})).width,document.querySelector('#wiki-host').classList.contains('is-resizing'),${noHorizontalScrollExpr}]`),[Math.round(dragged),false,true]);
      // Keyboard: ←/→ step 16px, Home/End clamp to [220, min(480, half the WIKI area)].
      await evaluate("document.querySelector('.wiki-resize').focus()");
      await key('ArrowLeft');
      await wait(`Math.abs(document.querySelector('.wiki-sidebar').getBoundingClientRect().width-${dragged-16})<=1`);
      await key('End');
      const max = Math.max(220,Math.min(480,Math.floor(await dom('#wiki-host','el.clientWidth')/2)));
      await wait(`Math.abs(document.querySelector('.wiki-sidebar').getBoundingClientRect().width-${max})<=1`);
      assert.equal(await dom('.wiki-resize','el.getAttribute("aria-valuemax")'),String(max));
      await key('ArrowRight');
      assert.ok(Math.abs(await side()-max)<=1,`width capped at ${max} (${where})`);
      await key('Home');
      await wait("Math.abs(document.querySelector('.wiki-sidebar').getBoundingClientRect().width-220)<=1");
      const narrow = await pinned();
      assert.ok(narrow.bottom&&narrow.inside&&narrow.scroll&&!narrow.sideScrolls,`220px sidebar keeps the calendar usable (${where}) ${JSON.stringify(narrow)}`);
      assert.ok(await dom('.wiki-cal-grid','el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().width>0'),'calendar grid fits at 220px');
      // Double-click restores the default and clears the stored width.
      await pointerClick('.wiki-resize'); await pointerClick('.wiki-resize',2);
      await wait(`localStorage.getItem(${q(sideKey)})===null`);
      assert.ok(Math.abs(await side()-fallback)<=1,`double-click restores default (${where})`);
    }
  }
  // The stored width re-clamps when the window shrinks and restores when it grows.
  await resize(1440);
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('en'))");
  await wait("document.querySelector('.wiki-cal-weekdays span')?.textContent==='Su'");
  await evaluate("document.querySelector('.wiki-resize').focus()");
  await key('End');
  const wide = await side();
  assert.ok(wide>292&&wide<=480,`End widens up to the cap (${wide})`);
  await resize(900);
  await wait("Math.abs(document.querySelector('.wiki-sidebar').getBoundingClientRect().width-Math.max(220,Math.floor(document.querySelector('#wiki-host').clientWidth/2)))<=1");
  await resize(1440);
  await wait(`Math.abs(document.querySelector('.wiki-sidebar').getBoundingClientRect().width-${wide})<=1`);
  // A fresh view starts at the stored width.
  const remount = await evaluate(`(async()=>{const {createWikiView}=await import('/src/wiki.js'),host=document.createElement('div');
    host.style.cssText='position:fixed;inset:0;width:1200px;height:800px;display:grid;z-index:9999;background:white';document.body.append(host);
    localStorage.setItem(${q(sideKey)},JSON.stringify({width:333}));
    const view=createWikiView({host,getPages:()=>[],getMentions:()=>new Map(),readOnly:true,savePages:()=>{},onDraftChange:()=>{},confirmAction:()=>true,openMention:()=>false});
    await new Promise(r=>requestAnimationFrame(r));
    const w=Math.round(host.querySelector('.wiki-sidebar').getBoundingClientRect().width);view.destroy();host.remove();return w;})()`);
  assert.equal(remount,333,'a new WIKI view restores the saved sidebar width');
  await evaluate(`localStorage.removeItem(${q(sideKey)})`);
  await pointerClick('.wiki-resize'); await pointerClick('.wiki-resize',2);
  await wait("Math.abs(document.querySelector('.wiki-sidebar').getBoundingClientRect().width-292)<=1");
  assert.equal(await writes(),treeWrites,'folding and resizing never write the workspace');

  // References render as chips; masked references never leak titles; hostile markup is stripped.
  await open('p-refs','References');
  const chips = await evaluate(`[...document.querySelectorAll('.wiki-prose .wiki-chip')].map(c=>[c.dataset.kind||'mask',c.classList.contains('wiki-mask'),c.classList.contains('is-paused'),c.textContent.trim()])`);
  assert.deepEqual(chips.map(c=>c[0]),['node','track','track','card','mask','page']);
  assert.equal(chips[2][2],true,'owner sees paused track with a paused marker');
  assert.equal(chips[4][3],'🔒 Unshared reference');
  assert.ok(!(await dom('.wiki-prose','el.textContent')).includes('Ghost'));
  const colors = await evaluate("[...document.querySelectorAll('.wiki-prose .wiki-chip')].slice(0,4).map(c=>getComputedStyle(c).backgroundColor)");
  assert.equal(new Set(colors.slice(0,2)).size,2,'node and track chips use different colors');
  await evaluate("[...document.querySelectorAll('.wiki-prose .wiki-chip')].find(c=>c.dataset.kind==='page').click()");
  await heading('Beta notes');
  await open('p-xss','Hostile');
  const xss = await evaluate(`(()=>{const p=document.querySelector('.wiki-prose');return{script:p.querySelectorAll('script,iframe,object,form').length,
    on:[...p.querySelectorAll('*')].some(e=>[...e.attributes].some(a=>a.name.startsWith('on')||a.name==='style')),
    bad:[...p.querySelectorAll('[href],[src]')].map(e=>e.getAttribute('href')??e.getAttribute('src')).filter(v=>/^(javascript|data):/i.test(v)),
    ext:[...p.querySelectorAll('a[href^="https:"]')].map(a=>[a.rel,a.target]),pwned:window.wikiPwned??null};})()`);
  assert.deepEqual(xss,{script:0,on:false,bad:[],ext:[['noopener noreferrer','_blank']],pwned:null});

  // ＋ opens an inline editor (no dialog) with the title focused; meta row under the title.
  const today = await evaluate("import('/src/wiki.js').then(m=>m.wikiToday())");
  const count0 = (await pages()).length;
  await pointerClick('.wiki-add');
  await visible('.wiki-editor .wiki-title-input');
  assert.deepEqual(await evaluate(`[!!document.querySelector('dialog[open]'),document.activeElement?.classList.contains('wiki-title-input'),document.querySelector('.wiki-title-input').value,
    !!document.querySelector('.wiki-edit-meta'),!!document.querySelector('.wiki-edit-where,.wiki-save-to'),[...document.querySelectorAll('.wiki-edit-meta [data-when=tag]')].every(e=>e.hidden),
    [...document.querySelectorAll('.wiki-edit-meta > span')].length,document.querySelector('.wiki-edit-meta [data-tag=""] input').checked]`),[false,true,'',true,false,true,0,true]);
  // An empty title cannot be saved; Cancel with nothing typed leaves no page.
  const writes0 = await writes();
  await pointerClick(save);
  assert.equal(await writes(),writes0,'empty title is not saved');
  assert.equal(await evaluate("document.querySelector('.wiki-title-input').validity.valueMissing"),true);
  await pointerClick('[data-wiki-cancel]');
  await wait("!document.querySelector('.wiki-editor')");
  assert.equal(await evaluate("!!document.querySelector('#confirm-dialog')?.open"),false,'nothing typed: no confirm');
  assert.equal((await pages()).length,count0,'cancel leaves no empty page');
  // Typed content asks before discarding.
  await pointerClick('.wiki-add');
  await visible('.wiki-editor .wiki-title-input');
  await fill(title,'Scratch');
  await pointerClick('[data-wiki-cancel]');
  await wait("document.querySelector('#confirm-dialog')?.open");
  await pointerClick('#confirm-yes');
  await wait("!document.querySelector('.wiki-editor')");
  assert.ok(!(await pages()).some(p=>p.title==='Scratch'),'confirmed cancel discards the draft');
  // Picking a tag fills today's date; the date/time sit right after the tag control.
  await pointerClick('.wiki-add');
  await visible('.wiki-editor .wiki-title-input');
  await evaluate("document.querySelector('.wiki-edit-meta [data-tag=meeting] input').click()");
  await wait("!document.querySelector('.wiki-edit-meta [name=date]').hidden");
  assert.equal(await dom('.wiki-edit-meta [name=date]','el.value'),today);
  const align = await evaluate(`(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),g=r('.wiki-edit-meta .wiki-seg'),d=r('.wiki-edit-meta [name=date]'),t=r('.wiki-edit-meta [name=time]');
    return{top:Math.max(Math.abs(g.top-d.top),Math.abs(g.top-t.top)),height:Math.max(Math.abs(g.height-d.height),Math.abs(g.height-t.height)),after:d.left>=g.right&&t.left>=d.right,
      labels:[document.querySelector('.wiki-edit-meta [name=date]').ariaLabel,document.querySelector('.wiki-edit-meta [name=time]').title]};})()`);
  assert.ok(align.top<=0.5&&align.height<=0.5&&align.after,JSON.stringify(align));
  assert.deepEqual(align.labels,['Date','Time (optional)']);
  await fill(title,'Planning');
  // Clearing the date blocks the save with an error.
  await fill('.wiki-edit-meta [name=date]','');
  const writes1 = await writes();
  await pointerClick(save);
  await wait("document.querySelector('.wiki-status')?.textContent.trim().length>0");
  assert.equal(await writes(),writes1,'tag without a date is not saved');
  assert.ok(!(await pages()).some(p=>p.title==='Planning'));
  await fill('.wiki-edit-meta [name=date]',today);
  await fill(body,'Agenda **bold**');
  const before = await writes();
  await key('s',2);
  await heading('Planning');
  assert.equal(await writes(),before+1);
  let created = (await pages()).find(p=>p.title==='Planning');
  assert.deepEqual([created.tag,created.date,created.time??null,created.parentId??null],['meeting',today,null,null],'time is optional');
  assert.equal(await dom(`${row(created.id)}`,'el.classList.contains("is-current")&&el.getBoundingClientRect().height>0'),true);
  await centered(today);
  assert.deepEqual((await cal()).selected,[today],'saving a tagged page centres the calendar on it');
  // Editing shows the same meta row; a meta-only change (time) saves.
  await pointerClick('.wiki-edit');
  await visible(body);
  assert.deepEqual(await evaluate("[document.querySelector('.wiki-edit-meta [data-tag=meeting] input').checked,document.querySelector('.wiki-edit-meta [name=date]').value]"),[true,today]);
  await fill('.wiki-edit-meta [name=time]','10:30');
  await pointerClick(save);
  await heading('Planning');
  created = await getPage(created.id);
  assert.deepEqual([created.tag,created.date,created.time,created.title],['meeting',today,'10:30','Planning'],'meta-only edit saves');

  // Child page via the header ⋯ menu: inline, no save-location text, saved under the parent.
  await open('p-b','Beta notes');
  await pointerClick('.wiki-head-actions');
  await wait("!!document.querySelector('.wiki-tree-menu:popover-open')");
  const headMenu = await menuItems();
  assert.ok(['New subpage','Archive to MEETING','Archive to EVENT','Archive to INCIDENT'].every(x=>headMenu.includes(x)),JSON.stringify(headMenu));
  await key('Escape');
  await action('p-b','New subpage');
  await visible('.wiki-editor .wiki-title-input');
  assert.deepEqual(await evaluate("[!!document.querySelector('dialog[open]'),!!document.querySelector('.wiki-edit-where,.wiki-save-to'),/saved to|保存到/i.test(document.querySelector('.wiki-editor').textContent)]"),[false,false,false]);
  await fill(title,'Beta child');
  await pointerClick(save);
  await heading('Beta child');
  const child = (await pages()).find(p=>p.title==='Beta child');
  assert.deepEqual([child.parentId,child.tag??null],['p-b',null]);
  await action(child.id,'Delete page');
  await wait("document.querySelector('#confirm-dialog')?.open");
  await pointerClick('#confirm-yes');
  for(let i=0;i<50&&(await pages()).some(p=>p.title==='Beta child');i++) await new Promise(r=>setTimeout(r,100));
  assert.ok(!(await pages()).some(p=>p.title==='Beta child'));
  // Esc after typing asks before discarding a new subpage.
  await action('p-b','New subpage');
  await visible('.wiki-editor .wiki-title-input');
  await fill(title,'Beta draft');
  await key('Escape');
  await wait("document.querySelector('#confirm-dialog')?.open");
  await pointerClick('#confirm-yes');
  await heading('Beta notes');
  assert.ok(!(await pages()).some(p=>p.title==='Beta draft'),'Esc discards the unsaved new page');
  // The tagged page's ⋯ menu removes the tag.
  await open('m-am','Morning sync');
  await pointerClick('.wiki-head-actions');
  await wait("!!document.querySelector('.wiki-tree-menu:popover-open')");
  assert.ok((await menuItems()).includes('Remove tag'));
  await key('Escape');

  // ⋯ menu contents by kind.
  await openMenu('p-a');
  assert.deepEqual(await menuItems(),['Rename','New subpage','Move to…','Archive to MEETING','Archive to EVENT','Archive to INCIDENT','Delete page']);
  await key('Escape');
  await wait("!document.querySelector('.wiki-tree-menu:popover-open')");
  await openMenu('m-am');
  assert.deepEqual(await menuItems(),['Rename','Move to…','Archive to EVENT','Archive to INCIDENT','Remove tag','Delete page']);
  await key('Escape');

  // Page with children cannot be tagged.
  await open('p-a','Alpha guide');
  const snapshot = q(await pages());
  await pointerClick('.wiki-edit');
  await visible(body);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.wiki-edit-meta .wiki-seg input')].map(i=>[i.value,i.disabled])"),
    [['',false],['meeting',true],['event',true],['incident',true]],'a page with subpages cannot pick a tag');
  await pointerClick('[data-wiki-cancel]');
  await heading('Alpha guide');
  await action('p-a','Archive to EVENT');
  await wait("document.querySelector('.wiki-status')?.textContent.includes('Move its subpages out')");
  assert.equal(q(await pages()),snapshot);

  // Archive via menu, then undo.
  await action('p-b','Archive to EVENT');
  await wait(`!!document.querySelector('.wiki-cats ${row('p-b')}')`);
  assert.equal(await toast(),'Archived to EVENT');
  const archived = await getPage('p-b');
  assert.deepEqual([archived.tag,archived.date],['event',today]);
  await undo();
  await wait(`!!document.querySelector('.wiki-pages ${row('p-b')}')`);
  assert.equal((await getPage('p-b')).tag??null,null);

  // Drag and drop: before, after, inside, cycle refusal, onto a category, back to top level.
  await nativeDrop(page('p-refs'),row('p-a'),{top:true});
  await wait(`(${q(await order())})&&true`);
  assert.deepEqual((await order()).slice(0,2),['p-refs','p-a']);
  assert.match(await toast(),/Moved “References”/);
  await undo();
  await wait(`JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].wikiPages[0].id==='p-a'`);
  await nativeDrop(page('p-xss'),row('p-b'),{bottom:true});
  await wait(`(()=>{const ids=JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].wikiPages.map(p=>p.id);return ids.indexOf('p-xss')===ids.indexOf('p-b')+1;})()`);
  await nativeDrop(page('p-xss'),row('p-refs'));
  await wait(`JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].wikiPages.find(p=>p.id==='p-xss').parentId==='p-refs'`);
  const cycleBefore = q(await pages());
  await nativeDrop(page('p-refs'),row('p-xss'));
  assert.equal(q(await pages()),cycleBefore,'cannot drop into own descendant');
  await nativeDrop(page('p-b'),'[data-wiki-tag=incident]');
  await wait(`JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].wikiPages.find(p=>p.id==='p-b').tag==='incident'`);
  assert.equal(await toast(),'Archived to INCIDENT');
  assert.equal(await treeRows().then(r=>r.indexOf('cat:incident:2')>=0),true);
  const tagBefore = q(await pages());
  await nativeDrop(page('p-refs'),'[data-wiki-tag=meeting]');
  assert.equal(q(await pages()),tagBefore,'page with children cannot be dropped onto a tag');
  await nativeDrop(page('p-b'),row('p-a'),{bottom:true});
  await wait(`JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].wikiPages.find(p=>p.id==='p-b').tag==null`);
  const untagged = await getPage('p-b');
  assert.deepEqual([untagged.tag??null,untagged.date,untagged.parentId],[null,today,null]);
  assert.equal(await toast(),'Tag removed');

  // Move to…: only pages and top level, no self or descendants, NBSP indent.
  await action('p-refs','Move to…');
  await wait("document.querySelector('dialog.wiki-move')?.open");
  const choices = await evaluate("[...document.querySelectorAll('dialog.wiki-move select option')].map(o=>[o.value,o.textContent])");
  assert.deepEqual(choices.map(c=>c[0]),['','p-a','p-a1','p-b']);
  assert.equal(choices[2][1],'\u00a0\u00a0\u00a0Alpha child');
  assert.ok(!choices.some(c=>c[1].includes('\u3000')));
  await fill('dialog.wiki-move select','p-b');
  await evaluate("document.querySelector('dialog.wiki-move form')?.requestSubmit()??[...document.querySelectorAll('dialog.wiki-move button')].at(-1).click()");
  await wait(`(JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].wikiPages.find(p=>p.id==='p-refs').parentId==='p-b')||void(document.querySelector('dialog.wiki-move')?.open&&document.querySelector('dialog.wiki-move form').requestSubmit())`);
  await wait("!document.querySelector('dialog.wiki-move')?.open");
  await action('m-pm','Move to…');
  await wait("document.querySelector('dialog.wiki-move')?.open");
  await fill('dialog.wiki-move select','');
  await evaluate("document.querySelector('dialog.wiki-move form')?.requestSubmit()??[...document.querySelectorAll('dialog.wiki-move button')].at(-1).click()");
  await wait(`(JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].wikiPages.find(p=>p.id==='m-pm').tag==null)||void(document.querySelector('dialog.wiki-move')?.open&&document.querySelector('dialog.wiki-move form').requestSubmit())`);
  await wait("!document.querySelector('dialog.wiki-move')?.open");
  assert.deepEqual(await getPage('m-pm').then(p=>[p.date,p.time]),['2026-01-10','14:00']);

  // Editor: toolbar, @ picker groups, Esc closes only the picker, Ctrl+S saves.
  await open('p-a1','Alpha child');
  await pointerClick('.wiki-edit');
  await visible(body);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.wiki-tools [data-command]')].map(b=>b.dataset.command)"),
    ['heading1','heading2','bold','italic','strike','inlineCode','blockCode','bullets','numbers','tasks','quote','table','link','mention']);
  await evaluate(`(()=>{const s=document.querySelector(${q(body)});s.focus();s.setSelectionRange(s.value.length,s.value.length);})()`);
  await send('Input.insertText',{text:' @'});
  await visible(picker);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.wiki-picker-group')].map(g=>g.textContent)"),['STORY nodes','TRACK','TRACK › Work cards']);
  assert.ok(await evaluate("[...document.querySelectorAll('.wiki-picker [data-kind=track]')].some(o=>o.querySelector('.wiki-paused'))"));
  const pickerBox = await evaluate("(()=>{const p=document.querySelector('.wiki-picker').getBoundingClientRect(),f=document.querySelector('form.wiki-editor').getBoundingClientRect();return p.left>=f.left-1&&p.right<=f.right+1;})()");
  assert.equal(pickerBox,true,'picker stays inside the editor');
  await key('Escape');
  await wait("document.querySelector('.wiki-picker').hidden");
  assert.equal(await dom(body,'!!el.closest("form")'),true,'Esc with picker open keeps the editor');
  await evaluate(`(()=>{const s=document.querySelector(${q(body)});s.focus();s.setSelectionRange(s.value.length,s.value.length);})()`);
  await send('Input.insertText',{text:'@'});
  await visible(picker);
  await send('Input.insertText',{text:'live card'});
  await wait("document.querySelector('.wiki-picker [aria-selected=true]')?.dataset.kind==='card'");
  await key('Enter');
  await wait(`document.querySelector(${q(body)}).value.includes(${q(wikiReferenceHref('card','track-live','card'))})`);
  await wait("!!document.querySelector('.wiki-preview .wiki-chip[data-kind=card]')");
  await key('s',2);
  await heading('Alpha child');
  assert.ok((await getPage('p-a1')).markdown.includes(wikiReferenceHref('card','track-live','card')));
  await evaluate("document.querySelector('.wiki-prose .wiki-chip[data-kind=card]').click()");
  await visible('.project-focus-card[data-focus-id=card]');
  await pointerClick('#wiki-tab');
  await heading('Alpha child');

  // Save failure keeps the draft; draft guard on tab switch.
  await pointerClick('.wiki-edit');
  await visible(body);
  const wikiChip = `(()=>{const chip=document.querySelector('.wiki-edit-footer .wiki-dirty'),footer=chip.closest('.wiki-edit-footer').getBoundingClientRect(),r=chip.getBoundingClientRect(),message=chip.querySelector('.save-state-message').getBoundingClientRect(),icons=[...chip.querySelectorAll('[data-save-icon]')].filter(icon=>getComputedStyle(icon).display!=='none').map(icon=>icon.dataset.saveIcon);return {state:chip.dataset.state,role:chip.getAttribute('role'),label:chip.getAttribute('aria-label'),text:chip.textContent.trim(),icons,size:[Math.round(r.width),Math.round(r.height)],inside:r.left>=footer.left&&r.right<=footer.right&&r.top>=footer.top&&r.bottom<=footer.bottom,messageHidden:message.width<=1}})()`;
  const wikiChipLabels = {en:{saved:'Saved',draft:'Unsaved',error:'⚠ Edits not saved yet · don’t refresh'},zh:{saved:'已保存',draft:'未保存',error:'⚠ 修改还没存上 · 别刷新'}};
  const expectWikiChip = async (state,locale,where) => {
    const label = wikiChipLabels[locale][state];
    await wait(`document.querySelector('.wiki-edit-footer .wiki-dirty')?.getAttribute('aria-label')===${q(label)}`);
    assert.deepEqual(await evaluate(wikiChip),{state,role:'status',label,text:label,icons:[state],size:[22,22],inside:true,messageHidden:true},`WIKI editor save chip ${state} ${where}`);
  };
  await expectWikiChip('saved','en','after opening');
  await fill(body,'Unsaved text');
  for (const locale of ['zh','en']) {
    await evaluate(`import('/src/i18n.js').then(m=>m.setLocale(${q(locale)}))`);
    for (const width of [1440,768,390]) {
      await resize(width,width===390);
      await expectWikiChip('draft',locale,`${locale} ${width}`);
    }
  }
  await resize(1440);
  await evaluate('window.rejectWikiSave=true');
  await key('s',2);
  await wait("!!document.querySelector('.wiki-editor')&&document.querySelector(" + q(body) + ").value==='Unsaved text'");
  // A rejected save turns the editor chip red like the header and keeps it red while editing continues.
  await expectWikiChip('error','en','after a rejected save');
  assert.equal(await evaluate("document.querySelector('#save-state').dataset.state"),'error','header agrees with the editor chip');
  await fill(body,'Unsaved text, still editing');
  await expectWikiChip('error','en','while editing after a rejected save');
  // The red chip's tooltip opens upward and stays whole inside the viewport on hover and keyboard focus.
  {
    const chipSel = '.wiki-edit-footer .wiki-dirty';
    const tip = `(()=>{const c=document.querySelector(${q(chipSel)}),t=c.querySelector('.save-state-message'),r=t.getBoundingClientRect(),cr=c.getBoundingClientRect(),w=document.documentElement.clientWidth;
      const points=[[r.left+6,r.top+6],[r.right-6,r.top+6],[r.left+6,r.bottom-6],[r.right-6,r.bottom-6],[(r.left+r.right)/2,(r.top+r.bottom)/2]];
      return {inside:r.width>40&&r.left>=-0.5&&r.right<=w+0.5&&r.top>=-0.5&&r.bottom<=innerHeight+0.5,visible:points.every(([x,y])=>t.contains(document.elementFromPoint(x,y))),hit:points.map(([x,y])=>document.elementFromPoint(x,y)).map((e,i)=>t.contains(e)?null:i+':'+e?.tagName+'.'+e?.className).filter(Boolean),above:r.bottom<=cr.top,text:t.textContent.trim(),box:[r.left,r.right,r.top,r.bottom].map(Math.round)}})()`;
    // Keep the locale-change toast from covering the tooltip being measured.
    await evaluate("document.getElementById('toast').style.visibility='hidden'");
    for (const locale of ['en','zh']) {
      await evaluate(`import('/src/i18n.js').then(m=>m.setLocale(${q(locale)}))`);
      for (const width of [1440,768,390]) {
        await resize(width,width===390);
        await expectWikiChip('error',locale,`${locale} ${width} before the tooltip check`);
        await evaluate(`document.querySelector(${q(chipSel)}).scrollIntoView({block:'center'})`);
        const c = await evaluate(`(()=>{const r=document.querySelector(${q(chipSel)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',...c});
        await wait(`document.querySelector(${q(chipSel)}).matches(':hover')`);
        await new Promise(r=>setTimeout(r,60));
        const hovered = await evaluate(tip);
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
        await evaluate(`document.querySelector(${q(chipSel)}).focus()`);
        await new Promise(r=>setTimeout(r,60));
        const focused = await evaluate(tip);
        await evaluate(`document.querySelector(${q(chipSel)}).blur()`);
        if (process.env.UDON_TIP_LOG) console.log('wiki tip',locale,width,JSON.stringify(hovered.box),JSON.stringify(focused.box));
        for (const [how,got] of [['hover',hovered],['focus',focused]])
          assert.deepEqual({inside:got.inside,visible:got.visible,above:got.above,text:got.text},{inside:true,visible:true,above:true,text:wikiChipLabels[locale].error},`WIKI error tooltip fits on ${how} (${locale} ${width}): ${JSON.stringify(got)}`);
      }
    }
    await resize(1440);
    await evaluate("import('/src/i18n.js').then(m=>m.setLocale('en'))");
    await evaluate("document.getElementById('toast').style.visibility=''");
    await evaluate(`document.querySelector(${q(body)}).focus()`);
  }
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('zh'))");
  await expectWikiChip('error','zh','after a rejected save');
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('en'))");
  assert.equal(await dom(body,'el.value'),'Unsaved text, still editing','the draft is kept');
  assert.ok(!(await getPage('p-a1')).markdown.includes('Unsaved text'),'nothing was stored');
  // Recovery: the next save succeeds, so the editor closes and the header shows saved.
  await evaluate('window.rejectWikiSave=false');
  await key('s',2);
  await heading('Alpha child');
  assert.equal((await getPage('p-a1')).markdown,'Unsaved text, still editing');
  await wait("document.querySelector('#save-state').dataset.state==='saved'");
  await pointerClick('.wiki-edit');
  await visible(body);
  await expectWikiChip('saved','en','when reopened after recovery');
  await fill(body,'Unsaved text');
  await pointerClick('#know-me-tab');
  await visible('#confirm-no');
  await pointerClick('#confirm-no');
  await wait(`document.querySelector(${q(body)})?.value==='Unsaved text'`);
  await evaluate(`document.querySelector(${q(body)}).focus()`);
  await key('Escape');
  await visible('#confirm-yes');
  await pointerClick('#confirm-yes');
  await heading('Alpha child');

  // Delete with promotion.
  await action('p-b','Delete page');
  await visible('#confirm-body');
  assert.match(await dom('#confirm-body','el.textContent'),/subpages will be kept/);
  await pointerClick('#confirm-yes');
  await wait(`!JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].wikiPages.some(p=>p.id==='p-b')`);
  assert.equal((await getPage('p-refs')).parentId,null);

  // Calendar lives in the sidebar under the tree.
  assert.equal(await dom('.wiki-calendar-slot','!el.hidden&&el.parentElement.classList.contains("wiki-sidebar")'),true);

  // English layout at 1440 and 390.
  for (const [width,mobile] of [[1440,false],[390,true]]) {
    await resize(width,mobile);
    await open('m-am','Morning sync');
    assert.equal(await noHorizontalScroll(),true,`no horizontal scroll at ${width}`);
    const layout = await evaluate(`(()=>{const r=s=>document.querySelector(s).getBoundingClientRect();
      const side=r('.wiki-sidebar'),main=r('.wiki-main'),contents=document.querySelector('.wiki-contents');
      return{overlap:${mobile}?side.bottom>main.top+1:side.right>main.left+1,toc:contents.hidden||getComputedStyle(contents).display==='none',
        crumbsWrap:r('.wiki-breadcrumb').height>40};})()`);
    assert.equal(layout.overlap,false,`sidebar overlaps main at ${width}`);
    assert.equal(layout.crumbsWrap,false);
    if (mobile) {
      assert.equal(layout.toc,true);
      state = await cal();
      assert.deepEqual([state.folded,state.body,await dom('.wiki-cal-fold','el.getAttribute("aria-expanded")'),await dom('.wiki-tree','el.getBoundingClientRect().height>0')],['true',false,'false',true],'phone: tree open, calendar folded');
      await nav('.wiki-cal-fold');
      await wait("document.querySelector('.wiki-calendar-slot').dataset.folded==='false'");
      const phone = await evaluate(`(()=>{const s=document.querySelector('.wiki-calendar-slot'),days=[...s.querySelectorAll('.wiki-cal-day')],bar=s.querySelector('.wiki-cal-head').getBoundingClientRect(),m=s.querySelector('.wiki-cal-month'),t=s.querySelector('.wiki-cal-today').getBoundingClientRect();
        return{scroll:document.documentElement.scrollWidth<=innerWidth,grid:s.querySelector('.wiki-cal-grid').scrollWidth<=s.querySelector('.wiki-cal-grid').clientWidth+1,
          minWidth:Math.min(...days.map(d=>d.getBoundingClientRect().width)),month:m.scrollWidth<=m.clientWidth+1,today:t.top>=bar.top-1&&t.bottom<=bar.bottom+1,todayHeight:t.height,
          overflow:days.filter(d=>{const r=d.getBoundingClientRect();return[...d.querySelectorAll('.wiki-cal-number,.wiki-cal-dots i')].some(e=>{const x=e.getBoundingClientRect();return x.left<r.left-0.5||x.right>r.right+0.5;});}).length};})()`);
      assert.ok(phone.scroll&&phone.grid&&phone.month&&phone.today&&phone.overflow===0&&phone.minWidth>=35,JSON.stringify(phone));
      await nav('.wiki-cal-fold');
      await wait("document.querySelector('.wiki-calendar-slot').dataset.folded==='true'");
      await pointerClick('.wiki-edit');
      await visible(body);
      const seg = await evaluate("(()=>{const h=document.querySelector('.wiki-hint');return{hint:!h||getComputedStyle(h).display==='none',tabs:getComputedStyle(document.querySelector('.wiki-mode-tabs')).display!=='none',scroll:document.documentElement.scrollWidth<=innerWidth};})()");
      assert.deepEqual(seg,{hint:true,tabs:true,scroll:true});
      await key('Escape');
      await heading('Morning sync');
      await nav('.wiki-add');
      await visible('.wiki-editor .wiki-title-input');
      await evaluate("document.querySelector('.wiki-edit-meta [data-tag=event] input').click()");
      await wait("!document.querySelector('.wiki-edit-meta [name=date]').hidden");
      const meta = await evaluate(`(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),g=r('.wiki-edit-meta .wiki-seg'),d=r('.wiki-edit-meta [name=date]'),t=r('.wiki-edit-meta [name=time]');
        return{dialog:!!document.querySelector('dialog[open]'),wrapped:d.top>=g.bottom,left:Math.abs(d.left-g.left),right:Math.abs(t.right-g.right),row:Math.abs(d.top-t.top),
          fits:g.right<=innerWidth+1&&t.right<=innerWidth+1,oneLine:Math.max(...[...document.querySelectorAll('.wiki-edit-meta .wiki-seg label')].map(l=>l.getBoundingClientRect().height))<40,scroll:document.documentElement.scrollWidth<=innerWidth};})()`);
      assert.ok(!meta.dialog&&meta.wrapped&&meta.left<=0.5&&meta.right<=0.5&&meta.row<=0.5&&meta.fits&&meta.oneLine&&meta.scroll,JSON.stringify(meta));
      await pointerClick('[data-wiki-cancel]');
      await wait("document.querySelector('#confirm-dialog')?.open");
      await pointerClick('#confirm-yes');
      await wait("!document.querySelector('.wiki-editor')");
    }
  }
  await resize(1440);

  // Calendar look (option D) in both languages at desktop, tablet and phone widths, editable and read-only.
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:5,y:5});
  for (const locale of ['zh','en']) {
    await evaluate(`import('/src/i18n.js').then(m=>m.setLocale(${q(locale)}))`);
    await wait(`document.querySelector('.wiki-cal-weekdays span')?.textContent===${q(locale==='zh'?'日':'Su')}`);
    for (const [width,mobile] of [[1440,false],[768,false],[390,true]]) {
      await resize(width,mobile);
      await open('m-am','Morning sync');
      assertCalendarDesign(await evaluate(`(${calendarDesignFn})(document.querySelector('#wiki-host'))`),locale,`edit ${locale} ${width}`);
      assert.equal(await noHorizontalScroll(),true,`no horizontal scroll at ${width}`);
      assertCalendarDesign(await evaluate(readOnlyCalendarDesign),locale,`read-only ${locale} ${width}`);
    }
    await resize(1440);
    for (const side of [220,480]) {
      await evaluate(`document.querySelector('#wiki-host').style.setProperty('--wiki-side','${side}px')`);
      await wait(`Math.abs(document.querySelector('.wiki-sidebar').getBoundingClientRect().width-${side})<=1`);
      assertCalendarDesign(await evaluate(`(${calendarDesignFn})(document.querySelector('#wiki-host'))`),locale,`edit ${locale} sidebar ${side}`);
    }
    await evaluate("document.querySelector('#wiki-host').style.removeProperty('--wiki-side')");
  }

  // Tagged tree rows show a grey MM-DD before the title; the untagged tree and reading view stay unchanged.
  const dateRows = root=>`(()=>{const host=document.querySelector(${q(root)}),shown=e=>e.getBoundingClientRect().height>0;
    const leaf=[...host.querySelectorAll('.wiki-pages .wiki-row:not(.has-children)')].find(shown),tree=host.querySelector('.wiki-tree');
    return{leafRow:leaf.getBoundingClientRect().height,plainDates:host.querySelectorAll('.wiki-pages .wiki-date').length,
      plain:[...host.querySelectorAll('.wiki-pages .wiki-page')].every(b=>b.textContent===b.title&&!b.hasAttribute('aria-label')),
      scroll:host.scrollWidth<=host.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth&&tree.scrollWidth<=tree.clientWidth+1,
      tagged:[...host.querySelectorAll('.wiki-tagged .wiki-page')].filter(shown).map(b=>{const d=b.firstElementChild,s=getComputedStyle(d),r=d.getBoundingClientRect(),o=b.getBoundingClientRect();
        const range=document.createRange();range.selectNodeContents(b.lastChild);
        return{id:b.dataset.wikiPage,cls:d.className,text:d.textContent,style:[s.color,s.fontSize,s.fontWeight,s.fontVariantNumeric],label:b.getAttribute('aria-label'),title:b.title,
          wd:[...d.querySelectorAll('.wiki-wd')].map(w=>w.textContent),titleSize:getComputedStyle(b).fontSize,titleX:range.getClientRects()[0]?.left??range.getBoundingClientRect().left,dateWidth:r.width,
          rest:b.textContent.slice(d.textContent.length),row:b.closest('.wiki-row').getBoundingClientRect().height,
          full:r.width>20&&r.left>=o.left-0.5&&r.right<=o.right+0.5,clipped:b.scrollWidth>b.clientWidth+1};})};})()`;
  const WEEKDAYS = {en:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],zh:['周日','周一','周二','周三','周四','周五','周六']};
  const weekday = (date,locale)=>WEEKDAYS[locale][new Date(`${date}T00:00:00Z`).getUTCDay()];
  const dayLabel = (date,locale)=>`${date.slice(5)} ${weekday(date,locale)}`;
  const checkDates = (info,days,where,locale)=>{
    assert.equal(info.plainDates,0,`untagged pages show no date (${where})`);
    assert.ok(info.plain,`untagged page buttons keep their title text (${where})`);
    assert.ok(info.scroll,`no horizontal scroll with dates (${where})`);
    assert.deepEqual(info.tagged.map(r=>r.id).sort(),Object.keys(days).sort(),`tagged rows (${where})`);
    for (const r of info.tagged) {
      const md = dayLabel(days[r.id].date,locale);
      assert.match(r.text,/^\d\d-\d\d (Sun|Mon|Tue|Wed|Thu|Fri|Sat|周[日一二三四五六])$/);
      assert.deepEqual([r.cls,r.text,r.wd,r.style,r.titleSize,r.rest,r.title,r.label,r.row,r.full],
        ['wiki-date',md,[weekday(days[r.id].date,locale)],['rgb(138, 136, 134)','12px','400','tabular-nums'],'12px',days[r.id].title,days[r.id].title,`${md} ${days[r.id].title}`,info.leafRow,true],
        `tagged row ${r.id} (${where}) ${JSON.stringify(r)}`);
    }
    const xs = info.tagged.map(r=>r.titleX), ws = info.tagged.map(r=>r.dateWidth);
    assert.ok(Math.max(...xs)-Math.min(...xs)<=0.5&&Math.max(...ws)-Math.min(...ws)<=0.5,`tagged titles line up (${where}) ${JSON.stringify(info.tagged.map(r=>[r.id,r.titleX,r.dateWidth]))}`);
    return {x:xs[0],w:ws[0]};
  };
  const fixtureDays = Object.fromEntries((await pages()).filter(p=>p.tag).map(p=>[p.id,p]));
  const longTitle = 'Quarterly architecture review with the extended customer delivery team and partner engineering leads';
  const titleStart = {};
  for (const locale of ['en','zh']) {
    await evaluate(`import('/src/i18n.js').then(m=>m.setLocale(${q(locale)}))`);
    // Switching language re-renders the tree in place, so the weekday follows it without reopening anything.
    if (locale==='zh') await wait(`(()=>{const w=[...document.querySelectorAll('#wiki-host .wiki-wd')];return w.length>0&&w.every(e=>/^周[日一二三四五六]$/.test(e.textContent));})()`);
    for (const width of [1440,768,390]) {
      const where = `${locale} ${width}`;
      await resize(width,width===390);
      await open('m-am','Morning sync');
      await expandTree();
      const start = checkDates(await evaluate(dateRows('#wiki-host')),fixtureDays,where,locale);
      if (titleStart[width]) assert.ok(Math.abs(start.x-titleStart[width].x)<=0.5&&Math.abs(start.w-titleStart[width].w)<=0.5,`en and zh titles start at the same x (${where}) ${JSON.stringify([start,titleStart[width]])}`);
      else titleStart[width] = start;
      assert.deepEqual(await evaluate(`(()=>{const r=document.querySelector('#wiki-host .wiki-row.is-current');
        return[r.dataset.wikiRow,getComputedStyle(r.querySelector('.wiki-date')).color,getComputedStyle(r.querySelector('.wiki-page')).color];})()`),
        ['m-am','rgb(138, 136, 134)','rgb(0, 69, 120)'],`current row keeps a grey date (${where})`);
      const ax = (await send('Accessibility.getFullAXTree')).nodes.filter(n=>n.role?.value==='button').map(n=>n.name?.value);
      const stored = await pages();
      for (const p of stored) assert.ok(ax.includes(p.tag?`${dayLabel(p.date,locale)} ${p.title}`:p.title),`accessible name of ${p.id} (${where}) ${JSON.stringify(ax)}`);
      // Clicking the date opens the page; the reading view never shows the MM-DD prefix.
      await nav(`${page('i-1')} .wiki-date`);
      await heading('Outage');
      const reading = await evaluate("[document.querySelector('.wiki-page-heading h2').textContent,[...document.querySelectorAll('.wiki-breadcrumb > *')].map(e=>e.textContent.trim()).join(' ')]");
      assert.ok(reading[0]==='Outage'&&reading[1].endsWith('› 2026 › Outage')&&!reading.join(' ').includes('02-02')&&!reading.join(' ').includes(weekday(fixtureDays['i-1'].date,locale)),`reading view has no date prefix (${where}) ${reading}`);
      // Search results keep the date; untagged matches stay plain.
      await fill('.wiki-find','sync');
      await wait(`!document.querySelector(${q(row('i-1'))})||document.querySelector(${q(row('i-1'))}).getBoundingClientRect().height===0`);
      const found = await evaluate(dateRows('#wiki-host').replace("leaf=[...host.querySelectorAll('.wiki-pages .wiki-row:not(.has-children)')].find(shown)","leaf=host.querySelector('.wiki-tagged')"));
      checkDates(found,Object.fromEntries(stored.filter(p=>p.tag&&p.title.includes('sync')).map(p=>[p.id,p])),`${where} search`,locale);
      await fill('.wiki-find','');
      await visible(page('i-1'));
      // Read-only receivers see the same dates; long titles keep the date and ellipsize the title.
      const ro = await evaluate(`(async()=>{
        const {createWikiView}=await import('/src/wiki.js'), {markdownTokens}=await import('/src/event-markdown.js');
        const host=document.createElement('div');host.id='wiki-date-ro';
        host.style.cssText='position:fixed;inset:0;background:white;z-index:9999;display:grid';document.body.append(host);
        const src=[{id:'ro-root',parentId:null,title:'Root',markdown:'Root'},{id:'ro-child',parentId:'ro-root',title:'Child',markdown:'Child'},
          {id:'ro-m',parentId:null,title:'Shared meeting',markdown:'Meet',tag:'meeting',date:'2026-04-01',time:'08:15'},
          {id:'ro-long',parentId:null,title:${q(longTitle)},markdown:'Long',tag:'meeting',date:'2026-03-07',time:null},
          {id:'ro-i',parentId:null,title:'Old incident',markdown:'Inc',tag:'incident',date:'2024-05-05',time:null}];
        const pages=src.map(({markdown,...p})=>({tag:null,date:null,time:null,...p,tokens:markdownTokens(markdown)}));
        window.wikiDateView=createWikiView({host,getPages:()=>pages,getMentions:()=>new Map(),readOnly:true,
          savePages:()=>{},onDraftChange:()=>{},confirmAction:()=>true,openMention:()=>false});
        await new Promise(r=>requestAnimationFrame(r));
        host.querySelectorAll(':is(.wiki-fold,.wiki-dot-toggle)[aria-expanded=false]').forEach(b=>b.click());
        host.querySelector('[data-wiki-page=ro-m]').click();
        await new Promise(r=>requestAnimationFrame(r));
        return pages;})()`);
      const roInfo = await evaluate(dateRows('#wiki-date-ro'));
      checkDates(roInfo,Object.fromEntries(ro.filter(p=>p.tag).map(p=>[p.id,p])),`${where} read-only`,locale);
      assert.deepEqual(Object.fromEntries(roInfo.tagged.map(r=>[r.id,r.text])),
        locale==='zh'?{'ro-m':'04-01 周三','ro-long':'03-07 周六','ro-i':'05-05 周日'}:{'ro-m':'04-01 Wed','ro-long':'03-07 Sat','ro-i':'05-05 Sun'},`read-only weekdays (${where})`);
      assert.ok(roInfo.tagged.find(r=>r.id==='ro-long').clipped,`long tagged title is ellipsized (${where})`);
      assert.deepEqual(await evaluate(`(()=>{const host=document.querySelector('#wiki-date-ro'),r=host.querySelector('.wiki-row.is-current');
        const out=[r.dataset.wikiRow,getComputedStyle(r.querySelector('.wiki-date')).color,host.querySelector('.wiki-page-heading h2').textContent];
        window.wikiDateView.destroy();host.remove();return out;})()`),['ro-m','rgb(138, 136, 134)','Shared meeting'],`read-only current row (${where})`);
    }
  }
  // Weekdays are calendar-date facts: a local midnight that does not exist (Kiritimati skipped 1994-12-31) or a two-digit year must not shift them.
  for (const timezoneId of ['Pacific/Kiritimati','America/Los_Angeles']) {
    await send('Emulation.setTimezoneOverride',{timezoneId});
    for (const locale of ['en','zh']) {
      await evaluate(`import('/src/i18n.js').then(m=>m.setLocale(${q(locale)}))`);
      const where = `${timezoneId} ${locale}`;
      const tz = await evaluate(`(async()=>{
        const {createWikiView}=await import('/src/wiki.js'), {markdownTokens}=await import('/src/event-markdown.js');
        const host=document.createElement('div');host.id='wiki-date-tz';
        host.style.cssText='position:fixed;inset:0;background:white;z-index:9999;display:grid';document.body.append(host);
        const src=[{id:'tz-gap',parentId:null,title:'Skipped day',markdown:'Gap',tag:'meeting',date:'1994-12-31',time:null},
          {id:'tz-99',parentId:null,title:'Year ninety-nine',markdown:'Old',tag:'incident',date:'0099-01-01',time:null}];
        const pages=src.map(({markdown,...p})=>({tag:null,date:null,time:null,...p,tokens:markdownTokens(markdown)}));
        window.wikiDateTz=createWikiView({host,getPages:()=>pages,getMentions:()=>new Map(),readOnly:true,
          savePages:()=>{},onDraftChange:()=>{},confirmAction:()=>true,openMention:()=>false});
        await new Promise(r=>requestAnimationFrame(r));
        host.querySelectorAll(':is(.wiki-fold,.wiki-dot-toggle)[aria-expanded=false]').forEach(b=>b.click());
        await new Promise(r=>requestAnimationFrame(r));
        return [Intl.DateTimeFormat().resolvedOptions().timeZone,new Date(1994,11,31).getDate(),
          Object.fromEntries([...host.querySelectorAll('.wiki-tagged .wiki-page')].map(b=>[b.dataset.wikiPage,[b.firstElementChild.textContent,b.getAttribute('aria-label')]]))];})()`);
      assert.equal(tz[0],timezoneId,`timezone override applied (${where})`);
      if (timezoneId==='Pacific/Kiritimati') assert.equal(tz[1],1,`1994-12-31 has no local midnight in Kiritimati (${where})`);
      const expected = locale==='zh'?{'tz-gap':'12-31 周六','tz-99':'01-01 周四'}:{'tz-gap':'12-31 Sat','tz-99':'01-01 Thu'};
      assert.deepEqual(tz[2],{'tz-gap':[expected['tz-gap'],`${expected['tz-gap']} Skipped day`],'tz-99':[expected['tz-99'],`${expected['tz-99']} Year ninety-nine`]},`weekday ignores local time zone (${where})`);
      const ax = (await send('Accessibility.getFullAXTree')).nodes.filter(n=>n.role?.value==='button').map(n=>n.name?.value);
      assert.ok(ax.includes(`${expected['tz-gap']} Skipped day`)&&ax.includes(`${expected['tz-99']} Year ninety-nine`),`accessible weekday names (${where})`);
      await evaluate("window.wikiDateTz.destroy();document.querySelector('#wiki-date-tz').remove();delete window.wikiDateTz");
    }
  }
  await send('Emulation.setTimezoneOverride',{timezoneId:''});
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('en'))");
  await resize(1440);

  // Peer customer has its own empty wiki.
  await pointerClick(`.rail [data-customer=${q(peerId)}]`);
  await visible('.wiki-empty');

  await verifyReadOnlyWiki({evaluate,wait});
}

async function verifyReadOnlyWiki({evaluate,wait}) {
  const result = await evaluate(`(async()=>{
    const {createWikiView}=await import('/src/wiki.js'), {markdownTokens}=await import('/src/event-markdown.js');
    const host=document.createElement('div');host.id='wiki-ro-host';
    host.style.cssText='position:fixed;inset:0;width:1440px;height:900px;background:white;z-index:9999;display:grid';
    document.body.append(host);
    window.roCalls={save:0,draft:0,confirm:0};
    const src=[
      {id:'ro-root',parentId:null,title:'Root',markdown:'{{toc}}\\n\\n# Root\\n\\n## Beta\\n\\n[Child](udon-wiki:page:ro-child)\\n\\n[Hidden](udon-wiki:node:secret)\\n\\n[Meet](udon-wiki:page:%5B%22ro-m%22%5D)'},
      {id:'ro-child',parentId:'ro-root',title:'Child',markdown:'Child text'},
      {id:'ro-m',parentId:null,title:'Shared meeting',markdown:'Meet',tag:'meeting',date:'2026-04-01',time:'08:15'},
      {id:'ro-i',parentId:null,title:'Old incident',markdown:'Inc',tag:'incident',date:'2024-05-05',time:null}
    ];
    const pages=src.map(({markdown,...p})=>({tag:null,date:null,time:null,...p,tokens:markdownTokens(markdown)}));
    const view=createWikiView({host,getPages:()=>pages,getMentions:()=>new Map(),readOnly:true,
      savePages:()=>{window.roCalls.save++;},onDraftChange:()=>{window.roCalls.draft++;},confirmAction:()=>{window.roCalls.confirm++;return true;},openMention:()=>false});
    await new Promise(r=>requestAnimationFrame(r));
    const frame0=()=>new Promise(r=>requestAnimationFrame(r));
    const shown=s=>[...host.querySelectorAll(s)].filter(e=>e.getBoundingClientRect().height>0&&!e.closest('[hidden]')).length;
    const out={
      readonly:host.dataset.readonly,
      hidden:['.wiki-add','.wiki-edit','.wiki-head-actions','.wiki-page-actions','.wiki-edit-meta','.wiki-editor'].map(shown),
      draggable:host.querySelectorAll('[draggable=true]').length,
      inputs:[...host.querySelectorAll('input,textarea,select')].filter(e=>!e.classList.contains('wiki-find')&&e.getBoundingClientRect().height>0).length,
      cats:[...host.querySelectorAll('.wiki-cat')].map(c=>c.dataset.wikiTag+':'+c.querySelector('.wiki-count').textContent),
      mask:host.querySelector('.wiki-prose .wiki-mask')?.textContent,leak:host.querySelector('.wiki-prose').textContent.includes('Hidden'),
      draft:[view.hasDraft(),await view.flush()]
    };
    {const side=host.querySelector('.wiki-sidebar'),s=side.getBoundingClientRect(),t=host.querySelector('.wiki-tree').getBoundingClientRect(),c=host.querySelector('.wiki-calendar-slot').getBoundingClientRect();
      out.pin={bottom:Math.abs(c.bottom-(s.top+side.clientTop+side.clientHeight-parseFloat(getComputedStyle(side).paddingBottom)))<=1,gap:c.top-t.bottom>=8,scroll:host.scrollWidth<=host.clientWidth+1};}
    {const all=host.querySelector('.wiki-fold-all'),rows=()=>[...host.querySelectorAll('.wiki-tree [data-wiki-page]')].filter(e=>e.getBoundingClientRect().height>0).map(e=>e.dataset.wikiPage);
      const dot=()=>host.querySelector('[data-wiki-tag=meeting] .wiki-dot-toggle'),res=host.querySelector('.wiki-resize'),width=()=>Math.round(host.querySelector('.wiki-sidebar').getBoundingClientRect().width);
      if(all.dataset.action==='expand')all.click();
      out.foldAll=[all.disabled,all.dataset.action,all.textContent.trim()];all.click();await frame0();
      out.foldAll.push(all.dataset.action,rows().join(','));all.click();await frame0();
      out.foldAll.push(rows().join(','));
      dot().click();out.dot=[dot().tagName,dot().getAttribute('aria-expanded'),rows().includes('ro-m')];dot().click();out.dot.push(dot().getAttribute('aria-expanded'));
      out.resize=[getComputedStyle(res).display!=='none',width()];
      res.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));out.resize.push(width());
      res.dispatchEvent(new PointerEvent('pointerdown',{button:0,pointerId:1,clientX:300,bubbles:true}));
      res.dispatchEvent(new PointerEvent('pointermove',{pointerId:1,clientX:340,bubbles:true}));
      res.dispatchEvent(new PointerEvent('pointerup',{pointerId:1,clientX:340,bubbles:true}));out.resize.push(width());
      res.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));out.resize.push(width(),localStorage.getItem('udon.wiki-side.v1'));}
    host.querySelectorAll(':is(.wiki-fold,.wiki-dot-toggle)[aria-expanded=false]').forEach(b=>b.click());
    host.querySelector('[data-wiki-page=ro-m]').click();
    await new Promise(r=>requestAnimationFrame(r));
    out.tagged=[host.querySelector('.wiki-page-heading h2').textContent,[...host.querySelectorAll('.wiki-breadcrumb > *')].map(e=>e.textContent.trim()).join(' ')];
    const frame=()=>new Promise(r=>requestAnimationFrame(r)), row4=()=>[...host.querySelectorAll('.wiki-cal-day[data-row="4"]')].map(d=>d.dataset.date);
    const day=date=>host.querySelector('.wiki-cal-day[data-date=\x22'+date+'\x22]'), list=()=>host.querySelector('.wiki-cal-list');
    out.cal={shown:shown('.wiki-cal-grid'),days:host.querySelectorAll('.wiki-cal-day').length,centred:row4().includes('2026-04-01'),add:host.querySelectorAll('.wiki-cal-add').length};
    host.querySelector('[data-wiki-page=ro-root]').click(); await frame();
    host.querySelector('.wiki-cal-grid').dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true,cancelable:true})); await frame();
    out.cal.scrolled=row4().includes('2026-04-08');
    day('2026-04-02').click(); await frame();
    out.cal.list=[list().hidden,list().querySelector('.wiki-cal-list-heading')?.textContent,shown('.wiki-cal-add'),host.querySelectorAll('.wiki-cal-add').length];
    day('2026-04-01').click(); await frame();
    out.cal.opened=host.querySelector('.wiki-page-heading h2').textContent;
    host.querySelector('[data-wiki-page=ro-root]').click(); await frame();
    host.querySelector('.wiki-cal-grid').dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true,cancelable:true})); await frame();
    [...host.querySelectorAll('.wiki-prose .wiki-chip')].filter(c=>c.dataset.kind==='page').pop()?.click(); await frame();
    out.cal.link=[host.querySelector('.wiki-page-heading h2').textContent,row4().includes('2026-04-01')];
    host.querySelector('[data-wiki-page=ro-root]').click();
    host.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true}));
    host.querySelector('[data-wiki-page=ro-root]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    host.querySelector('[data-wiki-page=ro-root]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',altKey:true,bubbles:true}));
    await new Promise(r=>requestAnimationFrame(r));
    out.after=[...host.querySelectorAll('[data-wiki-page]')].map(b=>b.dataset.wikiPage);
    out.dialogs=host.querySelectorAll('dialog[open],.wiki-tree-menu:popover-open,.wiki-editor').length;
    out.calls=window.roCalls;
    view.destroy();host.remove();
    return out;
  })()`);
  assert.equal(result.readonly,'true');
  assert.deepEqual(result.hidden,[0,0,0,0,0,0]);
  assert.equal(result.draggable,0);
  assert.equal(result.inputs,0);
  assert.deepEqual(result.cats,['meeting:1','event:0','incident:1']);
  assert.equal(result.mask,'🔒 Unshared reference'); assert.equal(result.leak,false);
  assert.deepEqual(result.draft,[false,true]);
  assert.deepEqual(result.pin,{bottom:true,gap:true,scroll:true},'read-only calendar sits at the sidebar bottom at 1440');
  assert.deepEqual(result.foldAll,[false,'collapse','','expand','ro-root','ro-root,ro-child,ro-m,ro-i'],'read-only fold-all works');
  assert.deepEqual(result.dot,['BUTTON','false',false,'true'],'read-only tag dot folds');
  assert.deepEqual(result.resize,[true,292,308,348,292,null],'read-only sidebar width is adjustable');
  assert.deepEqual(result.tagged,['Shared meeting','WIKI › MEETING › 2026 › Shared meeting']);
  assert.deepEqual(result.cal,{shown:1,days:42,centred:true,add:0,scrolled:true,list:[false,'Apr 2 · No pages',0,0],opened:'Shared meeting',link:['Shared meeting',true]});
  assert.equal(result.dialogs,0);
  assert.deepEqual(result.calls,{save:0,draft:0,confirm:0});
  assert.equal(result.after[0],'ro-root');
}

export function legacyEventWorkspace() {
  const legacy = fixtureCustomer('legacy-events','Legacy events','Legacy');
  return {version:2,view:'customer',activeCustomerId:legacy.id,customers:[legacy]};
}

// Legacy EVENT data (still stored with events/eventFolders) opens as tagged WIKI pages in the tree and calendar.
export async function verifyLegacyEventPages({send,evaluate,wait,pointerClick,screenshot}) {
  const resize = async(width,mobile=false)=>{ await send('Emulation.setDeviceMetricsOverride',{width,height:mobile?844:960,deviceScaleFactor:1,mobile}); await wait(breakpointApplied(width)); };
  const heading = text=>wait(`document.querySelector(${q(readingTitle)})?.textContent===${q(text)}&&!document.querySelector('.wiki-reading').hidden`);
  const show = id=>evaluate(`(()=>{const host=document.querySelector('#wiki-host');
    host.querySelectorAll(':is(.wiki-fold,.wiki-dot-toggle)[aria-expanded=false]').forEach(b=>b.click());
    const el=host.querySelector(${q(page(id))});el?.scrollIntoView({block:'center'});return !!el;})()`);
  const layout = ()=>evaluate(`(()=>{const host=document.querySelector('#wiki-host'),box=s=>host.querySelector(s)?.getBoundingClientRect();
    const a=box('.wiki-page-heading h2'),b=box('.wiki-meta'),hit=(x,y)=>x&&y&&x.width&&y.width&&x.left<y.right&&y.left<x.right&&x.top<y.bottom&&y.top<x.bottom;
    return{scroll:document.documentElement.scrollWidth<=innerWidth&&host.scrollWidth<=host.clientWidth+1,overlap:!!hit(a,b)};})()`);
  await pointerClick('#wiki-tab');
  await wait("!document.querySelector('#wiki-host').hidden&&!!document.querySelector('.wiki-tree .wiki-cats')");
  const stored = JSON.parse(await evaluate("localStorage.getItem('udon.workspace.v1')")).customers[0];
  assert.equal('events' in stored,false,'the client never writes legacy EVENT fields back');
  for (const [locale,heads] of [['en',['Legacy Event','Legacy Wiki']],['zh',['Legacy Event','Legacy Wiki']]]) {
    await evaluate(`import('/src/i18n.js').then(m=>m.setLocale(${q(locale)}))`);
    await new Promise(resolve=>setTimeout(resolve,100));
    for (const width of [1440,768,390]) {
      await resize(width,width===390);
      assert.equal(await show('event-root'),true,'migrated event appears in the merged tree');
      const cats = await evaluate("[...document.querySelectorAll('#wiki-host .wiki-cat')].map(c=>c.dataset.wikiTag+':'+c.querySelector('.wiki-count').textContent)");
      assert.deepEqual(cats,['meeting:1','event:1','incident:0'],'legacy events land in their tag categories');
      await evaluate(`document.querySelector(${q(page('event-root'))}).click()`);
      await heading(heads[0]);
      const calendar = await evaluate(`(()=>{const day=document.querySelector('.wiki-cal-day[data-date="2026-03-17"]');
        return{selected:day?.getAttribute('aria-pressed'),dots:[...(day?.querySelectorAll('.wiki-cal-dots i')||[])].map(i=>i.dataset.tag)};})()`);
      assert.deepEqual(calendar,{selected:'true',dots:['meeting','event']},'both legacy events show on their calendar date');
      const chips = await evaluate("[...document.querySelectorAll('.wiki-prose .wiki-chip')].map(c=>[c.dataset.kind,c.textContent.trim(),c.tagName])");
      assert.deepEqual(chips.map(c=>c[0]),['node','card','card','page'],'every legacy reference becomes a Wiki chip');
      assert.ok(chips.every(c=>c[2]==='BUTTON'||c[2]==='A'),'references stay clickable');
      assert.deepEqual(await layout(),{scroll:true,overlap:false},`no horizontal scroll or overlap at ${width}px`);
      await screenshot?.(`wiki-legacy-${locale==='en'?'en':'zh'}-${width}`);
      await evaluate("[...document.querySelectorAll('.wiki-prose .wiki-chip')].find(c=>c.dataset.kind==='page').click()");
      await heading(heads[1]);
    }
  }
  await resize(1440);
}
