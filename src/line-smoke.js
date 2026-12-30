// Smoke prototype for Story relationship lines, enabled only with ?lines=.
import { WIDTH, DEFAULT_HIGHLIGHT_COLOR } from './model.js';

// Converged on the user's pick: 雾蓝灰 (slate), 细/常规 weights and the 聚焦 (focus) selection.
export const LINE_COLORS = {
  slate: { name: '雾蓝灰', line: '#AAB9CE', accent: '#2563EB', chip: '#EDF1F6', text: '#56637A' }
};
export const LINE_WEIGHTS = {
  fine: { name: '细', solid: 1, dashed: 1, dash: '3 3', active: 1.9, activeDash: '5 3' },
  regular: { name: '常规', solid: 1.5, dashed: 1.5, dash: '4 4', active: 2.6, activeDash: '6 4' }
};
export const LINE_SELECTS = {
  focus: '聚焦：关联线变主色加粗，其余连线和标签淡出'
};
export const LINE_DEFAULT = { color: 'slate', weight: 'regular', select: 'focus' };

export function parseLineScheme(search) {
  const raw = new URLSearchParams(search).get('lines');
  if (raw === null || raw === '0' || raw === 'off') return null;
  const parts = raw.split(/[-_,.]/).filter(Boolean);
  const pick = (table, fallback) => parts.find(part => part in table) || fallback;
  const color = pick(LINE_COLORS, LINE_DEFAULT.color), weight = pick(LINE_WEIGHTS, LINE_DEFAULT.weight), select = pick(LINE_SELECTS, LINE_DEFAULT.select);
  return { color, weight, select, key: `${color}-${weight}-${select}` };
}

export function lineSchemeStyle({ color, weight }) {
  const c = LINE_COLORS[color], w = LINE_WEIGHTS[weight];
  return `--ln:${c.line};--la:${c.accent};--lchip:${c.chip};--ltext:${c.text};--lw-solid:${w.solid}px;--lw-dashed:${w.dashed}px;--lw-active:${w.active}px;--ldash:${w.dash};--ldash-active:${w.activeDash}`;
}

const overlapRange = (a1, a2, b1, b2, gap = 0) => Math.min(a1, a2) < Math.max(b1, b2) + gap && Math.max(a1, a2) + gap > Math.min(b1, b2);

