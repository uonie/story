import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { createSeed } from '../src/seed.js';
import { DEFAULT_BOARD_COLUMNS, STORAGE_KEY, validateData } from '../src/model.js';
import { emptyWorkspace, migrateWorkspace, validateWorkspace, activeCustomers, addCustomer, customerShortcut, setCustomerArchived, removeCustomer, persistWorkspace, restoreWorkspace, serializeWorkspace, serializeCustomerBackup } from '../src/customers.js';
import { CUSTOMER_LOGO_LIMIT } from '../src/customer-logo.js';

function logoFixture(width,height,color) {
  const chunk=(type,bytes)=>{
    const tag=Buffer.from(type),length=Buffer.alloc(4),crc=Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    crc.writeUInt32BE(crc32(Buffer.concat([tag,bytes])));
    return Buffer.concat([length,tag,bytes,crc]);
  };
  const header=Buffer.alloc(13),row=Buffer.alloc(1+width*4);
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
  for(let i=1;i<row.length;i+=4){row[i]=color;row[i+3]=255;}
  return 'data:image/png;base64,'+Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.concat(Array.from({length:height},()=>row)))),chunk('IEND',Buffer.alloc(0))
  ]).toString('base64');
}

test('legacy migration preserves the entire DAG in one customer without splitting roots or dropping fields',()=>{
  const graph=createSeed();
  graph.nodes.push({...structuredClone(graph.nodes[0]),id:'another-customer',title:'另一工作区根'});
  graph.edges.push({id:'shared-customer-link',source:'another-customer',target:'demo-1',type:'contains',order:50});
  graph.nodes[1].workPackages=[{id:'p',name:'评审',date:'2026-12-01',detail:'进展',expanded:true}];
  graph.nodes[1].isProject=true;graph.nodes[1].leftColor='#0078D4';graph.nodes[1].highlighted=true;
  const original=structuredClone(graph),migrated=migrateWorkspace(graph);
  assert.equal(migrated.customers.length,1);
  assert.deepEqual(migrated.customers[0].graph,validateData(graph));
  assert.deepEqual(graph,original);
  const memory=new Map([[STORAGE_KEY,JSON.stringify(graph)]]),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)};
  const restored=restoreWorkspace(storage);
  assert.equal(JSON.parse(memory.get(STORAGE_KEY)).version,1,'reading never overwrites the original');
  persistWorkspace(storage,restored);
  assert.deepEqual(restoreWorkspace(storage),migrated);
  assert.deepEqual(restored.customers[0].graph,validateData(original));
});
test('new customers have empty isolated graphs, independent viewports and round-trip all workspace metadata',()=>{
  const first=migrateWorkspace(createSeed()),second=addCustomer(first,'第二工作区','second');
  assert.equal(first.customers.length,1);
  assert.deepEqual(second.customers[1].graph,{version:1,nodes:[],edges:[]});
  second.customers[1].graph.nodes.push({...structuredClone(second.customers[0].graph.nodes[0]),title:'独立根节点'});
  second.customers[1].viewport={x:-120,y:80,zoom:1.2};
  second.customers[0].name='重新命名';
  assert.notEqual(second.customers[0].graph.nodes[0].title,'独立根节点');
  assert.notEqual(second.customers[0].viewport.x,-120);
  assert.deepEqual(validateWorkspace(JSON.parse(serializeWorkspace(second))),second);
});
test('workspace validation fails before writes and preserves corrupt or quota-limited legacy storage',()=>{
  const good=migrateWorkspace(createSeed());
  for(const change of [
    w=>w.customers.push(structuredClone(w.customers[0])),
    w=>w.customers[0].name='  ',
    w=>w.customers[0].viewport.zoom=0,
    w=>w.customers[0].viewport.x=Infinity,
    w=>w.activeCustomerId='missing',
    w=>w.view='invalid',
    w=>w.customers[0].graph.edges[0].target='missing',
  ]){
    const next=structuredClone(good);change(next);let writes=0;
    assert.throws(()=>persistWorkspace({setItem:()=>writes++},next));assert.equal(writes,0);
  }
  const original=JSON.stringify(createSeed()),storage={getItem:()=>original,setItem:()=>{throw new Error('quota');}};
  assert.throws(()=>persistWorkspace(storage,restoreWorkspace(storage)),/quota/);
  assert.equal(storage.getItem(STORAGE_KEY),original);
  assert.throws(()=>restoreWorkspace({getItem:()=>'{broken'}));
});

