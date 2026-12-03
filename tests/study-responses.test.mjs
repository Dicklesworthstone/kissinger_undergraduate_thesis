import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { module: { exports: {} }, TextEncoder };
vm.runInNewContext(readFileSync(new URL('../assets/study-responses.js', import.meta.url), 'utf8'), context);
const api = context.module.exports;
const catalog = JSON.parse(readFileSync(new URL('../study-guide.json', import.meta.url), 'utf8'));
const questions = catalog.entries.filter(entry => entry.type === 'question').map(entry => ({
  questionId: decodeURIComponent(entry.source.split('#')[1]),
  answerId: decodeURIComponent(entry.answer.split('#')[1]), title: entry.title, prompt: entry.prompt,
}));

const prefix = 'kissinger:study-responses:v1:/edition/study-guide.html:';
const clean = value => JSON.parse(JSON.stringify(value));
const backup = records => ({ format: api.FORMAT, version: 1, records });
const makeRecord = (question, response, updatedAt = 1000) => ({
  version: 1, ...api.details(question), response, updatedAt,
});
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
function write(store, question, response) {
  store.edit(question, response, store.view(question).baseline);
  return store.save(question);
}

test('every actual study question can keep its own writing and reopen it without changing review records', () => {
  const storage = memory(), store = create(storage);
  storage.values.set('kissinger:study-progress:v1:untouched', 'review choice');
  assert.equal(questions.length, 448);
  for (const question of questions) assert.equal(store.view(question).response, '');
  const writing = 'My interpretation of freedom.\n\nAn independent second paragraph — 雪.';
  write(store, questions[0], writing);
  write(store, questions[447], 'My final response.');
  assert.equal(create(storage).view(questions[0]).response, writing);
  assert.equal(create(storage).view(questions[447]).response, 'My final response.');
  assert.equal(storage.values.get('kissinger:study-progress:v1:untouched'), 'review choice');
  assert.equal(store.information().written, 2);
  const records = api.parseBackup(api.serializeBackup(store.exportBackup()));
  assert.equal(records.length, 2);
  assert.equal(records.find(record => record.questionId === questions[0].questionId).response, writing);
  assert.equal(records[0].source, api.SUMMARY + '#' + records[0].questionId);
  assert.equal(records[0].answer, api.SUMMARY + '#' + records[0].answerId);
});

test('changed prompts and removed questions keep their original responses recoverable without rebinding', () => {
  const storage = memory(), original = create(storage);
  write(original, questions[0], 'Response to the original wording.');
  const changed = { ...questions[0], prompt: questions[0].prompt + ' A revised question.' };
  const updated = create(storage, { questions: [changed] });
  assert.equal(updated.view(changed).response, '');
  assert.equal(updated.information().unavailable, 1);
  write(updated, changed, 'Response to the revised wording.');
  const records = updated.exportBackup().records;
  assert.equal(records.length, 2);
  assert.equal(records.find(record => record.prompt === questions[0].prompt).response, 'Response to the original wording.');
  const restored = create(memory(), { questions: [changed] });
  restored.importBackup(api.serializeBackup(updated.exportBackup()));
  assert.equal(restored.view(changed).response, 'Response to the revised wording.');
  assert.equal(restored.information().unavailable, 1);
  assert.match(restored.exportMarkdown(), /Saved question wording is no longer/);
  assert.match(restored.exportMarkdown(), /Response to the original wording/);
});

test('storage failures keep complete drafts across question navigation, backups and retry', () => {
  const storage = memory(), store = create(storage);
  storage.writeBlocked = true;
  write(store, questions[0], 'Unsaved writing from the first question.');
  write(store, questions[1], 'Unsaved writing from the second question.');
  assert.equal(store.view(questions[0]).response, 'Unsaved writing from the first question.');
  assert.equal(store.information().pending, 2);
  assert.equal(api.parseBackup(api.serializeBackup(store.exportBackup())).length, 2);
  assert.match(store.exportMarkdown(), /Unsaved writing from the second question/);
  storage.writeBlocked = false;
  assert.equal(store.retry().pending, 0);
  assert.equal(create(storage).view(questions[0]).response, 'Unsaved writing from the first question.');
});

test('a tab that loses access retains its snapshot and cannot overwrite a later saved response on retry', () => {
  const storage = memory(), local = create(storage);
  write(local, questions[0], 'Original saved answer.');
  const baseline = local.view(questions[0]).baseline;
  storage.blocked = true;
  local.refresh();
  assert.equal(local.view(questions[0]).response, 'Original saved answer.');
  local.edit(questions[0], 'Draft while storage was blocked.', baseline);
  local.save(questions[0]);
  assert.equal(local.information().readable, false);
  storage.blocked = false;
  const remote = create(storage, { now: () => 5000 });
  write(remote, questions[0], 'A newer answer from another tab.');
  local.retry();
  assert.equal(local.view(questions[0]).response, 'Draft while storage was blocked.');
  assert.equal(local.view(questions[0]).conflict, true);
  assert.equal(create(storage).view(questions[0]).response, 'A newer answer from another tab.');
});

