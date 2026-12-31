import { TYPES, RELATIONS, STORAGE_KEY, WIDTH, MIN_WIDTH, NEW_NODE_WIDTH, MAX_WIDTH, GAP, PALETTE, DEFAULT_HIGHLIGHT_COLOR, compactLayout, containmentPath, roundedRelationshipPath, visibleGraph, nodeColors, colorDescendants, commonNodeRelations, directNodeRelations, saveNodeRelation, saveDirectNodeRelation, prepareSelectedNodeUpdate, updateSelectedNodes, deleteSelectedNodes, updateSelectedRelations, prepareSiblingWidthSnap, sortWorkPackages, moveWorkPackage, projectWorkPackages, prepareNodeMove, moveNode, addRelativeNode, validateData, applyBoardMoveDates, listTracks, trackHasContent, trackStoryNeighborIds, setTrackPrimary, deleteTrack, transferTrackLane, assertTrackPrimariesRetained, boardLaneSubtreeIds } from './model.js';
import { DEFAULT_VIEWPORT, migrateWorkspace, validateWorkspace, activeCustomers, addCustomer, customerShortcut, normalizeCustomerShortcut, setCustomerArchived, removeCustomer, serializeWorkspace, serializeCustomerBackup, persistWorkspace, restoreWorkspace, WORKSPACE_BACKUP_LIMIT } from './customers.js';
import { CUSTOMER_LOGO_TYPES, prepareCustomerLogo, checkCustomerLogoPixels } from './customer-logo.js';
import { planCustomerImport, restoreMissingWiki, undoCustomerImport, validateImportWorkspace } from './customer-import-model.js';
import { createCustomerImportDialog } from './customer-import.js';
import { createSeed } from './seed.js';
import { createProjectFocus, groupFocusBoard, focusCardOverdue, focusTrackCounts, summarizeFocusTracks } from './project-focus.js';
import { createKnowMe } from './know-me.js';
import { validateKnowMeCards } from './know-me-model.js';
import { createWikiView } from './wiki.js';
import { validateWikiPages, localWikiDate } from './wiki-model.js';
import { wikiMentionIndex, retargetWikiCards } from './wiki-references.js';
import { createArchitectureView } from './architecture.js';
import { architectureLinkHref, validateArchitectureDiagrams } from './architecture-model.js';
import { t, ui, attr, setText, getLocale, setLocale, subscribe, localize, getLocaleLoadError } from './i18n.js';
import { afterSave, fitSaveTip, placeSaveTip, SAVE_FAILED } from './save-result.js';
import { BUILD_VERSION } from './build-info.js';
import { adaptSharedCustomer } from './shared-adapter.js';
import { appFullscreen, FULLSCREEN_ICON } from './fullscreen.js';
import { homeNotice } from './home-notice.js';
import { MIN_ZOOM, MAX_ZOOM, RAIL_KEY, pinchCamera, railCollapsed } from './touch-gestures.js';
import { bundleRelationshipPaths, routeRearRelationships, placeRelationshipChips, relationshipCollisions } from './relationship-lines.js';

const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => crypto.randomUUID();
const TYPE_ICONS={
  customer:'M4 21V3h16v18M2 21h20M8 7h1m6 0h1M8 11h1m6 0h1M8 15h1m6 0h1M10 21v-3h4v3',
  organization:'M9 2h6v6H9zM3 16h6v6H3zM15 16h6v6h-6zM12 8v4M6 16v-4h12v4',
  person:'M16 7a4 4 0 1 1-8 0a4 4 0 1 1 8 0M4 21v-2a8 8 0 0 1 16 0v2',
  business:'M9 7V4h6v3M4 7h16v13H4zM4 12h16M10 12v3h4v-3',
  service:'M4 3h16v7H4zM4 14h16v7H4zM7 6.5h.1M7 17.5h.1M12 6.5h5M12 17.5h5',
  issue:'M12 3L22 21H2zM12 9v5M12 17h.1',
  solution:'M9 18v-2a6 6 0 1 1 6 0v2M9 18h6M10 22h4'
};
let workspace, data, loadError = '', selected = null, creating = false, parentId = null, sizes = Object.create(null), camera, history = [], query = '', drag = null, saveTimer, skipPointerClick=false, pendingInlinePointer=false, dirty=false, workspaceUndo=null, inlineEdit=null, nodeDraft=null, inspectorHidden=false;
let selectedIds=new Set(),nodeEditor=null,paletteTab='node';
let pendingNodeTrack=null;
const histories=new Map();
const knowMeHistory=new WeakMap();
// Undo of a lane transfer reverses the card links it rewrote, without discarding later WIKI edits.
const wikiRetargets=new WeakMap();
const architectureHistory=new WeakMap();
// Redo stacks belong to the customer's history array, so customer switches, sharing and history resets carry them along.
const redoStacks=new WeakMap();
let historyStepping=false;
function redoStack() {
  if(!redoStacks.has(history))redoStacks.set(history,[]);
  return redoStacks.get(history);
}
const recentProjects=new Map();
const revealedStoryNodes=new Set(),levelFoldedStoryNodes=new Set();
const storyFoldsByCustomer=new Map();
const storyCameras=new Map();
const formDrafts=new Map(),formKeys=new WeakMap(),formBaselines=new WeakMap();
let openProjectId=null,displayGraph,packageNodes=new Map(),packageCreating=null;
let customerDrag=null,suppressCustomerClick=false;
let projectFocus=null,focusReturnState=null;
let lastProjectEdit=null;
// Relationship dashes are 3px on, 3px off; shared runs lock to this period so overlaps stay one dashed line.
const RELATION_DASH_PERIOD=6;
let relationshipLayoutCache=null;
let gestureFrame=null,edgeViews=[],solidEdgesByNode=new Map();
const relationshipLabelBounds=new Map();
let languageLayoutOnly=false;
let restoringDialogFocus=false;
let contentView='story';
let knowMe=null,lastKnowMeEdit=null;
let wikiView=null;
const emptyWiki=Object.freeze([]);
const customerWiki=customer=>customer.wikiPages??emptyWiki;
const wikiField=pages=>pages.length?{wikiPages:pages}:{};
function setCustomerWiki(customer,pages){if(pages.length)customer.wikiPages=pages;else delete customer.wikiPages;}
let architectureView=null;
let renameEdit=null,logoRequest=null;
let sharing=null,navigationIntent=0,renderedRail='',deferredNavigation=null,deferredRunning=false;
const saveSettledWaiters=[];
// Received shares reuse the owner renderers on an in-memory customer; the real workspace waits in shareMode.stash.
let shareMode=null,syncingShare=false;
const SHARE_VIEWS={story:'story',track:'projects',note:'know-me',wiki:'wiki',architecture:'architecture'};
const shareAllows=view=>!shareMode||shareMode.views.includes(view);
const mainTabs=[
  {id:'customer-story-tab',view:'story',panel:'viewport',label:'STORY'},
  {id:'open-projects',view:'projects',panel:'project-focus-host',label:'TRACK',title:'打开当前工作区项目专注'},
  {id:'know-me-tab',view:'know-me',panel:'know-me-host',label:'NOTE'},
  {id:'wiki-tab',view:'wiki',panel:'wiki-host',label:'WIKI'},
  {id:'architecture-tab',view:'architecture',panel:'architecture-host',label:'ARCH'}
];
function storyCollapsed(node,folds=storyFoldsByCustomer.get(workspace.activeCustomerId)) {
  return node.id!==nodeDraft?.revealId&&!revealedStoryNodes.has(node.id)&&(levelFoldedStoryNodes.has(node.id)||(folds?.get(node.id)??node.collapsed));
}
function setStoryFold(id,collapsed) {
  const customerId=workspace.activeCustomerId,folds=storyFoldsByCustomer.get(customerId)||new Map();
  folds.set(id,collapsed);storyFoldsByCustomer.set(customerId,folds);revealedStoryNodes.delete(id);levelFoldedStoryNodes.delete(id);
}
function rebuildProjection() {
  const folds=storyFoldsByCustomer.get(workspace.activeCustomerId);
  const graph=folds?.size||revealedStoryNodes.size||levelFoldedStoryNodes.size||nodeDraft?.revealId?{...data,nodes:data.nodes.map(node=>{
    const collapsed=storyCollapsed(node,folds);
    return collapsed===node.collapsed?node:{...node,collapsed};
  })}:data;
  const projected=projectFocus?{graph,packages:new Map()}:projectWorkPackages(graph,openProjectId);
  displayGraph=projected.graph;
  packageNodes=projected.packages;
}
function packageContext(id,graph=data) {
  const ref=packageNodes.get(id);if(!ref)return null;
  const project=graph.nodes.find(n=>n.id===ref.projectId),item=project?.workPackages.find(p=>p.id===ref.packageId);
  return item?{project,item}:null;
}
const app = document.querySelector('#app');
const hosted = document.querySelector('meta[name=udon-mode][content=hosted]') ?
  await (await import('./hosted.js')).connectHosted(app) : null;
if(hosted)workspace={...hosted.workspace,view:'home'};
else {
  try { workspace = restoreWorkspace(localStorage) || migrateWorkspace(createSeed()); }
  catch (error) { workspace = migrateWorkspace(createSeed()); loadError = t('本机数据读取失败：{error} 原存储未覆盖，请先导出当前演示或导入有效备份。',{error:error.message}); }
}
const currentCustomer=()=>workspace.customers.find(c=>c.id===workspace.activeCustomerId);
function loadCustomer() {
  const customer=currentCustomer();
  data=customer?.graph??{version:1,nodes:[],edges:[]};
  camera=storyCameras.get(customer?.id)??{...DEFAULT_VIEWPORT};
}
loadCustomer();
let storageBlocked = !!loadError, saveFailed = false;
// Banner state: localFailed is a local storage write the browser refused; dragFailed a Story move or resize that was
// rolled back; exportedCopy whether the conflict copy was exported; restorePending step ③ after the reload.
let localFailed = false, dragFailed = false, exportedCopy = false, exportedDraft = '', restorePending = false, retrying = null, writeAttempts = 0;
const RESTORE_UNCONFIRMED='udon:restoreUnconfirmed', AUTO_RETRY_MS=30000;
app.innerHTML = `
  <aside id="workspace-rail" class="rail" ${attr('aria-label','工作区导航')}><img class="rail-logo" src="/src/brand/story.svg" alt="" aria-hidden="true" draggable="false" width="36" height="36"><button id="home-button" class="home-button" type="button" ${attr('title','HOME 概览')} ${attr('aria-label','HOME 概览')}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M3 3h5v5H3zM12 3h5v5h-5zM3 12h5v5H3zM12 12h5v5h-5z"/></svg></button><div id="customer-nav"></div><button id="add-customer" ${attr('title','添加工作区')} ${attr('aria-label','添加工作区')}>＋</button>${hosted?railVersion():`<div class="rail-bottom">${ui('本机')}<br>${ui('数据')}</div>`}</aside>
  <main>
    <header>
      <div class="page-identity"><button id="rail-toggle" type="button" aria-controls="workspace-rail" aria-expanded="true" ${attr('title','收起工作区导航')} ${attr('aria-label','收起工作区导航')}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13"/></svg></button><button id="customer-logo" class="customer-logo-square" type="button" ${attr('title',hosted?'account.logoHint':'选择方形 PNG、JPEG 或 WebP，最大 8 MB 和 4096 像素边长。图片仅保存在本机。')} ${attr('aria-label','设置工作区 Logo')} hidden><img alt="" hidden><span aria-hidden="true">LOGO</span></button>
        ${hosted?'<span id="share-logo" class="customer-logo-square" hidden><img alt=""></span>':''}
        <h1 id="page-title"><span id="workspace-title"></span><button id="rename-customer" ${attr('title','点击修改工作区名称')} ${attr('aria-label','修改工作区名称')}></button></h1>
        <span id="home-confidential" lang="en" hidden>CONFIDENTIAL</span><button id="manage-customer" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="customer-menu" ${attr('title','customer.manage')} ${attr('aria-label','customer.manage')} hidden>⋯</button>
      </div>
      ${hosted?'<span id="share-readonly" class="share-pill" hidden></span>':''}
      <div class="header-actions">
        <span id="save-state" role="status" tabindex="0" hidden><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><path data-save-icon="saved" d="m6.8 10.1 2.2 2.2 4.2-4.4"/><path data-save-icon="saving" d="M10 6.4V10l2.4 1.5"/><path data-save-icon="draft" d="m7.4 11.6-.5 1.5 1.6-.4 3.8-3.8-1.1-1.1z"/><path data-save-icon="error" d="M10 6.6v3.7m0 2.6v.1"/></svg><span class="save-state-message"></span></span>
        <button id="language-toggle" ${attr('title','切换界面语言')} ${attr('aria-label','切换界面语言')} hidden>EN / 中</button><button id="export" ${attr('aria-label','home.exportLabel')}>${ui('home.export')}</button><button id="import" ${attr('aria-label','import.customers')}>${ui('导入')}</button><input id="import-file" type="file" accept=".json,application/json" hidden>
        ${hosted?`<button id="share-invitations" type="button" aria-haspopup="dialog" aria-controls="customer-sharing" hidden></button><button id="share-leave" type="button" aria-haspopup="dialog" aria-controls="customer-sharing" hidden>${ui('share.leave')}</button>
          <button id="account-admin" hidden>${ui('account.userManagement')}<span class="user-management-badge" hidden></span></button>`:''}
        ${hosted?`<button id="customer-share" type="button" aria-haspopup="dialog" aria-controls="customer-sharing" hidden></button>`:''}<button id="customer-export" type="button" ${attr('aria-label','customer.exportLabel')} hidden>${ui('customer.export')}</button>${hosted?'<button id="account-logout" type="button"></button>':''}
      </div>
    </header>
    <div class="main-tabs color-tabs" role="tablist" ${attr('aria-label','个人工作台')} hidden>${mainTabs.map(({id,panel,label,title,inDesign})=>`<button id="${id}" role="tab" aria-selected="false" aria-controls="${panel}" tabindex="-1" ${title?attr('title',title):''}><span lang="en">${label}</span>${inDesign?'<small class="tab-design" lang="en">(in-design)</small>':''}</button>`).join('')}</div>
    <div id="save-banner" class="save-banner" role="alert" hidden></div>
    <div class="view-content">${hosted?'<p id="share-loading" class="share-loading" role="status" hidden></p>':''}<div id="home-page">
      ${hosted?homeNotice():''}
      <section class="home-overview" aria-labelledby="home-overview-title"><h2 id="home-overview-title">${ui('home.overview')}</h2><p>${ui('home.dashboard.scope')}</p><div id="home-workspace-summary" role="group" ${attr('aria-label','home.summary')}></div></section>
      <div class="home-actions">
        <button id="restore-backup" type="button" aria-haspopup="dialog" aria-controls="confirm-dialog">${ui('import.restore')}</button><input id="restore-file" type="file" accept=".json,application/json" hidden>
        <button id="home-undo-import" type="button" hidden>${ui('customer.undoImport')}</button>
        <button id="customer-archive" type="button" aria-haspopup="dialog" aria-controls="customer-manager">${ui('customer.archiveList')}</button>
      </div>
    </div>
    <section class="workspace view-frame"><div class="canvas-header"><div class="tabs"><span class="subtle">${ui('业务 × 人员 × 进展')}</span></div><div class="toolbar"><span class="search-box"><input id="search" ${attr('aria-label','搜索节点')} ${attr('placeholder','搜索标题、内容、负责人')}><button type="button" class="search-clear" ${attr('aria-label','清空搜索')} ${attr('title','清空搜索 (Esc)')}>×</button></span><button id="icon-toggle" aria-pressed="true" ${attr('title','显示或隐藏节点类型图标')}>${ui('图标')}</button><button id="undo" ${attr('title','撤销最近一次操作')}>${ui('↶ 撤销')}</button><button id="redo" ${attr('title','没有可重做的操作')} disabled>${ui('↷ 重做')}</button><button id="add" class="primary">${ui('＋ 新建节点')}</button><button id="story-fullscreen" class="fullscreen-toggle" type="button" aria-pressed="false" ${attr('title','全屏')} ${attr('aria-label','全屏')}>${FULLSCREEN_ICON}</button></div></div>
    <div class="work-area"><div id="viewport" ${attr('aria-label','工作区故事')}><div id="world"><svg id="edges" aria-hidden="true"></svg><div id="nodes"></div><div id="drop-marker" hidden></div></div><div id="drop-message" role="status" hidden></div><div id="empty-search" hidden>${ui('未找到匹配节点')}</div><div class="canvas-bottom"><span class="graph-count-float">${hosted?'':`<span class="local-first-dot" role="img" ${attr('title','◉ 本地优先 · 无账号 · 不上传数据')} ${attr('aria-label','◉ 本地优先 · 无账号 · 不上传数据')}>◉</span>`}<span id="graph-count"></span></span><div class="zoom-tools workspace-controls" role="group" ${attr('aria-label','customer.canvasControls')}><button id="zoom-out" ${attr('aria-label','缩小')}>−</button><span id="zoom-label"></span><button id="zoom-in" ${attr('aria-label','放大')}>＋</button><button id="zoom-reset" ${attr('aria-label','恢复100%缩放')}>100%</button><button id="fit">${ui('适应画布')}</button><button id="background-toggle" aria-expanded="false" aria-controls="background-menu">${ui('背景 ▾')}</button><div id="background-menu" role="group" ${attr('aria-label','画布背景')} hidden>${[['white','纯白'],['dots','浅底斑点'],['gray','浅灰']].map(([value,label])=>`<button data-background="${value}" aria-pressed="false"><span class="background-preview bg-${value}" aria-hidden="true"></span>${ui(label)}<span class="background-check">✓</span></button>`).join('')}</div></div></div></div><aside id="inspector"></aside></div></section><section id="project-focus-host" class="view-frame" role="tabpanel" aria-labelledby="open-projects" hidden></section><section id="know-me-host" class="view-frame" role="tabpanel" aria-labelledby="know-me-tab" hidden></section>
    <section id="wiki-host" class="view-frame" role="tabpanel" aria-labelledby="wiki-tab" hidden></section><section id="architecture-host" class="view-frame" role="tabpanel" aria-labelledby="architecture-tab" hidden></section></div>
  </main><div id="toast" role="status" hidden></div><dialog id="confirm-dialog"><h3 id="confirm-title"></h3><p id="confirm-body"></p><div class="dialog-actions"><button id="confirm-no">${ui('取消')}</button><button id="confirm-yes" class="danger">${ui('确认')}</button></div></dialog><dialog id="customer-dialog"><form id="customer-form"><h3 id="customer-dialog-title"></h3><label>${ui('工作区名称')}<input id="customer-name" maxlength="100" required autocomplete="off"></label><p id="customer-dialog-note"></p><div class="dialog-actions"><button type="button" id="customer-cancel">${ui('取消')}</button><button type="submit" class="primary">${ui('保存')}</button></div></form></dialog>
  <div id="customer-menu" class="customer-menu" role="menu" aria-labelledby="manage-customer" hidden>
    <button type="button" role="menuitem" tabindex="-1" data-menu-action="shortcut" aria-haspopup="dialog" aria-controls="customer-shortcut-dialog">${ui('customer.menuShortcut')}</button>
    <button type="button" role="menuitem" tabindex="-1" data-menu-action="remove-logo">${ui('customer.removeLogo')}</button>
    <div role="separator"></div>
    <button type="button" role="menuitem" tabindex="-1" data-menu-action="archive"><span>${ui('customer.archiveCustomer')}</span><small class="share-warning" hidden>${ui('share.archiveNotice')}</small></button>
    <button type="button" role="menuitem" tabindex="-1" class="text-danger" data-menu-action="delete" aria-haspopup="dialog" aria-controls="customer-delete-dialog">${ui('customer.deleteMenu')}</button>
  </div>
  <input id="customer-logo-file" type="file" accept="${CUSTOMER_LOGO_TYPES}" hidden>
  <dialog id="customer-manager" class="customer-management-dialog" aria-labelledby="customer-manager-title">
    <h3 id="customer-manager-title">${ui('customer.archiveList')}</h3>
    <div id="customer-manager-list"></div><p id="customer-manager-error" role="alert" hidden></p>
    <form method="dialog" class="dialog-actions"><button id="close-customer-manager" autofocus>${ui('account.close')}</button></form>
  </dialog>
  <dialog id="customer-shortcut-dialog" class="customer-management-dialog" aria-labelledby="customer-shortcut-title">
    <form id="customer-shortcut-form"><h3 id="customer-shortcut-title">${ui('customer.shortcut')}</h3>
      <label>${ui('customer.shortcut')}<input id="customer-shortcut" name="shortcut" maxlength="32" aria-describedby="customer-shortcut-hint customer-shortcut-error" autocomplete="off"></label>
      <p id="customer-shortcut-hint">${ui('customer.shortcutHint')}</p><p id="customer-shortcut-error" role="alert" hidden></p>
      <div class="dialog-actions"><button type="button" id="cancel-customer-shortcut">${ui('取消')}</button><button type="submit" class="primary" id="save-customer-shortcut">${ui('保存')}</button></div>
    </form>
  </dialog>
  <dialog id="customer-delete-dialog" class="customer-management-dialog" aria-labelledby="customer-delete-title" aria-describedby="customer-delete-warning">
    <form id="customer-delete-form"><h3 id="customer-delete-title">${ui('customer.deleteTitle')}</h3>
      <p id="customer-delete-warning"></p>
      <label><span id="customer-delete-instructions">${ui('customer.deleteConfirmLabel')}</span><input id="customer-delete-name" maxlength="100" autocomplete="off" required></label>
      <p id="customer-delete-error" role="alert" hidden></p>
      <div class="dialog-actions"><button type="button" id="cancel-customer-delete">${ui('取消')}</button><button type="submit" class="danger" id="confirm-customer-delete" disabled>${ui('customer.deletePermanent')}</button></div>
    </form>
  </dialog>`;
