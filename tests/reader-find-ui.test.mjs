import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ module: { exports: {} }, URL });
for (const name of ['search-core.js', 'reader-find-ui.js']) {
  vm.runInContext(readFileSync(new URL('../assets/' + name, import.meta.url), 'utf8'), context);
}
const UI = context.ReaderFindNavigation;

// The fixture exercises navigation state, URL history, focus, and scheduled work.
// Real rendering, dialog scroll locks, and viewport layout are browser concerns.

class UIElement {
  constructor(tag, document) {
    this.tagName = tag.toUpperCase(); this.ownerDocument = document;
    this.children = []; this.parentNode = null; this.attributes = new Map(); this.listeners = new Map();
    this.hidden = false; this.disabled = false; this.open = false; this.value = ''; this._text = '';
    this.style = { setProperty: (name, value) => this.attributes.set('style:' + name, value) };
    const classes = new Set();
    this.classList = {
      toggle(name, force) { const on = force ?? !classes.has(name); on ? classes.add(name) : classes.delete(name); return on; },
      contains(name) { return classes.has(name); },
    };
  }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(node => node.textContent).join(''); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  append(...nodes) {
    for (const node of nodes) { node.parentNode = this; this.children.push(node); }
  }
  contains(target) {
    for (let node = target; node; node = node.parentNode) if (node === this) return true;
    return false;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  dispatch(type) { for (const listener of this.listeners.get(type) || []) listener({ target: this }); }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() { this.ownerDocument.activeElement = this; }
  close() { this.open = false; this.dispatch('close'); }
  getBoundingClientRect() { return this.bounds || { top: 0, width: 300, height: 48 }; }
}

function uiFixture(initialURL = 'https://edition.example/thesis.html', configuration = {}) {
  const document = { activeElement: null };
  document.createElement = tag => new UIElement(tag, document);
  document.documentElement = document.createElement('html');
  document.body = document.createElement('body');
  document.documentElement.append(document.body);
  document.getElementById = id => {
    const find = node => node.id === id ? node : node.children.map(find).find(Boolean);
    return find(document.documentElement) || null;
  };
  const listeners = new Map();
  const frames = [];
  const historyCalls = [], scrolls = [], highlights = [], navigationCalls = [], runCalls = [], resultCalls = [], restoreCalls = [];
  let currentURL = new URL(initialURL);
  const entries = [currentURL.href];
  let historyIndex = 0;
  const location = {
    get href() { return currentURL.href; },
    get hash() { return currentURL.hash; },
    get search() { return currentURL.search; },
  };
  const view = {
    location, innerHeight: 900, scrollY: 0,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    dispatch(type) { for (const listener of listeners.get(type) || []) listener(); },
    requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
    flushFrames() { for (const callback of frames.splice(0)) callback(); },
    scrollTo(options) { scrolls.push(options); this.scrollY = options.top; },
    history: {
      pushState(_state, _title, value) {
        currentURL = new URL(String(value), currentURL.href);
        historyCalls.push({ method: 'push', url: currentURL.href });
        entries.splice(++historyIndex, entries.length, currentURL.href);
      },
      replaceState(_state, _title, value) {
        currentURL = new URL(String(value), currentURL.href);
        historyCalls.push({ method: 'replace', url: currentURL.href });
        entries[historyIndex] = currentURL.href;
      },
    },
    traverse(direction) {
      const next = historyIndex + direction;
      if (next < 0 || next >= entries.length) return;
      const previousHash = currentURL.hash;
      historyIndex = next;
      currentURL = new URL(entries[historyIndex]);
      this.dispatch('popstate');
      if (previousHash !== currentURL.hash) this.dispatch('hashchange');
    },
    ResizeObserver: class { constructor(callback) { this.callback = callback; } observe() {} },
  };
  document.defaultView = view;
  function element(tag, id, text = '') {
    const node = document.createElement(tag); node.id = id; node.textContent = text; return node;
  }
  const reader = element('article', 'reader');
  const header = element('header', 'header');
  header.bounds = { top: 0, height: 80, width: 800 };
  const searchInput = element('input', 'search');
  const searchButton = element('button', 'search-toggle');
  const searchDialog = element('dialog', 'search-dialog');
  const modeControl = element('select', 'search-mode'); modeControl.value = 'phrase';
  const scopeControl = element('select', 'search-scope'); scopeControl.value = 'all';
  const incoming = element('button', 'readerIncomingSearch');
  const first = element('p', 'first', 'Kant and freedom');
  const second = element('p', 'second', 'Kant and morality');
  const third = element('p', 'third', 'Spengler and culture');
  reader.append(first, second, third);
  document.body.append(header, reader, searchInput, searchButton, searchDialog, incoming);
  const passages = [first, second, third].map(node => ({ node, text: node.textContent, sourceNote: false }));
  const note = element('p', 'note', 'Kant and freedom in a source note');
  if (configuration.includeNotes) {
    reader.append(note);
    passages.push({ node: note, text: note.textContent, sourceNote: true });
  }
  context.ReaderFind = { createHighlighter: () => ({
    clear() { highlights.push({ type: 'clear' }); },
    show(node, query, mode) {
      highlights.push({ type: 'show', id: node.id, query, mode });
      return { getBoundingClientRect: () => ({ top: 210, height: 20, width: 90 }) };
    },
  }) };
  let navigation;
  function runSearch(options) {
    runCalls.push(options || {});
    const query = context.ReaderSearch.normalizeText(searchInput.value);
    const expression = context.ReaderSearch.prepareQuery(query, modeControl.value);
    const scope = scopeControl.value;
    const matches = query ? passages.filter(passage =>
      (scope !== 'notes' || passage.sourceNote) && (scope !== 'text' || !passage.sourceNote) &&
      context.ReaderSearch.findQueryRanges(passage.text, expression).length).map(passage => ({ passage })) : [];
    navigation.setMatches(query, matches, {
      matchMode: modeControl.value, searchScope: scopeControl.value, ...options,
    });
  }
  function navigateTo(target) {
    navigationCalls.push(target.id);
    const hash = '#' + encodeURIComponent(target.id);
    if (location.hash !== hash) view.history.pushState(null, '', hash);
    view.requestAnimationFrame(() => target.focus());
  }
  function restoreFilters() {
    restoreCalls.push(location.href);
    const params = new URL(location.href).searchParams;
    searchInput.value = UI.queryFromURL(location.href);
    modeControl.value = context.ReaderSearch.normalizeMode(params.get('mode'));
    scopeControl.value = ['text', 'notes'].includes(params.get('scope')) ? params.get('scope') : 'all';
    runSearch({ writeHistory: false });
  }
  navigation = UI.createNavigation({
    document, reader, header, searchInput, searchButton, searchDialog, runSearch, navigateTo,
    openResults(trigger) { resultCalls.push(trigger); searchDialog.open = true; searchInput.focus(); },
    focusPassage(target) { target.focus(); },
    restoreSearch: configuration.restoreFilters ? restoreFilters : undefined,
  });
  const query = (value, options) => { searchInput.value = value; runSearch(options); };
  const filters = (mode, scope, options) => {
    modeControl.value = mode; scopeControl.value = scope; runSearch(options);
  };
  const get = id => document.getElementById(id);
  const shown = () => highlights.filter(call => call.type === 'show');
  return { document, view, navigation, query, get, shown, location, searchInput, searchButton, searchDialog,
    reader, first, second, third, note, modeControl, scopeControl, filters, restoreFilters, restoreCalls,
    historyCalls, scrolls, highlights, navigationCalls, runCalls, resultCalls };
}


test('query and result URLs preserve punctuation, Unicode, percent signs, and unrelated parameters', () => {
  const url = 'https://edition.example/thesis.html?view=wide&q=stale&quote=old-saved-quotation#old';
  assert.equal(UI.queryFromURL('https://edition.example/thesis.html?q=Kant%27s+++moral%20law'), "Kant's moral law");
  assert.equal(UI.queryFromURL('https://edition.example/thesis.html'), '');
  const anchor = 'source-note-100%/café#note';
  const result = new URL(UI.resultURL(url, "  Kant’s \n moral–law  ", anchor));
  assert.equal(result.searchParams.get('q'), 'Kant’s moral–law');
  assert.equal(result.searchParams.get('view'), 'wide');
  assert.equal(result.searchParams.has('quote'), false);
  assert.equal(decodeURIComponent(result.hash.slice(1)), anchor);
  const cleared = new URL(UI.resultURL(url, '  ', anchor));
  assert.equal(cleared.searchParams.has('q'), false);
  assert.equal(cleared.searchParams.get('view'), 'wide');
  assert.equal(UI.queryFromURL('https://edition.example/thesis.html?q=' + 'a'.repeat(230)).length, 200);
  assert.equal(new URL(UI.resultURL(url, 'b'.repeat(230), 'first')).searchParams.get('q').length, 200);
});

test('typing creates one history entry per search-dialog edit session', () => {
  const fixture = uiFixture();
  fixture.searchDialog.open = true;
  fixture.query('K');
  fixture.query('Ka');
  fixture.query('Kant');
  assert.deepEqual(fixture.historyCalls.map(call => call.method), ['push', 'replace', 'replace']);
  assert.equal(new URL(fixture.location.href).searchParams.get('q'), 'Kant');
  fixture.query('Kant');
  assert.equal(fixture.historyCalls.length, 3);
  fixture.searchDialog.close();
  fixture.searchDialog.open = true;
  fixture.query('Spengler');
  assert.deepEqual(fixture.historyCalls.map(call => call.method), ['push', 'replace', 'replace', 'push']);
  fixture.view.traverse(-1);
  assert.equal(fixture.searchInput.value, 'Kant');
  fixture.view.traverse(-1);
  assert.equal(fixture.searchInput.value, '');
  assert.equal(fixture.get('readerFindBar').hidden, true);
});

test('incoming query and fragment select the exact passage without rewriting history', () => {
  const fixture = uiFixture('https://edition.example/thesis.html?q=Kant#second');
  fixture.query(UI.queryFromURL(fixture.location.href), { writeHistory: false });
  fixture.navigation.select('second', { scroll: true });
  assert.equal(fixture.get('readerFindStatus').textContent, 'Passage 2 of 2 for “Kant”.');
  assert.equal(fixture.get('readerFindBar').hidden, false);
  assert.equal(fixture.historyCalls.length, 0);
  fixture.view.flushFrames();
  assert.equal(fixture.shown().at(-1).id, 'second');
  assert.equal(fixture.scrolls.length, 1);
  assert.equal(fixture.scrolls[0].top, 106);
  assert.equal(fixture.get('readerIncomingSearch').textContent, 'Search results for “Kant”');
  assert.equal(fixture.document.documentElement.classList.contains('reader-find-active'), true);
});

test('next and previous wrap matching passages and retain the query in each destination', () => {
  const fixture = uiFixture();
  fixture.query('Kant');
  fixture.get('readerFindPrevious').click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'second');
  assert.equal(fixture.get('readerFindStatus').textContent, 'Passage 2 of 2 for “Kant”.');
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'first');
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'second');
  assert.equal(new URL(fixture.location.href).searchParams.get('q'), 'Kant');
  assert.equal(fixture.location.hash, '#second');
  fixture.get('readerFindPrevious').click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'first');
  fixture.get('readerFindPrevious').click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'second');
});

