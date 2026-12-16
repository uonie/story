import test from 'node:test';
import assert from 'node:assert/strict';
import { ARCH_LIMITS, downgradeArchitectureDoc, generateArchitectureDoc, isArchitectureV2, makeShape, migrateArchitectureV1, newArchitectureDoc,
  parseArchitectureImport, resolveArchitectureLink, validateArchitectureDiagrams, validateArchitectureDoc } from '../src/architecture-model.js';

const v1 = () => ({id:'topology',title:'Commerce topology',
  nodes:[{id:'gateway',type:'service',title:'Gateway API',x:-12,y:4,eventId:'page-a'},
    {id:'orders',type:'database',title:'Orders DB',x:252,y:65,eventId:'deleted'}],
  edges:[{id:'orders-link',source:'gateway',target:'orders'}]});

test('v1 migrates to v2 with WIKI links, a broken-link report and an exact v1 backup that downgrades back',()=>{
  const {doc,report} = migrateArchitectureV1(v1(),{wikiPages:[{id:'page-a',title:'Runbook'}]});
  assert.equal(doc.schema,2);
  assert.deepEqual(doc.shapes.map(shape=>[shape.id,shape.kind,shape.link]),[
    ['gateway','cloud.app1',{type:'wiki',id:'page-a'}],['orders','cloud.db1',{type:'wiki',id:'deleted'}]]);
  assert.deepEqual(doc.edges,[{id:'orders-link',src:{id:'gateway'},tgt:{id:'orders'},route:'straight',points:[]}]);
  assert.deepEqual(report.brokenLinks,[{shape:'Orders DB',id:'deleted'}]);
  assert.equal(report.links,2);
  assert.deepEqual(validateArchitectureDoc(doc),doc);
  assert.deepEqual(downgradeArchitectureDoc(doc),v1());
  const {v1:_backup,...fresh} = doc;
  const downgraded = downgradeArchitectureDoc(fresh);
  assert.deepEqual(downgraded.nodes.map(node=>[node.id,node.type,node.eventId]),[['gateway','service','page-a'],['orders','database','deleted']]);
  assert.deepEqual(validateArchitectureDiagrams([downgraded]),[downgraded]);
});

test('workspace validation accepts v1 and v2 diagrams side by side and rejects unknown fields',()=>{
  const {doc} = migrateArchitectureV1({...v1(),id:'other'});
  assert.equal(validateArchitectureDiagrams([v1(),doc]).filter(isArchitectureV2).length,1);
  for (const damage of [
    d=>({...d,extra:1}),
    d=>({...d,shapes:[{...d.shapes[0],kind:'vendor.icon'}]}),
    d=>({...d,shapes:[{...d.shapes[0],link:{type:'event',id:'x'}}]}),
    d=>({...d,shapes:[{...d.shapes[0],style:{fill:'url(javascript:1)'}}]}),
    d=>({...d,shapes:[{...d.shapes[0],parent:'gateway'}]}),
    d=>({...d,edges:[{...d.edges[0],tgt:{id:'missing'}}]}),
    d=>({...d,shapes:[...d.shapes,d.shapes[0]]})
  ]) assert.throws(()=>validateArchitectureDiagrams([damage(structuredClone(doc))]));
});

test('2000-shape limit and 5 MB cap are enforced on validation and import',()=>{
  const big = generateArchitectureDoc(ARCH_LIMITS.shapes);
  assert.equal(big.shapes.length,ARCH_LIMITS.shapes);
  assert.doesNotThrow(()=>validateArchitectureDoc(big));
  const over = structuredClone(big);
  over.shapes.push(makeShape('rect',0,0));
  assert.throws(()=>validateArchitectureDoc(over),/2000|2,000/);
  const huge = newArchitectureDoc('Huge');
  for (let i = 0; i < 1500; i++) huge.shapes.push({...makeShape('rect',i,0),text:'x'.repeat(500),style:{fill:'#ffffff',stroke:'#000000',fc:'#000000',dash:'1 2 3 4 5 6 7 8 9',sw:2,fs:13,fw:400}});
  for (let i = 0; i < 4000; i++) huge.edges.push({id:`e${i}`,src:{x:0,y:0},tgt:{x:1,y:1},route:'straight',points:Array.from({length:50},(_,k)=>({x:k*1.123456789,y:k*2.123456789})),label:'y'.repeat(200)});
  assert.throws(()=>validateArchitectureDoc(huge),/5 MB/);
  assert.throws(()=>parseArchitectureImport('x'.repeat(ARCH_LIMITS.bytes + 1)),/5 MB/);
});

test('JSON import accepts v2 docs, v1 diagrams and v1 exports, and resolver never throws',()=>{
  const doc = newArchitectureDoc('One');
  assert.equal(parseArchitectureImport(JSON.stringify(doc)).docs[0].id,doc.id);
  const imported = parseArchitectureImport(JSON.stringify({diagrams:[v1()]}));
  assert.equal(imported.docs[0].schema,2);
  assert.equal(imported.reports.length,1);
  assert.throws(()=>parseArchitectureImport('{nope'));
  const pages = [{id:'p',title:'Page'}];
  assert.deepEqual(resolveArchitectureLink({type:'wiki',id:'p'},{wikiPages:pages}).title,'Page');
  assert.equal(resolveArchitectureLink({type:'wiki',id:'gone'},{wikiPages:pages}).ok,false);
  assert.equal(resolveArchitectureLink(undefined).ok,false);
});

test('k8s and security kinds keep their deeper palette shades', async () => {
  const { SHAPES } = await import('../src/architecture-shapes.js');
  const { PALETTE } = await import('../src/model.js');
  const palette = new Set(PALETTE.map(c => c.value));
  const stroke = kind => SHAPES[kind].style.stroke;
  for (const kind of ['ct.k8s', 'cloud.k8s']) assert.equal(stroke(kind), '#2A446F', kind);
  for (const kind of ['cloud.firewall', 'cloud.identity', 'cloud.key']) assert.equal(stroke(kind), '#73262F', kind);
  for (const kind of ['ct.region', 'cloud.vm']) assert.equal(stroke(kind), '#0078D4', kind);
  for (const kind of ['ct.security', 'cloud.lb']) assert.equal(stroke(kind), '#F4364C', kind);
  for (const kind of ['ct.k8s', 'cloud.k8s', 'cloud.firewall', 'cloud.identity', 'cloud.key']) assert.ok(palette.has(stroke(kind)), kind);
});
