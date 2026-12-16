import { t } from './i18n.js';
import { WIKI_PAGE_LIMIT, WIKI_TAGS, WIKI_TEXT_LIMIT, WIKI_TITLE_LIMIT, isWikiClock, isWikiDate, isWikiId } from './wiki-model.js';
import { wikiLinkMarkdown, wikiReferenceHref } from './wiki-references.js';

// Converts the removed EVENT module (customer.events / customer.eventFolders) into tagged top-level Wiki pages.
// The result depends only on the input, so repeated loads, share projections and guard comparisons stay identical.
const EVENT_FIELDS = ['id','date','time','type','title','body','folderId','wikiParentId','wikiOrder'];
const fail = (key,params) => { throw new Error(t(`wiki.error.${key}`,params)); };
const fields = (record,...names) => record && typeof record === 'object' && !Array.isArray(record) &&
  Object.keys(record).every(key => names.includes(key));
const isLegacyId = value => typeof value === 'string' && value.trim().length > 0;
const isLabel = value => isLegacyId(value) && !/[\r\n]/.test(value);
const LINK = /\]\(<udon-wiki:/g;
const countLinks = text => text.match(LINK)?.length ?? 0;

export const hasLegacyEvents = customer => !!customer && typeof customer === 'object' &&
  (Object.hasOwn(customer,'events') || Object.hasOwn(customer,'eventFolders'));

function legacyPart(part) {
  if (part?.type === 'text' && fields(part,'type','text') && typeof part.text === 'string') return {type:'text',text:part.text.replace(/\r\n?/g,'\n')};
  if (part?.type === 'workCard' && fields(part,'type','trackId','cardId','label','unavailable') && isLegacyId(part.trackId) &&
    isLegacyId(part.cardId) && isLabel(part.label) && (part.unavailable === undefined || part.unavailable === true)) return part;
  if (part?.type === 'person' && fields(part,'type','nodeId','label') && isLegacyId(part.nodeId) && isLabel(part.label)) return part;
  if (part?.type === 'page' && fields(part,'type','eventId','label') && isLegacyId(part.eventId) && isLabel(part.label)) return part;
  return fail('legacyEvent');
}

function legacyEvents({events=[],eventFolders=[]}) {
  if (!Array.isArray(events) || !Array.isArray(eventFolders)) fail('legacyEvent');
  const ids = new Set();
  return Array.from(events,event => {
    if (!fields(event,...EVENT_FIELDS) || !isLegacyId(event.id) || ids.has(event.id) || typeof event.title !== 'string' ||
      /[\r\n]/.test(event.title) || !WIKI_TAGS.includes(event.type) || !isWikiDate(event.date) ||
      (event.time !== '' && !isWikiClock(event.time)) || !Array.isArray(event.body)) fail('legacyEvent');
    ids.add(event.id);
    return {...event,body:Array.from(event.body,legacyPart)};
  });
}

function shortTitle(title) {
  if (title.length <= WIKI_TITLE_LIMIT) return title;
  let head = title.slice(0,WIKI_TITLE_LIMIT-1);
  if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0,-1);
  return `${head.trimEnd()}…`;
}

function freshIds(used) {
  return prefix => {
    for (let n = 1;; n++) {
      const id = `${prefix}-${n}`;
      if (!used.has(id)) { used.add(id); return id; }
    }
  };
}

