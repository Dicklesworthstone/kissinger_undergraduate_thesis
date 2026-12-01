import { KANT_OVERLAP } from './kant-overlap.mjs';

const variantsId = 'transcription-variants';
const variantsTitle = 'Transcription variants';

// The transcription remains the witness for passage hashes, repeated-heading
// suffixes and numbered footnotes. Collate only after all those IDs exist.
export function collateThesis(tokens, headings) {
  const index = new Map();
  for (const [position, token] of tokens.entries()) {
    const id = token.attrGet('id');
    if (id) index.set(id, position);
  }
  const { start, continuation, canonicalMoralHeading, variantMoralHeading, provenance } = KANT_OVERLAP;
  if (![start, continuation].some(id => index.has(id))) return { tokens, headings };

  const first = index.get(start);
  const last = index.get(continuation);
  const moral = index.get(canonicalMoralHeading);
  const repeatedMoral = index.get(variantMoralHeading);
  const notes = tokens.findIndex(token => token.type === 'footnote_block_open');
  const valid = moral < first && first < repeatedMoral && repeatedMoral < last && last < notes &&
    tokens[first].level === 0 && tokens[last].level === 0 &&
    tokens[last + 1].content.startsWith(tokens[first + 1].content) &&
    tokens[moral + 1].content === tokens[repeatedMoral + 1].content;
  if (!valid || index.has(variantsId)) throw new Error('Review the Kant transcription overlap before publishing');

  const Token = tokens[first].constructor;
  const newBlock = (type, tag, nesting) => {
    const token = new Token(type, tag, nesting);
    token.block = true;
    return token;
  };
  function inlineText(text) {
    const inline = new Token('inline', '', 0);
    const child = new Token('text', '', 0);
    child.content = inline.content = text;
    inline.children = [child];
    return inline;
  }
  function editorial(html) {
    const token = newBlock('html_block', '', 0);
    token.content = html;
    return token;
  }
  function retag(position, type, tag) {
    const open = tokens[position], close = tokens[position + 2];
    if (tokens[position + 1].type !== 'inline' || close.tag !== open.tag || close.nesting !== -1) {
      throw new Error('Expected a single text block in the thesis collation');
    }
    open.type = type + '_open';
    close.type = type + '_close';
    open.tag = close.tag = tag;
  }

  retag(moral, 'heading', 'h3');
  // These labels introduce runs of Markdown definitions. The note renderer
  // moves the definitions to the end, leaving ordinary Toynbee prose directly
  // after each label. The label must not claim that prose as its subsection.
  for (const id of ['footnotes-2', 'footnotes-3']) {
    const position = index.get(id);
    if (tokens[position + 1]?.content !== 'Footnotes') throw new Error('Review the Toynbee footnote headings');
    retag(position, 'paragraph', 'p');
    tokens[position].attrSet('data-passage', '');
  }

  const wrapper = newBlock('section_open', 'section', 1);
  wrapper.attrSet('class', 'transcription-variants');
  wrapper.attrSet('aria-labelledby', variantsId);
  const title = newBlock('heading_open', 'h2', 1);
  title.attrSet('id', variantsId);
  const scanLinks = provenance.map(([label, href]) => `<a href="${href}">${label}</a>`).join(' · ');
  const notice = editorial(`<p class="related-reading transcription-note" data-reader-exclude="">The transcription repeats part of the Toynbee and Kant chapters. <a href="#${variantsId}">See the repeated text and typescript pages</a>.</p>\n`);
  const explanation = editorial(`<p data-reader-exclude="">The Markdown transcription breaks off during Kant’s discussion of standing armies, repeats the end of the Toynbee chapter, then repeats Kant’s opening sections. The continuous reading text uses the <a href="#${continuation}">complete paragraph</a> from the second occurrence. The interrupted paragraph and repeated material follow here in transcription order, with their original notes and passage links.</p>\n<p data-reader-exclude="">${scanLinks}</p>\n`);
  const appendix = [
    wrapper, title, inlineText(variantsTitle), newBlock('heading_close', 'h2', -1),
    explanation, ...tokens.slice(first, last), newBlock('section_close', 'section', -1),
  ];
  const kant = index.get('history-and-mans-experience-of-morality-kant');
  if (!(kant < moral)) throw new Error('Cannot locate the Kant chapter for collation');
  const ordered = [
    ...tokens.slice(0, kant + 3), notice, ...tokens.slice(kant + 3, first),
    ...tokens.slice(last, notes), ...appendix, ...tokens.slice(notes),
  ];
  const headingById = new Map(headings.map(heading => [heading.id, heading]));
  const orderedHeadings = [];
  for (const [i, token] of ordered.entries()) {
    if (token.type !== 'heading_open') continue;
    const id = token.attrGet('id');
    orderedHeadings.push(headingById.get(id) || {
      id, text: ordered[i + 1].content, level: Number(token.tag.slice(1)), question: false, preview: '',
    });
  }
  return { tokens: ordered, headings: orderedHeadings };
}
