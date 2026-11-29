/* Search the complete static source catalog without fetching another document. */
(() => {
  'use strict';
  const form = document.getElementById('sources-filter');
  const core = globalThis.ReaderSearch;
  if (!form || !core) return;
  const query = document.getElementById('sources-query');
  const references = document.getElementById('sources-references');
  const host = document.getElementById('sources-host');
  const status = document.getElementById('sources-status');
  const more = document.getElementById('sources-more');
  const empty = document.getElementById('sources-empty');
  const batch = 40;
  let shown = batch;
  let matches = [];
  const cards = [...document.querySelectorAll('.source-card')].map((node) => {
    const body = node.querySelector('.source-body');
    const urls = [...body.querySelectorAll('a[href]')].map((link) => link.getAttribute('href')).join(' ');
    const text = core.normalizeText(node.dataset.sourceLabel + ' ' + body.textContent + ' ' + urls);
    return { node, text, prepared: core.prepareText(text), linked: node.dataset.sourceLinked === 'true',
      hosts: JSON.parse(node.dataset.sourceHosts || '[]') };
  });

  function stateURL() {
    const url = new URL(location.href);
    const text = core.normalizeText(query.value).slice(0, 200);
    if (text) url.searchParams.set('q', text); else url.searchParams.delete('q');
    if (references.value !== 'all') url.searchParams.set('references', references.value); else url.searchParams.delete('references');
    if (host.value) url.searchParams.set('host', host.value); else url.searchParams.delete('host');
    return url;
  }

  function render() {
    const visible = new Set(matches.slice(0, shown));
    for (const card of cards) card.node.hidden = !visible.has(card);
    more.hidden = shown >= matches.length;
    empty.hidden = matches.length !== 0;
    more.textContent = `Show ${Math.min(batch, Math.max(0, matches.length - shown))} more notes`;
    status.textContent = `${matches.length} ${matches.length === 1 ? 'source note' : 'source notes'} match. Showing ${Math.min(shown, matches.length)} of ${matches.length}.`;
  }

  function filter(writeHistory = false) {
    const text = core.normalizeText(query.value).slice(0, 200);
    const needle = core.prepareText(text);
    matches = cards.filter((card) =>
      (references.value === 'all' || card.linked === (references.value === 'linked')) &&
      (!host.value || card.hosts.includes(host.value)) &&
      (!text || core.findLiteralRange(card.text, needle, card.prepared)));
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
    filter();
    revealHash();
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); filter(true); });
  for (const control of [references, host]) control.addEventListener('change', () => filter(true));
  document.getElementById('sources-clear').addEventListener('click', () => {
    query.value = ''; references.value = 'all'; host.value = ''; filter(true); query.focus();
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
