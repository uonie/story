import { DEFAULT_VIEWPORT, WORKSPACE_BACKUP_LIMIT, activeCustomers, validateWorkspace } from './customers.js';
import { DEFAULT_BOARD_COLUMNS, listTracks, trackHasContent } from './model.js';
import { markdownLinkHrefs } from './event-markdown.js';
import { parseWikiReference, wikiMentionIndex } from './wiki-references.js';
import { t } from './i18n.js';
import { architectureLinkHref, architectureShapeLinks } from './architecture-model.js';

export const IMPORT_MODULES = Object.freeze(['story','track','knowMe','wiki','architecture']);
const fail = (key,params) => { throw new Error(t(`import.error.${key}`,params)); };
const equal = (first,second) => JSON.stringify(first) === JSON.stringify(second);
const emptyBoard = {isProject:false,workPackages:[],boardColumns:DEFAULT_BOARD_COLUMNS};

export function validateImportWorkspace(candidate) {
  const workspace = validateWorkspace(candidate);
  if (new TextEncoder().encode(JSON.stringify(workspace,null,2)).length > WORKSPACE_BACKUP_LIMIT) fail('size');
  return workspace;
}

function trackIndex(graph) {
  const byId = new Map(), duplicates = new Set();
  for (const track of listTracks(graph,{includePaused:true})) {
    if (byId.has(track.id)) duplicates.add(track.id);
    byId.set(track.id,track);
  }
  return {byId,duplicates};
}

function importGraph(story,tracks,version,name) {
  const {byId,duplicates} = trackIndex(tracks);
  if (duplicates.size) fail('trackId',{name,id:[...duplicates][0]});
  if (story === tracks) return story;

  const storyIds = new Set(story.nodes.map(node=>node.id));
  const primaryIds = new Map([...byId.values()].map(({primary})=>[primary.id,primary]));
  const shared = [...(tracks.tracks ?? [])], sharedPrimaries = new Set(shared.map(track=>track.primaryNodeId));
  for (const {id,title} of primaryIds.values()) {
    if (!storyIds.has(id)) fail('primary',{name,title,id});
  }
  for (const track of shared) {
    const missing = track.nodeIds?.find(id=>!storyIds.has(id));
    if (missing !== undefined) fail('trackNode',{name,track:track.id,id:missing});
  }

  const nodes = story.nodes.map(({isProject,trackPaused,legacyTrackId,workPackages,boardColumns,...node})=>{
    const primary = primaryIds.get(node.id);
    if (!primary) return {...node,...emptyBoard};
    const independent = sharedPrimaries.has(node.id);
    const inline = !independent || primary.legacyTrackId !== undefined || trackHasContent(primary);
    const flags = {isProject:primary.isProject,...(primary.trackPaused && {trackPaused:true})};
    if (inline && node.status !== primary.status) {
      // The old inline record shares Story's status. An independent record can split it
      // only if that slot is free and the primary is explicitly active or paused.
      if (independent || (!primary.isProject && !primary.trackPaused)) fail('inlineStatus',{name,title:node.title,id:node.id});
      shared.push({id:primary.legacyTrackId ?? node.id,primaryNodeId:node.id,status:primary.status,
        workPackages:primary.workPackages,boardColumns:primary.boardColumns});
      return {...node,...emptyBoard,...flags};
    }
    return {...node,...flags,workPackages:primary.workPackages,boardColumns:primary.boardColumns,
      ...(primary.legacyTrackId !== undefined && {legacyTrackId:primary.legacyTrackId})};
  });
  return version === 2 || shared.length || nodes.some(node=>node.legacyTrackId !== undefined)
    ? {version:2,nodes,edges:story.edges,tracks:shared} : {version:1,nodes,edges:story.edges};
}

