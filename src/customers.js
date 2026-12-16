import { STORAGE_KEY, validateData } from './model.js';
import { t } from './i18n.js';
import { validateKnowMeCards } from './know-me-model.js';
import { validateCustomerLogo } from './customer-logo.js';
import { migrateLegacyEvents } from './wiki-migrate.js';
import { validateArchitectureDiagrams } from './architecture-model.js';
import { validateWikiPages } from './wiki-model.js';

export const DEFAULT_VIEWPORT = {x:30,y:30,zoom:0.7};
export const WORKSPACE_BACKUP_LIMIT = 5*1024*1024;
export const WORKSPACE_WRITER_HEADER = 'x-udon-workspace-writer';
export const WORKSPACE_WRITER_VERSION = 'arch-v3';
export const WORKSPACE_OPERATION_HEADER = 'x-udon-workspace-operation';
const graphemes = new Intl.Segmenter();
const emptyGraph = () => ({version:1,nodes:[],edges:[]});
export const emptyWorkspace = () => ({version:2,view:'home',activeCustomerId:null,customers:[]});
export const activeCustomers = ({customers}) => customers.filter(customer=>!customer.archived);
export function normalizeCustomerShortcut(value) {
  if(value===undefined)return '';
  if(typeof value==='string'&&value.length<=32){
    const shortcut=value.trim().normalize('NFC');
    if(!shortcut||(!/[\s\p{Cc}\p{Bidi_Control}]/u.test(shortcut)&&[...graphemes.segment(shortcut)].length===2))return shortcut;
  }
  throw new Error(t('customer.error.shortcut'));
}
export function customerShortcut(customer) {
  return customer.shortcut||[...graphemes.segment(customer.name)].slice(0,2).map(({segment})=>segment).join('');
}
export function migrateWorkspace(raw,options) {
  if(raw?.version!==1)return validateWorkspace(raw,options);
  const graph=validateData(raw);
  const name=graph.nodes.find(n=>n.type==='customer')?.title||'我的工作区';
  return validateWorkspace({version:2,view:'home',activeCustomerId:'workspace-first',customers:[{id:'workspace-first',name,graph,viewport:{...DEFAULT_VIEWPORT},viewInitialized:false}]});
}
export function validateWorkspace(raw,{allowEmpty=true}={}) {
  const fail=message=>{throw new Error(t(message));};
  if(allowEmpty&&raw?.version===2&&raw.view==='home'&&raw.activeCustomerId===null&&Array.isArray(raw.customers)&&!raw.customers.length)return emptyWorkspace();
  if(!raw||raw.version!==2||!Array.isArray(raw.customers)||!raw.customers.length||raw.customers.length>50)fail('工作区格式无效，需要 1–50 个工作区。');
  const ids=new Set();
  const customers=raw.customers.map(c=>{
    c=migrateLegacyEvents(c);
    if(!c||typeof c.id!=='string'||!c.id||c.id.length>100||ids.has(c.id))fail('工作区 ID 为空、重复或无效。');
    ids.add(c.id);
    if(typeof c.name!=='string'||!c.name.trim()||c.name.length>100)fail('工作区名称需为 1–100 个字符。');
    const v=c.viewport;
    if(!v||![v.x,v.y].every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1000000)||typeof v.zoom!=='number'||!Number.isFinite(v.zoom)||v.zoom<0.15||v.zoom>1.8)fail('工作区视口无效。');
    if(c.viewInitialized!==undefined&&typeof c.viewInitialized!=='boolean')fail('工作区视口状态无效。');
    if(c.archived!==undefined&&typeof c.archived!=='boolean')fail('customer.error.archiveFlag');
    const shortcut=normalizeCustomerShortcut(c.shortcut);
    const logo=c.logo===undefined?{}:{logo:validateCustomerLogo(c.logo)};
    return {id:c.id,name:c.name.trim(),...(shortcut&&{shortcut}),graph:validateData(c.graph),knowMeCards:validateKnowMeCards(c.knowMeCards===undefined?[]:c.knowMeCards),
      architectureDiagrams:validateArchitectureDiagrams(c.architectureDiagrams),
      ...(c.wikiPages === undefined ? {} : {wikiPages:validateWikiPages(c.wikiPages)}),
      viewport:{x:v.x,y:v.y,zoom:v.zoom},viewInitialized:c.viewInitialized??true,...(c.archived?{archived:true}:{}),...logo};
  });
  const active=activeCustomers({customers});
  if(!['home','customer'].includes(raw.view)||
      (active.length ? !active.some(c=>c.id===raw.activeCustomerId) : raw.view!=='home'||raw.activeCustomerId!==null))fail('当前工作区或页面无效。');
  return {version:2,view:raw.view,activeCustomerId:raw.activeCustomerId,customers};
}
export function addCustomer(workspace,name,id=crypto.randomUUID()) {
  return validateWorkspace({...workspace,view:'customer',activeCustomerId:id,customers:[...workspace.customers,{id,name,graph:emptyGraph(),wikiPages:[],viewport:{...DEFAULT_VIEWPORT},viewInitialized:false}]});
}
function changeCustomerList(workspace,customers) {
  const active=activeCustomers({customers});
  const keep=active.some(customer=>customer.id===workspace.activeCustomerId);
  return validateWorkspace({...workspace,customers,view:keep?workspace.view:'home',activeCustomerId:keep?workspace.activeCustomerId:active[0]?.id??null});
}
export function setCustomerArchived(workspace,id,archived) {
  const target=workspace.customers.find(customer=>customer.id===id);
  if(!target)throw new Error(t('customer.error.missing'));
  if(typeof archived!=='boolean')throw new Error(t('customer.error.archiveFlag'));
  if(archived===!!target.archived)return workspace;
  return changeCustomerList(workspace,workspace.customers.map(customer=>customer===target?{...customer,archived}:customer));
}
export function removeCustomer(workspace,id) {
  const customers=workspace.customers.filter(customer=>customer.id!==id);
  if(customers.length===workspace.customers.length)throw new Error(t('customer.error.missing'));
  return changeCustomerList(workspace,customers);
}
export function serializeWorkspace(workspace,options) {return JSON.stringify(validateWorkspace(workspace,options),null,2);}
export function serializeCustomerBackup(workspace,id) {
  const customer=workspace?.customers.find(item=>item.id===id&&!item.archived);
  if(!customer)throw new Error(t('customer.error.exportMissing'));
  return serializeWorkspace({version:2,view:'customer',activeCustomerId:id,customers:[customer]});
}
export function persistWorkspace(storage,workspace,{enforceBackupLimit=false,backupLimitMessage='Logo 保存后备份将超过 5 MB。'}={}) {
  const contents=serializeWorkspace(workspace);
  if(enforceBackupLimit&&new TextEncoder().encode(contents).length>WORKSPACE_BACKUP_LIMIT)throw new Error(t(backupLimitMessage));
  storage.setItem(STORAGE_KEY,contents);
}
export function restoreWorkspace(storage) {
  const saved=storage.getItem(STORAGE_KEY);
  return saved===null?null:migrateWorkspace(JSON.parse(saved));
}
