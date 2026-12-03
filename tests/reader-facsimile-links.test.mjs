import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { comparisonHref, passageEvidence, readConcordance } from '../scripts/page-concordance.mjs';
import { printedCitationScans } from '../scripts/source-facsimile.mjs';

const source = readFileSync(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const web = renderMarkdown(source, { pageConcordance: true });
const comparisons = html => [...html.matchAll(/href="(facsimile\.html\?compare=[^"]+)"/g)]
  .map(([, href]) => new URL(href.replaceAll('&amp;', '&'), 'https://edition.example/repository/'));

test('every reader comparison retains its exact matched paragraph and original index destination', () => {
  const matches = new Map();
  const include = (id, leaf) => {
    if (!matches.has(id)) matches.set(id, new Set());
    matches.get(id).add(leaf);
  };
  for (const entry of readConcordance().leaves) if (entry.passage) include(entry.passage, entry.leaf);
  for (const [id, evidence] of Object.entries(passageEvidence())) {
    for (const { leaf } of evidence.pages) include(id, leaf);
  }
  assert.ok(matches.size > 730, 'exercise the complete transcription, including multi-page paragraphs');
  for (const [id, leaves] of matches) {
    const start = web.html.indexOf('id="' + id + '"');
    const end = web.html.indexOf('</p>', start);
    const navigation = web.html.slice(end + 4, web.html.indexOf('</p>', end + 4));
    assert.ok(navigation.includes('class="related-reading scan-passage" data-reader-exclude=""'), id);
    const urls = comparisons(navigation);
    assert.equal(urls.length, leaves.size, id);
    for (const url of urls) {
      const leaf = Number(url.searchParams.get('compare').slice(1));
      assert.ok(leaves.has(leaf), id + ': no inferred page association');
      assert.equal(url.pathname, '/repository/facsimile.html');
      assert.equal(url.searchParams.get('passage'), id);
      assert.deepEqual([...url.searchParams.keys()], ['compare', 'passage']);
      assert.equal(url.hash, '#scan-n' + leaf);
      assert.ok(navigation.includes('href="facsimile.html#scan-n' + leaf + '"'), 'original index remains available');
    }
  }
});

test('printed-note comparisons identify the note belonging to that exact citing occurrence', () => {
  const locations = printedCitationScans(web.sourceNotes);
  let count = 0;
  for (const note of web.sourceNotes) {
    for (const reference of note.references) {
      const scan = locations[reference.id];
      if (!scan) continue;
      const start = web.html.indexOf('<span data-printed-citation="' + reference.id + '"');
      assert.ok(start >= 0, reference.id);
      const navigation = web.html.slice(start, web.html.indexOf('</span>', start));
      const urls = comparisons(navigation);
      const fragment = '#scan-n' + scan.leaf + '-note-' + scan.number;
      assert.equal(urls.length, 1);
      assert.equal(urls[0].searchParams.get('compare'), 'n' + scan.leaf);
      assert.equal(urls[0].searchParams.get('passage'), note.id);
      assert.equal(urls[0].hash, fragment);
      assert.ok(navigation.includes('href="facsimile.html' + fragment + '"'));
      assert.ok(navigation.includes('data-reader-exclude=""'));
      count++;
    }
  }
  assert.equal(count, Object.keys(locations).length);
  assert.ok(count > 170, 'include repeated note labels and short printed source notes');
});

test('comparison URLs preserve encoded source identities and remain absent from EPUB text', () => {
  const id = 'source-note-caf%C3%A9/100%';
  const url = new URL(comparisonHref(234, id), 'https://edition.example/repository/');
  assert.equal(url.searchParams.get('passage'), id, 'decode one URL layer, retaining the stable source ID');
  assert.equal(url.hash, '#scan-n234');
  assert.equal(comparisonHref(0), 'facsimile.html?compare=n0#scan-n0');
  const xhtml = renderMarkdown(source, { pageConcordance: true, xhtmlOut: true });
  assert.equal(comparisons(xhtml.html).length, 0, 'EPUB keeps its own offline scan navigation');
  assert.equal(web.referencedNotes, xhtml.referencedNotes);
  assert.deepEqual(web.unlinkedNotes, xhtml.unlinkedNotes);
});
