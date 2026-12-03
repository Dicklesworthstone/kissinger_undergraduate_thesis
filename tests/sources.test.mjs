import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildSources, renderSources, sourceHost } from '../scripts/build-sources.mjs';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const root = new URL('../', import.meta.url);
const idsIn = (html) => [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);

test('published source catalog retains every original note, citation, and valid reader destination in both roots', async () => {
  const { outputs, notes, references } = await buildSources({ check: true });
  const source = await readFile(new URL('docs/kissinger_thesis.md', root), 'utf8');
  const original = renderMarkdown(source).sourceNotes;
  assert.equal(notes, 551);
  assert.equal(references, original.reduce((total, note) => total + note.references.length, 0));
  for (const directory of ['', 'docs/']) {
    const html = outputs.get(directory + 'sources.html');
    const catalog = JSON.parse(outputs.get(directory + 'sources.json'));
    const reader = await readFile(new URL(directory + 'kissinger_thesis.html', root), 'utf8');
    const readerIds = new Set(idsIn(reader));
    const catalogIds = idsIn(html);
    assert.equal(catalogIds.length, new Set(catalogIds).size, 'Source bodies must not duplicate passage or reference IDs');
    assert.equal((html.match(/class="source-card"/g) || []).length, notes);
    assert.equal((html.match(/data-source-reference>/g) || []).length, references);
    assert.equal((html.match(/class="source-unlinked"/g) || []).length, original.filter((note) => !note.linked).length);
    assert.doesNotMatch(html, /class="source-card"[^>]*\bhidden\b/, 'Every note remains readable without JavaScript');
    assert.equal(Object.keys(catalog.citationScans).length, 195);
    for (const [id, scan] of Object.entries(catalog.citationScans)) {
      assert.ok(html.includes(`href="kissinger_thesis.html#${encodeURIComponent(id)}" data-source-reference>Open reference</a> · <a href="${scan.url}"`));
    }
    assert.equal(catalog.version, 1);
    assert.equal(catalog.document, 'thesis');
    assert.deepEqual(catalog.notes, original.map(({ html: _html, ...note }) => note));
    for (const [, fragment] of html.matchAll(/href="kissinger_thesis\.html#([^"]+)"/g)) {
      assert.ok(readerIds.has(decodeURIComponent(fragment)), `Broken source/citation destination: ${fragment}`);
    }
    for (const note of catalog.notes) {
      assert.ok(catalogIds.includes(note.id));
      for (const link of note.links) assert.ok(['https:', 'http:'].includes(new URL(link.href).protocol));
    }
  }
  assert.equal(outputs.get('sources.html'), outputs.get('docs/sources.html'));
  assert.equal(outputs.get('sources.json'), outputs.get('docs/sources.json'));
});

test('repeated citations in a passage are grouped without losing exact occurrence links', () => {
  const { sourceNotes } = renderMarkdown('# Argument\n\nClaim.[^work] Another claim.[^work]\n\n[^work]: Source text.');
  const html = renderSources(sourceNotes);
  assert.match(html, /1 citing passage · 2 references/);
  assert.equal((html.match(/data-source-passage>/g) || []).length, 1);
  assert.equal((html.match(/data-source-reference>/g) || []).length, 2);
  for (const reference of sourceNotes[0].references) assert.ok(html.includes(`href="kissinger_thesis.html#${encodeURIComponent(reference.id)}"`));
});

test('source labels, excerpts, and source website filters are safely rendered', () => {
  const label = 'Kant:§%/é';
  const { sourceNotes } = renderMarkdown(`A <script>claim</script>.[^${label}]\n\n[^${label}]: [A source](https://www.example.org/?a=1&b=2) and <script>literal text</script>.`);
  const html = renderSources(sourceNotes);
  assert.doesNotMatch(html, /<script>(?:claim|literal)/);
  assert.match(html, /&lt;script&gt;literal text&lt;\/script&gt;/);
  assert.ok(html.includes(`href="kissinger_thesis.html#${encodeURIComponent(sourceNotes[0].id)}"`));
  assert.match(html, /<option value="example.org">example.org<\/option>/);
  assert.equal(sourceHost('https://www.example.org/book'), 'example.org');
  assert.equal(sourceHost('javascript:alert(1)'), null);
  assert.equal(sourceHost('/local-link'), null);
});
