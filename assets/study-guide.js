(() => {
  'use strict';
  const search = globalThis.ReaderSearch;
  if (!search) return;
  const form = document.querySelector('#study-filters');
  if (!form) return;
  const query = document.querySelector('#study-query');
  const section = document.querySelector('#study-section');
  const type = document.querySelector('#study-type');
  const status = document.querySelector('#study-status');
  const notice = document.querySelector('#study-location-notice');
  const more = document.querySelector('#study-more');
  const empty = document.querySelector('#study-empty');
  const collections = [...document.querySelectorAll('[data-study-collection]')];
  const entries = [...document.querySelectorAll('.study-card')].map(element => ({
    element,
    type: element.dataset.studyType,
    sections: element.dataset.studySections.split(' ').filter(Boolean),
    text: search.prepareText([...element.querySelectorAll('[data-study-text]')].map(node => node.textContent).join(' ')).folded,
  }));
  const sections = new Set([...section.options].map(option => option.value));
  const types = new Set([...type.options].map(option => option.value));
  const PAGE = 30;
  let visibleLimit = PAGE;
  let matching = [];
  let active = { q: '', section: 'all', type: 'all' };

  function readLocation() {
    const params = new URL(location.href).searchParams;
    return {
      q: (params.get('q') || '').slice(0, 200).trim(),
      section: sections.has(params.get('section')) ? params.get('section') : 'all',
      type: types.has(params.get('type')) ? params.get('type') : 'all',
    };
  }

  function showControls() {
    query.value = active.q;
    section.value = active.section;
    type.value = active.type;
  }

  function writeLocation(method, keepHash = false) {
    const url = new URL(location.href);
    for (const key of ['q', 'section', 'type']) {
      if (active[key] && active[key] !== 'all') url.searchParams.set(key, active[key]);
      else url.searchParams.delete(key);
    }
    if (!keepHash) url.hash = '';
    if (url.href !== location.href) {
      try { history[method](null, '', url); } catch { /* Reading from a local file can disable history updates. */ }
    }
  }

  function applyFilters() {
    const expression = search.prepareQuery(active.q, 'all');
    matching = entries.filter(entry =>
      (active.type === 'all' || entry.type === active.type) &&
      (active.section === 'all' || (active.section === 'unassigned' ? !entry.sections.length : entry.sections.includes(active.section))) &&
      expression.terms.every(term => entry.text.includes(term)));
  }

  function render() {
    const visible = new Set(matching.slice(0, visibleLimit));
    for (const entry of entries) entry.element.hidden = !visible.has(entry);
    for (const collection of collections) {
      collection.hidden = !matching.slice(0, visibleLimit).some(entry => entry.type === collection.dataset.studyCollection);
    }
    const count = Math.min(visibleLimit, matching.length);
    const questionCount = matching.filter(entry => entry.type === 'question').length;
    status.textContent = `Showing ${count} of ${matching.length} matching materials (${questionCount} ${questionCount === 1 ? 'question' : 'questions'}).`;
    if (active.section !== 'all') status.textContent += ' Section: ' + section.selectedOptions[0].textContent + '.';
    if (active.q) status.textContent += ` Search: “${active.q}”.`;
    empty.hidden = matching.length > 0;
    more.hidden = count >= matching.length;
    more.textContent = `Show next ${Math.min(PAGE, matching.length - count)} materials`;
    for (const link of document.querySelectorAll('[data-study-section]')) {
      if (link.dataset.studySection === active.section) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    for (const link of document.querySelectorAll('[data-study-kind]')) {
      if (link.dataset.studyKind === active.type) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }

  function revealHash({ focus = false } = {}) {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const collection = collections.find(item => item.id === id);
    if (collection) {
      active.type = collection.dataset.studyCollection;
      showControls(); applyFilters();
      if (!matching.length) {
        active.q = ''; active.section = 'all';
        showControls(); applyFilters();
      }
      visibleLimit = PAGE;
      writeLocation('replaceState', true);
      render();
      if (focus) collection.scrollIntoView({ block: 'start' });
      return;
    }
    const entry = entries.find(item => item.element.id === id);
    if (!entry) return;
    let index = matching.indexOf(entry);
    if (index < 0) {
      active = { q: '', section: 'all', type: 'all' };
      showControls();
      applyFilters();
      index = matching.indexOf(entry);
      writeLocation('replaceState', true);
      notice.textContent = 'Filters were cleared to show the linked study material.';
      notice.hidden = false;
    }
    visibleLimit = Math.max(visibleLimit, Math.ceil((index + 1) / PAGE) * PAGE);
    render();
    if (focus) {
      entry.element.focus({ preventScroll: true });
      entry.element.scrollIntoView({ block: 'start' });
    }
  }

  function commit() {
    active = { q: query.value.slice(0, 200).trim(), section: section.value, type: type.value };
    visibleLimit = PAGE;
    notice.hidden = true;
    showControls();
    writeLocation('pushState');
    applyFilters();
    render();
  }

  form.addEventListener('submit', event => { event.preventDefault(); commit(); });
  section.addEventListener('change', commit);
  type.addEventListener('change', commit);
  document.querySelector('#study-clear').addEventListener('click', () => {
    query.value = ''; section.value = 'all'; type.value = 'all'; commit(); query.focus();
  });
  more.addEventListener('click', () => {
    const first = matching[visibleLimit];
    visibleLimit += PAGE;
    render();
    first?.element.focus();
  });
  for (const link of document.querySelectorAll('[data-study-section], [data-study-kind]')) {
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (link.dataset.studySection) section.value = link.dataset.studySection;
      if (link.dataset.studyKind) type.value = link.dataset.studyKind;
      commit();
      document.querySelector('#study-results').focus();
    });
  }
  addEventListener('popstate', () => {
    active = readLocation(); visibleLimit = PAGE; notice.hidden = true;
    showControls(); applyFilters(); render(); revealHash({ focus: Boolean(location.hash) });
  });
  addEventListener('hashchange', () => revealHash({ focus: true }));
  active = readLocation();
  showControls(); applyFilters(); render(); revealHash({ focus: Boolean(location.hash) });
  form.hidden = false;
  document.querySelector('.study-section-links').hidden = false;
})();
