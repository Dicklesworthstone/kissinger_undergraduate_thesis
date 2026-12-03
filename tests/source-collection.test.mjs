import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const context = { module: { exports: {} }, TextEncoder };
vm.runInNewContext(await readFile(new URL('../assets/source-collection.js', import.meta.url), 'utf8'), context);
const api = context.module.exports;
const catalog = JSON.parse(await readFile(new URL('../sources.json', import.meta.url), 'utf8')).notes;

const clean = value => JSON.parse(JSON.stringify(value));
const note = label => ({ id: 'source-note-' + encodeURIComponent(label), label });
const notes = [note('alpha'), note('beta'), note('gamma')];
const prefix = api.PREFIX + '/edition/sources.html:';
const backup = notes => ({ format: api.FORMAT, version: 1, document: 'thesis', notes });
const record = (note, selected = true, updatedAt = 1000) => ({ version: 1, ...note, selected, updatedAt });
const key = note => prefix + encodeURIComponent(note.id);

function memory() {
  const values = new Map();
  return {
    values, blocked: false, writeBlocked: false,
    get length() { if (this.blocked) throw Error('Denied'); return values.size; },
    key(index) { if (this.blocked) throw Error('Denied'); return [...values.keys()][index] ?? null; },
    getItem(key) { if (this.blocked) throw Error('Denied'); return values.get(key) ?? null; },
    setItem(key, value) { if (this.blocked || this.writeBlocked) throw Error('Quota'); values.set(key, String(value)); },
  };
}
const create = (storage, options = {}) => api.createCollection({
  notes, prefix, storage: () => storage, now: () => 1000, ...options,
});

test('the real source identities can be curated independently of selection order and survive reopening', () => {
  const storage = memory(), collection = create(storage, { notes: catalog });
  assert.ok(catalog.length > 500);
  assert.deepEqual(clean(collection.information()), {
    readable: true, unreadable: 0, pending: 0, conflicts: 0, failure: '',
    selected: 0, available: 0, unavailable: 0,
  });
  const first = catalog[0], last = catalog.at(-1);
  collection.set(last.id, true);
  collection.set(first.id, true);
  assert.deepEqual(clean(collection.ids()), [first.id, last.id], 'Current publication order is stable');
  assert.equal(create(storage, { notes: catalog }).has(last.id), true);
  assert.equal(storage.length, 2);
  assert.deepEqual(clean(collection.entries()), [
    { id: first.id, label: first.label, available: true },
    { id: last.id, label: last.label, available: true },
  ]);
  collection.remove(first.id);
  collection.toggle(last.id);
  assert.equal(create(storage, { notes: catalog }).information().selected, 0);
  assert.equal(storage.length, 2, 'Removals retain per-note tombstones');
  assert.deepEqual(clean(collection.exportBackup().notes), []);
});

test('independent tabs add and remove notes without replacing unrelated selections', () => {
  const storage = memory(), left = create(storage), right = create(storage);
  left.set(notes[0].id, true);
  right.set(notes[1].id, true);
  left.refresh();
  assert.deepEqual(clean(left.ids()), notes.slice(0, 2).map(note => note.id));
  assert.deepEqual(clean(right.ids()), notes.slice(0, 2).map(note => note.id));
  right.remove(notes[0]);
  left.refresh();
  assert.deepEqual(clean(left.ids()), [notes[1].id]);
  left.set(notes[2].id, true);
  right.refresh();
  assert.deepEqual(clean(right.ids()), notes.slice(1).map(note => note.id));
});

test('bulk additions keep unrelated selections and explicitly restore pending removals', () => {
  const storage = memory(), collection = create(storage);
  collection.add([notes[0].id, notes[2].id]);
  storage.writeBlocked = true;
  collection.remove(notes[0]);
  const result = collection.add([notes[1].id, notes[0].id, notes[1].id]);
  assert.equal(result.selected, 3);
  assert.equal(result.pending, 1, 'Only the unsaved new identity remains pending');
  assert.deepEqual(clean(collection.ids()), notes.map(note => note.id));
  assert.deepEqual(clean(collection.exportBackup().notes), [notes[0], notes[1], notes[2]]);
  storage.writeBlocked = false;
  collection.retry();
  assert.deepEqual(clean(create(storage).ids()), notes.map(note => note.id));
  const before = [...storage.values];
  assert.throws(() => collection.add([notes[1].id, 'source-note-unlisted']), /valid source collection/);
  assert.throws(() => collection.add(notes[0].id), /valid source collection/);
  assert.deepEqual([...storage.values], before);
});

