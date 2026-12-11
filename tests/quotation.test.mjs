import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const commonJS = { exports: {} }, context = { module: commonJS };
vm.runInNewContext(readFileSync(new URL('../assets/search-core.js', import.meta.url), 'utf8'), context);
vm.runInNewContext(readFileSync(new URL('../assets/reader.js', import.meta.url), 'utf8'), context);
const { createStorage, bookmarkKey, quoteText, validQuote, resolveQuoteParts, serializeNotebook,
  parseNotebook, mergeNotebook, collectBookmarks, readBookmark, writeBookmark, saveBookmark,
  sameBookmarkVersion, removeBookmark, withNotebookLock, notebookMarkdown } = commonJS.exports;

const memoryStorage = () => createStorage(() => { throw Error('Storage blocked'); });
function quotation(id = 'quote-000000000001', changes = {}) {
  return { documentId: 'thesis', anchor: 'p-one', name: 'On freedom', note: 'Compare this claim.',
    section: 'The argument', excerpt: 'A paragraph prefix, not the selected quotation.', updatedAt: 100,
    quote: { id, parts: [{ anchor: 'p-one', start: 7, exact: 'freedom', prefix: 'Before ', suffix: ' after' }] },
    ...changes };
}
function plain() { const { quote, ...record } = quotation(); return record; }

test('independent quotations and a whole-passage bookmark coexist at the same anchor', () => {
  const storage = memoryStorage(), first = quotation(), second = quotation('quote-000000000002');
  second.quote.parts[0] = { anchor: 'p-one', start: 15, exact: 'after', prefix: 'Before freedom ', suffix: '' };
  for (const entry of [plain(), first, second]) writeBookmark(storage, entry);
  assert.equal(collectBookmarks(storage).length, 3);
  assert.equal(new Set(collectBookmarks(storage).map(bookmarkKey)).size, 3);
  saveBookmark(storage, { ...first, note: 'Edited first quote', updatedAt: 101 }, first);
  assert.equal(readBookmark(storage.get(bookmarkKey(second)), 'thesis', 'p-one', second.quote.id).note, second.note);
  removeBookmark(storage, second);
  assert.equal(collectBookmarks(storage).length, 2);
  assert.notEqual(storage.get(bookmarkKey(plain())), null);
});

test('v2 round trips complete cross-paragraph quotations and preserves v1 passage backups', () => {
  const first = quotation();
  first.quote.parts = [
    { anchor: 'p-one', start: 1500, exact: 'A later sentence. '.repeat(120), prefix: 'x'.repeat(32), suffix: '' },
    { anchor: 'p-two', start: 0, exact: 'A second paragraph with café and 雪.', prefix: '', suffix: ' Remainder.' }
  ];
  const serialized = serializeNotebook([plain(), first, quotation('quote-000000000002', { documentId: 'summary' })]);
  assert.equal(JSON.parse(serialized).version, 2);
  const parsed = parseNotebook(serialized);
  assert.equal(quoteText(parsed[1].quote), quoteText(first.quote));
  assert.ok(quoteText(parsed[1].quote).length > 1000);
  const storage = memoryStorage();
  assert.equal(mergeNotebook(storage, parsed).imported, 3);
  assert.equal(mergeNotebook(storage, parsed).kept, 3);
  assert.equal(JSON.parse(serializeNotebook([plain()])).version, 1);
  assert.equal(parseNotebook(serializeNotebook([plain()]))[0].note, plain().note);
});

test('selectors resolve exact text at the original anchor and never search for replacement text', () => {
  const quote = quotation().quote, lookup = anchor => anchor === 'p-one' ? { text: 'Before freedom after' } : null;
  assert.equal(resolveQuoteParts(quote, lookup)[0].end, 14);
  for (const text of ['Before Freedom after', 'Before  freedom after', 'Before freedom changed',
    'freedom occurs somewhere else', 'Before freedom after and more context']) {
    assert.equal(resolveQuoteParts(quote, () => ({ text })), null, text);
  }
  assert.equal(resolveQuoteParts(quote, () => null), null);
  assert.equal(resolveQuoteParts(null, lookup), null);
  assert.equal(resolveQuoteParts({ ...quote, parts: [...quote.parts,
    { anchor: 'missing', start: 0, exact: 'Another paragraph', prefix: '', suffix: '' }] }, lookup), null);
});

