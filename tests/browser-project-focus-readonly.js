import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdir, readFile, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

// Owner and read-only Track boards render the same shared data side by side.
const fixture = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/src/project-focus.css"><style>html,body{margin:0}.host{position:absolute;top:0;width:900px;height:760px;overflow:hidden}#owner{left:0}#reader{left:960px}</style></head><body><div class="host" id="owner"></div><div class="host" id="reader"></div><script type="module">
import {createProjectFocus,focusTrackCounts} from '/src/project-focus.js';
const columns=[{id:'todo',name:'To Do',order:0,color:'#22C55E'},{id:'doing',name:'Doing',order:1,color:'#3B82F6'},{id:'done',name:'Done',order:2,color:'#94A3B8'}];
const comment=(id,text,createdAt)=>({id,text,createdAt,updatedAt:createdAt});
const tracks={
 t1:{id:'t1',title:'Alpha rollout',subtitle:'Phase 1',status:'进行中',primaryNodeId:'t1',boardColumns:columns,
  linkedNodes:[{id:'t1',title:'Alpha rollout',subtitle:'Phase 1',canSetPrimary:false},{id:'n2',title:'Neighbor',subtitle:'',canSetPrimary:true}],
  workPackages:[
   {id:'l1',name:'Sprint A',boardRole:'lane',parentId:null,order:0,date:'2030-01-01',endDate:'2030-12-01',detail:'Lane A detail',progress:'auto',tags:['lane-tag'],comments:[]},
   {id:'c1',name:'Design API',boardRole:'card',parentId:'l1',order:0,columnId:'todo',width:240,detail:'Line one\\nLine two of the full detail',tags:['alpha','beta'],comments:[comment('m1','Older update','2030-01-02T08:00:00.000Z'),comment('m2','Newest update','2030-01-05T08:00:00.000Z')]},
   {id:'c2',name:'Build service',boardRole:'card',parentId:'l1',order:1,columnId:'doing',date:'2030-01-03'},
   {id:'c3',name:'Ship',boardRole:'card',parentId:'l1',order:2,columnId:'done',endDate:'2030-01-09',width:300,comments:[]},
   {id:'l2',name:'Sprint B',boardRole:'lane',parentId:null,order:1,progress:'completed',boardCollapsed:false},
   {id:'c4',name:'Closed card',boardRole:'card',parentId:'l2',order:0,columnId:'done'}
  ]},
 t2:{id:'t2',title:'Beta track',subtitle:'',status:'未开始',boardColumns:columns,
  workPackages:[{id:'l9',name:'Sprint Z',boardRole:'lane',parentId:null,order:0},{id:'c9',name:'Second track card',boardRole:'card',parentId:'l9',order:0,columnId:'todo',detail:'Other track'}]}
};
window.original=structuredClone(tracks);
window.calls={owner:0,change:0,primary:0,transfer:0,story:[],errors:[]};
const common=readOnly=>({embedded:true,guardUnload:false,readOnly,
 listProjects:()=>Object.values(tracks).map(track=>({id:track.id,title:track.title,subtitle:track.subtitle,status:track.status,counts:focusTrackCounts(track),board:track})),
 getProject:id=>tracks[id]?structuredClone(tracks[id]):null,
 onOpenStoryNode:id=>calls.story.push(id),onError:error=>calls.errors.push(error?.message||String(error))});
window.owner=createProjectFocus({...common(false),host:document.querySelector('#owner'),onChange:()=>{calls.owner++;return false;}});
window.reader=createProjectFocus({...common(true),host:document.querySelector('#reader'),onChange:()=>{calls.change++;return true;},
 onSetPrimaryStoryNode:()=>{calls.primary++;return true;},onTransferTrackItem:()=>{calls.transfer++;return true;}});
