import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCUMENTS, renderMarkdown } from './build-readers.mjs';
import { buildBibliographyIndex } from './build-bibliography.mjs';
import { matchBibliographyLinks, renderBibliographyLinks } from './bibliography-links.mjs';
import { printedCitationScans, sourceScanMatches } from './source-facsimile.mjs';
import { comparisonHref } from './page-concordance.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const href = (id) => `kissinger_thesis.html#${encodeURIComponent(id)}`;

export function sourceHost(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.hostname.replace(/^www\./, '') : null;
  } catch (_) { return null; }
}

// Compare the complete transcription text verbatim. Neither links nor visible
// reference markers identify a missing citation, even for identical wording.
export function groupWording(notes) {
  const groups = new Map();
  for (const note of notes) {
    if (!note.text.trim()) continue;
    if (!groups.has(note.text)) groups.set(note.text, []);
    groups.get(note.text).push(note);
  }
  return groups;
}

function wordingLinks(note, group = []) {
  if (group.length < 2) return '';
  const peers = group.filter(other => other.id !== note.id);
  const links = peers.map(other =>
    `<li><a href="#${escapeHtml(encodeURIComponent(other.id))}" data-wording-linked="${other.linked}"><code>[^${escapeHtml(other.label)}]</code></a> · ${other.linked ? 'Explicitly cited' : 'Unlinked'}</li>`);
  return `<details class="source-wording"><summary>Identical wording in ${peers.length} other ${peers.length === 1 ? 'note' : 'notes'}</summary><p>These notes have the same complete text. Each retains its own source links and citations. Matching wording alone cannot establish a missing reference.</p><ul>${links.join('')}</ul></details>`;
}

