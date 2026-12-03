import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../assets/' + name, import.meta.url), 'utf8');
const comparison = read('facsimile-comparison.js');
const commonJS = { module: { exports: {} }, URL, URLSearchParams };
vm.runInNewContext(comparison, commonJS);
const { comparisonState } = commonJS.module.exports;
// Exercise the actual lookup, restoration and deferred focus handlers while
// controlling the browser's popstate/hashchange/animation-frame ordering.
const handlers = comparison.slice(comparison.indexOf('  function selectTarget('), comparison.indexOf('  function navigate(')) +
  comparison.slice(comparison.indexOf('  function restore('), comparison.indexOf("  previous.addEventListener('click'"));

function browser() {
  const events = new Map(), navigation = [], frames = [];
  const on = (name, handler) => {
    if (!events.has(name)) events.set(name, []);
    events.get(name).push(handler);
  };
  const document = { activeElement: null, addEventListener: on };
  const node = (id, dataset = {}) => ({ id, dataset, hidden: false,
    classList: { toggle() {} }, focus() { document.activeElement = this; }, scrollIntoView() {},
    closest: () => null, matches: () => false,
    contains(other) { return this === other; },
  });
  const rows = [node('scan-n0', { printed: '' }), node('scan-n1', { printed: '1' })];
  const card = node('comparison-card', { comparisonId: 'p-one' });
  const title = node('comparison-title'), targetStatus = node('comparison-target-status');
  const input = { value: '' };
  const form = { hidden: true, elements: { page: input }, addEventListener: on };
  const results = { replaceChildren() {} };
  const nodes = new Map([...rows, card, title, targetStatus].map(item => [item.id, item]));
  nodes.set('page-lookup', form); nodes.set('page-lookup-results', results);
  document.getElementById = id => nodes.get(id);
  document.querySelectorAll = selector => selector === 'tr[data-printed]' ? rows : [];
  const original = 'https://example.test/docs/facsimile.html?compare=n1&passage=p-one#scan-n1';
  let address = new URL(original);
  const history = { state: null,
    replaceState(state, _title, value) { this.state = state; address = new URL(value); },
  };
  const change = value => {
    address = new URL(value);
    history.state = null;
    navigation.push(() => dispatch('popstate'), () => dispatch('hashchange'));
  };
  const location = {
    get href() { return address.href; },
    get search() { return address.search; },
    get hash() { return address.hash; },
    set hash(value) { const next = new URL(address); next.hash = value; change(next.href); },
  };
  const context = { document, location, history, window: { addEventListener: on }, URL, URLSearchParams,
    requestAnimationFrame: callback => frames.push(callback), comparisonState,
    current: 1, currentTarget: 'p-one', quotationContext: { update() {} }, latestContext: null,
    panel: { querySelectorAll: () => [card], scrollIntoView() {} }, title, targetStatus,
    notice: {}, defaultLeaf: 1,
    data: { pages: [{ leaf: 0, passages: [], notes: [] }, { leaf: 1, passages: [{ id: 'p-one' }], notes: [] }] },
    render(leaf) { context.current = leaf; },
  };
  const dispatch = type => { for (const handler of events.get(type) || []) handler({ type, preventDefault() {} }); };
  vm.createContext(context);
  vm.runInContext(read('facsimile.js'), context);
  vm.runInContext(handlers, context);
  on('popstate', context.restore); on('hashchange', context.restore);
  const flushFrames = () => { while (frames.length) frames.shift()(); };
  const flushNavigation = () => { while (navigation.length) navigation.shift()(); };
  return { document, rows, card, context, original, change, flushFrames, flushNavigation,
    lookup() { input.value = 'n0'; dispatch('submit'); } };
}

test('a page lookup keeps its index focus when fragment navigation emits popstate before hashchange', () => {
  const page = browser();
  page.context.restore(); page.flushFrames();
  assert.equal(page.document.activeElement, page.card);
  page.lookup();
  assert.equal(page.document.activeElement, page.rows[0]);
  page.flushNavigation(); page.flushFrames();
  assert.equal(page.context.current, 0);
  assert.equal(page.document.activeElement, page.rows[0], 'A queued comparison-status focus must not steal the explicit lookup destination');
});

test('an older comparison frame cannot steal focus before the new fragment events arrive', () => {
  const page = browser();
  page.context.restore();
  page.lookup();
  page.flushFrames();
  assert.equal(page.document.activeElement, page.rows[0]);
  page.flushNavigation(); page.flushFrames();
  assert.equal(page.document.activeElement, page.rows[0]);
});

test('contextual history navigation still focuses its selected comparison card', () => {
  const page = browser();
  page.change('https://example.test/docs/facsimile.html?compare=n0#scan-n0');
  page.flushNavigation(); page.flushFrames();
  page.document.activeElement = { id: 'comparison-page' };
  page.change(page.original);
  page.flushNavigation(); page.flushFrames();
  assert.equal(page.context.current, 1);
  assert.equal(page.document.activeElement, page.card, 'History restoration must not be suppressed along with explicit index lookups');
});
