import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
export const basename = 'henry_a_kissinger_the_meaning_of_history_reflections_on_spengler_toynbee_and_kant_0aa02530_pdf_mindmap';
const escapeHTML = (text) => String(text).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

// These are deliberate topical routes into the original thesis, not inferred
// citations for the generated notes. Keep the selection at chapter level.
export const THESIS_CHAPTERS = Object.freeze({
  argument: { id: 'the-argument', title: 'The Argument', label: 'The Argument' },
  spengler: { id: 'history-as-intuition-spengler', title: 'History-as-Intuition (Spengler)', label: 'Spengler · History as intuition' },
  toynbee: { id: 'history-as-an-empirical-science-toynbee', title: 'History-as-an-Empirical-Science (Toynbee)', label: 'Toynbee · History as an empirical science' },
  kant: { id: 'history-and-mans-experience-of-morality-kant', title: 'History and Man’s Experience of Morality (Kant)', label: 'Kant · Morality' },
  responsibility: { id: 'the-sense-of-responsibility', title: 'The Sense of Responsibility', label: 'The Sense of Responsibility' },
});

// Exact source labels keep broad keyword matches from falsely suggesting that
// every note about a philosopher has been checked against the original text.
export const RELATED_THESIS_TOPICS = [
  { label: '🌀 Metaphysical Assumptions in Historical Philosophy', chapters: ['spengler', 'toynbee', 'kant'] },
  { label: '🕊️ Freedom and Necessity in Human Existence', chapters: ['argument', 'kant', 'responsibility'] },
  { label: '📚 Philosophy of History and Its Meaning', chapters: ['argument', 'responsibility'] },
  { label: '📚 Theoretical Framework of Historical Intuition Spengler', chapters: ['spengler'] },
  { label: '🌍 Empirical Approach to Civilizations Toynbee', chapters: ['toynbee'] },
  { label: "🔮 Metaphysical Foundations of Historical Intuition Analyzing Spengler's Perspective", chapters: ['spengler'] },
  { label: "📚 Toynbee's Empirical Science of History Metaphysics and Civilizational Dynamics", chapters: ['toynbee'] },
  { label: '⚖️ Kantian Metaphysics and Morality The Categorical Imperative in Historical Context', chapters: ['kant'] },
  { label: "⚖️ Kant's Categorical Imperative and the Reconciliation of Freedom and Necessity", chapters: ['kant'] },
  { label: "🔄 Spengler's Philosophy History as Intuition and Cultural Cycles", chapters: ['spengler'] },
  { label: "📈 Toynbee's Empirical Approach Understanding Civilization Growth and Decline", chapters: ['toynbee'] },
  { label: "⚖️ Kant's Ethical Dimensions Freedom, Necessity, and Moral Responsibility in History", chapters: ['kant'] },
];
const normalizeTopic = (text) => String(text).normalize('NFC').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const chaptersByTopic = new Map(RELATED_THESIS_TOPICS.map(({ label, chapters }) => [normalizeTopic(label), chapters]));

export function relatedThesisChapters(label) {
  return (chaptersByTopic.get(normalizeTopic(label)) || []).map((key) => THESIS_CHAPTERS[key]);
}

function renderRelatedChapters(node) {
  if (node.depth < 1 || node.depth > 2) return '';
  const chapters = relatedThesisChapters(node.label);
  if (!chapters.length) return '';
  return `\n    <details class="related-chapters" aria-describedby="chapter-link-explanation"><summary>Related thesis chapters</summary><ul>${chapters.map((chapter) => `<li><a class="related-chapter" href="kissinger_thesis.html#${chapter.id}" aria-label="Related thesis chapter: ${escapeHTML(chapter.title)}">Related thesis chapter: ${escapeHTML(chapter.label)}</a></li>`).join('')}</ul></details>`;
}

// The checked-in source uses only these three Mermaid mindmap node shapes.
// Reject unfamiliar syntax instead of silently dropping or rearranging material.
export function parseMindmap(source) {
  const lines = source.split(/\r?\n/).filter((line) => line.trim());
  if (lines.shift()?.trim() !== 'mindmap') throw new Error('Expected a Mermaid mindmap source.');
  const nodes = [];
  const stack = [];
  const identifiers = new Map();
  for (const line of lines) {
    if (/^\s*\t/.test(line)) throw new Error('Mindmap indentation must use spaces.');
    const indentation = line.match(/^ */)[0].length;
    if (indentation < 4 || indentation % 4) throw new Error('Mindmap indentation must use multiples of four spaces.');
    const depth = indentation / 4 - 1;
    if (depth > stack.length || (depth === 0 && nodes.length)) throw new Error('Invalid mindmap hierarchy.');
    const shape = line.trim();
    let label;
    if (shape.startsWith('((') && shape.endsWith('))')) label = shape.slice(2, -2);
    else if (shape.startsWith('(') && shape.endsWith(')')) label = shape.slice(1, -1);
    else if (shape.startsWith('[') && shape.endsWith(']')) label = shape.slice(1, -1);
    else throw new Error(`Unsupported mindmap node: ${shape.slice(0, 60)}`);
    if (!label.trim()) throw new Error('Mindmap labels cannot be empty.');
    const hash = createHash('sha256').update(label).digest('hex').slice(0, 12);
    const occurrence = (identifiers.get(hash) || 0) + 1;
    identifiers.set(hash, occurrence);
    const id = `map-${hash}${occurrence > 1 ? `-${occurrence}` : ''}`;
    const node = { id, label, depth, parent: depth ? stack[depth - 1].id : null, children: [] };
    if (depth) stack[depth - 1].children.push(node);
    nodes.push(node);
    stack.length = depth;
    stack.push(node);
  }
  if (!nodes.length) throw new Error('The mindmap is empty.');
  return { root: nodes[0], nodes };
}

