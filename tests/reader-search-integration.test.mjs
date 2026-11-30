import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../assets/reader.js', import.meta.url), 'utf8');

// Execute the real reader handlers, keeping only browser scheduling, history,
// geometry, and text-node mutation effects under deterministic fixture control.
function handler(name) {
  const start = source.indexOf('    function ' + name + '(');
  const end = source.indexOf('\n    }\n', start);
  assert.ok(start >= 0 && end > start, 'Reader handler exists: ' + name);
  return source.slice(start, end + 7);
}

const setupStart = source.indexOf('    if (globalThis.ReaderFind && globalThis.ReaderFindNavigation) {');
const setupEnd = source.indexOf('    // Incoming links', setupStart);
assert.ok(setupStart >= 0 && setupEnd > setupStart, 'Reader find initialization exists');
const findSetup = source.slice(setupStart, setupEnd);

function fixture({ href = 'https://edition.example/kissinger_thesis.html?q=freedom&mode=all&scope=text&quote=quote-1#p1',
  initialNavigation = true, cssHighlights = false, historyAvailable = true, singleRange = false } = {}) {
  const frames = [];
  const writes = [];
  const announced = [];
  const selected = [];
  const selections = [];
  const rangeReads = [];
  const findSelections = [];
  const records = [
    { documentId: 'thesis', anchor: 'p1', quote: { id: 'quote-1', parts: [] } },
    { documentId: 'thesis', anchor: 'p1', quote: { id: 'quote-2', parts: [] } },
  ];
  let location = new URL(href);
  let generation = 0;
  let rangeAvailable = true;
  let callbacks;
  const registry = new Map();
  const requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  const window = {
    get location() { return location; },
    innerHeight: 900,
    scrollY: 0,
    history: {
      pushState(_state, _title, url) { writeHistory('push', url); },
      replaceState(_state, _title, url) { writeHistory('replace', url); },
    },
    scrollTo({ top }) { window.scrollY = top; },
    getSelection() {
      return {
        removeAllRanges() { selected.length = 0; },
        addRange(range) {
          if (!singleRange || !selected.length) { selected.push(range); selections.push(range); }
        },
        getRangeAt(index) { return selected[index]; },
        get rangeCount() { return selected.length; },
      };
    },
  };
  if (cssHighlights) {
    window.CSS = { highlights: registry };
    window.Highlight = class { constructor(...ranges) { this.ranges = ranges; } };
  }
  function writeHistory(method, url) {
    if (!historyAvailable) throw new Error('History blocked');
    location = new URL(String(url), location.href);
    writes.push({ method, href: location.href });
  }
  const nodes = new Map(['p1', 'p2'].map((id, index) => [id, {
    id,
    classList: { add() {}, remove() {} },
    getBoundingClientRect() { return { top: 300 + index * 1800 - window.scrollY, height: 1200 }; },
  }]));
  const reader = { contains: node => [...nodes.values()].includes(node) };
  const document = { getElementById: id => nodes.get(id) || null };
  const header = { getBoundingClientRect: () => ({ height: 64 }) };
  const navigation = {
    select(id, options = {}) {
      findSelections.push({ id, options });
      // A fallback find paint splits/unwraps text nodes. Any earlier resolved
      // range is stale, even though source text and passage IDs are unchanged.
      requestAnimationFrame(() => {
        generation++;
        if (options.scroll) window.scrollTo({ top: 650 });
      });
    },
    setMatches() { generation++; },
  };
  function quotationRanges(_reader, quote) {
    rangeReads.push({ quote: quote.id, generation });
    if (!rangeAvailable) return null;
    const resolvedGeneration = generation;
    return {
      node: nodes.get('p1'),
      ranges: (singleRange ? [0, 1] : [0]).map(offset => ({
        quote: quote.id,
        startContainer: nodes.get('p1'), endContainer: nodes.get('p1'), startOffset: offset, endOffset: offset + 1,
        generation: resolvedGeneration,
        getBoundingClientRect() {
          // Emulate a range invalidated by moved text nodes, without pretending
          // this fixture implements the browser's complete DOM Range behavior.
          return { top: (resolvedGeneration === generation ? 1100 : 0) - window.scrollY };
        },
      })),
    };
  }
  const controls = {
    searchInput: { value: location.searchParams.get('q') || '' },
    searchMode: { value: location.searchParams.get('mode') || 'phrase' },
    searchScope: { value: location.searchParams.get('scope') || 'all' },
  };
  const environment = {
    URL, URLSearchParams, window, document, reader, header, quotationRanges,
    requestAnimationFrame, setTimeout: () => 1, clearTimeout() {},
    initialNavigation: initialNavigation ? navigation : null,
    normalizeText: value => String(value ?? '').replace(/\s+/gu, ' ').trim(),
    normalizeMode: value => ['all', 'any'].includes(value) ? value : 'phrase',
    hasSourceNotes: true, ...controls,
    blockSelector: 'p', bookmarkStatus: { textContent: '' },
    announce: message => announced.push(message),
    closeDialog: dialog => { if (dialog) dialog.open = false; },
    focusPassage() {}, updateProgress() {}, scheduleSave() {},
    collectBookmarks: () => records, storage: {}, documentId: 'thesis',
    incomingQuery: controls.searchInput.value,
    searchButton: {}, search: { dialog: { id: 'readerSearchDialog', open: false } },
    searchMatches: [],
    runSearch() {}, refreshSearchContext() {}, openDialog() {},
  };
  const globals = {
    ReaderFind: {},
    ReaderFindNavigation: {
      createNavigation(options) { callbacks = options; return navigation; },
    },
  };
  const names = ['hashTarget', 'navigateTo', 'cleanSearchScope', 'searchURL', 'navigateToSearch',
    'quoteUnavailable', 'matchesFallbackSelection', 'clearQuotationHighlight', 'openQuotation',
    'selectedPassage', 'restoreLinkedQuotation', 'restoreSearch'];
  const code = [
    'const { URL, URLSearchParams, window, document, reader, header, quotationRanges, requestAnimationFrame,',
    '  setTimeout, clearTimeout, normalizeText, normalizeMode, hasSourceNotes, searchInput, searchMode, searchScope,',
    '  blockSelector, bookmarkStatus, announce, closeDialog, focusPassage, updateProgress, scheduleSave,',
    '  collectBookmarks, storage, documentId, incomingQuery, searchButton, search, searchMatches,',
    '  runSearch, refreshSearchContext, openDialog } = fixture;',
    'let readingFindNavigation = fixture.initialNavigation;',
    'let quotationTimer, fallbackQuotation = null, highlightTimer, highlightedPassage = null;',
    'const savedQuotePassage = record => record;',
    'const captureQuotation = () => null;',
    'let maySavePosition = false, bookmarkFragment = "", userScrollIntentUntil = 0;',
    ...names.map(handler),
    'return { searchURL, navigateToSearch, openQuotation, selectedPassage, restoreLinkedQuotation,',
    '  initializeFind() { const linkedQuotationRestored = restoreLinkedQuotation();',
    findSetup,
    '    return linkedQuotationRestored; } };',
  ].join('\n');
  const actions = new Function('fixture', 'globalThis', code)(environment, globals);
  function frame() {
    const current = frames.splice(0);
    for (const callback of current) callback();
  }
  return {
    actions, window, nodes, records, controls, announced, selected, selections, registry,
    rangeReads, findSelections, writes, environment, frame,
    paintFindLater: () => navigation.select('p1'),
    setRangeAvailable(value) { rangeAvailable = value; },
    navigate(href) { location = new URL(href, location.href); },
    callbacks: () => callbacks,
    currentGeneration: () => generation,
    flush() {
      let count = 0;
      while (frames.length) { assert.ok(count++ < 10, 'Animation frames settle'); frame(); }
    },
  };
}

