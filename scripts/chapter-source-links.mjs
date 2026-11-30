// Connect chapter reading to the catalog using only explicit source references.
// Section paths follow collectSourceNotes; no topic, label, or author is inferred.
const compact = (text) => String(text).replace(/\s+/gu, ' ').trim();
const escape = (text) => String(text).replace(/[&<>"']/gu, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

export function chapterEvidence(headings, notes) {
  const stack = [];
  const sections = headings.map(heading => {
    while (stack.length && stack.at(-1).level >= heading.level) stack.pop();
    stack.push({ level: heading.level, text: compact(heading.text) });
    const path = stack.filter(item => item.level > 1).map(item => item.text).join(' › ') ||
      stack.map(item => item.text).join(' › ');
    return { id: heading.id, path, notes: new Set(), passages: new Set() };
  });
  const occurrences = new Map();
  for (const section of sections) occurrences.set(section.path, (occurrences.get(section.path) || 0) + 1);
  for (const note of notes) {
    for (const reference of note.references) {
      const path = reference.section;
      if (!path || path === 'The thesis' || /^(?:Source note \[\^|Inline note \d+$)/u.test(path)) continue;
      for (const section of sections) {
        if (path !== section.path && !path.startsWith(section.path + ' › ')) continue;
        section.notes.add(note.id);
        section.passages.add(reference.passageId || reference.id);
      }
    }
  }
  // Repeated heading paths cannot be distinguished by the existing catalog.
  // Do not attach a combined count to a particular occurrence in the reader.
  return sections.filter(section => section.notes.size && occurrences.get(section.path) === 1)
    .map(section => ({ id: section.id, path: section.path,
      notes: section.notes.size, passages: section.passages.size }));
}

export function addChapterSourceLinks(tokens, headings, notes) {
  const evidence = new Map(chapterEvidence(headings, notes).map(section => [section.id, section]));
  const result = [];
  let current;
  for (const token of tokens) {
    result.push(token);
    if (token.type === 'heading_open') current = evidence.get(token.attrGet('id'));
    if (token.type !== 'heading_close' || !current) continue;
    const href = 'sources.html?' + new URLSearchParams({ section: current.path });
    const label = `${current.notes} source ${current.notes === 1 ? 'note' : 'notes'} · ` +
      `${current.passages} citing ${current.passages === 1 ? 'passage' : 'passages'}`;
    const block = new token.constructor('html_block', '', 0);
    block.content = `<p class="related-reading chapter-sources" data-reader-exclude><span>Sources cited in this section</span> <a href="${escape(href)}">${label}</a></p>\n`;
    result.push(block);
    current = null;
  }
  return result;
}
