// Smoke prototype for Story relationship lines, enabled only with ?lines=.
import { WIDTH, DEFAULT_HIGHLIGHT_COLOR } from './model.js';

export const LINE_COLORS = {
  sage: { name: '鼠尾草绿', line: '#A3BCAD', accent: '#2F7A57', chip: '#EDF2EE', text: '#566B5F' },
  slate: { name: '雾蓝灰', line: '#AAB9CE', accent: '#2563EB', chip: '#EDF1F6', text: '#56637A' },
  stone: { name: '暖石灰', line: '#BDB5AA', accent: '#A0662A', chip: '#F2EFEB', text: '#6A6157' },
  teal: { name: '湖青', line: '#98C4C1', accent: '#0E8481', chip: '#E9F3F2', text: '#4B6D6B' },
  lilac: { name: '淡紫', line: '#BAB2D8', accent: '#6A57CF', chip: '#F0EEF8', text: '#615B82' }
};
export const LINE_WEIGHTS = {
  fine: { name: '细', solid: 1, dashed: 1, dash: '3 3', active: 2, activeDash: '5 3' },
  regular: { name: '常规', solid: 1.5, dashed: 1.5, dash: '4 4', active: 2.75, activeDash: '6 4' },
  bold: { name: '粗', solid: 2, dashed: 2, dash: '5 4', active: 3.5, activeDash: '7 5' }
};
export const LINE_SELECTS = {
  accent: '强调：关联线变主色加粗，标签变色',
  focus: '聚焦：强调 + 其余连线和标签淡出',
  glow: '光晕：强调 + 浅色光带衬底'
};

export function parseLineScheme(search) {
  const raw = new URLSearchParams(search).get('lines');
  if (raw === null || raw === '0' || raw === 'off') return null;
  const parts = raw.split(/[-_,.]/).filter(Boolean);
  const pick = (table, fallback) => parts.find(part => part in table) || fallback;
  const color = pick(LINE_COLORS, 'sage'), weight = pick(LINE_WEIGHTS, 'regular'), select = pick(LINE_SELECTS, 'focus');
  return { color, weight, select, key: `${color}-${weight}-${select}` };
}

export function lineSchemeStyle({ color, weight }) {
  const c = LINE_COLORS[color], w = LINE_WEIGHTS[weight];
  return `--ln:${c.line};--la:${c.accent};--lchip:${c.chip};--ltext:${c.text};--lw-solid:${w.solid}px;--lw-dashed:${w.dashed}px;--lw-active:${w.active}px;--ldash:${w.dash};--ldash-active:${w.activeDash}`;
}

const overlapRange = (a1, a2, b1, b2, gap = 0) => Math.min(a1, a2) < Math.max(b1, b2) + gap && Math.max(a1, a2) + gap > Math.min(b1, b2);

