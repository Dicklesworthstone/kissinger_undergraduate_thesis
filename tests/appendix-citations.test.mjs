import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');

// Checked against the original page images, Internet Archive leaves n391–n392
// (printed pp. 381–382). These markers had reused the earlier logic notes.
const printed = [
  ['ap-p381-1', 'more profound its approach.',
    'See example of Newton under the apple tree ante Ch. 1. Introduction.',
    'p-6a7f6158ca04', 'p-697e4d554a45', 'fnref337:1'],
  ['ap-p382-1', "dating the period of decline from Alexander's conquests.",
    'See Ante - Ch. - Spengler.',
    'p-16eef35c7a3c', 'history-as-intuition-spengler', 'fnref338:1'],
  ['ap-p382-2', 'Toynbee again considers the Peloponnesian war the beginning of Hellenic disintegration.',
    'See Ante - Ch. Toynbee',
    'p-3871d6e492e3', 'history-as-an-empirical-science-toynbee', 'fnref339:1'],
];

for (const xhtmlOut of [false, true]) {
  test('Appendix conclusions use the printed cross-references (' + (xhtmlOut ? 'EPUB' : 'HTML') + ')', () => {
    const {html, sourceNotes} = renderMarkdown(source, {xhtmlOut});
    const notes = new Map(sourceNotes.map(note => [note.label, note]));
    for (const [label, marker, definition, passageId, target, formerReference] of printed) {
      assert.ok(source.includes(marker + '[^' + label + ']'), label + ': original marker location');
      const note = notes.get(label);
      assert.equal(note.text, definition);
      assert.equal(note.references.length, 1);
      const [reference] = note.references;
      assert.equal(reference.passageId, passageId, label + ': published passage anchor');
      assert.equal(reference.section, 'Generalization of the Notion of a Code');
      assert.ok(note.html.includes('kissinger_thesis.html#' + target));
      assert.ok(html.includes('id="' + target + '"'), label + ': cross-reference resolves');
      const paragraph = html.match(new RegExp('<p id="' + passageId + '"[^>]*>([^]*?)</p>'))?.[1];
      assert.ok(paragraph?.includes('id="' + formerReference + '" aria-hidden="true"'), label + ': old citation link');
      const numberedTarget = reference.id.replace('fnref', 'fn').split(':')[0];
      assert.ok(paragraph.includes('href="#' + numberedTarget + '" id="' + reference.id + '"'));
      assert.ok(html.includes('href="#' + reference.id + '" class="footnote-backref"'));
    }

    // The actual logic citations keep their definitions, first references and
    // published note numbers, with no false association to historical examples.
    for (const [label, number, passageId] of [
      ['sr-1', 337, 'p-b4f75b16f2b1'],
      ['sr-2', 338, 'p-3f07d17f8d2f'],
      ['sr-3', 339, 'p-f16cef62f10e'],
    ]) {
      const note = notes.get(label);
      assert.equal(note.references.length, 1);
      assert.equal(note.references[0].id, 'fnref' + number);
      assert.equal(note.references[0].passageId, passageId);
      assert.ok(html.includes('id="fn' + number + '" class="footnote-item" data-source-note="' + label + '"'));
    }
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
    assert.equal(ids.length, new Set(ids).size, 'stable note aliases do not collide');
  });
}