test('a bulk addition exceeding the record limit rejects every proposed selection', () => {
  const storage = memory();
  for (let index = 0; index < api.MAX_RECORDS - 1; index++) {
    const historical = note('historical-' + index);
    storage.setItem(key(historical), JSON.stringify(record(historical)));
  }
  const collection = create(storage), before = [...storage.values];
  assert.throws(() => collection.add([notes[0].id, notes[1].id]), /record limit/);
  assert.deepEqual([...storage.values], before);
  assert.deepEqual(clean(collection.ids()), []);
  assert.equal(collection.information().pending, 0);
  assert.equal(collection.information().selected, api.MAX_RECORDS - 1);
});

test('failed additions and removals remain in memory and in a portable membership backup', () => {
  const storage = memory(), collection = create(storage);
  collection.set(notes[0].id, true);
  storage.writeBlocked = true;
  collection.set(notes[1].id, true);
  const pending = collection.remove(notes[0]);
  assert.equal(pending.pending, 2);
  assert.ok(pending.failure);
  assert.deepEqual(clean(collection.ids()), [notes[1].id]);
  assert.deepEqual(clean(api.parseBackup(api.serializeBackup(collection.exportBackup()))), [notes[1]]);
  storage.writeBlocked = false;
  assert.equal(collection.retry().pending, 0);
  assert.deepEqual(clean(create(storage).ids()), [notes[1].id]);
});

test('retry preserves a newer opposite choice until the user explicitly keeps this tab', () => {
  for (const desired of [true, false]) {
    const storage = memory(), local = create(storage);
    if (!desired) local.set(notes[0].id, true);
    storage.writeBlocked = true;
    local.set(notes[0].id, desired);
    storage.writeBlocked = false;
    const other = create(storage, { now: () => 5000 });
    other.set(notes[0].id, desired);
    other.set(notes[0].id, !desired);
    const conflict = local.retry();
    assert.equal(conflict.pending, 1);
    assert.equal(conflict.conflicts, 1);
    assert.equal(local.has(notes[0].id), desired, 'The pending local choice stays visible');
    assert.equal(create(storage).has(notes[0].id), !desired, 'The other tab is not silently replaced');
    assert.equal(local.retry({ keepLocal: true }).pending, 0);
    assert.equal(create(storage).has(notes[0].id), desired);
    assert.ok(JSON.parse(storage.getItem(key(notes[0]))).updatedAt > 5000);
  }
});

test('matching durable choices settle pending changes without overwriting the other tab timestamp', () => {
  const storage = memory(), local = create(storage);
  storage.writeBlocked = true;
  local.set(notes[0].id, true);
  storage.writeBlocked = false;
  storage.setItem(key(notes[0]), JSON.stringify(record(notes[0], true, 9000)));
  assert.equal(local.retry().pending, 0);
  assert.equal(JSON.parse(storage.getItem(key(notes[0]))).updatedAt, 9000);
});

test('blocked reads retain existing memory and permit exportable additions until storage recovers', () => {
  const storage = memory(), collection = create(storage);
  collection.set(notes[0].id, true);
  storage.blocked = true;
  assert.equal(collection.refresh().readable, false);
  assert.equal(collection.has(notes[0].id), true);
  assert.equal(collection.set(notes[1].id, true).pending, 1);
  assert.deepEqual(clean(collection.exportBackup().notes), notes.slice(0, 2));
  storage.blocked = false;
  assert.equal(collection.retry().pending, 0);
  assert.deepEqual(clean(create(storage).ids()), notes.slice(0, 2).map(note => note.id));
  const denied = create(storage, { storage: () => { throw Error('Denied'); } });
  assert.equal(denied.set(notes[2].id, true).readable, false);
  assert.deepEqual(clean(denied.exportBackup().notes), [notes[2]]);
});

