import { PALETTE, MIN_WIDTH } from './model.js';
import { t, subscribe } from './i18n.js';
import { afterSave } from './save-result.js';
import { KNOW_ME_GRID, KNOW_ME_SIZE_GRID, KNOW_ME_MIN_HEIGHT, KNOW_ME_MAX_TITLE, KNOW_ME_MAX_CONTENT, KNOW_ME_MAX_CARDS, KNOW_ME_BACKGROUNDS, KNOW_ME_MIN_WIDTH, KNOW_ME_MAX_WIDTH, KNOW_ME_DEFAULT_WIDTH, layoutKnowMe, snapKnowMeMove, snapKnowMeResize, validateKnowMeCards, responsiveKnowMeLayout, knowMeNextSlot, arrangeKnowMeCards } from './know-me-model.js';

export { layoutKnowMe, knowMeOverlaps } from './know-me-model.js';
const snap = value => Math.max(0, Math.round(value / KNOW_ME_GRID) * KNOW_ME_GRID);
// Card top/bottom border; the content area fills the rest so no card background shows below it.
const CARD_CHROME = 2;
const ceilSize = value => Math.ceil(value / KNOW_ME_SIZE_GRID) * KNOW_ME_SIZE_GRID;
const snapSize = value => Math.max(0,Math.round(value/KNOW_ME_SIZE_GRID)*KNOW_ME_SIZE_GRID);
const clone = value => structuredClone(value);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

