import { attr, getLocale, subscribe, t, ui } from './i18n.js';
import { createWikiCalendar, wikiWeekdayShort } from './wiki-calendar.js';
import { createWikiEditor } from './wiki-editor.js';
import {
  WIKI_TAGS, deleteWikiPage, indexWiki, isWikiClock, isWikiDate, moveWikiPage, setWikiTag,
  taggedWiki, writeWikiPage
} from './wiki-model.js';
import { renderWikiMarkdown, wikiPageEntries } from './wiki-markdown.js';

const TAG_LABEL = tag=>tag.toUpperCase();
const SIDE_KEY = 'udon.wiki-side.v1', SIDE_MIN = 220, SIDE_MAX = 480, SIDE_STEP = 16;
const FOLD_ALL_ICON = {
  collapse:'<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 2.5 3.5 3.5 3.5-3.5"/><path d="m4.5 13.5 3.5-3.5 3.5 3.5"/></svg>',
  expand:'<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 10 3.5 3.5 3.5-3.5"/><path d="m4.5 6 3.5-3.5 3.5 3.5"/></svg>'
};
const ADD_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>';
const pad = value=>String(value).padStart(2,'0');
export function wikiToday(now=new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}`;
}

export function createWikiView({host,getPages,getMentions,savePages,openMention,confirmAction,onDraftChange,readOnly=false}) {
  const doc = host.ownerDocument, win = doc.defaultView;
  if (readOnly) onDraftChange = ()=>{};
  host.innerHTML = `
    <aside class="wiki-sidebar">
      <div class="wiki-tree-head">
        <button type="button" class="wiki-fold-all"></button>
        <input type="search" class="wiki-find" ${attr('aria-label','wiki.search')} ${attr('placeholder','wiki.search')}>
        <button type="button" class="wiki-add" ${attr('aria-label','wiki.newPage')} ${attr('title','wiki.newPage')}>${ADD_ICON}</button>
      </div>
      <nav class="wiki-tree" ${attr('aria-label','wiki.tree')}></nav>
      <div class="wiki-calendar-slot"></div>
    </aside>
    <div class="wiki-resize" role="separator" aria-orientation="vertical" tabindex="0" ${attr('aria-label','wiki.resize')} ${attr('title','wiki.resize')}></div>
    <div class="wiki-main">
      <p class="wiki-status" role="alert" hidden></p>
      <p class="wiki-empty" hidden>${ui('wiki.empty')}</p>
      <div class="wiki-reading" hidden>
        <div class="wiki-reader-bar">
          <nav class="wiki-breadcrumb" ${attr('aria-label','wiki.breadcrumb')}></nav>
          <div class="wiki-head-tools">
            <button type="button" class="primary wiki-edit">${ui('wiki.edit')}</button>
            <button type="button" class="wiki-head-actions" aria-expanded="false">&#8943;</button>
          </div>
        </div>
        <div class="wiki-page-heading">
          <h2 tabindex="-1"></h2>
          <p class="wiki-meta"></p>
        </div>
        <div class="wiki-reading-grid">
          <div class="wiki-body">
            <article class="wiki-markdown wiki-prose"></article>
          </div>
          <nav class="wiki-contents" ${attr('aria-label','wiki.toc')} hidden></nav>
        </div>
      </div>
      <div class="wiki-edit-slot" hidden></div>
    </div>
    <div class="wiki-tree-menu" popover="manual"></div>
    <div class="wiki-toast" role="status" hidden><span></span><button type="button">${ui('wiki.undo')}</button></div>
    <dialog class="wiki-move" aria-labelledby="wiki-move-heading">
      <form>
        <h3 id="wiki-move-heading">${ui('wiki.move')}</h3>
        <label><span></span><select name="parent" size="8" autofocus></select></label>
        <p class="wiki-move-error" role="alert" hidden></p>
        <div class="dialog-actions">
          <button type="button">${ui('wiki.cancel')}</button>
          <button type="submit" class="primary">${ui('wiki.save')}</button>
        </div>
      </form>
    </dialog>`;
  const find = selector=>host.querySelector(selector);
  const sidebar = find('.wiki-sidebar'), tree = find('.wiki-tree'), search = find('.wiki-find'), add = find('.wiki-add');
  const foldAll = find('.wiki-fold-all'), resizer = find('.wiki-resize'), treeMenu = find('.wiki-tree-menu');
  const reading = find('.wiki-reading'), heading = find('.wiki-page-heading h2'), meta = find('.wiki-meta');
  const trail = find('.wiki-breadcrumb'), prose = find('.wiki-prose'), contents = find('.wiki-contents'), slot = find('.wiki-edit-slot');
  const editButton = find('.wiki-edit'), headActions = find('.wiki-head-actions');
  const moveDialog = find('.wiki-move'), moveForm = moveDialog.querySelector('form'), moveError = find('.wiki-move-error');
  const toast = find('.wiki-toast');
  const alert = find('.wiki-status'), folded = new Set(), rows = new Map(), listeners = new AbortController();
  const listen = (element,type,handler)=>element.addEventListener(type,handler,{signal:listeners.signal});
  let pages, wiki, tagged, mentions, selectedId, editor, busy = false, confirming = false, sideWidth = null, sideDrag = null;
  let dragged, dropRow, menuButton, movingId, toastTimer, undoPlan, calendar, narrow;
  if (readOnly) {
    host.classList.add('wiki-host','is-readonly'); host.dataset.readonly = 'true';
    for (const control of [add,editButton,headActions]) {
      control.hidden = true; control.disabled = true; control.inert = true; control.setAttribute('aria-hidden','true');
    }
  }

  function make(tag,className,text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(className,text,onClick) {
    const control = make('button',className,text);
    control.type = 'button'; control.onclick = onClick;
    return control;
  }
  function clearError() { alert.hidden = true; alert.textContent = ''; }
  function report(error) {
    const region = moveDialog.open ? moveError : alert;
    region.textContent = error.message; region.hidden = false;
  }
  const yearKey = (tag,year)=>`year:${tag}:${year}`, tagKey = tag=>`tag:${tag}`;
  function refreshIndex() {
    pages = getPages(); wiki = indexWiki(pages); tagged = taggedWiki(pages); mentions = getMentions();
    if (!wiki.byId.has(selectedId)) {
      selectedId = wiki.children().find(page=>!page.tag)?.id ?? tagged.groups.flatMap(group=>group.years)
        .flatMap(year=>year.pages)[0]?.id ?? null;
    }
  }
  function reveal(id) {
    const page = wiki.byId.get(id);
    if (!page) return;
    if (page.tag) { folded.delete(tagKey(page.tag)); folded.delete(yearKey(page.tag,page.date.slice(0,4))); }
    for (const {id:ancestorId} of wiki.ancestors(id)) folded.delete(ancestorId);
  }
  function foldKeys() {
    const keys = [];
    for (const page of wiki.byId.values()) if (!page.tag && wiki.children(page.id).length) keys.push(page.id);
    for (const {tag,count,years} of tagged.groups) {
      if (count) keys.push(tagKey(tag));
      for (const {year} of years) keys.push(yearKey(tag,year));
    }
    return keys;
  }
  function paintFoldAll(searching) {
    const collapse = !!tree.querySelector('.wiki-fold[aria-expanded=true],.wiki-dot-toggle[aria-expanded=true]');
    foldAll.dataset.action = collapse ? 'collapse' : 'expand';
    foldAll.innerHTML = FOLD_ALL_ICON[foldAll.dataset.action];
    foldAll.title = t(collapse ? 'wiki.collapseAll' : 'wiki.expandAll');
    foldAll.setAttribute('aria-label',foldAll.title);
    foldAll.disabled = searching || !foldKeys().length;
  }
  function toggleAll() {
    if (visibleMatches()) return;
    const collapse = foldAll.dataset.action === 'collapse';
    for (const key of foldKeys()) if (collapse) folded.add(key); else folded.delete(key);
    renderTree();
  }
  function visibleMatches() {
    const query = search.value.trim().toLowerCase();
    if (!query) return null;
    const visible = new Set();
    for (const page of pages) if (String(page.title ?? '').toLowerCase().includes(query)) {
      visible.add(page.id);
      for (const parent of wiki.ancestors(page.id)) visible.add(parent.id);
    }
    return visible;
  }
  function fold(key,label,expanded) {
    const toggle = button('wiki-fold',expanded ? '\u25be' : '\u25b8',()=>toggleFold(key));
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.setAttribute('aria-label',t(expanded ? 'wiki.fold' : 'wiki.expand',{title:label}));
    return toggle;
  }
  function pageRow(page,depth,visible,className='wiki-row') {
    const {id,title} = page, row = make('div',className);
    row.dataset.wikiRow = id; row.style.setProperty('--wiki-depth',Math.min(depth,7));
    const hasChildren = !page.tag && wiki.children(id).length > 0;
    if (hasChildren) row.classList.add('has-children');
    row.append(hasChildren && !visible ? fold(id,title,!folded.has(id)) : make('span','wiki-fold-stub'));
    const open = button('wiki-page',title,()=>selectPage(id,{treeFocus:true}));
    open.title = title; open.draggable = !readOnly && !visible && !editor && !moveDialog.open;
    open.dataset.wikiPage = id;
    if (page.tag && page.date) {
      const day = make('span','wiki-date',page.date.slice(5));
      day.append(' ',make('span','wiki-wd',wikiWeekdayShort(page.date)));
      open.prepend(day); open.setAttribute('aria-label',`${day.textContent} ${title}`);
    }
    if (selectedId === id) { open.setAttribute('aria-current','page'); row.classList.add('is-current'); }
    const actions = button('wiki-page-actions','\u22ef',()=>showTreeMenu(actions,id));
    actions.setAttribute('aria-expanded','false'); actions.hidden = readOnly;
    actions.title = t('wiki.options',{title}); actions.setAttribute('aria-label',actions.title);
    row.append(open,actions); rows.set(id,open);
    return {row,hasChildren};
  }
  function renderTree() {
    closeTreeMenu(); rows.clear();
    const visible = visibleMatches();
    function branch(parentId,depth) {
      const list = make('ul');
      for (const page of wiki.children(parentId)) {
        if (page.tag || (visible && !visible.has(page.id))) continue;
        const item = make('li'), {row,hasChildren} = pageRow(page,depth,visible);
        item.append(row);
        if (hasChildren && (visible || !folded.has(page.id))) {
          const children = branch(page.id,depth+1);
          if (children.firstChild) item.append(children);
        }
        list.append(item);
      }
      return list;
    }
    const upper = branch(null,0);
    upper.className = 'wiki-pages';
    const categories = make('ul','wiki-cats');
    for (const {tag,count,years} of tagged.groups) {
      const shown = years.map(({year,pages:items})=>({year,items:visible ? items.filter(page=>visible.has(page.id)) : items}))
        .filter(({items})=>items.length);
      if (visible && !shown.length) continue;
      const item = make('li'), row = make('div','wiki-row wiki-cat'), open = !folded.has(tagKey(tag)) || !!visible;
      row.dataset.wikiTag = tag; row.style.setProperty('--wiki-depth',0);
      let dot = make('span','wiki-dot-box');
      if (count && !visible) {
        dot = button('wiki-dot-box wiki-dot-toggle','',()=>toggleFold(tagKey(tag)));
        dot.setAttribute('aria-expanded',String(open));
        dot.setAttribute('aria-label',t(open ? 'wiki.fold' : 'wiki.expand',{title:TAG_LABEL(tag)}));
      }
      dot.append(make('span','wiki-dot'));
      row.append(dot,make('span','wiki-cat-label',TAG_LABEL(tag)),make('span','wiki-count',String(count)));
      item.append(row);
      if (open && shown.length) {
        const yearList = make('ul');
        for (const {year,items} of shown) {
          const yearItem = make('li'), yearRow = make('div','wiki-row wiki-year'), key = yearKey(tag,year);
          const yearOpen = !folded.has(key) || !!visible;
          yearRow.dataset.wikiYear = `${tag}:${year}`; yearRow.style.setProperty('--wiki-depth',1);
          yearRow.append(visible ? make('span','wiki-fold-stub') : fold(key,`${TAG_LABEL(tag)} ${year}`,yearOpen),
            make('span','wiki-year-label',year),make('span','wiki-count',String(items.length)));
          yearItem.append(yearRow);
          if (yearOpen) {
            const pageList = make('ul');
            for (const page of items) {
              const pageItem = make('li');
              pageItem.append(pageRow(page,2,visible,'wiki-row wiki-tagged').row);
              pageList.append(pageItem);
            }
            yearItem.append(pageList);
          }
          yearList.append(yearItem);
        }
        item.append(yearList);
      }
      categories.append(item);
    }
    const parts = [upper];
    if (!visible || categories.firstChild) parts.push(make('div','wiki-sep'),categories);
    tree.replaceChildren(...parts);
    tree.querySelector('.wiki-sep')?.setAttribute('role','separator');
    if (visible && !rows.size) tree.append(make('p','wiki-no-results',t('wiki.noResults')));
    paintFoldAll(!!visible);
  }
  function toggleFold(key) {
    if (folded.has(key)) folded.delete(key); else folded.add(key);
    renderTree();
    const row = rows.get(key)?.closest('.wiki-row') ?? tree.querySelector(key.startsWith('tag:') ?
      `[data-wiki-tag="${key.slice(4)}"]` : key.startsWith('year:') ? `[data-wiki-year="${key.slice(5)}"]` : 'x');
    row?.querySelector('.wiki-fold,.wiki-dot-toggle')?.focus({preventScroll:true});
  }
  function paintMarkdown(target,markdown,pageId,directory,tokens) {
    return renderWikiMarkdown(target,markdown ?? '',{
      wiki,pageId,mentions,tokens,openPage:id=>selectPage(id),contents:directory,openMention:async href=>{
        if (!await flush()) return;
        try {
          if (!await openMention(href)) report(new Error(t('wiki.unavailable')));
        } catch (error) { report(error); }
      }
    });
  }
  function crumbs(page) {
    const list = [make('span','wiki-trail-root',t('wiki.wiki'))];
    const sep = ()=>make('span','wiki-trail-sep','\u203a');
    if (page.tag) list.push(sep(),make('span','',TAG_LABEL(page.tag)),sep(),make('span','',page.date.slice(0,4)));
    else for (const parent of wiki.ancestors(page.id)) list.push(sep(),button('wiki-reference',parent.title,()=>selectPage(parent.id)));
    list.push(sep(),make('span','wiki-trail-current',page.title));
    return list;
  }
  function centerCalendar(id) {
    const page = wiki.byId.get(id);
    if (page?.tag && isWikiDate(page.date)) calendar?.center(page.date);
  }
  function renderPage() {
    calendar?.refresh();
    const page = wiki.byId.get(selectedId);
    slot.hidden = !editor;
    reading.hidden = !!editor || !page;
    find('.wiki-empty').hidden = !!editor || !!page;
    if (reading.hidden) return;
    const {id,title,updatedAt,markdown,tag,date,time} = page, tokens = readOnly ? page.tokens : undefined;
    trail.replaceChildren(...crumbs(page));
    heading.textContent = title; heading.title = title;
    const parts = [];
    if (tag) {
      const chip = make('span','wiki-tag-chip',TAG_LABEL(tag)); chip.dataset.tag = tag; parts.push(chip);
      if (isWikiDate(date)) {
        const [year,month,day] = date.split('-').map(Number);
        const when = new Intl.DateTimeFormat(getLocale(),{dateStyle:'medium'}).format(new Date(year,month-1,day));
        parts.push(make('span','wiki-when',isWikiClock(time) ? `${when} ${time}` : when));
      }
    }
    if (updatedAt) {
      const format = new Intl.DateTimeFormat(getLocale(),{dateStyle:'medium',timeStyle:'short'});
      const stamp = make('time','',format.format(new Date(updatedAt)));
      stamp.dateTime = updatedAt; stamp.title = updatedAt;
      const [before,after=''] = t('wiki.lastEdited',{time:'\u0000'}).split('\u0000');
      const label = make('span','wiki-edited',before); label.append(stamp,after); parts.push(label);
    }
    meta.hidden = !parts.length; meta.replaceChildren(...parts);
    paintMarkdown(prose,markdown,id,contents,tokens);
    if (tokens ? !tokens.length : !(markdown ?? '').trim()) prose.append(make('p','wiki-no-results',t('wiki.noText')));
    prose.scrollTop = 0;
  }
  function refresh() {
    refreshIndex(); renderTree(); paintSide(); renderPage(); editor?.refresh();
  }

  async function ask(title,body,params) {
    if (confirming || busy) return false;
    confirming = true;
    try { return await confirmAction(title,body,params); }
    finally { confirming = false; }
  }
  function finishEditor() {
    editor.destroy(); editor = null; onDraftChange();
    renderTree(); renderPage();
  }
  const dialogOpen = ()=>moveDialog.open;
  async function flush() {
    if (readOnly) return true;
    if (busy || confirming || dialogOpen() || editor?.composing) return false;
    if (!editor) return true;
    if (editor.changed && !await ask('wiki.discardTitle','wiki.discard')) return false;
    clearError(); finishEditor();
    return true;
  }
  async function selectPage(id,{treeFocus=false,fromCalendar=false}={}) {
    if (!wiki.byId.has(id)) { report(new Error(t('wiki.error.missing'))); return false; }
    if (!await flush()) return false;
    clearError(); selectedId = id; reveal(id);
    if (!fromCalendar) centerCalendar(id);
    renderTree(); renderPage();
    const target = treeFocus ? rows.get(id) : heading;
    target?.focus({preventScroll:true});
    if (!treeFocus) rows.get(id)?.scrollIntoView?.({block:'nearest'});
    return true;
  }
  async function change(plan) {
    if (readOnly) return false;
    if (busy || confirming || editor?.composing) return false;
    try {
      const next = plan(pages);
      if (next === pages) return true;
      busy = true; editor?.setBusy(true);
      moveForm.inert = true;
      if (!await savePages(next,pages)) return false;
      refreshIndex(); clearError();
      return true;
    } catch (error) {
      report(error);
      return false;
    } finally {
      busy = false; editor?.setBusy(false);
      moveForm.inert = false;
      onDraftChange();
    }
  }
  function hideToast() {
    win.clearTimeout(toastTimer); toast.hidden = true; undoPlan = null;
  }
  async function undoable(plan,message) {
    const before = pages;
    if (!await change(plan)) return false;
    if (pages === before) return true;
    const after = JSON.stringify(pages);
    toast.firstElementChild.textContent = message;
    undoPlan = current=>{
      if (JSON.stringify(current) !== after) throw new Error(t('wiki.error.changed'));
      return before;
    };
    toast.hidden = false; win.clearTimeout(toastTimer);
    toastTimer = win.setTimeout(hideToast,8000);
    return true;
  }
  toast.lastElementChild.onclick = async()=>{
    const plan = undoPlan;
    if (!plan) return;
    if (!await flush()) return;
    hideToast();
    if (await change(plan)) { reveal(selectedId); renderTree(); renderPage(); }
  };
  async function startEditor({id,parentId=null,afterId,draft}={}) {
    if (readOnly) return;
    if (!await flush()) return;
    clearError();
    const base = id && wiki.byId.get(id);
    if (id && !base) { report(new Error(t('wiki.error.missing'))); return; }
    if (base) { selectedId = base.id; reveal(base.id); }
    const draftId = base ? base.id : win.crypto.randomUUID();
    slot.hidden = false;
    const metaBase = base ?? draft ?? {};
    const meta = {tag:metaBase.tag ?? null,date:metaBase.date ?? null,time:metaBase.time ?? null,defaultDate:wikiToday(),
      lockTag:!!base && wiki.children(base.id).length > 0};
    editor = createWikiEditor(slot,{base,meta,
      renderPreview:(preview,value)=>paintMarkdown(preview,value,base ? draftId : null),
      listPages:()=>wikiPageEntries(wiki),listMentions:()=>[...mentions.values()],
      onDraftChange,clearError,
      onCancel:async()=>{
        if (await flush()) (selectedId ? editButton : add).focus({preventScroll:true});
      },
      onSave:async ({meta:next,...content})=>{
        if (next.tag && !isWikiDate(next.date)) { report(new Error(t('wiki.error.date'))); editor.title.form?.elements.date?.focus(); return; }
        const tagMeta = next.tag ? {tag:next.tag,date:next.date,time:next.time ?? null} : {tag:null};
        let plan;
        if (base) {
          const retagged = (next.tag ?? null) !== (base.tag ?? null)
            || (!!next.tag && (next.date !== base.date || (next.time ?? null) !== (base.time ?? null)));
          if (retagged && next.tag && wiki.children(base.id).length) { report(new Error(t('wiki.error.tagChildren'))); return; }
          plan = current=>{
            const written = writeWikiPage(current,{id:draftId,...content});
            return retagged ? setWikiTag(written,draftId,tagMeta) : written;
          };
        } else {
          const placed = next.tag ? {parentId:null,...tagMeta} : {parentId,tag:null,date:null,time:null};
          plan = current=>writeWikiPage(current,{id:draftId,afterId,...placed,...content});
        }
        if (!await change(plan)) return;
        selectedId = draftId; reveal(draftId); search.value = ''; centerCalendar(draftId); finishEditor();
        rows.get(draftId)?.scrollIntoView?.({block:'nearest'});
        heading.focus({preventScroll:true});
      }
    });
    if (draft) editor.title.value = draft.title ?? '';
    renderTree(); renderPage(); editor.title.focus({preventScroll:true});
    if (narrow?.matches) slot.scrollIntoView?.({block:'start'});
  }
  async function remove(id) {
    if (readOnly) return;
    if (!await flush()) return;
    const page = wiki.byId.get(id);
    if (!page) { report(new Error(t('wiki.error.missing'))); return; }
    const children = wiki.children(id), siblings = wiki.children(page.parentId).filter(item=>!!item.tag === !!page.tag);
    const position = siblings.indexOf(page);
    if (!await ask('wiki.delete',children.length ? 'wiki.confirmPromote' : 'wiki.confirmDelete',{title:page.title})) return;
    const fallback = children[0]?.id ?? siblings[position+1]?.id ?? siblings[position-1]?.id ?? page.parentId;
    const wasSelected = selectedId === id;
    if (!await change(current=>deleteWikiPage(current,id))) return;
    hideToast();
    if (wasSelected) selectedId = fallback ?? null;
    if (!wiki.byId.has(selectedId)) refreshIndex();
    folded.delete(id); reveal(selectedId); renderTree(); renderPage();
    (rows.get(selectedId) ?? add).focus({preventScroll:true});
  }
  async function move(id,placement) {
    const page = wiki.byId.get(id);
    const message = page.tag ? t('wiki.untagged') : t('wiki.moved',{title:page.title});
    if (!await undoable(current=>moveWikiPage(current,id,placement),message)) return false;
    reveal(id); renderTree(); renderPage(); rows.get(id)?.focus({preventScroll:true});
    return true;
  }
  async function retag(id,tag) {
    if (readOnly) return false;
    if (!await flush()) return false;
    const page = wiki.byId.get(id);
    if (!page) { report(new Error(t('wiki.error.missing'))); return false; }
    if ((page.tag ?? null) === (tag || null)) return true;
    if (tag && wiki.children(id).length) { report(new Error(t('wiki.error.tagChildren'))); renderPage(); return false; }
    const next = tag ? {tag,date:isWikiDate(page.date) ? page.date : wikiToday()} : {tag:null};
    const message = tag ? t('wiki.tagged',{tag:TAG_LABEL(tag)}) : t('wiki.untagged');
    const ok = await undoable(current=>setWikiTag(current,id,next),message);
    if (ok) centerCalendar(id);
    reveal(id); renderTree(); renderPage();
    return ok;
  }
  async function shift(id,step) {
    if (readOnly) return;
    if (!await flush()) return;
    const page = wiki.byId.get(id);
    if (page.tag) return;
    const siblings = wiki.children(page.parentId).filter(item=>!item.tag), target = siblings[siblings.indexOf(page)+step];
    if (target) await move(id,{targetId:target.id,position:step < 0 ? 'before' : 'after'});
  }
  function parentOptions(select,excludeId) {
    const options = [new win.Option(t('wiki.root'),'')];
    (function walk(parentId,depth) {
      for (const page of wiki.children(parentId)) {
        if (page.tag || page.id === excludeId) continue;
        options.push(new win.Option(`${'\u00a0'.repeat(depth*3)}${page.title}`,page.id));
        walk(page.id,depth+1);
      }
    })(null,0);
    select.replaceChildren(...options);
  }
  async function startMove(id) {
    if (readOnly) return;
    if (!await flush()) return;
    const page = wiki.byId.get(id);
    movingId = id; moveError.hidden = true;
    const label = moveForm.querySelector('label span'), select = moveForm.elements.parent;
    label.textContent = t('wiki.moveTo',{title:page.title});
    parentOptions(select,id);
    select.value = page.tag ? '' : page.parentId ?? '';
    moveDialog.showModal();
    onDraftChange();
  }
  moveForm.querySelector('button').onclick = ()=>moveDialog.close();
  moveForm.onsubmit = async event=>{
    event.preventDefault();
    if (busy) return;
    const targetId = moveForm.elements.parent.value || null, id = movingId, page = wiki.byId.get(id);
    if ((page.tag || targetId !== page.parentId) && !await move(id,{targetId,position:'inside'})) return;
    moveDialog.close();
  };
  listen(moveDialog,'cancel',event=>{ if (busy) event.preventDefault(); });
  listen(moveDialog,'close',()=>{
    const id = movingId; movingId = null;
    onDraftChange();
    renderTree(); rows.get(id)?.focus({preventScroll:true});
  });

  async function openNew({parentId=null,tag=null,date=null}={}) {
    if (readOnly) return;
    const preset = WIKI_TAGS.includes(tag) ? tag : null;
    await startEditor({parentId:!preset && parentId && wiki.byId.has(parentId) ? parentId : null,
      draft:{title:'',tag:preset,date:preset && isWikiDate(date) ? date : null,time:null}});
  }

  function closeTreeMenu(restore=false) {
    if (!menuButton) return;
    const origin = menuButton; menuButton = null;
    treeMenu.hidePopover(); origin.setAttribute('aria-expanded','false');
    if (restore && origin.isConnected) origin.focus({preventScroll:true});
  }
  function showTreeMenu(origin,id) {
    if (readOnly || busy || confirming || editor?.composing) return;
    if (menuButton === origin) { closeTreeMenu(true); return; }
    closeTreeMenu();
    const page = wiki.byId.get(id);
    if (!page) return;
    const controls = [['wiki.rename',()=>startEditor({id})]];
    if (!page.tag) controls.push(['wiki.addChild',()=>openNew({parentId:id})]);
    controls.push(['wiki.move',()=>startMove(id)]);
    for (const tag of WIKI_TAGS) if (tag !== page.tag) controls.push([t('wiki.archive',{tag:TAG_LABEL(tag)}),()=>retag(id,tag)]);
    if (page.tag) controls.push(['wiki.untag',()=>retag(id,null)]);
    controls.push(['wiki.delete',()=>remove(id),false,'is-danger']);
    treeMenu.replaceChildren(...controls.map(([key,action,disabled,className])=>{
      const control = button(className ?? '',key.startsWith('wiki.') ? t(key) : key,()=>{closeTreeMenu(true); action();});
      control.disabled = !!disabled;
      return control;
    }));
    menuButton = origin; origin.setAttribute('aria-expanded','true'); treeMenu.showPopover();
    const rect = origin.getBoundingClientRect(), width = treeMenu.offsetWidth, height = treeMenu.offsetHeight;
    treeMenu.style.left = `${Math.max(4,Math.min(rect.right-width,win.innerWidth-width-4))}px`;
    treeMenu.style.top = `${Math.max(4,Math.min(rect.bottom,win.innerHeight-height-4))}px`;
    treeMenu.querySelector('button').focus({preventScroll:true});
  }
  listen(doc,'pointerdown',event=>{
    if (!treeMenu.contains(event.target) && event.target !== menuButton) closeTreeMenu();
  });
  listen(doc,'focusin',event=>{
    if (!treeMenu.contains(event.target) && event.target !== menuButton) closeTreeMenu();
  });
  listen(tree,'scroll',()=>closeTreeMenu());
  listen(treeMenu,'keydown',event=>{
    if (event.key === 'Escape') { event.preventDefault(); closeTreeMenu(true); return; }
    if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const options = [...treeMenu.querySelectorAll('button:not(:disabled)')], i = options.indexOf(doc.activeElement);
    options[(i+options.length+(event.key === 'ArrowUp' ? -1 : 1))%options.length].focus({preventScroll:true});
  });

  function clearDrop() { dropRow?.removeAttribute('data-placement'); dropRow = null; }
  function placement(event,row) {
    const page = wiki.byId.get(dragged);
    if (!page) return null;
    if (row.dataset.wikiTag) {
      const tag = row.dataset.wikiTag;
      return tag === page.tag || wiki.children(dragged).length ? null : {tag,position:'inside'};
    }
    const targetId = row.dataset.wikiRow, target = wiki.byId.get(targetId);
    if (!target || target.tag || targetId === dragged || wiki.ancestors(targetId).some(item=>item.id === dragged)) return null;
    const {top,height} = row.getBoundingClientRect(), fraction = (event.clientY-top)/height;
    return {targetId,position:fraction < .25 ? 'before' : fraction > .75 ? 'after' : 'inside'};
  }
  const dropTarget = event=>event.target.closest?.('[data-wiki-row],[data-wiki-tag]');
  listen(tree,'dragstart',event=>{
    const origin = event.target.closest('[data-wiki-page]');
    if (readOnly || busy || editor || dialogOpen() || !origin?.draggable) { event.preventDefault(); return; }
    closeTreeMenu(); dragged = origin.dataset.wikiPage;
    event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain',dragged);
  });
  listen(tree,'dragover',event=>{
    if (!dragged) return;
    const row = dropTarget(event);
    clearDrop();
    const next = row && placement(event,row);
    if (!next) return;
    event.preventDefault(); event.dataTransfer.dropEffect = 'move';
    dropRow = row; row.dataset.placement = next.position;
  });
  listen(tree,'dragleave',event=>{ if (!tree.contains(event.relatedTarget)) clearDrop(); });
  listen(tree,'drop',event=>{
    if (!dragged) return;
    event.preventDefault();
    const row = dropTarget(event), next = row && placement(event,row), id = dragged;
    dragged = null; clearDrop();
    if (!next || editor || dialogOpen()) return;
    if (next.tag) retag(id,next.tag); else move(id,next);
  });
  listen(tree,'dragend',()=>{dragged = null; clearDrop();});
  listen(tree,'keydown',event=>{
    const toggle = event.target.closest?.('.wiki-fold,.wiki-dot-toggle');
    if (toggle && ['ArrowLeft','ArrowRight'].includes(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      if ((toggle.getAttribute('aria-expanded') === 'true') === (event.key === 'ArrowLeft')) toggle.click();
      return;
    }
    const id = event.target.dataset.wikiPage;
    if (!id || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.altKey && ['ArrowUp','ArrowDown'].includes(event.key)) {
      if (readOnly) return;
      event.preventDefault(); if (!event.repeat) shift(id,event.key === 'ArrowUp' ? -1 : 1); return;
    }
    if (event.altKey) return;
    const page = wiki.byId.get(id), order = [...rows.keys()], index = order.indexOf(id);
    const hasChildren = !page.tag && wiki.children(id).length > 0;
    let focus;
    switch (event.key) {
      case 'ArrowUp': focus = order[index-1]; break;
      case 'ArrowDown': focus = order[index+1]; break;
      case 'Home': focus = order[0]; break;
      case 'End': focus = order.at(-1); break;
      case 'ArrowLeft':
        if (!folded.has(id) && hasChildren && !visibleMatches()) { toggleFold(id); focus = id; }
        else focus = page.parentId;
        break;
      case 'ArrowRight':
        if (folded.has(id) && !visibleMatches()) { toggleFold(id); focus = id; }
        else if (hasChildren) focus = wiki.children(id).find(child=>rows.has(child.id))?.id;
        break;
      default: return;
    }
    event.preventDefault(); rows.get(focus)?.focus();
  });
  listen(search,'input',event=>{ if (!event.isComposing) renderTree(); });
  listen(search,'compositionend',renderTree);
  listen(search,'keydown',event=>{
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && search.value) { event.preventDefault(); search.value = ''; renderTree(); }
    if (event.key === 'Enter' && search.value.trim()) {
      event.preventDefault();
      const match = [...rows.keys()].find(id=>String(wiki.byId.get(id).title ?? '').toLowerCase().includes(search.value.trim().toLowerCase()));
      if (match) selectPage(match,{treeFocus:true});
    }
  });
  foldAll.onclick = toggleAll;
  function sideBounds() {
    const width = host.clientWidth;
    return {min:SIDE_MIN,max:width ? Math.max(SIDE_MIN,Math.min(SIDE_MAX,Math.floor(width/2))) : SIDE_MAX};
  }
  function paintSide() {
    const {min,max} = sideBounds();
    if (sideWidth === null) host.style.removeProperty('--wiki-side');
    else host.style.setProperty('--wiki-side',`${Math.min(max,Math.max(min,sideWidth))}px`);
    resizer.setAttribute('aria-valuemin',String(min)); resizer.setAttribute('aria-valuemax',String(max));
    const now = Math.round(sidebar.getBoundingClientRect().width);
    if (now) resizer.setAttribute('aria-valuenow',String(now));
  }
  function setSide(width,persist=true) {
    const {min,max} = sideBounds();
    sideWidth = width === null ? null : Math.round(Math.min(max,Math.max(min,width)));
    paintSide();
    if (!persist) return;
    try {
      if (sideWidth === null) win.localStorage.removeItem(SIDE_KEY);
      else win.localStorage.setItem(SIDE_KEY,JSON.stringify({width:sideWidth}));
    } catch {}
  }
  try {
    const saved = Number(JSON.parse(win.localStorage.getItem(SIDE_KEY))?.width);
    if (Number.isFinite(saved) && saved > 0) sideWidth = saved;
  } catch {}
  const currentSide = ()=>sidebar.getBoundingClientRect().width;
  listen(resizer,'pointerdown',event=>{
    if (event.button !== 0) return;
    event.preventDefault();
    try { resizer.setPointerCapture(event.pointerId); } catch {}
    sideDrag = {x:event.clientX,width:currentSide()}; host.classList.add('is-resizing');
  });
  listen(resizer,'pointermove',event=>{ if (sideDrag) setSide(sideDrag.width+event.clientX-sideDrag.x,false); });
  const endDrag = ()=>{
    if (!sideDrag) return;
    sideDrag = null; host.classList.remove('is-resizing');
    if (sideWidth !== null) setSide(sideWidth);
  };
  listen(resizer,'pointerup',endDrag); listen(resizer,'pointercancel',endDrag); listen(resizer,'lostpointercapture',endDrag);
  listen(resizer,'dblclick',()=>setSide(null));
  listen(resizer,'keydown',event=>{
    const {min,max} = sideBounds(), steps = {ArrowLeft:-SIDE_STEP,ArrowRight:SIDE_STEP};
    if (event.key in steps) setSide(currentSide()+steps[event.key]);
    else if (event.key === 'Home') setSide(min);
    else if (event.key === 'End') setSide(max);
    else return;
    event.preventDefault();
  });
  listen(win,'resize',paintSide);
  const sideObserver = win.ResizeObserver ? new win.ResizeObserver(()=>paintSide()) : null;
  sideObserver?.observe(host);
  add.onclick = ()=>openNew();
  editButton.onclick = ()=>startEditor({id:selectedId});
  headActions.onclick = ()=>showTreeMenu(headActions,selectedId);
  const unsubscribe = subscribe(refresh);
  refreshIndex();
  // Phones start with the calendar folded; follow the breakpoint until the user folds or unfolds it.
  narrow = win.matchMedia?.('(max-width: 680px)');
  calendar = createWikiCalendar({slot:find('.wiki-calendar-slot'),getIndex:()=>tagged,today:()=>wikiToday(),
    openPage:id=>selectPage(id,{fromCalendar:true}),openNew,readOnly,folded:!!narrow?.matches});
  if (narrow) listen(narrow,'change',()=>calendar.followDefaultFold(narrow.matches));
  refresh();
  return {
    refresh, flush,
    hasDraft:()=>!readOnly && !!(editor?.changed || editor?.composing || busy || dialogOpen()),
    saveFailed:()=>!readOnly && !!editor?.failed,
    retry:()=>editor?.retry(),
    openPage:id=>selectPage(id),
    taggedIndex:()=>tagged,
    calendarSlot:find('.wiki-calendar-slot'),
    destroy() {
      hideToast(); closeTreeMenu(); editor?.destroy(); calendar.destroy(); sideObserver?.disconnect(); listeners.abort(); unsubscribe(); host.replaceChildren();
    }
  };
}
