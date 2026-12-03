import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const indexSource = readFileSync(new URL('../assets/facsimile.js', import.meta.url), 'utf8');
const comparisonSource = readFileSync(new URL('../assets/facsimile-comparison.js', import.meta.url), 'utf8');
const commonJS = { exports: {} };
vm.runInNewContext(comparisonSource, { module: commonJS, URL, URLSearchParams });

function navigation({ synchronousPopstate = true, fragment = '#scan-n1' } = {}) {
  const frames = [], nativeEvents = [], windowListeners = new Map(), documentListeners = new Map();
  const emit = (type, event = {}) => {
    for (const listener of windowListeners.get(type) || []) listener({ type, ...event });
  };
  const listen = (map, type, callback) => map.set(type, [...(map.get(type) || []), callback]);
  const nodes = new Map();
  const document = {
    activeElement: null,
    getElementById: id => nodes.get(id),
    querySelectorAll: selector => selector === 'tr[data-printed]' ? rows : [],
    addEventListener: (type, callback) => listen(documentListeners, type, callback),
  };
  const node = (id, dataset = {}) => {
    const element = {
      id, dataset, classList: { toggle() {} },
      closest: () => null,
      contains(other) { return this === other; },
      matches: () => Object.hasOwn(dataset, 'printed'),
      querySelectorAll: () => [],
      focus() { document.activeElement = this; },
      scrollIntoView() {},
    };
    nodes.set(id, element);
    return element;
  };
  const rows = [node('scan-n0', { printed: 'Title page' }), node('scan-n1', { printed: '1' })];
  const card = node('card', { comparisonId: 'p-one' });
  const formListeners = new Map();
  nodes.set('page-lookup', {
    elements: { page: { value: '' } },
    addEventListener: (type, callback) => formListeners.set(type, callback),
  });
  nodes.set('page-lookup-results', { replaceChildren() {}, append() {} });
  const entries = [{ href: 'https://example.test/facsimile.html?compare=n1&passage=p-one' + fragment, state: null }];
  let position = 0;
  const location = {
    get href() { return entries[position].href; },
    get hash() { return new URL(this.href).hash; },
    get search() { return new URL(this.href).search; },
    set hash(value) {
      const url = new URL(this.href);
      url.hash = value;
      if (url.href === this.href) return;
      entries.splice(++position, entries.length, { href: url.href, state: null });
      if (synchronousPopstate) emit('popstate');
      else nativeEvents.push('popstate');
      nativeEvents.push('hashchange');
    },
  };
  const history = {
    get state() { return entries[position].state; },
    replaceState(state, _title, href) { entries[position] = { state, href }; },
    pushState(state, _title, href) { entries.splice(++position, entries.length, { state, href }); },
  };
  const state = {
    ...commonJS.exports, URL, URLSearchParams, document, location, history,
    window: { addEventListener: (type, callback) => listen(windowListeners, type, callback) },
    requestAnimationFrame: callback => frames.push(callback),
    current: null, currentTarget: '', defaultLeaf: 1,
    quotationContext: { update() {} }, latestContext: null, contextImport: null,
    title: node('comparison-title'), targetStatus: node('comparison-target-status'), notice: {},
    panel: { querySelectorAll: () => state.current === 1 ? [card] : [], scrollIntoView() {} },
    data: {
      pages: [
        { leaf: 0, passages: [], notes: [] },
        { leaf: 1, passages: [{ id: 'p-one' }], notes: [] },
      ],
    },
    render(leaf) { state.current = leaf; },
  };
  vm.createContext(state);
  vm.runInContext(indexSource, state);
  const start = comparisonSource.indexOf('  function selectTarget(');
  const end = comparisonSource.indexOf('\n  previous.addEventListener(', start);
  assert.ok(start >= 0 && end > start, 'Exercise the actual selection and navigation handlers');
  vm.runInContext(comparisonSource.slice(start, end), state);
  listen(windowListeners, 'popstate', state.restore);
  listen(windowListeners, 'hashchange', state.restore);
  const flushFrames = () => { while (frames.length) frames.shift()(); };
  const flushEvents = () => { while (nativeEvents.length) emit(nativeEvents.shift()); };
  return {
    state, rows, card, entries, history, document, flushFrames, flushEvents,
    lookup(value) {
      nodes.get('page-lookup').elements.page.value = value;
      formListeners.get('submit')({ preventDefault() {} });
    },
    click(id, fields = {}) {
      const link = { id: 'comparison-index-link', getAttribute: () => '#' + id };
      document.activeElement = link;
      const event = { button: 0, target: { closest: () => link }, defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; }, ...fields };
      for (const listener of documentListeners.get('click') || []) listener(event);
      if (!event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) location.hash = id;
      return event;
    },
    traverse(offset) {
      position += offset;
      emit('popstate');
      nativeEvents.push('hashchange');
    },
  };
}

test('a static lookup keeps focus when native popstate precedes hashchange and a comparison frame is already queued', () => {
  for (const synchronousPopstate of [true, false]) {
    const app = navigation({ synchronousPopstate });
    app.state.restore();
    app.flushFrames();
    assert.equal(app.document.activeElement, app.card);
    app.lookup('n0');
    // Chromium can schedule comparison restoration before the native hash
    // listener runs. Test both that frame and the completed event sequence.
    app.flushFrames();
    assert.equal(app.document.activeElement, app.rows[0]);
    app.flushEvents();
    app.flushFrames();
    assert.equal(app.document.activeElement, app.rows[0]);
    assert.equal(app.state.current, 0);
    assert.equal(app.state.currentTarget, '');

    app.traverse(-1);
    app.flushEvents();
    app.flushFrames();
    assert.equal(app.document.activeElement, app.card, 'Back restores the contextual comparison');
    app.rows[0].focus();
    app.traverse(1);
    app.flushEvents();
    app.flushFrames();
    assert.equal(app.document.activeElement, app.rows[0], 'Forward does not turn an index visit into a comparison');
  }
});

test('same-fragment lookup cancels delayed comparison focus while an explicit comparison can reopen that same URL', () => {
  const app = navigation();
  app.history.replaceState({ unrelated: 'preserved' }, '', app.state.location.href);
  app.state.restore();
  app.lookup('n1');
  app.flushFrames();
  assert.equal(app.document.activeElement, app.rows[1], 'A pending initial frame cannot override the later lookup');
  assert.equal(app.history.state.unrelated, 'preserved');
  const before = app.entries.length;
  app.state.navigate(1, { focus: true, passage: 'p-one' });
  app.flushFrames();
  assert.equal(app.document.activeElement, app.card);
  assert.equal(app.entries.length, before + 1, 'The same URL can represent distinct index and comparison visits');
});

test('returning to the page index from a printed-note fragment keeps the chosen index destination', () => {
  const app = navigation({ fragment: '#scan-n1-note-1' });
  app.state.restore();
  app.flushFrames();
  assert.equal(app.click('scan-n0', { ctrlKey: true }).defaultPrevented, false);
  assert.equal(app.entries.length, 1);
  app.click('scan-n1');
  app.flushEvents();
  app.flushFrames();
  assert.equal(app.document.activeElement, app.rows[1], 'A comparison return link must not refocus its contextual card');
  assert.equal(app.state.current, 1);
});
