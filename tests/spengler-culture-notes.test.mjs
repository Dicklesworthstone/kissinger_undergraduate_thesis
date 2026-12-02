import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const straight = text => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

// Printed page, on-page number, original label, marker, and printed note.
// Verified against Internet Archive leaves n58–n77 (printed page + 4).
// The incomplete "p." on p. 59 and the typescript's spellings on pp. 60
// and 72 are retained. OCR misread pp. 310, 108, 298 and 288.
const printed = [
  [54,3,"sp-3e","operates as a solvent.","Spengler op. cit. Vol. I. p. 417."],
  [55,1,"sp-1f","spring-time in modern form.","Spengler op. cit. Vol. I. p. 425."],
  [55,2,"sp-2f","formal proofs are barren.","Spengler op. cit. Vol. II. p. 310."],
  [56,1,"sp-1g","Caesarism","See post Chapter: Politics, Economics, the Machine."],
  [56,2,"sp-2g","the real master of political life.","See post Chapter: Politics, Economics, the Machine."],
  [56,3,"sp-3f","a metaphysical turn towards death.","Spengler op. cit. Vol II. p. 105."],
  [56,4,"sp-4b","this process in the Hellenic world.","Spengler op. cit. Vol II. p. 106."],
  [57,1,"sp-1h","life itself has become problematical.\"","Spengler op. cit. Vol II. p. 106."],
  [57,2,"sp-2h","physically and morally exhausted.","Spengler op. cit. Vol II. p. 108."],
  [58,1,"sp-1i","but it is there\".","Spengler, op. cit. Vol. II. p. 435."],
  [59,1,"sp-1j","our twin tests of consistency and relevancy.","See post Appendix A, Concepts of Meaning p."],
  [60,1,"sp-1k","a process of actualizing the possible,","Spengler's definition of the soul - Vol I. p. 54."],
  [60,2,"sp-2i","Now they were released - and Nature broke forth\",","Spengler Vol II. op. cit. p. 418."],
  [60,3,"sp-3g","its political and artistic embodiment at each stage is identical.","Or morpologous as Spengler call functional inter-relationship."],
  [60,4,"sp-4c","Western History was willed and Classical history happened\"","Spengler op. cit. Vol I. p. 125."],
  [60,5,"sp-5a","the same political organization at each stage.","Spenger op.cit. Vol II. p. 296."],
  [61,1,"sp-1l","Furthermore, Spengler's empirical data","On test of relevancy - see post - Ch. II The Concepts of Meaning."],
  [62,1,"sp-1m","The Souls of the Culture - The Apollinian Soul - Image.","In order to maintain the unity of Spengler's development, I have placed all my comments, post at the end of the section Magian soul."],
  [62,2,"sp-2j","functional rather than temporal interrelationships.","Spengler op. cit. Vol. I. p. 94."],
  [62,3,"sp-3h","in the existence of something subject to rational analysis.","Spengler op. cit. Vol. II. p. 311."],
  [62,4,"sp-4d","such realities as jealousy, regret or artistic intention.","Spengler op. cit. Vol. I. p. 298."],
  [63,1,"sp-1n","Every psychology becomes a counter-physics.\"","Spengler op. cit. - Vol. I. p. 301."],
  [64,1,"sp-1o","the possible and the World as the actual.","Spengler op. cit. - Vol. I. p. 54."],
  [65,1,"sp-1p","The Greek word for personality is persona","Spengler op. cit. Vol. I. p. 316."],
  [66,1,"sp-1q","an Athenian Robinson Crusoe unthinkable.","Spengler op. cit. Vol. I. p. 316."],
  [66,2,"sp-2k","not suns themselves irradiating the universe.","Spengler op. cit. Vol. I. p. 311."],
  [68,1,"sp-1s","Surpluses when achieved was distributed among the population.","Spengler op. cit. Vol. II. p. 407."],
  [69,1,"sp-1t","of a great mass of detail but no inner relation.","No inner relation to the Classical Mind."],
  [69,2,"sp-2l","beyond the possibilities of Classical Mankind.","Spengler op. cit. Vol. I. p. 336."],
  [70,1,"sp-1u","the very symbol of solitude.\"","Spengler - op. cit. Vol I. p. 186."],
  [70,2,"sp-2m","a shape comprehensible by the human mind.","Spengler - op. cit. Vol II. p. 288."],
  [72,1,"sp-1v","through the stained windows into the semi-darkness of the naves.","Spongler op. cit. Vol I. p. 290."],
  [72,2,"sp-2o","the universal cry for the Grace that unbinds the will.","Spengler op. cit. Vol II. p. 292."],
  [73,1,"sp-1x","Only the world of the devil remained.","Spengler op. cit. Vol. II p. 294."],
  [73,2,"sp-2q","with the inward certainty of absolution.\"","Spengler op. cit. Vol II. p. 295."],
];
const publishedNumbers = [
  53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68,
  69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 82, 83, 84, 85, 86, 88, 89, 91, 92,
];

