import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import { DOCUMENTS, buildReaders, renderMarkdown } from '../scripts/build-readers.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const idsIn = (html) => [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const normalize = (text) => text.replace(/\s+/g, ' ').trim();

function assertAnchorsResolve(html) {
  const ids = idsIn(html);
  assert.equal(ids.length, new Set(ids).size, 'Every ID must identify exactly one element');
  const available = new Set(ids);
  for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(available.has(target), `Unresolved in-document link: #${target}`);
  }
}

test('all heading levels receive unique links while established first slugs stay compatible', () => {
  const source = '# Title\n\n## Introduction\n\n### Introduction\n\n#### Introduction!\n\n##### 中文\n\n###### 中文\n\n## reader\n\n## introduction-2\n';
  const result = renderMarkdown(source);
  assert.deepEqual(result.headings.map(({ id }) => id), [
    'title', 'introduction', 'introduction-2', 'introduction-3', 'section', 'section-2', 'reader-2', 'introduction-2-2',
  ]);
  assertAnchorsResolve(result.html + result.toc);
  for (const { id, level } of result.headings) assert.ok(result.html.includes(`<h${level} id="${id}">`));
});

test('passage links survive unrelated insertions and unsafe Markdown HTML remains inert', () => {
  const passage = 'A persistent paragraph with *emphasis* and a [source](https://example.org).';
  const original = renderMarkdown(passage).html;
  const modified = renderMarkdown(`An unrelated new paragraph.\n\n${passage}`).html;
  const id = idsIn(original)[0];
  assert.match(id, /^p-[0-9a-f]{12}$/);
  assert.ok(modified.includes(`id="${id}"`));
  const blocks = renderMarkdown('- Item\n\n> Quotation\n\n```text\n<unsafe>\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |').html;
  for (const tag of ['li', 'blockquote', 'pre', 'table']) assert.match(blocks, new RegExp(`<${tag} id="${tag}-[0-9a-f]{12}"`));
  assertAnchorsResolve(blocks);
  const unsafe = renderMarkdown('<script>alert(1)</script>\n\n[unsafe](javascript:alert(1))').html;
  assert.ok(!unsafe.includes('<script>'));
  assert.ok(!unsafe.includes('href="javascript:'));
  assert.ok(unsafe.includes('&lt;script&gt;'));
});

test('revised reference captions retain published passage targets in the thesis and EPUB', () => {
  const before = 'A cited work. [Available](https://example.org/old)';
  const after = 'A cited work. [First edition](https://example.org/new)';
  const [published] = idsIn(renderMarkdown(before).html);
  const [current] = idsIn(renderMarkdown(after).html);
  assert.notEqual(current, published);
  const referencePassageIds = { [current]: published };
  for (const xhtmlOut of [false, true]) {
    const { html } = renderMarkdown(after + '\n\n' + after, { referencePassageIds, xhtmlOut });
    assert.deepEqual(idsIn(html), [published, current + '-2']);
    assert.ok(html.includes('href="https://example.org/new">First edition</a>'));
    assertAnchorsResolve(html);
  }
  assert.deepEqual(idsIn(renderMarkdown(after, { documentId: 'outline', referencePassageIds }).html), [current]);
  assert.throws(() => renderMarkdown(before + '\n\n' + after, { referencePassageIds }), /Conflicting published passage ID/);
});

test('unlinked source notes keep their labels, complete text, and source links without inventing references', () => {
  const source = 'A cited passage.[^linked] And again.[^linked]\n\n[^linked]: A referenced note.\n\n[^orphan]: An unlinked [source](https://example.org/work).\n\n    A second paragraph in the source note.\n';
  const result = renderMarkdown(source);
  assert.equal(result.footnoteDefinitions, 2);
  assert.equal(result.referencedNotes, 1);
  assert.deepEqual(result.unlinkedNotes, ['orphan']);
  assert.match(result.html, /Unlinked source notes/);
  assert.match(result.html, /\[\^orphan\]/);
  assert.match(result.html, /A second paragraph in the source note/);
  assert.match(result.html, /href="https:\/\/example.org\/work"/);
  assert.match(result.html, /no passage association has been inferred/);
  assert.equal((result.html.match(/class="footnote-ref"/g) || []).length, 2);
  assert.equal((result.html.match(/class="footnote-backref"/g) || []).length, 2);
  assertAnchorsResolve(result.html + result.toc);
});