function renderNode(node) {
  const childrenId = `children-${node.id}`;
  const branch = node.children.length > 0;
  return `<li class="map-node" data-depth="${node.depth}"${node.parent ? ` data-parent="${node.parent}"` : ''}>
  <article class="node-card${branch ? ' has-children' : ''}" id="${node.id}" tabindex="-1" aria-labelledby="label-${node.id}">
    ${node.depth === 0 ? '<span class="node-kicker">The Meaning of History</span>' : ''}
    <p class="node-label" id="label-${node.id}">${escapeHTML(node.label)}</p>
    <div class="node-actions">${branch ? `<button class="branch-toggle" type="button" aria-expanded="true" aria-controls="${childrenId}" hidden><span class="toggle-label">Collapse</span> <span class="child-count">${node.children.length}</span><span class="sr-only"> branches</span></button>` : '<span class="node-kicker">Study note</span>'}<a class="node-link" href="#${node.id}" aria-label="Link to this ${branch ? 'branch' : 'note'}">Link<span aria-hidden="true"> ↗</span></a></div>${renderRelatedChapters(node)}
  </article>${branch ? `
  <ul class="tree-children" id="${childrenId}">${node.children.map(renderNode).join('\n')}</ul>` : ''}
</li>`;
}

export function renderMindmap(source) {
  const { root: tree, nodes } = parseMindmap(source);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Kissinger Thesis — Interactive Mindmap</title>
  <meta name="description" content="Explore the generated study mindmap of The Meaning of History with expandable branches, search, and readable notes.">
  <meta name="theme-color" content="#2563eb">
  <link rel="icon" type="image/svg+xml" href="favicon.svg">
  <link rel="stylesheet" href="assets/mindmap.css">
  <script src="assets/mindmap.js" defer></script>
</head>
<body>
  <a class="skip-link" href="#map-viewport">Skip to mindmap</a>
  <header class="site-header">
    <div><a class="home-link" href="index.html">← Explorer</a><h1>Thesis mindmap</h1></div>
    <nav aria-label="Study materials"><a href="kissinger_thesis.html">Read thesis</a><a href="${basename}_outline.html">Read outline</a><a href="content/mindmap.mmd" download>Map source</a></nav>
  </header>
  <main class="map-shell" id="map-shell">
    <div class="map-intro">
      <p><strong>A generated study aid.</strong> Prepared with FixMyDocuments; these notes include interpretation and context beyond the thesis. Use the thesis for quotations and primary-source reading. <span class="related-chapter-explanation" id="chapter-link-explanation">Related thesis chapter links offer topical starting points for further reading. They are not citations or evidence for individual generated notes.</span></p>
      <p class="map-help" id="map-help">${nodes.length} connected ideas. Scroll to explore every branch. <span class="enhanced-help" hidden>Expand a card to explore; drag the background to pan. With the map focused, arrow keys pan, +/− zoom, F fits, and Home returns to the overview.</span></p>
    </div>
    <div class="map-tools" hidden>
      <div class="zoom-controls" role="group" aria-label="Map view">
        <button id="zoom-out" type="button" aria-label="Zoom out">−</button><output id="zoom-level" aria-live="off">100%</output><button id="zoom-in" type="button" aria-label="Zoom in">+</button>
        <button id="fit-map" type="button">Fit view</button><button id="reset-map" type="button">Overview</button><button id="expand-map" type="button">Expand all</button><button id="fullscreen-map" type="button" hidden>Full screen</button>
      </div>
      <form id="map-search" role="search">
        <label for="map-query">Find in map</label>
        <input id="map-query" type="search" placeholder="Search every branch and note" autocomplete="off" maxlength="200">
        <button type="submit">Find</button><button id="clear-search" type="button" hidden>Clear</button>
      </form>
      <div class="search-navigation" hidden><button id="previous-match" type="button" aria-label="Previous matching node">← Previous</button><span id="match-position"></span><button id="next-match" type="button" aria-label="Next matching node">Next →</button></div>
    </div>
    <p id="map-status" role="status" class="map-status" aria-live="polite"></p>
    <noscript><p class="noscript-note">The complete map is available below without JavaScript. Scroll horizontally and vertically, or use the <a href="${basename}_outline.html">outline reader</a> for a linear reading view.</p></noscript>
    <div id="map-viewport" tabindex="0" role="region" aria-label="Interactive study mindmap" aria-describedby="map-help">
      <div id="map-stage"><ul class="map-tree" id="map-tree">${renderNode(tree)}</ul></div>
    </div>
  </main>
</body>
</html>
`.replace(/[ \t]+$/gm, '');
}

export async function buildMindmap({ check = false } = {}) {
  const source = await readFile(resolve(root, 'content/mindmap.mmd'), 'utf8');
  const html = renderMindmap(source);
  const files = new Map([
    [`${basename}.html`, html],
    [`docs/${basename}.html`, html],
    ['docs/content/mindmap.mmd', source],
  ]);
  for (const name of ['mindmap.css', 'mindmap.js']) files.set(`docs/assets/${name}`, await readFile(resolve(root, 'assets', name), 'utf8'));
  for (const [name, content] of files) {
    const path = resolve(root, name);
    if (check) {
      if (await readFile(path, 'utf8') !== content) throw new Error(`Outdated generated file: ${name}`);
    } else {
      await mkdir(resolve(path, '..'), { recursive: true });
      await writeFile(path, content);
    }
  }
  return { files: files.size, nodes: parseMindmap(source).nodes.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await buildMindmap({ check: process.argv.includes('--check') });
  console.log(`Mindmap: ${result.nodes} nodes; ${result.files} generated files ${process.argv.includes('--check') ? 'verified' : 'written'}.`);
}
