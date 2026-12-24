import { setText, t } from './i18n.js';

// Administrator user management: approval, disable/enable, empty-account deletion, remarks and (owner only) admin
// grants. Sharing permissions are deliberately absent from this panel.
const FILTERS = ['all','pending','disabled','admin'];
const COUNTS = ['customers','tracks','notes','wikis','archs'];
const POLL_MS = 120000;
const CONFIRM_MS = 4000;

export function attachUserManagement(app, privateRequest, canManage, onError) {
  const admin = app.querySelector('#account-admin'), dialog = app.querySelector('#approval-dialog');
  if (!admin || !dialog) return;
  const $ = selector => dialog.querySelector(selector);
  const message = $('[data-user-status]'), shell = $('[data-users]'), list = $('.user-management-list');
  const scroller = $('[data-user-scroll]'), sentinel = $('[data-user-sentinel]'), more = $('[data-user-more]');
  const toolbar = $('[data-user-toolbar]'), search = $('[data-user-search]'), head = $('.user-management-head');
  const deletion = $('[data-user-delete]'), first = $('[data-user-delete-first]'), final = $('[data-user-delete-final]');
  const confirmation = final.elements.username, deleteButton = final.querySelector('button[type=submit]');
  const cancelButton = $('[data-user-delete-cancel]'), refreshButton = $('[data-approval-refresh]'), closeButton = $('[data-user-close]');
  const filterButtons = [...dialog.querySelectorAll('[data-user-filter]')];
  const chipCount = $('[data-user-pending-count]');
  let badge = admin.querySelector('.user-management-badge');
  if (!badge) { badge = document.createElement('span');badge.className = 'user-management-badge';badge.hidden = true;admin.append(badge); }

  const state = {filter:'all',q:'',next:null,users:new Map(),legacy:false,owner:false,loading:false,generation:0};
  let busy = false, target = null, editing = null, searchTimer = 0, pollTimer = 0;
  const manageable = () => { try { return !!canManage(); } catch { return false; } };
  const report = (error,key = null) => setText(message,key ?? (error.code==='invalid_remark' ? 'account.users.invalid_remark' : onError(error)));
  const clearMessage = () => { delete message.dataset.i18n;message.textContent = ''; };

  function setPending(count) {
    const visible = !state.legacy && Number.isInteger(count) && count > 0;
    badge.hidden = !visible;badge.textContent = visible ? String(count) : '';
    if (visible) badge.setAttribute('aria-label',t('account.users.pendingBadge',{count}));
    else badge.removeAttribute('aria-label');
    if (chipCount) { chipCount.hidden = !visible;chipCount.textContent = visible ? String(count) : ''; }
  }

  function query(after) {
    const params = new URLSearchParams();
    if (!state.legacy) {
      if (state.filter !== 'all') params.set('filter',state.filter);
      if (state.q) params.set('q',state.q);
    }
    if (after) params.set('after',after);
    const text = params.toString();
    return `admin/users${text ? `?${text}` : ''}`;
  }

  function enterLegacy() {
    state.legacy = true;state.filter = 'all';state.q = '';search.value = '';
    toolbar.hidden = true;dialog.classList.add('legacy');setPending(0);
  }

  async function fetchPage(reset) {
    if (state.loading && !reset) return;
    const generation = reset ? ++state.generation : state.generation;
    if (reset) { state.next = null;state.users.clear();list.replaceChildren(); }
    state.loading = true;more.hidden = false;setText(more,'account.users.loadingMore');
    let page;
    try { page = await privateRequest(query(reset ? null : state.next)); }
    catch (error) {
      if (generation !== state.generation) return;
      state.loading = false;more.hidden = true;
      if (error.code === 'invalid_request' && !state.legacy && (state.filter !== 'all' || state.q)) {
        enterLegacy();setText(message,'account.users.legacy');return fetchPage(true);
      }
      throw error;
    }
    if (generation !== state.generation) return;
    state.loading = false;
    if (!state.legacy && typeof page?.pendingCount !== 'number') { enterLegacy();setText(message,'account.users.legacy'); }
    state.owner = page?.viewerIsOwner === true;
    dialog.classList.toggle('owner-view',state.owner);
    if (!state.legacy) setPending(page.pendingCount);
    for (const user of page?.users ?? []) {
      const normalized = normalize(user);
      state.users.set(normalized.id,normalized);list.append(row(normalized));
    }
    state.next = typeof page?.next === 'string' ? page.next : null;
    more.hidden = !!state.next || !!state.users.size;
    if (!state.users.size) setText(more,state.q || state.filter !== 'all' ? 'account.users.noMatch' : 'account.management.none');
    // Re-observing fires the observer again when a short page leaves the sentinel visible.
    observer?.unobserve(sentinel);if (state.next) observer?.observe(sentinel);
  }

  // Older servers omit roles and capability flags; derive the conservative legacy behaviour from status alone.
  function normalize(user) {
    const role = user.role === 'admin' ? 'admin' : 'member', member = role === 'member';
    return {...user,role,isOwner:user.isOwner === true,remark:typeof user.remark === 'string' ? user.remark : '',
      canManage:user.canManage ?? member,canPromote:user.canPromote === true,canRevoke:user.canRevoke === true,
      canEditRemark:!state.legacy && user.canEditRemark === true,canDelete:user.canDelete === true};
  }

  function cell(name,key) {
    const element = document.createElement('span');element.className = `user-cell user-cell-${name}`;
    if (key) setText(element,key);
    return element;
  }
  function button(action,key,danger = false) {
    const element = document.createElement('button');element.type = 'button';element.dataset.userAction = action;
    if (danger) element.className = 'danger';
    setText(element,key);return element;
  }

  function row(user) {
    const item = document.createElement('li');
    item.dataset.userId = user.id;item.dataset.userStatus = user.status;item.dataset.userRole = user.isOwner ? 'owner' : user.role;
    const name = cell('name');name.textContent = user.username;name.title = user.username;
    const remark = cell('remark');
    const text = document.createElement('span');text.className = 'user-remark-text';text.textContent = user.remark;text.title = user.remark;
    remark.append(text);
    if (user.canEditRemark) {
      const edit = document.createElement('button');edit.type = 'button';edit.className = 'user-remark-edit';edit.dataset.userAction = 'remark';
      edit.textContent = '✎';edit.title = t('account.users.editRemark');edit.setAttribute('aria-label',`${t('account.users.editRemark')}: ${user.username}`);
      remark.append(edit);remark.dataset.editable = '';
    }
    const role = cell('role',user.isOwner ? 'account.users.owner' : `account.users.${user.role}`);
    const status = cell('status',`account.management.${user.status}`);
    const counts = COUNTS.map(name => {
      const value = Number.isInteger(user[name]) ? user[name] : null;
      const element = cell(`count user-cell-${name}`);element.textContent = value ?? '–';
      if (!value) element.classList.add('zero');
      return element;
    });
    const params = Object.fromEntries(COUNTS.map(name => [name,Number.isInteger(user[name]) ? user[name] : '–']));
    const combined = cell('counts');combined.textContent = COUNTS.map(name => params[name]).join(' · ');
    const titleText = t('account.users.countsTitle',params);
    for (const element of [...counts,combined]) element.title = titleText;
    // Read-only and visually apart from the owned counts: accepted workspaces other users share with this user.
    const sharedValue = Number.isInteger(user.sharedIn) ? user.sharedIn : null;
    const sharedTitle = t('account.users.sharedInTitle',{count:sharedValue ?? '–'});
    const shared = cell('shared-in');shared.textContent = sharedValue ?? '–';shared.title = sharedTitle;
    if (!sharedValue) shared.classList.add('zero');
    if (sharedValue !== null) {
      const badge = document.createElement('span');badge.className = 'user-shared-badge';badge.textContent = `↘${sharedValue}`;
      badge.title = sharedTitle;if (!sharedValue) badge.classList.add('zero');combined.append(' ',badge);
    }
    const joined = cell('joined');joined.textContent = String(user.createdAt ?? '').slice(0,10);
    const actions = cell('actions');
    if (user.isOwner) actions.append(cell('owner-mark','account.users.owner'));
    else if (user.role === 'admin') { if (user.canRevoke) actions.append(button('revoke','account.users.revoke',true)); }
    else if (user.canManage) {
      if (user.status === 'pending') actions.append(button('approve','account.approve'),button('reject','account.reject',true));
      if (user.status === 'approved') actions.append(button('disable','account.management.disable'));
      if (user.status === 'disabled') actions.append(button('enable','account.users.enable'));
      if (user.canPromote) actions.append(button('promote','account.users.promote'));
      if (user.status !== 'pending') {
        if (user.canDelete) actions.append(button('delete','account.users.delete',true));
        else { const note = cell('no-delete');note.textContent = '—';note.title = t('account.users.hasData');note.setAttribute('aria-label',note.title);actions.append(note); }
      }
    }
    item.append(name,remark,role,status,...counts,shared,combined,joined,actions);
    return item;
  }

  function replaceRow(user) {
    const current = list.querySelector(`li[data-user-id="${CSS.escape(user.id)}"]`);
    state.users.set(user.id,user);
    if (current) current.replaceWith(row(user));
  }

  async function refreshUser(user,patch) {
    let fresh = null;
    if (!state.legacy) {
      try {
        const page = await privateRequest(`admin/users?${new URLSearchParams({q:user.username})}`);
        if (typeof page?.pendingCount === 'number') setPending(page.pendingCount);
        fresh = page?.users?.find(item => item.id === user.id);
      } catch { /* Keep the locally patched row; Refresh reloads the list. */ }
    }
    replaceRow(fresh ? normalize(fresh) : {...user,...patch});
  }

  async function run(work) {
    if (busy) return;
    busy = true;shell.inert = deletion.inert = true;
    cancelButton.disabled = refreshButton.disabled = closeButton.disabled = true;
    dialog.setAttribute('aria-busy','true');setText(message,'account.loading');
    const focused = document.activeElement;
    try { await work();if (message.dataset.i18n === 'account.loading') clearMessage(); }
    catch (error) { report(error); }
    finally {
      busy = false;shell.inert = deletion.inert = false;
      cancelButton.disabled = refreshButton.disabled = closeButton.disabled = false;
      dialog.removeAttribute('aria-busy');
      if (focused?.isConnected && !focused.closest('[hidden]')) focused.focus();
      else if (!deletion.hidden) (final.hidden ? first.querySelector('button') : confirmation).focus();
    }
  }

  const post = body => privateRequest('admin/users',{method:'POST',body:JSON.stringify(body)});
  const load = () => fetchPage(true);

  function showList() {
    target = null;deletion.hidden = true;cancelButton.hidden = true;shell.hidden = false;final.reset();deleteButton.disabled = true;
    refreshButton.hidden = false;
  }
  function startDeletion(user) {
    target = user;shell.hidden = true;deletion.hidden = false;first.hidden = false;final.hidden = true;
    cancelButton.hidden = false;refreshButton.hidden = true;
    setText(deletion.querySelector('h3'),'account.management.deleteTitle',{name:user.username});clearMessage();
    first.querySelector('button').focus();
  }

  function resetConfirm(except) {
    for (const element of list.querySelectorAll('[data-confirming]')) if (element !== except) {
      delete element.dataset.confirming;setText(element,`account.users.${element.dataset.userAction}`);
    }
  }

  function startEdit(item,user) {
    if (editing) cancelEdit();
    const holder = item.querySelector('.user-cell-remark');
    const input = document.createElement('input');
    input.className = 'user-remark-input';input.maxLength = 64;input.value = user.remark ?? '';input.autocomplete = 'off';input.spellcheck = false;
    input.title = t('account.users.remarkHint');input.placeholder = t('account.users.remarkHint');
    input.setAttribute('aria-label',`${t('account.users.remark')}: ${user.username}`);
    holder.replaceChildren(input);holder.classList.add('editing');
    editing = {item,user,input};input.focus();input.select();
    input.addEventListener('keydown',event => {
      if (event.key === 'Enter') { event.preventDefault();saveEdit(); }
      else if (event.key === 'Escape') { event.preventDefault();event.stopPropagation();cancelEdit(true); }
    });
    input.addEventListener('blur',() => { if (editing?.input === input) saveEdit(false); });
  }
  function cancelEdit(focus = false) {
    if (!editing) return;
    const {user} = editing;editing = null;
    replaceRow(state.users.get(user.id) ?? user);
    if (focus) list.querySelector(`li[data-user-id="${CSS.escape(user.id)}"] .user-remark-edit`)?.focus();
  }
  // Enter and blur both save; the saving flag drops the blur that follows Enter or the busy-state inert.
  function saveEdit(focus = true) {
    if (!editing || editing.saving || busy) return;
    const current = editing, {user,input} = current, value = input.value.trim();
    if (value === (user.remark ?? '')) return cancelEdit(focus);
    current.saving = true;
    run(async () => {
      try {
        const result = await post({id:user.id,action:'remark',remark:value || null});
        if (editing === current) editing = null;
        replaceRow({...user,remark:typeof result?.remark === 'string' ? result.remark : ''});
        if (focus) list.querySelector(`li[data-user-id="${CSS.escape(user.id)}"] .user-remark-edit`)?.focus();
      } finally { current.saving = false; }
    });
  }

  list.addEventListener('dblclick',event => {
    const holder = event.target.closest('.user-cell-remark[data-editable]'), item = holder?.closest('li');
    const user = item && state.users.get(item.dataset.userId);
    if (user && !busy && !editing) startEdit(item,user);
  });

  list.addEventListener('click',event => {
    const control = event.target.closest('button[data-user-action]'), item = control?.closest('li');
    const user = item && state.users.get(item.dataset.userId);
    if (!user || busy) return;
    const action = control.dataset.userAction;
    resetConfirm(control);
    if (action === 'remark') return startEdit(item,user);
    if (action === 'delete') return startDeletion(user);
    if (['promote','revoke'].includes(action) && !('confirming' in control.dataset)) {
      control.dataset.confirming = '';setText(control,`account.users.${action}Confirm`);
      setTimeout(() => { if (control.isConnected && 'confirming' in control.dataset) resetConfirm(); },CONFIRM_MS);
      return;
    }
    run(async () => {
      if (['approve','reject'].includes(action)) {
        const status = action === 'approve' ? 'approved' : 'rejected';
        await privateRequest('admin/decision',{method:'POST',body:JSON.stringify({id:user.id,status})});
        await refreshUser(user,{status,canDelete:false});
      } else {
        const result = await post({id:user.id,action});
        const role = result?.role;
        await refreshUser(user,role ? {role,canManage:role === 'member',canPromote:role === 'member' && state.owner,
          canRevoke:role === 'admin' && state.owner,canDelete:false} : {status:result?.status ?? user.status});
      }
    });
  });

  search.addEventListener('input',() => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const value = search.value.trim();
      if (value === state.q) return;
      state.q = value;clearMessage();fetchPage(true).catch(report);
    },250);
  });
  search.addEventListener('keydown',event => {
    if (event.key === 'Escape' && search.value) { event.preventDefault();event.stopPropagation();search.value = '';search.dispatchEvent(new Event('input')); }
  });
  for (const chip of filterButtons) chip.addEventListener('click',() => {
    if (busy || state.filter === chip.dataset.userFilter) return;
    state.filter = chip.dataset.userFilter;
    for (const other of filterButtons) other.setAttribute('aria-pressed',String(other === chip));
    clearMessage();fetchPage(true).catch(report);
  });

  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting) && state.next && !state.loading && !busy && dialog.open) fetchPage(false).catch(report);
  },{root:scroller,rootMargin:'160px'}) : null;
  scroller.addEventListener('scroll',() => {
    if (!observer && state.next && !state.loading && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 160) fetchPage(false).catch(report);
  });

  first.querySelector('button').onclick = () => {
    first.hidden = true;final.hidden = false;
    setText(final.querySelector('[data-user-confirm-label]'),'account.management.typeName',{name:target.username});confirmation.focus();
  };
  confirmation.oninput = () => { deleteButton.disabled = confirmation.value !== target?.username; };
  final.onsubmit = event => {
    event.preventDefault();
    const user = target;
    if (!user || confirmation.value !== user.username) return;
    run(async () => {
      await post({id:user.id,action:'delete',username:user.username});
      state.users.delete(user.id);list.querySelector(`li[data-user-id="${CSS.escape(user.id)}"]`)?.remove();showList();
      list.querySelector('button')?.focus();
    });
  };
  cancelButton.onclick = () => { showList();list.querySelector('button')?.focus(); };
  dialog.addEventListener('cancel',event => {
    if (busy) { event.preventDefault();return; }
    if (editing) { event.preventDefault();cancelEdit(true);return; }
    if (!deletion.hidden) { event.preventDefault();showList(); }
  });
  dialog.addEventListener('close',() => { clearTimeout(searchTimer);editing = null;state.generation++; });
  refreshButton.onclick = () => { if (!busy) { clearMessage();run(load); } };

  admin.onclick = () => {
    if (!manageable()) return;
    showList();clearMessage();
    // Each opening starts from the unfiltered list against whatever server version is now deployed.
    state.legacy = false;state.filter = 'all';state.q = '';search.value = '';toolbar.hidden = false;dialog.classList.remove('legacy');
    for (const chip of filterButtons) chip.setAttribute('aria-pressed',String(chip.dataset.userFilter === 'all'));
    head.hidden = false;
    dialog.showModal();run(load);
  };

  async function poll() {
    if (!manageable() || admin.hidden || dialog.open || document.hidden) return;
    try {
      const page = await privateRequest('admin/users?filter=pending');
      if (typeof page?.pendingCount === 'number') { state.legacy = false;setPending(page.pendingCount); }
      else setPending(0);
    } catch { setPending(0); }
  }
  new MutationObserver(() => { if (!admin.hidden) poll(); else setPending(0); }).observe(admin,{attributes:true,attributeFilter:['hidden']});
  pollTimer = setInterval(poll,POLL_MS);
  // The entry button may already be visible when this module attaches, which the observer cannot see.
  setTimeout(() => { if (!admin.hidden) poll(); },0);
  return {poll,stop:() => clearInterval(pollTimer)};
}

export const USER_FILTERS = FILTERS;