test('customer archive preserves complete records, survives backups, and restores from an all-archived home',()=>{
  const first=migrateWorkspace(createSeed()), id=first.activeCustomerId;
  const workspace=addCustomer(first,first.customers[0].name,'same-name');
  workspace.customers[0].wikiPages=[{id:'page',parentId:null,title:'Archived wiki page',markdown:'',createdAt:'2026-03-17T00:00:00.000Z',updatedAt:'2026-03-17T00:00:00.000Z',tag:'event',date:'2026-03-17'}];
  workspace.customers[0].viewport={x:-90,y:54,zoom:.8};
  const inactive=setCustomerArchived(workspace,id,true);
  assert.deepEqual(inactive.customers[0],{...workspace.customers[0],archived:true});
  assert.deepEqual(activeCustomers(inactive),[workspace.customers[1]]);
  assert.equal(inactive.activeCustomerId,'same-name');
  const all=setCustomerArchived(inactive,'same-name',true);
  assert.equal(all.view,'home');
  assert.equal(all.activeCustomerId,null);
  assert.deepEqual(validateWorkspace(JSON.parse(serializeWorkspace(all))),all);
  assert.deepEqual(activeCustomers(all),[]);
  assert.deepEqual(setCustomerArchived(all,id,false).customers[0],workspace.customers[0]);
  assert.equal(setCustomerArchived(all,id,false).activeCustomerId,id);
  assert.throws(()=>validateWorkspace({...all,view:'customer',activeCustomerId:id}),/工作区或页面无效/);
  assert.throws(()=>validateWorkspace({...workspace,customers:workspace.customers.map(customer=>({...customer,archived:'true'}))}),/归档状态无效/);
});

test('optional two-character shortcuts round-trip independently of customer names',()=>{
  const workspace=addCustomer(addCustomer(emptyWorkspace(),'新工作区','one'),'汉字工作区','two');
  workspace.customers[0].shortcut='  阿🧑‍💻  ';
  const saved=validateWorkspace(JSON.parse(serializeWorkspace(workspace)));
  assert.equal(saved.customers[0].name,'新工作区');
  assert.equal(customerShortcut(saved.customers[0]),'阿🧑‍💻');
  assert.equal(customerShortcut(saved.customers[1]),'汉字');
  delete saved.customers[0].shortcut;
  assert.equal(customerShortcut(saved.customers[0]),'新工');
  for(const invalid of ['字','三个字','中 文',null]){
    saved.customers[0].shortcut=invalid;
    assert.throws(()=>serializeWorkspace(saved),/两个不含空格/);
  }
});

test('permanent customer deletion targets exactly one stable ID and persists the last-customer empty state',()=>{
  const workspace=addCustomer(addCustomer(emptyWorkspace(),'Same name','first'),'Same name','second');
  const after=removeCustomer(workspace,'first');
  assert.deepEqual(after.customers,[workspace.customers[1]]);
  assert.equal(after.activeCustomerId,'second');
  assert.throws(()=>removeCustomer(after,'first'),/已不存在/);
  const memory=new Map(),storage={getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,value)};
  persistWorkspace(storage,removeCustomer(after,'second'));
  assert.deepEqual(restoreWorkspace(storage),emptyWorkspace());
});

test('Know Me is per customer, survives complete backups, and missing old fields default to empty',()=>{
  const first=migrateWorkspace(createSeed()),workspace=addCustomer(first,'独立工作区','second');
  assert.deepEqual(workspace.customers.map(c=>c.knowMeCards),[[],[]]);
  const card={id:'note',title:'信息标题',content:'四行\n可变内容',color:'#0078D4',x:24,y:32,width:224,height:136};
  workspace.customers[0].knowMeCards=[card];
  workspace.customers[1].knowMeCards=[{...card,title:'另一工作区的信息',width:320,height:120,x:400}];
  const graphBefore=structuredClone(workspace.customers.map(c=>c.graph)),original=structuredClone(workspace);
  const restored=validateWorkspace(JSON.parse(serializeWorkspace(workspace)));
  assert.deepEqual(restored,original);assert.deepEqual(workspace,original);
  assert.deepEqual(restored.customers.map(c=>c.graph),graphBefore);
  const old=structuredClone(workspace);delete old.customers[0].knowMeCards;delete old.customers[1].knowMeCards;
  assert.deepEqual(validateWorkspace(old).customers.map(c=>c.knowMeCards),[[],[]]);
  assert.deepEqual(migrateWorkspace(createSeed()).customers[0].knowMeCards,[]);
});

