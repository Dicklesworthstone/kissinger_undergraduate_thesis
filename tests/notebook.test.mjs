import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import MarkdownIt from 'markdown-it';

const commonJS = { exports: {} };
const context = { module: commonJS };
vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
vm.runInNewContext(readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8'), context);
const { createStorage, notebookFormat, notebookMaxBytes, utf8ByteLength, serializeNotebook, readBookmark, writeBookmark, collectBookmarks,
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
