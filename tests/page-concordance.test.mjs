import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { addPageConcordance, leafUrl, readConcordance } from '../scripts/page-concordance.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('scan rows preserve repeated and reversed page labels, including leaves without a witness', () => {
  const { leaves } = readConcordance();
  assert.deepEqual(leaves.map(row => row.leaf), Array.from({ length: 400 }, (_, i) => i));
  for (const [label, expected] of [['228', [233, 234]], ['363', [372, 373]],
    ['289', [297]], ['290', [296]], ['I', [2]], ['29', []], ['30', []]]) {
    assert.deepEqual(leaves.filter(row => row.label === label).map(row => row.leaf), expected);
  }
  const page = read('facsimile.html');
  assert.equal(page, read('docs/facsimile.html'));
  assert.equal((page.match(/<tr id="scan-n/g) || []).length, leaves.length);
  for (const entry of leaves) {
    const row = page.match(new RegExp('<tr id="scan-n' + entry.leaf + '"[^>]*>(.*?)</tr>'))?.[1];
    assert.ok(row?.includes('href="' + leafUrl(entry.leaf) + '"'));
    if (entry.passage) {
      assert.equal(entry.witness.split(' ').length, 10);
      assert.ok(row.includes(entry.witness));
      assert.ok(row.includes('kissinger_thesis.html#' + entry.passage));
    } else {
      assert.ok(row.includes('No verified prose match'));
      assert.ok(!row.includes('kissinger_thesis.html#'));
    }
  }
});

test('the reader exposes each verified scan beside its passage and keeps links outside the text', () => {
  const web = read('kissinger_thesis.html');
  const matched = readConcordance().leaves.filter(entry => entry.passage);
  assert.ok(matched.length >= 380);
  assert.equal((web.match(/<p class="related-reading scan-passage"/g) || []).length,
    new Set(matched.map(entry => entry.passage)).size);
  for (const entry of matched) {
    const start = web.indexOf('id="' + entry.passage + '"');
    assert.ok(start > 0);
    const end = web.indexOf('</p>', start);
    const control = web.slice(end + 4, web.indexOf('</p>', end + 4));
    assert.ok(control.includes('href="' + leafUrl(entry.leaf) + '"'), entry.passage);
    assert.ok(control.includes('href="facsimile.html#scan-n' + entry.leaf + '"'));
    assert.ok(control.includes('data-reader-exclude'));
  }
  assert.throws(() => addPageConcordance([]), /Missing facsimile passage/);
});