// These existing definitions were unlinked while their passages mistakenly
// cited the later political notes. Verified on leaves n78–n79 (pp. 74–75).
const reassigned = [
  ['sp-4_3', 21, 'into its space treatment.', 'Spengler op. cit. Vol. I. p. 241 and p. 330.',
    'p-df000f97fa7a', 'p-420ea760f30f', 'p-9600ff82702d'],
  ['sp-5_3', 22, 'the dissimulation of its absence', 'Spengler op. cit. Vol. I. p. 291.',
    'p-df000f97fa7a', 'p-31d4fdecd316', 'p-9600ff82702d'],
  ['sp-6_3', 23, 'in the form of quanta of energy.', 'Spengler op. cit. Vol. I. p. 385.',
    'p-94af35ef8990', 'p-ab35b59f1e55-2', 'p-06d019218d57'],
  ['sp-7_2', 24, 'the embodiment of its feeling of Care, in the political world.',
    'See post Chapter "Politics, Economics, The Machine".',
    'p-53b084855311', 'p-b594f0b8854e', 'p-60d0d7b81b68'],
];

for (const xhtmlOut of [false, true]) {
  test('Spengler culture notes retain their printed text, placement and published links (' + (xhtmlOut ? 'EPUB' : 'HTML') + ')', () => {
    const {html, sourceNotes} = renderMarkdown(source, {xhtmlOut});
    const notes = new Map(sourceNotes.map(note => [note.label, note]));
    for (const [index, [page, number, label, marker, definition]] of printed.entries()) {
      const where = 'p. ' + page + ', note ' + number + ' (' + label + ')';
      assert.ok(source.includes(marker + '[^' + label + ']'), where + ': printed marker');
      const note = notes.get(label);
      assert.equal(straight(note.text), definition, where + ': printed definition');
      assert.equal(note.references.length, 1, where);
      const reference = note.references[0];
      assert.ok(reference.section.includes('Spengler'), where);
      assert.equal(reference.id, 'fnref' + publishedNumbers[index], where + ': original reference');
      const paragraphId = 'p-d01088d98f1b' + (index ? '-' + (index + 1) : '');
      const noteStart = html.indexOf('data-source-note="' + label + '"');
      const noteEnd = html.indexOf('</li>', noteStart);
      assert.ok(html.slice(noteStart, noteEnd).includes('id="' + paragraphId + '"'), where + ': original note paragraph');
      assert.ok(html.includes('href="#' + reference.id + '" class="footnote-backref"'), where);
    }

    assert.equal(notes.get('sp-1g').references[0].passageId, 'p-5e41ef06d740',
      'moving the Caesarism marker preserves the published paragraph');
    assert.equal(notes.get('sp-1l').references[0].passageId, 'p-793f280a6fa3',
      'the relevancy note belongs to the empirical-data paragraph');
    assert.ok(html.includes('id="p-babb97a87382"'), 'the preceding paragraph retains its published ID');

    for (const [label, originalNumber, marker, definition, passageId, noteParagraphId, politicalPassageId] of reassigned) {
      assert.ok(source.includes(marker + '[^' + label + ']'), label + ': printed marker');
      const note = notes.get(label);
      assert.equal(straight(note.text), definition, label);
      assert.equal(note.references.length, 1, label);
      const reference = note.references[0];
      assert.equal(reference.passageId, passageId, label);
      const alias = 'fnref' + originalNumber + ':1';
      const target = reference.id.replace('fnref', 'fn');
      assert.ok(html.includes('id="' + alias + '" aria-hidden="true"></span><sup class="footnote-ref"><a href="#' + target + '" id="' + reference.id + '"'), label + ': former reference alias');
      assert.ok(html.includes('href="#' + reference.id + '" class="footnote-backref"'), label);
      const noteStart = html.indexOf('data-source-note="' + label + '"');
      const noteEnd = html.indexOf('</li>', noteStart);
      assert.ok(html.slice(noteStart, noteEnd).includes('id="' + noteParagraphId + '"'), label + ': former unlinked paragraph');

      const politicalLabel = 'sp-' + (originalNumber - 17);
      const political = notes.get(politicalLabel);
      assert.equal(political.references.length, 1, politicalLabel);
      assert.equal(political.references[0].id, 'fnref' + originalNumber + ':2', politicalLabel);
      assert.equal(political.references[0].passageId, politicalPassageId, politicalLabel);
      assert.ok(html.includes('id="fn' + originalNumber + '" class="footnote-item" data-source-note="' + politicalLabel + '"'), politicalLabel);
    }

    for (const [label, target] of [
      ['sp-1g', 'p-3bf01fd2fad1'], ['sp-2g', 'p-3bf01fd2fad1'],
      ['sp-1j', 'appendix'], ['sp-1l', 'appendix'],
      ['sp-1m', 'p-9f27f59af8fa'], ['sp-7_2', 'p-3bf01fd2fad1'],
    ]) {
      assert.ok(notes.get(label).html.includes('kissinger_thesis.html#' + target), label + ': cross-reference');
      assert.ok(html.includes('id="' + target + '"'), label + ': existing destination');
    }
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
    assert.equal(ids.length, new Set(ids).size, 'published aliases remain unique');
  });
}

