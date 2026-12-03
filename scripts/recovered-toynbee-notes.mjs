// The original numbered links were published before collation with the scan.
// Keep each fnN on its definition and each fnrefN on its original occurrence
// when a mistaken reference is reassigned or a missing note is restored.
const publishedPassages = new Map([
  ['ka-9', 'p-1ab1ed42cd90'],
  ['ka-15', 'p-548271db5a74'],
  ['sp-24_2', 'p-3eb5cc3af1bb'],
  ['sp-28_2', 'p-3eb5cc3af1bb-2'],
  ['to-29', 'p-7196673d0c85'],
  ['to-32', 'p-55248d4d9e2c'],
  ['to-3_3', 'p-d307e9b96bc3'],
  ['to-5_3', 'p-a01ed9ca764e'],
  ['to-1', 'p-cf423e77a062'],
  ['to-36', 'p-33d913b4018d'],
  ['to-3_2', 'p-1e4ed5e72363'],
  ['to-21_2', 'p-d1ff472fbf82'],
  ['2_3', 'p-3fb02e4cf943'], ['2_11', 'p-3fb02e4cf943-2'],
  ['2_5', 'p-5c9276f47da9'], ['2_13', 'p-5c9276f47da9-2'],
  ['2_7', 'p-9fe3f0400733'], ['2_15', 'p-9fe3f0400733-2'],
  ['3', 'p-1ea1f3ea8de8'], ['3_3', 'p-1ea1f3ea8de8-2'],
  ['1_11', 'p-7290113cee1b'], ['1_27', 'p-7290113cee1b-2'],
  ['1_13', 'p-b16da80ce302'], ['1_29', 'p-b16da80ce302-2'],
  // The thirty-five generic placeholders on printed pp. 54–73 had identical
  // text. Retain every published paragraph even after restoring the originals.
  ['sp-3e', 'p-d01088d98f1b'],
  ['sp-1f', 'p-d01088d98f1b-2'],
  ['sp-2f', 'p-d01088d98f1b-3'],
  ['sp-1g', 'p-d01088d98f1b-4'],
  ['sp-2g', 'p-d01088d98f1b-5'],
  ['sp-3f', 'p-d01088d98f1b-6'],
  ['sp-4b', 'p-d01088d98f1b-7'],
  ['sp-1h', 'p-d01088d98f1b-8'],
  ['sp-2h', 'p-d01088d98f1b-9'],
  ['sp-1i', 'p-d01088d98f1b-10'],
  ['sp-1j', 'p-d01088d98f1b-11'],
  ['sp-1k', 'p-d01088d98f1b-12'],
  ['sp-2i', 'p-d01088d98f1b-13'],
  ['sp-3g', 'p-d01088d98f1b-14'],
  ['sp-4c', 'p-d01088d98f1b-15'],
  ['sp-5a', 'p-d01088d98f1b-16'],
  ['sp-1l', 'p-d01088d98f1b-17'],
  ['sp-1m', 'p-d01088d98f1b-18'],
  ['sp-2j', 'p-d01088d98f1b-19'],
  ['sp-3h', 'p-d01088d98f1b-20'],
  ['sp-4d', 'p-d01088d98f1b-21'],
  ['sp-1n', 'p-d01088d98f1b-22'],
  ['sp-1o', 'p-d01088d98f1b-23'],
  ['sp-1p', 'p-d01088d98f1b-24'],
  ['sp-1q', 'p-d01088d98f1b-25'],
  ['sp-2k', 'p-d01088d98f1b-26'],
  ['sp-1s', 'p-d01088d98f1b-27'],
  ['sp-1t', 'p-d01088d98f1b-28'],
  ['sp-2l', 'p-d01088d98f1b-29'],
  ['sp-1u', 'p-d01088d98f1b-30'],
  ['sp-2m', 'p-d01088d98f1b-31'],
  ['sp-1v', 'p-d01088d98f1b-32'],
  ['sp-2o', 'p-d01088d98f1b-33'],
  ['sp-1x', 'p-d01088d98f1b-34'],
  ['sp-2q', 'p-d01088d98f1b-35'],
  ['sp-4_3', 'p-420ea760f30f'],
  ['sp-5_3', 'p-31d4fdecd316'],
  ['sp-6_3', 'p-ab35b59f1e55-2'],
  ['sp-7_2', 'p-b594f0b8854e'],
  ['to-29_2', 'p-d276fee61b67-2'],
  ['to-35_2', 'p-a6f3a6b02cae'],
]);

