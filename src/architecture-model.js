// ARCH data model. v2 documents are stored in customer.architectureDiagrams; v1 diagrams are still
// accepted so older workspaces load, and are migrated lazily the first time ARCH opens.
import { t } from './i18n.js';
import { SHAPES } from './architecture-shapes.js';
import { wikiReferenceHref } from './wiki-references.js';

export const ARCHITECTURE_SHAPES = Object.freeze(['service','database']);
export const ARCHITECTURE_TITLE_LIMIT = 100;
export const ARCHITECTURE_COORDINATE_LIMIT = 1000000;
export const ARCH_LIMITS = Object.freeze({shapes:2000,edges:4000,text:500,label:200,points:50,size:100000,bytes:5*1024*1024});
export const ARCH_ROUTES = Object.freeze(['orthogonal','straight','bezier']);
export const ARCH_ARROWS = Object.freeze(['none','end','both']);
export const ARCH_LINK_TYPES = Object.freeze(['wiki','node','track','card']);
export const ARCH_SIDES = Object.freeze(['t','r','b','l']);
export const ARCH_LINK_LIMIT = 20;

const STYLE_KEYS = Object.freeze({fill:'color',stroke:'color',fc:'color',sw:[0,20],fs:[6,96],fw:[100,900],dash:'dash',bold:'flag'});
const EDGE_STYLE_KEYS = Object.freeze({stroke:'color',sw:[0,20],dash:'dash',arrow:'arrow'});
const META_KEYS = Object.freeze(['grid','snap','gridSize','defaultRoute','bg']);

const isId = value => typeof value === 'string' && !!value.trim() && value.length <= 100;
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const fields = (value,...keys) => record(value) && Object.keys(value).every(key => keys.includes(key));
const coordinate = value => Number.isInteger(value) && Math.abs(value) <= ARCHITECTURE_COORDINATE_LIMIT;
const finite = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= ARCHITECTURE_COORDINATE_LIMIT;
const fail = part => { throw new Error(t(`architecture.error.${part}`)); };
const textBytes = value => new TextEncoder().encode(value).length;

export const isArchitectureV2 = diagram => record(diagram) && diagram.schema === 2;
export const uid = prefix => `${prefix}${crypto.randomUUID().replaceAll('-','').slice(0,12)}`;

export function architectureTitle(value) {
  const title = typeof value === 'string' ? value.trim() : '';
  if (!title || title.length > ARCHITECTURE_TITLE_LIMIT || /[\r\n]/.test(title)) throw new Error(t('architecture.error.title'));
  return title;
}

export function newArchitectureDoc(title,id = uid('d')) {
  return {schema:2,id,title:architectureTitle(title),rev:0,shapes:[],edges:[],
    meta:{grid:true,snap:true,gridSize:10,defaultRoute:'orthogonal',bg:'#ffffff'}};
}

export function makeShape(kind,x,y,extra = {}) {
  const def = SHAPES[kind] || SHAPES.rect;
  return {id:uid('s'),kind:SHAPES[kind] ? kind : 'rect',x:Math.round(x),y:Math.round(y),w:def.w,h:def.h,...extra};
}