// Printed pp. 76–80. The later political citations retain their own note
// numbers and the older bookmarks still land on the original quoted words.
const russianNotes = [
  ['sp-p78-1', 'Pseudomorphosis".', 'Spengler op. cit. Vol II. p. 189.', 26, 'sp-9', 2],
  ['sp-p80-1', 'a new form of the Pseudo-morphosis.', 'Spengler op. cit. Vol. II. p. 195.', 29, 'sp-12', 2],
  ['sp-p80-2', 'the agony of the soul?', 'Spengler op. cit. Vol. II. p. 217.', 30, 'sp-13', 2],
  ['sp-p80-3', 'actualizing of the Russian soul.',
    'Attention is drawn to the description by Bedell Smith of Christmas mass in Moscow. - B. Smith - My Three Years in Moscow.', 31, 'sp-14', 3],
];

test('the Pseudo-Morphosis citations preserve the printed sources and earlier bookmarks', () => {
  const {html, sourceNotes} = renderMarkdown(source);
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  for (const [label, quote, definition, number, laterLabel, occurrence] of russianNotes) {
    const note = notes.get(label);
    assert.ok(source.includes(quote + '[^' + label + ']'), label);
    assert.equal(straight(note.text), definition);
    assert.equal(note.references.length, 1);
    const [{id}] = note.references;
    const alias = 'fnref' + number + ':1';
    assert.ok(html.includes('id="' + alias + '" aria-hidden="true"></span><sup class="footnote-ref"><a href="#' +
      id.replace('fnref', 'fn') + '" id="' + id + '"'), label + ': earlier bookmark');
    assert.deepEqual(notes.get(laterLabel).references.map(ref => ref.id), ['fnref' + number + ':' + occurrence]);
  }
});
