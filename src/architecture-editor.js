// ARCH v3 editor: adapts the vendored AntV X6 graph to the v2 diagram model. Loaded lazily by architecture.js.
import { attr, getLocale, subscribe, t, ui } from './i18n.js';
import { SHAPES, GROUPS, DEF_STYLE, GLYPH, shapeName, shapeText } from './architecture-shapes.js';
import { ARCH_ARROWS, ARCH_LIMITS, ARCH_LINK_LIMIT, architectureCellCount, architectureLinkFields, architectureLinkHref, architectureLinkKey, architectureShapeLinks, architectureTitle, isArchitectureV2, makeShape, migrateArchitectureV1,
  newArchitectureDoc, parseArchitectureImport, resolveArchitectureLink, uid, validateArchitectureDoc } from './architecture-model.js';
import { clearDraft, loadDraft, saveDraft } from './architecture-cache.js';
import { afterSave, fitSaveTip, paintSaveChip, SAVE_FAILED, saveChip } from './save-result.js';
import { PALETTE } from './model.js';
import { appFullscreen, FULLSCREEN_ICON } from './fullscreen.js';

const ACC = '#ff0071';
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
const SIDES = ['t','r','b','l'];
const EDGE_Z = 1000;
// ARCH colour fields pick from Story's palette (with None/Custom fallbacks).
const SWATCHES = [...PALETTE].sort((a,b) => a.row-b.row || a.column-b.column);
const COLOR_KEYS = {fill:{label:'fill',none:true},stroke:{label:'stroke',none:true},fc:{label:'fontColor'},edgeStroke:{label:'stroke'}};
const swatchOf = value => PALETTE.find(c => c.value === String(value ?? '').toUpperCase());
const tick = value => {
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff', n = parseInt(hex.slice(1),16);
  return ((n>>16)*.299+((n>>8)&255)*.587+(n&255)*.114) > 155 ? '#263b30' : '#ffffff';
};

// React Flow "System diagram" look: white service cards with a light border and a tinted icon square,
// dashed tinted zones, thin grey curved connectors.
const CARD_BORDER = '#E4E4E7', CARD_TEXT = '#1A1A1A', MUTED = '#71717A', EDGE_STROKE = '#B1B3B3';
const SHADOW = {name:'dropShadow',args:{dx:0,dy:1,blur:2,color:'#000000',opacity:.08}};
// Wide Cloud tiles (and the v1 cards) put the icon and title inside the card; square tiles keep the caption below.
const cardLayout = (d,w,h) => !!(d.card || (d.tile && w >= h*1.6));
const labelBelow = (d,w,h) => !cardLayout(d,w,h) && !!(d.tile || d.lbl === 'below');

function geomAttrs(shape) {
  const d = def(shape.kind), {w,h} = shape, out = {body:{d:d.path(w,h)},deco:{d:d.deco ? d.deco(w,h) : 'M0 0'},badge:{transform:`translate(${w-4},4)`}};
  if (cardLayout(d,w,h)) {
    const s = Math.max(12,Math.min(30,h-12)), y = (h-s)/2, k = s*.47/24;
    out.iconBg = {x:10,y,width:s,height:s,rx:Math.min(6,s/5),ry:Math.min(6,s/5)};
    out.glyph = {transform:`translate(${10+(s-24*k)/2},${y+(s-24*k)/2}) scale(${k})`};
    out.label = {x:18+s,y:h/2,textAnchor:'start',textVerticalAnchor:'middle'};
  } else if (d.tile) {
    const s = Math.min(w,h)*.56, k = s*.47/24;
    out.iconBg = {x:(w-s)/2,y:(h-s)/2,width:s,height:s,rx:Math.min(6,s/5),ry:Math.min(6,s/5)};
    out.glyph = {transform:`translate(${(w-24*k)/2},${(h-24*k)/2}) scale(${k})`};
    out.label = {x:w/2,y:h+6,textAnchor:'middle',textVerticalAnchor:'top'};
  } else if (d.lbl === 'below') {
    out.label = {x:w/2,y:h+6,textAnchor:'middle',textVerticalAnchor:'top'};
  } else if (d.ct) {
    out.glyph = {transform:'translate(12,11) scale(0.58)'};
    out.label = {x:d.icon ? 32 : 12,y:18,textAnchor:'start',textVerticalAnchor:'middle'};
  } else out.label = {x:w/2,y:h/2,textAnchor:'middle',textVerticalAnchor:'middle'};
  return out;
}

function nodeAttrs(shape,linkState) {
  const links = architectureShapeLinks(shape), d = def(shape.kind), st = styleOf(shape), geom = geomAttrs(shape), icon = d.tile || d.card ? d.glyph : d.ct ? d.icon : null;
  const own = shape.style ?? {}, tint = st.stroke === 'none' ? MUTED : st.stroke, card = !!(d.tile || d.card), solid = !d.ct && st.fill !== 'none';
  const body = card ? {fill:st.fill,stroke:CARD_BORDER,strokeWidth:1,strokeOpacity:null,fillOpacity:null}
    : d.ct ? {fill:own.fill ?? tint,fillOpacity:own.fill ? null : .05,stroke:st.stroke,strokeOpacity:st.stroke === 'none' ? null : .6,strokeWidth:st.sw}
    : {fill:st.fill,stroke:st.stroke,strokeWidth:st.sw,strokeOpacity:null,fillOpacity:null};
  return {
    body:{...geom.body,...body,strokeDasharray:st.dash || null,strokeLinejoin:'round',pointerEvents:st.fill === 'none' ? 'all' : null,
      class:card ? 'arch-card' : d.ct ? 'arch-zone' : solid ? 'arch-body' : 'arch-open'},
    deco:{...geom.deco,display:d.deco ? null : 'none',fill:'none',stroke:st.stroke,strokeWidth:st.sw,strokeDasharray:st.dash || null,strokeLinejoin:'round',pointerEvents:'none'},
    iconBg:card ? {...geom.iconBg,fill:tint,stroke:'none',display:null,pointerEvents:'none'} : {display:'none'},
    glyph:icon && GLYPH[icon] ? {...geom.glyph,d:GLYPH[icon],fill:'none',stroke:card ? '#FFFFFF' : tint,
      strokeWidth:card ? 2 : 2.2,strokeLinecap:'round',strokeLinejoin:'round',display:null,pointerEvents:'none'} : {display:'none'},
    label:{...geom.label,text:shape.text ?? '',fontSize:st.fs,fill:card && !own.fc ? CARD_TEXT : st.fc,fontWeight:st.bold ? 700 : st.fw,
      style:d.ct ? {textTransform:'uppercase',letterSpacing:'.02em'} : {textTransform:'none',letterSpacing:'normal'}},
    badge:{...geom.badge,display:links.length ? null : 'none',class:'arch-badge',cursor:'pointer'},
    badgeBg:{r:8,fill:linkState === false ? '#cf222e' : '#0e7c86',stroke:'#fff',strokeWidth:1.5},
    badgeIcon:{d:LINK_ICON,fill:'none',stroke:'#fff',strokeWidth:1.4,strokeLinecap:'round',display:links.length > 1 ? 'none' : null},
    badgeCount:{text:links.length > 1 ? String(links.length) : '',x:0,y:0,textAnchor:'middle',textVerticalAnchor:'middle',fontSize:10,fontWeight:700,fill:'#fff',pointerEvents:'none'}
  };
}

// Saved connectors without an arrow setting keep their end arrowhead; new ones are created with arrow:'none'.
const MARKER = {name:'block',width:7,height:5,offset:0};
function edgeAttrs(style = {}) {
  const arrow = style.arrow || 'end';
  return {line:{stroke:style.stroke || EDGE_STROKE,strokeWidth:style.sw || 1,strokeDasharray:style.dash || null,strokeLinejoin:'round',
    targetMarker:arrow === 'none' ? null : MARKER,sourceMarker:arrow === 'both' ? MARKER : null}};
}
const NEW_EDGE_STYLE = Object.freeze({arrow:'none'});
const edgeLabel = text => ({attrs:{label:{text,fontSize:11,fill:'#3F3F46'},
  body:{fill:'#fff',stroke:CARD_BORDER,rx:4,ry:4,refWidth:'140%',refHeight:'150%',refX:'-20%',refY:'-25%'}}});
const ROUNDED = {name:'rounded',args:{radius:6}};
const routing = route => route === 'bezier' ? {router:{name:'normal'},connector:{name:'archBezier'}}
  : {router:route === 'straight' ? {name:'normal'} : {name:'archOrth'},connector:ROUNDED};
