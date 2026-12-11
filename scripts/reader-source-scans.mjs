import { readFileSync } from 'node:fs';
import { comparisonHref, scanChecksum } from './page-concordance.mjs';
import { sourceReferenceId } from './source-catalog.mjs';
import { sourceScanMatches } from './source-facsimile.mjs';

// The reader already has the complete note text. Publish its original identity,
// allowed block anchors and checksum alongside the same witnesses as Sources.
// These are whole-note witnesses, not page assignments for selected words.
export function readerSourceScans(definitions, notes, evidence = JSON.parse(readFileSync(
  new URL('../content/facsimile-notes.json', import.meta.url), 'utf8')), locations = {}) {
  const matches = sourceScanMatches(notes, evidence);
  const byLabel = new Map(definitions.map(definition => [definition.label, definition.tokens]));
  const result = {};
  for (const note of notes) {
    // A printed number identifies a reference, independently of where the
    // wording matches. Keep every occurrence even if two share a scan leaf.
    const markers = (note.references || []).flatMap(({ id }) => {
      const scan = locations[id];
      return scan ? [{ referenceId: id, leaf: scan.leaf, number: scan.number }] : [];
    });
    if (!matches[note.id]?.length && !markers.length) continue;
    const passages = [...new Set((byLabel.get(note.label) || []).flatMap(token => {
      const id = token.attrGet('id') || token.meta?.passageId;
      return id && (token.attrGet('data-passage') !== null || token.type === 'heading_open' ||
        token.type === 'fence' || token.type === 'code_block') ? [id] : [];
    }))];
    if (!passages.length) throw new Error('No reading blocks for scan-matched source note ' + note.id);
    const words = (note.text.match(/[A-Za-z0-9]+/g) || []).join(' ').toLowerCase();
    result[note.id] = {
      label: note.label,
      checksum: scanChecksum(words),
      passages,
      pages: (matches[note.id] || []).map(({ leaf, witness }) => ({ leaf, witness })),
      markers,
    };
  }
  return result;
}

// Put the printed location beside the backlink for the occurrence it documents.
// Exclude editorial navigation from searchable text and saved quotation offsets.
export function addPrintedCitationLinks(md, notes, locations) {
  const noteByReference = new Map(notes.flatMap(note => note.references.map(ref => [ref.id, note.id])));
  const backlink = md.renderer.rules.footnote_anchor;
  md.renderer.rules.footnote_anchor = (tokens, index, options, env, renderer) => {
    const html = backlink(tokens, index, options, env, renderer);
    const ref = sourceReferenceId(tokens[index].meta);
    const scan = locations[ref];
    if (!scan) return html;
    const compare = comparisonHref(scan.leaf, noteByReference.get(ref), `scan-n${scan.leaf}-note-${scan.number}`).replaceAll('&', '&amp;');
    return html + `<span data-printed-citation="${ref}" data-reader-exclude=""> · <a href="${scan.url}">Printed page ${scan.page}, note ${scan.number}</a> (<a href="facsimile.html#scan-n${scan.leaf}-note-${scan.number}">index</a> · <a href="${compare}" aria-label="Compare source note with printed page ${scan.page}, note ${scan.number}">Compare</a>)</span>`;
  };
}