test('same-question conflicts require an explicit choice, including a write before its storage event arrives', () => {
  const storage = memory(), left = create(storage), right = create(storage, { now: () => 5000 });
  const shown = left.view(questions[0]).baseline;
  write(right, questions[0], 'Saved elsewhere.');
  left.edit(questions[0], 'My current draft.', shown);
  left.save(questions[0]);
  assert.equal(left.view(questions[0]).conflict, true);
  assert.equal(left.view(questions[0]).saved.response, 'Saved elsewhere.');
  assert.equal(create(storage).view(questions[0]).response, 'Saved elsewhere.');
  left.useSaved(questions[0]);
  assert.equal(left.view(questions[0]).response, 'Saved elsewhere.');
  assert.equal(left.information().pending, 0);

  left.edit(questions[0], 'Keep this deliberate replacement.', left.view(questions[0]).baseline);
  write(right, questions[0], 'A second outside change.');
  left.save(questions[0]);
  assert.equal(left.view(questions[0]).conflict, true);
  left.save(questions[0], { keepLocal: true });
  assert.equal(create(storage).view(questions[0]).response, 'Keep this deliberate replacement.');
  assert.equal(left.information().pending, 0);
  assert.ok(left.exportBackup().records[0].updatedAt > right.exportBackup().records[0].updatedAt);
});

test('cleared responses remain reset records so older backups cannot resurrect deleted writing', () => {
  const storage = memory(), store = create(storage);
  write(store, questions[0], 'Older response.');
  const old = store.exportBackup();
  write(store, questions[0], '');
  assert.equal(store.information().written, 0);
  assert.equal(store.exportBackup().records.length, 1);
  assert.equal(store.importBackup(old).kept, 1);
  assert.equal(create(storage).view(questions[0]).response, '');
});

test('imports validate the full file before mutation and preserve newer or pending local writing', () => {
  const storage = memory(), store = create(storage);
  write(store, questions[0], 'Saved locally.');
  store.edit(questions[1], 'Actively edited here.', null);
  const invalidRecord = { ...makeRecord(questions[2], 'Invalid URL'), answer: 'https://elsewhere.invalid/' };
  const before = JSON.stringify([...storage.values]);
  assert.throws(() => store.importBackup(backup([makeRecord(questions[3], 'Valid'), invalidRecord])), /valid/);
  assert.equal(JSON.stringify([...storage.values]), before);
  assert.throws(() => store.importBackup(backup([makeRecord(questions[2], 'One'), makeRecord(questions[2], 'Two')])), /valid/);
  const result = store.importBackup(backup([
    makeRecord(questions[0], 'An older imported response.', 1),
    makeRecord(questions[1], 'A future import cannot replace active writing.', 9000),
    makeRecord(questions[2], 'A new imported response.', 9000),
  ]));
  assert.equal(result.imported, 1);
  assert.equal(result.kept, 2);
  assert.equal(store.view(questions[0]).response, 'Saved locally.');
  assert.equal(store.view(questions[1]).response, 'Actively edited here.');
  assert.equal(create(storage).view(questions[2]).response, 'A new imported response.');
});

test('an unreadable saved identity is preserved while independent responses can still save', () => {
  const storage = memory();
  storage.values.set(key(questions[0]), '{incomplete');
  const store = create(storage);
  assert.equal(store.information().unreadable, 1);
  write(store, questions[0], 'A recoverable local draft.');
  store.save(questions[0], { keepLocal: true });
  assert.equal(storage.values.get(key(questions[0])), '{incomplete');
  assert.equal(store.information().pending, 1);
  write(store, questions[1], 'Independent response.');
  assert.equal(create(storage).view(questions[1]).response, 'Independent response.');
  assert.match(store.exportMarkdown(), /A recoverable local draft/);
});

test('over-limit drafts remain complete in the editor and Markdown without creating an unrestorable backup', () => {
  const storage = memory(), store = create(storage);
  const full = '雪'.repeat(api.MAX_RESPONSE + 1);
  write(store, questions[0], full);
  assert.equal(store.view(questions[0]).response, full);
  assert.equal(storage.length, 0);
  assert.equal(store.information().pending, 1);
  assert.throws(() => store.exportBackup(), /20,000/);
  assert.ok(store.exportMarkdown().includes(full));
  write(store, questions[1], 'An independent short response.');
  assert.equal(create(storage).view(questions[1]).response, 'An independent short response.');
});

test('UTF-8 backup limits, fixed source links and literal Markdown exports preserve private writing', () => {
  const big = backup(questions.slice(0, 90).map(question => makeRecord(question, '雪'.repeat(api.MAX_RESPONSE))));
  assert.throws(() => api.serializeBackup(big), /5 MB/);
  for (const change of [
    { questionId: '__proto__' }, { answerId: 'javascript:alert(1)' }, { source: 'https://outside.invalid/' },
    { response: 123 }, { updatedAt: -1 }, { updatedAt: Number.MAX_SAFE_INTEGER }, { version: 2 },
  ]) assert.throws(() => api.validateRecord({ ...makeRecord(questions[0], 'Original'), ...change }), /valid/);
  const store = create(memory());
  const tick = String.fromCharCode(96);
  const writing = '<script>private()</script>\n' + tick.repeat(4) + '\nMy private name & notes';
  write(store, questions[0], writing);
  const text = store.exportMarkdown();
  assert.ok(text.includes(tick.repeat(5) + 'text\n' + writing + '\n' + tick.repeat(5)));
  assert.ok(text.includes(api.CANONICAL + api.SUMMARY + '#' + questions[0].questionId));
  assert.ok(text.includes(api.CANONICAL + api.SUMMARY + '#' + questions[0].answerId));
  const urls = text.match(/https:\/\/[^\s)]+/gu);
  assert.ok(urls.every(url => !url.includes('private')));
});

