import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { KANT_OVERLAP } from '../scripts/kant-overlap.mjs';

const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const { start, continuation, canonicalMoralHeading, variantMoralHeading } = KANT_OVERLAP;

test('the web reader and EPUB carry one continuous Kant sequence and the separately addressable variants', () => {
  for (const xhtmlOut of [false, true]) {
    const { html, headings } = renderMarkdown(source, { xhtmlOut, readingRoute: true });
    const fragments = html.split('<section class="transcription-variants"');
    assert.equal(fragments.length, 2);
    const [main, appendixAndNotes] = fragments;
    const variants = appendixAndNotes.slice(0, appendixAndNotes.indexOf('</section>'));
    const position = (fragment, id) => {
      const key = `id="${id}"`;
      assert.equal(fragment.split(key).length, 2, `single target for ${id}`);
      return fragment.indexOf(key);
    };
    assert.ok(position(main, canonicalMoralHeading) < position(main, continuation));
    assert.ok(position(main, continuation) < position(main, 'the-sense-of-responsibility'));
    assert.match(main, /To work for peace represents man’s noblest duty to be violated only in self-defense/);
    assert.ok(position(variants, start) < position(variants, 'p-4dce2623f5a9'));
    assert.ok(position(variants, 'p-4dce2623f5a9') < position(variants, variantMoralHeading));
    assert.ok(!main.includes(`id="${start}"`));
    assert.ok(!main.includes('>one hand in the person of Attawulf'));
    assert.ok(!variants.includes('To work for peace represents man’s noblest duty'));
    assert.match(main, /href="#transcription-variants"/);
    assert.ok(variants.includes(`href="#${continuation}"`));
    const ids = headings.map(heading => heading.id);
    assert.ok(ids.indexOf('bibliography') < ids.indexOf('transcription-variants'));
    assert.ok(ids.indexOf('transcription-variants') < ids.indexOf(variantMoralHeading));
    for (const id of ['footnotes-2', 'footnotes-3']) {
      assert.equal(ids.includes(id), false);
      assert.ok(main.includes(`id="${id}"`));
    }
  }
});

test('original numbered references resolve in their proper continuous or variant sections', () => {
  const { sourceNotes } = renderMarkdown(source);
  const repeated = sourceNotes.find(note => note.label === '1878-2').references;
  assert.deepEqual(repeated.map(({ id, passageId, section }) => [id, passageId, section]), [
    ['fnref226', 'p-419756d3217a', 'History-as-an-Empirical-Science (Toynbee) › Conclusions'],
    ['fnref226:1', 'p-419756d3217a-2', 'Transcription variants'],
  ]);
  assert.equal(sourceNotes.find(note => note.label === '1_12').references[0].section,
    'History and Man’s Experience of Morality (Kant) › Moral Philosophy');
});
