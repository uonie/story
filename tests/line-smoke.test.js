import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLineScheme, routeRearRelationships, placeRelationshipChips } from '../src/line-smoke.js';

const boxes = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, x: 336, y: 90 + i * 96, width: 224, height: 32 }));

test('parseLineScheme falls back to defaults and ignores unknown parts', () => {
  assert.equal(parseLineScheme(''), null);
  assert.deepEqual(parseLineScheme('?lines=1'), { color: 'sage', weight: 'regular', select: 'focus', key: 'sage-regular-focus' });
  assert.deepEqual(parseLineScheme('?lines=slate-bold-glow'), { color: 'slate', weight: 'bold', select: 'glow', key: 'slate-bold-glow' });
});

test('rear routes leave from the right side and nest stacked spans on separate lanes', () => {
  const routes = routeRearRelationships(boxes, [
    { id: 'ad', source: 'a', target: 'd' }, { id: 'ac', source: 'a', target: 'c' }, { id: 'ab', source: 'a', target: 'b' }
  ]);
  const lane = id => Math.max(...routes.get(id).map(point => point.x));
  for (const points of routes.values()) {
    assert.equal(points[0].x, 560);
    assert.equal(points.at(-1).x, 560);
    assert.ok(points.every(point => point.x >= 560), 'never crosses in front of the cards');
  }
  assert.ok(lane('ab') < lane('ac') && lane('ac') < lane('ad'), 'longer spans run further behind');
});

test('all routes touching a card share its right-middle port', () => {
  const routes = routeRearRelationships(boxes, [
    { id: 'ad', source: 'a', target: 'd' }, { id: 'ac', source: 'a', target: 'c' }, { id: 'bd', source: 'b', target: 'd' }, { id: 'cd', source: 'c', target: 'd' }
  ]);
  const mid = id => { const box = boxes.find(b => b.id === id); return { x: box.x + box.width, y: box.y + box.height / 2 }; };
  assert.deepEqual(routes.get('ad')[0], mid('a'));
  assert.deepEqual(routes.get('ac')[0], mid('a'));
  for (const id of ['ad', 'bd', 'cd']) assert.deepEqual(routes.get(id).at(-1), mid('d'));
  const lanes = ['ad', 'bd', 'cd'].map(id => routes.get(id).at(-2).x);
  assert.equal(new Set(lanes).size, 3, 'lines fan out onto separate lanes after the shared port');
});

test('relationship chips avoid cards and each other', () => {
  const routes = routeRearRelationships(boxes, [
    { id: 'ad', source: 'a', target: 'd' }, { id: 'ac', source: 'a', target: 'c' }, { id: 'ab', source: 'a', target: 'b' }
  ]);
  const chips = [...placeRelationshipChips(routes, boxes, new Map([...routes.keys()].map(id => [id, { w: 34, h: 16 }]))).values()];
  assert.equal(chips.length, 3);
  const overlap = (a, b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;
  chips.forEach((chip, i) => chips.slice(i + 1).forEach(other => assert.ok(!overlap(chip, other))));
  for (const chip of chips) for (const box of boxes) assert.ok(!overlap(chip, { x: box.x + box.width / 2, y: box.y + box.height / 2, w: box.width, h: box.height }));
});

test('relationship chips sit on their own route with a gap between chips', () => {
  const routes = routeRearRelationships(boxes, [
    { id: 'ad', source: 'a', target: 'd' }, { id: 'bd', source: 'b', target: 'd' }, { id: 'cd', source: 'c', target: 'd' }, { id: 'ac', source: 'a', target: 'c' }
  ]);
  const chips = placeRelationshipChips(routes, boxes, new Map([...routes.keys()].map(id => [id, { w: 40, h: 16 }])));
  const onSegment = (c, p, q) => {
    const dx = q.x - p.x, dy = q.y - p.y, t = Math.max(0, Math.min(1, ((c.x - p.x) * dx + (c.y - p.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(c.x - p.x - dx * t, c.y - p.y - dy * t);
  };
  for (const [id, chip] of chips) {
    const points = routes.get(id);
    assert.ok(Math.min(...points.slice(1).map((q, i) => onSegment(chip, points[i], q))) < 1, `${id} centred on its line`);
    assert.equal(chip.conflicts, undefined);
  }
  const list = [...chips.values()];
  list.forEach((a, i) => list.slice(i + 1).forEach(b => assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 + 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2 + 2)));
});
