import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const readerSource = readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8');
const searchContext = {};
vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), searchContext);
const { normalizeText, prepareText, findLiteralRange, prepareQuery, findQueryRanges } = searchContext.ReaderSearch;

function section(start, end) {
  const first = readerSource.indexOf(start);
  const last = readerSource.indexOf(end, first);
  assert.ok(first >= 0 && last > first, 'The actual reader handler must be present');
  return readerSource.slice(first, last);
}

test('typing clears stale reader results and disables passage navigation before the debounce runs', () => {
  let input;
  let scheduled;
  let searches = 0;
  let clearedResults = 0;
  let editionUpdates = 0;
  const calls = [];
  const state = {
    searchInput: { value: '  Spengler  ', addEventListener(_type, handler) { input = handler; } },
    searchResults: { replaceChildren() { clearedResults++; } },
    searchMatches: [{ passage: { node: { id: 'old-result' } } }],
    shownMatches: 20, searchMore: { hidden: false }, searchStatus: { textContent: '' },
    searchTimer: 17, normalizeText, searchMode: { value: 'phrase' }, searchScope: { value: 'all' }, cleanSearchScope: value => value,
    updateEditionSearch() { editionUpdates++; },
    clearTimeout(id) { calls.push(['clear', id]); },
    setTimeout(callback, delay) { scheduled = callback; calls.push(['schedule', delay]); return 18; },
    runSearch() { searches++; },
    readingFindNavigation: { setMatches(query, matches, options) { calls.push(['query', query, matches.length, options.searching]); } },
  };
  vm.runInNewContext(section("    searchInput.addEventListener('input'", "    searchInput.addEventListener('keydown'"), state);
  input();
  assert.equal(clearedResults, 1, 'A result for the old phrase is no longer clickable');
  assert.equal(editionUpdates, 1);
  assert.equal(state.searchMatches.length, 0);
  assert.equal(state.shownMatches, 0);
  assert.equal(state.searchMore.hidden, true);
  assert.equal(state.searchStatus.textContent, 'Searching…');
  assert.deepEqual(calls, [['query', 'Spengler', 0, true], ['clear', 17], ['schedule', 140]]);
  assert.equal(searches, 0, 'The expensive full search stays debounced');
  scheduled();
  assert.equal(searches, 1);
});

test('ordinary contents, bookmark, and footnote navigation synchronize the reading search', () => {
  const calls = [];
  const frames = [];
  const target = { id: 'new-passage' };
  const state = {
    URL, clearQuotationHighlight() {},
    reader: { contains: node => node === target },
    maySavePosition: false, bookmarkFragment: '#old-passage', userScrollIntentUntil: 1,
    closeDialog(dialog, restore) { calls.push(['close', dialog, restore]); },
    window: {
      location: new URL('https://edition.example/thesis.html?quote=old#old-passage'),
      history: { pushState(_state, _title, url) { calls.push(['history', url.search, url.hash]); } },
    },
    readingFindNavigation: { select(id) { calls.push(['select', id]); } },
    requestAnimationFrame(callback) { frames.push(callback); },
  };
  vm.runInNewContext(section('    function navigateTo(', '    // Assign each text node'), state);
  const dialog = { open: true };
  state.navigateTo(target, dialog);
  assert.equal(state.maySavePosition, true);
  assert.equal(state.bookmarkFragment, '#new-passage');
  assert.equal(state.userScrollIntentUntil, 0);
  assert.deepEqual(calls, [['close', dialog, false], ['history', '', '#new-passage'], ['select', 'new-passage']]);
  assert.equal(frames.length, 1);
  state.navigateTo({ id: 'outside-the-reader' });
  assert.equal(calls.length, 3, 'Unrelated anchors do not mutate reading search state');
});

test('restoring a URL cancels pending reader input and refreshes matches without writing history', () => {
  const calls = [];
  const node = { id: 'kant-passage', closest: () => null };
  const text = 'Kant and moral freedom';
  const state = {
    searchInput: { value: 'Kant' }, searchStatus: { textContent: '' },
    searchResults: { replaceChildren() { calls.push('clear results'); } },
    searchMatches: [], shownMatches: 0, searchMore: { hidden: false }, searchTimer: 17,
    normalizeText, prepareText, findLiteralRange, prepareQuery, findQueryRanges,
    searchMode: { value: 'phrase' }, searchScope: { value: 'all' }, cleanSearchScope: value => value,
    updateSearchURL() { calls.push('unexpected URL write'); },
    passages: [{ node, text, prepared: prepareText(text) }],
    clearTimeout(id) { calls.push(['cancel debounce', id]); },
    updateEditionSearch() { calls.push('update edition link'); },
    appendResults() { calls.push('render results'); },
    readingFindNavigation: { setMatches(query, matches, options) {
      calls.push(['set matches', query, Array.from(matches, match => match.passage.node.id), options.writeHistory]);
    } },
  };
  vm.runInNewContext(section('    function runSearch(', "    searchInput.addEventListener('input'"), state);
  state.runSearch(false);
  assert.deepEqual(calls[0], ['cancel debounce', 17]);
  assert.equal(state.searchMatches.length, 1);
  assert.deepEqual(calls.at(-1), ['set matches', 'Kant', ['kant-passage'], false]);
  state.searchInput.value = '';
  state.runSearch(false);
  assert.equal(state.searchMatches.length, 0);
  assert.deepEqual(calls.at(-1), ['set matches', '', [], false]);
});