export function createKnowMe({host,getCards,onChange,onError,onConfirmDelete,getBackground=()=> 'matrix',onBackgroundChange=()=>true,readOnly=false}) {
  if (!host?.ownerDocument || typeof getCards !== 'function' || typeof onChange !== 'function') {
    throw new TypeError('createKnowMe requires host, getCards and onChange.');
  }
  const doc = host.ownerDocument, win = doc.defaultView;
  readOnly = readOnly === true;
  let cards = validateKnowMeCards(getCards()), saved = clone(cards);
  let background = getBackground();
  if (!KNOW_ME_BACKGROUNDS.includes(background)) {
    if (!readOnly) throw new Error(t('背景选项无效'));
    background = 'matrix';
  }
  const root = doc.createElement('section'), controller = new win.AbortController();
  root.className = 'know-me';
  if (readOnly) { root.classList.add('is-readonly'); root.dataset.readonly = 'true'; }
  root.innerHTML = `<div class="know-me-error" role="alert" hidden><span></span><button type="button" data-know-me-action="retry"></button></div><div class="know-me-scroll"><div class="know-me-stage"><button type="button" class="know-me-add" data-know-me-action="add" data-know-me-label="添加信息卡片"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12M10 4v12"></path></svg></button></div></div><div class="know-me-background-tools"><div class="workspace-controls" role="group" data-know-me-label="customer.canvasControls"><button type="button" data-know-me-action="arrange" data-know-me-label="从左上角紧凑排列信息卡片"></button><button type="button" data-know-me-action="background" aria-expanded="false"></button></div><div class="know-me-background-menu" role="group" hidden>${[['matrix','浅色矩阵'],['white','纯白'],['dots','浅底斑点'],['gray','浅灰']].map(([id,label])=>`<button type="button" data-know-me-background="${id}" data-know-me-label="${label}"><span class="know-me-background-preview know-me-bg-${id}" aria-hidden="true"></span><span data-know-me-background-label="${label}"></span><span class="know-me-background-check" aria-hidden="true">✓</span></button>`).join('')}</div></div><dialog class="know-me-palette-dialog"><div class="know-me-palette" role="group"></div></dialog>`;
  host.append(root);
  const query = selector => root.querySelector(selector);
  const stage = query('.know-me-stage'), scroll = query('.know-me-scroll');
  const errorBox = query('.know-me-error');
  const paletteDialog = query('.know-me-palette-dialog'), paletteHost = query('.know-me-palette');
  const backgroundTools = query('.know-me-background-tools'), backgroundMenu = query('.know-me-background-menu'), backgroundToggle = query('[data-know-me-action="background"]');
  backgroundMenu.id = `know-me-background-${win.crypto.randomUUID()}`;
  backgroundToggle.setAttribute('aria-controls',backgroundMenu.id);
  if (readOnly) backgroundTools.hidden = true;
  const elements = new Map(), measurements = new Map(), composing = new Set();
  let timer = null, destroyed = false, saving = false, gesture = null, paletteId = null, paletteReturn = null, failure = null, pendingConfirm = false, historyGroup = null, historyField = null, displayed = [], touchTarget = null, suppressClick = false, activatingEditor = null, failedBackground = null, failureKey = '卡片未保存，请重试。';
  let paintedWidth = 0, pendingSave;
  stage.style.setProperty('--know-me-grid',`${KNOW_ME_GRID}px`);
  const listen = (target,type,handler,options={}) => target.addEventListener(type,handler,{...options,signal:controller.signal});
  const cardFor = id => cards.find(card=>card.id===id);
  const isDirty = () => !readOnly && !same(cards,saved);
  const isComposing = () => !readOnly && composing.size > 0;
  const hasDraft = () => !readOnly && (isDirty() || isComposing() || !!gesture?.moved || pendingConfirm);
  const report = (error,key='卡片未保存，请重试。') => {
    failure = error instanceof Error ? error : new Error(String(error));
    failureKey = key;
    errorBox.querySelector('span').textContent = `${t(failureKey)} ${failure.message}`;
    query('[data-know-me-action="retry"]').textContent = t(failedBackground ? '重试保存背景' : '重试保存卡片');
    errorBox.hidden = false;
    onError?.(failure);
    return false;
  };
  const stopTimer = () => { if (timer !== null) win.clearTimeout(timer); timer = null; };
  function flush() {
    stopTimer();
    if (destroyed || readOnly) return true;
    if (composing.size || gesture?.moved || pendingConfirm) return report(new Error(t('请先完成当前输入或拖动。')));
    if (saving) return pendingSave ?? false;
    if (same(cards,saved)) return true;
    saving = true;
    try {
      const next = validateKnowMeCards(cards);
      const result = afterSave(onChange(next,{historyGroup}),outcome=>{
        saving = false;pendingSave = null;
        if (outcome === false) return report(new Error(t('卡片未保存，请重试。')));
        saved = clone(next);
        failure = null;errorBox.hidden = true;
        if (isDirty()) { schedule(); return false; }
        return true;
      },failed);
      if (result?.then) pendingSave = result;
      return result;
    } catch (error) { return failed(error); }
    function failed(error) {
      saving = false;pendingSave = null;
      return report(error);
    }
  }
  function schedule() {
    stopTimer();
    if (!readOnly && !composing.size && !gesture) timer = win.setTimeout(flush,350);
  }
  function makeButton(action,key,text) {
    const button = doc.createElement('button');
    button.type = 'button'; button.dataset.knowMeAction = action;
    button.dataset.knowMeLabel = key;
    button.textContent = text;
    return button;
  }
  function makeCard(card) {
    const element = doc.createElement('article');
    element.className = 'know-me-card';
    element.dataset.knowMeId = card.id;
    const color = makeButton('palette','单击更改卡片颜色；Enter 打开色卡','');
    color.className = 'know-me-color';
    const heading = doc.createElement('div'); heading.className = 'know-me-heading';
    const title = doc.createElement('input');
    title.type = 'text'; title.className = 'know-me-title'; title.dataset.knowMeField = 'title';
    title.dataset.knowMeLabel = '信息卡片标题'; title.autocomplete = 'off'; title.maxLength = KNOW_ME_MAX_TITLE; title.value = card.title;
    title.readOnly = true;
    title.dataset.knowMeHint = '双击编辑标题，拖动标题移动卡片；Enter 编辑，方向键移动';
    const remove = makeButton('delete','删除信息卡片','');
    remove.className = 'know-me-delete';
    remove.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"></path></svg>';
    heading.append(title,remove);
    const content = doc.createElement('textarea');
    content.className = 'know-me-content'; content.dataset.knowMeField = 'content';
    content.dataset.knowMeLabel = '信息卡片内容'; content.rows = 3; content.maxLength = KNOW_ME_MAX_CONTENT; content.value = card.content;
    content.readOnly = true; content.dataset.knowMeHint = '双击编辑内容；Enter 编辑';
    const resize = makeButton('resize','调整卡片大小，或用方向键调整','');
    resize.className = 'know-me-resize';
    if (readOnly) {
      color.hidden = remove.hidden = resize.hidden = true;
      title.dataset.knowMeHint = '信息卡片标题'; content.dataset.knowMeHint = '信息卡片内容';
    }
    element.append(color,heading,content,resize);
    stage.append(element); elements.set(card.id,element);
    return element;
  }
  function minimumHeight(element,width) {
    const content = element.querySelector('textarea'), id = element.dataset.knowMeId;
    const measured = measurements.get(id);
    if (measured?.width === width && measured.content === content.value) return measured.height;
    const previousWidth = element.style.width, previousHeight = content.style.height;
    element.style.width = `${width}px`;
    content.style.height = '0px';
    const height = Math.max(76,content.scrollHeight);
    const minimum = ceilSize(Math.max(KNOW_ME_MIN_HEIGHT,element.querySelector('.know-me-heading').offsetHeight+height+CARD_CHROME));
    element.style.width = previousWidth;
    content.style.height = previousHeight;
    measurements.set(id,{width,content:content.value,height:minimum});
    return minimum;
  }
  const measureHeight = card => minimumHeight(elements.get(card.id),card.width);
  function availableWidth() {
    const padding = win.getComputedStyle(scroll);
    return Math.max(MIN_WIDTH,scroll.clientWidth-parseFloat(padding.paddingLeft)-parseFloat(padding.paddingRight));
  }
  function paint(priorityId=null,{persistLayout=true,manual=false,width=availableWidth()}={}) {
    const add = query('.know-me-add');
    let slot;
    for (const card of cards) {
      const element = elements.get(card.id) || makeCard(card);
      if (persistLayout) card.height = Math.max(card.height,minimumHeight(element,card.width));
    }
    try {
      if (persistLayout) cards = layoutKnowMe(cards,priorityId,{snapToGrid:manual});
      displayed = responsiveKnowMeLayout(cards,width,manual ? priorityId : null,measureHeight);
      if (cards.length < KNOW_ME_MAX_CARDS) slot = knowMeNextSlot(displayed,width);
    }
    catch (error) { report(error); return false; }
    // Write geometry, read every heading once, then write textareas: one reflow instead of one per card.
    const painted = displayed.map(card=>{
      const element = elements.get(card.id);
      element.style.left = `${card.x}px`; element.style.top = `${card.y}px`;
      element.style.width = `${card.width}px`; element.style.height = `${card.height}px`;
      element.style.setProperty('--know-me-color',card.color);
      return element;
    });
    const headings = painted.map(element=>element.querySelector('.know-me-heading').offsetHeight);
    painted.forEach((element,index)=>{
      element.querySelector('textarea').style.height = `${displayed[index].height-headings[index]-CARD_CHROME}px`;
    });
    for (const [id,element] of elements) {
      if (!cardFor(id)) { element.remove(); elements.delete(id); measurements.delete(id); }
    }
    add.hidden = readOnly || !slot;
    if (slot) { add.style.left = `${slot.x}px`; add.style.top = `${slot.y}px`; }
    query('[data-know-me-action="arrange"]').disabled = cards.length===0;
    // CSS fills the viewport; only actual content can expand the scrollable area.
    const bounds = slot ? [...displayed,slot] : displayed;
    stage.style.width = `${Math.max(...bounds.map(card=>card.x+card.width))}px`;
    stage.style.height = `${Math.max(...bounds.map(card=>card.y+card.height))}px`;
    paintedWidth = width;
    return true;
  }
  function localize() {
    query('[data-know-me-action="retry"]').textContent = t(failedBackground ? '重试保存背景' : '重试保存卡片');
    paletteDialog.setAttribute('aria-label',t('信息卡片色卡'));
    paletteHost.setAttribute('aria-label',t('信息卡片色卡'));
    query('[data-know-me-action="arrange"]').textContent = t('自动对齐');
    backgroundToggle.textContent = t('背景 ▾');
    backgroundToggle.setAttribute('aria-label',t('画布背景'));
    backgroundToggle.title = t('画布背景');
    backgroundMenu.setAttribute('aria-label',t('画布背景'));
    for (const label of backgroundMenu.querySelectorAll('[data-know-me-background-label]')) label.textContent = t(label.dataset.knowMeBackgroundLabel);
    for (const element of root.querySelectorAll('[data-know-me-label]')) {
      const label = t(element.dataset.knowMeLabel);
      element.setAttribute('aria-label',label); element.title = label;
      if (element.matches('input,textarea')) {
        element.placeholder = element.dataset.knowMeField === 'title' ? 'Title' : 'Content';
        element.title = t(element.dataset.knowMeHint);
      }
    }
    for (const swatch of paletteHost.querySelectorAll('[data-know-me-color]')) {
      const color = PALETTE.find(color=>color.value===swatch.dataset.knowMeColor);
      swatch.setAttribute('aria-label',`${t(color.name)} ${color.value}`);
      swatch.title = `${t(color.name)} ${color.value}`;
    }
    if (failure) errorBox.querySelector('span').textContent = `${t(failureKey)} ${failure.message}`;
  }
  function applyBackground() {
    root.dataset.knowMeBackground = background;
    for (const button of backgroundMenu.querySelectorAll('[data-know-me-background]')) button.setAttribute('aria-pressed',String(button.dataset.knowMeBackground===background));
  }
  function closeBackground() {
    backgroundMenu.hidden=true; backgroundToggle.setAttribute('aria-expanded','false');
  }
  async function selectBackground(value) {
    if (readOnly) return false;
    if (!KNOW_ME_BACKGROUNDS.includes(value)) return report(new Error(t('背景选项无效')),'背景设置未保存，请重试。');
    if (!await flush()) return false;
    try {
      const outcome = onBackgroundChange(value);
      if (outcome === false) throw new Error(t('背景设置未保存，请重试。'));
      if (outcome && typeof outcome.then==='function') throw new TypeError('Know Me onBackgroundChange must save synchronously.');
      background=value; failedBackground=null; applyBackground(); closeBackground();
      failure=null; errorBox.hidden=true; backgroundToggle.focus({preventScroll:true});
      return true;
    } catch (error) {
      failedBackground=value;
      return report(error,'背景设置未保存，请重试。');
    }
  }
  function closePalette(restoreFocus=true) {
    if (paletteDialog.open) paletteDialog.close();
    paletteId = null;
    if (restoreFocus && paletteReturn?.isConnected) paletteReturn.focus({preventScroll:true});
    paletteReturn = null;
  }
  function placePalette(button) {
    const anchor = button.getBoundingClientRect(), box = paletteDialog.getBoundingClientRect();
    const view = doc.documentElement, gap = 6, edge = 8;
    let left = anchor.right+gap, top = anchor.top-gap;
    if (left+box.width > view.clientWidth-edge) left = anchor.left-gap-box.width;
    left = Math.max(edge,Math.min(left,view.clientWidth-edge-box.width));
    if (top+box.height > view.clientHeight-edge) top = anchor.bottom+gap-box.height;
    top = Math.max(edge,Math.min(top,view.clientHeight-edge-box.height));
    paletteDialog.style.left = `${Math.round(left)}px`; paletteDialog.style.top = `${Math.round(top)}px`;
  }
  async function openPalette(id,button) {
    if (readOnly) return;
    if (!await flush() || paletteDialog.open) return;
    closeBackground();
    paletteId = id; paletteReturn = button;
    const card = cardFor(id);
    paletteHost.innerHTML = [...PALETTE].sort((a,b)=>a.row-b.row||a.column-b.column).map(color=>
      `<button type="button" data-know-me-color="${escape(color.value)}" aria-pressed="${card.color===color.value}" style="background:${color.value};color:${color.rgb[0]*.299+color.rgb[1]*.587+color.rgb[2]*.114>155?'#263b30':'#FFFFFF'}      "></button>`).join('');
          localize(); paletteDialog.show(); placePalette(button);
    paletteHost.querySelector('[aria-pressed="true"]')?.focus();
  }
  function refresh() {
    if (destroyed || saving || hasDraft()) return false;
    const next = validateKnowMeCards(getCards());
    let nextBackground = getBackground();
    if (readOnly && !KNOW_ME_BACKGROUNDS.includes(nextBackground)) nextBackground = 'matrix';
    if (!KNOW_ME_BACKGROUNDS.includes(nextBackground)) return report(new Error(t('背景选项无效')),'背景设置未保存，请重试。');
    background=nextBackground; applyBackground();
    cards = next; saved = clone(next);
    for (const card of cards) {
      const element = elements.get(card.id);
      if (!element) continue;
      for (const name of ['title','content']) {
        const input = element.querySelector(`[data-know-me-field="${name}"]`);
        if (input.value !== card[name]) input.value = card[name];
      }
    }
    if (!paint(null,{persistLayout:false})) return false;
    localize();
    return true;
  }
  function enterEdit(input) {
    if (readOnly || !input?.dataset.knowMeField || pendingConfirm || gesture?.moved) return;
    if (!input.readOnly) { input.focus(); return; }
    const start = input.selectionStart, end = input.selectionEnd, direction = input.selectionDirection;
    activatingEditor = input;
    try {
      // Chromium must focus the writable control to activate its native text editor.
      if (doc.activeElement === input) input.blur();
      input.readOnly = false; input.classList.add('know-me-editing');
      input.focus({preventScroll:true}); input.setSelectionRange(start,end,direction);
    } finally {
      activatingEditor = null;
    }
  }
  listen(root,'dblclick',event=>{
    if (readOnly) return;
    const field = event.target.closest('[data-know-me-field]');
    if (field) enterEdit(field);
  });
  listen(root,'input',event=>{
    const field = event.target.dataset.knowMeField;
    if (readOnly || !field || event.target.readOnly) return;
    const card = cardFor(event.target.closest('[data-know-me-id]').dataset.knowMeId);
    const key = `${card.id}:${field}`;
    if (historyField !== key || !historyGroup) {
      historyField = key; historyGroup = `know-me:text:${key}:${win.crypto.randomUUID()}`;
    }
    card[field] = event.target.value;
    paint(card.id); schedule();
  });
  listen(root,'compositionstart',event=>{
    if (readOnly || !event.target.dataset.knowMeField || event.target.readOnly) return;
    composing.add(event.target); stopTimer();
  });
  listen(root,'compositionend',event=>{
    if (readOnly || !event.target.dataset.knowMeField) return;
    composing.delete(event.target);
    const card = cardFor(event.target.closest('[data-know-me-id]').dataset.knowMeId);
    if (!historyGroup) historyGroup = `know-me:text:${card.id}:${event.target.dataset.knowMeField}:${win.crypto.randomUUID()}`;
    card[event.target.dataset.knowMeField] = event.target.value;
    paint(card.id); schedule();
  });
  listen(root,'focusout',event=>{
    if (readOnly || event.target === activatingEditor) return;
    if (event.target.dataset.knowMeField && !composing.size) {
      const field=event.target;
      afterSave(flush(),saved=>{if(saved){field.readOnly=true;field.classList.remove('know-me-editing');}});
      historyField = null;
    }
  });
  listen(root,'click',async event=>{
    if (readOnly) return;
    if (suppressClick) { suppressClick=false; return; }
    const field = event.target.closest('[data-know-me-field]');
    if (field && touchTarget === field) { touchTarget=null; enterEdit(field); return; }
    const backgroundButton = event.target.closest('button[data-know-me-background]');
    if (backgroundButton) { selectBackground(backgroundButton.dataset.knowMeBackground); return; }
    const swatch = event.target.closest('[data-know-me-color]');
    if (swatch) {
      const card = cardFor(paletteId);
      if (!card) return report(new Error(t('信息卡片已不存在。')));
      const previous = card.color, next = swatch.dataset.knowMeColor, element = elements.get(card.id);
      // Optimistic: close and recolour now (colour never affects layout), then save in the background.
      closePalette();
      if (previous === next) return;
      historyGroup = null;
      card.color = next; element?.style.setProperty('--know-me-color',next);
      afterSave(flush(),ok=>{
        // A save that was merely rescheduled behind an in-flight one is not a failure.
        if (ok || errorBox.hidden || card.color !== next || !cardFor(card.id)) return;
        card.color = previous; element?.style.setProperty('--know-me-color',previous);
        if (!isDirty()) { failure = null; errorBox.hidden = true; }
      });
      return;
    }
    const button = event.target.closest('[data-know-me-action]');
    if (!button) return;
    const action = button.dataset.knowMeAction, id = button.closest('[data-know-me-id]')?.dataset.knowMeId;
    if (pendingConfirm) return;
    if (action === 'retry') { if (failedBackground) selectBackground(failedBackground); else flush(); return; }
    if (action === 'arrange') {
      if (!await flush() || !cards.length) return;
      const before=clone(cards);
      let next;
      try { next=arrangeKnowMeCards(cards,availableWidth(),displayed,measureHeight); }
      catch (error) { report(error); return; }
      if (same(next,cards)) { scroll.scrollTo({left:0,top:0}); return; }
      // Optimistic: show the arrangement now and save in the background; restore it only if that save fails.
      historyGroup=null; cards=next;
      const arranged=clone(next);
      paint(null,{persistLayout:false}); scroll.scrollTo({left:0,top:0});
      afterSave(flush(),ok=>{
        // A save that was merely rescheduled behind an in-flight one is not a failure.
        if (ok || errorBox.hidden || destroyed || !same(cards,arranged)) return;
        cards=before; paint(null,{persistLayout:false});
      });
      return;
    }
    if (action === 'background') {
      backgroundMenu.hidden=!backgroundMenu.hidden;
      backgroundToggle.setAttribute('aria-expanded',String(!backgroundMenu.hidden)); return;
    }
    if (action === 'palette') {
      openPalette(id,button);
      touchTarget=null; return;
    }
    if (action === 'add') {
      if (!await flush()) return;
      if (cards.length >= KNOW_ME_MAX_CARDS) return report(new Error(t('信息卡片列表无效，最多 {max} 张。',{max:KNOW_ME_MAX_CARDS})));
      let slot;
      try {
        const obstacles = cards.map(card=>({...card,height:Math.max(card.height,measureHeight(card))}));
        slot = knowMeNextSlot(obstacles,availableWidth(),KNOW_ME_DEFAULT_WIDTH,KNOW_ME_MIN_HEIGHT);
      } catch (error) { report(error); return; }
      historyGroup = null;
      const card = {id:win.crypto.randomUUID(),title:'',content:'',color:'#8DC8E8',x:slot.x,y:slot.y,width:KNOW_ME_DEFAULT_WIDTH,height:KNOW_ME_MIN_HEIGHT};
      cards.push(card); paint(null,{persistLayout:false}); localize();
      const input = elements.get(card.id).querySelector('input');
      input.focus(); input.scrollIntoView({block:'nearest',inline:'nearest'}); flush();
    }
    if (action === 'delete') {
      if (!await flush()) return;
      pendingConfirm = true;
      let confirm;
      try { confirm = await (onConfirmDelete ? onConfirmDelete(clone(cardFor(id))) : win.confirm(t('确定删除这张信息卡片吗？'))); }
      catch (error) { if (!destroyed) report(error); return; }
      finally { pendingConfirm = false; }
      if (destroyed) return;
      if (confirm !== true) return;
      if (!await flush()) return;
      const before = clone(cards);
      historyGroup = null;
      cards = cards.filter(card=>card.id!==id);
      if (await flush()) { paint(); query('[data-know-me-action="add"]').focus(); }
      else { cards = before; paint(); localize(); }
    }
  });
  listen(paletteDialog,'cancel',event=>{ event.preventDefault(); closePalette(); });
  listen(root,'keydown',async event=>{
    if (!['Shift','Control','Alt','Meta'].includes(event.key)) root.classList.add('know-me-keyboard');
    if (readOnly) return;
    if (paletteDialog.open && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); closePalette(); return;
    }
    const swatch = event.target.closest('[data-know-me-color]');
    if (swatch && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      const swatches = [...paletteHost.children], index = swatches.indexOf(swatch), columns = 13;
      const step = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns}[event.key];
      const next = event.key==='Home' ? 0 : event.key==='End' ? swatches.length-1 : Math.max(0,Math.min(swatches.length-1,index+step));
      swatches[next].focus(); return;
    }
    if (!backgroundMenu.hidden && event.key==='Escape') {
      event.preventDefault(); event.stopPropagation(); closeBackground(); backgroundToggle.focus(); return;
    }
    const field = event.target.closest('[data-know-me-field]');
    if (field?.readOnly && ['Enter','F2'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation(); enterEdit(field); return;
    }
    if (field && !field.readOnly) {
      if (event.key === 'Escape' && !composing.size) {
        event.preventDefault(); event.stopPropagation();
        if (await flush()) { field.readOnly=true; field.classList.remove('know-me-editing'); }
      }
      return;
    }
    const button = event.target.closest('[data-know-me-action="resize"]') || (field?.dataset.knowMeField==='title' ? field : null);
    if (!button ||
      !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!await flush()) return;
    historyGroup = null;
    const card = cardFor(button.closest('[data-know-me-id]').dataset.knowMeId);
    const amount = button.dataset.knowMeField==='title' ? KNOW_ME_GRID*(event.shiftKey?4:1) : KNOW_ME_SIZE_GRID*(event.shiftKey?4:1);
    const dx = event.key==='ArrowLeft' ? -amount : event.key==='ArrowRight' ? amount : 0;
    const dy = event.key==='ArrowUp' ? -amount : event.key==='ArrowDown' ? amount : 0;
    const projection = displayed.find(item=>item.id===card.id);
    if (button.dataset.knowMeField === 'title') {
      card.x = snap(projection.x+dx); card.y = snap(projection.y+dy);
    } else {
      card.width = Math.max(KNOW_ME_MIN_WIDTH,Math.min(KNOW_ME_MAX_WIDTH,snapSize(card.width+dx)));
      card.height = ceilSize(Math.max(KNOW_ME_MIN_HEIGHT,card.height+dy,minimumHeight(elements.get(card.id),card.width)));
    }
    paint(card.id,{manual:true}); flush();
    elements.get(card.id).scrollIntoView({block:'nearest',inline:'nearest'});
  });
  listen(root,'pointerdown',event=>{
    root.classList.remove('know-me-keyboard');
    suppressClick=false;
    const field = event.target.closest('[data-know-me-field]');
    const color = event.target.closest('[data-know-me-action="palette"]');
    if (readOnly) return;
    touchTarget = event.pointerType === 'touch' ? (field || color) : null;
    const button = event.target.closest('[data-know-me-action="resize"]') || (field?.readOnly && field.dataset.knowMeField==='title' ? field : null);
    if (!button || event.button !== 0 || gesture) return;
    if (button.dataset.knowMeAction==='resize') event.preventDefault();
    if (flush() !== true) return;
    const id = button.closest('[data-know-me-id]').dataset.knowMeId;
    const action = button.dataset.knowMeAction==='resize' ? 'resize' : 'move';
    historyGroup = `know-me:${action}:${id}:${win.crypto.randomUUID()}`;
    gesture = {id,action,button,pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,scrollX:scroll.scrollLeft,scrollY:scroll.scrollTop,base:clone(cards),projection:clone(displayed.find(card=>card.id===id)),others:clone(displayed.filter(card=>card.id!==id)),moved:false};
    button.setPointerCapture(event.pointerId); button.focus();
  });
  listen(doc,'pointerdown',event=>{
    if (!backgroundTools.contains(event.target)) closeBackground();
    if (paletteDialog.open && !paletteDialog.contains(event.target) && !paletteReturn?.contains(event.target)) closePalette(false);
  });
  listen(paletteDialog,'focusout',event=>{ if (paletteDialog.open && event.relatedTarget && !paletteDialog.contains(event.relatedTarget)) closePalette(false); });
  listen(doc,'pointermove',event=>{
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const dx = event.clientX-gesture.clientX+scroll.scrollLeft-gesture.scrollX;
    const dy = event.clientY-gesture.clientY+scroll.scrollTop-gesture.scrollY;
    if (!gesture.moved && Math.hypot(dx,dy)<4) return;
    gesture.moved=true; touchTarget=null;
    root.classList.add('know-me-manipulating');
    cards = clone(gesture.base);
    const card = cardFor(gesture.id);
    const {projection,others} = gesture;
    if (gesture.action === 'move') Object.assign(card,snapKnowMeMove({...projection,x:projection.x+dx,y:projection.y+dy},others));
    else {
      const width = snapKnowMeResize({...projection,width:card.width+dx,height:KNOW_ME_MIN_HEIGHT},others).width;
      const height = Math.max(KNOW_ME_MIN_HEIGHT,card.height+dy);
      Object.assign(card,{width},snapKnowMeResize({...projection,width,height},others,minimumHeight(elements.get(card.id),width)));
    }
    paint(card.id,{manual:true});
  });
  function finishGesture(event,cancel=false) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const current = gesture;
    if (cancel) cards = clone(current.base);
    gesture = null;
    if (current.button.hasPointerCapture(current.pointerId)) current.button.releasePointerCapture(current.pointerId);
    root.classList.remove('know-me-manipulating');
    if (current.moved) {
      suppressClick=true;
      win.setTimeout(()=>{ suppressClick=false; },0);
      paint(current.id,{persistLayout:!cancel,manual:!cancel});
      if (!cancel) flush();
    }
  }
  // Capture can be dropped mid-gesture; document listeners keep tracking until the pointer is released.
  listen(doc,'pointerup',event=>finishGesture(event));
  listen(doc,'pointercancel',event=>finishGesture(event,true));
  const observer = new win.ResizeObserver(()=>{
    if (destroyed || gesture?.moved || !scroll.clientWidth) return;
    const width = availableWidth();
    if (width !== paintedWidth) paint(null,{persistLayout:false,width});
  });
  observer.observe(scroll);
  const unsubscribe = subscribe(localize);
  applyBackground(); paint(null,{persistLayout:false}); localize();
  return {
    flush,
    refresh,
    hasDraft,
    isDirty,
    isComposing,
    destroy({discard=false}={}) {
      if (destroyed) return true;
      return afterSave(discard || flush(),saved=>{
        if (!saved) return false;
        stopTimer(); observer.disconnect(); unsubscribe(); controller.abort();
        if (paletteDialog.open) paletteDialog.close();
        destroyed = true; root.remove();
        return true;
      });
    }
  };
}
