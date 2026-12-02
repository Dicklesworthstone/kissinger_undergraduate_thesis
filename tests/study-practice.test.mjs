import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const context = { module: { exports: {} } };
const source = await readFile(new URL('../assets/study-guide.js', import.meta.url), 'utf8');
vm.runInNewContext(source, context);
const { verifiedPracticeAnswer } = context.module.exports;
const expected = { questionId: 'question-4', title: 'Question 4', prompt: 'How does Kant explain freedom?', answerId: 'answer-4' };
const supplied = { ...expected, nextHeadingId: 'answer-4', answerTitle: 'Answer', questionLevel: 2, answerLevel: 3,
  blocks: ['The first complete paragraph.', 'The second complete paragraph, including <literal markup> as text.'] };

test('practice accepts the original complete answer only after checking the exact question association', () => {
  assert.deepEqual(verifiedPracticeAnswer(expected, supplied), supplied.blocks);
  const text = 'A long generated answer. '.repeat(5000);
  assert.equal(verifiedPracticeAnswer(expected, { ...supplied, blocks: [text] })[0], text);
  assert.deepEqual(verifiedPracticeAnswer(expected, { ...supplied, prompt: '  How does Kant\nexplain freedom?  ' }), supplied.blocks);
});

test('an older summary with changed prompts, shifted answers, or another heading cannot answer the current card', () => {
  for (const change of [
    { questionId: 'question-5' }, { title: 'Question 5' }, { prompt: 'How does Toynbee explain freedom?' },
    { answerId: 'answer-5' }, { nextHeadingId: 'question-5' }, { nextHeadingId: 'answer-3' },
    { answerTitle: 'Another question' }, { answerLevel: 2 }, { questionLevel: undefined },
  ]) assert.throws(() => verifiedPracticeAnswer(expected, { ...supplied, ...change }), /does not match this question/);
  assert.throws(() => verifiedPracticeAnswer(expected, null), /does not match this question/);
});

test('an empty or malformed answer remains a retryable absence instead of a fabricated answer', () => {
  for (const blocks of [undefined, [], ['  '], [{ html: '<p>A fabricated answer</p>' }], ['Valid', null]]) {
    assert.throws(() => verifiedPracticeAnswer(expected, { ...supplied, blocks }), /unavailable/);
  }
});

const liveExpected = { ...expected,
  source: new URL('https://edition.example/thesis/summary.html#question-4'),
  answer: new URL('https://edition.example/thesis/summary.html#answer-4') };

function summaryDocument(text) {
  const reader = {};
  const body = { tagName: 'P', textContent: text, matches: () => false, nextElementSibling: null,
    cloneNode: () => ({ textContent: text, querySelectorAll: () => [] }) };
  const answer = { id: expected.answerId, tagName: 'H3', textContent: 'Answer', parentElement: reader, nextElementSibling: body };
  const prompt = { tagName: 'P', textContent: expected.prompt, matches: () => false, nextElementSibling: answer };
  const question = { id: expected.questionId, tagName: 'H2', textContent: expected.title, parentElement: reader, nextElementSibling: prompt };
  return { querySelector: () => reader, getElementById: id => id === question.id ? question : id === answer.id ? answer : null };
}

function runtime(fetch) {
  const timers = new Map(), handlers = new Map();
  let nextTimer = 0;
  const answerText = { textContent: 'Previously revealed answer', replaceChildren() { this.textContent = ''; } };
  const state = {
    summaries: new Map(), location: new URL('https://edition.example/thesis/study-guide.html'),
    document: { baseURI: 'https://edition.example/thesis/study-guide.html' }, URL, AbortController,
    DOMParser: class { parseFromString(text) { return summaryDocument(text); } }, fetch, verifiedPracticeAnswer,
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(name, listener) { handlers.set(name, listener); },
    practice: [liveExpected], practiceIndex: 0, practiceVersion: 0,
    practicePane: { querySelector: () => answerText }, practiceAnswer: { hidden: false }, practiceStatus: {},
    reveal: { disabled: true, setAttribute() {} },
  };
  const handlerStart = source.indexOf("  addEventListener('offline-edition-change'");
  const handlerEnd = source.indexOf('  function questionDetails(', handlerStart);
  const loadStart = source.indexOf('  async function sourceAnswer(');
  const loadEnd = source.indexOf("  startPractice.addEventListener", loadStart);
  assert.ok(handlerStart >= 0 && loadStart > handlerEnd && loadEnd > loadStart);
  vm.runInNewContext(source.slice(handlerStart, handlerEnd) + source.slice(loadStart, loadEnd), state);
  return { state, timers, answerText, change: scope => handlers.get('offline-edition-change')({ detail: { scope } }) };
}