// Routes every relationship from the right ("back") side of its cards through vertical lanes
// behind intervening siblings. Each lane is reserved so later routes run beside, not on top of it.
export function routeRearRelationships(boxes, edges, { clearance = 8, lane = 6 } = {}) {
  const byId = new Map(boxes.map(box => [box.id, { ...box, r: box.x + box.width, b: box.y + box.height }]));
  const ends = new Map([...byId.keys()].map(id => [id, []])), ports = new Map();
  const center = id => byId.get(id).y + byId.get(id).height / 2;
  for (const edge of edges) {
    ends.get(edge.source).push({ edge, end: 'source', other: center(edge.target) });
    ends.get(edge.target).push({ edge, end: 'target', other: center(edge.source) });
  }
  for (const [id, list] of ends) {
    if (!list.length) continue;
    const box = byId.get(id), mid = box.y + box.height / 2, slots = [];
    // Keep the right-middle free for the containment curve to children.
    if (box.height >= 64) {
      for (let y = box.y + 12; y < mid - 8 && slots.length < list.length; y += 7) slots.push(y);
      for (let y = mid + 9; y < box.b - 7 && slots.length < list.length; y += 7) slots.push(y);
    }
    if (slots.length < list.length) {
      // Compact cards: keep the middle free for the hierarchy line and fan ports above/below it.
      slots.length = 0;
      for (let k = 0; slots.length < list.length && k < 8; k++) for (const s of [-1, 1]) {
        const y = mid + s * (6 + k * 4);
        if (y >= box.y + 3 && y <= box.b - 3 && slots.length < list.length) slots.push(y);
      }
      for (let i = 0; slots.length < list.length; i++) slots.push(box.y + 3 + i * 2);
    }
    slots.sort((a, b) => a - b);
    list.sort((a, b) => ((a.other > mid) - (b.other > mid)) || b.other - a.other).forEach((item, i) => ports.set(`${item.edge.id}:${item.end}`, slots[i]));
  }
  const vertical = [], horizontal = [], all = [...byId.values()];
  const blocksV = (x, y1, y2) => {
    for (const box of all) if (x > box.x - clearance && x < box.r + clearance && overlapRange(y1, y2, box.y, box.b, clearance)) return box.r + clearance;
    for (const seg of vertical) if (Math.abs(seg.x - x) < lane && overlapRange(y1, y2, seg.y1, seg.y2, lane)) return seg.x + lane;
    return null;
  };
  const blocksH = (y, x1, x2, skip = null) => {
    const lo = Math.min(x1, x2), hi = Math.max(x1, x2);
    for (const box of all) if (box !== skip && y > box.y - clearance && y < box.b + clearance && lo < box.r + clearance - 0.5 && hi > box.x - clearance) return true;
    for (const seg of horizontal) if (Math.abs(seg.y - y) < Math.min(lane, 2.5) && overlapRange(lo, hi, seg.x1, seg.x2)) return true;
    return false;
  };
  const freeLane = (x, y1, y2, stub) => {
    for (let i = 0; i < 400; i++) {
      const next = blocksV(x, y1, y2);
      if (next !== null) { x = Math.max(next, x + 1); continue; }
      if (stub && blocksH(stub.y, stub.x + 0.5, x, stub.box)) { x += lane; continue; }
      return x;
    }
    return null;
  };
  const order = [...edges].sort((p, q) => {
    const span = e => Math.abs(center(e.source) - center(e.target)) + Math.abs(byId.get(e.source).x - byId.get(e.target).x);
    return span(p) - span(q);
  });
  const routes = new Map();
  for (const edge of order) {
    const a = byId.get(edge.source), b = byId.get(edge.target);
    const pa = ports.get(`${edge.id}:source`), pb = ports.get(`${edge.id}:target`);
    let best = null;
    const consider = (points, cost) => { if (!best || cost < best.cost) best = { points, cost }; };
    const xBracket = freeLane(Math.max(a.r, b.r) + clearance, pa, pb, null);
    if (xBracket !== null && !blocksH(pa, a.r + 0.5, xBracket, a) && !blocksH(pb, b.r + 0.5, xBracket, b))
      consider([{ x: a.r, y: pa }, { x: xBracket, y: pa }, { x: xBracket, y: pb }, { x: b.r, y: pb }], (xBracket - a.r) + (xBracket - b.r) + Math.abs(pa - pb));
    const corridors = new Set();
    for (const box of all) for (const y of [box.y - 8, box.b + 8]) for (const k of [0, -1, 1, -2, 2]) corridors.add(y + k * lane);
    const candidates = [...corridors].sort((p, q) => Math.abs(p - pb) + Math.abs(p - pa) - Math.abs(q - pb) - Math.abs(q - pa)).slice(0, 60);
    for (const yc of candidates) {
      const xa = freeLane(a.r + clearance, pa, yc, { x: a.r, y: pa, box: a });
      const xb = xa === null ? null : freeLane(b.r + clearance, yc, pb, { x: b.r, y: pb, box: b });
      if (xb === null || blocksH(yc, xa, xb)) continue;
      consider([{ x: a.r, y: pa }, { x: xa, y: pa }, { x: xa, y: yc }, { x: xb, y: yc }, { x: xb, y: pb }, { x: b.r, y: pb }],
        (xa - a.r) + (xb - b.r) + Math.abs(pa - yc) + Math.abs(yc - pb) + Math.abs(xa - xb) + 48);
    }
    if (!best) consider([{ x: a.r, y: pa }, { x: Math.max(a.r, b.r) + clearance, y: pa }, { x: Math.max(a.r, b.r) + clearance, y: pb }, { x: b.r, y: pb }], 0);
    const points = simplify(best.points);
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1], q = points[i];
      if (p.x === q.x) vertical.push({ x: p.x, y1: Math.min(p.y, q.y), y2: Math.max(p.y, q.y) });
      else horizontal.push({ y: p.y, x1: Math.min(p.x, q.x), x2: Math.max(p.x, q.x) });
    }
    routes.set(edge.id, points);
  }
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

