import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const context = { module: { exports: {} }, TextEncoder };
vm.runInNewContext(await readFile(new URL('../assets/study-progress.js', import.meta.url), 'utf8'), context);
const api = context.module.exports;
const catalog = JSON.parse(await readFile(new URL('../study-guide.json', import.meta.url), 'utf8'));
const questions = catalog.entries.filter(entry => entry.type === 'question').map(entry => ({
  questionId: decodeURIComponent(entry.source.split('#')[1]), prompt: entry.prompt,
}));
const prefix = 'kissinger:study-progress:v1:/edition/study-guide.html:';
const clean = value => JSON.parse(JSON.stringify(value));
const record = (question, state, updatedAt = 1000) => ({ ...question, version: 1, state, updatedAt });
const backup = records => ({ format: api.FORMAT, version: 1, records });

function memory() {
  const values = new Map();
  return {
    values, blocked: false, writeBlocked: false,
    get length() { if (this.blocked) throw new Error('Denied'); return values.size; },
    key(index) { if (this.blocked) throw new Error('Denied'); return [...values.keys()][index] ?? null; },
    getItem(key) { if (this.blocked) throw new Error('Denied'); return values.get(key) ?? null; },
    setItem(key, value) { if (this.blocked || this.writeBlocked) throw new Error('Quota'); values.set(key, String(value)); },
  };
}
const key = question => prefix + api.identity(question);
const create = (storage, extra = {}) => api.createStore({ prefix, storage: () => storage, questions, now: () => 1000, ...extra });

test('all 448 identities start unreviewed; explicit marks, resets and filtered counts survive reopening', () => {
  const storage = memory(), store = create(storage);
  assert.equal(questions.length, 448);
  assert.deepEqual(clean(store.counts()), { total: 448, unreviewed: 448, review: 0, understood: 0 });
  store.mark(questions[0], 'review');
  store.mark(questions[447], 'understood');
  assert.equal(storage.length, 2);
  assert.equal(create(storage).state(questions[447]), 'understood');
  assert.deepEqual(clean(store.counts([questions[0], questions[447]])), { total: 2, unreviewed: 0, review: 1, understood: 1 });
  assert.equal(questions.filter(question => api.matches(store.state(question), 'unfinished')).length, 447);
  assert.equal(questions.filter(question => api.matches(store.state(question), 'review')).length, 1);
  const older = store.exportBackup();
  store.mark(questions[447], 'unreviewed');
  store.importBackup(older);
  assert.equal(store.state(questions[447]), 'unreviewed', 'Reset records must prevent old backups resurrecting completion');
  assert.equal(create(storage).state(questions[447]), 'unreviewed');
});

test('a different or renumbered prompt never inherits completion, and old versions remain portable', () => {
  const storage = memory();
  const changed = { ...questions[0], prompt: questions[0].prompt + ' Revised.' };
  const store = create(storage);
  store.mark(questions[0], 'understood');
  const next = create(storage, { questions: [changed] });
  assert.equal(next.state(changed), 'unreviewed');
  assert.equal(next.information().unavailable, 1);
  next.mark(changed, 'review');
  assert.equal(next.exportBackup().records.length, 2);
  assert.equal(create(storage).state(questions[0]), 'understood');
  const destination = create(memory(), { questions: [changed] });
  destination.importBackup(api.serializeBackup(next.exportBackup()));
  assert.equal(destination.state(changed), 'review');
  assert.equal(destination.information().unavailable, 1);
});

test('independent tabs mark different questions without replacing each other and refresh the current assessment', () => {
  const storage = memory(), left = create(storage), right = create(storage);
  left.mark(questions[0], 'understood');
  right.mark(questions[1], 'review');
  left.refresh();
  assert.equal(left.state(questions[1]), 'review');
  assert.equal(right.state(questions[0]), 'understood');
  right.mark(questions[0], 'unreviewed');
  left.refresh();
  assert.equal(left.state(questions[0]), 'unreviewed');
  assert.equal(left.counts().review, 1);
  assert.equal(storage.length, 2);
});

test('failed writes remain in memory and in valid backups; recovering storage does not silently replace another choice', () => {
  const storage = memory(), local = create(storage);
  storage.writeBlocked = true;
  const failed = local.mark(questions[0], 'review');
  assert.equal(failed.pending, 1);
  assert.equal(local.state(questions[0]), 'review');
  assert.equal(storage.length, 0);
  assert.equal(api.parseBackup(api.serializeBackup(local.exportBackup()))[0].state, 'review');
  storage.writeBlocked = false;
  const other = create(storage, { now: () => 5000 });
  other.mark(questions[0], 'understood');
  const conflicted = local.retry();
  assert.equal(conflicted.pending, 1);
  assert.equal(conflicted.conflicts, 1);
  assert.equal(create(storage).state(questions[0]), 'understood');
  assert.equal(local.state(questions[0]), 'review', 'The active unsaved choice stays visible');
  const saved = local.retry({ keepLocal: true });
  assert.equal(saved.pending, 0);
  assert.equal(create(storage).state(questions[0]), 'review');
  assert.ok(JSON.parse(storage.getItem(key(questions[0]))).updatedAt > 5000);
});

