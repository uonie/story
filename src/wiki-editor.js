import { attr, t, ui } from './i18n.js';
import { eventMarkdownURL, planEventMarkdownEdit } from './event-markdown.js';
import { WIKI_TAGS, WIKI_TEXT_LIMIT, WIKI_TITLE_LIMIT } from './wiki-model.js';
import { paintSaveChip, SAVE_FAILED, saveChip } from './save-result.js';
import { wikiLinkMarkdown } from './wiki-markdown.js';

const toolGroups = [
  [['heading1','H1'],['heading2','H2']],
  [['bold','B'],['italic','I'],['strike','S']],
  [['inlineCode','`x`'],['blockCode','{ }']],
  [['bullets','\u2022'],['numbers','1.'],['tasks','\u2611']],
  [['quote','\u275d'],['table','\u25a6'],['link',null],['mention','@']]
];
const mentionGroups = ['node','track','card'];

// `meta` ({tag,date,time,lockTag,defaultDate}) adds the optional Tag / date / time row under the title.
export function createWikiEditor(slot,{base,meta,renderPreview,listPages,listMentions,onSave,onCancel,onDraftChange,clearError}) {
  const doc = slot.ownerDocument, win = doc.defaultView;
  const form = doc.createElement('form'); form.className = 'wiki-editor';
  const metaRow = meta ? `
    <div class="wiki-edit-meta">
      <div class="wiki-seg" role="radiogroup" ${attr('aria-label','wiki.tag')}>
        ${['',...WIKI_TAGS].map(tag=>`<label data-tag="${tag}"${meta.lockTag && tag ? ' class="is-locked"' : ''}><input type="radio" name="tag" value="${tag}"${meta.lockTag && tag ? ' disabled' : ''}><span>${tag ? tag.toUpperCase() : ui('wiki.noTag')}</span></label>`).join('')}
      </div>
      <div class="wiki-edit-when-group" data-when="tag">
        <input class="wiki-edit-when" type="date" name="date" ${attr('aria-label','wiki.date')} ${attr('title','wiki.date')}>
        <input class="wiki-edit-when" type="time" name="time" ${attr('aria-label','wiki.clock')} ${attr('title','wiki.clock')}>
      </div>
    </div>` : '';
  form.innerHTML = `
    <div class="wiki-edit-header">
      <input class="wiki-title-input" type="text" name="title" maxlength="${WIKI_TITLE_LIMIT}" required ${attr('aria-label','wiki.title')} ${attr('placeholder','wiki.title')}>
      <button type="button" data-wiki-cancel>${ui('取消')}</button>
      <button type="submit" class="primary" data-wiki-save>${ui('保存')}</button>
    </div>${metaRow}
    <div class="wiki-tools" role="toolbar" ${attr('aria-label','wiki.tools')}></div>
    <div class="wiki-mode-tabs" role="tablist">
      <button type="button" role="tab" data-mode="edit" aria-selected="true">${ui('wiki.editTab')}</button>
      <button type="button" role="tab" data-mode="preview" aria-selected="false">${ui('wiki.previewTab')}</button>
    </div>
    <div class="wiki-split" data-mode="edit">
      <section class="wiki-source-pane">
        <label for="wiki-markdown-source">${ui('wiki.markdown')}</label>
        <textarea id="wiki-markdown-source" name="markdown" maxlength="${WIKI_TEXT_LIMIT}" spellcheck="false"></textarea>
      </section>
      <section class="wiki-preview-pane">
        <span>${ui('wiki.preview')}</span>
        <div class="wiki-markdown wiki-preview" role="region" ${attr('aria-label','wiki.preview')} tabindex="0"></div>
      </section>
    </div>
    <div class="wiki-picker" hidden>
      <input type="text" role="combobox" autocomplete="off" aria-controls="wiki-picker-list" aria-expanded="false">
      <ul id="wiki-picker-list" role="listbox"></ul>
      <p class="wiki-picker-empty" hidden>${ui('wiki.noTargets')}</p>
    </div>
    <div class="wiki-edit-footer">
      ${saveChip('wiki-dirty save-chip-above')}
      <span class="wiki-count"></span>
      <span class="wiki-hint">${ui('wiki.hint')}</span>
    </div>`;
  const find = selector=>form.querySelector(selector);
  const title = form.elements.title, source = form.elements.markdown, preview = find('.wiki-preview');
  const toolbar = find('.wiki-tools'), split = find('.wiki-split'), tabs = find('.wiki-mode-tabs');
  const picker = find('.wiki-picker'), input = picker.querySelector('input');
  const list = picker.querySelector('ul'), noMatches = find('.wiki-picker-empty');
  const save = find('[data-wiki-save]'), cancel = find('[data-wiki-cancel]');
  const dirty = find('.wiki-dirty'), count = find('.wiki-count');
  let busy = false, composing = false, previewFrame = 0, headings = [];
  // A save that started (setBusy) but left the editor open was rejected; stay red until the next save starts.
  let failed = false, saveStarts = 0, destroyed = false;
  let pickerMode, selection, choices = [], active = -1;
  const listeners = new AbortController();
  const listen = (element,type,handler)=>element.addEventListener(type,handler,{signal:listeners.signal});
  title.value = base?.title ?? ''; source.value = base?.markdown ?? '';
  const metaInit = meta && {tag:meta.tag ?? null,date:meta.date ?? null,time:meta.time ?? null};
  const readMeta = ()=>{
    if (!meta) return null;
    const tag = form.elements.tag.value || null;
    return {tag,date:tag ? form.elements.date.value || null : metaInit.date,time:tag ? form.elements.time.value || null : metaInit.time};
  };
  function paintMeta() {
    if (!meta) return;
    const {tag} = readMeta();
    for (const label of form.querySelectorAll('.wiki-edit-meta .wiki-seg label')) label.classList.toggle('is-on',label.dataset.tag === (tag ?? ''));
    for (const field of form.querySelectorAll('.wiki-edit-meta [data-when="tag"]')) field.hidden = !tag;
  }
  if (meta) {
    for (const radio of form.elements.tag) radio.checked = radio.value === (metaInit.tag ?? '');
    form.elements.date.value = metaInit.date ?? ''; form.elements.time.value = metaInit.time ?? '';
  }
  const metaChanged = ()=>{
    if (!meta) return false;
    const now = readMeta();
    return now.tag !== metaInit.tag || (!!now.tag && (now.date !== metaInit.date || now.time !== metaInit.time));
  };
  const changed = ()=>title.value !== (base?.title ?? '') || source.value !== (base?.markdown ?? '') || metaChanged();

  const label = command=>command.startsWith('heading') ? t('wiki.heading',{level:command.at(-1)}) : t(`wiki.${command}`);
  for (const [index,group] of toolGroups.entries()) {
    if (index) {
      const gap = doc.createElement('span'); gap.className = 'wiki-tool-sep'; gap.setAttribute('aria-hidden','true');
      toolbar.append(gap);
    }
    for (const [command,glyph] of group) {
      const control = doc.createElement('button');
      control.type = 'button'; control.dataset.command = command; control.title = label(command);
      control.setAttribute('aria-label',control.title);
      if (command === 'link') {
        control.innerHTML = '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M7 10.5 5.5 12a2.1 2.1 0 0 1-3-3L5 6.5a2.1 2.1 0 0 1 3 0m1-1L10.5 4a2.1 2.1 0 0 1 3 3L11 9.5a2.1 2.1 0 0 1-3 0M6 10l4-4"/></svg>';
      } else control.textContent = glyph;
      toolbar.append(control);
    }
  }
  function status() {
    const edited = changed();
    if (busy) paintSaveChip(dirty,'saving','wiki.saving');
    else if (failed) paintSaveChip(dirty,'error',SAVE_FAILED);
    else paintSaveChip(dirty,edited ? 'draft' : 'saved',edited ? 'wiki.unsaved' : 'wiki.synced');
    dirty.classList.toggle('is-dirty',edited);
    count.textContent = t('wiki.chars',{count:[...source.value].length});
  }
  function paint() {
    win.cancelAnimationFrame(previewFrame); previewFrame = 0;
    const top = preview.scrollTop;
    headings = renderPreview(preview,source.value);
    preview.scrollTop = top;
  }
  function schedulePaint() {
    if (!previewFrame) previewFrame = win.requestAnimationFrame(paint);
  }
  function setMode(mode) {
    split.dataset.mode = mode;
    for (const tab of tabs.children) tab.setAttribute('aria-selected',String(tab.dataset.mode === mode));
    if (mode === 'preview') paint();
  }
  function closePicker(focus) {
    if (!pickerMode) return;
    pickerMode = null; picker.hidden = true;
    input.setAttribute('aria-expanded','false'); input.removeAttribute('aria-activedescendant');
    if (focus) source.focus({preventScroll:true});
  }
  const options = ()=>[...list.querySelectorAll('[role=option]')];
  function select(index,scroll=false) {
    active = index;
    const all = options();
    for (const [i,option] of all.entries()) option.setAttribute('aria-selected',String(index === i));
    const option = all[index];
    if (!option) { input.removeAttribute('aria-activedescendant'); return; }
    input.setAttribute('aria-activedescendant',option.id);
    if (scroll) option.scrollIntoView({block:'nearest'});
  }
  function lookUp() {
    const query = input.value.trim(), needle = query.replace(/^#/,'').toLowerCase();
    const mention = pickerMode === 'mention';
    const all = mention ? listMentions() : query.startsWith('#') ? headings : [...headings,...listPages()];
    const href = pickerMode === 'link' && eventMarkdownURL(query,doc.baseURI);
    const counts = new Map(), signature = ({kind,label,context})=>JSON.stringify([kind,label,context]);
    for (const item of all) counts.set(signature(item),(counts.get(signature(item)) ?? 0)+1);
    choices = all.filter(({label,context,ids,kind,href})=>[label,context,...(ids ?? []),kind === 'anchor' ? decodeURIComponent(href) : '']
      .some(value=>value?.toLowerCase().includes(needle)));
    if (mention) choices = mentionGroups.flatMap(kind=>choices.filter(item=>item.kind === kind));
    choices = choices.slice(0,40);
    if (href) choices.unshift({kind:'url',label:query,href});
    const rows = [];
    let group;
    for (const [i,item] of choices.entries()) {
      if (mention && item.kind !== group) {
        group = item.kind;
        const header = doc.createElement('li');
        header.className = 'wiki-picker-group'; header.setAttribute('role','presentation');
        header.textContent = t(`wiki.group.${group}`);
        rows.push(header);
      }
      const option = doc.createElement('li'), text = doc.createElement('span');
      option.id = `wiki-picker-option-${i}`; option.dataset.option = i; option.setAttribute('role','option');
      text.textContent = item.label;
      if (!mention) {
        const badge = doc.createElement('span');
        badge.className = 'wiki-kind'; badge.textContent = t(`wiki.kind.${item.kind}`);
        option.append(badge);
      } else option.dataset.kind = item.kind;
      const path = [item.context || (item.ids?.length && !mention ? t('wiki.root') : ''),counts.get(signature(item)) > 1 ?
        (item.ids?.join(' / ') ?? item.href) : ''].filter(Boolean).join(' \u00b7 ');
      if (path) {
        const detail = doc.createElement('small'); detail.textContent = path; text.append(detail);
      }
      option.append(text);
      if (item.paused) {
        const paused = doc.createElement('span');
        paused.className = 'wiki-paused'; paused.textContent = t('wiki.paused');
        option.append(paused);
      }
      rows.push(option);
    }
    list.replaceChildren(...rows);
    noMatches.hidden = !!choices.length; select(choices.length ? 0 : -1);
  }
  function openPicker(mode,range=[source.selectionStart,source.selectionEnd]) {
    if (busy || composing) return;
    if (pickerMode === mode) { input.focus(); return; }
    if (mode === 'link' && previewFrame) paint();
    pickerMode = mode; selection = range;
    picker.dataset.mode = mode; picker.hidden = false; input.value = '';
    const text = t(mode === 'mention' ? 'wiki.findMention' : 'wiki.findLink');
    input.placeholder = text; input.setAttribute('aria-label',text); input.setAttribute('aria-expanded','true');
    lookUp(); input.focus({preventScroll:true});
  }
  function apply(plan) {
    for (const {start,end,text} of [...plan.edits].sort((a,b)=>b.start-a.start)) source.setRangeText(text,start,end);
    source.focus({preventScroll:true}); source.setSelectionRange(...plan.selection);
    clearError(); schedulePaint(); status(); onDraftChange();
  }
  function choose(index) {
    const item = choices[index];
    if (!pickerMode || !item || busy || composing) return;
    const [start,end] = selection, label = (pickerMode === 'link' ? source.value.slice(start,end).trim() : '') || item.label;
    const text = wikiLinkMarkdown(label,item.href), caret = start+text.length;
    closePicker(false); apply({edits:[{start,end,text}],selection:[caret,caret]});
  }
  listen(form,'click',event=>{
    const control = event.target.closest('button');
    if (!control || busy || composing) return;
    if (control === cancel) { onCancel(); return; }
    if (tabs.contains(control)) { setMode(control.dataset.mode); return; }
    const command = control.dataset.command;
    if (!command) return;
    if (command === 'link' || command === 'mention') { openPicker(command); return; }
    closePicker(false);
    const plan = planEventMarkdownEdit(source.value,source.selectionStart,source.selectionEnd,command,
      [1,2].map(number=>t('wiki.column',{number})));
    if (plan) apply(plan);
  });
  listen(doc,'pointerdown',event=>{
    if (!picker.contains(event.target) && !toolbar.contains(event.target) && !composing) closePicker(false);
  });
  listen(list,'pointerdown',event=>event.preventDefault());
  listen(list,'click',event=>{
    const option = event.target.closest('[data-option]');
    if (option) choose(Number(option.dataset.option));
  });
  listen(form,'submit',async event=>{
    event.preventDefault();
    if (busy || composing || pickerMode) return;
    const starts = saveStarts;
    await onSave({title:title.value,markdown:source.value,...(meta && {meta:readMeta()})});
    if (!destroyed && !busy && saveStarts !== starts) { failed = true; status(); onDraftChange(); }
  });
  listen(form,'input',event=>{
    if (composing || event.isComposing) return;
    if (event.target === input && pickerMode) { lookUp(); return; }
    if (meta && event.target.closest?.('.wiki-edit-meta')) { paintMeta(); status(); clearError(); onDraftChange(); return; }
    if (event.target === title || event.target === source) {
      if (event.target === source) {
        schedulePaint();
        const caret = source.selectionStart;
        if (event.data?.endsWith('@') && caret === source.selectionEnd && source.value[caret-1] === '@') {
          status(); clearError(); onDraftChange(); openPicker('mention',[caret-1,caret]); return;
        }
      }
      status(); clearError(); onDraftChange();
    }
  });
  listen(form,'compositionstart',()=>{ composing = true; onDraftChange(); });
  listen(form,'compositionend',event=>{
    composing = false;
    if (event.target === input && pickerMode) lookUp();
    else { clearError(); schedulePaint(); status(); }
    onDraftChange();
  });
  listen(form,'keydown',event=>{
    if (busy || composing || event.isComposing || event.keyCode === 229) return;
    const {key} = event, plain = !event.altKey && !event.metaKey && !event.shiftKey;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key.toLowerCase() === 's') {
      event.preventDefault(); event.stopPropagation();
      if (pickerMode) closePicker(false);
      form.requestSubmit(save); return;
    }
    if (event.target === source && key === '.' && event.ctrlKey && plain) {
      event.preventDefault(); event.stopPropagation(); openPicker('mention'); return;
    }
    if (event.target === input && pickerMode) {
      if (key === 'Enter' || key === 'Tab' || key === 'ArrowUp' || key === 'ArrowDown') {
        if (key === 'Tab' && !choices.length) { closePicker(false); return; }
        event.preventDefault(); event.stopPropagation();
        if (key === 'Enter' || key === 'Tab') choose(active);
        else if (choices.length) select((active+choices.length+(key === 'ArrowUp' ? -1 : 1))%choices.length,true);
      }
    }
    if (key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (pickerMode) closePicker(true);
      else onCancel();
    }
  });
  listen(picker,'focusout',event=>{
    if (!picker.contains(event.relatedTarget) && !toolbar.contains(event.relatedTarget) && !composing) closePicker(false);
  });

  listen(form,'change',event=>{
    if (!meta || !event.target.closest?.('.wiki-edit-meta')) return;
    if (event.target.name === 'tag' && event.target.value && !form.elements.date.value) form.elements.date.value = meta.defaultDate ?? '';
    paintMeta(); status(); onDraftChange();
  });
  slot.append(form); paintMeta(); paint(); status();
  return {
    title, source,
    get composing(){ return composing; },
    get changed(){ return changed(); },
    get failed(){ return failed; },
    // Another click on Save is the retry for a WIKI page the store did not take.
    retry() { if (!busy && !composing) form.requestSubmit(save); },
    setBusy(next) {
      if (next) { failed = false; saveStarts++; }
      busy = next; title.readOnly = source.readOnly = save.disabled = cancel.disabled = next;
      toolbar.inert = next; const metaBox = find('.wiki-edit-meta'); if (metaBox) metaBox.inert = next;
      form.setAttribute('aria-busy',String(next));
      status();
    },
    refresh() { paint(); status(); },
    destroy() { destroyed = true; listeners.abort(); win.cancelAnimationFrame(previewFrame); form.remove(); }
  };
}
