import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { sourceNoteId } from '../scripts/source-catalog.mjs';

const idsIn = (html) => new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
const noteByLabel = (result, label) => result.sourceNotes.find((note) => note.label === label);

test('catalogue records each explicit reference once and uses the closest anchored passage', () => {
  const source = '# Thesis\n\n## Chapter\n\n### Argument\n\n' +
    'A first claim.[^work] And another.[^work]\n\n' +
    '> A quoted claim.[^work]\n\n- A listed claim.[^work]\n\n' +
    '| Claim | Value |\n| --- | --- |\n| A tabular claim.[^work] | 1 |\n\n' +
    '[^work]: Read [the *original* book](https://example.org/book), and [the same book](https://example.org/book).\n\n' +
    '    A second paragraph with `literal code`.\n\n' +
    '[^unlinked]: A preserved definition without an explicit citation.\n';
  const result = renderMarkdown(source);
  const note = noteByLabel(result, 'work');
  assert.equal(note.id, 'source-note-work');
  assert.equal(note.linked, true);
  assert.equal(note.references.length, 5);
  assert.equal(new Set(note.references.map((reference) => reference.id)).size, 5);
  assert.equal(note.references[0].passageId, note.references[1].passageId);
  assert.match(note.references[0].passageId, /^p-/);
  assert.match(note.references[2].passageId, /^p-/, 'A quotation citation belongs to its paragraph, not also the blockquote');
  assert.match(note.references[3].passageId, /^li-/);
  assert.match(note.references[4].passageId, /^table-/);
  assert.ok(note.references.every((reference) => reference.section === 'Chapter › Argument'));
  assert.equal(note.references[0].text, 'A first claim. And another.');
  const ids = idsIn(result.html);
  for (const reference of note.references) {
    assert.ok(ids.has(reference.id));
    assert.ok(ids.has(reference.passageId));
  }
  assert.deepEqual(note.links, [{ href: 'https://example.org/book', text: 'the original book' }]);
  assert.match(note.text, /A second paragraph with literal code\./);
  assert.match(note.html, /<em>original<\/em>/);
  assert.match(note.html, /<code>literal code<\/code>/);
  assert.doesNotMatch(note.html, /\bid=|footnote-backref|source-note-meta|data-passage/);
  assert.equal(noteByLabel(result, 'unlinked').linked, false);
  assert.deepEqual(noteByLabel(result, 'unlinked').references, []);
});