// Greedy label placement along each route: avoid cards and earlier chips, prefer spots not covering other lines.
export function placeRelationshipChips(routes, boxes, sizes) {
  const placed = [], result = new Map(), segments = [];
  for (const [id, points] of routes) for (let i = 1; i < points.length; i++) segments.push({ id, p: points[i - 1], q: points[i] });
  const hits = (r, box, m = 3) => r.x - r.w / 2 < box.x + box.width + m && r.x + r.w / 2 > box.x - m && r.y - r.h / 2 < box.y + box.height + m && r.y + r.h / 2 > box.y - m;
  const covers = (r, s) => {
    const lo = { x: Math.min(s.p.x, s.q.x), y: Math.min(s.p.y, s.q.y) }, hi = { x: Math.max(s.p.x, s.q.x), y: Math.max(s.p.y, s.q.y) };
    return lo.x < r.x + r.w / 2 && hi.x > r.x - r.w / 2 && lo.y < r.y + r.h / 2 && hi.y > r.y - r.h / 2;
  };
  for (const [id, points] of routes) {
    const size = sizes.get(id);
    if (!size) continue;
    let best = null;
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1], q = points[i], length = Math.hypot(q.x - p.x, q.y - p.y);
      const vertical = Math.abs(q.x - p.x) < 1, shifts = vertical ? [0, size.w / 2 + 3] : [0, -size.h / 2 - 3, size.h / 2 + 3];
      for (const t of [.5, .35, .65, .2, .8, .1, .9]) for (const shift of shifts) {
        const r = { x: p.x + (q.x - p.x) * t + (vertical ? shift : 0), y: p.y + (q.y - p.y) * t + (vertical ? 0 : shift), w: size.w, h: size.h };
        const blocked = boxes.some(box => hits(r, box)) ? 1 : 0;
        const crowd = placed.filter(other => hits(r, { x: other.x - other.w / 2, y: other.y - other.h / 2, width: other.w, height: other.h }, 2)).length;
        const crossing = segments.filter(s => s.id !== id && covers(r, s)).length;
        const score = blocked * 5000 + crowd * 1000 + crossing * 30 + (shift ? 8 : 0) + Math.abs(t - .5) * 20 - Math.min(length, 200) / 10;
        if (!best || score < best.score) best = { ...r, score };
      }
    }
    if (best) { placed.push(best); result.set(id, { x: best.x, y: best.y, w: best.w, h: best.h }); }
  }
  return result;
}

// In-memory demo: four parallel siblings A–D, stacked relationships and multi-level cross links.
export function createLinesDemo() {
  const spec = [
    ['root', 'customer', '示例客户 · 连线 Smoke', null],
    ['a', 'business', 'A 销售业务', 'root'], ['b', 'business', 'B 售后服务', 'root'], ['c', 'business', 'C 运营中心', 'root'], ['d', 'business', 'D 财务管理', 'root'],
    ['a1', 'service', 'A1 渠道分销', 'a'], ['a2', 'service', 'A2 大客户直销', 'a'],
    ['b1', 'service', 'B1 工单受理', 'b'], ['b2', 'service', 'B2 现场培训', 'b'],
    ['b2a', 'issue', 'B2a 培训排期冲突', 'b2'], ['b2b', 'solution', 'B2b 线上课程', 'b2'],
    ['c1', 'person', 'C1 张敏', 'c'], ['c2', 'person', 'C2 李航', 'c'],
    ['d1', 'service', 'D1 预算审批', 'd'], ['d2', 'issue', 'D2 回款延迟', 'd']
  ];
  const nodes = spec.map(([id, type, title], i) => ({ id: `ld-${id}`, type, title, subtitle: '', width: WIDTH, leftColor: '', highlighted: false, highlightColor: DEFAULT_HIGHLIGHT_COLOR, isProject: false, workPackages: [], order: i, status: '进行中', detail: '', owner: '', x: 0, y: 0, collapsed: false }));
  const edges = spec.filter(item => item[3]).map(([id, , , parent], i) => ({ id: `ldc-${id}`, source: `ld-${parent}`, target: `ld-${id}`, type: 'contains', order: i }));
  const cross = [
    ['a', 'd', 'depends'], ['a', 'd2', 'impacts'], ['a', 'c', 'supports'], ['b', 'd', 'relates'], ['a', 'b', 'covers'],
    ['a1', 'd1', 'impacts'], ['a2', 'b2b', 'supports'], ['b2a', 'c', 'resolves'], ['c1', 'a1', 'owns'], ['c2', 'd2', 'owns'],
    ['b1', 'd2', 'depends'], ['b2b', 'b2a', 'resolves']
  ];
  cross.forEach(([s, t, type], i) => edges.push({ id: `ldx-${i}`, source: `ld-${s}`, target: `ld-${t}`, type, order: 100 + i }));
  return { version: 1, nodes, edges };
}

// Floating switcher for the smoke demo: swaps schemes in place and mirrors them to the URL.
export function mountLineSchemePanel(host, initial, onChange) {
  let current = initial, collapsed = false;
  const panel = document.createElement('aside');
  panel.className = 'line-panel';
  panel.setAttribute('aria-label', '连线方案');
  const groups = [
    ['base', '基础', { off: '原版', on: '新版' }],
    ['color', '颜色', Object.fromEntries(Object.entries(LINE_COLORS).map(([key, c]) => [key, c.name]))],
    ['weight', '线宽', Object.fromEntries(Object.entries(LINE_WEIGHTS).map(([key, w]) => [key, w.name]))],
    ['select', '选中', { accent: '强调', focus: '聚焦', glow: '光晕' }]
  ];
  const last = { color: 'sage', weight: 'regular', select: 'focus', ...(initial || {}) };
  const paint = () => {
    panel.classList.toggle('collapsed', collapsed);
    panel.querySelector('.line-panel-toggle').textContent = collapsed ? '连线方案 ▸' : '连线方案 ▾';
    for (const button of panel.querySelectorAll('[data-group]')) {
      const { group, value } = button.dataset;
      const on = group === 'base' ? (value === 'on') === !!current : !!current && current[group] === value;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', on);
      if (group !== 'base') button.disabled = !current;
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
