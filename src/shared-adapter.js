import { validateData } from './model.js';
import { validateKnowMeCards } from './know-me-model.js';
import { validateArchitectureDiagrams } from './architecture-model.js';
import { DEFAULT_VIEWPORT } from './customers.js';
import { SHARE_MODULES } from './share-modules.js';
import { isWikiClock, isWikiDate, WIKI_TAGS } from './wiki-model.js';

// Turns a shared snapshot (server/share-projection.js) into an in-memory customer for the owner's renderers.
// The result is never persisted: wiki pages stay sanitised token trees and ids stay share aliases.
export function adaptSharedCustomer(snapshot,{unavailableLabel='Unavailable'}={}) {
  const content = snapshot?.content ?? {};
  const granted = SHARE_MODULES.filter(module=>snapshot?.modules?.includes(module) && content[module] !== undefined);
  const label = String(unavailableLabel).replace(/[\r\n]+/g,' ').trim().slice(0,100) || 'Unavailable';
  const nodes = (content.story?.nodes ?? []).map(node=>({...node,isProject:false,workPackages:[]}));
  const edges = (content.story?.edges ?? []).map(edge=>({...edge}));
  const byId = new Map(nodes.map(node=>[node.id,node]));
  const tracks = [], trackIds = new Set();
  (content.track ?? []).forEach((track,index)=>{
    if (trackIds.has(track.id)) return;
    let node = track.nodeId ? byId.get(track.nodeId) : undefined;
    if (!node || node.isProject) {
      node = {id:`share-track-node-${index}`,title:(String(track.title).trim() || label).slice(0,100),subtitle:'',type:'business',status:track.status,
        owner:'',detail:'',x:0,y:0,collapsed:false,workPackages:[],isProject:true};
      nodes.push(node);
    }
    node.isProject = true;
    trackIds.add(track.id);
    tracks.push({id:track.id,primaryNodeId:node.id,status:track.status,boardColumns:track.boardColumns.map(column=>({...column})),
      workPackages:track.workPackages.map(card=>({...card,tags:[...card.tags],
        comments:card.comments.map((comment,position)=>({id:`${card.id}-comment-${position}`,...comment}))}))});
  });
  const graph = validateData({version:2,nodes,edges,tracks});
  const knowMeCards = validateKnowMeCards((content.note ?? []).map((card,index)=>({id:`note-${index}`,...card})));
  // Shared ARCH docs are v2 projections without rev or v1 backup; `masked` counts links the recipient cannot see.
  const sharedDiagrams = content.architecture ?? [];
  const architectureDiagrams = validateArchitectureDiagrams(sharedDiagrams.map(({masked,...doc})=>({...doc,rev:0})))
    .map((doc,index)=>({...doc,masked:Number.isInteger(sharedDiagrams[index].masked) ? Math.max(0,sharedDiagrams[index].masked) : 0}));
  const wikiPages = (content.wiki ?? []).map(({id,parentId,title,tokens,tag,date,time})=>({id,parentId,title,tokens,
    ...(WIKI_TAGS.includes(tag) && isWikiDate(date) && {tag}),...(isWikiDate(date) && {date}),...(isWikiDate(date) && isWikiClock(time) && {time})}));
  return {id:`share:${snapshot.id}`,name:snapshot.name,...(snapshot.logo && {logo:snapshot.logo}),graph,knowMeCards,architectureDiagrams,
    wikiPages,viewport:{...DEFAULT_VIEWPORT},viewInitialized:false,granted};
}
