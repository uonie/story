import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { staticHandler } from '../scripts/static.js';
import { addCustomer, emptyWorkspace, serializeCustomerBackup } from '../src/customers.js';
import { validateData } from '../src/model.js';
import { customerImportFixtures } from './customer-import-fixtures.js';
import { railLogoProblems } from './rail-logo.js';

const q=JSON.stringify;
const nav=id=>`#customer-nav [data-customer="${id}"]`;
const names=['Fixture Spruce Lab','青屿科技',...Array.from({length:10},(_,i)=>`Fixture Rail ${i+3}`)];
const shortcuts=['AZ','青屿',...names.slice(2).map(()=>'Fi')];

export async function verifyStoryPrivacyBrowser({
  send,evaluate,wait,click,pointerClick,key,rect,downloadCustomerBackup,selectDownloadedBackup,profile
}) {
  const fixture=names.reduce((base,name,i)=>addCustomer(base,name,`rail-${i}`),emptyWorkspace());
  fixture.view='home';fixture.activeCustomerId='rail-0';fixture.customers[0].shortcut='AZ';
  let workspace=fixture, revision=0, puts=0, attempted, rejectWrite=false, signedIn=false;
  const account={id:'fixture-member',username:'fixture-member',role:'member',proof:'a'.repeat(64)};
  const staticFiles=staticHandler(resolve('dist'),{hosted:true});
  // Exercise the real built Hosted entry and client with a synthetic loopback API, not a database.
  const server=createServer(async (req,res)=>{
    if(!req.url.startsWith('/api/'))return staticFiles(req,res);
    const reply=(status,data)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(q(data));
    switch(`${req.method} ${req.url}`){
      case 'GET /api/session':return signedIn?reply(200,account):reply(401,{error:'unauthenticated'});
      case 'GET /api/bootstrap':return reply(200,{available:false});
      case 'POST /api/login':signedIn=true;return reply(200,account);
      case 'POST /api/logout':signedIn=false;return res.writeHead(204).end();
      case 'GET /api/workspace':return reply(200,{workspace,revision});
      case 'GET /api/shares':return reply(200,{owned:[],received:[]});
      case 'PUT /api/workspace':{
        puts++;
        const body=JSON.parse((await Array.fromAsync(req.setEncoding('utf8'))).join(''));
        if(body.revision!==revision||req.headers['x-udon-workspace-writer']!=='arch-v4')return reply(409,{error:'workspace_conflict'});
        attempted=body.workspace;
        if(rejectWrite)return reply(503,{error:'service_unavailable'});
        workspace=attempted;return reply(200,{revision:++revision});
      }
      default:return reply(404,{error:'fixture_route_not_found'});
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin=`http://127.0.0.1:${server.address().port}`;
  const viewport=(width,mobile=false)=>send('Emulation.setDeviceMetricsOverride',{width,height:640,deviceScaleFactor:1,mobile});
  const shown=selector=>wait(`!!document.querySelector(${q(selector)})?.getClientRects().length`);
  const text=selector=>evaluate(`document.querySelector(${q(selector)}).innerText.trim()`);
  const showHome=async()=>{await click('#home-button');await shown('#home-page');};
  const mouse=(type,point,extra={})=>send('Input.dispatchMouseEvent',{type,...point,...extra});
  const move=(point,dragging=false)=>mouse('mouseMoved',point,dragging?{buttons:1,button:'left'}:{});
  const order=()=>evaluate("[...document.querySelectorAll('#customer-nav [data-customer]')].map(button=>button.dataset.customer)");
  async function checkBrand() {
    assert.equal(await evaluate('document.title'),'Story');
    const oldBrand=await evaluate(`(() => {
      const labels=['title','aria-label','placeholder'];
      return [document.body.innerText,...[...document.querySelectorAll('[title],[aria-label],[placeholder]')]
        .filter(el=>el.getClientRects().length).flatMap(el=>labels.map(label=>el.getAttribute(label)).filter(Boolean))]
        .filter(value=>/\\budon\\b|\\bcustomer stor(?:y|ies)\\b|工作区故事/i.test(value));
    })()`);
    assert.deepEqual(oldBrand,[],'visible text and accessible labels use the new brand');
  }
  async function checkGateLogo() {
    await wait(`document.querySelector('.account-gate .account-logo')?.complete`);
    const logo=await evaluate(`(() => {
      const gate=document.querySelector('.account-gate'),img=gate.querySelector('.account-logo'),r=img.getBoundingClientRect();
      const overlaps=[...gate.querySelectorAll('h1,p,form:not([hidden])')].filter(el=>el.getClientRects().length).some(el=>{
        const o=el.getBoundingClientRect();return r.left<o.right&&o.left<r.right&&r.top<o.bottom&&o.top<r.bottom;});
      return {src:new URL(img.src).pathname,alt:img.getAttribute('alt'),hidden:img.getAttribute('aria-hidden'),loaded:img.naturalWidth>0,
        width:r.width,height:r.height,overlaps,fits:gate.scrollWidth<=gate.clientWidth&&document.documentElement.scrollWidth<=innerWidth};
    })()`);
    assert.deepEqual(logo,{src:'/src/brand/story.svg',alt:'',hidden:'true',loaded:true,width:32,height:32,overlaps:false,fits:true});
    const layout=await evaluate(`(() => {
      const gate=document.querySelector('.account-gate'),brand=gate.querySelector('.account-brand');
      const img=brand.querySelector('.account-logo').getBoundingClientRect(),title=brand.querySelector('h1').getBoundingClientRect();
      const b=brand.getBoundingClientRect(),content=(b.left+b.right)/2;
      let next=brand.nextElementSibling;
      while(next&&!(next.getClientRects().length&&next.getBoundingClientRect().height>0))next=next.nextElementSibling;
      return {offset:Math.abs((img.left+title.right)/2-content),spacing:title.left-img.right,
        row:Math.abs((img.top+img.bottom)/2-(title.top+title.bottom)/2)<=1,gap:next.getBoundingClientRect().top-Math.max(img.bottom,title.bottom)};
    })()`);
    assert.ok(layout.offset<=1,`gate logo and title are centered (${layout.offset}px off)`);
    assert.equal(layout.spacing,10);assert.ok(layout.row,'gate logo stays left of the title on one row');
    assert.ok(layout.gap>=24,`gate brand leaves room above the first field (${layout.gap}px)`);
  }
  async function checkRail(revealed) {
    const rows=await evaluate(`Array.from(document.querySelectorAll('#customer-nav button'),button=>{
      const [dot,shortcut]=button.children,r=dot.getBoundingClientRect(),b=button.getBoundingClientRect();
      return {id:button.dataset.customer,text:button.innerText,label:button.getAttribute('aria-label'),
        tooltip:button.matches('[title]')||!!button.querySelector('[title],[role=tooltip]'),
        centered:r.width===7&&r.height===7&&r.left+r.width/2===b.left+b.width/2&&r.top+r.height/2===b.top+b.height/2,
        dot:r.width>0,decorative:[dot,shortcut].every(el=>el.getAttribute('aria-hidden')==='true')};
    })`);
    assert.equal(rows.length,workspace.customers.length);
    workspace.customers.forEach(({id,name},i)=>assert.deepEqual(rows[i],{
      id,text:revealed?shortcuts[Number(id.slice(5))]:'',label:`Open workspace ${name}`,
      tooltip:false,centered:!revealed,dot:!revealed,decorative:true
    },`${id} should show ${revealed?'only its shortcut':'only a centered dot'}`));
  }
  const bounds=()=>evaluate(`['.rail','#customer-nav','#home-button','#add-customer','main','#page-title','.main-tabs','#viewport','#inspector',
    ...Array.from(document.querySelectorAll('#customer-nav button'),el=>'#customer-nav [data-customer="'+el.dataset.customer+'"]')]
    .map(selector=>document.querySelector(selector).getBoundingClientRect().toJSON())`);
  const download=async(selector,base,tag,suffix)=>(await downloadCustomerBackup(selector,base,tag,suffix)).snapshot;
  const locales=[
    ['zh-CN','注册',`打开工作区 ${names[0]}`,'全部数据备份','工作区备份'],
    ['en','Register',`Open workspace ${names[0]}`,'all-data-backup','workspace-backup']
  ];
  const tabs=['STORY','TRACK','NOTE','WIKI','ARCH'];
  try {
    for(const page of ['/','/index.html']){
      const response=await fetch(origin+page), html=await response.text();
      assert.equal(response.status,200);assert.match(html,/<title>Story<\/title>/);
      assert.match(html,/<meta name="udon-mode" content="hosted">/);
    }
    await viewport(1280);await send('Page.navigate',{url:origin});
    for(const [lang,register,customerLabel,workspaceBase,customerBase] of locales){
      await shown('#account-form');await checkBrand();await checkGateLogo();assert.equal(await text('#account-title'),'Story');
      assert.equal(await evaluate('document.documentElement.lang'),lang);
      await click('#account-form [value=register]');await shown('#account-registration');
      await checkBrand();assert.equal(await text('#account-title'),'Story');assert.equal(await text('#account-registration-title'),register);
      await click('#account-registration [data-sign-in]');
      await evaluate(`(() => {
        const form=document.querySelector('#account-form');
        form.elements.username.value='fixture-member';form.elements.password.value='synthetic-only!';
        form.requestSubmit();
      })()`);
      await shown('#home-page');await checkBrand();
      assert.equal(await text('#workspace-title'),'Story');assert.equal(await text('#home-confidential'),'CONFIDENTIAL');
      assert.equal(await evaluate(`document.querySelector(${q(nav('rail-0'))}).getAttribute('aria-label')`),customerLabel);
      assert.deepEqual(await download('#export',workspaceBase,`story-${lang}`),fixture);
      await pointerClick(nav('rail-0'));await shown('#viewport');await checkBrand();
      assert.equal(await text('#rename-customer'),names[0]);
      assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.main-tabs [role=tab]'),el=>el.innerText)"),tabs);
      assert.equal(await evaluate("document.querySelector('#viewport').getAttribute('aria-label')"),'Story');
      assert.deepEqual(await download('#customer-export',customerBase,`story-customer-${lang}`),JSON.parse(serializeCustomerBackup(fixture,'rail-0')));
      if(lang==='zh-CN'){
        await showHome();await click('#language-toggle');await click('#account-logout');
      }
    }

    const outside={x:120,y:20}, railPadding={x:3,y:4};
    await move(outside);await checkRail(false);
    const desktop=await bounds();assert.deepEqual([desktop[0].width,desktop[2].width,desktop.at(-1).width],[68,44,44]);
    assert.deepEqual(await evaluate(railLogoProblems),[],'Hosted desktop rail logo');
    await move({x:60,y:4});await checkRail(true);
    assert.deepEqual(await bounds(),desktop,'desktop reveal keeps every rail, header and canvas bound fixed');
    // On a phone the rail is a drawer that closes after each workspace choice; reopen it to keep exercising the rail.
    const openRail=async()=>{
      await evaluate("document.querySelector('#rail-toggle').getAttribute('aria-expanded')==='false'&&document.querySelector('#rail-toggle').click()");
      await wait("document.querySelector('#rail-toggle').getAttribute('aria-expanded')==='true'");await new Promise(done=>setTimeout(done,260));
    };
    await viewport(390);
    await wait("innerWidth===390&&document.querySelector('.customer-icon-dot').offsetWidth===7");
    await openRail();await checkRail(false);
    const narrow=await bounds();assert.deepEqual([narrow[0].width,narrow[2].width,narrow.at(-1).width],[54,38,38]);
    await move(railPadding);await checkRail(true);assert.deepEqual(await bounds(),narrow);
    await mouse('mouseWheel',await rect('#customer-nav'),{deltaY:180,deltaX:0});
    await wait("document.querySelector('#customer-nav').scrollTop>0");await checkRail(true);
    assert.deepEqual(await evaluate(railLogoProblems),[],'Hosted narrow rail logo with scrolled customers');
    const scrolled=await bounds();await move(outside);await checkRail(false);assert.deepEqual(await bounds(),scrolled);
    await evaluate("document.querySelector('#customer-nav').scrollTop=0");
    await move(await rect(nav('rail-1')));await pointerClick(nav('rail-1'));
    await wait(`document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer==='rail-1'`);
    await openRail();await move(await rect(nav('rail-1')));await checkRail(true);assert.equal(await text('#rename-customer'),names[1]);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector(${q(nav('rail-1'))}),'::before').backgroundColor`),'rgb(96, 165, 250)');
    await evaluate("window.dispatchEvent(new Event('blur'))");await checkRail(false);
    await move(railPadding);await checkRail(true);
    await evaluate("document.querySelector('#customer-nav').dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerType:'mouse'}))");
    await checkRail(false);
    await move(outside);await evaluate("document.querySelector('#home-button').focus()");await key('Tab');
    assert(await evaluate("document.activeElement.dataset.customer==='rail-0'&&document.activeElement.matches(':focus-visible')&&getComputedStyle(document.activeElement).outlineStyle==='solid'"));
    const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
    await send('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r',unmodifiedText:'\r'});
    await send('Input.dispatchKeyEvent',{type:'keyUp',...enter});
    await wait("document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer==='rail-0'");
    await checkRail(false);assert.deepEqual([puts,revision],[0,0],'hover, scrolling, resize, selection and keyboard focus do not write');

    await openRail();
    const from=await rect(nav('rail-1')), first=await rect(nav('rail-0'));
    await move(from);await mouse('mousePressed',from,{button:'left',clickCount:1});
    await move({x:from.x,y:from.y-10},true);
    const outsideDrop={x:120,y:first.y-4};
    await move(outsideDrop,true);await checkRail(false);
    await shown(`${nav('rail-0')}.customer-insert-before`);assert.equal(puts,0,'drag preview does not write');
    await mouse('mouseReleased',outsideDrop,{button:'left',clickCount:1});
    await wait("document.querySelector('#customer-nav button').dataset.customer==='rail-1'");
    assert.deepEqual((await order()).slice(0,2),['rail-1','rail-0']);await checkRail(false);
    assert.equal(await text('#rename-customer'),names[0],'reordering does not switch customers');
    await key('ArrowDown',1);
    await wait("document.querySelector('#customer-nav button').dataset.customer==='rail-0'");
    assert.deepEqual([puts,revision],[2,2]);await checkRail(false);

    await move(railPadding);await checkRail(true);
    await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});await viewport(390,true);
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[await rect(nav('rail-1'))]});
    await checkRail(false);
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await wait("document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer==='rail-1'");
    await checkRail(false);assert.deepEqual([puts,revision],[2,2],'touch never leaves shortcuts visible or writes a snapshot');
    await send('Emulation.setTouchEmulationEnabled',{enabled:false});await viewport(1280);await showHome();

    const {legacy}=customerImportFixtures(), oldFile=resolve(profile,'Udon-customer-stories-2025-01-02.json');
    await writeFile(oldFile,q(legacy));await selectDownloadedBackup(oldFile);await shown('#customer-import-selection');
    await click('[data-pick-source]');await click('[data-import-module=story]');await click('[data-import-module=track]');
    await click('#customer-import-selection [type=submit]');await shown('#customer-import-review');
    await click('#customer-import-apply');await wait("!document.querySelector('#customer-import-dialog').open");
    assert.deepEqual(workspace.customers.at(-1).graph,validateData(legacy));
    assert.deepEqual(workspace.customers.slice(0,names.length),fixture.customers);
    assert.deepEqual([puts,revision],[3,3],'a legacy-named v1 file imports with one write');

    const reorder=async()=>{
      await evaluate(`document.querySelector(${q(nav('rail-0'))}).focus()`);
      await key('ArrowDown',1);
    };
    const confirmed=workspace;rejectWrite=true;await reorder();await shown('#save-banner [data-save-action=retry]');
    assert.match(await text('#save-banner'),/Don’t refresh or switch workspaces/);
    await click('#language-toggle');
    assert.match(await text('#save-banner'),/别刷新、别切换工作区/);
    assert.deepEqual([workspace,puts,revision],[confirmed,4,3],'a failed reorder keeps the confirmed snapshot');
    rejectWrite=false;await click('#save-banner [data-save-action=retry]');await wait("document.querySelector('#save-banner').hidden");
    assert.deepEqual(workspace,attempted,'Retry resends the kept reorder');
    assert.deepEqual([puts,revision],[5,4]);

    // A failed inline title edit that is still open blocks switching customers until the user chooses; nothing is resent before that.
    const imported=await evaluate("document.querySelector('#customer-nav button:last-child').dataset.customer");
    await click(nav(imported));await shown('#nodes .node h3');
    const inline='.inline-input[data-field="title"]', dialogOpen="document.querySelector('#confirm-dialog').open";
    const stayed=`document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer===${q(imported)}&&document.querySelector(${q(inline)})?.value==='Failed inline title'`;
    await evaluate("document.querySelector('#nodes .node h3').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
    await shown(inline);await evaluate(`(()=>{const el=document.querySelector(${q(inline)});el.focus();el.value='Failed inline title';el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    rejectWrite=true;await key('Enter');await shown('#save-banner [data-save-action=retry]');
    assert(await evaluate(stayed),'a refused inline edit stays open with its text');
    assert.deepEqual([puts,revision],[6,4]);
    const switchAway=async()=>{await move(await rect(nav('rail-1')));await pointerClick(nav('rail-1'));await wait(dialogOpen);};
    rejectWrite=false;await switchAway();
    assert.deepEqual(await evaluate("['#confirm-title','#confirm-yes'].map(s=>document.querySelector(s).textContent.trim())"),['先处理保存失败，再切换工作区','重试']);
    assert.deepEqual([puts,revision],[6,4],'clicking another customer resends nothing before the user chooses');
    await click('#confirm-no');await wait(`!${dialogOpen}`);
    assert(await evaluate(stayed),'Stay keeps the customer and the open inline edit: '+await evaluate(`JSON.stringify([document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer,${q(imported)},document.querySelector(${q(inline)})?.value,document.activeElement?.outerHTML.slice(0,80)])`));
    assert.deepEqual([puts,revision],[6,4]);
    rejectWrite=true;await switchAway();await click('#confirm-yes');
    await wait(`!${dialogOpen}&&${stayed}&&document.querySelector('#save-banner').dataset.busy==='false'&&!document.querySelector('#save-banner').hidden`);
    assert.deepEqual([puts,revision],[7,4],'a Retry that still fails neither switches nor loses the edit');
    rejectWrite=false;await switchAway();await click('#confirm-yes');
    await wait("document.querySelector('#customer-nav [aria-current=page]')?.dataset.customer==='rail-1'&&document.querySelector('#save-banner').hidden");
    assert.deepEqual([puts,revision],[8,5],'Retry saves once and then switches');
    assert.equal(workspace.customers.find(customer=>customer.id===imported).graph.nodes[0].title,'Failed inline title');
    console.log('PASS: Hosted Story titles/labels, actual bilingual exports, save-failure banner/retry and legacy import; fixed 68px/54px rail, mouse/touch/keyboard, scroll/drag and zero browse PUTs.');
  } finally {
    await new Promise((accept,reject)=>server.close(error=>error?reject(error):accept()));
  }
}
