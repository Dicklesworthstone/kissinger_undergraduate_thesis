import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8');
const context = vm.createContext({ module: { exports: {} } });
vm.runInContext(source, context);
const { normalizeText, prepareText, findLiteralRange, findAllLiteralRanges, makeExcerpt } = context.ReaderSearch;
const matchText = (text, query, prepared) => {
  const range = findLiteralRange(text, query, prepared);
  return range ? text.slice(range.start, range.end) : null;
};

test('browser and CommonJS consumers receive the same dependency-free search core', () => {
  assert.equal(context.module.exports, context.ReaderSearch);
  assert.equal(normalizeText(' \t freedom\u00a0and\n responsibility  '), 'freedom and responsibility');
});

test('ordinary quotation marks and dashes find the typeset text without changing excerpts', () => {
  const text = 'A discussion of Kant’s “moral–law” and Spengler’s philosophy.';
  const query = 'KANT\'S "MORAL-LAW"';
  const range = findLiteralRange(text, query);
  assert.equal(text.slice(range.start, range.end), 'Kant’s “moral–law”');
  assert.equal(makeExcerpt(text, range).match, 'Kant’s “moral–law”');
  for (const dash of ['-', '‐', '‑', '‒', '–', '—', '−']) {
    assert.equal(matchText('pre-assertional logic', 'pre' + dash + 'assertional'), 'pre-assertional');
  }
});

test('collapsed spaces and nonbreaking spaces retain exact original match boundaries', () => {
  const text = 'Before: moral\u00a0 \n\t law. After.';
  assert.equal(matchText(text, 'moral law'), 'moral\u00a0 \n\t law');
  assert.equal(matchText(text, 'MORAL\nLAW'), 'moral\u00a0 \n\t law');
  assert.equal(matchText('\r\n law', 'law'), 'law');
});

test('canonical Unicode forms and length-changing case mappings preserve source offsets', () => {
  const text = 'İstanbul, cafe\u0301, and Kant';
  assert.equal(matchText(text, 'KANT'), 'Kant');
  assert.equal(matchText(text, 'i'), 'İ');
  assert.equal(matchText(text, 'café'), 'cafe\u0301');
  assert.equal(matchText('café', 'cafe\u0301'), 'café');
  assert.equal(matchText('😀 Kant', 'kant'), 'Kant');
  assert.equal(matchText('가 and 가', '가'), '가');
});

test('literal queries cannot become regular expressions or wildcard searches', () => {
  assert.equal(matchText('Kant, freedom, and necessity.', '.*'), null);
  assert.equal(matchText('Literal [a]+ (.*) text.', '[a]+ (.*)'), '[a]+ (.*)');
  assert.equal(findLiteralRange('anything', ''), null);
  assert.equal(findLiteralRange('anything', ' \u00a0\n '), null);
  assert.equal(matchText('moral law', 'law moral'), null);
});

test('discretionary hyphens do not hide words and all matches retain their own source ranges', () => {
  assert.equal(matchText('respon\u00adsibility', 'responsibility'), 'respon\u00adsibility');
  const text = 'Kant’s theory and KANT\'S theory.';
  const prepared = prepareText(text);
  const query = prepareText("kant's");
  const ranges = findAllLiteralRanges(text, query, prepared);
  assert.deepEqual(Array.from(ranges, range => text.slice(range.start, range.end)), ['Kant’s', "KANT'S"]);
  assert.equal(findAllLiteralRanges(text, query, prepared, 1).length, 1);
  assert.equal(matchText(text, query, prepared), 'Kant’s');
  assert.equal(matchText(text, query, text.toLowerCase()), 'Kant’s');
});

test('older browsers without Intl.Segmenter still match canonical Latin characters', () => {
  const fallback = vm.createContext({ Intl: {} });
  vm.runInContext(source, fallback);
  const text = 'cafe\u0301 and Kant’s ideas';
  const range = fallback.ReaderSearch.findLiteralRange(text, 'café');
  assert.equal(text.slice(range.start, range.end), 'cafe\u0301');
  const later = fallback.ReaderSearch.findLiteralRange(text, "Kant's ideas");
  assert.equal(text.slice(later.start, later.end), 'Kant’s ideas');
});
