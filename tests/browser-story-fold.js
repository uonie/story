import assert from 'node:assert/strict';
import { compactLayout, visibleGraph } from '../src/model.js';

export function storyFoldGraph() {
  const node=(id,subtitle='')=>({id,title:`Synthetic ${id}`,subtitle,type:'business',status:'未开始',
    width:160,owner:'',detail:'',x:0,y:0,collapsed:false});
  return {version:1,nodes:[node('branch'),node('twig'),node('leaf-a','Line one\nLine two\nLine three'),
    node('leaf-b'),node('leaf-c'),node('peer'),node('root'),node('other')],
  edges:[['root','branch'],['root','peer'],['branch','twig'],['branch','leaf-c'],['twig','leaf-a'],['twig','leaf-b']]
    .map(([source,target],order)=>({id:`family-${order}`,source,target,type:'contains',order}))
    .concat({id:'cross',source:'root',target:'other',type:'supports'})};
}

export async function verifyStoryFoldAnchor({send,evaluate,hosted=false}) {
  const graph=storyFoldGraph(),folds=new Map(),sizes={};
  let maxDrift=0;
  const settle=()=>evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const snapshot=async()=>{
    await settle();
    return evaluate(`(()=>{
      const world=new DOMMatrix(document.querySelector('#world').style.transform),origin=document.querySelector('#viewport').getBoundingClientRect();
      return {zoom:world.a,camera:{x:world.e,y:world.f},cards:Object.fromEntries([...document.querySelectorAll('#nodes .node')].map(el=>{
        const r=el.getBoundingClientRect(),m=new DOMMatrix(el.style.transform),s=getComputedStyle(el);
        return [el.dataset.id,{x:r.x-origin.x,y:r.y-origin.y,layoutX:m.e,layoutY:m.f,width:parseFloat(s.width),height:parseFloat(s.height)}];
      }))};
    })()`);
  };
  const click=async(selector,modifiers=0)=>{
    const p=await evaluate(`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      if(!el.contains(document.elementFromPoint(x,y)))throw new Error('Fold test target is not reachable: '+${JSON.stringify(selector)});
      if(el.matches('[data-collapse]'))window.foldFocused=el;
      return {x,y};
    })()`);
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...p});
    for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,...p,button:'left',clickCount:1,modifiers});
  };
  const key=async value=>{
    for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:value,code:value==='+'?'Equal':'Minus',
      windowsVirtualKeyCode:value==='+'?187:189,modifiers:value==='+'?8:0});
  };
  const stable=(before,after,id,label)=>{
    const a=before.cards[id],b=after.cards[id];
    assert(a&&b,`${label}: anchor remains visible`);
    const dx=Math.abs(a.x-b.x),dy=Math.abs(a.y-b.y);
    maxDrift=Math.max(maxDrift,dx,dy);
    assert(dx<=1&&dy<=1,`${label}: ${id} drift (${dx}, ${dy}) CSS px at ${before.zoom*100}%`);
    assert.equal(after.zoom,before.zoom,`${label}: zoom is unchanged`);
  };
  const layout=state=>{
    for(const [id,card]of Object.entries(state.cards))sizes[id]={width:card.width,height:card.height};
    const projected={...graph,nodes:graph.nodes.map(node=>({...node,collapsed:folds.get(node.id)??false}))};
    const expected=visibleGraph({...projected,nodes:compactLayout(projected,sizes)});
    assert.deepEqual(Object.keys(state.cards).sort(),expected.nodes.map(node=>node.id).sort(),'actual descendants are added/removed');
    for(const node of expected.nodes){
      assert(Math.abs(state.cards[node.id].layoutX-node.x)<.05&&Math.abs(state.cards[node.id].layoutY-node.y)<.05,
        `${node.id} uses the measured Story layout`);
    }
    return expected;
  };
  const toggle=async(ids,collapsed,anchor,action)=>{
    const before=await snapshot();
    await evaluate(`window.foldRetainedCards=[...document.querySelectorAll('#nodes .node')];window.foldFocused=document.activeElement`);
    await action();ids.forEach(id=>folds.set(id,collapsed));
    const after=await snapshot(),expected=layout(after);
    stable(before,after,anchor,`${collapsed?'collapse':'expand'} ${ids.join(',')}`);
    assert(Object.entries(before.cards).some(([id,card])=>id!==anchor&&after.cards[id]&&
      Math.abs(card.layoutY-after.cards[id].layoutY)>1),'other cards actually reflow; this is not a frozen layout');
    assert.equal(await evaluate(`window.foldRetainedCards.filter(el=>document.querySelector('#nodes [data-id="'+el.dataset.id+'"]'))
      .every(el=>el===document.querySelector('#nodes [data-id="'+el.dataset.id+'"]'))`),true,'retained cards are not replaced');
    const edgeIds=await evaluate(`[...document.querySelectorAll('#edges .edge')].map(el=>[el.dataset.source,el.dataset.target,el.dataset.type].join(':'))`);
    assert.deepEqual(edgeIds.sort(),expected.edges.map(edge=>[edge.source,edge.target,edge.type].join(':')).sort(),'relationships follow the visible layout');
    assert(await evaluate('window.foldFocused===document.activeElement'),'fold retains existing focus');
    return after;
  };
  if(hosted)await evaluate(`window.foldStatusRecords=[];window.foldStatusObserver=new MutationObserver(records=>window.foldStatusRecords.push(...records.map(r=>r.type)));
    window.foldStatusObserver.observe(document.querySelector('#save-state'),{subtree:true,childList:true,characterData:true,attributes:true})`);
  for(const zoom of [1,.75]){
    await evaluate(`(()=>{
      const area=document.querySelector('#viewport'),r=area.getBoundingClientRect(),scale=new DOMMatrix(document.querySelector('#world').style.transform).a;
      area.dispatchEvent(new WheelEvent('wheel',{cancelable:true,deltaY:-Math.log(${zoom}/scale)/.0015,clientX:r.x+r.width/2,clientY:r.y+r.height/2}));
    })()`);
    const start=await snapshot();layout(start);
    assert(Math.abs(start.zoom-zoom)<.0001);
    for(const mode of ['mouse','keyboard']){
      if(mode==='keyboard'){
        await click('#nodes [data-id="branch"] h3');
        await evaluate("document.querySelector('#viewport').focus({preventScroll:true})");
      }
      const beforeCycle=await snapshot();
      for(let repeat=0;repeat<3;repeat++)for(const collapsed of [true,false]){
        await toggle(['branch'],collapsed,'branch',()=>mode==='mouse'?click('[data-collapse="branch"]'):key(collapsed?'-':'+'));
      }
      stable(beforeCycle,await snapshot(),'branch',`${mode} repeated full cycles`);
    }
    // DOM order deliberately puts the descendant before its selected ancestor.
    await click('#nodes [data-id="branch"] h3');
    await click('#nodes [data-id="root"] h3',2);
    await evaluate("document.querySelector('#viewport').focus({preventScroll:true})");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('#nodes .node.selected')].map(el=>el.dataset.id)"),['branch','root']);
    await toggle(['branch','root'],true,'root',()=>key('-'));
    await toggle(['root'],false,'root',()=>key('+'));
    await toggle(['branch','root'],false,'branch',()=>key('+'));
  }
  if(hosted){
    try {
      assert.deepEqual(await evaluate('window.foldStatusRecords'),[],'Hosted folding produces no save feedback');
    } finally {await evaluate('window.foldStatusObserver.disconnect()');}
  }else{
    const before=await snapshot(),stored=await evaluate("localStorage.getItem('udon.workspace.v1')");
    await evaluate(`window.foldStorage=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
      if(k==='udon.workspace.v1')throw new DOMException('Synthetic fold quota','QuotaExceededError');return window.foldStorage.call(this,k,v);
    }`);
    try {
      await key('-');
      assert.deepEqual(await snapshot(),before,'failed local fold preserves all geometry and camera');
      assert.equal(await evaluate("localStorage.getItem('udon.workspace.v1')"),stored);
      assert(await evaluate("!document.querySelector('#toast').hidden&&document.querySelector('#toast').classList.contains('error')"),'local persistence errors remain explicit');
      assert.equal(await evaluate("(b=>b.hidden?'':b.dataset.state)(document.querySelector('#save-banner'))"),'local','a refused local write asks for a backup');
    } finally {await evaluate('Storage.prototype.setItem=window.foldStorage');}
  }
  console.log(`PASS: Story ${hosted?'Hosted':'local'} fold anchors, 100%/75%, real mouse and +/- cycles, surviving multi-selection anchor; max x/y drift ${maxDrift.toFixed(4)} CSS px.`);
  return maxDrift;
}

