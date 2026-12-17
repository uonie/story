import { addCustomer, emptyWorkspace, validateWorkspace } from '../src/customers.js';
import { migrateArchitectureV1 } from '../src/architecture-model.js';

// Diagrams in the shapes the released writer (arch-v3) stores: v1, migrated v2 with its v1 backup,
// v2 with one WIKI link per shape, and v2 without links.
const legacy = () => ({id:'legacy',title:'Legacy topology',
  nodes:[{id:'gateway',type:'service',title:'Gateway',x:10,y:20,eventId:'page-a'},{id:'db',type:'database',title:'Orders',x:250,y:20}],
  edges:[{id:'legacy-edge',source:'gateway',target:'db'}]});
const meta = {grid:true,snap:true,gridSize:10,defaultRoute:'orthogonal',bg:'#ffffff'};
const shape = (id,fields={}) => ({id,kind:'rect',x:0,y:0,w:120,h:60,text:id,...fields});

export function releasedArchitectureWorkspace() {
  const workspace = addCustomer(emptyWorkspace(),'Compat workspace','compat-workspace');
  workspace.customers[0].wikiPages = [{id:'page-a',parentId:null,title:'Runbook',markdown:'Body',
    createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'}];
  workspace.customers[0].architectureDiagrams = [
    legacy(),
    {...migrateArchitectureV1({...legacy(),id:'migrated'}).doc,title:'Migrated'},
    {schema:2,id:'linked',title:'Linked',rev:3,meta,
      shapes:[shape('a',{link:{type:'wiki',id:'page-a'},style:{fill:'#ffffff'}}),shape('b',{x:200}),shape('group',{kind:'container',w:400,h:200})],
      edges:[{id:'e1',src:{id:'a'},tgt:{id:'b'},label:'calls',route:'orthogonal',points:[{x:150,y:30}]},
        {id:'e2',src:{x:0,y:100},tgt:{id:'b'},route:'straight',points:[]}]},
    {schema:2,id:'plain',title:'Plain',rev:1,meta,shapes:[shape('only')],edges:[]}
  ];
  return workspace;
}

// The same workspace after the multi-link editor saved several links per shape and chosen connection sides.
export function multiLinkWorkspace() {
  const workspace = releasedArchitectureWorkspace();
  const linked = workspace.customers[0].architectureDiagrams[2];
  linked.shapes[0] = {...linked.shapes[0],link:undefined,links:[{type:'node',id:'n1'},{type:'wiki',id:'page-a'},
    {type:'card',id:'c1',track:'t1'},{type:'wiki',id:'page-b'}]};
  delete linked.shapes[0].link;
  linked.shapes[1] = {...linked.shapes[1],links:[{type:'track',id:'t1'}]};
  linked.edges[0] = {...linked.edges[0],src:{id:'a',side:'r'},tgt:{id:'b',side:'l'}};
  return validateWorkspace(workspace);
}
