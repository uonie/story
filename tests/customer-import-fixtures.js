import { DEFAULT_VIEWPORT, validateWorkspace } from '../src/customers.js';
import { DEFAULT_BOARD_COLUMNS } from '../src/model.js';

const logos = [
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQC1jwHwADrAIORnnuCAAAAABJRU5ErkJggg==',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGM4HiH3HwAFZAI9aR7uFAAAAABJRU5ErkJggg=='
];
export const fixtureNode = (id,title,fields={})=>({id,title,type:'business',status:'未开始',owner:'',detail:'',x:0,y:0,collapsed:false,...fields});
export const fixtureBoard = (label)=>({
  workPackages:[
    {id:'lane',name:`${label} sprint`,date:'',detail:''},
    {id:'card',parentId:'lane',name:`${label} card`,date:'',detail:'Synthetic board detail',columnId:'review',
      comments:[{id:'comment',text:`${label} update`,createdAt:'2026-03-17T00:00:00.000Z',updatedAt:'2026-03-17T01:00:00.000Z'}]}
  ],
  boardColumns:[...DEFAULT_BOARD_COLUMNS,{id:'review',name:`${label} review`,color:'#0078D4'}]
});
export const fixtureNote = (title)=>({id:'fixture-note',title,content:'Synthetic note',color:'#0078D4',x:0,y:0,width:224,height:128});

export function fixtureCustomer(id,name,label,archived=false) {
  return {
    id,name,archived,shortcut:archived?'AR':'IN',logo:logos[Number(archived)],viewport:{...DEFAULT_VIEWPORT,x:archived?-43:65},viewInitialized:true,
    graph:{
      version:2,
      nodes:[
        fixtureNode('root',`${label} Story`,{type:'customer'}),
        fixtureNode('primary',`${label} Track primary`,{isProject:true,legacyTrackId:'history-inline',...fixtureBoard(`${label} old`)}),
        fixtureNode('paused',`${label} paused primary`,{trackPaused:true,legacyTrackId:'track-paused',...fixtureBoard(`${label} paused`)}),
        fixtureNode('person',`${label} Person`,{type:'person'})
      ],
      edges:[{id:'story-link',source:'root',target:'person',type:'contains'}],
      tracks:[{id:'track-live',primaryNodeId:'primary',status:'进行中',nodeIds:['root'],...fixtureBoard(`${label} live`)}]
    },
    knowMeCards:[fixtureNote(`${label} note`)],
    wikiPages:[{id:'customer-page',parentId:null,title:`${label} document`,markdown:`# ${label} document`,
      createdAt:'2026-03-17T00:00:00.000Z',updatedAt:'2026-03-17T00:00:00.000Z'}],
    eventFolders:[{id:'folder',name:`${label} folder`}],
    events:[
      {id:'event-root',date:'2026-03-17',time:'',type:'event',title:`${label} Event`,folderId:'folder',
        body:[{type:'person',nodeId:'person',label:'Fixture Person'},{type:'text',text:' and '},
          {type:'workCard',trackId:'track-live',cardId:'card',label:'Fixture Card'},
          {type:'workCard',trackId:'track-paused',cardId:'card',label:'Paused Card'},
          {type:'page',eventId:'event-wiki',label:'Fixture Wiki'}]},
      {id:'event-wiki',date:'2026-03-17',time:'',type:'meeting',title:`${label} Wiki`,folderId:'folder',wikiParentId:'event-root',body:[]}
    ],
    architectureDiagrams:[{id:'diagram',title:`${label} Diagram`,nodes:[{id:'node',title:`${label} Service`,type:'service',x:0,y:0,eventId:'event-root'}],edges:[]}]
  };
}
export const fixtureWorkspace = (...customers)=>validateWorkspace({
  version:2,view:'home',activeCustomerId:customers.find(customer=>!customer.archived)?.id ?? null,customers
});
export function customerImportFixtures() {
  return {
    current:fixtureWorkspace(fixtureCustomer('active-echo','Fixture Echo','Active'),
      fixtureCustomer('archived-echo','Fixture Echo','Archived',true),fixtureCustomer('untouched','Fixture Other','Other')),
    source:fixtureWorkspace(fixtureCustomer('active-echo','Fixture Echo','Incoming note'),
      fixtureCustomer('untouched','Fixture Echo','Incoming copy'),fixtureCustomer('unselected','Fixture Excluded','Excluded')),
    legacy:{version:1,nodes:[fixtureNode('root','Fixture Legacy Canvas',{type:'customer'}),
      fixtureNode('primary','Legacy board primary',{isProject:true,status:'已完成',...fixtureBoard('Legacy')})],edges:[]}
  };
}