// Routes every relationship from the right ("back") side of its cards through vertical lanes
// behind intervening siblings. Lanes are shared like a bus: a route that would run within one lane of
// an existing one joins it exactly, so common stretches become one trunk that branches off per target.
export function routeRearRelationships(boxes, edges, { clearance = 8, lane = 6, standoff = 28, minStub = 16, snap = 24, labels = new Map() } = {}) {
  const byId = new Map(boxes.map(box => [box.id, { ...box, r: box.x + box.width, b: box.y + box.height }]));
  const center = id => byId.get(id).y + byId.get(id).height / 2;
  const vertical = [], horizontal = [], all = [...byId.values()], widest = Math.max(0, ...[...labels.values()].map(size => size.w));
  const blocksV = (x, y1, y2) => {
    for (const box of all) if (x > box.x - clearance && x < box.r + clearance && overlapRange(y1, y2, box.y, box.b, clearance)) return box.r + clearance;
    for (const seg of vertical) if (seg.x !== x && Math.abs(seg.x - x) < lane && overlapRange(y1, y2, seg.y1, seg.y2, lane)) return seg.x > x ? seg.x : seg.x + lane;
    return null;
  };
  const blocksH = (y, x1, x2, skip = null) => {
    const lo = Math.min(x1, x2), hi = Math.max(x1, x2);
    for (const box of all) if (box !== skip && y > box.y - clearance && y < box.b + clearance && lo < box.r + clearance - 0.5 && hi > box.x - clearance) return true;
    for (const seg of horizontal) if ((!skip || seg.box !== skip) && seg.y !== y && Math.abs(seg.y - y) < Math.min(lane, 2.5) && overlapRange(lo, hi, seg.x1, seg.x2)) return true;
    return false;
  };
  const freeLane = (x, y1, y2, stub) => {
    for (let i = 0; i < 400; i++) {
      const next = blocksV(x, y1, y2);
      if (next !== null) { x = next > x ? next : x + 1; continue; }
      if (stub && blocksH(stub.y, stub.x + 0.5, x, stub.box)) { x += lane; continue; }
      return x;
    }
    return null;
  };
  // Preferred trunk x behind cards ending at r: mid-gap before the next column (capped at standoff) so
  // the entry/exit stubs stay readable and the trunk never hugs a card edge.
  const preferX = (r, y1, y2) => {
    const lo = Math.min(y1, y2) - clearance, hi = Math.max(y1, y2) + clearance;
    const next = Math.min(Infinity, ...all.filter(box => box.x > r && box.b > lo && box.y < hi).map(box => box.x));
    // In a narrow column gap the trunk still has to carry a chip without touching the next column.
    const x = Math.min(r + Math.min(standoff, (next - r) / 2), next - clearance, next - 3 - widest / 2);
    return Math.floor(Math.max(r + clearance, x));
  };
  const boxFree = (x, y1, y2) => !all.some(box => x > box.x - clearance && x < box.r + clearance && overlapRange(y1, y2, box.y, box.b, clearance));
  // Lanes join an existing trunk within snap distance whenever it is clear of cards, whatever the
  // endpoints, so neighbouring dashed lines merge instead of running side by side.
  const trunkLane = (r, y1, y2, stub, keep = null) => {
    const pref = preferX(r, y1, y2), min = Math.min(pref, r + minStub);
    const options = [...new Set(vertical.map(seg => seg.x))].filter(x => x >= min && Math.abs(x - pref) <= snap).sort((p, q) => Math.abs(p - pref) - Math.abs(q - pref));
    if (keep !== null && keep >= min) options.unshift(keep);
    for (const x of options) if (boxFree(x, y1, y2) && blocksV(x, y1, y2) === null && !(stub && blocksH(stub.y, stub.x + 0.5, x, stub.box))) return x;
    return freeLane(pref, y1, y2, stub);
  };
  const order = [...edges].sort((p, q) => {
    const span = e => Math.abs(center(e.source) - center(e.target)) + Math.abs(byId.get(e.source).x - byId.get(e.target).x);
    return span(p) - span(q);
  });
  const routes = new Map();
  for (const edge of order) {
    const a = byId.get(edge.source), b = byId.get(edge.target);
    // Every line uses one shared port per card: the right-middle point the hierarchy curve also leaves from.
    const pa = center(edge.source), pb = center(edge.target);
    // A labelled route must leave room for its chip somewhere on the line, clear of every card.
    const size = labels.get(edge.id), hosts = points => !size || hostsChip(simplify(points), size, all);
    let best = null;
    const consider = (points, cost) => { if (!best || cost < best.cost) best = { points, cost }; };
    for (let x0 = null, tries = 0; tries < 80; tries++) {
      const xBracket = x0 === null ? trunkLane(Math.max(a.r, b.r), pa, pb, null) : freeLane(x0, pa, pb, null);
      if (xBracket === null || blocksH(pa, a.r + 0.5, xBracket, a) || blocksH(pb, b.r + 0.5, xBracket, b)) break;
      const points = [{ x: a.r, y: pa }, { x: xBracket, y: pa }, { x: xBracket, y: pb }, { x: b.r, y: pb }], fits = hosts(points);
      consider(points, (xBracket - a.r) + (xBracket - b.r) + Math.abs(pa - pb) + (fits ? 0 : 5000));
      if (fits) break;
      x0 = xBracket + lane;
    }
    const corridors = new Set();
    for (const box of all) for (const y of [box.y - 8, box.b + 8]) for (const k of [0, -1, 1, -2, 2]) corridors.add(y + k * lane);
    const candidates = [...corridors].sort((p, q) => Math.abs(p - pb) + Math.abs(p - pa) - Math.abs(q - pb) - Math.abs(q - pa)).slice(0, 60);
    for (const yc of candidates) {
      const xa = trunkLane(a.r, pa, yc, { x: a.r, y: pa, box: a });
      const xb = xa === null ? null : trunkLane(b.r, yc, pb, { x: b.r, y: pb, box: b }, xa);
      if (xb === null || blocksH(yc, xa, xb)) continue;
      const points = [{ x: a.r, y: pa }, { x: xa, y: pa }, { x: xa, y: yc }, { x: xb, y: yc }, { x: xb, y: pb }, { x: b.r, y: pb }];
      consider(points, (xa - a.r) + (xb - b.r) + Math.abs(pa - yc) + Math.abs(yc - pb) + Math.abs(xa - xb) + 48 + (hosts(points) ? 0 : 5000));
    }
    // Cards packed against both ports (a sibling in the next column at the same height) need two
    // corridors: leave through the gap beside the source, cross on a rear trunk, enter beside the target.
    if (!best || best.cost >= 5000) {
      const near = y0 => [...corridors].sort((p, q) => Math.abs(p - y0) - Math.abs(q - y0)).slice(0, 16);
      for (const ya of near(pa)) {
        const xa = trunkLane(a.r, pa, ya, { x: a.r, y: pa, box: a });
        if (xa === null) continue;
        for (const yb of near(pb)) {
          if (yb === ya) continue;
          const xb = trunkLane(b.r, yb, pb, { x: b.r, y: pb, box: b });
          if (xb === null) continue;
          let xm = trunkLane(Math.max(xa, xb), ya, yb, null);
          for (let k = 0; xm !== null && k < 40 && (blocksH(ya, xa, xm) || blocksH(yb, xb, xm)); k++) xm = freeLane(xm + lane, ya, yb, null);
          if (xm === null || blocksH(ya, xa, xm) || blocksH(yb, xb, xm)) continue;
          const cost = (xa - a.r) + (xb - b.r) + Math.abs(pa - ya) + Math.abs(ya - yb) + Math.abs(yb - pb) + Math.abs(xm - xa) + Math.abs(xm - xb) + 96;
          if (best && cost + (best.cost >= 5000 ? 5000 : 0) >= best.cost) continue;
          const points = [{ x: a.r, y: pa }, { x: xa, y: pa }, { x: xa, y: ya }, { x: xm, y: ya }, { x: xm, y: yb }, { x: xb, y: yb }, { x: xb, y: pb }, { x: b.r, y: pb }];
          consider(points, cost + (hosts(points) ? 0 : 5000));
        }
      }
    }    if (!best) { const x = Math.max(a.r, b.r) + standoff; consider([{ x: a.r, y: pa }, { x, y: pa }, { x, y: pb }, { x: b.r, y: pb }], 0); }
    const points = simplify(best.points);
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1], q = points[i];
      if (p.x === q.x) vertical.push({ x: p.x, y1: Math.min(p.y, q.y), y2: Math.max(p.y, q.y) });
      else horizontal.push({ y: p.y, x1: Math.min(p.x, q.x), x2: Math.max(p.x, q.x), box: i === 1 ? a : i === points.length - 1 ? b : null });
    }
    routes.set(edge.id, points);
  }
  // Near-parallel trunks (whatever their endpoints) collapse onto one x: the one furthest from the cards.
  const runs = [];
  for (const points of routes.values()) for (let i = 1; i < points.length; i++) if (points[i - 1].x === points[i].x) runs.push({ points, i, x: points[i].x, y1: Math.min(points[i - 1].y, points[i].y), y2: Math.max(points[i - 1].y, points[i].y) });
  const group = runs.map((_, i) => i), root = i => group[i] === i ? i : (group[i] = root(group[i]));
  runs.forEach((p, i) => runs.forEach((q, j) => { if (j > i && Math.abs(p.x - q.x) <= snap / 2 && overlapRange(p.y1, p.y2, q.y1, q.y2, lane)) group[root(j)] = root(i); }));
  const target = new Map();
  runs.forEach((run, i) => target.set(root(i), Math.max(target.get(root(i)) ?? -Infinity, run.x)));
  runs.forEach((run, i) => {
    const x = target.get(root(i));
    if (x === run.x || !boxFree(x, run.y1, run.y2)) return;
    run.points[run.i - 1] = { ...run.points[run.i - 1], x };
    run.points[run.i] = { ...run.points[run.i], x };
  });
  return routes;
}
function simplify(points) {
  const result = [];
  for (const p of points) {
    const last = result.at(-1);
    if (last && last.x === p.x && last.y === p.y) continue;
    if (result.length > 1) {
      const a = result.at(-2);
      if ((a.x === last.x && last.x === p.x) || (a.y === last.y && last.y === p.y)) result.pop();
    }
    result.push(p);
  }
  return result;
}

