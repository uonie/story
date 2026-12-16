import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapSiblingWidth,MIN_WIDTH,MAX_WIDTH} from '../src/model.js';

const board = (width=300) => ({
  nodes:[{id:'parent',width:224},{id:'target',width:224},{id:'sibling',width}],
  edges:[
    {id:'target-edge',source:'parent',target:'target',type:'contains',order:0},
    {id:'sibling-edge',source:'parent',target:'sibling',type:'contains',order:1}
  ]
});

test('width snapping uses an inclusive seven-screen-pixel threshold and releases from raw pointer width',() => {
  const data=board();
  assert.equal(snapSiblingWidth(data,'target',293,1),300);
  assert.equal(snapSiblingWidth(data,'target',307,1),300);
  assert.equal(snapSiblingWidth(data,'target',292.99,1),292.99);
  assert.equal(snapSiblingWidth(data,'target',307.01,1),307.01);
  assert.deepEqual([301,303,306,307,308,309,306].map(width=>snapSiblingWidth(data,'target',width,1)),[300,300,300,300,308,309,300]);
  assert.equal(data.nodes[1].width,224);
});

test('zoom converts screen proximity into model width without rounding fractional targets',() => {
  const data=board();
  assert.equal(snapSiblingWidth(data,'target',314,.5),300);
  assert.equal(snapSiblingWidth(data,'target',314.01,.5),314.01);
  assert.equal(snapSiblingWidth(data,'target',303.5,2),300);
  assert.equal(snapSiblingWidth(data,'target',303.51,2),303.51);
  assert.equal(snapSiblingWidth(board(300.25),'target',306.75,1),300.25);
});

test('nearest visible sibling wins and equal distances use a stable node-id tie break',() => {
  const data=board(304);
  data.nodes[2].id='z-sibling';
  data.edges[1].target='z-sibling';
  data.nodes.push({id:'a-sibling',width:300});
  data.edges.push({id:'a-edge',source:'parent',target:'a-sibling',type:'contains',order:2});
  assert.equal(snapSiblingWidth(data,'target',303,1),304);
  assert.equal(snapSiblingWidth(data,'target',302,1),300);
  assert.equal(snapSiblingWidth({...data,nodes:[...data.nodes].reverse()},'target',302,1),300);
  assert.equal(snapSiblingWidth(data,'target',302,1,['parent','target','z-sibling']),304);
  assert.equal(snapSiblingWidth(data,'target',302,1,['parent','target']),302);
});

test('snapping follows the first visible contains edge in array order and never root peers',() => {
  const data=board();
  data.edges[0].order=20;
  data.nodes.push({id:'other-parent',width:224},{id:'other-sibling',width:400},{id:'root-peer',width:300});
  data.edges.push(
    {id:'other-target',source:'other-parent',target:'target',type:'contains',order:0},
    {id:'other-sibling-edge',source:'other-parent',target:'other-sibling',type:'contains',order:0}
  );
  assert.equal(snapSiblingWidth(data,'target',299,1),300);
  assert.equal(snapSiblingWidth(data,'target',399,1),399);
  assert.equal(snapSiblingWidth(data,'target',399,1,['target','other-parent','other-sibling']),400);
  assert.equal(snapSiblingWidth(data,'target',299,1,['target','sibling']),299);
  assert.equal(snapSiblingWidth(data,'target',299,1,['parent','sibling']),299);
  assert.equal(snapSiblingWidth(data,'root-peer',299,1),299);
});

test('a shared secondary parent does not make nodes with different primary layout parents siblings',() => {
  const data=board();
  data.nodes.push({id:'other-parent',width:224},{id:'shared',width:302});
  data.edges.unshift({id:'shared-primary',source:'other-parent',target:'shared',type:'contains',order:10});
  data.edges.push({id:'shared-secondary',source:'parent',target:'shared',type:'contains',order:0});
  assert.equal(snapSiblingWidth(data,'target',302,1),300);
  assert.equal(snapSiblingWidth(data,'target',302,1,['parent','target','sibling','shared']),302);
});

test('width boundaries clamp raw excursions and retain exact legal target widths',() => {
  const data=board(MIN_WIDTH);
  assert.equal(snapSiblingWidth(data,'target',MIN_WIDTH-7,1),MIN_WIDTH);
  assert.equal(snapSiblingWidth(data,'target',MIN_WIDTH-1000,1),MIN_WIDTH);
  assert.equal(snapSiblingWidth(board(MAX_WIDTH),'target',MAX_WIDTH+7,1),MAX_WIDTH);
  assert.equal(snapSiblingWidth(data,'target',MAX_WIDTH+1000,1),MAX_WIDTH);
  assert.equal(snapSiblingWidth(data,'parent',MAX_WIDTH+1,1),MAX_WIDTH);
});

test('invalid pointer widths and zooms fail explicitly rather than returning a successful snap',() => {
  const data=board();
  for(const width of [NaN,Infinity,-Infinity,'300',undefined]) assert.throws(()=>snapSiblingWidth(data,'target',width,1));
  for(const zoom of [0,-1,NaN,Infinity,'1',undefined]) assert.throws(()=>snapSiblingWidth(data,'target',300,zoom));
  assert.throws(()=>snapSiblingWidth(data,'missing',300,1));
});
