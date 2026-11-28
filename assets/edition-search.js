// Search the three published readers on demand and link to their static passage IDs.
(() => {
  const panel = document.getElementById('edition-search');
  const form = panel.querySelector('form');
  const input = form.elements.phrase;
  const status = panel.querySelector('[role="status"]');
  const results = panel.querySelector('.edition-results');
  const sources = [...document.querySelectorAll('a[data-search-source]')];
  const documents = new Map();
  let generation = 0;

  async function indexReader(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Reader unavailable');
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const article = doc.getElementById('reader');
    if (!article) throw new Error('Reader missing');
    article.querySelectorAll('.footnote-ref,.footnote-backref,[data-reader-exclude],.related-reading,.outline-map-link').forEach(node => node.remove());
    const chunks = new Map();
    // Assign each text node to its innermost addressable block, so nested lists
    // and quotations count a matching passage only once.
    const walker = doc.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const block = walker.currentNode.parentElement.closest('[id]');
      if (block === article) continue;
      if (!chunks.has(block)) chunks.set(block, []);
      chunks.get(block).push(walker.currentNode.nodeValue);
    }
    const headings = [];
    const rows = [];
    for (const block of article.querySelectorAll('[id]')) {
      const text = (chunks.get(block) || []).join('').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      if (/^H[1-6]$/.test(block.tagName)) {
        const level = Number(block.tagName[1]);
        headings.length = level;
        headings[level - 1] = text;
      }
      const section = block.closest('.footnotes') ? 'Footnotes' : headings.filter(Boolean).slice(-2).join(' › ');
      rows.push({ id: block.id, text, section });
    }
    return rows;
  }

  function load(source) {
    if (!documents.has(source.href)) {
      documents.set(source.href, indexReader(source.href).catch(error => {
        documents.delete(source.href);
        throw error;
      }));
    }
    return documents.get(source.href);
  }

  function showGroup(source, hits) {
    const group = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = source.dataset.searchSource + ' (' + hits.length + ')';
    const list = document.createElement('ul');
    const more = document.createElement('button');
    more.type = 'button';
    let shown = 0;
    function append() {
      const end = Math.min(shown + 8, hits.length);
      for (; shown < end; shown++) {
        const { row, index, length } = hits[shown];
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = source.href + '#' + encodeURIComponent(row.id);
        const location = document.createElement('span');
        location.textContent = row.section;
        const mark = document.createElement('mark');
        mark.textContent = row.text.slice(index, index + length);
        const left = Math.max(0, index - 55);
        const right = Math.min(row.text.length, index + length + 85);
        link.append(location, (left ? '…' : '') + row.text.slice(left, index), mark,
          row.text.slice(index + length, right) + (right < row.text.length ? '…' : ''));
        item.append(link);
        list.append(item);
      }
      more.hidden = shown === hits.length;
      more.textContent = 'Show more from ' + source.dataset.searchSource;
    }
    more.addEventListener('click', () => {
      const next = shown;
      append();
      list.children[next].firstElementChild.focus();
    });
    append();
    group.append(title, list, more);
    results.append(group);
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const version = ++generation;
    const query = input.value.replace(/\s+/g, ' ').trim();
    results.replaceChildren();
    if (!query) { status.textContent = ''; input.focus(); return; }
    status.textContent = 'Searching the edition…';
    const pattern = new RegExp(Array.from(query, character => '\\^$.*+?()[]{}|'.includes(character) ? '\\' + character : character).join(''), 'iu');
    const collections = await Promise.allSettled(sources.map(load));
    if (version !== generation) return;
    const failed = [];
    let total = 0;
    for (const [index, collection] of collections.entries()) {
      const source = sources[index];
      if (collection.status === 'rejected') { failed.push(source.dataset.searchSource); continue; }
      const hits = [];
      for (const row of collection.value) {
        const match = pattern.exec(row.text);
        if (match) hits.push({ row, index: match.index, length: match[0].length });
      }
      total += hits.length;
      if (hits.length) showGroup(source, hits);
    }
    const count = total + (total === 1 ? ' matching passage' : ' matching passages');
    status.textContent = (failed.length === sources.length ? '' : count + ' for “' + query + '”. ') +
      (failed.length ? 'Could not load ' + failed.join(', ') + '. Submit again to retry.' : '');
  });
  input.addEventListener('input', () => {
    generation++;
    status.textContent = '';
    results.replaceChildren();
  });
  panel.hidden = false;
})();
