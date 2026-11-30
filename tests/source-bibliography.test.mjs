import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildBibliographyIndex } from '../scripts/build-bibliography.mjs';
import { matchBibliographyLinks, renderBibliographyLinks } from '../scripts/bibliography-links.mjs';
import { renderSources } from '../scripts/build-sources.mjs';
import { renderMarkdown } from '../scripts/build-readers.mjs';

test('source-to-bibliography links require identical supplied URLs and preserve whole entries', () => {
  const notes = [
    { id: 'source-a', links: [{ href: 'https://example.org/book?a=1' }, { href: 'https://example.org/book?a=1' }] },
    { id: 'source-b', links: [{ href: 'https://example.org/book?a=2' }] },
    { id: 'source-c', links: [{ href: 'https://example.org/book?a=1#chapter' }] },
    { id: 'source-d', links: [{ href: 'javascript:alert(1)' }] },
  ];
  const bibliography = [
    { id: 'entry-a', title: 'First work; Second work', categoryLabel: 'Books', links: ['https://example.org/book?a=1', 'https://example.org/book?a=1'] },
    { id: 'entry-b', title: 'Another paragraph', categoryLabel: 'Other', links: ['https://example.org/book?a=1'] },
    { id: 'entry-c', title: 'First work; Second work', categoryLabel: 'Books', links: ['https://example.org/other', 'javascript:alert(1)'] },
  ];
  const before = JSON.stringify({ notes, bibliography });
  const matches = matchBibliographyLinks(notes, bibliography);
  assert.equal(matches.size, 1);
  assert.deepEqual(matches.get('source-a').map(entry => entry.id), ['entry-a', 'entry-b']);
  assert.equal(matches.get('source-a')[0].title, 'First work; Second work');
  assert.deepEqual(matches.get('source-a')[0].urls, ['https://example.org/book?a=1']);
  assert.equal(JSON.stringify({ notes, bibliography }), before);
});

test('reverse bibliography links encode destinations and render original-looking markup as text', () => {
  const html = renderBibliographyLinks([{ id: 'bibliography-É%/<test>', title: '<script>work</script>',
    categoryLabel: 'A & B', urls: ['https://example.org/?a=1&b="two"'] }]);
  assert.ok(html.includes('bibliography.html#' + encodeURIComponent('bibliography-É%/<test>')));
  assert.match(html, /&lt;script&gt;work&lt;\/script&gt;/u);
  assert.match(html, /A &amp; B/u);
  assert.doesNotMatch(html, /<script>|href="[^"]*"two"/u);
  assert.match(html, /does not identify which work or edition/u);
  assert.equal(renderBibliographyLinks(), '');
});

test('all proven bibliography relationships are navigable back from their original source notes', async () => {
  const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
  const { sourceNotes } = renderMarkdown(source);
  const { bibliography } = buildBibliographyIndex(source);
  const matches = matchBibliographyLinks(sourceNotes, bibliography);
  const relationships = bibliography.flatMap(entry => entry.related.map(note => ({ entry, note })));
  assert.equal(matches.size, new Set(relationships.map(({ note }) => note.id)).size);
  assert.equal([...matches.values()].reduce((count, entries) => count + entries.length, 0), relationships.length);
  for (const { entry, note } of relationships) {
    const reverse = matches.get(note.id)?.find(value => value.id === entry.id);
    assert.ok(reverse, `Missing reverse relationship: ${note.id} to ${entry.id}`);
    assert.deepEqual([...reverse.urls].sort(), [...note.urls].sort());
  }
  const html = renderSources(sourceNotes, bibliography);
  assert.equal((html.match(/class="source-bibliography"/gu) || []).length, matches.size);
  const entryIds = new Set(bibliography.map(entry => entry.id));
  for (const [, target] of html.matchAll(/href="bibliography\.html#([^"]+)" data-source-bibliography/gu)) {
    assert.ok(entryIds.has(decodeURIComponent(target)), `Broken bibliography destination: ${target}`);
  }
  for (const note of sourceNotes) assert.ok(html.includes(`<div class="source-body">${note.html}</div>`));
});
