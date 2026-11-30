import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ module: { exports: {} } });
for (const name of ['search-core.js', 'reader-find.js']) {
  vm.runInContext(readFileSync(new URL('../assets/' + name, import.meta.url), 'utf8'), context);
}
const ReaderFind = context.ReaderFind;

// A small text-DOM fixture exercises offset mapping and non-destructive fallback
// updates without browser dependencies. Layout and scrolling belong to browser tests.

class TestNode {
  constructor(type, doc) { this.nodeType = type; this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes;
    return siblings ? siblings[siblings.indexOf(this) + 1] || null : null;
  }
  get textContent() { return this.nodeType === 3 ? this.data : this.childNodes.map(node => node.textContent).join(''); }
  appendChild(node) { return this.insertBefore(node, null); }
  insertBefore(node, before) {
    if (node === before) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    const index = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    if (index < 0) throw new Error('The reference child is not present');
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index < 0) throw new Error('The child is not present');
    this.childNodes.splice(index, 1);
    node.parentNode = null;
    return node;
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  normalize() {
    for (const node of [...this.childNodes]) {
      if (node.nodeType !== 3) { node.normalize(); continue; }
      if (!node.data) { this.removeChild(node); continue; }
      while (node.nextSibling?.nodeType === 3) {
        node.data += node.nextSibling.data;
        this.removeChild(node.nextSibling);
      }
    }
  }
}
class TestText extends TestNode {
  constructor(data, doc) { super(3, doc); this.data = data; }
  splitText(offset) {
    if (offset < 0 || offset > this.data.length) throw new Error('Offset out of bounds');
    const tail = new TestText(this.data.slice(offset), this.ownerDocument);
    this.data = this.data.slice(0, offset);
    if (this.parentNode) this.parentNode.insertBefore(tail, this.nextSibling);
    return tail;
  }
}
class TestElement extends TestNode {
  constructor(tag, doc) { super(1, doc); this.tagName = tag.toUpperCase(); this.attributes = new Map(); }
  get className() { return this.attributes.get('class') || ''; }
  set className(value) { this.attributes.set('class', value); }
  get id() { return this.attributes.get('id') || ''; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  matches(selector) {
    return selector.split(',').some(part => {
      if (part[0] === '.') return this.className.split(/\s/u).includes(part.slice(1));
      if (part[0] === '[') return this.attributes.has(part.slice(1, -1));
      return this.tagName === part.toUpperCase();
    });
  }
  closest(selector) {
    for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node;
    return null;
  }
}
function allText(root) {
  return root.nodeType === 3 ? [root] : root.childNodes.flatMap(allText);
}
function allMarks(root) {
  return root.childNodes.flatMap(node => [
    ...(node.tagName === 'MARK' ? [node] : []), ...allMarks(node),
  ]);
}
class TestRange {
  setStart(node, offset) { this.startContainer = node; this.startOffset = offset; }
  setEnd(node, offset) { this.endContainer = node; this.endOffset = offset; }
  toString() {
    let root = this.startContainer;
    while (root.parentNode) root = root.parentNode;
    let start, end, offset = 0;
    const nodes = allText(root);
    for (const node of nodes) {
      if (node === this.startContainer) start = offset + this.startOffset;
      if (node === this.endContainer) end = offset + this.endOffset;
      offset += node.data.length;
    }
    return nodes.map(node => node.data).join('').slice(start, end);
  }
}
function documentFixture(highlights = false) {
  const doc = {
    defaultView: highlights ? { CSS: { highlights: new Map() }, Highlight: class extends Set {} } : {},
    createElement(tag) { return new TestElement(tag, this); },
    createTextNode(text) { return new TestText(text, this); },
    createRange() { return new TestRange(); },
    createTreeWalker(root) {
      const nodes = allText(root);
      let next = 0;
      return { currentNode: root, nextNode() { return this.currentNode = nodes[next++] || null; } };
    },
  };
  const element = (tag, attributes = {}, ...children) => {
    const node = doc.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    for (const child of children) node.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
    return node;
  };
  return { doc, element };
}


test('the find helper exposes the same browser and CommonJS API', () => {
  assert.equal(context.module.exports, context.ReaderFind);
  assert.equal(typeof ReaderFind.createHighlighter, 'function');
  assert.equal(typeof ReaderFind.rangesForPassage, 'function');
});

test('occurrence ranges preserve original Unicode and whitespace across inline markup', () => {
  const { element } = documentFixture();
  const paragraph = element('p', { id: 'passage' }, 'Before: ', element('em', {}, 'Kant'),
    '’s\u00a0 \n', element('a', { href: '#source' }, 'moral–'), element('strong', {}, 'law'),
    '. Kant’s moral–law. cafe\u0301, respon\u00adsibility, and 😀 Kant.');
  assert.deepEqual(Array.from(ReaderFind.rangesForPassage(paragraph, 'KANT\'S moral-law'), range => range.toString()),
    ['Kant’s\u00a0 \nmoral–law', 'Kant’s moral–law']);
  assert.deepEqual(Array.from(ReaderFind.rangesForPassage(paragraph, 'café'), range => range.toString()), ['cafe\u0301']);
  assert.deepEqual(Array.from(ReaderFind.rangesForPassage(paragraph, 'responsibility'), range => range.toString()), ['respon\u00adsibility']);
  assert.deepEqual(Array.from(ReaderFind.rangesForPassage(paragraph, '😀 Kant'), range => range.toString()), ['😀 Kant']);
  assert.equal(ReaderFind.rangesForPassage(paragraph, ' \t ').length, 0);
});

test('custom highlights paint only reading text and leave inline elements untouched', () => {
  const { doc, element } = documentFixture(true);
  const reference = element('sup', { class: 'footnote-ref' }, '123');
  const editorial = element('span', { 'data-reader-exclude': '' }, 'editorial');
  const emphasis = element('em', { id: 'emphasis' }, 'spon');
  const paragraph = element('p', {}, 're', reference, emphasis, editorial, 'sibility and responsibility.');
  const reader = element('article', {}, paragraph);
  const original = reader.textContent;
  const highlighter = ReaderFind.createHighlighter(reader);
  const range = highlighter.show(paragraph, 'responsibility');
  assert.equal(range.startContainer.data, 're');
  const highlight = doc.defaultView.CSS.highlights.get('reader-find-match');
  assert.deepEqual(Array.from(highlight, item => item.toString()), ['re', 'spon', 'sibility', 'responsibility']);
  assert.equal(allMarks(reader).length, 0);
  assert.equal(reader.textContent, original);
  assert.equal(paragraph.childNodes[1], reference);
  assert.equal(paragraph.childNodes[2], emphasis);
  highlighter.clear();
  assert.equal(doc.defaultView.CSS.highlights.has('reader-find-match'), false);
});

test('fallback highlights every match, preserves links, and removes only its own marks', () => {
  const { element } = documentFixture();
  const link = element('a', { href: '#source', id: 'original-link' }, 'dom');
  const annotation = element('mark', { class: 'existing-annotation' }, 'keep this');
  const paragraph = element('p', {}, 'free', link, ' and freedom; freedom. ', annotation);
  const other = element('p', {}, 'freedom outside the active passage');
  const reader = element('article', {}, paragraph, other);
  const original = reader.textContent;
  const highlighter = ReaderFind.createHighlighter(reader);
  let activations = 0;
  link.listener = () => activations++;
  const first = highlighter.show(paragraph, 'freedom');
  assert.equal(first.toString(), 'freedom');
  assert.deepEqual(allMarks(reader).filter(node => node.className === 'reader-find-match').map(node => node.textContent),
    ['free', 'dom', 'freedom', 'freedom']);
  assert.equal(allMarks(other).length, 0);
  assert.equal(link.attributes.get('href'), '#source');
  assert.equal(link.id, 'original-link');
  link.listener();
  assert.equal(activations, 1);
  highlighter.clear();
  assert.equal(reader.textContent, original);
  assert.equal(allMarks(reader).length, 1);
  assert.equal(allMarks(reader)[0], annotation);
  assert.equal(paragraph.childNodes[1], link);
  assert.equal(allText(paragraph).length, 4);
  highlighter.clear();
  assert.equal(reader.textContent, original);
});

test('fallback excludes footnotes, editorial annotations, scripts, and nested blocks', () => {
  const { element } = documentFixture();
  const excluded = [
    element('sup', { class: 'footnote-ref' }, 'freedom'),
    element('a', { class: 'footnote-backref' }, 'freedom'),
    element('span', { class: 'source-note-meta' }, 'freedom'),
    element('span', { class: 'related-reading' }, 'freedom'),
    element('a', { class: 'outline-map-link' }, 'freedom'),
    element('a', { class: 'section-source' }, 'freedom'),
    element('a', { class: 'heading-permalink' }, 'freedom'),
    element('span', { 'data-reader-exclude': '' }, 'freedom'),
    element('script', {}, 'freedom'),
    element('style', {}, 'freedom'),
  ];
  const nested = element('p', {}, 'freedom in a child paragraph');
  const quotation = element('blockquote', {}, 'freedom ', ...excluded, nested, 'freedom');
  const reader = element('article', {}, quotation);
  const original = reader.textContent;
  const highlighter = ReaderFind.createHighlighter(reader);
  highlighter.show(quotation, 'freedom');
  assert.equal(allMarks(quotation).length, 2);
  for (const node of [...excluded, nested]) assert.equal(allMarks(node).length, 0);
  highlighter.clear();
  assert.equal(reader.textContent, original);
});

test('repeated searches clear former ranges without splitting or losing text', () => {
  const { element } = documentFixture();
  const paragraph = element('p', {}, 'Kant Kant Kant');
  const second = element('p', {}, 'Spengler');
  const reader = element('article', {}, paragraph, second);
  const highlighter = ReaderFind.createHighlighter(reader);
  for (let attempt = 0; attempt < 5; attempt++) {
    highlighter.show(paragraph, 'Kant');
    assert.equal(allMarks(paragraph).length, 3);
    highlighter.show(second, 'Spengler');
    assert.equal(allMarks(paragraph).length, 0);
    assert.equal(paragraph.childNodes.length, 1);
    assert.equal(allMarks(second).length, 1);
  }
  assert.equal(highlighter.show(second, 'absent'), null);
  assert.equal(allMarks(reader).length, 0);
  assert.equal(second.childNodes.length, 1);
  highlighter.show(paragraph, 'Kant');
  assert.equal(highlighter.show(element('p', {}, 'Kant'), 'Kant'), null);
  assert.equal(allMarks(reader).length, 0);
  assert.equal(reader.textContent, 'Kant Kant KantSpengler');
});

test('failed custom-highlight support falls back safely and cannot clear another owner', () => {
  const { doc, element } = documentFixture(true);
  const paragraph = element('p', {}, 'Kant Kant');
  const reader = element('article', {}, paragraph);
  const first = ReaderFind.createHighlighter(reader);
  const second = ReaderFind.createHighlighter(reader);
  first.show(paragraph, 'Kant');
  second.show(paragraph, 'Kant');
  const latest = doc.defaultView.CSS.highlights.get('reader-find-match');
  first.clear();
  assert.equal(doc.defaultView.CSS.highlights.get('reader-find-match'), latest);
  second.clear();
  doc.defaultView.Highlight = class { constructor() { throw new Error('unsupported'); } };
  assert.equal(first.show(paragraph, 'Kant').toString(), 'Kant');
  assert.equal(allMarks(reader).length, 2);
  first.clear();
  assert.equal(paragraph.textContent, 'Kant Kant');
});

test('a combining mark split across emphasis remains part of the original match', () => {
  const { element } = documentFixture();
  const accent = element('em', {}, '\u0301');
  const paragraph = element('p', {}, 'cafe', accent, ' and café');
  const reader = element('article', {}, paragraph);
  const highlighter = ReaderFind.createHighlighter(reader);
  assert.equal(highlighter.show(paragraph, 'café').toString(), 'cafe\u0301');
  assert.deepEqual(allMarks(paragraph).map(node => node.textContent), ['cafe', '\u0301', 'café']);
  highlighter.clear();
  assert.equal(paragraph.childNodes[1], accent);
  assert.equal(paragraph.textContent, 'cafe\u0301 and café');
});

test('all-word matches paint every term in source order without requiring phrase order', () => {
  const { element } = documentFixture();
  const paragraph = element('p', {}, 'Kant’s ', element('em', {}, 'moral–law'), ' considers freedom. ',
    element('strong', {}, 'Spengler'), ' also considers freedom.');
  const reader = element('article', {}, paragraph);
  assert.deepEqual(Array.from(ReaderFind.rangesForPassage(paragraph, 'Spengler FREEDOM Kant\'s', 'all'),
    range => range.toString()), ['Kant’s', 'freedom', 'Spengler', 'freedom']);
  const highlighter = ReaderFind.createHighlighter(reader);
  const first = highlighter.show(paragraph, 'Spengler FREEDOM Kant\'s', 'all');
  assert.equal(first.toString(), 'Kant’s');
  assert.deepEqual(allMarks(paragraph).map(node => node.textContent), ['Kant’s', 'freedom', 'Spengler', 'freedom']);
  highlighter.clear();
  assert.equal(highlighter.show(paragraph, 'Kant absent', 'all'), null);
  assert.equal(allMarks(paragraph).length, 0);
});

test('any-word matching marks the union of terms and merges overlapping source ranges', () => {
  const { element } = documentFixture();
  const emphasis = element('em', {}, 'dom');
  const paragraph = element('p', {}, 'free', emphasis, ' and free; Spengler.');
  const reader = element('article', {}, paragraph);
  const highlighter = ReaderFind.createHighlighter(reader);
  assert.deepEqual(Array.from(ReaderFind.rangesForPassage(paragraph, 'free freedom Kant', 'any'),
    range => range.toString()), ['freedom', 'free']);
  assert.equal(highlighter.show(paragraph, 'free freedom Kant', 'any').toString(), 'freedom');
  assert.deepEqual(allMarks(paragraph).map(node => node.textContent), ['free', 'dom', 'free']);
  assert.equal(allMarks(paragraph).some(mark => allMarks(mark).length), false);
  highlighter.clear();
  assert.equal(paragraph.childNodes[1], emphasis);
  assert.equal(paragraph.textContent, 'freedom and free; Spengler.');
});

test('prepared query objects keep their own matching mode and phrase callers remain compatible', () => {
  const { element } = documentFixture();
  const paragraph = element('p', {}, 'Kant considers freedom; freedom concerns Spengler.');
  const all = context.ReaderSearch.prepareQuery('Kant absent', 'all');
  assert.equal(ReaderFind.rangesForPassage(paragraph, all, 'any').length, 0);
  const any = context.ReaderSearch.prepareQuery('Kant absent', 'any');
  assert.deepEqual(Array.from(ReaderFind.rangesForPassage(paragraph, any), range => range.toString()), ['Kant']);
  assert.deepEqual(Array.from(ReaderFind.rangesForPassage(paragraph, 'Kant considers'), range => range.toString()), ['Kant considers']);
  const folded = context.ReaderSearch.prepareText('KANT CONSIDERS');
  assert.deepEqual(Array.from(ReaderFind.rangesForPassage(paragraph, folded), range => range.toString()), ['Kant considers']);
});

test('excluded source links and references cannot satisfy all-word matching', () => {
  const { doc, element } = documentFixture(true);
  const source = element('a', { class: 'section-source' }, 'Toynbee');
  const reference = element('sup', { class: 'footnote-ref' }, 'Kant');
  const paragraph = element('p', {}, 'freedom ', source, reference, ' and morality');
  const reader = element('article', {}, paragraph);
  const highlighter = ReaderFind.createHighlighter(reader);
  assert.equal(highlighter.show(paragraph, 'freedom Toynbee', 'all'), null);
  assert.equal(highlighter.show(paragraph, 'freedom Kant', 'all'), null);
  highlighter.show(paragraph, 'freedom Toynbee Kant', 'any');
  assert.deepEqual(Array.from(doc.defaultView.CSS.highlights.get('reader-find-match'),
    range => range.toString()), ['freedom']);
  highlighter.clear();
});

test('word-mode ranges retain original Unicode and whitespace instead of spanning unmatched gaps', () => {
  const { element } = documentFixture();
  const paragraph = element('p', {}, 'cafe\u0301 and Kant’s \n moral–law; respon\u00adsibility.');
  const ranges = ReaderFind.rangesForPassage(paragraph, "KANT'S café responsibility", 'all');
  assert.deepEqual(Array.from(ranges, range => range.toString()), ['cafe\u0301', 'Kant’s', 'respon\u00adsibility']);
  assert.equal(ReaderFind.rangesForPassage(paragraph, "Kant's café responsibility", 'phrase').length, 0);
});