test('clearing removes query and highlights, keeps the destination, and restores useful focus', () => {
  const fixture = uiFixture('https://edition.example/thesis.html?q=Kant#first');
  fixture.query('Kant', { writeHistory: false });
  fixture.get('readerFindClear').click();
  assert.equal(fixture.searchInput.value, '');
  assert.equal(new URL(fixture.location.href).searchParams.has('q'), false);
  assert.equal(fixture.location.hash, '#first');
  assert.equal(fixture.document.activeElement, fixture.first);
  assert.equal(fixture.get('readerFindBar').hidden, true);
  assert.equal(fixture.get('readerIncomingSearch').hidden, true);
  assert.equal(fixture.highlights.at(-1).type, 'clear');
  assert.equal(fixture.document.documentElement.classList.contains('reader-find-active'), false);
  fixture.query('nothing matches');
  assert.equal(fixture.get('readerFindPrevious').disabled, true);
  assert.equal(fixture.get('readerFindNext').disabled, true);
  assert.equal(fixture.get('readerFindStatus').textContent, 'No matching passages for “nothing matches”.');
  fixture.get('readerFindClear').click();
  assert.equal(fixture.document.activeElement, fixture.searchButton);
});

test('Back and Forward restore query, fragment, and highlights without adding history', () => {
  const fixture = uiFixture();
  fixture.query('Kant');
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  fixture.searchDialog.open = true;
  fixture.query('Spengler');
  fixture.searchDialog.close();
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  const count = fixture.historyCalls.length;
  fixture.view.traverse(-1);
  fixture.view.traverse(-1);
  fixture.view.flushFrames();
  assert.equal(fixture.searchInput.value, 'Kant');
  assert.equal(fixture.location.hash, '#second');
  assert.equal(fixture.shown().at(-1).id, 'second');
  assert.equal(fixture.runCalls.at(-1).writeHistory, false);
  assert.equal(fixture.historyCalls.length, count);
  fixture.view.traverse(1);
  fixture.view.flushFrames();
  assert.equal(fixture.searchInput.value, 'Spengler');
  assert.equal(fixture.get('readerFindStatus').textContent, '1 matching passage for “Spengler”.');
  assert.equal(fixture.historyCalls.length, count);
});

