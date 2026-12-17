import { createHash } from 'node:crypto';
import { eventMarkdownURL, markdownTokens } from '../src/event-markdown.js';
import { listTracks } from '../src/model.js';
import { parseWikiReference, wikiReferenceHref, WIKI_REFERENCE_SCHEME } from '../src/wiki-references.js';
import { wikiMailto } from '../src/wiki-mailto.js';
import { migrateLegacyEvents } from '../src/wiki-migrate.js';
import { architectureLinkFields, architectureShapeLinks, isArchitectureV2, migrateArchitectureV1 } from '../src/architecture-model.js';

const unavailable = {type:'unavailable'};
const plain = text => ({type:'text',text});
const localReference = href => href.toLowerCase().startsWith(WIKI_REFERENCE_SCHEME);
const literalText = text => text
  .replace(/\[(?:\\[^\r\n]|[^[\]\\\r\n]){0,512}\]\(<?udon-wiki:[^\s<>()]+>?\)/gi,'[…]')
  .replace(/udon-wiki:[^\s<>()]+/gi,'[…]');

// Send a rendering tree, not the raw Markdown, its link definitions, or Marked's raw token text.
function wikiTokens(source,resolveReference) {
  const project = tokens => tokens.flatMap(token => {
    const {type,text} = token;
    switch (type) {
      case 'link':
        if (localReference(token.href)) {
          const resolved = resolveReference(parseWikiReference(token.href));
          return [resolved ? {type,href:resolved.href,tokens:[plain(resolved.label)]} : {type:'share-unavailable'}];
        }
        return eventMarkdownURL(token.href,'https://share.invalid') || token.href.startsWith('#') || wikiMailto(token.href)
          ? [{type,href:token.href,tokens:project(token.tokens)}] : project(token.tokens);
      case 'image':
        return [localReference(token.href) ? {type:'share-unavailable'} : plain(literalText(text))];
      case 'paragraph':
        return [{type,text:['{{toc}}','{{children}}'].includes(text.trim())?text.trim():'',tokens:project(token.tokens)}];
      case 'text':
        return [token.tokens ? {type,tokens:project(token.tokens)} : plain(literalText(text))];
      case 'heading':
        return [{type,depth:token.depth,tokens:project(token.tokens)}];
      case 'strong': case 'em': case 'del': case 'blockquote':
        return [{type,tokens:project(token.tokens)}];
      case 'list':
        return [{type,ordered:token.ordered,start:token.start,items:token.items.map(item=>({tokens:project(item.tokens)}))}];
      case 'table': {
        const cells = row => row.map(cell=>({tokens:project(cell.tokens)}));
        return [{type,header:cells(token.header),rows:token.rows.map(cells)}];
      }
      case 'checkbox':
        return [{type,checked:token.checked}];
      case 'codespan': case 'code': case 'escape':
        return [{type,text:literalText(text)}];
      case 'html':
        return [{type,text:literalText(text),block:token.block}];
      case 'br': case 'hr':
        return [{type}];
      default:
        return [];
    }
  });
  return project(markdownTokens(source));
}

