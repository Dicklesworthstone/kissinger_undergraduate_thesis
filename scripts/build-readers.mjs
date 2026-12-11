import { preserveRecoveredNoteLinks } from './recovered-toynbee-notes.mjs';
import { addGutenbergMirrors } from './gutenberg-mirrors.mjs';
import { linkFrontMatter } from './author-reading-list.mjs';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import { connectOutlineTokens, parseMindmap } from './outline-map.mjs';
import { addRelatedReading } from './related-reading.mjs';
import { collectSourceNotes, sourceNoteId } from './source-catalog.mjs';
import { collateThesis } from './collate-thesis.mjs';
import { restoreThesisSections } from './thesis-sections.mjs';
import { addPageConcordance } from './page-concordance.mjs';
import { addPrintedCitationLinks, readerSourceScans } from './reader-source-scans.mjs';
import { printedCitationScans, sourceScanMatches } from './source-facsimile.mjs';
import { addChapterFacsimiles } from './chapter-facsimile.mjs';
import { addChapterSourceLinks } from './chapter-source-links.mjs';
import { addStudyGuideLinks, collectStudyEntries } from './study-guide.mjs';
import { addReadingRouteStart, renderReadingRouteOverview, validateAuthorRoute } from './reading-route.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const REFERENCE_PASSAGE_IDS = JSON.parse(await readFile(new URL('../content/reference-passage-ids.json', import.meta.url), 'utf8'));
const PREFIX = 'henry_a_kissinger_the_meaning_of_history_reflections_on_spengler_toynbee_and_kant_0aa02530_pdf';
const SITE = 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/';

export const DOCUMENTS = [
  {
    id: 'thesis',
    label: 'The thesis',
    title: 'The Meaning of History — Henry A. Kissinger',
    description: 'Read The Meaning of History: Reflections on Spengler, Toynbee and Kant, with navigable chapters and source notes.',
    source: 'docs/kissinger_thesis.md',
    output: 'kissinger_thesis.html',
    provenance: 'A readable transcription of Henry A. Kissinger’s undergraduate thesis. The text and source notes are retained from the Markdown edition.',
  },
  {
    id: 'outline',
    label: 'Mindmap outline',
    title: 'Mindmap Outline — The Meaning of History',
    description: 'Explore the readable outline of the generated mindmap accompanying The Meaning of History.',
    source: `${PREFIX}_mindmap_outline.md`,
    output: `${PREFIX}_mindmap_outline.html`,
    provenance: 'Generated study aid, prepared with FixMyDocuments. This outline is separate from Kissinger’s thesis; consult the thesis for the author’s original argument.',
  },
  {
    id: 'summary',
    label: 'Summary & questions',
    title: 'Summary and Questions — The Meaning of History',
    description: 'Read the generated synthesis and supporting questions accompanying The Meaning of History.',
    source: `${PREFIX}_summary.md`,
    output: `${PREFIX}_summary.html`,
    provenance: 'Generated study aid, prepared with FixMyDocuments. The synthesis and supporting questions are separate from Kissinger’s thesis; consult the thesis for the author’s original argument.',
  },
];

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

// Preserve the old reader's first ASCII heading slug so existing shared links keep working.
export function headingSlug(text) {
  return text.trim().toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-') || 'section';
}

function uniqueId(base, used) {
  let id = base;
  let suffix = 2;
  while (used.has(id)) id = `${base}-${suffix++}`;
  used.add(id);
  return id;
}

function plainText(tokens = []) {
  return tokens.map((token) => {
    if (token.type === 'softbreak' || token.type === 'hardbreak') return ' ';
    if (token.type === 'footnote_ref') return '';
    if (token.children) return plainText(token.children);
    return token.type === 'text' || token.type === 'code_inline' || token.type === 'image' ? token.content : '';
  }).join('');
}

function inlineToken(state, text) {
  const token = new state.Token('inline', '', 0);
  token.content = text;
  token.children = [];
  state.md.inline.parse(text, state.md, state.env, token.children);
  return token;
}

function blockTokens(state, tag, text) {
  const open = new state.Token(tag === 'p' ? 'paragraph_open' : 'heading_open', tag, 1);
  const close = new state.Token(tag === 'p' ? 'paragraph_close' : 'heading_close', tag, -1);
  open.block = close.block = true;
  return [open, inlineToken(state, text), close];
}

