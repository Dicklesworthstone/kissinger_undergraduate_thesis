import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { readerSourceScans } from '../scripts/reader-source-scans.mjs';
import { scanChecksum } from '../scripts/page-concordance.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const web = read('kissinger_thesis.html');
const evidence = JSON.parse(web.match(/id="reader-scan-evidence"[^>]*>(.*?)<\/script>/s)[1]);
const catalog = JSON.parse(read('sources.json'));
const commonJS = { exports: {} }, context = { module: commonJS };
vm.runInNewContext(read('assets/search-core.js'), context);
vm.runInNewContext(read('assets/reader.js'), context);
const { scanCitation, citationText, notebookMarkdown, bookmarkKey } = commonJS.exports;
const normalize = text => (text.match(/[A-Za-z0-9]+/g) || []).join(' ').toLowerCase();

test('both readers embed every source-note witness with its original identity and allowed blocks', () => {
  const docs = JSON.parse(read('docs/kissinger_thesis.html').match(/id="reader-scan-evidence"[^>]*>(.*?)<\/script>/s)[1]);
  assert.deepEqual(evidence.notes, docs.notes);
  const supported = catalog.notes.filter(note => catalog.scanMatches[note.id] ||
    note.references.some(ref => catalog.citationScans[ref.id]));
  assert.deepEqual(Object.keys(evidence.notes).sort(), supported.map(note => note.id).sort());
  for (const note of supported) {
    const actual = evidence.notes[note.id];
    assert.equal(actual.label, note.label);
    assert.equal(actual.checksum, scanChecksum(normalize(note.text)));
    assert.deepEqual(actual.pages, (catalog.scanMatches[note.id] || []).map(({ leaf, witness }) => ({ leaf, witness })));
    assert.deepEqual(actual.markers, note.references.filter(ref => catalog.citationScans[ref.id]).map(ref => {
      const { leaf, number } = catalog.citationScans[ref.id];
      return { referenceId: ref.id, leaf, number };
    }));
    assert.ok(actual.passages.length);
    for (const id of actual.passages) assert.ok(web.includes('id="' + id + '"'), id);
  }
  assert.ok(evidence.notes['source-note-ka-16_2'].passages.length >= 10, 'a note can contain paragraphs and list items');
});

test('building note evidence rejects stale whole-note text and missing reading blocks', () => {
  const text = 'A distinct original source note supplies enough words to identify its printed context.';
  const note = { id: 'source-note-fixture', label: 'fixture', text };
  const raw = { [note.id]: { sha256: createHash('sha256').update(normalize(text)).digest('hex'),
    pages: [{ leaf: 9, witness: normalize(text).split(' ').slice(0, 10).join(' '), runs: [[0, 15, 0]] }] } };
  const definitions = [{ label: note.label, tokens: [{ type: 'paragraph_open', attrGet: name =>
    name === 'id' ? 'p-fixture' : name === 'data-passage' ? '' : null }] }];
  const result = readerSourceScans(definitions, [note], raw);
  assert.deepEqual(result[note.id].passages, ['p-fixture']);
  assert.throws(() => readerSourceScans(definitions, [{ ...note, text: text + ' Changed.' }], raw), /Stale scan evidence/);
  assert.throws(() => readerSourceScans([], [note], raw), /No reading blocks/);
});

function recordFor(note, anchor, quoted = false) {
  const record = { documentId: 'thesis', anchor, name: 'Private bookmark name', note: 'Private notebook comment',
    section: 'An older stored heading', excerpt: note.text, updatedAt: 100 };
  if (quoted) record.quote = { id: 'quote-note-evidence-0001', parts: [{ anchor, start: 0,
    exact: note.text.slice(0, 50), prefix: '', suffix: note.text.slice(50, 82) }] };
  return record;
}

test('linked and unlinked source-note citations retain evidence without claiming selected-word coverage', () => {
  const samples = [catalog.notes.find(note => note.id === 'source-note-arg-p4-2'),
    catalog.notes.find(note => !note.linked && evidence.notes[note.id])];
  for (const note of samples) {
    const anchor = evidence.notes[note.id].passages[0];
    const lookup = id => id === anchor ? { text: note.text, sourceNote: note } : null;
    for (const quoted of [false, true]) {
      const record = recordFor(note, anchor, quoted);
      const citation = scanCitation(record, evidence, lookup, quoted);
      assert.equal(citation.state, 'matched');
      assert.equal(citation.kind, 'source-note');
      assert.equal(citation.exact, false);
      assert.equal(citation.notes[0].id, note.id);
      assert.equal(citation.pages[0].witness, catalog.scanMatches[note.id][0].witness);
      assert.ok(citation.pages.every(page => page.passage === note.id),
        'Comparison destinations use the complete source-note identity, not an inner paragraph');
      const copy = citationText(record, citation);
      assert.ok(copy.includes('Source note [^' + note.label + ']'));
      assert.ok(copy.includes('#' + encodeURIComponent(note.id)));
      assert.ok(copy.includes(catalog.scanMatches[note.id][0].url));
      assert.ok(!copy.includes(record.note) && !copy.includes(record.name));
      assert.ok(!copy.includes(record.section));
      assert.ok(!copy.includes('continuous word match'));
      const markdown = notebookMarkdown([record], new Map([[bookmarkKey(record), citation]]));
      assert.ok(markdown.includes(record.note));
      assert.ok(markdown.includes(catalog.scanMatches[note.id][0].url));
      assert.ok(markdown.includes('#' + encodeURIComponent(note.id)));
      assert.ok(markdown.includes(quoted ? 'complete selection could not be assigned' : 'note can continue'));
    }
  }
});

