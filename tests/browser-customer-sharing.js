import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { staticHandler } from '../scripts/static.js';
import { projectSharedCustomer } from '../server/share-projection.js';
import { addCustomer, emptyWorkspace, validateWorkspace } from '../src/customers.js';
import { fixtureCustomerId, sharingWorkspace, shareText } from './share-fixtures.js';
import { railLogoProblems } from './rail-logo.js';

const q = JSON.stringify;
export async function checkSharingBrowser({send,evaluate,wait,click,fill,submit,auth,ready,formReady,settings,puts,exceptions,apiRequests,recoveryReload}) {
  const {ownerName,firstName,secondName,secret,changeSecond,holdDetail} = settings;
  const login = async username => { await auth(username,secret);await ready(); };
  const logout = async () => { await click('#account-logout');await wait(formReady); };
  const actual = selector => `document.querySelector(${q(selector)})`;
  const visible = selector => `!!${actual(selector)}?.getClientRects().length`;
  const bodyHas = (selector,text) => `${actual(selector)}?.innerText.includes(${q(text)})`;
  const sign = '.rail [data-customer]', received = '.rail [data-received]', box = '#customer-sharing';
  const action = name => `${box} [data-share-action="${name}"]`;
  const tabs = {story:'#customer-story-tab',track:'#open-projects',note:'#know-me-tab',wiki:'#wiki-tab',architecture:'#architecture-tab'};
  const probes = {story:`#nodes article.node[aria-label="Inline project"]`,track:'#project-focus-host .project-focus-project-tab',note:'#know-me-host .know-me-card',
    wiki:'#wiki-host .wiki-page-heading h2',architecture:'#architecture-host .arch-pages [role=tab]'};
  const allModules = Object.keys(tabs);
  const modules = () => evaluate(`Object.entries(${q(tabs)}).filter(([,id])=>!!document.querySelector(id)?.getClientRects().length).map(([name])=>name)`);
  const requests = () => apiRequests??[];
  // The chips repaint before their save is sent; wait for the server replies so a later holdScope cannot catch an earlier save.
  const scopeSaved = async (start,count) => {
    const writes = () => requests().slice(start).filter(item=>item.method==='POST'&&item.path==='/api/shares/owner');
    for (let tries=0;tries<200;tries++) { const list=writes();if (list.length>=count&&list.every(item=>item.done)) return;await sleep(50); }
    assert.fail(`expected ${count} finished scope saves, saw ${q(writes())}`);
  };
  const shot = async name => {
    if (settings.screenshots) await settings.screenshots(name,(await send('Page.captureScreenshot',{format:'png'})).data);
  };
  const openModule = async name => {
    await click(tabs[name]);
    await wait(`${actual(tabs[name])}.getAttribute('aria-selected')==='true'&&${visible(probes[name])}`);
    await sleep(150);
  };
  const metrics = selector => evaluate(`(() => { const e=document.querySelector(${q(selector)});if(!e)return null;
    const s=getComputedStyle(e), b=e.getBoundingClientRect();
    return {style:['fontSize','fontWeight','fontFamily','lineHeight','color','backgroundColor','display','padding','borderRadius'].map(k=>s[k]).join('|'),w:Math.round(b.width),h:Math.round(b.height),bottom:Math.round(b.bottom)}; })()`);
  const capture = async (role,list,check) => {
    const result = {};
    for (const width of [1440,390]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:width<600?844:900,deviceScaleFactor:1,mobile:width<600});
      await sleep(200);
      for (const name of list) {
        await openModule(name);
        if (await evaluate(`!!document.querySelector('#close-inspector')`)) { await click('#close-inspector');await sleep(150); }
        const panel = await evaluate(`${actual(tabs[name])}.getAttribute('aria-controls')`);
        result[`${name}-${width}`] = {bar:await metrics('.main-tabs'),tab:await metrics(tabs[name]),panel:await metrics(`#${panel}`),key:await metrics(probes[name]),
          source:await evaluate(`!!document.querySelector('#share-source')`)};
        assert.deepEqual(await evaluate(`(() => { const bar=document.querySelector('.main-tabs'),tab=${actual(tabs[name])},frame=document.getElementById(${q(panel)}).closest('.view-frame'),main=document.querySelector('main'),bad=[];
          const s=getComputedStyle(frame),b=bar.getBoundingClientRect(),t=tab.getBoundingClientRect(),f=frame.getBoundingClientRect(),m=main.getBoundingClientRect();
          for (const side of ['Top','Right','Bottom','Left']) if (s['border'+side+'Width']!=='0px') bad.push('border-'+side);
          if (s.borderRadius!=='0px') bad.push('radius '+s.borderRadius); if (s.boxShadow!=='none') bad.push('shadow');
          if (getComputedStyle(document.body).backgroundColor!=='rgb(255, 255, 255)') bad.push('page background');
          if (getComputedStyle(bar).borderBottom!=='1px solid rgb(226, 232, 240)') bad.push('separator');
          if (Math.abs(t.bottom-b.bottom)>.5) bad.push('underline off separator');
          if (Math.abs(f.top-b.bottom)>.5||Math.abs(f.left-m.left)>.5||Math.abs(f.right-m.right)>.5) bad.push('content not flush under separator');
          if (document.documentElement.scrollWidth>innerWidth) bad.push('horizontal scroll');
          return bad; })()`),[],`${role} ${name} at ${width}px: content is frameless under the tab separator`);
        await shot(`${role}-${name}-${width}`);
        if (check) await check();
      }
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await sleep(150);
    return result;
  };
  const compare = (owner,recipient,list) => {
    for (const width of [1440,390]) for (const name of list) {
      const a = owner[`${name}-${width}`], b = recipient[`${name}-${width}`], where = `${name} at ${width}px`;
      assert.equal(b.bar.style,a.bar.style,`${where}: main tabs look the same`);
      assert(!b.source&&!a.source,`${where}: no share source line sits above the tabs`);
      for (const part of ['tab','panel','key']) {
        assert(a[part]&&b[part],`${where}: ${part} renders for both`);
        assert.equal(b[part].style,a[part].style,`${where}: ${part} style matches the owner`);
        assert(Math.abs(b[part].w-a[part].w)<=2,`${where}: ${part} width ${b[part].w} vs owner ${a[part].w}`);
        if (part==='tab') assert(Math.abs(b[part].h-a[part].h)<=2,`${where}: tab height ${b[part].h} vs owner ${a[part].h}`);
        if (part==='panel') assert(Math.abs(b[part].bottom-a[part].bottom)<=2,`${where}: panel ends at ${b[part].bottom} vs owner ${a[part].bottom}`);
      }
    }
  };
  const refresh = () => evaluate(`window.dispatchEvent(new Event('focus'))`);
  const dot = selector => evaluate(`getComputedStyle(${actual(`${selector} .customer-icon-dot`)}).color`);
  const geometry = selector => evaluate(`(() => {
    const b=${actual(selector)}.getBoundingClientRect(), r=document.querySelector('.rail').getBoundingClientRect();
    return {w:b.width,h:b.height,rail:r.width,x:b.left};
  })()`);
  // Rail button look: dot/shortcut colors, button background and the selected bar, read after the 0.15s background transition.
  const look = selector => evaluate(`(() => { const b=${actual(selector)}, s=e=>getComputedStyle(e), bar=getComputedStyle(b,'::before');
    const ink=e=>({color:s(e).color,opacity:s(e).opacity});
    return {current:b.getAttribute('aria-current'),dot:ink(b.querySelector('.customer-icon-dot')),shortcut:ink(b.querySelector('.customer-icon-shortcut')),
      shortcutShown:!!b.querySelector('.customer-icon-shortcut').getClientRects().length,background:s(b).backgroundColor,rail:s(document.querySelector('.rail')).backgroundColor,
      bar:bar.content==='none'?'none':{color:bar.backgroundColor,image:bar.backgroundImage,size:bar.backgroundSize,border:bar.borderLeftStyle,place:[bar.top,bar.bottom,bar.left,bar.width,bar.height].join(' ')}}; })()`);
  const railStates = async selector => {
    const r = await evaluate(`(() => { const r=document.querySelector('.rail').getBoundingClientRect();return {x:r.left+r.width/2,y:r.bottom-4,right:r.right}; })()`);
    const move = point => send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    await move({x:r.right+300,y:120});await wait(`!document.querySelector('.rail').hasAttribute('data-customer-hover')`);await sleep(250);
    const normal = await look(selector);
    await move({x:r.x,y:r.y});await wait(`document.querySelector('.rail').hasAttribute('data-customer-hover')`);await sleep(250);
    const railHover = await look(selector);
    await move(await evaluate(`(() => { const b=${actual(selector)}.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}; })()`));await sleep(250);
    const buttonHover = await look(selector);
    await move({x:r.right+300,y:120});await wait(`!document.querySelector('.rail').hasAttribute('data-customer-hover')`);
    assert(!normal.shortcutShown&&railHover.shortcutShown&&buttonHover.shortcutShown,`${selector}: the shortcut shows only while the mouse is on the rail`);
    return {normal,railHover,buttonHover};
  };
  // With languages, shots are named {language}-{width}-{name}-normal / -hover; otherwise {name}-normal-{width} / {name}-rail-hover-{width}.
  const railShots = async (name,languages=[null]) => {
    if (!settings.screenshots) return;
    const i18n = `import('/src/i18n.js')`, from = await evaluate(`document.documentElement.lang`)==='en'?'en':'zh';
    for (const language of languages) {
      if (language) { await evaluate(`${i18n}.then(m=>m.setLocale(${q(language)}))`);await sleep(100); }
      for (const width of [1440,390]) {
        await send('Emulation.setDeviceMetricsOverride',{width,height:width<600?844:900,deviceScaleFactor:1,mobile:width<600});await sleep(150);
        const r = await evaluate(`(() => { const r=document.querySelector('.rail').getBoundingClientRect();return {x:r.left+r.width/2,y:r.bottom-4,right:r.right}; })()`);
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:r.right+200,y:120});await sleep(250);await shot(language?`${language}-${width}-${name}-normal`:`${name}-normal-${width}`);
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:r.x,y:r.y});await sleep(250);await shot(language?`${language}-${width}-${name}-hover`:`${name}-rail-hover-${width}`);
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:r.right+200,y:120});
      }
    }
    if (languages[0]) await evaluate(`${i18n}.then(m=>m.setLocale(${q(from)}))`);
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await sleep(150);
  };
  let receivedShots = false;
  const ownerStates = async () => {
    await click('#home-button');await wait(`${actual(sign)}.getAttribute('aria-current')==='false'`);
    const unselected = await railStates(sign);
    await click(sign);await wait(`${actual(sign)}.getAttribute('aria-current')==='page'`);
    return {unselected,selected:await railStates(sign)};
  };
  const rgb = value => value.match(/[\d.]+/g).map(Number);
  const luminance = ([r,g,b]) => [r,g,b].map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  // Effective ink color over the button (or rail, when the button is transparent).
  const shown = (ink,state) => {
    const under = rgb(state.background)[3]===0?rgb(state.rail):rgb(state.background), [r,g,b,a=1] = rgb(ink.color), alpha = a*Number(ink.opacity);
    return luminance([r,g,b].map((v,i)=>v*alpha+under[i]*(1-alpha)));
  };
  const contrast = (ink,state) => { const under=luminance(rgb(state.background)[3]===0?rgb(state.rail):rgb(state.background)), top=shown(ink,state);return (Math.max(top,under)+.05)/(Math.min(top,under)+.05); };
  const hue = value => {
    const [r,g,b] = rgb(value).map(v=>v/255), max = Math.max(r,g,b), min = Math.min(r,g,b), d = max-min;
    if (!d) return {h:0,s:0};
    const h = max===r?((g-b)/d+6)%6:max===g?(b-r)/d+2:(r-g)/d+4;
    return {h:h*60,s:d/(1-Math.abs(max+min-1))};
  };
  // Received ink must read as its own hue family, not a dimmer shade of the own customers' blue-grey/white.
  const distinctHue = (theirs,mine) => {
    const a = hue(theirs), b = hue(mine), gap = Math.abs(a.h-b.h);
    return a.s>.4&&(b.s<.15||Math.min(gap,360-gap)>=30);
  };
  // Received ink is amber: #f59e0b/#fbbf24 dots and #fbbf24/#fcd34d shortcuts, brighter when hovered or selected.
  const amber = {dot:['rgb(245, 158, 11)','rgb(251, 191, 36)'],shortcut:['rgb(251, 191, 36)','rgb(252, 211, 77)']};
  const muted = (theirs,mine,where) => {
    for (const state of ['normal','railHover','buttonHover']) {
      const a = theirs[state], b = mine[state], bright = Number(state==='buttonHover'||a.current==='page');
      for (const part of ['dot','shortcut']) assert.equal(a[part].color,amber[part][bright],`${where} ${state}: received ${part} is amber`);
      assert.equal(a.background,b.background,`${where} ${state}: received button background matches an own customer`);
      for (const part of ['dot','shortcut']) {
        assert(distinctHue(a[part].color,b[part].color),`${where} ${state}: received ${part} ${a[part].color} has a different hue from own ${b[part].color}`);
        assert(contrast(a[part],a)>=3,`${where} ${state}: received ${part} stays legible`);
      }
    }
  };

  const entry = '#customer-share', manager = '#customer-manager', menu = '#customer-menu';
  const archiveNotice = `document.querySelector('${menu} [data-menu-action=archive] small.share-warning')`;
  const onlySharing = `${actual(box)}.open&&!${actual(manager)}.open&&document.querySelectorAll('dialog[open]').length===1`;
  await login(ownerName);
  await wait(visible(sign));
  assert.equal(await evaluate(visible(entry)),false,'HOME has no customer sharing entry');
  await click(sign);
  await wait(visible(entry));
  assert(await evaluate(`${actual(entry)}.nextElementSibling===${actual('#customer-export')}&&${actual(entry)}.closest('.header-actions')`),
    'Share sits in the header immediately before Export');
  await click('#manage-customer');await wait(`!${actual(menu)}.hidden`);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('${menu} [role=menuitem]')].map(item=>item.dataset.menuAction)`),['shortcut','remove-logo','archive','delete'],'⋯ is a menu without a sharing entry');
  assert.equal(await evaluate(`${archiveNotice}.hidden`),true,'an unshared customer has no archive sharing notice');
  await click('#manage-customer');await wait(`${actual(menu)}.hidden`);
  const unshared = await dot(sign);
  const fixed = await geometry(sign);
  const unsharedLook = await ownerStates();
  assert.equal(unsharedLook.unselected.normal.bar,'none');
  assert.equal(unsharedLook.selected.normal.bar.color,'rgb(96, 165, 250)');
  assert.equal(await evaluate(`${actual(entry)}.dataset.i18n`),'share.button','an unshared customer shows a plain Share label');
  const all = ['story','track','note','wiki','architecture'];
  const form = `${box} form.share-invite`, noNoteWarning = `!${actual(`${box} .share-detail .share-warning`)}`;
  const chip = (id,module) => `${box} [data-share-action="${id?'module':'invite-module'}"][data-id=${q(id)}][data-module="${module}"]`;
  const pressed = id => evaluate(`[...document.querySelectorAll(${q(`${box} [data-share-action="${id?'module':'invite-module'}"][data-id=${q(id)}][aria-pressed=true]`)})].map(b=>b.dataset.module)`);
  const row = username => `[...document.querySelectorAll('${box} .share-row')].find(row=>row.querySelector('strong')?.textContent===${q(username)})`;
  const grantOf = username => evaluate(`${row(username)}?.querySelector('[data-share-action=module]')?.dataset.id`);
  const counted = count => `${actual(entry)}.dataset.i18n==='share.buttonCount'&&JSON.parse(${actual(entry)}.dataset.i18nParams).count===${count}`;
  const openCenter = async () => {
    await click(entry);
    await wait(`${visible(form)}&&${actual(`${box} .share-customer[aria-current=true]`)}?.dataset.id===${q(fixtureCustomerId)}`);
    assert(await evaluate(onlySharing),'the share center opens as its own dialog, not over another one');
  };
  await openCenter();
  assert.deepEqual(await pressed(''),all,'new invitations select every module by default');
  assert(await evaluate(noNoteWarning),'NOTE has no module-specific warning');
  const chipStyle = module => evaluate(`(() => { const s=getComputedStyle(${actual(chip('',module))});return [s.backgroundColor,s.borderColor,s.color]; })()`);
  assert.deepEqual(await chipStyle('note'),await chipStyle('story'),'a selected NOTE chip looks like every other selected chip');
  async function invite(username,selected) {
    for (const module of all) if ((await pressed('')).includes(module)!==selected.includes(module)) await click(chip('',module));
    assert.deepEqual(await pressed(''),all.filter(module=>selected.includes(module)));
    assert(await evaluate(noNoteWarning),'no module combination adds a NOTE-specific warning');
    await fill(`${box} input[name=username]`,username);
    await submit(form);
    await wait(`!!${row(username)}&&${actual(`${box} input[name=username]`)}.value===''`);
    assert.deepEqual(await pressed(''),all,'the next invitation starts with every module again');
  }
  await invite(firstName,['story','note','wiki','architecture']);
  await invite(secondName,['track','wiki']);
  const second = await grantOf(secondName);
  assert(await evaluate(noNoteWarning));
  const layout = async width => {
    await send('Emulation.setDeviceMetricsOverride',{width,height:width<600?844:900,deviceScaleFactor:1,mobile:width<600});
    await sleep(150);
    const rows = await evaluate(`[...document.querySelectorAll('${box} .share-row')].map(row=>{
      const name=row.querySelector('strong'), s=getComputedStyle(name), line=parseFloat(s.lineHeight)||parseFloat(s.fontSize)*1.4;
      return {display:getComputedStyle(row).display,lines:Math.round(name.getBoundingClientRect().height/line),
        width:row.getBoundingClientRect().width,detail:row.closest('.share-detail').getBoundingClientRect().width};
    })`);
    assert.equal(rows.length,2);
    for (const item of rows) {
      assert.equal(item.display,'grid',`member rows stay a grid at ${width}px`);
      assert.equal(item.lines,1,`usernames stay on one line at ${width}px`);
      assert(item.width>item.detail*0.8,`member rows use the detail width at ${width}px`);
    }
    await shot(`share-center-${width}`);
  };
  await layout(1440);await layout(390);
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await sleep(150);
  assert.deepEqual(await pressed(second),['track','wiki']);
  assert(await evaluate(`${row(secondName)}.querySelector('.share-pill [data-i18n]').dataset.i18n==='share.pending'`),'pending invitations are labelled in the member row');
  // A pending invitation can be rescoped directly, including down to nothing, without leaving the list.
  let scopeStart = requests().length;
  await click(chip(second,'track'));await click(chip(second,'wiki'));
  await scopeSaved(scopeStart,2);
  await wait(`${counted(1)}&&!!${row(secondName)}?.querySelector('.share-hint')`);
  assert.deepEqual(await pressed(second),[]);
  assert.equal(await evaluate(`${actual(entry)}.title.includes(${q(secondName)})`),false,'hover names only people who can see something');
  scopeStart = requests().length;
  await click(chip(second,'track'));await click(chip(second,'wiki'));
  await scopeSaved(scopeStart,2);
  await wait(counted(2));
  // Removal confirms inline; cancelling keeps the member.
  await click(`${box} [data-share-action=remove][data-id=${q(second)}]`);
  await wait(visible(`${box} .share-confirm [data-share-action=confirm-remove][data-id=${q(second)}]`));
  assert(await evaluate(onlySharing),'remove confirmation stays inside the share center');
  await click(`${box} [data-share-action=cancel-remove][data-id=${q(second)}]`);
  await wait(`${visible(`${box} [data-share-action=remove][data-id=${q(second)}]`)}&&!${actual(`${box} .share-confirm`)}`);
  const race = settings.holdScope?.();
  if (race) {
    // A late scope reply for the previous customer must not repaint the customer now shown, nor drop the edit.
    const other = `${box} .share-customer[data-id=${q(race.id)}]`, heading = `${actual(`${box} .share-heading h3`)}?.textContent`;
    await refresh();await wait(visible(other));
    await click(chip(second,'story'));
    await Promise.race([race.started,sleep(5000,null,{ref:false}).then(()=>assert.fail('held scope request did not start'))]);
    await click(other);
    await wait(`${heading}===${q(race.name)}&&${actual(other)}.getAttribute('aria-current')==='true'`);
    await evaluate(`(() => { const seen=window.__shareHeadings=[], pane=${actual(`${box} .share-detail`)}.parentElement;
      new MutationObserver(()=>seen.push(${heading})).observe(pane,{subtree:true,childList:true,characterData:true}); })()`);
    race.release();
    await race.saved;await sleep(500);
    assert.deepEqual(await evaluate(`[...new Set(window.__shareHeadings.filter(Boolean))]`),[race.name],'the detail never shows the previous customer, even briefly');
    assert.equal(await evaluate(heading),race.name,'the late reply for the previous customer does not replace the detail');
    assert.equal(await evaluate(`${actual(other)}.getAttribute('aria-current')`),'true');
    assert.equal(await evaluate(`!!${actual('#customer-sharing')}.inert||${actual(`${box} input[name=username]`)}.disabled`),false,'the shown customer stays editable');
    assert.equal(await evaluate(`!!${row(secondName)}`),false,'the previous customer’s members are not shown');
    assert.equal(await evaluate(visible('#customer-sharing .share-alert, #customer-sharing [role=alert]')),false,'no error is shown for the saved edit');
    await click(`${box} .share-customer[data-id=${q(fixtureCustomerId)}]`);
    await wait(`${heading}!==${q(race.name)}&&!!${row(secondName)}`);
    assert.deepEqual(await pressed(second),['story','track','wiki'],'the edit made before switching was saved');
    scopeStart = requests().length;
    await click(chip(second,'story'));
    await wait(`JSON.stringify([...document.querySelectorAll(${q(`${box} [data-share-action=module][data-id=${q(second)}][aria-pressed=true]`)})].map(b=>b.dataset.module))===${q(q(['track','wiki']))}`);
    await scopeSaved(scopeStart,1);await sleep(300);
    // A background save that fails after switching customers is reported inside the open dialog, never lost under it.
    const notices = `[...document.querySelectorAll('${box} .share-notice')]`;
    const username = `${box} input[name=username]`, typing = `document.activeElement===${actual(username)}`;
    const failAfterSwitch = async ({width,toggleChip,target,targetName,failedName,count}) => {
      await send('Emulation.setDeviceMetricsOverride',{width,height:width<600?844:900,deviceScaleFactor:1,mobile:width<600});await sleep(150);
      const failing = settings.holdScope({fail:true});
      await click(toggleChip);
      await Promise.race([failing.started,sleep(5000,null,{ref:false}).then(()=>assert.fail('held scope request did not start'))]);
      if (width<600) { await click(action('levels'));await wait(visible(target)); }
      await click(target);
      await wait(`${heading}===${q(targetName)}&&${actual(target)}.getAttribute('aria-current')==='true'&&${visible(username)}`);
      await evaluate(`${actual(username)}.focus()`);
      failing.release();await failing.saved;
      await wait(`${notices}.length===${count}`);await sleep(300);
      const state = await evaluate(`(() => { const all=${notices}, last=all.at(-1), r=last.getBoundingClientRect(), hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return {texts:all.map(n=>n.textContent),hit:last.contains(hit),inView:all.every(n=>{const b=n.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight&&b.width>0;}),
          live:last.closest('[aria-live]')?.getAttribute('aria-live')||last.getAttribute('role')}; })()`);
      assert(state.texts.at(-1).includes(failedName),`the in-dialog notice names ${failedName} at ${width}px`);
      assert(state.hit,`the failure notice is on top, not under the dialog, at ${width}px`);
      assert(state.inView,`every failure notice is inside the viewport at ${width}px`);
      assert(['assertive','polite','alert'].includes(state.live),'screen readers announce the failure');
      assert.equal(await evaluate(heading),targetName,'the failure does not change the shown customer');
      assert.equal(await evaluate(`${actual(target)}.getAttribute('aria-current')`),'true');
      assert(await evaluate(`${visible(form)}&&${typing}`),'the shown customer keeps its form and focus');
      assert.equal(await evaluate(`${actual(`${box} [data-share-error]`)}.hidden`),true,'the shown customer’s own error area is untouched');
      if (settings.screenshots) await settings.screenshots(`notice-${width}`,(await send('Page.captureScreenshot',{format:'png'})).data);
      return state.texts;
    };
    const firstCustomer = `${box} .share-customer[data-id=${q(fixtureCustomerId)}]`;
    const previousName = await evaluate(`${actual(`${box} .share-heading h3`)}.textContent`);
    await failAfterSwitch({width:390,toggleChip:chip(second,'story'),target:other,targetName:race.name,failedName:previousName,count:1});
    const texts = await failAfterSwitch({width:1440,toggleChip:chip(race.grant,'track'),target:firstCustomer,targetName:previousName,failedName:race.name,count:2});
    assert(texts[0].includes(previousName)&&texts[1].includes(race.name),'a later failure does not replace an earlier one');
    await sleep(16000);
    assert.equal(await evaluate(`${notices}.length`),2,'notices stay while the dialog is open');
    await evaluate(`${notices}[0].querySelector('[data-share-dismiss]').click()`);
    assert.deepEqual(await evaluate(`${notices}.map(n=>n.textContent.includes(${q(race.name)}))`),[true],'a notice can be dismissed');
    await wait(`!!${row(secondName)}`);
    const closing = settings.holdScope({fail:true});
    await click(chip(second,'story'));
    await Promise.race([closing.started,sleep(5000,null,{ref:false}).then(()=>assert.fail('held scope request did not start'))]);
    await click(action('close'));await wait(`!${actual(box)}.open`);
    closing.release();await closing.saved;
    await wait(`(() => { const toast=document.querySelector('#toast');return !!toast.getClientRects().length&&!toast.hidden&&toast.textContent.includes(${q(previousName)}); })()`);
    await openCenter();
    assert.equal(await evaluate(`${notices}.length`),0,'closing the dialog clears its notices');
    await wait(`JSON.stringify([...document.querySelectorAll(${q(`${box} [data-share-action=module][data-id=${q(second)}][aria-pressed=true]`)})].map(b=>b.dataset.module))===${q(q(['track','wiki']))}`);
  }
  await click(action('close'));await wait(`!${actual(box)}.open`);
  assert(await evaluate(`document.activeElement===${actual(entry)}&&!document.querySelector('dialog[open]')`),'closing returns focus to Share');
  await openCenter();
  await wait(`JSON.stringify([...document.querySelectorAll(${q(`${box} [data-share-action=module][data-id=${q(second)}][aria-pressed=true]`)})].map(b=>b.dataset.module))===${q(q(['track','wiki']))}`);
  await click(action('close'));await wait(`!${actual(box)}.open`);
  await wait(counted(2));
  const names = await evaluate(`${actual(entry)}.title`);
  assert(names.includes(firstName)&&names.includes(secondName),'hovering Share lists everyone it is shared with');
  assert.equal(await dot(sign),unshared,'pending invitations alone do not mark the owner’s rail');
  const ownerLayout = await capture('owner',allModules);
  await click(tabs.story);await wait(`${actual(tabs.story)}.getAttribute('aria-selected')==='true'`);
  const ownerRevision = await settings.ownerRevision?.();
  await logout();

  async function accept(username) {
    await login(username);
    await wait(visible('#share-invitations'));
    assert.equal(await evaluate(visible(received)),false);
    await click('#share-invitations');await click(action('review'));await click(action('accept'));
    await wait(visible(received));
    assert.deepEqual(await geometry(received),fixed);
    const theirs = await railStates(received);
    assert.equal(theirs.normal.current,'false');
    assert.equal(theirs.normal.bar,'none','an unselected received customer has no bar');
    muted(theirs,unsharedLook.unselected,'unselected');
    await railShots('rail-recipient-unselected');
    assert.deepEqual(await geometry(received),fixed);
    assert.deepEqual(await evaluate(railLogoProblems),[],'recipient rail logo');
  }
  const sharePill = async scope => {
    const pill = await evaluate(`(() => { const e=${actual('#share-readonly')}, h=document.querySelector('header').getBoundingClientRect(), b=e.getBoundingClientRect();
      const owner=e.querySelector('[data-share-part=owner]');
      return {text:e.textContent,title:e.title,label:e.getAttribute('aria-label'),shown:!!e.getClientRects().length,inside:b.right<=h.right+.5,ellipsis:owner&&getComputedStyle(owner).textOverflow}; })()`);
    return pill.shown&&pill.inside&&pill.ellipsis==='ellipsis'&&pill.text.includes(ownerName)&&scope.test(pill.text)&&pill.title===pill.text&&pill.label===pill.text;
  };
  // Below 900px the pill takes its own header row: common owner names show whole, only very long ones ellipsize (keeping 12+ characters),
  // the prefix and the module suffix stay whole, nothing scrolls sideways or overlaps. Bounds leave room for wider Linux fonts.
  const pillOwners = {brin:'brin.chen',fixture:'fixture-sharing-owner',
    zephyr:'zephyr-marigold-systems-extended-regional-operations-owner',qx:'qx-northwind-logistics-cooperative-shared-services-owner'};
  // Above 900px the pill stays beside the title only while it fits there whole; the sweep covers widths just past the breakpoint up to 1440.
  const sweep = [901,920,960,1024,1100,1280,1440], wide = Object.fromEntries(sweep.map(width=>[width,['brin','fixture','zephyr']]));
  const pillCases = {390:['owner','brin','fixture','zephyr','qx'],768:['owner','brin','zephyr'],...wide,1440:['owner','brin','fixture','zephyr']};
  // A pending invitation adds "Workspace invitations · N" to the header buttons; the pill moves to its own row rather than squeeze the buttons.
  const inviteCases = {390:['brin','fixture','zephyr','qx'],768:['brin','fixture','zephyr'],...wide};
  const inviteButton = async on => {
    await settings.pendingInvitation(on);await refresh();
    await wait(`${on?'':'!'}${visible('#share-invitations')}&&document.body.classList.contains('share-readonly')`);
    await sleep(500);
  };
  const pillLayout = async name => {
    const from = await evaluate(`document.documentElement.lang`)==='en'?'en':'zh', i18n = `import('/src/i18n.js')`;
    for (const invite of settings.pendingInvitation?[false,true]:[false]) {
      if (invite) await inviteButton(true);
      await pillPass(name,invite,invite?inviteCases:pillCases);
      if (invite) await inviteButton(false);
    }
    await evaluate(`${i18n}.then(m=>m.setLocale(${q(from)}))`);
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await sleep(150);
  };
  const pillPass = async (name,invite,cases) => {
    const i18n = `import('/src/i18n.js')`;
    let viewport = 0;
    for (const language of ['zh','en']) {
      await evaluate(`${i18n}.then(m=>m.setLocale(${q(language)}))`);
      const suffix = {zh:name==='all'?'共享 · 全部模块':'共享 · 部分模块',en:name==='all'?'· All modules':'· Some modules'}[language];
      for (const width of Object.keys(cases).map(Number)) for (const label of cases[width]) {
        if (width!==viewport) { viewport = width;await send('Emulation.setDeviceMetricsOverride',{width,height:width<600?844:900,deviceScaleFactor:1,mobile:width<600});await sleep(200); }
        const override = pillOwners[label], long = label==='zephyr'||label==='qx';
        const where = `${language} ${width}px ${name} ${label}${invite?' with invitations':''}`;
        if (invite) {
          const button = await evaluate(`(() => { const b=${actual('#share-invitations')}, r=b.getBoundingClientRect();
            return {shown:!!b.getClientRects().length&&!b.hidden&&r.width>0,text:b.textContent,left:r.left,right:r.right,scroll:b.scrollWidth,client:b.clientWidth}; })()`);
          assert(button.shown&&/1/.test(button.text),`${where}: the invitations button is visible in the header ("${button.text}")`);
          assert(button.left>=-.5&&button.right<=width+.5&&button.scroll<=button.client+.5,`${where}: the invitations button is whole and inside the viewport`);
        }
        // A share refresh can repaint the pill between the override and the measurement; re-apply until the override is what gets measured.
        let state;
        for (let attempt=0;attempt<5;attempt++) {
          if (override) await evaluate(`${actual('#share-readonly [data-share-part=owner]')}.textContent=${q(override)}`);
          await sleep(100);
          state = await evaluate(`(() => { const pill=${actual('#share-readonly')}, part=n=>pill.querySelector('[data-share-part='+n+']');
          const rect=e=>{const b=e.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height};};
          const parts=['prefix','owner','suffix'].map(part), header=document.querySelector('header');
          const others=[...header.querySelectorAll('#customer-logo,h1,#share-logo,.header-actions>*')].filter(e=>e.getClientRects().length).map(rect);
          const natural=text=>{const s=document.createElement('span');s.style.cssText='position:absolute;visibility:hidden;white-space:pre;font:'+getComputedStyle(parts[1]??pill).font;s.textContent=text;document.body.append(s);const w=s.getBoundingClientRect().width;s.remove();return w;};
          const owner=parts[1]?.textContent??'';
          return {missing:parts.some(e=>!e),text:pill.textContent,label:pill.getAttribute('aria-label'),title:pill.title,pill:rect(pill),
            parts:parts.filter(Boolean).map(e=>({text:e.textContent,rect:rect(e),scroll:e.scrollWidth,client:e.clientWidth})),
            ownerNatural:natural(owner),twelve:natural(owner.slice(0,12)),fixture:natural('fixture-sharing-owner'),
            scroll:document.scrollingElement.scrollWidth,inner:innerWidth,others,gap:parseFloat(getComputedStyle(header).columnGap)||0,
            frame:(s=>['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth'].reduce((sum,k)=>sum+parseFloat(s[k]),0))(getComputedStyle(pill)),
            group:rect(header.querySelector('.header-actions')),
            buttons:[...header.querySelectorAll('.header-actions>button')].filter(e=>e.getClientRects().length).map(e=>({id:e.id,height:e.getBoundingClientRect().height}))}; })()`);
          if (!override||state.parts[1]?.text===override) break;
          await sleep(300);
        }
        if (override) assert.equal(state.parts[1]?.text,override,`${where}: the owner override is measured`);
        assert(!state.missing,`${where}: the pill has prefix, owner and suffix spans`);
        const [prefix,owner,end] = state.parts;
        assert(end.text.trim().endsWith(suffix),`${where}: the suffix span reads ${suffix}`);
        if (language==='en') assert.equal(prefix.text.trim(),'Shared by',`${where}: the EN prefix stays whole`);
        for (const part of [prefix,end]) {
          assert(part.scroll<=part.client,`${where}: "${part.text}" is not clipped (${part.scroll}>${part.client})`);
          assert(part.rect.left>=state.pill.left-.5&&part.rect.right<=state.pill.right+.5,`${where}: "${part.text}" lies inside the pill`);
          assert(part.rect.left>=-.5&&part.rect.right<=state.inner+.5,`${where}: "${part.text}" lies inside the viewport`);
        }
        if (long) assert(owner.rect.width>=state.twelve-.5,`${where}: the long owner shows at least 12 characters (${owner.rect.width.toFixed(1)}px < ${state.twelve.toFixed(1)}px)`);
        else {
          assert(owner.scroll<=owner.client+.5,`${where}: the owner "${owner.text}" is not truncated (${owner.scroll}>${owner.client})`);
          assert(owner.rect.width>=state.ownerNatural-.5,`${where}: the owner "${owner.text}" is fully visible (${owner.rect.width.toFixed(1)}px < ${state.ownerNatural.toFixed(1)}px)`);
        }
        if (width<900) {
          for (const other of state.others) assert(other.bottom<=state.pill.top+.5,`${where}: the pill sits on its own row below the title and buttons`);
          if (long) {
            if (owner.scroll>owner.client+.5) assert(state.pill.width>=(width<600?300:600),`${where}: a truncated pill uses the full header row (${state.pill.width.toFixed(1)}px)`);
            assert(owner.rect.width>=1.4*state.fixture,`${where}: the owner slot fits fixture-sharing-owner with margin (${owner.rect.width.toFixed(1)}px < 1.4×${state.fixture.toFixed(1)}px)`);
          }
        }
        if (width>900) {
          // The buttons never wrap because of the pill: the group is one button high and no button breaks its label.
          const line = Math.min(...state.buttons.map(b=>b.height))+2;
          for (const b of state.buttons) assert(b.height<=line,`${where}: #${b.id} keeps its label on one line (${b.height.toFixed(1)}px > ${line.toFixed(1)}px)`);
          assert(state.group.height<=line,`${where}: the header buttons stay on one row (${state.group.height.toFixed(1)}px > ${line.toFixed(1)}px)`);
          // Sharing the title row needs room for the whole pill (up to its 320px cap) plus 24px, so wider Linux fonts still fit without clipping.
          const beside = state.others.some(other=>other.bottom>state.pill.top+.5);
          if (beside) {
            const natural = Math.min(320,prefix.scroll+state.ownerNatural+end.scroll+state.frame), room = state.group.left-state.gap-state.pill.left;
            assert(room>=natural+24-.5,`${where}: the pill shares the title row with ${room.toFixed(1)}px for ${natural.toFixed(1)}px + 24px margin; it needs its own row`);
          } else assert(state.pill.top>=Math.max(...state.others.map(other=>other.bottom))-.5,`${where}: the pill sits on its own row below the title and buttons`);
        }
        if (!override) assert.equal(state.text,state.title,`${where}: the title carries the full text`);
        assert.equal(state.label,state.title,`${where}: aria-label carries the full text`);
        assert(state.scroll<=state.inner,`${where}: no horizontal scroll (${state.scroll}>${state.inner})`);
        for (const other of state.others) assert(other.right<=state.pill.left+.5||other.left>=state.pill.right-.5||other.bottom<=state.pill.top+.5||other.top>=state.pill.bottom-.5,
          `${where}: the pill overlaps another header element`);
        for (const [i,a] of state.others.entries()) for (const b of state.others.slice(i+1))
          assert(a.right<=b.left+.5||a.left>=b.right-.5||a.bottom<=b.top+.5||a.top>=b.bottom-.5,`${where}: the title and header buttons do not overlap`);
        if (width===390) console.log(`pill ${where}: owner ${owner.rect.width.toFixed(1)}/${state.ownerNatural.toFixed(1)}px (~${Math.min(owner.text.length,Math.floor(owner.text.length*owner.rect.width/state.ownerNatural))} chars), pill ${state.pill.width.toFixed(1)}px`);
        if (settings.screenshots&&label!=='owner'&&label!=='qx'&&(width===390||(!invite&&width===1440&&label==='brin')||(language==='en'&&name==='some'&&(width===901&&label==='fixture'||width===1440&&label==='fixture'&&!invite))||(!invite&&width===768&&language==='en'&&name==='some'&&long))) {
          const h = await evaluate(`Math.ceil(document.querySelector('header').getBoundingClientRect().bottom)+8`);
          settings.screenshots(`${language}-${width}-${name}-${label}${invite?'-invite':''}`,(await send('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width,height:h,scale:1}})).data);
        }
        if (override) { await evaluate(`${i18n}.then(m=>m.setLocale(${q(language==='zh'?'en':'zh')}))`);await evaluate(`${i18n}.then(m=>m.setLocale(${q(language)}))`); }
      }
    }
  };
  // Unchanged share polls must leave the header alone on both sides of the flip width: no writes to the share elements, no measuring
  // and no .share-pill-row churn. A real change (an invitation appearing or being revoked) re-measures and flips the row exactly once.
  const idleFit = async () => {
    if (!settings.pendingInvitation) return;
    const i18n = `import('/src/i18n.js')`, from = await evaluate(`document.documentElement.lang`)==='en'?'en':'zh';
    const viewport = async width => { await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await sleep(250); };
    const rowAt = async width => { await viewport(width);return evaluate(`document.querySelector('header').classList.contains('share-pill-row')`); };
    const placed = `(() => { const h=document.querySelector('header'), pill=h.querySelector('#share-readonly').getBoundingClientRect(), title=h.querySelector('.page-identity').getBoundingClientRect();
      return {row:h.classList.contains('share-pill-row'),below:pill.top>=title.bottom-.5}; })()`;
    const probe = `(() => { const header=document.querySelector('header'), has=(value,name)=>(' '+(value??'')+' ').includes(' '+name+' '), p={classes:[],batches:[],writes:[]};
      p.classes$=new MutationObserver(records=>{ const values=[...records.map(r=>r.oldValue),header.getAttribute('class')];let measures=0;
        records.forEach((r,i)=>{ const a=values[i], b=values[i+1], measuring=!has(a,'share-pill-measure')&&has(b,'share-pill-measure');measures+=measuring;
          p.classes.push({measuring,row:has(a,'share-pill-row')!==has(b,'share-pill-row')}); });
        p.batches.push({measures,time:document.timeline.currentTime}); });
      p.classes$.observe(header,{attributes:true,attributeFilter:['class'],attributeOldValue:true});
      const describe=node=>{ const e=node.nodeType===1?node:node.parentElement, own=e.closest('[id]');
        return (e.id?'#'+e.id:e.tagName.toLowerCase()+(own?' in #'+own.id:''))+(e.classList.length?' .'+[...e.classList].join('.'):'')+(node===e?'':' (text)'); };
      p.writes$=new MutationObserver(records=>p.writes.push(...records.map(r=>describe(r.target)+' '+r.type+(r.attributeName?' '+r.attributeName:''))));
      p.writes$.observe(header,{subtree:true,childList:true,characterData:true,attributes:true});
      window.__fitProbe=p; })()`;
    const collect = `(() => { const p=window.__fitProbe;p.classes$.disconnect();p.writes$.disconnect();delete window.__fitProbe;
      return {classWrites:p.classes.length,measures:p.classes.filter(c=>c.measuring).length,rows:p.classes.filter(c=>c.row).length,batches:p.batches.filter(b=>b.measures),writes:p.writes}; })()`;
    const poll = async () => {
      const done = () => requests().filter(r=>r.method==='GET'&&r.path==='/api/shares'&&r.done).length, before = done();
      await refresh();
      for (let i=0;i<100&&done()===before;i++) await sleep(50);
      await sleep(400);
    };
    await evaluate(`${i18n}.then(m=>m.setLocale('en'))`);
    await inviteButton(true);
    let low = 901, high = 1440;
    assert(await rowAt(low)&&!await rowAt(high),'en Some with invitations: the pill has its own row at 901px and sits beside the title at 1440px');
    while (high-low>1) { const mid = (low+high)>>1;if (await rowAt(mid)) low = mid;else high = mid; }
    console.log(`idle fit: "${await evaluate(`document.getElementById('share-readonly').textContent`)}" with invitations has its own row up to ${low}px, inline from ${high}px`);
    // The whole header subtree is observed, so a write anywhere in it (including the hidden #customer-share button) is reported.
    const quiet = async where => {
      assert.equal(await evaluate(`document.getElementById('customer-share')?.hidden`),true,`${where}: the hidden #customer-share button is in the header`);
      await evaluate(probe);
      for (let i=0;i<3;i++) await poll();
      const idle = await evaluate(collect);
      assert.deepEqual({fits:idle.measures,classWrites:idle.classWrites,rowWrites:idle.rows,writes:idle.writes.length},{fits:0,classWrites:0,rowWrites:0,writes:0},
        `${where}: three unchanged share polls make no header writes and do not re-measure the pill; records: ${idle.writes.join('; ')||'none'}`);
    };
    // The share button, the invitations button and the pill must show what the current language and counts say.
    const painted = async (where,{count,pill}) => {
      const state = await evaluate(`${i18n}.then(({t})=>{ const share=document.getElementById('customer-share'), inbox=document.getElementById('share-invitations');
        return {share:{hidden:share.hidden,text:share.textContent,label:share.getAttribute('aria-label'),i18n:share.dataset.i18n,title:share.hasAttribute('title'),
          expected:t('share.button',{count:0}),expectedLabel:t('share.buttonLabel',{count:0})},
          inbox:{shown:!inbox.hidden&&!!inbox.getClientRects().length,text:inbox.textContent,expected:t('share.invitations',{count:${count}})},
          pill:document.getElementById('share-readonly').textContent}; })`);
      assert.deepEqual({hidden:state.share.hidden,text:state.share.text,label:state.share.label,i18n:state.share.i18n,title:state.share.title},
        {hidden:true,text:state.share.expected,label:state.share.expectedLabel,i18n:'share.button',title:false},`${where}: the hidden share button is current`);
      assert.deepEqual({shown:state.inbox.shown,text:state.inbox.text},{shown:count>0,text:count?state.inbox.expected:state.inbox.text},`${where}: the invitations button shows ${count}`);
      assert.match(state.pill,pill,`${where}: the pill reads "${state.pill}"`);
    };
    for (const [width,row] of [[high-1,true],[high+1,false]]) {
      const where = `en ${width}px some ${ownerName} with invitations (flips at ${high}px)`;
      await viewport(width);await sleep(300);
      assert.deepEqual(await evaluate(placed),{row,below:row},`${where}: the pill ${row?'has its own row':'sits beside the title'}`);
      await quiet(where);
    }
    for (const width of [390,768,1440]) { await viewport(width);await sleep(300);await quiet(`en ${width}px some ${ownerName} with invitations`); }
    await viewport(high-1);await sleep(300);
    for (const on of [false,true]) {
      const where = `en ${high-1}px some ${ownerName} invitation ${on?'arrives':'revoked'}`;
      await evaluate(probe);
      await settings.pendingInvitation(on);await poll();
      await wait(`${on?'':'!'}${visible('#share-invitations')}`);await sleep(300);
      const change = await evaluate(collect);
      assert(change.measures>=1,`${where}: the pill is re-measured`);
      assert(change.batches.every(b=>b.measures===1)&&new Set(change.batches.map(b=>b.time)).size===change.batches.length,`${where}: at most one measurement per frame`);
      assert.equal(change.rows,1,`${where}: .share-pill-row is written once, only because the outcome changed`);
      assert.deepEqual(await evaluate(placed),{row:on,below:on},`${where}: the pill ${on?'has its own row':'sits beside the title'}`);
      await painted(where,{count:on?1:0,pill:/Some modules/});
    }
    for (const count of [2,1]) {
      const where = `en ${high-1}px some ${ownerName} invitations change to ${count}`;
      await settings.pendingInvitation(count);await poll();
      await wait(`document.getElementById('share-invitations').textContent.includes('${count}')`);await sleep(300);
      await painted(where,{count,pill:/Some modules/});
      await quiet(`${where}, then idle`);
    }
    for (const language of ['zh','en']) {
      const where = `${language} ${high-1}px some ${ownerName} after a language switch`;
      await evaluate(`${i18n}.then(m=>m.setLocale(${q(language)}))`);await sleep(300);
      await painted(where,{count:1,pill:language==='zh'?/部分模块/:/Some modules/});
      await quiet(`${where}, then idle`);
    }
    await inviteButton(false);
    await evaluate(`${i18n}.then(m=>m.setLocale(${q(from)}))`);
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await sleep(150);
  };
  let pillChecked = false;
  async function enterShare(first) {
    const start = requests().length;
    await click(received);
    await wait(`document.body.classList.contains('share-readonly')&&!${visible('#share-loading')}&&${visible('.main-tabs')}&&${visible(probes[first])}`);
    assert.equal(await evaluate(`${actual('#share-loading')}.hidden`),true,'the loading message does not linger once content shows');
    assert.equal(await evaluate(`['#undo','#redo'].some(id=>!!document.querySelector(id)?.getClientRects().length)`),false,'a read-only share shows neither undo nor redo');
    const theirs = await railStates(received), own = unsharedLook.selected.normal.bar;
    assert.equal(theirs.normal.current,'page');
    muted(theirs,unsharedLook.selected,'selected');
    if (!receivedShots) { receivedShots=true;await railShots('rail',['zh','en']); }
    for (const state of Object.values(theirs)) {
      assert.match(state.bar.image,/^radial-gradient\(circle, rgb\(96, 165, 250\)/,'the selected received customer has a dotted bar in the own bar color');
      assert.equal(state.bar.size,'3px 4px','the dots are 3px with a tight gap');
      assert.equal(state.bar.place,own.place,'the dotted bar sits where the solid one does');
    }
    assert.equal(await evaluate(`!!document.querySelector('#share-source')`),false,'no share source line under the header');
    assert(await sharePill(/部分模块|Some modules/),'a partial grant shows the owner and Some modules in the header pill');
    if (!pillChecked) { pillChecked = true;await pillLayout('some');await idleFit(); }
    for (const selector of ['#export','#customer-export','#save-banner','#import','#rename-customer','#manage-customer','#customer-logo','#customer-menu','#customer-share','#home-page','#add']) {
      assert.equal(await evaluate(visible(selector)),false,`${selector} is hidden in share mode`);
    }
    return start;
  }
  const onlyReads = (start,who) => {
    const list = requests().slice(start);
    if (apiRequests) assert(list.some(item=>item.method==='GET'),`${who} reads the share`);
    assert.deepEqual(list.filter(item=>item.method!=='GET'),[],`${who} only issues GET requests while viewing the share`);
  };
  const absent = async (texts,where) => {
    for (const text of texts)
      assert.equal(await evaluate(`document.body.innerHTML.includes(${q(text)})||[...document.querySelectorAll('input,textarea')].some(x=>x.value.includes(${q(text)}))`),false,`${where}: “${text}” never reaches the recipient DOM`);
  };
  const storyNode = title => `[...document.querySelectorAll('#nodes article.node')].find(node=>node.getAttribute('aria-label')===${q(title)})`;
  const readOnlyForm = `[...document.querySelectorAll('#node-form input,#node-form textarea,#node-form select')].every(field=>field.disabled||field.readOnly)`;

  await accept(firstName);
  let ownWrites = puts();
  if (settings.recipientCustomer) {
    const titleField = `${actual('#node-form input[name=title]')}?.value`;
    const backHome = async () => {
      await click(sign);
      await wait(`!document.body.classList.contains('share-readonly')&&!!${storyNode('Recipient draft node')}`);
      assert.equal(await evaluate(`${actual('#confirm-dialog')}.open`),false,'returning to the own customer never prompts');
    };
    const roundTrip = async who => {
      const start = await enterShare('story');
      await backHome();
      assert.equal(puts(),ownWrites,`${who}: the share round trip does not write`);
      onlyReads(start,who);
    };
    await click(sign);await wait(`!!${storyNode('Recipient draft node')}`);
    // Bug 1 (selection round trip): the selected own node is still selected after visiting the share.
    const point = await evaluate(`(() => { const b=${storyNode('Recipient draft node')}.querySelector('.node-title,h3,strong')?.getBoundingClientRect()??${storyNode('Recipient draft node')}.getBoundingClientRect();
      return {x:b.left+Math.min(12,b.width/2),y:b.top+b.height/2}; })()`);
    for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
    const selectedOwn = `${storyNode('Recipient draft node')}.classList.contains('selected')&&${titleField}==='Recipient draft node'`;
    await wait(selectedOwn);
    await roundTrip('Bug 1 selection round trip');
    await wait(selectedOwn);
    // Bug 2 (draft round trip): an uncommitted new node survives the share without a misleading discard prompt.
    await click('#add');await wait(visible('#node-form input[name=title]'));
    await fill('#node-form input[name=title]','Recipient unsaved draft');
    await click(received);
    await wait(`document.body.classList.contains('share-readonly')&&${visible(probes.story)}`);
    assert.equal(await evaluate(`${actual('#confirm-dialog')}.open`),false,'entering a share with a draft does not ask to discard it');
    await backHome();
    await wait(`${titleField}==='Recipient unsaved draft'`);
    assert.equal(await evaluate(`${actual('#undo')}.disabled`),true,'the draft round trip leaves no undo step behind');
    // Requirement 6: leaving the share for elsewhere puts the own draft through the normal leave prompt; cancelling keeps it.
    await click(received);await wait(`document.body.classList.contains('share-readonly')&&${visible(probes.story)}`);
    await click('#home-button');
    await wait(`${actual('#confirm-dialog')}.open`);
    await click('#confirm-no');await wait(`!${actual('#confirm-dialog')}.open`);
    assert.equal(await evaluate(`document.body.classList.contains('share-readonly')`),false,'the share is closed before the own leave prompt');
    await wait(`${titleField}==='Recipient unsaved draft'`);
    assert.equal(puts(),ownWrites,'Bug 2 draft round trip does not write');
    await submit('#node-form');
    await wait(`!!${storyNode('Recipient unsaved draft')}`);
    for (let i=0;i<100&&puts()===ownWrites;i++) await sleep(50);
    assert(puts()>ownWrites,'the recipient’s own edit is saved to their workspace');
    await wait(`!${actual('#undo')}.disabled`);await sleep(300);
    ownWrites = puts();
    // The own tab in use comes back after the round trip.
    await click(tabs.note);await wait(`${actual(tabs.note)}.getAttribute('aria-selected')==='true'`);await sleep(150);
    ownWrites = puts();
    await roundTrip('Own tab round trip');
    await wait(`${actual(tabs.note)}.getAttribute('aria-selected')==='true'&&!${actual('#undo')}.disabled`);
    await click(tabs.story);await wait(`${actual(tabs.story)}.getAttribute('aria-selected')==='true'`);await sleep(150);
    ownWrites = puts();
    await clickDuringSave(backHome);
  }
  async function clickDuringSave(backHome) {
    // Check 149536243561: the mousedown of a rail click blurs the inspector title, and the save it starts used to swallow the click.
    const secondSign = '.rail [data-customer="recipient-second-id"]', inShare = `document.body.classList.contains('share-readonly')&&${visible(probes.story)}`;
    const ownStory = `!document.body.classList.contains('share-readonly')&&!!${storyNode('Recipient draft node')}`;
    const shareOpens = start => requests().slice(start).filter(item=>item.method==='GET'&&/^\/api\/shares\/[0-9a-f-]{36}$/.test(item.path)).length;
    const center = selector => evaluate(`(() => { const b=(${selector}).getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}; })()`);
    const press = async point => { for (const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1}); };
    const mouse = async selector => press(await center(actual(selector)));
    const titleField = `${actual('#node-form input[name=title]')}?.value`;
    let title = 'Recipient blur node';
    const editTitle = async next => {
      if (await evaluate(`${titleField}!==${q(title)}`)) {
        const point = await center(storyNode(title));
        await press({x:point.x,y:point.y});
        await wait(`${titleField}===${q(title)}`);
      }
      // Leave the value unannounced so only the blur, not the 350 ms typing timer, can start the save.
      await evaluate(`(() => { const input=${actual('#node-form input[name=title]')};input.focus();input.value=${q(next)}; })()`);
      assert.equal(await evaluate(`document.activeElement===${actual('#node-form input[name=title]')}`),true);
      title = next;
    };
    const saved = async (writes,revision,who) => {
      await wait(`${actual('#save-state')}.dataset.state==='saved'`);
      assert.equal(puts(),writes,`${who}: exactly one workspace PUT`);
      assert.equal(settings.recipientRevision(),revision,`${who}: revision advances exactly once`);
    };

    // 1. Received customer: one real click enters the share after the blur save; the share only reads.
    let revision = settings.recipientRevision(), start = requests().length;
    await editTitle('Recipient blur title 1');
    const receivedPoint = await center(actual(received));
    await press(receivedPoint);
    await wait(inShare);
    const putAt = requests().findIndex((item,i)=>i>=start&&item.method==='PUT');
    assert(putAt>=0&&requests()[putAt].done,'the blur save finishes before the share opens');
    assert.equal(shareOpens(start),1,'one click opens the share once');
    onlyReads(putAt+1,'Blur save then share');
    await backHome();
    await wait(`!!${storyNode(title)}`);
    await saved(ownWrites+1,revision+1,'Blur save then share');
    ownWrites = puts();

    // 2. Own customer: one real click switches after the blur save.
    revision = settings.recipientRevision();
    await editTitle('Recipient blur title 2');
    await mouse(secondSign);
    await wait(`!!${storyNode('Recipient second node')}`);
    await saved(ownWrites+1,revision+1,'Blur save then own customer');
    await click(sign);await wait(`${ownStory}&&!!${storyNode(title)}`);
    assert.equal(puts(),ownWrites+1,'switching back does not write');
    ownWrites = puts();

    // 3. Slow save: the click waits under "saving", repeats and retargets collapse to the last click, and it enters once.
    revision = settings.recipientRevision();start = requests().length;
    let held = settings.holdSave();
    await editTitle('Recipient blur title 3');
    await press(receivedPoint);
    await held.started;
    await wait(`${actual('#save-state')}.dataset.state==='saving'&&!${actual('#save-state')}.hidden`);
    await mouse(secondSign);await press(receivedPoint);await press(receivedPoint);
    await sleep(300);
    assert(await evaluate(ownStory),'nothing navigates while the save is held');
    assert.equal(shareOpens(start),0);
    held.release();
    await wait(inShare);
    await sleep(500);
    assert.equal(shareOpens(start),1,'the queued click enters the share exactly once');
    assert(await evaluate(inShare),'the last click wins over the own-customer click queued before it');
    await backHome();
    await wait(`!!${storyNode(title)}`);
    await saved(ownWrites+1,revision+1,'Held blur save');
    ownWrites = puts();

    // 4. Editing after the click cancels it: the page stays, typing is not interrupted, both edits save, and a new click navigates.
    const secondNode = `!!${storyNode('Recipient second node')}`, titleInput = actual('#node-form input[name=title]');
    // Two timer turns let the deferred runner act on whatever the settled save left behind.
    const settle = () => evaluate('new Promise(resolve=>setTimeout(()=>setTimeout(resolve,0),0))');
    const until = async (check,label) => { const end=Date.now()+8000;while(!check()) { if (Date.now()>end) throw new Error(label);await sleep(20); } };
    revision = settings.recipientRevision();start = requests().length;
    held = settings.holdSave();
    await editTitle('Recipient typed title');
    await mouse(secondSign);
    await held.started;
    await evaluate(`${titleInput}.focus()`);
    await send('Input.insertText',{text:' again'});
    assert.equal(await evaluate(titleField),'Recipient typed title again','typing continues during the held save');
    title = 'Recipient typed title again';
    held.release();
    await until(()=>settings.recipientRevision()===revision+2,'the edit typed after the click is saved');
    await wait(`${actual('#save-state')}.dataset.state==='saved'&&!!${storyNode(title)}`);
    await settle();
    assert.equal(puts(),ownWrites+2,'the held edit and the later typing each save once');
    assert(await evaluate(`${ownStory}&&!${secondNode}`),'an edit after the click cancels the queued navigation');
    assert.equal(await evaluate(`document.activeElement===${titleInput}`),true,'the title keeps focus');
    assert.equal(await evaluate(`${actual('#confirm-dialog')}.open`),false,'cancelling never prompts');
    assert.equal(shareOpens(start),0);
    ownWrites = puts();
    await mouse(secondSign);
    await wait(secondNode);
    assert.equal(puts(),ownWrites,'the new click navigates without writing');
    await click(sign);await wait(`${ownStory}&&!!${storyNode(title)}`);

    // 5. Failed, offline or conflicting saves keep their own notice, drop the queued click, and never replay it after recovery.
    // A transient failure asks before switching; staying keeps the customer open.
    const failQueued = async (fail,target,next,expected) => {
      const who = `${fail} save then ${target===secondSign?'own customer':'share'}`, begin = requests().length, before = settings.recipientRevision();
      const hold = settings.holdSave({fail});
      await editTitle(next);
      await mouse(target);
      await hold.started;
      hold.release();
      await wait(`${actual('#save-state')}.dataset.state==='error'&&${actual('#toast')}.className==='error'&&!${actual('#toast')}.hidden`);
      const notice = await evaluate(`${actual('#toast')}.textContent`);
      assert.match(notice,expected,`${who}: the failure notice shows`);
      await settle();
      assert.equal(await evaluate(`${actual('#toast')}.textContent`),notice,`${who}: the failure notice is not replaced`);
      assert.equal(await evaluate(`${actual('#toast')}.className`),'error');
      assert(await evaluate(`${ownStory}&&!${secondNode}`),`${who}: the own customer stays open`);
      assert.equal(await evaluate(titleField),next,`${who}: the failed edit is kept`);
      assert.equal(shareOpens(begin),0,`${who}: the share is not opened`);
      assert.equal(settings.recipientRevision(),before,`${who}: nothing is stored`);
      const prompt = `${actual('#confirm-dialog')}.open`;
      if (fail==='conflict') assert(!await evaluate(prompt),`${who}: a conflict does not offer to switch`);
      else {
        assert.match(await evaluate(`${actual('#confirm-title')}.textContent`),/先处理保存失败|Resolve the failed save/,`${who}: switching asks first`);
        await click('#confirm-no');await wait(`!${prompt}`);
      }
      return {hold,begin,who};
    };
    const recovered = async ({begin,who},next) => {
      await evaluate(`${titleInput}.focus()`);
      await evaluate(`${titleInput}.blur()`);
      await wait(`${actual('#save-state')}.dataset.state==='saved'&&!!${storyNode(next)}`);
      await settle();
      assert(await evaluate(`${ownStory}&&!${secondNode}`),`${who}: recovery does not replay the dropped click`);
      assert.equal(shareOpens(begin),0,`${who}: recovery does not open the share`);
      ownWrites = puts();
    };
    const unavailable = /service is unavailable|服务器暂不可用/;
    for (const [fail,target,next] of [[true,received,'Recipient failed share'],[true,secondSign,'Recipient failed own'],
      ['offline',received,'Recipient offline share'],['offline',secondSign,'Recipient offline own']]) {
      const failed = await failQueued(fail,target,next,unavailable);
      failed.hold.restore();
      title = next;
      await recovered(failed,next);
    }
    // A conflict only clears on reload, which discards the unconfirmed edit.
    for (const [target,next] of [[received,'Recipient conflict share'],[secondSign,'Recipient conflict own']]) {
      const kept = title;
      const failed = await failQueued('conflict',target,next,/Changed on another device|另一台设备改过/);
      await recoveryReload(`!!${actual('#save-state')}&&${actual('#save-state')}.dataset.state!=='saving'&&${visible(sign)}`);
      await click(sign);await wait(ownStory);
      await settle();
      assert(await evaluate(`${ownStory}&&!${secondNode}&&!document.body.classList.contains('share-readonly')`),`${failed.who}: the reload does not replay the dropped click`);
      assert.equal(shareOpens(failed.begin),0);
      assert(await evaluate(`!!${storyNode(kept)}`),`${failed.who}: the reload shows the stored title`);
      title = kept;
      ownWrites = puts();
    }
    // The reload cleared the undo history that the share-mode checks below rely on.
    revision = settings.recipientRevision();
    await editTitle('Recipient after reload');
    await evaluate(`${actual('#node-form input[name=title]')}.blur()`);
    await saved(ownWrites+1,revision+1,'Edit after reload');
    ownWrites = puts();
  }
  const firstStart = await enterShare('story');
  assert.deepEqual(await modules(),['story','note','wiki','architecture']);
  const firstSecrets = [shareText.inline,shareText.independent,'Hidden paused board body',shareText.eventCard,'Recipient draft node'];
  await absent(firstSecrets,'story');
  const fold = `${storyNode('Inline project')}.querySelector('button.collapse')`;
  for (const title of ['Inline project','Independent project']) {
    await evaluate(`${fold}.click()`);
    await wait(`${fold}.getAttribute('aria-expanded')==='false'&&!${storyNode(shareText.person)}`);
    await evaluate(`${storyNode(title)}.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`);
    await wait(`${visible('#node-form')}&&${actual('#node-form [name=title]')}?.value===${q(title)}`);
    assert(await evaluate(readOnlyForm),'double-click opens a read-only inspector');
    assert(await evaluate(`(() => { const relation=[...document.querySelectorAll('#node-relations button.relation-target[data-select]')]
      .find(button=>button.textContent.includes(${q(shareText.person)}));relation?.click();return !!relation; })()`),`${title} lists its person relation`);
    await wait(`!!${storyNode(shareText.person)}&&${actual('#node-form [name=title]')}?.value===${q(shareText.person)}`);
    assert.equal(await evaluate(`${fold}.getAttribute('aria-expanded')`),'true','the jump reveals the folded target');
    assert(await evaluate(readOnlyForm));
  }
  await openModule('note');await wait(`[...document.querySelectorAll('#know-me-host textarea')].some(x=>x.value===${q(shareText.note)}&&x.readOnly)`);
  // The old Event arrives as a tagged Wiki page; ARCH opens it in WIKI.
  const eventPage = `[...document.querySelectorAll('#wiki-host button.wiki-page')].find(button=>button.textContent.includes('Root Event'))`;
  await openModule('wiki');await wait(`!!${eventPage}`);
  await evaluate(`${eventPage}.click()`);await wait(bodyHas('#wiki-host .wiki-reading',shareText.event));
  assert(await evaluate(`[...document.querySelectorAll('#wiki-host .wiki-reading button')].some(button=>(button.textContent+(button.title||'')).includes(${q(shareText.person)}))`),'the converted person reference is a live link for a Story reader');
  await evaluate(`[...document.querySelectorAll('#wiki-host button.wiki-page')].find(button=>button.textContent.trim()==='Wiki root').click()`);
  await wait(`!${bodyHas('#wiki-host .wiki-reading',shareText.event)}`);
  await openModule('architecture');await wait(bodyHas('#architecture-host',shareText.architecture));
  await wait(`!!document.querySelector('#architecture-host .x6-node')&&!document.querySelector('#architecture-host .arch-props [data-open-link][disabled]')`);
  await click('#architecture-host .arch-props [data-open-link]');
  await wait(`${actual(tabs.wiki)}.getAttribute('aria-selected')==='true'&&${bodyHas('#wiki-host .wiki-reading',shareText.event)}`);
  await absent(firstSecrets,'after jumps');
  compare(ownerLayout,await capture('recipient-a',['story','note','wiki','architecture'],()=>absent(firstSecrets,'parity')),['story','note','wiki','architecture']);
  assert.equal(puts(),ownWrites,'viewing, folding, opening and jumping never save');
  onlyReads(firstStart,firstName);
  if (settings.recipientCustomer) {
    await click(sign);
    await wait(`!document.body.classList.contains('share-readonly')&&!!${storyNode('Recipient draft node')}&&!!${storyNode('Recipient unsaved draft')}`);
    assert.equal(await evaluate(`${actual('#undo')}.disabled`),false,'the own undo history survives share mode');
    assert.equal(await evaluate(visible('#share-readonly')),false);
    await absent(['Inline project',shareText.note,shareText.architecture],'after leaving share mode');
    assert(await evaluate(`${q(Object.values(tabs))}.every(id=>!!document.querySelector(id)?.getClientRects().length)`),'own workspace shows every tab again');
    assert.equal(puts(),ownWrites,'leaving share mode does not write');
  }
  await logout();

  await accept(secondName);
  const secondWrites = puts();
  const secondStart = await enterShare('track');
  assert.deepEqual(await modules(),['track','wiki']);
  const secondSecrets = [shareText.note,shareText.eventPerson,shareText.architecture,'Hidden paused board body','Not on the active shared board',shareText.wikiPerson];
  await absent(secondSecrets,'track');
  assert(await evaluate(visible('.project-focus-overlay.is-readonly')),'Track renders read-only');
  const projectTab = title => `[...document.querySelectorAll('#project-focus-host [data-focus-action=switch-project][data-project-id]')].find(tab=>tab.textContent.includes(${q(title)}))`;
  const focusCard = name => `[...document.querySelectorAll('#project-focus-host .project-focus-card')].find(card=>card.textContent.includes(${q(name)}))`;
  const itemDialog = '#project-focus-host dialog.project-focus-item-dialog';
  for (const [project,card,body] of [['Inline project','Inline board card',shareText.inline],['Independent project','Independent board card',shareText.independent]]) {
    await wait(`!!${projectTab(project)}`);
    await evaluate(`${projectTab(project)}.click()`);
    await click('#project-focus-host [data-focus-action=expand-all-lanes]');
    await wait(`!!${focusCard(card)}`);
    await evaluate(`${focusCard(card)}.click()`);
    await wait(`${actual(itemDialog)}?.open&&${bodyHas(itemDialog,body)}`);
    assert.equal(await evaluate(`!!${actual(itemDialog)}.querySelector('input:not([disabled]):not([readonly]),textarea:not([disabled]):not([readonly]),[contenteditable=true]')`),false,'Track cards open read-only');
    await click(`${itemDialog} [data-focus-action=editor-close]`);await wait(`!${actual(itemDialog)}.open`);
  }
  assert.equal(await evaluate(`!!${projectTab('Not on the active shared board')}`),false,'paused Tracks are not offered');
  const wikiPage = title => `[...document.querySelectorAll('#wiki-host button.wiki-page')].find(button=>button.textContent.trim()===${q(title)})`;
  await openModule('wiki');await wait(bodyHas('#wiki-host',shareText.wiki));
  await evaluate(`${wikiPage('Wiki child')}.click()`);
  await wait(`${actual('#wiki-host .wiki-page-heading h2')}?.textContent==='Wiki child'&&${bodyHas('#wiki-host .wiki-reading','Child article fixture')}`);
  await evaluate(`${wikiPage('Wiki root')}.click()`);await wait(bodyHas('#wiki-host .wiki-reading',shareText.wiki));
  assert(await evaluate(`(() => { const link=[...document.querySelectorAll('#wiki-host .wiki-reading button')].find(button=>(button.title||'').includes('Independent board card'));
    link?.click();return !!link; })()`),'the Wiki card reference is a live link');
  await wait(`${actual(tabs.track)}.getAttribute('aria-selected')==='true'&&${bodyHas('#project-focus-host','Independent board card')}`);
  if (await evaluate(`!!${actual(itemDialog)}?.open`)) { await click(`${itemDialog} [data-focus-action=editor-close]`);await wait(`!${actual(itemDialog)}.open`); }
  await absent(secondSecrets,'after jumps');
  compare(ownerLayout,await capture('recipient-b',['track','wiki'],()=>absent(secondSecrets,'parity')),['track','wiki']);
  const started = task => Promise.race([task.started,sleep(5000,null,{ref:false}).then(()=>assert.fail('delayed detail request did not start'))]);
  const trackShown = `document.body.innerText.includes('Independent board card')||document.body.innerText.includes('Inline board card')`;
  const loadingOnly = `${visible('#share-loading')}&&!${visible('.main-tabs')}&&!${visible('.project-focus-overlay')}&&!(${trackShown})`;
  const setHidden = hidden => evaluate(`(() => { if (${hidden}) Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
    else delete document.hidden;document.dispatchEvent(new Event('visibilitychange')); })()`);
  // Bug 3 (narrowed grant, held snapshot): the Track view built from the old grant is dropped as soon as the new grant is known.
  await openModule('track');
  const delayed = holdDetail?.();
  try {
    await changeSecond('scope');await refresh();
    if (delayed) {
      await started(delayed);
      await wait(loadingOnly);
      await sleep(300);
      assert(await evaluate(loadingOnly),'Bug 3: only the loading state shows while the narrowed snapshot is pending');
    }
  } finally { delayed?.release(); }
  await wait(`${visible(tabs.wiki)}&&!${visible(tabs.track)}&&${bodyHas('#wiki-host',shareText.wiki)}&&!${visible('#share-loading')}`);
  assert.deepEqual(await modules(),['wiki'],'a partial grant shows only the remaining module');
  // Bug 3 (unchanged grant): hiding/showing the page and polling keep the current view without a loading flash.
  await evaluate(`(() => { window.__shareLoadingSeen=false;const mark=()=>{if(document.querySelector('#share-loading')?.getClientRects().length)window.__shareLoadingSeen=true;};
    window.__shareLoadingWatch=new MutationObserver(mark);window.__shareLoadingWatch.observe(document.body,{subtree:true,childList:true,attributes:true}); })()`);
  await setHidden(true);await sleep(100);await setHidden(false);await sleep(800);await refresh();await sleep(800);
  assert.equal(await evaluate(`window.__shareLoadingWatch.disconnect(),window.__shareLoadingSeen`),false,'Bug 3: an unchanged grant never flashes the loading state');
  assert(await evaluate(`${actual(tabs.wiki)}.getAttribute('aria-selected')==='true'&&${bodyHas('#wiki-host',shareText.wiki)}`));
  if (holdDetail) {
    // Bug 3 (grant changed while hidden): the stale view is dropped on return and the granted tab comes back.
    await setHidden(true);
    await changeSecond('scope');
    const hidden = holdDetail();
    try {
      await setHidden(false);
      await started(hidden);
      await wait(`${visible('#share-loading')}&&!${visible('.main-tabs')}&&!${visible('#wiki-host')}`);
    } finally { hidden.release(); }
    await wait(`${actual(tabs.wiki)}.getAttribute('aria-selected')==='true'&&${bodyHas('#wiki-host',shareText.wiki)}&&!${visible('#share-loading')}`);
    assert.deepEqual(await modules(),['wiki']);
  }
  await absent([shareText.independent,shareText.inline,...secondSecrets],'narrowed scope');
  assert.equal(puts(),secondWrites,'received content never enters a personal workspace write');
  onlyReads(secondStart,secondName);
  await changeSecond('all');await refresh();
  await wait(`${visible(tabs.architecture)}&&/全部模块|All modules/.test(${actual('#share-readonly')}.textContent)`);
  assert(await sharePill(/全部模块|All modules/),'a grant of every module shows All modules in the header pill');
  await pillLayout('all');
  await changeSecond('revoke');await refresh();
  await wait(`${visible('#home-page')}&&!${actual(received)}&&!document.body.classList.contains('share-readonly')`);
  assert.equal(await evaluate(visible('#share-readonly')),false);
  await absent([shareText.wiki,'Wiki child'],'after revoke');
  assert.equal(await evaluate(`document.querySelector('[data-home-count=customers]').textContent`),'0');
  assert.equal(await evaluate(`localStorage.getItem('udon.workspace.v1')`),null);
  assert.equal(puts(),secondWrites,'revocation does not write');
  onlyReads(secondStart,secondName);
  await logout();
  await login(ownerName);await wait(`!!${actual(`${sign}[data-shared]`)}`);
  assert.equal(await settings.ownerRevision?.(),ownerRevision,'recipient activity never changes the owner workspace revision');
  assert(await evaluate(`${actual(sign)}.hasAttribute('data-shared')&&${actual(sign)}.getAttribute('aria-label').includes('已共享')`),'revoking one recipient leaves the other active');
  assert.deepEqual(await ownerStates(),unsharedLook,'a shared customer looks exactly like an unshared one in every rail state');
  await railShots('rail-owner-shared-selected');
  await click('#manage-customer');await wait(`!${actual(menu)}.hidden`);
  assert.equal(await evaluate(`!${archiveNotice}.hidden&&${archiveNotice}.getBoundingClientRect().height>0`),true,'a shared customer shows the archive pause notice under Archive');
  assert.match(await evaluate(`${archiveNotice}.textContent`),/归档会暂停此工作区的共享和邀请|Archiving suspends this workspace’s shares/);
  await click('#manage-customer');await wait(`${actual(menu)}.hidden`);
  await click('#home-button');await wait(`${actual(sign)}.getAttribute('aria-current')==='false'`);
  await railShots('rail-owner-shared-unselected');
  await click(sign);await wait(`${actual(sign)}.getAttribute('aria-current')==='page'`);
  await logout();
  await login(firstName);await wait(visible(received));await enterShare('story');
  await click('#share-leave');await click(action('confirm'));
  await wait(`${visible('#home-page')}&&!${actual(received)}&&!document.body.classList.contains('share-readonly')`);
  await logout();
  await login(ownerName);await wait(visible(sign));await click(sign);
  await wait(`${actual(sign)}.getAttribute('aria-current')==='page'`);
  assert.equal(await dot(sign),unshared);
  assert.deepEqual(await ownerStates(),unsharedLook);
  if (settings.archive) {
    // Archived customers leave the share center entirely; the archive list has no sharing entry.
    await logout();settings.archive();await login(ownerName);
    await wait(`${visible('#home-page')}&&!${actual(sign)}`);
    await sleep(300);
    assert.equal(await evaluate(visible(entry)),false,'an archived customer alone does not surface the share center on HOME');
    await click('#customer-archive');await wait(`${actual(manager)}.open`);
    assert.equal(await evaluate(`!!document.querySelector('${manager} [data-customer-action=share]')`),false,'the archive list offers no sharing entry');
    await click('#close-customer-manager');await wait(`!${actual(manager)}.open`);
  }
  assert.deepEqual(exceptions,[]);
}

