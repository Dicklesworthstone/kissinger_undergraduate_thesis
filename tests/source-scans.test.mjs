import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { sourceScanMatches } from '../scripts/source-facsimile.mjs';
import { readConcordance, leafUrl } from '../scripts/page-concordance.mjs';
import { renderSources } from '../scripts/build-sources.mjs';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const catalog = JSON.parse(read('sources.json'));
const evidence = JSON.parse(read('content/facsimile-notes.json'));
const commonJS = { exports: {} };
vm.runInNewContext(read('assets/sources.js'), { module: commonJS });
const { createPacket, packetMarkdown } = commonJS.exports;

test('source scan evidence preserves source identities and cites only witnessed wording', () => {
  const matches = sourceScanMatches(catalog.notes, evidence);
  assert.deepEqual(catalog.scanMatches, matches);
  assert.ok(Object.keys(matches).length >= 90);
  assert.ok(catalog.notes.some(note => !note.linked && matches[note.id]));
  for (const note of catalog.notes) {
    for (const match of matches[note.id] || []) {
      assert.ok(note.text.includes(match.witness));
      assert.equal(match.url, leafUrl(match.leaf));
      assert.equal(readConcordance().leaves[match.leaf].leaf, match.leaf);
      for (const file of ['sources.html', 'docs/sources.html']) {
        assert.ok(read(file).includes('href="' + match.url + '"'));
      }
    }
  }
  const first = catalog.notes.find(note => matches[note.id]);
  assert.throws(() => sourceScanMatches([{ ...first, text: first.text + ' Changed.' }],
    { [first.id]: evidence[first.id] }), /Stale scan evidence/);
  assert.throws(() => sourceScanMatches([], evidence), /missing source note/);
});

test('source research exports retain image evidence and reject mismatched evidence', () => {
  const note = catalog.notes.find(note => !note.linked && catalog.scanMatches[note.id]);
  const scans = catalog.scanMatches[note.id];
  const selected = { ...note, scanMatches: scans };
  const packet = createPacket(catalog, [selected]);
  assert.equal(packet.notes[0].references.length, 0);
  assert.equal(packet.notes[0].scanMatches[0].witness, scans[0].witness);
  const markdown = packetMarkdown(packet);
  assert.ok(markdown.includes(scans[0].url));
  assert.ok(markdown.includes(scans[0].label));
  assert.match(markdown, /Matching text in the original typescript/);
  assert.throws(() => createPacket(catalog, [{ ...selected, scanMatches: [] }]), /does not match/);
  const altered = structuredClone(catalog);
  altered.scanMatches[note.id][0].url = 'https://example.test/unrelated';
  assert.throws(() => createPacket(altered, [note.id]), /does not match/);
  const legacy = { ...catalog };
  delete legacy.scanMatches;
  assert.equal(createPacket(legacy, [note.id]).notes[0].scanMatches.length, 0);
});

test('source comparisons select the original note only on leaves supported by its evidence', () => {
  const { sourceNotes } = renderMarkdown(read('docs/kissinger_thesis.md'));
  const html = renderSources(sourceNotes, [], catalog.scanMatches, catalog.citationScans);
  const cards = new Map([...html.matchAll(/<article class="source-card" id="([^"]+)"[\s\S]*?<\/article>/g)]
    .map(match => [match[1], match[0]]));
  let comparisons = 0;
  for (const note of sourceNotes) {
    const matches = catalog.scanMatches[note.id] || [];
    const printed = note.references.flatMap(reference => catalog.citationScans[reference.id] || []);
    const supported = new Set([...matches, ...printed].map(match => match.leaf));
    const links = [...cards.get(note.id).matchAll(/href="([^"]+)" data-source-comparison/g)];
    assert.equal(links.length, matches.length + printed.length, note.id);
    for (const [, href] of links) {
      const url = new URL(href.replaceAll('&amp;', '&'), 'https://edition.example/project/');
      assert.equal(url.pathname, '/project/facsimile.html');
      assert.equal(url.searchParams.get('passage'), note.id);
      const leaf = Number(url.searchParams.get('compare').slice(1));
      assert.ok(supported.has(leaf), 'A comparison must not invent a page for ' + note.id);
      assert.equal(url.hash, '#scan-n' + leaf);
      comparisons++;
    }
  }
  assert.ok(comparisons > 200, 'Matched text and verified short printed notes both expose comparison links');
});
