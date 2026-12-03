import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { buildFacsimileComparison } from '../scripts/facsimile-comparison.mjs';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { passageEvidence, readConcordance } from '../scripts/page-concordance.mjs';
import { printedCitationScans, sourceScanMatches } from '../scripts/source-facsimile.mjs';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const commonJS = { exports: {} };
vm.runInNewContext(read('assets/facsimile-comparison.js'), { module: commonJS, URL, URLSearchParams });
const { validateCatalog } = commonJS.exports;

test('both publication roots embed the complete checked comparison without external runtime dependencies', () => {
  const root = read('facsimile.html');
  assert.equal(root, read('docs/facsimile.html'));
  const embedded = root.match(/<script id="facsimile-comparison-data" type="application\/json">([\s\S]*?)<\/script>/u)?.[1];
  assert.ok(embedded);
  assert.doesNotMatch(embedded, /[<>&\u2028\u2029]/u, 'JSON cannot terminate its script container');
  const data = validateCatalog(JSON.parse(embedded));
  const passageTexts = new Map();
  const { sourceNotes } = renderMarkdown(read('docs/kissinger_thesis.md'), {
    xhtmlOut: true, pageConcordance: { passageTexts },
  });
  const expected = buildFacsimileComparison({
    leaves: readConcordance().leaves, evidence: passageEvidence(), passageTexts, sourceNotes,
    noteMatches: sourceScanMatches(sourceNotes, JSON.parse(read('content/facsimile-notes.json'))),
    citationScans: printedCitationScans(sourceNotes),
  });
  assert.deepEqual(data, JSON.parse(JSON.stringify(expected)), 'No complete paragraph, note or citation was omitted');
  for (const asset of ['facsimile-comparison.js', 'facsimile-comparison.css']) {
    assert.equal(read('assets/' + asset), read('docs/assets/' + asset));
    assert.ok(root.includes('assets/' + asset));
  }
  assert.equal(read('assets/facsimile-quotation-context.js'), read('docs/assets/facsimile-quotation-context.js'));
  assert.ok(read('assets/facsimile-comparison.js').includes("import('./facsimile-quotation-context.js')"));
  assert.ok(root.includes('id="comparison-context"'));
  assert.doesNotMatch(root, /<(?:img|iframe)\b/iu, 'Original images are created only by a reader action');
});

test('comparison retains all static page destinations, note lookups and original scan links', () => {
  const html = read('facsimile.html');
  const rows = [...html.matchAll(/<tr id="scan-n(\d+)"[^>]*>([\s\S]*?)<\/tr>/gu)];
  assert.equal(rows.length, 400);
  for (const [index, [, leaf, body]] of rows.entries()) {
    assert.equal(Number(leaf), index);
    assert.match(body, new RegExp('data-compare-leaf="' + leaf + '"[^>]* hidden'));
    assert.ok(body.includes('href="?leaf=' + leaf + '#comparison"'));
    assert.ok(body.includes('/page/n' + leaf + '/mode/1up'));
  }
  assert.ok(html.includes('<section id="comparison" aria-labelledby="comparison-title" hidden>'));
  assert.ok(html.includes('id="scan-n100-note-2" data-printed-note="2"'));
  assert.ok(html.includes('id="page-lookup" hidden'));
  assert.ok(html.includes('Images are not part of the saved offline edition'));
});
