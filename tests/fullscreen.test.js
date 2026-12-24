import test from 'node:test';
import assert from 'node:assert/strict';
import { createFullscreen, FULLSCREEN_CLASS } from '../src/fullscreen.js';

function stubDocument({ api = true, reject = false } = {}) {
  const handlers = {}, classes = new Set();
  const doc = {
    fullscreenElement: null, requests: 0, exits: 0,
    addEventListener: (type, fn) => { (handlers[type] ||= []).push(fn); },
    fire(type, event = {}) { for (const fn of handlers[type] || []) fn(event); },
    documentElement: { classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); }, has: name => classes.has(name) } },
  };
  if (api) {
    doc.documentElement.requestFullscreen = function () {
      doc.requests++;
      if (reject) return Promise.reject(new Error('denied'));
      doc.fullscreenElement = this; doc.fire('fullscreenchange'); return Promise.resolve();
    };
    doc.exitFullscreen = () => { doc.exits++; doc.fullscreenElement = null; doc.fire('fullscreenchange'); return Promise.resolve(); };
  }
  return doc;
}

test('fullscreen uses the API on the page root and follows the browser exit', () => {
  const doc = stubDocument(), fullscreen = createFullscreen(doc), seen = [];
  fullscreen.onChange(on => seen.push(on));
  fullscreen.toggle();
  assert.equal(doc.requests, 1);
  assert.equal(fullscreen.isNative(), true);
  assert.equal(doc.documentElement.classList.has(FULLSCREEN_CLASS), true);
  doc.fullscreenElement = null; doc.fire('fullscreenchange');
  assert.equal(fullscreen.isActive(), false);
  assert.equal(doc.documentElement.classList.has(FULLSCREEN_CLASS), false);
  fullscreen.toggle(); fullscreen.toggle();
  assert.equal(doc.exits, 1);
  assert.deepEqual(seen, [true, false, true, false]);
});

test('without the API or when it is refused the page still fills the window and Esc leaves it', async () => {
  for (const doc of [stubDocument({ api: false }), stubDocument({ reject: true })]) {
    const fullscreen = createFullscreen(doc);
    fullscreen.enter();
    await Promise.resolve();
    assert.equal(fullscreen.isActive(), true);
    assert.equal(fullscreen.isNative(), false);
    assert.equal(doc.documentElement.classList.has(FULLSCREEN_CLASS), true);
    doc.fire('keydown', { key: 'Escape', defaultPrevented: true, preventDefault() {} });
    assert.equal(fullscreen.isActive(), true, 'an Escape already handled by an editor or menu does not leave');
    let prevented = false;
    doc.fire('keydown', { key: 'Escape', defaultPrevented: false, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(fullscreen.isActive(), false);
    assert.equal(doc.documentElement.classList.has(FULLSCREEN_CLASS), false);
  }
});