test('an obsolete animation frame cannot restore former highlights or scroll after a newer search', () => {
  const fixture = uiFixture('https://edition.example/thesis.html?q=Kant#first');
  fixture.query('Kant', { writeHistory: false });
  fixture.navigation.select('second', { scroll: true });
  fixture.query('Spengler');
  const shows = fixture.shown().length;
  fixture.view.flushFrames();
  assert.equal(fixture.shown().length, shows);
  assert.equal(fixture.scrolls.length, 0);
  fixture.navigation.select('third', { scroll: true });
  fixture.get('readerFindClear').click();
  fixture.view.flushFrames();
  assert.equal(fixture.scrolls.length, 0);
  assert.equal(fixture.highlights.at(-1).type, 'clear');
});

test('hash navigation synchronizes active matches and Results uses the normal dialog path', () => {
  const fixture = uiFixture('https://edition.example/thesis.html?q=Kant#first');
  fixture.query('Kant', { writeHistory: false });
  fixture.view.history.pushState(null, '', '#second');
  fixture.view.dispatch('hashchange');
  fixture.view.flushFrames();
  assert.equal(fixture.get('readerFindStatus').textContent, 'Passage 2 of 2 for “Kant”.');
  fixture.view.history.pushState(null, '', '#third');
  fixture.view.dispatch('hashchange');
  fixture.view.flushFrames();
  assert.equal(fixture.get('readerFindStatus').textContent, '2 matching passages for “Kant”.');
  assert.equal(fixture.highlights.at(-1).type, 'clear');
  fixture.get('readerFindResults').click();
  assert.equal(fixture.resultCalls[0], fixture.get('readerFindResults'));
  assert.equal(fixture.searchDialog.open, true);
  assert.equal(fixture.document.activeElement, fixture.searchInput);
});

