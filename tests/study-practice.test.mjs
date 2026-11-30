import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const context = { module: { exports: {} } };
vm.runInNewContext(await readFile(new URL('../assets/study-guide.js', import.meta.url), 'utf8'), context);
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
