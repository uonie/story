import { t } from './i18n.js';

export const WIKI_TITLE_LIMIT = 200;
export const WIKI_TEXT_LIMIT = 200_000;
export const WIKI_TAGS = Object.freeze(['meeting','event','incident']);
export const WIKI_PAGE_LIMIT = 500;
const PAGE_LIMIT = WIKI_PAGE_LIMIT, DEPTH_LIMIT = 16;
const fail = (key,params) => { throw new Error(t(`wiki.error.${key}`,params)); };
const isText = value => typeof value === 'string' && value.isWellFormed() && !value.includes('\0');
export const isWikiId = value => isText(value) && value.length > 0 && value.length <= 100 && value.trim() === value;
const isTime = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export const isWikiDate = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value;
export const localWikiDate = (now=new Date()) =>
  `${String(now.getFullYear()).padStart(4,'0')}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
export const isWikiClock = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

// Missing and null are equivalent; null fields are omitted so untagged records keep their original shape.
function pageMeta({tag=null,date=null,time=null}) {
  if (tag !== null && !WIKI_TAGS.includes(tag)) fail('tag');
  if (date !== null && !isWikiDate(date)) fail('date');
  if (time !== null && (!isWikiClock(time) || date === null)) fail('date');
  if (tag !== null && date === null) fail('date');
  return {...(tag !== null && {tag}),...(date !== null && {date}),...(time !== null && {time})};
}

function pageContent(title,markdown) {
  if (!isText(title) || title.length > WIKI_TITLE_LIMIT || !title.trim() || /[\r\n]/.test(title)) fail('title',{max:WIKI_TITLE_LIMIT});
  if (!isText(markdown) || markdown.length > WIKI_TEXT_LIMIT) fail('body',{max:WIKI_TEXT_LIMIT});
  return {title:title.trim(),markdown:markdown.replace(/\r\n?/g,'\n')};
}

export function indexWiki(pages) {
  const byId = new Map(), groups = new Map();
  for (const page of pages) {
    byId.set(page.id,page);
    if (!groups.has(page.parentId)) groups.set(page.parentId,[]);
    groups.get(page.parentId).push(page);
  }
  const children = (id=null) => groups.get(id) ?? [];
  function ancestors(id) {
    const path = [];
    for (let cursor = byId.get(byId.get(id)?.parentId); cursor; cursor = byId.get(cursor.parentId)) path.unshift(cursor);
    return path;
  }
  return {byId,children,ancestors};
}

function assertTree(pages) {
  const {byId} = indexWiki(pages);
  for (const page of pages) {
    if (page.tag && page.parentId !== null) fail('tagParent');
    if (page.parentId !== null && byId.get(page.parentId)?.tag) fail('tagChildren');
    const seen = new Set([page.id]);
    for (let parentId = page.parentId; parentId !== null;) {
      if (seen.has(parentId)) fail('cycle');
      const parent = byId.get(parentId);
      if (!parent) fail('parent');
      seen.add(parentId);
      if (seen.size > DEPTH_LIMIT) fail('depth',{max:DEPTH_LIMIT});
      parentId = parent.parentId;
    }
  }
}

export function validateWikiPages(raw) {
  if (!Array.isArray(raw) || raw.length > PAGE_LIMIT) fail('pages',{max:PAGE_LIMIT});
  const ids = new Set(), fields = ['id','parentId','title','markdown','createdAt','updatedAt','tag','date','time'];
  const pages = Array.from(raw,page => {
    if (!page || typeof page !== 'object' || Array.isArray(page) || Object.keys(page).some(key=>!fields.includes(key))) fail('record');
    const {id,parentId,title,markdown,createdAt,updatedAt} = page;
    if (!isWikiId(id) || ids.has(id) || (parentId !== null && !isWikiId(parentId))) fail('record');
    if (!isTime(createdAt) || !isTime(updatedAt) || updatedAt < createdAt) fail('time');
    ids.add(id);
    return {id,parentId,...pageContent(title,markdown),createdAt,updatedAt,...pageMeta(page)};
  });
  assertTree(pages);
  return pages;
}

export function writeWikiPage(pages,{id,parentId=null,afterId,title,markdown,tag=null,date=null,time:clock=null},now=new Date()) {
  const content = pageContent(title,markdown), page = pages.find(item=>item.id === id);
  if (page && page.title === content.title && page.markdown === content.markdown) return pages;
  const time = now.toISOString();
  if (page) return pages.map(item=>item === page ? {...page,...content,updatedAt:time < page.updatedAt ? page.updatedAt : time} : item);
  const meta = pageMeta({tag,date,time:clock});
  if (tag !== null) { parentId = null; afterId = undefined; }
  const after = afterId === undefined ? -1 : pages.findIndex(item=>item.id === afterId && item.parentId === parentId);
  if (afterId !== undefined && after < 0) fail('parent');
  const next = [...pages];
  next.splice(after < 0 ? pages.length : after+1,0,{id,parentId,...content,createdAt:time,updatedAt:time,...meta});
  return validateWikiPages(next);
}

// Tagging moves a page to the top level; clearing a tag keeps its date and time (hidden until it is tagged again).
export function setWikiTag(pages,id,{tag=null,date,time}={},now=new Date()) {
  const {byId,children} = indexWiki(pages), page = byId.get(id);
  if (!page) fail('missing');
  if (tag !== null && children(id).length) fail('tagChildren');
  const nextDate = date === undefined ? page.date ?? null : date, nextTime = time === undefined ? page.time ?? null : time;
  const meta = pageMeta({tag,date:nextDate,time:nextTime});
  if ((page.tag ?? null) === tag && (page.date ?? null) === nextDate && (page.time ?? null) === nextTime &&
      (tag === null || page.parentId === null)) return pages;
  const stamp = now.toISOString();
  const {tag:_t,date:_d,time:_c,...rest} = page;
  const updated = {...rest,parentId:tag === null ? page.parentId : null,updatedAt:stamp < page.updatedAt ? page.updatedAt : stamp,...meta};
  const next = pages.filter(item=>item !== page);
  next.push(updated);
  assertTree(next);
  return next;
}

export function taggedWiki(pages) {
  const order = (a,b) => (b.date ?? '').localeCompare(a.date ?? '') || (b.time ?? '').localeCompare(a.time ?? '');
  const tagged = pages.filter(page=>page.tag && page.date).sort(order), byDate = new Map();
  const groups = WIKI_TAGS.map(tag=>{
    const items = tagged.filter(page=>page.tag === tag), years = new Map();
    for (const page of items) {
      const year = page.date.slice(0,4);
      if (!years.has(year)) years.set(year,[]);
      years.get(year).push(page);
    }
    return {tag,count:items.length,years:[...years].map(([year,pages])=>({year,pages}))};
  });
  for (const page of tagged) {
    if (!byDate.has(page.date)) byDate.set(page.date,[]);
    byDate.get(page.date).push(page);
  }
  return {groups,byDate,siblings:tag=>tagged.filter(page=>page.tag === tag)};
}

const DAY_MS = 864e5;
const dateValue = date => isWikiDate(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
export function shiftWikiDate(date,days) {
  const value = dateValue(date)+days*DAY_MS;
  if (!Number.isFinite(value)) return null;
  const next = new Date(value).toISOString().slice(0,10);
  return isWikiDate(next) && next >= '0001-01-01' ? next : null;
}
// 42 consecutive days starting on a Sunday, with the week of `center` in the fourth row.
export function wikiWeekGrid(center) {
  const value = dateValue(center);
  if (!Number.isFinite(value)) return [];
  const start = -new Date(value).getUTCDay()-21;
  return Array.from({length:42},(_,index)=>shiftWikiDate(center,start+index));
}
// Week offset that keeps `target` inside the 6-row window around `center` (negative = scroll up).
export function wikiWeeksToReveal(center,target) {
  const centerValue = dateValue(center), targetValue = dateValue(target);
  if (!Number.isFinite(centerValue) || !Number.isFinite(targetValue)) return 0;
  const weekStart = centerValue-new Date(centerValue).getUTCDay()*DAY_MS;
  const row = 3+Math.floor((targetValue-weekStart)/DAY_MS/7);
  return row < 0 ? row : Math.max(0,row-5);
}
export const wikiDayTags = pages => WIKI_TAGS.filter(tag=>(pages ?? []).some(page=>page.tag === tag));
export const wikiDayPages = pages => [...(pages ?? [])]
  .sort((a,b)=>(a.time ?? '').localeCompare(b.time ?? '') || WIKI_TAGS.indexOf(a.tag)-WIKI_TAGS.indexOf(b.tag));

export function moveWikiPage(pages,id,{targetId=null,position='inside'}) {
  const {byId,children} = indexWiki(pages), page = byId.get(id), target = byId.get(targetId);
  if (!page || (targetId !== null && !target) || !['before','after','inside'].includes(position) ||
      (position !== 'inside' && !target)) fail('parent');
  if (id === targetId) fail('cycle');
  if (position === 'inside' && target?.tag) fail('tagChildren');
  const parentId = position === 'inside' ? targetId : target.parentId;
  const siblings = children(parentId), order = siblings.filter(item=>item !== page);
  const index = position === 'inside' ? order.length : order.indexOf(target)+Number(position === 'after');
  order.splice(index,0,page);
  if (!page.tag && page.parentId === parentId && order.every((item,i)=>item === siblings[i])) return pages;
  const next = pages.filter(item=>item !== page);
  const before = order[index+1], after = order[index-1];
  const {tag:_tag,...moved} = page;
  next.splice(before ? next.indexOf(before) : after ? next.indexOf(after)+1 : next.length,0,{...moved,parentId});
  assertTree(next);
  return next;
}

export function deleteWikiPage(pages,id) {
  const {byId,children} = indexWiki(pages), page = byId.get(id);
  if (!page) fail('missing');
  const promoted = children(id).map(child=>({...child,parentId:page.parentId}));
  return pages.flatMap(item=>item === page ? promoted : item.parentId === id ? [] : [item]);
}