test('printed occurrences survive copies and exports independently of matching text', () => {
  for (const [label, witnessLeaf, markerLeaf] of [['sp-1f', null, 59], ['sp-27_2', 46, 118], ['2_7', 285, 285]]) {
    const note = catalog.notes.find(note => note.label === label);
    const anchor = evidence.notes[note.id].passages[0];
    const lookup = () => ({ text: note.text, sourceNote: note });
    const reference = note.references.find(ref => catalog.citationScans[ref.id]);
    const scan = catalog.citationScans[reference.id];
    for (const quoted of [false, true]) {
      const record = recordFor(note, anchor, quoted);
      const citation = scanCitation(record, evidence, lookup, quoted);
      assert.equal(citation.state, 'matched');
      assert.equal(citation.exact, false);
      assert.equal(citation.pages[0]?.leaf ?? null, witnessLeaf);
      assert.equal(citation.markers.length, 1);
      assert.equal(citation.markers[0].leaf, markerLeaf);
      assert.equal(citation.markers[0].passage, note.id);
      const copy = citationText(record, citation);
      const markdown = notebookMarkdown([record], new Map([[bookmarkKey(record), citation]]));
      for (const output of [copy, markdown]) {
        assert.ok(output.includes('Printed marker for '));
        assert.ok(output.includes('Printed page ' + scan.page + ', note ' + scan.number));
        assert.ok(output.includes(scan.url));
        assert.ok(output.includes('kissinger_thesis.html#' + encodeURIComponent(reference.id)));
        assert.equal(output.includes('Matching words for '), witnessLeaf !== null);
        assert.doesNotMatch(output, /undefined|continuous word match/);
      }
      assert.doesNotMatch(copy, /Private/);
      const changed = () => ({ text: note.text, sourceNote: { ...note, text: note.text + ' changed.' } });
      assert.equal(scanCitation(record, evidence, changed, quoted).state, 'unmatched');
    }
  }
});

test('changed note context and unrelated blocks cannot inherit a valid note witness', () => {
  const note = catalog.notes.find(note => note.id === 'source-note-arg-p4-2');
  const anchor = evidence.notes[note.id].passages[0], record = recordFor(note, anchor, true);
  for (const source of [
    { text: note.text, sourceNote: { ...note, text: note.text + ' Changed outside the quotation.' } },
    { text: note.text, sourceNote: { ...note, label: 'another-note' } },
    { text: note.text, sourceNote: { ...note, id: 'source-note-missing' } },
    { text: note.text },
  ]) {
    const citation = scanCitation(record, evidence, () => source, true);
    assert.equal(citation.state, 'unmatched');
    assert.equal(citation.pages.length, 0);
  }
  const unrelated = recordFor(note, 'p-unrelated');
  assert.equal(scanCitation(unrelated, evidence, () => ({ text: note.text, sourceNote: note }), false).pages.length, 0);
  assert.equal(scanCitation(record, evidence, () => ({ text: note.text, sourceNote: note }), false).state, 'changed');
  const legacy = { ...evidence }; delete legacy.notes;
  assert.equal(scanCitation(record, legacy, () => ({ text: note.text, sourceNote: note }), true).state, 'unmatched');
});

test('printed citations in the full reader belong to individual backlinks and open the exact index entry', () => {
  const entries = Object.entries(catalog.citationScans);
  const index = read('facsimile.html');
  for (const [ref, { page, number, leaf, url }] of entries) {
    const target = `scan-n${leaf}-note-${number}`;
    assert.ok(web.includes(`href="#${ref}" class="footnote-backref">↩︎</a><span data-printed-citation="${ref}" data-reader-exclude=""> · <a href="${url}">Printed page ${page}, note ${number}</a> (<a href="facsimile.html#${target}">`), ref);
    assert.ok(index.includes(`id="${target}" data-printed-note="${number}"><a href="kissinger_thesis.html#${encodeURIComponent(ref)}"`), target);
  }
  assert.equal((web.match(/ data-printed-citation="/g) || []).length, entries.length);
});
