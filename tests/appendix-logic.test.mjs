import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { printedCitationScans } from '../scripts/source-facsimile.mjs';
import { leafUrl } from '../scripts/page-concordance.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');

// Collated against the original page images, Archive leaves n361–n372.
// Marker wording includes preceding punctuation as transcribed. Keep the
// published reference number even when the printed marker falls in a heading.
const markers = [
  [352, 1, 361, 'ap-2', 'pre-assertional logic.', 325],
  [354, 1, 363, 'ka-1_2', '#### a. Propositional Logic', 326],
  [354, 2, 363, 'ka-2_2', 'or falsity.', 327],
  [355, 1, 364, 'ka-3_3', 'ultimate conclusion.', 328],
  [356, 1, 365, 'ka-4_4', 'even in such statement as', 329],
  [357, 1, 366, 'ka-5_3', 'internal consistency.', 330],
  [357, 2, 366, 'ka-6_3', 'Russell', 331],
  [359, 1, 368, 'ka-7_3', 'L. S. Stebbing', 332],
  [359, 2, 368, 'ka-9_3', 'abandoned by Stebbing.', 334],
  [359, 3, 368, 'ka-8_3', 'individual to the proposition.', 333],
  [360, 1, 369, 'ka-10_3', 'analysis to its formulation.', 335],
  [360, 2, 369, 'ka-11_3', "aspect of Stebbing's", null],
  [363, 1, 372, 'ka-12_3', '#### Sentential Logic', 336],
];

for (const xhtmlOut of [false, true]) {
  test('the Appendix restores page continuations and their original citations (' + (xhtmlOut ? 'EPUB' : 'HTML') + ')', () => {
    const { html, sourceNotes, headings } = renderMarkdown(source, { xhtmlOut });
    const notes = new Map(sourceNotes.map(note => [note.label, note]));
    const scans = printedCitationScans(sourceNotes);
    for (const [page, number, leaf, label, preceding, oldNumber] of markers) {
      assert.ok(source.includes(preceding + '[^' + label + ']'), label);
      const refs = notes.get(label).references;
      assert.equal(refs.length, 1, label);
      const ref = refs[0];
      if (oldNumber) assert.equal(ref.id, 'fnref' + oldNumber, label);
      assert.deepEqual(scans[ref.id], { page, number, leaf, url: leafUrl(leaf) });
      assert.ok(!ref.section.startsWith('Source note'), label);
    }
    for (const [label, text] of [
      ['ap-2', 'Developed largely by Prof. Scheffer.'],
      ['ka-2_2', 'Joseph - An Introduction to Logic, p.166. Available'],
      ['ka-3_3', 'Bradley - Principles of Logic, p.42-60. Available'],
      ['ka-4_4', 'Joseph, op.cit., p. 178. Available'],
    ]) assert.equal(notes.get(label).text, text);
    for (const [id, excerpt] of [
      ['p-385901efbede', 'subject, but of the existence of the whole matter of fact asserted in it.'],
      ['p-13d5f5d61c85', 'subject - predicate - terms joined by a copula'],
      ['p-629701b09c1c', 'merely referring the matter to the concept of'],
    ]) {
      const paragraph = html.match(new RegExp('<p id="' + id + '"[^>]*>([\\s\\S]*?)</p>'))?.[1];
      assert.ok(paragraph?.includes(excerpt), id);
    }
    assert.match(html, /<p id="[^"]+" data-passage="">It tries to achieve a formulation/);
    for (const name of ['Assertional Schools of Logic', 'a. Propositional Logic', 'Modified Propositional Logic', 'Sentential Logic (Logical Positivism)']) {
      assert.ok(headings.some(heading => heading.text === name), name);
    }
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
    assert.equal(ids.length, new Set(ids).size);
    for (const id of ['p-60cf742ece0b', 'p-498e01ea71c1', 'p-70a55145baf6', 'p-eef8550428bd']) assert.ok(ids.includes(id));
  });
}


test('recovered prose carries the original scan witnesses previously attached to source notes', async () => {
  const readData = async name => JSON.parse(await readFile(new URL('../content/' + name, import.meta.url), 'utf8'));
  const passages = await readData('facsimile-passages.json');
  const notes = await readData('facsimile-notes.json');
  for (const [passageId, label, leaf, scanOffset] of [
    ['p-df3f051f7908', 'ap-2', 362, 0],
    ['p-385901efbede', 'ka-2_2', 364, 1],
    ['p-13d5f5d61c85', 'ka-3_3', 365, 3],
    ['p-629701b09c1c', 'ka-4_4', 366, 1],
  ]) {
    const match = passages[passageId].pages.find(page => page.leaf === leaf);
    assert.equal(match.runs[0][2], scanOffset);
    assert.ok(!notes['source-note-' + label]?.pages.some(page => page.leaf === leaf));
  }
});