const routeName = edge => edge.getConnector()?.name === 'archBezier' ? 'bezier' : edge.getRouter()?.name === 'normal' ? 'straight' : 'orthogonal';
const newEdge = extra => ({shape:'edge',zIndex:EDGE_Z,attrs:edgeAttrs(NEW_EDGE_STYLE),...routing('bezier'),data:{style:{...NEW_EDGE_STYLE}},...extra});
// xyflow's getBezierPath: control points leave each end perpendicular to its side (curvature .25).
const SIDE_DIR = {t:[0,-1],r:[1,0],b:[0,1],l:[-1,0]};
function controlOffset(distance,curvature = .25) {
  return distance >= 0 ? .5*distance : curvature*25*Math.sqrt(-distance);
}
function controlPoint(p,side,q) {
  const [dx,dy] = SIDE_DIR[side], along = dx ? (q.x-p.x)*dx : (q.y-p.y)*dy, off = controlOffset(along);
  return {x:p.x+dx*off,y:p.y+dy*off};
}
function endSide(view,end,p,other) {
  const node = end === 'source' ? view.sourceView?.cell : view.targetView?.cell;
  if (node?.isNode?.()) return nearestSide(routeBox(node),p);
  const dx = other.x-p.x, dy = other.y-p.y;
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'r' : 'l') : (dy >= 0 ? 'b' : 't');
}
const fmt = n => +n.toFixed(2);
function archBezier(sourcePoint,targetPoint,routePoints = [],options = {}) {
  const view = this, pts = [sourcePoint,...routePoints,targetPoint];
  const ss = endSide(view,'source',sourcePoint,pts[1]), ts = endSide(view,'target',targetPoint,pts[pts.length-2]);
  let d = `M ${fmt(sourcePoint.x)} ${fmt(sourcePoint.y)}`;
  if (!routePoints.length) {
    const c1 = controlPoint(sourcePoint,ss,targetPoint), c2 = controlPoint(targetPoint,ts,sourcePoint);
    d += ` C ${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(targetPoint.x)} ${fmt(targetPoint.y)}`;
  } else {
    // Through user bends: Catmull-Rom tangents inside, side-perpendicular tangents at both ends.
    const tangent = i => {
      if (i === 0) { const [dx,dy] = SIDE_DIR[ss], len = Math.hypot(pts[1].x-pts[0].x,pts[1].y-pts[0].y); return {x:dx*len,y:dy*len}; }
      if (i === pts.length-1) { const [dx,dy] = SIDE_DIR[ts], len = Math.hypot(pts[i].x-pts[i-1].x,pts[i].y-pts[i-1].y); return {x:-dx*len,y:-dy*len}; }
      return {x:(pts[i+1].x-pts[i-1].x)/2,y:(pts[i+1].y-pts[i-1].y)/2};
    };
    for (let i = 0; i < pts.length-1; i++) {
      const a = pts[i], b = pts[i+1], ta = tangent(i), tb = tangent(i+1);
      d += ` C ${fmt(a.x+ta.x/3)} ${fmt(a.y+ta.y/3)} ${fmt(b.x-tb.x/3)} ${fmt(b.y-tb.y/3)} ${fmt(b.x)} ${fmt(b.y)}`;
    }
  }
  return d;
}
// Point on side `side` of a bbox at fraction `f` (0..1) along it.
const sidePoint = (box,side,f) => side === 't' ? {x:box.x+box.width*f,y:box.y} : side === 'b' ? {x:box.x+box.width*f,y:box.y+box.height}
  : side === 'l' ? {x:box.x,y:box.y+box.height*f} : {x:box.x+box.width,y:box.y+box.height*f};
// Side of `box` facing `other` (centre-to-centre, normalised by size so wide boxes prefer top/bottom correctly).
function facingSide(box,other) {
  const cx = box.x+box.width/2, cy = box.y+box.height/2, ox = other.x+other.width/2, oy = other.y+other.height/2;
  const dx = (ox-cx)/Math.max(box.width+other.width,1), dy = (oy-cy)/Math.max(box.height+other.height,1);
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'r' : 'l') : (dy >= 0 ? 'b' : 't');
}