test('a matching descendant is selected for an incoming parent fragment', () => {
  const fixture = uiFixture('https://edition.example/thesis.html?q=Kant#reader');
  fixture.query('Kant', { writeHistory: false });
  assert.equal(fixture.get('readerFindStatus').textContent, 'Passage 1 of 2 for “Kant”.');
  fixture.navigation.select('reader');
  fixture.view.flushFrames();
  assert.equal(fixture.shown().at(-1).id, 'first');
});

test('a pending input search disables old navigation immediately and cancels queued highlights', () => {
  const fixture = uiFixture('https://edition.example/thesis.html?q=Kant#first');
  fixture.query('Kant', { writeHistory: false });
  fixture.navigation.select('second', { scroll: true });
  fixture.searchDialog.open = true;
  fixture.searchInput.value = 'Spengler';
  fixture.navigation.setMatches('Spengler', [], { searching: true });
  fixture.searchDialog.close();
  assert.equal(fixture.get('readerFindStatus').textContent, 'Searching for “Spengler”…');
  assert.equal(fixture.get('readerFindPrevious').disabled, true);
  assert.equal(fixture.get('readerFindNext').disabled, true);
  fixture.get('readerFindNext').click();
  fixture.get('readerFindPrevious').click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.length, 0);
  assert.equal(fixture.scrolls.length, 0);
  assert.equal(new URL(fixture.location.href).searchParams.get('q'), 'Spengler');
  fixture.query('Spengler');
  assert.equal(fixture.get('readerFindNext').disabled, false);
  assert.equal(fixture.get('readerFindStatus').textContent, '1 matching passage for “Spengler”.');
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'third');
});

