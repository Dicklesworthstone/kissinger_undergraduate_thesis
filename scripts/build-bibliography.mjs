import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMarkdown } from './build-readers.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const THESIS = 'kissinger_thesis.html';
const SITE = 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/';
const escape = (value) => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const normalize = (value) => String(value).replace(/\s+/gu, ' ').trim();
const hasClass = (node, name) => (node.attrs.class || '').split(/\s+/u).includes(name);
const fragment = (id) => '#' + encodeURIComponent(id);
const thesisLink = (id) => THESIS + fragment(id);

// The EPUB already uses this XHTML renderer and Python's XML parser. Reuse that
// representation rather than duplicate the reader's anchor or Markdown rules.
function parseXhtml(html) {
  const python = `import json, sys\nfrom xml.etree import ElementTree as ET\ndef node(e):\n return {"tag": e.tag, "attrs": e.attrib, "text": e.text or "", "tail": e.tail or "", "children": [node(c) for c in e]}\njson.dump(node(ET.fromstring("<article>" + sys.stdin.read() + "</article>")), sys.stdout, ensure_ascii=False)\n`;
  const result = spawnSync('python3', ['-c', python], { input: html, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Could not read thesis XHTML: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout);
}

function walk(node, visit, parent = null) {
  visit(node, parent);
  for (const child of node.children) walk(child, visit, node);
}

function first(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children) {
    const found = first(child, predicate);
    if (found) return found;
  }
  return null;
}

function editorial(node) {
  return hasClass(node, 'source-note-meta') || hasClass(node, 'footnote-backref') ||
    hasClass(node, 'source-note-link') || 'data-reader-exclude' in node.attrs;
}

function plain(node) {
  if (editorial(node) || hasClass(node, 'footnote-ref')) return '';
  return node.text + node.children.map(child => plain(child) + child.tail).join('');
}

