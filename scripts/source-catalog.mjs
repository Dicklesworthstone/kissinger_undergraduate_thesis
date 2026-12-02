// Scholarly navigation is derived from the same Markdown tokens and passage IDs
// as the reader. Labels, links, and citation relationships come from the source;
// this module does not infer authors, works, or missing reference associations.

export const sourceNoteId = (label) => `source-note-${encodeURIComponent(label)}`;

export const sourceReferenceId = ({ id, subId }) => `fnref${id + 1}${subId > 0 ? ':' + subId : ''}`;

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));
const compact = (text) => text.replace(/\s+/g, ' ').trim();

function inlineText(tokens = []) {
  return tokens.map((token) => {
    if (token.type === 'softbreak' || token.type === 'hardbreak') return ' ';
    if (token.type === 'footnote_ref' || token.type === 'footnote_anchor') return '';
    if (token.children) return inlineText(token.children);
    return ['text', 'code_inline', 'image'].includes(token.type) ? token.content : '';
  }).join('');
}

function blockText(tokens) {
  return compact(tokens.map((token) => {
    if (token.type === 'inline') return inlineText(token.children);
    if (token.type === 'code_block' || token.type === 'fence') return token.content;
    return '';
  }).filter(Boolean).join(' '));
}

function externalLinks(tokens) {
  const links = new Map();
  const scan = (children = []) => {
    let link;
    for (const token of children) {
      if (token.type === 'link_open') {
        const href = token.attrGet('href') || '';
        try {
          const url = new URL(href);
          link = ['https:', 'http:'].includes(url.protocol) ? { href, text: '' } : null;
        } catch (_) { link = null; }
      } else if (token.type === 'link_close') {
        if (link && !links.has(link.href)) links.set(link.href, { href: link.href, text: compact(link.text) || link.href });
        link = null;
      } else if (link) {
        link.text += inlineText([token]);
      }
    }
  };
  for (const token of tokens) if (token.children) scan(token.children);
  return [...links.values()];
}

function bodyHtml(md, tokens, env, documentFile) {
  // A catalogue entry is a second presentation of the note, not a second copy
  // of the reader's anchor/preview UI. Local source links still reach the reader.
  const copy = (token) => {
    const clone = Object.assign(Object.create(Object.getPrototypeOf(token)), token);
    clone.attrs = token.attrs?.filter(([name]) => !['id', 'data-passage', 'data-reader-exclude'].includes(name))
      .map(([name, value]) => [name, name === 'href' && value.startsWith('#') ? documentFile + value : value]) || null;
    if (token.children) clone.children = token.children.filter((child) => child.type !== 'footnote_anchor').map(copy);
    if (token.meta) {
      clone.meta = { ...token.meta };
      delete clone.meta.passageId;
    }
    return clone;
  };
  const renderer = Object.create(md.renderer);
  renderer.rules = { ...md.renderer.rules,
    footnote_anchor: () => '',
    footnote_ref: (items, index) => {
      const reference = items[index].meta;
      const label = reference.label;
      const id = typeof label === 'string' ? sourceNoteId(label) : `fn${reference.id + 1}`;
      const text = typeof label === 'string' ? `[^${label}]` : `[${reference.id + 1}]`;
      return `<a class="source-note-reference" href="${escapeHtml(documentFile + '#' + encodeURIComponent(id))}">${escapeHtml(text)}</a>`;
    },
  };
  return renderer.render(tokens.filter((token) => token.type !== 'footnote_anchor').map(copy), md.options, env);
}

/** Collect every labeled source definition and every explicit citing occurrence.
 *
 * Call after passage anchors have been assigned. Definition token objects are
 * captured before markdown-it-footnote relocates them, and remain shared with
 * the final token stream. Anonymous inline notes are not given invented labels.
 */
export function collectSourceNotes(md, tokens, env, { documentFile = 'kissinger_thesis.html' } = {}) {
  const definitions = env.sourceNoteDefinitions || [];
  const owners = new Map();
  const notes = new Map(definitions.map((definition) => {
    for (const token of definition.tokens) owners.set(token, definition.label);
    return [definition.label, {
      label: definition.label,
      id: sourceNoteId(definition.label),
      linked: false,
      text: blockText(definition.tokens),
      html: bodyHtml(md, definition.tokens, env, documentFile),
      links: externalLinks(definition.tokens),
      references: [],
    }];
  }));
  const stack = [];
  const sections = [];
  const passages = new Map();

  const passageText = ({ token, index }) => {
    if (!passages.has(token)) {
      let end = index + 1;
      let depth = token.nesting;
      for (; end < tokens.length && depth > 0; end++) depth += tokens[end].nesting;
      passages.set(token, blockText(tokens.slice(index + 1, end)));
    }
    return passages.get(token);
  };

  for (const [index, token] of tokens.entries()) {
    if (token.nesting < 0) { stack.pop(); continue; }
    if (token.type === 'heading_open') {
      const level = Number(token.tag.slice(1));
      while (sections.length && sections[sections.length - 1].level >= level) sections.pop();
      sections.push({ level, text: compact(inlineText(tokens[index + 1]?.children)) });
    }
    if (token.nesting > 0) stack.push({ token, index });
    if (token.type !== 'inline') continue;

    const references = (token.children || []).filter((child) => child.type === 'footnote_ref');
    if (!references.length) continue;
    // The innermost anchored passage wins: a paragraph in a quotation, list, or
    // table is not also listed as a citation from every enclosing container.
    const passage = [...stack].reverse().find(({ token: parent }) => parent.attrGet('id') &&
      (parent.attrGet('data-passage') !== null || parent.type === 'heading_open'));
    const owner = owners.get(token);
    const inlineNote = [...stack].reverse().find(({ token: parent }) => parent.type === 'footnote_open');
    const section = owner !== undefined ? `Source note [^${owner}]`
      : inlineNote ? `Inline note ${inlineNote.token.meta.id + 1}`
      : (sections.filter(({ level }) => level > 1).map(({ text }) => text).join(' › ')
        || sections.map(({ text }) => text).join(' › ') || 'The thesis');
    for (const reference of references) {
      const note = notes.get(reference.meta.label);
      if (!note) continue;
      const id = sourceReferenceId(reference.meta);
      note.references.push({ id, passageId: passage?.token.attrGet('id') || id,
        section, text: passage ? passageText(passage) : compact(inlineText(token.children)) });
      note.linked = true;
    }
  }
  return [...notes.values()];
}
