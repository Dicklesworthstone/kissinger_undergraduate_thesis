import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import MarkdownIt from 'markdown-it';

const commonJS = { exports: {} };
const context = { module: commonJS };
vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
const readerSource = readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8');
vm.runInNewContext(readerSource, context);
const { createStorage, notebookFormat, notebookMaxBytes, utf8ByteLength, serializeNotebook, readBookmark, writeBookmark, collectBookmarks,
  nextBookmarkTimestamp, sameBookmarkVersion, saveBookmark, removeBookmark, withNotebookLock,
  parseNotebook, mergeNotebook, notebookMarkdown } = commonJS.exports;

function memoryStorage() {
  return createStorage(() => { throw new Error('Browser storage denied'); });
}
function record(overrides = {}) {
  return { documentId: 'thesis', anchor: 'the-argument', name: 'Freedom', note: 'A question\nfor later.',
    section: 'Introduction', excerpt: 'Necessity and freedom', updatedAt: 100, ...overrides };
}
function backup(bookmarks, overrides = {}) {
  return JSON.stringify({ format: notebookFormat, version: 1, exportedAt: 123, bookmarks, ...overrides });
}

test('legacy plain-name bookmarks survive migration, including unnamed and JSON-looking names', () => {
  for (const name of ['', 'On freedom', '{"a":"bookmark name"}']) {
    const legacy = readBookmark(name, 'thesis', 'the-argument');
    assert.equal(legacy.name, name);
    assert.equal(legacy.note, '');
    assert.equal(legacy.updatedAt, 0);
    const storage = memoryStorage();
    writeBookmark(storage, { ...legacy, note: 'My new note', updatedAt: 1 });
    const saved = collectBookmarks(storage)[0];
    assert.equal(saved.name, name);
    assert.equal(saved.note, 'My new note');
    assert.equal(saved.anchor, 'the-argument');
  }
  assert.equal(readBookmark(null, 'thesis', 'the-argument'), null);
});

test('backup round trips all documents and retains notes when browser storage is unavailable', () => {
  const source = memoryStorage();
  for (const documentId of ['thesis', 'outline', 'summary']) writeBookmark(source, record({ documentId }));
  source.set('reader:font', '1.2');
  const exported = collectBookmarks(source);
  assert.equal(exported.length, 3);
  const target = memoryStorage();
  const result = mergeNotebook(target, parseNotebook(backup(exported)));
  assert.equal(result.imported, 3);
  assert.equal(result.persistent, false);
  assert.equal(JSON.stringify(collectBookmarks(target)), JSON.stringify(exported));
});

test('import keeps newer and equal local notes, updates older notes, and is idempotent', () => {
  const storage = memoryStorage();
  writeBookmark(storage, record({ note: 'Newest local note', updatedAt: 300 }));
  writeBookmark(storage, record({ anchor: 'kant', note: 'Local tie', updatedAt: 200 }));
  writeBookmark(storage, record({ anchor: 'spengler', note: 'Old local note', updatedAt: 10 }));
  const incoming = parseNotebook(backup([
    record({ note: 'Old imported note', updatedAt: 200 }),
    record({ anchor: 'kant', note: 'Conflicting tie', updatedAt: 200 }),
    record({ anchor: 'spengler', note: 'New imported note', updatedAt: 100 }),
    record({ anchor: 'missing-passage', note: 'Preserve this even if its passage changed' })
  ]));
  const merged = mergeNotebook(storage, incoming);
  assert.equal(merged.imported, 2);
  assert.equal(merged.kept, 2);
  const saved = new Map(collectBookmarks(storage).map(item => [item.anchor, item]));
  assert.equal(saved.get('the-argument').note, 'Newest local note');
  assert.equal(saved.get('kant').note, 'Local tie');
  assert.equal(saved.get('spengler').note, 'New imported note');
  assert.equal(saved.get('missing-passage').note, 'Preserve this even if its passage changed');
  assert.equal(mergeNotebook(storage, incoming).imported, 0);
});

