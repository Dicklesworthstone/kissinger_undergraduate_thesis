import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { decodeQuotation, parseSelector, readerReturnURL, verifyQuotation, mountQuotationContext } from '../assets/facsimile-quotation-context.js';

const context = { module: { exports: {} }, URL, URLSearchParams };
vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
vm.runInNewContext(readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8'), context);
const { sharedSelector, comparisonPath } = context.module.exports;
const base = 'https://example.test/edition/facsimile.html';
const part = (anchor, text, start = 0, length = text.length - start) => ({ anchor, start,
  exact: text.slice(start, start + length), prefix: text.slice(Math.max(0, start - 32), start),
  suffix: text.slice(start + length, start + length + 32) });

function snapshot(entries) {
  const blocks = new Map(), ordered = [];
  for (const [id, text] of entries) {
    const block = { text, node: { id }, chunks: [] };
    const chunk = { block, node: {}, start: 0, end: text.length };
    block.chunks.push(chunk); ordered.push(chunk); blocks.set(id, block);
  }
  return { blocks, ordered, notes: new Map(), reader: { querySelector: () => null } };
}

test('comparison decodes the reader’s real public selector across raw whitespace, formatting and multiple blocks', () => {
  const text = 'Before café and 雪: “individual\n freedom”—after.';
  const second = 'A second paragraph with an emoji 😀 and its original punctuation.';
  const parts = [part('p-one', text, 7, 25), part('p-two', second, 3, 43)];
  const source = snapshot([['p-one', text], ['p-two', second]]);
  const selector = sharedSelector(parts);
  assert.deepEqual(decodeQuotation(selector, 'p-one', source.blocks), parts);
  const catalog = { passages: { 'p-one': { text: text.replace('\n', ' ') }, 'p-two': { text: second } }, notes: {} };
  const verified = verifyQuotation(selector, 'p-one', source, catalog);
  assert.equal(verified.text, parts.map(part => part.exact).join('\n\n'));
  assert.deepEqual([...verified.sources], ['p-one', 'p-two']);
  assert.equal(verifyQuotation(selector, 'p-two', source, catalog), null, 'First block cannot be silently relocated');
  assert.equal(verifyQuotation(sharedSelector(parts.toReversed()), 'p-two', source, catalog), null,
    'A self-consistent checksum does not authorize reversed quotation ranges');
  source.blocks.get('p-one').text = text.replace('café', 'cafe');
  assert.equal(decodeQuotation(selector, 'p-one', source.blocks), null, 'Nearby edited text invalidates the selector');
  for (const value of ['', 'v2.abc.0.1', 'v1.abc.00-1', 'v1.abc.0-0', 'v1.abc.0-ggg', 'v1.abc.' + '0-1.'.repeat(257)]) {
    assert.equal(parseSelector(value), null, value.slice(0, 60));
  }
});

test('multi-block source-note quotations retain exact text without upgrading note or heading context to page coverage', () => {
  const first = 'First note paragraph.\nRetained source spacing.';
  const second = 'Second note paragraph—café and 雪.';
  const source = snapshot([['a-heading', 'A heading'], ['p-note-one', first], ['p-note-two', second]]);
  for (const id of ['p-note-one', 'p-note-two']) source.blocks.get(id).noteId = 'source-note-ka-1';
  source.notes.set('source-note-ka-1', (first + ' ' + second).replace(/\s+/gu, ' '));
  const catalog = { passages: {}, notes: { 'source-note-ka-1': { text: source.notes.get('source-note-ka-1') } } };
  const parts = [part('a-heading', 'A heading'), part('p-note-one', first, 6), part('p-note-two', second, 0, 18)];
  const verified = verifyQuotation(sharedSelector(parts), 'a-heading', source, catalog);
  assert.equal(verified.text, parts.map(part => part.exact).join('\n\n'));
  assert.deepEqual([...verified.sources], ['source-note-ka-1']);
  assert.equal(Object.hasOwn(verified, 'exact'), false, 'Text identity does not claim selected-word scan coverage');
  catalog.notes['source-note-ka-1'].text += ' Changed in a different edition.';
  assert.equal(verifyQuotation(sharedSelector(parts), 'a-heading', source, catalog), null,
    'Current quote text must not silently attach to a stale whole-note catalog');
});

test('reader comparison and precise return URLs carry only public selector and known reading context', () => {
  const parts = [part('p-first', 'Words selected for quotation.', 6, 8)];
  const record = { documentId: 'thesis', anchor: 'p-first', quote: { parts },
    name: 'Private title', note: 'Private notes', excerpt: 'Private backup text' };
  const source = 'https://example.test/edition/kissinger_thesis.html?q=%20freedom%20%20necessity%20&mode=all&scope=text&route=honors&step=the-argument&return=https://evil.test/&private=secret';
  const address = new URL(comparisonPath(record, { leaf: 162, passage: 'p-second' }, source), base);
  assert.deepEqual([...address.searchParams.keys()], ['compare', 'passage', 'anchor', 'q', 'mode', 'scope', 'route', 'step', 'quote']);
  assert.equal(address.searchParams.get('passage'), 'p-second', 'Current-page target can differ from first quoted block');
  assert.equal(address.searchParams.get('quote'), sharedSelector(parts));
  assert.doesNotMatch(address.href, /Private|secret|evil/u);
  const returned = new URL(readerReturnURL(address.href, 'p-first', sharedSelector(parts)));
  assert.equal(returned.pathname, '/edition/kissinger_thesis.html');
  assert.equal(returned.hash, '#p-first');
  assert.deepEqual(Object.fromEntries(returned.searchParams), {
    q: 'freedom necessity', mode: 'all', scope: 'text', route: 'honors', step: 'the-argument', quote: sharedSelector(parts),
  });
  const unsafe = new URL(readerReturnURL(base + '?return=https://evil.test&mode=invalid&scope=private&route=other&step=missing&quote=bogus', 'p-one'));
  assert.equal(unsafe.href, 'https://example.test/edition/kissinger_thesis.html#p-one');
  assert.equal(readerReturnURL(base, '\ud800'), null);
  assert.equal(readerReturnURL(base, ''), null);
});

function sourceDocument(entries) {
  const nodes = entries.map(([id, text]) => {
    const parent = { id, closest: selector => selector.startsWith('h1,') ? parent : null };
    return { parentElement: parent, nodeValue: text };
  });
  const reader = { contains: () => true, querySelector: () => null };
  return { body: { dataset: { documentId: 'thesis' } }, getElementById: id => id === 'reader' ? reader : null,
    createTreeWalker: () => { let index = 0; return { nextNode: () => nodes[index++] || null }; } };
}

function harness(fetcher, entries = [['p-one', 'Exact words in the local thesis.'], ['p-two', 'Another passage in the local thesis.']]) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { hidden: true, dataset: {}, textContent: '', listeners: {},
      addEventListener(type, callback) { this.listeners[type] = callback; },
      removeAttribute(name) { delete this[name]; } });
    return elements.get(id);
  };
  const events = new Map();
  const view = { fetch: fetcher, setTimeout: () => 1, clearTimeout() {},
    DOMParser: class { parseFromString() { return sourceDocument(entries); } },
    addEventListener: (name, callback) => events.set(name, callback),
    navigator: { serviceWorker: { controller: null, addEventListener: (name, callback) => events.set(name, callback) } },
    location: { reload() {} } };
  const catalog = { passages: Object.fromEntries(entries.map(([id, text]) => [id, { text }])), notes: {},
    pages: [{ passages: [{ id: 'p-one' }, { id: 'p-two' }], notes: [] }, { passages: [], notes: [] }] };
  const controller = mountQuotationContext({ defaultView: view, getElementById: element }, catalog);
  const state = (id = 'p-one', leaf = 0) => ({ leaf, passage: id, url: base + '?' + new URLSearchParams({
    compare: 'n' + leaf, passage: id, anchor: id, quote: sharedSelector([part(id, catalog.passages[id].text, 0, 11)]),
  }) });
  return { controller, element, events, state, view };
}
const response = { ok: true, url: 'https://example.test/edition/kissinger_thesis.html', text: async () => '<local thesis>' };

