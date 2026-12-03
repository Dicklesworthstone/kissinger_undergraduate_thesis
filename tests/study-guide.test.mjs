import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DOCUMENTS, renderMarkdown } from '../scripts/build-readers.mjs';
import { parseMindmap } from '../scripts/outline-map.mjs';
import { relatedSections } from '../scripts/related-reading.mjs';
import { buildStudyCatalog, collectStudyEntries, studySections } from '../scripts/study-guide.mjs';
import { buildStudyGuide, renderStudyGuide } from '../scripts/build-study-guide.mjs';

const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const sources = await Promise.all(DOCUMENTS.map(document => read(document.source)));
const { root: mapTree, nodes } = parseMindmap(await read('content/mindmap.mmd'));
const rendered = Object.fromEntries(DOCUMENTS.map((document, index) => [document.id,
  renderMarkdown(sources[index], { documentId: document.id, mapTree })]));
const catalog = buildStudyCatalog({ ...rendered, nodes });

test('the guide preserves all 448 complete prompts, all synthesis headings, and exact outline/map destinations', () => {
  assert.deepEqual(catalog.counts, { entries: 592, questions: 448, synthesis: 19, outline: 125, unassignedQuestions: 274 });
  const questions = catalog.entries.filter(entry => entry.type === 'question');
  const original = rendered.summary.headings.filter(heading => heading.question);
  assert.deepEqual(questions.map(entry => entry.title), original.map(heading => heading.text));
  assert.deepEqual(questions.map(entry => entry.prompt), original.map(heading => heading.preview));
  for (const [index, entry] of questions.entries()) {
    assert.ok(entry.prompt && entry.answer);
    assert.ok(entry.source.endsWith('#' + original[index].id));
    assert.deepEqual(entry.related.map(route => [route.id, route.label]), relatedSections(original[index].preview));
  }
  assert.equal(new Set(catalog.entries.map(entry => entry.id)).size, 592);
  for (const entry of catalog.entries.filter(entry => entry.type === 'outline')) {
    const nodeId = decodeURIComponent(entry.map.split('#')[1]);
    assert.equal(decodeURIComponent(entry.source.split('#')[1]), rendered.outline.outlineTargets.get(nodeId));
    if (nodes.find(node => node.id === nodeId).depth === 3) assert.deepEqual(entry.related, []);
  }
});

test('answers and branch ancestors do not invent a route for unrelated questions or notes', () => {
  const summary = renderMarkdown('## General synthesis\n\nKant is mentioned in the body.\n\n## Q&A Used to Generate Summary:\n\n## Question 1\n\nWhat does knowledge mean?\n\n### Answer\n\nSpengler and Toynbee occur only in the answer.', { documentId: 'summary' });
  const entries = collectStudyEntries({ summary, outline: { headings: [], outlineTargets: new Map() }, nodes: [] });
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map(entry => entry.related), [[], []]);
  assert.ok(entries[1].answer.endsWith('#answer'));
});

test('section filtering includes actual descendants, counts comparisons once, and rejects broken routes', () => {
  const headings = [{ id: 'title', text: 'Title', level: 1 }, { id: 'chapter', text: 'Chapter', level: 2 },
    { id: 'part', text: 'Part', level: 3 }, { id: 'next', text: 'Next', level: 2 }];
  assert.deepEqual(studySections(headings).map(section => section.ancestors), [[], ['chapter'], ['chapter', 'part'], ['next']]);
  const kant = catalog.sections.find(section => section.id === 'history-and-mans-experience-of-morality-kant');
  assert.equal(kant.questions, 69);
  for (const section of catalog.sections) {
    assert.equal(section.count, catalog.entries.filter(entry => entry.sections.includes(section.id)).length);
  }
  assert.throws(() => buildStudyCatalog({ ...rendered, nodes, thesis: { headings: [] } }), /no thesis heading/);
});

test('reader study links preserve original text, all source IDs, and XHTML/EPUB output', () => {
  const entries = collectStudyEntries({ ...rendered, nodes });
  const withLinks = renderMarkdown(sources[0], { studyEntries: entries });
  const pattern = /<p class="related-reading study-guide-link" data-reader-exclude="">[\s\S]*?<\/p>\n/gu;
  assert.equal([...withLinks.html.matchAll(pattern)].length, catalog.sections.length);
  assert.equal(withLinks.html.replace(pattern, ''), rendered.thesis.html);
  assert.deepEqual(withLinks.headings, rendered.thesis.headings);
  const before = renderMarkdown(sources[0], { xhtmlOut: true }).html;
  const after = renderMarkdown(sources[0], { xhtmlOut: true, studyEntries: entries }).html;
  assert.equal(after, before);
  assert.doesNotMatch(after, /study-guide/);
});

test('every static question, answer, outline, map, and thesis link resolves in both publishing layouts', async () => {
  for (const directory of ['', 'docs/']) {
    const html = await read(directory + 'study-guide.html');
    const ids = [...html.matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal((html.match(/class="study-card"/gu) || []).length, 592);
    assert.doesNotMatch(html, /class="study-card"[^>]*\bhidden\b/u);
    assert.match(html, /<noscript>/u);
    assert.match(html, /274 without a supplied thesis route/u);
    const destinations = new Map();
    for (const entry of catalog.entries) {
      for (const target of [entry.source, entry.answer, entry.map, ...entry.related.map(route => 'kissinger_thesis.html#' + encodeURIComponent(route.id))].filter(Boolean)) {
        const [file, fragment] = target.split('#');
        if (!destinations.has(file)) destinations.set(file, new Set([...((await read(directory + file)).matchAll(/\bid="([^"]+)"/gu))].map(match => match[1])));
        assert.ok(destinations.get(file).has(decodeURIComponent(fragment)), directory + target);
      }
    }
    const thesis = await read(directory + 'kissinger_thesis.html');
    for (const [, target] of thesis.matchAll(/href="study-guide\.html\?section=([^"]+)"/gu)) {
      assert.ok(catalog.sections.some(section => section.id === decodeURIComponent(target)));
    }
  }
});

test('guide text is escaped and mirrors are deterministic', async () => {
  const template = await read('templates/study-guide.html');
  const hostile = structuredClone(catalog);
  hostile.entries[0].title = '<img src=x onerror=alert(1)>';
  const escaped = renderStudyGuide(hostile, template);
  assert.ok(escaped.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!escaped.includes('<img src=x'));
  const { outputs } = await buildStudyGuide({ check: true });
  assert.equal(outputs.size, 8);
  assert.equal(outputs.get('docs/assets/study-responses.js'), await read('assets/study-responses.js'));
  assert.equal(await read('docs/assets/study-responses.js'), await read('assets/study-responses.js'));
  assert.ok(template.indexOf('assets/study-progress.js') < template.indexOf('assets/study-responses.js'));
  assert.ok(template.indexOf('assets/study-responses.js') < template.indexOf('assets/study-guide.js'));
  assert.equal(await read('study-guide.html'), await read('docs/study-guide.html'));
  assert.equal(await read('study-guide.json'), await read('docs/study-guide.json'));
});
