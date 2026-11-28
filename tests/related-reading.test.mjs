import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DOCUMENTS, renderMarkdown } from '../scripts/build-readers.mjs';

const renderAid = (text) => renderMarkdown(text, { documentId: 'summary' }).html;
const thesisLinks = (html) => [...html.matchAll(/href="kissinger_thesis\.html#([^"]+)"/g)].map((m) => m[1]);

test('a comparative question offers both named chapters after the full prompt', () => {
  const html = renderAid('## Question 3\n\nHow does **Toynbee** differ from *Spengler*?\n\n### Answer\n\nA generated interpretation mentions Kant.');
  assert.deepEqual(thesisLinks(html), ['history-as-intuition-spengler', 'history-as-an-empirical-science-toynbee']);
  assert.match(html, /<em>Spengler<\/em>\?<\/p>\s*<p class="related-reading">/);
  assert.deepEqual(thesisLinks(renderAid('## A comparison\n\nKant appears only in this generated answer.')), []);
});

test('explicit section topics resolve to more specific reading without a duplicate chapter link', () => {
  assert.deepEqual(thesisLinks(renderAid("## Kant's Categorical Imperative")), ['the-philosophy-of-history---derived-from-the-categorical-imperative']);
  assert.deepEqual(thesisLinks(renderAid('## Pre-assertional logic')), ['iii-pre-assertional-logic']);
  assert.deepEqual(thesisLinks(renderAid('## Cultural development')), []);
  assert.deepEqual(thesisLinks(renderMarkdown('## Spengler').html), []);
});

test('all related readings resolve to actual thesis headings in each publication', async () => {
  for (const root of ['../', '../docs/']) {
    const read = (doc) => readFile(new URL(root + doc.output, import.meta.url), 'utf8');
    const thesis = await read(DOCUMENTS[0]);
    const ids = new Set([...thesis.matchAll(/<h[1-6] id="([^"]+)"/g)].map((m) => m[1]));
    for (const aid of DOCUMENTS.slice(1)) {
      const sections = new Set(thesisLinks(await read(aid)));
      assert.ok(sections.size >= 3, 'Readers should reach multiple chapters');
      for (const section of sections) assert.ok(ids.has(section), 'Missing thesis heading ' + section);
    }
  }
});
