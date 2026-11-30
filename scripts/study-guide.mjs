import { relatedSections, relatedThesisChapters } from './related-reading.mjs';
import { basename } from './outline-map.mjs';

const SUMMARY = basename.replace(/_mindmap$/u, '_summary') + '.html';
const OUTLINE = basename + '_outline.html';
const MAP = basename + '.html';
const escape = value => String(value).replace(/[&<>"']/gu, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));
const destination = (file, id) => file + '#' + encodeURIComponent(id);
const uniqueRoutes = routes => [...new Map(routes.map(([id, label]) => [id, { id, label }])).values()];

// Every association here is already exposed by a study reader or the map.
// Question answers and descendant map notes never supply inferred citations.
export function collectStudyEntries({ summary, outline, nodes }) {
  const entries = [];
  let inSynthesis = true;
  for (let index = 0; index < summary.headings.length; index++) {
    const heading = summary.headings[index];
    if (/^Q&A Used to Generate Summary:?$/iu.test(heading.text) || /^Document Summary$/iu.test(heading.text) || heading.question) inSynthesis = false;
    if (!heading.question && !inSynthesis) continue;
    const next = summary.headings[index + 1];
    const answer = heading.question && /^Answer\s*:?$/iu.test(next?.text || '') ? next : null;
    entries.push({
      id: 'study-summary-' + heading.id,
      type: heading.question ? 'question' : 'synthesis',
      title: heading.text,
      prompt: heading.preview || '',
      context: '',
      source: destination(SUMMARY, heading.id),
      ...(answer ? { answer: destination(SUMMARY, answer.id) } : {}),
      related: uniqueRoutes(relatedSections(heading.question ? heading.preview : heading.text)),
    });
  }
  const headings = new Map(outline.headings.map(heading => [heading.id, heading]));
  const nodesById = new Map(nodes.map(node => [node.id, node]));
  for (const node of nodes) {
    const anchor = outline.outlineTargets?.get(node.id);
    if (!anchor) continue;
    const heading = headings.get(anchor);
    const routes = heading ? relatedSections(heading.text) : [];
    if (node.depth >= 1 && node.depth <= 2) {
      routes.push(...relatedThesisChapters(node.label).map(chapter => [chapter.id, chapter.label]));
    }
    entries.push({
      id: 'study-outline-' + node.id,
      type: 'outline',
      title: heading?.text || 'Outline note',
      prompt: heading ? '' : node.label,
      context: nodesById.get(node.parent)?.label || '',
      source: destination(OUTLINE, anchor),
      map: destination(MAP, node.id),
      related: uniqueRoutes(routes),
    });
  }
  if (new Set(entries.map(entry => entry.id)).size !== entries.length) throw new Error('Duplicate study-guide destination.');
  return entries;
}

// Use the source's actual hierarchy, including its appendix headings. An entry
// routed to a subsection also belongs to its containing section, once only.
export function studySections(headings) {
  const stack = [];
  return headings.map(heading => {
    while (stack.length && stack.at(-1).level >= heading.level) stack.pop();
    if (heading.level > 1) stack.push(heading);
    return {
      id: heading.id, label: heading.text, level: heading.level,
      path: stack.map(item => item.text).join(' › ') || heading.text,
      ancestors: stack.map(item => item.id),
    };
  });
}

export function buildStudyCatalog({ thesis, summary, outline, nodes }) {
  const sections = studySections(thesis.headings);
  const sectionsById = new Map(sections.map(section => [section.id, section]));
  const entries = collectStudyEntries({ summary, outline, nodes }).map(entry => {
    const ids = new Set();
    for (const related of entry.related) {
      const section = sectionsById.get(related.id);
      if (!section) throw new Error('Study route has no thesis heading: ' + related.id);
      for (const id of section.ancestors) ids.add(id);
    }
    return { ...entry, sections: [...ids] };
  });
  const available = sections.map(section => {
    const matching = entries.filter(entry => entry.sections.includes(section.id));
    return { ...section, count: matching.length, questions: matching.filter(entry => entry.type === 'question').length };
  }).filter(section => section.count);
  return {
    version: 1,
    provenance: 'Generated study aids. Topical routes reuse explicit names and topics already linked in the readers and mindmap; they are not citations or verification of generated claims.',
    counts: {
      entries: entries.length,
      questions: entries.filter(entry => entry.type === 'question').length,
      synthesis: entries.filter(entry => entry.type === 'synthesis').length,
      outline: entries.filter(entry => entry.type === 'outline').length,
      unassignedQuestions: entries.filter(entry => entry.type === 'question' && !entry.related.length).length,
    },
    sections: available,
    entries,
  };
}

// Editorial controls are inserted only after original anchors are assigned and
// are explicitly excluded from quotation capture and reader search.
export function addStudyGuideLinks(tokens, headings, entries) {
  const direct = new Set(entries.flatMap(entry => entry.related.map(related => related.id)));
  const available = new Set(studySections(headings).filter(section => direct.has(section.id)).flatMap(section => section.ancestors));
  const result = [];
  let current;
  for (const token of tokens) {
    result.push(token);
    if (token.type === 'heading_open') current = token.attrGet('id');
    if (token.type !== 'heading_close' || !available.has(current)) continue;
    const block = new token.constructor('html_block', '', 0);
    const href = 'study-guide.html?' + new URLSearchParams({ section: current });
    block.content = `<p class="related-reading study-guide-link" data-reader-exclude=""><a href="${escape(href)}">Study materials for this section</a></p>\n`;
    result.push(block);
    current = null;
  }
  return result;
}