test('a new explicit mark advances beyond both pending and durable clocks, including identical durable states', () => {
  for (const sameState of [false, true]) {
    const storage = memory(), local = create(storage);
    storage.writeBlocked = true;
    local.mark(questions[0], 'review');
    storage.writeBlocked = false;
    const durable = record(questions[0], sameState ? 'review' : 'understood', 5000);
    storage.setItem(key(questions[0]), JSON.stringify(durable));
    if (sameState) local.retry(); else local.mark(questions[0], 'unreviewed');
    const saved = JSON.parse(storage.getItem(key(questions[0])));
    assert.ok(saved.updatedAt > 5000, 'Saving must not move the durable record timestamp backwards');
    local.importBackup(backup([durable]));
    assert.equal(local.state(questions[0]), sameState ? 'review' : 'unreviewed');
  }
});

test('blocked reads retain existing memory and exportable new choices until an explicit save succeeds', () => {
  const storage = memory(), store = create(storage);
  store.mark(questions[0], 'understood');
  storage.blocked = true;
  assert.equal(store.refresh().readable, false);
  assert.equal(store.state(questions[0]), 'understood');
  assert.equal(store.mark(questions[1], 'review').pending, 1);
  assert.equal(store.exportBackup().records.length, 2);
  storage.blocked = false;
  assert.equal(store.retry().pending, 0);
  assert.equal(create(storage).counts().review, 1);
  const unavailable = api.createStore({ prefix, questions, storage: () => { throw new Error('Denied'); } });
  assert.equal(unavailable.mark(questions[2], 'understood').readable, false);
  assert.equal(unavailable.exportBackup().records.length, 1);
});

test('malformed or future records are left untouched and do not block saving a different question', () => {
  const storage = memory();
  const raw = JSON.stringify({ ...record(questions[0], 'understood'), version: 99 });
  storage.setItem(key(questions[0]), raw);
  const store = create(storage);
  assert.equal(store.information().unreadable, 1);
  assert.equal(store.state(questions[0]), 'unreviewed');
  assert.equal(store.mark(questions[0], 'review').pending, 1);
  assert.equal(storage.getItem(key(questions[0])), raw);
  store.mark(questions[1], 'understood');
  assert.equal(create(storage).state(questions[1]), 'understood');
  assert.equal(store.information().pending, 1);
});

test('a malformed saved record cannot starve later valid records in the same import or retry batch', () => {
  const storage = memory();
  const malformed = '{a damaged saved record';
  storage.setItem(key(questions[0]), malformed);
  const store = create(storage);
  const imported = store.importBackup(backup([
    record(questions[0], 'review'), record(questions[1], 'understood'),
  ]));
  assert.equal(imported.pending, 1);
  assert.equal(storage.getItem(key(questions[0])), malformed);
  assert.equal(create(storage).state(questions[1]), 'understood');
  storage.writeBlocked = true;
  store.mark(questions[2], 'review');
  storage.writeBlocked = false;
  assert.equal(store.retry().pending, 1);
  assert.equal(create(storage).state(questions[2]), 'review');
  assert.equal(storage.getItem(key(questions[0])), malformed);
});

test('imports validate the whole file before writes and retain newer, equal, and unsaved local choices', () => {
  const storage = memory(), store = create(storage);
  store.mark(questions[0], 'review');
  const valid = record(questions[1], 'understood', 2000);
  const before = [...storage.values];
  for (const value of [
    { ...backup([valid]), version: 2 }, backup([valid, valid]),
    backup([valid, { ...valid, state: 'automatically-correct' }]),
    backup([valid, { ...valid, questionId: '__proto__' }]),
    backup([valid, { ...valid, updatedAt: -1 }]), '{broken',
  ]) assert.throws(() => store.importBackup(value), /valid question-progress backup/);
  assert.deepEqual([...storage.values], before);
  storage.writeBlocked = true;
  store.mark(questions[2], 'review');
  storage.writeBlocked = false;
  const result = store.importBackup(backup([
    record(questions[0], 'understood', 1000), valid, record(questions[2], 'understood', 9000),
  ]));
  assert.equal(result.imported, 1);
  assert.equal(result.kept, 2);
  assert.equal(store.state(questions[0]), 'review');
  assert.equal(store.state(questions[1]), 'understood');
  assert.equal(store.state(questions[2]), 'review');
  assert.equal(store.information().pending, 1);
});

test('an import delayed by unavailable storage cannot replace a newer durable record on retry', () => {
  const storage = memory();
  storage.blocked = true;
  const store = create(storage);
  store.importBackup(backup([record(questions[0], 'review', 1000)]));
  storage.blocked = false;
  storage.setItem(key(questions[0]), JSON.stringify(record(questions[0], 'unreviewed', 9000)));
  assert.equal(store.retry({ keepLocal: true }).pending, 0);
  assert.equal(store.state(questions[0]), 'unreviewed');
});

