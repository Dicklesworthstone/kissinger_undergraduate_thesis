import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCUMENTS } from './build-readers.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Run last: the manifest describes the exact, already-built publication, including
// binary downloads. Each publishing root has its own source paths and digests.
export async function buildOffline({ root = ROOT, check = false } = {}) {
  const outputs = new Map();
  for (const name of ['offline.js', 'offline.css']) {
    outputs.set(`docs/assets/${name}`, await readFile(path.join(root, 'assets', name)));
  }
  outputs.set('docs/site.webmanifest', await readFile(path.join(root, 'site.webmanifest')));
  const template = await readFile(path.join(root, 'templates/offline-worker.js'), 'utf8');
  const assets = (await readdir(path.join(root, 'assets'), { withFileTypes: true }))
    .filter((entry) => entry.isFile()).map((entry) => `assets/${entry.name}`).sort();
  const stats = [];
  for (const directory of ['', 'docs/']) {
    const names = [
      'index.html', 'facsimile.html', 'sources.html', 'sources.json', 'bibliography.html', 'bibliography.json',
      'study-guide.html', 'study-guide.json', ...DOCUMENTS.map((doc) => doc.output),
      DOCUMENTS[1].output.replace('_outline.html', '.html'),
      ...DOCUMENTS.map((doc) => directory ? path.basename(doc.source) : doc.source),
      'content/mindmap.mmd', 'favicon.svg', 'safari-pinned-tab.svg', 'site.webmanifest',
      'kissinger_thesis_complete.epub', 'kissinger_thesis.epub',
      'kissinger_thesis.azw3', 'kissinger_thesis.mobi', ...assets,
    ];
    const files = [];
    for (const name of [...new Set(names)].sort()) {
      const relative = directory + name;
      const bytes = outputs.get(relative) || await readFile(path.join(root, relative));
      files.push({ path: name, sha256: hash(bytes), bytes: bytes.length });
    }
    const edition = { version: hash(JSON.stringify(files)).slice(0, 24), files };
    outputs.set(`${directory}sw.js`, Buffer.from(template.replace('/* OFFLINE_EDITION */', JSON.stringify(edition))));
    stats.push({ root: directory || './', files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0) });
  }
  const stale = [];
  for (const [relative, bytes] of outputs) {
    let previous;
    try { previous = await readFile(path.join(root, relative)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (previous?.equals(bytes)) continue;
    if (check) stale.push(relative);
    else await writeFile(path.join(root, relative), bytes);
  }
  if (stale.length) throw new Error(`Offline edition is stale. Run npm run build:\n${stale.join('\n')}`);
  return { outputs, stats };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { stats } = await buildOffline({ check: process.argv.includes('--check') });
  for (const stat of stats) console.log(`Offline ${stat.root}: ${stat.files} verified resources, ${stat.bytes.toLocaleString('en-US')} bytes`);
}
