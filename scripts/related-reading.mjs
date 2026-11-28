// These are topical reading routes. Only match an explicit name or a section topic
// in the study heading/question; generated answers do not establish citations.
const subjects = [
  {
    requireName: true,
    name: /\bspengler(?:ian)?\b/i,
    chapter: ['history-as-intuition-spengler', 'Spengler · History as intuition'],
    sections: [
      [/\b(?:development of the culture|cultural development|morphology of cultures)\b/i, 'the-development-of-the-culture', 'Spengler · The development of the culture'],
    ],
  },
  {
    name: /\btoynbee(?:an)?\b/i,
    chapter: ['history-as-an-empirical-science-toynbee', 'Toynbee · History as an empirical science'],
    sections: [
      [/\bschism in the soul\b/i, 'the-disintegration-of-civilizations---schism-in-the-soul', 'Toynbee · Schism in the soul'],
      [/\bschism in the body social\b/i, 'the-disintegration-of-civilizations---schism-in-the-body-social', 'Toynbee · Schism in the body social'],
    ],
  },
  {
    name: /\bkant(?:ian)?\b/i,
    chapter: ['history-and-mans-experience-of-morality-kant', 'Kant · History and morality'],
    sections: [
      [/\bcategorical imperative\b/i, 'the-philosophy-of-history---derived-from-the-categorical-imperative', 'Kant · The categorical imperative'],
      [/\b(?:moral teleology|teleological system)\b/i, 'the-philosophy-of-history-conceived-as-a-teleological-system', 'Kant · History as a teleological system'],
    ],
  },
  {
    sections: [
      [/\bpre[-‐‑ ]assertional logic\b/i, 'iii-pre-assertional-logic', 'Appendix · Pre-assertional logic'],
    ],
  },
];

function relatedSections(text) {
  return subjects.flatMap(({ name, chapter, sections, requireName }) => {
    const named = name?.test(text);
    if (requireName && !named) return [];
    const specific = sections.filter(([pattern]) => pattern.test(text));
    if (specific.length) return specific.map(([, id, label]) => [id, label]);
    return named ? [chapter] : [];
  });
}

export function addRelatedReading(tokens, headings, thesisFile) {
  // Insert editorial links *after* assigning every original passage/heading ID.
  // A question's printed heading is only its number. Show links after its prompt.
  const withLinks = [];
  let headingIndex = 0;
  let insertionIndex = -1;
  let sections = [];
  for (const [index, token] of tokens.entries()) {
    withLinks.push(token);
    if (token.type === 'heading_open') {
      const heading = headings[headingIndex++];
      const hasPrompt = heading.question && heading.preview && tokens[index + 5]?.type === 'paragraph_close';
      insertionIndex = index + (hasPrompt ? 5 : 2);
      sections = relatedSections(hasPrompt ? heading.preview : heading.text);
    }
    if (index === insertionIndex && sections.length) {
      const links = sections.map(([id, label]) => `<a href="${thesisFile}#${id}">${label}</a>`);
      const block = new token.constructor('html_block', '', 0);
      block.content = `<p class="related-reading"><span>Related reading in the thesis</span> ${links.join(' · ')}</p>\n`;
      withLinks.push(block);
    }
  }
  return withLinks;
}