window.tracks=tracks;window.createProjectFocus=createProjectFocus;
owner.open('t1');reader.open('t1');window.fixtureReady=true;
</script></body></html>`;
const root = resolve('.');
const server = createServer(async(req,res)=>{
  try {
    const path = new URL(req.url,'http://localhost').pathname;
    if (path === '/') { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(fixture); return; }
    const file = resolve(root,'.'+path);
    if (!path.startsWith('/src/') || !file.startsWith(root+sep+'src'+sep)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type',path.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8');
    res.end(await readFile(file));
  } catch (error) { res.writeHead(error.code==='ENOENT'?404:500); res.end(error.message); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
const candidates = [process.env.EDGE_PATH,'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe','C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
let executable;
for (const path of candidates) { try { await access(path); executable=path; break; } catch (error) { if (error.code!=='ENOENT') throw error; } }
if (!executable) { server.close(); throw new Error('Microsoft Edge not found. Set EDGE_PATH.'); }
const profile = resolve(root,`.browser-profile-ro-focus-${process.pid}`);
await mkdir(profile,{recursive:true});
const child = spawn(executable,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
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
async function point(selector) {
  return evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest',inline:'nearest'});const r=el.getBoundingClientRect();return{x:r.left+Math.min(r.width/2,40),y:r.top+Math.min(r.height/2,10)};})()`);
}
async function mouseClick(selector,count=1) {
  const at=await point(selector);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...at});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...at,button:'left',clickCount:count});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...at,button:'left',clickCount:count});
}
async function key(keyName,code,keyCode,modifiers=0) {
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:keyName,code,windowsVirtualKeyCode:keyCode,nativeVirtualKeyCode:keyCode,modifiers});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:keyName,code,windowsVirtualKeyCode:keyCode,nativeVirtualKeyCode:keyCode,modifiers});
}
const R = '#reader';
const dataUnchanged = async label => {
  assert.equal(await evaluate('JSON.stringify(tracks)===JSON.stringify(original)'),true,`${label}: shared data unchanged`);
  assert.deepEqual(await evaluate('[calls.change,calls.primary,calls.transfer,calls.owner]'),[0,0,0,0],`${label}: no persisting callbacks`);
  assert.deepEqual(await evaluate('[reader.hasDraft(),reader.flush()]'),[false,true],`${label}: no drafts`);
};
const geometry = host => evaluate(`(()=>{const h=document.querySelector(${JSON.stringify(host)}).getBoundingClientRect();
  return [...document.querySelectorAll('${host} .project-focus-swimlane,${host} .project-focus-cell,${host} [data-focus-id],${host} .project-focus-column,${host} .project-focus-heading,${host} .project-focus-project-card')].map(el=>{const r=el.getBoundingClientRect();return [el.className.replace(/ ?project-focus-selected/,''),el.dataset.focusId||el.dataset.columnId||'',Math.round(r.left-h.left),Math.round(r.top-h.top),Math.round(r.width),Math.round(r.height)];});})()`);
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
  await send('Emulation.setDeviceMetricsOverride',{width:1900,height:800,deviceScaleFactor:1,mobile:false});
  await send('Page.navigate',{url}); await poll(()=>evaluate('window.fixtureReady'));
  assert.deepEqual(await evaluate('calls.errors'),[]);

  // (d) Same data renders the same content structure and geometry.
  const ownerBoxes=await geometry('#owner'), readerBoxes=await geometry(R);
  assert(ownerBoxes.length>10,'owner board rendered');
  assert.deepEqual(readerBoxes,ownerBoxes,'read-only content matches owner layout');

  // (a) Root marker and hidden edit affordances.
  assert.deepEqual(await evaluate(`(()=>{const root=document.querySelector('${R} .project-focus-overlay');return[root.classList.contains('is-readonly'),root.dataset.readonly];})()`),[true,'true']);
  assert.equal(await evaluate(`document.querySelector('#owner .project-focus-overlay').matches('.is-readonly,[data-readonly]')`),false);
  const editControls=`${R} [data-focus-action="add-lane"],${R} [data-focus-action="columns"],${R} [data-focus-action="detail"],${R} [data-focus-action="add-card"]`;
  assert.deepEqual(await evaluate(`(()=>{const list=[...document.querySelectorAll(${JSON.stringify(editControls)})];return[list.length>6,list.every(el=>el.hidden&&getComputedStyle(el).visibility==='hidden'&&getComputedStyle(el).pointerEvents==='none')];})()`),[true,true],'edit controls are hidden');
  assert.equal(await evaluate(`document.querySelectorAll('${R} [data-focus-action="detail"]').length`),await evaluate(`document.querySelectorAll('#owner [data-focus-action="detail"]').length`));
  assert.deepEqual(await evaluate(`[document.querySelectorAll('${R} .project-focus-resize,${R} [draggable="true"],${R} [contenteditable],${R} input,${R} textarea').length,document.querySelectorAll('#owner .project-focus-resize,#owner [draggable="true"]').length>0]`),[0,true],'no resize, drag or editable controls');

  // (b) Open a card to read full detail and comments without editors.
  await mouseClick(`${R} [data-focus-id="c1"] .project-focus-name`);
  await poll(()=>evaluate(`document.querySelector('${R} .project-focus-item-dialog').open`));
  const view=await evaluate(`(()=>{const d=document.querySelector('${R} .project-focus-item-dialog');return{text:d.textContent,detail:d.querySelector('.project-focus-detail-text').textContent,comments:[...d.querySelectorAll('.project-focus-comment p')].map(p=>p.textContent),editors:d.querySelectorAll('input,textarea,select,[contenteditable],[data-focus-action="add-comment"],[data-focus-action="edit-comment"],[data-focus-action="delete"],[data-focus-action="transfer-track-item"]').length,focused:document.activeElement.dataset.focusAction};})()`);
  assert.equal(view.detail,'Line one\nLine two of the full detail');
  assert.deepEqual(view.comments,['Newest update','Older update']);
  assert(view.text.includes('Design API')&&view.text.includes('alpha'),'title and tags shown');
  assert.equal(view.editors,0,'viewer has no editing controls');
  assert.equal(view.focused,'editor-close');
  await key('Escape','Escape',27);
  assert.equal(await evaluate(`document.querySelector('${R} .project-focus-item-dialog').open`),false,'Escape closes the viewer');
  assert.equal(await evaluate(`document.activeElement.dataset.focusId`),'c1','focus returns to the card');
  await key('Enter','Enter',13);
  await poll(()=>evaluate(`document.querySelector('${R} .project-focus-item-dialog').open`));
  await mouseClick(`${R} .project-focus-item-dialog [data-focus-action="editor-close"]`);
  assert.equal(await evaluate(`document.querySelector('${R} .project-focus-item-dialog').open`),false,'close button closes the viewer');
  // Items missing optional fields still open.
  await mouseClick(`${R} [data-focus-id="c2"] .project-focus-name`);
  assert.equal(await evaluate(`document.querySelector('${R} .project-focus-comments-empty')!==null`),true);
  await key('Escape','Escape',27);

  // Local collapse/expand and completed-state toggles.
  await mouseClick(`${R} [data-focus-action="collapse"][data-focus-target="l1"]`);
  assert.equal(await evaluate(`document.querySelector('${R} [data-lane-id="l1"]').classList.contains('project-focus-lane-collapsed')`),true,'lane collapses locally');
  await mouseClick(`${R} [data-focus-action="expand-all-lanes"]`);
  assert.equal(await evaluate(`document.querySelector('${R} [data-lane-id="l1"]').classList.contains('project-focus-lane-collapsed')`),false,'expand all works locally');
  await mouseClick(`${R} [data-focus-action="collapse-all-lanes"]`);
  assert.equal(await evaluate(`document.querySelector('${R} [data-lane-id="l1"]').classList.contains('project-focus-lane-collapsed')`),true,'collapse all works locally');
  await mouseClick(`${R} [data-focus-action="expand-all-lanes"]`);
  const l2Before=await evaluate(`document.querySelector('${R} [data-lane-id="l2"]').classList.contains('project-focus-lane-collapsed')`);
  await mouseClick(`${R} [data-focus-id="l2"] [data-focus-action="toggle-state"]`);
  assert.notEqual(await evaluate(`document.querySelector('${R} [data-lane-id="l2"]').classList.contains('project-focus-lane-collapsed')`),l2Before,'completed lane toggles');
  await dataUnchanged('view state');

  // Story references still navigate, but cannot change the primary node.
  await mouseClick(`${R} [data-focus-action="open-story-node"][data-story-node-id="n2"]`);
  assert.deepEqual(await evaluate('calls.story'),['n2']);
  assert.equal(await evaluate(`document.querySelectorAll('${R} [data-primary-candidate-id]').length`),0);

  // (c) Mutation gestures are inert.
  await evaluate(`document.querySelector('${R} [data-focus-id="c1"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`);
  assert.equal(await evaluate(`document.querySelectorAll('${R} input,${R} textarea').length`),0,'double click does not edit');
  await evaluate(`document.querySelector('${R} .project-focus-item-dialog').open&&document.querySelector('${R} .project-focus-item-dialog').close()`);
  await evaluate(`document.querySelector('${R} [data-focus-id="c1"]').focus()`);
  for (const [name,code,keyCode,modifiers] of [['Delete','Delete',46,0],['Backspace','Backspace',8,0],['ArrowRight','ArrowRight',39,1],['ArrowDown','ArrowDown',40,1],['ArrowRight','ArrowRight',39,0],['F2','F2',113,0],['z','KeyZ',90,2]]) await key(name,code,keyCode,modifiers);
  assert.equal(await evaluate(`document.querySelector('${R} [data-focus-id="c1"]').closest('[data-column-id]').dataset.columnId`),'todo','keyboard moves are ignored');
  assert.deepEqual(await evaluate(`(()=>{const card=document.querySelector('${R} [data-focus-id="c1"]'),target=document.querySelector('${R} [data-lane-id="l1"][data-column-id="doing"]');
    const data=new DataTransfer();const start=new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:data});card.dispatchEvent(start);
    const over=new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:data});target.dispatchEvent(over);
    const drop=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data});target.dispatchEvent(drop);
    const paste=new ClipboardEvent('paste',{bubbles:true,cancelable:true});card.dispatchEvent(paste);
    return[start.defaultPrevented,over.defaultPrevented,paste.defaultPrevented];})()`),[true,false,true],'drag and paste are refused');
  const from=await point(`${R} [data-focus-id="c1"]`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
  for (let i=1;i<=6;i++) await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:from.x+i*40,y:from.y,buttons:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:from.x+240,y:from.y,button:'left',clickCount:1});
  await key('Escape','Escape',27);
  assert.equal(await evaluate(`document.querySelector('${R} [data-focus-id="c1"]').closest('[data-column-id]').dataset.columnId`),'todo','pointer drag does not move');
  assert.equal(await evaluate(`document.querySelector('${R} [data-focus-id="c1"]').style.width`),'240px','width unchanged');
  await dataUnchanged('mutation gestures');

  // Track summary and switching remain available.
  await mouseClick(`${R} [data-focus-action="show-track-summary"]`);
  await poll(()=>evaluate(`reader.projectId===null&&!!document.querySelector('${R} [data-focus-action="switch-project"][data-project-id="t2"]')`));
  await mouseClick(`${R} .project-focus-summary-open[data-project-id="t2"]`);
  await poll(()=>evaluate(`reader.projectId==='t2'&&!!document.querySelector('${R} [data-focus-id="c9"]')`));
  await mouseClick(`${R} [data-focus-id="c9"] .project-focus-name`);
  assert.equal(await evaluate(`document.querySelector('${R} .project-focus-detail-text').textContent`),'Other track');
  await key('Escape','Escape',27);
  await dataUnchanged('track switching');
  // A read-only customer without Tracks gets an explanation, never Story actions or editor steps.
  assert.deepEqual(await evaluate(`(()=>{const host=document.createElement('div');host.className='host';host.style.left='1900px';document.body.append(host);
    const empty=createProjectFocus({embedded:true,guardUnload:false,readOnly:true,host,listProjects:()=>[],getProject:()=>null,onOpenStory:()=>calls.story.push('empty')});
    const states=[null,{summary:true}].map(options=>{empty.open(null,options||undefined);const view=host.querySelector('.project-view-empty');
      return{text:view?.textContent.trim(),buttons:view?.querySelectorAll('button,[data-open-story]').length,steps:!!view?.querySelector('.track-empty-steps'),totals:!!host.querySelector('[data-summary-total]')};});
    empty.destroy();host.remove();return states;})()`),Array(2).fill({text:'还没有事项这个工作区还没有事项。所有者添加后会显示在这里。',buttons:0,steps:false,totals:false}),'read-only empty Track view and ALL summary show no actions');
  assert.equal(await evaluate('reader.destroy()&&!document.querySelector("#reader .project-focus-overlay")'),true);
  assert.deepEqual(await evaluate('calls.errors'),[]);
  assert.deepEqual(browserErrors,[]);
  console.log('Project focus read-only browser checks passed: identical layout, hidden edit controls, read-only detail viewer, local folding, track switching and inert mutations.');
} finally {
  for(const waiter of pending.values())waiter.reject(new Error('Browser fixture finished'));
  socket?.close();
  child.kill();
  await new Promise(resolve=>{if(child.exitCode!==null)resolve();else{child.once('exit',resolve);setTimeout(resolve,3000);}});
  await new Promise(resolve=>server.close(resolve));
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