test('invalid imports reject the entire file before any merge can take place', () => {
  const invalid = [
    '{not json', backup([], { format: 'unrelated' }), backup([], { version: 2 }),
    backup([record(), record({ documentId: '__proto__' })]),
    backup([record({ anchor: '' })]), backup([record({ anchor: 'space in id' })]),
    backup([record({ note: { malicious: true } })]), backup([record({ note: 'x'.repeat(10001) })]),
    backup([record({ updatedAt: -1 })]), backup([record({ updatedAt: 1.5 })]),
    backup([record(), record({ note: 'Conflicting duplicate' })]),
    ' '.repeat(5 * 1024 * 1024 + 1)
  ];
  const storage = memoryStorage();
  writeBookmark(storage, record({ note: 'Untouched' }));
  for (const text of invalid) {
    assert.throws(() => mergeNotebook(storage, parseNotebook(text)));
    assert.equal(collectBookmarks(storage).length, 1);
    assert.equal(collectBookmarks(storage)[0].note, 'Untouched');
  }
});

test('import deduplicates identical entries and only retains supported fields', () => {
  const one = record({ html: '<script>bad()</script>', url: 'javascript:bad()', key: 'theme' });
  const parsed = parseNotebook(backup([one, one]));
  assert.equal(parsed.length, 1);
  assert.equal(Object.hasOwn(parsed[0], 'html'), false);
  assert.equal(Object.hasOwn(parsed[0], 'url'), false);
  assert.equal(Object.hasOwn(parsed[0], 'key'), false);
});

