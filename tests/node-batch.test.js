import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateData, commonNodeRelations, updateSelectedNodes, deleteSelectedNodes, updateSelectedRelations } from '../src/model.js';
import { createSeed } from '../src/seed.js';

function fixture() {
  const graph=validateData(createSeed());
  graph.nodes.find(node=>node.id==='demo-8').title='同名对象';
  graph.nodes.find(node=>node.id==='demo-9').title='同名对象';
  graph.edges=graph.edges.filter(edge=>edge.type==='contains');
  graph.edges.push(
    {id:'shared-a',source:'demo-1',target:'demo-7',type:'supports'},
    {id:'shared-b',source:'demo-2',target:'demo-7',type:'supports'},
    {id:'incoming-a',source:'demo-6',target:'demo-1',type:'owns'},
    {id:'incoming-b',source:'demo-6',target:'demo-2',type:'owns'},
    {id:'private-a',source:'demo-1',target:'demo-8',type:'relates'},
    {id:'private-b',source:'demo-2',target:'demo-9',type:'relates'},
    {id:'within',source:'demo-1',target:'demo-2',type:'relates'}
  );
  return validateData(graph);
}
const ids=['demo-1','demo-2'];

test('batch metadata touches only explicit allowed fields and leaves titles, subtitles, hidden data and other nodes unchanged',()=>{
  const graph=fixture(),before=structuredClone(graph),fields={type:'person',isProject:true,leftColor:'#0078D4',highlighted:true,highlightColor:'#FFFFFF'};
  const updated=updateSelectedNodes(graph,ids,fields);
  assert.deepEqual(graph,before);
  for(const node of updated.nodes){
    const original=before.nodes.find(item=>item.id===node.id);
    if(ids.includes(node.id)){
      const {legacyTrackId,...details}=node;
      assert(legacyTrackId&&legacyTrackId!==node.id,'turning on a new Track gives it a new identity');
      assert.deepEqual(details,{...original,...fields});
    }else assert.deepEqual(node,original);
  }
  assert.deepEqual(updated.edges,before.edges);
  assert.throws(()=>updateSelectedNodes(graph,ids,{title:'禁止批量覆盖'}),/只支持/);
  assert.throws(()=>updateSelectedNodes(graph,ids,{type:'unknown'}),/类型/);
  assert.throws(()=>updateSelectedNodes(graph,[...ids,'missing'],fields),/有效节点/);
  assert.deepEqual(graph,before);
});

test('common relations intersect actual target ID, type and direction, not titles or relationships between selected subjects',()=>{
  const graph=fixture(),before=structuredClone(graph),groups=commonNodeRelations(graph,ids);
  assert.deepEqual(groups.filter(group=>group.type!=='contains').map(group=>[group.type,group.direction,group.target]),[
    ['supports','out','demo-7'],['owns','in','demo-6']
  ]);
  assert.deepEqual(groups.find(group=>group.type==='supports').edgeIds,['shared-a','shared-b']);
  assert(!groups.some(group=>group.type==='relates'));
  assert.deepEqual(graph,before);
});

test('common relation edits replace occupied destinations atomically without touching other pairs or containment',()=>{
  const graph=fixture(),group=commonNodeRelations(graph,ids).find(group=>group.type==='supports');
  const updated=updateSelectedRelations(graph,ids,{operation:'update',key:group.key,type:'resolves',direction:'in',target:'demo-10'});
  for(const edge of graph.edges){
    assert.deepEqual(updated.edges.find(item=>item.id===edge.id),group.edgeIds.includes(edge.id)?{...edge,type:'resolves',source:'demo-10',target:edge.source}:edge);
  }
  const incoming=commonNodeRelations(graph,ids).find(group=>group.type==='owns');
  const removed=updateSelectedRelations(graph,ids,{operation:'remove',key:incoming.key});
  assert.deepEqual(removed.edges,graph.edges.filter(edge=>!incoming.edgeIds.includes(edge.id)));
  const hierarchy=commonNodeRelations(graph,ids).find(group=>group.type==='contains');
  assert.throws(()=>updateSelectedRelations(graph,ids,{operation:'remove',key:hierarchy.key}),/逐个节点/);
  assert.throws(()=>updateSelectedRelations(graph,ids,{operation:'add',type:'contains',direction:'out',target:'demo-7'}),/逐个节点/);
  assert.throws(()=>updateSelectedRelations(graph,ids,{operation:'add',type:'owns',direction:'out',target:'demo-2'}),/未选中的节点/);
  const conflict=structuredClone(graph);
  conflict.edges.push({id:'destination',source:'demo-10',target:'demo-1',type:'owns',order:0});
  const before=structuredClone(conflict);
  const moved=updateSelectedRelations(conflict,[...ids].reverse(),{operation:'update',key:group.key,type:'supports',direction:'out',target:'demo-10'});
  assert.deepEqual(moved.edges,before.edges.filter(edge=>edge.id!=='shared-a').map(edge=>
    edge.id==='destination'?{...edge,source:'demo-1',target:'demo-10',type:'supports'}:
    edge.id==='shared-b'?{...edge,target:'demo-10'}:edge));
  assert.deepEqual(commonNodeRelations(moved,ids).find(edge=>edge.target==='demo-10').edgeIds,['destination','shared-b']);
  assert.deepEqual(conflict,before);
});

test('adding batch relations replaces the requested pair, adds missing pairs, and repeats safely',()=>{
  const graph=fixture();
  graph.edges.push({id:'already',source:'demo-10',target:'demo-1',type:'resolves',order:0});
  let count=0;
  const action={operation:'add',type:'supports',direction:'out',target:'demo-10'};
  const updated=updateSelectedRelations(graph,ids,action,()=>`new-${++count}`);
  assert.equal(count,1);
  assert.deepEqual(updated.edges.find(edge=>edge.id==='already'),{id:'already',source:'demo-1',target:'demo-10',type:'supports',order:0});
  assert.deepEqual(updateSelectedRelations(updated,ids,action,()=>`new-${++count}`),updated);
  assert.equal(count,1);
  const removed=deleteSelectedNodes(graph,ids);
  assert.deepEqual(removed.nodes,graph.nodes.filter(node=>!ids.includes(node.id)));
  assert.deepEqual(removed.edges,graph.edges.filter(edge=>!ids.includes(edge.source)&&!ids.includes(edge.target)));
  assert(removed.nodes.some(node=>node.id==='demo-4'),'unselected child survives');
});