test('actual comparison controller retries failed local verification and clears verified text on edition changes', async () => {
  let requests = 0;
  const app = harness(async url => {
    assert.equal(url, response.url, 'Verification requests only this edition’s local thesis');
    if (!requests++) throw new Error('Offline');
    return response;
  });
  await app.controller.update(app.state());
  assert.equal(app.element('comparison-context').dataset.contextState, 'unavailable');
  assert.equal(app.element('comparison-context-text').textContent, '');
  assert.equal(app.element('comparison-context-retry').hidden, false);
  await app.element('comparison-context-retry').listeners.click();
  assert.equal(app.element('comparison-context').dataset.contextState, 'verified');
  assert.equal(app.element('comparison-context-text').textContent, 'Exact words');
  assert.ok(new URL(app.element('comparison-return').href).searchParams.has('quote'));
  assert.equal(requests, 2);
  app.view.navigator.serviceWorker.controller = { edition: 'first installation' };
  app.events.get('controllerchange')();
  assert.equal(app.element('comparison-context').dataset.contextState, 'verified',
    'First service-worker activation claims the page without changing its edition');
  await app.controller.update(app.state('p-one', 1));
  assert.equal(app.element('comparison-context').dataset.contextState, 'unrelated');
  assert.match(app.element('comparison-context-status').textContent, /no verified relationship/u);
  assert.equal(requests, 2, 'Verified local text is reused within the same edition');
  app.events.get('offline-edition-change')();
  assert.equal(app.element('comparison-context').dataset.contextState, 'changed');
  assert.equal(app.element('comparison-context-text').hidden, true);
  assert.equal(app.element('comparison-context-text').textContent, '');
  assert.equal(new URL(app.element('comparison-return').href).searchParams.has('quote'), false);
});

