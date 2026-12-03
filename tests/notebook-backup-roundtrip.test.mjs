import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
vm.runInNewContext(readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8'), context);
const { createStorage, collectBookmarks, notebookMaxBytes, notebookMaxEntries,
  readBookmark, serializeNotebook, parseNotebook, notebookMarkdown } = context.module.exports;
const plain = value => JSON.parse(JSON.stringify(value));
const record = (overrides = {}) => ({
  documentId: 'thesis', anchor: 'the-argument', name: 'Freedom',
  note: 'Compare the argument with Kant.\nKeep the full quotation.',
  section: 'The Argument', excerpt: 'Necessity and freedom', updatedAt: 100,
  ...overrides,
});

test('an overlong legacy name cannot produce an unusable JSON backup or lose its text', () => {
  const name = 'An older bookmark name '.repeat(8) + '末尾';
  const key = 'reader:bookmark:thesis:the-argument';
  const durable = new Map([[key, name]]);
  const storage = createStorage(() => ({
    get length() { return durable.size; },
    key: index => [...durable.keys()][index],
    getItem: key => durable.get(key) ?? null,
    setItem: (key, value) => durable.set(key, value),
  }));
  const entries = collectBookmarks(storage);
  assert.equal(entries[0].name, name);
  assert.throws(() => serializeNotebook(entries), /Export Markdown.*120 characters/s);
  assert.equal(durable.get(key), name, 'Export must not rewrite or truncate a legacy name');
  assert.equal(collectBookmarks(storage)[0].name, name);
  assert.ok(notebookMarkdown(entries).includes('### ' + name), 'Readable export retains the entire name');
});

test('the entry-count limit applies to export even when every record fits within the byte limit', () => {
  const entries = Array.from({ length: notebookMaxEntries + 1 }, (_, index) => record({
    anchor: 'p-' + index, name: 'Saved ' + index, note: 'Note ' + index,
  }));
  assert.ok(Buffer.byteLength(JSON.stringify(entries)) < notebookMaxBytes);
  assert.throws(() => serializeNotebook(entries), /10,000-entry.*Export Markdown/);
  assert.equal(entries.length, notebookMaxEntries + 1);
  const markdown = notebookMarkdown(entries);
  assert.equal((markdown.match(/^### /gm) || []).length, entries.length);
  assert.ok(markdown.includes('Note ' + notebookMaxEntries), 'Markdown includes the final entry too');
});

test('exactly the maximum number of valid records can still be exported and restored', () => {
  const entries = Array.from({ length: notebookMaxEntries }, (_, index) => record({ anchor: 'p-' + index }));
  const backup = serializeNotebook(entries);
  assert.deepEqual(plain(parseNotebook(backup)), entries);
  assert.equal(serializeNotebook(parseNotebook(backup)), backup);
});

test('successful v1 backups preserve legacy and current records across all documents', () => {
  const entries = [readBookmark('A legacy name', 'thesis', 'the-argument'),
    record({ documentId: 'outline', name: 'A'.repeat(120), note: 'é雪😀\nExact notes' }),
    record({ documentId: 'summary', anchor: 'question-1', name: '', updatedAt: 0 })];
  const backup = serializeNotebook(entries);
  assert.equal(JSON.parse(backup).version, 1);
  assert.deepEqual(plain(parseNotebook(backup)), plain(entries));
});

test('successful v2 backups preserve quotation selectors, full text and personal notes', () => {
  const quoted = record({ quote: { id: 'quote-0123456789abcdef', parts: [
    { anchor: 'the-argument', start: 14, exact: 'necessity and freedom', prefix: 'The issue of ', suffix: ' remains open.' },
    { anchor: 'p-following', start: 0, exact: 'A second paragraph.\nWith its line break.', prefix: '', suffix: '' },
  ] } });
  const entries = [quoted, record({ documentId: 'summary' })];
  const backup = serializeNotebook(entries);
  assert.equal(JSON.parse(backup).version, 2);
  assert.deepEqual(plain(parseNotebook(backup)), entries);
  assert.equal(serializeNotebook(parseNotebook(backup)), backup);
});

test('export applies importer schema and identity checks without changing rejected entries', () => {
  for (const entries of [
    [record({ anchor: 'invalid anchor' })],
    [record({ note: 'x'.repeat(10001) })],
    [record({ updatedAt: NaN })],
    [record({ quote: { id: 'short', parts: [] } })],
    [record(), record({ note: 'Different notes with the same identity' })],
  ]) {
    const before = JSON.stringify(entries);
    assert.throws(() => serializeNotebook(entries), /cannot be restored.*Export Markdown/s);
    assert.equal(JSON.stringify(entries), before);
    assert.throws(() => parseNotebook(JSON.stringify({
      format: 'kissinger-reading-notebook', version: entries.some(entry => entry.quote) ? 2 : 1, bookmarks: entries,
    })), /invalid passage|conflicting copies/, 'Import validation remains strict');
  }
});
