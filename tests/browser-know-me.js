import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

// The private fixture and the real app both use an isolated browser profile.
const fixture = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/src/know-me.css"><style>html,body{margin:0;height:100%}#host{height:100vh}</style></head><body><div id="host"></div><script type="module">
import {createKnowMe} from '/src/know-me.js';
import {setLocale} from '/src/i18n.js';
const key='udon.know-me.private-fixture', saved=localStorage.getItem(key);
window.fixtureState=saved?JSON.parse(saved):{active:'a',customers:{a:[],b:[]}};
window.saveCalls=0; window.rejectSave=false; window.confirmResult=false; window.confirmCalls=0; window.failures=[];
window.fixtureBackground=JSON.parse(localStorage.getItem('udon.know-me.private-background')||'"matrix"');
window.rejectBackground=false;window.backgroundCalls=0;
window.fixtureHistory=[];
window.setFixtureLocale=setLocale;
window.createFixture=()=>{window.module=createKnowMe({
 host:document.querySelector('#host'),getCards:()=>fixtureState.customers[fixtureState.active],
 getBackground:()=>fixtureBackground,onBackgroundChange:value=>{backgroundCalls++;if(rejectBackground)return false;fixtureBackground=value;localStorage.setItem('udon.know-me.private-background',JSON.stringify(value));return true;},
 onChange:(cards,meta)=>{saveCalls++;if(window.throwSave)throw new Error('fixture storage failure');if(window.delaySave)return new Promise(resolve=>setTimeout(()=>{if(rejectSave)return resolve(false);fixtureHistory.push(structuredClone(fixtureState.customers[fixtureState.active]));fixtureState.customers[fixtureState.active]=structuredClone(cards);localStorage.setItem(key,JSON.stringify(fixtureState));resolve(true);},window.delaySave));if(rejectSave)return false;fixtureHistory.push(structuredClone(fixtureState.customers[fixtureState.active]));fixtureState.customers[fixtureState.active]=structuredClone(cards);localStorage.setItem(key,JSON.stringify(fixtureState));window.lastMeta=meta;return true;},
 onError:error=>failures.push(error.message),
 onConfirmDelete:async card=>{confirmCalls++;window.confirmedCard=card.id;if(window.deferConfirmation)return new Promise(resolve=>window.resolveConfirmation=resolve);return confirmResult;}
});};
window.switchFixtureCustomer=id=>{if(!module.flush()||!module.destroy())return false;fixtureState.active=id;localStorage.setItem(key,JSON.stringify(fixtureState));createFixture();return true;};
window.undoFixture=()=>{fixtureState.customers[fixtureState.active]=fixtureHistory.pop();localStorage.setItem(key,JSON.stringify(fixtureState));module.refresh();};
createFixture();window.fixtureReady=true;
</script></body></html>`;
const root = resolve('.');
const server = createServer(async(req,res)=>{
  try {
    const path = new URL(req.url,'http://localhost').pathname;
    if (path === '/') { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(fixture); return; }
    const file = resolve(root,'.'+path);
    const app = path === '/index.html';
    if (!app && (!path.startsWith('/src/') || !file.startsWith(root+sep+'src'+sep))) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type',app?'text/html; charset=utf-8':path.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8');
    res.end(await readFile(file));
  } catch (error) { res.writeHead(error.code==='ENOENT'?404:500); res.end(error.message); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url = `http://127.0.0.1:${server.address().port}`;
