import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const commonJS = { exports: {} };
const context = { module: commonJS };
vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
const readerSource = readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8');
vm.runInNewContext(readerSource, context);
const { createStorage, readPreferences, readPosition, findLiteralRange, makeExcerpt, normalizeText } = commonJS.exports;

test('reading preferences remain usable when browser storage is denied', () => {
  const storage = createStorage(() => { throw new Error('Storage denied'); });
  assert.equal(storage.get('theme'), null);
  storage.set('theme', 'dark');
  storage.set('reader:font', '1.3');
  storage.set('reader:ff', 'sans');
  assert.equal(storage.get('theme'), 'dark');
  assert.equal(readPreferences(storage).font, 1.3);
  assert.equal(readPreferences(storage).family, 'sans');
});

test('malformed persisted settings cannot produce unusable reader dimensions', () => {
  const storage = createStorage(() => ({ getItem: () => null, setItem() {} }));
  storage.set('reader:font', 'Infinity');
  storage.set('reader:width', '-100');
  storage.set('reader:ff', 'unrecognized');
  const settings = readPreferences(storage);
  assert.equal(settings.font, 1.125);
  assert.equal(settings.width, 75);
  assert.equal(settings.family, 'serif');
});

test('search treats metacharacters as literal text and ignores case', () => {
  assert.equal(findLiteralRange('There is no wildcard here.', '.*'), null);
  assert.equal(findLiteralRange('A literal .* appears here.', '.*').start, 10);
  const range = findLiteralRange('Kant, freedom, and necessity.', 'FREEDOM');
  assert.equal(range.start, 6);
  assert.equal(range.end, 13);
  assert.equal(findLiteralRange('anything', ''), null);
  assert.equal(normalizeText('  moral\n\t freedom  '), 'moral freedom');
});

test('Unicode case folding does not shift the highlighted passage', () => {
  const text = 'İstanbul and Kant';
  const range = findLiteralRange(text, 'KANT');
  assert.equal(text.slice(range.start, range.end), 'Kant');
  const first = findLiteralRange(text, 'i');
  assert.equal(text.slice(first.start, first.end), 'İ');
});

test('bounded excerpts preserve the exact matching source text', () => {
  const text = `${'Before '.repeat(40)}Freedom${' after'.repeat(40)}`;
  const excerpt = makeExcerpt(text, findLiteralRange(text, 'freedom'));
  assert.equal(excerpt.match, 'Freedom');
  assert.equal(excerpt.before.startsWith('…'), true);
  assert.equal(excerpt.after.endsWith('…'), true);
  assert.ok(excerpt.before.length + excerpt.after.length <= 182);
});

test('saved positions are document-scoped and reject corrupt or incompatible data', () => {
  const valid = { version: 1, documentId: 'thesis', anchor: 'p-example', offset: .25, progress: .4, title: 'Kant' };
  assert.equal(readPosition('{broken', 'thesis'), null);
  assert.equal(readPosition(JSON.stringify(valid), 'summary'), null);
  assert.equal(readPosition(JSON.stringify({ ...valid, offset: '12px' }), 'thesis'), null);
  assert.equal(readPosition(JSON.stringify({ ...valid, version: 2 }), 'thesis'), null);
  const saved = readPosition(JSON.stringify(valid), 'thesis');
  assert.equal(saved.anchor, 'p-example');
  assert.equal(saved.offset, .25);
  assert.equal(saved.progress, .4);
  const bounded = readPosition(JSON.stringify({ ...valid, offset: -4, progress: 9 }), 'thesis');
  assert.equal(bounded.offset, 0);
  assert.equal(bounded.progress, 1);
});

test('actual storage-event handling retains failed writes and deletions without stale durable reads', () => {
  const values = new Map();
  let denied = false;
  const disk = {
    getItem: key => values.get(key) ?? null,
    setItem(key, value) { if (denied) throw Error('quota exceeded'); values.set(key, value); },
    removeItem(key) { if (denied) throw Error('storage denied'); values.delete(key); },
    key: index => [...values.keys()][index] ?? null,
    get length() { return values.size; }
  };
  const storage = createStorage(() => disk);
  const key = 'reader:bookmark:thesis:the-argument';
  storage.set(key, 'Original');
  denied = true;
  assert.equal(storage.set(key, 'Session-only save'), false);
  values.set(key, 'Saved by another tab');
  let onStorage;
  const start = readerSource.indexOf("    window.addEventListener('storage', (event) => {");
  const close = '\n    });';
  const end = readerSource.indexOf(close, start);
  const refreshed = [];
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(readerSource.slice(start, end + close.length), {
    window: { addEventListener(_event, handler) { onStorage = handler; } },
    storage, bookmarkPrefix: 'reader:bookmark:', bookmarks: { dialog: { open: false } },
    refreshPassageBookmarks() { refreshed.push(storage.get(key)); },
    preferences: {}, readPreferences, applyPreferences() {}, applyTheme() {}, updateProgress() {}
  });
  onStorage({ key, newValue: values.get(key) });
  assert.equal(storage.get(key), 'Session-only save');
  onStorage({ key: null, newValue: null });
  assert.equal(storage.get(key), 'Session-only save');
  assert.equal(storage.remove(key), false);
  onStorage({ key, newValue: 'Another external edit' });
  assert.equal(storage.get(key), null);
  assert.equal(storage.keys('reader:bookmark:').has(key), false);
  denied = false;
  storage.set('reader:font', '1.2');
  values.set('reader:font', '1.3');
  assert.equal(storage.get('reader:font'), '1.3', 'Durable values are read fresh even before an event arrives');
  onStorage({ key: 'reader:font', newValue: '1.3' });
  assert.equal(readPreferences(storage).font, 1.3);
  assert.deepEqual(refreshed, ['Session-only save', 'Session-only save', null],
    'Bookmark changes refresh passage markers using the current session state');
});