const pointBox = p => ({x:p.x,y:p.y,width:0,height:0});
const terminalSide = terminal => terminal?.anchor?.name === 'archSide' && SIDES.includes(terminal.anchor.args?.side) ? terminal.anchor.args.side : null;
// Where edge `edge` meets `node` at end `end`: an explicit side, or the side facing the nearest bend / the other node.
function endInfo(edge,node,end) {
  const box = node.getBBox(), vertices = edge.getVertices(), terminal = end === 'source' ? edge.getSource() : edge.getTarget();
  const otherEnd = end === 'source' ? edge.getTarget() : edge.getSource(), otherCell = end === 'source' ? edge.getTargetCell() : edge.getSourceCell();
  const near = vertices.length ? pointBox(end === 'source' ? vertices[0] : vertices[vertices.length-1])
    : otherCell && otherCell !== node ? otherCell.getBBox() : otherEnd && 'x' in otherEnd ? pointBox(otherEnd) : null;
  const side = terminalSide(terminal) || (near ? facingSide(box,near) : 'r');
  return {side,key:near ? (side === 't' || side === 'b' ? near.x+near.width/2 : near.y+near.height/2) : 0};
}
// Area a connector must keep clear of: the bbox, plus the caption under shapes labelled below (actor, Cloud tiles).
function routeBox(node) {
  const box = node.getBBox(), d = def(node.getData()?.kind), text = node.attr('label/text');
  if (!labelBelow(d,box.width,box.height) || typeof text !== 'string' || !text) return {x:box.x,y:box.y,width:box.width,height:box.height};
  const fs = Number(node.attr('label/fontSize')) || 12;
  return {x:box.x,y:box.y,width:box.width,height:box.height+6+text.split('\n').length*fs*1.2+4};
}
// Side of `box` closest to point `p` (pixel distance to each side segment; ties resolve t, r, b, l).
function nearestSide(box,p) {
  const cx = Math.min(Math.max(p.x,box.x),box.x+box.width), cy = Math.min(Math.max(p.y,box.y),box.y+box.height);
  const d = {t:Math.hypot(p.x-cx,p.y-box.y),r:Math.hypot(p.x-box.x-box.width,p.y-cy),b:Math.hypot(p.x-cx,p.y-box.y-box.height),l:Math.hypot(p.x-box.x,p.y-cy)};
  return SIDES.reduce((best,side) => d[side] < d[best]-1e-6 ? side : best,'t');
}
// Several edges on one side are spread evenly (sorted by where they head, so they never cross); a single edge is centred.
function sideAnchor(edge,node,end,model) {
  const own = endInfo(edge,node,end), box = own.side === 'b' ? routeBox(node) : node.getBBox(), mates = [];
  for (const other of model?.getConnectedEdges(node) ?? [edge]) {
    for (const otherEnd of ['source','target']) {
      if ((otherEnd === 'source' ? other.getSourceCellId() : other.getTargetCellId()) !== node.id) continue;
      if (other.getSourceCellId() === other.getTargetCellId() && otherEnd === 'target' && other !== edge) continue;
      const info = endInfo(other,node,otherEnd);
      if (info.side === own.side) mates.push({id:`${other.id}:${otherEnd}`,key:info.key});
    }
  }
  if (!mates.some(item => item.id === `${edge.id}:${end}`)) mates.push({id:`${edge.id}:${end}`,key:own.key});
  mates.sort((a,b) => a.key-b.key || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const index = mates.findIndex(item => item.id === `${edge.id}:${end}`);
  return {side:own.side,point:sidePoint(box,own.side,(index+1)/(mates.length+1))};
}
const NORMAL = {t:[0,-1],r:[1,0],b:[0,1],l:[-1,0]};
const STUB = 18;
// Does segment p-q pass through the interior of box (Liang-Barsky clip, ignoring touches)?
function segHits(p,q,box) {
  const e = .5, x1 = box.x+e, y1 = box.y+e, x2 = box.x+box.width-e, y2 = box.y+box.height-e;
  if (x2 <= x1 || y2 <= y1) return false;
  const dx = q.x-p.x, dy = q.y-p.y;
  let t0 = 0, t1 = 1;
  for (const [pp,qq] of [[-dx,p.x-x1],[dx,x2-p.x],[-dy,p.y-y1],[dy,y2-p.y]]) {
    if (Math.abs(pp) < 1e-9) { if (qq <= 0) return false; continue; }
    const r = qq/pp;
    if (pp < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return (t1-t0)*Math.hypot(dx,dy) > .5;
}
const inside = (p,box) => p.x > box.x+.5 && p.x < box.x+box.width-.5 && p.y > box.y+.5 && p.y < box.y+box.height-.5;
const grow = (box,d) => ({x:box.x-d,y:box.y-d,width:box.width+2*d,height:box.height+2*d});
const DIRS = [[1,0],[0,1],[-1,0],[0,-1]], DIR_OF = {r:0,b:1,l:2,t:3}, TURN = 20, PAD = 12, MAX_OBSTACLES = 30;
// Shortest orthogonal path a->b on a sparse grid around boxes; dir0 is the heading at a, ban the heading not allowed on arrival.
function gridPath(a,b,dir0,ban,boxes) {
  const uniq = values => [...values].sort((m,n) => m-n).filter((v,i,arr) => !i || v-arr[i-1] > .5);
  let xs = uniq([a.x,b.x,...boxes.flatMap(box => [box.x,box.x+box.width])]), ys = uniq([a.y,b.y,...boxes.flatMap(box => [box.y,box.y+box.height])]);
  xs = uniq([...xs,...xs.slice(1).map((v,i) => (v+xs[i])/2)]); ys = uniq([...ys,...ys.slice(1).map((v,i) => (v+ys[i])/2)]);
  const ix = v => xs.findIndex(x => Math.abs(x-v) <= .5), iy = v => ys.findIndex(y => Math.abs(y-v) <= .5);
  const nx = xs.length, ny = ys.length, si = ix(a.x), sj = iy(a.y), gi = ix(b.x), gj = iy(b.y);
  if (si < 0 || sj < 0 || gi < 0 || gj < 0) return null;
  const blocked = (i,j,k,l) => boxes.some(box => segHits({x:xs[i],y:ys[j]},{x:xs[k],y:ys[l]},box));
  const best = new Map(), prev = new Map(), heap = [];
  const push = node => { heap.push(node); let i = heap.length-1; while (i) { const up = (i-1)>>1; if (heap[up][0] <= heap[i][0]) break; [heap[up],heap[i]] = [heap[i],heap[up]]; i = up; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2*i+1, r = l+1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m],heap[i]] = [heap[i],heap[m]]; i = m; } } return top; };
  const h = (i,j) => Math.abs(xs[i]-b.x)+Math.abs(ys[j]-b.y), key = (i,j,d) => (j*nx+i)*5+d;
  const d0 = dir0 ?? 4, k0 = key(si,sj,d0);
  best.set(k0,0); push([h(si,sj),0,si,sj,d0]);
  for (let guard = 0; heap.length && guard < 40000; guard++) {
    const [,g,i,j,d] = pop(), k = key(i,j,d);
    if (g > best.get(k)) continue;
    if (i === gi && j === gj && d !== ban) {
      const out = [];
      for (let at = k; at !== undefined; at = prev.get(at)) { const c = Math.floor(at/5); out.push({x:xs[c%nx],y:ys[Math.floor(c/nx)]}); }
      return out.reverse();
    }
    DIRS.forEach(([dx,dy],nd) => {
      if (d !== 4 && nd === (d+2)%4) return;
      const ni = i+dx, nj = j+dy;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= ny || blocked(i,j,ni,nj)) return;
      const ng = g+Math.abs(xs[ni]-xs[i])+Math.abs(ys[nj]-ys[j])+(d !== 4 && nd !== d ? TURN : 0), nk = key(ni,nj,nd);
      if (best.has(nk) && best.get(nk) <= ng) return;
      best.set(nk,ng); prev.set(nk,k); push([ng+h(ni,nj),ng,ni,nj,nd]);
    });
  }
  return null;
}
const nodeCell = cell => cell && cell.isNode?.() ? cell : null;
// Orthogonal route that leaves and enters perpendicular to the chosen sides, through any user bends.
// It never cuts through its own end shapes and, on smaller diagrams, detours around other shapes.
function archOrth(vertices,args,view) {
  const edge = view.cell, src = nodeCell(edge.getSourceCell()), tgt = nodeCell(edge.getTargetCell());
  const sa = view.sourceAnchor, ta = view.targetAnchor;
  if (!sa || !ta) return vertices;
  const sBox = src ? routeBox(src) : null, tBox = tgt ? routeBox(tgt) : null;
  const ss = sBox ? nearestSide(sBox,sa) : null, ts = tBox ? nearestSide(tBox,ta) : null;
  const stub = (p,side) => side ? {x:p.x+NORMAL[side][0]*STUB,y:p.y+NORMAL[side][1]*STUB} : {x:p.x,y:p.y};
  const s1 = stub(sa,ss), t1 = stub(ta,ts), pts = [s1];
  let horizontal = ss ? ss === 'l' || ss === 'r' : Math.abs(t1.x-s1.x) >= Math.abs(t1.y-s1.y);
  const stops = [...vertices.map(p => ({x:p.x,y:p.y})),t1];
  stops.forEach((q,i) => {
    const p = pts[pts.length-1], last = i === stops.length-1;
    if (Math.abs(p.x-q.x) < .5 || Math.abs(p.y-q.y) < .5) { pts.push(q); horizontal = Math.abs(p.y-q.y) < .5; return; }
    if (last && !vertices.length && ts) {
      const tH = ts === 'l' || ts === 'r';
      if (horizontal === tH) {
        if (horizontal) { const mx = (p.x+q.x)/2; pts.push({x:mx,y:p.y},{x:mx,y:q.y}); }
        else { const my = (p.y+q.y)/2; pts.push({x:p.x,y:my},{x:q.x,y:my}); }
      } else pts.push(horizontal ? {x:q.x,y:p.y} : {x:p.x,y:q.y});
    } else if (last && ts) pts.push((ts === 'l' || ts === 'r') ? {x:p.x,y:q.y} : {x:q.x,y:p.y});
    else { pts.push(horizontal ? {x:q.x,y:p.y} : {x:p.x,y:q.y}); horizontal = !horizontal; }
    pts.push(q);
  });
  const route = avoid(view,pts,[s1,...stops],ss,ts,sBox,tBox,src,tgt) || pts;
  const all = [sa,...route,ta], out = [];
  for (let i = 1; i < all.length-1; i++) {
    const a = out.length ? out[out.length-1] : all[0], b = all[i], c = all[i+1];
    if (Math.abs(a.x-b.x) < .5 && Math.abs(a.y-b.y) < .5) continue;
    if (Math.abs(a.x-b.x) < .5 && Math.abs(b.x-c.x) < .5 && (b.y-a.y)*(c.y-b.y) >= 0) continue;
    if (Math.abs(a.y-b.y) < .5 && Math.abs(b.y-c.y) < .5 && (b.x-a.x)*(c.x-b.x) >= 0) continue;
    out.push(b);
  }
  return out;
}
// Replace the direct route when it crosses an end shape (or, below VIRTUAL_AT cells, another shape); null keeps it.
function avoid(view,pts,stops,ss,ts,sBox,tBox,src,tgt) {
  const ends = [];
  for (const box of [sBox,tBox]) {
    if (!box) continue;
    if (stops.some(p => inside(p,box))) return null;
    ends.push(stops.some(p => inside(p,grow(box,PAD))) ? box : grow(box,PAD));
  }
  const others = [], graph = view.graph;
  if (graph && !graph.archBig) {
    const xs = stops.map(p => p.x), ys = stops.map(p => p.y), m = 120;
    const area = {x:Math.min(...xs)-m,y:Math.min(...ys)-m,width:Math.max(...xs)-Math.min(...xs)+2*m,height:Math.max(...ys)-Math.min(...ys)+2*m};
    for (const node of graph.getNodesInArea(area)) {
      if (others.length >= MAX_OBSTACLES) break;
      if (node === src || node === tgt || [src,tgt].some(end => end && (end.isDescendantOf?.(node) || node.isDescendantOf?.(end)))) continue;
      const box = grow(routeBox(node),PAD);
      if (!stops.some(p => inside(p,box))) others.push(box);
    }
  }
  const clean = boxes => pts.every((p,i) => !i || !boxes.some(box => segHits(pts[i-1],p,box)));
  if (clean([...ends,...others])) return null;
  const solve = boxes => {
    const path = [stops[0]];
    let dir = ss ? DIR_OF[ss] : null;
    for (let i = 1; i < stops.length; i++) {
      const last = i === stops.length-1, leg = gridPath(stops[i-1],stops[i],dir,last && ts ? DIR_OF[ts] : -1,boxes);
      if (!leg) return null;
      path.push(...leg.slice(1));
      dir = null;
    }
    return path;
  };
  return (others.length && solve([...ends,...others])) || (!clean(ends) && solve(ends)) || null;
}
// Walk inward from a side anchor along the side normal to the body's visible outline (fill or stroke).
function outlinePoint(nodeView,anchor,side) {
  const el = nodeView.container?.querySelector('path'), svg = el?.ownerSVGElement;
  if (!svg || typeof el.isPointInFill !== 'function') return null;
  const pos = nodeView.cell.getPosition(), size = nodeView.cell.getSize(), [nx,ny] = NORMAL[side], pt = svg.createSVGPoint();
  const depth = nx ? size.width : size.height;
  const hit = k => { pt.x = anchor.x-nx*k-pos.x; pt.y = anchor.y-ny*k-pos.y; return el.isPointInFill(pt) || el.isPointInStroke(pt); };
  let k = 0;
  try {
    while (k <= depth && !hit(k)) k += 2;
    if (k > depth) return null;
    let lo = Math.max(0,k-2), hi = k;
    if (lo === hi) return {x:anchor.x,y:anchor.y};
    while (hi-lo > .25) { const mid = (lo+hi)/2; if (hit(mid)) hi = mid; else lo = mid; }
    return {x:anchor.x-nx*hi,y:anchor.y-ny*hi};
  } catch { return null; }
}
let routingRegistered = false;
function registerRouting(Graph) {
  if (routingRegistered) return;
  routingRegistered = true;
  try {
    Graph.registerAnchor('archSide',function(nodeView,magnet,ref,args,type) {
      const edge = this.cell, node = nodeView.cell;
      const {point} = sideAnchor(edge,node,type,this.graph?.model || edge.model), out = node.getBBox().getCenter();
      out.x = point.x; out.y = point.y;
      return out;
    },true);
    Graph.registerRouter('archOrth',archOrth,true);
    Graph.registerConnector('archBezier',archBezier,true);
    const builtin = Graph.unregisterConnectionPoint('boundary');
    Graph.registerConnectionPoint('boundary',builtin,true);
    // The visible outline on the anchor's side; below a caption (actor, Cloud tiles) the anchor itself, so arrows never cover text.
    Graph.registerConnectionPoint('archBoundary',function(line,nodeView,magnet,args,type) {
      const node = nodeView.cell, anchor = line.end;
      if (!node?.isNode?.()) return anchor;
      const box = routeBox(node), side = nearestSide(box,anchor), d = def(node.getData()?.kind);
      if (side === 'b' && box.height > node.getBBox().height+.5 && labelBelow(d,node.getBBox().width,node.getBBox().height)) return anchor;
      const at = box[{t:'y',b:'y',l:'x',r:'x'}[side]]+(side === 'r' ? box.width : side === 'b' ? box.height : 0);
      if (Math.abs((side === 't' || side === 'b' ? anchor.y : anchor.x)-at) > 1) return builtin.call(this,line,nodeView,magnet,{sticky:true,...args},type);
      const p = outlinePoint(nodeView,anchor,side), out = anchor.clone();
      if (p) { out.x = p.x; out.y = p.y; }
      return out;
    },true);
  } catch { /* already registered */ }
}