test('invalid Know Me backups are rejected before any write or partial customer replacement',()=>{
  const workspace=addCustomer(migrateWorkspace(createSeed()),'第二工作区','second');
  const card={id:'note',title:'有效',content:'正文',color:'#0078D4',x:0,y:0,width:224,height:136};
  for(const invalid of [null,{},[card,{...card}],[{...card,color:'url(javascript:x)'}],[{...card,width:Infinity}],[{...card,unexpected:true}]]){
    const next=structuredClone(workspace);next.customers[1].knowMeCards=invalid;
    const before=structuredClone(next);let writes=0;
    assert.throws(()=>persistWorkspace({setItem:()=>writes++},next));
    assert.equal(writes,0);assert.deepEqual(next,before);
  }
});

const architectureFixture=()=>({
  id:'topology',title:'Commerce topology',
  nodes:[{id:'gateway',type:'service',title:'Gateway API',x:-12,y:4,eventId:'shared'},
    {id:'orders',type:'database',title:'Orders DB',x:252,y:65,eventId:'deleted'}],
  edges:[{id:'orders-link',source:'gateway',target:'orders'}]
});

test('one-customer backup projects the selected saved ID, retaining settings, paused work and references',()=>{
  const first=migrateWorkspace(createSeed()), workspace=addCustomer(first,first.customers[0].name,'same-name');
  const [selected,other]=workspace.customers, primary=selected.graph.nodes[1];
  primary.trackPaused=true;
  selected.graph.version=2;
  selected.graph.tracks=[{id:'track',primaryNodeId:primary.id,status:'进行中',boardColumns:DEFAULT_BOARD_COLUMNS,workPackages:[
    {id:'lane',name:'Lane',date:'',detail:''},
    {id:'saved-card',parentId:'lane',name:'Card',date:'',detail:'',comments:[
      {id:'history',text:'Saved comment',createdAt:'2026-03-17T00:00:00.000Z',updatedAt:'2026-03-17T00:00:00.000Z'}
    ]}
  ]}];
  Object.assign(selected,{
    shortcut:'AB',logo:logoFixture(12,12,80),
    knowMeCards:[{id:'note',title:'Saved note',content:'Note body',color:'#0078D4',x:24,y:32,width:224,height:136}],
    events:[{id:'shared',title:'Saved Event',type:'event',date:'2026-03-17',time:'',body:[
      {type:'workCard',trackId:'track',cardId:'saved-card',label:'Lane > Card'}
    ]}],
    architectureDiagrams:[architectureFixture()]
  });
  const saved=validateWorkspace(workspace),original=structuredClone(saved);
  assert.equal(saved.activeCustomerId,other.id);
  assert.deepEqual(JSON.parse(serializeCustomerBackup(saved,selected.id)),{
    version:2,view:'customer',activeCustomerId:selected.id,customers:[saved.customers[0]]
  });
  assert.deepEqual(saved,original);
  assert.throws(()=>serializeCustomerBackup(saved,'missing'),/已保存数据/);
  assert.throws(()=>serializeCustomerBackup(setCustomerArchived(saved,selected.id,true),selected.id),/已保存数据/);
});

test('architecture validates legacy empty defaults and keeps per-customer links when legacy events become tagged Wiki pages',()=>{
  const workspace=addCustomer(migrateWorkspace(createSeed()),'Another customer','second');
  assert.deepEqual(workspace.customers.map(customer=>customer.architectureDiagrams),[[],[]]);
  const [first,second]=workspace.customers, shared={id:'shared',title:'Handoff',type:'incident',date:'2026-03-17',time:'',body:[]};
  first.events=[shared];
  second.events=[{...shared,title:'Another customer’s Event',date:'2026-03-19'}];
  first.architectureDiagrams=[architectureFixture()];
  second.architectureDiagrams=[architectureFixture()];
  second.architectureDiagrams[0].nodes[0].x=16;
  const storage=new Map(), adapter={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};
  persistWorkspace(adapter,workspace);
  const restored=restoreWorkspace(adapter), page=(title,date)=>({id:'shared',parentId:null,title,markdown:'',createdAt:`${date}T00:00:00.000Z`,updatedAt:`${date}T00:00:00.000Z`,tag:'incident',date});
  assert.deepEqual(restored.customers.map(customer=>customer.wikiPages),[[page('Handoff','2026-03-17')],[page('Another customer’s Event','2026-03-19')]]);
  assert(restored.customers.every(customer=>!Object.hasOwn(customer,'events')&&!Object.hasOwn(customer,'eventFolders')));
  assert.deepEqual(restored.customers.map(customer=>customer.architectureDiagrams),[first.architectureDiagrams,second.architectureDiagrams],'geometry and links to the converted pages round-trip; dangling links stay dangling');
  assert.deepEqual(JSON.parse(storage.get(STORAGE_KEY)).customers.map(customer=>Object.hasOwn(customer,'events')),[false,false],'storage only receives the new format');
  const old=structuredClone(workspace);delete old.customers[0].architectureDiagrams;
  assert.deepEqual(validateWorkspace(old).customers[0].architectureDiagrams,[]);
  assert.deepEqual(validateWorkspace(old).customers[1].architectureDiagrams,second.architectureDiagrams);
});