// Merges rounded route paths (M/L/A commands) into one bundle: collinear straight runs are unioned and
// identical corner arcs deduplicated, so shared stretches are stroked once. Each run is drawn in the
// increasing-coordinate direction with a dash offset taken from its absolute start, keeping the dash
// phase locked to the canvas wherever runs meet.
export function bundleRelationshipPaths(ds, period = 8) {
  const runs = new Map(), arcs = new Map(), round = n => Math.round(n * 100) / 100;
  for (const d of ds) {
    const tokens = d.match(/[MLA]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
    let cur = null;
    for (let i = 0; i < tokens.length;) {
      const cmd = tokens[i++];
      if (cmd === 'M') { cur = { x: +tokens[i++], y: +tokens[i++] }; continue; }
      if (cmd === 'L') {
        const p = { x: +tokens[i++], y: +tokens[i++] };
        const vertical = Math.abs(p.x - cur.x) < 0.01, key = vertical ? `v${round(p.x)}` : `h${round(p.y)}`;
        if (vertical || Math.abs(p.y - cur.y) < 0.01) {
          const a = vertical ? cur.y : cur.x, b = vertical ? p.y : p.x;
          if (Math.abs(a - b) > 0.01) { if (!runs.has(key)) runs.set(key, []); runs.get(key).push([Math.min(a, b), Math.max(a, b)]); }
        } else arcs.set(`L${cur.x},${cur.y},${p.x},${p.y}`, `M${cur.x} ${cur.y} L${p.x} ${p.y}`);
        cur = p; continue;
      }
      if (cmd === 'A') {
        const r = +tokens[i]; i += 4;
        let sweep = +tokens[i++], from = cur, to = { x: +tokens[i++], y: +tokens[i++] };
        cur = to;
        if (from.x > to.x || (from.x === to.x && from.y > to.y)) { [from, to] = [to, from]; sweep = 1 - sweep; }
        arcs.set(`A${round(from.x)},${round(from.y)},${round(to.x)},${round(to.y)},${sweep}`, `M${from.x} ${from.y} A${r} ${r} 0 0 ${sweep} ${to.x} ${to.y}`);
      }
    }
  }
  const phase = n => round(((n % period) + period) % period);
  const result = [];
  for (const [key, list] of runs) {
    const at = Number(key.slice(1)), vertical = key[0] === 'v';
    list.sort((p, q) => p[0] - q[0]);
    const merged = [];
    for (const [lo, hi] of list) {
      const last = merged.at(-1);
      if (last && lo <= last[1] + 0.01) last[1] = Math.max(last[1], hi); else merged.push([lo, hi]);
    }
    for (const [lo, hi] of merged) result.push({ d: vertical ? `M${at} ${lo} L${at} ${hi}` : `M${lo} ${at} L${hi} ${at}`, offset: phase(lo) });
  }
  for (const d of arcs.values()) result.push({ d, offset: 0 });
  return result;
}

// Centre points along the straight parts of a route (corners excluded so a chip stays on the drawn curve).
function routeSpots(points, { corner = 9, step = 2 } = {}) {
  const spots = [];
  let total = 0, walked = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1], q = points[i], length = Math.hypot(q.x - p.x, q.y - p.y);
    for (let d = corner; d <= length - corner; d += step)
      spots.push({ x: p.x + (q.x - p.x) * d / length, y: p.y + (q.y - p.y) * d / length, vertical: Math.abs(q.x - p.x) < 1, along: Math.abs(walked + d - total / 2) });
    walked += length;
  }
  return spots;
}
const chipHitsBox = (r, box, m) => r.x - r.w / 2 < box.x + box.width + m && r.x + r.w / 2 > box.x - m && r.y - r.h / 2 < box.y + box.height + m && r.y + r.h / 2 > box.y - m;
function hostsChip(points, size, boxes, gap = 3) {
  return routeSpots(points).some(s => !boxes.some(box => chipHitsBox({ ...s, ...size }, box, gap)));
}
// Places each label centred on its own route: sample the straight parts by arc length (rounded corners
// excluded so the centre stays exactly on the drawn line), reject spots touching cards or earlier chips,
// then prefer lane segments, few crossed lines and closeness to the route's mid-length.
export function placeRelationshipChips(routes, boxes, sizes, { gap = 3, chipGap = 8, corner = 9, step = 2 } = {}) {
  const placed = [], result = new Map(), segments = [];
  for (const [id, points] of routes) for (let i = 1; i < points.length; i++) segments.push({ id, p: points[i - 1], q: points[i] });
  const hits = (r, box, m) => r.x - r.w / 2 < box.x + box.width + m && r.x + r.w / 2 > box.x - m && r.y - r.h / 2 < box.y + box.height + m && r.y + r.h / 2 > box.y - m;
  const asBox = c => ({ x: c.x - c.w / 2, y: c.y - c.h / 2, width: c.w, height: c.h });
  const covers = (r, s) => {
    const lo = { x: Math.min(s.p.x, s.q.x), y: Math.min(s.p.y, s.q.y) }, hi = { x: Math.max(s.p.x, s.q.x), y: Math.max(s.p.y, s.q.y) };
    return lo.x < r.x + r.w / 2 && hi.x > r.x - r.w / 2 && lo.y < r.y + r.h / 2 && hi.y > r.y - r.h / 2;
  };
  // Tightest routes first: fewer candidate spots, so they claim space before roomier ones.
  const order = [...routes].filter(([id]) => sizes.get(id)).map(([id, points]) => {
    const size = sizes.get(id), samples = routeSpots(points, { corner, step }).map(s => ({ ...s, w: size.w, h: size.h }));
    if (!samples.length) samples.push({ ...points[Math.floor(points.length / 2)], w: size.w, h: size.h, vertical: false, along: 0 });
    const free = samples.filter(r => !boxes.some(box => hits(r, box, gap))).length;
    return { id, samples, free };
  }).sort((a, b) => a.free - b.free);
  for (const { id, samples } of order) {
    let best = null;
    for (const r of samples) {
      const blocked = boxes.filter(box => hits(r, box, gap)).length;
      const crowd = placed.filter(other => hits(r, asBox(other), chipGap)).length;
      const crossing = segments.filter(s => s.id !== id && covers(r, s)).length;
      const score = (blocked + crowd) * 10000 + crossing * 60 + (r.vertical ? 0 : 25) + r.along / 4;
      if (!best || score < best.score) best = { ...r, score, conflicts: blocked + crowd };
    }
    placed.push(best);
    result.set(id, { x: best.x, y: best.y, w: best.w, h: best.h, ...(best.conflicts ? { conflicts: best.conflicts } : {}) });
  }
  return result;
}
// In-memory demo: four parallel siblings A–D, stacked relationships and multi-level cross links.
// trees=2 adds a second, independent root with cross-tree links (same level, different levels, shared trunk).
export function createLinesDemo(trees = 1) {
  // Deliberately uneven: 2-character names next to wrapping titles, widths 160–320px, 1–3 siblings
  // and branches 2–4 levels deep, so column edges are ragged on both sides.
  const spec = [
    ['root', 'customer', '示例客户', null, 180],
    ['a', 'business', 'A 销售', 'root', 160],
    ['b', 'business', 'B 售后服务与客户成功（续约、增购、流失预警）', 'root', 320],
    ['c', 'business', 'C 运营', 'root', 180],
    ['d', 'business', 'D 财务管理中心', 'root', 240],
    ['a1', 'service', 'A1 渠道', 'a', 160], ['a2', 'service', 'A2 大客户直销与战略伙伴拓展', 'a', 280], ['a3', 'service', 'A3 电销', 'a', 170],
    ['b1', 'service', 'B1 工单', 'b', 180], ['b2', 'service', 'B2 现场培训与上线陪跑', 'b', 250],
    ['b2a', 'issue', 'B2a 培训排期冲突，首批客户上线延期两周', 'b2', 300], ['b2b', 'solution', 'B2b 网课', 'b2', 160],
    ['c1', 'person', 'C1 张敏', 'c', 160], ['c2', 'person', 'C2 李航（运营负责人）', 'c', 220],
    ['d1', 'service', 'D1 预算', 'd', 170], ['d2', 'issue', 'D2 回款延迟：华东区三家客户超 90 天未回款', 'd', 300],
    ['d2a', 'solution', 'D2a 催收', 'd2', 160],
    ...(trees > 1 ? [
      ['t2', 'organization', '平台部', null, 170],
      ['e', 'business', 'E 数据平台（指标、数仓与实时计算一体化）', 't2', 310], ['f', 'business', 'F 支付', 't2', 160],
      ['e1', 'service', 'E1 指标仓库', 'e', 200], ['e2', 'service', 'E2 实时', 'e', 160],
      ['f1', 'service', 'F1 对账服务与差错处理', 'f', 260], ['f2', 'service', 'F2 风控', 'f', 160],
      ['f1a', 'issue', 'F1a 对账差异', 'f1', 200]
    ] : [])
  ];
  const nodes = spec.map(([id, type, title, , width], i) => ({ id: `ld-${id}`, type, title, subtitle: '', width: width || WIDTH, leftColor: '', highlighted: false, highlightColor: DEFAULT_HIGHLIGHT_COLOR, isProject: false, workPackages: [], order: i, status: '进行中', detail: '', owner: '', x: 0, y: 0, collapsed: false }));
  const edges = spec.filter(item => item[3]).map(([id, , , parent], i) => ({ id: `ldc-${id}`, source: `ld-${parent}`, target: `ld-${id}`, type: 'contains', order: i }));
  const cross = [
    ['a', 'd', 'depends'], ['a', 'd2', 'impacts'], ['a', 'c', 'supports'], ['b', 'd', 'relates'], ['a', 'b', 'covers'],
    ['a1', 'd1', 'impacts'], ['a2', 'b2b', 'supports'], ['b2a', 'c', 'resolves'], ['c1', 'a1', 'owns'], ['c2', 'd2', 'owns'],
    ['b1', 'd2', 'depends'], ['b2b', 'b2a', 'resolves'], ['a3', 'd2a', 'depends'],
    ...(trees > 1 ? [
      ['a', 'e', 'supports'], ['b', 'f', 'depends'], ['d', 'f', 'relates'],
      ['c', 'e1', 'owns'], ['e2', 'b1', 'impacts'], ['f1a', 'd2', 'resolves']
    ] : [])
  ];
  cross.forEach(([s, t, type], i) => edges.push({ id: `ldx-${i}`, source: `ld-${s}`, target: `ld-${t}`, type, order: 100 + i }));
  return { version: 1, nodes, edges };
}