// Returns the converted customer plus a report for scripts/migrate-legacy-events.js.
export function planLegacyEvents(customer) {
  const events = legacyEvents(customer);
  const existing = customer.wikiPages === undefined ? [] : customer.wikiPages;
  if (!Array.isArray(existing)) fail('pages',{max:WIKI_PAGE_LIMIT});
  if (existing.length+events.length > WIKI_PAGE_LIMIT) fail('legacyPages',{max:WIKI_PAGE_LIMIT});
  const wikiIds = new Set(existing.map(page => page?.id).filter(id => typeof id === 'string'));
  const diagrams = Array.isArray(customer.architectureDiagrams) ? customer.architectureDiagrams : [];
  const nodes = diagrams.flatMap(diagram => Array.isArray(diagram?.nodes) ? diagram.nodes : []);
  const used = new Set([...wikiIds,...events.map(event => event.id)]);
  for (const event of events) for (const part of event.body) if (part.type === 'page') used.add(part.eventId);
  for (const node of nodes) if (typeof node?.eventId === 'string') used.add(node.eventId);
  const fresh = freshIds(used), ids = new Map(), remapped = [], unresolved = new Map();
  for (const {id} of events) {
    const next = isWikiId(id) && !wikiIds.has(id) ? id : fresh('event');
    ids.set(id,next);
    if (next !== id) remapped.push({from:id,to:next});
  }
  // A missing EVENT target must never start resolving to an unrelated Wiki page, so collisions get an unresolvable ID.
  const target = (id,linkable) => {
    if (ids.has(id)) return ids.get(id);
    if (!wikiIds.has(id) && (!linkable || isWikiId(id))) return id;
    if (!unresolved.has(id)) unresolved.set(id,fresh('missing-event'));
    return unresolved.get(id);
  };
  let expectedLinks = 0, actualLinks = 0;
  const pages = events.map(event => {
    const title = event.title.trim() || event.date, page = shortTitle(title);
    let markdown = page === title ? '' : `${title}\n\n`, expected = countLinks(markdown);
    for (const part of event.body) {
      if (part.type === 'text') { markdown += part.text; expected += countLinks(part.text); continue; }
      expected++;
      const href = part.type === 'person' ? wikiReferenceHref('node',part.nodeId) :
        part.type === 'page' ? wikiReferenceHref('page',target(part.eventId,true)) :
          wikiReferenceHref('card',part.trackId,part.cardId);
      markdown += wikiLinkMarkdown(part.label,href);
    }
    if (markdown.length > WIKI_TEXT_LIMIT) fail('legacyBody',{title:page,max:WIKI_TEXT_LIMIT});
    const actual = countLinks(markdown);
    if (actual !== expected) fail('legacyEvent');
    expectedLinks += expected; actualLinks += actual;
    const stamp = `${event.date}T00:00:00.000Z`;
    return {id:ids.get(event.id),parentId:null,title:page,markdown,createdAt:stamp,updatedAt:stamp,
      tag:event.type,date:event.date,...(event.time ? {time:event.time} : {})};
  });
  const architecture = {linked:0,resolved:0,dangling:0,detached:0};
  const architectureDiagrams = Array.isArray(customer.architectureDiagrams) ? customer.architectureDiagrams.map(diagram => {
    if (!Array.isArray(diagram?.nodes) || !diagram.nodes.some(node => typeof node?.eventId === 'string')) return diagram;
    return {...diagram,nodes:diagram.nodes.map(node => {
      if (typeof node?.eventId !== 'string') return node;
      const eventId = target(node.eventId,false);
      architecture.linked++;
      if (ids.has(node.eventId)) architecture.resolved++;
      else if (eventId === node.eventId) architecture.dangling++;
      else architecture.detached++;
      return eventId === node.eventId ? node : {...node,eventId};
    })};
  }) : customer.architectureDiagrams;
  const {events:_events,eventFolders:_folders,...rest} = customer;
  const result = {...rest,...(customer.architectureDiagrams === undefined ? {} : {architectureDiagrams})};
  if (customer.wikiPages !== undefined || pages.length) result.wikiPages = [...existing,...pages];
  return {customer:result,report:{events:events.length,folders:customer.eventFolders?.length ?? 0,pages:pages.length,
    remapped,unresolved:[...unresolved].map(([from,to]) => ({from,to})),links:{expected:expectedLinks,actual:actualLinks},architecture}};
}

export function migrateLegacyEvents(customer) {
  return hasLegacyEvents(customer) ? planLegacyEvents(customer).customer : customer;
}