test('replacement of an existing service worker invalidates old verified text', async () => {
  const app = harness(async () => response);
  app.view.navigator.serviceWorker.controller = { edition: 'first' };
  app.events.get('controllerchange')();
  await app.controller.update(app.state());
  assert.equal(app.element('comparison-context').dataset.contextState, 'verified');
  app.view.navigator.serviceWorker.controller = { edition: 'replacement' };
  app.events.get('controllerchange')();
  assert.equal(app.element('comparison-context').dataset.contextState, 'changed');
  assert.equal(app.element('comparison-context-text').textContent, '');
});

test('late fetches cannot replace a changed selection and invalid public links never initiate verification', async () => {
  const requests = [];
  const app = harness((url, options) => new Promise(resolve => requests.push({ resolve, options })));
  const first = app.controller.update(app.state());
  const second = app.controller.update(app.state('p-two'));
  assert.equal(requests[0].options.signal.aborted, true);
  requests[1].resolve(response); await second;
  assert.equal(app.element('comparison-context-text').textContent, 'Another pas');
  requests[0].resolve({ ...response, text: async () => { throw Error('Old response'); } }); await first;
  assert.equal(app.element('comparison-context').dataset.contextState, 'verified');
  assert.equal(app.element('comparison-context-text').textContent, 'Another pas');
  const invalid = app.state(); invalid.url = base + '?compare=n0&passage=p-one&anchor=p-one&quote=';
  await app.controller.update(invalid);
  assert.equal(app.element('comparison-context').dataset.contextState, 'invalid');
  assert.equal(app.element('comparison-context-text').textContent, '');
  assert.equal(requests.length, 2);
});
