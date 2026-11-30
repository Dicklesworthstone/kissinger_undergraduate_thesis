import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { bibliographyCatalog, buildBibliography, buildBibliographyIndex, renderBibliography } from '../scripts/build-bibliography.mjs';

const commonJS = { exports: {} };
vm.runInNewContext(readFileSync(new URL('../assets/bibliography.js', import.meta.url), 'utf8'), { module: commonJS });
const { createReadingList, readingListMarkdown } = commonJS.exports;
const plain = value => JSON.parse(JSON.stringify(value));
const template = readFileSync(new URL('../templates/bibliography.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const catalog = bibliographyCatalog(buildBibliographyIndex(source));
const exportedAt = '2026-11-30T00:00:00Z';
const snapshot = entry => ({ id: entry.id, category: entry.category, label: entry.label,
  text: entry.text, links: [...entry.links] });

test('complete bibliography catalogs preserve all 70 original paragraphs, categories, URLs, and proven note relations', async () => {
  const index = buildBibliographyIndex(source);
  assert.equal(catalog.entries.length, 70);
  assert.equal(catalog.categories.length, 10);
  assert.equal(catalog.entries.reduce((total, entry) => total + entry.relatedNotes.length, 0), 25);
  for (const [position, entry] of catalog.entries.entries()) {
    const original = index.bibliography[position];
    assert.equal(entry.text, original.text);
    assert.equal(entry.anchor, original.anchor);
    assert.equal(entry.label, original.title, 'Labels remain display labels, not inferred author or work fields');
    assert.deepEqual(entry.links, original.links);
    assert.deepEqual(entry.relatedNotes.map(note => note.urls), original.related.map(note => note.urls));
    assert.ok(!('author' in entry) && !('year' in entry) && !('publisher' in entry) && !('edition' in entry));
    assert.equal(entry.url, catalog.canonical + '#' + encodeURIComponent(entry.id));
    for (const relation of entry.relatedNotes) {
      assert.ok(relation.urls.every(url => entry.links.includes(url)));
      assert.ok(relation.url.endsWith('#' + encodeURIComponent(relation.id)));
    }
  }
  const { outputs } = await buildBibliography({ check: true });
  assert.equal(outputs.get('bibliography.json'), outputs.get('docs/bibliography.json'));
  assert.deepEqual(JSON.parse(outputs.get('bibliography.json')), catalog);
  for (const directory of ['', 'docs/']) {
    const html = outputs.get(directory + 'bibliography.html');
    const embedded = html.match(/<script type="application\/json" id="bibliography-catalog">([\s\S]*?)<\/script>/u)?.[1];
    assert.ok(embedded);
    assert.deepEqual(JSON.parse(embedded), catalog, 'Embedded exports and the downloadable catalog describe the same edition');
    assert.match(html, /href="bibliography\.json" download/u);
  }
});

test('filtered reading lists retain every matching entry and original category order', () => {
  for (const category of catalog.categories) {
    const entries = catalog.entries.filter(entry => entry.category === category.id);
    const list = createReadingList(catalog, entries.map(snapshot), { category: category.id, q: 'a saved query' }, exportedAt);
    assert.equal(list.entries.length, entries.length);
    assert.equal(list.exportedAt, exportedAt);
    assert.deepEqual(plain(list.entries), entries);
    assert.deepEqual(plain(list.categories), [category]);
    assert.equal(list.filters.q, 'a saved query');
  }
  const all = createReadingList(catalog, catalog.entries.map(snapshot), {}, exportedAt);
  assert.equal(all.entries.length, 70);
  assert.deepEqual(plain(all.categories), catalog.categories);
  const markdown = readingListMarkdown(all);
  assert.match(markdown, /70 complete original bibliography entries/u);
  assert.equal((markdown.match(/^### /gm) || []).length, 70);
  assert.match(markdown, /may name several works/u);
  assert.match(markdown, /exact same supplied URL/u);
  assert.ok(markdown.includes('https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/sources.html#'));
  all.entries[0].links.push('https://example.test/a-personal-edit');
  assert.ok(!catalog.entries[0].links.includes('https://example.test/a-personal-edit'), 'Exports do not mutate the published catalog');
});

test('multi-work paragraphs and long original entries are exported whole without parsed citation guesses', () => {
  const paragraph = '**Writer, A.** — First work; second work; third work. ' + 'A complete original detail. '.repeat(200) +
    '[Supplied link](https://example.test/source)';
  const index = buildBibliographyIndex('# Title\n\n## Bibliography\n\n### Original category\n\n' + paragraph + '\n');
  const fixture = bibliographyCatalog(index);
  assert.equal(fixture.entries.length, 1);
  const list = createReadingList(fixture, fixture.entries.map(entry => entry.id), {}, exportedAt);
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].text, index.bibliography[0].text);
  assert.ok(list.entries[0].text.length > 5000);
  assert.ok(readingListMarkdown(list).includes(list.entries[0].text));
});

test('reading lists reject missing entries, mismatched snapshots, changed URLs, and invalid relations atomically', () => {
  const entry = catalog.entries.find(entry => entry.links.length);
  const selected = snapshot(entry);
  for (const selection of [[], ['missing'], [entry.id, entry.id], [null],
    [{ ...selected, text: 'Different text' }], [{ ...selected, links: ['https://example.test/another-edition'] }],
    [{ ...selected, label: 'A different display label' }]]) {
    assert.throws(() => createReadingList(catalog, selection, {}, exportedAt), /catalog does not match/u);
  }
  const changed = plain(catalog);
  changed.entries.find(item => item.id === entry.id).links[0] = 'https://example.test/another-edition';
  assert.throws(() => createReadingList(changed, [selected]), /catalog does not match/u);
  const unsafe = plain(catalog);
  unsafe.entries[0].url = 'javascript:alert(1)';
  assert.throws(() => createReadingList(unsafe, [entry.id]), /catalog does not match/u);
  const brokenRelation = plain(catalog);
  brokenRelation.entries.find(item => item.relatedNotes.length).relatedNotes[0].urls = ['https://example.test/unsupported'];
  assert.throws(() => createReadingList(brokenRelation, [entry.id]), /catalog does not match/u);
  assert.throws(() => createReadingList({ ...catalog, entries: [...catalog.entries, entry] }, [entry.id]), /catalog does not match/u);
  assert.throws(() => createReadingList({ ...catalog, version: 99 }, [entry.id]), /catalog does not match/u);
  assert.throws(() => createReadingList(catalog, [entry.id], { category: 'another-category' }), /catalog does not match/u);
});

test('catalog embedding and Markdown exports keep untrusted-looking original text inert', () => {
  const index = buildBibliographyIndex('# Title\n\nA citation.[^Kant:§%/é]\n\n## Bibliography\n\n### Original category\n\n' +
    '**Writer.** <script>alert(1)</script> [A supplied source](https://example.test/source).\n\n' +
    '[^Kant:§%/é]: [Same URL](https://example.test/source).\n');
  const fixture = bibliographyCatalog(index);
  const html = renderBibliography(index, template);
  const embedded = html.match(/<script type="application\/json" id="bibliography-catalog">([\s\S]*?)<\/script>/u)?.[1];
  assert.ok(embedded && !embedded.includes('<'));
  assert.deepEqual(JSON.parse(embedded), fixture);
  const list = createReadingList(fixture, fixture.entries.map(snapshot), { q: '<img onerror=x>' }, exportedAt);
  const markdown = readingListMarkdown(list);
  assert.doesNotMatch(markdown, /(?<!\\)<(?:script>|img onerror)/u);
  assert.ok(markdown.includes('\\<script\\>alert(1)\\</script\\>'));
  const relation = fixture.entries[0].relatedNotes[0];
  assert.ok(markdown.includes('#' + encodeURIComponent(relation.id)), 'Encode literal percent signs in source-note IDs');
});