function sourceNoteLink(label, { referenced = false } = {}) {
  // IDs retain the source-label encoding used by the original unlinked notes.
  // Encode the *whole ID* for a URL: a literal percent sign in an ID must survive
  // the browser's single fragment decode (and EPUB readers do the same).
  return `<a class="source-note-link" href="#${escapeHtml(encodeURIComponent(sourceNoteId(label)))}" aria-label="Link to source note ${escapeHtml(label)}" data-reader-exclude="">${referenced ? 'Source note ' : ''}<code>[^${escapeHtml(label)}]</code></a>`;
}

function preserveSourceNotes(md) {
  const renderFootnoteOpen = md.renderer.rules.footnote_open;
  md.renderer.rules.footnote_open = (tokens, index, options, env, renderer) => {
    const html = renderFootnoteOpen(tokens, index, options, env, renderer);
    const label = tokens[index].meta.label;
    // Inline notes (^[...]) have no original source label; do not invent one.
    if (typeof label !== 'string') return html;
    // Keep the numbered fnN target on the item for existing reference previews,
    // old links, and EPUB note semantics. The label-based alias never renumbers.
    return html.replace(/>$/, ` data-source-note="${escapeHtml(label)}">`) +
      `<span class="source-note-meta" id="${escapeHtml(sourceNoteId(label))}" data-reader-exclude="">${sourceNoteLink(label, { referenced: true })}</span>`;
  };

  // The footnote plugin normally removes every definition, but only emits referenced ones.
  // Capture unreferenced definitions after inline parsing, before that removal occurs.
  md.core.ruler.before('footnote_tail', 'capture_unlinked_source_notes', (state) => {
    const notes = [];
    const definitions = [];
    for (let i = 0; i < state.tokens.length; i++) {
      const token = state.tokens[i];
      if (token.type !== 'footnote_reference_open') continue;
      const label = token.meta.label;
      const content = [];
      while (++i < state.tokens.length && state.tokens[i].type !== 'footnote_reference_close') {
        content.push(state.tokens[i]);
      }
      definitions.push({ label, tokens: content });
      if (state.env.footnotes.refs[`:${label}`] < 0) notes.push({ label, tokens: content });
    }
    state.env.unlinkedNotes = notes;
    state.env.sourceNoteDefinitions = definitions;
  });

  md.core.ruler.after('footnote_tail', 'append_unlinked_source_notes', (state) => {
    const notes = state.env.unlinkedNotes || [];
    if (!notes.length) return;
    const section = new state.Token('section_open', 'section', 1);
    section.attrSet('class', 'unlinked-notes');
    section.attrSet('aria-label', 'Unlinked source notes');
    state.tokens.push(section, ...blockTokens(state, 'h2', 'Unlinked source notes'));
    state.tokens.push(...blockTokens(state, 'p',
      'The Markdown source contains the following notes without matching in-text references. They are preserved here with their original source labels; no passage association has been inferred.'));
    state.tokens.push(new state.Token('dl_open', 'dl', 1));
    for (const note of notes) {
      const dt = new state.Token('dt_open', 'dt', 1);
      dt.attrSet('id', sourceNoteId(note.label));
      dt.attrSet('data-source-note', note.label);
      const label = new state.Token('html_inline', '', 0);
      label.content = sourceNoteLink(note.label);
      state.tokens.push(dt, label, new state.Token('dt_close', 'dt', -1));
      state.tokens.push(new state.Token('dd_open', 'dd', 1), ...note.tokens, new state.Token('dd_close', 'dd', -1));
    }
    state.tokens.push(new state.Token('dl_close', 'dl', -1), new state.Token('section_close', 'section', -1));
  });
}

