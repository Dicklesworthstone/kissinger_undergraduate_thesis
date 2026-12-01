import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');

test('Kant’s discussion and Whitehead’s closing quotation cite the notes printed on their pages', () => {
  const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  const printed = [
    ['ka-10_2', 'albeit with much inconvenience', 'Eternal Peace', 285],
    ['ka-11_2', 'History is not a task', 'The subsequent section', 286],
    ['ka-12_2', 'Kant poses three possible modes', 'For the three alternatives', 287],
    ['ka-13_2', 'Critique of Judgment', 'See post discussion', 288],
    ['ka-14_2', 'they would care little for if they knew', 'p. 117', 289],
    ['ka-15_2', 'the purpose of existence', 'p. 452', 290],
    ['ka-16_2', 'Kant lays down nine principles', 'All natural aptitudes', 291],
    ['ka-16', 'As soon as high consciousness', 'Whitehead', 323],
  ];
  for (const [label, passage, note, oldNumber] of printed) {
    const entry = notes.get(label);
    assert.ok(entry.text.includes(note), label);
    assert.equal(entry.references.length, 1, label);
    const [citation] = entry.references;
    assert.ok(citation.text.includes(passage), label);
    assert.ok(!citation.section.startsWith('Source note'), label);
    // The old URL still locates the exact spot; its corrected marker links to the actual note.
    assert.ok(html.includes('id="fnref' + oldNumber + '" aria-hidden="true"></span><sup class="footnote-ref"><a href="#' +
      citation.id.replace('fnref', 'fn').split(':')[0] + '" id="' + citation.id + '"'), label);
  }
  for (const [label, ending] of [['ka-7', 'noumenal reality,'], ['ka-8', 'the ethical and the natural arises.']]) {
    const [{ id }] = notes.get(label).references;
    assert.ok(html.includes(ending + '<sup class="footnote-ref"><a href="#' + id.replace('fnref', 'fn') + '" id="' + id + '"'), label);
  }
  assert.equal(notes.get('ka-9').text, 'See ante for discussion of this point.');
  assert.equal(notes.get('ka-15').text, 'If one disregards the Idea for a Universal History, See Ante.');
  const paragraphs = [...html.matchAll(/<p id="[^"]+" data-passage="">([^]*?)<\/p>/g)].map(match => match[1]);
  const intro = paragraphs.findIndex(p => p.includes('In the last analysis one can conclude nothing from history'));
  assert.ok(intro >= 0);
  assert.ok(paragraphs[intro + 1].includes('As soon as high consciousness'));
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['p-1ab1ed42cd90', 'p-548271db5a74']) assert.ok(ids.includes(id));
});
