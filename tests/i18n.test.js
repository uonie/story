import test from 'node:test';
import assert from 'node:assert/strict';
import core from '../src/i18n-core.js';
import focus from '../src/focus-messages.js';
import knowMe from '../src/know-me-messages.js';
import architecture from '../src/architecture-messages.js';
import customerImport from '../src/customer-import-messages.js';
import wiki from '../src/wiki-messages.js';
import homeNoticeMessages from '../src/home-notice-messages.js';
import {homeNotice} from '../src/home-notice.js';
import {getLocale,setLocale,t,ui,attr,subscribe,LANGUAGE_STORAGE_KEY} from '../src/i18n.js';

test('both dictionaries preserve every placeholder and agree on shared messages',()=>{
  const messages={};
  for(const dictionary of [focus,core,knowMe,architecture,customerImport,wiki,homeNoticeMessages])for(const [key,value]of Object.entries(dictionary)){
    const parameters=text=>[...text.matchAll(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g)].map(match=>match[1]).sort();
    assert.deepEqual(parameters(typeof value==='object'?value.en:value),parameters(typeof value==='object'?value.zh:key),key);
    if(Object.hasOwn(messages,key))assert.deepEqual(value,messages[key],key);
    messages[key]=value;
  }
});

test('language persistence is separate and quota failure preserves the current locale',()=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),writes=[];
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{setItem:(key,value)=>writes.push([key,JSON.parse(value)])}});
  let calls=0;
  const unsubscribe=subscribe(()=>calls++);
  try {
    assert.equal(getLocale(),'zh');
    assert.equal(setLocale('en'),true);
    assert.deepEqual(writes,[[LANGUAGE_STORAGE_KEY,{locale:'en'}]]);
    assert.equal(setLocale('en'),false);
    assert.equal(calls,1);
    globalThis.localStorage.setItem=()=>{throw new Error('quota');};
    assert.throws(()=>setLocale('zh'),/quota/);
    assert.equal(getLocale(),'en');assert.equal(calls,1);
    assert.throws(()=>setLocale('xx'),/Unsupported/);
    globalThis.localStorage.setItem=()=>{};
    setLocale('zh');
  }finally{
    unsubscribe();
    if(descriptor)Object.defineProperty(globalThis,'localStorage',descriptor);else delete globalThis.localStorage;
  }
});

test('only marked UI text translates and nested UI parameters do not translate user content',()=>{
  try {
    setLocale('en');
    assert.equal(t('工作区故事'),'Story');assert.equal(t('项目'),'Project');
    assert.equal(t('＋ 新增 Sprints'),'+ Tracks');
    assert.equal(t('打开当前工作区项目专注'),'Open TRACK for this workspace');
    assert.equal(t('标题'),'Title');
    assert.equal(t('打开工作区 {name}',{name:'标题 <script>'}),'Open workspace 标题 <script>');
    assert.match(t(' · 项目 · {status}',{status:{key:'已完成'}}),/Completed/);
    assert.match(ui('打开工作区 {name}',{name:'"><script>alert(1)</script>'}),/&lt;script&gt;/);
    assert.doesNotMatch(ui('打开工作区 {name}',{name:'<script>'}),/<script>/);
    assert.match(attr('aria-label','打开工作区 {name}',{name:'"<script>'}),/data-i18n-aria-label-params=/);
    assert.throws(()=>t('打开工作区 {name}'),/Missing UI translation parameter/);
    assert.throws(()=>t('没有登记的界面词条'),/Missing English UI translation/);
    assert.throws(()=>attr('onclick','标题'),/Unsupported/);
  }finally{setLocale('zh');}
  assert.equal(t('工作区故事'),'Story');
  assert.equal(t('打开当前工作区项目专注'),'打开当前工作区事项');
  assert.equal(t('＋ 新增 Sprints'),'＋事项');
});

test('the HOME confidentiality notice is complete in both languages and names the real share buttons',()=>{
  const keys=Object.keys(homeNoticeMessages);
  for(const key of keys){
    assert.match(key,/^home\.notice\./,key);
    assert.ok(homeNoticeMessages[key].zh?.trim()&&homeNoticeMessages[key].en?.trim(),key);
  }
  const html=homeNotice(),used=[...html.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)].map(match=>match[1]);
  for(const key of used.filter(key=>key.startsWith('home.notice.')))assert.ok(keys.includes(key),key);
  for(const key of keys)assert.ok(used.includes(key),`${key} is rendered`);
  assert.match(html,/role="note"/);
  assert.match(html,/home-notice-flow/);
  assert.doesNotMatch(html,/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u,'icons are SVG, not emoji');
  try {
    for(const locale of ['zh','en']){
      setLocale(locale);
      const shared=t('home.notice.sharedText',{share:{key:'share.button'},accept:{key:'share.accept'}});
      assert.ok(shared.includes(t('share.button'))&&shared.includes(t('share.accept')),locale);
    }
  } finally {setLocale('zh');}
});
