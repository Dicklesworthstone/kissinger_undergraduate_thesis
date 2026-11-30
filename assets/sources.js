/* Search the complete static source catalog without fetching another document. */
(() => {
  'use strict';

  // These paths are the catalog's explicit citation contexts. A source-note
  // citation has no body chapter; never infer one from its label or position.
  function sectionPaths(value) {
    if (typeof value !== 'string' || !value || value === 'The thesis' ||
        /^Source note \[\^[\s\S]*\]$/u.test(value) || /^Inline note \d+$/u.test(value)) return [];
    const parts = value.split(' › ');
    return parts.map((_, index) => parts.slice(0, index + 1).join(' › '));
  }

  function inSection(reference, section) {
    return !section || sectionPaths(reference.section).includes(section);
  }

  function listSections(records) {
    const counts = new Map();
    for (const record of records) {
      const paths = new Set(record.references.flatMap(reference => sectionPaths(reference.section)));
      for (const path of paths) counts.set(path, (counts.get(path) || 0) + 1);
    }
    return [...counts].sort(([left], [right]) => left.localeCompare(right))
      .map(([path, notes]) => ({ path, notes }));
  }

  const api = { sectionPaths, inSection, listSections };
  globalThis.SourceResearch = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const form = document.getElementById('sources-filter');
  const core = globalThis.ReaderSearch;
  if (!form || !core) return;
  const query = document.getElementById('sources-query');
  const references = document.getElementById('sources-references');
  const host = document.getElementById('sources-host');
  const status = document.getElementById('sources-status');
  const more = document.getElementById('sources-more');
  const empty = document.getElementById('sources-empty');
  const sectionField = document.createElement('div');
  const sectionLabel = document.createElement('label');
  sectionLabel.htmlFor = 'sources-section';
  sectionLabel.textContent = 'Cited in chapter or subsection';
  const section = document.createElement('select');
  section.id = 'sources-section';
  section.name = 'section';
  sectionField.className = 'sources-section-field';
  sectionField.append(sectionLabel, section);
  form.querySelector('.sources-filter-actions').before(sectionField);
  const batch = 40;
  let shown = batch;
  let matches = [];
  const cards = [...document.querySelectorAll('.source-card')].map((node) => {
    const body = node.querySelector('.source-body');
    const urls = [...body.querySelectorAll('a[href]')].map((link) => link.getAttribute('href')).join(' ');
    const text = core.normalizeText(node.dataset.sourceLabel + ' ' + body.textContent + ' ' + urls);
    const references = [...node.querySelectorAll('.source-references li')].map(item => ({
      node: item, section: item.querySelector('[data-source-passage]')?.textContent || '',
      occurrences: item.querySelectorAll('[data-source-reference]').length,
    }));
    return { node, text, prepared: core.prepareText(text), linked: node.dataset.sourceLinked === 'true',
      hosts: JSON.parse(node.dataset.sourceHosts || '[]'), references,
      summary: node.querySelector('.source-references summary') };
  });
  const sections = listSections(cards);
  for (const entry of [{ path: '', notes: cards.length }, ...sections]) {
    const option = document.createElement('option');
    option.value = entry.path;
    option.textContent = entry.path ? `${entry.path} (${entry.notes})` : 'All thesis sections';
    section.append(option);
  }
  const sectionNames = new Set(['', ...sections.map(entry => entry.path)]);

  function stateURL() {
    const url = new URL(location.href);
    const text = core.normalizeText(query.value).slice(0, 200);
    if (text) url.searchParams.set('q', text); else url.searchParams.delete('q');
    if (references.value !== 'all') url.searchParams.set('references', references.value); else url.searchParams.delete('references');
    if (host.value) url.searchParams.set('host', host.value); else url.searchParams.delete('host');
    if (section.value) url.searchParams.set('section', section.value); else url.searchParams.delete('section');
    return url;
  }

  function render() {
    const visible = new Set(matches.slice(0, shown));
    for (const card of cards) card.node.hidden = !visible.has(card);
    more.hidden = shown >= matches.length;
    empty.hidden = matches.length !== 0;
    more.textContent = `Show ${Math.min(batch, Math.max(0, matches.length - shown))} more notes`;
    status.textContent = `${matches.length} ${matches.length === 1 ? 'source note' : 'source notes'} match. Showing ${Math.min(shown, matches.length)} of ${matches.length}.` +
      (section.value ? ` Citing passages are limited to ${section.value}.` : '');
  }

  function filter(writeHistory = false) {
    const text = core.normalizeText(query.value).slice(0, 200);
    const needle = core.prepareText(text);
    matches = cards.filter((card) =>
      (references.value === 'all' || card.linked === (references.value === 'linked')) &&
      (!host.value || card.hosts.includes(host.value)) &&
      (!section.value || card.references.some(reference => inSection(reference, section.value))) &&
      (!text || core.findLiteralRange(card.text, needle, card.prepared)));
    for (const card of cards) {
      let passages = 0;
      let occurrences = 0;
      for (const reference of card.references) {
        reference.node.hidden = !inSection(reference, section.value);
        if (!reference.node.hidden) { passages++; occurrences += reference.occurrences; }
      }
      if (card.summary) card.summary.textContent = `${passages} citing ${passages === 1 ? 'passage' : 'passages'}` +
        (occurrences > passages ? ` · ${occurrences} references` : '') +
        (section.value ? ' in this section' : '');
    }
    shown = batch;
    if (writeHistory) {
      const url = stateURL();
      url.hash = '';
      if (url.href !== location.href) { try { history.pushState(null, '', url); } catch (_) {} }
    }
    render();
  }

  function revealHash() {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (_) { return; }
    const card = cards.find((item) => item.node.id === id);
    if (!card) return;
    if (!matches.includes(card)) {
      query.value = '';
      references.value = 'all';
      host.value = '';
      section.value = '';
      filter();
      try { history.replaceState(null, '', stateURL()); } catch (_) {}
    }
    const index = matches.indexOf(card);
    if (index >= shown) { shown = Math.ceil((index + 1) / batch) * batch; render(); }
    requestAnimationFrame(() => {
      card.node.scrollIntoView({ block: 'start' });
      card.node.focus({ preventScroll: true });
    });
  }

  function restore() {
    const url = new URL(location.href);
    query.value = core.normalizeText(url.searchParams.get('q')).slice(0, 200);
    const selected = url.searchParams.get('references');
    references.value = ['linked', 'unlinked'].includes(selected) ? selected : 'all';
    const website = url.searchParams.get('host') || '';
    host.value = [...host.options].some((option) => option.value === website) ? website : '';
    const selectedSection = url.searchParams.get('section') || '';
    section.value = sectionNames.has(selectedSection) ? selectedSection : '';
    filter();
    revealHash();
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); filter(true); });
  for (const control of [references, host, section]) control.addEventListener('change', () => filter(true));
  document.getElementById('sources-clear').addEventListener('click', () => {
    query.value = ''; references.value = 'all'; host.value = ''; section.value = ''; filter(true); query.focus();
  });
  more.addEventListener('click', () => {
    const next = shown;
    shown += batch;
    render();
    matches[next]?.node.focus();
  });
  window.addEventListener('popstate', restore);
  window.addEventListener('hashchange', revealHash);
  form.hidden = false;
  restore();

  const theme = document.getElementById('sources-theme');
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try { preference = localStorage.getItem('theme'); } catch (_) {}
  function applyTheme() {
    const dark = preference === 'dark' || (preference !== 'light' && system.matches);
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('light', !dark);
    theme.textContent = dark ? 'Light' : 'Dark';
    theme.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  }
  theme.addEventListener('click', () => {
    preference = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
    try { localStorage.setItem('theme', preference); } catch (_) {}
    applyTheme();
  });
  window.addEventListener('storage', (event) => { if (event.key === 'theme' || event.key === null) { preference = event.newValue; applyTheme(); } });
  system.addEventListener?.('change', applyTheme);
  theme.hidden = false;
  applyTheme();
})();
