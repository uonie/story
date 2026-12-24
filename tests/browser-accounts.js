import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DEFAULT_BOARD_COLUMNS, STORAGE_KEY } from '../src/model.js';
import { addCustomer, emptyWorkspace } from '../src/customers.js';
import { localWikiDate as localEventDate } from '../src/wiki-model.js';
import { storyCompactGraph, storyFoldGraph, verifyStoryCompactBranches, verifyStoryFoldAnchor } from './browser-story-fold.js';
import { verifyCustomerImportBrowser } from './browser-customer-import.js';
import { checkSharingBrowser } from './browser-customer-sharing.js';

const string = JSON.stringify;
async function poll(check,label) {
  for (let i=0;i<220;i++) {
    const value = await check();
    if (value) return value;
    await sleep(50);
  }
  assert.fail(label);
}

export async function reopenCustomerDeleteDuringClose(evaluate,action,name) {
  const state=await evaluate(`(async()=>{
    const dialog=document.querySelector('#customer-delete-dialog'),input=dialog.querySelector('#customer-delete-name');
    const submit=dialog.querySelector('#confirm-customer-delete');
    const closed=new Promise(resolve=>dialog.addEventListener('close',()=>resolve({
      open:dialog.open,value:input.value,disabled:submit.disabled
    }),{once:true}));
    dialog.querySelector('#cancel-customer-delete').click();
    document.querySelector(${string(action)}).click();
    await Promise.resolve();
    input.value=${string(name)};input.dispatchEvent(new Event('input',{bubbles:true}));
    return closed;
  })()`);
  assert.deepEqual(state,{open:true,value:name,disabled:false},'the previous close reaches the reopened dialog without clearing its new confirmation');
}