function shapeSvg(kind,size = 30) {
  const d = def(kind), k = Math.min(size/d.w,size/d.h)*.9, w = d.w*k, h = d.h*k, st = {...DEF_STYLE,...d.style};
  // Service cards show their React Flow-style icon square instead of a squashed card outline.
  if ((d.tile || d.card) && GLYPH[d.glyph]) return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false">
    <rect x="1" y="1" width="22" height="22" rx="5" fill="${st.stroke === 'none' ? '#71717A' : st.stroke}"/>
    <path d="${GLYPH[d.glyph]}" transform="translate(5.5,5.5) scale(.54)" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const glyphKey = d.tile || d.card ? d.glyph : d.ct ? d.icon : null;
  const deco = d.deco ? `<path d="${d.deco(w,h)}" fill="none" stroke="${st.stroke === 'none' ? '#8C8279' : st.stroke}" stroke-width="1.2"/>` : '';
  const glyph = glyphKey && GLYPH[glyphKey] ? `<path d="${GLYPH[glyphKey]}" transform="translate(${(w-24*Math.min(w,h)*.5/24)/2},${(h-24*Math.min(w,h)*.5/24)/2}) scale(${Math.min(w,h)*.5/24})" fill="none" stroke="${st.stroke === 'none' ? '#454142' : st.stroke}" stroke-width="1.8"/>` : '';
  const fill = st.fill === 'none' ? 'none' : st.fill, stroke = st.stroke === 'none' ? '#8C8279' : st.stroke;
  return `<svg viewBox="-2 -2 ${w+4} ${h+4}" width="${size}" height="${size}" aria-hidden="true" focusable="false"><path d="${d.path(w,h)}" fill="${fill}" stroke="${stroke}" stroke-width="1.2"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''}/>${deco}${glyph}</svg>`;
}

let registered = false, drawerSeq = 0;