function assignAnchors(md, referencePassageIds) {
  md.core.ruler.push('reader_anchors', (state) => {
    const used = new Set(['reader', 'toc', 'tocPanel', 'siteHeader', 'main', 'readerIntro']);
    // Reserve IDs produced by the footnote renderer and the unlinked-note section first.
    for (const token of state.tokens) {
      if (token.attrGet('id')) used.add(token.attrGet('id'));
      if (token.type === 'footnote_open') {
        used.add(`fn${token.meta.id + 1}`);
        if (typeof token.meta.label === 'string') used.add(sourceNoteId(token.meta.label));
      }
      for (const child of token.children || []) {
        if (child.type === 'footnote_ref') {
          used.add(`fnref${child.meta.id + 1}${child.meta.subId > 0 ? `:${child.meta.subId}` : ''}`);
        }
      }
    }
    const headings = [];
    const passageTags = new Set(['paragraph_open', 'list_item_open', 'blockquote_open', 'table_open']);
    for (let i = 0; i < state.tokens.length; i++) {
      const token = state.tokens[i];
      if (token.type === 'heading_open') {
        const text = plainText(state.tokens[i + 1]?.children || []);
        const id = uniqueId(headingSlug(text), used);
        token.attrSet('id', id);
        const question = /^Question\s+\d+\b/i.test(text);
        const following = state.tokens[i + 4];
        const preview = question && following?.type === 'inline' ? plainText(following.children) : '';
        headings.push({ id, text, level: Number(token.tag.slice(1)), question, preview });
      } else if (passageTags.has(token.type) && !token.hidden) {
        let depth = token.nesting;
        let text = '';
        for (let j = i + 1; j < state.tokens.length && depth > 0; j++) {
          const child = state.tokens[j];
          depth += child.nesting;
          if (child.type === 'inline') text += plainText(child.children) + '\n';
          if (child.type === 'fence' || child.type === 'code_block') text += child.content + '\n';
        }
        const base = `${token.tag}-${createHash('sha256').update(text.trim()).digest('hex').slice(0, 12)}`;
        token.attrSet('id', uniqueId(token.meta?.publishedPassageId || base, used));
        token.attrSet('data-passage', '');
      } else if (token.type === 'fence' || token.type === 'code_block') {
        // Fence attributes belong to <code>; keep the passage ID on <pre> only.
        token.meta = { ...token.meta,
          passageId: uniqueId(`pre-${createHash('sha256').update(token.content).digest('hex').slice(0, 12)}`, used) };
      }
    }
    // Updated editorial link captions change the text hash. Keep published citation
    // targets on the passage itself so bookmarks, search, and EPUB share the same ID.
    // Allocate natural IDs first to retain the numbering of repeated passages.
    if (referencePassageIds) {
      for (const token of state.tokens) {
        if (token.attrGet('data-passage') === null) continue;
        const naturalId = token.attrGet('id');
        if (!Object.hasOwn(referencePassageIds, naturalId)) continue;
        const publishedId = referencePassageIds[naturalId];
        if (used.has(publishedId)) throw new Error(`Conflicting published passage ID: ${publishedId}`);
        used.add(publishedId);
        token.attrSet('id', publishedId);
      }
    }
    state.env.headings = headings;
  });
  // markdown-it's default code renderer does not copy token attributes to <pre>.
  for (const type of ['fence', 'code_block']) {
    const original = md.renderer.rules[type];
    md.renderer.rules[type] = (tokens, index, options, env, renderer) => {
      const html = original(tokens, index, options, env, renderer);
      const id = tokens[index].meta?.passageId;
      return id ? html.replace('<pre>', `<pre id="${escapeHtml(id)}" data-passage>`) : html;
    };
  }
}

function renderToc(headings, documentId) {
  const ordinary = [];
  const questions = [];
  for (const heading of headings) {
    if (/^Answer\s*:?$/i.test(heading.text.trim())) continue;
    if (documentId === 'summary' && heading.question) questions.push(heading);
    else ordinary.push(heading);
  }
  const link = (heading, question = false) => {
    const preview = heading.preview.replace(/\s+/g, ' ').trim();
    const label = question && preview ? `${heading.text} — ${preview.slice(0, 110)}${preview.length > 110 ? '…' : ''}` : heading.text;
    return `<li class="toc-level-${heading.level}"><a href="#${escapeHtml(heading.id)}">${escapeHtml(label)}</a></li>`;
  };
  let html = `<ol class="toc-list">${ordinary.map((heading) => link(heading)).join('')}</ol>`;
  if (questions.length) {
    html += `<details class="toc-questions"><summary>Supporting questions (${questions.length})</summary><ol class="toc-list">${questions.map((heading) => link(heading, true)).join('')}</ol></details>`;
  }
  return html;
}