test('unavailable saved identities remain recoverable and removable without attaching to another note', () => {
  const storage = memory(), initial = create(storage);
  initial.set(notes[0].id, true);
  initial.set(notes[1].id, true);
  const changed = create(storage, { notes: [notes[1], notes[2]] });
  assert.equal(changed.information().unavailable, 1);
  assert.equal(changed.has(notes[0].id), false);
  assert.deepEqual(clean(changed.ids()), [notes[1].id]);
  assert.deepEqual(clean(changed.entries()), [
    { ...notes[1], available: true }, { ...notes[0], available: false },
  ]);
  const destination = create(memory(), { notes: [] });
  const imported = destination.importBackup(api.serializeBackup(changed.exportBackup()));
  assert.equal(imported.unavailableImported, 2);
  assert.equal(destination.entries().length, 2);
  destination.remove({ ...notes[0], available: false });
  assert.deepEqual(clean(destination.exportBackup().notes), [notes[1]]);
  destination.clear();
  assert.equal(destination.information().selected, 0);
});

test('imports merge additions, never clear existing membership, and preserve pending explicit removals', () => {
  const storage = memory(), collection = create(storage);
  collection.set(notes[0].id, true);
  assert.equal(collection.importBackup(backup([notes[1]])).imported, 1);
  assert.equal(collection.importBackup(backup([])).selected, 2);
  storage.writeBlocked = true;
  collection.remove(notes[1]);
  storage.writeBlocked = false;
  const imported = collection.importBackup(backup([notes[0], notes[1], notes[2]]));
  assert.equal(imported.imported, 1);
  assert.equal(imported.kept, 2);
  assert.equal(collection.has(notes[1].id), false);
  assert.equal(collection.information().pending, 1);
  assert.deepEqual(clean(collection.ids()), [notes[0].id, notes[2].id]);
  collection.retry();
  assert.deepEqual(clean(create(storage).ids()), [notes[0].id, notes[2].id]);
});

test('a whole malformed import is rejected before any local selection or storage mutation', () => {
  const storage = memory(), collection = create(storage);
  collection.set(notes[0].id, true);
  const before = [...storage.values], saved = clean(collection.entries());
  const invalid = [
    '{not JSON', { ...backup([notes[1]]), version: 2 },
    { ...backup([notes[1]]), document: 'another-thesis' },
    backup([notes[1], notes[1]]),
    backup([notes[1], { ...notes[2], label: 'a different note' }]),
    backup([notes[1], { id: 'source-note-%61lpha', label: 'alpha' }]),
    backup([notes[1], { id: '__proto__', label: 'alpha' }]),
    backup([notes[1], { id: 'source-note-bad', label: '\ud800' }]),
    backup([notes[1], { id: 'source-note-bad', label: 'bad\u0000label' }]),
  ];
  for (const value of invalid) {
    assert.throws(() => collection.importBackup(value), /valid source collection/);
    assert.deepEqual([...storage.values], before);
    assert.deepEqual(clean(collection.entries()), saved);
  }
});

test('research packet imports validate their collection wrapper and import membership only', () => {
  const storage = memory(), collection = create(storage);
  const packet = { format: 'kissinger-source-research-packet', version: 1, document: 'thesis',
    notes: [{ text: 'Full research text is not personal storage' }], collection: backup([notes[0], notes[1]]) };
  assert.equal(collection.importBackup(JSON.stringify(packet)).imported, 2);
  const raw = [...storage.values.values()].join('');
  assert.equal(raw.includes('research text'), false);
  assert.equal(raw.includes('"available"'), false);
  const before = [...storage.values];
  for (const changed of [
    { ...packet, version: 2 }, { ...packet, document: 'outline' },
    { ...packet, collection: null }, { ...packet, collection: { ...packet.collection, version: 2 } },
    { ...packet, collection: backup([notes[2], { id: notes[0].id, label: 'Wrong label' }]) },
    { format: packet.format, version: 1, document: 'thesis', notes: packet.notes },
    { ...packet, format: 'other-research-packet' },
  ]) assert.throws(() => collection.importBackup(changed), /valid source collection/);
  assert.deepEqual([...storage.values], before);
});