// ARCH links point at WIKI pages, STORY nodes, TRACKs and work cards; a link must not silently break or rebind.
function verifyModuleLinks(next,source,target,modules) {
  const {name} = next, {architecture} = modules;
  const diagramOwner = architecture ? source : target;
  if (!diagramOwner?.architectureDiagrams.length) return;
  const module = type => type === 'wiki' ? 'wiki' : type === 'node' ? 'story' : 'track';
  if (!architecture && !['wiki','story','track'].some(key=>modules[key])) return;
  const pageIds = customer => new Set((customer.wikiPages ?? []).map(page=>page.id));
  const lookups = new Map();
  const lookup = (customer,type) => {
    const key = [customer === next,module(type)].join();
    if (!lookups.has(key)) lookups.set(key,type === 'wiki' ? pageIds(customer) : wikiMentionIndex(customer.graph ?? {nodes:[],edges:[]},{includePaused:true}));
    return lookups.get(key);
  };
  for (const diagram of diagramOwner.architectureDiagrams) {
    const links = diagram.nodes ? diagram.nodes.filter(node=>node.eventId !== undefined).map(node=>[node.title,{type:'wiki',id:node.eventId}])
      : (diagram.shapes ?? []).flatMap(shape=>architectureShapeLinks(shape).map(link=>[shape.text,link]));
    for (const [label,link] of links) {
      if (!architecture && !modules[module(link.type)]) continue;
      const key = link.type === 'wiki' ? link.id : architectureLinkHref(link);
      const before = lookup(diagramOwner,link.type).has(key), after = lookup(next,link.type).has(key);
      if (before !== after) fail(before ? 'missingLink' : 'reboundLink',{
        name,owner:{key:'import.module.architecture'},dependency:{key:`import.module.${module(link.type)}`},label,
        id:link.type === 'card' ? `${link.track} / ${link.id}` : link.id
      });
    }
  }
}

function verifyWikiLinks(next,owner,storySource,trackSource) {
  if (!owner?.wikiPages?.length || (owner === storySource && owner === trackSource)) return;
  const final = wikiMentionIndex(next.graph), original = wikiMentionIndex(owner.graph);
  for (const {title,markdown} of owner.wikiPages) {
    for (const dest of markdownLinkHrefs(markdown)) {
      const ref = parseWikiReference(dest);
      if (!ref || ref.kind === 'page' || !final.has(ref.href)) continue;
      const supplier = ref.kind === 'node' ? storySource : trackSource;
      if (supplier !== owner && (supplier?.id !== owner.id || !original.has(ref.href))) {
        fail('wikiLink',{name:next.name,title,id:ref.ids.join(' / ')});
      }
    }
  }
}

export function restoreMissingWiki(current,source,{legacy=false}={}) {
  const canvas = legacy && current.customers.find(customer=>customer.id === current.activeCustomerId);
  if (canvas) {
    const restored = {...canvas,graph:source.customers[0].graph,viewInitialized:false};
    if (!equal(restored.graph,canvas.graph)) verifyWikiLinks(restored,canvas,null,null);
    return {...current,view:'customer',customers:current.customers.map(customer=>customer === canvas ? restored : customer)};
  }
  if (source.customers.length && source.customers.every(customer=>customer.wikiPages !== undefined)) return source;
  const stored = new Map(current.customers.map(customer=>[customer.id,customer]));
  const customers = source.customers.map(customer=>{
    const old = !legacy && stored.get(customer.id);
    if (old) stored.delete(customer.id);
    if (customer.wikiPages !== undefined || old?.wikiPages === undefined) return customer;
    const next = {...customer,wikiPages:old.wikiPages};
    verifyWikiLinks(next,old,customer,customer);
    return next;
  });
  if ([...stored.values()].some(customer=>customer.wikiPages?.length)) fail('wikiRestore');
  return {...source,customers};
}

function openOnAvailableCustomer(workspace,customers) {
  const active = activeCustomers({customers});
  if (active.some(customer=>customer.id === workspace.activeCustomerId)) return {...workspace,customers};
  return {...workspace,view:'home',activeCustomerId:active[0]?.id ?? null,customers};
}