const $ = selector => document.querySelector(selector);
if(hosted){
  app.insertAdjacentHTML('beforeend',`<dialog id="approval-dialog" class="account-dialog user-management" aria-labelledby="approval-title">
    <h2 id="approval-title">${ui('account.userManagement')}</h2><p data-user-status role="status"></p>
    <section data-users><div class="user-management-toolbar" data-user-toolbar><input type="search" data-user-search maxlength="64" autocomplete="off" spellcheck="false" ${attr('placeholder','account.users.search')} ${attr('aria-label','account.users.search')}>
      <div class="user-management-filters" role="group" ${attr('aria-label','account.users.filter')}><button type="button" data-user-filter="all" aria-pressed="true">${ui('account.users.filter.all')}</button><button type="button" data-user-filter="pending" aria-pressed="false">${ui('account.users.filter.pending')}<span data-user-pending-count hidden></span></button><button type="button" data-user-filter="disabled" aria-pressed="false">${ui('account.users.filter.disabled')}</button><button type="button" data-user-filter="admin" aria-pressed="false">${ui('account.users.filter.admin')}</button></div></div>
      <div class="user-management-scroll" data-user-scroll><div class="user-management-head" aria-hidden="true"><span>${ui('account.users.username')}</span><span>${ui('account.users.remark')}</span><span>${ui('account.users.role')}</span><span>${ui('account.users.status')}</span><span class="user-head-count" ${attr('title','account.users.workspaces')}>${ui('account.users.workspaces')}</span><span class="user-head-count">TRACK</span><span class="user-head-count">NOTE</span><span class="user-head-count">WIKI</span><span class="user-head-count">ARCH</span><span class="user-head-count" ${attr('title','account.users.sharedIn')}>${ui('account.users.sharedIn')}</span><span class="user-head-counts">${ui('account.users.counts')}</span><span>${ui('account.users.joined')}</span><span>${ui('account.users.actions')}</span></div>
      <ul class="user-management-list"></ul><p class="user-management-more" data-user-more hidden></p><div data-user-sentinel></div></div></section>
    <section data-user-delete hidden><h3></h3><div data-user-delete-first><p>${ui('account.management.deletePrompt')}</p>
      <button type="button" data-user-continue>${ui('account.management.continue')}</button></div>
      <form data-user-delete-final hidden><label><span data-user-confirm-label></span><input name="username" maxlength="64" required autocomplete="off" spellcheck="false"></label>
      <button type="submit" class="danger" disabled>${ui('account.management.deleteFinal')}</button></form></section>
    <form method="dialog" class="dialog-actions"><button type="button" data-user-delete-cancel hidden>${ui('取消')}</button>
      <button type="button" data-approval-refresh>${ui('account.management.refresh')}</button><button data-user-close>${ui('account.close')}</button></form></dialog>`);
}
const viewport = $('#viewport');
const nodeLayer = $('#nodes'), edgeLayer = $('#edges'), world = $('#world'), zoomLabel = $('#zoom-label');
const dropMarker=$('#drop-marker'),dropMessage=$('#drop-message');
viewport.tabIndex=0;
viewport.setAttribute('role','region');
viewport.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown ArrowLeft ArrowRight Delete');
function notify(message, error = false) {
  const toast = $('#toast'); toast.textContent = message; toast.className = error ? 'error' : ''; toast.hidden = false;
  clearTimeout(notify.timer); notify.timer = setTimeout(() => { toast.hidden = true; }, error ? 10000 : 4000);
}
let background='dots',knowMeBackground='matrix',showIcons=true,appearanceError='';
try {
  const saved=localStorage.getItem('udon.appearance.v1');
  if(saved!==null){
    const appearance=JSON.parse(saved),value=appearance?.background;
    if(!['white','dots','gray'].includes(value))throw new Error(t('背景选项无效'));
    if(appearance.icons!==undefined&&typeof appearance.icons!=='boolean')throw new Error(t('图标选项无效'));
    if(appearance.knowMeBackground!==undefined&&!['matrix','white','dots','gray'].includes(appearance.knowMeBackground))throw new Error(t('背景选项无效'));
    background=value;showIcons=appearance.icons??true;knowMeBackground=appearance.knowMeBackground??'matrix';
  }
}catch(error){appearanceError=t('显示偏好读取失败：{error}，暂用默认斑点背景；可重新选择。',{error:error.message});}
function applyBackground() {
  viewport.dataset.background=background;
  $('#icon-toggle').setAttribute('aria-pressed',String(showIcons));
  document.querySelectorAll('[data-background]').forEach(button=>{if(button.matches('button'))button.setAttribute('aria-pressed',String(button.dataset.background===background));});
}
applyBackground();
function storeAppearance(value,label) {
  try {localStorage.setItem('udon.appearance.v1',JSON.stringify({background,icons:showIcons,knowMeBackground,...value}));return true;}
  catch(error){notify(t('{label}保存失败：{error}，原设置未更改。',{label:t(label),error:error.message}),true);return false;}
}
function saveKnowMeBackground(value) {
  if(!['matrix','white','dots','gray'].includes(value)){notify(t('背景选项无效'),true);return false;}
  if(value===knowMeBackground)return true;
  if(!storeAppearance({knowMeBackground:value},'背景设置'))return false;
  knowMeBackground=value;return true;
}
$('#icon-toggle').onclick=()=>{
  if(storeAppearance({background,icons:!showIcons},'图标设置')){showIcons=!showIcons;applyBackground();render(false,false,false);}
};
function closeBackground() {$('#background-menu').hidden=true;$('#background-toggle').setAttribute('aria-expanded','false');}
$('#background-toggle').onclick=()=>{const menu=$('#background-menu');menu.hidden=!menu.hidden;$('#background-toggle').setAttribute('aria-expanded',String(!menu.hidden));};
$('#background-menu').onclick=event=>{
  const button=event.target.closest('button[data-background]');if(!button)return;
  if(storeAppearance({background:button.dataset.background,icons:showIcons},'背景设置')){background=button.dataset.background;applyBackground();closeBackground();}
};
document.addEventListener('click',event=>{if(!event.target.closest('.zoom-tools'))closeBackground();});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!$('#background-menu').hidden){event.preventDefault();closeBackground();$('#background-toggle').focus();}});
function syncCustomer() {const customer=currentCustomer();if(customer)customer.graph=nodeDraft?.before||data;}
function writeWorkspace(next,options,complete,failed) {
  if(shareMode)return false;
  let result;writeAttempts++;
  try {
    // After a failed write the next one resends through retrySave, which first checks whether a timed-out PUT landed.
    if(hosted)result=(hosted.recovery()||hosted.uncertain)&&!hosted.conflict?hosted.retrySave(next,options):hosted.save(next,options);
    else {persistWorkspace(localStorage,next,options);localFailed=false;}
  }catch(error){if(!hosted&&error instanceof DOMException)localFailed=true;return failed(error);}
  return afterSave(result,complete,failed);
}
function setSaveStatus(key,state) {
  const status=$('#save-state'),message=status.querySelector('.save-state-message');
  if(message.dataset.i18n!==key)setText(message,key);
  if(status.dataset.state!==state)status.dataset.state=state;
  const hidden=!!sharing?.selection||workspace.view==='home'&&state==='saved';
  if(status.hidden!==hidden)status.hidden=hidden;
  if(status.dataset.fitTip===undefined)fitSaveTip(status);
  placeSaveTip(status);
  if(!hosted)renderSaveBanner();
}
// The local build's single wording for a write that did not land.
const localFailKey=()=>localFailed?'save.local.chip':SAVE_FAILED;
function updateHostedStatus() {
  const recovery=hosted.recovery();
  if(pendingNodeTrack||hosted.saving)setSaveStatus('account.saving','saving');
  else if(hosted.conflict||saveFailed||recovery)setSaveStatus(hosted.conflict?'account.conflict':'account.notSaved','error');
  else if(dirty||inlineChanged()||architectureView?.hasDraft()||wikiView?.hasDraft())setSaveStatus('account.draft','draft');
  else setSaveStatus(hosted.hasSaved?'account.saved':'account.ready','saved');
  renderSaveBanner();
  setHidden($('#account-admin'),!!sharing?.selection||workspace.view!=='home'||!hosted.isAdmin);
  app.setAttribute('aria-busy',String(hosted.saving));
  settleSaveWaiters();
}
function snapshotForm(form) {return Object.fromEntries([...form.elements].filter(el=>el.name).map(el=>[el.name,el.type==='checkbox'?el.checked:el.value]));}
function updateDraftState() {
  dirty=[...formDrafts.values()].some(d=>d.customerId===workspace.activeCustomerId);
  if(hosted){updateHostedStatus();return;}
  if(!saveFailed&&!storageBlocked){
    if(contentView==='architecture'&&architectureView?.hasDraft())setSaveStatus('architecture.unsaved','draft');
    else if(contentView==='wiki'&&wikiView?.hasDraft())setSaveStatus('wiki.changed','draft');
    else if(dirty||inlineChanged())setSaveStatus('● 正文已保存 · 有未提交编辑','draft');
    else setSaveStatus('● 已保存到本机','saved');
  }
  renderSaveBanner();
}
function bannerState() {
  if(shareMode||sharing?.selection)return null;
  if(hosted){
    if(hosted.blocked)return null;
    if(hosted.conflict)return 'conflict';
    if(restorePending)return 'restore';
  }
  if(contentView==='wiki'&&wikiView?.saveFailed())return 'wiki';
  if(hosted&&(saveFailed||hosted.recovery()||retrying))return 'retry';
  if(!hosted&&localFailed)return 'local';
  if(dragFailed)return 'drag';
  return null;
}
let closeSwitchPrompt=null;
function renderSaveBanner() {
  const banner=$('#save-banner');if(!banner)return;
  const state=bannerState(),busy=!!(retrying||hosted?.saving);
  if(state!=='retry')closeSwitchPrompt?.();
  if(banner.dataset.state===(state||'')&&banner.dataset.busy===String(busy)&&banner.dataset.locale===getLocale())return;
  banner.dataset.state=state||'';banner.dataset.busy=String(busy);banner.dataset.locale=getLocale();
  banner.classList.toggle('info',state==='drag');
  if(!state){banner.hidden=true;banner.replaceChildren();return;}
  const button=(key,action,className='')=>`<button type="button" data-save-action="${action}"${className?` class="${className}"`:''}>${esc(t(key))}</button>`;
  const text=(lead,body,sub)=>`<span class="msg"><b>${esc(t(lead))}</b>${body?` ${esc(t(body))}`:''}${sub?`<span class="sub">${esc(t(sub))}</span>`:''}</span>`;
  banner.innerHTML=state==='conflict'?text('save.conflict.lead','save.conflict.body')+button('save.conflict.export','export','red')+button('save.conflict.reload','reload')+button('save.conflict.restore','restore')
    :state==='restore'?text('save.conflict.lead','save.conflict.body','save.conflict.restoreHint')+button('save.conflict.restore','pick','red')+button('save.dismiss','forget')
    :state==='wiki'?text('save.wiki.lead','save.wiki.body')+button('save.wiki.save','wiki','red')
    :state==='retry'?text('save.banner.lead','save.banner.body',busy?'save.banner.retrying':'save.banner.sub')+button('save.retry','retry','red')
    :state==='drag'?text('save.drag.lead','save.drag.body')+button('save.dismiss','dismiss')
    :text('save.local.lead','save.local.body')+button('save.local.export','backup','red');
  if(state==='retry')banner.querySelector('[data-save-action="retry"]').disabled=busy;
  banner.hidden=false;
}
function captureForm(form) {
  const key=formKeys.get(form);if(!key)return;
  if(form.matches('.package-form'))form.elements.endDate.min=form.elements.date.value||'0001-01-01';
  const fields=snapshotForm(form),baseline=formBaselines.get(form);
  // The Track preview is acknowledged independently, not stored as a form draft.
  if(form.dataset.nodeId)fields.isProject=baseline.isProject;
  if(JSON.stringify(fields)===JSON.stringify(baseline))formDrafts.delete(key);
  else formDrafts.set(key,{customerId:workspace.activeCustomerId,fields,baseline:{...baseline}});
  updateDraftState();
}
function discardCustomerDrafts(id=workspace.activeCustomerId) {
  for(const [key,draft]of formDrafts)if(draft.customerId===id)formDrafts.delete(key);
  updateDraftState();
}
function discardEntityDrafts(nodeId,packageId=undefined) {
  for(const key of formDrafts.keys()){
    const [customer,kind,node,form,pkg]=JSON.parse(key);
    if(customer===workspace.activeCustomerId&&kind==='node'&&node===nodeId&&(packageId===undefined||form==='package'&&pkg===packageId))formDrafts.delete(key);
  }
}
function initializeInspectorDrafts(root=$('#inspector')) {
  root.querySelectorAll('form').forEach(form=>{
    const key=JSON.stringify([workspace.activeCustomerId,creating?'new':'node',form.dataset.projectId||(creating?parentId:selected),form.id||'package',form.dataset.packageId||form.dataset.draftParent||'']);
    formKeys.set(form,key);formBaselines.set(form,snapshotForm(form));
    const draft=formDrafts.get(key);
    if(draft){
      for(const [name,value]of Object.entries(draft.fields)){
        if(draft.baseline&&value===draft.baseline[name])continue;
        const el=form.elements.namedItem(name);if(el){if(el.type==='checkbox')el.checked=value;else el.value=value;}
      }
      if(form.matches('.package-form'))form.closest('details')?.setAttribute('open','');
      if(form.id==='edge-form'&&form.elements.edgeId.value)setText(form.querySelector('button'),'保存关联');
      form.querySelectorAll('.color-picker').forEach(picker=>{
        const value=form.elements[picker.dataset.picker].value;
        updateColorPicker(picker,value);
      });
    }
    if(form.id==='node-form')updateTypeButtons(form);
    if(form.matches('.package-form'))form.elements.endDate.min=form.elements.date.value||'0001-01-01';
  });
  updateDraftState();
}
function commitForm(form,next) {
  const key=formKeys.get(form),draft=formDrafts.get(key);formDrafts.delete(key);
  return afterSave(commit(next),saved=>{
    if(saved)return true;
    if(draft)formDrafts.set(key,draft);updateDraftState();return false;
  });
}
// Header paints run on every share poll; write only what changed so an idle poll leaves the header subtree untouched.
function setHidden(element,hidden) {if(element.hidden!==hidden)element.hidden=hidden;}
function setAttr(element,name,value) {
  if(value==null){if(element.hasAttribute(name))element.removeAttribute(name);}
  else if(element.getAttribute(name)!==value)element.setAttribute(name,value);
}
function paintText(element,key,params={},text=t(key,params)) {
  const json=JSON.stringify(params);
  if(element.dataset.i18n!==key)element.dataset.i18n=key;
  if(element.dataset.i18nParams!==json)element.dataset.i18nParams=json;
  if(element.textContent!==text)element.textContent=text;
}
function paintShareButton() {
  const button=$('#customer-share');
  if(!button)return;
  const shared=sharing?.selection,home=!shared&&workspace.view==='home',customer=!shared&&!home?currentCustomer():null,id=customer&&!customer.archived?customer.id:null;
  const count=id?sharing?.count(id)??0:0,customers=home?sharing?.customers().length??0:0;
  setHidden(button,!id&&!customers);
  paintText(button,home?'share.center':count?'share.buttonCount':'share.button',{count});
  setAttr(button,'aria-label',t(home?'share.centerLabel':count?'share.buttonCountLabel':'share.buttonLabel',{count}));
  setAttr(button,'title',count?t('share.buttonTitle',{names:sharing.names(id).join(', ')}):null);
}
function renderNavigation() {
  if(syncShareMode())return;
  syncCustomer();
  const shared=sharing?.selection,home=!shared&&workspace.view==='home',own=!shared&&!home;
  const ready=!!shareMode?.key&&!shareMode.empty,visible=own||ready;
  const customers=activeCustomers(realWorkspace());
  document.body.classList.toggle('customer-mode',!home);
  document.body.classList.toggle('share-readonly',!!shareMode);
  setHidden($('#export'),!home);setHidden($('#import'),!home);
  setHidden($('#customer-export'),!own);
  setHidden($('#home-confidential'),!home);
  if(hosted){
    setHidden($('#share-readonly'),!shared);
    paintShareButton();
    updateHostedStatus();
    const loading=$('#share-loading');
    loading.hidden=!shared||ready;
    if(!loading.hidden)loading.textContent=shareMode?.empty?t('share.unavailable'):t('share.loading');
  }
  $('#home-page').hidden=!home;$('.main-tabs').hidden=!visible;$('.workspace').hidden=!visible||contentView!=='story';
  $('#home-undo-import').hidden=!home||!workspaceUndo;
  for(const {id,view,panel} of mainTabs){
    $(`#${id}`).hidden=!shareAllows(view);
    if(view!=='story')$(`#${panel}`).hidden=!visible||contentView!==view;
  }
  paintText($('#workspace-title'),home?'Story':'',{},shared?shared.name:home?t('Story'):'');
  const renameButton=$('#rename-customer'),renameText=own?currentCustomer().name:'';
  if(renameButton.textContent!==renameText)renameButton.textContent=renameText;
  if(!own){cancelInlineRename();closeCustomerMenu();}
  setHidden(renameButton,!own||!!renameEdit);
  setHidden($('#manage-customer'),!own);
  const logoButton=$('#customer-logo');
  setHidden(logoButton,!own);
  paintCustomerLogo(logoButton,own?currentCustomer().logo:null);
  const languageButton=$('#language-toggle'),english=getLocale()==='en',languageLabel=english?'切换为中文':'切换为英文';
  setHidden(languageButton,!home);setAttr(languageButton,'aria-pressed',String(english));
  for(const attribute of ['title','aria-label']){setAttr(languageButton,attribute,t(languageLabel));setAttr(languageButton,`data-i18n-${attribute}`,languageLabel);}
  languageButton.querySelectorAll('[lang]').forEach(label=>label.classList.toggle('selected-language',(label.lang==='en')===english));
  $('#home-button').setAttribute('aria-current',home?'page':'false');
  updateMainTabs();
  if(home)renderHomeSummary(customers,customers.flatMap(customer=>listTracks(customer.graph)));
  renderCustomerRail(customers);
  if(!visible||!['story','architecture'].includes(contentView))appFullscreen().exit();
}
function railVersion() {
  const [date,time]=/^\d{12}$/.test(BUILD_VERSION)?[BUILD_VERSION.slice(0,6),BUILD_VERSION.slice(6)]:['------','------'];
  return `<div class="rail-bottom rail-version" lang="en" title="VER. ${date} ${time}" aria-label="VER. ${date} ${time}"><span>VER.</span><span>${date}</span><span>${time}</span></div>`;
}
function realWorkspace() {return shareMode?.stash.workspace??workspace;}
function renderCustomerRail(customers=activeCustomers(realWorkspace())) {
  const shared=sharing?.selection, nav=$('#customer-nav');
  const buttons=customers.map(c=>{
    const marked=sharing?.owns(c.id,true);
    return icon(`data-customer="${esc(c.id)}"`,c,marked,marked?'share.openOwned':'打开工作区 {name}',!shared&&!shareMode&&workspace.view==='customer'&&c.id===workspace.activeCustomerId);
  });
  for(const received of sharing?.received??[])if(received.status==='accepted'){
    buttons.push(icon(`data-received="${esc(received.shareId)}"`,received,true,'share.openReceived',shared?.shareId===received.shareId));
  }
  const markup=buttons.join('');
  if(markup===renderedRail||customerDrag?.moved)return;
  const focus=document.activeElement?.closest('#customer-nav button'),key=focus?.dataset.customer??focus?.dataset.received;
  renderedRail=markup;
  const next=document.createElement('template');next.innerHTML=markup;
  const keyOf=button=>button.dataset.customer?`c:${button.dataset.customer}`:`r:${button.dataset.received}`;
  const current=[...nav.children],fresh=[...next.content.children];
  // Patch buttons in place when the set is unchanged so a press that blurs an inline rename still lands its click.
  if(current.length===fresh.length&&current.every((button,i)=>keyOf(button)===keyOf(fresh[i]))){
    current.forEach((button,i)=>{
      for(const name of button.getAttributeNames())if(!fresh[i].hasAttribute(name))button.removeAttribute(name);
      for(const name of fresh[i].getAttributeNames())button.setAttribute(name,fresh[i].getAttribute(name));
      if(button.innerHTML!==fresh[i].innerHTML)button.innerHTML=fresh[i].innerHTML;
    });
    return;
  }
  nav.replaceChildren(...fresh);
  if(key)nav.querySelector(`[${focus.dataset.customer?'data-customer':'data-received'}="${CSS.escape(key)}"]`)?.focus({preventScroll:true});
  function icon(binding,record,marked,label,selected) {
    return `<button type="button" ${binding} ${marked?'data-shared':''} class="customer-icon" ${attr('aria-label',label,{name:record.name,...(record.owner&&{owner:record.owner})})}
      aria-current="${selected?'page':'false'}"><span class="customer-icon-dot" aria-hidden="true"></span><span class="customer-icon-shortcut" aria-hidden="true">${esc(customerShortcut(record))}</span></button>`;
  }
}
function renderHomeSummary(customers,activeTracks) {
  const {tracks,total,columns}=summarizeFocusTracks(activeTracks.map(({board})=>focusTrackCounts(board)));
  const today=localWikiDate();
  const overdue=activeTracks.reduce((count,{board})=>count+board.workPackages.filter(item=>focusCardOverdue(item,today)).length,0);
  const notes=customers.reduce((count,customer)=>count+customer.knowMeCards.length,0);
  const pages=customers.reduce((count,customer)=>count+customerWiki(customer).length,0);
  const archived=workspace.customers.length-customers.length;
  const labels={todo:'待办',doing:'track.summary.doing',done:'已完成',other:'track.summary.other'};
  const count=(id,value,key)=>`<span data-home-count="${id}">${ui(key,{count:value})}</span>`;
  const metrics=[['customers','home.dashboard.customers',customers.length],['tracks','home.dashboard.tracks',tracks],
    ['cards','home.dashboard.cards',total],['overdue','home.dashboard.overdue',overdue]];
  const percent=new Intl.NumberFormat(getLocale()==='en'?'en':'zh-CN',{style:'percent',maximumFractionDigits:1});
  const statusBar=total?`<div class="home-summary-bar" aria-hidden="true">${columns.filter(column=>column.count).map(({id,color,count})=>`<i data-home-segment="${id}" style="flex:${count};background:${color}"></i>`).join('')}</div>`:'';
  $('#home-workspace-summary').innerHTML=`<dl class="home-summary-kpis">${metrics.map(([id,label,value])=>
    `<div class="home-metric${id==='overdue'&&value?' home-metric-warning':''}"><dt>${ui(label)}</dt><dd data-home-count="${id}">${value}</dd></div>`).join('')}</dl>
    <section class="home-summary-status" aria-labelledby="home-status-title"><div class="home-summary-heading"><h3 id="home-status-title">${ui('home.dashboard.status')}</h3>${ui(total===1?'track.summary.card.one':'track.summary.card.many',{count:total})}</div>
    ${statusBar}<ul class="home-summary-legend">${columns.map(({id,color,count})=>`<li><i aria-hidden="true" style="background:${color}"></i>${ui(labels[id])} <strong data-home-count="${id}">${count}</strong> <span class="home-status-percent" data-home-percent="${id}">${percent.format(total?count/total:0)}</span></li>`).join('')}</ul></section>
    <p class="home-summary-secondary">${count('notes',notes,notes===1?'home.note.one':'home.note.many')} · ${count('pages',pages,'home.summary.pages')} · ${count('archived',archived,'home.summary.archived')}</p>`;
}
function updateMainTabs() {
  for(const {id,view} of mainTabs){
    const active=workspace.view==='customer'&&contentView===view;
    const tab=$(`#${id}`);tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;
  }
}
function reorderCustomer(id,beforeId=null) {
  if(shareMode)return false;
  const current=activeCustomers(workspace),customer=current.find(c=>c.id===id);if(!customer)return;
  const ordered=current.filter(c=>c.id!==id),index=beforeId?ordered.findIndex(c=>c.id===beforeId):ordered.length;
  if(index<0)return;
  ordered.splice(index,0,customer);
  if(ordered.every((c,index)=>c===current[index]))return;
  let slot=0;
  const customers=workspace.customers.map(c=>c.archived?c:ordered[slot++]);
  syncCustomer();
  try {
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
  }catch(error){report(error);return;}
  return writeWorkspace({...workspace,customers},undefined,()=>{
    workspace.customers=customers;saveFailed=false;renderNavigation();updateDraftState();return true;
  },report);
  function report(error){notify(t('工作区顺序保存失败：{error}，原顺序和编辑内容未更改。',{error:error.message}),true);return false;}
}
function shiftCustomer(id,direction) {
  if(shareMode)return false;
  const customers=activeCustomers(workspace),index=customers.findIndex(c=>c.id===id);
  if(index<0||index+direction<0||index+direction>=customers.length)return;
  return reorderCustomer(id,direction<0?customers[index-1].id:customers[index+2]?.id||null);
}
const findTrack=(id,graph=data)=>listTracks(graph).find(track=>track.id===id);
const trackForNode=id=>listTracks(data,{includePaused:true}).find(track=>track.primary.id===id);
async function openProjectFocus(id) {
  if(!projectFocus||(id===null?listTracks(data).length>0:!findTrack(id))||!await flushSpecialEdits())return false;
  if(inlineEdit&&!await saveInline({focus:false}))return false;
  await flushNodeEditor();
  const previousView=contentView;
  if(projectFocus.isOpen()){
    if(projectFocus.projectId===id)return true;
    if(!await projectFocus.close())return false;
  }
  closeBackground();
  focusReturnState={customerId:workspace.activeCustomerId,selected,selectedIds:[...selectedIds],creating,parentId,inspectorHidden,openProjectId,packageCreating};
  contentView='projects';renderNavigation();
  if(await projectFocus.open(id)===false){
    if(projectFocus.isOpen())await projectFocus.close();
    focusReturnState=null;contentView=previousView==='projects'?'story':previousView;renderNavigation();return false;
  }
  if(id!==null)recentProjects.set(workspace.activeCustomerId,id);
  updateMainTabs();
  return true;
}
function restoreProjectCanvas(projectId) {
  contentView='story';
  if(findTrack(projectId))recentProjects.set(workspace.activeCustomerId,projectId);
  selectedFocusItem=null;
  const state=focusReturnState;focusReturnState=null;
  if(shareMode&&!shareAllows('story')){
    // Without a granted story there is no canvas to return to; fall back to the track overview.
    setTimeout(()=>{if(shareMode?.key&&contentView==='story'&&!projectFocus?.isOpen())openDefaultProject();});
    return;
  }
  if(!state||state.customerId!==workspace.activeCustomerId)return;
  ({selected,creating,parentId,inspectorHidden,openProjectId,packageCreating}=state);
  selectedIds=new Set(state.selectedIds);
  const target=state.storyTargetId;
  if(target){
    revealStoryPath(target);
    selected=target;selectedIds=new Set([target]);
    openProjectId=data.nodes.some(node=>node.id===target&&node.isProject)?target:null;
    creating=false;parentId=packageCreating=null;
    inspectorHidden=window.matchMedia('(max-width: 760px)').matches;
    query=$('#search').value='';
  }
  render(true);
  if(target)centerOn(target);
  if(selected)$(`[data-id="${CSS.escape(selected)}"]`)?.focus({preventScroll:true});
}
async function openTrackStoryNode(id) {
  const state=focusReturnState;
  if(!shareAllows('story'))return false;
  const track=isCurrentTrack(projectFocus?.projectId)?findTrack(projectFocus.projectId):null;
  if(!track||(id!==track.primary.id&&!trackStoryNeighborIds(data,track.primary.id).includes(id))){
    notify(t('无法在当前工作区故事中定位此节点。'),true);return false;
  }
  state.storyTargetId=id;
  try {return await projectFocus.close();}
  finally {delete state.storyTargetId;}
}
function isCurrentTrack(id){
  return workspace.view==='customer'&&contentView==='projects'&&focusReturnState?.customerId===workspace.activeCustomerId&&projectFocus?.isOpen()&&projectFocus.projectId===id;
}
async function changeOpenTrackPrimary(id,nodeId) {
  if(shareMode)return false;
  if(!isCurrentTrack(id)){notify(t('请选择当前工作区的有效事项和节点。'),true);return false;}
  let next;
  try {next=setTrackPrimary(data,id,nodeId);}
  catch(error){notify(error.message,true);return false;}
  if(next===data)return true;
  if(!await commitAtomicNodes(next))return false;
  render(true);
  return true;
}
async function transferOpenTrackItem(id,itemId,targetId) {
  if(shareMode)return false;
  if(!isCurrentTrack(id))throw new Error(t('请选择当前工作区的另一条事项看板。'));
  const next=transferTrackLane(data,id,itemId,targetId);
  const packages=findTrack(id).board.workPackages,subtree=boardLaneSubtreeIds(packages,itemId);
  const movedCards=new Set(packages.filter(item=>item.boardRole==='card'&&subtree.has(item.id)).map(item=>item.id));
  const nextWiki=retargetWikiCards(customerWiki(currentCustomer()),id,targetId,movedCards);
  try {await commitAtomicNodes(next,{rethrow:true,nextWiki,wikiRetarget:{source:id,target:targetId,cards:movedCards}});}
  catch(error){throw new Error(t('未能保存转移：{error}，两个看板均未更改。',{error:error.message}));}
  render(true);
  return true;
}
function openDefaultProject() {
  if(contentView==='projects'&&projectFocus?.isOpen()&&projectFocus.projectId===null)return;
  const projects=listTracks(data);
  const chosen=projects.filter(track=>selectedIds.has(track.primary.id));
  const project=(chosen.length===1?chosen[0]:null)||projects.find(track=>track.primary.id===selected)||projects.find(track=>track.id===recentProjects.get(workspace.activeCustomerId))||projects[0];
  return openProjectFocus(project?.id??null);
}
function customerTab(open,view) {
  return ()=>{if(workspace.view==='customer'&&shareAllows(view))open();};
}
$('#open-projects').onclick=customerTab(openDefaultProject,'projects');
async function openKnowMe() {
  if(contentView==='know-me'||!await leaveSpecialView())return;
  if(inlineEdit&&!await saveInline({focus:false}))return;
  await flushNodeEditor();
  contentView='know-me';renderNavigation();
  if(!knowMe)knowMe=createKnowMe({
    host:$('#know-me-host'),getCards:()=>structuredClone(currentCustomer().knowMeCards),onChange:saveKnowMeCards,
    getBackground:()=>knowMeBackground,onBackgroundChange:saveKnowMeBackground,
    onConfirmDelete:()=>confirmAction('确定删除这张信息卡片吗？','删除信息卡片',{}, {enterConfirms:true}),
    onError:error=>notify(error.message,true),readOnly:!!shareMode
  });
  else knowMe.refresh();
}
$('#know-me-tab').onclick=customerTab(openKnowMe,'know-me');
async function openWiki() {
  if(contentView==='wiki'||!await leaveSpecialView())return;
  if(inlineEdit&&!await saveInline({focus:false}))return;
  await flushNodeEditor();closeBackground();
  contentView='wiki';renderNavigation();
  if(wikiView){wikiView.refresh();return;}
  const customer=currentCustomer();
  wikiView=createWikiView({
    host:$('#wiki-host'),getPages:()=>customerWiki(customer),getMentions:()=>shareMentions(wikiMentionIndex(data,{includePaused:!shareMode})),
    savePages:(next,previous)=>saveWikiPages(customer,next,previous),
    openMention:href=>openWikiMention(customer,href),confirmAction,onDraftChange:updateDraftState,readOnly:!!shareMode
  });
}
function shareMentions(index) {
  if(!shareMode)return index;
  return new Map([...index].filter(([,ref])=>!ref.paused&&shareAllows(ref.kind==='node'?'story':'projects')));
}
$('#wiki-tab').onclick=customerTab(openWiki,'wiki');
async function openWikiMention(customer,href,from='wiki') {
  if(workspace.view!=='customer'||contentView!==from||customer!==currentCustomer())return false;
  const ref=shareMentions(wikiMentionIndex(data,{includePaused:!shareMode})).get(href);
  if(!ref)return false;
  const [id,cardId]=ref.ids;
  if(ref.kind==='node'){
    if(from!=='wiki'&&(!await flushSpecialEdits()||contentView!==from||customer!==currentCustomer()))return false;
    showReferencedStoryNode(id);return true;
  }
  if(!await openProjectFocus(id))return false;
  if(ref.kind==='track'||projectFocus.revealWorkCard(id,cardId))return true;
  await projectFocus.close();
  contentView=from;renderNavigation();return false;
}
function showReferencedStoryNode(id) {
  contentView='story';revealStoryPath(id);selected=id;selectedIds=new Set([id]);
  creating=false;parentId=openProjectId=packageCreating=null;
  inspectorHidden=window.matchMedia('(max-width: 760px)').matches;query=$('#search').value='';
  render(true);centerOn(id);
  $(`#nodes [data-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
}
async function openArchitectureLink(customer,link) {
  const kind=link?.type;
  if(!shareAllows(kind==='wiki'?'wiki':kind==='node'?'story':'projects')){notify(t('share.referenceUnavailable'),true);return false;}
  const here=workspace.view==='customer'&&contentView==='architecture'&&customer===currentCustomer();
  if(here&&kind==='wiki'&&customerWiki(customer).some(page=>page.id===link.id)){
    await openWiki();
    return contentView==='wiki'&&customer===currentCustomer()&&!!wikiView&&await wikiView.openPage(link.id);
  }
  const href=here&&kind!=='wiki'?architectureLinkHref(link):null;
  if(href&&await openWikiMention(customer,href,'architecture'))return true;
  notify(t('architecture.error.openLink'),true);return false;
}
function flushSpecialEdits() {
  if(contentView==='know-me')return knowMe?.flush()??true;
  if(contentView==='wiki')return wikiView?.flush()??true;
  if(contentView==='architecture')return architectureView?.flush()??true;
  return true;
}
function leaveSpecialView() {
  return afterSave(flushSpecialEdits(),saved=>saved&&(!projectFocus?.isOpen()||projectFocus.close()));
}
// Hosted ARCH conflict actions chosen before the page has reloaded after a 409 are stored and run after a full reload.
const ARCH_INTENT_KEY='udon.arch.intent';
let pendingArchIntent=null;
function deferArchitectureReload(customer,{id,baseRev,action}) {
  const withoutArchitecture=value=>{try{return JSON.stringify(JSON.parse(value).customers,(key,item)=>key==='architectureDiagrams'?undefined:item);}catch{return null;}};
  const recovery=hosted.recovery();
  const otherUnsaved=dirty||inlineChanged()||!!knowMe?.hasDraft()||!!wikiView?.hasDraft()||!!projectFocus?.hasDraft()||
    !!recovery&&withoutArchitecture(recovery)!==withoutArchitecture(hosted.backup());
  if(otherUnsaved&&!window.confirm(t('account.discard')))return;
  const scope=hosted.draftScope(customer.id);
  try{sessionStorage.setItem(ARCH_INTENT_KEY,JSON.stringify({scope,customerId:customer.id,id,baseRev,action}));}catch{return;}
  if(!hosted.reloadPage())sessionStorage.removeItem(ARCH_INTENT_KEY);
}
function takeArchitectureIntent() {
  let intent=null;
  try{intent=JSON.parse(sessionStorage.getItem(ARCH_INTENT_KEY)||'null');sessionStorage.removeItem(ARCH_INTENT_KEY);}catch{return null;}
  if(!intent||typeof intent!=='object'||!['reload','copy'].includes(intent.action)||typeof intent.id!=='string'||!Number.isInteger(intent.baseRev))return null;
  const customer=activeCustomers(workspace).find(item=>item.id===intent.customerId);
  return customer&&intent.scope===hosted.draftScope(customer.id)?intent:null;
}
async function openArchitecture() {
  if(contentView==='architecture'||!await leaveSpecialView())return;
  if(inlineEdit&&!await saveInline({focus:false}))return;
  await flushNodeEditor();closeBackground();
  contentView='architecture';renderNavigation();
  if(!architectureView){
    const customer=currentCustomer();
    architectureView=createArchitectureView({
      host:$('#architecture-host'),getDiagrams:()=>customer.architectureDiagrams,getWikiPages:()=>customerWiki(customer),
      getMentions:()=>shareMentions(wikiMentionIndex(data,{includePaused:!shareMode})),
      onChange:diagrams=>saveArchitecture(customer,diagrams),onOpenLink:link=>openArchitectureLink(customer,link),
      onConfirmDelete:title=>confirmAction('architecture.deleteDiagram','architecture.confirmDeleteDiagram',{title},{enterConfirms:true}),
      onDraftChange:updateDraftState,scope:shareMode?'share':hosted?hosted.draftScope(customer.id):customer.id,readOnly:!!shareMode,
      serverStale:()=>!!hosted?.conflict,deferReload:hosted&&!shareMode?intent=>deferArchitectureReload(customer,intent):null,
      intent:pendingArchIntent?.customerId===customer.id?pendingArchIntent:null
    });
    pendingArchIntent=null;
  }else architectureView.refresh();
}
$('#architecture-tab').onclick=customerTab(openArchitecture,'architecture');
$('#customer-story-tab').onclick=customerTab(async ()=>{
  if(contentView==='story'||!await leaveSpecialView())return;
  contentView='story';render(true);restoreStoryCamera();
},'story');
$('.main-tabs').addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||event.isComposing||event.ctrlKey||event.altKey||event.metaKey)return;
  event.preventDefault();
  const tabs=[...$('.main-tabs').querySelectorAll('[role="tab"]:not([hidden])')],index=tabs.indexOf(event.target.closest('[role="tab"]'));
  const tab=event.key==='Home'?tabs[0]:event.key==='End'?tabs.at(-1):tabs[(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
  tab.focus({preventScroll:true});tab.click();
});
function saveProjectPackages(id,update,meta={}) {
  if(shareMode)return false;
  if(!isCurrentTrack(id)){notify(t('工作区已切换，未保存本次项目修改。'),true);return false;}
  const next=structuredClone(data),track=findTrack(id,next),project=track?.board;
  if(!project){notify(t('原项目不存在，未保存本次修改。'),true);return false;}
  const packages=Array.isArray(update)?update:update?.workPackages,columns=Array.isArray(update)?project.boardColumns:update?.boardColumns;
  if(!Array.isArray(packages)||!Array.isArray(columns)){notify(t('看板更新必须包含完整工作项和列定义。'),true);return false;}
  const group=meta?.historyGroup;
  if(group!==undefined&&(typeof group!=='string'||!group.trim()||group.length>100)){notify(t('自动保存的撤销分组无效，未保存本次修改。'),true);return false;}
  const columnIds=new Set(columns.map(column=>column?.id));
  if(project.workPackages.some(item=>item.boardRole==='card'&&!columnIds.has(item.columnId))){notify(t('请先把自定义列中的卡片移出，再删除空列。'),true);return false;}
  const existing=new Map(project.workPackages.map(item=>[item.id,item]));
  project.workPackages=structuredClone(packages);project.boardColumns=structuredClone(columns);
  let valid;
  try {
    valid=validateData(next);
    const normalized=findTrack(id,valid).board,now=new Date();
    const dated=normalized.workPackages.map(item=>applyBoardMoveDates(existing.get(item.id),item,now));
    if(dated.some((item,index)=>item!==normalized.workPackages[index])){
      normalized.workPackages=dated;
      valid=validateData(valid);
    }
  }catch(error){notify(error.message,true);return false;}
  const items=new Map(findTrack(id,valid).board.workPackages.map(p=>[p.id,p]));
  if([...items.values()].some(item=>item.boardRole==='card'&&!existing.has(item.id)&&item.columnId!=='todo')){notify(t('新工作包卡片只能添加到 To Do。'),true);return false;}
  try {
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
  }catch(error){return report(error);}
  return writeWorkspace({...workspace,customers:workspace.customers.map(c=>c.id===workspace.activeCustomerId?{...c,graph:valid}:c)},{allowTyping:meta.allowTyping===true},()=>{
    if(track.board===track.primary)for(const [key,draft]of formDrafts){
      const [customer,kind,node,form,pkg]=JSON.parse(key);
      if(customer!==workspace.activeCustomerId||kind!=='node'||node!==track.primary.id||form!=='package')continue;
      const item=items.get(pkg);
      if(!item){if(pkg)formDrafts.delete(key);continue;}
      if(!draft.baseline)continue;
      for(const field of ['name','date','endDate','detail','completed']){
        if(draft.fields[field]===draft.baseline?.[field]){draft.fields[field]=item[field];draft.baseline[field]=item[field];}
      }
      if(JSON.stringify(draft.fields)===JSON.stringify(draft.baseline))formDrafts.delete(key);
    }
    const recovered=saveFailed;
    const groupKey=group===undefined?null:JSON.stringify([workspace.activeCustomerId,id,group]);
    if(!groupKey||lastProjectEdit?.key!==groupKey||lastProjectEdit.snapshot!==history.at(-1))checkpoint();
    lastProjectEdit=groupKey?{key:groupKey,snapshot:history.at(-1)}:null;
    data=valid;saveFailed=false;render();
    if(recovered&&!hosted)notify(t('项目修改已保存到本机。'));
    return true;
  },report);
  function report(error){
    saveFailed=true;
    if(hosted)updateHostedStatus();else setSaveStatus(localFailKey(),'error');
    notify(t('项目保存失败：{error}，请修正后重试。',{error:error.message}),true);return false;
  }
}
// A resent write reaches the server without the page having applied it, so the saved customers are taken into memory.
function adoptSavedCustomers() {
  const customers=JSON.parse(hosted.backup()).customers;
  if(JSON.stringify(customers)===JSON.stringify(workspace.customers))return;
  workspace={...workspace,customers};
  if(!currentCustomer()){activateWorkspace(false);return;}
  if(!nodeDraft)data=currentCustomer().graph;
  wikiView?.refresh();render(true);
}
// Resends the edits whose save failed; WIKI resubmits its page. Automatic runs stay quiet unless they succeed.
function retryHosted({quiet=false}={}) {
  if(retrying)return retrying;
  if(!hosted||shareMode||sharing?.selection||hosted.blocked||hosted.saving)return Promise.resolve(false);
  retrying=(async()=>{
    renderSaveBanner();
    try {
      if(contentView==='wiki'&&wikiView?.saveFailed()){wikiView.retry();return false;}
      // Open card and node editors are saved first; their writes already carry the kept edits.
      const attempts=writeAttempts;
      if(inlineEdit)await saveInline({focus:false});
      const flushed=nodeEditor?await flushNodeEditor():true;
      if(hosted.conflict||hosted.blocked)return false;
      if(hosted.recovery()||hosted.uncertain){
        if(writeAttempts!==attempts)return false;
        await hosted.retrySave();
        adoptSavedCustomers();
      }else if(inlineEdit||flushed===false)return false;
      saveFailed=false;dragFailed=false;
      notify(t('save.retried'));return true;
    }catch(error){if(!quiet||!hosted.retryable)notify(error.message,true);return false;}
    finally{retrying=null;updateDraftState();}
  })();
  return retrying;
}
// Edits whose save failed live only on this page, so switching away first offers to resend them.
async function resolveSaveFailure() {
  if(!hosted||shareMode||!(saveFailed||hosted.conflict||hosted.recovery()))return true;
  if(hosted.conflict){renderSaveBanner();notify(t('account.conflict'),true);return false;}
  const name=currentCustomer()?.name??'';
  // A save that recovers or turns into a conflict while the prompt is open closes it without switching.
  const accepted=await confirmAction('save.switch.title','save.switch.body',{name},{confirmLabel:'save.retry',cancelLabel:'save.switch.stay',primary:true,bindCancel:cancel=>{closeSwitchPrompt=cancel;}});
  closeSwitchPrompt=null;
  if(!accepted)return false;
  return retryHosted();
}
async function mayLeave() {
  if(hosted?.blocked||!await leaveSpecialView())return false;
  // Flushing an open editor would silently resend a failed save, so the failure is resolved first.
  if(!await resolveSaveFailure())return false;
  if(inlineEdit&&!await saveInline({focus:false}))return false;
  await flushNodeEditor();
  if(!dirty)return true;
  return confirmAction('有尚未保存的编辑', '继续将放弃尚未保存的侧栏修改。选择取消可返回继续编辑；已保存的画布数据不会丢失。');
}
function activateWorkspace(persist=true) {
  resetCustomerHeader();
  wikiView?.destroy();wikiView=null;
  architectureView?.destroy();architectureView=null;
  contentView='story';
  stopNodeEditor(false);
  clearInline();
  revealedStoryNodes.clear();levelFoldedStoryNodes.clear();
  const customer=currentCustomer();
  loadCustomer();history=histories.get(customer?.id)||[];
  selected=null;selectedIds.clear();creating=false;parentId=null;sizes=Object.create(null);query='';$('#search').value='';drag=null;
  openProjectId=null;packageCreating=null;
  render();restoreStoryCamera();
  if(persist)save();
}
function saveCustomerIdentity(customer,name,shortcut) {
  if(name===customer.name&&(customer.shortcut??'')===shortcut)return true;
  if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
  syncCustomer();
  return writeWorkspace({...workspace,customers:workspace.customers.map(item=>item===customer?{...item,name,shortcut}:item)},undefined,()=>{
    customer.name=name;
    if(shortcut)customer.shortcut=shortcut;else delete customer.shortcut;
    saveFailed=false;renderNavigation();updateDraftState();
    return true;
  },error=>{throw error;});
}
async function navigateCustomer(id=null,{openingShare=false,intent=++navigationIntent}={}) {
  if(!openingShare){
    // Only a return to the stashed customer restores its tab; other targets follow the normal mayLeave flow below.
    if(shareMode){const own=shareMode.stash.workspace;shareMode.reopen=!!id&&own.view==='customer'&&id===own.activeCustomerId;}
    sharing?.close();exitShareMode();
  }
  if(id&&!activeCustomers(workspace).some(customer=>customer.id===id)){notify(t('customer.error.missing'),true);return false;}
  if((!id&&workspace.view==='home')||(id===workspace.activeCustomerId&&workspace.view==='customer'))return true;
  const nextView=contentView;
  if(!await mayLeave()||intent!==navigationIntent)return false;
  stopNodeEditor(false);
  discardCustomerDrafts();
  syncCustomer();histories.set(workspace.activeCustomerId,history);
  workspace.view=id?'customer':'home';
  if(id)workspace.activeCustomerId=id;
  activateWorkspace(!hosted);
  if(!id)return true;
  if(nextView==='know-me')await openKnowMe();
  else if(nextView==='wiki')await openWiki();
  else if(nextView==='projects')await openDefaultProject();
  else if(nextView==='architecture')await openArchitecture();
  return true;
}
async function editCustomer() {
  const discard=dirty||!!inlineEdit;
  if(!await mayLeave())return;
  if(discard){discardCustomerDrafts();clearInline();render();}
  const dialog=$('#customer-dialog'),input=$('#customer-name');
  setText($('#customer-dialog-title'),'添加工作区');
  setText($('#customer-dialog-note'),'新工作区是独立的空白画布，不会复制演示或其他工作区的数据。');
  input.defaultValue=input.value='';
  $('#customer-cancel').onclick=()=>dialog.close();
  $('#customer-form').onsubmit=async event=>{
    event.preventDefault();
    const name=input.value.trim();
    if(!name){input.setCustomValidity(t('请输入工作区名称。'));input.reportValidity();return;}
    try {
      syncCustomer();
      if(hosted){
        const next=addCustomer(workspace,name);
        const written=await writeWorkspace(next,undefined,()=>true,error=>{throw error;});
        if(!written)return;
        if(currentCustomer())histories.set(workspace.activeCustomerId,history);
        workspace=next;activateWorkspace(false);
        saveFailed=false;updateDraftState();dialog.close();return;
      }
      histories.set(workspace.activeCustomerId,history);workspace=addCustomer(workspace,name);activateWorkspace();
      dialog.close();
    }catch(error){$('#customer-dialog-note').textContent=error.message;notify(error.message,true);}
  };
  input.oninput=()=>input.setCustomValidity('');
  dialog.showModal();input.focus();
}
$('#home-button').onclick=()=>{void navigateCustomer();collapseNarrowRail();};
$('#add-customer').onclick=()=>{navigationIntent++;sharing?.close();exitShareMode();return editCustomer();};
function sizeRenameInput(input) {
  const style=getComputedStyle(input),context=sizeRenameInput.context??=document.createElement('canvas').getContext('2d');
  context.font=`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  input.style.width=`${Math.ceil(context.measureText(input.value||' ').width)+28}px`;
}
function startInlineRename() {
  const customer=currentCustomer(),button=$('#rename-customer');
  if(renameEdit||workspace.view!=='customer'||!customer||shareMode||sharing?.selection)return;
  const input=document.createElement('input');
  input.id='rename-customer-input';input.maxLength=100;input.autocomplete='off';input.spellcheck=false;
  input.setAttribute('aria-label',t('修改工作区名称'));
  input.value=customer.name;
  const edit={customer,input,saving:false};
  renameEdit=edit;
  button.hidden=true;button.after(input);
  sizeRenameInput(input);
  input.oninput=()=>{input.setCustomValidity('');input.removeAttribute('aria-invalid');sizeRenameInput(input);};
  input.onkeydown=event=>{
    if(event.isComposing)return;
    if(event.key==='Enter'){event.preventDefault();void commitInlineRename(edit,true);}
    else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finishInlineRename(edit,true);}
  };
  input.onblur=()=>{if(renameEdit===edit&&!edit.saving)void commitInlineRename(edit,false);};
  input.focus();input.select();
}
function finishInlineRename(edit,focus=false) {
  if(!edit||renameEdit!==edit)return;
  renameEdit=null;edit.input.remove();
  const button=$('#rename-customer');
  setHidden(button,workspace.view!=='customer'||!!shareMode||!!sharing?.selection);
  renderNavigation();
  if(focus&&!button.hidden)button.focus({preventScroll:true});
}
async function commitInlineRename(edit,fromEnter) {
  if(renameEdit!==edit||edit.saving)return;
  const {customer,input}=edit,name=input.value.trim();
  if(!name){
    markInlineRenameError(input,t('请输入工作区名称。'));
    if(fromEnter)input.reportValidity();else notify(t('请输入工作区名称。'),true);
    return;
  }
  if(name===customer.name||!workspace.customers.includes(customer)){finishInlineRename(edit,fromEnter);return;}
  edit.saving=true;input.readOnly=true;
  try {
    await saveCustomerIdentity(customer,name,customer.shortcut??'');
    finishInlineRename(edit,fromEnter&&document.activeElement===input);
  }catch(error){
    edit.saving=false;input.readOnly=false;
    const message=t('customer.error.save',{error:error.message});
    notify(message,true);
    if(renameEdit!==edit||currentCustomer()!==customer){finishInlineRename(edit);return;}
    markInlineRenameError(input,message);
    if(fromEnter)input.focus();
  }
}
function markInlineRenameError(input,message) {
  input.setCustomValidity(message);input.setAttribute('aria-invalid','true');
}
function resetCustomerHeader() {
  closeCustomerMenu();cancelInlineRename();resetCustomerLogoRequest();
  const dialog=$('#customer-shortcut-dialog');
  if(dialog.open)dialog.close();
}
function cancelInlineRename() {
  const edit=renameEdit;if(!edit)return;
  renameEdit=null;edit.input.remove();
}
$('#rename-customer').onclick=startInlineRename;
let deleteTarget=null,changingCustomers=false;
const customerManager=$('#customer-manager'),customerDeleteDialog=$('#customer-delete-dialog'),deleteName=$('#customer-delete-name');
const customerMenu=$('#customer-menu'),manageButton=$('#manage-customer');
const shortcutDialog=$('#customer-shortcut-dialog'),shortcutInput=$('#customer-shortcut');
let shortcutCustomer=null;
function showCustomerError(message) {
  const selector=customerDeleteDialog.open?'#customer-delete-error':customerManager.open?'#customer-manager-error':null;
  if(!selector){notify(message,true);return;}
  const error=$(selector);
  error.textContent=message;error.hidden=false;
}
function renderCustomerManager() {
  const customers=workspace.customers.filter(customer=>customer.archived);
  const actions=id=>`${sharing?.owns(id)?`<p class="share-warning">${ui('share.archiveHint')}</p>`:''}<div class="customer-manager-actions"><button type="button" data-customer-action="restore" data-target-customer="${esc(id)}">${ui('customer.restore')}</button>
    <button type="button" class="text-danger" data-customer-action="delete" data-target-customer="${esc(id)}">${ui('customer.delete')}</button></div>`;
  $('#customer-manager-list').innerHTML=customers.length?`<ul class="customer-manager-list">${customers.map(({id,name})=>`<li>
    <div><strong>${esc(name)}</strong>${customers.some(customer=>customer.id!==id&&customer.name===name)?`<small>${esc(id)}</small>`:''}</div>
    ${actions(id)}
  </li>`).join('')}</ul>`:`<p>${ui('customer.archiveEmpty')}</p>`;
}
function openCustomerManager() {
  if(customerManager.open||hosted?.saving||hosted?.blocked)return;
  $('#customer-manager-error').hidden=true;renderCustomerManager();customerManager.showModal();
}
$('#customer-archive').onclick=()=>openCustomerManager();
$('#customer-share')?.addEventListener('click',()=>{
  closeCustomerMenu();
  if(!sharing||sharing.selection||hosted?.saving||hosted?.blocked||customerManager.open)return;
  if(workspace.view==='home')return void sharing.showOwner(null,$('#customer-share'));
  const customer=currentCustomer();
  if(workspace.view==='customer'&&customer&&!customer.archived)void sharing.showOwner(customer.id,$('#customer-share'),customer.name);
});
function customerMenuItems() {return [...customerMenu.querySelectorAll('[role="menuitem"]')].filter(item=>!item.hidden);}
function customerMenuBusy() {return !!(hosted?.saving||hosted?.blocked||changingCustomers);}
function positionCustomerMenu() {
  const anchor=manageButton.getBoundingClientRect(),width=customerMenu.offsetWidth;
  customerMenu.style.left=`${Math.max(8,Math.min(anchor.left,window.innerWidth-width-8))}px`;
  customerMenu.style.top=`${Math.round(anchor.bottom+4)}px`;
}
function closeCustomerMenu(focus=false) {
  const customerMenu=$('#customer-menu'),manageButton=$('#manage-customer');
  if(customerMenu.hidden)return;
  customerMenu.hidden=true;manageButton.setAttribute('aria-expanded','false');
  if(focus&&!manageButton.hidden)manageButton.focus({preventScroll:true});
}
function openCustomerMenu() {
  const customer=currentCustomer();
  if(!customer||workspace.view!=='customer'||shareMode||sharing?.selection||customerMenuBusy())return;
  customerMenu.querySelector('[data-menu-action="remove-logo"]').hidden=!customer.logo;
  customerMenu.querySelector('[data-menu-action="archive"] small').hidden=!sharing?.owns(customer.id);
  customerMenu.hidden=false;manageButton.setAttribute('aria-expanded','true');
  positionCustomerMenu();
  customerMenuItems()[0]?.focus({preventScroll:true});
}
manageButton.onclick=()=>{if(customerMenu.hidden)openCustomerMenu();else closeCustomerMenu(true);};
customerMenu.onkeydown=event=>{
  const items=customerMenuItems(),index=items.indexOf(document.activeElement);
  let next=null;
  if(event.key==='ArrowDown')next=items[(index+1)%items.length];
  else if(event.key==='ArrowUp')next=items[(index-1+items.length)%items.length];
  else if(event.key==='Home')next=items[0];
  else if(event.key==='End')next=items.at(-1);
  else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeCustomerMenu(true);return;}
  else if(event.key==='Tab'){closeCustomerMenu(true);return;}
  if(next){event.preventDefault();next.focus({preventScroll:true});}
};
customerMenu.onclick=event=>{
  const item=event.target.closest('[data-menu-action]');
  if(!item||customerMenuBusy())return;
  const customer=currentCustomer(),action=item.dataset.menuAction;
  closeCustomerMenu(true);
  if(!customer||workspace.view!=='customer')return;
  if(action==='shortcut')openCustomerShortcut(customer);
  else if(action==='remove-logo')void removeCustomerLogo(customer);
  else if(customerHasPendingEdits(customer.id))notify(t('customer.error.draft'),true);
  else if(action==='archive')void changeCustomer('archive',customer.id,customer.name);
  else if(action==='delete')openCustomerDelete(customer.id);
};
document.addEventListener('click',event=>{if(!customerMenu.hidden&&!event.target.closest('#customer-menu,#manage-customer'))closeCustomerMenu();});
window.addEventListener('resize',()=>{if(!customerMenu.hidden)positionCustomerMenu();});
function openCustomerShortcut(customer) {
  shortcutCustomer=customer;
  showShortcutError('');
  shortcutInput.defaultValue=shortcutInput.value=customer.shortcut??'';
  shortcutInput.placeholder=[...new Intl.Segmenter().segment(customer.name)].slice(0,2).map(({segment})=>segment).join('');
  shortcutDialog.showModal();shortcutInput.focus();shortcutInput.select();
}
function showShortcutError(message) {
  const error=$('#customer-shortcut-error');
  shortcutInput.setCustomValidity(message);error.textContent=message;error.hidden=!message;
  if(message)shortcutInput.setAttribute('aria-invalid','true');else shortcutInput.removeAttribute('aria-invalid');
}
function shortcutErrorMessage(value) {
  if(/[\s\p{Cc}\p{Bidi_Control}]/u.test(value))return t('customer.error.shortcut');
  const count=[...new Intl.Segmenter().segment(value.normalize('NFC'))].length;
  return count===2?t('customer.error.shortcut'):t('customer.error.shortcutCount',{count});
}
shortcutInput.oninput=()=>showShortcutError('');
$('#cancel-customer-shortcut').onclick=()=>{if(!changingCustomers)shortcutDialog.close();};
$('#customer-shortcut-form').onsubmit=async event=>{
  event.preventDefault();
  const customer=shortcutCustomer;
  if(changingCustomers||!customer)return;
  if(!workspace.customers.includes(customer)){notify(t('customer.error.missing'),true);shortcutDialog.close();return;}
  let shortcut;
  try {shortcut=normalizeCustomerShortcut(shortcutInput.value);}
  catch{showShortcutError(shortcutErrorMessage(shortcutInput.value));shortcutInput.focus();return;}
  changingCustomers=true;$('#save-customer-shortcut').disabled=true;
  try {await saveCustomerIdentity(customer,customer.name,shortcut);shortcutDialog.close();}
  catch(error){notify(t('customer.error.save',{error:error.message}),true);}
  finally {changingCustomers=false;$('#save-customer-shortcut').disabled=false;}
};
shortcutDialog.onclose=()=>{
  if(shortcutDialog.open)return;
  shortcutCustomer=null;
  if(!manageButton.hidden)manageButton.focus({preventScroll:true});
};
function renameDraftFor(id) {
  const edit=renameEdit;
  return !!edit&&edit.customer.id===id&&(edit.saving||edit.input.value.trim()!==edit.customer.name);
}
function customerHasPendingEdits(id) {
  if([...formDrafts.values()].some(draft=>draft.customerId===id)||renameDraftFor(id))return true;
  return id===workspace.activeCustomerId&&workspace.view==='customer'&&
    (inlineEdit||nodeEditor?.composing||drag||knowMe?.hasDraft()||wikiView?.hasDraft()||architectureView?.hasDraft()||projectFocus?.hasDraft());
}
async function changeCustomer(action,id,name) {
  if(changingCustomers)return false;
  $('#customer-delete-error').hidden=$('#customer-manager-error').hidden=true;
  const target=workspace.customers.find(customer=>customer.id===id);
  if(!target||target.name!==name){showCustomerError(t('customer.error.missing'));return false;}
  if(action!=='restore'&&customerHasPendingEdits(id)){showCustomerError(t('customer.error.draft'));return false;}
  changingCustomers=true;
  try {
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
    syncCustomer();
    const next=action==='delete'?removeCustomer(workspace,id):setCustomerArchived(workspace,id,action==='archive');
    if(next===workspace)return true;
    await writeWorkspace(next,undefined,()=>true,error=>{throw error;});
    const activeChanged=next.activeCustomerId!==workspace.activeCustomerId||next.view!==workspace.view;
    if(activeChanged){
      if(action!=='delete'&&currentCustomer())histories.set(workspace.activeCustomerId,history);
      if(projectFocus.isOpen()){focusReturnState=null;await projectFocus.close();}
    }
    if(action==='delete'){
      histories.delete(id);recentProjects.delete(id);storyFoldsByCustomer.delete(id);storyCameras.delete(id);discardCustomerDrafts(id);
      if(workspaceUndo?.kind==='selection'){
        if(workspaceUndo.changes.has(id))workspaceUndo=null;
      }else if(workspaceUndo?.before.customers.some(customer=>customer.id===id)){
        workspaceUndo.before=removeCustomer(workspaceUndo.before,id);
        if(!workspaceUndo.before.customers.length&&!next.customers.length)workspaceUndo=null;
      }
    }
    workspace=next;saveFailed=false;
    if(customerDeleteDialog.open)customerDeleteDialog.close();
    if(activeChanged)activateWorkspace(false);
    else {renderNavigation();updateDraftState();}
    if(!customerManager.open&&workspace.view==='home')$('#customer-archive').focus({preventScroll:true});
    if(customerManager.open){renderCustomerManager();$('#close-customer-manager').focus({preventScroll:true});}
    notify(t(`customer.${action}Success`,{name}));
    void sharing?.refresh();
    return true;
  } catch(error) {
    showCustomerError(t('customer.error.save',{error:error.message}));
    return false;
  } finally {changingCustomers=false;}
}
function openCustomerDelete(id) {
  const customer=workspace.customers.find(item=>item.id===id);
  if(!customer){showCustomerError(t('customer.error.missing'));return;}
  deleteTarget={id,name:customer.name};
  setText($('#customer-delete-warning'),'customer.deleteWarning',{name:customer.name});
  $('#customer-delete-error').hidden=true;deleteName.value='';$('#confirm-customer-delete').disabled=true;
  customerDeleteDialog.showModal();deleteName.focus();
}
$('#customer-manager-list').onclick=async event=>{
  const button=event.target.closest('[data-customer-action]');
  if(!button||changingCustomers||customerDeleteDialog.open)return;
  const {customerAction:action,targetCustomer:id}=button.dataset,customer=workspace.customers.find(item=>item.id===id);
  if(!customer){showCustomerError(t('customer.error.missing'));return;}
  if(action==='delete')openCustomerDelete(id);
  else await changeCustomer(action,id,customer.name);
};
deleteName.oninput=()=>{$('#confirm-customer-delete').disabled=deleteName.value!==deleteTarget?.name;};
$('#customer-delete-form').onsubmit=event=>{
  event.preventDefault();
  if(deleteTarget&&deleteName.value===deleteTarget.name)void changeCustomer('delete',deleteTarget.id,deleteTarget.name);
};
$('#cancel-customer-delete').onclick=()=>{if(!changingCustomers)customerDeleteDialog.close();};
$('#close-customer-manager').onclick=event=>{if(changingCustomers)event.preventDefault();};
for(const dialog of [customerManager,customerDeleteDialog,shortcutDialog])dialog.oncancel=event=>{if(changingCustomers)event.preventDefault();};
customerDeleteDialog.onclose=()=>{
  if(customerDeleteDialog.open)return;
  deleteTarget=null;deleteName.value='';
  if(!customerManager.open&&!manageButton.hidden)manageButton.focus({preventScroll:true});
};
function paintCustomerLogo(element,logo) {
  const img=element.querySelector('img'),placeholder=element.querySelector('span');
  if((logo||null)===img.getAttribute('src'))return;
  if(logo)img.src=logo;else img.removeAttribute('src');
  img.hidden=!logo;placeholder.hidden=!!logo;
}
function resetCustomerLogoRequest() {
  logoRequest=null;
  $('#customer-logo').removeAttribute('aria-busy');
}
$('#customer-logo').onclick=()=>{
  if(workspace.view!=='customer'||shareMode||sharing?.selection||logoRequest||!currentCustomer())return;
  const input=$('#customer-logo-file');
  input.value='';input.click();
};
$('#customer-logo-file').onchange=async event=>{
  const input=event.currentTarget,file=input.files[0],customer=currentCustomer();
  input.value='';
  if(!file||!customer||workspace.view!=='customer'||logoRequest)return;
  const request={};logoRequest=request;
  $('#customer-logo').setAttribute('aria-busy','true');
  const stale=()=>logoRequest!==request||workspace.view!=='customer'||currentCustomer()!==customer;
  try {
    let logo;
    try {logo=await prepareCustomerLogo(file);}
    catch(error){if(!stale())notify(t('处理 Logo 失败：{error}',{error:error.message}),true);return;}
    if(stale()||customer.logo===logo)return;
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
    syncCustomer();
    await writeWorkspace({...workspace,customers:workspace.customers.map(item=>item===customer?{...item,logo}:item)},{enforceBackupLimit:true},()=>{
      customer.logo=logo;saveFailed=false;
      updateDraftState();
      paintCustomerLogo($('#customer-logo'),currentCustomer()===customer?logo:currentCustomer()?.logo);
      notify(t(hosted?'account.saved':'Logo 已保存在本机。'));
    },error=>{throw error;});
  }catch(error){notify(t('未能保存 Logo：{error}',{error:error.message}),true);}
  finally {if(logoRequest===request)resetCustomerLogoRequest();}
};
async function removeCustomerLogo(customer) {
  if(!customer.logo)return;
  resetCustomerLogoRequest();
  try {
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
    syncCustomer();
    await writeWorkspace({...workspace,customers:workspace.customers.map(item=>{
      if(item!==customer)return item;
      const {logo,...rest}=item;
      return rest;
    })},undefined,()=>{
      delete customer.logo;saveFailed=false;
      updateDraftState();
      if(currentCustomer()===customer)paintCustomerLogo($('#customer-logo'),null);
      notify(t('customer.logoRemoved'));
    },error=>{throw error;});
  }catch(error){notify(t('customer.error.save',{error:error.message}),true);}
}
$('#customer-logo img').onerror=event=>{
  const image=event.currentTarget;
  if(!image.hasAttribute('src'))return;
  image.hidden=true;image.nextElementSibling.hidden=false;
  notify(t('无法读取 Logo 图片，请换一张有效的图片。'),true);
};
const customerRail=$('.rail'),customerNav=$('#customer-nav');
let railMouse=null;
function hideCustomerShortcuts() {
  railMouse=null;
  customerRail.removeAttribute('data-customer-hover');
}
function mouseInCustomerRail({clientX,clientY}) {
  const {left,top,right,bottom}=customerRail.getBoundingClientRect();
  return clientX>=left&&clientX<right&&clientY>=top&&clientY<bottom;
}
function updateCustomerHover(event) {
  if(event.pointerType!=='mouse')return;
  // Drag events still target the rail when a captured mouse moves outside it.
  if(customerNav.hasPointerCapture(event.pointerId)&&!mouseInCustomerRail(event)){hideCustomerShortcuts();return;}
  railMouse={clientX:event.clientX,clientY:event.clientY};
  customerRail.toggleAttribute('data-customer-hover',true);
}
for(const type of ['pointerenter','pointermove','pointerup'])customerRail.addEventListener(type,updateCustomerHover);
for(const type of ['pointerleave','pointercancel'])customerRail.addEventListener(type,hideCustomerShortcuts);
document.addEventListener('pointerdown',event=>{if(event.pointerType!=='mouse')hideCustomerShortcuts();},true);
window.addEventListener('blur',hideCustomerShortcuts);
window.addEventListener('resize',()=>{if(railMouse&&!mouseInCustomerRail(railMouse))hideCustomerShortcuts();});

