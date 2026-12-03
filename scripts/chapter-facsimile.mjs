import { THESIS_SECTIONS } from './thesis-sections.mjs';

const scan = 'https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant';

// BookReader addresses zero-based scan leaves. The labels are transcribed from
// the images themselves, including the first text page after each divider.
// The typescript's contents lists Toynbee at 132; its opening text is numbered 133.
const openings = new Map([
  ['the-meaning-of-history', [0, 'title page']],
  ['table-of-contents', [1, 'table of contents']],
  ['introductory-note', [2, 'printed page I']],
  ['the-argument', [6, 'printed page 1']],
  ['history-as-intuition-spengler', [35, 'printed page 31']],
  ['history-as-an-empirical-science-toynbee', [138, 'printed page 133']],
  ['history-and-mans-experience-of-morality-kant', [267, 'printed page 260']],
  ['the-sense-of-responsibility', [331, 'printed page 323']],
  ['appendix', [359, 'printed page 350']],
  ['summary', [375, 'printed page 365']],
  ['iii-pre-assertional-logic', [376, 'printed page 366']],
  ['the-theory-of-systems', [381, 'printed page 371']],
  ['generalization-of-the-notion-of-a-code', [388, 'printed page 378']],
  ['bibliography', [395, 'printed page 384']],
  ...THESIS_SECTIONS.filter(section => Number.isSafeInteger(section.leaf))
    .map(({ id, leaf, page }) => [id, [leaf, 'printed page ' + page]]),
]);

export function addChapterFacsimiles(tokens) {
  const result = [];
  let opening;
  for (const token of tokens) {
    result.push(token);
    if (token.type === 'heading_open') opening = openings.get(token.attrGet('id'));
    if (token.type !== 'heading_close' || !opening) continue;
    const [leaf, label] = opening;
    const link = new token.constructor('html_block', '', 0);
    link.content = `<p class="related-reading chapter-facsimile" data-reader-exclude=""><a href="${scan}/page/n${leaf}/mode/1up">Scanned typescript · ${label}</a></p>\n`;
    result.push(link);
    opening = undefined;
  }
  return result;
}
