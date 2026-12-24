import coreMessages from './i18n-core.js';
import focusMessages from './focus-messages.js';
import knowMeMessages from './know-me-messages.js';
import accountMessages from './account-messages.js';
import architectureMessages from './architecture-messages.js';
import customerImportMessages from './customer-import-messages.js';
import wikiMessages from './wiki-messages.js';
import shareMessages from './share-messages.js';
import userManagementMessages from './user-management-messages.js';
import homeNoticeMessages from './home-notice-messages.js';

export const LANGUAGE_STORAGE_KEY='udon.language.v1';
const messages={};
for(const dictionary of [focusMessages,coreMessages,knowMeMessages,accountMessages,architectureMessages,customerImportMessages,wikiMessages,shareMessages,userManagementMessages,homeNoticeMessages])for(const [key,value]of Object.entries(dictionary)){
  if(Object.hasOwn(messages,key)&&JSON.stringify(messages[key])!==JSON.stringify(value))throw new Error(`Conflicting UI translation: ${key}`);
  messages[key]=value;
}
const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const listeners=new Set();
let locale='zh',loadError=null;
const languageStorage=()=>typeof window!=='undefined'?globalThis.localStorage:Object.getOwnPropertyDescriptor(globalThis,'localStorage')?.value;
try {
  const raw=languageStorage()?.getItem(LANGUAGE_STORAGE_KEY);
  if(raw!==null&&raw!==undefined){
    const saved=JSON.parse(raw);
    if(!saved||!['zh','en'].includes(saved.locale))throw new Error('Invalid language preference');
    locale=saved.locale;
  }
}catch(error){loadError=error;}

export const getLocale=()=>locale;
export const getLocaleLoadError=()=>loadError;
export function setLocale(next) {
  if(!['zh','en'].includes(next))throw new Error('Unsupported interface language');
  if(next===locale)return false;
  const storage=languageStorage();
  if(storage)storage.setItem(LANGUAGE_STORAGE_KEY,JSON.stringify({locale:next}));
  else if(typeof window!=='undefined')throw new Error('Language preference storage is unavailable');
  locale=next;
  for(const listener of listeners)listener(locale);
  return true;
}
export function subscribe(listener) {
  listeners.add(listener);
  return ()=>listeners.delete(listener);
}
export function t(key,params={}) {
  const entry=messages[key];
  const template=entry&&typeof entry==='object'?entry[locale]:locale==='zh'?key:(entry??(!/\p{Script=Han}/u.test(key)?key:undefined));
  if(template===undefined)throw new Error(`Missing English UI translation: ${key}`);
  return template.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g,(_,name)=>{
    if(!Object.hasOwn(params,name))throw new Error(`Missing UI translation parameter: ${name}`);
    const value=params[name];
    return value&&typeof value==='object'&&Object.hasOwn(value,'key')?t(value.key,value.params||{}):String(value);
  });
}
export function ui(key,params={}) {
  return `<span data-i18n="${escape(key)}" data-i18n-params="${escape(JSON.stringify(params))}">${escape(t(key,params))}</span>`;
}
export function attr(name,key,params={}) {
  if(!['title','placeholder','aria-label'].includes(name))throw new Error('Unsupported translated UI attribute');
  return `${name}="${escape(t(key,params))}" data-i18n-${name}="${escape(key)}" data-i18n-${name}-params="${escape(JSON.stringify(params))}"`;
}
export function setText(element,key,params={}) {
  element.dataset.i18n=key;element.dataset.i18nParams=JSON.stringify(params);
  element.textContent=t(key,params);
}
export function localize(root) {
  const selectors=['data-i18n','data-i18n-title','data-i18n-placeholder','data-i18n-aria-label'];
  const elements=[...(root.matches?.(selectors.map(name=>`[${name}]`).join(','))?[root]:[]),...root.querySelectorAll(selectors.map(name=>`[${name}]`).join(','))];
  for(const element of elements){
    for(const marker of selectors){
      const key=element.getAttribute(marker);
      if(key===null)continue;
      const params=JSON.parse(element.getAttribute(`${marker}-params`)||element.dataset.i18nParams||'{}');
      const value=t(key,params);
      if(marker==='data-i18n'){
        if(element.querySelector('input,textarea,select,[contenteditable="true"]'))throw new Error('A UI text marker must not contain an editor');
        element.textContent=value;
      }else element.setAttribute(marker.slice('data-i18n-'.length),value);
    }
  }
  const document=root.ownerDocument||(root.nodeType===9?root:null);
  if(document)document.documentElement.lang=locale==='zh'?'zh-CN':'en';
}
