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

test('printed pp. 136–137 and 182 preserve the section note, original claims and published paragraph target', () => {
  const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
  const printed = [
    ['to-p136-1', 'Metaphysics', /utilized Dante’s philosophy/],
    ['to-p136-2', 'attaining one harvest', /Vol\. III\. p\. 385/],
    ['to-p136-3', 'condition for progress', /Vol\. IV\. p\. 34/],
    ['to-p137-1', 'human City of Destruction', /Vol\. VI\. p\. 167/],
    ['to-p137-2', 'His transcendence', /the feasibility of constructing such a relation, not its existence/],
    ['to-p182-1', 'in ever narrower limit', /mimesis is very close to a concept of the soul/],
  ];
  for (const [label, passage, note] of printed) {
    const entry = sourceNotes.find(item => item.label === label);
    assert.match(entry.text, note);
    assert.equal(entry.references.length, 1);
    assert.ok(entry.references[0].text.includes(passage), label);
    assert.ok(html.includes('id="' + entry.references[0].id + '"'));
  }
  assert.equal(sourceNotes.find(item => item.label === 'to-p136-1').references[0].passageId, 'metaphysics-2');
  const final = sourceNotes.find(item => item.label === 'to-p182-1');
  assert.equal(final.references[0].passageId, 'p-1d8aaebad5a0');
  assert.ok(final.references[0].text.includes('entities. Spengler would not deny that all activity presupposes individual volition.'));
  assert.ok(final.html.includes('kissinger_thesis.html#conclusions-2'));
});

test('the Argument, Toynbee and Kant restorations retain the printed evidence and original destinations', () => {
  const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
  const printed = [
    ['arg-p4-2', 'indissolubly connected with metaphysics', 'Toynbee combines the cyclical and the progress concepts.'],
    ['to-p196-1', 'an immutable causality for an immanent Destiny', 'On this point see Quotation cited post'],
    ['ka-p307-1', 'the accidental constellation of political events', 'the right of determining the theory itself.'],
  ];
  for (const [label, passage, note] of printed) {
    const entry = sourceNotes.find(item => item.label === label);
    assert.equal(entry.references.length, 1);
    assert.ok(entry.references[0].text.includes(passage), label);
    assert.ok(entry.text.includes(note), label);
  }
  assert.match(html, /<p id="p-905c9b7629b1"[^>]*>[^<]*a failing self-determination\. The necessity of decline[^<]*criteria by which to evaluate social breakdown\.<\/p>/);
});

test('the Genesis critique and idolatry summary complete their original running paragraphs', () => {
  const { html, sourceNotes } = renderMarkdown(source, { xhtmlOut: true });
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  const paragraphs = new Map([...html.matchAll(/<p id="([^"]+)" data-passage="">([^]*?)<\/p>/g)].map(match => [match[1], match[2]]));
  const genesis = paragraphs.get('p-5b5aff26febd');
  assert.ok(genesis.includes('the imponderability of the response. This is precisely what an empirical method can not do'));
  assert.ok(genesis.includes('but a restatement of the Environment theory.'));
  assert.ok(genesis.endsWith('These are the problems raised by this phase of “The Study of History.”'));
  assert.ok(!notes.get('to-1').text.includes('This is precisely'));
  assert.ok(notes.get('to-1').html.includes('kissinger_thesis.html#history-and-mans-experience-of-morality-kant'));
  const reference = notes.get('to-2').references.find(ref => ref.id === 'fnref128');
  assert.equal(reference.passageId, 'p-5b5aff26febd');
  assert.ok(reference.section.includes('Toynbee'));
  assert.ok(!reference.section.startsWith('Source note'));
  assert.ok(reference.text.endsWith('These are the problems raised by this phase of “The Study of History.”'));
  const idolatry = paragraphs.get('p-1c88398a80f4');
  assert.ok(idolatry.includes('Thus Toynbee has accounted for three types of idolatry'));
  assert.ok(idolatry.endsWith('all manifestations of the passive form of the nemesis of creativity.'));
  assert.equal(notes.get('to-36').text, 'Toynbee op. cit. Vol. IV. p. 320-404. This contradicts an earlier assertion that the Bulgar war caused the breakdown of the Orthodox-Christian civilization.');
  assert.equal(notes.get('to-37').references[0].passageId, 'p-1c88398a80f4');
});

test('the Genesis and idolatry restorations retain their published note and citation IDs', () => {
  const { html } = renderMarkdown(source, { xhtmlOut: true });
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const id of ['p-cf423e77a062', 'p-33d913b4018d', 'p-5b5aff26febd', 'p-1c88398a80f4', 'fnref127', 'fnref128', 'fnref167', 'fnref168']) {
    assert.ok(ids.includes(id), id);
  }
  for (const [number, label] of [[127, 'to-1'], [128, 'to-2'], [167, 'to-36'], [168, 'to-37']]) {
    assert.ok(html.includes(`id="fn${number}" class="footnote-item" data-source-note="${label}"`), label);
    assert.ok(html.includes(`href="#fnref${number}" class="footnote-backref"`), label);
  }
});