test('all-word mode reaches the highlighter and persists alongside main-text scope', () => {
  const fixture = uiFixture();
  fixture.searchInput.value = 'morality Kant';
  fixture.filters('all', 'text');
  assert.equal(fixture.get('readerFindStatus').textContent,
    '1 matching passage for “morality Kant”. All words · Main text only.');
  let url = new URL(fixture.location.href);
  assert.equal(url.searchParams.get('mode'), 'all');
  assert.equal(url.searchParams.get('scope'), 'text');
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  assert.equal(fixture.shown().at(-1).id, 'second');
  assert.equal(fixture.shown().at(-1).mode, 'all');
  assert.equal(fixture.shown().at(-1).query, 'morality Kant');
  const oldQuotation = new URL(fixture.location.href);
  oldQuotation.searchParams.set('quote', 'saved-quote');
  url = new URL(UI.resultURL(oldQuotation.href, 'new query', 'source-note-%25'));
  assert.equal(url.searchParams.has('quote'), false);
  assert.equal(url.searchParams.get('mode'), 'all');
  assert.equal(url.searchParams.get('scope'), 'text');
  assert.equal(decodeURIComponent(url.hash.slice(1)), 'source-note-%25');
});

test('source-note scope limits any-word navigation and survives clearing the query', () => {
  const fixture = uiFixture('https://edition.example/thesis.html', { includeNotes: true });
  fixture.searchInput.value = 'Spengler freedom';
  fixture.filters('any', 'notes');
  assert.equal(fixture.get('readerFindStatus').textContent,
    '1 matching passage for “Spengler freedom”. Any word · Source notes only.');
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  assert.equal(fixture.shown().at(-1).id, 'note');
  assert.equal(fixture.shown().at(-1).mode, 'any');
  fixture.get('readerFindPrevious').click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'note');
  fixture.get('readerFindClear').click();
  const url = new URL(fixture.location.href);
  assert.equal(url.searchParams.has('q'), false);
  assert.equal(url.searchParams.get('mode'), 'any');
  assert.equal(url.searchParams.get('scope'), 'notes');
  assert.equal(fixture.get('readerFindBar').hidden, true);
});

