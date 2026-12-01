import { createHash } from 'node:crypto';
import { exactScanPhrase, leafUrl, readConcordance, scanLabel } from './page-concordance.mjs';

// Match the wording of each preserved definition independently of its citations.
// Shared note wording can legitimately point several transcription labels to
// the same image. It does not establish a missing reference in the main text.
export function sourceScanMatches(notes, evidence) {
  const remaining = new Map(Object.entries(evidence));
  const leaves = readConcordance().leaves;
  const matches = {};
  for (const note of notes) {
    const record = remaining.get(note.id);
    if (!record) continue;
    const text = (note.text.match(/[A-Za-z0-9]+/g) || []).join(' ').toLowerCase();
    if (createHash('sha256').update(text).digest('hex') !== record.sha256) {
      throw new Error('Stale scan evidence for ' + note.id + '. Refresh with scripts/index-scan.py.');
    }
    matches[note.id] = record.pages.map(({ leaf, witness, runs }) => {
      const page = leaves[leaf];
      const phrase = exactScanPhrase(note.text, witness, runs);
      if (!page || page.leaf !== leaf || !phrase) throw new Error('Invalid source scan match for ' + note.id);
      return { leaf, label: scanLabel(page), witness: phrase, url: leafUrl(leaf) };
    });
    remaining.delete(note.id);
  }
  if (remaining.size) throw new Error('Scan evidence names a missing source note ' + remaining.keys().next().value);
  return matches;
}
