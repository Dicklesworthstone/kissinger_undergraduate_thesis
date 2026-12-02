import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const { citationScans } = JSON.parse(await readFile(new URL('../sources.json', import.meta.url), 'utf8'));

// Superscript positions and note texts collated against the page images.
// This part of the scan uses leaf n(page + 5).
const placements = [
  [184, 1, 'to-p184-1', 'exhibit all symptom of decay.', 'Toynbee wavers on the question'],
  [184, 2, 'to-p184-2', 'without any preceding barbarian invasion.', 'comparable in creative effectiveness'],
  [184, 3, 'to-p184-3', 'creation of a meaningful pattern.', 'Vol. IV. p. 35.'],
  [185, 1, 'to-p185-1', 'the Promethean Elan of creativity.', 'movement of the shuttle'],
  [185, 2, 'to-p185-2', 'to its physical and human environment.', 'some glimpse of his methodology'],
  [186, 1, 'to-p186-1', 'achieved universal states under Western inspiration.', 'Vol. IV. p. 89.'],
  [194, 1, 'to-p194-1', "vastly expand the civilization's geographical extent.", 'Vol. IV. p. 491.'],
  [194, 2, 'to-p194-2', 'The intoxication of victory', 'Vol. IV. p. 505.'],
  [195, 1, 'to-p195-1', 'at the hands of outmatched powers.', 'better illustration for the passive aberration'],
  [198, 1, 'to-p198-1', "attained outside of God's plan", 'Or the sanction of evolution.'],
  [199, 1, 'to-2_3', 'for the interpretation of Toynbee.', 'The Concepts of Meaning.'],
  [199, 2, 'to-3_3', 'natural-science continues to grow.', 'Vol. V. p. 10.'],
  [203, 2, 'to-10_3', 'into a Platonic watch-dog.', 'Vol. V. p. 39.'],
  [204, 1, 'to-11_4', 'such as Marcus and Julian.', 'Vol. V. p. 79 (f.n.)'],
];

test('Breakdown and Disintegration pair the printed superscripts with their own notes', () => {
  const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  for (const [page, number, label, marker, citation] of placements) {
    const note = notes.get(label);
    assert.ok(source.includes(marker + '[^' + label + ']'), label);
    assert.ok(note.text.includes(citation), label);
    assert.equal(note.references.length, 1, label);
    const scan = citationScans[note.references[0].id];
    assert.deepEqual([scan.page, scan.number, scan.leaf], [page, number, page + 5], label);
  }
  for (const [alias, label] of [['fnref162:1', 'to-p198-1'], ['fnref128:2', 'to-2_3'],
    ['fnref129:2', 'to-3_3'], ['fnref174', 'to-11_4']]) {
    const ref = notes.get(label).references[0];
    assert.ok(html.includes('id="' + alias + '" aria-hidden="true"></span><sup class="footnote-ref"><a href="#fn' +
      ref.id.slice(5) + '" id="' + ref.id + '"'), alias);
  }
  assert.equal(notes.get('to-11_3').linked, false);
  assert.ok(html.includes('id="source-note-to-11_3" data-source-note="to-11_3"><span id="fn174"'));
  assert.equal(notes.get('to-1_2').references[1].id, 'fnref162:2');
});
