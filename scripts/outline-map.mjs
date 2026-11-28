import { createHash } from 'node:crypto';

export const basename = 'henry_a_kissinger_the_meaning_of_history_reflections_on_spengler_toynbee_and_kant_0aa02530_pdf_mindmap';

// The checked-in source uses only these three Mermaid mindmap node shapes.
// Reject unfamiliar syntax instead of silently dropping or rearranging material.
export function parseMindmap(source) {
  const lines = source.split(/\r?\n/).filter((line) => line.trim());
  if (lines.shift()?.trim() !== 'mindmap') throw new Error('Expected a Mermaid mindmap source.');
  const nodes = [];
  const stack = [];
  const identifiers = new Map();
  for (const line of lines) {
    if (/^\s*\t/.test(line)) throw new Error('Mindmap indentation must use spaces.');
    const indentation = line.match(/^ */)[0].length;
    if (indentation < 4 || indentation % 4) throw new Error('Mindmap indentation must use multiples of four spaces.');
    const depth = indentation / 4 - 1;
    if (depth > stack.length || (depth === 0 && nodes.length)) throw new Error('Invalid mindmap hierarchy.');
    const shape = line.trim();
    let label;
    if (shape.startsWith('((') && shape.endsWith('))')) label = shape.slice(2, -2);
    else if (shape.startsWith('(') && shape.endsWith(')')) label = shape.slice(1, -1);
    else if (shape.startsWith('[') && shape.endsWith(']')) label = shape.slice(1, -1);
    else throw new Error(`Unsupported mindmap node: ${shape.slice(0, 60)}`);
    if (!label.trim()) throw new Error('Mindmap labels cannot be empty.');
    const hash = createHash('sha256').update(label).digest('hex').slice(0, 12);
    const occurrence = (identifiers.get(hash) || 0) + 1;
    identifiers.set(hash, occurrence);
    const id = `map-${hash}${occurrence > 1 ? `-${occurrence}` : ''}`;
    const node = { id, label, depth, parent: depth ? stack[depth - 1].id : null, children: [] };
    if (depth) stack[depth - 1].children.push(node);
    nodes.push(node);
    stack.length = depth;
    stack.push(node);
  }
  if (!nodes.length) throw new Error('The mindmap is empty.');
  return { root: nodes[0], nodes };
}

// Compare the original Markdown strings before the renderer substitutes curly
// quotes. Match only within corresponding parents so repeated notes elsewhere
// in the outline can never send a reader to a different branch.
export function connectOutlineTokens(tokens, mapTree) {
  const outline = { children: [] };
  const ancestors = [outline];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.level !== 0) continue;
    const heading = token.type === 'heading_open';
    if (!heading && token.type !== 'paragraph_open') continue;
    const depth = heading ? Number(token.tag.slice(1)) : ancestors.length;
    const parent = ancestors[depth - 1];
    if (heading) ancestors.length = depth;
    if (!parent || tokens[index + 1]?.type !== 'inline') continue;
    const entry = { label: tokens[index + 1].content, id: token.attrGet('id'), children: [], index };
    parent.children.push(entry);
    if (heading) ancestors[depth] = entry;
  }

  const targets = new Map();
  const after = new Map();
  function matchChildren(entries, nodes) {
    for (const entry of entries) {
      const matches = nodes.filter(({ label }) => label === entry.label);
      if (matches.length !== 1 || entries.filter(({ label }) => label === entry.label).length !== 1) continue;
      const [node] = matches;
      targets.set(node.id, entry.id);
      const close = entry.index + 2;
      const link = new tokens[close].constructor('html_block', '', 0);
      link.content = `<a class="outline-map-link" href="${basename}.html#${node.id}" aria-describedby="${entry.id}">Show in mindmap</a>\n`;
      after.set(close, link);
      matchChildren(entry.children, node.children);
    }
  }
  matchChildren(outline.children, mapTree.children);
  return { tokens: tokens.flatMap((token, index) => after.has(index) ? [token, after.get(index)] : [token]), targets };
}
