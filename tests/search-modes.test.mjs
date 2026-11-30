import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
const { normalizeMode, prepareQuery, findQueryRanges, makeExcerptParts } = context.ReaderSearch;
const matchedText = (text, query, mode) =>
  Array.from(findQueryRanges(text, prepareQuery(query, mode)), range => text.slice(range.start, range.end));

test('default and invalid modes preserve existing exact phrase matching', () => {
  const text = 'Freedom and necessity; freedom necessity.';
  assert.equal(normalizeMode('unknown'), 'phrase');
  assert.deepEqual(matchedText(text, 'freedom necessity'), ['freedom necessity']);
  assert.deepEqual(matchedText(text, 'freedom necessity', 'unknown'), ['freedom necessity']);
  assert.equal(findQueryRanges(text, prepareQuery(' \n\t ', 'all')).length, 0);
});

test('all words requires every term in one passage, independently of word order', () => {
  const text = 'Necessity and moral freedom coexist.';
  assert.deepEqual(matchedText(text, 'freedom necessity', 'all'), ['Necessity', 'freedom']);
  assert.equal(findQueryRanges(text, prepareQuery('freedom history', 'all')).length, 0);
  assert.equal(findQueryRanges('Freedom alone.', prepareQuery('freedom necessity', 'all')).length, 0);
  assert.equal(findQueryRanges('Necessity alone.', prepareQuery('freedom necessity', 'all')).length, 0);
});

test('any word returns the union of literal terms and never treats punctuation as operators', () => {
  assert.deepEqual(matchedText('Freedom, history, and necessity.', 'necessity freedom', 'any'), ['Freedom', 'necessity']);
  assert.deepEqual(matchedText('Kant’s “moral–law” and freedom.', "kant's moral-law", 'all'), ['Kant’s', 'moral–law']);
  assert.deepEqual(matchedText('Literal .* and [a]+ are here.', '.* [a]+', 'all'), ['.*', '[a]+']);
  assert.equal(findQueryRanges('Everything matches nothing.', prepareQuery('.* [a]+', 'any')).length, 0);
});

test('word modes retain documented substring matching and deduplicate normalized terms', () => {
  const query = prepareQuery('KANT kant Kant', 'all');
  assert.equal(query.terms.length, 1);
  assert.deepEqual(matchedText('Kant and Kantian ideas.', query.text, query.mode), ['Kant', 'Kant']);
  assert.deepEqual(matchedText('moral–law and moral-law', 'moral-law moral–law', 'any'), ['moral–law', 'moral-law']);
});

test('overlapping terms merge only matched characters, preserving gaps between words', () => {
  const text = 'History is historical, with freedom.';
  const ranges = findQueryRanges(text, prepareQuery('history hist freedom', 'any'));
  assert.deepEqual(Array.from(ranges, range => text.slice(range.start, range.end)), ['History', 'hist', 'freedom']);
  const parts = makeExcerptParts(text, ranges);
  assert.deepEqual(Array.from(parts.filter(part => part.match), part => part.text), ['History', 'hist', 'freedom']);
  assert.equal(parts.map(part => part.text).join(''), text);
  assert.ok(parts.some(part => !part.match && part.text.includes('with')));
});

test('compound matching retains original Unicode and discretionary-hyphen boundaries', () => {
  const text = 'İstanbul, cafe\u0301, and respon\u00adsibility.';
  assert.deepEqual(matchedText(text, 'café responsibility i', 'all'), ['İ', 'cafe\u0301', 'respon\u00adsibility']);
  assert.deepEqual(matchedText('İ', 'i i\u0307', 'all'), ['İ']);
  assert.deepEqual(matchedText('😀 Kant and 가', '가 KANT', 'all'), ['Kant', '가']);
});

test('result limits never turn a missing all-words term into a match', () => {
  const text = 'freedom '.repeat(2000) + 'necessity';
  assert.equal(findQueryRanges(text, prepareQuery('freedom absent', 'all'), undefined, 1).length, 0);
  assert.equal(findQueryRanges(text, prepareQuery('freedom necessity', 'all'), undefined, 1).length, 1);
  assert.equal(findQueryRanges(text, prepareQuery('freedom necessity', 'any'), undefined, 0).length, 0);
});

test('compound excerpts stay bounded and never highlight unmatched connecting text', () => {
  const text = 'Before '.repeat(40) + 'freedom and necessity' + ' after'.repeat(40);
  const parts = makeExcerptParts(text, findQueryRanges(text, prepareQuery('freedom necessity', 'all')), 30);
  assert.deepEqual(Array.from(parts.filter(part => part.match), part => part.text), ['freedom', 'necessity']);
  assert.equal(parts[0].text, '…');
  assert.equal(parts.at(-1).text, '…');
  assert.ok(parts.some(part => !part.match && part.text === ' and '));
  assert.ok(parts.map(part => part.text).join('').length <= 80);
  assert.equal(makeExcerptParts(text, []).length, 0);
});

test('short excerpts include an entire match that crosses their context boundary', () => {
  const text = 'a freedom ' + 'x'.repeat(100);
  const parts = makeExcerptParts(text, findQueryRanges(text, prepareQuery('a freedom', 'all')), 4);
  assert.deepEqual(Array.from(parts.filter(part => part.match), part => part.text), ['a', 'freedom']);
  assert.ok(parts.at(-1).text === '…');
});

test('repetitive and overlapping matches cannot expand an excerpt without a bound', () => {
  for (const query of ['a', 'aa a', 'aaa aa']) {
    const text = 'a'.repeat(50000);
    const ranges = findQueryRanges(text, prepareQuery(query, 'all'));
    const parts = makeExcerptParts(text, ranges);
    assert.ok(parts.map(part => part.text).join('').length <= 402);
    assert.ok(parts.every(part => !part.match || /^a+$/u.test(part.text)));
    assert.equal(parts.at(-1).text, '…');
  }
});

test('a match containing long source whitespace stays bounded without changing its range', () => {
  const text = 'moral' + ' \n\t'.repeat(10000) + 'law';
  const ranges = findQueryRanges(text, prepareQuery('moral law'));
  assert.equal(ranges.length, 1);
  assert.equal(text.slice(ranges[0].start, ranges[0].end), text);
  const parts = makeExcerptParts(text, ranges);
  assert.ok(parts.map(part => part.text).join('').length <= 402);
  assert.equal(parts.filter(part => part.match).map(part => part.text).join(''), text.slice(0, 400));
  assert.equal(parts.at(-1).text, '…');
});

test('an excerpt cap does not split a UTF-16 surrogate pair', () => {
  const text = 'a' + '😀'.repeat(300);
  const parts = makeExcerptParts(text, findQueryRanges(text, prepareQuery(text)), 0);
  const visible = parts.filter(part => part.match).map(part => part.text).join('');
  assert.ok(visible.length <= 400);
  assert.equal(visible, 'a' + '😀'.repeat(199));
});