function suppliedLinks(node) {
  const links = new Set();
  walk(node, child => {
    const href = child.attrs.href;
    if (child.tag === 'a' && !('data-source-mirror' in child.attrs) && /^https?:\/\//u.test(href || '')) links.add(href);
  });
  return [...links];
}

function serializeOriginal(node) {
  // Offer edition mirrors in the catalogue while keeping them outside the transcribed text.
  if (editorial(node) && !hasClass(node, 'source-mirror')) return '';
  const attributes = Object.entries(node.attrs).filter(([name]) =>
    name !== 'id' && !name.startsWith('data-') && name !== 'tabindex')
    .map(([name, original]) => {
      const value = name === 'href' && original.startsWith('#') ? THESIS + original : original;
      return ` ${name}="${escape(value)}"`;
    }).join('');
  if (['br', 'hr', 'img'].includes(node.tag)) return `<${node.tag}${attributes}>`;
  const children = node.children.map(child => serializeOriginal(child) + escape(child.tail)).join('');
  return `<${node.tag}${attributes}>${escape(node.text)}${children}</${node.tag}>`;
}

function titleFor(node) {
  const leading = first(node, child => child.tag === 'strong');
  const text = normalize(plain(leading || node));
  return text.length > 110 ? text.slice(0, 107).replace(/\s+\S*$/u, '') + '…' : text;
}

export function buildBibliographyIndex(source) {
  const rendered = renderMarkdown(source, { documentId: 'thesis', xhtmlOut: true });
  return indexBibliographyTree(parseXhtml(rendered.html), rendered.footnoteDefinitions);
}

// Kept separate from Markdown parsing so the index can be validated against an
// already rendered edition without rebuilding or guessing any reader anchors.
export function indexBibliographyTree(root, expectedDefinitions) {
  const parents = new Map();
  walk(root, (node, parent) => parents.set(node, parent));
  const bibliography = [];
  const categories = [];
  let inBibliography = false;
  let category;
  for (const node of root.children) {
    if (node.tag === 'h2') inBibliography = node.attrs.id === 'bibliography';
    if (hasClass(node, 'footnotes') || hasClass(node, 'footnotes-sep') || hasClass(node, 'unlinked-notes')) inBibliography = false;
    if (!inBibliography) continue;
    if (node.tag === 'h2' || node.tag === 'h3') {
      category = { id: node.attrs.id, label: normalize(plain(node)) };
      continue;
    }
    if (!['p', 'ul', 'ol', 'blockquote', 'pre', 'table'].includes(node.tag) || !normalize(plain(node))) continue;
    const anchor = node.attrs.id || first(node, child => child.attrs.id)?.attrs.id;
    if (!anchor) throw new Error('A bibliography entry has no reader anchor.');
    if (!categories.some(value => value.id === category.id)) categories.push(category);
    bibliography.push({
      id: 'bibliography-' + anchor, anchor,
      category: category.id, categoryLabel: category.label, title: titleFor(node),
      text: normalize(plain(node)), html: serializeOriginal(node), links: suppliedLinks(node), related: [],
    });
  }

  // Source-note metadata is used solely to match supplied URLs. The existing
  // Sources catalog owns note text, reference lists, and note destinations.
  const notes = [];
  walk(root, node => {
    if (hasClass(node, 'footnote-item')) {
      const label = node.attrs['data-source-note'] ?? null;
      const stable = first(node, child => hasClass(child, 'source-note-meta') && child.attrs.id);
      notes.push({
        id: stable?.attrs.id || 'inline-note-' + node.attrs.id, label,
        title: label === null ? `Inline note ${node.attrs.id.slice(2)}` : `Source note [^${label}]`,
        links: suppliedLinks(node),
      });
    }
    if (node.tag === 'dt' && node.attrs['data-source-note'] !== undefined) {
      const siblings = parents.get(node).children;
      const definition = siblings[siblings.indexOf(node) + 1];
      if (definition?.tag !== 'dd') throw new Error('Unlinked source note has no definition.');
      const label = node.attrs['data-source-note'];
      notes.push({ id: node.attrs.id, label, title: `Source note [^${label}]`, links: suppliedLinks(definition) });
    }
  });

  // Equal supplied URLs establish a shared link, not a shared work, edition,
  // author, or quotation. Preserve whole bibliography paragraphs in all cases.
  const bibliographyByLink = new Map();
  for (const record of bibliography) for (const url of record.links) {
    if (!bibliographyByLink.has(url)) bibliographyByLink.set(url, []);
    bibliographyByLink.get(url).push(record);
  }
  for (const note of notes) {
    // The Sources catalog indexes labeled definitions, not anonymous inline notes.
    if (note.label === null) continue;
    const related = new Map();
    for (const url of note.links) for (const entry of bibliographyByLink.get(url) || []) {
      if (!related.has(entry.id)) related.set(entry.id, { record: entry, urls: [] });
      related.get(entry.id).urls.push(url);
    }
    for (const { record: entry, urls } of related.values()) entry.related.push({ id: note.id, title: note.title, urls });
  }
  const ids = bibliography.map(record => record.id);
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate bibliography destination.');
  const noteIds = notes.map(note => note.id);
  if (new Set(noteIds).size !== noteIds.length) throw new Error('Duplicate source-note destination.');
  if (expectedDefinitions !== undefined && notes.filter(note => note.label !== null).length !== expectedDefinitions) throw new Error('Source-note definitions were lost while matching bibliography links.');
  return { bibliography, notes, categories };
}

function relatedMarkup(record) {
  if (!record.related.length) return '';
  return `<details class="bibliography-relations"><summary>Same supplied source link (${record.related.length})</summary>
    <p class="bibliography-explanation">These source notes contain the exact same URL in the transcription. The match does not identify which edition or work within an entry is intended. Open a note to explore its cited passages in the Sources catalog.</p>
    <ul>${record.related.map(related => `<li><a href="sources.html${escape(fragment(related.id))}">${escape(related.title)}</a>
      <ul class="shared-urls">${related.urls.map(url => `<li><a href="${escape(url)}">${escape(url)}</a></li>`).join('')}</ul></li>`).join('')}</ul>
  </details>`;
}

function recordMarkup(record) {
  return `<article class="bibliography-card" id="${escape(record.id)}" tabindex="-1" data-bibliography-category="${escape(record.category)}">
    <header class="bibliography-card-heading"><p class="bibliography-meta">${escape(record.categoryLabel)}</p><h4><a class="bibliography-permalink" href="${escape(fragment(record.id))}">${escape(record.title)}</a></h4></header>
    <div class="bibliography-original">${record.html}</div>
    <p class="bibliography-actions"><a href="${escape(thesisLink(record.anchor))}">Read this bibliography entry in the thesis →</a></p>
    ${relatedMarkup(record)}
  </article>`;
}

// One record is one original bibliography paragraph, even when it names
// several works. Display labels are not parsed author or work-title metadata.
export function bibliographyCatalog(index) {
  const notes = new Map(index.notes.map(note => [note.id, note]));
  return {
    format: 'kissinger-bibliography-catalog', version: 1, document: 'thesis',
    title: 'The Meaning of History — Original bibliography',
    canonical: SITE + 'bibliography.html',
    description: 'Complete original bibliography paragraphs and exact supplied-URL relationships. Paragraphs may contain several works; no authorship, work, edition, or quotation identity has been inferred.',
    categories: index.categories.map(category => ({ ...category })),
    entries: index.bibliography.map(entry => ({
      id: entry.id, anchor: entry.anchor, category: entry.category,
      categoryLabel: entry.categoryLabel, label: entry.title, text: entry.text,
      url: SITE + 'bibliography.html' + fragment(entry.id),
      thesisUrl: SITE + thesisLink(entry.anchor),
      links: [...entry.links],
      relatedNotes: entry.related.map(relation => {
        const note = notes.get(relation.id);
        if (!note || note.label === null) throw new Error('A bibliography relationship has no original source-note label.');
        return { id: note.id, label: note.label, urls: [...relation.urls],
          url: SITE + 'sources.html' + fragment(note.id),
          thesisUrl: SITE + thesisLink(note.id) };
      }),
    })),
  };
}

export function renderBibliography(index, template) {
  const categoryId = category => 'bibliography-category-' + category.id;
  const values = {
    bibliographyCount: index.bibliography.length,
    categoryCount: index.categories.length,
    // Exports use this page's edition, with no fetch that could mix revisions.
    catalog: JSON.stringify(bibliographyCatalog(index)).replace(/</gu, '\\u003c'),
    categoryOptions: index.categories.map(category => `<option value="${escape(category.id)}">${escape(category.label)}</option>`).join(''),
    categoryLinks: index.categories.map(category => `<a href="${escape(fragment(categoryId(category)))}">${escape(category.label)} <span>(${index.bibliography.filter(entry => entry.category === category.id).length})</span></a>`).join('\n'),
    bibliography: index.categories.map(category => `<section id="${escape(categoryId(category))}" class="bibliography-category-group" data-category-group="${escape(category.id)}" aria-labelledby="${escape(categoryId(category))}-title">
      <h3 class="category-heading" id="${escape(categoryId(category))}-title">${escape(category.label)}</h3><div class="bibliography-grid">${index.bibliography.filter(entry => entry.category === category.id).map(recordMarkup).join('\n')}</div>
    </section>`).join('\n'),
  };
  return template.replace(/\{\{(\w+)\}\}/gu, (_, key) => {
    if (!(key in values)) throw new Error(`Unknown bibliography template value: ${key}`);
    return values[key];
  }).replace(/[ \t]+$/gm, '');
}

export async function buildBibliography({ root = ROOT, check = false } = {}) {
  const [source, template] = await Promise.all([
    readFile(path.join(root, 'docs/kissinger_thesis.md'), 'utf8'),
    readFile(path.join(root, 'templates/bibliography.html'), 'utf8'),
  ]);
  const index = buildBibliographyIndex(source);
  const html = renderBibliography(index, template);
  const json = JSON.stringify(bibliographyCatalog(index), null, 2) + '\n';
  const outputs = new Map([['bibliography.html', html], ['docs/bibliography.html', html],
    ['bibliography.json', json], ['docs/bibliography.json', json]]);
  for (const name of ['bibliography.js', 'bibliography.css']) outputs.set('docs/assets/' + name, await readFile(path.join(root, 'assets', name), 'utf8'));
  const stale = [];
  for (const [name, contents] of outputs) {
    const target = path.join(root, name);
    let previous;
    try { previous = await readFile(target, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (previous === contents) continue;
    if (check) stale.push(name);
    else { await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, contents, 'utf8'); }
  }
  if (stale.length) throw new Error(`Bibliography output is stale. Run npm run build:\n${stale.join('\n')}`);
  return { index, outputs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { index } = await buildBibliography({ check: process.argv.includes('--check') });
  console.log(`Bibliography: ${index.bibliography.length} complete entries in ${index.categories.length} categories.`);
}
