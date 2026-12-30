import { spawn } from 'node:child_process';
import { access, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { DEFAULT_BOARD_COLUMNS } from '../src/model.js';
import { smokeArchitecture } from './browser-architecture.js';
import { reopenCustomerDeleteDuringClose } from './browser-accounts.js';
import { verifyCustomerImportBrowser } from './browser-customer-import.js';
import { railLogoProblems } from './rail-logo.js';
import { verifyWikiBrowser, wikiBrowserFixture, legacyEventWorkspace, verifyLegacyEventPages } from './browser-wiki.js';
import { writeFileSync as writeWikiShot } from 'node:fs';
import { storyCompactGraph, storyFoldGraph, verifyStoryCompactBranches, verifyStoryFoldAnchor } from './browser-story-fold.js';
import { verifyStoryPrivacyBrowser } from './browser-story-privacy.js';
import { addCustomer, emptyWorkspace, validateWorkspace } from '../src/customers.js';
const url=process.env.UDON_URL||'http://127.0.0.1:5173';
const architectureOnly=process.env.UDON_ARCHITECTURE_ONLY==='1';
const storyFoldOnly=process.env.UDON_STORY_FOLD_ONLY==='1';
const customerExportOnly=process.env.UDON_CUSTOMER_EXPORT_ONLY==='1';
const customerImportOnly=process.env.UDON_CUSTOMER_IMPORT_ONLY==='1';
const homeOverviewOnly=process.env.UDON_HOME_OVERVIEW_ONLY==='1';
const trackOverviewOnly=process.env.UDON_TRACK_OVERVIEW_ONLY==='1';
const wikiOnly=process.env.UDON_WIKI_ONLY==='1';
const storyPrivacyOnly=process.env.UDON_STORY_PRIVACY_ONLY==='1';
if(architectureOnly||storyFoldOnly||customerExportOnly||customerImportOnly||homeOverviewOnly||trackOverviewOnly||wikiOnly){
  const address=new URL(url);
  assert(address.protocol==='http:'&&address.hostname==='127.0.0.1'&&address.port&&address.port!=='5173',
    'Targeted smoke requires UDON_URL pointing to an isolated 127.0.0.1 port other than 5173.');
}
const candidates=[process.env.EDGE_PATH,'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe','C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
let executable;
for(const path of candidates){try{await access(path);executable=path;break;}catch{}}
if(!executable)throw new Error('Microsoft Edge not found. Set EDGE_PATH to a Chromium-based browser executable.');
const profile=resolve(tmpdir(),`udon-browser-test-${process.pid}-${Date.now()}`);
await mkdir(profile,{recursive:true});
const child=spawn(executable,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
let socket,requestId=0,pending=new Map(),errors=[],interceptedDrag=null,fileChooser=null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(fn){
  const end=Date.now()+15000;let last;
  while(Date.now()<end){try{const result=await fn();if(result)return result;}catch(e){last=e;}await sleep(100);}
  throw last||new Error('Browser condition timed out');
}
function send(method,params={}){
  return new Promise((resolve,reject)=>{
    const id=++requestId;
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error(`CDP timeout: ${method}`));},15000);
    pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject});
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression){
  const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
  if(result.exceptionDetails)throw new Error(result.exceptionDetails.text+': '+result.exceptionDetails.exception?.description);
  return result.result.value;
}
const click=selector=>evaluate(`(()=>{
  const selector=${JSON.stringify(selector)},element=document.querySelector(selector);
  if(!element&&selector==='.save-node'){document.querySelector('#node-form').requestSubmit();return;}
  if(!element&&selector==='#edge-form button[type="submit"]'){document.querySelector('#edge-form').requestSubmit();return;}
  element.click();
})()`);
async function fill(selector,value){await evaluate(`{const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));if(el.tagName==='SELECT')el.dispatchEvent(new Event('change',{bubbles:true}));}`);}
const workspaceStored=()=>evaluate("JSON.parse(localStorage.getItem('udon.workspace.v1'))");
const stored=()=>evaluate("(()=>{const w=JSON.parse(localStorage.getItem('udon.workspace.v1'));return w.customers.find(c=>c.id===w.activeCustomerId).graph;})()");
const railCustomer=id=>`#customer-nav [data-customer=${JSON.stringify(id)}]`;
const railOrder=()=>evaluate("Array.from(document.querySelectorAll('#customer-nav [data-customer]'),button=>button.dataset.customer)");
const mainTabLabels=()=>evaluate("Array.from(document.querySelectorAll('.main-tabs [role=tab]'),tab=>tab.textContent)");
const expectedMainTabLabels=['STORY','TRACK','NOTE','WIKI','ARCH'];
const framelessContentProblems=()=>evaluate(`(()=>{
  const bar=document.querySelector('.main-tabs'),tab=bar.querySelector('[aria-selected="true"]'),frame=document.getElementById(tab.getAttribute('aria-controls')).closest('.view-frame'),main=document.querySelector('main');
  const s=getComputedStyle(frame),b=bar.getBoundingClientRect(),t=tab.getBoundingClientRect(),f=frame.getBoundingClientRect(),m=main.getBoundingClientRect(),bad=[];
  for(const side of ['Top','Right','Bottom','Left'])if(s['border'+side+'Width']!=='0px')bad.push('border-'+side);
  if(s.borderRadius!=='0px')bad.push('radius '+s.borderRadius);if(s.boxShadow!=='none')bad.push('shadow');
  for(const e of [document.documentElement,document.body])if(getComputedStyle(e).backgroundColor!=='rgb(255, 255, 255)')bad.push(e.tagName+' background '+getComputedStyle(e).backgroundColor);
  if(getComputedStyle(bar).borderBottom!=='1px solid rgb(226, 232, 240)')bad.push('separator '+getComputedStyle(bar).borderBottom);
  if(Math.abs(t.bottom-b.bottom)>.5)bad.push('underline '+t.bottom+' vs separator '+b.bottom);
  if(new Set([...bar.querySelectorAll('[role="tab"]')].map(e=>Math.round(e.getBoundingClientRect().bottom))).size!==1)bad.push('tabs wrap');
  if(Math.abs(f.top-b.bottom)>.5)bad.push('content top '+f.top+' vs separator '+b.bottom);
  if(Math.abs(b.left-m.left)>.5||Math.abs(b.right-m.right)>.5)bad.push('separator '+b.left+'-'+b.right+' vs main '+m.left+'-'+m.right);
  if(Math.abs(f.left-m.left)>.5||Math.abs(f.right-m.right)>.5||Math.abs(f.bottom-m.bottom)>.5)bad.push('content '+f.left+'-'+f.right+'/'+f.bottom+' vs main '+m.left+'-'+m.right+'/'+m.bottom);
  if(document.documentElement.scrollWidth>innerWidth)bad.push('horizontal scroll');
  return bad;
})()`);
// Story keeps a compact toolbar and no footer; the node count floats left of the zoom tools (only the local-first dot on phones).
const storyBarsProblems=()=>evaluate(`(()=>{
  const ws=document.querySelector('.workspace'),head=ws.querySelector('.canvas-header'),vp=document.querySelector('#viewport'),chip=vp.querySelector('.canvas-bottom>.graph-count-float'),zoom=vp.querySelector('.canvas-bottom>.zoom-tools'),bad=[];
  const h=head.getBoundingClientRect().height,limit=innerWidth<=760?52:44;if(h>limit)bad.push('header '+h+'px');
  if(ws.querySelector('footer'))bad.push('footer present');
  if(!chip||!chip.contains(document.querySelector('#graph-count')))bad.push('count outside chip');
  const dot=chip?.querySelector('.local-first-dot'),c=chip?.getBoundingClientRect(),z=zoom.getBoundingClientRect(),v=vp.getBoundingClientRect(),count=document.querySelector('#graph-count');
  if(!dot||!dot.getAttribute('aria-label')?.match(/Local-first|本地优先/))bad.push('local-first dot label '+dot?.getAttribute('aria-label'));
  if(!c||c.width===0)bad.push('chip hidden');
  else{
    const wrapped=c.bottom<=z.top+.5;
    if(c.left<v.left||c.right>v.right+.5||c.bottom>v.bottom||(!wrapped&&c.right>z.left))bad.push('chip box '+[c.left,c.right,c.bottom]+' zoom '+[z.left,z.top]);
    // A one-line count is centred on the zoom tools; a multi-line one grows upward from their bottom.
    if(!wrapped&&(c.height<=z.height+.5?Math.abs((c.top+c.bottom)/2-(z.top+z.bottom)/2)>2:c.bottom>z.bottom+.5))bad.push('chip not aligned with zoom '+[c.top,c.bottom,z.top,z.bottom]);
    // However many lines the count takes, the zoom tools keep their bottom inset.
    const inset=v.bottom-z.bottom,want=innerWidth<=760?10:15;if(Math.abs(inset-want)>.5)bad.push('zoom inset '+inset.toFixed(2)+' not '+want);
    const panel=document.querySelector('#inspector'),overlay=innerWidth>480&&innerWidth<=760&&!panel.hidden&&panel.getBoundingClientRect().width>0;
    if(!overlay&&getComputedStyle(chip).maxWidth!=='100%')bad.push('count narrowed without a visible overlay: '+getComputedStyle(chip).maxWidth);
    if(innerWidth>480&&(chip.clientWidth<chip.scrollWidth||count.clientWidth<count.scrollWidth))bad.push('count truncated '+[chip.clientWidth,chip.scrollWidth,count.clientWidth,count.scrollWidth]);
    const shown=getComputedStyle(count).display!=='none';
    if(innerWidth<=480?shown:!/\\d/.test(count.textContent)||!shown)bad.push('count '+(shown?count.textContent:'hidden')+' at '+innerWidth);
  }
  if(Math.abs(v.bottom-ws.getBoundingClientRect().bottom)>1)bad.push('canvas stops '+(ws.getBoundingClientRect().bottom-v.bottom)+'px above the bottom');
  const top=document.querySelector('header').getBoundingClientRect().bottom;if(head.getBoundingClientRect().top<top-.5)bad.push('canvas header under page header');
  if(v.bottom>innerHeight+.5||v.height<120)bad.push('canvas clipped '+[v.top,v.bottom,innerHeight]);
  if(document.documentElement.scrollWidth>innerWidth)bad.push('horizontal scroll');
  return bad;
})()`);
// Below 761px Node details is an overlay; each count glyph must render, and be hit-testable, left of it.
const storyCountCoveredProblems=()=>evaluate(`(()=>{
  const chip=document.querySelector('.canvas-bottom>.graph-count-float'),panel=document.querySelector('#inspector').getBoundingClientRect(),bad=[];
  if(panel.width===0)return ['inspector hidden'];
  // .canvas-bottom ignores pointer events, so hit-test the chip with them enabled to see what paints on top; a transient toast is set aside.
  const pe=chip.style.pointerEvents;chip.style.pointerEvents='auto';
  const toast=document.querySelector('#toast'),toastHidden=toast?.hidden;if(toast)toast.hidden=true;
  const walker=document.createTreeWalker(chip,NodeFilter.SHOW_TEXT);let glyphs=0;
  for(let node;node=walker.nextNode();){
    if(getComputedStyle(node.parentElement).display==='none')continue;
    for(let i=0;i<node.data.length;i++){
      if(!node.data[i].trim())continue;
      const range=document.createRange();range.setStart(node,i);range.setEnd(node,i+1);
      for(const r of range.getClientRects()){
        glyphs++;
        if(r.right>panel.left+.5)bad.push(node.data[i]+' right '+r.right.toFixed(2)+' > inspector '+panel.left.toFixed(2));
        const hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
        if(!chip.contains(hit))bad.push(node.data[i]+' hits '+(hit?.id||hit?.className||hit?.tagName));
      }
    }
  }
  chip.style.pointerEvents=pe;if(toast)toast.hidden=toastHidden;
  if(!glyphs)bad.push('no count glyphs');
  return bad.slice(0,6);
})()`);
async function checkFramelessCustomerContent(lang){
  for(const width of [1440,768,390]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:width<600?844:900,deviceScaleFactor:1,mobile:width<600});await sleep(150);
    for(const id of ['customer-story-tab','open-projects','know-me-tab','wiki-tab','architecture-tab']){
      await pointerClick(`#${id}`);await poll(()=>evaluate(`document.querySelector('#${id}').getAttribute('aria-selected')==='true'`));await sleep(100);
      assert.deepEqual(await framelessContentProblems(),[],`${lang} ${id} at ${width}px: content sits frameless under the tab separator`);
      if(id==='customer-story-tab')assert.deepEqual(await storyBarsProblems(),[],`${lang} Story at ${width}px: compact toolbar, no footer, floating node count`);
      if(id==='customer-story-tab')await writeFile(resolve('artifacts',`frameless-${lang}-${width}.png`),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
      if(id==='customer-story-tab'&&width>480){
        // Node details narrows the canvas; the count must stay whole, wrapping above the zoom tools when needed.
        await pointerClick('#nodes .node:not(.type-customer) h3');await poll(()=>evaluate("!!document.querySelector('#node-form')"));await sleep(100);
        assert.deepEqual(await storyBarsProblems(),[],`${lang} Story at ${width}px with Node details open: node count stays whole`);
        await click('#close-inspector');await poll(()=>evaluate("!document.querySelector('#node-form')"));
        if(width===768)for(const narrow of [760,700,600,520,481]){
          // 481–760px every details overlay covers the canvas: the count stays left of a visible one, never narrows for a hidden one, and the zoom tools never move.
          await send('Emulation.setDeviceMetricsOverride',{width:narrow,height:900,deviceScaleFactor:1,mobile:false});await sleep(150);
          for(const long of [false,true]){
            const check=async(state,overlay)=>{
              const original=await evaluate("document.querySelector('#graph-count').textContent");
              if(long)await evaluate(`(()=>{let n=0;const c=document.querySelector('#graph-count');c.textContent=c.textContent.replace(/\\d+/g,()=>[123,123,45][n++]??45)})()`);
              const label=`${lang} Story at ${narrow}px, ${state} (${long?'long':'short'} count)`;
              if(overlay)assert.deepEqual(await storyCountCoveredProblems(),[],`${label}: count stays left of the overlay`);
              else assert.equal(await evaluate("(()=>{const p=document.querySelector('#inspector');return p.hidden||p.getBoundingClientRect().width===0})()"),true,`${label}: no overlay is shown`);
              assert.deepEqual((await storyBarsProblems()).filter(p=>!p.startsWith('header')),[],`${label}: count stays whole and the zoom tools keep their inset`);
              if(long)await evaluate(`document.querySelector('#graph-count').textContent=${JSON.stringify(original)}`);
            };
            // Pick story nodes whose titles are actually clickable (not under the overlay or the count).
            const probe=async(tag,skipSelected)=>{const ok=await evaluate(`(()=>{document.querySelectorAll('[data-probe="${tag}"]').forEach(n=>n.removeAttribute('data-probe'));const p=document.querySelector('#inspector'),edge=p.hidden||!p.getBoundingClientRect().width?innerWidth:p.getBoundingClientRect().left;
              const node=[...document.querySelectorAll('#nodes .node:not(.type-customer)')].find(n=>{if(${skipSelected}&&n.classList.contains('selected'))return false;const b=n.querySelector('h3').getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;return b.width&&x<edge-4&&document.elementFromPoint(x,y)?.closest('.node')===n});
              if(node)node.dataset.probe='${tag}';return !!node})()`);assert.ok(ok,`a clickable story node for ${tag} at ${narrow}px: `+await evaluate(`JSON.stringify({edge:document.querySelector('#inspector').getBoundingClientRect().left,hidden:document.querySelector('#inspector').hidden,nodes:[...document.querySelectorAll('#nodes .node')].map(n=>{const b=n.querySelector('h3').getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;return [n.className,Math.round(x),Math.round(y),document.elementFromPoint(x,y)?.className]})})`));return `[data-probe="${tag}"] h3`;};
            await check('closed',false);
            // Shrink the story toward the left so two nodes stay left of the details overlay.
            await click('#fit');await sleep(80);
            const scale=await evaluate("new DOMMatrix(document.querySelector('#world').style.transform).a");
            await evaluate(`(()=>{const area=document.querySelector('#viewport'),r=area.getBoundingClientRect(),s=new DOMMatrix(document.querySelector('#world').style.transform).a;area.dispatchEvent(new WheelEvent('wheel',{cancelable:true,deltaY:-Math.log(.15/s)/.0015,clientX:r.x,clientY:r.y+r.height/2}))})()`);await sleep(80);
            await pointerClick(await probe('a',false));await poll(()=>evaluate("!!document.querySelector('#inspector:not([hidden]) #node-form')"));await sleep(80);
            await check('Node details',true);
            await pointerClick(await probe('b',true),1,2);await poll(()=>evaluate("!!document.querySelector('#inspector:not([hidden]) #batch-form')"));await sleep(80);
            await check('batch details',true);
            // A work-package form in the inspector: the count makes room only if the panel actually paints.
            await evaluate("(()=>{const p=document.querySelector('#inspector');window.__batchHtml=p.innerHTML;window.__batchHidden=p.hidden;p.hidden=false;p.innerHTML='<form class=\"package-form canvas-package-form\"><label>Work item<input></label></form>'})()");await sleep(80);
            await check('work-package form',await evaluate("document.querySelector('#inspector').getBoundingClientRect().width>0"));
            await evaluate("(()=>{const p=document.querySelector('#inspector');p.innerHTML=window.__batchHtml;p.hidden=window.__batchHidden;delete window.__batchHtml;delete window.__batchHidden})()");
            await key('Escape');await pointerClick(await probe('a',false));await poll(()=>evaluate("!!document.querySelector('#inspector:not([hidden]) #node-form')"));
            await pointerClick(await probe('a',false),2);await poll(()=>evaluate("!!document.querySelector('.inline-editor')&&document.querySelector('#inspector').hidden"));await sleep(80);
            await check('in-place edit',false);
            await key('Escape');await poll(()=>evaluate("!document.querySelector('.inline-editor')"));await sleep(80);
            const after=await evaluate("!document.querySelector('#inspector').hidden&&!!document.querySelector('#node-form')");
            await check('after Esc',after);
            if(after){await click('#close-inspector');await poll(()=>evaluate("!document.querySelector('#node-form')"));}
            await zoomCanvasTo(scale);await sleep(80);
          }
          await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await sleep(150);
          await zoomCanvasTo(1);await click('#fit');await sleep(80);
        }
      }
    }
  }
  await pointerClick('#customer-story-tab');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});await sleep(150);
}
const localBrowserDate=()=>evaluate("[new Date().getFullYear(),String(new Date().getMonth()+1).padStart(2,'0'),String(new Date().getDate()).padStart(2,'0')].join('-')");
const workCardOverdue=id=>evaluate(`(()=>{
  const alert=document.querySelector(${JSON.stringify(`.project-focus-card[data-focus-id="${id}"] .project-focus-card-overdue`)});
  return alert&&{text:alert.textContent.trim(),interactive:!!alert.closest('button,a,[role="button"],[data-focus-action]')};
})()`);
async function assertExpandedWorkCard(id,column){
  const card=await evaluate(`(()=>{
    const el=document.querySelector(${JSON.stringify(`.project-focus-card[data-focus-id="${id}"]`)});
    return el&&{column:el.closest('.project-focus-cell').dataset.columnId,folded:el.classList.contains('project-focus-collapsed'),
      statusControl:!!el.querySelector('.project-focus-state-label,[data-focus-action="toggle-state"]')};
  })()`);
  assert.deepEqual(card,{column,folded:false,statusControl:false},`${id} is shown in its column without a second status or fold`);
}
async function checkFocusDateIcons(){
  const checks=await evaluate(`(()=>{
    const form=document.querySelector('.project-focus-item-dialog .project-focus-detail-form'),en=document.documentElement.lang==='en';
    const labels={date:['清空开始日期','Clear start date'],endDate:['清空结束日期','Clear end date']};
    const fields=[...form.querySelectorAll('input[type="date"]')].map(input=>{
      const name=input.name,button=form.querySelector('[data-focus-action="clear-date"][data-date-field="'+name+'"]');
      const svg=button?.querySelector('svg'),r=input.getBoundingClientRect(),b=button?.getBoundingClientRect(),s=svg?.getBoundingClientRect(),y=r.top+r.height/2;
      const label=labels[name]?.[en?1:0];
      return {id:name,ok:!!svg?.querySelector('path,line,polyline')&&svg.getAttribute('aria-hidden')==='true'&&getComputedStyle(svg).fill==='none'
        &&button.type==='button'&&button.innerText.trim()===''&&button.getAttribute('aria-label')===label&&button.title===label&&!input.required
        &&s.width>0&&s.height>0&&b.left>r.left&&b.right<=r.right-12&&Math.abs((s.top+s.bottom)/2-y)<1
        &&document.elementFromPoint(r.right-9,y)===input&&document.elementFromPoint(b.left+b.width/2,y)?.closest('button')===button};
    });
    const progress=form.elements.namedItem('progress'),last=form.elements.namedItem('endDate').getBoundingClientRect(),p=progress?.getBoundingClientRect();
    return {fields,progressFits:!p||p.left>=last.right||p.top>=last.bottom};
  })()`);
  assert.deepEqual(checks.fields,[{id:'date',ok:true},{id:'endDate',ok:true}],'only Start and End are provided, with independent labeled clear and calendar controls');
  assert(checks.progressFits,'lane progress does not overlap the two date inputs');
}
async function checkFocusEditorControls(role){
  const controls=await evaluate(`(()=>{
    const dialog=document.querySelector('dialog.project-focus-item-dialog');
    return ['delete','editor-close'].map(action=>{
      const button=dialog.querySelector('[data-focus-action="'+action+'"]'),b=button.getBoundingClientRect(),s=getComputedStyle(button);
      const shapes=[...button.querySelectorAll('svg path,svg line,svg rect,svg polyline,svg polygon,svg circle')].map(el=>el.getBoundingClientRect()).filter(r=>r.width>0||r.height>0);
      if(!shapes.length)return null;
      const left=Math.min(...shapes.map(r=>r.left)),right=Math.max(...shapes.map(r=>r.right)),top=Math.min(...shapes.map(r=>r.top)),bottom=Math.max(...shapes.map(r=>r.bottom));
      return {x:(left+right-b.left-b.right)/2,y:(top+bottom-b.top-b.bottom)/2,width:b.width,height:b.height,top:b.top,left:b.left,right:b.right,chrome:[s.borderTopWidth,s.borderTopStyle,s.borderRadius,s.backgroundColor,s.boxShadow,s.color]};
    });
  })()`);
  assert(controls.every(control=>control&&Math.abs(control.x)<.1&&Math.abs(control.y)<.1),'delete and X actual drawn geometry is centered in each editor button');
  assert.equal(controls[0].width,controls[1].width);assert.equal(controls[0].height,controls[1].height);
  assert.equal(controls[0].width,28);assert.equal(controls[0].height,28);
  assert(Math.abs(controls[0].top-controls[1].top)<.1&&controls[0].right<=controls[1].left,'delete and X share a row without overlapping');
  assert.deepEqual(controls[0].chrome,controls[1].chrome,'delete and X use consistent button chrome');
  await checkFocusDateIcons();
  assert(await evaluate("!document.querySelector('.project-focus-comment-composer small')&&!document.querySelector('.project-focus-detail-form [name=\"comment\"]').hasAttribute('placeholder')"),'only the redundant comment note and long input placeholder are removed');
  const screen=await evaluate("innerWidth<=760?'mobile':'desktop'");
  console.log(`TRACK ${role} ${screen}: delete/X centered; ${controls[0].width}×${controls[0].height}px buttons aligned`);
  await writeFile(resolve('artifacts',`track-controls-${screen}-${role}.png`),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  const beforeCancel=await workspaceStored();
  const editorValues=()=>evaluate("Array.from(document.querySelector('.project-focus-detail-form').elements).filter(el=>el.name).map(el=>[el.name,el.value])");
  const originalValues=await editorValues();
  await pointerClick('dialog.project-focus-item-dialog [data-focus-action="delete"]');
  const cancel=await evaluate("(()=>{const button=[...document.querySelectorAll('dialog:modal button')].find(el=>/^(Cancel|取消)$/.test(el.textContent.trim()));if(!button)return null;const r=button.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
  assert(cancel,'the real delete icon opens a visible cancellation confirmation');
  for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,...cancel,button:'left',clickCount:1});
  await poll(()=>evaluate("document.querySelector('dialog.project-focus-item-dialog').open"));
  assert.deepEqual(await editorValues(),originalValues,'cancelling deletion restores all original editor fields');
  assert.deepEqual(await workspaceStored(),beforeCancel,'cancelled deletion leaves card data and comments unchanged');
}
async function centeredFocusHeading(){
  assert(await evaluate(`(()=>{
    const panel=document.querySelector('.project-focus-panel'),host=panel.closest('#project-focus-host');
    return !!host&&!panel.querySelector('.project-focus-titlebar,[data-focus-action="close"]')&&
      ![...panel.querySelectorAll('h1,h2,h3')].some(el=>el.textContent.trim()==='项目专注')&&
      [...panel.querySelectorAll('*')].some(el=>el.textContent.trim()==='事项')&&
      panel.getBoundingClientRect().top>=document.querySelector('.main-tabs').getBoundingClientRect().bottom;
  })()`),'embedded Projects retains Sprints beneath fixed navigation without the old title or exit X');
  assert(await evaluate(`(()=>{
    const selectors=['.project-focus-project-tabs','.project-focus-heading-actions','.project-focus-primary-node .project-focus-project-card'];
    const boxes=selectors.map(selector=>document.querySelector(selector).getBoundingClientRect()),close=(a,b)=>Math.abs(a-b)<.2;
    return innerWidth<=760?boxes.every(r=>close(r.left,boxes[0].left)):close(boxes[0].left,boxes[2].left)&&close(boxes[0].top,boxes[1].top);
  })()`),'Tracks top controls and project card follow measured shared alignment axes');
  const misaligned=await evaluate(`(()=>{
    const names=[...document.querySelectorAll('#project-focus-host [data-focus-id] .project-focus-name-text')];
    return names.flatMap(name=>{
      const card=name.closest('[data-focus-id]');
      const left=name.getBoundingClientRect().left;
      return [...card.querySelectorAll('.project-focus-tags,.project-focus-date,.project-focus-card-date')].filter(el=>el.getBoundingClientRect().width>0).flatMap(el=>{
        const range=document.createRange();range.selectNodeContents(el);
        const textLeft=el.matches('.project-focus-card-date')?range.getBoundingClientRect().left:el.getBoundingClientRect().left;
        return Math.abs(textLeft-left)<.2?[]:[{id:card.dataset.focusId,class:el.className,titleLeft:left,left:textLeft,text:el.textContent}];
      });
    });
  })()`);
  assert.deepEqual(misaligned,[],'visible Tracks titles, bodies, tags and dates share text start positions');
}
async function reload(storageValue=undefined,readySelector='#customer-nav .customer-icon'){
  const token=crypto.randomUUID();
  const fixture=storageValue===undefined?'':storageValue===null?"localStorage.removeItem('udon.workspace.v1');":`localStorage.setItem('udon.workspace.v1',${JSON.stringify(storageValue)});`;
  const {identifier}=await send('Page.addScriptToEvaluateOnNewDocument',{source:`${fixture}window.udonReloadToken=${JSON.stringify(token)}`});
  try{
    await send('Page.reload');
    await poll(()=>evaluate(`window.udonReloadToken===${JSON.stringify(token)}&&!!document.querySelector(${JSON.stringify(readySelector)})`));
  }finally{await send('Page.removeScriptToEvaluateOnNewDocument',{identifier});}
}
async function noOverlap(){
  const overlaps=await evaluate(`(()=>{
    const nodes=[...document.querySelectorAll('#nodes .node')].map(e=>({id:e.dataset.id,r:e.getBoundingClientRect()}));
    const hits=[];
    for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
      const a=nodes[i].r,b=nodes[j].r;
      if(a.left<b.right-.1&&a.right>b.left+.1&&a.top<b.bottom-.1&&a.bottom>b.top+.1)hits.push([nodes[i].id,nodes[j].id]);
    }return hits;
  })()`);
  assert.deepEqual(overlaps,[]);
  await safeDashedRelationships();
}
async function safeDashedRelationships(){
  const failures=await evaluate(`(()=>{
    const layer=document.querySelector('#edges');
    if(layer.classList.contains('story-width-preview')){
      return [...layer.querySelectorAll('.edge.cross,.edge-labels')].some(element=>getComputedStyle(element).display!=='none')
        ?['stale dashed relationships must not render during a width preview']:[];
    }
    const boxes=new Map([...document.querySelectorAll('#nodes .node')].map(el=>[el.dataset.id,el.getBoundingClientRect()]));
    const errors=[];
    for(const edge of document.querySelectorAll('#edges .edge.cross')){
      const source=boxes.get(edge.dataset.source),target=boxes.get(edge.dataset.target),path=edge.querySelector('path'),d=path.getAttribute('d');
      if(!source||!target){errors.push('hidden endpoint');continue;}
      if(path.hasAttribute('marker-end')||getComputedStyle(path).markerEnd!=='none'||/[CQSTHVZ]/i.test(d)){errors.push('arrow or unverified curve');continue;}
      const matrix=path.getScreenCTM(),points=[],segments=[];
      for(const match of d.matchAll(/([MLA])([^MLA]*)/g)){
        const values=match[2].match(/[-+]?\\d*\\.?\\d+(?:e[-+]?\\d+)?/gi).map(Number),index=match[1]==='A'?5:0;
        points.push(new DOMPoint(values[index],values[index+1]).matrixTransform(matrix));segments.push({type:match[1],values});
      }
      const first=points[0],last=points.at(-1),margin=5*Math.abs(matrix.a);
      if(Math.abs(first.y-source.bottom)>.2||first.x<=source.left||first.x>=source.right||Math.abs(last.y-target.bottom)>.2||last.x<=target.left||last.x>=target.right)errors.push('not bottom anchored');
      if(Math.abs(points[1].x-first.x)>.2||points[1].y<=first.y||Math.abs(points.at(-2).x-last.x)>.2||points.at(-2).y<=last.y)errors.push('not bottom exit/entry');
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],segment=segments[i],vertical=Math.abs(a.x-b.x)<.1;
        if(segment.type==='A'){
          const radius=segment.values[0]*Math.abs(matrix.a),sweep=segment.values[4],cardRadius=parseFloat(getComputedStyle(document.querySelector('#nodes .node[data-id="'+edge.dataset.source+'"]')).borderTopLeftRadius)*Math.abs(matrix.a);
          if(radius>cardRadius+.1||Math.abs(Math.abs(a.x-b.x)-radius)>.1||Math.abs(Math.abs(a.y-b.y)-radius)>.1)errors.push('invalid corner radius');
          const center=[{x:a.x,y:b.y},{x:b.x,y:a.y}].find(c=>Math.sign((a.x-c.x)*(b.y-c.y)-(a.y-c.y)*(b.x-c.x))===(sweep?1:-1));
          const start=Math.atan2(a.y-center.y,a.x-center.x),onArc=p=>(((sweep?Math.atan2(p.y-center.y,p.x-center.x)-start:start-Math.atan2(p.y-center.y,p.x-center.x))+Math.PI*2)%(Math.PI*2))<=Math.PI/2+1e-8;
          for(const [id,r]of boxes){
            const pad=3*Math.abs(matrix.a)-.1,left=r.left-pad,right=r.right+pad,top=r.top-pad,bottom=r.bottom+pad;
            let hit=[a,b].some(p=>p.x>=left&&p.x<=right&&p.y>=top&&p.y<=bottom);
            for(const x of [left,right]){
              const square=radius*radius-(x-center.x)**2;if(square<0)continue;
              for(const y of [center.y-Math.sqrt(square),center.y+Math.sqrt(square)])if(y>=top&&y<=bottom&&onArc({x,y}))hit=true;
            }
            for(const y of [top,bottom]){
              const square=radius*radius-(y-center.y)**2;if(square<0)continue;
              for(const x of [center.x-Math.sqrt(square),center.x+Math.sqrt(square)])if(x>=left&&x<=right&&onArc({x,y}))hit=true;
            }
            if(hit)errors.push('rounded arc crosses '+id);
          }
          continue;
        }
        if(!vertical&&Math.abs(a.y-b.y)>.1)errors.push('not orthogonal');
        for(const [id,r]of boxes){
          const pad=(i===1&&id===edge.dataset.source)||(i===points.length-1&&id===edge.dataset.target)?0:margin;
          const hit=vertical
            ? a.x>r.left-pad+.1&&a.x<r.right+pad-.1&&Math.max(a.y,b.y)>r.top-pad+.1&&Math.min(a.y,b.y)<r.bottom+pad-.1
            : a.y>r.top-pad+.1&&a.y<r.bottom+pad-.1&&Math.max(a.x,b.x)>r.left-pad+.1&&Math.min(a.x,b.x)<r.right+pad-.1;
          if(hit)errors.push(edge.dataset.type+' segment crosses '+id);
        }
      }
    }
    for(const label of document.querySelectorAll('#edges .edge-label')){
      const text=label.getBoundingClientRect(),padding=3*Math.abs(label.getScreenCTM().a)-.01;
      for(const [id,box]of boxes)if(text.left<box.right+padding&&text.right>box.left-padding&&text.top<box.bottom+padding&&text.bottom>box.top-padding)errors.push('relationship label overlaps '+id+' '+JSON.stringify({text:text.toJSON(),box:box.toJSON(),bounds:label.getBBox(),x:label.getAttribute('x'),y:label.getAttribute('y'),label:label.textContent,padding}));
    }
    return errors;
  })()`);
  assert.deepEqual(failures,[],'every actual dashed SVG line and complete circular arc clears all visible measured card boxes');
}
async function checkRightSideRoutes(){
  const original=await workspaceStored(),fixture=structuredClone(original),graph=fixture.customers.find(customer=>customer.id===fixture.activeCustomerId).graph;
  graph.nodes=graph.nodes.slice(0,3);
  for(const [index,node]of graph.nodes.entries())Object.assign(node,{title:`右侧路径 ${index+1}`,subtitle:index?'':'可变高度\n第二层内容',width:index?240:160,isProject:false,workPackages:[],collapsed:false});
  graph.edges=[{id:'right-forward',source:graph.nodes[0].id,target:graph.nodes[1].id,type:'relates'},{id:'right-backward',source:graph.nodes[2].id,target:graph.nodes[1].id,type:'supports'}];
  await reload(JSON.stringify(fixture));await click('#fit');await sleep(200);
  await noOverlap();
  assert(await evaluate(`(()=>{return [...document.querySelectorAll('.edge.cross')].every(edge=>{
    const path=edge.querySelector('path'),matrix=path.getScreenCTM(),source=document.querySelector('[data-id="'+edge.dataset.source+'"]').getBoundingClientRect(),target=document.querySelector('[data-id="'+edge.dataset.target+'"]').getBoundingClientRect();
    let previous=null,right=false;
    for(const match of path.getAttribute('d').matchAll(/([MLA])([^MLA]*)/g)){
      const values=match[2].match(/[-+]?\\d*\\.?\\d+(?:e[-+]?\\d+)?/gi).map(Number),index=match[1]==='A'?5:0,point=new DOMPoint(values[index],values[index+1]).matrixTransform(matrix);
      if(match[1]==='L'&&previous&&Math.abs(point.x-previous.x)<.1&&Math.abs(point.y-previous.y)>1&&point.x>Math.max(source.right,target.right)+2*Math.abs(matrix.a))right=true;
      previous=point;
    }
    return right&&Number(getComputedStyle(path).opacity)===.34;
  });})()`),'actual rounded SVG routes use local right-side spines with lighter unselected strokes');
  await reload(JSON.stringify(original));await click('#fit');await sleep(150);
}
async function checkRelationshipLabelLayers(){
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  const widths=[160,224,160,224,160,224,160,160];
  customer.graph.nodes=customer.graph.nodes.slice(0,widths.length).map((node,order)=>(
    {...node,title:`重叠虚线 ${order+1}`,subtitle:'',width:widths[order],isProject:false,collapsed:false,order}));
  const ids=customer.graph.nodes.map(node=>node.id),selectedId=ids[2];
  customer.graph.edges=[
    [0,1,'contains'],[0,2,'contains'],[2,3,'contains'],[2,4,'contains'],[5,6,'contains'],[6,7,'contains'],
    [2,1,'owns'],[2,5,'supports'],[0,4,'resolves'],[6,1,'relates']
  ].map(([source,target,type],i)=>({id:`overlap-${i}`,source:ids[source],target:ids[target],type}));
  fixture.view='customer';
  await reload(JSON.stringify(fixture));await pointerClick(`[data-id="${selectedId}"] h3`);await click('#fit');
  const edgesBefore=(await stored()).edges;
  for(const [locale,active,inactive,generic] of [['zh',['负责','支持'],'解决','关联'],['en',['Owns','Supports'],'Resolves','Related']]){
    await evaluate(`(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale(${JSON.stringify(locale)})})()`);
    if(locale==='en')await click('#zoom-in');
    const snapshot=await evaluate(`(()=>{
      const svg=document.querySelector('#edges'),paths=[...svg.querySelectorAll('.edge > path')],labels=[...svg.querySelectorAll('text')];
      const wanted=${JSON.stringify(active)},selected=labels.filter(label=>wanted.includes(label.textContent)),collisions=[],occluded=[];
      let clickPoint=null;
      for(const label of selected){
        const box=label.getBBox(),y=Number(label.getAttribute('y')),type=label.textContent===wanted[0]?'owns':'supports';
        for(const path of paths.filter(path=>path.parentElement.dataset.type!==type)){
          for(let x=box.x+1;x<box.x+box.width-1;x+=.5){
            const point=new DOMPoint(x,y);
            if(!path.isPointInStroke(point))continue;
            const otherType=path.parentElement.dataset.type;
            collisions.push([label.textContent,otherType]);
            if(label.compareDocumentPosition(path)&Node.DOCUMENT_POSITION_FOLLOWING)occluded.push([label.textContent,otherType]);
            const {x:screenX,y:screenY}=point.matrixTransform(path.getScreenCTM());
            if(!clickPoint&&document.elementFromPoint(screenX,screenY)?.matches('.edge > path'))clickPoint={x:screenX,y:screenY};
            break;
          }
        }
      }
      const bounds=labels.map(label=>label.getBoundingClientRect()),left=Math.min(...bounds.map(r=>r.left)),top=Math.min(...bounds.map(r=>r.top));
      const clip={x:left-24,y:top-24,width:Math.max(...bounds.map(r=>r.right))-left+48,height:Math.max(...bounds.map(r=>r.bottom))-top+48,scale:2};
      return {labels:labels.map(label=>label.textContent),collisions,occluded,clickPoint,clip,
        allLabelsInFront:labels.every(label=>paths.every(path=>path.compareDocumentPosition(label)&Node.DOCUMENT_POSITION_FOLLOWING)),
        genericTitle:svg.querySelector('.edge[data-type="relates"] title').textContent};
    })()`);
    assert.deepEqual([...new Set(snapshot.collisions.map(([label])=>label))].sort(),[...active].sort(),`both highlighted labels intersect another dashed stroke (${snapshot.labels.join(', ')})`);
    const phase=snapshot.occluded.length?'before':'after';
    await writeFile(resolve('artifacts',`story-label-overlap-${phase}-${locale}.png`),Buffer.from((await send('Page.captureScreenshot',{format:'png',clip:snapshot.clip})).data,'base64'));
    assert.deepEqual(snapshot.occluded,[],'no later line paints through either highlighted label');
    assert(snapshot.allLabelsInFront);
    assert.deepEqual(snapshot.labels,[inactive,...active],'highlighted labels are painted after ordinary labels; generic links stay unlabeled');
    assert(snapshot.genericTitle.startsWith(generic));
    assert(snapshot.clickPoint,'a line remains the hit target even where a foreground label is painted');
    for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,...snapshot.clickPoint,button:'left',clickCount:1});
    assert.equal(await evaluate("document.querySelector('#nodes .selected')?.dataset.id"),selectedId,'clicking the dashed stroke preserves the selection');
    assert.deepEqual((await stored()).edges,edgesBefore);
  }
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('zh')})()");
  await reload(JSON.stringify(original));await click('#fit');
}
async function centeredParents(){
  const problems=await evaluate(`(()=>{
    const w=JSON.parse(localStorage.getItem('udon.workspace.v1')),data=w.customers.find(c=>c.id===w.activeCustomerId).graph,visible=new Map([...document.querySelectorAll('#nodes .node')].map(el=>[el.dataset.id,el.getBoundingClientRect()]));
    const parents=new Map();[...document.querySelectorAll('.edge[data-type="contains"]')].map(e=>e.dataset).filter(e=>visible.has(e.source)&&visible.has(e.target)).forEach(e=>{if(!parents.has(e.target))parents.set(e.target,e.source);});
    return [...visible].flatMap(([id,rect])=>{
      const children=[...visible].filter(([child])=>parents.get(child)===id).map(([,r])=>r);
      if(!children.length)return [];
      const center=(Math.min(...children.map(r=>r.top))+Math.max(...children.map(r=>r.bottom)))/2;
      return Math.abs((rect.top+rect.bottom)/2-center)>.1?[id]:[];
    });
  })()`);
  assert.deepEqual(problems,[]);
}
async function rect(selector){return evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);}
async function zoomCanvasTo(zoom){
  await evaluate(`(()=>{
    const area=document.querySelector('#viewport'),r=area.getBoundingClientRect();
    const scale=new DOMMatrix(document.querySelector('#world').style.transform).a;
    area.dispatchEvent(new WheelEvent('wheel',{cancelable:true,deltaY:-Math.log(${zoom}/scale)/.0015,clientX:r.x+r.width/2,clientY:r.y+r.height/2}));
  })()`);
}
// The rail toggle has caught up with the current breakpoint (its media 'change' event runs on the next frame after a resize).
const railSettled="(()=>{const t=document.querySelector('#rail-toggle'),r=document.documentElement.classList,narrow=matchMedia('(max-width: 760px)').matches;return !t||t.getAttribute('aria-expanded')===String(narrow?r.contains('rail-open'):!r.contains('rail-collapsed'))&&(narrow||!r.contains('rail-open'));})()";
// On phones the workspace rail is a closed drawer; open it like a user before reaching one of its buttons.
async function openRailDrawer(){
  await poll(()=>evaluate(railSettled));
  if(await evaluate("document.querySelector('#rail-toggle')?.getAttribute('aria-expanded')!=='false'"))return;
  await evaluate("document.querySelector('#rail-toggle').click()");
  await poll(()=>evaluate("document.querySelector('#rail-toggle').getAttribute('aria-expanded')==='true'"));await sleep(260);
}
// Right after a viewport switch the toggle can still show the previous breakpoint's state; a click must act on what it shows,
// so a stale "expand" on an expanded desktop rail never collapses it.
async function checkRailToggleShownState(){
  await poll(()=>evaluate(railSettled));
  assert.equal(await evaluate("document.querySelector('#rail-toggle').getAttribute('aria-expanded')"),'true');
  await evaluate("document.querySelector('#rail-toggle').setAttribute('aria-expanded','false');document.querySelector('#rail-toggle').click()");
  assert.deepEqual(await evaluate("[document.querySelector('#rail-toggle').getAttribute('aria-expanded'),document.documentElement.classList.contains('rail-collapsed'),JSON.parse(localStorage.getItem('udon.rail.v1')||'{}').collapsed]"),['true',false,false]);
  await sleep(260);
}
async function pointerClick(selector,count=1,modifiers=0){
  if(await evaluate(`!!document.querySelector(${JSON.stringify(selector)})?.closest('.rail')`))await openRailDrawer();
  const point=await rect(selector);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:count,modifiers});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:count,modifiers});
}
async function exportFromHome(){
  const active=await evaluate("document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer");
  if(active)await click('#home-button');
  await poll(()=>evaluate("!document.querySelector('#export').hidden"));
  await pointerClick('#export');
  if(active){
    await click(`#customer-nav [data-customer="${active}"]`);
    await poll(()=>evaluate("document.querySelector('#home-page').hidden"));
  }
}
async function nativeDrop(sourceSelector,targetSelector,{top=false,bottom=false,left=false,right=false}={}) {
  await evaluate(`document.querySelector(${JSON.stringify(sourceSelector)}).closest('.project-focus-card')?.querySelector('[data-focus-action="select"]')?.click()`);
  await evaluate(`document.querySelector(${JSON.stringify(sourceSelector)}).closest('.project-focus-column')?.querySelector('[data-focus-action="select-column"]')?.click()`);
  await send('Input.setInterceptDrags',{enabled:true});interceptedDrag=null;
  const from=await rect(sourceSelector);
  try {
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...from});
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:from.x+18,y:from.y+10,buttons:1,button:'left'});
    const data=await poll(()=>interceptedDrag),target=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(targetSelector)}).getBoundingClientRect();return{x:${left?'r.left+5':right?'r.right-5':'r.x+r.width/2'},y:${top?'r.top+5':bottom?'r.bottom-5':'r.y+r.height/2'}};})()`);
    for(const type of ['dragEnter','dragOver','drop'])await send('Input.dispatchDragEvent',{type,...target,data});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',...target,button:'left',clickCount:1});
  }finally{await send('Input.setInterceptDrags',{enabled:false});}
}
async function key(key,modifiers=0){
  const code={Enter:13,Tab:9,Escape:27,Delete:46,Home:36,End:35,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,Backspace:8,'+':187,'-':189,'.':190}[key]||0;
  for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key,code:({'+':'Equal','-':'Minus','.':'Period'})[key]??key,windowsVirtualKeyCode:code,modifiers});
}
async function focusCard(id){
  await click(`[data-id="${id}"]`);
  await evaluate(`document.querySelector('[data-id="${id}"]').focus({preventScroll:true})`);
}
async function resizeCard(id,width){
  const nodeSelector=`[data-id=${JSON.stringify(id)}]`,selector=`${nodeSelector} .node-resize`,from=await rect(selector);
  const box=await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(nodeSelector)});return{width:el.offsetWidth,scale:el.getBoundingClientRect().width/el.offsetWidth,packageId:el.dataset.workPackage};})()`);
  const end={x:from.x+(width-box.width)*box.scale,y:from.y};
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...from});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
  for(let i=1;i<=8;i++){
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:from.x+(end.x-from.x)*i/8,y:from.y,buttons:1,button:'left'});
    await noOverlap();
  }
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...end,button:'left',clickCount:1});
  await noOverlap();
  const graph=await stored(),item=box.packageId?graph.nodes.flatMap(n=>n.workPackages).find(p=>p.id===box.packageId):graph.nodes.find(n=>n.id===id);
  assert.equal(item.width,Math.max(160,Math.min(640,width)));
}
async function structureDrop(source,target,zone='child',allowed=true,part='title'){
    const sourceSelector=source.startsWith('[')?source:`[data-id="${source}"]`,targetSelector=target.startsWith('[')?target:`[data-id="${target}"]`;
    await click(sourceSelector);await click('#fit');
    const from=part==='padding'?await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(sourceSelector)}).getBoundingClientRect();return{x:r.left+7,y:r.bottom-3};})()`):await rect(`${sourceSelector} h3`);
    const end=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(targetSelector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height*${zone==='before'?'.1':zone==='after'?'.9':'.5'}};})()`);
    const before=await stored();
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...from});
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
    for(let i=1;i<=8;i++){
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:from.x+(end.x-from.x)*i/8,y:from.y+(end.y-from.y)*i/8,buttons:1,button:'left'});
      await noOverlap();
    }
    await poll(()=>evaluate(allowed?zone==='child'?"!!document.querySelector('.drop-parent')":"!document.querySelector('#drop-marker').hidden":
      "document.querySelector('#drop-message').textContent.includes('后代')"));
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',...end,button:'left',clickCount:1});
    await noOverlap();await centeredParents();
    if(!allowed)assert.deepEqual(await stored(),before);
  }
async function seedLegacyPackage(name,date,detail){
    const id=await evaluate("document.querySelector('#node-form').dataset.nodeId"),fixture=await workspaceStored();
    const node=fixture.customers.find(c=>c.id===fixture.activeCustomerId).graph.nodes.find(n=>n.id===id);
    node.workPackages.push({id:`legacy-package-${node.workPackages.length}`,name,date,detail,parentId:null,order:node.workPackages.length,completed:false,expanded:false});
    await reload(JSON.stringify(fixture));await click(`[data-id="${id}"]`);
  }
async function importFile(contents){
  await evaluate(`{
    const file=new File([${JSON.stringify(contents)}],'backup.json',{type:'application/json'});
    const dt=new DataTransfer();dt.items.add(file);
    const el=document.querySelector('#restore-file');el.files=dt.files;el.dispatchEvent(new Event('change'));
  }`);
}
async function downloadCustomerBackup(selector,base,tag,suffix=''){
  const directory=resolve(profile,`customer-export-${tag}`);await mkdir(directory,{recursive:true});
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory});
  await pointerClick(selector);
  const file=resolve(directory,`Story-${base}-${new Date().toISOString().slice(0,10)}${suffix}.json`);
  return poll(async()=>{
    try{return {file,snapshot:JSON.parse(await readFile(file,'utf8'))};}
    catch(error){if(error.code!=='ENOENT')throw error;}
  });
}
async function selectDownloadedBackup(file){
  fileChooser=null;
  await send('Page.setInterceptFileChooserDialog',{enabled:true});
  try{
    await pointerClick('#import');
    const {backendNodeId}=await poll(()=>fileChooser);
    const {node:{attributes}}=await send('DOM.describeNode',{backendNodeId});
    assert.equal(attributes[attributes.indexOf('id')+1],'import-file','the primary import button opens the selective file picker');
    await send('DOM.setFileInputFiles',{backendNodeId,files:[file]});
  }finally{await send('Page.setInterceptFileChooserDialog',{enabled:false});}
}
const checkStoryPrivacy=()=>verifyStoryPrivacyBrowser({send,evaluate,wait:expression=>poll(()=>evaluate(expression)),click,
  pointerClick,key,rect,downloadCustomerBackup,selectDownloadedBackup,profile});
async function checkCustomerExport(){
  const fixture=await workspaceStored(), [first]=fixture.customers;
  first.shortcut='AA';
  const second=structuredClone(first);
  Object.assign(second,{id:'export-second',shortcut:'BB'});
  second.graph.nodes[0].title='Second customer’s saved Story';
  fixture.customers.push(second);
  await reload(JSON.stringify({...fixture,view:'home'}));
  const nav=id=>`#customer-nav [data-customer="${id}"]`;
  const railStyle=selector=>evaluate(`(()=>{
    const button=document.querySelector(${JSON.stringify(selector)}),s=getComputedStyle(button),marker=getComputedStyle(button,'::before');
    const x=button.getBoundingClientRect().left+parseFloat(s.borderLeftWidth)+parseFloat(marker.left);
    const clip=(button.closest('#customer-nav')||button.closest('.rail')).getBoundingClientRect();
    return {background:s.backgroundColor,text:s.color,stroke:marker.backgroundColor,width:marker.width,
      visible:marker.content==='""'&&x>=clip.left&&x+parseFloat(marker.width)<=clip.right};
  })()`);
  const selected=()=>evaluate("[...document.querySelectorAll('.rail [aria-current=page]')].map(button=>button.dataset.customer||button.id)");
  for(const [width,english,customer] of [[1600,false,first],[1600,true,second],[390,true,first],[390,false,second]]){
    const mobile=width===390;
    await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile});
    await pointerClick('#home-button');
    await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
    if((await evaluate("document.documentElement.lang==='en'"))!==english)await pointerClick('#language-toggle');
    const home=await poll(async()=>{
      const style=await railStyle('#home-button');
      return style.background==='rgb(35, 56, 84)'&&style;
    });
    assert.deepEqual(await selected(),['home-button']);
    assert.equal(home.stroke,'rgb(96, 165, 250)');assert.equal(home.width,'3px');assert(home.visible);
    assert.deepEqual(await evaluate(railLogoProblems),[],`local rail logo at ${width}px`);
    assert(await evaluate(`(()=>{
      const title=document.querySelector('#page-title').getBoundingClientRect(),badge=document.querySelector('#home-confidential'),b=badge.getBoundingClientRect();
      return badge.textContent==='CONFIDENTIAL'&&getComputedStyle(badge).color==='rgb(185, 28, 28)'&&
        b.width>0&&b.left>title.right&&b.top<title.bottom&&b.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth&&
        ['#export','#import'].every(sel=>!document.querySelector(sel).hidden)&&document.querySelector('#customer-export').hidden;
    })()`),'HOME keeps the red label beside the title and retains full backup and import');
    assert.deepEqual(await evaluate(`(()=>{
      const backup=document.querySelector('#export'),importButton=document.querySelector('#import');
      return [backup.textContent,backup.getAttribute('aria-label'),importButton.textContent,importButton.getAttribute('aria-label')];
    })()`),english?['Export','Export all workspace backups','Import','Import workspaces']:['导出备份','导出全部工作区备份','导入','导入工作区']);
    await pointerClick(nav(customer.id));await poll(async()=>(await selected())[0]===customer.id);
    assert.deepEqual(await selected(),[customer.id]);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(nav(customer.id))}).textContent`),customer.shortcut);
    assert.deepEqual(await railStyle(nav(customer.id)),home,'the selected customer uses exactly the HOME fill, text and visible strip');
    assert(await evaluate("['#home-confidential','#export','#import'].every(sel=>document.querySelector(sel).hidden)&&document.documentElement.scrollWidth<=innerWidth"));
    assert.equal(await evaluate("document.querySelector('.home-notice')"),null,'local mode has no sharing, so the hosted confidentiality notice is absent');
    assert(await evaluate("!document.querySelector('#customer-share')"),'local mode has no customer sharing entry');
    assert.deepEqual(await evaluate(`(()=>{
      const backup=document.querySelector('#customer-export');return [backup.textContent,backup.getAttribute('aria-label')];
    })()`),english?['Export','Export current workspace backup']:['导出工作区','导出当前工作区备份']);
    const before=await workspaceStored(),draft=!mobile&&!english;
    if(draft){
      await evaluate("document.querySelector('#home-button').focus()");
      await key('Tab');
      assert(await evaluate("document.activeElement.dataset.customer==='workspace-first'&&document.activeElement.matches(':focus-visible')&&getComputedStyle(document.activeElement).outlineStyle==='solid'"));
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await rect(nav(second.id))});
      await poll(()=>evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(nav(second.id))})).backgroundColor==='rgb(38, 58, 88)'`));
      await pointerClick('#nodes [data-id="demo-0"] h3',2);
      await fill('.inline-input[data-field="title"]','Unsubmitted Story draft');
    }
    const saveStatus=()=>evaluate("document.querySelector('#save-state').dataset.state");
    const state=await saveStatus();
    const {snapshot:exported}=await downloadCustomerBackup('#customer-export',english?'workspace-backup':'工作区备份',`${width}-${english}`);
    assert.deepEqual(exported,{version:2,view:'customer',activeCustomerId:customer.id,customers:[before.customers.find(item=>item.id===customer.id)]});
    assert.deepEqual(await workspaceStored(),before,'downloading a customer never writes the workspace');
    assert.equal(await saveStatus(),state,'downloading does not change the save indicator');
    if(draft){
      assert(await evaluate("document.activeElement.matches('.inline-input')&&document.activeElement.value==='Unsubmitted Story draft'"),'export leaves the inline editor focused and unsubmitted');
      await key('Escape');
    }
  }
  await pointerClick('#home-button');await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
  const {snapshot:exported}=await downloadCustomerBackup('#export','全部数据备份','home');
  assert.deepEqual(exported,await workspaceStored(),'HOME still downloads both customers');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  console.log('PASS: desktop/mobile bilingual customer chrome and real per-customer JSON downloads with draft protection.');
}
async function checkCustomerDeleteReopen(){
  const name='Synthetic same-name customer',keepId='delete-keep',targetId='delete-target';
  const fixture=addCustomer(addCustomer(emptyWorkspace(),name,keepId),name,targetId);
  fixture.customers.find(c=>c.id===targetId).archived=true;fixture.view='home';fixture.activeCustomerId=keepId;
  const remove=`[data-customer-action="delete"][data-target-customer="${targetId}"]`;
  const open="document.querySelector('#customer-delete-dialog').open";
  await reload(JSON.stringify(fixture),'#customer-archive');
  const before=await workspaceStored();
  await pointerClick('#customer-archive');await poll(()=>evaluate("document.querySelector('#customer-manager').open"));
  await click(remove);await poll(()=>evaluate(open));
  assert.equal(await evaluate("document.querySelector('#confirm-dialog').open"),false,'HOME archive deletion opens one dialog without a separate confirmation');
  await fill('#customer-delete-name','Wrong customer');
  assert.equal(await evaluate("document.querySelector('#confirm-customer-delete').disabled"),true);
  await evaluate("document.querySelector('#customer-delete-form').requestSubmit()");
  await reopenCustomerDeleteDuringClose(evaluate,remove,name);
  assert.deepEqual(await workspaceStored(),before,'neither cancellation nor a wrong name changed the workspace');
  await pointerClick('#confirm-customer-delete');
  await poll(async()=>(await workspaceStored()).customers.length===1);
  assert.deepEqual(await workspaceStored(),{...before,customers:[before.customers[0]]});
  await pointerClick('#close-customer-manager');
  console.log('PASS: immediate reopen retains the deletion target and deletes only the chosen same-name customer.');
}
async function checkHomeOverview(){
  const original=await workspaceStored(),today=await localBrowserDate(),past='2000-01-02';
  const originalLocale=await evaluate("document.documentElement.lang==='en'?'en':'zh'");
  const name='Synthetic Harbor',ids=['north','south','archived'];
  const workspace=ids.reduce((value,id)=>addCustomer(value,name,id),emptyWorkspace());
  const boardColumns=[...DEFAULT_BOARD_COLUMNS,{id:'review',name:'Doing',order:3}];
  const board=(id,cards,paused=false)=>({id,type:'business',title:`Story ${id}`,x:0,y:0,owner:'',detail:'',status:'进行中',collapsed:false,
    isProject:!paused,...(paused&&{trackPaused:true}),boardColumns,workPackages:[
      {id:'lane',name:'Synthetic folded lane',date:'',detail:'',boardCollapsed:true},
      ...cards.map(([columnId,endDate],i)=>({id:`card-${i}`,parentId:'lane',name:`Card ${i}`,date:'',detail:'',columnId,endDate}))
    ]});
  for(const customer of workspace.customers){
    const {id}=customer;
    customer.shortcut={north:'NH',south:'SH',archived:'AH'}[id];
    customer.graph.nodes=[board(`track-${id}`,id==='north'?[['todo',past],['doing',past],['doing',today],['done',past],['review',past]]:
      id==='south'?[['todo','2099-12-01'],['done',past]]:[['doing',past]])];
    customer.knowMeCards=[{id:`note-${id}`,title:`Note ${id}`,content:'',color:'#0078D4',x:0,y:0,width:224,height:128}];
    customer.events=[{id:`event-${id}`,title:`Event ${id}`,date:today,time:'',type:'event',body:[]}];
    customer.architectureDiagrams=[{id:'map',title:`Map ${id}`,nodes:[],edges:[]}];
  }
  workspace.customers[0].graph.nodes.push(board('paused',[['todo',past]],true));
  workspace.customers[2].archived=true;workspace.view='home';workspace.activeCustomerId='south';
  const fixture=validateWorkspace(workspace),urlHome="!document.querySelector('#home-page').hidden";
  await reload(JSON.stringify(fixture));
  const statistics=()=>evaluate(`(()=>{
    const read=key=>Object.fromEntries([...document.querySelectorAll('#home-workspace-summary [data-home-'+key+']')]
      .map(el=>[el.getAttribute('data-home-'+key),parseFloat(el.textContent.match(/\\d+(?:\\.\\d+)?/)[0])]));
    const widths=Object.fromEntries([...document.querySelectorAll('[data-home-segment]')].map(el=>[el.dataset.homeSegment,el.getBoundingClientRect().width]));
    return {counts:read('count'),percents:read('percent'),widths};
  })()`);
  const home=async()=>{await pointerClick('#home-button');await poll(()=>evaluate(urlHome));};
  const removedHomeModule='#home-customers-title,#customer-cards,#home-add-customer,.customer-entry,.customer-card,'+
    '.customer-order,.home-shortcuts,.home-customers-empty,[data-home-view],[data-move-customer]';
  async function checkHomeActions(){
    assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(removedHomeModule)})`),false,'the former HOME customer module is absent from the DOM, not hidden');
    assert(await evaluate(`(()=>{
      const archive=document.querySelector('#customer-archive'),overview=document.querySelector('.home-overview');
      const restore=document.querySelector('#restore-backup'),add=document.querySelector('.rail #add-customer');
      const a=archive.getBoundingClientRect(),o=overview.getBoundingClientRect(),r=restore.getBoundingClientRect();
      return archive.getAttribute('aria-controls')==='customer-manager'&&a.width>0&&a.top>o.bottom&&Math.abs(a.right-o.right)<1&&
        r.width>0&&r.right<a.left&&a.right<=innerWidth&&add.getClientRects().length>0&&document.querySelector('#home-undo-import').hidden;
    })()`),'the archive is visible on the right below the overview, separate from backup restore, with Add on the rail');
  }
  const contents=customers=>customers.map(({graph,...customer})=>({...customer,graph:{...graph,nodes:graph.nodes.map(({x,y,...node})=>node)}}));
  const scope=(width,mobile)=>send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile});
  await mkdir('artifacts',{recursive:true});
  for(const [width,english] of [[1600,false],[390,true]]){
    await scope(width,width===390);
    if((await evaluate("document.documentElement.lang==='en'"))!==english)await pointerClick('#language-toggle');
    await poll(()=>evaluate("document.querySelector('#toast').hidden"));
    assert.equal(await evaluate('document.documentElement.lang'),english?'en':'zh-CN');
    const {counts,percents,widths}=await statistics();
    assert.deepEqual(counts,{customers:2,tracks:2,cards:7,overdue:3,todo:2,doing:2,done:2,other:1,notes:2,pages:2,archived:1});
    assert.deepEqual(percents,{todo:28.6,doing:28.6,done:28.6,other:14.3});
    const barWidth=Object.values(widths).reduce((a,b)=>a+b,0);
    for(const id of ['todo','doing','done','other'])assert(Math.abs(widths[id]/barWidth-counts[id]/counts.cards)<.002,'bar uses the unrounded status share');
    assert(await evaluate(`(()=>{
      const metrics=[...document.querySelectorAll('.home-metric')];
      return innerWidth===${width}&&document.documentElement.scrollWidth<=innerWidth&&
        new Set(metrics.map(el=>el.getBoundingClientRect().top)).size===${width===390?2:1};
    })()`),'the KPI grid fits the viewport without horizontal scrolling');
    await checkHomeActions();
    assert.deepEqual(await railOrder(),['north','south']);
    await writeFile(resolve('artifacts',`home-overview-${width}.png`),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    const modules=[
      ['customer-story-tab',id=>`[...document.querySelectorAll('#nodes h3')].some(title=>title.textContent==='Story track-${id}')`],
      ['open-projects',id=>`!!document.querySelector('.project-focus-track-summary')&&document.querySelector('[data-focus-action=show-track-summary]').getAttribute('aria-current')==='true'&&
        [...document.querySelectorAll('.project-focus-project-tabs [data-project-id]')].map(el=>el.dataset.projectId).join(',')==='track-${id}'`],
      ['know-me-tab',id=>`document.querySelector('#know-me-host [data-know-me-field=title]')?.value==='Note ${id}'`],
      ['wiki-tab',id=>`[...document.querySelectorAll('#wiki-host button.wiki-page')].some(page=>page.textContent.includes('Event ${id}'))`],
      ['architecture-tab',id=>`document.querySelector('#architecture-host .arch-page[aria-selected=true]')?.textContent.trim()==='Map ${id}'`]
    ];
    for(const [index,[tab,contains]] of modules.entries()){
      const id=ids[(index+Number(english))%2];
      await pointerClick(railCustomer(id));
      await poll(()=>evaluate(`document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer==='${id}'&&!document.querySelector('.main-tabs').hidden`));
      if(index===0){
        assert.deepEqual(await mainTabLabels(),expectedMainTabLabels,`exact module labels in ${english?'English':'Chinese'}`);
        assert(await evaluate(`(()=>{
          const tabs=[...document.querySelectorAll('.main-tabs [role=tab]')],range=document.createRange();
          return document.documentElement.scrollWidth<=innerWidth&&tabs.every((tab,i)=>{
            const r=tab.getBoundingClientRect(),suffix=tab.querySelector('.tab-design');
            range.selectNodeContents(tab);
            const text=range.getBoundingClientRect();
            return r.width>0&&r.left>=0&&r.right<=innerWidth&&text.width>0&&text.left>=r.left-.5&&text.right<=r.right+.5&&
              !suffix;
          });
        })()`),`all five labels fit at ${width}px, with no in-design suffix`);
      }
      const selector=`#${tab}`;
      const {x,y}=await rect(selector);
      assert(await evaluate(`document.elementFromPoint(${x},${y})?.closest('button')===document.querySelector(${JSON.stringify(selector)})`),
        `${width}px makes ${tab} on ${id} reachable`);
      await pointerClick(selector);
      if(tab==='open-projects'){
        const all='[data-focus-action=show-track-summary]';
        await poll(()=>evaluate(`!!document.querySelector('${all}')?.getClientRects().length`));await pointerClick(all);
      }
      await poll(()=>evaluate(`document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer==='${id}'&&
        document.querySelector('#${tab}').getAttribute('aria-selected')==='true'&&(${contains(id)})`));
      if(tab==='open-projects'){
        const trackId=`track-${id}`,summary='.project-focus-track-summary';
        assert.deepEqual(await evaluate(`(()=>{
          const el=document.querySelector('${summary}');
          return {ids:[...el.querySelectorAll('.project-focus-summary-open')].map(button=>button.dataset.projectId),
            totals:Object.fromEntries([...el.querySelectorAll('[data-summary-total]')].map(value=>[value.dataset.summaryTotal,Number(value.textContent)]))};
        })()`),{ids:[trackId],totals:{tracks:1,cards:id==='north'?5:2,overdue:id==='north'?3:0}},
        'TRACK ALL shows only the exact same-name customer’s live board and counts');
        const open=`${summary} .project-focus-summary-open[data-project-id="${trackId}"]`;
        await evaluate(`document.querySelector(${JSON.stringify(open)}).scrollIntoView({block:'nearest'})`);
        await pointerClick(open);
        await poll(()=>evaluate(`!document.querySelector('${summary}')&&!!document.querySelector('.project-focus-board')&&
          document.querySelector('.project-focus-project-tabs [aria-current="true"]')?.dataset.projectId==='${trackId}'`));
      }
      await home();
    }
    assert.deepEqual(contents((await workspaceStored()).customers),contents(fixture.customers),'rail and tab navigation preserve customer contents apart from existing Story layout coordinates');
  }
  for(const archived of [false,true]){
    const empty=archived?{...fixture,activeCustomerId:null,customers:fixture.customers.map(customer=>({...customer,archived:true}))}:emptyWorkspace();
    await reload(JSON.stringify(empty),'#home-overview-title');
    const {counts,percents,widths}=await statistics();
    assert.deepEqual(counts,{customers:0,tracks:0,cards:0,overdue:0,todo:0,doing:0,done:0,notes:0,pages:0,archived:archived?3:0});
    assert.deepEqual(percents,{todo:0,doing:0,done:0});assert.deepEqual(widths,{});
    await checkHomeActions();
    assert.deepEqual(await railOrder(),[]);
    await pointerClick('#customer-archive');
    assert(await evaluate("document.querySelector('#customer-manager').open"));
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#customer-manager [data-customer-action=restore]'),button=>button.dataset.targetCustomer)"),
      archived?ids:[]);
    if(archived){
      await pointerClick('#customer-manager [data-customer-action=restore][data-target-customer=south]');
      await poll(async()=>(await railOrder()).length===1);
      assert.deepEqual(await railOrder(),['south']);
      const restored=structuredClone(empty.customers);delete restored[1].archived;
      assert.deepEqual((await workspaceStored()).customers,restored,'restore retains the full selected record and the other archived customers');
    }
    await pointerClick('#close-customer-manager');
    assert.equal(await evaluate("document.querySelector('#customer-manager').open"),false);
  }
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  await evaluate(`import('/src/i18n.js').then(module=>module.setLocale(${JSON.stringify(originalLocale)}))`);
  await reload(JSON.stringify(original));
  console.log('PASS: HOME counts and status shares, customer module absent, archive and restore, and six exact tabs through the same-name customer rail at desktop and 390px.');
}
async function checkCustomerHeader(){
  console.log('Customer header: inline rename, direct logo, menu, one-step archive and single delete dialog');
  const original=await workspaceStored(),demo=original.customers.find(c=>c.id===original.activeCustomerId);
  const logo=await evaluate("(()=>{const c=document.createElement('canvas');c.width=c.height=48;const x=c.getContext('2d');x.fillStyle='#1155D0';x.fillRect(0,0,48,48);return c.toDataURL('image/png');})()");
  const names={a:'星河制造',b:'北辰物流',c:'东岸零售'};
  const fixture={version:2,view:'customer',activeCustomerId:'header-a',customers:[
    {...structuredClone(demo),id:'header-a',name:names.a,shortcut:'XH',logo},
    {id:'header-b',name:names.b,graph:{version:1,nodes:[],edges:[]},viewport:{x:30,y:30,zoom:1},viewInitialized:true},
    {id:'header-c',name:names.c,graph:{version:1,nodes:[],edges:[]},viewport:{x:30,y:30,zoom:1},viewInitialized:true}
  ]};
  delete fixture.customers[0].archived;
  const customerOf=async id=>(await workspaceStored()).customers.find(c=>c.id===id);
  const openDialogs=()=>evaluate("[...document.querySelectorAll('dialog')].filter(d=>d.open).map(d=>d.id)");
  const menuState=()=>evaluate(`(()=>{const m=document.querySelector('#customer-menu'),r=m.getBoundingClientRect();return {open:!m.hidden,expanded:document.querySelector('#manage-customer').getAttribute('aria-expanded'),
    items:[...m.querySelectorAll('[role=menuitem]')].filter(i=>!i.hidden).map(i=>i.querySelector('span')?.textContent??i.textContent),
    focus:document.activeElement?.dataset?.menuAction??document.activeElement?.id,fits:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,scroll:document.documentElement.scrollWidth<=innerWidth}})()`);
  async function openMenu(){await pointerClick('#manage-customer');await poll(async()=>(await menuState()).open);}
  async function menuAction(action){await openMenu();await pointerClick(`#customer-menu [data-menu-action="${action}"]`);}
  async function outsideClick(){
    const point=await evaluate("(()=>{const i=document.querySelector('.page-identity').getBoundingClientRect(),a=document.querySelector('.header-actions').getBoundingClientRect(),h=document.querySelector('header').getBoundingClientRect();return a.left-i.right>6?{x:(i.right+a.left)/2,y:(h.top+h.bottom)/2}:{x:h.left+2,y:h.bottom-2};})()");
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
  }
  const toast=()=>evaluate("document.querySelector('#toast').hidden?'':document.querySelector('#toast').textContent");
  const clearToast=()=>evaluate("document.querySelector('#toast').hidden=true");
  const draftTitle=async value=>{await pointerClick('[data-id="demo-1"] h3');await poll(()=>evaluate("!!document.querySelector('#node-form [name=\"title\"]')"));await fill('#node-form [name="title"]',value);await sleep(450);};
  const demoTitle=demo.graph.nodes.find(n=>n.id==='demo-1').title;
  for(const locale of ['zh','en'])for(const [width,height,mobile] of [[1440,900,false],[768,1024,true],[390,844,true]]){
    const label=`${locale} ${width}`,zh=locale==='zh';
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
    await evaluate(`import('/src/i18n.js').then(m=>m.setLocale('${locale}'))`);
    await reload(JSON.stringify(fixture));await sleep(250);
    assert.equal(await evaluate("document.querySelector('#rename-customer').textContent"),names.a,label);
    assert.equal(await evaluate("document.querySelector('#customer-logo-dialog')"),null,`${label}: no logo dialog remains`);
    assert.equal(await evaluate("document.querySelector('#manage-customer').getAttribute('aria-haspopup')"),'menu',`${label}: ⋯ announces a menu`);
    // Inline rename: Esc reverts, empty Enter keeps the editor, Enter saves and survives reload.
    await pointerClick('#rename-customer');await poll(()=>evaluate("document.activeElement?.id==='rename-customer-input'"));
    const input=await evaluate(`(()=>{const i=document.querySelector('#rename-customer-input'),h=document.querySelector('#page-title'),r=i.getBoundingClientRect(),a=document.querySelector('.header-actions').getBoundingClientRect(),m=document.querySelector('#manage-customer').getBoundingClientRect();
      return {inTitle:h.contains(i),label:i.getAttribute('aria-label'),max:i.maxLength,value:i.value,font:getComputedStyle(i).fontSize===getComputedStyle(h).fontSize,
        fits:r.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth&&(r.bottom<=a.top||r.top>=a.bottom||r.right<=a.left)&&(m.width===0||r.right<=m.left+.5||r.top>=m.bottom||r.bottom<=m.top)}})()`);
    assert.deepEqual(input,{inTitle:true,label:zh?'修改工作区名称':'Rename workspace',max:100,value:names.a,font:true,fits:true},`${label}: the name turns into an input in place`);
    await fill('#rename-customer-input','临时名');await key('Escape');
    await poll(()=>evaluate("!document.querySelector('#rename-customer-input')&&document.activeElement?.id==='rename-customer'"));
    assert.equal(await evaluate("document.querySelector('#rename-customer').textContent"),names.a,`${label}: Esc restores the name`);
    assert.equal((await customerOf('header-a')).name,names.a);
    await pointerClick('#rename-customer');await poll(()=>evaluate("document.activeElement?.id==='rename-customer-input'"));
    await fill('#rename-customer-input','  ');await key('Enter');await sleep(150);
    assert(await evaluate(`document.activeElement?.id==='rename-customer-input'&&document.querySelector('#rename-customer-input').validationMessage===${JSON.stringify(zh?'请输入工作区名称。':'Enter a workspace name.')}`),`${label}: an empty name stays in the editor with validation`);
    assert.equal((await customerOf('header-a')).name,names.a);
    const enterName=`${names.a}·${locale}${width}`;
    await fill('#rename-customer-input',enterName);await key('Enter');
    await poll(async()=>(await customerOf('header-a')).name===enterName);
    assert(await evaluate("!document.querySelector('#rename-customer-input')"));
    await reload();assert.equal(await evaluate("document.querySelector('#rename-customer').textContent"),enterName,`${label}: Enter rename survives reload`);
    // Blur saves; a node draft survives the rename.
    await draftTitle('   ');
    await pointerClick('#rename-customer');await poll(()=>evaluate("document.activeElement?.id==='rename-customer-input'"));
    const blurName=`${enterName}+`;
    await fill('#rename-customer-input',blurName);await evaluate("document.querySelector('#rename-customer-input').blur()");
    await poll(async()=>(await customerOf('header-a')).name===blurName);
    assert.equal(await evaluate("document.querySelector('#node-form [name=\"title\"]')?.value"),'   ',`${label}: renaming keeps the node draft`);
    // Draft guard for archive and delete.
    await clearToast();await menuAction('archive');
    await poll(async()=>(await toast())===(zh?'请先保存或取消当前工作区的编辑，再归档或删除。':'Save or cancel this workspace’s edits before archiving or deleting it.'));
    assert(!(await customerOf('header-a')).archived,`${label}: drafts block archiving`);
    await clearToast();await menuAction('delete');
    await poll(async()=>(await toast()).length>0);
    assert.deepEqual(await openDialogs(),[],`${label}: drafts block delete before any dialog`);
    await fill('#node-form [name="title"]',demoTitle);await sleep(450);
    // Blur with an empty name keeps the editor and explains why.
    const emptyMessage=zh?'请输入工作区名称。':'Enter a workspace name.';
    const renameState=()=>evaluate(`(()=>{const i=document.querySelector('#rename-customer-input');if(!i)return null;const h=document.querySelector('#page-title').getBoundingClientRect(),r=i.getBoundingClientRect(),l=document.querySelector('#customer-logo').getBoundingClientRect();
      return {value:i.value,invalid:i.getAttribute('aria-invalid'),inside:r.left>=h.left-.5&&r.right<=h.right+.5&&r.left>=l.right&&r.width>=30,titleWidth:h.width>=30}})()`);
    await pointerClick('#rename-customer');await poll(()=>evaluate("document.activeElement?.id==='rename-customer-input'"));
    await clearToast();await fill('#rename-customer-input','');await evaluate("document.querySelector('#rename-customer-input').blur()");
    await poll(async()=>(await toast())===emptyMessage);
    assert.deepEqual(await renameState(),{value:'',invalid:'true',inside:true,titleWidth:true},`${label}: blurring an empty name stays in edit mode`);
    assert.equal((await customerOf('header-a')).name,blurName,`${label}: an empty blur writes nothing`);
    // A failed blur save keeps the typed name in place with an error, inside the title container.
    const failName=`${names.a}${zh?'华东区域工作区服务与数字化联合项目组':' East China regional service and digital programme'}`;
    await evaluate(`(()=>{const s=Storage.prototype.setItem;window.__udonSetItem=s;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('Quota exceeded','QuotaExceededError');return s.call(this,k,v);};})()`);
    try {
      await evaluate("document.querySelector('#rename-customer-input').focus()");
      await fill('#rename-customer-input',failName);await clearToast();
      await evaluate("document.querySelector('#rename-customer-input').blur()");
      await poll(async()=>(await toast()).length>0);
      assert.notEqual(await toast(),emptyMessage);
      assert.deepEqual(await renameState(),{value:failName,invalid:'true',inside:true,titleWidth:true},`${label}: a failed blur save keeps the editor and typed name`);
      assert.equal(await evaluate("document.querySelector('#customer-story-tab').getAttribute('aria-selected')"),'true');assert.deepEqual(await storyBarsProblems(),[],`${label}: the Story canvas and node count stay clear of the failed-rename header`);
    } finally {await evaluate("Storage.prototype.setItem=window.__udonSetItem");}
    assert.equal((await customerOf('header-a')).name,blurName,`${label}: the failed name is not stored`);
    // A failed rename is still a draft: archive and delete stay blocked with no write and the editor intact.
    const draftMessage=zh?'请先保存或取消当前工作区的编辑，再归档或删除。':'Save or cancel this workspace’s edits before archiving or deleting it.';
    const storedBefore=await evaluate("localStorage.getItem('udon.workspace.v1')");
    await evaluate(`(()=>{const s=Storage.prototype.setItem;window.__udonSetItem=s;window.__udonWrites=0;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')window.__udonWrites++;return s.call(this,k,v);};})()`);
    try {
      for(const action of ['delete','archive']){
        await clearToast();await menuAction(action);
        await poll(async()=>(await toast())===draftMessage);
        assert.deepEqual(await openDialogs(),[],`${label}: a failed rename blocks ${action} before any dialog`);
        assert.deepEqual(await renameState(),{value:failName,invalid:'true',inside:true,titleWidth:true},`${label}: the failed rename survives a blocked ${action}`);
      }
      await sleep(200);
      assert.equal(await evaluate('window.__udonWrites'),0,`${label}: blocked archive and delete write nothing`);
      assert.equal(await evaluate("localStorage.getItem('udon.workspace.v1')"),storedBefore);
      assert(!(await customerOf('header-a')).archived,`${label}: a failed rename blocks archiving`);
    } finally {await evaluate("Storage.prototype.setItem=window.__udonSetItem");}
    await evaluate("document.querySelector('#rename-customer-input').focus()");await evaluate("document.querySelector('#rename-customer-input').blur()");
    await poll(async()=>(await customerOf('header-a')).name===failName);
    assert(await evaluate("!document.querySelector('#rename-customer-input')"),`${label}: retrying after the failure saves`);
    await menuAction('delete');await poll(()=>evaluate("document.querySelector('#customer-delete-dialog').open"));
    assert.deepEqual(await openDialogs(),['customer-delete-dialog'],`${label}: delete works again after the retry saves`);
    await evaluate("document.querySelector('#customer-delete-dialog').close()");await sleep(100);
    // Long names keep a visible, ellipsised title and the ⋯ button clears a crowded save chip.
    await evaluate("(()=>{const a=document.querySelector('.header-actions'),f=document.createElement('span');f.id='crowd-actions';f.style.cssText='display:inline-block;width:240px;height:28px;flex:none';a.append(f);document.querySelector('#save-state').hidden=false;})()");
    const crowded=await evaluate(`(()=>{const b=document.querySelector('#rename-customer'),h=document.querySelector('#page-title').getBoundingClientRect(),m=document.querySelector('#manage-customer').getBoundingClientRect(),s=document.querySelector('#save-state').getBoundingClientRect(),l=document.querySelector('#customer-logo').getBoundingClientRect();
      const apart=(a,c)=>a.right<=c.left+.5||c.right<=a.left+.5||a.bottom<=c.top+.5||c.bottom<=a.top+.5;
      return {title:h.width>=30&&b.getBoundingClientRect().width>=30&&h.left>=l.right,ellipsis:getComputedStyle(b).textOverflow==='ellipsis'&&(innerWidth>760||b.scrollWidth>b.clientWidth),apart:apart(m,s),scroll:document.documentElement.scrollWidth<=innerWidth}})()`);
    assert.deepEqual(crowded,{title:true,ellipsis:true,apart:true,scroll:true},`${label}: crowded header keeps the title and separates ⋯ from the save chip`);
    await pointerClick('#rename-customer');await poll(()=>evaluate("document.activeElement?.id==='rename-customer-input'"));
    assert.deepEqual(await renameState(),{value:failName,invalid:null,inside:true,titleWidth:true},`${label}: the long-name editor stays inside the title`);
    await key('Escape');await poll(()=>evaluate("!document.querySelector('#rename-customer-input')"));
    await evaluate("document.querySelector('#crowd-actions').remove();document.querySelector('#save-state').hidden=true");
    // Rail switch while editing saves to the original customer only.
    await pointerClick('#rename-customer');await poll(()=>evaluate("document.activeElement?.id==='rename-customer-input'"));
    const switchName=`${names.a}→`;
    await fill('#rename-customer-input',switchName);
    if(await evaluate(`!!document.querySelector(${JSON.stringify(railCustomer('header-b'))})?.getClientRects().length`))await pointerClick(railCustomer('header-b'));
    else await click(railCustomer('header-b'));
    await poll(async()=>(await workspaceStored()).activeCustomerId==='header-b');
    await poll(async()=>(await customerOf('header-a')).name===switchName);
    assert.equal((await customerOf('header-b')).name,names.b,`${label}: the pending name never reaches the next customer`);
    assert.equal(await evaluate("document.querySelector('#rename-customer').textContent"),names.b);
    await click(railCustomer('header-a'));await poll(async()=>(await workspaceStored()).activeCustomerId==='header-a');await sleep(150);
    // Menu: order, keyboard, outside click and viewport fit.
    await openMenu();
    let menu=await menuState();
    assert.deepEqual(menu.items,zh?['侧栏简称…','移除 LOGO','归档工作区','删除工作区…']:['Sidebar shortcut…','Remove logo','Archive workspace','Delete workspace…'],`${label}: menu items`);
    assert.deepEqual({expanded:menu.expanded,focus:menu.focus,fits:menu.fits,scroll:menu.scroll},{expanded:'true',focus:'shortcut',fits:true,scroll:true},`${label}: menu opens inside the viewport`);
    assert.equal(await evaluate("document.querySelector('#customer-menu').getAttribute('role')+document.querySelector('[data-menu-action=delete]').className"),'menutext-danger');
    assert(await evaluate("document.querySelector('[data-menu-action=archive] small').hidden"),'local customers show no sharing notice');
    await key('ArrowDown');assert.equal((await menuState()).focus,'remove-logo');
    await key('End');assert.equal((await menuState()).focus,'delete');
    await key('ArrowDown');assert.equal((await menuState()).focus,'shortcut','ArrowDown wraps');
    await key('ArrowUp');assert.equal((await menuState()).focus,'delete','ArrowUp wraps');
    await key('Home');assert.equal((await menuState()).focus,'shortcut');
    await key('Escape');menu=await menuState();
    assert.deepEqual([menu.open,menu.expanded,menu.focus],[false,'false','manage-customer'],`${label}: Esc closes and returns focus`);
    await openMenu();await outsideClick();await poll(async()=>!(await menuState()).open);
    // Shortcut dialog only edits the shortcut.
    await menuAction('shortcut');await poll(()=>evaluate("document.querySelector('#customer-shortcut-dialog').open"));
    assert.equal(await evaluate("document.querySelectorAll('#customer-shortcut-dialog input').length"),1,`${label}: the shortcut dialog has one field`);
    assert.deepEqual(await evaluate("({hint:document.querySelector('#customer-shortcut-hint').textContent,placeholder:document.querySelector('#customer-shortcut').placeholder,value:document.querySelector('#customer-shortcut').value,error:document.querySelector('#customer-shortcut-error').hidden})"),
      {hint:zh?'两个字符；留空用名称前两字':'Two characters; leave blank to use the first two of the name',placeholder:'星河',value:'XH',error:true},`${label}: the shortcut hint explains the two-character rule`);
    const shortcutError=()=>evaluate("(()=>{const e=document.querySelector('#customer-shortcut-error'),r=e.getBoundingClientRect();return {open:document.querySelector('#customer-shortcut-dialog').open,visible:!e.hidden&&r.width>0&&r.height>0,text:e.textContent,invalid:document.querySelector('#customer-shortcut').getAttribute('aria-invalid'),focus:document.activeElement?.id}})()");
    for(const [value,text] of [['a',zh?'侧栏简称需恰好两个字符，当前为 1 个。':'The sidebar shortcut must be exactly two characters (you entered 1).'],
      ['abc',zh?'侧栏简称需恰好两个字符，当前为 3 个。':'The sidebar shortcut must be exactly two characters (you entered 3).'],
      ['a ',zh?'侧栏简称需为两个不含空格的字符。':'The sidebar shortcut must be two characters with no spaces.'],
      ['a b',zh?'侧栏简称需为两个不含空格的字符。':'The sidebar shortcut must be two characters with no spaces.'],
      ['abcdefghijklmnopqrstuvwxyz012345',zh?'侧栏简称需恰好两个字符，当前为 32 个。':'The sidebar shortcut must be exactly two characters (you entered 32).'],
      ['a\u200e',zh?'侧栏简称需为两个不含空格的字符。':'The sidebar shortcut must be two characters with no spaces.']]){
      await fill('#customer-shortcut',value);await pointerClick('#save-customer-shortcut');await sleep(100);
      assert.deepEqual(await shortcutError(),{open:true,visible:true,text,invalid:'true',focus:'customer-shortcut'},`${label}: shortcut ${JSON.stringify(value)} is rejected clearly`);
      assert.equal((await customerOf('header-a')).shortcut,'XH');
    }
    await fill('#customer-shortcut','ab');
    assert.equal(await evaluate("document.querySelector('#customer-shortcut-error').hidden"),true,`${label}: typing clears the shortcut error`);
    await fill('#customer-shortcut','');await pointerClick('#save-customer-shortcut');
    await poll(async()=>!(await customerOf('header-a')).shortcut&&!await evaluate("document.querySelector('#customer-shortcut-dialog').open"));
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(railCustomer('header-a'))}+' .customer-icon-shortcut').textContent`),'星河',`${label}: a blank shortcut uses the name's first two characters`);
    await menuAction('shortcut');await poll(()=>evaluate("document.querySelector('#customer-shortcut-dialog').open"));
    await fill('#customer-shortcut','ab');await pointerClick('#save-customer-shortcut');
    await poll(async()=>(await customerOf('header-a')).shortcut==='ab');
    // Remove logo deletes the property.
    await clearToast();await menuAction('remove-logo');
    await poll(async()=>!('logo' in await customerOf('header-a')));
    assert.equal(await toast(),zh?'已移除 LOGO。':'Logo removed.');
    assert(await evaluate("document.querySelector('#customer-logo img').hidden"));
    await reload();assert(!('logo' in await customerOf('header-a')),`${label}: logo stays removed after reload`);
    await openMenu();
    assert.deepEqual((await menuState()).items.length,3,`${label}: remove logo hides without a logo`);
    await key('Escape');
    // Header delete: one dialog, disabled until the exact name.
    await click(railCustomer('header-b'));await poll(async()=>(await workspaceStored()).activeCustomerId==='header-b');await sleep(150);
    await menuAction('delete');await poll(()=>evaluate("document.querySelector('#customer-delete-dialog').open"));
    assert.deepEqual(await openDialogs(),['customer-delete-dialog'],`${label}: header delete shows one dialog`);
    const warning=zh?`将永久删除「${names.b}」及其全部内容，其他工作区不会受影响。建议先导出备份。`:`Permanently deletes “${names.b}” and all its contents. Other workspaces are not affected. Export a backup first if needed.`;
    assert.deepEqual(await evaluate("({warning:document.querySelector('#customer-delete-warning').textContent,label:document.querySelector('#customer-delete-instructions').textContent,button:document.querySelector('#confirm-customer-delete').textContent,disabled:document.querySelector('#confirm-customer-delete').disabled,focus:document.activeElement.id})"),
      {warning,label:zh?'输入完整工作区名称确认':'Type the full workspace name to confirm',button:zh?'永久删除':'Delete permanently',disabled:true,focus:'customer-delete-name'});
    await fill('#customer-delete-name',names.b.slice(0,2));
    assert(await evaluate("document.querySelector('#confirm-customer-delete').disabled"),`${label}: a partial name cannot delete`);
    await fill('#customer-delete-name',names.b);
    assert(!await evaluate("document.querySelector('#confirm-customer-delete').disabled"));
    await pointerClick('#confirm-customer-delete');
    await poll(async()=>!(await workspaceStored()).customers.some(c=>c.id==='header-b'));
    assert.deepEqual(await openDialogs(),[]);
    // Archive in one step back to HOME, then delete from the HOME archive with the same dialog.
    await click(railCustomer('header-c'));await poll(async()=>(await workspaceStored()).activeCustomerId==='header-c');await sleep(150);
    await clearToast();await menuAction('archive');
    await poll(async()=>(await customerOf('header-c'))?.archived===true);
    await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
    assert.equal((await workspaceStored()).view,'home',`${label}: archiving lands on HOME`);
    assert.deepEqual(await openDialogs(),[],`${label}: archive needs no confirmation`);
    assert.equal(await toast(),zh?`已归档「${names.c}」。`:`Archived “${names.c}”.`);
    await pointerClick('#customer-archive');await poll(()=>evaluate("document.querySelector('#customer-manager').open"));
    await pointerClick('[data-customer-action="delete"][data-target-customer="header-c"]');
    await poll(()=>evaluate("document.querySelector('#customer-delete-dialog').open"));
    assert(!await evaluate("document.querySelector('#confirm-dialog').open"),`${label}: HOME archive delete skips the extra confirmation`);
    assert(await evaluate("document.querySelector('#confirm-customer-delete').disabled"));
    await fill('#customer-delete-name',names.c);await pointerClick('#confirm-customer-delete');
    await poll(async()=>!(await workspaceStored()).customers.some(c=>c.id==='header-c'));
    assert(!await evaluate("document.querySelector('#confirm-dialog').open"));
    await evaluate("document.querySelector('#customer-manager').open&&document.querySelector('#close-customer-manager').click()");
  }
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('zh'))");
  await reload(JSON.stringify(original));
}
async function checkCustomerLogo(){
  console.log('Customer logos: square local upload, isolation, races, and backup round-trip');
  const original=await workspaceStored(),fixture=structuredClone(original),first=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  first.name='东岸数字化与工作区服务联合团队';
  const secondId='logo-second-customer';
  fixture.customers.push({id:secondId,name:first.name,shortcut:'DE',graph:{version:1,nodes:[],edges:[]},knowMeCards:[],viewport:{x:30,y:30,zoom:1},viewInitialized:true});
  fixture.view='customer';delete first.logo;
  const directory=resolve(profile,'customer-logo-inputs');await mkdir(directory,{recursive:true});
  const sources=await evaluate(`(()=>{
    const make=(width,height,type,palette)=>{
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d');
      palette.forEach((value,i)=>{if(value){ctx.fillStyle=value;ctx.fillRect(i%2*width/2,Math.floor(i/2)*height/2,width/2,height/2);}});
      return canvas.toDataURL(type,.96);
    };
    return {
      png:make(240,240,'image/png',['#EE2411','#26A247','#1155D0',null]),
      jpeg:make(256,256,'image/jpeg',['#611699','#DC6826','#28AD92','#BF173F']),
      webp:make(300,300,'image/webp',['#314F96','#EDC610','#000000',null]),
      rectangle:make(112,60,'image/png',['#DC6826',null,null,'#BF173F'])
    };
  })()`);
  const files={};
  for(const [name,url] of Object.entries(sources)){
    const type=name==='rectangle'?'png':name;
    assert(url.startsWith(`data:image/${type};base64,`),`fixture really uses ${type} encoding`);
    files[name]=resolve(directory,`${name}.${type}`);
    await writeFile(files[name],Buffer.from(url.split(',')[1],'base64'));
  }
  files.invalid=resolve(directory,'wrong-format.png');
  await writeFile(files.invalid,'<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  await reload(JSON.stringify(fixture));await sleep(250);
  await send('DOM.enable');await mkdir('artifacts',{recursive:true});
  const slot='#customer-logo';
  async function choose(file){
    await evaluate("document.querySelector('#toast').textContent=''");
    const {root}=await send('DOM.getDocument',{depth:0});
    const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'#customer-logo-file'});
    await send('DOM.setFileInputFiles',{nodeId,files:[file]});
  }
  const idle=()=>poll(()=>evaluate(`!document.querySelector('${slot}').hasAttribute('aria-busy')`));
  const toast=()=>evaluate("document.querySelector('#toast').textContent");
  const saved=async id=>(await workspaceStored()).customers.find(c=>c.id===id).logo??null;
  const slotSource=()=>evaluate(`document.querySelector('${slot} img').getAttribute('src')`);
  async function selectCustomer(id){
    await pointerClick(`#customer-nav [data-customer="${id}"]`);
    await poll(async()=>{const workspace=await workspaceStored();return workspace.view==='customer'&&workspace.activeCustomerId===id;});
  }
  const layout=()=>evaluate(`(()=>{
    const logo=document.querySelector('${slot}'),r=logo.getBoundingClientRect(),title=document.querySelector('#page-title'),n=title.getBoundingClientRect(),a=document.querySelector('.header-actions').getBoundingClientRect();
    const img=logo.querySelector('img'),b=img.getBoundingClientRect(),contains=img.hidden||b.width===b.height&&b.left>r.left&&b.top>r.top&&b.right<r.right&&b.bottom<r.bottom;
    return {size:r.width,font:parseFloat(getComputedStyle(title).fontSize),fits:contains&&r.width===r.height&&r.right<=n.left&&n.right<=a.left&&a.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth};
  })()`);
  async function checkRailLogos(expected){
    for(const [id,logo] of expected){
      await pointerClick('#home-button');await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
      assert(await evaluate(`document.querySelector('${slot}').hidden&&!document.querySelector('#customer-nav img')`));
      await openRailDrawer();
      const {root}=await send('DOM.getDocument',{depth:0});
      const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:railCustomer(id)});
      const {nodes:[entry]}=await send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
      assert.equal(entry.role.value,'button');
      assert(entry.name.value.endsWith(first.name),'the accessible rail button retains the entire customer name');
      await selectCustomer(id);
      assert.equal(await slotSource(),logo,'the same-name customer opens with only its own saved logo');
      if(logo)assert(await evaluate(`(async()=>{
        const img=document.querySelector('${slot} img');await img.decode();
        return !img.hidden&&img.alt===''&&img.naturalWidth===img.naturalHeight;
      })()`));
      else assert(await evaluate(`document.querySelector('${slot} img').hidden&&!document.querySelector('${slot} span').hidden`));
      assert((await layout()).fits,'the customer logo fits its header at this viewport');
    }
  }
  assert.deepEqual(await layout(),{size:44,font:21,fits:true});
  assert(await evaluate(`!document.querySelector('${slot} span').hidden&&!document.querySelector('${slot}').hidden`));
  assert.equal(await evaluate("document.querySelector('#customer-logo-dialog')"),null,'there is no separate logo dialog');
  await evaluate(`document.querySelector('${slot}').focus()`);
  const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
  fileChooser=null;await send('Page.setInterceptFileChooserDialog',{enabled:true});
  try{
    await send('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r',unmodifiedText:'\r'});await send('Input.dispatchKeyEvent',{type:'keyUp',...enter});
    const {backendNodeId}=await poll(()=>fileChooser);
    const {node:{attributes}}=await send('DOM.describeNode',{backendNodeId});
    assert.equal(attributes[attributes.indexOf('id')+1],'customer-logo-file','the logo slot opens the system image picker directly from the keyboard');
    assert(!await evaluate("[...document.querySelectorAll('dialog')].some(d=>d.open)"),'choosing a logo opens no dialog');
    await evaluate("document.querySelector('#toast').textContent=''");
    await send('DOM.setFileInputFiles',{backendNodeId,files:[files.png]});
  }finally{await send('Page.setInterceptFileChooserDialog',{enabled:false});}
  await poll(async()=>(await saved(first.id))!==null);await idle();
  const firstLogo=await saved(first.id);
  assert(firstLogo?.startsWith('data:image/png;base64,')&&firstLogo.length<=24*1024);
  assert.equal(await toast(),'Logo 已保存在本机。');
  assert.equal(await slotSource(),firstLogo);
  const pixels=await evaluate(`(async()=>{
    const img=document.querySelector('${slot} img');await img.decode();
    const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
    const side=img.naturalWidth;return {size:[side,img.naturalHeight],colors:[[4,4],[side-5,4],[4,side-5],[side-5,side-5]].map(([x,y])=>[...ctx.getImageData(x,y,1,1).data])};
  })()`);
  assert.deepEqual(pixels,{size:[96,96],colors:[[238,36,17,255],[38,162,71,255],[17,85,208,255],[0,0,0,0]]},'the logo fits all four corners without cropping or dropping transparency');
  assert.deepEqual(await layout(),{size:44,font:21,fits:true},'the saved logo is contained inside the square slot');
  await checkRailLogos([[first.id,firstLogo],[secondId,null]]);
  await selectCustomer(first.id);
  for(const [file,message] of [[files.rectangle,'方形'],[files.invalid,'PNG']]){
    await choose(file);await poll(async()=>(await toast()).includes(message));await idle();
    assert(await evaluate("document.querySelector('#toast').classList.contains('error')"),'logo failures are reported as error toasts');
    assert.equal(await saved(first.id),firstLogo);
    assert.equal(await slotSource(),firstLogo,'a rejected image keeps the previous logo');
  }
  await evaluate(`window.logoNativeDecode=window.createImageBitmap;window.logoDecodeComplete=false;
    window.createImageBitmap=(...args)=>new Promise(resolve=>{window.resumeLogo=resolve;}).then(async()=>{
      const bitmap=await window.logoNativeDecode(...args);window.logoDecodeComplete=true;return bitmap;
    });`);
  await choose(files.webp);await poll(()=>evaluate("typeof window.resumeLogo==='function'"));
  assert.equal(await evaluate(`document.querySelector('${slot}').getAttribute('aria-busy')`),'true','the logo button reports busy while processing');
  fileChooser=null;await send('Page.setInterceptFileChooserDialog',{enabled:true});
  try{await pointerClick(slot);await sleep(300);assert.equal(fileChooser,null,'a busy logo cannot open another picker');}
  finally{await send('Page.setInterceptFileChooserDialog',{enabled:false});}
  await selectCustomer(secondId);
  assert.equal(await evaluate(`document.querySelector('${slot}').hasAttribute('aria-busy')`),false);
  await evaluate("window.createImageBitmap=window.logoNativeDecode;window.resumeLogo()");
  await poll(()=>evaluate('window.logoDecodeComplete'));await sleep(200);
  assert.equal(await saved(first.id),firstLogo);assert.equal(await saved(secondId),null,'a late decode is discarded instead of reaching the next customer');
  assert.equal(await slotSource(),null);
  await choose(files.jpeg);await poll(async()=>(await saved(secondId))!==null);await idle();
  const secondLogo=await saved(secondId);
  assert(secondLogo&&secondLogo!==firstLogo);
  assert.equal(await slotSource(),secondLogo);
  await selectCustomer(first.id);assert.equal(await slotSource(),firstLogo);
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('en')})()");
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert.deepEqual(await layout(),{size:36,font:17,fits:true});
  assert.equal(await evaluate(`document.querySelector('${slot}').getAttribute('aria-label')`),'Set workspace logo');
  await writeFile(resolve('artifacts','customer-logo-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await checkRailLogos([[secondId,secondLogo],[first.id,firstLogo]]);
  await pointerClick('#rename-customer');await poll(()=>evaluate("!!document.querySelector('#rename-customer-input')"));
  const renamed='东岸工作区服务';
  await fill('#rename-customer-input',renamed);await key('Enter');
  await poll(()=>evaluate(`document.querySelector('#rename-customer').textContent===${JSON.stringify(renamed)}`));
  assert.equal(await slotSource(),firstLogo,'renaming never changes the logo');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  const downloads=resolve(profile,'customer-logo-backup');await mkdir(downloads,{recursive:true});
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await exportFromHome();
  const backupPath=resolve(downloads,`Story-all-data-backup-${new Date().toISOString().slice(0,10)}.json`);
  const backup=await poll(async()=>{try{return await readFile(backupPath,'utf8');}catch(error){if(error.code==='ENOENT')return null;throw error;}});
  assert.deepEqual(JSON.parse(backup).customers.filter(c=>[first.id,secondId].includes(c.id)).map(c=>c.logo),[firstLogo,secondLogo]);
  const before=await workspaceStored();
  await evaluate("window.logoSetItem=Storage.prototype.setItem;window.logoWrites=0;window.logoReject=true;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1'){window.logoWrites++;if(window.logoReject)throw new DOMException('logo quota','QuotaExceededError');}return window.logoSetItem.call(this,k,v)}");
  let replacement;
  try{
    await choose(files.webp);await poll(async()=>(await toast()).includes('Could not save the logo'));await idle();
    assert.deepEqual(await workspaceStored(),before);
    assert.equal(await slotSource(),firstLogo,'a failed save keeps the previous logo');
    assert(!await evaluate("[...document.querySelectorAll('dialog')].some(d=>d.open)"));
    await evaluate("window.logoReject=false;window.logoWrites=0");
    await choose(files.webp);await poll(()=>evaluate('window.logoWrites===1'));await idle();
    assert.equal(await evaluate('window.logoWrites'),1,'replacement takes one atomic workspace write');
    replacement=await saved(first.id);
    assert(replacement!==firstLogo&&replacement!==secondLogo);
  }finally{await evaluate("Storage.prototype.setItem=window.logoSetItem;delete window.logoSetItem;delete window.logoReject;delete window.logoWrites");}
  await reload();await poll(()=>evaluate(`document.querySelector('${slot} img').naturalWidth>0`));
  assert.equal(await slotSource(),replacement);assert.equal(await saved(secondId),secondLogo);
  const invalid=JSON.parse(backup);invalid.customers.find(c=>c.id===first.id).logo='data:image/svg+xml;base64,PHN2Zy8+';
  const preImport=await workspaceStored();await importFile(JSON.stringify(invalid));
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('Import failed')"));
  assert.deepEqual(await workspaceStored(),preImport,'an invalid logo cannot partially replace customer data');
  await importFile(backup);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await pointerClick('#confirm-yes');
  await poll(async()=>(await saved(first.id))===firstLogo);
  await selectCustomer(first.id);
  assert.equal(await saved(secondId),secondLogo);assert.equal(await slotSource(),firstLogo);
  await writeFile(resolve('artifacts','customer-logo-desktop.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('zh')})()");
  await reload(JSON.stringify(original));
}
async function checkBilingualUI(){
  console.log('Bilingual: HOME and language persistence');
  const inspectorFits=()=>evaluate("(()=>{const p=document.querySelector('#inspector').getBoundingClientRect();return [...document.querySelectorAll('#inspector input,#inspector select,#inspector textarea,#inspector button')].every(e=>{const r=e.getBoundingClientRect();return !r.width||r.left>=p.left-.5&&r.right<=p.right+.5})})()");
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(item=>item.id===fixture.activeCustomerId);
  fixture.view='home';
  const project=customer.graph.nodes.find(node=>node.id==='demo-1');
  for(const node of customer.graph.nodes)node.isProject=['demo-1','demo-2'].includes(node.id);
  Object.assign(project,{title:'标题',subtitle:'项目专注\n<script>用户内容</script>',type:'person'});
  Object.assign(customer.graph.nodes.find(node=>node.id==='demo-2'),{status:'已完成',workPackages:[
    {id:'home-lane',name:'已完成事项的泳道',date:'',detail:''},
    {id:'home-card',name:'不单独计数的工作卡',date:'',detail:'',parentId:'home-lane'}
  ]});
  const note={id:'home-note',title:'背景知识',content:'',color:'#0078D4',x:0,y:0,width:224,height:120};
  customer.knowMeCards=[note,{...note,id:'home-note-2',x:232}];
  const extra={viewport:{x:30,y:30,zoom:1},viewInitialized:true};
  fixture.customers=[customer,
    {...extra,id:'home-single',name:'北屿工作区',graph:{version:1,nodes:[{...project,id:'home-single-track',workPackages:[]}],edges:[]},knowMeCards:[note]},
    {...extra,id:'home-empty',name:'新桥工作区',graph:{version:1,nodes:[],edges:[]},knowMeCards:[]}];
  const counts=()=>evaluate(`['customers','tracks','notes','pages'].map(key=>document.querySelector('[data-home-count='+key+']').textContent)`);
  const railNames=()=>evaluate("Array.from(document.querySelectorAll('#customer-nav [data-customer]'),button=>button.getAttribute('aria-label'))");
  const englishNames=fixture.customers.map(({name})=>`Open workspace ${name}`);
  const englishCounts=['3','3','3 Notes','WIKI pages: 0'];
  const homeLayout=()=>evaluate(`(()=>{
    const tabs=document.querySelector('.main-tabs'),overview=document.querySelector('.home-overview'),header=document.querySelector('main > header'),archive=document.querySelector('#customer-archive');
    const left=selector=>document.querySelector(selector).getBoundingClientRect().left;
    const gap=overview.getBoundingClientRect().top-header.getBoundingClientRect().bottom;
    return tabs.hidden&&tabs.getClientRects().length===0&&[...tabs.querySelectorAll('button')].every(tab=>tab.tabIndex===-1)
      &&gap>=0&&gap<=30&&['.home-overview h2','.home-overview p','#home-workspace-summary'].every(selector=>Math.abs(left(selector)-left('.page-identity'))<1)
      &&Math.abs(archive.getBoundingClientRect().right-overview.getBoundingClientRect().right)<1&&document.documentElement.scrollWidth<=innerWidth;
  })()`);
  await reload(JSON.stringify(fixture));await sleep(300);
  assert.equal(await evaluate("document.querySelector('#home-overview-title').textContent"),'工作区总览');
  assert.match(await evaluate("document.querySelector('.home-overview p').textContent"),/未归档的工作区/);
  assert.equal(await evaluate("document.querySelector('#customer-archive').textContent"),'工作区归档');
  assert.deepEqual(await counts(),['3','3','3 张信息卡','0 个 WIKI 页面']);
  assert.deepEqual(await railNames(),fixture.customers.map(({name})=>`打开工作区 ${name}`));
  assert(await homeLayout(),'the Chinese HOME overview aligns without a reserved tab row');
  await evaluate("(async()=>{window.localeApi=await import('/src/i18n.js');window.localeOriginalSetItem=Storage.prototype.setItem;window.localeWrites=[];Storage.prototype.setItem=function(k,v){window.localeWrites.push(k);return window.localeOriginalSetItem.call(this,k,v)}})()");
  const homeBefore=await workspaceStored();
  await pointerClick('#language-toggle');await sleep(300);
  assert.equal(await evaluate("document.documentElement.lang"),'en');
  assert.deepEqual(await workspaceStored(),homeBefore,'language switching writes no customer data');
  assert.deepEqual(await evaluate("window.localeWrites"),['udon.language.v1']);
  assert.equal(await evaluate("document.querySelector('#language-toggle').getAttribute('aria-pressed')"),'true');
  assert.equal(await evaluate("document.querySelector('#workspace-title').textContent"),'Story');
  assert.equal(await evaluate("document.querySelector('#home-overview-title').textContent"),'Workspace overview');
  assert.match(await evaluate("document.querySelector('.home-overview p').textContent"),/active workspaces/);
  assert.equal(await evaluate("document.querySelector('.page-identity .eyebrow')"),null);
  assert(await evaluate(`(()=>{const home=document.querySelector('#home-button');
    return home.textContent.trim()===''&&home.getAttribute('aria-label')==='HOME overview'&&home.getAttribute('aria-current')==='page'&&
      home.querySelector('svg[aria-hidden=true] path')&&getComputedStyle(home,'::before').width==='3px';
  })()`),'the four-square HOME entry retains a spoken label and visible current-page marker');
  assert.equal(await evaluate("document.querySelector('#customer-archive').textContent"),'Workspace archive');
  assert.deepEqual(await counts(),englishCounts,'the translated totals include completed Tracks and count notes across customers');
  assert.deepEqual(await railNames(),englishNames,'the interface translation does not change customer names');
  assert(await homeLayout(),'English desktop HOME has no visible tab row');
  await evaluate("document.querySelectorAll('.main-tabs button').forEach(button=>button.click())");
  assert.deepEqual(await workspaceStored(),homeBefore,'hidden customer controls cannot enter a customer or activate a view from HOME');
  await evaluate("document.querySelector('#toast').hidden=true");
  await writeFile(resolve('artifacts','home-en.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert(await homeLayout(),'390px HOME keeps the same left alignment, no tab gap and unobstructed counts');
  await writeFile(resolve('artifacts','home-en-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  await reload();assert.equal(await evaluate("document.documentElement.lang"),'en','language survives reload');
  assert.deepEqual(await counts(),englishCounts);
  assert.deepEqual(await railNames(),englishNames,'real names and derived counts survive reload');
  await evaluate("document.querySelector('#import').focus()");await key('Tab');
  assert.equal(await evaluate('document.activeElement.id'),'restore-backup','full restore is a separate keyboard action');
  await key('Tab');
  assert.equal(await evaluate('document.activeElement.id'),'customer-archive','Tab reaches the HOME archive instead of the hidden customer tabs');
  const beforeAdd=await workspaceStored();
  await pointerClick('#add-customer');await poll(()=>evaluate("document.querySelector('#customer-dialog').open"));
  await pointerClick('#customer-cancel');
  assert.deepEqual(await workspaceStored(),beforeAdd,'cancelling Add from the rail keeps the workspace intact');
  await evaluate("document.querySelector('#home-button').focus()");await key('Tab');
  assert.equal(await evaluate('document.activeElement.dataset.customer'),customer.id);
  const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
  await send('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r',unmodifiedText:'\r'});
  await send('Input.dispatchKeyEvent',{type:'keyUp',...enter});
  await poll(()=>evaluate("document.body.classList.contains('customer-mode')&&!document.querySelector('.main-tabs').hidden"));
  await pointerClick('#know-me-tab');await poll(()=>evaluate("!document.querySelector('#know-me-host').hidden"));
  await pointerClick('#know-me-host [data-know-me-action="add"]');
  await pointerClick('#home-button');await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
  assert.deepEqual(await counts(),['3','3','4 Notes','WIKI pages: 0'],'a new note updates the HOME note count');
  assert.deepEqual((await workspaceStored()).customers.map(c=>c.knowMeCards.length),[3,1,0],'only the selected customer receives the new note');
  console.log('Bilingual: customer canvas and IME');
  await pointerClick(railCustomer(customer.id));await sleep(300);
  assert.equal(await evaluate("document.documentElement.lang"),'en','language survives customer navigation');
  await pointerClick('[data-id="demo-1"] h3');await sleep(300);await noOverlap();
  await writeFile(resolve('artifacts','node-en.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert(await inspectorFits(),'English node controls stay within the narrow inspector');
  await writeFile(resolve('artifacts','node-en-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate("document.querySelector('[data-id=\"demo-1\"] h3').textContent"),'标题');
  assert.equal(await evaluate("document.querySelector('[data-id=\"demo-1\"] .node-secondary').textContent"),'项目专注\n<script>用户内容</script>');
  assert(await evaluate("!document.querySelector('[data-id=\"demo-1\"] script')"),'user content is not interpreted as HTML');
  assert.equal(await evaluate("document.querySelector('#node-form [name=\"status\"],#project-timeline')"),null);
  await evaluate("(async()=>{window.localeApi=await import('/src/i18n.js');window.localeOriginalSetItem=Storage.prototype.setItem;window.localeWrites=[];Storage.prototype.setItem=function(k,v){window.localeWrites.push(k);return window.localeOriginalSetItem.call(this,k,v)};window.localeForm=document.querySelector('#node-form');window.localeTitle=window.localeForm.elements.title;window.localeTitle.focus();window.localeTitle.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))})()");
  await fill('#node-form [name="title"]','未提交选字保留');
  await evaluate("window.localeTitle.setSelectionRange(2,4)");
  const editingBefore=await workspaceStored();
  await evaluate("window.localeApi.setLocale('zh')");await sleep(500);
  assert(await evaluate("window.localeForm===document.querySelector('#node-form')&&window.localeTitle===document.activeElement&&window.localeTitle.value==='未提交选字保留'&&window.localeTitle.selectionStart===2&&window.localeTitle.selectionEnd===4"),'language change preserves the active IME editor, input, selection and draft');
  await evaluate("window.localeApi.setLocale('en')");await sleep(500);
  assert.deepEqual(await workspaceStored(),editingBefore);
  assert(await evaluate("window.localeWrites.every(key=>key==='udon.language.v1')"),'IME language changes do not persist a graph');
  await fill('#node-form [name="title"]','标题');
  await evaluate("window.localeTitle.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))");await sleep(450);
  await fill('#node-form [name="title"]','   ');await sleep(450);
  console.log('Bilingual: mixed batch and confirmation');
  assert(await evaluate("document.querySelector('#toast').classList.contains('error')&&!/[\\u4e00-\\u9fff]/.test(document.querySelector('#toast').textContent)"),'invalid-title feedback is English');
  await pointerClick('[data-id="demo-2"] h3',1,2);
  assert.equal(await evaluate("document.querySelectorAll('#nodes .selected').length"),2);
  await evaluate("window.localeBatch=document.querySelector('#batch-form');window.localeApi.setLocale('zh');window.localeApi.setLocale('en')");
  assert(await evaluate("window.localeBatch===document.querySelector('#batch-form')&&document.querySelector('[data-type-mixed]').textContent==='Mixed'"),'batch mixed controls translate in place');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert(await inspectorFits(),'English batch and relation controls stay within the narrow inspector');
  await writeFile(resolve('artifacts','batch-en-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  assert.equal(await evaluate("document.querySelector('#batch-edge-form [name=\"type\"]').value"),'relates');
  await click('#delete-node');
  assert(await evaluate("!document.querySelector('#confirm-dialog').open&&document.querySelector('#toast').textContent.includes('retains a Track')"));
  await pointerClick('[data-id="demo-7"] h3');await pointerClick('[data-id="demo-8"] h3',1,2);
  await click('#delete-node');await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));
  assert(await evaluate("!/[\\u4e00-\\u9fff]/.test(document.querySelector('#confirm-title').textContent+document.querySelector('#confirm-body').textContent)"));
  await evaluate("window.localeApi.setLocale('zh')");
  assert(await evaluate("document.querySelector('#confirm-title').textContent.includes('2 个节点')"),'open confirmation translates its dynamic count');
  await click('#confirm-no');
  console.log('Bilingual: quota rollback and restoration');
  assert.deepEqual(await workspaceStored(),editingBefore,'language, invalid drafts and cancellation never alter graph enums or user contents');
  await evaluate("window.localeApi.setLocale('en');window.localeQuotaOriginalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.language.v1')throw new DOMException('language quota','QuotaExceededError');return window.localeQuotaOriginalSetItem.call(this,k,v)}");
  await evaluate("window.languageQuota=false;try{window.localeApi.setLocale('zh')}catch(e){window.languageQuota=true}");
  assert(await evaluate("window.languageQuota&&window.localeApi.getLocale()==='en'&&document.documentElement.lang==='en'"),'failed language persistence keeps the current language');
  await evaluate("Storage.prototype.setItem=window.localeQuotaOriginalSetItem;window.localeApi.setLocale('zh')");
  await pointerClick('[data-id="demo-1"] h3');await fill('#node-form [name="title"]','标题');await sleep(450);
  await reload(JSON.stringify(original));await sleep(300);
}
async function checkDirectionalSelection(){
  console.log('Canvas arrows: spatial selection, editing guards and camera');
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(item=>item.id===fixture.activeCustomerId);
  const ids=['key-left','key-up','key-center','key-down','key-right','key-hidden'];
  customer.graph.nodes=customer.graph.nodes.slice(0,6).map((node,index)=>({...node,id:ids[index],title:ids[index],subtitle:'',width:160,isProject:ids[index]==='key-center',collapsed:ids[index]==='key-up',workPackages:[]}));
  customer.graph.edges=[['key-left','key-up',0],['key-left','key-center',1],['key-left','key-down',2],['key-center','key-right',0],['key-up','key-hidden',0]].map(([source,target,order],index)=>({id:`key-edge-${index}`,source,target,type:'contains',order}));
  fixture.view='customer';customer.viewInitialized=true;customer.viewport={x:30,y:70,zoom:1};
  await reload(JSON.stringify(fixture));await sleep(300);
  assert(!await evaluate("!!document.querySelector('[data-id=\"key-hidden\"]')"),'folded descendants are absent from directional candidates');
  await evaluate("window.keyWrites=0;{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')window.keyWrites++;return original.call(this,k,v)}}");
  const before=await workspaceStored();
  for(const [direction,expected]of [['ArrowUp','key-up'],['ArrowDown','key-down'],['ArrowLeft','key-left'],['ArrowRight','key-right']]){
    await focusCard('key-center');await key(direction);
    assert.equal(await evaluate("document.querySelector('#nodes .node.selected').dataset.id"),expected,direction);
  }
  await pointerClick('[data-id="key-up"] h3');await pointerClick('[data-id="key-down"] h3',1,2);await key('ArrowUp');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('#nodes .node.selected')].map(node=>node.dataset.id)"),['key-center'],'an unmodified arrow returns Ctrl multi-selection to one spatial candidate');
  assert.deepEqual(await workspaceStored(),before);assert.equal(await evaluate("window.keyWrites"),0,'selection changes do not save a graph or add undo');
  assert(await evaluate("document.querySelector('#undo').disabled"));
  await focusCard('key-center');
  await evaluate("window.keyTitle=document.querySelector('#node-form').elements.title;window.keyTitle.focus();window.keyTitle.setSelectionRange(2,2)");
  await key('ArrowLeft');
  assert(await evaluate("window.keyTitle.selectionStart===1&&document.querySelector('#nodes .node.selected').dataset.id==='key-center'"),'text inputs keep native arrow movement');
  await evaluate("window.keyTitle.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));document.querySelector('[data-id=\"key-center\"]').focus({preventScroll:true})");
  await key('ArrowUp');assert.equal(await evaluate("document.querySelector('#nodes .node.selected').dataset.id"),'key-center','an active IME session is not intercepted');
  await evaluate("window.keyTitle.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));window.keyEditable=document.createElement('div');window.keyEditable.contentEditable='true';window.keyEditable.textContent='编辑文本';document.querySelector('#viewport').append(window.keyEditable);window.keyEditable.focus()");
  await key('ArrowDown');assert.equal(await evaluate("document.querySelector('#nodes .node.selected').dataset.id"),'key-center','contenteditable arrows remain native');
  await evaluate("window.keyEditable.remove()");
  await click('[data-delete-track]');await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));
  await key('ArrowDown');assert.equal(await evaluate("document.querySelector('#nodes .node.selected').dataset.id"),'key-center','modal confirmations do not navigate the canvas');
  await click('#confirm-no');await click('[data-project="key-center"]');
  const focusBefore=await workspaceStored();await key('ArrowDown');
  assert.deepEqual(await workspaceStored(),focusBefore,'arrows in project focus do not navigate or save the canvas');
  await click('#customer-story-tab');
  await click('[data-collapse="key-center"]');await sleep(250);await focusCard('key-center');
  const folded=await workspaceStored();await evaluate("window.keyWrites=0");await key('ArrowRight');
  assert.equal(await evaluate("document.querySelector('#nodes .node.selected').dataset.id"),'key-center','a hidden right descendant is skipped and an empty direction keeps selection');
  assert.equal(await evaluate("window.keyWrites"),0);assert.deepEqual(await workspaceStored(),folded);
  await click('[data-collapse="key-center"]');await sleep(250);
  await evaluate("document.querySelector('#viewport').click();document.querySelector('#viewport').focus({preventScroll:true})");
  await key('ArrowDown');
  assert.equal(await evaluate("document.querySelector('#nodes .node.selected').dataset.id"),'key-left','no selection starts from the first rendered visible node');
  const boundary=await workspaceStored();await evaluate("window.keyWrites=0");await key('ArrowLeft');
  assert.equal(await evaluate("document.querySelector('#nodes .node.selected').dataset.id"),'key-left');
  await key('ArrowRight',2);
  assert.equal(await evaluate("document.querySelector('#nodes .node.selected').dataset.id"),'key-left','modified arrows are not intercepted');
  assert.deepEqual(await workspaceStored(),boundary);assert.equal(await evaluate("window.keyWrites"),0);await noOverlap();
  await reload(JSON.stringify(fixture));await sleep(300);await zoomCanvasTo(.8);
  const pan=await evaluate(`(()=>{
    const r=document.querySelector('#viewport').getBoundingClientRect();
    return {start:{x:r.right-25,y:r.top+28},end:{x:r.left+25,y:r.top+28}};
  })()`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...pan.start,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...pan.end,button:'left',buttons:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...pan.end,button:'left',clickCount:1});
  assert(await evaluate(`document.querySelector('[data-id="key-right"]').getBoundingClientRect().right<document.querySelector('#viewport').getBoundingClientRect().left`),'the directional target starts outside the viewport');
  await focusCard('key-center');
  const offscreen=await workspaceStored();
  await key('ArrowRight');
  assert(await evaluate("(()=>{const node=document.querySelector('[data-id=\"key-right\"]'),r=node.getBoundingClientRect(),v=document.querySelector('#viewport').getBoundingClientRect();return node.classList.contains('selected')&&r.left>=v.left+15&&r.right<=v.right-15&&Math.abs(new DOMMatrix(getComputedStyle(document.querySelector('#world')).transform).a-.8)<.001})()"),'offscreen directional selection pans into view without changing zoom');
  assert.deepEqual(await workspaceStored(),offscreen);
  await reload(JSON.stringify(original));await sleep(300);
}
async function checkStoryRedo(){
  console.log('Story redo: button, shortcuts, typing guards, ARCH isolation and per-customer stacks');
  const press=async(letter,modifiers)=>{for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:modifiers&8?letter.toUpperCase():letter,code:`Key${letter.toUpperCase()}`,windowsVirtualKeyCode:letter.toUpperCase().charCodeAt(0),modifiers});};
  const ctrl=(letter,shift=false)=>press(letter,shift?10:2);
  const redoState=()=>evaluate("(()=>{const b=document.querySelector('#redo');return b&&{disabled:b.disabled,title:b.title,text:b.textContent.trim()}})()");
  const has3=async()=>(await stored()).nodes.some(node=>node.id==='demo-3');
  const folded=async id=>!!(await stored()).nodes.find(node=>node.id===id).collapsed;
  const activeIs=id=>poll(()=>evaluate(`document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer===${JSON.stringify(id)}`));
  const noXY=ws=>({...ws,customers:ws.customers.map(c=>({...c,graph:{...c.graph,nodes:c.graph.nodes.map(({x,y,...node})=>node)}}))});
  const original=await workspaceStored(),fixture=structuredClone(original);
  fixture.view='customer';
  const first=fixture.activeCustomerId,active=fixture.customers.find(c=>c.id===first);
  fixture.customers.push({...structuredClone(active),id:'redo-second',name:'Redo Demo'});
  await reload(JSON.stringify(fixture));await sleep(300);
  assert.deepEqual(await redoState(),{disabled:true,title:'没有可重做的操作',text:'↷ 重做'},'redo starts disabled');
  assert(await evaluate("document.querySelector('#undo').nextElementSibling===document.querySelector('#redo')"),'redo sits right of undo');
  assert(await evaluate("(()=>{const a=getComputedStyle(document.querySelector('#undo')),b=getComputedStyle(document.querySelector('#redo'));return ['height','borderRadius','fontSize','backgroundColor','color'].every(k=>a[k]===b[k])})()"),'redo matches undo styling');
  const start=await workspaceStored();
  await focusCard('demo-3');await key('Delete');await key('Enter');
  await poll(async()=>!await has3());
  const deleted=await workspaceStored();
  await focusCard('demo-0');await key('-');
  await poll(()=>folded('demo-0'));
  const edited=await workspaceStored();
  assert.equal((await redoState()).disabled,true,'new edits leave nothing to redo');
  await click('#undo');await poll(async()=>!await folded('demo-0'));
  assert.deepEqual(noXY(await workspaceStored()),noXY(deleted),'first undo reverts the fold');
  assert.deepEqual(await redoState(),{disabled:false,title:'重做最近一次撤销的操作',text:'↷ 重做'});
  await click('#undo');await poll(has3);
  assert.deepEqual(noXY(await workspaceStored()),noXY(start),'second undo restores the deletion');
  await click('#redo');await poll(async()=>!await has3());
  assert.deepEqual(noXY(await workspaceStored()),noXY(deleted),'redo replays the oldest undone step first');
  await click('#redo');await poll(()=>folded('demo-0'));
  assert.deepEqual(await workspaceStored(),edited,'N undos followed by N redos return to the exact edited state');
  assert.equal((await redoState()).disabled,true,'redo stack is exhausted');
  await evaluate("document.querySelector('#undo').focus()");
  await ctrl('z');await poll(async()=>!await folded('demo-0'));
  assert.deepEqual(noXY(await workspaceStored()),noXY(deleted),'Ctrl+Z undoes from the toolbar');
  await ctrl('y');await poll(()=>folded('demo-0'));
  assert.deepEqual(await workspaceStored(),edited,'Ctrl+Y redoes with focus on a button');
  await focusCard('demo-0');
  await ctrl('z');await poll(async()=>!await folded('demo-0'));
  await ctrl('z',true);await poll(()=>folded('demo-0'));
  assert.deepEqual(await workspaceStored(),edited,'Ctrl+Shift+Z redoes');
  await press('z',4);await poll(async()=>!await folded('demo-0'));
  await press('y',4);await poll(()=>folded('demo-0'));
  await press('z',4);await poll(async()=>!await folded('demo-0'));
  await press('z',12);await poll(()=>folded('demo-0'));
  assert.deepEqual(await workspaceStored(),edited,'⌘Z / ⌘Y / ⌘⇧Z mirror Ctrl');
  await click('#undo');await poll(async()=>!await folded('demo-0'));
  const typing=await workspaceStored();
  await focusCard('demo-1');
  await evaluate("document.querySelector('#node-form').elements.title.focus()");
  await ctrl('z');await ctrl('y');await ctrl('z',true);await sleep(150);
  assert.deepEqual(await workspaceStored(),typing,'form inputs keep native undo');
  await evaluate("window.redoEditable=document.createElement('div');window.redoEditable.contentEditable='true';document.querySelector('#viewport').append(window.redoEditable);window.redoEditable.focus()");
  await ctrl('z');await ctrl('y');await sleep(150);
  await evaluate("window.redoEditable.remove()");
  assert.deepEqual(await workspaceStored(),typing,'contenteditable keeps native undo');
  await focusCard('demo-1');
  await evaluate("document.querySelector('[data-id=\"demo-1\"]').dispatchEvent(new KeyboardEvent('keydown',{key:'y',ctrlKey:true,isComposing:true,bubbles:true,cancelable:true}))");
  await sleep(150);
  assert.deepEqual(await workspaceStored(),typing,'IME composition does not redo');
  await pointerClick('#nodes [data-id="demo-1"] h3',2);await poll(()=>evaluate("document.activeElement?.matches('.inline-input')"));
  await ctrl('y');await ctrl('z');await sleep(150);
  assert(await evaluate("!!document.querySelector('.inline-editor')"),'inline editor stays open');
  await key('Escape');await poll(()=>evaluate("!document.querySelector('.inline-editor')"));
  assert.deepEqual(await workspaceStored(),typing,'inline editing does not trigger Story undo/redo');
  assert.equal((await redoState()).disabled,false);
  for(const tab of ['#architecture-tab','#know-me-tab','#wiki-tab','#open-projects']){
    await click(tab);await sleep(200);
    await evaluate("document.activeElement?.blur?.()");
    await ctrl('y');await ctrl('z');await ctrl('z',true);await sleep(150);
    assert.deepEqual(await workspaceStored(),typing,`${tab} does not trigger Story shortcuts`);
  }
  await click('#customer-story-tab');await sleep(200);
  assert.equal((await redoState()).disabled,false,'redo survives visiting other views');
  await focusCard('demo-2');await key('-');await poll(()=>folded('demo-2'));
  assert.equal((await redoState()).disabled,true,'a new edit after undo clears redo');
  await click('#undo');await poll(async()=>!await folded('demo-2'));
  assert.equal((await redoState()).disabled,false);
  await click('#customer-nav [data-customer="redo-second"]');await activeIs('redo-second');
  assert.equal((await redoState()).disabled,true,'another customer has its own empty redo stack');
  await focusCard('demo-5');await key('-');await poll(()=>folded('demo-5'));
  await click('#undo');await poll(async()=>!await folded('demo-5'));
  const secondCustomer=(await workspaceStored()).customers.find(c=>c.id==='redo-second');
  await click(`#customer-nav [data-customer="${first}"]`);await activeIs(first);
  assert.equal((await redoState()).disabled,false,'the first customer keeps its redo step');
  await click('#redo');await poll(()=>folded('demo-2'));
  assert.deepEqual((await workspaceStored()).customers.find(c=>c.id==='redo-second'),secondCustomer,'redo only touches the active customer');
  await click('#customer-nav [data-customer="redo-second"]');await activeIs('redo-second');
  assert.equal((await redoState()).disabled,false,'the second customer keeps its own redo step');
  await focusCard('demo-1');await ctrl('y');await poll(()=>folded('demo-5'));
  await click('#undo');await poll(async()=>!await folded('demo-5'));
  const quotaBefore=await workspaceStored();
  await evaluate("window.redoOriginalStorage=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('redo quota','QuotaExceededError');return window.redoOriginalStorage.call(this,k,v)}");
  try{await click('#redo');await sleep(250);}finally{await evaluate("Storage.prototype.setItem=window.redoOriginalStorage");}
  assert.deepEqual(await workspaceStored(),quotaBefore,'failed redo writes nothing');
  assert.equal(await evaluate("document.querySelector('[data-id=\"demo-5\"]')?.classList.contains('collapsed')??false"),false,'failed redo keeps the canvas');
  assert.equal((await redoState()).disabled,false,'failed redo keeps the redo step');
  await click('#redo');await poll(()=>folded('demo-5'));
  assert.equal((await redoState()).disabled,true);
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('en'))");
  await poll(()=>evaluate("document.querySelector('#redo').textContent.trim()==='↷ Redo'"));
  assert.deepEqual(await redoState(),{disabled:true,title:'Nothing to redo',text:'↷ Redo'});
  await click('#undo');await poll(async()=>!await folded('demo-5'));
  assert.equal((await redoState()).title,'Redo the last undone action');
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('zh'))");
  await poll(()=>evaluate("document.querySelector('#redo').textContent.trim()==='↷ 重做'"));
  const diagramsOf=async()=>(await workspaceStored()).customers.find(c=>c.id==='redo-second').architectureDiagrams??[];
  const pagesBefore=await diagramsOf();
  await click('#architecture-tab');await poll(()=>evaluate("!!document.querySelector('.arch-page-new')"));
  await click('.arch-page-new');await poll(async()=>(await diagramsOf()).length===pagesBefore.length+1);
  const pagesAdded=await diagramsOf();
  await click('#customer-story-tab');await sleep(200);
  assert.equal((await redoState()).disabled,true,'an architecture save clears redo');
  await click('#undo');await poll(async()=>(await diagramsOf()).length===pagesBefore.length);
  assert.deepEqual(await diagramsOf(),pagesBefore,'Story undo restores the architecture list');
  await click('#redo');await poll(async()=>(await diagramsOf()).length===pagesAdded.length);
  assert.deepEqual(await diagramsOf(),pagesAdded,'Story redo restores the architecture list exactly');
  assert.equal(await evaluate("(()=>{document.body.classList.add('share-readonly');const d=getComputedStyle(document.querySelector('#redo')).display;document.body.classList.remove('share-readonly');return d})()"),'none','read-only share hides redo');
  await reload(JSON.stringify(original));
}
async function checkCanvasCommands(){
  console.log('Canvas commands: Delete/Enter, +/- folds and main tabs');
  const original=await workspaceStored(),fixture=structuredClone(original),graph=fixture.customers.find(c=>c.id===fixture.activeCustomerId).graph;
  fixture.view='customer';graph.nodes.find(node=>node.id==='demo-1').collapsed=true;
  graph.nodes.find(node=>node.id==='demo-2').isProject=true;
  await reload(JSON.stringify(fixture));await sleep(300);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#add-customer')).borderTopStyle"),'none');
  assert(await evaluate("document.querySelector('.main-tabs').getAttribute('role')==='tablist'&&document.querySelector('#customer-story-tab').getAttribute('aria-selected')==='true'&&getComputedStyle(document.querySelector('#customer-story-tab')).borderBottomWidth==='2px'"));
  await focusCard('demo-0');
  await evaluate("window.commandWrites=0;{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')window.commandWrites++;return original.call(this,k,v)}}");
  await key('-');
  assert((await stored()).nodes.find(node=>node.id==='demo-0').collapsed);
  assert.equal(await evaluate("document.querySelectorAll('#nodes .node').length"),1);
  const collapsed=await workspaceStored();await key('-');assert.deepEqual(await workspaceStored(),collapsed);
  await key('+',8);
  assert.equal((await stored()).nodes.find(node=>node.id==='demo-0').collapsed,false,'physical Shift+Equal expands the selected node');
  assert.equal((await stored()).nodes.find(node=>node.id==='demo-1').collapsed,true,'expanding a parent does not alter hidden descendants own fold states');
  const expanded=await workspaceStored();await key('+',8);assert.deepEqual(await workspaceStored(),expanded);
  assert.equal(await evaluate("window.commandWrites"),2,'one write per actual fold change and none for repeated keys');
  assert(await evaluate("(()=>{const w=JSON.parse(localStorage.getItem('udon.workspace.v1')),nodes=w.customers.find(c=>c.id===w.activeCustomerId).graph.nodes;return [...document.querySelectorAll('#nodes .node')].every(el=>{const n=nodes.find(n=>n.id===el.dataset.id),matrix=new DOMMatrix(getComputedStyle(el).transform);return Math.abs(n.x-matrix.e)<.01&&Math.abs(n.y-matrix.f)<.01})})()"),'fold persistence includes the actual reopened geometry, not stale folded coordinates');
  const beforeFoldCount=await evaluate("document.querySelectorAll('#nodes .node').length");
  await evaluate("window.foldOriginalStorage=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('fold quota','QuotaExceededError');return window.foldOriginalStorage.call(this,k,v)}");
  await key('-');assert.deepEqual(await workspaceStored(),expanded,'failed fold keeps the previous complete graph');
  assert.equal(await evaluate("document.querySelectorAll('#nodes .node').length"),beforeFoldCount);
  await evaluate("Storage.prototype.setItem=window.foldOriginalStorage");
  await noOverlap();
  await evaluate("window.commandTitle=document.querySelector('#node-form').elements.title;window.commandTitle.focus();window.commandTitle.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));document.querySelector('[data-id=\"demo-0\"]').focus({preventScroll:true})");
  await key('Delete');await key('-');
  assert(!await evaluate("document.querySelector('#confirm-dialog').open"),'IME navigation does not open deletion');
  assert.deepEqual(await workspaceStored(),expanded);
  await evaluate("window.commandTitle.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));window.commandTitle.focus();window.commandTitle.setSelectionRange(0,0)");
  await key('Delete');
  assert(!await evaluate("document.querySelector('#confirm-dialog').open"),'Delete in an input remains native text editing');
  assert.equal((await stored()).nodes.length,graph.nodes.length);
  await fill('#node-form [name="title"]',graph.nodes.find(node=>node.id==='demo-0').title);await sleep(450);
  await evaluate("window.commandEditable=document.createElement('div');window.commandEditable.contentEditable='true';document.querySelector('#viewport').append(window.commandEditable);window.commandEditable.focus()");
  await key('Delete');await key('+',8);await key('-');
  assert(!await evaluate("document.querySelector('#confirm-dialog').open"));await evaluate("window.commandEditable.remove()");
  await focusCard('demo-3');
  const beforeDelete=await stored();await key('Delete');
  assert(await evaluate("document.querySelector('#confirm-dialog').open"));
  await key('Delete');await key('Enter');
  await poll(async()=>!(await stored()).nodes.some(node=>node.id==='demo-3'));
  const single=await stored();
  assert.deepEqual(single.nodes.map(node=>node.id),beforeDelete.nodes.filter(node=>node.id!=='demo-3').map(node=>node.id));
  assert.deepEqual(single.edges,beforeDelete.edges.filter(edge=>edge.source!=='demo-3'&&edge.target!=='demo-3'));
  assert(!await evaluate("!!document.querySelector('.inline-editor')"),'confirmation Enter does not also create a sibling');
  await click('#undo');assert((await stored()).nodes.some(node=>node.id==='demo-3'),'one undo restores a keyboard deletion');
  await focusCard('demo-3');const cancelBefore=await workspaceStored();await key('Delete');await key('Escape');
  assert.deepEqual(await workspaceStored(),cancelBefore,'Escape cancels deletion with no mutation');
  await pointerClick('[data-id="demo-7"] h3');await pointerClick('[data-id="demo-8"] h3',1,2);
  const batchBefore=await stored();await key('Delete');await key('Escape');
  assert.equal(await evaluate("document.querySelectorAll('#nodes .node.selected').length"),2,'native dialog focus restoration preserves a cancelled Ctrl selection');
  await key('Delete');await key('Enter');
  await poll(async()=>(await stored()).nodes.length===batchBefore.nodes.length-2);
  assert.deepEqual((await stored()).nodes.map(node=>node.id),batchBefore.nodes.filter(node=>!['demo-7','demo-8'].includes(node.id)).map(node=>node.id));
  await click('#undo');assert.deepEqual((await stored()).nodes.map(node=>node.id),batchBefore.nodes.map(node=>node.id));
  await pointerClick('[data-id="demo-7"] h3');await pointerClick('[data-id="demo-8"] h3',1,2);
  await evaluate("window.commandOriginalStorage=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('delete quota','QuotaExceededError');return window.commandOriginalStorage.call(this,k,v)}");
  const quotaBefore=await workspaceStored();await key('Delete');await key('Enter');
  assert.deepEqual(await workspaceStored(),quotaBefore,'failed keyboard deletion preserves every selected node and relation');
  assert.equal(await evaluate("document.querySelectorAll('#nodes .node.selected').length"),2);
  await evaluate("Storage.prototype.setItem=window.commandOriginalStorage");
  const project=(await stored()).nodes.find(node=>node.isProject);
  await focusCard(project.id);await fill('#node-form [name="title"]','   ');await sleep(450);
  const tabsBefore=await workspaceStored(),selection=await evaluate("[...document.querySelectorAll('#nodes .selected')].map(node=>node.dataset.id)");
  await click('#customer-story-tab');
  assert.equal(await evaluate("document.querySelector('#node-form').elements.title.value"),'   ');
  await pointerClick('#open-projects');
  assert(await evaluate("document.querySelector('#open-projects').getAttribute('aria-selected')==='true'&&document.querySelector('#customer-story-tab').getAttribute('aria-selected')==='false'"));
  assert(await evaluate("document.querySelector('#open-projects').textContent==='TRACK'&&document.querySelector('#open-projects').title==='打开当前工作区事项'&&document.querySelector('.project-focus-lane-heading [data-i18n=\"Sprints\"]').textContent==='事项'"),'the TRACK label does not rename its Chinese tooltip or lane heading');
  const focusBefore=await workspaceStored();await key('Delete');await key('-');await key('+',8);
  assert(!await evaluate("document.querySelector('#confirm-dialog').open"));assert.deepEqual(await workspaceStored(),focusBefore);
  await click('#customer-story-tab');
  assert(await evaluate("document.querySelector('#customer-story-tab').getAttribute('aria-selected')==='true'"));
  assert.equal(await evaluate("document.querySelector('#node-form').elements.title.value"),'   ');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('#nodes .selected')].map(node=>node.dataset.id)"),selection);
  assert.deepEqual(await workspaceStored(),tabsBefore,'main tabs preserve customer graph and selection while invalid drafts remain');
  await pointerClick('#wiki-tab');await pointerClick('#customer-story-tab');
  assert.equal(await evaluate("document.querySelector('#node-form').elements.title.value"),'   ','visiting WIKI also keeps the invalid Story draft');
  await fill('#node-form [name="title"]',project.title);await sleep(450);
  await evaluate("document.querySelector('#customer-story-tab').focus()");await key('ArrowRight');
  assert(await evaluate("document.querySelector('#open-projects').getAttribute('aria-selected')==='true'"),'tab arrow activates the existing Projects entry');
  await click('#customer-story-tab');
  await click('#home-button');await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
  assert(await evaluate("document.querySelector('.main-tabs').hidden&&document.querySelector('.main-tabs').getClientRects().length===0"));
  assert.deepEqual(await evaluate("[document.body.classList.contains('customer-mode'),getComputedStyle(document.documentElement).backgroundColor,getComputedStyle(document.body).backgroundColor]"),[false,'rgb(248, 250, 252)','rgba(0, 0, 0, 0)'],'HOME keeps its grey page');
  await pointerClick('#language-toggle');
  const customer=railCustomer(fixture.activeCustomerId);
  await pointerClick(customer);await poll(()=>evaluate("!document.querySelector('.main-tabs').hidden"));
  assert.equal(await evaluate("document.querySelector('#customer-story-tab').getAttribute('aria-controls')"),'viewport');
  assert.deepEqual(await mainTabLabels(),expectedMainTabLabels);
  assert.equal(await evaluate("document.querySelector('#open-projects').title"),'Open TRACK for this workspace');
  await checkFramelessCustomerContent('en');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert(await evaluate("document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.main-tabs [role=\"tab\"]')].every(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})"),'uppercase navigation fits a 390px screen');
  await evaluate("document.querySelector('#open-projects').focus()");await key('ArrowRight');
  await poll(()=>evaluate(`(()=>{
    const note=document.querySelector('#know-me-tab'),panel=document.querySelector('#know-me-host');
    return document.activeElement===note&&note.tabIndex===0&&note.getAttribute('aria-selected')==='true'&&note.getAttribute('aria-controls')===panel.id&&
      panel.getAttribute('aria-labelledby')===note.id&&panel.getAttribute('role')==='tabpanel'&&!panel.hidden&&!!panel.querySelector('[data-know-me-action=add]');
  })()`));
  const beforeTabs=await workspaceStored();
  const architecturePanel=text=>evaluate(`(()=>{
    const active=document.querySelector('#architecture-tab'),view=document.querySelector('#architecture-host');
    return active.getAttribute('aria-selected')==='true'&&active.getAttribute('aria-controls')===view.id&&view.getAttribute('aria-labelledby')===active.id&&view.getAttribute('role')==='tabpanel'&&!view.hidden&&view.querySelector('.arch-empty strong')?.textContent===${JSON.stringify(text)}&&!!view.querySelector('.arch-empty button[data-a="new"]')&&[...document.querySelector('.view-content').children].every(element=>element===view||element.hidden);
  })()`);
  const wikiPanel=()=>evaluate("!document.querySelector('#wiki-host').hidden&&document.querySelector('#wiki-tab').getAttribute('aria-selected')==='true'&&!document.querySelector('#event-log-tab,#event-log-host')");
  await pointerClick('#wiki-tab');assert(await wikiPanel(),'mobile WIKI is selectable and no EVENT tab or panel remains');
  await evaluate("document.querySelector('#wiki-tab').focus()");await key('ArrowRight');
  assert(await poll(()=>architecturePanel('No architecture diagrams yet')),'ArrowRight activates the architecture editor and hides the previous panel');
  assert.deepEqual(await workspaceStored(),beforeTabs,'visiting Architecture does not persist customer data');
  await key('Home');
  assert(await evaluate("document.querySelector('#customer-story-tab').getAttribute('aria-selected')==='true'&&document.activeElement.id==='customer-story-tab'"));
  await writeFile(resolve('artifacts','main-tabs-uppercase-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  const beforeLabelSwitch=await workspaceStored();
  await pointerClick('#open-projects');
  assert.equal(await evaluate("document.querySelector('.project-focus-lane-heading [data-i18n=\"Sprints\"]').textContent"),'Tracks');
  assert.deepEqual((await workspaceStored()).customers.map(c=>c.graph),beforeLabelSwitch.customers.map(c=>c.graph),'renaming and translating Tracks never rewrites customer titles, work items or project fields');
  await pointerClick('#customer-story-tab');
  await writeFile(resolve('artifacts','main-tabs-en.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click('#home-button');await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
  await pointerClick('#language-toggle');
  await pointerClick(customer);await poll(()=>evaluate("!document.querySelector('.main-tabs').hidden"));
  assert.deepEqual(await mainTabLabels(),expectedMainTabLabels);
  await checkFramelessCustomerContent('zh');
  await evaluate("document.querySelector('#customer-story-tab').focus()");await key('End');
  await poll(()=>architecturePanel('还没有架构图'));
  assert.equal(await evaluate("document.activeElement.id"),'architecture-tab','End activates the last customer tab and retains focus');
  await key('ArrowLeft');assert(await wikiPanel(),'ArrowLeft from ARCH returns to WIKI now that EVENT is gone');
  await reload(JSON.stringify(original));await sleep(300);
}
async function checkStoryFoldAnchor(){
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  customer.graph=storyFoldGraph();customer.viewport={x:0,y:0,zoom:1};customer.viewInitialized=true;fixture.view='customer';
  await reload(JSON.stringify(fixture));
  await verifyStoryFoldAnchor({send,evaluate});
  await reload(JSON.stringify(original));
}
async function checkStoryCompactBranches(){
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  customer.graph=storyCompactGraph();customer.viewport={x:0,y:0,zoom:1};customer.viewInitialized=true;fixture.view='customer';
  await reload(JSON.stringify(fixture));
  await evaluate(`window.compactWrites=0;const setCompact=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){if(key==='udon.workspace.v1')window.compactWrites++;return setCompact.call(this,key,value)};`);
  await verifyStoryCompactBranches({send,evaluate,readSaved:async()=>({graph:await stored(),writes:await evaluate('window.compactWrites')})});
  const base=await evaluate("document.documentElement.lang==='en'?'workspace-backup':'工作区备份'");
  const backup=await downloadCustomerBackup('#customer-export',base,'compact-story');
  assert.deepEqual(backup.snapshot.customers[0].graph,await stored(),'backup keeps every synthetic card and relation after layout, width changes and Undo');
  await reload(JSON.stringify(original));
}
async function checkStoryViewRestore(){
  const original=await workspaceStored(),ids=['camera-a','camera-b'];
  const fixture={version:2,view:'customer',activeCustomerId:ids[0],customers:ids.map((id,i)=>({
    id,name:`Synthetic Camera ${i+1}`,graph:storyFoldGraph(),viewport:{x:400,y:500,zoom:1.77},viewInitialized:true
  }))};
  const transform=()=>evaluate("document.querySelector('#world').style.transform");
  const open=async id=>{
    await pointerClick(`#customer-nav [data-customer="${id}"]`);
    await poll(()=>evaluate(`document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer===${JSON.stringify(id)}`));
  };
  await reload(JSON.stringify(fixture));
  const initial=await transform();
  await click('#fit');assert.equal(await transform(),initial,'the first visit fits instead of using imported viewport metadata');
  await zoomCanvasTo(.73);
  const start=await evaluate(`(()=>{const r=document.querySelector('#viewport').getBoundingClientRect();return{x:r.left+16,y:r.top+75};})()`);
  const end={x:start.x+68,y:start.y+33},beforePan=await transform();
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...start,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...end,button:'left',buttons:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...end,button:'left',clickCount:1});
  const a=await transform();assert.notEqual(a,beforePan);
  await open(ids[1]);assert.equal(await transform(),initial,'a new customer fits independently despite identical Story node IDs');
  await zoomCanvasTo(.94);const b=await transform();assert.notEqual(a,b);
  await open(ids[0]);assert.equal(await transform(),a);
  await pointerClick('#open-projects');await poll(()=>evaluate("!document.querySelector('#project-focus-host').hidden"));
  await pointerClick('#customer-story-tab');await poll(()=>evaluate("!document.querySelector('.workspace').hidden"));
  assert.equal(await transform(),a,'ordinary tab return preserves position and zoom');
  await pointerClick('#home-button');await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
  await open(ids[1]);assert.equal(await transform(),b);
  assert.deepEqual((await workspaceStored()).customers.map(c=>c.viewport),fixture.customers.map(c=>c.viewport));
  await reload();assert.equal(await transform(),initial,'camera is scoped to the open page and is not restored from the backup or shared browser state');
  await reload(JSON.stringify(original));
}
async function checkCustomerSelectionOutline(){
  const selector='#customer-nav .customer-icon[aria-current="page"]';
  await pointerClick(selector);
  assert(await evaluate(`(()=>{const s=getComputedStyle(document.querySelector(${JSON.stringify(selector)}));return s.borderTopColor==='rgba(0, 0, 0, 0)'&&s.boxShadow==='none'&&s.outlineStyle==='none'&&s.backgroundColor!=='rgba(0, 0, 0, 0)';})()`),'the current customer stays recognizable without a pointer-selected border');
  await key('Tab');await key('Tab',8);
  assert(await evaluate(`document.activeElement===document.querySelector(${JSON.stringify(selector)})&&getComputedStyle(document.activeElement).outlineStyle!=='none'`),'keyboard customer navigation retains a visible focus indicator');
  await pointerClick(selector);
}
async function checkTrackInspector(){
  console.log('Track inspector: simplified bilingual UI, hidden metadata preservation, board editing and backup');
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  const project=customer.graph.nodes.find(n=>n.id==='demo-1'),other=customer.graph.nodes.find(n=>n.id==='demo-2');
  const retainedComment='Comments are saved only when submitted\nWrite a comment, then select Submit';
  const priorUpdate={id:'kept-hint-comment',text:retainedComment,createdAt:'2026-11-28T12:34:56.000Z',updatedAt:'2026-11-29T12:34:56.000Z'};
  const originalContent='旧工作卡内容',updatedContent='Tracks 仍可编辑原工作卡';
  Object.assign(project,{isProject:true,status:'进行中',title:'用户 Project 原题',workPackages:[
    {id:'track-lane',name:'保留事项',date:'2026-11-18',endDate:'2099-12-19',detail:'旧事项内容',parentId:null,order:0,completed:false,expanded:true,comments:[{id:'lane-date-comment',text:'清空日期不改变这条评论',createdAt:'2026-11-28T00:00:00.000Z',updatedAt:'2026-11-28T00:00:00.000Z'}]},
    {id:'track-card',name:'保留工作卡',date:'2026-12-01',detail:originalContent,tags:['试点'],parentId:'track-lane',order:0,completed:false,expanded:false,comments:[priorUpdate]},
    {id:'folded-lane',name:'折叠事项',date:'',detail:'',boardCollapsed:true},
    ...['folded-card-a','folded-card-b'].map(id=>({id,name:id,parentId:'folded-lane',date:'',detail:''}))
  ]});
  other.isProject=false;fixture.view='customer';
  const node=async id=>(await stored()).nodes.find(n=>n.id===id);
  const hidden=n=>({status:n.status,workPackages:n.workPackages,boardColumns:n.boardColumns});
  const absent=()=>evaluate("!document.querySelector('#inspector .project-status,#node-form [name=\"status\"],#project-timeline,.new-package,.project-retained')");
  const trackSwitch='#node-form [name=isProject]';
  const trackState=()=>evaluate("document.querySelector('#node-track-state').innerText.trim()");
  let preserved;
  for(const locale of ['zh','en']){
    await evaluate(`(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale(${JSON.stringify(locale)})})()`);
    await reload(JSON.stringify(fixture));await pointerClick('[data-id="demo-1"]');
    preserved=hidden(await node(project.id));
    assert(await absent());
    assert.equal(await evaluate("document.querySelector('#node-form [name=\"isProject\"]').closest('label').textContent.trim()"),locale==='en'?'Track':'事项');
    assert.equal(await evaluate("document.querySelector('[data-id=\"demo-1\"] .project-badge').textContent"),'TRACK');
    assert.equal(await trackState(),locale==='en'?'Track active · 2':'事项跟进中 · 2','only B lanes count, including the folded lane');
    const buttons=await evaluate(`(()=>{
      const remove=document.querySelector('#delete-node'),close=remove.nextElementSibling,d=remove.getBoundingClientRect(),c=close.getBoundingClientRect();
      const toggle=document.querySelector('.track-toggle'),track=document.querySelector('[data-delete-track]');
      return {names:[remove.title,remove.getAttribute('aria-label')],nodeIcon:remove.textContent===''&&!!remove.querySelector('svg[aria-hidden=true]')&&
        getComputedStyle(remove).color==='rgb(185, 28, 28)'&&close.id==='close-inspector'&&d.right<=c.left&&c.left-d.right<=8&&d.top===c.top,
        trackRow:track.parentElement===toggle.parentElement&&track.getBoundingClientRect().left>=toggle.getBoundingClientRect().right};
    })()`);
    const deleteName=locale==='en'?'Delete node':'删除节点';
    assert.deepEqual(buttons,{names:[deleteName,deleteName],nodeIcon:true,trackRow:true});
    await fill('#node-form [name="title"]',`用户 Project 原题 ${locale}`);
    await poll(async()=>(await node(project.id)).title===`用户 Project 原题 ${locale}`);
    await pointerClick('#node-form [data-node-type="person"]');
    await pointerClick('#node-form [data-color-field="leftColor"][data-color-value="#F4364C"]');
    assert.deepEqual(hidden(await node(project.id)),preserved);
    await evaluate("window.trackEdge=document.querySelector('#edges .edge');window.trackForm=document.querySelector('#node-form');window.trackCustomer=document.querySelector('#customer-nav .customer-icon')");
    await pointerClick(trackSwitch);assert.equal((await node(project.id)).isProject,false);
    assert(await absent());assert.deepEqual(hidden(await node(project.id)),preserved);
    assert.equal(await trackState(),locale==='en'?'Track paused · 2':'事项已暂停 · 2');
    assert(await evaluate("window.trackEdge===document.querySelector('#edges .edge')&&window.trackForm===document.querySelector('#node-form')&&window.trackCustomer===document.querySelector('#customer-nav .customer-icon')"),'a badge update with unchanged height leaves the graph, editor and navigation mounted');
    await pointerClick('#undo');assert.equal((await node(project.id)).isProject,true);
    assert.deepEqual(hidden(await node(project.id)),preserved);
    await pointerClick('[data-id="demo-1"]');
    const secondHidden=hidden(await node(other.id));
    await pointerClick('[data-id="demo-2"]',1,2);
    assert(await evaluate("!!document.querySelector('#batch-form')"));assert(await absent());
    assert.equal(await evaluate("document.querySelector('#batch-form [name=\"isProject\"]').closest('label').textContent.trim()"),locale==='en'?'Track Mixed':'事项 混合');
    await pointerClick('#batch-form [name="isProject"]');
    assert.equal((await node(other.id)).isProject,true);
    assert.deepEqual(hidden(await node(project.id)),preserved);assert.deepEqual(hidden(await node(other.id)),secondHidden);
    await pointerClick('#undo');assert.equal((await node(other.id)).isProject,false);
    assert.deepEqual(hidden(await node(project.id)),preserved);
    await pointerClick('[data-id="demo-2"]');assert.equal(await trackState(),'');
    await pointerClick(trackSwitch);assert.equal(await trackState(),locale==='en'?'Track active · 0':'事项跟进中 · 0');
    await pointerClick(trackSwitch);assert.equal(await trackState(),'');
    assert(await evaluate("!document.querySelector('[data-delete-track]')"),'an empty paused board has no status or delete action');
    await evaluate("document.querySelector('#delete-node').focus()");
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await key('Escape');
    assert(await node(other.id),'the keyboard-accessible node delete icon retains confirmation and cancel');
  }
  const cardFaceIsCompact=()=>evaluate(`(()=>{
    const card=document.querySelector('.project-focus-card[data-focus-id="track-card"]');
    return !!card&&card.querySelector('.project-focus-tags')?.textContent==='试点'&&card.querySelector('.project-focus-card-date')?.textContent==='2026-12-01'
      &&!card.textContent.includes(${JSON.stringify(originalContent)})&&!card.textContent.includes(${JSON.stringify(updatedContent)})&&!card.querySelector('.project-focus-detail');
  })()`);
  const cardContent=()=>evaluate("document.querySelector('.project-focus-detail-form textarea[name=\"detail\"]').value");
  await pointerClick('[data-id="demo-1"]');await pointerClick('[data-id="demo-1"] .project-badge');
  assert(await evaluate("document.querySelector('#open-projects').getAttribute('aria-selected')==='true'"));
  assert(await cardFaceIsCompact(),'the C card keeps its tag and date but does not show saved Content');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await rect('[data-focus-id="track-card"]')});await sleep(180);
  await pointerClick('[data-focus-id="track-card"] [data-focus-action="detail"]');
  await checkFocusEditorControls('C');
  const wording=await evaluate(`(()=>{
    const form=document.querySelector('.project-focus-detail-form'),{detail,comment}=form.elements;
    const label=field=>field.closest('label').querySelector('[data-i18n]').textContent;
    const count=document.querySelector('[data-focus-id="track-card"] .project-focus-comment-count');
    return [label(detail),detail.hasAttribute('placeholder'),label(comment),comment.getAttribute('aria-label'),
      form.querySelector('.project-focus-comments h4').textContent,count?.getAttribute('aria-label')];
  })()`);
  assert.deepEqual(wording,['Details',false,'Updates','New update','Update history','Updates: 1']);
  const history='.project-focus-comment-history',record=`${history} article[data-comment-id="${priorUpdate.id}"]`;
  assert.equal(await evaluate(`document.querySelector('${record} p').textContent`),retainedComment,'renamed UI leaves saved user-authored text intact');
  const stamps=await evaluate(`Array.from(document.querySelectorAll('${record} time'),stamp=>[stamp.dateTime,stamp.textContent.trim()])`);
  const localCreation=await evaluate(`new Date(${JSON.stringify(priorUpdate.createdAt)}).toLocaleString('en-US')`);
  assert.deepEqual(stamps,[[priorUpdate.createdAt,localCreation]],'an edited update displays only the original local creation timestamp, without a prefix');
  await pointerClick(`${record} [data-focus-action="edit-comment"]`);
  const historyAction=action=>`${record} [data-focus-action="${action}-comment"]`;
  assert.deepEqual(await evaluate(`${JSON.stringify([historyAction('save'),historyAction('cancel')])}.map(selector=>document.querySelector(selector).textContent.trim())`),['Submit','Cancel']);
  await fill(`${record} textarea`,'不保存的更新');
  await pointerClick(historyAction('cancel'));
  assert.equal(await evaluate(`document.querySelector('${record} p').textContent`),retainedComment);
  assert.deepEqual((await node(project.id)).workPackages.find(item=>item.id==='track-card').comments,[priorUpdate],'Cancel restores the original update without editing its timestamps');
  assert.equal(await cardContent(),originalContent,'Details still contains the original C content');
  await fill('.project-focus-detail-form [name="detail"]',updatedContent);
  await poll(async()=>(await node(project.id)).workPackages.find(p=>p.id==='track-card').detail===updatedContent);
  await pointerClick('[data-focus-action="editor-close"]');
  assert(await cardFaceIsCompact(),'autosaving edits does not put C Content back on the card');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await rect('[data-focus-id="track-lane"]')});await sleep(180);
  await pointerClick('[data-focus-id="track-lane"] [data-focus-action="detail"]');
  await checkFocusEditorControls('B');
  assert(await evaluate("!!document.querySelector('.project-focus-detail-form [name=\"progress\"]')"),'Tracks retains its independent lane progress editor');
  await pointerClick('[data-focus-action="editor-close"]');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert(await cardFaceIsCompact(),'C Content stays hidden on a 390px board');
  const savedLane=async()=>(await node(project.id)).workPackages.find(p=>p.id==='track-lane');
  const originalLane=await savedLane();
  for(const [id,role]of [['track-card','C'],['track-lane','B']]){
    await evaluate(`document.querySelector('[data-focus-id="${id}"]').scrollIntoView({block:'nearest',inline:'nearest'})`);
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await rect(`[data-focus-id="${id}"]`)});await sleep(180);
    await pointerClick(`[data-focus-id="${id}"] [data-focus-action="detail"]`);
    await checkFocusEditorControls(role);
    if(role==='B'){
      await send('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
      await checkFocusDateIcons();
      assert(await evaluate("document.documentElement.scrollWidth<=innerWidth"),'the B dates and progress fit the narrower editor');
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await pointerClick('.project-focus-item-dialog [data-focus-action="clear-date"][data-date-field="endDate"]');
      await poll(async()=>(await savedLane()).endDate==='');
      assert.deepEqual(await savedLane(),{...originalLane,endDate:''},'the B clear icon changes only End, preserving Start, progress and comments');
    }
    await pointerClick('[data-focus-action="editor-close"]');
  }
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  await pointerClick('#customer-story-tab');
  const afterBoard=hidden(await node(project.id));
  assert.equal(afterBoard.status,preserved.status);assert.deepEqual(afterBoard.boardColumns,preserved.boardColumns);
  await pointerClick('[data-id="demo-1"]');const beforeTitle=(await node(project.id)).title;
  await fill('#node-form [name="title"]','撤销前标题修改');await poll(async()=>(await node(project.id)).title==='撤销前标题修改');
  await pointerClick('#undo');assert.equal((await node(project.id)).title,beforeTitle);
  assert.deepEqual(hidden(await node(project.id)),afterBoard);
  await reload();await pointerClick('[data-id="demo-1"]');
  assert(await absent());assert.deepEqual(hidden(await node(project.id)),afterBoard);
  await writeFile(resolve('artifacts','track-node-details.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click('[data-id="demo-1"] .project-badge');
  await click('[data-focus-id="track-lane"] [data-focus-action="detail"]');
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.project-focus-item-dialog input[type=\"date\"]'),input=>input.value)"),[originalLane.date,''],'refresh retains the cleared B date and its companion');
  await click('[data-focus-action="editor-close"]');
  assert(await cardFaceIsCompact());
  await click('[data-focus-id="track-card"] [data-focus-action="detail"]');
  assert.equal(await cardContent(),updatedContent,'the hidden Content remains editable after refresh');
  await click('[data-focus-action="editor-close"]');await click('#customer-story-tab');
  const directory=resolve(profile,'track-inspector-downloads');await mkdir(directory,{recursive:true});
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory});
  await exportFromHome();
  const backup=await poll(async()=>{try{return JSON.parse(await readFile(resolve(directory,`Story-all-data-backup-${new Date().toISOString().slice(0,10)}.json`),'utf8'));}catch{return null;}});
  assert.deepEqual(hidden(backup.customers.find(c=>c.id===customer.id).graph.nodes.find(n=>n.id===project.id)),afterBoard,'full backups retain all hidden fields');
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('zh')})()");
  await reload(JSON.stringify(original));
}
async function checkTrackStoryJump(){
  console.log('Track to Story: exact node identity, shortest reveal and comment protection');
  const original=await workspaceStored(),fixture=structuredClone(original);
  const customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId),template=customer.graph.nodes[0];
  const title='同名事项',make=(id,name,fields={})=>({
    ...template,id,title:name,subtitle:'',type:'business',status:'进行中',workPackages:[],collapsed:false,isProject:false,...fields
  });
  customer.graph={version:1,nodes:[
    make('jump-long','另一条收起路径',{collapsed:true}),
    make('jump-middle','收起的下级',{collapsed:true}),
    make('jump-short','最近的收起父项',{collapsed:true}),
    make('jump-other',title,{isProject:true,subtitle:'不是目标'}),
    make('jump-target',title,{isProject:true,collapsed:true,subtitle:'同名节点中的正确目标',workPackages:[
      {id:'jump-lane',name:'事项泳道',date:'',detail:''},
      {id:'jump-card',name:'跨栏工作卡',date:'',detail:'内容保留',parentId:'jump-lane'}
    ]}),
    make('jump-child','目标自身的收起子项')
  ].map((node,order)=>({...node,order})),edges:[
    ['jump-long','jump-middle'],['jump-middle','jump-target'],['jump-short','jump-target'],['jump-target','jump-child']
  ].map(([source,target],order)=>({id:`jump-relation-${order}`,source,target,type:'contains',order}))};
  customer.viewport={x:-900,y:-576,zoom:.78};customer.viewInitialized=true;
  fixture.view='customer';
  fixture.customers.push({...customer,id:'jump-separated-customer',name:'海岬工作区',graph:structuredClone(customer.graph),knowMeCards:[]});
  await reload(JSON.stringify(fixture));await sleep(250);
  await zoomCanvasTo(.78);
  const target='#nodes [data-id="jump-target"]',link='.project-focus-project-card [data-focus-action="open-story-node"]';
  assert(await evaluate(`!document.querySelector('${target}')&&!!document.querySelector('#nodes [data-id="jump-other"]')`),'the same-title sibling is visible while the target is folded away');
  await pointerClick('#open-projects');
  const switchTab='.project-focus-project-tabs [data-project-id="jump-target"]';
  await pointerClick(switchTab);
  assert(await evaluate(`(()=>{const link=document.querySelector('${link}');return link?.matches('button')&&!!link.getAttribute('aria-label')&&document.querySelector('${switchTab}').getAttribute('aria-current')==='true'&&!document.querySelector('#project-focus-host').hidden;})()`),'switching the project tab stays in TRACK and exposes a separate accessible A link');
  const openEditor=()=>click('[data-focus-id="jump-card"] [data-focus-action="detail"]');
  const comment='.project-focus-detail-form [name="comment"]',closeEditor='[data-focus-action="editor-close"]';
  const before=await workspaceStored();
  await openEditor();await fill(comment,'不提交的评论');await click(closeEditor);
  await evaluate("window.jumpOriginalConfirm=window.confirm;window.jumpConfirms=0;window.jumpConsent=false;window.confirm=()=>{window.jumpConfirms++;return window.jumpConsent}");
  try{
    await pointerClick('#wiki-tab');
    assert(await evaluate("document.querySelector('#wiki-host').hidden&&document.querySelector('#open-projects').getAttribute('aria-selected')==='true'"),'WIKI navigation respects the editor’s leave protection');
    await pointerClick(link);
    assert.equal(await evaluate('window.jumpConfirms'),2,'the A link and the WIKI tab each consult the same discard guard once');
    assert.deepEqual(await workspaceStored(),before,'rejecting the jump never changes stored data or its camera');
    await openEditor();
    assert.equal(await evaluate(`document.querySelector('${comment}').value`),'不提交的评论');
    await click(closeEditor);await evaluate('window.jumpConsent=true');
    await pointerClick('.project-focus-project-card .node-secondary');
    assert.equal(await evaluate('window.jumpConfirms'),3,'accepting the jump from the subtitle prompts once');
  }finally{await evaluate("window.confirm=window.jumpOriginalConfirm;delete window.jumpOriginalConfirm;delete window.jumpConsent;delete window.jumpConfirms");}
  const centered=()=>evaluate(`(()=>{
    const node=document.querySelector('${target}'),a=node?.getBoundingClientRect(),v=document.querySelector('#viewport').getBoundingClientRect();
    return !!a&&node===document.activeElement&&node.classList.contains('selected')&&document.querySelectorAll('#nodes .selected').length===1&&document.querySelector('#customer-story-tab').getAttribute('aria-selected')==='true'&&Math.abs(a.left+a.width/2-v.left-v.width/2)<1.5&&Math.abs(a.top+a.height/2-v.top-v.height/2)<1.5&&Math.abs(new DOMMatrix(getComputedStyle(document.querySelector('#world')).transform).a-.78)<.001;
  })()`);
  assert(await centered(),'Story selects, focuses and centers the exact target without changing zoom');
  assert.deepEqual(await workspaceStored(),before,'navigating to Story never writes the temporary folds or camera');
  assert.deepEqual(await evaluate(`['jump-short','jump-long','jump-target'].map(id=>document.querySelector('[data-collapse="'+id+'"]').getAttribute('aria-expanded'))`),['true','false','false'],'only the necessary parent opens in this view');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await pointerClick('#open-projects');
  assert(await evaluate(`(()=>{const button=document.querySelector('${link}');button.focus();return document.activeElement===button;})()`),'the Story link can receive keyboard focus');
  const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
  await send('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r',unmodifiedText:'\r'});
  await send('Input.dispatchKeyEvent',{type:'keyUp',...enter});
  assert(await centered(),'keyboard activation also centers the already-visible target');
  assert(await evaluate(`(()=>{const node=document.querySelector('${target}'),r=node.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('.node')===node;})()`),'the narrow inspector does not cover the target');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  await reload(JSON.stringify(original));
}
async function checkSharedTracks(){
  console.log('Track header: Story node cards, drag-to-primary, badge ownership and date clears');
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  const [a,b,c,contained,indirect,manual,single,pair]=customer.graph.nodes.slice(1,9),template=customer.graph.nodes[0];
  customer.graph.nodes=[a,b,c,contained,indirect,manual,single,pair];
  customer.graph.edges=[
    {id:'dash-out',source:a.id,target:b.id,type:'owns'},
    {id:'dash-only-in',source:c.id,target:a.id,type:'resolves'},
    {id:'solid-only',source:a.id,target:contained.id,type:'contains'},
    {id:'dash-indirect',source:b.id,target:indirect.id,type:'relates'}
  ];
  const comment={id:'shared-comment',text:'换主后仍是同一条评论',createdAt:'2026-11-18T00:00:00.000Z',updatedAt:'2026-11-18T00:00:00.000Z'};
  Object.assign(a,{title:'原主节点',isProject:true,status:'待客户确认',workPackages:[
    {id:'shared-lane',name:'原事项',date:'',detail:''},
    {id:'shared-card',parentId:'shared-lane',name:'保留工作卡',date:'2000-01-01',endDate:'2000-01-02',detail:'旧内容',columnId:'review',progress:'in-progress',comments:[comment]}
  ],boardColumns:[...a.boardColumns,{id:'review',name:'原有审核列',order:3,color:'#0078D4'}]});
  Object.assign(b,{title:'同名节点',subtitle:'保留它自己停用的工作项',isProject:false,status:'有风险',width:248,leftColor:'#0078D4',highlighted:true,highlightColor:'#FF5C39',workPackages:[
    {id:'shared-lane',name:'另一个停用事项',date:'',detail:'不可覆盖'}
  ]});
  Object.assign(c,{title:'同名节点',subtitle:'已经主挂另一条',isProject:true,status:'已完成',workPackages:[{id:'separate-lane',name:'独立事项',date:'',detail:''}]});
  for(const node of customer.graph.nodes){node.collapsed=false;if(node!==a&&node!==c)node.isProject=false;}
  customer.events=[{id:'reference-paused-track',title:'Track history',type:'event',date:await localBrowserDate(),time:'',
    body:[{type:'workCard',trackId:a.id,cardId:'shared-card',label:'Original work card'}]}];
  customer.viewport={x:65,y:30,zoom:.8};customer.viewInitialized=true;fixture.view='customer';
  fixture.customers.push({id:'track-external-customer',name:'独立工作区空间',graph:{version:1,nodes:[{...template,id:'foreign-link-only',title:'不应出现在关联选择中'}],edges:[]},knowMeCards:[],viewport:{x:30,y:30,zoom:1},viewInitialized:true});
  await reload(JSON.stringify(fixture));await sleep(250);
  const sourceBoard=`[data-project="${a.id}"]`,targetBoard=`[data-project="${b.id}"]`,active=`.project-focus-project-tabs [data-project-id="${a.id}"]`;
  const storyLink=id=>`[data-focus-action="open-story-node"][data-story-node-id="${id}"]`;
  const candidate=id=>`[data-primary-candidate-id="${id}"]`;
  const promote=id=>nativeDrop(`${candidate(id)} .node-secondary`,'.project-focus-primary-node');
  const node=async id=>(await stored()).nodes.find(n=>n.id===id);
  const board=async()=>(await stored()).tracks?.find(track=>track.id===a.id);
  const dormant=await node(b.id),other=await node(c.id),unrelated=(await workspaceStored()).customers.find(item=>item.id==='track-external-customer');
  const originalBoard={workPackages:(await node(a.id)).workPackages,boardColumns:(await node(a.id)).boardColumns,status:a.status};
  const primary=()=>evaluate("document.querySelector('.project-focus-primary-node [data-story-node-id]')?.dataset.storyNodeId");
  const neighbors=()=>evaluate("Array.from(document.querySelectorAll('.project-focus-story-links [data-focus-action=\"open-story-node\"]'),button=>button.dataset.storyNodeId)");
  async function removeStoryEdge(id){
    await click(`#node-relations [data-edge="${id}"]`);
    await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await pointerClick('#confirm-yes');
    await poll(async()=>!(await stored()).edges.some(edge=>edge.id===id));
  }
  await pointerClick(sourceBoard);
  assert.equal(await primary(),a.id);
  assert.deepEqual(await neighbors(),[b.id,c.id],'direct dashed links include both directions once, excluding solid, indirect and other-customer nodes');
  assert.equal(await evaluate("document.querySelector('[data-focus-action=\"set-primary-story-node\"],[data-focus-action=\"toggle-story-link-picker\"],[data-focus-link-form]')"),null,'the header has neither a Make primary button nor a relationship editor');
  assert(await evaluate(`!!document.querySelector('${storyLink(c.id)}')&&!document.querySelector('${candidate(c.id)}')`),'another Track primary stays clickable but is not draggable');
  assert(await evaluate(`(()=>{
    const card=document.querySelector('${candidate(b.id)}'),primary=document.querySelector('.project-focus-primary-node .node');
    const styles=el=>{const s=getComputedStyle(el);return [s.borderTopLeftRadius,s.borderLeftWidth,s.backgroundColor]};
    return card?.draggable&&card.getBoundingClientRect().width===248&&card.querySelector('h3').textContent==='同名节点'&&card.querySelector('.node-secondary').textContent==='保留它自己停用的工作项'
      &&getComputedStyle(card).borderLeftColor==='rgb(0, 120, 212)'&&getComputedStyle(card.querySelector('.project-focus-bookmark')).backgroundColor==='rgb(255, 92, 57)'&&JSON.stringify(styles(primary))===JSON.stringify(styles(card));
  })()`),'the dashed neighbor uses the same card style and retains its real width, two-layer content, color and bookmark');
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('en')})()");
  const topControls=()=>evaluate(`(()=>{
    const first=document.querySelector('.project-focus-primary-label'),links=document.querySelector('.project-focus-link-label:not(.project-focus-primary-label)');
    return [first.textContent.trim(),links.textContent.trim()];
  })()`);
  assert.deepEqual(await topControls(),['Primary','Dashed connections']);
  assert(await evaluate(`!!document.querySelector('.project-focus-project-tabs [data-project-id="${c.id}"]')&&!document.querySelector('#project-focus-host [data-focus-action="show-completed"]')`),'completed Tracks are always visible without a filter');
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('zh')})()");
  await pointerClick(storyLink(c.id));
  assert.equal(await evaluate("document.querySelector('#nodes .selected').dataset.id"),c.id,'same-title neighbors jump by their actual IDs');
  await click(`[data-id="${a.id}"] h3`);
  await fill('#edge-form [name="type"]','supports');await fill('#edge-form [name="target"]',single.id);
  const singleEdge=await poll(async()=>(await stored()).edges.find(edge=>edge.source===a.id&&edge.target===single.id&&edge.type==='supports'));
  await pointerClick(`[data-id="${pair.id}"] h3`,1,2);
  await fill('#batch-pair-form [name="type"]','owns');await fill('#batch-pair-form [name="direction"]','in');
  await click('#batch-pair-form button[type="submit"]');
  assert((await stored()).edges.some(edge=>edge.source===pair.id&&edge.target===a.id&&edge.type==='owns'));
  await pointerClick(sourceBoard);
  assert.deepEqual(await neighbors(),[b.id,c.id,single.id,pair.id],'single and Ctrl-pair Story saves both appear when Track reopens');
  await writeFile(resolve('artifacts','tracks-primary-cards-desktop.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert(await evaluate(`(()=>{
    const heading=document.querySelector('.project-focus-heading'),bounds=heading.getBoundingClientRect(),cards=[...heading.querySelectorAll('.project-focus-story-links .node')];
    return cards.length===4&&cards.every(card=>{const r=card.getBoundingClientRect();return r.width>0&&r.left>=bounds.left&&r.right<=bounds.right&&r.right<=innerWidth})&&document.documentElement.scrollWidth<=innerWidth;
  })()`),'multiple same-format cards stay inside the 390px customer frame');
  await writeFile(resolve('artifacts','tracks-primary-cards-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await evaluate(`document.querySelector(${JSON.stringify(storyLink(pair.id))}).scrollIntoView({block:'end'})`);
  assert(await evaluate(`(()=>{const card=document.querySelector('${storyLink(pair.id)}'),r=card.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===card;})()`),'the last dashed card can be reached by scrolling the mobile header');
  await evaluate("document.querySelector('.project-focus-heading').scrollTop=0");
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  await pointerClick('#customer-story-tab');await removeStoryEdge(singleEdge.id);
  await pointerClick(sourceBoard);assert.deepEqual(await neighbors(),[b.id,c.id,pair.id]);
  await pointerClick('#customer-story-tab');await pointerClick('#undo');await pointerClick(sourceBoard);
  assert.deepEqual(await neighbors(),[b.id,c.id,single.id,pair.id],'undoing the Story deletion restores the displayed neighbor');
  await pointerClick('#customer-story-tab');await reload();await pointerClick(sourceBoard);
  assert.deepEqual(await neighbors(),[b.id,c.id,single.id,pair.id],'reload does not read a stale Track link cache');
  assert.equal(await board(),undefined,'viewing existing relationships never migrates or writes a separate Track link record');
  const card='[data-focus-id="shared-card"]',editCard=`${card} [data-focus-action="detail"]`,closeEditor='[data-focus-action="editor-close"]',commentField='.project-focus-detail-form [name="comment"]';
  await assertExpandedWorkCard('shared-card','review');
  assert.deepEqual(await workCardOverdue('shared-card'),{text:'已过期',interactive:false},'past End shows a non-interactive reminder in a custom status column');
  await click(editCard);await fill(commentField,'同一事项的未提交草稿');await click(closeEditor);
  const beforePromotion=await stored();
  await evaluate("window.sharedWrite=Storage.prototype.setItem;window.sharedAttempts=0;window.rejectShared=true;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1'){window.sharedAttempts++;if(window.rejectShared)throw new DOMException('shared quota','QuotaExceededError');}return window.sharedWrite.call(this,k,v)}");
  try{
    await promote(b.id);
    assert.equal(await primary(),a.id);
    assert.equal(await evaluate('window.sharedAttempts'),1);
    assert.deepEqual(await stored(),beforePromotion,'failed promotion leaves owner, links and both boards unchanged');
    await evaluate("window.rejectShared=false;window.sharedAttempts=0;window.sharedScroll=document.querySelector('.project-focus-scroll')");
    await promote(b.id);
    assert.equal(await evaluate('window.sharedAttempts'),1,'promotion writes exactly once');
    assert(await evaluate(`document.querySelector('${active}').getAttribute('aria-current')==='true'&&window.sharedScroll===document.querySelector('.project-focus-scroll')`),'the same Track tab and scrolling board remain mounted after promotion');
  }finally{await evaluate("Storage.prototype.setItem=window.sharedWrite;delete window.sharedWrite;delete window.sharedAttempts;delete window.rejectShared;delete window.sharedScroll");}
  assert.equal(await primary(),b.id);
  assert.deepEqual(await board(),{id:a.id,primaryNodeId:b.id,...originalBoard});
  assert.deepEqual((await stored()).edges,beforePromotion.edges,'promoting the new primary never edits Story edges');
  assert.deepEqual(await node(b.id),{...dormant,isProject:true});
  assert.deepEqual(await node(c.id),other);
  assert.deepEqual(await neighbors(),[a.id,indirect.id],'the list is recomputed from the new primary, not preserved from the old board');
  await click(editCard);
  assert.equal(await evaluate(`document.querySelector('${commentField}').value`),'同一事项的未提交草稿','switching primary preserves unsubmitted comments for the same Track ID');
  await fill(commentField,'');await click(closeEditor);
  await pointerClick(storyLink(a.id));
  assert.equal(await evaluate("document.querySelector('#nodes .selected').dataset.id"),a.id);
  const badges=()=>evaluate("Array.from(document.querySelectorAll('#nodes .project-badge'),badge=>badge.dataset.project)");
  assert.deepEqual(await badges(),[b.id,c.id],'only each Track’s own primary shows a badge, never ordinary dashed neighbors');
  await pointerClick('#undo');
  assert.deepEqual(await stored(),beforePromotion,'one undo restores the old primary without writing any relationship');
  assert.deepEqual(await badges(),[a.id,c.id]);
  await pointerClick(sourceBoard);
  await evaluate(`document.querySelector('${storyLink(b.id)}').focus()`);await key('ArrowUp',1);
  assert.equal(await primary(),b.id,'the keyboard can promote a candidate without a visible Make primary action');
  await pointerClick(storyLink(b.id));
  const protectedGraph=await stored();
  await pointerClick('#node-form [name="isProject"]');
  assert(await evaluate(`!document.querySelector('#node-form [name="isProject"]').checked&&document.querySelector('#node-track-state strong').textContent==='事项已暂停 · 1'&&!document.querySelector(${JSON.stringify(targetBoard)})`));
  assert.deepEqual((await stored()).tracks,protectedGraph.tracks,'pausing a shared primary keeps its independent record');
  await pointerClick('#delete-node');
  assert.equal(await evaluate("document.querySelector('#confirm-dialog').open"),false);
  await click('#wiki-tab');
  await poll(()=>evaluate("!!document.querySelector('#wiki-host [data-wiki-page=reference-paused-track]')"));
  await evaluate("document.querySelector('#wiki-host [data-wiki-page=reference-paused-track]').click()");
  const pausedReference=await poll(()=>evaluate("document.querySelector('#wiki-host .wiki-markdown .wiki-paused')?.textContent"));
  assert.equal(pausedReference,'已暂停','a legacy Event card reference, now a tagged WIKI page, keeps the pause label');
  await click('#customer-story-tab');
  await poll(()=>evaluate("!document.querySelector('.workspace').hidden"));
  await pointerClick('#node-form [name="isProject"]');
  assert.deepEqual(await stored(),protectedGraph,'resuming reuses the same shared Track and primary');
  await pointerClick(targetBoard);
  assert.equal(await primary(),b.id);assert(await evaluate(`document.querySelector('${active}').getAttribute('aria-current')==='true'`));
  await click(editCard);
  await fill('.project-focus-detail-form [name="detail"]','换主后编辑同一看板');
  await click(closeEditor);
  assert.equal((await board()).workPackages.find(item=>item.id==='shared-card').detail,'换主后编辑同一看板');
  assert.deepEqual((await board()).workPackages.find(item=>item.id==='shared-card').comments,[comment]);
  assert.deepEqual(await node(b.id),{...dormant,isProject:true},'editing the shared board never touches the target’s inactive work packages');
  const clearDate=name=>`.project-focus-item-dialog [data-focus-action="clear-date"][data-date-field="${name}"]`;
  const dateValues=()=>evaluate("[...document.querySelectorAll('.project-focus-item-dialog input[type=\"date\"]')].map(input=>input.value)");
  const savedCard=async()=>(await board()).workPackages.find(item=>item.id==='shared-card');
  await click(editCard);
  const originalDates=await savedCard();
  await evaluate("window.dateSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('clear-date quota','QuotaExceededError');return window.dateSetItem.call(this,k,v)}");
  try{
    await pointerClick(clearDate('date'));
    await poll(()=>evaluate("!!document.querySelector('.project-focus-item-dialog .project-focus-dialog-error:not([hidden])')"));
    assert.deepEqual(await savedCard(),originalDates,'a failed clear keeps both dates and the work card persisted');
    assert.deepEqual(await dateValues(),['',originalDates.endDate],'the failed clear leaves the requested blank field available to retry');
  }finally{await evaluate("Storage.prototype.setItem=window.dateSetItem;delete window.dateSetItem");}
  await pointerClick(closeEditor);await poll(async()=>(await savedCard()).date==='');
  assert.deepEqual(await savedCard(),{...originalDates,date:''},'clearing Start changes only Start');
  await click(editCard);
  await fill('.project-focus-item-dialog [name="date"]',originalDates.date);
  await click(closeEditor);await poll(async()=>(await savedCard()).date===originalDates.date);
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('en')})()");
  assert.deepEqual(await workCardOverdue('shared-card'),{text:'Overdue',interactive:false});
  await click(editCard);
  await checkFocusDateIcons();
  await writeFile(resolve('artifacts','tracks-clear-dates-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await pointerClick(clearDate('endDate'));
  await poll(async()=>(await savedCard()).endDate==='');
  assert.deepEqual(await savedCard(),{...originalDates,endDate:''},'clearing End preserves Start, progress, column, comments and content');
  await pointerClick(closeEditor);
  assert.equal(await workCardOverdue('shared-card'),null,'clearing End removes the reminder immediately');
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('zh')})()");
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  await pointerClick(storyLink(b.id));
  const persisted=await board();
  await removeStoryEdge('dash-out');
  assert.deepEqual(await board(),persisted,'removing the connection used for promotion does not affect the current primary or board');
  await reload();await pointerClick(targetBoard);
  assert.deepEqual(await board(),persisted);assert.equal(await primary(),b.id);assert.deepEqual(await neighbors(),[indirect.id]);
  await click(editCard);assert.deepEqual(await dateValues(),[originalDates.date,''],'refresh preserves the cleared date and its independent companion');await click(closeEditor);
  const download=resolve(profile,'shared-track-download');await mkdir(download,{recursive:true});
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:download});
  await click('#export');
  const filename=resolve(download,`Story-全部数据备份-${new Date().toISOString().slice(0,10)}.json`);
  const backup=await poll(async()=>{try{return await readFile(filename,'utf8');}catch(error){if(error.code==='ENOENT')return null;throw error;}});
  const oldManualBackup=JSON.parse(backup),exportedGraph=oldManualBackup.customers.find(item=>item.id===customer.id).graph;
  assert.deepEqual(exportedGraph.tracks,[persisted]);
  exportedGraph.tracks[0].nodeIds=[a.id,b.id,c.id,manual.id];
  await importFile(JSON.stringify(oldManualBackup));await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(async()=>(await stored()).tracks?.[0]?.primaryNodeId===b.id);
  assert.deepEqual(await board(),{...persisted,nodeIds:exportedGraph.tracks[0].nodeIds},'old backups keep their primary, comments, dates and board identity');
  assert.deepEqual((await stored()).edges,exportedGraph.edges,'old manual references are not turned into Story edges');
  await pointerClick(targetBoard);assert.deepEqual(await neighbors(),[indirect.id],'historical manual links do not appear in Track or become primary candidates');
  assert.equal(await evaluate(`document.querySelector('${candidate(manual.id)}')`),null);
  await pointerClick(storyLink(indirect.id));await removeStoryEdge('dash-indirect');await click(targetBoard);
  assert.equal(await primary(),b.id);
  assert.equal(await evaluate("document.querySelector('.project-focus-story-links')"),null,'the dashed section disappears when the last actual neighbor is removed, even with old manual references');
  assert.deepEqual((await workspaceStored()).customers.find(item=>item.id===unrelated.id),unrelated);
  await pointerClick('#home-button');await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
  assert.equal(await evaluate("document.querySelector('[data-home-count=tracks]').textContent"),'2','HOME counts shared boards once, independent of linked node count');
  await reload(JSON.stringify(original));
}
async function checkTrackLaneTransfer(){
  console.log('Track transfer: all destinations, complete subtree, comment drafts and one undo');
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  const graph=customer.graph,[source,host,alternate,full]=graph.nodes.slice(1,5),targetId='completed-target-track';
  const moveId='transfer-root',childId='transfer-child',deepId='transfer-deep',stayId='source-only',existingId='destination-existing';
  const item=(id,name,parentId=null,extra={})=>({id,name,parentId,date:'',detail:'',...extra});
  const history={id:'transfer-comment',text:'工作卡原评论',createdAt:'2026-04-04T08:00:00.000Z',updatedAt:'2026-04-05T08:00:00.000Z'};
  const review={id:'transfer-review',name:'业务验收',order:3,color:'#0078D4'};
  source.workPackages=[
    item(stayId,'保留在来源的事项',null,{order:1}),
    item(moveId,'需要转移的 B',stayId,{order:2,boardRole:'lane',width:288,detail:'保留说明'}),
    item(childId,'业务验收工作',moveId,{date:'2026-04-04',endDate:'2026-04-08',columnId:review.id,order:1,detail:'保留正文',width:248,progress:'in-progress',tags:['试点'],comments:[history]}),
    item(deepId,'更深的工作卡',childId,{date:'2026-04-07',endDate:'2026-04-09',columnId:'done',order:2,progress:'completed'})
  ];
  source.boardColumns=[...source.boardColumns,review,{id:'transfer-unused',name:'未用列不能带走',order:4,color:'#F4364C'}];
  source.title='来源事项';source.status='进行中';
  host.title=alternate.title='同名目标';host.subtitle=alternate.subtitle='同一标题和副标题';
  host.workPackages=[item(moveId,'停用的独立工作项')];
  alternate.workPackages=[item('alternate-item','同名但不是目标')];
  full.title='容量已满';full.workPackages=Array.from({length:99},(_,i)=>item(`full-${i}`,`已存 ${i}`));
  graph.nodes=[source,host,alternate,full];
  graph.nodes.forEach(node=>{node.isProject=true;node.collapsed=false;});
  graph.edges=[{id:'unchanged-story-edge',source:source.id,target:host.id,type:'supports',order:0}];
  graph.version=2;
  graph.tracks=[{id:targetId,primaryNodeId:host.id,status:'已完成',boardColumns:host.boardColumns.map(column=>column.id==='done'?{...column,name:'已交付'}:column),workPackages:[item(existingId,'目标原有事项',null,{order:8})]}];
  fixture.view='customer';customer.viewport={x:65,y:30,zoom:.8};customer.viewInitialized=true;
  fixture.customers.push({...customer,id:'transfer-outside-customer',name:'其他工作区',graph:{version:1,edges:[],nodes:[{...structuredClone(source),id:'outside-track',workPackages:[]}]},knowMeCards:[]});
  await reload(JSON.stringify(fixture));await sleep(250);
  const otherCustomer=(await workspaceStored()).customers.find(c=>c.id==='transfer-outside-customer');
  const snapshot=await stored();
  const oldSource=snapshot.nodes.find(node=>node.id===source.id),oldTarget=snapshot.tracks[0],oldHost=snapshot.nodes.find(node=>node.id===host.id);
  const tab=id=>`.project-focus-project-tabs [data-project-id="${id}"]`;
  const allTracks='.project-focus-project-tabs [data-focus-action="show-track-summary"]';
  const currentTrack=()=>evaluate("document.querySelector('.project-focus-project-tabs [data-project-id][aria-current=\"true\"]')?.dataset.projectId");
  const action=name=>`.project-focus-item-dialog [data-focus-action="${name}"]`;
  const move=action('transfer-track-item'),cancel=action('cancel-track-transfer'),close=action('editor-close');
  const choose=id=>`${action('transfer-track-item-to')}[data-target-track-id="${id}"]`;
  const form='.project-focus-detail-form',comment=`${form} [name="comment"]`,picker='.project-focus-track-transfer';
  const edit=id=>click(`[data-focus-id="${id}"] [data-focus-action="detail"]`);
  const leaveDraft=async(id,value)=>{await edit(id);await fill(comment,value);await click(close);};
  const takeDraft=async(id,value)=>{
    await edit(id);assert.equal(await evaluate(`document.querySelector('${comment}').value`),value);
    await fill(comment,'');await click(close);
  };
  await pointerClick(`[data-project="${source.id}"]`);
  assert.equal(await currentTrack(),source.id);
  assert(await evaluate(`(()=>{const overview=document.querySelector('${allTracks}');return overview===overview?.parentElement.firstElementChild&&!overview.hasAttribute('data-project-id');})()`),'ALL is first without impersonating a Track');
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.project-focus-project-tabs button[data-project-id]'),button=>button.dataset.projectId)"),[source.id,targetId,alternate.id,full.id]);
  assert.equal(await evaluate("document.querySelector('#project-focus-host [data-focus-action=\"show-completed\"],.project-focus-completed-toggle')"),null);
  await edit(childId);assert.equal(await evaluate(`document.querySelector('${move}')`),null,'C editing has no whole-Sprint transfer action');
  await fill(comment,'深层工作草稿');await click(close);
  const beforeOverview=await workspaceStored();
  await pointerClick(allTracks);
  assert.equal(await currentTrack(),undefined,'the overview opens without activating a real Track');
  const overviewOpen=id=>`.project-focus-summary-open[data-project-id="${id}"]`;
  const overviewCard=(id,expression)=>evaluate(`(()=>{const card=document.querySelector('${overviewOpen(id)}').closest('li');return ${expression};})()`);
  assert.deepEqual(await overviewCard(source.id,"Object.fromEntries([...card.querySelectorAll('[data-summary-count]')].map(cell=>[cell.dataset.summaryCount,Number(cell.textContent)]))"),
    {todo:0,doing:0,done:1,'transfer-review':1,'transfer-unused':0},'the source card counts C cards, including custom columns, not B lanes or updates');
  assert.equal(await overviewCard(full.id,"card.querySelector('.project-focus-summary-bar')"),null,'a board with only B lanes has no colored distribution');
  for (const id of [targetId,alternate.id]) {
    assert.match(await evaluate(`document.querySelector('${overviewOpen(id)}').getAttribute('aria-label')`),new RegExp(`${id}$`),'identical names and subtitles still have distinguishable quick links');
    await pointerClick(overviewOpen(id));assert.equal(await currentTrack(),id);
    await pointerClick(allTracks);
  }
  await pointerClick(overviewOpen(source.id));assert.equal(await currentTrack(),source.id);
  assert.deepEqual(await workspaceStored(),beforeOverview,'viewing the overview and returning do not write');
  await edit(childId);assert.equal(await evaluate(`document.querySelector('${comment}').value`),'深层工作草稿','switching through ALL keeps the unsubmitted update in its Track');
  await click(close);
  await leaveDraft(stayId,'留在源板的草稿');
  await edit(moveId);
  assert(await evaluate(`(()=>{
    const status=document.querySelector('${form} [data-focus-save-status]'),button=document.querySelector('${move}'),s=status.getBoundingClientRect(),b=button.getBoundingClientRect();
    return button.type==='button'&&!!button.getAttribute('aria-label')&&status.nextElementSibling.firstElementChild===button&&b.left>=s.right&&Math.abs((b.top+b.bottom-s.top-s.bottom)/2)<1;
  })()`),'the saved B editor places its accessible transfer arrow immediately after Autosaved');
  const trackChipLocale=await evaluate("document.documentElement.lang.startsWith('en')?'en':'zh'");
  for (const locale of ['zh','en']) {
    await evaluate(`import('/src/i18n.js').then(module=>module.setLocale(${JSON.stringify(locale)}))`);
    for (const width of [1440,768,390]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
      const labels=locale==='zh'?['已保存','已自动保存']:['Saved','Autosaved'];
      await poll(()=>evaluate(`${JSON.stringify(labels)}.includes(document.querySelector('${form} [data-focus-save-status]')?.getAttribute('aria-label'))`));
      const chip=await evaluate(`(()=>{const chip=document.querySelector('${form} [data-focus-save-status]'),r=chip.getBoundingClientRect(),message=chip.querySelector('.save-state-message').getBoundingClientRect();
        return {chip:chip.classList.contains('save-chip'),state:chip.dataset.state,role:chip.getAttribute('role'),labelIsText:chip.getAttribute('aria-label')===chip.textContent.trim(),icons:[...chip.querySelectorAll('[data-save-icon]')].filter(icon=>getComputedStyle(icon).display!=='none').map(icon=>icon.dataset.saveIcon),size:[Math.round(r.width),Math.round(r.height)],inView:r.left>=0&&r.right<=innerWidth,messageHidden:message.width<=1}})()`);
      assert.deepEqual(chip,{chip:true,state:'saved',role:'status',labelIsText:true,icons:['saved'],size:[24,24],inView:true,messageHidden:true},`the Track editor shows the saved icon chip instead of text (${locale} ${width})`);
    }
  }
  await evaluate(`import('/src/i18n.js').then(module=>module.setLocale(${JSON.stringify(trackChipLocale)}))`);
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  {
    const trackChip=`document.querySelector('${form} [data-focus-save-status]')`;
    const trackName=await evaluate(`document.querySelector('${form} [name="name"]').value`);
    await evaluate("window.trackChipSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('track quota','QuotaExceededError');return window.trackChipSetItem.call(this,k,v)}");
    try{
      await fill(`${form} [name="name"]`,`${trackName} 失败`);
      await poll(()=>evaluate(`${trackChip}.dataset.state==='error'`));
      assert.deepEqual(await evaluate(`(()=>{const chip=${trackChip};return {icons:[...chip.querySelectorAll('[data-save-icon]')].filter(icon=>getComputedStyle(icon).display!=='none').map(icon=>icon.dataset.saveIcon),label:chip.getAttribute('aria-label'),header:document.querySelector('#save-state').dataset.state,name:document.querySelector('${form} [name="name"]').value}})()`),
        {icons:['error'],label:trackChipLocale==='en'?'⚠ Edits not saved yet · don’t refresh':'⚠ 修改还没存上 · 别刷新',header:'error',name:`${trackName} 失败`},'a rejected Track save shows the red error chip and keeps the edit');
      assert.equal(await evaluate(`${trackChip}.querySelector('.save-state-message').textContent.trim()`),trackChipLocale==='en'?'⚠ Edits not saved yet · don’t refresh':'⚠ 修改还没存上 · 别刷新','the Track error tooltip says the save failed');
      // The error tooltip stays whole inside the viewport on hover and keyboard focus.
      const trackTip=`(()=>{const c=${trackChip},t=c.querySelector('.save-state-message'),r=t.getBoundingClientRect(),w=document.documentElement.clientWidth;
        const points=[[r.left+6,r.top+6],[r.right-6,r.top+6],[r.left+6,r.bottom-6],[r.right-6,r.bottom-6],[(r.left+r.right)/2,(r.top+r.bottom)/2]];
        return {state:c.dataset.state,inside:r.width>40&&r.left>=-0.5&&r.right<=w+0.5&&r.top>=-0.5&&r.bottom<=innerHeight+0.5,visible:points.every(([x,y])=>t.contains(document.elementFromPoint(x,y))),hit:points.map(([x,y])=>document.elementFromPoint(x,y)).filter(e=>!t.contains(e)).map(e=>(e?.tagName||'')+'.'+(e?.className||'')),text:t.textContent.trim(),box:[r.left,r.right,r.top,r.bottom].map(Math.round)}})()`;
      await evaluate("document.getElementById('toast').style.visibility='hidden'");
      for (const locale of ['zh','en']) {
        await evaluate(`import('/src/i18n.js').then(module=>module.setLocale(${JSON.stringify(locale)}))`);
        const failedText=locale==='en'?'⚠ Edits not saved yet · don’t refresh':'⚠ 修改还没存上 · 别刷新';
        for (const width of [1440,768,390]) {
          await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
          await poll(()=>evaluate(`${trackChip}.getAttribute('aria-label')===${JSON.stringify(failedText)}`));
          await evaluate(`${trackChip}.scrollIntoView({block:'center'})`);
          const center=await evaluate(`(()=>{const r=${trackChip}.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
          await send('Input.dispatchMouseEvent',{type:'mouseMoved',...center});
          await poll(()=>evaluate(`${trackChip}.matches(':hover')`));await sleep(60);
          const hovered=await evaluate(trackTip);
          await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
          await evaluate(`${trackChip}.focus()`);await sleep(60);
          const focused=await evaluate(trackTip);
          await evaluate(`${trackChip}.blur();document.querySelector('${form} [name="name"]').focus()`);
          if(process.env.UDON_TIP_LOG)console.log('track tip',locale,width,JSON.stringify(hovered.box),JSON.stringify(focused.box));
          for(const [how,got] of [['hover',hovered],['focus',focused]])
            assert.deepEqual({state:got.state,inside:got.inside,visible:got.visible,text:got.text},{state:'error',inside:true,visible:true,text:failedText},`the Track error tooltip fits on ${how} (${locale} ${width}): ${JSON.stringify(got)}`);
        }
      }
      await evaluate(`import('/src/i18n.js').then(module=>module.setLocale(${JSON.stringify(trackChipLocale)}))`);
      await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
      await evaluate("document.getElementById('toast').style.visibility=''");
      // Typing on without moving focus keeps the red chip until a save really starts.
      await evaluate(`window.trackChipStates=[];window.trackChipObserver=new MutationObserver(records=>{for(const r of records)window.trackChipStates.push(r.oldValue)});window.trackChipObserver.observe(${trackChip},{attributes:true,attributeOldValue:true,attributeFilter:['data-state']})`);
      await fill(`${form} [name="name"]`,`${trackName} 失败继续`);
      for(let i=0;i<12;i++){assert.equal(await evaluate(`${trackChip}.dataset.state`),'error','the Track chip stays red while typing after a failed save');await sleep(100);}
      assert.ok(!(await evaluate('window.trackChipStates')).some(state=>state==='draft'||state==='saved'),'no grey draft flash after a failed Track save');
      await evaluate("window.trackChipStates=[];window.trackChipWrites=0;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')window.trackChipWrites++;return window.trackChipSetItem.call(this,k,v)}");
      await fill(`${form} [name="name"]`,`${trackName} 恢复`);
      await poll(()=>evaluate(`${trackChip}.dataset.state==='saved'`));
      const recovered=await evaluate(`(()=>{const states=[...window.trackChipStates,...window.trackChipObserver.takeRecords().map(r=>r.oldValue)].concat(${trackChip}.dataset.state).filter((state,i,all)=>state!==all[i-1]);window.trackChipObserver.disconnect();return {states,writes:window.trackChipWrites,name:document.querySelector('${form} [name="name"]').value}})()`);
      assert.deepEqual(recovered,{states:['error','saving','saved'],writes:1,name:`${trackName} 恢复`},'after a failed Track save the chip waits in red, then saving, then saved, with one write and no lost input');
    }finally{await evaluate("window.trackChipObserver?.disconnect();Storage.prototype.setItem=window.trackChipSetItem;delete window.trackChipSetItem");}
    await fill(`${form} [name="name"]`,trackName);
    await poll(()=>evaluate(`${trackChip}.dataset.state==='saved'`));
  }
  await fill(`${form} [name="name"]`,'   ');
  await pointerClick(move);
  assert.equal(await evaluate(`document.querySelector('${picker}')`),null,'an invalid editor cannot open the transfer chooser');
  await fill(`${form} [name="name"]`,'需要转移的 B');
  await fill(comment,'移动后仍未提交的 B 草稿');
  await evaluate("window.transferOldForm=document.querySelector('.project-focus-detail-form')");
  await pointerClick(move);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('${action('transfer-track-item-to')}'),button=>[button.dataset.targetTrackId,button.disabled])`),[[source.id,true],[targetId,false],[alternate.id,false],[full.id,false]]);
  const captions=await evaluate(`Array.from(document.querySelectorAll('${choose(targetId)},${choose(alternate.id)}'),button=>[button.querySelector('strong').textContent,button.querySelector('small')?.textContent])`);
  assert(captions.every(([title])=>title==='同名目标')&&captions[0][1].includes(targetId)&&captions[1][1].includes(alternate.id),'same-name destinations have distinguishable labels and stable IDs');
  assert.match(await evaluate(`document.querySelector('${choose(targetId)}').textContent`),/已完成/);
  await evaluate("document.querySelector('#toast').hidden=true");
  await writeFile(resolve('artifacts','tracks-transfer-desktop.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await pointerClick(cancel);
  assert(await evaluate(`document.querySelector('${form}')===window.transferOldForm&&!window.transferOldForm.hidden&&document.activeElement===document.querySelector('${move}')`));
  assert.equal(await evaluate(`document.querySelector('${comment}').value`),'移动后仍未提交的 B 草稿');
  assert.deepEqual(await stored(),snapshot,'cancelling never changes either board');
  await pointerClick(move);await key('Escape');
  assert.equal(await evaluate(`document.querySelector('${picker}')`),null,'Escape also returns to the intact editor');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await pointerClick(move);
  assert(await evaluate(`(()=>{const d=document.querySelector('.project-focus-item-dialog'),b=document.querySelector('${choose(targetId)}'),r=b.getBoundingClientRect();return d.open&&r.left>=0&&r.right<=innerWidth&&!b.disabled;})()`),'the completed destination is available in the 390px chooser');
  await writeFile(resolve('artifacts','tracks-transfer-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  const preTransfer=await workspaceStored();
  await evaluate("window.moveSetItem=Storage.prototype.setItem;window.moveWrites=0;window.rejectMove=false;window.moveConfirm=window.confirm;window.moveConfirms=0;window.confirm=()=>{window.moveConfirms++;return false};Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1'){window.moveWrites++;if(window.rejectMove)throw new DOMException('transfer quota','QuotaExceededError');}return window.moveSetItem.call(this,k,v)}");
  try{
    await pointerClick(choose(full.id));
    assert.match(await evaluate(`document.querySelector('${picker} [role="alert"]').textContent`),/100 个工作包/);
    assert.equal(await evaluate('window.moveWrites'),0,'capacity rejection never attempts a write or leaves the chooser');
    assert.deepEqual(await workspaceStored(),preTransfer);
    await evaluate('window.rejectMove=true');await pointerClick(choose(targetId));
    assert.match(await evaluate(`document.querySelector('${picker} [role="alert"]').textContent`),/两个看板均未更改/);
    assert.equal(await currentTrack(),source.id);
    assert.equal(await evaluate('window.moveWrites'),1);
    assert.deepEqual(await workspaceStored(),preTransfer,'quota rejection leaves both boards and their columns unchanged');
    await pointerClick(cancel);
    assert.equal(await evaluate(`document.querySelector('${comment}').value`),'移动后仍未提交的 B 草稿');
    await pointerClick(move);await evaluate('window.rejectMove=false;window.moveWrites=0');
    await pointerClick(choose(targetId));
    assert.equal(await currentTrack(),targetId);
    assert.equal(await evaluate('window.moveWrites'),1,'both boards and missing columns are saved in one write');
    assert.equal(await evaluate('window.moveConfirms'),0,'in-Track transfer never discards or submits unsent comments');
    assert(await evaluate(`document.activeElement?.dataset.focusId==='${moveId}'&&document.activeElement.classList.contains('project-focus-selected')`),'the moved Sprint is selected and focused in the target');
  }finally{await evaluate("Storage.prototype.setItem=window.moveSetItem;window.confirm=window.moveConfirm;delete window.moveSetItem;delete window.moveConfirm;delete window.rejectMove;delete window.moveWrites;delete window.moveConfirms;delete window.transferOldForm");}
  const moved=await stored(),destination=moved.tracks[0];
  assert.deepEqual(moved.edges,snapshot.edges);
  assert.deepEqual(moved.nodes.find(node=>node.id===host.id),oldHost,'the new primary’s inactive timeline is untouched');
  assert.deepEqual(moved.nodes.find(node=>node.id===source.id),{...oldSource,workPackages:oldSource.workPackages.filter(item=>item.id===stayId)});
  assert.deepEqual(moved.nodes.filter(node=>[alternate.id,full.id].includes(node.id)),snapshot.nodes.filter(node=>[alternate.id,full.id].includes(node.id)));
  assert.deepEqual(destination,{...oldTarget,boardColumns:[...oldTarget.boardColumns,review],workPackages:[
    ...oldTarget.workPackages,...oldSource.workPackages.filter(item=>item.id!==stayId).map(item=>item.id===moveId?{...item,parentId:null,order:9}:item)
  ]},'IDs, chains, statuses, old dates, order, tags, widths, comments and only used columns move together');
  await takeDraft(moveId,'移动后仍未提交的 B 草稿');await takeDraft(childId,'深层工作草稿');
  await click(tab(source.id));await takeDraft(stayId,'留在源板的草稿');
  await pointerClick('#customer-story-tab');await pointerClick('#undo');
  assert.deepEqual(await stored(),snapshot,'one undo restores source, destination and appended columns together');
  await pointerClick(`[data-project="${source.id}"]`);
  await edit(moveId);await pointerClick(move);await pointerClick(choose(targetId));
  await pointerClick('#customer-story-tab');await reload();
  assert.deepEqual(await stored(),moved,'the whole transfer remains persisted on refresh');
  assert.deepEqual((await workspaceStored()).customers.find(c=>c.id===otherCustomer.id),otherCustomer);
  await pointerClick(`[data-project="${host.id}"]`);
  assert.equal(await currentTrack(),targetId);assert(await evaluate(`!!document.querySelector('[data-focus-id="${deepId}"]')`));
  await reload(JSON.stringify(original));
}
async function checkTrackOverview(artifactDir){
  console.log('Track ALL: per-board status and distribution, exact jumps, responsive layout and read-only navigation');
  const original=await workspaceStored(), today=await localBrowserDate();
  const columns=DEFAULT_BOARD_COLUMNS.map((column,index)=>({...column,color:['#94A3B8','#2563EB','#0F926E'][index]}));
  const board=(id,title,subtitle,status,sprints,distribution,extraColumns=[])=>{
    const lanes=Array.from({length:sprints},(_,index)=>({id:`${id}-sprint-${index}`,name:`Sprint ${index+1}`,date:'',detail:'',
      boardCollapsed:id==='commerce-online'&&index===0}));
    const cards=distribution.flatMap(([columnId,count,late=0])=>Array.from({length:count},(_,index)=>({
      id:`${id}-${columnId}-${index}`,name:`Work ${columnId} ${index+1}`,parentId:lanes[index%sprints].id,columnId,date:'',detail:'',
      endDate:columnId==='done'||index<late?'2000-01-01':index%2===0?today:''
    })));
    return {id,title,subtitle,status,type:'business',owner:'',detail:'',x:0,y:0,collapsed:false,isProject:true,
      boardColumns:[...columns,...extraColumns],workPackages:[...lanes,...cards]};
  };
  const online=board('commerce-online','Commerce modernization','Digital commerce','进行中',3,
    [['todo',2,1],['doing',3,1],['done',2],['review',1,1]],[{id:'review',name:'业务验收',order:3,color:'#8661C5'}]);
  const store=board('commerce-store',online.title,'Store operations','待客户确认',2,[['todo',3],['doing',1,1],['done',1]]);
  const onboarding=board('onboarding','Customer onboarding','','进行中',2,[['todo',1],['intake',2],['done',1]],
    [{id:'intake',name:'To Do',order:3}]);
  onboarding.boardColumns[0]={...onboarding.boardColumns[0],name:'Ready'};
  onboarding.workPackages[0].progress='completed';
  const data=board('data-primary','Data readiness','','已完成',1,[['done',3]]);
  const paused={...board('paused','Paused support','','进行中',1,[['todo',1],['doing',2,2]]),isProject:false,trackPaused:true};
  const delivery={id:'data-delivery-track',primaryNodeId:data.id,status:data.status,boardColumns:data.boardColumns,workPackages:data.workPackages};
  const current={id:'pine-harbor',name:'Pine Harbor Retail',shortcut:'PH',viewport:{x:30,y:30,zoom:1},viewInitialized:true,
    graph:{version:2,edges:[],nodes:[online,store,onboarding,{...data,status:'有风险',workPackages:[]},paused],tracks:[delivery]}};
  const outside={...current,id:'cedar-hills',name:'Cedar Hills',shortcut:'CH',graph:{version:1,edges:[],
    nodes:[board('outside','Another customer board','','进行中',1,[['todo',3,3]])]}};
  const fixture={version:2,view:'customer',activeCustomerId:current.id,customers:[current,outside]};
  const all='.project-focus-project-tabs [data-focus-action="show-track-summary"]', summary='.project-focus-track-summary', card='.project-focus-summary-card';
  const open=id=>`.project-focus-summary-open[data-project-id="${id}"]`;
  const tab=id=>`.project-focus-project-tabs [data-project-id="${id}"]`;
  const active=id=>`${tab(id)}[aria-current="true"]`;
  const totals=()=>evaluate(`Object.fromEntries([...document.querySelectorAll('${summary} [data-summary-total]')].map(el=>[el.dataset.summaryTotal,Number(el.textContent)]))`);
  const tabStates=()=>evaluate(`Array.from(document.querySelectorAll('.project-focus-project-tabs button'),button=>{
    const name=button.querySelector('.project-focus-project-tab-name')?.getBoundingClientRect();
    const dots=Array.from(button.querySelectorAll('i'),dot=>{
      const box=dot.getBoundingClientRect(),style=getComputedStyle(dot);
      return [style.backgroundColor,box.width,box.height,style.borderRadius,dot.getAttribute('aria-hidden'),!!name&&box.right<=name.left];
    });
    return {id:button.dataset.projectId||'all',label:button.getAttribute('aria-label'),title:button.title,dots};
  })`);
  const green=['rgb(34, 197, 94)',6,6,'50%','true',true], blue=['rgb(37, 99, 235)',6,6,'50%','true',true];
  const expectDots=(tabs,onboardingDot=green)=>assert.deepEqual(tabs.map(({id,dots})=>[id,dots]),[
    ['all',[]],[online.id,[green,blue]],[store.id,[green,blue]],[onboarding.id,[onboardingDot]],[delivery.id,[]]
  ],'the top tabs show only their own markers, green before blue, with neither ALL nor paused boards marked');
  const width=async (width,height,mobile)=>{
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  const geometry=()=>evaluate(`(()=>{
    const scroller=document.querySelector('.project-focus-scroll'),bounds=scroller.getBoundingClientRect();
    const cards=[...document.querySelectorAll('${card}')],buttons=cards.map(card=>card.querySelector('button').getBoundingClientRect());
    return {width:innerWidth,columns:new Set(cards.map(card=>card.getBoundingClientRect().left)).size,
      fits:scroller.scrollWidth===scroller.clientWidth&&buttons.every(rect=>rect.width>0&&rect.left>=bounds.left&&rect.right<=bounds.right),
      minTarget:Math.min(...buttons.map(rect=>rect.height))};
  })()`);
  const screenshot=async suffix=>{
    if(!artifactDir)return;
    await mkdir(artifactDir,{recursive:true});
    await evaluate("document.fonts.ready.then(()=>true)");
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
    await writeFile(resolve(artifactDir,`track-all-overview-${suffix}.png`),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  };
  const tap=async selector=>{
    const point=await rect(selector);
    assert(await evaluate(`document.elementFromPoint(${point.x},${point.y})?.closest(${JSON.stringify(selector)})===document.querySelector(${JSON.stringify(selector)})`),
      `The touch target is visible at ${point.x},${point.y}: ${selector}`);
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...point,radiusX:2,radiusY:2}]});
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  };
  const reveal=selector=>evaluate(`(()=>{
    document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'});
    return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  })()`);
  await width(1280,900,false);
  await reload(JSON.stringify(fixture));
  const before=await workspaceStored();
  await evaluate(`window.overviewWrites=0;window.overviewSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){
    if(this===localStorage&&key==='udon.workspace.v1')window.overviewWrites++;
    return window.overviewSetItem.call(this,key,value);
  }`);
  await pointerClick('#open-projects');await poll(()=>evaluate(`!!document.querySelector('${active(online.id)}')`));
  await pointerClick(all);await poll(()=>evaluate(`!!document.querySelector('${summary} h2')`));
  const chineseTabs=await tabStates();expectDots(chineseTabs);
  assert.deepEqual(chineseTabs.map(({label})=>label),['所有事项概览',
    `切换到项目：${online.title} · 有待办工作卡 · 有进行中的工作卡`,
    `切换到项目：${store.title} · 有待办工作卡 · 有进行中的工作卡`,
    `切换到项目：${onboarding.title} · 有待办工作卡`,`切换到项目：${data.title}（已完成）`]);
  assert.equal(chineseTabs.at(-1).title,`${data.title} · 已完成`);
  assert.deepEqual(await totals(),{tracks:4,cards:20,overdue:4});
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${card}')].map(card=>[
    card.querySelector('button').dataset.projectId,card.querySelector('h3').textContent,card.querySelector('.project-focus-summary-status').textContent,
    card.querySelector('.project-focus-summary-card-counts').textContent
  ])`),[
    [online.id,online.title,'进行中','3 Sprint · 8 张工作卡'],
    [store.id,store.title,'待确认','2 Sprint · 5 张工作卡'],
    [onboarding.id,onboarding.title,'进行中','2 Sprint · 4 张工作卡'],
    [delivery.id,data.title,'已完成','1 Sprint · 3 张工作卡']
  ],'the current customer includes enabled completed boards, excludes paused/outside boards, and uses the board status, not its primary node status');
  assert.deepEqual(await evaluate(`[...document.querySelector('${open(online.id)}').closest('${card}').querySelectorAll('[data-summary-count]')].map(el=>[
    el.dataset.summaryCount,Number(el.textContent),el.previousElementSibling.textContent,el.parentElement.querySelector('i').style.backgroundColor
  ])`),[
    ['todo',2,'待办','rgb(148, 163, 184)'],['doing',3,'进行中','rgb(37, 99, 235)'],['done',2,'已完成','rgb(15, 146, 110)'],['review',1,'业务验收','rgb(134, 97, 197)']
  ]);
  assert(await evaluate(`(()=>{
    const bar=document.querySelector('${open(online.id)}').closest('${card}').querySelector('.project-focus-summary-bar'),w=bar.getBoundingClientRect().width;
    return w>0&&[...bar.children].map((el,i)=>Math.abs(el.getBoundingClientRect().width-w*[2,3,2,1][i]/8)).every(error=>error<1);
  })()`),'the measured colored segments are proportional to work-card counts');
  const desktop=await geometry();
  assert(desktop.width===1280&&desktop.columns===2&&desktop.fits,'desktop overview uses two aligned columns without horizontal overflow');
  await screenshot('desktop');
  await pointerClick(open(store.id));await poll(()=>evaluate(`!!document.querySelector('${active(store.id)}')`));
  assert.equal((await workCardOverdue(`${store.id}-doing-0`)).text,'已过期','summary uses the same overdue logic as the live board');
  const edit=`[data-focus-id="${store.id}-todo-0"] [data-focus-action="detail"]`, comment='.project-focus-detail-form [name="comment"]';
  const close='.project-focus-item-dialog [data-focus-action="editor-close"]';
  await click(edit);await fill(comment,'Unsubmitted store update');await click(close);
  await pointerClick(all);await poll(()=>evaluate(`!!document.querySelector('${open(store.id)}')`));
  await width(390,844,true);
  const mobile=await geometry();
  assert(mobile.width===390&&mobile.columns===1&&mobile.fits&&mobile.minTarget>=44,'390px uses one column with at least 44px touch targets and no horizontal overflow');
  if(artifactDir){
    await width(390,1060,true);await screenshot('390');
    await width(390,844,true);
  }
  await tap(open(online.id));
  await poll(()=>evaluate(`!!document.querySelector('${active(online.id)}')`));
  await pointerClick(all);await poll(()=>evaluate(`!!document.querySelector('${open(delivery.id)}')`));
  await reveal(open(delivery.id));await tap(open(delivery.id));
  await poll(()=>evaluate(`!!document.querySelector('${active(delivery.id)}')`));
  await reveal(all);await pointerClick(all);await poll(()=>evaluate(`!!document.querySelector('${open(store.id)}')`));
  await evaluate("import('/src/i18n.js').then(({setLocale})=>setLocale('en'))");
  const englishTabs=await tabStates();expectDots(englishTabs);
  assert.deepEqual(englishTabs.map(({label})=>label),['All Tracks summary',
    `Switch to project: ${online.title} · Work cards in To Do · Work cards in progress`,
    `Switch to project: ${store.title} · Work cards in To Do · Work cards in progress`,
    `Switch to project: ${onboarding.title} · Work cards in To Do`,`Switch to project: ${data.title} (completed)`]);
  assert.equal(englishTabs.at(-1).title,`${data.title} · Completed`);
  assert.match(await evaluate(`document.querySelector('${open(store.id)}').getAttribute('aria-label')`),/^Open Track: Commerce modernization · Store operations$/);
  assert.equal(await evaluate(`document.querySelector('${open(store.id)}').closest('${card}').querySelector('.project-focus-summary-status').textContent`),'Awaiting confirmation');
  assert((await geometry()).fits,'the longer localized board status does not introduce overflow');
  await evaluate(`document.querySelector('${open(store.id)}').focus()`);await key('Enter');
  await poll(()=>evaluate(`!!document.querySelector('${active(store.id)}')`));
  await click(edit);assert.equal(await evaluate(`document.querySelector('${comment}').value`),'Unsubmitted store update');
  await fill(comment,'');await click(close);
  await pointerClick(all);await poll(()=>evaluate(`!!document.querySelector('${open(delivery.id)}')`));
  await evaluate("import('/src/i18n.js').then(({setLocale})=>setLocale('zh'))");
  assert.equal(await evaluate('window.overviewWrites'),0,'viewing ALL and opening boards never attempts a workspace write');
  assert.deepEqual(await workspaceStored(),before);

  await width(1280,900,false);
  await click(tab(onboarding.id));await poll(()=>evaluate(`!!document.querySelector('${active(onboarding.id)}')`));
  const todoCard=`[data-focus-id="${onboarding.id}-todo-0"]`, folded=`[data-lane-id="${onboarding.id}-sprint-0"]`;
  assert.equal(await evaluate(`document.querySelector('.project-focus-swimlane${folded}.project-focus-lane-collapsed [data-column-id="todo"] .project-focus-count')?.textContent`),'1');
  assert.equal(await evaluate(`!!document.querySelector('${todoCard}')`),false);
  expectDots(await tabStates());
  await click(`.project-focus-swimlane${folded} [data-focus-action="collapse"]`);
  await evaluate(`document.querySelector('${todoCard}').focus({preventScroll:true})`);await key('ArrowRight',1);
  await poll(()=>evaluate(`document.querySelector('${todoCard}')?.closest('.project-focus-cell').dataset.columnId==='doing'`));
  const movedTabs=await tabStates();expectDots(movedTabs,blue);
  assert.equal(movedTabs.find(({id})=>id===onboarding.id).label,`切换到项目：${onboarding.title} · 有进行中的工作卡`);
  assert.equal(await evaluate("document.querySelector('.project-focus-column[data-column-id=intake]').textContent"),'To Do');
  assert.equal(await evaluate('window.overviewWrites'),1,'moving the only built-in To Do card writes once, with no writes for markers or temporary expansion');
  await evaluate('Storage.prototype.setItem=window.overviewSetItem');
  current.graph.nodes.forEach(node=>Object.assign(node,{isProject:false,trackPaused:true}));
  await reload(JSON.stringify(fixture));
  await pointerClick('#open-projects');await poll(()=>evaluate(`!!document.querySelector('${all}')`));
  await pointerClick(all);await poll(()=>evaluate(`!!document.querySelector('${summary} .project-view-empty')`));
  assert.deepEqual(await totals(),{},'ALL with no Tracks shows the same empty state instead of zero totals');
  assert.equal(await evaluate(`document.querySelector('${summary} ${card},${summary} .project-focus-summary-bar,${summary} .project-focus-summary-intro')`),null);
  assert.equal(await evaluate(`document.querySelectorAll('${summary} .track-empty-steps li').length`),3);
  await pointerClick(`${summary} [data-open-story]`);await poll(()=>evaluate("!document.querySelector('.workspace').hidden"));
  await width(1600,1000,false);
  await reload(JSON.stringify(original));
}
async function checkTrackBulkFold(){
  console.log('Track bulk fold: one write, atomic failures, separate Track views and column counts');
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  const [board,other]=customer.graph.nodes.slice(1,3);
  const today=await localBrowserDate();
  const item=(id,parentId,fields={})=>({id,name:`验收 ${id}`,date:'',detail:'',parentId,...fields});
  board.workPackages=[
    item('bulk-open',null),item('bulk-closed',null,{boardCollapsed:true}),
    item('bulk-done',null,{progress:'completed'}),item('bulk-late',null,{endDate:'2000-01-02',boardCollapsed:true}),
    item('bulk-green','bulk-open',{columnId:'todo',endDate:'2000-01-02',boardCollapsed:true}),
    item('bulk-green-next','bulk-open',{columnId:'todo',endDate:today}),
    item('bulk-blue','bulk-open',{columnId:'doing',progress:'completed'}),
    item('bulk-grey','bulk-open',{columnId:'done',progress:'completed',endDate:'2000-01-02'}),item('bulk-dark','bulk-open',{columnId:'dark',endDate:'2099-12-31'}),
    ...Array.from({length:12},(_,i)=>item(`bulk-mid-${i}`,'bulk-open',{columnId:'mid'})),
    item('bulk-done-child','bulk-done',{columnId:'todo'}),item('bulk-late-child','bulk-late',{columnId:'dark'})
  ];
  board.boardColumns=[...board.boardColumns,{id:'dark',name:'深色自定义列',color:'#101D33',order:3},{id:'mid',name:'中间亮度列',color:'#808080',order:4}];
  other.workPackages=[item('bulk-open',null,{boardCollapsed:true}),item('bulk-done',null,{progress:'completed'}),item('second-only','bulk-done',{columnId:'todo'})];
  customer.graph.nodes=[board,other];customer.graph.edges=[];
  for(const node of customer.graph.nodes){node.isProject=true;node.collapsed=false;}
  fixture.view='customer';customer.viewport={x:65,y:30,zoom:.8};customer.viewInitialized=true;
  await reload(JSON.stringify(fixture));await sleep(250);
  const badge=`[data-project="${board.id}"]`,tab=id=>`.project-focus-project-tabs [data-project-id="${id}"]`;
  const expand='.project-focus-lane-heading [data-focus-action="expand-all-lanes"]',collapse='.project-focus-lane-heading [data-focus-action="collapse-all-lanes"]';
  const laneButton=id=>`.project-focus-swimlane[data-lane-id="${id}"] [data-focus-action="collapse"]`;
  const states=()=>evaluate("Object.fromEntries(Array.from(document.querySelectorAll('.project-focus-swimlane'),row=>[row.dataset.laneId,row.querySelector('[data-focus-action=\"collapse\"]').getAttribute('aria-expanded')==='true']))");
  const headerFits=()=>evaluate(`(()=>{
    const h=document.querySelector('.project-focus-lane-heading'),head=h.querySelector('[data-i18n="Sprints"]'),buttons=[document.querySelector('${expand}'),document.querySelector('${collapse}')];
    const [title,a,b,container]=[head,...buttons,h].map(el=>el.getBoundingClientRect()),center=r=>(r.top+r.bottom)/2;
    return buttons.every(button=>!!button.getAttribute('aria-label'))&&title.right<=a.left&&a.right<=b.left&&container.right-b.right>=0&&container.right-b.right<24&&Math.abs(center(title)-center(a))<1&&Math.abs(center(a)-center(b))<1;
  })()`);
  const counts=()=>evaluate(`Array.from(document.querySelectorAll('.project-focus-cell:is([data-lane-id="bulk-open"],[data-lane-id="bulk-closed"])'),cell=>{
    const badge=cell.querySelector('.project-focus-count');
    const style=badge&&getComputedStyle(badge);
    let fits=false;
    if(badge){
      const range=document.createRange();range.selectNodeContents(badge);
      const digits=range.getBoundingClientRect(),pill=badge.getBoundingClientRect();
      fits=digits.left>=pill.left&&digits.right<=pill.right&&digits.top>=pill.top-.1&&digits.bottom<=pill.bottom+.1;
    }
    return {lane:cell.dataset.laneId,id:cell.dataset.columnId,value:badge?Number(badge.textContent):null,background:style?.backgroundColor,foreground:style?.color,
      size:parseFloat(style?.fontSize),weight:Number(style?.fontWeight),fits};
  })`);
  const before=await stored();
  const expected=(graph,collapsed)=>({...graph,nodes:graph.nodes.map(node=>node.id!==board.id?node:{
    ...node,workPackages:node.workPackages.map(entry=>['bulk-open','bulk-closed'].includes(entry.id)?{...entry,boardCollapsed:collapsed}:entry)
  })});
  const collapsedGraph=expected(before,true),expandedGraph=expected(before,false);
  const all=expanded=>({'bulk-open':expanded,'bulk-closed':expanded,'bulk-done':expanded,'bulk-late':expanded});
  const assertCounts=async()=>{
    const badges=await counts(),palette=new Map(before.nodes.find(node=>node.id===board.id).boardColumns.map(column=>[column.id,column.color]));
    const values={todo:2,doing:1,done:1,dark:1,mid:12};
    assert.equal(badges.length,palette.size*2);
    const channels=rgb=>rgb.match(/\d+/g).slice(0,3).map(Number);
    for(const {lane,id,value,background,foreground,size,weight,fits} of badges){
      if(lane==='bulk-closed'){
        assert.equal(value,null,'an empty column has no count badge or colored placeholder');
        continue;
      }
      assert.equal(value,values[id]);
      assert(size===11&&weight===700&&fits,'the original-size bold count fits even with two digits');
      assert.deepEqual(channels(background),palette.get(id).slice(1).match(/../g).map(channel=>parseInt(channel,16)),'folded badge uses its actual column color');
      assert.deepEqual(channels(foreground),[255,255,255],'the number is white on every column color');
    }
  };
  await pointerClick(badge);
  const inProgressTabs=()=>evaluate(`Array.from(document.querySelectorAll('.project-focus-project-tabs button[data-project-id]'),button=>{
    const dot=button.querySelector('.project-focus-in-progress-dot');
    return dot&&[button.dataset.projectId,button.getAttribute('aria-label').includes('有进行中的工作卡'),
      dot.previousElementSibling?.classList.contains('project-focus-todo-dot')===true&&
        dot.nextElementSibling?.classList.contains('project-focus-project-tab-name')===true&&dot.getAttribute('aria-hidden')==='true',
      getComputedStyle(dot).backgroundColor];
  }).filter(Boolean)`);
  const expectedProgressTab=[[board.id,true,true,'rgb(37, 99, 235)']];
  assert.deepEqual(await inProgressTabs(),expectedProgressTab,'the blue dot marks only Tracks with work in Doing, even when the legacy C progress says completed');
  assert(await evaluate(`!!document.querySelector('${expand}')&&!!document.querySelector('${collapse}')`),'the Tracks heading has both bulk controls');
  assert(await headerFits(),'the two buttons align at the right edge of the Tracks column heading');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.project-focus-cell[data-lane-id=\"bulk-open\"][data-column-id=\"todo\"] .project-focus-card')].map(card=>card.dataset.focusId)"),['bulk-green','bulk-green-next'],'a historical end date does not reorder cards within To Do');
  for(const [id,column]of [['bulk-green','todo'],['bulk-blue','doing'],['bulk-grey','done']])await assertExpandedWorkCard(id,column);
  assert(await workCardOverdue('bulk-green'),'past End reminds without moving the card out of To Do');
  for(const id of ['bulk-blue','bulk-green-next','bulk-grey','bulk-dark'])assert.equal(await workCardOverdue(id),null,`${id} has no reminder with absent, current, or future End, or in Done`);
  await evaluate("window.bulkSetItem=Storage.prototype.setItem;window.bulkWrites=0;window.rejectBulk=false;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1'){window.bulkWrites++;if(window.rejectBulk)throw new DOMException('bulk fold quota','QuotaExceededError');}return window.bulkSetItem.call(this,k,v)}");
  try{
    await pointerClick(laneButton('bulk-done'));
    const mixed={'bulk-open':true,'bulk-closed':false,'bulk-done':true,'bulk-late':false};
    assert.deepEqual(await states(),mixed);
    assert.equal(await evaluate('window.bulkWrites'),0,'ordinary temporary expansion of an inactive lane never saves');
    await evaluate('window.rejectBulk=true');await pointerClick(collapse);
    assert.deepEqual(await states(),mixed,'a failed collapse does not partially close active or temporarily expanded rows');
    assert.deepEqual(await stored(),before);
    assert.equal(await evaluate('window.bulkWrites'),1);
    assert(await evaluate("!document.querySelector('.project-focus-error').hidden||document.querySelector('#toast').classList.contains('error')"));
    await evaluate('window.rejectBulk=false;window.bulkWrites=0');await pointerClick(collapse);
    assert.deepEqual(await states(),all(false));
    assert.equal(await evaluate('window.bulkWrites'),1,'collapse saves all ordinary rows together');
    assert.deepEqual(await stored(),collapsedGraph,'only ordinary B fold flags change; every C, column and other Track is untouched');
    await click(collapse);assert.equal(await evaluate('window.bulkWrites'),1,'a repeated action with no change does not persist');
    await assertCounts();
    await evaluate("document.querySelector('#toast').hidden=true");
    await writeFile(resolve('artifacts','tracks-bulk-fold-desktop.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    assert(await headerFits(),'both controls are still on the same row at 390px');await assertCounts();
    await writeFile(resolve('artifacts','tracks-bulk-fold-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await evaluate('window.rejectBulk=true;window.bulkWrites=0');await pointerClick(expand);
    assert.deepEqual(await states(),all(false),'a rejected expand keeps both persisted and temporary folds');
    assert.deepEqual(await stored(),collapsedGraph);
    assert.equal(await evaluate('window.bulkWrites'),1);
    await evaluate('window.rejectBulk=false;window.bulkWrites=0');await pointerClick(expand);
    assert.deepEqual(await states(),all(true));
    assert.equal(await evaluate('window.bulkWrites'),1);
    assert.deepEqual(await stored(),expandedGraph,'completed and overdue rows expand only temporarily; dates, states and C cards are unchanged');
    await assertExpandedWorkCard('bulk-grey','done');
    await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
    await click(tab(other.id));
    assert.deepEqual(await states(),{'bulk-open':false,'bulk-done':false},'another board with the same item IDs does not inherit temporary or saved changes');
    assert.deepEqual(await inProgressTabs(),expectedProgressTab,'selecting a different Track does not move the Doing marker');
    assert.deepEqual(await stored(),expandedGraph);
    await click('#customer-story-tab');await pointerClick(badge);
    assert.deepEqual(await states(),{'bulk-open':true,'bulk-closed':true,'bulk-done':false,'bulk-late':false});
    await evaluate(`window.bulkWrites=0;document.querySelector('${expand}').focus()`);
    const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
    await send('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r',unmodifiedText:'\r'});await send('Input.dispatchKeyEvent',{type:'keyUp',...enter});
    assert.deepEqual(await states(),all(true));assert.equal(await evaluate('window.bulkWrites'),0,'expanding only completed and overdue rows does not save');
    await click('#customer-story-tab');await click('#undo');assert.deepEqual(await stored(),collapsedGraph);
    await click('#undo');assert.deepEqual(await stored(),before,'one undo per saved bulk action restores all its B rows');
  }finally{await evaluate("Storage.prototype.setItem=window.bulkSetItem;delete window.bulkSetItem;delete window.bulkWrites;delete window.rejectBulk");}
  await pointerClick(badge);await pointerClick(collapse);await click('#customer-story-tab');
  await reload();await pointerClick(badge);
  assert.deepEqual(await states(),all(false),'saved ordinary folds survive a browser reload');
  await assertCounts();
  await pointerClick('#project-focus-host [data-focus-action="columns"]');
  await pointerClick('.project-focus-column-manager [data-column-id="dark"] [data-focus-action="rename-column"]');
  await pointerClick('.project-focus-column-form [data-focus-color="#FFFFFF"]');
  await pointerClick('.project-focus-column-form button[type="submit"]');
  const repainted=(await counts()).find(badge=>badge.lane==='bulk-open'&&badge.id==='dark');
  assert.equal(repainted.background,'rgb(255, 255, 255)','saving a column color repaints its existing badge immediately');
  assert.equal(repainted.foreground,'rgb(255, 255, 255)','changing the column does not change the white number');
  await reload(JSON.stringify(original));
}
async function checkBatchPairRelations(){
  console.log('Story relations: legacy last-edge migration, single and Ctrl-pair replacement and undo');
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  const [a,b,c]=customer.graph.nodes.slice(0,3);
  customer.graph.nodes=[a,b,c].map((node,order)=>({...node,title:order<2?'同名节点':'另一个节点',subtitle:'',order,collapsed:false,width:160,isProject:false,workPackages:[]}));
  customer.graph.edges=[
    {id:'pair-contains',source:a.id,target:b.id,type:'contains'},
    {id:'pair-owns',source:a.id,target:b.id,type:'owns',order:199},
    {id:'pair-external-a',source:a.id,target:c.id,type:'relates'},
    {id:'pair-external-b',source:b.id,target:c.id,type:'relates'},
    {id:'pair-supports',source:b.id,target:a.id,type:'supports',order:1}
  ];
  fixture.view='customer';customer.viewport={x:35,y:35,zoom:.85};customer.viewInitialized=true;
  await reload(JSON.stringify(fixture));await sleep(250);
  const pick=async()=>{await pointerClick(`[data-id="${a.id}"] h3`);await pointerClick(`[data-id="${b.id}"] h3`,1,2);};
  const form='#batch-pair-form',savePair=`${form} button[type="submit"]`;
  const pairField=name=>`${form} select[name="${name}"]`;
  await pointerClick(`[data-id="${a.id}"] h3`);
  assert.equal(await evaluate("document.querySelector('#batch-pair-relations')"),null);
  const before=await stored();
  assert.deepEqual(before.edges.map(edge=>edge.id),['pair-contains','pair-external-a','pair-external-b','pair-supports'],'legacy startup retains the last valid dashed edge in array order');
  const changedEdge=(edges,id,source,target,type)=>edges.map(edge=>edge.id===id?{...edge,source,target,type}:edge);
  const singleField=name=>`#edge-form [name="${name}"]`;
  await fill(singleField('type'),'owns');
  await evaluate("window.pairWrite=Storage.prototype.setItem;window.pairWrites=0;window.rejectPair=false;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1'){window.pairWrites++;if(window.rejectPair)throw new DOMException('pair quota','QuotaExceededError');}return window.pairWrite.call(this,k,v)}");
  try{
    await fill(singleField('target'),b.id);
    const single=await stored();
    assert.deepEqual(single.edges,changedEdge(before.edges,'pair-supports',a.id,b.id,'owns'),'the single add action overwrites reverse and different-type configuration');
    assert.equal(await evaluate(`document.querySelector('${singleField('edgeId')}').value`),'pair-supports');
    await evaluate("document.querySelector('#edge-form').requestSubmit()");
    assert.equal(await evaluate('window.pairWrites'),1,'saving identical single fields does not write');
    await evaluate('window.rejectPair=true');await fill(singleField('direction'),'in');
    assert.deepEqual(await stored(),single);
    assert.equal(await evaluate(`document.querySelector('${singleField('direction')}').value`),'out','a rejected single edit restores its committed form');
    await evaluate('window.rejectPair=false');await fill(singleField('target'),c.id);
    const retargeted=changedEdge(single.edges,'pair-external-a',a.id,c.id,'owns').filter(edge=>edge.id!=='pair-supports');
    assert.deepEqual((await stored()).edges,retargeted);
    assert.equal(await evaluate(`document.querySelector('${singleField('edgeId')}').value`),'pair-external-a','retargeting binds the editor to the surviving edge ID');
    await click('#undo');assert.deepEqual((await stored()).edges,single.edges);
    await click('#undo');assert.deepEqual((await stored()).edges,before.edges,'identical saves and failed writes add no undo step');
  }finally{await evaluate("Storage.prototype.setItem=window.pairWrite;delete window.pairWrite;delete window.rejectPair;delete window.pairWrites");}
  await pick();
  const labels=()=>evaluate("Array.from(document.querySelectorAll('.batch-pair-edges li'),row=>row.textContent.trim())");
  assert.deepEqual(await labels(),['A → B · 包含 只读','B → A · 支持']);
  assert(await evaluate(`(()=>{const p=document.querySelector('#batch-pair-relations'),f=p.querySelector('form'),targets=document.querySelector('#batch-edge-form [name="target"]').options;return p.querySelectorAll('dd small').length===2&&f.elements.edgeId.querySelector('[value=pair-contains]')===null&&f.elements.type.querySelector('[value=contains]')===null&&Array.from(targets).filter(o=>['${a.id}','${b.id}'].includes(o.value)).every(o=>o.disabled);})()`),'same names have separate A/B identities; containment and selected common targets cannot be edited here');
  await fill(pairField('type'),'resolves');await fill(pairField('direction'),'out');
  assert.deepEqual(await stored(),before,'selecting does not save before the button is used');
  await evaluate("window.pairWrite=Storage.prototype.setItem;window.pairWrites=0;window.rejectPair=false;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1'){window.pairWrites++;if(window.rejectPair)throw new DOMException('pair quota','QuotaExceededError');}return window.pairWrite.call(this,k,v)}");
  try{
    await click(savePair);
    const replaced=await stored();
    assert.equal(await evaluate('window.pairWrites'),1);
    assert.deepEqual(replaced.edges,changedEdge(before.edges,'pair-supports',a.id,b.id,'resolves'));
    assert.equal(await evaluate(`document.querySelector('${pairField('edgeId')}').value`),'pair-supports','Ctrl-pair save selects the existing dashed ID it actually replaced');
    await click(savePair);
    assert.equal(await evaluate('window.pairWrites'),1,'saving identical pair fields does not write');
    await fill(pairField('type'),'relates');await fill(pairField('direction'),'in');
    await evaluate('window.rejectPair=true');await click(savePair);
    assert.deepEqual(await stored(),replaced,'quota failure leaves all pair and external edges unchanged');
    assert.equal(await evaluate(`document.querySelector('${pairField('edgeId')}').value`),'pair-supports');
    assert.equal(await evaluate(`document.querySelector('${pairField('direction')}').value`),'in','the attempted update remains available for retry');
    await evaluate('window.rejectPair=false');await click(savePair);
    assert.equal(await evaluate('window.pairWrites'),3,'one write attempt per valid save, with retry using the same chosen edge');
    assert.deepEqual((await stored()).edges,changedEdge(replaced.edges,'pair-supports',b.id,a.id,'relates'));
    await click('#undo');assert.deepEqual((await stored()).edges,replaced.edges,'one undo restores the prior pair configuration');
    await click('#undo');assert.deepEqual((await stored()).edges,before.edges,'undo restores the migrated edge without resurrecting its duplicate');
  }finally{await evaluate("Storage.prototype.setItem=window.pairWrite;delete window.pairWrite;delete window.rejectPair;delete window.pairWrites");}
  await pick();await writeFile(resolve('artifacts','story-pair-batch.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await pointerClick(`[data-id="${c.id}"] h3`,1,2);
  assert.equal(await evaluate("document.querySelector('#batch-pair-relations')"),null,'there is no direct pair editor for three selected nodes');
  assert.equal(await evaluate("document.querySelectorAll('#nodes .selected').length"),3);
  assert.deepEqual(await stored(),before);
  await pick();await fill(pairField('type'),'resolves');await click(savePair);
  const savedEdges=changedEdge(before.edges,'pair-supports',a.id,b.id,'resolves');
  await reload();assert.deepEqual((await stored()).edges,savedEdges);
  const directory=resolve(profile,'story-pair-downloads');await mkdir(directory,{recursive:true});
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory});
  await exportFromHome();
  const file=resolve(directory,`Story-全部数据备份-${new Date().toISOString().slice(0,10)}.json`);
  const backup=await poll(async()=>{try{return JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw error;}});
  assert.deepEqual(backup.customers.find(c=>c.id===customer.id).graph.edges,savedEdges,'the backup only exports the new orientation and type after overwriting');
  await importFile(JSON.stringify(fixture));await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('导入完成')"));
  await reload();
  assert.deepEqual((await stored()).edges,before.edges,'an old backup imports as the same unique pair after refresh');
  await reload(JSON.stringify(original));
}
async function checkAdditionalStoryRelations(){
  console.log('Story relations: Depends, Impacts, Reports and Covers across all editors, backups and Track');
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  // A taller child gives the dashed route a safe span for the longer English labels.
  const [a,b,c,d]=customer.graph.nodes.slice(0,4).map((node,order)=>({...node,title:['示例项目','示例服务','示例变更','示例支持组'][order],subtitle:order===1?'验收第一行\n验收第二行':'',order,width:order===0?320:160,collapsed:false,isProject:order===0,workPackages:[]}));
  const edge=(id,source,target,type,order)=>({id,source:source.id,target:target.id,type,order});
  customer.graph={version:1,nodes:[a,b,c,d],edges:[
    edge('semantic-tree',a,b,'contains',0),edge('semantic-old-reverse',b,a,'owns',1),
    edge('semantic-old-external',a,c,'supports',2),edge('semantic-related',b,c,'relates',3)
  ]};
  fixture.view='customer';customer.viewport={x:45,y:40,zoom:1};customer.viewInitialized=true;
  const titles={depends:{zh:'依赖',en:'Depends'},impacts:{zh:'影响',en:'Impacts'},reports:{zh:'汇报给',en:'Reports'},covers:{zh:'覆盖',en:'Covers'}};
  const single='#edge-form',pair='#batch-pair-form',batch='#batch-edge-form';
  const field=(form,name)=>`${form} select[name="${name}"]`;
  const selectNode=(node,modifiers=0)=>pointerClick(`[data-id="${node.id}"] h3`,1,modifiers);
  const setLanguage=locale=>evaluate(`(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale(${JSON.stringify(locale)})})()`);
  const checkChoices=async forms=>{
    for(const locale of ['en','zh']){
      await setLanguage(locale);
      for(const form of forms){
        const {selected,choices}=await evaluate(`(()=>{
          const select=document.querySelector('${field(form,'type')}');
          return {selected:select.value,choices:Array.from(select.options,o=>[o.value,o.textContent,o.disabled])};
        })()`);
        assert.equal(selected,'relates',`${form} still defaults to Related`);
        assert.deepEqual(choices.filter(([value])=>Object.hasOwn(titles,value)),Object.entries(titles).map(([key,title])=>[key,title[locale],false]));
      }
    }
  };
  await reload(JSON.stringify(fixture));await selectNode(a);
  await checkChoices([single]);
  const prior=(await stored()).edges;
  await fill(field(single,'type'),'depends');await fill(field(single,'target'),b.id);
  await selectNode(d,2);
  await checkChoices([pair,batch]);
  await fill(field(pair,'type'),'reports');await fill(field(pair,'direction'),'in');await click(`${pair} button[type="submit"]`);
  await fill(field(batch,'type'),'impacts');await fill(field(batch,'direction'),'in');await fill(field(batch,'target'),c.id);
  await selectNode(b);
  await fill(field(single,'type'),'covers');await fill(field(single,'target'),d.id);
  const saved=(await stored()).edges;
  assert.deepEqual(saved.slice(0,4),[prior[0],{...prior[1],type:'depends',source:a.id,target:b.id},{...prior[2],type:'impacts',source:c.id,target:a.id},prior[3]],'new types replace the reverse dashed relations in place, not the solid edge or the unrelated edge');
  assert.deepEqual(saved.slice(4).map(({source,target,type})=>[source,target,type]),[[d.id,a.id,'reports'],[c.id,d.id,'impacts'],[b.id,d.id,'covers']]);
  const name=id=>customer.graph.nodes.find(node=>node.id===id).title;
  for(const locale of ['en','zh']){
    await setLanguage(locale);
    const canvas=await evaluate(`({
      labels:Array.from(document.querySelectorAll('#edges .edge-label'),label=>label.getBBox().width>0?label.textContent:''),
      links:Array.from(document.querySelectorAll('#edges .edge.cross'),edge=>[edge.dataset.type,edge.dataset.source,edge.dataset.target,edge.querySelector('title').textContent])
    })`);
    for(const [type,title]of Object.entries(titles)){
      assert(canvas.labels.includes(title[locale]),`the canvas displays ${title[locale]}`);
      for(const {source,target}of saved.filter(edge=>edge.type===type)){
        const tooltip=`${title[locale]}${locale==='zh'?'：':': '}${name(source)} → ${name(target)}`;
        assert(canvas.links.some(link=>link[0]===type&&link[1]===source&&link[2]===target&&link[3]===tooltip),`tooltip: ${tooltip}`);
      }
    }
  }
  const directory=resolve(profile,'story-semantic-downloads');await mkdir(directory,{recursive:true});
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory});
  await exportFromHome();
  const path=resolve(directory,`Story-全部数据备份-${new Date().toISOString().slice(0,10)}.json`);
  const backup=await poll(async()=>{try{return await readFile(path,'utf8');}catch(error){if(error.code==='ENOENT')return null;throw error;}});
  assert.deepEqual(JSON.parse(backup).customers.find(c=>c.id===customer.id).graph.edges,saved);
  for(const [contents,edges]of [[JSON.stringify(fixture),prior],[backup,saved]]){
    await importFile(contents);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
    await reload();assert.deepEqual((await stored()).edges,edges,'old and extended backups restore exact IDs, directions and types');
  }
  await click(`#customer-nav [data-customer="${customer.id}"]`);
  await poll(()=>evaluate("!document.querySelector('#viewport').closest('.workspace').hidden"));
  await pointerClick(`[data-project="${a.id}"]`);
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.project-focus-story-links [data-story-node-id]'),link=>link.dataset.storyNodeId)"),[b.id,c.id,d.id],'both directions of the new dashed types project into Track');
  await pointerClick(`.project-focus-story-links [data-story-node-id="${b.id}"]`);
  assert.equal(await evaluate("document.querySelector('#nodes .selected')?.dataset.id"),b.id,'a projected neighbor jumps to its Story node');
  assert.deepEqual((await stored()).edges,saved);
  await reload(JSON.stringify(original));
}
async function checkKnowMeTyping(){
  console.log('Know Me content: real double-click/touch, trusted typing and refresh');
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  customer.knowMeCards=[
    {id:'typing-empty',title:'空白正文',content:'',color:'#0078D4',x:19,y:19,width:224,height:136},
    {id:'typing-existing',title:'已有正文',content:'原有内容',color:'#F4364C',x:19,y:209,width:224,height:136}
  ];
  fixture.view='customer';
  await checkCustomerSelectionOutline();
  for(const locale of ['zh','en'])for(const mobile of [false,true]){
    await send('Emulation.setDeviceMetricsOverride',{width:mobile?390:1600,height:mobile?844:1000,deviceScaleFactor:1,mobile});
    await evaluate(`(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale(${JSON.stringify(locale)})})()`);
    await reload(JSON.stringify(fixture));await pointerClick('#know-me-tab');
    const expected=new Map();
    for(const card of customer.knowMeCards){
      const selector=`[data-know-me-id="${card.id}"] [data-know-me-field="content"]`;
      if(mobile){
        const point=await rect(selector);
        for(let tap=0;tap<2;tap++){
          await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...point,radiusX:2,radiusY:2}]});
          await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await sleep(100);
        }
      }else{await pointerClick(selector);await sleep(80);await pointerClick(selector,2);}
      assert(await evaluate(`document.activeElement===document.querySelector(${JSON.stringify(selector)})&&!document.activeElement.readOnly`),'double-clicking/touching content gives the actual textarea editing focus');
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).select()`);
      const text=`真实输入 ${locale} ${mobile?'手机':'桌面'} ${card.id}\n正文第二行`;
      await send('Input.insertText',{text});
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector)}).value`),text,'trusted browser input changes content, not an assigned test value');
      expected.set(card.id,text);
      await poll(async()=>(await workspaceStored()).customers.find(c=>c.id===customer.id).knowMeCards.find(c=>c.id===card.id).content===text);
    }
    await writeFile(resolve('artifacts',`know-me-content-${locale}-${mobile?'mobile':'desktop'}.png`),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await pointerClick('#customer-story-tab');await reload();await pointerClick('#know-me-tab');
    for(const [id,text]of expected)assert.equal(await evaluate(`document.querySelector('[data-know-me-id="${id}"] [data-know-me-field="content"]').value`),text,'actual typed content survives refresh');
  }
  await pointerClick('#customer-story-tab');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('zh')})()");
  await reload(JSON.stringify(original));await sleep(250);
}
async function checkKnowMeCompactAlignment(){
  console.log('Know Me spacing: measured 12px rows, persistent arrangement, one-step undo and snapped drag');
  const original=await workspaceStored(),fixture=structuredClone(original),customer=fixture.customers.find(c=>c.id===fixture.activeCustomerId);
  customer.knowMeCards=[
    {id:'arrange-wide',title:'宽卡',content:'保留正文',color:'#0078D4',x:700,y:400,width:224,height:136},
    {id:'arrange-small',title:'窄卡',content:'',color:'#F4364C',x:480,y:20,width:160,height:120},
    {id:'arrange-tail',title:'另一张卡',content:'',color:'#0078D4',x:40,y:400,width:224,height:120}
  ];
  fixture.view='customer';
  const arrange='#know-me-host button[data-know-me-action="arrange"]',add='#know-me-host [data-know-me-action="add"]';
  const notes=async()=>(await workspaceStored()).customers.find(c=>c.id===customer.id).knowMeCards;
  const geometry=()=>evaluate("Array.from(document.querySelectorAll('#know-me-host .know-me-card'),el=>{const r=el.getBoundingClientRect(),stage=el.parentElement.getBoundingClientRect();return{id:el.dataset.knowMeId,left:r.left-stage.left,top:r.top-stage.top,right:r.right-stage.left,bottom:r.bottom-stage.top,width:r.width,height:r.height}})");
  const checkPacked=async expectedRows=>{
    const boxes=(await geometry()).sort((a,b)=>a.top-b.top||a.left-b.left),rows=[];
    for(const box of boxes){let row=rows.find(row=>Math.abs(row[0].top-box.top)<.1);if(!row){row=[];rows.push(row);}row.push(box);}
    assert.equal(rows.length,expectedRows);
    for(const row of rows){
      assert(Math.abs(row[0].left-rows[0][0].left)<.1,'each packed row starts at the same left edge');
      for(let i=1;i<row.length;i++)assert(Math.abs(row[i].left-row[i-1].right-12)<.1,'actual horizontal card gap is 12px');
    }
    for(let i=1;i<rows.length;i++)assert(Math.abs(rows[i][0].top-Math.max(...rows[i-1].map(box=>box.bottom))-12)<.1,'actual vertical row gap is 12px');
    return boxes.map(box=>box.id);
  };
  const watchWrites=()=>evaluate("window.spacingWrites=0;window.spacingSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')window.spacingWrites++;return window.spacingSetItem.call(this,k,v)}");
  const stopWrites=()=>evaluate("Storage.prototype.setItem=window.spacingSetItem;delete window.spacingSetItem");
  await reload(JSON.stringify(fixture));await pointerClick('#know-me-tab');
  assert((await evaluate(`document.querySelector(${JSON.stringify(arrange)}).textContent`)).includes('自动对齐'));
  const visualOrder=(await geometry()).sort((a,b)=>a.top-b.top||a.left-b.left).map(box=>box.id),before=await notes();
  await watchWrites();await pointerClick(arrange);
  assert.equal(await evaluate('window.spacingWrites'),1,'arranging all cards persists one atomic transaction');
  assert.deepEqual(await checkPacked(1),visualOrder,'arrangement follows the existing visual order');
  const aligned=await notes();
  assert.deepEqual(aligned.map(({x,y,...rest})=>rest),before.map(({x,y,...rest})=>({...rest,width:Math.ceil(rest.width/12)*12,height:Math.ceil(rest.height/12)*12})),'arranging preserves array order, text and colors, rounding custom sizes up onto the 12px lattice');
  assert.equal(Math.min(...aligned.map(card=>card.x)),0);assert(aligned.every(card=>card.y===0));
  await pointerClick(arrange);assert.equal(await evaluate('window.spacingWrites'),1,'already arranged cards do not write again');
  await stopWrites();await pointerClick('#customer-story-tab');await pointerClick('#undo');
  assert.deepEqual(await notes(),before,'one undo restores all original manual positions');
  await pointerClick('#redo');assert.deepEqual(await notes(),aligned,'one redo reapplies the arrangement exactly');
  await pointerClick('#undo');assert.deepEqual(await notes(),before,'undo after redo restores the manual positions again');
  assert.deepEqual((await workspaceStored()).customers.filter(c=>c.id!==customer.id),fixture.customers.filter(c=>c.id!==customer.id),'arrangement and undo do not affect other customers');
  await pointerClick('#know-me-tab');
  const failureBoxes=await geometry(),failureStored=await workspaceStored();
  await evaluate("window.spacingQuotaSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('arrange quota','QuotaExceededError');return window.spacingQuotaSetItem.call(this,k,v)}");
  await pointerClick(arrange);
  assert.deepEqual(await workspaceStored(),failureStored,'a failed arrangement does not overwrite storage');
  assert.deepEqual(await geometry(),failureBoxes,'a failed arrangement retains every visible original position');
  assert(await evaluate("Array.from(document.querySelectorAll('#know-me-host [role=\"alert\"]')).some(el=>el.getBoundingClientRect().height>0&&/未保存|失败/.test(el.textContent))"),'failed arrangement exposes a visible explicit error');
  await evaluate("Storage.prototype.setItem=window.spacingQuotaSetItem;delete window.spacingQuotaSetItem");
  await reload(JSON.stringify(fixture));await pointerClick('#know-me-tab');
  const content='[data-know-me-id="arrange-wide"] [data-know-me-field="content"]';
  await pointerClick(content);await sleep(80);await pointerClick(content,2);
  await evaluate(`document.querySelector(${JSON.stringify(content)}).dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))`);
  await fill(content,'输入法中的草稿');
  const beforeComposition=await workspaceStored(),compositionBoxes=await geometry();
  await pointerClick(arrange);
  assert.deepEqual(await workspaceStored(),beforeComposition);assert.deepEqual(await geometry(),compositionBoxes);
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(content)}).value`),'输入法中的草稿','arrangement does not discard active composition');
  await evaluate(`document.querySelector(${JSON.stringify(content)}).dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))`);
  await poll(async()=>(await notes()).find(card=>card.id==='arrange-wide').content==='输入法中的草稿');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('en')})()");
  await reload(JSON.stringify(fixture));await pointerClick('#know-me-tab');
  const mobileBefore=await workspaceStored();await checkPacked(3);
  assert.deepEqual(await workspaceStored(),mobileBefore,'responsive compact projection does not persist positions');
  assert.match(await evaluate(`document.querySelector(${JSON.stringify(arrange)}).textContent`),/Auto arrange/i);
  const point=await rect(arrange);
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...point,radiusX:2,radiusY:2}]});await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await checkPacked(3);
  assert((await notes()).every(card=>card.x===0),'mobile arrange commits the compact positions, not just their display projection');
  assert(await evaluate(`(()=>{const a=document.querySelector(${JSON.stringify(arrange)}).getBoundingClientRect(),b=document.querySelector('#know-me-host button[data-know-me-action="background"]').getBoundingClientRect();return a.width>0&&a.left>=0&&a.right<=b.left&&b.right<=innerWidth&&Math.abs(a.top-b.top)<.1&&[...document.querySelectorAll('#know-me-host .know-me-card')].every(el=>el.getBoundingClientRect().bottom<=a.top);})()`),'both bottom-right buttons are visible, ordered and outside the card area on mobile');
  await writeFile(resolve('artifacts','know-me-compact-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  const empty=structuredClone(fixture);empty.customers.find(c=>c.id===customer.id).knowMeCards=[];
  await reload(JSON.stringify(empty));await pointerClick('#know-me-tab');await watchWrites();await pointerClick(arrange);
  assert.equal(await evaluate('window.spacingWrites'),0,'empty arrange is a no-op');await stopWrites();
  for(let i=0;i<3;i++)await pointerClick(add);
  await checkPacked(1);
  const created=await notes();
  assert(created.slice(1).every((card,i)=>card.x-created[i].x-created[i].width===12),'new cards use persisted exact 12px horizontal gaps');
  const beforeResize=await workspaceStored();
  await writeFile(resolve('artifacts','know-me-compact-desktop.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await sleep(300);await checkPacked(3);
  assert.deepEqual(await workspaceStored(),beforeResize);
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});await sleep(300);
  const dragTitle=`[data-know-me-id="${created[0].id}"] [data-know-me-field="title"]`,from=await rect(dragTitle),to={x:from.x+57,y:from.y+57};
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...to,buttons:1,button:'left'});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...to,button:'left',clickCount:1});
  const dragged=(await notes()).find(card=>card.id===created[0].id);
  assert(dragged.x!==created[0].x||dragged.y!==created[0].y);
  assert.equal(dragged.x%12,0);assert.equal(dragged.y%12,0);
  const movedBoxes=await geometry();
  assert(movedBoxes.every((a,i)=>movedBoxes.slice(i+1).every(b=>a.right+12<=b.left+.1||b.right+12<=a.left+.1||a.bottom+12<=b.top+.1||b.bottom+12<=a.top+.1)),'manual snapped dragging retains the 12px collision margin');
  await pointerClick('#customer-story-tab');await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('zh')})()");
  await reload(JSON.stringify(original));
}
async function checkKnowMeIntegration(){
  console.log('Know Me: fixed shell, per-customer storage, inline drafts, undo and backups');
  const originalAppearance=await evaluate("localStorage.getItem('udon.appearance.v1')");
  await evaluate("localStorage.setItem('udon.appearance.v1',JSON.stringify({background:'dots',icons:true}))");
  const original=await workspaceStored(),fixture=structuredClone(original),first=fixture.customers.find(c=>c.id===fixture.activeCustomerId),secondId='know-me-other';
  const card={id:'note-a',title:'保留中文标题',content:'第一行\n第二行\n第三行\n第四行',color:'#0078D4',x:24,y:24,width:224,height:136};
  first.knowMeCards=[card,{...card,id:'note-b',title:'另一张信息卡',content:'其他内容',y:216}];
  fixture.customers.push({id:secondId,name:'独立工作区',graph:{version:1,nodes:[],edges:[]},knowMeCards:[{...card,title:'独立工作区信息',content:'不能串到前一工作区'}],viewport:{x:30,y:30,zoom:0.7},viewInitialized:true});
  fixture.view='customer';first.graph.nodes.find(n=>n.id==='demo-1').isProject=true;
  await reload(JSON.stringify(fixture));await sleep(300);
  await checkCustomerSelectionOutline();
  const title='[data-know-me-id="note-a"] [data-know-me-field="title"]',content='[data-know-me-id="note-a"] [data-know-me-field="content"]';
  const editField=async(selector,value)=>{
    if(await evaluate(`document.querySelector(${JSON.stringify(selector)}).readOnly`))await pointerClick(selector,2);
    assert(await evaluate(`!document.querySelector(${JSON.stringify(selector)}).readOnly&&getComputedStyle(document.querySelector(${JSON.stringify(selector)})).cursor==='text'`),'only the editing field uses a text cursor');
    await fill(selector,value);
  };
  const notes=async(id=first.id)=>(await workspaceStored()).customers.find(c=>c.id===id).knowMeCards;
  const boxes=()=>evaluate(`(()=>{const boxes=[...document.querySelectorAll('#know-me-host .know-me-card')].map(el=>el.getBoundingClientRect());return boxes.every((a,i)=>boxes.slice(i+1).every(b=>a.right<=b.left+.1||b.right<=a.left+.1||a.bottom<=b.top+.1||b.bottom<=a.top+.1));})()`);
  const shell=()=>evaluate("['.rail','main>header','.main-tabs'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return[r.x,r.y,r.width,r.height]})");
  const frame=selector=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect(),s=getComputedStyle(el);return {box:[r.x,r.y,r.width,r.height],border:s.borderTopWidth,color:s.borderTopColor,radius:s.borderTopLeftRadius,overflow:s.overflow};})()`);
  const visualMetrics=()=>evaluate(`(()=>{
    const card=document.querySelector('#know-me-host .know-me-card'),title=card.querySelector('[data-know-me-field="title"]'),content=card.querySelector('[data-know-me-field="content"]');
    const textLeft=el=>{const s=getComputedStyle(el);return el.getBoundingClientRect().left+parseFloat(s.borderLeftWidth)+parseFloat(s.paddingLeft)};
    let stage=card.parentElement;while(stage&&!getComputedStyle(stage).backgroundImage.includes('linear-gradient'))stage=stage.parentElement;
    const background=stage&&getComputedStyle(stage),button=document.querySelector('#know-me-host [data-know-me-action="add"]'),box=button.getBoundingClientRect();
    const walker=document.createTreeWalker(button,NodeFilter.SHOW_TEXT);let text;while((text=walker.nextNode()))if(/^[+＋]$/.test(text.textContent.trim()))break;
    let plus=null;if(text){const range=document.createRange();range.selectNodeContents(text);const r=range.getBoundingClientRect();plus=[r.left+r.width/2-box.left-box.width/2,r.top+r.height/2-box.top-box.height/2]}
    else{const icon=button.querySelector('svg path');if(icon){const r=icon.getBoundingClientRect();if(r.width>0&&r.height>0)plus=[r.left+r.width/2-box.left-box.width/2,r.top+r.height/2-box.top-box.height/2]}}
    return {leftDifference:textLeft(title)-textLeft(content),plus,backgroundColor:background?.backgroundColor,backgroundImage:background?.backgroundImage,backgroundSize:background?.backgroundSize,backgroundPosition:background?.backgroundPosition,
      successPrompt:/Information cards saved|信息卡片已保存/.test(document.querySelector('#know-me-host').innerText)};
  })()`);
  const checkVisuals=async()=>{
    const metrics=await visualMetrics();
    assert(Math.abs(metrics.leftDifference)<.1,'title and content text have the same measured left edge');
    assert(metrics.plus&&metrics.plus.every(delta=>Math.abs(delta)<.1),'the actual plus path is centered horizontally and vertically');
    assert.equal(metrics.backgroundColor,'rgb(247, 247, 247)');assert.match(metrics.backgroundImage,/rgb\(255, 255, 255\)/);assert.match(metrics.backgroundSize,/12px 12px/);assert.match(metrics.backgroundPosition,/0(px|%)/);
    assert.equal(metrics.successPrompt,false,'Know Me does not show an information-saved success prompt');
    for(const selector of [title,content,'[data-know-me-id="note-a"] [data-know-me-action="palette"]']){
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await rect(selector)});
      assert.equal(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).cursor`),selector.endsWith('"palette"]')?'pointer':'default','readonly hover keeps the ordinary cursor; the clickable colour dot shows a pointer');
    }
    const remove='[data-know-me-id="note-a"] [data-know-me-action="delete"]';
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await rect(remove)});await sleep(180);
    const cross=await evaluate(`(()=>{
      const button=document.querySelector(${JSON.stringify(remove)}),icon=button.querySelector('svg path');
      if(!icon)return null;
      const b=button.getBoundingClientRect(),r=icon.getBoundingClientRect(),s=getComputedStyle(button);
      return {x:r.left+r.width/2-b.left-b.width/2,y:r.top+r.height/2-b.top-b.height/2,width:b.width,height:b.height,visible:r.width>0&&r.height>0&&s.visibility==='visible'&&Number(s.opacity)>0};
    })()`);
    assert(cross?.visible,'the actual delete cross is visible when its button is hovered');
    assert(Math.abs(cross.x)<.1&&Math.abs(cross.y)<.1,'the actual delete path is horizontally and vertically centered');
    assert.equal(cross.width,20);assert.equal(cross.height,20);
    const screen=await evaluate("innerWidth<=760?'mobile':'desktop'");
    console.log(`Know Me delete X ${screen}: center offsets ${cross.x}, ${cross.y}px; button ${cross.width}×${cross.height}px`);
    await writeFile(resolve('artifacts',`know-me-delete-centered-${screen}.png`),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  };
  const desktopFrame=await frame('.workspace');
  assert.equal(desktopFrame.border,'0px');assert.equal(desktopFrame.radius,'0px');
  await pointerClick('#open-projects');assert.deepEqual(await frame('#project-focus-host'),desktopFrame,'Projects uses the same frame and content slot as Story');
  await pointerClick('#know-me-tab');assert.deepEqual(await frame('#know-me-host'),desktopFrame,'Know Me uses the same frame and content slot as Story');
  await pointerClick('#customer-story-tab');
  const shellBefore=await shell(),graphBefore=await stored();
  await pointerClick('[data-id="demo-1"] h3');await fill('#node-form [name="title"]','   ');await sleep(450);
  const camera=await evaluate("document.querySelector('#world').style.transform");
  await pointerClick('#know-me-tab');
  assert(await evaluate("document.querySelector('#know-me-tab').getAttribute('aria-selected')==='true'&&!document.querySelector('#know-me-host').hidden"));
  assert(await evaluate("(()=>{const button=document.querySelector('#know-me-host [data-know-me-action=\"add\"]'),r=button.getBoundingClientRect();return (button.querySelector('svg,span')||/^[+＋]$/.test(button.textContent.trim()))&&r.width>0&&r.width<=36&&Math.abs(r.width-r.height)<.1&&button.title==='添加信息卡片'&&button.getAttribute('aria-label')==='添加信息卡片';})()"),'add information is a small square plus with Chinese accessible labels');
  assert.deepEqual(await shell(),shellBefore,'all tabs preserve the customer shell');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(title)}).value`),card.title);
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(content)}).rows`),3);
  assert(await evaluate(`document.querySelector(${JSON.stringify(title)}).readOnly&&document.querySelector(${JSON.stringify(content)}).readOnly`),'fields start in display mode');
  assert.deepEqual(await notes(),first.knowMeCards,'entering Know Me does not migrate old positions or dimensions');
  await checkVisuals();
  const appearance=()=>evaluate(`(()=>{
    const card=document.querySelector('[data-know-me-id="note-a"]');
    return [card,card.querySelector('[data-know-me-field="title"]'),card.querySelector('[data-know-me-field="content"]'),card.querySelector('[data-know-me-action="palette"]')].map(el=>{
      const s=getComputedStyle(el),r=el.getBoundingClientRect();
      const border=['Top','Right','Bottom','Left'].map(side=>parseFloat(s['border'+side+'Width'])&&s['border'+side+'Style']!=='none'?s['border'+side+'Width']+' '+s['border'+side+'Style']+' '+s['border'+side+'Color']:null);
      return {box:[r.x,r.y,r.width,r.height],background:s.backgroundColor,border,borderRadius:s.borderRadius,outline:s.outlineStyle==='none'?null:s.outline,shadow:s.boxShadow,transform:s.transform,opacity:s.opacity};
    });
  })()`);
  const captureClean=async name=>writeFile(resolve('artifacts',name),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1500,y:900});await sleep(10200);
  const beforeHover=await appearance();await captureClean('know-me-hover-before.png');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await rect('[data-know-me-id="note-a"] [data-know-me-action="palette"]')});await sleep(200);
  assert.deepEqual((await appearance())[3],beforeHover[3],'hover does not change the color strip size, fill, border or decoration');
  await captureClean('know-me-hover-after.png');
  for(const [selector,name]of [[title,'know-me-click-title.png'],[content,'know-me-click-content.png']]){
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await rect(selector)});await sleep(200);
    const beforeClick=await appearance();
    await pointerClick(selector);await sleep(200);
    assert.deepEqual(await appearance(),beforeClick,'pointer-clicking readonly title or content adds no frame, highlight, outline or shadow');
    assert(await evaluate(`document.querySelector(${JSON.stringify(selector)}).readOnly`));
    await captureClean(name);
  }
  const backgroundToggle='#know-me-host button[aria-controls][aria-expanded]';
  const chooseBackground=async value=>{
    if(await evaluate(`document.querySelector(${JSON.stringify(backgroundToggle)}).getAttribute('aria-expanded')!=='true'`))await pointerClick(backgroundToggle);
    await pointerClick(`#know-me-host button[data-know-me-background="${value}"]`);
  };
  await evaluate(`(()=>{
    let stage=document.querySelector(${JSON.stringify(title)}).closest('.know-me-card').parentElement;
    while(stage&&!getComputedStyle(stage).backgroundImage.includes('linear-gradient'))stage=stage.parentElement;
    window.knowMeStageSelector='#know-me-host '+[...stage.classList].map(name=>'.'+CSS.escape(name)).join('');
  })()`);
  const backgroundStyle=()=>evaluate("(()=>{const s=getComputedStyle(document.querySelector(window.knowMeStageSelector));return {color:s.backgroundColor,image:s.backgroundImage,size:s.backgroundSize}})()");
  const beforeBackgrounds=await workspaceStored();
  assert(await evaluate("(()=>{const b=document.querySelector('#know-me-host button[aria-controls][aria-expanded]').getBoundingClientRect(),h=document.querySelector('#know-me-host').getBoundingClientRect();return h.right-b.right>=0&&h.right-b.right<=30&&h.bottom-b.bottom>=0&&h.bottom-b.bottom<=30&&[...document.querySelectorAll('#know-me-host .know-me-card')].every(el=>{const r=el.getBoundingClientRect();return b.right<=r.left||b.left>=r.right||b.bottom<=r.top||b.top>=r.bottom});})()"),'background controls occupy the bottom-right without covering cards');
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('udon.appearance.v1')).knowMeBackground"),undefined,'legacy appearance defaults to matrix without rewriting preferences');
  for(const [value,color,image]of [['white','rgb(255, 255, 255)','none'],['gray','rgb(238, 241, 245)','none'],['dots','rgb(247, 249, 252)','radial-gradient'],['matrix','rgb(247, 247, 247)','linear-gradient']]){
    await chooseBackground(value);
    const style=await backgroundStyle();assert.equal(style.color,color);assert(image==='none'?style.image==='none':style.image.includes(image));
    assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('udon.appearance.v1'))"),{background:'dots',icons:true,knowMeBackground:value});
    assert.deepEqual(await workspaceStored(),beforeBackgrounds,'background choices do not change customers, card geometry or undo data');
  }
  const appearanceBeforeQuota=await evaluate("localStorage.getItem('udon.appearance.v1')");
  await evaluate("window.backgroundSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.appearance.v1')throw new DOMException('background quota','QuotaExceededError');return window.backgroundSetItem.call(this,k,v)}");
  await chooseBackground('white');
  assert.equal(await evaluate("localStorage.getItem('udon.appearance.v1')"),appearanceBeforeQuota);
  assert.equal((await backgroundStyle()).color,'rgb(247, 247, 247)','failed background save retains the displayed matrix');
  await evaluate("Storage.prototype.setItem=window.backgroundSetItem");await chooseBackground('white');
  await pointerClick('#customer-story-tab');await pointerClick('#background-toggle');await pointerClick('#background-menu [data-background="gray"]');await pointerClick('#icon-toggle');
  assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('udon.appearance.v1'))"),{background:'gray',icons:false,knowMeBackground:'white'},'Story background and icon changes retain Know Me preference');
  await pointerClick('#icon-toggle');await pointerClick('#background-toggle');await pointerClick('#background-menu [data-background="dots"]');
  await pointerClick('#know-me-tab');assert.equal((await backgroundStyle()).color,'rgb(255, 255, 255)');
  await chooseBackground('matrix');
  const beforeSingleClick=await notes();
  await pointerClick(title);await send('Input.insertText',{text:'单击不能修改'});
  assert.deepEqual(await notes(),beforeSingleClick,'single-click title does not enter editing');
  await editField(title,'工作区故事 中文信息');await sleep(500);
  assert.equal((await notes())[0].title,'工作区故事 中文信息');
  await editField(content,Array.from({length:20},(_,i)=>`第${i+1}行中文信息`).join('\n'));await sleep(500);
  assert((await notes())[0].height>136);assert(await boxes());
  await evaluate(`window.knowMeInput=document.querySelector(${JSON.stringify(content)});window.knowMeInput.focus();window.knowMeInput.setSelectionRange(2,2)`);
  const languageBefore=await workspaceStored();
  await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('en')})()");
  assert(await evaluate("(()=>{const button=document.querySelector('#know-me-host [data-know-me-action=\"add\"]');return (button.querySelector('svg,span')||/^[+＋]$/.test(button.textContent.trim()))&&button.title==='Add information card'&&button.getAttribute('aria-label')==='Add information card';})()"),'English updates the plus button tooltip and aria label, not its visible symbol');
  assert(await evaluate(`window.knowMeInput===document.querySelector(${JSON.stringify(content)})&&window.knowMeInput.selectionStart===2`));
  assert.deepEqual(await workspaceStored(),languageBefore,'language is UI-only and preserves user text');
  const beforeResize=await notes(),from=await rect('[data-know-me-id="note-a"] [data-know-me-action="resize"]'),to={x:from.x+64,y:from.y+48};
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...to,buttons:1,button:'left'});
  assert.deepEqual(await notes(),beforeResize,'resize preview has no persistence write');
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...to,button:'left',clickCount:1});
  await poll(async()=>(await notes())[0].width===beforeResize[0].width+64);assert(await boxes());
  await pointerClick('[data-know-me-id="note-a"] [data-know-me-action="palette"]');
  await poll(()=>evaluate("document.querySelector('.know-me-palette-dialog').open"));
  assert.equal(await evaluate("document.querySelectorAll('[data-know-me-color]').length"),39);
  await pointerClick('[data-know-me-color="#F4364C"]');
  assert.equal((await notes())[0].color,'#F4364C');
  assert.equal(await evaluate("document.querySelector('[data-know-me-action=\"move\"]')"),null,'cards have no separate move handle');
  const beforeMove=await notes(),moveFrom=await rect(title),moveTo={x:moveFrom.x+70,y:moveFrom.y+70};
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...moveFrom,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...moveTo,buttons:1,button:'left'});
  assert.deepEqual(await notes(),beforeMove,'title dragging is only a preview until release');
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...moveTo,button:'left',clickCount:1});
  await poll(async()=>(await notes())[0].x!==beforeMove[0].x);
  const moved=(await notes())[0];
  assert.equal(moved.x%12,0);assert.equal(moved.y%12,0);assert.equal(moved.title,beforeMove[0].title);assert(await boxes());
  assert(await evaluate(`(()=>{
    const card=document.querySelector('[data-know-me-id="note-a"]');let stage=card.parentElement;while(stage&&!getComputedStyle(stage).backgroundImage.includes('linear-gradient'))stage=stage.parentElement;
    const a=card.getBoundingClientRect(),b=stage.getBoundingClientRect(),s=getComputedStyle(stage);
    return Math.abs((a.left-b.left-parseFloat(s.borderLeftWidth))-${moved.x})<.1&&Math.abs((a.top-b.top-parseFloat(s.borderTopWidth))-${moved.y})<.1;
  })()`),'saved snapped positions share the visible background-grid origin');
  const deleteBefore=await notes();
  await pointerClick('[data-know-me-id="note-a"] [data-know-me-action="delete"]');await key('Escape');assert.deepEqual(await notes(),deleteBefore);
  await pointerClick('[data-know-me-id="note-a"] [data-know-me-action="delete"]');await key('Enter');
  await poll(async()=>(await notes()).length===1);
  await pointerClick('#customer-story-tab');
  assert.equal(await evaluate("document.querySelector('#node-form').elements.title.value"),'   ');
  assert.equal(await evaluate("document.querySelector('#world').style.transform"),camera);
  await fill('#node-form [name="title"]',graphBefore.nodes.find(n=>n.id==='demo-1').title);await sleep(450);
  await click('#undo');assert.deepEqual(await notes(),deleteBefore,'one undo restores only deleted information, not the preceding color change');
  assert.deepEqual(await stored(),graphBefore,'Know Me never changes customer story nodes, relationships or project data');
  await pointerClick('#know-me-tab');await pointerClick(`#customer-nav [data-customer="${secondId}"]`);
  await poll(async()=>(await workspaceStored()).activeCustomerId===secondId);
  assert(await evaluate("document.querySelector('#know-me-tab').getAttribute('aria-selected')==='true'"));
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(title)}).value`),'独立工作区信息','same card IDs remain isolated between customers');
  await editField(title,'第二工作区独立修改');await sleep(500);
  assert.deepEqual(await notes(first.id),deleteBefore);
  const failBefore=await workspaceStored();
  await evaluate("window.knowOriginalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('know quota','QuotaExceededError');return window.knowOriginalSetItem.call(this,k,v)}");
  await editField(content,'配额失败仍须保留输入');await sleep(500);
  await click('#architecture-tab');
  assert(await evaluate("document.querySelector('#architecture-host').hidden"),'a failed Know Me save blocks switching to Architecture');
  await click('#customer-story-tab');await click(`#customer-nav [data-customer="${first.id}"]`);
  assert.deepEqual(await workspaceStored(),failBefore);
  assert(await evaluate("document.querySelector('#know-me-tab').getAttribute('aria-selected')==='true'"));
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(content)}).value`),'配额失败仍须保留输入');
  await evaluate("Storage.prototype.setItem=window.knowOriginalSetItem");await click('[data-know-me-action="retry"]');await sleep(100);
  const imeBefore=await workspaceStored();
  await evaluate(`document.querySelector(${JSON.stringify(content)}).dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))`);
  await editField(content,'组合输入保留');await sleep(500);await click('#wiki-tab');
  assert.deepEqual(await workspaceStored(),imeBefore);
  assert(await evaluate("document.querySelector('#know-me-tab').getAttribute('aria-selected')==='true'"));
  await evaluate(`document.querySelector(${JSON.stringify(content)}).dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))`);await sleep(500);
  const downloadDir=resolve(profile,'know-me-downloads');await mkdir(downloadDir,{recursive:true});await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloadDir});
  const backupPath=resolve(downloadDir,`Story-all-data-backup-${new Date().toISOString().slice(0,10)}.json`);
  await click('#export');const backup=await poll(async()=>{try{return await readFile(backupPath,'utf8');}catch{return null;}});
  const exported=JSON.parse(backup);assert.deepEqual(exported.customers.map(c=>c.knowMeCards),(await workspaceStored()).customers.map(c=>c.knowMeCards));
  const invalid=structuredClone(exported);invalid.customers[0].knowMeCards.push({...invalid.customers[0].knowMeCards[0]});
  const invalidBefore=await workspaceStored();await importFile(JSON.stringify(invalid));await sleep(200);assert.deepEqual(await workspaceStored(),invalidBefore);
  assert(await evaluate("document.querySelector('#toast').textContent.includes('Import failed')"));
  await editField(content,'备份之后的改动');await sleep(500);await importFile(backup);
  await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('Import complete')"));
  assert.deepEqual((await workspaceStored()).customers.map(c=>c.knowMeCards),exported.customers.map(c=>c.knowMeCards));
  await pointerClick('#know-me-tab');assert.equal(await evaluate(`document.querySelector(${JSON.stringify(content)}).value`),'组合输入保留');
  await checkVisuals();
  await sleep(4200);
  await writeFile(resolve('artifacts','know-me-en.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  const beforeScreenChange=await workspaceStored();
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await sleep(500);
  assert(await evaluate("document.documentElement.scrollWidth<=innerWidth"));assert(await boxes());
  assert.deepEqual(await workspaceStored(),beforeScreenChange,'responsive display does not persist geometry or mutate customer data');
  const mobileFrame=await frame('#know-me-host');
  await pointerClick('#customer-story-tab');assert.deepEqual(await frame('.workspace'),mobileFrame,'mobile Story frame matches Know Me');
  await pointerClick('#open-projects');assert.deepEqual(await frame('#project-focus-host'),mobileFrame,'mobile Projects frame matches Know Me');
  await pointerClick('#architecture-tab');assert.deepEqual(await frame('#architecture-host'),mobileFrame,'mobile Architecture matches the Know Me frame');
  await pointerClick('#know-me-tab');await sleep(100);
  await checkVisuals();
  const mobileBackgroundPoint=await rect(backgroundToggle);
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...mobileBackgroundPoint,radiusX:2,radiusY:2}]});await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.equal(await evaluate("document.querySelectorAll('#know-me-host .know-me-background-menu button[data-know-me-background]').length"),4);
  assert(await evaluate("(()=>{const r=document.querySelector('#know-me-host .know-me-background-menu').getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth})()"),'four-option background menu fits the mobile screen');
  await writeFile(resolve('artifacts','know-me-background-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await pointerClick('#know-me-host button[data-know-me-background="matrix"]');
  await writeFile(resolve('artifacts','know-me-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});await sleep(500);
  assert.deepEqual(await workspaceStored(),beforeScreenChange,'restoring desktop keeps original card sizes and manual positions');
  await pointerClick('#customer-story-tab');await evaluate("(async()=>{const {setLocale}=await import('/src/i18n.js');setLocale('zh')})()");
  const savedPreference=await evaluate("localStorage.getItem('udon.appearance.v1')");
  await reload();await pointerClick('#know-me-tab');await checkVisuals();
  assert.equal(await evaluate("localStorage.getItem('udon.appearance.v1')"),savedPreference,'Know Me background refresh restores preferences without rewriting them');
  await evaluate(originalAppearance===null?"localStorage.removeItem('udon.appearance.v1')":`localStorage.setItem('udon.appearance.v1',${JSON.stringify(originalAppearance)})`);
  await reload(JSON.stringify(original));await sleep(300);
}
async function checkImmediateBatch(){
  const original=await workspaceStored(),fixture=structuredClone(original),graph=fixture.customers.find(customer=>customer.id===fixture.activeCustomerId).graph;
  const a=graph.nodes.find(node=>node.id==='demo-1'),b=graph.nodes.find(node=>node.id==='demo-2');
  Object.assign(a,{title:'甲项目原题',subtitle:'原子标题\n第二行',owner:'必须保留的负责人',detail:'必须保留的背景和下一步',isProject:true,leftColor:'#0078D4',highlighted:true,highlightColor:'#FF5C39'});
  Object.assign(b,{title:'乙业务原题',subtitle:'乙辅助内容',isProject:false,leftColor:'#F4364C',highlighted:false});
  graph.nodes.find(node=>node.id==='demo-8').title='同名对象';
  graph.nodes.find(node=>node.id==='demo-9').title='同名对象';
  graph.edges=graph.edges.filter(edge=>edge.type==='contains');
  graph.edges.push(
    {id:'shared-a',source:a.id,target:'demo-7',type:'supports'},
    {id:'shared-b',source:b.id,target:'demo-7',type:'supports'},
    {id:'incoming-a',source:'demo-6',target:a.id,type:'owns'},
    {id:'incoming-b',source:'demo-6',target:b.id,type:'owns'},
    {id:'private-a',source:a.id,target:'demo-8',type:'relates'},
    {id:'private-b',source:b.id,target:'demo-9',type:'relates'},
    {id:'within',source:a.id,target:b.id,type:'relates'},
    {id:'external-before',source:'demo-10',target:a.id,type:'owns'}
  );
  await reload(JSON.stringify(fixture));await click('#fit');await sleep(250);
  await pointerClick('[data-id="demo-1"] h3');
  assert(await evaluate("!!document.querySelector('#node-form')&&!document.querySelector('.save-node,.appearance-settings')"));
  assert(await evaluate("getComputedStyle(document.querySelector('.palette-settings')).borderTopWidth==='0px'&&document.querySelector('[data-palette-tab=\"node\"]').getAttribute('aria-selected')==='true'"));
  await evaluate("window.immediateForm=document.querySelector('#node-form');window.immediateTitle=window.immediateForm.elements.title;window.immediateTitle.focus();window.immediateTitle.select()");
  await send('Input.insertText',{text:'即时保存的标题'});
  await sleep(430);
  let saved=(await stored()).nodes.find(node=>node.id===a.id);
  assert.equal(saved.title,'即时保存的标题');assert.equal(saved.subtitle,a.subtitle);assert.equal(saved.owner,a.owner);assert.equal(saved.detail,a.detail);
  assert(await evaluate("window.immediateForm===document.querySelector('#node-form')&&window.immediateTitle===document.activeElement&&window.immediateTitle.selectionStart===window.immediateTitle.value.length"));
  await evaluate("window.immediateTitle.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))");
  await fill('#node-form [name="title"]','中文选字暂存');await sleep(430);
  assert.equal((await stored()).nodes.find(node=>node.id===a.id).title,'即时保存的标题');
  await evaluate("window.immediateTitle.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))");await sleep(430);
  assert.equal((await stored()).nodes.find(node=>node.id===a.id).title,'中文选字暂存');
  await fill('#node-form [name="title"]','   ');await sleep(430);
  assert.equal((await stored()).nodes.find(node=>node.id===a.id).title,'中文选字暂存');
  assert(await evaluate("document.querySelector('#toast').textContent.includes('不能为空')&&window.immediateTitle.value==='   '"));
  await pointerClick('[data-node-type="service"]');
  assert.equal((await stored()).nodes.find(node=>node.id===a.id).type,'service');
  assert.equal((await stored()).nodes.find(node=>node.id===a.id).title,'中文选字暂存');
  await evaluate("window.batchStorage=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('batch quota','QuotaExceededError');return window.batchStorage.call(this,k,v)}");
  const beforeSingleQuota=await stored();await pointerClick('[data-node-type="business"]');
  assert.deepEqual(await stored(),beforeSingleQuota);
  assert.equal(await evaluate("document.querySelector('[data-node-type=\"service\"]').getAttribute('aria-pressed')"),'true');
  assert(await evaluate("window.immediateTitle===document.querySelector('#node-form').elements.title&&window.immediateTitle.value==='   '"));
  await evaluate("Storage.prototype.setItem=window.batchStorage");
  await evaluate("window.immediateTitle.focus()");
  await fill('#node-form [name="title"]','恢复后的标题');await pointerClick('[data-palette-tab="bookmark"]');
  assert.equal((await stored()).nodes.find(node=>node.id===a.id).title,'恢复后的标题','real blur flushes a valid title before the debounce expires');
  const beforeTab=await workspaceStored();await pointerClick('[data-palette-tab="node"]');
  assert.deepEqual(await workspaceStored(),beforeTab);
  await evaluate("document.querySelector('[data-palette-tab=\"node\"]').focus()");await key('ArrowRight');
  assert.equal(await evaluate("document.activeElement.dataset.paletteTab"),'bookmark');
  assert(await evaluate("document.querySelector('#bookmark-palette').hidden===false&&document.querySelector('#node-palette').hidden===true"));
  await pointerClick('[data-color-field="highlightColor"][data-color-value="#FFFFFF"]');
  saved=(await stored()).nodes.find(node=>node.id===a.id);
  assert.equal(saved.highlightColor,'#FFFFFF');assert.equal(saved.leftColor,a.leftColor);assert.equal(saved.owner,a.owner);assert.equal(saved.detail,a.detail);
  await mkdir('artifacts',{recursive:true});
  await writeFile(resolve('artifacts','node-details.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await fill('#node-form [name="title"]','刷新前即时保存');await reload();await pointerClick('[data-id="demo-1"] h3');
  await evaluate("window.batchStorage=Storage.prototype.setItem");
  assert.equal((await stored()).nodes.find(node=>node.id===a.id).title,'刷新前即时保存','reload flushes valid text before its debounce expires');
  await fill('#node-form [name="title"]','恢复后的标题');await click('.save-node');
  await fill('#node-form [name="title"]','   ');
  await pointerClick('[data-id="demo-2"] h3',1,2);await pointerClick('#batch-form [data-node-type="person"]');
  await pointerClick('[data-id="demo-1"] h3');
  assert(await evaluate("document.querySelector('#node-form').elements.title.value==='   '&&document.querySelector('[data-node-type=\"person\"]').getAttribute('aria-pressed')==='true'"),'a retained text draft must not restore stale metadata after a batch update');
  assert.equal((await stored()).nodes.find(node=>node.id===a.id).title,'恢复后的标题');
  await fill('#node-form [name="title"]','恢复后的标题');await click('.save-node');await pointerClick('[data-node-type="service"]');
  await pointerClick('[data-id="demo-2"] h3');await pointerClick('[data-node-type="business"]');await pointerClick('[data-id="demo-1"] h3');
  const metadata=graph=>graph.nodes.map(({x,y,...node})=>node);
  const selectPair=async()=>{await pointerClick('[data-id="demo-1"] h3');await pointerClick('[data-id="demo-2"] h3',1,2);};
  const beforeSelect=await stored();await selectPair();
  assert.deepEqual((await stored()).edges,beforeSelect.edges);
  assert(await evaluate("document.querySelectorAll('#nodes .selected').length===2&&!!document.querySelector('#batch-form')&&!document.querySelector('#batch-form [name=\"title\"],#batch-form [name=\"subtitle\"]')"));
  assert(await evaluate("document.querySelector('#batch-form').elements.isProject.indeterminate&&document.querySelectorAll('#batch-form [data-node-type][aria-pressed=\"true\"]').length===0"));
  assert.deepEqual(await evaluate("[...document.querySelectorAll('[data-batch-edit]')].map(button=>JSON.parse(button.dataset.batchEdit).slice(0,2))"),[['supports','out'],['owns','in']]);
  const beforeType=await stored();await pointerClick('#batch-form [data-node-type="person"]');
  for(const id of [a.id,b.id])assert.equal((await stored()).nodes.find(node=>node.id===id).type,'person');
  assert.deepEqual(metadata(await stored()).map(node=>({...node,type:beforeType.nodes.find(old=>old.id===node.id).type})),metadata(beforeType));
  await click('#undo');assert.deepEqual(metadata(await stored()),metadata(beforeType));await selectPair();
  const beforeProject=await stored();await pointerClick('#batch-form [name="isProject"]');
  for(const id of [a.id,b.id])assert.equal((await stored()).nodes.find(node=>node.id===id).isProject,true);
  await click('#undo');assert.deepEqual(metadata(await stored()),metadata(beforeProject));await selectPair();
  await pointerClick('[data-palette-tab="node"]');
  const beforeColor=await stored();await pointerClick('#batch-form [data-color-field="leftColor"][data-color-value="#FFB900"]');
  for(const id of [a.id,b.id])assert.equal((await stored()).nodes.find(node=>node.id===id).leftColor,'#FFB900');
  await click('#undo');assert.deepEqual(metadata(await stored()),metadata(beforeColor));await selectPair();
  await evaluate("Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('batch quota','QuotaExceededError');return window.batchStorage.call(this,k,v)}");
  const beforeBatchQuota=await stored();await pointerClick('#batch-form [data-node-type="solution"]');
  assert.deepEqual(await stored(),beforeBatchQuota);
  assert.equal(await evaluate("document.querySelectorAll('#batch-form [data-node-type][aria-pressed=\"true\"]').length"),0);
  await pointerClick('#batch-form [data-color-field="leftColor"][data-color-value="#FFB900"]');assert.deepEqual(await stored(),beforeBatchQuota);
  assert.equal(await evaluate("document.querySelectorAll('#batch-form .color-swatch[aria-pressed=\"true\"]').length"),0);
  await evaluate("Storage.prototype.setItem=window.batchStorage");
  await pointerClick('[data-palette-tab="bookmark"]');await pointerClick('#batch-form [data-color-field="highlightColor"][data-color-value="#FFFFFF"]');
  for(const id of [a.id,b.id]){const node=(await stored()).nodes.find(node=>node.id===id);assert.equal(node.highlighted,true);assert.equal(node.highlightColor,'#FFFFFF');assert.equal(node.title,beforeBatchQuota.nodes.find(old=>old.id===id).title);assert.equal(node.subtitle,beforeBatchQuota.nodes.find(old=>old.id===id).subtitle);}
  await writeFile(resolve('artifacts','node-batch.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  const privateEdges=(await stored()).edges.filter(edge=>['private-a','private-b','within'].includes(edge.id));
  await evaluate("document.querySelector('[data-batch-edit]').click()");
  const beforeRelationQuota=await stored();
  await evaluate("Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('relation quota','QuotaExceededError');return window.batchStorage.call(this,k,v)}");
  await fill('#batch-edge-form [name="type"]','resolves');
  assert.deepEqual(await stored(),beforeRelationQuota,'a failed common relation edit cannot partially change any subject');
  assert.equal(await evaluate("document.querySelector('#batch-edge-form').elements.type.value"),'supports','failed relation edits restore their effective controls');
  await evaluate("Storage.prototype.setItem=window.batchStorage");
  await fill('#batch-edge-form [name="type"]','resolves');
  for(const id of ['shared-a','shared-b'])assert.equal((await stored()).edges.find(edge=>edge.id===id).type,'resolves');
  await fill('#batch-edge-form [name="direction"]','in');
  for(const id of ['shared-a','shared-b'])assert.equal((await stored()).edges.find(edge=>edge.id===id).source,'demo-7');
  assert.deepEqual((await stored()).edges.filter(edge=>['private-a','private-b','within'].includes(edge.id)),privateEdges);
  const beforeRemove=await stored();
  await evaluate("[...document.querySelectorAll('[data-batch-remove]')].find(button=>JSON.parse(button.dataset.batchRemove)[0]==='resolves').click()");
  await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');await sleep(30);
  assert(!(await stored()).edges.some(edge=>['shared-a','shared-b'].includes(edge.id)));
  await click('#undo');assert.deepEqual((await stored()).edges,beforeRemove.edges);await selectPair();
  const beforeAdd=await stored();
  await click('[data-new-batch-relation]');await fill('#batch-edge-form [name="type"]','supports');
  await evaluate("window.batchRelationStorage=Storage.prototype.setItem;window.batchRelationWrites=0;window.rejectBatchRelation=true;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1'){window.batchRelationWrites++;if(window.rejectBatchRelation)throw new DOMException('batch overwrite quota','QuotaExceededError');}return window.batchRelationStorage.call(this,k,v)}");
  try{
    await fill('#batch-edge-form [name="target"]','demo-10');
    assert.deepEqual(await stored(),beforeAdd,'a failed batch cannot save only the existing pair or only the missing pair');
    assert.equal(await evaluate("document.querySelector('#batch-edge-form').elements.target.value"),'demo-10');
    await evaluate("window.rejectBatchRelation=false;window.batchRelationWrites=0;document.querySelector('#batch-edge-form').requestSubmit()");
    const updated=await stored(),destination=updated.edges.filter(edge=>[a.id,b.id].some(id=>
      edge.source===id&&edge.target==='demo-10'||edge.target===id&&edge.source==='demo-10'));
    assert.deepEqual(destination.map(({source,target,type})=>[source,target,type]),[[a.id,'demo-10','supports'],[b.id,'demo-10','supports']]);
    assert.equal(destination[0].id,'external-before');
    assert.deepEqual(updated.edges.slice(0,-1),beforeAdd.edges.map(edge=>edge.id==='external-before'?{...edge,source:a.id,target:'demo-10',type:'supports'}:edge));
    assert.equal(await evaluate('window.batchRelationWrites'),1,'replacement and addition use one write');
    await click('[data-new-batch-relation]');await fill('#batch-edge-form [name="type"]','supports');await fill('#batch-edge-form [name="target"]','demo-10');
    assert.equal(await evaluate('window.batchRelationWrites'),1,'identical batched save does not write');
  }finally{await evaluate("Storage.prototype.setItem=window.batchRelationStorage;delete window.batchRelationStorage;delete window.batchRelationWrites;delete window.rejectBatchRelation");}
  await click('#undo');assert.deepEqual((await stored()).edges,beforeAdd.edges,'one undo restores the entire batch overwrite');
  await selectPair();assert(await evaluate("document.querySelector('#batch-edge-form [value=\"contains\"]').disabled&&document.querySelector('#batch-edge-form [value=\"demo-1\"]').disabled"));
  await click('#delete-node');
  assert.equal(await evaluate("document.querySelector('#confirm-dialog').open"),false,'a selection containing a Track primary cannot lose its board through node deletion');
  await pointerClick('[data-id="demo-2"] h3');await pointerClick('[data-id="demo-3"] h3',1,2);
  const beforeDelete=await stored();await click('#delete-node');await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-no');
  assert.deepEqual(await stored(),beforeDelete);
  await click('#delete-node');await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');await sleep(30);
  assert(!(await stored()).nodes.some(node=>[b.id,'demo-3'].includes(node.id)));assert((await stored()).nodes.some(node=>node.id==='demo-6'));
  await click('#undo');assert.deepEqual(metadata(await stored()),metadata(beforeDelete));await selectPair();
  await pointerClick('[data-id="demo-1"] h3',1,2);assert.equal(await evaluate("document.querySelectorAll('#nodes .selected').length"),1);
  await pointerClick('[data-id="demo-2"] h3',1,2);assert.equal(await evaluate("document.querySelectorAll('#nodes .selected').length"),0);
  await selectPair();await pointerClick('[data-id="demo-7"] h3');assert.equal(await evaluate("document.querySelectorAll('#nodes .selected').length"),1);
  const blank=await evaluate("(()=>{const r=document.querySelector('#viewport').getBoundingClientRect();return{x:r.left+8,y:r.top+8}})()");
  for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,...blank,button:'left',clickCount:1});
  assert.equal(await evaluate("document.querySelectorAll('#nodes .selected').length"),0);
  await selectPair();await click('#add-customer');await fill('#customer-name','隔离批量测试工作区');await click('#customer-form button[type="submit"]');
  await poll(()=>evaluate("document.querySelector('#rename-customer').textContent==='隔离批量测试工作区'"));
  assert.equal(await evaluate("document.querySelectorAll('#nodes .selected').length"),0);
  await click(`#customer-nav [data-customer="${fixture.activeCustomerId}"]`);await poll(async()=>(await workspaceStored()).activeCustomerId===fixture.activeCustomerId);
  assert.equal(await evaluate("document.querySelectorAll('#nodes .selected').length"),0);
  await noOverlap();await centeredParents();
  await reload(JSON.stringify(original));await sleep(250);
}
try{
  child.on('error',e=>{errors.push(e.message);});
  const port=Number((await poll(async()=>{try{return await readFile(resolve(profile,'DevToolsActivePort'),'utf8');}catch{return null;}})).split('\n')[0]);
  const target=(await(await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x=>x.type==='page');
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  socket.onmessage=event=>{
    const message=JSON.parse(event.data);
    if(message.id){const p=pending.get(message.id);if(p){pending.delete(message.id);message.error?p.reject(new Error(message.error.message)):p.resolve(message.result);}}
    if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);
    if(message.method==='Input.dragIntercepted')interceptedDrag=message.params.data;
    if(message.method==='Page.fileChooserOpened')fileChooser=message.params;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  if(storyPrivacyOnly){
    await checkStoryPrivacy();assert.deepEqual(errors,[]);
  }else{
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url});
  await poll(()=>evaluate("document.querySelectorAll('.node').length===15"));
  await checkRailToggleShownState();
  if(wikiOnly){
    await reload(JSON.stringify(wikiBrowserFixture()),'#wiki-tab');
    await verifyWikiBrowser({send,evaluate,wait:expression=>poll(()=>evaluate(expression)),pointerClick,nativeDrop,key,fill,workspaceStored});
    await reload(JSON.stringify(legacyEventWorkspace()),'#wiki-tab');
    await verifyLegacyEventPages({send,evaluate,wait:expression=>poll(()=>evaluate(expression)),pointerClick,
      screenshot:process.env.UDON_WIKI_SCREENSHOTS?async name=>{const {data}=await send('Page.captureScreenshot',{format:'png'});writeWikiShot(`${process.env.UDON_WIKI_SCREENSHOTS}/${name}.png`,Buffer.from(data,'base64'));}:null});
    assert.deepEqual(errors,[]);
  }else if(storyFoldOnly){
    await checkStoryFoldAnchor();await checkStoryCompactBranches();await checkStoryViewRestore();assert.deepEqual(errors,[]);
  }else if(architectureOnly){
    await smokeArchitecture({send,evaluate,poll,rect,pointerClick,key,reload,workspaceStored,importFile,fill,profile});
    assert.deepEqual(errors,[]);
  }else if(customerExportOnly){
    await checkCustomerExport();assert.deepEqual(errors,[]);
  }else if(customerImportOnly){
    await evaluate(`(() => {
      const set = Storage.prototype.setItem;
      window.importAttempts = window.importWrites = 0;
      Storage.prototype.setItem = function(key,value) {
        if (key !== 'udon.workspace.v1') return set.call(this,key,value);
        window.importAttempts++;
        if (window.rejectImportWrite) throw new DOMException('Fixture quota','QuotaExceededError');
        set.call(this,key,value); window.importWrites++;
      };
    })()`);
    await verifyCustomerImportBrowser({send,evaluate,wait:expression=>poll(()=>evaluate(expression)),
      state:async()=>({snapshot:await workspaceStored(),revision:await evaluate('window.importWrites')}),
      attempts:()=>evaluate('window.importAttempts'),
      withSaveFailure:async check=>{
        await evaluate('window.rejectImportWrite=true');
        try {await check();} finally {await evaluate('window.rejectImportWrite=false');}
      },
      scopedBackup:{download:()=>downloadCustomerBackup('#customer-export','workspace-backup','import-roundtrip'),
        select:selectDownloadedBackup}});
    await checkCustomerDeleteReopen();
    assert.deepEqual(errors,[]);
  }else if(homeOverviewOnly){
    await checkHomeOverview();assert.deepEqual(errors,[]);
  }else if(trackOverviewOnly){
    await checkTrackOverview(process.env.UDON_TRACK_OVERVIEW_ARTIFACTS||'artifacts');assert.deepEqual(errors,[]);
    console.log('PASS: Track ALL desktop and 390px, bilingual tab dots, stable-ID jumps, draft retention and one write only for an actual card move.');
  }else{
  const legacyGraph=(await workspaceStored()).customers[0].graph;
  legacyGraph.nodes[0].detail='迁移保留的用户内容';
  await reload(JSON.stringify(legacyGraph));await poll(()=>evaluate("document.querySelectorAll('.node').length===15"));
  assert.equal((await workspaceStored()).version,2);
  assert.deepEqual((await workspaceStored()).customers[0].graph,legacyGraph,'real-browser legacy data migrates intact before layout');
  assert.equal((await workspaceStored()).view,'home');
  await click('#customer-nav [data-customer]');await poll(()=>evaluate("document.body.classList.contains('customer-mode')"));
  await sleep(250);
  if(process.env.UDON_CUSTOMER_LOGO_ONLY){
    await checkCustomerLogo();await checkCustomerHeader();assert.deepEqual(errors,[]);
    console.log('PASS: direct logo picker auto-save, rejection toasts, stale discard, quota rollback, inline rename, customer menu, one-step archive and single delete dialog.');
  }else if(process.env.UDON_TRACK_INSPECTOR_ONLY){
    await checkTrackInspector();await checkTrackStoryJump();await checkSharedTracks();await checkTrackLaneTransfer();await checkTrackOverview();await checkTrackBulkFold();assert.deepEqual(errors,[]);
    console.log('PASS: Track editors, Story links, cross-Track transfers, atomic folds and column count styling.');
  }else if(process.env.UDON_KNOW_ME_TYPING_ONLY){
    await checkKnowMeTyping();assert.deepEqual(errors,[]);
    console.log('PASS: trusted content typing in empty/nonempty fields, Chinese/English, desktop/touch and refresh persistence.');
  }else{
  if(!process.env.UDON_KNOW_ME_ONLY&&!process.env.UDON_IMMEDIATE_ONLY&&!process.env.UDON_LANGUAGE_ONLY&&!process.env.UDON_NAVIGATION_ONLY&&!process.env.UDON_COMMANDS_ONLY){await checkTrackInspector();await checkTrackStoryJump();await checkSharedTracks();await checkTrackLaneTransfer();await checkTrackOverview();await checkTrackBulkFold();await checkCustomerLogo();await checkCustomerHeader();}
  if(!process.env.UDON_KNOW_ME_ONLY){
    if(!process.env.UDON_NAVIGATION_ONLY&&!process.env.UDON_COMMANDS_ONLY)await checkBilingualUI();
    if(!process.env.UDON_LANGUAGE_ONLY&&!process.env.UDON_COMMANDS_ONLY)await checkDirectionalSelection();
    if(!process.env.UDON_LANGUAGE_ONLY&&!process.env.UDON_NAVIGATION_ONLY){
      await checkCanvasCommands();await checkStoryRedo();await checkStoryFoldAnchor();
      if(!process.env.UDON_COMMANDS_ONLY)await checkStoryCompactBranches();
      await checkStoryViewRestore();
    }
    if(!process.env.UDON_LANGUAGE_ONLY&&!process.env.UDON_NAVIGATION_ONLY&&!process.env.UDON_COMMANDS_ONLY){await checkRightSideRoutes();await checkRelationshipLabelLayers();await checkImmediateBatch();await checkBatchPairRelations();await checkAdditionalStoryRelations();await checkHomeOverview();}
  }
  if(process.env.UDON_KNOW_ME_ONLY||(!process.env.UDON_IMMEDIATE_ONLY&&!process.env.UDON_LANGUAGE_ONLY&&!process.env.UDON_NAVIGATION_ONLY&&!process.env.UDON_COMMANDS_ONLY)){await checkKnowMeTyping();await checkKnowMeCompactAlignment();await checkKnowMeIntegration();}
  if(!process.env.UDON_IMMEDIATE_ONLY&&!process.env.UDON_LANGUAGE_ONLY&&!process.env.UDON_NAVIGATION_ONLY&&!process.env.UDON_COMMANDS_ONLY&&!process.env.UDON_KNOW_ME_ONLY){
  assert(await evaluate("document.querySelector('#icon-toggle').getAttribute('aria-pressed')==='true'&&document.querySelectorAll('.node-type-icon').length===15&&new Set([...document.querySelectorAll('.node-type-icon')].map(i=>i.dataset.nodeIcon)).size===7"),'approved local outline icons default on for every existing type');
  const beforeIcons=await workspaceStored(),iconCamera=await evaluate("document.querySelector('#world').style.transform");
  await click('#icon-toggle');await noOverlap();
  assert.equal(await evaluate("document.querySelectorAll('.node-type-icon').length"),0);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#icon-toggle')).color"),'rgb(148, 163, 184)');
  assert.deepEqual(await workspaceStored(),beforeIcons);assert.equal(await evaluate("document.querySelector('#world').style.transform"),iconCamera);
  await reload();assert.equal(await evaluate("document.querySelector('#icon-toggle').getAttribute('aria-pressed')"),'false');
  await click('#icon-toggle');await noOverlap();
  const iconAppearance=await evaluate("localStorage.getItem('udon.appearance.v1')");
  await evaluate("window.iconSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.appearance.v1')throw new DOMException('icon quota','QuotaExceededError');return window.iconSetItem.call(this,k,v)}");
  await click('#icon-toggle');
  assert.equal(await evaluate("document.querySelector('#icon-toggle').getAttribute('aria-pressed')"),'true');
  assert.equal(await evaluate("localStorage.getItem('udon.appearance.v1')"),iconAppearance);
  assert.equal(await evaluate("document.querySelectorAll('.node-type-icon').length"),15);
  await evaluate("Storage.prototype.setItem=window.iconSetItem");
  const foldCard='#nodes .node[data-id="demo-1"]',foldButton=`${foldCard} .collapse`;
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
  const foldVisual=()=>evaluate(`(()=>{const node=document.querySelector('${foldCard}'),button=node.querySelector('.collapse'),r=node.getBoundingClientRect();return{symbol:getComputedStyle(button.querySelector('svg')).opacity,dot:getComputedStyle(button,'::after').opacity,width:r.width,height:r.height,expanded:button.getAttribute('aria-expanded')};})()`);
  const foldRest=await foldVisual();
  assert.equal(foldRest.symbol,'0');assert.equal(foldRest.dot,'1','resting child-bearing controls are small gray dots');
  const foldPadding=await evaluate(`(()=>{const r=document.querySelector('${foldCard}').getBoundingClientRect();return{x:r.left+3,y:r.bottom-3};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...foldPadding});
  assert.deepEqual(await foldVisual(),{...foldRest,symbol:'1',dot:'0'},'hovering card padding reveals its symbol without changing card size');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
  assert.deepEqual(await foldVisual(),foldRest,'leaving restores the dot without geometry changes');
  await pointerClick(foldButton);assert.equal((await foldVisual()).expanded,'false');
  await click('#fit');await pointerClick(foldButton);assert.equal((await foldVisual()).expanded,'true');
  await click('#fit');await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
  await evaluate(`document.querySelector('${foldButton}').focus()`);
  await key('Tab');await evaluate(`document.querySelector('${foldButton}').focus()`);
  assert.equal((await foldVisual()).symbol,'1','keyboard-visible focus exposes the complete control');
  await evaluate('document.activeElement.blur()');
  assert(await evaluate(`(()=>{const w=JSON.parse(localStorage.getItem('udon.workspace.v1')),g=w.customers.find(c=>c.id===w.activeCustomerId).graph;return [...document.querySelectorAll('#nodes .node')].every(el=>!!el.querySelector('.collapse')===g.edges.some(e=>e.type==='contains'&&e.source===el.dataset.id));})()`),'only nodes with actual child relationships have a dot/control');
  await noOverlap();
  assert.equal(await evaluate("document.querySelector('#customer-story-tab').textContent"),'STORY');
  assert.equal(await evaluate("document.querySelector('#viewport').getAttribute('aria-label')"),'Story');
  assert.equal(await evaluate("document.querySelector('.canvas-caption,.auto-layout-label')"),null);
  const noProjectSnapshot=await stored();
  await click('#open-projects');
  assert(await evaluate("(()=>{const empty=document.querySelector('#project-focus-host .project-view-empty');return empty?.getClientRects().length&&empty.textContent.includes('还没有事项');})()"));
  assert.equal(await evaluate("document.querySelector('#project-focus-host .project-focus-board,#project-focus-host .project-focus-project-tabs [data-project-id]')"),null);
  assert.deepEqual(await stored(),noProjectSnapshot,'empty project shortcut never invents or changes project data');
  await pointerClick('.project-view-empty [data-open-story]');
  assert(await evaluate("!document.querySelector('.workspace').hidden"),'the empty Track view still opens Story from its own button');
  await pointerClick('#open-projects');await pointerClick('[data-focus-action="show-track-summary"]');
  assert.equal(await evaluate("document.querySelector('.project-focus-track-summary [data-summary-total]')"),null,'ALL hides zero totals when there are no real Tracks');
  assert.deepEqual(await evaluate("(()=>{const empty=document.querySelector('.project-focus-track-summary .project-view-empty');return{title:empty?.querySelector('.track-empty-title')?.textContent,steps:empty?.querySelectorAll('.track-empty-steps li').length,story:empty?.querySelectorAll('[data-open-story]').length};})()"),{title:'还没有事项',steps:3,story:1},'ALL reuses the guided empty Track state');
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('en'))");
  await poll(()=>evaluate("document.querySelector('.project-focus-track-summary .track-empty-title')?.textContent==='No Tracks yet'"));
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.project-focus-track-summary .track-empty-steps strong')].map(step=>step.textContent).concat(document.querySelector('.project-focus-track-summary [data-open-story]').textContent.trim())"),['Open the canvas','Select or create a node','Enable “Track”','Open canvas ↗'],'English empty Track guidance');
  await evaluate("import('/src/i18n.js').then(m=>m.setLocale('zh'))");
  await poll(()=>evaluate("document.querySelector('.project-focus-track-summary .track-empty-title')?.textContent==='还没有事项'"));
  assert.equal(await evaluate("document.querySelector('.project-focus-summary-bar')"),null,'the empty overview has no fictitious colored segment');
  assert.deepEqual(await stored(),noProjectSnapshot);
  await pointerClick('#customer-story-tab');
  assert(await evaluate(`(()=>{
    const graph=JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].graph;
    const a=graph.nodes.find(n=>n.id==='demo-1'),b=graph.nodes.find(n=>n.id==='demo-4'),c=graph.nodes.find(n=>n.id==='demo-5');
    const card=document.querySelector('[data-id="demo-1"]');
    const verticalGap=c.y-b.y-parseFloat(getComputedStyle(document.querySelector('[data-id="demo-4"]')).height);
    return b.x-a.x-a.width===42&&Math.abs(verticalGap-16)<.01&&getComputedStyle(card.querySelector('h3')).fontSize==='13px'&&card.offsetHeight<=36;
  })()`),'compact layout keeps text size and reduces actual horizontal gap and single-card height');
  await pointerClick('[data-id="demo-1"]');
  assert(await evaluate("!!document.querySelector('#node-form')"));
  assert.equal(await evaluate("document.querySelector('[data-picker=\"leftColor\"] .color-swatch[aria-pressed=\"true\"]').dataset.colorValue"),'#8DE971');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-id=\"demo-1\"]')).borderLeftColor"),'rgb(141, 233, 113)');
  assert(await evaluate("(()=>{const n=document.querySelector('[data-id=\"demo-1\"]');return n.classList.contains('custom-left')&&getComputedStyle(n,'::before').content==='none';})()"),'a custom left color has no extra grey line between the strip and the card');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-id=\"demo-1\"]')).boxShadow"),'none');
  assert.equal(await evaluate("document.querySelector('[data-id=\"demo-1\"] .node-status')"),null);
  assert.equal(await evaluate("document.querySelector('[data-id=\"demo-1\"]').title.includes('进行中')"),false);
  assert.equal(await evaluate("document.querySelector('.project-status,#node-form [name=\"status\"],#project-timeline')"),null);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#viewport')).backgroundColor"),'rgb(247, 249, 252)');
  await pointerClick('[data-id="demo-1"]',2);
  await poll(()=>evaluate("document.activeElement===document.querySelector('.inline-input')"));
  assert(await evaluate("document.activeElement.closest('.node').dataset.id==='demo-1'"),'double-click must edit directly inside the card');
  await key('Escape');
  assert.equal(await evaluate('document.querySelector(\'[data-id="demo-1"] .node-secondary\')'),null);
  await fill('textarea[name="subtitle"]','跨区域经营分析\n可选辅助内容，长文字自动换行，不与其他卡片重叠。'.repeat(4));
  await fill('input[name="title"]','全渠道经营分析：跨区域与品类的长期项目追踪，记录更多业务上下文和进度');
  const hiddenFields=(await stored()).nodes.find(n=>n.id==='demo-1');
  assert(hiddenFields.owner&&hiddenFields.detail);
  assert(await evaluate("!document.querySelector('#node-form [name=\"owner\"]')&&!document.querySelector('#node-form [name=\"detail\"]')"));
  await click('.save-node');await noOverlap();
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').owner,hiddenFields.owner);
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').detail,hiddenFields.detail);
  assert((await stored()).nodes.find(n=>n.id==='demo-1').title.includes('长期项目'));
  assert(await evaluate("!!document.querySelector('[data-id=\"demo-1\"] .node-secondary')"));
  assert((await stored()).nodes.find(n=>n.id==='demo-1').subtitle.includes('辅助内容'));
  const beforeResize=(await stored()).nodes.find(n=>n.id==='demo-1');
  const beforeZoom=await evaluate("document.querySelector('#zoom-label').textContent");
  await resizeCard('demo-1',480);
  assert.equal(await evaluate("document.querySelector('#zoom-label').textContent"),beforeZoom,'card resize must not change canvas zoom');
  const wideHeight=await evaluate("document.querySelector('[data-id=\"demo-1\"]').offsetHeight");
  await resizeCard('demo-1',160);
  assert(await evaluate("document.querySelector('[data-id=\"demo-1\"]').offsetHeight")>wideHeight,'narrow text must wrap to increase card height');
  assert(await evaluate("document.querySelector('[data-id=\"demo-1\"] .node-secondary').getBoundingClientRect().width<=document.querySelector('[data-id=\"demo-1\"]').getBoundingClientRect().width"));
  const afterResize=(await stored()).nodes.find(n=>n.id==='demo-1');
  assert.equal(afterResize.x,beforeResize.x);await centeredParents();
  await resizeCard('demo-1',120);await resizeCard('demo-1',640);
  await resizeCard('demo-1',160);
  await evaluate("document.querySelector('[data-id=\"demo-1\"] .node-resize').focus()");
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').width,176);
  {
    // The resize grip keeps its hit area but only shows a grey line on hover, keyboard focus or drag.
    const grip='[data-id="demo-1"] .node-resize';
    const gripState=()=>evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(grip)}),a=getComputedStyle(b,'::after'),s=getComputedStyle(b);return{opacity:a.opacity,color:a.backgroundColor,width:b.offsetWidth,background:s.backgroundColor,outline:s.outlineStyle,focusVisible:b.matches(':focus-visible'),active:b.classList.contains('node-resize--active'),stale:document.querySelectorAll('.node-resize--active').length};})()`);
    let state=await gripState();
    assert(state.focusVisible,'keyboard use on the grip matches :focus-visible');
    assert.equal(state.opacity,'0.55');assert.notEqual(state.outline,'none','keyboard focus keeps the outline');
    assert.equal(state.background,'rgba(0, 0, 0, 0)');
    await evaluate('document.activeElement.blur()');
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:5,y:5});
    state=await gripState();
    assert.deepEqual([state.opacity,state.width,state.background,state.active],['0',10,'rgba(0, 0, 0, 0)',false],'the grip line is hidden by default but keeps its hit area');
    assert.equal(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(grip)}),'::after').width`),'2px');
    const at=await rect(grip);
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...at});
    state=await gripState();
    assert.deepEqual([state.opacity,state.color,state.background],['0.55','rgb(148, 163, 184)','rgba(0, 0, 0, 0)'],'hover shows only a translucent grey line');
    await evaluate("document.querySelector('#viewport').addEventListener('pointerdown',e=>{window.gripPointer=e.pointerId;},{once:true})");
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...at,button:'left',clickCount:1});
    state=await gripState();
    assert.deepEqual([state.active,state.color,state.opacity,state.background],[true,'rgb(100, 116, 139)','1','rgba(0, 0, 0, 0)'],'dragging shows a solid grey line');
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:at.x+20,y:at.y,buttons:1,button:'left'});
    assert((await gripState()).active,'the grip stays active during the drag');
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:at.x+20,y:at.y,button:'left',clickCount:1});
    state=await gripState();
    assert.deepEqual([state.active,state.stale],[false,0],'pointerup clears the active grip');
    await resizeCard('demo-1',176);
    const cancelAt=await rect(grip);
    await evaluate("document.querySelector('#viewport').addEventListener('pointerdown',e=>{window.gripPointer=e.pointerId;},{once:true})");
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...cancelAt,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:cancelAt.x+30,y:cancelAt.y,buttons:1,button:'left'});
    assert((await gripState()).active);
    await evaluate("document.querySelector('#viewport').dispatchEvent(new PointerEvent('pointercancel',{pointerId:window.gripPointer,bubbles:true}))");
    assert.equal((await gripState()).stale,0,'pointercancel clears the active grip');
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:cancelAt.x+30,y:cancelAt.y,button:'left',clickCount:1});
    assert.equal(await evaluate("document.querySelector('[data-id=\"demo-1\"]').offsetWidth"),176,'a canceled resize restores the width');
    await evaluate("document.querySelector('#viewport').addEventListener('pointerdown',e=>{window.gripPointer=e.pointerId;},{once:true})");
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...cancelAt,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:cancelAt.x+30,y:cancelAt.y,buttons:1,button:'left'});
    assert((await gripState()).active);
    await evaluate("document.body.dispatchEvent(new PointerEvent('pointerup',{pointerId:window.gripPointer,bubbles:true}))");
    assert.equal((await gripState()).stale,0,'releasing outside the canvas clears the active grip');
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:cancelAt.x+30,y:cancelAt.y,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:5,y:5});
    await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    assert.equal(await evaluate("matchMedia('(hover:none)').matches"),true);
    assert.equal((await gripState()).opacity,'0.35','touch devices show a faint resize line');
    await send('Emulation.setTouchEmulationEnabled',{enabled:false});
    assert.equal((await gripState()).opacity,'0');
    assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').width,176);
  }
  await noOverlap();await resizeCard('demo-1',480);
  assert(await evaluate(`(()=>{
    const w=JSON.parse(localStorage.getItem('udon.workspace.v1')),data=w.customers.find(c=>c.id===w.activeCustomerId).graph;
    const index=data.edges.findIndex(e=>e.source==='demo-1');
    const edge=data.edges[index],a=data.nodes.find(n=>n.id===edge.source),b=data.nodes.find(n=>n.id===edge.target);
    const card=document.querySelector('[data-id="demo-1"]');
    const height=parseFloat(getComputedStyle(card).height);
    const forward=b.x>=a.x+card.offsetWidth;
    const numbers=document.querySelectorAll('.edge > path')[index].getAttribute('d').match(/-?\\d+(?:\\.\\d+)?/g).map(Number);
    return Math.abs(numbers[0]-(a.x+(forward?card.offsetWidth:card.offsetWidth/2)))<.01&&Math.abs(numbers[1]-(a.y+(forward?height/2:height)))<.01;
  })()`),'edge must start on the resized card boundary');
  await fill('textarea[name="subtitle"]','  \n  ');await click('.save-node');
  assert.equal(await evaluate('document.querySelector(\'[data-id="demo-1"] .node-secondary\')'),null);
  await noOverlap();
  await click('[data-collapse="demo-1"]');
  assert.equal(await evaluate("document.querySelectorAll('[data-id=\"demo-10\"]').length"),0);
  await centeredParents();await click('[data-collapse="demo-1"]');await noOverlap();await centeredParents();
  await click('#close-inspector');await click('#fit');
  await sleep(250);
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').width,480,'automatic layout preserves custom width');
  const viewportRect=await evaluate("(()=>{const r=document.querySelector('#viewport').getBoundingClientRect();return{x:r.left+12,y:r.top+75};})()");
  const from=viewportRect,to={x:from.x+80,y:from.y+35},beforePan=await stored(),beforeTransform=await evaluate("document.querySelector('#world').style.transform");
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...from});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
  for(let i=1;i<=10;i++){await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:from.x+(to.x-from.x)*i/10,y:from.y+(to.y-from.y)*i/10,button:'left',buttons:1});await noOverlap();}
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...to,button:'left',clickCount:1});
  await noOverlap();const dragged=await stored();
  assert.deepEqual(dragged,beforePan,'blank-area panning does not mutate node coordinates or structure');
  assert.notEqual(await evaluate("document.querySelector('#world').style.transform"),beforeTransform);
  await reload();await poll(()=>evaluate("document.querySelectorAll('.node').length===15"));
  assert.deepEqual((await stored()).nodes.map(n=>[n.id,n.x,n.y]),dragged.nodes.map(n=>[n.id,n.x,n.y]));
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').width,480);
  await pointerClick('[data-id="demo-1"]',2);
  await poll(()=>evaluate("document.activeElement===document.querySelector('.inline-input')"));
  await key('Escape');
  await click('#close-inspector');
  await noOverlap();
  // Two multi-level business branches: widening one must not shift the other branch at all.
  await focusCard('demo-6');await key('Tab');await fill('.inline-input','会员画像质量核查');await key('Enter');
  const branchChild=(await stored()).nodes.at(-1).id;
  assert.equal((await stored()).nodes.at(-1).width,160,'inspector child creation uses the minimum canvas width');
  await click('#close-inspector');await click('#fit');
  const localBaseline=new Map((await stored()).nodes.map(n=>[n.id,n.x]));
  const untouchedBranch=['demo-2','demo-6',branchChild,'demo-3','demo-7','demo-8','demo-9','demo-14'];
  for(const width of [400,640,400,224]){
    await resizeCard('demo-4',width);await centeredParents();
    const graph=await stored();
    assert.equal(graph.nodes.find(n=>n.id==='demo-4').x,localBaseline.get('demo-4'));
    for(const id of untouchedBranch)assert.equal(graph.nodes.find(n=>n.id===id).x,localBaseline.get(id),`${id} must not move horizontally`);
  }
  await reload();await poll(()=>evaluate("document.querySelectorAll('.node').length===16"));
  for(const id of untouchedBranch)assert.equal((await stored()).nodes.find(n=>n.id===id).x,localBaseline.get(id));
  await noOverlap();await centeredParents();
  await click('#add');await fill('input[name="title"]','浏览器验收节点 <script>安全文本</script>');await click('[data-node-type="person"]');
  await fill('#node-form [name="subtitle"]','最小宽度的辅助内容自动换行，仍保持上下两层与安全间距');
  await click('.save-node');
  const created=(await stored()).nodes.at(-1);assert.equal(created.type,'person');
  assert.equal(created.width,160,'toolbar creation uses the minimum width without changing legacy defaults');
  assert(await evaluate(`(()=>{const n=document.querySelector('[data-id="${created.id}"]');return n.offsetWidth===160&&!!n.querySelector('.node-secondary')&&!!n.querySelector('.node-resize');})()`));
  assert.equal(await evaluate("document.querySelectorAll('.node script').length"),0);
  await fill('#edge-form select[name="type"]','supports');await fill('#edge-form select[name="target"]','demo-1');await click('#edge-form button[type="submit"]');
  assert((await stored()).edges.some(e=>e.source===created.id&&e.target==='demo-1'&&e.type==='supports'));
  const edge=(await stored()).edges.find(e=>e.source===created.id&&e.target==='demo-1'&&e.type==='supports');
  await click(`[data-edit-edge="${edge.id}"]`);await fill('#edge-form select[name="type"]','owns');await click('#edge-form button[type="submit"]');
  assert.equal((await stored()).edges.find(e=>e.id===edge.id).type,'owns');
  assert(await evaluate("document.querySelector('#node-relations .section-title').textContent.startsWith('节点关联')"));
  await click(`[data-edit-edge="${edge.id}"]`);await fill('#edge-form select[name="type"]','relates');await click('#edge-form button[type="submit"]');
  assert(await evaluate("(()=>{const e=document.querySelector('.edge.cross[data-type=\"relates\"]');return e&&e.querySelector('path')&&e.querySelector('title').textContent.startsWith('关联')&&![...document.querySelectorAll('#edges .edge-label')].some(label=>label.textContent==='关联');})()"),'generic relates links keep their route and hover meaning but no visible label');
  await click(`[data-edit-edge="${edge.id}"]`);await fill('#edge-form select[name="type"]','owns');await click('#edge-form button[type="submit"]');
  await noOverlap();
  // Any node can become a project without changing its type, existing content or links.
  const priorProject=(await stored()).nodes.find(n=>n.id===created.id),semantic=(await stored()).edges.filter(e=>e.type!=='contains');
  await click('input[name="isProject"]');await click('.save-node');
  assert((await stored()).nodes.find(n=>n.id===created.id).isProject);
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).type,priorProject.type);
  assert.equal(await evaluate(`document.querySelector('[data-id="${created.id}"] .node-status')`),null);
  assert.equal(await evaluate("document.querySelector('.project-status,#node-form [name=\"status\"],#project-timeline')"),null);
  await seedLegacyPackage('方案交付','2026-12-10','完成试点交付');
  await seedLegacyPackage('方案评审','2026-12-01','范围与交付物信息');
  await seedLegacyPackage('后续行动','','尚未安排日期');
  const retainedPackages=(await stored()).nodes.find(n=>n.id===created.id).workPackages;
  await click('input[name="isProject"]');await click('.save-node');
  assert.equal(await evaluate("document.querySelector('#project-timeline')"),null);
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).workPackages.length,3);
  await click('input[name="isProject"]');await click('.save-node');
  assert.deepEqual((await stored()).nodes.find(n=>n.id===created.id).workPackages,retainedPackages,'the Track toggle preserves hidden work items');
  await noOverlap();await centeredParents();
  // Palette settings are independent; a bookmark is not the risk dot or a whole-card fill.
  await fill('textarea[name="subtitle"]','项目负责人');
  assert(await evaluate("!!document.querySelector('.palette-settings')&&!document.querySelector('.appearance-settings,#node-form select[name=\"type\"],#add-child,.color-current,.palette-caption')"));
  assert(await evaluate("(()=>{const f=document.querySelector('#node-form'),row=f.firstElementChild;return row.contains(f.elements.isProject)&&!f.contains(document.querySelector('#delete-node'))&&f.querySelector('[data-picker=\"leftColor\"] legend').textContent==='节点'&&f.querySelector('[data-color-descendants]').previousElementSibling.textContent==='继承分支配色';})()"));
  await evaluate("document.querySelector('[data-node-type=\"business\"]').scrollIntoView({block:'center'})");
  await pointerClick('[data-node-type="business"]');
  assert.equal(await evaluate("document.querySelector('[data-node-type=\"business\"]').getAttribute('aria-pressed')"),'true');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).type,'business');
  await evaluate("document.querySelector('[data-node-type=\"person\"]').focus()");
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  assert.equal(await evaluate("document.querySelector('[data-node-type=\"person\"]').getAttribute('aria-pressed')"),'true');
  const bookmarkNone='[data-color-field="highlightColor"][data-color-value=""]';
  const bookmarkSelected=()=>evaluate("[...document.querySelectorAll('[data-picker=\"highlightColor\"] [aria-pressed=\"true\"]')].map(b=>b.dataset.colorValue)");
  assert.deepEqual(await bookmarkSelected(),[''],'unconfigured bookmarks default to None without a preselected color');
  assert.equal(await evaluate("document.querySelector('input[type=\"checkbox\"][name=\"highlighted\"]')"),null,'there is no separate enable-checkbox step');
  const beforeBookmarkDraft=await stored();
  await fill('input[name="title"]','   ');
  await evaluate("window.nodeSettingsForm=document.querySelector('#node-form');window.nodeSettingsTitle=window.nodeSettingsForm.elements.title");
  await click('#icon-toggle');await noOverlap();
  assert(await evaluate("window.nodeSettingsForm===document.querySelector('#node-form')&&window.nodeSettingsTitle.value==='   '"));
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).title,beforeBookmarkDraft.nodes.find(n=>n.id===created.id).title);
  await click('#icon-toggle');await noOverlap();
  await click('[data-color-field="leftColor"][data-color-value="#0078D4"]');
  await click('[data-color-field="highlightColor"][data-color-value="#FF5C39"]');
  assert.deepEqual(await bookmarkSelected(),['#FF5C39']);
  assert.equal(await evaluate("document.querySelector('#node-form [name=\"highlighted\"]').value"),'true');
  const configured=(await stored()).nodes.find(n=>n.id===created.id),beforeConfigured=beforeBookmarkDraft.nodes.find(n=>n.id===created.id);
  assert.equal(configured.leftColor,'#0078D4');assert.equal(configured.highlighted,true);
  assert.equal(configured.title,beforeConfigured.title);assert.equal(configured.subtitle,beforeConfigured.subtitle,'instant colors do not commit either pending text field');
  assert(await evaluate("window.nodeSettingsForm===document.querySelector('#node-form')&&window.nodeSettingsTitle===document.querySelector('#node-form').elements.title&&window.nodeSettingsTitle.value==='   '"));
  await click('input[name="isProject"]');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).isProject,false);
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).title,beforeConfigured.title);
  await click('input[name="isProject"]');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).isProject,true);
  assert(await evaluate("window.nodeSettingsTitle.value==='   '"));
  await fill('input[name="title"]',beforeConfigured.title);
  await click('.save-node');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).leftColor,'#0078D4');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).highlightColor,'#FF5C39');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-id="${created.id}"]')).borderLeftColor`),'rgb(0, 120, 212)');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-id="${created.id}"] .node-bookmark'),'::after').backgroundColor`),'rgb(255, 92, 57)');
  const subtitleTint=await evaluate(`getComputedStyle(document.querySelector('[data-id="${created.id}"] .node-secondary')).backgroundColor`);
  await click('[data-color-field="highlightColor"][data-color-value="#FFFFFF"]');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).leftColor,'#0078D4');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-id="${created.id}"] .node-secondary')).backgroundColor`),subtitleTint);
  const plainBookmark=()=>evaluate(`(()=>{const n=document.querySelector('[data-id="${created.id}"]'),mark=n.querySelector('.node-bookmark'),resize=n.querySelector('.node-resize'),styles=[getComputedStyle(mark),getComputedStyle(mark,'::after')];return mark.offsetWidth===9&&mark.offsetHeight===18&&getComputedStyle(mark,'::before').content==='none'&&getComputedStyle(mark,'::after').clipPath!=='none'&&styles.every(s=>s.filter==='none'&&s.boxShadow==='none'&&s.borderTopWidth==='0px'&&s.outlineWidth==='0px')&&mark.getBoundingClientRect().right<=resize.getBoundingClientRect().left;})()`);
  assert(await plainBookmark(),'white bookmark is a 9×18 solid fill without boundary or shadow');
  await click('#close-inspector');await click('#viewport');assert(await plainBookmark());
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await rect(`[data-id="${created.id}"] h3`)});assert(await plainBookmark(),'hover adds no bookmark decoration');
  await click(`[data-id="${created.id}"]`);assert(await plainBookmark(),'selection adds no bookmark decoration');
  await click(bookmarkNone);
  assert.deepEqual(await bookmarkSelected(),[''],'None unselects every color while retaining the last color internally');
  await click(bookmarkNone);
  assert.equal(await evaluate(`document.querySelector('[data-id="${created.id}"] .node-bookmark')`),null);
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).highlightColor,'#FFFFFF','disabling preserves chosen highlight color');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).leftColor,'#0078D4');
  await evaluate("document.querySelector('[data-picker=\"highlightColor\"]').scrollIntoView({block:'center'})");
  await writeFile(resolve('artifacts','bookmark-none.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click('#undo');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).highlighted,true,'undo restores the previously configured bookmark');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).highlightColor,'#FFFFFF');
  await click(`[data-id="${created.id}"]`);
  assert.deepEqual(await bookmarkSelected(),['#FFFFFF']);
  await click(bookmarkNone);
  await click('[data-color-field="highlightColor"][data-color-value="#FF5C39"]');
  await click('[data-id="demo-0"]');await click(`[data-id="${created.id}"]`);
  assert.deepEqual(await bookmarkSelected(),['#FF5C39'],'color selection and enabled state survive isolated form-draft restoration');
  const beforeInvalidBookmark=await stored(),bookmarkTitle=beforeInvalidBookmark.nodes.find(n=>n.id===created.id).title;
  await fill('#node-form [name="title"]','');await click('.save-node');
  assert.deepEqual(await stored(),beforeInvalidBookmark,'invalid form data does not commit the bookmark or other fields');
  assert.deepEqual(await bookmarkSelected(),['#FF5C39']);
  await fill('#node-form [name="title"]',bookmarkTitle);await click('.save-node');
  await reload();await click(`[data-id="${created.id}"]`);
  assert.deepEqual(await bookmarkSelected(),['#FF5C39'],'existing configured bookmarks retain enabled state and exact color after refresh');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).leftColor,'#0078D4');
  await noOverlap();await centeredParents();
  // Immediate settings persist only their own fields; failures keep the original graph and live text.
  const beforeSettingsFailure=await stored();
  await fill('input[name="title"]','保存失败仍保留的标题草稿');
  await evaluate("window.nodeSettingsSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('node settings quota','QuotaExceededError');return window.nodeSettingsSetItem.call(this,k,v)}");
  await click('[data-color-field="highlightColor"][data-color-value="#FFFFFF"]');
  assert.deepEqual(await stored(),beforeSettingsFailure);
  assert.deepEqual(await bookmarkSelected(),['#FF5C39']);
  await click('input[name="isProject"]');
  assert.equal(await evaluate("document.querySelector('#node-form').elements.isProject.checked"),true);
  assert.deepEqual(await stored(),beforeSettingsFailure);
  assert.equal(await evaluate("document.querySelector('#node-form').elements.title.value"),'保存失败仍保留的标题草稿');
  assert(await evaluate("document.querySelector('#toast').classList.contains('error')"));
  await evaluate("Storage.prototype.setItem=window.nodeSettingsSetItem");
  await fill('input[name="title"]',beforeSettingsFailure.nodes.find(n=>n.id===created.id).title);
  await click('[data-id="demo-1"]');
  assert(await evaluate("(()=>{const faint=[...document.querySelectorAll('.edge.cross:not(.edge-active) path')],active=document.querySelector('.edge.cross.edge-active path');return faint.length>0&&faint.every(p=>getComputedStyle(p).opacity==='0.34')&&active&&getComputedStyle(active).opacity==='1';})()"),'only inactive dashed lines become lighter; selected relationships remain distinct');
  const beforeParentColor=await stored();
  await click('[data-color-field="leftColor"][data-color-value="#0078D4"]');
  const beforeChildrenColor=await stored();
  await fill('input[name="title"]','   ');
  await evaluate("Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('child color quota','QuotaExceededError');return window.nodeSettingsSetItem.call(this,k,v)}");
  await click('[data-color-descendants]');assert.deepEqual(await stored(),beforeChildrenColor);
  await evaluate("Storage.prototype.setItem=window.nodeSettingsSetItem");
  await click('[data-color-descendants]');
  const childrenColored=await stored(),coloredIds=['demo-4','demo-5','demo-10','demo-11','demo-12','demo-13'];
  for(const node of childrenColored.nodes){
    const previous=beforeChildrenColor.nodes.find(n=>n.id===node.id);
    assert.equal(node.leftColor,coloredIds.includes(node.id)?'#8DC8E8':previous.leftColor);
    assert.deepEqual({...node,leftColor:previous.leftColor},previous);
  }
  assert.equal(await evaluate("document.querySelector('#node-form').elements.title.value"),'   ');
  await fill('input[name="title"]',beforeChildrenColor.nodes.find(n=>n.id==='demo-1').title);
  await click('#undo');assert.deepEqual(await stored(),beforeChildrenColor,'one undo restores all child colors together');
  await click('#undo');assert.deepEqual(await stored(),beforeParentColor);
  await click('#add');await fill('input[name="title"]','删除确认验收');await click('.save-node');
  const deleteId=(await stored()).nodes.at(-1).id,deleteSnapshot=await stored();
  await fill('input[name="title"]','');
  await click('#delete-node');await click('#confirm-no');
  assert.deepEqual(await stored(),deleteSnapshot);assert.equal(await evaluate("document.querySelector('#node-form').elements.title.value"),'');
  await evaluate("Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('delete quota','QuotaExceededError');return window.nodeSettingsSetItem.call(this,k,v)}");
  await click('#delete-node');await click('#confirm-yes');
  assert.deepEqual(await stored(),deleteSnapshot);assert(await evaluate("!!document.querySelector('#node-form')"));
  await evaluate("Storage.prototype.setItem=window.nodeSettingsSetItem");
  await click('#delete-node');await click('#confirm-yes');
  assert(!(await stored()).nodes.some(n=>n.id===deleteId),'confirmed deletion does not submit or validate the dirty empty title');
  await click('#undo');assert((await stored()).nodes.some(n=>n.id===deleteId));
  await click(`[data-id="${deleteId}"]`);await click('#delete-node');await click('#confirm-yes');
  await noOverlap();
  // Structural dragging previews an insertion, moves the subtree and never writes free coordinates.
  await structureDrop('demo-1','demo-2','after');
  const children=async parent=>(await stored()).edges.filter(e=>e.type==='contains'&&e.source===parent).sort((a,b)=>a.order-b.order).map(e=>e.target);
  assert.deepEqual(await children('demo-0'),['demo-2','demo-1','demo-3']);
  await structureDrop('demo-4','demo-1','after');
  assert.equal((await stored()).edges.find(e=>e.type==='contains'&&e.target==='demo-4').source,'demo-0','dropping at parent sibling position promotes one level');
  assert((await stored()).edges.some(e=>e.type==='contains'&&e.source==='demo-4'&&e.target==='demo-11'),'descendants stay attached');
  await structureDrop('demo-4','demo-2','child',true,'padding');
  assert.equal((await stored()).edges.find(e=>e.type==='contains'&&e.target==='demo-4').source,'demo-2');
  await structureDrop('demo-2','demo-11','child',false);
  assert.deepEqual((await stored()).edges.filter(e=>e.type!=='contains'),semantic,'structure changes must not rewrite semantic links');
  await click('[data-id="demo-4"]');
  const invalidBefore=await stored(),invalidFrom=await rect('[data-id="demo-4"] h3');
  const blank=await evaluate("(()=>{const r=document.querySelector('#viewport').getBoundingClientRect();return{x:r.left+8,y:r.top+55};})()");
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...invalidFrom,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...blank,button:'left',buttons:1});
  assert(await evaluate("document.querySelector('#drop-message').textContent.includes('无有效目标')"));
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...blank,button:'left',clickCount:1});
  assert.deepEqual(await stored(),invalidBefore,'blank drop never creates a free-coordinate layout');
  // Multi-parent nodes require an explicit relation decision rather than silent link deletion.
  await click('[data-id="demo-4"]');
  await fill('#edge-form select[name="type"]','contains');await fill('#edge-form select[name="direction"]','in');await fill('#edge-form select[name="target"]','demo-1');await click('#edge-form button[type="submit"]');
  const sharedEdge=(await stored()).edges.find(e=>e.source==='demo-1'&&e.target==='demo-4'&&e.type==='contains');
  const beforeSharedColor=await stored();await click('[data-color-descendants]');
  assert.deepEqual(await stored(),beforeSharedColor);
  assert(await evaluate("document.querySelector('#toast').textContent.includes('多个包含父级')"));
  const beforeAmbiguous=await stored(),ambiguousFrom=await rect('[data-id="demo-4"] h3');
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...ambiguousFrom,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:ambiguousFrom.x+12,y:ambiguousFrom.y,button:'left',buttons:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:ambiguousFrom.x+12,y:ambiguousFrom.y,button:'left',clickCount:1});
  assert(await evaluate("document.querySelector('#toast').textContent.includes('多个父级')"));
  assert.deepEqual(await stored(),beforeAmbiguous);
  await click(`[data-edge="${sharedEdge.id}"]`);await click('#confirm-yes');
  await poll(async()=>!(await stored()).edges.some(e=>e.id===sharedEdge.id));
  await noOverlap();await centeredParents();
  // Independent customer workspaces: empty creation, naming, content, packages, colors and cameras.
  await click('#close-inspector');await sleep(250);
  const customerA=(await workspaceStored()).activeCustomerId,graphA=await stored();
  const cameraA=(await workspaceStored()).customers.find(c=>c.id===customerA).viewport;
  await click('#add-customer');await fill('#customer-name','星川制造');
  await click('#customer-form button[type="submit"]');
  await poll(async()=>(await workspaceStored()).customers.length===2);
  const customerB=(await workspaceStored()).activeCustomerId;
  assert.deepEqual((await stored()).nodes,[]);
  assert(await evaluate("document.querySelector('#empty-search').textContent.includes('空白工作区')"));
  await click('#add');await fill('input[name="title"]','星川制造根节点');
  await click('[data-node-type="customer"]');
  await click('input[name="isProject"]');
  await click('[data-color-field="leftColor"][data-color-value="#FFB900"]');await click('.save-node');
  await seedLegacyPackage('独立工作包','2026-12-20','不属于第一工作区');
  const graphB=await stored();assert.equal(graphB.nodes.length,1);
  await click('#zoom-in');
  const secondTransform=await evaluate("document.querySelector('#world').style.transform");
  await reload();await poll(()=>evaluate("document.querySelectorAll('.customer-icon').length===2"));
  assert.notEqual(await evaluate("document.querySelector('#world').style.transform"),secondTransform,'reloading Story restores Fit, not the last manual zoom');
  const cameraB=(await workspaceStored()).customers.find(c=>c.id===customerB).viewport;
  assert.equal(await evaluate("document.querySelector('#rename-customer').textContent"),'星川制造');
  assert(await evaluate("document.querySelector('#rename-customer').closest('#page-title')!==null"),'the customer name itself is the rename button');
  await evaluate("document.querySelector('#rename-customer').focus()");
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await poll(()=>evaluate("document.activeElement?.id==='rename-customer-input'"));
  assert(!await evaluate("document.querySelector('#customer-dialog').open"),'renaming edits the title in place without a dialog');
  await fill('#rename-customer-input','   ');await key('Enter');
  assert(await evaluate("document.activeElement?.id==='rename-customer-input'&&document.querySelector('#rename-customer-input').validationMessage==='请输入工作区名称。'"),'empty names keep the inline editor with the original validation');
  assert.equal((await workspaceStored()).customers.find(c=>c.id===customerB).name,'星川制造');
  await key('Escape');await poll(()=>evaluate("!document.querySelector('#rename-customer-input')&&!document.querySelector('#rename-customer').hidden"));
  await pointerClick('#rename-customer');await poll(()=>evaluate("!!document.querySelector('#rename-customer-input')"));
  await fill('#rename-customer-input','星川制造 · 重点工作区');await key('Enter');
  await poll(async()=>(await workspaceStored()).customers.find(c=>c.id===customerB).name==='星川制造 · 重点工作区');
  assert.equal((await workspaceStored()).customers.find(c=>c.id===customerB).name,'星川制造 · 重点工作区');
  assert.deepEqual((await stored()).nodes.map(n=>[n.id,n.title]),graphB.nodes.map(n=>[n.id,n.title]),'workspace rename does not change any card title');
  await click(`#customer-nav [data-customer="${customerA}"]`);
  await poll(async()=>(await workspaceStored()).activeCustomerId===customerA);
  assert.deepEqual(await stored(),graphA);
  assert.deepEqual((await workspaceStored()).customers.find(c=>c.id===customerA).viewport,cameraA);
  await click(`[data-id="${created.id}"]`);await fill('input[name="title"]','   ');
  await click(`#customer-nav [data-customer="${customerB}"]`);
  await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));
  assert(await evaluate("document.querySelector('#confirm-title').textContent.includes('未保存')"));
  await click('#confirm-no');
  assert.equal((await workspaceStored()).activeCustomerId,customerA);
  assert.equal(await evaluate("document.querySelector('input[name=\"title\"]').value"),'   ');
  await fill('input[name="title"]','不应静默丢失的草稿');
  await click('.save-node');
  await click(`#customer-nav [data-customer="${customerB}"]`);
  await poll(async()=>(await workspaceStored()).activeCustomerId===customerB);
  assert.deepEqual(await stored(),graphB);
  assert.deepEqual((await workspaceStored()).customers.find(c=>c.id===customerB).viewport,cameraB);
  await click(`[data-id="${graphB.nodes[0].id}"]`);await fill('input[name="title"]','   ');await fill('textarea[name="subtitle"]','明确放弃的未保存工作区草稿');
  await click('#home-button');await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(async()=>(await workspaceStored()).view==='home');
  assert.deepEqual((await workspaceStored()).customers.find(c=>c.id===customerB).graph,graphB,'explicit discard does not commit draft fields');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.workspace')).display"),'none');
  assert.deepEqual(await railOrder(),[customerA,customerB]);
  assert.equal(await evaluate("getComputedStyle(document.body).backgroundColor"),'rgba(0, 0, 0, 0)');
  assert.equal(await evaluate("getComputedStyle(document.documentElement).backgroundColor"),'rgb(248, 250, 252)');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.primary')).backgroundColor"),'rgb(37, 99, 235)');
  await mkdir('artifacts',{recursive:true});
  await evaluate("document.querySelector('#toast').hidden=true");
  await writeFile(resolve('artifacts','customers-home.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await reload();assert.deepEqual(await railOrder(),[customerA,customerB]);
  assert.equal((await workspaceStored()).view,'home');
  await click(railCustomer(customerB));
  await poll(async()=>(await workspaceStored()).view==='customer');
  assert.deepEqual(await stored(),graphB);
  assert.deepEqual((await workspaceStored()).customers.find(c=>c.id===customerB).viewport,cameraB);
  // A legacy backup replaces only the active customer's graph, not other clients.
  const legacyReplacement=structuredClone(graphB);legacyReplacement.nodes[0].detail='Legacy restore fixture';
  await importFile(JSON.stringify(legacyReplacement));await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));
  assert(await evaluate("document.querySelector('#confirm-title').textContent.includes('当前工作区')"));
  await click('#confirm-yes');await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('导入完成')"));
  assert.deepEqual(await stored(),legacyReplacement);
  assert.equal((await workspaceStored()).customers.length,2);
  assert.equal((await workspaceStored()).customers.find(c=>c.id===customerA).graph.nodes.find(n=>n.id===created.id).title,'不应静默丢失的草稿');
  await click('#undo');await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  assert.deepEqual(await stored(),graphB);
  await click(`#customer-nav [data-customer="${customerA}"]`);await poll(async()=>(await workspaceStored()).activeCustomerId===customerA);
  await noOverlap();await centeredParents();
  // Independent node drafts survive folding and switching; hidden work items stay intact.
  await focusCard(created.id);await key('Tab');await fill('.inline-input','项目协作子项');await key('Enter');
  await click(`[data-id="${created.id}"]`);
  const projectOriginal=(await stored()).nodes.find(n=>n.id===created.id).title;
  await fill('input[name="title"]','   ');
  await click(`[data-collapse="${created.id}"]`);
  assert.equal(await evaluate("document.querySelector('input[name=\"title\"]').value"),'   ','folding preserves an invalid node form draft');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).title,projectOriginal);
  await click(`#customer-nav [data-customer="${customerB}"]`);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-no');
  assert.equal(await evaluate("document.querySelector('input[name=\"title\"]').value"),'   ');
  const hiddenPackages=(await stored()).nodes.find(n=>n.id===created.id).workPackages;
  assert.equal(await evaluate("document.querySelector('#project-timeline,.new-package')"),null);
  await click('[data-id="demo-1"]');await click(`[data-id="${created.id}"]`);
  assert.equal(await evaluate("document.querySelector('input[name=\"title\"]').value"),'   ','drafts are isolated by customer/node');
  await fill('input[name="title"]',projectOriginal);await click('.save-node');
  assert.deepEqual((await stored()).nodes.find(n=>n.id===created.id).workPackages,hiddenPackages,'editing the node preserves all hidden work item fields');
  await click('#home-button');
  await poll(async()=>(await workspaceStored()).view==='home');
  await click(`#customer-nav [data-customer="${customerA}"]`);await poll(async()=>(await workspaceStored()).view==='customer');
  // Blank clicks clear selection, drags and connector clicks do not; hidden drafts remain recoverable.
  await focusCard('demo-1');await click('#fit');
  const blankPoint=await evaluate("(()=>{const r=document.querySelector('#viewport').getBoundingClientRect();return{x:r.x+8,y:r.y+65};})()");
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...blankPoint,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:blankPoint.x+45,y:blankPoint.y+20,buttons:1,button:'left'});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:blankPoint.x+45,y:blankPoint.y+20,button:'left',clickCount:1});
  assert(await evaluate("document.querySelector('[data-id=\"demo-1\"]').classList.contains('selected')"),'panning keeps the selected node');
  const edgePoint=await evaluate("(()=>{const path=document.querySelector('.edge>path'),p=path.getPointAtLength(8),q=new DOMPoint(p.x,p.y).matrixTransform(path.getScreenCTM());return{x:q.x,y:q.y};})()");
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...edgePoint,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...edgePoint,button:'left',clickCount:1});
  assert(await evaluate("document.querySelector('[data-id=\"demo-1\"]').classList.contains('selected')"),'connector clicks are not blank clicks');
  const blankClick=async()=>{
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...blankPoint});
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...blankPoint,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',...blankPoint,button:'left',clickCount:1});
  };
  await blankClick();
  assert.equal(await evaluate("document.querySelector('.node.selected')"),null);
  assert.equal(await evaluate("document.querySelectorAll('.node-move,.node-status').length"),0);
  const handleGeometry=()=>evaluate("(()=>{const n=document.querySelector('[data-id=\"demo-0\"]'),t=n.querySelector('h3');return[n.offsetWidth,n.offsetHeight,t.offsetLeft];})()");
  const unselectedGeometry=await handleGeometry(),hoverPoint=await rect('[data-id="demo-0"] h3');
  assert(await evaluate("(()=>{const n=document.querySelector('[data-id=\"demo-0\"]'),t=n.querySelector('h3'),m=n.querySelector('.node-main'),gap=n.querySelector('.node-drag-space'),scale=n.getBoundingClientRect().width/n.offsetWidth;return Math.abs((t.getBoundingClientRect().left-m.getBoundingClientRect().left)/scale-parseFloat(getComputedStyle(m).paddingLeft)-3.5-4)<.03&&getComputedStyle(gap).width==='3.5px'&&!gap.textContent;})()"),'the removed handle leaves a blank half-width spacer without changing padding or gap');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...hoverPoint});
  assert.equal(await evaluate("document.querySelector('[data-id=\"demo-0\"] .node-move')"),null);
  assert.equal(await evaluate("document.querySelector('[data-id=\"demo-0\"]').classList.contains('selected')"),false);
  await key('ArrowRight');await evaluate("document.querySelector('[data-id=\"demo-0\"]').focus({preventScroll:true})");
  assert(await evaluate("document.querySelector('[data-id=\"demo-0\"]').classList.contains('selected')"));
  assert.equal(await evaluate("document.querySelector('[data-id=\"demo-0\"] .node-move')"),null);
  assert.deepEqual(await handleGeometry(),unselectedGeometry,'selection does not shift card dimensions or text');
  await blankClick();
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#inspector')).display"),'none');
  const blankCount=(await stored()).nodes.length;await key('Enter');await key('Tab');
  assert.equal((await stored()).nodes.length,blankCount);assert.equal(await evaluate("document.querySelector('.inline-input')"),null);
  await click('[data-id="demo-1"]');const blankOriginal=(await stored()).nodes.find(n=>n.id==='demo-1').title;
  await fill('input[name="title"]','   ');await blankClick();
  assert.equal(await evaluate("document.querySelector('.node.selected')"),null);
  await click('[data-id="demo-1"]');
  assert.equal(await evaluate("document.querySelector('input[name=\"title\"]').value"),'   ');
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').title,blankOriginal);
  await fill('input[name="title"]',blankOriginal);
  await pointerClick('[data-id="demo-1"] h3',2);await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  await fill('.inline-input','卡外点击自动保存整卡');
  await pointerClick('.inline-input[data-field="subtitle"]');
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').title,blankOriginal,'moving between the two inputs does not submit');
  await fill('.inline-input[data-field="subtitle"]','同时保存的辅助内容');await blankClick();
  await poll(()=>evaluate("!document.querySelector('.inline-input')"));
  assert.equal(await evaluate("document.querySelector('.node.selected')"),null);
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').title,'卡外点击自动保存整卡');
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').subtitle,'同时保存的辅助内容');
  assert.equal(await evaluate("document.querySelector('#confirm-dialog').open"),false);
  await click('#undo');
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').title,blankOriginal);
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').subtitle,'');
  // Real on-canvas editing, native CDP Chinese composition, selection and explicit commit/cancel.
  await click('#fit');await pointerClick('[data-id="demo-1"] h3',2);
  await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  assert.equal(await evaluate("document.querySelectorAll('.inline-editor textarea').length"),2);
  assert.equal(await evaluate("document.querySelector('.inline-editor').children.length"),2);
  assert.equal(await evaluate("document.querySelector('.inline-editor').textContent.trim()"),blankOriginal);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#inspector')).display"),'none');
  assert.equal(await evaluate("document.querySelector('[data-inline-subtitle]')"),null);
  assert(await evaluate("(()=>{const card=document.querySelector('.inline-editing');return [...card.children].filter(el=>getComputedStyle(el).display!=='none').every(el=>el.matches('.inline-editor'));})()"));
  const inlineCount=(await stored()).nodes.length,oldTitle=(await stored()).nodes.find(n=>n.id==='demo-1').title;
  await send('Input.imeSetComposition',{text:'中文项目',selectionStart:4,selectionEnd:4});
  await key('Enter');
  assert(await evaluate("!!document.querySelector('.inline-input')"),'IME confirmation cannot submit the node or add a sibling');
  assert.equal((await stored()).nodes.length,inlineCount);
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').title,oldTitle);
  await send('Input.insertText',{text:'中文项目就地编辑'});
  assert(await evaluate("document.querySelector('.inline-input').value.includes('中文项目就地编辑')"));
  await fill('.inline-input','中文项目就地编辑');
  const beforeTextSelect=await evaluate("document.querySelector('#world').style.transform");
  await evaluate("document.querySelector('.inline-input').setSelectionRange(0,0)");
  await key('ArrowRight',8);
  assert(await evaluate("document.querySelector('.inline-input').selectionEnd>document.querySelector('.inline-input').selectionStart"),'shift-arrow selects text normally');
  await key('Backspace');
  assert.equal(await evaluate("document.querySelector('#world').style.transform"),beforeTextSelect);
  assert.equal((await stored()).nodes.length,inlineCount);
  await fill('.inline-input','中文项目就地编辑');
  await key('Enter');await poll(()=>evaluate("!document.querySelector('.inline-input')"));
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').title,'中文项目就地编辑');
  await noOverlap();await centeredParents();
  await click('#fit');await pointerClick('[data-id="demo-1"] h3',2);
  await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  await fill('.inline-input','   ');await key('Enter');
  assert(await evaluate("document.querySelector('#toast').textContent.includes('标题不能为空')"));
  await pointerClick('#home-button');
  assert.equal((await workspaceStored()).view,'customer');
  assert(await evaluate("document.activeElement===document.querySelector('.inline-input')"));
  assert.equal(await evaluate("document.querySelector('#confirm-dialog').open"),false);
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').title,'中文项目就地编辑');
  await key('Escape');assert.equal(await evaluate("document.querySelector('.inline-input')"),null);
  // Failed persistence keeps both fields and blocks the pending outside action.
  await pointerClick('[data-id="demo-1"]',2);await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  await fill('.inline-input','保存失败仍保留的标题');
  await fill('.inline-input[data-field="subtitle"]','保存失败仍保留的下层');
  await evaluate("window.inlineSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('Inline quota test','QuotaExceededError')}");
  const beforeInlineQuota=await stored();
  await pointerClick('#home-button');
  assert.equal((await workspaceStored()).view,'customer');
  assert.deepEqual(await stored(),beforeInlineQuota);
  assert.equal(await evaluate("document.querySelector('.inline-input').value"),'保存失败仍保留的标题');
  assert.equal(await evaluate("document.querySelector('.inline-input[data-field=\"subtitle\"]').value"),'保存失败仍保留的下层');
  assert(await evaluate("document.querySelector('#save-state').textContent.includes('本机存储写不进去')"));
  // A refused local write shows the local banner: export a backup now and keep the page open.
  assert.deepEqual(await evaluate("(()=>{const b=document.querySelector('#save-banner');return {hidden:b.hidden,state:b.dataset.state,msg:b.querySelector('.msg').textContent,buttons:[...b.querySelectorAll('[data-save-action]')].map(x=>[x.dataset.saveAction,x.textContent])}})()"),
    {hidden:false,state:'local',msg:'⚠ 本机存储写不进去（本机版）。 马上导出备份，别关页面。',buttons:[['backup','导出备份']]});
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert(await evaluate("(()=>{const b=document.querySelector('#save-banner').getBoundingClientRect();return document.scrollingElement.scrollWidth<=innerWidth&&b.left>=0&&b.right<=innerWidth&&b.height>0})()"),'the local banner wraps inside 390px');
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});await sleep(150);
  {
    // 导出备份 is not swallowed by the open editor, and the backup carries the text storage refused.
    const dir=resolve(profile,'inline-quota-backup');await mkdir(dir,{recursive:true});
    await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir});await sleep(250);
    await click('#save-banner [data-save-action="backup"]');
    const file=resolve(dir,`Story-全部数据备份-${new Date().toISOString().slice(0,10)}.json`);
    const backup=JSON.parse(await poll(async()=>{try{return await readFile(file,'utf8');}catch{return null;}}));
    const node=backup.customers.find(c=>c.id===backup.activeCustomerId).graph.nodes.find(n=>n.id==='demo-1');
    assert.deepEqual([node.title,node.subtitle],['保存失败仍保留的标题','保存失败仍保留的下层'],'the local backup includes the unsaved inline text');
    assert.equal(await evaluate("document.querySelector('.inline-input').value"),'保存失败仍保留的标题','exporting keeps the editor open');
    assert.equal(await evaluate("document.querySelector('.inline-input[data-field=\"subtitle\"]').value"),'保存失败仍保留的下层');
    assert.deepEqual(await stored(),beforeInlineQuota);
  }
  await evaluate("Storage.prototype.setItem=window.inlineSetItem;delete window.inlineSetItem");
  await pointerClick('[data-id="demo-2"]');
  assert(await evaluate("document.querySelector('[data-id=\"demo-2\"]').classList.contains('selected')"),'the intended outside node click still executes after successful save');
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').subtitle,'保存失败仍保留的下层');
  assert(await evaluate("document.querySelector('#save-banner').hidden"),'the local banner disappears once a write succeeds');
  await click('#undo');
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').title,beforeInlineQuota.nodes.find(n=>n.id==='demo-1').title);
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').subtitle,beforeInlineQuota.nodes.find(n=>n.id==='demo-1').subtitle);
  await click('[data-id="demo-1"]');
  await pointerClick('[data-id="demo-1"]',2);await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  await pointerClick('.inline-input[data-field="subtitle"]');
  await evaluate("window.inlineReference=document.querySelector('.inline-input[data-field=\"subtitle\"]')");
  for(const text of ['项目',' · 数字化','负责人'])await send('Input.insertText',{text});
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:8,text:'\r',unmodifiedText:'\r'});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:8});
  assert(await evaluate("window.inlineReference.value.includes('\\n')"),'Shift+Enter inserts a newline instead of submitting');
  await send('Input.insertText',{text:'推进方案'});
  assert(await evaluate("document.activeElement===window.inlineReference&&document.querySelector('.inline-input[data-field=\"subtitle\"]')===window.inlineReference"),'typing retains the actual textarea and focus');
  const selectionStart=await evaluate("(()=>{const r=window.inlineReference.getBoundingClientRect();return{x:r.x+6,y:r.y+Math.min(10,r.height/2),end:r.x+Math.min(90,r.width-6)};})()");
  const selectionCamera=await evaluate("document.querySelector('#world').style.transform");
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:selectionStart.x,y:selectionStart.y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:selectionStart.end,y:selectionStart.y,buttons:1,button:'left'});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:selectionStart.end,y:selectionStart.y,button:'left',clickCount:1});
  assert(await evaluate("window.inlineReference.selectionEnd>window.inlineReference.selectionStart"),'pointer dragging selects inline text');
  assert.equal(await evaluate("document.querySelector('#world').style.transform"),selectionCamera,'text selection cannot pan the canvas');
  await mkdir('artifacts',{recursive:true});
  await evaluate("document.querySelector('#toast').hidden=true");
  await writeFile(resolve('artifacts','inline-editing.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await fill('.inline-input[data-field="subtitle"]','数字化负责人 · 项目推进信息。'.repeat(30));await noOverlap();await centeredParents();
  assert(await evaluate("document.activeElement===window.inlineReference"),'wrapping and auto-layout do not recreate the editor');
  await pointerClick('#page-title');
  assert.equal(await evaluate("document.querySelector('.inline-input')"),null,'outside clicks submit instead of leaving a draft');
  assert((await stored()).nodes.find(n=>n.id==='demo-1').subtitle.includes('数字化负责人'));
  await poll(()=>evaluate("!!document.querySelector('#rename-customer-input')"));
  await key('Escape');await poll(()=>evaluate("!document.querySelector('#rename-customer-input')"));
  await click('#fit');await pointerClick('[data-id="demo-1"] h3',2);await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  await fill('.inline-input[data-field="subtitle"]','项目 · 数字化负责人');await key('Enter');
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').subtitle,'项目 · 数字化负责人');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-id=\"demo-1\"] .node-secondary')).backgroundColor"),'rgb(248, 250, 252)');
  await click('#fit');await pointerClick('[data-id="demo-1"] .node-secondary',2);
  await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  await fill('.inline-input[data-field="subtitle"]',' \n ');await key('Enter');
  assert.equal(await evaluate("document.querySelector('[data-id=\"demo-1\"] .node-secondary')"),null);
  await click('#undo');assert.equal((await stored()).nodes.find(n=>n.id==='demo-1').subtitle,'项目 · 数字化负责人');
  await noOverlap();await centeredParents();
  // Enter creates the immediately following sibling. A new node is a draft until its title commits.
  await focusCard('demo-1');const priorKeyboard=await stored(),priorVisible=await evaluate("document.querySelectorAll('.node').length");
  await key('Enter');await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  assert.equal((await stored()).nodes.length,priorKeyboard.nodes.length);
  assert.equal(await evaluate("document.querySelectorAll('.node').length"),priorVisible+1);
  await fill('.inline-input','键盘同级项');await key('Enter');
  const sibling=(await stored()).nodes.find(n=>n.title==='键盘同级项');
  assert.equal(sibling.width,160,'Enter siblings do not inherit a wider source');
  const withSibling=await stored();
  assert(priorKeyboard.nodes.every(n=>withSibling.nodes.find(item=>item.id===n.id).width===n.width),'creating a minimum-width card preserves every existing saved width');
  let ordered=(await stored()).edges.filter(e=>e.source==='demo-0'&&e.type==='contains').sort((a,b)=>a.order-b.order).map(e=>e.target);
  assert.equal(ordered[ordered.indexOf('demo-1')+1],sibling.id);
  assert.equal(await evaluate("document.activeElement.dataset.id"),sibling.id,'commit returns focus to the selected card for continuous entry');
  await key('Enter');await poll(()=>evaluate("!!document.querySelector('.inline-input')"));await key('Escape');
  await focusCard('demo-2');await click('[data-collapse="demo-2"]');
  assert((await stored()).nodes.find(n=>n.id==='demo-2').collapsed);
  const beforeChildren=(await stored()).edges.filter(e=>e.source==='demo-2'&&e.type==='contains').sort((a,b)=>a.order-b.order).map(e=>e.target);
  await evaluate("document.querySelector('[data-id=\"demo-2\"]').focus({preventScroll:true})");
  await key('Tab');await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  await fill('.inline-input','键盘末尾子项');await key('Enter');
  const childNode=(await stored()).nodes.find(n=>n.title==='键盘末尾子项');
  assert.equal(childNode.width,160,'Tab children use the minimum canvas width');
  ordered=(await stored()).edges.filter(e=>e.source==='demo-2'&&e.type==='contains').sort((a,b)=>a.order-b.order).map(e=>e.target);
  assert.deepEqual(ordered,[...beforeChildren,childNode.id]);assert(!(await stored()).nodes.find(n=>n.id==='demo-2').collapsed);
  await noOverlap();await centeredParents();
  await click('#undo');assert((await stored()).nodes.find(n=>n.id==='demo-2').collapsed);
  await click('[data-collapse="demo-2"]');
  await focusCard('demo-0');const beforeRoot=await stored(),customerCount=(await workspaceStored()).customers.length;
  await key('Enter');await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  await fill('.inline-input','同一画布的同级根');await key('Enter');
  const rootNode=(await stored()).nodes.find(n=>n.title==='同一画布的同级根');
  assert.equal(rootNode.width,160);
  assert(!(await stored()).edges.some(e=>e.type==='contains'&&e.target===rootNode.id));
  assert.equal((await workspaceStored()).customers.length,customerCount);
  await click('#undo');assert.deepEqual(await stored(),beforeRoot);
  await focusCard('demo-0');const beforeCancel=await stored();
  await key('Tab');await poll(()=>evaluate("!!document.querySelector('.inline-input')"));await key('Enter');
  assert(await evaluate("document.querySelector('#toast').textContent.includes('标题不能为空')"));
  await key('Escape');assert.deepEqual(await stored(),beforeCancel,'canceling a new draft creates neither node nor saved placeholder');
  // Focused controls, composition and modifier keys keep their ordinary keyboard behavior.
  const controlCount=(await stored()).nodes.length;
  await evaluate("document.querySelector('#search').focus()");await key('Enter');await key('Tab');
  assert.equal((await stored()).nodes.length,controlCount);assert.equal(await evaluate("document.querySelector('.inline-input')"),null);
  await focusCard('demo-0');
  await evaluate(`{
    const node=document.querySelector('[data-id="demo-0"]');
    for(const flags of [{ctrlKey:true},{altKey:true},{metaKey:true},{shiftKey:true},{isComposing:true}])node.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...flags}));
    node.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));
  }`);
  assert.equal((await stored()).nodes.length,controlCount);assert.equal(await evaluate("document.querySelector('.inline-input')"),null);
  await click('#close-inspector');
  assert.equal(await evaluate("(()=>{const e=new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true});document.body.dispatchEvent(e);return e.defaultPrevented;})()"),false);
  // Switching customers commits to the initiating customer before performing the navigation.
  await focusCard('demo-0');const crossBefore=await stored();
  await key('Tab');await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  await fill('.inline-input','只属于首个工作区的新增项');
  assert.deepEqual(await stored(),crossBefore,'uncommitted draft remains out of persistent storage');
  await pointerClick(`#customer-nav [data-customer="${customerB}"]`);await poll(async()=>(await workspaceStored()).activeCustomerId===customerB);
  assert((await workspaceStored()).customers.find(c=>c.id===customerA).graph.nodes.some(n=>n.title==='只属于首个工作区的新增项'));
  assert.deepEqual(await stored(),graphB);
  await click(`#customer-nav [data-customer="${customerA}"]`);await poll(async()=>(await workspaceStored()).activeCustomerId===customerA);
  assert((await stored()).nodes.some(n=>n.title==='只属于首个工作区的新增项'));
  await click('#undo');assert.deepEqual(await stored(),crossBefore);
  await noOverlap();await centeredParents();
  const before=await stored();
  await importFile('{"version":0,"nodes":[],"edges":[]}');
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('导入失败')"));
  assert.deepEqual(await stored(),before);
  const downloadDir=resolve(profile,'downloads');await mkdir(downloadDir,{recursive:true});
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloadDir});
  await sleep(250);
  const beforeWorkspace=await workspaceStored();
  await click('#export');
  const backupPath=resolve(downloadDir,`Story-全部数据备份-${new Date().toISOString().slice(0,10)}.json`);
  const backup=await poll(async()=>{try{return await readFile(backupPath,'utf8');}catch{return null;}});
  assert.deepEqual(JSON.parse(backup),beforeWorkspace);
  await click(`#customer-nav [data-customer="${customerB}"]`);await poll(async()=>(await workspaceStored()).activeCustomerId===customerB);
  await importFile(backup);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('导入完成')"));
  assert.deepEqual(await stored(),before);
  assert.deepEqual(await workspaceStored(),beforeWorkspace,'all customers, work packages, colors and viewports restore');
  await click('#undo');await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(async()=>(await workspaceStored()).activeCustomerId===customerB);
  assert.equal((await workspaceStored()).customers.length,2,'undo import restores all previous customers');
  await importFile(backup);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(async()=>(await workspaceStored()).activeCustomerId===customerA);
  await click('#add');await fill('input[name="title"]','可撤销的临时节点');await click('.save-node');
  const count=(await stored()).nodes.length;
  await click('#delete-node');await click('#confirm-yes');await poll(async()=>(await stored()).nodes.length===count-1);
  await click('#undo');assert.equal((await stored()).nodes.length,count);
  await noOverlap();await centeredParents();
  // Corrupt local data must remain protected rather than be overwritten by demo content.
  await reload('{broken');await poll(()=>evaluate("document.querySelectorAll('.node').length===15"));
  await click('#customer-nav [data-customer]');
  assert.equal(await evaluate("localStorage.getItem('udon.workspace.v1')"),'{broken');
  assert(await evaluate("document.querySelector('#save-state').textContent.includes('受保护')"));
  await importFile(backup);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-no');
  await sleep(50);assert.equal(await evaluate("localStorage.getItem('udon.workspace.v1')"),'{broken');
  await importFile(backup);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('导入完成')"));
  assert.deepEqual(await stored(),before);
  // Explicit quota errors preserve old storage and do not claim a successful persistent import.
  await evaluate("window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('Test quota exceeded','QuotaExceededError')}");
  const quotaBackup=JSON.parse(backup);quotaBackup.customers[0].name='Explicit quota fixture';
  await importFile(JSON.stringify(quotaBackup));await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('保存失败')"));
  assert.deepEqual(await stored(),before);
  await evaluate("Storage.prototype.setItem=window.originalSetItem;delete window.originalSetItem");
  // Capture the new workflows with synthetic test content, then leave a clean demo.
  await click(`[data-id="${created.id}"]`);await fill('input[name="title"]','全渠道试点 · 工作包跟进');await click('.save-node');await click('#fit');
  await evaluate("document.querySelector('#toast').hidden=true");
  await mkdir('artifacts',{recursive:true});
  await writeFile(resolve('artifacts','node-details.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  assert(await evaluate("!!document.querySelector('.palette-settings')&&!document.querySelector('.appearance-settings')"));
  await evaluate("document.querySelector('.palette-settings').scrollIntoView({block:'start'})");
  await writeFile(resolve('artifacts','palette-highlight.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  // Nested work uses one stored project record and a temporary, collision-free canvas projection.
  const projectFixture=structuredClone(beforeWorkspace),fixtureGraph=projectFixture.customers.find(c=>c.id===customerA).graph,fixtureProject=fixtureGraph.nodes.find(n=>n.id===created.id);
  const fixtureTrackId=fixtureProject.legacyTrackId??fixtureProject.id;
  projectFixture.view='customer';projectFixture.activeCustomerId=customerA;
  fixtureGraph.nodes.forEach(node=>{node.isProject=false;});
  fixtureProject.isProject=true;fixtureProject.status='进行中';fixtureProject.collapsed=true;
  fixtureProject.workPackages=[
    {id:'wp-a',name:'需求与方案',date:'2026-12-10',detail:'范围确认与方案评审',expanded:true,parentId:null,order:0,completed:false,width:320},
    {id:'wp-b',name:'试点交付',date:'2026-12-01',detail:'先后顺序由用户决定，不再强制按日期',expanded:false,parentId:null,order:1,completed:false},
    {id:'wp-done',name:'历史准备',date:'',detail:'已完成准备工作',expanded:false,parentId:null,order:2,completed:true},
    {id:'wp-child',name:'访谈纪要',date:'2026-12-11',detail:'完成业务访谈，整理待确认问题',expanded:false,parentId:'wp-a',order:0,completed:false,boardCollapsed:true},
    {id:'wp-child-done',name:'资料汇总',date:'2026-12-10',detail:'已收齐背景资料',expanded:false,parentId:'wp-a',order:1,completed:true},
    {id:'wp-grandchild',name:'确认责任人',date:'',detail:'待确认联络人',expanded:false,parentId:'wp-child',order:0,completed:false}
  ];
  const legacyProject=fixtureGraph.nodes.find(n=>n.id==='demo-2');legacyProject.isProject=true;legacyProject.status='进行中';
  legacyProject.workPackages=[{id:'legacy-late',name:'旧交付',date:'2026-12-20',detail:'旧信息',expanded:false,completed:true},{id:'legacy-early',name:'旧评审',date:'2026-12-05',detail:'完整保留',expanded:false,completed:true},{id:'legacy-done',name:'已完成工作卡',date:'',detail:'Done卡不能代替项目状态',parentId:'legacy-early',completed:true}];
  const completedProject=fixtureGraph.nodes.find(n=>n.id==='demo-3');completedProject.isProject=true;completedProject.status='已完成';
  await reload(JSON.stringify(projectFixture));
  await click('#open-projects');
  assert.equal(await evaluate("document.querySelector('.project-focus-project-tabs [data-project-id][aria-current=\"true\"]').dataset.projectId"),'demo-2','without a selection or recent project the shortcut opens the first unfinished explicit project');
  await click('#customer-story-tab');
  await click(`[data-id="${created.id}"]`);await click('#fit');
  assert.equal(await evaluate("document.querySelectorAll('[data-work-package]').length"),0,'board focus does not add a competing projection to the relationship graph');
  assert.equal(await evaluate("document.querySelectorAll('#nodes [data-add-work]').length"),0,'canvas cards have no add-work shortcut');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).collapsed,true,'temporary expansion does not change the business fold');
  const businessChild=fixtureGraph.edges.find(e=>e.source===created.id&&e.type==='contains').target;
  assert.equal(await evaluate(`document.querySelector('[data-id="${businessChild}"]')`),null);
  assert.equal((await stored()).nodes.length,fixtureGraph.nodes.length,'virtual packages never become ordinary stored nodes');
  assert.deepEqual((await stored()).edges,fixtureGraph.edges);
  await noOverlap();await centeredParents();
  // Unrelated and same-node text edits preserve hidden work item data.
  await click('[data-node-type="service"]');
  // Customer ordering changes neither active customer nor live independent drafts.
  const railFrom=await rect(`#customer-nav [data-customer="${customerB}"]`),railTarget=await evaluate(`(()=>{const r=document.querySelector('#customer-nav [data-customer="${customerA}"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+3};})()`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...railFrom,button:'left',clickCount:1});
  for(let i=1;i<=8;i++)await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:railFrom.x+(railTarget.x-railFrom.x)*i/8,y:railFrom.y+(railTarget.y-railFrom.y)*i/8,buttons:1,button:'left'});
  assert(await evaluate("!!document.querySelector('.customer-insert-before')"));
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...railTarget,button:'left',clickCount:1});
  assert.deepEqual((await workspaceStored()).customers.map(c=>c.id),[customerB,customerA]);
  assert.equal((await workspaceStored()).activeCustomerId,customerA);
  assert.equal(await evaluate("document.querySelector('#node-form [name=\"type\"]').value"),'service','pending node type remains independent of inline text edits');
  assert.equal(await evaluate("document.querySelector('#project-timeline')"),null);
  assert.deepEqual(await railOrder(),[customerB,customerA]);
  await evaluate(`document.querySelector('#customer-nav [data-customer="${customerA}"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',altKey:true,bubbles:true,cancelable:true}))`);
  assert.deepEqual((await workspaceStored()).customers.map(c=>c.id),[customerA,customerB]);
  const originalRootTitle=(await stored()).nodes.find(n=>n.id==='demo-0').title;
  await pointerClick('[data-id="demo-0"] h3',2);await poll(()=>evaluate("!!document.querySelector('.inline-input')"));
  assert.equal(await evaluate("document.querySelector('#confirm-dialog').open"),false);
  await fill('.inline-input',`${originalRootTitle} · 就地修改`);await key('Enter');
  await click(`[data-id="${created.id}"]`);
  assert.equal(await evaluate("document.querySelector('#node-form [name=\"type\"]').value"),'service');
  assert.equal(await evaluate("document.querySelector('#project-timeline')"),null);
  await pointerClick(`[data-id="${created.id}"] h3`);await sleep(120);await pointerClick(`[data-id="${created.id}"] h3`,2);
  await poll(()=>evaluate("!!document.querySelector('.inline-input')"));await sleep(550);
  assert.equal(await evaluate("!!document.querySelector('.project-focus-embedded:not([hidden])')"),false,'a real two-click edit cancels delayed project focus');
  await fill('.inline-input','项目标题就地更新');await key('Enter');await click(`[data-id="${created.id}"]`);
  assert.equal(await evaluate("document.querySelector('#node-form [name=\"type\"]').value"),'service');
  assert.equal(await evaluate("document.querySelector('#project-timeline')"),null);
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).detail,fixtureProject.detail);
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).workPackages.find(p=>p.id==='wp-a').detail,'范围确认与方案评审');
  const rootWorkOrder=graph=>graph.nodes.find(n=>n.id===created.id).workPackages.filter(p=>p.parentId===null).sort((a,b)=>a.order-b.order).map(p=>p.id);
  const focusRow=id=>`[data-focus-id="${id}"]`;
  const focusAction=(id,action)=>action==='collapse'?`.project-focus-swimlane[data-lane-id="${id}"] [data-focus-action="collapse"]`:action==='drag-card'?focusRow(id):`${focusRow(id)} [data-focus-action="${action}"]`;
  const focusCell=(lane,column)=>`.project-focus-cell[data-lane-id="${lane}"][data-column-id="${column}"]`;
  const detailForm='.project-focus-detail-form';
  const flushFocusEditor=()=>click('[data-focus-action="editor-close"]');
  const setFocusProgress=async value=>{
    await fill(`${detailForm} [name="progress"]`,value);
    await evaluate("document.querySelector('.project-focus-detail-form [name=\"progress\"]').dispatchEvent(new Event('change',{bubbles:true}))");
  };
  const projectStored=async()=>(await stored()).nodes.find(n=>n.id===created.id);
  const focusWidth=id=>`${focusRow(id)} .project-focus-resize[data-focus-action="resize"]`;
  async function resizeFocus(id,width,{cancel=false,fail=false,edge=false}={}) {
    const original=(await projectStored()).workPackages.find(p=>p.id===id);
    await evaluate(`document.querySelector(${JSON.stringify(focusWidth(id))}).scrollIntoView({block:'nearest',inline:'nearest'})`);
    const from=edge?await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(focusRow(id))}).getBoundingClientRect();return{x:r.right-2,y:r.top+r.height/2};})()`):await rect(focusWidth(id)),end={x:from.x+width-original.width,y:from.y};
    if(edge){
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...from});
      assert(await evaluate(`!!document.elementFromPoint(${from.x},${from.y})?.closest('.project-focus-resize')`),'the visible Sprint right edge actually hits its resize control');
    }
    await evaluate(`window.resizeOriginalSetItem=Storage.prototype.setItem;window.resizeWrites=0;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1'){window.resizeWrites++;if(${fail})throw new DOMException('resize quota','QuotaExceededError');}return window.resizeOriginalSetItem.call(this,k,v)}`);
    try {
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...from});
      await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
      for(const fraction of [.3,.7,1])await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:from.x+(end.x-from.x)*fraction,y:from.y,buttons:1,button:'left'});
      assert.equal((await projectStored()).workPackages.find(p=>p.id===id).width,original.width,'resize previews do not write each movement');
      assert.equal(await evaluate('window.resizeWrites'),0);
      if(cancel)await key('Escape');
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',...end,button:'left',clickCount:1});
      const expected=cancel||fail?original.width:width;
      assert.equal((await projectStored()).workPackages.find(p=>p.id===id).width,expected);
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(focusRow(id))}).getBoundingClientRect().width`),expected,JSON.stringify({id,width,cancel,fail,expected}));
      assert.equal(await evaluate('window.resizeWrites'),cancel||width===original.width?0:1,'one changed resize is one atomic update; a no-op or cancellation does not write');
      assert.deepEqual((await projectStored()).workPackages.find(p=>p.id===id),{...original,width:expected},'resize never changes status, dates, tags or parent');
      if(fail)assert(await evaluate("!document.querySelector('.project-focus-error').hidden"));
    } finally {await evaluate("Storage.prototype.setItem=window.resizeOriginalSetItem;delete window.resizeOriginalSetItem;delete window.resizeWrites");}
  }
  const focusOpen=()=>evaluate("!!document.querySelector('.project-focus-embedded:not([hidden])')");
  const projectTab=id=>`.project-focus-project-tabs [data-focus-action="switch-project"][data-project-id="${id}"]`;
  const selectedProject=()=>evaluate("document.querySelector('.project-focus-project-tabs [data-project-id][aria-current=\"true\"]').dataset.projectId");
  const focusSnapshot=await stored(),focusCamera=await evaluate("document.querySelector('#world').style.transform"),focusSelected=await evaluate("document.querySelector('.node.selected').dataset.id");
  await click('#open-projects');assert(await focusOpen());
  assert.equal(await selectedProject(),fixtureTrackId,'a selected explicit project wins over the previous project');
  assert.equal(await evaluate("document.querySelector('[data-focus-action=\"close\"],.project-focus-titlebar')"),null,'Projects has no top title or exit X; navigation stays in the fixed tabs');
  assert(await evaluate("[...document.querySelectorAll('.project-focus-column')].every(column=>!column.querySelector('button,[draggable=\"true\"]'))"),'column headers are read-only without selection or drag controls');
  assert.equal(await evaluate("document.querySelectorAll('.project-focus-lane').length"),3);
  assert.equal(await evaluate("document.querySelectorAll('.project-focus-card').length"),3);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.project-focus-project-tabs [data-project-id]')].map(e=>e.dataset.projectId)"),['demo-2','demo-3',fixtureTrackId],'all explicit Tracks in this customer are shown, even when completed');
  assert.equal(await evaluate("document.querySelector('#project-focus-host [data-focus-action=\"show-completed\"]')"),null);
  await click(projectTab('demo-3'));assert.equal(await selectedProject(),'demo-3');
  assert.equal(await evaluate("document.querySelector('.project-focus-project-card h3').textContent"),completedProject.title);
  assert(await evaluate("document.querySelector('.project-focus-current-status').textContent.includes('已完成')"));
  await click(projectTab(fixtureTrackId));assert.equal(await selectedProject(),fixtureTrackId);
  assert.equal(await evaluate("document.querySelector('.project-focus-lane-heading [data-i18n=\"Sprints\"]').textContent"),'事项');
  assert.equal(await evaluate("document.querySelectorAll('.project-focus-card [data-focus-action=\"collapse\"]').length"),0);
  assert(await evaluate("(()=>{const card=document.querySelector('.project-focus-card[data-focus-id=\"wp-child\"]');return !card.classList.contains('project-focus-collapsed')&&card.querySelector('.project-focus-card-date').textContent.includes('2026-12-11')&&!card.textContent.includes('完成业务访谈');})()"),'legacy C fold flags do not hide the card date; Content is editor-only');
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='wp-child').boardCollapsed,true,'legacy flag remains in persisted backups');
  assert(await evaluate("[...document.querySelectorAll('[data-focus-action=\"detail\"]')].every(b=>!b.innerText.trim()&&b.querySelector('svg')&&b.getAttribute('aria-label')&&b.title)"),'edit controls are accessible icon-only buttons');
  assert(await evaluate("(()=>{const c=document.querySelector('.project-focus-lane[data-focus-id=\"wp-a\"]').getBoundingClientRect(),b=document.querySelector('.project-focus-swimlane[data-lane-id=\"wp-a\"] [data-focus-action=\"collapse\"]').getBoundingClientRect();return b.right<=c.left;})()"),'Sprint collapse is outside the card on its left');
  const largeCollapse='.project-focus-swimlane[data-lane-id="wp-a"] [data-focus-action="collapse"]';
  const collapseCorner=await evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(largeCollapse)}),r=b.getBoundingClientRect();return {x:r.right-2,y:r.bottom-2,width:r.width,height:r.height,hit:document.elementFromPoint(r.right-2,r.bottom-2)?.closest('[data-focus-action="collapse"]')===b};})()`);
  assert.equal(collapseCorner.width,32);assert.equal(collapseCorner.height,32);assert(collapseCorner.hit,'the enlarged collapse corner is actually clickable');
  for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,x:collapseCorner.x,y:collapseCorner.y,button:'left',clickCount:1});
  assert(await evaluate("document.querySelector('.project-focus-lane[data-focus-id=\"wp-a\"]').classList.contains('project-focus-collapsed')"));
  await pointerClick(largeCollapse);
  assert(await evaluate("!document.querySelector('.project-focus-lane[data-focus-id=\"wp-a\"]').classList.contains('project-focus-collapsed')"));
  await writeFile(resolve('artifacts','tracks-aligned-desktop.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  assert(await evaluate("(()=>{const a=document.querySelector('.project-focus-project-card'),t=a.querySelector('h3');return t.getBoundingClientRect().left-a.getBoundingClientRect().left>=11;})()"),'A keeps visible left-side breathing room');
  assert(await evaluate("[...document.querySelectorAll('[data-focus-action=\"add-card\"]')].every(b=>b.textContent.trim()==='＋'&&b.getAttribute('aria-label')&&b.title)"),'To Do creation is a labeled plus-only button outside cards');
  for(const id of ['wp-a','wp-child']){
    const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(focusRow(id))}).getBoundingClientRect();return{x:r.left+r.width/2,y:r.bottom-4};})()`);
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
    assert(await evaluate(`document.querySelector(${JSON.stringify(focusRow(id))}).classList.contains('project-focus-selected')&&document.querySelector(${JSON.stringify(focusRow(id))}).draggable&&!document.querySelector(${JSON.stringify(`${focusRow(id)} .project-focus-drag`)})`),'blank card padding selects the draggable whole card without revealing a handle');
  }
  assert.deepEqual((await projectStored()).boardColumns.map(c=>c.id),['todo','doing','done']);
  assert.deepEqual((await stored()).nodes.map(n=>[n.id,n.x,n.y,n.collapsed]),focusSnapshot.nodes.map(n=>[n.id,n.x,n.y,n.collapsed]));
  assert.equal(await evaluate("document.querySelectorAll('[data-work-package]').length"),0);
  assert(await evaluate("(()=>{const r=document.querySelector('.project-focus-panel').getBoundingClientRect(),host=document.querySelector('#project-focus-host').getBoundingClientRect(),tabs=document.querySelector('.main-tabs').getBoundingClientRect();return r.left>=host.left&&r.top>=tabs.bottom&&r.right<=host.right+.1&&getComputedStyle(document.querySelector('.project-focus-overlay')).position==='relative'&&!document.querySelector('.project-focus-overlay:modal');})()"));
  await centeredFocusHeading();
  assert(await evaluate(`(()=>{const a=document.querySelector('.project-focus-project-card'),p=document.querySelector('.project-focus-panel').getBoundingClientRect(),r=a.getBoundingClientRect();return r.left-p.left<40&&r.top-p.top<160&&a.textContent.includes('项目标题就地更新')&&a.textContent.includes('项目负责人')&&getComputedStyle(a).borderLeftColor==='rgb(0, 120, 212)';})()`),'A retains original two-layer project content and selected color at the upper left');
  assert(await evaluate(`[...document.querySelectorAll('[data-focus-action="add-card"]')].every(e=>e.closest('[data-column-id]').dataset.columnId==='todo')`),'C creation exists only in To Do');
  assert.deepEqual(rootWorkOrder(await stored()),['wp-a','wp-b','wp-done'],'completed roots must not reorder lanes');
  await nativeDrop(focusRow('wp-b'),focusRow('wp-a'),{top:true});
  assert.deepEqual(rootWorkOrder(await stored()),['wp-b','wp-a','wp-done'],'whole B card dragging reorders its sibling lanes');
  await nativeDrop(focusRow('wp-a'),focusRow('wp-b'),{top:true});
  assert.deepEqual(rootWorkOrder(await stored()),['wp-a','wp-b','wp-done']);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='wp-child-done').columnId,'done');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${focusRow('wp-child')}')).borderLeftColor`),'rgb(34, 197, 94)');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${focusRow('wp-child-done')}')).borderLeftColor`),'rgb(148, 163, 184)');
  assert.equal(await evaluate("document.querySelector('.project-focus-drag,.project-focus-status-dot,[data-focus-action=\"drag-card\"]')"),null);
  for(const id of ['wp-a','wp-child']){
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
    const editSelector=focusAction(id,'detail');
    const editVisual=()=>evaluate(`(()=>{const card=document.querySelector('${focusRow(id)}'),button=card.querySelector('[data-focus-action="detail"]'),r=card.getBoundingClientRect();return{opacity:getComputedStyle(button).opacity,width:r.width,height:r.height};})()`);
    const resting=await editVisual();assert.equal(resting.opacity,'0','focus pencil is hidden without card hover');
    const padding=await evaluate(`(()=>{const r=document.querySelector('${focusRow(id)}').getBoundingClientRect();return{x:r.left+3,y:r.bottom-3};})()`);
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...padding});
    assert.deepEqual(await editVisual(),{...resting,opacity:'1'},'hovering the whole card reveals the pencil without changing geometry');
    await pointerClick(editSelector);
    assert(await evaluate("!!document.querySelector('dialog.project-focus-item-dialog:modal')"));
    await flushFocusEditor();await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
    assert.equal((await editVisual()).opacity,'0','leaving hides the pencil even for selected cards');
  }
  await click(focusAction('wp-child','detail'));
  await fill(`${detailForm} [name="tags"]`,'工作区确认, 高优先级');
  await fill(`${detailForm} [name="detail"]`,'灰色编辑标签保存的卡片说明');
  await flushFocusEditor();
  assert.deepEqual((await projectStored()).workPackages.find(p=>p.id==='wp-child').tags,['工作区确认','高优先级']);
  await click(focusAction('wp-a','detail'));await fill(`${detailForm} [name="tags"]`,'业务线, 试点');
  await fill(`${detailForm} [name="detail"]`,'泳道额外说明');await flushFocusEditor();
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='wp-a').detail,'泳道额外说明');
  await click(focusAction('wp-child','detail'));await fill(`${detailForm} [name="detail"]`,'切换前自动保存到原项目');
  await click(projectTab('demo-2'));assert.equal(await selectedProject(),'demo-2');
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='wp-child').detail,'切换前自动保存到原项目');
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-2').workPackages.find(p=>p.id==='legacy-early').detail,'完整保留');
  assert.equal(await evaluate("document.querySelector('.project-focus-project-card h3').textContent"),legacyProject.title);
  assert.equal(await evaluate("document.querySelector('#world').style.transform"),focusCamera,'internal project switching leaves the relationship camera unchanged');
  await click(projectTab(fixtureTrackId));assert.equal(await selectedProject(),fixtureTrackId);
  await click(focusAction('wp-child','detail'));await fill(`${detailForm} [name="name"]`,'');
  await click(projectTab('demo-2'));assert.equal(await selectedProject(),fixtureTrackId);
  assert.equal(await evaluate(`document.querySelector('${detailForm} [name="name"]').value`),'','invalid draft blocks switching and remains editable');
  await key('Escape');
  assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(detailForm)})`),false,'Esc closes a card with an empty title');
  await click(focusAction('wp-child','detail'));
  assert.equal(await evaluate(`document.querySelector('${detailForm} [name="name"]').value`),(await projectStored()).workPackages.find(p=>p.id==='wp-child').name);
  await evaluate("window.switchSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('switch quota','QuotaExceededError');return window.switchSetItem.call(this,k,v)}");
  await fill(`${detailForm} [name="detail"]`,'存储失败不切换');
  await click(projectTab('demo-2'));assert.equal(await selectedProject(),fixtureTrackId);
  assert.equal(await evaluate(`document.querySelector('${detailForm} [name="detail"]').value`),'存储失败不切换');
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='wp-child').detail,'切换前自动保存到原项目');
  await evaluate("Storage.prototype.setItem=window.switchSetItem;delete window.switchSetItem");await key('Escape');
  const beforeCancelMarker=await stored();
  await click(focusAction('wp-child','detail'));await fill(`${detailForm} [name="detail"]`,'空白取消前的独立撤销标记');await flushFocusEditor();
  await sleep(400);
  const beforeEmptyCreate=await workspaceStored();
  await evaluate("window.emptyCreateSetItem=Storage.prototype.setItem;window.emptyCreateWrites=0;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')window.emptyCreateWrites++;return window.emptyCreateSetItem.call(this,k,v)}");
  for(const closeWith of ['button','escape','outside']){
    await pointerClick(`${focusCell('wp-a','todo')} [data-focus-action="add-card"]`);
    assert(await evaluate(`['name','tags','date','endDate','detail','comment'].every(name=>document.querySelector('${detailForm}').elements[name].value==='')`),'each blank creation opens without a previous card draft');
    await fill(`${detailForm} [name="detail"]`,'没有标题的临时正文');
    await fill(`${detailForm} [name="name"]`,'尚未保存的标题');await fill(`${detailForm} [name="name"]`,' ');
    await poll(()=>evaluate(`!document.querySelector('${detailForm} .project-focus-dialog-error').hidden`));
    assert(await evaluate(`(()=>{
      const message='名称不能为空且最多 100 字，内容最多 10000 字。',toast=document.querySelector('#toast');
      return document.querySelector('${detailForm} .project-focus-dialog-error').textContent===message&&
        document.querySelector('.project-focus-error').hidden&&(toast.hidden||toast.textContent!==message);
    })()`),'the title validation stays in the work-card editor');
    if(closeWith==='button')await pointerClick('[data-focus-action="editor-close"]');
    else if(closeWith==='escape')await key('Escape');
    else {
      const outside=await evaluate("(()=>{const r=document.querySelector('dialog.project-focus-item-dialog').getBoundingClientRect();return{x:Math.max(1,r.left-8),y:r.top+20};})()");
      await send('Input.dispatchMouseEvent',{type:'mousePressed',...outside,button:'left',clickCount:1});
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',...outside,button:'left',clickCount:1});
    }
    assert(await evaluate("!document.querySelector('dialog.project-focus-item-dialog:modal')"),`blank new work card closes through ${closeWith}`);
    assert(await focusOpen(),'cancelling a blank card leaves the project open');
    assert.deepEqual(await workspaceStored(),beforeEmptyCreate,'blank cancellation does not change or create any work card');
    assert.equal(await evaluate("window.emptyCreateWrites"),0,'opening, waiting and cancelling a blank card performs no writes');
  }
  await evaluate("Storage.prototype.setItem=window.emptyCreateSetItem;delete window.emptyCreateSetItem");
  await click('#undo');assert.deepEqual(await stored(),beforeCancelMarker,'blank cancellation adds no undo entry');
  await click(`[data-project="${created.id}"]`);
  await click(`${focusCell('wp-a','todo')} [data-focus-action="add-card"]`);
  await fill(`${detailForm} [name="name"]`,'现场工作记录');await fill(`${detailForm} [name="detail"]`,'确认业务范围，记录已经做过的工作');
  await flushFocusEditor();
  const nested=(await stored()).nodes.find(n=>n.id===created.id).workPackages.find(p=>p.name==='现场工作记录');
  assert.equal(nested.parentId,'wp-a');assert.equal(nested.date,'');
  assert.equal(nested.columnId,'todo');assert.equal(nested.boardRole,'card');
  await click(focusAction(nested.id,'detail'));await fill(`${detailForm} [name="date"]`,'2099-12-12');await fill(`${detailForm} [name="endDate"]`,'2099-12-14');
  await flushFocusEditor();
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).columnId,'todo','dates never change board status');
  const moveToday=await localBrowserDate();
  const dateLocale=async locale=>{
    await evaluate(`(async()=>{const locale=await import('/src/i18n.js');locale.setLocale(${JSON.stringify(locale)});})()`);
    await poll(()=>evaluate(`document.documentElement.lang===${JSON.stringify(locale==='zh'?'zh-CN':locale)}`));
  };
  const beforeDateMove=await projectStored();
  async function tracedDateMove(column,fail=false){
    const before=await projectStored();
    await evaluate(`window.moveSetItem=Storage.prototype.setItem;window.moveWrites=0;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1'){window.moveWrites++;if(${fail})throw new DOMException('move quota','QuotaExceededError');}return window.moveSetItem.call(this,k,v)}`);
    try {
      await nativeDrop(focusRow(nested.id),focusCell('wp-a',column));
      assert.equal(await evaluate('window.moveWrites'),1,'column, both dates and order share one atomic write');
      if(fail){
        assert.deepEqual(await projectStored(),before,'failed movement does not partially update either date or ordering');
        assert(await evaluate("!document.querySelector('.project-focus-error').hidden"));
      }
    }finally{await evaluate("Storage.prototype.setItem=window.moveSetItem;delete window.moveSetItem;delete window.moveWrites");}
  }
  await tracedDateMove('done',true);
  await tracedDateMove('done');
  let movedCard=(await projectStored()).workPackages.find(p=>p.id===nested.id);
  assert.equal(movedCard.endDate,moveToday);assert.equal(movedCard.date,'','completion before a future start clears only that conflicting start');
  assert(await evaluate(`(()=>{const c=document.querySelector('${focusRow(nested.id)}');return c.textContent.includes('完成于')&&c.textContent.includes('${moveToday.replaceAll('-','/')}')&&!c.querySelector('.project-focus-status-dot');})()`));
  await dateLocale('en');
  assert(await evaluate(`document.querySelector('${focusRow(nested.id)}').textContent.includes('Done on ${moveToday.replaceAll('-','/')}')`));
  const alignedDateFooter=()=>evaluate(`(()=>{const c=document.querySelector('${focusRow(nested.id)}'),f=c.querySelector('.project-focus-card-date');if(!f)return false;const r=c.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(f);const b=range.getBoundingClientRect(),n=c.querySelector('.project-focus-name-text').getBoundingClientRect();return b.width>0&&Math.abs(b.left-n.left)<.2&&b.right<=r.right&&b.bottom<=r.bottom&&!f.closest('.project-focus-body');})()`);
  assert(await alignedDateFooter(),'date footer is aligned with the title, contained within the card and outside the collapsible body');
  const dateViewport=await evaluate('({width:innerWidth,height:innerHeight})');
  await evaluate(`document.querySelector('${focusRow(nested.id)}').scrollIntoView({block:'center',inline:'center'})`);
  assert(await alignedDateFooter(),'mobile footer preserves containment and alignment');
  await writeFile(resolve('artifacts','track-move-date-desktop.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await evaluate(`document.querySelector('${focusRow(nested.id)}').scrollIntoView({block:'center',inline:'center'})`);
  assert(await evaluate(`(()=>{const c=document.querySelector('${focusRow(nested.id)}'),s=getComputedStyle(c);return c.textContent.includes('Done on ${moveToday.replaceAll('-','/')}')&&s.borderLeftColor==='rgb(148, 163, 184)'&&!c.querySelector('.project-focus-drag');})()`));
  await writeFile(resolve('artifacts','track-move-date-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{...dateViewport,deviceScaleFactor:1,mobile:false});
  await dateLocale('zh');
  await click('#customer-story-tab');await click('#undo');await click(`[data-id="${created.id}"]`);await click('#open-projects');
  assert.deepEqual(await projectStored(),beforeDateMove,'one undo restores the original column and both original dates');
  await evaluate(`document.querySelector('${focusRow(nested.id)}').focus({preventScroll:true})`);await key('ArrowRight',1);
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).columnId,'doing');
  movedCard=(await projectStored()).workPackages.find(p=>p.id===nested.id);
  assert.equal(movedCard.date,moveToday);assert.equal(movedCard.endDate,'2099-12-14','active move retains a nonconflicting future end');
  assert(await evaluate(`document.querySelector('${focusRow(nested.id)}').textContent.includes('开始于')&&document.querySelector('${focusRow(nested.id)}').textContent.includes('${moveToday.replaceAll('-','/')}')`));
  await dateLocale('en');
  assert(await evaluate(`document.querySelector('${focusRow(nested.id)}').textContent.includes('Started on ${moveToday.replaceAll('-','/')}')`));
  await dateLocale('zh');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${focusRow(nested.id)}')).borderLeftColor`),'rgb(59, 130, 246)');
  await nativeDrop(focusAction(nested.id,'drag-card'),focusCell('wp-a','done'));
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).completed,false,'moving columns does not change independent progress');
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).progress,'auto');
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='wp-grandchild').parentId,'wp-child','moving one card never deletes deeper parent links');
  await nativeDrop(focusAction(nested.id,'drag-card'),focusCell('wp-a','todo'));
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).completed,false);
  const beforeReorder=(await projectStored()).workPackages.find(p=>p.id===nested.id);
  await nativeDrop(focusAction(nested.id,'drag-card'),focusRow('wp-child'),{left:true});
  const reordered=(await projectStored()).workPackages;
  assert(reordered.find(p=>p.id===nested.id).order<reordered.find(p=>p.id==='wp-child').order,'same-column drop reorders cards');
  assert.equal(reordered.find(p=>p.id===nested.id).date,beforeReorder.date);
  assert.equal(reordered.find(p=>p.id===nested.id).endDate,beforeReorder.endDate,'same-column reorder preserves both dates');
  const beforeRejectedMove=await projectStored();
  await nativeDrop(focusAction(nested.id,'drag-card'),focusCell('wp-b','todo'));
  assert.deepEqual((await projectStored()).workPackages,beforeRejectedMove.workPackages,'cross-lane drops cannot silently change hierarchy');
  const columnAction=(id,action)=>`.project-focus-column-manager [data-column-id="${id}"] [data-focus-action="${action}"]`;
  const chooseColumnColor=async color=>{
    const rgb=`rgb(${[1,3,5].map(offset=>Number.parseInt(color.slice(offset,offset+2),16)).join(', ')})`;
    const count=await evaluate(`(()=>{const form=document.querySelector('.project-focus-column-form'),buttons=[...form.querySelectorAll('button[aria-pressed]')],swatch=buttons.find(b=>getComputedStyle(b).backgroundColor===${JSON.stringify(rgb)});if(!swatch)throw new Error('Requested board palette swatch is not available');swatch.click();return buttons.length;})()`);
    assert.equal(count,39,'column colors use the same complete 39-color board palette');
    assert.equal(await evaluate("document.querySelector('.project-focus-column-form input[type=\"color\"]')"),null);
  };
  await click('[data-focus-action="columns"]');
  assert.equal(await evaluate("document.querySelectorAll('.project-focus-column-manager [data-focus-action=\"delete-column\"]').length"),0,'default columns have no delete entry');
  await click('[data-focus-action="add-column"]');await fill('.project-focus-column-form [name="name"]','工作区确认');
  await click('.project-focus-column-form button[type="submit"]');
  const customColumn=(await projectStored()).boardColumns.find(c=>c.name==='工作区确认').id;
  assert.equal((await projectStored()).boardColumns.find(c=>c.id===customColumn).color,'#3B82F6','new custom columns start blue');
  await click('[data-focus-action="columns"]');await click(columnAction(customColumn,'rename-column'));
  await fill('.project-focus-column-form [name="name"]','等待工作区');
  await chooseColumnColor('#0078D4');
  await evaluate("window.colorSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('color quota','QuotaExceededError');return window.colorSetItem.call(this,k,v)}");
  await click('.project-focus-column-form button[type="submit"]');
  assert.equal((await projectStored()).boardColumns.find(c=>c.id===customColumn).color,'#3B82F6');
  assert.equal(await evaluate("document.querySelector('.project-focus-column-form [name=\"color\"]').value"),'#0078D4','failed column update retains its chosen palette color');
  await evaluate("Storage.prototype.setItem=window.colorSetItem;delete window.colorSetItem");
  await click('.project-focus-column-form button[type="submit"]');
  assert.equal((await projectStored()).boardColumns.find(c=>c.id===customColumn).color,'#0078D4');
  await click('[data-focus-action="columns"]');await click(columnAction(customColumn,'column-up'));await click('[data-focus-action="dismiss"]');
  assert.equal((await projectStored()).boardColumns.find(c=>c.id===customColumn).order,2);
  assert.equal(await evaluate("document.querySelectorAll('.project-focus-column [data-focus-action=\"drag-column\"]').length"),0,'column headers no longer expose a drag handle');
  await click('[data-focus-action="columns"]');
  await click(columnAction(customColumn,'column-up'));await click(columnAction(customColumn,'column-up'));await click('[data-focus-action="dismiss"]');
  assert.equal((await projectStored()).boardColumns.find(c=>c.id===customColumn).order,0,'column ordering remains available only through the manager');
  await nativeDrop(focusAction(nested.id,'drag-card'),focusCell('wp-a',customColumn));
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).columnId,customColumn);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${focusRow(nested.id)}')).borderLeftColor`),'rgb(0, 120, 212)','card left strips inherit their column color rather than a per-card override');
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).date,moveToday,'custom column moves use the same local start date rule');
  await click('[data-focus-action="columns"]');await click(columnAction(customColumn,'delete-column'));
  assert((await projectStored()).boardColumns.some(c=>c.id===customColumn),'nonempty custom column cannot be deleted');
  assert(await evaluate("!document.querySelector('.project-focus-error').hidden"));
  await click('[data-focus-action="dismiss"]');
  await nativeDrop(focusAction(nested.id,'drag-card'),focusCell('wp-a','todo'));
  await click('[data-focus-action="columns"]');await click(columnAction(customColumn,'delete-column'));
  assert(!(await projectStored()).boardColumns.some(c=>c.id===customColumn));
  await click('[data-focus-action="add-column"]');await fill('.project-focus-column-form [name="name"]','等待工作区');
  await chooseColumnColor('#FF5C39');
  await click('.project-focus-column-form button[type="submit"]');
  const keptColumn=(await projectStored()).boardColumns.find(c=>c.name==='等待工作区').id;
  await click('[data-focus-action="columns"]');await click(columnAction(keptColumn,'column-up'));await click('[data-focus-action="dismiss"]');
  await click(focusAction(nested.id,'detail'));await fill(`${detailForm} [name="endDate"]`,'0001-01-01');
  await click('#customer-story-tab');assert(await focusOpen());
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).endDate,moveToday);
  await fill(`${detailForm} [name="endDate"]`,'2099-12-14');await flushFocusEditor();
  await click(focusAction('wp-a','collapse'));
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='wp-a').boardCollapsed,true);
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(focusCell('wp-a','todo'))})?.querySelectorAll('.project-focus-card').length||0`),0);
  for(const column of (await projectStored()).boardColumns){
    const count=(await projectStored()).workPackages.filter(p=>p.boardRole==='card'&&p.columnId===column.id).length;
    const badge=await evaluate(`document.querySelector(${JSON.stringify(`${focusCell('wp-a',column.id)} .project-focus-count`)})?.textContent??null`);
    assert.equal(badge,count?String(count):null);
  }
  assert(await evaluate(`document.querySelector('.project-focus-lane[data-focus-id="wp-a"]').getBoundingClientRect().height<90`),'collapsed B is a compact summary line');
  await click(focusAction('wp-a','collapse'));await click(focusAction('wp-done','collapse'));
  await click(focusAction(nested.id,'detail'));await fill(`${detailForm} [name="name"]`,'');
  await click('#customer-story-tab');assert(await focusOpen());
  assert(await evaluate("document.querySelector('.project-focus-error').hidden&&!document.querySelector('.project-focus-dialog-error').hidden"));
  const beforeBlankClose=await stored();
  await key('Escape');assert(await focusOpen());assert(await evaluate(`!document.querySelector(${JSON.stringify(detailForm)})`),'closing a blank title does not leave Track');
  assert.deepEqual(await stored(),beforeBlankClose,'closing a blank title leaves the saved work card untouched');
  await click(focusAction(nested.id,'detail'));
  await fill(`${detailForm} [name="name"]`,'');
  await send('Input.imeSetComposition',{text:'现场记录',selectionStart:4,selectionEnd:4});await key('Enter');
  assert(await evaluate(`!!document.querySelector(${JSON.stringify(detailForm)})`),'native IME Enter must not submit focused work');
  await send('Input.insertText',{text:'现场记录更新'});await fill(`${detailForm} [name="detail"]`,'两层同时修改，日期仍保留');
  await evaluate("window.focusOriginalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('test quota','QuotaExceededError');return window.focusOriginalSetItem.call(this,k,v)}");
  await click('#customer-story-tab');assert(await focusOpen());
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).workPackages.find(p=>p.id===nested.id).name,'现场工作记录');
  assert.equal(await evaluate(`document.querySelector('${detailForm} [name="detail"]').value`),'两层同时修改，日期仍保留');
  await evaluate("Storage.prototype.setItem=window.focusOriginalSetItem;delete window.focusOriginalSetItem");
  await click('#customer-story-tab');await click('#customer-story-tab');assert.equal(await focusOpen(),false);
  let savedNested=(await stored()).nodes.find(n=>n.id===created.id).workPackages.find(p=>p.id===nested.id);
  assert.equal(savedNested.name,'现场记录更新');assert.equal(savedNested.detail,'两层同时修改，日期仍保留');assert.equal(savedNested.date,moveToday);
  assert.equal(await evaluate("document.querySelector('#world').style.transform"),focusCamera,'ordinary Story return restores the last position and zoom');
  assert.equal(await evaluate("document.querySelector('.node.selected').dataset.id"),focusSelected);
  assert.deepEqual((await stored()).nodes.map(n=>[n.id,n.x,n.y,n.collapsed]),focusSnapshot.nodes.map(n=>[n.id,n.x,n.y,n.collapsed]));
  assert.equal(await evaluate("document.querySelector('#node-form [name=\"type\"]').value"),'service');
  assert.equal(await evaluate("document.querySelector('#project-timeline')"),null);
  await click(`[data-node-type="${fixtureProject.type}"]`);
  await click('#undo');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).type,'service','immediate node metadata has its own undo entry');
  assert.equal((await stored()).nodes.find(n=>n.id===created.id).workPackages.find(p=>p.id===nested.id).name,'现场记录更新','undoing node metadata must not undo focused work');
  await click('#undo');
  savedNested=(await stored()).nodes.find(n=>n.id===created.id).workPackages.find(p=>p.id===nested.id);
  assert.equal(savedNested.name,'现场工作记录');assert.equal(savedNested.detail,'确认业务范围，记录已经做过的工作');
  await click(`[data-id="${created.id}"]`);await sleep(600);
  assert.equal(await focusOpen(),false,'plain project click only selects, never enters focus');
  await click(`[data-project="${created.id}"]`);assert(await focusOpen());await key('Escape');
  assert.equal(await focusOpen(),true,'only the project badge enters Projects; Esc does not leave the embedded view');
  await click('#customer-story-tab');
  await click(`[data-project="${created.id}"]`);
  assert.equal(await evaluate("document.querySelectorAll('.project-focus-lane [data-focus-action=\"resize\"]').length"),0,'Sprint B has no mouse or keyboard resize control');
  const sprintBeforeResize=structuredClone((await projectStored()).workPackages.find(p=>p.id==='wp-a'));
  const sprintEdge=await evaluate(`(()=>{const r=document.querySelector('${focusRow('wp-a')}').getBoundingClientRect();return{x:r.right-2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...sprintEdge});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...sprintEdge,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:sprintEdge.x+80,y:sprintEdge.y,buttons:1,button:'left'});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:sprintEdge.x+80,y:sprintEdge.y,button:'left',clickCount:1});
  assert.deepEqual((await projectStored()).workPackages.find(p=>p.id==='wp-a'),sprintBeforeResize,'dragging a former Sprint resize edge cannot change its preserved old width');
  await resizeFocus(nested.id,160);await resizeFocus(nested.id,640);await resizeFocus(nested.id,360);
  await resizeFocus(nested.id,480,{cancel:true});await resizeFocus(nested.id,480,{fail:true});
  const alignedFocusCards=()=>evaluate(`(()=>{const rows=[...document.querySelectorAll('.project-focus-swimlane')],header=[...document.querySelectorAll('.project-focus-column')];return rows.every(row=>[...row.querySelectorAll('.project-focus-cell')].every((cell,i)=>{const box=cell.getBoundingClientRect(),cards=[...cell.querySelectorAll('.project-focus-card')].map(c=>c.getBoundingClientRect());return Math.abs(box.left-header[i].getBoundingClientRect().left)<.1&&cards.every((r,j)=>r.left>=box.left&&r.right<=box.right&&cards.slice(j+1).every(other=>r.right<=other.left+.1||r.left>=other.right-.1||r.bottom<=other.top+.1||r.top>=other.bottom-.1));}));})()`);
  assert(await alignedFocusCards(),'resized cards stay in shared aligned columns without overlap');
  await resizeFocus(nested.id,224);
  await send('Emulation.setDeviceMetricsOverride',{width:2600,height:1100,deviceScaleFactor:1,mobile:false});
  assert(await evaluate(`(()=>{const cards=[...document.querySelectorAll('${focusCell('wp-a','todo')} .project-focus-card')].map(c=>c.getBoundingClientRect());return cards.some((a,i)=>cards.slice(i+1).some(b=>Math.abs(a.top-b.top)<1&&a.right<=b.left));})()`),'wide status cells show several cards side by side');
  await resizeFocus('wp-child',480);
  assert(await alignedFocusCards(),'widening a horizontal card pushes neighbors onto another row without overlap');
  assert(await evaluate("(()=>{const a=document.querySelector('[data-focus-id=\"wp-child\"]').getBoundingClientRect(),b=document.querySelector('[data-focus-id=\"wp-grandchild\"]').getBoundingClientRect();return b.top>=a.bottom;})()"));
  await resizeFocus('wp-child',224);
  await nativeDrop(focusAction('wp-grandchild','drag-card'),focusRow('wp-child'),{left:true});
  let laneCards=(await projectStored()).workPackages.filter(p=>p.boardRole==='card'&&p.columnId==='todo').sort((a,b)=>a.order-b.order);
  assert(laneCards.findIndex(p=>p.id==='wp-grandchild')<laneCards.findIndex(p=>p.id==='wp-child'),'dropping on a card left half inserts before it');
  await nativeDrop(focusAction('wp-grandchild','drag-card'),focusRow('wp-child'),{right:true});
  laneCards=(await projectStored()).workPackages.filter(p=>p.boardRole==='card'&&p.columnId==='todo').sort((a,b)=>a.order-b.order);
  assert(laneCards.findIndex(p=>p.id==='wp-grandchild')>laneCards.findIndex(p=>p.id==='wp-child'),'dropping on a card right half inserts after it');
  await resizeFocus(nested.id,360);
  assert(await alignedFocusCards());
  assert(await evaluate(`(()=>{const cards=[...document.querySelectorAll('${focusCell('wp-a','todo')} .project-focus-card')],visual=cards.map(c=>({id:c.dataset.focusId,r:c.getBoundingClientRect()})).sort((a,b)=>a.r.top-b.r.top||a.r.left-b.r.left);return JSON.stringify(cards.map(c=>c.dataset.focusId))===JSON.stringify(visual.map(c=>c.id));})()`),'DOM and saved order agree with the left-to-right, top-to-bottom visual order');
  await writeFile(resolve('artifacts','board-wrapped.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
  assert(await alignedFocusCards(),'wrapping back to a narrow status cell stays collision-free');
  await evaluate(`document.querySelector(${JSON.stringify(focusWidth(nested.id))}).focus({preventScroll:true})`);await key('ArrowLeft');
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).width,352);
  await click('#customer-story-tab');await click('#undo');
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).width,360,'one undo reverses only the last width adjustment');
  await click('[data-id="demo-0"]');await click('#open-projects');
  assert.equal(await selectedProject(),fixtureTrackId,'a non-project selection reuses this customer’s recent valid project');
  await click(projectTab('demo-2'));await click('#customer-story-tab');
  await click('#open-projects');
  assert.equal(await selectedProject(),'demo-2','the shortcut remembers the last project selected inside focus');
  await click('#customer-story-tab');
  assert.equal(await evaluate("document.querySelector('#nodes .node.selected').dataset.id"),'demo-0','shortcut and internal switching preserve the original canvas selection');
  await click('[data-project="demo-2"]');assert(await focusOpen());
  assert.equal(await evaluate("document.querySelectorAll('.project-focus-lane').length"),2);
  assert.deepEqual((await stored()).nodes.find(n=>n.id==='demo-2').workPackages.filter(p=>p.parentId===null).sort((a,b)=>a.order-b.order).map(p=>p.id),['legacy-early','legacy-late']);
  await click(focusAction('legacy-early','detail'));await fill(`${detailForm} [name="name"]`,'旧评审更新');
  const shaded=await evaluate("({x:innerWidth-3,y:3})");
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...shaded,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...shaded,button:'left',clickCount:1});
  await poll(()=>evaluate("!document.querySelector('dialog.project-focus-item-dialog:modal')"));
  assert(await focusOpen(),'closing the top editor backdrop keeps the underlying focus dialog open');
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...shaded,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...shaded,button:'left',clickCount:1});
  assert(await focusOpen(),'clicking outside Projects does not dismiss its embedded view');
  await click('#customer-story-tab');
  assert.equal((await stored()).nodes.find(n=>n.id==='demo-2').workPackages.find(p=>p.id==='legacy-early').name,'旧评审更新','the editor backdrop saves valid work before tab navigation leaves Projects');
  await reload();assert.equal(await evaluate("document.querySelectorAll('[data-work-package]').length"),0);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='wp-a').width,320,'Sprint width survives refresh');
  assert.equal((await projectStored()).workPackages.find(p=>p.id===nested.id).width,360,'work card width survives refresh');
  await click(`[data-id="${created.id}"]`);assert.deepEqual(rootWorkOrder(await stored()),['wp-a','wp-b','wp-done']);
  await click(`#customer-nav [data-customer="${customerB}"]`);await poll(async()=>(await workspaceStored()).activeCustomerId===customerB);
  assert.equal(await evaluate("document.querySelectorAll('[data-work-package]').length"),0);
  assert(!(await stored()).nodes.some(n=>n.workPackages.some(p=>p.id==='wp-a')));
  const customerBProject=(await stored()).nodes.find(n=>n.isProject);
  await click(`[data-project="${customerBProject.id}"]`);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.project-focus-project-tabs [data-project-id]')].map(e=>e.dataset.projectId)"),(await stored()).nodes.filter(n=>n.isProject).map(n=>n.legacyTrackId??n.id),'changing customers never leaks project tabs from the previous customer');
  await click('#customer-story-tab');
  await click(`#customer-nav [data-customer="${customerA}"]`);await poll(async()=>(await workspaceStored()).activeCustomerId===customerA);await click(`[data-id="${created.id}"]`);
  await rm(backupPath);await click('#export');
  const nestedBackup=await poll(async()=>{try{return await readFile(backupPath,'utf8');}catch{return null;}});
  const expectedPackages=(await stored()).nodes.find(n=>n.id===created.id).workPackages;
  const expectedColumns=(await projectStored()).boardColumns;
  const changedNested=JSON.parse(nestedBackup),changedProject=changedNested.customers.find(c=>c.id===customerA).graph.nodes.find(n=>n.id===created.id);
  changedProject.workPackages[0].detail='Changed after export';changedProject.boardColumns[0].name='Temporary review';
  await reload(JSON.stringify(changedNested));
  await importFile(nestedBackup);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('导入完成')"));
  assert.deepEqual((await stored()).nodes.find(n=>n.id===created.id).workPackages,expectedPackages);
  assert.deepEqual((await projectStored()).boardColumns,expectedColumns);
  await click(`[data-id="${created.id}"]`);await click('#fit');await click(`[data-project="${created.id}"]`);
  await evaluate("document.querySelector('#toast').hidden=true");
  await writeFile(resolve('artifacts','project-canvas.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click('#customer-story-tab');
  // Background is a global display preference, not customer data, history or viewport state.
  await sleep(250);const beforeBackground=await workspaceStored(),beforeBackgroundCamera=await evaluate("document.querySelector('#world').style.transform");
  for(const [mode,color]of [['white','rgb(255, 255, 255)'],['gray','rgb(238, 241, 245)'],['dots','rgb(247, 249, 252)']]){
    await click('#background-toggle');await click(`#background-menu [data-background="${mode}"]`);
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#viewport')).backgroundColor"),color);
    const image=await evaluate("getComputedStyle(document.querySelector('#viewport')).backgroundImage");
    assert.equal(image==='none',mode!=='dots');
    assert(await evaluate(`document.querySelector('#background-menu [data-background="${mode}"]').getAttribute('aria-pressed')==='true'`));
    assert.equal(await evaluate("document.querySelector('.node.selected').dataset.id"),created.id,'menu interaction is not blank deselection');
  }
  assert.deepEqual(await workspaceStored(),beforeBackground);
  assert.equal(await evaluate("document.querySelector('#world').style.transform"),beforeBackgroundCamera);
  await click('#background-toggle');
  await writeFile(resolve('artifacts','background-options.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click('#background-menu [data-background="gray"]');await click('#icon-toggle');await reload();
  assert.equal(await evaluate("document.querySelector('#viewport').dataset.background"),'gray');
  assert.equal(await evaluate("document.querySelector('#icon-toggle').getAttribute('aria-pressed')"),'false','background changes and reload preserve the separate icon toggle');
  await click('#home-button');
  await poll(()=>evaluate("!document.querySelector('#home-page').hidden"));
  const focusRailCustomer=()=>evaluate(`document.querySelector(${JSON.stringify(railCustomer(customerA))}).focus()`);
  await focusRailCustomer();await key('ArrowDown',1);
  await poll(async()=>(await railOrder())[0]===customerB);
  assert.deepEqual((await workspaceStored()).customers.map(c=>c.id),[customerB,customerA]);
  assert.equal((await workspaceStored()).activeCustomerId,customerA);
  await reload();
  assert.deepEqual(await railOrder(),[customerB,customerA]);
  await rm(backupPath);await click('#export');
  const sortedBackup=await poll(async()=>{try{return await readFile(backupPath,'utf8');}catch{return null;}});
  await focusRailCustomer();await key('ArrowUp',1);
  await poll(async()=>(await railOrder())[0]===customerA);
  assert.deepEqual((await workspaceStored()).customers.map(c=>c.id),[customerA,customerB]);
  await importFile(sortedBackup);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('导入完成')"));
  assert.deepEqual((await workspaceStored()).customers.map(c=>c.id),[customerB,customerA]);
  await click(`#customer-nav [data-customer="${customerB}"]`);assert.equal(await evaluate("document.querySelector('#viewport').dataset.background"),'gray');
  assert.equal(await evaluate("document.querySelectorAll('.node-type-icon').length"),0);
  await click(`#customer-nav [data-customer="${customerA}"]`);
  assert.equal(await evaluate("document.querySelectorAll('.node-type-icon').length"),0,'customer switching does not reset global icon visibility');
  await click('#icon-toggle');await noOverlap();
  await click('#background-toggle');await click('#background-menu [data-background="dots"]');
  await click('#zoom-in');await click('#zoom-reset');
  assert.equal(await evaluate("document.querySelector('#zoom-label').textContent"),'100%');
  assert.equal(await evaluate("document.querySelector('.canvas-bottom>span:not(.graph-count-float)')"),null);
  for(const control of ['#zoom-reset','#zoom-out','#zoom-in']){
    await click(control);
    assert(await evaluate(`(()=>{return [...document.querySelectorAll('.collapse')].every(button=>{const box=button.getBoundingClientRect(),path=button.querySelector('path'),bounds=path.getBBox(),center=new DOMPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2).matrixTransform(path.getScreenCTM());return Math.abs(center.x-(box.left+box.right)/2)<.15&&Math.abs(center.y-(box.top+box.bottom)/2)<.15;});})()`),'both vector plus/minus shapes are visually centered at common zoom levels');
  }
  const completedWorkspace=await workspaceStored(),completedGraph=completedWorkspace.customers.find(c=>c.id===customerA).graph;
  for(const [index,node]of completedGraph.nodes.entries()){node.isProject=true;delete node.trackPaused;node.status='已完成';node.title=`已完成项目 ${index} · ${'长项目名称'.repeat(10)}`;}
  await reload(JSON.stringify(completedWorkspace));await click('#open-projects');
  assert.equal(await selectedProject(),completedGraph.nodes[0].legacyTrackId??completedGraph.nodes[0].id,'a customer with only completed Tracks opens the first one normally');
  assert.equal(await evaluate("document.querySelectorAll('.project-focus-project-tabs [data-project-id]').length"),completedGraph.nodes.length,'all completed tabs stay available');
  assert(await evaluate("!document.querySelector('.project-focus-current-status').hidden&&document.querySelector('.project-focus-current-status').textContent.includes('已完成')"));
  assert(await evaluate("(()=>{const tabs=document.querySelector('.project-focus-project-tabs');return (tabs.scrollHeight>tabs.clientHeight||tabs.scrollWidth>tabs.clientWidth)&&[...tabs.querySelectorAll('button[data-project-id]')].every(b=>b.title.length>20&&b.getAttribute('aria-label'))&&document.querySelector('.project-focus-scroll').clientHeight>200;})()"),'many long project names remain identifiable and scroll without consuming the board');
  await click('#customer-story-tab');
  const statusWorkspace=await workspaceStored(),statusProject=statusWorkspace.customers.find(c=>c.id===customerA).graph.nodes.find(n=>n.id===created.id);
  statusProject.title='状态展示验收';statusProject.status='进行中';
  statusProject.workPackages=[
    {id:'state-done',name:'已完成 Sprints',date:'2000-01-01',endDate:'2000-01-02',detail:'完成优先于过期',parentId:null,order:0,completed:true,columnId:'todo'},
    {id:'state-overdue',name:'已过期 Sprints',date:'2000-01-01',endDate:'2000-01-02',detail:'待跟进，不能写成完成',parentId:null,order:1,completed:false},
    {id:'state-milestone',name:'只有旧里程碑',date:'2000-01-01',detail:'没有截止日，不判过期',parentId:null,order:2,completed:false},
    {id:'state-active',name:'进行中 Sprints',date:'',detail:'仍可手动完成',parentId:null,order:3,completed:false},
    {id:'state-card-overdue',name:'仅有历史结束日期',date:'2000-01-01',endDate:'2000-01-02',detail:'保留旧日期，不另设状态',parentId:'state-active',order:0,columnId:'todo'},
    {id:'state-card-milestone',name:'仅里程碑工作',date:'2000-01-01',detail:'不按开始日期判断过期',parentId:'state-active',order:1,columnId:'todo'},
    {id:'state-card-active',name:'旧进度已完成但仍待办',date:'',detail:'旧进度不改变所在列',parentId:'state-active',order:2,columnId:'todo',progress:'completed'},
    {id:'state-card-done',name:'已完成工作',date:'2000-01-01',endDate:'2000-01-02',detail:'完成由所在列决定',parentId:'state-active',order:3,columnId:'done',progress:'in-progress'},
    {id:'state-child-todo',name:'完成父项不改子项',date:'',detail:'仍在 To Do',parentId:'state-done',order:0,columnId:'todo'},
    {id:'state-all-done',name:'子项全完成也不自动完成父项',date:'',detail:'自身未勾选',parentId:'state-milestone',order:0,columnId:'done'}
  ];
  await reload(JSON.stringify(statusWorkspace));await click(`[data-id="${created.id}"]`);
  const statusBefore=await projectStored();
  await evaluate("window.statusSetItem=Storage.prototype.setItem;window.statusWrites=0;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')window.statusWrites++;return window.statusSetItem.call(this,k,v)}");
  await click('#open-projects');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.project-focus-lane')].map(e=>e.dataset.focusId)"),['state-milestone','state-active','state-done','state-overdue']);
  const toDoCards=['state-card-overdue','state-card-milestone','state-card-active'];
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${focusCell('state-active','todo')} .project-focus-card')].map(e=>e.dataset.focusId)`),toDoCards,'C uses the saved order even with conflicting old progress and dates');
  for(const id of toDoCards)await assertExpandedWorkCard(id,'todo');
  await assertExpandedWorkCard('state-card-done','done');
  for(const [id,state,text]of [['state-done','completed','已完成'],['state-overdue','overdue','已过期']]){
    assert(await evaluate(`(()=>{const card=document.querySelector('${focusRow(id)}'),label=card.querySelector('.project-focus-state-label'),edit=card.querySelector('[data-focus-action="detail"]'),r=label.getBoundingClientRect(),e=edit.getBoundingClientRect(),style=getComputedStyle(card);return card.dataset.focusState==='${state}'&&card.classList.contains('project-focus-collapsed')&&label.textContent.trim()==='${text}'&&label.getAttribute('aria-expanded')==='false'&&r.right<=e.left+1&&style.backgroundColor!=='rgba(0, 0, 0, 0)'&&style.backgroundColor!=='rgb(255, 255, 255)'&&style.opacity==='1';})()`),'compact B cards keep visible backgrounds and their status labels before the edit pencil');
  }
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${focusRow('state-overdue')}')).borderLeftColor`),'rgb(230, 149, 53)');
  for(const id of ['state-milestone','state-active']){
    assert(await evaluate(`(()=>{const card=document.querySelector('${focusRow(id)}');return !card.dataset.focusState&&!card.classList.contains('project-focus-collapsed');})()`),'date-only milestones and unfinished Sprints stay active');
  }
  const stateToggle=id=>`${focusRow(id)} .project-focus-state-label`;
  await click(stateToggle('state-done'));
  assert.equal(await evaluate(`document.querySelector('${stateToggle('state-done')}').getAttribute('aria-expanded')`),'true');
  assert(await evaluate(`!!document.querySelector('${focusRow('state-child-todo')}')`),'a completed Sprint can be expanded to inspect its still-unfinished child');
  await click(stateToggle('state-done'));
  assert.equal(await evaluate('window.statusWrites'),0,'derived sorting and temporary expansion do not save or create undo entries');
  assert.deepEqual(await projectStored(),statusBefore);
  await evaluate("Storage.prototype.setItem=window.statusSetItem;delete window.statusSetItem;delete window.statusWrites");
  await writeFile(resolve('artifacts','board-status.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click(focusAction('state-active','detail'));
  await evaluate("window.statusSave=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('completion quota','QuotaExceededError');return window.statusSave.call(this,k,v)}");
  await setFocusProgress('completed');
  await flushFocusEditor();
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-active').completed,false);
  assert.equal(await evaluate("document.querySelector('.project-focus-detail-form [name=\"progress\"]').value"),'completed');
  await evaluate("Storage.prototype.setItem=window.statusSave;delete window.statusSave");
  await flushFocusEditor();
  const completedState=await projectStored();
  assert.equal(completedState.workPackages.find(p=>p.id==='state-active').completed,true);
  assert.deepEqual(completedState.workPackages.filter(p=>p.id!=='state-active'),statusBefore.workPackages.filter(p=>p.id!=='state-active'),'checking a Sprint never completes, moves or rewrites its child cards');
  assert.equal(await evaluate(`document.querySelector('${focusRow('state-active')}').dataset.focusState`),'completed');
  await click('#customer-story-tab');await click('#undo');
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-active').completed,false,'one undo restores the explicit Sprint completion');
  await click('#open-projects');await click(focusAction('state-active','detail'));
  await setFocusProgress('completed');
  await flushFocusEditor();await click('#customer-story-tab');await reload();
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-active').completed,true,'explicit Sprint completion survives refresh even with legacy todo column');
  await click(`[data-project="${created.id}"]`);
  assert.equal(await evaluate(`document.querySelector('${stateToggle('state-active')}').getAttribute('aria-expanded')`),'false','temporary expansion is reset on re-entry');
  await click('#customer-story-tab');
  await click('#open-projects');await click(focusAction('state-all-done','detail'));
  const editorOpen=()=>evaluate("!!document.querySelector('dialog.project-focus-item-dialog:modal')");
  const editorClose='[data-focus-action="editor-close"]';
  assert(await editorOpen(),'card editing opens its own native modal rather than stretching the board');
  assert.equal(await evaluate("document.querySelector('.project-focus-detail-form [name=\"progress\"]')"),null,'C editor has no progress dropdown or hidden replacement');
  assert(await evaluate("(()=>{const d=document.querySelector('dialog.project-focus-item-dialog'),trash=d.querySelector('[data-focus-action=\"delete\"]'),close=d.querySelector('[data-focus-action=\"editor-close\"]'),t=trash.getBoundingClientRect(),x=close.getBoundingClientRect();return !!trash.querySelector('svg')&&trash.nextElementSibling===close&&t.right<=x.left+1&&Math.abs(t.top-x.top)<2;})()"),'the delete icon is in the top bar immediately left of X');
  assert(await evaluate(`(()=>{const dialog=document.querySelector('dialog.project-focus-item-dialog'),form=dialog.querySelector('${detailForm}'),r=dialog.getBoundingClientRect(),detail=form.elements.detail.getBoundingClientRect(),comment=form.elements.comment.getBoundingClientRect();return ['name','tags','date','endDate','detail','comment'].every(name=>form.elements.namedItem(name))&&form.elements.detail.rows===10&&form.elements.comment.rows===2&&Math.abs(r.width-1140)<1&&comment.left>detail.right&&getComputedStyle(form.elements.detail).resize==='vertical'&&!form.querySelector('button[type="submit"]')&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;})()`),'the editor expands by50% with10-row left content and comments on the right');
  const autosaveOriginal=structuredClone((await projectStored()).workPackages.find(p=>p.id==='state-all-done'));
  await evaluate("window.autoName=document.querySelector('.project-focus-detail-form [name=\"name\"]');window.autoSetItem=Storage.prototype.setItem;window.autoWrites=0;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')window.autoWrites++;return window.autoSetItem.call(this,k,v)};window.autoName.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))");
  await fill(`${detailForm} [name="name"]`,'输入法正在选字');
  await sleep(650);
  assert.equal(await evaluate('window.autoWrites'),0,'IME composition is not persisted by the debounce');
  await evaluate("window.autoName.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))");
  await poll(async()=>(await projectStored()).workPackages.find(p=>p.id==='state-all-done').name==='输入法正在选字');
  for(const text of ['连续修改一','连续修改二','连续修改三'])await fill(`${detailForm} [name="detail"]`,text);
  await poll(async()=>(await projectStored()).workPackages.find(p=>p.id==='state-all-done').detail==='连续修改三');
  assert.equal(await evaluate('window.autoWrites'),2,'a rapid text burst creates one save rather than one per key');
  assert(await evaluate("window.autoName===document.querySelector('.project-focus-detail-form [name=\"name\"]')"),'autosave preserves the editor DOM and input focus');
  await evaluate("Storage.prototype.setItem=window.autoSetItem;delete window.autoSetItem;delete window.autoWrites");
  await click(editorClose);await click('#customer-story-tab');await click('#undo');
  assert.deepEqual((await projectStored()).workPackages.find(p=>p.id==='state-all-done'),autosaveOriginal,'one undo restores the full continuous editor session');
  await click('#open-projects');await click(focusAction('state-all-done','detail'));
  await evaluate("document.querySelector('.project-focus-detail-form [name=\"detail\"]').scrollIntoView({block:'end'})");
  const contentResize=await evaluate("(()=>{const r=document.querySelector('.project-focus-detail-form [name=\"detail\"]').getBoundingClientRect();return{x:r.right-3,y:r.bottom-3,height:r.height};})()");
  assert(await evaluate(`document.elementFromPoint(${contentResize.x},${contentResize.y})?.matches('textarea[name="detail"]')`),'the actual native resize corner is visible and not clipped');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:contentResize.x,y:contentResize.y});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:contentResize.x,y:contentResize.y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:contentResize.x,y:contentResize.y+70,buttons:1,button:'left'});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:contentResize.x,y:contentResize.y+70,button:'left',clickCount:1});
  assert(await evaluate(`document.querySelector('.project-focus-detail-form [name="detail"]').getBoundingClientRect().height>=${contentResize.height+60}`),'the content area really grows with its visible native resize corner');
  await fill(`${detailForm} [name="date"]`,'');await fill(`${detailForm} [name="endDate"]`,'2000-01-02');
  await fill(`${detailForm} [name="detail"]`,'独立弹窗的内容，进度不跟随列变化');
  await poll(async()=>(await projectStored()).workPackages.find(p=>p.id==='state-all-done').detail==='独立弹窗的内容，进度不跟随列变化');
  assert(await editorOpen(),'valid text is already persisted before closing the editor');
  await reload();
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').detail,'独立弹窗的内容，进度不跟随列变化','refreshing an open editor restores its autosaved content');
  await click(`[data-project="${created.id}"]`);await click(focusAction('state-all-done','detail'));
  await fill(`${detailForm} [name="comment"]`,'首条评论 <b>安全纯文本</b>');
  await sleep(700);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments.length,0,'typing and debounce do not submit comments');
  await fill(`${detailForm} [name="detail"]`,'正文自动保存但评论仍未提交');
  await poll(async()=>(await projectStored()).workPackages.find(p=>p.id==='state-all-done').detail==='正文自动保存但评论仍未提交');
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments.length,0,'body autosave never mixes in draft comments');
  await evaluate("document.querySelector('.project-focus-detail-form [name=\"comment\"]').dispatchEvent(new FocusEvent('focusout',{bubbles:true}))");
  await click(editorClose);assert.equal(await editorOpen(),false);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments.length,0,'X does not submit comments');
  await evaluate("window.commentExitConfirm=window.confirm;window.confirm=()=>false");
  await click('#customer-story-tab');assert(await focusOpen(),'canceling discard confirmation keeps unsubmitted comments in focus');
  assert(await evaluate("(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;})()"),'unsubmitted comments protect leaving even when their editor is closed');
  await evaluate("window.confirm=window.commentExitConfirm;delete window.commentExitConfirm");
  await click(focusAction('state-all-done','detail'));
  assert.equal(await evaluate("document.querySelector('.project-focus-detail-form [name=\"comment\"]').value"),'首条评论 <b>安全纯文本</b>','unsubmitted comments survive closing and reopening the same editor');
  assert.equal(await evaluate("document.querySelector('[data-focus-action=\"add-comment\"]').textContent.trim()"),'提交');
  const commentSubmitName=(await projectStored()).workPackages.find(p=>p.id==='state-all-done').name;
  await fill(`${detailForm} [name="name"]`,'');await sleep(700);
  await click('[data-focus-action="add-comment"]');
  await poll(async()=>(await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments.length===1);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').name,commentSubmitName,'comment submit uses saved fields instead of the invalid body draft');
  assert.equal(await evaluate("document.querySelector('.project-focus-detail-form [name=\"name\"]').value"),'','comment submission never discards the unsaved body input');
  await fill(`${detailForm} [name="name"]`,commentSubmitName);
  assert.equal(await evaluate("document.querySelectorAll('.project-focus-comment-history [data-focus-action=\"edit-comment\"]').length"),1);
  assert.equal(await evaluate("document.querySelector('.project-focus-comment-history b')"),null,'comment text cannot inject markup');
  await click(editorClose);assert.equal(await editorOpen(),false);assert(await focusOpen(),'editor X saves the card without leaving focus');
  await click('#customer-story-tab');await click('#undo');
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments.length,0,'comment submission has an independent undo');
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').detail,'正文自动保存但评论仍未提交','undoing a comment keeps saved body changes');
  await click('#open-projects');await click(focusAction('state-all-done','detail'));
  await fill(`${detailForm} [name="comment"]`,'首条评论 <b>安全纯文本</b>');await click('[data-focus-action="add-comment"]');await click(editorClose);
  let commented=(await projectStored()).workPackages.find(p=>p.id==='state-all-done');
  assert.equal(commented.columnId,'done');assert.equal(commented.progress,'completed');assert.equal(commented.completed,true,'C editing preserves existing independent progress');
  assert.equal(commented.date,'');assert.equal(commented.endDate,'2000-01-02');
  assert.equal(commented.comments.length,1);assert.equal(commented.comments[0].text,'首条评论 <b>安全纯文本</b>');
  const firstComment=structuredClone(commented.comments[0]);
  assert.match(firstComment.createdAt,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.equal(firstComment.updatedAt,firstComment.createdAt);
  await click(focusAction('state-all-done','detail'));
  await evaluate("window.commentSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='udon.workspace.v1')throw new DOMException('comment quota','QuotaExceededError');return window.commentSetItem.call(this,k,v)}");
  await click('.project-focus-comment-history [data-focus-action="edit-comment"]');
  await fill('.project-focus-comment-history textarea','首条评论，已编辑');
  await sleep(700);
  assert.deepEqual((await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments,[firstComment],'history edits do not autosave');
  await click('[data-focus-action="save-comment"]');
  await fill(`${detailForm} [name="comment"]`,'第二条评论');await click('[data-focus-action="add-comment"]');
  assert(await editorOpen(),'failed explicit submissions retain the modal and drafts');
  assert.deepEqual((await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments,[firstComment]);
  assert.equal(await evaluate("document.querySelector('.project-focus-comment-history textarea').value"),'首条评论，已编辑','failed history edits remain in their original input');
  assert.equal(await evaluate("document.querySelector('.project-focus-detail-form [name=\"comment\"]').value"),'第二条评论','failed new comments remain in the composer rather than being cleared');
  await evaluate("Storage.prototype.setItem=window.commentSetItem;delete window.commentSetItem");
  await click('[data-focus-action="save-comment"]');await click('[data-focus-action="add-comment"]');
  await click(editorClose);assert.equal(await editorOpen(),false);
  commented=(await projectStored()).workPackages.find(p=>p.id==='state-all-done');
  assert.equal(commented.comments.length,2,'retrying a failed save does not duplicate pending comments');
  assert.equal(commented.comments[0].id,firstComment.id);assert.equal(commented.comments[0].createdAt,firstComment.createdAt);
  assert.equal(commented.comments[0].text,'首条评论，已编辑');assert(commented.comments[0].updatedAt>=firstComment.updatedAt);
  assert.equal(new Set(commented.comments.map(c=>c.id)).size,2);
  await click(focusAction('state-all-done','detail'));
  const commentOrder=await evaluate("[...document.querySelectorAll('.project-focus-comment-history .project-focus-comment[data-comment-id]')].map(el=>el.dataset.commentId)");
  assert.deepEqual(commentOrder,commented.comments.slice().sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(c=>c.id),'history is descending by creation, not edit time');
  await click(`.project-focus-comment-history [data-comment-id="${firstComment.id}"] [data-focus-action="edit-comment"]`);
  for(const text of ['编辑旧消息一','编辑旧消息二','首条评论，再次编辑'])await fill('.project-focus-comment-history textarea',text);
  await sleep(700);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments.find(c=>c.id===firstComment.id).text,'首条评论，已编辑');
  await click('[data-focus-action="save-comment"]');
  await poll(async()=>(await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments.find(c=>c.id===firstComment.id).text==='首条评论，再次编辑');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.project-focus-comment-history .project-focus-comment[data-comment-id]')].map(el=>el.dataset.commentId)"),commentOrder,'editing an old message never moves it above newer messages');
  const editedOld=(await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments.find(c=>c.id===firstComment.id);
  assert.equal(editedOld.createdAt,firstComment.createdAt);assert(editedOld.updatedAt>firstComment.updatedAt);
  await click(editorClose);await click('#customer-story-tab');await reload();await click(`[data-project="${created.id}"]`);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').comments.length,2,'explicitly submitted comments survive a browser reload');
  await click(focusAction('state-overdue','detail'));await setFocusProgress('overdue');await click(editorClose);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-overdue').progress,'overdue');
  await click(focusAction('state-all-done','detail'));await fill(`${detailForm} [name="endDate"]`,'');await click(editorClose);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').columnId,'done');
  await nativeDrop(focusAction('state-all-done','drag-card'),focusCell('state-milestone','todo'));
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').progress,'completed','moving columns preserves independent progress');
  await nativeDrop(focusAction('state-all-done','drag-card'),focusCell('state-milestone','doing'));
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').progress,'completed');
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-all-done').completed,true);
  await assertExpandedWorkCard('state-all-done','doing');
  await click(stateToggle('state-active'));await click(focusAction('state-card-milestone','detail'));
  await fill(`${detailForm} [name="endDate"]`,'2000-01-02');
  assert.equal(await evaluate("document.querySelector('.project-focus-detail-form [name=\"progress\"]')"),null);
  await click(editorClose);
  assert.equal((await projectStored()).workPackages.find(p=>p.id==='state-card-milestone').progress,'auto','saving other fields does not turn automatic progress into a manual override');
  await assertExpandedWorkCard('state-card-milestone','todo');
  assert(await workCardOverdue('state-card-milestone'),'editing a past End adds a reminder without changing column, fold or progress');
  await click(focusAction('state-all-done','detail'));
  await writeFile(resolve('artifacts','focus-editor.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await key('Escape');assert.equal(await editorOpen(),false);assert(await focusOpen(),'Esc flushes and closes only the editor first');
  await click('#customer-story-tab');await reload();
  const commentGraph=await stored(),restoredCommented=commentGraph.nodes.find(n=>n.id===created.id).workPackages.find(p=>p.id==='state-all-done');
  assert.equal(restoredCommented.comments.length,2);assert.equal(restoredCommented.progress,'completed');assert.equal(restoredCommented.columnId,'doing');
  assert.equal(restoredCommented.date,moveToday);assert.equal(restoredCommented.endDate,'','automatic move dates survive refresh alongside independent progress and comments');
  await rm(backupPath);await click('#export');
  const commentBackup=await poll(async()=>{try{return await readFile(backupPath,'utf8');}catch{return null;}});
  const changedComments=JSON.parse(commentBackup);
  changedComments.customers.find(c=>c.id===customerA).graph.nodes.find(n=>n.id===created.id).workPackages.find(p=>p.id==='state-all-done').comments=[];
  await reload(JSON.stringify(changedComments));
  await importFile(commentBackup);await poll(()=>evaluate("document.querySelector('#confirm-dialog').open"));await click('#confirm-yes');
  await poll(()=>evaluate("document.querySelector('#toast').textContent.includes('导入完成')"));
  assert.deepEqual((await projectStored()).workPackages.find(p=>p.id==='state-all-done'),restoredCommented,'comment metadata and independent progress survive full JSON backup import');
  // Restore a clean demonstration for the visual deliverable.
  await reload(null);await poll(()=>evaluate("document.querySelectorAll('.node').length===15"));
  await writeFile(resolve('artifacts','home.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click('#customer-nav [data-customer]');
  await mkdir('artifacts',{recursive:true});
  const screenshot=await send('Page.captureScreenshot',{format:'png'});
  await writeFile(resolve('artifacts','desktop.png'),Buffer.from(screenshot.data,'base64'));
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await click('#fit');
  assert(await evaluate('document.documentElement.scrollWidth<=window.innerWidth'));
  for(const width of [390,320]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});
    await click('#background-toggle');
    assert(await evaluate("(()=>{const v=document.querySelector('#viewport').getBoundingClientRect();return ['.zoom-tools','#background-menu'].every(s=>{const r=document.querySelector(s).getBoundingClientRect();return r.left>=v.left&&r.right<=v.right&&r.bottom<=v.bottom;});})()"),'narrow-screen zoom and background controls stay inside the canvas');
    await click('#background-menu [data-background="white"]');
    assert.equal(await evaluate("document.querySelector('#viewport').dataset.background"),'white');
  }
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await click('#background-toggle');await click('#background-menu [data-background="dots"]');
  const mobileWorkspace=await workspaceStored(),mobileProject=mobileWorkspace.customers.find(c=>c.id===mobileWorkspace.activeCustomerId).graph.nodes.find(n=>n.id==='demo-1');
  mobileProject.isProject=true;mobileProject.workPackages=expectedPackages;mobileProject.boardColumns=expectedColumns;
  await reload(JSON.stringify(mobileWorkspace));await click('[data-project="demo-1"]');
  assert(await focusOpen());
  assert(await evaluate("(()=>{const p=document.querySelector('.project-focus-panel').getBoundingClientRect(),c=document.querySelector('.main-tabs').getBoundingClientRect();return p.left>=0&&p.right<=innerWidth&&c.right<=innerWidth&&p.top>=c.bottom&&document.documentElement.scrollWidth<=innerWidth;})()"));
  await centeredFocusHeading();
  await evaluate("document.querySelector('.project-focus-scroll').scrollLeft=300");
  assert(await evaluate("(()=>{const s=document.querySelector('.project-focus-scroll').getBoundingClientRect(),l=document.querySelector('.project-focus-lane-label').getBoundingClientRect();return l.left<s.left&&[...document.querySelectorAll('.project-focus-cell')].some(c=>{const r=c.getBoundingClientRect();return r.left<s.right&&r.right>s.left;});})()"),'wide Sprints unstick on narrow screens so horizontal scroll reaches status columns');
  await writeFile(resolve('artifacts','board-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click(focusAction('wp-child','detail'));assert(await editorOpen());
  assert(await evaluate("(()=>{const d=document.querySelector('dialog.project-focus-item-dialog'),r=d.getBoundingClientRect(),close=d.querySelector('[data-focus-action=\"editor-close\"]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&close.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth;})()"),'the independent editor and X stay usable at 390px without page overflow');
  await writeFile(resolve('artifacts','focus-editor-mobile.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await click(editorClose);assert(await focusOpen());
  await click('#customer-story-tab');
  await click('#add');assert(await evaluate("document.querySelector('#node-form').getBoundingClientRect().width>0"));
  const mobile=await send('Page.captureScreenshot',{format:'png'});
  await writeFile(resolve('artifacts','mobile.png'),Buffer.from(mobile.data,'base64'));
  assert.deepEqual(errors,[]);
  console.log('PASS: whole B/C card drag, shared left strips and measured text alignment; local cross-column dates in both languages/mobile; one write/undo, quota rollback, transparent-edge resize, IME, comments, backups and prior regressions.');
  await checkStoryPrivacy();assert.deepEqual(errors,[]);
  }else{
    assert.deepEqual(errors,[]);
    console.log(process.env.UDON_KNOW_ME_ONLY?'PASS: fixed-shell Know Me, inline editing, real resize, bbox avoidance, 39 colors, language/caret/IME protection, per-customer isolation, quota rollback, individual undo and complete backup validation.':process.env.UDON_COMMANDS_ONLY?'PASS: Delete/Enter/Escape, atomic single/batch undo and failure rollback, +/- folding, editor/IME/focus protection and bilingual main tabs.':process.env.UDON_NAVIGATION_ONLY?'PASS: four-direction visible-node selection, Ctrl reset, hidden/boundary cases, native input/contenteditable/IME/modal/focus guards, zero graph writes and unchanged zoom.':process.env.UDON_LANGUAGE_ONLY?'PASS: bilingual HOME/canvas/batch/confirmation, persistence, IME draft/caret protection, stable enums, safe content and quota rollback.':'PASS: real single-node autosave/IME/blur, unboxed tabs, Ctrl selection, atomic batch fields and common relations, failure rollback, one-step undo, deletion and cross-customer reset.');
  }
  }
  }
  }
}catch(error){
  console.error('Browser errors:',errors);
  if(socket?.readyState===WebSocket.OPEN)console.error('Page state:',await evaluate("({title:document.title,url:location.href,ready:document.readyState,nodes:document.querySelectorAll('.node').length,body:document.body?.innerText.slice(-1200),resources:performance.getEntriesByType('resource').map(e=>({name:e.name,duration:e.duration}))})"));
  throw error;
}finally{
  if(socket?.readyState===WebSocket.OPEN){try{await send('Browser.close');}catch{}socket.close();}
  else child.kill();
  await sleep(600);
  try{await rm(profile,{recursive:true,maxRetries:3,retryDelay:300});}catch(e){console.error(`Browser profile cleanup: ${e.message}`);}
}
