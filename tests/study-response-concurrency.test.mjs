import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { module: { exports: {} }, TextEncoder };
vm.runInNewContext(readFileSync(new URL('../assets/study-responses.js', import.meta.url), 'utf8'), context);
const api = context.module.exports;
const questions = [1, 2].map(number => ({ questionId: 'question-' + number, answerId: 'answer-' + number,
  title: 'Question ' + number, prompt: 'Consider freedom in question ' + number + '.' }));
const prefix = 'kissinger:study-responses:v1:/study-guide.html:';
const key = question => prefix + api.identity(question);
const record = (question, response, updatedAt) => ({ version: 1, ...api.details(question), response, updatedAt });
const backup = records => JSON.stringify({ format: api.FORMAT, version: api.VERSION, records });

function memory() {
  const values = new Map();
  return {
    values, writeBlocked: false, beforeWrite: null,
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    getItem(name) { return values.get(name) ?? null; },
    setItem(name, value) {
      if (this.writeBlocked) throw new Error('Quota');
      const hook = this.beforeWrite;
      this.beforeWrite = null;
      hook?.();
      values.set(name, String(value));
    },
  };
}

function queuedLocks({ paused = false } = {}) {
  let release;
  const gate = paused ? new Promise(resolve => { release = resolve; }) : Promise.resolve();
  const tails = new Map(), requests = [];
  return {
    requests,
    request(name, options, callback) {
      if (typeof options === 'function') callback = options;
      requests.push(name);
      const result = (tails.get(name) || gate).then(() => callback({ name, mode: 'exclusive' }));
      tails.set(name, result.catch(() => {}));
      return result;
    },
    release() { release?.(); },
    async drain() {
      let count;
      do {
        count = requests.length;
        await Promise.all([...tails.values()]);
        await new Promise(resolve => setImmediate(resolve));
      } while (requests.length !== count);
    },
  };
}

