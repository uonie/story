import test from 'node:test';
import assert from 'node:assert/strict';
import { ARCH_LIMITS, downgradeArchitectureDoc, generateArchitectureDoc, isArchitectureV2, makeShape, migrateArchitectureV1, newArchitectureDoc,
  architectureLinkHref, parseArchitectureImport, resolveArchitectureLink, validateArchitectureDiagrams, validateArchitectureDoc } from '../src/architecture-model.js';
import { createHash } from 'node:crypto';
import { WORKSPACE_WRITER_VERSION, serializeWorkspace, validateWorkspace } from '../src/customers.js';
import { releasedArchitectureWorkspace } from './architecture-compat-fixtures.js';
import { legacySharingWorkspace } from './share-fixtures.js';
import { wikiReferenceHref } from '../src/wiki-references.js';

const v1 = () => ({id:'topology',title:'Commerce topology',
  nodes:[{id:'gateway',type:'service',title:'Gateway API',x:-12,y:4,eventId:'page-a'},
    {id:'orders',type:'database',title:'Orders DB',x:252,y:65,eventId:'deleted'}],
  edges:[{id:'orders-link',source:'gateway',target:'orders'}]});

test('v1 migrates to v2 with WIKI links, a broken-link report and an exact v1 backup that downgrades back',()=>{
  const {doc,report} = migrateArchitectureV1(v1(),{wikiPages:[{id:'page-a',title:'Runbook'}]});
  assert.equal(doc.schema,2);
  assert.deepEqual(doc.shapes.map(shape=>[shape.id,shape.kind,shape.link,shape.links]),[
    ['gateway','cloud.app1',{type:'wiki',id:'page-a'},undefined],['orders','cloud.db1',{type:'wiki',id:'deleted'},undefined]]);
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
    d=>({...d,shapes:[{...d.shapes[0],links:[{type:'card',id:'x'}]}]}),
    d=>({...d,shapes:[{...d.shapes[0],links:{type:'wiki',id:'x'}}]}),
    d=>({...d,edges:[{...d.edges[0],src:{id:'gateway',side:'middle'}}]}),
    d=>({...d,shapes:[{...d.shapes[0],style:{fill:'url(javascript:1)'}}]}),
    d=>({...d,shapes:[{...d.shapes[0],parent:'gateway'}]}),
    d=>({...d,edges:[{...d.edges[0],tgt:{id:'missing'}}]}),
    d=>({...d,shapes:[...d.shapes,d.shapes[0]]})
  ]) assert.throws(()=>validateArchitectureDiagrams([damage(structuredClone(doc))]));
});

test('shapes keep several WIKI / STORY / TRACK / card links, fold the legacy link, and edges keep a chosen side',()=>{
  const {doc} = migrateArchitectureV1(v1());
  const links = [{type:'node',id:'n1'},{type:'track',id:'t1'},{type:'card',track:'t1',id:'c1'},{type:'wiki',id:'page-a'}];
  const [bare,other] = doc.shapes.map(({link:_,...shape})=>shape);
  const legacy = {...doc,shapes:[{...bare,link:{type:'wiki',id:'page-a'}},{...other,links}],
    edges:[{...doc.edges[0],src:{id:'gateway',side:'r'},tgt:{id:'orders',side:'l'}}]};
  const valid = validateArchitectureDoc(legacy);
  assert.deepEqual(valid.shapes[0].link,{type:'wiki',id:'page-a'});
  assert(!('links' in valid.shapes[0]),'a lone WIKI link keeps the legacy field');
  assert(!('link' in valid.shapes[1]),'several links are stored only as links');
  assert.deepEqual(validateArchitectureDoc({...legacy,shapes:[{...bare,links:[{type:'wiki',id:'page-a'}]},legacy.shapes[1]]}).shapes[0],valid.shapes[0],
    'a single WIKI entry in links is stored back as link');
  assert.deepEqual(validateArchitectureDoc({...legacy,shapes:[{...bare,links:[{type:'node',id:'n1'}]},legacy.shapes[1]]}).shapes[0].links,[{type:'node',id:'n1'}]);
  assert(!('side' in validateArchitectureDoc(doc).edges[0].src),'auto ends store no side');
  assert.deepEqual(valid.shapes[1].links,links);
  assert.deepEqual([valid.edges[0].src,valid.edges[0].tgt],[{id:'gateway',side:'r'},{id:'orders',side:'l'}]);
  const dupes = validateArchitectureDoc({...legacy,shapes:[legacy.shapes[0],{...other,links:[...links,...links]}]});
  assert.equal(dupes.shapes[1].links.length,links.length,'duplicate links collapse');
  const many = Array.from({length:21},(_,i)=>({type:'node',id:`n${i}`}));
  assert.throws(()=>validateArchitectureDoc({...legacy,shapes:[legacy.shapes[0],{...other,links:many}]}));
  const mentions = new Map([[architectureLinkHref({type:'card',track:'t1',id:'c1'}),{label:'Card one'}]]);
  assert.equal(resolveArchitectureLink({type:'card',track:'t1',id:'c1'},{mentions}).title,'Card one');
  assert.equal(resolveArchitectureLink({type:'node',id:'gone'},{mentions}).ok,false);
});

