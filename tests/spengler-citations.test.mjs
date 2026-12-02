import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const { citationScans } = JSON.parse(await readFile(new URL('../sources.json', import.meta.url), 'utf8'));
const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');

// Printed page, on-page note number, transcription label, marker and source.
// Each marker was checked on the scan (Internet Archive leaf = printed page + 4).
const printed = [
  [32, 1, 'sp-1_2', 'Thinker.', 'See post.'],
  [33, 1, 'sp-2_2', 'Prof. v. Beckerath', "Schmoller's Jahrbuch"],
  [33, 2, 'sp-3_2', 'This misses the essence', 'The Concept of Meaning'],
  [33, 3, 'sp-4_2', 'subject of analysis.', 'The Possibility of Meaning'],
  [35, 1, 'sp-5_2', '"Regard', 'Vol. II p. 3.'],
  [38, 1, 'sp-6_2', 'body of the Apollinian.', 'The Souls of Each Culture'],
  [39, 1, 'sp-p39-1', 'prevail against me."', 'Vol I. p. 144.'],
  [40, 1, 'sp-8_3', 'causality of conduct"', 'Vol II. p. 270.'],
  [40, 2, 'sp-9_2', 'if man did not exist.', 'categorical imperative'],
  [40, 3, 'sp-10_3', 'Pilate and Christ', 'Vol II. p. 216.'],
  [41, 1, 'sp-11_3', 'no fact can rebut a faith', 'Vol II. p. 216.'],
  [41, 2, 'sp-12_2', 'but banality."', 'Vol II. p. 274.'],
  [42, 1, 'sp-13_2', 'actualization of an idea,', 'Vol. I., p. 54.'],
  [42, 2, 'sp-14_2', 'modes of real occurrences.', 'for full discussion'],
  [42, 3, 'sp-15_2', 'political conditions.', 'all actuality as necessary'],
  [43, 1, 'sp-16_2', 'relationship to the Infinite.', 'The Sense of Responsibility'],
  [43, 2, 'sp-17_2', 'says Spengler', 'Vol. II. p. 272.'],
  [43, 3, 'sp-18_2', 'God had forsaken him.', 'Vol. II op. cit. p. 215.'],
  [44, 1, 'sp-19_2', 'the organic and the purposive', 'The Pragmatic Revolt in Politics'],
];

test('the two opening Spengler sections cite the nineteen notes printed on their pages', () => {
  const {sourceNotes, html} = renderMarkdown(source, {xhtmlOut: true});
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  for (const [index, [page, number, label, marker, citation]] of printed.entries()) {
    const where = 'p. ' + page + ', note ' + number;
    assert.ok(source.includes(marker + '[^' + label + ']'), where);
    const note = notes.get(label);
    assert.ok(note.text.toLowerCase().includes(citation.toLowerCase().replace("'", '’')), where);
    assert.equal(note.references.length, 1, where);
    const reference = note.references[0];
    const scan = citationScans[reference.id];
    assert.deepEqual([scan.page, scan.number, scan.leaf], [page, number, page + 4], where);
    assert.ok(reference.section.includes('Spengler'), where);
    const oldId = 'fnref' + (18 + index);
    const newNumber = reference.id.slice('fnref'.length);
    assert.ok(html.includes('id="' + oldId + '" aria-hidden="true"></span><sup class="footnote-ref"><a href="#fn' + newNumber + '" id="' + reference.id + '"'), where);
  }

  for (const number of [1, 2, 3]) {
    // Their genuine printed references occur later, on pp. 99–100.
    assert.equal(notes.get('sp-' + number).references.length, 1);
    assert.ok(html.includes('id="fn' + (17 + number) + '" class="footnote-item" data-source-note="sp-' + number + '"'));
    assert.ok(html.includes('id="fnref' + (17 + number) + ':1"'));
  }
  // The repaired art citation retains :1 as an alias; the later political
  // citation keeps its published occurrence :2.
  assert.ok(html.includes('href="#fn21" id="fnref21:2"'));
  assert.ok(html.includes('href="#fnref21:2" class="footnote-backref"'));
});