test('citations inside linked and unlinked source notes retain their true source-note context', () => {
  const result = renderMarkdown('# Thesis\n\nBody.[^outer]\n\n' +
    '[^outer]: A source note citing another note.[^inner]\n\n' +
    '[^inner]: The inner note.\n\n' +
    '[^unlinked]: An uncited source note also cites the inner note.[^inner]\n');
  const inner = noteByLabel(result, 'inner');
  assert.equal(inner.references.length, 2);
  assert.deepEqual(inner.references.map((reference) => reference.section).sort(),
    ['Source note [^outer]', 'Source note [^unlinked]']);
  assert.ok(inner.references.every((reference) => reference.passageId.startsWith('p-')));
  const outer = noteByLabel(result, 'outer');
  assert.match(outer.html, /href="kissinger_thesis\.html#source-note-inner">\[\^inner\]<\/a>/);
  assert.doesNotMatch(outer.html, /footnote-ref|\bid=|href="#/);
  assert.equal(noteByLabel(result, 'unlinked').linked, false);
  const ids = idsIn(result.html);
  for (const reference of inner.references) assert.ok(ids.has(reference.id));
  // Generating the independent catalogue body must not rewrite reader previews.
  assert.match(result.html, /<sup class="footnote-ref"><a href="#fn2"/);
});

test('anonymous inline notes do not acquire invented source labels', () => {
  const result = renderMarkdown('Body.^[An inline note referring to a labeled source.[^book]]\n\n[^book]: A real source definition.');
  assert.deepEqual(result.sourceNotes.map((note) => note.label), ['book']);
  assert.equal(result.sourceNotes[0].references.length, 1);
  assert.match(result.sourceNotes[0].references[0].section, /^Inline note \d+$/);
});

test('catalogue body links stay within the originating reader document', () => {
  const result = renderMarkdown('# Summary\n\nA fact.[^note]\n\n[^note]: See [the summary](#summary).',
    { documentId: 'summary' });
  assert.match(result.sourceNotes[0].html, /href="henry_a_kissinger_[^"]+_summary\.html#summary"/);
});

test('catalogue note identities and passage targets survive earlier reference insertions', () => {
  const source = '# Chapter\n\nA persistent claim.[^keep]\n\n[^keep]: A persistent note.';
  const before = noteByLabel(renderMarkdown(source), 'keep');
  const after = noteByLabel(renderMarkdown('Earlier.[^new]\n\n[^new]: Earlier note.\n\n' + source), 'keep');
  assert.equal(before.id, after.id);
  assert.equal(before.references[0].passageId, after.references[0].passageId);
  assert.notEqual(before.references[0].id, after.references[0].id, 'Legacy numbered reference IDs may change independently');
});

test('catalogue text and HTML preserve source labels safely and qualify local source links', () => {
  const label = 'Kant:§%/é';
  const result = renderMarkdown(`Body.[^${label}]\n\n` +
    `[^${label}]: A [local section](#chapter), a [website](https://example.org/?x=1&y=2), ` +
    'and <script>alert("raw source")</script>.\n\n' +
    '[^orphan]: [Unsafe](javascript:alert(1)) and [email](mailto:editor@example.org).');
  const note = noteByLabel(result, label);
  assert.equal(note.id, sourceNoteId(label));
  assert.equal(note.label, label);
  assert.match(note.html, /href="kissinger_thesis\.html#chapter"/);
  assert.match(note.html, /&lt;script&gt;/);
  assert.doesNotMatch(note.html, /<script>/);
  assert.deepEqual(note.links, [{ href: 'https://example.org/?x=1&y=2', text: 'website' }]);
  assert.deepEqual(noteByLabel(result, 'orphan').links, []);
  assert.doesNotMatch(noteByLabel(result, 'orphan').html, /href="javascript:/);
});

test('the real thesis catalogue accounts for every definition and every rendered reference', async () => {
  const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
  const labels = [...source.matchAll(/^\[\^([^\]]+)\]:/gm)].map((match) => match[1]);
  const result = renderMarkdown(source);
  const ids = idsIn(result.html);
  assert.equal(result.sourceNotes.length, 532);
  assert.deepEqual(result.sourceNotes.map((note) => note.label), labels, 'Original definition order is retained');
  assert.equal(result.sourceNotes.filter((note) => note.linked).length, 382);
  assert.equal(result.sourceNotes.filter((note) => !note.linked).length, 150);
  const references = result.sourceNotes.flatMap((note) => note.references);
  assert.equal(references.length, (result.html.match(/class="footnote-ref"/g) || []).length);
  assert.equal(new Set(references.map((reference) => reference.id)).size, references.length);
  for (const note of result.sourceNotes) {
    assert.ok(ids.has(note.id), `Note target must resolve: ${note.label}`);
    assert.ok(note.text.trim() && note.html.trim(), `A source definition must remain present: ${note.label}`);
    assert.equal(note.linked, note.references.length > 0);
    // A mirror is added by the renderer. Keep the separate check for source-note UI
    // on the original note markup, including every other link and attribute.
    const sourceHtml = note.html.replace(/<span class="source-mirror" data-reader-exclude="">[\s\S]*?<\/span>/g, '');
    assert.doesNotMatch(sourceHtml, /\sid="|class="footnote-backref"|data-reader-exclude/);
    for (const reference of note.references) {
      assert.ok(ids.has(reference.id), `Reference target must resolve: ${reference.id}`);
      assert.ok(ids.has(reference.passageId), `Passage target must resolve: ${reference.passageId}`);
      assert.ok(reference.section.trim());
      assert.ok(reference.text.trim());
    }
  }
});
