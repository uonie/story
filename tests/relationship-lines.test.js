import test from 'node:test';
import assert from 'node:assert/strict';
import { bundleRelationshipPaths, routeRearRelationships, placeRelationshipChips, relationshipCollisions } from '../src/relationship-lines.js';

const boxes = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, x: 336, y: 90 + i * 96, width: 224, height: 32 }));

test('rear routes leave from the right side and share one trunk lane for stacked spans', () => {
  const routes = routeRearRelationships(boxes, [
    { id: 'ad', source: 'a', target: 'd' }, { id: 'ac', source: 'a', target: 'c' }, { id: 'ab', source: 'a', target: 'b' }
  ]);
  const lane = id => Math.max(...routes.get(id).map(point => point.x));
  for (const points of routes.values()) {
    assert.equal(points[0].x, 560);
    assert.equal(points.at(-1).x, 560);
    assert.ok(points.every(point => point.x >= 560), 'never crosses in front of the cards');
  }
  assert.ok(lane('ab') === lane('ac') && lane('ac') === lane('ad'), 'stacked spans ride one shared trunk');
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
  assert.equal(new Set(lanes).size, 1, 'lines into the same card merge into one trunk');
});

test('lines with different endpoints merge onto one trunk standing off the cards', () => {
  const children = [{ id: 'k', x: 602, y: 90, width: 224, height: 32 }];
  const routes = routeRearRelationships([...boxes, ...children], [
    { id: 'ab', source: 'a', target: 'b' }, { id: 'cd', source: 'c', target: 'd' }, { id: 'bd', source: 'b', target: 'd' }
  ], { labelWidths: { ab: 50, cd: 50, bd: 50 } });
  const trunks = [...routes.values()].map(points => points.find((point, i) => i && point.x === points[i - 1].x).x);
  assert.equal(new Set(trunks).size, 1, 'different endpoints share one trunk');
  assert.ok(trunks[0] - 560 >= 12, 'trunk keeps a readable stub off the cards');
  assert.ok(602 - trunks[0] >= 8, 'trunk stays clear of the child column');
});

test('routes between cards packed against next-column neighbours detour around every card', () => {
  const boxes = [
    { id: 'a', x: 0, y: 0, width: 100, height: 32 }, { id: 'a2', x: 142, y: 0, width: 100, height: 32 },
    { id: 'mid', x: 0, y: 60, width: 260, height: 32 },
    { id: 'd', x: 0, y: 120, width: 100, height: 32 }, { id: 'd2', x: 142, y: 120, width: 100, height: 32 }
  ];
  const points = routeRearRelationships(boxes, [{ id: 'x', source: 'a', target: 'd' }]).get('x');
  assert.deepEqual([points[0], points.at(-1)], [{ x: 100, y: 16 }, { x: 100, y: 136 }]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1], q = points[i];
    for (const box of boxes) {
      const crosses = Math.min(p.x, q.x) < box.x + box.width - 1 && Math.max(p.x, q.x) > box.x + 1 && Math.min(p.y, q.y) < box.y + box.height - 1 && Math.max(p.y, q.y) > box.y + 1;
      assert.ok(!crosses, `segment ${i} crosses ${box.id}`);
    }
  }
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

test('bundled paths draw shared runs once with a canvas-locked dash phase', () => {
  const runs = bundleRelationshipPaths(['M0 0 L0 10 L0 30', 'M0 5 L0 20', 'M3 0 L9 0'], 8);
  assert.deepEqual(runs.map(r => r.d), ['M0 0 L0 30', 'M3 0 L9 0']);
  assert.deepEqual(runs.map(r => r.offset), [0, 3]);
});

test('relationshipCollisions reports segments that pass under unrelated cards', () => {
  const cards = [{ id: 's', x: 0, y: 0, width: 100, height: 30 }, { id: 't', x: 0, y: 200, width: 100, height: 30 }, { id: 'm', x: 110, y: 90, width: 100, height: 30 }];
  const edges = [{ id: 'st', source: 's', target: 't' }];
  const under = new Map([['st', [{ x: 100, y: 15 }, { x: 150, y: 15 }, { x: 150, y: 215 }, { x: 100, y: 215 }]]]);
  assert.deepEqual(relationshipCollisions(under, cards, edges).map(({ edge, node }) => [edge, node]), [['st', 'm']]);
  assert.deepEqual(relationshipCollisions(routeRearRelationships(cards, edges), cards, edges), []);
});

test('rear routes never run underneath unrelated cards in dense ragged layouts', () => {
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let trial = 0; trial < 200; trial++) {
    const cards = [];
    for (let col = 0, id = 0; col < 6; col++) {
      for (let k = 0, y = 0, n = 3 + Math.floor(rnd() * 8); k < n; k++) {
        const height = 40 + Math.floor(rnd() * 70), width = 120 + Math.floor(rnd() * 80);
        y += 6 + Math.floor(rnd() * 30);
        cards.push({ id: `n${id++}`, x: col * 240, y, width, height });
        y += height;
      }
    }
    const edges = [];
    for (let k = 0; k < 4; k++) {
      const a = cards[Math.floor(rnd() * cards.length)], b = cards[Math.floor(rnd() * cards.length)];
      if (a !== b) edges.push({ id: `e${k}`, source: a.id, target: b.id });
    }
    const routes = routeRearRelationships(cards, edges, { labels: new Map(edges.map(e => [e.id, { w: 30, h: 16 }])) });
    assert.deepEqual(relationshipCollisions(routes, cards, edges), [], `trial ${trial}`);
    for (const edge of edges) {
      const points = routes.get(edge.id), source = cards.find(c => c.id === edge.source), target = cards.find(c => c.id === edge.target);
      assert.equal(points[0].x, source.x + source.width);
      assert.equal(points.at(-1).x, target.x + target.width);
    }
  }
});