function controller(storage, locks) {
  const nodes = new Map(), windowListeners = new Map(), timers = new Map();
  let document, timerId = 0;
  class Element {
    constructor(id = '') {
      this.id = id; this.value = ''; this.hidden = false; this.textContent = '';
      this.listeners = new Map(); this.children = [];
      if (id) nodes.set(id, this);
    }
    set innerHTML(html) { for (const match of html.matchAll(/id="([^"]+)"/gu)) new Element(match[1]); }
    setAttribute() {}
    querySelector(selector) { return nodes.get(selector.slice(1)); }
    before() {}
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    focus() { document.activeElement = this; }
    fire(type) { return this.listeners.get(type)?.({}); }
    click() { return this.fire('click'); }
    remove() {}
  }
  const window = {
    location: { pathname: '/study-guide.html' }, localStorage: storage, navigator: locks ? { locks } : {},
    clearTimeout(id) { timers.delete(id); },
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    addEventListener(type, listener) { windowListeners.set(type, listener); },
    URL: { createObjectURL() { return 'blob:test'; }, revokeObjectURL() {} }, Blob,
  };
  document = { defaultView: window, createElement: () => new Element(),
    getElementById: id => nodes.get(id), body: new Element(), activeElement: null };
  for (const id of ['study-practice-reveal', 'study-responses-count', 'study-responses-message',
    'study-responses-retry', 'study-responses-file', 'study-responses-list',
    'study-responses-export-json', 'study-responses-export-markdown', 'study-responses-import']) new Element(id);
  const ui = api.initialize({ document, questions, practice: new Element(), panel: new Element(), openQuestion() {} });
  return {
    ui, nodes, document,
    type(text) {
      const input = nodes.get('study-response-text');
      input.focus(); input.value = text; input.fire('input');
    },
    async importRecords(records) {
      const text = backup(records), file = nodes.get('study-responses-file');
      file.files = [{ size: new TextEncoder().encode(text).length, text: async () => text }];
      await file.fire('change');
    },
    storageEvent(question = questions[0]) { windowListeners.get('storage')?.({ key: key(question) }); },
  };
}

test('an interleaved save retains the overwritten local revision after leaving its question', () => {
  const storage = memory();
  const create = () => api.createStore({ prefix, storage: () => storage, questions, now: () => 1000 });
  const left = create(), right = create();
  left.edit(questions[0], 'First tab draft.', null);
  right.edit(questions[0], 'Second tab draft.', null);
  // Both reads see the same baseline. The second writer finishes while the
  // first writer is between its check and its final localStorage write.
  storage.beforeWrite = () => right.save(questions[0]);
  left.save(questions[0]);
  right.edit(questions[1], 'Writing on the next question.', null);
  right.save(questions[1]);
  right.refresh();
  const recovered = right.view(questions[0]);
  assert.equal(recovered.response, 'Second tab draft.');
  assert.equal(recovered.saved.response, 'First tab draft.');
  assert.equal(recovered.pending, true);
  assert.equal(recovered.conflict, true);
  assert.equal(right.view(questions[1]).response, 'Writing on the next question.');
  assert.match(right.exportMarkdown(), /Second tab draft\./u);
  right.useSaved(questions[0]);
  right.refresh();
  assert.equal(right.view(questions[0]).response, 'First tab draft.');
  assert.equal(right.view(questions[0]).pending, false, 'An explicit choice must not resurrect the discarded local version');
});

test('queued cross-tab saves preserve drafts when practice changes or closes before the lock is granted', async () => {
  const storage = memory(), locks = queuedLocks({ paused: true });
  const left = controller(storage, locks), right = controller(storage, locks);
  left.ui.open(questions[0]); right.ui.open(questions[0]);
  left.type('First tab draft.'); right.type('Second tab draft.');
  left.ui.open(questions[1]); right.ui.close();
  assert.equal(storage.length, 0, 'Navigation and close must queue their writes behind the shared lock');
  locks.release(); await locks.drain();
  assert.ok(locks.requests.length >= 2);
  assert.equal(new Set(locks.requests).size, 1, 'Tabs saving the same guide must share a lock');
  assert.equal(JSON.parse(storage.getItem(key(questions[0]))).response, 'First tab draft.');
  right.ui.open(questions[0]);
  assert.equal(right.nodes.get('study-response-text').value, 'Second tab draft.');
  assert.equal(right.nodes.get('study-response-conflict').hidden, false);
  assert.equal(right.nodes.get('study-response-saved-text').textContent, 'First tab draft.');
  await locks.drain();
});

test('import and retry wait for the same storage lock used by saves', async () => {
  const storage = memory(), locks = queuedLocks({ paused: true });
  const screen = controller(storage, locks);
  screen.ui.open(questions[0]);
  screen.type('My protected draft.');
  screen.ui.close();
  const importing = screen.importRecords([
    record(questions[0], 'A future import must not replace the draft waiting for its save lock.', Date.now() + 60_000),
    record(questions[1], 'Imported writing.', 2000),
  ]);
  // Let the file read finish while the lock is still held by another context.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(storage.length, 0, 'Import must not bypass an already queued save');
  assert.ok(locks.requests.length >= 2, 'Import must request the same serialization boundary');
  locks.release(); await importing; await locks.drain();
  assert.equal(JSON.parse(storage.getItem(key(questions[0]))).response, 'My protected draft.');
  assert.equal(JSON.parse(storage.getItem(key(questions[1]))).response, 'Imported writing.');
  const beforeRetry = locks.requests.length;
  await screen.nodes.get('study-responses-retry').click();
  await locks.drain();
  assert.ok(locks.requests.length > beforeRetry, 'Retry must also serialize its writes');
  assert.equal(new Set(locks.requests).size, 1);
});

test('a clean editor shows an imported response even while its storage write is pending', async () => {
  const storage = memory(), locks = queuedLocks();
  storage.setItem(key(questions[0]), JSON.stringify(record(questions[0], 'Previously saved response.', 100)));
  const screen = controller(storage, locks);
  screen.ui.open(questions[0]);
  storage.writeBlocked = true;
  await screen.importRecords([record(questions[0], 'Imported newer response.', 200)]);
  await locks.drain();
  assert.equal(screen.nodes.get('study-response-text').value, 'Imported newer response.');
  assert.match(screen.nodes.get('study-responses-count').textContent, /1 awaiting save/u);
  storage.writeBlocked = false;
  await screen.nodes.get('study-responses-retry').click(); await locks.drain();
  assert.equal(JSON.parse(storage.getItem(key(questions[0]))).response, 'Imported newer response.');
  assert.equal(screen.nodes.get('study-response-text').value, 'Imported newer response.');
  assert.match(screen.nodes.get('study-response-status').textContent, /saved on this device/u);
});

test('retry reconciles an untouched imported editor with a newer external version without replacing typed writing', async () => {
  const storage = memory(), locks = queuedLocks();
  storage.setItem(key(questions[0]), JSON.stringify(record(questions[0], 'Original writing.', 100)));
  const screen = controller(storage, locks);
  screen.ui.open(questions[0]);
  storage.writeBlocked = true;
  await screen.importRecords([record(questions[0], 'Imported writing.', 200)]); await locks.drain();
  storage.writeBlocked = false;
  storage.setItem(key(questions[0]), JSON.stringify(record(questions[0], 'Newer external writing.', 300)));
  await screen.nodes.get('study-responses-retry').click(); await locks.drain();
  assert.equal(screen.nodes.get('study-response-text').value, 'Newer external writing.');
  assert.equal(screen.nodes.get('study-response-conflict').hidden, true);

  storage.writeBlocked = true;
  await screen.importRecords([record(questions[0], 'Second imported response.', 400)]); await locks.drain();
  screen.type('My edits to the imported response.');
  storage.writeBlocked = false;
  storage.setItem(key(questions[0]), JSON.stringify(record(questions[0], 'Another external response.', 500)));
  await screen.nodes.get('study-responses-retry').click(); await locks.drain();
  assert.equal(screen.nodes.get('study-response-text').value, 'My edits to the imported response.');
  assert.equal(screen.nodes.get('study-response-conflict').hidden, false);
  assert.equal(JSON.parse(storage.getItem(key(questions[0]))).response, 'Another external response.');
});

test('a queued revert cannot discard newer typing made while waiting for its lock', async () => {
  const storage = memory(), locks = queuedLocks({ paused: true });
  storage.setItem(key(questions[0]), JSON.stringify(record(questions[0], 'Original saved response.', 100)));
  const screen = controller(storage, locks);
  screen.ui.open(questions[0]);
  screen.type('The draft I initially chose to revert.');
  screen.nodes.get('study-response-revert').click();
  screen.type('New writing after Revert was queued.');
  locks.release(); await locks.drain();
  assert.equal(screen.nodes.get('study-response-text').value, 'New writing after Revert was queued.');
  screen.ui.close(); await locks.drain();
  assert.equal(JSON.parse(storage.getItem(key(questions[0]))).response, 'New writing after Revert was queued.');
});
