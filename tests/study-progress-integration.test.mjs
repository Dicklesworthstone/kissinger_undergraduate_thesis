import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { renderStudyGuide } from '../scripts/build-study-guide.mjs';

const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
const source = await read('assets/study-guide.js');
const context = { module: { exports: {} }, TextEncoder };
vm.runInNewContext(await read('assets/study-progress.js'), context);
const core = context.module.exports;
const catalog = JSON.parse(await read('study-guide.json'));
const template = await read('templates/study-guide.html');

function functions(start, end) {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}

function practiceRuntime() {
  const questionEntries = catalog.entries.filter(entry => entry.type === 'question').map(entry => ({
    element: { id: entry.id }, type: entry.type, sections: entry.sections, text: entry.prompt.toLowerCase(),
    question: { questionId: decodeURIComponent(entry.source.split('#')[1]), prompt: entry.prompt, title: entry.title },
  }));
  const values = new Map();
  const localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
    key: index => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
  const progress = core.createStore({ questions: questionEntries.map(entry => entry.question),
    prefix: 'progress:', storage: () => localStorage });
  const state = {
    entries: questionEntries, questionEntries, progress, progressCore: core,
    reviewModes: new Set(['all', 'unfinished', 'unreviewed', 'review', 'understood']), reviewMode: 'unreviewed',
    sections: new Set(['all', 'unassigned', ...catalog.sections.map(section => section.id)]),
    types: new Set(['all', 'question', 'synthesis', 'outline']),
    active: { q: '', section: 'all', type: 'question' }, placeKey: 'place', savedPlace: '', activePlace: '',
    localStorage, search: { prepareQuery: query => ({ terms: query.toLowerCase().split(/\s+/u).filter(Boolean) }) },
    questionDetails: entry => entry.question, practice: [], practiceIndex: 0, practiceReviewMode: 'all',
    practicePane: { querySelector: () => ({ textContent: '' }) }, notice: {},
    practiceVisibility() {}, renderPracticeQuestion() {},
  };
  vm.runInNewContext([
    functions('  function savedSession()', '  function showSavedPlace()'),
    functions('  function rememberQuestion(', '  function clearPlace('),
    functions('  function matchingEntries(', '  function render()'),
    functions('  function openPractice(', '  async function sourceAnswer('),
  ].join('\n'), state);
  return state;
}

test('an unfinished queue remains fixed while marks change its material filter and survives saved-place restoration', () => {
  const state = practiceRuntime();
  state.applyFilters();
  assert.equal(state.matching.length, 448);
  state.openPractice(state.matching, 0);
  const original = state.practice;
  const first = original[0], second = original[1];
  state.progress.mark(first.question, 'understood');
  state.progress.mark(second.question, 'review');
  state.applyFilters();
  assert.equal(state.matching.length, 446);
  assert.equal(state.practice, original);
  state.practiceIndex = 1;
  state.rememberQuestion(second, second.question.prompt);
  const saved = state.savedSession();
  assert.equal(saved.questions.length, 448);
  assert.equal(saved.index, 1);
  assert.equal(saved.questions[0], first);
  assert.equal(saved.questions[1], second);
  assert.equal(saved.review, 'unreviewed');
  assert.equal(state.practiceIndex, 1, 'Recording progress must not advance the active question');
});

test('legacy saved places still resume, while duplicate, changed, removed and out-of-filter queue identities are refused', () => {
  const state = practiceRuntime();
  const first = state.questionEntries[0];
  const place = { version: 1, filters: state.active, id: first.element.id, prompt: first.question.prompt };
  state.savedPlace = JSON.stringify(place);
  assert.equal(state.savedSession().questions.length, 448);
  const queue = [{ id: first.element.id, prompt: first.question.prompt }];
  for (const change of [
    { queue: [queue[0], queue[0]] },
    { queue: [{ ...queue[0], prompt: 'A different question.' }] },
    { queue: [{ ...queue[0], id: 'study-summary-question-9999' }] },
    { queue, filters: { ...state.active, q: 'text-that-no-question-contains' } },
    { queue, review: 'correct' },
  ]) {
    state.savedPlace = JSON.stringify({ ...place, ...change });
    assert.equal(state.savedSession(), null);
  }
  state.savedPlace = JSON.stringify({ ...place, queue, review: 'review' });
  assert.equal(state.savedSession().questions.length, 1);
});

test('rendered guide loads progress locally before its controller and preserves every static study card without JavaScript', () => {
  const html = renderStudyGuide(catalog, template);
  assert.ok(html.indexOf('assets/study-progress.js') < html.indexOf('assets/study-guide.js'));
  assert.equal((html.match(/class="study-card"/gu) || []).length, 592);
  assert.equal((html.match(/data-study-type="question"/gu) || []).length, 448);
  assert.doesNotMatch(html, /class="study-card"[^>]*\bhidden\b/u);
  for (const state of ['all', 'unfinished', 'unreviewed', 'review', 'understood']) assert.ok(html.includes('value="' + state + '"'));
  assert.match(html, /id="study-progress-panel"[^>]* hidden/u);
  assert.match(html, /These are your own assessments/);
  assert.match(html, /Review filters stay in this tab/);
  assert.match(html, /<noscript>/u);
  const ids = [...html.matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
});
