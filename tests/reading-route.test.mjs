import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const source = await read('docs/kissinger_thesis.md');
const original = renderMarkdown(source);
const route = renderMarkdown(source, { readingRoute: true });
const steps = route.authorSelections;
const ids = steps.map(step => step.id);
const context = { module: { exports: {} }, URL };
vm.runInNewContext(await read('assets/reading-route.js'), context);
const { routeURL, exitURL, selectedStep, resumeStep } = context.module.exports;

test('the route follows exactly the 11 author-selected destinations and keeps repeated titles in their own chapters', () => {
  assert.equal(steps.length, 11);
  assert.equal(new Set(ids).size, 11);
  assert.deepEqual(steps.map(step => step.label), ['The Argument (Introduction and Summary)',
    'Spengler (History-as-Intuition)', 'Metaphysics', 'Politics, Economics, The Machine', 'Conclusions',
    'Toynbee Metaphysics', 'The Nature and Genesis of Civilizations', 'Schism in the Soul', 'Conclusions',
    'Kant (Entire Chapter)', 'The Sense of Responsibility']);
  assert.deepEqual(steps.filter(step => step.label === 'Conclusions').map(step => step.id), ['conclusions', 'conclusions-2']);
  assert.equal(steps.find(step => step.label === 'Toynbee Metaphysics').id, 'metaphysics-2');
  for (const step of steps) {
    assert.ok(original.html.includes(`id="${step.id}"`));
    assert.ok(original.html.includes(`id="${step.source}"`));
  }
  for (const label of ['Politics, Economics, The Machine', 'The Nature and Genesis of Civilizations']) {
    const step = steps.find(step => step.label === label);
    assert.ok(original.html.includes(`<h3 id="${step.id}" data-passage="">`));
    assert.equal(original.headings.find(heading => heading.id === step.id)?.level, 3);
  }
});

test('route controls preserve original source text, anchors, both lists, and the complete XHTML edition', () => {
  const editorial = /<div class="related-reading reading-route-start" data-reader-exclude="">[\s\S]*?<\/div>\n/gu;
  assert.equal([...route.html.matchAll(editorial)].length, 1);
  assert.equal(route.html.replace(editorial, ''), original.html);
  assert.deepEqual(route.headings, original.headings);
  assert.equal(renderMarkdown(source, { readingRoute: true, xhtmlOut: true }).html,
    renderMarkdown(source, { xhtmlOut: true }).html);
  assert.throws(() => renderMarkdown(source.replace('Politics, Economics, The Machine\n', 'An unfamiliar selection\n'), { readingRoute: true }), /all 11 original selections/);
});

test('step URLs preserve search context, clear old quotations, and use canonical destination fragments', () => {
  const before = 'https://example.test/docs/kissinger_thesis.html?q=Kant&mode=all&scope=text&quote=quote-old&route=honors&step=the-argument#fn1';
  const after = new URL(routeURL(before, 'metaphysics-2'));
  assert.equal(after.pathname, '/docs/kissinger_thesis.html');
  assert.equal(after.searchParams.get('q'), 'Kant');
  assert.equal(after.searchParams.get('mode'), 'all');
  assert.equal(after.searchParams.get('scope'), 'text');
  assert.equal(after.searchParams.get('route'), 'honors');
  assert.equal(after.searchParams.get('step'), 'metaphysics-2');
  assert.equal(after.searchParams.has('quote'), false);
  assert.equal(after.hash, '#metaphysics-2');
  const exited = new URL(exitURL(before));
  assert.equal(exited.searchParams.has('route'), false);
  assert.equal(exited.searchParams.has('step'), false);
  assert.equal(exited.searchParams.get('quote'), 'quote-old');
  assert.equal(exited.hash, '#fn1');
});

test('the selected reading step remains explicit during footnote, search, and quotation detours', () => {
  for (const hash of ['#fn1', '#p-other', '#conclusions-2', '#%E0%A4%A']) {
    const selected = selectedStep('https://example.test/?route=honors&step=metaphysics-2' + hash, ids);
    assert.equal(selected.id, 'metaphysics-2'); assert.equal(selected.index, 5);
  }
  assert.equal(selectedStep('https://example.test/?route=honors#conclusions-2', ids).id, 'conclusions-2');
  assert.equal(selectedStep('https://example.test/?route=honors', ids).id, 'the-argument');
  assert.equal(selectedStep('https://example.test/?route=honors&step=missing', ids).invalid, true);
  assert.equal(selectedStep('https://example.test/?route=unknown&step=the-argument', ids).active, false);
  assert.equal(selectedStep('https://example.test/#the-argument', ids).active, false);
});

test('both static publishing roots provide the complete ordered route and every link resolves', async () => {
  for (const directory of ['', 'docs/']) {
    const html = await read(directory + 'kissinger_thesis.html');
    const allIds = [...html.matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]);
    assert.equal(allIds.length, new Set(allIds).size);
    assert.equal((html.match(/data-reading-route-step=/gu) || []).length, 11);
    assert.match(html, /reading-route-overview[^>]+data-reader-exclude/u);
    assert.ok(html.indexOf('assets/reading-route.js') < html.indexOf('assets/reader.js'), 'Route URL normalization precedes quotation restoration');
    for (const [, raw] of html.matchAll(/href="([^"]*\?route=honors[^"]*)"/gu)) {
      const url = new URL(raw.replaceAll('&amp;', '&'), 'https://example.test/' + directory + 'kissinger_thesis.html');
      assert.ok(ids.includes(url.searchParams.get('step')));
      assert.equal(decodeURIComponent(url.hash.slice(1)), url.searchParams.get('step'));
    }
  }
  assert.equal(await read('assets/reading-route.js'), await read('docs/assets/reading-route.js'));
  assert.equal(await read('assets/reading-route.css'), await read('docs/assets/reading-route.css'));
});

test('resume starts at the last unread selection or the next unread one in printed order', () => {
  const [first, second, third] = ids;
  assert.equal(resumeStep(ids, null, new Set()), null);
  assert.equal(resumeStep(ids, 'retired-id', new Set()), null);
  assert.equal(resumeStep(ids, second, new Set([first])), second);
  assert.equal(resumeStep(ids, second, new Set([second])), third);
  assert.equal(resumeStep(ids, ids.at(-1), new Set([ids.at(-1), first])), second);
  assert.equal(resumeStep(ids, null, new Set([first])), second);
  assert.equal(resumeStep(ids, first, new Set(ids)), null);
});