test('recovery suggests separate exact selectors only for unique matches in every original passage', () => {
  const { suggestQuotation, sharedSelector } = commonJS.exports;
  const source = quotation().quote;
  source.parts.push({ anchor: 'p-two', start: 0, exact: '雪 and café', prefix: '', suffix: '.' });
  const original = JSON.stringify(source);
  const blocks = new Map([['p-one', { text: 'Revised text '.repeat(4) + 'freedom here' }],
    ['p-two', { text: '雪 and café. Additional context.' }]]);
  const find = () => suggestQuotation(source, anchor => blocks.get(anchor));
  const match = find();
  assert.equal(match.parts[0].start, 52);
  assert.equal(match.parts[0].prefix.length, 32);
  assert.equal(match.parts[1].suffix, '. Additional context.');
  assert.equal(quoteText(match), quoteText(source));
  assert.notEqual(sharedSelector(match.parts), sharedSelector(source.parts));
  assert.equal(resolveQuoteParts(match, anchor => blocks.get(anchor)).length, 2);
  assert.equal(resolveQuoteParts(source, anchor => blocks.get(anchor)), null);
  assert.equal(suggestQuotation(match, anchor => blocks.get(anchor)), null, 'Already valid');
  for (const text of ['雪 and cafe.', '雪 and café, then 雪 and café', 'Different wording']) {
    blocks.set('p-two', { text });
    assert.equal(find(), null, text);
  }
  blocks.delete('p-two');
  blocks.set('other', { text: '雪 and café.' });
  assert.equal(find(), null);
  assert.equal(JSON.stringify(source), original);
  const overlapping = quotation().quote;
  overlapping.parts[0].exact = 'aba';
  assert.equal(suggestQuotation(overlapping, () => ({ text: 'ababa' })), null);
});

test('invalid quotation imports reject the whole backup and keep local notes untouched', () => {
  const storage = memoryStorage(); writeBookmark(storage, plain());
  const before = JSON.stringify(collectBookmarks(storage)), part = quotation().quote.parts[0];
  // The exporter now rejects non-restorable records too. Build malformed input
  // directly so these assertions still exercise the importer's trust boundary.
  const malformedBackup = bookmarks => JSON.stringify({
    format: 'kissinger-reading-notebook', version: 2, bookmarks,
  });
  const bad = [null, { id: '__proto__', parts: [part] }, { id: 'quote-000000000001', parts: [] },
    { id: 'quote-000000000001', parts: [{ ...part, start: -1 }] },
    { id: 'quote-000000000001', parts: [{ ...part, start: 1.5 }] },
    { id: 'quote-000000000001', parts: [{ ...part, prefix: 'x'.repeat(33) }] },
    { id: 'quote-000000000001', parts: [{ ...part, exact: 'x'.repeat(20001) }] },
    { id: 'quote-000000000001', parts: [{ ...part, anchor: 'different-start' }] },
    { id: 'quote-000000000001', parts: [part, part] }];
  for (const quote of bad) {
    const data = JSON.stringify({ format: 'kissinger-reading-notebook', version: 2,
      bookmarks: [quotation('quote-000000000002'), quotation('quote-000000000001', { quote })] });
    assert.throws(() => mergeNotebook(storage, parseNotebook(data)), /invalid/);
    assert.equal(JSON.stringify(collectBookmarks(storage)), before);
  }
  for (const anchor of ['\ud800', '\udc00', 'valid😀\udfff']) {
    const entry = quotation(); entry.anchor = entry.quote.parts[0].anchor = anchor;
    assert.throws(() => parseNotebook(malformedBackup([entry])), /invalid/);
  }
  assert.throws(() => parseNotebook(JSON.stringify({ format: 'kissinger-reading-notebook',
    version: 1, bookmarks: [quotation()] })), /invalid/);
  assert.throws(() => parseNotebook(malformedBackup([quotation(),
    quotation('quote-000000000001', { note: 'Conflicting duplicate' })])), /conflicting/);
});

