import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';
import { basename, parseMindmap } from '../scripts/outline-map.mjs';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('every matching idea has reciprocal static links to its existing reader and diagram anchors', async () => {
  const mapTree = parseMindmap(await read('content/mindmap.mmd')).root;
  const outline = await read(basename + '_outline.md');
  const { outlineTargets } = renderMarkdown(outline, { documentId: 'outline', mapTree });
  assert.equal(outlineTargets.size, 125);
  for (const directory of ['', 'docs/']) {
    const mapHtml = await read(directory + basename + '.html');
    const outlineHtml = await read(directory + basename + '_outline.html');
    for (const [nodeId, outlineId] of outlineTargets) {
      const start = mapHtml.indexOf(`id="${nodeId}"`);
      assert.notEqual(start, -1);
      assert.ok(mapHtml.slice(start, mapHtml.indexOf('</article>', start)).includes(`href="${basename}_outline.html#${outlineId}"`));
      assert.ok(outlineHtml.includes(`id="${outlineId}"`));
      assert.ok(outlineHtml.includes(`href="${basename}.html#${nodeId}" aria-describedby="${outlineId}"`));
    }
  }
});

test('matching respects the branch, and omits ambiguous or edited material', () => {
  const { nodes, root: mapTree } = parseMindmap('mindmap\n    ((Map))\n        (One)\n            (Theme)\n                [Same]\n                [Changed]\n                [Twin]\n                [Twin]\n        (Two)\n            (Theme)\n                [Same]');
  const outline = '# Two\n\n## Theme\n\nSame\n\n# One\n\n## Theme\n\nSame\n\nUpdated\n\nTwin';
  const { outlineTargets } = renderMarkdown(outline, { documentId: 'outline', mapTree });
  assert.equal(outlineTargets.size, 6);
  assert.ok(!outlineTargets.has(nodes[4].id));
  assert.ok(!outlineTargets.has(nodes[5].id));
  assert.ok(!outlineTargets.has(nodes[6].id));
  const same = nodes.filter((node) => node.label === 'Same');
  assert.equal(outlineTargets.get(same[0].id), outlineTargets.get(same[1].id) + '-2');
});
