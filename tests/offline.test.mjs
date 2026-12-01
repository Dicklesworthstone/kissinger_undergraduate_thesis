import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { webcrypto, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { buildOffline } from '../scripts/build-offline.mjs';

const root = new URL('../', import.meta.url);

test('offline manifests fingerprint complete local resources in both publishing roots', async () => {
  const { outputs, stats } = await buildOffline({ check: true });
  assert.equal(stats.length, 2);
  for (const directory of ['', 'docs/']) {
    const worker = outputs.get(directory + 'sw.js').toString();
    const edition = JSON.parse(worker.match(/const EDITION = (.+);/)[1]);
    const paths = new Set(edition.files.map(file => file.path));
    for (const required of ['index.html', 'facsimile.html', 'assets/facsimile.js', 'kissinger_thesis.html', 'kissinger_thesis_complete.epub',
      'sources.html', 'sources.json', 'assets/sources.js', 'assets/sources.css',
      'bibliography.html', 'bibliography.json', 'assets/bibliography.js', 'assets/bibliography.css',
      'study-guide.html', 'study-guide.json', 'assets/study-guide.js', 'assets/study-guide.css',
      'assets/reading-route.js', 'assets/reading-route.css',
      'assets/reader.js', 'assets/offline.js', 'content/mindmap.mmd']) assert.ok(paths.has(required));
    assert.equal(edition.files.filter(file => file.path.endsWith('.html')).length, 9);
    for (const file of edition.files) {
      assert.ok(!file.path.startsWith('/') && !file.path.includes('..'), 'All cache resources stay within the publishing scope');
      const bytes = await readFile(new URL(directory + file.path, root));
      assert.equal(file.bytes, bytes.length);
      assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'));
    }
  }
  const manifest = JSON.parse(await readFile(new URL('site.webmanifest', root), 'utf8'));
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
});

async function workerHarness(scope = 'https://edition.example/project/') {
  const listeners = new Map();
  const storage = new Map();
  const blocked = new Set();
  const pausedDownloads = new Map();
  const notifications = [];
  const built = await readFile(new URL('sw.js', root), 'utf8');
  const edition = JSON.parse(built.match(/const EDITION = (.+);/)[1]);
  // Snapshot the test publication so concurrent source edits cannot change a
  // download halfway through the fixture. Manifest generation is tested above.
  const resources = new Map(await Promise.all(edition.files.map(async (file) => {
    const bytes = await readFile(new URL(file.path, root));
    file.bytes = bytes.length;
    file.sha256 = createHash('sha256').update(bytes).digest('hex');
    return [file.path, bytes];
  })));
  let offline = false;
  let stateWriteFails = false;
  const key = value => typeof value === 'string' ? value : value.url;
  const caches = {
    has: async name => storage.has(name),
    keys: async () => [...storage.keys()],
    delete: async name => storage.delete(name),
    async open(name) {
      if (!storage.has(name)) storage.set(name, new Map());
      const entries = storage.get(name);
      return {
        async match(request) { return entries.get(key(request))?.clone(); },
        async delete(request) { return entries.delete(key(request)); },
        async put(request, response) {
          if (stateWriteFails && name.endsWith(':state')) throw new Error('Storage write denied');
          entries.set(key(request), response.clone());
        },
        async keys() { return [...entries.keys()].map(url => new Request(url)); },
      };
    },
  };
  const sandbox = {
    URL, Request, Response, AbortController, Uint8Array, console,
    setTimeout, clearTimeout, crypto: webcrypto, caches,
    self: { registration: { scope }, skipWaiting: async () => {}, clients: {
      claim: async () => {},
      matchAll: async () => [
        { url: scope + 'index.html', postMessage: message => notifications.push({ client: 'home', message }) },
        { url: scope + 'kissinger_thesis.html', postMessage: message => notifications.push({ client: 'reader', message }) },
        { url: new URL('../another-project/', scope).href, postMessage: message => notifications.push({ client: 'unrelated', message }) },
      ],
    },
      addEventListener: (type, handler) => listeners.set(type, handler) },
    async fetch(url) {
      const href = key(url);
      const relative = new URL(href).pathname.slice(new URL(scope).pathname.length);
      const pause = pausedDownloads.get(relative);
      if (pause) { pause.started(); await pause.wait; }
      if (offline) throw new Error('Offline');
      if (blocked.has(relative)) return new Response('unavailable', { status: 503 });
      return new Response(resources.get(relative));
    },
  };
  const template = await readFile(new URL('templates/offline-worker.js', root), 'utf8');
  vm.runInNewContext(template.replace('/* OFFLINE_EDITION */', JSON.stringify(edition)), sandbox);
  return {
    caches, blocked, notifications, setOffline: value => { offline = value; }, failState: value => { stateWriteFails = value; },
    pauseDownload(path) {
      let started;
      let release;
      const requested = new Promise(resolve => { started = resolve; });
      const wait = new Promise(resolve => { release = resolve; });
      pausedDownloads.set(path, { started, wait });
      return { requested, release() { pausedDownloads.delete(path); release(); } };
    },
    async message(type) {
      const messages = [];
      let done;
      listeners.get('message')({ data: { type }, source: { url: scope + 'index.html' },
        ports: [{ postMessage: value => messages.push(value) }], waitUntil: promise => { done = promise; } });
      await done;
      return messages[messages.length - 1];
    },
    async request(path) {
      let response;
      listeners.get('fetch')({ request: new Request(new URL(path, scope)), respondWith: promise => { response = promise; } });
      return response;
    },
  };
}

test('offline saves are atomic, query-independent, scoped, and retain the previous copy on failure', async () => {
  const worker = await workerHarness();
  const unrelated = await worker.caches.open('unrelated-site');
  await unrelated.put('https://edition.example/another/', new Response('untouched'));
  worker.blocked.add('assets/reader.css');
  assert.equal((await worker.message('SAVE')).type, 'error');
  assert.deepEqual(await worker.caches.keys(), ['unrelated-site']);
  worker.blocked.clear();
  const saved = await worker.message('SAVE');
  assert.equal(saved.type, 'result');
  assert.ok(saved.result.saved.cache);
  const originalKeys = await worker.caches.keys();
  worker.blocked.add('assets/reader.css');
  assert.equal((await worker.message('SAVE')).type, 'error');
  assert.deepEqual(await worker.caches.keys(), originalKeys);
  assert.equal((await worker.message('INFO')).result.saved.cache, saved.result.saved.cache);
  worker.blocked.clear();
  worker.failState(true);
  assert.equal((await worker.message('SAVE')).type, 'error');
  assert.equal((await worker.message('INFO')).result.saved.cache, saved.result.saved.cache);
  worker.failState(false);
  worker.setOffline(true);
  const home = await worker.request('./?q=Kant');
  assert.match(await home.text(), /Search the edition/);
  const reader = await worker.request('kissinger_thesis.html?q=freedom');
  assert.ok((await reader.text()).includes('the-sense-of-responsibility'));
  const sources = await worker.request('sources.html?q=Kant&references=linked');
  assert.match(await sources.text(), /Sources and citing passages/);
  const bibliography = await worker.request('bibliography.html?q=Kant');
  assert.match(await bibliography.text(), /Explore the bibliography/);
  const catalog = await worker.request('sources.json');
  assert.equal((await catalog.json()).notes.length, 532);
  const epub = await worker.request('kissinger_thesis_complete.epub');
  assert.equal((await epub.arrayBuffer()).byteLength, saved.result.saved.paths.includes('kissinger_thesis_complete.epub')
    ? (await readFile(new URL('kissinger_thesis_complete.epub', root))).length : 0);
  await assert.rejects(worker.request('missing.html'), /Offline/);
  assert.equal((await worker.message('REMOVE')).result.saved, null);
  assert.deepEqual(await worker.caches.keys(), ['unrelated-site']);
  assert.equal(await (await unrelated.match('https://edition.example/another/')).text(), 'untouched');
});

test('only committed offline mutations notify every page within their publication scope', async () => {
  const worker = await workerHarness();
  worker.blocked.add('assets/reader.css');
  assert.equal((await worker.message('SAVE')).type, 'error');
  assert.equal(worker.notifications.length, 0, 'Failed downloads must not invalidate the current edition');
  worker.blocked.clear();
  const saved = (await worker.message('SAVE')).result;
  assert.equal(saved.change.operation, 'SAVE');
  assert.equal(saved.change.contentKey, `saved:${saved.saved.cache}`);
  assert.deepEqual(worker.notifications.map(({ client }) => client), ['home', 'reader']);
  assert.ok(worker.notifications.every(({ message }) => message.id === saved.change.id &&
    message.scope === 'https://edition.example/project/'));
  assert.equal((await worker.message('INFO')).result.saved.cache, saved.saved.cache);
  worker.failState(true);
  assert.equal((await worker.message('SAVE')).type, 'error');
  assert.equal(worker.notifications.length, 2, 'A failed commit must retain the previous indexes');
  worker.failState(false);
  const removed = (await worker.message('REMOVE')).result;
  assert.equal(removed.saved, null);
  assert.equal(removed.change.operation, 'REMOVE');
  assert.equal(removed.change.contentKey, `network:${removed.version}`);
  assert.notEqual(removed.change.id, saved.change.id);
  assert.deepEqual(worker.notifications.map(({ client }) => client), ['home', 'reader', 'home', 'reader']);
});

test('partial eviction and interrupted staging copies remain removable without affecting other publications', async () => {
  const worker = await workerHarness();
  const otherScope = 'https://edition.example/another-project/';
  const otherName = `kissinger-offline:${encodeURIComponent(otherScope)}:edition:existing`;
  const other = await worker.caches.open(otherName);
  await other.put(otherScope + 'index.html', new Response('another saved publication'));

  const saved = (await worker.message('SAVE')).result.saved;
  const edition = await worker.caches.open(saved.cache);
  assert.equal(await edition.delete('https://edition.example/project/assets/reader.css'), true);
  const incomplete = (await worker.message('INFO')).result;
  assert.equal(incomplete.saved, null, 'Missing a required resource must invalidate offline availability');
  assert.equal(incomplete.removable, true, 'The reader must still offer cleanup for the incomplete files');
  const removed = (await worker.message('REMOVE')).result;
  assert.equal(removed.saved, null);
  assert.equal(removed.removable, false);
  assert.deepEqual(await worker.caches.keys(), [otherName]);

  // A worker/browser interruption can leave staging resources without a state
  // pointer. They consume storage even though no complete edition was published.
  const staging = await worker.caches.open(saved.cache + ':interrupted');
  await staging.put('https://edition.example/project/index.html', new Response('partial download'));
  const interrupted = (await worker.message('INFO')).result;
  assert.equal(interrupted.saved, null);
  assert.equal(interrupted.removable, true);
  assert.equal((await worker.message('REMOVE')).result.removable, false);
  assert.deepEqual(await worker.caches.keys(), [otherName]);
  assert.equal(await (await other.match(otherScope + 'index.html')).text(), 'another saved publication');
});


test('concurrent saves and removals fail immediately without queuing delayed mutations', async () => {
  const worker = await workerHarness();
  const original = (await worker.message('SAVE')).result.saved;
  const notificationsBefore = worker.notifications.length;
  const pause = worker.pauseDownload('index.html');
  const saving = worker.message('SAVE');
  await pause.requested;
  let secondSaveResult;
  let removeResult;
  const secondSave = worker.message('SAVE').then(result => { secondSaveResult = result; });
  const removing = worker.message('REMOVE').then(result => { removeResult = result; });
  try {
    // INFO stays available during a held download and also lets the immediately
    // rejected mutation promises settle, without using a timing-based sleep.
    const during = (await worker.message('INFO')).result;
    assert.equal(during.saved.cache, original.cache);
    assert.equal(secondSaveResult?.type, 'error', 'A competing SAVE must not wait in a queue');
    assert.equal(removeResult?.type, 'error', 'A competing REMOVE must not wait in a queue');
    for (const result of [secondSaveResult, removeResult]) {
      assert.match(result.message, /Another offline operation.*try again/);
    }
    assert.equal(worker.notifications.length, notificationsBefore, 'Rejected mutations must not publish a change');
    const cached = await worker.request('./');
    assert.match(await cached.text(), /Search the edition/, 'The previous edition remains readable during a download');
  } finally {
    pause.release();
    await Promise.allSettled([saving, secondSave, removing]);
  }

  const finished = await saving;
  assert.equal(finished.type, 'result');
  assert.notEqual(finished.result.saved.cache, original.cache);
  assert.equal((await worker.message('INFO')).result.saved.cache, finished.result.saved.cache,
    'The rejected REMOVE must not run later and erase the completed save');
  assert.equal(worker.notifications.length, notificationsBefore + 2, 'Only the completed SAVE notifies the two reader tabs');
  assert.equal((await worker.message('REMOVE')).result.saved, null, 'The reader can explicitly retry removal once the save completes');
});

test('a failed held save releases the mutation guard and keeps the previous edition', async () => {
  const worker = await workerHarness();
  const original = (await worker.message('SAVE')).result.saved;
  const pause = worker.pauseDownload('index.html');
  const saving = worker.message('SAVE');
  await pause.requested;
  worker.blocked.add('index.html');
  pause.release();
  const failed = await saving;
  assert.equal(failed.type, 'error');
  assert.equal((await worker.message('INFO')).result.saved.cache, original.cache);
  worker.blocked.clear();
  const retried = await worker.message('SAVE');
  assert.equal(retried.type, 'result', 'Failure must release the guard so a later retry can succeed');
  assert.notEqual(retried.result.saved.cache, original.cache);
  assert.equal((await worker.message('REMOVE')).result.saved, null);
});