const previousReferences = new Map([
  ['to-33_2', 'fnref159:1'],
  ['to-4_3', 'fnref130:2'],
  ['to-5_3', 'fnref131:2'],
  ['to-6_3', 'fnref132:2'],
]);
const addedNotes = new Set(['to-p136-1', 'to-p136-2', 'to-p136-3', 'to-p137-1', 'to-p137-2', 'to-p182-1']);

// Printed pp. 32–44. These nineteen corrected markers were previously the
// first occurrences of sp-1 through sp-19, respectively. Later uses kept the
// original labels and therefore retain occurrence suffixes :1, :2, etc.
const spenglerLabels = [
  'sp-1_2', 'sp-2_2', 'sp-3_2', 'sp-4_2', 'sp-5_2', 'sp-6_2', 'sp-p39-1',
  'sp-8_3', 'sp-9_2', 'sp-10_3', 'sp-11_3', 'sp-12_2', 'sp-13_2', 'sp-14_2',
  'sp-15_2', 'sp-16_2', 'sp-17_2', 'sp-18_2', 'sp-19_2',
];
// Newly transcribed notes from printed pp. 4, 196 and 307 follow the Spengler corrections.
const laterNotes = new Set(['arg-p4-2', 'to-p196-1', 'ka-p307-1']);
const previousLabel = new Map(spenglerLabels.map((label, i) => [label, 'sp-' + (i + 1)]));

// On pp. 298–302 seven Kant citations had been paired with the later
// responsibility chapter. The nine principles and Whitehead exchanged notes.
const kantLabels = new Map([
  ['ka-10_2', 'ka-10'], ['ka-11_2', 'ka-11'], ['ka-12_2', 'ka-12'],
  ['ka-13_2', 'ka-13'], ['ka-14_2', 'ka-14'], ['ka-15_2', 'ka-15'],
  ['ka-16_2', 'ka-16'], ['ka-16', 'ka-16_2'],
]);

// Printed pp. 162–181 reused the Genesis labels for twenty Growth notes.
// These were the second occurrences, so keep the first Genesis markers and
// skip :1 for any later uses while retaining :1 at the corrected Growth marker.
const growthLabels = new Map(Array.from({length: 20}, (_, i) => ['to-' + (i + 2) + '_2', 'to-' + (i + 2)]));
const growthAddedNotes = new Set(['to-p181-2']);

// Printed pp. 263, 275 and 287: citations embedded in misplaced body text
// and repeated generic markers pointed to unrelated notes. Each corrected
// label keeps its former marker location, including transcription variants.
const continuationReferences = new Map([
  ['1_9', 'fnref223:1'], ['2_6', 'fnref224:1'],
  ['1_11', 'fnref248:5'], ['1_14', 'fnref252:5'],
  ['1_25', 'fnref223:2'], ['2_14', 'fnref224:2'], ['3_3', 'fnref247:1'],
  ['1_27', 'fnref268:5'], ['1_30', 'fnref272:5'],
]);

// Printed pp. 96–132: missing political citations and displaced conclusion
// notes. Keep the seventeen previously numbered definitions in their published
// slots, including sp-24_2, whose only marker belonged to a different note.
const spenglerPoliticsSlots = new Set([
  'sp-44', 'sp-45_2', 'sp-38', 'sp-39_2', 'sp-46_2', 'sp-40_2', 'sp-11_2',
  'sp-24_2', 'sp-30_2', 'sp-31_2', 'sp-35_2', 'sp-42_2', 'sp-44_2',
  'sp-47', 'sp-48', 'sp-50', 'sp-52',
]);
const spenglerPoliticsAdded = new Set([
  'sp-41', 'sp-42', 'sp-43', 'sp-45', 'sp-46', 'sp-39', 'sp-40',
  'sp-8_2', 'sp-10_2', 'sp-20_2', 'sp-21_2', 'sp-22_2', 'sp-23_2',
  'sp-24_3', 'sp-25_2', 'sp-26_2', 'sp-27_2', 'sp-28_2', 'sp-29_2',
  'sp-32_2', 'sp-33_2', 'sp-34_2', 'sp-36_2', 'sp-37_2', 'sp-38_2',
  'sp-41_2', 'sp-43_2', 'sp-49', 'sp-51', 'sp-p132-1',
]);
const spenglerPoliticsSkippedFirst = new Set(['sp-44', 'sp-45_2', 'sp-46_2', 'sp-40_2', 'sp-11_2']);
// Some corrected citations are later occurrences of an already linked note.
// Key aliases by the published occurrence, not just the definition label.
const spenglerPoliticsReferences = new Map([
  ['sp-46:0', ['fnref110']], ['sp-38:0', ['fnref111']],
  ['sp-1:1', ['fnref114']], ['sp-2:1', ['fnref115']],
  ['sp-13:2', ['fnref116']], ['sp-17:2', ['fnref31:2']],
  ['sp-20_2:0', ['fnref37:2']], ['sp-21_2:0', ['fnref93:1']],
  ['sp-23_2:0', ['fnref94:1']], ['sp-24_3:0', ['fnref95:1', 'fnref117']],
]);

