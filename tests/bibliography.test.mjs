import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBibliographyIndex, buildBibliography, renderBibliography } from '../scripts/build-bibliography.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = await readFile(path.join(root, 'docs/kissinger_thesis.md'), 'utf8');
const template = await readFile(path.join(root, 'templates/bibliography.html'), 'utf8');
const fixture = `# Title

## The Argument

A passage cites a source.[^a] Another cites a different link.[^other]

## Bibliography

### Basic Texts:

**Writer, A.** — First work. [Available](https://example.org/shared)
Second work in the same entry. [Another edition](https://example.org/second)

**Writer, B.** — Similar title, different URL. [Available](https://example.org/shared?edition=2)

[^a]: A note with a [supplied source](https://example.org/shared) and [another source](https://example.org/second).

[^other]: A note that uses a different URL. [Source](http://example.org/shared)

[^unlinked]: An original unlinked definition with [a source](https://example.org/shared).
`;

test('bibliography entries preserve complete multi-work paragraphs, rich text, and original categories', () => {
  const index = buildBibliographyIndex(fixture);
  assert.equal(index.bibliography.length, 2);
  assert.equal(index.notes.length, 3);
  assert.deepEqual(index.categories.map(category => category.label), ['Basic Texts:']);
  const first = index.bibliography[0];
  assert.match(first.text, /First work.*Second work in the same entry/u);
  assert.deepEqual(first.links, ['https://example.org/shared', 'https://example.org/second']);
  assert.match(first.html, /<strong>Writer, A\.<\/strong>/u);
  assert.ok(!/\bid=/u.test(first.html), 'Copied content must not duplicate original reader anchors');
  assert.match(first.anchor, /^p-[\da-f]{12}$/u);
});

test('only identical supplied URLs connect entries to the existing source-note catalog', () => {
  const index = buildBibliographyIndex(fixture);
  const first = index.bibliography[0];
  assert.equal(first.related.length, 2);
  const shared = first.related.find(record => record.id === 'source-note-a');
  assert.deepEqual(shared.urls, ['https://example.org/shared', 'https://example.org/second']);
  assert.ok(first.related.some(record => record.id === 'source-note-unlinked'));
  assert.ok(!first.related.some(record => record.id === 'source-note-other'));
  assert.deepEqual(index.bibliography[1].related, []);
  const html = renderBibliography(index, template);
  assert.match(html, /Same supplied source link/u);
  assert.match(html, /does not identify which edition or work/u);
  assert.match(html, /href="sources\.html#source-note-a"/u);
  assert.ok(!html.includes('href="#source-note-a"'));
  assert.ok(!html.includes('id="source-note-a"'), 'The bibliography must not duplicate the note catalog');
  assert.equal((html.match(/class="bibliography-card"/gu) || []).length, 2);
});

test('anonymous inline notes never create links to missing source-catalog records', () => {
  const index = buildBibliographyIndex('# Title\n\nAn inline source.^[See [Source](https://example.org/inline).]\n\n## Bibliography\n\n### Texts\n\n**Writer.** [Work](https://example.org/inline).\n');
  assert.equal(index.notes.length, 1);
  assert.equal(index.notes[0].label, null);
  assert.deepEqual(index.bibliography[0].related, []);
  assert.ok(!renderBibliography(index, template).includes('inline-note-'));
});

test('related-note destinations use stable encoded source labels across renumbering', () => {
  const label = 'Kant:§%/é';
  const initial = `# Title\n\nText.[^${label}]\n\n## Bibliography\n\n### Texts\n\n**Writer.** [Work](https://example.org/work).\n\n[^${label}]: [Source](https://example.org/work).\n`;
  const before = buildBibliographyIndex(initial).bibliography[0];
  const after = buildBibliographyIndex('# Earlier\n\nFirst.[^new]\n\n[^new]: New note.\n\n' + initial).bibliography[0];
  assert.equal(before.anchor, after.anchor);
  assert.deepEqual(before.related, after.related);
  assert.equal(before.related[0].id, 'source-note-' + encodeURIComponent(label));
  const html = renderBibliography(buildBibliographyIndex(initial), template);
  assert.ok(html.includes('href="sources.html#' + encodeURIComponent(before.related[0].id) + '"'));
  assert.ok(html.includes('href="kissinger_thesis.html#' + encodeURIComponent(before.anchor) + '"'));
});

test('untrusted-looking bibliography text stays inert and internal links return to the thesis', () => {
  const index = buildBibliographyIndex('# Title\n\n## Bibliography\n\n### Texts\n\n**Writer.** <script>alert(1)</script> [bad](javascript:alert(1)) and [section](#title).\n');
  const html = renderBibliography(index, template);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('href="javascript:'));
  assert.match(index.bibliography[0].html, /href="kissinger_thesis\.html#title"/u);
  assert.throws(() => renderBibliography(index, '{{unknown}}'), /Unknown bibliography template value/u);
});

test('the actual bibliography preserves 70 entries in 10 categories and links only to existing notes', async () => {
  const index = buildBibliographyIndex(source);
  assert.equal(index.bibliography.length, 70);
  assert.equal(index.categories.length, 10);
  assert.equal(index.notes.length, 547);
  const labels = [...source.matchAll(/^\[\^([^\]]+)\]:/gm)].map(match => match[1]);
  assert.deepEqual(index.notes.map(note => note.label).sort(), labels.sort());
  const thesis = await readFile(path.join(root, 'kissinger_thesis.html'), 'utf8');
  const catalog = await readFile(path.join(root, 'sources.html'), 'utf8');
  const thesisIds = new Set([...thesis.matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]));
  const catalogIds = new Set([...catalog.matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]));
  const notes = new Map(index.notes.map(note => [note.id, note]));
  const matches = [];
  for (const entry of index.bibliography) {
    assert.ok(thesisIds.has(entry.anchor), entry.anchor);
    assert.ok(index.categories.some(category => category.id === entry.category));
    for (const relation of entry.related) {
      assert.ok(catalogIds.has(relation.id), relation.id);
      assert.ok(notes.has(relation.id), relation.id);
      assert.ok(relation.urls.length > 0);
      for (const url of relation.urls) assert.ok(entry.links.includes(url) && notes.get(relation.id).links.includes(url));
      matches.push(relation);
    }
  }
  assert.equal(matches.length, 25);
});

test('root and docs publish complete current bibliography pages with self-contained local dependencies', async () => {
  const { index, outputs } = await buildBibliography({ check: true });
  assert.equal(outputs.get('bibliography.html'), outputs.get('docs/bibliography.html'));
  for (const [relative, html] of outputs) {
    if (!relative.endsWith('.html')) continue;
    const ids = [...html.matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]);
    assert.equal(ids.length, new Set(ids).size);
    for (const [, target] of html.matchAll(/href="#([^"]+)"/gu)) assert.ok(ids.includes(decodeURIComponent(target)), target);
    assert.equal((html.match(/class="bibliography-card"/gu) || []).length, index.bibliography.length);
    assert.equal((html.match(/class="bibliography-category-group"/gu) || []).length, 10);
    assert.ok(!html.includes('class="source-card"'));
    assert.ok(!html.includes('{{'));
    for (const [, dependency] of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/gu)) {
      assert.ok(!/^https?:/u.test(dependency), dependency);
      await access(path.resolve(root, path.dirname(relative), dependency));
    }
  }
});
