import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateKnowMeCards, layoutKnowMe, knowMeOverlaps, KNOW_ME_GRID, KNOW_ME_MAX_HEIGHT, KNOW_ME_MAX_POSITION, responsiveKnowMeLayout, knowMeNextSlot, arrangeKnowMeCards } from '../src/know-me-model.js';

const card = (id,extra={}) => ({id,title:'',content:'',color:'#8DC8E8',x:0,y:0,width:224,height:136,...extra});
function clearLayout(cards) {
  for (let i=0;i<cards.length;i++) for (let j=i+1;j<cards.length;j++) {
    assert.equal(knowMeOverlaps(cards[i],cards[j]),false,`${cards[i].id} and ${cards[j].id} overlap`);
  }
}

test('card validation preserves blank drafts and fractional imports without mutating them',()=>{
  const input = [card('one',{color:'#8dc8e8',x:-2.5,y:3.7,width:224.5,height:136.2})];
  const result = validateKnowMeCards(input);
  assert.equal(result[0].color,'#8DC8E8');
  assert.equal(input[0].color,'#8dc8e8');
  assert.equal(result[0].title,'');
  assert.equal(result[0].x,-2.5);
  assert.equal(result[0].height,136.2);
  result[0].content = 'changed';
  assert.equal(input[0].content,'');
});

test('invalid backups fail atomically for shape, palette, text and unsafe geometry',()=>{
  for (const input of [null,{},[null],[[card('nested')]],Array.from({length:501},(_,i)=>card(String(i))),[card('a'),card('a')]]) {
    assert.throws(()=>validateKnowMeCards(input));
  }
  for (const extra of [
    {id:''},{id:' '.repeat(3)},{id:7},{title:'a\nb'},{title:'x'.repeat(101)},{content:'x'.repeat(10001)},
    {content:3},{color:'red'},{color:'#123456'},{width:159},{width:641},{height:119},
    {height:KNOW_ME_MAX_HEIGHT+1},{x:Infinity},{y:NaN},{x:1000001},{unexpected:true}
  ]) {
    const input = [card('valid'),card('bad',extra)], before = structuredClone(input);
    assert.throws(()=>validateKnowMeCards(input));
    assert.deepEqual(input,before);
  }
  assert.doesNotThrow(()=>validateKnowMeCards([card('boundary',{title:'x'.repeat(100),content:'x'.repeat(10000),height:KNOW_ME_MAX_HEIGHT,x:1000000,y:-1000000})]));
});

test('horizontal and vertical cards stay aligned, collision free and stable after content growth',()=>{
  const original = [card('a'),card('b',{x:240}),card('c',{y:152}),card('d',{x:240,y:152})];
  assert.deepEqual(layoutKnowMe(original),original);
  const grown = original.map(item=>item.id==='a'?{...item,height:401}:item);
  const layout = layoutKnowMe(grown,'a');
  clearLayout(layout);
  assert.equal(layout[0].height,401);
  assert.equal(layout[0].y,0);
  assert.equal(layout[1].x,240);
  assert.equal(layout[1].y,0,'horizontal neighbor stays put');
  assert.equal(layout[2].y,418,'vertical neighbor moves below measured content on a visible grid line');
  assert.deepEqual(layoutKnowMe(layout),layout);
  assert.equal(original[0].height,136);
});

test('drag and resize prioritize the active card without overlap or cumulative drift',()=>{
  const original = [card('a'),card('b',{x:240}),card('c',{y:152})];
  const requested = original.map(item=>item.id==='b'?{...item,x:2,y:4,width:319,height:137}:item);
  const layout = layoutKnowMe(requested,'b');
  clearLayout(layout);
  assert.deepEqual(layout.find(item=>item.id==='b'),card('b',{width:319,height:137,x:2,y:4}));
  assert.deepEqual(layoutKnowMe(requested,'b'),layout);
  assert.deepEqual(original,[card('a'),card('b',{x:240}),card('c',{y:152})]);
});

