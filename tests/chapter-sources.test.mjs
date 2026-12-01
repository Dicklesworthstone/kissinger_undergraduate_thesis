import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { chapterEvidence } from '../scripts/chapter-source-links.mjs';

test('chapter evidence counts explicit notes and unique passages across descendants', () => {
  const source = '# Thesis\n\n## Chapter\n\n### First\n\n' +
    'One claim.[^a] Repeated reference.[^a] Another source.[^b]\n\n' +
    '### Second\n\nA different claim.[^a]\n\n## Other\n\nAnother chapter.[^b]\n\n' +
    '[^a]: First source.\n\n[^b]: Second source.\n\n[^orphan]: Unlinked source.';
  const rendered = renderMarkdown(source);
  assert.deepEqual(chapterEvidence(rendered.headings, rendered.sourceNotes), [
    { id: 'chapter', path: 'Chapter', notes: 2, passages: 2 },
    { id: 'first', path: 'Chapter › First', notes: 2, passages: 1 },
    { id: 'second', path: 'Chapter › Second', notes: 1, passages: 1 },
    { id: 'other', path: 'Other', notes: 1, passages: 1 },
  ]);
  assert.match(rendered.html, /class="related-reading chapter-sources" data-reader-exclude/);
  assert.match(rendered.html, /sources\.html\?section=Chapter\+%E2%80%BA\+First/);
  assert.match(rendered.html, /2 source notes · 2 citing passages/);
});

test('citations within notes do not become chapter evidence and EPUB text stays unchanged', () => {
  const source = '# Thesis\n\n## Chapter\n\nClaim.[^outer] And an anonymous note.^[See another note.[^inner]]\n\n' +
    '[^outer]: Outer note also cites another.[^inner]\n\n[^inner]: Inner note.\n\n' +
    '[^orphan]: Unlinked note cites another.[^inner]';
  const rendered = renderMarkdown(source);
  assert.deepEqual(chapterEvidence(rendered.headings, rendered.sourceNotes), [
    { id: 'chapter', path: 'Chapter', notes: 1, passages: 1 },
  ]);
  assert.doesNotMatch(renderMarkdown(source, { xhtmlOut: true }).html, /chapter-sources|Sources cited in this section/);
  assert.doesNotMatch(renderMarkdown(source, { documentId: 'summary' }).html, /chapter-sources/);
});

test('ambiguous repeated paths and untrusted-looking headings cannot mislead chapter links', () => {
  const source = '# Thesis\n\n## Same\n\nOne.[^a]\n\n## Same\n\nTwo.[^b]\n\n' +
    '## <script> & "Heading"\n\nThree.[^a]\n\n[^a]: Source A.\n\n[^b]: Source B.';
  const rendered = renderMarkdown(source);
  const sections = chapterEvidence(rendered.headings, rendered.sourceNotes);
  assert.equal(sections.length, 1);
  assert.notEqual(sections[0].path, 'Same');
  assert.doesNotMatch(rendered.html, /<script>/);
  assert.match(rendered.html, /section=%3Cscript%3E/);
  assert.equal((rendered.html.match(/class="related-reading chapter-sources"/g) || []).length, 1);
});

test('every chapter evidence link in the complete thesis selects real catalog references', async () => {
  const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
  const rendered = renderMarkdown(source);
  const sections = chapterEvidence(rendered.headings, rendered.sourceNotes);
  for (const id of ['the-argument', 'history-as-intuition-spengler',
    'history-as-an-empirical-science-toynbee', 'history-and-mans-experience-of-morality-kant',
    'the-sense-of-responsibility', 'appendix']) {
    assert.ok(sections.some(section => section.id === id), 'Missing chapter evidence: ' + id);
  }
  for (const section of sections) {
    const included = rendered.sourceNotes.filter(note => note.references.some(reference =>
      reference.section === section.path || reference.section.startsWith(section.path + ' › ')));
    assert.equal(included.length, section.notes, section.path);
    assert.ok(rendered.html.includes('sources.html?' + new URLSearchParams({ section: section.path })));
  }
  assert.equal(rendered.sourceNotes.length, 532);
  assert.equal(rendered.referencedNotes, 382);
  assert.equal(rendered.unlinkedNotes.length, 150);
});
