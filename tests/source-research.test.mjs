import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const commonJS = { exports: {} };
vm.runInNewContext(readFileSync(new URL('../assets/sources.js', import.meta.url), 'utf8'), { module: commonJS });
const { sectionPaths, inSection, listSections } = commonJS.exports;
const plain = value => JSON.parse(JSON.stringify(value));
const ref = section => ({ section });

test('section filters follow exact chapter paths without inferring a source-note chapter', () => {
  assert.deepEqual(plain(sectionPaths('Spengler › Metaphysics › The problem')),
    ['Spengler', 'Spengler › Metaphysics', 'Spengler › Metaphysics › The problem']);
  for (const context of ['', 'The thesis', 'Source note [^spengler-1]', 'Inline note 12', null]) {
    assert.deepEqual(plain(sectionPaths(context)), []);
    assert.equal(inSection(ref(context), 'Spengler'), false);
  }
  assert.equal(inSection(ref('Spengler › Metaphysics'), 'Spengler'), true);
  assert.equal(inSection(ref('Spengler › Metaphysics'), 'Spengler › Metaphysics'), true);
  assert.equal(inSection(ref('Spengler › Metaphysics'), 'Toynbee › Metaphysics'), false);
  assert.equal(inSection(ref('Spenglerian criticism'), 'Spengler'), false);
  assert.equal(inSection(ref('Source note [^sp-1]'), ''), true, 'All sections retains note-origin citations');
});

test('section counts count each source once across repeated and nested citations', () => {
  const records = [
    { references: [ref('Spengler › Metaphysics'), ref('Spengler › Metaphysics'), ref('Spengler › Conclusions')] },
    { references: [ref('Spengler › Metaphysics'), ref('Toynbee › Metaphysics')] },
    { references: [ref('Source note [^sp-1]')] },
    { references: [] },
  ];
  assert.deepEqual(plain(listSections(records)), [
    { path: 'Spengler', notes: 2 },
    { path: 'Spengler › Conclusions', notes: 1 },
    { path: 'Spengler › Metaphysics', notes: 2 },
    { path: 'Toynbee', notes: 1 },
    { path: 'Toynbee › Metaphysics', notes: 1 },
  ]);
});

test('all real chapter filters retain precisely their explicit cited notes and passages', () => {
  const { notes } = JSON.parse(readFileSync(new URL('../sources.json', import.meta.url), 'utf8'));
  const sections = listSections(notes);
  assert.ok(sections.length > 20);
  assert.equal(sections.some(section => /^(?:Source note|Inline note)/u.test(section.path)), false);
  for (const section of sections) {
    const matching = notes.filter(note => note.references.some(reference => inSection(reference, section.path)));
    assert.equal(matching.length, section.notes);
    assert.ok(matching.every(note => note.linked));
    for (const note of matching) {
      const references = note.references.filter(reference => inSection(reference, section.path));
      assert.ok(references.length > 0);
      assert.ok(references.every(reference => reference.section === section.path ||
        reference.section.startsWith(section.path + ' › ')));
    }
  }
});