export function planCustomerImport(current,backup,selections,makeId=()=>crypto.randomUUID()) {
  if (!selections.length) fail('selectCustomer');
  current = validateWorkspace(current);
  const sources = new Map(backup.customers.map(customer=>[customer.id,customer]));
  const targets = new Map(current.customers.map(customer=>[customer.id,customer]));
  const existingNames = new Set(current.customers.map(customer=>customer.name)), newNames = new Set();
  const allocatedIds = new Set([...targets.keys(),...sources.keys()]), selectedIds = new Set();
  const changes = new Map(), review = [];
  for (const {sourceId,modules,destination} of selections) {
    const source = sources.get(sourceId);
    if (!source || selectedIds.has(sourceId)) fail('selectionChanged');
    selectedIds.add(sourceId);
    if (!modules.length || modules.some(module=>!IMPORT_MODULES.includes(module))) fail('selectModule',{name:source.name,id:source.id});
    const selected = Object.fromEntries(IMPORT_MODULES.map(module=>[module,modules.includes(module)]));
    if (selected.wiki && source.wikiPages === undefined) fail('wikiAbsent',{name:source.name});
    let target, name, id;
    if (destination?.kind === 'overwrite') {
      target = targets.get(destination.id);
      if (!target || target.name !== source.name) fail('chooseDestination',{name:source.name,id:source.id});
      ({name,id} = target);
      if (changes.has(id)) fail('duplicateTarget',{name,id});
    } else if (destination?.kind === 'new') {
      name = (destination.name ?? source.name).trim();
      if (!name || name.length > 100) fail('name');
      if (existingNames.has(name)) fail('duplicateName',{name});
      if (newNames.has(name)) fail('duplicateSourceName',{name});
      newNames.add(name);
      id = makeId();
      if (allocatedIds.has(id)) fail('selectionChanged');
      allocatedIds.add(id);
    } else {
      fail('chooseDestination',{name:source.name,id:source.id});
    }

    const emptyGraph = {version:1,nodes:[],edges:[]}, targetGraph = target?.graph ?? emptyGraph;
    const graph = selected.story || selected.track
      ? importGraph(selected.story ? source.graph : targetGraph,selected.track ? source.graph : targetGraph,targetGraph.version,name)
      : targetGraph;
    const {wikiPages,...identity} = target ?? source;
    const wiki = selected.wiki ? source.wikiPages : target ? wikiPages : [];
    const candidate = {...identity,id,name,graph,
      ...(target || selected.story ? {} : {viewport:DEFAULT_VIEWPORT,viewInitialized:false}),
      knowMeCards:selected.knowMe ? source.knowMeCards : (target?.knowMeCards ?? []),
      architectureDiagrams:selected.architecture ? source.architectureDiagrams : (target?.architectureDiagrams ?? []),
      ...(wiki === undefined ? {} : {wikiPages:wiki})
    };
    verifyModuleLinks(candidate,source,target,selected);
    if (selected.wiki || selected.story || selected.track) {
      verifyWikiLinks(candidate,selected.wiki ? source : target,selected.story ? source : target,selected.track ? source : target);
    }
    const selectedModules = IMPORT_MODULES.filter(module=>selected[module]);
    changes.set(id,{before:target ?? null,after:candidate,modules:selectedModules});
    review.push({source,before:target,after:candidate,modules:selectedModules});
  }
  const customers = [...current.customers.map(customer=>changes.get(customer.id)?.after ?? customer),
    ...[...changes.values()].filter(change=>!change.before).map(change=>change.after)];
  const workspace = validateImportWorkspace(openOnAvailableCustomer(current,customers));
  for (const customer of workspace.customers) {
    const change = changes.get(customer.id);
    if (!change) continue;
    if (equal(change.before,customer)) changes.delete(customer.id);
    else change.after = structuredClone(customer);
  }
  if (!changes.size) fail('noChanges');
  return {workspace,changes,review:review.filter(item=>changes.has(item.after.id))};
}

function withStoryPositions(customer,layout) {
  const positions = new Map(layout.graph.nodes.map(({id,x,y})=>[id,{x,y}]));
  return {...customer,graph:{...customer.graph,nodes:customer.graph.nodes.map(node=>({...node,...positions.get(node.id)}))}};
}

export function undoCustomerImport(current,changes,{allowDerivedLayout=false}={}) {
  current = validateWorkspace(current);
  const byId = new Map(current.customers.map(customer=>[customer.id,customer]));
  for (const [id,{after}] of changes) {
    const saved = byId.get(id);
    if (!equal(saved,after) && !(allowDerivedLayout && saved && equal(withStoryPositions(saved,after),after))) {
      fail('undoChanged',{name:after.name,id});
    }
  }
  const customers = current.customers.flatMap(customer=>{
    const change = changes.get(customer.id);
    if (!change) return [customer];
    if (!change.before) return [];
    return [allowDerivedLayout && !change.modules.includes('story') ? withStoryPositions(change.before,customer) : change.before];
  });
  return validateImportWorkspace(openOnAvailableCustomer(current,customers));
}
