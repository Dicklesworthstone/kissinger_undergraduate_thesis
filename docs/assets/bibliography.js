/* The complete bibliography and source links are available in static HTML. */
(() => {
  'use strict';
  const form = document.getElementById('bibliography-filters');
  const search = globalThis.ReaderSearch;
  if (!form || !search) return;
  const { normalizeText, prepareText, findLiteralRange } = search;
  const query = document.getElementById('bibliography-query');
  const category = document.getElementById('bibliography-category');
  const status = document.getElementById('bibliography-status');
  const empty = document.getElementById('bibliography-empty');
  const collection = document.getElementById('bibliography-entries');
  const categories = new Map([...category.options].map(option => [option.value, option.textContent]));
  const records = [...document.querySelectorAll('.bibliography-card')].map(node => {
    const original = node.querySelector('.bibliography-original');
    const record = { node, id: node.id, category: node.dataset.bibliographyCategory };
    const urls = [...original.querySelectorAll('a[href]')].map(link => link.getAttribute('href')).filter(href => /^https?:\/\//u.test(href));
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