test('damaged, future and mismatched storage entries stay untouched while valid notes can still save', () => {
  const storage = memory();
  const damaged = JSON.stringify({ ...record(notes[0]), version: 99 });
  storage.setItem(key(notes[0]), damaged);
  storage.setItem(key(notes[1]), JSON.stringify(record(notes[2])));
  const collection = create(storage);
  assert.equal(collection.information().unreadable, 2);
  assert.equal(collection.has(notes[0].id), false);
  const imported = collection.importBackup(backup([notes[0], notes[2]]));
  assert.equal(imported.pending, 1);
  assert.equal(collection.has(notes[0].id), true, 'The requested choice remains in memory');
  assert.equal(create(storage).has(notes[2].id), true, 'An unreadable first item does not starve later items');
  assert.equal(storage.getItem(key(notes[0])), damaged);
  assert.equal(collection.retry({ keepLocal: true }).pending, 1);
  assert.equal(storage.getItem(key(notes[0])), damaged);
});

test('publication scopes, unrelated storage and encoded original labels remain separate', () => {
  const special = note('Café 雪 / 100%');
  const storage = memory();
  storage.setItem('reader:bookmark:thesis:private', 'Unrelated personal notes');
  const left = create(storage, { notes: [special] });
  const right = create(storage, { notes: [special], prefix: api.PREFIX + '/other/sources.html:' });
  left.set(special.id, true);
  assert.equal(right.has(special.id), false);
  right.set(special.id, true);
  left.clear();
  right.refresh();
  assert.equal(right.has(special.id), true);
  assert.equal(storage.getItem('reader:bookmark:thesis:private'), 'Unrelated personal notes');
  const exported = api.serializeBackup(right.exportBackup());
  assert.deepEqual(clean(api.parseBackup(exported)), [special]);
});

test('a failed clear remains explicit unselected membership through refresh and retry', () => {
  const storage = memory(), collection = create(storage);
  collection.importBackup(backup(notes));
  storage.writeBlocked = true;
  assert.equal(collection.clear().pending, notes.length);
  collection.refresh();
  assert.equal(collection.information().selected, 0);
  assert.deepEqual(clean(collection.exportBackup().notes), []);
  assert.equal(create(storage).information().selected, notes.length);
  storage.writeBlocked = false;
  assert.equal(collection.retry().pending, 0);
  assert.equal(create(storage).information().selected, 0);
});

test('invalid catalog identities and record clocks cannot write a different source identity', () => {
  const storage = memory();
  assert.throws(() => create(storage, { notes: [notes[0], notes[0]] }), /valid source collection/);
  assert.throws(() => create(storage, { notes: [{ ...notes[0], label: notes[1].label }] }), /valid source collection/);
  const collection = create(storage);
  assert.throws(() => collection.set('source-note-unlisted', true), /valid source collection/);
  assert.throws(() => collection.set(notes[0].id, 'yes'), /valid source collection/);
  for (const updatedAt of [-1, Infinity, NaN, 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => api.validateRecord(record(notes[0], true, updatedAt)), /valid source collection/);
  }
  const invalidClock = create(storage, { now: () => Number.MAX_SAFE_INTEGER });
  assert.throws(() => invalidClock.set(notes[0].id, true), /valid source collection/);
  assert.equal(storage.length, 0);
});

test('UTF-8 and merged backup limits reject oversized membership before any partial import', () => {
  const large = Array.from({ length: 900 }, (_, index) => note(String(index) + '漢'.repeat(500)));
  const oversized = backup(large);
  const compact = JSON.stringify(oversized);
  assert.ok(compact.length < api.MAX_FILE_SIZE);
  assert.ok(Buffer.byteLength(compact, 'utf8') > api.MAX_FILE_SIZE);
  assert.throws(() => api.parseBackup(compact), /valid source collection/);
  assert.throws(() => api.serializeBackup(oversized), /5 MB/);
  const left = api.serializeBackup(backup(large.slice(0, 450)));
  const right = api.serializeBackup(backup(large.slice(450)));
  const storage = memory(), collection = create(storage);
  collection.importBackup(left);
  const before = [...storage.values], original = clean(collection.exportBackup().notes);
  assert.throws(() => collection.importBackup(right), /5 MB/);
  assert.deepEqual([...storage.values], before);
  assert.deepEqual(clean(collection.exportBackup().notes), original);
  const current = create(storage, { notes: large });
  assert.throws(() => current.add(large.slice(450).map(note => note.id)), /5 MB/);
  assert.deepEqual([...storage.values], before);
  assert.deepEqual(clean(current.exportBackup().notes), original);
  assert.equal(current.information().pending, 0);
});
