import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const { citationScans } = JSON.parse(await readFile(new URL('../sources.json', import.meta.url), 'utf8'));
const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');

// Printed page, on-page note, marker, citation and published paragraph.
// Checked against the page images: Internet Archive leaf = printed page + 5.
// The first entry concludes Genesis; the rest belong to Growth.
const printed = [
  [162, 1, '"almost unimaginable rarity."', 'Vol. III. p. 272', 'p-b976f7ef8b94'],
  [163, 1, 'as an illustration.', 'Vol. III. p. 3', 'p-ec248043850d'],
  [164, 1, 'recurrent challenge of desiccation.', 'Vol. III. p. 12.', 'p-819714d43bc4'],
  [165, 1, 'limits the range of possible responses.', 'a successful use of the empirical method', 'p-819714d43bc4'],
  [165, 2, 'superlative challenge of this stage of development.', 'Vol. III. p. 22.', 'p-95c739c3d105'],
  [173, 1, 'the law of progressive simplification,', 'Vol. III. p. 174.', 'p-cf88d937ccbc'],
  [173, 2, 'gravity, radiation and Magnetism.', 'Vol. III. p. 181.', 'p-ae2dd5d34edd'],
  [173, 3, 'the liberation of energy for higher tasks.', 'Toynbee’s normative pattern.', 'p-7c6281bf7e7e'],
  [174, 1, 'by means of an inner experience', 'Phaedo 96-7.', 'p-7c6281bf7e7e'],
  [174, 2, 'the Achaemenians and the Thracian barbarians.', 'Vol. III. p. 197.', 'p-808b4e5bbde5'],
  [175, 1, 'an internal problem of the Western civilization.', 'Vol. III. p. 216.', 'p-cae9043c7330'],
  [175, 2, 'History represents the chronicle of that effort.', 'dependence of this concept on Hegel.', 'p-2a6d9d525849'],
  [176, 1, '"saints", "geniuses", or "supermen"', 'Vol. III. p. 243.', 'p-5a1148fc4eb2'],
  [177, 1, 'at the new level of integration.', 'correspondence with Dante’s concept.', 'p-5a1148fc4eb2'],
  [178, 1, 'a transformation of the microcosm must work itself out in the macrocosm.', 'Vol. III. p. 235.', 'p-6b31e52c9b6f'],
  [178, 2, 'Saint Paul and almost all creative personalities.', 'Vol. III. p. 217-333;', 'p-4b1e0c3ffcef'],
  [179, 1, 'Italian Transalpine efficiency to nation states.', 'Vol. III. p. 377 et seq.', 'p-92380e42cc18'],
  [179, 2, 'creative minority in the next stage of Western development.', 'criterion for disintegration.', 'p-4c3c27435341'],
  [180, 1, 'Differentiation is achieved by growth, not through a determined immanence.', 'Vol. III. p. 377.', 'p-f54f02d0f608'],
  [181, 1, 'his Refutation of Ethical Hedonism', 'Kant - Critique of Practical Reason. op. cit. p. 111.', 'p-ddcc2b694f59'],
];

test('Growth cites its twenty printed notes instead of reusing Genesis citations', () => {
  const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  for (const [index, [page, number, marker, citation, passageId]] of printed.entries()) {
    const label = 'to-' + (index + 2) + '_2';
    const where = 'printed p. ' + page + ', note ' + number;
    assert.ok(source.includes(marker + '[^' + label + ']'), where);
    const note = notes.get(label);
    assert.ok(note.text.includes(citation), where);
    assert.equal(note.references.length, 1, where);
    const scan = citationScans[note.references[0].id];
    assert.deepEqual([scan.page, scan.number, scan.leaf], [page, number, page + 5], where);
    assert.equal(note.references[0].passageId, passageId, where);
    assert.ok(note.references[0].section.endsWith(index ? 'The Growth of Civilizations' : 'The Nature and Genesis of Civilizations'), where);
    const oldId = 'fnref' + (128 + index) + ':1';
    const newId = 'fnref' + (386 + index);
    assert.equal(note.references[0].id, newId, where);
    assert.ok(html.includes('id="' + oldId + '" aria-hidden="true"></span><sup class="footnote-ref"><a href="#fn' +
      (386 + index) + '" id="' + newId + '"'), where);
    assert.ok(html.includes('href="#' + newId + '" class="footnote-backref"'), where);
  }
  const conclusion = notes.get('to-p181-2');
  assert.equal(conclusion.text, 'See post Conclusions for further developments of this point.');
  assert.equal(conclusion.references.length, 1);
  assert.ok(source.includes('Do arrested civilizations result from an insuperable challenge or a deficient response?[^to-p181-2]'));
  assert.match(conclusion.html, /href="kissinger_thesis.html#conclusions-2"/);
});

test('correcting the second occurrences preserves first and later published references', () => {
  const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  for (let index = 0; index < 20; index++) {
    const number = 128 + index;
    const label = 'to-' + (index + 2);
    assert.ok(html.includes('id="fn' + number + '" class="footnote-item" data-source-note="' + label + '"'), label);
    assert.ok(html.includes('href="#fn' + number + '" id="fnref' + number + '"'), label);
    assert.ok(html.includes('href="#fnref' + number + '" class="footnote-backref"'), label);
    assert.ok(!notes.get(label).references.some(reference => reference.section.endsWith('The Growth of Civilizations')), label);
  }
  for (const [label, old, passageId] of [['to-2_3', 'fnref128:2', 'p-df4058abdf05'], ['to-3_3', 'fnref129:2', 'p-e83066af9f60']]) {
    const ref = notes.get(label).references[0];
    assert.equal(ref.passageId, passageId);
    assert.ok(html.includes('id="' + old + '" aria-hidden="true"></span><sup class="footnote-ref">'));
    assert.ok(html.includes('href="#' + ref.id + '" class="footnote-backref"'));
  }
  for (const id of ['p-1e4ed5e72363', 'p-d1ff472fbf82']) assert.ok(html.includes('id="' + id + '"'));
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});
