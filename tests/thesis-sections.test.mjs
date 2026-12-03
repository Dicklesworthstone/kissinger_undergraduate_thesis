import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { chapterEvidence } from '../scripts/chapter-source-links.mjs';
import { studySections } from '../scripts/study-guide.mjs';
import { restoreThesisSections, THESIS_SECTIONS } from '../scripts/thesis-sections.mjs';

const source = readFileSync(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const canonical = THESIS_SECTIONS.filter(section => section.chapter !== 'transcription-variants');

test('the reader and complete EPUB expose the original section hierarchy at every published passage ID', () => {
  for (const xhtmlOut of [false, true]) {
    const { html, headings, toc, authorSelections } = renderMarkdown(source, { xhtmlOut, readingRoute: true });
    for (const section of THESIS_SECTIONS) {
      const heading = headings.find(heading => heading.id === section.id);
      assert.ok(heading, section.text);
      assert.equal(heading.level, section.level);
      assert.equal(heading.text.replace(/[‘’]/gu, "'"), section.text);
      assert.ok(html.includes(`<h${section.level} id="${section.id}" data-passage="">`), section.id);
      assert.equal(html.split(`id="${section.id}"`).length, 2, 'one unchanged target: ' + section.id);
      assert.ok(toc.includes(`href="#${section.id}"`), 'contents destination: ' + section.id);
    }
    assert.equal(authorSelections.length, 11);
    assert.equal(authorSelections.find(step => step.label === 'Politics, Economics, The Machine').id, 'p-3bf01fd2fad1');
    assert.equal(authorSelections.find(step => step.label === 'The Nature and Genesis of Civilizations').id, 'p-f4c9ca5ebedb');
    assert.ok(headings.findIndex(heading => heading.id === 'transcription-variants') <
      headings.findIndex(heading => heading.id === 'p-639dbacc60ea-2'));
  }
});

test('source references and study hierarchy distinguish the restored sections from their preceding sections', () => {
  const { html, headings, sourceNotes } = renderMarkdown(source);
  const sections = studySections(headings);
  const evidence = chapterEvidence(headings, sourceNotes);
  for (const section of canonical) {
    assert.ok(sections.find(item => item.id === section.id).ancestors.includes(section.chapter));
    assert.ok(evidence.some(item => item.id === section.id && item.notes > 0), 'source scope: ' + section.text);
  }
  for (const id of ['p-0792418c1e05', 'p-86a4463f53c9', 'p-9f27f59af8fa']) {
    assert.deepEqual(sections.find(item => item.id === id).ancestors,
      ['history-as-intuition-spengler', 'p-5d4dc29f6515', id]);
  }
  const genesis = sourceNotes.flatMap(note => note.references).find(reference =>
    reference.text.startsWith('This becomes very noticeable in Toynbee'));
  assert.ok(genesis);
  assert.equal(genesis.section, 'History-as-an-Empirical-Science (Toynbee) › The Nature and Genesis of Civilizations');
  const sourceOnTitle = sourceNotes.find(note => note.label === 'sp-1m').references[0];
  assert.equal(sourceOnTitle.passageId, 'p-5d4dc29f6515');
  assert.equal(sourceOnTitle.text, THESIS_SECTIONS[0].text);
  assert.equal(sourceOnTitle.section, 'History-as-Intuition (Spengler) › ' + THESIS_SECTIONS[0].text);
  assert.ok(html.includes(`id="${sourceOnTitle.id}"`), 'original footnote occurrence retained');
  const kant = sourceNotes.find(note => note.label === '1_10').references;
  assert.ok(kant.some(reference => reference.section === 'History and Man’s Experience of Morality (Kant) › Kant’s Metaphysical Theory.'));
  const kantVariant = sourceNotes.find(note => note.label === '1_26').references;
  assert.ok(kantVariant.some(reference => reference.section === 'Transcription variants › Kant’s Metaphysical Theory.'));
});

function fixture(section) {
  const md = new MarkdownIt({ typographer: true }).use(footnote);
  const tokens = md.parse('## Original chapter\n\n' + section.text + '[^cite]\n\n[^cite]: Original source note.', {});
  tokens[0].attrSet('id', section.chapter);
  const open = tokens[3];
  open.attrSet('id', section.id);
  open.attrSet('data-passage', '');
  return { tokens, open, inline: tokens[4], headings: [
    { id: section.chapter, text: 'Original chapter', level: 2, question: false, preview: '' },
  ] };
}

test('restoring a title preserves its complete inline text, original citation and stored quotation selector', () => {
  const commonJS = { exports: {} };
  const context = { module: commonJS };
  vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
  vm.runInNewContext(readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8'), context);
  const { resolveQuoteParts } = commonJS.exports;
  for (const section of THESIS_SECTIONS) {
    const { tokens, open, inline, headings } = fixture(section);
    const originalTokens = JSON.stringify(inline);
    const attributes = JSON.stringify(open.attrs);
    const text = inline.children.filter(token => token.type === 'text').map(token => token.content).join('');
    const quote = { id: 'quote-000000000001', parts: [
      { anchor: section.id, start: 0, exact: text, prefix: '', suffix: '' },
    ] };
    const restored = restoreThesisSections(tokens, headings);
    assert.equal(JSON.stringify(inline), originalTokens);
    assert.equal(JSON.stringify(open.attrs), attributes);
    assert.equal(inline.children.filter(token => token.type === 'footnote_ref').length, 1);
    const resolved = resolveQuoteParts(quote, id => id === open.attrGet('id') ? { text } : null);
    assert.equal(resolved[0].end, text.length);
    assert.deepEqual(restoreThesisSections(tokens, restored.headings).headings, restored.headings);
  }
});

test('restoration refuses a moved or changed published title and leaves unrelated prose alone', () => {
  const section = THESIS_SECTIONS[0];
  for (const change of ['text', 'chapter', 'structure']) {
    const { tokens, inline, headings } = fixture(section);
    if (change === 'text') inline.children[0].content = 'Different prose at an old anchor';
    else if (change === 'chapter') tokens[0].attrSet('id', 'a-different-chapter');
    else tokens[5].type = 'blockquote_close';
    assert.throws(() => restoreThesisSections(tokens, headings), /Review the original thesis section/);
  }
  const tokens = new MarkdownIt().parse('## An unrelated document\n\n' + section.text, {});
  const before = JSON.stringify(tokens);
  const headings = [{ id: 'other', text: 'An unrelated document', level: 2 }];
  const restored = restoreThesisSections(tokens, headings);
  assert.equal(JSON.stringify(restored.tokens), before);
  assert.equal(restored.headings, headings);
});
