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
const { createStorage, bookmarkKey, storedBookmark, quoteText, notebookFormat, notebookMaxBytes, utf8ByteLength, serializeNotebook, readBookmark, writeBookmark, collectBookmarks,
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
    '{not json', backup([], { format: 'unrelated' }), backup([], { version: 3 }),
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
  const key = bookmarkKey(draft);
  const state = {
    storage, saveBookmark, readBookmark, storedBookmark,
    bookmarkBase: original, bookmarkDrafts: new Map(), pendingBookmarks: new Set(),
    bookmarkName: { value: draft.name, focus() {} },
    bookmarkNote: { value: draft.note, focus() { state.noteFocused = true; } },
    bookmarkStatus: { textContent: '' }, bookmarks: { dialog: { open: true } },
    mutateNotebook: mutate, updateSaveButton() {},
    currentBookmark: () => ({ ...draft, name: state.bookmarkName.value.trim(), note: state.bookmarkNote.value }),
    bookmarkKey,
    refreshBookmarkList() { state.refreshed = true; },
    clearBookmarkConflict() { state.conflict = undefined; },
    showBookmarkConflict(saved, fromBackingStore = false) { state.conflict = saved; state.conflictFromBackingStore = fromBackingStore; },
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

test('editing an overlong legacy name cannot corrupt its saved record or discard the draft', async () => {
  const name = 'A long legacy bookmark name '.repeat(6);
  const key = 'reader:bookmark:thesis:the-argument';
  const durable = new Map([[key, name]]);
  const storage = createStorage(() => ({
    get length() { return durable.size; },
    key: index => [...durable.keys()][index],
    getItem: key => durable.get(key) ?? null,
    setItem: (key, value) => durable.set(key, value),
  }));
  const original = collectBookmarks(storage)[0];
  const draft = { ...original, note: 'Keep this new personal note.\nAnd this second line.', updatedAt: 1000 };
  const { state } = saveEditor(storage, original, draft);
  await state.saveCurrentBookmark();
  assert.match(state.bookmarkStatus.textContent, /Shorten the bookmark name to 120 characters/);
  assert.match(state.bookmarkStatus.textContent, /draft is still here/);
  assert.equal(durable.get(key), name, 'The original raw legacy value must not become invalid structured JSON');
  assert.equal(state.bookmarkDrafts.get(key).name, name);
  assert.equal(state.bookmarkDrafts.get(key).note, draft.note);
  assert.equal(state.bookmarkName.value, name);
  assert.equal(state.bookmarkNote.value, draft.note);
  assert.equal(state.pendingBookmarks.size, 0);

  state.bookmarkName.value = 'A shorter name';
  await state.saveCurrentBookmark();
  const saved = collectBookmarks(storage)[0];
  assert.equal(saved.name, 'A shorter name');
  assert.equal(saved.note, draft.note, 'Correcting the name must keep the full draft notes');
  assert.equal(JSON.parse(durable.get(key)).version, 1);
  assert.equal(state.bookmarkDrafts.has(key), false);
  assert.equal(parseNotebook(serializeNotebook([saved]))[0].note, draft.note);
});

test('programmatic notes over the field limit stay editable and save after correction', async () => {
  const storage = memoryStorage();
  const original = record({ note: 'The previously saved note' });
  writeBookmark(storage, original);
  const before = storage.get(bookmarkKey(original));
  const draft = { ...original, note: 'x'.repeat(10001), updatedAt: 1000 };
  const { state, key } = saveEditor(storage, original, draft);
  await state.saveCurrentBookmark();
  assert.match(state.bookmarkStatus.textContent, /Shorten the personal notes to 10,000 characters/);
  assert.equal(storage.get(key), before);
  assert.equal(state.bookmarkNote.value, draft.note);
  assert.equal(state.bookmarkDrafts.get(key).note, draft.note);

  state.bookmarkName.value = 'N'.repeat(120);
  state.bookmarkNote.value = 'n'.repeat(10000);
  await state.saveCurrentBookmark();
  const saved = collectBookmarks(storage)[0];
  assert.equal(saved.name, state.bookmarkName.value);
  assert.equal(saved.note, state.bookmarkNote.value);
  assert.equal(state.bookmarkDrafts.has(key), false);
  assert.equal(parseNotebook(serializeNotebook([saved]))[0].note.length, 10000);
});

test('invalid source or programmatic fields cannot replace a readable structured bookmark', () => {
  const storage = memoryStorage();
  const original = record();
  writeBookmark(storage, original);
  const before = storage.get(bookmarkKey(original));
  for (const changes of [
    { section: 's'.repeat(501) }, { excerpt: 'e'.repeat(1001) },
    { name: { text: 'not a string' } }, { note: { text: 'not a string' } },
    { documentId: '__proto__' }, { anchor: 'invalid anchor' },
    { quote: { id: 'too-short', parts: [] } },
  ]) {
    const draft = { ...original, ...changes, updatedAt: 1000 };
    const draftBefore = JSON.stringify(draft);
    assert.throws(() => saveBookmark(storage, draft, original), /nothing was saved/);
    assert.equal(storage.get(bookmarkKey(original)), before);
    assert.equal(collectBookmarks(storage).length, 1);
    assert.equal(JSON.stringify(draft), draftBefore);
  }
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

function flakyNotebook() {
  const values = new Map();
  const blocked = { writes: false, reads: false, api: false };
  const disk = {
    getItem(key) { if (blocked.reads) throw Error('Read denied'); return values.get(key) ?? null; },
    setItem(key, value) { if (blocked.writes) throw Error('Quota exceeded'); values.set(key, value); },
    removeItem(key) { if (blocked.writes) throw Error('Storage denied'); values.delete(key); },
    key: index => [...values.keys()][index] ?? null,
    get length() { return values.size; }
  };
  const storage = createStorage(() => { if (blocked.api) throw Error('API denied'); return disk; });
  const putExternal = value => values.set(bookmarkKey(value),
    JSON.stringify({ format: 'kissinger-passage', version: value.quote ? 2 : 1, ...value }));
  return { storage, values, blocked, putExternal };
}

test('a recovered session-only editor reviews durable changes before replacing them', () => {
  const { storage, values, blocked, putExternal } = flakyNotebook();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Session-only contribution', updatedAt: 200 };
  assert.equal(saveBookmark(storage, pending, original), false);
  const other = { ...original, note: 'Other tab contribution', updatedAt: 300 };
  putExternal(other);
  blocked.writes = false;
  const draft = { ...pending, note: 'Edited session-only contribution', updatedAt: 400 };
  const key = 'reader:bookmark:thesis:the-argument';
  assert.throws(() => saveBookmark(storage, draft, pending),
    error => error.code === 'bookmark-conflict' && error.fromBackingStore && error.saved.note === other.note);
  assert.equal(collectBookmarks(storage)[0].note, pending.note, 'Pending note remains exportable');
  assert.equal(JSON.parse(values.get(key)).note, other.note, 'Durable contribution remains intact');
  assert.equal(saveBookmark(storage, draft, other), true, 'Explicit reviewed replacement resolves the overlay');
  assert.equal(collectBookmarks(storage)[0].note, draft.note);
  assert.equal(JSON.parse(values.get(key)).note, draft.note);
  assert.equal(storage.changedWhilePending(key), null);
});

test('using the durable version is explicit and never discards pending notes while reads fail', () => {
  const { storage, blocked, putExternal } = flakyNotebook();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Keep for export', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  const other = { ...original, note: 'Use this durable version', updatedAt: 300 };
  putExternal(other);
  const key = 'reader:bookmark:thesis:the-argument';
  storage.clearCache();
  storage.forgetCached(key);
  assert.equal(collectBookmarks(storage)[0].note, pending.note);
  blocked.reads = true;
  assert.equal(storage.useStored(key), false);
  assert.equal(collectBookmarks(storage)[0].note, pending.note);
  blocked.reads = false;
  assert.equal(storage.useStored(key), true);
  assert.equal(collectBookmarks(storage)[0].note, other.note);
});

test('imports and removals cannot silently overwrite conflicting memory and durable versions', () => {
  const { storage, values, blocked, putExternal } = flakyNotebook();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Pending contribution', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  const other = { ...original, note: 'Durable contribution', updatedAt: 300 };
  putExternal(other);
  blocked.writes = false;
  const incoming = { ...original, note: 'Imported contribution', updatedAt: 1000 };
  const result = mergeNotebook(storage, [incoming]);
  assert.equal(result.imported, 0);
  assert.equal(result.kept, 1);
  assert.equal(result.conflicts, 1);
  const key = 'reader:bookmark:thesis:the-argument';
  assert.equal(collectBookmarks(storage)[0].note, pending.note);
  assert.equal(JSON.parse(values.get(key)).note, other.note);
  assert.throws(() => removeBookmark(storage, pending), error => error.fromBackingStore && error.saved.note === other.note);
  assert.equal(JSON.parse(values.get(key)).note, other.note);
  storage.useStored(key);
  assert.equal(mergeNotebook(storage, [incoming]).imported, 1);
  removeBookmark(storage, incoming);
  assert.equal(collectBookmarks(storage).length, 0);
});

test('a session-only note can restore a reviewed deletion and safely recover completely denied storage', () => {
  const first = flakyNotebook();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(first.storage, original);
  first.blocked.writes = true;
  const pending = { ...original, note: 'Session-only note', updatedAt: 200 };
  saveBookmark(first.storage, pending, original);
  const key = 'reader:bookmark:thesis:the-argument';
  first.values.delete(key);
  first.blocked.writes = false;
  assert.throws(() => saveBookmark(first.storage, { ...pending, updatedAt: 300 }, pending),
    error => error.fromBackingStore && error.saved === null);
  assert.equal(saveBookmark(first.storage, { ...pending, updatedAt: 300 }, null), true);

  const second = flakyNotebook();
  second.blocked.api = true;
  saveBookmark(second.storage, pending, null);
  second.putExternal(original);
  second.blocked.api = false;
  assert.throws(() => saveBookmark(second.storage, { ...pending, updatedAt: 300 }, pending),
    error => error.fromBackingStore && error.saved.note === original.note);

  const empty = flakyNotebook();
  empty.blocked.api = true;
  saveBookmark(empty.storage, pending, null);
  empty.blocked.api = false;
  assert.equal(saveBookmark(empty.storage, { ...pending, updatedAt: 300 }, pending), true);
});

test('identical durable and pending values do not create a spurious import conflict', () => {
  const { storage, blocked, putExternal } = flakyNotebook();
  const original = record({ updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Same contribution', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  putExternal(pending);
  blocked.writes = false;
  const result = mergeNotebook(storage, [{ ...pending, note: 'Next contribution', updatedAt: 300 }]);
  assert.equal(result.imported, 1);
  assert.equal(result.conflicts, 0);
});

test('the Use saved handler only abandons pending memory after an explicit durable choice succeeds', () => {
  const { storage, blocked, putExternal } = flakyNotebook();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Retain this pending note', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  const other = { ...original, note: 'The durable version', updatedAt: 300 };
  putExternal(other);
  const key = 'reader:bookmark:thesis:the-argument';
  const drafts = new Map([[key, { name: '', note: 'My draft', base: pending }]]);
  let click, loaded;
  const context = {
    useSavedBookmark: { addEventListener(_event, handler) { click = handler; } },
    currentBookmark: () => pending, currentPassage: {}, bookmarkKey: () => key,
    bookmarkConflict: { key, saved: other, fromBackingStore: true },
    storage, bookmarkDrafts: drafts, bookmarkStatus: { textContent: '' },
    chooseBookmark() { loaded = collectBookmarks(storage)[0]; },
    refreshBookmarkList() { context.refreshed = true; }
  };
  const begin = readerSource.indexOf("    useSavedBookmark.addEventListener('click', () => {");
  const end = readerSource.indexOf("    bookmarkName.addEventListener('keydown'", begin);
  assert.ok(begin >= 0 && end > begin);
  vm.runInNewContext(readerSource.slice(begin, end), context);
  blocked.reads = true;
  click();
  assert.equal(drafts.has(key), true);
  assert.equal(loaded, undefined);
  assert.equal(context.refreshed, undefined);
  assert.equal(collectBookmarks(storage)[0].note, pending.note);
  assert.match(context.bookmarkStatus.textContent, /session-only note are still here/);
  blocked.reads = false;
  click();
  assert.equal(drafts.has(key), false);
  assert.equal(loaded.note, other.note);
  assert.equal(context.refreshed, true);
});

test('a same-session import conflict loads the imported memory version instead of discarding it', () => {
  const storage = memoryStorage();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  const imported = { ...original, note: 'Imported session-only version', updatedAt: 200 };
  mergeNotebook(storage, [imported]);
  const key = 'reader:bookmark:thesis:the-argument';
  const drafts = new Map([[key, { name: '', note: 'Draft', base: original }]]);
  let click, loaded;
  const context = {
    useSavedBookmark: { addEventListener(_event, handler) { click = handler; } },
    currentBookmark: () => original, currentPassage: {}, bookmarkKey: () => key,
    bookmarkConflict: { key, saved: imported, fromBackingStore: false },
    storage, bookmarkDrafts: drafts, bookmarkStatus: { textContent: '' },
    chooseBookmark() { loaded = collectBookmarks(storage)[0]; },
    refreshBookmarkList() {}
  };
  const begin = readerSource.indexOf("    useSavedBookmark.addEventListener('click', () => {");
  const end = readerSource.indexOf("    bookmarkName.addEventListener('keydown'", begin);
  vm.runInNewContext(readerSource.slice(begin, end), context);
  click();
  assert.equal(drafts.has(key), false);
  assert.equal(loaded.note, imported.note);
});

test('the save handler identifies an exposed durable conflict without losing session-only data', async () => {
  const { storage, blocked, putExternal } = flakyNotebook();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Pending note', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  const other = { ...original, note: 'Durable note', updatedAt: 300 };
  putExternal(other);
  blocked.writes = false;
  const draft = { ...pending, note: 'Editable draft', updatedAt: 400 };
  const { state, key } = saveEditor(storage, pending, draft);
  await state.saveCurrentBookmark();
  assert.equal(state.conflictFromBackingStore, true);
  assert.equal(state.conflict.note, other.note);
  assert.equal(state.bookmarkDrafts.get(key).note, draft.note);
  assert.equal(collectBookmarks(storage)[0].note, pending.note);
});

function bookmarkControls(storage, passage = { documentId: 'thesis', anchor: 'the-argument', section: 'Introduction', text: 'A passage excerpt' }) {
  const listeners = {};
  const state = {
    storage, readBookmark, storedBookmark, quoteText, copyLink: {}, copyCitation: {},
    documentId: 'thesis', reader: {}, blockSelector: 'p',
    quotationBlocks: () => ({ blocks: new Map(), ordered: [] }), quotationRanges: () => ({}),
    showBookmarkScan() {}, showQuoteRecovery() {}, saveRecovery: {}, recoveryCandidate: null,
    refreshPassageBookmarkChoice() {}, quoteUnavailable: () => 'Quotation unavailable',
    currentPassage: passage, bookmarkBase: null,
    bookmarkDrafts: new Map(), pendingBookmarks: new Set(),
    bookmarkName: { value: '', focus() {}, addEventListener(event, action) { listeners.name = action; } },
    bookmarkNote: { value: '', addEventListener(event, action) { listeners.note = action; } },
    bookmarkSection: {}, bookmarkExcerpt: { classList: { toggle() {} } }, bookmarkStatus: {}, manualLink: {}, manualCitation: {},
    bookmarkSave: {}, replaceSavedBookmark: {}, useSavedBookmark: {},
    bookmarks: { body: { scrollTop: 0 } },
    notebookDocuments: { thesis: { label: 'The thesis' } },
    previewText: text => text,
    bookmarkKey,
    clearBookmarkConflict() { state.conflict = undefined; },
    showBookmarkConflict(saved, fromBackingStore) { state.conflict = { saved, fromBackingStore }; }
  };
  state.currentBookmark = () => ({
    documentId: state.currentPassage.documentId, anchor: state.currentPassage.anchor,
    name: state.bookmarkName.value.trim(), note: state.bookmarkNote.value,
    section: state.currentPassage.section, excerpt: state.currentPassage.text, updatedAt: 1000,
    ...(state.currentPassage.quote ? { quote: state.currentPassage.quote } : {})
  });
  const chooseStart = readerSource.indexOf('    function chooseBookmark(');
  const chooseEnd = readerSource.indexOf('    function previewText(', chooseStart);
  const saveStart = readerSource.indexOf('    function updateSaveButton()');
  const saveEnd = readerSource.indexOf("    for (const input of [bookmarkName, bookmarkNote])", saveStart);
  const inputEnd = readerSource.indexOf("    bookmarkScope.addEventListener('change'", saveEnd);
  assert.ok(chooseStart >= 0 && chooseEnd > chooseStart && saveStart >= 0 && saveEnd > saveStart && inputEnd > saveEnd);
  vm.runInNewContext(readerSource.slice(chooseStart, chooseEnd) + readerSource.slice(saveStart, saveEnd), state);
  vm.runInNewContext(readerSource.slice(saveEnd, inputEnd), state);
  return { state, passage, listeners, key: bookmarkKey(state.currentBookmark()) };
}

test('unchanged session-only notes have a Retry saving action after storage recovers', () => {
  const { storage, blocked } = flakyNotebook();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Session-only note', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  const { state, passage, key } = bookmarkControls(storage);
  state.chooseBookmark(passage);
  assert.equal(storage.hasPending(key), true);
  assert.equal(state.bookmarkSave.textContent, 'Retry saving');
  assert.equal(state.bookmarkSave.disabled, false);
  assert.match(state.bookmarkStatus.textContent, /Saved for this visit/);
  assert.equal(state.bookmarkDrafts.size, 0, 'An unchanged pending note is not mislabeled as a new draft');

  state.pendingBookmarks.add(key);
  state.updateSaveButton();
  assert.equal(state.bookmarkSave.textContent, 'Saving…');
  assert.equal(state.bookmarkSave.disabled, true);
  state.pendingBookmarks.delete(key);
  blocked.writes = false;
  assert.equal(saveBookmark(storage, { ...pending, updatedAt: 300 }, state.bookmarkBase), true);
  state.chooseBookmark(passage);
  assert.equal(storage.hasPending(key), false);
  assert.equal(state.bookmarkSave.textContent, 'Saved');
  assert.equal(state.bookmarkSave.disabled, true);
});

test('choosing a bookmark immediately reveals a hidden durable conflict after an import', () => {
  const { storage, blocked, putExternal } = flakyNotebook();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Pending note to retain', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  const other = { ...original, note: 'Other tab durable note', updatedAt: 300 };
  putExternal(other);
  blocked.writes = false;
  assert.equal(mergeNotebook(storage, [{ ...original, note: 'Imported backup', updatedAt: 1000 }]).conflicts, 1);
  const { state, passage, key } = bookmarkControls(storage);
  state.chooseBookmark(passage, true);
  assert.equal(state.conflict.fromBackingStore, true);
  assert.equal(state.conflict.saved.note, other.note);
  assert.equal(state.bookmarkNote.value, pending.note);
  assert.equal(state.bookmarkSave.textContent, 'Retry saving');
  assert.match(state.bookmarkStatus.textContent, /different version was saved/);
  assert.equal(collectBookmarks(storage)[0].note, pending.note);

  state.bookmarkDrafts.set(key, { name: pending.name, note: 'An unsaved draft too', base: pending });
  state.chooseBookmark(passage);
  assert.equal(state.conflict.saved.note, other.note, 'Selecting the entry again does not hide its durable alternative');
  assert.equal(state.bookmarkNote.value, 'An unsaved draft too');
  assert.equal(state.bookmarkDrafts.get(key).note, 'An unsaved draft too');
  assert.equal(collectBookmarks(storage)[0].note, pending.note);
});

test('reverting an edit to a session-only note preserves Retry saving and honest persistence status', () => {
  const { storage, blocked, putExternal } = flakyNotebook();
  const original = record({ note: 'Original', updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Pending note', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  const { state, passage, listeners, key } = bookmarkControls(storage);
  state.chooseBookmark(passage);
  state.bookmarkNote.value = 'A new draft';
  listeners.note();
  assert.equal(state.bookmarkDrafts.get(key).note, 'A new draft');
  assert.match(state.bookmarkStatus.textContent, /Unsaved changes/);
  state.bookmarkNote.value = pending.note;
  listeners.note();
  assert.equal(state.bookmarkDrafts.has(key), false);
  assert.equal(state.bookmarkSave.textContent, 'Retry saving');
  assert.equal(state.bookmarkSave.disabled, false);
  assert.match(state.bookmarkStatus.textContent, /Saved for this visit/);

  const other = { ...original, note: 'Durable competing note', updatedAt: 300 };
  putExternal(other);
  state.bookmarkNote.value = 'Another draft';
  listeners.note();
  state.bookmarkNote.value = pending.note;
  listeners.note();
  assert.equal(state.bookmarkDrafts.has(key), false);
  assert.equal(state.conflict.saved.note, other.note);
  assert.equal(state.bookmarkSave.textContent, 'Retry saving');
  assert.match(state.bookmarkStatus.textContent, /different version was saved/);
});

function quotedRecord(overrides = {}) {
  return record({ anchor: 'p-quote', quote: { id: 'quote-000000000003',
    parts: [{ anchor: 'p-quote', start: 7, exact: 'freedom', prefix: 'Before ', suffix: ' after' }] }, ...overrides });
}

test('quotation controls retain Save quotation and reveal quote-specific pending conflicts', () => {
  const original = quotedRecord({ note: 'Original quotation', updatedAt: 100 });
  const passage = { documentId: original.documentId, anchor: original.anchor, section: original.section,
    text: quoteText(original.quote), quote: original.quote };
  const empty = bookmarkControls(memoryStorage(), passage);
  empty.state.chooseBookmark(passage);
  assert.equal(empty.state.bookmarkSave.textContent, 'Save quotation');

  const { storage, blocked, putExternal } = flakyNotebook();
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Pending exact quotation', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  const other = { ...original, note: 'Durable quotation note', updatedAt: 300 };
  putExternal(other);
  blocked.writes = false;
  const { state, key } = bookmarkControls(storage, passage);
  state.chooseBookmark(passage, true);
  assert.equal(key, 'reader:bookmark:quote:thesis:' + original.quote.id);
  assert.equal(state.bookmarkSave.textContent, 'Retry saving');
  assert.equal(state.bookmarkSave.disabled, false);
  assert.equal(state.conflict.saved.quote.id, original.quote.id);
  assert.equal(state.conflict.saved.note, other.note);
  assert.equal(state.bookmarkExcerpt.textContent, quoteText(original.quote));
  assert.equal(state.bookmarkNote.value, pending.note);
  assert.equal(collectBookmarks(storage)[0].quote.id, original.quote.id);
});

test('the queued-save handler preserves quotation identity through pending-storage recovery', async () => {
  const { storage, blocked, putExternal } = flakyNotebook();
  const original = quotedRecord({ note: 'Original quotation', updatedAt: 100 });
  writeBookmark(storage, original);
  blocked.writes = true;
  const pending = { ...original, note: 'Pending quotation', updatedAt: 200 };
  saveBookmark(storage, pending, original);
  const other = { ...original, note: 'Other durable quotation', updatedAt: 300 };
  putExternal(other);
  blocked.writes = false;
  const draft = { ...pending, note: 'My reviewed quotation draft', updatedAt: 400 };
  const { state, key } = saveEditor(storage, pending, draft);
  await state.saveCurrentBookmark();
  assert.equal(key, bookmarkKey(original));
  assert.equal(state.conflict.quote.id, original.quote.id);
  assert.equal(state.conflict.note, other.note);
  assert.equal(state.bookmarkDrafts.get(key).note, draft.note);
  await state.saveCurrentBookmark(state.conflict);
  assert.equal(state.bookmarkBase.quote.id, original.quote.id);
  assert.equal(state.bookmarkDrafts.has(key), false);
  assert.equal(collectBookmarks(storage)[0].note, draft.note);
  assert.equal(JSON.stringify(collectBookmarks(storage)[0].quote), JSON.stringify(original.quote));
});