export function storyCompactGraph() {
  const titles={root:'Story',tech:'Tech',lead:'Tech owner',delivery:'Delivery',dev:'Dev owner',infra:'Infrastructure'};
  const pairs=[['root','tech'],['root','delivery'],['tech','lead'],['lead','app'],['lead','purchase'],
    ['delivery','dev'],['dev','infra'],['dev','service'],['infra','ops'],['infra','data'],['infra','middleware'],
    ['infra','monitor'],['service','release'],['service','support']];
  return {version:1,nodes:[...new Set(pairs.flat())].map(id=>({
    id,title:titles[id]??id,subtitle:['root','tech','app'].includes(id)?'':'Fixture',
    type:'business',status:'未开始',width:id==='root'?224:id==='dev'?192:160,owner:'',detail:'',x:0,y:0,collapsed:false
  })),edges:pairs.map(([source,target],order)=>({id:`family-${order}`,source,target,type:'contains',order}))
    .concat({id:'dash',source:'lead',target:'support',type:'supports',order:14})};
}

export function readStoryCompactGeometry(ghostOffset=null) {
  const svg=document.querySelector('#edges'),matrix=svg.getScreenCTM(),cards={};
  for(const el of document.querySelectorAll('#nodes .node')){
    const r=el.getBoundingClientRect();
    cards[el.dataset.id]={x:(r.x-matrix.e)/matrix.a,y:(r.y-matrix.f)/matrix.d,width:r.width/matrix.a,height:r.height/matrix.d,
      screenX:r.x,screenY:r.y};
  }
  const {lead,dev,delivery,tech}=cards,all=Object.values(cards);
  const ghost=ghostOffset===null?null:{...lead,y:dev.y+ghostOffset};
  const inside=(p,b,gap=0)=>p.x>b.x-gap+.02&&p.x<b.x+b.width+gap-.02&&p.y>b.y-gap+.02&&p.y<b.y+b.height+gap-.02;
  const edges=[],violations=[];
  let ghostHitsCurve=false;
  for(const group of svg.querySelectorAll('.edge')){
    const {source,target,type}=group.dataset,a=cards[source],b=cards[target],solid=type==='contains';
    const path=group.lastElementChild,visible=getComputedStyle(group).display!=='none';
    edges.push({source,target,type,visible,d:path.getAttribute('d')});
    if(!visible)continue;
    const length=path.getTotalLength(),start=path.getPointAtLength(0),end=path.getPointAtLength(length);
    const distance=(p,x,y)=>Math.hypot(p.x-x,p.y-y);
    if((solid?distance(start,a.x+a.width,a.y+a.height/2)+distance(end,b.x,b.y+b.height/2):
      distance(start,a.x+a.width/2,a.y+a.height)+distance(end,b.x+b.width/2,b.y+b.height))>.04)
      violations.push(`detached ${source} -> ${target}`);
    const obstacles=Object.entries(cards).filter(([id])=>id!==source&&id!==target);
    const count=Math.ceil(length/.5);
    for(let i=0;i<=count;i++){
      const p=path.getPointAtLength(length*i/count);
      for(const [id,box] of obstacles)if(inside(p,box,solid?0:3))violations.push(`${source} -> ${target} hits ${id}`);
      if(ghost&&source==='dev'&&target==='infra'&&inside(p,ghost))ghostHitsCurve=true;
    }
  }
  for(const label of svg.querySelectorAll('.edge-label')){
    if(!label.getClientRects().length)continue;
    const r=label.getBBox();
    if(all.some(b=>r.x<b.x+b.width&&r.x+r.width>b.x&&r.y<b.y+b.height&&r.y+r.height>b.y))violations.push('label hits card');
  }
  const overlaps=(a,b,gap)=>a.x+a.width>b.x-gap+.02&&b.x+b.width>a.x-gap+.02&&
    a.y+a.height>b.y-gap+.02&&b.y+b.height>a.y-gap+.02;
  const collision=all.some((a,i)=>all.slice(i+1).some(b=>overlaps(a,b,16)));
  return {cards,edges,zoom:matrix.a,violations:[...new Set(violations)],collision,ghostHitsCurve,
    ghostHitsCard:ghost&&all.some(b=>b!==lead&&overlaps(b,ghost,16)),
    height:Math.max(...all.map(b=>b.y+b.height))-Math.min(...all.map(b=>b.y)),
    gap:delivery.y-tech.y-tech.height,ownerOffset:lead.y-dev.y};
}

