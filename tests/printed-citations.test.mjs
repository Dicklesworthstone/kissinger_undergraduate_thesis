import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { renderSources } from '../scripts/build-sources.mjs';
import { leafUrl } from '../scripts/page-concordance.mjs';
import { printedCitationScans } from '../scripts/source-facsimile.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');

// Original printed page, on-page note number, and transcription label.
// Verified on Internet Archive leaves n58–n79 (printed pp. 54–75).
// The last four notes were formerly attached to the later political citations.
const culturePositions = [
  [54, 3, 'sp-3e'],
  [55, 1, 'sp-1f'],
  [55, 2, 'sp-2f'],
  [56, 1, 'sp-1g'],
  [56, 2, 'sp-2g'],
  [56, 3, 'sp-3f'],
  [56, 4, 'sp-4b'],
  [57, 1, 'sp-1h'],
  [57, 2, 'sp-2h'],
  [58, 1, 'sp-1i'],
  [59, 1, 'sp-1j'],
  [60, 1, 'sp-1k'],
  [60, 2, 'sp-2i'],
  [60, 3, 'sp-3g'],
  [60, 4, 'sp-4c'],
  [60, 5, 'sp-5a'],
  [61, 1, 'sp-1l'],
  [62, 1, 'sp-1m'],
  [62, 2, 'sp-2j'],
  [62, 3, 'sp-3h'],
  [62, 4, 'sp-4d'],
  [63, 1, 'sp-1n'],
  [64, 1, 'sp-1o'],
  [65, 1, 'sp-1p'],
  [66, 1, 'sp-1q'],
  [66, 2, 'sp-2k'],
  [68, 1, 'sp-1s'],
  [69, 1, 'sp-1t'],
  [69, 2, 'sp-2l'],
  [70, 1, 'sp-1u'],
  [70, 2, 'sp-2m'],
  [72, 1, 'sp-1v'],
  [72, 2, 'sp-2o'],
  [73, 1, 'sp-1x'],
  [73, 2, 'sp-2q'],
  [74, 1, 'sp-4_3'],
  [74, 2, 'sp-5_3'],
  [74, 3, 'sp-6_3'],
  [75, 1, 'sp-7_2'],
];

for (const xhtmlOut of [false, true]) {
  test('recovered culture citations expose all 39 original printed positions (' + (xhtmlOut ? 'EPUB' : 'HTML') + ')', () => {
    const {sourceNotes} = renderMarkdown(source, {xhtmlOut});
    const notes = new Map(sourceNotes.map(note => [note.label, note]));
    const scans = printedCitationScans(sourceNotes);
    assert.equal(Object.keys(scans).length, 157, '102 existing citations, 39 culture citations and sixteen Appendix citations');
    for (const [page, number, label] of culturePositions) {
      const note = notes.get(label);
      assert.equal(note.references.length, 1, label + ': one verified occurrence');
      const [reference] = note.references;
      assert.deepEqual(scans[reference.id], {
        page, number, leaf: page + 4, url: leafUrl(page + 4),
      }, label + ': printed page and note number');
    }

    // The final Appendix leaves have a different offset from early Spengler.
    for (const [label, page, number, leaf] of [
      ['ap-p381-1', 381, 1, 391],
      ['ap-p382-1', 382, 1, 392],
      ['ap-p382-2', 382, 2, 392],
    ]) {
      assert.deepEqual(scans[notes.get(label).references[0].id], {
        page, number, leaf, url: leafUrl(leaf),
      }, label + ': preserved Appendix citation');
    }

    // These reused labels must retain their independently verified political
    // occurrences, not inherit the source pages of the repaired culture notes.
    for (const [label, referenceId, page, number] of [
      ['sp-4', 'fnref21:2', 101, 1],
      ['sp-5', 'fnref22:2', 101, 2],
      ['sp-6', 'fnref23:2', 101, 3],
      ['sp-7', 'fnref24:2', 102, 1],
    ]) {
      assert.deepEqual(notes.get(label).references.map(ref => ref.id), [referenceId], label);
      assert.deepEqual(scans[referenceId], {
        page, number, leaf: page + 4, url: leafUrl(page + 4),
      }, label + ': original political citation');
    }
  });
}

test('the source catalog links each recovered occurrence to its printed page and note', () => {
  const {sourceNotes} = renderMarkdown(source);
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  const scans = printedCitationScans(sourceNotes);
  const catalog = renderSources(sourceNotes, [], {}, scans);
  assert.equal([...catalog.matchAll(/ data-printed-page="/g)].length, 157);
  for (const [page, number, label] of culturePositions) {
    const note = notes.get(label);
    const [reference] = note.references;
    const start = catalog.indexOf('<article class="source-card" id="' + note.id + '"');
    assert.ok(start >= 0, label + ': source card');
    const card = catalog.slice(start, catalog.indexOf('</article>', start));
    const occurrence = '<a href="kissinger_thesis.html#' + encodeURIComponent(reference.id) + '" data-source-reference>Open reference</a>';
    const printed = '<a href="' + leafUrl(page + 4) + '" data-printed-page="' + page + '" data-printed-note="' + number + '" data-scan-leaf="' + (page + 4) + '">Printed page ' + page + ', note ' + number + '</a>';
    assert.ok(card.includes(occurrence + ' · ' + printed), label + ': page evidence belongs to this occurrence');
  }
});
