// Original scan leaves and unique transcription witnesses. See scripts/index-scan.py.
import { readFileSync } from 'node:fs';

let cached;
export function readConcordance() {
  return cached ??= JSON.parse(readFileSync(new URL('../content/facsimile-index.json', import.meta.url), 'utf8'));
}
export const scanUrl = 'https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant';
export const leafUrl = leaf => scanUrl + '/page/n' + leaf + '/mode/1up';
const normalized = text => (text.toLowerCase().match(/[a-z0-9]+/g) || []).join(' ');
const plain = items => (items || []).map(token => token.children ? plain(token.children)
  : ['text', 'code_inline'].includes(token.type) ? token.content
  : ['softbreak', 'hardbreak'].includes(token.type) ? ' ' : '').join('');

export function scanLabel({ leaf, label }) {
  return label ? (/^(?:\d+|[IVX]+)$/.test(label) ? 'Printed page ' + label : label) : 'Scan leaf n' + leaf;
}

// Insert sibling links so the text hash, quotation positions and search corpus
// stay independent of edition navigation. Group leaves sharing a paragraph.
export function addPageConcordance(tokens, { xhtmlOut = false } = {}) {
  const byPassage = new Map();
  for (const entry of readConcordance().leaves) {
    if (!entry.passage) continue;
    if (!byPassage.has(entry.passage)) byPassage.set(entry.passage, []);
    byPassage.get(entry.passage).push(entry);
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
    if (!matches) continue;
    const words = ' ' + normalized(plain(tokens[i - 1].children)) + ' ';
    for (const { leaf, witness } of matches) {
      if (!words.includes(' ' + witness + ' ')) throw new Error('Facsimile witness mismatch in ' + id + ' for n' + leaf);
    }
    const links = matches.map(entry => {
      const image = '<a href="' + leafUrl(entry.leaf) + '">' + scanLabel(entry) + '</a>';
      return xhtmlOut ? image : image + ' (<a href="facsimile.html#scan-n' + entry.leaf + '" aria-label="Index entry for scan leaf n' + entry.leaf + '">index</a>)';
    });
    const block = new token.constructor('html_block', '', 0);
    block.content = '<p class="related-reading scan-passage" data-reader-exclude=""><span>Original scan</span> ' + links.join(' · ') + '</p>\n';
    result.push(block);
    byPassage.delete(id);
  }
  if (byPassage.size) throw new Error('Missing facsimile passage ' + byPassage.keys().next().value);
  return result;
}
