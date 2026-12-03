import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { printedCitationScans } from '../scripts/source-facsimile.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
const notes = new Map(sourceNotes.map(note => [note.label, note]));
const scans = printedCitationScans(sourceNotes);

// Checked against original typescript images n162–n165, printed pp. 157–160.
// Page, printed superscript, label, preceding words, note text, old paragraph.
const placements = [
  [157, 1, 'to-29_2', '"unknown God",', 'Vol. I. p. 302.', 'p-e04297e9fff3'],
  [157, 2, 'to-30_2', 'Ease is inimical to civilizations.', 'Odyssey, Capua, Roman Campagna.', 'p-bdbc12815dc4'],
  [158, 1, 'to-31_2', 'its decline a reversal of that tendency.', 'Vol. II. p. 166.', 'p-6a3887980fd1'],
  [159, 1, 'to-32_2', 'though not so oppressive as to be stifling.', 'adaptation of an Aristotelian concept', 'p-d770e89566f3'],
  [159, 2, 'to-33', 'an alleviation of the alternate factor.', 'Vol. II. p. 274.', 'p-d770e89566f3'],
  [159, 3, 'to-34_2', 'the Golden Mean of severity produced the optimum response.', 'Vol. I. p. 290.', 'p-c8180db939b8'],
  [160, 1, 'to-35_2', 'whose inception was so promising, proved abortive.', 'Editorial note:', 'p-c8180db939b8'],
];

test('Genesis citations match their own printed notes instead of unrelated Breakdown sources', () => {
  for (const [page, number, label, marker, text, passageId] of placements) {
    assert.ok(source.includes(marker + '[^' + label + ']'), label);
    const note = notes.get(label);
    assert.ok(note.text.includes(text), label);
    assert.equal(note.references.length, 1, label);
    assert.equal(note.references[0].passageId, passageId, label);
    const scan = scans[note.references[0].id];
    assert.deepEqual([scan.page, scan.number, scan.leaf], [page, number, page + 5], label);
    assert.ok(html.includes('href="#' + note.references[0].id + '" class="footnote-backref"'), label);
  }
  assert.match(notes.get('to-30_2').html, /href="kissinger_thesis.html#conclusions-2"/);
  assert.match(notes.get('to-32_2').html, /href="kissinger_thesis.html#conclusions-2"/);
});

test('later Breakdown citations keep their numbered definitions and original occurrence links', () => {
  for (const number of [29, 30, 31, 32, 34, 35]) {
    const oldNumber = number + 126;
    const original = notes.get('to-' + number);
    assert.equal(original.references.length, 1);
    assert.equal(original.references[0].id, 'fnref' + oldNumber + ':1');
    assert.ok(original.references[0].section.endsWith('The Breakdown of Civilizations'));
    assert.ok(html.includes('id="fn' + oldNumber + '" class="footnote-item" data-source-note="to-' + number + '"'));
    assert.ok(html.includes('href="#fnref' + oldNumber + ':1" class="footnote-backref"'));
    const corrected = notes.get('to-' + number + '_2').references[0];
    if (number !== 35) assert.ok(html.includes('id="fnref' + oldNumber + '" aria-hidden="true"></span><sup class="footnote-ref"><a href="#fn' +
      corrected.id.slice(5) + '" id="' + corrected.id + '"'));
  }
  assert.equal(notes.get('to-29').text, 'Toynbee op. cit. Vol. IV. p. 128.');
  assert.match(notes.get('to-34').text, /Vol\. IV\. p\. 263/);
  assert.match(notes.get('to-35').text, /Vol\. IV\. p\. 273/);
  for (const id of ['p-d276fee61b67', 'p-d276fee61b67-2', 'p-60fe6c75d83d', 'p-62208fc80444',
    'p-6313189e2693', 'p-909df4146f7f', 'p-a6f3a6b02cae']) assert.ok(html.includes('id="' + id + '"'), id);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test('the unresolved printed p. 160 note is transparent and retains its displaced link', () => {
  const note = notes.get('to-35_2');
  assert.match(note.text, /^Editorial note:.*no corresponding footnote text appears on that page/);
  assert.match(note.html, /page\/n165\/mode\/1up/);
  assert.ok(!source.includes('inception[^to-35]'));
  assert.ok(!source.includes('inception[^to-35_2]'));
  assert.ok(html.includes('whose inception<span id="fnref161" aria-hidden="true"></span> was so promising, proved abortive.<sup class="footnote-ref">'));
  assert.equal(notes.get('to-35').references[0].id, 'fnref161:1');
  assert.ok(!notes.get('to-35').references.some(ref => ref.passageId === 'p-c8180db939b8'));
});