export async function verifyStoryCompactBranches({send,evaluate,readSaved,hosted=false}) {
  const fixture=storyCompactGraph(),settle=()=>evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const snapshot=async(ghost=null)=>{
    await settle();
    const state=await evaluate(`(${readStoryCompactGeometry})(${JSON.stringify(ghost)})`);
    const visible=new Set(Object.keys(state.cards));
    assert.deepEqual(state.violations,[]);assert.equal(state.collision,false,'actual cards retain the minimum gap');
    assert.deepEqual(state.edges.map(e=>[e.source,e.target,e.type]),fixture.edges.filter(e=>visible.has(e.source)&&visible.has(e.target))
      .map(e=>[e.source,e.target,e.type]),'the actual SVG keeps all expected relationships in order');
    return state;
  };
  const pointer=(type,p,pressed)=>send('Input.dispatchMouseEvent',{type,...p,button:type==='mouseMoved'?'none':'left',
    buttons:pressed?1:0,clickCount:type==='mouseMoved'?0:1});
  const point=selector=>evaluate(`(()=>{
    const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
    if(!el.contains(document.elementFromPoint(x,y)))throw new Error('Unreachable Story fixture control: '+${JSON.stringify(selector)});
    return {x,y};
  })()`);
  const click=async selector=>{
    const p=await point(selector);
    await pointer('mouseMoved',p,false);await pointer('mousePressed',p,true);await pointer('mouseReleased',p,false);
  };
  await evaluate(`(()=>{
    const area=document.querySelector('#viewport'),r=area.getBoundingClientRect(),scale=new DOMMatrix(document.querySelector('#world').style.transform).a;
    area.dispatchEvent(new WheelEvent('wheel',{cancelable:true,deltaY:-Math.log(.75/scale)/.0015,clientX:r.x+r.width/2,clientY:r.y+r.height/2}));
  })()`);
  const before=await readSaved(),expanded=await snapshot();
  const cameraHint=()=>evaluate("getComputedStyle(document.querySelector('#world')).willChange");
  const idleHint=await cameraHint();
  await click('[data-collapse="lead"]');
  const folded=await snapshot(),storedFold=await readSaved();
  if(hosted)assert.deepEqual(storedFold,before,'fold does not change Hosted snapshot, PUT count or revision');
  assert(folded.gap+80<expanded.gap&&folded.height<expanded.height,'the folded branch uses the extra opening to its right');
  assert.equal(folded.zoom,expanded.zoom);
  assert(Math.hypot(folded.cards.lead.screenX-expanded.cards.lead.screenX,folded.cards.lead.screenY-expanded.cards.lead.screenY)<1);
  const dashed=state=>state.edges.find(edge=>edge.type==='supports');
  assert.notEqual(dashed(folded).d,dashed(expanded).d);
  await evaluate(`window.compactSvgChanges=0;
    window.compactSvgObserver=new MutationObserver(records=>window.compactSvgChanges+=records.length);
    window.compactSvgObserver.observe(document.querySelector('#edges'),{childList:true});
  `);
  const waitWidth=async (width,previous)=>{
    const end=Date.now()+10000;
    let saved;
    do {
      saved=await readSaved();
      if(saved.graph.nodes.find(n=>n.id==='lead').width===width&&(!hosted||await evaluate("document.querySelector('#app').getAttribute('aria-busy')==='false'")))break;
      await settle();
    } while(Date.now()<end);
    assert.equal(saved.graph.nodes.find(n=>n.id==='lead').width,width);
    assert.equal(saved.writes,previous.writes+1);
    if(hosted)assert.equal(saved.revision,previous.revision+1);
    assert.deepEqual(saved.graph.edges,previous.graph.edges);
    const content=({x,y,width,...rest})=>rest;
    assert.deepEqual(saved.graph.nodes.map(content),previous.graph.nodes.map(content));
    return saved;
  };
  const dragWidth=async (previous,targetWidth,base)=>{
    await evaluate('window.compactSvgChanges=0');
    const p=await point('[data-resize="lead"]'),end={x:p.x+(targetWidth-base.cards.lead.width)*base.zoom,y:p.y};
    await pointer('mouseMoved',p,false);await pointer('mousePressed',p,true);await pointer('mouseMoved',end,true);
    const preview=await snapshot(targetWidth===214?folded.ownerOffset:null);
    assert.deepEqual(await readSaved(),previous,'width preview does not persist');
    assert.equal(await evaluate('window.compactSvgChanges'),0,'preview does not replace SVG groups');
    assert.equal(dashed(preview).visible,false);assert.equal(dashed(preview).d,dashed(base).d);
    assert(Math.abs(preview.cards.lead.width-targetWidth)<.02);
    for(const id of Object.keys(base.cards))assert(Math.abs(preview.cards[id].x-base.cards[id].x)<.02,`${id} keeps its column`);
    await pointer('mouseReleased',end,false);
    const saved=await waitWidth(targetWidth,previous),released=await snapshot();
    assert.equal(await evaluate('window.compactSvgChanges'),1,'release redraws the final routing only once');
    assert.equal(await cameraHint(),idleHint,'release restores the normal camera compositing hint');
    assert(dashed(released).visible);assert.notEqual(dashed(released).d,dashed(base).d);
    assert(Math.abs(released.ownerOffset-preview.ownerOffset)<.02,'release keeps the preview location');
    return {preview,released,saved};
  };
  try {
    const wide=await dragWidth(storedFold,214,folded);
    assert(wide.preview.ghostHitsCurve&&!wide.preview.ghostHitsCard,'the original folded placement would hit the drawn cubic, not another card');
    assert(wide.preview.ownerOffset<folded.ownerOffset-20,'widening gives the neighboring solid relationship room');
    const narrow=await dragWidth(wide.saved,160,wide.released);
    assert(Math.abs(narrow.released.ownerOffset-folded.ownerOffset)<.02,'shrinking restores the compact position');
    await click('#undo');const undo1=await waitWidth(214,narrow.saved);
    await click('#undo');await waitWidth(160,undo1);
    assert(Math.abs((await snapshot()).ownerOffset-folded.ownerOffset)<.02,'Undo restores width and layout');
    console.log(`PASS: Story ${hosted?'Hosted':'local'} compact scenes: expanded/folded/widened heights ${[expanded,folded,wide.released].map(s=>s.height.toFixed(2)).join('/')}; branch gaps ${[expanded,folded,wide.released].map(s=>s.gap.toFixed(2)).join('/')}; ${wide.released.edges.filter(e=>e.type==='contains').length} actual solids checked with live resize, reroute and Undo.`);
  } finally {await evaluate('window.compactSvgObserver.disconnect()');}
}
