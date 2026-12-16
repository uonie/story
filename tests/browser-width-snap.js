import {spawn} from 'node:child_process';
import {access,mkdir,readFile,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {validateWorkspace} from '../src/customers.js';

const url=process.env.UDON_URL||'http://127.0.0.1:5173';
const candidates=[process.env.EDGE_PATH,'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe','C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
let executable;
for(const path of candidates){try{await access(path);executable=path;break;}catch(error){if(error.code!=='ENOENT')throw error;}}
if(!executable)throw new Error('Microsoft Edge not found; set EDGE_PATH.');
assert.equal((await fetch(url)).status,200,'the existing source server must be available');
const profile=resolve(tmpdir(),`udon-width-snap-${process.pid}-${Date.now()}`);
await mkdir(profile);
const child=spawn(executable,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
let socket,sequence=0;
const pending=new Map(),errors=[],sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function poll(fn) {
  const deadline=Date.now()+15000;
  while(Date.now()<deadline){if(await fn())return;await sleep(50);}
  throw new Error('Width-snap browser condition timed out.');
}
function send(method,params={}) {
  return new Promise((resolve,reject)=>{
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(new Error(`CDP timeout: ${method}`));},15000);
    pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression) {
  const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
  if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
  return result.result.value;
}
function workspace(zoom) {
  const node=(id,type,width,order)=>({id,type,width,order,title:id,subtitle:'Synthetic width test',detail:'',owner:'',status:'进行中',x:0,y:0,collapsed:false});
  const graph={version:1,nodes:[
    node('parent-a','customer',224,0),
    node('target','business',224,0),
    node('sibling','service',300,1),
    node('descendant','issue',224,0),
    node('parent-b','organization',224,1),
    node('foreign','solution',400,0),
    node('root-peer','person',224,2)
  ],edges:[
    {id:'target-edge',source:'parent-a',target:'target',type:'contains',order:0},
    {id:'sibling-edge',source:'parent-a',target:'sibling',type:'contains',order:1},
    {id:'descendant-edge',source:'target',target:'descendant',type:'contains',order:0},
    {id:'foreign-edge',source:'parent-b',target:'foreign',type:'contains',order:0},
    {id:'cross',source:'target',target:'root-peer',type:'supports',order:0}
  ]};
  return validateWorkspace({version:2,view:'customer',activeCustomerId:'snap-fixture',customers:[
    {id:'snap-fixture',name:'Synthetic pointer fixture',graph,viewport:{x:30,y:30,zoom},viewInitialized:true}
  ]});
}
async function load(zoom,id) {
  const token=crypto.randomUUID(),fixture=workspace(zoom);
  const {identifier}=await send('Page.addScriptToEvaluateOnNewDocument',{source:`localStorage.clear();localStorage.setItem('udon.workspace.v1',${JSON.stringify(JSON.stringify(fixture))});window.snapToken=${JSON.stringify(token)};`});
  try {
    await send('Page.navigate',{url});
    await poll(()=>evaluate(`window.snapToken===${JSON.stringify(token)}&&document.querySelectorAll('#nodes .node').length===7`));
  } finally {await send('Page.removeScriptToEvaluateOnNewDocument',{identifier});}
  await evaluate(`(()=>{
    const handle=document.querySelector('[data-resize="${id}"]').getBoundingClientRect();
    const scale=new DOMMatrix(document.querySelector('#world').style.transform).a;
    document.querySelector('#viewport').dispatchEvent(new WheelEvent('wheel',{cancelable:true,
      deltaY:-Math.log(${zoom}/scale)/.0015,clientX:handle.left+handle.width/2,clientY:handle.top+handle.height/2}));
  })()`);
  assert(Math.abs(await evaluate("new DOMMatrix(document.querySelector('#world').style.transform).a")-zoom)<.000001);
  await sleep(250);
  await evaluate("window.snapWrites=0;window.snapOriginalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='udon.workspace.v1')window.snapWrites++;return window.snapOriginalSetItem.call(this,key,value)}");
}
const graph=()=>evaluate("JSON.parse(localStorage.getItem('udon.workspace.v1')).customers[0].graph");
const boxes=()=>evaluate("Object.fromEntries([...document.querySelectorAll('#nodes .node')].map(el=>{const r=el.getBoundingClientRect();return[el.dataset.id,{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width}]}))");
async function noOverlap() {
  const current=await boxes(),values=Object.entries(current);
  for(let i=0;i<values.length;i++)for(let j=i+1;j<values.length;j++){
    const [aId,a]=values[i],[bId,b]=values[j];
    assert(!(a.left<b.right-.1&&a.right>b.left+.1&&a.top<b.bottom-.1&&a.bottom>b.top+.1),`resizing must not overlap ${aId} / ${bId}`);
  }
  return current;
}
async function drag(zoom,steps,id='target') {
  await load(zoom,id);
  const before=await graph(),beforeBoxes=await noOverlap(),original=before.nodes.find(node=>node.id===id).width;
  const dashedHidden=()=>evaluate("getComputedStyle(document.querySelector('#edges .edge.cross')).display==='none'");
  const start=await evaluate(`(()=>{const handle=document.querySelector('#nodes .node[data-id="${id}"] [data-resize]'),r=handle.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()`);
  assert(await evaluate(`document.elementFromPoint(${start.x},${start.y})?.closest('[data-resize]')?.dataset.resize===${JSON.stringify(id)}`),'the real pointer starts on the visible resize handle');
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',...start});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',...start,button:'left',clickCount:1});
  let end;
  for(const [rawWidth,expected] of steps) {
    end={x:start.x+(rawWidth-original)*zoom,y:start.y};
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...end,button:'left',buttons:1});
    await poll(()=>evaluate(`parseFloat(document.querySelector('#nodes .node[data-id="${id}"]').style.width)===${expected}`));
    await sleep(90);
    assert.deepEqual(await graph(),before,'drag previews must not write any graph fields to storage');
    assert.equal(await evaluate('window.snapWrites'),0,'pointermove must not persist workspace');
    assert.equal(await dashedHidden(),true,'dashed paths may not show stale geometry during resize');
    const current=await noOverlap();
    assert(Math.abs(current[id].left-beforeBoxes[id].left)<.1,'the resized node keeps its left anchor');
    for(const other of before.nodes.filter(node=>node.id!==id)) {
      assert(Math.abs(current[other.id].width-beforeBoxes[other.id].width)<.1,`${other.id} width must not change`);
      if(['parent-b','foreign','root-peer'].includes(other.id))assert(Math.abs(current[other.id].left-beforeBoxes[other.id].left)<.1,`${other.id} unrelated branch x must not change`);
    }
  }
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',...end,button:'left',clickCount:1});
  await poll(async()=>!await dashedHidden());
  const changed=steps.at(-1)[1]!==original;
  if(changed)await poll(()=>evaluate('window.snapWrites===1'));
  else {
    await sleep(250);
    assert.equal(await evaluate('window.snapWrites'),0,'returning to the original width does not persist');
    assert.deepEqual(await graph(),before);
  }
  const saved=await graph();
  assert.equal(saved.nodes.find(node=>node.id===id).width,steps.at(-1)[1],'pointerup persists the displayed width');
  assert.deepEqual(saved.edges,before.edges,'resizing does not change relationships');
  for(const node of saved.nodes) {
    const previous=before.nodes.find(original=>original.id===node.id);
    const withoutPositions=({x,y,...fields})=>fields;
    assert.deepEqual(withoutPositions(node),withoutPositions({...previous,...(node.id===id?{width:steps.at(-1)[1]}:{})}),'only the selected width can change; layout coordinates may update');
    if(['parent-b','foreign','root-peer'].includes(node.id)&&node.id!==id)assert.equal(node.x,previous.x,'unrelated saved branch x stays unchanged');
  }
  await noOverlap();
  console.log(`PASS real pointer zoom=${zoom} ${id}: ${steps.map(([raw,actual])=>`${raw.toFixed(3)}→${actual}`).join(', ')}; zero preview writes, ${Number(changed)} on release, anchors and non-overlap preserved`);
}
try {
  child.on('error',error=>errors.push(error.message));
  let port;
  await poll(async()=>{try{port=Number((await readFile(resolve(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);return port>0;}catch(error){if(!['ENOENT','EBUSY'].includes(error.code))throw error;return false;}});
  const pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket=new WebSocket(pages.find(page=>page.type==='page').webSocketDebuggerUrl);
  await new Promise(resolve=>socket.addEventListener('open',resolve,{once:true}));
  socket.addEventListener('message',event=>{
    const message=JSON.parse(event.data);
    if(message.id){const entry=pending.get(message.id);if(!entry)return;pending.delete(message.id);message.error?entry.reject(new Error(message.error.message)):entry.resolve(message.result);}
    if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);
  });
  await send('Runtime.enable');await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:2600,height:1600,deviceScaleFactor:1,mobile:false});
  await drag(1,[[306,300],[307,300],[308,308],[309,309],[306,300]]);
  await drag(.5,[[312,300],[314,300],[316,316],[312,300]]);
  await drag(1.8,[[300+6/1.8,300],[300+8/1.8,304],[300+6/1.8,300]]);
  await drag(1,[[399,399]]);
  await drag(1,[[306,306]],'root-peer');
  await drag(1,[[280,280],[224,224]]);
  assert.deepEqual(errors,[],'source runtime must not throw');
  console.log('PASS sibling width snapping on the real source app with seven-screen-pixel attraction. The validated UI maximum is zoom1.8; zoom2 is covered by width-snap.test.js.');
} finally {
  if(socket?.readyState===1){try{await send('Browser.close');}catch(error){if(child.exitCode===null)child.kill();}socket.close();}
  else if(child.exitCode===null)child.kill();
  for(const entry of pending.values())entry.reject(new Error('Browser closed.'));
  await sleep(500);
  await rm(profile,{recursive:true,force:true,maxRetries:20,retryDelay:200});
}