// Printed pp. 381–382 reused the second occurrences of three Appendix notes.
// Activate each correction only when its newly transcribed definition is cited.
const appendixConclusionLabels = new Map([
  ['ap-p381-1', 'sr-1'], ['ap-p382-1', 'sr-2'], ['ap-p382-2', 'sr-3'],
]);

// Printed pp. 74–75: the art, physics and dynasties citations reused the
// second occurrences of four political notes. Keep their old marker aliases
// and the later political citations' occurrence suffixes.
const spenglerSoulLabels = new Map([
  ['sp-4_3', 'sp-4'], ['sp-5_3', 'sp-5'], ['sp-6_3', 'sp-6'], ['sp-7_2', 'sp-7'],
]);

// Printed pp. 184–204 restore nine dropped Breakdown notes and four
// Disintegration references that led to other parts of Toynbee's argument.
const toynbeeBreakdownNotes = new Set([
  'to-p184-1', 'to-p184-2', 'to-p184-3', 'to-p185-1', 'to-p185-2', 'to-p186-1',
  'to-p194-1', 'to-p194-2', 'to-p195-1', 'to-p198-1', 'to-2_3', 'to-3_3', 'to-11_4',
]);
const disintegrationAliases = new Map([
  ['to-p198-1', 'fnref162:1'], ['to-2_3', 'fnref128:2'],
  ['to-3_3', 'fnref129:2'], ['to-11_4', 'fnref174'],
]);

// On pp. 78 and 80 the crystal metaphor and the discussion of Russia
// shared labels with four later political notes. Keep each published link
// at the passage or definition it identified before the correction.
const pseudoMorphosisLabels = new Map([
  ['sp-p78-1', 'sp-9'], ['sp-p80-1', 'sp-12'], ['sp-p80-2', 'sp-13'], ['sp-p80-3', 'sp-14'],
]);

// Printed pp. 157–160: the first occurrences of six Breakdown labels were
// actually Genesis citations. Five have surviving note text; the sixth
// retains the editorial explanation of the missing printed note.
const genesisLabels = new Map([
  ['to-29_2', 'to-29'], ['to-30_2', 'to-30'], ['to-31_2', 'to-31'],
  ['to-32_2', 'to-32'], ['to-34_2', 'to-34'], ['to-35_2', 'to-35'],
]);

// Printed pp. 260–272: nine Introduction and metaphysics citations had reused
// later Kant notes. The existing unlinked definitions serve both the canonical
// text and its transcription variant. Retain each occurrence's published link.
const kantIntroductionNotes = new Set([
  '1_34', '2_17', '1_37', '2_20', '1_38', '1_39', '2_21', '3_6', '1_33',
]);
const kantIntroductionSlots = [
  ['1_10', '2_7', '3_2'], ['1_26', '2_15', '3_4'],
];
const kantIntroductionSkipped = new Map([
  ['1_8', 1], ['2_5', 1], ['1_10', 4], ['2_7', 2], ['3_2', 1],
  ['1_24', 1], ['2_13', 1], ['1_26', 4], ['2_15', 2], ['3_4', 1],
]);
const kantIntroductionReferences = new Map([
  ['1_34:0', 'fnref245'], ['1_34:1', 'fnref266'],
  ['2_17:0', 'fnref246'], ['2_17:1', 'fnref267'],
  ['1_37:0', 'fnref248'], ['1_37:1', 'fnref268'],
  ['2_20:0', 'fnref249'], ['2_20:1', 'fnref269'],
  ['1_38:0', 'fnref248:1'], ['1_38:1', 'fnref268:1'],
  ['1_39:0', 'fnref248:2'], ['1_39:1', 'fnref268:2'],
  ['2_21:0', 'fnref249:1'], ['2_21:1', 'fnref269:1'],
  ['3_6:0', 'fnref250'], ['3_6:1', 'fnref270'],
  ['1_33:0', 'fnref248:3'], ['1_33:1', 'fnref268:3'],
]);