export function renderMarkdown(source, { documentId = 'thesis', mapTree, xhtmlOut = false, studyEntries, readingRoute = false, pageConcordance = false, referencePassageIds = REFERENCE_PASSAGE_IDS } = {}) {
  const md = new MarkdownIt({ html: false, linkify: true, typographer: true, breaks: false, xhtmlOut }).use(footnote);
  if (documentId === 'thesis') addGutenbergMirrors(md);
  preserveSourceNotes(md);
  if (documentId === 'thesis') preserveRecoveredNoteLinks(md);
  assignAnchors(md, documentId === 'thesis' ? referencePassageIds : null);
  const env = {};
  let tokens = md.parse(source, env);
  if (documentId === 'thesis') ({ tokens, headings: env.headings } = collateThesis(tokens, env.headings));
  if (documentId === 'thesis') ({ tokens, headings: env.headings } = restoreThesisSections(tokens, env.headings));
  const authorSelections = documentId === 'thesis' ? linkFrontMatter(tokens) : [];
  const sourceNotes = collectSourceNotes(md, tokens, env, {
    documentFile: (DOCUMENTS.find((document) => document.id === documentId) || DOCUMENTS[0]).output,
  });
  let readingTokens = ['outline', 'summary'].includes(documentId)
    ? addRelatedReading(tokens, env.headings, DOCUMENTS[0].output)
    : documentId === 'thesis' && !xhtmlOut
      ? addChapterSourceLinks(tokens, env.headings, sourceNotes)
      : tokens;
  if (documentId === 'thesis' && !xhtmlOut && studyEntries) readingTokens = addStudyGuideLinks(readingTokens, env.headings, studyEntries);
  if (documentId === 'thesis' && readingRoute) {
    validateAuthorRoute(authorSelections, tokens);
    if (!xhtmlOut) readingTokens = addReadingRouteStart(readingTokens, authorSelections);
  }
  if (documentId === 'thesis') {
    readingTokens = addChapterFacsimiles(readingTokens);
    let noteScans = {};
    if (pageConcordance && !xhtmlOut) {
      const locations = printedCitationScans(sourceNotes);
      addPrintedCitationLinks(md, sourceNotes, locations);
      noteScans = readerSourceScans(env.sourceNoteDefinitions || [], sourceNotes, undefined, locations);
    }
    if (pageConcordance) readingTokens = addPageConcordance(readingTokens, {
      xhtmlOut, ...pageConcordance, noteScans,
    });
  }
  const outline = documentId === 'outline' && mapTree ? connectOutlineTokens(readingTokens, mapTree) : null;
  const html = md.renderer.render(outline?.tokens || readingTokens, md.options, env);
  return {
    html,
    authorSelections,
    outlineTargets: outline?.targets,
    toc: renderToc(env.headings, documentId),
    headings: env.headings,
    unlinkedNotes: (env.unlinkedNotes || []).map(({ label }) => label),
    footnoteDefinitions: Object.keys(env.footnotes?.refs || {}).length,
    referencedNotes: (env.footnotes?.list || []).length,
    sourceNotes,
  };
}