function validateStyle(style,keys) {
  if (style === undefined) return undefined;
  if (!record(style)) fail('style');
  const out = {};
  for (const [key,value] of Object.entries(style)) {
    const rule = keys[key];
    if (!rule) fail('style');
    if (rule === 'color' ? !(typeof value === 'string' && (value === 'none' || /^#[0-9a-f]{3,8}$/i.test(value))) :
      rule === 'dash' ? !(typeof value === 'string' && /^[0-9. ]{0,20}$/.test(value)) :
      rule === 'arrow' ? !ARCH_ARROWS.includes(value) :
      rule === 'flag' ? !(value === 0 || value === 1 || typeof value === 'boolean') :
      !(typeof value === 'number' && value >= rule[0] && value <= rule[1])) fail('style');
    out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

function validateText(value,limit) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > limit) fail('text');
  return value;
}

function validateLink(link) {
  if (!record(link) || !ARCH_LINK_TYPES.includes(link.type) || !isId(link.id)) fail('link');
  if (link.type === 'card') {
    if (!fields(link,'type','id','track') || !isId(link.track)) fail('link');
    return {type:'card',id:link.id,track:link.track};
  }
  if (!fields(link,'type','id')) fail('link');
  return {type:link.type,id:link.id};
}

export const architectureLinkKey = link => JSON.stringify(link.type === 'card' ? [link.type,link.track,link.id] : [link.type,link.id]);

// A shape keeps up to ARCH_LINK_LIMIT links. Read them through architectureShapeLinks: the legacy single `link` field and `links`
// are merged here, so callers never look at either field directly.
export function architectureShapeLinks(shape) {
  return [...(shape?.link ? [shape.link] : []),...(Array.isArray(shape?.links) ? shape.links : [])];
}

function validateLinks(shape) {
  if (shape.links !== undefined && !Array.isArray(shape.links)) fail('link');
  const seen = new Set(), out = [];
  for (const link of architectureShapeLinks(shape).map(validateLink)) {
    const key = architectureLinkKey(link);
    if (!seen.has(key)) { seen.add(key); out.push(link); }
  }
  if (out.length > ARCH_LINK_LIMIT) fail('link');
  return out;
}

// Storage form: a lone WIKI link keeps the legacy `link` field so older readers still accept it; only several links or
// STORY / TRACK / work-card links use `links`. A shape never stores both.
export function architectureLinkFields(links) {
  if (!links?.length) return {};
  return links.length === 1 && links[0].type === 'wiki' ? {link:{type:'wiki',id:links[0].id}} : {links:links.map(link => ({...link}))};
}

function validateTerminal(end,shapeIds) {
  if (fields(end,'id','side') && shapeIds.has(end.id) && (end.side === undefined || ARCH_SIDES.includes(end.side)))
    return {id:end.id,...(end.side !== undefined && {side:end.side})};
  if (fields(end,'x','y') && finite(end.x) && finite(end.y)) return {x:end.x,y:end.y};
  return fail('edges');
}

function validateMeta(meta) {
  if (meta === undefined) return newArchitectureDoc('x').meta;
  if (!fields(meta,...META_KEYS)) fail('diagrams');
  const out = {grid:meta.grid !== false,snap:meta.snap !== false,gridSize:10,defaultRoute:'orthogonal',bg:'#ffffff'};
  if (meta.gridSize !== undefined) {
    if (!Number.isInteger(meta.gridSize) || meta.gridSize < 2 || meta.gridSize > 100) fail('diagrams');
    out.gridSize = meta.gridSize;
  }
  if (meta.defaultRoute !== undefined) {
    if (!ARCH_ROUTES.includes(meta.defaultRoute)) fail('diagrams');
    out.defaultRoute = meta.defaultRoute;
  }
  if (meta.bg !== undefined) {
    if (typeof meta.bg !== 'string' || !/^#[0-9a-f]{3,8}$/i.test(meta.bg)) fail('diagrams');
    out.bg = meta.bg;
  }
  return out;
}

function validateV1(diagram) {
  if (!fields(diagram,'id','title','nodes','edges') || !isId(diagram.id) ||
    !Array.isArray(diagram.nodes) || !Array.isArray(diagram.edges)) fail('diagrams');
  const nodeIds = new Set(), edgeIds = new Set(), pairs = new Set();
  const nodes = Array.from(diagram.nodes,node => {
    if (!fields(node,'id','type','title','x','y','eventId') || !isId(node.id) || nodeIds.has(node.id) ||
      !ARCHITECTURE_SHAPES.includes(node.type) || !coordinate(node.x) || !coordinate(node.y) ||
      (node.eventId !== undefined && !isId(node.eventId))) fail('nodes');
    const {id,type,x,y,eventId} = node;
    nodeIds.add(id);
    // A linked record may have been deleted; the ID stays so the user can see and unlink it.
    return {id,type,title:architectureTitle(node.title),x,y,...(eventId === undefined ? {} : {eventId})};
  });
  const edges = Array.from(diagram.edges,edge => {
    if (!fields(edge,'id','source','target') || !isId(edge.id) || edgeIds.has(edge.id) ||
      edge.source === edge.target || !nodeIds.has(edge.source) || !nodeIds.has(edge.target)) fail('edges');
    const {id,source,target} = edge, pair = JSON.stringify([source,target].sort());
    if (pairs.has(pair)) fail('edges');
    pairs.add(pair);
    edgeIds.add(id);
    return {id,source,target};
  });
  return {id:diagram.id,title:architectureTitle(diagram.title),nodes,edges};
}

export function validateArchitectureDoc(doc) {
  if (!fields(doc,'schema','id','title','rev','shapes','edges','meta','v1') || doc.schema !== 2 || !isId(doc.id) ||
    !Number.isInteger(doc.rev) || doc.rev < 0 || !Array.isArray(doc.shapes) || !Array.isArray(doc.edges)) fail('diagrams');
  if (doc.shapes.length > ARCH_LIMITS.shapes || doc.edges.length > ARCH_LIMITS.edges) fail('limit');
  const shapeIds = new Set();
  for (const shape of doc.shapes) {
    if (!record(shape) || !isId(shape.id) || shapeIds.has(shape.id)) fail('nodes');
    shapeIds.add(shape.id);
  }
  const shapes = doc.shapes.map(shape => {
    if (!fields(shape,'id','kind','x','y','w','h','text','parent','style','link','links') || !SHAPES[shape.kind] ||
      !finite(shape.x) || !finite(shape.y) || !finite(shape.w) || !finite(shape.h) || shape.w < 1 || shape.h < 1 ||
      shape.w > ARCH_LIMITS.size || shape.h > ARCH_LIMITS.size ||
      (shape.parent !== undefined && (shape.parent === shape.id || !shapeIds.has(shape.parent)))) fail('nodes');
    const text = validateText(shape.text,ARCH_LIMITS.text), style = validateStyle(shape.style,STYLE_KEYS), links = validateLinks(shape);
    return {id:shape.id,kind:shape.kind,x:shape.x,y:shape.y,w:shape.w,h:shape.h,...(text !== undefined && {text}),
      ...(shape.parent !== undefined && {parent:shape.parent}),...(style && {style}),...architectureLinkFields(links)};
  });
  const byId = new Map(shapes.map(shape => [shape.id,shape]));
  for (const shape of shapes) {
    const seen = new Set([shape.id]);
    for (let parent = shape.parent; parent; parent = byId.get(parent).parent) {
      if (seen.has(parent)) fail('nodes');
      seen.add(parent);
    }
  }
  const edgeIds = new Set();
  const edges = doc.edges.map(edge => {
    if (!fields(edge,'id','src','tgt','route','points','label','style') || !isId(edge.id) || edgeIds.has(edge.id) || shapeIds.has(edge.id) ||
      (edge.route !== undefined && !ARCH_ROUTES.includes(edge.route)) ||
      (edge.points !== undefined && (!Array.isArray(edge.points) || edge.points.length > ARCH_LIMITS.points))) fail('edges');
    edgeIds.add(edge.id);
    const src = validateTerminal(edge.src,shapeIds), tgt = validateTerminal(edge.tgt,shapeIds);
    if (src.id && src.id === tgt.id) fail('edges');
    const points = (edge.points ?? []).map(point => fields(point,'x','y') && finite(point.x) && finite(point.y) ? {x:point.x,y:point.y} : fail('edges'));
    const label = validateText(edge.label,ARCH_LIMITS.label), style = validateStyle(edge.style,EDGE_STYLE_KEYS);
    return {id:edge.id,src,tgt,route:edge.route ?? 'orthogonal',points,...(label !== undefined && {label}),...(style && {style})};
  });
  const out = {schema:2,id:doc.id,title:architectureTitle(doc.title),rev:doc.rev,shapes,edges,meta:validateMeta(doc.meta),
    ...(doc.v1 !== undefined && {v1:validateV1(doc.v1)})};
  if (textBytes(JSON.stringify(out)) > ARCH_LIMITS.bytes) fail('limit');
  return out;
}

export function validateArchitectureDiagrams(input = []) {
  if (!Array.isArray(input) || input.length > 200) fail('diagrams');
  const ids = new Set();
  return Array.from(input,diagram => {
    const valid = isArchitectureV2(diagram) ? validateArchitectureDoc(diagram) : validateV1(diagram);
    if (ids.has(valid.id)) fail('diagrams');
    ids.add(valid.id);
    return valid;
  });
}

// v1 → v2. The original v1 diagram is kept in doc.v1 as the rollback backup; eventId values become
// WIKI links because EVENT records become WIKI pages with the same IDs.
export function migrateArchitectureV1(diagram,{wikiPages = []} = {}) {
  const pages = new Set(wikiPages.map(page => page.id));
  const doc = {...newArchitectureDoc(diagram.title,diagram.id),v1:structuredClone(diagram)};
  const report = {id:diagram.id,title:diagram.title,shapes:0,edges:0,links:0,brokenLinks:[],droppedEdges:[]};
  const ids = new Set();
  for (const node of diagram.nodes) {
    const shape = {id:node.id,kind:node.type === 'database' ? 'cloud.db1' : 'cloud.app1',x:node.x,y:node.y,w:196,h:100,text:node.title};
    if (node.eventId) {
      shape.link = {type:'wiki',id:node.eventId};
      report.links++;
      if (!pages.has(node.eventId)) report.brokenLinks.push({shape:node.title,id:node.eventId});
    }
    doc.shapes.push(shape);
    ids.add(node.id);
  }
  for (const edge of diagram.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target) || edge.source === edge.target) {
      report.droppedEdges.push(edge.id);
      continue;
    }
    doc.edges.push({id:edge.id,src:{id:edge.source},tgt:{id:edge.target},route:'straight',points:[]});
  }
  report.shapes = doc.shapes.length;
  report.edges = doc.edges.length;
  return {doc,report};
}

const wikiLinkOf = shape => architectureShapeLinks(shape).find(link => link.type === 'wiki');

// Rollback helper: returns v1 diagrams (backup when present, best-effort conversion otherwise).
export function downgradeArchitectureDoc(doc) {
  if (!isArchitectureV2(doc)) return doc;
  if (doc.v1) return structuredClone(doc.v1);
  const clamp = value => Math.max(-ARCHITECTURE_COORDINATE_LIMIT,Math.min(ARCHITECTURE_COORDINATE_LIMIT,Math.round(value)));
  const titleOf = shape => (shape.text || shape.kind).replace(/[\r\n]+/g,' ').trim().slice(0,ARCHITECTURE_TITLE_LIMIT) || shape.kind;
  const nodes = doc.shapes.filter(shape => !SHAPES[shape.kind]?.ct && shape.kind !== 'text').map(shape => ({id:shape.id,
    type:/db|cylinder|storage|cache/.test(shape.kind) ? 'database' : 'service',title:titleOf(shape),x:clamp(shape.x),y:clamp(shape.y),
    ...(wikiLinkOf(shape) && {eventId:wikiLinkOf(shape).id})}));
  const ids = new Set(nodes.map(node => node.id)), pairs = new Set();
  const edges = doc.edges.filter(edge => {
    const pair = JSON.stringify([edge.src.id,edge.tgt.id].sort());
    if (!ids.has(edge.src.id) || !ids.has(edge.tgt.id) || edge.src.id === edge.tgt.id || pairs.has(pair)) return false;
    pairs.add(pair);
    return true;
  }).map(edge => ({id:edge.id,source:edge.src.id,target:edge.tgt.id}));
  return {id:doc.id,title:doc.title,nodes,edges};
}

// STORY / TRACK / work-card links point at the same targets as WIKI @mentions.
export function architectureLinkHref(link) {
  return link?.type === 'card' ? wikiReferenceHref('card',link.track,link.id) : wikiReferenceHref(link?.type === 'wiki' ? 'page' : link?.type,link?.id);
}

// The only place ARCH links are resolved. Missing targets are reported as broken, never thrown.
// `mentions` is the wikiMentionIndex Map (href -> {label,...}) for STORY nodes, TRACKs and work cards.
export function resolveArchitectureLink(link,{wikiPages = [],mentions} = {}) {
  if (!record(link) || !ARCH_LINK_TYPES.includes(link.type) || typeof link.id !== 'string') return {ok:false,link};
  if (link.type === 'wiki') {
    const page = wikiPages.find(item => item.id === link.id);
    return page ? {ok:true,link,page,title:page.title} : {ok:false,link};
  }
  const target = mentions?.get?.(architectureLinkHref(link));
  return target ? {ok:true,link,target,title:target.label} : {ok:false,link};
}

export function architectureCellCount(doc) {
  return isArchitectureV2(doc) ? doc.shapes.length + doc.edges.length : doc.nodes.length + doc.edges.length;
}

export function architectureDocBytes(doc) {
  return textBytes(JSON.stringify(doc));
}

// Imported JSON may be a single v2 document, a list, a v1 diagram, or a v1 {diagrams:[...]} export.
export function parseArchitectureImport(text,{wikiPages = []} = {}) {
  if (typeof text !== 'string' || textBytes(text) > ARCH_LIMITS.bytes) fail('limit');
  let raw;
  try { raw = JSON.parse(text); } catch { fail('import'); }
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.diagrams) ? raw.diagrams : Array.isArray(raw?.architectureDiagrams) ? raw.architectureDiagrams : [raw];
  if (!list.length || list.length > 50) fail('import');
  const reports = [];
  const docs = list.map(item => {
    if (isArchitectureV2(item)) return validateArchitectureDoc(item);
    const {doc,report} = migrateArchitectureV1(validateV1(item),{wikiPages});
    reports.push(report);
    return validateArchitectureDoc(doc);
  });
  return {docs,reports};
}

