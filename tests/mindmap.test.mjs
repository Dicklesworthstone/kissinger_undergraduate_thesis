import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseMindmap, renderMindmap, buildMindmap, relatedThesisChapters, RELATED_THESIS_TOPICS } from '../scripts/build-mindmap.mjs';

const source = await readFile(new URL('../content/mindmap.mmd', import.meta.url), 'utf8');

test('preserves every source label and the complete five-theme hierarchy', () => {
  const { root, nodes } = parseMindmap(source);
  const sourceLabels = source.trim().split('\n').slice(1).map((line) => {
    const text = line.trim();
    return text.startsWith('((') ? text.slice(2, -2) : text.slice(1, -1);
  });
  assert.deepEqual(nodes.map((node) => node.label), sourceLabels);
  assert.equal(nodes.length, 126);
  assert.equal(root.children.length, 5);
  assert.equal(nodes.filter((node) => node.depth === 2).length, 20);
  assert.equal(nodes.filter((node) => node.depth === 3).length, 100);
  assert.equal(new Set(nodes.map((node) => node.id)).size, nodes.length);
  for (const node of nodes) for (const child of node.children) {
    assert.equal(child.parent, node.id);
    assert.equal(child.depth, node.depth + 1);
  }
});

test('static map includes all content with local dependencies and source links', () => {
  const html = renderMindmap(source);
  assert.equal((html.match(/class="node-label"/g) || []).length, 126);
  assert.match(html, /name="viewport"/);
  assert.match(html, /<noscript>/);
  assert.match(html, /href="content\/mindmap\.mmd"/);
  assert.doesNotMatch(html, /(?:src|href)="https?:\/\//);
  assert.equal((html.match(/class="branch-toggle"/g) || []).length, 26);
});

test('related chapters cover the five themes without implying support for individual notes', () => {
  const { nodes } = parseMindmap(source);
  for (const theme of nodes.filter((node) => node.depth === 1)) {
    const chapters = relatedThesisChapters(theme.label);
    assert.ok(chapters.length >= 1 && chapters.length <= 3, theme.label);
  }
  for (const note of nodes.filter((node) => node.depth === 3)) {
    assert.deepEqual(relatedThesisChapters(note.label), [], 'Generated note claims have no inferred citations');
  }
  for (const topic of RELATED_THESIS_TOPICS) {
    assert.ok(nodes.some((node) => node.label === topic.label && node.depth <= 2), `Stale topic mapping: ${topic.label}`);
  }
  assert.deepEqual(relatedThesisChapters('A new claim about Spengler'), [], 'Keyword overlap must not imply source support');
  assert.deepEqual(
    relatedThesisChapters("🔄 Spengler’s Philosophy History as Intuition and Cultural Cycles"),
    relatedThesisChapters("🔄 Spengler's Philosophy History as Intuition and Cultural Cycles"),
    'Typographic apostrophes in the outline still identify the same exact topic',
  );
  const html = renderMindmap(source);
  assert.equal((html.match(/class="related-chapters"/g) || []).length, 12);
  assert.equal((html.match(/class="related-chapter"/g) || []).length, 17);
  assert.match(html, /id="chapter-link-explanation"/);
  assert.match(html, /They are not citations or evidence for individual generated notes/);
});

test('every related chapter link reaches an actual chapter in both publishing layouts', async () => {
  const html = renderMindmap(source);
  const chapters = [...html.matchAll(/class="related-chapter" href="kissinger_thesis\.html#([^"]+)"/g)].map((match) => match[1]);
  assert.equal(chapters.length, 17);
  for (const directory of ['', 'docs/']) {
    const thesis = await readFile(new URL(`../${directory}kissinger_thesis.html`, import.meta.url), 'utf8');
    const headingIDs = new Set([...thesis.matchAll(/<h2 id="([^"]+)"/g)].map((match) => match[1]));
    for (const id of chapters) assert.ok(headingIDs.has(id), `${directory || 'root/'} missing chapter ${id}`);
  }
});

test('labels are escaped and duplicate labels keep distinct stable targets', () => {
  const fixture = 'mindmap\n    ((Root))\n        [<img src=x onerror=alert(1)>]\n        [Same]\n        [Same]\n';
  const { nodes } = parseMindmap(fixture);
  assert.equal(nodes[3].id, nodes[2].id + '-2');
  const html = renderMindmap(fixture);
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  const changed = parseMindmap('mindmap\n    ((Root))\n        [New]\n        [Same]\n');
  assert.equal(changed.nodes[2].id, nodes[2].id);
});

test('refuses malformed sources instead of silently losing content', () => {
  for (const fixture of ['graph LR\n    ((Root))', 'mindmap', 'mindmap\n        ((Root))', 'mindmap\n    ((Root))\n            [Skipped]', 'mindmap\n    ((Root))\n    ((Second))', 'mindmap\n    Root', 'mindmap\n\t((Root))']) {
    assert.throws(() => parseMindmap(fixture));
  }
});

test('both publishing layouts match their source and assets', async () => {
  assert.deepEqual(await buildMindmap({ check: true }), { files: 5, nodes: 126 });
});
