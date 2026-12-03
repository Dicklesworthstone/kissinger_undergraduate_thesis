import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCUMENTS, renderMarkdown } from './build-readers.mjs';
import { parseMindmap } from './outline-map.mjs';
import { buildStudyCatalog } from './study-guide.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const escape = value => String(value).replace(/[&<>"']/gu, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));
const fragment = id => '#' + encodeURIComponent(id);

export function renderStudyGuide(catalog, template) {
  const kinds = [
    { id: 'question', label: 'Questions', description: 'All original question prompts, with links to their generated answers. Use the thesis to check each interpretation.' },
    { id: 'synthesis', label: 'Synthesis', description: 'Sections of the generated synthesis, in their original order.' },
    { id: 'outline', label: 'Outline & map', description: 'The same source labels connected in the outline and mindmap. Each entry opens both views at the exact matching location.' },
  ];
  const card = entry => `<article class="study-card" id="${escape(entry.id)}" data-study-type="${entry.type}" data-study-sections="${escape(entry.sections.join(' '))}" tabindex="-1">
    ${entry.context ? `<p class="study-context" data-study-text>${escape(entry.context)}</p>` : ''}
    <h3 data-study-text><a class="study-permalink" href="${escape(fragment(entry.id))}">${escape(entry.title)}</a></h3>
    ${entry.prompt ? `<p class="study-prompt" data-study-text>${escape(entry.prompt)}</p>` : ''}
    <p class="study-actions"><a href="${escape(entry.source)}">${entry.type === 'question' ? 'Read question in context' : entry.type === 'outline' ? 'Read in outline' : 'Read synthesis section'} →</a>${entry.answer ? `<a href="${escape(entry.answer)}">Read generated answer →</a>` : ''}${entry.map ? `<a href="${escape(entry.map)}">Explore in map →</a>` : ''}</p>
    <div class="study-routes">${entry.related.length ? `<p>Topical reading in the thesis</p><ul>${entry.related.map(route => `<li><a href="kissinger_thesis.html${escape(fragment(route.id))}">${escape(route.label)}</a></li>`).join('')}</ul>` : '<p class="study-unassigned">No topical thesis route supplied for this entry.</p>'}</div>
  </article>`;
  const values = {
    questionCount: catalog.counts.questions,
    synthesisCount: catalog.counts.synthesis,
    outlineCount: catalog.counts.outline,
    entryCount: catalog.counts.entries,
    unassignedQuestionCount: catalog.counts.unassignedQuestions,
    sectionOptions: catalog.sections.map(section => `<option value="${escape(section.id)}">${escape(section.path)} (${section.count})</option>`).join(''),
    sectionLinks: catalog.sections.filter(section => section.level === 2).map(section => `<a href="study-guide.html?section=${escape(encodeURIComponent(section.id))}" data-study-section="${escape(section.id)}">${escape(section.label)} <span>${section.count}</span></a>`).join('\n'),
    typeLinks: kinds.map(kind => `<a href="#study-${kind.id}" data-study-kind="${kind.id}">${kind.label} <span>${catalog.entries.filter(entry => entry.type === kind.id).length}</span></a>`).join(''),
    collections: kinds.map(kind => `<section id="study-${kind.id}" class="study-collection" data-study-collection="${kind.id}" aria-labelledby="study-${kind.id}-title">
      <h2 id="study-${kind.id}-title">${kind.label}</h2><p class="study-collection-intro">${kind.description}</p>
      <div class="study-grid">${catalog.entries.filter(entry => entry.type === kind.id).map(card).join('\n')}</div>
    </section>`).join('\n'),
  };
  return template.replace(/\{\{(\w+)\}\}/gu, (_, key) => {
    if (!(key in values)) throw new Error('Unknown study-guide template value: ' + key);
    return values[key];
  }).replace(/[ \t]+$/gm, '');
}

export async function buildStudyGuide({ root = ROOT, check = false } = {}) {
  const [sources, mapSource, template] = await Promise.all([
    Promise.all(DOCUMENTS.map(document => readFile(path.join(root, document.source), 'utf8'))),
    readFile(path.join(root, 'content/mindmap.mmd'), 'utf8'),
    readFile(path.join(root, 'templates/study-guide.html'), 'utf8'),
  ]);
  const { root: mapTree, nodes } = parseMindmap(mapSource);
  const rendered = Object.fromEntries(DOCUMENTS.map((document, index) => [document.id,
    renderMarkdown(sources[index], { documentId: document.id, mapTree })]));
  const catalog = buildStudyCatalog({ ...rendered, nodes });
  const html = renderStudyGuide(catalog, template);
  const json = JSON.stringify(catalog, null, 2) + '\n';
  const outputs = new Map([['study-guide.html', html], ['docs/study-guide.html', html],
    ['study-guide.json', json], ['docs/study-guide.json', json]]);
  for (const name of ['study-progress.js', 'study-responses.js', 'study-guide.js', 'study-guide.css']) outputs.set('docs/assets/' + name, await readFile(path.join(root, 'assets', name), 'utf8'));
  const stale = [];
  for (const [name, contents] of outputs) {
    const target = path.join(root, name);
    let previous;
    try { previous = await readFile(target, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (previous === contents) continue;
    if (check) stale.push(name);
    else { await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, contents, 'utf8'); }
  }
  if (stale.length) throw new Error(`Study guide is stale. Run npm run build:\n${stale.join('\n')}`);
  return { catalog, outputs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { catalog } = await buildStudyGuide({ check: process.argv.includes('--check') });
  console.log(`Study guide: ${catalog.counts.questions} questions, ${catalog.counts.synthesis} synthesis sections, ${catalog.counts.outline} outline/map entries.`);
}
