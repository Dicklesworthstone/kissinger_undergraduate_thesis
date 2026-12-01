import assert from 'node:assert/strict';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { buildBibliographyIndex } from '../scripts/build-bibliography.mjs';
import { gutenbergMirror } from '../scripts/gutenberg-mirrors.mjs';

const original = 'https://www.gutenberg.org/ebooks/1232';
const alternate = 'https://mirrors.xmission.com/gutenberg/1/2/3/1232/1232-h/1232-h.htm';
const sample = [
  'Passage.[^a]', '', '## Bibliography', '', `The Prince [Available](${original}).`,
  '', `[^a]: A [catalog *record*](${original}).`,
  '', `[^b]: An independently supplied [mirror](${alternate}).`,
].join('\n');

test('adds the verified edition mirror in both readers and the source-note catalogue', () => {
  for (const xhtmlOut of [false, true]) {
    const { html, sourceNotes } = renderMarkdown(sample, { xhtmlOut });
    assert.equal(html.split('data-source-mirror=').length - 1, 2);
    assert.ok(html.includes(`href="${alternate}">Full text on mirror`));
    assert.ok(sourceNotes[0].html.includes('Full text on mirror'));
    assert.deepEqual(sourceNotes[0].links, [{ href: original, text: 'catalog record' }]);
    assert.equal(sourceNotes[0].text, 'A catalog record.');
  }
});

test('bibliography displays alternate access without treating it as a supplied citation', () => {
  const { bibliography } = buildBibliographyIndex(sample);
  assert.equal(bibliography.length, 1);
  const [entry] = bibliography;
  assert.ok(entry.html.includes(alternate));
  assert.deepEqual(entry.links, [original]);
  assert.equal(entry.text, 'The Prince Available.');
  assert.deepEqual(entry.related.map(note => [note.id, note.urls]), [['source-note-a', [original]]]);
});

test('only documented accessions and verified file formats receive mirrors', () => {
  assert.equal(gutenbergMirror(original), alternate);
  assert.match(gutenbergMirror('https://gutenberg.org/ebooks/2600'), /2600-0\.txt$/);
  assert.equal(gutenbergMirror('https://gutenberg.org/ebooks/99999999'), null);
  assert.equal(gutenbergMirror('https://www.gutenberg.org.evil.example/ebooks/1232'), null);
});
