import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { printedCitationScans, sourceScanMatches } from './source-facsimile.mjs';
import { renderMarkdown } from './build-readers.mjs';
import { exactScanPhrase, readConcordance, passageEvidence, leafUrl, scanLabel, scanUrl } from './page-concordance.mjs';

const concordance = readConcordance();
const leaves = concordance.leaves;
const evidence = passageEvidence();
const byLeaf = new Map();
for (const [id, { pages }] of Object.entries(evidence)) {
  for (const { leaf, witness } of pages) {
    if (!byLeaf.has(leaf)) byLeaf.set(leaf, []);
    byLeaf.get(leaf).push({ id, witness });
  }
}
const passageTexts = new Map();
const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');
const { sourceNotes } = renderMarkdown(source, { xhtmlOut: true, pageConcordance: { passageTexts } });
const noteEvidence = JSON.parse(await readFile(new URL('../content/facsimile-notes.json', import.meta.url), 'utf8'));
const noteMatches = sourceScanMatches(sourceNotes, noteEvidence);
const notesByLeaf = new Map();
for (const { id, label, linked } of sourceNotes) {
  for (const { leaf, witness } of noteMatches[id] || []) {
    if (!notesByLeaf.has(leaf)) notesByLeaf.set(leaf, []);
    notesByLeaf.get(leaf).push({ id, label, linked, witness });
  }
}

const citationScans = printedCitationScans(sourceNotes);
const citationsByLeaf = new Map();
for (const note of sourceNotes) {
  for (const reference of note.references) {
    const scan = citationScans[reference.id];
    if (!scan) continue;
    if (!citationsByLeaf.has(scan.leaf)) citationsByLeaf.set(scan.leaf, []);
    citationsByLeaf.get(scan.leaf).push({ number: scan.number, referenceId: reference.id, note });
  }
}

function passageHref(id, leaf, witness) {
  const runs = evidence[id]?.pages.find(page => page.leaf === leaf)?.runs || [];
  const phrase = exactScanPhrase(passageTexts.get(id), witness, runs);
  const query = phrase ? '?' + new URLSearchParams({ q: phrase }) : '';
  return 'kissinger_thesis.html' + query + '#' + encodeURIComponent(id);
}