export function createEditor(X6,{host,getDiagrams,getWikiPages = () => [],getMentions = () => new Map(),onChange,onOpenLink,onConfirmDelete,onDraftChange = () => {},scope = 'local',readOnly = false,serverStale = () => false,deferReload = null,intent = null}) {
  const {Graph,Selection,Transform,Snapline,History,Keyboard,Clipboard} = X6;
  const doc_ = host.ownerDocument, win = doc_.defaultView, controller = new win.AbortController();
  const listen = (el,type,fn,options) => el.addEventListener(type,fn,{...options,signal:controller.signal});
  const MOBILE = win.matchMedia('(max-width:760px)').matches;
  let colorTab = 'fill';
  if (!registered) {
    registered = true;
    // The vendored bundle omits X6's built-in shapes, so 'arch' extends the plain Node model.
    try {
      Graph.registerNode('arch',{markup:[{tagName:'path',selector:'body'},{tagName:'path',selector:'deco'},{tagName:'rect',selector:'iconBg'},{tagName:'path',selector:'glyph'},
        {tagName:'text',selector:'label'},{tagName:'g',selector:'badge',children:[{tagName:'circle',selector:'badgeBg'},{tagName:'path',selector:'badgeIcon'},{tagName:'text',selector:'badgeCount'}]}]},true);
    } catch { /* already registered */ }
    registerRouting(Graph);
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
        ${btn('zoomOut','zoomOut')}<span class="arch-zoom" aria-live="polite">100%</span>${btn('zoomIn','zoomIn')}${btn('fit','fit')}<button type="button" class="arch-btn arch-icon fullscreen-toggle" data-a="fullscreen" aria-pressed="false" ${local('title','fullscreen')} ${local('aria-label','fullscreen')}>${FULLSCREEN_ICON}</button>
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
  const mentions = () => { try { return getMentions?.() ?? new Map(); } catch { return new Map(); } };
  const resolveLink = (link,ctx = {wikiPages:wiki(),mentions:mentions()}) => resolveArchitectureLink(link,ctx);
  const linkState = links => {
    if (!links?.length) return null;
    const ctx = {wikiPages:wiki(),mentions:mentions()};
    return links.every(link => resolveLink(link,ctx).ok);
  };
  const shapeLinks = shape => architectureShapeLinks(shape);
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
      ...(shape.parent && {parent:shape.parent}),attrs:nodeAttrs(shape,linkState(shapeLinks(shape))),
      data:compact({kind:shape.kind,style:shape.style,links:shapeLinks(shape)})};
  }
  function toEdge(edge) {
    return {id:edge.id,shape:'edge',source:terminal(edge.src),target:terminal(edge.tgt),zIndex:EDGE_Z,...routing(edge.route),
      vertices:edge.points ?? [],attrs:edgeAttrs(edge.style),
      labels:edge.label ? [edgeLabel(edge.label)] : [],data:compact({style:edge.style})};
  }
  function terminal(term) {
    if (!term.id) return {x:term.x,y:term.y};
    return term.side ? {cell:term.id,anchor:{name:'archSide',args:{side:term.side}}} : {cell:term.id};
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
      style:data.style && Object.keys(data.style).length ? data.style : undefined,...architectureLinkFields(data.links)});
  }
  function edgeModel(edge) {
    const term = end => end?.cell ? {id:end.cell,...(terminalSide(end) && {side:terminalSide(end)})} : {x:Math.round(end?.x ?? 0),y:Math.round(end?.y ?? 0)};
    const text = edge.getLabels()[0]?.attrs?.label?.text, style = edge.getData()?.style;
    return compact({id:edge.id,src:term(edge.getSource()),tgt:term(edge.getTarget()),route:routeName(edge),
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
  // Three dots ride each edge, as in React Flow's system diagram; mpath follows the live line path, so re-routing needs no update.
  function addTrafficDots(view) {
    if (!view?.cell?.isEdge?.() || !view.container || view.container.querySelector('.arch-dots')) return;
    const line = view.selectors?.line ?? view.container.querySelectorAll('path')[1];
    if (!line) return;
    const NS = 'http://www.w3.org/2000/svg', id = `${drawerId}-line-${view.cell.id}`;
    line.setAttribute('id',id);
    const g = doc_.createElementNS(NS,'g');
    g.setAttribute('class','arch-dots'); g.setAttribute('pointer-events','none');
    for (const begin of ['0s','-0.714s','-1.428s']) {
      const dot = doc_.createElementNS(NS,'circle'), motion = doc_.createElementNS(NS,'animateMotion'), path = doc_.createElementNS(NS,'mpath');
      dot.setAttribute('r','3'); dot.setAttribute('class','arch-dot');
      Object.entries({dur:'2.14s',begin,repeatCount:'indefinite'}).forEach(([k,v]) => motion.setAttribute(k,v));
      path.setAttribute('href',`#${id}`);
      motion.append(path); dot.append(motion); g.append(dot);
    }
    view.container.append(g);
  }
  function mountGraph(model) {
    clearOverlays();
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
      interacting:readOnly ? false : {nodeMovable:true,edgeMovable:false,edgeLabelMovable:false,vertexMovable:true,vertexAddable:true,vertexDeletable:true},
      connecting:{...routing('bezier'),anchor:{name:'archSide'},
        connectionPoint:{name:'archBoundary'},
        allowBlank:false,allowLoop:false,allowEdge:false,allowMulti:true,highlight:true,snap:{radius:24},
        createEdge:() => graph.createEdge(newEdge()),
        validateConnection:({sourceCell,targetCell}) => !!targetCell && targetCell.isNode() && sourceCell !== targetCell},
      embedding:{enabled:!readOnly,findParent:'bbox',validate:({child,parent}) => !!SHAPES[parent.getData()?.kind]?.ct &&
        RANK(child.getData()?.kind) > RANK(parent.getData()?.kind)},
      highlighting:{embedding:{name:'stroke',args:{attrs:{stroke:ACC,strokeWidth:2}}},magnetAdsorbed:{name:'stroke',args:{attrs:{stroke:ACC,strokeWidth:2}}}}
    });
    graph.archBig = big;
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
    // Edges render as they are added, before their side-mates exist; route them again now that the whole diagram is known.
    for (const edge of graph.getEdges()) graph.findViewByCell(edge)?.update();
    canvasHost.classList.toggle('arch-big',big);
    if (!big) {
      for (const edge of graph.getEdges()) addTrafficDots(graph.findViewByCell(edge));
      graph.on('view:mounted',({view}) => addTrafficDots(view));
      graph.on('edge:added',({edge}) => win.queueMicrotask(() => addTrafficDots(graph?.findViewByCell(edge))));
    }
    graph.zoomToFit({padding:40,maxScale:1});
    graph.on('scale',() => { win.clearTimeout(zoomTimer); zoomTimer = win.setTimeout(updateZoom,60); });
    graph.on('node:click',({e,node}) => { if (e.target?.closest?.('.arch-badge')) openLinks(node,e); });
    graph.on('node:dblclick',({e,node}) => { if (readOnly && node.getData()?.links?.length) openLinks(node,e); });
    // Endpoints spread along a side depend on every edge on that side, so re-route neighbours when anything moves.
    const touched = new Set();
    let relayoutQueued = false;
    const relayout = cells => {
      for (const cell of cells) if (cell) touched.add(cell);
      if (relayoutQueued) return;
      relayoutQueued = true;
      win.queueMicrotask(() => {
        relayoutQueued = false;
        const nodes = new Set();
        for (const cell of touched) {
          if (cell.isNode?.()) nodes.add(cell);
          else if (cell.isEdge?.()) { const a = cell.getSourceCell?.(), b = cell.getTargetCell?.(); if (a) nodes.add(a); if (b) nodes.add(b); }
        }
        touched.clear();
        if (!graph) return;
        const edges = new Set();
        for (const node of nodes) for (const edge of graph.getConnectedEdges(node)) edges.add(edge);
        for (const edge of edges) graph.findViewByCell(edge)?.update();
        placeBendHandles();
      });
    };
    graph.on('node:change:position',({node}) => relayout([node]));
    graph.on('node:change:size',({node}) => relayout([node]));
    graph.on('edge:change:source',({edge,previous}) => relayout([edge,previous?.cell && graph.getCellById(previous.cell)]));
    graph.on('edge:change:target',({edge,previous}) => relayout([edge,previous?.cell && graph.getCellById(previous.cell)]));
    graph.on('edge:change:vertices',({edge}) => relayout([edge]));
    graph.on('edge:added',({edge}) => relayout([edge]));
    graph.on('edge:removed',({edge}) => relayout([graph.getCellById(edge.getSourceCellId?.()),graph.getCellById(edge.getTargetCellId?.())]));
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
        for (const cell of removed) if (cell.isEdge?.()) cell.removeTools({noHist:true});
        for (const cell of added) if (cell.isEdge?.()) addEdgeTools(cell);
      } finally { applying--; }
      renderProps();
      placeConnectArrows();
      placeBendHandles();
    });
    graph.on('node:change:size',({node,options}) => {
      if (options?.geom) return;
      node.setAttrs(geomAttrs(nodeShape(node)),{geom:true});
    });
    // Dragging an arrowhead over a shape pins that end to the side nearest the pointer, so the preview is the result.
    graph.on('edge:mousemove',({e,edge,view,x,y}) => {
      const data = view?.getEventData?.(e);
      if (data?.action !== 'drag-arrowhead') return;
      const type = data.terminalType, p = e?.clientX != null ? graph.clientToLocal(e.clientX,e.clientY) : {x,y};
      // X6 only snaps within a radius of a shape's centre; any shape under the pointer counts, innermost first.
      const other = edge.getTerminalCell(type === 'source' ? 'target' : 'source');
      const snapped = edge.getTerminalCell(type), node = dropTarget(p,other) ?? (snapped?.isNode?.() ? snapped : null);
      if (!node) return;
      const nodeView = graph.findViewByCell(node);
      if (nodeView && data.closestView !== nodeView) {
        data.closestView?.unhighlight(data.closestMagnet,{type:'magnetAdsorbed'});
        data.closestView = nodeView; data.closestMagnet = nodeView.container;
        nodeView.highlight(nodeView.container,{type:'magnetAdsorbed'});
      }
      const side = nearestSide(routeBox(node),p), end = edge.getTerminal(type);
      if (end.cell !== node.id || terminalSide(end) !== side) edge.setTerminal(type,{cell:node.id,anchor:{name:'archSide',args:{side}}},{ui:true});
    });
    graph.on('edge:connected',({edge}) => {
      const source = edge.getSourceCellId(), target = edge.getTargetCellId();
      if (!source || !target) return;
      // Both ends keep their side: a dragged arrowhead was pinned to the side nearest the pointer while it moved.
      const keep = end => {
        const side = terminalSide(end);
        return side ? {cell:end.cell,anchor:{name:'archSide',args:{side}}} : {cell:end.cell};
      };
      edge.setSource(keep(edge.getSource()),{noHist:true}); edge.setTarget(keep(edge.getTarget()),{noHist:true});
      if (graph.isSelected(edge)) addEdgeTools(edge);
    });
    graph.on('node:mouseenter',({node}) => showConnectArrows(node));
    graph.on('node:mouseleave',() => hideConnectArrows());
    graph.on('node:mousedown',() => hideConnectArrows(true));
    graph.on('node:moved',({node}) => showConnectArrows(node));
    graph.on('node:resized',({node}) => showConnectArrows(node));
    graph.on('translate',() => { placeConnectArrows(); placeBendHandles(); });
    graph.on('scale',() => { placeConnectArrows(); placeBendHandles(); });
    graph.on('edge:change:vertices',({edge}) => { if (!bendDrag && graph.isSelected(edge)) win.queueMicrotask(() => graph?.hasCell(edge) && graph.isSelected(edge) && renderProps()); });
    graph.on('blank:mousedown',() => hideConnectArrows(true));
    graph.on('cell:dblclick',({cell}) => editText(cell));
    graph.on('blank:dblclick',({x,y}) => addShape('rounded',x,y));
    graph.on('history:change',updateHistory);
    graph.on('history:add',() => { historyAdds++; });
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
    if (!stored) { doc = null; clearOverlays(); graph?.dispose(); graph = null; canvasHost.replaceChildren(); showEmpty(true); renderProps(); titleInput.value = ''; return; }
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
    svg.querySelectorAll('.arch-dots,.arch-conn-arrow,.arch-bend-add,.x6-widget-transform,.x6-widget-selection,.x6-cell-tools,.x6-port,.x6-graph-svg-decorator,.x6-graph-svg-overlay').forEach(el => el.remove());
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
  const LINK_GROUPS = ['wiki','node','track','card'];
  function linkLabel(link,state = resolveLink(link)) {
    const title = state.ok ? state.title || (link.type === 'wiki' ? msg('untitledPage') : link.id) : msg('brokenLinkShort');
    return `${msg(`linkType.${link.type}`)} · ${title}`;
  }
  function openLink(link) {
    closeLinkMenu();
    if (!link) return;
    const state = resolveLink(link);
    if (!state.ok) { notice('error',label('brokenLink')); return; }
    onOpenLink?.(link,state);
  }
  let linkMenu = null;
  function closeLinkMenu() {
    if (!linkMenu) return;
    linkMenu.remove(); linkMenu = null;
    doc_.removeEventListener('pointerdown',linkMenuOutside,true);
    doc_.removeEventListener('keydown',linkMenuKey,true);
  }
  function linkMenuOutside(event) { if (!linkMenu?.contains(event.target)) closeLinkMenu(); }
  function linkMenuKey(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeLinkMenu(); canvasHost.focus({preventScroll:true}); }
    else if (['ArrowDown','ArrowUp'].includes(event.key)) {
      const items = [...linkMenu.querySelectorAll('button:not([disabled])')], i = items.indexOf(doc_.activeElement);
      items[(i+(event.key === 'ArrowDown' ? 1 : -1)+items.length)%items.length]?.focus(); event.preventDefault();
    }
  }
  // One link opens directly; several open a small menu next to the badge, like draw.io's multi-link tooltip.
  function openLinks(node,event) {
    const links = node.getData()?.links ?? [];
    if (links.length <= 1) { openLink(links[0]); return; }
    closeLinkMenu();
    const ctx = {wikiPages:wiki(),mentions:mentions()}, host = stage.getBoundingClientRect();
    const box = graph.localToClient(node.getBBox());
    linkMenu = doc_.createElement('div');
    linkMenu.className = 'arch-link-menu';
    linkMenu.setAttribute('role','menu');
    linkMenu.innerHTML = links.map((link,i) => {
      const state = resolveLink(link,ctx);
      return `<button type="button" role="menuitem" data-menu-link="${i}"${state.ok ? '' : ' disabled'} class="${state.ok ? '' : 'broken'}">${esc(linkLabel(link,state))}</button>`;
    }).join('');
    Object.assign(linkMenu.style,{left:`${Math.max(4,box.x+box.width-host.left-8)}px`,top:`${Math.max(4,box.y-host.top+8)}px`});
    linkMenu.onclick = e => { const i = e.target.closest('[data-menu-link]')?.dataset.menuLink; if (i !== undefined) openLink(links[Number(i)]); };
    stage.append(linkMenu);
    doc_.addEventListener('pointerdown',linkMenuOutside,true);
    doc_.addEventListener('keydown',linkMenuKey,true);
    linkMenu.querySelector('button:not([disabled])')?.focus({preventScroll:true});
    event?.stopPropagation?.();
  }

  // ---------- draw.io-style connect arrows: outside the shape, away from the resize handles ----------
  let arrowNode = null, arrowTimer = 0, arrowEls = null, connectDrag = null;
  const ARROW_GAP = 20;
  function connectArrows() {
    if (arrowEls?.[0]?.isConnected) return arrowEls;
    arrowEls = SIDES.map(side => {
      const el = doc_.createElement('div');
      el.className = `arch-conn-arrow arch-conn-${side}`;
      el.dataset.side = side; el.hidden = true;
      el.title = msg('connectHint');
      el.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2 14 9h-4v5H6V9H2z"/></svg>';
      el.addEventListener('pointerdown',connectDown);
      el.addEventListener('pointerenter',() => win.clearTimeout(arrowTimer));
      el.addEventListener('pointerleave',() => hideConnectArrows());
      stage.append(el);
      return el;
    });
    return arrowEls;
  }
  function arrowTarget() {
    if (connectDrag || editor || readOnly || !graph) return null;
    if (arrowNode && graph.hasCell(arrowNode)) return arrowNode;
    const cells = selected();
    return cells.length === 1 && cells[0].isNode() ? cells[0] : null;
  }
  function placeConnectArrows() {
    if (readOnly || !stage) return;
    const node = arrowTarget(), els = connectArrows();
    if (!node) { for (const el of els) el.hidden = true; return; }
    const box = graph.localToClient(node.getBBox()), host = stage.getBoundingClientRect();
    const x = box.x-host.left, y = box.y-host.top, w = box.width, h = box.height;
    const at = {t:[x+w/2,y-ARROW_GAP],r:[x+w+ARROW_GAP,y+h/2],b:[x+w/2,y+h+ARROW_GAP],l:[x-ARROW_GAP,y+h/2]};
    for (const el of els) {
      const [px,py] = at[el.dataset.side];
      el.style.left = `${px}px`; el.style.top = `${py}px`;
      el.hidden = false;
    }
  }
  function showConnectArrows(node) {
    if (readOnly || connectDrag) return;
    win.clearTimeout(arrowTimer);
    arrowNode = node;
    placeConnectArrows();
  }
  function hideConnectArrows(now) {
    win.clearTimeout(arrowTimer);
    const run = () => { arrowNode = null; placeConnectArrows(); };
    if (now === true) run(); else arrowTimer = win.setTimeout(run,300);
  }
  function dropTarget(point,source) {
    const nodes = graph.getNodesFromPoint(point).filter(node => node !== source);
    // Prefer the innermost shape: non-containers first, then deeper container ranks.
    return nodes.sort((a,b) => (SHAPES[a.getData()?.kind]?.ct ? RANK(a.getData().kind) : 99) - (SHAPES[b.getData()?.kind]?.ct ? RANK(b.getData().kind) : 99)).pop() ?? null;
  }
  function highlightDrop(node) {
    if (connectDrag.hover === node) return;
    if (connectDrag.hover) graph.findViewByCell(connectDrag.hover)?.unhighlight(null,{type:'magnetAdsorbed'});
    connectDrag.hover = node;
    if (node) graph.findViewByCell(node)?.highlight(null,{type:'magnetAdsorbed'});
  }
  function connectDown(event) {
    const node = arrowTarget();
    if (!node || event.button > 0) return;
    event.preventDefault(); event.stopPropagation();
    connectDrag = {node,side:event.currentTarget.dataset.side,x:event.clientX,y:event.clientY,edge:null,hover:null,pointer:event.pointerId};
    for (const el of connectArrows()) el.hidden = true;
    doc_.addEventListener('pointermove',connectMove,true);
    doc_.addEventListener('pointerup',connectUp,true);
    doc_.addEventListener('pointercancel',connectCancel,true);
    doc_.addEventListener('keydown',connectKey,true);
  }
  function connectMove(event) {
    if (!connectDrag || event.pointerId !== connectDrag.pointer) return;
    const p = graph.clientToLocal(event.clientX,event.clientY);
    if (!connectDrag.edge) {
      if (Math.hypot(event.clientX-connectDrag.x,event.clientY-connectDrag.y) < 4) return;
      if (graph.getEdges().length >= ARCH_LIMITS.edges) { showError(new Error(t('architecture.error.limit'))); endConnect(); return; }
      openDragBatch('connect');
      connectDrag.edge = graph.addEdge(newEdge({source:{cell:connectDrag.node.id,anchor:{name:'archSide',args:{side:connectDrag.side}}},target:{x:p.x,y:p.y}}));
    }
    const target = dropTarget(p,connectDrag.node);
    highlightDrop(target);
    // The end attaches to the side of the target nearest the pointer, the same side it keeps after release.
    connectDrag.edge.setTarget(target ? {cell:target.id,anchor:{name:'archSide',args:{side:nearestSide(routeBox(target),p)}}} : {x:p.x,y:p.y});
  }
  function connectKey(event) {
    if (event.key !== 'Escape' || !connectDrag) return;
    event.preventDefault(); event.stopPropagation();
    abortConnect();
  }
  function connectCancel(event) {
    if (connectDrag && event.pointerId === connectDrag.pointer) abortConnect();
  }
  // Cancelling a drag (Esc, pointercancel, teardown) restores the pre-drag state and leaves no undo step behind.
  function abortConnect() {
    if (!connectDrag) return;
    if (connectDrag.edge) discardDragBatch('connect');
    endConnect();
  }
  let historyAdds = 0, dragBatchAdds = 0;
  function openDragBatch(name) {
    dragBatchAdds = historyAdds;
    graph.startBatch(name);
  }
  function discardDragBatch(name) {
    graph.stopBatch(name);
    if (historyAdds !== dragBatchAdds) graph.undoAndCancel();
  }
  function cloneBeside(node,side,at) {
    const shape = nodeShape(node), gap = 80;
    const pos = at ?? {t:{x:shape.x+shape.w/2,y:shape.y-gap-shape.h/2},r:{x:shape.x+shape.w+gap+shape.w/2,y:shape.y+shape.h/2},
      b:{x:shape.x+shape.w/2,y:shape.y+shape.h+gap+shape.h/2},l:{x:shape.x-gap-shape.w/2,y:shape.y+shape.h/2}}[side];
    const clone = addShape(shape.kind,pos.x,pos.y,{w:shape.w,h:shape.h,center:true});
    if (clone && shape.style) { clone.setData({...clone.getData(),style:shape.style},{overwrite:true}); clone.setAttrs(nodeAttrs(nodeShape(clone),null)); }
    return clone;
  }
  function connectUp(event) {
    if (!connectDrag || event.pointerId !== connectDrag.pointer) return;
    const {node,side,edge,hover} = connectDrag;
    if (!edge) {
      // A plain click on an arrow clones the shape on that side and connects it (draw.io behaviour).
      graph.startBatch('connect');
      const clone = cloneBeside(node,side);
      if (clone) {
        graph.addEdge(newEdge({source:{cell:node.id},target:{cell:clone.id}}));
        graph.cleanSelection(); graph.select(clone);
      }
      graph.stopBatch('connect');
      endConnect(); return;
    }
    // A dragged connector keeps the side it was pulled from, exactly as shown during the drag.
    const source = {cell:node.id,anchor:{name:'archSide',args:{side}}};
    if (hover) {
      edge.setSource(source);
      const p = graph.clientToLocal(event.clientX,event.clientY);
      edge.setTarget({cell:hover.id,anchor:{name:'archSide',args:{side:nearestSide(routeBox(hover),p)}}});
    } else {
      const p = graph.clientToLocal(event.clientX,event.clientY), clone = cloneBeside(node,side,p);
      if (clone) { edge.setSource(source); edge.setTarget({cell:clone.id}); } else edge.remove();
    }
    graph.stopBatch('connect');
    if (graph.hasCell(edge)) { graph.cleanSelection(); graph.select(edge); }
    endConnect();
  }
  function endConnect() {
    if (connectDrag?.hover) graph?.findViewByCell(connectDrag.hover)?.unhighlight(null,{type:'magnetAdsorbed'});
    connectDrag = null;
    doc_.removeEventListener('pointermove',connectMove,true);
    doc_.removeEventListener('pointerup',connectUp,true);
    doc_.removeEventListener('pointercancel',connectCancel,true);
    doc_.removeEventListener('keydown',connectKey,true);
    arrowNode = null; placeConnectArrows();
  }

  // ---------- bends: only on the selected connector, added via explicit midpoint handles ----------
  function addEdgeTools(edge) {
    if (readOnly || !graph.isSelected(edge)) return;
    edge.removeTools({noHist:true});
    edge.addTools([
      {name:'vertices',args:{addable:false,removable:true,removeRedundancies:false,snapRadius:8,attrs:{r:5,fill:'#fff',stroke:ACC,'stroke-width':2,cursor:'move'}}},
      {name:'source-arrowhead',args:{attrs:{d:'M -5 -5 5 -5 5 5 -5 5 Z',fill:'#fff',stroke:ACC,'stroke-width':1.5,cursor:'move'}}},
      {name:'target-arrowhead',args:{attrs:{d:'M -5 -5 5 -5 5 5 -5 5 Z',fill:'#fff',stroke:ACC,'stroke-width':1.5,cursor:'move'}}}
    ],{noHist:true});
    placeBendHandles();
  }
  let bendEls = [], bendDrag = null;
  function placeBendHandles() {
    for (const el of bendEls) el.remove();
    bendEls = [];
    const cells = selected(), edge = cells.length === 1 && cells[0].isEdge() ? cells[0] : null;
    if (!edge || bendDrag || !stage) return;
    const view = graph.findViewByCell(edge);
    if (!view?.sourcePoint || !view?.targetPoint) return;
    const pts = [view.sourcePoint,...(view.routePoints ?? []),view.targetPoint], host = stage.getBoundingClientRect();
    for (let i = 0; i < pts.length-1; i++) {
      const a = pts[i], b = pts[i+1];
      if (Math.hypot(b.x-a.x,b.y-a.y)*graph.zoom() < 36) continue;
      const mid = {x:(a.x+b.x)/2,y:(a.y+b.y)/2}, c = graph.localToClient(mid.x,mid.y);
      const el = doc_.createElement('div');
      el.className = 'arch-bend-add';
      el.title = msg('addBendHint');
      Object.assign(el.style,{left:`${c.x-host.left}px`,top:`${c.y-host.top}px`});
      el.addEventListener('pointerdown',event => bendDown(event,edge,mid));
      stage.append(el);
      bendEls.push(el);
    }
  }
  function bendDown(event,edge,mid) {
    if (event.button > 0) return;
    event.preventDefault(); event.stopPropagation();
    const view = graph.findViewByCell(edge), index = view.getVertexIndex(mid.x,mid.y);
    bendDrag = {edge,index,pointer:event.pointerId,added:false,start:{x:event.clientX,y:event.clientY}};
    doc_.addEventListener('pointermove',bendMove,true);
    doc_.addEventListener('pointerup',bendUp,true);
    doc_.addEventListener('pointercancel',bendCancel,true);
  }
  function bendMove(event) {
    if (!bendDrag || event.pointerId !== bendDrag.pointer) return;
    if (!bendDrag.added && Math.hypot(event.clientX-bendDrag.start.x,event.clientY-bendDrag.start.y) < 3) return;
    const p = graph.snapToGrid(event.clientX,event.clientY), point = {x:Math.round(p.x),y:Math.round(p.y)};
    if (!bendDrag.added) {
      if (bendDrag.edge.getVertices().length >= ARCH_LIMITS.points) return;
      openDragBatch('add-vertex');
      bendDrag.edge.insertVertex(point,bendDrag.index);
      bendDrag.added = true;
      for (const el of bendEls) el.hidden = true;
    } else bendDrag.edge.setVertexAt(bendDrag.index,point);
  }
  function bendUp(event) {
    if (!bendDrag || event.pointerId !== bendDrag.pointer) return;
    endBend(false);
  }
  function bendCancel(event) {
    if (bendDrag && event.pointerId === bendDrag.pointer) endBend(true);
  }
  function endBend(cancel) {
    if (!bendDrag) return;
    const {edge,added} = bendDrag;
    bendDrag = null;
    doc_.removeEventListener('pointermove',bendMove,true);
    doc_.removeEventListener('pointerup',bendUp,true);
    doc_.removeEventListener('pointercancel',bendCancel,true);
    if (added) cancel ? discardDragBatch('add-vertex') : graph.stopBatch('add-vertex');
    if (graph.hasCell(edge) && graph.isSelected(edge)) addEdgeTools(edge);
    else placeBendHandles();
  }
  function clearOverlays() {
    closeLinkMenu();
    abortConnect();
    endBend(true);
    for (const el of [...bendEls,...arrowEls ?? []]) el.remove();
    bendEls = []; arrowEls = null; arrowNode = null;
  }
  function clearBends(edge) {
    if (!edge?.getVertices().length) return;
    edge.setVertices([]);
    addEdgeTools(edge);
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
      const shape = nodeShape(cell), st = styleOf(shape);
      props.innerHTML = `<h3>${esc(shapeName(shape.kind))}</h3>
        ${field('text',`<textarea data-p="text" rows="3" maxlength="${ARCH_LIMITS.text}">${esc(shape.text ?? '')}</textarea>`)}
        ${colorControls(['fill','stroke','fc'],{fill:st.fill,stroke:st.stroke,fc:st.fc})}
        <div class="arch-row">
          ${field('fontSize',`<input type="number" data-p="fs" min="8" max="72" value="${st.fs}">`)}
          <label class="arch-check"><input type="checkbox" data-p="bold"${st.bold ? ' checked' : ''}>${label('bold')}</label>
          <label class="arch-check"><input type="checkbox" data-p="dash"${st.dash ? ' checked' : ''}>${label('dashed')}</label>
        </div>
        ${linkEditor(shapeLinks(shape))}
        <button type="button" class="arch-btn danger" data-p="delete">${label('delete')}</button>`;
    } else {
      const edge = edgeModel(cell), st = edge.style ?? {};
      props.innerHTML = `<h3>${label('edge')}</h3>
        ${field('label',`<input data-p="label" maxlength="${ARCH_LIMITS.label}" value="${esc(edge.label ?? '')}">`)}
        ${field('route',`<select data-p="route">${['bezier','orthogonal','straight'].map(route =>
          `<option value="${route}"${edge.route === route ? ' selected' : ''}>${esc(msg(route))}</option>`).join('')}</select>`)}
        ${field('arrow',`<select data-p="arrow">${ARCH_ARROWS.map(arrow =>
          `<option value="${arrow}"${(st.arrow || 'end') === arrow ? ' selected' : ''}>${esc(msg(`arrow.${arrow}`))}</option>`).join('')}</select>`)}
        <div class="arch-row arch-sides">
          ${field('sourceSide',sideSelect('srcSide',edge.src.side,!edge.src.id))}
          ${field('targetSide',sideSelect('tgtSide',edge.tgt.side,!edge.tgt.id))}
        </div>
        <p class="arch-muted arch-hint">${label(edge.points?.length ? 'bendHintHas' : 'bendHint',{n:edge.points?.length ?? 0})}</p>
        ${edge.points?.length ? `<button type="button" class="arch-btn" data-p="clearBends">${label('clearBends')}</button>` : ''}
        ${colorControls(['edgeStroke'],{edgeStroke:st.stroke ?? EDGE_STROKE})}<label class="arch-check"><input type="checkbox" data-p="edgeDash"${st.dash ? ' checked' : ''}>${label('dashed')}</label>
        <button type="button" class="arch-btn danger" data-p="delete">${label('delete')}</button>`;
    }
  }
  function sideSelect(key,value,disabled) {
    return `<select data-p="${key}"${disabled ? ' disabled' : ''}>${['',...SIDES].map(side =>
      `<option value="${side}"${(value ?? '') === side ? ' selected' : ''}>${esc(msg(side ? `side.${side}` : 'sideAuto'))}</option>`).join('')}</select>`;
  }
  function linkEditor(links) {
    const ctx = {wikiPages:wiki(),mentions:mentions()}, taken = new Set(links.map(architectureLinkKey));
    const items = links.map((link,i) => {
      const state = resolveLink(link,ctx);
      return `<li class="arch-link-item${state.ok ? '' : ' broken'}"><button type="button" class="arch-link-open" data-p="openLinkAt" data-i="${i}"${state.ok ? '' : ' disabled'} title="${esc(state.ok ? msg('openLink') : msg('brokenLink'))}">${esc(linkLabel(link,state))}</button>
        <button type="button" class="arch-link-remove" data-p="removeLink" data-i="${i}" aria-label="${esc(msg('removeLink'))}" title="${esc(msg('removeLink'))}">×</button></li>`;
    }).join('');
    const groups = {wiki:[],node:[],track:[],card:[]};
    for (const page of ctx.wikiPages) {
      const link = {type:'wiki',id:page.id};
      if (!taken.has(architectureLinkKey(link))) groups.wiki.push([JSON.stringify(link),page.title || msg('untitledPage')]);
    }
    for (const item of ctx.mentions.values()) {
      const [a,b] = item.ids, link = item.kind === 'card' ? {type:'card',track:a,id:b} : {type:item.kind,id:a};
      if (!groups[item.kind] || taken.has(architectureLinkKey(link))) continue;
      groups[item.kind].push([JSON.stringify(link),item.context ? `${item.label} — ${item.context}` : item.label]);
    }
    const full = links.length >= ARCH_LINK_LIMIT;
    const options = LINK_GROUPS.filter(kind => groups[kind].length).map(kind =>
      `<optgroup label="${esc(msg(`linkGroup.${kind}`))}">${groups[kind].map(([value,text]) => `<option value="${esc(value)}">${esc(text)}</option>`).join('')}</optgroup>`).join('');
    return `<div class="arch-field arch-links-field"><span>${label('links')}${links.length ? ` <small>${links.length}/${ARCH_LINK_LIMIT}</small>` : ''}</span>
      ${links.length ? `<ul class="arch-link-items">${items}</ul>` : `<p class="arch-muted">${label('noLinks')}</p>`}
      <select data-p="addLink"${full ? ' disabled' : ''} aria-label="${esc(msg('addLink'))}"><option value="">${esc(msg(full ? 'linkLimit' : 'addLink'))}</option>${options}</select></div>`;
  }
  function readOnlyProps() {
    if (!doc) return '';
    return `<h3>${label('readOnly')}</h3><p class="arch-muted">${label('counts',{shapes:doc.shapes.length,edges:doc.edges.length})}</p>${linkList()}`;
  }
  function linkList() {
    const linked = doc?.shapes.filter(shape => shapeLinks(shape).length) ?? [];
    if (!linked.length) return '';
    const ctx = {wikiPages:wiki(),mentions:mentions()};
    return `<h4>${label('links')}</h4><ul class="arch-link-list">${linked.flatMap(shape => shapeLinks(shape).map((link,i) => {
      const state = resolveLink(link,ctx);
      return `<li><button type="button" class="arch-btn" data-open-link="${esc(shape.id)}" data-i="${i}"${state.ok ? '' : ' disabled'}>${esc(shape.text || shapeName(shape.kind))} → ${esc(linkLabel(link,state))}</button></li>`;
    })).join('')}</ul>`;
  }
  function updateNodeStyle(node,patch) {
    const data = node.getData() || {}, style = {...data.style};
    for (const [key,value] of Object.entries(patch)) {
      if (value === undefined || value === null || value === '' || value === false) delete style[key]; else style[key] = value;
    }
    graph.startBatch('style');
    node.setData({...data,style:Object.keys(style).length ? style : undefined},{overwrite:true});
    const shape = nodeShape(node);
    node.setAttrs(nodeAttrs(shape,linkState(shapeLinks(shape))));
    graph.stopBatch('style');
  }
  function setLinks(node,links) {
    const data = node.getData() || {};
    graph.startBatch('link');
    node.setData({...data,links:links.length ? links : undefined},{overwrite:true});
    const shape = nodeShape(node);
    node.setAttrs(nodeAttrs(shape,linkState(shapeLinks(shape))));
    graph.stopBatch('link');
    renderProps();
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
      if (key === 'addLink') {
        if (!target.value) return;
        let link;
        try { link = JSON.parse(target.value); } catch { return; }
        const links = cell.getData()?.links ?? [];
        if (links.length >= ARCH_LINK_LIMIT || links.some(item => architectureLinkKey(item) === architectureLinkKey(link))) return;
        setLinks(cell,[...links,link]);
        refocus('[data-p="addLink"]');
        return;
      }
      if (key === 'fs') { const n = Math.max(8,Math.min(72,Math.round(Number(target.value) || 13))); updateNodeStyle(cell,{fs:n}); return; }
      if (key === 'bold') { updateNodeStyle(cell,{bold:target.checked ? 1 : undefined}); return; }
      if (key === 'dash') { updateNodeStyle(cell,{dash:target.checked ? '5 4' : undefined}); return; }
      if (['fill','stroke','fc'].includes(key)) { updateNodeStyle(cell,{[key]:target.value}); renderProps(); }
    } else {
      if (key === 'route') { const next = routing(target.value); graph.startBatch('route'); cell.setRouter(next.router); cell.setConnector(next.connector); graph.stopBatch('route'); renderProps(); return; }
      if (key === 'arrow') { updateEdgeStyle(cell,{arrow:target.value}); return; }
      if (key === 'srcSide' || key === 'tgtSide') {
        const which = key === 'srcSide' ? 'source' : 'target', end = which === 'source' ? cell.getSource() : cell.getTarget();
        if (!end?.cell) return;
        const next = target.value ? {cell:end.cell,anchor:{name:'archSide',args:{side:target.value}}} : {cell:end.cell};
        if (which === 'source') cell.setSource(next); else cell.setTarget(next);
        addEdgeTools(cell);
        return;
      }
      if (key === 'edgeStroke') { updateEdgeStyle(cell,{stroke:target.value}); renderProps(); }
      if (key === 'edgeDash') updateEdgeStyle(cell,{dash:target.checked ? '5 4' : undefined});
    }
  }
  function propsClick(event) {
    const opener = event.target.closest('[data-open-link]');
    if (opener) { openLink(shapeLinks(doc?.shapes.find(shape => shape.id === opener.dataset.openLink))[Number(opener.dataset.i) || 0]); return; }
    if (!readOnly && colorClick(event)) return;
    const key = event.target.closest('button[data-p]')?.dataset.p;
    if (!key) return;
    if (key === 'delete') { const cells = selected(); if (cells.length) graph.removeCells(cells); }
    else if (key === 'group') groupSelection();
    else if (key === 'openLinkAt') openLink(selected()[0]?.getData()?.links?.[Number(event.target.closest('[data-i]').dataset.i)]);
    else if (key === 'removeLink') {
      const [cell] = selected(), i = Number(event.target.closest('[data-i]').dataset.i), links = [...cell?.getData()?.links ?? []];
      if (!cell || !links[i]) return;
      links.splice(i,1);
      setLinks(cell,links);
      refocus('[data-p="addLink"]');
    }
    else if (key === 'clearBends') { const [cell] = selected(); if (cell?.isEdge()) { clearBends(cell); renderProps(); } }
  }

  // ---------- accessibility overlay ----------
  function renderAria(model) {
    const list = $('.arch-aria');
    if (!list || !model) return;
    const max = 300;
    list.innerHTML = model.shapes.slice(0,max).map(shape => `<li>${esc(shapeName(shape.kind))}${shape.text ? `: ${esc(shape.text)}` : ''}${shapeLinks(shape).length ? ` (${esc(msg('linkCount',{n:shapeLinks(shape).length}))})` : ''}</li>`).join('') +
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
    else if (a === 'fullscreen') appFullscreen().toggle();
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
  const paintFullscreen = () => {
    const button = root.querySelector('[data-a="fullscreen"]'), active = appFullscreen().isActive(), key = `architecture.${active ? 'exitFullscreen' : 'fullscreen'}`;
    if (!button) return;
    button.setAttribute('aria-pressed',String(active));
    for (const name of ['title','aria-label']) { button.setAttribute(name,t(key)); button.setAttribute(`data-i18n-${name}`,key); }
  };
  const unfullscreen = appFullscreen().onChange(paintFullscreen);
  paintFullscreen();
  const unsubscribe = subscribe(() => { paintFullscreen(); paintStatus(); renderPalette(); renderProps(); renderPages(); if (readOnly && doc) maskedBanner({masked:maskedCount}); if (doc) renderAria(doc); });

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
      unsubscribe?.(); unfullscreen(); unfitTip(); controller.abort(); editor?.remove(); drag?.ghost?.remove(); pageResize?.disconnect();
      clearOverlays(); graph?.dispose(); graph = null; root.remove();
    }
  };
}
