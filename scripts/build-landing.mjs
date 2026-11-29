import { execFile } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const run = promisify(execFile);

export async function buildLanding({ root = ROOT, check = false, compiler } = {}) {
  const { stdout: css } = await run(process.execPath, [
    compiler || require.resolve('tailwindcss/lib/cli.js'),
    '--config', path.join(root, 'styles/landing.config.cjs'),
    '--input', path.join(root, 'styles/landing.css'),
    '--minify',
  ], { cwd: root, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
  if (!css.trim()) throw new Error('The landing stylesheet compiler produced no CSS.');
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const outputs = new Map([
    ['assets/landing.css', css],
    ['docs/assets/landing.css', css],
    ['docs/index.html', html],
    ['docs/assets/search-core.js', await readFile(path.join(root, 'assets/search-core.js'), 'utf8')],
    ['docs/assets/edition-search.js', await readFile(path.join(root, 'assets/edition-search.js'), 'utf8')],
    ['docs/assets/edition-search.css', await readFile(path.join(root, 'assets/edition-search.css'), 'utf8')],
  ]);
  const stale = [];
  for (const [relative, contents] of outputs) {
    const target = path.join(root, relative);
    let previous;
    try { previous = await readFile(target, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (previous === contents) continue;
    if (check) stale.push(relative);
    else {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, contents, 'utf8');
    }
  }
  if (stale.length) throw new Error(`Landing output is stale. Run npm run build:landing:\n${stale.join('\n')}`);
  return { bytes: Buffer.byteLength(css), outputs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { bytes } = await buildLanding({ check: process.argv.includes('--check') });
  console.log(`Landing page: ${bytes} bytes of local CSS; root and docs editions synchronized`);
}
