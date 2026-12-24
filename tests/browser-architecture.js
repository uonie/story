import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import messages from '../src/architecture-messages.js';

const wikiRow = id => `[data-wiki-row="${id}"]`, wikiHeading = '#wiki-host .wiki-page-heading h2';
// Legacy EVENT records: loading converts them to tagged WIKI pages with the same IDs.
const archived = {id:'handoff',title:'Service handoff',type:'incident',date:'2026-03-17',time:'',folderId:'runbook',
  body:[{type:'text',text:'Fictional details. Not copied into an architecture diagram.'}]};
// A v1 diagram: one node links to a converted page, the other to an EVENT that no longer exists.
const legacyDiagram = {id:'legacy',title:'Legacy flow',nodes:[
  {id:'api',type:'service',title:'API gateway',x:80,y:80,eventId:'handoff'},
  {id:'db',type:'database',title:'Orders DB',x:420,y:80,eventId:'deleted-event'}],edges:[{id:'e1',source:'api',target:'db'}]};
const fixture = (diagrams = [legacyDiagram]) => ({
  version:2,view:'customer',activeCustomerId:'atlas',
  customers:[
    {id:'atlas',name:'Atlas Lab',events:[archived,{...archived,id:'same-title',date:'2026-03-19'}],eventFolders:[{id:'runbook',name:'Runbook'}],architectureDiagrams:diagrams},
    {id:'kepler',name:'Kepler Lab',events:[{...archived,title:'Kepler-only event',type:'event',folderId:undefined}],eventFolders:[]}
  ].map(customer=>({...customer,graph:{version:1,nodes:[],edges:[]},viewport:{x:30,y:30,zoom:1},viewInitialized:true}))
});
const cspProbe = "window.__csp=[];document.addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI));";
const x6Loaded = "performance.getEntriesByType('resource').some(entry=>entry.name.includes('arch-x6'))";
const graphOf = "document.querySelector('#architecture-host').architectureView?.editor?.graph";