test('a stalled summary request has a bounded deadline, releases its cache entry, and can retry', async () => {
  const harness = runtime((_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('Request aborted'), { name: 'AbortError' })));
  }));
  const pending = harness.state.sourceAnswer(liveExpected);
  const deadline = [...harness.timers.values()][0];
  assert.equal(deadline.delay, 15000);
  deadline.callback();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(harness.state.summaries.size, 0);
  assert.equal(harness.timers.size, 0);
  harness.state.fetch = async () => ({ ok: true, text: async () => 'Complete answer after retry.' });
  assert.equal((await harness.state.sourceAnswer(liveExpected))[0], 'Complete answer after retry.');
  assert.equal(harness.timers.size, 0, 'Successful body reads also release the deadline');
});

test('edition changes clear pending and revealed answers without losing the question or a replacement cache', async () => {
  let attempts = 0, rejectOld;
  const signals = [];
  const harness = runtime((_url, { signal }) => {
    signals.push(signal);
    attempts++;
    // Deliberately deliver the old failure late, even after cancellation.
    return attempts === 1 ? new Promise((_resolve, reject) => { rejectOld = reject; })
      : Promise.resolve({ ok: true, text: async () => 'Answer from the replacement edition.' });
  });
  const practice = harness.state.practice;
  const old = harness.state.sourceAnswer(liveExpected);
  harness.change('https://edition.example/another-publication/');
  assert.equal(signals[0].aborted, false);
  assert.equal(harness.state.practiceAnswer.hidden, false);
  harness.change('https://edition.example/thesis/');
  assert.equal(signals[0].aborted, true);
  assert.equal(harness.state.summaries.size, 0);
  assert.equal(harness.state.practice, practice);
  assert.equal(harness.state.practiceVersion, 1);
  assert.equal(harness.state.practiceAnswer.hidden, true);
  assert.equal(harness.answerText.textContent, '');
  assert.equal(harness.state.reveal.disabled, false);
  assert.match(harness.state.practiceStatus.textContent, /offline edition changed/);
  assert.equal((await harness.state.sourceAnswer(liveExpected))[0], 'Answer from the replacement edition.');
  rejectOld(new Error('Late failure from the previous edition'));
  await assert.rejects(old, /Late failure/);
  assert.equal((await harness.state.sourceAnswer(liveExpected))[0], 'Answer from the replacement edition.');
  assert.equal(attempts, 2, 'A late old failure cannot evict the newer cached summary');
  assert.equal(harness.timers.size, 0);
});

test('the actual Reveal handler exposes a retry after a summary timeout', async () => {
  const { state } = runtime(() => {});
  let revealAnswer;
  state.reveal.addEventListener = (_name, listener) => { revealAnswer = listener; };
  state.questionDetails = () => liveExpected;
  state.sourceAnswer = async () => { throw Object.assign(new Error('Aborted'), { name: 'AbortError' }); };
  const start = source.indexOf("  reveal.addEventListener('click', async () => {");
  const end = source.indexOf('  function readLocation()', start);
  vm.runInNewContext(source.slice(start, end), state);
  await revealAnswer();
  assert.equal(state.reveal.disabled, false);
  assert.equal(state.reveal.textContent, 'Retry generated answer');
  assert.match(state.practiceStatus.textContent, /timed out/);
});