export async function buildReaders({ root = ROOT, check = false } = {}) {
  const template = await readFile(path.join(root, 'templates/reader.html'), 'utf8');
  const outputs = new Map();
  const stats = [];
  const sources = await Promise.all(DOCUMENTS.map(doc => readFile(path.join(root, doc.source), 'utf8')));
  const { root: mapTree, nodes } = parseMindmap(await readFile(path.join(root, 'content/mindmap.mmd'), 'utf8'));
  const aids = Object.fromEntries(DOCUMENTS.slice(1).map((doc, index) => [doc.id,
    renderMarkdown(sources[index + 1], { documentId: doc.id, mapTree })]));
  const studyEntries = collectStudyEntries({ ...aids, nodes });
  for (const [index, doc] of DOCUMENTS.entries()) {
    const source = sources[index];
    const rendered = aids[doc.id] || renderMarkdown(source, { documentId: doc.id, studyEntries, readingRoute: true, pageConcordance: true });
    for (const directory of ['', 'docs/']) {
      const values = {
        id: doc.id,
        label: escapeHtml(doc.label),
        title: escapeHtml(doc.title),
        description: escapeHtml(doc.description),
        canonical: escapeHtml(SITE + doc.output),
        sourceHref: escapeHtml(directory ? path.basename(doc.source) : doc.source),
        provenance: escapeHtml(doc.provenance),
        thesisHref: DOCUMENTS[0].output,
        outlineHref: DOCUMENTS[1].output,
        summaryHref: DOCUMENTS[2].output,
        mindmapHref: `${PREFIX}_mindmap.html`,
        facsimileLink: doc.id === 'thesis' ? '\n          <a href="facsimile.html">Scanned pages</a>' : '',
        thesisAssets: doc.id === 'thesis' ? [
          '<link rel="stylesheet" href="assets/reading-route.css">',
          '<script src="assets/reading-route.js" defer></script>',
          '<script src="assets/source-collection.js" defer></script>',
        ].join('\n    ') : '',
        readingRouteOverview: doc.id === 'thesis' ? renderReadingRouteOverview(rendered.authorSelections) : '',
        content: rendered.html,
        toc: rendered.toc,
      };
      const page = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        if (!(key in values)) throw new Error(`Unknown template value: ${key}`);
        return values[key];
      });
      outputs.set(directory + doc.output, page);
    }
    // The thesis is already authoritative inside docs; the study aids originate at root.
    if (!doc.source.startsWith('docs/')) outputs.set(`docs/${path.basename(doc.source)}`, source);
    stats.push({ document: doc.id, headings: rendered.headings.length, sourceNotes: rendered.footnoteDefinitions,
      referencedNotes: rendered.referencedNotes, unlinkedNotes: rendered.unlinkedNotes.length });
  }
  for (const asset of ['reader.css', 'reader.js', 'reader-tools.css', 'search-core.js', 'reader-find.js', 'reader-find-ui.js', 'reading-route.css', 'reading-route.js']) {
    outputs.set(`docs/assets/${asset}`, await readFile(path.join(root, 'assets', asset), 'utf8'));
  }
  outputs.set('docs/safari-pinned-tab.svg', await readFile(path.join(root, 'safari-pinned-tab.svg'), 'utf8'));
  const stale = [];
  for (const [relative, contents] of outputs) {
    const target = path.join(root, relative);
    let previous;
    try { previous = await readFile(target, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (previous === contents) continue;
    if (check) stale.push(relative);
    else {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, contents, 'utf8');
    }
  }
  if (stale.length) throw new Error(`Generated readers are stale. Run npm run build:\n${stale.join('\n')}`);
  return { stats, outputs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const epubData = process.argv.includes('--epub-data');
  const facsimileSource = process.argv.includes('--facsimile-source');
  const sourceNotesOnly = process.argv.includes('--source-notes');
  if (sourceNotesOnly || epubData || facsimileSource || process.argv.includes('--epub-body')) {
    const source = await readFile(path.join(ROOT, DOCUMENTS[0].source), 'utf8');
    const { html, authorSelections, sourceNotes } = renderMarkdown(source, {
      xhtmlOut: true, readingRoute: epubData, pageConcordance: !facsimileSource && !sourceNotesOnly,
    });
    if (epubData) {
      const evidence = JSON.parse(await readFile(path.join(ROOT, 'content/facsimile-notes.json'), 'utf8'));
      const noteScanMatches = sourceScanMatches(sourceNotes, evidence);
      const citationScans = printedCitationScans(sourceNotes);
      process.stdout.write(JSON.stringify({ html, authorSelections, noteScanMatches, citationScans }));
    } else {
      process.stdout.write(sourceNotesOnly ? JSON.stringify(sourceNotes) : html);
    }
  } else {
    const { stats } = await buildReaders({ check: process.argv.includes('--check') });
    for (const row of stats) console.log(`${row.document}: ${row.headings} headings; ${row.referencedNotes} referenced notes; ${row.unlinkedNotes} unlinked source notes preserved`);
  }
}