// Printed pp. 279–284 reused later moral and political notes. The six surviving
// definitions and the explicitly unresolved p. 282 marker serve both retained
// transcriptions. The scan also reverses pp. 289 and 290: reserve the old note
// numbers when restoring the argument to its printed page order.
const kantMoralNotes = new Set([
  '1_40', '1_41', '1_42', '2_22', 'ka-p282-3', '1_43', '2_23',
]);
const kantMoralSlots = [
  ['1_13', '2_8', '1_15', '1_16'], ['1_29', '2_16', '1_31', '1_32'],
];
const kantMoralSkipped = new Map([
  ['1_13', 4], ['2_8', 2], ['3_2', 1],
  ['1_29', 4], ['2_16', 2], ['3_4', 1],
  ['1_15', 1], ['1_16', 1], ['1_31', 1], ['1_32', 1],
]);
const kantMoralReferences = new Map([
  ['1_40:0', 'fnref252'], ['1_40:1', 'fnref272'],
  ['1_41:0', 'fnref252:1'], ['1_41:1', 'fnref272:1'],
  ['1_42:0', 'fnref252:2'], ['1_42:1', 'fnref272:2'],
  ['2_22:0', 'fnref253'], ['2_22:1', 'fnref273'],
  ['ka-p282-3:0', 'fnref250:1'], ['ka-p282-3:1', 'fnref270:1'],
  ['1_43:0', 'fnref252:3'], ['1_43:1', 'fnref272:3'],
  ['2_23:0', 'fnref253:1'], ['2_23:1', 'fnref273:1'],
]);
const kantMovedMarkers = new Map([
  ['1_15', ['equate empirical reality with morality.', 'fnref254']],
  ['1_31', ['equate empirical reality with morality.', 'fnref274']],
  ['1_16', ['concept of duty is acknowledged.”', 'fnref255']],
  ['1_32', ['concept of duty is acknowledged.”', 'fnref275']],
]);