test('the Summary retains all question and answer headings with a usable question index', () => {
  const result = renderMarkdown('# Summary\n\n## Question 1\n\nWhy does history matter?\n\n### Answer\n\nFirst answer.\n\n## Question 2\n\nWhat is freedom?\n\n### Answer\n\nSecond answer.', { documentId: 'summary' });
  assert.match(result.html, /id="answer"/);
  assert.match(result.html, /id="answer-2"/);
  assert.match(result.toc, /Supporting questions \(2\)/);
  assert.match(result.toc, /Question 1 — Why does history matter\?/);
  assert.ok(!result.toc.includes('href="#answer'));
  assertAnchorsResolve(result.html + result.toc);
});

test('the real corpus preserves every original text block, all source notes, and resolvable links', async () => {
  for (const doc of DOCUMENTS) {
    const source = await readFile(path.join(root, doc.source), 'utf8');
    const originalBlocks = [];
    const parser = new MarkdownIt({ html: false, linkify: true, typographer: true }).use(footnote);
    // Retain definition tokens while applying typography so the oracle includes notes
    // that the default renderer would discard, without relying on our preservation code.
    parser.core.ruler.disable('footnote_tail');
    for (const token of parser.parse(source, {})) {
      if (token.type !== 'inline') continue;
      const text = (token.children || []).filter((child) => ['text', 'code_inline', 'softbreak', 'hardbreak'].includes(child.type))
        .map((child) => /break$/.test(child.type) ? ' ' : child.content).join('');
      if (text.trim()) originalBlocks.push(normalize(text));
    }
    const result = renderMarkdown(source, { documentId: doc.id });
    const visible = normalize(parser.utils.unescapeAll(result.html
      .replace(/<span class="source-mirror" data-reader-exclude="">[\s\S]*?<\/span>/g, '')
      .replace(/<sup class="footnote-ref">[\s\S]*?<\/sup>/g, '')
      .replace(/<[^>]+>/g, '')));
    for (const block of originalBlocks) assert.ok(visible.includes(block), `${doc.id} lost source text: ${block.slice(0, 120)}`);
    const definitionCount = [...source.matchAll(/^\[\^[^\]]+\]:/gm)].length;
    assert.equal(result.footnoteDefinitions, definitionCount, `${doc.id}: all definitions must be recognized`);
    assert.equal(result.referencedNotes + result.unlinkedNotes.length, definitionCount, `${doc.id}: no source notes may disappear`);
    assertAnchorsResolve(result.html + result.toc);
  }
});

test('generated root and docs editions are current and have only local runtime dependencies', async () => {
  const { outputs } = await buildReaders({ check: true });
  for (const [relative, html] of outputs) {
    if (!relative.endsWith('.html')) continue;
    assert.ok(html.includes('<article id="reader"'));
    assert.ok(!html.includes('Loading thesis'));
    assert.ok(!html.includes('Loading outline'));
    assert.ok(!html.includes('Loading summary'));
    assertAnchorsResolve(html);
    for (const [, dependency] of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/g)) {
      if (/^https?:/.test(dependency)) {
        assert.ok(html.includes(`rel="canonical" href="${dependency}"`), `External runtime dependency: ${dependency}`);
        continue;
      }
      await access(path.resolve(root, path.dirname(relative), dependency));
    }
    const sourceLink = html.match(/<a href="([^"]+)" download>Markdown<\/a>/)?.[1];
    assert.ok(sourceLink, `Missing local Markdown download: ${relative}`);
    const fullSource = path.resolve(root, path.dirname(relative), sourceLink);
    await access(fullSource);
    if (relative.startsWith('docs/')) assert.ok(fullSource.startsWith(path.join(root, 'docs') + path.sep), `Source escapes docs deployment: ${relative}`);
  }
  for (const doc of DOCUMENTS.filter((doc) => !doc.source.startsWith('docs/'))) {
    assert.equal(await readFile(path.join(root, doc.source), 'utf8'), await readFile(path.join(root, 'docs', path.basename(doc.source)), 'utf8'));
  }
});
