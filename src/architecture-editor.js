// ARCH v3 editor: adapts the vendored AntV X6 graph to the v2 diagram model. Loaded lazily by architecture.js.
import { attr, getLocale, subscribe, t, ui } from './i18n.js';
import { SHAPES, GROUPS, DEF_STYLE, GLYPH, shapeName, shapeText } from './architecture-shapes.js';
import { ARCH_LIMITS, architectureCellCount, architectureTitle, isArchitectureV2, makeShape, migrateArchitectureV1,
  newArchitectureDoc, parseArchitectureImport, resolveArchitectureLink, uid, validateArchitectureDoc } from './architecture-model.js';
import { clearDraft, loadDraft, saveDraft } from './architecture-cache.js';
import { afterSave, fitSaveTip, paintSaveChip, SAVE_FAILED, saveChip } from './save-result.js';
import { PALETTE } from './model.js';

const ACC = '#0969da';
const LINK_ICON = 'M-3 1.5l3-3 M-1.5-3.5l1-1a2.1 2.1 0 0 1 3 3l-1 1 M1.5 3.5l-1 1a2.1 2.1 0 0 1-3-3l1-1';
const VIRTUAL_AT = 500, SNAP = 10, PANELS_KEY = 'udon.arch.panels.v1';
const RANK = kind => SHAPES[kind]?.ct ? SHAPES[kind].rank ?? 9 : 99;
const msg = (key,params) => t(`architecture.${key}`,params);
const label = (key,params) => ui(`architecture.${key}`,params);
const local = (name,key,params) => attr(name,`architecture.${key}`,params);
const esc = value => String(value).replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const snap = value => Math.round(value/SNAP)*SNAP;
const def = kind => SHAPES[kind] || SHAPES.rect;
const styleOf = shape => ({...DEF_STYLE,...def(shape.kind).style,...shape.style});
const compact = value => {
  const out = {};
  for (const [key,item] of Object.entries(value)) if (item !== undefined && item !== '' && !(Array.isArray(item) && !item.length && key !== 'points')) out[key] = item;
  return out;
};
const ports = {groups:Object.fromEntries([['t','top'],['r','right'],['b','bottom'],['l','left']].map(([name,position]) => [name,{position,
  attrs:{circle:{r:5,magnet:true,stroke:ACC,strokeWidth:1.5,fill:'#fff'}}}]))};
const PORT_ITEMS = ['t','r','b','l'].map(group => ({id:group,group}));
// ARCH colour fields pick from Story's palette (with None/Custom fallbacks).
const SWATCHES = [...PALETTE].sort((a,b) => a.row-b.row || a.column-b.column);
const COLOR_KEYS = {fill:{label:'fill',none:true},stroke:{label:'stroke',none:true},fc:{label:'fontColor'},edgeStroke:{label:'stroke'}};
const swatchOf = value => PALETTE.find(c => c.value === String(value ?? '').toUpperCase());
const tick = value => {
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff', n = parseInt(hex.slice(1),16);
  return ((n>>16)*.299+((n>>8)&255)*.587+(n&255)*.114) > 155 ? '#263b30' : '#ffffff';
};

function geomAttrs(shape) {
  const d = def(shape.kind), {w,h} = shape, out = {body:{d:d.path(w,h)},badge:{transform:`translate(${w-4},4)`}};
  if (d.tile || d.lbl === 'below') {
    const k = Math.min(w,h)*.52/24;
    out.glyph = {transform:`translate(${(w-24*k)/2},${(h-24*k)/2}) scale(${k})`};
    out.label = {x:w/2,y:h+6,textAnchor:'middle',textVerticalAnchor:'top'};
  } else if (d.ct) {
    out.glyph = {transform:'translate(10,8) scale(0.67)'};
    out.label = {x:d.icon ? 32 : 12,y:16,textAnchor:'start',textVerticalAnchor:'middle'};
  } else if (d.card) {
    out.glyph = {transform:'translate(12,12)'};
    out.label = {x:w/2,y:h/2,textAnchor:'middle',textVerticalAnchor:'middle'};
  } else out.label = {x:w/2,y:h/2,textAnchor:'middle',textVerticalAnchor:'middle'};
  return out;
}

function nodeAttrs(shape,linkState) {
  const d = def(shape.kind), st = styleOf(shape), geom = geomAttrs(shape), icon = d.tile || d.card ? d.glyph : d.ct ? d.icon : null;
  return {
    body:{...geom.body,fill:st.fill,stroke:st.stroke,strokeWidth:st.sw,strokeDasharray:st.dash || null,pointerEvents:st.fill === 'none' ? 'all' : null},
    glyph:icon && GLYPH[icon] ? {...geom.glyph,d:GLYPH[icon],fill:'none',stroke:st.stroke === 'none' ? '#454142' : st.stroke,
      strokeWidth:d.tile ? 1.6 : 1.8,strokeLinecap:'round',strokeLinejoin:'round',display:null} : {display:'none'},
    label:{...geom.label,text:shape.text ?? '',fontSize:st.fs,fill:st.fc,fontWeight:st.bold ? 700 : st.fw},
    badge:{...geom.badge,display:shape.link ? null : 'none',class:'arch-badge',cursor:'pointer'},
    badgeBg:{r:8,fill:linkState === false ? '#cf222e' : '#0e7c86',stroke:'#fff',strokeWidth:1.5},
    badgeIcon:{d:LINK_ICON,fill:'none',stroke:'#fff',strokeWidth:1.4,strokeLinecap:'round'}
  };
}

function edgeAttrs(style = {}) {
  return {line:{stroke:style.stroke || '#454142',strokeWidth:style.sw || 1.5,strokeDasharray:style.dash || null,
    targetMarker:{name:'block',width:8,height:6},sourceMarker:null}};
}
const edgeLabel = text => ({attrs:{label:{text,fontSize:12,fill:'#424a53'},
  body:{fill:'#fff',stroke:'#d0d7de',rx:4,ry:4,refWidth:'140%',refHeight:'130%',refX:'-20%',refY:'-15%'}}});
const router = route => route === 'straight' ? {name:'normal'} : {name:'orth'};

function shapeSvg(kind,size = 30) {
  const d = def(kind), k = Math.min(size/d.w,size/d.h)*.9, w = d.w*k, h = d.h*k, st = {...DEF_STYLE,...d.style};
  const glyphKey = d.tile || d.card ? d.glyph : d.ct ? d.icon : null;
  const glyph = glyphKey && GLYPH[glyphKey] ? `<path d="${GLYPH[glyphKey]}" transform="translate(${(w-24*Math.min(w,h)*.5/24)/2},${(h-24*Math.min(w,h)*.5/24)/2}) scale(${Math.min(w,h)*.5/24})" fill="none" stroke="${st.stroke === 'none' ? '#454142' : st.stroke}" stroke-width="1.8"/>` : '';
  const fill = st.fill === 'none' ? 'none' : st.fill, stroke = st.stroke === 'none' ? '#8C8279' : st.stroke;
  return `<svg viewBox="-2 -2 ${w+4} ${h+4}" width="${size}" height="${size}" aria-hidden="true" focusable="false"><path d="${d.path(w,h)}" fill="${fill}" stroke="${stroke}" stroke-width="1.2"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''}/>${glyph}</svg>`;
}

let registered = false, drawerSeq = 0;