export async function smokeArchitecture({send,evaluate,poll,pointerClick,key,reload,workspaceStored}) {
  const wait = expression => poll(() => evaluate(expression));
  const click = async selector => { await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`); await pointerClick(selector); };
  const diagrams = async () => (await workspaceStored()).customers.find(item=>item.id==='atlas').architectureDiagrams;
  const openArch = async () => { await click('#architecture-tab'); await wait(`!!${graphOf} || !!document.querySelector('#architecture-host .arch-empty:not([hidden])')`); };
  const nodes = () => evaluate(`${graphOf}.getNodes().length`);
  const setTitle = value => evaluate(`(el=>{el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})(document.querySelector('.arch-title'))`);
  const draftOf = id => evaluate(`import('/src/architecture-cache.js').then(m=>m.loadDraft('atlas',${JSON.stringify(id)})).then(d=>d?d.baseRev:'none')`);
  const openPage = async id => { await evaluate(`[...document.querySelectorAll('.arch-page')].find(b=>b.dataset.page===${JSON.stringify(id)})?.click()`); await wait(`${graphOf} && document.querySelector('.arch-page[aria-selected=true]')?.dataset.page===${JSON.stringify(id)}`); };
  const tabTitles = () => evaluate("[...document.querySelectorAll('.arch-page')].map(b=>[b.dataset.page,b.textContent.trim()])");
  const activeTab = () => evaluate("document.querySelector('.arch-page[aria-selected=true]')?.textContent.trim()");
  const ctrl = async (letter) => { for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:letter,code:`Key${letter.toUpperCase()}`,windowsVirtualKeyCode:letter.toUpperCase().charCodeAt(0),modifiers:2}); };
  const {identifier:csp} = await send('Page.addScriptToEvaluateOnNewDocument',{source:cspProbe});
  try {
    // Lazy loading: the vendored X6 bundle is fetched only when ARCH opens.
    await reload(JSON.stringify(fixture()));
    await click('#wiki-tab'); await wait("!!document.querySelector('#wiki-host .wiki-page-heading, #wiki-host [data-wiki-row]')");
    assert.equal(await evaluate(x6Loaded),false,'X6 is not loaded by the home page or other tabs');
    await openArch();
    assert.equal(await evaluate(x6Loaded),true,'opening ARCH loads the X6 bundle');
    assert.equal(await evaluate("document.querySelector('#architecture-tab').textContent.trim()"),'ARCH');

    // v1 → v2 lazy migration: report shown, storage untouched until the first edit, v1 kept as backup.
    await wait("!!document.querySelector('.arch-notice-info')");
    assert.equal(await evaluate("document.querySelectorAll('.arch-notice-info').length"),1);
    assert.equal((await diagrams())[0].schema,undefined,'opening alone never writes');
    assert.equal(await nodes(),2);
    const links = await evaluate("[...document.querySelectorAll('.arch-link-list [data-open-link]')].map(b=>({id:b.dataset.openLink,disabled:b.disabled}))");
    assert.deepEqual(links,[{id:'api',disabled:false},{id:'db',disabled:true}],'resolved and broken WIKI links');
    await setTitle('Renamed flow');
    const migrated = await poll(async () => { const [doc] = await diagrams(); return doc?.schema===2 && doc; });
    await sleep(600);
    assert.equal(await draftOf('legacy'),'none','a clean save leaves no draft behind');
    assert.equal(migrated.title,'Renamed flow');
    assert.deepEqual(migrated.v1,legacyDiagram,'original v1 diagram is preserved for rollback');
    assert.deepEqual(migrated.shapes.map(shape=>shape.link),[{type:'wiki',id:'handoff'},{type:'wiki',id:'deleted-event'}]);
    assert.ok(migrated.shapes.every(shape=>!('links' in shape)&&shape.link.type==='wiki'),'no EVENT link type survives and one WIKI link keeps the legacy field');

    // A visible WIKI link opens the converted page.
    await click('.arch-link-list [data-open-link="api"]');
    await wait(`document.querySelector(${JSON.stringify(wikiHeading)})?.textContent.trim()==='Service handoff'`);
    await openArch();

    // Editing: palette add, Delete, Ctrl+Z, Ctrl+Y, new page.
    const before = await nodes();
    await click('.arch-groups .arch-shape[data-kind]');
    await wait(`${graphOf}.getNodes().length===${before+1}`);
    await evaluate(`(()=>{const g=${graphOf};g.cleanSelection();g.select(g.getNodes().at(-1));document.querySelector('.arch-canvas').focus();})()`);
    await key('Delete'); await wait(`${graphOf}.getNodes().length===${before}`);
    await ctrl('z'); await wait(`${graphOf}.getNodes().length===${before+1}`);
    await ctrl('y'); await wait(`${graphOf}.getNodes().length===${before}`);
    await click('.arch-page-new');
    await wait("document.querySelectorAll('.arch-page').length===2");
    await poll(async () => (await diagrams()).length===2);

    // Conflict: a draft based on an older revision must not overwrite the stored diagram.
    const [current] = await diagrams();
    const staleRev = (current.rev ?? 0) - 1;
    const plantStale = () => evaluate(`import('/src/architecture-cache.js').then(m=>m.saveDraft('atlas',${JSON.stringify({...current,v1:undefined,title:'Stale draft'})},${staleRev}))`);
    const draftBaseRev = () => evaluate(`import('/src/architecture-cache.js').then(m=>m.loadDraft('atlas',${JSON.stringify(current.id)})).then(d=>d?d.baseRev:'none')`);
    const openConflict = async () => {
      await reload();
      await openArch();
      await evaluate(`[...document.querySelectorAll('.arch-page')].find(b=>b.dataset.page===${JSON.stringify(current.id)})?.click()`);
      await wait("!!document.querySelector('.arch-notice-conflict')");
    };
    await plantStale();
    await openConflict();
    assert.equal((await diagrams())[0].title,'Renamed flow','stale draft is not written');
    assert.equal(await activeTab(),'Stale draft','the active page tab matches the restored draft title');
    assert.equal(await evaluate("document.querySelector('.arch-title').value"),'Stale draft');
    await sleep(800);
    assert.equal(await draftBaseRev(),staleRev,'an unresolved conflict draft keeps its original base revision');
    // A second refresh must still treat the draft as a conflict and never autosave it over the newer diagram.
    await openConflict();
    await sleep(2200);
    assert.equal(await evaluate("document.querySelectorAll('.arch-notice-conflict').length"),1,'conflict prompt persists across refreshes');
    assert.deepEqual((await diagrams())[0],current,'no write while the conflict is unresolved');
    assert.equal(await draftBaseRev(),staleRev);
    await evaluate("document.querySelectorAll('.arch-notice-conflict button')[1].click()");
    const copies = await poll(async () => { const list = await diagrams(); return list.length===3 && list; });
    assert.match(copies[2].title,/^Stale draft (copy|副本)$/);
    assert.equal(copies[0].title,'Renamed flow');
    assert.deepEqual(copies[0],current,'saving a copy leaves the original diagram untouched');
    assert.equal(copies[2].shapes.length,current.shapes.length,'the copy holds the draft content');
    assert.equal(await draftBaseRev(),'none','the conflict draft is cleared after saving a copy');
    assert.equal(await evaluate("document.querySelector('.arch-title').value"),copies[2].title,'the toolbar title follows the saved copy');
    await sleep(600);
    assert.equal(await draftOf(copies[2].id),'none','saving a copy leaves no ghost draft');
    await reload(); await openArch(); await openPage(copies[2].id);
    assert.deepEqual(await tabTitles(),(await diagrams()).map(d=>[d.id,d.title]),'after switching pages every tab shows its own title');
    assert.equal(await evaluate("document.querySelector('.arch-title').value"),copies[2].title,'the copy title persists after a refresh');
    // Reload from server: the draft is dropped and the stored (winning) content is shown.
    await plantStale();
    await openConflict();
    await evaluate("document.querySelectorAll('.arch-notice-conflict button')[0].click()");
    await wait("!document.querySelector('.arch-notice-conflict') && document.querySelector('.arch-title').value==='Renamed flow'");
    assert.equal(await draftBaseRev(),'none','reloading from the server clears the conflict draft');
    assert.equal(await activeTab(),'Renamed flow','the active page tab shows the reloaded title');
    await sleep(2000);
    assert.equal(await evaluate("document.querySelectorAll('.arch-notice-conflict').length"),0);
    assert.deepEqual((await diagrams())[0],current,'reloading from the server writes nothing');

    // A clean save leaves no draft, so a newer save from another session opens without a false conflict.
    const noNoticeNoWrite = async (expected,why) => {
      await sleep(2000);
      assert.equal(await evaluate("document.querySelectorAll('.arch-notice-conflict, .arch-notice-info').length"),0,`${why}: no conflict or restored-draft notice`);
      assert.deepEqual((await diagrams())[0],expected,`${why}: nothing is written`);
    };
    const backup = await workspaceStored();
    await setTitle('Saved by A');
    await poll(async () => (await diagrams())[0].title==='Saved by A');
    await sleep(600);
    assert.equal(await draftOf(current.id),'none','autosave leaves no draft behind');
    const newer = await workspaceStored(), newerDoc = newer.customers.find(item=>item.id==='atlas').architectureDiagrams[0];
    Object.assign(newerDoc,{title:'Saved by B',rev:(newerDoc.rev ?? 0)+1});
    await reload(JSON.stringify(newer)); await openArch(); await openPage(current.id);
    await wait("document.querySelector('.arch-title').value==='Saved by B'");
    await noNoticeNoWrite(newerDoc,'another session saved');
    // Restoring an older backup shows the backup, not a leftover draft of the later save.
    const backupDoc = backup.customers.find(item=>item.id==='atlas').architectureDiagrams[0];
    await setTitle('Edited after backup');
    await poll(async () => (await diagrams())[0].title==='Edited after backup');
    await sleep(600);
    await reload(JSON.stringify(backup)); await openArch(); await openPage(current.id);
    await wait(`document.querySelector('.arch-title').value===${JSON.stringify(backupDoc.title)}`);
    await noNoticeNoWrite(backupDoc,'an older backup was restored');

    // Layout: no horizontal scrolling and no overlapping toolbar buttons.
    const setLocale = async locale => { await evaluate(`import('/src/i18n.js').then(m=>m.setLocale(${JSON.stringify(locale)}))`); await sleep(300); };
    const statusKeys = ['saved','dirty','saving','conflictShort'];
    const chipStates = {saved:'saved',dirty:'draft',saving:'saving',conflictShort:'error'};
    const chipStatus = `(()=>{const c=document.querySelector('.arch-status'),m=c?.querySelector('.save-state-message'),icons=[...c?.querySelectorAll('[data-save-icon]')||[]].filter(p=>getComputedStyle(p).display!=='none').map(p=>p.dataset.saveIcon),r=c?.getBoundingClientRect();
      return c&&{text:m.textContent.trim(),label:c.getAttribute('aria-label'),state:c.dataset.state,role:c.getAttribute('role'),icons,width:Math.round(r.width),messageWidth:m.getBoundingClientRect().width};})()`;
    const assertStatus = (status,locale,where) => {
      const key = statusKeys.find(k=>messages[`architecture.${k}`][locale]===status?.text);
      assert.ok(key,`save status "${status?.text}" is localized (${where})`);
      assert.deepEqual({state:status.state,label:status.label,role:status.role,icons:status.icons},{state:chipStates[key],label:status.text,role:'status',icons:[chipStates[key]]},`save status is an icon chip (${where})`);
      assert.ok(status.width>=24&&status.width<=28&&status.messageWidth<=1,`save status text is visually hidden behind the icon (${where})`);
    };
    // Give the properties panel a long WIKI link label so wrapping/ellipsis is exercised.
    const longText = 'Customer-facing API gateway with authentication, rate limiting and regional request routing';
    await evaluate(`(()=>{const g=${graphOf},n=g.getNodes().find(n=>n.getData()?.links?.length);g.cleanSelection();g.select(n);})()`);
    await wait("!!document.querySelector('.arch-props textarea[data-p=text]')");
    await evaluate(`(el=>{el.value=${JSON.stringify(longText)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})(document.querySelector('.arch-props textarea[data-p=text]'))`);
    await evaluate(`void ${graphOf}.cleanSelection()`);
    await wait(`[...document.querySelectorAll('.arch-link-list button')].some(b=>b.textContent.includes(${JSON.stringify(longText)}))`);
    const toolbarFit = `(()=>{
      const bar=document.querySelector('.arch-bar'),b=bar.getBoundingClientRect(),vw=document.documentElement.clientWidth,outside=[],clipped=[];
      for(const el of bar.querySelectorAll('button, summary, input, .arch-status, .arch-zoom')){
        if(el.closest('.arch-menu-list'))continue;const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;
        const name=el.dataset.a||el.className;
        if(r.left<b.left-0.5||r.right>b.right+0.5||r.top<b.top-0.5||r.bottom>b.bottom+0.5||r.left<-0.5||r.right>vw+0.5)outside.push(name+' '+Math.round(r.left)+'-'+Math.round(r.right)+'/'+Math.round(b.right));
        if((el.matches('button, summary'))&&el.scrollWidth>el.clientWidth+1)clipped.push(name);
      }
      const p=document.querySelector('.arch-props'),shown=p&&getComputedStyle(p).display!=='none';
      return {outside,clipped,props:shown?p.scrollWidth-p.clientWidth:0,status:${chipStatus}};
    })()`;
    for (const [width,height,mobile] of [[390,844,true],[768,1024,true],[1440,900,false]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
      await new Promise(done => setTimeout(done,300));
      const layout = await evaluate(`(()=>{
        const root=document.scrollingElement, arch=document.querySelector('.arch');
        const els=[...document.querySelectorAll('.arch-bar button, .arch-bar summary, .arch-bar input')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&!el.closest('.arch-menu-list');}),boxes=els.map(el=>el.getBoundingClientRect()),pairs=[];
        let overlap=0;
        for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],b=boxes[j];if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1){overlap++;pairs.push((els[i].dataset.a||els[i].className)+'/'+(els[j].dataset.a||els[j].className));}}
        const buttons=[...document.querySelectorAll('.arch-bar button')].filter(el=>el.offsetWidth);
        return {pairs,scroll:root.scrollWidth-root.clientWidth,arch:arch.scrollWidth-arch.clientWidth,overlap,minHeight:Math.min(...buttons.map(b=>b.getBoundingClientRect().height))};
      })()`);
      assert.equal(layout.scroll,0,`no page horizontal scroll at ${width}px`);
      assert.ok(layout.arch<=0,`ARCH fits at ${width}px`);
      assert.equal(layout.overlap,0,`toolbar controls do not overlap at ${width}px: ${layout.pairs.join(', ')}`);
      if (width===390) assert.ok(layout.minHeight>=32,'mobile buttons are at least 32px');
      for (const locale of ['zh','en']) {
        await setLocale(locale);
        const fit = await evaluate(toolbarFit);
        assert.deepEqual(fit.outside,[],`toolbar controls stay inside the toolbar and viewport at ${locale} ${width}px`);
        assert.deepEqual(fit.clipped,[],`toolbar labels are not clipped at ${locale} ${width}px`);
        assert.ok(fit.props<=0,`properties sidebar has no inner horizontal scroll at ${locale} ${width}px (${fit.props}px)`);
        assertStatus(fit.status,locale,`${locale} ${width}px`);
        // Shapes/Properties only exist as drawer toggles on phones; desktop already shows both panels.
        const drawers = `(()=>{const r=document.querySelector('.arch'),q=a=>document.querySelector('.arch-bar [data-a='+a+']'),shown=el=>getComputedStyle(el).display!=='none';
          return ['palette','props'].map(a=>({a,visible:shown(q(a)),expanded:q(a).getAttribute('aria-expanded'),controls:document.getElementById(q(a).getAttribute('aria-controls'))===r.querySelector('.arch-'+a),panel:shown(r.querySelector('.arch-'+a))}));})()`;
        const initial = await evaluate(drawers);
        assert.deepEqual(initial.map(d=>[d.a,d.visible,d.expanded,d.controls]),[['palette',width<=760,'false',true],['props',width<=760,'false',true]],`drawer buttons only show on phones (${locale} ${width}px)`);
        if (width<=760) {
          assert.deepEqual(initial.map(d=>d.panel),[false,false],'phone drawers start closed');
          const toggle = async a => { await evaluate(`document.querySelector('.arch-bar [data-a=${a}]').click()`); return (await evaluate(drawers)).map(d=>[d.expanded,d.panel]); };
          assert.deepEqual(await toggle('palette'),[['true',true],['false',false]],'Shapes opens the shape drawer');
          assert.deepEqual(await toggle('props'),[['false',false],['true',true]],'Properties swaps to the properties drawer');
          assert.deepEqual(await toggle('props'),[['false',false],['false',false]],'Properties closes its drawer');
        } else {
          assert.deepEqual(initial.map(d=>d.panel),[true,true],`desktop shows both panels by default (${width}px)`);
          // Desktop icon toggles at both toolbar ends hide a panel completely and give its width to the canvas.
          const labels = {zh:{palette:['隐藏图形栏','显示图形栏'],props:['隐藏属性栏','显示属性栏']},en:{palette:['Hide shapes panel','Show shapes panel'],props:['Hide properties panel','Show properties panel']}}[locale];
          const panels = `(()=>{const r=document.querySelector('.arch'),bar=[...document.querySelectorAll('.arch-bar button')].filter(el=>el.offsetWidth),shown=el=>getComputedStyle(el).display!=='none',c=document.querySelector('.arch-canvas').getBoundingClientRect(),g=${graphOf};
            return {ends:[bar[0].dataset.a,bar.at(-1).dataset.a],canvas:Math.round(c.width),graph:Math.round(g.container.clientWidth),stored:localStorage.getItem('udon.arch.panels.v1'),
              toggles:['palette','props'].map(p=>{const b=document.querySelector('.arch-bar [data-panel='+p+']');return [b.getAttribute('aria-expanded'),b.getAttribute('aria-label'),b.title,document.getElementById(b.getAttribute('aria-controls'))===r.querySelector('.arch-'+p),shown(r.querySelector('.arch-'+p))];})};})()`;
          const flip = async panel => { await evaluate(`document.querySelector('.arch-bar [data-panel=${panel}]').click()`); await sleep(150); return evaluate(panels); };
          const start = await evaluate(panels);
          assert.deepEqual(start.ends,['togglePalette','toggleProps'],`panel toggles sit at the toolbar ends (${locale} ${width}px)`);
          assert.deepEqual(start.toggles,[['true',labels.palette[0],labels.palette[0],true,true],['true',labels.props[0],labels.props[0],true,true]],`panel toggles expose state and labels (${locale} ${width}px)`);
          const noPalette = await flip('palette');
          assert.deepEqual(noPalette.toggles.map(t=>[t[0],t[1],t[4]]),[['false',labels.palette[1],false],['true',labels.props[0],true]],'hiding the shapes panel');
          assert.ok(noPalette.canvas>start.canvas+150,`canvas widens when shapes are hidden (${start.canvas}->${noPalette.canvas})`);
          const none = await flip('props');
          assert.deepEqual(none.toggles.map(t=>[t[0],t[1],t[4]]),[['false',labels.palette[1],false],['false',labels.props[1],false]],'hiding both panels');
          assert.ok(none.canvas>noPalette.canvas+200,`canvas widens when properties are hidden (${noPalette.canvas}->${none.canvas})`);
          assert.ok(Math.abs(none.graph-none.canvas)<=2,`graph resizes to the widened canvas (${none.graph}/${none.canvas})`);
          assert.deepEqual(JSON.parse(none.stored),{palette:false,props:false},'panel visibility is stored for all diagrams');
          const layout = await evaluate("document.scrollingElement.scrollWidth-document.scrollingElement.clientWidth");
          assert.equal(layout,0,'hidden panels cause no horizontal scroll');
          await flip('palette'); const back = await flip('props');
          assert.deepEqual([back.canvas,back.graph].map(v=>Math.abs(v-start.canvas)<=2),[true,true],'showing both panels restores the canvas width');
          assert.deepEqual(JSON.parse(back.stored),{palette:true,props:true},'restored visibility is stored');
        }
        if (process.env.UDON_ARCH_SHOTS) {
          await mkdir(process.env.UDON_ARCH_SHOTS,{recursive:true});
          const {data} = await send('Page.captureScreenshot',{format:'png'});
          await writeFile(resolve(process.env.UDON_ARCH_SHOTS,`arch-${locale}-${width}.png`),Buffer.from(data,'base64'));
        }
      }
    }
    // Panel visibility survives a reload and applies to every diagram; phones keep their drawers.
    await evaluate("localStorage.setItem('udon.arch.panels.v1',JSON.stringify({palette:false,props:true}))");
    await reload(); await openArch();
    const hiddenAfterReload = "(()=>{const r=document.querySelector('.arch'),shown=el=>getComputedStyle(el).display!=='none';return [shown(r.querySelector('.arch-palette')),shown(r.querySelector('.arch-props')),document.querySelector('.arch-bar [data-panel=palette]').getAttribute('aria-expanded')];})()";
    assert.deepEqual(await evaluate(hiddenAfterReload),[false,true,'false'],'stored hidden shapes panel survives a reload');
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true}); await sleep(300);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.arch-bar [data-panel]')].map(b=>getComputedStyle(b).display)"),['none','none'],'phones hide the desktop panel toggles');
    await evaluate("document.querySelector('.arch-bar [data-a=palette]').click()");
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.arch-palette')).display!=='none'"),true,'phone Shapes drawer still opens when the desktop shapes panel is hidden');
    await evaluate("document.querySelector('.arch-bar [data-a=palette]').click()");
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await evaluate("localStorage.removeItem('udon.arch.panels.v1')");
    // Loading directly in English localizes the save status too.
    await reload(); await openArch();
    await wait("document.querySelector('.arch-status .save-state-message')?.textContent.trim().length>0");
    assertStatus(await evaluate(chipStatus),'en','direct English load');
    await setLocale('zh');
    await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});

    // A rejected save (not a conflict) turns the chip red like the header, keeps the draft, and recovers on the next good save.
    const failedLabel = {zh:'⚠ 修改还没存上 · 别刷新',en:'⚠ Edits not saved yet · don’t refresh'};
    const chipIs = (state,label) => `(()=>{const c=document.querySelector('.arch-status');return c?.dataset.state===${JSON.stringify(state)}&&c.getAttribute('aria-label')===${JSON.stringify(label)}&&c.querySelector('.save-state-message').textContent.trim()===${JSON.stringify(label)};})()`;
    const failedId = (await diagrams())[0].id, failedTitle = (await diagrams())[0].title;
    await evaluate(`(()=>{if(window.__archSetItem)return;const set=window.__archSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
      if(k==='udon.workspace.v1'&&window.__failArch)throw new DOMException('Quota','QuotaExceededError');return set.call(this,k,v);};})()`);
    await evaluate('window.__failArch=true');
    await setTitle('Rejected by the store');
    await wait(chipIs('error',failedLabel.zh));
    const failedChip = await evaluate(chipStatus);
    assert.deepEqual({state:failedChip.state,icons:failedChip.icons,role:failedChip.role},{state:'error',icons:['error'],role:'status'},'failed save shows the error icon');
    assert.ok(failedChip.width>=24&&failedChip.width<=28&&failedChip.messageWidth<=1,'failed chip keeps its size with hidden text');
    assert.equal(await evaluate("document.querySelector('#save-state').dataset.state"),'error','header agrees with the ARCH chip');
    assert.notEqual(await draftOf(failedId),'none','a rejected save keeps the draft');
    assert.equal((await diagrams())[0].title,failedTitle,'nothing was stored');
    // The error tooltip stays fully visible inside the viewport and the ARCH panel, on hover and keyboard focus.
    // Both the ARCH chip and the global #save-state chip keep the whole tooltip visible (ARCH: inside the ARCH panel too).
    const tipFits = (chipSel,areaSel) => `(()=>{const c=document.querySelector(${JSON.stringify(chipSel)}),t=c.querySelector('.save-state-message'),r=t.getBoundingClientRect(),a=${areaSel?`document.querySelector(${JSON.stringify(areaSel)}).getBoundingClientRect()`:'{left:0,right:innerWidth,top:0,bottom:innerHeight}'};
      const box={left:Math.max(0,a.left),right:Math.min(document.documentElement.clientWidth,a.right),top:Math.max(0,a.top),bottom:Math.min(innerHeight,a.bottom)};
      const inside=r.width>40&&r.left>=box.left-0.5&&r.right<=box.right+0.5&&r.top>=box.top-0.5&&r.bottom<=box.bottom+0.5;
      const points=[[r.left+6,r.top+6],[r.right-6,r.top+6],[r.left+6,r.bottom-6],[r.right-6,r.bottom-6],[(r.left+r.right)/2,(r.top+r.bottom)/2]];
      const hit=points.map(([x,y])=>document.elementFromPoint(x,y)).filter(e=>!t.contains(e)).map(e=>e?.className||String(e));
      return {inside,visible:!hit.length,hit,left:Math.round(r.left),right:Math.round(r.right),top:Math.round(r.top),bottom:Math.round(r.bottom),areaLeft:Math.round(box.left),text:t.textContent.trim(),label:c.getAttribute('aria-label'),state:c.dataset.state};})()`;
    const checkTip = async (chipSel,areaSel,name,expected) => {
      await evaluate(`document.querySelector(${JSON.stringify(chipSel)}).scrollIntoView({block:'center',inline:'nearest'})`);
      const center = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(chipSel)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:center.x,y:center.y});
      await wait(`document.querySelector(${JSON.stringify(chipSel)}).matches(':hover')`); await sleep(50);
      const hovered = await evaluate(tipFits(chipSel,areaSel));
      assert.ok(hovered.inside&&hovered.visible&&hovered.state==='error'&&hovered.text===(expected??hovered.label),`${name} hover tooltip fits: ${JSON.stringify(hovered)}`);
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
      await evaluate(`document.querySelector(${JSON.stringify(chipSel)}).focus()`); await sleep(50);
      const focused = await evaluate(tipFits(chipSel,areaSel));
      assert.ok(focused.inside&&focused.visible&&focused.state==='error'&&focused.text===(expected??focused.label),`${name} focus tooltip fits: ${JSON.stringify(focused)}`);
      await evaluate(`document.querySelector(${JSON.stringify(chipSel)}).blur()`);
      return {hovered,focused};
    };
    const globalFailed = {zh:'⚠ 本机存储写不进去 · 请导出备份',en:'⚠ Local storage failed · export a backup'};
    for (const locale of ['en','zh']) {
      await setLocale(locale); await wait(chipIs('error',failedLabel[locale]));
      for (const width of [1440,768,390]) {
        await send('Emulation.setDeviceMetricsOverride',{width,height:width<500?844:900,deviceScaleFactor:1,mobile:width<500});
        await sleep(150);
        await checkTip('.arch-status','#architecture-host .arch',`${locale} ${width} ARCH`,failedLabel[locale]);
        const global = await checkTip('#save-state',null,`${locale} ${width} global`,globalFailed[locale]);
        assert.ok(global.hovered.text.length>4&&global.hovered.top>await evaluate("document.querySelector('#save-state').getBoundingClientRect().bottom"),`${locale} ${width} global tooltip still opens below the chip`);
        if (process.env.UDON_TIP_LOG) console.log('global tip',locale,width,JSON.stringify(global.hovered));
        // Hosted headers wrap and push the chip to the left edge (and the Story header will move it again): pin it there to prove the fit is position-independent.
        await evaluate("document.querySelector('#save-state').style.cssText='position:fixed;left:6px;top:8px;z-index:50'");
        const pinned = await checkTip('#save-state',null,`${locale} ${width} global pinned left`,globalFailed[locale]);
        assert.ok(pinned.hovered.top>=36,`${locale} ${width} pinned global tooltip still opens below the chip`);
        await evaluate("document.querySelector('#save-state').style.cssText=''");
        if (process.env.UDON_TIP_LOG) console.log('pinned tip',locale,width,JSON.stringify(pinned.hovered),JSON.stringify(pinned.focused));
      }
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
    await setLocale('en');
    await wait(chipIs('error',failedLabel.en));
    // Editing on while the store still rejects never falls back to the grey draft chip.
    await setTitle('Still rejected');
    const seen = new Set();
    for (let i=0;i<30;i++) { seen.add(await evaluate("document.querySelector('.arch-status').dataset.state")); await sleep(100); }
    assert.ok(!seen.has('draft')&&!seen.has('saved')&&seen.has('error'),`chip stays red while saves keep failing: ${[...seen]}`);
    await evaluate('window.__failArch=false');
    await wait(chipIs('saved',messages['architecture.saved'].en));
    await poll(async () => (await diagrams())[0].title==='Still rejected');
    await poll(async () => (await draftOf(failedId))==='none');
    await setLocale('zh');

    await checkPageTabs({send,evaluate,poll,wait,reload,openArch,openPage,diagrams});

    // 2000 cells open quickly with virtual rendering.
    const big = await evaluate("import('/src/architecture-model.js').then(m=>{const d=m.generateArchitectureDoc(2000,'Perf');return {doc:d,cells:m.architectureCellCount(d)};})");
    assert.equal(big.doc.shapes.length,2000,`generated ${big.cells} cells`);
    await reload(JSON.stringify(fixture([big.doc])));
    const started = Date.now();
    await openArch();
    await wait(`${graphOf}?.getNodes().length===${big.doc.shapes.length}`);
    const elapsed = Date.now()-started;
    assert.ok(elapsed<8000,`2000 cells opened in ${elapsed}ms`);
    assert.equal(await evaluate(`${graphOf}.options.virtual`),true,'large diagrams use virtual rendering');
    // The shape limit is checked in the editor, not by the store, so the chip keeps its state.
    await wait(chipIs('saved',messages['architecture.saved'].zh));
    await evaluate("document.querySelector('.arch-groups .arch-shape[data-kind]').click()");
    await wait(`document.querySelector('.arch-notices')?.textContent.includes(${JSON.stringify(messages['architecture.error.limit'].zh)})`);
    assert.equal(await evaluate(chipIs('saved',messages['architecture.saved'].zh)),true,'a shape-limit error leaves the chip saved');

    assert.deepEqual(await evaluate('window.__csp'),[],'no CSP violations');
    await checkArchitectureReadOnly({send,evaluate,poll});
    assert.deepEqual(await evaluate('window.__csp'),[],'no CSP violations in read-only view');
    await checkArchitectureColors({evaluate,poll});
    await checkArchitectureConnectDrag({evaluate});
    await checkArchitectureRouting({evaluate});
    console.log(`PASS Architecture: lazy X6, v1 migration with backup, WIKI links, editing keys, conflict copy, layout 390/768/1440, 2000 cells in ${elapsed}ms, zero CSP violations.`);
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:csp});
  }
}

// Colours: Fill/Stroke/Text tabs share one Story-palette grid; every pick is one undoable step.
export async function checkArchitectureColors({evaluate}) {
  const result = await evaluate(`(async () => {
    const {createArchitectureView} = await import('/src/architecture.js');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:99;background:#fff;display:flex';
    document.body.append(host);
    const docs = [{schema:2,id:'c1',title:'Colours',meta:{grid:true,snap:true,gridSize:10,defaultRoute:'orth',bg:'#ffffff'},
      shapes:[{id:'a',kind:'rect',x:40,y:40,w:120,h:60,text:'A'},{id:'b',kind:'rect',x:320,y:40,w:120,h:60,text:'B',style:{fc:'#abcdef'}}],
      edges:[{id:'e1',src:'a',tgt:'b',route:'orth',points:[]}]}];
    const view = createArchitectureView({host,getDiagrams:()=>docs,getWikiPages:()=>[],onChange:()=>true,onOpenLink:()=>true,scope:'local'});
    const editor = await view.ready;
    for (let i = 0; !editor.graph && i < 100; i++) await new Promise(done=>setTimeout(done,50));
    const graph = editor.graph, tick = () => new Promise(done=>setTimeout(done,30));
    const q = s => host.querySelector('.arch-props '+s), qa = s => [...host.querySelectorAll('.arch-props '+s)];
    const node = id => graph.getCellById(id), body = id => host.querySelector('[data-cell-id="'+id+'"] [magnet], [data-cell-id="'+id+'"] path, [data-cell-id="'+id+'"] rect');
    const attr = (id,sel,name) => node(id).getAttrByPath(sel+'/'+name);
    const select = async id => { graph.cleanSelection(); graph.select(node(id)); await tick(); };
    const out = {};
    // Defaults are palette colours, so nothing shows as custom.
    await select('a');
    out.tabs = qa('[role=tablist] [role=tab]').map(t=>[t.dataset.archColorTab,t.getAttribute('aria-selected'),t.getAttribute('aria-controls')]);
    out.panel = [q('#arch-color-panel')?.getAttribute('role'),q('#arch-color-panel')?.getAttribute('aria-labelledby')];
    out.swatches = qa('.arch-swatch').length;
    out.labelled = qa('.arch-swatch').every(b=>b.getAttribute('aria-label')&&b.hasAttribute('aria-pressed'));
    out.fillPressed = q('.arch-swatch[aria-pressed=true]')?.dataset.color;
    out.fillNone = !!q('[data-arch-color=fill][data-color=none]');
    out.defaultCustom = q('.arch-chip-custom').getAttribute('aria-pressed');
    out.defaults = [attr('a','body','stroke'),attr('a','label','fill'),graph.getCellById('e1').getAttrByPath('line/stroke')];
    // Stroke tab: one click changes the node, one undo restores it.
    q('[data-arch-color-tab=stroke]').click(); await tick();
    out.strokeTab = [q('[data-arch-color-tab=stroke]').getAttribute('aria-selected'),q('.arch-color-field').dataset.colorKey,document.activeElement?.dataset.archColorTab];
    q('[data-arch-color=stroke][data-color="#F4364C"]').click(); await tick();
    out.picked = [attr('a','body','stroke'),node('a').getData().style?.stroke,q('[data-arch-color=stroke][aria-pressed=true]')?.dataset.color,document.activeElement?.dataset.color];
    graph.undo(); await tick();
    out.undone = [attr('a','body','stroke'),node('a').getData().style?.stroke ?? null];
    // Fill and stroke accept None; it is stored as 'none' and rendered as no paint.
    q('[data-arch-color=stroke][data-color=none]').click(); await tick();
    q('[data-arch-color-tab=fill]').click(); await tick();
    q('[data-arch-color=fill][data-color=none]').click(); await tick();
    out.none = [node('a').getData().style,attr('a','body','fill'),attr('a','body','stroke'),q('[data-arch-color=fill][data-color=none]').getAttribute('aria-pressed')];
    // Text has no None.
    q('[data-arch-color-tab=fc]').click(); await tick();
    out.textNone = !!q('[data-arch-color=fc][data-color=none]');
    // Keyboard: arrows move focus in the grid and between tabs; Enter picks.
    const keydown = (el,key) => el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    const first = q('.arch-swatch[tabindex="0"]'); first.focus(); keydown(first,'ArrowRight');
    out.arrow = [document.activeElement?.classList.contains('arch-swatch'),document.activeElement!==first,document.activeElement?.tabIndex];
    keydown(q('[data-arch-color-tab=fc]'),'ArrowLeft'); await tick();
    out.tabKey = q('[role=tab][aria-selected=true]')?.dataset.archColorTab;
    // Custom hex is kept and shown as the selected Custom choice.
    await select('b'); q('[data-arch-color-tab=fc]').click(); await tick();
    const chip = q('.arch-chip-custom');
    out.custom = [node('b').getData().style.fc,attr('b','label','fill'),chip.dataset.custom,chip.getAttribute('aria-pressed'),chip.querySelector('.arch-color-hex')?.textContent,chip.getAttribute('aria-label'),qa('.arch-swatch[aria-pressed=true]').length];
    const native = q('.arch-color-native[data-p=fc]'); native.value = '#123456'; native.dispatchEvent(new Event('change',{bubbles:true})); await tick();
    out.native = [node('b').getData().style.fc,q('.arch-chip-custom .arch-color-hex')?.textContent];
    graph.undo(); await tick();
    out.nativeUndo = node('b').getData().style.fc;
    // Edges: no tabs, no None; data and SVG both update.
    graph.cleanSelection(); graph.select(graph.getCellById('e1')); await tick();
    out.edgeUi = [qa('[role=tab]').length,!!q('[data-color=none]'),qa('.arch-swatch').length,q('.arch-swatch[aria-pressed=true]')?.dataset.color];
    q('[data-arch-color=edgeStroke][data-color="#0078D4"]').click(); await tick();
    const line = host.querySelector('[data-cell-id="e1"] path[stroke]:not([stroke=transparent])')?.getAttribute('stroke');
    out.edge = [graph.getCellById('e1').getData().style.stroke,graph.getCellById('e1').getAttrByPath('line/stroke'),line];
    // A freshly added shape uses the remapped palette defaults.
    graph.cleanSelection();
    host.querySelector('.arch-groups .arch-shape[data-kind=rect]')?.click(); await tick();
    const fresh = graph.getNodes().at(-1);
    out.fresh = [fresh.getAttrByPath('body/stroke'),fresh.getAttrByPath('body/fill'),fresh.getAttrByPath('label/fill')];
    view.destroy(); host.remove();
    return out;
  })()`);
  assert.deepEqual(result.tabs,[['fill','true','arch-color-panel'],['stroke','false','arch-color-panel'],['fc','false','arch-color-panel']],'Fill/Stroke/Text tabs');
  assert.deepEqual(result.panel,['tabpanel','arch-color-tab-fill']);
  assert.equal(result.swatches,39,'the shared grid shows the full Story palette');
  assert.equal(result.labelled,true,'every swatch has a colour name and a pressed state');
  assert.equal(result.fillPressed,'#FFFFFF','default fill is a palette colour');
  assert.equal(result.fillNone,true,'Fill offers None');
  assert.equal(result.defaultCustom,'false','defaults never show as Custom');
  assert.deepEqual(result.defaults,['#091F2C','#091F2C','#B1B3B3'],'stroke, text and edge defaults are palette colours');
  assert.deepEqual(result.strokeTab,['true','stroke','stroke'],'switching tabs keeps focus on the tab');
  assert.deepEqual(result.picked,['#F4364C','#F4364C','#F4364C','#F4364C'],'a swatch click recolours the node at once');
  assert.deepEqual(result.undone,['#091F2C',null],'one undo restores the colour');
  assert.deepEqual(result.none,[{stroke:'none',fill:'none'},'none','none','true'],'None is stored as none and rendered');
  assert.equal(result.textNone,false,'Text offers no None');
  assert.deepEqual(result.arrow,[true,true,0],'arrow keys move a roving focus through the grid');
  assert.equal(result.tabKey,'stroke','arrow keys switch tabs');
  assert.deepEqual(result.custom.slice(0,5).concat(result.custom[6]),['#abcdef','#abcdef','true','true','#ABCDEF',0],'a custom hex is kept and shown as Custom');
  assert.ok(Object.values(messages['architecture.colorCustomValue']).map(text => text.replace('{value}','#ABCDEF')).includes(result.custom[5]),'Custom names its hex');
  assert.deepEqual(result.native,['#123456','#123456'],'Custom… writes through the native picker');
  assert.equal(result.nativeUndo,'#abcdef','undo restores the custom hex');
  assert.deepEqual(result.edgeUi,[0,false,39,'#B1B3B3'],'edges use the grid without tabs or None');
  assert.deepEqual(result.edge,['#0078D4','#0078D4','#0078D4'],'edge colour updates data and SVG');
  assert.deepEqual(result.fresh,['#091F2C','#FFFFFF','#091F2C'],'new shapes use palette defaults');
  console.log('PASS Architecture colours: shared palette tabs, undo, None only for fill/stroke, custom hex kept, edge colour, palette defaults, keyboard.');
}

// Connect and bend drags: a dragged connector keeps the side it was pulled from; pointercancel rolls a drag back with no undo step left behind.
export async function checkArchitectureConnectDrag({evaluate}) {
  const result = await evaluate(`(async () => {
    const {createArchitectureView} = await import('/src/architecture.js');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:99;background:#fff;display:flex';
    document.body.append(host);
    const tick = (ms = 40) => new Promise(done=>setTimeout(done,ms));
    let seq = 0;
    const base = () => ({schema:2,id:'drag'+(++seq),rev:1,title:'Drag',meta:{grid:true,snap:true,gridSize:10,defaultRoute:'orthogonal',bg:'#ffffff'},
      shapes:[{id:'a',kind:'rect',x:40,y:40,w:120,h:60,text:'A'},{id:'b',kind:'rect',x:360,y:40,w:120,h:60,text:'B'}],edges:[]});
    let docs = [base()], view = null, graph = null;
    const mount = async () => {
      view?.destroy();
      view = createArchitectureView({host,getDiagrams:()=>docs,getWikiPages:()=>[],onChange:list=>{ docs = list; return true; },onOpenLink:()=>true,scope:'local'});
      const editor = await view.ready;
      for (let i = 0; !editor.graph && i < 100; i++) await tick(50);
      graph = editor.graph; await tick(150);
    };
    const reset = async () => { docs = [base()]; await mount(); };
    const node = id => graph.getCellById(id);
    const select = async cell => { graph.cleanSelection(); graph.select(cell); await tick(); };
    const centre = el => { const r = el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; };
    const at = (x,y) => graph.localToClient(x,y);
    const fire = (target,type,p,id = 7) => target.dispatchEvent(new PointerEvent(type,{pointerId:id,pointerType:'touch',isPrimary:true,button:0,buttons:type==='pointerup'||type==='pointercancel'?0:1,clientX:p.x,clientY:p.y,bubbles:true,cancelable:true}));
    const arrow = side => host.querySelector('.arch-conn-arrow.arch-conn-'+side);
    const arrowsShown = () => [...host.querySelectorAll('.arch-conn-arrow')].filter(el=>!el.hidden).length;
    const highlights = () => host.querySelectorAll('.x6-highlight-stroke').length;
    const side = edge => edge?.getSource()?.anchor?.name === 'archSide' ? edge.getSource().anchor.args.side : null;
    const newEdges = before => graph.getEdges().filter(edge => !before.includes(edge.id));
    const ids = () => graph.getEdges().map(edge => edge.id);
    const srcPoint = edge => { const v = graph.findViewByCell(edge); return v?.sourcePoint ? [Math.round(v.sourcePoint.x),Math.round(v.sourcePoint.y)] : null; };
    const drag = async (from,points,end = 'pointerup') => {
      const start = centre(from); fire(from,'pointerdown',start); await tick(10);
      for (const p of points) { fire(document.body,'pointermove',p); await tick(10); }
      fire(document.body,end,points.at(-1) ?? start); await tick();
    };
    const out = {};

    // 1. Drag from the right arrow onto another shape.
    await reset();
    await select(node('a'));
    let before = ids(), mid = at(260,70), onB = at(370,70);
    await drag(arrow('r'),[mid,onB]);
    let edge = newEdges(before)[0];
    out.dropped = [newEdges(before).length,edge?.getTargetCellId(),side(edge),srcPoint(edge)?.[0],host.querySelector('.arch-props select[data-p=srcSide]')?.value,
      host.querySelector('.arch-props select[data-p=tgtSide]')?.value,graph.getUndoStackSize()];
    graph.undo(); await tick();
    out.undo = [graph.getEdges().length,graph.canRedo()];
    graph.redo(); await tick();
    edge = graph.getEdges()[0];
    out.redo = [graph.getEdges().length,side(edge),srcPoint(edge)?.[0]];
    // Auto would pick the bottom side once B sits below A; the pinned right side stays.
    node('b').position(40,260); await tick(200);
    out.moved = [side(edge),srcPoint(edge)];
    await select(edge);
    out.panel = [host.querySelector('.arch-props select[data-p=srcSide]')?.value,host.querySelector('.arch-props select[data-p=srcSide] option:checked')?.textContent];
    await view.flush(); await tick(200);
    out.saved = docs[0].edges.map(e => [e.src,e.tgt]);
    await mount();
    edge = graph.getEdges()[0];
    out.reloaded = [side(edge),srcPoint(edge)];
    await select(edge);
    const pick = host.querySelector('.arch-props select[data-p=srcSide]');
    pick.value = ''; pick.dispatchEvent(new Event('change',{bubbles:true})); await tick(200);
    out.auto = [side(graph.getEdges()[0]),srcPoint(graph.getEdges()[0])];

    // 2. Drag into empty space: a clone is created there and the side is kept.
    await reset();
    await select(node('a'));
    before = ids();
    const shapes = graph.getNodes().length;
    await drag(arrow('b'),[at(100,200),at(100,320)]);
    edge = newEdges(before)[0];
    out.empty = [graph.getNodes().length-shapes,newEdges(before).length,side(edge),srcPoint(edge),!!edge && !['a','b'].includes(edge.getTargetCellId())];
    graph.undo(); await tick();
    out.emptyUndo = [graph.getNodes().length,graph.getEdges().length];

    // 3. A plain click on an arrow still connects with an automatic side.
    await reset();
    await select(node('a'));
    before = ids();
    await drag(arrow('r'),[]);
    edge = newEdges(before)[0];
    out.click = [newEdges(before).length,side(edge),edge?.getSource()?.cell];

    // 4. pointercancel during a connect drag leaves nothing behind.
    await reset();
    await select(node('a'));
    let stack = graph.getUndoStackSize(), shown = arrowsShown();
    const ra = arrow('r'), rp = centre(ra);
    fire(ra,'pointerdown',rp); await tick(10);
    fire(document.body,'pointermove',mid); await tick(10);
    fire(document.body,'pointermove',onB); await tick();
    const during = [graph.getEdges().length,highlights(),arrowsShown()];
    fire(document.body,'pointercancel',onB,99); await tick();
    const otherPointer = graph.getEdges().length;
    fire(document.body,'pointercancel',onB); await tick();
    out.cancel = {during,otherPointer,after:[graph.getEdges().length,highlights(),arrowsShown()===shown,graph.getUndoStackSize()-stack,graph.canRedo(),graph.isSelected(node('a'))]};
    // Later moves and releases from the cancelled pointer do nothing.
    fire(document.body,'pointermove',onB); fire(document.body,'pointerup',onB); await tick();
    out.cancel.stray = graph.getEdges().length;
    // A later edit is its own undo step, not merged into a leftover batch.
    node('a').position(60,40); await tick();
    graph.undo(); await tick();
    out.cancel.edit = [node('a').position().x,graph.getUndoStackSize()-stack];
    await select(node('a'));
    // Esc takes the same path.
    stack = graph.getUndoStackSize();
    fire(arrow('r'),'pointerdown',rp); await tick(10);
    fire(document.body,'pointermove',onB); await tick();
    document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); await tick();
    out.esc = [graph.getEdges().length,highlights(),graph.getUndoStackSize()-stack,graph.canRedo()];
    // The next drag connects normally as one undo step.
    await select(node('a'));
    await drag(arrow('r'),[mid,onB]);
    out.next = [graph.getEdges().length,side(graph.getEdges()[0]),graph.getUndoStackSize()-stack];
    graph.undo(); await tick();
    out.next.push(graph.getEdges().length);

    // 5. pointercancel during a bend drag withdraws the bend and restores the handles.
    docs = [{...base(),edges:[{id:'e1',src:{id:'a'},tgt:{id:'b'},route:'orthogonal',points:[]}]}];
    await mount();
    edge = node('e1');
    await select(edge);
    stack = graph.getUndoStackSize();
    const handles = () => [...host.querySelectorAll('.arch-bend-add')].filter(el=>!el.hidden);
    out.bend = {handles:handles().length};
    let handle = handles()[0], hp = centre(handle);
    fire(handle,'pointerdown',hp); await tick(10);
    fire(document.body,'pointermove',{x:hp.x,y:hp.y+40}); await tick(10);
    fire(document.body,'pointermove',{x:hp.x,y:hp.y+60}); await tick();
    out.bend.during = [edge.getVertices().length,handles().length];
    fire(document.body,'pointercancel',{x:hp.x,y:hp.y+60}); await tick();
    out.bend.after = [edge.getVertices().length,handles().length,graph.getUndoStackSize()-stack,graph.canRedo()];
    fire(document.body,'pointermove',{x:hp.x,y:hp.y+80}); fire(document.body,'pointerup',{x:hp.x,y:hp.y+80}); await tick();
    out.bend.stray = edge.getVertices().length;
    handle = handles()[0]; hp = centre(handle);
    await drag(handle,[{x:hp.x,y:hp.y+40},{x:hp.x,y:hp.y+60}]);
    out.bend.next = [edge.getVertices().length,graph.getUndoStackSize()-stack];
    graph.undo(); await tick();
    out.bend.next.push(edge.getVertices().length,handles().length > 0);

    view.destroy(); host.remove();
    return out;
  })()`);
  const near = (value,expected) => Math.abs(value-expected) <= 3;
  assert.deepEqual(result.dropped.slice(0,3),[1,'b','r'],'a connector dragged from the right arrow onto B starts on the right side');
  assert.ok(near(result.dropped[3],160),'the start point sits on the right edge of A');
  assert.deepEqual(result.dropped.slice(4,6),['r','l'],'the panel shows the pinned start side and the end side nearest the drop');
  assert.deepEqual(result.undo,[0,true],'one undo removes the dragged connector');
  assert.deepEqual(result.redo.slice(0,2),[1,'r'],'one redo restores it with its side');
  assert.ok(near(result.redo[2],160),'the redone start point is on the right edge');
  assert.equal(result.moved[0],'r','moving the target keeps the start side');
  assert.ok(near(result.moved[1][0],160),'the start point stays on the right edge when auto would pick the bottom');
  assert.deepEqual(result.panel,['r',messages['architecture.side.r'].zh],'the panel shows Right');
  assert.deepEqual(result.saved,[[{id:'a',side:'r'},{id:'b',side:'l'}]],'the saved connector stores both chosen sides');
  assert.equal(result.reloaded[0],'r','the side survives a reload');
  assert.ok(near(result.reloaded[1][0],160),'the reloaded start point is on the right edge');
  assert.equal(result.auto[0],null,'the panel can switch the start back to Auto');
  assert.ok(!near(result.auto[1][0],160),'Auto then follows the target below');
  assert.deepEqual(result.empty.slice(0,3),[1,1,'b'],'dragging into empty space clones the shape and keeps the side');
  assert.ok(near(result.empty[3][1],100),'the start point sits on the bottom edge of A');
  assert.equal(result.empty[4],true,'the connector ends on the new clone');
  assert.deepEqual(result.emptyUndo,[2,0],'one undo removes clone and connector');
  assert.deepEqual(result.click,[1,null,'a'],'a plain click on an arrow still connects automatically');
  assert.deepEqual(result.cancel.during.slice(0,2),[1,1],'the drag shows a pending connector and a drop highlight');
  assert.equal(result.cancel.otherPointer,1,'pointercancel from another pointer is ignored');
  assert.deepEqual(result.cancel.after,[0,0,true,0,false,true],'pointercancel removes the connector and highlight, restores arrows and leaves no undo or redo step');
  assert.equal(result.cancel.stray,0,'events after the cancel do nothing');
  assert.deepEqual(result.cancel.edit,[40,0],'the next edit is its own undo step');
  assert.deepEqual(result.esc,[0,0,0,false],'Esc rolls back the same way');
  assert.deepEqual(result.next,[1,'r',1,0],'a later drag connects normally as one undo step');
  assert.ok(result.bend.handles > 0,'a selected connector shows bend handles');
  assert.deepEqual(result.bend.during,[1,0],'dragging a handle inserts a bend');
  assert.deepEqual(result.bend.after,[0,result.bend.handles,0,false],'pointercancel withdraws the bend, restores the handles and leaves no undo or redo step');
  assert.equal(result.bend.stray,0,'events after the cancel do nothing');
  assert.deepEqual(result.bend.next,[1,1,0,true],'a later bend drag adds one undoable bend');
  console.log('PASS Architecture drags: dragged connectors keep their start side through undo, redo and reload; click-connect stays automatic; pointercancel and Esc roll back cleanly.');
}
// Routing: connectors clear their own shapes and shapes in the way, tips sit on curved outlines, drops attach to the nearest side.
export async function checkArchitectureRouting({evaluate}) {
  const result = await evaluate(`(async () => {
    const {createArchitectureView} = await import('/src/architecture.js');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:99;background:#fff;display:flex';
    document.body.append(host);
    const tick = (ms = 40) => new Promise(done=>setTimeout(done,ms));
    const meta = {grid:true,snap:true,gridSize:10,defaultRoute:'orthogonal',bg:'#ffffff'};
    let seq = 0, docs = [], view = null, graph = null;
    const mount = async () => {
      view?.destroy();
      view = createArchitectureView({host,getDiagrams:()=>docs,getWikiPages:()=>[],onChange:list=>{ docs = list; return true; },onOpenLink:()=>true,scope:'local'});
      const editor = await view.ready;
      for (let i = 0; !editor.graph && i < 100; i++) await tick(50);
      graph = editor.graph; await tick(150);
    };
    const load = async (shapes,edges = []) => { docs = [{schema:2,id:'route'+(++seq),rev:1,title:'Route',meta,shapes,edges}]; await mount(); };
    const node = id => graph.getCellById(id);
    const select = async cell => { graph.cleanSelection(); graph.select(cell); await tick(); };
    const centre = el => { const r = el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; };
    const at = (x,y) => graph.localToClient(x,y);
    const fire = (target,type,p) => target.dispatchEvent(new PointerEvent(type,{pointerId:7,pointerType:'touch',isPrimary:true,button:0,buttons:type==='pointerup'?0:1,clientX:p.x,clientY:p.y,bubbles:true,cancelable:true}));
    const mouse = (target,type,p) => target.dispatchEvent(new MouseEvent(type,{button:0,buttons:type==='mouseup'?0:1,clientX:p.x,clientY:p.y,bubbles:true,cancelable:true}));
    // A real pointer dispatches to the element under it, which X6 inspects while dragging.
    const glide = (type,p) => mouse(document.elementFromPoint(p.x,p.y) ?? document.body,type,p);
    const side = (edge,end) => { const t = end === 'src' ? edge?.getSource() : edge?.getTarget(); return t?.anchor?.name === 'archSide' ? t.anchor.args.side : null; };
    const pts = edge => { const v = graph.findViewByCell(edge); return [v.sourcePoint,...(v.routePoints || []),v.targetPoint].map(p => ({x:p.x,y:p.y})); };
    // Samples each route segment and reports whether it enters the interior of the cell's box.
    const enters = (edge,cell) => {
      const b = cell.getBBox(), p = pts(edge);
      for (let i = 1; i < p.length; i++) for (let k = 0; k <= 40; k++) {
        const x = p[i-1].x+(p[i].x-p[i-1].x)*k/40, y = p[i-1].y+(p[i].y-p[i-1].y)*k/40;
        if (x > b.x+1 && x < b.x+b.width-1 && y > b.y+1 && y < b.y+b.height-1) return true;
      }
      return false;
    };
    const onOutline = (cell,p) => {
      const path = graph.findViewByCell(cell).container.querySelector('path'), b = cell.getBBox(), q = path.ownerSVGElement.createSVGPoint();
      q.x = p.x-b.x; q.y = p.y-b.y; path.style.strokeWidth = '3';
      const hit = path.isPointInStroke(q); path.style.strokeWidth = ''; return hit;
    };
    const out = {};

    // 1. A pinned side that faces away from the other end routes around its own shape.
    await load([{id:'c',kind:'cylinder',x:400,y:40,w:90,h:110,text:'C'},{id:'l',kind:'rect',x:40,y:60,w:140,h:70,text:'L'},
      {id:'s',kind:'rect',x:40,y:300,w:140,h:70,text:'S'},{id:'t',kind:'rect',x:400,y:300,w:140,h:70,text:'T'}],
      [{id:'e1',src:{id:'c',side:'r'},tgt:{id:'l'}},{id:'e2',src:{id:'s',side:'b'},tgt:{id:'t'}}]);
    out.self = ['e1','e2'].map(id => { const e = node(id), p = pts(e); return [enters(e,e.getSourceCell()),enters(e,e.getTargetCell()),Math.round(p[0].x),Math.round(p[0].y)]; });
    // Moving and resizing keeps the pinned side and the clearance.
    node('t').position(40,460); node('s').resize(160,90); await tick(200);
    out.moved = (() => { const e = node('e2'), p = pts(e); return [side(e,'src'),enters(e,node('s')),enters(e,node('t')),Math.round(p[0].y)]; })();

    // 2. Arrow tips land on the visible outline of curved shapes and spread along the side.
    await load([{id:'cy',kind:'cylinder',x:400,y:200,w:90,h:110,text:'C'},{id:'el',kind:'ellipse',x:700,y:200,w:130,h:80,text:'E'},
      {id:'p1',kind:'rect',x:340,y:20,w:80,h:40,text:'1'},{id:'p2',kind:'rect',x:470,y:20,w:80,h:40,text:'2'},
      {id:'q1',kind:'rect',x:520,y:120,w:80,h:40,text:'3'},{id:'q2',kind:'rect',x:520,y:330,w:80,h:40,text:'4'},
      {id:'ac',kind:'actor',x:300,y:420,w:36,h:70,text:'Actor'},{id:'dn',kind:'rect',x:258,y:620,w:120,h:60,text:'D'}],
      [{id:'t1',src:{id:'p1'},tgt:{id:'cy',side:'t'}},{id:'t2',src:{id:'p2'},tgt:{id:'cy',side:'t'}},
       {id:'t3',src:{id:'q1'},tgt:{id:'el',side:'l'}},{id:'t4',src:{id:'q2'},tgt:{id:'el',side:'l'}},{id:'t5',src:{id:'ac'},tgt:{id:'dn'}}]);
    out.tips = ['t1','t2','t3','t4'].map(id => { const e = node(id); return onOutline(e.getTargetCell(),pts(e).at(-1)); });
    out.ellipseInset = ['t3','t4'].map(id => pts(node(id)).at(-1).x-700 > 2);
    out.spread = [Math.abs(pts(node('t1')).at(-1).x-pts(node('t2')).at(-1).x),Math.abs(pts(node('t3')).at(-1).y-pts(node('t4')).at(-1).y)];
    // A connector below an actor starts under its caption, centred.
    out.caption = (() => { const p = pts(node('t5')), b = node('ac').getBBox(), label = graph.findViewByCell(node('ac')).container.querySelector('text').getBBox();
      return [p[0].y >= b.y+label.y+label.height-1,Math.round(p[0].x-(b.x+b.width/2))]; })();

    // 3. A shape in the way is routed around; the container holding both ends is not an obstacle; a manual bend is kept.
    await load([{id:'grp',kind:'ct.rg',x:20,y:20,w:700,h:200,text:'G'},{id:'a',kind:'rect',x:40,y:80,w:120,h:60,text:'A',parent:'grp'},
      {id:'o',kind:'rect',x:300,y:60,w:100,h:100,text:'O',parent:'grp'},{id:'b',kind:'rect',x:560,y:80,w:120,h:60,text:'B',parent:'grp'}],
      [{id:'x',src:{id:'a'},tgt:{id:'b'}}]);
    out.avoid = [enters(node('x'),node('o')),enters(node('x'),node('a')),enters(node('x'),node('b')),pts(node('x')).length > 2];
    node('x').setVertices([{x:350,y:260}]); await tick(200);
    out.bent = pts(node('x')).some(p => Math.abs(p.y-260) < 1);

    // 4. Dropping a new connector on a shape attaches to the side nearest the pointer; the preview matches the result.
    const drops = {t:[450,170],b:[450,290],l:[370,230],r:[530,230]};
    out.drops = {};
    for (const [want,[x,y]] of Object.entries(drops)) {
      await load([{id:'s',kind:'rect',x:40,y:200,w:120,h:60,text:'S'},{id:'t',kind:'rect',x:360,y:160,w:180,h:140,text:'T'}]);
      await select(node('s'));
      const arrow = host.querySelector('.arch-conn-arrow.arch-conn-r');
      fire(arrow,'pointerdown',centre(arrow)); await tick(10);
      fire(document.body,'pointermove',at(260,230)); await tick(10);
      fire(document.body,'pointermove',at(x,y)); await tick();
      const pending = graph.getEdges()[0], preview = [side(pending,'tgt'),pts(pending).at(-1)];
      fire(document.body,'pointerup',at(x,y)); await tick();
      const edge = graph.getEdges()[0], tip = pts(edge).at(-1);
      await select(edge);
      out.drops[want] = [side(edge,'src'),preview[0],side(edge,'tgt'),Math.round(preview[1].x) === Math.round(tip.x) && Math.round(preview[1].y) === Math.round(tip.y),
        host.querySelector('.arch-props select[data-p=tgtSide]')?.value];
    }

    // 5. Dragging an arrowhead onto a shape attaches to the nearest side as one undo step, through redo and reload.
    await load([{id:'s',kind:'rect',x:40,y:200,w:120,h:60,text:'S'},{id:'t',kind:'rect',x:360,y:160,w:180,h:140,text:'T'}],[{id:'k',src:{id:'s'},tgt:{id:'t'}}]);
    let edge = node('k');
    await select(edge);
    const stack = graph.getUndoStackSize();
    const head = host.querySelector('.x6-edge-tool-target-arrowhead');
    mouse(head,'mousedown',centre(head)); await tick(10);
    glide('mousemove',at(420,250)); await tick(10);
    glide('mousemove',at(450,290)); await tick();
    const during = side(node('k'),'tgt');
    glide('mouseup',at(450,290)); await tick(200);
    edge = node('k');
    out.reconnect = [during,side(edge,'tgt'),edge.getTargetCellId(),graph.getUndoStackSize()-stack,enters(edge,node('t'))];
    await select(edge);
    const tail = host.querySelector('.x6-edge-tool-source-arrowhead');
    mouse(tail,'mousedown',centre(tail)); await tick(10);
    glide('mousemove',at(100,215)); await tick();
    glide('mouseup',at(100,215)); await tick(200);
    edge = node('k');
    out.reconnectSource = [side(edge,'src'),side(edge,'tgt')];
    graph.undo(); await tick(); edge = node('k');
    out.undo = [side(edge,'src'),side(edge,'tgt')];
    graph.undo(); await tick(); edge = node('k');
    out.undo.push(side(edge,'tgt'));
    graph.redo(); await tick(); graph.redo(); await tick(); edge = node('k');
    out.redo = [side(edge,'src'),side(edge,'tgt')];
    await select(edge);
    out.panel = [host.querySelector('.arch-props select[data-p=srcSide]')?.value,host.querySelector('.arch-props select[data-p=tgtSide]')?.value];
    await view.flush(); await tick(200);
    out.saved = docs[0].edges.map(e => [e.src,e.tgt]);
    await mount(); edge = node('k');
    out.reloaded = [side(edge,'src'),side(edge,'tgt')];
    await select(edge);
    const pick = host.querySelector('.arch-props select[data-p=tgtSide]');
    pick.value = ''; pick.dispatchEvent(new Event('change',{bubbles:true})); await tick(200);
    out.auto = side(node('k'),'tgt');

    view.destroy(); host.remove();
    return out;
  })()`);
  assert.deepEqual(result.self.map(r => r.slice(0,2)),[[false,false],[false,false]],'a pinned side facing away routes around both end shapes');
  assert.ok(Math.abs(result.self[0][2]-490) <= 1,'the cylinder connector leaves its right side');
  assert.ok(Math.abs(result.self[1][3]-370) <= 1,'the second connector leaves the bottom side');
  assert.deepEqual(result.moved.slice(0,3),['b',false,false],'moving and resizing keeps the pinned side clear of both shapes');
  assert.ok(Math.abs(result.moved[3]-390) <= 1,'the start follows the resized bottom side');
  assert.deepEqual(result.tips,[true,true,true,true],'arrow tips land on the cylinder and ellipse outlines');
  assert.deepEqual(result.ellipseInset,[true,true],'off-centre tips follow the ellipse curve rather than its box');
  assert.ok(result.spread.every(gap => gap > 10),'two connectors on one side are spread apart');
  assert.deepEqual(result.caption,[true,0],'a connector below an actor starts under its caption, centred');
  assert.deepEqual(result.avoid,[false,false,false,true],'a shape in the way is routed around and the shared container is not an obstacle');
  assert.equal(result.bent,true,'a manual bend is kept');
  for (const want of ['t','b','l','r']) assert.deepEqual(result.drops[want],['r',want,want,true,want],`dropping near the ${want} side attaches there and the preview equals the result`);
  assert.deepEqual(result.reconnect,['b','b','t',1,false],'dragging an arrowhead attaches to the nearest side as one undo step');
  assert.deepEqual(result.reconnectSource,['t','b'],'the source arrowhead attaches to the nearest side too');
  assert.deepEqual(result.undo,[null,'b',null],'undo restores each previous side');
  assert.deepEqual(result.redo,['t','b'],'redo reapplies both sides');
  assert.deepEqual(result.panel,['t','b'],'the panel shows both sides');
  assert.deepEqual(result.saved,[[{id:'s',side:'t'},{id:'t',side:'b'}]],'both sides are saved');
  assert.deepEqual(result.reloaded,['t','b'],'the sides survive a reload');
  assert.equal(result.auto,null,'the panel can switch an end back to Auto');
  console.log('PASS Architecture routing: connectors clear their own shapes and shapes in the way, tips sit on curved outlines, and drops or arrowhead drags attach to the nearest side through undo, redo and reload.');
}

// Page tabs: horizontal overflow with edge fades, wheel scrolling, active tab kept visible, inline rename, compact mobile toolbar.
async function checkPageTabs({send,evaluate,poll,wait,reload,openArch,openPage,diagrams}) {
  const pages = await evaluate(`import('/src/architecture-model.js').then(m=>Array.from({length:12},(_,i)=>{const d=m.generateArchitectureDoc(10,'Page '+(i+1)+' long service topology name');d.id='p'+(i+1);return d;}))`);
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await reload(JSON.stringify(fixture(pages)));
  await openArch();
  const tabs = `(()=>{const l=document.querySelector('.arch-page-list'),s=document.querySelector('.arch-page-scroll'),root=document.scrollingElement,
    tops=new Set([...l.querySelectorAll('.arch-page:not([hidden])')].map(b=>Math.round(b.getBoundingClientRect().top))),a=l.querySelector('[aria-selected=true]'),lr=l.getBoundingClientRect(),ar=a?.getBoundingClientRect();
    return {overflow:l.scrollWidth-l.clientWidth,left:l.scrollLeft,page:root.scrollWidth-root.clientWidth,rows:tops.size,
      fades:[s.classList.contains('arch-fade-l'),s.classList.contains('arch-fade-r')],
      events:['::before','::after'].map(p=>getComputedStyle(s,p).pointerEvents),
      activeVisible:!!ar&&ar.left>=lr.left-1&&ar.right<=lr.right+1};})()`;
  let state = await evaluate(tabs);
  assert.ok(state.overflow>100,`8 long tabs overflow the list horizontally (${state.overflow}px)`);
  assert.equal(state.page,0,'tab overflow causes no page horizontal scroll');
  assert.equal(state.rows,1,'tabs stay on one row');
  assert.deepEqual(state.fades,[false,true],'only the right fade shows at the start');
  assert.deepEqual(state.events,['none','none'],'fades never intercept clicks');
  const box = await evaluate("(()=>{const r=document.querySelector('.arch-page-list').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()");
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:box.x,y:box.y,deltaX:0,deltaY:240});
  await wait("document.querySelector('.arch-page-list').scrollLeft>0");
  await sleep(100); state = await evaluate(tabs);
  assert.deepEqual(state.fades,[true,true],'both fades show mid-scroll');
  await evaluate("(l=>{l.scrollLeft=l.scrollWidth;})(document.querySelector('.arch-page-list'))");
  await sleep(100); state = await evaluate(tabs);
  assert.deepEqual(state.fades,[true,false],'only the left fade shows at the end');
  await evaluate("(l=>{l.scrollLeft=0;})(document.querySelector('.arch-page-list'))");
  await openPage('p12');
  await sleep(100); state = await evaluate(tabs);
  assert.ok(state.activeVisible && state.left>0,'opening the last page scrolls its tab into view');
  assert.deepEqual(state.fades,[true,false],'fades follow the page switch');
  await send('Emulation.setDeviceMetricsOverride',{width:3000,height:900,deviceScaleFactor:1,mobile:false}); await sleep(300);
  assert.deepEqual((await evaluate(tabs)).fades,[false,false],'fades disappear once every tab fits');
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false}); await sleep(300);
  assert.ok((await evaluate(tabs)).fades.some(Boolean),'fades return after the window narrows');

  // Inline rename: double-click, Enter saves once and syncs the title box, Esc and empty names keep the old title.
  const dbl = id => evaluate(`document.querySelector('.arch-page[data-page=${id}]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  const editing = "document.querySelector('.arch-page-rename')";
  const type = (value,keyName) => evaluate(`(el=>{el.value=${JSON.stringify(value)};el.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(keyName)},bubbles:true,cancelable:true}));})(${editing})`);
  const titles = () => evaluate("[document.querySelector('.arch-title').value,document.querySelector('.arch-page[data-page=p12]').textContent.trim()]");
  await evaluate("window.renameWrites=0;const setRename=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(this===localStorage&&key==='udon.workspace.v1')window.renameWrites++;return setRename.call(this,key,value)}");
  await dbl('p12');
  assert.equal(await evaluate(`${editing}?.value`),'Page 12 long service topology name','double-click opens the inline editor with the current name');
  assert.equal(await evaluate(`${editing}===document.activeElement && document.querySelector('.arch-page[data-page=p12]').hidden`),true,'the editor replaces and focuses the tab');
  await type('  Edge gateway  ','Enter');
  assert.equal(await evaluate(`!${editing}`),true,'Enter closes the editor');
  assert.deepEqual(await titles(),['Edge gateway','Edge gateway'],'Enter renames the tab and syncs the title box');
  await poll(async () => (await diagrams()).find(d=>d.id==='p12').title==='Edge gateway');
  await sleep(1800);
  assert.equal(await evaluate('window.renameWrites'),1,'one rename saves once');
  await dbl('p12'); await type('Discarded','Escape');
  assert.deepEqual(await titles(),['Edge gateway','Edge gateway'],'Esc cancels the rename');
  await dbl('p12'); await type('   ','Enter');
  assert.deepEqual(await titles(),['Edge gateway','Edge gateway'],'an empty name keeps the old title');
  await dbl('p12'); await evaluate(`(el=>{el.value='Blurred name';el.blur();})(${editing})`);
  assert.deepEqual(await titles(),['Blurred name','Blurred name'],'blur saves the rename');
  await poll(async () => (await diagrams()).find(d=>d.id==='p12').title==='Blurred name');
  await sleep(1800);
  assert.equal(await evaluate('window.renameWrites'),2,'each rename saves once');
  await dbl('p1');
  await wait(`document.querySelector('.arch-page[aria-selected=true]')?.dataset.page==='p1' && ${editing}?.value==='Page 1 long service topology name'`);
  await type('Front door','Enter');
  assert.equal(await evaluate("document.querySelector('.arch-title').value"),'Front door','double-clicking another tab opens and renames it');
  assert.equal(await evaluate("document.querySelector('.arch-bar [data-panel=palette]').getBoundingClientRect().height"),28,'desktop panel toggles are 28px');

  // Phones keep three toolbar rows: Shapes + title, actions, then save; touch targets stay 32px.
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true}); await sleep(300);
  const phone = await evaluate(`(()=>{const vis=el=>el.offsetWidth>0,rect=el=>el.getBoundingClientRect(),bar=document.querySelector('.arch-bar');
    const controls=[...bar.querySelectorAll('button, summary')].filter(el=>vis(el)&&!el.closest('.arch-menu-list')),title=rect(document.querySelector('.arch-title')),shapes=rect(bar.querySelector('[data-a=palette]'));
    const root=document.scrollingElement;
    return {small:controls.filter(el=>rect(el).height<32||rect(el).width<32).map(el=>el.dataset.a||el.className),
      rows:new Set([...controls,document.querySelector('.arch-title')].map(el=>Math.round(rect(el).top/8))).size,
      sameRow:Math.abs((shapes.top+shapes.bottom)/2-(title.top+title.bottom)/2)<=2&&shapes.right<=title.left,
      newPage:[rect(document.querySelector('.arch-page-new')).width,rect(document.querySelector('.arch-page-new')).height],
      tab:Math.round(rect(document.querySelector('.arch-page')).height),page:root.scrollWidth-root.clientWidth};})()`);
  assert.deepEqual(phone.small,[],'phone toolbar touch targets are at least 32px');
  assert.ok(phone.sameRow,'the Shapes drawer button shares the first row with the title');
  assert.equal(phone.rows,3,'phone toolbar keeps three rows');
  assert.ok(phone.newPage.every(v=>v>=32) && phone.tab>=32,`phone page tabs and + are touch sized (${phone.newPage}, ${phone.tab})`);
  assert.equal(phone.page,0,'phone tabs cause no page horizontal scroll');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false}); await sleep(300);
  console.log('PASS Architecture tabs: overflow scroll, wheel, fades, active tab in view, inline rename (Enter/Esc/empty/blur, one save), 3-row phone toolbar.');
}