export function generateArchitectureDoc(count,title = `Perf ${count}`) {
  const n = Math.max(10,Math.min(ARCH_LIMITS.shapes,count | 0)), doc = newArchitectureDoc(title), tiles = [];
  const kinds = ['cloud.vm','cloud.app','cloud.db','cloud.cache','cloud.queue','cloud.fn','cloud.lb','cloud.storage'];
  const per = 100, cols = 10, gap = 120;
  for (let k = 0, block = 0; k < n; block++) {
    const bx = (block % 5) * (cols * gap + 80), by = Math.floor(block / 5) * (cols * gap + 120);
    const container = makeShape('ct.subnet',bx,by,{w:cols * gap + 20,h:cols * gap + 40,text:`subnet-${block}`});
    doc.shapes.push(container);
    k++;
    for (let i = 0; i < per - 1 && k < n; i++, k++) {
      const shape = makeShape(kinds[i % kinds.length],bx + 30 + (i % cols) * gap,by + 40 + Math.floor(i / cols) * gap,{text:`node-${k}`,parent:container.id});
      doc.shapes.push(shape);
      tiles.push(shape);
    }
  }
  for (let i = 1; i < tiles.length; i++) {
    const a = tiles[i - 1], b = tiles[i];
    if (a.parent === b.parent) doc.edges.push({id:uid('e'),src:{id:a.id},tgt:{id:b.id},route:i % 3 ? 'orthogonal' : 'straight',points:[]});
  }
  return doc;
}
