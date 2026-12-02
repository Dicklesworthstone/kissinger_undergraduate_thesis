import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const module = { exports: {} }, context = { module };
vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
vm.runInNewContext(readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8'), context);
const { indexNotebook, queryNotebook, indexPassageBookmarks, bookmarkKey, quoteText, notebookMarkdown,
  serializeNotebook, parseNotebook, createStorage, writeBookmark, collectBookmarks, storedBookmark } = module.exports;

function entry(anchor, fields = {}) {
  return { documentId: 'thesis', anchor, name: '', note: '', section: 'The argument', excerpt: 'A saved passage.', updatedAt: 100, ...fields };
}
function quoted(anchor, exact, fields = {}) {
  return entry(anchor, { quote: { id: 'quotation-' + anchor, parts: [{ anchor, start: 0, exact, prefix: '', suffix: '' }] }, ...fields });
}
const keys = result => Array.from(result.matches, value => value.key);

test('saved-entry lookup includes later quotation passages once and keeps documents and independent entries separate', () => {
  const whole = entry('p-later', { name: 'Whole later passage' });
  const first = quoted('p-first', 'A first segment.', { name: 'Crossing quotation', updatedAt: 300 });
  first.quote.parts.push({ anchor: 'p-later', start: 0, exact: 'Later words.', prefix: '', suffix: '' },
    { anchor: 'p-later', start: 20, exact: 'Separate words.', prefix: '', suffix: '' });
  const second = quoted('p-later', 'A different quotation.', { updatedAt: 200 });
  const unrelated = entry('p-later', { documentId: 'summary', updatedAt: 400 });
  const missing = entry('no-longer-present', { note: 'Retain my notes if this passage changes.' });
  const records = [whole, first, second, unrelated, missing], before = serializeNotebook(records);
  const index = indexPassageBookmarks(records, 'thesis');
  assert.deepEqual(Array.from(index.get('p-first'), bookmarkKey), [bookmarkKey(first)]);
  assert.deepEqual(Array.from(index.get('p-later'), bookmarkKey), [first, second, whole].map(bookmarkKey));
  assert.deepEqual(Array.from(indexPassageBookmarks(records, 'summary').get('p-later'), bookmarkKey), [bookmarkKey(unrelated)]);
  assert.equal(index.get('no-longer-present')[0].note, missing.note, 'Missing DOM anchors do not discard saved notes');
  assert.equal(serializeNotebook(records), before, 'The passage index neither rewrites nor duplicates notebook records');
});

test('notebook search combines all typed words across names, notes, sections, and saved text', () => {
  const found = entry('p-one', { name: 'Kant', note: 'A thinker’s freedom and moral—responsibility.', section: 'Conclusions' });
  const other = entry('p-two', { name: 'Kant', note: 'Historical knowledge.' });
  const index = indexNotebook([found, other]);
  assert.deepEqual(keys(queryNotebook(index, { query: "KANT thinker's responsibility" })), [bookmarkKey(found)]);
  assert.deepEqual(keys(queryNotebook(index, { query: 'conclusions saved' })), [bookmarkKey(found)]);
  assert.equal(queryNotebook(index, { query: 'Kant unavailable-term' }).matches.length, 0);
  assert.equal(queryNotebook(index, { query: '.*' }).matches.length, 0, 'Search operators remain literal');
});

test('full quotations and late personal notes are searchable beyond display and excerpt limits', () => {
  const exact = 'Earlier text. '.repeat(140) + 'A late quotation marker.';
  const note = 'Questions. '.repeat(150) + 'A late annotation marker.';
  const record = quoted('p-long', exact, { note, excerpt: 'Only the paragraph prefix.' });
  const index = indexNotebook([record]);
  assert.equal(queryNotebook(index, { query: 'quotation annotation' }).matches.length, 1);
  assert.equal(index[0].excerpt, quoteText(record.quote));
  assert.ok(index[0].excerpt.length > 1000);
  assert.equal(record.excerpt, 'Only the paragraph prefix.', 'Indexing does not rewrite backup fields');
});

test('document, quotation, and personal-note filters compose without losing independent entries', () => {
  const records = [entry('p-one', { name: 'Whole passage', note: 'Thoughts' }),
    quoted('p-one', 'An exact quotation.', { name: 'Quote with note', note: 'Question' }),
    quoted('p-two', 'Another quote.', { documentId: 'summary', note: '  \n ' }),
    entry('p-three', { documentId: 'outline' })];
  const index = indexNotebook(records);
  assert.equal(queryNotebook(index).matches.length, 4);
  assert.equal(queryNotebook(index, { scope: 'document', documentId: 'outline' }).matches.length, 1);
  assert.deepEqual(keys(queryNotebook(index, { scope: 'thesis', kind: 'quotations', notes: 'with' })), [bookmarkKey(records[1])]);
  assert.deepEqual(keys(queryNotebook(index, { scope: 'summary', kind: 'quotations', notes: 'without' })), [bookmarkKey(records[2])]);
  assert.deepEqual(keys(queryNotebook(index, { kind: 'passages', notes: 'without' })), [bookmarkKey(records[3])]);
  assert.equal(queryNotebook(index, { scope: 'outline', kind: 'quotations' }).matches.length, 0);
});

test('recent edits and document-section sorting are deterministic and do not mutate the index', () => {
  const records = [entry('p-summary', { documentId: 'summary', updatedAt: 500 }),
    entry('p-z', { section: 'Zeta', updatedAt: 200 }), entry('p-a', { section: 'Alpha', updatedAt: 100 }),
    entry('p-outline', { documentId: 'outline', updatedAt: 300 })];
  const before = JSON.stringify(records), index = indexNotebook(records);
  const originalKeys = index.map(value => value.key);
  assert.deepEqual(keys(queryNotebook(index)), [records[0], records[3], records[1], records[2]].map(bookmarkKey));
  assert.deepEqual(keys(queryNotebook(index, { sort: 'document' })), [records[2], records[1], records[3], records[0]].map(bookmarkKey));
  assert.equal(JSON.stringify(index.map(value => value.key)), JSON.stringify(originalKeys));
  assert.equal(JSON.stringify(records), before);
});

test('name-only legacy bookmarks can borrow available context without replacing saved quotations or excerpts', () => {
  const legacy = entry('p-legacy', { section: '', excerpt: '' });
  const saved = entry('p-saved', { excerpt: 'Original saved excerpt.' });
  const quotation = quoted('p-quote', 'Original exact quotation.');
  const records = [legacy, saved, quotation], before = JSON.stringify(records);
  const index = indexNotebook(records, () => ({ section: 'Current context', text: 'Current live passage.' }));
  assert.equal(index[0].section, 'Current context');
  assert.equal(index[0].excerpt, 'Current live passage.');
  assert.equal(index[1].excerpt, saved.excerpt);
  assert.equal(index[2].excerpt, quoteText(quotation.quote));
  assert.deepEqual(keys(queryNotebook(index, { query: 'current live' })), [bookmarkKey(legacy)]);
  assert.equal(JSON.stringify(records), before);
});

test('filter results retain the entire matching notebook for exports independent of a display page', () => {
  const records = Array.from({ length: 105 }, (_, number) => entry('p-' + String(number).padStart(3, '0'), {
    name: 'Research entry ' + number, note: number === 104 ? 'Keep the final matching note in full.' : 'Research note', updatedAt: number
  }));
  records.push(entry('p-other', { name: 'Unrelated entry', excerpt: 'Other content.' }));
  const results = queryNotebook(indexNotebook(records), { query: 'research', sort: 'document' }).matches;
  assert.equal(results.length, 105);
  assert.equal(results.slice(0, 40).length, 40);
  const markdown = notebookMarkdown(results.map(value => value.record));
  assert.ok(markdown.includes('Keep the final matching note in full.'));
  assert.ok(markdown.includes('#p-104'));
  assert.ok(!markdown.includes('Unrelated entry'));
  assert.equal(parseNotebook(serializeNotebook(records)).length, 106, 'Full backup remains independent of the filter');
});

test('a refreshed index reflects edits, imports, and removals without changing query semantics', () => {
  const original = entry('p-one', { note: 'A discarded interpretation.' });
  const initial = indexNotebook([original]);
  const changed = { ...original, note: 'A revised interpretation.', updatedAt: 200 };
  const imported = quoted('p-two', 'A revised source reading.', { documentId: 'summary' });
  const fresh = indexNotebook([changed, imported]);
  assert.equal(queryNotebook(initial, { query: 'discarded' }).matches.length, 1);
  assert.equal(queryNotebook(fresh, { query: 'discarded' }).matches.length, 0);
  assert.equal(queryNotebook(fresh, { query: 'revised' }).matches.length, 2);
  assert.equal(queryNotebook(indexNotebook([imported]), { query: 'revised' }).matches.length, 1);
});

test('an in-flight research export keeps its selected records and warning after filters and drafts change', async () => {
  const readerSource = readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8');
  const start = readerSource.indexOf('    async function exportNotebook(');
  const end = readerSource.indexOf("    exportBackup.addEventListener", start);
  let finishEvidence;
  const exported = [];
  const original = entry('p-first', { name: 'First selection', note: 'Saved text at export start.' });
  const state = {
    exportingNotebook: false,
    refreshBookmarkList() {},
    notebookMatches: [{ record: original, section: original.section, excerpt: original.excerpt }],
    exportRecords: () => [original],
    bookmarkDrafts: new Map([['draft', { note: 'Pending edits' }]]),
    exportBackup: {}, exportMarkdown: {}, exportMatching: {}, notebookStatus: {},
    notebookCitations: () => new Promise(resolve => { finishEvidence = resolve; }),
    notebookMarkdown, serializeNotebook,
    downloadNotebook: (text, name) => exported.push({ text, name }),
    announce() {},
  };
  vm.runInNewContext(readerSource.slice(start, end), state);
  const pending = state.exportNotebook(true, true);
  assert.equal(state.exportBackup.disabled, true);
  assert.equal(state.exportMarkdown.disabled, true);
  assert.equal(state.exportMatching.disabled, true);
  assert.equal(state.notebookStatus.textContent, 'Preparing notebook export…');
  state.bookmarkDrafts.clear();
  state.notebookMatches = [];
  await state.exportNotebook(false);
  assert.equal(exported.length, 0);
  finishEvidence(new Map());
  await pending;
  assert.equal(exported.length, 1);
  assert.equal(exported[0].name, 'kissinger-notebook-selection.md');
  assert.ok(exported[0].text.includes('Saved text at export start.'));
  assert.match(state.notebookStatus.textContent, /Unsaved edits are not included/);
  assert.equal(state.exportBackup.disabled, false);
  assert.equal(state.exportMarkdown.disabled, false);
  assert.equal(state.exportMatching.disabled, true);
});

test('actual full and filtered export paths preserve saved source text while enriching only empty legacy fields', async () => {
  const readerSource = readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8');
  const original = entry('p-saved', { name: 'Historical source', section: 'Original section', excerpt: 'Original saved wording.' });
  const quotation = quoted('p-quote', 'Original selected words.', { name: 'Historical quotation' });
  const legacy = entry('p-legacy', { name: 'Legacy name', section: '', excerpt: '' });
  const storage = createStorage(() => { throw Error('Storage denied'); });
  for (const record of [original, quotation, legacy]) writeBookmark(storage, record);
  const before = serializeNotebook(collectBookmarks(storage));
  const passageById = new Map([original, quotation, legacy].map(record =>
    [record.anchor, { section: 'Current section', text: 'Current edition wording.' }]));
  const exported = [];
  const state = {
    storage, collectBookmarks, documentId: 'thesis', passageById,
    exportingNotebook: false, refreshBookmarkList() {},
    notebookMatches: indexNotebook([original, quotation], () => passageById.get(original.anchor)),
    bookmarkDrafts: new Map(), exportBackup: {}, exportMarkdown: {}, exportMatching: {}, notebookStatus: {},
    notebookCitations: async () => new Map(), notebookMarkdown, serializeNotebook,
    downloadNotebook: (text, name) => exported.push({ text, name }), announce() {},
  };
  const recordsStart = readerSource.indexOf('    function exportRecords(');
  const recordsEnd = readerSource.indexOf('    function downloadNotebook(', recordsStart);
  const exportStart = readerSource.indexOf('    async function exportNotebook(');
  const exportEnd = readerSource.indexOf('    exportBackup.addEventListener', exportStart);
  vm.runInNewContext(readerSource.slice(recordsStart, recordsEnd) + readerSource.slice(exportStart, exportEnd), state);
  await state.exportNotebook(true);
  await state.exportNotebook(true, true);
  for (const { text } of exported) {
    assert.ok(text.includes('Original saved wording.'));
    assert.ok(text.includes('Section: Original section'));
    assert.ok(text.includes('Original selected words.'));
  }
  assert.ok(exported[0].text.includes('Current edition wording.'), 'An empty legacy excerpt borrows available context');
  assert.ok(!exported[1].text.includes('Current edition wording.'), 'Existing saved excerpts are never replaced');
  await state.exportNotebook(false);
  assert.equal(exported[2].text, before, 'JSON backup contains the original stored records without enrichment');
  assert.equal(serializeNotebook(collectBookmarks(storage)), before, 'Neither export rewrites storage');
});

test('editing personal annotations retains the source snapshot captured by the bookmark', () => {
  const readerSource = readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8');
  const storage = createStorage(() => { throw Error('Storage denied'); });
  const saved = entry('p-saved', { section: 'Old section', excerpt: 'Words saved before an edition correction.' });
  writeBookmark(storage, saved);
  const state = { storage, storedBookmark, documentId: 'thesis',
    currentPassage: { anchor: saved.anchor, section: 'Corrected section', text: 'Corrected source words.' },
    bookmarkName: { value: 'Edited name' }, bookmarkNote: { value: 'An updated personal note.' } };
  const start = readerSource.indexOf('    function currentBookmark()');
  const end = readerSource.indexOf('    let scanEvidence;', start);
  vm.runInNewContext(readerSource.slice(start, end), state);
  const edit = state.currentBookmark();
  assert.equal(edit.name, 'Edited name');
  assert.equal(edit.note, 'An updated personal note.');
  assert.equal(edit.section, saved.section);
  assert.equal(edit.excerpt, saved.excerpt);
  state.currentPassage.anchor = 'p-new';
  const fresh = state.currentBookmark();
  assert.equal(fresh.section, 'Corrected section');
  assert.equal(fresh.excerpt, 'Corrected source words.', 'New bookmarks still capture the current edition');
});
