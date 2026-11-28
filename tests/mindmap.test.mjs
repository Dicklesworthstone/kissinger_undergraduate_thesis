import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseMindmap, renderMindmap, buildMindmap } from '../scripts/build-mindmap.mjs';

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