test('Markdown export preserves readable notes with canonical passage links and inert imported text', () => {
  const markdown = notebookMarkdown([record({
    name: '<img src=x> [title]', note: '# Heading\n<script>bad()</script>\n**personal note**', anchor: 'fnref1:2'
  }), record({ documentId: 'summary', name: 'Study aid' })]);
  assert.match(markdown, /## The thesis/);
  assert.match(markdown, /## Summary & questions/);
  assert.match(markdown, /kissinger_thesis\.html#fnref1%3A2/);
  assert.match(markdown, /\\<script\\>bad\(\)\\<\/script\\>/);
  assert.match(markdown, /\\# Heading/);
  assert.match(markdown, /\*\*My notes\*\*/);
});

test('Markdown passage links remain intact for imported anchors containing parentheses', () => {
  const markdown = notebookMarkdown([record({ anchor: "passage)with(*'punctuation!" })]);
  const expected = 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/' +
    'kissinger_thesis.html#passage%29with%28%2A%27punctuation%21';
  const html = new MarkdownIt().render(markdown);
  assert.ok(html.includes(`<a href="${expected}">Open passage</a>`));
});

test('near-limit JSON backups re-export without metadata growth and remain importable', () => {
  const example = record({ anchor: 'a0000', note: 'x'.repeat(10000) });
  const emptySize = serializeNotebook([]).length;
  const entrySize = JSON.stringify(example).length + 1;
  const count = Math.floor((notebookMaxBytes - emptySize + 1) / entrySize);
  const records = Array.from({ length: count }, (_, index) => ({ ...example, anchor: 'a' + String(index).padStart(4, '0') }));
  const original = serializeNotebook(records);
  assert.ok(utf8ByteLength(original) > notebookMaxBytes - 12000);
  assert.equal(serializeNotebook(parseNotebook(original)), original);
});

test('import and export limits count UTF-8 bytes, including multibyte notes', () => {
  assert.equal(utf8ByteLength('Aé雪😀\ud800'), Buffer.byteLength('Aé雪😀\ud800'));
  const records = Array.from({ length: 265 }, (_, index) => record({ anchor: 'p' + index, note: 'é'.repeat(10000) }));
  const text = backup(records);
  assert.ok(text.length < notebookMaxBytes);
  assert.ok(Buffer.byteLength(text) > notebookMaxBytes);
  assert.throws(() => parseNotebook(text), /5 MB/);
  assert.throws(() => serializeNotebook(records), /Export Markdown/);
});

test('editing a future-dated v1 bookmark advances time and restores over its older backup', () => {
  const source = memoryStorage(), target = memoryStorage();
  const original = record({ note: 'Original future-dated note', updatedAt: 8000 });
  writeBookmark(source, original);
  writeBookmark(target, original);
  const draft = { ...original, note: 'Edited after the device clock moved backwards', updatedAt: 1000 };
  saveBookmark(source, draft);
  const saved = collectBookmarks(source)[0];
  assert.equal(saved.updatedAt, 8001);
  assert.equal(draft.updatedAt, 1000, 'Saving does not mutate the draft object');
  const exported = serializeNotebook(collectBookmarks(source));
  assert.equal(JSON.parse(exported).version, 1, 'Existing backup format is unchanged');
  const result = mergeNotebook(target, parseNotebook(exported));
  assert.equal(result.imported, 1);
  assert.equal(collectBookmarks(target)[0].note, draft.note);
  assert.equal(mergeNotebook(target, parseNotebook(exported)).kept, 1);
  saveBookmark(source, { ...saved, note: 'Another edit during the same clock millisecond', updatedAt: 1000 });
  assert.equal(collectBookmarks(source)[0].updatedAt, 8002);
});

test('timestamp boundaries reject unsafe saves without changing the stored bookmark or draft', () => {
  const storage = memoryStorage();
  const maximum = Number.MAX_SAFE_INTEGER;
  const original = record({ updatedAt: maximum, note: 'Last safely representable version' });
  writeBookmark(storage, original);
  const before = serializeNotebook(collectBookmarks(storage));
  const draft = { ...original, note: 'My unsaved draft', updatedAt: 1000 };
  assert.throws(() => saveBookmark(storage, draft), /edit time cannot advance/);
  assert.equal(serializeNotebook(collectBookmarks(storage)), before);
  assert.equal(draft.note, 'My unsaved draft');
  assert.equal(draft.updatedAt, 1000);
  assert.equal(nextBookmarkTimestamp(record({ updatedAt: maximum - 1 }), 1000), maximum);
  assert.equal(nextBookmarkTimestamp(null, 0), 0);
  for (const clock of [-1, Infinity, NaN, maximum + 1]) assert.throws(() => nextBookmarkTimestamp(null, clock), /invalid/);
});

function saveEditor(storage, original, draft, mutate = action => Promise.resolve().then(action)) {
  const key = 'reader:bookmark:' + draft.documentId + ':' + draft.anchor;
  const state = {
    storage, saveBookmark, readBookmark,
    bookmarkBase: original, bookmarkDrafts: new Map(), pendingBookmarks: new Set(),
    bookmarkName: { value: draft.name, focus() {} },
    bookmarkNote: { value: draft.note, focus() { state.noteFocused = true; } },
    bookmarkStatus: { textContent: '' }, bookmarks: { dialog: { open: true } },
    mutateNotebook: mutate, updateSaveButton() {},
    currentBookmark: () => ({ ...draft, name: state.bookmarkName.value.trim(), note: state.bookmarkNote.value }),
    bookmarkKey: value => 'reader:bookmark:' + value.documentId + ':' + value.anchor,
    refreshBookmarkList() { state.refreshed = true; },
    clearBookmarkConflict() { state.conflict = undefined; },
    showBookmarkConflict(saved) { state.conflict = saved; },
    announce(message) { state.announcement = message; }
  };
  const begin = readerSource.indexOf('    async function saveCurrentBookmark(');
  const finish = readerSource.indexOf("    bookmarkSave.addEventListener('click'", begin);
  assert.ok(begin >= 0 && finish > begin);
  vm.runInNewContext(readerSource.slice(begin, finish), state);
  return { state, key };
}

test('the save handler shows an overflow error and retains the editable draft', async () => {
  const storage = memoryStorage();
  const original = record({ updatedAt: Number.MAX_SAFE_INTEGER, note: 'Existing note' });
  writeBookmark(storage, original);
  const draft = { ...original, note: 'Keep this unsaved draft', updatedAt: 1000 };
  const { state, key } = saveEditor(storage, original, draft);
  await state.saveCurrentBookmark();
  assert.match(state.bookmarkStatus.textContent, /edit time cannot advance/);
  assert.match(state.bookmarkStatus.textContent, /draft is still here/);
  assert.equal(state.bookmarkDrafts.get(key).note, draft.note);
  assert.equal(collectBookmarks(storage)[0].note, original.note);
  assert.equal(state.noteFocused, true);
  assert.equal(state.refreshed, undefined);
  assert.equal(state.pendingBookmarks.size, 0);
});

test('a stale editor cannot overwrite another tab or imported note without reviewing it', async () => {
  const storage = memoryStorage();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  const draft = { ...original, note: 'My unsaved contribution', updatedAt: 300 };
  const { state, key } = saveEditor(storage, original, draft);
  const other = { ...original, note: 'A contribution from another tab', updatedAt: 200 };
  mergeNotebook(storage, [other]);
  await state.saveCurrentBookmark();
  assert.equal(collectBookmarks(storage)[0].note, other.note);
  assert.equal(state.bookmarkDrafts.get(key).note, draft.note);
  assert.equal(state.bookmarkNote.value, draft.note);
  assert.equal(state.conflict.note, other.note);
  assert.match(state.bookmarkStatus.textContent, /changed while you were editing/);

  const latest = { ...other, note: 'Another edit after the conflict was displayed', updatedAt: 400 };
  mergeNotebook(storage, [latest]);
  await state.saveCurrentBookmark(state.conflict);
  assert.equal(collectBookmarks(storage)[0].note, latest.note, 'Explicit replacement checks the displayed revision again');
  assert.equal(state.conflict.note, latest.note);
  await state.saveCurrentBookmark(state.conflict);
  assert.equal(collectBookmarks(storage)[0].note, draft.note);
  assert.equal(collectBookmarks(storage)[0].updatedAt, 401);
  assert.equal(state.bookmarkDrafts.has(key), false);
});

test('typing while a save waits for its lock preserves the newer editable draft', async () => {
  const storage = memoryStorage();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  const draft = { ...original, note: 'Version submitted for saving', updatedAt: 200 };
  let release;
  const { state, key } = saveEditor(storage, original, draft, action => new Promise(resolve => {
    release = () => resolve(action());
  }));
  const saving = state.saveCurrentBookmark();
  state.bookmarkNote.value = 'More typing while the save waits';
  state.bookmarkDrafts.set(key, { name: draft.name, note: state.bookmarkNote.value, base: original });
  release();
  await saving;
  assert.equal(collectBookmarks(storage)[0].note, draft.note);
  assert.equal(state.bookmarkNote.value, 'More typing while the save waits');
  assert.equal(state.bookmarkDrafts.get(key).note, state.bookmarkNote.value);
  assert.equal(state.bookmarkDrafts.get(key).base.note, draft.note);
  assert.equal(state.bookmarkBase.note, draft.note);
  assert.match(state.bookmarkStatus.textContent, /newer unsaved edits are still here/);
});

test('a session-only notebook save remains exportable after another tab changes storage', () => {
  const values = new Map();
  let denied = false;
  const disk = {
    getItem: key => values.get(key) ?? null,
    setItem(key, value) { if (denied) throw Error('quota exceeded'); values.set(key, value); },
    removeItem: key => values.delete(key), key: index => [...values.keys()][index] ?? null,
    get length() { return values.size; }
  };
  const storage = createStorage(() => disk);
  const original = record({ note: 'Original', updatedAt: 1000 });
  writeBookmark(storage, original);
  denied = true;
  assert.equal(saveBookmark(storage, { ...original, note: 'Session-only contribution', updatedAt: 1001 }), false);
  const key = 'reader:bookmark:thesis:the-argument';
  const other = { format: 'kissinger-passage', version: 1, ...original, note: 'Other tab contribution', updatedAt: 1002 };
  values.set(key, JSON.stringify(other));
  storage.forgetCached(key);
  storage.clearCache();
  const exported = parseNotebook(serializeNotebook(collectBookmarks(storage)));
  assert.equal(exported[0].note, 'Session-only contribution');
  assert.equal(JSON.parse(values.get(key)).note, 'Other tab contribution');
});

test('malformed Unicode passage anchors reject the entire backup before import', () => {
  const storage = memoryStorage();
  const original = record({ note: 'Keep this saved note' });
  writeBookmark(storage, original);
  for (const anchor of ['\ud800', '\udc00', 'prefix\ud800suffix', 'valid😀\udfff']) {
    assert.throws(() => mergeNotebook(storage, parseNotebook(backup([
      record({ anchor: 'otherwise-valid', note: 'Do not partially import' }), record({ anchor })
    ]))), /invalid passage/);
    assert.equal(collectBookmarks(storage).length, 1);
    assert.equal(collectBookmarks(storage)[0].note, original.note);
  }
  const unicode = record({ anchor: 'passage-😀-𝒦-自由' });
  const restored = parseNotebook(backup([unicode]));
  assert.equal(restored[0].anchor, unicode.anchor);
  assert.ok(notebookMarkdown(restored).includes('#' + encodeURIComponent(unicode.anchor)));
});

test('version checks protect stale removals and edits after another tab removes a note', () => {
  const storage = memoryStorage();
  const original = record();
  const other = { ...original, note: 'Newer note', updatedAt: 200 };
  writeBookmark(storage, other);
  assert.equal(sameBookmarkVersion(other, { ...other }), true);
  assert.equal(sameBookmarkVersion(other, original), false);
  assert.throws(() => removeBookmark(storage, original), error => error.code === 'bookmark-conflict' && error.saved.note === other.note);
  assert.equal(collectBookmarks(storage)[0].note, other.note);
  removeBookmark(storage, other);
  assert.equal(collectBookmarks(storage).length, 0);
  const draft = { ...other, note: 'Draft after deletion', updatedAt: 300 };
  assert.throws(() => saveBookmark(storage, draft, other), error => error.code === 'bookmark-conflict' && error.saved === null);
  assert.equal(collectBookmarks(storage).length, 0);
  saveBookmark(storage, draft, null);
  assert.equal(collectBookmarks(storage)[0].note, draft.note);
});

test('notebook locks serialize competing tabs and preserve the losing draft', async () => {
  let tail = Promise.resolve();
  const names = [];
  const locks = {
    request(name, action) {
      names.push(name);
      const operation = tail.then(action);
      tail = operation.catch(() => {});
      return operation;
    }
  };
  const storage = memoryStorage();
  const original = record();
  writeBookmark(storage, original);
  const first = { ...original, note: 'First tab', updatedAt: 200 };
  const second = { ...original, note: 'Second tab', updatedAt: 201 };
  const results = await Promise.allSettled([
    withNotebookLock(() => locks, () => saveBookmark(storage, first, original)),
    withNotebookLock(() => locks, () => saveBookmark(storage, second, original))
  ]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.equal(results[1].reason.code, 'bookmark-conflict');
  assert.equal(collectBookmarks(storage)[0].note, first.note);
  assert.equal(second.note, 'Second tab', 'Conflicting drafts are not mutated');
  assert.deepEqual(names, [notebookFormat, notebookFormat]);
});

test('unavailable or denied Web Locks falls back once without retrying failed mutations', async () => {
  let calls = 0;
  assert.equal(await withNotebookLock(() => undefined, () => ++calls), 1);
  assert.equal(await withNotebookLock(() => { throw Error('API blocked'); }, () => ++calls), 2);
  assert.equal(await withNotebookLock(() => ({ request: () => Promise.reject(Error('Lock denied')) }), () => ++calls), 3);
  const failure = Error('A mutation failed');
  await assert.rejects(withNotebookLock(() => ({ request: (_name, action) => Promise.resolve().then(action) }), () => {
    calls++;
    throw failure;
  }), error => error === failure);
  assert.equal(calls, 4, 'Failure after entering the lock is not run twice');
});
