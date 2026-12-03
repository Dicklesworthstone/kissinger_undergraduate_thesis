import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildFacsimileComparison } from '../scripts/facsimile-comparison.mjs';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { passageEvidence, readConcordance } from '../scripts/page-concordance.mjs';
import { printedCitationScans, sourceScanMatches } from '../scripts/source-facsimile.mjs';

const words = text => (text.match(/[A-Za-z0-9]+/g) || []).join(' ').toLowerCase();
const digest = text => createHash('sha256').update(words(text)).digest('hex');
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function fixture() {
  const text = 'Before this witness: mankind remembers history through individual freedom and moral responsibility today. After it, the paragraph continues on another page.';
  const witness = 'mankind remembers history through individual freedom and moral responsibility today';
  const note = { id: 'source-note-short', label: 'short', text: 'Op. cit., p. 12.', linked: true,
    references: [{ id: 'fnref1', passageId: 'p-one', section: 'Chapter › Subsection', text }] };
  return {
    leaves: [{ leaf: 0, label: 'Title page' }, { leaf: 1, label: '228', passage: 'p-one', witness }, { leaf: 2, label: '228' }],
    evidence: { 'p-one': { sha256: digest(text), pages: [{ leaf: 1, witness, runs: [[3, 13, 5]] }] } },
    passageTexts: new Map([['p-one', text]]), sourceNotes: [note], noteMatches: {},
    citationScans: { fnref1: { leaf: 1, page: 228, number: 2 } },
  };
}

test('comparison keeps full paragraphs, exact witnesses and independently verified short notes distinct', () => {
  const input = fixture();
  const data = buildFacsimileComparison(input);
  assert.equal(data.pages.length, 3);
  assert.deepEqual(data.pages[0], { leaf: 0, label: 'Title page', passages: [], notes: [] });
  assert.equal(data.pages[1].label, data.pages[2].label, 'Repeated printed labels never merge scan leaves');
  assert.equal(data.passages['p-one'].text, input.passageTexts.get('p-one'));
  assert.equal(data.pages[1].passages[0].witness, 'mankind remembers history through individual freedom and moral responsibility today');
  assert.equal(data.pages[1].notes[0].witness, null, 'A printed number does not claim matching source-note words');
  assert.deepEqual(data.pages[1].notes[0].citations, [{ number: 2, referenceId: 'fnref1', passageId: 'p-one', section: 'Chapter › Subsection' }]);
  assert.equal(data.notes['source-note-short'].text, 'Op. cit., p. 12.');
  assert.deepEqual(data.pages[2].passages, []);
});

test('note wording and printed markers can support separate leaves without creating a missing reference', () => {
  const input = fixture();
  const note = { id: 'source-note-unlinked', label: 'unlinked', linked: false, references: [],
    text: 'Earlier words. This entire original note contains a distinctive ten word witness. Later words.' };
  input.sourceNotes.push(note);
  input.noteMatches[note.id] = [{ leaf: 2, witness: 'This entire original note contains a distinctive ten word witness' }];
  const data = buildFacsimileComparison(input);
  assert.equal(data.notes[note.id].linked, false);
  assert.deepEqual(data.pages[2].notes, [{ id: note.id, witness: input.noteMatches[note.id][0].witness, citations: [] }]);
  assert.ok(!data.pages[1].notes.some(record => record.id === note.id));
  assert.equal(input.sourceNotes[0].text, 'Op. cit., p. 12.', 'Catalog creation does not rewrite original notes');
});

test('comparison refuses stale, missing, duplicated or unsupported evidence', () => {
  const invalid = mutate => { const input = fixture(); mutate(input); return () => buildFacsimileComparison(input); };
  assert.throws(invalid(input => input.passageTexts.set('p-one', 'A changed paragraph')), /stale comparison/);
  assert.throws(invalid(input => input.evidence['p-one'].pages[0].runs = [[13, 23, 0]]), /Unverified comparison witness/);
  assert.throws(invalid(input => input.evidence['p-one'].pages[0].leaf = 1000), /stale comparison/);
  assert.throws(invalid(input => input.leaves[2].leaf = 3), /complete scan order/);
  assert.throws(invalid(input => input.sourceNotes.push(input.sourceNotes[0])), /duplicate comparison source note/);
  assert.throws(invalid(input => input.citationScans.fnref1.page = 229), /Unverified comparison printed/);
  assert.throws(invalid(input => input.citationScans.fnref1.leaf = -1), /Unknown comparison scan/);
  assert.throws(invalid(input => input.citationScans.missing = input.citationScans.fnref1), /Unverified comparison printed/);
  assert.throws(invalid(input => input.noteMatches['source-note-short'] = [{ leaf: 1, witness: 'Inferred words' }]), /Unverified comparison source-note witness/);
});

test('the real comparison catalog retains every verified paragraph, matched note and printed citation', () => {
  const passageTexts = new Map();
  const { sourceNotes } = renderMarkdown(read('docs/kissinger_thesis.md'), { xhtmlOut: true, pageConcordance: { passageTexts } });
  const noteMatches = sourceScanMatches(sourceNotes, JSON.parse(read('content/facsimile-notes.json')));
  const citationScans = printedCitationScans(sourceNotes);
  const evidence = passageEvidence();
  const data = buildFacsimileComparison({ leaves: readConcordance().leaves, evidence, passageTexts, sourceNotes, noteMatches, citationScans });
  assert.equal(data.pages.length, 400);
  assert.equal(Object.keys(data.passages).length, Object.keys(evidence).length);
  assert.deepEqual(data.pages.filter(page => page.label === 'Printed page 228').map(page => page.leaf), [233, 234]);
  assert.equal(data.pages.reduce((total, page) => total + page.notes.reduce((count, note) => count + note.citations.length, 0), 0), Object.keys(citationScans).length);
  for (const [id, { pages }] of Object.entries(evidence)) {
    assert.equal(data.passages[id].text, passageTexts.get(id));
    for (const { leaf } of pages) {
      const matches = data.pages[leaf].passages.filter(item => item.id === id);
      assert.equal(matches.length, 1);
      assert.ok(data.passages[id].text.includes(matches[0].witness));
      assert.equal(words(matches[0].witness).split(' ').length, 10);
    }
  }
  for (const [id, matches] of Object.entries(noteMatches)) {
    assert.equal(data.notes[id].text, sourceNotes.find(note => note.id === id).text);
    for (const { leaf, witness } of matches) assert.equal(data.pages[leaf].notes.find(note => note.id === id).witness, witness);
  }
  assert.ok(data.pages.some(page => page.notes.some(note => note.witness === null && note.citations.length)), 'Verified short notes remain available without fabricated text witnesses');
  assert.equal(JSON.parse(JSON.stringify(data)).pages.length, 400, 'The full data set can be embedded safely as JSON');
});
