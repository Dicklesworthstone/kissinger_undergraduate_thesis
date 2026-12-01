import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
const notes = new Map(sourceNotes.map(note => [note.label, note]));
const paragraphs = new Map([...html.matchAll(/<p id="([^"]+)" data-passage="">([^]*?)<\/p>/g)].map(match => [match[1], match[2]]));

test('five verified continuations complete the running argument in both retained transcriptions', () => {
  // Typescript pp. 256–257, 262–264, 275–276 and 287. Each page-bottom
  // definition ends before prose that belongs to the next running paragraph.
  const cases = [
    ['p-d0ab798d9593', ['2_3', '2_11'], 'willing to entertain this proposition. But at the same time', 'the Golden Age is the state of a soul'],
    ['p-8a75e3af2c64', ['2_5', '2_13'], 'is maintained. Serious problems are raised', 'Theory and practice are united in the moral norm'],
    ['p-5fa1b5292e48', ['3', '3_3'], 'objective necessity implied by a mode of survival.', 'the goal of all strife, the purpose of all conflict.'],
    ['p-5d793615eff0', ['1_11', '1_27'], 'can not contain a moral sanction. The experience of freedom', 'Freedom does have a place in a determined universe.'],
    ['p-094ae0fa248e', ['1_13', '1_29'], 'in the physical world as well. If the phenomenal world discloses', 'only the apprehension of which differs, but not its operation.'],
  ];
  for (const [id, labels, seam, ending] of cases) {
    for (const [index, label] of labels.entries()) {
      const paragraph = paragraphs.get(id + (index ? '-2' : ''));
      assert.ok(paragraph?.includes(seam), label + ' restores the page transition');
      assert.ok(paragraph.includes(ending), label + ' retains the full argument');
      assert.ok(!notes.get(label).text.includes(ending), label + ' contains only the note');
    }
  }
  for (const label of ['3', '3_3']) {
    assert.match(notes.get(label).html, /https:\/\/www\.gutenberg\.org\/ebooks\/48433/);
    assert.match(notes.get(label).text, /proofs of ‘impossibility’ and ‘possibility’\./);
  }
});

test('the restored passages cite the printed Kant notes instead of unrelated generic definitions', () => {
  const cases = [
    ['1_9', 'p-8a75e3af2c64', 'p. 453'], ['2_6', 'p-8a75e3af2c64', 'p. 458'],
    ['3', 'p-8a75e3af2c64', 'Critique of Judgment p. 25'],
    ['1_11', 'p-ef664aad36dc', 'explanation of the noumenal reality'],
    ['1_14', 'p-094ae0fa248e', 'Schweitzer op. cit. p. 186'],
    ['1_25', 'p-8a75e3af2c64-2', 'p. 453'], ['2_14', 'p-8a75e3af2c64-2', 'p. 458'],
    ['3_3', 'p-8a75e3af2c64-2', 'Critique of Judgment p. 25'],
    ['1_27', 'p-ef664aad36dc-2', 'explanation of the noumenal reality'],
    ['1_30', 'p-094ae0fa248e-2', 'Schweitzer op. cit. p. 186'],
  ];
  for (const [label, passageId, citation] of cases) {
    const note = notes.get(label);
    assert.ok(note.text.includes(citation), label);
    assert.equal(note.references.length, 1, label);
    assert.equal(note.references[0].passageId, passageId, label);
    assert.ok(!note.references[0].section.startsWith('Source note'), label);
    assert.ok(note.references[0].section.includes(passageId.endsWith('-2') ? 'Transcription variants' : 'Kant'), label);
  }
  for (const label of ['1', '2']) {
    assert.equal(notes.get(label).references.length, 1);
    assert.ok(notes.get(label).references[0].section.includes('Toynbee'));
  }
});

test('the repairs retain every affected published note, passage and occurrence destination', () => {
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  const noteIds = ['p-3fb02e4cf943', 'p-5c9276f47da9', 'p-1ea1f3ea8de8', 'p-7290113cee1b', 'p-b16da80ce302'];
  for (const id of noteIds) {
    assert.ok(ids.includes(id), id);
    assert.ok(ids.includes(id + '-2'), id + '-2');
  }
  for (const [label, old] of [
    ['1_9', 'fnref223:1'], ['2_6', 'fnref224:1'],
    ['1_11', 'fnref248:5'], ['1_14', 'fnref252:5'],
    ['1_25', 'fnref223:2'], ['2_14', 'fnref224:2'], ['3_3', 'fnref247:1'],
    ['1_27', 'fnref268:5'], ['1_30', 'fnref272:5'],
  ]) {
    const reference = notes.get(label).references[0];
    const number = reference.id.slice('fnref'.length);
    assert.ok(html.includes(`id="${old}" aria-hidden="true"></span><sup class="footnote-ref"><a href="#fn${number}"`), old);
    assert.ok(html.includes(`id="fn${number}" class="footnote-item" data-source-note="${label}"`), label);
    assert.ok(html.includes(`href="#${reference.id}" class="footnote-backref"`), label);
  }
  for (const [number, label] of [[223, '1'], [224, '2'], [247, '3'], [248, '1_10'], [252, '1_13'], [268, '1_26'], [272, '1_29']]) {
    assert.ok(html.includes(`id="fn${number}" class="footnote-item" data-source-note="${label}"`), label);
  }
});
