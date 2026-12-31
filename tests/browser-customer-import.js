import assert from 'node:assert/strict';
import { DEFAULT_VIEWPORT } from '../src/customers.js';
import { validateData } from '../src/model.js';
import { IMPORT_MODULES } from '../src/customer-import-model.js';
import { customerImportFixtures } from './customer-import-fixtures.js';

export async function verifyCustomerImportBrowser({
  send,evaluate,wait,state,attempts,withSaveFailure,hosted=false,expectPutStatus,withRevisionConflict,scopedBackup
}) {
  const {current,source,legacy} = customerImportFixtures(), json = JSON.stringify;
  const dialog = '#customer-import-dialog', form = '#customer-import-selection', review = '#customer-import-review';
  const visible = selector=>`!!document.querySelector(${json(selector)})?.getClientRects().length`;
  const click = selector=>evaluate(`document.querySelector(${json(selector)}).click()`);
  const shown = selector=>wait(visible(selector));
  const upload = (data,restore=false)=>{
    const contents = typeof data==='string'?data:json(data);
    return evaluate(`(() => {
      const input=document.querySelector(${json(restore?'#restore-file':'#import-file')}), files=new DataTransfer();
      files.items.add(new File([${json(contents)}],'synthetic-customer.json',{type:'application/json'}));
      input.files=files.files;input.dispatchEvent(new Event('change'));
    })()`);
  };
  const key = async (value,code)=>{
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:value,code:value,windowsVirtualKeyCode:code});
  };
  const tap = async selector=>{
    const point = await evaluate(`(() => {
      const el=document.querySelector(${json(selector)});el.scrollIntoView({block:'center'});
      const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      return el.contains(document.elementFromPoint(x,y))?{x,y}:null;
    })()`);
    assert(point,`${selector} is touch reachable at 390px`);
    await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  };
  const row = id=>`[data-import-source="${id}"]`;
  const pick = (id,module)=>click(`${row(id)} ${module?`[data-import-module="${module}"]`:'[data-pick-source]'}`);
  const destination = (id,value)=>evaluate(`(() => {
    const select=document.querySelector(${json(`${row(id)} select`)});
    select.value=${json(value)};
    select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const name = (id,value)=>evaluate(`(() => {
    const input=document.querySelector(${json(`${row(id)} [data-import-name]`)});
    input.value=${json(value)};input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const selectBackup = async data=>{await upload(data);await shown(`${dialog}[open] ${form}`);};
  const reviewImport = ()=>click(`${form} [type=submit]`);
  const confirmOpen = ()=>wait(visible('#confirm-dialog[open]'));
  const toast = text=>wait(`${visible('#toast')}&&document.querySelector('#toast').textContent.includes(${json(text)})`);
  const error = async text=>{
    const selector=`${dialog}[open] [role=alert]`;
    await shown(selector);
    const message=await evaluate(`document.querySelector(${json(selector)}).textContent`);
    assert(message.includes(text),`Expected visible import alert to contain ${json(text)}; got ${json(message)}`);
  };
  const closeSelection = async()=>{
    await key('Escape',27);await wait(`!document.querySelector('${dialog}').open`);
    await wait("document.activeElement?.id==='import'");
  };
  const read = async()=>({...await state(),attempts:await attempts()});
  const oneChange = async (before,snapshot,label)=>{
    assert.deepEqual(await read(),{snapshot,attempts:before.attempts+1,revision:before.revision+1},label);
  };
  const home = async()=>{
    await click('#home-button');await shown('#home-page');
  };
  const undo = async (before,snapshot,title)=>{
    await shown('#home-undo-import');
    assert(await evaluate(`(()=>{
      const undo=document.querySelector('#home-undo-import'),archive=document.querySelector('#customer-archive');
      const u=undo.getBoundingClientRect(),a=archive.getBoundingClientRect();
      return undo.parentElement===archive.parentElement&&u.width>0&&a.width>0&&u.left>=0&&u.right<=innerWidth&&a.right<=innerWidth;
    })()`),'Undo import remains visible alongside the archive at 390px');
    await click('#home-undo-import');await confirmOpen();
    assert.equal(await evaluate("document.querySelector('#confirm-title').textContent"),title);
    assert.deepEqual(await read(),before,'undo review does not write');
    await click('#confirm-yes');await toast('Import undone.');
    await oneChange(before,snapshot,'undo is one atomic write');
  };

  await send('Emulation.setDeviceMetricsOverride',{width:390,height:800,deviceScaleFactor:1,mobile:true});
  await send('Emulation.setTouchEmulationEnabled',{enabled:true});
  assert.equal(await evaluate('innerWidth'),390);
  assert(await evaluate(`(() => {
    const inputs=[],original=HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click=function(){inputs.push(this.id);};
    try {document.querySelector('#import').click();document.querySelector('#restore-backup').click();}
    finally {HTMLInputElement.prototype.click=original;}
    return inputs.join(',')==='import-file,restore-file';
  })()`),'the primary button and explicit restore use separate file pickers');
  await click('#language-toggle');
  const boot = await read();
  await upload(current,true);await confirmOpen();
  assert.deepEqual(await read(),boot,'full restore confirmation does not write');
  assert.match(await evaluate("document.querySelector('#confirm-title').textContent"),/replace.*workspace/i);
  await click('#confirm-yes');await toast('Import complete');
  await oneChange(boot,current,'full restore is one atomic write');

  let base = await read();
  await selectBackup(source);
  const initial = await evaluate(`(() => {
    const el=document.querySelector('${dialog}'),r=el.getBoundingClientRect();
    return {fits:r.left>=0&&r.right<=390&&r.bottom<=innerHeight&&el.scrollWidth<=el.clientWidth,
      selected:el.querySelectorAll('[data-pick-source]:checked').length,
      title:document.activeElement.textContent};
  })()`);
  assert.deepEqual(initial,{fits:true,selected:0,title:'Import workspaces'});
  assert.equal(await evaluate("document.querySelector('#confirm-dialog').open"),false,'defaults to selective import, not full restore');
  await key('Tab',9);
  assert.equal(await evaluate("document.activeElement.closest('[data-import-source]')?.dataset.importSource"),'active-echo');
  await tap(`${row('active-echo')} .import-check`);await pick('active-echo','knowMe');
  assert.deepEqual(await evaluate(`Array.from(document.querySelector(${json(`${row('active-echo')} select`)}).options,o=>[o.value,o.textContent])`),[
    ['','Choose an overwrite target or a new name'], ['overwrite:active-echo','Overwrite · Active · active-echo'],
    ['overwrite:archived-echo','Overwrite · Archived · archived-echo'], ['rename','Create with a different name']
  ]);
  await reviewImport();await error('Choose an existing workspace with the same name');
  assert.deepEqual(await read(),base,'there is no implicit same-name or same-ID overwrite');
  await closeSelection();
  assert.deepEqual(await read(),base,'Escape from selection writes nothing');

  const pickBoth = async()=>{
    await pick('active-echo');await pick('active-echo','knowMe');await destination('active-echo','overwrite:archived-echo');
    await pick('untouched');
    for (const module of IMPORT_MODULES) await pick('untouched',module);
  };
  await selectBackup(source);await pickBoth();
  await destination('untouched','overwrite:archived-echo');
  await reviewImport();await error('Multiple sources would overwrite');
  await destination('untouched','rename');await name('untouched','Fixture Echo');
  await reviewImport();await error('already exists');
  assert.deepEqual(await read(),base,'one conflict rejects the entire selection');
  await name('untouched','  Fixture Echo Copy  ');await reviewImport();await shown(review);
  assert.match(await evaluate("document.querySelector('#customer-import-summary').textContent"),/archived-echo.*Know Me.*Fixture Echo Copy.*Story.*Track.*Know Me.*Wiki.*Architecture/s);
  assert.deepEqual(await read(),base,'reviewing approved selections still writes nothing');
  await closeSelection();
  assert.deepEqual(await read(),base,'Escape from the confirmation stage writes nothing');

  await selectBackup(source);await pickBoth();await destination('untouched','rename');await name('untouched','Fixture Echo Copy');
  await reviewImport();await shown(review);await tap('#customer-import-apply');await toast('Selected workspace modules imported.');
  const imported = (await state()).snapshot, copy = imported.customers.at(-1);
  assert.match(copy.id,/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert(![...current.customers,...source.customers].some(customer=>customer.id===copy.id));
  await oneChange(base,{...current,customers:[current.customers[0],{...current.customers[1],knowMeCards:source.customers[0].knowMeCards},
    current.customers[2],{...source.customers[1],id:copy.id,name:'Fixture Echo Copy'}]},'overwrite and rename save together once, without touching other data');

  await click(`#customer-nav [data-customer="${copy.id}"]`);await shown('#customer-story-tab');
  await click('#architecture-tab');await wait(`${visible('#architecture-host')}&&document.querySelector('#architecture-host .arch-link-list [data-open-link="node"]:not(:disabled)')`);
  await click('#architecture-host .arch-link-list [data-open-link="node"]');
  await wait(`${visible('#wiki-host .wiki-reading')}&&document.querySelector('#wiki-tab').getAttribute('aria-selected')==='true'&&document.querySelector('#wiki-host .wiki-page-heading h2').textContent.trim()==='Incoming copy Event'`);
  const article='#wiki-host .wiki-markdown';
  assert(await evaluate(`${visible(`${article} .wiki-chip[data-kind="node"]`)}&&${visible(`${article} .wiki-chip[data-kind="card"]:not(.is-paused)`)}&&${visible(`${article} .wiki-chip.is-paused .wiki-paused`)}`),'the imported legacy Event opens as a tagged WIKI page with live references');
  await click(`${article} .wiki-chip[data-kind="page"]`);
  await wait(`document.querySelector('#wiki-host .wiki-page-heading h2').textContent.trim()==='Incoming copy Wiki'`);
  await home();
  await undo(await read(),current,'Undo selected workspace import?');

  base = await read();
  await selectBackup(current);await pick('active-echo');await pick('active-echo','knowMe');await destination('active-echo','overwrite:active-echo');
  await reviewImport();await error('unchanged');await closeSelection();
  await selectBackup(legacy);await pick('workspace-first');await pick('workspace-first','track');
  await reviewImport();await error('needs the Story primary');await closeSelection();
  await upload('{"version":0}');await toast('Import failed');
  assert.deepEqual(await read(),base,'no-op, missing primary, and invalid format each leave the snapshot unchanged');

  await selectBackup(legacy);await pick('workspace-first');await pick('workspace-first','story');await pick('workspace-first','track');
  await reviewImport();await shown(review);await click('#customer-import-apply');await toast('Selected workspace modules imported.');
  const legacyNew = (await state()).snapshot.customers.at(-1);
  await oneChange(base,{...current,customers:[...current.customers,{id:legacyNew.id,name:'Fixture Legacy Canvas',graph:validateData(legacy),
    knowMeCards:[],wikiPages:[],architectureDiagrams:[],viewport:DEFAULT_VIEWPORT,viewInitialized:false}]},'legacy file is selectable, not a canvas overwrite by default');
  await undo(await read(),current,'Undo selected workspace import?');

  base = await read();
  await upload(legacy,true);await confirmOpen();
  assert.equal(await evaluate("document.querySelector('#confirm-title').textContent"),'Replace this workspace canvas with a legacy backup?');
  await click('#confirm-no');assert.deepEqual(await read(),base,'cancelling explicit legacy restore writes nothing');
  await upload(legacy,true);await confirmOpen();await click('#confirm-yes');await toast('Import complete');
  await oneChange(base,{...current,view:'customer',customers:current.customers.map((customer,index)=>
    index===0?{...customer,graph:validateData(legacy),viewInitialized:false}:customer)},'explicit legacy restore still replaces only the active canvas');
  await home();
  await undo(await read(),current,'Undo workspace import?');

  base = await read();
  const legacyV2=structuredClone(current);
  delete legacyV2.customers[0].wikiPages;
  legacyV2.customers[0].knowMeCards=source.customers[0].knowMeCards;
  await selectBackup(legacyV2);await pick('active-echo');
  assert.equal(await evaluate("!!document.querySelector('[data-import-source=active-echo] [data-import-module=wiki]')"),false);
  await closeSelection();
  await upload(legacyV2,true);await confirmOpen();await click('#confirm-yes');await toast('Import complete');
  await oneChange(base,{...legacyV2,customers:legacyV2.customers.map((customer,index)=>
    index===0?{...customer,wikiPages:current.customers[0].wikiPages}:customer)},'older v2 restore preserves Wiki by customer ID');
  await undo(await read(),current,'Undo workspace import?');

  const activeId='active-echo', archivedId='archived-echo';
  const restore = async snapshot=>{
    await upload(snapshot,true);await confirmOpen();await click('#confirm-yes');await toast('Import complete');
  };
  const deleteFixtureTrack = async()=>{
    const remove='[data-delete-track="track-live"]';
    await click(`#customer-nav [data-customer="${activeId}"]`);await shown('#customer-story-tab');
    await click('#nodes [data-id="primary"]');await shown('#details-open');await click('#details-open');await shown(remove);
    const before=await read();
    await click(remove);await confirmOpen();await click('#confirm-yes');
    await wait("document.querySelector('#confirm-dialog').open&&document.querySelector('#confirm-title').dataset.i18n==='track.lifecycle.deleteStepTwo'");
    assert.deepEqual(await read(),before,'neither Track confirmation stage writes before the final choice');
    await click('#confirm-yes');
    if(hosted)await expectPutStatus(before.attempts,200);
    await toast('TRACK deleted.');
    const snapshot={...before.snapshot,view:'customer',activeCustomerId:activeId,customers:before.snapshot.customers.map(customer=>
      customer.id!==activeId?customer:{...customer,graph:{...customer.graph,tracks:[],
        nodes:customer.graph.nodes.map(node=>node.id==='primary'?{...node,isProject:false}:node)}})};
    await oneChange(before,snapshot,'permanent deletion removes only the chosen Track in one write');
    await home();
  };
  for(const scope of ['restore','same customer','different customer']){
    const target=scope==='same customer'?activeId:archivedId;
    if(scope==='restore'){
      await restore({...current,customers:current.customers.map(customer=>customer.id!==target?customer:
        {...customer,knowMeCards:source.customers[0].knowMeCards})});
    }else{
      await selectBackup(source);await pick(activeId);await pick(activeId,'knowMe');await destination(activeId,`overwrite:${target}`);
      await reviewImport();await shown(review);await click('#customer-import-apply');await toast('Selected workspace modules imported.');
    }
    await shown('#home-undo-import');
    await deleteFixtureTrack();
    if(scope==='different customer'){
      const before=await read();
      await undo(before,{...before.snapshot,view:'home',customers:before.snapshot.customers.map(customer=>
        customer.id===archivedId?current.customers[1]:customer)},'Undo selected workspace import?');
    }else{
      assert.equal(await evaluate("document.querySelector('#home-undo-import').hidden"),true,
        `${scope} undo cannot bring back the permanently deleted Track`);
    }
    await restore(current);
  }
  console.log('PASS: permanent Track deletion blocks related undo and leaves the other customer’s selective undo usable.');

  base = await read();
  await upload(current,true);await confirmOpen();await click('#confirm-yes');await toast('unchanged');
  assert.deepEqual(await read(),base,'confirming an unchanged full backup does not write');
  const replacement = {...current,activeCustomerId:'untouched',customers:[current.customers[2]]};
  await upload(replacement,true);await confirmOpen();await click('#confirm-yes');await toast('Import complete');
  await oneChange(base,replacement,'only explicit full restore removes unselected customers');
  await undo(await read(),current,'Undo workspace import?');

  const summaryText=()=>evaluate("document.querySelector('#customer-import-summary').textContent.trim()");
  const prepareOverwrite = async()=>{
    await selectBackup(source);await pick('active-echo');await pick('active-echo','knowMe');await destination('active-echo','overwrite:active-echo');
    await reviewImport();await shown(review);
    return summaryText();
  };
  const retainedReview = async summary=>{
    assert(await evaluate(visible(`${dialog}[open] ${review}`)),'failed applying keeps Review visible');
    assert.equal(await summaryText(),summary,'failed applying leaves the review summary unchanged');
    await click(`${review} [data-import-back]`);await shown(`${dialog}[open] ${form}`);
    assert.deepEqual(await evaluate(`(() => {
      const selected=[...document.querySelectorAll('${form} [data-pick-source]:checked')];
      return selected.map(input=>{
        const row=input.closest('[data-import-source]');
        return {source:row.dataset.importSource,target:row.querySelector('select').value,
          modules:[...row.querySelectorAll('[data-import-module]:checked')].map(module=>module.dataset.importModule)};
      });
    })()`),[{source:'active-echo',target:'overwrite:active-echo',modules:['knowMe']}],
    'going back after failed applying keeps the chosen same-name target and only the selected module');
  };
  base = await read();
  const reviewed=await prepareOverwrite();
  await withSaveFailure(async()=>{
    await click('#customer-import-apply');
    if(hosted)await expectPutStatus(base.attempts,503);
    await error(hosted?'this import wasn’t applied':'Fixture quota');
    assert.deepEqual(await read(),{...base,attempts:base.attempts+1},'failed saving leaves the persisted snapshot and revision unchanged');
    assert.equal(await evaluate("document.querySelector('#home-undo-import').hidden"),true,'a failed import never installs undo state');
    await retainedReview(reviewed);
    await closeSelection();
  });
  if (withRevisionConflict) await withRevisionConflict(async secondDevice=>{
    const reviewed=await prepareOverwrite();
    const previous = await read();
    await secondDevice();
    const winner = await read();
    assert.equal(winner.revision,previous.revision+1);
    assert.equal(winner.attempts,previous.attempts,'only the second device has written so far');
    await click('#customer-import-apply');
    await expectPutStatus(winner.attempts,409);
    await error('Changed on another device');
    assert.deepEqual(await read(),{...winner,attempts:winner.attempts+1},'stale revision rejects the whole import');
    await retainedReview(reviewed);
    await closeSelection();
  });
  if (scopedBackup) {
    const sourceId='active-echo', targetId='archived-echo';
    await click(`#customer-nav [data-customer="${sourceId}"]`);await shown('#customer-export');
    const beforeDownload=await read(), saved=beforeDownload.snapshot.customers.find(customer=>customer.id===sourceId);
    const {file,snapshot:downloaded}=await scopedBackup.download();
    assert.deepEqual(downloaded,{version:2,view:'customer',activeCustomerId:sourceId,customers:[saved]},
      'the actual download contains the complete selected record and no other customers');
    assert.deepEqual(await read(),beforeDownload,'downloading a scoped backup makes no writes');

    await home();const beforeImport=await read();
    await scopedBackup.select(file);await shown(`${dialog}[open] ${form}`);
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('${form} [data-import-source]'),row=>row.dataset.importSource)`),
      [sourceId],'the original downloaded file shows only the exported customer in the selection screen');
    assert.equal(await evaluate("document.querySelector('#confirm-dialog').open"),false,'the primary picker does not start a full restore');
    await pick(sourceId);await pick(sourceId,'knowMe');await destination(sourceId,`overwrite:${targetId}`);
    await reviewImport();await shown(review);
    assert.deepEqual(await read(),beforeImport,'selecting and reviewing the downloaded file makes no writes');
    await tap('#customer-import-apply');await toast('Selected workspace modules imported.');
    await oneChange(beforeImport,{...beforeImport.snapshot,customers:beforeImport.snapshot.customers.map(customer=>
      customer.id===targetId?{...customer,knowMeCards:saved.knowMeCards}:customer)},
    'the only write applies Know Me to the chosen matching ID, preserving every other module and customer');
    const beforeWiki=await read();
    await scopedBackup.select(file);await shown(`${dialog}[open] ${form}`);
    await pick(sourceId);await pick(sourceId,'wiki');await destination(sourceId,`overwrite:${targetId}`);
    await reviewImport();
    await wait(`[...document.querySelectorAll('${dialog}[open] [role=alert]')].some(alert=>alert.textContent.includes('could bind to the wrong item (ID person)'))`);
    assert.deepEqual(await read(),beforeWiki,'a Wiki-only overwrite cannot rebind migrated Event links to another customer\'s Story');
    await closeSelection();
    await undo(await read(),beforeImport.snapshot,'Undo selected workspace import?');
    console.log('PASS customer export -> import (390px): actual Edge download, one customer offered, Know Me overwrite, guarded Wiki links and undo.');
  }
  console.log(`PASS customer import (390px, ${hosted?'Hosted PostgreSQL':'local Edge'}): selection and restore, explicit stable IDs, link navigation, single writes, undo and no-write failures.`);
}
