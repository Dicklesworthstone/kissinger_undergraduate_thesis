import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { printedCitationScans } from '../scripts/source-facsimile.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
const notes = new Map(sourceNotes.map(note => [note.label, note]));
const scans = printedCitationScans(sourceNotes);

// Collated against original images n267, n274–n276, n279 and n281:
// printed pp. 260, 267–269, 272 and 274. These definitions were already
// transcribed; their markers incorrectly reused later Kant note labels.
// Page, printed marker, label, preceding words, note text, canonical paragraph,
// former canonical/variant reference IDs, published definition paragraph.
const placements = [
  [260, 1, '1_34', 'might have been uttered by Spinoza.',
    'Though of course giving it a different content.', 'p-5a08033d9e3f',
    ['fnref245', 'fnref266'], 'p-dbb0c252ba5c'],
  [260, 2, '2_17', 'of benevolence as an inherent trait.',
    'Since survival is an indication of utility. See post.', 'p-5a08033d9e3f',
    ['fnref246', 'fnref267'], 'p-f721e340cf9a'],
  [267, 1, '1_37', 'no other connotation of good and evil can be conceived.',
    'p. 149 et seq. has characterized Spinoza as the logical philosophy of Calvinism.', 'p-3d1bd90b6018',
    ['fnref248', 'fnref268'], 'p-109e171aa78a'],
  [267, 2, '2_20', 'the immanence that produces all occurrences.',
    'sole criterion is inward certainty. See Essay on Human Understanding.', 'p-6c5005a79f6c',
    ['fnref249', 'fnref269'], 'p-cc276cdd2edf'],
  [268, 1, '1_38', 'to which man imparts but little.',
    'intellectual love of God which makes this analysis provisional.', 'p-6c5005a79f6c',
    ['fnref248:1', 'fnref268:1'], 'p-4b647e9908d4'],
  [269, 1, '1_39', 'illustrates the effect of metaphysical assumptions.',
    'The Concepts of Meaning.', 'p-33a8411f9645',
    ['fnref248:2', 'fnref268:2'], 'p-bf470c1cacbf'],
  [269, 2, '2_21', 'conceiving manipulatory knowledge as the only ethical criterion.',
    'For a distinction between objective and subjective or inward necessity', 'p-e2d649050448',
    ['fnref249:1', 'fnref269:1'], 'p-dcbf73ac6bf8'],
  [269, 3, '3_6', 'claimed their self evidence as the objective pattern of reality.',
    'Kant calls this a determinative judgment', 'p-e2d649050448',
    ['fnref250', 'fnref270'], 'p-087dea5cb948'],
  [272, 1, '1_33', 'both the rationalists and the empiricists.',
    'The Sense of Responsibility will discuss what is implied by a transcendental experience.', 'p-2db3ccf736a8',
    ['fnref248:3', 'fnref268:3'], 'p-792645bf719d'],
];

test('Kant Introduction and metaphysics markers cite their own printed notes in both transcriptions', () => {
  for (const [page, number, label, marker, text, passageId] of placements) {
    assert.equal(source.split(marker + ' [^' + label + ']').length - 1, 2, label);
    const note = notes.get(label);
    assert.ok(note.text.includes(text), label);
    assert.deepEqual(note.references.map(ref => ref.passageId), [passageId, passageId + '-2'], label);
    assert.ok(note.references[0].section.startsWith('History and Man'), label);
    assert.ok(note.references[1].section.startsWith('Transcription variants'), label);
    for (const ref of note.references) {
      assert.ok(html.includes('href="#' + ref.id + '" class="footnote-backref"'), label);
    }
    const scan = scans[note.references[0].id];
    assert.deepEqual([scan.page, scan.number, scan.leaf], [page, number, page + 7], label);
    // The variant repeats the text, not an additional printed citation.
    assert.equal(scans[note.references[1].id], undefined, label);
  }
  assert.match(notes.get('1_38').html, /href="kissinger_thesis.html#the-sense-of-responsibility"/);
  assert.match(notes.get('1_39').html, /href="kissinger_thesis.html#appendix"/);
  assert.match(notes.get('3_6').html, /href="https:\/\/www.gutenberg.org\/ebooks\/48433"/);
});

test('corrected markers retain every published occurrence and definition anchor', () => {
  for (const [, , label, marker, , , aliases, definitionPassage] of placements) {
    const note = notes.get(label);
    for (const [index, ref] of note.references.entries()) {
      const target = ref.id.replace('fnref', 'fn').split(':')[0];
      assert.ok(html.includes(marker + ' <span id="' + aliases[index] + '" aria-hidden="true"></span>' +
        '<sup class="footnote-ref"><a href="#' + target + '" id="' + ref.id + '"'), aliases[index]);
    }
    assert.ok(html.includes('id="' + definitionPassage + '"'), label);
    assert.ok(html.includes('id="source-note-' + label + '"'), label);
  }
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test('later Kant definitions and previously restored continuations retain their numbered links', () => {
  const retained = [
    ['1_8', 245, ['fnref245:1']], ['2_5', 246, ['fnref246:1']],
    ['1_10', 248, ['fnref248:4']], ['2_7', 249, ['fnref249:2']],
    ['3_2', 250, ['fnref250:1', 'fnref250:2']],
    ['1_24', 266, ['fnref266:1']], ['2_13', 267, ['fnref267:1']],
    ['1_26', 268, ['fnref268:4']], ['2_15', 269, ['fnref269:2']],
    ['3_4', 270, ['fnref270:1', 'fnref270:2']],
  ];
  for (const [label, number, refs] of retained) {
    assert.deepEqual(notes.get(label).references.map(ref => ref.id), refs, label);
    assert.ok(html.includes('id="fn' + number + '" class="footnote-item" data-source-note="' + label + '"'), label);
    for (const ref of refs) assert.ok(html.includes('href="#' + ref + '" class="footnote-backref"'), ref);
  }
  for (const [label, alias] of [['1_11', 'fnref248:5'], ['1_27', 'fnref268:5']]) {
    const ref = notes.get(label).references[0];
    assert.ok(html.includes('id="' + alias + '" aria-hidden="true"></span><sup class="footnote-ref">' +
      '<a href="#' + ref.id.replace('fnref', 'fn') + '" id="' + ref.id + '"'), alias);
  }
});

test('the categories disclaimer is attached only to its verified p. 274 discussion', () => {
  for (const [label, id, passageId] of [
    ['1_10', 'fnref248:4', 'p-8a4f47853f35'],
    ['1_26', 'fnref268:4', 'p-f289142694c0'],
  ]) {
    const note = notes.get(label);
    assert.match(note.text, /general trend of Kant’s argument.*exhaustive discussion of the categories/);
    assert.deepEqual(note.references.map(ref => [ref.id, ref.passageId]), [[id, passageId]]);
    assert.ok(html.includes('phenomenal experience occurs. <sup class="footnote-ref"><a href="#' +
      id.replace('fnref', 'fn').split(':')[0] + '" id="' + id + '"'));
  }
  const scan = scans['fnref248:4'];
  assert.deepEqual([scan.page, scan.number, scan.leaf], [274, 1, 281]);
});
