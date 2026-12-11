// Search the published readers independently, preserving the query across navigation.
(() => {
  'use strict';
  const panel = document.getElementById('edition-search');
  const core = globalThis.ReaderSearch;
  if (!panel || !core) return;
  const form = panel.querySelector('form');
  const input = form.elements.phrase;
  const modeInput = form.elements.mode;
  const documentInput = form.elements.document;
  const status = panel.querySelector('[role="status"]');
  const results = panel.querySelector('.edition-results');
  const downloads = panel.querySelector('[data-search-download]');
  const clear = panel.querySelector('[data-search-clear]');
  const sources = [...document.querySelectorAll('a[data-search-source]')];
  const documents = new Map();
  const requestTimeout = 15000;
  let generation = 0;
  let activeSearch = null;

  async function indexReader(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeout);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-cache' });
      if (!response.ok) throw new Error('Reader unavailable');
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const article = doc.getElementById('reader');
      if (!article) throw new Error('Reader missing');
      article.querySelectorAll('.footnote-ref,.footnote-backref,[data-reader-exclude],.related-reading,.outline-map-link,.transcription-variants').forEach(node => node.remove());
      const chunks = new Map();
      // Assign each text node to its innermost addressable block, so nested
      // quotations and lists count once and inline emphasis never splits words.
      const walker = doc.createTreeWalker(article, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const block = walker.currentNode.parentElement.closest('[id]');
        if (!block || block === article) continue;
        if (!chunks.has(block)) chunks.set(block, []);
        chunks.get(block).push(walker.currentNode.nodeValue);
      }
      const headings = [];
      const rows = [];
      for (const block of article.querySelectorAll('[id]')) {
        const text = core.normalizeText((chunks.get(block) || []).join(''));
        if (!text) continue;
        if (/^H[1-6]$/.test(block.tagName)) {
          const level = Number(block.tagName[1]);
          headings.length = level;
          headings[level - 1] = text;
        }
        const section = block.closest('.footnotes') ? 'Footnotes' : headings.filter(Boolean).slice(-2).join(' › ');
        rows.push({ id: block.id, text, section, prepared: core.prepareText(text) });
      }
      return rows;
    } finally {
      clearTimeout(timeout);
    }
  }

  function load(source) {
    if (!documents.has(source.href)) {
      const pending = indexReader(source.href).catch(error => {
        if (documents.get(source.href) === pending) documents.delete(source.href);
        throw error;
      });
      documents.set(source.href, pending);
    }
    return documents.get(source.href);
  }

  const published = 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/';

  function passageURL(source, row, query, mode, canonical = false) {
    const url = canonical ? new URL(source.getAttribute('href'), published) : new URL(source.href);
    url.searchParams.set('q', query);
    if (mode !== 'phrase') url.searchParams.set('mode', mode);
    url.hash = encodeURIComponent(row.id);
    return url.href;
  }

  function concordance({ query, mode, documentId, states }) {
    const groups = states.map(({ source, hits }) => ({
      documentId: source.dataset.searchDocument,
      title: source.dataset.searchSource,
      generated: source.dataset.searchDocument !== 'thesis',
      passages: hits.map(({ row, ranges }) => ({
        anchor: row.id, section: row.section, text: row.text,
        url: passageURL(source, row, query, mode, true),
        ranges: ranges.map(({ start, end }) => ({ start, end, match: row.text.slice(start, end) })),
      })),
    }));
    return {
      format: 'kissinger-search-concordance', version: 1, query, mode, documentId,
      passageCount: groups.reduce((sum, group) => sum + group.passages.length, 0),
      offsets: 'UTF-16 code units in normalized passage text, zero-based start and exclusive end',
      documents: groups,
    };
  }

  function markdownConcordance(data) {
    const escape = text => text.replace(/([\\`*_{}\[\]<>#!|~&])/gu, '\\$1');
    const labels = { phrase: 'Exact phrase', all: 'All words', any: 'Any word' };
    const lines = ['# The Meaning of History — Search results', '',
      labels[data.mode] + ' · “' + escape(data.query) + '” · ' + data.passageCount +
        (data.passageCount === 1 ? ' matching passage' : ' matching passages'), '',
      'Passages use the searchable text of the web edition, with whitespace normalized. Follow each link for the original context and formatting.', ''];
    for (const group of data.documents) {
      lines.push('## ' + escape(group.title) + ' (' + group.passages.length + ')', '',
        group.generated ? 'Generated study aid.' : 'Henry A. Kissinger, The Meaning of History, undergraduate thesis.', '');
      for (const [index, passage] of group.passages.entries()) {
        lines.push('### [' + (index + 1) + '. ' + escape(passage.section || 'Document') + '](<' + passage.url + '>)', '',
          '> ' + escape(passage.text), '');
      }
    }
    return lines.join('\n');
  }

  function downloadResults(snapshot, format) {
    const data = concordance(snapshot);
    const json = format === 'json';
    const content = json ? JSON.stringify(data, null, 2) + '\n' : markdownConcordance(data);
    const url = URL.createObjectURL(new Blob([content], { type: json ? 'application/json' : 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'kissinger-search-results.' + (json ? 'json' : 'md');
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function offerDownload(snapshot) {
    downloads.hidden = !snapshot;
    downloads.onclick = snapshot ? event => {
      const button = event.target.closest('button[data-format]');
      if (button && snapshot.version === generation) downloadResults(snapshot, button.dataset.format);
    } : null;
  }

  function showGroup(source, hits, group, query, mode) {
    group.replaceChildren();
    group.hidden = !hits.length;
    if (!hits.length) return;
    const title = document.createElement('h3');
    title.textContent = source.dataset.searchSource + ' (' + hits.length + ')';
    const list = document.createElement('ul');
    const more = document.createElement('button');
    more.type = 'button';
    let shown = 0;
    function append() {
      const end = Math.min(shown + 8, hits.length);
      for (; shown < end; shown++) {
        const { row, ranges } = hits[shown];
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = passageURL(source, row, query, mode);
        const location = document.createElement('span');
        location.textContent = row.section || 'Document';
        link.append(location);
        for (const part of core.makeExcerptParts(row.text, ranges, 70)) {
          if (part.match) {
            const mark = document.createElement('mark');
            mark.textContent = part.text;
            link.append(mark);
          } else link.append(part.text);
        }
        item.append(link);
        list.append(item);
      }
      more.hidden = shown === hits.length;
      more.textContent = 'Show more from ' + source.dataset.searchSource;
    }
    more.addEventListener('click', () => {
      const next = shown;
      append();
      list.children[next]?.firstElementChild.focus();
    });
    append();
    group.append(title, list, more);
  }

  function cleanQuery(value) {
    return core.normalizeText(value).slice(0, 200);
  }

  function cleanDocument(value) {
    return sources.some(source => source.dataset.searchDocument === value) ? value : 'all';
  }

  function updateURL(query, mode, documentId) {
    const url = new URL(location.href);
    if (query) url.searchParams.set('q', query);
    else url.searchParams.delete('q');
    if (mode !== 'phrase') url.searchParams.set('mode', mode);
    else url.searchParams.delete('mode');
    if (documentId !== 'all') url.searchParams.set('doc', documentId);
    else url.searchParams.delete('doc');
    if (url.href !== location.href) {
      try { history.pushState(null, '', url); } catch (_) { /* Search also works in local previews. */ }
    }
  }

  function runSearch(value, writeHistory = false) {
    const version = ++generation;
    const query = cleanQuery(value);
    const mode = core.normalizeMode(modeInput?.value);
    const documentId = cleanDocument(documentInput?.value);
    activeSearch = { query, mode, documentId };
    offerDownload(null);
    input.value = query;
    if (writeHistory) updateURL(query, mode, documentId);
    results.replaceChildren();
    if (clear) clear.hidden = !query;
    if (!query) { status.textContent = ''; return; }
    const needle = core.prepareQuery(query, mode);
    const selected = sources.filter(source => documentId === 'all' || source.dataset.searchDocument === documentId);
    const states = selected.map(source => {
      const group = document.createElement('section');
      group.hidden = true;
      results.append(group);
      return { source, group, pending: true, failed: false, count: 0 };
    });

    function announce() {
      if (version !== generation) return;
      const total = states.reduce((count, state) => count + state.count, 0);
      const pending = states.filter(state => state.pending);
      const failed = states.filter(state => state.failed);
      // Do not offer a partial concordance or retain a previous query during retries.
      offerDownload(total && !pending.length && !failed.length ? { version, query, mode, documentId, states } : null);
      const count = total + (total === 1 ? ' matching passage' : ' matching passages');
      status.textContent = count + ' for “' + query + '”.' +
        (pending.length ? ' Still searching ' + pending.map(state => state.source.dataset.searchSource).join(', ') + '…' : '') +
        (failed.length ? ' Could not load ' + failed.map(state => state.source.dataset.searchSource).join(', ') + '. Retry below.' : '');
    }

    async function searchSource(state, restoreFocus = false) {
      state.pending = true;
      state.failed = false;
      state.group.hidden = true;
      announce();
      try {
        const rows = await load(state.source);
        if (version !== generation) return;
        const hits = [];
        for (const row of rows) {
          const ranges = core.findQueryRanges(row.text, needle, row.prepared, row.text.length);
          if (ranges.length) hits.push({ row, ranges });
        }
        state.count = hits.length;
        state.hits = hits;
        showGroup(state.source, hits, state.group, query, mode);
      } catch (_) {
        if (version !== generation) return;
        state.failed = true;
        state.group.replaceChildren();
        const title = document.createElement('h3');
        title.textContent = state.source.dataset.searchSource;
        const explanation = document.createElement('p');
        explanation.textContent = 'This reader could not be searched. Other results remain available.';
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = 'Retry ' + state.source.dataset.searchSource;
        retry.addEventListener('click', () => searchSource(state, true));
        state.group.append(title, explanation, retry);
        state.group.hidden = false;
      } finally {
        state.pending = false;
        announce();
        if (restoreFocus && version === generation) {
          const heading = state.group.querySelector('h3');
          if (heading && !state.group.hidden) {
            heading.tabIndex = -1;
            heading.focus();
          } else input.focus();
        }
      }
    }

    for (const state of states) searchSource(state);
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    runSearch(input.value, true);
  });
  input.addEventListener('input', () => {
    generation++;
    activeSearch = null;
    offerDownload(null);
    status.textContent = '';
    results.replaceChildren();
    if (clear) clear.hidden = !input.value;
  });
  for (const control of [modeInput, documentInput]) {
    control?.addEventListener('change', () => runSearch(input.value, true));
  }
  clear?.addEventListener('click', () => {
    runSearch('', true);
    input.focus();
  });
  const restore = () => {
    const params = new URL(location.href).searchParams;
    if (modeInput) modeInput.value = core.normalizeMode(params.get('mode'));
    if (documentInput) documentInput.value = cleanDocument(params.get('doc'));
    runSearch(params.get('q') || '');
  };
  window.addEventListener('popstate', restore);
  window.addEventListener('offline-edition-change', event => {
    if (event.detail?.scope !== new URL('./', document.baseURI).href) return;
    generation++;
    documents.clear();
    if (activeSearch !== null) runSearch(activeSearch.query);
  });
  panel.hidden = false;
  restore();
})();