test('architecture rejects malformed diagrams before the atomic workspace write',()=>{
  const workspace=migrateWorkspace(createSeed());
  for(const damage of [
    () => null,
    diagrams => [...diagrams,...diagrams],
    ([diagram]) => [{...diagram,title:'   '}],
    ([diagram]) => [{...diagram,nodes:[...diagram.nodes,diagram.nodes[0]]}],
    ([diagram]) => [{...diagram,nodes:[{...diagram.nodes[0],x:Infinity},diagram.nodes[1]]}],
    ([diagram]) => [{...diagram,nodes:[{...diagram.nodes[0],body:'Copied EVENT'},diagram.nodes[1]]}],
    ([diagram]) => [{...diagram,edges:[{...diagram.edges[0],target:'other-diagram-shape'}]}],
    ([diagram]) => [{...diagram,edges:[{...diagram.edges[0],target:'gateway'}]}],
    ([diagram]) => [{...diagram,edges:[...diagram.edges,{id:'reverse',source:'orders',target:'gateway'}]}]
  ]){
    const next=structuredClone(workspace);
    next.customers[0].architectureDiagrams=damage([architectureFixture()]);
    let writes=0;
    assert.throws(()=>persistWorkspace({setItem:()=>writes++},next));
    assert.equal(writes,0,'invalid architecture never overwrites the original workspace');
  }
});

test('bounded, square customer logos round-trip without merging customers or changing old backups',()=>{
  const workspace=addCustomer(migrateWorkspace(createSeed()),'独立工作区','second');
  assert(workspace.customers.every(c=>!Object.hasOwn(c,'logo')));
  const red=logoFixture(16,16,230),blue=logoFixture(16,16,36);
  workspace.customers[0].logo=red;workspace.customers[1].logo=blue;
  assert.deepEqual(validateWorkspace(JSON.parse(serializeWorkspace(workspace))),workspace);
  const record=Buffer.from(red.split(',')[1],'base64');
  record[record.length-1]^=1;
  for(const invalid of [
    null,'https://example.invalid/logo.png','data:image/svg+xml;base64,PHN2Zy8+',red+'AAAA',
    `data:image/png;base64,${'A'.repeat(CUSTOMER_LOGO_LIMIT)}`,
    logoFixture(16,8,90),logoFixture(100,100,90),`data:image/png;base64,${record.toString('base64')}`
  ]){
    const corrupted=structuredClone(workspace);corrupted.customers[1].logo=invalid;
    let writes=0;assert.throws(()=>persistWorkspace({setItem:()=>writes++},corrupted),/Logo/);
    assert.equal(writes,0,'invalid logo must not overwrite a workspace or partially persist');
  }
});

test('adding a logo cannot increase the UTF-8 backup beyond the import limit',()=>{
  const workspace=migrateWorkspace(createSeed()),customer=workspace.customers[0];
  customer.knowMeCards=Array.from({length:190},(_,i)=>({id:`note-${i}`,title:'记录',content:'字'.repeat(10000),color:'#0078D4',x:0,y:i*128,width:160,height:120}));
  customer.logo=logoFixture(16,16,128);
  let writes=0;
  assert.throws(()=>persistWorkspace({setItem:()=>writes++},workspace,{enforceBackupLimit:true}),/5 MB/,'the cap applies to encoded bytes, not JavaScript characters');
  assert.equal(writes,0);
});
