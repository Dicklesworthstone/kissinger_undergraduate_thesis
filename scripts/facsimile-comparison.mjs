import { createHash } from 'node:crypto';
import { exactScanPhrase, scanLabel } from './page-concordance.mjs';

const normalized = text => (text.match(/[A-Za-z0-9]+/g) || []).join(' ').toLowerCase();

// Build the comparison from the same checked text as the reader. A passage is
// a complete paragraph, not a reconstruction of the words on one printed page.
// Keep note-text witnesses separate from verified printed citation positions:
// a short printed note can have a known position without a ten-word text match.
export function buildFacsimileComparison({ leaves, evidence, passageTexts, sourceNotes,
  noteMatches = {}, citationScans = {} }) {
  if (!Array.isArray(leaves) || !leaves.length || leaves.some((entry, index) => entry.leaf !== index)) {
    throw new Error('Comparison scan leaves must be in complete scan order.');
  }
  const pages = leaves.map(entry => ({ leaf: entry.leaf, label: scanLabel(entry), passages: [], notes: [] }));
  const passages = Object.create(null);
  const notes = Object.create(null);
  const byNote = new Map();
  const byReference = new Map();
  const pageFor = leaf => {
    if (!Number.isSafeInteger(leaf) || !pages[leaf]) throw new Error('Unknown comparison scan leaf: ' + leaf);
    return pages[leaf];
  };
  for (const note of sourceNotes) {
    if (!note || typeof note.id !== 'string' || typeof note.label !== 'string' ||
        typeof note.text !== 'string' || typeof note.linked !== 'boolean' ||
        !Array.isArray(note.references) || byNote.has(note.id)) {
      throw new Error('Invalid or duplicate comparison source note.');
    }
    byNote.set(note.id, note);
    for (const reference of note.references) {
      if (!reference || typeof reference.id !== 'string' || typeof reference.passageId !== 'string' ||
          typeof reference.section !== 'string' || byReference.has(reference.id)) {
        throw new Error('Invalid or duplicate comparison citation.');
      }
      byReference.set(reference.id, { note, reference });
    }
  }

  function includePassage(id, leaf, witness) {
    const page = pageFor(leaf);
    const text = passageTexts.get(id);
    const record = evidence[id];
    const match = record?.pages.find(candidate => candidate.leaf === leaf);
    if (typeof text !== 'string' || !match ||
        createHash('sha256').update(normalized(text)).digest('hex') !== record.sha256) {
      throw new Error('Missing or stale comparison paragraph: ' + id);
    }
    const phrase = exactScanPhrase(text, witness, match.runs);
    if (!phrase) throw new Error('Unverified comparison witness: ' + id + ' on n' + leaf);
    if (!page.passages.some(passage => passage.id === id)) page.passages.push({ id, witness: phrase });
    passages[id] = { text };
  }

  // The primary destination remains first. Other matches keep transcription
  // order, even when a paragraph crosses several leaves or labels repeat.
  for (const entry of leaves) {
    if (entry.passage) includePassage(entry.passage, entry.leaf, entry.witness);
  }
  for (const [id, record] of Object.entries(evidence)) {
    for (const { leaf, witness } of record.pages) includePassage(id, leaf, witness);
  }

  function includeNote(id, leaf) {
    const original = byNote.get(id);
    if (!original) throw new Error('Unknown comparison source note: ' + id);
    const page = pageFor(leaf);
    let note = page.notes.find(candidate => candidate.id === id);
    if (!note) {
      note = { id, witness: null, citations: [] };
      page.notes.push(note);
    }
    notes[id] = { label: original.label, text: original.text, linked: original.linked };
    return note;
  }

  for (const [id, matches] of Object.entries(noteMatches)) {
    const text = byNote.get(id)?.text;
    for (const { leaf, witness } of matches) {
      const start = typeof text === 'string' && typeof witness === 'string' && witness ? text.indexOf(witness) : -1;
      if (start < 0 || text.indexOf(witness, start + 1) !== -1) {
        throw new Error('Unverified comparison source-note witness: ' + id);
      }
      const note = includeNote(id, leaf);
      if (note.witness !== null) throw new Error('Duplicate comparison source-note witness: ' + id);
      note.witness = witness;
    }
  }

  const printedPositions = new Set();
  for (const [id, scan] of Object.entries(citationScans)) {
    const occurrence = byReference.get(id);
    const page = pageFor(scan.leaf);
    if (!occurrence || !Number.isSafeInteger(scan.number) || scan.number < 1 ||
        String(scan.page) !== leaves[scan.leaf].label || printedPositions.has(page.leaf + ':' + scan.number)) {
      throw new Error('Unverified comparison printed citation: ' + id);
    }
    printedPositions.add(page.leaf + ':' + scan.number);
    includeNote(occurrence.note.id, page.leaf).citations.push({
      number: scan.number, referenceId: id, passageId: occurrence.reference.passageId,
      section: occurrence.reference.section,
    });
  }
  for (const page of pages) {
    for (const note of page.notes) note.citations.sort((left, right) => left.number - right.number);
  }
  return { version: 1, pages, passages, notes };
}