test('full search restoration recovers matching mode and scope on Back and Forward', () => {
  const fixture = uiFixture(
    'https://edition.example/thesis.html?q=Kant+freedom&mode=all&scope=notes#note',
    { includeNotes: true, restoreFilters: true });
  fixture.restoreFilters();
  assert.equal(fixture.get('readerFindStatus').textContent,
    'Passage 1 of 1 for “Kant freedom”. All words · Source notes only.');
  assert.equal(fixture.historyCalls.length, 0);
  fixture.filters('any', 'text');
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'first');
  const historyCount = fixture.historyCalls.length;
  fixture.view.traverse(-1);
  fixture.view.traverse(-1);
  fixture.view.flushFrames();
  assert.equal(fixture.modeControl.value, 'all');
  assert.equal(fixture.scopeControl.value, 'notes');
  assert.equal(fixture.shown().at(-1).id, 'note');
  assert.equal(fixture.shown().at(-1).mode, 'all');
  assert.equal(fixture.historyCalls.length, historyCount);
  fixture.view.traverse(1);
  fixture.view.flushFrames();
  assert.equal(fixture.modeControl.value, 'any');
  assert.equal(fixture.scopeControl.value, 'text');
  assert.equal(fixture.get('readerFindStatus').textContent,
    '2 matching passages for “Kant freedom”. Any word · Main text only.');
  assert.equal(fixture.historyCalls.length, historyCount);
  assert.equal(fixture.restoreCalls.length, 4);
});

test('pending word-mode queries keep filters and invalidate the former phrase highlight', () => {
  const fixture = uiFixture('https://edition.example/thesis.html?q=Kant#first');
  fixture.query('Kant', { writeHistory: false });
  fixture.navigation.select('first', { scroll: true });
  fixture.navigation.setMatches('morality Kant', [], {
    searching: true, matchMode: 'all', searchScope: 'text',
  });
  fixture.view.flushFrames();
  assert.equal(fixture.scrolls.length, 0);
  assert.equal(fixture.get('readerFindNext').disabled, true);
  assert.equal(new URL(fixture.location.href).searchParams.get('mode'), 'all');
  assert.equal(new URL(fixture.location.href).searchParams.get('scope'), 'text');
  fixture.searchInput.value = 'morality Kant';
  fixture.filters('all', 'text');
  fixture.get('readerFindNext').click();
  fixture.view.flushFrames();
  assert.equal(fixture.shown().at(-1).id, 'second');
  assert.equal(fixture.shown().at(-1).mode, 'all');
});

test('Next and Previous retain control focus after the passage-navigation callback', () => {
  const fixture = uiFixture();
  fixture.query('Kant');
  const next = fixture.get('readerFindNext');
  const previous = fixture.get('readerFindPrevious');
  next.focus();
  next.click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'first');
  assert.equal(fixture.document.activeElement, next);
  next.click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'second');
  assert.equal(fixture.document.activeElement, next);
  previous.focus();
  previous.click();
  fixture.view.flushFrames();
  assert.equal(fixture.navigationCalls.at(-1), 'first');
  assert.equal(fixture.document.activeElement, previous);
});

test('obsolete or cleared selection frames never move focus back to find controls', () => {
  const fixture = uiFixture('https://edition.example/thesis.html?q=Kant#first');
  fixture.query('Kant', { writeHistory: false });
  const next = fixture.get('readerFindNext');
  fixture.navigation.select('second', { scroll: true, focusControl: next });
  fixture.searchInput.focus();
  fixture.query('Spengler');
  fixture.view.flushFrames();
  assert.equal(fixture.document.activeElement, fixture.searchInput);
  assert.equal(fixture.scrolls.length, 0);
  fixture.navigation.select('third', { scroll: true, focusControl: next });
  fixture.get('readerFindClear').click();
  fixture.view.flushFrames();
  assert.equal(fixture.document.activeElement, fixture.third);
  assert.equal(fixture.get('readerFindBar').hidden, true);
});

test('opening the search dialog takes priority over queued control-focus restoration', () => {
  const fixture = uiFixture('https://edition.example/thesis.html?q=Kant#first');
  fixture.query('Kant', { writeHistory: false });
  fixture.navigation.select('second', { focusControl: fixture.get('readerFindNext') });
  fixture.searchDialog.open = true;
  fixture.searchInput.focus();
  fixture.view.flushFrames();
  assert.equal(fixture.document.activeElement, fixture.searchInput);
  assert.equal(fixture.shown().at(-1).id, 'second');
});
