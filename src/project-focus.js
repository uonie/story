import { DEFAULT_BOARD_COLUMNS, DEFAULT_BOARD_COLOR, PALETTE, WORK_PROGRESS, sortBoardItems, moveBoardCard, boardLaneSubtreeIds, MIN_WIDTH, MAX_WIDTH, WIDTH } from './model.js';
import {t,ui,attr,localize,subscribe,getLocale} from './i18n.js';
import { afterSave, paintSaveChip, SAVE_FAILED, saveChip } from './save-result.js';
import focusMessages from './focus-messages.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const ordered = sortBoardItems;
const DEFAULT_COLUMNS = DEFAULT_BOARD_COLUMNS.map(column => column.id);
const CLOSE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m2.5 2.5 11 11m0-11-11 11"/></svg>';
const columnKey = column => DEFAULT_BOARD_COLUMNS.some(item=>item.id === column.id && item.name === column.name) ? {todo:'待办',doing:'进行中',done:'已完成'}[column.id] : null;
const columnLabel = column => columnKey(column) ? t(columnKey(column)) : column.name;
const columnText = column => columnKey(column) ? ui(columnKey(column)) : esc(column.name);
const trackStatusTone = {'未开始':'idle','进行中':'active','待客户确认':'waiting','已完成':'completed','有风险':'risk'};
const attributes = (key,params={},names=['aria-label']) => `${names.map(name=>`${name}="${esc(t(key,params))}" data-i18n-${name}="${esc(key)}"`).join(' ')} data-i18n-params="${esc(JSON.stringify(params))}"`;
const commentTime = value => new Date(value).toLocaleString(getLocale() === 'en' ? 'en-US' : 'zh-CN');

export function focusColumnColor(column) {
  const color = column.color === undefined ? DEFAULT_BOARD_COLUMNS.find(item => item.id === column.id)?.color || DEFAULT_BOARD_COLOR : column.color;
  if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) throw new Error('列颜色需为六位十六进制颜色。');
  return color.toUpperCase();
}

function countFocusCards(workPackages) {
  const counts = new Map();
  for (const {boardRole,columnId} of workPackages) {
    if (boardRole === 'card') counts.set(columnId,(counts.get(columnId) || 0)+1);
  }
  return counts;
}

export function focusTrackCounts({workPackages,boardColumns}) {
  const counts = countFocusCards(workPackages);
  return {
    todo:counts.get('todo') || 0, doing:counts.get('doing') || 0, done:counts.get('done') || 0,
    custom:boardColumns.filter(column=>!DEFAULT_COLUMNS.includes(column.id) && counts.has(column.id))
      .map(column=>({id:column.id,name:column.name,count:counts.get(column.id),color:focusColumnColor(column)}))
  };
}

export function focusTrackOverview({workPackages,boardColumns},today=localFocusDate()) {
  const counts = countFocusCards(workPackages);
  const columns = ordered(boardColumns).map(column=>({...column,color:focusColumnColor(column),count:counts.get(column.id) || 0}));
  let sprints = 0, overdue = 0;
  for (const item of workPackages) {
    if (item.boardRole === 'lane') sprints++;
    else if (focusCardOverdue(item,today)) overdue++;
  }
  return {sprints,overdue,total:columns.reduce((total,column)=>total+column.count,0),columns};
}

function trackCaptions(tracks) {
  const identity = track=>JSON.stringify([track.title,track.subtitle || '']), matches = new Map();
  for (const track of tracks) matches.set(identity(track),(matches.get(identity(track)) ?? 0)+1);
  return new Map(tracks.map(track=>[track.id,[track.subtitle,matches.get(identity(track)) > 1 ? track.id : ''].filter(Boolean).join(' · ')]));
}

export function summarizeFocusTracks(tracks) {
  const columns = DEFAULT_BOARD_COLUMNS.map(({id,color})=>({id,color,count:0}));
  const custom = new Map();
  for (const counts of tracks) {
    for (const column of columns) column.count += counts[column.id];
    for (const column of counts.custom) {
      const key = JSON.stringify([column.id,column.name]), existing = custom.get(key);
      if (!existing) custom.set(key,{...column});
      else {
        existing.count += column.count;
        if (existing.color !== column.color) existing.color = '#8B5CB6';
      }
    }
  }
  const otherCount = [...custom.values()].reduce((total,column)=>total+column.count,0);
  if (otherCount) columns.push({id:'other', ...(custom.size === 1 ? {name:custom.values().next().value.name,color:custom.values().next().value.color} : {color:'#8B5CB6'}),count:otherCount});
  return {tracks:tracks.length,total:columns.reduce((total,column)=>total+column.count,0),columns};
}

export function updateFocusComment(comments,id,text,now=new Date().toISOString()) {
  const content = text.trim();
  if (!content || content.length > 10000) throw new Error('更新内容不能为空，且最多 10000 字。');
  const next = structuredClone(comments), comment = next.find(item => item.id === id);
  if (comment) {
    if (comment.text !== content) Object.assign(comment,{text:content,updatedAt:now});
  } else {
    if (next.length >= 100) throw new Error('每张卡片最多 100 条更新。');
    next.push({id,text:content,createdAt:now,updatedAt:now});
  }
  return next;
}

export function sortFocusComments(comments) {
  return [...comments].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}

