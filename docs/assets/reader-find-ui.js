/* Keep the reader's current find results beside the text and in shareable URLs. */
(() => {
  'use strict';

  function queryFromURL(href) {
    return globalThis.ReaderSearch.normalizeText(new URL(href).searchParams.get('q')).slice(0, 200);
  }

  function resultURL(href, query, anchor) {
    const url = new URL(href);
    const text = globalThis.ReaderSearch.normalizeText(query).slice(0, 200);
    if (text) url.searchParams.set('q', text);
    else url.searchParams.delete('q');
    // A search result names a passage, not a previously saved quotation.
    url.searchParams.delete('quote');
    url.hash = encodeURIComponent(anchor);
    return url.href;
  }

  function createNavigation({ document, reader, header, searchInput, searchButton,
    searchDialog, runSearch, openResults, navigateTo, focusPassage, restoreSearch }) {
    const view = document.defaultView;
    const highlighter = globalThis.ReaderFind.createHighlighter(reader);
    const bar = document.createElement('section');
    bar.className = 'reader-find-bar';
    bar.id = 'readerFindBar';
    bar.setAttribute('aria-label', 'Search in the reading text');
    bar.hidden = true;
    const status = document.createElement('p');
    status.id = 'readerFindStatus';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const controls = document.createElement('div');
    controls.className = 'reader-find-controls';

    function button(text, id, label) {
      const node = document.createElement('button');
      node.type = 'button';
      node.className = 'reader-tool-button';
      node.id = id;
      node.textContent = text;
      node.setAttribute('aria-label', label);
      controls.append(node);
      return node;
    }
    const previous = button('Previous', 'readerFindPrevious', 'Previous matching passage');
    const next = button('Next', 'readerFindNext', 'Next matching passage');
    const results = button('Results', 'readerFindResults', 'Open all search results');
    results.setAttribute('aria-haspopup', 'dialog');
    results.setAttribute('aria-controls', searchDialog.id);
    const clear = button('Clear', 'readerFindClear', 'Clear search and highlights');
    bar.append(status, controls);
    document.body.append(bar);

    let query = '';
    let matches = [];
    let activeIndex = -1;
    let pending = false;
    let mode = 'phrase';
    let scope = 'all';
    let historyEntryOpen = false;
    let renderVersion = 0;

    function fragment() {
      try { return decodeURIComponent(view.location.hash.slice(1)); }
      catch (_) { return ''; }
    }
    function indexForTarget(id) {
      const target = id && document.getElementById(id);
      return target ? matches.findIndex(({ passage }) =>
        passage.node === target || target.contains(passage.node)) : -1;
    }
    function updateSpace() {
      document.documentElement.style.setProperty('--reader-find-height',
        bar.hidden ? '0px' : Math.ceil(bar.getBoundingClientRect().height + 16) + 'px');
    }
    function render() {
      bar.hidden = !query;
      document.documentElement.classList.toggle('reader-find-active', !!query);
      previous.disabled = next.disabled = pending || !matches.length;
      const label = query.length > 60 ? query.slice(0, 60) + '…' : query;
      status.textContent = !query ? '' : pending ? 'Searching for “' + label + '”…' : !matches.length ? 'No matching passages for “' + label + '”.' :
        (activeIndex >= 0 ? 'Passage ' + (activeIndex + 1) + ' of ' + matches.length :
          matches.length + ' matching ' + (matches.length === 1 ? 'passage' : 'passages')) + ' for “' + label + '”.';
      if (query && !pending) {
        const filters = [];
        if (mode !== 'phrase') filters.push(mode === 'all' ? 'All words' : 'Any word');
        if (scope !== 'all') filters.push({ notes: 'Source notes only', text: 'Main text only', variants: 'Transcription variants only' }[scope]);
        if (filters.length) status.textContent += ' ' + filters.join(' · ') + '.';
      }
      status.title = query;
      const incoming = document.getElementById('readerIncomingSearch');
      if (incoming) {
        incoming.hidden = !query;
        incoming.textContent = 'Search results for “' + label + '”';
        incoming.title = query;
      }
      updateSpace();
    }
    function writeQuery() {
      const url = new URL(view.location.href);
      if (query) url.searchParams.set('q', query);
      else url.searchParams.delete('q');
      if (mode !== 'phrase') url.searchParams.set('mode', mode);
      else url.searchParams.delete('mode');
      if (scope !== 'all') url.searchParams.set('scope', scope);
      else url.searchParams.delete('scope');
      if (url.href === view.location.href) return;
      try {
        // One history entry per editing session; typing does not add a step for
        // each pause or character. Selecting a result creates its own passage step.
        const method = historyEntryOpen && searchDialog.open ? 'replaceState' : 'pushState';
        view.history[method](null, '', url);
        historyEntryOpen = !!searchDialog.open;
      } catch (_) { /* Reading and highlights remain usable in local previews. */ }
    }
    function highlight({ scroll = false } = {}) {
      const match = matches[activeIndex];
      if (!match || !query) { highlighter.clear(); return; }
      const range = highlighter.show(match.passage.node, query, mode);
      if (scroll && range) {
        const bounds = range.getBoundingClientRect();
        const offset = Math.min(header.getBoundingClientRect().height + 24, view.innerHeight / 3);
        if (bounds.height || bounds.width) view.scrollTo({
          top: Math.max(0, bounds.top + view.scrollY - offset), behavior: 'instant'
        });
      }
    }
    function select(id, { scroll = false, focusControl = null } = {}) {
      const version = ++renderVersion;
      activeIndex = indexForTarget(id);
      render();
      // The reader first releases the dialog scroll lock and focuses the block.
      // Then reveal the actual words, which may be below the top of a long block.
      view.requestAnimationFrame(() => {
        if (version !== renderVersion) return;
        highlight({ scroll });
        // The ordinary passage navigation focuses the text first. Keep find
        // controls usable for repeated keyboard activation after that step.
        if (focusControl && version === renderVersion && !searchDialog.open) {
          focusControl.focus({ preventScroll: true });
        }
      });
    }
    function setMatches(value, results, { writeHistory = true, searching = false, matchMode = 'phrase', searchScope = 'all' } = {}) {
      ++renderVersion;
      highlighter.clear();
      query = globalThis.ReaderSearch.normalizeText(value).slice(0, 200);
      matches = results;
      pending = searching;
      mode = globalThis.ReaderSearch.normalizeMode(matchMode);
      scope = ['text', 'notes', 'variants'].includes(searchScope) ? searchScope : 'all';
      activeIndex = indexForTarget(fragment());
      if (writeHistory) writeQuery();
      render();
      highlight();
    }
    function move(direction) {
      if (pending || !matches.length) return;
      const index = activeIndex < 0 ? (direction > 0 ? 0 : matches.length - 1) :
        (activeIndex + direction + matches.length) % matches.length;
      const target = matches[index].passage.node;
      navigateTo(target);
      select(target.id, { scroll: true, focusControl: direction > 0 ? next : previous });
    }
    previous.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    results.addEventListener('click', () => openResults(results));
    clear.addEventListener('click', () => {
      const target = matches[activeIndex]?.passage.node;
      searchInput.value = '';
      historyEntryOpen = false;
      runSearch();
      if (target) focusPassage(target);
      else searchButton.focus({ preventScroll: true });
    });
    searchDialog.addEventListener('close', () => { historyEntryOpen = false; });
    function restore() {
      historyEntryOpen = false;
      if (restoreSearch) restoreSearch();
      else {
        searchInput.value = queryFromURL(view.location.href);
        runSearch({ writeHistory: false });
      }
      select(fragment());
    }
    view.addEventListener('popstate', restore);
    view.addEventListener('hashchange', () => {
      // A result click or a history traversal already selected its match.
      // Preserve the queued word scroll and keyboard focus for that frame.
      const id = fragment();
      if (indexForTarget(id) !== activeIndex) select(id);
    });
    view.addEventListener('resize', updateSpace, { passive: true });
    if (view.ResizeObserver) new view.ResizeObserver(updateSpace).observe(bar);
    return { setMatches, select };
  }

  const api = { queryFromURL, resultURL, createNavigation };
  globalThis.ReaderFindNavigation = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})();