export function renderSources(notes, bibliography = [], scanMatches = {}, citationScans = {}, wording = groupWording(notes)) {
  const linked = notes.filter((note) => note.linked).length;
  const bibliographyMatches = matchBibliographyLinks(notes, bibliography);
  const hosts = [...new Set(notes.flatMap((note) => note.links.map((link) => sourceHost(link.href))).filter(Boolean))].sort();
  const cards = notes.map((note) => {
    const websites = [...new Set(note.links.map((link) => sourceHost(link.href)).filter(Boolean))];
    const scans = scanMatches[note.id] || [];
    const scanHtml = scans.length ? `<details class="source-scans"><summary>Matching text in the original typescript</summary><p>These words occur in this note and on the scanned page. Compare the complete note with the image to check the original context.</p><ul>${scans.map(match => `<li><a href="${escapeHtml(match.url)}">${escapeHtml(match.label)} · n${match.leaf}</a> · <a href="facsimile.html#scan-n${match.leaf}">Page index</a> · <a href="${escapeHtml(comparisonHref(match.leaf, note.id))}" data-source-comparison>Compare note</a><blockquote>${escapeHtml(match.witness)}</blockquote></li>`).join('')}</ul></details>` : '';
    const passages = new Map();
    for (const ref of note.references) {
      const id = ref.passageId || ref.id;
      if (!passages.has(id)) passages.set(id, { ...ref, occurrences: [] });
      passages.get(id).occurrences.push(ref.id);
    }
    function occurrenceLink(id, index, occurrences) {
      const link = `<a href="${escapeHtml(href(id))}" data-source-reference>Open reference${occurrences.length > 1 ? ` ${index + 1}` : ''}</a>`;
      const scan = citationScans[id];
      if (!scan) return link;
      return `${link} · <a href="${escapeHtml(scan.url)}" data-printed-page="${scan.page}" data-printed-note="${scan.number}" data-scan-leaf="${scan.leaf}">Printed page ${scan.page}, note ${scan.number}</a> · <a href="${escapeHtml(comparisonHref(scan.leaf, note.id))}" data-source-comparison>Compare printed note ${scan.number}</a>`;
    }
    const references = passages.size ? `<details class="source-references"><summary>${passages.size} citing ${passages.size === 1 ? 'passage' : 'passages'}${note.references.length > passages.size ? ` · ${note.references.length} references` : ''}</summary><ol>${[...passages].map(([id, ref]) => `<li><a href="${escapeHtml(href(id))}" data-source-passage>${escapeHtml(ref.section || 'Read the citing passage')}</a><p>${escapeHtml(ref.text)}</p><span class="source-occurrences">${ref.occurrences.map(occurrenceLink).join(' · ')}</span></li>`).join('')}</ol></details>` : '<p class="source-unlinked">No matching in-text reference exists in the transcription. No passage association has been inferred.</p>';
    return `<article class="source-card" id="${escapeHtml(note.id)}" tabindex="-1" data-source-label="${escapeHtml(note.label)}" data-source-linked="${note.linked}" data-source-hosts="${escapeHtml(JSON.stringify(websites))}" data-source-scans="${escapeHtml(JSON.stringify(scans))}">
  <header><h2><a href="#${escapeHtml(encodeURIComponent(note.id))}">Source note <code>[^${escapeHtml(note.label)}]</code></a></h2><span class="source-kind">${note.linked ? 'Referenced in the text' : 'Unlinked source note'}</span></header>
  <div class="source-body">${note.html}</div>
  <p class="source-location"><a href="${escapeHtml(href(note.id))}">Open this note in the thesis</a>${websites.length ? `<span>Source websites: ${websites.map(escapeHtml).join(', ')}</span>` : ''}</p>
  ${references}${wordingLinks(note, wording.get(note.text))}${scanHtml}${renderBibliographyLinks(bibliographyMatches.get(note.id))}
</article>`;
  }).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="description" content="Explore all ${notes.length} original source notes in The Meaning of History, their external source links, and every explicitly citing passage.">
  <title>Sources and Citing Passages — The Meaning of History</title>
  <link rel="canonical" href="https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/sources.html">
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
  <link rel="manifest" href="site.webmanifest">
  <link rel="stylesheet" href="assets/reader.css">
  <link rel="stylesheet" href="assets/sources.css">
  <link rel="stylesheet" href="assets/offline.css">
  <script src="assets/search-core.js" defer></script>
  <script src="assets/source-collection.js" defer></script>
  <script src="assets/sources.js" defer></script>
  <script src="assets/offline.js" defer></script>
</head>
<body>
  <a class="skip-link" href="#source-notes">Skip to source notes</a>
  <header id="siteHeader"><a class="site-brand" href="index.html">The Meaning of History</a><nav class="header-actions" aria-label="Edition navigation"><a href="index.html">Home</a><a href="kissinger_thesis.html">Read thesis</a><a href="bibliography.html">Bibliography</a><a href="sources.json" download>Download source catalog</a><button id="sources-theme" type="button" hidden>Dark</button></nav></header>
  <main class="sources-main">
    <section class="reader-intro" aria-label="About the source catalog">
      <p class="eyebrow">Kissinger Undergraduate Thesis · Research</p>
      <h1 class="reader-label">Sources and citing passages</h1>
      <p class="edition-note">All ${notes.length} source notes, with their original labels and text: ${linked} referenced notes and ${notes.length - linked} unlinked notes. External links come from the transcription. Citing passages below reflect explicit references, not inferred relationships.</p>
      <section data-offline-panel aria-label="Offline reading" hidden></section>
    </section>
    <form id="sources-filter" class="sources-filter" role="search" hidden>
      <div class="source-query"><label for="sources-query">Search notes, labels, or source URLs</label><input id="sources-query" name="q" type="search" maxlength="200" placeholder="Try Kant, 2_13, Gutenberg, or a quoted phrase" autocomplete="off"></div>
      <div><label for="sources-passage">Words in the citing passage</label><input id="sources-passage" name="passage" type="search" maxlength="200" placeholder="A phrase from the thesis" autocomplete="off"></div>
      <div><label for="sources-references">Reference status</label><select id="sources-references" name="references"><option value="all">All source notes</option><option value="linked">Referenced in the text</option><option value="unlinked">Unlinked notes</option></select></div>
      <div><label for="sources-host">Source website</label><select id="sources-host" name="host"><option value="">All websites</option>${hosts.map((host) => `<option value="${escapeHtml(host)}">${escapeHtml(host)}</option>`).join('')}</select></div>
      <div><label for="sources-wording">Note wording</label><select id="sources-wording" name="wording"><option value="all">All wording</option><option value="repeated">Repeated wording</option><option value="cited">Same wording as another cited note</option><option value="unique">Unique wording</option></select></div>
      <p class="sources-wording-help">Matches use the complete note text, including case and punctuation. Combine Unlinked notes with Same wording as another cited note to compare their separate records.</p>
      <div class="sources-filter-actions"><button type="submit">Search sources</button><button type="button" id="sources-clear">Clear filters</button></div>
    </form>
    <p id="sources-status" role="status" aria-live="polite">${notes.length} source notes.</p>
    <div id="source-notes">${cards}</div>
    <button id="sources-more" type="button" hidden>Show more notes</button>
    <p id="sources-empty" hidden>No source notes match these filters. Try a shorter phrase or clear the filters.</p>
    <noscript><p>All notes and citing passages are available above without JavaScript. Use your browser’s Find command to search them.</p></noscript>
  </main>
  <footer class="reader-footer"><p><a href="#source-notes">Back to source notes</a> · <a href="kissinger_thesis.html">Read the thesis</a> · <a href="sources.json" download>Download the source catalog</a></p></footer>
</body>
</html>
`;
}

export async function buildSources({ root = ROOT, check = false } = {}) {
  const source = await readFile(path.join(root, DOCUMENTS[0].source), 'utf8');
  const { sourceNotes: notes } = renderMarkdown(source);
  if (!Array.isArray(notes) || !notes.length) throw new Error('The thesis source catalog is empty.');
  const { bibliography } = buildBibliographyIndex(source);
  const evidence = JSON.parse(await readFile(path.join(root, 'content/facsimile-notes.json'), 'utf8'));
  const scanMatches = sourceScanMatches(notes, evidence);
  const citationScans = printedCitationScans(notes);
  const wording = groupWording(notes);
  const wordingGroups = [...wording.values()].filter(group => group.length > 1).map(group => group.map(note => note.id));
  const html = renderSources(notes, bibliography, scanMatches, citationScans, wording);
  const json = JSON.stringify({ version: 1, document: 'thesis', title: DOCUMENTS[0].title,
    canonical: 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/kissinger_thesis.html',
    notes: notes.map(({ html: _html, ...note }) => note), scanMatches, citationScans, wordingGroups }, null, 2) + '\n';
  const outputs = new Map([['sources.html', html], ['docs/sources.html', html], ['sources.json', json], ['docs/sources.json', json]]);
  for (const name of ['sources.js', 'sources.css', 'source-collection.js']) outputs.set(`docs/assets/${name}`, await readFile(path.join(root, 'assets', name), 'utf8'));
  const stale = [];
  for (const [relative, value] of outputs) {
    let previous;
    try { previous = await readFile(path.join(root, relative), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (previous === value) continue;
    if (check) stale.push(relative);
    else { await mkdir(path.dirname(path.join(root, relative)), { recursive: true }); await writeFile(path.join(root, relative), value); }
  }
  if (stale.length) throw new Error(`Source explorer is stale. Run npm run build:\n${stale.join('\n')}`);
  return { notes: notes.length, references: notes.reduce((total, note) => total + note.references.length, 0), outputs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildSources({ check: process.argv.includes('--check') });
  console.log(`Sources: ${result.notes} notes and ${result.references} explicit references; both publishing roots synchronized`);
}
