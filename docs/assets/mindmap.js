(() => {
  'use strict';
  const viewport = document.getElementById('map-viewport');
  const stage = document.getElementById('map-stage');
  const tree = document.getElementById('map-tree');
  const searchCore = globalThis.ReaderSearch;
  if (!viewport || !stage || !tree || !searchCore) return;

  const cards = [...tree.querySelectorAll('.node-card')];
  const byId = new Map(cards.map((card) => [card.id, card]));
  const branches = cards.filter((card) => card.querySelector('.branch-toggle'));
  const labels = new Map(cards.map((card) => [card, card.querySelector('.node-label').textContent]));
  const preparedLabels = new Map(cards.map((card) => [card, searchCore.prepareText(labels.get(card))]));
  const status = document.getElementById('map-status');
  const query = document.getElementById('map-query');
  const searchNavigation = document.querySelector('.search-navigation');
  const zoomOutput = document.getElementById('zoom-level');
  const zoomOut = document.getElementById('zoom-out');
  const zoomIn = document.getElementById('zoom-in');
  const minimumZoom = 0.08;
  const maximumZoom = 2;
  let zoom = 1;
  let layoutFrame = 0;
  let searchTimer = 0;
  let matches = [];
  let matchIndex = -1;
  let activeQuery = '';
  let beforeSearch = null;

  function expanded(card) {
    return card.querySelector('.branch-toggle')?.getAttribute('aria-expanded') === 'true';
  }

  function setExpanded(card, open) {
    const button = card.querySelector('.branch-toggle');
    if (!button) return;
    const children = document.getElementById(button.getAttribute('aria-controls'));
    children.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.querySelector('.toggle-label').textContent = open ? 'Collapse' : 'Expand';
    card.classList.toggle('is-collapsed', !open);
  }

  function layout() {
    tree.style.transform = `scale(${zoom})`;
    stage.style.width = `${Math.ceil(tree.offsetWidth * zoom)}px`;
    stage.style.height = `${Math.ceil(tree.offsetHeight * zoom)}px`;
    zoomOutput.textContent = `${Math.round(zoom * 100)}%`;
    zoomIn.disabled = zoom >= maximumZoom;
    zoomOut.disabled = zoom <= minimumZoom;
  }

  function scheduleLayout() {
    if (layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => { layoutFrame = 0; layout(); });
  }

  function setZoom(value, keepCenter = true) {
    const centerX = (viewport.scrollLeft + viewport.clientWidth / 2) / zoom;
    const centerY = (viewport.scrollTop + viewport.clientHeight / 2) / zoom;
    zoom = Math.max(minimumZoom, Math.min(maximumZoom, value));
    layout();
    if (keepCenter) {
      viewport.scrollLeft = centerX * zoom - viewport.clientWidth / 2;
      viewport.scrollTop = centerY * zoom - viewport.clientHeight / 2;
    }
  }

  function fit() {
    const ideal = Math.min(1, (viewport.clientWidth - 24) / tree.offsetWidth, (viewport.clientHeight - 24) / tree.offsetHeight);
    setZoom(ideal, false);
    viewport.scrollTo(0, 0);
    status.textContent = ideal < minimumZoom
      ? 'The expanded map is larger than the minimum zoom. Scroll to explore, or use Overview to collapse branches.'
      : 'Visible branches fitted to the map. Expand a card to read more.';
  }

  function revealAncestors(card) {
    let parent = card.parentElement.dataset.parent;
    while (parent) {
      const ancestor = byId.get(parent);
      if (!ancestor) break;
      setExpanded(ancestor, true);
      parent = ancestor.parentElement.dataset.parent;
    }
  }

  function centerCard(card, focus = false) {
    revealAncestors(card);
    if (zoom < 0.75) setZoom(1, false);
    else layout();
    const box = card.getBoundingClientRect();
    const view = viewport.getBoundingClientRect();
    viewport.scrollLeft += box.left - view.left + box.width / 2 - viewport.clientWidth / 2;
    viewport.scrollTop += box.top - view.top + box.height / 2 - viewport.clientHeight / 2;
    if (focus) card.focus({ preventScroll: true });
  }

  function toggleBranch(card) {
    const before = card.getBoundingClientRect();
    setExpanded(card, !expanded(card));
    layout();
    const after = card.getBoundingClientRect();
    viewport.scrollTop += after.top - before.top;
    viewport.scrollLeft += after.left - before.left;
  }

  function resetSearch(restore = true) {
    clearTimeout(searchTimer);
    if (restore && beforeSearch) for (const [card, open] of beforeSearch) setExpanded(card, open);
    beforeSearch = null;
    activeQuery = '';
    query.value = '';
    matches = [];
    matchIndex = -1;
    for (const card of cards) {
      card.classList.remove('is-match', 'is-current-match');
      card.querySelector('.node-label').textContent = labels.get(card);
    }
    searchNavigation.hidden = true;
    document.getElementById('clear-search').hidden = true;
    layout();
  }

  function overview() {
    resetSearch(false);
    for (const card of branches) setExpanded(card, card.parentElement.dataset.depth === '0');
    // Phones use a vertical tree at readable type size, with ordinary scrolling.
    // Fitting the entire overview on a narrow screen would make every label tiny.
    if (window.matchMedia('(max-width: 760px)').matches) {
      setZoom(1, false);
      viewport.scrollTo(0, 0);
    } else fit();
    status.textContent = 'Overview: five main themes. Expand any theme to explore its branches.';
  }

  function openOverview() {
    if (byId.has(location.hash.slice(1))) {
      const url = new URL(location.href);
      url.hash = '';
      history.pushState(null, '', url);
    }
    overview();
  }

  function highlight(card, needle) {
    const text = labels.get(card);
    const label = card.querySelector('.node-label');
    const fragment = document.createDocumentFragment();
    let start = 0;
    for (const range of searchCore.findAllLiteralRanges(text, needle, preparedLabels.get(card))) {
      fragment.append(text.slice(start, range.start));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(range.start, range.end);
      fragment.append(mark);
      start = range.end;
    }
    fragment.append(text.slice(start));
    label.replaceChildren(fragment);
  }

  function goToMatch(index, focus = true) {
    if (!matches.length) return;
    for (const card of cards) card.classList.remove('is-current-match');
    matchIndex = (index + matches.length) % matches.length;
    const card = matches[matchIndex];
    card.classList.add('is-current-match');
    centerCard(card, focus);
    document.getElementById('match-position').textContent = `${matchIndex + 1} of ${matches.length}`;
    status.textContent = `${matches.length} matching ${matches.length === 1 ? 'node' : 'nodes'}. Showing ${matchIndex + 1} of ${matches.length}.`;
  }

  function search(focus = false) {
    clearTimeout(searchTimer);
    const needle = searchCore.prepareText(searchCore.normalizeText(query.value));
    if (!needle.folded) {
      resetSearch(true);
      status.textContent = 'Search cleared. Your previous branches are restored.';
      return;
    }
    if (needle.folded === activeQuery) { goToMatch(Math.max(0, matchIndex), focus); return; }
    if (!beforeSearch) beforeSearch = new Map(branches.map((card) => [card, expanded(card)]));
    activeQuery = needle.folded;
    matches = [];
    for (const card of branches) setExpanded(card, card.parentElement.dataset.depth === '0');
    for (const card of cards) {
      card.classList.remove('is-match', 'is-current-match');
      card.querySelector('.node-label').textContent = labels.get(card);
      if (searchCore.findLiteralRange(labels.get(card), needle, preparedLabels.get(card))) {
        matches.push(card);
        card.classList.add('is-match');
        highlight(card, needle);
        revealAncestors(card);
      }
    }
    document.getElementById('clear-search').hidden = false;
    searchNavigation.hidden = !matches.length;
    layout();
    if (matches.length) goToMatch(0, focus);
    else {
      matchIndex = -1;
      status.textContent = 'No matching nodes. Try a name, concept, or shorter phrase.';
    }
  }

  function followHash(focus = false) {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const card = byId.get(id);
    if (card) {
      if (beforeSearch) resetSearch(true);
      centerCard(card, focus);
      card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      status.textContent = card.classList.contains('has-children') ? 'Linked branch in view.' : 'Linked study note in view.';
    } else if (focus && !location.hash) overview();
  }

  for (const card of branches) {
    const button = card.querySelector('.branch-toggle');
    button.hidden = false;
    button.addEventListener('click', () => toggleBranch(card));
  }
  document.querySelector('.map-tools').hidden = false;
  document.querySelector('.enhanced-help').hidden = false;
  document.documentElement.classList.add('has-map-tools');
  overview();
  if (location.hash) followHash(true);

  zoomOut.addEventListener('click', () => setZoom(zoom / 1.2));
  zoomIn.addEventListener('click', () => setZoom(zoom * 1.2));
  document.getElementById('fit-map').addEventListener('click', fit);
  document.getElementById('reset-map').addEventListener('click', openOverview);
  document.getElementById('expand-map').addEventListener('click', () => {
    resetSearch(false);
    for (const card of branches) setExpanded(card, true);
    setZoom(1, false);
    viewport.scrollTo(0, 0);
    status.textContent = `All ${cards.length} nodes expanded. Scroll to explore or search for a specific idea.`;
  });
  document.getElementById('map-search').addEventListener('submit', (event) => { event.preventDefault(); search(true); });
  query.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => search(false), 140); });
  query.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); resetSearch(true); status.textContent = 'Search cleared.'; }
  });
  document.getElementById('clear-search').addEventListener('click', () => {
    resetSearch(true);
    status.textContent = 'Search cleared. Your previous branches are restored.';
    query.focus();
  });
  document.getElementById('previous-match').addEventListener('click', () => goToMatch(matchIndex - 1));
  document.getElementById('next-match').addEventListener('click', () => goToMatch(matchIndex + 1));

  tree.addEventListener('click', (event) => {
    const link = event.target.closest('.node-link');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.hash !== link.getAttribute('href')) history.pushState(null, '', link.getAttribute('href'));
    followHash(true);
  });
  window.addEventListener('hashchange', () => followHash(true));

  viewport.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target === viewport) {
      const pan = { ArrowLeft: [-100, 0], ArrowRight: [100, 0], ArrowUp: [0, -100], ArrowDown: [0, 100] }[event.key];
      if (pan) { event.preventDefault(); viewport.scrollBy(...pan); }
      else if (event.key === '+' || event.key === '=') { event.preventDefault(); setZoom(zoom * 1.2); }
      else if (event.key === '-') { event.preventDefault(); setZoom(zoom / 1.2); }
      else if (event.key.toLowerCase() === 'f') { event.preventDefault(); fit(); }
      else if (event.key === 'Home') { event.preventDefault(); openOverview(); }
      return;
    }
    const card = event.target.closest('.node-card');
    if (!card || event.target !== card) return;
    let destination;
    if (event.key === 'ArrowLeft') {
      if (expanded(card)) toggleBranch(card);
      else destination = byId.get(card.parentElement.dataset.parent);
    } else if (event.key === 'ArrowRight') {
      if (card.classList.contains('has-children') && !expanded(card)) toggleBranch(card);
      else destination = cards.find((node) => node.parentElement.dataset.parent === card.id);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const visible = cards.filter((node) => node.getClientRects().length);
      destination = visible[visible.indexOf(card) + (event.key === 'ArrowDown' ? 1 : -1)];
    } else return;
    event.preventDefault();
    if (destination) centerCard(destination, true);
  });

  // Keep touch scrolling and text selection native. Only background mouse drags pan.
  let drag = null;
  viewport.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('.node-card, a, button, input')) return;
    drag = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, id: event.pointerId };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add('is-dragging');
  });
  viewport.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    viewport.scrollLeft = drag.left - (event.clientX - drag.x);
    viewport.scrollTop = drag.top - (event.clientY - drag.y);
  });
  const endDrag = () => { drag = null; viewport.classList.remove('is-dragging'); };
  viewport.addEventListener('pointerup', endDrag);
  viewport.addEventListener('pointercancel', endDrag);
  viewport.addEventListener('lostpointercapture', endDrag);

  const fullscreen = document.getElementById('fullscreen-map');
  const shell = document.getElementById('map-shell');
  if (document.fullscreenEnabled && shell.requestFullscreen) {
    fullscreen.hidden = false;
    fullscreen.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await shell.requestFullscreen();
      } catch { status.textContent = 'Full screen is unavailable in this browser. The map controls still work here.'; }
    });
    document.addEventListener('fullscreenchange', () => {
      fullscreen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
      scheduleLayout();
    });
  }
  if ('ResizeObserver' in window) {
    const resize = new ResizeObserver(scheduleLayout);
    resize.observe(viewport);
    resize.observe(tree);
  } else window.addEventListener('resize', scheduleLayout);
})();