export function projectSharedCustomer(customer,modules,shareId) {
  const allowed = new Set(modules), content = {};
  const {graph,architectureDiagrams,knowMeCards,wikiPages=[]} = migrateLegacyEvents(customer);
  const alias = (kind,...ids) => createHash('sha256').update(JSON.stringify([shareId,kind,...ids])).digest('base64url');
  const nodes = allowed.has('story') ? new Map(graph.nodes.map(node=>[node.id,node])) : new Map();
  const wikiRecords = allowed.has('wiki') ? new Map(wikiPages.map(page=>[page.id,page])) : new Map();
  const trackRefs = new Map(), cardRefs = new Map();

  if (allowed.has('story')) content.story = {
    nodes:graph.nodes.map(({id,title,subtitle,width,leftColor,highlighted,highlightColor,type,status,owner,detail,x,y,collapsed,order})=>
      ({id:alias('node',id),title,subtitle,width,leftColor,highlighted,highlightColor,type,status,owner,detail,x,y,collapsed,order})),
    edges:graph.edges.map(({id,source,target,type,order})=>({id:alias('edge',id),source:alias('node',source),target:alias('node',target),type,order}))
  };
  if (allowed.has('track')) {
    const tracks = listTracks(graph,{includePaused:true}), counts = new Map();
    for (const {id} of tracks) counts.set(id,(counts.get(id)??0)+1);
    content.track = tracks.filter(track=>!track.paused).map(({id,primary,board}) => {
      // Legacy inline boards are Story node objects: only copy the explicitly listed board fields.
      const trackId = alias('track',id), resolve = counts.get(id)===1;
      if (resolve) trackRefs.set(id,{id:trackId,label:primary.title});
      const cardId = id => alias('card',trackId,id);
      const workPackages = board.workPackages.map(({id:rawId,name,date,endDate,detail,parentId,progress,order,width,boardRole,columnId,tags,comments,boardCollapsed}) => {
        const projectedId = cardId(rawId);
        if (resolve && boardRole==='card') cardRefs.set(JSON.stringify([id,rawId]),{id:projectedId,label:name,trackId});
        return {id:projectedId,name,date,endDate,detail,parentId:parentId===null?null:cardId(parentId),progress,order,width,boardRole,columnId,
          tags:[...tags],boardCollapsed,comments:comments.map(({text,createdAt,updatedAt})=>({text,createdAt,updatedAt}))};
      });
      return {id:trackId,...(allowed.has('story')&&{nodeId:alias('node',primary.id)}),title:primary.title,status:board.status,workPackages,
        boardColumns:board.boardColumns.map(({id,name,order,color})=>({id,name,order,color}))};
    });
  }
  if (allowed.has('note')) content.note = knowMeCards.map(({title,content,color,x,y,width,height})=>({title,content,color,x,y,width,height}));
  if (allowed.has('wiki')) {
    function reference(ref) {
      if (!ref) return null;
      const [id] = ref.ids;
      if (ref.kind==='node' && nodes.has(id)) return {label:nodes.get(id).title,href:wikiReferenceHref('node',alias('node',id))};
      if (ref.kind==='page' && wikiRecords.has(id)) return {label:wikiRecords.get(id).title,href:wikiReferenceHref('page',alias('wiki',id))};
      if (ref.kind==='track' && trackRefs.has(id)) {
        const track = trackRefs.get(id);
        return {label:track.label,href:wikiReferenceHref('track',track.id)};
      }
      if (ref.kind==='card') {
        const card = cardRefs.get(JSON.stringify(ref.ids));
        if (card) return {label:card.label,href:wikiReferenceHref('card',card.trackId,card.id)};
      }
      return null;
    }
    content.wiki = wikiPages.map(({id,parentId,title,markdown,tag,date,time})=>({
      id:alias('wiki',id),parentId:parentId===null?null:alias('wiki',parentId),title,tokens:wikiTokens(markdown,reference),
      ...(tag && {tag}),...(date && {date}),...(time && {time})
    }));
  }
  if (allowed.has('architecture')) content.architecture = architectureDiagrams.map(diagram=>{
    // v1 diagrams are migrated on the fly; the v1 backup, rev and every unshared link target stay server-side.
    const doc = isArchitectureV2(diagram) ? diagram : migrateArchitectureV1(diagram).doc;
    const shapeId = id => alias('shape',doc.id,id);
    let masked = 0;
    const end = terminal => terminal.id === undefined ? {x:terminal.x,y:terminal.y} :
      {id:shapeId(terminal.id),...(terminal.side!==undefined&&{side:terminal.side})};
    // Each link is shared only when its target is part of this share; everything else is dropped and counted.
    const project = link => {
      if (link?.type === 'wiki' && wikiRecords.has(link.id)) return {type:'wiki',id:alias('wiki',link.id)};
      if (link?.type === 'node' && nodes.has(link.id)) return {type:'node',id:alias('node',link.id)};
      if (link?.type === 'track' && trackRefs.has(link.id)) return {type:'track',id:trackRefs.get(link.id).id};
      const card = link?.type === 'card' && cardRefs.get(JSON.stringify([link.track,link.id]));
      return card ? {type:'card',track:card.trackId,id:card.id} : null;
    };
    const shapes = doc.shapes.map(shape=>{
      const {id,kind,x,y,w,h,text,parent,style} = shape, links = [];
      for (const link of architectureShapeLinks(shape)) {
        const shared = project(link);
        if (shared) links.push(shared); else masked++;
      }
      return {id:shapeId(id),kind,x,y,w,h,...(text!==undefined&&{text}),...(parent!==undefined&&{parent:shapeId(parent)}),
        ...(style&&{style:{...style}}),...architectureLinkFields(links)};
    });
    const edges = doc.edges.map(({id,src,tgt,route,points,label,style})=>({id:alias('edge',doc.id,id),src:end(src),tgt:end(tgt),route,
      points:points.map(({x,y})=>({x,y})),...(label!==undefined&&{label}),...(style&&{style:{...style}})}));
    const {grid,snap,gridSize,defaultRoute,bg} = doc.meta;
    return {schema:2,id:alias('diagram',doc.id),title:doc.title,shapes,edges,meta:{grid,snap,gridSize,defaultRoute,bg},masked};
  });
  return {name:customer.name,...(customer.logo&&{logo:customer.logo}),content};
}