// Synthetic transport for the UI only; the same browser path runs against real Hosted/PostgreSQL in accounts.integration.js.
async function runLocal() {
  const {verifyHostedBrowser} = await import('./browser-accounts.js');
  const ownerName='fixture-sharing-owner',firstName='fixture-sharing-a',secondName='fixture-sharing-b',secret='browser fixture only';
  const workspace = sharingWorkspace(), customer = workspace.customers[0];
  const shareId = 'e8c5548f-1885-4b68-a44b-9c68f3e8bbb1', grants = new Map();
  const staticFiles = staticHandler(resolve('dist'),{hosted:true});
  let session = null, hold = null, scopeHold = null, sequence = 0, archived = false, invitation = false;
  const scopes = [], cedar = {id:'5a0e1c8e-46b4-4c1b-9b2e-0c6f3a1d7c21',name:'Synthetic Cedar',grants:new Map()};
  const ownerGrants = customerId => customerId===cedar.id ? {name:cedar.name,archived:false,revision:1,grants:[...cedar.grants.values()]}
    : {name:customer.name,archived,revision:1,grants:[...grants.values()]};
  const own = addCustomer(emptyWorkspace(),'Recipient own','recipient-own-id');
  own.customers[0].graph.nodes.push({id:'recipient-draft-node',title:'Recipient draft node',type:'service',status:'进行中',owner:'',detail:'',subtitle:'',x:0,y:0,collapsed:false},
    {id:'recipient-blur-node',title:'Recipient blur node',type:'service',status:'进行中',owner:'',detail:'',subtitle:'',x:0,y:320,collapsed:false});
  const second = addCustomer(own,'Recipient second','recipient-second-id');
  second.customers[1].graph.nodes.push({id:'recipient-second-node',title:'Recipient second node',type:'service',status:'进行中',owner:'',detail:'',subtitle:'',x:0,y:0,collapsed:false});
  const stored = new Map([[ownerName,{revision:1}],[firstName,{revision:1,workspace:validateWorkspace({...second,activeCustomerId:'recipient-own-id'})}]]);
  let saveHold = null, offline = false;
  const shots = process.env.UDON_SHARE_SCREENSHOTS||join(tmpdir(),'udon-customer-sharing');
  const ownerWorkspace = () => archived ? {...workspace,view:'home',activeCustomerId:null,customers:[{...customer,archived:true}]} : workspace;
  const server = createServer(async (req,res)=>{
    if (!req.url.startsWith('/api/')) return staticFiles(req,res);
    const reply = (status,value) => res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(q(value));
    const route = `${req.method} ${req.url}`;
    const body = ['POST','PUT'].includes(req.method) && req.url!=='/api/logout'
      ? JSON.parse((await Array.fromAsync(req.setEncoding('utf8'))).join('')) : {};
    if (route==='GET /api/session') return session ? reply(200,session) : reply(401,{error:'unauthenticated'});
    if (route==='GET /api/bootstrap') return reply(200,{available:false});
    if (route==='POST /api/login' && [ownerName,firstName,secondName].includes(body.username)) {
      session={username:body.username,id:body.username,proof:'a'.repeat(64),role:'member'};
      return reply(200,session);
    }
    if (route==='POST /api/logout') { session=null;return reply(204); }
    if (!session) return reply(401,{error:'unauthenticated'});
    const isOwner=session.username===ownerName, found=grants.get(session.username), grant=found?.modules.length?found:null;
    const {username:_,...entry}=grant??{};
    const mine = stored.get(session.username);
    if (route==='GET /api/workspace') return reply(200,{revision:mine?.revision??0,workspace:isOwner?ownerWorkspace():mine?.workspace??emptyWorkspace()});
    if (route==='PUT /api/workspace') {
      if (offline) return res.destroy();
      if (isOwner||(mine?.revision??0)!==body.revision) return reply(409,{error:'workspace_conflict'});
      if (saveHold) {
        const task=saveHold;saveHold=null;task.start();await task.wait;
        if (task.fail==='offline') { offline=true;return res.destroy(); }
        if (task.fail==='conflict') return reply(409,{error:'workspace_conflict'});
        if (task.fail) return reply(503,{error:'unavailable'});
      }
      stored.set(session.username,{revision:body.revision+1,workspace:validateWorkspace(body.workspace,{allowEmpty:true})});
      return reply(200,{revision:body.revision+1});
    }
    const ownedEntry = (customerId,name,list,closed) => list.size?[{customerId,name,archived:closed,
      accepted:[...list.values()].some(grant=>grant.status==='accepted'&&grant.modules.length),grants:[...list.values()]}]:[];
    if (route==='GET /api/shares') return reply(200,{owned:isOwner?[...ownedEntry(fixtureCustomerId,customer.name,grants,archived),
      ...ownedEntry(cedar.id,cedar.name,cedar.grants,false)]:[],
    received:[...grant?[{...entry,shareId,name:customer.name,owner:ownerName}]:[],
      // A second owner's pending invitation, shown only while the pill layout checks the header with the invitations button.
      ...invitation&&!isOwner?[{id:'fixture-grant-pending',shareId:'0d7e3c52-9a51-4f0e-8c1e-6b2f4a9d3e70',name:'Synthetic Pending',
        owner:'fixture-other-owner',modules:['story'],version:1,status:'pending'}]:[],
      ...invitation>1&&!isOwner?[{id:'fixture-grant-pending-b',shareId:'5b1f8e27-3c64-4d09-a2e7-9f0c1d6b4a83',name:'Synthetic Pending B',
        owner:'fixture-third-owner',modules:['wiki'],version:1,status:'pending'}]:[]]});
    if (route==='POST /api/shares/owner' && isOwner) {
      if (archived && ['invite','scope'].includes(body.action)) return reply(409,{error:'share_archived'});
      const target=[...grants.values(),...cedar.grants.values()].find(item=>item.id===body.id);
      if (['scope','remove'].includes(body.action) && target?.version!==body.version) return reply(409,{error:'share_changed'});
      if (body.action==='remove') grants.delete(target.username);
      if (body.action==='scope') {
        if (scopeHold) { const task=scopeHold;scopeHold=null;task.start();await task.wait;task.saved();if (task.fail) return reply(409,{error:'share_changed'}); }
        target.modules=body.modules;target.version++;scopes.push([target.username,body.modules]);
      }
      if (body.action==='invite') grants.set(body.username,{username:body.username,modules:body.modules,id:`fixture-grant-${++sequence}`,version:1,status:'pending'});
      return reply(200,ownerGrants(body.customerId));
    }
    if (route===`POST /api/shares/${shareId}` && grant) {
      if (body.action==='accept') { grant.status='accepted';grant.version++; }
      else if (body.action==='leave') grants.delete(session.username);
      return reply(204);
    }
    if (route===`GET /api/shares/${shareId}` && grant?.status==='accepted') {
      const value = {...entry,shareId,owner:ownerName,...projectSharedCustomer(customer,grant.modules,shareId)};
      if (hold) { const task=hold;hold=null;task.start();await task.wait; }
      return reply(200,value);
    }
    reply(404,{error:'share_missing'});
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin=`http://127.0.0.1:${server.address().port}`;
  try {
    await verifyHostedBrowser({origin,password:()=>secret,sharing:{ownerName,firstName,secondName,secret,recipientCustomer:true,
      ownerRevision:()=>stored.get(ownerName).revision,
      recipientRevision:()=>stored.get(firstName).revision,
      holdSave({fail=false}={}){
        const started=Promise.withResolvers(), pending=Promise.withResolvers();
        saveHold={start:started.resolve,wait:pending.promise,fail};
        // An offline hold drops every workspace PUT until the network is restored.
        return {started:started.promise,release:pending.resolve,restore(){offline=false;}};
      },
      pendingInvitation(on){ invitation=on; },
      changeSecond(action){
        const grant=grants.get(secondName);
        if (action==='scope') { grant.modules=['wiki'];grant.version++; }
        else if (action==='all') { grant.modules=['story','track','note','wiki','architecture'];grant.version++; }
        else grants.delete(secondName);
      },
      archive(){
        archived=true;cedar.grants.clear();
        grants.set(firstName,{username:firstName,modules:['story'],id:'fixture-grant-archived-a',version:2,status:'accepted'});
        grants.set(secondName,{username:secondName,modules:['wiki'],id:'fixture-grant-archived-b',version:1,status:'pending'});
      },
      holdScope({fail=false}={}){
        cedar.grants.set('fixture-cedar-reader',{username:'fixture-cedar-reader',modules:['story'],id:'fixture-grant-cedar',version:1,status:'pending'});
        const started=Promise.withResolvers(), pending=Promise.withResolvers(), saved=Promise.withResolvers();
        scopeHold={start:started.resolve,wait:pending.promise,saved:saved.resolve,fail};
        return {id:cedar.id,name:cedar.name,grant:'fixture-grant-cedar',started:started.promise,release:pending.resolve,saved:saved.promise};
      },
      async screenshots(name,data){
        const {writeFile,mkdir} = await import('node:fs/promises');
        const file = join(shots,`${name}.png`);
        await mkdir(shots,{recursive:true});await writeFile(file,Buffer.from(data,'base64'));
        console.log(`screenshot: ${file}`);
      },
      holdDetail(){
        const started=Promise.withResolvers(), pending=Promise.withResolvers();
        hold={start:started.resolve,wait:pending.promise};
        return {started:started.promise,release:pending.resolve};
      }
    }});
    assert.deepEqual(scopes,[[secondName,['wiki']],[secondName,[]],[secondName,['track']],[secondName,['track','wiki']],
      [secondName,['story','track','wiki']],[secondName,['track','wiki']]],
      'each chip click saves the pending scope in order');
    console.log('Customer sharing browser: share center, owner/recipient parity at 1440/390, read-only GET-only share mode, sentinels, own drafts restored, partial grant, revoke.');
  } finally { server.close();await once(server,'close'); }
}

if (process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1]))
  void runLocal().catch(error=>{console.error(error);process.exitCode=1;});
