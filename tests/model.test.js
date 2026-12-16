import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactLayout, containmentPath, createRelationshipRouter, roundedRelationshipPath, visibleGraph, nodeColors, colorDescendants, validateData, intersects, persist, restore, STORAGE_KEY, WIDTH, GAP, LEVEL_GAP, MIN_WIDTH, MAX_WIDTH, DEFAULT_HIGHLIGHT_COLOR, sortWorkPackages, moveWorkPackage, projectWorkPackages, moveNode, addRelativeNode, DEFAULT_BOARD_COLUMNS, sortBoardItems, boardLaneId, moveBoardCard, applyBoardMoveDates, listTracks, trackStoryNeighborIds, setTrackPrimary, deleteTrack, transferTrackLane, updateSelectedNodes, deleteSelectedNodes, directNodeRelations, saveNodeRelation, saveDirectNodeRelation } from '../src/model.js';
import { createSeed } from '../src/seed.js';
import { storyCompactGraph } from './browser-story-fold.js';

function assertLayout(data,sizes) {
  const {nodes,edges}=visibleGraph(data);
  for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++)
    assert(!intersects({...nodes[i],...sizes[nodes[i].id]},{...nodes[j],...sizes[nodes[j].id]}),`${nodes[i].id} overlaps ${nodes[j].id}`);
  const parents=new Map();
  edges.filter(e=>e.type==='contains').forEach(e=>{if(!parents.has(e.target))parents.set(e.target,e.source);});
  for(const node of nodes){
    const children=nodes.filter(n=>parents.get(n.id)===node.id);
    if(!children.length)continue;
    const midpoint=(Math.min(...children.map(n=>n.y))+Math.max(...children.map(n=>n.y+sizes[n.id].height)))/2;
    assert(Math.abs(node.y+sizes[node.id].height/2-midpoint)<.001,`${node.id} must center on expanded children`);
  }
}
const dimensions=data=>Object.fromEntries(data.nodes.map((n,i)=>[n.id,{width:n.width,height:70+i*21}]));
test('explicit child coloring maps the current palette to light and protects cross-branch shared descendants',()=>{
  const original=createSeed();original.nodes[1].leftColor='#2A446F';original.nodes[1].collapsed=true;
  original.nodes[4].leftColor='#F4364C';original.nodes[4].highlighted=true;original.nodes[4].highlightColor='#FFB900';
  const before=structuredClone(original),result=colorDescendants(original,'demo-1');
  const descendants=['demo-4','demo-5','demo-10','demo-11','demo-12','demo-13'];
  assert.equal(result.changed,6);assert.equal(result.skipped,0);
  for(const node of result.graph.nodes){
    const old=before.nodes.find(item=>item.id===node.id);
    assert.equal(node.leftColor,descendants.includes(node.id)?'#8DC8E8':old.leftColor);
    assert.deepEqual({...node,leftColor:old.leftColor},old,'only the child color changes, not bookmarks, content or metadata');
  }
  assert.deepEqual(original,before);
  const shared=structuredClone(original);shared.edges.push({id:'shared',source:'demo-2',target:'demo-4',type:'contains',order:99});
  const protectedResult=colorDescendants(shared,'demo-1');
  assert.throws(()=>colorDescendants(shared,'demo-4'),/多个包含父级/,'a directly selected shared root must not change another branch through its children');
  assert.equal(protectedResult.skipped,3);
  for(const id of ['demo-4','demo-11','demo-13'])assert.deepEqual(protectedResult.graph.nodes.find(n=>n.id===id),shared.nodes.find(n=>n.id===id));
  assert.equal(protectedResult.graph.nodes[5].leftColor,'#8DC8E8');
  shared.nodes[1].leftColor='#454142';
  assert.equal(colorDescendants(shared,'demo-1').graph.nodes[5].leftColor,'#D9D9D6','neutral colors use the corresponding palette light row');
  assert.throws(()=>colorDescendants(original,'missing'),/请选择/);
});
function assertSafeRoute(route,source,target,boxes,offset=0) {
  assert(route.length>=2);
  assert.deepEqual(route[0],{x:source.x+source.width/2+offset,y:source.y+source.height});
  assert.deepEqual(route.at(-1),{x:target.x+target.width/2+offset,y:target.y+target.height});
  assert.equal(route[1].x,route[0].x);assert(route[1].y>route[0].y,'source leaves downward');
  assert.equal(route.at(-2).x,route.at(-1).x);assert(route.at(-2).y>route.at(-1).y,'target enters upward through its bottom');
  for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i];
    assert(a.x===b.x||a.y===b.y,'all routed segments are orthogonal');
    for(const box of boxes){
      const margin=(i===1&&box.id===source.id)||(i===route.length-1&&box.id===target.id)?0:5;
      const hit=a.x===b.x
        ? a.x>box.x-margin&&a.x<box.x+box.width+margin&&Math.max(a.y,b.y)>box.y-margin&&Math.min(a.y,b.y)<box.y+box.height+margin
        : a.y>box.y-margin&&a.y<box.y+box.height+margin&&Math.max(a.x,b.x)>box.x-margin&&Math.min(a.x,b.x)<box.x+box.width+margin;
      assert(!hit,`segment ${i} crosses ${box.id}`);
    }
  }
}
test('bottom relationships route through actual gaps in both directions with distinct parallel ports',()=>{
  const boxes=[
    {id:'a',x:0.25,y:0.5,width:224.5,height:66.25,ports:[-3,3]},
    {id:'b',x:0.25,y:82.75,width:160,height:125.5,ports:[-3,3]},
    {id:'c',x:267,y:-30.75,width:320.25,height:196.75,ports:[-3,3]},
    {id:'d',x:267,y:182,width:640,height:50,ports:[-3,3]}
  ],before=structuredClone(boxes),route=createRelationshipRouter(boxes);
  for(const a of boxes)for(const b of boxes)if(a!==b)for(const offset of [0,-3,3])assertSafeRoute(route(a.id,b.id,offset),a,b,boxes,offset);
  assert.notDeepEqual(route('a','c',-3),route('a','c',3));
  assert.deepEqual(boxes,before);assert.deepEqual(route('a','hidden'),[]);
});
test('direction-aware routing removes staircase turns without excessive detours',()=>{
  const open=[{id:'a',x:0,y:0,width:224,height:60},{id:'b',x:270,y:80,width:224,height:100}];
  const simple=createRelationshipRouter(open);
  for(const [a,b] of [[open[0],open[1]],[open[1],open[0]]]){
    const path=simple(a.id,b.id);assertSafeRoute(path,a,b,open);
    assert.equal(path.length-2,4,'local right-side bottom-to-bottom routing uses only its four necessary turns');
    assert(path.some((point,index)=>index&&point.x>=Math.max(a.x+a.width,b.x+b.width)+6&&point.x===path[index-1].x&&point.y!==path[index-1].y),'the connecting spine is right of both endpoint cards');
  }
  const data=createSeed(),sizes=dimensions(data),boxes=compactLayout(data,sizes).map(n=>({...n,...sizes[n.id]}));
  const route=createRelationshipRouter(boxes),byId=new Map(boxes.map(n=>[n.id,n]));
  // Measured before turn penalties on this same variable-height branch layout.
  const before=[['demo-0','demo-13',12,1608.125],['demo-2','demo-14',12,1453],['demo-3','demo-13',12,1841.75],['demo-7','demo-13',12,1327],['demo-0','demo-10',10,1025.125],['demo-0','demo-5',8,811.625]];
  for(const [source,target,turns,length] of before){
    const path=route(source,target),actualLength=path.slice(1).reduce((sum,b,i)=>sum+Math.abs(path[i].x-b.x)+Math.abs(path[i].y-b.y),0);
    assertSafeRoute(path,byId.get(source),byId.get(target),boxes);
    assert(path.length-2<=turns/2,`${source} to ${target} removes at least half the old turns`);
    assert(actualLength<=length*1.05+Math.max(byId.get(source).width,byId.get(target).width)+192,'right-side preference remains a bounded local detour');
    const rounded=roundedRelationshipPath(path,8,boxes);
    assert.match(rounded,/A/);assert(!/[CQ]/.test(rounded));
    assertSafeRoute(route(target,source),byId.get(target),byId.get(source),boxes);
  }
});
test('right-side routing goes past a local blocker without using an unrelated distant exterior channel',()=>{
  const a={id:'a',x:0,y:0,width:160,height:40},b={id:'b',x:0,y:200,width:160,height:40};
  const blocker={id:'blocker',x:170,y:70,width:40,height:100},far={id:'far',x:5000,y:0,width:640,height:250};
  const boxes=[a,b,blocker,far],route=createRelationshipRouter(boxes);
  for(const [source,target]of [[a,b],[b,a]]){
    const points=route(source.id,target.id);
    assertSafeRoute(points,source,target,boxes);
    assert(points.some((point,index)=>index&&point.x===216&&points[index-1].x===216&&point.y!==points[index-1].y),'the right-side obstacle is passed through its nearest outer-right channel');
    assert(Math.max(...points.map(point=>point.x))<300,'a distant unrelated card cannot force a global exterior loop');
    assert.match(roundedRelationshipPath(points,8,boxes),/A/);
  }
});
test('routing follows variable measured sizes, fold visibility, and a 500-card obstacle field',()=>{
  const data=createSeed(),sizes=dimensions(data);
  for(const width of [160,640,224]){
    data.nodes[1].width=width;sizes[data.nodes[1].id].width=width;sizes[data.nodes[1].id].height+=37.25;
    for(const collapsed of [false,true,false]){
      data.nodes[1].collapsed=collapsed;data.nodes=compactLayout(data,sizes);
      const visible=visibleGraph(data),boxes=visible.nodes.map(n=>({...n,...sizes[n.id]})),byId=new Map(boxes.map(n=>[n.id,n])),route=createRelationshipRouter(boxes);
      for(const edge of visible.edges.filter(e=>e.type!=='contains'))assertSafeRoute(route(edge.source,edge.target),byId.get(edge.source),byId.get(edge.target),boxes);
    }
  }
  const nodes=Array.from({length:500},(_,i)=>({id:`r${i}`,order:i,width:160+(i*79)%480,collapsed:false}));
  const edges=nodes.slice(1).map((n,i)=>({source:`r${Math.floor(i/3)}`,target:n.id,type:'contains',order:i}));
  const measured=Object.fromEntries(nodes.map((n,i)=>[n.id,{width:n.width,height:32.25+(i*31)%450}]));
  const boxes=compactLayout({nodes,edges},measured).map(n=>({...n,...measured[n.id]})),route=createRelationshipRouter(boxes);
  for(let i=0;i<64;i++)assertSafeRoute(route(boxes[i].id,boxes[499-i].id),boxes[i],boxes[499-i],boxes);
});
test('rounded relationship corners use the measured radius and shrink short or unsafe bottom turns',()=>{
  const box={id:'a',x:0,y:0,width:100,height:100};
  const outside=[{x:120,y:80},{x:106,y:80},{x:106,y:106},{x:80,y:106}];
  assert.match(roundedRelationshipPath(outside,8,[box]),/A8 8 0 0/,'long safe turns retain the actual card radius');
  const bottom=[{x:50,y:100},{x:50,y:106},{x:120,y:106},{x:120,y:140}];
  const path=roundedRelationshipPath(bottom,8,[box]);
  assert.match(path,/A1.5 1.5 0 0/,'a short bottom connector reduces the corner further to keep the entire arc clear');
  assert(!/[CQ]/.test(path),'rounded corners are tangent circular arcs, not crossing Bezier shortcuts');
  assert.deepEqual(bottom,[{x:50,y:100},{x:50,y:106},{x:120,y:106},{x:120,y:140}]);
});
test('board migration preserves legacy hierarchy, dates and content in a single source and adds compatible role and column defaults',()=>{
  const raw=createSeed(),project=raw.nodes[1];project.isProject=true;
  project.workPackages=[
    {id:'lane',name:'旧子项目包',date:'2026-12-01',detail:'旧背景',completed:true,order:8},
    {id:'card',parentId:'lane',name:'旧卡',date:'2026-12-02',endDate:'2026-12-10',detail:'旧记录',completed:true,order:3},
    {id:'nested',parentId:'card',name:'深层记录',date:'',detail:'保持父链',order:2}
  ];
  const original=structuredClone(raw),graph=validateData(raw),items=graph.nodes[1].workPackages;
  assert.deepEqual(raw,original,'migration never mutates the input');
  assert.deepEqual(graph.nodes[1].boardColumns,DEFAULT_BOARD_COLUMNS);
  assert.deepEqual(items.map(p=>[p.id,p.parentId,p.boardRole,p.columnId,p.completed]),[['lane',null,'lane','done',true],['card','lane','card','done',true],['nested','card','card','todo',false]]);
  assert.equal(items[1].endDate,'2026-12-10');assert.equal(items[2].detail,'保持父链');
  assert.equal(boardLaneId(items,'nested'),'lane');
  assert.deepEqual(sortBoardItems(items).map(p=>p.id),['nested','card','lane'],'board order ignores completion');
  items[1].columnId='doing';items[1].tags=['  工作区确认  ','高优先级'];items[1].boardCollapsed=true;
  const restored=validateData(JSON.parse(JSON.stringify(graph)));
  assert.equal(restored.nodes[1].workPackages[1].completed,true,'legacy Done migrates once to independent completed progress and later column changes preserve it');
  assert.deepEqual(restored.nodes[1].workPackages[1].tags,['工作区确认','高优先级']);
  assert.equal(restored.nodes[1].workPackages[1].boardCollapsed,true);
});
test('board card movement keeps lane and deep parent chains while custom columns and metadata round-trip safely',()=>{
  const raw=createSeed(),project=raw.nodes[1];
  project.boardColumns=[...DEFAULT_BOARD_COLUMNS,{id:'review',name:'业务验收',order:1.5}];
  project.workPackages=[
    {id:'lane',name:'泳道',date:'',detail:'泳道说明'},
    {id:'parent',parentId:'lane',name:'卡一',date:'2026-12-01',detail:'卡说明'},
    {id:'child',parentId:'parent',name:'卡二',date:'',detail:'嵌套记录'},
    {id:'lane-2',name:'另一泳道',date:'',detail:''},
    {id:'other',parentId:'lane-2',name:'其他卡',date:'',detail:'',columnId:'review'}
  ];
  const graph=validateData(raw),normalized=graph.nodes[1],before=structuredClone(normalized.workPackages);
  normalized.workPackages=moveBoardCard(normalized.workPackages,normalized.boardColumns,'child','done');
  assert.equal(normalized.workPackages.find(p=>p.id==='child').parentId,'parent');
  assert.equal(normalized.workPackages.find(p=>p.id==='child').completed,false,'moving to Done does not silently change independent progress');
  normalized.workPackages.find(p=>p.id==='child').progress='overdue';
  normalized.workPackages=moveBoardCard(normalized.workPackages,normalized.boardColumns,'child','review');
  assert.equal(normalized.workPackages.find(p=>p.id==='child').completed,false);
  assert.equal(normalized.workPackages.find(p=>p.id==='child').progress,'overdue');
  assert.throws(()=>moveBoardCard(before,normalized.boardColumns,'child','review','other'),/同一泳道/);
  assert.throws(()=>moveBoardCard(before,normalized.boardColumns,'lane','doing'),/卡片/);
  assert.throws(()=>moveBoardCard(before,normalized.boardColumns,'child','missing'),/列/);
  const memory=new Map(),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)};
  persist(storage,graph);assert.deepEqual(restore(storage),validateData(graph));
  for(const change of [
    p=>p.boardColumns=p.boardColumns.filter(c=>c.id!=='todo'),
    p=>p.boardColumns=p.boardColumns.filter(c=>c.id!=='review'),
    p=>p.workPackages[1].tags=['重复','重复'],
    p=>p.workPackages[1].tags=[' '],
    p=>p.workPackages[1].boardCollapsed='yes',
    p=>p.workPackages[1].boardRole='unknown',
    p=>p.workPackages[1].parentId=null
  ]){
    const invalid=structuredClone(graph);change(invalid.nodes[1]);assert.throws(()=>validateData(invalid));
  }
});
test('cross-column moves stamp local dates, keep progress, and clear only contradictory opposite dates',()=>{
  const graph=createSeed(),project=graph.nodes[1];
  project.workPackages=[
    {id:'lane',name:'Sprint',date:'',detail:''},
    {id:'card',name:'Work',parentId:'lane',date:'2030-01-01',endDate:'2030-01-04',detail:'Keep content',progress:'overdue'}
  ];
  project.boardColumns=[...DEFAULT_BOARD_COLUMNS,{id:'review',name:'Completed',order:3}];
  let items=validateData(graph).nodes[1].workPackages;
  const original=structuredClone(items),source=items,columns=project.boardColumns;
  const move=(column,day)=>{items=moveBoardCard(items,columns,'card',column,null,new Date(`${day}T12:00:00`));project.workPackages=items;validateData(graph);return items.find(p=>p.id==='card');};
  let card=move('done','2028-02-29');
  assert.equal(card.endDate,'2028-02-29');assert.equal(card.date,'','completion before a planned start clears only that start');
  assert.equal(card.progress,'overdue');assert.equal(card.detail,'Keep content');
  assert.deepEqual(source,original,'input is not mutated');
  card=move('doing','2028-03-01');
  assert.equal(card.date,'2028-03-01');assert.equal(card.endDate,'','reopening after completion clears only the older end');
  card=move('done','2028-03-01');assert.equal(card.date,'2028-03-01');assert.equal(card.endDate,'2028-03-01','equal dates are retained');
  card=move('todo','2028-03-02');assert.equal(card.date,'2028-03-01');assert.equal(card.endDate,'2028-03-01');
  card=move('review','2028-03-03');assert.equal(card.date,'2028-03-03');assert.equal(card.endDate,'','custom label Completed does not make the custom column done');
  card=move('review','2028-03-04');assert.equal(card.date,'2028-03-03','same-column reorder never refreshes dates');
  const future={...card,endDate:'2099-12-31'},backToTodo={...future,columnId:'todo'};
  const active=applyBoardMoveDates(backToTodo,{...future,columnId:'doing'},new Date(2028,2,5));
  assert.equal(active.endDate,'2099-12-31');assert.equal(active.date,'2028-03-05','non-conflicting opposite dates are preserved');
  const input=structuredClone(items);
  assert.throws(()=>moveBoardCard(items,columns,'card','done',null,new Date(NaN)),/本地日期/);
  assert.deepEqual(items,input,'invalid clock leaves all positions and dates untouched');
});
test('move dates use local calendar day across a UTC boundary',()=>{
  const timezone=process.env.TZ;
  try {
    process.env.TZ='Asia/Shanghai';
    const previous={id:'card',boardRole:'card',columnId:'todo',date:'',endDate:''};
    const result=applyBoardMoveDates(previous,{...previous,columnId:'done'},new Date('2026-11-28T16:30:00Z'));
    assert.equal(result.endDate,'2026-11-29');
  }finally{
    if(timezone===undefined)delete process.env.TZ;else process.env.TZ=timezone;
  }
});
test('only direct dashed Story neighbors can be made primary, and both old and new board records keep their identity',()=>{
  const raw=createSeed(),[source,target,occupied,contained,indirect,manual]=raw.nodes.slice(1,7);
  source.isProject=occupied.isProject=true;source.status='待客户确认';target.status='有风险';
  raw.edges=[
    {id:'tree-only',source:source.id,target:contained.id,type:'contains'},
    {id:'outward',source:source.id,target:target.id,type:'owns'},
    {id:'incoming',source:occupied.id,target:source.id,type:'resolves'},
    {id:'transitive',source:target.id,target:indirect.id,type:'relates'}
  ];
  source.boardColumns=[...DEFAULT_BOARD_COLUMNS,{id:'review',name:'Review',color:'#F4364C'}];
  source.workPackages=[
    {id:'lane',name:'Sprint',date:'',detail:''},
    {id:'card',parentId:'lane',name:'History',date:'2026-11-18',endDate:'2026-11-19',columnId:'review',progress:'completed',detail:'Keep work',comments:[
      {id:'comment',text:'Keep comment',createdAt:'2026-11-18T00:00:00.000Z',updatedAt:'2026-11-18T00:00:00.000Z'}
    ]}
  ];
  target.boardColumns=[...DEFAULT_BOARD_COLUMNS,{id:'dormant',name:'Old configuration'}];
  target.workPackages=[{id:'lane',name:'Dormant work',date:'',detail:''}];
  const old=validateData(raw),legacy=structuredClone(old),origBoard=old.nodes.find(n=>n.id===source.id),inactive=old.nodes.find(n=>n.id===target.id);
  assert.equal(listTracks(old).find(t=>t.id===source.id).board,origBoard);
  assert.deepEqual(trackStoryNeighborIds(old,source.id),[target.id,occupied.id],'include both directions, but not containment or transitive nodes');
  for(const id of [contained.id,indirect.id,manual.id])assert.throws(()=>setTrackPrimary(old,source.id,id),/虚线/);
  assert.throws(()=>setTrackPrimary(old,source.id,'foreign-customer-only'),/当前工作区/);
  assert.throws(()=>setTrackPrimary(old,source.id,occupied.id),/另一条事项/);
  const promoted=setTrackPrimary(old,source.id,target.id),track=listTracks(promoted).find(t=>t.id===source.id);
  assert.deepEqual(old,legacy,'promotion is a pure update; the previous workspace stays unchanged');
  assert.deepEqual(promoted.edges,old.edges);
  assert.equal(track.primary.id,target.id);
  assert.equal(track.board.status,origBoard.status);
  assert.deepEqual(track.board.workPackages,origBoard.workPackages);
  assert.deepEqual(track.board.boardColumns,origBoard.boardColumns);
  assert.equal(Object.hasOwn(track.board,'nodeIds'),false,'no new manual-link list is written');
  assert.deepEqual(trackStoryNeighborIds(promoted,track.primary.id),[source.id,indirect.id]);
  assert.deepEqual(track.primary,{...inactive,isProject:true},'promotion cannot replace the target’s separately archived work');
  assert.deepEqual(promoted.nodes.find(n=>n.id===source.id).workPackages,[],'no duplicate board is left on the previous host');
  assert.deepEqual(validateData(JSON.parse(JSON.stringify(promoted))),promoted);
  assert.throws(()=>deleteSelectedNodes(promoted,[target.id]),/先在 TRACK/);
  const own=updateSelectedNodes(promoted,[source.id],{isProject:true}),former=listTracks(own).find(t=>t.primary.id===source.id);
  assert.notEqual(former.id,track.id,'the previous primary can own a distinct board while remaining linked');
  assert.equal(listTracks(validateData(own)).find(t=>t.primary.id===source.id).id,former.id);
  const cleaned=deleteSelectedNodes(promoted,[source.id]),remaining=listTracks(cleaned).find(t=>t.id===source.id);
  assert.deepEqual(trackStoryNeighborIds(cleaned,target.id),[indirect.id]);
  assert.deepEqual(remaining.board.workPackages,track.board.workPackages,'deleting a linked non-primary never deletes the Track');
  const previousBackup=validateData({...promoted,tracks:[{...track.board,nodeIds:[source.id,target.id,manual.id]}]});
  assert.deepEqual(previousBackup.tracks[0].nodeIds,[source.id,target.id,manual.id]);
  assert.throws(()=>setTrackPrimary(previousBackup,source.id,manual.id),/虚线/,'a historical manual link is not a candidate');
  const shifted=setTrackPrimary(previousBackup,source.id,indirect.id);
  assert.equal(shifted.tracks[0].primaryNodeId,indirect.id,'a real neighbor does not have to be in the old list');
  assert.deepEqual(shifted.tracks[0].nodeIds,previousBackup.tracks[0].nodeIds);
  const withoutEdges=validateData({...shifted,edges:[]});
  assert.equal(listTracks(withoutEdges).find(t=>t.id===source.id).primary.id,indirect.id,'deleting Story edges cannot remove ownership');
  assert.deepEqual(trackStoryNeighborIds(withoutEdges,indirect.id),[]);
  for(const revise of [
    graph=>graph.tracks[0].nodeIds.push(target.id),
    graph=>graph.tracks[0].nodeIds.push('foreign-customer-only'),
    graph=>graph.tracks[0].primaryNodeId=manual.id,
    graph=>graph.tracks.push({...graph.tracks[0],id:'another-track'}),
    graph=>delete graph.tracks[0].workPackages,
    graph=>graph.version=1
  ]) {
    const invalid=structuredClone(previousBackup);revise(invalid);assert.throws(()=>validateData(invalid));
  }
});
test('pause and resume retain original Track IDs including empty and old disabled inline boards',()=>{
  const raw=createSeed(),[active,legacy,custom,plain]=raw.nodes.slice(1,5);
  active.isProject=true;active.status='已完成';
  legacy.workPackages=[{id:'history',name:'Existing work',date:'2026-11-18',detail:'Keep'}];
  custom.boardColumns=DEFAULT_BOARD_COLUMNS.map(column=>column.id==='doing'?{...column,name:'Working'}:column);
  const graph=validateData(raw),existing=listTracks(graph,{includePaused:true});
  assert.deepEqual(existing.filter(track=>track.paused).map(track=>track.id),[legacy.id,custom.id]);
  assert(!existing.some(track=>track.primary.id===plain.id),'an ordinary node with default empty columns is not a paused Track');
  const paused=validateData(JSON.parse(JSON.stringify(updateSelectedNodes(graph,[active.id],{isProject:false}))));
  assert(!listTracks(paused).some(track=>track.id===active.id));
  assert(listTracks(paused,{includePaused:true}).some(track=>track.id===active.id&&track.paused),'an explicitly paused empty board survives a backup round trip');
  assert.deepEqual(updateSelectedNodes(paused,[active.id],{isProject:true}),graph);
  const resumed=updateSelectedNodes(paused,[active.id,legacy.id,custom.id],{isProject:true}),tracks=listTracks(resumed);
  assert.equal(tracks.find(track=>track.id===active.id).board.status,'已完成','completion and pause are separate');
  for(const node of [legacy,custom]){
    const restored=tracks.find(track=>track.id===node.id),before=graph.nodes.find(item=>item.id===node.id);
    assert.deepEqual(restored.board,{...before,isProject:true});
  }
  assert.throws(()=>validateData({...graph,nodes:graph.nodes.map(node=>node.id===active.id?{...node,trackPaused:true}:node)}),/暂停状态/);
});
test('a shared Track can pause and recover without changing primary or co-resident inline history',()=>{
  const raw=createSeed(),[source,target,other]=raw.nodes.slice(1,4);
  source.isProject=other.isProject=true;
  source.workPackages=[{id:'primary-lane',name:'Independent work',date:'',detail:''}];
  target.workPackages=[{id:'older-lane',name:'Older inline work',date:'',detail:''}];
  raw.edges.push({id:'new-primary',source:source.id,target:target.id,type:'relates'},
    {id:'other-primary',source:other.id,target:target.id,type:'supports'});
  const moved=setTrackPrimary(validateData(raw),source.id,target.id);
  const paused=updateSelectedNodes(moved,[target.id],{isProject:false});
  assert.deepEqual(paused.tracks,moved.tracks);
  assert.deepEqual(paused.edges,moved.edges);
  assert.deepEqual(listTracks(paused).map(track=>track.id),[other.id]);
  assert.deepEqual(listTracks(paused,{includePaused:true}).filter(track=>track.paused).map(track=>track.id),[source.id,target.id]);
  assert.throws(()=>setTrackPrimary(paused,other.id,target.id),/另一条事项/);
  assert.throws(()=>deleteSelectedNodes(paused,[target.id]),/先在 TRACK/);
  assert.deepEqual(updateSelectedNodes(validateData(JSON.parse(JSON.stringify(paused))),[target.id],{isProject:true}),moved);
  const deleted=deleteTrack(paused,target.id,source.id);
  assert.deepEqual(deleted.tracks,[],'deleting the last independent record leaves a valid graph');
  assert.deepEqual(deleted.edges,paused.edges);
  assert.deepEqual(deleted.nodes.find(node=>node.id===target.id),{...moved.nodes.find(node=>node.id===target.id),isProject:false},'the separately retained inline record survives');
  assert.deepEqual(listTracks(deleted,{includePaused:true}).map(track=>track.id),[other.id,target.id]);
  assert.throws(()=>deleteTrack(paused,other.id,source.id),/重新选择/);
});
test('a paused empty Track does not block Story deletion, but a configured board does',()=>{
  const raw=createSeed(),[source,target,custom]=raw.nodes.slice(1,4);
  source.isProject=custom.isProject=true;
  source.workPackages=[];
  custom.boardColumns=DEFAULT_BOARD_COLUMNS.map(column=>column.id==='doing'?{...column,color:'#0078D4'}:column);
  raw.edges.push({id:'empty-track-link',source:source.id,target:target.id,type:'relates'});
  const moved=setTrackPrimary(validateData(raw),source.id,target.id);
  const paused=updateSelectedNodes(moved,[target.id,custom.id],{isProject:false});
  assert.throws(()=>deleteSelectedNodes(paused,[custom.id]),/先在 TRACK/);
  const deleted=deleteSelectedNodes(paused,[target.id]);
  assert(!deleted.nodes.some(node=>node.id===target.id));
  assert.deepEqual(deleted.tracks,[]);
  assert.equal(listTracks(deleted,{includePaused:true}).find(track=>track.id===custom.id).board.boardColumns[1].color,'#0078D4');
});
test('deleting an inline Track releases its work but not the Story node and never reuses its ID',()=>{
  const raw=createSeed(),[first,other]=raw.nodes.slice(1,3);
  first.isProject=other.isProject=true;
  first.workPackages=[{id:'lane',name:'First lane',date:'',detail:''}];
  first.boardColumns=[...DEFAULT_BOARD_COLUMNS,{id:'custom',name:'To review'}];
  other.workPackages=[{id:'lane',name:'Other lane with the same ID',date:'',detail:''}];
  const graph=validateData(raw),before=structuredClone(graph);
  for(const candidate of [graph,updateSelectedNodes(graph,[first.id],{isProject:false})]){
    const removed=deleteTrack(candidate,first.id,first.id);
    assert.deepEqual(removed.edges,graph.edges);
    assert.deepEqual(removed.nodes.find(node=>node.id===first.id),{...graph.nodes.find(node=>node.id===first.id),
      isProject:false,boardColumns:DEFAULT_BOARD_COLUMNS,workPackages:[]});
    assert.deepEqual(removed.nodes.filter(node=>node.id!==first.id),graph.nodes.filter(node=>node.id!==first.id));
    assert(!listTracks(removed,{includePaused:true}).some(track=>track.id===first.id));
    const restarted=listTracks(updateSelectedNodes(removed,[first.id],{isProject:true})).find(t=>t.primary.id===first.id);
    assert.notEqual(restarted.id,first.id);
    assert.deepEqual(restarted.board.workPackages,[]);
  }
  assert.deepEqual(graph,before);
});
test('transferring a Sprint preserves its subtree, appends the root, and supplies only referenced custom columns',()=>{
  const raw=createSeed(),[source,target,replacement]=raw.nodes.slice(1,4);
  source.isProject=target.isProject=true;
  const card=(id,name,parentId,columnId,extra={})=>({id,name,parentId,columnId,date:'2026-11-18',endDate:'2026-11-21',detail:'Keep detail',...extra});
  const comment={id:'kept',text:'Original comment',createdAt:'2026-11-18T07:00:00.000Z',updatedAt:'2026-11-20T08:00:00.000Z'};
  const shared={id:'same-id',name:'Review',color:'#F4364C'};
  source.boardColumns=[...DEFAULT_BOARD_COLUMNS,
    {...shared,order:3},{id:'missing-first',name:'Awaiting review',color:'#0078D4',order:4},
    {id:'unused',name:'Unused',color:'#FF5C39',order:5},{id:'missing-last',name:'Approval',color:'#2563EB',order:6}
  ];
  source.workPackages=[
    card('stays','Outer lane',null,'todo'),
    card('move','Nested sprint','stays','todo',{boardRole:'lane',width:352,boardCollapsed:true,order:1}),
    card('direct','Report','move','missing-first',{tags:['Important'],width:264,progress:'overdue',comments:[comment]}),
    card('nested','Deep card','direct','missing-last'),
    card('reuse','Review card','move','same-id',{progress:'completed'}),
    card('default','Finished card','move','done',{progress:'in-progress'}),
    card('keep','Original sibling','stays','unused')
  ];
  target.status='已完成';
  target.boardColumns=DEFAULT_BOARD_COLUMNS.map(column=>column.id==='done'?{...column,name:'Delivered',color:'#F4364C'}:column).concat(
    {id:'different-id',name:'Awaiting review',color:'#0078D4',order:7},{...shared,order:9});
  target.workPackages=[card('target-root','Existing target lane',null,'todo',{order:5}),card('target-card','Original target card','target-root','different-id')];
  replacement.workPackages=[card('move','Archived inactive lane',null,'todo')];
  raw.edges.push({id:'destination-adjacency',source:target.id,target:replacement.id,type:'relates'});
  const before=setTrackPrimary(validateData(raw),target.id,replacement.id);
  const records=graph=>new Map(listTracks(graph).map(track=>[track.id,track.board]));
  const initial=records(before),originalSource=initial.get(source.id),originalTarget=initial.get(target.id),copy=structuredClone(before);
  const after=transferTrackLane(before,source.id,'move',target.id),boards=records(after);
  assert.deepEqual(before,copy,'the input workspace is not mutated');
  assert.deepEqual(after.edges,before.edges);
  assert.deepEqual(after.nodes.find(node=>node.id===replacement.id),before.nodes.find(node=>node.id===replacement.id),'a promoted owner’s dormant packages are not its shared board');
  assert.deepEqual(after.tracks.map(({id,primaryNodeId,status})=>({id,primaryNodeId,status})),before.tracks.map(({id,primaryNodeId,status})=>({id,primaryNodeId,status})));
  assert.deepEqual(boards.get(source.id).workPackages,originalSource.workPackages.filter(item=>['stays','keep'].includes(item.id)));
  assert.deepEqual(boards.get(source.id).boardColumns,originalSource.boardColumns);
  const transferred=boards.get(target.id);
  assert.deepEqual(transferred.workPackages,[...originalTarget.workPackages,...originalSource.workPackages.filter(item=>!['stays','keep'].includes(item.id)).map(item=>item.id==='move'?{...item,parentId:null,order:6}:item)]);
  assert.deepEqual(transferred.boardColumns,[...originalTarget.boardColumns,
    {id:'missing-first',name:'Awaiting review',color:'#0078D4',order:10},
    {id:'missing-last',name:'Approval',color:'#2563EB',order:11}
  ],'same IDs are reused, same names with different IDs remain distinct, and unused columns are not added');
  assert.deepEqual(validateData(JSON.parse(JSON.stringify(after))),after);
  const reverse=transferTrackLane(after,target.id,'move',source.id);
  assert.deepEqual(records(reverse).get(target.id).workPackages,originalTarget.workPackages,'independent boards also work as a source to a legacy destination');
  assert.deepEqual(records(reverse).get(source.id).workPackages.find(item=>item.id==='direct'),originalSource.workPackages.find(item=>item.id==='direct'));
});
test('invalid Track transfers reject work and column collisions or capacity without partial movement',()=>{
  const raw=createSeed(),[source,target]=raw.nodes.slice(1,3);
  source.isProject=target.isProject=true;
  source.boardColumns=[...DEFAULT_BOARD_COLUMNS,{id:'custom',name:'Source review',color:'#0078D4'}];
  source.workPackages=[{id:'move',name:'Sprint',date:'',detail:''},{id:'child',name:'Card',date:'',detail:'',parentId:'move',columnId:'custom'}];
  const before=validateData(raw);
  for(const [id,lane,dest,message] of [[source.id,'move',source.id,/另一条/],[source.id,'move','different-customer-track',/另一条/],['missing','move',target.id,/另一条/],[source.id,'child',target.id,/只能转移/]]){
    assert.throws(()=>transferTrackLane(before,id,lane,dest),message);
  }
  for(const [change,message] of [
    [node=>node.workPackages=[{id:'child',name:'Existing ID',date:'',detail:''}],/相同 ID/],
    [node=>node.boardColumns=[...DEFAULT_BOARD_COLUMNS,{id:'custom',name:'Unrelated column',color:'#0078D4'}],/同一列 ID/],
    [node=>node.boardColumns=[...DEFAULT_BOARD_COLUMNS,...Array.from({length:9},(_,i)=>({id:`extra-${i}`,name:`Extra ${i}`}))],/12 列/],
    [node=>node.workPackages=Array.from({length:99},(_,i)=>({id:`extra-${i}`,name:`Extra ${i}`,date:'',detail:''})),/100 个工作包/]
  ]){
    const graph=structuredClone(raw);change(graph.nodes.find(node=>node.id===target.id));
    const valid=validateData(graph),copy=structuredClone(valid);
    assert.throws(()=>transferTrackLane(valid,source.id,'move',target.id),message);
    assert.deepEqual(valid,copy);
  }
});
test('legacy dashed edges keep the last stored configuration, not the greatest order, after validating all records',()=>{
  const raw=createSeed(),[a,b,c]=raw.nodes.slice(0,3);
  raw.edges=[
    {id:'contains',source:a.id,target:b.id,type:'contains',order:8},
    {id:'first',source:a.id,target:b.id,type:'owns',order:199},
    {id:'external',source:a.id,target:c.id,type:'supports',order:95},
    {id:'previous',source:b.id,target:a.id,type:'resolves',order:80},
    {id:'last',source:b.id,target:a.id,type:'resolves',order:0}
  ];
  const before=structuredClone(raw),graph=validateData(raw);
  assert.deepEqual(graph.edges,[raw.edges[0],raw.edges[2],raw.edges[4]]);
  assert.deepEqual(validateData(graph),graph);
  assert.deepEqual(raw,before);
  for(const [revise,error] of [
    [next=>next.edges[1].id='last',/重复/],
    [next=>next.edges[1].source='outside',/悬空/],
    [next=>next.edges[1].order=-1,/顺序/],
    [next=>next.edges.push({...next.edges[0],id:'duplicate-tree'}),/重复/],
    [next=>next.edges.push({id:'cycle',source:b.id,target:a.id,type:'contains'}),/循环/]
  ]){
    const invalid=structuredClone(raw);revise(invalid);assert.throws(()=>validateData(invalid),error);
  }
});
test('a single save replaces either direction and retargeting retains the destination edge ID',()=>{
  const raw=createSeed(),[a,b,c]=raw.nodes.slice(0,3);
  raw.edges=[
    {id:'solid',source:a.id,target:b.id,type:'contains',order:8},
    {id:'first-pair',source:b.id,target:a.id,type:'resolves',order:2},
    {id:'second-pair',source:c.id,target:a.id,type:'owns',order:99}
  ];
  const graph=validateData(raw),noId=()=>{throw new Error('an existing pair does not allocate another edge');};
  const overwritten=saveNodeRelation(graph,{source:a.id,target:b.id,type:'supports'},noId);
  assert.equal(overwritten.edgeId,'first-pair');
  assert.deepEqual(overwritten.graph.edges,[raw.edges[0],{...raw.edges[1],source:a.id,target:b.id,type:'supports'},raw.edges[2]]);
  assert.deepEqual(saveNodeRelation(overwritten.graph,{source:a.id,target:b.id,type:'supports'},noId),overwritten);
  const retargeted=saveNodeRelation(overwritten.graph,{id:'first-pair',source:a.id,target:c.id,type:'relates'},noId);
  assert.equal(retargeted.edgeId,'second-pair');
  assert.deepEqual(retargeted.graph.edges,[raw.edges[0],{...raw.edges[2],source:a.id,target:c.id,type:'relates'}]);
  assert.throws(()=>saveNodeRelation(graph,{id:'missing',source:a.id,target:b.id,type:'supports'},noId),/不存在/);
});
test('direct pair saves use node IDs, replace the dashed pair, and keep containment and external edges untouched',()=>{
  const raw=createSeed(),[a,b,c]=raw.nodes.slice(0,3);
  b.title=a.title;
  raw.edges=[
    {id:'contains',source:a.id,target:b.id,type:'contains'},
    {id:'owned',source:a.id,target:b.id,type:'owns'},
    {id:'external',source:a.id,target:c.id,type:'supports'}
  ];
  const graph=validateData(raw),ids=[a.id,b.id];
  assert.deepEqual(directNodeRelations(graph,ids).map(e=>e.id),['contains','owned']);
  const changed=saveDirectNodeRelation(graph,ids,{type:'resolves',direction:'in'},()=>{throw new Error('replacement should not allocate an ID');});
  assert.equal(changed.edgeId,'owned');
  assert.deepEqual(changed.graph.edges,graph.edges.map(edge=>edge.id==='owned'?{...edge,type:'resolves',source:b.id,target:a.id}:edge));
  const edited=saveDirectNodeRelation(changed.graph,ids,{id:changed.edgeId,type:'relates',direction:'out'});
  assert.equal(edited.edgeId,'owned');
  assert.deepEqual(edited.graph.edges,graph.edges.map(edge=>edge.id==='owned'?{...edge,type:'relates'}:edge));
  assert.throws(()=>saveDirectNodeRelation(graph,ids,{id:'contains',type:'relates',direction:'out'}),/包含/);
  assert.throws(()=>saveDirectNodeRelation(graph,ids,{type:'contains',direction:'out'}),/包含/);
  assert.throws(()=>saveDirectNodeRelation(graph,ids,{id:'external',type:'relates',direction:'out'}),/不在/);
  assert.throws(()=>saveDirectNodeRelation(graph,[...ids,c.id],{type:'relates',direction:'out'}),/两个/);
});
test('board column colors migrate by stable ID, normalize safe hex and reject invalid backup values',()=>{
  const raw=createSeed(),project=raw.nodes[1];
  project.boardColumns=[{id:'done',name:'完成',order:0},{id:'todo',name:'待做',order:1},{id:'doing',name:'进行',order:2},{id:'review',name:'确认',order:3}];
  const migrated=validateData(raw);
  assert.deepEqual(migrated.nodes[1].boardColumns.map(c=>[c.id,c.color]),[['done','#94A3B8'],['todo','#22C55E'],['doing','#3B82F6'],['review','#3B82F6']]);
  project.boardColumns[3].color='#a1b2c3';
  const colored=validateData(raw);
  assert.equal(colored.nodes[1].boardColumns[3].color,'#A1B2C3');
  assert.deepEqual(validateData(JSON.parse(JSON.stringify(colored))),colored);
  for(const color of [null,1,'red','#abc','#11223344','var(--color)','#112233;display:none']){
    project.boardColumns[3].color=color;assert.throws(()=>validateData(raw),/列颜色/);
  }
});
test('Sprint completion is explicit and independent of child columns, dates or its legacy column field',()=>{
  const raw=createSeed(),project=raw.nodes[1];project.isProject=true;
  project.workPackages=[
    {id:'lane',name:'Sprint',completed:true,columnId:'todo',date:'2000-01-01',endDate:'2000-01-02',detail:''},
    {id:'card',parentId:'lane',name:'未完成工作',date:'',detail:'',columnId:'doing',completed:true},
    {id:'lane-2',name:'旧 Done 列不代替完成勾选',date:'',detail:'',completed:false,columnId:'done'},
    {id:'done-card',parentId:'lane-2',name:'已完成工作',date:'',detail:'',columnId:'done',completed:false}
  ];
  const normalized=validateData(raw),items=normalized.nodes[1].workPackages;
  assert.deepEqual(items.map(p=>[p.id,p.completed,p.columnId]),[['lane',true,'todo'],['card',false,'doing'],['lane-2',false,'done'],['done-card',true,'done']]);
  assert.deepEqual(validateData(JSON.parse(JSON.stringify(normalized))),normalized);
  items[0].completed=false;items[0].progress='in-progress';
  assert.equal(validateData(normalized).nodes[1].workPackages[0].completed,false,'past endDate does not write completion');
  assert.equal(items[1].columnId,'doing','completing a Sprint never moves its child');
});
test('explicit progress overrides legacy completion without moving columns and survives independent column moves',()=>{
  const raw=createSeed(),project=raw.nodes[1];project.isProject=true;
  project.workPackages=[
    {id:'lane',name:'Sprint',date:'',detail:'',completed:false,progress:'completed',columnId:'todo'},
    {id:'done-in-todo',parentId:'lane',name:'已完成但仍在待做列',date:'',detail:'',progress:'completed',columnId:'todo'},
    {id:'active-in-done',parentId:'lane',name:'进行中但仍在Done列',date:'2000-01-01',endDate:'2000-01-02',detail:'',progress:'in-progress',completed:true,columnId:'done'},
    {id:'manual-overdue',parentId:'lane',name:'手动过期',date:'',detail:'',progress:'overdue',columnId:'doing'},
    {id:'auto-in-done',parentId:'lane',name:'自动进度不再按列完成',date:'',detail:'',progress:'auto',completed:true,columnId:'done'}
  ];
  const graph=validateData(raw),items=graph.nodes[1].workPackages;
  assert.deepEqual(items.map(p=>[p.id,p.progress,p.completed,p.columnId]),[
    ['lane','completed',true,'todo'],['done-in-todo','completed',true,'todo'],
    ['active-in-done','in-progress',false,'done'],['manual-overdue','overdue',false,'doing'],['auto-in-done','auto',false,'done']
  ]);
  for(const id of ['done-in-todo','active-in-done','manual-overdue','auto-in-done']){
    const item=items.find(p=>p.id===id),moved=moveBoardCard(items,graph.nodes[1].boardColumns,id,item.columnId==='todo'?'done':'todo');
    assert.equal(moved.find(p=>p.id===id).progress,item.progress);
    assert.equal(moved.find(p=>p.id===id).completed,item.completed);
    assert.deepEqual(moved.filter(p=>p.id!==id).map(p=>[p.id,p.progress,p.completed,p.columnId]),items.filter(p=>p.id!==id).map(p=>[p.id,p.progress,p.completed,p.columnId]));
  }
  const legacy=structuredClone(items),old=legacy.find(p=>p.id==='active-in-done');delete old.progress;
  assert.equal(moveBoardCard(legacy,graph.nodes[1].boardColumns,old.id,'todo').find(p=>p.id===old.id).progress,'completed','old Done is migrated before changing its column');
  old.columnId='todo';old.completed=false;
  assert.equal(moveBoardCard(legacy,graph.nodes[1].boardColumns,old.id,'done').find(p=>p.id===old.id).progress,'auto','moving an old active record to Done is not mistaken for old completion data');
  assert.deepEqual(validateData(JSON.parse(JSON.stringify(graph))),graph);
  for(const progress of [null,'doing','done','',false,{}]){
    const invalid=structuredClone(graph);invalid.nodes[1].workPackages[0].progress=progress;
    assert.throws(()=>validateData(invalid),/进度/);
  }
});
test('work packages migrate legacy dates, retain explicit sibling order and completion groups, and reject invalid hierarchies',()=>{
  const raw=createSeed(),project=raw.nodes[1];project.isProject=true;
  project.workPackages=[
    {id:'a',name:'交付',date:'2026-12-10',detail:'旧内容',expanded:true},
    {id:'b',name:'评审',date:'2026-12-01',detail:'',expanded:false}
  ];
  let graph=validateData(raw),items=graph.nodes[1].workPackages;
  assert.deepEqual(sortWorkPackages(items).map(p=>p.id),['b','a']);
  items.push({id:'c',name:'子记录',date:'',detail:'做了什么',expanded:false,parentId:'a',completed:false,order:0,width:160});
  graph=moveWorkPackage(validateData(graph),'demo-1','a','b');
  items=graph.nodes[1].workPackages;
  assert.deepEqual(sortWorkPackages(items.filter(p=>!p.parentId)).map(p=>p.id),['a','b']);
  assert.equal(items.find(p=>p.id==='c').parentId,'a');
  items.find(p=>p.id==='a').completed=true;
  assert.deepEqual(sortWorkPackages(items.filter(p=>!p.parentId)).map(p=>p.id),['b','a']);
  assert.equal(items.find(p=>p.id==='c').completed,false,'completion is independent of descendants');
  items.find(p=>p.id==='a').completed=false;
  assert.deepEqual(sortWorkPackages(items.filter(p=>!p.parentId)).map(p=>p.id),['a','b']);
  assert.deepEqual(validateData(JSON.parse(JSON.stringify(graph))),graph);
  assert.throws(()=>moveWorkPackage(graph,'demo-1','b','c'),/同级/);
  const cycle=structuredClone(graph);cycle.nodes[1].workPackages.find(p=>p.id==='a').parentId='c';
  assert.throws(()=>validateData(cycle),/循环/);
  const orphan=structuredClone(graph);orphan.nodes[1].workPackages[0].parentId='missing';
  assert.throws(()=>validateData(orphan),/上级/);
  const bad=structuredClone(graph);bad.nodes[1].workPackages[0].completed='yes';
  assert.throws(()=>validateData(bad),/完成状态/);
});
test('project canvas projection preserves original folds and relations, avoids ID collisions and lays out nested work without overlap',()=>{
  const raw=createSeed();raw.nodes[1].isProject=true;raw.nodes[1].collapsed=true;
  raw.nodes[1].workPackages=[
    {id:'a',name:'工作包',date:'2026-12-01',detail:'较长工作内容'.repeat(10),expanded:false},
    {id:'b',name:'子记录',date:'',detail:'已完成说明',expanded:false,parentId:'a',completed:true}
  ];
  raw.nodes.push({...structuredClone(raw.nodes[2]),id:JSON.stringify(['work','demo-1','a'])});
  const graph=validateData(raw),original=structuredClone(graph),projection=projectWorkPackages(graph,'demo-1');
  assert.equal(projection.packages.size,2);
  assert.equal(new Set(projection.graph.nodes.map(n=>n.id)).size,projection.graph.nodes.length);
  assert(!projection.graph.nodes.some(n=>n.id==='demo-4'),'the original folded business subtree stays folded');
  const sizes=dimensions(projection.graph);projection.graph.nodes=compactLayout(projection.graph,sizes);assertLayout(projection.graph,sizes);
  const workNodes=projection.graph.nodes.filter(n=>n.workPackage),child=workNodes.find(n=>n.workPackage.id==='b');
  assert.equal(child.workPackage.date,'');assert.equal(child.workPackage.completed,true);
  assert(projection.graph.edges.some(e=>e.source===workNodes.find(n=>n.workPackage.id==='a').id&&e.target===child.id));
  assert.deepEqual(graph,original,'opening work is a read-only projection of real project data');
  assert.equal(projectWorkPackages(graph,null).packages.size,0);
});
test('work dates are independently optional, preserve old milestones and reject invalid or reversed ranges',()=>{
  const raw=createSeed();raw.nodes[1].isProject=true;
  raw.nodes[1].workPackages=[
    {id:'milestone',name:'旧日期点',date:'2028-02-29',detail:''},
    {id:'range',name:'真实工期',date:'2028-02-28',endDate:'2028-03-02',detail:'范围记录'},
    {id:'unscheduled',name:'未排期',date:'',detail:''},
    {id:'deadline',name:'仅截止日期',date:'',endDate:'2028-03-01',detail:''}
  ];
  const graph=validateData(raw),items=graph.nodes[1].workPackages;
  assert.equal(items[0].endDate,'');assert.equal(items[1].endDate,'2028-03-02');assert.equal(items[2].date,'');
  assert.equal(items[3].date,'');assert.equal(items[3].endDate,'2028-03-01');
  const memory=new Map(),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)};
  persist(storage,graph);assert.deepEqual(restore(storage),graph);
  for(const [date,endDate]of [['2028-03-02','2028-03-01'],['','2027-02-29'],['2028-02-28','2027-02-29'],['2028-02-28',null]]){
    const invalid=structuredClone(graph);Object.assign(invalid.nodes[1].workPackages[1],{date,endDate});
    assert.throws(()=>validateData(invalid),/日期/);
    assert.deepEqual(restore(storage),graph,'rejected interval cannot alter persisted data');
  }
});
test('work comments retain independent immutable snapshots and validate bounded timestamped history before persistence',()=>{
  const raw=createSeed(),project=raw.nodes[1];project.isProject=true;
  const comment={id:'comment-1',text:'  第一条评论\n保留换行  ',createdAt:'2026-11-27T10:00:00.000Z',updatedAt:'2026-11-27T10:05:00.000Z'};
  project.workPackages=[{id:'lane',name:'Sprint',date:'',detail:'',comments:[comment]},{id:'empty',name:'旧记录',date:'',detail:''}];
  const snapshot=structuredClone(raw),graph=validateData(raw),items=graph.nodes[1].workPackages;
  assert.deepEqual(raw,snapshot,'validation never mutates imported comment history');
  assert.equal(items[0].comments[0].text,'第一条评论\n保留换行');
  assert.deepEqual(items[1].comments,[],'old data has an empty history without invented timestamps');
  comment.text='另一个内存对象的修改';
  assert.equal(items[0].comments[0].text,'第一条评论\n保留换行');
  const memory=new Map(),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)};
  persist(storage,graph);assert.deepEqual(restore(storage),graph);
  for(const comments of [
    null,[null],[[]],[{...comment,id:''}],[{...comment,text:' \n '}],[{...comment,text:'x'.repeat(10001)}],
    [comment,{...comment}],[{...comment,createdAt:'2026-02-30T10:00:00.000Z'}],
    [{...comment,updatedAt:'2026-11-27'}],[{...comment,createdAt:null}],
    [{...comment,updatedAt:'2026-11-27T09:00:00.000Z'}],
    Array.from({length:101},(_,index)=>({...comment,id:`c-${index}`}))
  ]){
    const invalid=structuredClone(graph);invalid.nodes[1].workPackages[0].comments=comments;
    assert.throws(()=>validateData(invalid),/评论/);
    assert.deepEqual(restore(storage),graph,'rejected history cannot overwrite the saved graph');
  }
});
test('auto layout centers parents with unequal child heights and keeps variable-width subtrees separate',()=>{
  const data=createSeed();data.nodes[0].width=640;data.nodes[1].width=480;data.nodes[2].width=160;
  const sizes=dimensions(data);data.nodes=compactLayout(data,sizes);assertLayout(data,sizes);
  assert(data.nodes.find(n=>n.id==='demo-1').x>=data.nodes[0].x+640+24);
  const baseline=structuredClone(data.nodes);
  data.nodes.forEach(n=>{n.x=-999;n.y=999;});
  assert.deepEqual(compactLayout(data,sizes),baseline,'legacy manual coordinates do not affect auto layout');
});
const compactSizes=graph=>Object.fromEntries(graph.nodes.map(n=>[n.id,{width:n.width,height:n.subtitle?62.796875:32}]));
function storyGeometry(graph,sizes) {
  const {nodes,edges}=visibleGraph({...graph,nodes:compactLayout(graph,sizes)});
  const boxes=Object.fromEntries(nodes.map(n=>[n.id,{...n,...sizes[n.id]}]));
  const height=Math.max(...nodes.map(n=>n.y+sizes[n.id].height))-Math.min(...nodes.map(n=>n.y));
  const gap=boxes.delivery.y-boxes.tech.y-boxes.tech.height;
  for(const [i,n] of nodes.entries())for(const other of nodes.slice(i+1))
    assert(!intersects(boxes[n.id],boxes[other.id],GAP-1e-8),`card clearance for ${n.id} and ${other.id}`);
  const curves=edges.filter(e=>e.type==='contains').map(({source,target})=>{
    const numbers=containmentPath(boxes[source],boxes[target],sizes).match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi).map(Number);
    const point=t=>[0,1].map(i=>(1-t)**3*numbers[i]+3*(1-t)**2*t*numbers[i+2]+3*(1-t)*t*t*numbers[i+4]+t**3*numbers[i+6]);
    return {source,target,point};
  });
  return {nodes,boxes,curves,height,gap};
}
const insideStoryBox=([x,y],b,margin=0)=>x>b.x-margin+1e-8&&x<b.x+b.width+margin-1e-8&&y>b.y-margin+1e-8&&y<b.y+b.height+margin-1e-8;
test('ordered branches use a right-side pocket but yield to a cubic before widening reaches a card',()=>{
  const graph=storyCompactGraph(),sizes=compactSizes(graph),original=structuredClone(graph);
  const expanded=storyGeometry(graph,sizes);
  assert.deepEqual(graph,original,'layout does not persist or rewrite graph metadata');
  assert(expanded.height<470);
  assertLayout({...graph,nodes:expanded.nodes},sizes);
  const lead=graph.nodes.find(n=>n.id==='lead');
  lead.collapsed=true;
  const folded=storyGeometry(graph,sizes);
  assert(folded.height<expanded.height&&folded.gap+100<expanded.gap);
  for(const width of [214,640,160]){
    lead.width=sizes.lead.width=width;
    const result=storyGeometry(graph,sizes);
    for(const node of result.nodes)assert.equal(node.x,expanded.boxes[node.id].x,'only hidden lead descendants would change column');
    assertLayout({...graph,nodes:compactLayout(graph,sizes)},sizes);
    const curve=result.curves.find(e=>e.source==='dev'&&e.target==='infra'),{boxes}=result;
    const ghost={...boxes.lead,y:boxes.dev.y+folded.boxes.lead.y-folded.boxes.dev.y};
    if(width===214){
      assert(!Object.values(boxes).some(n=>n!==boxes.lead&&intersects(ghost,n)),'old position still satisfies card spacing');
      assert(insideStoryBox(curve.point(.45),ghost),'the actual cubic, not a card, crosses the old candidate');
      assert(result.gap>folded.gap+40);
    }else if(width===640)assert.equal(result.height,535.578125,'no pocket remains when even the extreme cards overlap in x');
    else assert.deepEqual(result.nodes,folded.nodes,'shrinking restores precisely the compact geometry');
    for(let i=0;i<=256;i++)assert(!insideStoryBox(curve.point(i/256),boxes.lead,6),'neighboring cubic keeps clearance');
  }
});
test('fractional measurements, multiple roots and extra containment retain the required spacing and links',()=>{
  const graph=storyCompactGraph();
  graph.nodes.push({...graph.nodes[0],id:'peer',order:1});
  const sizes=compactSizes(graph),base=storyGeometry(graph,sizes);
  assert(base.boxes.peer.y>=70+465+GAP&&base.boxes.peer.y<70+470+GAP,'separate roots still stack around a compact component');
  graph.edges.push({id:'extra-parent',source:'tech',target:'dev',type:'contains',order:30});
  const shared=storyGeometry(graph,sizes);
  assert.equal(shared.boxes.peer.y,70+583.578125+GAP,'a multi-parent visible forest keeps the rectangular spacing');
  assert.equal(shared.curves.length,15,'the extra containment path is still drawn');
  graph.edges.pop();
  for(const [i,{id}] of graph.nodes.entries()){
    sizes[id].height+=i*.000137;sizes[id].width+=.0002;
  }
  const measured=storyGeometry(graph,sizes);
  assert(measured.gap<175,'subpixel geometry still compacts');
  for(const {source,target,point} of measured.curves){
    for(let i=0;i<=128;i++)for(const [id,b] of Object.entries(measured.boxes)){
      if(id!==source&&id!==target)assert(!insideStoryBox(point(i/128),b),`solid ${source} -> ${target} misses ${id}`);
    }
  }
  sizes.dev.width=192+LEVEL_GAP-20;
  assert(storyGeometry(graph,sizes).gap>290,'nonstandard primary channel keeps the rectangular spacing');
});
test('a very steep fan-out does not clip the adjacent sibling with its selected stroke',()=>{
  const graph=storyCompactGraph();
  graph.nodes.find(n=>n.id==='lead').collapsed=true;
  const sizes=compactSizes(graph);
  for(let i=0;i<20;i++){
    const id=`long-${i}`;
    graph.nodes.push({id,width:160});sizes[id]={width:160,height:19000};
    graph.edges.push({id:`edge-${id}`,source:'root',target:id,type:'contains',order:i});
  }
  for(const edge of graph.edges)if(edge.target==='tech'||edge.target==='delivery')edge.order+=20;
  const layout=storyGeometry(graph,sizes);
  const {point}=layout.curves.find(e=>e.source==='root'&&e.target==='delivery');
  for(let i=4800;i<5000;i++){
    const t=i/5000,[x,y]=point(t),[nextX,nextY]=point(t+.00001),dx=nextX-x,dy=nextY-y;
    const radius=1.25/Math.hypot(dx,dy);
    assert(!insideStoryBox([x+radius*dy,y-radius*dx],layout.boxes.tech),'selected stroke stays out of the preceding card');
  }
  assert.equal(layout.gap,267.7890625,'keep the original separation in this exceptionally steep component');
});
test('folding and reopening recenters parents, hides incident lines and restores the layout',()=>{
  const data=createSeed(),sizes=dimensions(data);data.nodes=compactLayout(data,sizes);
  const original=structuredClone(data.nodes);
  data.nodes.find(n=>n.id==='demo-1').collapsed=true;data.nodes=compactLayout(data,sizes);
  assertLayout(data,sizes);
  const graph=visibleGraph(data),ids=new Set(graph.nodes.map(n=>n.id));
  assert(!ids.has('demo-10'));assert(graph.edges.every(e=>ids.has(e.source)&&ids.has(e.target)));
  data.nodes.find(n=>n.id==='demo-1').collapsed=false;data.nodes=compactLayout(data,sizes);
  assert.deepEqual(data.nodes,original);assertLayout(data,sizes);
});
test('resizing an intermediate card keeps its left edge and every unrelated branch x unchanged',()=>{
  const data=createSeed();let sizes=dimensions(data);
  data.nodes.push({...data.nodes.find(n=>n.id==='demo-10'),id:'branch-b-issue',order:99});
  data.edges.push({id:'branch-b-link',source:'demo-6',target:'branch-b-issue',type:'contains',order:99});
  sizes=dimensions(data);
  data.nodes=compactLayout(data,sizes);
  const baseline=new Map(data.nodes.map(n=>[n.id,n.x]));
  const untouched=['demo-2','demo-6','branch-b-issue','demo-3','demo-7','demo-8','demo-9','demo-14'];
  for(const width of [224,320,480,640,480,224]){
    data.nodes.find(n=>n.id==='demo-4').width=width;
    sizes=dimensions(data);data.nodes=compactLayout(data,sizes);assertLayout(data,sizes);
    assert.equal(data.nodes.find(n=>n.id==='demo-4').x,baseline.get('demo-4'));
    for(const id of untouched)assert.equal(data.nodes.find(n=>n.id===id).x,baseline.get(id),`${id} must not shift horizontally`);
    const restored=validateData(JSON.parse(JSON.stringify(data)));
    assert.deepEqual(compactLayout(restored,sizes),validateData(data).nodes);
  }
});
test('shared DAG descendants remain unique and visible through an expanded parent',()=>{
  const data=createSeed(),sizes=dimensions(data);
  data.edges.push({id:'shared',source:'demo-2',target:'demo-4',type:'contains',order:20});
  data.nodes=compactLayout(data,sizes);assertLayout(data,sizes);
  data.nodes.find(n=>n.id==='demo-1').collapsed=true;data.nodes=compactLayout(data,sizes);
  assertLayout(data,sizes);assert(visibleGraph(data).nodes.some(n=>n.id==='demo-4'));
});
test('backup preserves widths, project work packages, dates, expansion and explicit structure order',()=>{
  const data=createSeed();data.nodes[1].isProject=true;data.nodes[1].width=480;
  data.nodes[1].workPackages=[{id:'p1',name:'评审',date:'2026-12-01',detail:'确认试点范围',expanded:true}];
  const memory=new Map(),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)};
  persist(storage,data);assert.deepEqual(restore(storage),validateData(data));
  memory.set(STORAGE_KEY,'{broken');assert.throws(()=>restore(storage));assert.equal(memory.get(STORAGE_KEY),'{broken');
});
test('old backups default optional content, widths, project flags, packages and sibling order',()=>{
  const data=createSeed();
  data.nodes.forEach(n=>{delete n.subtitle;delete n.width;delete n.isProject;delete n.workPackages;delete n.order;delete n.leftColor;delete n.highlightColor;delete n.highlighted;});
  data.edges.forEach(e=>delete e.order);
  const result=validateData(data);
  assert(result.nodes.every((n,i)=>n.subtitle===''&&n.width===WIDTH&&!n.isProject&&n.workPackages.length===0&&n.order===i&&n.leftColor===''&&!n.highlighted&&n.highlightColor===DEFAULT_HIGHLIGHT_COLOR));
  assert(result.edges.every((e,i)=>e.order===i));
  data.nodes[0].subtitle=' \n\t ';assert.equal(validateData(data).nodes[0].subtitle,'');
});
test('left color and bookmark highlight persist independently and reject non-palette CSS',()=>{
  const data=createSeed();data.nodes[0].leftColor='#0078D4';data.nodes[0].highlighted=true;
  assert.equal(validateData(data).nodes[0].highlightColor,'#FF5C39');
  data.nodes[0].highlightColor='#FFFFFF';data.nodes[0].highlighted=false;
  const memory=new Map(),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)};
  persist(storage,data);const node=restore(storage).nodes[0];
  assert.equal(node.leftColor,'#0078D4');assert.equal(node.highlightColor,'#FFFFFF');assert.equal(node.highlighted,false);
  for(const value of ['red','#123456','url(https://example.com)',';background:red',null]){
    data.nodes[0].leftColor=value;assert.throws(()=>validateData(data));
  }
});
test('rejects invalid imports before storage is touched',()=>{
  const bad=[
    d=>d.nodes[0].x=Infinity,d=>d.nodes[0].title=' ',d=>d.nodes[0].type='__proto__',
    d=>d.nodes[1].id=d.nodes[0].id,d=>d.edges[0].target='missing',
    d=>d.edges.push({...d.edges[0],id:'duplicate'}),
    d=>d.edges.push({id:'cycle',source:'demo-1',target:'demo-0',type:'contains'}),
    ...[MIN_WIDTH-1,MAX_WIDTH+1,NaN,'224',null].map(width=>d=>d.nodes[0].width=width),
    d=>d.nodes[0].isProject='yes',d=>d.nodes[0].order=-1,
  ];
  for(const mutate of bad){
    const data=createSeed();mutate(data);let written=false;
    assert.throws(()=>persist({setItem:()=>{written=true;}},data));assert.equal(written,false);
  }
});
test('timeline sorts actual dates and leaves undated work packages at the end',()=>{
  const packages=[
    {id:'a',name:'未排期',date:''},{id:'b',name:'交付',date:'2026-12-10'},
    {id:'c',name:'评审',date:'2026-12-01'},{id:'d',name:'验证',date:'2026-12-01'},
  ];
  const ordered=sortWorkPackages(packages);
  assert.equal(ordered.at(-1).id,'a');assert.equal(ordered[2].id,'b');
  assert.deepEqual(packages.map(p=>p.id),['a','b','c','d']);
});
test('work package validation rejects invalid calendar dates, duplicate IDs and invalid state',()=>{
  const base={id:'p',name:'评审',date:'2026-12-01',detail:'内容',expanded:false};
  for(const change of [p=>p.date='2026-02-30',p=>p.date='2026-13-01',p=>p.date='0000-01-01',p=>p.name=' ',p=>p.expanded='yes']){
    const data=createSeed(),p={...base};change(p);data.nodes[0].workPackages=[p];assert.throws(()=>validateData(data));
  }
  const data=createSeed();data.nodes[0].workPackages=[base,{...base}];assert.throws(()=>validateData(data));
  data.nodes[0].workPackages=[{...base,date:'2028-02-29'}];assert.equal(validateData(data).nodes[0].workPackages[0].date,'2028-02-29');
});
test('structured moves reorder siblings, promote, reparent with subtree and preserve semantic links',()=>{
  const original=createSeed(),semantic=original.edges.filter(e=>e.type!=='contains');
  let data=moveNode(original,'demo-1',{parentId:'demo-0',beforeId:'demo-3'});
  const children=id=>data.edges.filter(e=>e.type==='contains'&&e.source===id).sort((a,b)=>a.order-b.order).map(e=>e.target);
  assert.deepEqual(children('demo-0'),['demo-2','demo-1','demo-3']);
  data=moveNode(data,'demo-4',{parentId:'demo-0',beforeId:'demo-2'});
  assert.equal(data.edges.find(e=>e.type==='contains'&&e.target==='demo-4').source,'demo-0');
  assert(data.edges.some(e=>e.source==='demo-4'&&e.target==='demo-11'));
  data.nodes.find(n=>n.id==='demo-2').collapsed=true;
  data=moveNode(data,'demo-4',{parentId:'demo-2'});
  assert(!data.nodes.find(n=>n.id==='demo-2').collapsed);
  assert.deepEqual(data.edges.filter(e=>e.type!=='contains'),semantic);
  const sizes=dimensions(data);data.nodes=compactLayout(data,sizes);assertLayout(data,sizes);
  data=moveNode(data,'demo-4',{parentId:null});assert(!data.edges.some(e=>e.type==='contains'&&e.target==='demo-4'));
});
test('structured moves reject cycles, invalid insertion and ambiguous multi-parent source',()=>{
  const data=createSeed(),before=JSON.stringify(data);
  assert.throws(()=>moveNode(data,'demo-1',{parentId:'demo-12'}),/后代/);
  assert.throws(()=>moveNode(data,'demo-1',{parentId:'demo-1'}),/自身/);
  assert.throws(()=>moveNode(data,'demo-1',{parentId:'demo-2',beforeId:'demo-7'}),/层级/);
  assert.equal(JSON.stringify(data),before);
  data.edges.push({id:'shared',source:'demo-2',target:'demo-4',type:'contains',order:99});
  assert.throws(()=>moveNode(data,'demo-4',{parentId:'demo-3'}),/多个父级/);
});
test('500 variable-size cards remain centered and non-overlapping under auto layout',()=>{
  const nodes=Array.from({length:500},(_,i)=>({id:`n${i}`,order:i,width:160+(i*79)%480,x:999,y:999,collapsed:false}));
  const edges=nodes.slice(1).map((n,i)=>({id:`e${i}`,source:`n${Math.floor(i/3)}`,target:n.id,type:'contains',order:i}));
  const data={nodes,edges},sizes=Object.fromEntries(nodes.map((n,i)=>[n.id,{width:n.width,height:70+(i*31)%450}]));
  data.nodes=compactLayout(data,sizes);assertLayout(data,sizes);
});
test('relative creation inserts the next sibling, appends children, expands parents and handles roots without changing semantic links',()=>{
  const original=createSeed(),semantic=original.edges.filter(e=>e.type!=='contains');
  original.nodes[1].width=480;
  let graph=addRelativeNode(original,'demo-1','sibling','sibling');
  const children=id=>graph.edges.filter(e=>e.type==='contains'&&e.source===id).sort((a,b)=>a.order-b.order).map(e=>e.target);
  assert.deepEqual(children('demo-0'),['demo-1','sibling','demo-2','demo-3']);
  graph.nodes.find(n=>n.id==='demo-1').collapsed=true;
  graph=addRelativeNode(graph,'demo-1','child','child');
  assert.deepEqual(children('demo-1'),['demo-4','demo-5','child']);
  assert.equal(graph.nodes.find(n=>n.id==='demo-1').collapsed,false);
  graph=addRelativeNode(graph,'demo-0','sibling','root');
  assert(!graph.edges.some(e=>e.type==='contains'&&e.target==='root'));
  assert.deepEqual(graph.nodes.filter(n=>!graph.edges.some(e=>e.type==='contains'&&e.target===n.id)).sort((a,b)=>a.order-b.order).map(n=>n.id),['demo-0','root']);
  assert.deepEqual(graph.edges.filter(e=>e.type!=='contains'),semantic);
  assert(graph.nodes.filter(n=>['sibling','child','root'].includes(n.id)).every(n=>n.width===MIN_WIDTH));
  assert(original.nodes.every(n=>graph.nodes.find(item=>item.id===n.id).width===n.width),'new minimal-width nodes do not reset any existing saved width');
  assert.equal(original.nodes.length,15);
  graph.edges.push({id:'another-parent',source:'demo-2',target:'demo-4',type:'contains',order:99});
  assert.throws(()=>addRelativeNode(graph,'demo-4','sibling','ambiguous'),/多个包含父级/);
  assert(addRelativeNode(graph,'demo-4','child','unambiguous').nodes.some(n=>n.id==='unambiguous'));
  const sizes=dimensions(graph);graph.nodes=compactLayout(graph,sizes);assertLayout(graph,sizes);
});
test('compact geometry reduces horizontal and vertical whitespace without changing custom widths or unequal-height centering',()=>{
  const data={nodes:[{id:'p',width:480},{id:'a',width:160},{id:'b',width:640}],edges:[{source:'p',target:'a',type:'contains'},{source:'p',target:'b',type:'contains'}]};
  const sizes={p:{width:480,height:34},a:{width:160,height:80.5},b:{width:640,height:140.25}};
  data.nodes=compactLayout(data,sizes);
  const [p,a,b]=data.nodes;
  assert.equal(a.x-p.x-p.width,42);assert.equal(a.x-p.x-p.width,28*1.5);
  assert.equal(b.y-a.y-sizes.a.height,16);assert(b.y-a.y-sizes.a.height<24);
  assert.deepEqual(data.nodes.map(n=>n.width),[480,160,640]);
  assertLayout(data,sizes);
});
test('default branch colors follow ordered L2 standards and matching L3+ lights, while manual colors survive moves and backups',()=>{
  const base=createSeed().nodes[0],nodes=[{...base,id:'root',leftColor:''}],edges=[];
  const standard=['#8DE971','#49C5B1','#0078D4','#8661C5','#C03BC4','#F4364C','#FF5C39','#FFB900','#BF9474'];
  const light=['#D4EC8E','#B9DCD2','#8DC8E8','#C5B4E3','#D59ED7','#FFB3BB','#FFA38B','#FFE399','#E1D3C7'];
  for(let i=0;i<9;i++){
    for(const prefix of ['branch','child','grand'])nodes.push({...base,id:`${prefix}${i}`,leftColor:''});
    for(const [source,target]of [['root',`branch${i}`],[`branch${i}`,`child${i}`],[`child${i}`,`grand${i}`]])edges.push({id:`e${edges.length}`,source,target,type:'contains',order:i});
  }
  let graph=validateData({version:1,nodes,edges}),colors=nodeColors(graph);
  assert.equal(colors.get('root').actual,'#454142');
  for(let i=0;i<9;i++){
    assert.equal(colors.get(`branch${i}`).actual,standard[i]);
    assert.equal(colors.get(`child${i}`).actual,light[i]);
    assert.equal(colors.get(`grand${i}`).actual,light[i]);
  }
  graph.nodes.find(n=>n.id==='branch0').leftColor='#F4364C';
  graph.nodes.find(n=>n.id==='child0').leftColor='#0078D4';
  colors=nodeColors(graph);
  assert.equal(colors.get('branch0').automatic,'#8DE971');
  assert.equal(colors.get('grand0').actual,'#FFB3BB');
  assert.equal(colors.get('child0').actual,'#0078D4');
  graph=moveNode(graph,'child1',{parentId:'branch4'});
  assert.equal(nodeColors(graph).get('child1').actual,'#D59ED7');
  assert.equal(nodeColors(graph).get('grand1').actual,'#D59ED7');
  graph=moveNode(graph,'child0',{parentId:'branch4'});
  assert.equal(nodeColors(graph).get('child0').actual,'#0078D4');
  const restored=validateData(JSON.parse(JSON.stringify(graph)));
  assert.deepEqual(nodeColors(restored),nodeColors(graph));
  assert.equal(restored.nodes.find(n=>n.id==='child0').leftColor,'#0078D4');
  delete restored.nodes.find(n=>n.id==='child1').leftColor;
  assert.equal(nodeColors(validateData(restored)).get('child1').actual,'#D59ED7');
});
