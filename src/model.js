import { t } from './i18n.js';
export const TYPES = { customer: '主体', business: '业务', service: '服务', issue: '问题', solution: '解决方案', organization: '组织 / 合作方', person: '人员' };
export const RELATIONS = {
  contains: '包含', owns: '负责', supports: '支持', resolves: '解决', relates: '关联',
  depends: '依赖', impacts: '影响', reports: '汇报给', covers: '覆盖'
};
export const STATUSES = ['未开始', '进行中', '待客户确认', '已完成', '有风险'];
export const STORAGE_KEY = 'udon.workspace.v1';
export const WIDTH = 224;
export const MIN_WIDTH = 160;
export const NEW_NODE_WIDTH = MIN_WIDTH;
export const MAX_WIDTH = 640;
export const WIDTH_SNAP_PX = 7;
export const GAP = 16;
export const LEVEL_GAP = 42;
const MAX_GRAPH_EDGES = 2000;
export const PALETTE = [
  [['纯白',255,255,255],['冷白',244,243,245],['暖白',255,248,243]],
  [['暖浅灰',232,230,223],['中灰',215,210,203],['暖灰',140,130,121]],
  [['浅灰',217,217,214],['冷灰',177,179,179],['深灰',69,65,66]],
  [['浅棕',225,211,199],['棕色',191,148,116],['深棕',92,71,56]],
  [['浅黄',255,227,153],['黄色',255,185,0],['深黄',127,90,26]],
  [['浅橙',255,163,139],['橙色',255,92,57],['深橙',115,57,29]],
  [['浅红',255,179,187],['红色',244,54,76],['深红',115,38,47]],
  [['浅洋红',213,158,215],['洋红',192,59,196],['深洋红',112,37,115]],
  [['浅紫',197,180,227],['紫色',134,97,197],['深紫',70,54,104]],
  [['浅蓝',141,200,232],['蓝色',0,120,212],['深蓝',42,68,111]],
  [['浅青',185,220,210],['青色',73,197,177],['深青',34,91,98]],
  [['浅绿',212,236,142],['绿色',141,233,113],['深绿',7,100,29]],
  [['蓝黑',9,31,44],['纯黑',0,0,0],['棕黑',41,24,23]],
].flatMap((colors,column)=>colors.map(([name,r,g,b],row)=>({name,rgb:[r,g,b],column,row,value:'#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase()})));
export const DEFAULT_HIGHLIGHT_COLOR = '#FF5C39';
const paletteValues=new Set(PALETTE.map(c=>c.value));
export const DEFAULT_BOARD_COLOR='#3B82F6';
export const WORK_PROGRESS=Object.freeze(['auto','in-progress','overdue','completed']);
export const DEFAULT_BOARD_COLUMNS=Object.freeze([
  Object.freeze({id:'todo',name:'To Do',order:0,color:'#22C55E'}),
  Object.freeze({id:'doing',name:'Doing',order:1,color:DEFAULT_BOARD_COLOR}),
  Object.freeze({id:'done',name:'Done',order:2,color:'#94A3B8'})
]);
const inlineTrackId=node=>node.legacyTrackId??node.id;
export function trackHasContent(board) {
  return Boolean(board.workPackages?.length||board.boardColumns?.some((column,index)=>{
    const original=DEFAULT_BOARD_COLUMNS[index];
    return !original||column.id!==original.id||column.name!==original.name||column.order!==original.order||column.color!==original.color;
  }));
}
function hasInlineTrackHistory(node) {
  return node.legacyTrackId!==undefined||trackHasContent(node);
}
export function listTracks(data,{includePaused=false}={}) {
  const shared=new Map((data.tracks??[]).map(track=>[track.primaryNodeId,track]));
  const active=[],paused=[],legacy=[];
  for(const primary of data.nodes){
    const board=shared.get(primary.id),id=inlineTrackId(primary);
    if(primary.isProject)active.push({id:board?.id??id,primary,board:board??primary,paused:false});
    else if(includePaused&&(primary.trackPaused||board))paused.push({id:board?.id??id,primary,board:board??primary,paused:true});
    // A promoted primary may still hold an older, inactive inline board.
    if(includePaused&&(board||!primary.isProject&&!primary.trackPaused)&&hasInlineTrackHistory(primary)){
      legacy.push({id,primary,board:primary,paused:true});
    }
  }
  return includePaused?[...active,...paused,...legacy]:active;
}
export function trackStoryNeighborIds(data,primaryNodeId) {
  const neighbors=new Set();
  for(const {source,target,type} of data.edges){
    if(type==='contains')continue;
    if(source===primaryNodeId)neighbors.add(target);
    else if(target===primaryNodeId)neighbors.add(source);
  }
  return [...neighbors];
}
export function setTrackPrimary(data,id,nodeId) {
  const next=structuredClone(data),track=listTracks(next).find(item=>item.id===id),target=next.nodes.find(node=>node.id===nodeId);
  if(!track||!target)throw new Error(t('请选择当前工作区的有效事项和节点。'));
  if(nodeId===track.primary.id)return data;
  if(!trackStoryNeighborIds(next,track.primary.id).includes(nodeId))throw new Error(t('请从当前主节点的直接虚线关联中选择新主节点。'));
  if(target.isProject||target.trackPaused)throw new Error(t('该节点已是另一条事项的主节点，不能在这里设为主。'));
  if(track.board===track.primary){
    const {workPackages,boardColumns,status}=track.board;
    next.version=2;
    (next.tracks??=[]).push({id,primaryNodeId:nodeId,status,workPackages,boardColumns});
    track.primary.workPackages=[];track.primary.boardColumns=structuredClone(DEFAULT_BOARD_COLUMNS);
    delete track.primary.legacyTrackId;
  }else track.board.primaryNodeId=nodeId;
  track.primary.isProject=false;target.isProject=true;
  return validateData(next);
}
export function assertTrackPrimariesRetained(data,ids) {
  const selected=new Set(ids);
  if(listTracks(data,{includePaused:true}).some(track=>selected.has(track.primary.id)&&(!track.paused||trackHasContent(track.board))))throw new Error(t('track.lifecycle.primaryGuard'));
}
export function deleteTrack(data,nodeId,id) {
  const next=structuredClone(data),track=listTracks(next,{includePaused:true}).find(track=>track.primary.id===nodeId);
  if(!track||track.id!==id)throw new Error(t('track.lifecycle.selectionChanged'));
  const {primary,board}=track;
  if(board===primary){
    primary.workPackages=[];primary.boardColumns=structuredClone(DEFAULT_BOARD_COLUMNS);
    delete primary.legacyTrackId;
  }else{
    next.tracks=next.tracks.filter(record=>record!==board);
    // Do not reassign the removed board's identity to historical work on this node.
    if(hasInlineTrackHistory(primary)&&inlineTrackId(primary)===id)primary.legacyTrackId=crypto.randomUUID();
  }
  primary.isProject=false;
  delete primary.trackPaused;
  return validateData(next);
}
export function sortBoardItems(items) {
  return [...items].sort((a,b)=>(a.order||0)-(b.order||0)||a.id.localeCompare(b.id));
}
export function boardLaneSubtreeIds(items,id) {
  if(!items.some(item=>item.id===id&&item.boardRole==='lane'))throw new Error(t('只能转移看板上已有的事项。'));
  const children=new Map();
  for(const item of items){
    if(!children.has(item.parentId))children.set(item.parentId,[]);
    children.get(item.parentId).push(item.id);
  }
  const ids=new Set([id]);
  for(const parent of ids)for(const child of children.get(parent)??[])ids.add(child);
  return ids;
}
export function transferTrackLane(data,sourceId,laneId,targetId) {
  const next=structuredClone(data),tracks=listTracks(next);
  const source=tracks.find(track=>track.id===sourceId)?.board,target=tracks.find(track=>track.id===targetId)?.board;
  if(!source||!target||sourceId===targetId)throw new Error(t('请选择当前工作区的另一条事项看板。'));
  const movedIds=boardLaneSubtreeIds(source.workPackages,laneId);
  if(target.workPackages.some(item=>movedIds.has(item.id)))throw new Error(t('目标看板已有相同 ID 的工作项，未转移。'));
  const moved=source.workPackages.filter(item=>movedIds.has(item.id)),usedColumns=new Set(moved.map(item=>item.columnId));
  const defaultIds=new Set(DEFAULT_BOARD_COLUMNS.map(column=>column.id));
  const targetColumns=new Map(target.boardColumns.map(column=>[column.id,column]));
  const nextOrder=items=>Math.floor(Math.max(-1,...items.map(item=>item.order)))+1;
  let order=nextOrder(target.boardColumns);
  for(const column of sortBoardItems(source.boardColumns)){
    if(!usedColumns.has(column.id))continue;
    const existing=targetColumns.get(column.id);
    if(!existing)target.boardColumns.push({...column,order:order++});
    else if(!defaultIds.has(column.id)&&(existing.name!==column.name||existing.color!==column.color)){
      throw new Error(t('来源和目标的同一列 ID 定义不同：{name}。未转移。',{name:column.name}));
    }
  }
  const root=moved.find(item=>item.id===laneId);
  root.parentId=null;
  root.order=nextOrder(target.workPackages.filter(item=>item.parentId===null));
  source.workPackages=source.workPackages.filter(item=>!movedIds.has(item.id));
  target.workPackages.push(...moved);
  return validateData(next);
}
export function boardLaneId(packages,id) {
  const byId=new Map(packages.map(item=>[item.id,item])),seen=new Set();
  let item=byId.get(id);
  while(item&&!seen.has(item.id)){
    if(item.boardRole==='lane')return item.id;
    seen.add(item.id);item=byId.get(item.parentId);
  }
  return null;
}
export function applyBoardMoveDates(previous,item,now=new Date()) {
  if(!previous||previous.boardRole!=='card'||item.boardRole!=='card')return item;
  const previousColumn=previous.columnId===undefined?(previous.completed?'done':'todo'):previous.columnId;
  if(item.columnId===previousColumn||item.columnId==='todo')return item;
  if(!(now instanceof Date)||!Number.isFinite(now.getTime())||now.getFullYear()<1||now.getFullYear()>9999)throw new Error(t('当前本地日期无效，未移动工作卡。'));
  const today=[String(now.getFullYear()).padStart(4,'0'),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  if(item.columnId==='done')return {...item,endDate:today,...(item.date&&item.date>today?{date:''}:{})};
  return {...item,date:today,...(item.endDate&&item.endDate<today?{endDate:''}:{})};
}
export function moveBoardCard(packages,columns,id,columnId,beforeId=null,now=new Date()) {
  const next=structuredClone(packages),item=next.find(item=>item.id===id);
  if(!item||item.boardRole!=='card')throw new Error(t('请选择工作包卡片。'));
  if(!columns.some(column=>column.id===columnId))throw new Error(t('目标状态列不存在。'));
  const laneId=boardLaneId(next,id);
  if(!laneId)throw new Error(t('工作卡没有所属泳道。'));
  const peers=sortBoardItems(next.filter(peer=>peer.boardRole==='card'&&peer.id!==id&&boardLaneId(next,peer.id)===laneId&&peer.columnId===columnId));
  if(beforeId&&!peers.some(peer=>peer.id===beforeId))throw new Error(t('插入位置必须在同一泳道和目标列。'));
  const previous={...item};
  if(item.progress===undefined)item.progress=(item.columnId===undefined?item.completed:item.columnId==='done')?'completed':'auto';
  item.columnId=columnId;item.completed=item.progress==='completed';
  Object.assign(item,applyBoardMoveDates(previous,item,now));
  peers.splice(beforeId?peers.findIndex(peer=>peer.id===beforeId):peers.length,0,item);
  peers.forEach((peer,order)=>peer.order=order);
  return next;
}
export function sortWorkPackages(packages) {
  return [...packages].sort((a,b) => Number(!!a.completed)-Number(!!b.completed)||(Number.isFinite(a.order)&&Number.isFinite(b.order)?a.order-b.order:0)||(a.date === b.date ? a.name.localeCompare(b.name,'zh-CN') || a.id.localeCompare(b.id) : !a.date ? 1 : !b.date ? -1 : a.date.localeCompare(b.date)));
}
export function moveWorkPackage(data,projectId,id,beforeId=null) {
  const next=structuredClone(data),project=next.nodes.find(n=>n.id===projectId),item=project?.workPackages.find(p=>p.id===id);
  if(!item)throw new Error(t('工作项不存在。'));
  const siblings=project.workPackages.filter(p=>p.parentId===item.parentId&&p.id!==id).sort((a,b)=>a.order-b.order);
  if(beforeId&&!siblings.some(p=>p.id===beforeId))throw new Error(t('只能调整同级工作项顺序。'));
  siblings.splice(beforeId?siblings.findIndex(p=>p.id===beforeId):siblings.length,0,item);
  siblings.forEach((p,index)=>p.order=index);
  return validateData(next);
}
export function projectWorkPackages(data,projectId) {
  const project=data.nodes.find(n=>n.id===projectId&&n.isProject),packages=new Map();
  if(!project)return {graph:data,packages};
  const base=visibleGraph(data);
  if(!base.nodes.some(n=>n.id===projectId))return {graph:data,packages};
  const ids=new Map(),used=new Set(data.nodes.map(n=>n.id));
  for(const p of project.workPackages){
    let id=JSON.stringify(['work',projectId,p.id]);while(used.has(id))id+=':';
    used.add(id);ids.set(p.id,id);packages.set(id,{projectId,packageId:p.id});
  }
  const ordered=[];
  const visit=parent=>{for(const p of sortWorkPackages(project.workPackages.filter(p=>(p.parentId||null)===parent))){ordered.push(p);visit(p.id);}};
  visit(null);
  const nodes=ordered.map((p,index)=>({id:ids.get(p.id),title:p.name,subtitle:p.detail,width:p.width||WIDTH,type:'business',status:p.completed?'已完成':'未开始',owner:'',detail:p.detail,collapsed:false,x:0,y:0,order:index,leftColor:p.completed?'#B1B3B3':'',highlighted:false,isProject:false,workPackage:p}));
  const edges=ordered.map((p,index)=>({id:`work-edge:${ids.get(p.id)}`,source:p.parentId?ids.get(p.parentId):projectId,target:ids.get(p.id),type:'contains',order:100000+index}));
  return {graph:{version:1,nodes:[...base.nodes.map(n=>n.id===projectId?{...n,collapsed:false}:n),...nodes],edges:[...base.edges,...edges]},packages};
}
function selectedNodeIds(data,ids) {
  const selected=[...new Set(ids)];
  if(!selected.length||selected.some(id=>!data.nodes.some(node=>node.id===id)))throw new Error(t('请选择当前工作区的有效节点。'));
  return selected;
}
export function commonNodeRelations(data,ids) {
  const selected=selectedNodeIds(data,ids),subjects=new Set(selected);
  const relations=selected.map(id=>{
    const result=new Map();
    for(const edge of data.edges){
      if(edge.source!==id&&edge.target!==id)continue;
      const direction=edge.source===id?'out':'in',target=direction==='out'?edge.target:edge.source;
      if(subjects.has(target))continue;
      const key=JSON.stringify([edge.type,direction,target]);
      result.set(key,{key,type:edge.type,direction,target,edgeIds:[edge.id]});
    }
    return result;
  });
  return [...relations[0].values()].filter(group=>relations.every(map=>map.has(group.key))).map(group=>({...group,edgeIds:relations.flatMap(map=>map.get(group.key).edgeIds)}));
}
export function prepareSelectedNodeUpdate(data,ids,fields) {
  const selected=new Set(selectedNodeIds(data,ids));
  const allowed=new Set(['isProject','type','leftColor','highlighted','highlightColor']);
  const keys=Object.keys(fields);
  if(!keys.length||keys.some(field=>!allowed.has(field)))throw new Error(t('批量修改只支持项目标记、节点类型和配色。'));
  let version=data.version,tracks=data.tracks;
  const byPrimary=new Map(),byId=new Map();
  if(fields.isProject===true)for(const track of listTracks(data,{includePaused:true})){
    if(!byPrimary.has(track.primary.id))byPrimary.set(track.primary.id,track);
    if(!byId.has(track.id))byId.set(track.id,track);
  }
  const nodes=data.nodes.map(node=>{
    if(!selected.has(node.id)||keys.every(key=>fields[key]===node[key]))return node;
    const updated={...node,...fields};
    if(fields.isProject===false&&node.isProject)updated.trackPaused=true;
    if(fields.isProject===true&&!node.isProject){
      const track=byPrimary.get(node.id);
      if(!track||byId.get(track.id)!==track){
        version=2;tracks??=[];
        updated.legacyTrackId=crypto.randomUUID();
      }
      delete updated.trackPaused;
    }
    return updated;
  });
  return {...data,version,nodes,...(tracks&&{tracks})};
}
export function updateSelectedNodes(data,ids,fields) {
  return validateData(prepareSelectedNodeUpdate(data,ids,fields));
}
export function deleteSelectedNodes(data,ids) {
  const selected=new Set(selectedNodeIds(data,ids));
  assertTrackPrimariesRetained(data,selected);
  const next={...data,nodes:data.nodes.filter(node=>!selected.has(node.id)),edges:data.edges.filter(edge=>!selected.has(edge.source)&&!selected.has(edge.target))};
  if(data.tracks)next.tracks=data.tracks.filter(track=>!selected.has(track.primaryNodeId))
    .map(track=>track.nodeIds?{...track,nodeIds:track.nodeIds.filter(id=>!selected.has(id))}:track);
  return validateData(next);
}
function selectedPair(data,ids) {
  const pair=selectedNodeIds(data,ids);
  if(pair.length!==2)throw new Error(t('请选择两个有效节点来编辑它们之间的关系。'));
  return pair;
}
const connectsPair=(edge,a,b)=>(edge.source===a&&edge.target===b)||(edge.source===b&&edge.target===a);
const pairKey=(a,b)=>JSON.stringify(a<b?[a,b]:[b,a]);
function upsertRelation(edges,id,fields,makeId) {
  const edited=id?edges.find(edge=>edge.id===id):null;
  if(id&&!edited)throw new Error(t('该关联已不存在，请重新选择。'));
  const previous=fields.type==='contains'?null:edges.findLast(edge=>edge.type!=='contains'&&connectsPair(edge,fields.source,fields.target));
  const kept=previous??edited;
  if(edited&&edited!==kept)edges.splice(edges.indexOf(edited),1);
  if(kept){Object.assign(kept,fields);return kept.id;}
  const newId=makeId();edges.push({id:newId,...fields});return newId;
}
export function saveNodeRelation(data,{id,source,target,type},makeId=()=>crypto.randomUUID()) {
  const edges=data.edges.map(edge=>({...edge}));
  const edgeId=upsertRelation(edges,id,{source,target,type},makeId);
  return {graph:validateData({...data,edges}),edgeId};
}
export function directNodeRelations(data,ids) {
  const [a,b]=selectedPair(data,ids);
  return data.edges.filter(edge=>connectsPair(edge,a,b));
}
export function saveDirectNodeRelation(data,ids,{id,type,direction},makeId=()=>crypto.randomUUID()) {
  const [a,b]=selectedPair(data,ids),relations=directNodeRelations(data,[a,b]);
  const existing=id?relations.find(edge=>edge.id===id):null;
  if(id&&!existing)throw new Error(t('该关系不在这两个节点之间，请重新选择。'));
  if(type==='contains'||existing?.type==='contains')throw new Error(t('包含关系请逐个节点修改，批量入口不会改变已有层级。'));
  if(!Object.hasOwn(RELATIONS,type)||!['out','in'].includes(direction))throw new Error(t('关联类型或方向无效。'));
  return saveNodeRelation(data,{id,source:direction==='out'?a:b,target:direction==='out'?b:a,type},makeId);
}
export function updateSelectedRelations(data,ids,action,makeId=()=>crypto.randomUUID()) {
  const selected=selectedNodeIds(data,ids),subjects=new Set(selected);
  if(!['add','update','remove'].includes(action.operation))throw new Error(t('关联操作无效。'));
  const group=action.operation==='add'?null:commonNodeRelations(data,selected).find(group=>group.key===action.key);
  if(action.operation!=='add'&&!group)throw new Error(t('该关联不是所有选中节点的共同关联，请重新选择。'));
  if(group?.type==='contains'||action.type==='contains')throw new Error(t('包含关系请逐个节点修改，批量入口不会改变已有层级。'));
  const next=structuredClone(data);
  if(action.operation==='remove'){
    const removed=new Set(group.edgeIds);next.edges=next.edges.filter(edge=>!removed.has(edge.id));return validateData(next);
  }
  if(!Object.hasOwn(RELATIONS,action.type)||!['out','in'].includes(action.direction))throw new Error(t('关联类型或方向无效。'));
  if(subjects.has(action.target)||!data.nodes.some(node=>node.id===action.target))throw new Error(t('批量关联目标必须是未选中的节点；选中节点之间的关联请单独编辑。'));
  selected.forEach((id,index)=>{
    const fields={source:action.direction==='in'?action.target:id,target:action.direction==='in'?id:action.target,type:action.type};
    upsertRelation(next.edges,group?.edgeIds[index],fields,makeId);
  });
  return validateData(next);
}
export function snapSiblingWidth(data,id,width,zoom,visibleIds=data.nodes.map(node=>node.id)) {
  return prepareSiblingWidthSnap(data,id,zoom,visibleIds)(width);
}
export function prepareSiblingWidthSnap(data,id,zoom,visibleIds) {
  if(!Number.isFinite(zoom)||zoom<=0)throw new Error(t('宽度或缩放比例无效。'));
  if(!data.nodes.some(node=>node.id===id))throw new Error(t('调宽节点不存在。'));
  const visible=new Set(visibleIds),parents=new Map();
  for(const edge of data.edges)if(edge.type==='contains'&&visible.has(edge.source)&&visible.has(edge.target)&&!parents.has(edge.target))parents.set(edge.target,edge.source);
  const parent=parents.get(id);
  const siblings=parent?data.nodes.filter(node=>node.id!==id&&parents.get(node.id)===parent):[];
  return width=>{
    if(!Number.isFinite(width))throw new Error(t('宽度或缩放比例无效。'));
    let best,distance=Infinity;
    for(const node of siblings){
      const gap=Math.abs((node.width||WIDTH)-width);
      if(gap*zoom<=WIDTH_SNAP_PX&&(gap<distance||gap===distance&&node.id.localeCompare(best.id)<0)){
        best=node;distance=gap;
      }
    }
    return Math.max(MIN_WIDTH,Math.min(MAX_WIDTH,best?(best.width||WIDTH):width));
  };
}
export function intersects(a, b, gap = GAP) {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}
export function createRelationshipRouter(boxes, clearance = 6) {
  const turnPenalty=24,byId=new Map(boxes.map(box=>[box.id,box]));
  if(!boxes.length)return ()=>[];
  const obstacles=boxes.map(box=>({left:box.x-clearance,right:box.x+box.width+clearance,top:box.y-clearance,bottom:box.y+box.height+clearance}));
  const xs=[...new Set(obstacles.flatMap((box,i)=>[box.left,box.right,...[0,...(boxes[i].ports||[])].map(offset=>boxes[i].x+boxes[i].width/2+offset)]))].sort((a,b)=>a-b);
  const ys=[...new Set(obstacles.flatMap(box=>[box.top,box.bottom]))].sort((a,b)=>a-b);
  xs.unshift(xs[0]-24);xs.push(xs.at(-1)+24);ys.unshift(ys[0]-24);ys.push(ys.at(-1)+24);
  const nx=xs.length,ny=ys.length,count=nx*ny,xIndex=new Map(xs.map((x,i)=>[x,i])),yIndex=new Map(ys.map((y,i)=>[y,i]));
  const right=new Uint8Array(count),down=new Uint8Array(count);
  for(const box of obstacles){
    const left=xIndex.get(box.left),rightX=xIndex.get(box.right),top=yIndex.get(box.top),bottom=yIndex.get(box.bottom);
    for(let y=top+1;y<bottom;y++)right.fill(1,y*nx+left,y*nx+rightX);
    for(let y=top;y<bottom;y++)down.fill(1,y*nx+left+1,y*nx+rightX);
  }
  const neighbors=index=>{
    const x=index%nx,y=Math.floor(index/nx),result=[];
    if(x>0&&!right[index-1])result.push(index-1);
    if(x<nx-1&&!right[index])result.push(index+1);
    if(y>0&&!down[index-nx])result.push(index-nx);
    if(y<ny-1&&!down[index])result.push(index+nx);
    return result;
  };
  // One exterior-connected tree bounds fallback work for every relationship.
  const parent=new Int32Array(count).fill(-1),queue=new Int32Array(count);
  parent[0]=0;queue[0]=0;let tail=1;
  for(let head=0;head<tail;head++){
    const index=queue[head],x=index%nx,y=Math.floor(index/nx);
    if(x>0&&!right[index-1]&&parent[index-1]===-1){parent[index-1]=index;queue[tail++]=index-1;}
    if(x<nx-1&&!right[index]&&parent[index+1]===-1){parent[index+1]=index;queue[tail++]=index+1;}
    if(y>0&&!down[index-nx]&&parent[index-nx]===-1){parent[index-nx]=index;queue[tail++]=index-nx;}
    if(y<ny-1&&!down[index]&&parent[index+nx]===-1){parent[index+nx]=index;queue[tail++]=index+nx;}
  }
  const point=index=>({x:xs[index%nx],y:ys[Math.floor(index/nx)]});
  const distance=(a,b)=>Math.abs(xs[a%nx]-xs[b%nx])+Math.abs(ys[Math.floor(a/nx)]-ys[Math.floor(b/nx)]);
  const simplify=points=>{
    const result=[];
    for(const p of points){
      if(result.at(-1)?.x===p.x&&result.at(-1)?.y===p.y)continue;
      while(result.length>1){
        const a=result.at(-2),b=result.at(-1);
        if(!((a.x===b.x&&b.x===p.x)||(a.y===b.y&&b.y===p.y)))break;
        result.pop();
      }
      result.push(p);
    }
    return result;
  };
  const direct=(from,to)=>{
    const fx=from%nx,fy=Math.floor(from/nx),tx=to%nx,ty=Math.floor(to/nx);
    if(fx===tx){for(let y=Math.min(fy,ty);y<Math.max(fy,ty);y++)if(down[y*nx+fx])return false;return true;}
    if(fy===ty){for(let x=Math.min(fx,tx);x<Math.max(fx,tx);x++)if(right[fy*nx+x])return false;return true;}
    return false;
  };
  const search=(start,end,a,b)=>{
    const simple=[[start,Math.floor(start/nx)*nx+end%nx,end],[start,Math.floor(end/nx)*nx+start%nx,end]];
    const lowest=Math.max(Math.floor(start/nx),Math.floor(end/nx));
    for(let y=lowest;y<Math.min(ny,lowest+4)&&ys[y]<=ys[lowest]+48;y++)simple.push([start,y*nx+start%nx,y*nx+end%nx,end]);
    const routeCost=path=>{
      let result=0,axis=1;
      for(let i=1;i<path.length;i++){
        if(path[i]===path[i-1])continue;
        const nextAxis=path[i]%nx===path[i-1]%nx?1:0;
        result+=distance(path[i-1],path[i])+(nextAxis===axis?0:turnPenalty);axis=nextAxis;
      }
      return result+(axis===1?0:turnPenalty);
    };
    const candidates=simple.filter(path=>path.slice(1).every((to,i)=>direct(path[i],to))).sort((a,b)=>routeCost(a)-routeCost(b));
    if(Math.floor(start/nx)!==Math.floor(end/nx)){
      const rightEdge=Math.max(a.x+a.width,b.x+b.width)+clearance;
      const channels=xs.map((x,index)=>({x,index})).filter(item=>item.x>=rightEdge&&item.x<=rightEdge+96).slice(0,8);
      const rows=index=>ys.map((y,row)=>({y,row})).filter(item=>item.row>=Math.floor(index/nx)&&item.y<=ys[Math.floor(index/nx)]+64).slice(0,4);
      let preferred=null,preferredCost=Infinity;
      for(const channel of channels)for(const from of rows(start))for(const to of rows(end)){
        const path=[start,from.row*nx+start%nx,from.row*nx+channel.index,to.row*nx+channel.index,to.row*nx+end%nx,end];
        if(!path.slice(1).every((next,i)=>direct(path[i],next)))continue;
        const cost=routeCost(path);
        if(cost<preferredCost){preferred=path;preferredCost=cost;}
      }
      if(preferred&&(!candidates.length||preferredCost<=routeCost(candidates[0])+Math.max(a.width,b.width)+192))return preferred;
    }
    if(candidates.length)return candidates[0];
    const initial=start*2+1,goal=end*2+1;
    const heap=[],cost=new Map([[initial,0]]),previous=new Map(),closed=new Set();
    const push=(state,score)=>{
      const entry={state,score};let i=heap.length;heap.push(entry);
      while(i){const p=(i-1)>>1;if(heap[p].score<=score)break;heap[i]=heap[p];i=p;}heap[i]=entry;
    };
    const pop=()=>{
      const first=heap[0],last=heap.pop();
      if(heap.length){let i=0;while(i*2+1<heap.length){let child=i*2+1;if(child+1<heap.length&&heap[child+1].score<heap[child].score)child++;if(heap[child].score>=last.score)break;heap[i]=heap[child];i=child;}heap[i]=last;}
      return first.state;
    };
    push(initial,distance(start,end));
    while(heap.length&&closed.size<2048){
      const state=pop();if(closed.has(state))continue;
      if(state===goal){const path=[goal];while(path.at(-1)!==initial)path.push(previous.get(path.at(-1)));return path.reverse().map(value=>Math.floor(value/2));}
      const current=Math.floor(state/2),axis=state%2;
      closed.add(state);
      if(current===end){
        const value=cost.get(state)+turnPenalty;
        if(value<(cost.get(goal)??Infinity)){cost.set(goal,value);previous.set(goal,state);push(goal,value);}
        continue;
      }
      for(const next of neighbors(current)){
        const nextAxis=next%nx===current%nx?1:0,nextState=next*2+nextAxis;
        const value=cost.get(state)+distance(current,next)+(axis===nextAxis?0:turnPenalty);
        if(value>=(cost.get(nextState)??Infinity))continue;
        cost.set(nextState,value);previous.set(nextState,state);push(nextState,value+distance(next,end));
      }
    }
    const first=[],seen=new Map();let current=start;
    while(true){seen.set(current,first.length);first.push(current);if(parent[current]===current)break;current=parent[current];}
    const second=[];current=end;
    while(!seen.has(current)){second.push(current);current=parent[current];}
    return [...first.slice(0,seen.get(current)+1),...second.reverse()];
  };
  const cache=new Map();
  return (sourceId,targetId,offset=0)=>{
    const key=JSON.stringify([sourceId,targetId,offset]);
    if(cache.has(key))return cache.get(key);
    const a=byId.get(sourceId),b=byId.get(targetId);
    if(!a||!b)return [];
    const start=yIndex.get(a.y+a.height+clearance)*nx+xIndex.get(a.x+a.width/2+offset);
    const end=yIndex.get(b.y+b.height+clearance)*nx+xIndex.get(b.x+b.width/2+offset);
    if(parent[start]===-1||parent[end]===-1)throw new Error(t('关联底部出口被卡片阻挡，请检查画布布局。'));
    const route=simplify([{x:a.x+a.width/2+offset,y:a.y+a.height},...search(start,end,a,b).map(point),{x:b.x+b.width/2+offset,y:b.y+b.height}]);
    cache.set(key,route);return route;
  };
}
export function roundedRelationshipPath(points,radius,boxes) {
  if(!points.length)return '';
  const intersectsArc=(entry,exit,center,r,sweep,box)=>{
    const left=box.x-3,right=box.x+box.width+3,top=box.y-3,bottom=box.y+box.height+3;
    if(Math.max(entry.x,exit.x)<left||Math.min(entry.x,exit.x)>right||Math.max(entry.y,exit.y)<top||Math.min(entry.y,exit.y)>bottom)return false;
    const inside=p=>p.x>=left&&p.x<=right&&p.y>=top&&p.y<=bottom;
    if(inside(entry)||inside(exit))return true;
    const start=Math.atan2(entry.y-center.y,entry.x-center.x);
    const onArc=p=>{
      const angle=Math.atan2(p.y-center.y,p.x-center.x),delta=((sweep?angle-start:start-angle)+Math.PI*2)%(Math.PI*2);
      return delta<=Math.PI/2+1e-8;
    };
    for(const x of [left,right]){
      const square=r*r-(x-center.x)**2;if(square<0)continue;
      for(const y of [center.y-Math.sqrt(square),center.y+Math.sqrt(square)])if(y>=top&&y<=bottom&&onArc({x,y}))return true;
    }
    for(const y of [top,bottom]){
      const square=r*r-(y-center.y)**2;if(square<0)continue;
      for(const x of [center.x-Math.sqrt(square),center.x+Math.sqrt(square)])if(x>=left&&x<=right&&onArc({x,y}))return true;
    }
    return false;
  };
  const commands=[`M${points[0].x} ${points[0].y}`];
  for(let i=1;i<points.length-1;i++){
    const a=points[i-1],b=points[i],c=points[i+1],before=Math.hypot(b.x-a.x,b.y-a.y),after=Math.hypot(c.x-b.x,c.y-b.y);
    const incoming={x:(b.x-a.x)/before,y:(b.y-a.y)/before},outgoing={x:(c.x-b.x)/after,y:(c.y-b.y)/after};
    const turn=incoming.x*outgoing.y-incoming.y*outgoing.x,sweep=turn>0?1:0;
    let r=turn?Math.min(radius,before/2,after/2):0,entry,exit;
    while(r>=.125){
      entry={x:b.x-incoming.x*r,y:b.y-incoming.y*r};exit={x:b.x+outgoing.x*r,y:b.y+outgoing.y*r};
      const center={x:entry.x+outgoing.x*r,y:entry.y+outgoing.y*r};
      if(!boxes.some(box=>intersectsArc(entry,exit,center,r,sweep,box)))break;
      r/=2;
    }
    if(r>=.125)commands.push(`L${entry.x} ${entry.y}`,`A${r} ${r} 0 0 ${sweep} ${exit.x} ${exit.y}`);
    else commands.push(`L${b.x} ${b.y}`);
  }
  const end=points.at(-1);commands.push(`L${end.x} ${end.y}`);
  return commands.join(' ');
}
export function visibleGraph(data) {
  const childIds=new Set(),children=new Map();
  for(const node of data.nodes)if(!node.collapsed)children.set(node.id,null);
  for(const {type,source,target} of data.edges)if(type==='contains'){
    childIds.add(target);
    const siblings=children.get(source);
    if(siblings)siblings.push(target);
    else if(siblings===null)children.set(source,[target]);
  }
  const visible = new Set();
  const visit = id => {
    if (visible.has(id)) return;
    visible.add(id);
    const descendants=children.get(id);
    if(descendants)for(const child of descendants)visit(child);
  };
  for(const node of data.nodes)if(!childIds.has(node.id))visit(node.id);
  return { nodes: data.nodes.filter(n => visible.has(n.id)), edges: data.edges.filter(e => visible.has(e.source) && visible.has(e.target)) };
}
function lightPaletteColor(value) {
  const color=PALETTE.find(color=>color.value===value);
  if(!color)throw new Error(t('节点颜色无法匹配预设色卡。'));
  return PALETTE.find(item=>item.column===color.column&&item.row===0).value;
}
export function colorDescendants(data,id) {
  if(!data.nodes.some(node=>node.id===id))throw new Error(t('请选择要配置子项颜色的节点。'));
  if(new Set(data.edges.filter(edge=>edge.type==='contains'&&edge.target===id).map(edge=>edge.source)).size>1)throw new Error(t('当前节点有多个包含父级，请先明确所属分支，再配置子项颜色。'));
  const children=new Map(data.nodes.map(node=>[node.id,[]])),parents=new Map(data.nodes.map(node=>[node.id,[]]));
  for(const edge of data.edges.filter(edge=>edge.type==='contains')){children.get(edge.source).push(edge.target);parents.get(edge.target).push(edge.source);}
  const reachable=new Set([id]),pending=[id];
  for(const node of pending)for(const child of children.get(node))if(!reachable.has(child)){reachable.add(child);pending.push(child);}
  const exclusive=new Set([id]),queue=[id];
  for(const node of queue)for(const child of children.get(node))if(!exclusive.has(child)&&parents.get(child).every(parent=>exclusive.has(parent))){exclusive.add(child);queue.push(child);}
  const color=lightPaletteColor(nodeColors(data).get(id).actual),next=structuredClone(data);
  let changed=0;
  for(const node of next.nodes)if(node.id!==id&&exclusive.has(node.id)&&node.leftColor!==color){node.leftColor=color;changed++;}
  return {graph:next,changed,skipped:reachable.size-exclusive.size};
}
export function nodeColors(data) {
  const parents=new Map(),children=new Map(data.nodes.map(n=>[n.id,[]])),byId=new Map(data.nodes.map(n=>[n.id,n]));
  for(const edge of [...visibleGraph(data).edges,...data.edges])if(edge.type==='contains'&&!parents.has(edge.target))parents.set(edge.target,edge.source);
  data.edges.filter(e=>e.type==='contains'&&parents.get(e.target)===e.source).sort((a,b)=>(a.order||0)-(b.order||0)).forEach(e=>children.get(e.source).push(e.target));
  const branchColumns=[11,10,9,8,7,6,5,4,3],result=new Map();
  const palette=(column,row)=>PALETTE.find(c=>c.column===column&&c.row===row).value;
  const visit=(id,depth,branch=null,index=0)=>{
    const node=byId.get(id);
    const automatic=depth===0?'#454142':depth===1?palette(branchColumns[index%branchColumns.length],1):branch.light;
    const actual=node.leftColor||automatic;
    if(depth===1)branch={light:lightPaletteColor(actual)};
    result.set(id,{automatic,actual});
    children.get(id).forEach((child,index)=>visit(child,depth+1,branch,index));
  };
  data.nodes.filter(n=>!parents.has(n.id)).forEach(n=>visit(n.id,0));
  return result;
}
const MIN_CONTAINMENT_BEND=12;
const containmentBend=gap=>Math.max(MIN_CONTAINMENT_BEND,gap*.45);
const containmentCurve = (ax,ay,aw,ah,bx,by,bw,bh) => {
  if(bx<ax+aw)return [ax+aw/2,ay+ah,ax+aw/2,ay+ah+65,bx+bw/2,by-65,bx+bw/2,by];
  const x1=ax+aw,y1=ay+ah/2,y2=by+bh/2,bend=containmentBend(bx-x1);
  return [x1,y1,x1+bend,y1,bx-bend,y2,bx,y2];
};
export function containmentPath(a,b,sizes) {
  const [x1,y1,cx1,cy1,cx2,cy2,x2,y2]=containmentCurve(
    a.x,a.y,sizes[a.id]?.width||a.width||WIDTH,sizes[a.id]?.height||150,
    b.x,b.y,sizes[b.id]?.width||b.width||WIDTH,sizes[b.id]?.height||150);
  return `M${x1} ${y1} C${cx1} ${cy1},${cx2} ${cy2},${x2} ${y2}`;
}

const SOLID_CARD_GAP=6, SOLID_GAP=3, CURVE_BANDS=16, LAYOUT_EPSILON=2**-20;
const SOLID_STROKE_RADIUS=1.25; // Half of the widest visible containment stroke (.edge-active).
const overlapsX=(a,b,gap)=>a.left<b.right+gap&&b.left<a.right+gap;

function endTravel(bend) {
  // In the reversed cubic, all three control points beyond the endpoint are
  // at least bend away in x. Bound the vertical travel within one stroke radius.
  const t=1-Math.cbrt(1-SOLID_STROKE_RADIUS/bend);
  return t*t*(3-2*t);
}
const MAX_END_TRAVEL=endTravel(MIN_CONTAINMENT_BEND);
function fanoutTouchesSibling(children,center,bend) {
  const travel=endTravel(bend);
  for(let i=1;i<children.length;i++){
    const upper=children[i-1],lower=children[i];
    const bottom=upper.offset+upper.rootY+upper.cardHeight,top=lower.offset+lower.rootY;
    const upperCenter=bottom-upper.cardHeight/2,lowerCenter=top+lower.cardHeight/2;
    if((center-upperCenter)*travel+SOLID_STROKE_RADIUS>top-upperCenter||
      (lowerCenter-center)*travel+SOLID_STROKE_RADIUS>lowerCenter-bottom)return true;
  }
  return false;
}

// Each band encloses the occupied vertical range over an exact horizontal interval.
function mergeBands(a,b,offset,spend) {
  if(!b.length)return a;
  if(!a.length&&!offset)return b;
  if(!spend(a.length+b.length))return null;
  const merged=[];
  let i=0,j=0,x=Math.min(a[0]?.left??Infinity,b[0].left);
  while(i<a.length||j<b.length){
    const p=a[i],q=b[j],inP=p&&p.left<=x,inQ=q&&q.left<=x;
    const end=Math.min((inP?p.right:p?.left)??Infinity,(inQ?q.right:q?.left)??Infinity);
    if(inP||inQ){
      const top=Math.min(inP?p.top:Infinity,inQ?q.top+offset:Infinity);
      const bottom=Math.max(inP?p.bottom:-Infinity,inQ?q.bottom+offset:-Infinity);
      const last=merged.at(-1);
      if(last?.right===x&&last.top===top&&last.bottom===bottom)last.right=end;
      else merged.push({left:x,right:end,top,bottom});
    }
    x=end;
    if(p?.right===x)i++;
    if(q?.right===x)j++;
  }
  return merged;
}
function combineBands(runs,spend,start=0,end=runs.length) {
  if(end-start<=1)return runs[start]??[];
  const mid=(start+end)>>1,a=combineBands(runs,spend,start,mid);
  if(!a)return null;
  const b=combineBands(runs,spend,mid,end);
  return b&&mergeBands(a,b,0,spend);
}
function branchProfile(branch,spend) {
  if(branch.profile)return branch.profile;
  const cards=[],solids=[];
  const collect=(node,y)=>{
    if(!spend(1))return false;
    const {x,width,cardHeight,children}=node,top=y+node.rootY,bottom=top+cardHeight;
    cards.push([{left:x,right:x+width,top,bottom}]);
    if(!children.length)return true;
    const first=children[0],last=children.at(-1);
    const [x1,y1,cx1,,cx2,,x2,firstEnd]=containmentCurve(
      x,top,width,cardHeight,first.x,y+first.offset+first.rootY,first.width,first.cardHeight);
    const lastEnd=y+last.offset+last.rootY+last.cardHeight/2;
    if(firstEnd===y1&&lastEnd===y1){
      solids.push([{left:x1,right:x2,top:y1,bottom:y1}]);
      return children.every(child=>collect(child,y+child.offset));
    }
    if(!spend(CURVE_BANDS))return false;
    // Same-source curves are ordered at each x. Only the two extreme child endpoints
    // are needed; monotonic x and y bound the entire cubic between band boundaries.
    const fan=[];
    let left=x1,upper=y1,lower=y1;
    for(let i=1;i<=CURVE_BANDS;i++){
      const t=i/CURVE_BANDS,u=1-t,s=t*t*(3-2*t);
      const right=u**3*x1+3*u*u*t*cx1+3*u*t*t*cx2+t**3*x2;
      const nextUpper=y1+s*(firstEnd-y1),nextLower=y1+s*(lastEnd-y1);
      fan.push({left,right,top:Math.min(upper,nextUpper),bottom:Math.max(lower,nextLower)});
      left=right;upper=nextUpper;lower=nextLower;
    }
    solids.push(fan);
    return children.every(child=>collect(child,y+child.offset));
  };
  if(!collect(branch,0))return null;
  const cardBands=combineBands(cards,spend),solidBands=cardBands&&combineBands(solids,spend);
  return solidBands?(branch.profile=[cardBands,solidBands]):null;
}
function limitAbove(upper,lower,gap,limit,floor,spend) {
  let start=0;
  if(!spend(upper.length+lower.length))return null;
  for(const band of upper){
    while(start<lower.length&&lower[start].right+gap<=band.left)start++;
    for(let j=start;j<lower.length&&lower[j].left<band.right+gap;j++){
      if(!spend(1))return null;
      limit=Math.min(limit,lower[j].top-band.bottom-gap);
      if(limit<=floor+LAYOUT_EPSILON)return floor;
    }
  }
  return limit;
}
function packBranches(children,spend) {
  const last=children.at(-1);last.offset=0;
  let top=last,bottom=last,covered=children.length,compacted=false;
  let lowerCards=[],lowerSolids=[];
  for(let i=children.length-2;i>=0;i--){
    const upper=children[i],next=children[i+1],floor=top.offset-upper.height-GAP;
    let limit=next.offset+next.rootY-upper.rootY-upper.cardHeight-GAP;
    // No pocket if the roots, or the two extreme cards, already constrain the full gap.
    if(limit>floor+LAYOUT_EPSILON&&!overlapsX(upper.bottomCard,top.topCard,GAP)){
      while(covered>i+1){
        const branch=children[--covered],profile=branchProfile(branch,spend);
        if(!profile)return null;
        lowerCards=mergeBands(lowerCards,profile[0],branch.offset,spend);
        lowerSolids=lowerCards&&mergeBands(lowerSolids,profile[1],branch.offset,spend);
        if(!lowerSolids)return null;
      }
      const profile=branchProfile(upper,spend);
      if(!profile)return null;
      const [cards,solids]=profile;
      for(const [a,b,gap] of [[cards,lowerCards,GAP],[cards,lowerSolids,SOLID_CARD_GAP],
        [solids,lowerCards,SOLID_CARD_GAP],[solids,lowerSolids,SOLID_GAP]]){
        if(!a.length||!b.length)continue;
        limit=limitAbove(a,b,gap,limit,floor,spend);
        if(limit===null)return null;
        if(limit===floor)break;
      }
    }else limit=floor;
    upper.offset=Math.max(floor,limit-LAYOUT_EPSILON);
    compacted||=upper.offset>floor;
    if(upper.offset<top.offset)top=upper;
    if(upper.offset+upper.height>bottom.offset+bottom.height)bottom=upper;
  }
  return compacted?{top,bottom,topY:top.offset,bottomY:bottom.offset+bottom.height}:null;
}
export function compactLayout(data, sizes = {}, visible = visibleGraph(data)) {
  const parents=new Map(),plans=new Map(),hierarchy=[];
  for(const node of visible.nodes){
    const measured=sizes[node.id],step=(node.width||measured?.width||WIDTH)+LEVEL_GAP;
    const width=measured?.width||node.width||WIDTH,cardHeight=measured?.height||150;
    plans.set(node.id,{node,width,step,cardHeight,children:[]});
  }
  // Extra containment links can cross any branch or root. Keep the original
  // separation for that visible forest, without rerouting or dropping those links.
  let canPack=true;
  for(const edge of visible.edges)if(edge.type==='contains'){
    const source=plans.get(edge.source);
    if(source.step-source.width<MIN_CONTAINMENT_BEND*2)canPack=false;
    if(!parents.has(edge.target))parents.set(edge.target,edge.source);
    else canPack=false;
    if(parents.get(edge.target)===edge.source)hierarchy.push(edge);
  }
  hierarchy.sort((a,b)=>(a.order||0)-(b.order||0));
  for(const {source,target} of hierarchy)plans.get(source).children.push(plans.get(target));
  // Bound contour construction and comparisons, not coordinate distance. A group
  // that exceeds the budget falls back to stacking its already safe child trees.
  let remaining=Math.min(48000,visible.nodes.length*160);
  const spend=cost=>(remaining-=cost)>=0;
  let crowdedFanout=false;
  const arrange = (branch,x,allowPack) => {
    const {width,step,cardHeight,children:branches}=branch;
    branch.left=branch.x=x;branch.right=x+width;branch.rootY=0;branch.height=cardHeight;
    branch.topCard=branch.bottomCard=branch;
    if(!branches.length)return false;
    let pocket=false,compacted=false;
    for(const child of branches){
      if(arrange(child,x+step,allowPack))compacted=true;
      pocket||=child.height>child.cardHeight;
    }
    const first=branches[0],last=branches.at(-1);
    let packed=allowPack&&!crowdedFanout&&remaining>0&&pocket&&branches.length>1&&packBranches(branches,spend);
    compacted||=Boolean(packed);
    if(!packed){
      let cursor=0;
      for(const child of branches){child.offset=cursor;cursor+=child.height+GAP;}
      packed={top:first,bottom:last,topY:0,bottomY:cursor-GAP};
    }
    const firstTop=first.offset+first.rootY,lastBottom=last.offset+last.rootY+last.cardHeight;
    const rootY=(firstTop+lastBottom-cardHeight)/2;
    // The leading fan-out is entirely left of the sibling cards. For extremely
    // tall groups, its stroke at the shared boundary can still reach a neighbor.
    if(compacted&&!crowdedFanout&&branches.length>1&&
      (lastBottom-firstTop)*.5*MAX_END_TRAVEL+SOLID_STROKE_RADIUS>GAP){
      crowdedFanout=fanoutTouchesSibling(branches,rootY+cardHeight/2,containmentBend(first.x-branch.right));
    }
    const shift=-Math.min(rootY,packed.topY);
    for(const child of branches)child.offset+=shift;
    branch.rootY=rootY+shift;
    branch.height=Math.max(packed.bottomY,rootY+cardHeight)+shift;
    if(rootY>packed.topY)branch.topCard=packed.top.topCard;
    if(rootY+cardHeight<packed.bottomY)branch.bottomCard=packed.bottom.bottomCard;
    return compacted;
  };
  const positions=new Map();
  const place=(branch,y)=>{
    positions.set(branch.node.id,{...branch.node,x:branch.x,y:y+branch.rootY});
    for(const child of branch.children)place(child,y+child.offset);
  };
  let cursor=70;
  visible.nodes.filter(n=>!parents.has(n.id)).sort((a,b)=>(a.order||0)-(b.order||0)).forEach(node=>{
    const branch=plans.get(node.id);crowdedFanout=false;
    arrange(branch,70,canPack);
    if(crowdedFanout)arrange(branch,70,false);
    place(branch,cursor);
    cursor+=branch.height+GAP;
  });
  return data.nodes.map(n=>positions.get(n.id)||n);
}
export function prepareNodeMove(data,id) {
  const nodes=new Set(data.nodes.map(n=>n.id));
  if(!nodes.has(id))throw new Error(t('找不到要调整的节点。'));
  const hierarchy=data.edges.filter(e=>e.type==='contains'),incoming=hierarchy.filter(e=>e.target===id);
  if(incoming.length>1)throw new Error(t('这个节点有多个父级，请先在关联中明确保留的包含关系，再调整结构。'));
  const children=new Map(),hasParent=new Set();
  for(const edge of hierarchy){
    if(!children.has(edge.source))children.set(edge.source,[]);
    children.get(edge.source).push(edge);hasParent.add(edge.target);
  }
  const descendants=new Set([id]);
  for(const source of descendants)for(const edge of children.get(source)||[])descendants.add(edge.target);
  const siblingsAt=parentId=>parentId?
    (children.get(parentId)||[]).filter(e=>e.target!==id).sort((a,b)=>a.order-b.order).map(e=>e.target):
    data.nodes.filter(n=>n.id!==id&&!hasParent.has(n.id)).sort((a,b)=>a.order-b.order).map(n=>n.id);
  return ({parentId=null,beforeId=null}={})=>{
    if(parentId&&!nodes.has(parentId))throw new Error(t('目标父节点不存在。'));
    if(parentId&&descendants.has(parentId))throw new Error(t('不能移入自身或后代节点。'));
    if(beforeId===id)throw new Error(t('请拖到其他节点的插入位置。'));
    const siblings=siblingsAt(parentId);
    if(beforeId&&!siblings.includes(beforeId))throw new Error(t('插入位置不属于目标层级。'));
    if(parentId&&!incoming.length&&data.edges.length>=MAX_GRAPH_EDGES)throw new Error(t('每个工作区最多 500 个节点、2000 条关联。'));
    return {siblings,incomingId:incoming[0]?.id};
  };
}
export function moveNode(data,id,{parentId=null,beforeId=null,edgeId=crypto.randomUUID(),expandParent=true}={}) {
  const {siblings:siblingIds,incomingId}=prepareNodeMove(data,id)({parentId,beforeId});
  const next=structuredClone(data);
  siblingIds.splice(beforeId?siblingIds.indexOf(beforeId):siblingIds.length,0,id);
  next.edges=next.edges.filter(e=>!(e.type==='contains'&&e.target===id));
  if(parentId){
    next.edges.push({id:incomingId||edgeId,source:parentId,target:id,type:'contains',order:0});
    if(expandParent)next.nodes.find(n=>n.id===parentId).collapsed=false;
  }
  if(parentId)next.edges.filter(e=>e.type==='contains'&&e.source===parentId).forEach(e=>e.order=siblingIds.indexOf(e.target));
  else siblingIds.forEach((id,order)=>next.nodes.find(n=>n.id===id).order=order);
  return validateData(next);
}
export function addRelativeNode(data,sourceId,kind,id=crypto.randomUUID(),{expandParent=true}={}) {
  const source=data.nodes.find(n=>n.id===sourceId);
  if(!source||!['sibling','child'].includes(kind))throw new Error(t('请选择画布中的节点后再新增。'));
  const parents=data.edges.filter(e=>e.type==='contains'&&e.target===sourceId);
  if(kind==='sibling'&&parents.length>1)throw new Error(t('此节点有多个包含父级，请先明确包含关系再新增同级项；Tab 仍可新增其子项。'));
  const parentId=kind==='child'?sourceId:parents[0]?.source||null;
  const childIds=new Set(data.edges.filter(e=>e.type==='contains').map(e=>e.target));
  const siblings=parentId?data.edges.filter(e=>e.type==='contains'&&e.source===parentId).sort((a,b)=>a.order-b.order).map(e=>e.target):data.nodes.filter(n=>!childIds.has(n.id)).sort((a,b)=>a.order-b.order).map(n=>n.id);
  const beforeId=kind==='sibling'?siblings[siblings.indexOf(sourceId)+1]||null:null;
  const next=structuredClone(data);
  next.nodes.push({id,title:'新建项',subtitle:'',width:NEW_NODE_WIDTH,type:kind==='sibling'?source.type:'business',status:'未开始',owner:'',detail:'',x:70,y:70,collapsed:false});
  return moveNode(validateData(next),id,{parentId,beforeId,expandParent});
}
export function validateData(raw) {
  const fail = (message,params={}) => { throw new Error(t(message,params)); };
  if (!raw || ![1,2].includes(raw.version) || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) fail('备份格式无效：需要版本 1 或 2 的 Udon 工作区画布。');
  if(raw.version===1&&raw.tracks!==undefined)fail('共享事项需要版本 2 的工作区画布。');
  if(raw.version===2&&(!Array.isArray(raw.tracks)||raw.tracks.length>raw.nodes.length))fail('共享事项列表无效。');
  if (raw.nodes.length > 500 || raw.edges.length > MAX_GRAPH_EDGES) fail('每个工作区最多 500 个节点、2000 条关联。');
  const text = (value, max, label) => {
    if (typeof value !== 'string' || value.length > max) fail('{label}格式或长度无效。',{label:t(label)});
    return value;
  };
  const calendarDate=(value,label)=>{
    const date=text(value,10,label);
    if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<'0001-01-01'||Number.isNaN(Date.parse(`${date}T00:00:00Z`))||new Date(`${date}T00:00:00Z`).toISOString().slice(0,10)!==date))fail('{label}无效，请使用真实的 YYYY-MM-DD 日期或留空。',{label:t(label)});
    return date;
  };
  const commentTime=(value,label)=>{
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)fail('{label}必须为有效的 UTC ISO 时间。',{label:t(label)});
    return value;
  };
  const ids = new Set();
  let packageCount=0;
  const orderValue=(value,fallback)=>{
    if(value===undefined)return fallback;
    if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1000000)fail('节点或关联顺序无效。');
    return value;
  };
  const validateBoard=record=>{
    const rawColumns=record.boardColumns===undefined?DEFAULT_BOARD_COLUMNS:record.boardColumns;
    if(!Array.isArray(rawColumns)||rawColumns.length<3||rawColumns.length>12)fail('看板需要默认三列，最多 12 列。');
    const columnIds=new Set();
    const boardColumns=rawColumns.map((column,index)=>{
      if(!column||typeof column!=='object')fail('看板列格式无效。');
      const id=text(column.id,100,'看板列 ID'),name=text(column.name,40,'看板列名称').trim();
      if(!id||!name||columnIds.has(id))fail('看板列名称不能为空，ID 不得为空或重复。');
      const color=column.color===undefined?(DEFAULT_BOARD_COLUMNS.find(item=>item.id===id)?.color||DEFAULT_BOARD_COLOR):column.color;
      if(typeof color!=='string'||!/^#[\da-f]{6}$/i.test(color))fail('看板列颜色必须为 #RRGGBB 格式。');
      columnIds.add(id);return {id,name,order:orderValue(column.order,index),color:color.toUpperCase()};
    });
    if(DEFAULT_BOARD_COLUMNS.some(column=>!columnIds.has(column.id)))fail('To Do / Doing / Done 默认列不能删除。');
    const packages=record.workPackages===undefined?[]:record.workPackages;
    if(!Array.isArray(packages)||packages.length>100)fail('每个项目最多包含 100 个工作包。');
    packageCount+=packages.length;if(packageCount>2000)fail('工作包总数不能超过 2000。');
    const packageIds=new Set();
    const legacyOrder=new Map(sortWorkPackages(packages.map((p,index)=>({...p,name:typeof p?.name==='string'?p.name:'',date:typeof p?.date==='string'?p.date:'',id:String(p?.id||index),completed:false,order:undefined}))).map((p,index)=>[p.id,index]));
    const workPackages=packages.map(p=>{
      if(!p||typeof p!=='object')fail('工作包格式无效。');
      const id=text(p.id,100,'工作包 ID'),name=text(p.name,100,'工作包名称').trim(),date=calendarDate(p.date,'工作包开始日期'),endDate=calendarDate(p.endDate===undefined?'':p.endDate,'工作包结束日期');
      if(!id||packageIds.has(id)||!name)fail('工作包名称不能为空，ID 不能为空或重复。');
      packageIds.add(id);
      if(date&&endDate&&endDate<date)fail('工作包结束日期不能早于开始日期。');
      const expanded=p.expanded===undefined?false:p.expanded;
      if(typeof expanded!=='boolean')fail('工作包展开状态无效。');
      const parentId=p.parentId===undefined||p.parentId===null?null:text(p.parentId,100,'工作包上级');
      const completed=p.completed===undefined?false:p.completed;
      if(typeof completed!=='boolean')fail('工作包完成状态无效。');
      const width=p.width===undefined?WIDTH:p.width;
      if(typeof width!=='number'||!Number.isFinite(width)||width<MIN_WIDTH||width>MAX_WIDTH)fail('工作项宽度无效。');
      const boardRole=p.boardRole===undefined?(parentId===null?'lane':'card'):p.boardRole;
      if(!['lane','card'].includes(boardRole))fail('看板工作项类型无效。');
      const columnId=p.columnId===undefined?(completed?'done':'todo'):text(p.columnId,100,'工作卡状态列');
      if(!columnIds.has(columnId))fail('工作项引用的看板列不存在，请先移动卡片再删除列。');
      const progress=p.progress===undefined?((boardRole==='lane'?completed:columnId==='done')?'completed':'auto'):p.progress;
      if(!WORK_PROGRESS.includes(progress))fail('工作项进度无效。');
      const tags=p.tags===undefined?[]:p.tags;
      if(!Array.isArray(tags)||tags.length>20)fail('每个工作项最多 20 个标签。');
      const normalizedTags=tags.map(tag=>text(tag,40,'工作项标签').trim());
      if(normalizedTags.some(tag=>!tag)||new Set(normalizedTags).size!==normalizedTags.length)fail('标签不能为空或重复。');
      const boardCollapsed=p.boardCollapsed===undefined?false:p.boardCollapsed;
      if(typeof boardCollapsed!=='boolean')fail('看板折叠状态无效。');
      const sourceComments=p.comments===undefined?[]:p.comments;
      if(!Array.isArray(sourceComments)||sourceComments.length>100)fail('每个工作项最多 100 条评论。');
      const commentIds=new Set(),comments=sourceComments.map(comment=>{
        if(!comment||typeof comment!=='object'||Array.isArray(comment))fail('评论格式无效。');
        const commentId=text(comment.id,100,'评论 ID').trim(),commentText=text(comment.text,10000,'评论内容').trim();
        if(!commentId||commentIds.has(commentId)||!commentText)fail('评论内容不能为空，ID 不得为空或重复。');
        const createdAt=commentTime(comment.createdAt,'评论创建时间'),updatedAt=commentTime(comment.updatedAt,'评论编辑时间');
        if(updatedAt<createdAt)fail('评论编辑时间不能早于创建时间。');
        commentIds.add(commentId);return {id:commentId,text:commentText,createdAt,updatedAt};
      });
      return {id,name,date,endDate,detail:text(p.detail,10000,'工作包内容'),expanded,parentId,completed:progress==='completed',progress,order:orderValue(p.order,legacyOrder.get(id)),width,boardRole,columnId,tags:normalizedTags,boardCollapsed,comments};
    });
    const packageById=new Map(workPackages.map(p=>[p.id,p]));
    for(const p of workPackages){
      const seen=new Set([p.id]);let parent=p.parentId;
      while(parent!==null){if(!packageById.has(parent)||seen.has(parent))fail('工作包存在无效上级或循环。');seen.add(parent);parent=packageById.get(parent).parentId;}
      if(p.boardRole==='card'&&!boardLaneId(workPackages,p.id))fail('工作卡必须位于 Sprints 泳道内。');
    }
    return {workPackages,boardColumns};
  };
  const nodes = raw.nodes.map((n,index) => {
    if (!n || !Object.hasOwn(TYPES, n.type)) fail('存在未知节点类型。');
    const id = text(n.id, 100, '节点 ID');
    if (!id || ids.has(id)) fail('节点 ID 为空或重复。');
    ids.add(id);
    const title = text(n.title, 100, '标题');
    if (!title.trim()) fail('节点标题不能为空。');
    if (!STATUSES.includes(n.status)) fail('节点状态无效。');
    if (![n.x, n.y].every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1000000)) fail('节点坐标无效。');
    if (typeof n.collapsed !== 'boolean') fail('折叠状态无效。');
    const width = n.width === undefined ? WIDTH : n.width;
    if(typeof width !== 'number' || !Number.isFinite(width) || width < MIN_WIDTH || width > MAX_WIDTH) fail('卡片宽度需为 {min}–{max} 像素。',{min:MIN_WIDTH,max:MAX_WIDTH});
    const subtitle = n.subtitle === undefined ? '' : text(n.subtitle, 1000, '辅助内容').trim();
    const color=(value,fallback,allowEmpty=false)=>{
      if(value===undefined)return fallback;
      if(typeof value!=='string'||(!paletteValues.has(value)&&!(allowEmpty&&value==='')))fail('颜色必须使用预设色卡中的有效颜色。');
      return value;
    };
    const leftColor=color(n.leftColor,'',true),highlightColor=color(n.highlightColor,DEFAULT_HIGHLIGHT_COLOR);
    const highlighted=n.highlighted===undefined?false:n.highlighted;
    if(typeof highlighted!=='boolean')fail('高亮开关无效。');
    const isProject=n.isProject===undefined?false:n.isProject;
    if(typeof isProject!=='boolean')fail('项目标记无效。');
    if(n.trackPaused!==undefined&&(typeof n.trackPaused!=='boolean'||n.trackPaused&&isProject))fail('track.lifecycle.invalidPause');
    const {workPackages,boardColumns}=validateBoard(n);
    const node={id,title,subtitle,width,leftColor,highlighted,highlightColor,isProject,...(n.trackPaused?{trackPaused:true}:{}),workPackages,boardColumns,order:orderValue(n.order,index),type:n.type,status:n.status,owner:text(n.owner,100,'负责人'),detail:text(n.detail,10000,'内容'),x:n.x,y:n.y,collapsed:n.collapsed};
    if(n.legacyTrackId!==undefined){
      node.legacyTrackId=text(n.legacyTrackId,100,'事项 ID');
      if(raw.version!==2||!node.legacyTrackId)fail('事项 ID 不能为空或重复。');
    }
    return node;
  });
  const edgeIds=new Set(),containsPairs=new Set(),lastDashed=new Map();
  const verified=raw.edges.map((e,index)=>{
    if (!e || !Object.hasOwn(RELATIONS, e.type) || !ids.has(e.source) || !ids.has(e.target) || e.source === e.target) fail('存在无效关联或悬空关联。');
    const id = text(e.id, 100, '关联 ID');
    if(!id||edgeIds.has(id))fail('关联 ID 或关联关系重复。');
    edgeIds.add(id);
    if(e.type==='contains'){
      const key=JSON.stringify([e.source,e.target]);
      if(containsPairs.has(key))fail('关联 ID 或关联关系重复。');
      containsPairs.add(key);
    }else lastDashed.set(pairKey(e.source,e.target),id);
    return { id, source: e.source, target: e.target, type: e.type, order:orderValue(e.order,index) };
  });
  // Validate every stored edge before keeping the last dashed configuration for each pair.
  const edges=verified.filter(e=>e.type==='contains'||lastDashed.get(pairKey(e.source,e.target))===e.id);
  const children = new Map(nodes.map(n => [n.id, []]));
  edges.filter(e => e.type === 'contains').forEach(e => children.get(e.source).push(e.target));
  const active = new Set(), done = new Set();
  const visit = id => {
    if (active.has(id)) fail('“包含”关系不能形成循环，请用“关联”表示交叉关系。');
    if (done.has(id)) return;
    active.add(id); children.get(id).forEach(visit); active.delete(id); done.add(id);
  };
  nodes.forEach(n => visit(n.id));
  if(raw.version===1)return {version:1,nodes,edges};
  const trackIds=new Set(),primaries=new Set(),projectNodes=new Set(nodes.filter(n=>n.isProject||n.trackPaused).map(n=>n.id));
  const tracks=raw.tracks.map(record=>{
    if(!record||typeof record!=='object'||Array.isArray(record)||!Array.isArray(record.workPackages)||!Array.isArray(record.boardColumns))fail('共享事项列表无效。');
    const id=text(record.id,100,'事项 ID'),{primaryNodeId,nodeIds,status}=record;
    if(!id||trackIds.has(id))fail('事项 ID 不能为空或重复。');
    trackIds.add(id);
    // Older backups may contain an unused list from the former manual-link UI.
    if(nodeIds!==undefined&&(!Array.isArray(nodeIds)||nodeIds.length>nodes.length||new Set(nodeIds).size!==nodeIds.length||nodeIds.some(nodeId=>!ids.has(nodeId))))fail('事项的旧关联记录包含无效或重复的节点。');
    if(!projectNodes.has(primaryNodeId)||primaries.has(primaryNodeId))fail('事项需要当前工作区中唯一且保留事项标记的主节点。');
    primaries.add(primaryNodeId);
    if(!STATUSES.includes(status))fail('项目状态无效。');
    return {id,primaryNodeId,...(nodeIds===undefined?{}:{nodeIds:[...nodeIds]}),status,...validateBoard(record)};
  });
  for(const node of nodes)if((node.isProject||node.trackPaused)&&!primaries.has(node.id)){
    const id=inlineTrackId(node);
    if(trackIds.has(id))fail('事项 ID 不能为空或重复。');
    trackIds.add(id);
  }
  return {version:2,nodes,edges,tracks};
}
export function serialize(data) { return JSON.stringify(validateData(data), null, 2); }
export function persist(storage, data) { storage.setItem(STORAGE_KEY, serialize(data)); }
export function restore(storage) {
  const saved = storage.getItem(STORAGE_KEY);
  return saved === null ? null : validateData(JSON.parse(saved));
}
