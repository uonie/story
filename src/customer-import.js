import { IMPORT_MODULES } from './customer-import-model.js';
import { setText, t, ui } from './i18n.js';

const state = customer => ({key:customer.archived ? 'import.archived' : 'import.active'});
const identity = customer => ({id:customer.id,state:state(customer)});

export function createCustomerImportDialog(app,trigger) {
  const dialog = document.createElement('dialog');
  dialog.id = 'customer-import-dialog';
  dialog.setAttribute('aria-labelledby','customer-import-title');
  dialog.innerHTML = `
    <h3 id="customer-import-title" tabindex="-1"></h3>
    <form id="customer-import-selection">
      <p>${ui('import.selectHelp')}</p><ul id="customer-import-sources"></ul>
      <div class="dialog-actions">
        <button type="button" data-import-cancel>${ui('取消')}</button>
        <button type="submit" class="primary">${ui('import.review')}</button>
      </div>
    </form>
    <section id="customer-import-review" hidden>
      <p>${ui('import.reviewHelp')}</p><ul id="customer-import-summary"></ul>
      <p id="customer-import-saving" role="status" hidden>${ui('import.saving')}</p>
      <div class="dialog-actions">
        <button type="button" data-import-back>${ui('import.back')}</button>
        <button type="button" data-import-cancel>${ui('取消')}</button>
        <button type="button" id="customer-import-apply" class="primary">${ui('import.apply')}</button>
      </div>
    </section>
    <p id="customer-import-error" role="alert" tabindex="-1" hidden></p>`;
  app.append(dialog);
  const query = selector=>dialog.querySelector(selector);
  const heading = query('#customer-import-title'), form = query('form'), sources = query('#customer-import-sources');
  const review = query('#customer-import-review'), summary = query('#customer-import-summary');
  const errorOutput = query('#customer-import-error'), saveStatus = query('#customer-import-saving'), apply = query('#customer-import-apply');
  let busy = false, plan = null, session = null;
  const clearError = ()=>{ errorOutput.hidden = true; errorOutput.textContent = ''; };
  const showError = error=>{
    errorOutput.hidden = false; errorOutput.textContent = error.message; errorOutput.focus();
  };
  const showStage = reviewing=>{
    clearError();
    form.hidden = reviewing; review.hidden = !reviewing;
    setText(heading,reviewing ? 'import.review' : 'import.customers');
    dialog.scrollTop = 0; heading.focus({preventScroll:true});
  };
  query('[data-import-back]').onclick = ()=>{ plan = null; showStage(false); };
  dialog.querySelectorAll('[data-import-cancel]').forEach(button=>button.onclick = ()=>{ if (!busy) dialog.close(); });
  dialog.oncancel = event=>{ if (busy) event.preventDefault(); };
  dialog.onclose = ()=>{
    if (dialog.open) return;
    session = plan = null; sources.replaceChildren(); summary.replaceChildren(); clearError();
    if (!trigger.hidden && !app.inert) trigger.focus({preventScroll:true});
  };
  form.oninput = clearError;
  form.onsubmit = event=>{
    event.preventDefault();
    if (!session || form.hidden) return;
    try {
      const selections = [...sources.children].filter(row=>row.querySelector('[data-pick-source]').checked).map(row=>{
        const value = row.querySelector('select').value;
        const destination = value.startsWith('overwrite:') ? {kind:'overwrite',id:value.slice('overwrite:'.length)}
          : value === 'rename' ? {kind:'new',name:row.querySelector('[data-import-name]').value}
            : value === 'keep' ? {kind:'new'} : null;
        return {sourceId:row.dataset.importSource,modules:[...row.querySelectorAll('[data-import-module]:checked')].map(input=>input.dataset.importModule),destination};
      });
      plan = session.prepare(selections);
      summary.replaceChildren(...plan.review.map(({source,before,after,modules})=>{
        const row = document.createElement('li');
        row.innerHTML = `<strong></strong><small></small><small></small><p>${modules.map(module=>ui(`import.module.${module}`)).join(' · ')}</p>`;
        setText(row.children[0],before ? 'import.reviewOverwrite' : 'import.reviewCreate',{name:after.name});
        setText(row.children[1],'import.customerId',identity(after));
        setText(row.children[2],'import.reviewSource',{name:source.name,id:source.id});
        return row;
      }));
      showStage(true);
    } catch (error) { showError(error); }
  };
  apply.onclick = async ()=>{
    if (!plan || busy) return;
    busy = true; clearError();
    const buttons = review.querySelectorAll('button');
    buttons.forEach(button=>button.disabled = true); saveStatus.hidden = false;
    try { await session.commit(plan); dialog.close(); }
    catch (error) { showError(error); }
    finally {
      busy = false; saveStatus.hidden = true;
      buttons.forEach(button=>button.disabled = false);
    }
  };

  function sourceRow(customer,targets,modules) {
    const row = document.createElement('li');
    row.dataset.importSource = customer.id;
    row.innerHTML = `
      <label class="import-check"><input type="checkbox" data-pick-source><span><strong></strong><small></small></span></label>
      <fieldset class="import-options" hidden disabled>
        <legend>${ui('import.modules',{name:customer.name})}</legend>
        <div class="import-modules">${modules.map(module=>`<label class="import-check"><input type="checkbox" data-import-module="${module}">${ui(`import.module.${module}`)}</label>`).join('')}</div>
        <label>${ui('import.destination')}<select></select></label>
        <small data-import-target hidden></small>
        <label data-import-rename hidden>${ui('工作区名称')}<input data-import-name maxlength="100" autocomplete="off"></label>
      </fieldset>`;
    row.querySelector('strong').textContent = customer.name;
    setText(row.querySelector('small'),'import.customerId',identity(customer));
    const chosen = row.querySelector('[data-pick-source]'), fields = row.querySelector('fieldset');
    const destination = row.querySelector('select'), rename = row.querySelector('[data-import-rename]'), targetLabel = row.querySelector('[data-import-target]');
    const option = (value,key,params)=>{
      const item = document.createElement('option');
      item.value = value; setText(item,key,params); destination.append(item);
    };
    if (targets.length) option('','import.choose');
    else option('keep','import.keepName');
    for (const target of targets) option(`overwrite:${target.id}`,'import.overwriteOption',identity(target));
    option('rename','import.rename');
    chosen.onchange = ()=>{ fields.hidden = fields.disabled = !chosen.checked; };
    destination.onchange = ()=>{
      rename.hidden = destination.value !== 'rename';
      const target = targets.find(item=>destination.value === `overwrite:${item.id}`);
      targetLabel.hidden = !target;
      if (target) setText(targetLabel,'import.customerId',identity(target));
    };
    return row;
  }

  return {
    get open() { return dialog.open; },
    show(config) {
      session = config; plan = null;
      const modules = config.legacy ? IMPORT_MODULES.slice(0,2) : IMPORT_MODULES;
      sources.replaceChildren(...config.source.customers.map(customer=>
        sourceRow(customer,config.current.customers.filter(target=>target.name === customer.name),
          modules.filter(module=>module !== 'wiki' || customer.wikiPages !== undefined))));
      showStage(false); dialog.showModal(); heading.focus({preventScroll:true});
    }
  };
}
