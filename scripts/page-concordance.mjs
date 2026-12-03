// Original scan leaves and unique transcription witnesses. See scripts/index-scan.py.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

let cached;
export function readConcordance() {
  return cached ??= JSON.parse(readFileSync(new URL('../content/facsimile-index.json', import.meta.url), 'utf8'));
}
let passages;
export function passageEvidence() {
  return passages ??= JSON.parse(readFileSync(new URL('../content/facsimile-passages.json', import.meta.url), 'utf8'));
}

// The client uses its existing quotation checksum to reject a changed DOM,
// including when a reader extension has altered the text since the build.
export function scanChecksum(text) {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  return hash.toString(36);
}
export const scanUrl = 'https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant';
export const leafUrl = leaf => scanUrl + '/page/n' + leaf + '/mode/1up';
// Preserve the index fragment as the non-JavaScript destination. The comparison
// accepts a passage only when its evidence belongs to this exact scan leaf.
export function comparisonHref(leaf, passage, fragment = 'scan-n' + leaf) {
  return 'facsimile.html?compare=n' + leaf + (passage ? '&passage=' + encodeURIComponent(passage) : '') +
    '#' + encodeURIComponent(fragment);
}
const normalized = text => (text.match(/[A-Za-z0-9]+/g) || []).join(' ').toLowerCase();
const plain = items => (items || []).map(token => token.children ? plain(token.children)
  : ['text', 'code_inline'].includes(token.type) ? token.content
  : ['softbreak', 'hardbreak'].includes(token.type) ? ' ' : '').join('');

// Use the scan indexer's word boundaries, then slice the actual reader text so
// case, apostrophes, punctuation and internal whitespace survive in the URL.
export function exactScanPhrase(text, witness, runs) {
  const words = [...(text || '').matchAll(/[A-Za-z0-9]+/g)];
  const sought = witness.split(' ');
  let match;
  for (let i = 0; i + sought.length <= words.length; i++) {
    if (!sought.every((word, j) => words[i + j][0].toLowerCase() === word)) continue;
    if (match !== undefined) return null;
    match = i;
  }
  if (match === undefined || !runs.some(([start, end]) => start <= match && match + sought.length <= end)) return null;
  const last = words[match + sought.length - 1];
  const phrase = text.slice(words[match].index, last.index + last[0].length);
  return phrase.length <= 200 ? phrase : null;
}

export function scanLabel({ leaf, label }) {
  return label ? (/^(?:\d+|[IVX]+)$/.test(label) ? 'Printed page ' + label : label) : 'Scan leaf n' + leaf;
}

// Insert sibling links so the text hash, quotation positions and search corpus
// stay independent of edition navigation. Group leaves sharing a paragraph.
export function addPageConcordance(tokens, { xhtmlOut = false, passageTexts, noteScans = {} } = {}) {
  const byPassage = new Map();
  const evidence = new Map(Object.entries(passageEvidence()));
  const client = {};
  const leaves = readConcordance().leaves;
  const addMatch = (id, entry) => {
    if (!byPassage.has(id)) byPassage.set(id, new Map());
    // A primary index destination may also occur in the passage evidence.
    // Keep one navigation link per leaf without changing either witness.
    if (!byPassage.get(id).has(entry.leaf)) byPassage.get(id).set(entry.leaf, entry);
  };
  for (const entry of leaves) {
    if (entry.passage) addMatch(entry.passage, entry);
  }
  // Every additional matched paragraph needs a way back to its scan, including
  // paragraphs that no leaf selected as its primary index destination.
  for (const [id, record] of evidence) {
    for (const { leaf, witness } of record.pages) {
      const entry = leaves[leaf];
      if (!entry || entry.leaf !== leaf) throw new Error('Invalid facsimile leaf for ' + id);
      addMatch(id, { ...entry, witness });
    }
  }
  for (const [id, matches] of byPassage) {
    byPassage.set(id, [...matches.values()].sort((a, b) => a.leaf - b.leaf));
  }
  const result = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    result.push(token);
    if (token.type !== 'paragraph_close') continue;
    const open = tokens[i - 2];
    if (open?.type !== 'paragraph_open' || tokens[i - 1]?.type !== 'inline') continue;
    const id = open.attrGet('id');
    const matches = byPassage.get(id);
    const record = evidence.get(id);
    if (!matches && !record) continue;
    const original = plain(tokens[i - 1].children);
    passageTexts?.set(id, original);
    const text = normalized(original);
    if (record) {
      if (createHash('sha256').update(text).digest('hex') !== record.sha256) {
        throw new Error('Stale facsimile alignment in ' + id + '. Refresh with scripts/index-scan.py.');
      }
      if (!xhtmlOut) {
        // OCR coordinates stay in the source data. The reader needs only
        // transcription offsets and the leaf for each continuous word span.
        client[id] = [scanChecksum(text), ...record.pages.map(({ leaf, runs }) => [leaf, ...runs.flatMap(([start, end]) => [start, end])])];
      }
      evidence.delete(id);
    }
    if (!matches) continue;
    const words = ' ' + text + ' ';
    for (const { leaf, witness } of matches) {
      if (!words.includes(' ' + witness + ' ')) throw new Error('Facsimile witness mismatch in ' + id + ' for n' + leaf);
    }
    const links = matches.map(entry => {
      const image = '<a href="' + leafUrl(entry.leaf) + '">' + scanLabel(entry) + '</a>';
      const compare = comparisonHref(entry.leaf, id).replaceAll('&', '&amp;');
      return xhtmlOut ? image : image + ' (<a href="facsimile.html#scan-n' + entry.leaf + '" aria-label="Index entry for scan leaf n' + entry.leaf + '">index</a> · <a href="' + compare + '" aria-label="Compare this passage with scan leaf n' + entry.leaf + '">Compare</a>)';
    });
    const block = new token.constructor('html_block', '', 0);
    block.content = '<p class="related-reading scan-passage" data-reader-exclude=""><span>Original scan</span> ' + links.join(' · ') + '</p>\n';
    result.push(block);
    byPassage.delete(id);
  }
  if (byPassage.size) throw new Error('Missing facsimile passage ' + byPassage.keys().next().value);
  if (evidence.size) throw new Error('Missing facsimile alignment for ' + evidence.keys().next().value);
  if (!xhtmlOut) {
    const payload = { scanUrl, labels: readConcordance().leaves.map(entry => entry.label || null), passages: client, notes: noteScans };
    const data = new tokens[0].constructor('html_block', '', 0);
    data.content = '<script type="application/json" id="reader-scan-evidence" data-reader-exclude="">'
      + JSON.stringify(payload).replaceAll('<', '\\u003c') + '</script>\n';
    result.push(data);
  }
  return result;
}