const appUrl = new URL('/index.html',process.env.UDON_URL || url).href;
const workspaceKey = 'udon.workspace.v1';
const candidates = [process.env.EDGE_PATH,'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe','C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
let executable;
for (const path of candidates) { try { await access(path); executable=path; break; } catch (error) { if (error.code!=='ENOENT') throw error; } }
if (!executable) { server.close(); throw new Error('Microsoft Edge not found. Set EDGE_PATH.'); }
const profile = resolve(tmpdir(),`udon-know-me-private-${process.pid}-${Date.now()}`);
await mkdir(profile,{recursive:true});
const child = spawn(executable,['--headless=new','--disable-gpu','--disable-features=OverlayScrollbar,FluentOverlayScrollbar','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
let socket, requestId=0;
const pending = new Map(), browserErrors = [];
const sleep = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function poll(fn) {
  const end=Date.now()+15000; let last;
  while (Date.now()<end) { try { const value=await fn(); if(value)return value; } catch(error) { last=error; } await sleep(70); }
  throw last || new Error('Browser condition timed out');
}
function send(method,params={}) {
  return new Promise((resolve,reject)=>{
    const id=++requestId, timer=setTimeout(()=>{pending.delete(id);reject(new Error(`CDP timeout ${method}`));},15000);
    pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
const click = selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const fill = async (selector,value)=>{
  await doubleClick(selector);
  return evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});input.focus();input.value=${JSON.stringify(value)};input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));})()`);
};
const state = ()=>evaluate('fixtureState.customers[fixtureState.active]');
async function noOverlap() {
  assert.deepEqual(await evaluate(`(()=>{const boxes=[...document.querySelectorAll('.know-me-card,.know-me-add:not([hidden])')].map(el=>({id:el.dataset.knowMeId||'add',r:el.getBoundingClientRect()})),hits=[];for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i].r,b=boxes[j].r;if(a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top)hits.push([boxes[i].id,boxes[j].id]);}return hits;})()`),[]);
  assert.equal(await evaluate(`(()=>{const style=getComputedStyle(document.querySelector('.know-me-stage'));return style.backgroundColor==='rgb(247, 247, 247)'&&style.backgroundSize.split(',').every(value=>value.trim()==='12px 12px')&&style.backgroundPosition.split(',').every(value=>value.trim()==='0px 0px')&&style.backgroundImage.includes('rgb(255, 255, 255)');})()`),true,'lighter gray/white matrix follows the 8px card lattice');
}
async function visualDetails() {
  assert.deepEqual(await evaluate(`(()=>{const add=document.querySelector('.know-me-add'),a=add.getBoundingClientRect(),p=add.querySelector('path').getBoundingClientRect();return[Math.abs((a.left+a.right-p.left-p.right)/2),Math.abs((a.top+a.bottom-p.top-p.bottom)/2)];})()`),[0,0],'actual plus strokes are centered on both axes');
  assert.equal(await evaluate(`!document.querySelector('.know-me-status')`),true,'no saved information notice');
  assert.equal(await evaluate(`(()=>{return[...document.querySelectorAll('.know-me-card')].every(card=>{const title=card.querySelector('input'),content=card.querySelector('textarea'),left=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.left+parseFloat(s.borderLeftWidth)+parseFloat(s.paddingLeft);};return Math.abs(left(title)-left(content))<.01;});})()`),true,'title and content actual text left edges are equal');
}
async function screenshot(name) {
  if (!process.env.UDON_ARTIFACTS) return;
  await mkdir(process.env.UDON_ARTIFACTS,{recursive:true});
  const shot=await send('Page.captureScreenshot',{format:'png'});
  await writeFile(resolve(process.env.UDON_ARTIFACTS,name),Buffer.from(shot.data,'base64'));
}
async function centeredDeleteIcon(name) {
  const point=await evaluate(`(()=>{const button=document.querySelector('.know-me-delete');button.scrollIntoView({block:'nearest',inline:'nearest'});const r=button.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  assert.deepEqual(await evaluate(`(()=>{const button=document.querySelector('.know-me-delete'),r=button.getBoundingClientRect(),svg=button.querySelector('svg'),p=svg.querySelector('path').getBoundingClientRect();return{size:[r.width,r.height],offset:[Math.abs((r.left+r.right-p.left-p.right)/2),Math.abs((r.top+r.bottom-p.top-p.bottom)/2)],visible:getComputedStyle(button).opacity,label:button.getAttribute('aria-label'),decorative:svg.getAttribute('aria-hidden')};})()`),{size:[20,20],offset:[0,0],visible:'1',label:await evaluate("document.querySelector('.know-me-delete').title"),decorative:'true'},'visible delete strokes, not font line boxes, are centered within the unchanged button');
  await screenshot(name);
}
async function drag(selector,dx,dy) {
  const point = await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest',inline:'nearest'});const r=el.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});
  for (let i=1;i<=8;i++) await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x+dx*i/8,y:point.y+dy*i/8,buttons:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x+dx,y:point.y+dy,button:'left',clickCount:1});
}
async function mouseClick(selector,count=1) {
  const point=await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest',inline:'nearest'});const r=el.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:count});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:count});
}
const doubleClick = async selector=>{
  await mouseClick(selector,1);
  await sleep(80);
  await mouseClick(selector,2);
};
async function stableScrollFrames(label) {
  const frames=await evaluate(`new Promise(resolve=>{
    const scroll=document.querySelector('.know-me-scroll'), stage=scroll.firstElementChild, frames=[];
    let remaining=20;
    function frame(){
      const box=stage.getBoundingClientRect();
      const bounds=element=>{const r=element.getBoundingClientRect();return [r.left-box.left,r.top-box.top,r.width,r.height];};
      frames.push({viewport:[scroll.clientWidth,scroll.clientHeight], extent:[scroll.scrollWidth,scroll.scrollHeight],
        offset:[scroll.scrollLeft,scroll.scrollTop], stage:[box.width,box.height],
        cards:[...stage.querySelectorAll('.know-me-card')].map(bounds), add:bounds(stage.querySelector('.know-me-add'))});
      if (--remaining) requestAnimationFrame(frame); else resolve(frames.slice(2));
    }
    requestAnimationFrame(frame);
  })`);
  const distinct=[...new Set(frames.map(frame=>JSON.stringify(frame)))];
  assert.equal(distinct.length,1,`${label} must settle: ${distinct.join(' / ')}`);
  return frames.at(-1);
}
async function checkReadOnly() {
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await send('Emulation.setDeviceMetricsOverride',{width:900,height:520,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url}); await poll(()=>evaluate('window.fixtureReady'));
  const notes=[
    {id:'ro-a',title:'Shared title',content:'Line one\n'+'Long read-only text that wraps across the card. '.repeat(12)+'\nLast line',color:'#8DC8E8',x:0,y:0,width:320,height:160},
    {id:'ro-b',title:'Second',content:'B',color:'#FFF8F3',x:336,y:0,width:240,height:120},
    {id:'ro-c',title:'Far below',content:'Scrolled into view',color:'#E8E6DF',x:0,y:1400,width:240,height:120}
  ];
  const mount=readOnly=>evaluate(`(async()=>{
    window.module?.destroy?.(); window.roModule?.destroy?.();
    const host=document.querySelector('#host'); host.innerHTML='';
    const {createKnowMe}=await import('/src/know-me.js');
    window.roCalls={change:0,background:0,confirm:0}; window.roErrors=[];
    window.roCards=${JSON.stringify(notes)};
    window.roOriginal=structuredClone(roCards);
    window.roModule=createKnowMe({host,readOnly:${readOnly},getCards:()=>roCards,getBackground:()=>'dots',
      onChange:()=>{roCalls.change++;return true;},onBackgroundChange:()=>{roCalls.background++;return true;},
      onConfirmDelete:async()=>{roCalls.confirm++;return true;},onError:error=>roErrors.push(error.message)});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  })()`);
  const boxes=()=>evaluate(`[...document.querySelectorAll('.know-me-card')].map(card=>{const r=card.getBoundingClientRect(),c=card.querySelector('textarea').getBoundingClientRect();return{id:card.dataset.knowMeId,box:[r.left,r.top,r.width,r.height],content:[c.left,c.top,c.width,c.height]};})`);
  await mount(false);
  const owner=await boxes();
  assert.equal(await evaluate(`[...document.querySelectorAll('.know-me-card button,.know-me-add,.know-me-background-tools')].every(el=>el.offsetParent!==null||getComputedStyle(el).position==='fixed')`),true,'owner edit controls remain visible');
  await mount(true);
  assert.deepEqual(await boxes(),owner,'read-only cards match the owner layout exactly');
  assert.deepEqual(await evaluate(`(()=>{const root=document.querySelector('.know-me');return[root.classList.contains('is-readonly'),root.dataset.readonly];})()`),[true,'true']);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.know-me-color,.know-me-delete,.know-me-resize,.know-me-add,.know-me-background-tools')].map(el=>el.hidden&&getComputedStyle(el).display==='none').filter(Boolean).length`),3*3+2,'edit controls are hidden, not merely disabled');
  assert.equal(await evaluate(`document.querySelectorAll('.know-me button:not([hidden])').length===[...document.querySelectorAll('.know-me button:not([hidden])')].filter(el=>el.closest('[hidden],dialog')).length`),true,'no visible edit buttons remain');
  assert.equal(await evaluate(`[...document.querySelectorAll('.know-me-card')].every(card=>{const t=card.querySelector('textarea'),i=card.querySelector('input'),c=roCards.find(note=>note.id===card.dataset.knowMeId);return i.value===c.title&&t.value===c.content&&t.scrollHeight<=t.clientHeight&&t.readOnly&&i.readOnly;})`),true,'full card content is readable');
  await evaluate(`document.querySelector('.know-me-scroll').scrollTo(0,10000)`);
  assert.equal(await poll(()=>evaluate(`(()=>{const s=document.querySelector('.know-me-scroll'),r=document.querySelector('[data-know-me-id="ro-c"]').getBoundingClientRect(),v=s.getBoundingClientRect();return s.scrollTop>0&&r.top>=v.top&&r.bottom<=v.bottom;})()`)),true,'board scrolls to reveal cards');
  await evaluate(`document.querySelector('.know-me-scroll').scrollTo(0,0)`);
  const key=async(k,code,vk)=>{await send('Input.dispatchKeyEvent',{type:'keyDown',key:k,code,windowsVirtualKeyCode:vk});await send('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:vk});};
  await doubleClick('[data-know-me-id="ro-a"] .know-me-title');
  await doubleClick('[data-know-me-id="ro-a"] .know-me-content');
  await key('Enter','Enter',13); await key('F2','F2',113); await key('Delete','Delete',46);
  for (const [k,code,vk] of [['ArrowRight','ArrowRight',39],['ArrowDown','ArrowDown',40]]) {
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:k,code,windowsVirtualKeyCode:vk,modifiers:8});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:vk,modifiers:8});
    await key(k,code,vk);
  }
  await send('Input.insertText',{text:'typed'});
  await drag('[data-know-me-id="ro-a"] .know-me-title',80,60);
  await evaluate(`(()=>{const card=document.querySelector('[data-know-me-id="ro-b"]'),r=card.getBoundingClientRect(),o={bubbles:true,cancelable:true,pointerId:7,isPrimary:true,button:0,buttons:1,clientX:r.right-2,clientY:r.bottom-2};card.dispatchEvent(new PointerEvent('pointerdown',o));card.dispatchEvent(new PointerEvent('pointermove',{...o,clientX:r.right+120,clientY:r.bottom+90}));card.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0,clientX:r.right+120,clientY:r.bottom+90}));})()`);
  await evaluate(`(()=>{for(const el of document.querySelectorAll('.know-me-title,.know-me-content')){const data=new DataTransfer();data.setData('text/plain','pasted');el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste'}));}for(const el of document.querySelectorAll('.know-me button'))el.click();document.querySelector('.know-me').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));})()`);
  await sleep(450);
  assert.deepEqual(await evaluate(`(()=>({cards:roCards,same:JSON.stringify(roCards)===JSON.stringify(roOriginal),calls:roCalls,errors:roErrors,editing:document.querySelectorAll('.know-me-editing,.know-me-title:not([readonly]),.know-me-content:not([readonly])').length,dialog:document.querySelector('.know-me-palette-dialog').open,flush:roModule.flush(),draft:roModule.hasDraft(),dirty:roModule.isDirty(),values:[...document.querySelectorAll('.know-me-card')].map(c=>[c.querySelector('input').value,c.querySelector('textarea').value])}))()`),
    {cards:notes,same:true,calls:{change:0,background:0,confirm:0},errors:[],editing:0,dialog:false,flush:true,draft:false,dirty:false,values:notes.map(note=>[note.title,note.content])},'read-only gestures never mutate or save');
  assert.deepEqual(await boxes(),owner,'read-only cards did not move or resize');
  assert.equal(await evaluate('roModule.refresh()&&roModule.destroy()&&!document.querySelector(".know-me")'),true);
  await mount(true);
  assert.equal(await evaluate(`(async()=>{roModule.destroy();const {createKnowMe}=await import('/src/know-me.js');const m=createKnowMe({host:document.querySelector('#host'),readOnly:true,getCards:()=>[],getBackground:()=>'unknown',onChange:()=>{throw new Error('no save');},onError:()=>{}});const ok=document.querySelector('.know-me').dataset.knowMeBackground!=='unknown'&&m.flush()&&m.destroy();return ok;})()`),true,'read-only tolerates an unknown background without saving');
}
async function openApp(notes) {
  const workspace={version:2,view:'customer',activeCustomerId:'know-me-fixture',customers:[
    {id:'know-me-fixture',name:'Know Me fixture',graph:{version:1,nodes:[],edges:[]},knowMeCards:notes,viewport:{x:30,y:30,zoom:1},viewInitialized:true}
  ]};
  const token=crypto.randomUUID();
  const {identifier}=await send('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.href===${JSON.stringify(appUrl)}){
    localStorage.setItem('${workspaceKey}',${JSON.stringify(JSON.stringify(workspace))});window.knowMeFixture=${JSON.stringify(token)};
  }`});
  try {
    await send('Page.navigate',{url:appUrl});
    await poll(()=>evaluate(`window.knowMeFixture===${JSON.stringify(token)}&&!!document.querySelector('#know-me-tab')`));
  } finally { await send('Page.removeScriptToEvaluateOnNewDocument',{identifier}); }
  await mouseClick('#know-me-tab');
}
const appCards = ()=>evaluate(`JSON.parse(localStorage.getItem('${workspaceKey}')).customers[0].knowMeCards`);
const watchAppWrites = ()=>evaluate(`(()=>{
  window.workspaceWrites=0;
  const setItem=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
    if(key==='${workspaceKey}'){
      if(window.rejectWorkspaceSave)throw new DOMException('fixture quota','QuotaExceededError');
      workspaceWrites++;
    }
    return setItem.call(this,key,value);
  };
})()`);
async function checkScrollbars() {
  const resize=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await resize(620,520);
  const notes=[0,236].map((x,i)=>({id:`scroll-${i}`,title:`Card ${i+1}`,content:'',color:'#8DC8E8',x,y:i*360,width:224,height:120}));
  await openApp(notes);
  await watchAppWrites();
  const sizes=await evaluate(`(()=>{
    const scroll=document.querySelector('.know-me-scroll'), style=getComputedStyle(scroll);
    const probe=document.createElement('div');
    probe.style.cssText='position:fixed;visibility:hidden;width:100px;height:100px;overflow:scroll';
    document.body.append(probe);
    const gutter=probe.offsetWidth-probe.clientWidth;
    probe.remove();
    return {gutter, wrapWidth:innerWidth-scroll.offsetWidth+parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+468};
  })()`);
  assert(sizes.gutter>0,'the regression uses native, non-overlay scrollbar geometry');
  await resize(sizes.wrapWidth,520);
  const wrapped=await stableScrollFrames('two cards at the scrollbar wrap boundary');
  assert.deepEqual(wrapped.cards,[[0,0,224,120],[0,132,224,120]],'the narrow layout wraps with a 12px gap');
  assert.deepEqual(wrapped.extent,wrapped.viewport,'wrapped cards fit without spurious tracks');
  const fullHeight=await evaluate(`(()=>{
    const scroll=document.querySelector('.know-me-scroll'), style=getComputedStyle(scroll);
    return Math.ceil(innerHeight-scroll.getBoundingClientRect().height+parseFloat(style.paddingTop)+parseFloat(style.paddingBottom)+252);
  })()`);
  const savedBoxes=notes.map(({x,y,width,height})=>[x,y,width,height]);
  await resize(sizes.wrapWidth+sizes.gutter-8,720);
  const rightEdge=await stableScrollFrames('the rightmost card just fits the width');
  assert.deepEqual(rightEdge.cards,savedBoxes);
  assert.deepEqual(rightEdge.extent,rightEdge.viewport,'an exactly fitted card needs no horizontal scrollbar');
  await resize(sizes.wrapWidth,fullHeight);
  const full=await stableScrollFrames('rows just fit the height');
  assert.deepEqual(full.extent,full.viewport,'rows that just fit need no vertical scrollbar');
  const shortHeight=fullHeight-80;
  await resize(sizes.wrapWidth,shortHeight);
  const tall=await stableScrollFrames('wrapped rows need vertical scrolling');
  assert.deepEqual(tall.cards,wrapped.cards);
  assert.equal(tall.viewport[0],full.viewport[0],'showing the vertical scrollbar does not change the layout width');
  assert.equal(tall.extent[0],tall.viewport[0]);
  assert(tall.extent[1]>tall.viewport[1]);
  const narrowWidth=sizes.wrapWidth-468+160+sizes.gutter-12;
  await resize(narrowWidth,shortHeight);
  const narrow=await stableScrollFrames('viewport narrower than the minimum card width');
  assert(narrow.extent[0]>narrow.viewport[0]&&narrow.extent[1]>narrow.viewport[1],'real overflow remains scrollable on both axes');
  const point=await evaluate(`(()=>{const r=document.querySelector('.know-me-scroll').getBoundingClientRect();return{x:r.left+40,y:r.top+40};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:30,deltaY:45});
  await poll(()=>evaluate("(()=>{const s=document.querySelector('.know-me-scroll');return s.scrollTop>0&&s.scrollLeft>0;})()"));
  const scrolled=await stableScrollFrames('after a real wheel scroll');
  await resize(narrowWidth,shortHeight-8);
  assert.deepEqual((await stableScrollFrames('height change with both scrollbars')).offset,scrolled.offset,'resize keeps an in-range scroll position');
  await resize(620,520);
  assert.deepEqual((await stableScrollFrames('restored wide layout')).cards,savedBoxes);
  assert.equal(await evaluate('workspaceWrites'),0,'resizing and scrolling never persist card projection');
  assert.deepEqual(await appCards(),notes);
}
async function checkMixedSpacing() {
  const first={id:'tall',title:'Tall card',content:'',color:'#F4364C',x:24,y:32,width:276,height:312};
  const second={...first,id:'short',title:'Short card',color:'#8DC8E8',x:320,width:240,height:120};
  const third={...first,id:'medium',title:'Medium card',y:440,width:228,height:144};
  const notes=[third,first,second];
  const wrappedNotes=[
    {...first,id:'long',title:'Long text',x:0,y:0,width:640,height:120,content:'wrapping '.repeat(27).trim()},
    {...second,id:'below',x:648,y:0}
  ];
  const arrange=()=>mouseClick('[data-know-me-action="arrange"]');
  const resize=(width,height,mobile=false)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
  await resize(820,680);
  await openApp(notes);
  await watchAppWrites();
  await arrange();
  const packed=await stableScrollFrames('mixed-sized desktop arrangement');
  const afterArrange=await appCards();
  await noOverlap();
  await screenshot('know-me-mixed-spacing-desktop.png');
  assert.equal(await evaluate('workspaceWrites'),1,'all arranged positions are saved in one transaction');
  assert.deepEqual(afterArrange.map(({x,y,...rest})=>rest),notes.map(({x,y,...rest})=>rest));
  await arrange();
  assert.equal(await evaluate('workspaceWrites'),1,'mixed-sized re-arrangement is a no-op');
  await mouseClick('#customer-story-tab');
  await mouseClick('#undo');
  await poll(async()=>JSON.stringify(await appCards())===JSON.stringify(notes));
  assert.equal(await evaluate('workspaceWrites'),2,'one real undo restores every mixed card');
  await mouseClick('#redo');
  await poll(async()=>JSON.stringify(await appCards())===JSON.stringify(afterArrange));
  assert.equal(await evaluate('workspaceWrites'),3,'one redo reapplies the arrangement');
  await mouseClick('#undo');
  await poll(async()=>JSON.stringify(await appCards())===JSON.stringify(notes));
  await mouseClick('#know-me-tab');
  const original=await stableScrollFrames('restored manual positions');
  await evaluate('window.rejectWorkspaceSave=true'); await arrange();
  assert.deepEqual(await appCards(),notes);
  assert.deepEqual((await stableScrollFrames('after a quota failure')).cards,original.cards);
  assert.equal(await evaluate("!document.querySelector('.know-me-error').hidden"),true);
  await evaluate('window.rejectWorkspaceSave=false'); await arrange();
  const arrangedPage=await evaluate('performance.timeOrigin');
  await send('Page.reload');
  await poll(()=>evaluate(`!!document.querySelector('#know-me-tab')&&performance.timeOrigin!==${arrangedPage}`));
  await mouseClick('#know-me-tab');
  assert.deepEqual(await appCards(),afterArrange,'mixed layout survives a real reload');
  assert.deepEqual((await stableScrollFrames('reloaded mixed-sized arrangement')).cards,packed.cards);
  await mouseClick('.know-me-add');
  const added=await stableScrollFrames('new card after mixed layout');
  assert.deepEqual((await appCards()).slice(0,3),afterArrange,'adding a card does not move previously saved cards');
  await resize(1200,680);
  await openApp(wrappedNotes);
  await watchAppWrites();
  const wide=await stableScrollFrames('full-width long text');
  await resize(390,844,true);
  const mobile=await stableScrollFrames('long text reflows at 390px');
  await noOverlap();
  await screenshot('know-me-mixed-spacing-mobile.png');
  assert(mobile.cards[0][3]>wide.cards[0][3],'the first card grows to fit rewrapped text');
  assert.equal(await evaluate("(()=>{const body=document.querySelector('[data-know-me-id=\"long\"] textarea');return body.scrollHeight<=body.clientHeight;})()"),true);
  await resize(1200,680);
  assert.deepEqual((await stableScrollFrames('restored wide mixed layout')).cards,wide.cards);
  assert.deepEqual(await appCards(),wrappedNotes);
  assert.equal(await evaluate('workspaceWrites'),0,'responsive projection does not write into the workspace');
  await resize(390,844,true);
  await stableScrollFrames('narrow before adding a card');
  await mouseClick('.know-me-add');
  const mobileAdded=await stableScrollFrames('new card on the narrow screen');
  const [,previous,newCard]=mobileAdded.cards;
  assert.equal(newCard[1]-previous[1]-previous[3],12);
  assert.deepEqual((await appCards()).slice(0,2),wrappedNotes,'narrow additions leave the original wide layout untouched');
  await noOverlap();
  assert.deepEqual({packed:packed.cards,plus:packed.add,newCard:added.cards.at(-1),mobileGap:mobile.cards[1][1]-mobile.cards[0][1]-mobile.cards[0][3]},
    {packed:[[288,132,228,144],[0,0,276,312],[288,0,240,120]],plus:[528,132,28,28],newCard:[288,288,228,120],mobileGap:12},
    'actual card and + bounds compact against adjacent edges, including after rewrapping text');
}
try {
  const portFile=await poll(async()=>{try{return await readFile(resolve(profile,'DevToolsActivePort'),'utf8');}catch(error){if(error.code==='ENOENT')return null;throw error;}});
  const port=Number(portFile.split('\n')[0]);
  const pages=await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  socket=new WebSocket(pages.find(page=>page.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  socket.addEventListener('message',event=>{
    const data=JSON.parse(event.data);
    if(data.id&&pending.has(data.id)){const waiter=pending.get(data.id);pending.delete(data.id);data.error?waiter.reject(new Error(data.error.message)):waiter.resolve(data.result);}
    if(data.method==='Runtime.exceptionThrown')browserErrors.push(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text);
  });
  await send('Runtime.enable'); await send('Page.enable');
  // Geometry assertions read final positions, so skip the decorative slide animation.
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await checkScrollbars();
  await checkMixedSpacing();
  await send('Emulation.setDeviceMetricsOverride',{width:1050,height:780,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url}); await poll(()=>evaluate('window.fixtureReady'));
  assert.equal(await evaluate('document.querySelector(\'[data-know-me-action="arrange"]\').disabled'),true);
  assert.deepEqual(await evaluate(`(()=>{const button=document.querySelector('.know-me-add'),r=button.getBoundingClientRect();return [button.textContent,button.getAttribute('aria-label'),button.title,r.width,r.height];})()`),['','添加信息卡片','添加信息卡片',28,28]);
  await evaluate("document.querySelector('.know-me-add').focus()");
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  let cards=await state(); assert.equal(cards.length,1); assert.equal(cards[0].title,''); assert.equal(cards[0].content,'');
  const first=cards[0].id, firstSelector=`[data-know-me-id="${first}"]`;
  assert.equal(cards[0].height,120);
  assert.equal(await evaluate(`document.querySelector('${firstSelector} textarea').getBoundingClientRect().height`),86,'content reaches the card bottom border');
  assert.deepEqual(await evaluate(`(()=>{const title=document.querySelector('${firstSelector} input'),content=document.querySelector('${firstSelector} textarea');return[title.readOnly,content.readOnly,title.placeholder,content.placeholder,content.rows,document.querySelector('.know-me-move')];})()`),[true,true,'Title','Content',3,null]);
  await mouseClick('.know-me-stage');
  const decoration = selector=>evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect(),s=getComputedStyle(el);return {width:r.width,height:r.height,background:s.backgroundColor,border:s.border,outline:s.outline,shadow:s.boxShadow,transform:s.transform,radius:s.borderRadius};})()`);
  const staticBar=await decoration(`${firstSelector} .know-me-color`);
  const barPoint=await evaluate(`(()=>{const r=document.querySelector('${firstSelector} .know-me-color').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...barPoint});
  assert.deepEqual(await decoration(`${firstSelector} .know-me-color`),staticBar,'hover never changes left color bar geometry or decoration');
  const staticCard=await decoration(firstSelector);
  for (const selector of [`${firstSelector} input`,`${firstSelector} textarea`]) {
    await mouseClick('.know-me-stage');
    const before=await decoration(selector);
    await mouseClick(selector);
    assert.deepEqual(await decoration(selector),before,'mouse click leaves readonly field border/outline/shadow/background unchanged');
    assert.deepEqual(await decoration(firstSelector),staticCard,'mouse click never adds a card selection frame');
  }
  await visualDetails(); await screenshot('know-me-corrected-empty.png');
  await centeredDeleteIcon('know-me-delete-centered-desktop.png');
  for (const selector of [`${firstSelector} input`,`${firstSelector} textarea`,`${firstSelector} .know-me-color`]) {
    const point=await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+10};})()`);
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    assert.equal(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).cursor`),selector.endsWith('.know-me-color')?'pointer':'default');
  }
  await mouseClick(`${firstSelector} input`);
  await send('Input.insertText',{text:'must not edit'});
  assert.equal((await state())[0].title,'');
  assert.equal(await evaluate(`document.querySelector('${firstSelector} input').readOnly`),true);
  await doubleClick(`${firstSelector} input`);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${firstSelector} input')).cursor`),'text');
  await visualDetails();
  await send('Input.insertText',{text:'Customer detail'});
  await mouseClick(`${firstSelector} textarea`);
  assert.equal(await evaluate(`document.querySelector('${firstSelector} textarea').readOnly`),true);
  await doubleClick(`${firstSelector} textarea`);
  assert.equal(await evaluate(`document.activeElement===document.querySelector('${firstSelector} textarea')&&!document.activeElement.readOnly`),true);
  await send('Input.insertText',{text:'native content input'});
  await mouseClick('.know-me-stage');
  assert.equal((await state())[0].content,'native content input','two physical clicks then native typing edit blank content');
  await doubleClick(`${firstSelector} textarea`);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65});
  await send('Input.insertText',{text:'native replacement'});
  await mouseClick('.know-me-stage');
  assert.equal((await state())[0].content,'native replacement','two physical clicks edit existing content without manual focus/value assignment');
  await fill(`${firstSelector} textarea`,'one\ntwo\nthree\nfour');
  await evaluate(`window.editor=document.querySelector('${firstSelector} textarea');editor.setSelectionRange(5,5)`);
  await sleep(450); cards=await state();
  await visualDetails(); await screenshot('know-me-corrected-editing.png');
  assert.equal(cards[0].title,'Customer detail'); assert.equal(cards[0].content,'one\ntwo\nthree\nfour');
  assert.equal(await evaluate(`document.querySelector('${firstSelector} textarea')===editor&&document.activeElement===editor&&editor.selectionStart===5`),true);
  const beforeIME=await evaluate('saveCalls');
  await evaluate(`editor.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));editor.value='输入中的内容';editor.setSelectionRange(3,3);editor.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));`);
  await send('Emulation.setDeviceMetricsOverride',{width:218,height:420,deviceScaleFactor:1,mobile:false});
  await stableScrollFrames('resize during a draft');
  assert.equal(await evaluate(`module.isComposing()&&module.hasDraft()&&document.activeElement===editor&&editor.value==='输入中的内容'&&editor.selectionStart===3`),true,'resize preserves the composing textarea and caret');
  await send('Emulation.setDeviceMetricsOverride',{width:1050,height:780,deviceScaleFactor:1,mobile:false});
  await sleep(450);
  assert.equal(await evaluate('saveCalls'),beforeIME);
  assert.equal(await evaluate("module.isComposing()&&module.hasDraft()&&!module.flush()&&!switchFixtureCustomer('b')"),true);
  await click('[data-know-me-action="arrange"]');
  assert.equal(await evaluate('saveCalls'),beforeIME,'auto arrange cannot commit or discard an IME draft');
  await evaluate(`editor.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'输入中的内容'}))`);
  await sleep(450); assert.equal((await state())[0].content,'输入中的内容');
  await evaluate('rejectSave=true');
  await fill(`${firstSelector} textarea`,'unsaved draft');
  await sleep(450);
  assert.equal(await evaluate(`module.isDirty()&&!module.refresh()&&!module.destroy()&&editor.value==='unsaved draft'&&!document.querySelector('.know-me-error').hidden`),true);
  await evaluate('rejectSave=false'); await click('[data-know-me-action="retry"]');
  assert.equal((await state())[0].content,'unsaved draft');
  await evaluate('throwSave=true'); await fill(`${firstSelector} textarea`,'throwing save draft'); await sleep(450);
  assert.equal(await evaluate('module.hasDraft()&&editor.value==="throwing save draft"&&failures.at(-1)==="fixture storage failure"'),true);
  await evaluate('throwSave=false;module.flush()');
  await evaluate('editor.focus();editor.setSelectionRange(4,4);setFixtureLocale("en")');
  assert.equal(await evaluate('document.activeElement===editor&&editor.selectionStart===4'),true);
  assert.deepEqual(await evaluate(`(()=>{const button=document.querySelector('.know-me-add');return [button.textContent,button.getAttribute('aria-label'),button.title];})()`),['','Add information card','Add information card']);
  assert.equal(await evaluate('editor.getAttribute("aria-label")'),'Information card content');
  const editingGeometry=await state();
  await drag(`${firstSelector} textarea`,24,20);
  assert.deepEqual(await state(),editingGeometry,'drag in the editing field selects text instead of moving the card');
  await mouseClick(`${firstSelector} [data-know-me-action="palette"]`);
  await poll(()=>evaluate('document.querySelector(".know-me-palette-dialog").open'));
  assert.equal(await evaluate('document.querySelectorAll("[data-know-me-color]").length'),39);
  assert.deepEqual(await evaluate(`(()=>{const d=document.querySelector('.know-me-palette-dialog'),r=d.getBoundingClientRect(),dot=document.querySelector('${firstSelector} .know-me-color').getBoundingClientRect(),sw=d.querySelector('[data-know-me-color]').getBoundingClientRect(),g=getComputedStyle(d.querySelector('.know-me-palette'));
    return {modal:d.matches(':modal'),text:d.innerText.trim(),controls:d.querySelectorAll('button:not([data-know-me-color]),input,header,strong').length,beside:r.left>=dot.right&&r.left-dot.right<=8&&r.top<=dot.top&&r.bottom>=dot.bottom,swatch:[sw.width,sw.height],gap:g.columnGap,width:Math.round(r.width),labelled:!!d.getAttribute('aria-label')&&[...d.querySelectorAll('[data-know-me-color]')].every(b=>b.getAttribute('aria-label'))};})()`),
    {modal:false,text:'',controls:0,beside:true,swatch:[22,22],gap:'4px',width:352,labelled:true},'single click shows a compact, text-free swatch popover beside the dot');
  assert.equal(await evaluate('document.activeElement.dataset.knowMeColor'),(await state())[0].color,'focus starts on the current colour');
  const arrow=async(k,vk)=>{await send('Input.dispatchKeyEvent',{type:'keyDown',key:k,code:k,windowsVirtualKeyCode:vk});await send('Input.dispatchKeyEvent',{type:'keyUp',key:k,code:k,windowsVirtualKeyCode:vk});};
  const startIndex=await evaluate('[...document.querySelector(".know-me-palette").children].indexOf(document.activeElement)');
  await arrow('ArrowRight',39); await arrow('ArrowDown',40);
  assert.equal(await evaluate('[...document.querySelector(".know-me-palette").children].indexOf(document.activeElement)'),Math.min(38,startIndex+1+13),'arrow keys move between swatches');
  await arrow('Escape',27);
  assert.equal(await evaluate('document.querySelector(".know-me-palette-dialog").open'),false,'Escape closes the swatch popover');
  assert.equal(await evaluate(`document.activeElement===document.querySelector('${firstSelector} .know-me-color')`),true,'Escape returns focus to the dot');
  await mouseClick(`${firstSelector} [data-know-me-action="palette"]`);
  await poll(()=>evaluate('document.querySelector(".know-me-palette-dialog").open'));
  const outside=await evaluate(`(()=>{const r=document.querySelector('.know-me-scroll').getBoundingClientRect();return{x:r.right-20,y:r.bottom-60};})()`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...outside,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...outside,button:'left',clickCount:1});
  assert.equal(await evaluate('document.querySelector(".know-me-palette-dialog").open'),false,'clicking outside closes the swatch popover');
  assert.equal((await state())[0].color!=='#F4364C',true,'closing without a pick keeps the colour');
  await mouseClick(`${firstSelector} [data-know-me-action="palette"]`);
  await poll(()=>evaluate('document.querySelector(".know-me-palette-dialog").open'));
  await click('[data-know-me-color="#F4364C"]');
  assert.equal((await state())[0].color,'#F4364C');
  assert.deepEqual(await evaluate(`(()=>{const el=document.querySelector('${firstSelector} .know-me-color'),s=getComputedStyle(el),r=el.getBoundingClientRect();return[s.backgroundColor,s.backgroundImage,r.width,r.height,s.borderRadius,s.cursor];})()`),['rgb(244, 54, 76)','none',8,8,'50%','pointer'],'picked colour fills the solid round colour dot');
  assert.equal(await evaluate('document.querySelector(".know-me-palette-dialog").open'),false);
  const pickSlowly=async(color,reject)=>{
    await evaluate(`window.delaySave=400;window.rejectSave=${reject};`);
    await mouseClick(`${firstSelector} [data-know-me-action="palette"]`);
    await poll(()=>evaluate('document.querySelector(".know-me-palette-dialog").open'));
    return evaluate(`(()=>{const calls=saveCalls,swatch=document.querySelector('[data-know-me-color="${color}"]'),t0=performance.now();swatch.click();
      return{open:document.querySelector('.know-me-palette-dialog').open,dot:getComputedStyle(document.querySelector('${firstSelector} .know-me-color')).backgroundColor,ms:performance.now()-t0,saving:saveCalls===calls+1};})()`);
  };
  const slow=await pickSlowly('#0078D4',false);
  assert.deepEqual({open:slow.open,dot:slow.dot,saving:slow.saving},{open:false,dot:'rgb(0, 120, 212)',saving:true},'picking a colour closes the popover and recolours before a slow save finishes');
  assert.ok(slow.ms<50,`swatch click handled in ${slow.ms}ms`);
  await poll(async()=>(await state())[0].color==='#0078D4');
  const failed=await pickSlowly('#8DE971',true);
  assert.deepEqual({open:failed.open,dot:failed.dot},{open:false,dot:'rgb(141, 233, 113)'},'a failing save still closes and recolours immediately');
  await poll(()=>evaluate(`getComputedStyle(document.querySelector('${firstSelector} .know-me-color')).backgroundColor==='rgb(0, 120, 212)'`));
  assert.equal((await state())[0].color,'#0078D4','a failed colour save rolls the dot back');
  assert.ok(await evaluate('failures.length>0'),'a failed colour save is reported');
  await evaluate('window.delaySave=0;window.rejectSave=false;');
  await click('[data-know-me-action="add"]'); await click('[data-know-me-action="add"]');
  cards=await state(); const second=cards[1].id,third=cards[2].id;
  const secondSelector=`[data-know-me-id="${second}"]`,thirdSelector=`[data-know-me-id="${third}"]`;
  assert.equal(cards[1].x,240); assert.equal(cards[1].y,0); assert.equal(cards[2].x,480); assert.equal(cards[2].y,0,'new cards follow on the right');
  assert.equal(await evaluate(`document.querySelector('${secondSelector}').getBoundingClientRect().left-document.querySelector('${firstSelector}').getBoundingClientRect().right`),12,'automatic default horizontal spacing is visibly twelve pixels');
  const beforeNarrow=await state(), beforeNarrowSaves=await evaluate('saveCalls');
  await send('Emulation.setDeviceMetricsOverride',{width:270,height:460,deviceScaleFactor:1,mobile:false}); await sleep(500);
  await noOverlap();
  assert.deepEqual(await state(),beforeNarrow); assert.equal(await evaluate('saveCalls'),beforeNarrowSaves);
  assert.equal(await evaluate(`(()=>{const add=document.querySelector('.know-me-add').getBoundingClientRect(),third=document.querySelector('${thirdSelector}').getBoundingClientRect();return add.top>third.top&&add.right<=document.querySelector('.know-me-stage').getBoundingClientRect().right;})()`),true,'add square wraps below the last card on a narrow screen');
  await send('Emulation.setDeviceMetricsOverride',{width:1050,height:780,deviceScaleFactor:1,mobile:false}); await sleep(500);
  assert.deepEqual(await state(),beforeNarrow); assert.equal(await evaluate('saveCalls'),beforeNarrowSaves); await noOverlap();
  assert.equal(await evaluate(`parseFloat(document.querySelector('${thirdSelector}').style.left)`),480,'wide screen restores saved placement');
  await drag(`${secondSelector} input`,264-cards[1].x,-cards[1].y);
  cards=await state(); assert.equal(cards[1].x,264); assert.equal(cards[1].y,0);
  assert.equal(await evaluate(`(()=>{const r=document.querySelector('${secondSelector}').getBoundingClientRect(),s=document.querySelector('.know-me-stage').getBoundingClientRect();return (r.left-s.left)%12===0&&(r.top-s.top)%12===0;})()`),true,'manual dragging still snaps to the visible grid origin');
  await drag(`${thirdSelector} input`,-cards[2].x,192-cards[2].y);
  cards=await state(); assert.equal(cards[2].x,0); assert.equal(cards[2].y,192); await noOverlap();
  await drag(`${firstSelector} [data-know-me-action="resize"]`,80,64);
  cards=await state(); assert.equal(cards[0].width,312); assert.equal(cards[0].height,204); await noOverlap();
  assert.equal(await evaluate(`document.querySelector('${firstSelector} textarea').getBoundingClientRect().height`),170,'manual height expands the directly editable area');
  assert.equal(await evaluate(`(()=>{const card=document.querySelector('${firstSelector}'),r=card.getBoundingClientRect(),c=card.querySelector('textarea').getBoundingClientRect();return r.bottom-parseFloat(getComputedStyle(card).borderBottomWidth)-c.bottom;})()`),0,'content fills the card down to its border without a white strip');
  const handleOpacity=()=>evaluate(`getComputedStyle(document.querySelector('${firstSelector} [data-know-me-action="resize"]'),'::after').opacity`);
  const titlePoint=await evaluate(`(()=>{const r=document.querySelector('${firstSelector} input').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...titlePoint});
  assert.equal(await handleOpacity(),'0','resize affordance is hidden away from the corner');
  const cornerPoint=await evaluate(`(()=>{const r=document.querySelector('${firstSelector} [data-know-me-action="resize"]').getBoundingClientRect();return{x:r.right-3,y:r.bottom-3};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...cornerPoint});
  assert.equal(await handleOpacity(),'1','resize affordance appears at the bottom-right corner');
  await screenshot('know-me-resize-corner-hover.png');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...titlePoint});
  const beforeCancel=await state();
  const cancelPoint=await evaluate(`(()=>{const el=document.querySelector('${firstSelector} [data-know-me-action="resize"]'),r=el.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...cancelPoint});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...cancelPoint,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:cancelPoint.x+16,y:cancelPoint.y+16,buttons:1});
  await evaluate(`(()=>{const el=document.querySelector('${firstSelector} [data-know-me-action="resize"]');el.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:1}));})()`);
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:cancelPoint.x+16,y:cancelPoint.y+16,button:'left',clickCount:1});
  assert.deepEqual(await state(),beforeCancel); assert.equal(await evaluate('module.hasDraft()'),false);
  await evaluate(`document.querySelector('${secondSelector} input').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowRight',shiftKey:true}))`);
  assert.equal((await state())[1].x,312); await noOverlap(); await visualDetails(); await screenshot('know-me-corrected-desktop.png');
  await fill(`${firstSelector} textarea`,Array.from({length:50},(_,i)=>`long content line ${i}`).join('\n'));
  await sleep(450); cards=await state(); assert(cards[0].height>=1040); await noOverlap();
  assert.equal(await evaluate(`(()=>{const el=document.querySelector('${firstSelector} textarea'),r=el.getBoundingClientRect(),card=el.closest('article').getBoundingClientRect();return el.scrollHeight<=el.clientHeight&&r.bottom<=card.bottom;})()`),true);
  const tallHeight=cards[0].height;
  await evaluate(`document.querySelector('${firstSelector} [data-know-me-action="resize"]').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowUp',shiftKey:true}))`);
  assert((await state())[0].height>=tallHeight); await noOverlap();
  await fill(`${firstSelector} textarea`,'short'); await sleep(450);
  assert.equal((await state())[0].height,tallHeight,'shortening content does not erase user height');
  await evaluate("confirmResult=false;deferConfirmation=true"); await click(`${thirdSelector} [data-know-me-action="delete"]`); await sleep(80);
  assert.equal(await evaluate("module.hasDraft()&&!module.flush()&&!switchFixtureCustomer('b')"),true);
  await evaluate("resolveConfirmation(false);deferConfirmation=false"); await sleep(80);
  assert.equal((await state()).length,3);
  await evaluate("confirmResult=true;rejectSave=true"); await click(`${thirdSelector} [data-know-me-action="delete"]`); await sleep(80);
  assert.equal((await state()).length,3,'failed deletion never mutates persistent cards');
  assert.equal(await evaluate(`document.querySelector('${thirdSelector}')!==null&&!document.querySelector('.know-me-error').hidden`),true);
  await evaluate("rejectSave=false");
  await evaluate("confirmResult=true"); await click(`${thirdSelector} [data-know-me-action="delete"]`); await sleep(80);
  assert.equal((await state()).length,2); assert.equal(await evaluate('confirmCalls'),3); await noOverlap();
  assert.equal(await evaluate("switchFixtureCustomer('b')"),true);
  assert.equal(await evaluate('document.querySelectorAll(".know-me-card").length'),0);
  await click('[data-know-me-action="add"]'); await fill('.know-me-title','B only'); await sleep(450);
  assert.equal(await evaluate("switchFixtureCustomer('a')"),true);
  assert.equal((await state()).length,2); assert.equal((await state())[0].title,'Customer detail');
  const persisted=await state();
  const savesBeforeMobile=await evaluate('saveCalls');
  await send('Emulation.setDeviceMetricsOverride',{width:250,height:540,deviceScaleFactor:1,mobile:false}); await sleep(450);
  await noOverlap(); assert.deepEqual(await state(),persisted); assert.equal(await evaluate('saveCalls'),savesBeforeMobile);
  assert.equal(await evaluate(`[...document.querySelectorAll('.know-me-card')].every(el=>el.getBoundingClientRect().right<=document.querySelector('.know-me-stage').getBoundingClientRect().right)`),true);
  await send('Emulation.setDeviceMetricsOverride',{width:1050,height:780,deviceScaleFactor:1,mobile:false}); await sleep(450);
  assert.deepEqual(await state(),persisted); assert.equal(await evaluate('saveCalls'),savesBeforeMobile);
  const beforeBackground=await state(), savesBeforeBackground=await evaluate('saveCalls');
  await mouseClick('[data-know-me-action="background"]');
  assert.equal(await evaluate('document.querySelectorAll(".know-me-background-menu button").length'),4);
  assert.equal(await evaluate(`(()=>{const root=document.querySelector('.know-me').getBoundingClientRect(),button=document.querySelector('[data-know-me-action="background"]').getBoundingClientRect(),scroll=document.querySelector('.know-me-scroll').getBoundingClientRect();return Math.abs(root.right-button.right-18)<2&&root.bottom-button.bottom<=16&&Math.abs(root.bottom-scroll.bottom)<1&&button.bottom<scroll.bottom;})()`),true,'floating bottom-right control overlays the card scroller without taking a row');
  await screenshot('know-me-background-four-options.png');
  for (const [id,color,image] of [['white','rgb(255, 255, 255)','none'],['gray','rgb(238, 241, 245)','none'],['dots','rgb(247, 249, 252)','radial-gradient']]) {
    if (await evaluate('document.querySelector(".know-me-background-menu").hidden')) await mouseClick('[data-know-me-action="background"]');
    await mouseClick(`button[data-know-me-background="${id}"]`);
    assert.deepEqual(await evaluate(`(()=>{const s=getComputedStyle(document.querySelector('.know-me-stage'));return [fixtureBackground,s.backgroundColor,s.backgroundImage.includes(${JSON.stringify(image)})];})()`),[id,color,true]);
    assert.deepEqual(await state(),beforeBackground); assert.equal(await evaluate('saveCalls'),savesBeforeBackground);
  }
  await evaluate('rejectBackground=true');
  await mouseClick('[data-know-me-action="background"]'); await click('button[data-know-me-background="white"]');
  assert.equal(await evaluate('fixtureBackground'), 'dots');
  assert.equal(await evaluate("document.querySelector('.know-me-error').hidden"),false);
  assert.equal(await evaluate(`document.querySelector('button[data-know-me-background="dots"]').getAttribute('aria-pressed')`),'true');
  await evaluate('rejectBackground=false'); await click('[data-know-me-action="retry"]');
  assert.equal(await evaluate('fixtureBackground'),'white');
  await mouseClick('[data-know-me-action="background"]'); await click('button[data-know-me-background="matrix"]');
  await noOverlap(); assert.deepEqual(await state(),beforeBackground); assert.equal(await evaluate('saveCalls'),savesBeforeBackground);
  await mouseClick('[data-know-me-action="background"]'); await mouseClick('button[data-know-me-background="gray"]');
  const reloadToken=crypto.randomUUID();
  const {identifier}=await send('Page.addScriptToEvaluateOnNewDocument',{source:`window.fixtureReloadToken=${JSON.stringify(reloadToken)}`});
  await send('Page.reload'); await poll(()=>evaluate(`window.fixtureReady&&window.fixtureReloadToken===${JSON.stringify(reloadToken)}`));
  await send('Page.removeScriptToEvaluateOnNewDocument',{identifier});
  assert.deepEqual(await state(),persisted);
  assert.equal(await evaluate('fixtureBackground'),'gray','selected background survives an actual new page');
  await mouseClick('[data-know-me-action="background"]'); await mouseClick('button[data-know-me-background="matrix"]');
  await noOverlap();
  const scattered=[
    {id:'arrange-a',title:'A',content:'alpha',color:'#F4364C',x:500,y:450,width:228,height:120},
    {id:'arrange-b',title:'B',content:'beta',color:'#8DC8E8',x:700,y:50,width:228,height:120},
    {id:'arrange-c',title:'C',content:'gamma',color:'#8DC8E8',x:100,y:50,width:228,height:120}
  ];
  await evaluate(`fixtureState.customers[fixtureState.active]=${JSON.stringify(scattered)};fixtureHistory=[];module.refresh()`);
  const arrangeSaves=await evaluate('saveCalls');
  await mouseClick('[data-know-me-action="arrange"]');
  assert.deepEqual((await state()).map(({id,x,y})=>({id,x,y})),[{id:'arrange-a',x:480,y:0},{id:'arrange-b',x:240,y:0},{id:'arrange-c',x:0,y:0}]);
  assert.equal(await evaluate('saveCalls'),arrangeSaves+1);
  assert.equal(await evaluate('fixtureHistory.length'),1);
  assert.equal(await evaluate('lastMeta.historyGroup'),null);
  await mouseClick('[data-know-me-action="arrange"]'); assert.equal(await evaluate('saveCalls'),arrangeSaves+1,'already arranged is a no-op');
  await evaluate('undoFixture()'); assert.deepEqual(await state(),scattered,'one undo restores all old coordinates');
  await evaluate('rejectSave=true'); await mouseClick('[data-know-me-action="arrange"]');
  assert.deepEqual(await state(),scattered);
  assert.equal(await evaluate('module.hasDraft()'),false,'failed arrangement rolls back its proposed positions');
  assert.equal(await evaluate('document.querySelector(".know-me-error").hidden'),false);
  const arrangeSlowly=reject=>evaluate(`(async()=>{window.delaySave=400;rejectSave=${reject};const calls=saveCalls;document.querySelector('[data-know-me-action="arrange"]').click();
    await new Promise(resolve=>setTimeout(resolve,0));
    return{dom:[...document.querySelectorAll('.know-me-card')].map(e=>e.dataset.knowMeId+':'+e.style.left+','+e.style.top).join(' '),saving:saveCalls===calls+1,saved:fixtureState.customers[fixtureState.active][0].y};})()`);
  const arrangedDom='arrange-a:480px,0px arrange-b:240px,0px arrange-c:0px,0px', scatteredDom='arrange-a:500px,450px arrange-b:700px,50px arrange-c:100px,50px';
  assert.deepEqual(await arrangeSlowly(false),{dom:arrangedDom,saving:true,saved:450},'auto arrange paints before a slow save finishes');
  await poll(async()=>(await state())[0].y===0);
  await evaluate('undoFixture()'); assert.deepEqual(await state(),scattered);
  assert.deepEqual(await arrangeSlowly(true),{dom:arrangedDom,saving:true,saved:450},'a failing arrange save still paints immediately');
  await poll(()=>evaluate(`[...document.querySelectorAll('.know-me-card')].map(e=>e.dataset.knowMeId+':'+e.style.left+','+e.style.top).join(' ')===${JSON.stringify(scatteredDom)}`));
  assert.deepEqual(await state(),scattered,'a failed arrange save rolls the cards back');
  assert.equal(await evaluate('module.hasDraft()'),false);
  assert.equal(await evaluate('document.querySelector(".know-me-error").hidden'),false);
  await evaluate('rejectSave=false;window.delaySave=0');
  await send('Emulation.setDeviceMetricsOverride',{width:250,height:540,deviceScaleFactor:1,mobile:false}); await sleep(80);
  await mouseClick('[data-know-me-action="arrange"]');
  assert.deepEqual((await state()).map(({id,x,y})=>({id,x,y})),[{id:'arrange-a',x:0,y:264},{id:'arrange-b',x:0,y:132},{id:'arrange-c',x:0,y:0}],'narrow projection and arrange follow the saved visual order');
  assert.deepEqual((await state()).map(({x,y,...content})=>content),scattered.map(({x,y,...content})=>content));
  await noOverlap(); await screenshot('know-me-compact-auto-arrange.png');
  await send('Emulation.setDeviceMetricsOverride',{width:1050,height:780,deviceScaleFactor:1,mobile:false}); await sleep(120);
  const column=[
    {id:'gap-a',title:'A',content:'above',color:'#F4364C',x:0,y:0,width:224,height:120},
    {id:'gap-c',title:'C',content:'below',color:'#8DC8E8',x:0,y:132,width:224,height:120},
    {id:'gap-d',title:'D',content:'beside',color:'#8DC8E8',x:236,y:132,width:224,height:120},
    {id:'gap-b',title:'B',content:'moved',color:'#F4364C',x:600,y:0,width:224,height:120}
  ];
  const gapRight=`(()=>{const r=id=>document.querySelector('[data-know-me-id="'+id+'"]').getBoundingClientRect();return[r('gap-b').left-r('gap-a').right,r('gap-d').left-r('gap-c').right,r('gap-b').right-r('gap-d').right];})()`;
  for (const target of [231,236,241]) {
    await evaluate(`fixtureState.customers[fixtureState.active]=${JSON.stringify(column)};fixtureHistory=[];module.refresh()`); await sleep(80);
    await drag('[data-know-me-id="gap-b"] input',target-600,0);
    const moved=await state();
    assert.deepEqual(moved.map(({id,x,y,width})=>[id,x,y,width]),[['gap-a',0,0,224],['gap-c',0,132,224],['gap-d',236,132,224],['gap-b',236,0,224]],`a drop at x ${target} snaps beside the off-lattice column without pushing it down`);
    assert.deepEqual(await evaluate(gapRight),[12,12,0],'horizontal gaps stay exactly twelve pixels above and below');
    await noOverlap();
  }
  await evaluate(`fixtureState.customers[fixtureState.active]=${JSON.stringify(column.map(card=>card.id==='gap-b'?{...card,x:236,width:252}:card))};fixtureHistory=[];module.refresh()`); await sleep(80);
  await drag('[data-know-me-id="gap-b"] [data-know-me-action="resize"]',-25,0);
  assert.equal((await state()).find(card=>card.id==='gap-b').width,224,'resizing near the card below matches its width');
  assert.deepEqual(await evaluate(gapRight),[12,12,0],'resized card lines up with the same-width card below');
  await noOverlap(); await screenshot('know-me-12px-gap.png');
  await evaluate(`fixtureState.customers[fixtureState.active]=${JSON.stringify(persisted)};module.refresh()`);
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  await sleep(80); await noOverlap();
  assert.equal(await evaluate("document.querySelectorAll('.know-me-card').length"),2);
  assert.equal(await evaluate("switchFixtureCustomer('b')"),true);
  const mobileArrangePoint=await evaluate(`(()=>{const button=document.querySelector('[data-know-me-action="arrange"]'),r=button.getBoundingClientRect(),background=document.querySelector('[data-know-me-action="background"]').getBoundingClientRect(),scroll=document.querySelector('.know-me-scroll').getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height/2;if(r.right>background.left||r.bottom>=scroll.bottom||!button.contains(document.elementFromPoint(x,y)))throw new Error('Arrange control must float over the canvas and remain clickable');return{x,y};})()`);
  const mobileNoOpSaves=await evaluate('saveCalls');
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[mobileArrangePoint]});
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.equal(await evaluate('saveCalls'),mobileNoOpSaves,'mobile arrange activation on a compact card is a no-op');
  const backgroundPoint=await evaluate(`(()=>{const r=document.querySelector('[data-know-me-action="background"]').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[backgroundPoint]});
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await poll(()=>evaluate('!document.querySelector(".know-me-background-menu").hidden'));
  assert.equal(await evaluate(`(()=>{const root=document.querySelector('.know-me').getBoundingClientRect(),button=document.querySelector('[data-know-me-action="background"]').getBoundingClientRect();return root.bottom-button.bottom<=16&&root.right-button.right<=16;})()`),true,'mobile background button stays at the bottom-right');
  await screenshot('know-me-background-mobile.png');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  assert.equal(await evaluate('document.querySelector(".know-me-background-menu").hidden'),true);
  await centeredDeleteIcon('know-me-delete-centered-mobile.png');
  await mouseClick('.know-me-title');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'F2',code:'F2',windowsVirtualKeyCode:113});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'F2',code:'F2',windowsVirtualKeyCode:113});
  assert.equal(await evaluate('document.querySelector(".know-me-title").readOnly'),false,'keyboard equivalent enters edit mode');
  const keyboardGeometry=await state();
  await drag('.know-me-title',24,8);
  assert.deepEqual(await state(),keyboardGeometry,'editing title drag does not move the card');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  assert.equal(await evaluate('document.querySelector(".know-me-title").readOnly'),true);
  const contentPoint=await evaluate(`(()=>{const r=document.querySelector('.know-me-content').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+12};})()`);
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[contentPoint]});
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await poll(()=>evaluate('!document.querySelector(".know-me-content").readOnly'));
  const colorPoint=await evaluate(`(()=>{const r=document.querySelector('.know-me-color').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[colorPoint]});
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await poll(()=>evaluate('document.querySelector(".know-me-palette-dialog").open'));
  assert.equal(await evaluate('document.querySelectorAll("[data-know-me-color]").length'),39);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  assert.equal(await evaluate('document.querySelector(".know-me-palette-dialog").open'),false);
  const addPoint=await evaluate(`(()=>{const r=document.querySelector('.know-me-add').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[addPoint]});
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await poll(()=>evaluate("document.querySelectorAll('.know-me-card').length===2"));
  assert.equal(await evaluate(`(()=>{const boxes=[...document.querySelectorAll('.know-me-card')].map(el=>el.getBoundingClientRect());return boxes[1].top-boxes[0].bottom;})()`),12,'automatic default vertical spacing is visibly twelve pixels');
  const touchPoint=await evaluate(`(()=>{const el=document.querySelector('.know-me-title'),r=el.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[touchPoint]});
  await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:touchPoint.x+48,y:touchPoint.y+80}]});
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  cards=await state(); assert.equal(cards[0].x,48); assert.equal(cards[0].y,84); await noOverlap(); await visualDetails(); await screenshot('know-me-corrected-mobile.png');
  await fill('.know-me-content','\n'.repeat(10000)); await sleep(450);
  cards=await state(); assert(cards[0].height>=200040&&cards[0].height<=200080,'all 10000 newlines fit the valid maximum height');
  assert.equal(await evaluate('!module.isDirty()&&document.querySelector("textarea").scrollHeight<=document.querySelector("textarea").clientHeight'),true);
  assert.equal(await evaluate('module.destroy()&&!document.querySelector(".know-me")'),true);
  await checkReadOnly();
  assert.deepEqual(browserErrors,[]);
  console.log('Know Me browser checks passed: mixed-card gaps, single undo, quota and scrollbar stability in the real app; native editing, IME, backgrounds, grid layout and customer isolation.');
} finally {
  for(const waiter of pending.values())waiter.reject(new Error('Browser fixture finished'));
  socket?.close();
  child.kill();
  await new Promise(resolve=>{if(child.exitCode!==null)resolve();else{child.once('exit',resolve);setTimeout(resolve,3000);}});
  await new Promise(resolve=>server.close(resolve));
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