test('import retains supported selector fields and damaged stored quotes do not become legacy bookmarks', () => {
  const record = quotation(); record.quote.html = '<script>bad()</script>';
  record.quote.parts[0].url = 'javascript:bad()';
  const parsed = parseNotebook(serializeNotebook([record]))[0];
  assert.equal(Object.hasOwn(parsed.quote, 'html'), false);
  assert.equal(Object.hasOwn(parsed.quote.parts[0], 'url'), false);
  assert.equal(readBookmark('{broken', 'thesis', 'p-one', record.quote.id), null);
  assert.equal(readBookmark(JSON.stringify({ format: 'kissinger-passage', version: 2, ...record }),
    'thesis', 'p-one', 'quote-000000000002'), null);
  assert.equal(validQuote(parsed.quote, parsed.anchor), true);
});

test('Markdown export retains the full quotation and renders imported markup as text', () => {
  const record = quotation(), selected = 'An exact quotation after the paragraph prefix. '.repeat(40);
  record.quote.parts[0].exact = selected + '<script>bad()</script>';
  record.quote.parts.push({ anchor: 'p-two', start: 0, exact: '**Second paragraph**', prefix: '', suffix: '' });
  const markdown = notebookMarkdown([record]);
  assert.match(markdown, /\*\*Saved quotation\*\*/);
  assert.match(markdown, /kissinger_thesis\.html\?quote=v1\.[^#]+#p-one/);
  assert.ok(markdown.includes(selected));
  assert.ok(!markdown.includes(record.excerpt));
  assert.ok(markdown.includes('\\<script\\>bad()\\</script\\>'));
  assert.ok(markdown.includes('\\*\\*Second paragraph\\*\\*'));
});

test('quotation identity and source selectors remain immutable when importing or editing a newer note', () => {
  const storage = memoryStorage(), original = quotation(); writeBookmark(storage, original);
  const moved = quotation(); moved.anchor = moved.quote.parts[0].anchor = 'different'; moved.updatedAt = 500;
  assert.equal(mergeNotebook(storage, [moved]).kept, 1);
  assert.equal(collectBookmarks(storage)[0].anchor, original.anchor);
  assert.throws(() => saveBookmark(storage, moved, original), error => error.code === 'bookmark-conflict');
  const changed = quotation(); changed.quote.parts[0].exact = 'Freedom';
  assert.equal(sameBookmarkVersion(original, changed), false);
  assert.throws(() => removeBookmark(storage, changed), error => error.code === 'bookmark-conflict');
  assert.equal(collectBookmarks(storage).length, 1);
});

test('Web Locks and version checks also protect competing edits to the same quotation', async () => {
  const storage = memoryStorage(), original = quotation(); writeBookmark(storage, original);
  let tail = Promise.resolve();
  const locks = { request(_name, action) {
    const operation = tail.then(action); tail = operation.catch(() => {}); return operation;
  } };
  const results = await Promise.allSettled([
    withNotebookLock(() => locks, () => saveBookmark(storage, { ...original, note: 'First tab', updatedAt: 200 }, original)),
    withNotebookLock(() => locks, () => saveBookmark(storage, { ...original, note: 'Losing draft', updatedAt: 201 }, original))
  ]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.equal(results[1].reason.code, 'bookmark-conflict');
  assert.equal(collectBookmarks(storage)[0].note, 'First tab');
});

function quotationDisk() {
  const values = new Map();
  let blocked = false;
  const disk = {
    getItem: key => values.get(key) ?? null,
    setItem(key, value) { if (blocked) throw Error('Quota exceeded'); values.set(key, value); },
    removeItem(key) { if (blocked) throw Error('Storage denied'); values.delete(key); },
    key: index => [...values.keys()][index] ?? null,
    get length() { return values.size; }
  };
  return {
    storage: createStorage(() => disk), values, block(value) { blocked = value; },
    external(record) { values.set(bookmarkKey(record), JSON.stringify({ format: 'kissinger-passage', version: record.quote ? 2 : 1, ...record })); }
  };
}

test('pending quotation conflicts use quotation identity without changing neighboring records', () => {
  const disk = quotationDisk(), first = quotation(), second = quotation('quote-000000000002');
  for (const record of [plain(), first, second]) writeBookmark(disk.storage, record);
  disk.block(true);
  const pending = { ...first, note: 'Pending first quotation', updatedAt: 200 };
  assert.equal(saveBookmark(disk.storage, pending, first), false);
  const other = { ...first, note: 'Other tab first quotation', updatedAt: 300 };
  disk.external(other);
  disk.block(false);
  const draft = { ...pending, note: 'Reviewed first quotation', updatedAt: 400 };
  assert.throws(() => saveBookmark(disk.storage, draft, pending),
    error => error.fromBackingStore && error.saved.quote.id === first.quote.id && error.saved.note === other.note);
  const before = new Map(collectBookmarks(disk.storage).map(record => [bookmarkKey(record), record]));
  assert.equal(before.get(bookmarkKey(first)).note, pending.note);
  assert.equal(before.get(bookmarkKey(second)).note, second.note);
  assert.equal(before.get(bookmarkKey(plain())).note, plain().note);
  assert.equal(mergeNotebook(disk.storage, [{ ...first, note: 'Backup first quotation', updatedAt: 1000 }]).conflicts, 1);
  assert.equal(saveBookmark(disk.storage, draft, other), true);
  const after = new Map(collectBookmarks(disk.storage).map(record => [bookmarkKey(record), record]));
  assert.equal(after.get(bookmarkKey(first)).note, draft.note);
  assert.equal(JSON.stringify(after.get(bookmarkKey(first)).quote), JSON.stringify(first.quote));
  assert.equal(after.get(bookmarkKey(second)).note, second.note);
  assert.equal(after.get(bookmarkKey(plain())).note, plain().note);
  assert.equal(JSON.parse(disk.values.get(bookmarkKey(first))).version, 2);
});

test('reviewing a hidden durable quotation never authorizes changing its source selectors', () => {
  const disk = quotationDisk(), original = quotation();
  writeBookmark(disk.storage, original);
  disk.block(true);
  const pending = { ...original, note: 'Pending quotation', updatedAt: 200 };
  saveBookmark(disk.storage, pending, original);
  const other = { ...original, note: 'Other tab quotation', updatedAt: 300 };
  disk.external(other);
  disk.block(false);
  const moved = quotation();
  moved.anchor = moved.quote.parts[0].anchor = 'another-passage';
  moved.updatedAt = 400;
  assert.throws(() => saveBookmark(disk.storage, moved, other),
    error => error.code === 'bookmark-conflict' && error.fromBackingStore && error.saved.anchor === original.anchor);
  assert.equal(collectBookmarks(disk.storage)[0].anchor, original.anchor);
  assert.equal(collectBookmarks(disk.storage)[0].note, pending.note);
  assert.equal(JSON.parse(disk.values.get(bookmarkKey(original))).note, other.note);
  assert.equal(disk.storage.useStored(bookmarkKey(original)), true);
  assert.equal(mergeNotebook(disk.storage, [moved]).kept, 1);
  assert.equal(collectBookmarks(disk.storage)[0].anchor, original.anchor);
});

test('a reviewed durable deletion can restore a session-only quotation under its original identity', () => {
  const disk = quotationDisk(), original = quotation();
  writeBookmark(disk.storage, original);
  disk.block(true);
  const pending = { ...original, note: 'Retained exact quotation', updatedAt: 200 };
  saveBookmark(disk.storage, pending, original);
  disk.values.delete(bookmarkKey(original));
  disk.block(false);
  assert.throws(() => saveBookmark(disk.storage, { ...pending, updatedAt: 300 }, pending),
    error => error.fromBackingStore && error.saved === null);
  assert.equal(collectBookmarks(disk.storage)[0].quote.id, original.quote.id);
  assert.equal(saveBookmark(disk.storage, { ...pending, updatedAt: 300 }, null), true);
  assert.equal(collectBookmarks(disk.storage)[0].quote.id, original.quote.id);
  assert.equal(quoteText(collectBookmarks(disk.storage)[0].quote), quoteText(original.quote));
});

test('shared selectors preserve separated imported segments and detect changed context', () => {
  const { sharedSelector, readSharedQuotation } = commonJS.exports;
  const contents = new Map([['p-one', 'One, two, three'], ['p-two', 'distant paragraph']]);
  const parts = [
    { anchor: 'p-one', start: 0, exact: 'One', prefix: '', suffix: ', two, three' },
    { anchor: 'p-one', start: 10, exact: 'three', prefix: 'One, two, ', suffix: '' },
    { anchor: 'p-two', start: 0, exact: 'distant', prefix: '', suffix: ' paragraph' },
  ];
  const reader = {
    contains: () => true,
    ownerDocument: { createTreeWalker() {
      const nodes = [...contents].map(([id, nodeValue]) => ({
        nodeValue, parentElement: { closest(selector) { return selector === 'p' ? { id } : null; } },
      }));
      return { nextNode: () => nodes.shift() };
    } },
  };
  const selector = sharedSelector(parts);
  assert.ok(selector.length < 100);
  assert.doesNotMatch(selector, /distant|three|p-two/);
  const read = value => readSharedQuotation(reader, value, 'p-one', 'p');
  assert.deepEqual(JSON.parse(JSON.stringify(read(selector).parts)), parts);
  assert.equal(read(selector + '.0-1'), null);
  assert.equal(read(selector.replace(/\.[^.]+$/, '.1-0-zzz')), null);
  contents.set('p-one', 'One, one, three');
  assert.equal(read(selector), null);
  const longest = Array.from({ length: 256 }, (_, i) => ({
    anchor: 'a'.repeat(249) + i, start: 10000000, exact: 'x', prefix: '', suffix: '',
  }));
  assert.ok(sharedSelector(longest).length < 6500);
});

test('scan evidence covers selected words, preserves holes, and rejects unsupported letters', () => {
  const { scanMatchesForSelection } = commonJS.exports;
  const text = 'One two three, four five six seven eight nine ten';
  const pages = [[233, 1, 4, 6, 8], [234, 8, 10]];
  function leaves(selection, source = text) {
    const start = source.indexOf(selection);
    assert.ok(start >= 0);
    return [...scanMatchesForSelection(pages, source, start, start + selection.length)];
  }
  assert.deepEqual(leaves('wo three,'), [233]);
  assert.deepEqual(leaves('three, four five six seven'), []);
  assert.deepEqual(leaves('eight nine'), [233, 234]);
  assert.deepEqual(leaves('nine ten'), [234]);
  assert.deepEqual(leaves(','), []);
  assert.deepEqual(leaves('two λόγος three', 'One two λόγος three, four'), []);
});

test('research citations retain duplicate printed labels, reject changed quotations, and expose alignment gaps', () => {
  const text = 'Before freedom after another sentence with enough words to cover a passage';
  const digest = value => {
    let hash = 0xcbf29ce484222325n;
    for (let i = 0; i < value.length; i++) hash = BigInt.asUintN(64, (hash ^ BigInt(value.charCodeAt(i))) * 0x100000001b3n);
    return hash.toString(36);
  };
  const blocks = new Map([['p-one', { text }], ['p-two', { text }]]);
  const labels = []; labels[233] = labels[234] = '228';
  const evidence = { scanUrl: 'https://archive.org/details/original', labels, passages: {
    'p-one': [digest(text.toLowerCase()), [233, 0, 3]],
    'p-two': [digest(text.toLowerCase()), [234, 0, 3]],
  } };
  const record = quotation();
  record.quote.parts[0].suffix = text.slice(14, 46);
  record.quote.parts.push({ ...record.quote.parts[0], anchor: 'p-two' });
  const { scanCitation, citationText } = commonJS.exports;
  const citation = scanCitation(record, evidence, id => blocks.get(id), true);
  assert.equal(citation.exact, true);
  assert.deepEqual(Array.from(citation.pages, page => page.leaf), [233, 234]);
  assert.deepEqual(Array.from(citation.pages, page => [page.leaf, page.passage]), [[233, 'p-one'], [234, 'p-two']],
    'Each scan comparison carries its own matched paragraph, not just the quotation start');
  const copy = citationText(record, citation);
  assert.match(copy, /Printed page 228 · scan leaf n233/);
  assert.match(copy, /Printed page 228 · scan leaf n234/);
  assert.match(copy, /kissinger_thesis\.html\?quote=v1\./);
  assert.ok(!copy.includes(record.note));
  assert.ok(!copy.includes(record.name));
  const markdown = notebookMarkdown([record], new Map([[bookmarkKey(record), citation]]));
  assert.match(markdown, /\/page\/n233\/mode\/1up/);
  assert.match(markdown, /\/page\/n234\/mode\/1up/);
  assert.ok(markdown.includes(record.note));
  assert.ok(markdown.includes('freedom'));

  const changed = scanCitation(record, evidence, id => blocks.get(id), false);
  assert.equal(changed.state, 'changed');
  assert.equal(changed.pages.length, 0);
  assert.match(notebookMarkdown([record], new Map([[bookmarkKey(record), changed]])), /could not be verified/);
  assert.ok(!citationText(record, changed).includes('/page/n'));
  const wholeRecord = { ...plain(), excerpt: text };
  const whole = scanCitation(wholeRecord, evidence, id => blocks.get(id), false);
  assert.equal(whole.exact, false);
  assert.equal(whole.pages[0].leaf, 233);
  assert.match(citationText(wholeRecord, whole), /paragraph can continue/);
  const oldPassage = { ...wholeRecord, excerpt: 'The earlier wording saved under this stable anchor.' };
  const oldEvidence = scanCitation(oldPassage, evidence, id => blocks.get(id), false);
  assert.equal(oldEvidence.state, 'changed');
  assert.equal(oldEvidence.pages.length, 0, 'Current paragraph evidence must not certify a different saved excerpt');
  assert.match(citationText(oldPassage, oldEvidence), /saved passage excerpt could not be verified/);
  assert.ok(!citationText(oldPassage, oldEvidence).includes('/page/n'));
  assert.equal(scanCitation({ ...wholeRecord, excerpt: '' }, evidence, id => blocks.get(id), false).state, 'matched',
    'Legacy name-only bookmarks may use current paragraph evidence');
  const gap = { ...record, quote: { ...record.quote, parts: [{ anchor: 'p-one', start: 0,
    exact: text, prefix: '', suffix: '' }] } };
  assert.equal(scanCitation(gap, evidence, id => blocks.get(id), true).exact, false);
  assert.equal(scanCitation({ ...record, documentId: 'summary' }, evidence, id => blocks.get(id), true), null);
  assert.equal(scanCitation(record, null, id => blocks.get(id), true).state, 'unavailable');
});

test('an Argument quotation covering words on two printed pages cites both scan leaves', async () => {
  const { scanMatchesForSelection, scanCitation, citationText } = commonJS.exports;
  const { renderMarkdown } = await import('../scripts/build-readers.mjs');
  const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
  const evidence = JSON.parse(read('kissinger_thesis.html').match(/id="reader-scan-evidence"[^>]*>(.*?)<\/script>/s)[1]);
  const passageTexts = new Map();
  renderMarkdown(read('docs/kissinger_thesis.md'), { pageConcordance: { passageTexts } });
  const anchor = 'p-897f5cb97b54';
  const text = passageTexts.get(anchor);
  const words = [...text.matchAll(/[A-Za-z0-9]+/g)];
  const start = words[60].index;
  const end = words[67].index;
  const part = { anchor, start, exact: text.slice(start, end), prefix: text.slice(start - 32, start),
    suffix: text.slice(end, end + 32) };
  const record = quotation();
  record.anchor = anchor;
  record.quote.parts = [part];
  const citation = scanCitation(record, evidence, () => ({ text }), true);
  assert.equal(citation.exact, true);
  assert.deepEqual(Array.from(citation.pages, page => page.leaf), [9, 10]);
  assert.match(citationText(record, citation), /Printed page 4 · scan leaf n9/);
  assert.match(citationText(record, citation), /Printed page 5 · scan leaf n10/);
  const markdown = notebookMarkdown([record], new Map([[bookmarkKey(record), citation]]));
  assert.match(markdown, /Printed page 4 · scan leaf n9/);
  assert.match(markdown, /Printed page 5 · scan leaf n10/);

  const prose = 'one two three four five';
  const matches = pages => [...scanMatchesForSelection(pages, prose, 0, prose.length)];
  assert.deepEqual(matches([[12, 4, 5], [10, 0, 2], [11, 2, 4]]), [10, 11, 12]);
  for (const pages of [
    [[10, 0, 2], [11, 3, 5]], [[10, 0, 3], [11, 2, 5]],
    [[10, 0, 2], [12, 2, 5]], [[11, 0, 2], [10, 2, 5]],
    [[10, 0, 2, 2, 5]], [[10, 0, 5], [11, 0, 5]],
  ]) assert.deepEqual(matches(pages), []);
});
