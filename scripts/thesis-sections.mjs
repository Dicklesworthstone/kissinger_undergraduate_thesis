// These titles are headings in the typescript, but ordinary paragraphs in the
// Markdown transcription. Retag them only after deterministic IDs and the Kant
// collation have been applied: published passage links and quotation offsets
// must continue to point to exactly the same text.
// The table of contents (scan leaf n1) identifies the five main subsections;
// Faustian Soul, Pseudo-Morphosis and The Magian Soul belong within the Souls
// section. The second Kant title is retained in the transcription variants.
export const THESIS_SECTIONS = Object.freeze([
  { id: 'p-5d4dc29f6515', text: 'The Souls of the Culture - The Apollinian Soul - Image.', level: 3, chapter: 'history-as-intuition-spengler', page: 62, leaf: 66 },
  { id: 'p-0792418c1e05', text: 'Faustian Soul', level: 4, chapter: 'history-as-intuition-spengler', page: 70, leaf: 74 },
  { id: 'p-86a4463f53c9', text: 'Pseudo-Morphosis', level: 4, chapter: 'history-as-intuition-spengler', page: 78, leaf: 82 },
  { id: 'p-9f27f59af8fa', text: 'The Magian Soul', level: 4, chapter: 'history-as-intuition-spengler', page: 83, leaf: 87 },
  { id: 'p-3bf01fd2fad1', text: 'Politics, Economics, The Machine.', level: 3, chapter: 'history-as-intuition-spengler', page: 90, leaf: 94 },
  { id: 'p-f4c9ca5ebedb', text: 'The Nature and Genesis of Civilizations', level: 3, chapter: 'history-as-an-empirical-science-toynbee', page: 145, leaf: 150 },
  { id: 'p-639dbacc60ea', text: "Kant's Metaphysical Theory.", level: 3, chapter: 'history-and-mans-experience-of-morality-kant', page: 272, leaf: 279 },
  { id: 'p-2cac047730e3', text: 'Freedom and Necessity Reconciled - A Clue from Poetry', level: 3, chapter: 'the-sense-of-responsibility', page: 330, leaf: 338 },
  { id: 'p-639dbacc60ea-2', text: "Kant's Metaphysical Theory.", level: 3, chapter: 'transcription-variants' },
].map(section => Object.freeze(section)));

const sectionsById = new Map(THESIS_SECTIONS.map(section => [section.id, section]));
const normalized = text => text.replace(/[‘’]/gu, "'").replace(/\s+/gu, ' ').trim();
const plainText = children => (children || []).map(token => {
  if (token.type === 'softbreak' || token.type === 'hardbreak') return ' ';
  if (token.type === 'footnote_ref') return '';
  if (token.children) return plainText(token.children);
  return ['text', 'code_inline', 'image'].includes(token.type) ? token.content : '';
}).join('');

export function restoreThesisSections(tokens, headings) {
  let chapter;
  const restored = new Set();
  for (const [index, open] of tokens.entries()) {
    if (open.type === 'heading_open' && open.tag === 'h2') chapter = open.attrGet('id');
    const section = sectionsById.get(open.attrGet('id'));
    if (!section) continue;
    const inline = tokens[index + 1];
    const close = tokens[index + 2];
    const alreadyRestored = open.type === 'heading_open' && open.tag === 'h' + section.level;
    if (restored.has(section.id) || chapter !== section.chapter ||
        (!alreadyRestored && (open.type !== 'paragraph_open' || open.tag !== 'p')) ||
        inline?.type !== 'inline' || normalized(plainText(inline.children)) !== normalized(section.text) ||
        close?.type !== (alreadyRestored ? 'heading_close' : 'paragraph_close') || close.tag !== open.tag) {
      throw new Error('Review the original thesis section before publishing: ' + section.id);
    }
    // All attributes, inline tokens (including source citations), and the text
    // itself are retained. In particular, no heading slug replaces the old ID.
    open.type = 'heading_open';
    close.type = 'heading_close';
    open.tag = close.tag = 'h' + section.level;
    restored.add(section.id);
  }
  if (!restored.size) return { tokens, headings };
  const existing = new Map(headings.map(heading => [heading.id, heading]));
  const orderedHeadings = [];
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'heading_open') continue;
    const id = token.attrGet('id');
    orderedHeadings.push(existing.get(id) || {
      id, text: plainText(tokens[index + 1]?.children), level: Number(token.tag.slice(1)), question: false, preview: '',
    });
  }
  return { tokens, headings: orderedHeadings };
}
