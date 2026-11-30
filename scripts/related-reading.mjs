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

export function relatedSections(text) {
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

// These are deliberate topical routes into the original thesis, not inferred
// citations for the generated notes. Keep the selection at chapter level.
export const THESIS_CHAPTERS = Object.freeze({
  argument: { id: 'the-argument', title: 'The Argument', label: 'The Argument' },
  spengler: { id: 'history-as-intuition-spengler', title: 'History-as-Intuition (Spengler)', label: 'Spengler · History as intuition' },
  toynbee: { id: 'history-as-an-empirical-science-toynbee', title: 'History-as-an-Empirical-Science (Toynbee)', label: 'Toynbee · History as an empirical science' },
  kant: { id: 'history-and-mans-experience-of-morality-kant', title: 'History and Man’s Experience of Morality (Kant)', label: 'Kant · Morality' },
  responsibility: { id: 'the-sense-of-responsibility', title: 'The Sense of Responsibility', label: 'The Sense of Responsibility' },
});

// Exact source labels keep broad keyword matches from falsely suggesting that
// every note about a philosopher has been checked against the original text.
export const RELATED_THESIS_TOPICS = [
  { label: '🌀 Metaphysical Assumptions in Historical Philosophy', chapters: ['spengler', 'toynbee', 'kant'] },
  { label: '🕊️ Freedom and Necessity in Human Existence', chapters: ['argument', 'kant', 'responsibility'] },
  { label: '📚 Philosophy of History and Its Meaning', chapters: ['argument', 'responsibility'] },
  { label: '📚 Theoretical Framework of Historical Intuition Spengler', chapters: ['spengler'] },
  { label: '🌍 Empirical Approach to Civilizations Toynbee', chapters: ['toynbee'] },
  { label: "🔮 Metaphysical Foundations of Historical Intuition Analyzing Spengler's Perspective", chapters: ['spengler'] },
  { label: "📚 Toynbee's Empirical Science of History Metaphysics and Civilizational Dynamics", chapters: ['toynbee'] },
  { label: '⚖️ Kantian Metaphysics and Morality The Categorical Imperative in Historical Context', chapters: ['kant'] },
  { label: "⚖️ Kant's Categorical Imperative and the Reconciliation of Freedom and Necessity", chapters: ['kant'] },
  { label: "🔄 Spengler's Philosophy History as Intuition and Cultural Cycles", chapters: ['spengler'] },
  { label: "📈 Toynbee's Empirical Approach Understanding Civilization Growth and Decline", chapters: ['toynbee'] },
  { label: "⚖️ Kant's Ethical Dimensions Freedom, Necessity, and Moral Responsibility in History", chapters: ['kant'] },
];
const normalizeTopic = (text) => String(text).normalize('NFC').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const chaptersByTopic = new Map(RELATED_THESIS_TOPICS.map(({ label, chapters }) => [normalizeTopic(label), chapters]));

export function relatedThesisChapters(label) {
  return (chaptersByTopic.get(normalizeTopic(label)) || []).map((key) => THESIS_CHAPTERS[key]);
}
