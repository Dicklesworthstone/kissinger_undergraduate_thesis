/* The complete bibliography and source links are available in static HTML. */
(() => {
  'use strict';

  const site = 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/';
  const target = (file, id) => site + file + '#' + encodeURIComponent(id);
  const normalized = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
  const invalidCatalog = () => new Error('The bibliography catalog does not match this page.');
  const httpURL = value => typeof value === 'string' && /^https?:\/\/[^\s]+$/u.test(value);

  function catalogEntries(catalog) {
    if (catalog?.format !== 'kissinger-bibliography-catalog' || catalog.version !== 1 ||
        catalog.document !== 'thesis' || !Array.isArray(catalog.categories) ||
        !Array.isArray(catalog.entries)) throw invalidCatalog();
    const categories = new Map();
    for (const category of catalog.categories) {
      if (!category || typeof category.id !== 'string' || typeof category.label !== 'string' ||
          categories.has(category.id)) throw invalidCatalog();
      categories.set(category.id, category.label);
    }
    const entries = new Map();
    for (const entry of catalog.entries) {
      if (!entry || ['id', 'anchor', 'category', 'categoryLabel', 'label', 'text'].some(key => typeof entry[key] !== 'string') ||
          entries.has(entry.id) || categories.get(entry.category) !== entry.categoryLabel ||
          entry.url !== target('bibliography.html', entry.id) || entry.thesisUrl !== target('kissinger_thesis.html', entry.anchor) ||
          !Array.isArray(entry.links) || entry.links.some(link => !httpURL(link)) ||
          new Set(entry.links).size !== entry.links.length || !Array.isArray(entry.relatedNotes)) throw invalidCatalog();
      const notes = new Set();
      for (const note of entry.relatedNotes) {
        if (!note || typeof note.id !== 'string' || typeof note.label !== 'string' || notes.has(note.id) ||
            note.url !== target('sources.html', note.id) || note.thesisUrl !== target('kissinger_thesis.html', note.id) ||
            !Array.isArray(note.urls) || !note.urls.length || new Set(note.urls).size !== note.urls.length ||
            note.urls.some(url => !entry.links.includes(url))) throw invalidCatalog();
        notes.add(note.id);
      }
      entries.set(entry.id, entry);
    }
    return entries;
  }

  function createReadingList(catalog, selection, filters = {}, exportedAt = new Date().toISOString()) {
    const entries = catalogEntries(catalog);
    if (!Array.isArray(selection) || !selection.length) throw invalidCatalog();
    const chosen = new Set();
    const selected = selection.map(snapshot => {
      const id = typeof snapshot === 'string' ? snapshot : snapshot?.id;
      const entry = entries.get(id);
      if (!entry || chosen.has(id) || (filters.category && filters.category !== 'all' && entry.category !== filters.category)) throw invalidCatalog();
      chosen.add(id);
      if (typeof snapshot !== 'string' && (snapshot.category !== entry.category ||
          snapshot.label !== entry.label || normalized(snapshot.text) !== entry.text ||
          !Array.isArray(snapshot.links) || JSON.stringify(snapshot.links) !== JSON.stringify(entry.links))) throw invalidCatalog();
      return {
        id: entry.id, anchor: entry.anchor, category: entry.category,
        categoryLabel: entry.categoryLabel, label: entry.label, text: entry.text,
        url: entry.url, thesisUrl: entry.thesisUrl, links: [...entry.links],
        relatedNotes: entry.relatedNotes.map(note => ({ ...note, urls: [...note.urls] })),
      };
    });
    const categories = new Set(selected.map(entry => entry.category));
    return {
      format: 'kissinger-bibliography-reading-list', version: 1, document: 'thesis',
      title: 'The Meaning of History — Bibliography reading list',
      canonical: site + 'bibliography.html', exportedAt,
      description: 'Each entry is a complete original bibliography paragraph and may name several works. Related notes share only an exact supplied URL; no authorship, work, edition, or quotation identity has been inferred.',
      filters: { q: filters.q || '', category: filters.category || 'all' },
      categories: catalog.categories.filter(category => categories.has(category.id)).map(category => ({ ...category })),
      entries: selected,
    };
  }

  function readingListMarkdown(list) {
    const escape = value => String(value).replace(/([\\`*_{}\[\]<>#!|])/gu, '\\$1');
    const url = value => String(value).replace(/[<>\s\\]/gu, character => encodeURIComponent(character));
    const link = (label, href) => `[${escape(label)}](<${url(href)}>)`;
    const lines = ['# ' + list.title, '', `${list.entries.length} complete original bibliography entries.`, '',
      list.description, '', 'Exported: ' + escape(list.exportedAt), ''];
    if (list.filters.q) lines.push('**Search:** ' + escape(list.filters.q), '');
    if (list.filters.category !== 'all') {
      const category = list.categories.find(category => category.id === list.filters.category);
      lines.push('**Category:** ' + escape(category?.label || list.filters.category), '');
    }
    for (const category of list.categories) {
      lines.push('## ' + escape(category.label), '');
      for (const entry of list.entries.filter(entry => entry.category === category.id)) {
        lines.push('### ' + escape(entry.label), '',
          link('Bibliography entry', entry.url) + ' · ' + link('Original paragraph in the thesis', entry.thesisUrl), '',
          ...entry.text.split('\n').map(line => '> ' + escape(line)), '');
        if (entry.links.length) {
          lines.push('**Supplied source links**', '');
          for (const source of entry.links) lines.push('- ' + link(source, source));
          lines.push('');
        }
        if (entry.relatedNotes.length) {
          lines.push('**Source notes containing the exact same supplied URL**', '',
            'These links do not identify which work or edition within this paragraph is intended.', '');
          for (const note of entry.relatedNotes) {
            lines.push('- ' + link('Source note [^' + note.label + ']', note.url) +
              ': ' + note.urls.map(source => link(source, source)).join(' · '));
          }
          lines.push('');
        }
      }
    }
    return lines.join('\n');
  }

  const api = { catalogEntries, createReadingList, readingListMarkdown };
  globalThis.BibliographyResearch = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;
  const form = document.getElementById('bibliography-filters');
  const search = globalThis.ReaderSearch;
  if (!form || !search) return;
  const { normalizeText, prepareText, findLiteralRange } = search;
  const query = document.getElementById('bibliography-query');
  const category = document.getElementById('bibliography-category');
  const status = document.getElementById('bibliography-status');
  const empty = document.getElementById('bibliography-empty');
  const collection = document.getElementById('bibliography-entries');
  const exportPanel = document.getElementById('bibliography-export');
  const exportStatus = document.getElementById('bibliography-export-status');
  const markdownButton = document.getElementById('bibliography-export-markdown');
  const jsonButton = document.getElementById('bibliography-export-json');
  const categories = new Map([...category.options].map(option => [option.value, option.textContent]));
  const records = [...document.querySelectorAll('.bibliography-card')].map(node => {
    const original = node.querySelector('.bibliography-original');
    const record = { node, id: node.id, category: node.dataset.bibliographyCategory };
    const copy = original.cloneNode(true);
    copy.querySelectorAll('.footnote-ref,.footnote-backref,.source-note-meta,.source-note-link,.source-mirror,[data-reader-exclude]').forEach(node => node.remove());
    const urls = [...copy.querySelectorAll('a[href]')].map(link => link.getAttribute('href')).filter(href => /^https?:\/\//u.test(href));
    record.snapshot = { id: record.id, category: record.category,
      label: node.querySelector('.bibliography-permalink').textContent,
      text: normalizeText(copy.textContent), links: [...new Set(urls)] };
    record.text = normalizeText([categories.get(record.category), original.textContent, ...urls].join(' '));
    record.prepared = prepareText(record.text);
    return record;
  });
  const byId = new Map(records.map(record => [record.id, record]));
  const groups = [...document.querySelectorAll('.bibliography-category-group')];
  const groupsById = new Map(groups.map(group => [group.id, group]));
  let timer;
  let state = { category: 'all', q: '' };
  let targetCard = null;

  function readURL() {
    const params = new URLSearchParams(location.search);
    return {
      category: categories.has(params.get('category')) ? params.get('category') : 'all',
      q: normalizeText(params.get('q') || '').slice(0, 200),
    };
  }

  function writeURL({ hash = '', push = false } = {}) {
    const url = new URL(location.href);
    for (const name of ['q', 'category']) url.searchParams.delete(name);
    if (state.q) url.searchParams.set('q', state.q);
    if (state.category !== 'all') url.searchParams.set('category', state.category);
    url.hash = hash;
    try {
      if (url.href !== location.href) history[push ? 'pushState' : 'replaceState'](null, '', url);
    } catch (_) { if (push && hash) location.hash = hash; }
  }

  function apply() {
    // Preserve spaces and the caret while the reader is typing a phrase.
    if (document.activeElement !== query) query.value = state.q;
    category.value = state.category;
    const needle = state.q ? prepareText(state.q) : null;
    let count = 0;
    for (const record of records) {
      const match = (state.category === 'all' || state.category === record.category) &&
        (!needle || findLiteralRange(record.text, needle, record.prepared));
      record.node.hidden = !match;
      if (match) count++;
    }
    for (const group of groups) group.hidden = ![...group.querySelectorAll('.bibliography-card')].some(node => !node.hidden);
    collection.hidden = count === 0;
    if (markdownButton) markdownButton.disabled = jsonButton.disabled = count === 0;
    empty.hidden = count !== 0;
    status.textContent = `Showing ${count} of ${records.length} bibliography ${count === 1 ? 'entry' : 'entries'}${state.category === 'all' ? '.' : ' in ' + categories.get(state.category) + '.'}`;
  }

  function clearTarget() {
    targetCard?.classList.remove('bibliography-target');
    targetCard = null;
  }

  function filter() {
    clearTimeout(timer);
    clearTarget();
    state.q = normalizeText(query.value).slice(0, 200);
    apply();
    writeURL();
  }

  function destination(hash) {
    let id;
    try { id = decodeURIComponent(hash.replace(/^#/u, '')); } catch (_) { return null; }
    if (byId.has(id)) return { node: byId.get(id).node, category: 'all', record: true };
    if (groupsById.has(id)) return { node: groupsById.get(id), category: groupsById.get(id).dataset.categoryGroup };
    if (id === collection.id) return { node: collection, category: 'all' };
    return null;
  }

  function showDestination(target, { focus = false } = {}) {
    clearTimeout(timer);
    clearTarget();
    // An entry or category link takes priority over an incompatible search.
    state = { category: target.category, q: '' };
    query.value = '';
    apply();
    if (target.record) {
      targetCard = target.node;
      targetCard.classList.add('bibliography-target');
    }
    requestAnimationFrame(() => {
      target.node.scrollIntoView({ block: 'start' });
      if (focus) {
        target.node.tabIndex = -1;
        target.node.focus({ preventScroll: true });
      }
    });
  }

  function restoreURL() {
    clearTimeout(timer);
    clearTarget();
    state = readURL();
    query.value = state.q;
    const target = destination(location.hash);
    if (target) { showDestination(target); writeURL({ hash: location.hash }); }
    else apply();
  }


  function exportReadingList(markdown) {
    clearTimeout(timer);
    // Commit a pending search before taking the export snapshot, including a
    // click made inside the input's short debounce interval.
    if (normalizeText(query.value).slice(0, 200) !== state.q) filter();
    const selection = records.filter(record => !record.node.hidden).map(record => record.snapshot);
    if (!selection.length) { exportStatus.textContent = 'No matching entries to export. Clear the filters or try another search.'; return; }
    try {
      const catalog = JSON.parse(document.getElementById('bibliography-catalog').textContent);
      const list = createReadingList(catalog, selection, { ...state });
      const contents = markdown ? readingListMarkdown(list) : JSON.stringify(list, null, 2) + '\n';
      const objectURL = URL.createObjectURL(new Blob([contents], {
        type: markdown ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8',
      }));
      const download = document.createElement('a');
      download.href = objectURL;
      download.download = 'kissinger-bibliography-reading-list.' + (markdown ? 'md' : 'json');
      try {
        document.body.append(download);
        download.click();
      } finally {
        download.remove();
        setTimeout(() => URL.revokeObjectURL(objectURL), 30000);
      }
      exportStatus.textContent = `Exported all ${list.entries.length} matching bibliography ${list.entries.length === 1 ? 'entry' : 'entries'}.`;
    } catch (_) {
      exportStatus.textContent = 'Could not export this reading list. Reload the page and try again, or download the complete catalog.';
    }
  }
  if (exportPanel && markdownButton && jsonButton && exportStatus) {
    markdownButton.addEventListener('click', () => exportReadingList(true));
    jsonButton.addEventListener('click', () => exportReadingList(false));
    exportPanel.hidden = false;
  }

  form.hidden = false;
  restoreURL();
  query.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(filter, 140);
  });
  category.addEventListener('change', () => {
    state.category = category.value;
    filter();
  });
  document.getElementById('bibliography-clear').addEventListener('click', () => {
    state = { category: 'all', q: '' };
    query.value = '';
    filter();
    query.focus();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    filter();
    const first = records.find(record => !record.node.hidden)?.node;
    if (first) { first.focus({ preventScroll: true }); first.scrollIntoView({ block: 'start' }); }
  });
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const link = event.target.closest('a[href^="#"]');
    const target = link && destination(link.getAttribute('href'));
    if (!target) return;
    event.preventDefault();
    showDestination(target, { focus: true });
    writeURL({ hash: link.getAttribute('href'), push: true });
  });
  window.addEventListener('popstate', restoreURL);
  window.addEventListener('hashchange', restoreURL);
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !event.target.closest('input,textarea,select,[contenteditable="true"]')) {
      event.preventDefault();
      query.focus();
    }
  });
  const header = document.querySelector('.bibliography-header');
  const setHeaderOffset = () => document.documentElement.style.scrollPaddingTop = `${header.offsetHeight + 16}px`;
  setHeaderOffset();
  if ('ResizeObserver' in window) new ResizeObserver(setHeaderOffset).observe(header);
})();
