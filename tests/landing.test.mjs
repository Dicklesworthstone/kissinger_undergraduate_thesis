import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLanding } from '../scripts/build-landing.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('landing builds reproducibly with local dependencies and both publishing roots retain every resource link', async () => {
  const { outputs, bytes } = await buildLanding({ check: true });
  assert.ok(bytes > 5000 && bytes < 100000, 'Compile only the landing utility classes, not a runtime framework');
  assert.equal(outputs.get('assets/landing.css'), outputs.get('docs/assets/landing.css'));
  assert.equal(await readFile(path.join(root, 'index.html'), 'utf8'), outputs.get('docs/index.html'));
  for (const directory of ['', 'docs']) {
    const html = await readFile(path.join(root, directory, 'index.html'), 'utf8');
    assert.ok(!/cdn\.tailwindcss\.com|fonts\.googleapis\.com|fonts\.gstatic\.com/.test(html));
    assert.ok(!/IntersectionObserver|opacity:\s*0/.test(html), 'Visibility must not wait for JavaScript');
    for (const [, target] of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
      if (/^(?:https?:|#)/.test(target)) continue;
      const [resource, fragment] = target.split('#');
      const resolved = path.resolve(root, directory, resource);
      await access(resolved);
      if (fragment) {
        const page = await readFile(resolved, 'utf8');
        assert.ok(page.includes(`id="${decodeURIComponent(fragment)}"`), `Missing destination: ${target}`);
      }
      if (directory) assert.ok(resolved.startsWith(path.join(root, 'docs') + path.sep), `Asset escapes docs root: ${target}`);
    }
    for (const extension of ['epub', 'azw3', 'mobi', 'html']) {
      assert.ok(html.includes(`href="kissinger_thesis.${extension}"`), `Missing thesis ${extension} route`);
    }
  }
});
