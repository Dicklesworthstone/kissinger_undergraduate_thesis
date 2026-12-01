import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');

test('four verified Toynbee continuations appear in reading order and carry their printed references', () => {
  const { html, sourceNotes } = renderMarkdown(source);
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  const cases = [
    ['to-29', 'Their dependence on mimesis', 'This will transform the purposeful advance', 'The intractability of institutions', ['to-30', 'to-31']],
    ['to-32', 'Social readjustments have to contend', 'Social enormities utilize old institutions', 'Toynbee ascribes a large measure', ['to-33_2']],
    ['to-3_3', 'Growth reveals a process of differentiation', 'The opposite holds true for disintegration', 'Toynbee finds one criterion', ['to-4_3', 'to-5_3']],
    ['to-5_3', 'Any attempt to heal the schism', 'Toynbee believes that the Marxian philosophy', 'Schism-and-Paligenesia appears', ['to-6_3']],
  ];
  const paragraphs = [...html.matchAll(/<p id="([^"]+)" data-passage="">([^]*?)<\/p>/g)];
  for (const [label, preceding, restored, next, citations] of cases) {
    const index = paragraphs.findIndex(match => match[2].startsWith(restored));
    assert.ok(index > 0, restored);
    assert.ok(paragraphs[index - 1][2].startsWith(preceding), preceding);
    assert.ok(paragraphs[index + 1][2].startsWith(next), next);
    assert.ok(!notes.get(label).text.includes(restored));
    for (const target of citations) {
      const reference = notes.get(target).references.find(ref => ref.passageId === paragraphs[index][1]);
      assert.ok(reference, target);
      assert.ok(reference.section.includes('Toynbee'));
      assert.ok(reference.text.startsWith(restored));
    }
  }
});

test('the restored notes keep previously published citation, reference and paragraph links', () => {
  const { html } = renderMarkdown(source, { xhtmlOut: true });
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const id of ['p-7196673d0c85', 'p-55248d4d9e2c', 'p-d307e9b96bc3', 'p-a01ed9ca764e']) assert.ok(ids.includes(id));
  for (const [number, label] of [[130, 'to-4'], [131, 'to-5'], [132, 'to-6'], [159, 'to-33']]) {
    assert.ok(html.includes(`id="fn${number}" class="footnote-item" data-source-note="${label}"`));
  }
  const aliases = [
    ['fnref159:1', 348, 'to-33_2'], ['fnref130:2', 349, 'to-4_3'],
    ['fnref131:2', 350, 'to-5_3'], ['fnref132:2', 351, 'to-6_3'],
  ];
  for (const [old, number, label] of aliases) {
    assert.ok(html.includes(`id="${old}" aria-hidden="true"></span><sup class="footnote-ref"><a href="#fn${number}"`), old);
    assert.ok(html.includes(`id="fn${number}" class="footnote-item" data-source-note="${label}"`), label);
    assert.ok(html.includes(`href="#fnref${number}" class="footnote-backref"`));
  }
});