const groups = [];
for (let i = 0; i < leaves.length; i += 25) groups.push(leaves.slice(i, i + 25));
const sectionLabel = group => 'n' + group[0].leaf + '–n' + group.at(-1).leaf;
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
function matchedNotes(leaf) {
  const notes = notesByLeaf.get(leaf);
  if (!notes) return '';
  const items = notes.map(({ id, label, linked, witness }) =>
    `<li id="scan-n${leaf}-${esc(id)}" data-note-label="${esc(label)}"><a href="sources.html#${encodeURIComponent(id)}">Source note <code>[^${esc(label)}]</code></a> · <a href="kissinger_thesis.html#${encodeURIComponent(id)}">Read note in thesis</a>${linked ? '' : ' · Unlinked in the transcription'}<small>${esc(witness)}</small></li>`);
  return `<details><summary>${notes.length} matched source ${notes.length === 1 ? 'note' : 'notes'}</summary><ul>${items.join('')}</ul></details>`;
}
function printedNotes(leaf) {
  const citations = citationsByLeaf.get(leaf);
  if (!citations) return '';
  const items = citations.sort((a, b) => a.number - b.number).map(({ number, referenceId, note }) =>
    `<li id="scan-n${leaf}-note-${number}" data-printed-note="${number}"><a href="kissinger_thesis.html#${encodeURIComponent(referenceId)}">Note ${number} in the text</a> · <a href="sources.html#${encodeURIComponent(note.id)}">Source <code>[^${esc(note.label)}]</code></a></li>`);
  return `<details><summary>${items.length} verified printed ${items.length === 1 ? 'footnote' : 'footnotes'}</summary><ul>${items.join('')}</ul></details>`;
}
function row(entry) {
  const label = scanLabel(entry);
  const others = (byLeaf.get(entry.leaf) || []).filter(({ id }) => id !== entry.passage);
  const more = others.length ? '<details><summary>' + others.length + ' more matched passage' + (others.length === 1 ? '' : 's')
    + '</summary><ul>' + others.map(({ id, witness }) => '<li><a href="' + esc(passageHref(id, entry.leaf, witness)) + '">' + esc(witness) + '</a></li>').join('') + '</ul></details>' : '';
  const passage = entry.witness
    ? '<a href="' + esc(passageHref(entry.passage, entry.leaf, entry.witness)) + '">Read passage</a><small>' + esc(entry.witness) + '</small>' + more
    : 'No verified prose match';
  return '<tr id="scan-n' + entry.leaf + '" data-printed="' + esc(entry.label || '') + '"><th scope="row"><a href="#scan-n' + entry.leaf + '">n' + entry.leaf + '</a></th><td>' + (entry.label ? esc(label) : '—') + '</td><td>' + passage + printedNotes(entry.leaf) + matchedNotes(entry.leaf) + '</td><td><a href="' + leafUrl(entry.leaf) + '" aria-label="Open scan leaf n' + entry.leaf + '">Open scan</a></td></tr>';
}
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Scanned typescript · The Meaning of History</title>
<link rel="stylesheet" href="assets/reader.css"><link rel="icon" href="favicon.svg">
<style>
main{max-width:64rem;margin:auto;padding:1.5rem clamp(.75rem,3vw,2rem) 4rem}h1,h2{font-family:Georgia,serif}p{max-width:76ch}nav{display:flex;gap:.6rem 1.2rem;flex-wrap:wrap}table{width:100%;border-collapse:collapse;text-align:left}th,td{vertical-align:top;padding:.55rem;border-bottom:1px solid var(--line)}small{display:block;color:var(--muted);max-width:46ch}tr:target,li:target{background:var(--accent-soft);outline:2px solid var(--accent)}@media(max-width:36rem){th,td{padding:.4rem .2rem}small{line-height:1.3}}@media print{nav{display:none}tr{break-inside:avoid}h2{break-after:avoid}}
#page-lookup{margin:1.5rem 0}#page-lookup label{display:block;font-weight:600}#page-lookup input,#page-lookup button{font:inherit;padding:.4em .6em}#page-lookup-results{margin-block:.35rem}
</style><script src="assets/facsimile.js" defer></script></head><body><main><nav aria-label="Edition navigation"><a href="index.html">Home</a><a href="kissinger_thesis.html">Read the thesis</a><a href="sources.html">Source notes</a><a href="${scanUrl}">Original typescript</a></nav>
<h1>Scanned typescript</h1><p>Find a readable thesis passage corresponding to a page of the original scan. Each passage link has a ten-word match found on one leaf in the Archive OCR and in one main-text paragraph. The words shown are normalized for matching. Open a passage to highlight the matching phrase in the transcription. A passage can extend across several printed pages.</p>
<p>${leaves.filter(row => row.witness).length} of ${leaves.length} scan leaves have a matched passage. ${Object.keys(evidence).length} main-text paragraphs have verified word matches. Expand a row’s additional passages to see their matching words. Every leaf opens its original image on the Internet Archive. Printed numbers are shown where verified. The scan viewer identifies leaves starting at n0.</p>
<p>${Object.keys(noteMatches).length} source notes have matching words on ${notesByLeaf.size} scan leaves. Expand “matched source notes” to read those words and open the full notes. A match locates the shown words within a note, which may span pages; it does not establish page positions for other selected words. The catalog entry lists explicit references in the transcription without inferring missing citing passages.</p>
<p>For ${Object.keys(citationScans).length} verified footnotes, the printed number opens its exact marker in the thesis. Look up a citation such as “96, note 2”, or expand the printed footnotes on a page.</p>
<form id="page-lookup" hidden><label for="page-number">Find a printed page, scan leaf, or source note</label><input id="page-number" name="page" required placeholder="260, III, n267, or [^arg-7]" size="26"> <button type="submit">Go to page</button><div id="page-lookup-results" role="status"></div></form>
<nav aria-label="Jump to scan leaves">${groups.map(group => '<a href="#group-' + group[0].leaf + '">' + sectionLabel(group) + '</a>').join(' ')}</nav>
${groups.map(group => '<section><h2 id="group-' + group[0].leaf + '">Scan leaves ' + sectionLabel(group) + '</h2><table><thead><tr><th scope="col">Leaf</th><th scope="col">Typescript page</th><th scope="col">Transcription</th><th scope="col">Image</th></tr></thead><tbody>' + group.map(row).join('\n') + '</tbody></table></section>').join('\n')}
<p>Text matches use the <a href="${esc(concordance.source)}">Archive OCR for this scan</a>.</p></main></body></html>\n`;
const script = await readFile(new URL('../assets/facsimile.js', import.meta.url), 'utf8');
for (const [name, content] of [['facsimile.html', html], ['docs/facsimile.html', html], ['docs/assets/facsimile.js', script]]) {
  const file = fileURLToPath(new URL('../' + name, import.meta.url));
  const old = await readFile(file, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (old !== content) {
    if (process.argv.includes('--check')) throw new Error('Stale or missing ' + name);
    await writeFile(file, content);
  }
}
