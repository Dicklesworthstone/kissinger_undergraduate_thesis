/* Compare checked transcription witnesses with an explicitly requested scan. */
(() => {
  'use strict';
  const item = 'HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant';
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const anchor = value => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_%:.-]*$/u.test(value);
  const invalid = () => new Error('The comparison data does not match this edition.');

  function witnessParts(text, witness) {
    if (typeof text !== 'string') throw invalid();
    if (witness === null) return [{ text, match: false }];
    const start = typeof witness === 'string' && witness ? text.indexOf(witness) : -1;
    if (start < 0 || text.indexOf(witness, start + 1) !== -1) throw invalid();
    return [
      { text: text.slice(0, start), match: false },
      { text: witness, match: true },
      { text: text.slice(start + witness.length), match: false },
    ];
  }

  function validateCatalog(data) {
    if (!record(data) || data.version !== 1 || !Array.isArray(data.pages) ||
        !data.pages.length || data.pages.length > 10000 || !record(data.passages) || !record(data.notes)) throw invalid();
    for (const [id, passage] of Object.entries(data.passages)) {
      if (!anchor(id) || !record(passage) || typeof passage.text !== 'string') throw invalid();
    }
    for (const [id, note] of Object.entries(data.notes)) {
      if (!anchor(id) || !record(note) || typeof note.label !== 'string' ||
          typeof note.text !== 'string' || typeof note.linked !== 'boolean') throw invalid();
    }
    const references = new Set();
    for (const [index, page] of data.pages.entries()) {
      if (!record(page) || page.leaf !== index || typeof page.label !== 'string' ||
          !Array.isArray(page.passages) || !Array.isArray(page.notes)) throw invalid();
      const passages = new Set(), notes = new Set(), numbers = new Set();
      for (const match of page.passages) {
        if (!record(match) || !anchor(match.id) || !Object.hasOwn(data.passages, match.id) ||
            passages.has(match.id) || typeof match.witness !== 'string') throw invalid();
        witnessParts(data.passages[match.id].text, match.witness);
        passages.add(match.id);
      }
      for (const match of page.notes) {
        if (!record(match) || !anchor(match.id) || !Object.hasOwn(data.notes, match.id) ||
            notes.has(match.id) || !Array.isArray(match.citations)) throw invalid();
        witnessParts(data.notes[match.id].text, match.witness);
        if (match.witness === null && !match.citations.length) throw invalid();
        if (!data.notes[match.id].linked && match.citations.length) throw invalid();
        notes.add(match.id);
        for (const citation of match.citations) {
          if (!record(citation) || !Number.isSafeInteger(citation.number) || citation.number < 1 ||
              !anchor(citation.referenceId) || !anchor(citation.passageId) ||
              typeof citation.section !== 'string' || numbers.has(citation.number) ||
              references.has(citation.referenceId)) throw invalid();
          numbers.add(citation.number);
          references.add(citation.referenceId);
        }
      }
    }
    return data;
  }

  function validLeaf(value, count) {
    if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 && value < count ? value : null;
    return typeof value === 'string' && /^(0|[1-9]\d*)$/u.test(value)
      ? validLeaf(Number(value), count) : null;
  }

  // Existing page/note fragments take precedence when the reader uses the
  // static index or its lookup form while a comparison query is still present.
  function leafFromURL(value, count) {
    const url = new URL(value);
    const fragment = /^#scan-n(\d+)(?:$|-)/u.exec(url.hash);
    if (fragment) return validLeaf(fragment[1], count);
    if (url.searchParams.has('compare')) {
      const comparison = /^n(0|[1-9]\d*)$/u.exec(url.searchParams.get('compare') || '');
      return comparison ? validLeaf(comparison[1], count) : null;
    }
    return validLeaf(url.searchParams.get('leaf'), count);
  }

  function comparisonURL(value, leaf, count, passage = '') {
    if (validLeaf(leaf, count) === null || (passage && !anchor(passage))) throw invalid();
    const url = new URL(value);
    const contextual = url.searchParams.has('compare') || Boolean(passage);
    for (const key of ['compare', 'leaf', 'passage']) url.searchParams.delete(key);
    if (contextual) {
      url.searchParams.set('compare', 'n' + leaf);
      if (passage) url.searchParams.set('passage', passage);
      // Retain a useful destination for a shared link without JavaScript.
      url.hash = 'scan-n' + leaf;
    } else {
      url.searchParams.set('leaf', String(leaf));
      url.hash = 'comparison';
    }
    return url.href;
  }

  function hasTarget(page, id) {
    return Boolean(id && (page.passages.some(match => match.id === id) || page.notes.some(match => match.id === id)));
  }

  function comparisonState(value, catalog) {
    const url = new URL(value);
    const leaf = leafFromURL(value, catalog.pages.length);
    if (leaf === null) return { leaf: null, passage: '', missing: false };
    const page = catalog.pages[leaf];
    let requested = url.searchParams.get('passage') || '';
    if (!url.searchParams.has('passage')) {
      let fragment;
      try { fragment = decodeURIComponent(url.hash.slice(1)); } catch (_) { fragment = ''; }
      const prefix = 'scan-n' + leaf + '-';
      const printed = new RegExp('^' + prefix + 'note-(\\d+)$', 'u').exec(fragment);
      if (printed) requested = page.notes.find(note => note.citations.some(citation => citation.number === Number(printed[1])))?.id || '';
      else if (fragment.startsWith(prefix)) requested = fragment.slice(prefix.length);
    }
    const matched = hasTarget(page, requested);
    return { leaf, passage: matched ? requested : '', missing: Boolean(requested && !matched) };
  }

  function clampZoom(percent) {
    if (!Number.isFinite(percent)) throw invalid();
    return Math.max(50, Math.min(300, Math.round(percent / 25) * 25));
  }

  function scanURLs(leaf, count) {
    if (validLeaf(leaf, count) === null) throw invalid();
    return {
      original: 'https://archive.org/details/' + item + '/page/n' + leaf + '/mode/1up',
      // Internet Archive's page-image permalink, verified for this item.
      // https://openlibrary.org/dev/docs/bookurls#downloading--linking-page-images
      image: 'https://archive.org/download/' + item + '/page/n' + leaf + '_w1200.jpg',
    };
  }

  const api = { validateCatalog, witnessParts, validLeaf, leafFromURL, comparisonURL, comparisonState, hasTarget, clampZoom, scanURLs };
  globalThis.FacsimileComparison = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;
  const panel = document.getElementById('comparison');
  const embedded = document.getElementById('facsimile-comparison-data');
  if (!panel || !embedded) return;
  let data;
  try { data = validateCatalog(JSON.parse(embedded.textContent)); }
  catch {
    document.getElementById('comparison-unavailable').hidden = false;
    return;
  }
  const title = document.getElementById('comparison-title');
  const choice = document.getElementById('comparison-page');
  const previous = document.getElementById('comparison-previous');
  const next = document.getElementById('comparison-next');
  const status = document.getElementById('comparison-status');
  const notice = document.getElementById('comparison-location');
  const targetStatus = document.getElementById('comparison-target-status');
  const passages = document.getElementById('comparison-passages');
  const notes = document.getElementById('comparison-notes');
  const indexLink = document.getElementById('comparison-index-link');
  const original = document.getElementById('comparison-original');
  const imageLink = document.getElementById('comparison-image-link');
  const imageFrame = document.getElementById('comparison-image-frame');
  const imageStatus = document.getElementById('comparison-image-status');
  const loadImage = document.getElementById('comparison-image-load');
  const hideImage = document.getElementById('comparison-image-hide');
  const enlarge = document.getElementById('comparison-image-enlarge');
  const zoomControls = document.getElementById('comparison-image-zoom-controls');
  const zoomOut = document.getElementById('comparison-image-zoom-out');
  const zoomIn = document.getElementById('comparison-image-zoom-in');
  const zoomFit = document.getElementById('comparison-image-zoom-fit');
  const zoomLevel = document.getElementById('comparison-image-zoom-level');
  const defaultLeaf = data.pages.find(page => page.passages.length)?.leaf || 0;
  let current = null;
  let currentTarget = '';
  let zoom = 100;
  let imageVersion = 0;
  let pendingImage = null;
  let imageTimer;
  let quotationContext, contextImport, latestContext;
  const pageName = page => page.label === 'Scan leaf n' + page.leaf
    ? page.label : page.label + ' · scan leaf n' + page.leaf;
  const readerLink = (id, witness) => 'kissinger_thesis.html' +
    (witness ? '?' + new URLSearchParams({ q: witness }) : '') + '#' + encodeURIComponent(id);

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function link(text, href) {
    const node = element('a', text);
    node.href = href;
    return node;
  }
  function highlighted(text, witness) {
    const paragraph = element('p', undefined, 'comparison-original-text');
    for (const part of witnessParts(text, witness)) {
      paragraph.append(part.match ? element('mark', part.text) : document.createTextNode(part.text));
    }
    return paragraph;
  }
  for (const page of data.pages) {
    const option = element('option', 'n' + page.leaf + ' · ' + page.label);
    option.value = String(page.leaf);
    choice.append(option);
  }

  function resetImage() {
    imageVersion++;
    clearTimeout(imageTimer);
    if (pendingImage) {
      pendingImage.onload = pendingImage.onerror = null;
      pendingImage.removeAttribute('src');
    }
    pendingImage = null;
    imageFrame.replaceChildren();
    imageFrame.classList.remove('is-enlarged');
    imageFrame.hidden = true;
    imageFrame.setAttribute('aria-busy', 'false');
    enlarge.hidden = hideImage.hidden = zoomControls.hidden = true;
    zoom = 100;
    zoomLevel.textContent = '100%';
    zoomOut.disabled = zoomIn.disabled = false;
    enlarge.setAttribute('aria-pressed', 'false');
    enlarge.textContent = 'Enlarge image';
    loadImage.disabled = false;
    loadImage.textContent = 'Load this page’s image';
    imageStatus.textContent = 'The original image has not been requested.';
  }

  function render(leaf) {
    if (leaf === current) return;
    current = leaf;
    const page = data.pages[leaf];
    resetImage();
    title.textContent = 'Compare ' + pageName(page);
    choice.value = String(leaf);
    previous.disabled = leaf === 0;
    next.disabled = leaf === data.pages.length - 1;
    status.textContent = pageName(page) + '. ' + page.passages.length +
      (page.passages.length === 1 ? ' matched paragraph; ' : ' matched paragraphs; ') +
      page.notes.length + (page.notes.length === 1 ? ' source note.' : ' source notes.');
    indexLink.href = '#scan-n' + leaf;
    const urls = scanURLs(leaf, data.pages.length);
    original.href = urls.original;
    imageLink.href = urls.image;
    passages.replaceChildren();
    notes.replaceChildren();
    for (const [index, match] of page.passages.entries()) {
      const article = element('article', undefined, 'comparison-passage');
      article.dataset.comparisonPassage = match.id;
      article.dataset.comparisonId = match.id;
      article.tabIndex = -1;
      const heading = element('h4', 'Passage ' + (index + 1));
      const action = element('p', undefined, 'comparison-actions');
      action.append(link('Read passage in the thesis', readerLink(match.id, match.witness)));
      article.append(heading, highlighted(data.passages[match.id].text, match.witness), action);
      passages.append(article);
    }
    if (!page.passages.length) passages.append(element('p',
      'No verified prose match is available for this scan leaf. Open the original scan to inspect the page.', 'comparison-empty'));
    for (const match of page.notes) {
      const note = data.notes[match.id];
      const article = element('article', undefined, 'comparison-note');
      article.dataset.comparisonNote = match.id;
      article.dataset.comparisonId = match.id;
      article.tabIndex = -1;
      article.append(element('h4', 'Source note [^' + note.label + ']'));
      article.append(element('p', match.witness
        ? 'The highlighted words match this note and the selected scan leaf.'
        : 'The printed note number is verified. No ten-word match has been established for this note’s text.',
      'comparison-evidence'));
      article.append(highlighted(note.text, match.witness));
      if (!note.linked) article.append(element('p',
        'No matching in-text reference exists in the transcription.', 'comparison-evidence'));
      if (match.citations.length) {
        const list = element('ul', undefined, 'comparison-citations');
        for (const citation of match.citations) {
          const item = element('li');
          item.append(link('Printed note ' + citation.number + ' in the thesis', readerLink(citation.referenceId)),
            ' · ', link('Citing passage', readerLink(citation.passageId)),
            element('small', citation.section));
          list.append(item);
        }
        article.append(list);
      }
      const action = element('p', undefined, 'comparison-actions');
      action.append(link('Read source note', readerLink(match.id)), ' · ',
        link('Source catalog', 'sources.html#' + encodeURIComponent(match.id)));
      article.append(action);
      notes.append(article);
    }
    if (!page.notes.length) notes.append(element('p',
      'No verified source-note evidence is available for this scan leaf.', 'comparison-empty'));
  }

  function selectTarget(state, { focus = false } = {}) {
    currentTarget = state.passage;
    latestContext = { ...state, url: location.href, leaf: current };
    if (quotationContext) quotationContext.update(latestContext);
    else if (!contextImport && (state.passage || /[?&](?:quote|anchor)=/u.test(location.search))) {
      contextImport = import('./facsimile-quotation-context.js').then(({ mountQuotationContext }) => {
        quotationContext = mountQuotationContext(document, data);
        quotationContext.update(latestContext);
      }).catch(() => {
        const context = document.getElementById('comparison-context');
        context.hidden = false;
        document.getElementById('comparison-context-status').textContent =
          'The reading context could not be opened. The current page’s checked passages and their reader links remain below.';
        const reload = document.getElementById('comparison-context-retry');
        reload.hidden = false;
        reload.textContent = 'Reload comparison';
        reload.addEventListener('click', () => location.reload(), { once: true });
      });
    }
    let selected;
    for (const article of panel.querySelectorAll('[data-comparison-id]')) {
      const matches = article.dataset.comparisonId === state.passage;
      article.classList.toggle('comparison-selected', matches);
      if (matches) selected = article;
    }
    targetStatus.hidden = !state.missing;
    targetStatus.textContent = state.missing
      ? 'The requested passage or source note has no verified association with this scan leaf. The available evidence is shown below.'
      : '';
    if (focus) {
      const leaf = current;
      const target = currentTarget;
      const destinationURL = location.href;
      requestAnimationFrame(() => {
        if (current !== leaf || currentTarget !== target || location.href !== destinationURL || history.state?.facsimileView === 'index') return;
        const destination = selected || (state.missing ? targetStatus : title);
        destination.focus({ preventScroll: true });
        (selected || panel).scrollIntoView({ block: 'start' });
      });
    }
  }

  function navigate(leaf, { focus = false, passage } = {}) {
    if (validLeaf(leaf, data.pages.length) === null) return;
    if (passage === undefined) passage = hasTarget(data.pages[leaf], currentTarget) ? currentTarget : '';
    if (!hasTarget(data.pages[leaf], passage)) passage = '';
    notice.hidden = true;
    const url = comparisonURL(location.href, leaf, data.pages.length, passage);
    if (url !== location.href || history.state?.facsimileView === 'index') {
      try { history.pushState(null, '', url); }
      catch { /* The comparison also remains usable in local file previews. */ }
    }
    render(leaf);
    selectTarget({ passage, missing: false }, { focus });
  }
  function restore(event) {
    const url = new URL(location.href);
    const state = comparisonState(location.href, data);
    const requested = url.searchParams.has('leaf') || url.searchParams.has('compare') || /^#scan-n/u.test(location.hash);
    notice.hidden = state.leaf !== null || !requested;
    render(state.leaf ?? defaultLeaf);
    // A lookup or index hash keeps its own focus and scroll position. An
    // explicit contextual arrival or history entry reveals its exact card.
    const contextual = url.searchParams.has('compare') || url.searchParams.has('passage');
    // Fragment navigation can emit popstate before hashchange. The lookup has
    // already focused its index destination; a stale comparison query must not
    // enqueue a frame that subsequently steals that focus.
    const fragment = document.getElementById(url.hash.slice(1));
    const indexFocused = event?.type === 'popstate' && /^#scan-n\d+(?:$|-)/u.test(url.hash) &&
      fragment?.contains(document.activeElement);
    selectTarget(state, { focus: contextual && event?.type !== 'hashchange' && !indexFocused && history.state?.facsimileView !== 'index' });
  }

  previous.addEventListener('click', () => navigate(current - 1));
  next.addEventListener('click', () => navigate(current + 1));
  choice.addEventListener('change', () => navigate(Number(choice.value)));
  for (const action of document.querySelectorAll('[data-compare-leaf]')) {
    action.hidden = false;
    action.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const leaf = validLeaf(action.dataset.compareLeaf, data.pages.length);
      if (leaf === null) return;
      event.preventDefault();
      navigate(leaf, { focus: true, passage: '' });
    });
  }
  addEventListener('popstate', restore);
  addEventListener('hashchange', restore);

  function imageFailed(version, message) {
    if (version !== imageVersion) return;
    resetImage();
    imageStatus.textContent = message + ' The transcription remains available. You can also open the original scan in a new tab.';
    loadImage.textContent = 'Retry original image';
  }
  loadImage.addEventListener('click', () => {
    if (navigator.onLine === false) {
      imageStatus.textContent = 'You are offline. Reconnect to load the Internet Archive image; the saved transcription is still available.';
      loadImage.textContent = 'Retry original image';
      return;
    }
    resetImage();
    const version = imageVersion;
    const page = data.pages[current];
    const image = document.createElement('img');
    pendingImage = image;
    image.alt = 'Original typescript: ' + pageName(page);
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    image.onload = () => {
      if (version !== imageVersion || pendingImage !== image) return;
      clearTimeout(imageTimer);
      imageFrame.setAttribute('aria-busy', 'false');
      imageFrame.hidden = false;
      enlarge.hidden = zoomControls.hidden = false;
      setZoom(100);
      loadImage.textContent = 'Image loaded';
      imageStatus.textContent = 'Original image loaded for ' + pageName(page) + '. Enlarge it to inspect small type.';
    };
    image.onerror = () => imageFailed(version, 'The Internet Archive image could not be loaded.');
    imageFrame.append(image);
    imageFrame.setAttribute('aria-busy', 'true');
    loadImage.disabled = true;
    hideImage.hidden = false;
    hideImage.textContent = 'Cancel image loading';
    image.addEventListener('load', () => {
      if (version === imageVersion) hideImage.textContent = 'Hide image';
    }, { once: true });
    imageStatus.textContent = 'Loading the original image from Internet Archive…';
    imageTimer = setTimeout(() => imageFailed(version, 'The Internet Archive image request timed out.'), 20000);
    // No src, prefetch or external request exists before this explicit action.
    image.src = scanURLs(current, data.pages.length).image;
  });
  hideImage.addEventListener('click', () => {
    resetImage();
    loadImage.focus();
  });
  function setZoom(percent) {
    if (!pendingImage || imageFrame.hidden) return;
    zoom = clampZoom(percent);
    pendingImage.style.width = zoom + '%';
    const expanded = zoom > 100;
    imageFrame.classList.toggle('is-enlarged', expanded);
    enlarge.setAttribute('aria-pressed', String(expanded));
    enlarge.textContent = expanded ? 'Fit image to panel' : 'Enlarge image';
    zoomLevel.textContent = zoom + '%';
    zoomOut.disabled = zoom === 50;
    zoomIn.disabled = zoom === 300;
  }
  enlarge.addEventListener('click', () => {
    setZoom(zoom > 100 ? 100 : 200);
    if (zoom === 100) imageFrame.scrollLeft = 0;
    imageFrame.focus({ preventScroll: true });
  });
  zoomOut.addEventListener('click', () => setZoom(zoom - 25));
  zoomIn.addEventListener('click', () => setZoom(zoom + 25));
  zoomFit.addEventListener('click', () => {
    setZoom(100);
    imageFrame.scrollLeft = 0;
  });
  addEventListener('offline', () => {
    if (pendingImage && imageFrame.getAttribute('aria-busy') === 'true') {
      imageFailed(imageVersion, 'The connection was lost while loading the original image.');
    }
  });
  panel.hidden = false;
  restore();
})();
