import { SHARE_MODULES } from './share-modules.js';
import { attr, setText, subscribe, t, ui } from './i18n.js';

const esc = value => String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const moduleLabel = module => module==='architecture' ? 'ARCH' : module.toUpperCase();
const modules = values => values.map(module=>`<span lang="en" class="share-pill">${moduleLabel(module)}</span>`).join('');
const control = (action,key,{cls='',label='',id=''}={}) =>
  `<button type="button" data-share-action="${action}" data-id="${esc(id)}"${cls?` class="${cls}"`:''}${label?` aria-label="${esc(label)}"`:''}>${ui(key)}</button>`;
const actions = (...buttons) => `<div class="dialog-actions">${buttons.join('')}</div>`;
const close = () => control('close','account.close');
const back = () => control('back','share.back');
const sameGrant = (a,b) => a?.id===b?.id && a?.version===b?.version;

export function createCustomerSharing({app,hosted,notify,onNavigation,onIndex}) {
  const inbox = app.querySelector('#share-invitations'), leave = app.querySelector('#share-leave');
  const scope = app.querySelector('#share-readonly'), logo = app.querySelector('#share-logo');
  const dialog = document.createElement('dialog');
  dialog.id = 'customer-sharing';dialog.className = 'account-dialog share-dialog';
  dialog.setAttribute('aria-labelledby','customer-sharing-title');
  dialog.innerHTML = '<div class="share-notices" data-share-notices aria-live="assertive" hidden></div><h2 id="customer-sharing-title"></h2><div data-share-body></div><p data-share-error role="alert" hidden></p>';
  app.append(dialog);
  const title = dialog.querySelector('h2'), body = dialog.querySelector('[data-share-body]'), alert = dialog.querySelector('[data-share-error]');
  const notices = dialog.querySelector('[data-share-notices]');
  let owned = [], received = [], selection = null, scene = null, request = null, working = null;
  const owns = (id,accepted=false) => owned.some(entry=>entry.customerId===id&&(!accepted||entry.accepted));
  const invitations = () => received.filter(entry=>entry.status==='pending');
  const entryFor = id => received.find(entry=>entry.shareId===id&&entry.status==='accepted');
  const post = (path,body) => hosted.shareRequest(path,{method:'POST',body:JSON.stringify(body)});
  const manage = (customerId,action,more={}) => post('shares/owner',{customerId,action,...more});
  const response = ({shareId,id,version},action) => post(`shares/${shareId}`,{id,version,action});

  // Prefix, owner and suffix are separate spans so only the owner name ellipsizes; the full label stays in title/aria-label.
  // The pill is rebuilt only when its text changes, so an unchanged share poll leaves the header untouched.
  let painted = '';
  function paintScope() {
    const key = scope.dataset.shareScope;
    if (!key || !selection) return;
    const owner = selection.owner, label = t(key,{owner}), [prefix,suffix] = t(key,{owner:'\u0000'}).split('\u0000');
    const text = [prefix,owner,suffix,label].join('\u0000');
    if (text===painted && scope.childElementCount) return;
    painted = text;
    const part = (name,text) => { const span = document.createElement('span');span.dataset.sharePart = name;span.textContent = text;return span; };
    scope.replaceChildren(part('prefix',prefix),part('owner',owner),part('suffix',suffix));
    scope.title = label;scope.setAttribute('aria-label',label);
  }
  subscribe(paintScope);

  // The pill stays beside the title only while title, pill (up to its 320px cap) and buttons fit one row with 24px to spare for wider fonts;
  // otherwise .share-pill-row gives it its own row, as below 900px. Widths are read in a max-content measuring mode, so the decision
  // is the same whichever layout is showing and toggling the class cannot feed back into it.
  const header = scope?.closest('header'), identity = header?.querySelector('.page-identity'), buttons = header?.querySelector('.header-actions');
  // Everything the decision depends on apart from fonts: header content width, body class, language and the text, visibility,
  // classes and images of title, pill and buttons. While it is unchanged nothing is measured and no class is touched.
  const layoutKey = () => [fitWidth,document.body.className,document.documentElement.lang,...[identity,scope,buttons].flatMap(root=>[root,...root.querySelectorAll('*')].map(element=>
    `${element.hidden?1:0}|${element.getAttribute('class')??''}|${element.getAttribute('src')??''}|${[...element.childNodes].filter(node=>node.nodeType===3).map(node=>node.data).join('')}`))].join('\u0001');
  let fitFrame = 0, fitWidth = -1, fitted = null;
  function fitScope() {
    fitFrame = 0;fitted = layoutKey();
    let row = false;
    if (!scope.hidden && scope.childElementCount && document.body.classList.contains('share-readonly')) {
      header.classList.add('share-pill-measure');
      const width = element => element.getBoundingClientRect().width, style = getComputedStyle(header), gap = parseFloat(style.columnGap)||0;
      const room = header.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const need = width(identity) + gap + parseFloat(getComputedStyle(scope).marginLeft) + width(scope) + gap + width(buttons) + 24;
      header.classList.remove('share-pill-measure');
      row = need>room;
    }
    if (row!==header.classList.contains('share-pill-row')) header.classList.toggle('share-pill-row',row);
  }
  const refit = force => { if (!fitFrame && (force===true || layoutKey()!==fitted)) fitFrame = requestAnimationFrame(fitScope); };
  if (header && identity && buttons) {
    new ResizeObserver(([entry]) => { if (entry.contentRect.width!==fitWidth) { fitWidth = entry.contentRect.width;refit(); } }).observe(header);
    new MutationObserver(refit).observe(header,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden']});
    new MutationObserver(refit).observe(document.body,{attributes:true,attributeFilter:['class']});
    document.fonts?.ready.then(()=>refit(true));
  }

  function paintSelection() {
    const active = !!selection, snapshot = selection?.snapshot;
    if (leave.hidden===active) leave.hidden = !active;
    if (active) {
      const granted = (snapshot ?? entryFor(selection.shareId) ?? selection).modules ?? [];
      const key = SHARE_MODULES.every(module=>granted.includes(module)) ? 'share.fromAll' : 'share.fromSome';
      if (scope.dataset.shareScope!==key) scope.dataset.shareScope = key;
      paintScope();
    } else if (scope.dataset.shareScope || scope.childNodes.length) {
      delete scope.dataset.shareScope;painted = '';
      scope.replaceChildren();scope.removeAttribute('title');scope.removeAttribute('aria-label');
    }
    const image = logo.querySelector('img'), logoURL = snapshot?.logo ?? null;
    if (logoURL!==image.getAttribute('src')) {
      if (logoURL) image.src = logoURL;
      else image.removeAttribute('src');
    }
    if (logo.hidden!==!logoURL) logo.hidden = !logoURL;
    onNavigation();
  }
  function updateIndex(next) {
    owned = next.owned;
    received = next.received;
    const count = invitations().length;
    if (inbox.hidden!==!count) inbox.hidden = !count;
    if (inbox.dataset.i18n!=='share.invitations' || inbox.dataset.i18nParams!==JSON.stringify({count}) || inbox.textContent!==t('share.invitations',{count}))
      setText(inbox,'share.invitations',{count});
    onIndex();
    if (scene?.type==='owner') syncCenter(scene);
    if (!working && scene?.type==='invitation' && !sameGrant(scene.entry,invitations().find(entry=>entry.id===scene.entry.id))) showInbox();
  }
  function clearSelection(key) {
    if (!selection) return;
    selection = null;
    if (scene?.type==='leave') endDialog();
    paintSelection();
    if (key) {
      app.querySelector('#home-button').focus({preventScroll:true});
      notify(t(key),true);
    }
  }
  function reset() {
    request?.abort();request = null;
    endDialog();clearSelection();
    updateIndex({owned:[],received:[]});
  }
  async function refresh() {
    if (hosted.blocked||document.hidden) return;
    request?.abort();
    const controller = new AbortController(), {signal} = controller, target = selection;
    request = controller;
    const current = () => request===controller && !hosted.blocked && !document.hidden;
    const stillSelected = () => current() && selection===target;
    try {
      const next = await hosted.shareRequest('shares',{signal});
      if (!current()) return;
      updateIndex(next);
      if (!target || !stillSelected()) return;
      const entry = entryFor(target.shareId);
      if (!entry || target.id!==entry.id) { clearSelection('share.closed');return; }
      // target.grant is the latest confirmed grant; it survives suspend() so a grant narrowed while hidden is still noticed.
      const changed = !sameGrant(entry,target.grant);
      target.grant = {id:entry.id,version:entry.version};
      if (!sameGrant(entry,target.snapshot) && target.snapshot) {
        target.snapshot = target.etag = undefined;paintSelection();
      } else if (changed) paintSelection();
      const detail = await hosted.shareRequest(`shares/${target.shareId}`,{conditional:true,etag:target.etag,signal});
      if (!stillSelected() || detail===null) return;
      const {value,etag} = detail;
      if (value.id!==entry.id || value.version<entry.version) { clearSelection('share.closed');return; }
      target.name = value.name;target.owner = value.owner;target.snapshot = value;target.etag = etag;
      if (value.version>target.grant.version) target.grant = {id:value.id,version:value.version};
      paintSelection();
    } catch (error) {
      if (!current()) return;
      if (target&&stillSelected()) clearSelection(error.code==='share_missing'?'share.closed':'share.unavailable');
      if (error.code==='share_missing') updateIndex({owned,received:received.filter(entry=>entry.id!==target?.id)});
      else if (!target&&(received.length||owned.length)) {
        updateIndex({owned:[],received:[]});notify(t('share.unavailable'),true);
      } else if (target) updateIndex({owned:[],received:[]});
      else if (!received.length&&!owned.length) notify(error.message,true);
    } finally {
      if (request===controller) request=null;
    }
  }
  function suspend() {
    request?.abort();request = null;
    if (selection?.snapshot) {
      selection.snapshot = selection.etag = undefined;
      paintSelection();
    }
  }
  window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',()=>document.hidden?suspend():void refresh());
  window.addEventListener('pagehide',suspend);
  window.addEventListener('pageshow',event=>{if(event.persisted)void refresh();});
  window.setInterval(refresh,15000);
  hosted.attachShares(reset,refresh);
  subscribe(()=>{if(scene?.type==='inbox')showInbox();else if(scene?.type==='owner')paintCenter(scene);});
  inbox.onclick = showInbox;
  leave.onclick = () => {
    if (!selection?.snapshot) return;
    const {name,shareId,id,snapshot:{version}} = selection;
    confirmRemoval({type:'leave',entry:{name,shareId,id},grant:{id,version}},'share.leave');
  };

  function display(current,key,markup,focus) {
    scene = current;setText(title,key);body.innerHTML = markup;
    dialog.classList.toggle('share-center-dialog',current.type==='owner');
    alert.hidden = true;alert.textContent = '';
    if (!dialog.open) dialog.showModal();
    const control = focus ? dialog.querySelector(focus) : body.querySelector('button');
    control?.focus({preventScroll:true});
  }
  let opener = null;
  function endDialog() {
    scene = null;working = null;dialog.inert = false;
    body.replaceChildren();alert.textContent = '';title.textContent = '';
    notices.replaceChildren();notices.hidden = true;
    if (dialog.open) dialog.close();
    const target = opener;opener = null;
    if (target?.isConnected && !target.hidden && !target.closest('[hidden],dialog:not([open])')) target.focus({preventScroll:true});
  }
  dialog.oncancel = event => { event.preventDefault();if(!working)endDialog(); };
  function showInbox() {
    const pending = invitations();
    display({type:'inbox'},'share.inbox',`${pending.length?`<ul class="share-members">${pending.map(entry=>
      `<li><p>${ui('share.invitedBy',{name:entry.name,owner:entry.owner})}</p>${modules(entry.modules)}${actions(control('review','share.inbox',{id:entry.id}))}</li>`
    ).join('')}</ul>`:`<p>${ui('share.noInvitations')}</p>`}${actions(close())}`);
  }
  function review(entry) {
    if (!entry) return showInbox();
    display({type:'invitation',entry},'share.inbox',`<p>${ui('share.invitedBy',{name:entry.name,owner:entry.owner})}</p><div class="share-tags"><span class="share-pill">${ui('share.readOnly')}</span>
      ${modules(entry.modules)}</div><p>${ui('share.inviteHint')}</p>
      ${actions(back(),control('decline','share.decline'),control('accept','share.accept',{cls:'primary'}))}`);
  }
  const sameModules = (a,b) => a.length===b.length && a.every(module=>b.includes(module));
  const chips = (action,id,selected,label) => SHARE_MODULES.map(module=>
    `<button type="button" class="share-chip" data-share-action="${action}" data-id="${esc(id)}" data-module="${module}" aria-pressed="${selected.includes(module)}" aria-label="${esc(label(moduleLabel(module)))}"><span lang="en">${moduleLabel(module)}</span></button>`).join('');
  const visible = () => owned.filter(entry=>!entry.archived);
  const shared = entry => entry?.grants.filter(grant=>grant.modules.length)??[];
  const ownedEntry = id => visible().find(entry=>entry.customerId===id);
  function focusKey(element) {
    if (!element || !dialog.contains(element)) return null;
    if (element.name==='username') return 'input[name=username]';
    const {shareAction,id='',module=''} = element.dataset;
    return shareAction ? `[data-share-action="${shareAction}"][data-id="${CSS.escape(id)}"][data-module="${module}"]` : null;
  }
  function keepFocus(paint,fallback) {
    const key = focusKey(document.activeElement);
    paint();
    (key&&dialog.querySelector(key) || fallback&&dialog.querySelector(fallback))?.focus({preventScroll:true});
  }
  function paintList(center) {
    const people = new Set(visible().flatMap(entry=>entry.grants.map(grant=>grant.username)));
    setText(center.summary,'share.summary',{customers:visible().filter(entry=>entry.grants.length).length,people:people.size});
    const item = (id,name,count) => `<li><button type="button" class="share-customer" data-share-action="select" data-id="${esc(id)}" data-module=""${center.customerId===id?' aria-current="true"':''}>
      <strong>${esc(name)}</strong><small>${count?ui('share.people',{count}):ui('share.notShared')}</small></button></li>`;
    const others = visible().filter(entry=>entry.customerId!==center.current?.id&&entry.grants.length);
    const current = center.current && `<h3>${ui('share.current')}</h3><ul>${item(center.current.id,ownedEntry(center.current.id)?.name??center.current.name,ownedEntry(center.current.id)?.grants.length??0)}</ul>`;
    center.list.innerHTML = `${current||''}${others.length?`<h3>${ui('share.sharedGroup')}</h3><ul>${others.map(entry=>item(entry.customerId,entry.name,entry.grants.length)).join('')}</ul>`:''}
      ${!current&&!others.length?`<p>${ui('share.noCustomers')}</p>`:''}`;
  }
  function paintDetail(center) {
    const {data} = center, levels = `<button type="button" class="share-levels" data-share-action="levels" data-id="" data-module="">‹ ${ui('share.allCustomers')}</button>`;
    if (!center.customerId) { center.detail.innerHTML = `<p>${ui(visible().some(entry=>entry.grants.length)?'share.pick':'share.noCustomers')}</p>`;return; }
    if (!data) { center.detail.innerHTML = `${levels}<p role="status">${center.failed?esc(center.failed):ui('share.loading')}</p>`;return; }
    const invite = center.inviteModules;
    const rows = data.grants.map(grant=>{
      const selected = center.desired.get(grant.id)??grant.modules, confirming = center.confirm===grant.id;
      return `<li class="share-row"><div class="share-member"><strong>${esc(grant.username)}</strong><span class="share-pill">${ui(grant.status==='accepted'?'share.accepted':'share.pending')}</span>
        ${confirming?'':`<button type="button" class="text-danger share-remove" data-share-action="remove" data-id="${esc(grant.id)}" data-module="" aria-label="${esc(t('share.removeFor',{name:grant.username}))}">${ui('share.remove')}</button>`}</div>
        <div class="share-chips" role="group" aria-label="${esc(t('share.modules'))}">${chips('module',grant.id,selected,module=>t('share.moduleFor',{name:grant.username,module}))}</div>
        ${selected.length?'':`<p class="share-hint">${ui('share.nothingShared')}</p>`}
        ${confirming?`<div class="share-confirm" role="group"><span>${ui('share.removeConfirm',{name:grant.username})}</span>
          <button type="button" data-share-action="cancel-remove" data-id="${esc(grant.id)}" data-module="">${ui('取消')}</button>
          <button type="button" class="danger" data-share-action="confirm-remove" data-id="${esc(grant.id)}" data-module="">${ui('share.remove')}</button></div>`:''}</li>`;
    }).join('');
    center.detail.innerHTML = `${levels}<div class="share-heading"><h3>${esc(data.name)}</h3><span class="share-pill">${ui('share.readOnly')}</span></div>
      <form class="share-invite"><div class="share-invite-line"><input name="username" required maxlength="64" autocomplete="off" autocapitalize="none" spellcheck="false" ${attr('aria-label','share.username')} ${attr('placeholder','share.username')}>
      <button type="submit" class="primary">${ui('share.send')}</button></div>
      <div class="share-chips" role="group" aria-label="${esc(t('share.modules'))}">${chips('invite-module','',invite,module=>t('share.inviteModule',{module}))}</div>
      ${invite.length?'':`<p class="share-hint">${ui('share.nothingShared')}</p>`}</form>
      <p class="share-hint">${ui('share.readOnlyHint')}</p>
      <h4>${ui('share.members',{count:data.grants.length})}</h4>
      ${rows?`<ul class="share-members">${rows}</ul>`:`<p>${ui('share.none')}</p>`}`;
    center.detail.querySelector('input[name=username]').value = center.username;
  }
  function focusFirst(container,preferred) {
    const shown = element => element && element.getClientRects().length;
    [container.querySelector(preferred||'[aria-current=true]'),...container.querySelectorAll('input,button')].find(shown)?.focus({preventScroll:true});
  }
  function syncCenter(center) {
    if (scene!==center) return;
    keepFocus(()=>paintList(center));
    const grants = visible().find(entry=>entry.customerId===center.customerId)?.grants??[], mine = center.data?.grants??[];
    const changed = grants.length!==mine.length || grants.some(grant=>!sameGrant(grant,mine.find(item=>item.id===grant.id)));
    if (center.data && changed && !working && !mine.some(grant=>center.desired.has(grant.id)) && !center.confirm) void load(center,center.customerId,{quiet:true});
  }
  function paintCenter(center,fallback) {
    if (scene!==center) return;
    center.root.dataset.level = center.level;
    keepFocus(()=>{paintList(center);paintDetail(center);},fallback);
  }
  async function load(center,customerId,{quiet=false}={}) {
    const token = center.token = {};
    if (center.customerId!==customerId || !quiet) {
      Object.assign(center,{customerId,data:null,failed:'',confirm:null,username:'',inviteModules:[...SHARE_MODULES]});
    }
    paintCenter(center);
    if (!customerId) return;
    const writes = center.writes.get(customerId);
    try {
      let data = await manage(customerId,'list');
      // A write that finished while this list was in flight is newer; keep it.
      if (center.writes.get(customerId)!==writes) data = center.cache.get(customerId)??data;
      if (center.token===token && center.customerId===customerId) {
        accept(center,customerId,data);paintCenter(center);
        if (center.focusOnLoad && scene===center) { center.focusOnLoad = false;focusFirst(center.detail,'input[name=username]'); }
      }
    } catch (error) {
      if (center.token!==token) return;
      if (center.data) report(error);
      else { center.failed = error.message;paintCenter(center); }
    }
  }
  // Responses are filed under the customer they were issued for, so a late reply never repaints another customer.
  function accept(center,customerId,data,write=false) {
    center.cache.set(customerId,data);
    if (write) center.writes.set(customerId,(center.writes.get(customerId)??0)+1);
    if (center.customerId!==customerId) return false;
    center.data = data;
    return true;
  }
  async function saveScope(center,customerId,id) {
    const wanted = center.desired.get(id), grant = center.cache.get(customerId)?.grants.find(grant=>grant.id===id);
    if (!wanted) return;
    if (!grant || sameModules(grant.modules,wanted)) { if (center.desired.get(id)===wanted) center.desired.delete(id);return; }
    try {
      const data = await manage(customerId,'scope',{id,version:grant.version,modules:wanted});
      if (center.desired.get(id)===wanted) center.desired.delete(id);
      if (accept(center,customerId,data,true)) paintCenter(center);
      void refresh();
    } catch (error) {
      center.desired.delete(id);
      if (scene===center && center.customerId===customerId) {
        report(error);
        void load(center,customerId,{quiet:true});
      } else {
        const name = center.cache.get(customerId)?.name ?? ownedEntry(customerId)?.name ?? '';
        center.cache.delete(customerId);center.writes.set(customerId,(center.writes.get(customerId)??0)+1);
        const message = t('share.scopeFailed',{name,message:error.message});
        if (dialog.open) backgroundNotice(message); else notify(message,true);
      }
      void refresh();
    }
  }
  function toggle(center,id,module) {
    const grant = center.data?.grants.find(grant=>grant.id===id);
    if (!grant || !SHARE_MODULES.includes(module)) return;
    const current = center.desired.get(id)??grant.modules;
    center.desired.set(id,SHARE_MODULES.filter(name=>name===module?!current.includes(name):current.includes(name)));
    alert.hidden = true;paintCenter(center);
    const customerId = center.customerId;
    center.queue = center.queue.then(()=>saveScope(center,customerId,id));
  }
  function showOwner(customerId,from,name) {
    if (from) opener = from;
    const target = customerId ?? visible().find(entry=>entry.grants.length)?.customerId ?? null;
    const center = {type:'owner',current:customerId?{id:customerId,name:name??''}:null,customerId:null,data:null,desired:new Map(),cache:new Map(),writes:new Map(),
      queue:Promise.resolve(),confirm:null,username:'',inviteModules:[...SHARE_MODULES],level:customerId?'detail':'list',failed:''};
    display(center,'share.center',`<div class="share-center"><p class="share-summary"></p><div class="share-panes">
      <nav class="share-list" ${attr('aria-label','share.customerList')}></nav><section class="share-detail"></section></div></div>${actions(close())}`);
    Object.assign(center,{root:body.querySelector('.share-center'),summary:body.querySelector('.share-summary'),list:body.querySelector('.share-list'),detail:body.querySelector('.share-detail')});
    center.focusOnLoad = !!customerId;
    void load(center,target);
    if (!customerId) focusFirst(center.list);
  }
  function confirmRemoval(context,key) {
    display(context,key,`<p><strong>${esc(context.entry.name)}</strong> · ${ui(key)}</p><p>${ui('share.removeHint')}</p>
      ${actions(close(),`<button type="button" data-share-action="confirm" class="danger">${ui('share.confirmRemove',{action:{key}})}</button>`)}`);
  }
  // Background failures for customers no longer shown; kept until dismissed or the dialog closes.
  function backgroundNotice(message) {
    const item = document.createElement('p');
    item.className = 'share-notice';item.setAttribute('role','alert');
    item.innerHTML = `<span>${esc(message)}</span><button type="button" data-share-dismiss>${ui('account.close')}</button>`;
    notices.append(item);notices.hidden = false;
  }
  function report(error) { alert.textContent = error.message;alert.hidden = false; }
  async function run(context,call,done) {
    working = context;dialog.inert = true;
    try {
      const result = await call();
      if (scene===context) {
        dialog.inert = false;
        done(result);
      }
    } catch (error) {
      if (scene===context) {
        report(error);
        if (['share_changed','share_missing','share_archived'].includes(error.code)) {
          if (context.type==='owner') void load(context,context.customerId,{quiet:true});
          void refresh();
        }
      }
    } finally { if (working===context) { working = null;dialog.inert = false; } }
  }
  dialog.addEventListener('input',event=>{ if (scene?.type==='owner' && event.target.name==='username') scene.username = event.target.value; });
  dialog.onsubmit = event => {
    event.preventDefault();
    const center = scene;
    if (working || center?.type!=='owner' || !center.data) return;
    const username = center.username.trim(), modules = [...center.inviteModules], customerId = center.customerId;
    if (!username) return void center.detail.querySelector('input[name=username]')?.reportValidity();
    alert.hidden = true;
    void run(center,()=>center.queue.then(()=>manage(customerId,'invite',{username,modules,revision:center.cache.get(customerId).revision})),data=>{
      notify(t('share.done'));void refresh();
      if (!accept(center,customerId,data,true)) return;
      Object.assign(center,{username:'',inviteModules:[...SHARE_MODULES]});
      paintCenter(center,'input[name=username]');
    });
  };
  dialog.onclick = event => {
    const dismiss = event.target.closest('[data-share-dismiss]');
    if (dismiss) { dismiss.closest('.share-notice')?.remove();notices.hidden = !notices.children.length;return; }
    const button = event.target.closest('[data-share-action]'), current = scene, action = button?.dataset.shareAction;
    if (working||!action||!current) return;
    if (action==='close') return endDialog();
    if (action==='back') return showInbox();
    if (action==='review') return review(invitations().find(entry=>entry.id===button.dataset.id));
    if (current.type==='owner') {
      const {id,module} = button.dataset;
      if (action==='select') {
        current.level = 'detail';
        if (id!==current.customerId) { current.focusOnLoad = !button.getClientRects().length;void load(current,id); } else paintCenter(current);
        if (!button.isConnected || !button.getClientRects().length) focusFirst(current.detail);
        return;
      }
      if (action==='levels') { current.level = 'list';paintCenter(current);return focusFirst(current.list); }
      if (action==='invite-module') {
        current.inviteModules = SHARE_MODULES.filter(name=>name===module?!current.inviteModules.includes(name):current.inviteModules.includes(name));
        return paintCenter(current);
      }
      if (action==='module') return toggle(current,id,module);
      if (action==='remove') { current.confirm = id;return paintCenter(current,`[data-share-action="cancel-remove"][data-id="${CSS.escape(id)}"]`); }
      if (action==='cancel-remove') { current.confirm = null;return paintCenter(current,`[data-share-action="remove"][data-id="${CSS.escape(id)}"]`); }
      if (action==='confirm-remove') {
        const grant = current.data?.grants.find(grant=>grant.id===id);
        if (!grant) return;
        alert.hidden = true;
        const customerId = current.customerId;
        return void run(current,()=>current.queue.then(()=>{
          const latest = current.cache.get(customerId)?.grants.find(item=>item.id===id)??grant;
          return manage(customerId,'remove',{id,version:latest.version});
        }),data=>{
          current.desired.delete(id);notify(t('share.done'));void refresh();
          if (!accept(current,customerId,data,true)) return;
          current.confirm = null;
          paintCenter(current,'input[name=username]');
        });
      }
      return;
    }
    if (action==='accept'||action==='decline' || action==='confirm'&&current.type==='leave') {
      const leaving = current.type==='leave';
      const entry = leaving ? {...current.grant,shareId:current.entry.shareId} : current.entry;
      return void run(current,()=>response(entry,leaving?'leave':action),()=>{
        endDialog();
        updateIndex({owned,received:received.filter(entry=>entry.id!==current.entry.id)});
        if (leaving) clearSelection();
        app.querySelector('#home-button').focus({preventScroll:true});
        notify(t('share.done'));void refresh();
      });
    }
  };
  return {refresh,showOwner,close:clearSelection,owns,get received(){return received;},
    get selection(){return selection;},
    count:id=>shared(ownedEntry(id)).length,
    names:id=>shared(ownedEntry(id)).map(grant=>grant.username),
    customers:()=>visible().filter(entry=>entry.grants.length),
    open(shareId){
      const entry = entryFor(shareId);
      if (!entry || hosted.blocked) { notify(t('share.closed'),true);return; }
      selection = {...entry,grant:{id:entry.id,version:entry.version}};paintSelection();void refresh();
    }
  };
}
