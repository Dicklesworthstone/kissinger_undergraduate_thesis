// Links are editorial markup on the two lists in the transcription's front matter.
// Two section titles appear as ordinary paragraphs in the source. Resolve these,
// and the repeated headings, within their own chapter after assigning passage IDs.
const argument = 'The Argument';
const spengler = 'History-as-Intuition (Spengler)';
const toynbee = 'History-as-an-Empirical-Science (Toynbee)';
const kant = "History and Man's Experience of Morality (Kant)";
const responsibility = 'The Sense of Responsibility';
const argumentLabel = 'The Argument (Introduction and Summary)';
const spenglerLabel = 'Spengler (History-as-Intuition)';
const toynbeeLabel = 'Toynbee Metaphysics';

const contents = new Map([
  ['Introductory Note', 'Introductory Note'], [argumentLabel, argument],
  [spengler, spengler], [toynbee, toynbee], [kant, kant],
  [responsibility, responsibility], ['Appendix', 'Appendix'], ['Bibliography', 'Bibliography'],
]);

const selections = new Map([
  [argumentLabel, [argument]],
  [[spenglerLabel, 'Metaphysics', 'Politics, Economics, The Machine', 'Conclusions'].join('\n'),
    [spengler, spengler, 'Metaphysics', 'Politics, Economics, The Machine.', 'Conclusions']],
  [[toynbeeLabel, 'The Nature and Genesis of Civilizations', 'Schism in the Soul', 'Conclusions'].join('\n'),
    [toynbee, 'Metaphysics', 'The Nature and Genesis of Civilizations',
    'The Disintegration of Civilizations - Schism in the Soul', 'Conclusions']],
  ['Kant (Entire Chapter)', [kant]], [responsibility, [responsibility]],
]);

export function linkFrontMatter(tokens) {
  const chapters = new Map();
  const lists = [];
  const steps = [];
  let chapter;
  for (let i = 0; i < tokens.length; i++) {
    const block = tokens[i];
    const inline = tokens[i + 1];
    if (inline?.type !== 'inline') continue;
    // The typescript sometimes cites a note on the heading itself. Match the
    // section name as printed in the author's list, preserving its spelling.
    let name = inline.content;
    if (block.type === 'heading_open') {
      for (const child of inline.children) {
        if (child.type === 'footnote_ref') name = name.replace('[^' + child.meta.label + ']', '');
      }
    }
    if (block.type === 'heading_open' && block.tag === 'h2') {
      chapter = name;
      chapters.set(chapter, new Map());
    }
    if (!chapter) continue;
    const id = block.attrGet('id');
    if (id && (block.type === 'heading_open' || block.type === 'paragraph_open')) {
      chapters.get(chapter).set(name, id);
    }
    if (block.type !== 'paragraph_open') continue;
    if (chapter === 'Table of Contents' && contents.has(inline.content)) {
      lists.push({ inline, destinations: [contents.get(inline.content)] });
    } else if (chapter === 'Introductory Note' && selections.has(inline.content)) {
      lists.push({ inline, destinations: selections.get(inline.content), source: id });
    }
  }

  for (const { inline, destinations: [section, ...sections], source } of lists) {
    const targets = sections.length ? sections : [section];
    const labels = inline.children.filter((token) => token.type === 'text');
    // If the transcription changes, leave unfamiliar markup untouched.
    if (labels.length !== targets.length || inline.children.some((t) => !['softbreak', 'text'].includes(t.type))) continue;
    const ids = targets.map((name) => chapters.get(section)?.get(name));
    if (ids.some((id) => !id)) continue;
    if (source) steps.push(...labels.map((label, index) => ({
      id: ids[index], label: label.content, chapter: section, source,
    })));
    let line = 0;
    inline.children = inline.children.flatMap((token) => {
      if (token.type === 'softbreak') return [new token.constructor('hardbreak', 'br', 0)];
      const link = new token.constructor('link_open', 'a', 1);
      link.attrSet('href', '#' + ids[line++]);
      return [link, token, new token.constructor('link_close', 'a', -1)];
    });
  }
  return steps;
}
