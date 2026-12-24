import { validateWorkspace, WORKSPACE_BACKUP_LIMIT, WORKSPACE_OPERATION_HEADER, WORKSPACE_WRITER_HEADER, WORKSPACE_WRITER_VERSION } from './customers.js';
import { localize, setText, t, ui } from './i18n.js';
import { attachUserManagement } from './user-management.js';
import { ATTEMPT_TIMEOUT, failureReason, loadBudget } from './request-retry.js';

const schema = {allowEmpty:true};
const errors = new Set(['pending','rejected','invalid_username','invalid_password','weak_password','username_taken',
  'invalid_credentials','rate_limited','forbidden','already_decided','invalid_workspace','request_too_large',
  'setup_unavailable','registration_unavailable','password_mismatch','disabled','user_changed','user_has_data',
  'share_modules','share_recipient','share_duplicate','share_changed','share_missing','share_archived','share_protected','share_writer_required']);
const errorKey = code => ['unauthenticated','session_changed'].includes(code) ? 'account.expired' :
  code === 'workspace_conflict' ? 'account.conflict' : errors.has(code) ? `account.${code}` : 'account.unavailable';
const failure = code => Object.assign(new Error(t(errorKey(code))),{code});
// PostgreSQL jsonb reorders object keys, so stored and sent workspaces are compared without key order.
const canonical = value => JSON.stringify(value,(key,item) => item && typeof item === 'object' && !Array.isArray(item) ?
  Object.fromEntries(Object.keys(item).sort().map(name => [name,item[name]])) : item);

const direct = (method,attempt) => attempt(ATTEMPT_TIMEOUT);

async function request(path, {method = 'GET', body, proof, operation, signal, etag, conditional = false, active = false, read = direct} = {}) {
  return read(method,limit => attemptRequest(path,{method,body,proof,operation,signal,etag,conditional,active,limit}));
}