test('UTF-8 file sizes include formatting and round-trip valid non-ASCII progress while rejecting oversized merges atomically', () => {
  const records = Array.from({ length: 75 }, (_, index) => record({ questionId: 'question-' + index, prompt: '漢'.repeat(10000) }, 'review'));
  const compact = JSON.stringify(backup(records));
  assert.ok(compact.length < api.MAX_FILE_SIZE);
  assert.ok(Buffer.byteLength(compact, 'utf8') > api.MAX_FILE_SIZE);
  assert.throws(() => api.parseBackup(compact), /valid question-progress backup/);
  assert.throws(() => api.serializeBackup(backup(records)), /2 MB/);
  const withinLimit = api.serializeBackup(backup(records.slice(0, 50)));
  assert.ok(Buffer.byteLength(withinLimit, 'utf8') < api.MAX_FILE_SIZE);
  assert.equal(api.parseBackup(withinLimit).length, 50);
  const storage = memory(), store = create(storage);
  store.importBackup(withinLimit);
  const saved = [...storage.values];
  assert.throws(() => store.importBackup(backup(records.slice(50))), /2 MB/);
  assert.deepEqual([...storage.values], saved);
  assert.equal(api.parseBackup(api.serializeBackup(store.exportBackup())).length, 50);
});

test('spaced review advances only after a due recall, resets after a lapse and preserves dates in backups', () => {
  const day = 86400000, repeat = 600000;
  const storage = memory(), [question] = questions;
  let time = Date.UTC(2026, 0, 1, 12);
  const clock = { now: () => time };
  let store = create(storage, clock);
  assert.equal(store.dueAt(question), null);
  store.mark(question, 'review');
  assert.equal(store.dueAt(question), time + repeat);
  time += repeat;
  for (const days of [1, 3, 7, 14, 30, 60, 120, 120]) {
    store.mark(question, 'understood');
    const date = time + days * day;
    assert.equal(store.dueAt(question), date);
    time = date - 1;
    store.mark(question, 'understood');
    assert.equal(store.dueAt(question), date, 'An early mark must not postpone or accelerate a review');
    const restored = create(memory(), clock);
    restored.importBackup(api.serializeBackup(store.exportBackup()));
    store = restored;
    assert.equal(store.dueAt(question), date, 'A new device retains the actual due time');
    time = date;
  }
  store.mark(question, 'review');
  assert.equal(store.dueAt(question), time + repeat);
  time += repeat;
  store.mark(question, 'understood');
  assert.equal(store.dueAt(question), time + day);
  const beforeReset = store.exportBackup();
  store.mark(question, 'unreviewed');
  store.importBackup(beforeReset);
  assert.equal(store.dueAt(question), null);
});

test('legacy marks start at the first interval and malformed schedules reject an entire import', () => {
  const storage = memory(), store = create(storage);
  store.importBackup(backup([record(questions[0], 'understood'), record(questions[1], 'review')]));
  assert.equal(store.dueAt(questions[0]), 1000 + 86400000);
  assert.equal(store.dueAt(questions[1]), 1000 + 600000);
  const other = { ...questions[0], prompt: 'A different edition.' };
  assert.equal(store.dueAt(other), null);
  const before = [...storage.values];
  const scheduled = { ...record(questions[3], 'understood'), reviewedAt: 900, reviewStep: 2 };
  for (const change of [
    { reviewStep: -1 }, { reviewStep: 1.5 }, { reviewStep: 8 }, { reviewStep: 0 },
    { state: 'review' }, { state: 'unreviewed' }, { reviewedAt: 1001 }, { reviewedAt: null },
    { reviewStep: undefined }, { reviewedAt: undefined },
  ]) {
    const incoming = backup([record(questions[2], 'review'), { ...scheduled, ...change }]);
    assert.throws(() => store.importBackup(JSON.stringify(incoming)), /valid question-progress backup/);
    assert.deepEqual([...storage.values], before);
  }
});

test('a blocked review retains its original due time and a concurrent schedule needs explicit resolution', () => {
  const storage = memory(), [question] = questions;
  let time = 1000;
  const clock = { now: () => time };
  const first = create(storage, clock);
  first.mark(question, 'understood');
  time += 86400000;
  storage.writeBlocked = true;
  first.mark(question, 'understood');
  const date = first.dueAt(question);
  assert.equal(date, time + 3 * 86400000);
  storage.writeBlocked = false;
  time += 60000;
  const second = create(storage, clock);
  second.mark(question, 'understood');
  assert.equal(first.retry().conflicts, 1);
  assert.equal(create(storage, clock).dueAt(question), date + 60000);
  assert.equal(first.retry({ keepLocal: true }).pending, 0);
  assert.equal(create(storage, clock).dueAt(question), date);
});
