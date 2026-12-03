import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { printedCitationScans } from '../scripts/source-facsimile.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
const notes = new Map(sourceNotes.map(note => [note.label, note]));
const scans = printedCitationScans(sourceNotes);
const paragraphs = new Map([...html.matchAll(/<p id="([^"]+)"[^>]*>(.*?)<\/p>/gs)]
  .map(match => [match[1], match[2]]));

// Original images n286, n288–n289 and n291: printed pp. 279, 281–282 and 284.
// Page, number, label, preceding words, definition excerpt, canonical paragraph,
// former canonical/variant reference IDs, published definition paragraph.
const placements = [
  [279, 1, '1_40', 'purpose of a rational being.',
    'This teleological concept depends on Kant’s Critique of Judgment.', 'p-d8eee33786eb',
    ['fnref252', 'fnref272'], 'p-af7461ec9b3f'],
  [281, 1, '1_41', 'impossible to will it as a universal law of nature.',
    'impossible to secure a reciprocal recognition of this volition.', 'p-0d28b0cc6f51',
    ['fnref252:1', 'fnref272:1'], 'p-13818636796a'],
  [282, 1, '1_42', 'has its origins in a mystic attitude within us.',
    'For interpretation of this attitude see post', 'p-842be58f3746',
    ['fnref252:2', 'fnref272:2'], 'p-dcc746c9481d'],
  [282, 2, '2_22', 'God appears as the guarantor of the Summum Bonum.',
    'A Commentary to Kant’s Critique of Pure Reason p. 603', 'p-842be58f3746',
    ['fnref253', 'fnref273'], 'p-a899687c38cd'],
  [282, 3, 'ka-p282-3', 'the possibility of whose implementation derives from its very conception.',
    'no corresponding footnote text appears on that page.', 'p-842be58f3746',
    ['fnref250:1', 'fnref270:1'], null],
  [284, 1, '1_43', 'the necessity attending their thought.',
    'Schweitzer - The Philosophy of Civilization p. 182 et seq.', 'p-3f80759ee59f',
    ['fnref252:3', 'fnref272:3'], 'p-ab6ccbef6ae6'],
  [284, 2, '2_23', 'Sartre restates this argument in practical terms.',
    'Sartre - Existentialism p. 28 et seq.', 'p-9652a44bca01',
    ['fnref253:1', 'fnref273:1'], 'p-c2a1969a6bd9'],
];

test('the hedonism conclusion returns to the argument instead of the preceding footnote', () => {
  const conclusion = 'Intensity, not order, of enjoyment can serve as the only logical criterion for hedonism.';
  const ending = 'The Epicurian concept of higher (mental) and lower (physical) pleasures is meaningless in such a context.';
  assert.equal(source.split(ending + ' ' + conclusion).length - 1, 2);
  assert.equal(source.split(conclusion).length - 1, 2);
  for (const suffix of ['', '-2']) {
    assert.ok(paragraphs.get('p-6b09a91eba93' + suffix).endsWith(ending + ' ' + conclusion));
  }
  for (const [label, passageId] of [['2_7', 'p-9fe3f0400733'], ['2_15', 'p-9fe3f0400733-2']]) {
    assert.ok(notes.get(label).text.endsWith('for brief discussion of Dostojevski.'));
    assert.ok(!notes.get(label).text.includes(conclusion));
    assert.ok(paragraphs.has(passageId), 'preserve the shortened definition’s published passage');
  }
});

test('Kant’s political argument follows printed pages 289–291 and includes its lost conclusion', () => {
  const heading = 'the-philosophy-of-history---derived-from-the-categorical-imperative';
  const conclusion = 'The categorical imperative emerges as the norm of all political endeavor, to light the road towards the achievement of a republican constitution and the attainment of eternal peace.';
  assert.equal(source.split(conclusion).length - 1, 2);
  for (const [suffix, continuation] of [['', 'p-81764fb54ce9'], ['-2', 'p-ca0c8ee7b6cc']]) {
    // p. 290 precedes p. 289 in the scan. Its three paragraphs must instead
    // follow the section introduction and lead into the continuation on p. 291.
    const order = [
      'p-7a3c8b1fdbf6' + suffix, heading + suffix,
      'p-c622319094c1' + suffix, 'p-6152582891e9' + suffix,
      'p-20db6ff009a9' + suffix, 'p-06ce21806c0a' + suffix,
      continuation, 'p-f5256be8ea1c' + suffix,
    ].map(id => html.indexOf('id="' + id + '"'));
    assert.ok(order.every((position, index) => position >= 0 && (!index || position > order[index - 1])), suffix);
    assert.ok(paragraphs.get(continuation).endsWith(conclusion));
  }
  for (const label of ['1_15', '1_31']) {
    assert.ok(notes.get(label).references[0].section.endsWith('The Philosophy of History - Derived from the Categorical Imperative'));
  }
});

