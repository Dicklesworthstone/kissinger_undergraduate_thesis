// Printed pp. 187–189 and 199–201: four page continuations were attached
// to the footnote above them in the earlier transcription. The corrected
// Markdown restores the prose and uses the references from those pages.
// Retain published passage IDs on the shortened notes. Other definitions
// contain the same short text and must keep their own original IDs.
const publishedPassages = new Map([
  ['to-29', 'p-7196673d0c85'],
  ['to-32', 'p-55248d4d9e2c'],
  ['to-3_3', 'p-d307e9b96bc3'],
  ['to-5_3', 'p-a01ed9ca764e'],
]);

// The affected references were each the last use of an unrelated numbered
// note. Its other occurrences, and every previously numbered note, survive.
const previousReferences = new Map([
  ['to-33_2', 'fnref159:1'],
  ['to-4_3', 'fnref130:2'],
  ['to-5_3', 'fnref131:2'],
  ['to-6_3', 'fnref132:2'],
]);

// The six notes missing from printed pp. 136–137 and 182 were transcribed
// directly from the facsimile. Append these after the four earlier recoveries.
const addedNotes = new Set(['to-p136-1', 'to-p136-2', 'to-p136-3', 'to-p137-1', 'to-p137-2', 'to-p182-1']);

export function preserveRecoveredNoteLinks(md) {
  md.core.ruler.before('footnote_tail', 'published_toynbee_coordinates', (state) => {
    const notes = state.env.footnotes;
    if (!notes?.list || ![...previousReferences.keys()].every(label => notes.refs?.[':' + label] >= 0)) return;
    // Allocate the newly linked notes at the end, keeping old fnN citations
    // attached to the same definitions. The plugin builds backlinks from this list.
    const existing = notes.list.filter(note => !previousReferences.has(note.label) && !addedNotes.has(note.label));
    const recovered = notes.list.filter(note => previousReferences.has(note.label));
    const added = notes.list.filter(note => addedNotes.has(note.label));
    const ordered = existing.concat(recovered, added);
    const positions = new Map(ordered.map((note, index) => [note, index]));
    const renumber = notes.list.map(note => positions.get(note));
    notes.list = ordered;
    for (const note of ordered) {
      if (typeof note.label === 'string') notes.refs[':' + note.label] = positions.get(note);
    }
    function renumberRefs(tokens) {
      for (const token of tokens || []) {
        if (token.type === 'footnote_ref') token.meta.id = renumber[token.meta.id];
        if (token.children) renumberRefs(token.children);
      }
    }
    renumberRefs(state.tokens);
    for (const note of ordered) renumberRefs(note.tokens);
    for (const definition of state.env.sourceNoteDefinitions) {
      const passageId = publishedPassages.get(definition.label);
      if (passageId && definition.tokens[0]?.type === 'paragraph_open') {
        definition.tokens[0].meta = { ...definition.tokens[0].meta, publishedPassageId: passageId };
      }
    }
    const aliases = new Map();
    for (const [label, id] of previousReferences) {
      const [number, occurrence] = id.slice('fnref'.length).split(':').map(Number);
      // A future citation may occupy this historical occurrence again.
      if ((ordered[number - 1]?.count ?? 0) <= occurrence) aliases.set(label, id);
    }
    state.env.recoveredToynbeeReferences = aliases;
  });

  const original = md.renderer.rules.footnote_ref;
  md.renderer.rules.footnote_ref = (tokens, idx, options, env, renderer) => {
    const reference = tokens[idx].meta;
    const previous = !reference.subId && env.recoveredToynbeeReferences?.get(reference.label);
    const alias = previous ? `<span id="${previous}" aria-hidden="true"></span>` : '';
    return alias + original(tokens, idx, options, env, renderer);
  };
}