function localFocusDate() {
  const now = new Date();
  return `${String(now.getFullYear()).padStart(4,'0')}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
}

function storedProgress(item) {
  return item.progress ?? ((item.boardRole === 'lane' ? item.completed : item.columnId === 'done') ? 'completed' : 'auto');
}

export function focusItemState(item,today=localFocusDate()) {
  if (item.boardRole !== 'lane') return '';
  const progress = storedProgress(item);
  if (!WORK_PROGRESS.includes(progress)) throw new Error('工作项进度无效。');
  if (progress === 'completed' || progress === 'overdue') return progress;
  if (progress === 'in-progress') return '';
  return item.endDate && parseFocusDate(item.endDate) < parseFocusDate(today) ? 'overdue' : '';
}

export function sortFocusStates(items,today=localFocusDate()) {
  const siblings = new Map();
  for (const item of items) {
    const key = item.parentId ?? null;
    if (!siblings.has(key)) siblings.set(key,[]);
    siblings.get(key).push(item);
  }
  for (const group of siblings.values()) group.sort((a,b) => Number(!!focusItemState(a,today))-Number(!!focusItemState(b,today)));
  const positions = new Map();
  return items.map(item => {
    const key = item.parentId ?? null, index = positions.get(key) || 0;
    positions.set(key,index+1);
    return siblings.get(key)[index];
  });
}

export function parseFocusDate(value) {
  if (!value) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01' || value > '9999-12-31') throw new Error('日期需为真实的 YYYY-MM-DD 日期。');
  const [year,month,day] = value.split('-').map(Number), date = new Date(0);
  date.setUTCFullYear(year,month-1,day);
  date.setUTCHours(0,0,0,0);
  if (date.toISOString().slice(0,10) !== value) throw new Error('日期不存在。');
  return date.getTime() / 86400000;
}

export function focusCardDate(item) {
  const key = item.columnId === 'done' ? '完成于 {date}' : item.columnId !== 'todo' ? '开始于 {date}' : null;
  const value = item.columnId === 'done' ? item.endDate : item.date;
  if (!key || !value) return null;
  parseFocusDate(value);
  return {key,date:value.replaceAll('-','/')};
}

export function focusCardOverdue(item,today=localFocusDate()) {
  return item.boardRole === 'card' && item.columnId !== 'done' && !!item.endDate &&
    parseFocusDate(item.endDate) < parseFocusDate(today);
}

export function groupFocusBoard(packages) {
  const byId = new Map(packages.map(item => [item.id,item]));
  if (byId.size !== packages.length) throw new Error('工作项 ID 重复。');
  const lanes = ordered(packages.filter(item => item.boardRole === 'lane'));
  const result = lanes.map(item => ({item,depth:0,cards:[]}));
  const groups = new Map(result.map(group => [group.item.id,group]));
  for (const item of packages) {
    const seen = new Set([item.id]);
    let parent = item.parentId, depth = 0, nearestLane = null, laneDepth = 0;
    while (parent) {
      if (seen.has(parent)) throw new Error('工作项不能形成循环。');
      seen.add(parent);
      const ancestor = byId.get(parent);
      if (!ancestor) throw new Error('工作项上级不存在。');
      if (ancestor.boardRole === 'lane') {
        if (!nearestLane) nearestLane = ancestor.id;
        laneDepth++;
      } else if (!nearestLane) depth++;
      parent = ancestor.parentId;
    }
    if (item.boardRole === 'lane') groups.get(item.id).depth = laneDepth;
    else {
      if (!nearestLane) throw new Error('工作卡必须属于 Sprints。');
      groups.get(nearestLane).cards.push({item,depth});
    }
  }
  for (const group of result) group.cards.sort((a,b) => a.item.order - b.item.order || a.item.id.localeCompare(b.item.id));
  return result;
}

export function moveFocusCard(packages, columns, id, laneId, columnId, beforeId = null) {
  if (!columns.some(column => column.id === columnId)) throw new Error('目标列已不存在。');
  const groups = groupFocusBoard(packages), group = groups.find(group => group.item.id === laneId);
  const source = group?.cards.find(({item}) => item.id === id);
  if (!source) throw new Error('只能在所属泳道内移动卡片，父子关系保持不变。');
  return moveBoardCard(packages,columns,id,columnId,beforeId);
}

export function reorderFocusColumns(columns,id,beforeId = null) {
  const result = ordered(structuredClone(columns)), index = result.findIndex(column => column.id === id);
  if (index < 0 || id === beforeId || (beforeId && !result.some(column => column.id === beforeId))) throw new Error('列插入位置无效。');
  const [column] = result.splice(index,1);
  result.splice(beforeId ? result.findIndex(item => item.id === beforeId) : result.length,0,column);
  result.forEach((item,index) => { item.order = index; });
  return result;
}

export function parseFocusTags(value) {
  const tags = value.split(/[,，\n]/).map(tag => tag.trim()).filter(Boolean);
  if (tags.length > 20 || tags.some(tag => tag.length > 40)) throw new Error('最多 20 个标签，每个标签最多 40 字。');
  if (new Set(tags).size !== tags.length) throw new Error('标签不能重复。');
  return tags;
}

const itemWidth = item => item.width ?? WIDTH;
export function resizeFocusPackage(packages,id,width) {
  if (!Number.isFinite(width) || width < MIN_WIDTH || width > MAX_WIDTH) {
    const error = new Error(`宽度需为 ${MIN_WIDTH}–${MAX_WIDTH} 像素。`);
    error.focusKey = '宽度需为 {min}–{max} 像素。'; error.focusParams = {min:MIN_WIDTH,max:MAX_WIDTH};
    throw error;
  }
  const next = structuredClone(packages), item = next.find(item => item.id === id);
  if (!item) throw new Error('工作项已不存在。');
  item.width = width;
  return next;
}

export function focusBoardLayout(packages,columns) {
  const groups = groupFocusBoard(packages);
  const labelWidth = Math.max(224,...groups.map(({item,depth}) => itemWidth(item) + Math.min(depth,8)*6 + 64));
  const columnWidths = ordered(columns).map(column => Math.max(204,...groups.flatMap(group => group.cards)
    .filter(({item}) => item.columnId === column.id)
    .map(({item,depth}) => itemWidth(item) + Math.min(depth,8)*10 + 20)));
  return {labelWidth,columnWidths,totalWidth:labelWidth + columnWidths.reduce((sum,width) => sum + width,0)};
}

export function focusCardInsertion(cards,x,y) {
  if (!cards.length) return null;
  const rows = [];
  for (const card of cards) {
    let row = rows.at(-1);
    if (!row || Math.abs(row.top-card.top) > 2) {
      row = {top:card.top,bottom:card.top+card.height,cards:[]};
      rows.push(row);
    }
    row.cards.push(card);
    row.bottom = Math.max(row.bottom,card.top+card.height);
  }
  const before = (card,axis) => ({beforeId:card.id,anchorId:card.id,after:false,axis});
  const after = (card,axis) => ({beforeId:cards[cards.findIndex(item => item.id === card.id)+1]?.id || null,anchorId:card.id,after:true,axis});
  if (y < rows[0].top) return before(cards[0],'y');
  for (const row of rows) {
    if (y < row.top) return before(row.cards[0],'y');
    if (y <= row.bottom) {
      const target = row.cards.find(card => x < card.left+card.width/2);
      return target ? before(target,'x') : after(row.cards.at(-1),'x');
    }
  }
  return after(cards.at(-1),'y');
}

export function createProjectFocus({host,getProject,listProjects,onChange,onClose,onError,onOpenStory,onOpenStoryNode,onSetPrimaryStoryNode,onTransferTrackItem,embedded=false,guardUnload=true,readOnly=false}) {
  if (!host?.ownerDocument || typeof getProject !== 'function' || typeof onChange !== 'function' && readOnly !== true) throw new TypeError('专注模式需要 host、getProject 和 onChange。');
  if (listProjects !== undefined && typeof listProjects !== 'function') throw new TypeError('listProjects 必须是只读项目列表回调。');
  if (onOpenStoryNode !== undefined && typeof onOpenStoryNode !== 'function') throw new TypeError('onOpenStoryNode 必须是节点导航回调。');
  if (onSetPrimaryStoryNode !== undefined && typeof onSetPrimaryStoryNode !== 'function') throw new TypeError('onSetPrimaryStoryNode 必须是设置主节点的回调。');
  if (onTransferTrackItem !== undefined && typeof onTransferTrackItem !== 'function') throw new TypeError('onTransferTrackItem 必须是转移事项的回调。');
  const doc = host.ownerDocument, dialog = doc.createElement(embedded ? 'div' : 'dialog'), controller = new AbortController();
  readOnly = readOnly === true;
  dialog.className = `project-focus-overlay${embedded ? ' project-focus-embedded' : ''}${readOnly ? ' is-readonly' : ''}`;
  if (readOnly) dialog.dataset.readonly = 'true';
  if (embedded) { dialog.hidden = true; dialog.setAttribute('role','region'); }
  const editHidden = readOnly ? ' hidden' : '';
  const isShown = () => embedded ? !dialog.hidden : dialog.open;
  dialog.setAttribute('data-i18n-aria-label','项目专注看板');
  dialog.setAttribute('aria-label',t('项目专注看板'));
  dialog.innerHTML = `<section class="project-focus-panel"><header class="project-focus-titlebar"><h2 class="project-focus-title">${ui('项目专注')}</h2><button type="button" class="project-focus-exit" data-focus-action="close" ${attributes('退出专注',{},['title','aria-label'])}>×</button></header><div class="project-focus-heading"><div class="project-focus-project-slot"></div><div class="project-focus-heading-actions"><button type="button" data-focus-action="add-lane"${editHidden}>${ui('＋ Sprints')}</button><button type="button" data-focus-action="columns"${editHidden}>${ui('管理列')}</button></div></div><div class="project-focus-error" role="alert" hidden></div><div class="project-focus-properties" hidden></div><div class="project-focus-scroll" tabindex="0" ${attributes('项目工作看板')}></div></section><dialog class="project-focus-item-dialog" ${attributes(readOnly ? '详情' : '编辑卡片')}></dialog>`;
  if (embedded) dialog.querySelector('.project-focus-titlebar').remove();
  const query = selector => dialog.querySelector(selector);
  const scroller = query('.project-focus-scroll'), properties = query('.project-focus-properties'), errorBox = query('.project-focus-error');
  const itemDialog = query('.project-focus-item-dialog');
  query('.project-focus-project-slot').innerHTML = `<nav class="project-focus-project-tabs" ${attributes('当前工作区的项目')}></nav><p class="project-focus-current-status" hidden></p><div class="project-focus-project-summary"></div>`;
  const projectSummary = query('.project-focus-project-summary');
  let projectId = null, summaryActive = false, draft = null, selected = null, dragging = null, dragOriginId = null, resizing = null, saving = false, destroyed = false, returnFocus = null, autosaveTimer = null, backdropPress = null;
  let primaryDrag = null, suppressStoryClick = false, viewing = null;
  const temporaryExpanded = new Set();
  const localCollapsed = new Map();
  const commentDrafts = new Map();
  const transferPicker = () => itemDialog.querySelector('.project-focus-track-transfer');
  const listen = (element,type,handler,options={}) => element.addEventListener(type,handler,{...options,signal:controller.signal});
  const report = (error,{notifyHost=true,editorOnly=false}={}) => {
    const failure = error instanceof Error ? error : new Error(String(error));
    const popupError = itemDialog.open && itemDialog.querySelector('.project-focus-dialog-error');
    const key = failure.focusKey || failure.message;
    const localized = Object.hasOwn(focusMessages,key);
    const content = localized ? ui(key,failure.focusParams) : esc(failure.message);
    if (popupError) { popupError.innerHTML = content; popupError.hidden = false; }
    if (!transferPicker()) saveStatus('未保存',true);
    if (editorOnly && popupError) return false;
    errorBox.innerHTML = content; errorBox.hidden = false;
    if (notifyHost && onError) {
      if (localized && !failure.focusKey) failure.focusKey = key;
      onError(failure);
    }
    return false;
  };
  const clearError = () => {
    errorBox.textContent = ''; errorBox.hidden = true;
    const popupError = itemDialog.querySelector('.project-focus-dialog-error');
    if (popupError) { popupError.textContent = ''; popupError.hidden = true; }
  };
  function closeEditor() {
    stopAutosave();
    rememberComments();
    if (itemDialog.open) itemDialog.close();
    itemDialog.replaceChildren();
  }
  const commentKey = (id,trackId=projectId) => JSON.stringify([trackId,id]);
  function rememberComments() {
    const session = draft?.kind === 'detail' ? draft : draft?.returnDraft;
    if (!session) return;
    const text = session.element.elements.comment.value;
    const key = commentKey(session.id);
    const edited = session.editingCommentId && session.commentEditText !== session.originalComment?.text;
    if (text || edited) commentDrafts.set(key,{text,pendingCommentId:session.pendingCommentId,editingCommentId:session.editingCommentId,commentEditText:session.commentEditText,originalComment:session.originalComment});
    else commentDrafts.delete(key);
  }
  function stopAutosave() {
    if (autosaveTimer !== null) clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
  const saveStates = {'未保存':'error','等待自动保存':'draft','尚未保存':'draft','正在保存…':'saving','已自动保存':'saved','已保存':'saved'};
  // A failed save stays red while editing continues; only a save that starts or succeeds clears it.
  let saveFailed = false;
  function saveStatus(text,failed=false) {
    if (failed) saveFailed = true;
    else if (saveStates[text] !== 'draft') saveFailed = false;
    paintSaveChip(itemDialog.querySelector('[data-focus-save-status]'),saveFailed ? 'error' : saveStates[text],saveFailed ? SAVE_FAILED : text);
  }
  function refreshLanguage() {
    if (destroyed) return;
    try {
      if (isShown() && !summaryActive && projectId !== null) {
        const columns = project().boardColumns;
        for (const element of scroller.querySelectorAll('.project-focus-count')) {
          const column = columns.find(column=>column.id === element.closest('[data-column-id]').dataset.columnId);
          if (column) element.dataset.i18nParams = JSON.stringify({name:columnLabel(column),count:Number(element.textContent)});
        }
        for (const element of properties.querySelectorAll('[data-focus-action=column-up],[data-focus-action=column-down]')) {
          const column = columns.find(column=>column.id === element.closest('[data-column-id]').dataset.columnId);
          if (column) element.dataset.i18nParams = JSON.stringify({name:columnLabel(column)});
        }
        for (const element of properties.querySelectorAll('[data-focus-action=column-color]')) {
          const swatch = PALETTE.find(swatch=>swatch.value === element.dataset.focusColor);
          if (swatch) element.dataset.i18nParams = JSON.stringify({name:t(swatch.name),color:swatch.value});
        }
      }
      for (const root of [dialog,draft?.returnDraft?.element].filter(Boolean)) {
        for (const time of root.querySelectorAll('.project-focus-comment-meta time')) {
          time.textContent = commentTime(time.dateTime);
        }
        localize(root);
      }
    } catch (error) { report(error); }
  }
  const unsubscribeLanguage = subscribe(refreshLanguage);
  controller.signal.addEventListener('abort',unsubscribeLanguage,{once:true});
  function scheduleAutosave() {
    stopAutosave();
    if (readOnly || draft?.kind !== 'detail') return;
    saveStatus('等待自动保存');
    if (draft.composing) return;
    const session = draft;
    autosaveTimer = setTimeout(()=>{
      autosaveTimer = null;
      if (draft === session && !session.composing) commitDraft(false,true);
    },500);
  }
  function project() {
    const value = getProject(projectId);
    if (!value || !Array.isArray(value.workPackages) || !Array.isArray(value.boardColumns)) throw new Error('项目已不存在或看板数据不可用，请取消编辑后退出。');
    return value;
  }
  function itemElement(id) {
    return [...scroller.querySelectorAll('[data-focus-id]')].find(element => element.dataset.focusId === id);
  }
  function focusItem(id) { itemElement(id)?.focus({preventScroll:true}); }
  function emit(payload,meta) {
    if (readOnly || saving) return false;
    saving = true;
    try {
      return afterSave(onChange(projectId,payload,meta),result=>{
        saving = false;
        if (result !== true) return report('保存未成功，当前输入已保留，请重试。');
        clearError(); return true;
      },failed);
    } catch (error) { return failed(error); }
    function failed(error) { saving = false; return report(error); }
  }
  const payload = value => ({workPackages:structuredClone(value.workPackages),boardColumns:structuredClone(value.boardColumns)});
  function tagsHtml(item) {
    return (item.tags || []).length ? `<div class="project-focus-tags">${item.tags.map(tag => `<span>${esc(tag)}</span>`).join('')}</div>` : '';
  }
  const stateKey = (item,state=focusItemState(item)) => JSON.stringify([projectId,item.id,state]);
  const storedCollapsed = item => readOnly && localCollapsed.has(JSON.stringify([projectId,item.id])) ?
    localCollapsed.get(JSON.stringify([projectId,item.id])) : item.boardCollapsed;
  const itemCollapsed = (item,state=focusItemState(item)) => (state || item.boardRole === 'lane' && storedCollapsed(item)) &&
    !temporaryExpanded.has(stateKey(item,state));
  async function setAllLanesCollapsed(collapsed,action) {
    const value = project(), stored = new Set(), temporary = [];
    for (const item of value.workPackages) {
      if (item.boardRole !== 'lane') continue;
      const state = focusItemState(item);
      if (itemCollapsed(item,state) === collapsed) continue;
      if (state || temporaryExpanded.has(stateKey(item,state))) temporary.push(stateKey(item,state));
      else stored.add(item.id);
    }
    if (!stored.size && !temporary.length) return;
    const {scrollTop,scrollLeft} = scroller;
    if (stored.size && readOnly) {
      for (const id of stored) localCollapsed.set(JSON.stringify([projectId,id]),collapsed);
    } else if (stored.size) {
      const next = payload(value);
      for (const item of next.workPackages) if (stored.has(item.id)) item.boardCollapsed = collapsed;
      if (!await emit(next)) return;
    } else clearError();
    for (const key of temporary) {
      if (collapsed) temporaryExpanded.delete(key);
      else temporaryExpanded.add(key);
    }
    if (render()) {
      scroller.scrollTop = scrollTop;
      scroller.scrollLeft = scrollLeft;
      scroller.querySelector(`[data-focus-action="${action}"]`)?.focus({preventScroll:true});
    }
  }
  function toggleState(item) {
    const key = stateKey(item);
    if (temporaryExpanded.has(key)) temporaryExpanded.delete(key);
    else temporaryExpanded.add(key);
    render(); select(item.id);
  }
  function selectItem(id) {
    const item = project().workPackages.find(item => item.id === id);
    if (item && focusItemState(item) && itemCollapsed(item)) toggleState(item);
    else select(id);
  }
  function projectChoices(value) {
    if (listProjects) {
      const projects = listProjects();
      if (!Array.isArray(projects)) throw new Error('当前工作区的项目列表不可用。');
      return projects;
    }
    const board = value || project();
    return [{id:projectId,title:board.title,subtitle:board.subtitle,status:board.status,counts:focusTrackCounts(board),board}];
  }
  function renderProjectTabs(value = project(),projects = projectChoices(value)) {
    const tabs = query('.project-focus-project-tabs');
    const scrollTop = tabs.scrollTop;
    tabs.innerHTML = `<button type="button" class="project-focus-project-tab" data-focus-action="show-track-summary" aria-current="${summaryActive}" ${attributes('所有事项概览')}>ALL</button>` + projects.map(item => {
      const completed = item.status === '已完成';
      const name = {name:item.title};
      const todo = item.counts?.todo > 0, inProgress = item.counts?.doing > 0;
      let label = {key:completed ? '切换到项目：{name}（已完成）' : '切换到项目：{name}',params:name};
      if (todo) label = {key:'{label} · 有待办工作卡',params:{label}};
      if (inProgress) label = {key:'{label} · 有进行中的工作卡',params:{label}};
      const aria = attr('aria-label',label.key,label.params);
      const title = completed ? attr('title','{name} · 已完成',name) : `title="${esc(item.title)}"`;
      const dots = (todo ? '<i class="project-focus-todo-dot" aria-hidden="true"></i>' : '') +
        (inProgress ? '<i class="project-focus-in-progress-dot" aria-hidden="true"></i>' : '');
      return `<button type="button" class="project-focus-project-tab" data-focus-action="switch-project" data-project-id="${esc(item.id)}" aria-current="${!summaryActive && item.id === projectId}" ${aria} ${title}>${dots}<span class="project-focus-project-tab-name">${esc(item.title)}</span></button>`;
    }).join('');
    const context = query('.project-focus-current-status');
    context.hidden = value?.status !== '已完成';
    context.innerHTML = ui('当前项目已完成');
    tabs.scrollTop = scrollTop;
    const active = tabs.querySelector('[aria-current="true"]');
    if (active && (active.offsetTop < tabs.scrollTop || active.offsetTop + active.offsetHeight > tabs.scrollTop + tabs.clientHeight)) tabs.scrollTop = active.offsetTop;
  }
  function renderEmptyProjects() {
    const icon = `<svg class="track-empty-icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><rect x="7" y="11" width="34" height="28" rx="5"/><path d="M7 19h34M15 27h12M15 32h8"/><circle cx="35" cy="31" r="7" class="track-empty-icon-badge"/><path d="M35 28v6M32 31h6" class="track-empty-icon-plus"/></svg>`;
    let body = `<p class="track-empty-text">${ui('track.empty.readonly')}</p>`;
    if (!readOnly) {
      const step = n => `<li><span class="track-empty-step-num" aria-hidden="true">${n}</span><span><strong>${ui(`track.empty.step${n}`)}</strong><small>${ui(`track.empty.step${n}.hint`)}</small></span></li>`;
      const button = onOpenStory ? `<button type="button" class="primary track-empty-action" data-open-story data-focus-action="open-empty-story">${ui('track.empty.open')} <span aria-hidden="true">↗</span></button>` : '';
      body = `<p class="track-empty-text">${ui('track.empty.stepsLead')}</p><ol class="track-empty-steps">${step(1)}${step(2)}${step(3)}</ol>${button}`;
    }
    return `<div class="project-view-empty track-empty${readOnly ? '' : ' is-guided'}"><div class="track-empty-inner">${icon}<h2 class="track-empty-title">${ui('track.empty.title')}</h2>${body}</div></div>`;
  }
  function renderTrackSummary(projects) {
    if (!projects.length) return `<section class="project-focus-track-summary is-empty" ${attributes('所有事项概览')}>${renderEmptyProjects()}</section>`;
    const today = localFocusDate(), captions = trackCaptions(projects);
    let cards = 0, overdue = 0;
    const entries = projects.map(track=>{
      const summary = focusTrackOverview(track.board ?? getProject(track.id),today);
      cards += summary.total;
      overdue += summary.overdue;
      return renderTrackOverviewCard(track,captions.get(track.id),summary);
    });
    const metric = (id,count,label) => `<li><strong data-summary-total="${id}">${count}</strong> ${ui(label)}</li>`;
    return `<section class="project-focus-track-summary" ${attributes('所有事项概览')}>
      <div class="project-focus-summary-intro"><h2>${ui('track.overview.title')}</h2><p>${ui('track.overview.description')}</p></div>
      <ul class="project-focus-summary-totals">
        ${metric('tracks',projects.length,projects.length === 1 ? 'track.overview.track' : 'track.overview.tracks')}
        ${metric('cards',cards,cards === 1 ? 'track.overview.card' : 'track.overview.cards')}
        ${metric('overdue',overdue,'track.overview.overdue')}
      </ul>
      <ul class="project-focus-summary-grid">${entries.join('')}</ul>
    </section>`;
  }
  function renderTrackOverviewCard(track,caption,{sprints,total,columns}) {
    const {id,title,status} = track;
    const name = [title,caption].filter(Boolean).join(' · ');
    return `<li class="project-focus-summary-card">
      <div class="project-focus-summary-card-heading">
        <div><h3>${esc(title)}</h3>${caption ? `<p class="project-focus-summary-caption" title="${esc(caption)}">${esc(caption)}</p>` : ''}</div>
        <span class="project-focus-summary-status" data-status-tone="${trackStatusTone[status]}">${ui(status)}</span>
      </div>
      <p class="project-focus-summary-card-counts">${ui(sprints === 1 ? 'track.overview.sprint.one' : 'track.overview.sprint.many',{count:sprints})} · ${ui(total === 1 ? 'track.summary.card.one' : 'track.summary.card.many',{count:total})}</p>
      ${total ? `<div class="project-focus-summary-bar" aria-hidden="true">${columns.filter(column=>column.count).map(({color,count})=>`<i style="flex:${count};background:${color}"></i>`).join('')}</div>` : ''}
      <ul class="project-focus-summary-legend">${columns.map(column=>`<li><i aria-hidden="true" style="background:${column.color}"></i><span>${columnText(column)}</span> <strong data-summary-count="${esc(column.id)}">${column.count}</strong></li>`).join('')}</ul>
      <button type="button" class="project-focus-summary-open" data-focus-action="switch-project" data-project-id="${esc(id)}" ${attr('aria-label','track.overview.openNamed',{name})}>${ui('track.overview.open')} <span aria-hidden="true">→</span></button>
    </li>`;
  }
  function storyNodeCard(node,name,canPromote=false,locked=false) {
    const color = /^#[\da-f]{6}$/i.test(node.focusColor || node.leftColor || '') ? node.focusColor || node.leftColor : '#0078D4';
    const hint = canPromote ? '拖到主节点区域，或按 Alt+向上键设为主节点' : locked ? '其他事项的主节点' : '在故事画布中查看 {name}';
    const dragAttrs = canPromote ? 'draggable="true" aria-keyshortcuts="Alt+ArrowUp"' : '';
    const storyLink = onOpenStoryNode ? `<button type="button" class="project-focus-open-story" data-focus-action="open-story-node" data-story-node-id="${esc(node.id)}" ${dragAttrs} ${attr('title',hint,{name})} ${attributes('在故事画布中查看 {name}',{name})}></button>` : '';
    return `<article class="project-focus-project-card node"${canPromote ? ` data-primary-candidate-id="${esc(node.id)}" draggable="true"` : ''} style="--left-color:${color};--accent:${color};width:${Math.min(node.width || 224,640)}px;border-left-color:${color}">
      ${node.highlighted ? `<i class="project-focus-bookmark" style="background:${/^#[\da-f]{6}$/i.test(node.highlightColor || '') ? node.highlightColor : '#FF5C39'}"></i>` : ''}
      <div class="node-main"><h3>${esc(node.title)}</h3></div>${node.subtitle ? `<div class="node-secondary">${esc(node.subtitle)}</div>` : ''}${storyLink}</article>`;
  }
  function renderProjectSummary(value) {
    const linked = value.linkedNodes, hasLinks = linked !== undefined;
    const primaryId = hasLinks ? value.primaryNodeId : projectId;
    if (hasLinks && (!Array.isArray(linked) || !linked.some(node=>node.id === primaryId))) throw new Error('事项关联节点数据不可用。');
    const names = new Map();
    for (const node of linked ?? []) {
      if (!names.has(node.title)) names.set(node.title,new Map());
      const bySubtitle = names.get(node.title), subtitle = node.subtitle || '';
      bySubtitle.set(subtitle,(bySubtitle.get(subtitle) ?? 0)+1);
    }
    const nodeName = node => {
      const bySubtitle = names.get(node.title), subtitle = node.subtitle || '';
      if (!bySubtitle || bySubtitle.size === 1 && bySubtitle.get(subtitle) === 1) return node.title;
      return [node.title,subtitle,(!subtitle || bySubtitle.get(subtitle) > 1) && node.id].filter(Boolean).join(' · ');
    };
    const primary = {...value,id:primaryId};
    const card = storyNodeCard(primary,nodeName(primary));
    if (!hasLinks) { projectSummary.innerHTML = card; return; }
    const links = linked.filter(node=>node.id !== primaryId).map(node=>
      `<li>${storyNodeCard(node,nodeName(node),!readOnly && !!onSetPrimaryStoryNode && node.canSetPrimary,!node.canSetPrimary)}</li>`
    ).join('');
    projectSummary.innerHTML = `<div class="project-focus-primary-node"><span class="project-focus-link-label project-focus-primary-label">${ui('主节点')}</span>${card}</div>
      ${links ? `<section class="project-focus-story-links" ${attributes('虚线关联')}><span class="project-focus-link-label">${ui('虚线关联')}</span><ul>${links}</ul></section>` : ''}`;
  }
  async function setPrimaryStoryNode(nodeId) {
    const trackId = projectId;
    if (readOnly || !trackId || !onSetPrimaryStoryNode || draft || resizing || saving) return false;
    try {
      const current = project();
      if (current.primaryNodeId === nodeId || !current.linkedNodes?.some(node=>node.id === nodeId && node.canSetPrimary)) return false;
      if (await onSetPrimaryStoryNode(trackId,nodeId) !== true) return report('更换主节点失败，原主节点未更改。',{notifyHost:false});
      if (!isShown() || projectId !== trackId) return true;
      const value = project();
      clearError();
      renderProjectTabs(value);
      renderProjectSummary(value);
      projectSummary.querySelector('.project-focus-open-story')?.focus();
      return true;
    } catch (error) { return report(error); }
  }
  function commentCountHtml(count) {
    return count ? `<span class="project-focus-comment-count" role="img" ${attributes('更新数：{count}',{count},['title','aria-label'])}>${count}</span>` : '';
  }
  function itemHtml(item,role,depth=0,color=null) {
    const state = focusItemState(item), collapsed = itemCollapsed(item,state), label = state === 'completed' ? '已完成' : '已过期';
    const badge = state ? `<button type="button" class="project-focus-state-label" data-focus-action="toggle-state" aria-expanded="${!collapsed}" ${attributes(`${label} · ${collapsed ? '展开查看' : '收起'}`,{},['title'])}>${ui(label)}</button>` : '';
    const date = role === 'card' ? focusCardDate(item) : null;
    const dateHtml = date ? ui(date.key,{date:date.date}) : item.date || item.endDate ? `${item.date ? esc(item.date) : ui('截至')}${item.endDate ? `${item.date ? ' → ' : ' '}${esc(item.endDate)}` : ''}` : '';
    const overdue = focusCardOverdue(item);
    return `<article class="project-focus-${role}${collapsed ? ' project-focus-collapsed' : ''}${state ? ` project-focus-${state}` : ''}${selected === item.id ? ' project-focus-selected' : ''}${role === 'card' && item.columnId === 'done' ? ' project-focus-done' : ''}" data-focus-id="${esc(item.id)}" data-focus-state="${state}"${readOnly ? ` tabindex="0" role="group" aria-label="${esc(item.name)}"` : ` draggable="true" tabindex="0" role="group" aria-keyshortcuts="${role === 'card' ? 'Alt+ArrowLeft Alt+ArrowRight ' : ''}Alt+ArrowUp Alt+ArrowDown" ${attributes(role === 'card' ? '工作卡 {name}；拖动卡片移动，Alt 加左右键换列，上下键排序' : '事项 {name}；拖动卡片移动，Alt 加上下键排序',{name:item.name})}`} style="--project-focus-depth:${Math.min(depth,8)};width:${itemWidth(item)}px${role === 'card' ? `;border-left-color:${color}` : ''}">
      <div class="project-focus-item-line"><span class="project-focus-name" data-focus-action="select"><span class="project-focus-name-text">${esc(item.name)}</span></span>${badge}<div class="project-focus-item-actions">${commentCountHtml(item.comments?.length ?? 0)}<button type="button" class="project-focus-edit-label" data-focus-action="detail"${editHidden} ${attributes('编辑 {name}',{name:item.name},['title','aria-label'])}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10.5 2.5 3 3-7.5 7.5-4 1 1-4Z M9 4l3 3"/></svg></button></div></div>
      ${collapsed ? '' : `<div class="project-focus-body">${tagsHtml(item)}${role === 'lane' && dateHtml ? `<div class="project-focus-date">${dateHtml}</div>` : ''}</div>`}
      ${role === 'card' && dateHtml ? `<div class="project-focus-date project-focus-card-date">${dateHtml}</div>` : ''}
      ${overdue ? `<div class="project-focus-card-overdue">${ui('已过期')}</div>` : ''}
      ${role === 'card' && !readOnly ? `<button type="button" class="project-focus-resize" data-focus-action="resize" role="separator" aria-orientation="vertical" ${attributes('调整 {name} 宽度',{name:item.name})} aria-valuemin="${MIN_WIDTH}" aria-valuemax="${MAX_WIDTH}" aria-valuenow="${itemWidth(item)}" ${attributes('拖动调整宽度；左右方向键微调',{},['title'])}></button>` : ''}
    </article>`;
  }
  function applyLayout(packages = project().workPackages, columns = project().boardColumns) {
    const layout = focusBoardLayout(packages,columns), board = scroller.querySelector('.project-focus-board');
    board.style.setProperty('--project-focus-label-width',`${layout.labelWidth}px`);
    board.style.setProperty('--project-focus-board-width',`${layout.totalWidth}px`);
    board.style.setProperty('--project-focus-grid-template',`${layout.labelWidth}px ${layout.columnWidths.map(width => `minmax(${width}px,1fr)`).join(' ')}`);
    board.classList.toggle('project-focus-wide-label',resizing ? resizing.wideLabel : layout.labelWidth > scroller.clientWidth * 0.65);
    for (const item of packages) {
      const element = itemElement(item.id);
      if (!element) continue;
      element.style.width = `${itemWidth(item)}px`;
      element.querySelector('.project-focus-resize')?.setAttribute('aria-valuenow',itemWidth(item));
    }
  }
  function render() {
    if (draft || saving || resizing || primaryDrag || !isShown()) return true;
    try {
      const hasBoard = !summaryActive && projectId !== null;
      query('.project-focus-heading-actions').hidden = !hasBoard;
      projectSummary.hidden = !hasBoard;
      properties.hidden = true; properties.replaceChildren(); delete properties.dataset.focusId;
      if (!hasBoard) {
        const projects = projectChoices();
        const content = summaryActive ? renderTrackSummary(projects) : renderEmptyProjects();
        renderProjectTabs(null,projects);
        scroller.innerHTML = content;
        return true;
      }
      const value = project(), columns = ordered(value.boardColumns), rawGroups = groupFocusBoard(value.workPackages);
      const byId = new Map(rawGroups.map(group => [group.item.id,group]));
      const groups = sortFocusStates(rawGroups.map(group => group.item)).map(item => byId.get(item.id));
      const colors = new Map(columns.map(column=>[column.id,focusColumnColor(column)]));
      renderProjectSummary(value);
      renderProjectTabs(value);
      scroller.style.setProperty('--project-focus-columns',columns.length);
      scroller.innerHTML = `<div class="project-focus-board"><div class="project-focus-board-header"><div class="project-focus-lane-heading">${ui('Sprints')}<div class="project-focus-lane-heading-actions"><button type="button" data-focus-action="expand-all-lanes" ${attributes('展开所有事项',{},['title','aria-label'])}>+</button><button type="button" data-focus-action="collapse-all-lanes" ${attributes('收起所有事项',{},['title','aria-label'])}>−</button></div></div>${columns.map(column => `<div class="project-focus-column" data-column-id="${esc(column.id)}"><span class="project-focus-column-name">${columnText(column)}</span></div>`).join('')}</div>
        ${groups.map(group => `<section class="project-focus-swimlane${itemCollapsed(group.item) ? ' project-focus-lane-collapsed' : ''}" data-lane-id="${esc(group.item.id)}"><div class="project-focus-lane-label"><button type="button" class="project-focus-collapse" data-focus-action="collapse" data-focus-target="${esc(group.item.id)}" aria-expanded="${!itemCollapsed(group.item)}" ${attributes(itemCollapsed(group.item) ? '展开 Sprints {name}' : '折叠 Sprints {name}',{name:group.item.name})}>${itemCollapsed(group.item) ? '▸' : '▾'}</button>${itemHtml(group.item,'lane',group.depth)}</div>${columns.map(column => {
          const entries = group.cards.filter(({item}) => item.columnId === column.id);
          const fill = colors.get(column.id);
          let contents = '';
          if (itemCollapsed(group.item)) {
            if (entries.length) contents = `<span class="project-focus-count" style="background:${fill}" ${attributes('{name} {count} 个工作卡',{name:columnLabel(column),count:entries.length})}>${entries.length}</span>`;
          } else {
            contents = `<div class="project-focus-cards">${entries.map(({item,depth}) => itemHtml(item,'card',depth,fill)).join('')}</div>${column.id === 'todo' ? `<button type="button" class="project-focus-add-card" data-focus-action="add-card"${editHidden} ${attributes('新增工作卡',{},['title','aria-label'])}>＋</button>` : ''}`;
          }
          return `<div class="project-focus-cell" data-lane-id="${esc(group.item.id)}" data-column-id="${esc(column.id)}">${contents}</div>`;
        }).join('')}</section>`).join('') || `<div class="project-focus-empty">${ui('还没有 Sprints，点击「＋ Sprints」开始。')}</div>`}</div>`;
      applyLayout(value.workPackages,columns);
      return true;
    } catch (error) { return report(error); }
  }
  function finishResize(commit) {
    const session = resizing;
    if (!session || readOnly) return true;
    resizing = null;
    dialog.classList.remove('project-focus-resizing');
    if (session.handle.hasPointerCapture(session.pointerId)) session.handle.releasePointerCapture(session.pointerId);
    if (!commit || session.width === session.originalWidth) { applyLayout(); return true; }
    try {
      const value = project(), item = value.workPackages.find(item => item.id === session.id);
      if (!item || itemWidth(item) !== session.originalWidth) {
        applyLayout();
        return report('工作项宽度刚被其他操作更新，已恢复最新尺寸，请重试。');
      }
      const next = payload(value);
      next.workPackages = resizeFocusPackage(next.workPackages,session.id,session.width);
      return afterSave(emit(next),success=>{
        render();
        if (!success) errorBox.innerHTML = `${ui('宽度未保存，已恢复原尺寸。')}${errorBox.innerHTML}`;
        return success;
      });
    } catch (error) { render(); return report(error); }
  }
  function isBackdrop(event,modal) {
    if (event.target !== modal) return false;
    if (modal === dialog) return !embedded;
    const rect = modal.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  }
  listen(dialog,'pointerdown',event => {
    if (event.button === 0) suppressStoryClick = false;
    backdropPress = event.button === 0 ? [itemDialog,dialog].find(modal=>isBackdrop(event,modal)) || null : null;
    const source = event.target.closest('.project-focus-card,.project-focus-lane');
    dragOriginId = event.button === 0 && source && !event.target.closest('button,input,textarea,select,a,[contenteditable],[role="separator"]') ? source.dataset.focusId : null;
    const handle = event.target.closest('.project-focus-card > .project-focus-resize');
    if (readOnly || !handle || event.button !== 0 || resizing) return;
    event.preventDefault(); event.stopPropagation();
    if (commitDraft(false) !== true) return;
    try {
      const id = handle.closest('[data-focus-id]').dataset.focusId;
      const item = project().workPackages.find(item => item.id === id);
      if (!item) return report('工作项已不存在。');
      select(id);
      resizing = {id,handle,pointerId:event.pointerId,startX:event.clientX,startScroll:scroller.scrollLeft,originalWidth:itemWidth(item),width:itemWidth(item),wideLabel:scroller.querySelector('.project-focus-board').classList.contains('project-focus-wide-label')};
      handle.setPointerCapture(event.pointerId);
      handle.focus({preventScroll:true});
      dialog.classList.add('project-focus-resizing');
      clearError();
    } catch (error) { resizing = null; report(error); }
  });
  listen(dialog,'pointermove',event => {
    if (!resizing || resizing.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    resizing.width = Math.round(Math.max(MIN_WIDTH,Math.min(MAX_WIDTH,resizing.originalWidth + event.clientX - resizing.startX + scroller.scrollLeft - resizing.startScroll)));
    try { applyLayout(resizeFocusPackage(project().workPackages,resizing.id,resizing.width)); }
    catch (error) { finishResize(false); report(error); }
  });
  listen(dialog,'pointerup',event => {
    if (!resizing || resizing.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation(); finishResize(true);
  });
  for (const type of ['pointercancel','lostpointercapture']) listen(dialog,type,event => {
    if (type === 'pointercancel') { backdropPress = null; dragOriginId = null; }
    if (resizing?.pointerId === event.pointerId) finishResize(false);
  });
  function refreshLayout() {
    if (isShown() && !summaryActive && projectId !== null && !draft && !resizing) {
      try { applyLayout(); } catch (error) { report(error); }
    }
  }
  listen(doc.defaultView,'resize',refreshLayout);
  if (embedded) {
    const observer = new doc.defaultView.ResizeObserver(refreshLayout);
    observer.observe(host);
    controller.signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
  }
  function cancelDraft() {
    stopAutosave();
    if (draft?.kind === 'delete' && draft.returnDraft) {
      draft = draft.returnDraft;
      itemDialog.replaceChildren(draft.element);
      clearError(); scheduleAutosave();
      draft.element.querySelector('[name=name]')?.focus({preventScroll:true});
      return;
    }
    const id = draft?.id; draft = null; closeEditor(); clearError(); render(); focusItem(id);
  }
  function requestEditorClose() {
    if (!saving && draft?.kind === 'detail' && !draft.composing && !draft.element.elements.name.value.trim()) {
      if (draft.isNew) commentDrafts.delete(commentKey(draft.id));
      cancelDraft();
      return;
    }
    return commitDraft();
  }
  function renderComments() {
    if (draft?.kind !== 'detail') return;
    const history = draft.element.querySelector('.project-focus-comment-history');
    history.innerHTML = sortFocusComments(draft.comments).map(comment => `<article class="project-focus-comment" data-comment-id="${esc(comment.id)}"><div class="project-focus-comment-meta"><time datetime="${esc(comment.createdAt)}">${esc(commentTime(comment.createdAt))}</time><button type="button" data-focus-action="edit-comment" data-comment-id="${esc(comment.id)}" ${attributes('编辑更新')}>${ui('编辑')}</button></div>${draft.editingCommentId === comment.id ? `<textarea class="project-focus-comment-edit" maxlength="10000" ${attributes('编辑更新内容')}>${esc(draft.commentEditText)}</textarea><div class="project-focus-update-actions"><button type="button" data-focus-action="save-comment">${ui('提交')}</button><button type="button" data-focus-action="cancel-comment">${ui('取消')}</button></div>` : `<p>${esc(comment.text)}</p>`}</article>`).join('') || `<p class="project-focus-comments-empty">${ui('暂无更新')}</p>`;
    const actions = itemElement(draft.id)?.querySelector('.project-focus-item-actions');
    const badge = actions?.querySelector('.project-focus-comment-count');
    if (actions && Number(badge?.textContent ?? 0) !== draft.comments.length) {
      badge?.remove();
      actions.insertAdjacentHTML('afterbegin',commentCountHtml(draft.comments.length));
    }
  }
  async function stageComment(edit=false) {
    if (readOnly || draft?.kind !== 'detail') return false;
    if (draft.composing) return report('请先完成中文选字。');
    try {
      const session = draft;
      if (session.isNew) {
        if (!await commitDraft(false,true,false)) return false;
        if (session.isNew) return report('请先填写标题后提交更新。');
      }
      const next = payload(project()), item = next.workPackages.find(item=>item.id === session.id);
      if (!item) return report('工作项已不存在，更新未提交。');
      const input = session.element.elements.comment;
      const text = edit ? session.commentEditText : input.value;
      const id = edit ? session.editingCommentId : session.pendingCommentId ||= crypto.randomUUID();
      if (edit) {
        const current = (item.comments || []).find(comment=>comment.id === id);
        if (!current || JSON.stringify(current) !== JSON.stringify(session.originalComment)) return report('这条更新已被其他操作修改，编辑内容已保留，请重新查看后提交。');
      }
      const comments = updateFocusComment(item.comments || [],id,text);
      if (JSON.stringify(comments) !== JSON.stringify(item.comments || [])) {
        item.comments = comments;
        if (!await emit(next)) return false;
      }
      session.comments = structuredClone(comments);
      session.original.comments = structuredClone(comments);
      if (edit) { session.editingCommentId = null; session.commentEditText = ''; session.originalComment = null; }
      else { input.value = ''; session.pendingCommentId = null; }
      rememberComments();
      renderComments(); clearError(); return true;
    } catch (error) { return report(error); }
  }
  function commitDraft(redraw=true,keepOpen=false,allowTyping=keepOpen) {
    if (readOnly) return true;
    if (saving) return false;
    stopAutosave();
    if (!draft) return true;
    if (draft.kind === 'delete') { cancelDraft(); return draft ? commitDraft(redraw,keepOpen) : true; }
    if (draft.composing) return report('请先完成中文选字。');
    const session = draft;
    if (session.kind === 'detail' && session.isNew && session.initialFields.every(([name,value])=>{
      const input = session.element.elements.namedItem(name);
      return input.value === value && !input.validity.badInput;
    })) {
      clearError(); saveStatus('尚未保存');
      if (!keepOpen) {
        commentDrafts.delete(commentKey(session.id)); draft = null; closeEditor();
        if (redraw) render();
      }
      return true;
    }
    try {
      const value = project(), next = payload(value);
      if (session.kind === 'column') {
        const name = session.element.querySelector('[name="name"]').value.trim();
        const color = focusColumnColor({id:session.id,color:session.element.querySelector('[name="color"]').value});
        if (!name || name.length > 40) return report('列名称需为 1–40 字。');
        if (session.isNew && next.boardColumns.length >= 12) return report('最多 12 列。');
        const column = next.boardColumns.find(column => column.id === session.id);
        if (!session.isNew && !column) return report('列已不存在，请取消草稿。');
        if (column && column.name !== session.original.name && name !== column.name) return report('列名称已被其他操作更新，请取消后重新编辑。');
        if (column && focusColumnColor(column) !== focusColumnColor(session.original) && color !== focusColumnColor(column)) return report('列颜色已被其他操作更新，草稿已保留，请取消后重新编辑。');
        if (session.isNew) next.boardColumns.push({id:session.id,name,color,order:Math.max(-1,...next.boardColumns.map(column => column.order))+1});
        else Object.assign(column,{name,color});
      } else {
        const item = session.isNew ? structuredClone(session.original) : next.workPackages.find(item => item.id === session.id);
        if (!item) return report('工作项已被移除，草稿仍保留，请按 Esc 取消。');
        const fields = ['name','detail','date','endDate','tags'];
        const updates = {};
        for (const field of fields) {
          const input = session.element.querySelector(`[name="${field}"]`);
          if (!input.checkValidity()) { if (!keepOpen) input.reportValidity(); return report('请检查输入格式。'); }
          updates[field] = field === 'tags' ? parseFocusTags(input.value) : input.value;
        }
        updates.name = updates.name.trim();
        if (!updates.name || updates.name.length > 100 || updates.detail.length > 10000) {
          return report('名称不能为空且最多 100 字，内容最多 10000 字。',{editorOnly:true});
        }
        const start = parseFocusDate(updates.date ?? item.date), end = parseFocusDate(updates.endDate ?? item.endDate);
        if (start !== null && end !== null && end < start) return report('结束日期不能早于开始日期。');
        if (item.boardRole === 'lane') {
          fields.push('progress');
          updates.progress = session.progressTouched && session.element.elements.progress ? session.element.elements.progress.value : storedProgress(session.original);
          if (!WORK_PROGRESS.includes(updates.progress)) return report('请选择有效的进度。');
          updates.completed = updates.progress === 'completed';
        }
        for (const field of fields) {
          const current = field === 'progress' ? storedProgress(item) : item[field] ?? (field === 'comments' ? [] : '');
          const original = field === 'progress' ? storedProgress(session.original) : session.original[field] ?? (field === 'comments' ? [] : '');
          if (!session.isNew && JSON.stringify(current) !== JSON.stringify(original) && JSON.stringify(updates[field]) !== JSON.stringify(current)) return report('此工作项刚被其他操作更新，草稿已保留；请取消后查看最新内容。');
        }
        const changed = JSON.stringify(item) !== JSON.stringify({...item,...updates});
        Object.assign(item,updates);
        if (!session.isNew && !changed) {
          clearError(); saveStatus('已自动保存');
          if (!keepOpen) { rememberComments(); draft = null; closeEditor(); if (redraw) { render(); focusItem(session.id); } }
          return true;
        }
        if (session.isNew) {
          if (item.parentId && !next.workPackages.some(parent => parent.id === item.parentId)) return report('上级 Sprints 已被移除。');
          item.order = Math.max(-1,...next.workPackages.filter(peer => peer.parentId === item.parentId).map(peer => peer.order))+1;
          next.workPackages.push(item);
        }
      }
      const inputs = allowTyping ? [...session.element.elements].filter(input=>input.name&&input.name!=='comment').map(input=>[input,input.value]) : [];
      saveStatus('正在保存…');
      return afterSave(emit(next,session.kind === 'detail' ? {historyGroup:session.historyGroup,allowTyping} : undefined),saved=>{
        if (!saved) return false;
        if (keepOpen) {
          session.original = structuredClone(project().workPackages.find(item=>item.id === session.id));
          session.isNew = false;
          session.comments = structuredClone(session.original.comments || []);
          if (!session.editingCommentId && !session.element.querySelector('.project-focus-comment-history').contains(doc.activeElement)) renderComments();
          const header = session.element.querySelector('.project-focus-editor-icons');
          if (header && !header.querySelector('[data-focus-action=delete]')) header.insertAdjacentHTML('afterbegin',`${transferButton(session.original)}${trashButton()}`);
          clearError();
          if (inputs.some(([input,value])=>input.value!==value || input.validity?.badInput) || session.composing) scheduleAutosave();
          else saveStatus('已自动保存');
          return true;
        }
        rememberComments(); draft = null; closeEditor(); clearError();
        if (redraw) { render(); focusItem(session.id); }
        return true;
      });
    } catch (error) { return report(error); }
  }
  function trashButton() {
    return `<button type="button" class="project-focus-editor-icon project-focus-trash" data-focus-action="delete" ${attributes('删除卡片',{},['title','aria-label'])}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.5 6.5v4.5M9.5 6.5v4.5"/></svg></button>`;
  }
  function transferButton(item) {
    if (item.boardRole !== 'lane' || !onTransferTrackItem) return '';
    return `<button type="button" class="project-focus-editor-icon" data-focus-action="transfer-track-item" ${attributes('转移到其他事项看板',{},['title','aria-label'])}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8h11m-4-4 4 4-4 4"/></svg></button>`;
  }
  async function beginTrackTransfer() {
    if (readOnly || !onTransferTrackItem || draft?.kind !== 'detail' || draft.isNew || draft.original.boardRole !== 'lane' || transferPicker()) return;
    if (!await commitDraft(false,true,false)) return;
    try {
      const tracks = projectChoices(), captions = trackCaptions(tracks);
      const choices = tracks.map(track=>{
        const current = track.id === projectId;
        const subtitle = captions.get(track.id);
        return `<li><button type="button" data-focus-action="transfer-track-item-to" data-target-track-id="${esc(track.id)}"${current ? ' disabled' : ''}>
          <span class="project-focus-transfer-name"><strong>${esc(track.title)}</strong>${subtitle ? `<small>${esc(subtitle)}</small>` : ''}</span>
          ${current || track.status === '已完成' ? `<span class="project-focus-transfer-status">${ui(current ? '当前事项看板' : '已完成')}</span>` : ''}</button></li>`;
      }).join('');
      const scrollTop = itemDialog.scrollTop;
      itemDialog.insertAdjacentHTML('afterbegin',`<section class="project-focus-track-transfer" data-return-scroll="${scrollTop}" ${attributes('选择目标事项看板')}>
        <header><h3>${ui('选择目标事项看板')}</h3><button type="button" data-focus-action="cancel-track-transfer">${ui('取消')}</button></header>
        <div class="project-focus-dialog-error" role="alert" hidden></div>${choices ? `<ul>${choices}</ul>` : ''}
        ${tracks.some(track=>track.id !== projectId) ? '' : `<p>${ui('没有其他事项看板可供转移。')}</p>`}</section>`);
      draft.element.hidden = true;
      itemDialog.scrollTop = 0;
      transferPicker().querySelector('[data-focus-action="cancel-track-transfer"]').focus();
    } catch (error) { report(error); }
  }
  function cancelTrackTransfer() {
    const picker = transferPicker();
    if (!picker || draft?.kind !== 'detail') return;
    const scrollTop = Number(picker.dataset.returnScroll);
    picker.remove();
    draft.element.hidden = false;
    clearError();
    itemDialog.scrollTop = scrollTop;
    draft.element.querySelector('[data-focus-action="transfer-track-item"]')?.focus({preventScroll:true});
  }
  async function transferTrackItem(targetTrackId) {
    if (readOnly || !transferPicker() || !onTransferTrackItem || draft?.kind !== 'detail' || draft.isNew || draft.original.boardRole !== 'lane') return;
    const sourceTrackId = projectId, itemId = draft.id;
    try {
      const value = project();
      if (sourceTrackId === targetTrackId || !projectChoices(value).some(track=>track.id === targetTrackId)) return report('目标事项看板已不可用。');
      rememberComments();
      const transfers = [];
      for (const id of boardLaneSubtreeIds(value.workPackages,itemId)) {
        const from = commentKey(id,sourceTrackId), to = commentKey(id,targetTrackId);
        if (commentDrafts.has(to)) return report('目标事项看板有冲突的更新草稿，请先处理再转移。');
        if (commentDrafts.has(from)) transfers.push({from,to});
      }
      if (await onTransferTrackItem(sourceTrackId,itemId,targetTrackId) !== true) return report('事项未转移，内容和草稿均已保留。',{notifyHost:false});
      for (const {from,to} of transfers) {
        commentDrafts.set(to,commentDrafts.get(from));
        commentDrafts.delete(from);
      }
      draft = null;
      closeEditor();
      if (!await open(targetTrackId)) return false;
      select(itemId);
      itemElement(itemId)?.scrollIntoView({block:'nearest',inline:'nearest'});
      focusItem(itemId);
      return true;
    } catch (error) { return report(error); }
  }
  function dateField(item,name,historyGroup) {
    const start = name === 'date', label = start ? '开始（可选）' : '结束（可选）';
    const min = start ? '0001-01-01' : item.date || '0001-01-01';
    const id = `focus-${historyGroup}-${name}`;
    const input = `<input type="date" id="${id}" name="${name}" ${attributes(label)} min="${esc(min)}" max="9999-12-31" value="${esc(item[name])}">`;
    return `<label for="${id}">${ui(label)}</label><div class="project-focus-date-control">${input}<button type="button" class="project-focus-clear-date" data-focus-action="clear-date" data-date-field="${name}" ${attributes(start ? '清空开始日期' : '清空结束日期',{},['title','aria-label'])}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.3 9.8a.65.65 0 0 1 0-.9l5.1-5.1a.9.9 0 0 1 1.3 0l2.8 2.8a.9.9 0 0 1 0 1.3L8 12.4H5.9zM5.9 6.3l4 4M8 12.4h5"/></svg></button></div>`;
  }
  async function beginEdit(id,newRole=null,parentId=null) {
    if (readOnly) return false;
    if (!await commitDraft()) return false;
    try {
      const value = project();
      if (newRole && value.workPackages.length >= 100) return report('每个项目最多 100 个工作项。');
      const item = newRole ? {id:crypto.randomUUID(),name:'',detail:'',date:'',endDate:'',parentId,progress:'auto',completed:false,comments:[],order:0,expanded:false,width:newRole === 'card' ? MIN_WIDTH : 224,boardRole:newRole,columnId:'todo',tags:[],boardCollapsed:false} : value.workPackages.find(item => item.id === id);
      if (!item) return report('工作项已不存在。');
      properties.hidden = true;
      const progress = focusItemState(item) || 'in-progress';
      const historyGroup = crypto.randomUUID();
      itemDialog.innerHTML = `<form class="project-focus-detail-form">
        <header class="project-focus-form-head"><strong>${ui(item.boardRole === 'lane' ? newRole ? '新增Sprints' : '编辑Sprints' : newRole ? '新增工作卡' : '编辑工作卡')}</strong>${saveChip('project-focus-save-chip','data-focus-save-status')}<div class="project-focus-editor-icons">${newRole ? '' : `${transferButton(item)}${trashButton()}`}<button type="button" class="project-focus-editor-icon" data-focus-action="editor-close" ${attributes('关闭编辑',{},['title','aria-label'])}>${CLOSE_ICON}</button></div></header>
        <div class="project-focus-dialog-error" role="alert" hidden></div>
        <div class="project-focus-editor-left">
        <label class="project-focus-title-field">${ui('标题')}<input name="name" maxlength="100" ${attributes('标题',{},['aria-label','placeholder'])} value="${esc(item.name)}"></label>
        <label>${ui('标签')}<input name="tags" ${attributes('标签')} value="${esc((item.tags || []).join(', '))}" ${attributes('多个标签，逗号分隔',{},['placeholder'])}><span class="project-focus-tag-editor"></span></label>
        <div class="project-focus-editor-meta${item.boardRole === 'card' ? ' project-focus-card-meta' : ''}"><div class="project-focus-date-fields">${['date','endDate'].map(name=>`<div class="project-focus-date-field">${dateField(item,name,historyGroup)}</div>`).join('')}</div>${item.boardRole === 'lane' ? `<label>${ui('进度')}<select name="progress" ${attributes('进度')}>${[['in-progress','进行中'],['overdue','已过期'],['completed','已完成']].map(([value,label])=>`<option value="${value}" data-i18n="${label}"${value === progress ? ' selected' : ''}>${esc(t(label))}</option>`).join('')}</select></label>` : ''}</div>
        <label>${ui('详情')}<textarea name="detail" maxlength="10000" rows="10" ${attributes('详情')}>${esc(item.detail)}</textarea></label>
        </div><div class="project-focus-editor-right">
        <section class="project-focus-comment-composer"><label>${ui('更新')}<textarea name="comment" maxlength="10000" rows="2" ${attributes('新增更新')}></textarea></label><div><button type="button" data-focus-action="add-comment">${ui('提交')}</button></div></section>
        <section class="project-focus-comments" ${attributes('更新记录')}><h4>${ui('更新记录')}</h4><div class="project-focus-comment-history"></div></section>
        </div>
      </form>`;
      const element = itemDialog.querySelector('form');
      saveFailed = false;
      saveStatus(newRole ? '尚未保存' : '已保存');
      draft = {kind:'detail',id:item.id,original:structuredClone(item),isNew:!!newRole,element,composing:false,comments:structuredClone(item.comments || []),progressTouched:false,editingCommentId:null,commentEditText:'',pendingCommentId:null,originalComment:null,historyGroup};
      draft.initialFields = [...element.elements].filter(input=>input.name).map(input=>[input.name,input.value]);
      const retained = commentDrafts.get(commentKey(item.id));
      if (retained) { Object.assign(draft,retained); element.elements.comment.value = retained.text; }
      refreshTagEditor(); renderComments(); itemDialog.showModal();
      clearError(); element.querySelector('[name="name"]').focus({preventScroll:true}); return true;
    } catch (error) { return report(error); }
  }
  function closeViewer(refocus=true) {
    const id = viewing;
    viewing = null;
    if (itemDialog.open) itemDialog.close();
    itemDialog.replaceChildren();
    if (refocus && id) focusItem(id);
  }
  function beginView(id) {
    try {
      const item = project().workPackages.find(item => item.id === id);
      if (!item) return report('工作项已不存在。');
      select(id);
      const state = focusItemState(item);
      const progress = state === 'completed' ? '已完成' : state === 'overdue' ? '已过期' : '进行中';
      const meta = [['date','开始日期'],['endDate','结束日期']].filter(([name])=>item[name]).map(([name,label])=>`<div><dt>${ui(label)}</dt><dd>${esc(item[name])}</dd></div>`).join('') +
        (item.boardRole === 'lane' ? `<div><dt>${ui('进度')}</dt><dd>${ui(progress)}</dd></div>` : '');
      const comments = (Array.isArray(item.comments) ? [...item.comments] : []).sort((a,b)=>String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
      const history = comments.map(comment => `<article class="project-focus-comment" data-comment-id="${esc(comment.id)}"><div class="project-focus-comment-meta">${comment.createdAt ? `<time datetime="${esc(comment.createdAt)}">${esc(commentTime(comment.createdAt))}</time>` : ''}</div><p>${esc(comment.text)}</p></article>`).join('') || `<p class="project-focus-comments-empty">${ui('暂无更新')}</p>`;
      itemDialog.innerHTML = `<div class="project-focus-detail-form project-focus-detail-view">
        <header class="project-focus-form-head"><strong>${ui('详情')}</strong><span class="project-focus-readonly-badge">${ui('只读')}</span><div class="project-focus-editor-icons"><button type="button" class="project-focus-editor-icon" data-focus-action="editor-close" ${attributes('关闭详情',{},['title','aria-label'])}>${CLOSE_ICON}</button></div></header>
        <div class="project-focus-dialog-error" role="alert" hidden></div>
        <div class="project-focus-editor-left">
        <h3 class="project-focus-view-title">${esc(item.name)}</h3>
        ${tagsHtml(item)}
        ${meta ? `<dl class="project-focus-view-meta">${meta}</dl>` : ''}
        <section class="project-focus-view-detail"><h4>${ui('详情')}</h4><p class="project-focus-detail-text">${esc(item.detail)}</p></section>
        </div><div class="project-focus-editor-right">
        <section class="project-focus-comments" ${attributes('更新记录')}><h4>${ui('更新记录')}</h4><div class="project-focus-comment-history">${history}</div></section>
        </div>
      </div>`;
      viewing = id;
      if (!itemDialog.open) itemDialog.showModal();
      itemDialog.querySelector('[data-focus-action="editor-close"]').focus({preventScroll:true});
      return true;
    } catch (error) { return report(error); }
  }
  function showColumns() {
    if (readOnly) return;
    const value = project();
    properties.hidden = false;
    properties.innerHTML = `<div class="project-focus-column-manager">${ordered(value.boardColumns).map(column => `<div data-column-id="${esc(column.id)}"><strong>${columnText(column)}</strong><button type="button" data-focus-action="column-up" ${attributes('前移 {name}',{name:columnLabel(column)})}>←</button><button type="button" data-focus-action="column-down" ${attributes('后移 {name}',{name:columnLabel(column)})}>→</button><button type="button" data-focus-action="rename-column">${ui('改名 / 配色')}</button>${DEFAULT_COLUMNS.includes(column.id) ? '' : `<button type="button" data-focus-action="delete-column">${ui('删除空列')}</button>`}</div>`).join('')}<button type="button" data-focus-action="add-column">${ui('＋ 自定义列')}</button><button type="button" data-focus-action="dismiss">${ui('收起')}</button></div>`;
  }
  function beginColumn(id=null) {
    if (readOnly) return;
    const original = id ? project().boardColumns.find(column => column.id === id) : {id:crypto.randomUUID(),name:''};
    properties.hidden = false;
    const color = focusColumnColor(original);
    properties.innerHTML = `<form class="project-focus-column-form"><label>${ui('列名称')}<input name="name" maxlength="40" ${attributes('列名称')} value="${esc(original.name)}"></label><fieldset class="project-focus-color-picker"><legend>${ui('列颜色')}</legend><input type="hidden" name="color" value="${color}"><span class="project-focus-current-color" style="background:${color}" ${attributes('当前列颜色 {color}',{color})}></span><div class="project-focus-palette" role="group" ${attributes('列颜色色卡')}>${[...PALETTE].sort((a,b)=>a.row-b.row||a.column-b.column).map(swatch=>`<button type="button" data-focus-action="column-color" data-focus-color="${swatch.value}" aria-pressed="${color === swatch.value}" ${attributes('{name} {color}',{name:t(swatch.name),color:swatch.value},['aria-label','title'])} style="background:${swatch.value};color:${swatch.rgb[0]*.299+swatch.rgb[1]*.587+swatch.rgb[2]*.114>155?'#263b30':'#FFFFFF'}"><span>✓</span></button>`).join('')}</div></fieldset><div class="project-focus-column-form-actions"><button type="submit">${ui('保存列')}</button><button type="button" data-focus-action="cancel">${ui('取消')}</button></div></form>`;
    draft = {kind:'column',id:original.id,isNew:!id,original:structuredClone(original),element:properties.querySelector('form')};
    draft.element.querySelector('input').focus();
  }
  function confirmDelete(id,returnDraft=null) {
    if (readOnly) return false;
    stopAutosave();
    const value = project(), item = value.workPackages.find(item => item.id === id);
    if (!item) return report('工作项已不存在。');
    const removed = new Set([id]);
    let size;
    do { size = removed.size; value.workPackages.forEach(item => { if (removed.has(item.parentId)) removed.add(item.id); }); } while (size !== removed.size);
    itemDialog.innerHTML = `<div class="project-focus-delete-confirm"><div class="project-focus-dialog-error" role="alert" hidden></div><p>${ui(removed.size > 1 ? '删除「{name}」及 {count} 个后代工作项？' : '删除「{name}」？',{name:item.name,count:removed.size-1})}</p><button type="button" data-focus-action="confirm-delete">${ui('确认删除')}</button><button type="button" data-focus-action="cancel">${ui('取消')}</button></div>`;
    draft = {kind:'delete',id,element:itemDialog,returnDraft};
    if (!itemDialog.open) itemDialog.showModal();
    itemDialog.querySelector('[data-focus-action="cancel"]').focus();
  }
  function close() {
    if (!isShown()) return true;
    return afterSave(finishResize(true),resized=>resized&&afterSave(commitDraft(false),saved=>{
      if (!saved) return false;
      if (viewing) closeViewer(false);
      if (commentDrafts.size && !doc.defaultView.confirm(t(embedded ? '有未提交的更新。离开事项将丢弃这些草稿，仍要离开吗？' : '有未提交的更新。退出专注将丢弃这些草稿，仍要退出吗？'))) return false;
      commentDrafts.clear();
      clearPrimaryDrag();
      const previous = projectId;
      if (embedded) dialog.hidden = true;
      else dialog.close();
      projectId = null; summaryActive = false; dragging = null; temporaryExpanded.clear();
      if (returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
      returnFocus = null; onClose?.(previous); return true;
    }));
  }
  function open(id,{summary=false}={}) {
    if (destroyed) return false;
    if (isShown() && summaryActive === summary && projectId === id) return draft || resizing ? true : render();
    return afterSave(!resizing||finishResize(true),resized=>resized&&afterSave(!isShown()||commitDraft(),saved=>saved&&show()));
    function show() {
      try {
        if (summary) {
          if (!listProjects || id !== null) return report('项目看板数据不可用。');
        } else if (id === null) {
          if (!listProjects || projectChoices().length) return report('项目看板数据不可用。');
        } else {
          const value = getProject(id);
          if (!value?.boardColumns) return report('项目看板数据不可用。');
          if (listProjects && !projectChoices().some(item => item.id === id)) return report('该项目不在当前工作区的项目列表中。');
          groupFocusBoard(value.workPackages);
        }
        if (!host.isConnected) return report('看板 host 必须连接到页面。');
        if (!dialog.isConnected) host.append(dialog);
        clearPrimaryDrag();
        if (viewing) closeViewer(false);
        const wasOpen = isShown();
        if (!wasOpen) {
          returnFocus = doc.activeElement;
          if (embedded) dialog.hidden = false;
          else dialog.showModal();
        }
        if (projectId !== id || summaryActive) { selected = null; scroller.scrollTop = 0; scroller.scrollLeft = 0; }
        projectId = id; summaryActive = summary; dragging = null; clearError();
        if (!render()) return false;
        (wasOpen || embedded ? query('.project-focus-project-tab[aria-current="true"]') : query('[data-focus-action="close"]'))?.focus({preventScroll:true});
        return true;
      } catch (error) { return report(error); }
    }
  }
  async function showTrackSummary() {
    if (summaryActive || !await finishResize(true) || !await commitDraft(false)) return;
    if (viewing) closeViewer(false);
    clearPrimaryDrag();
    summaryActive = true;
    clearError();
    if (render()) {
      scroller.scrollTop = scroller.scrollLeft = 0;
      query('[data-focus-action="show-track-summary"]').focus({preventScroll:true});
    } else summaryActive = false;
  }
  function select(id) {
    selected = id;
    scroller.querySelectorAll('[data-focus-id]').forEach(element => element.classList.toggle('project-focus-selected',element.dataset.focusId === id));
  }
  function revealWorkCard(trackId,cardId) {
    if (!isShown() || summaryActive || projectId !== trackId || draft || resizing || saving) return false;
    const group = groupFocusBoard(project().workPackages).find(({cards}) => cards.some(({item}) => item.id === cardId));
    if (!group) return false;
    if (itemCollapsed(group.item)) {
      temporaryExpanded.add(stateKey(group.item));
      if (!render()) return false;
    }
    const card = itemElement(cardId);
    if (!card) return false;
    select(cardId);
    card.focus({preventScroll:true});
    const row = card.closest('.project-focus-swimlane'), label = row.querySelector('.project-focus-lane-label');
    const sticky = doc.defaultView.getComputedStyle(label).position === 'sticky' ? label.offsetWidth : 0;
    const top = scroller.querySelector('.project-focus-board-header').offsetHeight;
    const view = scroller.getBoundingClientRect(), bounds = card.getBoundingClientRect();
    scroller.scrollLeft += bounds.left-view.left-sticky-8;
    scroller.scrollTop += bounds.top-view.top-top-8;
    return true;
  }
  function refreshTagEditor() {
    if (draft?.kind !== 'detail') return;
    const values = draft.element.elements.tags.value.split(/[,，\n]/).map(value => value.trim()).filter(Boolean);
    draft.element.querySelector('.project-focus-tag-editor').innerHTML = values.map((value,index) => `<button type="button" data-focus-action="remove-tag" data-tag-index="${index}" ${attributes('移除标签 {name}',{name:value})}>${esc(value)} ×</button>`).join('');
  }
  listen(dialog,'click',async event => {
    event.stopPropagation();
    const pressedBackdrop = backdropPress;
    backdropPress = null;
    const button = event.target.closest('[data-focus-action]'), action = button?.dataset.focusAction;
    const id = button?.dataset.focusTarget || button?.closest('[data-focus-id]')?.dataset.focusId;
    const columnId = button?.closest('[data-column-id]')?.dataset.columnId;
    if (action === 'switch-project') { open(button.dataset.projectId); return; }
    if (action === 'show-track-summary') { showTrackSummary(); return; }
    if (action === 'open-empty-story') { onOpenStory?.(); return; }
    if (action === 'open-story-node') {
      if (projectId !== null && (!suppressStoryClick || event.detail === 0)) onOpenStoryNode?.(button.dataset.storyNodeId);
      return;
    }
    if (event.target.closest('.project-focus-story-links')) return;
    if (readOnly) { readOnlyClick(event,button,action,id,pressedBackdrop); return; }
    if (action === 'transfer-track-item') { beginTrackTransfer(); return; }
    if (action === 'cancel-track-transfer') { cancelTrackTransfer(); return; }
    if (action === 'transfer-track-item-to') { transferTrackItem(button.dataset.targetTrackId); return; }
    if (transferPicker()?.contains(event.target)) return;
    if (action === 'cancel') { cancelDraft(); return; }
    if (action === 'editor-close') { requestEditorClose(); return; }
    if (event.target === itemDialog) {
      if (pressedBackdrop === itemDialog && isBackdrop(event,itemDialog)) {
        if (transferPicker()) cancelTrackTransfer();
        else requestEditorClose();
      }
      return;
    }
    if (draft?.kind === 'detail') {
      if (action === 'delete') { confirmDelete(draft.id,draft); return; }
      if (action === 'clear-date') {
        if (draft.composing) return report('请先完成中文选字。');
        const field = draft.element.elements.namedItem(button.dataset.dateField);
        if (field?.type === 'date' && (field.value || field.validity.badInput)) {
          field.value = '';
          for (const type of ['input','change']) field.dispatchEvent(new Event(type,{bubbles:true}));
        }
        return;
      }
      if (action === 'add-comment') { stageComment(); return; }
      if (action === 'save-comment') { stageComment(true); return; }
      if (action === 'edit-comment') {
        if (draft.editingCommentId && draft.editingCommentId !== button.dataset.commentId) return report('请先提交或取消当前更新的编辑。');
        if (draft.editingCommentId === button.dataset.commentId) { draft.element.querySelector('.project-focus-comment-edit').focus(); return; }
        const comment = draft.comments.find(comment=>comment.id === button.dataset.commentId);
        if (!comment) return report('这条更新已不存在。');
        draft.editingCommentId = comment.id; draft.commentEditText = comment.text; draft.originalComment = structuredClone(comment);
        renderComments(); draft.element.querySelector('.project-focus-comment-edit').focus(); return;
      }
      if (action === 'cancel-comment') { draft.editingCommentId = null; draft.commentEditText = ''; draft.originalComment = null; rememberComments(); renderComments(); return; }
    }
    if (action === 'column-color' && draft?.kind === 'column') {
      draft.element.elements.color.value = focusColumnColor({id:draft.id,color:button.dataset.focusColor});
      const current = draft.element.querySelector('.project-focus-current-color');
      current.style.background = draft.element.elements.color.value;
      current.dataset.i18nParams = JSON.stringify({color:draft.element.elements.color.value});
      localize(current);
      draft.element.querySelectorAll('[data-focus-action=column-color]').forEach(element=>element.setAttribute('aria-pressed',element === button));
      clearError(); return;
    }
    if (action === 'resize') return;
    if (action === 'remove-tag' && draft?.kind === 'detail') {
      const input = draft.element.elements.tags;
      const values = input.value.split(/[,，\n]/).map(value => value.trim()).filter(Boolean);
      values.splice(Number(button.dataset.tagIndex),1);
      input.value = values.join(', ');
      clearError(); refreshTagEditor(); scheduleAutosave(); input.focus({preventScroll:true}); return;
    }
    if (action === 'close') { close(); return; }
    if (event.target === dialog) { if (pressedBackdrop === dialog && isBackdrop(event,dialog)) close(); return; }
    if (action === 'confirm-delete' && draft?.kind === 'delete') {
      try {
        const next = payload(project()), removed = new Set([draft.id]);
        let size;
        do { size = removed.size; next.workPackages.forEach(item => { if (removed.has(item.parentId)) removed.add(item.id); }); } while (size !== removed.size);
        next.workPackages = next.workPackages.filter(item => !removed.has(item.id));
        if (await emit(next)) { removed.forEach(id=>commentDrafts.delete(commentKey(id))); draft = null; closeEditor(); render(); }
      } catch (error) { report(error); }
      return;
    }
    if (draft?.element.contains(event.target) && action !== 'delete') return;
    const clickedItem = event.target.closest('.project-focus-card,.project-focus-lane');
    if (!action && clickedItem && !event.target.closest('button,input,textarea,select,a,[contenteditable="true"]')) {
      if (!await commitDraft()) return;
      selectItem(clickedItem.dataset.focusId);
      return;
    }
    if (action === 'select' && !draft) { selectItem(id); return; }
    if (!await commitDraft(false)) return;
    try {
      if (action === 'detail') { render(); select(id); beginEdit(id); }
      else if (action === 'add-lane') { render(); beginEdit(null,'lane'); }
      else if (action === 'add-card') { const laneId = button.closest('[data-lane-id]').dataset.laneId; render(); beginEdit(null,'card',laneId); }
      else if (action === 'expand-all-lanes' || action === 'collapse-all-lanes') setAllLanesCollapsed(action === 'collapse-all-lanes',action);
      else if (action === 'collapse') {
        const next = payload(project()), item = next.workPackages.find(item => item.id === id);
        if (!item) return report('工作项已不存在。');
        if (item.boardRole !== 'lane') return;
        if (focusItemState(item) || temporaryExpanded.has(stateKey(item))) { toggleState(item); return; }
        item.boardCollapsed = !item.boardCollapsed;
        if (await emit(next)) render();
      } else if (action === 'toggle-state') {
        const item = project().workPackages.find(item => item.id === id);
        if (!item) return report('工作项已不存在。');
        toggleState(item);
      } else if (action === 'delete') { render(); confirmDelete(id); }
      else if (action === 'columns') { render(); showColumns(); }
      else if (action === 'add-column') beginColumn();
      else if (action === 'rename-column') beginColumn(columnId);
      else if (action === 'column-up' || action === 'column-down') {
        const next = payload(project()), columns = ordered(next.boardColumns), index = columns.findIndex(column => column.id === columnId);
        const target = action === 'column-up' ? columns[index-1] : columns[index+2];
        if (action === 'column-up' && index === 0 || action === 'column-down' && index === columns.length-1) return report('已到列边界。');
        next.boardColumns = reorderFocusColumns(columns,columnId,target?.id || null);
        if (await emit(next)) { render(); showColumns(); }
      } else if (action === 'delete-column') {
        if (DEFAULT_COLUMNS.includes(columnId)) return report('默认列不能删除。');
        const next = payload(project());
        if (next.workPackages.some(item => item.columnId === columnId)) return report('请先移空该列，再删除。');
        next.boardColumns = next.boardColumns.filter(column => column.id !== columnId);
        if (await emit(next)) { render(); showColumns(); }
      } else { render(); if (action === 'select') select(id); }
    } catch (error) { report(error); }
  });
  function readOnlyClick(event,button,action,id,pressedBackdrop) {
    if (action === 'editor-close') { closeViewer(); return; }
    if (event.target === itemDialog) { if (pressedBackdrop === itemDialog && isBackdrop(event,itemDialog)) closeViewer(); return; }
    if (itemDialog.contains(event.target)) return;
    if (action === 'close') { close(); return; }
    if (event.target === dialog) { if (pressedBackdrop === dialog && isBackdrop(event,dialog)) close(); return; }
    const clickedItem = event.target.closest('.project-focus-card,.project-focus-lane');
    try {
      if (!action && clickedItem && !event.target.closest('button,input,textarea,select,a,[contenteditable="true"]') || action === 'select') {
        const target = clickedItem?.dataset.focusId || id, item = project().workPackages.find(item => item.id === target);
        if (item && focusItemState(item) && itemCollapsed(item)) { toggleState(item); return; }
        if (item) beginView(item.id);
        return;
      }
      if (action === 'expand-all-lanes' || action === 'collapse-all-lanes') { setAllLanesCollapsed(action === 'collapse-all-lanes',action); return; }
      const item = id && project().workPackages.find(item => item.id === id);
      if (action === 'toggle-state' && item) { toggleState(item); return; }
      if (action === 'collapse' && item?.boardRole === 'lane') {
        if (focusItemState(item) || temporaryExpanded.has(stateKey(item))) { toggleState(item); return; }
        localCollapsed.set(JSON.stringify([projectId,item.id]),!itemCollapsed(item));
        render();
        scroller.querySelector(`[data-focus-action="collapse"][data-focus-target="${CSS.escape(item.id)}"]`)?.focus({preventScroll:true});
      }
    } catch (error) { report(error); }
  }
  listen(dialog,'dblclick',event => {
    event.stopPropagation();
    if (readOnly) return;
    if (!event.target.closest('.project-focus-name')) return;
    const id = event.target.closest('[data-focus-id]')?.dataset.focusId;
    if (id) beginEdit(id);
  });
  listen(dialog,'submit',event => { event.preventDefault(); event.stopPropagation(); commitDraft(true,draft?.kind === 'detail'); });
  listen(dialog,'input',event => {
    clearError();
    if (event.target.name === 'tags') refreshTagEditor();
    if (draft?.kind === 'detail') {
      if (event.target.matches('.project-focus-comment-edit')) draft.commentEditText = event.target.value;
      if (event.target.name === 'comment' || event.target.matches('.project-focus-comment-edit')) { rememberComments(); return; }
      if (event.target.name === 'progress') draft.progressTouched = true;
      if (event.target.name === 'date') draft.element.elements.endDate.min = event.target.value || '0001-01-01';
      if (event.target.name === 'endDate' && draft.element.elements.progress && !draft.progressTouched && storedProgress(draft.original) === 'auto') {
        draft.element.elements.progress.value = focusItemState({...draft.original,endDate:event.target.value}) || 'in-progress';
      }
      scheduleAutosave();
    }
  });
  listen(dialog,'change',event => {
    if (draft?.kind !== 'detail') return;
    if (event.target.name === 'comment' || event.target.matches('.project-focus-comment-edit')) return;
    if (event.target.name === 'progress') draft.progressTouched = true;
    if (!draft.composing) commitDraft(false,true);
  });
  listen(dialog,'focusout',event => {
    if (draft?.kind !== 'detail' || draft.composing || !event.target.isConnected || !draft.element.contains(event.target)) return;
    if (event.target.name === 'comment' || event.target.matches('.project-focus-comment-edit')) return;
    const action = event.relatedTarget?.closest('[data-focus-action]')?.dataset.focusAction;
    if (['delete','editor-close','clear-date','transfer-track-item','add-comment','edit-comment','save-comment'].includes(action)) return;
    commitDraft(false,true);
  });
  listen(dialog,'compositionstart',() => { if (draft) { draft.composing = true; stopAutosave(); } });
  listen(dialog,'compositionend',event => { if (draft) { draft.composing = false; if (event.target.name !== 'comment' && !event.target.matches('.project-focus-comment-edit')) scheduleAutosave(); } });
  if (guardUnload && !readOnly) listen(doc.defaultView,'beforeunload',event => {
    rememberComments();
    if (commentDrafts.size) { event.preventDefault(); event.returnValue = ''; }
  });
  listen(dialog,'keydown',async event => {
    event.stopPropagation();
    if (readOnly) { readOnlyKey(event); return; }
    if (event.key === 'Escape' && resizing) { event.preventDefault(); finishResize(false); return; }
    if (event.isComposing || draft?.composing || event.keyCode === 229) return;
    if (draft?.kind === 'detail' && event.key === 'Enter' && (event.ctrlKey || event.metaKey) && (event.target.name === 'comment' || event.target.matches('.project-focus-comment-edit'))) {
      event.preventDefault(); stageComment(event.target.matches('.project-focus-comment-edit')); return;
    }
    if (event.target.matches('[data-focus-action="switch-project"]') && ['Enter',' '].includes(event.key)) {
      event.preventDefault(); open(event.target.dataset.projectId); return;
    }
    if (event.target.matches('[data-focus-action="open-story-node"][aria-keyshortcuts]') && event.altKey &&
        !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === 'ArrowUp') {
      event.preventDefault(); setPrimaryStoryNode(event.target.dataset.storyNodeId); return;
    }
    if (event.target.matches('[data-focus-id]') && !draft && !resizing) {
      if (['Enter',' '].includes(event.key)) {
        event.preventDefault(); selectItem(event.target.dataset.focusId); return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
        event.preventDefault();
        try {
          const value = project(), item = value.workPackages.find(item=>item.id === event.target.dataset.focusId);
          if (!item) return report('工作项已不存在。');
          const group = groupFocusBoard(value.workPackages).find(group=>group.item.id === item.id || group.cards.some(entry=>entry.item.id === item.id));
          const horizontal = ['ArrowLeft','ArrowRight'].includes(event.key);
          if (item.boardRole === 'lane') {
            if (horizontal) return;
            const siblings = ordered(value.workPackages.filter(entry=>entry.boardRole === 'lane' && entry.parentId === item.parentId));
            const index = siblings.findIndex(entry=>entry.id === item.id), after = event.key === 'ArrowDown';
            const target = siblings[index+(after ? 1 : -1)];
            if (target) await performBoardMove({kind:'lane',id:item.id},{targetId:target.id,after});
          } else if (horizontal) {
            const columns = ordered(value.boardColumns), index = columns.findIndex(column=>column.id === item.columnId);
            const target = columns[index+(event.key === 'ArrowRight' ? 1 : -1)];
            if (target) await performBoardMove({kind:'card',id:item.id},{laneId:group.item.id,columnId:target.id,beforeId:null});
          } else {
            const siblings = group.cards.filter(entry=>entry.item.columnId === item.columnId);
            const index = siblings.findIndex(entry=>entry.item.id === item.id), after = event.key === 'ArrowDown';
            if (siblings[index+(after ? 1 : -1)]) {
              const beforeId = siblings[index+(after ? 2 : -1)]?.item.id || null;
              await performBoardMove({kind:'card',id:item.id},{laneId:group.item.id,columnId:item.columnId,beforeId});
            }
          }
          focusItem(item.id);
        } catch (error) { report(error); }
        return;
      }
    }
    if (event.target.matches('.project-focus-card > .project-focus-resize') && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      event.preventDefault();
      if (!await commitDraft(false)) return;
      const id = event.target.closest('[data-focus-id]').dataset.focusId;
      try {
        const value = project(), item = value.workPackages.find(item => item.id === id);
        if (!item) return report('工作项已不存在。');
        const width = event.key === 'Home' ? MIN_WIDTH : event.key === 'End' ? MAX_WIDTH : Math.max(MIN_WIDTH,Math.min(MAX_WIDTH,itemWidth(item) + (event.key === 'ArrowLeft' ? -1 : 1)*(event.shiftKey ? 32 : 8)));
        if (width === itemWidth(item)) return;
        const next = payload(value); next.workPackages = resizeFocusPackage(next.workPackages,id,width);
        const success = await emit(next); render();
        if (!success) errorBox.innerHTML = `${ui('宽度未保存，已恢复原尺寸。')}${errorBox.innerHTML}`;
        itemElement(id)?.querySelector('.project-focus-resize')?.focus({preventScroll:true});
      } catch (error) { report(error); }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (transferPicker()) cancelTrackTransfer();
      else if (draft?.kind === 'detail') requestEditorClose();
      else if (draft) cancelDraft();
      else if (!embedded) close();
    }
    else if (event.key === 'Enter' && draft && draft.kind !== 'delete' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && event.target.tagName === 'INPUT') { event.preventDefault(); commitDraft(true,draft.kind === 'detail'); }
  });
  function readOnlyKey(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (viewing) closeViewer();
      else if (!embedded) close();
      return;
    }
    if (!['Enter',' '].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target.matches('[data-focus-action="switch-project"]')) { event.preventDefault(); open(event.target.dataset.projectId); return; }
    if (event.target.matches('[data-focus-id]') && !viewing) {
      event.preventDefault();
      try {
        const item = project().workPackages.find(item => item.id === event.target.dataset.focusId);
        if (item && focusItemState(item) && itemCollapsed(item)) toggleState(item);
        else if (item) beginView(item.id);
      } catch (error) { report(error); }
    }
  }
  listen(dialog,'paste',event => { if (readOnly) { event.preventDefault(); event.stopPropagation(); } });
  listen(dialog,'cancel',event => { event.preventDefault(); if (readOnly) { if (viewing) closeViewer(); else if (!embedded) close(); return; } if (resizing) { finishResize(false); return; } if (draft?.composing) return; if (transferPicker()) cancelTrackTransfer(); else if (draft?.kind === 'detail') requestEditorClose(); else if (draft) cancelDraft(); else if (!embedded) close(); });
  for (const type of ['pointerdown','pointerup','wheel','contextmenu']) listen(dialog,type,event => event.stopPropagation());
  function clearDrop() {
    scroller.querySelectorAll('.project-focus-drop-before,.project-focus-drop-after,.project-focus-drop-cell,.project-focus-drop-x').forEach(element => element.classList.remove('project-focus-drop-before','project-focus-drop-after','project-focus-drop-cell','project-focus-drop-x'));
  }
  function clearPrimaryDrag() {
    primaryDrag?.target.classList.remove('project-focus-primary-drop','project-focus-primary-over');
    primaryDrag = null;
  }
  function isPrimaryDrop(event) {
    return primaryDrag.trackId === projectId && primaryDrag.target.contains(event.target);
  }
  listen(dialog,'dragstart',event => {
    event.stopPropagation();
    if (readOnly) { event.preventDefault(); return; }
    const candidate = event.target.closest('[data-primary-candidate-id]');
    if (candidate) {
      const target = projectSummary.querySelector('.project-focus-primary-node');
      if (!target || !onSetPrimaryStoryNode || draft || resizing || saving || dragging) { event.preventDefault(); return; }
      const nodeId = candidate.dataset.primaryCandidateId;
      primaryDrag = {trackId:projectId,nodeId,target};
      suppressStoryClick = true;
      target.classList.add('project-focus-primary-drop');
      const rect = candidate.getBoundingClientRect();
      event.dataTransfer.setDragImage(candidate,event.clientX - rect.left,event.clientY - rect.top);
      event.dataTransfer.setData('text/plain',nodeId);
      event.dataTransfer.effectAllowed = 'move';
      return;
    }
    const card = event.target.closest('.project-focus-card,.project-focus-lane');
    if (!card || dragOriginId !== card.dataset.focusId || resizing || commitDraft(false) !== true) { event.preventDefault(); return; }
    dragging = {kind:card.classList.contains('project-focus-card') ? 'card' : 'lane',id:card.dataset.focusId};
    event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain',JSON.stringify(dragging));
  });
  function dropTarget(event) {
    if (!dragging) return null;
    if (dragging.kind === 'lane') {
      const lane = event.target.closest('.project-focus-swimlane');
      if (!lane || lane.dataset.laneId === dragging.id) return null;
      const value = project(), source = value.workPackages.find(item => item.id === dragging.id), target = value.workPackages.find(item => item.id === lane.dataset.laneId);
      if (!source || !target || source.parentId !== target.parentId) return null;
      return {element:lane,targetId:target.id,after:event.clientY > lane.getBoundingClientRect().top + lane.getBoundingClientRect().height/2};
    }
    const cell = event.target.closest('.project-focus-cell');
    if (!cell) return null;
    const group = groupFocusBoard(project().workPackages).find(group => group.item.id === cell.dataset.laneId);
    if (!group || itemCollapsed(group.item) || !group.cards.some(({item}) => item.id === dragging.id)) return null;
    const card = event.target.closest('.project-focus-card');
    if (card?.dataset.focusId === dragging.id) return null;
    const elements = [...cell.querySelectorAll('.project-focus-card')].filter(element => element.dataset.focusId !== dragging.id);
    const insertion = focusCardInsertion(elements.map(element => {
      const rect = element.getBoundingClientRect();
      return {id:element.dataset.focusId,left:rect.left,top:rect.top,width:rect.width,height:rect.height};
    }),event.clientX,event.clientY);
    return {element:elements.find(element => element.dataset.focusId === insertion?.anchorId) || cell,after:insertion?.after,axis:insertion?.axis,cell,laneId:cell.dataset.laneId,columnId:cell.dataset.columnId,beforeId:insertion?.beforeId || null};
  }
  listen(dialog,'dragover',event => {
    event.stopPropagation();
    if (readOnly) return;
    if (primaryDrag) {
      const over = isPrimaryDrop(event);
      primaryDrag.target.classList.toggle('project-focus-primary-over',over);
      if (over) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }
      return;
    }
    clearDrop();
    try {
      const target = dropTarget(event);
      if (!target) return;
      event.preventDefault(); event.dataTransfer.dropEffect = 'move';
      target.element.classList.add(target.element === target.cell ? 'project-focus-drop-cell' : target.after ? 'project-focus-drop-after' : 'project-focus-drop-before');
      if (target.axis === 'x') target.element.classList.add('project-focus-drop-x');
    } catch (error) { report(error); }
  });
  listen(dialog,'dragleave',event => {
    if (primaryDrag && !primaryDrag.target.contains(event.relatedTarget)) primaryDrag.target.classList.remove('project-focus-primary-over');
  });
  async function performBoardMove(source,target) {
    if (readOnly) return false;
    try {
      const next = payload(project());
      if (source.kind === 'lane') {
        const item = next.workPackages.find(item => item.id === source.id);
        const siblings = ordered(next.workPackages.filter(entry => entry.boardRole === 'lane' && entry.parentId === item.parentId && entry.id !== item.id));
        siblings.splice(siblings.findIndex(entry => entry.id === target.targetId)+Number(target.after),0,item);
        siblings.forEach((item,index) => { item.order = index; });
      } else next.workPackages = moveFocusCard(next.workPackages,next.boardColumns,source.id,target.laneId,target.columnId,target.beforeId);
      if (!await emit(next)) return false;
      render(); return true;
    } catch (error) { return report(error); }
  }
  listen(dialog,'drop',event => {
    event.stopPropagation();
    if (readOnly) { event.preventDefault(); return; }
    if (primaryDrag) {
      const nodeId = isPrimaryDrop(event) ? primaryDrag.nodeId : null;
      clearPrimaryDrag();
      if (nodeId) { event.preventDefault(); setPrimaryStoryNode(nodeId); }
      return;
    }
    try {
      const target = dropTarget(event);
      if (!target) return;
      event.preventDefault(); performBoardMove(dragging,target);
    } catch (error) { report(error); }
    finally { dragging = null; dragOriginId = null; clearDrop(); }
  });
  listen(dialog,'dragend',event => {
    if (primaryDrag || event.target.closest('[data-primary-candidate-id]')) { clearPrimaryDrag(); return; }
    dragging = null; dragOriginId = null; clearDrop(); render();
  });
  return {
    open,close,revealWorkCard,
    refresh() {
      if (!isShown() || saving || resizing || primaryDrag) return true;
      if (draft) { try { renderProjectTabs(); return true; } catch (error) { return report(error); } }
      return render();
    },
    isOpen:isShown,
    hasDraft() {
      if (readOnly) return false;
      if (saving || resizing || commentDrafts.size || draft?.composing) return true;
      if (!draft) return false;
      if (draft.kind === 'delete' || draft.isNew) return true;
      const {elements} = draft.element, original = draft.original;
      if (draft.kind === 'column') return elements.name.value.trim() !== original.name || elements.color.value !== focusColumnColor(original);
      return ['name','detail','date','endDate'].some(name=>elements[name].value!==(original[name]??'')||elements[name].validity.badInput) ||
        elements.tags.value !== (original.tags || []).join(', ') ||
        draft.progressTouched && elements.progress?.value !== storedProgress(original);
    },
    flush() { return readOnly ? true : commitDraft(false); },
    get projectId() { return summaryActive ? null : projectId; },
    destroy() { return afterSave(close(),saved=>{if(!saved)return false;controller.abort();dialog.remove();destroyed=true;return true;}); }
  };
}