customerNav.onclick=event=>{
  const button=event.target.closest('[data-customer],[data-received]');
  const target=button?.dataset.customer?{kind:'customer',id:button.dataset.customer}:button?.dataset.received?{kind:'received',id:button.dataset.received}:null;
  if(!target)return;
  if(hosted&&savesPending()){deferNavigation(target);return;}
  deferredNavigation=null;
  if(target.kind==='customer')void navigateCustomer(target.id);
  else void openReceivedCustomer(target.id);
  collapseNarrowRail();
};
const railToggle=$('#rail-toggle'),narrowRail=matchMedia('(max-width: 760px)'),root=document.documentElement;
// Desktop keeps a remembered collapsed choice; on a phone the rail is a drawer that starts closed and is never remembered open.
const railExpanded=()=>narrowRail.matches?root.classList.contains('rail-open'):!root.classList.contains('rail-collapsed');
function paintRailToggle() {
  const expanded=railExpanded();
  railToggle.setAttribute('aria-expanded',String(expanded));
  const label=expanded?'收起工作区导航':'展开工作区导航';
  for(const attribute of ['title','aria-label']){railToggle.setAttribute(attribute,t(label));railToggle.setAttribute(`data-i18n-${attribute}`,label);}
}
let railAnimation=0;
function setRailExpanded(expanded,animate=false) {
  if(animate){root.classList.add('rail-animate');clearTimeout(railAnimation);railAnimation=setTimeout(()=>root.classList.remove('rail-animate'),260);}
  if(narrowRail.matches)root.classList.toggle('rail-open',expanded);
  else {
    root.classList.toggle('rail-collapsed',!expanded);
    try {localStorage.setItem(RAIL_KEY,JSON.stringify({collapsed:!expanded}));}catch{}
  }
  paintRailToggle();
}
// Choosing a workspace or HOME from the phone drawer gives the page its space back at once, as the page itself changes.
function collapseNarrowRail() {if(narrowRail.matches&&root.classList.contains('rail-open'))setRailExpanded(false);}
{
  let saved=null;
  try {saved=localStorage.getItem(RAIL_KEY);}catch{}
  root.classList.toggle('rail-collapsed',railCollapsed(saved));
  paintRailToggle();
}
narrowRail.addEventListener('change',()=>{root.classList.remove('rail-open');paintRailToggle();});
// Act on the state the button shows: right after a breakpoint switch the media 'change' event has not run yet,
// and reading the new layout would turn a click on "expand" into a collapse.
railToggle.onclick=()=>{
  const expanded=railToggle.getAttribute('aria-expanded')!=='true';
  if(!narrowRail.matches)root.classList.remove('rail-open');
  if(!expanded&&customerRail.contains(document.activeElement))railToggle.focus();
  setRailExpanded(expanded,true);
};
const railDrawerOpen=()=>narrowRail.matches&&root.classList.contains('rail-open');
// On a phone the open rail covers the page; a tap beside it or Esc closes it.
window.addEventListener('pointerdown',event=>{
  if(railDrawerOpen()&&event.target instanceof Node&&!customerRail.contains(event.target)&&!railToggle.contains(event.target))setRailExpanded(false,true);
},true);
window.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!railDrawerOpen()||event.defaultPrevented||document.querySelector('dialog[open]'))return;
  event.preventDefault();setRailExpanded(false,true);railToggle.focus();
});
// A rail click that lands while a save is in flight (e.g. the blur it caused) is replayed once that save settles.
function savesPending(){return !!pendingNodeTrack||!!hosted?.saving;}
function whenSavesSettle(){return new Promise(resolve=>saveSettledWaiters.push(resolve));}
function settleSaveWaiters(){
  // Save callbacks record failures after hosted clears busy, so resume only after they have run.
  if(saveSettledWaiters.length&&!savesPending())setTimeout(()=>{if(!savesPending())saveSettledWaiters.splice(0).forEach(resolve=>resolve());},0);
}
function isDeferrableNavClick(event){
  return event.type==='click'&&event.button===0&&event.target instanceof Element&&
    !!event.target.closest('#customer-nav [data-customer],#customer-nav [data-received]');
}
function deferNavigation(target){
  const queued=deferredNavigation;
  if(queued?.kind===target.kind&&queued.id===target.id&&queued.intent===navigationIntent)return;
  deferredNavigation={...target,intent:++navigationIntent};
  updateHostedStatus();
  if(!deferredRunning)void runDeferredNavigation();
}
// Any edit made after the click was queued means the user kept working here, so the queued switch is dropped.
document.addEventListener('input',()=>{deferredNavigation=null;},true);
async function runDeferredNavigation(){
  deferredRunning=true;
  try{while(savesPending())await whenSavesSettle();}
  finally{deferredRunning=false;}
  const next=deferredNavigation;deferredNavigation=null;
  if(!next||next.intent!==navigationIntent||hosted.blocked)return;
  if(next.kind==='received')return openReceivedCustomer(next.id);
  return navigateCustomer(next.id);
}
async function openReceivedCustomer(id) {
  const intent=++navigationIntent;
  if(shareMode){
    if(sharing.selection?.shareId===id)return;
    resetShareView();shareMode.key=null;shareMode.empty=false;
    sharing.open(id);return;
  }
  if(hosted?.blocked)return;
  if(hosted?.saving){notify(t('account.saving'),true);return;}
  if(!await resolveSaveFailure()||intent!==navigationIntent)return;
  // Own drafts survive the round trip: flush with the usual leave semantics, but never discard or reset the workspace.
  const own=workspace.view==='customer',view=own?contentView:'story';
  const focusId=view==='projects'&&projectFocus?.isOpen()?projectFocus.projectId:undefined;
  if(own){
    if(!await leaveSpecialView()||intent!==navigationIntent)return;
    if(knowMe&&!await knowMe.destroy())return;
    knowMe=null;
    if(inlineEdit&&!await saveInline({focus:false}))return;
    await flushNodeEditor();
    if(intent!==navigationIntent)return;
    $('#inspector').querySelectorAll('form').forEach(captureForm);
  }
  if(hosted?.blocked||hosted?.saving||saveFailed){
    if(!hosted?.blocked)notify(t(saveFailed&&!hosted?.saving?SAVE_FAILED:'account.saving'),true);
    if(own&&intent===navigationIntent)reopenContentView(view,focusId);
    return;
  }
  resetCustomerHeader();
  wikiView?.destroy();wikiView=null;
  architectureView?.destroy();architectureView=null;
  stopNodeEditor(false);clearInline();closeBackground();
  syncCustomer();histories.set(workspace.activeCustomerId,history);
  shareMode={stash:{workspace,data,camera,history,workspaceUndo,projectFocus,saveFailed,contentView:view,focusId,
    selected,selectedIds:[...selectedIds],creating,parentId,openProjectId,packageCreating,query,inspectorHidden,revealed:[...revealedStoryNodes]},
    key:null,grant:null,previous:null,selection:null,empty:false,views:[],focus:null};
  // The live copy keeps the real workspace untouched while the share loads.
  workspace={...workspace,view:'home'};
  contentView='story';selected=null;selectedIds=new Set();creating=false;parentId=null;openProjectId=null;packageCreating=null;drag=null;
  sharing.open(id);
  if(!sharing.selection)exitShareMode();
}
function reopenContentView(view,focusId) {
  if(view==='know-me')void openKnowMe();
  else if(view==='wiki')void openWiki();
  else if(view==='architecture')void openArchitecture();
  else if(view==='projects')void (focusId===undefined?openDefaultProject():openProjectFocus(focusId));
}
function destroyShareView(view){if(view)void view.destroy({discard:true});}
function resetShareView() {
  destroyShareView(knowMe);knowMe=null;
  destroyShareView(wikiView);wikiView=null;
  destroyShareView(architectureView);architectureView=null;
  if(shareMode?.focus){
    shareMode.tearing=true;
    try{void shareMode.focus.destroy();}finally{shareMode.tearing=false;}
    shareMode.focus=null;
  }
  focusReturnState=null;selectedFocusItem=null;
  stopNodeEditor(false);clearInline();closeBackground();
  for(const map of [histories,storyCameras,storyFoldsByCustomer,recentProjects,formDrafts])
    for(const key of [...map.keys()])if(String(key).startsWith('share:'))map.delete(key);
  revealedStoryNodes.clear();levelFoldedStoryNodes.clear();
}
function syncShareMode() {
  if(!shareMode||syncingShare)return false;
  syncingShare=true;
  try {
    const selection=sharing?.selection;
    if(!selection){exitShareMode();return true;}
    if(selection!==shareMode.selection){shareMode.selection=selection;shareMode.key=null;shareMode.grant=null;shareMode.previous=null;shareMode.empty=false;}
    const shown=shareMode.grant,confirmed=selection.grant;
    if(shareMode.key&&confirmed&&(shown?.id!==confirmed.id||shown.version<confirmed.version)){
      // The view was built from a grant that is no longer current: drop it now instead of waiting for the new snapshot.
      shareMode.previous=contentView;
      resetShareView();
      shareMode.key=null;shareMode.grant=null;shareMode.views=[];shareMode.empty=false;
      projectFocus=null;contentView='story';selected=null;selectedIds.clear();creating=false;parentId=null;openProjectId=null;packageCreating=null;
    }
    const snapshot=selection.snapshot;
    const key=selection.etag??snapshot;
    if(!snapshot||key===shareMode.key)return false;
    const adapted=adaptSharedCustomer(snapshot,{unavailableLabel:t('share.referenceUnavailable')});
    const previous=shareMode.key?contentView:shareMode.previous;
    resetShareView();
    shareMode.key=key;shareMode.grant={id:snapshot.id,version:snapshot.version};shareMode.previous=null;
    shareMode.views=adapted.granted.map(module=>SHARE_VIEWS[module]).filter(Boolean);
    shareMode.empty=!shareMode.views.length;
    workspace={customers:[adapted],activeCustomerId:adapted.id,view:'customer'};
    loadCustomer();history=[];workspaceUndo=null;
    selected=null;selectedIds.clear();creating=false;parentId=null;sizes=Object.create(null);query='';$('#search').value='';drag=null;
    openProjectId=null;packageCreating=null;dirty=false;saveFailed=false;
    projectFocus=shareMode.focus=createProjectFocus(focusOptions(true));
    const target=previous&&shareMode.views.includes(previous)?previous:shareMode.views[0];
    contentView='story';
    render(true);restoreStoryCamera();
    if(target==='know-me')void openKnowMe();
    else if(target==='wiki')void openWiki();
    else if(target==='architecture')void openArchitecture();
    else if(target==='projects')void openDefaultProject();
    return true;
  } finally { syncingShare=false; }
}
function exitShareMode() {
  if(!shareMode)return;
  const {stash}=shareMode,reopen=shareMode.reopen??true;
  resetShareView();
  ({workspace,data,camera,history,workspaceUndo,projectFocus,saveFailed,selected,creating,parentId,openProjectId,packageCreating,query,inspectorHidden}=stash);
  selectedIds=new Set(stash.selectedIds);
  for(const id of stash.revealed)revealedStoryNodes.add(id);
  shareMode=null;
  contentView='story';$('#search').value=query;drag=null;sizes=Object.create(null);
  document.body.classList.remove('share-readonly');
  const wikiHost=$('#wiki-host');wikiHost.classList.remove('is-readonly');delete wikiHost.dataset.readonly;
  // render() rebuilds the inspector, whose initializeInspectorDrafts() refills the stashed form drafts.
  render(true);restoreStoryCamera();updateDraftState();
  if(reopen&&workspace.view==='customer')reopenContentView(stash.contentView,stash.focusId);
}
$('#customer-nav').addEventListener('pointerdown',event=>{
  if(event.button!==0||event.pointerType==='touch')return;
  const button=event.target.closest('[data-customer]');if(!button)return;
  customerDrag={id:button.dataset.customer,y:event.clientY,moved:false,beforeId:null};
});
$('#customer-nav').addEventListener('pointermove',event=>{
  if(!customerDrag)return;
  if(!(event.buttons&1)){customerDrag=null;return;}
  if(!customerDrag.moved&&Math.abs(event.clientY-customerDrag.y)<6)return;
  event.preventDefault();customerDrag.moved=true;$('#customer-nav').setPointerCapture(event.pointerId);
  const buttons=[...document.querySelectorAll('#customer-nav [data-customer]')].filter(el=>el.dataset.customer!==customerDrag.id);
  const target=buttons.find(el=>event.clientY<el.getBoundingClientRect().top+el.getBoundingClientRect().height/2);
  customerDrag.beforeId=target?.dataset.customer||null;
  $('#customer-nav').classList.toggle('customer-insert-end',!target);
  document.querySelectorAll('#customer-nav [data-customer]').forEach(button=>button.classList.toggle('customer-insert-before',button===target));
});
function finishCustomerDrag(event) {
  const completed=customerDrag;customerDrag=null;
  $('#customer-nav').classList.remove('customer-insert-end');
  document.querySelectorAll('#customer-nav [data-customer]').forEach(button=>button.classList.remove('customer-insert-before'));
  renderCustomerRail();
  if(!completed?.moved)return;
  suppressCustomerClick=true;setTimeout(()=>suppressCustomerClick=false,0);
  if(event.type!=='pointercancel'){
    afterSave(reorderCustomer(completed.id,completed.beforeId),()=>{
      $(`#customer-nav [data-customer="${CSS.escape(completed.id)}"]`)?.focus({preventScroll:true});
    });
  }
}
$('#customer-nav').addEventListener('pointerup',finishCustomerDrag);
$('#customer-nav').addEventListener('pointercancel',finishCustomerDrag);
document.addEventListener('click',event=>{
  if(suppressCustomerClick&&event.composedPath().includes($('#customer-nav'))){suppressCustomerClick=false;event.preventDefault();event.stopImmediatePropagation();}
},true);
$('#customer-nav').addEventListener('keydown',event=>{
  const button=event.target.closest('[data-customer]');
  if(button&&event.altKey&&['ArrowUp','ArrowDown'].includes(event.key)){
    event.preventDefault();const id=button.dataset.customer;
    afterSave(shiftCustomer(id,event.key==='ArrowUp'?-1:1),()=> $(`#customer-nav [data-customer="${CSS.escape(id)}"]`)?.focus());
  }
});
$('#inspector').addEventListener('input',event=>{const form=event.target.closest('form');if(form)captureForm(form);});
$('#inspector').addEventListener('change',event=>{const form=event.target.closest('form');if(form)captureForm(form);});
const hasDrafts=()=>dirty||inlineChanged()||!!knowMe?.hasDraft()||!!wikiView?.hasDraft()||!!architectureView?.hasDraft()||!!projectFocus?.hasDraft()||
  $('#customer-dialog').open&&$('#customer-name').value!==$('#customer-name').defaultValue||
  !!renameEdit&&renameDraftFor(renameEdit.customer.id)||
  $('#customer-shortcut-dialog').open&&$('#customer-shortcut').value!==$('#customer-shortcut').defaultValue||
  !!logoRequest||
  !!pendingNodeTrack||!!hosted?.saving||!!hosted?.recovery()||saveFailed;
