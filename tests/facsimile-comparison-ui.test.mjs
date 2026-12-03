import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const commonJS = { exports: {} };
vm.runInNewContext(readFileSync(new URL('../assets/facsimile-comparison.js', import.meta.url), 'utf8'),
  { module: commonJS, URL, URLSearchParams });
const { validateCatalog, witnessParts, validLeaf, leafFromURL, comparisonURL, comparisonState, hasTarget, clampZoom, scanURLs } = commonJS.exports;
const plain = value => JSON.parse(JSON.stringify(value));

function catalog() {
  return { version: 1,
    pages: [
      { leaf: 0, label: 'Title page', passages: [], notes: [] },
      { leaf: 1, label: 'Printed page 228',
        passages: [{ id: 'p-first', witness: 'history and freedom' }],
        notes: [{ id: 'source-note-short', witness: null,
          citations: [{ number: 1, referenceId: 'fnref1:1', passageId: 'p-first', section: 'Chapter › Section' }] }] },
      { leaf: 2, label: 'Printed page 228', passages: [],
        notes: [{ id: 'source-note-unlinked', witness: 'original note wording', citations: [] }] },
    ],
    passages: { 'p-first': { text: 'Before history and freedom. A complete paragraph, including words on the next page.' } },
    notes: {
      'source-note-short': { label: 'short', text: 'Op. cit., p. 12.', linked: true },
      'source-note-unlinked': { label: 'unlinked', text: 'The original note wording remains available.', linked: false },
    },
  };
}

test('comparison renders exact witness slices without changing punctuation, whitespace or surrounding text', () => {
  const text = 'Before café and 雪: “individual\n freedom”—after, <the full paragraph>.';
  const witness = '“individual\n freedom”';
  const parts = witnessParts(text, witness);
  assert.equal(parts.map(part => part.text).join(''), text);
  assert.deepEqual(plain(parts.filter(part => part.match)), [{ text: witness, match: true }]);
  assert.deepEqual(plain(witnessParts(text, null)), [{ text, match: false }]);
  for (const invalid of ['', 'individual freedom', 'missing']) assert.throws(() => witnessParts(text, invalid), /comparison data/);
  assert.throws(() => witnessParts('same words, same words', 'same words'), /comparison data/);
});

test('comparison validates independent note witnesses and printed citation positions before using the data', () => {
  const input = catalog();
  assert.equal(validateCatalog(input), input);
  assert.equal(input.pages[1].label, input.pages[2].label);
  assert.equal(input.pages[1].notes[0].witness, null);
  assert.equal(input.notes['source-note-unlinked'].linked, false);
  const invalid = mutate => { const changed = catalog(); mutate(changed); return () => validateCatalog(changed); };
  assert.throws(invalid(data => data.version = 2), /comparison data/);
  assert.throws(invalid(data => data.pages[2].leaf = 1), /comparison data/);
  assert.throws(invalid(data => data.pages[1].passages[0].witness = 'inferred words'), /comparison data/);
  assert.throws(invalid(data => data.pages[1].passages.push(data.pages[1].passages[0])), /comparison data/);
  assert.throws(invalid(data => delete data.notes['source-note-short']), /comparison data/);
  assert.throws(invalid(data => data.pages[2].notes[0].witness = null), /comparison data/);
  assert.throws(invalid(data => data.pages[1].notes[0].citations[0].referenceId = 'javascript:bad()'), /comparison data/);
  assert.throws(invalid(data => data.pages[1].notes[0].citations[0].number = 0), /comparison data/);
  assert.throws(invalid(data => data.notes['source-note-short'].linked = false), /comparison data/);
  assert.throws(invalid(data => data.pages[2].notes.push(data.pages[1].notes[0])), /comparison data/);
});

test('comparison leaf selection preserves repeated printed page numbers and existing note lookup links', () => {
  const base = 'https://example.test/edition/facsimile.html';
  assert.equal(leafFromURL(base + '?leaf=233#comparison', 400), 233);
  assert.equal(leafFromURL(base + '?leaf=234#comparison', 400), 234);
  assert.equal(leafFromURL(base + '?leaf=233#scan-n234', 400), 234);
  assert.equal(leafFromURL(base + '?leaf=233#scan-n100-note-2', 400), 100);
  assert.equal(leafFromURL(base + '#scan-n286-source-note-2_7', 400), 286);
  for (const leaf of ['-1', '400', '1.2', '1e2', '01', ' 2', 'Infinity', 'bad']) {
    assert.equal(leafFromURL(base + '?leaf=' + encodeURIComponent(leaf), 400), null, leaf);
  }
  assert.equal(leafFromURL(base + '#scan-n99999', 400), null);
  assert.equal(leafFromURL(base, 400), null);
  assert.equal(validLeaf(0, 400), 0);
  assert.equal(validLeaf(399, 400), 399);
  assert.equal(validLeaf(null, 400), null);
  const link = new URL(comparisonURL(base + '?other=kept#scan-n2', 234, 400));
  assert.equal(link.pathname, '/edition/facsimile.html');
  assert.equal(link.searchParams.get('other'), 'kept');
  assert.equal(link.searchParams.get('leaf'), '234');
  assert.equal(link.hash, '#comparison');
});

