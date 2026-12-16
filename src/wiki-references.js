import { listTracks } from './model.js';

export const WIKI_REFERENCE_SCHEME = 'udon-wiki:';
const sizes = {page:1,node:1,track:1,card:2};

export function wikiReferenceHref(kind,...ids) {
  const encoded = encodeURIComponent(JSON.stringify(ids)).replaceAll('(','%28').replaceAll(')','%29');
  return `${WIKI_REFERENCE_SCHEME}${kind}:${encoded}`;
}

export function wikiLinkMarkdown(label,href) {
  const text = label.replace(/\s+/g,' ').replace(/[\\`*_[\]<>~|]/g,'\\$&');
  return `[${text}](<${href}>)`;
}

export function parseWikiReference(href) {
  const parts = /^udon-wiki:(page|node|track|card):(\S+)$/.exec(href);
  if (!parts) return null;
  let ids;
  try { ids = JSON.parse(decodeURIComponent(parts[2])); }
  catch (error) {
    if (error instanceof SyntaxError || error instanceof URIError) return null;
    throw error;
  }
  const kind = parts[1];
  return Array.isArray(ids) && ids.length === sizes[kind] && ids.every(id=>typeof id === 'string' && id.length > 0 && id.length <= 100)
    ? {kind,ids,href:wikiReferenceHref(kind,...ids)} : null;
}

// Cards moved by a lane transfer keep their id, so links follow them to the target track. A link that already
// pointed at the target track was dangling there and must not silently start resolving to the incoming card.
export const WIKI_UNRESOLVED_CARD = `${WIKI_REFERENCE_SCHEME}card:%5B%5D`;
export function retargetWikiCards(pages,sourceId,targetId,movedCardIds) {
  let any = false;
  const next = pages.map(page => {
    let changed = false;
    const markdown = page.markdown.replace(/udon-wiki:card:[^\s<>()\]]+/g,href => {
      const ref = parseWikiReference(href);
      if (!ref || !movedCardIds.has(ref.ids[1])) return href;
      if (ref.ids[0] === sourceId) { changed = true; return wikiReferenceHref('card',targetId,ref.ids[1]); }
      if (ref.ids[0] === targetId) { changed = true; return WIKI_UNRESOLVED_CARD; }
      return href;
    });
    if (!changed) return page;
    any = true;
    return {...page,markdown};
  });
  return any ? next : pages;
}

export function wikiMentionIndex(graph,{includePaused=false}={}) {
  const entries = new Map(), nodes = new Map(graph.nodes.map(node=>[node.id,node])), parents = new Map();
  for (const {type,target,source} of graph.edges) if (type === 'contains' && !parents.has(target)) parents.set(target,source);
  const path = (id,byId,parentId,label) => {
    const names = [], seen = new Set();
    for (let item = byId.get(id); item && !seen.has(item.id); item = byId.get(parentId(item))) {
      names.unshift(label(item)); seen.add(item.id);
    }
    return names;
  };
  const storyPath = id => path(id,nodes,node=>parents.get(node.id),node=>node.title);
  const add = (kind,ids,label,context,paused=false) => {
    const href = wikiReferenceHref(kind,...ids);
    entries.set(href,{kind,ids,href,label,context:context.join(' / '),...(paused && {paused:true})});
  };
  for (const node of graph.nodes) add('node',[node.id],node.title,storyPath(node.id).slice(0,-1));
  const tracks = listTracks(graph,{includePaused:true}), counts = new Map();
  for (const {id} of tracks) counts.set(id,(counts.get(id) ?? 0)+1);
  for (const {id,primary,board,paused} of tracks) {
    if ((paused && !includePaused) || counts.get(id) !== 1) continue;
    const location = storyPath(primary.id);
    add('track',[id],primary.title,location.slice(0,-1),paused);
    const packages = new Map(board.workPackages.map(item=>[item.id,item]));
    for (const {id:cardId,name,boardRole,parentId} of board.workPackages) if (boardRole === 'card') {
      add('card',[id,cardId],name,[...location,...path(parentId,packages,item=>item.parentId,item=>item.name)],paused);
    }
  }
  return entries;
}