test('dense deterministic layouts preserve the real dimensions of all 500 cards',()=>{
  const cards = Array.from({length:500},(_,i)=>card(String(i),{x:(i%7)*97,y:(i%11)*49,width:160+(i%31)*8,height:136+(i%8)*24}));
  const result = layoutKnowMe(cards,'200');
  clearLayout(result);
  assert.deepEqual(layoutKnowMe(cards,'200'),result);
  assert.deepEqual(result.map(item=>item.id),cards.map(item=>item.id));
  assert(result.every((item,index)=>item.height===cards[index].height&&item.width===cards[index].width));
  assert(result.every((item,index)=>item.y===cards[index].y||(item.x%KNOW_ME_GRID===0&&item.y%KNOW_ME_GRID===0)));
});

test('maximum-height cards overflow into safe columns without moving the priority card',()=>{
  for (const count of [7,500]) {
    const cards = Array.from({length:count},(_,i)=>card(String(i),{width:640,height:KNOW_ME_MAX_HEIGHT}));
    const layout = layoutKnowMe(cards,'0');
    clearLayout(layout);
    assert.deepEqual(layout[0],cards[0]);
    assert(layout.some(item=>item.x>0),'uses horizontal space before exceeding the position bound');
    assert(layout.every(item=>item.x<=KNOW_ME_MAX_POSITION&&item.y<=KNOW_ME_MAX_POSITION));
    assert.deepEqual(validateKnowMeCards(layout),layout);
    assert.deepEqual(layoutKnowMe(layout,'0'),layout,'fallback placement remains stable');
    assert(cards.every(item=>item.x===0&&item.y===0),'does not mutate the imported cards');
  }
});

test('responsive projection preserves saved positions and sizes and returns them on wide screens',()=>{
  const cards = [card('a',{x:480,width:320,height:200}),card('b',{x:0,y:400}),card('c',{x:832,width:640,height:240})];
  const original = structuredClone(cards);
  const narrow = responsiveKnowMeLayout(cards,360);
  clearLayout(narrow);
  assert(narrow.every(item=>item.x+item.width<=360));
  assert.deepEqual(cards,original);
  assert.deepEqual(responsiveKnowMeLayout(cards,1600),cards);
  const active = responsiveKnowMeLayout(cards.map(item=>item.id==='b'?{...item,x:48,y:128}:item),360,'b');
  assert.equal(active.find(item=>item.id==='b').x,48);
  assert.equal(active.find(item=>item.id==='b').y,128);
  clearLayout(active);
});

test('following add slot sits to the right or wraps below without covering existing cards',()=>{
  const cards = [card('a',{height:120}),card('b',{x:240,height:120})];
  assert.deepEqual(knowMeNextSlot(cards,600),{x:472,y:0,width:28,height:28});
  assert.deepEqual(knowMeNextSlot(cards,480),{x:0,y:128,width:28,height:28});
  const next = knowMeNextSlot(cards,600,224,120);
  assert.deepEqual(next,{x:0,y:128,width:224,height:120});
  assert(cards.every(item=>!knowMeOverlaps(next,item)));
});

test('automatic new and projected rows use exact 8px spacing independently of drag snapping',()=>{
  const first=card('one',{height:120}), second={...card('two',{height:120}),...knowMeNextSlot([first],1000,224,120)};
  assert.equal(second.x-first.x-first.width,8);
  const below=knowMeNextSlot([first],224,224,120);
  assert.equal(below.y-first.y-first.height,8);
  const source=[first,second,card('three',{x:464,height:120})];
  const narrow=responsiveKnowMeLayout(source,224);
  clearLayout(narrow);
  assert.equal(narrow[1].y-narrow[0].y-narrow[0].height,8);
  assert.equal(narrow[2].y-narrow[1].y-narrow[1].height,8);
  assert.deepEqual(responsiveKnowMeLayout(source,1000),source);
});