async function attemptRequest(path, {method, body, proof, operation, signal, etag, conditional, active, limit}) {
  let response;
  const timeout = AbortSignal.timeout(limit);
  try {
    response = await fetch(`/api/${path}`, {method,body,credentials:'same-origin',cache:'no-store',
      headers:{...(body === undefined ? {} : {'Content-Type':'application/json'}),...(proof ? {'X-Udon-Session':proof} : {}),
        ...(active ? {'X-Udon-Active':'1'} : {}),...(etag ? {'If-None-Match':etag} : {}),
        ...(path === 'workspace' && method === 'PUT' ? {[WORKSPACE_WRITER_HEADER]:WORKSPACE_WRITER_VERSION,[WORKSPACE_OPERATION_HEADER]:operation} : {})},
      signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
  } catch {
    throw Object.assign(failure('unavailable'),{reason:failureReason({thrown:true,timedOut:timeout.aborted,aborted:signal?.aborted})});
  }
  if (response.status === 204) return;
  if (conditional && response.status === 304 && etag) return null;
  let value;
  try { value = await response.json(); }
  catch { throw Object.assign(failure('unavailable'),{reason:'server'}); }
  if (!response.ok) throw Object.assign(failure(value?.error),{reason:failureReason({status:response.status,code:value?.error})});
  return conditional ? {value,etag:response.headers.get('etag')} : value;
}

// Load and sign-in errors name the cause; save errors keep saying the edit was not stored.
const gateKey = error => ['unavailable','service_unavailable'].includes(error?.code) ?
  `account.connection.${error.reason ?? 'server'}` : errorKey(error?.code);
// Keyboard, pointer, wheel and text input count as use; focus, visibility and the session poll do not.
const ACTIVITY_WINDOW = 10*60*1000;

function identity(value) {
  if (typeof value?.id !== 'string' || typeof value.username !== 'string' || !['admin','member'].includes(value.role) ||
      typeof value.proof !== 'string' || !/^[0-9a-f]{64}$/.test(value.proof)) throw failure('unavailable');
  return value;
}

export async function connectHosted(app) {
  const credentialFields = passwordType =>
    `<label>${ui('account.username')}<input name="username" required autocomplete="username" maxlength="64" autocapitalize="none" spellcheck="false"></label>
     <label>${ui('account.password')}<input type="password" name="password" required autocomplete="${passwordType}"></label>`;
  const gate = document.createElement('dialog');
  gate.className = 'account-dialog account-gate';
  gate.setAttribute('aria-labelledby','account-title');
  gate.innerHTML = `<div class="account-brand"><img class="account-logo" src="/src/brand/story.svg" alt="" aria-hidden="true" draggable="false" width="32" height="32"><h1 id="account-title"></h1></div><p role="status" id="account-notice"></p>
    <form id="account-form" method="dialog" hidden>
      ${credentialFields('current-password')}
      <div class="dialog-actions"><button type="submit" value="login" class="primary">${ui('account.signIn')}</button><button type="button" value="register">${ui('account.register')}</button></div>
    </form>
    <form id="account-registration" method="dialog" aria-labelledby="account-registration-title" hidden>
      <h2 id="account-registration-title">${ui('account.register')}</h2>
      ${credentialFields('new-password')}
      <label>${ui('account.confirmPassword')}<input type="password" name="passwordConfirmation" required autocomplete="new-password"></label>
      <div class="dialog-actions"><button type="button" data-sign-in>${ui('account.signIn')}</button><button type="submit" class="primary">${ui('account.register')}</button></div>
    </form>
    <form id="account-setup" method="dialog" aria-labelledby="account-setup-title" hidden>
      <h2 id="account-setup-title">${ui('account.setupTitle')}</h2>
      ${credentialFields('new-password')}
      <label>${ui('account.setupCode')}<input name="code" type="password" required autocomplete="one-time-code" maxlength="64" spellcheck="false"></label>
      <div class="dialog-actions"><button type="submit" class="primary">${ui('account.setupSubmit')}</button></div>
    </form>
    <button id="account-retry" type="button" hidden>${ui('account.retry')}</button>
    <button id="account-reload" type="button" hidden>${ui('account.reload')}</button>`;
  gate.querySelector('h1').textContent = document.title;
  document.body.append(gate);
  localize(gate);
  const notice = gate.querySelector('#account-notice'), form = gate.querySelector('#account-form');
  const setup = gate.querySelector('#account-setup'), registration = gate.querySelector('#account-registration');
  const forms=[form,setup,registration];
  const retry = gate.querySelector('#account-retry'), reload = gate.querySelector('#account-reload');
  const {username,password} = form.elements;
  const register = form.querySelector('[value=register]');
  const show = (key = '',params) => setText(notice,key,params);
  const tell = error => show(gateKey(error));
  const channel = new BroadcastChannel('udon-hosted-account');
  let privateEpoch = 0, resetShares = null, resumeShares = null;
  const lockView = locked => {
    app.inert = locked;
    app.classList.toggle('account-locked',locked);
    if (locked) app.setAttribute('aria-hidden','true'); else app.removeAttribute('aria-hidden');
    if (locked) { privateEpoch++;resetShares?.(); }
    else resumeShares?.();
  };
  const openGate = () => {
    if (!gate.open) gate.showModal();
  };
  lockView(true);
  gate.addEventListener('cancel',event=>event.preventDefault());
  openGate();
  show('account.loading');
  let user, revision, saved, savedCustomers, attempted, recoverable, busy = false, typing = false, transient = false, conflict = false, locked = false, hasSaved = false;
  let checking = false, departing = false, restoring = false, initial = true, lastActivity = 0;
  // PUT bodies whose outcome is unknown (e.g. a timeout), keyed by key-order-free customers.
  const unsure = new Map();
  let hasDraft = () => false, update = () => {}, canBrowseWhileSaving = () => false, preparingSave = () => false;
  const ready = Promise.withResolvers();
  const openApp = () => {
    gate.close();lockView(false);for(const candidate of forms)candidate.hidden=true;
    retry.hidden = true;
    if (!initial) update();
  };
  const showForm = (active,key) => {
    show(key);
    for(const candidate of forms){
      candidate.hidden=active!==candidate;
      if(candidate!==form&&candidate.hidden)candidate.reset();
    }
    retry.hidden = true;
    active.elements.username.focus();
  };
  const showRetry = error => {
    for(const candidate of forms){candidate.hidden=true;candidate.reset();}
    tell(error);retry.hidden = false;
  };
  const setupAvailable = async read => {
    const result = await request('bootstrap',{read});
    if (typeof result?.available !== 'boolean') throw failure('unavailable');
    return result.available;
  };
  const privateRequest = (path,options) => request(path,{...options,proof:user.proof});
  const draftPrefix = id => `hosted:${id}:`;
  const draftStore = async (action,id) => {
    try { await (await import('./architecture-cache.js'))[action](draftPrefix(id)); } catch {}
  };
  // ARCH drafts still in IndexedDB (e.g. an unresolved save conflict) are unsaved work that sign-out would delete.
  const storedDrafts = async id => {
    try { return (await (await import('./architecture-cache.js')).listDrafts(draftPrefix(id).slice(0,-1))).length > 0; } catch { return false; }
  };
  const sessionError = error => ['unauthenticated','session_changed','disabled'].includes(error.code);
  const snapshot = async (account,read) => {
    const result = await request('workspace',{proof:account.proof,read});
    if (!Number.isInteger(result?.revision) || result.revision < 0) throw failure('unavailable');
    return {revision:result.revision,workspace:validateWorkspace(result.workspace,schema)};
  };
  const finishLogin = async (account,read) => {
    if (!initial && account.id !== user.id) throw failure('session_changed');
    const loaded = await snapshot(account,read);
    if (initial) {
      user = account;revision = loaded.revision;
      saved = JSON.stringify(loaded.workspace,null,2);savedCustomers = JSON.stringify(loaded.workspace.customers);
      initial = false;openApp();ready.resolve(loaded.workspace);
    } else {
      const landed = loaded.revision === revision+1 && unsure.get(canonical(loaded.workspace.customers));
      if (landed) adopt(loaded.revision,landed);
      else if (revision !== loaded.revision) conflict = true;
      // Edits kept through the expired session are resent automatically once signed in again.
      user = account;locked = false;restoring = false;transient = !!recoverable;
      void draftStore('resumeDrafts',user.id);
      openApp();
      if (user.role !== 'admin') app.querySelector('#approval-dialog')?.close();
    }
  };
  function lock(error) {
    if (initial || departing) return;
    if (locked) {if(error?.code==='disabled')show('account.disabled');return;}
    locked = true;lockView(true);
    username.value = user.username;username.readOnly = true;
    register.hidden = true;reload.hidden = false;
    openGate();
    showForm(form,error?.code==='disabled'?'account.disabled':'account.expired');password.focus();
  }
  async function checkSession() {
    if (checking || locked && !restoring || departing || document.hidden) return;
    if (initial) {
      if (setup.hidden || setup.inert) return;
      checking = true;
      try {
        if (!await setupAvailable() && initial && !setup.hidden && !setup.inert) showForm(form,'account.setup_unavailable');
      } catch (error) {
        if (initial && !setup.hidden && !setup.inert) showRetry(error);
      } finally { checking = false; }
      return;
    }
    checking = true;
    const expected = user;
    try {
      const active = !document.hidden && Date.now()-lastActivity < ACTIVITY_WINDOW;
      const current = identity(await request('session',{proof:user.proof,active}));
      if (user !== expected || departing) return;
      if (current.id !== user.id) { leave();return; }
      if (current.proof !== user.proof || current.role !== user.role) lock();
      else if (restoring && !locked) { restoring = false;lockView(false); }
      restoring = false;
    } catch (error) {
      if (user === expected && (sessionError(error) || restoring)) { lock(error);restoring = false; }
    } finally { checking = false; }
  }
  let launching = false;
  async function launch() {
    if (launching) return;
    launching = true;retry.hidden = true;show('account.loading');
    const read = loadBudget({onRetry:(error,attempt) =>
      show(error.reason === 'server' ? 'account.reconnecting.server' : 'account.reconnecting',{attempt})});
    try { await finishLogin(identity(await request('session',{read})),read); }
    catch (error) {
      if(error.code==='disabled')showForm(form,'account.disabled');
      else if (sessionError(error)) {
        try { showForm(await setupAvailable(read) ? setup : form); }
        catch (statusError) { showRetry(statusError); }
      } else showRetry(error);
    } finally { launching = false; }
  }
  retry.onclick = launch;
  const leave = () => {
    departing = true;lockView(true);location.reload();
  };
  reload.onclick = () => { if (!busy && (!hasDraft() || window.confirm(t('account.discard')))) leave(); };
  register.onclick=()=>{
    if(!initial||form.hidden||form.inert)return;
    registration.elements.username.value=username.value;password.value='';
    showForm(registration);
  };
  registration.querySelector('[data-sign-in]').onclick=()=>{
    if(registration.inert)return;
    username.value=registration.elements.username.value;showForm(form);
  };
  form.onsubmit = setup.onsubmit = registration.onsubmit = async event => {
    event.preventDefault();
    const submitted = event.currentTarget, settingUp = submitted === setup;
    if (submitted.hidden || submitted.inert || busy) return;
    const signingUp=submitted===registration, path=settingUp?'bootstrap':signingUp?'register':'login';
    const {username:loginName,password,code,passwordConfirmation} = submitted.elements;
    if(signingUp&&password.value!==passwordConfirmation.value){show('account.password_mismatch');passwordConfirmation.focus();return;}
    const body = JSON.stringify({username:loginName.value,password:password.value,...(settingUp && {code:code.value}),
      ...(signingUp && {passwordConfirmation:passwordConfirmation.value})});
    submitted.inert = true;
    try {
      const result = await request(path,{method:'POST',body});
      if (signingUp) {username.value=loginName.value;showForm(form,'account.pending');}
      else { channel.postMessage(null);await finishLogin(identity(result)); }
    } catch (error) {
      tell(error);
      if (settingUp && error.code === 'setup_unavailable') {
        try { if (!await setupAvailable()) showForm(form,'account.setup_unavailable'); }
        catch (statusError) { showRetry(statusError); }
      }
    } finally {
      password.value = '';
      if (settingUp) code.value = '';
      if (signingUp) passwordConfirmation.value = '';
      submitted.inert = false;
    }
  };
  channel.onmessage = event => {
    if (!initial && event.data?.signedOut === user.id) void draftStore('discardDrafts',user.id);
    if (!initial && !departing) { restoring = true;lockView(true);void checkSession(); }
  };
  for (const type of ['pointerdown','keydown','wheel','touchstart','input'])
    document.addEventListener(type,event => { if (event.isTrusted) lastActivity = Date.now(); },{capture:true,passive:true});
  window.addEventListener('focus',checkSession);
  document.addEventListener('visibilitychange',checkSession);
  window.setInterval(checkSession,15000);
  window.addEventListener('pagehide',event => {
    if (event.persisted && !initial) { restoring = true;lockView(true); }
  });
  window.addEventListener('pageshow', event => { if (event.persisted) checkSession(); });
  for (const type of ['pointerdown','click','dblclick','keydown','beforeinput','submit','wheel','dragstart','drop']) {
    document.addEventListener(type,event => {
      if (!(busy || preparingSave()) || !(app.contains(event.target) || event.target === document.body)) return;
      if (canBrowseWhileSaving(event)) return;
      if (typing && event.target.matches('textarea,input:not([type=checkbox],[type=radio],[type=button])') &&
        (type === 'beforeinput' || type === 'keydown' && !['Enter','Tab','Escape','F2'].includes(event.key))) return;
      event.preventDefault();event.stopImmediatePropagation();
    },{capture:true,passive:false});
  }
  void launch();
  const workspace = await ready.promise;

  async function save(next,{allowTyping=false,operation='edit'}={}) {
    if (locked || departing || restoring) throw failure('unauthenticated');
    if (busy) throw failure('unavailable');
    const workspace = validateWorkspace(next,schema), customers = JSON.stringify(workspace.customers);
    // View and active customer alone are navigation, not a new account snapshot.
    if (customers === savedCustomers) {
      // Edits reverted to the saved copy leave nothing to retry.
      if (!conflict && !unsure.size && recoverable) { recoverable = null;transient = false;update(); }
      return;
    }
    const candidate = JSON.stringify(workspace,null,2);
    if (new TextEncoder().encode(candidate).length > WORKSPACE_BACKUP_LIMIT) throw failure('request_too_large');
    if (conflict) { recoverable = candidate;update();throw failure('workspace_conflict'); }
    attempted = candidate;busy = true;typing = allowTyping;update();
    try {
      const result = await privateRequest('workspace',{method:'PUT',body:`{"revision":${revision},"workspace":${candidate}}`,operation});
      if (result?.revision !== revision+1) throw failure('unavailable');
      revision = result.revision;saved = attempted;savedCustomers = customers;recoverable = null;unsure.clear();transient = false;hasSaved = true;
    } catch (error) {
      if (!['share_protected','share_writer_required'].includes(error.code)) recoverable = attempted;
      if (error.code === 'workspace_conflict') conflict = true;
      else if (error.code === 'unavailable') unsure.set(canonical(workspace.customers),attempted);
      // Network, timeout and server faults may pass; rejected data, conflicts and sessions need the user.
      transient = !errors.has(error.code) && error.code !== 'workspace_conflict' && !sessionError(error);
      if (sessionError(error)) lock(error);
      throw error;
    } finally {
      busy = false;typing = false;attempted = null;update();
    }
  }
  // Resends kept edits after a failed save. A timed-out PUT may have landed, so the server is asked first: the exact
  // next revision holding one of the unconfirmed PUT bodies is adopted as saved instead of being reported as a conflict.
  async function retrySave(next,options) {
    if (locked || departing || restoring) throw failure('unauthenticated');
    if (busy) throw failure('unavailable');
    if (conflict) throw failure('workspace_conflict');
    next ??= recoverable && JSON.parse(recoverable);
    if (!next) return;
    const workspace = validateWorkspace(next,schema);
    if (!unsure.size && JSON.stringify(workspace.customers) === savedCustomers) { recoverable = null;transient = false;update();return; }
    busy = true;update();
    let server;
    try { server = await snapshot(user); }
    catch (error) {
      recoverable ??= JSON.stringify(workspace,null,2);transient = !sessionError(error);
      if (sessionError(error)) lock(error);
      throw error;
    } finally { busy = false;update(); }
    const landed = server.revision === revision+1 && unsure.get(canonical(server.workspace.customers));
    if (landed) { adopt(server.revision,landed);update(); }
    else if (server.revision === revision) unsure.clear();
    // A newer server copy that is not ours is a real conflict; save() reports it through the usual 409 path.
    return save(workspace,options);
  }
  function adopt(next,body) {
    revision = next;saved = body;savedCustomers = JSON.stringify(JSON.parse(body).customers);
    recoverable = null;unsure.clear();transient = false;hasSaved = true;
  }
  async function shareRequest(path,options) {
    if (locked||departing||restoring) throw failure('unauthenticated');
    const epoch = privateEpoch;
    let value;
    try { value = await privateRequest(path,options); }
    catch (error) {
      if (epoch===privateEpoch && !options?.signal?.aborted && sessionError(error)) lock(error);
      throw error;
    }
    if (epoch!==privateEpoch) throw failure('session_changed');
    return value;
  }
  function attach({drafts,onStatus,notify,browseWhileSaving,isPreparingSave=()=>false}) {
    hasDraft = () => drafts() || !!recoverable;
    update = onStatus;
    canBrowseWhileSaving = browseWhileSaving;
    preparingSave = isPreparingSave;
    const logout = app.querySelector('#account-logout');
    setText(logout,'account.signOut');
    logout.title = t('account.signedIn',{name:user.username});
    logout.onclick = async () => {
      if (busy || departing || logout.disabled) return;
      logout.disabled = true;
      const unsaved = hasDraft() || await storedDrafts(user.id);
      logout.disabled = false;
      if (busy || departing || (unsaved && !window.confirm(t('account.discard')))) return;
      departing = true;logout.disabled = true;lockView(true);
      try {
        await privateRequest('logout',{method:'POST'});channel.postMessage({signedOut:user.id});
        await draftStore('discardDrafts',user.id);leave();
      }
      catch (error) {
        departing = false;logout.disabled = false;
        if (sessionError(error)) lock();
        else { lockView(false);notify(error.message,true); }
      }
    };
    attachUserManagement(app,privateRequest,()=>user.role==='admin',error=>{
      if(sessionError(error))lock(error);
      return errorKey(error.code);
    });
  }
  return {workspace,save,retrySave,attach,shareRequest,attachShares(reset,resume){resetShares=reset;resumeShares=resume;},
    draftScope:customerId => `${draftPrefix(user.id)}${customerId}`,
    get saving(){return busy;},get blocked(){return locked||departing||restoring;},
    get leaving(){return departing;},get conflict(){return conflict;},get hasSaved(){return hasSaved;},get isAdmin(){return user.role==='admin';},
    backup:() => saved,recovery:() => recoverable,
    // A failed write the page already rolled back (e.g. a Story drag) is dropped so retries cannot reapply it.
    discardRecovery(){if(!conflict){recoverable=null;transient=false;update();}},
    // Kept edits whose last write failed for a reason that may pass on its own, so a timer may resend them.
    get retryable(){return !!recoverable && transient && !conflict && !locked && !departing && !restoring;},
    // An unconfirmed PUT may still have landed; the next write asks the server first (see retrySave).
    get uncertain(){return unsure.size>0;},
    reloadPage(){ if (busy || departing) return false; leave(); return true; }};
}
