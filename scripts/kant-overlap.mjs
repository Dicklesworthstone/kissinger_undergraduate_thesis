// The earlier transcription jumps back from the Kant chapter into the middle
// of a Toynbee paragraph. The scan proceeds once from printed p. 244 through
// the Kant opening (p. 260) and the standing-armies passage (pp. 292–293).
// Only the second transcription of that final paragraph includes its ending.
const scan = 'https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant';

export const KANT_OVERLAP = {
  start: 'p-01c59149a918',
  continuation: 'p-7154addc987c',
  canonicalMoralHeading: 'p-a59d59aaa989',
  variantMoralHeading: 'moral-philosophy',
  provenance: [
    ['Printed p. 244 · Toynbee', scan + '/page/n250/mode/1up'],
    ['Printed p. 260 · Kant', scan + '/page/n267/mode/1up'],
    ['Printed p. 292 · Standing armies', scan + '/page/n299/mode/1up'],
    ['Printed p. 293 · Continuation', scan + '/page/n300/mode/1up'],
  ],
};