test('noncolliding legacy grid positions and custom sizes are not migrated by layout',()=>{
  const cards = [card('legacy',{x:8,y:24,width:224.5,height:137.5}),card('other',{x:312,y:408,width:333,height:177})];
  assert.deepEqual(layoutKnowMe(cards),cards);
  assert.deepEqual(responsiveKnowMeLayout(cards,1000),cards);
});

test('active arrange sorts the visual positions stably and only changes coordinates',()=>{
  const source=[card('a',{x:500,y:400,width:224,height:120}),card('b',{x:700,y:50,width:224,height:120}),card('c',{x:100,y:50,width:224,height:120})];
  const original=structuredClone(source), wide=arrangeKnowMeCards(source,800);
  assert.deepEqual(wide.map(({id,x,y})=>({id,x,y})),[{id:'a',x:464,y:0},{id:'b',x:232,y:0},{id:'c',x:0,y:0}]);
  const narrow=arrangeKnowMeCards(source,224);
  assert.deepEqual(narrow.map(({id,x,y})=>({id,x,y})),[{id:'a',x:0,y:256},{id:'b',x:0,y:128},{id:'c',x:0,y:0}]);
  clearLayout(narrow); clearLayout(wide);
  for (const result of [wide,narrow]) assert.deepEqual(result.map(({x,y,...content})=>content),source.map(({x,y,...content})=>content));
  assert.deepEqual(source,original);
  assert.deepEqual(arrangeKnowMeCards(wide,800),wide);
  const huge=Array.from({length:500},(_,i)=>card(String(i),{width:640,height:KNOW_ME_MAX_HEIGHT}));
  const packed=arrangeKnowMeCards(huge,224);
  clearLayout(packed); assert.deepEqual(validateKnowMeCards(packed),packed);
  const projection=responsiveKnowMeLayout(huge,224);
  clearLayout(projection); assert.deepEqual(validateKnowMeCards(projection),projection);
});

test('mixed cards pack under the nearby edge instead of the tallest card in a row',()=>{
  const tall=card('tall',{width:272,height:304,x:24,y:32}), short=card('short',{width:232,height:120,x:320,y:32});
  const medium=card('medium',{width:224,height:136,x:24,y:440});
  const source=[medium,tall,short], packed=arrangeKnowMeCards(source,560);
  assert.deepEqual(packed,[{...medium,x:280,y:128},{...tall,x:0,y:0},{...short,x:280,y:0}]);
  clearLayout(packed);
  assert.deepEqual(arrangeKnowMeCards(packed,560),packed);
  assert.deepEqual(responsiveKnowMeLayout(source.map(item=>({...item,x:item.x+900})),560),packed);
  assert.deepEqual(knowMeNextSlot(packed,560),{x:512,y:128,width:28,height:28});
  assert.deepEqual(knowMeNextSlot(packed,560,224,120),{x:280,y:272,width:224,height:120});
});

test('automatic flow uses measured heights without snapping or rewriting saved dimensions',()=>{
  const wide=card('wide',{width:640,height:120}), narrow=card('narrow',{width:224,height:120,x:648});
  const cards=[wide,narrow];
  const projection=responsiveKnowMeLayout(cards,350,null,item=>item.id==='wide'&&item.width<640 ? 160 : item.height);
  assert.deepEqual(projection,[{...wide,width:350,height:160},{...narrow,x:0,y:168}]);
  clearLayout(projection);
  assert.deepEqual(responsiveKnowMeLayout(cards,1000),cards);
  const measured=arrangeKnowMeCards(cards,640,cards,item=>item.id==='wide' ? 312 : item.height);
  assert.deepEqual(measured,[wide,{...narrow,x:0,y:320}]);
  const grown=layoutKnowMe([{...wide,height:160},{...narrow,x:0,y:128}],'wide',{snapToGrid:false});
  assert.equal(grown[1].y,168);
  assert.deepEqual(cards,[wide,narrow]);
});