test('moral philosophy citations use their own printed sources in both retained transcriptions', () => {
  for (const [page, number, label, words, excerpt, passageId, aliases, definitionPassage] of placements) {
    assert.equal(source.split(words + ' [^' + label + ']').length - 1, 2, label);
    const note = notes.get(label);
    assert.ok(note.text.includes(excerpt), label);
    assert.deepEqual(note.references.map(ref => ref.passageId), [passageId, passageId + '-2'], label);
    for (const [index, ref] of note.references.entries()) {
      assert.ok(ref.section.endsWith('Moral Philosophy'), label);
      assert.ok(index ? ref.section.startsWith('Transcription variants') : ref.section.startsWith('History and Man'), label);
      const target = ref.id.replace('fnref', 'fn').split(':')[0];
      assert.ok(paragraphs.get(ref.passageId).includes(words + ' <span id="' + aliases[index] + '" aria-hidden="true"></span>' +
        '<sup class="footnote-ref"><a href="#' + target + '" id="' + ref.id + '"'), aliases[index]);
      assert.ok(html.includes('href="#' + ref.id + '" class="footnote-backref"'), ref.id);
    }
    if (definitionPassage) assert.ok(paragraphs.has(definitionPassage), label);
    assert.ok(html.includes('id="source-note-' + label + '"'), label);
    const scan = scans[note.references[0].id];
    assert.deepEqual([scan.page, scan.number, scan.leaf], [page, number, page + 7], label);
    assert.equal(scans[note.references[1].id], undefined, 'one printed position, two retained transcriptions');
  }
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test('p. 282 marker 3 records the missing source without attributing the republican-constitution note', () => {
  const missing = notes.get('ka-p282-3');
  assert.match(missing.text, /^\[Editorial note:/);
  assert.match(missing.text, /The missing source has not been inferred/);
  assert.match(missing.html, /page\/n289\/mode\/1up/);
  for (const [label, passageId] of [['3_2', 'p-6152582891e9'], ['3_4', 'p-6152582891e9-2']]) {
    assert.equal(notes.get(label).text, 'For Kant’s criteria of a republican constitution see post.');
    assert.deepEqual(notes.get(label).references.map(ref => ref.passageId), [passageId]);
  }
});

test('later genuine sources retain their note numbers and occurrence suffixes', () => {
  for (const [label, number, ref] of [
    ['1_13', 252, 'fnref252:4'], ['2_8', 253, 'fnref253:2'], ['3_2', 250, 'fnref250:2'],
    ['1_29', 272, 'fnref272:4'], ['2_16', 273, 'fnref273:2'], ['3_4', 270, 'fnref270:2'],
  ]) {
    assert.deepEqual(notes.get(label).references.map(ref => ref.id), [ref], label);
    assert.ok(html.includes('id="fn' + number + '" class="footnote-item" data-source-note="' + label + '"'), label);
    assert.ok(html.includes('href="#' + ref + '" class="footnote-backref"'), ref);
  }
  for (const alias of ['fnref252:5', 'fnref272:5']) assert.ok(html.includes('id="' + alias + '"'));
});

test('political citations follow their printed words and retain aliases at their former word positions', () => {
  for (const [label, oldId, originalWords, printedWords] of [
    ['1_15', 'fnref254', 'equate empirical reality with morality.', 'imputes his notion of practical wisdom to the Divine.'],
    ['1_31', 'fnref274', 'equate empirical reality with morality.', 'imputes his notion of practical wisdom to the Divine.'],
    ['1_16', 'fnref255', 'concept of duty is acknowledged.”', 'Kant’s Essay on Eternal Peace.'],
    ['1_32', 'fnref275', 'concept of duty is acknowledged.”', 'Kant’s Essay on Eternal Peace.'],
  ]) {
    const ref = notes.get(label).references[0];
    assert.equal(ref.id, oldId + ':1', label);
    const paragraph = paragraphs.get(ref.passageId);
    assert.ok(paragraph.includes(originalWords + '<span id="' + oldId + '" aria-hidden="true"></span>'), oldId);
    assert.ok(paragraph.includes(printedWords + ' <sup class="footnote-ref"><a href="#' + oldId.replace('fnref', 'fn') +
      '" id="' + ref.id + '"'), label);
    assert.ok(html.includes('href="#' + ref.id + '" class="footnote-backref"'), label);
  }
});

test('the verified contiguous facsimile positions respect the scan’s reversed political pages', () => {
  for (const [ref, page, number, leaf] of [
    ['fnref251', 278, 1, 285], ['fnref249:2', 278, 2, 285], ['fnref252:4', 286, 1, 293],
    ['fnref255:1', 289, 1, 297], ['fnref253:2', 289, 2, 297], ['fnref250:2', 289, 3, 297],
    ['fnref254:1', 290, 1, 296],
  ]) {
    const scan = scans[ref];
    assert.deepEqual([scan.page, scan.number, scan.leaf], [page, number, leaf], ref);
  }
});
