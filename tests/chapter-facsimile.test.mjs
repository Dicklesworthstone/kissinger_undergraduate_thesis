import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

test('the reader and EPUB open the verified typescript leaves at their corresponding headings', async () => {
  const text = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
  const expected = [
    ['the-meaning-of-history', 0, 'title page'],
    ['table-of-contents', 1, 'table of contents'],
    ['introductory-note', 2, 'printed page I'],
    ['the-argument', 6, 'printed page 1'],
    ['history-as-intuition-spengler', 35, 'printed page 31'],
    ['p-5d4dc29f6515', 66, 'printed page 62'],
    ['p-0792418c1e05', 74, 'printed page 70'],
    ['p-86a4463f53c9', 82, 'printed page 78'],
    ['p-9f27f59af8fa', 87, 'printed page 83'],
    ['p-3bf01fd2fad1', 94, 'printed page 90'],
    ['history-as-an-empirical-science-toynbee', 138, 'printed page 133'],
    ['p-f4c9ca5ebedb', 150, 'printed page 145'],
    ['history-and-mans-experience-of-morality-kant', 267, 'printed page 260'],
    ['p-639dbacc60ea', 279, 'printed page 272'],
    ['the-sense-of-responsibility', 331, 'printed page 323'],
    ['p-2cac047730e3', 338, 'printed page 330'],
    ['appendix', 359, 'printed page 350'],
    ['summary', 375, 'printed page 365'],
    ['iii-pre-assertional-logic', 376, 'printed page 366'],
    ['the-theory-of-systems', 381, 'printed page 371'],
    ['generalization-of-the-notion-of-a-code', 388, 'printed page 378'],
    ['bibliography', 395, 'printed page 384'],
  ];
  const prefix = 'https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant';
  for (const xhtmlOut of [false, true]) {
    const { html, toc, sourceNotes } = renderMarkdown(text, { xhtmlOut, readingRoute: true });
    const links = [...html.matchAll(/<h([1-6])\b[^>]*\bid="([^"]+)"[^>]*>[\s\S]*?<\/h\1>/g)].flatMap(heading => {
      const link = html.slice(heading.index + heading[0].length).match(/^\s*<p class="related-reading chapter-facsimile" data-reader-exclude=""><a href="([^"]+)">([^<]+)<\/a><\/p>/);
      return link ? [[heading[2], link[1], link[2]]] : [];
    });
    assert.deepEqual(links,
      expected.map(([heading, leaf, page]) => [heading, prefix + '/page/n' + leaf + '/mode/1up', 'Scanned typescript · ' + page]));
    assert.equal((html.match(/class="related-reading chapter-facsimile"/g) || []).length, expected.length);
    assert.ok(!toc.includes(prefix));
    // A source note can itself cite the original scan (including the unresolved
    // printed p. 160 note). Heading controls must not become source-note text.
    assert.ok(!JSON.stringify(sourceNotes).includes('Scanned typescript · '));
  }
  for (const documentId of ['outline', 'summary']) {
    assert.ok(!renderMarkdown('# The Meaning of History\n\n## Summary', { documentId }).html.includes(prefix));
  }
});