test('opening a saved quotation resolves fresh ranges after fallback find paint', () => {
  const view = fixture();
  assert.equal(view.actions.openQuotation(view.records[0], view.environment.search.dialog), true);
  assert.equal(view.rangeReads.length, 1, 'The source selector is checked before navigation');
  view.frame();
  assert.equal(view.selected.length, 0, 'Quotation painting waits for search rendering');
  view.frame();
  assert.equal(view.rangeReads.length, 2);
  assert.equal(view.selected.length, 1);
  assert.equal(view.selected[0].generation, view.currentGeneration());
  assert.equal(view.window.scrollY, 1020, 'The exact quotation wins over paragraph-top navigation');
  assert.equal(view.announced.at(-1), 'Saved quotation located.');
});

test('popstate quote restoration survives a later same-frame search restoration without pushing history', () => {
  for (const cssHighlights of [false, true]) {
    const view = fixture({ cssHighlights });
    assert.equal(view.actions.restoreLinkedQuotation(), true);
    // The search popstate/hashchange listeners run after the quotation listener.
    view.paintFindLater();
    view.frame();
    view.frame();
    const ranges = cssHighlights ? view.registry.get('reader-saved-quote').ranges : view.selected;
    assert.equal(ranges[0].generation, view.currentGeneration());
    assert.equal(view.window.scrollY, 1020);
    assert.equal(view.writes.filter(write => write.method === 'push').length, 0,
      'Restoring Back/Forward state must not create a new history destination');
  }
});