test('original scan links are fixed to this item and valid integer leaves', () => {
  const urls = scanURLs(162, 400);
  assert.equal(urls.original, 'https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant/page/n162/mode/1up');
  assert.equal(urls.image, 'https://archive.org/download/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant/page/n162_w1200.jpg');
  for (const leaf of [-1, 400, 1.5, NaN, '../other', '2?redirect=https://example.test']) {
    assert.throws(() => scanURLs(leaf, 400), /comparison data/);
    assert.throws(() => comparisonURL('https://example.test/facsimile.html', leaf, 400), /comparison data/);
  }
});

test('contextual comparison links select only evidence documented on the requested leaf', () => {
  const data = catalog();
  const base = 'https://example.test/edition/facsimile.html';
  assert.equal(leafFromURL(base + '?compare=n1', 3), 1);
  assert.equal(leafFromURL(base + '?compare=n1#scan-n2', 3), 2, 'Static index fragments retain precedence');
  for (const value of ['n-1', 'n3', 'n01', 'n1.2', '1', 'nInfinity']) {
    assert.equal(leafFromURL(base + '?compare=' + value, 3), null);
  }
  assert.deepEqual(plain(comparisonState(base + '?compare=n1&passage=p-first#scan-n1', data)),
    { leaf: 1, passage: 'p-first', missing: false });
  assert.deepEqual(plain(comparisonState(base + '?leaf=1&passage=p-first#comparison', data)),
    { leaf: 1, passage: 'p-first', missing: false }, 'Legacy page selection also accepts exact context');
  assert.deepEqual(plain(comparisonState(base + '?compare=n2&passage=p-first#scan-n2', data)),
    { leaf: 2, passage: '', missing: true }, 'A repeated printed number never transfers a paragraph association');
  assert.equal(hasTarget(data.pages[1], 'source-note-short'), true);
  assert.equal(hasTarget(data.pages[2], 'source-note-short'), false);
  assert.deepEqual(plain(comparisonState(base + '?compare=n1#scan-n1-note-1', data)),
    { leaf: 1, passage: 'source-note-short', missing: false }, 'Printed citation evidence supports short notes without inventing a text match');
  assert.deepEqual(plain(comparisonState(base + '?compare=n2#scan-n2-source-note-unlinked', data)),
    { leaf: 2, passage: 'source-note-unlinked', missing: false });
  assert.deepEqual(plain(comparisonState(base + '?compare=n1&passage=missing#scan-n1-note-1', data)),
    { leaf: 1, passage: '', missing: true }, 'An invalid explicit request is never silently replaced by another note');
  assert.deepEqual(plain(comparisonState(base + '?compare=n1#scan-n1-%E0%A4%A', data)),
    { leaf: 1, passage: '', missing: false }, 'A malformed fragment cannot break navigation');
});

test('contextual navigation removes stale targets and retains both supported URL conventions', () => {
  const base = 'https://example.test/edition/facsimile.html';
  const targeted = new URL(comparisonURL(base + '?other=kept&leaf=1#comparison', 1, 3, 'source-note-short'));
  assert.equal(targeted.searchParams.get('compare'), 'n1');
  assert.equal(targeted.searchParams.get('passage'), 'source-note-short');
  assert.equal(targeted.searchParams.has('leaf'), false);
  assert.equal(targeted.searchParams.get('other'), 'kept');
  assert.equal(targeted.hash, '#scan-n1', 'Shared contextual URLs retain a static index fallback');
  const next = new URL(comparisonURL(targeted.href, 2, 3));
  assert.equal(next.searchParams.get('compare'), 'n2');
  assert.equal(next.searchParams.has('passage'), false);
  assert.equal(next.hash, '#scan-n2');
  const legacy = new URL(comparisonURL(base + '?leaf=1#comparison', 2, 3));
  assert.equal(legacy.searchParams.get('leaf'), '2');
  assert.equal(legacy.searchParams.has('compare'), false);
  assert.equal(legacy.hash, '#comparison');
  assert.throws(() => comparisonURL(base, 1, 3, 'not a source anchor'), /comparison data/);
});

test('image zoom covers fifty to three hundred percent in bounded quarter-width steps', () => {
  assert.equal(clampZoom(0), 50);
  assert.equal(clampZoom(325), 300);
  assert.equal(clampZoom(124), 125);
  for (let value = 50; value <= 300; value += 25) assert.equal(clampZoom(value), value);
  for (const value of [null, '100', NaN, Infinity]) assert.throws(() => clampZoom(value), /comparison data/);
});
