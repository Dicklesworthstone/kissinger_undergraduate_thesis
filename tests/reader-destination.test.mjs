import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8');
const context = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
vm.runInNewContext(source, context);
const { sharedSelector } = context.module.exports;

function handler(name, environment) {
  const start = source.indexOf('    function ' + name + '(');
  const end = source.indexOf('\n    }\n', start);
  assert.ok(start >= 0 && end > start, 'Reader handler exists: ' + name);
  return new Function(...Object.keys(environment), source.slice(start, end + 7) + '\nreturn ' + name + ';')
    (...Object.values(environment));
}

test('a saved quotation keeps its identity when its shared link can no longer verify changed source text', () => {
  const quote = { id: 'quote-saved-original', parts: [{ anchor: 'p-original', start: 0,
    exact: 'The original words.', prefix: '', suffix: ' Following context.' }] };
  const saved = { documentId: 'thesis', anchor: 'p-original', name: 'Private name', note: 'Private interpretation', quote };
  const target = { id: saved.anchor };
  let reads = 0;
  const find = handler('sharedBookmark', {
    reader: { contains: node => node === target }, documentId: 'thesis', storage: {},
    collectBookmarks: () => [saved], sharedSelector,
    readSharedQuotation: () => { reads++; return null; },
    blockSelector: 'p', passageById: new Map(),
  });
  assert.equal(find(sharedSelector(quote.parts), target), saved,
    'Keep the original entry for openQuotation to validate; do not replace its text or private notes');
  assert.equal(reads, 0);
  assert.equal(find(sharedSelector(quote.parts) + '.0-1', target), null,
    'A different or tampered link cannot inherit a saved entry');
  assert.equal(reads, 1);
  assert.equal(find(sharedSelector(quote.parts), { id: 'p-elsewhere' }), null);
});

test('unknown shared links still require verified text and cannot borrow another document’s saved notes', () => {
  const quote = { id: 'shared-quote-verified', parts: [{ anchor: 'p-one', start: 0,
    exact: 'Verified quotation.', prefix: '', suffix: '' }] };
  const saved = { documentId: 'outline', anchor: 'p-one', name: 'Private name', note: 'Private note', quote };
  const target = { id: 'p-one' };
  let verified = false;
  const find = handler('sharedBookmark', {
    reader: { contains: node => node === target }, documentId: 'thesis', storage: {},
    collectBookmarks: () => [saved], sharedSelector,
    readSharedQuotation: () => verified ? quote : null,
    blockSelector: 'p', passageById: new Map([['p-one', { section: 'Original chapter' }]]),
  });
  const selector = sharedSelector(quote.parts);
  assert.equal(find(selector, target), null);
  verified = true;
  assert.deepEqual(find(selector, target), {
    documentId: 'thesis', anchor: 'p-one', section: 'Original chapter', quote, fromSharedLink: true,
  });
});

test('incidental layout movement cannot replace an explicitly linked notebook passage', () => {
  const target = { id: 'the-argument', getBoundingClientRect: () => ({ top: -60, bottom: -10 }) };
  const passage = { node: target, text: 'The argument', section: 'The argument' };
  const environment = {
    bookmarkFragment: '#the-argument', hashTarget: () => target,
    window: { location: { search: '' }, innerHeight: 844 }, URLSearchParams,
    header: { getBoundingClientRect: () => ({ bottom: 190 }) },
    collectBookmarks: () => [], storage: {}, documentId: 'thesis', passages: [passage],
  };
  assert.equal(handler('visibleLinkedPassage', environment)(), passage,
    'Notebook markers or native dialog restoration can move a linked heading without changing the chosen passage');
  assert.equal(handler('visibleLinkedPassage', { ...environment, bookmarkFragment: '' })(), null,
    'Real reading scroll clears the explicit destination before the toolbar chooses a visible passage');
});