test('opening two quotations in the same passage preserves both history destinations', () => {
  const view = fixture({ href: 'https://edition.example/kissinger_thesis.html?q=free%20will&quote=quote-1#%701' });
  const original = view.window.location.href;
  view.actions.restoreLinkedQuotation();
  view.flush();
  assert.deepEqual(view.writes, [], 'Restoration keeps even the original URL encoding intact');
  view.actions.openQuotation(view.records[1]);
  view.flush();
  assert.equal(view.writes.length, 1);
  assert.equal(view.writes[0].method, 'push');
  assert.equal(view.window.location.searchParams.get('quote'), 'quote-2');
  assert.equal(view.window.location.searchParams.get('q'), 'free will');
  view.navigate(original);
  view.actions.restoreLinkedQuotation();
  view.flush();
  assert.equal(view.selected[0].quote, 'quote-1');
  assert.equal(view.writes.length, 1);
});

test('a limited native selection opens the full quotation until the reader selects other text', () => {
  const view = fixture({ singleRange: true });
  view.actions.openQuotation(view.records[0]);
  view.flush();
  assert.equal(view.selected.length, 1);
  assert.match(view.announced.at(-1), /first segment/);
  assert.equal(view.actions.selectedPassage(), view.records[0]);
  // A browser can update the same live Range object when the user extends a
  // selection. The saved fallback boundaries must still describe its old value.
  view.selected[0].endOffset++;
  assert.equal(view.actions.selectedPassage(), null);
  view.navigate('#p2');
  view.actions.restoreLinkedQuotation();
  assert.equal(view.selected.length, 1, 'Navigating leaves a manual selection alone');
});

test('leaving a quotation clears its highlight on search navigation and history traversal', () => {
  for (const cssHighlights of [false, true]) {
    const view = fixture({ cssHighlights });
    const painted = () => cssHighlights ? view.registry.has('reader-saved-quote') : !!view.selected.length;
    view.actions.restoreLinkedQuotation();
    view.flush();
    assert.ok(painted());
    view.actions.navigateToSearch(view.nodes.get('p2'));
    assert.equal(painted(), false);
    view.actions.openQuotation(view.records[0]);
    view.flush();
    view.navigate('?quote=missing#p1');
    view.actions.restoreLinkedQuotation();
    assert.equal(painted(), false);
  }
});

test('valid incoming q plus quote gives the quotation precedence; invalid quotes still reveal search matches', () => {
  const valid = fixture({ initialNavigation: false });
  assert.equal(valid.actions.initializeFind(), true);
  assert.equal(valid.findSelections.filter(call => call.options.scroll).length, 0,
    'Initialization must not schedule search scrolling after a valid quotation restore');
  valid.flush();
  assert.equal(valid.selected[0].generation, valid.currentGeneration());
  assert.equal(valid.window.scrollY, 1020);

  for (const fragment of ['?q=freedom&quote=missing#p1', '?q=freedom&quote=quote-1#p2']) {
    const invalid = fixture({ initialNavigation: false, href: 'https://edition.example/kissinger_thesis.html' + fragment });
    assert.equal(invalid.actions.initializeFind(), undefined);
    assert.equal(invalid.findSelections.filter(call => call.options.scroll).length, 1,
      'An unavailable or mismatched quotation must not suppress a valid search destination');
    invalid.flush();
    assert.equal(invalid.selected.length, 0);
  }
});