export function preserveRecoveredNoteLinks(md) {
  md.core.ruler.before('footnote_tail', 'published_note_coordinates', (state) => {
    const notes = state.env.footnotes;
    if (!notes?.list || ![...previousReferences.keys()].every(label => notes.refs?.[':' + label] >= 0)) return;
    const spengler = notes.refs[':sp-p39-1'] >= 0 ? previousLabel : new Map();
    const kant = notes.refs[':ka-10_2'] >= 0 ? kantLabels : new Map();
    const growth = notes.refs[':to-p181-2'] >= 0 ? growthLabels : new Map();
    const politics = notes.refs[':sp-p132-1'] >= 0;
    const appendix = new Map([...appendixConclusionLabels].filter(([label]) => notes.refs[':' + label] >= 0));
    const souls = new Map([...spenglerSoulLabels].filter(([label]) => notes.refs[':' + label] >= 0));
    const pseudoMorphosis = new Map([...pseudoMorphosisLabels].filter(([label]) => notes.refs[':' + label] >= 0));
    const displacedSecond = new Map([...souls, ...pseudoMorphosis]);
    const genesis = notes.refs[':to-29_2'] >= 0 ? genesisLabels : new Map();
    const reassigned = new Map([...spengler, ...kant, ...genesis]);
    const breakdown = notes.refs[':to-p184-1'] >= 0;
    const kantIntroduction = [...kantIntroductionNotes].every(label => notes.refs[':' + label] >= 0);
    const kantMoral = [...kantMoralNotes].every(label => notes.refs[':' + label] >= 0);
    const slots = new Set();
    for (const {label} of notes.list) {
      // On p. 359 the printed Stebbing citations reverse two published
      // note numbers. The restored p. 360 reference uses the next free
      // number after all previously published definitions.
      if (label === 'ka-11_3') continue;
      if (label === 'ka-9_3' && notes.refs[':ka-8_3'] >= 0) slots.add('ka-8_3');
      if (breakdown && toynbeeBreakdownNotes.has(label)) {
        // Reserve the formerly linked Vol. V p. 42 definition's number.
        if (label === 'to-11_4') slots.add('to-11_3');
        continue;
      }
      if (politics && spenglerPoliticsAdded.has(label)) continue;
      if (politics && spenglerPoliticsSlots.has(label)) {
        for (const previous of spenglerPoliticsSlots) slots.add(previous);
        continue;
      }
      if (kantIntroduction && kantIntroductionNotes.has(label)) continue;
      const kantSlots = kantIntroduction && kantIntroductionSlots.find(group => group.includes(label));
      if (kantSlots) {
        for (const previous of kantSlots) slots.add(previous);
        continue;
      }
      if (kantMoral && kantMoralNotes.has(label)) continue;
      const moralSlots = kantMoral && kantMoralSlots.find(group => group.includes(label));
      if (moralSlots) {
        for (const previous of moralSlots) slots.add(previous);
        continue;
      }
      if (!previousReferences.has(label) && !addedNotes.has(label) && !laterNotes.has(label) && !growthAddedNotes.has(label) && !continuationReferences.has(label) && !appendix.has(label)) {
        slots.add(displacedSecond.get(label) || growth.get(label) || reassigned.get(label) || label);
      }
    }
    // Retain gaps for definitions whose only former reference was incorrect.
    // New note numbers follow the order the corrections were published.
    for (const label of [...previousReferences.keys(), ...addedNotes, ...spengler.keys(), ...laterNotes, ...kant.keys(), ...growth.keys(), ...growthAddedNotes, ...continuationReferences.keys(), ...(politics ? spenglerPoliticsAdded : []), ...appendix.keys(), ...souls.keys(), 'ka-11_3']) {
      if (notes.refs[':' + label] >= 0) slots.add(label);
    }
    if (breakdown) for (const label of toynbeeBreakdownNotes) slots.add(label);
    for (const label of pseudoMorphosis.keys()) slots.add(label);
    for (const label of genesis.keys()) slots.add(label);
    if (kantIntroduction) for (const label of kantIntroductionNotes) slots.add(label);
    if (kantMoral) for (const label of kantMoralNotes) slots.add(label);
    const positions = new Map([...slots].map((label, index) => [label, index]));
    const ordered = [...notes.list].sort((a, b) => positions.get(a.label) - positions.get(b.label));
    const aliases = new Map([...previousReferences, ...continuationReferences, ...(breakdown ? disintegrationAliases : [])]);
    for (const [newLabel, oldLabel] of reassigned) {
      // This marker moved from "inception" to the printed end of the sentence.
      // Restore its old alias at the original word separately below.
      if (newLabel !== 'to-35_2') aliases.set(newLabel, 'fnref' + (positions.get(oldLabel) + 1));
    }
    for (const [newLabel, oldLabel] of growth) aliases.set(newLabel, 'fnref' + (positions.get(oldLabel) + 1) + ':1');
    for (const [newLabel, oldLabel] of appendix) aliases.set(newLabel, 'fnref' + (positions.get(oldLabel) + 1) + ':1');
    for (const [newLabel, oldLabel] of displacedSecond) aliases.set(newLabel, 'fnref' + (positions.get(oldLabel) + 1) + ':1');
    state.env.publishedNotes = { positions, aliases, displaced: new Set(reassigned.values()), skippedSecond: new Set([...growth.values(), ...appendix.values(), ...displacedSecond.values(), ...(breakdown ? ['to-1_2'] : [])]), politics, genesis: !!genesis.size, kantIntroduction, kantMoral };
    notes.list = ordered;
    for (const [index, note] of ordered.entries()) notes.refs[':' + note.label] = index;
    for (const definition of state.env.sourceNoteDefinitions) {
      const passageId = publishedPassages.get(definition.label);
      if (passageId && definition.tokens[0]?.type === 'paragraph_open') {
        definition.tokens[0].meta = { ...definition.tokens[0].meta, publishedPassageId: passageId };
      }
    }
    for (const [label, id] of previousReferences) {
      const [number, occurrence] = id.slice('fnref'.length).split(':').map(Number);
      if (ordered.some(note => positions.get(note.label) === number - 1 && note.count > occurrence)) aliases.delete(label);
    }
  });

  // markdown-it-footnote has now emitted its list and return anchors. Apply the
  // same published coordinates to the HTML, EPUB and source catalog tokens.
  md.core.ruler.push('restore_published_note_ids', (state) => {
    const history = state.env.publishedNotes;
    if (!history) return;
    let nextNumber = 1;
    for (const [index, token] of state.tokens.entries()) {
      // Preserve links to the misplaced marker at the same word. The actual
      // printed marker now follows the sentence and retains its own backlink.
      if (history.genesis && token.type === 'inline') {
        const index = token.children.findIndex(child => child.type === 'text' &&
          child.content.includes('whose inception was so promising, proved abortive.'));
        if (index >= 0) {
          const child = token.children[index];
          const end = child.content.indexOf('whose inception') + 'whose inception'.length;
          const alias = new state.Token('html_inline', '', 0);
          alias.content = '<span id="fnref161" aria-hidden="true"></span>';
          const rest = new state.Token('text', '', 0);
          rest.content = child.content.slice(end);
          child.content = child.content.slice(0, end);
          token.children.splice(index + 1, 0, alias, rest);
        }
      }
      if (history.kantMoral && token.type === 'inline') {
        for (const [label, [words, id]] of kantMovedMarkers) {
          if (!token.children.some(child => child.type === 'footnote_ref' && child.meta.label === label)) continue;
          const index = token.children.findIndex(child => child.type === 'text' && child.content.includes(words));
          if (index < 0) throw new Error('Missing published Kant marker position: ' + id);
          const child = token.children[index];
          const end = child.content.indexOf(words) + words.length;
          const alias = new state.Token('html_inline', '', 0);
          alias.content = '<span id="' + id + '" aria-hidden="true"></span>';
          const rest = new state.Token('text', '', 0);
          rest.content = child.content.slice(end);
          child.content = child.content.slice(0, end);
          token.children.splice(index + 1, 0, alias, rest);
        }
      }
      if (token.type === 'dt_open') {
        const position = history.positions.get(token.attrGet('data-source-note'));
        if (position !== undefined) {
          state.tokens[index + 1].content = '<span id="fn' + (position + 1) + '" aria-hidden="true"></span>' + state.tokens[index + 1].content;
        }
      }
      if (token.type === 'footnote_open') {
        token.meta.id = history.positions.get(token.meta.label);
        const number = token.meta.id + 1;
        if (number !== nextNumber) token.meta.listValue = number;
        nextNumber = number + 1;
      }
      for (const reference of token.type === 'footnote_anchor' ? [token] : token.children || []) {
        if (reference.type !== 'footnote_ref' && reference.type !== 'footnote_anchor') continue;
        reference.meta.id = history.positions.get(reference.meta.label);
        if (history.displaced.has(reference.meta.label)) reference.meta.subId++;
        if (history.skippedSecond.has(reference.meta.label) && reference.meta.subId >= 1) reference.meta.subId++;
        if (history.politics && spenglerPoliticsSkippedFirst.has(reference.meta.label)) reference.meta.subId++;
        if (history.politics && reference.meta.label === 'sp-14' && reference.meta.subId >= 2) reference.meta.subId++;
        if (history.kantIntroduction) reference.meta.subId += kantIntroductionSkipped.get(reference.meta.label) || 0;
        if (history.kantMoral) reference.meta.subId += kantMoralSkipped.get(reference.meta.label) || 0;
      }
    }
  });

  const renderOpen = md.renderer.rules.footnote_open;
  md.renderer.rules.footnote_open = (tokens, idx, options, env, renderer) => {
    const html = renderOpen(tokens, idx, options, env, renderer);
    const value = tokens[idx].meta.listValue;
    return value ? html.replace('<li ', '<li value="' + value + '" ') : html;
  };
  const original = md.renderer.rules.footnote_ref;
  md.renderer.rules.footnote_ref = (tokens, idx, options, env, renderer) => {
    const reference = tokens[idx].meta;
    const history = env.publishedNotes;
    const firstOccurrence = history?.displaced.has(reference.label) ? 1 : 0;
    const previous = reference.subId === firstOccurrence && history?.aliases.get(reference.label);
    const additional = history?.politics ? spenglerPoliticsReferences.get(reference.label + ':' + reference.subId) || [] : [];
    const kantIntroductionAlias = history?.kantIntroduction && kantIntroductionReferences.get(reference.label + ':' + reference.subId);
    const kantMoralAlias = history?.kantMoral && kantMoralReferences.get(reference.label + ':' + reference.subId);
    const alias = [...(previous ? [previous] : []), ...additional, ...(kantIntroductionAlias ? [kantIntroductionAlias] : []), ...(kantMoralAlias ? [kantMoralAlias] : [])].map(id => '<span id="' + id + '" aria-hidden="true"></span>').join('');
    return alias + original(tokens, idx, options, env, renderer);
  };
}