// The shared view mounts a separate read-only graph over the server projection only.
export async function checkArchitectureReadOnly({evaluate,poll}) {
  const result = await evaluate(`(async () => {
    const {createArchitectureView} = await import('/src/architecture.js');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;z-index:99;background:#fff;display:flex';
    document.body.append(host);
    const opened = [], changes = [];
    const projected = [{schema:2,id:'d1',title:'Shared',masked:2,meta:{grid:true,snap:true,gridSize:10,defaultRoute:'orth',bg:'#ffffff'},
      shapes:[{id:'s1',kind:'cloud.app1',x:40,y:40,w:196,h:100,text:'Visible app',link:{type:'wiki',id:'w1'}},
        {id:'s2',kind:'cloud.db1',x:360,y:40,w:196,h:100,text:'Orders'},
        {id:'s3',kind:'cloud.vm',x:40,y:240,w:120,h:80,text:'No link'}],
      edges:[{id:'e1',src:'s1',tgt:'s2',route:'orth',points:[]}]},
      {schema:2,id:'d2',title:'Second',meta:{grid:true,snap:true,gridSize:10,defaultRoute:'orth',bg:'#ffffff'},shapes:[{id:'t1',kind:'cloud.vm',x:40,y:40,w:120,h:80,text:'Other'}],edges:[]}];
    const view = createArchitectureView({host,getDiagrams:()=>projected,getWikiPages:()=>[{id:'w1',title:'Runbook'}],
      onChange:d=>{changes.push(d);return true;},onOpenLink:link=>{opened.push(link?.id);return true;},scope:'share',readOnly:true});
    const editor = await view.ready;
    const graph = editor.graph;
    const html = host.innerHTML;
    const out = {
      nodes:graph.getNodes().length, edges:graph.getEdges().length,
      banner:host.querySelector('.arch-notice-masked')?.textContent.includes('2') ?? false,
      leak:['secret','hidden-page','owner-only'].some(word=>html.includes(word)),
      toggles:[...host.querySelectorAll('.arch-bar [data-panel]')].map(b=>b.dataset.a+':'+b.getAttribute('aria-expanded')),
      palette:!!host.querySelector('.arch-palette, .arch-groups'), save:!!host.querySelector('[data-a=save],[data-a=undo],.arch-status,.save-chip,[data-a=palette],[data-a=props]'),
      interacting:graph.options.interacting
    };
    const zoom = graph.zoom(); graph.zoom(0.2); out.zoomed = graph.zoom()!==zoom;
    graph.trigger('node:moved',{node:graph.getNodes()[0]});
    out.png = await editor.exportPng();
    host.querySelector('.arch-link-list [data-open-link="s1"]')?.click();
    await new Promise(done=>setTimeout(done,50));
    host.querySelector('.arch-page[data-page="d2"]').click();
    for (let i=0;i<100&&host.querySelector('.arch-title').value!=='Second';i++) await new Promise(done=>setTimeout(done,20));
    out.tabs = [...host.querySelectorAll('.arch-page')].map(b=>b.textContent.trim());
    out.bannersOnSecond = host.querySelectorAll('.arch-notice-masked').length;
    host.querySelector('.arch-page[data-page="d1"]').click();
    for (let i=0;i<100&&host.querySelector('.arch-title').value!=='Shared';i++) await new Promise(done=>setTimeout(done,20));
    out.bannersBack = host.querySelectorAll('.arch-notice-masked').length;
    const i18n = await import('/src/i18n.js');
    try { i18n.setLocale('zh'); i18n.setLocale('en'); out.localeError = null; } catch (error) { out.localeError = String(error); }
    out.bannersEn = [...host.querySelectorAll('.arch-notice-masked')].map(el=>el.textContent.trim());
    try { i18n.setLocale('zh'); } catch {}
    host.querySelector('.arch-page[aria-selected=true]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    host.querySelector('.arch-page[aria-selected=true]').dispatchEvent(new KeyboardEvent('keydown',{key:'F2',bubbles:true}));
    out.rename = !!host.querySelector('.arch-page-rename');
    out.opened = opened; out.changes = changes.length; out.draft = view.hasDraft();
    view.destroy(); host.remove();
    return out;
  })()`);
  assert.deepEqual(result,{nodes:3,edges:1,toggles:['toggleProps:true'],banner:true,leak:false,palette:false,save:false,interacting:false,zoomed:true,png:true,tabs:['Shared','Second'],bannersOnSecond:0,bannersBack:1,localeError:null,bannersEn:['2 hidden links masked'],rename:false,opened:['w1'],changes:0,draft:false});
  await poll(() => evaluate("!document.querySelector('.arch-readonly')"));
  console.log('PASS Architecture read-only: projection only, masked banner, no edit controls or tab rename, zoom, PNG export, link opening, no writes.');
}