export async function verifyHostedBrowser({origin,pool,adminPassword,password,activate,revoke,wrongCode,secondDevice,disableActiveMember,customerImport,wiki,sharing}) {
  const profile = await mkdtemp(join(tmpdir(),'udon-hosted-browser-'));
  const edge = process.env.EDGE_PATH || (process.platform === 'win32' ?
    join(process.env['ProgramFiles(x86)'],'Microsoft','Edge','Application','msedge.exe') : 'chromium');
  const child = spawn(edge,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
    '--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
  const exited = new Promise(resolve=>{child.once('exit',resolve);child.once('error',resolve);});
  let socket, spawnError;
  child.on('error',error=>{spawnError=error;});
  try {
    const port = await poll(async()=>{
      if (spawnError) throw spawnError;
      try { return (await readFile(join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0]; }
      catch (error) { if (!['ENOENT','EBUSY'].includes(error.code)) throw error; }
    },'Edge did not start');
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(targets.find(target=>target.type==='page').webSocketDebuggerUrl);
    await once(socket,'open');
    let id=0;
    const pending = new Map(), exceptions = [], apiRequests = [];
    const workspacePutStatuses = new Map(), apiRequestIds = new Map();
    let workspacePuts=0,registerPosts=0,managementPosts=0;
    let acceptDraftDiscard = false, didConfirmDiscard = false, acceptRecoveryReload = false, confirmDialogs = 0;
    socket.addEventListener('message',event=>{
      const value = JSON.parse(event.data), operation = pending.get(value.id);
      if (operation) { pending.delete(value.id);operation(value); }
      if (value.method==='Runtime.exceptionThrown') exceptions.push(value.params.exceptionDetails.exception?.description ?? 'browser error');
      if (value.method==='Network.requestWillBeSent'&&value.params.request.url.startsWith(`${origin}/api/`)) {
        const {method,url,headers} = value.params.request;
        const request = {method,path:new URL(url).pathname,done:false};
        apiRequests.push(request);apiRequestIds.set(value.params.requestId,request);
        const writer = Object.entries(headers).find(([name])=>name.toLowerCase()==='x-udon-workspace-writer')?.[1];
        const writing = method==='PUT'&&url===`${origin}/api/workspace`;
        if (writer !== (writing ? 'arch-v4' : undefined)) exceptions.push(`Unexpected workspace writer marker on ${method} ${new URL(url).pathname}`);
        if (writing) {
          workspacePuts++;
          workspacePutStatuses.set(value.params.requestId,null);
        }
      }
      if (['Network.loadingFinished','Network.loadingFailed'].includes(value.method)&&apiRequestIds.has(value.params.requestId)) {
        apiRequestIds.get(value.params.requestId).done = true;apiRequestIds.delete(value.params.requestId);
      }
      if (value.method==='Network.responseReceived'&&workspacePutStatuses.has(value.params.requestId)) {
        workspacePutStatuses.set(value.params.requestId,value.params.response.status);
      }
      if (value.method==='Network.requestWillBeSent'&&value.params.request.method==='POST') {
        if(value.params.request.url===`${origin}/api/register`)registerPosts++;
        if(value.params.request.url===`${origin}/api/admin/users`)managementPosts++;
      }
      if (value.method==='Page.javascriptDialogOpening') {
        if(value.params.type==='confirm')confirmDialogs++;
        const discard=acceptDraftDiscard&&value.params.type==='confirm';
        didConfirmDiscard ||= discard;
        const accept=discard||(acceptRecoveryReload&&value.params.type==='beforeunload');
        void send('Page.handleJavaScriptDialog',{accept});
      }
    });
    async function send(method,params={}) {
      const {promise,resolve,reject} = Promise.withResolvers(), request = ++id;
      const timeout = setTimeout(()=>{pending.delete(request);reject(new Error(`CDP timeout: ${method}`));},12000);
      pending.set(request,resolve);socket.send(string({id:request,method,params}));
      const response = await promise.finally(()=>clearTimeout(timeout));
      if (response.error) throw new Error(response.error.message);
      return response.result;
    }
    const evaluate = async expression => {
      const response = await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? 'Evaluation failed.');
      return response.result.value;
    };
    // A poll that lands while the page swaps documents sees a transient CDP context error; treat it as "not yet".
    const navigating = /Inspected target navigated or closed|Execution context was destroyed|Cannot find context with specified id/;
    const wait = (expression,label=expression) => poll(()=>evaluate(expression).catch(error=>{if(navigating.test(error.message))return false;throw error;}),label);
    const expectWorkspacePut=async (priorAttempts,expected,label)=>{
      const requestId=await poll(()=>[...workspacePutStatuses.keys()][priorAttempts],`${label}: no workspace PUT sent`);
      const status=await poll(()=>workspacePutStatuses.get(requestId),`${label}: no response for workspace PUT ${requestId}`);
      console.log(`${label}: workspace PUT requestId=${requestId} HTTP ${status}`);
      assert.equal(status,expected,`workspace PUT ${requestId} status`);
      return requestId;
    };
    const click = async selector => {await wait(`!!document.querySelector(${string(selector)})`,`click target ${selector} never rendered`);return evaluate(`document.querySelector(${string(selector)}).click()`);};
    const fill = (selector,value) => evaluate(`(()=>{const el=document.querySelector(${string(selector)});el.value=${string(value)};el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const submit = selector => evaluate(`document.querySelector(${string(selector)}).requestSubmit()`);
    const registrationReady = `!!document.querySelector('.account-gate[open] #account-registration:not([hidden]):not([inert])')`;
    const auth = async (username,secret,action='login',confirmation=secret) => {
      if(action==='register'){
        if(!await evaluate(registrationReady))await click('#account-form [value=register]');
        await wait(registrationReady);
        await fill('#account-registration [name=username]',username);await fill('#account-registration [name=password]',secret);
        await fill('#account-registration [name=passwordConfirmation]',confirmation);
        await click('#account-registration [type=submit]');
        return;
      }
      await fill('#account-form [name=username]',username);await fill('#account-form [name=password]',secret);
      await click(`#account-form [value=${action}]`);
    };
    const formReady = `!!document.querySelector('.account-gate[open] #account-form:not([hidden]):not([inert])')`;
    const setupReady = `!!document.querySelector('.account-gate[open] #account-setup:not([hidden]):not([inert])')`;
    const notice = key => `document.querySelector('#account-notice').dataset.i18n===${string(`account.${key}`)}`;
    const viewport = (width,mobile) => send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile});
    const locale = language => evaluate(`import('/src/i18n.js').then(module=>module.setLocale(${string(language)}))`);
    const reloadGate = async ready => {
      await evaluate('window.previousAuthDocument=true');
      await send('Page.reload');
      await wait(`!window.previousAuthDocument&&(${ready})`);
    };
    async function checkGate(width, lang, labels, fields) {
      const state = await evaluate(`(()=>{
        const gate = document.querySelector('.account-gate');
        const visible = el => el.getClientRects().length > 0;
        const box = gate.getBoundingClientRect();
        return {
          title:document.title, heading:gate.querySelector('h1').textContent, lang:document.documentElement.lang,
          width:window.innerWidth, fits:box.left>=0 && box.right<=window.innerWidth && gate.scrollWidth<=gate.clientWidth,
          labels:[...gate.querySelectorAll('h1,h2,p,label,button')].filter(visible).map(el=>el.textContent.trim()).filter(Boolean),
          fields:[...gate.querySelectorAll('input')].filter(visible).map(el=>[el.name,el.type,el.autocomplete,el.labels.length])
        };
      })()`);
      assert.deepEqual(state,{title:'Story',heading:'Story',lang,width,fits:true,labels,fields});
    }
    const loginFields = [['username','text','username',1],['password','password','current-password',1]];
    const setupFields = [loginFields[0],['password','password','new-password',1],['code','password','one-time-code',1]];
    const setupAdmin = async code => {
      await fill('#account-setup [name=username]','Maintainer');
      await fill('#account-setup [name=password]',adminPassword);
      await fill('#account-setup [name=code]',code);
      await click('#account-setup [type=submit]');
    };
    const status = key => `document.querySelector('#save-state .save-state-message')?.dataset.i18n===${string(`account.${key}`)}`;
    const saved = () => wait(status('saved'));
    const ready = () => wait(status('ready'));
    const visibleHome = "document.querySelector('#home-page')?.hidden===false";
    const importBackup = async data => {
      await evaluate(`(()=>{const input=document.querySelector('#restore-file'), transfer=new DataTransfer();
        transfer.items.add(new File([${string(string(data))}],'synthetic.json',{type:'application/json'}));
        input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await wait(`document.querySelector('#confirm-dialog').open`);await click('#confirm-yes');
    };
    const keyPress = async (key,code=key,windowsVirtualKeyCode={Enter:13,Escape:27}[key]) => {
      for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode,...(type==='keyDown'&&key==='Enter'&&{text:'\r'})});
    };
    const menuAction = async action => {
      await click('#manage-customer');await wait("!document.querySelector('#customer-menu').hidden");
      await click(`#customer-menu [data-menu-action="${action}"]`);
    };
    const hideToast = () => evaluate("document.querySelector('#toast').hidden=true");
    const toastShown = "!document.querySelector('#toast').hidden";
    const blockWrites = async verify => {
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN');
        await connection.query('LOCK TABLE udon_workspace IN ACCESS EXCLUSIVE MODE');
        await verify();
      } finally { await connection.query('ROLLBACK');connection.release(); }
    };
    const storedState = async username => (await pool.query(
      'SELECT snapshot,revision FROM udon_workspace JOIN udon_account ON id=account_id WHERE username=$1',[username])).rows[0];
    const storedWorkspace = async username => (await storedState(username))?.snapshot;
    const customer = async () => {
      await click('#add-customer');await wait(`document.querySelector('#customer-dialog').open`);
      await fill('#customer-name','Browser Shared Name');await submit('#customer-form');
      await wait(`document.querySelector('#rename-customer')?.textContent==='Browser Shared Name'`);await saved();
    };
    const alice='fixture-browser-a', bob='fixture-browser-b', empty='fixture-browser-empty', alicePassword=password(), bobPassword=password();
    await send('Runtime.enable');await send('Page.enable');await send('Network.enable');await viewport(1280,false);
    // The 30-second save retry is collected, not scheduled, so the test fires it without waiting or racing it.
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const interval=window.setInterval;window.__intervals=[];
      window.setInterval=(callback,ms,...rest)=>{if(ms===30000){window.__intervals.push(callback);return 0;}return interval(callback,ms,...rest);};})()`});
    await send('Page.navigate',{url:origin});
    try { await wait(formReady); }
    catch (error) {
      const detail = await evaluate(`({title:document.title,notice:document.querySelector('#account-notice')?.textContent,hosted:!!document.querySelector('meta[name=udon-mode]')})`);
      throw new Error(`Hosted login did not open: ${string(detail)}; browser errors: ${string(exceptions)}`,{cause:error});
    }
    if (sharing) {
      try {
        await checkSharingBrowser({send,evaluate,wait,click,fill,submit,auth,ready,formReady,settings:sharing,puts:()=>workspacePuts,exceptions,apiRequests,
        recoveryReload:async ready=>{acceptRecoveryReload=true;try {await reloadGate(ready);} finally {acceptRecoveryReload=false;}}});
      } catch (error) {
        const detail = await evaluate(`({gate:document.querySelector('.account-gate')?.open,notice:document.querySelector('#account-notice')?.textContent,
          save:document.querySelector('.save-state-message')?.dataset.i18n,caption:document.querySelector('#customer-sharing-title')?.textContent})`);
        throw new Error(`Sharing browser state: ${string(detail)}; errors: ${string(exceptions)}`,{cause:error});
      }
      return;
    }
    if(wiki){
      await viewport(390,true);
      await auth(wiki.username,wiki.secret);await ready();
      const openCustomerWiki = async id => {
        await click(`#customer-nav [data-customer=${string(id)}]`);
        await wait(`document.querySelector('.main-tabs')?.hidden===false&&
          document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer===${string(id)}`);
        await click('#wiki-tab');
      };
      const heading = title=>`document.querySelector('.wiki-page-heading h2')?.textContent===${string(title)}&&!document.querySelector('.wiki-reading').hidden`;
      const root='[data-wiki-page="same-page-id"]', child='[data-wiki-page="child"]';
      const form='.wiki-editor', source='#wiki-markdown-source';
      const initial=await storedState(wiki.username), other=await storedState(wiki.otherUsername), firstPut=workspacePuts;
      await openCustomerWiki(initial.snapshot.customers[0].id);await wait(heading('Member page'));
      await click('[data-wiki-row="same-page-id"] .wiki-fold');
      assert.equal(await evaluate(`!!document.querySelector(${string(child)})`),false);
      await click('[data-wiki-row="same-page-id"] .wiki-fold');
      await click(child);await wait(heading('Member page child'));
      await click(root);await wait(heading('Member page'));
      await click('.wiki-edit');await wait(`!!document.querySelector(${string(form)})`);await submit(form);
      await wait(heading('Member page'));
      assert.equal(workspacePuts,firstPut,'browsing, folding and unchanged Save do not PUT');
      assert.deepEqual(await storedState(wiki.username),initial);

      await click('.wiki-edit');await wait(`!!document.querySelector(${string(form)})`);
      await fill(source,'# Private Wiki draft\n\nMember edit');
      await wiki.withSaveFailure(async()=>{
        await submit(form);
        await expectWorkspacePut(firstPut,503,'Hosted Wiki rejected save');
        await wait("!document.querySelector('.wiki-status').hidden");
        assert.equal(await evaluate(`document.querySelector(${string(source)}).value`),'# Private Wiki draft\n\nMember edit');
        assert.deepEqual(await storedState(wiki.username),initial);
      });
      await submit(form);await expectWorkspacePut(firstPut+1,200,'Hosted Wiki acknowledged save');
      await wait(heading('Member page'));
      const savedState=await storedState(wiki.username), savedPage=savedState.snapshot.customers[0].wikiPages[0];
      assert.deepEqual([workspacePuts,savedState.revision,savedPage.markdown,savedPage.createdAt],
        [firstPut+2,initial.revision+1,'# Private Wiki draft\n\nMember edit',initial.snapshot.customers[0].wikiPages[0].createdAt]);
      assert(savedPage.updatedAt>savedPage.createdAt);
      await click('.wiki-edit');await wait(`!!document.querySelector(${string(form)})`);
      await fill(source,'Unconfirmed Wiki text');
      const winner=await wiki.secondDevice();
      await submit(form);await expectWorkspacePut(firstPut+2,409,'Hosted Wiki revision conflict');
      await wait(`${status('conflict')}&&!document.querySelector('.wiki-status').hidden`);
      assert.equal(await evaluate(`document.querySelector(${string(source)}).value`),'Unconfirmed Wiki text');
      assert.deepEqual(await storedState(wiki.username),winner);
      assert.deepEqual(await storedState(wiki.otherUsername),other,'Wiki writes and same customer/page IDs remain account-scoped');
      acceptDraftDiscard=true;
      try {await click('#account-logout');await wait(formReady);}
      finally {acceptDraftDiscard=false;}
      assert(didConfirmDiscard,'Wiki draft participates in sign-out protection');
      await auth(wiki.otherUsername,wiki.otherSecret);await ready();
      await openCustomerWiki(other.snapshot.customers[0].id);await wait(heading('Other account'));
      assert(!await evaluate("document.querySelector('#wiki-host').innerText.includes('Unconfirmed Wiki text')"));
      assert.deepEqual(await storedState(wiki.otherUsername),other);
      assert.equal(workspacePuts,firstPut+3);
      assert.deepEqual(exceptions,[]);
      return;
    }
    if(customerImport){
      await auth(customerImport.username,customerImport.secret);await ready();
      const initialOther=await storedState(customerImport.otherUsername);
      assert(initialOther,'the other Hosted user has a stored fixture');
      await verifyCustomerImportBrowser({send,evaluate,wait,
        state:async()=>(await storedState(customerImport.username))??{snapshot:emptyWorkspace(),revision:0},
        attempts:()=>workspacePuts,withSaveFailure:customerImport.withSaveFailure,hosted:true,
        expectPutStatus:(priorAttempts,expected)=>expectWorkspacePut(priorAttempts,expected,'Hosted workspace import'),
        withRevisionConflict:async check=>{
          acceptRecoveryReload=true;
          try {await reloadGate(`!!document.querySelector('#home-page:not([hidden])')&&${status('ready')}`);}
          finally {acceptRecoveryReload=false;}
          await check(customerImport.secondDevice);
        }});
      assert.deepEqual(await storedState(customerImport.otherUsername),initialOther,'no imports changed the other user or their revision');
      assert.deepEqual(exceptions,[]);
      return;
    }
    assert.equal(await evaluate(`document.querySelector('#app').children.length`),0);
    await checkGate(1280,'zh-CN',['Story','账号','密码','登录','注册'],loginFields);
    await auth('fixture-too-early',password(),'register');
    await wait(`${registrationReady}&&${notice('registration_unavailable')}`);
    const revoked = activate();
    await reloadGate(setupReady);
    await checkGate(1280,'zh-CN',['Story','设置首个管理员','账号','密码','一次性设置码','创建管理员'],setupFields);
    revoke();
    await setupAdmin(revoked);
    await wait(`${formReady}&&${notice('setup_unavailable')}`);

    await viewport(390,true);await locale('en');
    await reloadGate(formReady);
    await checkGate(390,'en',['Story','Username','Password','Sign in','Register'],loginFields);
    activate();
    await reloadGate(setupReady);
    await checkGate(390,'en',['Story','First administrator setup','Username','Password','One-time setup code','Create administrator'],setupFields);
    await setupAdmin(wrongCode);
    await wait(`${setupReady}&&${notice('setup_unavailable')}`);
    assert.equal(await evaluate(`document.querySelector('#account-setup [name=code]').value.length`),0);
    assert.equal((await pool.query('SELECT 1 FROM udon_account')).rowCount,0);
    await pool.query('UPDATE udon_bootstrap SET expires_at=clock_timestamp()');
    await evaluate(`window.dispatchEvent(new Event('focus'))`);
    await wait(`${formReady}&&${notice('setup_unavailable')}`);
    const live = activate();
    await reloadGate(setupReady);
    await setupAdmin(live);await ready();
    assert.equal(await evaluate(`document.querySelector('#account-admin').hidden`),false);
    assert.equal(await evaluate(`document.title`),'Story');
    assert.equal((await pool.query('SELECT 1 FROM udon_bootstrap')).rowCount,0);
    await click('#account-logout');await wait(formReady);
    await checkGate(390,'en',['Story','Username','Password','Sign in','Register'],loginFields);
    await viewport(1280,false);await locale('zh');await reloadGate(formReady);

    const localOnly = addCustomer(emptyWorkspace(),'Local-only fixture','local-only');
    const [legacyCustomer] = localOnly.customers;
    delete legacyCustomer.architectureDiagrams;
    legacyCustomer.events=[{id:'legacy-note',date:'2000-01-02',time:'',type:'meeting',title:'Pre-Wiki note',body:[]}];
    const packages=['todo','doing','doing','done','custom','custom','custom'].map((columnId,i)=>({
      id:`summary-${i}`,name:`Synthetic card ${i}`,date:'',detail:'',parentId:'folded-summary',columnId
    }));
    legacyCustomer.graph.nodes=[{id:'legacy-board',type:'business',title:'Legacy hosted fixture',status:'进行中',x:0,y:0,owner:'',detail:'',isProject:true,collapsed:false,
      boardColumns:[...DEFAULT_BOARD_COLUMNS.map(column=>column.id==='doing'?{...column,name:'Review phase'}:column),{id:'custom',name:'Doing',order:3,color:'#8B5CB6'}],
      workPackages:[{id:'folded-summary',name:'Collapsed sprint',date:'',detail:'',boardCollapsed:true},...packages]}];
    await evaluate(`localStorage.setItem(${string(STORAGE_KEY)},${string(string(localOnly))})`);
    const beforeMismatch=registerPosts;
    await auth(alice,alicePassword,'register',bobPassword);
    await wait(`${registrationReady}&&${notice('password_mismatch')}`);
    assert.equal(await evaluate("document.querySelectorAll('#account-registration input[type=password]').length"),2);
    assert.equal(registerPosts,beforeMismatch,'mismatched entries do not send a registration request from the browser');
    assert.equal((await pool.query('SELECT 1 FROM udon_account WHERE username=$1',[alice])).rowCount,0);
    for (const [username,secret] of [[alice,alicePassword],[bob,bobPassword],[empty,password()]]) {
      await auth(username,secret,'register');
      await wait(`${formReady}&&document.querySelector('#account-notice').dataset.i18n==='account.pending'`);
    }
    await auth(alice,alicePassword);
    await wait(`${formReady}&&document.querySelector('#account-notice').dataset.i18n==='account.pending'`);
    assert.equal(await evaluate(`document.querySelector('#app').children.length`),0);
    await auth('maintainer',adminPassword);await ready();
    assert.deepEqual(await evaluate("['#account-admin','#approval-title'].map(sel=>document.querySelector(sel).firstChild.textContent)"),['用户','用户']);
    await click('#account-admin');await wait(`document.querySelectorAll('#approval-dialog li[data-user-status=pending]').length===3`);
    for (const count of [2,1,0]) {
      await click('#approval-dialog [data-user-action=approve]');
      await wait(`document.querySelectorAll('#approval-dialog li[data-user-status=pending]').length===${count}&&!document.querySelector('#approval-dialog [data-users]').inert`);
    }
    await evaluate(`document.querySelector('#approval-dialog').close()`);await click('#account-logout');await wait(formReady);
    await auth(alice,alicePassword);await ready();
    assert.equal(await evaluate(`document.querySelectorAll('#customer-nav [data-customer]').length`),0,'never load legacy localStorage in Hosted');
    assert(await evaluate(`document.querySelector('#save-state').hidden&&!document.querySelector('#import').hidden&&!document.querySelector('#export').hidden&&document.querySelector('#account-admin').hidden`));
    await customer();
    assert(await evaluate(`['#import','#export','#account-admin'].every(s=>document.querySelector(s).hidden)&&document.querySelector('#save-state').dataset.state==='saved'`));
    const beforeStory=await storedState(alice), putsBeforeStory=workspacePuts;
    await click('#add');await fill('#node-form [name=title]','Private Story');
    await evaluate(`document.querySelector('#node-form [name=isProject]').checked=true`);
    await submit('#node-form');
    await wait(`document.querySelector('#nodes h3')?.textContent.includes('Private Story')`);await saved();
    assert.equal(workspacePuts,putsBeforeStory+1,'an actual Story edit issues exactly one PUT');
    const afterStory=await storedState(alice), [storyCustomer]=afterStory.snapshot.customers;
    assert.equal(afterStory.revision,beforeStory.revision+1);
    assert.deepEqual(storyCustomer.viewport,beforeStory.snapshot.customers[0].viewport);
    const customerButton=`#customer-nav [data-customer="${storyCustomer.id}"]`;
    const inStory=`document.querySelector('#customer-story-tab')?.getAttribute('aria-selected')==='true'`;
    const inWiki=`document.querySelector('#wiki-tab').getAttribute('aria-selected')==='true'&&!document.querySelector('#wiki-host').hidden`;
    const camera=()=>evaluate("document.querySelector('#world').style.transform");
    const point=selector=>evaluate(`(()=>{const r=document.querySelector(${string(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    const segmentLayout=(group,frame)=>evaluate(`(()=>{
      const el=document.querySelector(${string(group)}),container=document.querySelector(${string(frame)}).getBoundingClientRect(),r=el.getBoundingClientRect();
      const buttons=[...el.querySelectorAll(':scope > button')];
      return r.left>=container.left&&r.right<=container.right&&r.bottom<=container.bottom&&buttons.slice(1).every(button=>getComputedStyle(button).borderInlineStartWidth==='1px');
    })()`);
    const beforeUi=workspacePuts;
    await evaluate("window.saveFeedback=0;new MutationObserver(records=>window.saveFeedback+=records.filter(record=>record.attributeName!=='hidden').length).observe(document.querySelector('#save-state'),{childList:true,attributes:true,subtree:true});");
    await click('#home-button');await wait("!document.querySelector('#home-page').hidden");
    await click(customerButton);await wait(inStory);
    const fitted=await camera();
    await click('#fit');assert.equal(await camera(),fitted,'the first Story visit fits the loaded graph');
    const from=await evaluate("(()=>{const r=document.querySelector('#viewport').getBoundingClientRect();return{x:r.x+20,y:r.y+70}})()");
    await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
    const to={x:from.x+93,y:from.y+22};
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...to,button:'left',buttons:1});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',...to,button:'left',clickCount:1});
    assert.notEqual(await camera(),fitted,'the real pointer pans the canvas without saving');
    await click('#zoom-in');await click('#fit');assert.equal(await camera(),fitted);
    await click('#zoom-in');assert.notEqual(await camera(),fitted);
    const remembered=await camera();
    const browserStorage=()=>evaluate("JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)])");
    const beforeReturnStorage=await browserStorage();
    await click('#home-button');await wait("!document.querySelector('#home-page').hidden");
    await click(customerButton);await wait(inStory);
    assert.equal(await camera(),remembered,'ordinary Story re-entry restores the last camera, not legacy viewport metadata');
    assert.equal(await browserStorage(),beforeReturnStorage,'the Hosted camera is not written to shared browser storage');
    await click('#nodes h3');
    await click('#rename-customer');await wait("document.activeElement?.id==='rename-customer-input'");
    await keyPress('Enter');await wait("!document.querySelector('#rename-customer-input')&&document.activeElement?.id==='rename-customer'");
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',...await point('#rename-customer')});
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#rename-customer')).textDecorationLine"),'none');
    await evaluate("document.querySelector('#manage-customer').focus()");
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});
    assert(await evaluate("document.activeElement.id==='rename-customer'&&getComputedStyle(document.activeElement).outlineStyle==='solid'"));
    const railVersion = () => evaluate(`(() => { const v=document.querySelector('.rail .rail-version'), r=document.querySelector('.rail').getBoundingClientRect(), b=v.getBoundingClientRect();
      const lines=[...v.children].map(e=>{const x=e.getBoundingClientRect();return {text:e.textContent,mid:x.left+x.width/2,top:x.top,inside:x.left>=r.left&&x.right<=r.right&&e.scrollWidth<=e.clientWidth+1};});
      return {lines,mid:r.left+r.width/2,label:v.getAttribute('aria-label'),fits:v.scrollWidth<=v.clientWidth&&b.left>=r.left&&b.right<=r.right};})()`);
    const checkRailVersion = async width => {
      const {lines,mid,label,fits} = await railVersion();
      assert.deepEqual(lines.map(line=>line.text.replace(/\d/g,'0')),['VER.','000000','000000'],`rail version is VER. / YYMMDD / HHmmss at ${width}`);
      assert.equal(label,`VER. ${lines[1].text} ${lines[2].text}`);
      assert(lines.every((line,i)=>line.inside&&Math.abs(line.mid-mid)<=1&&(!i||line.top>lines[i-1].top)),`rail version lines are stacked, centered and not clipped at ${width}`);
      assert(fits,`rail version does not overflow the rail at ${width}`);
    };
    assert.equal(await evaluate("document.querySelector('.workspace footer')"),null,'STORY has no footer bar');
    assert.equal(await evaluate("(()=>{const chip=document.querySelector('.canvas-bottom>.graph-count-float'),count=chip.querySelector('#graph-count'),zoom=document.querySelector('.canvas-bottom>.zoom-tools').getBoundingClientRect(),r=chip.getBoundingClientRect(),v=document.querySelector('#viewport').getBoundingClientRect();return !chip.querySelector('.local-first-dot')&&/\\d/.test(count.textContent)&&!/VER|\\d{12}/.test(chip.textContent)&&r.left>=v.left&&r.right<zoom.left&&r.bottom<=v.bottom&&Math.abs((r.top+r.bottom)-(zoom.top+zoom.bottom))<=2})()"),true,'hosted node count floats bottom-left of the canvas, aligned with the zoom tools, without the local-first dot or version');
    await checkRailVersion(1280);
    assert.doesNotMatch(await evaluate("document.querySelector('.graph-count-float').textContent"),/postgres|pgsql/i);
    assert(await segmentLayout('.zoom-tools','#viewport'));
    await viewport(390,true);assert(await segmentLayout('.zoom-tools','#viewport'));assert.equal(await evaluate("getComputedStyle(document.querySelector('.graph-count-float')).display"),'none','hosted phones at 390px omit the floating node count');await checkRailVersion(390);
    await viewport(1280,false);
    await sleep(350); // Covers the removed 180 ms camera save delay.
    assert.equal(workspacePuts,beforeUi,'pan, zoom, Fit, same-name edit and navigation make no workspace requests');
    assert.deepEqual(await storedState(alice),afterStory);
    assert.equal(await evaluate('window.saveFeedback'),0,'ordinary browsing does not re-announce a saved status');
    await click('#open-projects');await wait(`!!document.querySelector('[data-focus-action=add-lane]')`);
    await click('[data-focus-action=add-lane]');
    await wait(`!!document.querySelector('dialog[open] [name=name]')`);
    await fill('dialog[open] [name=name]','Private Sprint');
    await wait(`document.querySelector('[data-focus-save-status]')?.textContent.includes('已自动保存')`);
    await click('dialog[open] [data-focus-action=editor-close]');
    await wait(`!!document.querySelector('.project-focus-lane')`);
    await click('[data-focus-action=add-card]');
    await wait("!!document.querySelector('dialog[open] [name=name]')");
    await fill('dialog[open] [name=name]','Private rollout task');
    await wait("document.querySelector('[data-focus-save-status]')?.textContent.includes('已自动保存')");
    await click('dialog[open] [data-focus-action=editor-close]');
    await wait("!!document.querySelector('.project-focus-card')");
    const beforeBlankTitle=await storedState(alice), beforeBlankTitlePuts=workspacePuts;
    await click('.project-focus-card [data-focus-action=detail]');
    await fill('dialog[open] [name=name]','');
    await wait("!!document.querySelector('dialog[open] .project-focus-dialog-error:not([hidden])')");
    assert.equal(await evaluate(`(()=>{
      const message=document.querySelector('dialog[open] .project-focus-dialog-error').textContent,toast=document.querySelector('#toast');
      return !!message&&document.querySelector('.project-focus-error').hidden&&(toast.hidden||toast.textContent!==message);
    })()`),true,'clearing an already saved work-card title shows only the editor error');
    await click('dialog[open] [data-focus-action=editor-close]');
    await wait("!document.querySelector('dialog.project-focus-item-dialog[open]')");
    assert.equal(workspacePuts,beforeBlankTitlePuts);
    assert.deepEqual(await storedState(alice),beforeBlankTitle,'closing a blank title must not modify the saved work card');
    await evaluate("document.querySelector('.project-focus-card').focus()");
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39,modifiers:1});
    await wait("!!document.querySelector('.project-focus-cell[data-column-id=doing] .project-focus-card')");
    await click('#know-me-tab');
    await wait(`!!document.querySelector('[data-know-me-action=add]')`);
    await click('[data-know-me-action=add]');
    await wait(`document.querySelectorAll('.know-me-card').length===1 && ${status('saved')}`);
    assert(await segmentLayout('.know-me .workspace-controls','#know-me-host'));
    await viewport(390,true);assert(await segmentLayout('.know-me .workspace-controls','#know-me-host'));
    await viewport(1280,false);
    const wikiTitle='.wiki-title-input', wikiBody='#wiki-markdown-source', wikiSave='[data-wiki-save]';
    const wikiHeading = text => `document.querySelector('.wiki-page-heading h2')?.textContent===${string(text)}&&!document.querySelector('.wiki-reading').hidden`;
    const editing = `!!document.querySelector(${string(wikiBody)})?.getClientRects().length`;
    const newWikiPage = async (title,tag=null) => {
      await click('.wiki-add');await wait(editing);
      if(tag)await evaluate(`document.querySelector('.wiki-edit-meta .wiki-seg [data-tag=${tag}] input').click()`);
      await fill('.wiki-title-input',title);
    };
    const storedPages = async () => (await storedWorkspace(alice)).customers[0].wikiPages ?? [];
    await click('#wiki-tab');
    await wait(`!document.querySelector('#wiki-host').hidden&&!!document.querySelector('.wiki-add')`);
    await newWikiPage('Private Event','event');
    await fill(wikiBody,'Release checklist');
    const beforeWiki = await storedWorkspace(alice);
    await blockWrites(async ()=>{
      await click(wikiSave);
      await wait(status('saving'));
      await wait(status('notSaved'));
      assert.equal(await evaluate(`document.querySelector(${string(wikiTitle)}).value`),'Private Event');
      assert.equal(await evaluate(`document.querySelector(${string(wikiBody)}).value`),'Release checklist');
      await wait(`document.querySelector('#save-banner').dataset.state==='wiki'&&!!document.querySelector('#save-banner [data-save-action=wiki]')`);
    });
    assert.deepEqual(await storedWorkspace(alice),beforeWiki,'a rejected WIKI save leaves the hosted snapshot intact');
    await click(wikiSave);await wait(wikiHeading('Private Event'));await saved();

    await newWikiPage('Draft after expiry');
    await pool.query("UPDATE udon_session SET expires_at=now() WHERE account_id=(SELECT id FROM udon_account WHERE username=$1)",[alice]);
    await click(wikiSave);await wait(`${formReady}&&document.querySelector('#app').inert`);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('#app')).display`),'none');
    const beforeReauth=await storedState(alice),putsBeforeReauth=workspacePuts;
    await auth(alice,alicePassword);
    await wait(`!document.querySelector('#app').inert&&!document.querySelector('#wiki-host').hidden&&${editing}`);
    assert.equal(await evaluate(`document.querySelector(${string(wikiTitle)}).value`),'Draft after expiry');
    assert.equal(workspacePuts,putsBeforeReauth,'same-page reauthentication does not submit the preserved draft');
    assert.deepEqual(await storedState(alice),beforeReauth);
    await click(wikiSave);await wait(wikiHeading('Draft after expiry'));await saved();
    const childPage = (await storedPages()).find(page=>page.title==='Private Event').id;
    assert.deepEqual((await storedPages()).map(page=>[page.title,page.tag??null]),[['Private Event','event'],['Draft after expiry',null]]);

    const arch = '#architecture-host', linkSelect = `${arch} .arch-props [data-p=addLink]`;
    const change = selector => evaluate(`document.querySelector(${string(selector)}).dispatchEvent(new Event('change',{bubbles:true}))`);
    await click('#architecture-tab');await wait(`!document.querySelector('${arch}').hidden&&!!document.querySelector('${arch} .arch-empty [data-a=new]')`);
    await click(`${arch} .arch-empty [data-a=new]`);await wait(`document.querySelectorAll('${arch} .arch-page').length===1`);await saved();
    await fill(`${arch} .arch-title`,'Release topology');await change(`${arch} .arch-title`);
    await wait(`document.querySelector('${arch} .arch-page[aria-selected=true]')?.textContent.trim()==='Release topology'`);await saved();
    await click(`${arch} .arch-shape`);await wait(`!!document.querySelector(${string(linkSelect)})`);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll(${string(`${linkSelect} option`)})].map(option=>option.value).filter(Boolean).map(value=>JSON.parse(value)).filter(link=>link.type==='wiki').map(link=>link.id).sort()`),
      (await storedPages()).map(page=>page.id).sort(),'the ARCH link picker targets WIKI pages');
    const beforeReference = await storedWorkspace(alice);
    await blockWrites(async ()=>{
      await fill(linkSelect,JSON.stringify({type:'wiki',id:childPage}));await change(linkSelect);
      await wait(status('saving'));await wait(status('notSaved'));
      assert.equal(await evaluate(`document.querySelector('${arch} .arch-props .arch-link-open')?.textContent.trim()`),'WIKI · Private Event','a failed diagram save keeps the edit');
    });
    assert.deepEqual(await storedWorkspace(alice),beforeReference,'a failed diagram save leaves the acknowledged hosted snapshot intact');
    const reference = `${arch} .arch-props [data-p=openLinkAt]`;
    await wait(`!!document.querySelector(${string(reference)})`);await saved();
    await click(reference);
    await wait(`!document.querySelector('#wiki-host').hidden&&${wikiHeading('Private Event')}`);

    const {rows:[{id:aliceId}]} = await pool.query('SELECT id FROM udon_account WHERE username=$1',[alice]);
    const draftKeys = () => evaluate(`new Promise(resolve=>{const request=indexedDB.open('udon-architecture',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('drafts');request.onerror=()=>resolve([]);
      request.onsuccess=()=>{const db=request.result,keys=db.transaction('drafts').objectStore('drafts').getAllKeys();
        keys.onsuccess=()=>{db.close();resolve(keys.result.map(String));};keys.onerror=()=>{db.close();resolve([]);};};})`);
    const seedDraft = (scope,doc,rev) => evaluate(`import('/src/architecture-cache.js').then(m=>m.saveDraft(${string(scope)},${string(doc)},${rev})).then(()=>true)`);
    const aliceArch = async () => { const [stored] = (await storedWorkspace(alice)).customers; return {customerId:stored.id,diagram:stored.architectureDiagrams[0]}; };
    const archOpen = `document.querySelector('${arch}')?.hidden===false&&document.querySelector('${arch} .arch-title')?.value`;
    {
      const {customerId,diagram} = await aliceArch();
      await seedDraft(`hosted:${aliceId}:${customerId}`,{...diagram,title:'Recovered topology'},diagram.rev);
      assert((await draftKeys()).includes(`hosted:${aliceId}:${customerId}:${diagram.id}`),'hosted drafts are scoped to the signed-in account');
      await reloadGate(`${visibleHome}&&${status('ready')}`);
      await click(customerButton);await wait(inStory);
      await click('#architecture-tab');await wait(`${archOpen}==='Recovered topology'`);
      assert(await evaluate(`!!document.querySelector('${arch} .arch-notice-info')`),'the same account recovers its ARCH draft after a reload');
      await poll(async()=>(await aliceArch()).diagram.title==='Recovered topology','the recovered ARCH draft was not saved');await saved();
      await click('#wiki-tab');await wait(`!document.querySelector('#wiki-host').hidden`);
    }

    const beforeReload=await storedState(alice),putsBeforeReload=workspacePuts;
    assert.equal(beforeReload.snapshot.view,'customer','the database snapshot really starts on a customer');
    await reloadGate(`${visibleHome}&&${status('ready')}`);
    assert(await evaluate("document.querySelector('#home-button').getAttribute('aria-current')==='page'&&!document.querySelector('#customer-nav [aria-current=page]')"));
    assert.deepEqual(await storedState(alice),beforeReload,'fresh Hosted entry does not change the stored customer view or revision');
    assert.equal(workspacePuts,putsBeforeReload,'reloading into HOME does not PUT');
    await click(customerButton);await wait(inStory);
    assert.match(await evaluate(`document.querySelector('#nodes').textContent`),/Private Story/);
    await click('#wiki-tab');await wait(`document.querySelector('#wiki-host .wiki-tree').textContent.includes('Draft after expiry')`);
    const [persisted] = (await storedWorkspace(alice)).customers;
    assert.ok(persisted.graph.nodes.some(node=>node.workPackages.some(item=>item.name==='Private Sprint')));
    assert.equal(persisted.knowMeCards.length,1);assert.equal(persisted.wikiPages.length,2);
    assert.equal('events' in persisted||'eventFolders' in persisted,false,'hosted snapshots no longer carry EVENT fields');
    assert.deepEqual(persisted.architectureDiagrams[0].shapes[0].link,{type:'wiki',id:childPage});
    assert.equal(persisted.wikiPages.find(page=>page.id===childPage).tag,'event');
    const customerAction = (action,id) => `[data-customer-action="${action}"][data-target-customer="${id}"]`;
    const summary = () => evaluate(`Object.fromEntries([...document.querySelectorAll('#home-workspace-summary [data-home-count]')]
      .map(el=>[el.dataset.homeCount,Number(el.textContent.match(/\\d+/)[0])]))`);
    const segments = () => evaluate("[...document.querySelectorAll('[data-home-segment]')].map(el=>el.dataset.homeSegment)");
    const counts = {customers:1,tracks:1,notes:1,pages:2,archived:0,cards:1,overdue:0,todo:0,doing:1,done:0};
    const emptyCounts = Object.fromEntries(Object.keys(counts).map(key=>[key,0]));
    await click('#home-button');await wait(visibleHome);
    assert.deepEqual(await summary(),counts);
    assert.deepEqual(await segments(),['doing']);
    assert.equal(await evaluate("document.querySelector('[data-home-percent=doing]').textContent"),'100%');
    await viewport(390,true);
    assert(await evaluate(`(()=>{const summary=document.querySelector('#home-workspace-summary'),r=summary.getBoundingClientRect();
      return r.left>=0&&r.right<=innerWidth&&summary.scrollWidth<=summary.clientWidth;})()`),'HOME summary is readable without horizontal overflow at 390px');
    await viewport(1280,false);
    await click(customerButton);await wait(inStory);
    await click('#nodes h3');await fill('#node-form [name=title]','');
    const beforeDraftArchive=workspacePuts;
    await hideToast();await menuAction('archive');await wait(toastShown);
    assert(['Save or cancel this workspace’s edits before archiving or deleting it.','请先保存或取消当前工作区的编辑，再归档或删除。'].includes(await evaluate("document.querySelector('#toast').textContent")),'the draft guard explains why archive was blocked');
    assert.equal(await evaluate("document.querySelector('#node-form [name=title]').value"),'','archive preserves unsubmitted edits');
    assert.equal(workspacePuts,beforeDraftArchive);
    await fill('#node-form [name=title]','Private Story');
    const beforeArchive=await storedState(alice);
    await blockWrites(async ()=>{
      await hideToast();await menuAction('archive');await wait(status('saving'));
      assert.equal(await evaluate("document.querySelector('#manage-customer').click(),document.querySelector('#customer-menu').hidden"),true,'the menu stays closed while saving');
      await wait(toastShown);
      assert.equal(await evaluate("document.querySelector('#home-page').hidden"),true,'a failed archive stays on the customer');
    });
    assert.deepEqual(await storedState(alice),beforeArchive,'a rejected archive does not remove or change the customer');
    const beforeArchiveRetry=workspacePuts;
    await menuAction('archive');await wait(visibleHome);
    assert.equal(workspacePuts,beforeArchiveRetry+1);
    const archived=await storedState(alice);
    assert.equal(archived.revision,beforeArchive.revision+1);
    assert.deepEqual(archived.snapshot.customers,[{...persisted,archived:true}],'archive preserves the full customer, not only its name');
    assert.equal(archived.snapshot.activeCustomerId,null);
    assert.equal(await evaluate("document.querySelectorAll('#customer-nav [data-customer]').length"),0);
    assert.deepEqual(await summary(),{...emptyCounts,archived:1});
    assert.deepEqual(await segments(),[]);
    await reloadGate(`${visibleHome}&&${status('ready')}`);
    assert.deepEqual(await summary(),{...emptyCounts,archived:1});
    async function downloadBackup(singleCustomer=false) {
      const downloads=await mkdtemp(join(profile,'all-data-backup-'));
      await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
      await click(singleCustomer?'#customer-export':'#export');
      const language=await evaluate("document.documentElement.lang");
      const base=language==='en'?(singleCustomer?'workspace-backup':'all-data-backup'):(singleCustomer?'工作区备份':'全部数据备份');
      const backupPath=join(downloads,`Story-${base}-${new Date().toISOString().slice(0,10)}.json`);
      return poll(async()=>{
        try{return JSON.parse(await readFile(backupPath,'utf8'));}
        catch(error){if(error.code!=='ENOENT')throw error;}
      },'Hosted workspace backup was not downloaded');
    }
    assert.deepEqual(await downloadBackup(),archived.snapshot);
    await click('#customer-archive');await click(customerAction('restore',persisted.id));
    await wait(`!!document.querySelector(${string(customerButton)})`);await saved();
    assert.deepEqual(await summary(),counts);
    assert.deepEqual((await storedWorkspace(alice)).customers,[persisted]);
    await click('#close-customer-manager');await click(customerButton);await wait(inStory);

    {
      // Failed saves show the banner, are resent by Retry, the online event and the 30-second timer, and guard switching.
      await evaluate(`(()=>{window.__realFetch??=window.fetch;window.fetch=async(url,options={})=>{
        if(String(url).includes('/api/workspace')&&options.method==='PUT'){
          if(window.__failPut)return new Response('{"error":"service_unavailable"}',{status:503,headers:{'content-type':'application/json'}});
          if(window.__losePut){window.__losePut=false;await window.__realFetch(url,options);throw new TypeError('Failed to fetch');}
        }
        return window.__realFetch(url,options);
      };})()`);
      const banner=`document.querySelector('#save-banner')`;
      const bannerIs=state=>`${banner}.hidden===false&&${banner}.dataset.state===${string(state)}&&${banner}.dataset.busy==='false'`;
      const bannerGone=`${banner}.hidden===true`;
      const bannerText=()=>evaluate(`({msg:${banner}.querySelector('.msg').textContent,buttons:[...${banner}.querySelectorAll('[data-save-action]')].map(b=>[b.dataset.saveAction,b.textContent])})`);
      const rename=async name=>{
        await click('#rename-customer');await wait("document.activeElement?.id==='rename-customer-input'");
        await fill('#rename-customer-input',name);await keyPress('Enter');
      };
      const closeRename=async()=>{if(await evaluate("!!document.querySelector('#rename-customer-input')")){await evaluate("document.querySelector('#rename-customer-input').focus()");await keyPress('Escape');await wait("!document.querySelector('#rename-customer-input')");}};
      const failRename=async name=>{
        await evaluate('window.__failPut=true');await rename(name);
        await wait(`${bannerIs('retry')}&&${status('notSaved')}`);await closeRename();
      };
      const storedName=async()=>(await storedState(alice)).snapshot.customers[0].name;
      const start=(await storedState(alice)).revision;

      await failRename('Retry by button');
      assert.equal((await storedState(alice)).revision,start,'a 503 stores nothing');
      assert.deepEqual(await bannerText(),{msg:'⚠ 最近的修改还没存到服务器。 别刷新、别切换工作区，否则这些修改会丢。网络恢复后会自动重存，也可以点「重试」。',buttons:[['retry','重试']]});
      await locale('en');await wait(`${banner}.dataset.locale==='en'`);
      assert.deepEqual(await bannerText(),{msg:'⚠ Your latest edits haven’t reached the server. Don’t refresh or switch workspaces, or they’ll be lost.It will retry automatically once you’re back online, or tap Retry.',buttons:[['retry','Retry']]});
      for(const [width,lang] of [[1440,'en'],[768,'en'],[390,'en'],[390,'zh'],[768,'zh'],[1440,'zh']]){
        await viewport(width,width===390);await locale(lang);await wait(`${banner}.dataset.locale===${string(lang)}&&innerWidth===${width}`);
        const layout=await evaluate(`(()=>{
          const box=el=>el?.getClientRects().length?el.getBoundingClientRect():null,b=box(${banner});
          const overlaps=el=>{const r=box(el);return !!r&&r.left<b.right&&b.left<r.right&&r.top<b.bottom&&b.top<r.bottom;};
          return {scroll:document.scrollingElement.scrollWidth<=innerWidth,inside:b.left>=0&&b.right<=innerWidth&&b.width>0,
            clipped:${banner}.scrollWidth>${banner}.clientWidth,
            covers:[...document.querySelectorAll('#manage-customer,#save-state')].some(overlaps)};
        })()`);
        assert.deepEqual(layout,{scroll:true,inside:true,clipped:false,covers:false},`banner layout at ${width} ${lang}`);
      }
      await viewport(1280,false);
      const putsBeforeRetry=workspacePuts;
      await evaluate('window.__failPut=false');await click('#save-banner [data-save-action=retry]');
      await wait(`${bannerGone}&&${status('saved')}`);
      assert.equal(workspacePuts,putsBeforeRetry+1);
      assert.deepEqual([(await storedState(alice)).revision,await storedName()],[start+1,'Retry by button']);

      await failRename('Retry when online');
      await evaluate('window.__failPut=false;window.dispatchEvent(new Event("online"))');
      await wait(`${bannerGone}&&${status('saved')}`);
      assert.deepEqual([(await storedState(alice)).revision,await storedName()],[start+2,'Retry when online']);

      await failRename('Retry every 30 seconds');
      assert(await evaluate('window.__intervals.length>0'),'the save retry runs on a 30-second timer');
      await evaluate('window.__failPut=false;window.__intervals.forEach(callback=>callback())');
      await wait(`${bannerGone}&&${status('saved')}`);
      assert.deepEqual([(await storedState(alice)).revision,await storedName()],[start+3,'Retry every 30 seconds']);

      // A PUT that landed but whose answer was lost is adopted on retry, not reported as a conflict or sent again.
      await evaluate('window.__losePut=true');await rename('Landed before timeout');
      await wait(bannerIs('retry'));await closeRename();
      assert.equal((await storedState(alice)).revision,start+4);
      const putsBeforeAdopt=workspacePuts;
      await click('#save-banner [data-save-action=retry]');
      await wait(`${bannerGone}&&${status('saved')}`);
      assert.equal(workspacePuts,putsBeforeAdopt,'the landed copy is adopted without another PUT');
      assert.deepEqual([(await storedState(alice)).revision,await storedName()],[start+4,'Landed before timeout']);
      await rename('After adopted save');await wait(`${status('saved')}&&${bannerGone}`);
      assert.equal((await storedState(alice)).revision,start+5);

      // Switching customers with unsaved edits asks first (naming the customer as shown, since a failed rename is not applied on screen); Retry saves and then continues.
      await failRename('Retry before leaving');
      await click('#home-button');await wait(`document.querySelector('#confirm-dialog').open`);
      assert.deepEqual(await evaluate(`['#confirm-title','#confirm-body','#confirm-no','#confirm-yes'].map(s=>document.querySelector(s).textContent.trim())`),
        ['先处理保存失败，再切换工作区','「After adopted save」还有修改没存到服务器，现在切走会丢。','留在本页','重试']);
      await click('#confirm-no');await wait(`!document.querySelector('#confirm-dialog').open`);
      await sleep(200);
      assert(await evaluate(`${inStory}&&${bannerIs('retry')}`),'Stay keeps the customer and its unsaved edits');
      assert.equal((await storedState(alice)).revision,start+5);
      await evaluate('window.__failPut=false');
      await click('#home-button');await wait(`document.querySelector('#confirm-dialog').open`);await click('#confirm-yes');
      await wait(`${visibleHome}&&${bannerGone}&&${status('saved')}`);
      assert.deepEqual([(await storedState(alice)).revision,await storedName()],[start+6,'Retry before leaving']);
      await click(customerButton);await wait(inStory);
      await rename(persisted.name);await wait(`${status('saved')}&&${bannerGone}`);

      // A refused Story resize is put back on screen with an info banner asking to redo it, and is never retried.
      const card='#nodes .node:has(.node-resize)';
      const cardWidth=()=>evaluate(`document.querySelector(${string(card)}).offsetWidth`);
      const widthBefore=await cardWidth(),revBefore=(await storedState(alice)).revision;
      const from=await evaluate(`(()=>{const r=document.querySelector(${string(card+' .node-resize')}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await evaluate('window.__failPut=true');
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...from});
      await send('Input.dispatchMouseEvent',{type:'mousePressed',...from,button:'left',clickCount:1});
      for(let i=1;i<=4;i++)await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:from.x+50*i,y:from.y,button:'left',buttons:1});
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:from.x+200,y:from.y,button:'left',clickCount:1});
      await wait(`${banner}.hidden===false&&${banner}.dataset.state==='drag'`);
      assert.equal(await cardWidth(),widthBefore,'the refused resize is put back');
      assert.deepEqual({...await bannerText(),info:await evaluate(`${banner}.classList.contains('info')`)},
        {msg:'拖动 / 调整大小没存上，已退回原位。 网络恢复后请重做一次。',buttons:[['dismiss','知道了']],info:true});
      const putsAfterDrag=workspacePuts;
      await evaluate('window.__failPut=false;window.dispatchEvent(new Event("online"));window.__intervals.forEach(callback=>callback())');await sleep(300);
      assert.equal(workspacePuts,putsAfterDrag,'a refused resize is not retried');
      await click('#save-banner [data-save-action=dismiss]');await wait(bannerGone);
      assert.deepEqual([(await storedState(alice)).revision,await cardWidth()],[revBefore,widthBefore]);
    }

    await secondDevice(alice,alicePassword,'Saved by another device');
    await click('#rename-customer');await wait("document.activeElement?.id==='rename-customer-input'");
    await fill('#rename-customer-input','Conflicting browser change');await keyPress('Enter');await wait(status('conflict'));
    assert.equal(await evaluate(`document.querySelector('#rename-customer-input').value`),'Conflicting browser change');
    assert.deepEqual(await evaluate(`document.querySelector('#save-banner').hidden?null:[...document.querySelectorAll('#save-banner [data-save-action]')].map(b=>b.dataset.saveAction)`),['export','reload','restore']);
    {
      const putsInConflict=workspacePuts;
      await evaluate('window.dispatchEvent(new Event("online"));window.__intervals.forEach(callback=>callback())');await sleep(500);
      assert.equal(workspacePuts,putsInConflict,'a conflict is never resent automatically');
      assert(await evaluate(`document.querySelector('#save-banner').dataset.state==='conflict'`));
    }
    const {rows:[winner]}=await pool.query('SELECT snapshot FROM udon_workspace JOIN udon_account ON id=account_id WHERE username=$1',[alice]);
    assert.equal(winner.snapshot.customers[0].name,'Saved by another device');
    {
      // The three conflict steps can be taken in order: ① export, ② reload keeps the same prompt, ③ opens the copy.
      const downloads=await mkdtemp(join(profile,'conflict-copy-'));
      await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
      await click('#save-banner [data-save-action=export]');
      const copy=await poll(async()=>{
        const file=(await readdir(downloads)).find(name=>name.endsWith('-unconfirmed.json'));
        if(!file)return;
        try{return JSON.parse(await readFile(join(downloads,file),'utf8'));}catch{}
      },'the unconfirmed copy was not downloaded');
      assert.equal(copy.customers[0].name,'Conflicting browser change','the copy keeps the unsaved edit');
      const putsBeforeReload=workspacePuts;
      acceptRecoveryReload=true;
      try {
        await evaluate('window.previousAuthDocument=true');
        await click('#save-banner [data-save-action=reload]');
        await wait(`!window.previousAuthDocument&&${status('ready')}&&document.querySelector('#save-banner')?.hidden===false&&document.querySelector('#save-banner').dataset.state==='restore'`);
      } finally {acceptRecoveryReload=false;}
      const banner=await evaluate(`({msg:document.querySelector('#save-banner .msg').textContent,buttons:[...document.querySelectorAll('#save-banner [data-save-action]')].map(b=>b.dataset.saveAction)})`);
      assert.deepEqual(banner.buttons,['pick','forget'],'after ② the same prompt offers ③');
      assert.match(banner.msg,/^⚠ (另一台设备改过这个工作区。|Another device changed this workspace\.) ①.*③.*-unconfirmed/,'after ② the prompt still names the three steps and the copy to choose');
      await evaluate(`document.querySelector('#import-file').click=()=>{window.__pickedCopy=true;}`);
      await click('#save-banner [data-save-action=pick]');
      assert.deepEqual(await evaluate(`[window.__pickedCopy===true,document.querySelector('#save-banner').hidden]`),[true,true],'③ opens the existing import chooser');
      assert.equal(workspacePuts,putsBeforeReload,'the conflict steps write nothing by themselves');
    }
    await keyPress('Escape');await wait("!document.querySelector('#rename-customer-input')");
    {
      // Banner steps stay usable while a refused Story inline edit is still open: ① writes nothing and keeps the editor.
      await secondDevice(alice,alicePassword,'Saved again by another device');
      const inlineTitle='.inline-input[data-field="title"]';
      await evaluate(`document.querySelector('#nodes .node h3').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
      await wait(`!!document.querySelector(${string(inlineTitle)})`);
      await fill(inlineTitle,'Inline text refused by conflict');await evaluate(`document.querySelector(${string(inlineTitle)}).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);await wait(status('conflict'));
      const editorKept=`document.querySelector(${string(inlineTitle)})?.value==='Inline text refused by conflict'`;
      assert(await evaluate(editorKept),'the refused inline edit stays open');
      const downloads=await mkdtemp(join(profile,'inline-conflict-copy-'));
      await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
      const putsBeforeExport=workspacePuts;
      await click('#save-banner [data-save-action=export]');
      const copy=await poll(async()=>{
        const file=(await readdir(downloads)).find(name=>name.endsWith('-unconfirmed.json'));
        if(!file)return;
        try{return JSON.parse(await readFile(join(downloads,file),'utf8'));}catch{}
      },'① did not download the copy while the inline editor was open');
      assert(JSON.stringify(copy).includes('Inline text refused by conflict'),'the copy is the refused write with the inline text');
      await sleep(300);
      assert.equal(workspacePuts,putsBeforeExport,'① sends no PUT');
      assert(await evaluate(`document.querySelector('#save-banner').dataset.state==='conflict'&&${editorKept}`),'① keeps the conflict and the editor');
      acceptRecoveryReload=true;
      try {
        await evaluate('window.previousAuthDocument=true');
        await click('#save-banner [data-save-action=reload]');
        await wait(`!window.previousAuthDocument&&${status('ready')}&&document.querySelector('#save-banner')?.hidden===false&&document.querySelector('#save-banner').dataset.state==='restore'`);
      } finally {acceptRecoveryReload=false;}
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('#save-banner [data-save-action]')].map(b=>b.dataset.saveAction)`),['pick','forget'],'after ② the prompt offers ③');
      assert.equal(workspacePuts,putsBeforeExport,'① and ② write nothing');
      await click('#save-banner [data-save-action=forget]');await wait(`document.querySelector('#save-banner').hidden`);
    }
    {
      // Text typed into the open inline editor after a 409 goes into ①'s copy, and ② asks before reloading it away.
      await secondDevice(alice,alicePassword,'Saved by another device once more');
      const inlineTitle='.inline-input[data-field="title"]',typed=value=>`document.querySelector(${string(inlineTitle)})?.value===${string(value)}`;
      await evaluate(`document.querySelector('#nodes .node h3').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
      await wait(`!!document.querySelector(${string(inlineTitle)})`);
      await fill(inlineTitle,'Refused inline title');await evaluate(`document.querySelector(${string(inlineTitle)}).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);await wait(status('conflict'));
      await fill(inlineTitle,'Typed after the conflict');
      const downloads=await mkdtemp(join(profile,'inline-draft-copy-'));
      await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
      const putsBefore=workspacePuts;
      await click('#save-banner [data-save-action=export]');
      const copy=await poll(async()=>{
        const file=(await readdir(downloads)).find(name=>name.endsWith('-unconfirmed.json'));
        if(!file)return;
        try{return JSON.parse(await readFile(join(downloads,file),'utf8'));}catch{}
      },'① did not download the copy');
      assert(JSON.stringify(copy).includes('Typed after the conflict'),'① puts text typed after the 409 into the copy');
      assert(!JSON.stringify(copy).includes('Refused inline title'),'the copy holds the editor text, not the older refused title');
      await fill(inlineTitle,'Typed after the export');
      await evaluate('window.previousAuthDocument=true');
      await click('#save-banner [data-save-action=reload]');
      await wait(`document.querySelector('#confirm-dialog').open`);
      assert.deepEqual(await evaluate(`[document.querySelector('#confirm-title').textContent,document.querySelector('#confirm-no').textContent]`),['编辑框里还有字不在副本里','留在本页'],'② asks before losing text the copy lacks');
      await click('#confirm-no');await wait(`!document.querySelector('#confirm-dialog').open`);
      await sleep(300);
      assert(await evaluate(`window.previousAuthDocument===true&&${typed('Typed after the export')}&&document.querySelector('#save-banner').dataset.state==='conflict'`),'「留在本页」 keeps the page, the editor text and the conflict');
      assert.equal(workspacePuts,putsBefore,'①, ② and staying write nothing');
      acceptRecoveryReload=true;
      try {
        await click('#save-banner [data-save-action=reload]');
        await wait(`document.querySelector('#confirm-dialog').open`);
        await click('#confirm-yes');
        await wait(`!window.previousAuthDocument&&${status('ready')}&&document.querySelector('#save-banner')?.hidden===false&&document.querySelector('#save-banner').dataset.state==='restore'`);
      } finally {acceptRecoveryReload=false;}
      assert.equal(workspacePuts,putsBefore,'discarding and reloading writes nothing');
      await click('#save-banner [data-save-action=forget]');await wait(`document.querySelector('#save-banner').hidden`);
    }
    {
      // Editor text the copy cannot take keeps ③ from reloading; an editor closed with Esc asks nothing at ②.
      const inlineTitle='.inline-input[data-field="title"]',inlineSub='.inline-input[data-field="subtitle"]';
      const openRefused=async(other,title)=>{
        await secondDevice(alice,alicePassword,other);
        await evaluate(`document.querySelector('#nodes .node h3').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
        await wait(`!!document.querySelector(${string(inlineTitle)})`);
        await fill(inlineTitle,title);await evaluate(`document.querySelector(${string(inlineTitle)}).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);await wait(status('conflict'));
      };
      const escape=()=>evaluate(`document.querySelector(${string(inlineTitle)}).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
      const reloadToRestore=async()=>{
        acceptRecoveryReload=true;
        try {
          await evaluate('window.previousAuthDocument=true');
          await click('#save-banner [data-save-action=reload]');
          await wait(`document.querySelector('#confirm-dialog')?.open||!window.previousAuthDocument&&${status('ready')}&&document.querySelector('#save-banner')?.dataset.state==='restore'`);
          assert.equal(await evaluate(`!!document.querySelector('#confirm-dialog')?.open`),false,'② asks nothing once the editor holds no unsaved text');
        } finally {acceptRecoveryReload=false;}
        await click('#save-banner [data-save-action=forget]');await wait(`document.querySelector('#save-banner').hidden`);
      };
      // ③ with an empty title and a new subtitle: the copy cannot hold them, so the page stays until they are given up.
      await openRefused('Saved by another device before ③','Refused before ③');
      await fill(inlineTitle,'');await fill(inlineSub,'Meaningful subtitle typed after the conflict');
      const kept=`document.querySelector(${string(inlineTitle)})?.value===''&&document.querySelector(${string(inlineSub)})?.value==='Meaningful subtitle typed after the conflict'`;
      let downloads=await mkdtemp(join(profile,'inline-partial-copy-'));
      await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
      let putsBefore=workspacePuts;
      await evaluate('window.previousAuthDocument=true');
      await click('#save-banner [data-save-action=restore]');
      await wait(`document.querySelector('#confirm-dialog').open`);
      const prompt=await evaluate(`[document.querySelector('#confirm-title').textContent,document.querySelector('#confirm-body').textContent,document.querySelector('#confirm-no').textContent]`);
      assert.equal(prompt[0],'编辑框里还有字不在副本里','③ asks before reloading text the copy cannot take');
      assert.match(prompt[1],/放不进副本.*补全/,'the prompt says the text cannot go into the copy and how to keep it');
      assert.equal(prompt[2],'留在本页','staying is offered');
      await sleep(600);
      assert(await evaluate(`window.previousAuthDocument===true&&${kept}&&document.querySelector('#save-banner').dataset.state==='conflict'`),'③ does not reload while the prompt is open');
      await click('#confirm-no');await wait(`!document.querySelector('#confirm-dialog').open`);
      await sleep(600);
      assert(await evaluate(`window.previousAuthDocument===true&&${kept}&&document.querySelector('#save-banner').dataset.state==='conflict'`),'「留在本页」 keeps the page, both fields and the conflict');
      assert.equal(workspacePuts,putsBefore,'③ and staying write nothing');
      assert(await poll(async()=>(await readdir(downloads)).some(name=>name.endsWith('-unconfirmed.json')),'③ did not export the copy first'));
      acceptRecoveryReload=true;
      try {
        await click('#save-banner [data-save-action=restore]');
        await wait(`document.querySelector('#confirm-dialog').open`);
        await click('#confirm-yes');
        await wait(`!window.previousAuthDocument&&${status('ready')}&&document.querySelector('#save-banner')?.dataset.state==='restore'`);
      } finally {acceptRecoveryReload=false;}
      assert.equal(workspacePuts,putsBefore,'giving the text up and reloading writes nothing');
      await click('#save-banner [data-save-action=forget]');await wait(`document.querySelector('#save-banner').hidden`);
      // ① exports the editor text, Esc closes the editor, ② reloads without asking.
      await openRefused('Saved by another device before Esc','Refused before Esc');putsBefore=workspacePuts;
      await click('#save-banner [data-save-action=export]');await sleep(300);
      await escape();await wait(`!document.querySelector(${string(inlineTitle)})`);
      await reloadToRestore();
      assert.equal(workspacePuts,putsBefore,'①, Esc and ② write nothing');
      // A partial ① (empty title) followed by Esc asks nothing at ② either.
      await openRefused('Saved by another device before partial Esc','Refused before partial Esc');const partialPuts=workspacePuts;
      await fill(inlineTitle,'');await fill(inlineSub,'Subtitle that cannot be exported');
      await click('#save-banner [data-save-action=export]');await sleep(300);
      await escape();await wait(`!document.querySelector(${string(inlineTitle)})`);
      await reloadToRestore();
      assert.equal(workspacePuts,partialPuts,'partial ①, Esc and ② write nothing');
      // A refused delete leaves no customer in the copy for the editor text: ① says so and ② still asks.
      const doomed=(await storedWorkspace(alice)).customers.find(item=>!item.archived);
      await click('#add-customer');await wait(`document.querySelector('#customer-dialog').open`);
      await fill('#customer-name','Customer that stays after delete');await submit('#customer-form');
      await wait(`document.querySelector('#rename-customer')?.textContent==='Customer that stays after delete'`);await saved();
      await click(`#customer-nav [data-customer=${string(doomed.id)}]`);
      await wait(`document.querySelector('#rename-customer')?.textContent===${string(doomed.name)}`);
      await click('#customer-story-tab');await wait(`${inStory}&&!!document.querySelector('#nodes .node h3')`);
      await secondDevice(alice,alicePassword,'Saved by another device before delete');
      await menuAction('delete');await wait(`document.querySelector('#customer-delete-dialog').open`);
      await fill('#customer-delete-name',doomed.name);await submit('#customer-delete-form');await wait(status('conflict'));
      await click('#cancel-customer-delete');await wait(`!document.querySelector('#customer-delete-dialog').open`);
      await evaluate(`document.querySelector('#nodes .node h3').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
      await wait(`!!document.querySelector(${string(inlineTitle)})`);
      await fill(inlineTitle,'Title typed after refused delete');await fill(inlineSub,'Subtitle typed after refused delete');
      const deleteKept=`document.querySelector(${string(inlineTitle)})?.value==='Title typed after refused delete'&&document.querySelector(${string(inlineSub)})?.value==='Subtitle typed after refused delete'`;
      downloads=await mkdtemp(join(profile,'inline-deleted-copy-'));
      await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
      putsBefore=workspacePuts;
      await click('#save-banner [data-save-action=export]');
      const deletedCopy=await poll(async()=>{
        const file=(await readdir(downloads)).find(name=>name.endsWith('-unconfirmed.json'));
        if(!file)return;
        try{return JSON.parse(await readFile(join(downloads,file),'utf8'));}catch{}
      },'① did not download the copy after the refused delete');
      assert(!JSON.stringify(deletedCopy).includes('typed after refused delete'),'the refused delete has no customer to hold the editor text');
      assert.match(await evaluate(`document.querySelector('#toast').textContent`),/不含编辑框/,'① says the copy lacks the editor text');
      await evaluate('window.previousAuthDocument=true');
      await click('#save-banner [data-save-action=reload]');
      await wait(`document.querySelector('#confirm-dialog')?.open||!window.previousAuthDocument`);
      assert.equal(await evaluate(`!!document.querySelector('#confirm-dialog')?.open`),true,'② asks before losing editor text the copy has no customer for');
      assert.match(await evaluate(`document.querySelector('#confirm-body').textContent`),/副本里没有这个工作区/,'the prompt names the missing customer');
      await click('#confirm-no');await wait(`!document.querySelector('#confirm-dialog').open`);
      await sleep(600);
      assert(await evaluate(`window.previousAuthDocument===true&&${deleteKept}&&document.querySelector('#save-banner').dataset.state==='conflict'`),'「留在本页」 keeps the page, both fields and the conflict');
      assert.equal(workspacePuts,putsBefore,'①, ② and staying write nothing after the refused delete');
      acceptRecoveryReload=true;
      try {
        await click('#save-banner [data-save-action=reload]');
        await wait(`document.querySelector('#confirm-dialog').open`);
        await click('#confirm-yes');
        await wait(`!window.previousAuthDocument&&${status('ready')}&&document.querySelector('#save-banner')?.dataset.state==='restore'`);
      } finally {acceptRecoveryReload=false;}
      assert.equal(workspacePuts,putsBefore,'giving the text up and reloading writes nothing');
      await click('#save-banner [data-save-action=forget]');await wait(`document.querySelector('#save-banner').hidden`);
      // Signing in again after another device saved is a conflict with no refused write: ① and ③ export this page with the editor text.
      const noCopy=async(other,title,subtitle)=>{
        const {name}=(await storedWorkspace(alice)).customers.find(item=>item.id===doomed.id);
        await click(`#customer-nav [data-customer=${string(doomed.id)}]`);
        await wait(`document.querySelector('#rename-customer')?.textContent===${string(name)}`);
        await click('#customer-story-tab');await wait(`${inStory}&&!!document.querySelector('#nodes .node h3')`);
        await secondDevice(alice,alicePassword,other);
        await pool.query("UPDATE udon_session SET expires_at=now() WHERE account_id=(SELECT id FROM udon_account WHERE username=$1)",[alice]);
        await evaluate(`window.dispatchEvent(new Event('focus'))`);
        await wait(`${formReady}&&document.querySelector('#app').inert`);
        await auth(alice,alicePassword);
        await wait(`!document.querySelector('#app').inert&&${status('conflict')}&&document.querySelector('#save-banner')?.dataset.state==='conflict'`);
        await evaluate(`document.querySelector('#nodes .node h3').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
        await wait(`!!document.querySelector(${string(inlineTitle)})`);
        await fill(inlineTitle,title);await fill(inlineSub,subtitle);
        const dir=await mkdtemp(join(profile,'inline-no-copy-'));
        await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
        return dir;
      };
      const copyWith=(dir,text,message)=>poll(async()=>{
        const file=(await readdir(dir)).find(name=>name.endsWith('-unconfirmed.json'));
        if(!file)return;
        try{const copy=await readFile(join(dir,file),'utf8');JSON.parse(copy);return copy.includes(text);}catch{}
      },message);
      downloads=await noCopy('Saved by another device before sign-in','Title typed after sign-in','Subtitle typed after sign-in');
      const signInKept=`document.querySelector(${string(inlineTitle)})?.value==='Title typed after sign-in'&&document.querySelector(${string(inlineSub)})?.value==='Subtitle typed after sign-in'`;
      putsBefore=workspacePuts;
      await evaluate('window.previousAuthDocument=true');
      await click('#save-banner [data-save-action=reload]');
      await wait(`document.querySelector('#confirm-dialog')?.open||!window.previousAuthDocument`);
      assert.equal(await evaluate(`!!document.querySelector('#confirm-dialog')?.open`),true,'② asks before losing editor text when there is no copy yet');
      assert.match(await evaluate(`document.querySelector('#confirm-body').textContent`),/还没有副本/,'the prompt says there is no copy yet');
      await click('#confirm-no');await wait(`!document.querySelector('#confirm-dialog').open`);
      assert(await evaluate(`window.previousAuthDocument===true&&${signInKept}&&document.querySelector('#save-banner').dataset.state==='conflict'`),'「留在本页」 keeps the page, both fields and the conflict');
      await click('#save-banner [data-save-action=export]');
      assert(await copyWith(downloads,'Subtitle typed after sign-in','① did not export this page with the editor text'),'① exports the editor text without a refused write');
      assert.doesNotMatch(await evaluate(`document.querySelector('#toast').textContent`),/不含编辑框/,'① reports a full copy');
      await reloadToRestore();
      assert.equal(workspacePuts,putsBefore,'①, ② and staying write nothing without a refused write');
      downloads=await noCopy('Saved by another device before sign-in ③','Title typed before ③','Subtitle typed before ③');
      putsBefore=workspacePuts;
      acceptRecoveryReload=true;
      try {
        await evaluate('window.previousAuthDocument=true');
        await click('#save-banner [data-save-action=restore]');
        await wait(`!window.previousAuthDocument&&${status('ready')}&&document.querySelector('#save-banner')?.dataset.state==='restore'`);
      } finally {acceptRecoveryReload=false;}
      assert(await copyWith(downloads,'Subtitle typed before ③','③ did not export this page with the editor text'),'③ exports the editor text without a refused write');
      assert.equal(workspacePuts,putsBefore,'③ writes nothing without a refused write');
      await click('#save-banner [data-save-action=forget]');await wait(`document.querySelector('#save-banner').hidden`);
    }
    const {customerId:archCustomer,diagram:archDiagram} = await aliceArch();
    const aliceDraft = `hosted:${aliceId}:${archCustomer}:${archDiagram.id}`;
    await seedDraft(`hosted:${aliceId}:${archCustomer}`,{...archDiagram,title:'Abandoned topology'},archDiagram.rev);
    assert((await draftKeys()).includes(aliceDraft));
    acceptDraftDiscard = true;
    await click('#account-logout');await wait(formReady);
    assert.equal(didConfirmDiscard,true);
    acceptDraftDiscard = false;
    assert.equal(await evaluate(`document.querySelector('#app').children.length`),0);
    assert.deepEqual((await draftKeys()).filter(key=>key.startsWith(`hosted:${aliceId}:`)),[],'an explicit sign-out discards the account ARCH drafts');
    await auth(alice,alicePassword);await ready();
    await click(customerButton);await wait(inStory);
    await click('#architecture-tab');await wait(`${archOpen}==='Recovered topology'`);
    assert.equal(await evaluate(`!!document.querySelector('${arch} .arch-notice')`),false,'signing back in after a sign-out offers no ARCH draft');
    assert.deepEqual((await draftKeys()).filter(key=>key.startsWith(`hosted:${aliceId}:`)),[]);
    await fill(`${arch} .arch-title`,'Dirty topology');await change(`${arch} .arch-title`);
    acceptDraftDiscard = true;
    await click('#account-logout');await wait(formReady);
    acceptDraftDiscard = false;
    assert.deepEqual((await draftKeys()).filter(key=>key.startsWith(`hosted:${aliceId}:`)),[],'unload saves cannot resurrect a discarded ARCH draft');
    await auth(alice,alicePassword);await ready();
    // A clean ARCH save leaves no draft behind, so signing out afterwards does not ask to discard anything.
    {
      await click(customerButton);await wait(inStory);
      await click('#architecture-tab');await wait(`!!(${archOpen})`);
      const putsBefore = workspacePuts;
      await fill(`${arch} .arch-title`,'Clean topology');await change(`${arch} .arch-title`);
      await poll(async()=>(await aliceArch()).diagram.title==='Clean topology'&&workspacePuts>putsBefore,'the ARCH edit was not saved');await saved();
      await sleep(600);
      assert.deepEqual((await draftKeys()).filter(key=>key.startsWith(`hosted:${aliceId}:`)),[],'a clean ARCH save leaves no draft');
      const dialogsBefore = confirmDialogs;
      await click('#account-logout');await wait(formReady);
      assert.equal(confirmDialogs,dialogsBefore,'signing out after a clean ARCH save asks nothing');
      await auth(alice,alicePassword);await ready();
    }
    // Conflict-panel actions chosen right after a 409, before any page reload, must act on the server state and keep the draft until then.
    {
      const aliceDrafts = async () => (await draftKeys()).filter(key=>key.startsWith(`hosted:${aliceId}:`));
      const draftBase = (customerId,id) => evaluate(`import('/src/architecture-cache.js').then(m=>m.loadDraft(${string(`hosted:${aliceId}:`)}+${string(customerId)},${string(id)})).then(d=>d?.baseRev??'none')`);
      const unrefreshedConflict = async label => {
        await click(customerButton);await wait(inStory);
        await click('#architecture-tab');await wait(`!!(${archOpen})`);await sleep(300);
        const {snapshot,revision} = await storedState(alice);
        const customerIndex = snapshot.customers.findIndex(item=>item.architectureDiagrams?.length);
        const target = snapshot.customers[customerIndex], diagram = target.architectureDiagrams[0];
        const winner = {...diagram,title:`Winner ${label}`,rev:diagram.rev+1};
        const next = {...snapshot,customers:snapshot.customers.map((item,i)=>i===customerIndex?{...item,architectureDiagrams:[winner,...item.architectureDiagrams.slice(1)]}:item)};
        await pool.query('UPDATE udon_workspace SET snapshot=$2::jsonb,revision=$3 WHERE account_id=(SELECT id FROM udon_account WHERE username=$1)',
          [alice,JSON.stringify(next),revision+1]);
        await fill(`${arch} .arch-title`,`Loser ${label}`);await change(`${arch} .arch-title`);
        await wait(`${status('conflict')}&&!!document.querySelector('${arch} .arch-notice-conflict')`);
        await poll(async()=>await draftBase(target.id,diagram.id)===diagram.rev,'the conflict draft keeps the losing base revision');
        return {customerId:target.id,diagram,winner,revision:revision+1};
      };
      const conflictButton = index => evaluate(`(()=>{window.previousAuthDocument=true;document.querySelectorAll('${arch} .arch-notice-conflict button')[${index}].click();return true;})()`);
      // Save copy: the page reloads, then the copy is written against the fresh revision; the winner stays untouched.
      {
        const {customerId,diagram,winner,revision} = await unrefreshedConflict('copy');
        const putsBefore = workspacePuts;
        await conflictButton(1);
        await wait(`!window.previousAuthDocument&&/^Loser copy (copy|\u526f\u672c)$/.test(${archOpen}||'')`);
        await poll(async()=>(await storedWorkspace(alice)).customers.find(item=>item.id===customerId).architectureDiagrams.length===2,'the copy was not saved');
        await saved();
        const stored = await storedState(alice), diagrams = stored.snapshot.customers.find(item=>item.id===customerId).architectureDiagrams;
        const original = diagrams.find(item=>item.id===diagram.id), copy = diagrams.find(item=>item.id!==diagram.id);
        assert.deepEqual([original.title,original.rev],[winner.title,winner.rev],'the winner is unchanged by save copy');
        assert.match(copy.title,/^Loser copy (copy|\u526f\u672c)$/,'the copy holds the losing content');
        assert(stored.revision>revision&&workspacePuts>putsBefore,'the copy is saved against the reloaded revision');
        assert.equal(await evaluate(`${archOpen}`),copy.title,'the toolbar title follows the copy');
        await sleep(600);
        assert.deepEqual(await aliceDrafts(),[],'no draft remains for the original or the copy');
        assert.equal(await evaluate(`!!document.querySelector('${arch} .arch-notice-conflict')`),false);
        assert.equal(await evaluate(status('conflict')),false,'hosted is no longer in conflict');
        await reloadGate(`${archOpen}===${string(copy.title)}||${visibleHome}||${inStory}`);
        if (await evaluate(`${archOpen}`)!==copy.title) {
          if (await evaluate(visibleHome)) {await click(customerButton);await wait(inStory);}
          await click('#architecture-tab');await wait(`!!(${archOpen})`);
          await evaluate(`[...document.querySelectorAll('${arch} .arch-page')].find(b=>b.dataset.page===${string(copy.id)})?.click()`);
        }
        await wait(`${archOpen}===${string(copy.title)}`);
        assert.deepEqual(await aliceDrafts(),[]);
        const removed = {...stored.snapshot,customers:stored.snapshot.customers.map(item=>item.id===customerId?{...item,architectureDiagrams:[original]}:item)};
        await pool.query('UPDATE udon_workspace SET snapshot=$2::jsonb,revision=$3 WHERE account_id=(SELECT id FROM udon_account WHERE username=$1)',
          [alice,JSON.stringify(removed),stored.revision+1]);
        await reloadGate(`${visibleHome}||${inStory}||!!(${archOpen})`);
        if (!await evaluate(visibleHome)) {await click('#home-button');await wait(visibleHome);}
      }
      // Reload: the page reloads and shows the PG winner without writing anything.
      {
        const {winner} = await unrefreshedConflict('reload');
        await conflictButton(0);
        await wait(`!window.previousAuthDocument&&${archOpen}===${string(winner.title)}`);
        const before = {puts:workspacePuts,state:await storedState(alice)};
        await sleep(2000);
        assert.equal(workspacePuts,before.puts,'reloading from the server does not PUT');
        assert.deepEqual(await storedState(alice),before.state);
        assert.equal(before.state.snapshot.customers.find(item=>item.architectureDiagrams?.length).architectureDiagrams[0].title,winner.title);
        assert.deepEqual(await aliceDrafts(),[],'reloading from the server clears the draft');
        assert.equal(await evaluate(`!!document.querySelector('${arch} .arch-notice')`),false,'no conflict or draft notice after reload');
        assert.equal(await evaluate(status('conflict')),false,'hosted is no longer in conflict');
        await click('#home-button');await wait(visibleHome);
      }
    }
    // An unresolved ARCH conflict draft is not dirty editor state, but sign-out must still ask before discarding it.
    assert(archDiagram.rev>0);
    await seedDraft(`hosted:${aliceId}:${archCustomer}`,{...archDiagram,title:'Conflicted topology'},archDiagram.rev-1);
    await click(customerButton);await wait(inStory);
    await click('#architecture-tab');await wait(`!!document.querySelector('${arch} .arch-notice-conflict')`);
    const conflictBase = () => evaluate(`import('/src/architecture-cache.js').then(m=>m.loadDraft(${string(`hosted:${aliceId}:${archCustomer}`)},${string(archDiagram.id)})).then(draft=>draft?.baseRev??'none')`);
    const dialogsBefore = confirmDialogs;
    await click('#account-logout');
    await poll(async()=>confirmDialogs===dialogsBefore+1,'sign-out with a conflict draft asks for confirmation');
    await sleep(500);
    assert.equal(await evaluate(`document.querySelector('#account-logout')?.disabled===false&&!document.querySelector('${arch}').hidden`),true,'dismissing the confirmation keeps the session open');
    assert.equal(await evaluate(`!!document.querySelector('${arch} .arch-notice-conflict')`),true,'dismissing keeps the conflict notice');
    assert.equal(await conflictBase(),archDiagram.rev-1,'dismissing keeps the conflict draft and its base revision');
    await seedDraft(`hosted:${aliceId}:${archCustomer}`,{...archDiagram,title:'Locked topology'},archDiagram.rev);
    await pool.query("UPDATE udon_session SET expires_at=now() WHERE account_id=(SELECT id FROM udon_account WHERE username=$1)",[alice]);
    await evaluate(`window.dispatchEvent(new Event('focus'))`);
    await wait(`${formReady}&&document.querySelector('#app').inert&&!document.querySelector('#account-reload').hidden`);
    await click('#account-reload');await wait(formReady);
    assert((await draftKeys()).includes(aliceDraft),'a lock keeps the draft for the same account');
    await auth(bob,bobPassword);await ready();
    const {rows:[{id:bobAccount}]} = await pool.query('SELECT id FROM udon_account WHERE username=$1',[bob]);
    assert.equal(await evaluate(`import('/src/architecture-cache.js').then(m=>m.loadDraft(${string(`hosted:${bobAccount}:${archCustomer}`)},${string(archDiagram.id)})).then(draft=>draft===undefined)`),true,
      'another account never reads the previous account ARCH draft');
    assert.deepEqual((await draftKeys()).filter(key=>!key.startsWith(`hosted:${aliceId}:`)),[],'no draft is stored under the next account');
    assert.equal(await evaluate(`document.querySelectorAll('#customer-nav [data-customer]').length`),0);
    await customer();
    assert.equal(await evaluate(`document.querySelector('#nodes').textContent.includes('Private Story')`),false);
    assert.equal(await evaluate(`localStorage.getItem(${string(STORAGE_KEY)})`),string(localOnly));
    await importBackup(localOnly);
    await wait(`document.querySelector('#rename-customer').textContent==='Local-only fixture'`);
    const [imported] = (await storedWorkspace(bob)).customers;
    assert.deepEqual(imported.wikiPages,[{id:'legacy-note',parentId:null,title:'Pre-Wiki note',markdown:'',createdAt:'2000-01-02T00:00:00.000Z',
      updatedAt:'2000-01-02T00:00:00.000Z',tag:'meeting',date:'2000-01-02'}],'legacy backup events import as tagged WIKI pages');
    assert.equal('events' in imported,false);
    assert.deepEqual(imported.architectureDiagrams,[]);
    await click('#home-button');await wait(visibleHome);
    assert.deepEqual(await summary(),{...emptyCounts,customers:1,tracks:1,cards:7,pages:1,todo:1,doing:2,done:1,other:3},
      'renamed columns count by stable ID; collapsed lanes and custom columns still contribute');
    assert.deepEqual(await segments(),['todo','doing','done','other']);
    await click(`#customer-nav [data-customer="${imported.id}"]`);await wait(inStory);
    await click('#undo');await wait(`document.querySelector('#confirm-dialog').open`);await click('#confirm-yes');
    await wait(`document.querySelector('#rename-customer').textContent==='Browser Shared Name'`);await saved();

    const activeBackup=await storedWorkspace(bob);
    await importBackup({...activeBackup,view:'home',activeCustomerId:null,customers:activeBackup.customers.map(customer=>({...customer,archived:true}))});
    await wait(`${visibleHome}&&!document.querySelector('#home-undo-import').hidden`);
    await click('#home-undo-import');await wait("document.querySelector('#confirm-dialog').open");await click('#confirm-yes');
    await wait(inStory);
    assert.deepEqual(await storedWorkspace(bob),activeBackup,'import of an all-archived backup is reversible even without an open Story');

    const aliceWinner=await storedState(alice);
    const bobFirst=(await storedWorkspace(bob)).customers[0];
    await click('#home-button');await wait(visibleHome);await customer();
    const beforeDelete=await storedState(bob), bobSecond=beforeDelete.snapshot.customers[1];
    assert.equal(bobSecond.name,bobFirst.name);
    const putsBeforeExport=workspacePuts;
    assert.equal(beforeDelete.snapshot.view,'customer');
    await viewport(390,true);await click('#account-logout');await wait(formReady);
    await auth(bob,bobPassword);await wait(`${visibleHome}&&${status('ready')}`);
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#customer-nav [data-customer]'),button=>button.dataset.customer)"),[bobFirst.id,bobSecond.id]);
    assert.equal(workspacePuts,putsBeforeExport,'signing back into HOME does not PUT');
    assert.deepEqual(await storedState(bob),beforeDelete,'sign-out and sign-in preserve the stored customer view and revision');
    for (const [tab,entry] of [['customer-story-tab',bobFirst],['open-projects',bobSecond],['know-me-tab',bobFirst],
      ['wiki-tab',bobSecond],['architecture-tab',bobFirst]]) {
      await click(`#customer-nav [data-customer="${entry.id}"]`);
      await wait(`document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer===${string(entry.id)}&&${inStory}`);
      await click(`#${tab}`);await wait(`document.querySelector('#${tab}').getAttribute('aria-selected')==='true'`);
      if(tab==='open-projects'){
        const all='[data-focus-action=show-track-summary]';
        await wait(`!!document.querySelector('${all}')?.getClientRects().length`);await click(all);
        await wait(`document.querySelector('${all}')?.getAttribute('aria-current')==='true'&&!!document.querySelector('.project-focus-track-summary')`);
      }
      await click('#home-button');await wait(visibleHome);
    }
    assert.equal(workspacePuts,putsBeforeExport,'opening each module by the stable ID of a same-name customer does not PUT');
    assert.deepEqual(await storedState(bob),beforeDelete,'rail and module tab navigation do not write a revision');
    for (const [entry,width,language] of [[bobSecond,390,'zh'],[bobFirst,1280,'en']]) {
      await viewport(width,width===390);await locale(language);
      await click(`#customer-nav [data-customer="${entry.id}"]`);
      await wait(`document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer===${string(entry.id)}`);
      assert(await evaluate(`(()=>{
        const download=document.querySelector('#customer-export'),logout=document.querySelector('#account-logout');
        const a=download.getBoundingClientRect(),b=logout.getBoundingClientRect();
        return !download.hidden&&download.nextElementSibling===logout&&a.width>0&&a.right<=b.left&&b.right<=innerWidth&&Math.abs(a.top-b.top)<1;
      })()`),'the customer download fits immediately before Sign out');
      assert.deepEqual(await downloadBackup(true),{version:2,view:'customer',activeCustomerId:entry.id,customers:[entry]},
        'Hosted downloads the selected confirmed record, even when two customers have the same name');
    }
    await click('#home-button');await wait(visibleHome);
    assert.deepEqual(await downloadBackup(),beforeDelete.snapshot,'Hosted HOME still includes both customers');
    assert.equal(workspacePuts,putsBeforeExport,'downloading any backup sends zero workspace PUTs');
    assert.deepEqual(await storedState(bob),beforeDelete,'downloading leaves the Hosted snapshot and revision unchanged');
    assert.deepEqual(await storedState(alice),aliceWinner);
    await locale('zh');await click(`#customer-nav [data-customer="${bobSecond.id}"]`);await wait(inStory);
    const deleteOpen="document.querySelector('#customer-delete-dialog').open&&!document.querySelector('#confirm-dialog').open";
    const openDelete = async id => {await click(customerAction('delete',id));await wait(deleteOpen);};
    const openHeaderDelete = async () => {await menuAction('delete');await wait(deleteOpen);};
    const finishDelete=async (target,before,snapshot)=>{
      const priorPuts=workspacePuts,label=`Hosted delete ${target.id}`;
      try {
        const button=await evaluate(`(()=>{
          const el=document.querySelector('#confirm-customer-delete');
          return el.closest('dialog').open&&!el.disabled;
        })()`);
        assert(button,'the freshly typed matching name enables the delete button');
        const center=await point('#confirm-customer-delete');
        for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,...center,button:'left',clickCount:1});
        const requestId=await expectWorkspacePut(priorPuts,200,label);
        const {postData}=await send('Network.getRequestPostData',{requestId});
        const sent=JSON.parse(postData);
        assert.deepEqual(sent,{revision:before.revision,workspace:snapshot},'the exact remaining workspace is sent at the previous revision');
        await wait(`${visibleHome}&&!document.querySelector('#customer-delete-dialog').open`,'acknowledged customer deletion returns to HOME');
        assert.equal(workspacePuts,priorPuts+1,'confirmed deletion sends exactly one workspace PUT');
        assert.deepEqual(await storedState(bob),{revision:before.revision+1,snapshot},'only the chosen ID is removed in one revision');
        assert.deepEqual(await storedState(alice),aliceWinner,'Bob’s deletion leaves Alice’s snapshot and revision unchanged');
      }catch(error){
        const db=await storedState(bob);
        const ui=await evaluate(`(()=>{
          const dialog=document.querySelector('#customer-delete-dialog'),input=dialog.querySelector('#customer-delete-name');
          const error=dialog.querySelector('#customer-delete-error');
          return {home:!document.querySelector('#home-page').hidden,dialog:dialog.open,
            namePresent:!!input.value,valid:input.validity.valid,disabled:dialog.querySelector('#confirm-customer-delete').disabled,
            alert:error.hidden?null:error.textContent};
        })()`);
        console.error(`${label} did not complete`,{ui,puts:[...workspacePutStatuses].slice(priorPuts),revision:db?.revision,
          customerIds:db?.snapshot.customers.map(customer=>customer.id),exceptions});
        throw error;
      }
    };
    const noDeletes=workspacePuts;
    await openHeaderDelete();await click('#cancel-customer-delete');
    assert.equal(await evaluate("document.querySelector('#customer-delete-dialog').open"),false);
    await openHeaderDelete();await fill('#customer-delete-name','wrong customer');
    assert.equal(await evaluate("document.querySelector('#confirm-customer-delete').disabled"),true);
    await submit('#customer-delete-form');
    await reopenCustomerDeleteDuringClose(evaluate,'#customer-menu [data-menu-action="delete"]',bobSecond.name);
    assert.equal(workspacePuts,noDeletes);
    assert.deepEqual(await storedState(bob),beforeDelete);
    await finishDelete(bobSecond,beforeDelete,{...beforeDelete.snapshot,view:'home',activeCustomerId:bobFirst.id,customers:[bobFirst]});
    await click(`#customer-nav [data-customer="${bobFirst.id}"]`);await wait(inStory);
    await menuAction('archive');await wait(visibleHome);
    const beforeLastDelete=await storedState(bob);
    await click('#customer-archive');await openDelete(bobFirst.id);
    await fill('#customer-delete-name',bobFirst.name);
    await finishDelete(bobFirst,beforeLastDelete,emptyWorkspace());
    await reloadGate(`${visibleHome}&&${status('ready')}`);
    assert.deepEqual(await summary(),emptyCounts);
    assert.deepEqual(await segments(),[]);
    assert.deepEqual(exceptions,[]);

    await viewport(1280,false);await locale('en');
    const sharedId='shared-track', ownerId='shared-owner', keptId='completed-track', cardId='same-work-id';
    const lane=(id,name)=>({id,name,date:'',detail:''});
    const cardWork=(parentId,name,columnId)=>({id:cardId,parentId,name,date:'2026-01-03',endDate:'2026-01-04',detail:'Keep original details',columnId,tags:['Retain']});
    const node=(id,title,extra)=>({id,title,type:'business',status:'未开始',collapsed:false,x:0,y:0,owner:'',detail:'',...extra});
    const backup=addCustomer(addCustomer(emptyWorkspace(),'Another Track customer','track-other'),'Track lifecycle customer','track-lifecycle');
    const trackCustomer=backup.customers[1];
    trackCustomer.graph={version:2,nodes:[
      node(ownerId,'Shared primary',{isProject:true,workPackages:[lane('older-lane','Legacy lane'),cardWork('older-lane','Legacy work','todo')]}),
      node(keptId,'Completed primary',{isProject:true,status:'已完成',workPackages:[lane('complete-lane','Complete lane'),cardWork('complete-lane','Completed work','done')]})
    ],edges:[{id:'keep-edge',source:ownerId,target:keptId,type:'relates'}],tracks:[{id:sharedId,primaryNodeId:ownerId,status:'进行中',boardColumns:DEFAULT_BOARD_COLUMNS,
      workPackages:[lane('shared-lane','Shared lane'),{...cardWork('shared-lane','In Progress work','doing'),
        comments:[{id:'work-update',text:'Keep the submitted update',createdAt:'2026-01-04T00:00:00.000Z',updatedAt:'2026-01-04T00:00:00.000Z'}]}]}]};
    const wikiFolder='lifecycle-child', wikiPage='lifecycle-parent-page';
    // Legacy EVENT records with folders: the import converts them into tagged WIKI pages.
    trackCustomer.eventFolders=[{id:'lifecycle-folder',name:'Lifecycle wiki'},{id:wikiFolder,name:'Release history',parentId:'lifecycle-folder'}];
    trackCustomer.events=[{id:wikiPage,title:'Track history',type:'event',date:localEventDate(),time:'',folderId:wikiFolder,body:[]},
      {id:'track-history',title:'Linked work',type:'event',date:localEventDate(),time:'',folderId:wikiFolder,wikiParentId:wikiPage,body:[
      {type:'workCard',trackId:sharedId,cardId,label:'Shared lane > In Progress work'},{type:'text',text:' / '},
      {type:'workCard',trackId:keptId,cardId,label:'Complete lane > Completed work'},{type:'text',text:' / '},
      {type:'workCard',trackId:ownerId,cardId,label:'Legacy lane > Legacy work'}
    ]}];
    for (const customer of backup.customers) customer.viewInitialized=true;
    Object.assign(backup.customers[0],{graph:structuredClone(trackCustomer.graph),events:structuredClone(trackCustomer.events),
      eventFolders:structuredClone(trackCustomer.eventFolders)});
    const privateState=async username=>(await pool.query(
      'SELECT revision, snapshot FROM udon_workspace JOIN udon_account ON id=account_id WHERE username=$1',[username])).rows[0];
    await importBackup(backup);
    await wait(`document.querySelector('#rename-customer').textContent==='Track lifecycle customer'`);await saved();
    const otherAccount=await privateState(alice), original=(await privateState(bob)).snapshot.customers[1];
    assert.equal('events' in original||'eventFolders' in original,false);
    assert.deepEqual(original.wikiPages.map(page=>[page.id,page.tag,page.parentId]),[[wikiPage,'event',null],['track-history','event',null]]);
    assert.equal(original.wikiPages[1].markdown.match(/udon-wiki:card:/g).length,3,'every legacy work-card reference survives the conversion');
    const owner=`#nodes [data-id="${ownerId}"]`, checkbox='#node-form [name=isProject]';
    const remove=`[data-delete-track="${sharedId}"]`, history='.wiki-reading';
    const cardChips=`[...document.querySelectorAll('${history} .wiki-chip[data-kind=card]')]`;
    const chipNames={[sharedId]:'In Progress work',[keptId]:'Completed work',[ownerId]:'Legacy work'};
    const linked=id=>`${cardChips}.find(chip=>chip.firstChild?.textContent===${string(chipNames[id])}&&!chip.classList.contains('is-paused'))`;
    const exists=selector=>`!!document.querySelector(${string(selector)})`;
    const shows=expression=>`!!(${expression})`;
    const openHistory=async ready=>{
      await click('#wiki-tab');await wait(`!document.querySelector('#wiki-host').hidden&&${exists('[data-wiki-page="track-history"]')}`);
      await click('[data-wiki-page="track-history"]');await wait(`${wikiHeading('Linked work')}&&${ready}`);
    };
    const trackState=text=>`document.querySelector('#node-track-state strong')?.textContent===${string(text)}`;
    const ownerBadge=exists(`${owner} .project-badge`);
    const paused=`${trackState('Track paused · 1')}&&!(${ownerBadge})`;
    const pendingTrack=`${trackState('Saving Track…')}&&document.querySelector(${string(checkbox)}).getAttribute('aria-disabled')==='true'`;
    const titleField='#node-form [name=title]';
    await click(owner);await wait(exists(remove));
    const beforePause=await privateState(bob),beforePausePuts=workspacePuts;
    await blockWrites(async ()=>{
      await fill(titleField,'');
      await click(checkbox);await wait(`${pendingTrack}&&${status('saving')}`);
      assert(await evaluate(`${ownerBadge}&&document.querySelector(${string(remove)}).disabled`),'pending keeps the acknowledged badge and blocks deletion');
      await click(checkbox);await click('#add');
      assert(await evaluate(pendingTrack),'another mutation cannot run while the Track save is unconfirmed');
      await wait(status('notSaved'));
    });
    await wait(`${trackState('Track active · 1')}&&${ownerBadge}&&document.querySelector(${string(checkbox)}).checked`);
    assert.equal(await evaluate(`document.querySelector(${string(titleField)}).value`),'','the rejected toggle preserves the unfinished title');
    assert.deepEqual(await privateState(bob),beforePause,'a failed toggle does not advance the revision or change its snapshot');
    assert.equal(workspacePuts,beforePausePuts+1,'there is only one failed PUT');
    await fill(titleField,original.graph.nodes.find(node=>node.id===ownerId).title);
    await click(checkbox);await wait(paused);await saved();
    assert.equal(workspacePuts,beforePausePuts+2,'retrying successfully adds exactly one PUT');
    assert.equal((await privateState(bob)).revision,beforePause.revision+1);
    let graph=(await privateState(bob)).snapshot.customers[1].graph;
    assert.deepEqual(graph.tracks,original.graph.tracks,'pause persists the complete shared board with its original ID');
    assert.deepEqual(graph.nodes.find(item=>item.id===ownerId).workPackages,original.graph.nodes.find(item=>item.id===ownerId).workPackages);
    const pausedState=await privateState(bob), pausedPuts=workspacePuts;
    await evaluate(`document.querySelector(${string(checkbox)}).dispatchEvent(new Event('change',{bubbles:true}))`);
    const openTrackCustomer=async()=>{
      await click('#customer-nav [data-customer="track-lifecycle"]');await wait(inStory);
    };
    const pausedHome={...emptyCounts,customers:2,tracks:3,cards:3,pages:4,overdue:Number('2026-01-04'<localEventDate()),doing:1,done:2};
    await click('#home-button');await wait(visibleHome);
    assert.deepEqual(await summary(),pausedHome,'HOME excludes the paused board but still counts the other customer’s active copy');
    await openTrackCustomer();
    assert.equal(workspacePuts,pausedPuts,'an unchanged Track and reading the updated HOME summary do not PUT');
    await evaluate(`document.querySelector(${string(`${owner} h3`)}).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
    const inlineTitle='.inline-input[data-field="title"]';
    await fill(inlineTitle,'Unsubmitted Track owner title');
    assert.deepEqual(await downloadBackup(true),{
      version:2,view:'customer',activeCustomerId:'track-lifecycle',customers:[pausedState.snapshot.customers[1]]
    },'single-customer backup retains paused Track history and Wiki references, excluding pending inline text');
    assert.equal(await evaluate(`document.querySelector(${string(inlineTitle)}).value`),'Unsubmitted Track owner title');
    for (const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    assert.equal(workspacePuts,pausedPuts,'exporting the paused Track backup does not PUT');
    assert.deepEqual(await privateState(bob),pausedState);
    await menuAction('archive');await wait(visibleHome);
    const archivedPaused=await privateState(bob);
    assert.deepEqual(await summary(),{...pausedHome,customers:1,tracks:2,cards:2,pages:2,archived:1,done:1});
    assert.deepEqual(archivedPaused.snapshot.customers[1],{...pausedState.snapshot.customers[1],archived:true});
    assert.deepEqual(await downloadBackup(),archivedPaused.snapshot,'backup retains both the paused stable board and nested Wiki references');
    await click('#customer-archive');await click(customerAction('restore','track-lifecycle'));
    await wait(exists('#customer-nav [data-customer="track-lifecycle"]'));await saved();
    assert.deepEqual(await summary(),pausedHome);
    assert.deepEqual((await privateState(bob)).snapshot.customers,pausedState.snapshot.customers);
    await click('#close-customer-manager');await openTrackCustomer();
    await click('#open-projects');await wait(exists(`[data-project-id="${keptId}"]`));
    assert.equal(await evaluate(exists(`[data-project-id="${sharedId}"]`)),false);
    const beforeOverview=await privateState(bob), beforeOverviewPuts=workspacePuts;
    await click('[data-focus-action=show-track-summary]');
    const overview='.project-focus-track-summary', overviewOpen=`${overview} .project-focus-summary-open`;
    await wait(`document.querySelector('${overview} [data-summary-count=done]')?.textContent==='1'`);
    assert.deepEqual(await evaluate(`Object.fromEntries([...document.querySelectorAll('${overview} [data-summary-total]')].map(el=>[el.dataset.summaryTotal,Number(el.textContent)]))`),
      {tracks:1,cards:1,overdue:0},'the completed Track is the only board in the current customer overview after pause');
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('${overviewOpen}')].map(button=>button.dataset.projectId)`),[keptId]);
    assert.equal(await evaluate(`document.querySelector('${overview} [data-summary-count=doing]').textContent`),'0');
    await click(overviewOpen);
    await wait(`document.querySelector('.project-focus-project-tabs [data-project-id="${keptId}"]')?.getAttribute('aria-current')==='true'`);
    await click('[data-focus-action=show-track-summary]');await wait(exists(overviewOpen));
    assert.equal(workspacePuts,beforeOverviewPuts,'reading ALL, opening a board card, and returning do not PUT');
    assert.deepEqual(await privateState(bob),beforeOverview);
    await openHistory(exists(`${history} .wiki-chip.is-paused`));
    assert.equal(await evaluate(`document.querySelectorAll('${history} .wiki-chip.is-paused').length`),2,'paused shared and legacy references are not treated as deleted');
    assert.equal(await evaluate(exists(`${history} .wiki-mask`)),false);
    assert.equal(await evaluate(shows(linked(sharedId))),false);
    assert.equal(await evaluate(shows(linked(keptId))),true);

    await reloadGate(`${visibleHome}&&${status('ready')}`);
    await openTrackCustomer();
    await wait(inStory);
    await click(owner);await wait(paused);await click(checkbox);await wait(exists(`${owner} .project-badge`));await saved();
    await openHistory(shows(linked(sharedId)));await evaluate(`${linked(sharedId)}.click()`);
    await wait(`document.querySelector('[data-project-id="${sharedId}"]')?.getAttribute('aria-current')==='true'&&
      document.querySelector('[data-focus-id="${cardId}"]')?.classList.contains('project-focus-selected')`);
    await click('#customer-story-tab');await wait(exists(remove));
    await click(checkbox);await wait(paused);await saved();
    await viewport(390,true);
    assert.equal(await evaluate(`(()=>{const row=document.querySelector('.node-track-settings .node-detail-actions'),a=row.getBoundingClientRect(),b=row.querySelector('button').getBoundingClientRect();
      return row.scrollWidth<=row.clientWidth&&b.left>=row.querySelector('label').getBoundingClientRect().right&&b.right<=a.right;})()`),true);
    async function confirmTrack(step) {
      await wait(`document.querySelector('#confirm-dialog').open&&document.querySelector('#confirm-title').dataset.i18n==='track.lifecycle.deleteStep${step}'`);
      assert.equal(await evaluate('document.activeElement.id'),'confirm-no','Cancel is initially focused for both confirmations');
    }
    const beginDelete=async()=>{await click(remove);await confirmTrack('One');};
    const acceptFirst=async()=>{await click('#confirm-yes');await confirmTrack('Two');};
    const beforeTrackDelete=await privateState(bob);
    for(const atSecond of [false,true]){
      await beginDelete();
      if(atSecond)await acceptFirst();
      await click('#confirm-no');
      assert.deepEqual(await privateState(bob),beforeTrackDelete,'cancel at either step must not write a revision');
    }
    await blockWrites(async ()=>{
      await beginDelete();await acceptFirst();await click('#confirm-yes');
      await wait(status('saving'));await wait(status('notSaved'));
      assert.equal(await evaluate(paused),true);
      assert.equal(await evaluate(exists(remove)),true);
    });
    assert.deepEqual(await privateState(bob),beforeTrackDelete,'a failed delete leaves the last acknowledged snapshot untouched');
    await beginDelete();await acceptFirst();await click('#confirm-yes');await wait(`!(${exists(remove)})`);await saved();
    const removed=await privateState(bob), affected=removed.snapshot.customers[1];
    graph=affected.graph;
    assert.equal(removed.revision,beforeTrackDelete.revision+1);
    assert.deepEqual(graph.tracks,[]);
    assert.deepEqual(graph.edges,original.graph.edges);
    assert.deepEqual(graph.nodes, beforeTrackDelete.snapshot.customers[1].graph.nodes.map(item=>{
      if(item.id!==ownerId)return item;
      const {trackPaused,...story}=item;return story;
    }));
    assert.deepEqual(affected.wikiPages,original.wikiPages,'reference display is derived without rewriting WIKI data');
    assert.deepEqual(removed.snapshot.customers[0],beforeTrackDelete.snapshot.customers[0]);
    assert.deepEqual(await privateState(alice),otherAccount);
    assert.equal(await evaluate('document.querySelector("#undo").disabled'),true,'Undo cannot restore permanently deleted work');
    await openHistory(exists(`${history} .wiki-mask`));
    assert.equal(await evaluate(`document.querySelectorAll('${history} .wiki-mask').length`),1,'only the deleted board reference becomes unavailable');
    assert.equal(await evaluate(shows(linked(keptId))),true,'same card ID in a different Track still resolves');
    await click('#customer-nav [data-customer="track-other"]');await wait(inWiki);await openHistory(shows(linked(sharedId)));
    await click('#customer-nav [data-customer="track-lifecycle"]');await wait(inWiki);await openHistory(exists(`${history} .wiki-mask`));
    await viewport(1280,false);await click('#customer-story-tab');await wait(exists(owner));await click(owner);
    await wait(paused);await click(checkbox);await wait(exists(`${owner} .project-badge`));await saved();
    await openHistory(shows(linked(ownerId)));
    assert.equal(await evaluate(shows(linked(sharedId))),false,'resuming the older inline board cannot capture a deleted board reference');
    assert.deepEqual(exceptions,[],'no browser exceptions during the Track lifecycle');

    const anchorFixture=addCustomer(emptyWorkspace(),'Synthetic fold anchors','fold-anchors');
    anchorFixture.customers[0].graph=storyFoldGraph();
    anchorFixture.customers[0].viewport={x:0,y:0,zoom:1};anchorFixture.customers[0].viewInitialized=true;
    await importBackup(anchorFixture);await saved();
    const beforeAnchors=await storedState(bob),putsBeforeAnchors=workspacePuts;
    await verifyStoryFoldAnchor({send,evaluate,hosted:true});
    assert.deepEqual(await storedState(bob),beforeAnchors,'all Hosted fold cycles leave PostgreSQL snapshot and revision unchanged');
    assert.equal(workspacePuts,putsBeforeAnchors,'all Hosted fold cycles issue zero PUTs');

    anchorFixture.customers[0].graph=storyCompactGraph();
    await importBackup(anchorFixture);await saved();
    await verifyStoryCompactBranches({send,evaluate,hosted:true,readSaved:async()=>{
      const {snapshot,revision}=await storedState(bob);
      return {graph:snapshot.customers[0].graph,revision,writes:workspacePuts};
    }});

    const browseFixture=addCustomer(addCustomer(emptyWorkspace(),'Story B','story-b'),'Story A','story-a');
    for (const customer of browseFixture.customers) customer.graph={version:1,
      nodes:[node('root','Story Root',{collapsed:true}),node('child','Story Child'),node('peer','Story Peer')],
      edges:[{id:'family',source:'root',target:'child',type:'contains'},{id:'cross',source:'root',target:'peer',type:'supports'}]};
    const childCard='#nodes [data-id="child"]', fold='[data-collapse="root"]';
    const opened=expanded=>`document.querySelector('${fold}')?.getAttribute('aria-expanded')==='${expanded}'&&
      ${expanded?'':'!'}document.querySelector('${childCard}')`;
    const pointer = (type,p,held) => send('Input.dispatchMouseEvent',{type,...p,
      button:type==='mouseMoved'?'none':'left',buttons:held?1:0,clickCount:type==='mouseMoved'?0:1});
    const pointerClick=async selector=>{
      const p=await point(selector);await pointer('mouseMoved',p,false);
      await pointer('mousePressed',p,true);await pointer('mouseReleased',p,false);
    };
    await importBackup(browseFixture);await wait(opened(false));await saved();
    const beforeBrowse=await storedState(bob), beforeBrowsePuts=workspacePuts;
    await pointerClick(fold);await wait(opened(true));
    await click('#zoom-in');const aCamera=await camera();
    await click('#customer-nav [data-customer="story-b"]');await wait(opened(false));
    const bInitial=await camera();await click('#fit');assert.equal(await camera(),bInitial,'another customer starts with its own Fit');
    await click('#zoom-out');assert.notEqual(await camera(),aCamera);
    await click('#customer-nav [data-customer="story-a"]');await wait(opened(true));
    assert.equal(await camera(),aCamera);
    assert.deepEqual(await storedState(bob),beforeBrowse,'fold state is per customer and is not included in the snapshot');
    assert.equal(workspacePuts,beforeBrowsePuts);

    await pointerClick('#nodes [data-id="root"] h3');
    const editor='#node-form [name=title]';
    await wait(exists(editor));
    await blockWrites(async ()=>{
      await fill(editor,'Updated Story Root');
      await wait(status('saving'));
      await pointerClick(fold);await wait(opened(false));
      const start=await evaluate(`(()=>{const r=document.querySelector('#viewport').getBoundingClientRect();
        return {x:r.left+16,y:r.top+75};})()`);
      const end={x:start.x+65,y:start.y+22},oldCamera=await camera();
      await pointer('mouseMoved',start,false);await pointer('mousePressed',start,true);
      await pointer('mouseMoved',end,true);await pointer('mouseReleased',end,false);
      assert.notEqual(await camera(),oldCamera,'a new real pan starts while PostgreSQL is busy');
      await pointerClick('#add');
      assert.equal(await evaluate(exists('#node-form .save-node')),false,'content mutations remain blocked during a save');
      assert.equal(await evaluate(status('saving')),true);
      assert.equal(await evaluate("getComputedStyle(document.querySelector('#save-state')).color"),'rgb(180, 83, 9)');
      assert.equal(workspacePuts,beforeBrowsePuts+1,'only the title edit starts a PUT');
    });
    await saved();
    const afterBrowse=await storedState(bob);
    const originalStory=beforeBrowse.snapshot.customers.find(customer=>customer.id==='story-a');
    const editedStory=afterBrowse.snapshot.customers.find(customer=>customer.id==='story-a');
    assert.equal(afterBrowse.revision,beforeBrowse.revision+1);
    assert.deepEqual(editedStory.graph.nodes,originalStory.graph.nodes.map(item=>item.id==='root'?{...item,title:'Updated Story Root'}:item));
    await pointerClick(fold);await wait(opened(true));
    await reloadGate(`${visibleHome}&&${status('ready')}`);
    await click('#customer-nav [data-customer="story-a"]');await wait(opened(false));
    assert.deepEqual(await storedState(bob),afterBrowse,'reload restores the legacy fold without sending another PUT');
    await click('#rename-customer');await wait("document.activeElement?.id==='rename-customer-input'");
    await fill('#rename-customer-input','Fictional Harbor');await keyPress('Enter');
    await wait("!document.querySelector('#rename-customer-input')");await saved();
    await menuAction('shortcut');await wait("document.querySelector('#customer-shortcut-dialog').open");
    await fill('#customer-shortcut','PH');await submit('#customer-shortcut-form');
    await wait("!document.querySelector('#customer-shortcut-dialog').open");await saved();
    const identitySaved=await storedState(bob);
    assert.equal(identitySaved.revision,afterBrowse.revision+2);
    assert.deepEqual(identitySaved.snapshot.customers.map(customer=>[customer.name,customer.shortcut??null]),[['Story B',null],['Fictional Harbor','PH']]);
    assert.equal(await evaluate("document.querySelector('#rename-customer').textContent"),'Fictional Harbor');
    assert.equal(await evaluate("document.querySelector('#customer-nav [data-customer=story-a]').textContent"),'PH');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#save-state')).color"),'rgb(29, 78, 216)');
    await evaluate(`(async()=>{
      const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
      const context=canvas.getContext('2d');context.fillStyle='#2563eb';context.fillRect(8,8,48,48);
      const blob=await new Promise(done=>canvas.toBlob(done,'image/png')),transfer=new DataTransfer(),input=document.querySelector('#customer-logo-file');
      transfer.items.add(new File([blob],'logo.png',{type:'image/png'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait("!document.querySelector('#customer-logo').hasAttribute('aria-busy')&&!!document.querySelector('#customer-logo img').getAttribute('src')");await saved();
    const withLogo=await storedState(bob);
    assert.match(withLogo.snapshot.customers.find(item=>item.id==='story-a').logo,/^data:image\/png;base64,/,'the picked Hosted logo is saved without a dialog');
    const beforeLogoRemoval=workspacePuts;
    await menuAction('remove-logo');
    const logoRequest=await expectWorkspacePut(beforeLogoRemoval,200,'Hosted logo removal');
    const {postData:logoBody}=await send('Network.getRequestPostData',{requestId:logoRequest});
    const sentStory=JSON.parse(logoBody).workspace.customers.find(item=>item.id==='story-a');
    assert.equal(Object.hasOwn(sentStory,'logo'),false,'the Hosted PUT omits the logo property instead of sending null or an empty string');
    await saved();
    const withoutLogo=await storedState(bob);
    assert.equal(Object.hasOwn(withoutLogo.snapshot.customers.find(item=>item.id==='story-a'),'logo'),false);
    assert.equal(withoutLogo.revision,withLogo.revision+1);

    // A real Hosted 503 on a blurred rename keeps the draft, and that draft blocks archive and delete without any PUT.
    await click('#rename-customer');await wait("document.activeElement?.id==='rename-customer-input'");
    await fill('#rename-customer-input','Rejected Harbor');
    const beforeRejectedRename=workspacePuts;
    const {rows:[{revision:rejectRevision}]}=await pool.query('SELECT revision FROM udon_workspace JOIN udon_account ON id=account_id WHERE username=$1',[bob]);
    await pool.query(`ALTER TABLE udon_workspace ADD CONSTRAINT fixture_rename_failure CHECK (revision <= ${rejectRevision}) NOT VALID`);
    try {
      await evaluate("document.querySelector('#rename-customer-input').blur()");
      await expectWorkspacePut(beforeRejectedRename,503,'Hosted rejected rename');
      await wait("document.querySelector('#rename-customer-input')?.getAttribute('aria-invalid')==='true'");
      for(const action of ['delete','archive']){
        await hideToast();await menuAction(action);await wait(toastShown);
        assert(['Save or cancel this workspace’s edits before archiving or deleting it.','请先保存或取消当前工作区的编辑，再归档或删除。'].includes(await evaluate("document.querySelector('#toast').textContent")),`a failed Hosted rename blocks ${action}`);
        assert.equal(await evaluate("document.querySelectorAll('dialog[open]').length"),0,`blocked ${action} opens no dialog`);
        assert.equal(await evaluate("document.querySelector('#rename-customer-input')?.value"),'Rejected Harbor',`the rejected name survives a blocked ${action}`);
      }
      await new Promise(done=>setTimeout(done,300));
      assert.equal(workspacePuts,beforeRejectedRename+1,'blocked archive and delete send no PUT');
      assert.deepEqual(await storedState(bob),withoutLogo,'blocked archive and delete leave PostgreSQL unchanged');
    } finally {await pool.query('ALTER TABLE udon_workspace DROP CONSTRAINT fixture_rename_failure');}
    await evaluate("document.querySelector('#rename-customer-input').focus()");await keyPress('Escape');
    await wait("!document.querySelector('#rename-customer-input')&&document.querySelector('#rename-customer').textContent==='Fictional Harbor'");
    await menuAction('delete');await wait("document.querySelector('#customer-delete-dialog').open");
    await evaluate("document.querySelector('#customer-delete-dialog').close()");
    assert.deepEqual(await storedState(bob),withoutLogo,'Esc discards the rejected rename and delete opens again');

    await pointerClick('#nodes [data-id="root"] h3');await click('#node-form [name=isProject]');await saved();
    await wait(trackState('Track active · 0'));
    assert(await evaluate(exists('[data-delete-track]')));
    await click('#node-form [name=isProject]');await saved();
    assert(await evaluate("document.querySelector('#node-track-state strong').hidden"));
    assert.equal(await evaluate(exists('[data-delete-track]')),false,'an empty paused Track does not offer a delete action');

    const bobId=(await pool.query('SELECT id FROM udon_account WHERE username=$1',[bob])).rows[0].id;
    const row=`[data-user-id="${bobId}"]`,action=name=>`${row} [data-user-action="${name}"]`;
    const managementClick=async selector=>{
      await evaluate(`document.querySelector(${string(selector)}).scrollIntoView({block:'nearest',inline:'nearest'})`);
      await pointerClick(selector);
    };
    const openUsers=async()=>{
      await managementClick('#account-admin');await wait(exists(row));
    };
    const signOut=async()=>{await click('#account-logout');await wait(formReady);};
    const beforeDisable=await storedState(bob);
    await disableActiveMember(bobId);
    await evaluate("window.dispatchEvent(new Event('focus'))");
    await wait(`${formReady}&&${notice('disabled')}&&document.querySelector('#app').inert`);
    assert.equal(await evaluate("document.querySelector('#app').getClientRects().length"),0,'a disabled member with an open tab loses access to the workspace');
    assert.deepEqual(await storedState(bob),beforeDisable,'disabling never changes the workspace');
    await auth(bob,bobPassword);await wait(`${formReady}&&${notice('disabled')}`);
    await evaluate('window.previousAuthDocument=true');
    await click('#account-reload');await wait(`!window.previousAuthDocument&&${formReady}&&${notice('disabled')}`);
    await viewport(390,true);
    await auth('maintainer',adminPassword);await ready();await openUsers();
    assert.deepEqual(await evaluate("['#account-admin','#approval-title'].map(sel=>document.querySelector(sel).firstChild.textContent)"),['User','User']);
    assert(await evaluate("(()=>{const notice=document.querySelector('#home-page .home-notice');return notice?.nextElementSibling?.matches('.home-overview')&&/CONFIDENTIAL/.test(notice.textContent)&&/Share/.test(notice.textContent)&&/Accept invitation/.test(notice.textContent)&&notice.scrollWidth<=notice.clientWidth;})()"),'hosted HOME shows the confidentiality notice above the overview');
    assert.deepEqual(await evaluate(`['customers','tracks','notes','wikis','archs'].map(name=>document.querySelector(${string(row)}+' .user-cell-'+name).textContent)`),['2','1','0','0','0'],'paused tracks are counted');
    assert.match(await evaluate(`document.querySelector(${string(row)}+' .user-cell-counts').textContent`),/^2 · 1 · 0 · 0 · 0 · \d+$/);
    assert.match(await evaluate(`document.querySelector(${string(row)}+' .user-cell-shared-in').title`),/accepted and currently visible: \d+ \(pending invitations not included\)/);
    assert.match(await evaluate(`document.querySelector(${string(row)}+' .user-cell-counts').getAttribute('aria-label')`),/Received \d+$/);
    assert(await evaluate(`(()=>{const cell=document.querySelector(${string(row)}+' .user-cell-shared-in'),shared=getComputedStyle(cell);
      const peer=[...document.querySelectorAll('#approval-dialog .user-cell-count:not(.user-cell-shared-in)')].find(other=>other.classList.contains('zero')===cell.classList.contains('zero')),count=getComputedStyle(peer);
      return cell.classList.contains('user-cell-count')&&!/↘/.test(cell.textContent)&&['color','borderLeftStyle','backgroundColor','fontSize','fontWeight','textAlign'].every(name=>shared[name]===count[name]);})()`),'the received column uses the ordinary count style');
    assert.doesNotMatch(await evaluate(`document.querySelector(${string(row)}).textContent`),/Fictional Harbor/);
    assert.equal(await evaluate(`document.querySelector(${string(action('delete'))}).getAttribute('aria-disabled')`),'true','a nonempty account keeps a disabled deletion slot');
    assert.match(await evaluate(`document.querySelector(${string(action('delete'))}).title`),/still has data and cannot be deleted/);
    assert.match(await evaluate(`document.querySelector(${string(action('delete'))}).getAttribute('aria-label')`),/^Delete: .*still has data/);
    assert(await evaluate(`(()=>{const rows=[...document.querySelectorAll('#approval-dialog li[data-user-id]')];
      const slots=rows.map(li=>[...li.querySelectorAll('.user-cell-actions button')].map(b=>b.dataset.slot).join());
      const edges=name=>new Set(rows.map(li=>Math.round(li.querySelector('[data-slot='+name+']').getBoundingClientRect().left)));
      return rows.length>1&&slots.every(s=>s==='access,role,remove')&&['access','role','remove'].every(name=>edges(name).size===1);})()`),'every row renders the same aligned action slots');
    const beforeDisabledClick=managementPosts;
    await managementClick(action('delete'));
    assert.equal(managementPosts,beforeDisabledClick,'a disabled slot sends no request');
    assert(await evaluate('document.querySelector("[data-user-delete]").hidden'),'a disabled deletion slot opens no confirmation');
    assert.doesNotMatch(await evaluate(`document.querySelector('#approval-dialog').textContent`),/share|view/i,'user management never shows sharing');
    assert(await evaluate(`(()=>{const dialog=document.querySelector('#approval-dialog'),r=dialog.getBoundingClientRect();
      return r.left>=0&&r.right<=innerWidth&&dialog.scrollWidth<=dialog.clientWidth;})()`),'user management fits a 390px viewport');
    await managementClick(action('enable'));await wait(exists(action('disable')));
    await managementClick(action('disable'));await wait(exists(action('enable')));
    await click('[data-user-close]');await signOut();
    await auth(bob,bobPassword);await wait(`${formReady}&&${notice('disabled')}`);
    await auth('maintainer',adminPassword);await ready();await openUsers();
    await managementClick(action('enable'));await wait(exists(action('disable')));
    await viewport(1280,false);
    const emptyAccount=async()=>(await pool.query('SELECT id FROM udon_account WHERE username=$1',[empty])).rows[0];
    const emptyId=(await emptyAccount()).id,emptyRow=`[data-user-id="${emptyId}"]`;
    const startDelete=async()=>{
      await managementClick(`${emptyRow} [data-user-action=delete]`);
      await wait('!document.querySelector("[data-user-delete]").hidden&&!document.querySelector("[data-user-delete-first]").hidden');
    };
    const beforeConfirm=managementPosts;
    await startDelete();await managementClick('[data-user-delete-cancel]');
    assert.equal((await emptyAccount()).id,emptyId);
    await startDelete();await managementClick('[data-user-continue]');await managementClick('[data-user-delete-cancel]');
    assert.equal((await emptyAccount()).id,emptyId);
    await startDelete();
    assert.equal(await evaluate('document.querySelector("[data-user-delete-final]").hidden'),true,'the first confirmation never exposes the final submit');
    await managementClick('[data-user-continue]');
    const confirmInput='[data-user-delete-final] [name=username]',confirmDelete='[data-user-delete-final] [type=submit]';
    await fill(confirmInput,'other-user');
    assert.equal(await evaluate(`document.querySelector(${string(confirmDelete)}).disabled`),true);
    assert.equal(managementPosts,beforeConfirm,'cancellations and an incorrect username issue no deletion request');
    assert.equal((await emptyAccount()).id,emptyId);
    await fill(confirmInput,empty);await managementClick(confirmDelete);await wait(`!${exists(emptyRow)}`);
    assert.equal(managementPosts,beforeConfirm+1);
    assert.equal(await emptyAccount(),undefined,'only the twice-confirmed empty fixture account is deleted');
    await managementClick(action('remark'));await wait(`document.activeElement?.matches(${string(row+' input.user-remark-input')})`);
    const beforeRemark=managementPosts;
    assert.equal((await pool.query('SELECT remark FROM udon_account WHERE id=$1',[bobId])).rows[0].remark,null);
    await evaluate(`document.querySelector(${string(row+' input.user-remark-input')}).blur()`);
    await wait("!document.querySelector('input.user-remark-input')");
    assert.equal(managementPosts,beforeRemark,'blurring an empty editor over a null remark sends nothing');
    await managementClick(action('remark'));await wait(`document.activeElement?.matches(${string(row+' input.user-remark-input')})`);
    await fill(`${row} input.user-remark-input`,'  Harbor desk  ');await keyPress('Enter');
    await wait(`document.querySelector(${string(row+' .user-remark-text')})?.textContent==='Harbor desk'`);
    assert.equal((await pool.query('SELECT remark FROM udon_account WHERE id=$1',[bobId])).rows[0].remark,'Harbor desk');
    assert.equal(managementPosts,beforeRemark+1,'Enter and the blur that follows it submit once');
    await managementClick(action('remark'));await fill(`${row} input.user-remark-input`,'Harbor front');
    await evaluate(`document.querySelector(${string(row+' input.user-remark-input')}).blur()`);
    await wait(`!document.querySelector('input.user-remark-input')&&document.querySelector(${string(row+' .user-remark-text')})?.textContent==='Harbor front'`);
    assert.equal((await pool.query('SELECT remark FROM udon_account WHERE id=$1',[bobId])).rows[0].remark,'Harbor front','leaving the field saves');
    assert.equal(managementPosts,beforeRemark+2);
    await managementClick(action('remark'));await evaluate(`document.querySelector(${string(row+' input.user-remark-input')}).blur()`);
    await wait("!document.querySelector('input.user-remark-input')");
    assert.equal(managementPosts,beforeRemark+2,'an unchanged blur sends nothing');
    await managementClick(action('remark'));await fill(`${row} input.user-remark-input`,'discarded');await keyPress('Escape');
    await wait(`!document.querySelector('input.user-remark-input')&&document.querySelector(${string(row+' .user-remark-text')})?.textContent==='Harbor front'`);
    assert.equal(managementPosts,beforeRemark+2,'Esc cancels without saving');
    await fill('[data-user-search]','HARBOR');
    await wait(`[...document.querySelectorAll('#approval-dialog li[data-user-id]')].map(li=>li.dataset.userId).join()===${string(String(bobId))}`);
    await fill('[data-user-search]','');await managementClick('[data-user-filter=admin]');
    await wait(`document.querySelectorAll('#approval-dialog li[data-user-id]').length>0&&[...document.querySelectorAll('#approval-dialog li[data-user-id]')].every(li=>['admin','owner'].includes(li.dataset.userRole))`);
    assert.equal(await evaluate("document.querySelector('[data-user-filter=admin]').getAttribute('aria-pressed')"),'true');
    await managementClick('[data-user-filter=all]');await wait(exists(row));
    await managementClick(action('promote'));
    assert.equal((await pool.query('SELECT role FROM udon_account WHERE id=$1',[bobId])).rows[0].role,'member','the first click only arms promotion');
    await managementClick(action('promote'));await wait(exists(action('revoke')));
    assert.equal((await pool.query('SELECT role FROM udon_account WHERE id=$1',[bobId])).rows[0].role,'admin');
    await click('[data-user-close]');await signOut();
    await auth(bob,bobPassword);await ready();await openUsers();
    assert(await evaluate(`[...document.querySelectorAll('#approval-dialog [data-slot=role]')].every(b=>b.getAttribute('aria-disabled')==='true'&&/Only the Owner can grant or revoke admin rights/.test(b.title))`),
      'a non-Owner admin sees every role slot greyed with the reason');
    const beforeAdminRoleClick=managementPosts;
    await managementClick(action('revoke'));
    assert.equal(managementPosts,beforeAdminRoleClick,'a non-Owner admin cannot revoke through the disabled slot');
    assert.equal(await evaluate(`'confirming' in document.querySelector(${string(action('revoke'))}).dataset`),false);
    await click('[data-user-close]');await signOut();
    await auth('maintainer',adminPassword);await ready();await openUsers();
    await managementClick(action('revoke'));await managementClick(action('revoke'));await wait(exists(action('promote')));
    assert.equal((await pool.query('SELECT role FROM udon_account WHERE id=$1',[bobId])).rows[0].role,'member');
    assert.deepEqual(await storedState(bob),beforeDisable,'nonempty workspaces retain their data and revision');
    assert((await storedState(alice)).snapshot);
    assert.deepEqual(exceptions,[],'no browser exceptions during Story browsing or the in-flight write');
  } finally {
    socket?.close();if (child.exitCode === null && child.signalCode === null && child.pid) child.kill();
    await exited;await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
}