window.addEventListener('beforeunload',event=>{
  if(hosted){if(hosted.leaving||!hasDrafts())return;}
  else if(contentView==='wiki'){if(!hasDrafts())return;}
  else {flushNodeEditor();if(leaveSpecialView()&&!dirty&&!inlineChanged())return;}
  event.preventDefault();event.returnValue='';
});
function save() {
  if(shareMode)return false;
  if(hosted&&(hosted.saving||hosted.blocked||hosted.conflict||hosted.recovery()))return false;
  syncCustomer();
  if (storageBlocked) { saveFailed=true;setSaveStatus('⚠ 原存储受保护，请导入备份恢复','error'); return; }
  return writeWorkspace(workspace,undefined,()=>{saveFailed=false;updateDraftState();return true;},error=>{
    saveFailed=true;
    if(hosted){updateHostedStatus();notify(error.message,true);}
    else {setSaveStatus(localFailKey(),'error');notify(t('本机保存失败：{error}。请立即导出备份。',{error:error.message}),true);}
    return false;
  });
}
function checkpoint(graph=data) {
  if(shareMode)return false;
  lastProjectEdit=null;lastKnowMeEdit=null;redoStacks.delete(history);
  const snapshot=structuredClone(graph);history.push(snapshot);
  knowMeHistory.set(snapshot,structuredClone(currentCustomer().knowMeCards));
  architectureHistory.set(snapshot,currentCustomer().architectureDiagrams);
  if(history.length>30)history.shift();
}
function saveKnowMeCards(cards,meta={}) {
  if(shareMode)return false;
  let valid,key;
  try {
    const group=meta.historyGroup;
    if(group!==undefined&&group!==null&&(typeof group!=='string'||!group.trim()||group.length>200))throw new Error(t('自动保存的撤销分组无效，未保存本次修改。'));
    key=group===undefined||group===null?null:JSON.stringify([workspace.activeCustomerId,group]);
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
    valid=validateKnowMeCards(cards);
    if(JSON.stringify(valid)===JSON.stringify(currentCustomer().knowMeCards))return true;
  }catch(error){return report(error);}
  return writeWorkspace({...workspace,customers:workspace.customers.map(customer=>customer.id===workspace.activeCustomerId?{...customer,graph:nodeDraft?.before||data,knowMeCards:valid}:customer)},{allowTyping:meta.historyGroup?.startsWith('know-me:text:')},()=>{
    if(!key||lastKnowMeEdit?.key!==key||lastKnowMeEdit.snapshot!==history.at(-1))checkpoint();
    lastKnowMeEdit=key?{key,snapshot:history.at(-1)}:null;
    currentCustomer().knowMeCards=valid;saveFailed=false;
    updateDraftState();
    return true;
  },report);
  function report(error){
    saveFailed=true;if(hosted)updateHostedStatus();else setSaveStatus(localFailKey(),'error');
    notify(error.message,true);return false;
  }
}
function saveWikiPages(customer,pages,previous) {
  if(shareMode)return false;
  try {
    if(workspace.view!=='customer'||contentView!=='wiki'||customer!==currentCustomer()||customerWiki(customer)!==previous)throw new Error(t('wiki.error.changed'));
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
    if(externalWorkspaceChange)throw new Error(t('import.error.external'));
    pages=validateWikiPages(pages);
  }catch(error){return report(error);}
  return writeWorkspace({...workspace,customers:workspace.customers.map(item=>item===customer?
    {...item,graph:nodeDraft?.before||data,wikiPages:pages}:item)},
    {enforceBackupLimit:true,backupLimitMessage:'wiki.error.backupSize'},()=>{
      customer.wikiPages=pages;saveFailed=false;
      updateDraftState();return true;
    },report);
  function report(error){saveFailed=true;if(hosted)updateHostedStatus();else setSaveStatus(localFailKey(),'error');throw error;}
}
function saveArchitecture(customer,diagrams) {
  if(shareMode)return false;
  if(workspace.view!=='customer'||contentView!=='architecture'||customer!==currentCustomer())throw new Error(t('architecture.error.changed'));
  let valid;
  try {
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
    valid=validateArchitectureDiagrams(diagrams);
    if(JSON.stringify(valid)===JSON.stringify(customer.architectureDiagrams))return true;
  }catch(error){return report(error);}
  return writeWorkspace({...workspace,customers:workspace.customers.map(item=>item===customer?
    {...item,graph:nodeDraft?.before||data,architectureDiagrams:valid}:item)},
    {enforceBackupLimit:true,backupLimitMessage:'architecture.error.backupSize'},()=>{
      checkpoint();customer.architectureDiagrams=valid;saveFailed=false;
      updateDraftState();
      return true;
    },report);
  function report(error){saveFailed=true;if(hosted)updateHostedStatus();else setSaveStatus(localFailKey(),'error');throw error;}
}
function commit(next) {
  if(shareMode)return false;
  if(hosted)return afterSave(commitAtomicNodes(next),saved=>{if(saved)render();return saved;});
  try { next = validateData(next); }
  catch (error) { notify(error.message, true); return false; }
  checkpoint(); data = next; render(); save(); return true;
}
function measureAndLayout(updateDataPositions=true,{elements=nodeLayer.children,projected=false,visible,previewWidth=false}={}) {
  if(workspace.view==='home'||contentView!=='story')return;
  if(updateDataPositions)languageLayoutOnly=false;
  const changed=previewWidth?new Set():null,previous=previewWidth?new Map(displayGraph.nodes.map(n=>[n.id,n])):null;
  for(const el of elements){
    const id=el.dataset.id,style=getComputedStyle(el),width=parseFloat(style.width),height=parseFloat(style.height);
    if(changed&&(width!==sizes[id]?.width||height!==sizes[id]?.height))changed.add(id);
    sizes[id]={width,height,cornerRadius:parseFloat(style.borderTopLeftRadius)};
  }
  if(!projected)rebuildProjection();
  visible??=visibleGraph(displayGraph);
  displayGraph={...displayGraph,nodes:compactLayout(displayGraph,sizes,visible)};
  const placed=new Map(displayGraph.nodes.map(n=>[n.id,n]));
  if(updateDataPositions&&!hosted)data.nodes=data.nodes.map(n=>placed.has(n.id)?{...n,x:placed.get(n.id).x,y:placed.get(n.id).y}:n);
  for(const el of nodeLayer.children){
    const id=el.dataset.id,{x,y}=placed.get(id),old=previous?.get(id);
    if(changed){
      if(old?.x===x&&old.y===y)continue;
      changed.add(id);
    }
    const position=`translate(${x}px, ${y}px)`;
    if(changed||el.style.transform!==position)el.style.transform=position;
  }
  if(changed){
    if(!edgeLayer.classList.contains('story-width-preview')){
      edgeLayer.classList.add('story-width-preview');
      // The camera is stationary during resize; don't re-layer the whole moving-card canvas.
      world.style.willChange='auto';
    }
    const affected=new Set();
    for(const id of changed)for(const view of solidEdgesByNode.get(id)??[])affected.add(view);
    for(const {edge,path} of affected){
      const d=containmentPath(placed.get(edge.source),placed.get(edge.target),sizes);
      if(path.getAttribute('d')!==d)path.setAttribute('d',d);
    }
  }else drawEdges(visible,placed);
}
function transform() {
  world.style.transform=`translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})`;
  const percent=`${Math.round(camera.zoom*100)}%`;
  if(zoomLabel.textContent!==percent)zoomLabel.textContent=percent;
}
function cameraChanged() {
  if(data.nodes.length&&!storyCameras.has(workspace.activeCustomerId))storyCameras.set(workspace.activeCustomerId,camera);
  transform();
}
function updateGraphCount(visible=visibleGraph(displayGraph)) {
  setText($('#graph-count'),'{visible} / {total} 个节点 · {relations} 条关联{packages}{selected}',{visible:visible.nodes.filter(node=>!node.workPackage).length,total:data.nodes.length,relations:data.edges.length,packages:packageNodes.size?{key:' · {count} 个工作项',params:{count:packageNodes.size}}:'',selected:selectedIds.size>1?{key:' · 已选 {count} 个节点',params:{count:selectedIds.size}}:''});
}
// Shared port stubs skip the halo so it never knocks out the hierarchy line leaving the same point.
function trimSharedPorts(points){
  if(points.length<3)return points;
  const toward=(p,q)=>({x:p.x+Math.sign(q.x-p.x)*Math.min(8,Math.abs(q.x-p.x)),y:p.y+Math.sign(q.y-p.y)*Math.min(8,Math.abs(q.y-p.y))});
  return [toward(points[0],points[1]),...points.slice(1,-1),toward(points.at(-1),points.at(-2))];
}
function drawRelationshipEdges(nodes,edges,byId) {
  const dashed=edges.filter(edge=>edge.type!=='contains');
  const boxes=nodes.map(({id})=>{const n=byId.get(id);return {id,x:n.x,y:n.y,width:sizes[id]?.width||n.width||WIDTH,height:sizes[id]?.height||150};});
  const chipSizes=new Map();
  for(const edge of dashed)if(edge.type!=='relates'){const b=measureRelationshipLabel(t(RELATIONS[edge.type]));chipSizes.set(edge.id,{w:Math.ceil(b.width)+12,h:16});}
  // Routing only depends on geometry and labels, so selection-only redraws reuse the last layout.
  const key=JSON.stringify([boxes,dashed.map(e=>[e.id,e.source,e.target,e.type]),[...chipSizes]]);
  if(relationshipLayoutCache?.key!==key){
    const routes=routeRearRelationships(boxes,dashed,{labels:chipSizes});
    relationshipLayoutCache={key,routes,chips:placeRelationshipChips(routes,boxes,chipSizes)};
    // Guard: a dashed relationship must never run underneath an unrelated card.
    const collisions=relationshipCollisions(routes,boxes,dashed);
    edgeLayer.dataset.collisions=String(collisions.length);
    if(collisions.length)console.error('Relationship lines cross unrelated nodes',collisions.map(({edge,node})=>({edge,node})));
  }
  const {routes,chips}=relationshipLayoutCache,labels=[],activeLabels=[];
  // Layering: idle relationship lines (and their halos) under all hierarchy lines; selected lines on top.
  const layers={cross:[],contains:[],active:[]},layerEdges={cross:[],contains:[],active:[]},drawn=[];
  edges.forEach(e=>{
    const a=byId.get(e.source),b=byId.get(e.target),active=selectedIds.has(e.source)||selectedIds.has(e.target);
    layerEdges[active?'active':e.type==='contains'?'contains':'cross'].push(e);
    if(e.type==='contains')return (active?layers.active:layers.contains).push(`<g class="edge ${active?'edge-active':''}" data-source="${esc(e.source)}" data-target="${esc(e.target)}" data-type="${e.type}"><path d="${containmentPath(a,b,sizes)}"/></g>`);
    const meaning=t(RELATIONS[e.type]),radius=Math.min(sizes[a.id]?.cornerRadius??8,sizes[b.id]?.cornerRadius??8,8);
    const route=routes.get(e.id),d=roundedRelationshipPath(route,radius,boxes),chip=chips.get(e.id),halo=roundedRelationshipPath(trimSharedPorts(route),radius,boxes);
    drawn.push(d);
    if(chip)(active?activeLabels:labels).push(`<g data-edge-label="${esc(e.id)}" data-chip-for="${esc(e.source)} ${esc(e.target)}" class="edge-chip${active?' edge-label-active':''}" transform="translate(${chip.x} ${chip.y})"><rect x="${-chip.w/2}" y="${-chip.h/2}" width="${chip.w}" height="${chip.h}" rx="4"/><text class="edge-label" text-anchor="middle" dominant-baseline="central">${esc(meaning)}</text></g>`);
    (active?layers.active:layers.cross).push(`<g class="edge cross ${active?'edge-active':''}" data-edge="${esc(e.id)}" data-source="${esc(e.source)}" data-target="${esc(e.target)}" data-type="${e.type}"><title>${esc(meaning)}${getLocale()==='zh'?'：':': '}${esc(a.title)} → ${esc(b.title)}</title><path class="edge-halo" d="${halo}"/>${[route[0],route.at(-1)].map(p=>`<circle class="edge-port" cx="${p.x+2.5}" cy="${p.y}" r="2.5"/>`).join('')}<path d="${d}"/></g>`);
  });
  // Idle dashes come from one shared bundle: overlapping runs are drawn once, phase-locked to the canvas.
  const period=RELATION_DASH_PERIOD;
  const bundle=bundleRelationshipPaths(drawn,period).map(({d,offset})=>`<path d="${d}" style="stroke-dashoffset:${offset}"/>`).join('');
  const lines=[`<g class="edge-bundle">${bundle}</g>`,...layers.cross,...layers.contains,...layers.active].join('');
  return {lines,labels,activeLabels,order:[...layerEdges.cross,...layerEdges.contains,...layerEdges.active]};
}
function drawEdges({nodes,edges}=visibleGraph(displayGraph),byId=new Map(nodes.map(n=>[n.id,n]))) {
  const {lines,labels,activeLabels,order}=drawRelationshipEdges(nodes,edges,byId);
  edgeLayer.innerHTML=`${lines}<g class="edge-labels"><g>${labels.join('')}</g><g>${activeLabels.join('')}</g></g>`;
  edgeLayer.classList.toggle('has-active',edges.some(e=>selectedIds.has(e.source)||selectedIds.has(e.target)));
  indexEdgeViews(order);
}
function indexEdgeViews(edges) {
  const labelById=new Map([...edgeLayer.querySelectorAll('[data-edge-label]')].map(el=>[el.dataset.edgeLabel,el]));
  solidEdgesByNode=new Map();
  const groups=[...edgeLayer.children].filter(el=>el.classList.contains('edge'));
  edgeViews=edges.map((edge,index)=>{
    const group=groups[index];
    const view={edge,group,path:group.lastElementChild,label:labelById.get(edge.id)};
    if(edge.type==='contains')for(const id of [edge.source,edge.target]){
      if(!solidEdgesByNode.has(id))solidEdgesByNode.set(id,[]);
      solidEdgesByNode.get(id).push(view);
    }
    return view;
  });
  if(edgeLayer.classList.contains('story-width-preview')){
    edgeLayer.classList.remove('story-width-preview');
    world.style.removeProperty('will-change');
  }
}
function paintStorySelection() {
  for(const el of nodeLayer.children)el.classList.toggle('selected',selectedIds.has(el.dataset.id));
  const labels=edgeLayer.lastElementChild;
  for(const {edge,group,label} of edgeViews){
    const active=selectedIds.has(edge.source)||selectedIds.has(edge.target);
    group.classList.toggle('edge-active',active);
    if(!label||label.classList.contains('edge-label-active')===active)continue;
    label.classList.toggle('edge-label-active',active);
    labels.children[Number(active)].append(label);
  }
  // Restack: idle relationship lines, then hierarchy lines, then selected lines; labels stay last.
  const rank=view=>view.group.classList.contains('edge-active')?2:view.edge.type==='contains'?1:0;
  edgeViews=[...edgeViews].sort((a,b)=>rank(a)-rank(b));
  for(const view of edgeViews)edgeLayer.insertBefore(view.group,labels);
  edgeLayer.classList.toggle('has-active',edgeViews.some(view=>view.group.classList.contains('edge-active')));
  updateGraphCount();
}
function measureRelationshipLabel(value) {
  if(relationshipLabelBounds.has(value))return relationshipLabelBounds.get(value);
  const svg=$('#edges'),text=document.createElementNS(svg.namespaceURI,'text');
  text.setAttribute('class','edge-label');text.setAttribute('visibility','hidden');
  text.setAttribute('text-anchor','middle');text.setAttribute('dominant-baseline','central');text.textContent=value;
  svg.append(text);
  const {x,y,width,height}=text.getBBox(),bounds={x,y,width,height};text.remove();
  relationshipLabelBounds.set(value,bounds);return bounds;
}
function patchCanvasElement(current,desired) {
  const editing=current.matches('.node.inline-editing');
  if(editing)desired.classList.add('inline-editing');
  for(const attribute of [...current.attributes])if(!desired.hasAttribute(attribute.name))current.removeAttribute(attribute.name);
  for(const attribute of desired.attributes)if(current.getAttribute(attribute.name)!==attribute.value)current.setAttribute(attribute.name,attribute.value);
  if(editing)return;
  const key=(node,index)=>node.nodeType===1?(node.getAttribute('class')?.split(' ')[0]||node.tagName):`text:${index}`;
  const existing=new Map([...current.childNodes].map((node,index)=>[key(node,index),node])),retained=new Set();
  let index=0;
  for(const node of [...desired.childNodes]){
    const old=existing.get(key(node,index)),child=old?.nodeType===node.nodeType&&old?.nodeName===node.nodeName?old:node;
    if(child!==node){
      if(child.nodeType===1)patchCanvasElement(child,node);else if(child.textContent!==node.textContent)child.textContent=node.textContent;
    }
    if(current.childNodes[index]!==child)current.insertBefore(child,current.childNodes[index]||null);
    retained.add(child);index++;
  }
  for(const child of [...current.childNodes])if(!retained.has(child))child.remove();
}
function storyMatches() {
  const term=query.toLowerCase(),matches=new Set();
  if(term)for(const n of data.nodes)if(`${n.title} ${n.subtitle} ${n.detail} ${n.owner}`.toLowerCase().includes(term))matches.add(n.id);
  $('#empty-search').hidden=!!data.nodes.length&&(!term||matches.size>0);
  return matches;
}
function storyCardContext() {
  const colors=nodeColors(data);
  if(packageNodes.size)for(const [id,color]of nodeColors(displayGraph))if(!colors.has(id))colors.set(id,color);
  const tracksByPrimary=new Map(listTracks(data).map(track=>[track.primary.id,track]));
  const parents=new Set(data.edges.filter(edge=>edge.type==='contains').map(edge=>edge.source));
  return {colors,tracksByPrimary,parents,matches:storyMatches()};
}
function storyFoldButton(n) {
  const folded=storyCollapsed(n);
  return `<button class="collapse" data-collapse="${esc(n.id)}" ${attr('title',folded?'展开子节点':'折叠子节点')} ${attr('aria-label',folded?'展开 {name}':'折叠 {name}',{name:n.title})} aria-expanded="${!folded}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 6H9${folded?'M6 3V9':''}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>`;
}
const storyCardTitle='{kind}{project}{owner} · 双击卡片编辑；Ctrl 单击多选；Enter 同级，Tab 子项';
function storyCardTitleParams(node,track) {
  return {
    kind:{key:node.workPackage?'项目工作项':TYPES[node.type]},
    project:track?{key:' · 项目 · {status}',params:{status:{key:track.board.status}}}:'',
    owner:node.owner?` · ${node.owner}`:''
  };
}
function storyTrackBadge(id) {
  return `<button class="project-badge" data-project="${esc(id)}" ${attr('title','打开项目看板')}>TRACK</button>`;
}
function storyCardMarkup(n,{colors,tracksByPrimary,parents,matches}) {
  const match=!query||!!n.workPackage||matches.has(n.id);
  const track=tracksByPrimary.get(n.id);
  return `<article class="node type-${n.type} ${selectedIds.has(n.id)?'selected':''} ${match?'':'dim'} custom-left ${n.highlighted?'highlighted':''} ${n.workPackage?'work-package-node':''} ${n.workPackage?.completed?'package-completed':''}" data-id="${esc(n.id)}" ${n.workPackage?`data-work-package="${esc(n.workPackage.id)}"`:''} style="width:${n.width||WIDTH}px;--left-color:${colors.get(n.id).actual};--highlight-color:${n.highlightColor||DEFAULT_HIGHLIGHT_COLOR}" tabindex="0" aria-label="${esc(n.title)}" ${attr('title',storyCardTitle,storyCardTitleParams(n,track))}>
    ${n.highlighted?`<span class="node-bookmark" ${attr('aria-label','书签高亮')}></span>`:''}
    <div class="node-main"><span class="node-drag-space" aria-hidden="true"></span><h3>${showIcons?`<svg class="node-type-icon" data-node-icon="${n.type}" viewBox="0 0 24 24" role="img" ${attr('aria-label',TYPES[n.type])}><path d="${TYPE_ICONS[n.type]}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`:''}${esc(n.title)}</h3>${track?storyTrackBadge(n.id):''}${n.workPackage?`<button class="package-mini" data-complete-work="${esc(n.workPackage.id)}" ${attr('aria-label',n.workPackage.completed?'恢复未完成':'标记完成')} ${attr('title',n.workPackage.completed?'恢复未完成':'标记完成')}>${n.workPackage.completed?'✓':'□'}</button>`:''}${parents.has(n.id)?storyFoldButton(n):''}</div>
    ${n.workPackage?`<time class="package-date" ${n.workPackage.date?`datetime="${n.workPackage.date}"`:''}>${n.workPackage.date||ui('未排期')}</time>`:''}
    ${n.subtitle?.trim()?`<div class="node-secondary">${esc(n.subtitle)}</div>`:''}<button class="node-resize${drag?.mode==='resize'&&drag.id===n.id?' node-resize--active':''}" data-resize="${esc(n.id)}" role="separator" aria-orientation="vertical" ${attr('aria-label','调整 {name} 宽度',{name:n.title})} aria-valuemin="${MIN_WIDTH}" aria-valuemax="${MAX_WIDTH}" aria-valuenow="${n.width||WIDTH}" ${attr('title','拖动调整卡片宽度（{min}–{max}px），或用左右方向键',{min:MIN_WIDTH,max:MAX_WIDTH})}></button></article>`;
}
function paintStoryTrack(node,track) {
  const card=nodeLayer.querySelector(`[data-id="${CSS.escape(node.id)}"]`);
  if(!card)return;
  const badge=card.querySelector('.project-badge'),params=storyCardTitleParams(node,track);
  if(track&&!badge)card.querySelector('h3').insertAdjacentHTML('afterend',storyTrackBadge(node.id));
  else if(!track)badge?.remove();
  card.title=t(storyCardTitle,params);
  card.dataset.i18nTitleParams=JSON.stringify(params);
  if(parseFloat(getComputedStyle(card).height)!==sizes[node.id]?.height)measureAndLayout(false,{elements:[card]});
}
function renderStoryVisibility() {
  rebuildProjection();
  const visible=visibleGraph(displayGraph),context=storyCardContext(),ids=new Set(visible.nodes.map(n=>n.id));
  const retained=new Map(),measure=[];
  for(const card of [...nodeLayer.children]){
    if(ids.has(card.dataset.id))retained.set(card.dataset.id,card);
    else card.remove();
  }
  const template=document.createElement('template');
  template.innerHTML=visible.nodes.filter(n=>!retained.has(n.id)).map(n=>storyCardMarkup(n,context)).join('');
  const added=new Map([...template.content.children].map(el=>[el.dataset.id,el]));
  for(const [index,n] of visible.nodes.entries()){
    const card=retained.get(n.id)||added.get(n.id),width=`${n.width||WIDTH}px`;
    if(added.has(n.id))measure.push(card);
    else {
      const color=context.colors.get(n.id).actual;
      if(card.style.getPropertyValue('--left-color')!==color)card.style.setProperty('--left-color',color);
      card.classList.toggle('dim',Boolean(query&&!n.workPackage&&!context.matches.has(n.id)));
      const button=card.querySelector('.collapse');
      if(button&&button.getAttribute('aria-expanded')!==String(!storyCollapsed(n))){
        template.innerHTML=storyFoldButton(n);patchCanvasElement(button,template.content.firstElementChild);
      }
      if(card.style.width!==width){
        card.style.width=width;card.querySelector('.node-resize').setAttribute('aria-valuenow',n.width||WIDTH);measure.push(card);
      }
    }
    if(nodeLayer.children[index]!==card)nodeLayer.insertBefore(card,nodeLayer.children[index]||null);
  }
  updateGraphCount(visible);
  measureAndLayout(false,{elements:measure,projected:true,visible});
}
function updateUndoButton() {
  $('#undo').disabled=!history.length&&!workspaceUndo;
  $('#undo').title=t(history.length?'撤销当前工作区最近一次操作':workspaceUndo?'customer.undoImport':'没有可撤销的操作');
  const canRedo=!shareMode&&redoStack().length>0;
  $('#redo').disabled=!canRedo;
  $('#redo').title=t(canRedo?'重做最近一次撤销的操作':'没有可重做的操作');
}
function render(preserveNodes=false,refreshInspector=true,updateDataPositions=true) {
  renderNavigation();
  rebuildProjection();
  if(selected===null)selectedIds.clear();
  else if(!selectedIds.has(selected))selectedIds=new Set([selected]);
  selectedIds=new Set([...selectedIds].filter(id=>data.nodes.some(node=>node.id===id)||packageNodes.has(id)));
  if(selected&&!selectedIds.has(selected))selected=[...selectedIds].at(-1)||null;
  if(contentView!=='story'){updateDraftState();return;}
  const visible=visibleGraph(displayGraph),context=storyCardContext();
  $('#empty-search').innerHTML=data.nodes.length?ui('未找到匹配节点'):`${ui('这是一个空白工作区。')}<br>${ui('点击「＋ 新建节点」添加根节点或第一项内容。')}`;
  const markup=visible.nodes.map(n=>storyCardMarkup(n,context)).join('');
  if(preserveNodes){
    const template=document.createElement('template');template.innerHTML=markup;
    const existing=new Map([...nodeLayer.children].map(el=>[el.dataset.id,el]));
    const retained=new Set();let index=0;
    for(const node of [...template.content.children]){
      const current=existing.get(node.dataset.id)||node;
      if(current!==node)patchCanvasElement(current,node);
      if(nodeLayer.children[index]!==current)nodeLayer.insertBefore(current,nodeLayer.children[index]||null);
      index++;retained.add(current);
    }
    for(const node of [...nodeLayer.children])if(!retained.has(node))node.remove();
  }else nodeLayer.innerHTML=markup;
  updateGraphCount(visible);
  updateUndoButton();
  measureAndLayout(updateDataPositions,{projected:true,visible}); if(refreshInspector)renderInspector(); transform();updateDraftState();
}
function options(object, selectedValue) { return Object.entries(object).map(([v,label])=>`<option value="${esc(v)}" data-i18n="${esc(label)}" ${v===selectedValue?'selected':''}>${esc(t(label))}</option>`).join(''); }
function colorDescription(value) {
  const c=PALETTE.find(c=>c.value===value);
  if(!c)throw new Error(t('颜色无法匹配预设色卡。'));
  return t(c.name);
}
function colorPicker(field,label,value,allowDefault=false,automatic='',enabled=true) {
  const actual=value||automatic;
  const bookmark=field==='highlightColor';
  return `<fieldset class="color-picker" data-picker="${field}" data-auto-color="${automatic}"><legend data-i18n="${esc(label)}">${esc(t(label))}</legend><input type="hidden" name="${field}" value="${value}">${bookmark?`<input type="hidden" name="highlighted" value="${enabled}">`:''}${bookmark||allowDefault?`<div class="color-actions"><button type="button" class="color-reset" data-color-field="${field}" data-color-value="" aria-pressed="${bookmark?!enabled:value===''}">${ui(bookmark?'无':'继承分支配色')}</button>${allowDefault?`<button type="button" class="color-reset" data-color-descendants>${ui('子项继承配色')}</button>`:''}</div>`:''}<div class="palette-grid" role="group" ${attr('aria-label',`${label}色卡`)}>${[...PALETTE].sort((a,b)=>a.row-b.row||a.column-b.column).map(c=>`<button type="button" class="color-swatch" data-color-field="${field}" data-color-value="${c.value}" ${attr('aria-label',c.name)} aria-pressed="${enabled&&actual===c.value}" style="background:${c.value};color:${c.rgb[0]*.299+c.rgb[1]*.587+c.rgb[2]*.114>155?'#263b30':'#FFFFFF'}"><span>✓</span></button>`).join('')}</div></fieldset>`;
}
function updateColorPicker(picker,value) {
  const automatic=picker.dataset.autoColor,actual=value||automatic,bookmark=picker.dataset.picker==='highlightColor',enabled=!bookmark||picker.closest('form').elements.highlighted.value==='true';
  picker.querySelectorAll('.color-swatch').forEach(button=>button.setAttribute('aria-pressed',enabled&&button.dataset.colorValue===actual));
  picker.querySelector('[data-color-field].color-reset')?.setAttribute('aria-pressed',bookmark?!enabled:value==='');
}
function updateTypeButtons(form) {
  form.querySelectorAll('[data-node-type]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.nodeType===form.elements.type.value)));
}
function commitNodeDetails(next,form,fields=[],deleting=false,{allowTyping=false}={}) {
  captureForm(form);
  const submitted=snapshotForm(form);
  return afterSave(commitAtomicNodes(next,{allowTyping}),saved=>{
    if(!saved)return false;
    if(deleting){clearTimeout(nodeEditor?.timer);nodeEditor=null;discardEntityDrafts(selected);selected=null;render();return true;}
    const node=data.nodes.find(node=>node.id===(form.dataset.nodeId||selected)),baseline=formBaselines.get(form);
    for(const field of fields){
      const input=form.elements.namedItem(field);
      if(['title','subtitle'].includes(field))baseline[field]=submitted[field];
      else {
        if(input.type==='checkbox')input.checked=node[field];else input.value=String(node[field]);
        baseline[field]=input.type==='checkbox'?input.checked:input.value;
      }
    }
    const picker=form.querySelector('[data-picker="leftColor"]');
    picker.dataset.autoColor=nodeColors(data).get(node.id).automatic;
    form.querySelectorAll('.color-picker').forEach(picker=>updateColorPicker(picker,form.elements[picker.dataset.picker].value));
    captureForm(form);render(true,false);return true;
  });
}
function commitAtomicNodes(next,{rethrow=false,nextWiki=customerWiki(currentCustomer()),wikiRetarget=null,allowTyping=false,gesture=false}={}) {
  if(shareMode)return false;
  const hadRecovery=!!hosted?.recovery();
  try {
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
    next=validateData(next);
    if(JSON.stringify(next)===JSON.stringify(data)&&nextWiki===customerWiki(currentCustomer()))return true;
  }catch(error){return report(error);}
  return writeWorkspace({...workspace,customers:workspace.customers.map(customer=>customer.id===workspace.activeCustomerId?{...customer,graph:next,...wikiField(nextWiki)}:customer)},{allowTyping},()=>{
    const recovered=saveFailed,wikiChanged=nextWiki!==customerWiki(currentCustomer());
    checkpoint();data=next;
    if(wikiChanged){
      if(wikiRetarget)wikiRetargets.set(history.at(-1),wikiRetarget);
      setCustomerWiki(currentCustomer(),nextWiki);wikiView?.refresh();
    }
    saveFailed=false;dragFailed=false;
    if(recovered&&!hosted)notify(t('节点修改已保存到本机。'));
    return true;
  },report);
  function report(error){
    // A drag or resize is put back on screen, so its unsaved write is dropped instead of being retried later.
    // Conflicts, expired sessions and a full local store keep their own guidance.
    if(gesture&&!(hosted?hosted.conflict||hosted.blocked:localFailed)){
      if(hosted&&!hadRecovery)hosted.discardRecovery();
      dragFailed=true;if(hosted){saveFailed=!!hosted.recovery();updateHostedStatus();}else renderSaveBanner();
      notify(t('save.drag.lead'),true);return false;
    }
    saveFailed=true;if(hosted)updateHostedStatus();else setSaveStatus(localFailKey(),'error');
    if(rethrow)throw error;
    notify(t('节点保存失败：{error}，原配置未更改。',{error:error.message}),true);return false;
  }
}
function flushNodeEditor() {
  const session=nodeEditor;
  if(!session||session.composing||drag||inlineEdit||pendingNodeTrack||hosted?.saving||hosted?.blocked||session.customerId!==workspace.activeCustomerId)return false;
  clearTimeout(session.timer);session.timer=null;
  const current=snapshotForm(session.form),baseline=formBaselines.get(session.form),fields={};
  for(const field of ['title','subtitle'])if(current[field]!==baseline[field])fields[field]=current[field];
  if(!Object.keys(fields).length)return true;
  if(!current.title.trim()){
    session.form.elements.title.setCustomValidity(t('标题不能为空。'));session.form.elements.title.setAttribute('aria-invalid','true');
    captureForm(session.form);saveFailed=true;setSaveStatus('⚠ 标题未保存 · 输入已保留','error');notify(t('标题不能为空，输入已保留。'),true);return false;
  }
  const next=structuredClone(data),node=next.nodes.find(node=>node.id===session.id);
  if(!node)return false;
  Object.assign(node,fields);
  return afterSave(commitNodeDetails(next,session.form,Object.keys(fields),false,{allowTyping:true}),saved=>{
    if(saved&&hosted&&nodeEditor===session&&!session.composing&&['title','subtitle'].some(field=>session.form.elements[field].value!==current[field]))session.schedule();
    return saved;
  });
}
function stopNodeEditor(savePending=true) {
  if(!nodeEditor)return;
  if(savePending){flushNodeEditor();captureForm(nodeEditor.form);}
  clearTimeout(nodeEditor.timer);nodeEditor=null;
}
function attachNodeEditor(form,id) {
  form.dataset.nodeId=id;
  const session={form,id,customerId:workspace.activeCustomerId,composing:false,timer:null};nodeEditor=session;
  const schedule=session.schedule=()=>{clearTimeout(session.timer);session.timer=setTimeout(()=>{if(nodeEditor===session)flushNodeEditor();},350);};
  for(const field of ['title','subtitle']){
    const input=form.elements[field];
    input.oninput=()=>{input.setCustomValidity('');input.removeAttribute('aria-invalid');captureForm(form);if(!session.composing)schedule();};
    input.addEventListener('compositionstart',()=>{session.composing=true;clearTimeout(session.timer);});
    input.addEventListener('compositionend',()=>{if(nodeEditor!==session)return;session.composing=false;captureForm(form);schedule();});
    input.onblur=event=>{if(nodeEditor===session&&event.relatedTarget!==form.elements.isProject)flushNodeEditor();};
  }
  if(!saveFailed&&['title','subtitle'].some(field=>form.elements[field].value!==formBaselines.get(form)[field]))schedule();
}
function paletteTabs(leftColor,highlightColor,automatic,highlighted) {
  return `<section class="palette-settings"><div class="color-tabs" role="tablist" ${attr('aria-label','色卡对象')}><button type="button" role="tab" data-palette-tab="node" aria-controls="node-palette">${ui('节点')}</button><button type="button" role="tab" data-palette-tab="bookmark" aria-controls="bookmark-palette">${ui('书签')}</button></div>${colorPicker('leftColor','节点',leftColor,true,automatic)}${colorPicker('highlightColor','书签',highlightColor,false,'',highlighted)}</section>`;
}
function applyPaletteTabs(form) {
  form.querySelectorAll('[data-palette-tab]').forEach(button=>{const active=button.dataset.paletteTab===paletteTab;button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;});
  for(const [field,tab]of [['leftColor','node'],['highlightColor','bookmark']]){
    const picker=form.querySelector(`[data-picker="${field}"]`);picker.id=tab==='node'?'node-palette':'bookmark-palette';picker.hidden=paletteTab!==tab;picker.setAttribute('role','tabpanel');
  }
}
function renderNodeTrackControls(form,track) {
  const checkbox=form.elements.isProject,status=form.querySelector('#node-track-state strong'),button=form.querySelector('.delete-track');
  const pending=pendingNodeTrack&&pendingNodeTrack.customer===currentCustomer()&&pendingNodeTrack.nodeId===form.dataset.nodeId;
  const count=track?.board.workPackages.filter(item=>item.boardRole==='lane').length??0;
  const state=pending?'saving':track?.paused?'paused':'active';
  const showCount=!pending&&track&&(!track.paused||count>0);
  const key=pending?'track.lifecycle.saving':showCount?'track.lifecycle.count':'';
  checkbox.checked=pending?pendingNodeTrack.enabled:Boolean(track&&!track.paused);
  if(pending)checkbox.setAttribute('aria-disabled','true');else checkbox.removeAttribute('aria-disabled');
  if(key)checkbox.setAttribute('aria-describedby','node-track-state');else checkbox.removeAttribute('aria-describedby');
  status.dataset.state=state;
  setText(status,key,showCount?{state:{key:`track.lifecycle.${state}`},count}:{});
  status.hidden=!key;
  button.hidden=!track||(track.paused&&!trackHasContent(track.board));
  button.disabled=pending;
  if(button.hidden)delete button.dataset.deleteTrack;else button.dataset.deleteTrack=track.id;
}
async function saveNodeTrack(form,nodeId) {
  if(shareMode)return false;
  const checkbox=form.elements.isProject,enabled=checkbox.checked,customer=currentCustomer();
  if(pendingNodeTrack){renderNodeTrackControls(form,trackForNode(nodeId));return;}
  const node=data.nodes.find(node=>node.id===nodeId);
  if(!node||form!==$('#node-form')){notify(t('track.lifecycle.selectionChanged'),true);return;}
  if(enabled===node.isProject)return;
  if(hosted){
    pendingNodeTrack={customer,nodeId,enabled};
    renderNodeTrackControls(form,trackForNode(nodeId));
    updateHostedStatus();
  }
  let saved=false;
  try {
    if(hosted&&!document.hidden)await new Promise(resolve=>{
      // Give the pending state a frame before validating and serializing the snapshot.
      const frame=requestAnimationFrame(()=>{clearTimeout(timeout);setTimeout(resolve,0);});
      const timeout=setTimeout(()=>{cancelAnimationFrame(frame);resolve();},100);
    });
    if(customer!==currentCustomer()){notify(t('track.lifecycle.selectionChanged'),true);return;}
    let next;
    try {next=prepareSelectedNodeUpdate(data,[nodeId],{isProject:enabled});}
    catch(error){notify(error.message,true);return;}
    saved=await commitAtomicNodes(next);
  }finally{
    pendingNodeTrack=null;settleSaveWaiters();
    if(customer===currentCustomer()){
      const track=trackForNode(nodeId),currentForm=$('#node-form');
      if(saved){
        syncCustomer();
        updateUndoButton();
        paintStoryTrack(node,enabled?track:null);
      }
      if(currentForm?.dataset.nodeId===nodeId){
        renderNodeTrackControls(currentForm,track);
        formBaselines.get(currentForm).isProject=currentForm.elements.isProject.checked;
        captureForm(currentForm);
      }else updateDraftState();
    }else updateDraftState();
  }
}
function refreshBatchControls(form=$('#batch-form')) {
  const nodes=data.nodes.filter(node=>selectedIds.has(node.id)),common=field=>new Set(nodes.map(node=>node[field]));
  const projects=common('isProject'),checkbox=form.elements.isProject;
  checkbox.checked=projects.size===1&&projects.has(true);checkbox.indeterminate=projects.size>1;
  checkbox.setAttribute('aria-checked',checkbox.indeterminate?'mixed':String(checkbox.checked));
  setText(form.querySelector('[data-project-mixed]'),projects.size>1?'混合':'');
  const types=common('type');form.elements.type.value=types.size===1?nodes[0].type:'';
  updateTypeButtons(form);setText(form.querySelector('[data-type-mixed]'),types.size>1?'混合':'');
  const colors=nodeColors(data);
  for(const field of ['leftColor','highlightColor']){
    const picker=form.querySelector(`[data-picker="${field}"]`),bookmark=field==='highlightColor';
    const values=new Set(nodes.map(node=>bookmark?node.highlightColor:colors.get(node.id).actual)),flags=common('highlighted');
    const mixed=values.size>1||bookmark&&flags.size>1;
    picker.dataset.mixed=String(mixed);setText(picker.querySelector('legend'),mixed?'混合值':bookmark?'书签':'节点');
    picker.querySelectorAll('[data-color-value]').forEach(button=>{
      const value=button.dataset.colorValue;
      const active=value?(!mixed&&values.has(value)&&(!bookmark||nodes.every(node=>node.highlighted))):nodes.every(node=>bookmark?!node.highlighted:!node.leftColor);
      button.setAttribute('aria-pressed',String(active));
    });
  }
  applyPaletteTabs(form);
}
function batchRelationMarkup() {
  const groups=commonNodeRelations(data,[...selectedIds]);
  return `<div class="section-title">${ui('节点关联')} <span>${ui('{count} 条共同关联',{count:groups.length})}</span></div><p class="relation-rule">${ui('共同关联按类型、目标和方向匹配。保存会覆盖与所选目标之间已有的虚线。')}</p>${selectedIds.size>2&&data.edges.some(edge=>selectedIds.has(edge.source)&&selectedIds.has(edge.target))?`<p class="subtle">${ui('选中节点之间的关联请单独编辑。')}</p>`:''}<div class="relations">${groups.map(group=>{
    const target=data.nodes.find(node=>node.id===group.target),readOnly=group.type==='contains';
    return `<div class="relation"><button type="button" class="relation-target" data-select="${esc(group.target)}"><small>${group.direction==='out'?'→':'←'} ${ui(RELATIONS[group.type])}</small><span>${esc(target.title)}</span></button>${readOnly?`<span class="subtle">${ui('包含关系请单独编辑')}</span>`:`<button type="button" class="remove-edge" data-batch-edit="${esc(group.key)}" ${attr('aria-label','编辑共同关联')}>✎</button><button type="button" class="remove-edge" data-batch-remove="${esc(group.key)}" ${attr('aria-label','删除共同关联')}>×</button>`}</div>`;
  }).join('')||`<p class="subtle">${ui('没有共同关联；各节点自己的关联已保留。')}</p>`}</div>`;
}
function batchPairMarkup(ids) {
  const nodes=ids.map(id=>data.nodes.find(node=>node.id===id)),relations=directNodeRelations(data,ids);
  const label=edge=>({direction:edge.source===ids[0]?'A → B':'B → A',type:{key:RELATIONS[edge.type]}});
  const relationLabel='{direction} · {type}';
  const dashedRelations=Object.fromEntries(Object.entries(RELATIONS).filter(([type])=>type!=='contains'));
  return `<h3 class="section-title" id="batch-pair-heading">${ui('两节点之间的关系')}</h3>
    <dl class="batch-pair-nodes">${nodes.map((node,index)=>`<dt>${index===0?'A':'B'}</dt><dd><strong>${esc(node.title)}</strong>${node.subtitle?`<small>${esc(node.subtitle)}</small>`:''}${nodes[0].title===nodes[1].title&&nodes[0].subtitle===nodes[1].subtitle?`<small>${esc(node.id)}</small>`:''}</dd>`).join('')}</dl>
    ${relations.length?`<ul class="batch-pair-edges">${relations.map(edge=>`<li>${ui(relationLabel,label(edge))}${edge.type==='contains'?` <small>${ui('只读')}</small>`:''}</li>`).join('')}</ul>`:`<p class="subtle">${ui('这两个节点还没有直接关系。')}</p>`}
    <form id="batch-pair-form">
      <label>${ui('要保存的关系')}<select name="edgeId"><option value="" data-i18n="新增或覆盖虚线">${esc(t('新增或覆盖虚线'))}</option>${relations.filter(edge=>edge.type!=='contains').map(edge=>`<option value="${esc(edge.id)}" data-i18n="${relationLabel}" data-i18n-params="${esc(JSON.stringify(label(edge)))}">${esc(t(relationLabel,label(edge)))}</option>`).join('')}</select></label>
      <div class="form-row"><label>${ui('关联类型')}<select name="type">${options(dashedRelations,'relates')}</select></label><label>${ui('关联方向')}<select name="direction"><option value="out">A → B</option><option value="in">B → A</option></select></label></div>
      <button type="submit" class="primary wide">${ui('保存关系')}</button>
    </form>`;
}
function bindBatchPairForm(edgeId='') {
  const form=$('#batch-pair-form');
  if(!form)return;
  const ids=[...selectedIds];
  const setFields=()=>{
    const edge=directNodeRelations(data,ids).find(edge=>edge.id===form.elements.edgeId.value);
    form.elements.type.value=edge?.type||'relates';
    form.elements.direction.value=edge&&edge.source!==ids[0]?'in':'out';
  };
  form.elements.edgeId.value=edgeId;
  form.elements.edgeId.onchange=setFields;setFields();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(selectedIds.size!==2||ids.some(id=>!selectedIds.has(id))){notify(t('请选择两个有效节点来编辑它们之间的关系。'),true);return;}
    const action={id:form.elements.edgeId.value,type:form.elements.type.value,direction:form.elements.direction.value};
    let update;
    try {update=saveDirectNodeRelation(data,ids,action,uid);}
    catch(error){notify(error.message,true);return;}
    if(!await commitAtomicNodes(update.graph))return;
    render(true,false);
    $('#batch-pair-relations').innerHTML=batchPairMarkup(ids);
    bindBatchPairForm(update.edgeId);
    $('#batch-pair-form button[type="submit"]').focus({preventScroll:true});
  };
}
function renderBatchInspector() {
  const nodes=data.nodes.filter(node=>selectedIds.has(node.id));
  $('#inspector').hidden=false;
  $('#inspector').innerHTML=`<div class="inspector-heading"><span>${ui('批量详情 · {count} 个节点',{count:nodes.length})}</span><button id="close-inspector" ${attr('aria-label','关闭详情')}>×</button></div>
    <form id="batch-form"><div class="node-detail-actions"><label class="checkbox-label"><input type="checkbox" name="isProject">${ui('作为项目跟进')} <span class="subtle" data-project-mixed></span></label><button type="button" id="delete-node" class="text-danger">${ui('删除节点')}</button></div>
    <fieldset class="node-type-picker"><legend>${ui('节点类型')} <span class="subtle" data-type-mixed></span></legend><input type="hidden" name="type"><div class="node-type-buttons" role="group" ${attr('aria-label','节点类型')}>${Object.entries(TYPES).map(([type,label])=>`<button type="button" data-node-type="${type}" aria-pressed="false">${ui(label)}</button>`).join('')}</div></fieldset>${paletteTabs('',DEFAULT_HIGHLIGHT_COLOR,'#454142',false)}</form>
    ${nodes.length===2?`<section id="batch-pair-relations" aria-labelledby="batch-pair-heading">${batchPairMarkup([...selectedIds])}</section>`:''}
    <section id="batch-relations">${batchRelationMarkup()}</section><form id="batch-edge-form"><input type="hidden" name="relationKey"><div class="form-row"><select name="type" ${attr('aria-label','关联类型')}>${Object.entries(RELATIONS).map(([type,label])=>{const key=type==='contains'?'包含（请单独编辑）':label;return `<option value="${type}" data-i18n="${esc(key)}" ${type==='relates'?'selected':''} ${type==='contains'?'disabled':''}>${esc(t(key))}</option>`;}).join('')}</select><select name="direction" ${attr('aria-label','关联方向')}><option value="out" data-i18n="当前 → 对方">${esc(t('当前 → 对方'))}</option><option value="in" data-i18n="对方 → 当前">${esc(t('对方 → 当前'))}</option></select></div><select name="target" ${attr('aria-label','关联目标')}><option value="" data-i18n="选择未选中的节点">${esc(t('选择未选中的节点'))}</option>${data.nodes.map(node=>`<option value="${esc(node.id)}" ${selectedIds.has(node.id)?`disabled data-i18n="{name}（已选，不是共同目标）" data-i18n-params="${esc(JSON.stringify({name:node.title}))}"`:''}>${esc(selectedIds.has(node.id)?t('{name}（已选，不是共同目标）',{name:node.title}):node.title)}</option>`).join('')}</select><button type="button" class="wide" data-new-batch-relation>${ui('＋ 新增关联')}</button></form>`;
  refreshBatchControls();
  bindBatchPairForm();
  $('#close-inspector').onclick=deselectBlank;
  $('#batch-form').onsubmit=event=>event.preventDefault();
  $('#batch-form').elements.isProject.onchange=()=>applyBatchFields({isProject:$('#batch-form').elements.isProject.checked});
  $('#delete-node').onclick=()=>requestNodeDeletion();
  const edgeForm=$('#batch-edge-form');
  edgeForm.onchange=()=>applyBatchRelation(edgeForm);
  edgeForm.onsubmit=event=>{event.preventDefault();applyBatchRelation(edgeForm);};
}
async function applyBatchFields(fields) {
  let next;
  try {next=updateSelectedNodes(data,[...selectedIds],fields);}
  catch(error){notify(error.message,true);refreshBatchControls();return;}
  if(await commitAtomicNodes(next))render(true,false);
  refreshBatchControls();
}
async function applyBatchRelation(form,operation=null,key=null) {
  if(!operation&&!form.elements.target.value)return;
  const action={operation:operation|| (form.elements.relationKey.value?'update':'add'),key:key||form.elements.relationKey.value,type:form.elements.type.value,direction:form.elements.direction.value,target:form.elements.target.value};
  const restore=()=>{
    if(action.operation!=='update')return;
    const group=commonNodeRelations(data,[...selectedIds]).find(group=>group.key===action.key);
    if(group){form.elements.type.value=group.type;form.elements.direction.value=group.direction;form.elements.target.value=group.target;}
  };
  let next;
  try {next=updateSelectedRelations(data,[...selectedIds],action,uid);}
  catch(error){notify(error.message,true);restore();return;}
  if(!await commitAtomicNodes(next)){restore();return;}
  if(action.operation==='remove')resetRelationForm(form);
  else form.elements.relationKey.value=JSON.stringify([action.type,action.direction,action.target]);
  render(true,false);$('#batch-relations').innerHTML=batchRelationMarkup();
}
function resetRelationForm(form) {
  (form.elements.relationKey||form.elements.edgeId).value='';
  form.elements.type.value='relates';form.elements.direction.value='out';form.elements.target.value='';
}
function singleRelationMarkup(id) {
  const related=data.edges.filter(edge=>edge.source===id||edge.target===id);
  return `<div class="section-title">${ui('节点关联')} <span>${related.length}</span></div><p class="relation-rule">${ui('两节点间只保留一条虚线；新设置会覆盖已有虚线。')}</p><div class="relations">${related.map(edge=>{
    const outgoing=edge.source===id,other=data.nodes.find(node=>node.id===(outgoing?edge.target:edge.source));
    return `<div class="relation"><button type="button" class="relation-target" data-select="${esc(other.id)}"><small>${outgoing?'→':'←'} ${ui(RELATIONS[edge.type])}</small><span>${esc(other.title)}</span></button><button type="button" class="remove-edge" data-edit-edge="${esc(edge.id)}" ${attr('title','编辑关联')} ${attr('aria-label','编辑关联')}>✎</button><button type="button" class="remove-edge" data-edge="${esc(edge.id)}" ${attr('title','删除关联')} ${attr('aria-label','删除关联')}>×</button></div>`;
  }).join('')||`<p class="subtle">${ui('还没有关联，把故事接起来。')}</p>`}</div>`;
}
async function applySingleRelation(form) {
  if(!form.elements.target.value){formBaselines.set(form,snapshotForm(form));captureForm(form);return;}
  const id=form.elements.edgeId.value,target=form.elements.target.value,inward=form.elements.direction.value==='in';
  const restore=()=>{
    const edge=data.edges.find(edge=>edge.id===id);
    if(edge){form.elements.type.value=edge.type;form.elements.direction.value=edge.source===selected?'out':'in';form.elements.target.value=edge.source===selected?edge.target:edge.source;captureForm(form);}
  };
  let update;
  try {update=saveNodeRelation(data,{id,source:inward?target:selected,target:inward?selected:target,type:form.elements.type.value},uid);}
  catch(error){notify(error.message,true);restore();return;}
  if(!await commitNodeDetails(update.graph,$('#node-form'))){restore();return;}
  form.elements.edgeId.value=update.edgeId;formBaselines.set(form,snapshotForm(form));captureForm(form);
  $('#node-relations').innerHTML=singleRelationMarkup(selected);
}
function packageForm(item={id:'',name:'',date:'',detail:''},projectId=selected,{parentId=null,canvas=false}={}) {
  const column=data.nodes.find(node=>node.id===projectId)?.boardColumns.find(column=>column.id===item.columnId);
  const defaults={todo:['To Do','待办'],doing:['Doing','进行中'],done:['Done','已完成']},standard=defaults[column?.id];
  const columnName=standard&&column.name===standard[0]?{key:standard[1]}:column?.name||'To Do';
  return `<form class="package-form ${canvas?'canvas-package-form':''}" data-project-id="${esc(projectId)}" data-package-id="${esc(item.id)}" data-draft-parent="${esc(parentId||'')}"><input type="hidden" name="parentId" value="${esc(item.parentId||parentId||'')}"><label>${ui('工作项名称')}<input name="name" maxlength="100" required value="${esc(item.name)}" ${attr('placeholder','如：试点方案评审')}></label><label>${ui('开始日期')} <span class="subtle">${ui('可选 · 可单独填写')}</span><input type="date" name="date" min="0001-01-01" max="9999-12-31" value="${esc(item.date)}"></label><label>${ui('结束日期')} <span class="subtle">${ui('可选 · 可单独填写截止日期')}</span><input type="date" name="endDate" min="${item.date||'0001-01-01'}" max="9999-12-31" value="${esc(item.endDate||'')}"></label><label>${ui('做了什么 / 工作内容')}<textarea name="detail" maxlength="10000" rows="3" ${attr('placeholder','工作记录、范围、交付物与下一步')}>${esc(item.detail)}</textarea></label>${item.boardRole==='card'?`<p class="timeline-caption">${ui('当前列：{column} · 列与进度独立，进度在专注编辑中设置。',{column:columnName})}</p>`:''}<div class="package-actions"><button type="submit" class="${item.id?'':'primary'}">${ui(item.id?'保存工作包':'创建工作包')}</button>${item.id?`<button type="button" class="text-danger" data-delete-package="${esc(item.id)}">${ui('删除')}</button>`:''}</div></form>`;
}
function beginPackage(id) {
  if(shareMode)return false;
  const context=packageContext(id),projectId=context?.project.id||id;
  openProjectId=projectId;selected=projectId;creating=false;inspectorHidden=false;
  packageCreating={projectId,parentId:context?.item.id||null};render(true);
  $('#inspector input[name="name"]').focus();
}
// Mobile node details open on demand: a tap only selects; "详情 ↑" or a double tap opens a draggable bottom sheet.
const mobileMedia=window.matchMedia('(max-width: 480px)'),isMobileDetails=()=>mobileMedia.matches;
let sheetHeight=null;
function detailsSnaps(){const h=window.innerHeight;return [150,Math.round(h*.46),Math.round(h*.9)];}
function setSheetHeight(height){sheetHeight=height;document.documentElement.style.setProperty('--sheet-h',`${Math.round(height)}px`);}
function ensureDetailsOpenButton(){
  if($('#details-open'))return;
  const open=document.createElement('button');open.id='details-open';open.type='button';
  open.onclick=()=>{inspectorHidden=false;renderInspector();};
  $('.work-area').append(open);
}
function decorateMobileDetails(){
  const inspector=$('#inspector'),node=data.nodes.find(n=>n.id===selected);
  $('#details-open').textContent=t('详情 ↑');
  document.body.classList.toggle('details-can-open',isMobileDetails()&&!!node&&selectedIds.size===1&&inspectorHidden&&!inlineEdit);
  if(!isMobileDetails()||inspector.hidden||!inspector.querySelector('#node-form'))return;
  if(sheetHeight===null)setSheetHeight(detailsSnaps()[1]);
  const handle=document.createElement('div');handle.className='details-handle';handle.innerHTML='<span></span>';
  inspector.prepend(handle);
  let start=null;
  handle.addEventListener('pointerdown',event=>{start={y:event.clientY,h:inspector.getBoundingClientRect().height,moved:false};handle.setPointerCapture(event.pointerId);});
  handle.addEventListener('pointermove',event=>{if(!start)return;const dy=start.y-event.clientY;if(Math.abs(dy)>4)start.moved=true;setSheetHeight(Math.max(96,Math.min(window.innerHeight*.92,start.h+dy)));});
  handle.addEventListener('pointerup',()=>{
    if(!start)return;const snaps=detailsSnaps(),current=sheetHeight;
    setSheetHeight(start.moved?snaps.reduce((best,value)=>Math.abs(value-current)<Math.abs(best-current)?value:best):snaps[(snaps.findIndex(value=>value>=current-2)+1)%snaps.length]);
    start=null;revealSelected();
  });
  const close=$('#close-inspector');if(close)close.onclick=()=>{inspectorHidden=true;renderInspector();};
  revealSelected();
}
function revealSelected(){
  if(!isMobileDetails()||!selected)return;
  requestAnimationFrame(()=>{
    const element=nodeLayer.querySelector(`[data-id="${CSS.escape(selected)}"]`),inspector=$('#inspector');if(!element)return;
    const view=viewport.getBoundingClientRect(),box=element.getBoundingClientRect();
    const sheetTop=inspector.hidden||getComputedStyle(inspector).display==='none'?view.bottom:inspector.getBoundingClientRect().top;
    const top=Math.max(view.top,0)+40,bottom=Math.min(view.bottom,sheetTop)-12,left=view.left+8,right=view.right-8;
    if(box.top>=top&&box.bottom<=bottom&&box.left>=left&&box.right<=right)return;
    const dx=box.width>right-left?left-box.left:(left+right)/2-(box.left+box.right)/2;
    const dy=box.height>bottom-top?top-box.top:(top+bottom)/2-(box.top+box.bottom)/2;
    camera.x+=dx;camera.y+=dy;cameraChanged();
  });
}
ensureDetailsOpenButton();
function renderInspector() {
  renderInspectorContent();
  decorateMobileDetails();
  if(!shareMode)return;
  const inspector=$('#inspector');
  inspector.querySelectorAll('#node-form input,#node-form textarea,#node-form select,#node-form button,#edge-form,#delete-node,.remove-edge,.relation-rule').forEach(element=>{
    if(element.matches('form,.remove-edge,#delete-node,.relation-rule'))element.hidden=true;else element.disabled=true;
  });
}
function renderInspectorContent() {
  stopNodeEditor();
  if(creating)inspectorHidden=false;
  $('#inspector').hidden=inspectorHidden||!!inlineEdit;
  if(selectedIds.size>1){renderBatchInspector();return;}
  const context=packageContext(selected),projectId=packageCreating?.projectId||context?.project.id;
  if(projectId){
    const project=data.nodes.find(n=>n.id===projectId),item=packageCreating?undefined:context.item;
    $('#inspector').innerHTML=`<div class="inspector-heading"><span>${ui(packageCreating?'新增工作项':'工作项详情')}</span><button id="close-inspector" ${attr('aria-label','返回项目')}>×</button></div><p class="timeline-caption">${esc(project.title)}${packageCreating?.parentId?` → ${esc(project.workPackages.find(p=>p.id===packageCreating.parentId).name)}`:''}</p>${packageForm(item,project.id,{parentId:packageCreating?.parentId,canvas:true})}`;
    initializeInspectorDrafts();$('#close-inspector').onclick=()=>selectNode(project.id);return;
  }
  const n=data.nodes.find(n=>n.id===selected);
  if (!n && !creating) {
    $('#inspector').innerHTML=`<div class="inspector-heading"><span>${ui('故事详情')}</span><span class="subtle">${ui('详情')}</span></div><div class="welcome-icon">⌘</div><h3>${ui('每个节点，都是一个切入点')}</h3><p class="intro">${ui('选择画布上的卡片，查看业务背景、更新进展，或把负责人和服务关联起来。')}</p><div class="guide"><b>01 ${ui('先梳理业务主线')}</b><p>${ui('主体 → 业务 → 服务 → 问题 → 方案')}</p><b>02 ${ui('把协作的人连接进来')}</b><p>${ui('组织 → 人员，再用「负责 / 支持」连接业务')}</p><b>03 ${ui('让故事持续发生')}</b><p>${ui('记录下一步，更新进展，定期导出备份')}</p></div><div class="demo-note">${esc(currentCustomer()?.name??'')} ${ui('· 独立工作区画布')}<br>${ui(hosted?'account.emptyStory':'新建节点开始，数据仅保存在本机。')}</div>`; return;
  }
  const item=n||{title:'',subtitle:'',type:'business',status:'未开始',owner:'',detail:''};
  const previewId=n?.id||Symbol('preview');
  const colorData=n?data:{...data,nodes:[...data.nodes,{id:previewId,leftColor:''}],edges:parentId?[...data.edges,{type:'contains',source:parentId,target:previewId,order:1000001}]:data.edges};
  const automaticColor=nodeColors(colorData).get(previewId).automatic;
  const related=n?data.edges.filter(e=>e.source===n.id||e.target===n.id):[];
  $('#inspector').innerHTML=`<div class="inspector-heading"><span>${ui(creating?'新建节点':'节点详情')}</span><div class="inspector-node-actions">${n?`<button type="button" id="delete-node" ${attr('title','删除节点')} ${attr('aria-label','删除节点')}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.5 6.5v4.5M9.5 6.5v4.5"/></svg></button>`:''}<button type="button" id="close-inspector" ${attr('aria-label','关闭详情')}>×</button></div></div>
    <form id="node-form"><section class="node-track-settings"><div class="node-detail-actions"><label class="checkbox-label track-toggle"><input type="checkbox" role="switch" name="isProject" ${item.isProject?'checked':''}>${ui('作为项目跟进')}</label>${n?`<button type="button" class="text-danger delete-track" hidden>${ui('track.lifecycle.delete')}</button>`:''}</div>
    ${n?'<div id="node-track-state" role="status"><strong hidden></strong></div>':''}</section><fieldset class="node-type-picker"><legend>${ui('节点类型')}</legend><input type="hidden" name="type" value="${esc(item.type)}"><div class="node-type-buttons" role="group" ${attr('aria-label','节点类型')}>${Object.entries(TYPES).map(([type,label])=>`<button type="button" data-node-type="${type}" aria-pressed="${type===item.type}">${ui(label)}</button>`).join('')}</div></fieldset>
    <label>${ui('标题')}<input name="title" value="${esc(item.title)}" maxlength="100" required></label>
    <label>${ui('子标题')}<textarea name="subtitle" maxlength="1000" rows="2">${esc(item.subtitle||'')}</textarea></label>
    ${paletteTabs(item.leftColor||'',item.highlightColor||DEFAULT_HIGHLIGHT_COLOR,automaticColor,Boolean(item.highlighted))}
    ${creating?`<button class="primary save-node" type="submit">${ui('创建节点')}</button>`:''}</form>
    ${n?`<section id="node-relations">${singleRelationMarkup(n.id)}</section>
    <form id="edge-form"><input type="hidden" name="edgeId" value=""><div class="form-row"><select name="type" ${attr('aria-label','关联类型')}>${options(RELATIONS,'relates')}</select><select name="direction" ${attr('aria-label','关联方向')}><option value="out" data-i18n="当前 → 对方">${esc(t('当前 → 对方'))}</option><option value="in" data-i18n="对方 → 当前">${esc(t('对方 → 当前'))}</option></select></div><select name="target" ${attr('aria-label','关联目标')} required><option value="" data-i18n="选择要关联的节点">${esc(t('选择要关联的节点'))}</option>${data.nodes.filter(x=>x.id!==n.id).map(x=>`<option value="${esc(x.id)}">${esc(x.title)}</option>`).join('')}</select><button class="wide" type="button" data-new-relation>${ui('＋ 新增关联')}</button></form>
    `:''}`;
  initializeInspectorDrafts();
  const form=$('#node-form'),projectCheckbox=form.elements.isProject;
  applyPaletteTabs(form);
  if(n){
    if(!inlineEdit)attachNodeEditor(form,n.id);
    renderNodeTrackControls(form,trackForNode(n.id));
    projectCheckbox.onchange=()=>saveNodeTrack(form,n.id);
    form.querySelector('.track-toggle').onpointerdown=event=>{
      // Clicking the label should behave like focusing the switch, not start a competing title save.
      if(event.button!==0||event.target===projectCheckbox||![form.elements.title,form.elements.subtitle].includes(document.activeElement))return;
      event.preventDefault();
      projectCheckbox.focus({preventScroll:true});
    };
  }
  $('#close-inspector').onclick=deselectBlank;
  $('#node-form').onsubmit=async event=>{
    event.preventDefault();if(!creating){flushNodeEditor();return;} const f=new FormData(event.currentTarget);
    const fields=Object.fromEntries(f);
    fields.isProject=f.has('isProject');
    fields.highlighted=f.get('highlighted')==='true';
    if(!fields.title.trim()) {notify(t('请填写节点标题。'),true);return;}
    const next=structuredClone(data);
    if(creating) {
      const id=uid(); next.nodes.push({...fields,id,status:item.status,owner:'',detail:'',width:NEW_NODE_WIDTH,x:70,y:70,collapsed:false});
      if(parentId) {next.edges.push({id:uid(),source:parentId,target:id,type:'contains'});if(!hosted)next.nodes.find(x=>x.id===parentId).collapsed=false;}
      if(await commitForm(event.currentTarget,next)) {
        if(hosted&&parentId)setStoryFold(parentId,false);
        selected=id;creating=false;render();if(!hosted)save();
      }
    }
  };
  if(!n)return;
  $('#delete-node').onclick=()=>requestNodeDeletion([n.id]);
  $('#edge-form').onchange=()=>applySingleRelation($('#edge-form'));
  $('#edge-form').onsubmit=event=>{event.preventDefault();applySingleRelation(event.currentTarget);};
}
async function requestTrackDeletion(nodeId,id) {
  if($('#confirm-dialog').open)return;
  const customer=currentCustomer(),track=trackForNode(nodeId);
  const sameTarget=()=>{
    const target=trackForNode(nodeId);
    return workspace.view==='customer'&&contentView==='story'&&currentCustomer()===customer&&selected===nodeId&&selectedIds.size===1&&
      target?.id===id&&(!target.paused||trackHasContent(target.board));
  };
  const targetChanged=()=>notify(t('track.lifecycle.selectionChanged'),true);
  if(!track||!sameTarget()){targetChanged();return;}
  const params={name:track.primary.title};
  if(!await confirmAction('track.lifecycle.deleteStepOne','track.lifecycle.deleteScope',params))return;
  if(!sameTarget()){targetChanged();return;}
  if(!await confirmAction('track.lifecycle.deleteStepTwo','track.lifecycle.deleteIrreversible'))return;
  if(!sameTarget()){targetChanged();return;}
  let next;
  try {next=deleteTrack(data,nodeId,id);}
  catch(error){notify(error.message,true);return;}
  if(!await commitAtomicNodes(next))return;
  // No older graph checkpoint may resurrect permanently deleted work.
  history.length=0;redoStacks.delete(history);
  if(workspaceUndo?.kind==='selection'){
    // A changed target invalidates its atomic selection; other customers' imports can still be undone.
    if(workspaceUndo.changes.has(customer.id))workspaceUndo=null;
  }else if(workspaceUndo?.kind==='restore'){
    const previous=workspaceUndo.before.customers.find(item=>item.id===customer.id);
    if(previous&&listTracks(previous.graph,{includePaused:true}).some(track=>track.id===id))workspaceUndo=null;
  }
  if(recentProjects.get(customer.id)===id)recentProjects.delete(customer.id);
  if(track.board===track.primary){
    for(const item of track.board.workPackages)discardEntityDrafts(nodeId,item.id);
    discardEntityDrafts(nodeId,'');
  }
  const form=$('#node-form');
  if(form?.dataset.nodeId===nodeId){
    renderNodeTrackControls(form,trackForNode(nodeId));
    formBaselines.get(form).isProject=form.elements.isProject.checked;
    form.elements.isProject.focus({preventScroll:true});
    captureForm(form);
  }
  render(true,false);
  notify(t('track.lifecycle.deleted'));
}
async function requestNodeDeletion(ids=[...selectedIds]) {
  if(shareMode)return false;
  ids=ids.filter(id=>data.nodes.some(node=>node.id===id));
  if(!ids.length||$('#confirm-dialog').open)return;
  try {assertTrackPrimariesRetained(data,ids);}
  catch(error){notify(error.message,true);return;}
  const customerId=workspace.activeCustomerId,node=ids.length===1?data.nodes.find(node=>node.id===ids[0]):null;
  const count=node?data.edges.filter(edge=>edge.source===node.id||edge.target===node.id).length:ids.length;
  if(!await confirmAction(node?'删除这个节点？':'删除 {count} 个节点？',node?'将删除「{name}」及其 {count} 条关联。子节点会保留；可使用撤销恢复。':'仅删除选中的节点及其关联；未选中的子节点保留。可一次撤销恢复。',{name:node?.title,count},{enterConfirms:true}))return;
  if(customerId!==workspace.activeCustomerId){notify(t('工作区已切换，请重新选择节点。'),true);return;}
  let next;
  try {next=deleteSelectedNodes(data,ids);}catch(error){notify(error.message,true);return;}
  if(await commitAtomicNodes(next)){
    stopNodeEditor(false);ids.forEach(id=>discardEntityDrafts(id));selected=null;selectedIds.clear();render();
  }
}
function confirmAction(title,body,params={}, {enterConfirms=false,confirmLabel='确认',cancelLabel='取消',primary=false,bindCancel=null}={}) {
  return new Promise(resolve=>{
    const dialog=$('#confirm-dialog');setText($('#confirm-title'),title,params);setText($('#confirm-body'),body,params);
    const yes=$('#confirm-yes'),no=$('#confirm-no');
    setText(yes,confirmLabel);setText(no,cancelLabel);yes.classList.toggle('danger',!primary);yes.classList.toggle('primary',primary);
    dialog.setAttribute('aria-labelledby','confirm-title');dialog.setAttribute('aria-describedby','confirm-body');
    let settled=false;
    const finish=accepted=>{
      if(settled)return;settled=true;dialog.onkeydown=null;restoringDialogFocus=true;
      try {dialog.close(accepted?'yes':'cancel');}finally{restoringDialogFocus=false;}
      setText(yes,'确认');setText(no,'取消');yes.classList.add('danger');yes.classList.remove('primary');
      resolve(accepted);
    };
    $('#confirm-yes').onclick=()=>finish(true);$('#confirm-no').onclick=()=>finish(false);
    dialog.oncancel=event=>{event.preventDefault();finish(false);};
    dialog.onkeydown=event=>{
      if(enterConfirms&&event.key==='Enter'&&!event.isComposing&&event.keyCode!==229&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.shiftKey){event.preventDefault();event.stopPropagation();finish(true);}
    };
    dialog.showModal();bindCancel?.(()=>finish(false));
  });
}
$('#inspector').addEventListener('click',async event=>{
  const deleteTrackButton=event.target.closest('[data-delete-track]');
  if(deleteTrackButton){await requestTrackDeletion(deleteTrackButton.closest('form').dataset.nodeId,deleteTrackButton.dataset.deleteTrack);return;}
  const tab=event.target.closest('[data-palette-tab]');
  if(tab){paletteTab=tab.dataset.paletteTab;applyPaletteTabs(tab.closest('form'));return;}
  const batchEdit=event.target.closest('[data-batch-edit]');
  if(batchEdit){
    const group=commonNodeRelations(data,[...selectedIds]).find(group=>group.key===batchEdit.dataset.batchEdit),form=$('#batch-edge-form');
    form.elements.relationKey.value=group.key;form.elements.type.value=group.type;form.elements.direction.value=group.direction;form.elements.target.value=group.target;return;
  }
  const batchRemove=event.target.closest('[data-batch-remove]');
  if(batchRemove){
    if(await confirmAction('移除共同关联？','仅删除选中节点各自对应的这条共同关联，其他关联和所有节点都保留。'))applyBatchRelation($('#batch-edge-form'),'remove',batchRemove.dataset.batchRemove);
    return;
  }
  if(event.target.closest('[data-new-batch-relation]')){resetRelationForm($('#batch-edge-form'));return;}
  if(event.target.closest('[data-new-relation]')){const form=$('#edge-form');resetRelationForm(form);formBaselines.set(form,snapshotForm(form));captureForm(form);return;}
  const type=event.target.closest('[data-node-type]');
  if(type){
    if(selectedIds.size>1){applyBatchFields({type:type.dataset.nodeType});return;}
    const form=$('#node-form');form.elements.type.value=type.dataset.nodeType;
    if(!creating){
      const next=structuredClone(data);next.nodes.find(node=>node.id===selected).type=type.dataset.nodeType;
      if(!await commitNodeDetails(next,form,['type']))form.elements.type.value=data.nodes.find(node=>node.id===selected).type;
    }
    updateTypeButtons(form);captureForm(form);return;
  }
  if(event.target.closest('[data-color-descendants]')){
    if(creating){notify(t('请先创建节点，再配置子项颜色。'),true);return;}
    let result;
    try {
      let graph=data,changed=0,skipped=0;
      const ids=data.nodes.filter(node=>selectedIds.has(node.id)).map(node=>node.id);
      for(const id of ids){const update=colorDescendants(graph,id);graph=update.graph;changed+=update.changed;skipped+=update.skipped;}
      result={graph,changed,skipped};
    }
    catch(error){notify(error.message,true);return;}
    if(!result.changed){notify(t(result.skipped?'跨分支共享子项及其后代已保留，未更改颜色。':'没有需要更改颜色的包含子项。'));return;}
    const saved=await (selectedIds.size>1?commitAtomicNodes(result.graph):commitNodeDetails(result.graph,$('#node-form')));
    if(saved){if(selectedIds.size>1){render(true,false);refreshBatchControls();}notify(t('已配置子项颜色{label}。',{label:result.skipped?{key:'；跨分支共享子项及其后代已保留'}:''}));}
    return;
  }
  const swatch=event.target.closest('[data-color-field]');
  if(swatch){
    const field=swatch.dataset.colorField,value=swatch.dataset.colorValue,picker=swatch.closest('.color-picker');
    const form=$('#node-form');
    const fields=field==='highlightColor'?{highlighted:Boolean(value),...(value?{highlightColor:value}:{})}:{[field]:value};
    if(selectedIds.size>1){applyBatchFields(fields);return;}
    if(!creating){
      const next=structuredClone(data);Object.assign(next.nodes.find(node=>node.id===selected),fields);
      commitNodeDetails(next,form,Object.keys(fields));return;
    }
    for(const [name,value]of Object.entries(fields))form.elements[name].value=String(value);
    updateColorPicker(picker,form.elements[field].value);
    captureForm(form);
    return;
  }
  const toggle=event.target.closest('[data-toggle-package]');
  if(toggle){
    const next=structuredClone(data),p=next.nodes.find(n=>n.id===selected).workPackages.find(p=>p.id===toggle.dataset.togglePackage);
    p.expanded=!p.expanded;commit(next);return;
  }
  const removePackage=event.target.closest('[data-delete-package]');
  if(removePackage){
    const nodeId=removePackage.closest('form').dataset.projectId,p=data.nodes.find(n=>n.id===nodeId).workPackages.find(p=>p.id===removePackage.dataset.deletePackage);
    if(await confirmAction('删除这个工作项？','将删除「{name}」及其所有下级工作记录，可撤销恢复。',{name:p.name})){
      const next=structuredClone(data),node=next.nodes.find(n=>n.id===nodeId),removed=new Set([p.id]);
      const visit=id=>node.workPackages.filter(p=>p.parentId===id).forEach(p=>{removed.add(p.id);visit(p.id);});visit(p.id);
      node.workPackages=node.workPackages.filter(x=>!removed.has(x.id));
      if(hosted&&!await commitAtomicNodes(next))return;
      for(const id of removed)discardEntityDrafts(nodeId,id);
      selected=nodeId;packageCreating=null;if(hosted)render();else commit(next);
    }
    return;
  }
  const target=event.target.closest('[data-select]');
  if(target) {selected=target.dataset.select;creating=false;reveal(selected);render();centerOn(selected);}
  const button=event.target.closest('[data-edge]');
  if(button && await confirmAction('移除这条关联？','只删除关联，两个节点及其内容均会保留。可撤销。')){
    if(await commitNodeDetails({...data,edges:data.edges.filter(e=>e.id!==button.dataset.edge)},$('#node-form'))){
      $('#node-relations').innerHTML=singleRelationMarkup(selected);
      if($('#edge-form').elements.edgeId.value===button.dataset.edge)resetRelationForm($('#edge-form'));
    }
  }
  const edit=event.target.closest('[data-edit-edge]');
  if(edit){
    const edge=data.edges.find(e=>e.id===edit.dataset.editEdge),form=$('#edge-form'),out=edge.source===selected;
    form.elements.edgeId.value=edge.id;form.elements.type.value=edge.type;form.elements.direction.value=out?'out':'in';form.elements.target.value=out?edge.target:edge.source;
    formBaselines.set(form,snapshotForm(form));captureForm(form);form.elements.type.focus();
  }
});
$('#inspector').addEventListener('submit',async event=>{
  if(!event.target.matches('.package-form'))return;
  event.preventDefault();
  const form=event.target,values=new FormData(form),fields={name:values.get('name'),date:values.get('date'),endDate:values.get('endDate'),detail:values.get('detail')},next=structuredClone(data),node=next.nodes.find(n=>n.id===form.dataset.projectId);
  const id=form.dataset.packageId;
  if(id){
    const item=node.workPackages.find(p=>p.id===id);
    Object.assign(item,fields);
  }
  else {const parentId=values.get('parentId')||null;node.workPackages.push({id:uid(),...fields,parentId,order:Math.max(-1,...node.workPackages.filter(p=>p.parentId===parentId).map(p=>p.order))+1,expanded:false});}
  if(await commitForm(form,next)&&packageCreating){packageCreating=null;render();}
});
$('#inspector').addEventListener('keydown',event=>{
  const tab=event.target.closest('[data-palette-tab]');
  if(!tab||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  const next=event.key==='Home'?'node':event.key==='End'?'bookmark':paletteTab==='node'?'bookmark':'node';
  paletteTab=next;const form=tab.closest('form');applyPaletteTabs(form);form.querySelector(`[data-palette-tab="${next}"]`).focus();
});
function reveal(id) {
  // Reveal all ancestors so shared descendants remain reachable through any path.
  const seen=new Set(),visit=target=>{
    if(seen.has(target))return;seen.add(target);
    data.edges.filter(e=>e.type==='contains'&&e.target===target).forEach(e=>{
      if(storyCollapsed(data.nodes.find(n=>n.id===e.source)))revealedStoryNodes.add(e.source);
      visit(e.source);
    });
  };visit(id);
}
function revealStoryPath(id) {
  const nodes=new Map(data.nodes.map(node=>[node.id,node])),parents=new Map(data.nodes.map(node=>[node.id,[]]));
  for(const edge of data.edges)if(edge.type==='contains')parents.get(edge.target).push(nodes.get(edge.source));
  const paths=new Map();
  function fewestFolds(target) {
    if(paths.has(target))return paths.get(target);
    let best;
    for(const parent of parents.get(target)){
      const ancestors=fewestFolds(parent.id),path=storyCollapsed(parent)?[...ancestors,parent]:ancestors;
      if(!best||path.length<best.length)best=path;
      if(!best.length)break;
    }
    // On ties retain the first containment path in the saved edge order.
    const path=best||[];paths.set(target,path);return path;
  }
  for(const ancestor of fewestFolds(id))revealedStoryNodes.add(ancestor.id);
}
function centerOn(id) {
  const n=displayGraph.nodes.find(n=>n.id===id)||data.nodes.find(n=>n.id===id); if(!n)return;
  camera.x=viewport.clientWidth/2-(n.x+(n.width||WIDTH)/2)*camera.zoom;camera.y=viewport.clientHeight/2-(n.y+(sizes[id]?.height||150)/2)*camera.zoom;cameraChanged();
}
function selectNode(id,{additive=false,updateDataPositions=true}={}) {
  if(additive&&packageNodes.has(id)){notify(t('项目工作项请在看板编辑；Ctrl 批量选择用于工作区故事节点。'),true);return;}
  if(!additive&&selected===id&&selectedIds.size===1&&!creating&&!inspectorHidden&&!inlineEdit)return;
  const sheetOpen=!!$('#inspector #node-form')&&!$('#inspector').hidden;
  flushNodeEditor();
  if(additive){if(selectedIds.has(id))selectedIds.delete(id);else selectedIds.add(id);selected=[...selectedIds].at(-1)||null;}
  else {selected=id;selectedIds=new Set([id]);}
  const context=packageContext(selected),projects=data.nodes.filter(node=>selectedIds.has(node.id)&&node.isProject);
  const nextProject=context?.project.id||(projects.length===1?projects[0].id:null),changed=nextProject!==openProjectId;
  creating=false;inspectorHidden=isMobileDetails()&&!sheetOpen;packageCreating=null;openProjectId=nextProject;
  if(changed){render(true,true,updateDataPositions);return;}
  paintStorySelection();renderInspector();
}
function inlineChanged() {return !!nodeDraft||!!inlineEdit&&Object.entries(inlineEdit.inputs).some(([field,input])=>input.value!==inlineEdit.original[field]);}
function clearInline() {
  if(nodeDraft)data=nodeDraft.before;
  inlineEdit=null;nodeDraft=null;
  document.body.classList.remove('is-inline-editing');
}
function cancelInline() {
  if(!inlineEdit)return;
  const id=nodeDraft?.sourceId||inlineEdit.id;
  if(nodeDraft)data=nodeDraft.before;
  clearInline();render();
  [...$('#nodes').querySelectorAll('.node')].find(el=>el.dataset.id===id)?.focus({preventScroll:true});
}
async function startInline(id,field,{newNode=false}={}) {
  if(shareMode)return false;
  if(inlineEdit)return;
  selected=id;selectedIds=new Set([id]);creating=false;inspectorHidden=true;
  paintStorySelection();
  const context=packageContext(id),node=context?displayGraph.nodes.find(n=>n.id===id):data.nodes.find(n=>n.id===id),card=[...$('#nodes').querySelectorAll('.node')].find(el=>el.dataset.id===id);
  if(!node||!card)return;
  const original={title:newNode?'':node.title,subtitle:node.subtitle||''},editor=document.createElement('div');
  const draftKey=JSON.stringify([workspace.activeCustomerId,'node',context?.project.id||id,context?'package':'node-form',context?.item.id||'']);
  const fieldNames=context?{title:'name',subtitle:'detail'}:{title:'title',subtitle:'subtitle'},formDraft=formDrafts.get(draftKey);
  const initial=newNode?original:{title:formDraft?.fields[fieldNames.title]??original.title,subtitle:formDraft?.fields[fieldNames.subtitle]??original.subtitle};
  editor.className='inline-editor';
  editor.innerHTML=`<textarea class="inline-input" data-field="title" rows="1" maxlength="100" ${attr('aria-label','就地编辑标题')} ${attr('placeholder','标题')}>${esc(initial.title)}</textarea><textarea class="inline-input" data-field="subtitle" rows="1" maxlength="${context?10000:1000}" ${attr('aria-label','就地编辑下层文字')} ${attr('placeholder',context?'做了什么（可选）':'下层文字（可选）')}>${esc(initial.subtitle)}</textarea>`;
  card.classList.add('inline-editing');card.append(editor);
  const inputs=Object.fromEntries([...editor.querySelectorAll('textarea')].map(input=>[input.dataset.field,input])),input=inputs[field];
  inlineEdit={id,original,input,inputs,editor,customerId:workspace.activeCustomerId,composing:false,draftKey,fieldNames,packageRef:context?{projectId:context.project.id,packageId:context.item.id}:null};
  const session=inlineEdit;
  document.body.classList.add('is-inline-editing');
  renderInspector();
  for(const name of ['pointerdown','click','dblclick'])editor.addEventListener(name,event=>event.stopPropagation());
  const resizeInput=()=>{
    if(inlineEdit!==session)return;
    for(const input of Object.values(inputs)){input.style.height='auto';input.style.height=`${input.scrollHeight+2}px`;}
    measureAndLayout(true,{elements:[card]});
  };
  for(const input of Object.values(inputs)){
  input.oninput=()=>{input.setCustomValidity('');input.removeAttribute('aria-invalid');resizeInput();updateDraftState();};
  input.addEventListener('compositionstart',()=>{if(inlineEdit===session)session.composing=true;});
  input.addEventListener('compositionend',()=>{if(inlineEdit===session)session.composing=false;resizeInput();});
  input.onkeydown=event=>{
    event.stopPropagation();
    if(event.isComposing||inlineEdit?.composing||event.keyCode===229)return;
    if(event.ctrlKey||event.altKey||event.metaKey)return;
    if(event.key==='Escape'){event.preventDefault();cancelInline();}
    else if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();saveInline();}
  };
  }
  resizeInput();input.focus({preventScroll:true});input.select();updateDraftState();
}
function withInlineEdit(graph,session=inlineEdit) {
  const next=structuredClone(graph);
  const target=session.packageRef?next.nodes.find(n=>n.id===session.packageRef.projectId)?.workPackages.find(p=>p.id===session.packageRef.packageId):next.nodes.find(n=>n.id===session.id);
  if(!target)throw new Error(t('工作区已切换，请取消本次编辑后重试。'));
  Object.assign(target,Object.fromEntries(Object.entries(session.inputs).map(([field,input])=>[session.fieldNames[field],field==='subtitle'&&!input.value.trim()?'':input.value])));
  return validateData(next);
}
function saveInline({focus=true}={}) {
  if(shareMode){clearInline();return true;}
  const session=inlineEdit;if(!session)return true;
  const fail=(message,input=session.inputs.title)=>{
    input.setCustomValidity(message);input.setAttribute('aria-invalid','true');input.focus({preventScroll:true});input.reportValidity();
    notify(message,true);return false;
  };
  if(session.composing)return fail(t('请先完成中文选字，再保存卡片。'),session.input);
  if(session.customerId!==workspace.activeCustomerId)return fail(t('工作区已切换，请取消本次编辑后重试。'));
  if(!session.inputs.title.value.trim())return fail(t('标题不能为空，请填写文字或按 Esc 取消编辑。'));
  if(!inlineChanged()){clearInline();render();if(focus)$(`[data-id="${CSS.escape(session.id)}"]`)?.focus({preventScroll:true});return true;}
  let next;
  try {next=withInlineEdit(data,session);}catch(error){return fail(error.message);}
  const before=data,card=session.editor.closest('.node'),preview=card.cloneNode(true);
  preview.classList.remove('inline-editing');preview.querySelector('.inline-editor').remove();
  const saved=session.packageRef?next.nodes.find(n=>n.id===session.packageRef.projectId).workPackages.find(p=>p.id===session.packageRef.packageId):next.nodes.find(n=>n.id===session.id);
  const node=session.packageRef?{title:saved.name,subtitle:saved.detail}:saved;
  preview.querySelector('h3').textContent=node.title;
  preview.querySelector('.node-secondary')?.remove();
  if(node.subtitle){const lower=document.createElement('div');lower.className='node-secondary';lower.textContent=node.subtitle;preview.insertBefore(lower,preview.querySelector('.node-resize'));}
  if(!hosted){card.replaceWith(preview);data=next;measureAndLayout();next=data;}
  try {
    if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份恢复。'));
  }catch(error){return report(error);}
  return writeWorkspace({...workspace,customers:workspace.customers.map(customer=>customer.id===session.customerId?{...customer,graph:next}:customer)},undefined,()=>{
    const recovered=saveFailed;
    const draftKey=session.draftKey,formDraft=formDrafts.get(draftKey);
    if(formDraft){
      for(const field of ['title','subtitle']){const name=session.fieldNames[field];formDraft.fields[name]=node[field];if(formDraft.baseline)formDraft.baseline[name]=node[field];}
      if(formDraft.baseline&&JSON.stringify(formDraft.fields)===JSON.stringify(formDraft.baseline))formDrafts.delete(draftKey);
    }
    const revealId=nodeDraft?.revealId;
    data=before;clearInline();checkpoint();data=next;
    if(revealId)setStoryFold(revealId,false);
    selected=session.id;creating=false;saveFailed=false;render();
    if(recovered&&!hosted)notify(t('卡片已保存到本机。'));
    if(focus)$(`[data-id="${CSS.escape(session.id)}"]`)?.focus({preventScroll:true});
    return true;
  },report);
  function report(error){
    if(!hosted){data=before;preview.replaceWith(card);measureAndLayout();}
    saveFailed=true;
    if(hosted){updateHostedStatus();return fail(error.message);}
    setSaveStatus(localFailKey(),'error');
    return fail(t('本机保存失败：{error} 编辑内容已保留，请释放空间后重试。',{error:error.message}));
  }
}
function commitOutside(event) {
  if(!inlineEdit||inlineEdit.editor.contains(event.target)||event.target.closest('#customer-export,#customer-share,#save-banner'))return;
  const resize=event.target.closest('[data-resize]'),node=event.target.closest('.node:not(.inline-editing)');
  if(hosted){
    if(event.type==='pointerdown')return;
    const control=event.target.closest('button,a'),id=node?.dataset.id;
    // While a save failure is unresolved, leaving goes through the switch prompt instead of silently resending.
    if((control?.matches('#customer-nav [data-customer],#customer-nav [data-received],#home-button')||event.target.closest('#confirm-dialog'))&&(saveFailed||hosted.recovery()||hosted.conflict))return;
    event.preventDefault();event.stopImmediatePropagation();
    afterSave(saveInline({focus:false}),saved=>{
      if(!saved||hosted.blocked)return;
      if(control?.isConnected)control.click();
      else if(id)selectNode(id,{additive:event.ctrlKey});
      else if(viewport.contains(event.target))deselectBlank();
    });
    return;
  }
  if(event.type==='pointerdown'&&(!node||!resize&&event.target.closest('button,input,select,textarea,a,[contenteditable]')))return;
  if(event.type==='click'&&skipPointerClick&&viewport.contains(event.target))return;
  if(!saveInline({focus:false})){event.preventDefault();event.stopImmediatePropagation();return;}
  if(event.type==='pointerdown'){
    pendingInlinePointer=true;
    if(!resize)selectNode(node.dataset.id,{additive:event.ctrlKey});
  }
}
document.addEventListener('pointerdown',commitOutside,true);
document.addEventListener('click',commitOutside,true);
async function createRelative(kind) {
  if(shareMode)return false;
  const id=uid(),sourceId=selected;
  try {
    const next=addRelativeNode(data,sourceId,kind,id,{expandParent:!hosted});
    const revealId=hosted?next.edges.find(edge=>edge.type==='contains'&&edge.target===id)?.source:null;
    nodeDraft={before:data,sourceId,id,revealId};
    data=next;selected=id;creating=false;render();
    startInline(id,'title',{newNode:true});
  }catch(error){notify(error.message,true);}
}
$('#nodes').addEventListener('click',async event=>{
  if(inlineEdit)return;
  if(drag?.moved)return;
  if(event.target.closest('[data-resize]'))return;
  const complete=event.target.closest('[data-complete-work]');
  if(complete){
    const next=structuredClone(data),context=packageContext(complete.dataset.completeWork,next);
    context.item.completed=!context.item.completed;context.item.progress=context.item.completed?'completed':'in-progress';
    const draft=formDrafts.get(JSON.stringify([workspace.activeCustomerId,'node',context.project.id,'package',context.item.id]));
    if(hosted&&!await commitAtomicNodes(next))return;
    if(draft&&draft.fields.completed===draft.baseline?.completed){draft.fields.completed=context.item.completed;draft.baseline.completed=context.item.completed;}
    if(hosted)render();else commit(next);
    return;
  }
  const project=event.target.closest('[data-project]');
  if(project){
    const nodeId=project.dataset.project,track=listTracks(data).find(item=>item.primary.id===nodeId);
    if(!track){notify(t('请选择当前工作区的有效事项和节点。'),true);return;}
    selectNode(nodeId);
    openProjectFocus(track.id);
    return;
  }
  const fold=event.target.closest('[data-collapse]');
  if(fold) {
    setNodesCollapsed([fold.dataset.collapse],fold.getAttribute('aria-expanded')==='true');return;
  }
  const node=event.target.closest('.node');
  if(node){
    selectNode(node.dataset.id,{additive:event.ctrlKey});
  }
});
$('#nodes').addEventListener('dblclick',event=>{
  if(inlineEdit||event.ctrlKey)return;
  if(event.target.closest('button'))return;
  const node=event.target.closest('.node');if(!node)return;
  event.preventDefault();
  if(shareMode){selectNode(node.dataset.id);inspectorHidden=false;render(false,false,false);return;}
  if(isMobileDetails()){selectNode(node.dataset.id);inspectorHidden=false;renderInspector();return;}
  startInline(node.dataset.id,event.target.closest('.node-secondary')?'subtitle':'title');
});
function resizeNode(id,width,previewWidth=false) {
  const n=packageContext(id)?.item||data.nodes.find(n=>n.id===id);
  const next=Math.max(MIN_WIDTH,Math.min(MAX_WIDTH,Math.round(width)));
  if((n.width||WIDTH)===next)return false;
  n.width=next;
  const element=nodeLayer.querySelector(`[data-id="${CSS.escape(id)}"]`);
  element.style.width=`${n.width}px`;element.querySelector('.node-resize').setAttribute('aria-valuenow',n.width);
  measureAndLayout(true,{elements:[element],previewWidth});
  return true;
}
$('#nodes').addEventListener('keydown',e=>{
  if(inlineEdit)return;
  if(!shareMode&&e.target.matches('[data-resize]')&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
    e.preventDefault();e.stopPropagation();
    const n=packageContext(e.target.dataset.resize)?.item||data.nodes.find(n=>n.id===e.target.dataset.resize);
    const before=structuredClone(data);
    if(!resizeNode(e.target.dataset.resize,(n.width||WIDTH)+(e.key==='ArrowRight'?16:-16)))return;
    if(hosted)persistResize(before);else {checkpoint(before);save();updateUndoButton();}
  }else if(e.target.matches('.node')&&e.key===' '){e.preventDefault();selectNode(e.target.dataset.id,{additive:e.ctrlKey});}
});
$('#nodes').addEventListener('focusin',event=>{
  if(inlineEdit||restoringDialogFocus)return;
  const node=event.target.closest('.node');
  if(node?.matches(':focus-visible')&&node.dataset.id!==selected)selectNode(node.dataset.id);
});
document.addEventListener('keydown',event=>{
  if(contentView!=='story'||event.defaultPrevented||inlineEdit||event.isComposing||event.keyCode===229||event.ctrlKey||event.altKey||event.metaKey)return;
  if(['Delete','+','-'].includes(event.key)){
    if(shareMode&&event.key==='Delete')return;
    if(event.shiftKey&&event.key!=='+')return;
    if(workspace.view!=='customer'||projectFocus?.isOpen()||nodeEditor?.composing||drag||document.querySelector('dialog[open]'))return;
    if(event.target.isContentEditable||event.target.closest('input,textarea,select,button,a,[contenteditable]:not([contenteditable="false"])'))return;
    if(event.target!==document.body&&!viewport.contains(event.target))return;
    const ids=[...$('#nodes').querySelectorAll('.node.selected')].map(node=>node.dataset.id).filter(id=>data.nodes.some(node=>node.id===id));
    if(!ids.length)return;
    event.preventDefault();
    if(event.key==='Delete')requestNodeDeletion([...selectedIds]);else setNodesCollapsed(ids,event.key==='-');
    return;
  }
  if(event.shiftKey)return;
  if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)){
    if(workspace.view!=='customer'||projectFocus?.isOpen()||nodeEditor?.composing||drag||document.querySelector('dialog[open]'))return;
    if(event.target.isContentEditable||event.target.closest('input,textarea,select,button,a,[contenteditable]:not([contenteditable="false"])'))return;
    if(event.target!==document.body&&!viewport.contains(event.target))return;
    event.preventDefault();selectDirectionalNode(event.key);return;
  }
  if(shareMode||!['Enter','Tab'].includes(event.key)||!selected||selectedIds.size>1||workspace.view!=='customer')return;
  if(event.target.closest('input,textarea,select,button,a,[contenteditable="true"],dialog'))return;
  if(event.target!==document.body&&!viewport.contains(event.target))return;
  event.preventDefault();
  const context=packageContext(selected);
  if(context){beginPackage(event.key==='Tab'?selected:context.item.parentId?[...packageNodes].find(([,ref])=>ref.packageId===context.item.parentId)[0]:context.project.id);return;}
  createRelative(event.key==='Enter'?'sibling':'child');
});
function setNodesCollapsed(ids,collapsed) {
  const parents=new Set(data.edges.filter(edge=>edge.type==='contains').map(edge=>edge.source));
  const candidates=ids.filter(id=>parents.has(id));
  const levelFolded=candidates.filter(id=>levelFoldedStoryNodes.has(id));
  if(levelFolded.length){
    levelFolded.forEach(id=>levelFoldedStoryNodes.delete(id));
    if(!collapsed){
      levelFolded.forEach(id=>{if(storyCollapsed(data.nodes.find(node=>node.id===id)))revealedStoryNodes.add(id);});
      renderStoryVisibility();updateLevelControl('');return;
    }
  }
  const anchors=candidates.filter(id=>nodeLayer.querySelector(`[data-id="${CSS.escape(id)}"]`))
    .map(id=>displayGraph.nodes.find(node=>node.id===id));
  function restoreAnchor() {
    const anchor=anchors.find(node=>nodeLayer.querySelector(`[data-id="${CSS.escape(node.id)}"]`));
    if(!anchor)return;
    const placed=displayGraph.nodes.find(node=>node.id===anchor.id);
    camera.x+=(anchor.x-placed.x)*camera.zoom;camera.y+=(anchor.y-placed.y)*camera.zoom;
    cameraChanged();
  }
  if(hosted){
    const targets=candidates.filter(id=>storyCollapsed(data.nodes.find(node=>node.id===id))!==collapsed);
    if(targets.length){targets.forEach(id=>setStoryFold(id,collapsed));renderStoryVisibility();restoreAnchor();}
    return;
  }
  const targets=new Set(candidates.filter(id=>data.nodes.some(node=>node.id===id&&node.collapsed!==collapsed)));
  if(!targets.size){
    if(collapsed&&candidates.some(id=>revealedStoryNodes.has(id))){
      candidates.forEach(id=>revealedStoryNodes.delete(id));render(true);restoreAnchor();
    }
    return;
  }
  let next=structuredClone(data);
  next.nodes.forEach(node=>{if(targets.has(node.id))node.collapsed=collapsed;});
  const before=data;
  // Measure reopened cards before atomically saving the fold and its geometry.
  try {data=next;render(true,false);next=data;}finally{data=before;syncCustomer();}
  return afterSave(commitAtomicNodes(next),saved=>{
    if(saved){candidates.forEach(id=>revealedStoryNodes.delete(id));stopNodeEditor(false);render(true);restoreAnchor();}
    else render(true,false);
  });
}
function selectDirectionalNode(direction) {
  const cards=[...$('#nodes').querySelectorAll('.node')].map(element=>({id:element.dataset.id,rect:element.getBoundingClientRect()})).filter(card=>card.rect.width>0&&card.rect.height>0);
  const current=cards.find(card=>card.id===selected);
  let next=cards[0];
  if(current){
    const horizontal=direction==='ArrowLeft'||direction==='ArrowRight',sign=direction==='ArrowLeft'||direction==='ArrowUp'?-1:1;
    const x=(current.rect.left+current.rect.right)/2,y=(current.rect.top+current.rect.bottom)/2;
    next=cards.filter(card=>card!==current).map(card=>{
      const dx=(card.rect.left+card.rect.right)/2-x,dy=(card.rect.top+card.rect.bottom)/2-y;
      const forward=(horizontal?dx:dy)*sign,side=Math.abs(horizontal?dy:dx);
      return {...card,forward,side,aligned:side<=forward,distance:dx*dx+dy*dy};
    }).filter(card=>card.forward>.5).sort((a,b)=>Number(b.aligned)-Number(a.aligned)||a.distance-b.distance||a.side-b.side||a.id.localeCompare(b.id))[0];
  }
  if(!next||next.id===selected)return;
  stopNodeEditor(false);selectNode(next.id,{updateDataPositions:false});
  const element=[...$('#nodes').querySelectorAll('.node')].find(card=>card.dataset.id===next.id);
  element.focus({preventScroll:true});
  const card=element.getBoundingClientRect(),area=viewport.getBoundingClientRect(),margin=16;
  camera.x+=card.left<area.left+margin?area.left+margin-card.left:card.right>area.right-margin?area.right-margin-card.right:0;
  camera.y+=card.top<area.top+margin?area.top+margin-card.top:card.bottom>area.bottom-margin?area.bottom-margin-card.bottom:0;
  cameraChanged();
}
const panSurface=target=>!target.closest('.node,button,input,select,textarea,a,[contenteditable],.canvas-bottom,.edge');
function browseStoryWhileSaving(event) {
  if(workspace.view!=='customer'||contentView!=='story')return false;
  const target=event.target;
  if(!(target instanceof Element))return false;
  if(event.type==='pointerdown'&&event.button===0&&viewport.contains(target)&&panSurface(target))return true;
  if(inlineEdit)return false; // Do not turn gestures into a second inline commit.
  if(event.type==='wheel')return viewport.contains(target);
  const button=target.closest('[data-collapse],#zoom-in,#zoom-out,#zoom-reset,#fit');
  if(event.type==='keydown'){
    if(button&&['Enter',' '].includes(event.key))return true;
    return ['+','-'].includes(event.key)&&(target===document.body||panSurface(target)&&viewport.contains(target)||target.matches('.node'));
  }
  return !!button&&['pointerdown','click'].includes(event.type);
}
// Two touch points zoom the canvas around their midpoint. Tracking starts on window so a second finger is seen
// before any node or Hosted save handler reacts to it; the first finger's pending gesture is dropped uncommitted.
const storyTouches=new Map();
let pinch=null,touchSelection=null;
function pinchPoints() {
  const rect=viewport.getBoundingClientRect();
  return [...storyTouches.values()].slice(0,2).map(point=>({x:point.x-rect.left,y:point.y-rect.top}));
}
function cancelDragForPinch() {
  if(!drag)return;
  if(gestureFrame!==null){cancelAnimationFrame(gestureFrame);gestureFrame=null;}
  const gesture=drag;drag=null;
  nodeLayer.querySelectorAll('.node-resize--active').forEach(h=>h.classList.remove('node-resize--active'));
  clearDropPreview(gesture);
  if(!gesture.moved||gesture.mode==='pan')return;
  if(gesture.mode==='resize')data=gesture.before;
  else if(touchSelection)({selected,selectedIds,openProjectId,inspectorHidden}=touchSelection);
  render(true,false);
}
window.addEventListener('pointerdown',event=>{
  if(event.pointerType!=='touch'||!(event.target instanceof Element)||!viewport.contains(event.target)||viewport.closest('[hidden]'))return;
  storyTouches.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(storyTouches.size<2){touchSelection={selected,selectedIds:new Set(selectedIds),openProjectId,inspectorHidden};return;}
  event.preventDefault();event.stopImmediatePropagation();
  if(pinch)return;
  cancelDragForPinch();
  const [a,b]=pinchPoints();
  pinch={a,b,camera:{x:camera.x,y:camera.y,zoom:camera.zoom}};skipPointerClick=true;
},true);
window.addEventListener('pointermove',event=>{
  if(!storyTouches.has(event.pointerId))return;
  storyTouches.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(!pinch)return;
  event.stopImmediatePropagation();
  const [a,b]=pinchPoints();
  Object.assign(camera,pinchCamera(pinch.camera,pinch.a,pinch.b,a,b,MIN_ZOOM,MAX_ZOOM));cameraChanged();
},true);
for(const type of ['pointerup','pointercancel'])window.addEventListener(type,event=>{
  if(!storyTouches.delete(event.pointerId)||!pinch)return;
  event.stopImmediatePropagation();skipPointerClick=true;
  if(storyTouches.size<2)pinch=null;
},true);
// iOS Safari would otherwise zoom the whole page instead of the canvas.
for(const type of ['gesturestart','gesturechange','gestureend'])viewport.addEventListener(type,event=>event.preventDefault(),{passive:false});
viewport.addEventListener('pointerdown',event=>{
  if(event.button!==0)return;
  // A mouse has one pointer, so a drag still pending here lost its pointerup (e.g. released outside the window).
  if(drag&&event.pointerType==='mouse')finishDrag({type:'pointercancel',pointerId:drag.pointerId},true);
  if(drag)return;
  const replayedSelection=pendingInlinePointer;pendingInlinePointer=false;
  skipPointerClick=false;
  const handle=event.target.closest('[data-resize]');
  if(!handle&&event.target.closest('button,input,select,textarea,a,[contenteditable],.canvas-bottom,.edge'))return;
  const node=event.target.closest('.node');
  if(inlineEdit&&(node||hosted&&!hosted.saving))return;
  if(node){flushNodeEditor();if(hosted?.saving)return;}
  const id=shareMode?undefined:node?.dataset.id,mode=shareMode?'pan':handle?'resize':node?'node':'pan';
  drag={id,mode,pointerId:event.pointerId,additive:!handle&&event.ctrlKey,startX:event.clientX,startY:event.clientY,camera:{...camera},moved:false,replayedSelection,drop:null};
  if(handle){
    drag.initialWidth=(packageContext(id)?.item||data.nodes.find(n=>n.id===id)).width||WIDTH;
    event.preventDefault();viewport.setPointerCapture(event.pointerId);handle.classList.add('node-resize--active');
  }
  if(event.ctrlKey&&node&&!handle)event.preventDefault();
});
function clearDropPreview(gesture) {
  gesture.dropParent?.classList.remove('drop-parent');gesture.dropParent=null;
  if(!dropMarker.hidden)dropMarker.hidden=true;
  if(!dropMessage.hidden)dropMessage.hidden=true;
}
function dropTargets(gesture,packages) {
  if(gesture.geometry!==displayGraph){
    gesture.geometry=displayGraph;
    gesture.rect=viewport.getBoundingClientRect();
    gesture.targets=visibleGraph(displayGraph).nodes.filter(n=>packages?!!n.workPackage&&n.id!==gesture.id:!n.workPackage).map(n=>({
      n,w:sizes[n.id]?.width||n.width,h:sizes[n.id]?.height||(packages?80:150)
    }));
  }
  return gesture.targets;
}
function nearestDropTarget(targets,x,y,zoom) {
  let closest,limit=(28/zoom)**2;
  for(const target of targets){
    const {n,w,h}=target,dx=Math.max(n.x-x,0,x-n.x-w),dy=Math.max(n.y-y,0,y-n.y-h),distance=dx*dx+dy*dy;
    if(distance<limit||!closest&&distance===limit){closest=target;limit=distance;}
  }
  return closest;
}
function updateDropPreview(gesture,clientX,clientY) {
  const packages=gesture.mode==='package-structure',targets=dropTargets(gesture,packages);
  const x=(clientX-gesture.rect.left-camera.x)/camera.zoom,y=(clientY-gesture.rect.top-camera.y)/camera.zoom;
  const target=nearestDropTarget(targets,x,y,camera.zoom);
  const {n,w,h}=target||{};
  const zone=!target?'outside':!packages&&x>=n.x&&x<=n.x+w&&y>n.y+h*.25&&y<n.y+h*.75?'child':y>=n.y+h/2?'after':'before';
  if(gesture.preview&&gesture.preview.target===target&&gesture.preview.zone===zone)return;
  gesture.preview={target,zone};gesture.drop=null;
  clearDropPreview(gesture);dropMessage.hidden=false;
  if(!target){
    setText(dropMessage,packages?'拖至同级工作项上 / 下边缘，松手自动吸附排序。':'拖至目标卡片中间归入子项，上 / 下边缘调整同级顺序；松手无有效目标则不改变。');return;
  }
  const after=zone==='after',label={key:after?'下方':'上方'};
  if(packages){
    const {item,project}=gesture.source,p=n.workPackage;
    if(p.parentId!==item.parentId||p.completed!==item.completed){
      setText(dropMessage,'仅能在同一父级、相同完成状态的工作项之间调整顺序。');return;
    }
    const beforeId=after?gesture.packageSuccessor.get(p.id)??null:p.id;
    gesture.drop={projectId:project.id,packageId:item.id,beforeId};
    setText(dropMessage,'松手放在「{name}」{label} · 同级工作项',{name:p.name,label});
  }else{
    if(n.id===gesture.id){setText(dropMessage,'请拖至其他卡片的目标位置。');return;}
    const parents=gesture.parents.get(n.id)||[];
    if(zone!=='child'&&parents.length>1){setText(dropMessage,'目标有多个父级，请拖到明确的父节点中间。');return;}
    const parentId=zone==='child'?n.id:parents[0]??null;
    let beforeId=null;
    try {
      if(after){
        const {siblings}=gesture.validateDrop({parentId});
        beforeId=siblings[siblings.indexOf(n.id)+1]??null;
      }else if(zone==='before')beforeId=n.id;
      if(!after)gesture.validateDrop({parentId,beforeId});
    }catch(error){dropMessage.textContent=error.message;return;}
    gesture.drop={parentId,beforeId,edgeId:gesture.edgeId};
    if(zone==='child'){
      gesture.dropParent=nodeLayer.querySelector(`[data-id="${CSS.escape(n.id)}"]`);gesture.dropParent.classList.add('drop-parent');
      setText(dropMessage,'松手移入「{name}」的子项末尾',{name:n.title});return;
    }
    setText(dropMessage,'松手放在「{name}」{label} · {owner}',{name:n.title,label,
      owner:parentId?{key:'上级：{name}',params:{name:gesture.titles.get(parentId)}}:{key:'工作区画布根层级'}});
  }
  dropMarker.hidden=false;dropMarker.style.width=`${w}px`;dropMarker.style.transform=`translate(${n.x}px,${after?n.y+h+GAP/2:n.y-GAP/2}px)`;
}
function paintGesture(gesture,{x,y}) {
  gesture.painted={x,y};
  const dx=x-gesture.startX,dy=y-gesture.startY;
  if(gesture.mode==='pan'){
    camera.x=gesture.camera.x+dx;camera.y=gesture.camera.y+dy;cameraChanged();
  }else if(gesture.mode==='resize')resizeNode(gesture.id,gesture.snapWidth(gesture.initialWidth+dx/gesture.camera.zoom),true);
  else updateDropPreview(gesture,x,y);
}
viewport.addEventListener('pointermove',event=>{
  if(!drag||drag.pointerId!==event.pointerId||drag.additive)return;
  const dx=event.clientX-drag.startX,dy=event.clientY-drag.startY;
  if(!drag.moved){
    if(dx*dx+dy*dy<16)return;
    if(drag.mode==='node'){
      const source=packageContext(drag.id);
      if(source){
        drag.mode='package-structure';drag.source=source;
        const {item,project}=source,peers=sortWorkPackages(project.workPackages.filter(p=>p.parentId===item.parentId&&p.completed===item.completed&&p.id!==item.id));
        drag.packageSuccessor=new Map(peers.map((peer,i)=>[peer.id,peers[i+1]?.id]));
      }else{
        try {drag.validateDrop=prepareNodeMove(data,drag.id);}
        catch(error){drag=null;skipPointerClick=true;notify(error.message,true);return;}
        drag.mode='structure';drag.edgeId=uid();drag.parents=new Map();drag.titles=new Map(data.nodes.map(n=>[n.id,n.title]));
        for(const {type,source,target} of data.edges)if(type==='contains'){
          if(!drag.parents.has(target))drag.parents.set(target,[]);
          drag.parents.get(target).push(source);
        }
      }
      if(selected!==drag.id)selectNode(drag.id);
    }else if(drag.mode==='resize'){
      drag.before=structuredClone(data);
      drag.snapWidth=packageNodes.has(drag.id)?width=>width:
        prepareSiblingWidthSnap(data,drag.id,drag.camera.zoom,[...nodeLayer.children].map(card=>card.dataset.id));
    }
    viewport.setPointerCapture(event.pointerId);drag.moved=true;
  }
  const gesture=drag;
  gesture.point={x:event.clientX,y:event.clientY};
  if(gestureFrame===null)gestureFrame=requestAnimationFrame(()=>{
    gestureFrame=null;
    if(drag===gesture)paintGesture(gesture,gesture.point);
  });
});
function persistResize(before) {
  if(shareMode)return false;
  const next=data,preview=displayGraph;data=before;
  return afterSave(commitAtomicNodes(next,{gesture:true}),saved=>{
    // A fold can change the projection while a Hosted save is in flight.
    if(!saved||displayGraph!==preview)render(true,false);
    else {syncCustomer();updateUndoButton();updateDraftState();}
  });
}
function finishDrag(event,canceled=event.type==='pointercancel') {
  if(!drag||drag.pointerId!==event.pointerId)return;
  if(gestureFrame!==null){cancelAnimationFrame(gestureFrame);gestureFrame=null;}
  if(!canceled&&drag.moved&&(drag.painted?.x!==event.clientX||drag.painted?.y!==event.clientY)){
    paintGesture(drag,{x:event.clientX,y:event.clientY});
  }
  const completed=drag;drag=null;skipPointerClick=completed.moved||completed.replayedSelection;
  nodeLayer.querySelectorAll('.node-resize--active').forEach(h=>h.classList.remove('node-resize--active'));
  if(completed.mode==='pan'){flushNodeEditor();return;}
  if(canceled){
    clearDropPreview(completed);
    if(completed.mode==='resize'&&completed.moved){data=completed.before;render(true,false);}
    return;
  }
  if(!completed.moved&&completed.mode==='node'&&!completed.replayedSelection){selectNode(completed.id,{additive:completed.additive});skipPointerClick=true;}
  if(completed.moved&&completed.mode==='structure'&&completed.drop){
    try {
      const next=moveNode(data,completed.id,{...completed.drop,expandParent:!hosted});
      if(hosted)afterSave(commitAtomicNodes(next,{gesture:true}),saved=>{
        if(saved){
          if(completed.drop.parentId)setStoryFold(completed.drop.parentId,false);
          render();
        }
      });
      else commit(next);
    }
    catch(error){notify(error.message,true);}
  }
  if(completed.moved&&completed.mode==='package-structure'&&completed.drop){
    const plan=completed.drop;commit(moveWorkPackage(data,plan.projectId,plan.packageId,plan.beforeId));
  }
  clearDropPreview(completed);
  if(completed.moved&&completed.mode==='resize'){
    if(edgeLayer.classList.contains('story-width-preview'))drawEdges();
    const width=(packageContext(completed.id)?.item||data.nodes.find(n=>n.id===completed.id)).width||WIDTH;
    if(width===completed.initialWidth)data=completed.before;
    else if(hosted)persistResize(completed.before);
    else {checkpoint(completed.before);updateUndoButton();save();}
  }
  flushNodeEditor();
}
function deselectBlank() {
  const projectionChanged=openProjectId!==null;
  selected=null;selectedIds.clear();creating=false;openProjectId=null;packageCreating=null;
  if(isMobileDetails())inspectorHidden=true;
  if(projectionChanged)render(true);
  else {paintStorySelection();renderInspector();}
}
viewport.addEventListener('click',event=>{
  if(skipPointerClick&&event.isTrusted){event.preventDefault();event.stopPropagation();skipPointerClick=false;}
},true);
viewport.addEventListener('click',event=>{
  if(!event.target.closest('.node,.edge,button,input,textarea,select,.canvas-bottom,.canvas-caption,#drop-message'))deselectBlank();
});
viewport.addEventListener('pointerup',finishDrag);
viewport.addEventListener('pointercancel',finishDrag);
document.addEventListener('pointerup',event=>{
  if(drag?.pointerId===event.pointerId&&!viewport.contains(event.target))finishDrag(event,true);
},true);
window.addEventListener('blur',()=>{if(drag)finishDrag({type:'pointercancel',pointerId:drag.pointerId},true);});
document.addEventListener('click',event=>{
  if(contentView!=='story'||event.composedPath().includes($('#project-focus-host')))return;
  if(!openProjectId||event.composedPath().includes($('#inspector'))||event.target.closest('.zoom-tools,#icon-toggle'))return;
  const id=event.target.closest('.node')?.dataset.id;
  if(id===openProjectId||packageNodes.has(id))return;
  if(packageNodes.has(selected))selected=null;
  openProjectId=null;packageCreating=null;render(true);
});
function zoom(factor,x=viewport.clientWidth/2,y=viewport.clientHeight/2) {
  const z=Math.max(MIN_ZOOM,Math.min(MAX_ZOOM,camera.zoom*factor)),r=z/camera.zoom;
  camera.x=x-(x-camera.x)*r;camera.y=y-(y-camera.y)*r;camera.zoom=z;cameraChanged();
}
viewport.addEventListener('wheel',event=>{event.preventDefault();if(drag||pinch)return;const r=viewport.getBoundingClientRect();zoom(Math.exp(-event.deltaY*0.0015),event.clientX-r.left,event.clientY-r.top);},{passive:false});
function fit() {
  const nodes=visibleGraph(displayGraph).nodes;
  if(!nodes.length){Object.assign(camera,DEFAULT_VIEWPORT);transform();return;}
  const minX=Math.min(...nodes.map(n=>n.x)),minY=Math.min(...nodes.map(n=>n.y));
  const width=Math.max(...nodes.map(n=>n.x+(n.width||WIDTH)))-minX,height=Math.max(...nodes.map(n=>n.y+(sizes[n.id]?.height||150)))-minY;
  camera.zoom=Math.min(1,(viewport.clientWidth-90)/width,(viewport.clientHeight-130)/height);
  camera.zoom=Math.max(0.15,camera.zoom);camera.x=(viewport.clientWidth-width*camera.zoom)/2-minX*camera.zoom;camera.y=(viewport.clientHeight-height*camera.zoom)/2-minY*camera.zoom+8;cameraChanged();
}
function restoreStoryCamera() {
  if(workspace.view!=='customer'||storyCameras.has(workspace.activeCustomerId))return;
  fit();
}
$('#fit').onclick=fit;$('#zoom-in').onclick=()=>zoom(1.2);$('#zoom-out').onclick=()=>zoom(1/1.2);$('#zoom-reset').onclick=()=>zoom(1/camera.zoom);
$('#add').onclick=()=>{if(shareMode)return;selected=null;parentId=null;creating=true;render();};
async function undoWorkspace() {
  if(shareMode)return false;
  if(!history.length)return undoImport();
  return stepHistory(false);
}
async function redoWorkspace() {
  if(shareMode||!redoStack().length)return false;
  return stepHistory(true);
}
// Undo and redo move one snapshot between the customer's undo and redo stacks; the stacks change only after a successful write.
async function stepHistory(redo) {
  if(historyStepping)return;
  historyStepping=true;
  try {
    if(!await mayLeave())return;
    if(!hosted)discardCustomerDrafts();
    const source=redo?redoStack():history;
    if(!source.length)return;
    const customer=currentCustomer(),next=source.at(-1),cards=knowMeHistory.get(next)||customer.knowMeCards,retarget=wikiRetargets.get(next);
    const wiki=retarget?(redo?retargetWikiCards(customerWiki(customer),retarget.source,retarget.target,retarget.cards):retargetWikiCards(customerWiki(customer),retarget.target,retarget.source,retarget.cards)):customerWiki(customer);
    const architectureDiagrams=architectureHistory.get(next)??customer.architectureDiagrams;
    const reverse=structuredClone(nodeDraft?.before||data);
    knowMeHistory.set(reverse,structuredClone(customer.knowMeCards));
    architectureHistory.set(reverse,customer.architectureDiagrams);
    if(retarget)wikiRetargets.set(reverse,retarget);
    try {
      if(storageBlocked)throw new Error(t('原存储受保护，请先导入有效备份。'));
      await writeWorkspace({...workspace,customers:workspace.customers.map(item=>item.id===workspace.activeCustomerId?
        {...item,graph:next,knowMeCards:cards,...wikiField(wiki),architectureDiagrams}:item)},undefined,()=>true,error=>{throw error;});
    }catch(error){
      if(contentView==='architecture'){saveFailed=true;if(hosted)updateHostedStatus();else setSaveStatus(localFailKey(),'error');}
      notify(error.message,true);return;
    }
    if(hosted)discardCustomerDrafts();
    const target=redo?history:redoStack();
    source.pop();target.push(reverse);if(target.length>30)target.shift();
    data=next;Object.assign(currentCustomer(),{knowMeCards:structuredClone(cards),architectureDiagrams});setCustomerWiki(currentCustomer(),wiki);if(contentView==='wiki')wikiView?.refresh();
    lastProjectEdit=null;lastKnowMeEdit=null;saveFailed=false;revealedStoryNodes.clear();levelFoldedStoryNodes.clear();
    selected=null;creating=false;render();if(contentView==='know-me')knowMe.refresh();
    if(contentView==='architecture')architectureView.refresh();
  }finally {historyStepping=false;}
}
$('#undo').onclick=undoWorkspace;
$('#redo').onclick=redoWorkspace;
document.addEventListener('keydown',event=>{
  if(!(event.ctrlKey||event.metaKey)||event.altKey||event.defaultPrevented||event.isComposing||event.keyCode===229)return;
  const key=event.key.toLowerCase(),redo=key==='y'&&!event.shiftKey||key==='z'&&event.shiftKey;
  if(!redo&&key!=='z')return;
  if(contentView!=='story'||workspace.view!=='customer'||shareMode||inlineEdit||nodeEditor?.composing||drag||projectFocus?.isOpen()||document.querySelector('dialog[open]'))return;
  if(event.target.isContentEditable||event.target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return;
  event.preventDefault();
  if(redo)redoWorkspace();else undoWorkspace();
});
$('#home-undo-import').onclick=undoImport;
function applySearch(){
  query=$('#search').value.trim();
  const matches=storyMatches(),first=matches.values().next().value,count=revealedStoryNodes.size;
  if(first)reveal(first);
  if(revealedStoryNodes.size!==count)renderStoryVisibility();
  else for(const card of nodeLayer.children)card.classList.toggle('dim',Boolean(query&&!card.dataset.workPackage&&!matches.has(card.dataset.id)));
  if(first)centerOn(first);
}
function clearSearch(){const input=$('#search');input.value='';applySearch();input.focus();}
$('#search').oninput=applySearch;
$('#search').addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!event.target.value||event.isComposing)return;
  event.preventDefault();event.stopPropagation();clearSearch();
});
$('.search-clear').onclick=clearSearch;
// Prototype: expand the STORY tree to a fixed depth without touching saved folds.
function expandStoryLevel(level){
  revealedStoryNodes.clear();levelFoldedStoryNodes.clear();
  if(level){
    const limit=level==='all'?Infinity:Number(level),contains=data.edges.filter(edge=>edge.type==='contains');
    const hasParent=new Set(contains.map(edge=>edge.target)),parents=new Set(contains.map(edge=>edge.source));
    const children=new Map();contains.forEach(edge=>{if(!children.has(edge.source))children.set(edge.source,[]);children.get(edge.source).push(edge.target);});
    const depth=new Map(),queue=data.nodes.filter(node=>!hasParent.has(node.id)).map(node=>[node.id,1]);
    while(queue.length){const [id,d]=queue.shift();if(depth.has(id))continue;depth.set(id,d);(children.get(id)||[]).forEach(child=>queue.push([child,d+1]));}
    const folds=storyFoldsByCustomer.get(workspace.activeCustomerId);
    for(const node of data.nodes){
      if(!parents.has(node.id))continue;
      const open=(depth.get(node.id)||1)<limit,folded=folds?.get(node.id)??node.collapsed;
      if(open&&folded)revealedStoryNodes.add(node.id);
      else if(!open&&!folded)levelFoldedStoryNodes.add(node.id);
    }
  }
  renderStoryVisibility();updateLevelControl(level);fit();
}
function updateLevelControl(level){
  levelCurrent=level;
  document.querySelectorAll('.level-seg [data-level]').forEach(b=>{const on=level!==''&&b.dataset.level===String(level);b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
}
const levelTreeIcon='<circle cx="3" cy="4" r="1.6" fill="currentColor"/><path d="M3 5.6v6.4h3"/><circle cx="7.6" cy="12" r="1.6" fill="currentColor"/>';
const levelBadge=(text,size=10,y=11.6)=>`${levelTreeIcon}<text x="16.5" y="${y}" text-anchor="middle" font-size="${size}" font-weight="700" fill="currentColor" stroke="none">${text}</text>`;
const levelIcons={2:levelBadge('2'),3:levelBadge('3'),all:levelBadge('∞',11,12),'':'<path d="M3.4 8.4a4.6 4.6 0 1 0 1.5-3.6"/><path d="M4.6 2.4v2.8h2.8"/>'};
const levelCollapseIcon='<path d="M4 2.5l4 3.2 4-3.2M4 13.5l4-3.2 4 3.2"/>';
const levelBars=(rows,x0,step,right)=>rows.map(([y,x])=>`<path d="M${x0+x*step} ${y}H${right}"/>`).join('');
const levelChev=(x,y,w=2.4,h=1.8)=>`<path d="M${x-w} ${y-h/2}l${w} ${h}l${w} -${h}"/>`;
const levelIconSets={
  3:{name:'树形徽标',icons:levelIcons},
  a:{name:'左箭头+横条',icons:{
    2:levelChev(3,8)+'<g stroke-width="1.8">'+levelBars([[5,0],[11,1]],8,3,20.5)+'</g>',
    3:levelChev(3,8)+'<g stroke-width="1.8">'+levelBars([[3.5,0],[8,1],[12.5,2]],8,3,20.5)+'</g>',
    all:levelChev(3,6.2)+levelChev(3,10.2)+'<g stroke-width="1.6">'+levelBars([[2.5,0],[6.2,1],[9.9,2],[13.6,3]],8,2.6,20.5)+'</g>',
    '':levelCollapseIcon}},
  b:{name:'横条+下箭头',icons:{
    2:'<g stroke-width="1.8">'+levelBars([[2.5,0],[6.5,1]],2.5,3.5,13.5)+'</g>'+levelChev(8,12.2,3,2),
    3:'<g stroke-width="1.6">'+levelBars([[2,0],[5.2,1],[8.4,2]],2.5,3,13.5)+'</g>'+levelChev(8,12.8,3,2),
    all:'<g stroke-width="1.6">'+levelBars([[2,0],[5.2,1],[8.4,2]],2.5,3,13.5)+'</g>'+levelChev(6,12.8,2.2,2)+levelChev(11,12.8,2.2,2),
    '':levelCollapseIcon}},
  c:{name:'箭头横条成对',icons:{
    2:[0,1].map(i=>levelChev(3+i*3,5+i*6,1.9,1.6)+`<path stroke-width="1.8" d="M${7.5+i*3} ${5+i*6}H20.5"/>`).join(''),
    3:[0,1,2].map(i=>levelChev(3+i*3,3+i*5,1.9,1.6)+`<path stroke-width="1.7" d="M${7.5+i*3} ${3+i*5}H20.5"/>`).join(''),
    all:[0,1,2,3].map(i=>levelChev(3+i*2.6,2.2+i*3.85,1.7,1.4)+`<path stroke-width="1.5" d="M${7+i*2.6} ${2.2+i*3.85}H20.5"/>`).join(''),
    '':levelCollapseIcon}},
  d1:{name:'横线+外撑箭头',w:16,icons:{
    2:'<g stroke-width="1.8"><path d="M3 5.5H13M3 10.5H13"/></g>',
    3:'<g stroke-width="1.7"><path d="M3 4H13M3 8H13M3 12H13"/></g>',
    all:'<g stroke-width="1.7"><path d="M4.5 6.5L8 3l3.5 3.5M4.5 9.5L8 13l3.5-3.5"/></g>',
    '':levelIcons['']}},
  d2:{name:'横线+相对箭头',w:16,icons:{
    2:'<g stroke-width="1.8"><path d="M3 5.5H13M3 10.5H13"/></g>',
    3:'<g stroke-width="1.7"><path d="M3 4H13M3 8H13M3 12H13"/></g>',
    all:'<g stroke-width="1.7"><path d="M4.5 3L8 6.5L11.5 3M4.5 13L8 9.5l3.5 3.5"/></g>',
    '':levelIcons['']}}
};
const levelParams=new URLSearchParams(location.search);
let levelCurrent='',levelIconSet=levelIconSets[levelParams.get('expandIcons')]?levelParams.get('expandIcons'):'3';
function renderLevelControl(){
  const seg=$('.level-seg'),set=levelIconSets[levelIconSet];
  seg.dataset.iconSet=levelIconSet;
  seg.innerHTML=[['2','展开到二级'],['3','展开到三级'],['all','展开全部'],['','恢复默认展开']].map(([v,title])=>{
    const w=set.w||(v&&levelIconSet!=='b'?22:16);
    return `<button type="button" data-level="${v}" title="${title}" aria-label="${title}" aria-pressed="false"><svg viewBox="0 0 ${w} 16" width="${w}" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${set.icons[v]}</svg></button>`;
  }).join('');
  updateLevelControl(levelCurrent);
  document.querySelectorAll('#expand-demo [data-icon-set]').forEach(b=>b.classList.toggle('on',b.dataset.iconSet===levelIconSet));
}
{
  const seg=document.createElement('div');seg.className='level-seg';seg.setAttribute('role','group');seg.setAttribute('aria-label','展开层级');
  seg.onclick=event=>{const b=event.target.closest('[data-level]');if(b)expandStoryLevel(b.dataset.level);};
  $('.toolbar .search-box').before(seg);
  if(levelParams.has('expandIcons')){
    const panel=document.createElement('div');panel.id='expand-demo';
    panel.innerHTML='<span>图标款式</span>'+Object.entries(levelIconSets).map(([k,v])=>`<button type="button" data-icon-set="${k}">${k} ${v.name}</button>`).join('');
    panel.onclick=event=>{
      const k=event.target.closest('[data-icon-set]')?.dataset.iconSet;if(!k)return;
      levelIconSet=k;const url=new URL(location.href);url.searchParams.set('expandIcons',k);window.history.replaceState(window.history.state,'',url);renderLevelControl();
    };
    document.body.append(panel);
  }
  renderLevelControl();
}
function downloadWorkspace(contents,{suffix='',name=getLocale()==='en'?'all-data-backup':'全部数据备份'}={}) {
  const blob=new Blob([contents],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=`Story-${name}-${new Date().toISOString().slice(0,10)}${suffix}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('#export').onclick=()=>{
  if(hosted?.blocked||sharing?.selection)return;
  if(!hosted)syncCustomer();
  downloadWorkspace(hosted?hosted.backup():serializeWorkspace(workspace));
  notify(t(dirty||inlineChanged()||knowMe?.hasDraft()||wikiView?.hasDraft()||architectureView?.hasDraft()||hosted?.recovery()?'已导出已保存的数据，不包含尚未提交的文字或表单。':'已导出 JSON 备份，请妥善保管。'));
};
// Export and Share without blurring an editor that may save on focus loss.
for(const button of ['#customer-export','#customer-share'])if($(button))$(button).onmousedown=event=>{
  if(event.button===0&&document.activeElement?.matches('input,textarea,[contenteditable]'))event.preventDefault();
};
$('#customer-export').onclick=()=>{
  if(workspace.view!=='customer'||hosted?.blocked)return;
  try {
    const saved=hosted?JSON.parse(hosted.backup()):restoreWorkspace(localStorage);
    downloadWorkspace(serializeCustomerBackup(saved,workspace.activeCustomerId),{name:getLocale()==='en'?'workspace-backup':'工作区备份'});
    notify(t('customer.exported'));
  }catch(error){notify(t('customer.error.export',{error:error.message}),true);}
};
// The open inline edit, as a key to tell whether the exported copy still holds what is typed.
function inlineDraftKey() {return inlineEdit&&inlineChanged()?JSON.stringify([inlineEdit.customerId,inlineEdit.id,inlineEdit.packageRef,Object.values(inlineEdit.inputs).map(input=>input.value)]):'';}
// The refused write with the open inline edit merged in; throws when the edit cannot be kept (for example an empty title).
// Without a refused write (for example a sign-in that found a newer server copy), this page's data is the copy, as Enter would record it.
const unconfirmedBase=()=>hosted.recovery()||(syncCustomer(),serializeWorkspace(workspace));
function unconfirmedWithDraft() {
  const copy=migrateWorkspace(JSON.parse(unconfirmedBase()));
  // The refused write may have removed this customer (for example a delete); then nothing can hold the edit.
  if(!copy.customers.some(customer=>customer.id===inlineEdit.customerId))throw Object.assign(new Error('missing customer'),{missing:true});
  copy.customers=copy.customers.map(customer=>customer.id===inlineEdit.customerId?{...customer,graph:withInlineEdit(customer.graph)}:customer);
  return serializeWorkspace(copy);
}
function exportUnconfirmed() {
  // Text typed in an open inline editor after the refused write goes into the copy too.
  let contents=unconfirmedBase(),draft=inlineDraftKey(),partial=false;
  if(draft)try {contents=unconfirmedWithDraft();}catch{draft='';partial=true;}
  downloadWorkspace(contents,{suffix:'-unconfirmed'});exportedCopy=true;exportedDraft=draft;
  notify(t(partial?'save.conflict.exportedPartial':'save.conflict.exported'));return true;
}
// Changed text in the open inline editor that the exported copy does not hold.
const draftOutsideCopy=()=>{const draft=inlineDraftKey();return!!draft&&draft!==exportedDraft;};
function confirmDropDraft() {
  let body=exportedCopy||hosted.recovery()?'save.conflict.draftBody':'save.conflict.draftNoCopyBody';
  try {unconfirmedWithDraft();}catch(error){body=error.missing?'save.conflict.draftMissingBody':'save.conflict.draftInvalidBody';}
  return confirmAction('save.conflict.draftTitle',body,{},{confirmLabel:'save.conflict.draftDiscard',cancelLabel:'save.switch.stay'});
}
$('#save-banner').onclick=async event=>{
  const button=event.target.closest('[data-save-action]');
  if(!button||button.disabled||shareMode||sharing?.selection||hosted?.blocked)return;
  const action=button.dataset.saveAction;
  if(action==='retry')void retryHosted();
  else if(action==='wiki')wikiView?.retry();
  else if(action==='dismiss'){dragFailed=false;renderSaveBanner();}
  else if(action==='backup'){
    syncCustomer();
    // Include the open inline edit, which a full storage could not keep.
    let copy=workspace,partial=false;
    if(inlineEdit&&inlineChanged())try {copy={...workspace,customers:workspace.customers.map(customer=>customer.id===inlineEdit.customerId?{...customer,graph:withInlineEdit(customer.graph)}:customer)};}catch{partial=true;}
    downloadWorkspace(serializeWorkspace(copy));
    notify(t(partial?'已导出已保存的数据，不包含尚未提交的文字或表单。':'save.local.exported'));
  }
  else if(action==='export')exportUnconfirmed();
  else if(action==='reload'){
    if(!exportedCopy&&hosted.recovery()&&!await confirmAction('save.conflict.reloadTitle','save.conflict.reloadBody',{},{confirmLabel:'save.conflict.reloadAnyway'}))return;
    if(draftOutsideCopy()&&!await confirmDropDraft())return;
    // With a copy exported, the same prompt comes back after the reload so step ③ can follow.
    if(exportedCopy)sessionStorage.setItem(RESTORE_UNCONFIRMED,'1');
    if(!hosted.reloadPage())sessionStorage.removeItem(RESTORE_UNCONFIRMED);
  }else if(action==='restore'){
    if((!exportedCopy||draftOutsideCopy())&&!exportUnconfirmed())return;
    // Text the copy could not take stays on the page unless it is given up on purpose.
    if(draftOutsideCopy()&&!await confirmDropDraft())return;
    sessionStorage.setItem(RESTORE_UNCONFIRMED,'1');
    // Let the download start before the page goes away.
    setTimeout(()=>hosted.reloadPage(),300);
  }else if(action==='pick'){restorePending=false;renderSaveBanner();$('#import-file').click();}
  else if(action==='forget'){restorePending=false;renderSaveBanner();}
};
if(hosted){
  // Transient failures are resent when the network returns and every 30 seconds; conflicts and sign-in wait for the user.
  const autoRetry=()=>{
    if(shareMode||sharing?.selection||retrying||!hosted.retryable||hosted.saving||hosted.blocked||hosted.leaving)return;
    void retryHosted({quiet:true});
  };
  window.addEventListener('online',autoRetry);
  setInterval(autoRetry,AUTO_RETRY_MS);
}
const importButton=$('#import');
importButton.setAttribute('aria-haspopup','dialog');
importButton.setAttribute('aria-controls','customer-import-dialog');
const importDialog=createCustomerImportDialog(app,importButton);
let backupOperation=false,externalWorkspaceChange=false;
if(!hosted)window.addEventListener('storage',event=>{
  if(event.storageArea===localStorage&&(event.key===STORAGE_KEY||event.key===null))externalWorkspaceChange=true;
});

function guardBackupOperation(restore=false) {
  if(hosted?.conflict)throw new Error(t('account.conflict'));
  if(pendingNodeTrack||hosted?.blocked||hosted?.saving||hosted?.recovery())throw new Error(t('import.error.pendingSave'));
  if(externalWorkspaceChange)throw new Error(t('import.error.external'));
  if(storageBlocked&&!restore)throw new Error(t('import.error.protected'));
  if(formDrafts.size||inlineChanged()||inlineEdit?.composing||nodeEditor?.composing||drag||customerDrag||
    knowMe?.hasDraft()||wikiView?.hasDraft()||architectureView?.hasDraft()||projectFocus?.hasDraft())throw new Error(t('import.error.draft'));
}
function backupBaseline() {
  const contents=JSON.stringify(workspace);
  return {workspace:JSON.parse(contents),contents,stored:hosted?null:localStorage.getItem(STORAGE_KEY)};
}
function checkBackupBaseline(base,restore=false) {
  guardBackupOperation(restore);
  if(JSON.stringify(workspace)!==base.contents||(!hosted&&localStorage.getItem(STORAGE_KEY)!==base.stored)){
    throw new Error(t('import.error.changed'));
  }
}
async function saveImportSnapshot(next,operation='import') {
  if(shareMode)return false;
  try {
    await writeWorkspace(next,{enforceBackupLimit:true,backupLimitMessage:'import.error.size',operation},()=>true,error=>{throw error;});
  }catch(error){
    const unconfirmed=hosted&&['unavailable','service_unavailable'].includes(error.code);
    // The import is not on screen, so its unsaved copy is dropped rather than retried later.
    hosted?.discardRecovery();
    throw new Error(unconfirmed?t('import.error.unconfirmed'):t('import.error.save',{error:error.message}),{cause:error});
  }
}
async function adoptImportSnapshot(next,undo,{changes,onlyCanvas}={}) {
  if(projectFocus.isOpen()){
    focusReturnState=null;
    await projectFocus.close();
  }
  if(changes){
    for(const [id,{before,after,modules}]of changes){
      histories.delete(id);
      if(JSON.stringify(before?.graph)===JSON.stringify(after.graph))continue;
      if(modules.includes('story')){storyFoldsByCustomer.delete(id);storyCameras.delete(id);}
      if(modules.includes('story')||modules.includes('track'))recentProjects.delete(id);
    }
  }else {
    histories.clear();
    if(onlyCanvas){
      storyFoldsByCustomer.delete(next.activeCustomerId);storyCameras.delete(next.activeCustomerId);recentProjects.delete(next.activeCustomerId);
    }else {
      storyFoldsByCustomer.clear();storyCameras.clear();recentProjects.clear();
    }
  }
  workspaceUndo=undo;workspace=next;storageBlocked=false;saveFailed=false;
  lastProjectEdit=lastKnowMeEdit=null;
  activateWorkspace(false);
}
async function undoImport() {
  if(!workspaceUndo||backupOperation||importDialog.open||$('#confirm-dialog').open)return;
  backupOperation=true;
  try {
    guardBackupOperation();
    const base=backupBaseline(), undo=workspaceUndo, selective=undo.kind==='selection';
    const next=selective?undoCustomerImport(base.workspace,undo.changes,{allowDerivedLayout:!hosted}):validateImportWorkspace(undo.before);
    if(!await confirmAction(selective?'import.undoTitle':'撤销工作区导入？',
      selective?'import.undoBody':'将恢复导入前的全部工作区及其画布，替换导入后新增或修改的工作区数据。'))return;
    checkBackupBaseline(base);
    await saveImportSnapshot(next,selective?'import':'restore');
    await adoptImportSnapshot(next,null,{changes:undo.changes});
    notify(t('import.undone'));
  }catch(error){notify(error.message,true);}
  finally {backupOperation=false;}
}
async function chooseBackup(event,restore=false) {
  const file=event.target.files?.[0];event.target.value='';
  if(!file||sharing?.selection||backupOperation||importDialog.open||$('#confirm-dialog').open)return;
  backupOperation=true;
  try {
    guardBackupOperation(restore);
    const base=backupBaseline();
    if(file.size>WORKSPACE_BACKUP_LIMIT)throw new Error(t('备份不能超过 5 MB。'));
    const raw=JSON.parse(await file.text()),legacy=raw?.version===1, source=migrateWorkspace(raw);
    const canvas=restore&&legacy&&base.workspace.customers.find(customer=>customer.id===base.workspace.activeCustomerId);
    for(const customer of (canvas?base.workspace:source).customers)if(customer.logo)await checkCustomerLogoPixels(customer.logo);
    checkBackupBaseline(base,restore);
    if(!restore){
      if(!source.customers.length)throw new Error(t('import.error.empty'));
      importDialog.show({source,legacy,current:base.workspace,
        prepare:selections=>{checkBackupBaseline(base);return planCustomerImport(base.workspace,source,selections,uid);},
        commit:async plan=>{
          checkBackupBaseline(base);
          await saveImportSnapshot(plan.workspace);
          await adoptImportSnapshot(plan.workspace,{kind:'selection',changes:plan.changes},{changes:plan.changes});
          notify(t('import.done'));
        }
      });
      return;
    }

    const next=validateImportWorkspace(restoreMissingWiki(base.workspace,source,{legacy}));
    if(!await confirmAction(canvas?'用旧版备份替换当前工作区画布？':'用备份替换全部工作区？',
      canvas?'仅替换「{name}」的画布，其他工作区保留。建议先导出；导入后可撤销。':'备份包含 {count} 个工作区，将替换当前全部工作区及其画布和视口。建议先导出；导入后可撤销。',
      {name:canvas?.name,count:source.customers.length}))return;
    checkBackupBaseline(base,true);
    const original=validateWorkspace(base.workspace);
    const same=JSON.stringify(hosted?next.customers:next)===JSON.stringify(hosted?original.customers:original);
    if(!storageBlocked&&same)throw new Error(t('import.error.noChanges'));
    await saveImportSnapshot(next,'restore');
    await adoptImportSnapshot(next,{kind:'restore',before:base.workspace},{onlyCanvas:!!canvas});
    notify(t('导入完成，工作区已恢复。'));
  }catch(error){notify(t('import.error.failed',{error:error.message}),true);}
  finally {backupOperation=false;}
}
importButton.onclick=()=>$('#import-file').click();
$('#restore-backup').onclick=()=>$('#restore-file').click();
$('#import-file').onchange=chooseBackup;
$('#restore-file').onchange=event=>chooseBackup(event,true);
const focusHost=$('#project-focus-host');
let selectedFocusItem=null;
function paintFocusSelection() {
  const project=findTrack(projectFocus?.projectId)?.board;
  focusHost.querySelectorAll('.project-focus-row').forEach(row=>{
    row.classList.toggle('project-focus-selected',row.dataset.focusId===selectedFocusItem);
    row.classList.toggle('project-focus-no-detail',!project?.workPackages.find(p=>p.id===row.dataset.focusId)?.detail?.trim());
  });
}
for(const name of ['pointerdown','focusin'])focusHost.addEventListener(name,event=>{
  const row=event.target.closest('[data-focus-id]');
  if(row){selectedFocusItem=row.dataset.focusId;paintFocusSelection();}
  else if(name==='pointerdown'&&!event.target.closest('button,input,textarea')){selectedFocusItem=null;paintFocusSelection();}
},true);
new MutationObserver(paintFocusSelection).observe(focusHost,{childList:true,subtree:true});
const focusOptions=(readOnly=false)=>({
  host:focusHost,
  embedded:true,
  readOnly,
  guardUnload:!hosted&&!readOnly,
  listProjects:()=>listTracks(data).map(({id,primary,board})=>({id,title:primary.title,subtitle:primary.subtitle,status:board.status,counts:focusTrackCounts(board),board})),
  getProject:id=>{
    const track=findTrack(id);
    if(!track)return null;
    const {primary,board}=track,nodes=new Map(data.nodes.map(node=>[node.id,node])),colors=nodeColors(data);
    const linkedNodes=[primary.id,...trackStoryNeighborIds(data,primary.id)].map(nodeId=>{
      const {id,title,subtitle,width,highlighted,highlightColor,isProject,trackPaused}=nodes.get(nodeId);
      return {id,title,subtitle,width,focusColor:colors.get(id).actual,highlighted,highlightColor,canSetPrimary:id!==primary.id&&!isProject&&!trackPaused};
    });
    return structuredClone({...primary,id,status:board.status,workPackages:board.workPackages,boardColumns:board.boardColumns,
      focusColor:colors.get(primary.id).actual,primaryNodeId:primary.id,linkedNodes});
  },
  onChange:saveProjectPackages,onClose:id=>{if(!shareMode?.tearing)restoreProjectCanvas(id);},
  ...(!readOnly||shareAllows('story')?{onOpenStory:()=>$('#customer-story-tab').click(),onOpenStoryNode:openTrackStoryNode}:{}),
  onSetPrimaryStoryNode:changeOpenTrackPrimary,
  onTransferTrackItem:transferOpenTrackItem,
  onError:error=>notify(error.focusKey?t(error.focusKey,error.focusParams):error.message,true)
});
projectFocus=createProjectFocus(focusOptions());
new ResizeObserver(()=>{clearTimeout(saveTimer);saveTimer=setTimeout(()=>{measureAndLayout(!languageLayoutOnly,{previewWidth:drag?.mode==='resize'&&drag.moved});},60);}).observe(nodeLayer);
$('#language-toggle').innerHTML='<span lang="en">EN</span> / <span lang="zh-CN">中</span>';
$('#language-toggle').onclick=()=>{
  try {setLocale(getLocale()==='zh'?'en':'zh');}
  catch(error){notify(t('语言切换失败：{error}。',{error:error.message}),true);}
};
const storyFullscreen=$('#story-fullscreen');
function paintStoryFullscreen(active=appFullscreen().isActive()) {
  const label=active?'退出全屏':'全屏';
  storyFullscreen.setAttribute('aria-pressed',String(active));
  for(const attribute of ['title','aria-label']){storyFullscreen.setAttribute(attribute,t(label));storyFullscreen.setAttribute(`data-i18n-${attribute}`,label);}
}
storyFullscreen.onclick=()=>appFullscreen().toggle();
appFullscreen().onChange(paintStoryFullscreen);
subscribe(()=>{
  languageLayoutOnly=true;
  localize(document);
  paintStoryFullscreen();
  if(contentView==='story')render(true,false,false);else renderNavigation();
  if(nodeEditor?.form.elements.title?.validity.customError)nodeEditor.form.elements.title.setCustomValidity(t('标题不能为空，输入已保留。'));
  if(inlineEdit?.inputs.title.validity.customError&&!inlineEdit.inputs.title.value.trim())inlineEdit.inputs.title.setCustomValidity(t('标题不能为空，请填写文字或按 Esc 取消编辑。'));
  renderSaveBanner();
  notify(t('界面语言已切换，不会修改工作区内容。'));
});
localize(document);
if(hosted){
  sharing=(await import('./customer-sharing.js')).createCustomerSharing({app,hosted,notify,onNavigation:renderNavigation,onIndex:()=>{renderCustomerRail();paintShareButton();}});
  void sharing.refresh();
}
render();
restoreStoryCamera();
if(hosted)hosted.attach({drafts:hasDrafts,onStatus:updateHostedStatus,notify,browseWhileSaving:event=>isDeferrableNavClick(event)||browseStoryWhileSaving(event),isPreparingSave:()=>!!pendingNodeTrack});
// Step ③ of a conflict continues after the reload: the exported copy is picked through the usual import review.
if(hosted&&!shareMode&&sessionStorage.getItem(RESTORE_UNCONFIRMED)){sessionStorage.removeItem(RESTORE_UNCONFIRMED);restorePending=true;renderSaveBanner();}
else if(loadError){notify(loadError,true);save();}else save();
if(hosted&&!shareMode){
  const intent=takeArchitectureIntent();
  if(intent){
    pendingArchIntent=intent;
    if(await navigateCustomer(intent.customerId)&&workspace.activeCustomerId===intent.customerId&&contentView!=='architecture')await openArchitecture();
    pendingArchIntent=null;
  }
}
if(appearanceError)notify(appearanceError,true);
if(getLocaleLoadError())notify(t('语言偏好读取失败，已使用中文：{error}',{error:getLocaleLoadError().message}),true);