test('new search destinations discard quotation identity once, including within the same paragraph', () => {
  const view = fixture();
  const original = view.window.location.href;
  assert.equal(view.actions.searchURL().searchParams.get('quote'), 'quote-1',
    'Query/filter edits alone do not replace the current saved quotation destination');
  const result = view.actions.searchURL('p1');
  assert.equal(result.searchParams.get('quote'), null);
  assert.equal(result.searchParams.get('q'), 'freedom');
  assert.equal(result.searchParams.get('mode'), 'all');
  assert.equal(result.searchParams.get('scope'), 'text');

  view.actions.navigateToSearch(view.nodes.get('p1'));
  assert.equal(view.window.location.searchParams.get('quote'), null);
  assert.equal(view.window.location.hash, '#p1');
  assert.equal(view.writes.filter(write => write.method === 'push').length, 1,
    'Replacing quote identity within the same paragraph creates exactly one search step');
  view.flush();

  // Simulate traversing Back to the original URL: the actual quotation restore
  // must not push another entry and thereby erase the Forward destination.
  view.navigate(original);
  const pushes = view.writes.filter(write => write.method === 'push').length;
  assert.equal(view.actions.restoreLinkedQuotation(), true);
  view.flush();
  assert.equal(view.writes.filter(write => write.method === 'push').length, pushes);
  assert.equal(view.selected[0].quote, 'quote-1');
});

test('find bar navigation uses the same quote-clearing reader destination handler', () => {
  const view = fixture({ initialNavigation: false });
  view.actions.initializeFind();
  view.flush();
  const callbacks = view.callbacks();
  assert.equal(typeof callbacks.navigateTo, 'function');
  callbacks.navigateTo(view.nodes.get('p1'));
  assert.equal(view.window.location.searchParams.get('quote'), null);
  assert.equal(view.window.location.searchParams.get('mode'), 'all');
  assert.equal(view.window.location.searchParams.get('scope'), 'text');
  assert.equal(view.writes.filter(write => write.method === 'push').length, 1);
});

test('pending quotation paints cannot override newer search destinations or other saved quotations', () => {
  const search = fixture();
  search.actions.openQuotation(search.records[0]);
  search.actions.navigateToSearch(search.nodes.get('p1'));
  search.flush();
  assert.equal(search.selected.length, 0, 'An obsolete quote must not paint after same-paragraph search navigation');
  assert.equal(search.rangeReads.length, 1, 'The obsolete destination is rejected before resolving or painting');

  const newer = fixture();
  newer.actions.openQuotation(newer.records[0]);
  newer.actions.openQuotation(newer.records[1]);
  newer.flush();
  assert.equal(newer.selected.length, 1);
  assert.equal(newer.selected[0].quote, 'quote-2');
  assert.ok(newer.selections.every(range => range.quote === 'quote-2'));
});

test('a selector that disappears before painting is reported instead of using stale ranges', () => {
  const view = fixture();
  view.actions.openQuotation(view.records[0]);
  view.frame();
  view.setRangeAvailable(false);
  view.frame();
  assert.equal(view.selected.length, 0);
  assert.match(view.announced.at(-1), /no longer matches its saved location/);
});

test('quotations remain navigable when browser history is unavailable', () => {
  const view = fixture({
    historyAvailable: false,
    href: 'https://edition.example/kissinger_thesis.html?q=freedom#p1',
  });
  assert.equal(view.actions.openQuotation(view.records[0]), true);
  view.flush();
  assert.equal(view.selected[0].quote, 'quote-1');
  assert.equal(view.selected[0].generation, view.currentGeneration());
  assert.equal(view.window.scrollY, 1020);
});
