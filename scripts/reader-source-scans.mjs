import { readFileSync } from 'node:fs';
import { scanChecksum } from './page-concordance.mjs';
import { sourceScanMatches } from './source-facsimile.mjs';

// The reader already has the complete note text. Publish its original identity,
// allowed block anchors and checksum alongside the same witnesses as Sources.
// These are whole-note witnesses, not page assignments for selected words.
export function readerSourceScans(definitions, notes, evidence = JSON.parse(readFileSync(
  new URL('../content/facsimile-notes.json', import.meta.url), 'utf8'))) {
  const matches = sourceScanMatches(notes, evidence);
  const byLabel = new Map(definitions.map(definition => [definition.label, definition.tokens]));
  const result = {};
  for (const note of notes) {
    if (!matches[note.id]?.length) continue;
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
      pages: matches[note.id].map(({ leaf, witness }) => ({ leaf, witness })),
    };
  }
  return result;
}
