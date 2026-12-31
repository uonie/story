// Story relationship lines: rear (right-side) routing, shared dashed trunks and on-path label chips.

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
    }
    // Every candidate above comes from local lane searches; anything that still crosses a card (or none
    // found) falls back to a full obstacle-aware search, so a line never runs under a node.
    if (!best || routeHitsBoxes(best.points, all, a, b)) best = { points: gridRoute(all, a, b, pa, pb, { clearance, standoff }) ?? best?.points ?? outerDetour(all, a, b, pa, pb) };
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
  const owners = new Map([...routes].map(([id, points]) => [points, edges.find(e => e.id === id)]));
  runs.forEach((run, i) => {
    const x = target.get(root(i));
    if (x === run.x || !boxFree(x, run.y1, run.y2)) return;
    const before = [run.points[run.i - 1], run.points[run.i]], edge = owners.get(run.points);
    run.points[run.i - 1] = { ...run.points[run.i - 1], x };
    run.points[run.i] = { ...run.points[run.i], x };
    // Moving a trunk stretches its neighbouring horizontals; undo the move if they now cross a card.
    if (routeHitsBoxes(run.points, all, byId.get(edge.source), byId.get(edge.target))) [run.points[run.i - 1], run.points[run.i]] = before;
  });
  return routes;
}
// True when any segment of the route enters a card other than its endpoints (or doubles back through them).
function routeHitsBoxes(points, boxes, a, b) {
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1], q = points[i];
    const lo = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, hi = { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) };
    for (const box of boxes) {
      const r = box.x + box.width, bottom = box.y + box.height;
      if (hi.x > box.x && lo.x < r && hi.y > box.y && lo.y < bottom) return true;
      if ((box === a || box === b) && lo.x < r - 0.5 && hi.x > box.x && hi.y >= box.y && lo.y <= bottom && i !== 1 && i !== points.length - 1) return true;
    }
  }
  return false;
}
// Collision report used as a production assertion: every segment of every route versus every card that
// is not one of that route's endpoints.
export function relationshipCollisions(routes, boxes, edges) {
  const out = [], byEdge = new Map(edges.map(e => [e.id, e]));
  for (const [id, points] of routes) {
    const edge = byEdge.get(id);
    if (!edge || !points) continue;
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1], q = points[i];
      const lo = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, hi = { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) };
      for (const box of boxes) {
        if (box.id === edge.source || box.id === edge.target) continue;
        if (hi.x > box.x && lo.x < box.x + box.width && hi.y > box.y && lo.y < box.y + box.height) out.push({ edge: id, node: box.id, segment: [p, q] });
      }
    }
  }
  return out;
}
// Last resort: leave right, climb above (or drop below) every card, return along the outer right edge.
function outerDetour(boxes, a, b, pa, pb) {
  const x = Math.max(...boxes.map(box => box.r)) + 32;
  return [{ x: a.r, y: pa }, { x, y: pa }, { x, y: pb }, { x: b.r, y: pb }];
}
// Obstacle-aware orthogonal search (Dijkstra over a sparse grid of card-edge offsets). Leaves the source
// rightwards, enters the target from the right, never enters a card, and prefers few bends and short runs.
function gridRoute(boxes, a, b, pa, pb, { clearance = 8, standoff = 28, bend = 40 } = {}) {
  const pad = clearance + 4, margin = clearance - 1;
  const minY = Math.min(...boxes.map(box => box.y)), maxY = Math.max(...boxes.map(box => box.b)), maxR = Math.max(...boxes.map(box => box.r));
  const xs = new Set([a.r, b.r, maxR + 32]), ys = new Set([pa, pb, minY - 24, maxY + 24]);
  for (const box of boxes) {
    xs.add(box.x - pad); xs.add(box.r + pad); xs.add(box.r + standoff);
    ys.add(box.y - pad); ys.add(box.b + pad);
  }
  const X = [...xs].sort((p, q) => p - q), Y = [...ys].sort((p, q) => p - q);
  const inside = (x, y) => boxes.some(box => { const m = box === a || box === b ? 0 : margin; return x > box.x - m && x < box.r + m && y > box.y - m && y < box.b + m; });
  const start = [X.indexOf(a.r), Y.indexOf(pa)], goal = [X.indexOf(b.r), Y.indexOf(pb)];
  const isPort = (i, j) => (i === start[0] && j === start[1]) || (i === goal[0] && j === goal[1]);
  // A segment is clear when no card (inflated by margin) overlaps it; the endpoint cards only count strictly.
  const clear = (x1, y1, x2, y2) => {
    const lo = { x: Math.min(x1, x2), y: Math.min(y1, y2) }, hi = { x: Math.max(x1, x2), y: Math.max(y1, y2) };
    return !boxes.some(box => {
      const m = box === a || box === b ? 0 : margin;
      return hi.x > box.x - m && lo.x < box.r + m && hi.y > box.y - m && lo.y < box.b + m;
    });
  };
  const W = X.length, dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const key = (i, j, d) => (j * W + i) * 4 + d, dist = new Map(), prev = new Map(), heap = [];
  const push = (c, k) => { heap.push([c, k]); let n = heap.length - 1; while (n > 0) { const p = (n - 1) >> 1; if (heap[p][0] <= heap[n][0]) break; [heap[p], heap[n]] = [heap[n], heap[p]]; n = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let n = 0; for (;;) { const l = 2 * n + 1, r = l + 1; let m = n; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === n) break; [heap[m], heap[n]] = [heap[n], heap[m]]; n = m; } } return top; };
  const first = key(start[0], start[1], 0);
  dist.set(first, 0); push(0, first);
  while (heap.length) {
    const [cost, k] = pop();
    if (cost > dist.get(k)) continue;
    const d = k % 4, cell = (k - d) / 4, i = cell % W, j = (cell - i) / W;
    if (i === goal[0] && j === goal[1] && d === 1) {
      const path = [];
      for (let c = k; c !== undefined; c = prev.get(c)) { const cc = (c - (c % 4)) / 4; path.push({ x: X[cc % W], y: Y[(cc - (cc % W)) / W] }); }
      return simplify(path.reverse());
    }
    for (let nd = 0; nd < 4; nd++) {
      if (i === start[0] && j === start[1] && nd !== 0) continue;
      if (nd === (d ^ 1) && cost > 0) continue;
      const ni = i + dirs[nd][0], nj = j + dirs[nd][1];
      if (ni < 0 || nj < 0 || ni >= W || nj >= Y.length) continue;
      if (!isPort(ni, nj) && inside(X[ni], Y[nj])) continue;
      if (!clear(X[i], Y[j], X[ni], Y[nj])) continue;
      if (ni === goal[0] && nj === goal[1] && nd !== 1) continue;
      const nk = key(ni, nj, nd), nc = cost + Math.abs(X[ni] - X[i]) + Math.abs(Y[nj] - Y[j]) + (nd === d ? 0 : bend);
      if (nc < (dist.get(nk) ?? Infinity)) { dist.set(nk, nc); prev.set(nk, k); push(nc, nk); }
    }
  }
  return null;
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
