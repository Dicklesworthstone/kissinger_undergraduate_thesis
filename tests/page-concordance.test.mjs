import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { addPageConcordance, exactScanPhrase, leafUrl, passageEvidence, readConcordance } from '../scripts/page-concordance.mjs';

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
      assert.ok(row.includes('#' + entry.passage + '"'));
    } else {
      assert.ok(row.includes('No verified prose match'));
      assert.ok(!row.includes('kissinger_thesis.html?'));
    }
  }
});

test('the reader exposes every verified scan beside its passage and keeps links outside the text', () => {
  const web = read('kissinger_thesis.html');
  const matched = new Map();
  const include = (id, leaf) => {
    if (!matched.has(id)) matched.set(id, new Set());
    matched.get(id).add(leaf);
  };
  for (const entry of readConcordance().leaves) {
    if (entry.passage) include(entry.passage, entry.leaf);
  }
  for (const [id, record] of Object.entries(passageEvidence())) {
    for (const page of record.pages) include(id, page.leaf);
  }
  assert.ok(matched.size >= 742);
  assert.equal((web.match(/<p class="related-reading scan-passage"/g) || []).length, matched.size);
  for (const [id, leaves] of matched) {
    const start = web.indexOf('id="' + id + '"');
    assert.ok(start > 0);
    const end = web.indexOf('</p>', start);
    const control = web.slice(end + 4, web.indexOf('</p>', end + 4));
    const links = [...control.matchAll(/href="facsimile.html#scan-n(\d+)"/g)].map(match => Number(match[1]));
    assert.deepEqual(links, [...leaves].sort((a, b) => a - b), id);
    for (const leaf of leaves) assert.ok(control.includes('href="' + leafUrl(leaf) + '"'), id);
    assert.ok(control.includes('data-reader-exclude'));
  }
  assert.throws(() => addPageConcordance([]), /Missing facsimile passage/);
});

test('every additional scan witness links back to the matching main-text passage', () => {
  const html = read('facsimile.html');
  const rows = new Map([...html.matchAll(/<tr id="scan-n(\d+)"[^>]*>(.*?)<\/tr>/g)].map(match => [Number(match[1]), match[2]]));
  const evidence = passageEvidence();
  assert.ok(Object.keys(evidence).length > 730);
  for (const [id, { pages }] of Object.entries(evidence)) {
    for (const { leaf, witness, runs } of pages) {
      const row = rows.get(leaf);
      assert.ok(row.includes('#' + id + '"'), id);
      if (readConcordance().leaves[leaf].passage !== id) assert.ok(row.includes(witness), id);
      for (const [start, end, scanStart] of runs) {
        assert.ok(start >= 0 && end - start >= 10 && scanStart >= 0);
      }
    }
  }
});

test('scan links preserve reader punctuation and identify one occurrence within the passage', () => {
  assert.equal(exactScanPhrase('A plan. Man’s choice, then action.', 'man s choice then action', [[0, 10]]), 'Man’s choice, then action');
  assert.equal(exactScanPhrase('Plan. Plans and replacements.', 'plan', [[0, 10]]), 'Plan');
  assert.equal(exactScanPhrase('One two, one two.', 'one two', [[0, 10]]), null);
  assert.equal(exactScanPhrase('One, two three.', 'one three', [[0, 10]]), null);
  assert.equal(exactScanPhrase('one' + ' '.repeat(200) + 'two', 'one two', [[0, 10]]), null);
  assert.equal(exactScanPhrase('One two three four', 'two three', [[2, 4]]), null);
  const html = read('facsimile.html');
  const rows = [...html.matchAll(/<tr id="scan-n(\d+)"[^>]*>(.*?)<\/tr>/g)];
  for (const [, number, row] of rows) {
    const witnesses = new Map();
    const primary = readConcordance().leaves[Number(number)];
    if (primary.passage) witnesses.set(primary.passage, primary.witness);
    for (const [id, { pages }] of Object.entries(passageEvidence())) {
      const page = pages.find(p => p.leaf === Number(number));
      if (page && !witnesses.has(id)) witnesses.set(id, page.witness);
    }
    const links = [...row.matchAll(/href="(kissinger_thesis\.html\?[^"]*)"/g)];
    assert.equal(links.length, witnesses.size, number);
    for (const [, href] of links) {
      const url = new URL(href, 'https://example.org');
      const query = url.searchParams.get('q');
      assert.ok(query && query.length <= 200, href);
      const words = query.toLowerCase().match(/[a-z0-9]+/g).join(' ');
      assert.equal(words, witnesses.get(url.hash.slice(1)), href);
    }
  }
});

test('each verified note match links its scan leaf to the corresponding source entry', () => {
  const { notes, scanMatches } = JSON.parse(read('sources.json'));
  const leaves = readConcordance().leaves;
  const rows = [...read('facsimile.html').matchAll(/<tr id="scan-n(\d+)"[^>]*>(.*?)<\/tr>/gu)];
  assert.equal(rows.length, leaves.length);
  for (const [, number, row] of rows) {
    const links = [...row.matchAll(/<li id="([^"]+)" data-note-label="([^"]+)"><a href="sources\.html#([^"]+)">.*?<\/a>(.*?)<small>(.*?)<\/small><\/li>/gu)];
    const expected = notes.flatMap(note => (scanMatches[note.id] || [])
      .filter(match => match.leaf === Number(number))
      .map(match => ({ note, witness: match.witness })));
    assert.equal(links.length, expected.length, 'scan leaf n' + number);
    for (const [i, [, anchor, label, encoded, status, witness]] of links.entries()) {
      const { note, witness: phrase } = expected[i];
      assert.equal(anchor, 'scan-n' + number + '-' + note.id);
      assert.equal(decodeURIComponent(encoded), note.id);
      assert.equal(label, note.label);
      assert.equal(witness, phrase.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'));
      assert.equal(status.includes('Unlinked'), !note.linked);
      assert.ok(status.includes('href="kissinger_thesis.html#' + encodeURIComponent(note.id) + '"'));
    }
  }
});

test('each collated printed number opens its exact citing occurrence and source definition', () => {
  const { notes, citationScans } = JSON.parse(read('sources.json'));
  const rows = new Map([...read('facsimile.html').matchAll(/<tr id="scan-n(\d+)"[^>]*>(.*?)<\/tr>/gu)]
    .map(match => [Number(match[1]), match[2]]));
  let count = 0;
  for (const note of notes) {
    for (const ref of note.references) {
      const scan = citationScans[ref.id];
      if (!scan) continue;
      const { leaf, number } = scan;
      assert.ok(rows.get(leaf).includes(`id="scan-n${leaf}-note-${number}" data-printed-note="${number}"><a href="kissinger_thesis.html#${encodeURIComponent(ref.id)}">Note ${number} in the text</a> · <a href="sources.html#${encodeURIComponent(note.id)}">Source <code data-citation-label="${note.label}">[^${note.label}]</code>`), ref.id);
      count++;
    }
  }
  assert.equal(count, Object.keys(citationScans).length);
  assert.equal((read('facsimile.html').match(/ data-printed-note="/g) || []).length, count);
});

test('the scan lookup offers a catalog destination for every original note label', () => {
  const { notes } = JSON.parse(read('sources.json'));
  const options = [...read('facsimile.html').matchAll(/<option value="\[\^([^"]+)\]" data-source-id="([^"]+)">/gu)];
  assert.deepEqual(options.map(([, label, id]) => [label, id]), notes.map(note => [note.label, note.id]));
});
