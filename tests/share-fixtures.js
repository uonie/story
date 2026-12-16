import { addCustomer, emptyWorkspace, validateWorkspace } from '../src/customers.js';
import { DEFAULT_BOARD_COLUMNS } from '../src/model.js';
import { wikiReferenceHref } from '../src/wiki-references.js';

export const fixtureCustomerId = 'private-owner-customer-id';
export const sharedName = 'Synthetic Bluebird';
export const shareText = {
  story:'Only Story node body',person:'Only Story person title',owner:'Only Story assigned owner',
  personDetail:'Folded person detail',
  inline:'Inline board card body',independent:'Independent board card body',note:'Only NOTE private body',
  wiki:'Wiki visible Markdown body',event:'Event visible body',architecture:'Architecture diagram body',
  wikiPerson:'Stored automatic Wiki person label',wikiCard:'Stored automatic Wiki card label',
  eventPerson:'Stored automatic Event person label',eventCard:'Stored automatic Event card label'
};
export const sourceIds = {
  person:'sensitive-story-person-id',inline:'sensitive-inline-primary-id',primary:'sensitive-independent-primary-id',
  track:'sensitive-independent-track-id',card:'sensitive-board-card-id',event:'sensitive-event-record-id'
};
const time = '2026-01-01T00:00:00.000Z';
const node = (id,title,fields={}) => ({id,title,type:'service',status:'进行中',owner:shareText.owner,detail:shareText.story,
  subtitle:'Only Story subtitle',x:0,y:0,collapsed:false,...fields});
const board = detail => [
  {id:'fixture-lane',name:'Release sprint',date:'2026-01-02',endDate:'2026-01-09',detail:'Sprint briefing'},
  {id:sourceIds.card,name:detail.replace(' body',''),date:'2026-01-02',detail,parentId:'fixture-lane',tags:['fixture'],
    comments:[{id:'private-comment-id',text:'Card comment text',createdAt:time,updatedAt:time}]}
];
const wikiPage = (id,parentId,title,markdown) => ({id,parentId,title,markdown,createdAt:time,updatedAt:time});
const ref = (kind,...ids) => wikiReferenceHref(kind,...ids);

// The stored shape written before EVENT became tagged Wiki pages; validation converts it.
export function legacySharingWorkspace() {
  const workspace = addCustomer(emptyWorkspace(),sharedName,fixtureCustomerId);
  Object.assign(workspace.customers[0],{
    graph:{version:2,nodes:[
      node(sourceIds.inline,'Inline project',{isProject:true,workPackages:board(shareText.inline)}),
      node(sourceIds.primary,'Independent project',{isProject:true}),
      node(sourceIds.person,shareText.person,{type:'person',detail:shareText.personDetail}),
      node('paused-primary','Not on the active shared board',{trackPaused:true,workPackages:board('Hidden paused board body')})
    ],edges:[
      {id:'contains-person',source:sourceIds.inline,target:sourceIds.person,type:'contains'},
      {id:'supports-person',source:sourceIds.primary,target:sourceIds.person,type:'supports'}
    ],
    tracks:[{id:sourceIds.track,primaryNodeId:sourceIds.primary,nodeIds:[sourceIds.person],status:'有风险',
      workPackages:board(shareText.independent),boardColumns:DEFAULT_BOARD_COLUMNS}]},
    knowMeCards:[{id:'note-root',title:'Private NOTE title',content:shareText.note,x:9,y:20,width:224,height:120,color:'#D7D2CB'}],
    wikiPages:[wikiPage('wiki-root',null,'Wiki root',
      `# ${shareText.wiki}\n\n[${shareText.wikiPerson}](<${ref('node',sourceIds.person)}>)\n\n[${shareText.wikiCard}][project-card]\n\n`+
      `[project-card]: <${ref('card',sourceIds.track,sourceIds.card)}> "Hidden definition title"\n\n`+
      `[Child](<${ref('page','wiki-child')}>)\n\n[Safe link](https://example.invalid/fixture)\n\n{{children}}\n\n`+
      `\`\`\`md\n[Embedded automatic label](<${ref('node',sourceIds.person)}>)\nManual examples remain\n\`\`\``),
    wikiPage('wiki-child','wiki-root','Wiki child','Child article fixture')],
    eventFolders:[{id:'event-folder',name:'Fixture Folder'}],
    events:[{id:sourceIds.event,date:'2026-01-02',time:'10:00',type:'event',title:'Root Event',folderId:'event-folder',
      body:[{type:'text',text:`**${shareText.event}** `},
        {type:'person',nodeId:sourceIds.person,label:shareText.eventPerson},{type:'text',text:' and '},
        {type:'workCard',trackId:sourceIds.inline,cardId:sourceIds.card,label:shareText.eventCard}]}],
    architectureDiagrams:[{id:'arch',title:'Architecture fixture',nodes:[
      {id:'entry',title:shareText.architecture,type:'service',x:10,y:20,eventId:sourceIds.event},
      {id:'db',title:'Fixture database',type:'database',x:250,y:20}
    ],edges:[{id:'edge',source:'entry',target:'db'}]}]
  });
  return workspace;
}

export const sharingWorkspace = () => validateWorkspace(legacySharingWorkspace());