test('edges accept curved routes and arrow choices, and edges without one keep their saved form',()=>{
  const {doc} = migrateArchitectureV1(v1()), [edge] = doc.edges;
  assert.deepEqual(validateArchitectureDoc(doc).edges[0],edge,'an edge without an arrow key is unchanged (it still renders an end arrow)');
  for (const arrow of ['none','end','both']) {
    const valid = validateArchitectureDoc({...doc,edges:[{...edge,route:'bezier',style:{arrow}}]}).edges[0];
    assert.deepEqual([valid.route,valid.style.arrow],['bezier',arrow]);
  }
  assert.throws(()=>validateArchitectureDoc({...doc,edges:[{...edge,style:{arrow:'start'}}]}));
  assert.throws(()=>validateArchitectureDoc({...doc,edges:[{...edge,route:'spline'}]}));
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

test('released data round-trips byte for byte and the previous writer is refused',()=>{
  // Golden digests come from serializeWorkspace(validateWorkspace(fixture)) on the released code (e705d587).
  const released = {
    released:['bb1a3d4d47b6f00539f26f0a87116e7ab1b0f46745efa5e0319d4b938c774805',releasedArchitectureWorkspace],
    sharing:['85e25cb76161b48cbd381461201819aa68a087946f049ea4b4644bb138c4f2fd',legacySharingWorkspace]};
  for (const [name,[digest,make]] of Object.entries(released)) {
    const bytes = serializeWorkspace(validateWorkspace(make()));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest,`${name}: output matches the released writer`);
    assert.equal(serializeWorkspace(validateWorkspace(JSON.parse(bytes))),bytes,`${name}: a second save is a no-op`);
    const shapes = JSON.parse(bytes).customers.flatMap(c=>c.architectureDiagrams).flatMap(d=>d.shapes||[]);
    assert.ok(shapes.every(shape=>!('links' in shape)),`${name}: one WIKI link stays in the legacy link field`);
  }
  assert.notEqual(WORKSPACE_WRITER_VERSION,'arch-v3','tabs still running the released ARCH code are refused with 409 before they can overwrite links or sides');
});

test('ARCH link targets use the same udon-wiki: references as WIKI @mentions', () => {
  assert.equal(architectureLinkHref({type:'wiki',id:'p 1'}),wikiReferenceHref('page','p 1'));
  assert.equal(architectureLinkHref({type:'node',id:'n/1'}),wikiReferenceHref('node','n/1'));
  assert.equal(architectureLinkHref({type:'track',id:'t1'}),wikiReferenceHref('track','t1'));
  assert.equal(architectureLinkHref({type:'card',track:'t1',id:'c1'}),wikiReferenceHref('card','t1','c1'));
});