export function createEditor(X6,{host,getDiagrams,getWikiPages = () => [],onChange,onOpenLink,onConfirmDelete,onDraftChange = () => {},scope = 'local',readOnly = false,serverStale = () => false,deferReload = null,intent = null}) {
  const {Graph,Selection,Transform,Snapline,History,Keyboard,Clipboard} = X6;
  const doc_ = host.ownerDocument, win = doc_.defaultView, controller = new win.AbortController();
  const listen = (el,type,fn,options) => el.addEventListener(type,fn,{...options,signal:controller.signal});
  const MOBILE = win.matchMedia('(max-width:760px)').matches;
  let colorTab = 'fill';
  if (!registered) {
    registered = true;
    // The vendored bundle omits X6's built-in shapes, so 'arch' extends the plain Node model.
    try {
      Graph.registerNode('arch',{markup:[{tagName:'path',selector:'body'},{tagName:'path',selector:'glyph'},
        {tagName:'text',selector:'label'},{tagName:'g',selector:'badge',children:[{tagName:'circle',selector:'badgeBg'},{tagName:'path',selector:'badgeIcon'}]}],
      ports},true);
    } catch { /* already registered */ }
  }
  const root = doc_.createElement('div'), drawerId = `arch-${++drawerSeq}`;
  root.className = `arch${readOnly ? ' arch-readonly' : ''}`;
  const ICONS = {
    undo:'<path d="M7 4L4 7l3 3"/><path d="M4 7h7.5a4 4 0 0 1 0 8H8"/>',
    redo:'<path d="M13 4l3 3-3 3"/><path d="M16 7H8.5a4 4 0 0 0 0 8H12"/>',
    zoomOut:'<circle cx="9" cy="9" r="5.5"/><path d="M13 13l4 4M6.5 9h5"/>',
    zoomIn:'<circle cx="9" cy="9" r="5.5"/><path d="M13 13l4 4M6.5 9h5M9 6.5v5"/>',
    fit:'<path d="M3 7.5V3h4.5M12.5 3H17v4.5M17 12.5V17h-4.5M7.5 17H3v-4.5"/>',
    export:'<path d="M10 3v9M6 8.5l4 4 4-4M4 14.5V17h12v-2.5"/>',
    more:'<circle cx="4.5" cy="10" r="1.2" fill="currentColor"/><circle cx="10" cy="10" r="1.2" fill="currentColor"/><circle cx="15.5" cy="10" r="1.2" fill="currentColor"/>',
    new:'<path d="M10 4v12M4 10h12"/>'
  };
  const icon = name => `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
  const btn = (a,key,cls = '',extra = '') => ICONS[a]
    ? `<button type="button" class="arch-btn arch-icon ${cls}" data-a="${a}" ${local('title',key)} ${local('aria-label',key)}${extra}>${icon(a)}</button>`
    : `<button type="button" class="arch-btn ${cls}" data-a="${a}" ${local('title',key)} ${local('aria-label',key)}${extra}>${label(key)}</button>`;
  const menuSummary = key => `<summary class="arch-btn arch-icon" ${local('title',key)} ${local('aria-label',key)}>${icon(key)}</summary>`;
  const drawerBtn = (a,key,panel) => `<button type="button" class="arch-btn arch-icon arch-mobile-only" data-a="${a}" ${local('title',key)} ${local('aria-label',key)} aria-expanded="false" aria-controls="${drawerId}-${panel}">${panelIcon(panel)}</button>`;
  const panelIcon = side => `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect class="arch-panel-fill" x="${side === 'palette' ? 3.8 : 12}" y="4.8" width="4.2" height="10.4" rx="1" fill="currentColor" stroke="none"/><rect x="3" y="4" width="14" height="12" rx="2"/><path d="M${side === 'palette' ? 8 : 12} 4v12"/></svg>`;
  const panelToggle = panel => `<button type="button" class="arch-btn arch-icon arch-panel-toggle" data-a="${panel === 'palette' ? 'togglePalette' : 'toggleProps'}" data-panel="${panel}" aria-expanded="true" aria-controls="${drawerId}-${panel}">${panelIcon(panel)}</button>`;
  root.innerHTML = `
    <div class="arch-bar" role="toolbar" ${local('aria-label','toolbar')}>
      ${readOnly ? '' : panelToggle('palette')}
      ${readOnly ? '' : drawerBtn('palette','palette','palette')}
      <label class="arch-title-wrap"><span class="arch-sr">${label('diagram')}</span><input class="arch-title" maxlength="100" ${local('aria-label','diagram')} ${readOnly ? 'readonly' : ''}></label>
      <div class="arch-group">
        ${readOnly ? '' : btn('undo','undo') + btn('redo','redo')}
        ${btn('zoomOut','zoomOut')}<span class="arch-zoom" aria-live="polite">100%</span>${btn('zoomIn','zoomIn')}${btn('fit','fit')}
      </div>
      <details class="arch-menu">${menuSummary('export')}<div class="arch-menu-list">
        ${btn('exportJson','exportJson')}${btn('exportSvg','exportSvg')}${btn('exportPng','exportPng')}
      </div></details>
      ${readOnly ? '' : `<details class="arch-menu">${menuSummary('more')}<div class="arch-menu-list">
        ${btn('import','import')}${btn('duplicateDiagram','duplicateDiagram')}${btn('deleteDiagram','deleteDiagram','danger')}
      </div></details>
      ${saveChip('arch-status')}
      ${btn('save','save','primary')}
      ${drawerBtn('props','props','props')}`}
      ${panelToggle('props')}
      <input type="file" class="arch-file" accept="application/json,.json" hidden>
    </div>
    <div class="arch-notices"></div>
    <div class="arch-main">
      ${readOnly ? '' : `<aside class="arch-palette" id="${drawerId}-palette" ${local('aria-label','palette')}>
        <input type="search" class="arch-search" ${local('placeholder','search')} ${local('aria-label','search')}>
        <div class="arch-groups"></div>
      </aside>`}
      <div class="arch-stage">
        <div class="arch-canvas" tabindex="0" role="application" ${local('aria-label','canvas')}></div>
        <ul class="arch-sr arch-aria" ${local('aria-label','shapeList')}></ul>
        <div class="arch-empty" hidden></div>
        ${readOnly ? '' : `<p class="arch-mobile-hint">${label('mobileHint')}</p>`}
      </div>
      <aside class="arch-props" id="${drawerId}-props" ${local('aria-label','properties')}></aside>
    </div>
    <nav class="arch-pages" ${local('aria-label','pages')}><div class="arch-page-scroll"><div class="arch-page-list" role="tablist"></div></div>${readOnly ? '' : btn('new','new','arch-page-new')}</nav>`;
  host.replaceChildren(root);
  const $ = selector => root.querySelector(selector);
  const canvasHost = $('.arch-canvas'), stage = $('.arch-stage'), notices = $('.arch-notices'), props = $('.arch-props');
  const titleInput = $('.arch-title'), status = $('.arch-status'), unfitTip = fitSaveTip(status), pageList = $('.arch-page-list'), emptyBox = $('.arch-empty');
  paintPanels();
  const pageScroll = $('.arch-page-scroll');
  pageList.addEventListener('wheel',(e) => {
    if (pageList.scrollWidth <= pageList.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    pageList.scrollLeft += e.deltaY; e.preventDefault();
  },{passive:false});
  pageList.addEventListener('scroll',() => updateFades(),{passive:true});
  // Edge fades only appear on a side that actually hides tabs.
  function updateFades() {
    const max = pageList.scrollWidth - pageList.clientWidth;
    pageScroll.classList.toggle('arch-fade-l',max > 1 && pageList.scrollLeft > 1);
    pageScroll.classList.toggle('arch-fade-r',max > 1 && pageList.scrollLeft < max - 1);
  }
  const pageResize = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => updateFades()) : null;
  pageResize?.observe(pageList);
  let pageEdit = null;

  let graph = null, doc = null, baseRev = 0, draftBase = 0, currentId = null, dirty = false, saving = false, conflict = null, failed = false, applying = 0;
  let lastJson = '', savedJson = '', syncTimer = 0, draftTimer = 0, saveTimer = 0, zoomTimer = 0, loadToken = 0, destroyed = false, pendingCopy = null;
  let reportNotice = null, errorNotice = null, editor = null;

  const wiki = () => { try { return getWikiPages?.() ?? []; } catch { return []; } };
  const linkState = link => link ? resolveArchitectureLink(link,{wikiPages:wiki()}).ok : null;
  const diagrams = () => { const list = getDiagrams?.(); return Array.isArray(list) ? list : []; };
  const titleOfDiagram = item => item?.title || msg('untitled');

  // ---------- notices ----------
  function notice(kind,html,actions = []) {
    const el = doc_.createElement('div');
    el.className = `arch-notice arch-notice-${kind}`;
    el.setAttribute('role',kind === 'error' || kind === 'conflict' ? 'alert' : 'status');
    el.innerHTML = `<span class="arch-notice-text">${html}</span>`;
    for (const [key,fn] of actions) {
      const b = doc_.createElement('button');
      b.type = 'button'; b.className = 'arch-btn'; b.innerHTML = label(key); b.onclick = fn;
      el.append(b);
    }
    const close = doc_.createElement('button');
    close.type = 'button'; close.className = 'arch-btn arch-notice-close'; close.textContent = '×';
    close.setAttribute('aria-label',msg('close'));
    close.onclick = () => el.remove();
    if (kind !== 'conflict' && kind !== 'masked') el.append(close);
    notices.append(el);
    return el;
  }
  function showError(error) {
    errorNotice?.remove();
    errorNotice = notice('error',esc(error?.message || String(error)));
  }
  const clearError = () => { errorNotice?.remove(); errorNotice = null; };

  // ---------- model <-> graph ----------
  function toNode(shape) {
    const d = def(shape.kind);
    return {id:shape.id,shape:'arch',x:shape.x,y:shape.y,width:shape.w,height:shape.h,zIndex:d.ct ? 1+RANK(shape.kind) : 20,
      ...(shape.parent && {parent:shape.parent}),attrs:nodeAttrs(shape,linkState(shape.link)),
      data:compact({kind:shape.kind,style:shape.style,link:shape.link})};
  }
  function toEdge(edge) {
    const end = term => term.id ? {cell:term.id} : {x:term.x,y:term.y};
    return {id:edge.id,shape:'edge',source:end(edge.src),target:end(edge.tgt),zIndex:15,router:router(edge.route),
      connector:{name:'rounded',args:{radius:6}},vertices:edge.points ?? [],attrs:edgeAttrs(edge.style),
      labels:edge.label ? [edgeLabel(edge.label)] : [],data:compact({style:edge.style})};
  }
  function toCells(model) {
    const children = new Map();
    for (const shape of model.shapes) if (shape.parent) children.set(shape.parent,[...children.get(shape.parent) ?? [],shape.id]);
    return [...model.shapes.map(shape => ({...toNode(shape),...(children.has(shape.id) && {children:children.get(shape.id)})})),
      ...model.edges.map(toEdge)];
  }
  function nodeShape(node) {
    const {x,y} = node.getPosition(), {width,height} = node.getSize(), data = node.getData() || {};
    const text = node.attr('label/text');
    return compact({id:node.id,kind:data.kind || 'rect',x:Math.round(x),y:Math.round(y),w:Math.max(1,Math.round(width)),h:Math.max(1,Math.round(height)),
      text:typeof text === 'string' && text ? text : undefined,parent:node.getParent()?.id,
      style:data.style && Object.keys(data.style).length ? data.style : undefined,link:data.link});
  }
  function edgeModel(edge) {
    const term = end => end?.cell ? {id:end.cell} : {x:Math.round(end?.x ?? 0),y:Math.round(end?.y ?? 0)};
    const text = edge.getLabels()[0]?.attrs?.label?.text, style = edge.getData()?.style;
    return compact({id:edge.id,src:term(edge.getSource()),tgt:term(edge.getTarget()),route:edge.getRouter()?.name === 'normal' ? 'straight' : 'orthogonal',
      points:edge.getVertices().map(p => ({x:Math.round(p.x),y:Math.round(p.y)})),label:typeof text === 'string' && text ? text : undefined,
      style:style && Object.keys(style).length ? style : undefined});
  }
  function graphDoc() {
    const nodes = graph.getNodes(), ids = new Set(nodes.map(node => node.id));
    const edges = graph.getEdges().map(edgeModel).filter(edge => (!edge.src.id || ids.has(edge.src.id)) && (!edge.tgt.id || ids.has(edge.tgt.id)) &&
      !(edge.src.id && edge.src.id === edge.tgt.id));
    return {...doc,shapes:nodes.map(nodeShape),edges};
  }
  const modelJson = model => JSON.stringify({title:model.title,shapes:model.shapes,edges:model.edges,meta:model.meta});

  // ---------- graph lifecycle ----------
  function mountGraph(model) {
    graph?.dispose();
    canvasHost.replaceChildren();
    const big = architectureCellCount(model) > VIRTUAL_AT;
    graph = new Graph({
      container:canvasHost,autoResize:true,async:false,virtual:big,
      background:{color:model.meta?.bg || '#ffffff'},
      grid:{visible:model.meta?.grid !== false && !readOnly,size:model.meta?.gridSize || SNAP,type:'dot',args:{color:'#d8dee4'}},
      panning:readOnly || MOBILE ? {enabled:true,eventTypes:['leftMouseDown','mouseWheel']} : {enabled:true,eventTypes:['rightMouseDown','mouseWheel']},
      mousewheel:{enabled:true,modifiers:['ctrl','meta'],factor:1.1,minScale:.05,maxScale:4},
      scaling:{min:.05,max:4},
      interacting:readOnly ? false : {nodeMovable:true,edgeMovable:true,edgeLabelMovable:false,vertexMovable:true,vertexAddable:true,vertexDeletable:true},
      connecting:{router:{name:'orth'},connector:{name:'rounded',args:{radius:6}},anchor:'center',connectionPoint:'boundary',
        allowBlank:false,allowLoop:false,allowEdge:false,allowMulti:true,highlight:true,snap:{radius:24},
        createEdge:() => graph.createEdge({shape:'edge',zIndex:15,attrs:edgeAttrs(),router:{name:'orth'},connector:{name:'rounded',args:{radius:6}}}),
        validateConnection:({sourceCell,targetCell}) => !!targetCell && targetCell.isNode() && sourceCell !== targetCell},
      embedding:{enabled:!readOnly,findParent:'bbox',validate:({child,parent}) => !!SHAPES[parent.getData()?.kind]?.ct &&
        RANK(child.getData()?.kind) > RANK(parent.getData()?.kind)},
      highlighting:{embedding:{name:'stroke',args:{attrs:{stroke:ACC,strokeWidth:2}}},magnetAdsorbed:{name:'stroke',args:{attrs:{stroke:ACC,strokeWidth:2}}}}
    });
    if (!readOnly) {
      graph.use(new Selection({enabled:true,multiple:true,rubberband:!MOBILE,movable:true,showNodeSelectionBox:true,pointerEvents:'none'}));
      graph.use(new Transform({resizing:{enabled:true,minWidth:16,minHeight:8},rotating:false}));
      graph.use(new Snapline({enabled:true,sharp:true}));
      graph.use(new History({enabled:true,beforeAddCommand:(event,args) => !(args?.options?.noHist || args?.options?.geom)}));
      graph.use(new Keyboard({enabled:true,global:false}));
      graph.use(new Clipboard({enabled:true}));
      bindEditing();
    }
    applying++;
    try { graph.fromJSON({cells:toCells(model)}); } finally { applying--; }
    graph.zoomToFit({padding:40,maxScale:1});
    graph.on('scale',() => { win.clearTimeout(zoomTimer); zoomTimer = win.setTimeout(updateZoom,60); });
    graph.on('node:click',({e,node}) => { if (e.target?.closest?.('.arch-badge')) openLink(node.getData()?.link); });
    graph.on('node:dblclick',({node}) => { if (readOnly && node.getData()?.link) openLink(node.getData().link); });
    for (const name of ['cell:added','cell:removed','cell:changed']) graph.on(name,() => { if (!applying) scheduleSync(); });
    updateZoom(); renderAria(model); updateHistory();
  }
  function updateZoom() { const zoom = $('.arch-zoom'); if (zoom && graph) zoom.textContent = `${Math.round(graph.zoom()*100)}%`; }

  function selected() { return readOnly || !graph ? [] : graph.getSelectedCells(); }
  function bindEditing() {
    const keys = (combo,fn) => graph.bindKey(combo,event => { if (editor) return; event?.preventDefault?.(); fn(); return false; });
    keys(['ctrl+z','meta+z'],() => graph.undo());
    keys(['ctrl+y','meta+y','ctrl+shift+z','meta+shift+z'],() => graph.redo());
    keys(['delete','backspace'],() => { const cells = selected(); if (cells.length) graph.removeCells(cells); });
    keys(['ctrl+c','meta+c'],() => { const cells = selected(); if (cells.length) graph.copy(cells,{deep:true}); });
    keys(['ctrl+v','meta+v'],() => paste());
    keys(['ctrl+d','meta+d'],() => { const cells = selected(); if (cells.length) { graph.copy(cells,{deep:true}); paste(); } });
    keys(['ctrl+a','meta+a'],() => graph.select(graph.getCells()));
    keys(['ctrl+g','meta+g'],() => groupSelection());
    keys('f2',() => { const [cell] = selected(); if (cell) editText(cell); });
    keys('escape',() => graph.cleanSelection());
    for (const [key,dx,dy] of [['left',-1,0],['right',1,0],['up',0,-1],['down',0,1]]) {
      keys(key,() => nudge(dx*SNAP,dy*SNAP));
      keys(`shift+${key}`,() => nudge(dx,dy));
    }
    graph.on('selection:changed',({added,removed}) => {
      applying++;
      try {
        for (const cell of removed) if (cell.isNode?.() && cell.hasPorts?.()) cell.removePorts({noHist:true});
        for (const cell of added) if (cell.isNode?.() && !cell.hasPorts?.() && !SHAPES[cell.getData()?.kind]?.ct) cell.addPorts(PORT_ITEMS,{noHist:true});
      } finally { applying--; }
      renderProps();
    });
    graph.on('node:change:size',({node,options}) => {
      if (options?.geom) return;
      node.setAttrs(geomAttrs(nodeShape(node)),{geom:true});
    });
    graph.on('edge:connected',({edge}) => {
      const source = edge.getSourceCellId(), target = edge.getTargetCellId();
      if (source && target) { edge.setSource({cell:source},{noHist:true}); edge.setTarget({cell:target},{noHist:true}); }
    });
    graph.on('edge:mouseenter',({edge}) => edge.addTools([{name:'vertices'}],{noHist:true}));
    graph.on('edge:mouseleave',({edge}) => edge.removeTools({noHist:true}));
    graph.on('cell:dblclick',({cell}) => editText(cell));
    graph.on('blank:dblclick',({x,y}) => addShape('rounded',x,y));
    graph.on('history:change',updateHistory);
    graph.on('history:undo',() => { updateHistory(); renderProps(); }); graph.on('history:redo',() => { updateHistory(); renderProps(); });
  }
  function updateHistory() {
    if (readOnly) return;
    const undo = $('[data-a="undo"]'), redo = $('[data-a="redo"]');
    if (undo) undo.disabled = !graph?.canUndo?.();
    if (redo) redo.disabled = !graph?.canRedo?.();
  }
  function paste() {
    if (graph.isClipboardEmpty?.()) return;
    const cells = graph.paste({offset:24});
    graph.cleanSelection(); graph.select(cells);
  }
  function nudge(dx,dy) {
    const nodes = selected().filter(cell => cell.isNode());
    if (!nodes.length) return;
    graph.startBatch('nudge');
    for (const node of nodes) if (!nodes.includes(node.getParent())) node.translate(dx,dy);
    graph.stopBatch('nudge');
  }
  function groupSelection() {
    const nodes = selected().filter(cell => cell.isNode() && !cell.getParent());
    if (!nodes.length) return;
    const box = graph.getCellsBBox(nodes);
    graph.startBatch('group');
    const container = addShape('container',box.x-20,box.y-36,{w:box.width+40,h:box.height+56,skipParent:true});
    for (const node of nodes) container.addChild(node);
    graph.stopBatch('group');
    graph.cleanSelection(); graph.select(container);
  }
  function addShape(kind,x,y,{w,h,skipParent = false,center = false} = {}) {
    const base = def(kind), width = w ?? base.w, height = h ?? base.h;
    const shape = makeShape(kind,snap(center ? x-width/2 : x),snap(center ? y-height/2 : y),
      {w:Math.round(width),h:Math.round(height),...(shapeText(kind) && {text:shapeText(kind)})});
    if (graph.getNodes().length >= ARCH_LIMITS.shapes) { showError(new Error(t('architecture.error.limit'))); return null; }
    const node = graph.addNode(toNode(shape));
    if (!skipParent) {
      const cx = shape.x+shape.w/2, cy = shape.y+shape.h/2;
      const parent = graph.getNodes().filter(item => item !== node && SHAPES[item.getData()?.kind]?.ct && RANK(item.getData().kind) < RANK(kind) &&
        item.getBBox().containsPoint({x:cx,y:cy})).sort((a,b) => RANK(b.getData().kind)-RANK(a.getData().kind))[0];
      parent?.addChild(node);
    }
    if (!skipParent) { graph.cleanSelection(); graph.select(node); }
    return node;
  }

  // ---------- inline text editing ----------
  function editText(cell) {
    if (readOnly || editor) return;
    const isNode = cell.isNode();
    const current = isNode ? cell.attr('label/text') ?? '' : cell.getLabels()[0]?.attrs?.label?.text ?? '';
    const box = isNode ? cell.getBBox() : graph.findViewByCell(cell)?.getBBox?.({useCellGeometry:true}) ?? cell.getBBox();
    const rect = graph.localToClient(box), host = stage.getBoundingClientRect();
    const input = doc_.createElement('textarea');
    input.className = 'arch-text-editor';
    input.value = current; input.maxLength = isNode ? ARCH_LIMITS.text : ARCH_LIMITS.label;
    input.setAttribute('aria-label',msg(isNode ? 'text' : 'label'));
    Object.assign(input.style,{left:`${Math.max(0,rect.x-host.left)}px`,top:`${Math.max(0,rect.y-host.top)}px`,
      width:`${Math.max(120,rect.width)}px`,height:`${Math.max(36,Math.min(rect.height,160))}px`});
    stage.append(input);
    editor = input;
    input.focus(); input.select();
    let done = false;
    const finish = commit => {
      if (done) return;
      done = true; editor = null; input.remove();
      if (commit && input.value !== current) setCellText(cell,input.value);
      canvasHost.focus({preventScroll:true});
    };
    input.onkeydown = event => {
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
      else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); finish(true); }
      event.stopPropagation();
    };
    input.onblur = () => finish(true);
  }
  function setCellText(cell,value) {
    if (cell.isNode()) cell.attr('label/text',value);
    else cell.setLabels(value ? [edgeLabel(value)] : []);
  }

  // ---------- sync / save ----------
  function scheduleSync() { win.clearTimeout(syncTimer); syncTimer = win.setTimeout(sync,120); }
  function sync() {
    win.clearTimeout(syncTimer);
    if (!graph || !doc || readOnly) return;
    const next = graphDoc(), json = modelJson(next);
    if (json === lastJson) return;
    doc = next; lastJson = json;
    renderAria(doc);
    setDirty(json !== savedJson);
    renderProps();
  }
  function readPanels() {
    try { const saved = JSON.parse(win.localStorage.getItem(PANELS_KEY) || '{}'); return {palette:saved.palette !== false,props:saved.props !== false}; }
    catch { return {palette:true,props:true}; }
  }
  function paintPanels(panels = readPanels()) {
    for (const panel of ['palette','props']) {
      root.classList.toggle(`arch-hide-${panel}`,!panels[panel]);
      const key = `${panels[panel] ? 'hide' : 'show'}${panel === 'palette' ? 'Palette' : 'Props'}`;
      for (const button of root.querySelectorAll(`[data-panel="${panel}"]`)) {
        button.setAttribute('aria-expanded',String(panels[panel]));
        button.dataset.i18nTitle = button.dataset.i18nAriaLabel = `architecture.${key}`;
        button.setAttribute('title',msg(key));
        button.setAttribute('aria-label',msg(key));
      }
    }
  }
  function togglePanel(panel) {
    const panels = readPanels();
    panels[panel] = !panels[panel];
    try { win.localStorage.setItem(PANELS_KEY,JSON.stringify(panels)); } catch { /* storage unavailable */ }
    paintPanels(panels);
    win.requestAnimationFrame?.(() => { const box = canvasHost.getBoundingClientRect(); if (box.width && box.height) graph?.resize?.(box.width,box.height); });
  }
  function showDrawer(name) {
    for (const drawer of ['palette','props']) {
      root.classList.toggle(`arch-show-${drawer}`,drawer === name);
      root.querySelector(`[data-a="${drawer}"]`)?.setAttribute('aria-expanded',String(drawer === name));
    }
  }
  function paintStatus() {
    if (!status) return;
    // A non-conflict save failure keeps the red chip, matching the header, until the next save starts.
    const [state,key] = conflict ? ['error','architecture.conflictShort'] : saving ? ['saving','architecture.saving']
      : failed ? ['error',SAVE_FAILED] : dirty ? ['draft','architecture.dirty'] : ['saved','architecture.saved'];
    paintSaveChip(status,state,key);
  }
  function setDirty(value) {
    dirty = value;
    paintStatus();
    if (dirty) {
      win.clearTimeout(draftTimer);
      const snapshot = doc, rev = draftBase;
      draftTimer = win.setTimeout(() => saveDraft(scope,snapshot,rev),300);
      if (!conflict) { win.clearTimeout(saveTimer); saveTimer = win.setTimeout(() => { if (!destroyed) save(); },1500); }
    }
    onDraftChange();
  }
  function save() {
    if (readOnly) return true;
    sync();
    win.clearTimeout(saveTimer);
    if (!doc || !dirty) return true;
    if (conflict) return false;
    if (saving) return false;
    const stored = diagrams().find(item => item.id === doc.id);
    const storedRev = stored ? isArchitectureV2(stored) ? stored.rev : 0 : null;
    if (storedRev !== baseRev && !(stored == null && baseRev === 0 && !savedJson)) { enterConflict(); return false; }
    let next;
    try { next = validateArchitectureDoc({...doc,rev:baseRev+1}); }
    catch (error) { revertCopy(); showError(error); return false; }
    const list = stored ? diagrams().map(item => item.id === next.id ? next : item) : [...diagrams(),next];
    const json = lastJson;
    saving = true; failed = false; setDirty(true);
    const fail = error => {
      saving = false;
      if (revertCopy()) { if (error?.message !== t('account.conflict')) showError(error); return false; }
      if (error?.message === t('account.conflict')) enterConflict();
      else { failed = true; showError(error); }
      setDirty(true);
      return false;
    };
    try {
      return afterSave(onChange(list),saved => {
        saving = false;
        if (saved !== true) { if (!revertCopy()) setDirty(true); return false; }
        pendingCopy = null;
        baseRev = draftBase = next.rev; doc = {...doc,rev:next.rev}; savedJson = json; clearError();
        // Cancel the pre-save draft snapshot too, or it lands after clearDraft as a ghost draft on the old base.
        if (lastJson === json) { win.clearTimeout(draftTimer); clearDraft(scope,next.id); }
        renderPages();
        setDirty(lastJson !== json);
        return true;
      },fail);
    } catch (error) { return fail(error); }
  }
  function enterConflict() {
    win.clearTimeout(saveTimer);
    if (conflict) return;
    conflict = notice('conflict',label('conflict'),[['reload',reloadFromStore],['saveCopy',saveCopy]]);
    if (doc) saveDraft(scope,doc,draftBase);
    setDirty(dirty);
  }
  function leaveConflict() { conflict?.remove(); conflict = null; }
  // Hosted after an unrefreshed 409: the in-memory workspace is stale, so keep the draft untouched and
  // let the host persist the chosen action and reload the page; open() runs it against fresh server state.
  async function deferToReload(action) {
    sync(); win.clearTimeout(draftTimer); win.clearTimeout(saveTimer);
    if (doc) await saveDraft(scope,doc,draftBase);
    deferReload({id:currentId,baseRev:draftBase,action});
  }
  async function reloadFromStore() {
    if (deferReload && serverStale()) return deferToReload('reload');
    const id = currentId;
    win.clearTimeout(draftTimer); win.clearTimeout(saveTimer); leaveConflict(); await clearDraft(scope,id); dirty = false;
    open(id,{skipDraft:true});
  }
  function saveCopy() {
    if (deferReload && serverStale()) return deferToReload('copy');
    sync();
    const oldId = doc.id;
    const original = {doc,baseRev,draftBase,savedJson,lastJson};
    const copy = {...structuredClone(doc),id:uid('d'),rev:0,title:architectureTitle(`${doc.title} ${msg('copySuffix')}`.slice(0,100))};
    delete copy.v1;
    leaveConflict();
    pendingCopy = {copyId:copy.id,original};
    currentId = copy.id; doc = copy; baseRev = draftBase = 0; savedJson = ''; lastJson = modelJson(copy);
    titleInput.value = copy.title;
    setDirty(true);
    // Keep the rejected draft under the original id until the copy is stored, so a failed copy stays recoverable.
    return afterSave(save(),saved => { if (saved === true) clearDraft(scope,oldId); else revertCopy(); return saved; });
  }

  // A failed copy save returns to the original diagram and its conflict draft; no draft is left under the unsaved copy id.
  function revertCopy() {
    if (!pendingCopy) return false;
    const {copyId,original} = pendingCopy;
    pendingCopy = null;
    win.clearTimeout(draftTimer); clearDraft(scope,copyId);
    ({doc,baseRev,draftBase,savedJson,lastJson} = original);
    currentId = doc.id; titleInput.value = doc.title;
    renderPages();
    dirty = true; enterConflict();
    return true;
  }

  // ---------- open / pages ----------
  async function open(id,{skipDraft = false} = {}) {
    const token = ++loadToken;
    failed = false; leaveConflict(); reportNotice?.remove(); reportNotice = null; clearError();
    const list = diagrams();
    const stored = list.find(item => item.id === id) ?? list[0];
    currentId = stored?.id ?? null;
    renderPages();
    if (!stored) { doc = null; graph?.dispose(); graph = null; canvasHost.replaceChildren(); showEmpty(true); renderProps(); titleInput.value = ''; return; }
    showEmpty(false);
    let model, report = null;
    if (isArchitectureV2(stored)) { model = structuredClone(stored); baseRev = stored.rev ?? 0; }
    else {
      try { ({doc:model,report} = migrateArchitectureV1(stored,{wikiPages:wiki()})); }
      catch (error) { showError(error); return; }
      baseRev = 0;
      if (readOnly) { delete model.v1; report = null; }
    }
    let draft = null;
    if (!readOnly && !skipDraft) draft = await loadDraft(scope,model.id);
    if (token !== loadToken || destroyed) return;
    // A v1 diagram is migrated in memory only; it is persisted (with its v1 backup) on the first real edit, so opening never writes.
    savedJson = modelJson(model);
    let restored = false, stale = false;
    if (draft?.doc && modelJson(draft.doc) !== savedJson) {
      try { model = {...validateArchitectureDoc({...draft.doc,rev:model.rev ?? 0}),...(model.v1 && {v1:model.v1})}; restored = true; stale = draft.baseRev !== baseRev; }
      catch { clearDraft(scope,model.id); }
    }
    // draftBase is the server rev the draft content derives from; it only moves on save, reload or copy,
    // so an unresolved conflict draft keeps its original base (and its conflict prompt) across refreshes.
    draftBase = restored ? draft.baseRev : baseRev;
    doc = model; lastJson = modelJson(model);
    titleInput.value = model.title;
    renderPages();
    mountGraph(model);
    if (readOnly) { maskedBanner(stored); renderProps(); return; }
    if (report) showReport(report);
    // A conflict action chosen before a page reload runs once, and only on the exact draft it was chosen for.
    const pending = intent; intent = null;
    const resume = pending && restored && pending.id === model.id && pending.baseRev === draft.baseRev ? pending.action : null;
    if (stale || resume === 'copy') enterConflict();
    else if (restored && !resume) notice('info',label('draftRestored'));
    setDirty(lastJson !== savedJson);
    renderProps();
    if (resume === 'reload') reloadFromStore();
    else if (resume === 'copy') saveCopy();
  }
  function showReport(report) {
    const parts = [msg('migrated',{shapes:report.shapes,edges:report.edges,links:report.links})];
    if (report.brokenLinks?.length) parts.push(msg('migratedBroken',{n:report.brokenLinks.length}));
    if (report.droppedEdges?.length) parts.push(msg('migratedDropped',{n:report.droppedEdges.length}));
    reportNotice = notice('info',esc(parts.join(' ')));
  }
  let maskedCount = 0;
  function maskedBanner(stored) {
    for (const el of notices.querySelectorAll('.arch-notice-masked')) el.remove();
    const n = maskedCount = Number.isInteger(stored?.masked) ? stored.masked : 0;
    if (n > 0) notice('masked',label('masked',{n}));
  }
  function showEmpty(empty) {
    root.classList.toggle('arch-no-diagram',empty);
    emptyBox.hidden = !empty;
    emptyBox.innerHTML = empty ? `<strong>${label('noDiagrams')}</strong><span>${label(readOnly ? 'noDiagramsShared' : 'start')}</span>${readOnly ? '' :
      `<button type="button" class="arch-btn primary" data-a="new">${label('new')}</button>`}` : '';
  }
  function renderPages() {
    pageList.replaceChildren(...diagrams().map(item => {
      const b = doc_.createElement('button');
      b.type = 'button'; b.className = 'arch-page'; b.setAttribute('role','tab');
      b.setAttribute('aria-selected',String(item.id === currentId));
      b.dataset.page = item.id;
      b.textContent = b.title = doc && doc.id === item.id ? titleOfDiagram(doc) : titleOfDiagram(item);
      b.onclick = () => switchTo(item.id);
      if (!readOnly) {
        b.ondblclick = () => {
          if (doc?.id === item.id) { renamePage(); return; }
          Promise.resolve(switchTo(item.id)).then(() => { if (doc?.id === item.id) renamePage(); }).catch(showError);
        };
        b.onkeydown = event => { if (event.key === 'F2' && doc?.id === item.id) { event.preventDefault(); renamePage(); } };
      }
      return b;
    }));
    if (pageEdit) {
      const b = pageList.querySelector(`[data-page="${CSS.escape(pageEdit.id)}"]`);
      if (b && doc?.id === pageEdit.id) {
        const focused = doc_.activeElement === pageEdit.input || !pageEdit.input.isConnected;
        b.hidden = true; b.after(pageEdit.input);
        if (focused) pageEdit.input.focus();
      } else { pageEdit.input.remove(); pageEdit = null; }
    }
    const active = pageEdit?.input ?? pageList.querySelector('[aria-selected="true"]');
    if (active && pageList.scrollWidth > pageList.clientWidth) {
      const l = active.offsetLeft, r = l + active.offsetWidth;
      if (l < pageList.scrollLeft) pageList.scrollLeft = l - 8;
      else if (r > pageList.scrollLeft + pageList.clientWidth) pageList.scrollLeft = r - pageList.clientWidth + 8;
    }
    updateFades();
  }
  // Inline tab rename reuses the title box so validation, persistence and undo stay identical.
  function renamePage() {
    if (readOnly || !doc || pageEdit) return;
    const id = doc.id, tab = pageList.querySelector(`[data-page="${CSS.escape(id)}"]`);
    if (!tab) return;
    const input = doc_.createElement('input');
    input.className = 'arch-page-rename'; input.maxLength = 100; input.value = doc.title;
    input.setAttribute('aria-label',msg('diagram'));
    input.style.width = `${Math.max(tab.offsetWidth,72)}px`;
    pageEdit = {id,input};
    const finish = (commit,refocus) => {
      if (pageEdit?.input !== input) return;
      pageEdit = null;
      const value = input.value.trim();
      input.remove();
      if (commit && doc?.id === id) { titleInput.value = value || doc.title; rename(); }
      renderPages();
      if (refocus) pageList.querySelector(`[data-page="${CSS.escape(id)}"]`)?.focus();
    };
    input.addEventListener('keydown',event => {
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); finish(true,true); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false,true); }
    });
    input.addEventListener('blur',() => { if (input.isConnected) finish(true); });
    tab.hidden = true; tab.after(input);
    input.focus(); input.select();
    updateFades();
  }
  async function switchTo(id) {
    if (id === currentId) return;
    if (!await settle()) return;
    await open(id);
  }
  async function settle() {
    if (editor) editor.blur();
    const result = save();
    return result === true || (await result) === true || conflict !== null || !dirty;
  }
  function newDiagram() {
    if (readOnly) return;
    Promise.resolve(settle()).then(ok => {
      if (!ok) return;
      const count = diagrams().length + 1;
      const fresh = newArchitectureDoc(`${msg('untitled')} ${count}`);
      const list = [...diagrams(),fresh];
      if (list.length > 200) { showError(new Error(t('architecture.error.diagrams'))); return; }
      return afterSave(onChange(list),saved => { if (saved === true) open(fresh.id); },showError);
    }).catch(showError);
  }
  async function deleteDiagram() {
    if (!doc) return;
    if (!await onConfirmDelete?.(titleOfDiagram(doc))) return;
    const id = doc.id;
    win.clearTimeout(saveTimer); dirty = false; leaveConflict();
    try {
      await afterSave(onChange(diagrams().filter(item => item.id !== id)),saved => {
        if (saved !== true) return;
        clearDraft(scope,id); doc = null; open(diagrams()[0]?.id);
      },showError);
    } catch (error) { showError(error); }
  }
  async function duplicateDiagram() {
    if (!doc || !await settle()) return;
    sync();
    const copy = {...structuredClone(doc),id:uid('d'),rev:0,title:architectureTitle(`${doc.title} ${msg('copySuffix')}`.slice(0,100))};
    delete copy.v1;
    try { await afterSave(onChange([...diagrams(),validateArchitectureDoc(copy)]),saved => { if (saved === true) open(copy.id); },showError); }
    catch (error) { showError(error); }
  }
  function rename() {
    if (readOnly || !doc) return;
    let title;
    try { title = architectureTitle(titleInput.value); }
    catch (error) { titleInput.value = doc.title; showError(error); return; }
    if (title === doc.title) return;
    doc = {...doc,title}; lastJson = modelJson(doc);
    renderPages();
    setDirty(lastJson !== savedJson);
  }

  // ---------- import / export ----------
  function download(name,href,revoke) {
    const a = doc_.createElement('a');
    a.href = href; a.download = name; a.rel = 'noopener';
    doc_.body.append(a); a.click(); a.remove();
    if (revoke) win.setTimeout(() => URL.revokeObjectURL(href),1000);
  }
  const fileName = ext => `${(doc?.title || 'architecture').replace(/[\\/:*?"<>|]+/g,'_').slice(0,80)}.${ext}`;
  function exportJson() {
    if (!doc) return;
    if (!readOnly) sync();
    const {v1,masked,...out} = doc;
    download(fileName('json'),URL.createObjectURL(new Blob([JSON.stringify(out,null,2)],{type:'application/json'})),true);
  }
  function svgMarkup() {
    if (graph.options.virtual) graph.zoomToFit({padding:40,maxScale:1});
    graph.cleanSelection?.();
    const box = graph.getCellsBBox(graph.getCells()) ?? {x:0,y:0,width:0,height:0}, pad = 20;
    const source = graph.view.svg, svg = source.cloneNode(true);
    svg.querySelectorAll('.x6-widget-transform,.x6-widget-selection,.x6-cell-tools,.x6-port,.x6-graph-svg-decorator,.x6-graph-svg-overlay').forEach(el => el.remove());
    const viewport = svg.querySelector('.x6-graph-svg-viewport');
    viewport?.removeAttribute('transform');
    const x = box.x-pad, y = box.y-pad, w = Math.max(1,box.width+pad*2), h = Math.max(1,box.height+pad*2);
    svg.setAttribute('xmlns','http://www.w3.org/2000/svg');
    svg.setAttribute('viewBox',`${x} ${y} ${w} ${h}`);
    svg.setAttribute('width',String(Math.ceil(w))); svg.setAttribute('height',String(Math.ceil(h)));
    svg.removeAttribute('style');
    const bg = doc_.createElementNS('http://www.w3.org/2000/svg','rect');
    Object.entries({x,y,width:w,height:h,fill:doc?.meta?.bg || '#ffffff'}).forEach(([k,v]) => bg.setAttribute(k,String(v)));
    svg.insertBefore(bg,svg.firstChild);
    const style = doc_.createElementNS('http://www.w3.org/2000/svg','style');
    style.textContent = 'text{font-family:system-ui,-apple-system,"Segoe UI",sans-serif}';
    svg.insertBefore(style,svg.firstChild);
    return {text:new XMLSerializer().serializeToString(svg),w,h};
  }
  function exportSvg() {
    if (!graph) return;
    const {text} = svgMarkup();
    download(fileName('svg'),URL.createObjectURL(new Blob([text],{type:'image/svg+xml'})),true);
  }
  function exportPng() {
    if (!graph) return Promise.resolve(false);
    const {text,w,h} = svgMarkup();
    const scale = Math.max(.1,Math.min(2,8000/Math.max(w,h)));
    return new Promise(resolve => {
      const img = new win.Image();
      img.onload = () => {
        const canvas = doc_.createElement('canvas');
        canvas.width = Math.ceil(w*scale); canvas.height = Math.ceil(h*scale);
        const ctx = canvas.getContext('2d');
        ctx.scale(scale,scale); ctx.drawImage(img,0,0,w,h);
        try { download(fileName('png'),canvas.toDataURL('image/png')); resolve(true); }
        catch (error) { showError(error); resolve(false); }
      };
      img.onerror = () => { showError(new Error(msg('exportFailed'))); resolve(false); };
      // img-src allows data: but not blob:, so rasterize via a data URL.
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
    });
  }
  async function importFile(file) {
    if (!file) return;
    if (file.size > ARCH_LIMITS.bytes) { showError(new Error(t('architecture.error.limit'))); return; }
    let parsed;
    try { parsed = parseArchitectureImport(await file.text(),{wikiPages:wiki()}); }
    catch (error) { showError(error); return; }
    if (!await settle()) return;
    const taken = new Set(diagrams().map(item => item.id));
    const docs = parsed.docs.map(item => {
      const {v1,...rest} = item;
      return {...rest,rev:0,...(taken.has(item.id) && {id:uid('d')})};
    });
    if (diagrams().length + docs.length > 200) { showError(new Error(t('architecture.error.diagrams'))); return; }
    try {
      await afterSave(onChange([...diagrams(),...docs]),saved => {
        if (saved !== true) return;
        open(docs[0].id).then(() => { for (const report of parsed.reports) showReport(report); });
      },showError);
    } catch (error) { showError(error); }
  }

  // ---------- links ----------
  function openLink(link) {
    if (!link) return;
    const state = resolveArchitectureLink(link,{wikiPages:wiki()});
    if (!state.ok) { notice('error',label('brokenLink')); return; }
    onOpenLink?.(link.id);
  }

  // ---------- palette ----------
  function renderPalette() {
    const groups = $('.arch-groups');
    if (!groups) return;
    const query = $('.arch-search').value.trim().toLowerCase(), en = getLocale() === 'en';
    groups.replaceChildren(...GROUPS.map(([enName,zhName],index) => {
      const items = Object.values(SHAPES).filter(item => item.group === enName && !item.hide &&
        (!query || item.n.some(name => name.toLowerCase().includes(query)) || item.kind.includes(query)));
      const details = doc_.createElement('details');
      details.className = 'arch-palette-group';
      details.open = index < 2 || !!query;
      details.hidden = !items.length;
      details.innerHTML = `<summary>${esc(en ? enName : zhName)}</summary><div class="arch-palette-grid">${items.map(item =>
        `<button type="button" class="arch-shape" data-kind="${esc(item.kind)}" title="${esc(shapeName(item.kind))}" aria-label="${esc(shapeName(item.kind))}">${shapeSvg(item.kind)}</button>`).join('')}</div>`;
      return details;
    }));
  }
  let drag = null;
  function paletteDown(event) {
    const item = event.target.closest('.arch-shape');
    if (!item || !graph || event.button > 0) return;
    drag = {kind:item.dataset.kind,x:event.clientX,y:event.clientY,moved:false,ghost:null,pointer:event.pointerId};
  }
  function paletteMove(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    if (!drag.moved && Math.hypot(event.clientX-drag.x,event.clientY-drag.y) < 6) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.ghost = doc_.createElement('div');
      drag.ghost.className = 'arch-ghost';
      drag.ghost.innerHTML = shapeSvg(drag.kind,40);
      doc_.body.append(drag.ghost);
    }
    drag.ghost.style.transform = `translate(${event.clientX-20}px,${event.clientY-20}px)`;
  }
  function paletteUp(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const {kind,moved,ghost} = drag;
    drag = null; ghost?.remove();
    const rect = canvasHost.getBoundingClientRect();
    if (!moved) {
      if (!event.target.closest?.('.arch-shape')) return;
      const p = graph.clientToLocal(rect.left+rect.width/2,rect.top+rect.height/2);
      addShape(kind,p.x,p.y,{center:true});
      if (MOBILE) showDrawer(null);
      return;
    }
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
    const p = graph.clientToLocal(event.clientX,event.clientY);
    addShape(kind,p.x,p.y,{center:true});
  }

  // ---------- properties ----------
  function field(key,control) { return `<label class="arch-field"><span>${label(key)}</span>${control}</label>`; }
  // ---------- colour picker: Fill/Stroke/Text tabs share one Story-palette grid ----------
  const isCustom = value => value !== 'none' && !swatchOf(value);
  const dot = value => value === 'none' ? '<i class="arch-dot arch-dot-none" aria-hidden="true"></i>' : `<i class="arch-dot" style="background:${esc(value)}" aria-hidden="true"></i>`;
  function swatch(key,c,value) {
    return `<button type="button" class="arch-swatch" data-arch-color="${key}" data-color="${c.value}" ${attr('aria-label',c.name)} ${attr('title',c.name)} aria-pressed="${swatchOf(value) === c}" tabindex="-1" style="background:${c.value};color:${tick(c.value)}"><span aria-hidden="true">✓</span></button>`;
  }
  function colorActions(key,value) {
    const custom = isCustom(value), hex = custom ? String(value).toUpperCase() : '';
    return `<div class="arch-color-actions">${COLOR_KEYS[key].none ? `<button type="button" class="arch-chip" data-arch-color="${key}" data-color="none" aria-pressed="${value === 'none'}">${dot('none')}${label('colorNone')}</button>` : ''}
      <button type="button" class="arch-chip arch-chip-custom" data-arch-color-custom="${key}" data-custom="${custom}" aria-pressed="${custom}" ${custom ? local('aria-label','colorCustomValue',{value:hex}) : ''}>${custom ? dot(value) : '<i class="arch-dot arch-dot-rainbow" aria-hidden="true"></i>'}${label('colorCustom')}${custom ? `<span class="arch-color-hex">${esc(hex)}</span>` : ''}</button></div>`;
  }
  function colorGrid(key,value) {
    const current = swatchOf(value) ?? SWATCHES[0];
    return `<div class="arch-swatches" role="group" ${local('aria-label','colorPalette',{name:{key:`architecture.${COLOR_KEYS[key].label}`}})}>${SWATCHES.map(c => swatch(key,c,value).replace('tabindex="-1"',`tabindex="${c === current ? 0 : -1}"`)).join('')}</div>${colorActions(key,value)}`;
  }
  const nativeColor = (key,value) => `<input type="color" class="arch-color-native" data-p="${key}" tabindex="-1" aria-hidden="true" value="${/^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff'}">`;
  function colorControls(keys,values) {
    if (!keys.includes(colorTab)) colorTab = keys[0];
    const tabs = keys.length > 1 ? `<div class="arch-color-tabs" role="tablist" ${local('aria-label','colors')}>${keys.map(key => `<button type="button" role="tab" class="arch-color-tab" id="arch-color-tab-${key}" data-arch-color-tab="${key}" aria-controls="arch-color-panel" aria-selected="${colorTab === key}" tabindex="${colorTab === key ? 0 : -1}">${dot(values[key])}${label(COLOR_KEYS[key].label)}</button>`).join('')}</div>` : '';
    return `<div class="arch-field arch-color-field" data-color-key="${colorTab}"><span>${label(keys.length > 1 ? 'colors' : COLOR_KEYS[keys[0]].label)}</span>${tabs}
      <div class="arch-color-panel"${tabs ? ` id="arch-color-panel" role="tabpanel" aria-labelledby="arch-color-tab-${colorTab}"` : ''}>${colorGrid(colorTab,values[colorTab])}</div>${keys.map(key => nativeColor(key,values[key])).join('')}</div>`;
  }
  function refocus(selector) { props?.querySelector(selector)?.focus({preventScroll:true}); }
  function applyColor(key,value) {
    const cells = selected(), [cell] = cells;
    if (!cell || cells.length !== 1) return;
    if (key === 'edgeStroke') updateEdgeStyle(cell,{stroke:value}); else updateNodeStyle(cell,{[key]:value});
    renderProps();
    refocus(`[data-arch-color="${key}"][data-color="${value}"]`);
  }
  function colorClick(event) {
    const el = event.target;
    const pick = el.closest('[data-arch-color]');
    if (pick) { applyColor(pick.dataset.archColor,pick.dataset.color); return true; }
    const custom = el.closest('[data-arch-color-custom]')?.dataset.archColorCustom;
    if (custom) {
      const input = props.querySelector(`.arch-color-native[data-p="${custom}"]`);
      try { input.showPicker(); } catch { input.click(); }
      return true;
    }
    const tab = el.closest('[data-arch-color-tab]')?.dataset.archColorTab;
    if (tab) { colorTab = tab; renderProps(); refocus(`[data-arch-color-tab="${tab}"]`); return true; }
    return false;
  }
  function colorKey(event) {
    const step = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-13,ArrowDown:13}[event.key];
    const grid = event.target.closest?.('.arch-swatches'), tab = event.target.closest?.('.arch-color-tab');
    if (grid && (step || event.key === 'Home' || event.key === 'End')) {
      const list = [...grid.querySelectorAll('.arch-swatch')], i = list.indexOf(event.target.closest('.arch-swatch'));
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? list.length-1 : Math.max(0,Math.min(list.length-1,i+step));
      list.forEach((el,n) => el.tabIndex = n === next ? 0 : -1);
      list[next]?.focus(); event.preventDefault();
    } else if (tab && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      const tabs = [...props.querySelectorAll('.arch-color-tab')], i = tabs.indexOf(tab);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length-1 : (i+(event.key === 'ArrowLeft' ? -1 : 1)+tabs.length)%tabs.length;
      tabs[next]?.click(); event.preventDefault();
    }
  }
  function renderProps() {

    if (!props) return;
    if (readOnly) { props.innerHTML = readOnlyProps(); return; }
    const cells = selected();
    if (!doc) { props.innerHTML = ''; return; }
    if (!cells.length) {
      props.innerHTML = `<h3>${label('diagram')}</h3><p class="arch-muted">${label('counts',{shapes:doc.shapes.length,edges:doc.edges.length})}</p>
        <p class="arch-muted">${label('selectHint')}</p>${linkList()}`;
      return;
    }
    if (cells.length > 1) {
      props.innerHTML = `<h3>${label('multiple',{n:cells.length})}</h3><button type="button" class="arch-btn" data-p="group">${label('group')}</button>
        <button type="button" class="arch-btn danger" data-p="delete">${label('delete')}</button>`;
      return;
    }
    const [cell] = cells;
    if (cell.isNode()) {
      const shape = nodeShape(cell), st = styleOf(shape), pages = wiki();
      const state = shape.link ? resolveArchitectureLink(shape.link,{wikiPages:pages}) : null;
      const options = [`<option value="">${esc(msg('noLink'))}</option>`,...pages.map(page =>
        `<option value="${esc(page.id)}"${shape.link?.id === page.id ? ' selected' : ''}>${esc(page.title || msg('untitledPage'))}</option>`)];
      if (shape.link && !state.ok) options.push(`<option value="${esc(shape.link.id)}" selected>${esc(msg('brokenLinkOption'))}</option>`);
      props.innerHTML = `<h3>${esc(shapeName(shape.kind))}</h3>
        ${field('text',`<textarea data-p="text" rows="3" maxlength="${ARCH_LIMITS.text}">${esc(shape.text ?? '')}</textarea>`)}
        ${colorControls(['fill','stroke','fc'],{fill:st.fill,stroke:st.stroke,fc:st.fc})}
        <div class="arch-row">
          ${field('fontSize',`<input type="number" data-p="fs" min="8" max="72" value="${st.fs}">`)}
          <label class="arch-check"><input type="checkbox" data-p="bold"${st.bold ? ' checked' : ''}>${label('bold')}</label>
          <label class="arch-check"><input type="checkbox" data-p="dash"${st.dash ? ' checked' : ''}>${label('dashed')}</label>
        </div>
        ${field('link',`<select data-p="link">${options.join('')}</select>`)}
        ${shape.link ? `<p class="arch-link-state${state.ok ? '' : ' broken'}">${state.ok ? `<button type="button" class="arch-btn" data-p="openLink">${label('openLink')}</button>` : label('brokenLink')}</p>` : ''}
        <button type="button" class="arch-btn danger" data-p="delete">${label('delete')}</button>`;
    } else {
      const edge = edgeModel(cell), st = edge.style ?? {};
      props.innerHTML = `<h3>${label('edge')}</h3>
        ${field('label',`<input data-p="label" maxlength="${ARCH_LIMITS.label}" value="${esc(edge.label ?? '')}">`)}
        ${field('route',`<select data-p="route"><option value="orthogonal"${edge.route === 'orthogonal' ? ' selected' : ''}>${esc(msg('orthogonal'))}</option>
          <option value="straight"${edge.route === 'straight' ? ' selected' : ''}>${esc(msg('straight'))}</option></select>`)}
        ${colorControls(['edgeStroke'],{edgeStroke:st.stroke ?? '#454142'})}<label class="arch-check"><input type="checkbox" data-p="edgeDash"${st.dash ? ' checked' : ''}>${label('dashed')}</label>
        <button type="button" class="arch-btn danger" data-p="delete">${label('delete')}</button>`;
    }
  }
  function readOnlyProps() {
    if (!doc) return '';
    return `<h3>${label('readOnly')}</h3><p class="arch-muted">${label('counts',{shapes:doc.shapes.length,edges:doc.edges.length})}</p>${linkList()}`;
  }
  function linkList() {
    const linked = doc?.shapes.filter(shape => shape.link) ?? [];
    if (!linked.length) return '';
    const pages = wiki();
    return `<h4>${label('links')}</h4><ul class="arch-link-list">${linked.map(shape => {
      const state = resolveArchitectureLink(shape.link,{wikiPages:pages});
      return `<li><button type="button" class="arch-btn" data-open-link="${esc(shape.id)}"${state.ok ? '' : ' disabled'}>${esc(shape.text || shapeName(shape.kind))}${state.ok ? '' : ` · ${esc(msg('brokenLink'))}`}</button></li>`;
    }).join('')}</ul>`;
  }
  function updateNodeStyle(node,patch) {
    const data = node.getData() || {}, style = {...data.style};
    for (const [key,value] of Object.entries(patch)) {
      if (value === undefined || value === null || value === '' || value === false) delete style[key]; else style[key] = value;
    }
    graph.startBatch('style');
    node.setData({...data,style:Object.keys(style).length ? style : undefined},{overwrite:true});
    const shape = nodeShape(node);
    node.setAttrs(nodeAttrs(shape,linkState(shape.link)));
    graph.stopBatch('style');
  }
  function updateEdgeStyle(edge,patch) {
    const data = edge.getData() || {}, style = {...data.style};
    for (const [key,value] of Object.entries(patch)) { if (value === undefined || value === '' || value === false) delete style[key]; else style[key] = value; }
    graph.startBatch('style');
    edge.setData({...data,style:Object.keys(style).length ? style : undefined},{overwrite:true});
    edge.setAttrs(edgeAttrs(style));
    graph.stopBatch('style');
  }
  function propsInput(event) {
    const target = event.target, key = target.dataset?.p;
    const [cell] = selected();
    if (!key || !cell || selected().length !== 1) return;
    if (key === 'text' || key === 'label') { if (event.type === 'change') setCellText(cell,target.value); return; }
    if (event.type !== 'change') return;
    if (cell.isNode()) {
      if (key === 'link') {
        const data = cell.getData() || {};
        graph.startBatch('link');
        cell.setData({...data,link:target.value ? {type:'wiki',id:target.value} : undefined},{overwrite:true});
        const shape = nodeShape(cell);
        cell.setAttrs(nodeAttrs(shape,linkState(shape.link)));
        graph.stopBatch('link');
        renderProps();
        return;
      }
      if (key === 'fs') { const n = Math.max(8,Math.min(72,Math.round(Number(target.value) || 13))); updateNodeStyle(cell,{fs:n}); return; }
      if (key === 'bold') { updateNodeStyle(cell,{bold:target.checked ? 1 : undefined}); return; }
      if (key === 'dash') { updateNodeStyle(cell,{dash:target.checked ? '5 4' : undefined}); return; }
      if (['fill','stroke','fc'].includes(key)) { updateNodeStyle(cell,{[key]:target.value}); renderProps(); }
    } else {
      if (key === 'route') { cell.setRouter(router(target.value)); return; }
      if (key === 'edgeStroke') { updateEdgeStyle(cell,{stroke:target.value}); renderProps(); }
      if (key === 'edgeDash') updateEdgeStyle(cell,{dash:target.checked ? '5 4' : undefined});
    }
  }
  function propsClick(event) {
    const openId = event.target.closest('[data-open-link]')?.dataset.openLink;
    if (openId) { openLink(doc?.shapes.find(shape => shape.id === openId)?.link); return; }
    if (!readOnly && colorClick(event)) return;
    const key = event.target.closest('button[data-p]')?.dataset.p;
    if (!key) return;
    if (key === 'delete') { const cells = selected(); if (cells.length) graph.removeCells(cells); }
    else if (key === 'group') groupSelection();
    else if (key === 'openLink') openLink(selected()[0]?.getData()?.link);
  }

  // ---------- accessibility overlay ----------
  function renderAria(model) {
    const list = $('.arch-aria');
    if (!list || !model) return;
    const max = 300;
    list.innerHTML = model.shapes.slice(0,max).map(shape => `<li>${esc(shapeName(shape.kind))}${shape.text ? `: ${esc(shape.text)}` : ''}${shape.link ? ` (${esc(msg('link'))})` : ''}</li>`).join('') +
      (model.shapes.length > max ? `<li>${esc(msg('moreShapes',{n:model.shapes.length-max}))}</li>` : '');
    const svg = graph?.view?.svg;
    if (svg) { svg.setAttribute('role','img'); svg.setAttribute('aria-label',`${model.title} · ${msg('counts',{shapes:model.shapes.length,edges:model.edges.length})}`); }
  }

  // ---------- touch pinch ----------
  let pinch = null;
  function touchStart(event) {
    if (!graph || event.touches.length !== 2) return;
    event.preventDefault();
    const [a,b] = event.touches;
    pinch = {d:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),zoom:graph.zoom()};
  }
  function touchMove(event) {
    if (!pinch || !graph || event.touches.length !== 2) return;
    event.preventDefault();
    const [a,b] = event.touches, d = Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
    const mid = {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2}, local = graph.clientToLocal(mid.x,mid.y);
    const z = Math.max(.05,Math.min(4,pinch.zoom*d/pinch.d));
    graph.zoomTo(z);
    const after = graph.localToClient(local.x,local.y), {tx,ty} = graph.translate();
    graph.translate(tx+mid.x-after.x,ty+mid.y-after.y);
  }
  const touchEnd = event => { if (event.touches.length < 2) pinch = null; };

  // ---------- events ----------
  listen(root,'click',event => {
    const a = event.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    event.target.closest('details')?.removeAttribute('open');
    if (a === 'zoomIn') graph?.zoom(.2);
    else if (a === 'zoomOut') graph?.zoom(-.2);
    else if (a === 'fit') graph?.zoomToFit({padding:40,maxScale:1});
    else if (a === 'undo') graph?.undo();
    else if (a === 'redo') graph?.redo();
    else if (a === 'save') save();
    else if (a === 'new') newDiagram();
    else if (a === 'deleteDiagram') deleteDiagram();
    else if (a === 'duplicateDiagram') duplicateDiagram();
    else if (a === 'import') $('.arch-file').click();
    else if (a === 'exportJson') exportJson();
    else if (a === 'exportSvg') exportSvg();
    else if (a === 'exportPng') exportPng();
    else if (a === 'togglePalette' || a === 'toggleProps') togglePanel(a === 'togglePalette' ? 'palette' : 'props');
    else if (a === 'palette' || a === 'props') showDrawer(root.classList.contains(`arch-show-${a}`) ? null : a);
  });
  for (const menu of root.querySelectorAll('.arch-menu')) listen(menu,'toggle',() => {
    if (menu.open) for (const other of root.querySelectorAll('.arch-menu[open]')) if (other !== menu) other.open = false;
  });
  listen(doc_,'pointerdown',event => {
    for (const menu of root.querySelectorAll('.arch-menu[open]')) if (!menu.contains(event.target)) menu.open = false;
  });
  listen($('.arch-file'),'change',event => { const [file] = event.target.files; event.target.value = ''; importFile(file); });
  if (!readOnly) {
    listen(titleInput,'change',rename);
    listen(titleInput,'keydown',event => { if (event.key === 'Enter') { event.preventDefault(); titleInput.blur(); } });
    listen($('.arch-search'),'input',renderPalette);
    listen($('.arch-groups'),'pointerdown',paletteDown);
    listen(win,'pointermove',paletteMove);
    listen(win,'pointerup',paletteUp);
    listen($('.arch-groups'),'click',event => {
      const item = event.target.closest('.arch-shape');
      if (!item || event.detail !== 0 || !graph) return;
      const rect = canvasHost.getBoundingClientRect(), p = graph.clientToLocal(rect.left+rect.width/2,rect.top+rect.height/2);
      addShape(item.dataset.kind,p.x,p.y,{center:true});
    });
    listen(win,'pointercancel',() => { drag?.ghost?.remove(); drag = null; });
    listen(props,'change',propsInput);
    listen(props,'keydown',colorKey);
  }
  listen(props,'click',propsClick);
  listen(canvasHost,'touchstart',touchStart,{passive:false,capture:true});
  listen(canvasHost,'touchmove',touchMove,{passive:false,capture:true});
  listen(canvasHost,'touchend',touchEnd);
  listen(win,'beforeunload',() => { if (dirty && doc) saveDraft(scope,doc,draftBase); });
  listen(win,'resize',updateFades);
  const unsubscribe = subscribe(() => { paintStatus(); renderPalette(); renderProps(); renderPages(); if (readOnly && doc) maskedBanner({masked:maskedCount}); if (doc) renderAria(doc); });

  renderPalette();
  open(intent?.id ?? diagrams()[0]?.id);

  return {
    refresh() {
      if (destroyed) return;
      const list = diagrams();
      const stored = list.find(item => item.id === currentId);
      if (!stored) { open(list[0]?.id); return; }
      if (dirty || saving || conflict) { renderPages(); return; }
      const rev = isArchitectureV2(stored) ? stored.rev : 0;
      if (rev !== baseRev || !isArchitectureV2(stored)) open(currentId); else renderPages();
    },
    flush() {
      if (readOnly || destroyed) return true;
      if (editor) editor.blur();
      if (conflict) return true;
      return save();
    },
    hasDraft: () => !readOnly && (saving || (dirty && !conflict)),
    // Test and automation hooks; never used for app control flow.
    get graph() { return graph; },
    get doc() { return doc; },
    exportPng,
    svgMarkup: () => graph ? svgMarkup().text : '',
    destroy() {
      if (destroyed) return;
      if (dirty && doc && !readOnly) saveDraft(scope,doc,draftBase);
      destroyed = true;
      [syncTimer,draftTimer,saveTimer,zoomTimer].forEach(timer => win.clearTimeout(timer));
      unsubscribe?.(); unfitTip(); controller.abort(); editor?.remove(); drag?.ghost?.remove(); pageResize?.disconnect();
      graph?.dispose(); graph = null; root.remove();
    }
  };
}