// Floating switcher for the smoke demo: swaps schemes in place and mirrors them to the URL.
export function mountLineSchemePanel(host, initial, onChange, demo = null) {
  let current = initial, collapsed = false, trees = demo?.trees ?? 1;
  const panel = document.createElement('aside');
  panel.className = 'line-panel';
  panel.setAttribute('aria-label', '连线方案');
  const groups = [
    ['base', '基础', { off: '原版', on: '新版' }],
    ['color', '颜色', Object.fromEntries(Object.entries(LINE_COLORS).map(([key, c]) => [key, c.name]))],
    ['weight', '线宽', Object.fromEntries(Object.entries(LINE_WEIGHTS).map(([key, w]) => [key, w.name]))],
    ['select', '选中', { focus: '聚焦' }],
    ...(demo ? [['trees', '示例', { 1: '单树', 2: '双树' }]] : [])
  ];
  const last = { ...LINE_DEFAULT, ...(initial || {}) };
  const paint = () => {
    panel.classList.toggle('collapsed', collapsed);
    panel.querySelector('.line-panel-toggle').textContent = collapsed ? '连线方案 ▸' : '连线方案 ▾';
    for (const button of panel.querySelectorAll('[data-group]')) {
      const { group, value } = button.dataset;
      const on = group === 'trees' ? +value === trees : group === 'base' ? (value === 'on') === !!current : !!current && current[group] === value;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', on);
      if (group !== 'base' && group !== 'trees') button.disabled = !current;
    }
  };
  panel.innerHTML = `<button type="button" class="line-panel-toggle"></button><div class="line-panel-body">${groups.map(([group, label, options]) =>
    `<div class="line-panel-row"><span>${label}</span>${Object.entries(options).map(([value, text]) =>
      `<button type="button" data-group="${group}" data-value="${value}"${group === 'color' ? ` style="--sw:${LINE_COLORS[value].line}"` : ''}>${group === 'color' ? '<i></i>' : ''}${text}</button>`).join('')}</div>`).join('')}</div>`;
  panel.addEventListener('pointerdown', event => event.stopPropagation());
  panel.addEventListener('click', event => {
    event.stopPropagation();
    if (event.target.closest('.line-panel-toggle')) { collapsed = !collapsed; paint(); return; }
    const button = event.target.closest('[data-group]');
    if (!button || button.disabled) return;
    const { group, value } = button.dataset;
    if (group === 'trees') {
      trees = +value;
      const params = new URLSearchParams(location.search);
      params.set('linesDemo', value);
      history.replaceState(history.state, '', `${location.pathname}?${params}${location.hash}`);
      demo.onTrees(trees);
      paint();
      return;
    }
    if (group === 'base') current = value === 'on' ? { ...last } : null;
    else current = { ...current, [group]: value };
    if (current) { Object.assign(last, current); current.key = `${current.color}-${current.weight}-${current.select}`; }
    const params = new URLSearchParams(location.search);
    if (current) params.set('lines', current.key); else params.delete('lines');
    history.replaceState(history.state, '', `${location.pathname}?${params.toString().replace(/=(?=&|$)/g, '')}${location.hash}`);
    onChange(current);
    paint();
  });
  host.append(panel);
  paint();
  return panel;
}