async function runLocal() {
  const [{createServer},{spawn},{once},{tmpdir},{access,rm},{staticHandler}] = await Promise.all([
    import('node:http'),import('node:child_process'),import('node:events'),import('node:os'),import('node:fs/promises'),import('../scripts/static.js')]);
  const server = createServer(staticHandler(resolve('.')));
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const candidates = [process.env.EDGE_PATH,'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
  let executable;
  for (const path of candidates) { try { await access(path); executable = path; break; } catch {} }
  if (!executable) throw new Error('Microsoft Edge not found. Set EDGE_PATH to a Chromium-based browser executable.');
  const profile = resolve(tmpdir(),`udon-architecture-readonly-${process.pid}-${Date.now()}`);
  await mkdir(profile,{recursive:true});
  const child = spawn(executable,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',
    `--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
  const errors = [], pending = new Map();
  let socket, requestId = 0;
  const poll = async fn => {
    const end = Date.now()+15000; let last;
    while (Date.now()<end) { try { const result = await fn(); if (result) return result; } catch (error) { last = error; } await sleep(100); }
    throw last ?? new Error('Browser condition timed out');
  };
  const send = (method,params={}) => new Promise((done,fail) => {
    const id = ++requestId;
    pending.set(id,{done,fail}); socket.send(JSON.stringify({id,method,params}));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
    if (result.exceptionDetails) throw new Error(`${result.exceptionDetails.text}: ${result.exceptionDetails.exception?.description}`);
    return result.result.value;
  };
  try {
    const port = Number((await poll(async () => { try { return await readFile(resolve(profile,'DevToolsActivePort'),'utf8'); } catch { return null; } })).split('\n')[0]);
    const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item => item.type==='page');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((open,fail) => { socket.onopen = open; socket.onerror = fail; });
    socket.onmessage = event => {
      const message = JSON.parse(event.data), entry = pending.get(message.id);
      if (entry) { pending.delete(message.id); message.error ? entry.fail(new Error(message.error.message)) : entry.done(message.result); }
      if (message.method==='Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    };
    await send('Runtime.enable'); await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
    await send('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    await poll(() => evaluate("document.readyState==='complete' && !!document.querySelector('.main-tabs')"));
    await checkArchitectureReadOnly({send,evaluate,poll});
    await checkArchitectureColors({evaluate,poll});
    await checkArchitectureConnectDrag({evaluate});
    await checkArchitectureRouting({evaluate});
    assert.deepEqual(errors,[]);
  } finally {
    socket?.close(); child.kill(); server.close();
    await sleep(500); await rm(profile,{recursive:true,force:true}).catch(() => {});
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1]))
  void runLocal().catch(error => { console.error(error); process.exitCode = 1; });
